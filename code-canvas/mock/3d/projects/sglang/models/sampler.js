// sampler · 取 logits + 采样 —— 比喻：一排高低不一的分数柱，一道"取最高"的闸门，出口托盘上印着挑出的 token 编号。
//
// 每一排柱 = 批里一条请求最后一个 token 位的 logits（真实是 151936 个分数，图里缩成 24 根；柱高只是示意，没有真分数）。
// 两排 = 批里最多 2 条（BC 同批时）。最高那根涂蓝（这一步挑中的），位置按 token 编号在词表里的比例摆。
//
// 部件 → 源码（路径从仓库根算）
//   一排分数柱              只取每条最后一个 token 位：last_index = cumsum(extend_seq_lens) − 1
//                           python/sglang/srt/layers/logits_processor.py:1155-1156；next_token_logits 形状 [bs, 151936]
//   "取最高"闸门            facts.all_greedy → sampler_argmax：python/sglang/srt/layers/sampler.py:200-208；
//                           温度 0 在建 SamplingParams 时已改成 temperature=1.0、top_k=1（sampling/sampling_params.py:328-331）
//   出口托盘上的编号牌       next_token_ids（留在 GPU），交回 TpModelWorker：python/sglang/srt/managers/tp_worker.py:843-847
//
// 状态 { on, out: [] | [id] | [id, id] }
//   out 为空      没在采样：两排柱都半透明，闸门中性色，托盘空
//   out 有 n 个   前 n 排柱实起来，各排最高那根涂蓝，闸门亮蓝，托盘上出 n 块蓝牌、印着编号
//   on false      整体半透明 + 虚线外框，名字照样看得见
export const demo = [
  { out: [] },
  { out: [12095] },
  { out: [26194, 21718] },
  { on: false },
];

const PAPER = '#fffaf0', STEEL = '#ced4da', IRON = '#868e96';
const VOCAB = 151936, N = 24;

