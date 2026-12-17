// models/linear.js —— 并行线性层：一层里的四个大矩阵，每张卡只放一半
//
// 比喻：两排"切开的矩阵板"。每块板的 x 方向是输出维、z 方向是输入维。
//   每排一对：左边一块按列切（输出维切成两根竖条），中间一块按行切（输入维切成两根横条），
//   右边一个"∑ 合账杯"，再往右一截出口管通向另一张卡。
//   本卡那一半是实心的，另一半画成半透明 + 虚线边（在另一张卡上）。
//
// 部件 → 源码（nano-vllm @ bb823b3）
//   后排 · 竖条三段 q|k|v   QKVParallelLinear：按列切，每卡 2048 行，q [0,1024) k [1024,1536) v [1536,2048)
//                         nanovllm/layers/linear.py:96-128；用在 nanovllm/models/qwen3.py:42-48, 77
//   后排 · 横条            o_proj = RowParallelLinear：按行切，每卡取输入维的一半 (1024, 1024)
//                         nanovllm/layers/linear.py:131-150；nanovllm/models/qwen3.py:49-53, 87
//   前排 · 竖条两段 gate|up MergedColumnParallelLinear：每卡 3072 行，gate [0,1536) up [1536,3072)
//                         nanovllm/layers/linear.py:76-93；nanovllm/models/qwen3.py:100-104, 114
//   前排 · 横条            down_proj = RowParallelLinear：输入 3072 → 每卡 1536
//                         nanovllm/models/qwen3.py:105-109, 116
//   竖条 → 横条之间的小箭头  按列切算出的那一半输出，正好是按行切这张卡需要的那一半输入，中间不通信
//                         nanovllm/layers/linear.py:72-73（列切 forward 不通信）
//   ∑ 合账杯 + 出口管       行切算出的是部分和，all_reduce 和另一张卡的部分和相加：linear.py:152-156
//                         杯子下层 = 本卡的部分和，上层 = 另一张卡的部分和（还没来时是虚的）
//   哪一半归谁             rank 0 拿前一半、rank 1 拿后一半：linear.py:68, 92, 127, 148
//                         列切的"前一半"画在左（输出维从左往右），行切的"前一半"画在后（输入维从后往前）
//
// 状态 { rank: 0|1, reduce: false|true }，默认 reduce=false
//   rank    本卡那一半实心：rank 0 = 左竖条 + 后横条，rank 1 = 右竖条 + 前横条；另一半半透明 + 虚线
//   reduce  all_reduce 正在做：两只合账杯的上层（另一张卡的部分和）落进来、和出口管一起涂成本卡线程色
//           （rank 0 橙，rank 1 蓝）；不做时上层是虚的、出口管灰
export const demo = [
  { rank: 0, reduce: false },
  { rank: 0, reduce: true },
  { rank: 1, reduce: true },
  { rank: 1, reduce: false },
];

const PAPER = '#fffaf0', METAL = '#868e96', DASH = '#495057';

