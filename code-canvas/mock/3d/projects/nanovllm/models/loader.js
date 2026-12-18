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

// ───────────────────────── 进入内部：rank 1 怎么从磁盘上的整份权重里只装进自己那一半 ─────────────────────────
//
// 画面分六块（后排三块、中间一条、前排两块）：
//   后左  磁盘 model.safetensors 里的张量名和形状（节选）            f.keys() / safe_open             nanovllm/utils/loader.py:14-16
//   后中  load_model 的局部变量 + 拆装表 + for…else 的两个出口      weight_name / k / v / shard_id / param_name / param / weight_loader
//                                                                  loader.py:13, 17-28；表的内容 nanovllm/models/qwen3.py:187-193
//   后右  模型的参数表：参数名 + 参数身上挂的 weight_loader         model.get_parameter / getattr   loader.py:21-22, 26-27；linear.py:26；embed_head.py:25
//   中条  函数牌（左 load_model，右 正在跑的装载函数）+ rank 1 主线程的蓝色小人
//   前左  CPU 内存里的 loaded_weight：整份 → chunk / narrow 出本卡那一片   loader.py:23, 28；linear.py:127, 92, 149；embed_head.py:31
//   前右  GPU 1 上的参数 param，以及被写的那一段 param_data           linear.py:114-128, 87-93, 142-150；embed_head.py:27-32
// 矩阵按比例画：1024 行 = 1.4 个单位深，1024 列 = 2.2 个单位宽；词嵌入太长，不按比例（图上注明）。行沿 z 往前数，列沿 x 往右数。
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；浅橙 = 前几步读过 / 试过的；金 = 已装进 GPU、之后不再变的权重；
// 墨色牌 = 判断 / 计算结果，用完就收；深灰白字 = 变量名牌；半透明 + 虚线边 = 还空着（torch.empty）或假设里不存在的。
// 数据：story.md 第 7.2 节（Qwen3-0.6B 的形状【外部】、两卡切分）；张量名是 HF 的命名惯例【外部】。
export function deep(K, opts) {
  const T3 = K.THREE, group = new T3.Group();
  const color = opts.color, CALL = opts.threads.caller, R1 = opts.threads.r1, INKC = K.INK;
  const PAP = '#fffaf0', LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', LOR = '#ffc9a8';
  const PADC = '#f1f3f5', FNC = K.shade(color, 1.8);

  // ── 尺寸。内容先按"布局坐标"摆，整体挪 (XS, ZS) 让场景以原点为中心
  const W = 26.2, D = 18.2, XS = -0.5, ZS = -0.9, FT = 0.12, PT = FT + 0.04, Y = PT + 0.3;
  const S = 1.4, SC = 2.2;                                                      // 1024 行 = 1.4 个单位深；1024 列 = 2.2 个单位宽
  // 后中：变量
  const TAG_X = -5.675, TAG_W = 1.85, PRE_X0 = -4.65, PRE_W = 4.6;
  const WZ1 = -7.45, WZ2 = -6.75, PZ1 = -5.85, PZ2 = -5.15;
  const VX0 = 0.15, VX1 = 5.3;
  // 后中：拆装表 + for…else
  const FORZ = -4.4, rowZ = (i) => -3.55 + 0.8 * i, RD = 0.66;
  const LANE_X = -5.78, KEY_X = -4.3, V_X = -1.65, SH_X = 0.0, RES_X = 2.95, RES_W = 4.6, RING_X = -2.425;
  const EXZ = 0.85, ELSE_X = -4.4, BRK_X = 1.85, BAR_X = -6.3;
  // 后右：参数表
  const PN_X = 8.0, PN_W = 3.8, PL_X = 11.6, PL_W = 3.2, LINK_X = 5.85;
  // 中条：函数牌 + 小人
  const SZ = 2.2, LOAD_X = -4.4, FN_X = 1.6, MAN_LOAD = -1.85, MAN_FN = 5.6;
  // 前排：CPU（左）、GPU（右）
  const H1Z = 3.45, H2Z = 4.15, MZ = 4.65, CR = 0.4, GX0 = 1.2, GW = SC;
  const CLAB_X = -3.4, CLAB_W = 2.8, GLAB_X = 5.8, GLAB_W = 4.4;

  const root = new T3.Group();
  root.position.set(XS, 0, ZS);
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  function dashRect(w, d, col, t = 0.06) {
    const g = new T3.Group(), DL = 0.24, GAP = 0.14;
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
  // 印着字的平板，原点在底面中心。lines 多行时各占一等份；o.sub 第二行小字；o.opacity 半透明；o.dash 虚线边颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new T3.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    if (o.sub) g.add(K.at(K.silk(lines[0], w - 0.14, d - 0.06, { ink, sub: o.sub }), 0, h + 0.012, 0));
    else lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.14, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.6, o = {}) => plate(t, w, d, col, { h: 0.1, ...o });
  const tag = (t, w, d = 0.6) => plate(t, w, d, NAME);
  const ink = (lines, w, d) => plate(lines, w, d, INKC, { h: 0.12 });
  const ghost = (t, w, d, o = {}) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY, ...o });
  function ring(w, d, h = 0.05) {
    const g = new T3.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  function arrow(col) {
    const g = new T3.Group(), sg = new T3.BoxGeometry(1, 0.075, 0.075), hg = new T3.ConeGeometry(0.15, 0.3, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false }), head = K.solid(hg, col, { edges: false });
    g.add(shaft, head);
    g.userData = { shaft, head };
    return g;
  }
  const VXU = new T3.Vector3(1, 0, 0), dir = new T3.Vector3();
  function aim(g, a, b) {
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.position.set(a[0], a[1], a[2]);
    if (len > 1e-6) g.quaternion.setFromUnitVectors(VXU, dir.multiplyScalar(1 / len));
    g.userData.shaft.scale.x = Math.max(len - 0.28, 0.001);
    g.userData.head.position.x = len - 0.15;
    return g;
  }
  function person(col) {
    const g = new T3.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new T3.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 矩阵的一段：实心（颜色）或空着（半透明 + 虚线边）
  // 实心的段上每隔约 0.35 画一道细线 = 一行一行的权重（示意，不是真实行数）
  function segBox(w, d, col) {
    if (col === 'ghost') return plate([], w - 0.03, d - 0.03, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY, r: 0.02 });
    const g = new T3.Group(), lc = K.shade(col, 0.72);
    g.add(K.box(w - 0.03, 0.16, d - 0.03, col, 0.02));
    const n = Math.max(1, Math.round(d / 0.35));
    for (let i = 1; i < n; i++) g.add(K.at(K.box(w - 0.2, 0.012, 0.025, lc, 0.005, { edges: false }), 0, 0.16, -d / 2 + i * d / n));
    return noShadow(g);
  }
  const cutLine = (len, alongX) => noShadow(K.box(alongX ? len : 0.06, 0.22, alongX ? 0.06 : len, INKC, 0.01, { edges: false }));

  // ── 常驻：地板、台面、区域名
  group.add(K.box(W, FT, D, K.shade(color, 1.9), 0.2));
  group.add(root);
  const pad = (x0, x1, z0, z1) => put(root, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  pad(-12.4, -6.9, -8.0, 9.8);    // 磁盘
  pad(-6.7, 5.4, -8.0, 1.4);      // load_model 的变量和循环
  pad(5.6, 13.4, -8.0, 1.4);      // 参数表
  pad(-6.7, 8.2, 1.6, 2.8);       // 函数牌
  pad(-6.7, 0.6, 3.0, 9.8);       // CPU
  pad(0.8, 8.2, 3.0, 9.8);        // GPU 1
  const DX = -9.65;
  put(root, K.silk('磁盘 · model.safetensors（节选）', 5.3, 0.5, { ink: DGREY }), DX, PT + 0.012, -7.6);
  put(root, K.silk('模型的参数（节选）· 都在 GPU 1 上', 7.6, 0.5, { ink: DGREY }), 9.5, PT + 0.012, -7.6);

  // ── 数据
  // 磁盘：文件里的张量名（HF 命名【外部】）和整份的形状（story.md 7.2）
  const DISK = [
    { t: 'h', nm: 'model.' },
    { t: 'embed', nm: 'embed_tokens.weight', sh: '(151936, 1024)' },
    { t: 'h', nm: 'model.layers.0.self_attn.' },
    { t: 'q', nm: 'q_proj.weight', sh: '(2048, 1024)' },
    { t: 'k', nm: 'k_proj.weight', sh: '(1024, 1024)' },
    { t: 'v', nm: 'v_proj.weight', sh: '(1024, 1024)' },
    { t: 'o', nm: 'o_proj.weight', sh: '(1024, 2048)' },
    { t: 'qn', nm: 'q_norm.weight', sh: '(128,)' },
    { t: 'h', nm: 'model.layers.0.mlp.' },
    { t: 'gate', nm: 'gate_proj.weight', sh: '(3072, 1024)' },
    { t: 'up', nm: 'up_proj.weight', sh: '(3072, 1024)' },
    { t: 'down', nm: 'down_proj.weight', sh: '(1024, 3072)' },
    { t: 'h', nm: 'model.layers.0.' },
    { t: 'iln', nm: 'input_layernorm.weight', sh: '(1024,)' },
    { t: 'm', nm: '……k_norm 等；第 1–27 层同样；model.norm' },
  ];
  const diskZ = {};
  { let z = -7.15; for (const r of DISK) { r.d = r.t === 'h' ? 0.6 : r.t === 'm' ? 0.7 : 1.05; r.z = z + r.d / 2; z += r.d + 0.12; if (r.t !== 'h' && r.t !== 'm') diskZ[r.t] = r.z; } }
  for (const r of DISK) if (r.t === 'h' || r.t === 'm') put(root, K.silk(r.nm, 5.0, r.d, { ink: DGREY, bold: r.t === 'h' }), DX, PT + 0.012, r.z);
  // 全名 = 前缀 + 中段 + '.weight'；拆装表只改中段
  const FULL = {
    embed: ['model.', 'embed_tokens'], q: ['model.layers.0.self_attn.', 'q_proj'], k: ['model.layers.0.self_attn.', 'k_proj'],
    v: ['model.layers.0.self_attn.', 'v_proj'], o: ['model.layers.0.self_attn.', 'o_proj'], qn: ['model.layers.0.self_attn.', 'q_norm'],
    gate: ['model.layers.0.mlp.', 'gate_proj'], up: ['model.layers.0.mlp.', 'up_proj'], down: ['model.layers.0.mlp.', 'down_proj'],
    iln: ['model.layers.0.', 'input_layernorm'],
  };
  const RENAMED = { q: 'qkv_proj', k: 'qkv_proj', v: 'qkv_proj', gate: 'gate_up_proj', up: 'gate_up_proj' };
  // 拆装表（qwen3.py:187-193），按 dict 的顺序
  const MAP = [['q_proj', 'qkv_proj', '"q"'], ['k_proj', 'qkv_proj', '"k"'], ['v_proj', 'qkv_proj', '"v"'], ['gate_proj', 'gate_up_proj', '0'], ['up_proj', 'gate_up_proj', '1']];
  // 模型的参数（rank 1 的形状），以及每个参数身上挂的装载函数；of = 装齐它要哪几段
  const PL = [
    { t: 'h', nm: 'model.' },
    { t: 'embed', nm: 'embed_tokens.weight', ld: 'VocabParallelEmbedding', of: ['embed'] },
    { t: 'h', nm: '（最外层）' },
    { t: 'lm', nm: 'lm_head.weight', ld: 'ParallelLMHead', of: ['embed'] },
    { t: 'h', nm: 'model.layers.0.self_attn.' },
    { t: 'qkv', nm: 'qkv_proj.weight', ld: 'QKVParallelLinear', of: ['q', 'k', 'v'] },
    { t: 'o', nm: 'o_proj.weight', ld: 'RowParallelLinear', of: ['o'] },
    { t: 'qn', nm: 'q_norm.weight', ld: '（没挂）', of: ['qn'] },
    { t: 'h', nm: 'model.layers.0.mlp.' },
    { t: 'gu', nm: 'gate_up_proj.weight', ld: 'MergedColumnParallel…', of: ['gate', 'up'] },
    { t: 'down', nm: 'down_proj.weight', ld: 'RowParallelLinear', of: ['down'] },
    { t: 'h', nm: 'model.layers.0.' },
    { t: 'iln', nm: 'input_layernorm.weight', ld: '（没挂）', of: ['iln'] },
  ];
  const plZ = {};
  { let z = -7.05; for (const r of PL) { r.d = r.t === 'h' ? 0.45 : 0.6; r.z = z + r.d / 2; z += r.d + 0.09; if (r.t !== 'h') plZ[r.t] = r.z; } }
  for (const r of PL) {
    if (r.t === 'h') put(root, K.silk(r.nm, PN_W + PL_W, r.d, { ink: DGREY }), 9.5, PT + 0.012, r.z);
    else put(root, cell(r.ld, PL_W, LGREY, r.d), PL_X, PT, r.z);
  }
  // CPU 上整份读出来的张量：dir 'z' 按行切（行沿 z），dir 'x' 按列切（列沿 x）；len = 被切那一维（单位）
  const CPUD = {
    q: { nm: 'q_proj.weight', sh: '(2048, 1024)', dir: 'z', len: 2 * S, lab: [['行 0–1023', 'rank 0 的'], ['行 1024–2047', 'rank 1 的']], calcZ: 8.15 },
    k: { nm: 'k_proj.weight', sh: '(1024, 1024)', dir: 'z', len: S, lab: [['行 0–511 · 归 0'], ['行 512–1023 · 归 1']], calcZ: 7.0 },
    gate: { nm: 'gate_proj.weight', sh: '(3072, 1024)', dir: 'z', len: 3 * S, lab: [['行 0–1535', 'rank 0 的'], ['行 1536–3071', 'rank 1 的']], calcZ: 9.25 },
    o: { nm: 'o_proj.weight', sh: '(1024, 2048)', dir: 'x', len: 2 * SC, lab: [['左半 · 列 0–1023', 'rank 0 的'], ['右半 · 列 1024–2047', 'rank 1 的']], calcZ: 8.3 },
    embed: { nm: 'embed_tokens.weight', sh: '(151936, 1024)', dir: 'z', len: 3 * S, lab: [['行 0–75967', 'rank 0 的'], ['行 75968–151935', 'rank 1 的']], far: 1, calcZ: 9.25 },
    iln: { nm: 'input_layernorm.weight', sh: '(1024,)', dir: 'z', len: 0.4, whole: 1, lab: [['整份：1024 个数']], calcZ: 6.0 },
  };
  // GPU 1 上的参数（每卡一半的形状），segs = [段名, 长度（单位）, 标签]
  const GPUD = {
    qkv: { nm: 'qkv_proj.weight', sh: '(2048, 1024)', segs: [['q', S, 'q · 行 [0, 1024)'], ['k', S / 2, 'k · 行 [1024, 1536)'], ['v', S / 2, 'v · 行 [1536, 2048)']], calcZ: 8.15 },
    gu: { nm: 'gate_up_proj.weight', sh: '(3072, 1024)', segs: [['gate', 1.5 * S, 'gate · 行 [0, 1536)'], ['up', 1.5 * S, 'up · 行 [1536, 3072)']], calcZ: 6.05 },
    o: { nm: 'o_proj.weight', sh: '(1024, 1024)', segs: [['o', S, '整块 ← 原第 1024–2047 列']] },
    embed: { nm: 'embed_tokens.weight', sh: '(75968, 1024)', segs: [['embed', 1.5 * S, '整块 ← 原第 75968–151935 行']], far: 1 },
    iln: { nm: 'input_layernorm.weight', sh: '(1024,)', segs: [['iln', 0.4, '整份 1024 个数']] },
  };
  const segAt = (g, id) => { let off = 0; for (const [sid, len] of GPUD[g].segs) { if (sid === id) return [MZ + off, len]; off += len; } return [MZ, 0]; };
  const FN = {
    load: ['load_model(model, path)', 'rank 1 · ModelRunner.__init__ 里调用'],
    qkv: ['QKVParallelLinear', '.weight_loader · 分片 '],
    merged: ['MergedColumnParallelLinear', '.weight_loader · 分片 '],
    row: ['RowParallelLinear', '.weight_loader（不传分片号）'],
    vocab: ['VocabParallelEmbedding', '.weight_loader（不传分片号）'],
    default: ['default_weight_loader', '整份 copy_（loader.py:8-9）'],
  };

  // ── 状态 → 画面。会变的东西都是"条目"：按名字建一次，之后只改显隐、位置和颜色
  // 状态字段（都可省）：
  //   fn [种类, 分片]        中条的函数牌和蓝色小人（'load' = 只在 load_model 里；其余 = 正在跑哪一个装载函数）
  //   disk / diskHot / diskDone / diskGone   磁盘：当前一行（套环，读它时变橙）/ 读过的（浅橙）/ 假设里没有的
  //   wn / wnHot / wnMid     weight_name 的值；wnHot = 这一步刚取到（整条橙）；wnMid = 中段这一步对上了
  //   tab / forOn            拆装表；for 语句、竖条和两个出口
  //   k / kHot / tried / res / hit   k 指着第几行；前几轮试过的行；各行的判断结果牌；对上的那一行
  //   vs [v, shard] / vsHot  pn / pnHot  param（参数表里的键）/ pHot  wl / ldHot   右侧四个变量
  //   exit 'break' | 'else' / exitHot    got [段…]  已装进 GPU 的段（决定参数表和 GPU 段的颜色）   lmLink
  //   cpu / cpuHot / cut / cpuHalfHot / cpuVal / calcC   gpu / gHot / gWin / pdata / calcG / copy
  //   cmp  两个进程对照      banner 'hypo'
  function build(s, want) {
    const got = new Set(s.got || []);
    // 磁盘
    DISK.forEach((r) => {
      if (r.t === 'h' || r.t === 'm') return;
      const gone = s.diskGone === r.t, col = (s.diskDone || []).includes(r.t) ? LOR : PAP;
      want(`dr${r.t}|${gone ? 'g' : col}`, () => (gone ? ghost(r.nm, 5.0, r.d, { sub: '假设：文件里没有' }) : cell(r.nm, 5.0, col, r.d, { sub: r.sh })), [DX, PT, r.z]);
      if (s.disk === r.t) want('dring', () => ring(5.3, r.d + 0.2), [DX, PT, r.z], s.diskHot ? CALL : GREY);
    });
    // weight_name / param_name：名牌 + 前缀格 + 中段格 + 后缀格（折成两行）
    const composite = (key, name, parts, z1, z2, all, mid) => {
      want(key + 'tag', () => tag(name, TAG_W), [TAG_X, PT, z1]);
      const mw = Math.max(1.5, 0.19 * parts[1].length + 0.5), c = all ? CALL : PAP;
      want(`${key}pre|${parts[0]}|${c}`, () => cell(parts[0], PRE_W, c), [PRE_X0 + PRE_W / 2, PT, z1]);
      want(`${key}mid|${parts[1]}|${all || mid ? 1 : 0}`, () => cell(parts[1], mw, all || mid ? CALL : PAP), [PRE_X0 + mw / 2, PT, z2]);
      want(`${key}suf|${mw}|${c}`, () => cell('.weight', 1.3, c), [PRE_X0 + mw + 0.1 + 0.65, PT, z2]);
    };
    if (s.wn) composite('wn', 'weight_name', FULL[s.wn], WZ1, WZ2, s.wnHot, s.wnMid === 'hot');
    if (s.pn) composite('pn', 'param_name', [FULL[s.pn][0], RENAMED[s.pn] || FULL[s.pn][1]], PZ1, PZ2, false, s.pnHot);
    // 右侧四个变量
    const vrow = (key, name, tw, val, z, hot) => {
      want(key + 'tag', () => tag(name, tw), [VX0 + tw / 2, PT, z]);
      const vw = VX1 - VX0 - tw - 0.1;
      want(`${key}val|${val}|${hot ? 1 : 0}`, () => cell(val, vw, hot ? CALL : PAP), [VX1 - vw / 2, PT, z]);
    };
    if (s.vs) { vrow('vv', 'v', 0.7, s.vs[0], WZ1, s.vsHot); vrow('vs', 'shard_id', 1.45, s.vs[1], WZ2, s.vsHot); }
    if (s.param) {
      vrow('vp', 'param', 1.1, '→ 右边参数表的那一行', PZ1, s.pHot);
      arr(want, 'pptr', [VX1 + 0.05, Y, PZ1], [LINK_X + 0.15, Y, plZ[s.param]], s.pHot ? CALL : DGREY);
    }
    if (s.wl) vrow('vw', 'weight_loader', 2.2, s.wl, PZ2, s.ldHot);
    // 拆装表
    if (s.tab) {
      want('maptag', () => tag('packed_modules_mapping', 4.4), [-2.6, PT, FORZ]);
      const tried = new Set(s.tried || []), res = s.res || {};
      MAP.forEach(([k, v, sh], i) => {
        const z = rowZ(i), hv = s.hit === i && s.vsHot;
        want(`mk${i}`, () => cell(k, 1.9, PAP, RD), [KEY_X, PT, z]);
        want(`ma${i}`, () => K.silk('→', 0.45, 0.5, { ink: INKC }), [-3.05, PT + 0.012, z]);
        want(`mv${i}|${hv ? 1 : 0}`, () => cell(v, 2.3, hv ? CALL : PAP, RD), [V_X, PT, z]);
        want(`ms${i}|${hv ? 1 : 0}`, () => cell(sh, 0.8, hv ? CALL : PAP, RD), [SH_X, PT, z]);
        if (tried.has(i) && s.k !== i) want('mtr' + i, () => ring(5.85, RD + 0.1), [RING_X, PT, z], LOR);
        if (res[i]) want(`mres${i}|${res[i]}`, () => ink(res[i], RES_W, RD), [RES_X, PT, z]);
      });
    }
    if (s.forOn) {
      want('forkw', () => cell('for k in', 1.5, LGREY), [-5.65, PT, FORZ]);
      want('forcol', () => K.silk(':', 0.3, 0.5, { ink: INKC }), [-0.25, PT + 0.012, FORZ]);
      const eh = s.exit === 'else' && s.exitHot, bh = s.exit === 'break' && s.exitHot;
      want('forbar|' + (eh ? 1 : 0), () => noShadow(K.box(0.14, 0.1, 0.3 - (FORZ + 0.3), eh ? CALL : MGREY, 0.03)), [BAR_X, PT, (FORZ + 0.3 + 0.3) / 2]);
      want('else|' + (eh ? 1 : 0), () => cell(['else：和 for 对齐，挂在 for 上', '循环没被 break 打断才走这里'], 4.0, eh ? CALL : LGREY, 1.1), [ELSE_X, PT, EXZ]);
      want('brk|' + (bh ? 1 : 0), () => cell(['break：跳出整个内层 for', '挂在 for 上的 else 也一起跳过'], 6.9, bh ? CALL : LGREY, 1.1), [BRK_X, PT, EXZ]);
      if (bh && s.hit != null) arr(want, 'brkarr', [0.85, Y, rowZ(s.hit)], [0.85, Y, EXZ - 0.6], CALL);
      if (s.k != null) {
        want('kring', () => ring(5.85, RD + 0.14), [RING_X, PT, rowZ(s.k)], s.kHot ? CALL : GREY);
        want('ktag' + s.k, () => tag('k', 0.75, RD), [LANE_X, PT, rowZ(s.k)]);
      }
    }
    // 参数表
    PL.forEach((r) => {
      if (r.t === 'h') return;
      const gone = s.banner === 'hypo' && r.t === 'qn', n = gone ? 0 : r.of.filter((x) => got.has(x)).length;
      const st = n === r.of.length ? 'g' : n > 0 ? 'p' : 'e';
      want(`pl${r.t}|${st}`, () => (st === 'g' ? cell(r.nm, PN_W, GOLD, r.d) : st === 'p' ? cell(r.nm, PN_W, PAP, r.d) : ghost(r.nm, PN_W, r.d)), [PN_X, PT, r.z]);
    });
    if (s.param) {
      want('pring', () => ring(PN_W + 0.25, 0.8), [PN_X, PT, plZ[s.param]], s.pHot ? CALL : GREY);
      if (s.ldHot) want('lring', () => ring(PL_W + 0.25, 0.8), [PL_X, PT, plZ[s.param]], CALL);
    }
    if (s.lmLink) {
      want('lmring', () => ring(PN_W + 0.25, 0.8), [PN_X, PT, plZ.lm], CALL);
      arr(want, 'lmarr', [LINK_X, Y, plZ.lm + 0.2], [LINK_X, Y, plZ.embed - 0.1], CALL);
    }
    // 中条：函数牌 + 蓝色小人
    if (s.fn) {
      const inFn = s.fn[0] !== 'load';
      want('fnload', () => plate(FN.load[0], 4.2, 1.0, FNC, { sub: FN.load[1] }), [LOAD_X, PT, SZ]);
      if (inFn) {
        const f = FN[s.fn[0]], sub = f[1] + (s.fn[1] || '');
        want(`fnin|${f[0]}|${sub}`, () => plate([f[0], sub], 6.2, 1.1, FNC), [FN_X, PT, SZ]);
        want('fnarr', () => K.silk('→', 0.5, 0.6, { ink: INKC }), [-1.85, PT + 0.012, SZ]);
      }
      want('man', () => person(R1), [inFn ? MAN_FN : MAN_LOAD, PT, SZ]);
    }
    if (s.cmp) return buildCmp(s, want);
    // 前左：CPU 里的 loaded_weight
    if (s.cpu) {
      const c = CPUD[s.cpu], two = !c.whole && s.cut;
      want('ctag', () => tag('loaded_weight', 2.2), [-3.7, PT, H1Z]);
      const val = s.cpuVal || (c.sh + (c.whole ? '' : ' 整份'));
      want('cval|' + val + '|' + (two ? 1 : 0), () => cell(val, 3.0, two ? CALL : PAP), [-1.0, PT, H1Z]);
      want('ccap|' + c.nm, () => K.silk('CPU 内存 · 读自 ' + c.nm, 5.2, 0.5, { ink: DGREY }), [-2.15, PT + 0.012, H2Z]);
      const hc = s.cpuHalfHot ? CALL : PAP;
      if (c.dir === 'z') {
        const x = CR - SC / 2;
        if (!two) want(`cm|${s.cpu}|${s.cpuHot ? 1 : 0}`, () => segBox(SC, c.len, s.cpuHot ? CALL : PAP), [x, PT, MZ + c.len / 2]);
        else {
          want(`cm0|${s.cpu}`, () => segBox(SC, c.len / 2, GREY), [x, PT, MZ + c.len / 4]);
          want(`cm1|${s.cpu}|${hc}`, () => segBox(SC, c.len / 2, hc), [x, PT, MZ + c.len * 3 / 4]);
          want('ccut|' + s.cpu, () => cutLine(SC + 0.3, true), [x, PT, MZ + c.len / 2]);
        }
        c.lab.forEach((t, i) => {
          const hl = c.whole ? c.len : c.len / 2, ld = t.length > 1 ? 1.3 : Math.min(0.66, hl - 0.04);
          const z = c.whole ? MZ + c.len / 2 : MZ + i * hl + Math.min(ld, hl) / 2;
          want(`clab${i}|${t.join('|')}`, () => cell(t, CLAB_W, LGREY, Math.max(ld, 0.5)), [CLAB_X, PT, z]);
        });
        if (c.far) want('cfar', () => K.silk('长度不按比例', 1.4, 0.4, { ink: DGREY }), [CR - 0.7, PT + 0.012, MZ + c.len + 0.3]);
      } else {
        const z = MZ + S / 2;
        if (!two) want(`cmx|${s.cpuHot ? 1 : 0}`, () => segBox(c.len, S, s.cpuHot ? CALL : PAP), [CR - c.len / 2, PT, z]);
        else {
          want('cmx0', () => segBox(c.len / 2, S, GREY), [CR - c.len * 3 / 4, PT, z]);
          want('cmx1|' + hc, () => segBox(c.len / 2, S, hc), [CR - c.len / 4, PT, z]);
          want('ccutx', () => cutLine(S + 0.3, false), [CR - c.len / 2, PT, z]);
        }
        c.lab.forEach((t, i) => want(`clabx${i}`, () => cell(t, c.len / 2 - 0.1, LGREY, 1.2), [CR - c.len + (i + 0.5) * c.len / 2, PT, MZ + S + 0.75]));
      }
      if (s.calcC) want('calcC|' + s.calcC.join('|'), () => ink(s.calcC, 4.2, 1.15), [-3.6, PT, c.calcZ]);
    }
    // 前右：GPU 1 上的参数
    if (s.gpu) {
      const g = GPUD[s.gpu];
      want('gtag', () => tag('param', 1.1), [GX0 + 0.35, PT, H1Z]);
      want('gval|' + g.nm, () => cell('GPU 1 · ' + g.nm + ' ' + g.sh, 5.85, PAP), [5.075, PT, H1Z]);
      let off = 0;
      g.segs.forEach(([id, len, lab]) => {
        const col = s.gHot === id ? CALL : got.has(id) ? GOLD : 'ghost';
        want(`gs${id}|${col}`, () => segBox(GW, len, col), [GX0 + GW / 2, PT, MZ + off + len / 2]);
        const ld = Math.max(0.5, Math.min(0.66, len - 0.04)), lz = len < 0.6 ? MZ + off + len / 2 : MZ + off + ld / 2;
        want(`glab${id}`, () => cell(lab, GLAB_W, LGREY, ld), [GLAB_X, PT, lz]);
        off += len;
      });
      if (g.far) want('gfar', () => K.silk('长度不按比例', 1.6, 0.4, { ink: DGREY }), [GX0 + GW / 2, PT + 0.012, MZ + off + 0.3]);
      if (s.gWin) {
        const [z0, len] = segAt(s.gpu, s.gWin);
        want('gwin|' + s.gWin, () => ring(GW + 0.25, len + 0.2), [GX0 + GW / 2, PT, z0 + len / 2], CALL);
        want('gdtag', () => tag('param_data', 1.8), [GX0 + 0.7, PT, H2Z]);
        want('gdval|' + s.pdata, () => cell(s.pdata, 5.15, CALL), [5.425, PT, H2Z]);
      }
      if (s.calcG) want('calcG|' + s.calcG.join('|'), () => ink(s.calcG, GLAB_W, 1.15), [GLAB_X, PT, g.calcZ]);
      if (s.copy) {
        const c = CPUD[s.cpu], tz = segAt(s.gpu, s.gHot);
        const fz = c.dir === 'x' ? MZ + S / 2 : c.whole ? MZ + c.len / 2 : MZ + c.len * 3 / 4;
        arr(want, 'copy', [CR - 0.6, Y + 0.25, fz], [GX0 + 0.5, Y + 0.25, tz[0] + tz[1] / 2], CALL);
      }
    }
    // 假设：横幅 + 结果牌 + 全场虚线框
    if (s.banner === 'hypo') {
      want('hypoPad', () => noShadow(K.box(5.0, PT - FT, 8.2, PADC, 0.12)), [10.9, FT, 5.7]);
      want('hypoB', () => { const g = new T3.Group(); g.add(K.box(4.7, 0.06, 2.4, INKC, 0.08)); g.add(K.at(plate(['假设：', '文件里没有 q_norm.weight'], 4.55, 2.25, PAP, { h: 0.06, dash: INKC }), 0, 0.06, 0)); return noShadow(g); }, [10.9, PT, 3.3]);
      want('hypoR', () => ink(['load_model 照常返回', '不报错', 'q_norm 仍是', 'torch.empty 的残值'], 4.55, 3.0), [10.9, PT, 6.3]);
      want('hypoF', () => dashRect(W - 0.25, D - 0.25, INKC, 0.1), [-XS, PT + 0.01, -ZS]);
    }
  }
  // 两个进程对照：CPU、GPU 两块台面各分上下两行，上 = rank 0（橙色小人），下 = rank 1（蓝色小人）
  const CMPZ = [5.0, 8.15];
  function buildCmp(s, want) {
    [0, 1].forEach((r) => {
      const zc = CMPZ[r], col = r === 0 ? CALL : R1, mine = r === 0 ? CALL : GOLD;
      want('cmpman' + r, () => person(col), [-6.15, PT, zc]);
      want('cmpcap' + r, () => plate(['rank ' + r + '：整份读进来', 'chunk(2, 0)[' + r + ']', '→ ' + (r ? '后' : '前') + '一半'], 3.6, 1.9, LGREY, { h: 0.1 }), [-3.8, PT, zc]);
      const x = CR - SC / 2;
      want('cmpc0' + r, () => segBox(SC, S, r === 0 ? mine : GREY), [x, PT, zc - S / 2]);
      want('cmpc1' + r, () => segBox(SC, S, r === 1 ? PAP : GREY), [x, PT, zc + S / 2]);
      want('cmpcut' + r, () => cutLine(SC + 0.3, true), [x, PT, zc]);
      want('cmpgq' + r, () => segBox(GW, S, mine), [GX0 + GW / 2, PT, zc - S / 2]);
      want('cmpgk' + r, () => segBox(GW, S / 2, r === 0 ? 'ghost' : GOLD), [GX0 + GW / 2, PT, zc + S / 4]);
      want('cmpgv' + r, () => segBox(GW, S / 2, r === 0 ? 'ghost' : GOLD), [GX0 + GW / 2, PT, zc + S * 3 / 4]);
      want('cmplab' + r, () => plate(['GPU ' + r + ' · qkv_proj 的 [0, 1024)', '← 原 q_proj 第 ' + (r ? '1024–2047' : '0–1023') + ' 行'], GLAB_W, 1.3, LGREY, { h: 0.1 }), [GLAB_X, PT, zc - S / 2]);
      arr(want, 'cmparr' + r, [CR + 0.05, Y, zc + (r ? S / 2 : -S / 2)], [GX0 - 0.03, Y, zc - S / 2], r === 0 ? CALL : DGREY);
    });
  }
  function arr(want, key, a, b, col = INKC) {
    want(key + '|' + col + '|' + a.join(',') + '|' + b.join(','), () => {
      const g = new T3.Group();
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
      root.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点、视野（布局坐标 → 场景坐标）
  const top = (x, z, dy = 0.14) => [x + XS, PT + dy, z + ZS];
  const V = (x0, z0, x1, z1) => [x0 + XS, z0 + ZS, x1 + XS, z1 + ZS];
  const diskAt = (t) => top(DX, diskZ[t]), plAt = (t) => top(PN_X, plZ[t]), ldAt = (t) => top(PL_X, plZ[t]);
  const rowAt = (i, x = KEY_X) => top(x, rowZ(i)), resAt = (i) => top(RES_X, rowZ(i), 0.16);
  const preAt = (z) => top(PRE_X0 + PRE_W / 2, z), midAt = (z) => top(PRE_X0 + 0.8, z), varAt = (z) => top(VX1 - 1.4, z);
  const cHalfAt = (len) => top(CR - SC / 2, MZ + len * 3 / 4, 0.18), cLabAt = (z) => top(CLAB_X, z);
  const gSegAt = (g, id) => { const [z0, len] = segAt(g, id); return top(GX0 + GW / 2, z0 + len / 2, 0.16); };
  const calcGAt = (g) => top(GLAB_X, GPUD[g].calcZ, 0.16), calcCAt = (c) => top(-3.6, CPUD[c].calcZ, 0.16);
  const manAt = (x) => top(x, SZ, 0.9), elseAt = top(ELSE_X, EXZ), brkAt = top(BRK_X, EXZ);
  const V_LOOPTOP = V(-6.7, -8.0, 5.4, -2.9), V_LOOPROWS = V(-6.7, -8.0, 5.4, -1.6);
  const V_FRONT = V(-5.8, 3.0, 8.2, 9.8), V_FRONT_Q = V(-5.8, 3.0, 8.2, 8.8);

  // ── 每一步的底子
  const GOT1 = ['q'], GOT3 = ['q', 'k', 'v'], GOT5 = ['q', 'k', 'v', 'gate', 'up'];
  const GOT7 = [...GOT5, 'o', 'down'], GOT8 = [...GOT7, 'embed'], GOT10 = [...GOT8, 'iln', 'qn'];
  const Q_LOOP = { fn: ['load'], tab: 1, forOn: 1, disk: 'q', wn: 'q', k: 0, hit: 0, vs: ['qkv_proj', '"q"'], pn: 'q' };
  const Q_LOAD = { ...Q_LOOP, param: 'qkv', wl: 'QKVParallelLinear', fn: ['qkv', '"q"'], cpu: 'q', gpu: 'qkv' };
  const Q_PD = '第 [0, 1024) 行 · (1024, 1024)', Q_HALF = '(1024, 1024) 后一半';

  const steps = [
    { title: '开机：空模型已在 GPU 1',
      text: '蓝色小人是 rank 1 进程（开机时 spawn 出来的第二个进程）的主线程。ModelRunner 先把默认设备设成 GPU，再建 Qwen3：每个参数一出生就在 GPU 1 上，而且已经是每卡一半的形状——比如 qkv_proj 是 (2048, 1024)，不是两卡合起来的 (4096, 1024)。但里面还是空的（torch.empty 只占位，内容是残值）。接着调 load_model，把磁盘上的数填进去。',
      code: ['nanovllm/engine/model_runner.py', 30, 32],
      state: { fn: ['load'] },
      notes: [
        { at: plAt('qkv'), title: '每卡一半的形状', text: '每卡 8 个注意力头、4 个 KV 头：q 1024 行 + k、v 各 512 行 = 2048 行。虚线边 = 还空着。' },
        { at: diskAt('q'), title: '磁盘上是整份', text: '文件里每个张量都是完整大小。两个进程读的是同一个文件。' },
        { at: manAt(MAN_LOAD), title: 'rank 1 的主线程', text: '它在自己的进程里跑 load_model；rank 0 同时在做同样的事（倒数第二步对照）。' },
      ] },
    { title: '拿到拆装表',
      text: 'load_model 先向模型要拆装表 packed_modules_mapping（模型没有就用空表）。为什么要它：文件里 q、k、v 是三个分开的张量，nano-vllm 却把三者拼成一个 qkv_proj 参数，一次矩阵乘就算出 q、k、v；gate、up 拼成 gate_up_proj 也是这个道理。表的每一行说：名字里有左边这一段，就换成中间那段，再告诉装载函数这是哪一片。',
      code: ['nanovllm/utils/loader.py', 12, 13],
      view: V(-6.7, -4.9, 5.4, 0.2),
      state: { fn: ['load'], tab: 1 },
      notes: [
        { at: rowAt(0, V_X), title: '三片拼成一个', text: 'q_proj、k_proj、v_proj 都换成 qkv_proj；"q"/"k"/"v" 说明放进哪一段。表写在 qwen3.py:187-193。' },
        { at: rowAt(3, SH_X), title: '分片号也可以是数', text: 'gate 是第 0 片，up 是第 1 片。' },
      ] },
    { title: '打开文件，取第一个名字',
      text: 'glob 找出目录里所有 *.safetensors——Qwen3-0.6B 只有一个 model.safetensors【外部】。safe_open 以 CPU 方式打开：先只读文件头里的目录（张量名、形状、位置），数据等 get_tensor 时才读【外部：safetensors 的行为】。外层 for 逐个取名字。本场景按讲解顺序挑张量，先看 q_proj；文件里的实际顺序不影响结果，因为每个张量写进的是互不重叠的一段。',
      code: ['nanovllm/utils/loader.py', 14, 16],
      view: V(-12.4, -8.0, 0.0, -3.0),
      state: { fn: ['load'], tab: 1, disk: 'q', diskHot: 1, wn: 'q', wnHot: 1 },
      notes: [
        { at: diskAt('q'), title: '当前这一个', text: 'for weight_name in f.keys()：文件里有的名字逐个过一遍。' },
        { at: preAt(WZ1), title: 'weight_name', text: '完整的名字：model.layers.0.self_attn.q_proj.weight，折成两行印。' },
      ] },
    { title: '第 1 个键：q_proj 在名字里',
      text: '进内层 for：k 依次取拆装表的键，先取 "q_proj"。if k in weight_name 判断的是"k 是不是名字里的一段"（字符串的子串判断），不是"相等"。名字中间正好有 q_proj，条件成立。',
      code: ['nanovllm/utils/loader.py', 17, 18],
      view: V_LOOPTOP,
      state: { fn: ['load'], tab: 1, forOn: 1, disk: 'q', wn: 'q', wnMid: 'hot', k: 0, kHot: 1, res: { 0: '在名字里 → 进 if' } },
      notes: [
        { at: top(LANE_X, rowZ(0)), title: 'k = "q_proj"', text: '内层循环变量：这一轮拿来比的键。' },
        { at: midAt(WZ2), title: '对上的一段', text: '名字里有 q_proj 这一段。' },
        { at: resAt(0), title: '判断结果', text: '成立，进 if。' },
      ] },
    { title: '取出 v、shard_id，改名',
      text: '条件成立，从表里取出这一行：v = "qkv_proj"，shard_id = "q"。再用 replace 把名字里的 q_proj 换成 qkv_proj，得到 param_name = model.layers.0.self_attn.qkv_proj.weight——这才是模型里真有的参数名。',
      code: ['nanovllm/utils/loader.py', 19, 20],
      view: V_LOOPTOP,
      state: { ...Q_LOOP, vsHot: 1, pnHot: 1 },
      notes: [
        { at: varAt(WZ1), title: 'v = "qkv_proj"', text: '要换成的那一段。' },
        { at: varAt(WZ2), title: 'shard_id = "q"', text: '告诉装载函数：这是 qkv 里的 q 那一片。' },
        { at: midAt(PZ2), title: '只换这一段', text: '前缀和 .weight 原样留着。' },
      ] },
    { title: '按名字找到参数和装载函数',
      text: 'model.get_parameter(param_name) 按名字在模型里找到这个参数：GPU 1 上的 qkv_proj.weight，(2048, 1024)，还空着。再取它身上挂的 weight_loader：建层时 QKVParallelLinear 把自己的 weight_loader 方法挂到了参数上（linear.py:26）。所以每个参数自带"该怎么切"的函数，load_model 不用管层是哪一种。',
      code: ['nanovllm/utils/loader.py', 21, 22],
      view: V(-0.2, -8.0, 13.4, -3.2),
      state: { ...Q_LOOP, param: 'qkv', pHot: 1, wl: 'QKVParallelLinear', ldHot: 1 },
      notes: [
        { at: plAt('qkv'), title: 'param 指着它', text: '按全名找到的参数对象，在 GPU 1 上，还空着。' },
        { at: ldAt('qkv'), title: '参数自带装载函数', text: 'QKVParallelLinear 建层时挂上的；weight_loader 拿到的就是它。' },
      ] },
    { title: '整份读进 CPU',
      text: 'f.get_tensor(weight_name) 把 q_proj 整份读进 CPU 内存，就是变量 loaded_weight：(2048, 1024)，16 个头的 q 全在里面，bf16 下 4 MiB。rank 1 只要其中一半，但读的是整份。然后连同 param 和分片号 "q" 一起交给 weight_loader：小人走进装载函数。',
      code: ['nanovllm/utils/loader.py', 23, 23],
      view: V(-5.8, 1.6, 8.2, 7.8),
      state: { ...Q_LOAD, diskHot: 1, cpuHot: 1 },
      notes: [
        { at: top(CR - SC / 2, MZ + S, 0.18), title: '整份', text: 'loaded_weight：16 个头 × 128 = 2048 行，每行 1024 个数。' },
        { at: manAt(MAN_FN), title: '进到装载函数', text: '左边 load_model 还没返回，正等着它。' },
        { at: gSegAt('qkv', 'k'), title: 'param 还空着', text: '三段都是虚线边。' },
      ] },
    { title: '定目的地：q 段 [0, 1024)',
      text: '装载函数先算 param 里哪一段归 q：本卡 8 个头 × 每头 128 = 1024 行，从第 0 行起。param_data = param.data.narrow(0, 0, 1024)，就是 qkv 的第 [0, 1024) 行；k、v 两个分支这次不走。narrow 只是"指着这一段"，不复制。',
      code: ['nanovllm/layers/linear.py', 114, 126],
      view: V(0.8, 1.6, 8.2, 8.8),
      state: { ...Q_LOAD, gWin: 'q', pdata: Q_PD, calcG: ['shard_size = 8 头 × 128 = 1024', 'shard_offset = 0'] },
      notes: [
        { at: calcGAt('qkv'), title: '这一段多大、从哪起', text: 'q 在最前，k、v 跟在后面（前向时 qwen3.py:78 也按这个顺序拆开）。' },
        { at: gSegAt('qkv', 'q'), title: 'param_data', text: '指着这 1024 行的视图，写它就是写 param。' },
      ] },
    { title: 'chunk：rank 1 取后一半',
      text: 'loaded_weight.chunk(2, 0) 把整份 q_proj 按行切成两半，[self.tp_rank] 选第几半。rank 1 的 tp_rank 是 1，取后一半：原第 1024–2047 行，也就是第 8–15 个头的 q。前一半归 rank 0，这里不用。变量 loaded_weight 从此指着这一半 (1024, 1024)；chunk 也只是视图，不复制。',
      code: ['nanovllm/layers/linear.py', 127, 127],
      view: V(-5.8, 3.0, 2.8, 8.8),
      state: { ...Q_LOAD, cut: 1, cpuHalfHot: 1, cpuVal: Q_HALF, gWin: 'q', pdata: Q_PD, calcC: ['chunk(2, 0)：按行切成两半', '[tp_rank] = [1] → 后一半'] },
      notes: [
        { at: cHalfAt(2 * S), title: '后一半归 rank 1', text: '原第 1024–2047 行 = 第 8–15 个头。' },
        { at: top(CR - SC / 2, MZ + S / 2, 0.18), title: '前一半归 rank 0', text: '读进来了，但 rank 1 不拷它。' },
        { at: calcCAt('q'), title: '切法', text: 'tp_rank 是建层时记下的：本进程是第几卡（linear.py:23）。' },
      ] },
    { title: 'copy_：写进 GPU 1',
      text: 'param_data.copy_(loaded_weight)：把这 1024 行从 CPU 拷到 GPU 1，正好填满 qkv 的 [0, 1024)。橙色 = 这一步写的；下一步起它是金色：装定了，之后不再变。k、v 两段还空着，等后面两个张量。',
      code: ['nanovllm/layers/linear.py', 128, 128],
      view: V_FRONT_Q,
      state: { ...Q_LOAD, cut: 1, cpuHalfHot: 1, cpuVal: Q_HALF, gWin: 'q', pdata: Q_PD, gHot: 'q', copy: 1 },
      notes: [
        { at: gSegAt('qkv', 'q'), title: 'q 段写满了', text: '两边都是 (1024, 1024)，形状对得上才能 copy_。' },
        { at: gSegAt('qkv', 'v'), title: 'k、v 还空着', text: '要等 k_proj、v_proj 两个张量。' },
      ] },
    { title: 'break：跳出内层 for',
      text: '装载函数返回，回到 load_model，执行 break：直接跳出内层 for，剩下 4 个键不再试。关键在 else 的位置：它和 for 对齐，挂在 for 上，不挂在 if 上。for…else 的意思是"循环没被 break 打断才走 else"，所以这里 else 也一并跳过。外层 for 接着取下一个名字。',
      code: ['nanovllm/utils/loader.py', 24, 25],
      view: V(-6.7, -4.8, 5.4, 2.8),
      state: { ...Q_LOOP, got: GOT1, exit: 'break', exitHot: 1 },
      notes: [
        { at: brkAt, title: 'break', text: '从对上的那一行直接出去。' },
        { at: elseAt, title: '这次不走 else', text: 'else 和 for 同一缩进，左边的竖条把它连在 for 上。' },
        { at: manAt(MAN_LOAD), title: '回到 load_model', text: '装载函数已经返回。' },
      ] },
    { title: 'k_proj：第 1 个键不在',
      text: '下一个名字 model.layers.0.self_attn.k_proj.weight。内层 for 从头来：k = "q_proj"，名字里没有这一段，条件不成立，这一轮什么都不做，接着取下一个 k。',
      code: ['nanovllm/utils/loader.py', 17, 18],
      view: V_LOOPROWS,
      state: { fn: ['load'], tab: 1, forOn: 1, disk: 'k', diskDone: ['q'], wn: 'k', wnHot: 1, k: 0, kHot: 1, res: { 0: '不在 → 试下一个 k' }, got: GOT1 },
      notes: [
        { at: midAt(WZ2), title: '新的名字', text: '中段是 k_proj。' },
        { at: resAt(0), title: '判断结果', text: '"q_proj" 不是它的一段。' },
      ] },
    { title: '第 2 个键：k_proj 对上',
      text: 'k = "k_proj"：在名字里，进 if。取出 v = "qkv_proj"、shard_id = "k"，改名后还是 qkv_proj.weight——三个文件张量装进同一个参数。找到的 param 和 weight_loader 也都和 q 那次一样。',
      code: ['nanovllm/utils/loader.py', 17, 22],
      view: V_LOOPROWS,
      state: { fn: ['load'], tab: 1, forOn: 1, disk: 'k', diskDone: ['q'], wn: 'k', wnMid: 'hot', k: 1, kHot: 1, tried: [0], hit: 1, vs: ['qkv_proj', '"k"'], vsHot: 1, pn: 'k', pnHot: 1, res: { 1: '在名字里 → 进 if' }, got: GOT1 },
      notes: [
        { at: top(LANE_X, rowZ(1)), title: 'k = "k_proj"', text: '浅橙那一行是上一轮试过的。' },
        { at: varAt(WZ2), title: 'shard_id = "k"', text: '这次写 qkv 里的 k 那一段。' },
      ] },
    { title: 'k 段：[1024, 1536)',
      text: '照 q 的样子：get_tensor 读出整份 k_proj (1024, 1024)。装载函数走 k 分支：本卡 4 个 KV 头 × 128 = 512 行，从第 1024 行起（紧跟 q 段）。chunk(2, 0)[1] 取后一半——原第 512–1023 行——拷进 [1024, 1536)。k 只有 q 的一半，因为 KV 头只有 8 个（注意力头 16 个）。v_proj 同理：第 3 个键对上，装进 [1536, 2048)。',
      code: ['nanovllm/layers/linear.py', 120, 128],
      view: V_FRONT_Q,
      state: { ...Q_LOAD, disk: 'k', diskHot: 1, diskDone: ['q'], wn: 'k', k: 1, hit: 1, vs: ['qkv_proj', '"k"'], pn: 'k', fn: ['qkv', '"k"'], cpu: 'k', cut: 1, cpuHalfHot: 1, cpuVal: '(512, 1024) 后一半', gHot: 'k', gWin: 'k', pdata: '第 [1024, 1536) 行 · (512, 1024)', copy: 1, got: GOT1, calcG: ['shard_size = 4 头 × 128 = 512', 'shard_offset = 8 × 128 = 1024'] },
      notes: [
        { at: calcGAt('qkv'), title: '目的地', text: 'k 段在 q 段之后，只有 512 行。' },
        { at: cHalfAt(S), title: '后一半', text: '原第 512–1023 行 = 第 4–7 个 KV 头。' },
      ] },
    { title: 'gate_proj：第 4 个键',
      text: 'v_proj 已照 k 的样子装好，qkv_proj 齐了（参数表里变金）。下一个 mlp.gate_proj.weight：内层 for 试过 q_proj、k_proj、v_proj 都不在，第 4 个键 gate_proj 对上 → gate_up_proj，分片 0。MergedColumnParallelLinear 的装载：shard_offset = 0，shard_size = 3072 // 2 = 1536；整份 gate (3072, 1024) 取后一半，拷进 [0, 1536)。下一个 up_proj 同理：第 5 个键、分片 1，装进 [1536, 3072)。',
      code: ['nanovllm/layers/linear.py', 87, 93],
      view: V_FRONT,
      state: { fn: ['merged', '0'], cpu: 'gate', cut: 1, cpuHalfHot: 1, cpuVal: '(1536, 1024) 后一半', gpu: 'gu', gHot: 'gate', gWin: 'gate', pdata: '第 [0, 1536) 行 · (1536, 1024)', copy: 1, got: GOT3, calcG: ['shard_offset = sum([]) // 2 = 0', 'shard_size = 3072 // 2 = 1536'] },
      notes: [
        { at: calcGAt('gu'), title: '按分片号算位置', text: 'output_sizes = [3072, 3072]：分片 0 从 0 起，分片 1 从 3072 // 2 = 1536 起。' },
        { at: cHalfAt(3 * S), title: '后一半', text: '原第 1536–3071 行。' },
        { at: gSegAt('gu', 'up'), title: 'up 段', text: '下一个张量 up_proj 填这里。' },
      ] },
    { title: 'o_proj：5 个键都不在',
      text: 'up_proj 也装好了，gate_up_proj 齐了。下一个 self_attn.o_proj.weight：内层 for 把 5 个键挨个试完，没有一个是它名字里的一段——o_proj 不用拼，模型里也叫这个名字。for 正常走完、一次 break 都没发生，于是进 else。这就是 for…else 的用处：不用另设一个"找到没有"的标记。',
      code: ['nanovllm/utils/loader.py', 17, 25],
      view: V(-6.7, -8.0, 5.4, 1.6),
      state: { fn: ['load'], tab: 1, forOn: 1, disk: 'o', diskDone: ['q', 'k', 'v', 'gate', 'up'], wn: 'o', wnHot: 1, k: 4, kHot: 1, tried: [0, 1, 2, 3], res: { 0: '不在', 1: '不在', 2: '不在', 3: '不在', 4: '不在 → 循环走完' }, exit: 'else', exitHot: 1, got: GOT5 },
      notes: [
        { at: resAt(4), title: '最后一个键也不在', text: 'k 停在 up_proj，循环自然结束。' },
        { at: elseAt, title: '进 else', text: '没被 break 打断过，else 才执行。' },
        { at: top(BAR_X, -1.5), title: 'else 挂在 for 上', text: 'loader.py 第 25 行的 else 和第 17 行的 for 同一缩进。' },
      ] },
    { title: 'else：按原名找参数',
      text: 'else 里不改名，直接 get_parameter(weight_name)：模型里就有 o_proj.weight，(1024, 1024)。getattr 的第三个参数是默认值——参数上挂了 weight_loader 就用它，没挂就用 default_weight_loader。o_proj 是 RowParallelLinear，挂了自己的。这里调用时只传两个参数，没有分片号。',
      code: ['nanovllm/utils/loader.py', 26, 28],
      view: V(-0.2, -8.0, 13.4, -2.0),
      state: { fn: ['load'], tab: 1, forOn: 1, disk: 'o', diskDone: ['q', 'k', 'v', 'gate', 'up'], wn: 'o', k: 4, exit: 'else', got: GOT5, param: 'o', pHot: 1, wl: 'RowParallelLinear', ldHot: 1 },
      notes: [
        { at: plAt('o'), title: '原名就找得到', text: 'param 指着 o_proj.weight，还空着。' },
        { at: ldAt('o'), title: '它自己的装载函数', text: 'RowParallelLinear 建层时挂上的。' },
      ] },
    { title: 'o_proj：取后一半的列',
      text: 'RowParallelLinear 沿第 1 维（列）切：shard_size = 1024，start = tp_rank × 1024 = 1024，narrow(1, 1024, 1024) 取原第 1024–2047 列，整块拷进本卡的 o_proj。为什么切列：o_proj 的输入是 16 个头的输出首尾拼成的 2048 维，rank 1 只算第 8–15 个头，用得上的只有和它们相乘的那 1024 列。down_proj 同理，取第 1536–3071 列。',
      code: ['nanovllm/layers/linear.py', 142, 150],
      view: V(-5.8, 3.0, 8.2, 9.0),
      state: { fn: ['row'], cpu: 'o', cut: 1, cpuHalfHot: 1, cpuVal: '(1024, 1024) 右半', gpu: 'o', gHot: 'o', copy: 1, got: GOT5, calcC: ['tp_dim = 1：按列切', 'start = 1 × 1024'] },
      notes: [
        { at: top(CR - SC / 2, MZ + S / 2, 0.18), title: '右半的列', text: '和第 8–15 个头的输出相乘的那些列。' },
        { at: gSegAt('o', 'o'), title: '整块都是', text: '本卡的 o_proj 是 (1024, 1024)，一次写满，不用 narrow 目的地。' },
      ] },
    { title: '词嵌入：后半张词表',
      text: 'model.embed_tokens.weight (151936, 1024) 也走 else。VocabParallelEmbedding 的装载按行切：shard_size = 75968，start = 1 × 75968，取第 75968–151935 行——词表后一半的词向量，正好是本卡查表时负责的那些 token。参数表里的 lm_head 会一起变金，原因后面单独讲。',
      code: ['nanovllm/layers/embed_head.py', 27, 32],
      view: V_FRONT,
      state: { fn: ['vocab'], cpu: 'embed', cut: 1, cpuHalfHot: 1, cpuVal: '(75968, 1024) 后一半', gpu: 'embed', gHot: 'embed', copy: 1, got: GOT7, calcC: ['shard_size = 75968', 'start = 1 × 75968'] },
      notes: [
        { at: cHalfAt(3 * S), title: '后半张词表', text: 'token 号 75968–151935 的词向量。' },
        { at: gSegAt('embed', 'embed'), title: '本卡的词嵌入', text: '(75968, 1024)。号不在这段的 token，查表时由 rank 0 那边给出。' },
      ] },
    { title: 'norm：整份照抄',
      text: 'model.layers.0.input_layernorm.weight 只有 1024 个数。走 else 后，getattr 在参数上找不到 weight_loader（RMSNorm 的参数是普通的 nn.Parameter），就用默认值 default_weight_loader：不切，整份 copy_，两张卡各存一份一样的。q_norm、k_norm、post_attention_layernorm、model.norm 都是这样。',
      code: ['nanovllm/utils/loader.py', 8, 9],
      view: V(-5.0, 1.6, 8.2, 6.6),
      state: { fn: ['default'], cpu: 'iln', cpuHot: 1, gpu: 'iln', gHot: 'iln', copy: 1, got: GOT8 },
      notes: [
        { at: top(CR - SC / 2, MZ + 0.2, 0.18), title: '不切', text: '1024 个数整份拷过去。' },
        { at: manAt(MAN_FN), title: '默认的装载函数', text: 'getattr(param, "weight_loader", default_weight_loader) 的第三个参数（loader.py:27）。' },
      ] },
    { title: 'lm_head：和词嵌入同一块',
      text: 'lm_head 没有单独装：建模型时（装载之前）就执行了 lm_head.weight.data = embed_tokens.weight.data，两个参数共用同一块显存，前提是 config 的 tie_word_embeddings 为真（0.6B 是真【外部】）。所以装好词嵌入，lm_head 也就有了。文件里有没有单独的 lm_head.weight，源码没说；有的话会走 else 按原名装，写的还是这同一块【推断】。',
      code: ['nanovllm/models/qwen3.py', 201, 203],
      view: V(5.6, -8.0, 13.4, -2.6),
      state: { fn: ['load'], got: GOT10, lmLink: 1 },
      notes: [
        { at: plAt('lm'), title: '指向同一块数据', text: '不是复制：改其中一个，另一个也变。' },
        { at: plAt('embed'), title: '只装了这一个', text: '上一步拷进来的后半张词表。' },
      ] },
    { title: '对照 rank 0：留前一半',
      text: '同一时刻，rank 0 进程（你的进程）的主线程跑的是同一份 load_model，逐行一样，只差 tp_rank = 0：chunk 取 [0]，前一半；narrow 的起点是 0。所以 rank 0 拿 q_proj 的第 0–1023 行、o_proj 的第 0–1023 列、词表的 [0, 75968)；norm 一样整份。两个进程各自把整份张量读进自己的内存再切，所以文件被读了两遍【推断】。',
      code: ['nanovllm/layers/linear.py', 126, 128],
      view: V(-6.7, 3.0, 8.2, 9.8),
      state: { cmp: 1, got: GOT10 },
      notes: [
        { at: top(CR - SC / 2, CMPZ[0] - S / 2, 0.18), title: 'rank 0：前一半', text: '橙色 = 它这一步在读、在写的。' },
        { at: top(GX0 + GW / 2, CMPZ[1] - S / 2, 0.18), title: 'rank 1：后一半', text: '金色 = 前面已经装好的。' },
        { at: top(-3.8, CMPZ[1]), title: '各读一遍整份', text: '两边都是 get_tensor 读整份再切；源码没用只读一部分的办法。' },
      ] },
    { title: '假设：文件里少了一个',
      text: '假设（本例没有这件事）：文件里没有 q_norm.weight。load_model 只遍历文件里有的名字（第 16 行），从不反过来核对模型的参数是不是都装到了：q_norm 就一直留着 torch.empty 时的残值，函数照常返回、不报错。源码里没有这一步检查。',
      code: ['nanovllm/utils/loader.py', 14, 16],
      view: V(5.6, -5.0, 13.4, 9.8),
      state: { banner: 'hypo', got: GOT10, diskGone: 'qn' },
      notes: [
        { at: plAt('qn'), title: '一直空着', text: '虚线边 = 没装上。没有任何地方报错。' },
        { at: top(10.9, 3.3), title: '这是假设', text: '虚线框 = 假设。真实的 Qwen3-0.6B 文件里有 q_norm。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: 'rank 1 只装自己那一半',
    intro: '开机时两个进程各建一份"半宽"的 Qwen3，再从磁盘装权重；装完回到 ModelRunner，接着预热、切 KV 块。这里跟着 rank 1（第二个进程）的主线程走一遍 load_model：磁盘上每个张量都是整份，它要按名字找到模型里对应的参数，只把属于本卡的那一半拷上 GPU 1。数据是 Qwen3-0.6B 真实的张量名和形状（来自模型文件，不在本仓库）、两卡切分。本场景约定：矩阵的行数、列数都按比例画（词表太长，不按比例），上面的细横线示意一行一行；金色 = 已经装进 GPU、之后不再变的权重。',
    steps, set,
  };
}