export default function sampler(K, opts) {
  const { w, d, color, label, sub } = opts;
  const T = K.THREE, group = new T.Group();
  const HOT = opts.threads.sched;
  const W = w / 2, D = d / 2, BH = 0.1;
  const all = [];
  const put = (o, x, y, z) => { group.add(K.at(o, x, y, z)); if (o.isMesh && o.userData.base === undefined) all.push(o); return o; };

  put(K.box(w, BH, d, K.shade(color, 0.7), 0.12), 0, 0, 0);

  // 两排分数柱（后面那排 = 第 0 条）
  const rowZ = [-0.92, -0.42], bx0 = -W + 0.12, bx1 = 0.8, pitch = (bx1 - bx0) / N;
  const barX = (i) => bx0 + pitch * (i + 0.5);
  const hOf = (r, i) => { const v = Math.sin(i * 12.9898 + r * 78.233) * 43758.5453; return 0.14 + 0.36 * (v - Math.floor(v)); };
  const TOP = 0.82;
  put(K.box(bx1 - bx0 + 0.08, 0.02, 0.86, K.shade(color, 1.6), 0.05), (bx0 + bx1) / 2, BH, (rowZ[0] + rowZ[1]) / 2);
  const rows = rowZ.map((z, r) => Array.from({ length: N }, (_, i) =>
    put(K.box(pitch - 0.035, 1, 0.3, K.shade(color, 1.35), 0.02), barX(i), BH + 0.02, z)));
  const capOf = rows.map((_, r) => put(K.box(pitch + 0.02, 0.04, 0.36, HOT, 0.02), 0, 0, rowZ[r]));

  // 闸门：取最高（两根柱 + 横梁，跨两排）
  const gx = 1.08, gz0 = rowZ[0] - 0.22, gz1 = rowZ[1] + 0.22, gH = 0.7, gC = K.shade(color, 0.55);
  const posts = [put(K.box(0.1, gH, 0.1, gC, 0.02), gx, BH, gz0), put(K.box(0.1, gH, 0.1, gC, 0.02), gx, BH, gz1)];
  const beam = put(K.box(0.14, 0.08, gz1 - gz0 + 0.1, gC, 0.03), gx, BH + gH, (gz0 + gz1) / 2);

  // 出口托盘 + 编号牌
  const tx0 = 1.3, tx1 = W - 0.05, tcx = (tx0 + tx1) / 2;
  put(K.box(tx1 - tx0, 0.06, gz1 - gz0 + 0.1, STEEL, 0.06), tcx, BH, (gz0 + gz1) / 2);
  put(K.box(0.05, 0.12, gz1 - gz0 + 0.1, IRON, 0.02), tx0 + 0.03, BH, (gz0 + gz1) / 2);
  const tiles = rowZ.map((z) => {
    const g = new T.Group(), b = K.box(tx1 - tx0 - 0.2, 0.09, 0.4, HOT, 0.05);
    g.add(b); all.push(b);
    g.userData = { text: null };
    group.add(K.at(g, tcx + 0.04, BH + 0.06, z));
    return g;
  });
  const silkCache = {};
  const tileText = (g, t) => {
    if (g.userData.text === t) return;
    if (g.userData.silk) g.remove(g.userData.silk);
    const s = silkCache[t] || (silkCache[t] = K.silk(t, tx1 - tx0 - 0.3, 0.36, { ink: K.inkOn(HOT) }));
    g.add(K.at(s, 0, 0.1, 0));
    g.userData.text = t; g.userData.silk = s;
  };

  // 两个短标注（柱下、托盘下）
  const zTag = 0.02;
  [['logits', (bx0 + bx1) / 2 - 0.9], ['token 号', tcx]].forEach(([t, x]) => {
    put(K.box(0.86, 0.025, 0.3, PAPER, 0.03, { edges: false }), x, BH, zTag);
    put(K.silk(t, 0.82, 0.28), x, BH + 0.037, zTag);
  });

  // 名牌（前面）
  const nx0 = -W + 0.06, nx1 = 1.15, nz0 = 0.3, nz1 = D - 0.05, plateC = K.shade(color, 1.35);
  put(K.box(nx1 - nx0, 0.06, nz1 - nz0, plateC, 0.06), (nx0 + nx1) / 2, BH, (nz0 + nz1) / 2);
  if (label) put(K.silk(label, nx1 - nx0 - 0.12, nz1 - nz0 - 0.04, { sub, ink: K.inkOn(plateC) }), (nx0 + nx1) / 2, BH + 0.072, (nz0 + nz1) / 2);

  // 虚线外框（on:false）
  const dash = new T.LineSegments(new T.EdgesGeometry(K.rbox(w - 0.04, BH + 0.02, d - 0.04, 0.12), 40),
    new T.LineDashedMaterial({ color: K.shade(color, 0.4), dashSize: 0.12, gapSize: 0.08 }));
  dash.computeLineDistances();
  group.add(dash);

  const setOp = (m, o) => {
    const mats = [m.material, ...m.children.filter((c) => c.isLineSegments).map((c) => c.material)];
    for (const mt of mats) { mt.transparent = o < 1; mt.opacity = o; mt.needsUpdate = true; }
    m.castShadow = o === 1;
  };
  let gen = 0;
  function set(state = {}, animate) {
    const on = state.on !== false;
    const out = on && Array.isArray(state.out) ? state.out.slice(0, 2) : [];
    const win = out.map((id) => Math.min(N - 1, Math.floor((id / VOCAB) * N)));
    const me = ++gen;
    for (const m of all) setOp(m, 1);
    const place = (k) => rows.forEach((bars, r) => bars.forEach((m, i) => {
      const hit = r < out.length && i === win[r];
      const h = hit ? hOf(r, i) + (TOP - hOf(r, i)) * k : hOf(r, i);
      m.scale.y = h;
      if (hit) capOf[r].position.set(barX(i), BH + 0.02 + h, rowZ[r]);
    }));
    rows.forEach((bars, r) => {
      const live = r < out.length;
      bars.forEach((m, i) => { K.paint(m, live && i === win[r] ? HOT : K.shade(color, 1.35)); if (!live) setOp(m, 0.35); });
      capOf[r].visible = live;
    });
    for (const m of [...posts, beam]) K.paint(m, out.length ? HOT : gC);
    tiles.forEach((g, r) => { g.visible = r < out.length; if (g.visible) tileText(g, String(out[r])); g.position.x = tcx + 0.04; });
    dash.visible = !on;
    if (!on) for (const m of all) setOp(m, 0.35);
    if (!animate || !out.length) { place(1); return; }
    place(0);
    K.tween(450, (k) => {
      if (me !== gen) return;
      place(k);
      tiles.forEach((g) => { g.position.x = tcx + 0.04 - 0.35 * (1 - k); });
    });
  }
  set({}, false);

  const legend = [
    { at: [barX(16), BH + 0.02 + hOf(0, 16), rowZ[0]], title: '每条一排分数',
      text: '只取每条最后一个 token 位的 logits：151936 个分数，图里缩成 24 根。',
      ref: ['python/sglang/srt/layers/logits_processor.py', 1155, 1156] },
    { at: [gx, BH + gH + 0.08, (gz0 + gz1) / 2], title: '贪心取最高',
      text: '温度 0 早被改成 top_k=1，这里直接挑分数最高的，不做 softmax。',
      ref: ['python/sglang/srt/layers/sampler.py', 200, 208] },
    { at: [tcx, BH + 0.15, rowZ[0]], title: '交回编号',
      text: '挑出的 token 编号留在 GPU 上，交回去写进 FutureMap 给下一步用。',
      ref: ['python/sglang/srt/managers/tp_worker.py', 843, 847] },
  ];

  return { group, top: BH + 0.06, stand: [1.85, (nz0 + nz1) / 2], set, legend };
}
