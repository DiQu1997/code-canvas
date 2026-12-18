// inputs · ModelRunner 输入打包 —— 比喻：一张打包台，上面并排五条"数组带"，一批序列在这里被翻译成 GPU 直接用的扁平数组。
//
// 部件 → 源码（nanovllm @ bb823b3）
//   五条带子（从后往前）      prepare_prefill / prepare_decode 拼出来的几条扁平数组（nanovllm/engine/model_runner.py:129-188）
//     input_ids              这一步要算的 token：prefill 取 seq[start:end]（:143），decode 只取 last_token（:178）
//     positions              它们在各自序列里的位置：range(start, end)（:144）；decode 是 len(seq) − 1（:179）
//     slot_mapping           每个新 token 的 K/V 写进哪个槽，槽号 = 块号 × 256 + 块内位置（:151-161, :181）；
//                            每段前半的纸签"块 N"就是 seq.block_table[i]，一条序列跨块时这条带子在块的交界处断开（第 1 步）
//     cu_seqlens / context_lens  prefill：相邻两个数夹出一条序列的起止，每段大字印 cu_seqlens_q 的起止、纸签印 cu_seqlens_k 的（:145-146）；
//                            decode：每条序列一格，印 context_lens = len(seq)（:180）。名牌跟着换
//     block_tables           每条序列一行块号，短的补 -1（半透明）（prepare_block_tables，:123-127）；
//                            prefill 只有 cu_seqlens_k[-1] > cu_seqlens_q[-1] 才带（:162-163），否则是 None（:137），印"无（None）"
//   左端深灰名牌            数组的变量名
//   灰色托盘 + 托盘后沿的字   全局 Context（nanovllm/utils/context.py:5-23）：后三条带子进 Context（set_context，:169 / :187），
//                            前两条 input_ids / positions 不进 Context，直接作为参数返回给模型（:170 / :188）；后沿的字带 is_prefill
//   右侧绿色长条             名字（沿 z 印）；后端是小人站的地方。条只有带子那么高，不挡带子的右端
//
// 同一批里每条序列占一段，各条带子上同一条序列的段上下对齐，相邻序列深浅交替。段宽不按 token 数等比（512 个画不下），
// 数字范围印在段上。本步的内容用这一侧小人的颜色：rank 0 橙（threads.caller），rank 1 蓝（threads.r1）——两个 rank 打出来的数组完全一样。
//
// 状态：{ rank: 0|1, step: null|1|2|3|4|5 }，默认 { step: null }。step 是引擎第几步，数据照 story.md 第 7.7 节；
// null = 空的打包台（带子上什么都没有，名牌是 prefill 时的名字）。
export const demo = [
  { rank: 0, step: null }, { rank: 0, step: 1 }, { rank: 0, step: 2 },
  { rank: 0, step: 3 }, { rank: 1, step: 4 }, { rank: 0, step: 5 },
];

// story.md 7.7：每一步送上 GPU 的数组。slots 的每一项 = [槽号范围, 块号]
const STEPS = {
  1: { prefill: true, cuQ: [0, 512], cuK: [0, 512], bt: false, seqs: [
    { n: 512, ids: 's0…s511', pos: '0…511', slots: [['0…255', 0], ['256…511', 1]], table: [0, 1, 2] }] },
  2: { prefill: true, cuQ: [0, 255, 273, 283], cuK: [0, 767, 1297, 1307], bt: true, seqs: [
    { n: 255, ids: 'a0…a254', pos: '512…766', slots: [['512…766', 2]], table: [0, 1, 2] },
    { n: 18, ids: 'b0…b17', pos: '512…529', slots: [['768…785', 3]], table: [0, 1, 3] },
    { n: 10, ids: 'c0…c9', pos: '0…9', slots: [['1024…1033', 4]], table: [4] }] },
  3: { prefill: false, bt: true, seqs: [
    { n: 1, ids: 'A#1', pos: '767', slots: [['767', 2]], ctx: 768, table: [0, 1, 2] },
    { n: 1, ids: 'B#1', pos: '530', slots: [['786', 3]], ctx: 531, table: [0, 1, 3] },
    { n: 1, ids: 'C#1', pos: '10', slots: [['1034', 4]], ctx: 11, table: [4] }] },
  4: { prefill: false, bt: true, seqs: [
    { n: 1, ids: 'A#2', pos: '768', slots: [['1024', 4]], ctx: 769, table: [0, 1, 2, 4] },
    { n: 1, ids: 'B#2', pos: '531', slots: [['787', 3]], ctx: 532, table: [0, 1, 3] }] },
  5: { prefill: true, cuQ: [0, 12], cuK: [0, 12], bt: false, seqs: [
    { n: 12, ids: 'c0…c9 C#1 C#2', pos: '0…11', slots: [['768…779', 3]], table: [3] }] },
};

const PAPER = '#fffaf0', STEEL = '#ced4da', TAG = '#495057';

