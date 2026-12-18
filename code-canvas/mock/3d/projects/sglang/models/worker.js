// worker · 模型执行（TpModelWorker → ModelRunner）—— 比喻：一个三岔的"选路口"。
// 左边进来一张 ForwardBatch 卡，中间一台转盘的指针拨到三条路之一，右边三条并排的路：
//   后：decode 图——三盘录好的图（批大小 1、2、4），挑"不小于批大小的最小一盘"抽出来回放
//   中：prefill 分段图——三段录好的图之间夹着两处断点（注意力在断点现算），前面一排 16 个 token 位，凑到档位
//   前：即时执行——两种图都用不上时，一个个算子直接跑
//
// 部件 → 源码（路径从仓库根算）
//   ForwardBatch 卡、上面的"条"   ForwardBatch.init_new：python/sglang/srt/managers/tp_worker.py:736-743；
//                                 positions：decode = seq_lens − 1（model_executor/forward_batch_info.py:1326-1328），
//                                 prefill = 每条 arange(prefix, prefix+extend)（:2709-2723）
//   转盘 + 指针（三选一的顺序）    先看 decode 图能否回放 model_executor/model_runner.py:2440-2444, 2461-2466；
//                                 再看 prefill 分段图 :2485-2509；都不行就即时执行 :2511-2514
//   decode 路的三盘图 1 / 2 / 4    批大小表被截到 req_to_token 的行数（base_cuda_graph_runner.py:88-125），
//                                 4 行【假设】下只录 [1, 2, 4]【假设下推断】；挑盘：decode_cuda_graph_runner.py:1801
//   分段图的段与断点               线性层等按档位回放，注意力在断点处即时算、只算真 token（layers/radix_attention.py:202-227, 273）
//   16 个 token 位 + 4/8/12/16    prefill 档位 [4, 8, 12, …]（arg_groups/cuda_graph_hook.py:587）；向上凑、补齐不许超过 2 倍
//                                 （prefill_cuda_graph_runner.py:1675-1686）。真 token 数取自 story.md 7.6：桶 12 = A·P 的 10 个，
//                                 桶 4 = BC·P 的 4 个（契约只下发 bucket，真 token 数由此推出）
//   读权重的三块板（mode 'load'）  ModelRunner.initialize → load_model：model_executor/model_runner.py:878-879
//
// 状态 { on, mode: ''|'load'|'prefill'|'decode', bs: 0..2, bucket: 0|4|12, real: 这次 prefill 真正有几个 token（≤ bucket）}
//   mode ''        路口空着：卡上没有条，指针中性色、指着中间
//   mode 'load'    卡换成三块"权重"板（蓝 = 正在读），三条路调淡（图还没录）
//   mode 'prefill' 指针拨到分段图，那条路亮蓝；token 位前 real 个实蓝、补齐的半透明蓝；路牌写"凑到 N"
//   mode 'decode'  指针拨到 decode 图，挑中的那盘抽出来、涂蓝；路牌写"批 N → 图 M"
//   bs             卡上亮几条
//   on false       整体半透明 + 虚线外框（还没建好），名字照样看得见
export const demo = [
  { mode: '', bs: 0, bucket: 0 },
  { mode: 'load' },
  { mode: 'prefill', bs: 1, bucket: 12, real: 10 },
  { mode: 'decode', bs: 1, bucket: 0 },
  { mode: 'prefill', bs: 2, bucket: 4, real: 4 },
  { mode: 'decode', bs: 2 },
  { on: false },
];

const PAPER = '#fffaf0', STEEL = '#ced4da', IRON = '#868e96';
const DECODE_BS = [1, 2, 4];               // 4 行【假设】下的 decode 批大小表
const CELLS = 16;                          // 画出的 token 位：档位 4、8、12、16

