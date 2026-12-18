// vocab · 词表并行：Embedding 与 LM Head（nanovllm/layers/embed_head.py:9-66）
//
// 比喻：一本竖着放的大词表（一页 = 一批词的那几行向量），从中间撕成两半；本卡那半是实的，另一半是虚的。
// 左边是"查表"入口（顶上一个 + 号：查完两卡相加），右边是"打分"出口（一列位置，只取每条序列最后一个），
// 词表前面一条托槽放算出的分数：左格 = 前半张词表的分数，右格 = 后半张，两格拼起来才是整张。
//
// 部件 → 源码
//   两半本子（封皮 + 书脊 + 7 叠书页）  weight：每卡只存 151936 // 2 = 75968 行（embed_head.py:21-24）；
//                                    rank 0 是左半 [0, 75968)，rank 1 是右半 [75968, 151936)（:22-23）。
//                                    另一半画成半透明 + 虚线框：本卡没有它。装载时按行切自己那段（:27-32）
//   刻度条 75968 / 151936             切点与总行数（:21-23；151936 来自模型 config，【外部】）
//   左列 · 查表：两枚 token + 带 + 的斗  掩码、减起点、查表、不归自己的行清零，再 all_reduce 相加（:35-41）。
//                                    两枚 token 是 C 的 <|im_start|>=151644（在后半）和 "user"=872（在前半）
//   书页亮起的那一叠                  查表时被查到的那一行：rank 0 查 872，在前半最前面；rank 1 查 151644，
//                                    本地行 75676，在后半最末尾（story.md 7.4）
//   右列 · 打分：一列位置，三处亮      prefill 时只取每条序列最后一个位置 cu_seqlens_q[1:] − 1（:58-60）；
//                                    分 3 组示意第 2 步的 A、B、C 三条
//   托槽两格 + 蓝箭头 + gather 牌      每卡算出半张词表的分数（:61），gather 到 rank 0 拼成整张（:62-65）；
//                                    rank 1 拿到 None，所以它的左格是虚的，它那格顺着箭头交给左边（rank 0 的板在左）
//   查表与打分共用同一本               lm_head 与 embed_tokens 共用权重（nanovllm/models/qwen3.py:202-203）
//
// 状态：{ rank: 0|1, mode: null|'embed'|'head' }，默认 { rank: 0, mode: null }。
//   embed：查表那一列亮（斗和本卡那枚 token 涂本卡线程色，另一枚变虚），书里被查的那一叠亮。
//   head ：打分那一列亮（三个最后位置），本卡那半书页淡染线程色，托槽里本卡那格涂线程色；
//          rank 0 另一格是蓝的（从右边 rank 1 收进来），蓝箭头从右往里指；rank 1 另一格是虚框（None），
//          蓝箭头从它那格往左指出去（交给 rank 0）。
// 线程色：rank 0 一侧用 opts.threads.caller（橙），rank 1 一侧用 opts.threads.r1（蓝）。
export const demo = [
  { rank: 0, mode: null },
  { rank: 0, mode: 'embed' },
  { rank: 0, mode: 'head' },
  { rank: 1, mode: 'head' },
  { rank: 1, mode: 'embed' },
];

const PAPER = '#fffaf0', STEEL = '#ced4da', IRON = '#868e96';
const EMBED_HIT = [872, 151644];   // 两卡各自查到的那个 token（story.md 7.4）
const VOCAB = 151936, HALF = VOCAB / 2;

export default function vocab(K, opts) {
  const T = K.THREE, group = new T.Group();
  const { w, d, color, label, sub } = opts;
  const RC = [opts.threads.caller, opts.threads.r1];   // 每个 rank 的线程色
  const dark = K.shade(color, 0.62), lite = K.shade(color, 1.55);
  const Y0 = 0.1;                                       // 底板顶面
  const put = (o, x, y, z, parent = group) => { parent.add(K.at(o, x, y, z)); return o; };

  // ── 受状态控制的部件：f(state) → [颜色, 不透明度]；set 时在当前值和目标值之间插值
  const ctl = [];
  const reg = (obj, f, paint = true) => { ctl.push({ obj, f, paint, c: new T.Color(), o: 1 }); return obj; };
  const look = (it, c, o) => {
    it.c.copy(c); it.o = o;
    if (it.paint) K.paint(it.obj, c);
    it.obj.visible = o > 0.02;
    it.obj.traverse((n) => {
      if (!n.material) return;
      const silkish = !!n.material.map;
      n.material.opacity = o;
      n.material.transparent = silkish || o < 0.999;
      if (!silkish) n.material.depthWrite = o >= 0.999;
      if (n.isMesh && !silkish) n.castShadow = o >= 0.999;
    });
  };
  // 虚线框（"本卡没有"）：一个盒子的 12 条棱
  const dashBox = (bw, bh, bd) => {
    const l = new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(bw, bh, bd)),
      new T.LineDashedMaterial({ color: IRON, dashSize: 0.09, gapSize: 0.07, transparent: true }));
    l.computeLineDistances();
    l.position.y = bh / 2;
    return l;
  };

  group.add(K.box(w, Y0, d, color, 0.14));

  // ── 词表本子：两半，x 方向是行号（左 0，右 151936）
  const BX = 1.62, GAP = 0.075, BZ0 = -1.42, BZ1 = -0.68, BH = 0.93;  // 外沿、撕口半宽、后沿、前沿、高
  const CT = 0.07, ST = 0.08, NP = 7, PG = 0.018;                      // 封皮厚、书脊厚、几叠书页、叠间缝
  const pageW = (BX - GAP - CT) / NP, pageD = BZ1 - BZ0 - ST, pageZ = (BZ0 + ST + BZ1) / 2;
  const halfX = (h) => (h ? 1 : -1) * (GAP + BX) / 2;
  const halves = [0, 1].map((h) => {
    const s = h ? 1 : -1, g = put(new T.Group(), 0, Y0, 0);
    const mine = (st) => st.rank === h;
    const o = (st) => (mine(st) ? 1 : 0.35);
    reg(put(K.box(CT, BH, BZ1 - BZ0 + 0.03, dark, 0.02), s * (BX - CT / 2), 0, (BZ0 + BZ1) / 2, g), (st) => [dark, o(st)]);
    reg(put(K.box(BX - GAP, BH, ST, dark, 0.02), halfX(h), 0, BZ0 + ST / 2, g), (st) => [dark, o(st)]);
    const pages = [];
    for (let i = 0; i < NP; i++) {   // i = 0 贴着封皮（本半的开头 / 末尾），i = NP-1 在撕口
      const x = s * (BX - CT - (i + 0.5) * pageW), torn = i === NP - 1 ? 0.07 : i === NP - 2 ? 0.025 : 0;
      const ph = BH - 0.04 - torn;
      const hit = h === 0 ? Math.floor((EMBED_HIT[0] / HALF) * NP)              // 872 在前半的最前面
        : NP - 1 - Math.floor(((EMBED_HIT[1] - HALF) / HALF) * NP);            // 151644 在后半的最末尾（贴右封皮）
      const p = put(K.box(pageW - PG, ph, pageD - 0.04, PAPER, 0.015), x, 0, pageZ, g);
      reg(p, (st) => {
        if (!mine(st)) return [PAPER, 0.35];
        if (st.mode === 'embed' && i === hit) return [RC[h], 1];
        if (st.mode === 'head') return [K.shade(RC[h], 1.62), 1];
        return [PAPER, 1];
      });
      pages.push(p);
    }
    reg(put(dashBox(BX - GAP, BH, BZ1 - BZ0), halfX(h), 0, (BZ0 + BZ1) / 2, g), (st) => [IRON, mine(st) ? 0 : 1], false);
    return { g, pages };
  });

  // ── 刻度条：切点 75968、总行数 151936
  const RZ0 = -0.63, RZ1 = -0.22, RY = Y0 + 0.035;
  put(K.box(2 * BX, 0.035, RZ1 - RZ0, PAPER, 0.03), 0, Y0, (RZ0 + RZ1) / 2);
  for (const x of [-BX + 0.02, 0, BX - 0.02]) put(K.box(0.035, 0.03, RZ1 - RZ0 - 0.06, K.INK, 0.01, { edges: false }), x, RY, (RZ0 + RZ1) / 2);
  // 数字印在刻度线左边：左半到 75968 为止，右半到 151936 为止
  put(K.silk('75968', 0.82, RZ1 - RZ0 - 0.04, { ink: K.INK }), -0.47, RY + 0.012, (RZ0 + RZ1) / 2);
  put(K.silk('151936', 0.9, RZ1 - RZ0 - 0.04, { ink: K.INK }), BX - 0.51, RY + 0.012, (RZ0 + RZ1) / 2);

  // ── 分数托槽：左格 = 前半张词表的分数，右格 = 后半张
  const TZ = -0.03, TD = 0.32, TY = Y0 + 0.04;
  put(K.box(2 * BX, 0.04, TD, STEEL, 0.05), 0, Y0, TZ);
  const barW = BX - GAP - 0.1;
  [0, 1].forEach((h) => reg(put(K.box(barW, 0.09, TD - 0.08, RC[h], 0.04), halfX(h), TY, TZ),
    (st) => [RC[h], st.mode === 'head' && (st.rank === 0 || h === 1) ? 1 : 0]));
  reg(put(dashBox(barW, 0.09, TD - 0.08), halfX(0), TY, TZ), (st) => [IRON, st.mode === 'head' && st.rank === 1 ? 1 : 0], false);

  // ── gather 箭头（平躺，指向 -x）：rank 0 从右边收进来；rank 1 从自己那格往左交出去
  const AZ = 0.33, AY = Y0 + 0.01;
  const arrow = (x0, x1, col) => {
    const g = new T.Group(), len = x0 - x1, hl = 0.26;
    const head = new T.ConeGeometry(0.13, hl, 16);
    head.rotateZ(Math.PI / 2);
    g.add(K.at(K.box(len - hl, 0.05, 0.09, col, 0.02, { edges: false }), x1 + hl + (len - hl) / 2, 0, AZ));
    g.add(K.at(K.solid(head, col, { edges: false }), x1 + hl / 2, 0.06, AZ));
    g.children[0].position.y = 0.035;
    return put(g, 0, AY, 0);
  };
  const arrIn = arrow(w / 2 - 0.04, GAP + 0.15, RC[1]), arrOut = arrow(BX - 0.15, -w / 2 + 0.06, RC[1]);
  for (const [a, r] of [[arrIn, 0], [arrOut, 1]]) for (const m of a.children) reg(m, (st) => [RC[1], st.mode === 'head' && st.rank === r ? 1 : 0]);

  // ── 两侧的小台：左查表、右打分
  const CW = 0.62, CX = w / 2 - 0.05 - CW / 2, CZ0 = -1.42, CZ1 = 0.14, CY = Y0 + 0.05;
  for (const s of [-1, 1]) put(K.box(CW, 0.05, CZ1 - CZ0, lite, 0.06), s * CX, Y0, (CZ0 + CZ1) / 2);
  const inkL = K.inkOn(lite);
  put(K.silk('查表', CW - 0.06, 0.36, { ink: inkL }), -CX, CY + 0.012, CZ1 - 0.22);
  put(K.silk('打分', CW - 0.06, 0.36, { ink: inkL }), CX, CY + 0.012, CZ0 + 0.24);

  // 查表：一只斗，顶上一个 +（查完两卡相加），前面两枚 token
  const HZ = -0.86, HH = 0.27;
  reg(put(K.cyl(0.19, HH, STEEL, { rTop: 0.26 }), -CX, CY, HZ), (st) => [st.mode === 'embed' ? RC[st.rank] : STEEL, 1]);
  const plusG = put(new T.Group(), -CX, CY + HH + 0.005, HZ);
  for (const r of [0, Math.PI / 2]) {
    const bar = put(K.box(0.34, 0.06, 0.08, K.INK, 0.02, { edges: false }), 0, 0, 0, plusG);
    bar.rotation.y = r + Math.PI / 4;   // 斜 45°，默认视角下才看得出是 +
    reg(bar, (st) => [st.mode === 'embed' ? '#ffffff' : K.INK, 1]);
  }
  const TOKZ = -0.38;
  EMBED_HIT.forEach((id, j) => {   // j = 0：872（前半），j = 1：151644（后半）
    const owner = id < HALF ? 0 : 1;
    reg(put(K.box(0.24, 0.06, 0.24, PAPER, 0.03), -CX + (j ? 0.15 : -0.15), CY, TOKZ),
      (st) => (st.mode !== 'embed' ? [PAPER, 1] : owner === st.rank ? [RC[st.rank], 1] : [PAPER, 0.35]));
  });

  // 打分：一列位置，分 3 组（A、B、C 三条序列），每组最后一个亮
  const GROUPS = [3, 2, 1], TP = 0.145, TGAP = 0.1, tiles = [];
  let z = CZ0 + 0.47;
  GROUPS.forEach((n, gi) => {
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const t = reg(put(K.box(CW - 0.14, 0.05, TP - 0.04, PAPER, 0.02), CX, CY, z + TP / 2),
        (st) => (st.mode === 'head' ? (last ? [RC[st.rank], 1] : [PAPER, 0.35]) : [last ? dark : PAPER, 1]));
      if (last) tiles.push([CX, CY + 0.05, z + TP / 2]);
      z += TP;
    }
    z += TGAP;
  });

  // ── 名字牌；gather 牌（rank 0：收 rank 1 的那半；rank 1：交给 rank 0）
  const NZ0 = 0.54, NZ1 = 1.42, NX0 = -1.52, NX1 = 1.0;
  put(K.box(NX1 - NX0, 0.06, NZ1 - NZ0, dark, 0.08), (NX0 + NX1) / 2, Y0, (NZ0 + NZ1) / 2);
  if (label) put(K.silk(label, NX1 - NX0 - 0.1, NZ1 - NZ0 - 0.04, { sub, ink: '#ffffff' }), (NX0 + NX1) / 2, Y0 + 0.072, (NZ0 + NZ1) / 2);
  const GX0 = 1.1, GX1 = w / 2 - 0.06, GZ0 = 0.6, GZ1 = 1.36;
  reg(put(K.box(GX1 - GX0, 0.05, GZ1 - GZ0, STEEL, 0.06), (GX0 + GX1) / 2, Y0, (GZ0 + GZ1) / 2),
    (st) => [st.mode === 'head' ? RC[1] : STEEL, 1]);
  const tagText = [0, 1].map((r) => {
    const g = put(new T.Group(), (GX0 + GX1) / 2, Y0 + 0.062, (GZ0 + GZ1) / 2);
    for (const [ink, on] of [[K.INK, false], ['#ffffff', true]]) {
      const s = put(K.silk('gather', GX1 - GX0 - 0.08, GZ1 - GZ0 - 0.06, { sub: r ? '→ rank 0' : '← rank 1', ink }), 0, 0, 0, g);
      s.userData.on = on;
    }
    return g;
  });

  // ── 状态
  let cur = { rank: 0, mode: null }, gen = 0;
  const apply = (st, k, from) => {
    ctl.forEach((it, i) => {
      const [c, o] = it.f(st), tc = new T.Color(c);
      look(it, k >= 1 ? tc : from[i].c.clone().lerp(tc, k), from[i].o + (o - from[i].o) * k);
    });
    tagText.forEach((g, r) => {
      g.visible = r === st.rank;
      for (const s of g.children) s.visible = s.userData.on === (st.mode === 'head');
    });
  };
  apply(cur, 1, ctl.map((it) => ({ c: it.c, o: it.o })));

  return {
    group,
    top: Y0,
    stand: [-w / 2 + 0.44, 0.98],
    set(state, animate) {
      const st = { rank: state && state.rank === 1 ? 1 : 0, mode: state && (state.mode === 'embed' || state.mode === 'head') ? state.mode : null };
      cur = st;
      const mine = ++gen, from = ctl.map((it) => ({ c: it.c.clone(), o: it.o }));
      if (!animate) { apply(st, 1, from); return; }
      K.tween(450, (k) => { if (mine === gen) apply(st, k, from); });
    },
    legend: [
      { at: [halfX(0), Y0 + BH, pageZ],
        title: '每卡只有半本',
        text: '共 151936 行，rank 0 存前 75968 行，rank 1 存后半。',
        ref: ['nanovllm/layers/embed_head.py', 21, 24] },
      { at: [-CX, CY + HH + 0.06, HZ],
        title: '查表后相加',
        text: '不归本卡的 token 查出 0；两卡 all_reduce 相加得完整向量。',
        ref: ['nanovllm/layers/embed_head.py', 40, 41] },
      { at: tiles[0],
        title: '只取最后位置',
        text: 'prefill 时每条序列只拿最后一个位置去算词表分数，其余位置不算。',
        ref: ['nanovllm/layers/embed_head.py', 58, 60] },
      { at: [halfX(1), TY + 0.09, TZ],
        title: '拼成整张给 0',
        text: '各算半张分数，gather 给 rank 0 拼整张，rank 1 得 None',
        ref: ['nanovllm/layers/embed_head.py', 62, 65] },
    ],
  };
}