export default function inputs(K, opts) {
  const { w, d, color, label, sub } = opts;
  const T = K.THREE, group = new T.Group();
  const TRACK = K.shade(color, 1.75);                // 带子的槽：主色的淡色

  // ── 尺寸 ──
  const BH = 0.12;                                   // 底座高
  const COL_W = 0.86, COL_H = 0.2;                   // 右侧铭牌条：前段印名字（沿 z 排），后段给小人站。不高过带子，免得挡住带子右端
  const xCol = w / 2 - 0.04 - COL_W / 2;
  const PLATE_W = 1.04, PLATE_H = 0.2;               // 左端名牌
  const xPlate = -w / 2 + 0.04 + PLATE_W / 2;
  const x0 = xPlate + PLATE_W / 2 + 0.05;            // 带子起点
  const x1 = xCol - COL_W / 2 - 0.06;                // 带子终点
  const BW = x1 - x0;
  const TRAY_H = 0.04;
  // 从后往前：两条不进 Context 的带子，一条 Context 的标签道，三条进 Context 的带子
  const ROWS = [
    { key: 'ids', d: 0.48 }, { key: 'pos', d: 0.48 }, { key: 'ctxlab', d: 0.26, ctx: true },
    { key: 'slot', d: 0.8 }, { key: 'cu', d: 0.72 }, { key: 'bt', d: 0.5 }];
  const GAP = 0.04;
  let z = -d / 2 + 0.05, inCtx = false;
  for (const r of ROWS) { inCtx = inCtx || r.ctx; r.ctx = inCtx; r.z = z + r.d / 2; z += r.d + GAP; r.y = BH + (r.ctx ? TRAY_H : 0) + 0.03; }
  const R = Object.fromEntries(ROWS.map((r) => [r.key, r]));

  // ── 底座、右侧铭牌条 ──
  group.add(K.box(w, BH, d, color, 0.14));
  group.add(K.at(K.box(COL_W, COL_H - BH, d - 0.08, K.shade(color, 0.8), 0.06), xCol, BH, 0));
  const standD = 0.86, zLab0 = -d / 2 + 0.04 + standD, zLab1 = d / 2 - 0.08;
  if (label) group.add(K.at(K.silk(label, COL_W - 0.02, zLab1 - zLab0, { sub, rot: true, ink: K.inkOn(K.shade(color, 0.8)) }),
    xCol, COL_H + 0.012, (zLab0 + zLab1) / 2));
  const stand = [xCol, -d / 2 + 0.04 + standD / 2];

  // ── Context 托盘：托住后三条带子和它们的名牌，前沿一道印着"全局 Context" ──
  const zc0 = R.ctxlab.z - R.ctxlab.d / 2 - 0.02, zc1 = R.bt.z + R.bt.d / 2 + 0.02;
  const trayX0 = -w / 2 + 0.02, trayX1 = x1 + 0.04;
  group.add(K.at(K.box(trayX1 - trayX0, TRAY_H, zc1 - zc0, STEEL, 0.05), (trayX0 + trayX1) / 2, BH, (zc0 + zc1) / 2));
  const ctxTxt = {};
  for (const [k, t] of [['none', '全局 Context'], ['pre', '全局 Context · prefill'], ['dec', '全局 Context · decode']]) {
    ctxTxt[k] = K.at(K.silk(t, trayX1 - trayX0 - 0.2, R.ctxlab.d - 0.02, { ink: TAG }), (trayX0 + trayX1) / 2, BH + TRAY_H + 0.012, R.ctxlab.z);
    group.add(ctxTxt[k]);
  }

  // ── 每条带子的槽（中性底）和左端名牌 ──
  const NAMES = { ids: ['input_ids'], pos: ['positions'], slot: ['slot_mapping'], cu: ['cu_seqlens', 'q / k'], bt: ['block_tables'] };
  const plateTxt = {};
  for (const r of ROWS) {
    if (r.key === 'ctxlab') continue;
    const yb = BH + (r.ctx ? TRAY_H : 0);
    group.add(K.at(K.box(BW + 0.04, 0.03, r.d - 0.02, TRACK, 0.04), x0 + BW / 2, r.y - 0.03, r.z));
    group.add(K.at(K.box(PLATE_W, PLATE_H, r.d - 0.03, TAG, 0.05), xPlate, yb, r.z));
    const [t, s2] = NAMES[r.key];
    plateTxt[r.key] = K.at(K.silk(t, PLATE_W - 0.04, r.d - 0.05, { ink: '#ffffff', sub: s2 }), xPlate, yb + PLATE_H + 0.012, r.z);
    group.add(plateTxt[r.key]);
  }
  plateTxt.ctx = K.at(K.silk('context_lens', PLATE_W - 0.04, R.cu.d - 0.05, { ink: '#ffffff' }), xPlate, BH + TRAY_H + PLATE_H + 0.012, R.cu.z);
  group.add(plateTxt.ctx);

  // ── 带子上的内容：每次切状态时按数据重建 ──
  const hl = opts.threads.caller, hl1 = opts.threads.r1;
  function build(step, rank) {
    const S = STEPS[step], g = new T.Group(), owned = [];
    if (!S) return { g, owned };
    const HL = rank === 1 ? hl1 : hl;
    const tone = (i) => (i % 2 ? K.shade(HL, 0.72) : HL);
    const ink = (i) => K.inkOn(tone(i));
    const txt = (t, sw, sd, o) => { const m = K.silk(t, sw, sd, o); owned.push(m); return m; };
    const put = (o, x, y, zz) => { g.add(K.at(o, x, y, zz)); return o; };
    const SEG_H = 0.05, SG = 0.05;                  // 段的厚度、段之间的缝
    // 段宽：每段至少 MIN，剩下的按 √token 数分（512 个画不下，只表现"长的那段长一点"）
    const n = S.seqs.length, MIN = Math.min(0.85, BW / n);
    const wt = S.seqs.map((s) => Math.sqrt(s.n)), sw = wt.reduce((a, b) => a + b, 0);
    const widths = wt.map((v) => MIN + (BW - n * MIN) * v / sw);
    const lefts = []; widths.reduce((a, v, i) => { lefts[i] = a; return a + v; }, 0);

    // 一段：xa..xb 里让出 gap 的缝；o.tag 在段的前半挂一枚纸签（槽号段印"块 N"，cu_seqlens 段印 k 的起止）
    const seg = (r, i, xa, xb, text, o = {}) => {
      const sw2 = xb - xa - (o.gap ?? SG), sd = r.d - 0.07, xm = (xa + xb) / 2;
      put(K.box(sw2, SEG_H, sd, o.color || tone(i), 0.03, o.opacity ? { opacity: o.opacity } : undefined), xm, r.y, r.z);
      const td = o.tag == null ? sd : sd * 0.54;
      put(txt(text, sw2 - 0.04, td, { ink: o.ink || ink(i) }), xm, r.y + SEG_H + 0.012, r.z - (o.tag == null ? 0 : sd / 2 - td / 2 - 0.01));
      if (o.tag != null) {
        const tw = Math.min(sw2 - 0.08, o.tagW || 0.56), tdd = sd * 0.4, zt = r.z + sd / 2 - tdd / 2 - 0.025;
        put(K.box(tw, 0.02, tdd, PAPER, 0.03), xm, r.y + SEG_H, zt);
        put(txt(o.tag, tw - 0.04, tdd - 0.02, { ink: o.tagInk }), xm, r.y + SEG_H + 0.032, zt);
      }
    };
    S.seqs.forEach((s, i) => {
      const xa = lefts[i], xb = xa + widths[i];
      seg(R.ids, i, xa, xb, s.ids);
      seg(R.pos, i, xa, xb, s.pos);
      // slot_mapping：跨块时在块的交界处断开，每一截印槽号范围 + 块号
      const k = s.slots.length;
      s.slots.forEach(([range, blk], j) => seg(R.slot, i, xa + (xb - xa) * j / k, xa + (xb - xa) * (j + 1) / k, range, { tag: '块 ' + blk }));
      if (!S.prefill) seg(R.cu, i, xa, xb, String(s.ctx));
    });
    // cu_seqlens：相邻两个数夹出一条序列在这一批里的起止。每段大字印 q 的起止，纸签上印 k 的起止
    if (S.prefill) S.seqs.forEach((s, i) => seg(R.cu, i, lefts[i], lefts[i] + widths[i],
      S.cuQ[i] + '…' + S.cuQ[i + 1], { tag: S.cuK[i] + '…' + S.cuK[i + 1], tagW: 9, tagInk: TAG }));
    // block_tables：每条序列一行块号，短的补 -1；不带时印"无（None）"
    const r = R.bt;
    if (S.bt) {
      const L = Math.max(...S.seqs.map((s) => s.table.length));
      S.seqs.forEach((s, i) => {
        const xa = lefts[i], cw = widths[i] / L;
        for (let c = 0; c < L; c++) {
          const v = c < s.table.length ? s.table[c] : -1;
          // 同一条序列的格子挨紧，序列之间留宽缝
          const xa2 = xa + c * cw + (c === 0 ? 0.03 : 0), xb2 = xa + (c + 1) * cw - (c === L - 1 ? 0.03 : 0);
          seg(r, i, xa2, xb2, String(v), Object.assign({ gap: 0.025 }, v < 0 ? { color: PAPER, opacity: 0.5, ink: TAG } : {}));
        }
      });
    } else {
      put(txt('无（None）', 1.4, r.d - 0.1, { ink: '#868e96' }), BW / 2, r.y + 0.012, r.z);
    }
    return { g, owned };
  }
  function drop(c) {
    if (!c) return;
    c.g.parent && c.g.parent.remove(c.g);
    c.g.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
    });
    for (const m of c.owned) { const k = K.silks.indexOf(m); if (k >= 0) K.silks.splice(k, 1); }
  }

  let cur = null, gen = 0;
  function mount(step, rank) {
    const c = build(step, rank);
    c.g.position.x = x0;            // 内容以带子起点为原点，横向缩放时从左端伸出 / 收回
    group.add(c.g);
    return c;
  }
  function labels(step) {
    const S = STEPS[step];
    const dec = !!S && !S.prefill;
    plateTxt.cu.visible = !dec; plateTxt.ctx.visible = dec;
    ctxTxt.none.visible = !S; ctxTxt.pre.visible = !!S && S.prefill; ctxTxt.dec.visible = dec;
  }

  function set(state, animate) {
    const st = state || {};
    const step = STEPS[st.step] ? st.step : null, rank = st.rank === 1 ? 1 : 0;
    const me = ++gen, old = cur;
    const next = mount(step, rank);
    cur = next;
    if (!animate) { drop(old); next.g.scale.x = 1; labels(step); return; }
    next.g.scale.x = 0.001; next.g.visible = false;
    let swapped = false;
    K.tween(500, (k) => {
      if (me !== gen) { drop(old); return; }
      if (k < 0.5) { if (old) old.g.scale.x = Math.max(0.001, 1 - 2 * k); return; }
      if (!swapped) { swapped = true; drop(old); labels(step); next.g.visible = true; }
      next.g.scale.x = Math.max(0.001, 2 * k - 1);
    });
  }
  set({}, false);

  // 图例：锚点落在不随状态变的部件上（名牌、槽、托盘后沿）
  const legend = [
    { at: [x0 + BW * 0.25, R.slot.y, R.slot.z], title: '槽号指向块',
      text: '槽号 = 块号×256 + 块内位置：新 token 的 K/V 写进缓存的哪一格。',
      ref: ['nanovllm/engine/model_runner.py', 154, 160] },
    { at: [xPlate, BH + TRAY_H + PLATE_H, R.cu.z], title: '每条序列的起止',
      text: '相邻两数夹出每条序列的起止（q 只数新算的，k 连缓存）；decode 改记各条总长。',
      ref: ['nanovllm/engine/model_runner.py', 145, 146] },
    { at: [x0 + BW * 0.75, R.bt.y, R.bt.z], title: '块表带不带',
      text: 'prefill 要读的 K 比新算的多（前缀在缓存里）才带块表；短的补 -1。',
      ref: ['nanovllm/engine/model_runner.py', 162, 163] },
    { at: [x0 + BW * 0.5, BH + TRAY_H, R.ctxlab.z], title: '存进 Context',
      text: '后三条存进全局 Context，注意力层、输出层自己去取；前两条直接交给模型。',
      ref: ['nanovllm/engine/model_runner.py', 169, 170] },
  ];

  return { group, top: COL_H, stand, set, legend };
}

