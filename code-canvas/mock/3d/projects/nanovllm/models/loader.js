// Loader · 权重加载：一台"切料机"。后面的斜槽对着磁盘进料，中间一张改名卡，前面一把刀把整条从中间切开，
// 本卡那一半落进前面的托盘（托盘是本进程线程的颜色），另一半是虚的（不要了）。
//
// 部件 → 源码
//   后面斜槽 + 整条浅棕料（印"整份"）   glob 出 *.safetensors，以 CPU 方式打开，逐个张量整份读出
//                                        nanovllm/utils/loader.py:14-16, 23, 28（f.get_tensor 拿到的是整份）
//   中间纸白改名卡                       packed_modules_mapping  nanovllm/models/qwen3.py:187-193；用法 loader.py:13, 17-20
//     第一组 3 片 → 一条分 3 段          q/k/v_proj → qkv_proj 的 "q"/"k"/"v" 分片
//     第二组 2 片 → 一条分 2 段          gate/up_proj → gate_up_proj 的 0/1 分片
//     第三组 1 片 → 1 片（原样）         表里没有的（o_proj、embed_tokens、各种 norm）走 for…else 按原名装  loader.py:25-28
//   刀（灰刀片 + 深灰握把）              各 weight_loader 按 rank 取一半：chunk(tp_size)[tp_rank] / narrow(start=rank*shard)
//                                        nanovllm/layers/linear.py:65-70, 87-93, 114-128, 142-150；embed_head.py:27-32
//   床上的虚半条                         另一半：读进来了，但没有拷进本卡的参数（半透明 + 虚线）
//   前面托盘（线程色）+ 实半条           本卡留下的那一半：rank 0 留前半（左，橙），rank 1 留后半（右，蓝）
//   （RMSNorm 的小向量整份照抄、lm_head 与 embed 共用——只写在图例里，不另画）
//
// 状态 { rank: 0|1, progress: 0..1 }，默认 { rank: 0, progress: 1 }
//   progress 0：进料是虚的（还没读）、刀抬起、床上空、托盘里只有虚线空位
//   progress 1：进料实了、刀落下、托盘里堆满本卡那一半、床上留着另一半的虚影；中间值按比例（刀的高度、托盘里那半条的厚度）
//   rank：托盘和实半条在左（0）还是右（1），托盘颜色和托盘上的 "rank N" 跟着换
export const demo = [
  { rank: 0, progress: 0 },
  { rank: 0, progress: 1 },
  { rank: 1, progress: 1 },
];

const PAPER = '#fffaf0', STEEL = '#ced4da', DSTEEL = '#868e96', INK = '#1b1f27';
const WEIGHT = '#d8b4a0'; // 权重的浅棕：和磁盘上的 *.safetensors、GPU 上的"半份权重"同色

