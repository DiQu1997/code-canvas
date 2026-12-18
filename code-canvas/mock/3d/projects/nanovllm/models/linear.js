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
      title: '切输出维：qkv',
      text: '输出维切两半，每卡 2048 行：q 1024、k 512、v 512，不通信。',
      ref: ['nanovllm/layers/linear.py', 117, 125] },
    { at: [RX0 + RW * 0.55, BASE + TH, att.zc - RD / 2 + HD / 2],
      title: '切输入维得部分和',
      text: 'o_proj（注意力最后一个矩阵）切输入维：每卡只留 (1024, 1024)，乘出来只是部分和。',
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

// ───────────────── 进入内部：一层的四个大矩阵怎么切到两张卡上、哪里要通信 ─────────────────
//
// 画面（x 向右、z 向前）
//   x 方向四段 = 一层里的四个线性层，按前向顺序：① qkv_proj ② o_proj ③ gate_up_proj ④ down_proj
//   z 方向：后面一块台面 = rank 0（你的进程，GPU 0，橙色小人），前面一块 = rank 1（第二个进程，GPU 1，蓝色小人）；
//           两块台面之间的空地 = 两卡之间：装载时摆从磁盘读出的整份张量，前向时摆 all_reduce 的 ∑。
//   每段里、每张卡上从左到右：变量名牌 | 本卡的权重矩阵 | 行号尺 / 这一层的输出。
//   权重矩阵和 weight 的形状 (输出, 输入) 一致：输出维沿 z 往前排，输入维沿 x 排。
//   ① 段 1024 个输出维画 1.2 深，③ 段 1536 个画 1.2 深（两段比例尺不同）；② ④ 段本卡只有一格（本卡那一半输入维）。
//   切法一律说"切输出维 / 切输入维"（story.md 第 10 节）；ColumnParallel / RowParallel 只当类名，第 1 步说清是按 y = x·Wᵀ 起的名。
//
// 部件 → 源码（nanovllm/layers/linear.py，另注明的除外）
//   名牌 tp_rank / tp_size / tp_dim        LinearBase 记下的三个字段                                       :22-24
//   矩阵表头（名字 + 形状牌）              self.weight = (输出, 输入)，每卡只建一半                         :25；切输出维 :63，切输入维 :140
//   名牌 weight_loader                     挂在 weight 上的专用装载函数                                     :26
//   名牌 num_heads / num_kv_heads / head_size / output_sizes                                              :84, :108-111
//   q | k | v、gate | up 几格             合并矩阵里各段的位置                                             :89-90, :117-125
//   套环 + param_data 名牌                 param_data.narrow 出的那一片（往这里抄）                         :91, :126
//   两卡之间的整份张量 + loaded_weight     从 safetensors 读出的整份；chunk / narrow 后每卡各取一份          :92, :127, :149；loader.py:23, 28
//   shard_size / shard_offset / start_idx  装载函数的局部变量                                               :89-90, :117-125, :147-148
//   左边的 x / o，右边的 q k v / gate up / y   前向的输入输出（第 3 轮 decode：A#1、B#1、C#1 三行）         :72-73, :152-156；qwen3.py:77-87, 113-116
//   Attention 灰块                         注意力本身（各卡只算自己的头），细节在 Attention 零件             qwen3.py:86
//   两卡之间的 ∑                           dist.all_reduce：两卡的部分和相加，结果两边都有                   :154-155
//   函数牌 + 小人                          rank 0 主线程（橙）、rank 1 主线程（蓝）各跑一遍同样的代码。前向时小人留在
//                                          发起前向的 run_model 牌旁（model_runner.py:197-211），不跟着算子走、不站在会合点
//
// 颜色按 model-spec 第十一节：装好的权重是金色（已定、不再变）；空着的位置是半透明 + 虚线边；淡紫牌子是小人此刻在跑的函数。
// 数据：story.md 第 7.2 节的两卡切分、第 7.7 节第 3 轮的 3 个 token，一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, R1 = opts.threads.r1, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a';
  const PADC = '#f1f3f5', FNC = K.shade(color, 1.6);

  // ── 尺寸
  const W = 42, D = 14.4, FT = 0.12, PT = FT + 0.04, YA = PT + 0.3;
  const SX = { A: -19.9, B: -10.0, C: -0.1, D: 9.8 };           // 每段左边缘（每段宽 9.6）
  const MD = { A: 3.0, B: 1.5, C: 3.0, D: 1.5 };                // 每段本卡矩阵的深（z）
  const MW = 3.2, ZM = 2.05, FNZ = 6.35, PZ = 1.75;              // 矩阵宽；矩阵靠中间那条边；函数牌那一排；台面内沿
  const BANDS = { A: [[0, 0.5], [0.5, 0.75], [0.75, 1]], B: [[0, 1]], C: [[0, 0.5], [0.5, 1]], D: [[0, 1]] };
  const c1 = (s) => SX[s] + 1.7, mx = (s) => SX[s] + 5.3, c3 = (s) => SX[s] + 8.4;
  const gapR = (s) => mx(s) + MW / 2 + 0.17;                   // 矩阵右边的那条缝（箭头走这里，不压字）
  const zTop = (s, r) => (r ? ZM : -(ZM + MD[s]));               // 本卡矩阵第 0 行那条边
  const zMid = (s, r) => zTop(s, r) + MD[s] / 2;
  const bandZ = (s, r, b) => zTop(s, r) + (BANDS[s][b][0] + BANDS[s][b][1]) / 2 * MD[s];
  const bandD = (s, b) => (BANDS[s][b][1] - BANDS[s][b][0]) * MD[s];
  const varZ = (r, k) => (r ? 2.45 : -4.85) + 0.8 * k;
  const hdZ = (s, r) => (r ? 1 : -1) * (ZM + MD[s] + 0.42);

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线框：一圈短条，平躺，原点在框心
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
  // 一块印着字的平板，原点在底面中心；多行时各占一等份。o.opacity 半透明，o.dash 虚线边的颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => {
      const m = K.silk(t, w - 0.12, (d - 0.06) / n, { ink });
      if (o.opacity) m.renderOrder = 1;   // 半透明底板会按远近排序，字要排在它后面画，不然靠后的那行会被底板盖淡
      g.add(K.at(m, 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n));
    });
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.62) => plate(t, w, d, col, { h: 0.1 });
  const gold = (t, w, d) => plate(t, w, d, GOLD, { h: 0.12 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY, ink: INK });
  const ink = (t, w, d) => plate(t, w, d, INK, { h: 0.1 });
  // 平躺在地上的一行字（不带底板）
  const label = (t, w, d, col = NAME) => noShadow(K.silk(t, w, d, { ink: col }));
  // 套环：垫在一格下面、四边露出来的一块薄板。userData.tint = 要改色的那块
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  // 箭头：沿自己的 +x，摆到 a → b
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
  // 线程小人：rank 0 主线程橙，rank 1 主线程蓝
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }

  // ── 常驻：地板、两块台面、台面左端的卡名、中间空地的名字
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const [z0, z1] of [[-7.0, -PZ], [PZ, 7.0]]) put(group, noShadow(K.box(41.4, PT - FT, z1 - z0, PADC, 0.12)), -0.1, FT, (z0 + z1) / 2);
  [['rank 0 · 你的进程 · GPU 0', -4.4, CALL], ['rank 1 · 第二个进程 · GPU 1', 4.4, R1]].forEach(([t, z, c]) => {
    put(group, noShadow(K.box(0.8, 0.08, 4.9, NAME, 0.06)), -20.45, PT, z);
    put(group, K.box(0.8, 0.02, 0.2, c, 0.04, { edges: false }), -20.45, PT + 0.08, z + (z < 0 ? 2.4 : -2.4));
    put(group, K.silk(t, 0.74, 4.5, { rot: true, ink: '#ffffff' }), -20.45, PT + 0.092, z);
  });
  put(group, K.silk('两卡之间', 0.8, 3.0, { rot: true, ink: DGREY }), -20.45, FT + 0.012, 0);

  // ── 数据（story.md 7.2）
  const NAMES = { A: 'qkv_proj', B: 'o_proj', C: 'gate_up_proj', D: 'down_proj' };
  const SHAPE = { A: '(2048, 1024)', B: '(1024, 1024)', C: '(3072, 1024)', D: '(1024, 1536)' };
  const TITLES = { A: ['① qkv_proj', '切输出维 · 不通信'], B: ['② o_proj', '切输入维 · 算完 all_reduce'], C: ['③ gate_up_proj', '切输出维 · 不通信'], D: ['④ down_proj', '切输入维 · 算完 all_reduce'] };
  const EMPTY = { A: [['q', '空'], 'k（空）', 'v（空）'], B: [['本卡 (1024, 1024)', '空']], C: [['gate', '空'], ['up', '空']], D: [['本卡 (1024, 1536)', '空']] };
  const LOADED = {
    A: [[['q · 头 0–7', '原输出维 0–1023'], 'k · KV 头 0–3', 'v · KV 头 0–3'],
        [['q · 头 8–15', '原输出维 1024–2047'], 'k · KV 头 4–7', 'v · KV 头 4–7']],
    B: [[['o_proj 本卡', '原输入维 0–1023']], [['o_proj 本卡', '原输入维 1024–2047']]],
    C: [[['gate', '中间维 0–1535'], ['up', '中间维 0–1535']], [['gate', '中间维 1536–3071'], ['up', '中间维 1536–3071']]],
    D: [[['down_proj 本卡', '原输入维 0–1535']], [['down_proj 本卡', '原输入维 1536–3071']]],
  };
  const RULER = { A: ['[0, 1024)', '[1024, 1536)', '[1536, 2048)'], C: ['[0, 1536)', '[1536, 3072)'] };
  // 磁盘上的整份张量：s 段，col = 切输出维（沿第 0 维均分，两份前后摆），hd = 每一份画多深，dst = 抄进本卡第几格
  const DISK = {
    q: { s: 'A', t: 'q_proj (2048, 1024)', col: 1, hd: 1.5, dst: 0, L: [['输出维 0–1023', '第 0 份 → rank 0'], ['输出维 1024–2047', '第 1 份 → rank 1']] },
    k: { s: 'A', t: 'k_proj (1024, 1024)', col: 1, hd: 1.5, dst: 1, L: [['输出维 0–511', '第 0 份 → rank 0'], ['输出维 512–1023', '第 1 份 → rank 1']] },
    o: { s: 'B', t: 'o_proj (1024, 2048)', col: 0, dst: 0, L: [['输入维 0–1023', '第 0 份 → rank 0'], ['输入维 1024–2047', '第 1 份 → rank 1']] },
    up: { s: 'C', t: 'up_proj (3072, 1024)', col: 1, hd: 1.5, dst: 1, L: [['输出维 0–1535', '第 0 份 → rank 0'], ['输出维 1536–3071', '第 1 份 → rank 1']] },
    down: { s: 'D', t: 'down_proj (1024, 3072)', col: 0, dst: 0, L: [['输入维 0–1535', '第 0 份 → rank 0'], ['输入维 1536–3071', '第 1 份 → rank 1']] },
  };
  const OUTS = {
    A: [['q (3, 1024)', '8 个头'], 'k (3, 512)', 'v (3, 512)'],
    C: [['gate (3, 1536)', '本卡这一半'], ['up (3, 1536)', '同一半']],
  };
  const diskHalf = (k, i) => {   // 第 i 份的位置和大小
    const dk = DISK[k], s = dk.s;
    if (dk.col) return { x: mx(s), z: (i ? 1 : -1) * (dk.hd / 2 + 0.06), w: MW, d: dk.hd - 0.04 };
    return { x: mx(s) + i * (MW + 0.1), z: 0, w: MW, d: MD[s] - 0.06 };
  };

  // ── 状态 → 画面。所有会变的东西都是"条目"：按名字建一次，之后只改显隐和位置（和颜色）
  // 状态字段（都可省）：
  //   sec 'A'…'D'         这一步讲哪一段（变量名牌、镜头）  man 'A'…  小人和函数牌站在哪一段（缺省 = sec）  fn [两行]  函数牌
  //   overview             全貌：四段的段名、两块台面的名字、两卡之间的说明
  //   built 'AB…'          哪几段的矩阵已建（没建的画成虚线的"还没建"）   mats  哪几段画矩阵（缺省 = built + sec）
  //   shape 'AB…' / shapeHot   表头的形状牌 / 这一步算出来的（橙环）
  //   fill { A: 'fh.' … }  每格：. 空、f 装好（金）、h 这一步写的（橙）
  //   vars [[名, rank0 的值, rank1 的值, 橙], …]  vsec 写在哪一段（缺省 = sec）；名为 '' 时值占整行，值为 null 时名占整行
  //   pd { s, b, hot }     param_data：narrow 出的那一格套环 + 名牌     ruler 'A' | 'C'  右边的行号尺
  //   disk 'q' | 'k' …     两卡之间的整份张量，分两份、各指向一张卡
  //   xin [{ s, name, L: [rank0 的几行, rank1 的几行], hot }]  某段左边的输入张量
  //   outs { s, kind: 'col' | 'part' | 'full' | 'hypo', hot }   某段右边的输出      sum { s, hot }  两卡之间的 ∑
  //   calc { s, L, w }     两卡之间左边的墨色计算牌     match  头对头那一步：套环、Attention 灰块和箭头
  //   banner 'jump' | 'hypo'   横幅      count  57 次的计数牌
  function build(st, want) {
    const sec = st.sec || 'A', vs = st.vsec || sec, man = st.man || sec;
    const mats = st.mats ?? ((st.built || '') + sec);
    if (st.overview) {
      for (const s of 'ABCD') want('ttl' + s, () => plate(TITLES[s], 8.6, 1.9, NAME), [SX[s] + 4.6, FT, -0.62]);
      want('stripL', () => label('两卡之间：装权重时这里摆磁盘上读出的整份张量；前向时两张卡在这里会合，把各自的部分和相加（all_reduce）', 38.4, 1.2, NAME), [-0.3, FT + 0.012, 1.08]);
      want('padL0', () => label('后面这块台面：rank 0 · 你的进程 · GPU 0', 22, 1.5), [1.5, PT + 0.012, -4.4]);
      want('padL1', () => label('前面这块台面：rank 1 · 第二个进程 · GPU 1', 22, 1.5), [1.5, PT + 0.012, 4.4]);
    }
    // 四个矩阵
    for (const s of 'ABCD') {
      if (!mats.includes(s)) continue;
      const built = (st.built || '').includes(s), fill = (st.fill || {})[s] || '';
      for (const r of [0, 1]) {
        want(`hdn${s}${r}`, () => plate(NAMES[s], MW, 0.5, NAME), [mx(s), PT, hdZ(s, r)]);
        if ((st.shape || '').includes(s)) {
          if ((st.shapeHot || '').includes(s)) want(`hdr${s}${r}`, () => ring(2.5, 0.7), [c3(s), PT, hdZ(s, r)], CALL);
          want(`hds${s}${r}`, () => cell(SHAPE[s], 2.3, PAPER, 0.5), [c3(s), PT, hdZ(s, r)]);
        }
        if (!built) { want(`mg${s}${r}`, () => ghost([NAMES[s], '还没建'], MW, MD[s] - 0.05), [mx(s), PT, zMid(s, r)]); continue; }
        BANDS[s].forEach((_, b) => {
          const c = fill[b] || '.', z = bandZ(s, r, b), d = bandD(s, b) - 0.14;
          if (c === '.') want(`mb${s}${r}${b}.`, () => ghost(EMPTY[s][b], MW, d), [mx(s), PT, z]);
          else want(`mb${s}${r}${b}${c}`, () => plate(LOADED[s][r][b], MW, d, c === 'h' ? CALL : GOLD, { h: 0.1 }), [mx(s), PT, z]);
        });
      }
    }
    // 变量名牌
    (st.vars || []).forEach(([n, v0, v1, hot], k) => {
      for (const r of [0, 1]) {
        const v = r ? v1 : v0, z = varZ(r, k), x = SX[vs], hc = hot ? CALL : PAPER;
        if (v === null) want(`vn${vs}${r}${k}|${n}`, () => plate(n, 3.35, 0.62, NAME), [x + 1.7, PT, z]);
        else if (!n) want(`vf${vs}${r}${k}|${v}|${hc}`, () => cell(v, 3.35, hc), [x + 1.7, PT, z]);
        else {
          want(`vn${vs}${r}${k}|${n}`, () => plate(n, 2.25, 0.62, NAME), [x + 1.125, PT, z]);
          want(`vv${vs}${r}${k}|${v}|${hc}`, () => cell(v, 1.0, hc), [x + 2.85, PT, z]);
        }
      }
    });
    // 行号尺、param_data
    const pd = st.pd;
    if (st.ruler) for (const r of [0, 1]) RULER[st.ruler].forEach((t, b) => {
      if (pd && pd.s === st.ruler && pd.b === b) return;
      want(`ru${st.ruler}${r}${b}`, () => cell(t, 2.3, LGREY, Math.min(0.62, bandD(st.ruler, b) - 0.14)), [c3(st.ruler), PT, bandZ(st.ruler, r, b)]);
    });
    if (pd) for (const r of [0, 1]) {
      const d = bandD(pd.s, pd.b), z = bandZ(pd.s, r, pd.b);
      want(`pdr${r}|${pd.s}${pd.b}`, () => ring(MW + 0.2, d + 0.04), [mx(pd.s), PT, z], pd.hot ? CALL : GREY);
      want(`pdt${r}|${pd.s}${pd.b}`, () => plate('param_data', 2.3, Math.min(0.62, d - 0.14), NAME), [c3(pd.s), PT, z]);
    }
    // 两卡之间的整份张量。切输出维：两份前后摆，"怎么切"的墨牌放右边；切输入维：两份左右摆，墨牌放左边
    if (st.disk) {
      const dk = DISK[st.disk], s = dk.s;
      if (dk.col) {
        want('lw|' + s, () => plate('loaded_weight', 3.3, 0.6, NAME), [c1(s), PT, -0.42]);
        want('lwt|' + st.disk, () => cell(dk.t, 3.3, PAPER, 0.6), [c1(s), PT, 0.32]);
        want('lwop|c' + s, () => ink(['chunk(2, 0)', '[tp_rank]'], 2.3, 1.5), [c3(s), PT, 0]);
      } else {
        want('lw|' + s, () => plate('loaded_weight', 3.3, 0.6, NAME), [c1(s), PT, -1.2]);
        want('lwt|' + st.disk, () => cell(dk.t, 3.3, PAPER, 0.6), [c1(s), PT, -0.5]);
        want('lwop|r' + s, () => ink(['narrow(1,', `start_idx, ${s === 'B' ? 1024 : 1536})`], 3.3, 1.2), [c1(s), PT, 0.75]);
      }
      for (const i of [0, 1]) {
        const h = diskHalf(st.disk, i), sg = i ? 1 : -1;
        want(`dh${i}|${st.disk}`, () => plate(dk.L[i], h.w, h.d, PAPER, { h: 0.1 }), [h.x, PT, h.z]);
        // 箭头走矩阵旁边的缝，箭头头停在那一格旁边，不压格子里的字
        if (dk.col) arr(want, `da${i}|${st.disk}`, [gapR(s), YA, sg * (dk.hd - 0.1)], [gapR(s), YA, bandZ(s, i, dk.dst)], CALL);
        // 切输入维：两份左右摆。从这一份靠里的那条边，指到本卡矩阵靠中间那条边的外侧（压低，不压格子里的字）
        else arr(want, `da${i}|${st.disk}`, [h.x - 1.1, PT + 0.22, sg * (h.d / 2 + 0.04)], [mx(s) + (i ? 1.1 : -1.1), PT + 0.22, sg * (ZM + 0.02)], CALL);
      }
    }
    // 输入张量
    (st.xin || []).forEach(({ s, name, L, hot, dd }) => {
      for (const r of [0, 1]) {
        const z = zMid(s, r), d = dd || Math.min(1.3, MD[s] - 0.06), l = L[r] || L[0];
        want(`xn${s}${r}|${name}`, () => plate(name, 0.7, 0.62, NAME), [SX[s] + 0.37, PT, z]);
        want(`xv${s}${r}|${l.join('|')}|${hot ? 1 : 0}`, () => plate(l, 2.6, d, hot ? CALL : PAPER, { h: 0.1 }), [SX[s] + 2.1, PT, z]);
      }
    });
    // 输出
    if (st.outs) {
      const { s, kind, hot } = st.outs;
      for (const r of [0, 1]) {
        if (kind === 'col') OUTS[s].forEach((t, b) => want(`o${s}${r}${b}|${hot ? 1 : 0}`, () => plate(t, 2.3, bandD(s, b) - 0.14, hot ? CALL : PAPER, { h: 0.1 }), [c3(s), PT, bandZ(s, r, b)]));
        else if (kind === 'part') want(`o${s}${r}|p${hot ? 1 : 0}`, () => plate(['y (3, 1024)', '部分和'], 2.3, 1.12, hot ? CALL : PAPER, { h: 0.1 }), [c3(s), PT, zMid(s, r)]);
        else if (kind === 'hypo') want(`o${s}${r}|h`, () => ghost(['假设的 y', r ? 'rank 1：没加 b' : 'rank 0：加了 b'], 2.3, 1.12), [c3(s), PT, zMid(s, r)]);
        else want(`o${s}${r}|f`, () => gold(['y (3, 1024) 完整', '两卡相同'], 2.3, 1.12), [c3(s), PT, zMid(s, r)]);
      }
    }
    if (st.sum) {
      const { s, hot, L } = st.sum, hypo = st.banner === 'hypo';
      const lines = L || ['all_reduce', '两卡的 y 相加'];
      want(`sum${s}|${lines.join('|')}|${hypo ? 1 : 0}`, () => (hypo ? ghost(lines, 3.0, 2.0) : ink(lines, 3.0, 2.0)), [c3(s), PT, 0]);
      for (const r of [0, 1]) arr(want, `sa${s}${r}|${hot ? 1 : 0}`, [c3(s), YA, (r ? 1 : -1) * (ZM - 0.05)], [c3(s), YA, (r ? 1 : -1) * 1.02], hot ? CALL : DGREY);
    }
    if (st.calc) {
      const { s, L, w = 6.3 } = st.calc;
      want(`calc${s}|${L.join('|')}`, () => ink(L, w, 1.9), [SX[s] + w / 2 + 0.05, PT, 0]);
    }
    // 头对头：qkv 的 q 那一格和 o_proj 本卡，套橙环；qkv 的输出 → Attention（各卡自己算）→ o
    if (st.match) for (const r of [0, 1]) {
      const sg = r ? 1 : -1, az = sg * 4.9, ax = SX.B + 2.0;
      want('mq' + r, () => ring(MW + 0.2, bandD('A', 0) + 0.04), [mx('A'), PT, bandZ('A', r, 0)], CALL);
      want('mo' + r, () => ring(MW + 0.2, MD.B + 0.04), [mx('B'), PT, zMid('B', r)], CALL);
      want('attn' + r, () => plate(['Attention（见零件）', '只算本卡的头'], 3.4, 1.1, GREY, { h: 0.1 }), [ax, PT, az]);
      arr(want, 'ma' + r, [c3('A') + 1.2, YA, zMid('A', r)], [ax - 1.75, YA, az], CALL);
      arr(want, 'mb' + r, [ax, YA, az - sg * 0.58], [ax, YA, zMid('B', r) + sg * 0.68], CALL);
    }
    // 函数牌 + 小人
    if (st.fn) for (const r of [0, 1]) want(`fn${r}|${man}|${st.fn.join('|')}`, () => plate(st.fn, 3.5, 1.1, FNC), [SX[man] + 3.45, PT, (r ? 1 : -1) * FNZ]);
    want('man0', () => person(CALL), [SX[man] + 0.9, PT, -FNZ]);
    want('man1', () => person(R1), [SX[man] + 0.9, PT, FNZ]);
    // 横幅、假设、计数
    if (st.banner === 'jump') want('jumpB', () => banner(['跳时间：开机完成 → 第 3 轮', 'decode：A#1、B#1、C#1 各一行'], 6.3, 2.2), [SX.A + 3.2, PT, 0]);
    if (st.banner === 'hypo') {
      want('hypoB', () => banner(['假设：o_proj 带偏置 b', '本例没有：Qwen3 写死 bias=False'], 6.3, 2.2, true), [SX.B + 3.2, PT, 0]);
      for (const r of [0, 1]) want('bias' + r, () => ghost(['假设的偏置 b (1024)', r ? '传 None：不加' : '传给 F.linear：加'], 3.35, 1.4), [c1('B'), PT, varZ(r, 1.6)]);
    }
    if (st.count) want('count', () => ink(['一次前向 57 次 all_reduce', '每层 2 次 × 28 层 + 词嵌入 1 次'], 6.3, 1.9), [SX.D + 3.2, PT, 0]);
  }
  function banner(lines, w, d, dash) {
    const g = new THREE.Group();
    g.add(K.box(w, 0.06, d, INK, 0.08));
    g.add(K.at(plate(lines, w - 0.16, d - 0.16, PAPER, { h: 0.06, dash: dash ? INK : undefined }), 0, 0.06, 0));
    return noShadow(g);
  }
  function arr(want, key, a, b, col = INK) {
    want(key + '|' + col + '|' + b.map((v) => v.toFixed(2)).join(','), () => {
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
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });   // 刚出现的直接出现在目的地
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点、镜头
  const top = (x, z, dy = 0.16) => [x, PT + dy, z];
  const bandAt = (s, r, b) => top(mx(s), bandZ(s, r, b));
  const matAt = (s, r) => top(mx(s), zMid(s, r));
  const varAt = (s, r, k) => top(SX[s] + 2.85, varZ(r, k));
  const nameAt = (s, r, k) => top(SX[s] + 1.125, varZ(r, k));
  const halfAt = (k, i) => { const h = diskHalf(k, i); return top(h.x, h.z, 0.12); };
  const outAt = (s, r, b = 0) => top(c3(s), b == null ? zMid(s, r) : (BANDS[s][b] ? bandZ(s, r, b) : zMid(s, r)));
  const xAt = (s, r) => top(SX[s] + 2.1, zMid(s, r));
  const lane = (s, dx = 1.7) => top(SX[s] + dx, 0, 0.12);
  const manAt = (s, r) => [SX[s] + 0.9, PT + 0.9, (r ? 1 : -1) * FNZ];
  const fnAt = (s, r) => top(SX[s] + 3.45, (r ? 1 : -1) * FNZ, 0.1);
  const secView = (s, x0 = -0.2, x1 = 9.8, z = 6.0) => [SX[s] + x0, -z, SX[s] + x1, z];

  // ── 每一步的底子
  const ALL = 'ABCD', FULL = { A: 'fff', B: 'f', C: 'ff', D: 'f' };
  const BOOT = (f) => ['开机 · 建模型', f];
  const LOAD = (f) => ['开机 · 装权重', 'weight_loader · ' + f];
  const RUN = ['第 3 轮 · run_model', '回放录好的 CUDA graph'];
  const FWD = { man: 'A', fn: RUN, built: ALL, shape: ALL, fill: FULL };   // 前向：小人留在 run_model 牌旁，不跟着算子走
  const X3 = { s: 'A', name: 'x', L: [['x (3, 1024)', 'A#1 · B#1 · C#1']] };
  const O8 = { s: 'B', name: 'o', L: [['o (3, 1024)', '头 0–7 的输出'], ['o (3, 1024)', '头 8–15 的输出']] };
  const MID = { s: 'D', name: 'x', L: [['SiLU(gate) × up', '(3, 1536)', '中间维 0–1535'], ['SiLU(gate) × up', '(3, 1536)', '中间维 1536–3071']], dd: 2.0 };

  const steps = [
    { title: '一层四个矩阵 · 两张卡',
      text: 'Qwen3-0.6B 每一层（共 28 层【外部】）有四个线性层，也就是四次"输入乘一个大权重矩阵"：注意力的 qkv_proj、o_proj，MLP 的 gate_up_proj、down_proj（MLP 那一对建在 qwen3.py:100-109）。两卡时每个矩阵每张卡只放一半，切法只有两种：①③ 切输出维，各算各的；②④ 切输入维，算完要和另一张卡加一次。源码里这两种类叫 ColumnParallelLinear（列并行）和 RowParallelLinear（行并行），"列 / 行"是按 y = x·Wᵀ 的写法起的名：切 Wᵀ 的列 = 切 weight 的第 0 维（输出维），切 Wᵀ 的行 = 切 weight 的第 1 维（输入维）。本场景只说"切输出维 / 切输入维"。两个进程各跑一遍同一段建模型的代码，每个进程用一张 GPU：rank 几就用第几张（model_runner.py:27）。',
      code: ['nanovllm/models/qwen3.py', 42, 53],
      state: { overview: 1, mats: '', fn: BOOT('Qwen3 的一层') },
      notes: [
        { at: [SX.A + 4.6, PT + 0.12, -0.62], title: '切输出维（ColumnParallel）', text: 'weight 的形状是 (输出, 输入)，切第 0 维。每张卡算出输出的一半，用不着对方的结果。' },
        { at: [SX.B + 4.6, PT + 0.12, -0.62], title: '切输入维（RowParallel）', text: '切 weight 的第 1 维。每张卡只能算出部分和，要和另一张卡相加（all_reduce）。' },
        { at: [SX.C + 2.0, FT + 0.05, 1.08], title: '两卡之间', text: '中间这条空地不属于哪张卡：装权重时摆从磁盘读出的整份张量，前向时两张卡在这里会合。' },
      ] },
    { title: '每卡几个头',
      text: 'qkv_proj 是 QKVParallelLinear。它先算每张卡分到多少：注意力头 16 ÷ 2 = 8 个，KV 头 8 ÷ 2 = 4 个（divide 会断言能整除），每个头 128 维。整个 qkv 合起来的输出是 (16 + 2 × 8) × 128 = 4096 维：q 2048、k 1024、v 1024。两张卡算出来的数一样。左边一列是这一步用到的变量：深灰名牌是变量名，白格是它的值，后面一排是 rank 0 的、前面一排是 rank 1 的。',
      code: ['nanovllm/layers/linear.py', 106, 111],
      view: secView('A', -0.2, 7.0),
      state: { fn: BOOT('qkv_proj'), vars: [['tp_size', '2', '2'], ['num_heads', '8', '8', 1], ['num_kv_heads', '4', '4', 1], ['head_size', '128', '128']],
        calc: { s: 'A', L: ['16 ÷ 2 = 8 个头，8 ÷ 2 = 4 个 KV 头', '输出 (16 + 2 × 8) × 128 = 4096'] } },
      notes: [
        { at: varAt('A', 0, 1), title: 'num_heads = 8', text: '本卡负责的注意力头数。' },
        { at: varAt('A', 0, 2), title: 'num_kv_heads = 4', text: '本卡负责的 KV 头数（Qwen3-0.6B 是 16 个查询头配 8 个 KV 头【外部：模型配置】）。' },
        { at: lane('A', 3.2), title: '4096 = q + k + v', text: 'q 16 × 128 = 2048，k、v 各 8 × 128 = 1024。三个矩阵并成一个。' },
      ] },
    { title: '切输出维：每卡 2048 维',
      text: 'QKVParallelLinear 是 ColumnParallelLinear 的子类，也就是切输出维：4096 除以卡数 2，每张卡 2048 个输出维，weight 每卡 (2048, 1024)。tp_dim = 0 记下"切的是 weight 的第 0 维"，以后装载时就沿这一维取。输入维 1024 不切，每张卡都要完整的 x。',
      code: ['nanovllm/layers/linear.py', 62, 63],
      view: secView('A'),
      state: { fn: BOOT('qkv_proj'), shape: 'A', shapeHot: 'A', vars: [['tp_size', '2', '2'], ['tp_dim', '0', '0', 1]],
        calc: { s: 'A', L: ['输出 4096：divide(4096, 2) = 2048', '每卡 (2048, 1024) · tp_dim = 0'] } },
      notes: [
        { at: top(c3('A'), hdZ('A', 0)), title: '本卡 (2048, 1024)', text: '(输出, 输入)。输入维 1024 不切。' },
        { at: varAt('A', 1, 1), title: 'tp_dim = 0', text: 'weight 的第 0 维，就是输出维。' },
      ] },
    { title: '记下第几卡，建空权重',
      text: '再往上到 LinearBase：记下 tp_rank（这是第几张卡：你的进程是 0，第二个进程是 1）和 tp_size（共几张卡），然后建 weight——一个 (2048, 1024) 的空张量，每张卡只建自己那一半大小。最后把这个类自己的装载函数挂到 weight 上，装权重时 loader 按名字找到参数、调它（loader.py:21-23）。linear.py 里还有一个不切的 ReplicatedLinear（:37-51），Qwen3 没用到。',
      code: ['nanovllm/layers/linear.py', 22, 26],
      view: secView('A'),
      state: { fn: BOOT('qkv_proj'), built: 'A', shape: 'A', vars: [['tp_rank', '0', '1', 1], ['tp_size', '2', '2'], ['weight_loader', null, null], ['', 'QKV 版的装载函数', 'QKV 版的装载函数', 1]] },
      notes: [
        { at: varAt('A', 1, 0), title: 'tp_rank = 1', text: '两个进程跑同一段代码，只有这个数不一样；后面"取哪一半"全靠它。' },
        { at: bandAt('A', 0, 0), title: '空的', text: 'q、k、v 三段的位置已经定了，装载时一段段填。' },
        { at: top(c1('A'), varZ(1, 3)), title: 'weight_loader', text: 'QKV 版的装载函数，知道 q、k、v 各放哪一段。' },
      ] },
    { title: 'o_proj 切输入维',
      text: 'o_proj 把注意力的输出（16 个头 × 128 = 2048 维）变回 1024 维，是 RowParallelLinear，也就是切输入维：2048 ÷ 2 = 1024，每卡 weight (1024, 1024)；tp_dim = 1，装载时沿 weight 的第 1 维取。输出维不切，每张卡都输出完整的 1024 维——但只用了一半的输入。Qwen3 给它写死了 bias=False（qwen3.py:52）。',
      code: ['nanovllm/layers/linear.py', 139, 140],
      view: secView('B'),
      state: { sec: 'B', fn: BOOT('o_proj'), built: 'AB', shape: 'AB', shapeHot: 'B', vars: [['tp_size', '2', '2'], ['tp_dim', '1', '1', 1]],
        calc: { s: 'B', L: ['输入 16 × 128 = 2048', 'divide(2048, 2) = 1024 · tp_dim = 1'] } },
      notes: [
        { at: top(c3('B'), hdZ('B', 1)), title: '本卡 (1024, 1024)', text: '输出 1024 维完整，输入只有 2048 维里的一半。' },
        { at: varAt('B', 0, 1), title: 'tp_dim = 1', text: 'weight 的第 1 维，就是输入维。' },
      ] },
    { title: 'gate_up：两块并一块',
      text: 'MLP 先把 1024 维变成两份 3072 维：gate 和 up。nano-vllm 把两个矩阵并成一个 MergedColumnParallelLinear（也是切输出维），output_sizes = [3072, 3072]，合起来 6144 维，每卡 3072 维：前 1536 维放 gate 的一半，后 1536 维放 up 的一半。并成一个以后，前向时一次矩阵乘同时算出两样（qwen3.py:114）。',
      code: ['nanovllm/layers/linear.py', 84, 85],
      view: secView('C'),
      state: { sec: 'C', fn: BOOT('gate_up_proj'), built: 'ABC', shape: 'ABC', shapeHot: 'C',
        vars: [['output_sizes', null, null], ['', '[3072, 3072]', '[3072, 3072]', 1], ['tp_dim', '0', '0']],
        calc: { s: 'C', L: ['合计 6144：divide(6144, 2) = 3072', '每卡 gate 1536 维 + up 1536 维'] } },
      notes: [
        { at: top(c1('C'), varZ(0, 1)), title: 'output_sizes', text: '并进来的两个矩阵各自的输出维，装载时靠它算每一片放在哪。' },
        { at: bandAt('C', 1, 1), title: '两格', text: '前一半放 gate、后一半放 up：都是"本卡那一半"。' },
      ] },
    { title: 'down_proj 照 o_proj',
      text: 'down_proj 把 3072 维变回 1024 维，和 o_proj 一样是 RowParallelLinear（切输入维）：3072 ÷ 2 = 1536，每卡 weight (1024, 1536)，tp_dim = 1；也写死了 bias=False（qwen3.py:108）。到这里一层的四个矩阵都建好了，全是空的。28 层都这样建完，开机才去装权重（model_runner.py:31-32）。',
      code: ['nanovllm/models/qwen3.py', 105, 109],
      view: secView('D'),
      state: { sec: 'D', fn: BOOT('down_proj'), built: ALL, shape: ALL, shapeHot: 'D', vars: [['tp_size', '2', '2'], ['tp_dim', '1', '1', 1]],
        calc: { s: 'D', L: ['输入 3072：divide(3072, 2) = 1536', '每卡 (1024, 1536) · tp_dim = 1'] } },
      notes: [
        { at: top(c3('D'), hdZ('D', 0)), title: '本卡 (1024, 1536)', text: '输入 3072 维里的一半。' },
      ] },
    { title: '装 q：先找位置',
      text: '模型建完，loader 逐个读 safetensors 里的张量（怎么按名字找到参数见权重加载零件；这里只看两卡各取哪一半）。读到 q_proj.weight，按拆装表改名成 qkv_proj、分片 "q"，交给 QKV 版的 weight_loader（loader.py:17-23）。它先算 q 放在本卡矩阵的哪一段：shard_size = num_heads × head_size = 8 × 128 = 1024，shard_offset = 0；第 126 行用这两个数沿第 0 维 narrow 出 param_data，就是本卡第 [0, 1024) 维（编号从 0 数）。两张卡算出的位置一样。',
      code: ['nanovllm/layers/linear.py', 114, 119],
      view: secView('A'),
      state: { fn: LOAD('q'), built: ALL, shape: ALL, ruler: 'A', pd: { s: 'A', b: 0, hot: 1 },
        vars: [['shard_size', '1024', '1024', 1], ['shard_offset', '0', '0', 1], ['num_heads', '8', '8'], ['head_size', '128', '128']] },
      notes: [
        { at: bandAt('A', 0, 0), title: 'param_data', text: 'narrow(0, 0, 1024)：本卡的第 [0, 1024) 维，q 要抄到这里。' },
        { at: outAt('A', 1, 1), title: '本卡的维号', text: 'k 将放在 [1024, 1536)，v 放在 [1536, 2048)。' },
        { at: varAt('A', 0, 0), title: 'shard_size = 1024', text: '8 个头 × 128。' },
      ] },
    { title: '装 q：各取一半',
      text: '磁盘上的整份 q_proj 是 (2048, 1024)，16 个头的 q 都在里面。chunk(2, 0) 沿第 0 维（输出维）均分成两份，各取第 tp_rank 份：rank 0 拿第 0 份（输出维 0–1023，即头 0–7），rank 1 拿第 1 份（1024–2047，头 8–15），抄进刚才 narrow 出的 [0, 1024)。每个进程都把整份张量读进内存，再留下一半（loader.py:15、23）。',
      code: ['nanovllm/layers/linear.py', 126, 128],
      view: secView('A'),
      state: { fn: LOAD('q'), built: ALL, shape: ALL, ruler: 'A', pd: { s: 'A', b: 0 }, disk: 'q', fill: { A: 'h..' },
        vars: [['tp_rank', '0', '1', 1], ['tp_size', '2', '2']] },
      notes: [
        { at: halfAt('q', 0), title: '第 0 份 → rank 0', text: '前一半：输出维 0–1023，头 0–7。' },
        { at: bandAt('A', 1, 0), title: 'rank 1 的 q', text: '后一半（头 8–15），放在本卡同样的 [0, 1024)。' },
      ] },
    { title: '装 k、v：照此类推',
      text: 'k_proj、v_proj 照此类推：shard_size = num_kv_heads × 128 = 4 × 128 = 512；k 的 shard_offset 跟在 q 后面 = 1024，放进本卡 [1024, 1536)；v 的 = 1024 + 512 = 1536，放进 [1536, 2048)。两份整的都是 (1024, 1024)，chunk 两份：rank 0 拿输出维 0–511（KV 头 0–3），rank 1 拿 512–1023（KV 头 4–7）。画面只摆了 k_proj 的整份。每卡的 2048 维不是"q、k、v 叠起来 4096 维的前一半"——那样 rank 0 拿到全部的 q、rank 1 拿到全部的 k 和 v，头就对不上；所以一片一片装、每片各取一半。',
      code: ['nanovllm/layers/linear.py', 120, 128],
      view: secView('A'),
      state: { fn: LOAD('k、v'), built: ALL, shape: ALL, ruler: 'A', disk: 'k', fill: { A: 'fhh' },
        vars: [['shard_size', '512', '512', 1], ['shard_offset', 'k 1024', 'k 1024', 1], ['shard_offset', 'v 1536', 'v 1536', 1], ['tp_rank', '0', '1']] },
      notes: [
        { at: bandAt('A', 0, 1), title: '头配得上', text: '16 个 q 头配 8 个 KV 头，每 2 个 q 头共用 1 个【外部：分组查询注意力，由 flash-attn 处理】。rank 0 的头 0–7 用的正是 KV 头 0–3。' },
        { at: halfAt('k', 1), title: '第 1 份 → rank 1', text: '输出维 512–1023：KV 头 4–7。' },
        { at: bandAt('A', 1, 2), title: '装满了', text: '本卡 q 1024 + k 512 + v 512 = 2048 维。' },
      ] },
    { title: '装 o_proj：各取一半输入维',
      text: 'o_proj.weight 不在拆装表里，按原名找到参数，交给 RowParallelLinear 的 weight_loader（loader.py:25-28）。整份 o_proj 是 (1024, 2048)。shard_size = 本卡第 1 维的大小 1024，start_idx = tp_rank × 1024：rank 0 从输入维 0 起，rank 1 从 1024 起；narrow 沿第 1 维（输入维）切下 1024 维，整块抄进本卡。',
      code: ['nanovllm/layers/linear.py', 142, 150],
      view: secView('B', -0.2, 10.4),
      state: { sec: 'B', fn: LOAD('o_proj'), built: ALL, shape: ALL, disk: 'o', fill: { A: 'fff', B: 'h' },
        vars: [['tp_rank', '0', '1'], ['shard_size', '1024', '1024'], ['start_idx', '0', '1024', 1]] },
      notes: [
        { at: varAt('B', 1, 2), title: 'start_idx = 1024', text: 'tp_rank × shard_size：rank 1 从输入维 1024 起。' },
        { at: halfAt('o', 1), title: '第 1 份 → rank 1', text: '后一半的输入维：1024–2047。' },
        { at: top(c1('B'), 0.75), title: '偏置不切', text: '第 144-146 行：一维的参数（偏置）每卡抄整份。Qwen3 这里没有偏置。' },
      ] },
    { title: '装 gate、up：同一半',
      text: 'gate_proj、up_proj 按拆装表改名成 gate_up_proj，分片号 0、1（qwen3.py:191-192）。shard_size = 3072 // 2 = 1536；gate 的 shard_offset = sum(output_sizes[:0]) // 2 = 0，up 的 = 3072 // 2 = 1536。两份整的都是 (3072, 1024)，chunk 两份：rank 0 拿中间维 0–1535，rank 1 拿 1536–3071（画面只摆了 up_proj 的整份）。前向时 SiluAndMul 把每卡的 3072 维对半拆成 gate 和 up 再逐个相乘（activation.py:10-11），所以每卡要的是"gate 的一半 + up 的同一半"，不是 6144 维叠起来的前一半。',
      code: ['nanovllm/layers/linear.py', 87, 93],
      view: secView('C'),
      state: { sec: 'C', fn: LOAD('gate、up'), built: ALL, shape: ALL, ruler: 'C', disk: 'up', fill: { A: 'fff', B: 'f', C: 'hh' },
        vars: [['shard_size', '1536', '1536', 1], ['shard_offset', 'gate 0', 'gate 0', 1], ['shard_offset', 'up 1536', 'up 1536', 1], ['tp_rank', '0', '1']] },
      notes: [
        { at: bandAt('C', 0, 1), title: '同一半', text: 'rank 0 的 gate、up 都是中间维 0–1535。' },
        { at: halfAt('up', 1), title: '第 1 份 → rank 1', text: 'up_proj 的中间维 1536–3071。' },
      ] },
    { title: '装 down：照 o_proj',
      text: 'down_proj 照 o_proj：整份 (1024, 3072)，沿第 1 维（输入维）取，start_idx = tp_rank × 1536：rank 0 取中间维 0–1535，rank 1 取 1536–3071——正好和本卡 gate、up 那一半对上。一层的四个矩阵都装满了；28 层都装完，开机继续往下走（预热、分 KV 块、录 CUDA graph，见显存零件）。',
      code: ['nanovllm/layers/linear.py', 147, 150],
      view: secView('D', -0.2, 10.4),
      state: { sec: 'D', fn: LOAD('down'), built: ALL, shape: ALL, disk: 'down', fill: { A: 'fff', B: 'f', C: 'ff', D: 'h' },
        vars: [['tp_rank', '0', '1'], ['shard_size', '1536', '1536'], ['start_idx', '0', '1536', 1]] },
      notes: [
        { at: matAt('D', 0), title: 'rank 0 的 down', text: '中间维 0–1535，和本卡 gate、up 那一半是同一段。' },
        { at: varAt('D', 1, 2), title: 'start_idx = 1536', text: 'rank 1 从中间维 1536 起。' },
      ] },
    { title: '跳到第 3 轮：回放 graph',
      text: '跳时间：开机完成，引擎主循环跑到第 3 轮（第 3 次调 step()）——一次 decode，A、B、C 各算 1 个新 token（A#1、B#1、C#1）。两个主线程各在 run_model 里把整个前向交给 GPU：这一轮回放开机时录好的 CUDA graph（录好的一整串 GPU 活，一次交出去；条件是没开 enforce_eager 且批不超过 512，第 197 行）。graph 按批大小 4 录，多出的第 4 行是补位、结果丢掉，画面只画 3 行。从这一步起小人留在这块牌子旁：下面橙色的是 GPU 此刻在算的东西，小人不跟着走。',
      code: ['nanovllm/engine/model_runner.py', 197, 211],
      view: secView('A'),
      state: { ...FWD, banner: 'jump' },
      notes: [
        { at: fnAt('A', 0), title: 'run_model', text: '第 211 行 graph.replay()：整个前向一次交给 GPU。' },
        { at: lane('A', 3.2), title: '跳时间', text: '开机那一段到此结束，矩阵都装好了（金色）。' },
      ] },
    { title: 'x 进来',
      text: '每一层先做归一化，再进注意力（qwen3.py:156）。进到 qkv_proj 的 x 是 (3, 1024)：3 个 token、每个 1024 维。两张卡手里的 x 完整而且相同：上一层末尾的 all_reduce（第 0 层则是词嵌入的 all_reduce）已经把它合好了，归一化在两卡上算的也一样。',
      code: ['nanovllm/models/qwen3.py', 152, 156],
      view: secView('A'),
      state: { ...FWD, xin: [{ ...X3, hot: 1 }] },
      notes: [
        { at: xAt('A', 0), title: 'x (3, 1024)', text: '每行一个 token：A#1、B#1、C#1。' },
        { at: xAt('A', 1), title: '两卡一样', text: '输入维不切：两张卡都拿着完整的 x。' },
      ] },
    { title: 'qkv：各算各的，不通信',
      text: 'F.linear(x, weight)：x (3, 1024) 乘本卡 weight 的转置，得到 (3, 2048)。本卡 weight 的第 [0, 1024) 维出 q、[1024, 1536) 出 k、[1536, 2048) 出 v，所以结果一刀切开就是 q (3, 1024)、k (3, 512)、v (3, 512)（qwen3.py:78），也就是 8 个 q 头、4 个 KV 头。两张卡算的是不同的头，用不着对方的结果：不通信。',
      code: ['nanovllm/layers/linear.py', 72, 73],
      view: secView('A'),
      state: { ...FWD, xin: [X3], outs: { s: 'A', kind: 'col', hot: 1 },
        calc: { s: 'A', L: ['每卡：x (3, 1024) · Wᵀ', '→ (3, 2048)，不通信'] } },
      notes: [
        { at: outAt('A', 0, 0), title: '一个输出维 → 一列输出', text: 'weight 的哪几个输出维，就出结果的哪几列：q 在前 1024 列。' },
        { at: outAt('A', 1, 1), title: 'k (3, 512)', text: '4 个 KV 头 × 128。' },
      ] },
    { title: '头对头：天然对上',
      text: 'q、k、v 先进注意力（细节见 Attention 零件）：每张卡只拿自己那 8 个 q 头、4 个 KV 头算，用不着另一张卡的头。rank 0 得到头 0–7 的输出，展平成 o (3, 1024)；rank 1 是头 8–15。o_proj 切输入维时，rank 0 装的正好是输入维 0–1023——乘的就是头 0–7 那 1024 维；rank 1 是 1024–2047，对头 8–15。前一个切输出维、后一个切输入维，切在同一处：前者的输出天然就是后者要的那一半输入，中间不用交换。',
      code: ['nanovllm/models/qwen3.py', 86, 87],
      view: [SX.A + 3.4, -5.7, SX.B + 7.4, 5.7],
      state: { ...FWD, sec: 'B', outs: { s: 'A', kind: 'col' }, xin: [{ ...O8, hot: 1 }], match: 1 },
      notes: [
        { at: top(SX.B + 2.0, -4.9), title: 'Attention', text: '注意力按头各算各的，两张卡之间不交换。' },
        { at: matAt('B', 0), title: '输入维 0–1023', text: 'o_proj 切输入维，rank 0 只要头 0–7 那 1024 维。' },
        { at: xAt('B', 1), title: 'rank 1：头 8–15', text: '同样对上：o 的 1024 维正是本卡 o_proj 那一半输入维。' },
      ] },
    { title: 'o_proj：每卡只得部分和',
      text: 'y = F.linear(o, weight)：每张卡用自己 8 个头的 o 乘本卡 (1024, 1024)，得到 (3, 1024)。形状已经是完整的 1024 维，但每个数只加了一半的项：完整的 o_proj 每个输出要把 2048 个输入项加起来，rank 0 加了前 1024 项，rank 1 加了后 1024 项。这叫部分和，两张卡的 y 不一样。',
      code: ['nanovllm/layers/linear.py', 153, 153],
      view: secView('B'),
      state: { ...FWD, sec: 'B', xin: [O8], outs: { s: 'B', kind: 'part', hot: 1 },
        calc: { s: 'B', L: ['每卡：o (3, 1024) · Wᵀ', '→ y (3, 1024)，只是部分和'] } },
      notes: [
        { at: outAt('B', 0, null), title: 'rank 0 的 y', text: '前 1024 项的和。' },
        { at: outAt('B', 1, null), title: 'rank 1 的 y', text: '后 1024 项的和。两个加起来才是完整的。' },
      ] },
    { title: 'all_reduce：两卡相加',
      text: 'tp_size = 2 > 1，于是 dist.all_reduce(y)：两张卡的 y 逐个相加，结果原地写回两边的 y，两张卡都得到同一个完整的 (3, 1024)。这是注意力这一对矩阵唯一的一次通信。会合的是两张 GPU 上的内核，真正搬数据、做加法的是 NCCL，不在本仓库【外部】。小人不在这里：rank 0 主线程派完活，在 .tolist() 那里等结果（model_runner.py:218）；rank 1 主线程派完活就回去睡了。',
      code: ['nanovllm/layers/linear.py', 154, 156],
      view: secView('B', 3.4, 10.2),
      state: { ...FWD, sec: 'B', xin: [O8], outs: { s: 'B', kind: 'full' }, sum: { s: 'B', hot: 1 } },
      notes: [
        { at: lane('B', 8.4), title: '两卡之间', text: 'NCCL 把两边的 y 加起来，再发回两边【外部】。' },
        { at: outAt('B', 0, null), title: '完整的 y', text: '两张卡上一模一样，接着各自做归一化、进 MLP。' },
        { at: outAt('B', 1, null), title: '通信和计算重叠吗？', text: '源码里没有这种安排：all_reduce 不带 async_op，下一个算子要用加好的 y，只能排在它后面【外部：同一条 CUDA 流按顺序执行】。通信占多少时间，源码没说，也没有计时。' },
      ] },
    { title: '假设：o_proj 带偏置',
      text: '假设（本例没有这件事）：o_proj 带一个 1024 维的偏置 b。装载时一维的偏置不切，每卡抄整份（第 144-146 行）。前向时只有 rank 0 把 b 交给 F.linear，rank 1 交 None（第 153 行）；要是两边都加，all_reduce 之后就成了 y + 2b。但 Qwen3 的 o_proj、down_proj 都写死了 bias=False（qwen3.py:52、108），self.bias 是 None（第 31 行），本例里这条规则不起作用。画面上虚线的都是假设的东西，实心的是真有的。',
      code: ['nanovllm/layers/linear.py', 153, 153],
      view: secView('B', -0.2, 10.2, 6.2),
      state: { ...FWD, sec: 'B', banner: 'hypo', outs: { s: 'B', kind: 'hypo' },
        sum: { s: 'B', L: ['假设：只 rank 0 加 b', '相加后正好一个 b'] }, vars: [['tp_rank', '0', '1']] },
      notes: [
        { at: top(c1('B'), varZ(0, 1.6)), title: 'rank 0 加 b', text: 'self.bias if self.tp_rank == 0 else None。' },
        { at: top(c1('B'), varZ(1, 1.6)), title: 'rank 1 不加', text: '两边都加的话，相加后会多出一个 b。' },
        { at: lane('B', 3.2), title: '这是假设', text: 'Qwen3 这两个矩阵没有偏置。' },
      ] },
    { title: 'MLP 前半：不通信',
      text: 'MLP 这一对同样成对。归一化之后的 x (3, 1024) 进 gate_up_proj，每卡乘出 (3, 3072)：前 1536 维是 gate 的一半、后 1536 维是 up 的同一半，不通信。SiluAndMul 把它对半拆开，算 SiLU(gate) × up，得到 (3, 1536)：rank 0 是中间维 0–1535，rank 1 是 1536–3071——正好是 down_proj 本卡那一半输入维。',
      code: ['nanovllm/models/qwen3.py', 113, 115],
      view: [SX.C - 0.2, -5.6, SX.D + 3.6, 5.6],
      state: { ...FWD, sec: 'C', outs: { s: 'C', kind: 'col', hot: 1 },
        xin: [{ s: 'C', name: 'x', L: [['x (3, 1024)', '归一化之后']] }, { ...MID, hot: 1 }] },
      notes: [
        { at: outAt('C', 0, 0), title: 'gate、up 各一半', text: '本卡 3072 维 = gate 1536 + up 1536。' },
        { at: xAt('D', 0), title: '(3, 1536)', text: 'SiLU(gate) × up 逐个相乘，维数减半（activation.py:10-11）。' },
      ] },
    { title: 'down_proj：再合一次',
      text: 'down_proj 照 o_proj：每卡 (3, 1536) 乘本卡 (1024, 1536) 的转置，得到 (3, 1024) 的部分和，再 all_reduce 一次，两卡都拿到完整的结果，这一层结束，交给下一层。',
      code: ['nanovllm/layers/linear.py', 152, 156],
      view: secView('D', -0.2, 10.2),
      state: { ...FWD, sec: 'D', outs: { s: 'D', kind: 'full' }, sum: { s: 'D', hot: 1 }, xin: [MID] },
      notes: [
        { at: outAt('D', 1, null), title: '完整的 y', text: '先是部分和，all_reduce 之后两卡相同。' },
        { at: lane('D', 8.4), title: '第二次 all_reduce', text: '这一层的第 2 次通信，也是最后一次。' },
      ] },
    { title: '合计：一次前向 57 次',
      text: '数一数：每层 2 次 all_reduce（o_proj 后、down_proj 后）× 28 层 = 56 次，再加词嵌入那 1 次（embed_head.py:41），一次前向共 57 次 all_reduce；输出层另有一次 gather，见词表零件。每一对"切输出维 → 切输入维"只在切输入维之后通信一次，所以是每层 2 次，不是 4 次。',
      code: ['nanovllm/models/qwen3.py', 178, 182],
      view: secView('D', -0.2, 10.2),
      state: { ...FWD, sec: 'D', outs: { s: 'D', kind: 'full' }, sum: { s: 'D' }, count: 1 },
      notes: [
        { at: lane('D', 3.2), title: '57 = 2 × 28 + 1', text: '28 层是 Qwen3-0.6B 的层数【外部】。' },
        { at: [c3('D'), PT + 0.12, 0], title: '每对只合一次', text: '切输出维那一半不通信，切输入维之后 all_reduce 一次。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '一层的四个矩阵切两半',
    intro: '两卡【演示参数，默认 1 卡】运行时，模型每一层里的四个线性层（四次矩阵乘）怎么在两张卡上分工、哪里要通信。前一段是开机：先建空矩阵（每卡只建一半大小），再从磁盘上的整份权重里各取一半装进去；后一段跳到第 3 轮（引擎主循环第 3 次调 step()，一次 decode），用那一轮的 3 个 token（A#1、B#1、C#1）把一层前向走一遍。尺寸是 Qwen3-0.6B 的【外部：模型的 config.json】：hidden 1024，16 个注意力头、8 个 KV 头，每头 128 维，MLP 中间维 3072。画面：后面的台面是 rank 0（你的进程），前面的是 rank 1（第二个进程），中间空地是两卡之间；每段从左到右是变量、本卡的权重矩阵、维号或输出；淡紫牌子是小人此刻在跑的函数。',
    steps, set,
  };
}