// ───────────────────────── 进入内部：一批序列怎么被翻译成 GPU 直接用的几条扁平数组 ─────────────────────────
//
// 画面从后往前三块台面，左边一列印着这一块的名字：
//   后：地址翻译——这条序列的位置按 256 个一段分成逻辑段（上），block_table 把第 i 段翻译成物理块号（中，箭头），
//       每层 KV 缓存的 5 块（下，块下面一把槽号尺）；最上面一行是槽号循环的三个变量，最下面是起止的算式
//   中：打出来的数组——slot_mapping、cu_seqlens_q/k、max_seqlen_q/k、block_tables、context_lens、is_prefill
//       （这几样最后装进全局 Context，用一圈框表示），input_ids、positions（直接交给模型）
//   前：逐条序列——每条序列一栏（A / B / C），四行是 for 循环里算的局部变量；最前面是函数牌和线程小人
//
// 部件 → 源码（nanovllm/engine/model_runner.py，另注明的除外）
//   逻辑段一格                    位置 i×256 … i×256+255，即 seq.block(i)（sequence.py:55-65）
//   橙色窗口 / 浅橙前缀           这一步要算的 [start, end) / 已在缓存里的 [0, start)                       :139-141
//   block_table 号码牌 + 箭头      seq.block_table[i]：第 i 段的 K/V 放在哪个物理块                            :154, :158, :160
//   5 块 + 槽号尺                  每层的 k_cache / v_cache 看成 1280 个槽连成一条，槽号 = 块号 × 256 + 块内位置   :115-120, :154-160
//   灰色填充                       前几步已经写进缓存的 K/V（不归本模块写，attention.py:63 按槽号写）
//   start_block / end_block / i    槽号循环的范围和下标                                                        :151-153
//   slot_start / slot_end          这一段的起止槽号（左闭右开）                                                :154-161
//   数组各行                       :130-137 初始化，:143-148 / :161 追加，:162-163 决定带不带块表，:123-127 补 -1
//   GPU 小金牌                     torch.tensor(..., pin_memory=True).cuda(non_blocking=True)                     :164-168, :182-185
//   Context 框                     set_context / reset_context（nanovllm/utils/context.py:16-27）                 :169, :187, :219
//   逐条序列的四行                 start / seqlen_q / end / seqlen_k（循环局部变量，每轮覆盖；前几轮的值留成浅橙）   :139-142
//   橙色 / 蓝色小人                rank 0 / rank 1 的主线程：两边各自打一份完全一样的数组                        :215, :61-66
//
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；浅橙 = 前几步动过的；金 = 已经拷上 GPU 的张量；
// 墨色牌 = 算式 / 比较结果，用完就收；深灰白字 = 变量名牌；半透明 + 虚线边 = 空 / None / 不存在 / 清空。
// 数据：story.md 第 7.4–7.7 节，一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group(), world = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, BLUE = opts.threads.r1, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', LO = '#ffc9a8';
  const PADC = '#f1f3f5', FNC = K.shade(color, 1.65), KVC = MGREY;

  // ── 尺寸（设计坐标；world 平移后场景居中）
  const FT = 0.12, PT = FT + 0.04, Y = PT + 0.3;
  const X0 = -9.15, HX = -8.3;                                           // 左边一列：区域名
  const NX = -6.05, NW = 2.6;                                            // 名牌列 [-7.35, -4.75]
  const CX0 = -4.6, PITCH = 1.6, BW = PITCH - 0.1, CXE = CX0 + 5 * PITCH; // 内容 [-4.6, 3.4]
  const cx = (i) => CX0 + PITCH * (i + 0.5);
  const xin = (i, a) => cx(i) - BW / 2 + BW * a / 256;                  // 第 i 格里第 a 个（0…256）的位置
  const SW = (CXE - CX0 - 0.16) / 3, sx = (k) => CX0 + k * (SW + 0.08) + SW / 2;   // 第 k 条序列那一栏的中心
  const RX = 4.15, XR1 = 4.95;                                             // 右边一列：GPU 牌、return 牌；数组台面的右沿
  // 从后往前排行
  let zc = -9.0;
  const row = (d, gap) => { const z = zc + gap + d / 2; zc = z + d / 2; return z; };
  const ZA0 = zc;
  const ZT = row(0.65, 0.3), ZL = row(0.8, 0.14), ZC = row(0.65, 0.1); zc += 0.5;           // 箭头
  const ZP = row(0.8, 0), ZSR = row(0.62, 0.04), ZS1 = row(0.68, 0.08), ZAC = row(1.4, 0.12);
  const ZA1 = zc + 0.25; zc = ZA1 + 0.1;
  const ZH = row(0.55, 0.12), ZR = {};
  for (const k of ['slot', 'cuq', 'cuk', 'max', 'bt', 'ctx', 'pre']) ZR[k] = row(0.75, 0.1);
  const ZX1 = zc + 0.1; ZR.ids = row(0.75, 0.32); ZR.pos = row(0.75, 0.1);
  const ZR1 = zc + 0.2; zc = ZR1 + 0.1;
  const ZSH = row(0.75, 0.2), ZV = [0, 1, 2, 3].map(() => row(0.72, 0.08)), ZF = row(1.15, 0.22);
  const ZS1E = zc + 0.2;
  const DR = 0.75, DV = 0.72;
  const OX = -(X0 + XR1) / 2, OZ = -(ZA0 + ZS1E) / 2, W = XR1 - X0 + 0.3, D = ZS1E - ZA0 + 0.3;

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  function dashRect(w, d, col, t = 0.06) {
    const g = new THREE.Group(), DL2 = 0.24, GAP = 0.14;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL2 + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = step - GAP;
        const m = K.box(horiz ? l : t, 0.03, horiz ? t : l, col, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, true, -d / 2); side(w, true, d / 2); side(d, false, -w / 2); side(d, false, w / 2);
    return noShadow(g);
  }
  // 估一行字有多宽（以字高为 1）：汉字和全角 1，其余约 0.6
  const em = (t) => [...String(t)].reduce((a, ch) => a + (ch.charCodeAt(0) > 0x2e80 ? 1 : 0.6), 0);
  // 一块印着字的平板，原点在底面中心；多行时各占一等份、字号一样大。o.opacity 半透明，o.dash 虚线边的颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length, top = Math.max(...lines.map(em));
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, Math.max(0.2, (w - 0.12) * (n > 1 ? em(t) / top : 1)), (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d) => plate(t, w, d, col, { h: 0.1 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY, ink: DGREY });
  const COL = { o: CALL, p: PAPER, lo: LO, gd: GOLD };
  const cellC = (t, w, c, d) => (c === 'g' ? ghost(t, w, d) : cell(t, w, COL[c] || PAPER, d));
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  // 套环做成一圈细边框：框住第 i 段和它的块号，不盖住里面的颜色。userData.tint = 四条边
  function frame(w, d, t = 0.07) {
    const g = new THREE.Group(), geo = new THREE.BufferGeometry();
    const parts4 = [[w, t, 0, -d / 2 + t / 2], [w, t, 0, d / 2 - t / 2], [t, d, -w / 2 + t / 2, 0], [t, d, w / 2 - t / 2, 0]].map(([a, b, x, z]) => { const m = K.box(a, 0.1, b, GREY, 0.02, { edges: false }); m.position.set(x, 0, z); return m; });
    g.add(...parts4);
    g.userData.tint = { set: parts4 };
    return noShadow(g);
  }
  function arrow(col) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.075, 0.075), hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false }), head = K.solid(hg, col, { edges: false });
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
  // 把 [lo, hi) 按几层区间切开上色：layers 从高优先级到低，[[区间…], 颜色]；返回 [[a, b, 颜色]]
  function parts(lo, hi, layers) {
    const cut = new Set([lo, hi]);
    for (const [rs] of layers) for (const [a, b] of rs) { if (a > lo && a < hi) cut.add(a); if (b > lo && b < hi) cut.add(b); }
    const xs = [...cut].sort((p, q) => p - q), out = [];
    for (let j = 0; j + 1 < xs.length; j++) {
      const m = (xs[j] + xs[j + 1]) / 2;
      let col = 'p';
      for (const [rs, c] of layers) if (rs.some(([a, b]) => m >= a && m < b)) { col = c; break; }
      const last = out[out.length - 1];
      if (last && last[2] === col) last[1] = xs[j + 1]; else out.push([xs[j], xs[j + 1], col]);
    }
    return out;
  }

  // ── 常驻：地板、三块台面、左边一列区域名
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  world.position.set(OX, 0, OZ);
  group.add(world);
  for (const [z0, z1, x1, t] of [[ZA0, ZA1, CXE + 0.2, '地址翻译：第几个位置 → 第几个槽'], [ZA1 + 0.1, ZR1, XR1, '打出来的数组'], [ZR1 + 0.1, ZS1E, CXE + 0.2, '逐条序列']]) {
    put(world, noShadow(K.box(x1 - X0, PT - FT, z1 - z0, PADC, 0.12)), (X0 + x1) / 2, FT, (z0 + z1) / 2);
    put(world, K.silk(t, 1.1, z1 - z0 - 0.4, { rot: true, ink: DGREY }), HX, PT + 0.012, (z0 + z1) / 2);
  }

  // ── 状态 → 画面。所有会变的东西都是"条目"：按名字建一次，之后只改显隐和位置（和颜色）
  // 状态字段（都可省）：
  //   fn [两行]  函数牌 + 橙色小人；r1 也画蓝色小人
  //   seqs { head: [每条一格], cur, hot }    逐条序列的表头；cur = 循环变量 seq 指着第几条（套环，hot 时变橙）
  //   vars { names: [名字…], vals: [[k, [值…], 颜色]] }   局部变量几行；值可写成 [值, 颜色]
  //   calc [{ lines, x, z, w, d }]  墨色算式牌
  //   phys { kv, asg, hot }   5 块：已有 K/V（灰）、这次调用前几轮算出的槽（浅橙）、这一轮的槽（橙），都是 [起, 止) 槽号
  //   log { name, n, win, table, i, iHot, sb, eb, sbHot }   这条序列的逻辑段、块表、箭头、循环变量
  //   stag [slot_start, slot_end]   两个槽号变量的名牌
  //   acalc { lines, d }  地址区最下面的算式牌
  //   rows { slot, cuq, cuk, max, bt, ctx, pre, ids, pos }   数组各行；出现 = 这一行已经有了
  //   gpu [行名…]  这几行已拷上 GPU；ctx 'set' | 'reset'  Context 框；ret  input_ids / positions 交给模型
  const RNAME = { slot: 'slot_mapping', cuq: 'cu_seqlens_q', cuk: 'cu_seqlens_k', max: 'max_seqlen_q', bt: 'block_tables', ctx: 'context_lens', pre: 'is_prefill', ids: 'input_ids', pos: 'positions' };
  function build(s, want) {
    // 逐条序列
    if (s.seqs) {
      want('sname', () => plate('seq', NW, 0.75, NAME), [NX, PT, ZSH]);
      s.seqs.head.forEach((t, k) => want(`shead${k}|${t}`, () => cell(t, SW, PAPER, 0.75), [sx(k), PT, ZSH]));
      if (s.seqs.cur != null) want('sring', () => ring(SW + 0.18, 0.97), [sx(s.seqs.cur), PT, ZSH], s.seqs.hot ? CALL : GREY);
    }
    if (s.vars) {
      s.vars.names.forEach((n, r) => n && want(`vname${r}|${n}`, () => plate(n, NW, DV, NAME), [NX, PT, ZV[r]]));
      for (const [k, vals, c0] of s.vars.vals) vals.forEach((v, r) => {
        if (v == null) return;
        const [t, c] = Array.isArray(v) ? v : [v, c0];
        want(`v${k}${r}|${t}|${c}`, () => cellC(t, SW, c, DV), [sx(k), PT, ZV[r]]);
      });
    }
    (s.calc || []).forEach((c, j) => want(`calc${j}|${c.lines.join('|')}|${c.w}|${c.d}`, () => plate(c.lines, c.w, c.d, INK), [c.x, PT, c.z]));
    if (s.fn) {
      want('fn|' + s.fn.join('|'), () => plate(s.fn, 5.2, 1.15, FNC), [-4.75, PT, ZF]);
      want('man', () => person(CALL), [-1.6, PT, ZF - 0.1]);
      if (s.r1) want('man1', () => person(BLUE), [-0.75, PT, ZF + 0.2]);
    }
    // 地址翻译：物理块 + 槽号尺
    if (s.phys) {
      const ph = s.phys;
      want('pname', () => plate('KV 缓存的块', NW, 0.8, NAME), [NX, PT, ZP]);
      want('srname', () => K.silk('槽号 →', 1.4, 0.5, { ink: NAME }), [NX + 0.5, PT + 0.012, ZSR]);
      for (let b = 0; b < 5; b++) {
        for (const [a, bb, c] of parts(256 * b, 256 * b + 256, [[ph.hot || [], 'o'], [ph.asg || [], 'lo'], [ph.kv || [], 'kv']])) {
          const xa = xin(b, a - 256 * b), xb = xin(b, bb - 256 * b), w = Math.max(xb - xa, c === 'o' ? 0.12 : 0.05);
          const col = c === 'kv' ? KVC : COL[c];
          want(`pb${b}|${a}|${bb}|${c}`, () => noShadow(K.box(w, c === 'o' ? 0.16 : 0.1, 0.8, col, 0.03)), [(xa + xb) / 2, PT, ZP]);
        }
        want('ptx' + b, () => K.silk('块 ' + b, BW - 0.1, 0.74, { ink: INK }), [cx(b), PT + 0.172, ZP]);
      }
      for (let j = 0; j <= 5; j++) {
        const x = CX0 + PITCH * j;
        want('rule' + j, () => { const g = new THREE.Group(); g.add(K.at(K.box(0.05, 0.05, 0.16, DGREY, 0.01, { edges: false }), 0, 0, -0.27)); g.add(K.at(K.silk(String(256 * j), 1.2, 0.58, { ink: NAME }), 0, 0.012, 0.06)); return noShadow(g); }, [x, PT, ZSR]);
      }
    }
    // 地址翻译：这条序列的逻辑段、块表、箭头、循环变量
    if (s.log) {
      const L = s.log, nb = Math.ceil(L.n / 256), [st, en] = L.win;
      want('lname|' + L.name, () => plate(`seq ${L.name} 的位置`, NW, 0.8, NAME), [NX, PT, ZL]);
      want('cname', () => plate('block_table', NW, 0.65, NAME), [NX, PT, ZC]);
      for (let i = 0; i < nb; i++) {
        for (const [a, bb, c] of parts(256 * i, 256 * i + 256, [[[[st, en]], 'o'], [[[0, st]], 'lo'], [[[0, L.n]], 'p'], [[[0, 1e9]], 'g']])) {
          const xa = xin(i, a - 256 * i), xb = xin(i, bb - 256 * i), w = Math.max(xb - xa, c === 'o' ? 0.12 : 0.05);
          want(`lb${i}|${a}|${bb}|${c}`, () => noShadow(c === 'g' ? K.box(w, 0.06, 0.8, LGREY, 0.03, { opacity: 0.45 }) : K.box(w, c === 'o' ? 0.16 : 0.1, 0.8, COL[c], 0.03)), [(xa + xb) / 2, PT, ZL]);
        }
        want('ltx' + i, () => K.silk(`${256 * i}…${256 * i + 255}`, BW - 0.06, 0.74, { ink: INK }), [cx(i), PT + 0.172, ZL]);
      }
      L.table.forEach((b, i) => {
        const hot = L.i === i;
        want(`chip${i}|${b}|${hot ? 1 : 0}`, () => cell(String(b), 0.8, hot ? CALL : PAPER, 0.65), [cx(i), PT, ZC]);
        arr(want, `arr${i}|${b}`, [cx(i), Y, ZC + 0.345], [cx(b), Y, ZP - 0.44], hot ? CALL : MGREY);
      });
      if (L.i != null) want('iring', () => frame(PITCH + 0.04, ZC + 0.325 - ZL + 0.4 + 0.22), [cx(L.i), PT, (ZL - 0.4 + ZC + 0.325) / 2], L.iHot ? CALL : GREY);
      if (L.sb != null) {
        const pair = (key, name, v, xn, wn, hot) => {
          want(`${key}n`, () => plate(name, wn, 0.65, NAME), [xn + wn / 2, PT, ZT]);
          want(`${key}v|${v}|${hot ? 1 : 0}`, () => cell(String(v), 0.85, hot ? CALL : PAPER, 0.65), [xn + wn + 0.07 + 0.425, PT, ZT]);
        };
        pair('sb', 'start_block', L.sb, -7.35, 2.75, L.sbHot);
        pair('eb', 'end_block', L.eb, -3.55, 2.45, L.sbHot);
        if (L.i != null) pair('ii', 'i', L.i, 0.1, 0.8, L.iHot);
        if (L.eb >= nb) want('ebghost|' + L.eb, () => ghost(`没有第 ${L.eb} 段`, BW, 0.8), [cx(L.eb), PT, ZL]);
      }
    }
    if (s.stag) {
      // 两个槽号变量：固定一行"名牌 + 值"，所指的位置在槽号尺上插一面橙色小旗
      const xs = (v, end) => (end && v % 256 === 0 ? xin(v / 256 - 1, 256) : xin(Math.floor(v / 256), v % 256));
      [['slot_start', s.stag[0], -7.35, false], ['slot_end', s.stag[1], -3.3, true]].forEach(([n, v, xn, end], j) => {
        want(`stagn${j}`, () => plate(n, 2.6, 0.68, NAME), [xn + 1.3, PT, ZS1]);
        want(`stagv${j}|${v}`, () => cell(String(v), 1.05, CALL, 0.68), [xn + 2.6 + 0.07 + 0.525, PT, ZS1]);
        want(`sflag${j}|${v}`, () => noShadow(K.box(0.09, 0.32, 0.22, CALL, 0.01, { edges: false })), [xs(v, end) + (end ? -0.045 : 0.045), PT, ZSR - 0.17]);
      });
    }
    if (s.acalc) {
      const d = s.acalc.d || 1.4;
      want('acalc|' + s.acalc.lines.join('|'), () => plate(s.acalc.lines, CXE - CX0, d, INK), [(CX0 + CXE) / 2, PT, (s.stag ? ZAC - 0.7 : ZS1 - 0.34) + d / 2]);   // 没有槽号名牌时往上挪，给三行的算式腾地方
    }
    // 数组各行
    const R = s.rows || {};
    for (const key of Object.keys(R)) want('rname|' + key, () => plate(RNAME[key], NW, DR, NAME), [NX, PT, ZR[key]]);
    for (const key of ['ids', 'pos', 'ctx']) for (const [k, t, c] of R[key] || []) want(`r${key}${k}|${t}|${c}`, () => cellC(t, SW, c, DR), [sx(k), PT, ZR[key]]);
    for (const [k, j, m, t, c] of R.slot || []) {
      const w = (SW + 0.04) / m;
      want(`rslot${k}.${j}|${t}|${c}`, () => cellC(t, w - 0.06, c, DR), [sx(k) - SW / 2 - 0.02 + w * (j + 0.5), PT, ZR.slot]);
    }
    for (const key of ['cuq', 'cuk']) (R[key] || []).forEach(([t, c], j) => want(`r${key}${j}|${t}|${c}`, () => cellC(t, 1.3, c, DR), [CX0 + 0.65 + 1.42 * j, PT, ZR[key]]));
    if (R.max) {
      want('rmaxq|' + R.max.q.join('|'), () => cellC(R.max.q[0], 1.2, R.max.q[1], DR), [CX0 + 0.6, PT, ZR.max]);
      want('rmaxkn', () => plate('max_seqlen_k', 2.4, DR, NAME), [CX0 + 2.55, PT, ZR.max]);
      want('rmaxk|' + R.max.k.join('|'), () => cellC(R.max.k[0], 1.2, R.max.k[1], DR), [CX0 + 4.45, PT, ZR.max]);
    }
    if (R.bt === 'none') want('rbtnone', () => ghost('None', SW, DR), [sx(0), PT, ZR.bt]);
    else for (const [k, rw] of R.bt || []) rw.forEach(([t, c], j) => {
      const w = SW / rw.length;
      want(`rbt${k}.${j}|${t}|${c}`, () => cellC(t, w - 0.08, c, DR), [sx(k) - SW / 2 + w * (j + 0.5), PT, ZR.bt]);
    });
    if (R.pre) want('rpre|' + R.pre.join('|'), () => cellC(R.pre[0], SW, R.pre[1], DR), [sx(0), PT, ZR.pre]);
    for (const key of s.gpu || []) want('gpu' + key, () => plate('GPU', 1.05, DR - 0.1, GOLD, { h: 0.1 }), [RX, PT, ZR[key]]);
    // 全局 Context 框
    if (s.ctx) {
      const z0 = ZH - 0.35, z1 = ZX1, x0 = NX - NW / 2 - 0.12, x1 = XR1 - 0.08;
      if (s.ctx === 'set') {
        want('ctxframe', () => {
          const g = new THREE.Group(), t = 0.1, w = x1 - x0, d = z1 - z0;
          g.add(K.at(K.box(w, 0.08, t, DGREY, 0.02), 0, 0, -d / 2), K.at(K.box(w, 0.08, t, DGREY, 0.02), 0, 0, d / 2));
          g.add(K.at(K.box(t, 0.08, d, DGREY, 0.02), -w / 2, 0, 0), K.at(K.box(t, 0.08, d, DGREY, 0.02), w / 2, 0, 0));
          return noShadow(g);
        }, [(x0 + x1) / 2, PT, (z0 + z1) / 2]);
        want('ctxhead|set', () => plate('_CONTEXT：全局变量，每个进程一份', 8.0, 0.55, NAME), [(NX - NW / 2 + CXE) / 2 + 1.2, PT, ZH]);
      } else {
        want('ctxdash', () => dashRect(x1 - x0, z1 - z0, DGREY, 0.1), [(x0 + x1) / 2, PT + 0.01, (z0 + z1) / 2]);
        want('ctxhead|reset', () => plate('_CONTEXT = Context()：全部回到默认', 8.0, 0.55, NAME), [(NX - NW / 2 + CXE) / 2 + 1.2, PT, ZH]);
      }
    }
  }
  function arr(want, key, a, b, col) {
    want(key + '|' + col, () => {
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
    build(state || {}, (key, make, p, col) => wanted.set(key, { make, p, col }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      world.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col) { it.col = w.col; const t = it.obj.userData.tint; for (const m of t.set || [t]) K.paint(m, w.col); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 镜头和标注锚点（换成场景坐标）
  const at = (x, z, dy = 0.14) => [x + OX, PT + dy, z + OZ];
  const V = (x0, z0, x1, z1) => [x0 + OX, z0 + OZ, x1 + OX, z1 + OZ];
  const xL = -7.45, xR = CXE + 0.1;
  const VALL = V(X0, ZA1, XR1, ZS1E);                                  // 数组 + 逐条序列（开场）
  const VSEQ = V(xL, ZSH - 0.5, xR, ZS1E - 0.1);                       // 逐条序列
  const VIN = V(xL, ZR.ids - 0.45, xR, ZV[3] + 0.45);                  // input_ids / positions + 局部变量
  const VIN2 = V(xL, ZR.ids - 0.45, xR, ZS1E - 0.1);                   // 再加上函数牌
  const VADDR = V(xL, ZA0 + 0.15, xR, ZA1 - 0.1);                      // 地址翻译
  const VSLOT = V(xL, ZA0 + 0.15, xR, ZR.slot + 0.45);                 // 地址翻译 + slot_mapping
  const VCU = V(xL, ZR.cuq - 0.45, xR, ZR.pre + 0.45);                 // cu_seqlens、max、block_tables + 算式
  const VARR = V(xL, ZH - 0.4, XR1, ZR.pos + 0.45);                    // 全部数组
  const cuAt = (key, j) => at(CX0 + 0.65 + 1.42 * j, ZR[key]), rowAt = (key, k) => at(sx(k), ZR[key]), nameAt = (key) => at(NX, ZR[key]);
  const vAt = (k, r) => at(sx(k), ZV[r]), headAt = (k) => at(sx(k), ZSH), fnAt = at(-4.75, ZF);
  const pAt = (b, a = 128) => at(xin(b, a), ZP), lAt = (i, a = 128) => at(xin(i, a), ZL), chipAt = (i) => at(cx(i), ZC);
  const slotAt = (k, j = 0, m = 1) => at(sx(k) - SW / 2 - 0.02 + (SW + 0.04) / m * (j + 0.5), ZR.slot), acAt = at((CX0 + CXE) / 2, ZAC);
  const ruleAt = (j) => at(CX0 + PITCH * j, ZSR);

  // ── 数据（story.md 7.4–7.7）
  const VN = ['start', 'seqlen_q', 'end', 'seqlen_k'];
  const EMPTY = { ids: [[0, '[ ]', 'g']], pos: [[0, '[ ]', 'g']], slot: [[0, 0, 1, '[ ]', 'g']], cuq: [['0', 'p']], cuk: [['0', 'p']], max: { q: ['0', 'p'], k: ['0', 'p'] }, bt: 'none' };
  // 算式牌的几个位置：B、C 两栏上（变量四行 / input 两行），数组区下半（context_lens、is_prefill 两行此时还没有），函数牌右边
  const BC_X = (sx(1) + sx(2)) / 2, BC_W = 2 * SW + 0.08;
  const SRC = ['← seq.num_cached_tokens', '← seq.num_scheduled_tokens', '← start + seqlen_q', '← end'];
  const onVars = (lines) => ({ lines, x: BC_X, z: (ZV[0] + ZV[3]) / 2, w: BC_W, d: ZV[3] - ZV[0] + DV });
  const onIn = (lines) => ({ lines, x: BC_X, z: (ZR.ids + ZR.pos) / 2, w: BC_W, d: ZR.pos - ZR.ids + DR });
  const onLow = (lines) => ({ lines, x: (CX0 + CXE) / 2, z: (ZR.ctx + ZR.pre) / 2, w: CXE - CX0, d: ZR.pre - ZR.ctx + DR });

  // 第 1 步：只有 A，算前 512 个
  const FN1 = ['prepare_prefill([A])', 'engine 第 1 步 · run() 里调用'];
  const S1 = { fn: FN1, seqs: { head: ['A · 767 个'], cur: 0 } };
  const VA1 = [[0, ['0', '512', '512', '512'], 'p']];
  const R1a = { ...EMPTY, ids: [[0, 's0…s511', 'p']], pos: [[0, '0…511', 'p']], cuq: [['0', 'p'], ['512', 'p']], cuk: [['0', 'p'], ['512', 'p']], max: { q: ['512', 'p'], k: ['512', 'p'] } };
  const LOG1 = { name: 'A', n: 767, win: [0, 512], table: [0, 1, 2], sb: 0, eb: 2 };
  // 第 2 步：A 剩下的 255 个、B 的 18 个、C 的 10 个
  const FN2 = ['prepare_prefill([A, B, C])', 'engine 第 2 步 · run() 里调用'];
  const HEAD2 = ['A · 767 个', 'B · 530 个', 'C · 10 个'];
  const VA2 = ['512', '255', '767', '767'], VB2 = ['512', '18', '530', '530'], VC2 = ['0', '10', '10', '10'];
  const KV2 = [[0, 512]];
  const BT2 = (c) => [[0, [['0', c], ['1', c], ['2', c]]], [1, [['0', c], ['1', c], ['3', c]]], [2, [['4', c], ['-1', 'g'], ['-1', 'g']]]];
  const RALL2 = {
    ids: [[0, 'a0…a254', 'p'], [1, 'b0…b17', 'p'], [2, 'c0…c9', 'p']], pos: [[0, '512…766', 'p'], [1, '512…529', 'p'], [2, '0…9', 'p']],
    slot: [[0, 0, 1, '512…766', 'p'], [1, 0, 1, '768…785', 'p'], [2, 0, 1, '1024…1033', 'p']],
    cuq: [['0', 'p'], ['255', 'p'], ['273', 'p'], ['283', 'p']], cuk: [['0', 'p'], ['767', 'p'], ['1297', 'p'], ['1307', 'p']],
    max: { q: ['255', 'p'], k: ['767', 'p'] }, bt: 'none',
  };
  const S2 = { fn: FN2, seqs: { head: HEAD2, cur: 2 }, vars: { names: VN, vals: [[0, VA2, 'lo'], [1, VB2, 'lo'], [2, VC2, 'p']] } };
  const PH2 = { kv: KV2, asg: [[512, 767], [768, 786], [1024, 1034]] };
  // 第 3 步：decode，三条各 1 个
  const FN3 = ['prepare_decode([A, B, C])', 'engine 第 3 步 · run() 里调用'];
  const HEAD3 = ['A · 768 个', 'B · 531 个', 'C · 11 个'];
  const DN = ['len(seq)', 'last_token'];
  const DV3 = { names: DN, vals: [[0, ['768', 'A#1'], 'p'], [1, ['531', 'B#1'], 'p'], [2, ['11', 'C#1'], 'p']] };
  const RD3 = { ids: [[0, 'A#1', 'p'], [1, 'B#1', 'p'], [2, 'C#1', 'p']], pos: [[0, '767', 'p'], [1, '530', 'p'], [2, '10', 'p']] };
  const KV3 = [[0, 767], [768, 786], [1024, 1034]];
  const S3 = { fn: FN3, seqs: { head: HEAD3 }, vars: DV3 };

  const steps = [
    { title: '开场：一批序列进来',
      text: '引擎每一步真正算之前，ModelRunner.run 先把这一步排上的序列交给 prepare_prefill（整段算提示词时）或 prepare_decode（每条只算 1 个新 token 时），翻译成几条扁平数组。先看第 1 步：只有 A，调度器让它先算前 512 个（演示把一步上限设成 512）。函数先摆好空容器：几条空列表，cu_seqlens_q / k 从 [0] 起，两个最大值从 0 起，block_tables 先是 None。',
      code: ['nanovllm/engine/model_runner.py', 129, 137],
      view: VALL,
      state: { ...S1, r1: 1, rows: EMPTY },
      notes: [
        { at: fnAt, title: '两个进程各打一份', text: 'rank 0（橙）和 rank 1（蓝）的主线程各自调 run，拿到的序列相同，打出来的数组也完全相同。' },
        { at: cuAt('cuq', 0), title: '从 [0] 起', text: 'cu_seqlens 是前缀和：先放一个 0，每加一条序列追加一个数。' },
        { at: rowAt('bt', 0), title: 'block_tables = None', text: '虚线框 = 还没有。要不要建，循环结束后再定。' },
      ] },
    { title: 'A：起点、终点、两个长度',
      text: 'for seq in seqs 取出 A。start 取 A 已经在缓存里的 token 数：0。seqlen_q 取调度器给它排的数：512，这是这一步要新算的 token（注意力里的 Q）。end = start + seqlen_q = 512。seqlen_k = end：每个新 token 要看的 K 从第 0 个一直到 end，所以 K 的长度把已经缓存的也算进去——第 1 步缓存里还什么都没有，两个长度一样。',
      code: ['nanovllm/engine/model_runner.py', 138, 142],
      view: VSEQ,
      state: { ...S1, seqs: { ...S1.seqs, hot: 1 }, vars: { names: VN, vals: [[0, ['0', '512', '512', '512'], 'o']] }, rows: EMPTY, calc: [onVars(SRC)] },
      notes: [
        { at: headAt(0), title: 'seq 指着 A', text: '循环变量 seq：套环变橙 = 这一步挪到这里。' },
        { at: vAt(0, 1), title: 'seqlen_q = 512', text: 'A 有 767 个，这一步只排了前 512 个，剩下 255 个下一步再算。' },
        { at: vAt(0, 3), title: 'seqlen_k', text: '要看的 K 的长度 = 已缓存的 + 这一步新算的。' },
      ] },
    { title: '接上 token 和位置',
      text: 'input_ids 接上 A 的第 start 到第 end 个 token：s0…s511（seq[0:512] 就是 token_ids 的这一段，sequence.py:36-37）。positions 接上它们在 A 里的位置：range(0, 512)，也就是 0…511。模型靠 positions 知道每个 token 是第几个（旋转位置编码用它）。这两条最后不进 Context，直接交给模型。',
      code: ['nanovllm/engine/model_runner.py', 143, 144],
      view: VIN,
      state: { ...S1, vars: { names: VN, vals: VA1 }, rows: { ...EMPTY, ids: [[0, 's0…s511', 'o']], pos: [[0, '0…511', 'o']] },
        calc: [onIn(['input_ids += seq[0:512]', 'positions += range(0, 512)'])] },
      notes: [
        { at: rowAt('ids', 0), title: '这一步要算的 token', text: '一条序列的 token 接在前一条后面，整批拼成一条。' },
        { at: rowAt('pos', 0), title: '各自序列里的位置', text: '不是在整批里的下标，而是在 A 里是第几个。' },
      ] },
    { title: '两条前缀和各加一个',
      text: 'cu_seqlens_q 末尾追加「上一个数 + seqlen_q」：0 + 512 = 512；cu_seqlens_k 追加「上一个数 + seqlen_k」：也是 512。相邻两个数夹出这条序列在整批里的起止，flash-attn 靠它把拼成一条的数组切回一条条序列。max_seqlen_q / max_seqlen_k 记下最长的一条：512、512。',
      code: ['nanovllm/engine/model_runner.py', 145, 148],
      view: VCU,
      state: { ...S1, vars: { names: VN, vals: VA1 }, rows: { ...R1a, slot: EMPTY.slot, cuq: [['0', 'p'], ['512', 'o']], cuk: [['0', 'p'], ['512', 'o']], max: { q: ['512', 'o'], k: ['512', 'o'] } },
        calc: [onLow(['cu_seqlens_q：0 + 512 = 512', 'cu_seqlens_k：0 + 512 = 512'])] },
      notes: [
        { at: cuAt('cuq', 1), title: '[0, 512]', text: 'A 占这一批的第 0…511 行。' },
        { at: at(CX0 + 0.6, ZR.max), title: '最长的一条', text: 'max(512, 0) = 512。只有一条序列，两个最大值都是 512。' },
      ] },
    { title: '槽号循环：走哪几段',
      text: '接下来算这 512 个新 token 的 K/V 各写进缓存的哪一格。下面是每层的 KV 缓存：5 块（本例的假设），每块 256 个槽，槽号从 0 连续编到 1279，块 b 的槽从 b × 256 开始（看下面那把尺）。上面是 A 的位置，也按 256 个一段：第 0 段 0…255，第 1 段 256…511，第 2 段 512…767（A 只到 766）。这一步的位置 [0, 512) 落在哪几段？start_block = 0 // 256 = 0，end_block 向上取整 = 2（不含），所以循环走 i = 0、1。（预热时那条假序列没有块表，第 149-150 行直接跳过这一段。）',
      code: ['nanovllm/engine/model_runner.py', 149, 153],
      view: VADDR,
      state: { ...S1, vars: { names: VN, vals: VA1 }, rows: R1a, phys: {}, log: { ...LOG1, sbHot: 1 },
        acalc: { lines: ['start_block = 0 // 256 = 0', 'end_block = (512 + 255) // 256 = 2'] } },
      notes: [
        { at: lAt(1), title: '橙色 = 这一步的位置', text: '[start, end) = [0, 512)。A 的第 2 段这一步不算。' },
        { at: chipAt(1), title: 'block_table', text: 'A 的块表 [0, 1, 2]：第 i 段放在哪个物理块。分配时按全长 767 给足了 3 块。' },
        { at: ruleAt(3), title: '槽号 = 块号 × 256 + 块内位置', text: '块 3 的第一个槽是 3 × 256 = 768。' },
      ] },
    { title: 'i=0：槽 0…255',
      text: 'i = 0：block_table[0] = 0，这一段放在块 0。起点 slot_start = 0 × 256 = 0；i 是起始块，再加上 start 在块里的偏移 0 % 256 = 0。i 不是最后一块（最后一块是 end_block − 1 = 1），这一段写满整块：终点 slot_end = 0 × 256 + 256 = 256。slot_mapping 接上 range(0, 256)，也就是槽 0…255。',
      code: ['nanovllm/engine/model_runner.py', 153, 161],
      view: VSLOT,
      state: { ...S1, vars: { names: VN, vals: VA1 }, rows: { ...R1a, slot: [[0, 0, 2, '0…255', 'o']] }, phys: { hot: [[0, 256]] }, log: { ...LOG1, i: 0, iHot: 1 }, stag: [0, 256],
        acalc: { lines: ['slot_start = 0 × 256 + 0 % 256 = 0', 'slot_end = 0 × 256 + 256 = 256'] } },
      notes: [
        { at: chipAt(0), title: 'block_table[0] = 0', text: '逻辑第 0 段 → 物理块 0。橙色箭头 = 这一轮走的翻译。' },
        { at: pAt(0), title: '槽 0…255', text: 'slot_end 不含：range(0, 256)。' },
        { at: slotAt(0, 0, 2), title: '接在 slot_mapping 后面', text: '第 k 个新 token 的 K/V 写进 slot_mapping[k]。' },
      ] },
    { title: 'i=1：槽 256…511',
      text: 'i = 1：block_table[1] = 1。起点 1 × 256 = 256，不是起始块，不加偏移。i 是最后一块，终点不一定写满整块：这一块里写到 end − i × 256 = 512 − 256 = 256 个为止，所以终点 = 1 × 256 + 256 = 512。slot_mapping 接上槽 256…511。两段合起来 512 个槽，和 input_ids 里的 512 个 token 一一对应。',
      code: ['nanovllm/engine/model_runner.py', 153, 161],
      view: VSLOT,
      state: { ...S1, vars: { names: VN, vals: VA1 }, rows: { ...R1a, slot: [[0, 0, 2, '0…255', 'p'], [0, 1, 2, '256…511', 'o']] }, phys: { asg: [[0, 256]], hot: [[256, 512]] }, log: { ...LOG1, i: 1, iHot: 1 }, stag: [256, 512],
        acalc: { lines: ['slot_start = 1 × 256 = 256', 'slot_end = 1 × 256 + 512 − 1 × 256 = 512'] } },
      notes: [
        { at: acAt, title: '最后一块的终点', text: '从块头算，这一块里写 end − i × 256 个。本例正好 256 个，写满。' },
        { at: pAt(0), title: '浅橙 = 上一轮算的', text: '这次调用前几轮算好的槽。槽里此刻还没有 K/V，要等注意力层按这些槽号写。' },
        { at: slotAt(0, 1, 2), title: '一共 512 个槽', text: '和 512 个新 token 一一对应。' },
      ] },
    { title: '不带块表',
      text: '循环结束，比一比 K 的总长和 Q 的总长：cu_seqlens_k[-1] = 512，cu_seqlens_q[-1] = 512，不大于。说明每条序列要看的 K 都是这一步自己新算出来的，缓存里没有它要读的旧 K/V，于是 block_tables 保持 None。注意力层见到 None，就直接用刚算出的 K/V，不按块去缓存里读（attention.py:64-67）。之后也照样拷上 GPU、存进 Context，第 2 步再细看。',
      code: ['nanovllm/engine/model_runner.py', 162, 163],
      view: VCU,
      state: { ...S1, vars: { names: VN, vals: VA1 }, rows: { ...R1a, slot: [[0, 0, 2, '0…255', 'p'], [0, 1, 2, '256…511', 'p']], cuq: [['0', 'p'], ['512', 'o']], cuk: [['0', 'p'], ['512', 'o']] }, phys: { asg: [[0, 512]] },
        calc: [onLow(['cu_seqlens_k[-1] 对 cu_seqlens_q[-1]', '512 对 512 → 不大于 → None'])] },
      notes: [
        { at: cuAt('cuk', 1), title: 'K 的总长', text: '整批每条序列要看的 K 加起来。' },
        { at: rowAt('bt', 0), title: '还是 None', text: '第 1 步：要读的 K 全是这一步新算的。' },
      ] },
    { title: '换到第 2 步：三条序列',
      text: '跳到引擎第 2 步。这一步调度器排了三条：A 剩下的 255 个；B（530 个，开头 512 个和 A 一样，前缀缓存命中，只算 18 个）；C 的 10 个。prepare_prefill 被重新调用，所有列表从空的重新开始，和第 1 步无关。',
      code: ['nanovllm/engine/model_runner.py', 129, 138],
      view: VIN2,
      state: { fn: FN2, seqs: { head: HEAD2 }, rows: EMPTY, phys: { kv: KV2 } },
      notes: [
        { at: headAt(1), title: '三条一起', text: 'A 是排头，只有排头能被切块；B、C 都整段排上。' },
        { at: rowAt('ids', 0), title: '列表重新开始', text: '每次调用都是新的局部列表。' },
        { at: fnAt, title: '换了一批', text: 'seqs = [A, B, C]。' },
      ] },
    { title: 'A：从 512 接着算',
      text: '取出 A。第 1 步算完、记账时 num_cached_tokens 加上了 512（scheduler.py:84），所以 start = 512；这一步排了剩下的 255 个，seqlen_q = 255；end = 767。seqlen_k = 767：A 的 255 个新 token 要看的 K 从第 0 个起，前 512 个第 1 步算好、放在缓存里。',
      code: ['nanovllm/engine/model_runner.py', 138, 142],
      view: VSEQ,
      state: { fn: FN2, seqs: { head: HEAD2, cur: 0, hot: 1 }, vars: { names: VN, vals: [[0, VA2, 'o']] }, rows: EMPTY, phys: { kv: KV2 }, calc: [onVars(SRC)] },
      notes: [
        { at: vAt(0, 0), title: 'start = 512', text: '已经在缓存里的 token 数。' },
        { at: vAt(0, 3), title: 'K 比 Q 长', text: '767 > 255：要读第 1 步留在缓存里的 512 个。' },
      ] },
    { title: '位置从 512 开始',
      text: 'input_ids 接上 seq[512:767]，也就是 a0…a254；positions 接上 range(512, 767)，即 512…766。位置从 start 开始，不是从 0：这 255 个 token 在 A 里本来就排在第 512 个之后，模型算位置编码要用它们在 A 里的真实位置。cu_seqlens 和两个最大值也照第 1 步那样追加（后面一起看）。',
      code: ['nanovllm/engine/model_runner.py', 143, 144],
      view: VIN,
      state: { fn: FN2, seqs: { head: HEAD2, cur: 0 }, vars: { names: VN, vals: [[0, VA2, 'p']] }, phys: { kv: KV2 },
        rows: { ...EMPTY, ids: [[0, 'a0…a254', 'o']], pos: [[0, '512…766', 'o']], cuq: [['0', 'p'], ['255', 'p']], cuk: [['0', 'p'], ['767', 'p']], max: { q: ['255', 'p'], k: ['767', 'p'] } },
        calc: [onIn(['input_ids += seq[512:767]', 'positions += range(512, 767)'])] },
      notes: [
        { at: rowAt('pos', 0), title: '512…766', text: '从「已缓存数」开始：A 的前 512 个第 1 步已经算过。' },
        { at: rowAt('ids', 0), title: '只拿新的 255 个', text: '前 512 个 token 不再送进模型，它们的 K/V 从缓存里读。' },
      ] },
    { title: 'A：只走第 2 段',
      text: '灰色是第 1 步已经写进块 0、1 的 K/V。A 这次的位置是 [512, 767)，只落在第 2 段：start_block = 512 // 256 = 2，end_block = (767 + 255) // 256 = 3，循环只走 i = 2。block_table[2] = 2。i 既是起始块又是最后一块：起点 2 × 256 + 512 % 256 = 512，终点 2 × 256 + 767 − 2 × 256 = 767。slot_mapping 接上 512…766。块 2 的最后一格（槽 767）还空着，下一步 A 的新 token 写在那里。',
      code: ['nanovllm/engine/model_runner.py', 151, 161],
      view: VSLOT,
      state: { fn: FN2, seqs: { head: HEAD2, cur: 0 }, vars: { names: VN, vals: [[0, VA2, 'p']] },
        rows: { ...EMPTY, ids: [[0, 'a0…a254', 'p']], pos: [[0, '512…766', 'p']], cuq: [['0', 'p'], ['255', 'p']], cuk: [['0', 'p'], ['767', 'p']], max: { q: ['255', 'p'], k: ['767', 'p'] }, slot: [[0, 0, 1, '512…766', 'o']] },
        phys: { kv: KV2, hot: [[512, 767]] }, log: { name: 'A', n: 767, win: [512, 767], table: [0, 1, 2], sb: 2, eb: 3, sbHot: 1, i: 2, iHot: 1 }, stag: [512, 767],
        acalc: { lines: ['slot_start = 2 × 256 + 512 % 256 = 512', 'slot_end = 2 × 256 + 767 − 2 × 256 = 767'] } },
      notes: [
        { at: pAt(0), title: '灰色 = 已有 K/V', text: '第 1 步注意力层按槽 0…511 写进去的 s0…s511。' },
        { at: lAt(3), title: 'end_block 不含', text: 'range(2, 3) 只有 2。' },
        { at: pAt(2, 252), title: '槽 767 还空着', text: 'A 只有 767 个 token，第 767 号位置要等下一步。' },
      ] },
    { title: 'B：照此类推',
      text: '取出 B，照此类推：start = 512（B 命中了前缀，分配块时 num_cached_tokens 直接记成 2 × 256 = 512，block_manager.py:92），seqlen_q = 18，end = seqlen_k = 530。input_ids 接上 b0…b17，positions 接上 512…529。cu_seqlens_q 加到 255 + 18 = 273，cu_seqlens_k 加到 767 + 530 = 1297，两个最大值不变。浅橙的 A 那一栏是上一轮的值——这几个局部变量每轮都被覆盖，留着只为对照。',
      code: ['nanovllm/engine/model_runner.py', 138, 148],
      view: VIN,
      state: { fn: FN2, seqs: { head: HEAD2, cur: 1, hot: 1 }, vars: { names: VN, vals: [[0, VA2, 'lo'], [1, VB2, 'o']] }, phys: { kv: KV2 },
        rows: { ...EMPTY, ids: [[0, 'a0…a254', 'p'], [1, 'b0…b17', 'o']], pos: [[0, '512…766', 'p'], [1, '512…529', 'o']], cuq: [['0', 'p'], ['255', 'p'], ['273', 'o']], cuk: [['0', 'p'], ['767', 'p'], ['1297', 'o']], max: { q: ['255', 'p'], k: ['767', 'p'] }, slot: [[0, 0, 1, '512…766', 'p']] } },
      notes: [
        { at: rowAt('pos', 1), title: 'B 也从 512 开始', text: '前 512 个（系统提示 S）的 K/V 是第 1 步替 A 算的，B 直接读。' },
        { at: vAt(0, 1), title: '浅橙 = 上一轮', text: '处理 A 时算的值，此刻变量里已经是 B 的了。' },
      ] },
    { title: 'B：第 2 段翻到块 3',
      text: 'B 的位置 [512, 530) 也只落在第 2 段：start_block = 2，end_block = (530 + 255) // 256 = 3，只走 i = 2。这回 block_table[2] = 3：B 的第 2 段放在物理块 3，不是块 2——块表就是「逻辑第几段 → 物理第几块」的翻译表，槽号是翻译后的物理地址。起点 3 × 256 + 512 % 256 = 768，终点 3 × 256 + 530 − 2 × 256 = 786，slot_mapping 接上 768…785。B 的前两段和 A 一样指向块 0、1。',
      code: ['nanovllm/engine/model_runner.py', 151, 161],
      view: VSLOT,
      state: { fn: FN2, seqs: { head: HEAD2, cur: 1 }, vars: { names: VN, vals: [[0, VA2, 'lo'], [1, VB2, 'p']] },
        rows: { ...EMPTY, ids: [[0, 'a0…a254', 'p'], [1, 'b0…b17', 'p']], pos: [[0, '512…766', 'p'], [1, '512…529', 'p']], cuq: [['0', 'p'], ['255', 'p'], ['273', 'p']], cuk: [['0', 'p'], ['767', 'p'], ['1297', 'p']], max: { q: ['255', 'p'], k: ['767', 'p'] }, slot: [[0, 0, 1, '512…766', 'p'], [1, 0, 1, '768…785', 'o']] },
        phys: { kv: KV2, asg: [[512, 767]], hot: [[768, 786]] }, log: { name: 'B', n: 530, win: [512, 530], table: [0, 1, 3], sb: 2, eb: 3, sbHot: 1, i: 2, iHot: 1 }, stag: [768, 786],
        acalc: { lines: ['slot_start = 3 × 256 + 512 % 256 = 768', 'slot_end = 3 × 256 + 530 − 2 × 256 = 786'] } },
      notes: [
        { at: chipAt(2), title: '第 2 段 → 块 3', text: '同样是逻辑第 2 段，A 翻到块 2，B 翻到块 3。' },
        { at: pAt(3, 10), title: '槽 768…785', text: '只占块 3 的前 18 格。' },
        { at: chipAt(0), title: '前两段共用块 0、1', text: '前缀缓存命中：B 读的就是 A 第 1 步写进去的那 512 个 K/V。' },
      ] },
    { title: 'C：照此类推',
      text: '取出 C：没有缓存，start = 0，seqlen_q = 10，end = seqlen_k = 10。input_ids 接上 c0…c9，positions 接上 0…9。cu_seqlens_q 加到 273 + 10 = 283，cu_seqlens_k 加到 1297 + 10 = 1307。',
      code: ['nanovllm/engine/model_runner.py', 138, 148],
      view: VIN,
      state: { ...S2, seqs: { head: HEAD2, cur: 2, hot: 1 }, vars: { names: VN, vals: [[0, VA2, 'lo'], [1, VB2, 'lo'], [2, VC2, 'o']] }, phys: { kv: KV2, asg: [[512, 767], [768, 786]] },
        rows: { ...RALL2, ids: [[0, 'a0…a254', 'p'], [1, 'b0…b17', 'p'], [2, 'c0…c9', 'o']], pos: [[0, '512…766', 'p'], [1, '512…529', 'p'], [2, '0…9', 'o']], slot: [[0, 0, 1, '512…766', 'p'], [1, 0, 1, '768…785', 'p']], cuq: [['0', 'p'], ['255', 'p'], ['273', 'p'], ['283', 'o']], cuk: [['0', 'p'], ['767', 'p'], ['1297', 'p'], ['1307', 'o']] } },
      notes: [
        { at: rowAt('pos', 2), title: 'C 从 0 开始', text: 'C 和 S 没有共同开头，什么都没缓存。' },
        { at: vAt(2, 3), title: 'Q、K 一样长', text: '10 个 token 全是这一步新算的。' },
      ] },
    { title: 'C：块 4 的前 10 格',
      text: 'C 的位置 [0, 10)：start_block = 0，end_block = (10 + 255) // 256 = 1，只走 i = 0。block_table[0] = 4：C 只有一块，是物理块 4。起点 4 × 256 + 0 % 256 = 1024，终点 4 × 256 + 10 − 0 × 256 = 1034，slot_mapping 接上 1024…1033。整批 283 个新 token 对应 283 个槽：255 + 18 + 10。',
      code: ['nanovllm/engine/model_runner.py', 151, 161],
      view: VSLOT,
      state: { ...S2, phys: { kv: KV2, asg: [[512, 767], [768, 786]], hot: [[1024, 1034]] }, rows: { ...RALL2, slot: [[0, 0, 1, '512…766', 'p'], [1, 0, 1, '768…785', 'p'], [2, 0, 1, '1024…1033', 'o']] },
        log: { name: 'C', n: 10, win: [0, 10], table: [4], sb: 0, eb: 1, sbHot: 1, i: 0, iHot: 1 }, stag: [1024, 1034],
        acalc: { lines: ['slot_start = 4 × 256 + 0 % 256 = 1024', 'slot_end = 4 × 256 + 10 − 0 × 256 = 1034'] } },
      notes: [
        { at: chipAt(0), title: '逻辑第 0 段 → 块 4', text: '块号是分配时从空闲队列取到的，和序列先后无关。' },
        { at: pAt(4, 5), title: '槽 1024…1033', text: '块 4 的前 10 格。' },
        { at: slotAt(2), title: '283 个槽', text: '和 input_ids 的 283 个 token 一一对应。' },
      ] },
    { title: '回头看两条前缀和',
      text: '三条都处理完。cu_seqlens_q = [0, 255, 273, 283]：这一批 283 行里，A 占第 0…254 行，B 占 255…272，C 占 273…282。cu_seqlens_k = [0, 767, 1297, 1307]：按 K 算，A 要看 767 个，B 要看 530 个，C 要看 10 个——缓存里的前缀也算在内。max_seqlen_q = 255，max_seqlen_k = 767。输出层只取每条最后一行算下一个词：cu_seqlens_q[1:] − 1 = [254, 272, 282]（embed_head.py:58-60）。',
      code: ['nanovllm/engine/model_runner.py', 145, 148],
      view: VCU,
      state: { ...S2, seqs: { head: HEAD2 }, phys: PH2, rows: RALL2,
        calc: [onLow(['Q 相邻相减：255、18、10（新算的）', 'K 相邻相减：767、530、10（含缓存）'])] },
      notes: [
        { at: cuAt('cuq', 2), title: 'Q 的起止', text: 'B 占这一批的第 255…272 行。' },
        { at: cuAt('cuk', 2), title: 'K 的起止', text: '1297 − 767 = 530：B 要看自己全部 530 个 token 的 K。' },
        { at: at(CX0 + 4.45, ZR.max), title: 'max_seqlen_k = 767', text: 'A 最长。' },
      ] },
    { title: '1307 > 283：要块表',
      text: '比一比：cu_seqlens_k[-1] = 1307，cu_seqlens_q[-1] = 283。K 比 Q 多出 1024 个，这些 K/V 这一步不算，只能去缓存里读：A 要读自己第 1 步写的 512 个，B 要读 A 留下的 512 个（都在块 0、1）。要从缓存里读，注意力层就得知道每条序列的块在哪——所以这一步要建 block_tables。',
      code: ['nanovllm/engine/model_runner.py', 162, 163],
      view: VCU,
      state: { ...S2, seqs: { head: HEAD2 }, phys: PH2, rows: { ...RALL2, cuq: [['0', 'p'], ['255', 'p'], ['273', 'p'], ['283', 'o']], cuk: [['0', 'p'], ['767', 'p'], ['1297', 'p'], ['1307', 'o']] },
        calc: [onLow(['cu_seqlens_k[-1] 对 cu_seqlens_q[-1]', '1307 对 283 → 大于 → 建块表'])] },
      notes: [
        { at: cuAt('cuk', 3), title: 'K 的总长', text: '1307 − 283 = 1024 = A 的 512 + B 的 512，都在块 0、1 里。' },
        { at: rowAt('bt', 0), title: '不再是 None', text: '下一步把它建出来。' },
      ] },
    { title: '块表：短的补 -1',
      text: 'prepare_block_tables 先找最长的块表：A、B 各 3 块，C 1 块，max_len = 3。短的在后面补 -1，拼成一个 3 × 3 的整数表：[[0, 1, 2], [0, 1, 3], [4, -1, -1]]。第 k 行就是第 k 条序列「逻辑段 → 物理块」的翻译表，GPU 上的注意力按它去缓存里找 K/V。-1 只是占位：C 只有 10 个 token，只用得到第 0 格。【推断】flash-attn 按 cu_seqlens_k 给的长度读块表，读不到后面两个 -1。',
      code: ['nanovllm/engine/model_runner.py', 123, 127],
      view: VCU,
      state: { ...S2, seqs: { head: HEAD2 }, phys: PH2, rows: { ...RALL2, bt: BT2('o') },
        calc: [onLow(['max_len = max(3, 3, 1) = 3', 'C：[4] → [4, -1, -1]'])] },
      notes: [
        { at: at(sx(1) - SW / 3, ZR.bt), title: 'B 这一行', text: '[0, 1, 3]：前两段和 A 共用块 0、1。' },
        { at: at(sx(2) + SW / 6, ZR.bt), title: '-1 = 占位', text: '虚线 = 没有这一块。' },
      ] },
    { title: '拷上 GPU',
      text: '几条 Python 列表各自变成张量：先放进锁页内存（pin_memory，GPU 能直接从这里异步拷），再 .cuda(non_blocking=True) 发起拷贝，CPU 不等拷完就往下走。input_ids、positions 是 int64，其余是 int32。max_seqlen_q / max_seqlen_k 仍是两个普通整数，没有拷。',
      code: ['nanovllm/engine/model_runner.py', 164, 168],
      view: VARR,
      state: { ...S2, seqs: { head: HEAD2 }, phys: PH2, rows: { ...RALL2, bt: BT2('p') }, gpu: ['ids', 'pos', 'cuq', 'cuk', 'slot', 'bt'] },
      notes: [
        { at: at(RX, ZR.ids), title: '金色 = 已在 GPU 上', text: '之后不再改。' },
        { at: at(CX0 + 0.6, ZR.max), title: '两个最大值不拷', text: '它们是整数，原样交给 flash-attn。' },
      ] },
    { title: '存进全局 Context',
      text: 'set_context 用这一步的数组新建一个 Context，赋给模块级的全局变量 _CONTEXT（context.py:21-23），并记下 is_prefill = True。input_ids、positions 不进 Context，直接 return 给模型；注意力层和输出层要用的东西，自己去 Context 里取（attention.py:60，embed_head.py:57）。为什么用全局变量、不当参数传？源码没写。【推断】这样模型的前向只收 (input_ids, positions) 两个参数，录 CUDA graph 和普通调用都用同一个签名。',
      code: ['nanovllm/engine/model_runner.py', 169, 170],
      view: VARR,
      state: { ...S2, seqs: { head: HEAD2 }, phys: PH2, rows: { ...RALL2, bt: BT2('p'), pre: ['True', 'o'] }, gpu: ['ids', 'pos', 'cuq', 'cuk', 'slot', 'bt'], ctx: 'set' },
      notes: [
        { at: at(0, ZH), title: '每个进程一份', text: '_CONTEXT 是模块里的全局变量。rank 1 在自己的进程里存了一份一样的。' },
        { at: rowAt('pre', 0), title: 'is_prefill = True', text: '注意力层据此走 prefill 那条路。' },
        { at: rowAt('ids', 0), title: '框外的两条', text: 'input_ids、positions 直接 return 给 run，run 拿它们调 run_model。' },
      ] },
    { title: '换到第 3 步：decode',
      text: '跳到引擎第 3 步：三条序列各采到了 1 个新 token（A#1、B#1、C#1），这一步每条只算这 1 个，走 prepare_decode。它更简单：input_ids 只放每条的 last_token，positions 放 len(seq) − 1——新 token 是序列的最后一个，位置就是长度减一：767、530、10。decode 用不到 cu_seqlens 和两个最大值。',
      code: ['nanovllm/engine/model_runner.py', 172, 179],
      view: VIN2,
      state: { ...S3, rows: { ids: [[0, 'A#1', 'o'], [1, 'B#1', 'o'], [2, 'C#1', 'o']], pos: [[0, '767', 'o'], [1, '530', 'o'], [2, '10', 'o']] }, phys: { kv: KV3 },
        calc: [{ lines: ['positions =', 'len(seq) − 1'], x: 1.55, z: ZF, w: 3.7, d: 1.15 }] },
      notes: [
        { at: rowAt('ids', 0), title: '只送最后一个 token', text: '前面的 token 都已经有 K/V 在缓存里。' },
        { at: rowAt('pos', 1), title: 'B 的位置 530', text: 'B 现在 531 个 token，新 token 是第 530 号。' },
      ] },
    { title: '记下各条总长',
      text: 'context_lens 记每条序列现在的总长：768、531、11。decode 时新 token 要看自己和前面全部的 K，这就是要看的长度；它取代了 prefill 里的 cu_seqlens_k。',
      code: ['nanovllm/engine/model_runner.py', 180, 180],
      view: V(xL, ZR.ctx - 0.45, xR, ZV[1] + 0.45),
      state: { ...S3, vars: { names: DN, vals: [[0, [['768', 'o'], 'A#1'], 'p'], [1, [['531', 'o'], 'B#1'], 'p'], [2, [['11', 'o'], 'C#1'], 'p']] }, rows: { ...RD3, ctx: [[0, '768', 'o'], [1, '531', 'o'], [2, '11', 'o']] }, phys: { kv: KV3 } },
      notes: [
        { at: rowAt('ctx', 0), title: 'A 要看 768 个', text: '包括这一步新算的 A#1 自己。' },
        { at: vAt(0, 0), title: '就是 len(seq)', text: 'Sequence 的 __len__ 返回 num_tokens（sequence.py:33-34）。' },
      ] },
    { title: 'decode 的槽号',
      text: '每条只有 1 个新 token，槽号一句话算完：块表最后一个块号 × 256 + 最后一块里的 token 数 − 1，就是新 token 在缓存里的那一格。最后一块里的 token 数 = 长度 − (块数 − 1) × 256（sequence.py:59-61）：A 768 − 512 = 256，B 531 − 512 = 19，C 11。A：2 × 256 + 256 − 1 = 767，正是第 2 步空着的那一格；B：3 × 256 + 19 − 1 = 786；C：4 × 256 + 11 − 1 = 1034。',
      code: ['nanovllm/engine/model_runner.py', 181, 181],
      view: VSLOT,
      state: { ...S3, rows: { ...RD3, ctx: [[0, '768', 'p'], [1, '531', 'p'], [2, '11', 'p']], slot: [[0, 0, 1, '767', 'o'], [1, 0, 1, '786', 'o'], [2, 0, 1, '1034', 'o']] },
        phys: { kv: KV3, hot: [[767, 768], [786, 787], [1034, 1035]] }, log: { name: 'A', n: 768, win: [767, 768], table: [0, 1, 2] },
        acalc: { lines: ['A：2 × 256 + 256 − 1 = 767', 'B：3 × 256 + 19 − 1 = 786', 'C：4 × 256 + 11 − 1 = 1034'], d: 2.0 } },
      notes: [
        { at: pAt(2, 250), title: 'A#1 → 槽 767', text: '块 2 的最后一格，块 2 这下满了。' },
        { at: pAt(3, 18), title: 'B#1 → 槽 786', text: '块 3 第 18 格。' },
        { at: pAt(4, 10), title: 'C#1 → 槽 1034', text: '块 4 第 10 格。' },
      ] },
    { title: 'decode 也存 Context',
      text: 'decode 每次都建块表：新 token 要看的 K 全在缓存里，只能按块表去读。表和第 2 步一样：[[0, 1, 2], [0, 1, 3], [4, -1, -1]]。几条数组拷上 GPU 后，set_context(False, …) 只存 slot_mapping、context_lens、block_tables，is_prefill = False；cu_seqlens 和两个最大值留默认的 None / 0。',
      code: ['nanovllm/engine/model_runner.py', 182, 188],
      view: VARR,
      state: { ...S3, rows: { ...RD3, ctx: [[0, '768', 'p'], [1, '531', 'p'], [2, '11', 'p']], slot: [[0, 0, 1, '767', 'p'], [1, 0, 1, '786', 'p'], [2, 0, 1, '1034', 'p']], bt: BT2('o'), pre: ['False', 'o'], cuq: [['None', 'g']], cuk: [['None', 'g']], max: { q: ['0', 'g'], k: ['0', 'g'] } },
        phys: { kv: KV3, asg: [[767, 768], [786, 787], [1034, 1035]] }, gpu: ['ids', 'pos', 'slot', 'ctx', 'bt'], ctx: 'set' },
      notes: [
        { at: rowAt('bt', 0), title: '总是带块表', text: 'prepare_decode 无条件调 prepare_block_tables。' },
        { at: rowAt('pre', 0), title: 'is_prefill = False', text: '注意力层据此走 decode 那条路（attention.py:71-74）。' },
        { at: cuAt('cuq', 0), title: '没有 cu_seqlens', text: 'decode 不传，Context 里留默认的 None；两个最大值留 0。' },
      ] },
    { title: '用完清空 Context',
      text: 'run 拿到 input_ids、positions 后跑模型：注意力层先按 slot_mapping 把 A#1、B#1、C#1 的 K/V 写进槽 767、786、1034，再按块表读；decode 时还要把这几条拷进 CUDA graph 的固定缓冲（这一段在「显存与 CUDA graph」零件里演）。rank 0 采样完，两边都调 reset_context，_CONTEXT 换回一个全是默认值的 Context()（context.py:25-27），这一步的数组都不再用。下一步再重新打包。',
      code: ['nanovllm/engine/model_runner.py', 214, 220],
      view: VARR,
      state: { ...S3, rows: { ids: [[0, 'A#1', 'g'], [1, 'B#1', 'g'], [2, 'C#1', 'g']], pos: [[0, '767', 'g'], [1, '530', 'g'], [2, '10', 'g']], ctx: [[0, 'None', 'g']], slot: [[0, 0, 1, 'None', 'g']], bt: 'none', pre: ['False', 'g'], cuq: [['None', 'g']], cuk: [['None', 'g']], max: { q: ['0', 'g'], k: ['0', 'g'] } },
        phys: { kv: [[0, 768], [768, 787], [1024, 1035]] }, ctx: 'reset' },
      notes: [
        { at: at(0, ZH), title: 'reset_context', text: '新建一个默认值的 Context：几个数组是 None，两个最大值是 0。' },
        { at: rowAt('ids', 1), title: '这一步的数组用完了', text: '虚线 = 不再存在。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '一批序列 → 几条扁平数组',
    intro: '这是 ModelRunner.run 每一步开头做的事：把调度器挑出的一批序列，翻译成 GPU 直接能用的几条数组——读哪些 token、它们在第几位、K/V 写进缓存的哪个槽、从哪些块读旧的 K/V。数据是全局示例（每块 256 个 token，本例只有 5 块）：引擎第 1 步只有 A 的前 512 个；第 2 步 A、B、C 三条，B 借用 A 的前缀；第 3 步三条各 decode 1 个。本场景的约定：灰色填充 = 缓存里已经有的 K/V；金色小牌 = 已经拷到 GPU 上的张量。',
    steps, set,
  };
}