export default function linear(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;
  const BASE = 0.08, TH = 0.18, CUP = 0.13;

  // 能在"实心"和"半透明 + 虚线边"之间切换的盒子
  function swap(bw, bh, bd, col, r = 0.04) {
    const m = K.box(bw, bh, bd, col, r);
    const dl = new T.LineSegments(new T.EdgesGeometry(m.geometry, 40), new T.LineDashedMaterial({ color: DASH, dashSize: 0.06, gapSize: 0.045 }));
    dl.computeLineDistances();
    m.userData.edge = m.children[0];
    m.userData.dash = dl;
    m.add(dl);
    return m;
  }
  function solidness(m, k) {   // k = 1 实心，0 = 半透明 + 虚线
    const mat = m.material, opaque = k >= 0.999;
    if (mat.transparent === opaque) { mat.transparent = !opaque; mat.needsUpdate = true; }
    mat.opacity = 0.4 + 0.6 * k;
    mat.depthWrite = opaque;
    m.castShadow = opaque;
    m.userData.edge.visible = k > 0.5;
    m.userData.dash.visible = k <= 0.5;
  }

  // 底板
  add(K.box(w, BASE, d, K.shade(color, 1.72), 0.1), 0, 0, 0);

  // 后沿：名字（左边让出一块给小人站）
  const nz0 = -hd + 0.04, nz1 = -0.68, nzc = (nz0 + nz1) / 2, nd = nz1 - nz0;
  const nx0 = -1.5, nx1 = 1.62, nxc = (nx0 + nx1) / 2, nw = nx1 - nx0;
  add(K.box(nw, 0.04, nd, PAPER, 0.06), nxc, BASE, nzc);
  add(K.silk(label, nw - 0.1, nd - 0.04, { sub, ink: K.INK }), nxc, BASE + 0.052, nzc);

  // 两排：后排注意力一对，前排 MLP 一对
  const RD = 0.82;
  const rows = [
    { zc: -0.19, bands: [2, 1, 1] },   // q 1024 | k 512 | v 512
    { zc: 0.73, bands: [1, 1] },       // gate 1536 | up 1536
  ];
  const bandCol = [color, K.shade(color, 1.3), K.shade(color, 1.55)];
  // x 方向的排布
  const CX0 = -2.3, SW = 0.42, SG = 0.1;             // 列切：两根竖条
  const RX0 = -1.0, RW = 1.85, HG = 0.08, HD = (RD - HG) / 2;   // 行切：两根横条
  const A1 = (CX0 + 2 * SW + SG + RX0) / 2;          // 竖条 → 横条的小箭头
  const CUPX = 1.5, CUPR = 0.32;
  const A2 = (RX0 + RW + CUPX - CUPR) / 2;           // 横条 → 杯子的小箭头
  const PX0 = CUPX + CUPR - 0.06, PX1 = hw - 0.03;   // 出口管

  const halves = [[], []];   // halves[0] = rank 0 那一半的所有块，halves[1] = rank 1 的
  const links = [], tops = [], pipes = [], sig = [];
  const arrow = () => {
    const g = new T.ConeGeometry(0.09, 0.2, 14);
    g.rotateZ(-Math.PI / 2);
    return K.solid(g, METAL, { edges: false });
  };
  for (const row of rows) {
    // 列切：两根竖条，各自按输出维分成几段
    const tot = row.bands.reduce((a, b) => a + b, 0), bg = 0.02;
    for (let r = 0; r < 2; r++) {
      let x = CX0 + r * (SW + SG);
      row.bands.forEach((b, i) => {
        const bw = (SW - bg * (row.bands.length - 1)) * b / tot;
        halves[r].push(add(swap(bw, TH, RD, bandCol[i], 0.03), x + bw / 2, BASE, row.zc));
        x += bw + bg;
      });
    }
    // 行切：两根横条，后一根是输入维的前一半
    for (let r = 0; r < 2; r++) {
      halves[r].push(add(swap(RW, TH, HD, color, 0.04), RX0 + RW / 2, BASE, row.zc - RD / 2 + HD / 2 + r * (HD + HG)));
    }
    const l = add(arrow(), A1, BASE + TH / 2, row.zc);
    l.userData.zc = row.zc;
    links.push(l);
    add(arrow(), A2, BASE + TH / 2, row.zc);
    // ∑ 合账杯：下层本卡的部分和，上层另一张卡的部分和
    add(K.cyl(CUPR, CUP, PAPER, { seg: 28 }), CUPX, BASE, row.zc);
    const g = new T.CylinderGeometry(CUPR, CUPR, CUP, 28);
    g.translate(0, CUP / 2, 0);
    const topM = K.solid(g, PAPER);
    const dl = new T.LineSegments(new T.EdgesGeometry(g, 40), new T.LineDashedMaterial({ color: DASH, dashSize: 0.06, gapSize: 0.045 }));
    dl.computeLineDistances();
    topM.userData.edge = topM.children[0];
    topM.userData.dash = dl;
    topM.add(dl);
    tops.push(add(topM, CUPX, BASE + CUP, row.zc));
    sig.push(add(K.silk('∑', 0.5, 0.5, { ink: K.INK }), CUPX, BASE + 2 * CUP + 0.012, row.zc));
    pipes.push(add(K.box(PX1 - PX0, 0.12, 0.24, METAL, 0.04), (PX0 + PX1) / 2, BASE, row.zc));
  }

  // 前沿：三个短标注，各对着自己那一列
  const hz0 = 1.2, hz1 = hd - 0.04, hzc = (hz0 + hz1) / 2, hdp = hz1 - hz0;
  const tag = (t, x0, x1) => add(K.silk(t, x1 - x0, hdp, { ink: K.INK }), (x0 + x1) / 2, BASE + 0.012, hzc);
  tag('列切', CX0 - 0.05, CX0 + 2 * SW + SG + 0.05);
  tag('行切', RX0, RX0 + RW);
  tag('all_reduce', CUPX - CUPR - 0.05, hw - 0.04);

  // 状态：r 从 0 走到 1 = 实心那一半从 rank 0 换到 rank 1；red 0..1 = all_reduce 的程度
  const cPaper = new T.Color(PAPER), cMetal = new T.Color(METAL), cR0 = new T.Color(threads.caller), cR1 = new T.Color(threads.r1);
  const tc = new T.Color(), tmp = new T.Color();
  const cur = { r: 0, red: 0 };
  let gen = 0;
  function draw() {
    for (const m of halves[0]) solidness(m, 1 - cur.r);
    for (const m of halves[1]) solidness(m, cur.r);
    for (const l of links) l.position.z = l.userData.zc - RD / 2 + HD / 2 + cur.r * (HD + HG);
    tc.copy(cR0).lerp(cR1, cur.r);
    tops.forEach((m, i) => {
      solidness(m, cur.red);
      K.paint(m, tmp.copy(cPaper).lerp(tc, cur.red));
      m.position.y = BASE + CUP + 0.1 * (1 - cur.red);
      K.paint(pipes[i], tmp.copy(cMetal).lerp(tc, cur.red));
      sig[i].position.y = m.position.y + CUP + 0.012;
    });
  }
  function set(state, animate) {
    const to = { r: state.rank === 1 ? 1 : 0, red: state.reduce ? 1 : 0 }, from = { ...cur }, g = ++gen;
    const step = (k) => {
      if (g !== gen) return;
      cur.r = from.r + (to.r - from.r) * k;
      cur.red = from.red + (to.red - from.red) * k;
      draw();
    };
    if (animate) K.tween(450, step); else step(1);
  }
  draw();

  const att = rows[0], mlp = rows[1];
  const legend = [
    { at: [CX0 + SW * 0.25, BASE + TH, att.zc],
      title: 'qkv 按列切',
      text: '输出维切两半，每卡 2048 行：q 1024、k 512、v 512，不通信。',
      ref: ['nanovllm/layers/linear.py', 117, 125] },
    { at: [RX0 + RW * 0.55, BASE + TH, att.zc - RD / 2 + HD / 2],
      title: '行切出部分和',
      text: 'o_proj 每卡只拿输入维的一半 (1024×1024)，乘出来的只是部分和。',
      ref: ['nanovllm/layers/linear.py', 139, 140] },
    { at: [CUPX, BASE + 2 * CUP, att.zc],
      title: '两卡相加',
      text: '两卡的部分和相加，两边都得到完整结果。每层 2 次 × 28 层。',
      ref: ['nanovllm/layers/linear.py', 152, 156] },
    { at: [CX0 + SW * 0.75, BASE + TH, mlp.zc + RD * 0.3],
      title: 'MLP 也成对',
      text: 'gate_up 按列切每卡 3072 行，接 down_proj 按行切再合账。',
      ref: ['nanovllm/models/qwen3.py', 100, 109] },
  ];
  return { group, top: BASE, stand: [(-hw + nx0) / 2, nzc], set, legend };
}
