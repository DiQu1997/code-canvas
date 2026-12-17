// models/graphs.js —— 开机时录好的 36 张 decode 前向"录像"（CUDA graph），摆在 GPU 底座上
//
// 比喻：一只深色托盘里码着 36 盘录像带，每盘录的是"批大小为 N 时的一次 decode 前向"。
// 前排 4 盘单放（批 1、2、4、8，带子上印着批大小），后排 4 摞、每摞 8 盘（批 16、32、48 … 512，每隔 16 一盘）。
// 托盘 = 36 盘共用的一个显存池；托盘前面一排 6 块白板 = 回放前要先抄进去的固定输入 / 输出缓冲。
//
// 部件 → 源码
//   36 盘录像带       graph_bs = [1, 2, 4, 8] + range(16, 513, 16)：nanovllm/engine/model_runner.py:226, 234；
//                     从大到小逐张录：:238-247（count 0 → 36 的动画也按 512 → 1 的顺序一盘盘出现）
//   深色托盘          所有录像共用一个显存池：第一张录完后拿到 graph.pool()，之后都录进它：model_runner.py:236, 242-245
//   前面 6 块白板     graph_vars：input_ids、positions、slot_mapping、context_lens、block_tables 五块输入（灰白）
//                     + outputs 一块输出（浅灰）：model_runner.py:228-233, 250-257
//   被抽出、上色的那盘 decode 时挑不小于当前批的最小一张回放：model_runner.py:202, 211；批超过 512 或 prefill 不用录像：:197-198
//
// 状态 { rank: 0|1, count: 0|36, replay: null|整数 }，默认 count = 36、replay = null
//   count 36 = 码满；0 = 空托盘（只剩虚线空位，白板也还没建）
//   replay  这一步在回放：按源码同样的规则挑出"不小于 replay 的最小那盘"，抽出来、涂成这张卡所在进程的线程色
//           （rank 0 橙，rank 1 蓝）
export const demo = [
  { rank: 0, count: 36, replay: null },
  { rank: 0, count: 36, replay: 4 },
  { rank: 1, count: 36, replay: 2 },
  { rank: 0, count: 0, replay: null },
];

const PAPER = '#fffaf0', METAL = '#ced4da';
const GRAPH_BS = [1, 2, 4, 8];
for (let b = 16; b <= 512; b += 16) GRAPH_BS.push(b);

