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