export default function loader(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const dark = K.shade(color, 0.7), deep = K.shade(color, 0.5);
  const BASE = 0.12;
  group.add(K.box(w, BASE, d, color, 0.14));

  // 半透明 + 虚线边：还没有 / 不要了
  const ghost = (geo, c, op = 0.4) => {
    const m = new T.Mesh(geo, new T.MeshLambertMaterial({ color: c, transparent: true, opacity: op, depthWrite: false }));
    const e = new T.LineSegments(new T.EdgesGeometry(geo, 40),
      new T.LineDashedMaterial({ color: new T.Color(c).multiplyScalar(0.45), dashSize: 0.07, gapSize: 0.05, transparent: true, opacity: 0.9 }));
    e.computeLineDistances();
    m.add(e);
    return m;
  };
  // 截面在 (往后, 往上) 平面里的楔子，沿 x 拉伸 len：前沿高 h0、后沿高 h1、进深 run
  const wedge = (h0, h1, run, len, c) => {
    const s = new T.Shape();
    s.moveTo(0, 0); s.lineTo(0, h0); s.lineTo(run, h1); s.lineTo(run, 0); s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
    geo.rotateY(Math.PI / 2); // 截面横轴 → -z，拉伸 → +x
    return K.solid(geo, c);
  };
  // 斜面坐标系：组内 xz 平面就是斜面，y 是法线（朝上偏前）
  const slope = (y, z, ang) => { const g = new T.Group(); g.position.set(0, y, z); g.rotation.x = ang; group.add(g); return g; };

  // 机器的那一列（左后角留给小人，左前角印名字）
  const X0 = -1.42, X1 = w / 2 - 0.08, CX = (X0 + X1) / 2, CW = X1 - X0;
  const L = 3.3, GAP = 0.12, HL = (L - GAP) / 2;                 // 整条长、刀口、半条长
  const BX0 = CX - L / 2, BX1 = CX + L / 2;
  const halfX = [BX0 + HL / 2, BX1 - HL / 2];                     // 前半、后半的中心
  const BD = 0.34, BT = 0.14;                                     // 料的宽（z）、厚（y）

  // ── 后：进料斜槽，从磁盘那边滑下来 ──
  const ZI0 = -0.74, ZI1 = -d / 2 + 0.03, RUN = ZI0 - ZI1, H0 = 0.22, H1 = 0.6;
  const ANG = Math.atan2(H1 - H0, RUN);
  group.add(K.at(wedge(H0, H1, RUN, CW, dark), X0, BASE, ZI0));
  for (const x of [X0 - 0.07, X1]) group.add(K.at(wedge(H0 + 0.1, H1 + 0.1, RUN, 0.07, deep), x, BASE, ZI0)); // 两侧挡板
  group.add(K.at(K.box(CW + 0.14, 0.1, 0.1, deep, 0.03), CX, BASE + H1, ZI1 + 0.05));           // 进料口的上沿
  const feed = slope(BASE + (H0 + H1) / 2, (ZI0 + ZI1) / 2, ANG);
  const barGeo = K.rbox(L, BT, BD, 0.04);
  const barOn = K.at(K.solid(barGeo, WEIGHT), CX, 0, 0.02);
  const barOff = K.at(ghost(barGeo, WEIGHT), CX, 0, 0.02);
  feed.add(barOn, barOff);
  feed.add(K.at(K.silk('整份', 0.9, BD - 0.04, { ink: INK }), CX, BT + 0.012, 0.02));

  // ── 中：纸白改名卡，斜靠在深色小架上 ──
  const ZC0 = -0.68, ZC1 = -0.04, CR = 0.24, CANG = Math.atan2(CR, ZC1 - ZC0);
  group.add(K.at(wedge(0.04, CR, ZC1 - ZC0, CW - 0.1, deep), X0 + 0.05, BASE, ZC1));
  const CSL = Math.hypot(CR - 0.04, ZC1 - ZC0) + 0.02;           // 卡沿斜面的长度
  const card = slope(BASE + (0.04 + CR) / 2, (ZC0 + ZC1) / 2, CANG);
  card.add(K.at(K.box(CW - 0.1, 0.025, CSL, PAPER, 0.04), CX, 0, 0));
  const CY = 0.025, CHIP = 0.17, ROWZ = 0.12;                    // 片的宽；片那一排在卡的下半
  const chip = (x, c = WEIGHT) => card.add(K.at(K.box(CHIP - 0.03, 0.03, 0.22, c, 0.02), x, CY, ROWZ));
  const arrow = (x) => {
    const s = new T.Shape();
    s.moveTo(-0.08, -0.05); s.lineTo(0.02, -0.05); s.lineTo(0.02, -0.1); s.lineTo(0.1, 0); s.lineTo(0.02, 0.1);
    s.lineTo(0.02, 0.05); s.lineTo(-0.08, 0.05); s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    card.add(K.at(K.solid(geo, INK, { edges: false }), x, CY, ROWZ));
  };
  // 一条参数：深色底条，上面 n 段
  const packed = (x0, n) => {
    card.add(K.at(K.box(n * CHIP + 0.06, 0.025, 0.28, dark, 0.03), x0 + n * CHIP / 2, CY, ROWZ));
    for (let i = 0; i < n; i++) card.add(K.at(K.box(CHIP - 0.03, 0.03, 0.22, WEIGHT, 0.02), x0 + (i + 0.5) * CHIP, CY + 0.025, ROWZ));
    return x0 + n * CHIP / 2;
  };
  const gx = X0 + 0.2;
  // 第一组：q k v → qkv
  const A = [0, 1, 2].map((i) => gx + i * (CHIP + 0.03));
  A.forEach((x) => chip(x));
  arrow(A[2] + 0.22);
  const qkvX = packed(A[2] + 0.38, 3);
  card.add(K.at(K.silk('q k v → qkv', 1.75, 0.27, { ink: INK }), (A[0] + qkvX + 0.3) / 2, CY + 0.004, -0.17));
  // 第二组：gate up → gate_up
  const B0 = qkvX + 0.48, B = [B0, B0 + CHIP + 0.03];
  B.forEach((x) => chip(x));
  arrow(B[1] + 0.22);
  const guX = packed(B[1] + 0.38, 2);
  // 第三组：表里没有 → 原名
  const C0 = guX + 0.38;
  chip(C0);
  arrow(C0 + 0.22);
  const keepX = C0 + 0.44;
  card.add(K.at(K.box(CHIP + 0.03, 0.025, 0.28, dark, 0.03), keepX, CY, ROWZ));
  card.add(K.at(K.box(CHIP - 0.03, 0.03, 0.22, WEIGHT, 0.02), keepX, CY + 0.025, ROWZ));

  // ── 前：床 + 刀 ──
  const ZB0 = 0.02, ZB1 = 0.44, ZBC = (ZB0 + ZB1) / 2, BEDH = 0.08, BEDY = BASE + BEDH;
  group.add(K.at(K.box(CW, BEDH, ZB1 - ZB0, STEEL, 0.04), CX, BASE, ZBC));
  group.add(K.at(K.box(0.05, 0.006, ZB1 - ZB0 - 0.04, INK, 0.01, { edges: false }), CX, BEDY, ZBC)); // 刀口
  const halfGeo = K.rbox(HL, BT, BD, 0.04);
  const other = K.at(ghost(halfGeo, WEIGHT), 0, BEDY, ZBC);       // 另一半：不要了
  group.add(other);
  const knife = new T.Group();
  const BH = 0.2, LIFT = 0.34;
  knife.add(K.box(0.05, BH, ZB1 - ZB0 + 0.08, DSTEEL, 0.02));
  knife.add(K.at(K.box(0.14, 0.07, ZB1 - ZB0 + 0.14, deep, 0.03), 0, BH, 0));
  group.add(K.at(knife, CX, BEDY, ZBC));

  // ── 前：托盘（本卡的颜色），本卡那一半落在这里 ──
  const ZT0 = 0.5, ZT1 = d / 2 - 0.04, TD = ZT1 - ZT0, TW = HL + 0.14;
  const tray = new T.Group();
  const floor = K.box(TW, 0.04, TD, threads.caller, 0.05);
  const RH = 0.07, RT = 0.05;
  const rims = [
    K.at(K.box(TW, RH, RT, threads.caller, 0.02), 0, 0.04, -TD / 2 + RT / 2),
    K.at(K.box(TW, RH, RT, threads.caller, 0.02), 0, 0.04, TD / 2 - RT / 2),
    K.at(K.box(RT, RH, TD, threads.caller, 0.02), -TW / 2 + RT / 2, 0.04, 0),
    K.at(K.box(RT, RH, TD, threads.caller, 0.02), TW / 2 - RT / 2, 0.04, 0),
  ];
  tray.add(floor, ...rims);
  const KZ = -TD / 2 + RT + 0.02 + BD / 2;                       // 半条在托盘里的 z
  tray.add(K.at(ghost(K.rbox(HL, BT, BD, 0.04), WEIGHT, 0.35), 0, 0.04, KZ)); // 空位
  const kept = K.at(K.solid(halfGeo, WEIGHT), 0, 0.04, KZ);
  tray.add(kept);
  const SZ = (KZ + BD / 2 + TD / 2 - RT) / 2, SD = TD / 2 - RT - (KZ + BD / 2) - 0.02;
  const tags = [0, 1].map((r) => {
    const c = r === 0 ? threads.caller : threads.r1;
    const s = K.silk('rank ' + r, 1.0, SD, { ink: K.inkOn(c) });
    tray.add(K.at(s, 0, 0.04 + 0.012, SZ));
    return s;
  });
  group.add(K.at(tray, 0, BASE, ZT0 + TD / 2));
  const trayParts = [floor, ...rims];

  // ── 名字：左前角 ──
  if (label) group.add(K.at(K.silk(label, 1.0, 0.95, { sub, ink: K.inkOn(color) }), -w / 2 + 0.55, BASE + 0.012, d / 2 - 0.55));

  // 当前画面的量（可以是中间值）
  const cur = { p: 1, side: 0 };
  const place = () => {
    const p = cur.p;
    barOn.visible = p > 0.001; barOff.visible = !barOn.visible;
    knife.position.y = BEDY + (1 - p) * LIFT;
    kept.visible = p > 0.02;
    kept.scale.y = Math.max(p, 0.02);
    other.visible = p > 0.02;
    tray.position.x = halfX[0] + (halfX[1] - halfX[0]) * cur.side;
    other.position.x = halfX[1] + (halfX[0] - halfX[1]) * cur.side;
  };

  let seq = 0;
  function set(state, animate) {
    const st = state || {};
    const rank = st.rank === 1 ? 1 : 0;
    const p = Math.max(0, Math.min(1, st.progress ?? 1));
    const c = rank === 0 ? threads.caller : threads.r1;
    for (const m of trayParts) K.paint(m, c);
    tags[0].visible = rank === 0; tags[1].visible = rank === 1;
    const gen = ++seq, from = { ...cur };
    const step = (k) => {
      if (gen !== seq) return;
      cur.p = from.p + (p - from.p) * k;
      cur.side = from.side + (rank - from.side) * k;
      place();
    };
    if (animate) K.tween(500, step); else step(1);
  }
  set({}, false);

  // 斜面组里的点 → 零件坐标
  const onSlope = (g, x, y, z) => { const v = new T.Vector3(x, y, z); g.updateMatrix(); v.applyMatrix4(g.matrix); return [v.x, v.y, v.z]; };
  const legend = [
    { at: onSlope(feed, CX - 0.9, BT, 0.02),
      title: '整份读进来',
      text: '逐个张量整份读到 CPU 内存；两卡时两个进程各把整份读一遍。',
      ref: ['nanovllm/utils/loader.py', 14, 16] },
    { at: onSlope(card, A[2] + 0.22, CY + 0.03, ROWZ),
      title: '拆装表',
      text: 'q/k/v 并成 qkv 的三段，gate/up 并成 gate_up 的两段。',
      ref: ['nanovllm/models/qwen3.py', 187, 193] },
    { at: onSlope(card, keepX, CY + 0.05, ROWZ),
      title: '表里没有：原名',
      text: 'o_proj、词嵌入、norm 不在表里：走 for…else，按原名找参数。',
      ref: ['nanovllm/utils/loader.py', 25, 28] },
    { at: [CX, BEDY + 0.01, ZB1 - 0.06],
      title: '只留本卡一半',
      text: '整份切两半：rank 0 留前一半，rank 1 留后一半，另一半不拷。',
      ref: ['nanovllm/layers/linear.py', 126, 128] },
  ];

  return { group, top: BASE, stand: [-1.93, -0.72], set, legend };
}