export default function graphs(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, trayH = 0.1, top = trayH;
  const trayCol = K.shade(color, 0.4), tapeA = color, tapeB = K.shade(color, 0.86);

  const ghost = (gw, gh, gd) => {
    const geo = K.rbox(gw, gh, gd, 0.05), m = K.solid(geo, color, { opacity: 0.35, edges: false });
    const ln = new T.LineSegments(new T.EdgesGeometry(geo, 40),
      new T.LineDashedMaterial({ color: K.shade(color, 0.45), dashSize: 0.1, gapSize: 0.07 }));
    ln.computeLineDistances();
    m.add(ln);
    return m;
  };

  // 托盘 = 显存池
  add(K.box(w, trayH, d, trayCol, 0.12), 0, 0, 0);

  // 4 列：x 中心
  const colW = 1.06, colGap = (w - 0.2 - 4 * colW) / 3;
  const colX = [0, 1, 2, 3].map((i) => -hw + 0.1 + colW / 2 + i * (colW + colGap));

  const tapes = {}; // 批大小 -> { g, body, home: Vector3, out: Vector3 }
  // 后排：4 摞 × 8 盘，批 16 … 512
  const stD = 0.8, stZ = -hd + 0.12 + stD / 2, tH = 0.095, tP = 0.11;
  const stackTop = trayH + 8 * tP;
  const rangeTags = [];
  for (let c = 0; c < 4; c++) {
    for (let j = 0; j < 8; j++) {
      const bs = 16 * (c * 8 + j + 1), g = new T.Group();
      const body = add(K.box(colW - 0.06, tH, stD, j % 2 ? tapeB : tapeA, 0.05), 0, 0, 0, g);
      const home = new T.Vector3(colX[c], trayH + j * tP, stZ);
      add(g, home.x, home.y, home.z);
      tapes[bs] = { g, body, base: j % 2 ? tapeB : tapeA, home, out: home.clone().add(new T.Vector3(0, 0, 0.3)) };
    }
    rangeTags.push(add(K.silk(16 * (c * 8 + 1) + '–' + 16 * (c * 8 + 8), colW - 0.1, 0.62, { ink: K.INK }), colX[c], stackTop + 0.012, stZ));
  }
  // 前排：4 盘单放的录像带，批 1、2、4、8。带面：后半是印着批大小的纸标签，前半是带窗和两只卷轴
  const bD = 1.1, bZ = stZ + stD / 2 + 0.38 + bD / 2, bH = 0.2;
  [1, 2, 4, 8].forEach((bs, c) => {
    const g = new T.Group();
    const body = add(K.box(colW, bH, bD, tapeA, 0.07), 0, 0, 0, g);
    add(K.box(colW - 0.16, 0.012, 0.6, PAPER, 0.03), 0, bH, -0.17, g);
    add(K.silk(String(bs), 0.8, 0.6, { ink: K.INK }), 0, bH + 0.024, -0.17, g);
    add(K.box(colW - 0.34, 0.012, 0.24, K.INK, 0.03), 0, bH, 0.34, g);
    for (const s of [-1, 1]) add(K.cyl(0.08, 0.022, PAPER, { seg: 16, edges: false }), s * 0.18, bH, 0.34, g);
    const home = new T.Vector3(colX[c], trayH, bZ);
    add(g, home.x, home.y, home.z);
    tapes[bs] = { g, body, base: tapeA, home, out: home.clone().add(new T.Vector3(0, 0.42, 0)) };
  });

  // 固定缓冲 graph_vars：5 块输入 + 1 块输出
  const vD = 0.55, vZ = bZ + bD / 2 + 0.25 + vD / 2, vW = (w - 0.2 - 5 * 0.1) / 6;
  const bufs = [0, 1, 2, 3, 4, 5].map((i) =>
    add(K.box(vW, 0.1, vD, i === 5 ? METAL : PAPER, 0.04), -hw + 0.1 + vW / 2 + i * (vW + 0.1), trayH, vZ));

  // 空位（count 0 时）：4 摞 + 4 盘的轮廓
  const ghosts = [
    ...colX.map((x) => add(ghost(colW - 0.06, 8 * tP - 0.015, stD), x, trayH, stZ)),
    ...colX.map((x) => add(ghost(colW, bH, bD), x, trayH, bZ)),
  ];

  // 名字印在托盘前沿左边，右边留给小人
  const nameW = 3.3, nz0 = vZ + vD / 2 + 0.06, nameD = hd - 0.08 - nz0;
  add(K.silk(label, nameW, nameD, { ink: K.inkOn(trayCol), sub }), -hw + 0.12 + nameW / 2, trayH + 0.012, (nz0 + hd - 0.08) / 2);

  const legend = [
    { at: [colX[2], trayH + bH, bZ - 0.17], title: '挑够用的最小一张',
      text: 'decode 挑不小于当前批的最小一张：批 3 用批 4 的，空行槽号填 -1。',
      ref: ['nanovllm/engine/model_runner.py', 202, 206] },
    { at: [colX[1], stackTop, stZ], title: '共 36 张',
      text: '批大小 1、2、4、8，再从 16 起每隔 16 一张到 512，共 36 张。',
      ref: ['nanovllm/engine/model_runner.py', 234, 234] },
    { at: [-hw + 0.06, trayH, (stZ + bZ) / 2], title: '共用一个显存池',
      text: '从批 512 往下录；第一张录完拿到显存池，后面每张都录进同一个池。',
      ref: ['nanovllm/engine/model_runner.py', 238, 245] },
    { at: [colX[2], trayH + 0.1, vZ], title: '固定的输入输出',
      text: '回放前把输入抄进这几块固定缓冲，回放完从 outputs 取结果。',
      ref: ['nanovllm/engine/model_runner.py', 203, 212] },
  ];

  // 录制顺序：512 → 1。count 动画按这个顺序一盘盘出现 / 消失
  const order = GRAPH_BS.slice().reverse();
  const shown = Object.fromEntries(GRAPH_BS.map((b) => [b, true]));
  const showTape = (bs, v) => { shown[bs] = v; tapes[bs].g.visible = v; };
  const showRest = (v) => { rangeTags.forEach((m) => { m.visible = v; }); bufs.forEach((m) => { m.visible = v; }); };

  function set(st = {}, animate) {
    const full = (st.count ?? 36) > 0;
    const hi = st.rank === 1 ? threads.r1 : threads.caller;
    const pick = full && st.replay != null ? GRAPH_BS.find((b) => b >= st.replay) ?? null : null;
    const from = {};
    for (const bs of GRAPH_BS) {
      const t = tapes[bs], on = bs === pick;
      K.paint(t.body, on ? hi : t.base);
      from[bs] = t.g.position.clone();
      if (!animate) t.g.position.copy(on ? t.out : t.home);
    }
    if (!animate) {
      for (const bs of GRAPH_BS) showTape(bs, full);
      showRest(full);
      ghosts.forEach((m) => { m.visible = !full; });
      return;
    }
    const was = GRAPH_BS.map((b) => shown[b]);
    K.tween(550, (k) => {
      for (const bs of GRAPH_BS) {
        const t = tapes[bs];
        t.g.position.lerpVectors(from[bs], bs === pick ? t.out : t.home, k);
      }
      // 码满：按 512 → 1 一盘盘出现；清空：倒过来一盘盘拿走
      order.forEach((bs, r) => {
        if (full && !was[GRAPH_BS.indexOf(bs)]) showTape(bs, k * order.length >= r + 1 || k >= 1);
        if (!full && was[GRAPH_BS.indexOf(bs)]) showTape(bs, k * order.length < order.length - r && k < 1);
      });
      if (k >= 1) { showRest(full); ghosts.forEach((m) => { m.visible = !full; }); }
    });
  }
  set({}, false);

  return { group, top, stand: [hw - 0.6, hd - 0.55], set, legend };
}