// ───────────────────────── 进入内部：词表切两半，查表怎么相加、打分怎么拼接 ─────────────────────────
//
// 画面上下两块板是两张卡（上 rank 0、下 rank 1），中间一条窄道放两卡之间的东西（NCCL 通信、共享内存、数据标签）。
// 左半是查表（词嵌入），右半是打分（输出层）。每块板的最左边是站台：rank 名牌、函数牌、这张卡的主线程小人（rank 0 橙、rank 1 蓝）。
// 小人只站在站台上（它在 CPU 上执行这几行、把活派给 GPU），不陪着算子走，也不站到 all_reduce / gather 的台子上。
//
// 部件 → 源码（nanovllm/layers/embed_head.py，另注明的除外）
//   num_embeddings_per_partition 名牌 + 金色值     151936 // 2 = 75968                                         :21
//   vocab_start_idx / vocab_end_idx 名牌 + 金色值  75968 × rank、起点 + 75968（只在用到它们的几步出现）         :22-23
//   亮绿长条 = 本卡的 weight（从左到右按词号排）   (75968, 1024)；另一半画成半透明虚线：本卡没有             :24
//   窄道里的 loaded_weight 长条                     装载时读进来的整张；narrow 截自己那段                      :27-32
//   查表的表：下标 | x | mask | x（新）| y          forward 的四步：mask、减起点、查表、清零                   :35-40
//   查表时 weight 长条上的橙色刻痕 + 行号牌         F.embedding 按本地行号取的那一行                           :38
//   窄道里的 all_reduce 台子                        两卡的 y 逐个相加，两边都拿到                              :41
//   站台上的 "weight · 和词嵌入同一块"              lm_head.weight 就是 embed_tokens.weight                    qwen3.py:202-203
//   打分：cu_seqlens_q | hidden_states 分段 | last_indices   Context 里的分段、每段最后一行、挑出来的行号     :57-60；context.py:8
//   打分的表：x（3 行）| logits 左栏 | logits 右栏  每卡只算自己那半词表的分数，按拼接后的列摆                 :61
//   all_logits[0] / [1] + gather 台子 / None        rank 0 备空位收、rank 1 给 None；拼成整张                    :63-65
//   窄道里的共享内存（下一轮开头）                  采样结果怎么到 rank 1：下一轮 seqs 经共享内存送过去         model_runner.py:76-89
//   窄道里的灰色数据标签                            这一步用的是第几轮的数据
//   "三种绿"小图例                                  查表这半摆在左站台 rank 0 一侧；打分这半只在换段那步摆在右边空地上
//   rank 0 查表的两道刻痕 + 各自的短线和行号牌       行 0、行 872 挨得太近，牌子一左一右分开标
//
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；浅橙 = 前几步碰过的；金 = 算定的值；墨色牌 = 比较 / 计算结果，用完就收；
// 深灰白字 = 变量名牌；半透明 + 虚线边 = 本卡没有 / 空位 / None / 假设。三种绿是零件主色的深浅：深绿 = 区域名，浅绿 = 函数牌，亮绿 = weight。
// 数据：story.md 第 7 节——C 的开头两个 token 151644、872【外部】，第 2 轮 cu_seqlens_q = [0, 255, 273, 283]，第 3 轮 decode，第 1 轮 A 分段算。
const VOC = 151936, PER = VOC / 2;
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const RC = [opts.threads.caller, opts.threads.r1];
  const LGREY = '#e9ecef', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';
  const PADC = '#f1f3f5', FNC = K.shade(color, 1.65), WTC = K.shade(color, 1.3), SECC = K.shade(color, 0.62);

  // ── 尺寸
  const W = 28, D = 14.8, FT = 0.12, PT = FT + 0.04, Y = PT + 0.32;   // 地板；台面顶；箭头高度
  const sg = (r) => (r ? 1 : -1);                                    // rank 0 在 -z，rank 1 在 +z
  // 查表（x < 0）
  const ST_E = -12.35, ST_EW = 2.9, IDX_X = -10.35;                  // 站台、"下标"一列
  const X_X = -8.95, M_X = -7.5, L_X = -5.85, Y_X = -2.625;          // x | mask | x（新）| y 四列的中心
  const X_W = 1.5, M_W = 1.1, L_W = 1.9, Y_W = 4.25, HD = 0.62;   // 四列的宽；表头的深
  const GX0 = -9.7, GX1 = -0.5, GMID = (GX0 + GX1) / 2;              // weight 长条：左端词 0，右端词 151935
  const gx = (row) => GX0 + (GX1 - GX0) * row / VOC;
  const EZ = [
    { row: [-2.85, -1.9], hdr: -3.68, bar: -4.55, s: [-5.45, -6.3], lab: -5.7 },
    { row: [2.35, 3.3], hdr: 1.55, bar: 4.2, s: [5.1, 5.95], lab: 5.3 },
  ];
  // 打分（x > 0）
  const ST_H = 2.0, ST_HW = 3.3;
  // hidden_states 竖着画成一列：每条序列一段（前面那些行）+ 一格（最后一行）。x、logits 的行和"最后一行"那一格对齐
  const HC_X = 4.9, HC_W = 2.2, HX_X = 7.45, HX_W = 1.7, LF_X = 9.775, LF_W = 2.65, LB_X = 12.5, LB_W = 2.6, NM_X = 5.0;
  const SEG_D = 0.55, STR_D = 0.62, GAP_D = 0.05;
  const colZ = (t) => {   // t = 这一列顶边的 z；返回每段 [段中心, 最后一行中心]
    const out = [];
    for (let k = 0; k < 3; k++) { const a = t + k * (SEG_D + STR_D + 2 * GAP_D); out.push([a + SEG_D / 2, a + SEG_D + GAP_D + STR_D / 2]); }
    return out;
  };
  const HZ = [
    { cu: -6.85, li: -6.08, hdr: -5.4, al: -6.25, col: colZ(-5.06) },
    { hdr: 1.5, col: colZ(1.85), li: 6.08, cu: 6.85 },
  ];
  HZ.forEach((z) => { z.row = z.col.map((c) => c[1]); });
  const STZ = { rank: 1.75, fn: 3.25, tie: 4.55, man: 6.55 };          // 站台上各物件离中线的距离

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 调淡：这一步不看的列（字和底板一起变淡）
  const faded = (g) => {
    g.traverse((o) => {
      if (!o.material) return;
      o.material = o.material.clone();
      o.material.transparent = true;
      o.material.opacity = (o.material.opacity ?? 1) * 0.3;
      o.material.depthWrite = false;
    });
    return g;
  };
  function dashRect(w, d, col, t = 0.06) {
    const g = new THREE.Group(), DL = 0.24, GAP = 0.14;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = step - GAP;
        const m = K.box(horiz ? l : t, 0.03, horiz ? t : l, col, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, true, -d / 2); side(w, true, d / 2); side(d, false, -w / 2); side(d, false, w / 2);
    return noShadow(g);
  }
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length, tw = o.tw ?? w - 0.12;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, tw, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.8) => plate(t, w, d, col, { h: 0.1 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY });
  function ring(w, d, col, h = 0.05) { return noShadow(K.box(w, h, d, col, 0.08)); }
  // 金色的值；hot = 这一步刚算出来，底下垫一圈橙
  function goldv(t, w, d, hot) {
    const g = new THREE.Group();
    if (hot) g.add(ring(w + 0.2, d + 0.2, CALL));
    g.add(plate(t, w, d, GOLD, { h: 0.12 }));
    return noShadow(g);
  }
  function greenKey(w, d) {   // 三种绿：零件主色的深浅，各代表什么；色块本身就是样子
    const g = new THREE.Group(), rd = (d - 0.2) / 4;
    g.add(K.box(w, 0.06, d, PAPER, 0.06));
    g.add(K.at(K.silk('三种绿', w - 0.3, rd - 0.08, { ink: DGREY }), 0, 0.072, -d / 2 + 0.1 + rd / 2));
    [[SECC, '区域名'], [FNC, '此刻的函数'], [WTC, 'weight 本身']].forEach(([c, t], i) =>
      g.add(K.at(plate(t, w - 0.3, rd - 0.08, c, { h: 0.06 }), 0, 0.06, -d / 2 + 0.1 + rd * (i + 1.5))));
    return noShadow(g);
  }
  const machine = (lines, w, d) => plate(lines, w, d, MGREY, { h: 0.3 });
  function arrow(col) {
    const g = new THREE.Group(), sgeo = new THREE.BoxGeometry(1, 0.075, 0.075), hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    sgeo.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sgeo, col, { edges: false }), head = K.solid(hg, col, { edges: false });
    g.add(shaft, head);
    g.userData = { shaft, head };
    return g;
  }
  const VXU = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  function aim(g, a, b) {
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.position.set(a[0], a[1], a[2]);
    if (len > 1e-6) g.quaternion.setFromUnitVectors(VXU, dir.multiplyScalar(1 / len));
    g.userData.shaft.scale.x = Math.max(len - 0.28, 0.001);
    g.userData.head.position.x = len - 0.15;
    return g;
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }

  // ── 常驻：地板、台面、rank 名牌
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const [x0, x1] of [[-13.8, -0.2], [0.2, 13.8]]) for (const [z0, z1] of [[-7.2, -1.15], [-0.95, 0.95], [1.15, 7.2]]) {
    put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  }
  for (const r of [0, 1]) for (const [x, w] of [[ST_E, ST_EW], [ST_H, ST_HW]]) {
    put(group, plate('rank ' + r + ' · GPU ' + r, w, 0.8, SECC), x, PT, sg(r) * STZ.rank);
  }

  // ── 数据
  const TOK = ['151644', '872'], POS = ['273', '274'];               // C 的开头两个 token，在第 2 轮 283 个里的下标（从 0 数）
  const EMB = [
    { start: 0, end: PER, mask: ['否', '是'], loc: ['0', '872'], glob: [0, 872],
      calcM: ['0 ≤ 151644 < 75968？否', '0 ≤ 872 < 75968？是'],
      calcL: ['(151644−0)×0 = 0', '(872−0)×1 = 872'],
      look: ['词 0 的向量 · 不是它的', '词 872 的向量'], wrong: [true, false] },
    { start: PER, end: VOC, mask: ['是', '否'], loc: ['75676', '0'], glob: [151644, PER],
      calcM: ['75968 ≤ 151644 < 151936？是', '75968 ≤ 872 < 151936？否'],
      calcL: ['(151644−75968)×1 = 75676', '(872−75968)×0 = 0'],
      look: ['词 151644 的向量', '词 75968 的向量 · 不是它的'], wrong: [false, true] },
  ];
  const SUM = ['词 151644 的向量', '词 872 的向量'];
  // 每种情形：segs 每条序列"前面那些行"的说明（null = 没有）；rows 最后一行；cu / li 两个列表（null = 没有）；xs x 那几行；L 序列名
  const MODES = {
    p2: { segs: ['A 第 0–253 行', 'B 第 255–271 行', 'C 第 273–281 行'], rows: ['第 254 行', '第 272 行', '第 282 行'],
      cu: [0, 255, 273, 283], li: [254, 272, 282], xs: ['A 最后一行', 'B 最后一行', 'C 最后一行'], L: ['A', 'B', 'C'] },
    dec: { segs: [null, null, null], rows: ['第 0 行 · A#1', '第 1 行 · B#1', '第 2 行 · C#1'],
      cu: null, li: null, xs: ['A#1', 'B#1', 'C#1'], L: ['A', 'B', 'C'] },
    chunk: { segs: ['A 第 0–510 行'], rows: ['第 511 行'], cu: [0, 512], li: [511], xs: ['A 第 511 行'], L: ['A'] },
  };
  const TAGS = {
    e2: { p: [-7.3, 0], w: 3.8, lines: ['数据：第 2 轮', 'prefill · 283 个 token'] },
    h2: { p: [HC_X, 0], w: 2.4, lines: ['数据：第 2 轮', 'prefill · 283 行'] },
    h3: { p: [HC_X, 0], w: 2.4, lines: ['数据：第 3 轮', 'decode · 3 行'] },
    h1: { p: [HC_X, 0], w: 2.4, lines: ['数据：第 1 轮', 'prefill · 512 行'] },
  };
  const LV_X = (k) => 6.75 + 1.05 * k;                                // 列表里第 k 个值的 x

  // ── 状态 → 画面（同 blockmanager 的做法：按名字建一次，之后只改显隐和位置）
  // 状态字段（都可省）：
  //   sec 'e' | 'h'  小人和函数牌站在哪一半     fn [两行]  函数牌     tie 1|2  站台上的"同一块 weight"（1 = 这一步）
  //   per / se 1|2   每卡行数、起止（1 = 这一步算出）    wt 'empty' | 'full'  本卡 weight 长条    disk  窄道里的 loaded_weight
  //   x / mask / loc   查表的前三列    dim ['x','m','l']  调淡的列    y [rank 0 的阶段, rank 1 的]：'look' | 'zero' | 'sum'
  //   look [r…]  rank r 的 weight 上画出查表的刻痕；lab r  刻痕旁的行号牌；old  刻痕是前几步的（浅橙）
  //   hot [...]  这一步读写的：'w1'（rank 1 的 weight）、'x0'、'm1'、'l0'、'y1'（整列）、'y0.0'（单格）
  //   ar 1|2  all_reduce 台子（2 = 带箭头）   gm  gather 台子 + 箭头    shm  下一轮开头的共享内存    tag  数据标签（TAGS 的键）
  //   H { mode, cu, hid, li, strip, x, sel, lg, al, ga, cat, foot }  打分那一半；1 = 这一步写、2 = 之前写好
  //   ink [[x, z, 宽, 深, [行…]]…]  墨色结果牌    banner { kind: 'hypo' | 'jump', at: 'e' | 'h', p, lines }
  function build(s, want) {
    const hot = new Set(s.hot || []), dim = new Set(s.dim || []);
    const fd = (k, make) => (dim.has(k) ? () => faded(make()) : make), dk = (k) => (dim.has(k) ? '|d' : '');
    const sec = s.sec || 'e', SX = sec === 'h' ? ST_H : ST_E, SW = sec === 'h' ? ST_HW : ST_EW;
    // 站台：函数牌 + 小人
    for (const r of [0, 1]) {
      if (s.fn) want(`fn${r}|${sec}|${s.fn.join('|')}`, () => plate(s.fn, SW, 1.2, FNC), [SX, PT, sg(r) * STZ.fn]);
      want('man' + r, () => person(RC[r]), [SX, PT, sg(r) * STZ.man]);
      if (s.tie) want(`tie${r}|${s.tie}`, () => plate(['weight', '和词嵌入同一块'], ST_HW, 1.2, s.tie === 1 ? CALL : WTC), [ST_H, PT, sg(r) * STZ.tie]);
    }
    // 两半的标题（横幅占了就不放）
    const ban = s.banner;
    if (!(ban && ban.at === 'e')) want('tE', () => plate(['查表', 'embed_tokens'], ST_EW, 1.5, SECC), [ST_E, PT, 0]);
    if (!(ban && ban.at === 'h')) want('tH', () => plate(['打分', 'lm_head'], ST_HW, 1.5, SECC), [ST_H, PT, 0]);
    // 三种绿的小图例（页面左下的颜色图例里没有绿）：查表这半摆在左站台 rank 0 一侧；打分这半只在换段那一步摆在右边空地上
    if (sec === 'e') want('keyE', () => greenKey(2.8, 2.3), [ST_E, PT, -5.05]);
    if (sec === 'h' && !s.H && !s.shm) want('keyH', () => greenKey(3.8, 3.2), [5.85, PT, -3.0]);
    if (s.tag) {
      const t = TAGS[s.tag];
      want('tag|' + s.tag, () => plate(t.lines, t.w, 1.3, LGREY, { ink: INK }), [t.p[0], PT, t.p[1]]);
    }

    // ── 查表
    for (const r of [0, 1]) {
      const z = EZ[r], e = EMB[r];
      if (s.se) {
        [['vocab_start_idx', e.start], ['vocab_end_idx', e.end]].forEach(([nm, v], k) => {
          const vw = 1.5, nw = 4.4, cx = Math.min(Math.max(gx(v), GX0 + vw / 2), GX1 - vw / 2);   // 值摆在长条上对应的一端，名牌放在有空的一边
          const nx = cx + vw / 2 + 0.1 + nw <= GX1 + 0.01 ? cx + vw / 2 + 0.1 + nw / 2 : cx - vw / 2 - 0.1 - nw / 2;
          want(`sen${r}${k}`, () => plate(nm, nw, 0.75, NAME), [nx, PT, z.s[k]]);
          want(`sev${r}${k}|${s.se}`, () => goldv(String(v), vw, 0.75, s.se === 1), [cx, PT, z.s[k]]);
        });
      }
      if (s.wt) {
        const a = gx(e.start), b = gx(e.end), oa = r ? GX0 : GMID, ob = r ? GMID : GX1;
        const full = s.wt === 'full', hc = hot.has('w' + r) ? CALL : full ? WTC : PAPER;
        const label = full ? (r ? 'weight：词 75968–151935' : 'weight：词 0–75967') : 'weight · 还是空的';
        // 字只占中间，两端留给查表的刻痕
        want(`bar${r}|${label}|${hc}`, () => plate(label, b - a - 0.04, 0.85, hc, { h: 0.14, tw: b - a - 1.3 }), [(a + b) / 2, PT, z.bar]);
        want('barg' + r, () => ghost('另一半 · 不在本卡', ob - oa - 0.04, 0.85), [(oa + ob) / 2, PT, z.bar]);
      }
      if ((s.look || []).includes(r)) {
        const tc = s.old ? TRAIL : CALL;
        e.glob.forEach((g, j) => {
          let x = Math.min(Math.max(gx(g), GX0 + 0.09), GX1 - 0.09);
          if (r === 0 && j === 1) x = GX0 + 0.09 + 0.45;   // 872 离开头只有 0.05 个单位，错开一点才分得清两道
          want(`sl${r}${j}|${tc}`, () => noShadow(K.box(0.18, 0.3, 1.0, tc, 0.03)), [x, PT, z.bar]);
          if (s.lab === 0 && r === 0) {   // 两道挨着：各拉一根短线到自己的行号牌，牌子一左一右
            want(`ll0${j}|${tc}`, () => noShadow(K.box(0.07, 0.06, 0.45, tc, 0.01, { edges: false })), [x, PT, z.bar - 0.5 - 0.225]);
            const [t, w] = j ? ['行 872', 1.5] : ['行 0', 1.1];
            want('lab0' + j, () => plate(t, w, 0.7, PAPER, { h: 0.08 }), [j ? x + 0.1 + w / 2 : x - 0.1 - w / 2, PT, z.bar - 0.95]);
          }
        });
        if (s.lab === 1) {
          [[['本地行 0', '= 词 75968'], 2.1, GMID + 1.05], [['本地行 75676', '= 词 151644'], 2.3, GX1 - 1.15]]
            .forEach(([lines, w, x], k) => want(`lab1${k}`, () => plate(lines, w, 1.1, PAPER, { h: 0.08 }), [x, PT, z.lab]));
        }
        if (s.lab === 0 && r === 0) want('lab0x', () => plate(['两行都在', '前半张的最开头'], 3.4, 1.0, PAPER, { h: 0.08 }), [GX0 + 1.7, PT, z.bar - 1.95]);
      }
      if (s.x) {
        want('hi' + r + dk('x'), fd('x', () => K.silk('下标', 0.95, 0.5, { ink: DGREY })), [IDX_X, PT + 0.012, z.hdr]);
        want('hx' + r + dk('x'), fd('x', () => plate('x', X_W - 0.1, HD, NAME)), [X_X, PT, z.hdr]);
        [0, 1].forEach((j) => {
          want(`i${r}${j}` + dk('x'), fd('x', () => cell(POS[j], 0.8, LGREY, 0.85)), [IDX_X, PT, z.row[j]]);
          const c = hot.has('x' + r) ? CALL : PAPER;
          want(`x${r}${j}|${c}` + dk('x'), fd('x', () => cell(TOK[j], X_W, c, 0.85)), [X_X, PT, z.row[j]]);
        });
      }
      if (s.mask) {
        want('hm' + r + dk('m'), fd('m', () => plate('mask', M_W - 0.1, HD, NAME)), [M_X, PT, z.hdr]);
        [0, 1].forEach((j) => {
          const c = hot.has('m' + r) ? CALL : PAPER;
          want(`m${r}${j}|${c}` + dk('m'), fd('m', () => cell(e.mask[j], M_W, c, 0.85)), [M_X, PT, z.row[j]]);
        });
      }
      if (s.loc) {
        want('hl' + r + dk('l'), fd('l', () => plate('x（新）', L_W - 0.1, HD, NAME)), [L_X, PT, z.hdr]);
        [0, 1].forEach((j) => {
          const c = hot.has('l' + r) ? CALL : PAPER;
          want(`l${r}${j}|${c}` + dk('l'), fd('l', () => cell(e.loc[j], L_W, c, 0.85)), [L_X, PT, z.row[j]]);
        });
      }
      const ys = s.y && s.y[r];
      if (ys) {
        want('hy' + r, () => plate('y', 1.0, HD, NAME), [Y_X - Y_W / 2 + 0.55, PT, z.hdr]);
        if (!s.ar) want('hys' + r, () => K.silk('每行 1024 个数', 2.8, 0.5, { ink: DGREY }), [Y_X + 0.75, PT + 0.012, z.hdr]);
        [0, 1].forEach((j) => {
          const hv = hot.has('y' + r) || hot.has(`y${r}.${j}`);
          if (ys === 'sum') {
            want(`y${r}${j}|sum|${hv ? 1 : 0}`, () => goldv(SUM[j], Y_W - 0.1, 0.72, hv), [Y_X, PT, z.row[j]]);
          } else {
            const t = ys === 'zero' && e.wrong[j] ? '0, 0, 0, …, 0' : e.look[j];
            const c = hv ? CALL : PAPER;
            want(`y${r}${j}|${t}|${c}`, () => cell(t, Y_W, c, 0.85), [Y_X, PT, z.row[j]]);
          }
        });
      }
    }
    if (s.per) {   // 两卡各算一份，值一样，画在中间一份
      want('pern', () => plate(['num_embeddings', '_per_partition'], 3.3, 1.5, NAME), [GX0 + 1.65, PT, 0]);
      want('perv|' + s.per, () => goldv('75968', 1.5, 1.2, s.per === 1), [GX0 + 4.2, PT, 0]);
    }
    if (s.disk) {
      want('dskN', () => plate('loaded_weight', 2.6, 0.6, NAME), [GX0 + 1.3, PT, 0.52]);
      want('dskS', () => K.silk('磁盘上读出的整张 (151936, 1024)', 5.0, 0.5, { ink: DGREY }), [GX0 + 5.3, PT + 0.012, 0.52]);
      want('dskL', () => ghost('前半 · rank 1 不要', GMID - GX0 - 0.04, 0.8), [(GX0 + GMID) / 2, PT, -0.4]);
      want('dskR', () => plate('后半 75968 行 · 截下来', GX1 - GMID - 0.04, 0.8, CALL, { h: 0.14 }), [(GMID + GX1) / 2, PT, -0.4]);
      arr(want, 'dskA', [GX1 - 0.6, Y, 0.05], [GX1 - 0.6, Y, EZ[1].bar - 0.5], CALL);
    }
    if (s.ar) {
      want('arm', () => machine(['all_reduce', '两卡的 y 逐个相加'], Y_W, 1.2), [Y_X, PT, 0]);
      if (s.ar === 2) for (const r of [0, 1]) {
        const zr = EZ[r].row[r ? 0 : 1] - sg(r) * 0.44;   // 离窄道近的那一行的边
        arr(want, 'ai' + r, [Y_X - 0.9, Y, zr], [Y_X - 0.9, Y, sg(r) * 0.62], CALL);
        arr(want, 'ao' + r, [Y_X + 1.3, Y, sg(r) * 0.62], [Y_X + 1.3, Y, zr], CALL);
      }
    }

    // ── 打分
    const h = s.H;
    if (h) {
      const M = MODES[h.mode || 'p2'], n = M.rows.length;
      for (const r of [0, 1]) {
        const z = HZ[r];
        const list = (key, name, vals, st, ghostText, shift = 0) => {   // shift：last_indices 的每个值摆在算出它的那个 cu 值正下方
          want(key + 'n' + r, () => plate(name, 2.4, 0.58, NAME), [NM_X, PT, z[key]]);
          if (vals) vals.forEach((v, k) => want(`${key}${r}${k}|${v}|${st}`, () => (st === 1 ? goldv(String(v), 0.95, 0.56, true) : st === 2 ? goldv(String(v), 0.95, 0.56) : cell(String(v), 0.95, st === 3 ? CALL : PAPER, 0.58)), [LV_X(k + shift), PT, z[key]]));
          else want(key + 'g' + r, () => ghost(ghostText, 4.1, 0.58), [LV_X(0) + 1.6, PT, z[key]]);
        };
        if (h.cu) list('cu', 'cu_seqlens_q', M.cu, h.cu === 1 ? 3 : 0, 'decode：None');
        if (h.li) list('li', 'last_indices', M.li, h.li, '不挑', 1);
        if (h.hid) {
          want('hidn' + r, () => plate('hidden_states', HC_W, 0.5, NAME), [HC_X, PT, z.hdr]);
          const sc = h.strip === 1 ? CALL : h.strip === 2 ? TRAIL : PAPER;
          for (let k = 0; k < n; k++) {
            if (M.segs[k]) want(`seg${r}${k}|${M.segs[k]}`, () => cell(M.segs[k], HC_W, LGREY, SEG_D), [HC_X, PT, z.col[k][0]]);
            want(`str${r}${k}|${M.rows[k]}|${sc}`, () => cell(M.rows[k], HC_W, sc, STR_D), [HC_X, PT, z.col[k][1]]);
          }
        }
        if (h.x) {   // 形状印在名牌里，不另放小字（免得被标注的引线划过）
          want(`hxn${r}|${n}`, () => plate(`x  (${n}, 1024)`, HX_W - 0.1, 0.5, NAME), [HX_X, PT, z.hdr]);
          M.xs.forEach((t, j) => want(`hx${r}${j}|${t}|${h.x}`, () => cell(t, HX_W, h.x === 1 ? CALL : PAPER, STR_D), [HX_X, PT, z.row[j]]));
        }
        if (h.sel) for (let j = 0; j < n; j++) arr(want, `sel${r}${j}`, [HC_X + HC_W / 2 + 0.02, Y, z.row[j]], [HX_X - HX_W / 2 - 0.02, Y, z.row[j]], CALL);
        const own = r ? [LB_X, LB_W, '后半'] : [LF_X, LF_W, '前半'];
        const zc = (z.row[0] + z.row[n - 1]) / 2, zd = z.row[n - 1] - z.row[0] + STR_D;
        const cx = (LF_X - LF_W / 2 + LB_X + LB_W / 2) / 2, cw = LB_X + LB_W / 2 - (LF_X - LF_W / 2);
        if (h.lg && !h.cat) {
          want(`hln${r}|${n}`, () => plate(`logits  (${n}, 75968)`, own[1] - (r ? 0.6 : 0.1), 0.5, NAME), [own[0] - (r ? 0.25 : 0), PT, z.hdr]);   // rank 1 的右边让出 gather 箭头的路
          M.L.forEach((L, j) => want(`lg${r}${j}|${L}|${h.lg}`, () => cell(`${L} 的分数 · ${own[2]}`, own[1], h.lg === 1 ? CALL : PAPER, STR_D), [own[0], PT, z.row[j]]));
        }
        if (h.cat) {
          if (r === 0) {
            want('hcn' + n, () => plate(`logits  (${n}, 151936)`, LF_W - 0.1, 0.5, NAME), [LF_X, PT, z.hdr]);
            M.L.forEach((L, j) => want(`cat${j}|${L}|${h.cat}`, () => goldv(`${L} 对整张词表 151936 个词的分数`, cw - 0.2, STR_D - 0.04, h.cat === 1), [cx, PT, z.row[j]]));
          } else {
            want(`none1|${n}`, () => ghost(n > 1 ? ['logits = None', 'rank 1 不采样'] : 'rank 1：logits = None', cw - 0.1, zd), [cx, PT, zc]);
          }
        }
        if (h.al && !h.cat) {
          if (r === 0) {   // 两个空位：[0] 就是左栏这 3 行的位置（gather 时原样拷进去），[1] 是右栏的虚线格
            want('al0n', () => plate('all_logits[0]', LF_W - 0.1, 0.5, NAME), [LF_X, PT, z.al]);
            want('al1n', () => plate('all_logits[1]', LB_W - 0.1, 0.5, NAME), [LB_X, PT, z.al]);
            want('al0b', () => dashRect(LF_W + 0.22, zd + 0.22, DGREY, 0.07), [LF_X, PT + 0.125, zc]);
            M.L.forEach((L, j) => {
              if (h.ga) want(`ga${j}|${L}|${h.ga}`, () => cell(`${L} 的分数 · 后半`, LB_W, h.ga === 1 ? CALL : PAPER, STR_D), [LB_X, PT, z.row[j]]);
              else want(`alg${j}`, () => ghost('空', LB_W, STR_D - 0.04), [LB_X, PT, z.row[j]]);
            });
          } else {
            want('aln1', () => ghost(['all_logits', '= None'], LF_W, zd), [LF_X, PT, zc]);
          }
        }
      }
      if (h.foot) {
        want('ftF', () => K.silk('词 0–75967', LF_W - 0.1, 0.55, { ink: DGREY }), [LF_X, PT + 0.012, -0.62]);
        if (!s.gm) want('ftB', () => K.silk('词 75968–151935', LB_W - 0.1, 0.55, { ink: DGREY }), [LB_X, PT + 0.012, -0.62]);
      }
    }
    if (s.gm) {
      want('gm', () => machine(['gather', '只交给 rank 0'], LB_W - 0.2, 1.0), [LB_X, PT, 0.1]);
      arr(want, 'gin', [LB_X + 1.12, PT + 0.12, HZ[1].row[0] - 0.36], [LB_X + 1.12, PT + 0.2, 0.62], CALL);   // 贴着台面走，不压名牌
      arr(want, 'gout', [LB_X + 1.12, PT + 0.2, -0.42], [LB_X + 1.12, PT + 0.12, HZ[0].row[2] + 0.36], CALL);
    }
    if (s.shm) {   // 下一轮开头：rank 0 把这批序列写进共享内存，rank 1 读出来
      const SX0 = 7.6, SW0 = 5.6, SD = 1.9;
      want('shm0', () => plate(['rank 0 的 seqs：A、B、C', '每条只带 last_token', 'A#1、B#1、C#1'], SW0, SD, CALL, { tw: SW0 - 1.3 }), [SX0, PT, -3.3]);
      want('shmM', () => machine(['共享内存 "nanovllm"', 'pickle 后写进去，再置事件'], SW0, 1.3), [SX0, PT, 0]);
      want('shm1', () => plate(['rank 1 读出来，拼成', 'input_ids =', '[A#1, B#1, C#1]'], SW0, SD, CALL, { tw: SW0 - 1.3 }), [SX0, PT, 3.3]);
      arr(want, 'shA', [SX0 + 2.4, PT + 0.12, -3.3 + SD / 2 + 0.1], [SX0 + 2.4, PT + 0.12, -0.75], CALL);   // 贴着台面走、靠右端，不压字
      arr(want, 'shB', [SX0 + 2.4, PT + 0.36, 0.7], [SX0 + 2.4, PT + 0.12, 3.3 - SD / 2 - 0.1], CALL);
    }

    // ── 结果牌、横幅
    for (const [x, zz, w, d, lines] of s.ink || []) want(`ink|${lines.join('|')}|${x}|${zz}`, () => plate(lines, w, d, INK), [x, PT, zz]);
    if (ban) {
      const [bx, bz, bw, bd] = ban.p || (ban.at === 'e' ? [-11.75, 0, 4.0, 1.75] : [2.3, 0, 4.0, 1.75]);
      want(`ban|${ban.kind}|${ban.lines.join('|')}`, () => {
        const g = new THREE.Group();
        g.add(K.box(bw, 0.06, bd, INK, 0.08));
        g.add(K.at(plate(ban.lines, bw - 0.15, bd - 0.15, PAPER, { h: 0.06, dash: ban.kind === 'hypo' ? INK : undefined }), 0, 0.06, 0));
        return noShadow(g);
      }, [bx, PT, bz]);
      if (ban.kind === 'hypo') want('hypoF', () => dashRect(W - 0.25, D - 0.25, INK, 0.1), [0, PT + 0.01, 0]);
    }
  }
  function arr(want, key, a, b, col = INK) {
    want(key + '|' + col + '|' + a.join(',') + '|' + b.join(','), () => {
      const g = new THREE.Group();
      g.add(aim(arrow(col), [0, 0, 0], [b[0] - a[0], b[1] - a[1], b[2] - a[2]]));
      return noShadow(g);
    }, a);
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p) => wanted.set(key, { make, p }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice() };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点
  const top = (x, z, dy = 0.14) => [x, PT + dy, z];
  const seAt = (r, k) => { const v = [EMB[r].start, EMB[r].end][k]; return top(Math.min(Math.max(gx(v), GX0 + 0.75), GX1 - 0.75), EZ[r].s[k]); };
  const ownAt = (r) => top((gx(EMB[r].start) + gx(EMB[r].end)) / 2, EZ[r].bar, 0.18), othAt = (r) => top(r ? (GX0 + GMID) / 2 : (GMID + GX1) / 2, EZ[r].bar, 0.08);
  const eAt = (col, r, j) => top({ x: X_X, m: M_X, l: L_X, y: Y_X, i: IDX_X }[col], EZ[r].row[j]);
  const manAt = (r, x = ST_E) => [x, PT + 0.9, sg(r) * STZ.man];
  const hAt = (r, col, j) => top({ x: HX_X, f: LF_X, b: LB_X, c: (LF_X - LF_W / 2 + LB_X + LB_W / 2) / 2 }[col], HZ[r].row[j]);
  const strAt = (r, k) => top(HC_X, HZ[r].col[k][1]), segAt = (r, k) => top(HC_X, HZ[r].col[k][0]), lvAt = (key, k) => top(LV_X(k + (key === 'li' ? 1 : 0)), HZ[0][key], 0.18);

  // ── 每一步的底子
  const FN_E = ['embed_tokens', '.forward(x)'], FN_H = ['lm_head', '.forward(x)'];
  const E_READY = { sec: 'e', fn: FN_E, se: 2, wt: 'full', tag: 'e2' };                 // 装好权重之后（第 2 轮的查表）
  const E_LOC = { ...E_READY, x: 1, mask: 1, loc: 1 };                                   // 算完本地行号
  const E_LOOK = { ...E_LOC, se: 0 };                                                    // 起止值用完收掉
  const H_BASE = { ...E_LOOK, y: ['sum', 'sum'], tag: 'h2', sec: 'h', fn: FN_H, tie: 2 }; // 查表结束、进入输出层
  const P2 = { mode: 'p2', hid: 1, strip: 2, x: 2, foot: 1 };                          // 第 2 轮：3 行挑好了（cu_seqlens_q、last_indices 用完收掉）
  const yInk = (r, lines) => [0, 1].map((j) => [Y_X, EZ[r].row[j], Y_W, 0.8, [lines[j]]]);
  const laneE = [-7.25, 0, 4.7, 1.7], laneH = [8.95, 0.32, 4.6, 1.2], rowsH = [11.1, -2.88, 5.2, 1.7];   // 窄道里的结果牌；rank 0 分数区空着时的结果牌
  const E_WIDE = [-11.0, -3.4, -0.3, 3.8];                                              // 两卡的查表表格（含下标列）

  const steps = [
    { title: '词表切两半：各 75968 行',
      text: 'Qwen3-0.6B 的词表有 151936 个词【外部：模型的 config.json】，词嵌入就是一张 151936 行的表，每行是一个词的 1024 个数。本例两张卡【演示参数】，建模型时各建一个 VocabParallelEmbedding：tp_size = 2，先断言能整除，再算每卡管几行：151936 // 2 = 75968。上面一块板是 rank 0（你的进程），下面一块是 rank 1（spawn 出来的第二个进程），中间窄道放两卡之间的东西。',
      code: ['nanovllm/layers/embed_head.py', 17, 21],
      view: [-13.9, -5.5, -0.2, 5.5],
      state: { sec: 'e', fn: ['embed_tokens', '建模型时 · __init__'], per: 1, ink: [[-2.65, 0, 4.2, 1.6, ['151936 // 2', '= 75968']]] },
      notes: [
        { at: top(GX0 + 4.2, 0.55), title: '每卡管的行数', text: 'num_embeddings_per_partition：两张卡各算一份，都是 75968，这里只画一份。' },
        { at: top(-0.6, 0), title: '先断言能整除', text: '第 19 行：151936 % 2 == 0，不整除就直接报错。' },
        { at: manAt(1), title: '蓝色小人', text: 'rank 1 的主线程，在另一个进程里跑同样的代码。小人是 CPU 上的线程：执行这几行、把活派给 GPU，只站在站台上。' },
      ] },
    { title: 'rank 0 前半，rank 1 后半',
      text: '各卡按自己的 rank 定起止：vocab_start_idx = 75968 × rank，vocab_end_idx = 起点 + 75968。rank 0 管 [0, 75968)，rank 1 管 [75968, 151936)。然后各建一块 (75968, 1024) 的 weight，只放自己那半（亮绿长条，从左到右按词号排）；另一半在本卡上根本没有（虚线）。',
      code: ['nanovllm/layers/embed_head.py', 22, 24],
      view: [-10.5, -6.7, -0.3, 6.4],
      state: { sec: 'e', fn: ['embed_tokens', '建模型时 · __init__'], per: 2, se: 1, wt: 'empty',
        ink: [[-5.1, -2.4, 9.2, 1.7, ['vocab_start_idx = 75968 × 0 = 0', 'vocab_end_idx = 0 + 75968 = 75968']],
          [-5.1, 2.8, 9.2, 1.7, ['vocab_start_idx = 75968 × 1 = 75968', 'vocab_end_idx = 75968 + 75968 = 151936']]] },
      notes: [
        { at: seAt(1, 0), title: 'rank 1 从 75968 起', text: '它的第 0 行（从 0 数）就是整张词表的第 75968 行。' },
        { at: othAt(0), title: '本卡没有', text: 'rank 0 上根本不存后半张；后半的词只有 rank 1 查得到。' },
        { at: ownAt(1), title: '还是空的', text: 'torch.empty 只占好显存，数要等装载时填。' },
      ] },
    { title: '装载：只截自己那半',
      text: '加载权重时，loader 把磁盘上的 embed_tokens 整张 (151936, 1024) 读出来，交给 weight 自带的 weight_loader：start_idx = rank × 75968，narrow(0, start_idx, 75968) 只截出这一段行，拷进本卡的 weight。这里看 rank 1：截第 75968 行起的 75968 行。rank 0 同样做一遍，截的是从第 0 行起的。',
      code: ['nanovllm/layers/embed_head.py', 27, 32],
      view: [-10.5, -1.0, -0.3, 6.4],
      state: { sec: 'e', fn: ['embed_tokens', '装载 · weight_loader'], se: 2, wt: 'full', hot: ['w1'], disk: 1,
        ink: [[-7.5, 2.8, 4.4, 1.7, ['start_idx = 1 × 75968', 'narrow(0, 75968, 75968)']]] },
      notes: [
        { at: top(GX0 + 1.3, 0.52), title: '整张读进来', text: 'loaded_weight 是磁盘上的整张；每张卡都整张读，各截各的。' },
        { at: ownAt(1), title: '拷进本卡', text: 'param_data.copy_：rank 1 的 weight 里现在是词 75968–151935 的向量。' },
      ] },
    { title: '第 2 轮：C 开头的两个 token',
      text: '引擎主循环每调一次 step() 叫一轮。第 2 轮是 prefill：A 新算 255 个、B 18 个、C 10 个，共 283 个 token，两张卡拿到同一份 input_ids，模型第一件事是查词嵌入。283 个都走同样的几行，这里只跟两个：C 的开头 <|im_start|> = 151644 和 "user" = 872，下标 273、274（从 0 数；0–254 是 A 的，255–272 是 B 的）。C 套了聊天模板，Qwen3 的模板以 "<|im_start|>user" 开头，所以是这两个打头（模板和 token 号都由 Qwen3 的分词器决定【外部】）。',
      code: ['nanovllm/models/qwen3.py', 173, 178],
      view: [-13.9, -5.4, -5.0, 5.4],
      state: { ...E_READY, x: 1, hot: ['x0', 'x1'] },
      notes: [
        { at: top(-7.3 + 1.95, 0), title: '第 2 轮的数据', text: '查表这一半全程跟第 2 轮这 283 个 token 里的两个。' },
        { at: top(IDX_X - 0.45, EZ[1].row[1]), title: '下标 274', text: 'C 从下标 273 开始：A 占 0–254，B 占 255–272。' },
        { at: manAt(0), title: '两个主线程', text: '橙色、蓝色小人各在自己的进程里发起同一个 forward，GPU 上的活由它们派出去。' },
      ] },
    { title: 'mask：归不归本卡',
      text: 'tp_size > 1，先算 mask：x 在不在 [vocab_start_idx, vocab_end_idx) 里。rank 0 管 [0, 75968)：151644 不在、872 在 → [否, 是]；rank 1 管 [75968, 151936)：正好反过来 → [是, 否]。两卡的范围不重叠、又正好铺满，所以每个 token 恰好归一张卡。',
      code: ['nanovllm/layers/embed_head.py', 35, 36],
      view: E_WIDE,
      state: { ...E_LOC, hot: ['m0', 'm1'], loc: 0, ink: [0, 1].flatMap((r) => [0, 1].map((j) => [-3.65, EZ[r].row[j], 6.25, 0.8, [EMB[r].calcM[j]]])) },
      notes: [
        { at: top(-0.42, EZ[0].row[0]), title: 'rank 0：151644 → 否', text: '151644 不在前半，rank 0 查不到它。' },
        { at: top(-0.42, EZ[1].row[0]), title: 'rank 1：151644 → 是', text: '151644 在后半，归 rank 1。' },
        { at: top(-0.42, EZ[1].row[1]), title: '比较结果', text: '起点算在内、终点不算在内：[起点, 终点)。872 不在后半，归 rank 0。' },
      ] },
    { title: '减起点：变成本地行号',
      text: 'x = mask × (x − vocab_start_idx)：mask 的是当 1、否当 0。归本卡的减去起点，变成它在本卡 weight 里的行号（从 0 数）；不归本卡的乘以 0，一律变成 0。rank 0 → [0, 872]；rank 1 → [75676, 0]。变成 0 只是让下一步查表的下标合法，查出来的那行之后会被清掉。',
      code: ['nanovllm/layers/embed_head.py', 37, 37],
      view: E_WIDE,
      state: { ...E_LOC, hot: ['l0', 'l1'], ink: [...yInk(0, EMB[0].calcL), ...yInk(1, EMB[1].calcL)] },
      notes: [
        { at: top(-0.42, EZ[1].row[0]), title: '本地第 75676 行', text: '151644 − 75968 = 75676：在 rank 1 的 weight 里排第 75676 行（从 0 数）。' },
        { at: top(-0.42, EZ[0].row[0]), title: '不归本卡 → 0', text: '乘以 0 之后什么数都变成 0。' },
      ] },
    { title: 'rank 0 按行号找行',
      text: 'F.embedding(x, weight) 拿 x（新）里的数当行号，到本卡 weight 里找那一行。rank 0 找第 0 行和第 872 行，都在它那半张的最开头：872 只占 75968 行的 1% 多一点，两道橙色刻痕本该几乎重合，画面上错开了一点，各拉一根短线到自己的行号牌（左边行 0、右边行 872）。两张卡此刻同时在找，先看 rank 0。',
      code: ['nanovllm/layers/embed_head.py', 38, 38],
      view: [-11.2, -7.0, -4.4, -1.3],
      state: { ...E_LOOK, look: [0], lab: 0, hot: ['l0'], dim: ['x', 'm'] },
      notes: [
        { at: top(GX0 + 0.32, EZ[0].bar, 0.32), title: '第 0 行和第 872 行', text: 'x（新）的两个数 0、872 就是这两个行号；两道刻痕都在 weight 长条的最左端，各连着自己的行号牌。' },
        { at: top(L_X + 1.0, EZ[0].row[0]), title: '行号 0', text: '151644 不归 rank 0，借第 0 行凑数。' },
      ] },
    { title: 'rank 1 按行号找行',
      text: 'rank 1 找本地第 75676 行和第 0 行。本地第 75676 行 = 整张词表的第 75968 + 75676 = 151644 行，在它那半张的最末尾附近；本地第 0 行是整张的第 75968 行，在它那半张的开头。',
      code: ['nanovllm/layers/embed_head.py', 38, 38],
      view: [-11.0, 1.2, -0.3, 6.0],
      state: { ...E_LOOK, look: [1], lab: 1, hot: ['l1'], dim: ['x', 'm'] },
      notes: [
        { at: top(GX1 + 0.05, EZ[1].lab), title: '本地第 75676 行', text: '151644 离整张的末尾 151936 只差 292 行。' },
        { at: top(GMID + 0.05, EZ[1].lab + 0.3), title: '本地第 0 行', text: '872 不归 rank 1，借这一行凑数。' },
      ] },
    { title: '取出来放进 y',
      text: '找到的整行（1024 个数）取出来，成了 y 的一行。rank 0：词 0 的向量、词 872 的向量；rank 1：词 151644 的向量、词 75968 的向量。各有一行是借来凑数的，不是那个 token 的：rank 0 的下标 0 那行、rank 1 的下标 1 那行（从 0 数）。',
      code: ['nanovllm/layers/embed_head.py', 38, 38],
      view: E_WIDE,
      state: { ...E_LOOK, y: ['look', 'look'], look: [0, 1], old: 1, hot: ['y0', 'y1'], dim: ['x', 'm'] },
      notes: [
        { at: top(-0.42, EZ[1].row[0]), title: '只有 rank 1 拿得到', text: '151644 的向量只存在 rank 1 的那半张里。' },
        { at: top(-0.42, EZ[0].row[0]), title: '不是它的', text: '借第 0 行凑数取到的是词 0 的向量。' },
        { at: top(-0.42, EZ[1].row[1]), title: '不是它的', text: '同理，这是词 75968 的向量。' },
      ] },
    { title: '不归本卡的行清零',
      text: 'y = mask.unsqueeze(1) × y：mask 在后面补一维，变成每行一个 0 或 1，整行 1024 个数一起乘。借来凑数的那行（rank 0 的下标 0、rank 1 的下标 1）变成 1024 个 0；归本卡的原样留着。这是 mask 第二次用：第 37 行用它让下标合法，这里用它清掉借来的行。',
      code: ['nanovllm/layers/embed_head.py', 39, 40],
      view: E_WIDE,
      state: { ...E_LOOK, y: ['zero', 'zero'], hot: ['y0.0', 'y1.1', 'm0', 'm1'], dim: ['x', 'l'] },
      notes: [
        { at: top(-0.42, EZ[0].row[0]), title: '整行变 0', text: 'mask 是否 → 整行乘 0。' },
        { at: top(-0.42, EZ[1].row[1]), title: '整行变 0', text: 'rank 1 这一行同样清掉。' },
      ] },
    { title: 'all_reduce：两卡相加',
      text: 'dist.all_reduce(y)：两张 GPU 通过 NCCL 把各自的 y 逐个相加，结果两边都拿到。每个 token 只有一张卡给出真向量、另一张给 0，加起来正好是完整的：下标 0 = 0 + 词 151644，下标 1 = 词 872 + 0。查表这一段只通信这一次。',
      code: ['nanovllm/layers/embed_head.py', 41, 42],
      view: E_WIDE,
      state: { ...E_LOOK, tag: 0, y: ['sum', 'sum'], ar: 2, hot: ['y0', 'y1'], dim: ['x', 'm', 'l'], ink: [[...laneE, ['0 + 词151644 → 词151644', '词872 + 0 → 词872']]] },
      notes: [
        { at: top(Y_X + 1.6, 0, 0.32), title: 'all_reduce', text: '会合的是两张 GPU 上的内核，不是两个小人【外部：NCCL 对 CPU 是异步的】：主线程把这次相加排进 GPU 就往下走。' },
        { at: top(-0.42, EZ[0].row[0]), title: '两边一样', text: '上下两张表现在完全相同：都是完整的两个向量。' },
        { at: top(-9.65, 0), title: '计算结果', text: '每行都是"真向量 + 0"。' },
      ] },
    { title: '假设：不清零就相加',
      text: '假设（源码不是这样）：跳过第 40 行，借来凑数的两行没清零就相加。下标 0 会变成词 0 + 词 151644 的向量，下标 1 变成词 872 + 词 75968，两行都错。所以 mask 用了两次：第 37 行让下标合法，第 40 行把借来的行清掉。',
      code: ['nanovllm/layers/embed_head.py', 38, 41],
      view: [-13.9, -3.4, -0.3, 3.8],
      state: { ...E_LOOK, tag: 0, y: ['look', 'look'], ar: 2, hot: ['y0.0', 'y1.1'], dim: ['x', 'm', 'l'], banner: { kind: 'hypo', at: 'e', lines: ['假设：跳过第 40 行', '不清零就相加'] },
        ink: [[...laneE, ['词0 + 词151644 ✗', '词872 + 词75968 ✗']]] },
      notes: [
        { at: top(-11.75, 0.95), title: '这是假设', text: '虚线框 = 假设。真实代码在相加前一定清零。' },
        { at: top(-0.42, EZ[0].row[0]), title: '借来的行', text: '没清零就带进了加法。' },
        { at: top(-9.65, 0), title: '加出来是错的', text: '两个不相干的词向量混成一个。' },
      ] },
    { title: '换段：打分用同一块 weight',
      text: '第 2 轮的 28 层算完、最后一次归一化之后，hidden_states 是 (283, 1024)：prefill，283 个 token 每个一行（模型零件里那 3 行是第 3 轮 decode 的）。主线程接着调 compute_logits（model_runner.py:198），交给 lm_head 打分。lm_head 也是按词切成两半的词表：它继承 VocabParallelEmbedding，每卡同样 75968 行。Qwen3-0.6B 的 tie_word_embeddings 为真【外部】，建模型时第 202-203 行让它直接用词嵌入那块 weight，显存里只有一份。',
      code: ['nanovllm/models/qwen3.py', 200, 203],
      view: [0.2, -6.9, 7.9, 6.9],
      state: { ...H_BASE, tie: 1 },
      notes: [
        { at: top(ST_H + 1.0, -STZ.tie - 0.3), title: '同一块 weight', text: 'lm_head.weight.data = embed_tokens.weight.data：rank 0 是前半，rank 1 是后半。' },
        { at: top(HC_X, 0.55), title: '还是第 2 轮', text: '打分这一半也用第 2 轮的数据，直到换例子那几步。' },
        { at: manAt(1, ST_H), title: '主线程接着派活', text: '两个主线程各跑一遍 lm_head 的 forward，把打分的活派给自己的 GPU。' },
      ] },
    { title: '从 Context 取分段',
      text: 'lm_head 的 forward 先取全局 Context（输入打包时放进去的）。这一轮是 prefill，is_prefill 为真。hidden_states 的 283 行按序列排好：A 的 255 行、B 的 18 行、C 的 10 行；cu_seqlens_q = [0, 255, 273, 283] 记着每条从哪一行开始（从 0 数），最后一个数是总行数。下面 rank 1 那块板在做一样的事。',
      code: ['nanovllm/layers/embed_head.py', 56, 58],
      view: [3.7, -7.2, 10.6, 0.9],
      state: { ...H_BASE, H: { mode: 'p2', cu: 1, hid: 1, strip: 0 } },
      notes: [
        { at: top(LV_X(1), HZ[0].cu - 0.36), title: 'B 从第 255 行开始', text: '前一条 A 占第 0–254 行。' },
        { at: top(HC_X + 1.1, HZ[0].col[2][1]), title: '每条的最后一行', text: '每段下面单独画的那一格，是这条序列这一轮的最后一个 token。' },
      ] },
    { title: 'last_indices：每条最后一行',
      text: 'last_indices = cu_seqlens_q[1:] − 1：去掉开头的 0，各减 1，正好是每条序列最后一个 token 所在的行：[254, 272, 282]。',
      code: ['nanovllm/layers/embed_head.py', 59, 59],
      view: [3.7, -7.2, 13.9, 0.9],
      state: { ...H_BASE, H: { mode: 'p2', cu: 1, hid: 1, li: 1, strip: 0 }, ink: [[...rowsH, ['[255, 273, 283] − 1', '= [254, 272, 282]']]] },
      notes: [
        { at: top(LV_X(1), HZ[0].li + 0.52), title: 'A 的最后一行', text: '第 254 行：A 这一轮新算的 255 个 token 里的最后一个。' },
        { at: top(rowsH[0], rowsH[1] + 0.85), title: '计算结果', text: '下一条序列的起点减 1，就是这一条的终点。' },
      ] },
    { title: '只取这 3 行',
      text: 'x = x[last_indices]：按下标挑出这 3 行，得到一块新的 (3, 1024)（.contiguous() 保证它是连续的）。要采样的只是每条序列的下一个 token，只有最后一个位置的分数用得上；其余 280 行根本不进输出层，省掉了这 280 行对 75968 个词的乘法。',
      code: ['nanovllm/layers/embed_head.py', 60, 60],
      view: [3.7, -7.2, 13.9, 0.9],
      state: { ...H_BASE, H: { mode: 'p2', hid: 1, li: 3, strip: 1, x: 1, sel: 1 }, ink: [[...rowsH, ['283 行只取 3 行', '其余 280 行不进输出层']]] },
      notes: [
        { at: top(HX_X + 0.95, HZ[0].row[1]), title: 'B 的最后一行', text: '第 272 行。B 这一轮只算 18 个 token（前 512 个命中了前缀缓存）。' },
        { at: top(HC_X - 1.1, HZ[0].col[0][0]), title: '这些行不用', text: 'A 前面 254 行的"下一个 token"就是提示词里已有的，不用猜。' },
      ] },
    { title: '各算半张词表的分数',
      text: 'logits = F.linear(x, weight)，就是 x 乘 weight 的转置：(3, 1024) × (1024, 75968) → (3, 75968)。每行是一条序列给 75968 个词各打一个分数，分数越高越可能是下一个 token。rank 0 的 weight 是前半，算出的是词 0–75967 的分数；rank 1 算的是词 75968–151935 的。同一个词只在一张卡上有分数。',
      code: ['nanovllm/layers/embed_head.py', 61, 61],
      view: [3.7, -5.7, 13.9, 5.8],
      state: { ...H_BASE, H: { ...P2, lg: 1 }, ink: [[...laneH, ['x × weightᵀ', '(3, 1024) → (3, 75968)']]] },
      notes: [
        { at: top(LF_X + LF_W / 2 + 0.05, HZ[0].row[0]), title: '前半的分数', text: '上方 rank 0 只有前半张词表，只能给词 0–75967 打分，画在左栏。' },
        { at: top(LB_X + LB_W / 2, HZ[1].row[2]), title: '后半的分数', text: '下方 rank 1 的分数画在右栏：它管词 75968–151935，拼起来时就是整张表的右半。' },
        { at: top(LB_X, HZ[0].row[1]), title: '两栏是不同的词', text: '上方 rank 0 的右栏空着：后半张词表的分数只在 rank 1 上。左栏和右栏的同一列是两个不同的词，所以两卡的分数只能拼接，不能相加。' },
      ] },
    { title: 'rank 0 备好两个空位',
      text: '要把两半拼到一起。gather 之前，rank 0 先建一个列表 all_logits：两个和 logits 一样形状的空张量（torch.empty_like）。[0] 收 rank 0 自己的 logits，就是左栏这 3 行（gather 时原样拷一份进去，数不变，画面上就用左栏代表它）；[1] 收 rank 1 的，是右栏虚线的三格。rank 1 不收任何东西，它的 all_logits 是 None。',
      code: ['nanovllm/layers/embed_head.py', 62, 63],
      view: [3.7, -6.6, 13.9, 5.8],
      state: { ...H_BASE, H: { ...P2, lg: 2, al: 1, foot: 0 } },
      notes: [
        { at: top(LB_X + LB_W / 2 + 0.05, HZ[0].row[1]), title: 'all_logits[1]', text: '空张量：只占好位置，等 rank 1 的数。' },
        { at: top(LF_X, HZ[0].row[2] + STR_D / 2 + 0.24), title: 'all_logits[0]', text: '也是空张量；它要收的就是左栏这 3 行，所以虚线框把左栏圈起来。' },
        { at: top(LF_X + LF_W / 2, (HZ[1].row[0] + HZ[1].row[2]) / 2), title: 'rank 1：None', text: 'tp_rank 不是 0，就不备空位。' },
      ] },
    { title: 'gather：只收到 rank 0',
      text: 'dist.gather(logits, all_logits, 0)：两张卡都把自己的 logits 交出去，只有 rank 0（第三个参数 0）收。rank 1 的后半分数经 NCCL 从 GPU 1 送到 GPU 0，填进 all_logits[1]；rank 0 自己的 3 行拷进 all_logits[0]（数不变，还是左栏）。',
      code: ['nanovllm/layers/embed_head.py', 64, 64],
      view: [3.7, -6.6, 13.9, 5.8],
      state: { ...H_BASE, H: { ...P2, lg: 2, al: 1, ga: 1, foot: 0 }, gm: 1 },
      notes: [
        { at: top(LB_X + LB_W / 2 - 0.1, 0.1, 0.32), title: 'gather', text: '和 all_reduce 不同：不相加，原样送到 rank 0 一张卡上。会合的是两张 GPU 上的内核，小人不在这里等。' },
        { at: top(LB_X + LB_W / 2, HZ[0].row[0]), title: '后半到了 rank 0', text: '右栏现在有了 A、B、C 对后半张词表的分数。' },
      ] },
    { title: 'rank 0 拼成整张',
      text: 'rank 0：torch.cat(all_logits, -1) 沿最后一维接起来，前半接后半，变成 (3, 151936)：每条序列对整张词表的分数，交给采样器。rank 1：logits = None。只有 rank 0 调采样器（model_runner.py:218），rank 1 拿到整张分数也用不上。【推断】所以只 gather 到 rank 0，不让两卡都拿整张。采样出的 token 怎么让 rank 1 知道，见后面"下一轮"那一步。',
      code: ['nanovllm/layers/embed_head.py', 65, 66],
      view: [3.7, -5.7, 13.9, 5.8],
      state: { ...H_BASE, H: { ...P2, lg: 2, cat: 1 } },
      notes: [
        { at: top(LB_X + LB_W / 2, HZ[0].row[2]), title: '(3, 151936)', text: '左 75968 列来自 rank 0，右 75968 列来自 rank 1。' },
        { at: top(LB_X + LB_W / 2, HZ[1].row[2] - 0.2), title: 'rank 1 返回 None', text: 'model_runner.py:218 只在 rank 0 调采样器。' },
      ] },
    { title: '假设：输出也相加',
      text: '假设（源码不是这样）：像查表那样 all_reduce 相加。两卡 logits 的第 j 列分别是词 j 和词 75968 + j 的分数，加起来是两个不相干的词混成的一个数，结果仍只有 75968 列。查表能相加，是因为同一行两卡一个给真值、一个给 0；打分时两卡管的是不同的词，只能拼接。',
      code: ['nanovllm/layers/embed_head.py', 61, 65],
      view: [4.0, -5.7, 13.9, 5.8],
      state: { ...H_BASE, tag: 0, H: { ...P2, lg: 2, foot: 0 }, banner: { kind: 'hypo', p: [11.8, 0, 3.9, 1.75], lines: ['假设：打分也', '用 all_reduce 相加'] },
        ink: [[6.9, 0, 5.4, 1.6, ['两卡的第 j 列相加：', '词 j + 词 75968+j ✗']]] },
      notes: [
        { at: top(11.8, 0.95), title: '这是假设', text: '虚线框 = 假设。真实代码用的是 gather + cat。' },
        { at: top(LF_X + LF_W / 2 + 0.1, HZ[0].row[2]), title: '第 j 列', text: 'rank 0 的第 j 列是词 j；rank 1 的第 j 列是词 75968 + j（j 从 0 数）。' },
      ] },
    { title: '下一轮：rank 1 怎么拿到 token',
      text: '跳到第 3 轮开头。调度器只在 rank 0 的进程里（llm_engine.py:34）：采样出的 A#1、B#1、C#1（A、B、C 各自生成的第 1 个 token）在那里记账、追加到序列上，rank 1 不需要采样结果。它要的只是下一轮的输入：rank 0 调 call("run", seqs)，先把这批序列 pickle 写进共享内存、置事件（第 76-83、85-87 行）；decode 时每条序列只带最后一个 token（sequence.py:72-74），rank 1 从等待里醒来读出，拼成自己的 input_ids（model_runner.py:178）。为什么不让 rank 1 也采样，源码没说。',
      code: ['nanovllm/engine/model_runner.py', 76, 89],
      view: [3.5, -5.0, 14.0, 5.0],
      state: { ...H_BASE, tag: 0, shm: 1, banner: { kind: 'jump', p: [12.35, -3.3, 2.8, 1.75], lines: ['跳到第 3 轮', '开头'] } },
      notes: [
        { at: top(7.6 + 2.9, 0, 0.32), title: '共享内存', text: '只有 rank 0 写、rank 1 读（第 77 行断言 rank 0；读在第 68-74 行）。rank 1 的计算结果不走这里，走 NCCL。' },
        { at: top(5.1, -4.35), title: '只在 rank 0 记账', text: '采样结果追加到序列上，是 rank 0 进程里的调度器做的（scheduler.py:88）。' },
        { at: top(5.1, 4.35), title: '只带最后一个 token', text: 'decode 时每条序列只 pickle 几个计数、块号列表和 last_token，不带整段 token（sequence.py:72-74）。' },
      ] },
    { title: '第 3 轮：decode 不用挑',
      text: '第 3 轮是 decode，A、B、C 各只算 1 个 token（A#1、B#1、C#1），hidden_states 本来就只有 3 行，每行就是那条序列的最后一个。is_prefill 为假，第 59-60 行跳过，直接拿这 3 行打分；之后的 gather、拼接和刚才一样。',
      code: ['nanovllm/layers/embed_head.py', 56, 61],
      view: [3.7, -7.2, 13.9, 0.9],
      state: { ...H_BASE, tag: 'h3', H: { mode: 'dec', cu: 2, hid: 1, li: 2, strip: 1 }, banner: { kind: 'jump', p: rowsH, lines: ['换例子：', '第 3 轮 decode'] } },
      notes: [
        { at: top(LV_X(0) + 3.65, HZ[0].cu), title: '没有分段', text: 'decode 时 Context 里不放 cu_seqlens_q，它是 None（model_runner.py:187）。' },
        { at: top(HC_X + 1.25, HZ[0].row[0]), title: '原样就是 3 行', text: '每条序列这一轮只有 1 个 token，它就是最后一个；x 不用挑，直接拿去打分。' },
      ] },
    { title: '跳回第 1 轮：分段算中途',
      text: '换例子：第 1 轮。A 的提示词有 767 个，超过本例每轮 512 个的预算【演示参数】，分两轮算（分段算），这一轮只算前 512 个。cu_seqlens_q = [0, 512]，last_indices = [511]，照样算出 1 行整张词表的分数，rank 0 照样采样出一个 token。但记账时 A 已算 512 < 767，prefill 还没完，这个 token 被扔掉（第 86-87 行），不追加到 A 后面。',
      code: ['nanovllm/engine/scheduler.py', 83, 87],
      view: [3.7, -7.2, 13.9, 0.9],
      state: { ...H_BASE, tag: 'h1', H: { mode: 'chunk', cu: 2, hid: 1, li: 2, strip: 2, x: 2, lg: 2, cat: 2 },
        banner: { kind: 'jump', p: [11.1, -2.25, 5.2, 1.7], lines: ['换例子：第 1 轮', 'A 分段算，只算 512 个'] },
        ink: [[6.05, -2.25, 4.4, 1.7, ['采样出的 token 扔掉', '512 < 767：没算完']]] },
      notes: [
        { at: top(HC_X - 1.1, HZ[0].col[0][1]), title: '只有 1 行', text: 'A 这一轮只算到位置 511（从 0 数）。' },
        { at: top(LB_X + LB_W / 2, HZ[0].row[0]), title: '算了也白算', text: '分数照算、照样采样，只是 scheduler 记账时不要这个 token。' },
        { at: top(6.05, -1.25), title: '为什么扔', text: '它预测的是位置 512，可那里本来就是 A 提示词里的 token。' },
      ] },
  ];
  return {
    group, size: [W, D], height: 1.6,
    title: '词表切两半：查表相加，打分拼接',
    intro: 'Qwen3-0.6B 的词表有 151936 个词【外部】，本例两张卡【演示参数】各存一半。查表（模型第一层）和打分（最后一层）都要把两半合起来，办法不同：查表是两卡各管半本，查不到的那行清零，再 all_reduce 相加；打分是两卡各算半张分数，gather 到 rank 0 拼接，rank 1 得到 None。数据：引擎主循环调一次 step() 叫一轮，查表和打分都跟第 2 轮（prefill，283 个 token），末尾再换到第 3 轮 decode 和第 1 轮；窄道里的灰色标签写着当前是哪一轮。上下两块板是 rank 0、rank 1 两张卡，中间窄道放两卡之间的东西；三种绿：深绿是区域名，浅绿是函数牌，亮绿长条是 weight（词向量表本身）。',
    steps, set,
  };
}