export default function worker(K, opts) {
  const { w, d, color, label, sub } = opts;
  const T = K.THREE, group = new T.Group();
  const HOT = opts.threads.sched;
  const W = w / 2, D = d / 2, BH = 0.12;
  const all = [];                                       // on:false 时一起调淡
  const put = (o, x, y, z, parent = group) => { parent.add(K.at(o, x, y, z)); if (o.isMesh && o.userData.base === undefined) all.push(o); return o; };   // 丝印不进 all：改它的透明会把空白处画成黑

  // 底座
  put(K.box(w, BH, d, K.shade(color, 0.62), 0.14), 0, 0, 0);

  // 三条路（z 从后到前）
  const xL0 = -0.86, xL1 = W - 0.06, xObj = 0.22, pX = (xL0 + xObj) / 2, pW = xObj - xL0 - 0.12;   // 路的起止；路牌在前段，东西摆在 [xObj, xL1]
  const lanes = {
    decode: { z: -1.72, dz: 1.02 },
    prefill: { z: -0.36, dz: 1.5 },
    eager: { z: 0.92, dz: 0.7 },
  };
  const laneStuff = { decode: [], prefill: [], eager: [] };
  const silkCache = {};
  const silkOf = (key, mk) => silkCache[key] || (silkCache[key] = mk());
  for (const [k, L] of Object.entries(lanes)) {
    L.strip = put(K.box(xL1 - xL0, 0.03, L.dz, K.shade(color, 1.55), 0.06), (xL0 + xL1) / 2, BH, L.z);
    L.plate = put(K.box(pW, 0.05, L.dz - 0.12, PAPER, 0.05), pX, BH + 0.03, L.z);
    L.holder = new T.Group();
    group.add(K.at(L.holder, pX, BH + 0.082, L.z));
    L.text = null;
  }
  const plateText = (L, title, line2) => {
    const key = title + '|' + line2;
    if (L.text === key) return;
    L.holder.clear();
    L.holder.add(silkOf('p' + key + L.dz, () => K.silk(title, pW - 0.04, L.dz - 0.16, { sub: line2 || undefined })));
    L.text = key;
  };

  // decode 路：三盘录好的图
  const cas = DECODE_BS.map((b, i) => {
    const g = new T.Group(), x = xObj + 0.38 + i * 0.73;
    const body = K.box(0.6, 0.42, 0.76, color, 0.06);
    const tile = K.box(0.46, 0.02, 0.56, PAPER, 0.04, { edges: false });
    g.add(body, K.at(tile, 0, 0.42, 0), K.at(K.silk(String(b), 0.44, 0.52), 0, 0.445, 0));
    all.push(body, tile);
    group.add(K.at(g, x, BH + 0.03, lanes.decode.z));
    laneStuff.decode.push(body, tile);
    return { g, body, b, x };
  });

  // prefill 路：段 / 断点 / 段 / 断点 / 段（后半），16 个 token 位（前半）
  const zSeg = lanes.prefill.z - 0.3, zCell = lanes.prefill.z + 0.28;
  const segW = 0.5, brkW = 0.26, gap = 0.055;
  let sx = xObj;
  const segs = [];
  for (let i = 0; i < 5; i++) {
    const isBrk = i % 2 === 1, sw = isBrk ? brkW : segW;
    const m = isBrk ? K.box(sw, 0.1, 0.4, PAPER, 0.04) : K.box(sw, 0.18, 0.5, color, 0.04);
    put(m, sx + sw / 2, BH + 0.03, zSeg);
    laneStuff.prefill.push(m);
    segs.push({ m, isBrk, x: sx + sw / 2 });
    sx += sw + gap;
  }
  const cx0 = xObj, cx1 = xL1 - 0.05, pitch = (cx1 - cx0) / CELLS;
  const cellX = (i) => cx0 + pitch * (i + 0.5);
  const cells = [];
  for (let i = 0; i < CELLS; i++) {
    const m = put(K.box(pitch - 0.03, 0.06, 0.34, PAPER, 0.015), cellX(i), BH + 0.03, zCell);
    cells.push(m); laneStuff.prefill.push(m);
  }
  [4, 8, 12, 16].forEach((n) => {                        // 档位刻度：竖杆 + 数字
    const x = cx0 + pitch * n - (n === 16 ? 0.012 : 0);
    const post = put(K.box(0.03, 0.16, 0.4, IRON, 0.01, { edges: false }), x, BH + 0.03, zCell);
    laneStuff.prefill.push(post);
    put(K.silk(String(n), 0.4, 0.26), x - (n === 16 ? 0.14 : 0), BH + 0.035, zCell + 0.36);
  });

  // 即时执行路：四个分开的小算子块
  for (let i = 0; i < 4; i++) {
    const m = put(K.box(0.3, 0.14, 0.34, STEEL, 0.04), xObj + 0.3 + i * 0.55, BH + 0.03, lanes.eager.z);
    laneStuff.eager.push(m);
  }

  // 转盘 + 指针 + 通往三条路的短轨
  const hx = -1.36, hz = lanes.prefill.z, hR = 0.3;
  put(K.cyl(hR, 0.16, K.shade(color, 0.85), { seg: 32 }), hx, BH, hz);
  const hubTop = put(K.cyl(hR * 0.55, 0.03, STEEL, { seg: 24 }), hx, BH + 0.16, hz);
  const rail = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const m = K.box(len, 0.03, 0.12, STEEL, 0.03);
    const g = new T.Group(); g.add(K.at(m, len / 2, 0, 0)); all.push(m);
    g.rotation.y = Math.atan2(-(z1 - z0), x1 - x0);
    group.add(K.at(g, x0, BH, z0));
    return m;
  };
  for (const L of Object.values(lanes)) {
    const a = Math.atan2(L.z - hz, xL0 - hx);
    L.rail = rail(hx + Math.cos(a) * (hR - 0.02), hz + Math.sin(a) * (hR - 0.02), xL0 + 0.02, L.z);
  }
  const armLen = hR + 0.2;
  const arm = K.box(armLen, 0.07, 0.11, K.shade(color, 0.45), 0.03);
  const armG = new T.Group(); armG.add(K.at(arm, armLen / 2, 0, 0)); all.push(arm);
  group.add(K.at(armG, hx, BH + 0.19, hz));
  const pin = put(K.cyl(0.07, 0.1, K.shade(color, 0.45)), hx, BH + 0.19, hz);
  const angleTo = (L) => Math.atan2(-(L.z - hz), xL0 - hx);

  // 进口：ForwardBatch 卡（运行时）/ 三块权重板（读权重时）
  const kx = -2.06, kz0 = -2.3, kz1 = 1.32, kz = (kz0 + kz1) / 2, kw = 0.66;
  put(K.box(kw + 0.06, 0.05, kz1 - kz0 + 0.06, K.shade(color, 0.45), 0.06), kx, BH, kz);
  const card = put(K.box(kw, 0.05, kz1 - kz0, PAPER, 0.05), kx, BH + 0.05, kz);
  rail(kx + kw / 2, hz, hx - hR + 0.02, hz);
  const slotZ = [-0.95, 0.15];
  const slots = slotZ.map((z) => put(K.box(0.5, 0.08, 0.96, HOT, 0.05), kx, BH + 0.1, z));
  const cardSign = new T.Group();
  group.add(K.at(cardSign, kx, BH + 0.11, -1.92));
  let cardText = null;
  const signText = (t) => {
    if (cardText === t) return;
    cardSign.clear(); cardSign.add(silkOf('c' + t, () => K.silk(t, 0.62, 0.5)));
    cardText = t;
  };
  const wts = [0, 1, 2].map((i) => put(K.box(0.56, 0.09, 1.0, i === 2 ? HOT : K.shade(HOT, 1.5), 0.05), kx, BH + 0.1 + i * 0.1, -0.5));

  // 名牌（前面一整条）
  const nx0 = -W + 0.06, nx1 = 1.25, nz0 = 1.46, nz1 = D - 0.06, plateC = K.shade(color, 1.4);
  put(K.box(nx1 - nx0, 0.06, nz1 - nz0, plateC, 0.06), (nx0 + nx1) / 2, BH, (nz0 + nz1) / 2);
  if (label) put(K.silk(label, nx1 - nx0 - 0.12, nz1 - nz0 - 0.06, { sub, ink: K.inkOn(plateC) }), (nx0 + nx1) / 2, BH + 0.072, (nz0 + nz1) / 2);

  // 虚线外框（on:false 时出现）
  const dash = new T.LineSegments(new T.EdgesGeometry(K.rbox(w - 0.04, BH + 0.02, d - 0.04, 0.14), 40),
    new T.LineDashedMaterial({ color: K.shade(color, 0.4), dashSize: 0.14, gapSize: 0.09 }));
  dash.computeLineDistances();
  group.add(dash);

  // ── 状态 ──
  const setOp = (m, o) => {
    const mats = [m.material, ...m.children.filter((c) => c.isLineSegments).map((c) => c.material)];
    for (const mt of mats) { mt.transparent = o < 1; mt.opacity = o; mt.needsUpdate = true; }
    m.castShadow = o === 1;
  };
  let gen = 0, armA = angleTo(lanes.prefill);
  function set(state = {}, animate) {
    const on = state.on !== false;
    const mode = on ? (state.mode || '') : '';
    const bs = Math.max(0, Math.min(2, state.bs | 0));
    const bucket = mode === 'prefill' ? (state.bucket | 0) : 0;
    const real = Math.min(bucket, state.real ?? bucket);   // 真 token 数由状态下发，缺省 = 没补齐
    const pick = mode === 'decode' ? DECODE_BS.find((b) => b >= Math.max(1, bs)) : 0;
    const me = ++gen;

    // 先全部复位
    for (const m of all) setOp(m, 1);
    for (const L of Object.values(lanes)) { K.paint(L.strip, K.shade(color, 1.55)); K.paint(L.rail, STEEL); }
    const active = mode === 'decode' ? lanes.decode : mode === 'prefill' ? lanes.prefill : null;
    if (active) { K.paint(active.strip, K.shade(HOT, 1.55)); K.paint(active.rail, HOT); }
    K.paint(arm, active ? HOT : K.shade(color, 0.45));
    K.paint(pin, active ? HOT : K.shade(color, 0.45));
    K.paint(hubTop, mode === 'load' ? HOT : STEEL);

    // 路牌
    plateText(lanes.decode, 'decode 图', mode === 'decode' ? `批 ${bs} → 图 ${pick}` : '按批大小');
    plateText(lanes.prefill, '分段图', mode === 'prefill' ? `凑到 ${bucket}` : '按 token 档');
    plateText(lanes.eager, '即时执行', '');

    // decode 三盘
    for (const c of cas) K.paint(c.body, c.b === pick ? HOT : color);
    // prefill 的 token 位
    cells.forEach((m, i) => {
      if (i < real) { K.paint(m, HOT); }
      else if (i < bucket) { K.paint(m, HOT); setOp(m, 0.42); }
      else K.paint(m, PAPER);
    });
    for (const s of segs) if (!s.isBrk) K.paint(s.m, mode === 'prefill' ? K.shade(color, 1.0) : color);

    // 进口
    const load = mode === 'load';
    card.visible = !load;
    slots.forEach((m, i) => { m.visible = !load && i < bs; });
    wts.forEach((m) => { m.visible = load; });
    signText(load ? '读权重' : `${bs} 条`);
    armG.visible = !load;
    if (load) for (const k of Object.keys(laneStuff)) for (const m of laneStuff[k]) setOp(m, 0.35);

    // on:false
    dash.visible = !on;
    if (!on) for (const m of all) setOp(m, 0.35);

    // 指针 + 被抽出的那盘
    const target = active ? angleTo(active) : angleTo(lanes.prefill);
    const from = armA;
    armA = target;
    const lift = (k) => { for (const c of cas) c.g.position.set(c.x, BH + 0.03 + (c.b === pick ? 0.14 * k : 0), lanes.decode.z + (c.b === pick ? 0.12 * k : 0)); };
    if (!animate) { armG.rotation.y = target; lift(1); return; }
    armG.rotation.y = from; lift(0);
    K.tween(450, (k) => {
      if (me !== gen) return;
      armG.rotation.y = from + (target - from) * k;
      lift(k);
    });
  }
  set({}, false);

  const legend = [
    { at: [kx, BH + 0.1, slotZ[0]], title: '造一次前向',
      text: '借用批里的张量，再算出每个 token 的位置 positions；条数就是 bs。',
      ref: ['python/sglang/srt/managers/tp_worker.py', 736, 743] },
    { at: [cas[1].x, BH + 0.45, lanes.decode.z], title: '按批大小选图',
      text: 'decode 挑不小于批大小的最小一张图回放；【假设】4 行下只录 1、2、4。',
      ref: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1801, 1801] },
    { at: [segs[1].x, BH + 0.13, zSeg], title: '分段图',
      text: 'token 数向上凑到档位、补齐不超过 2 倍；各层注意力在断点处现算。',
      ref: ['python/sglang/srt/model_executor/runner/prefill_cuda_graph_runner.py', 1675, 1686] },
    { at: [xObj + 0.85, BH + 0.17, lanes.eager.z], title: '即时执行',
      text: '两种图都用不上时，逐个算子直接跑；本演示的前向都用上了图【推断】。',
      ref: ['python/sglang/srt/model_executor/model_runner.py', 2511, 2514] },
  ];

  return { group, top: BH + 0.06, stand: [1.88, (nz0 + nz1) / 2], set, legend };
}
