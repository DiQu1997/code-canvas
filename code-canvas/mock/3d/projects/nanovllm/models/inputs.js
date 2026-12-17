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
