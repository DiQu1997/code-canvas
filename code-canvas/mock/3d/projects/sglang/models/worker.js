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
      text: '借用批里的张量，再算每个 token 的位置 positions；条数即 bs。',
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

// ───────────────────────── 进入内部：调度器交来的一批，怎么变成一次前向（含采样） ─────────────────────────
//
// 画面布局（x 从左到右，z 从后到前）：
//   左：两张卡。ScheduleBatch（调度器的批）→ ForwardBatch（这一次前向的输入），同一行的字段对着放；
//       中间的"＝"牌 = 借用同一个张量，"→"牌 = 新拷一份到 GPU。ForwardBatch 自己算的字段（positions 等）只在右卡上
//   中：选路板，三张牌从后到前 = ① decode 图 ② 分段图 ③ 即时执行，按顺序判
//   右：每条路的工作区。后排 = decode 图（批大小表、raw_bs / bs、图的固定缓冲）；中排 = 分段图（token 档位、token 位、28 层的段与断点）
//   前排：Scheduler 主线程的小人和函数牌；采样参数；隐藏状态 → 每条一排 logits（示意）→ next_token_ids → FutureMap 的 5 格 → copy 流拷回 CPU
//
// 部件 → 源码（路径从仓库根写起；下面 srt/ = python/sglang/srt/）
//   两张卡、借用          ForwardBatch.init_new        srt/model_executor/forward_batch_info.py:1134-1142（借用的注释 :513）
//   extend 长度上 GPU     :1345-1352     positions / extend_start_loc  :2712-2722（GPU 上走同公式的 triton 版 :2696-2701）
//   decode 的 positions   :1326-1328     真 token 数  :1481-1482, 1504
//   选路                  srt/model_executor/model_runner.py:2435-2444（① decode 图）, 2485-2509（② 分段图）, 2511-2514（③ 即时执行）
//   token 档位、2 倍上限  srt/model_executor/runner/prefill_cuda_graph_runner.py:205, 1671-1687；档位表 srt/arg_groups/cuda_graph_hook.py:580-597
//   段与断点              srt/layers/radix_attention.py:202-242, 260-301（注意力跳出图、只算前 n 个 token）
//   批大小表、挑图        srt/model_executor/runner/base_cuda_graph_runner.py:88-125, 189-203；decode_cuda_graph_runner.py:1014-1018, 1801
//   固定缓冲与补齐        decode_cuda_graph_runner.py:1814-1822；srt/model_executor/cuda_graph_buffer_registry.py:666-713
//   回放、切回真实条数    decode_cuda_graph_runner.py:2151, 2171-2175
//   取最后一位的 logits   srt/layers/logits_processor.py:1155-1156
//   采样                  srt/sampling/sampling_params.py:328-331；srt/sampling/sampling_batch_info.py:73-76；srt/layers/sampler.py:200-208
//   FutureMap             srt/managers/overlap_utils.py:176-177（读）, 874-876（写）；srt/managers/scheduler.py:6275, 6659-6669
//   占位行 0 / 槽 0       srt/mem_cache/memory_pool.py:527-529；overlap_utils.py:338-339
//
// 颜色按 model-spec 第十一节。本场景另有约定：格子底色是请求的身份色（B 紫、C 棕、A 玫红）。
// 数据：story.md 7.6（BC·P、BC·D1、A·P）；positions、档位、批大小表、贪心规则照 .review/check/r4_forward_pieces.py 的输出。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const COL = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
  const GREY = STEEL, LGREY = '#e9ecef', DGREY = IRON, NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';
  // 零件主色是紫色，和 B 的身份色太近：地板、卡底一律用中性色
  const FNC = GREY, LINEC = '#868e96', FLOOR = '#efede7', BASE = '#dee2e6';
  const tint = (o) => K.shade(COL[o], 1.7);
  const U = '未初始化';

  // ── 尺寸
  const SW = 30, SD = 18, FT = 0.12, PT = FT + 0.06;
  // 卡片列
  const SBN = [-14.7, -11.5], SBV = [-11.4, -7.9], LNK = -7.4, FBV = [-6.9, -3.2], FBN = [-3.1, 1.3];
  const mid = (r) => (r[0] + r[1]) / 2, wid = (r) => r[1] - r[0];
  const RZ = { mode: -7.2, bs: -6.4, ids: -5.6, rpi: -4.8, seq: -4.0, ocl: -3.2, pre: -2.4, ext: -1.6, pos: -0.8, esl: 0.0, ntp: 0.95 };
  const ROWS = [
    ['mode', 'forward_mode', 'forward_mode', '＝'], ['bs', 'reqs', 'batch_size'], ['ids', 'input_ids', 'input_ids', '＝'],
    ['rpi', 'req_pool_indices', 'req_pool_indices', '＝'], ['seq', 'seq_lens', 'seq_lens', '＝'], ['ocl', 'out_cache_loc', 'out_cache_loc', '＝'],
    ['pre', 'prefix_lens', 'extend_prefix_lens', '→'], ['ext', 'extend_lens', 'extend_seq_lens', '→'],
    ['pos', null, 'positions'], ['esl', null, 'extend_start_loc'], ['ntp', null, ['global_num_token_', 'non_padded_cpu']],
  ];
  // 选路板、工作区
  const RX = 3.5, RW = 3.2, RLX = 5.35, WX0 = 5.6, WX1 = 14.7, WXC = (WX0 + WX1) / 2;
  const RC = { d: { z: -4.9, d: 1.7, t: ['① decode 图', '按批大小录好'] }, p: { z: -0.6, d: 1.7, t: ['② 分段图', '按 token 档位录好'] }, e: { z: 1.7, d: 0.8, t: ['③ 即时执行'] } };
  const TP = 0.68, NTK = 12, tokX = (i) => WX0 + TP * (i + 0.5), ZBK = -1.95, ZTK = -1.2, ZSG = -0.1, ZSL = 0.75;
  const SEGW = { S: 0.8, A: 1.3, D: 0.5 }, SEQ = ['S', 'A0', 'S', 'A1', 'S', 'D', 'A27', 'S'], SEGX0 = WX0 + 0.47;
  const DBX = { 1: 9.3, 2: 10.5, 4: 11.7 }, ZDB = -7.15, ZCT = -6.5, ZBH = -5.95;
  const BZ = [-5.4, -4.85, -4.3, -3.75, -3.2, -2.65], XC = [9.05, 10.65, 12.25, 13.85], CW = 1.45;
  const BUFN = ['input_ids', 'positions', 'out_cache_loc', 'req_pool_indices', 'seq_lens', 'page_table（FA3）'];
  // 前排
  const HX = [-3.0, -2.0, -1.0, 0.0], ZH = 3.3, LZ = { B: 4.9, C: 6.7 }, barX = (i) => -5.5 + i * 0.6, ZTG = 8.0;
  const NX = 3.0, FZ = [3.1, 4.0, 4.9, 5.8, 6.7], FLX = 5.3, FVX = 6.9, CPX = 10.4;
  const HB = { x: 7.1, w: 3.0 };                      // 假设步：横幅、4 条 logits 摆在分段图工作区的左半（那两步不显示分段图）

  // ── 数据（story.md 7.6）
  const T4 = ['B', 'B', 'C', 'C'], R2 = ['B', 'C'];
  const SBD = {
    P: { mode: 'EXTEND', ids: [[6323, 374, 15344, 374], T4], rpi: [[3, 4], R2], seq: [[10, 10], R2], ocl: [[18, 19, 20, 21], T4], pre: [[8, 8], R2], ext: [[2, 2], R2] },
    D: { mode: 'DECODE', ids: [[26194, 21718], R2], rpi: [[3, 4], R2], seq: [[11, 11], R2], ocl: [[22, 23], R2], pre: '（decode 不用）', ext: '（decode 不用）' },
  };
  const FBD = {
    P: { ...SBD.P, bs: '2', pos: [[8, 9, 8, 9], T4], esl: [[0, 2], R2], ntp: '4' },
    D: { ...SBD.D, bs: '2', pre: 'None', ext: 'None', pos: [[10, 10], R2] },
  };
  const LOG = { P: [['B', 5, 26194, 1.3], ['C', 7, 21718, 2.9]], D: [['B', 2, 13, 4.1], ['C', 2, 13, 5.7]] };
  const BUF = {
    D: [[26194, 10, 22, 3, 11, '行 3[:11]'], [21718, 10, 23, 4, 11, '行 4[:11]']],
    H: ['不清零', 0, 0, 0, 1, '行 0[:1]'],
  };

  // ── 小工具（照 radix.js 的 deep）
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const tw = (t) => { let a = 0, c = 0; for (const ch of String(t)) (ch.charCodeAt(0) > 255 ? c++ : a++); return 0.2 * a + 0.34 * c + 0.3; };
  function dashRect(w, d, col, t = 0.05) {
    const g = new THREE.Group(), DL = 0.2, GAP = 0.12;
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
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.04) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.04) / n)));
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY, ink: DGREY });
  const hyp = (t, w, d, col = PAPER) => plate(t, w, d, col, { h: 0.06, opacity: 0.85, dash: INK, ink: INK });
  function frame(w, d, col, t = 0.09) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, col, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  const TD = 0.5;
  function tag(text, w = tw(text), d = TD) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  function line(pts, col = LINEC) {
    const g = new THREE.Group(), [x0, z0] = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], lx = Math.abs(b[0] - a[0]), lz = Math.abs(b[1] - a[1]);
      if (lx + lz < 0.01) continue;
      g.add(K.at(K.box(Math.max(lx, 0.1), 0.05, Math.max(lz, 0.1), col, 0.01, { edges: false }), (a[0] + b[0]) / 2 - x0, 0, (a[1] + b[1]) / 2 - z0));
    }
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  const cellX = (r, n, i) => r[0] + wid(r) * (i + 0.5) / n;
  const modeCol = (m, dflt) => (m === 'hot' ? HOT : m === 'gold' ? GOLD : m === 'trail' ? TRAIL : dflt);

  // 一块竖排字的平板（字沿 z 方向排），给缓冲表里整列合并的格子用
  function colPlate(text, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.06;
    g.add(K.box(w, h, d, col, 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    g.add(K.at(K.silk(text, w - 0.2, d - 0.3, { rot: true, ink: o.ink || INK }), 0, h + 0.012, 0));
    return noShadow(g);
  }

  // ── 常驻：地板
  group.add(K.box(SW, FT, SD, FLOOR, 0.2));

  // 一行值：数组 → 一格一个；字符串 → 一整块。mode 整行的颜色，cellMode[i] 单格的颜色
  function valueRow(W, key, r, z, v, mode, cellMode = {}, n = null, d = 0.62) {
    if (typeof v === 'string') {
      const isNone = v === 'None' || v.startsWith('（');
      if (isNone) return W(`${key}|${v}`, () => ghost(v, wid(r) - 0.08, d), [mid(r), PT, z]);
      const c = modeCol(mode, PAPER);
      return W(`${key}|${v}|${c}`, () => plate(v, wid(r) - 0.08, d, c, { h: 0.1 }), [mid(r), PT, z]);
    }
    const [vals, own] = v, cnt = vals.length, show = n ?? cnt;
    for (let i = 0; i < show; i++) {
      const c = modeCol(cellMode[i] || mode, tint(own[i]));
      W(`${key}.${i}|${vals[i]}|${c}|${cnt}`, () => plate(String(vals[i]), wid(r) / cnt - 0.08, d, c, { h: 0.1 }), [cellX(r, cnt, i), PT, z]);
    }
  }

  // ── 状态 → 画面（字段都可省）
  //   fn [函数, 小字]           函数牌 + Scheduler 主线程
  //   sb 'P'|'D'  sbHot [行]     左卡 ScheduleBatch（BC·P / BC·D1）
  //   fb 'P'|'D'  fbRows [行] fbHot [行] fbGold [行] posN 显示几格 posMode {格: 颜色}    右卡 ForwardBatch
  //   links [行] linkHot [行]   两卡之间的"＝ / →"牌
  //   route { hot: 'd'|'p'|'e', act: 'd'|'p' }   选路板（hot = 这一步判的那张，act = 走上的那条路）
  //   bucket { who 'BC'|'A', pick, mode }   token 档位 + token 位       seg { hot 'attn' }  28 层的段与断点
  //   hid { hot [token 位] }    logits { set 'P'|'D', hot, arg 'hot'|'gold' }   samp { p, g }  采样参数两张牌
  //   nti { v, mode }           fmap { v[5], own[5], mode {格: 颜色}, link }   cpu { v, mode }
  //   dbs { pick, raw, mode }   decode 批大小表    buf { m 'D'|'H', mode }  图的固定缓冲    hypo  假设横幅
  //   hpl  占位行 0 / 槽 0 两块牌     hlog  假设下 4 条 logits     vd [{ t, x, z, w }]  墨色结果牌
  function build(s, W) {
    // 函数牌 + 小人
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.4, 1.15, FNC, { h: 0.1 }), [-11.9, PT - 0.04, 2.6]);
      W('man', () => person(MAN), [-8.6, PT - 0.04, 2.5]);
      W('manTag', () => plate('Scheduler 主线程', 2.6, 0.52, NAME, { h: 0.05 }), [-8.6, PT - 0.04, 3.5]);
    }
    // 左卡
    if (s.sb) {
      const D = SBD[s.sb], hot = new Set(s.sbHot || []);
      W('sbBase', () => noShadow(K.box(SBV[1] - SBN[0] + 0.3, 0.04, 7.35, BASE, 0.1)), [mid([SBN[0] - 0.15, SBV[1] + 0.15]), FT, -4.8]);
      W(`sbHead|${s.sb}`, () => plate(`ScheduleBatch · ${s.sb === 'P' ? '轮 B1' : '轮 B2'}`, 6.9, 0.6, PAPER, { h: 0.08, dash: INK }), [mid([SBN[0], SBV[1]]), PT, -8.1]);
      for (const [k, sn] of ROWS) {
        if (!sn) continue;
        W(`sbN|${k}`, () => plate(sn, wid(SBN) - 0.06, 0.6, NAME, { h: 0.06 }), [mid(SBN), PT, RZ[k]]);
        if (k === 'bs') R2.forEach((o, i) => W(`sbR|${o}`, () => plate(o, wid(SBV) / 2 - 0.1, 0.62, COL[o], { h: 0.1 }), [cellX(SBV, 2, i), PT, RZ.bs]));
        else valueRow(W, `sbV|${s.sb}|${k}`, SBV, RZ[k], D[k], hot.has(k) ? 'hot' : '');
      }
    }
    // 右卡
    if (s.fb) {
      const D = FBD[s.fb], rows = new Set(s.fbRows || Object.keys(D)), hot = new Set(s.fbHot || []), gold = new Set(s.fbGold || []);
      const last = Math.max(...[...rows].map((k) => RZ[k]));
      const z0 = -8.45, z1 = last + (rows.has('ntp') ? 0.6 : 0.45);
      W(`fbBase|${z1}`, () => noShadow(K.box(FBN[1] - FBV[0] + 0.3, 0.04, z1 - z0, BASE, 0.1)), [mid([FBV[0] - 0.15, FBN[1] + 0.15]), FT, (z0 + z1) / 2]);
      W(`fbHead|${s.fb}`, () => plate(`ForwardBatch · 前向 ${s.fb === 'P' ? 'BC·P' : 'BC·D1'}`, 8.0, 0.6, PAPER, { h: 0.08, dash: INK }), [mid([FBV[0], FBN[1]]), PT, -8.1]);
      for (const [k, , fname] of ROWS) {
        if (!rows.has(k) || D[k] == null) continue;
        const d = k === 'ntp' ? 0.9 : 0.6;
        W(`fbN|${k}`, () => plate(fname, wid(FBN) - 0.06, d, NAME, { h: 0.06 }), [mid(FBN), PT, RZ[k]]);
        const m = hot.has(k) ? 'hot' : gold.has(k) ? 'gold' : '';
        valueRow(W, `fbV|${s.fb}|${k}`, FBV, RZ[k], D[k], m, k === 'pos' ? s.posMode || {} : {}, k === 'pos' ? s.posN : null, k === 'ntp' ? 0.7 : 0.62);
      }
    }
    // 两卡之间
    const lh = new Set(s.linkHot || []);
    for (const k of s.links || []) {
      const sym = ROWS.find((r) => r[0] === k)[3], c = lh.has(k) ? HOT : PAPER;
      W(`lnkBar|${k}|${lh.has(k)}`, () => noShadow(K.box(1.1, 0.04, 0.14, lh.has(k) ? HOT : LINEC, 0.02, { edges: false })), [LNK, PT, RZ[k]]);
      W(`lnk|${k}|${c}`, () => plate(sym, 0.66, 0.54, c, { h: 0.12, r: 0.15 }), [LNK, PT, RZ[k]]);
    }
    // 选路板 + 三条路的地板
    if (s.route) {
      const R = s.route;
      for (const [k, c] of Object.entries(RC)) {
        W(`rc|${k}`, () => plate(c.t, RW, c.d, PAPER, { h: 0.1 }), [RX, PT, c.z]);
        if (R.hot === k) W(`rcHot|${k}`, () => frame(RW + 0.1, c.d + 0.1, HOT), [RX, PT + 0.01, c.z]);
        const on = R.act === k;
        W(`rcLink|${k}|${on}`, () => noShadow(K.box(0.55, 0.05, 0.24, on ? HOT : GREY, 0.02, { edges: false })), [RLX, PT, c.z]);
      }
    }
    if (s.route || s.dbs || s.buf) W('floorD', () => noShadow(K.box(WX1 - WX0, 0.03, 5.2, BASE, 0.08)), [WXC, FT, -5.05]);
    if (s.route || s.bucket || s.seg) W('floorP', () => noShadow(K.box(WX1 - WX0, 0.03, 3.5, BASE, 0.08)), [WXC, FT, -0.63]);
    if (s.route) {
      W('floorE', () => noShadow(K.box(WX1 - WX0, 0.03, 0.8, BASE, 0.08)), [WXC, FT, RC.e.z]);
      W('eTxt', () => plate('逐个算子直接发射（本演示没走这条）', 6.2, 0.5, PAPER, { h: 0.05 }), [WXC, PT - 0.02, RC.e.z]);
    }
    // 分段图：档位 + token 位（画到第 12 档）
    if (s.bucket) {
      const B = s.bucket, own = B.who === 'A' ? Array(10).fill('A') : T4, pos = B.who === 'A' ? [...Array(10).keys()] : [8, 9, 8, 9];
      for (const n of [4, 8, 12]) {
        const x = WX0 + TP * n, c = n === B.pick ? modeCol(B.mode, PAPER) : PAPER;
        W(`bk|${n}|${c}`, () => plate(String(n), 0.7, 0.52, c, { h: 0.16 }), [x, PT, ZBK]);
        W(`post|${n}`, () => noShadow(K.box(0.06, 0.16, 0.8, DGREY, 0.01, { edges: false })), [x, PT, ZTK]);
      }
      W('bkTxt', () => plate('档位', 0.9, 0.5, NAME, { h: 0.06 }), [WX0 + 0.55, PT, ZBK]);
      if (B.who === 'A') W('bkAP', () => plate('对照：轮 A1 的 A·P', 3.2, 0.5, PAPER, { h: 0.06, dash: INK }), [WX0 + 2.6, PT, ZBK - 0.62]);
      for (let i = 0; i < NTK; i++) {
        if (i < own.length) W(`tk${i}|${B.who}`, () => plate(String(pos[i]), TP - 0.06, 0.62, tint(own[i]), { h: 0.1 }), [tokX(i), PT, ZTK]);
        else if (i < B.pick) W(`tk${i}|pad`, () => ghost('补', TP - 0.06, 0.62), [tokX(i), PT, ZTK]);
        else W(`tk${i}|empty`, () => plate('', TP - 0.06, 0.62, LGREY, { h: 0.03 }), [tokX(i), PT, ZTK]);
      }
    }
    // 分段图：28 层的段与断点
    if (s.seg) {
      const hotA = s.seg.hot === 'attn';
      let x = SEGX0;
      SEQ.forEach((k, i) => {
        const w = SEGW[k[0]], cx = x + w / 2;
        if (k === 'S') W(`sg${i}`, () => plate('段', w, 0.8, GREY, { h: 0.22 }), [cx, PT, ZSG]);
        else if (k === 'D') W(`sg${i}`, () => noShadow(K.silk('…', w, 0.5, { ink: INK })), [cx, PT + 0.02, ZSG]);
        else W(`sg${i}|${hotA}`, () => plate(['注意力', `第 ${k.slice(1)} 层`], w, 0.8, hotA ? HOT : PAPER, { h: 0.1 }), [cx, PT, ZSG]);
        x += w + 0.08;
      });
      W('sgTxt', () => plate('28 层：段 = 按档位回放　注意力 = 断点处现算', WX1 - WX0 - 0.3, 0.5, PAPER, { h: 0.05 }), [WXC, PT - 0.02, ZSL]);
    }
    // decode 图：批大小表
    if (s.dbs) {
      const B = s.dbs;
      W('dbsTag', () => tag('capture_bs'), [6.9, PT, ZDB], GREY);
      for (const b of [1, 2, 4]) {
        const pk = b === B.pick, c = pk ? modeCol(B.mode, PAPER) : PAPER;
        W(`dbs|${b}|${c}|${pk}`, () => plate(String(b), 0.9, 0.62, c, { h: 0.24 }), [DBX[b], PT + (pk ? 0.14 : 0), ZDB]);
      }
      W(`raw|${B.raw}`, () => tag(`raw_bs = ${B.raw}`), [6.9, PT, ZCT], B.mode === 'hot' ? HOT : GREY);
      W(`bsT|${B.pick}`, () => tag(`bs = ${B.pick}`), [DBX[B.pick], PT, ZCT], B.mode === 'hot' ? HOT : GREY);
    }
    // decode 图：固定缓冲（按最大批 4 条开）
    if (s.buf) {
      const m = s.buf.m, zc = (BZ[0] + BZ[5]) / 2, dz = BZ[5] - BZ[0] + 0.46;
      W('bufBase', () => noShadow(K.box(6.4, 0.04, 3.85, LGREY, 0.08)), [11.45, FT, -4.3]);
      XC.forEach((x, j) => W(`bufH${j}`, () => plate(`条 ${j}`, 1.0, 0.42, PAPER, { h: 0.05 }), [x, PT, ZBH]));
      BUFN.forEach((n, r) => W(`bufN${r}`, () => plate(n, 2.5, 0.46, NAME, { h: 0.06 }), [6.9, PT, BZ[r]]));
      for (let j = 0; j < 4; j++) {
        if (m === 'D' && j < 2) for (let r = 0; r < 6; r++) {
          const c = modeCol(s.buf.mode, tint(R2[j]));
          W(`buf${j}.${r}|${BUF.D[j][r]}|${c}`, () => plate(String(BUF.D[j][r]), CW - 0.06, 0.46, c, { h: 0.08 }), [XC[j], PT, BZ[r]]);
        } else if (m === 'D') W(`bufCol${j}|unused`, () => colPlate('这张图不读', CW - 0.06, dz, LGREY, { opacity: 0.45, dash: DGREY, ink: DGREY }), [XC[j], PT, zc]);
        else if (j < 3) W(`bufCol${j}|h`, () => colPlate(`第 ${j + 1} 条（假设，没造数据）`, CW - 0.06, dz, PAPER, { opacity: 0.85, dash: INK }), [XC[j], PT, zc]);
        else {
          for (let r = 0; r < 6; r++) W(`buf3.${r}|pad|${BUF.H[r]}|${s.buf.mode}`, () => plate(String(BUF.H[r]), CW - 0.12, 0.46, s.buf.mode === 'hot' ? HOT : PAPER, { h: 0.08 }), [XC[3], PT, BZ[r]]);
          W('buf3dash', () => dashRect(CW + 0.04, dz + 0.1, INK), [XC[3], PT + 0.1, zc]);
        }
      }
    }
    // 假设：横幅（摆在选路板的位置）、占位行 0 / 槽 0
    if (s.hypo) W('ban', () => hyp(['假设：这一轮', '有 3 条请求在跑', '（时间线里没有）'], HB.w, 1.5), [HB.x, PT, -1.35]);
    if (s.hpl) {
      const c = s.hpl === 'hot' ? HOT : TRAIL;
      W(`hpl1|${c}`, () => hyp(['读：req_to_token 行 0', '第 1 格 = 槽 0（占位行）'], 4.4, 0.8, c), [11.2, PT, -1.55]);
      W(`hpl2|${c}`, () => hyp(['写：K/V → 槽 0', 'KV 池的占位槽'], 4.4, 0.8, c), [11.2, PT, -0.45]);
      W(`hplL1|${c}`, () => line([[13.6, -2.42], [13.6, -1.55], [13.4, -1.55]], c), [13.6, PT, -2.42]);
      W(`hplL2|${c}`, () => line([[14.25, -2.42], [14.25, -0.45], [13.4, -0.45]], c), [14.25, PT, -2.42]);
    }
    if (s.hlog) {
      ['第 1 条的 logits', '第 2 条的 logits', '第 3 条的 logits'].forEach((t, i) => W(`hlog${i}`, () => hyp(t, HB.w, 0.55), [HB.x, PT, 0.1 + i * 0.65]));
      W('hlog3', () => ghost('补的第 4 条', HB.w, 0.55), [HB.x, PT, 0.1 + 3 * 0.65]);
      W('hlogCut', () => noShadow(K.box(HB.w + 0.5, 0.05, 0.1, HOT, 0.02, { edges: false })), [HB.x, PT + 0.1, 0.1 + 2.5 * 0.65]);
    }
    // 前排：隐藏状态
    if (s.hid) {
      const hot = new Set(s.hid.hot || []), lab = ['B·8', 'B·9', 'C·8', 'C·9'];
      HX.forEach((x, i) => { const c = hot.has(i) ? HOT : tint(T4[i]); W(`hid${i}|${c}`, () => plate(lab[i], 0.9, 0.56, c, { h: 0.1 }), [x, PT, ZH]); });
      W('hidTag', () => tag('hidden_states'), [-5.3, PT, ZH], GREY);
    }
    // 前排：每条一排 logits（示意）
    if (s.logits) {
      const L = s.logits;
      W('logTag', () => tag('next_token_logits'), [-2.2, PT, ZTG], GREY);
      for (const [o, peak, id, seed] of LOG[L.set]) {
        const z = LZ[o];
        W(`logId|${o}`, () => plate(o, 0.6, 0.6, COL[o], { h: 0.1 }), [-6.3, PT, z]);
        W(`logBase|${o}`, () => noShadow(K.box(barX(11) - barX(0) + 0.8, 0.03, 0.8, tint(o), 0.06)), [(barX(0) + barX(11)) / 2, FT, z]);
        for (let i = 0; i < 12; i++) {
          const h = i === peak ? 0.85 : 0.1 + 0.32 * Math.abs(Math.sin(seed * 7.13 + i * 2.37));
          const c = L.hot ? HOT : i === peak && L.arg ? modeCol(L.arg, GREY) : GREY;
          W(`bar|${L.set}|${o}|${i}|${c}`, () => noShadow(K.box(0.44, h, 0.5, c, 0.04)), [barX(i), FT, z]);
        }
        if (L.arg) { const c = modeCol(L.arg, PAPER); W(`logArg|${L.set}|${o}|${c}`, () => plate(String(id), 1.2, 0.44, c, { h: 0.06 }), [barX(peak), PT, z + 0.6]); }
      }
    }
    // 前排：采样参数
    if (s.samp) {
      const S = s.samp;
      W('spN', () => plate('SamplingParams', 2.9, 0.9, NAME, { h: 0.06 }), [-13.15, PT, 4.6]);
      W(`spV|${S.p}`, () => plate(['temperature 0 → 1.0', 'top_k → 1'], 4.4, 0.9, modeCol(S.p, PAPER), { h: 0.1 }), [-9.35, PT, 4.6]);
      if (S.g) {
        W('sgN', () => plate('facts.all_greedy', 2.9, 0.62, NAME, { h: 0.06 }), [-13.15, PT, 5.85]);
        W(`sgV|${S.g}`, () => plate('最大 top_k = 1 ≤ 1 → True', 4.4, 0.62, modeCol(S.g, PAPER), { h: 0.1 }), [-9.35, PT, 5.85]);
      }
    }
    // 前排：next_token_ids
    if (s.nti) {
      W('ntiTag', () => tag('next_token_ids'), [NX, PT, 3.95], GREY);
      R2.forEach((o, i) => { const c = modeCol(s.nti.mode, tint(o)); W(`nti|${o}|${s.nti.v[i]}|${c}`, () => plate(String(s.nti.v[i]), 1.5, 0.62, c, { h: 0.1 }), [NX, PT, LZ[o]]); });
    }
    // 前排：FutureMap
    if (s.fmap) {
      const F = s.fmap, md = F.mode || {};
      W('fmTag', () => tag('FutureMap.output_tokens_buf'), [7.1, PT, 7.75], GREY);
      F.v.forEach((v, i) => {
        W(`fmL${i}`, () => plate(`格 ${i}`, 0.9, 0.72, PAPER, { h: 0.06 }), [FLX, PT, FZ[i]]);
        if (v === U) W(`fm${i}|U`, () => ghost(U, 2.0, 0.72), [FVX, PT, FZ[i]]);
        else { const c = modeCol(md[i], F.own && F.own[i] ? tint(F.own[i]) : PAPER); W(`fm${i}|${v}|${c}`, () => plate(String(v), 2.0, 0.72, c, { h: 0.1 }), [FVX, PT, FZ[i]]); }
      });
      if (F.link) {
        const c = F.link === 'hot' ? HOT : F.link === 'trail' ? TRAIL : LINEC;
        W(`fmL3|${c}`, () => line([[NX + 0.75, LZ.B], [4.3, LZ.B], [4.3, FZ[3]], [4.85, FZ[3]]], c), [NX + 0.75, PT - 0.03, LZ.B]);
        W(`fmL4|${c}`, () => line([[NX + 0.75, LZ.C], [4.85, LZ.C]], c), [NX + 0.75, PT - 0.03, LZ.C]);
      }
    }
    if (s.cpu) {
      const c = modeCol(s.cpu.mode, PAPER);
      W(`cpu|${s.cpu.v}|${c}`, () => plate(['copy 流 → CPU 一份', s.cpu.v], 2.9, 1.0, c, { h: 0.1 }), [NX - 0.5, PT, 8.45]);
      W(`cpuL|${c}`, () => line([[NX, LZ.C + 0.31], [NX, 7.98]], s.cpu.mode === 'hot' ? HOT : LINEC), [NX, PT - 0.03, LZ.C + 0.31]);
    }
    // 墨色结果牌
    (s.vd || []).forEach((v, i) => W(`vd${i}|${v.t.join('|')}`, () => plate(v.t, v.w, 0.52 * v.t.length + 0.12, INK, { h: 0.08 }), [v.x, PT + 0.02, v.z]));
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
      if (w && w.col && it.col !== w.col && it.obj.userData.tint) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 镜头和标注锚点
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.2];
  const sbAt = (k, i, n) => [i == null ? mid(SBV) : cellX(SBV, n, i), PT + 0.12, RZ[k]];
  const fbAt = (k, i, n) => [i == null ? mid(FBV) : cellX(FBV, n, i), PT + 0.12, RZ[k]];
  const fbNameAt = (k) => [mid(FBN), PT + 0.08, RZ[k]];
  const lnkAt = (k) => [LNK, PT + 0.12, RZ[k]];
  const rcAt = (k) => [RX, PT + 0.12, RC[k].z];
  const bkAt = (n) => [WX0 + TP * n, PT + 0.18, ZBK];
  const tkAt = (i) => [tokX(i), PT + 0.12, ZTK];
  const sgAt = (i) => { let x = SEGX0; for (let j = 0; j < i; j++) x += SEGW[SEQ[j][0]] + 0.08; return [x + SEGW[SEQ[i][0]] / 2, PT + 0.22, ZSG]; };
  const dbAt = (b) => [DBX[b], PT + 0.3, ZDB];
  const bufAt = (j, r) => [XC[j], PT + 0.1, BZ[r]];
  const hidAt = (i) => [HX[i], PT + 0.12, ZH];
  const barAt = (o, i) => [barX(i), FT + 0.5, LZ[o]];
  const ntiAt = (o) => [NX, PT + 0.12, LZ[o]];
  const fmAt = (i) => [FVX, PT + 0.12, FZ[i]];
  const vdAt = (x, z) => [x, PT + 0.1, z];

  const fnP = (f) => [f, '轮 B1 · 前向 BC·P（prefill）'];
  const fnD = (f) => [f, '轮 B2 · 前向 BC·D1（decode）'];
  const CARD = ['mode', 'bs', 'ids', 'rpi', 'seq', 'ocl'];
  const LINKS4 = ['mode', 'ids', 'rpi', 'seq', 'ocl'];
  const FBP = { sb: 'P', fb: 'P', links: [...LINKS4, 'pre', 'ext'] };
  const FB_DONE = { fb: 'P', fbGold: ['bs', 'pos', 'esl', 'ntp'] };
  const LOGP = { set: 'P', arg: 'gold' };
  const FM0 = [U, U, U];
  const VDX = mid(FBV), VDZ = 2.45;                 // 卡片步的结果牌：右卡值列的正前方
  const V_CARD = V(-15, -8.6, 1.6, 2.0), V_FB = V(-11.6, -8.6, 1.6, 3.0), V_ROUTE = V(1.6, -7.8, 14.95, 2.2);
  const V_PRE = V(1.6, -4.3, 14.95, 1.2), V_FRONT = V(-7.0, 2.6, 4.2, 8.4), V_OUT = V(1.4, 2.6, 12.2, 8.4), V_HYP = V(5.2, -7.6, 14.95, 0.3), V_HYP2 = V(5.2, -6.4, 14.95, 2.6);

  const steps = [
    { title: '轮 B1：接过一个批',
      text: '轮 B1（调度器的循环转一次叫一轮），调度器把 B、C 两条请求拼成一个批（ScheduleBatch，怎么拼见"ScheduleBatch"零件）交给这一层。这是一次 prefill（把 prompt 里还没算过的 token 一次算完，源码叫 EXTEND）。B、C 的前 8 个 token 在前缀树里命中，借用 A 当年算好的 K/V，所以这一批只送 4 个 token：B、C 各自的位置 8、9（位置：token 在它那条序列里的下标，从 0 数）。',
      code: ['python/sglang/srt/managers/tp_worker.py', 736, 743],
      view: V(-15, -8.6, -7.0, 3.9),
      state: { fn: fnP('TpModelWorker.forward_batch_generation'), sb: 'P' },
      notes: [
        { at: sbAt('ids', 2, 4), title: 'input_ids：4 个 token', text: '6323、374（B 的 Japan is）和 15344、374（C 的 Italy is）。格子底色 = 属于哪条请求。' },
        { at: sbAt('rpi', 1, 2), title: '行 3、行 4', text: 'B、C 在 req_to_token 表里各占一行（一条请求一行，按位置记它的槽号）。' },
        { at: sbAt('ocl', 1, 4), title: '要写的 4 个槽', text: '这 4 个 token 的 K/V 写进槽 18–21（槽：显存里存一个 token 的 K/V 的位置；分配见"KV 池与分配器"零件）。' },
      ] },
    { title: 'init_new：借，不拷',
      text: 'ForwardBatch 装着一次前向的全部输入，由 init_new 现造。第一件事是把 ScheduleBatch 里现成的张量直接拿来：input_ids、req_pool_indices、seq_lens、out_cache_loc 四个字段指向同一个张量对象，不复制（第 513 行注释写明是"借用"）。forward_mode 照抄 EXTEND，batch_size = len(seq_lens) = 2。源码要求 init_new 不改 ScheduleBatch（第 1058 行）。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1134, 1142],
      view: V_CARD,
      state: { fn: fnP('ForwardBatch.init_new'), sb: 'P', fb: 'P', fbRows: CARD, fbHot: CARD, links: LINKS4, linkHot: LINKS4 },
      notes: [
        { at: lnkAt('ids'), title: '＝ 同一个张量', text: '两边是同一块显存里的同一个张量，只是多了一个名字。源码没说为什么借；【推断】省掉一次拷贝。' },
        { at: fbAt('bs'), title: 'batch_size = 2', text: '条数：len(seq_lens)。' },
        { at: fbNameAt('rpi'), title: '和 overlap 的关系', text: 'overlap 下 CPU 在 GPU 跑这一批时就去排下一轮，所以调度器在前向前后给批做快照、换一份只给前向用的采样信息（scheduler.py:6116-6124）；批本身见"ScheduleBatch"零件。' },
      ] },
    { title: 'extend 长度拷上 GPU',
      text: 'prefill 还要知道每条"已有几个、这次算几个"：extend_prefix_lens = [8, 8]（前缀树命中的长度），extend_seq_lens = [2, 2]（这次要算的）。它们在 ScheduleBatch 里是 CPU 上的 Python 列表，这里各新造一个 GPU 张量（默认经 pinned 内存、非阻塞地拷过去），同时把原列表留作 CPU 镜像 *_cpu，CPU 侧再要用时不必从 GPU 读回。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1345, 1352],
      view: V_CARD,
      state: { fn: fnP('ForwardBatch.init_new'), ...FBP, fbRows: [...CARD, 'pre', 'ext'], fbHot: ['pre', 'ext'], fbGold: ['bs'], linkHot: ['pre', 'ext'] },
      notes: [
        { at: lnkAt('pre'), title: '→ = 新拷一份', text: '和上面四个"＝"不同：这里是新造的 GPU 张量。' },
        { at: fbAt('ext', 1, 2), title: '每条算 2 个', text: 'B、C 各算位置 8、9。' },
      ] },
    { title: 'positions：B 从 8 数起',
      text: 'positions 是这批里每个 token 的位置，模型拿它做位置编码（见"Qwen3"零件）。prefill 时逐条生成：从这条的 prefix_len 数起，数 extend_len 个。第一条 B：arange(8, 8 + 2) = [8, 9]。B 的位置 0–7 在前缀树里，这次不送。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 2712, 2720],
      view: V_FB,
      state: { fn: fnP('compute_position'), ...FBP, fbRows: [...CARD, 'pre', 'ext', 'pos'], fbGold: ['bs'], posN: 2, posMode: { 0: 'hot', 1: 'hot' }, vd: [{ t: ['B：arange(8, 8 + 2)', '= [8, 9]'], x: VDX, z: VDZ, w: 4.4 }] },
      notes: [
        { at: fbAt('pos', 0, 4), title: 'B 的两个位置', text: '写在 positions 的第 0、1 个 token 位，和上面 input_ids 的 6323、374 一一对应。' },
        { at: vdAt(VDX, VDZ), title: '计算', text: 'prefix_len = 8，extend_len = 2。' },
      ] },
    { title: 'positions：C 也从 8 数起',
      text: '第二条 C 同样命中 8 个、算 2 个：arange(8, 10) = [8, 9]。两条拼起来 positions = [8, 9, 8, 9]：同一个位置号在一批里出现两次没关系，每条各算各的。GPU 上实际走同公式的 triton 内核（第 1360-1365、2696-2701 行）；这几个数是本机用 SGLang 自己的 torch 版函数跑出来的【本机验证】。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 2712, 2723],
      view: V_FB,
      state: { fn: fnP('compute_position'), ...FBP, fbRows: [...CARD, 'pre', 'ext', 'pos'], fbGold: ['bs'], posN: 4, posMode: { 0: 'gold', 1: 'gold', 2: 'hot', 3: 'hot' }, vd: [{ t: ['C：arange(8, 10) = [8, 9]', 'cat → [8, 9, 8, 9]'], x: VDX, z: VDZ, w: 4.6 }] },
      notes: [
        { at: fbAt('pos', 2, 4), title: 'C 的两个位置', text: '橙 = 这一步写的；B 那两格上一步写完，变金 = 已算定。' },
      ] },
    { title: 'extend_start_loc = [0, 2]',
      text: 'extend_start_loc 记每条的 token 在这批里从第几个 token 位开始：先全填 0，再从第二条起放"前面各条 extend 长度的累加"：cumsum([2]) = [2]。所以 B 从第 0 个 token 位起、C 从第 2 个起。【推断】之后按条切分这一长串 token 时用。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 2721, 2722],
      view: V_FB,
      state: { fn: fnP('compute_position'), ...FBP, fbRows: [...CARD, 'pre', 'ext', 'pos', 'esl'], fbGold: ['bs', 'pos'], fbHot: ['esl'], vd: [{ t: ['zeros_like → [0, 0]', '[1:] = cumsum([2]) → [0, 2]'], x: VDX, z: VDZ, w: 4.6 }] },
      notes: [
        { at: fbAt('esl', 1, 2), title: 'C 从第 2 位起', text: '对照上面的 input_ids：第 2 个 token 位是 15344，正是 C 的第一个。' },
      ] },
    { title: '记下真 token 数：4',
      text: 'num_tokens = len(input_ids) = 4，存进 global_num_token_non_padded_cpu（第 1504 行，CPU 上的一个整数）。non_padded 的意思是"不算补齐"：图可能把 token 数补大（下面会看到），这个数留着告诉后面"真的只有几个"。BC·P 的 4 正好是最小一档，不补；A·P 的 10 会补到 12。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1481, 1482],
      view: V_FB,
      state: { fn: fnP('ForwardBatch._init_num_token_non_padded'), ...FBP, fbGold: ['bs', 'pos', 'esl'], fbHot: ['ntp'], vd: [{ t: ['len(input_ids) = 4'], x: VDX, z: VDZ, w: 4.0 }] },
      notes: [
        { at: fbAt('ntp'), title: '真 token 数', text: '分段图里每层的注意力只算这么多个（第 9 步）。' },
      ] },
    { title: '选路①：不是 decode 图',
      text: 'ForwardBatch 造好，交给 ModelRunner._forward_raw 选怎么跑。三条路按顺序判。① decode 图：要求 forward_mode 属于能用图的模式（DECODE 等，forward_mode.py:92-98），并且 decode 图的 can_run_graph 为真。这一批是 EXTEND，第一个条件就不成立，不回放。',
      code: ['python/sglang/srt/model_executor/model_runner.py', 2435, 2444],
      view: V_ROUTE,
      state: { fn: fnP('ModelRunner._forward_raw'), ...FB_DONE, route: { hot: 'd' }, vd: [{ t: ['forward_mode = EXTEND', '能用 decode 图的模式吗？→ 否'], x: 10.15, z: -4.9, w: 5.6 }] },
      notes: [
        { at: rcAt('d'), title: '① decode 图', text: '为 decode 录好的整张图，按批大小各录一张（第 21 步起演）。' },
        { at: rcAt('e'), title: '③ 即时执行', text: '前两条都不行才走：逐个算子直接发射（第 2511-2514 行）。【推断】本演示的前向都用上了图。' },
      ] },
    { title: '选路②：4 个 token 凑档位',
      text: '② 分段图：prefill 用的 CUDA graph。CUDA graph 是把一串 GPU 内核连同它们读写的地址录下来，之后一次发射【外部：CUDA graph】；录下的形状是固定的，所以按 token 数分档各录一张：默认 58 档，4、8、12、16、…、8192【本机验证】。can_run_graph 先看 4 ≤ 最大一档 8192，再把 4 向上凑到最近一档：_pad_to_bucket 二分找"不小于它的最小一档"，正好是 4。',
      code: ['python/sglang/srt/model_executor/runner/prefill_cuda_graph_runner.py', 1671, 1675],
      view: V_PRE,
      state: { fn: fnP('PrefillCudaGraphRunner.can_run_graph'), ...FB_DONE, route: { hot: 'p' }, bucket: { who: 'BC', pick: 4, mode: 'hot' }, vd: [{ t: ['padded_num_tokens', '= _pad_to_bucket(4, 档位表) = 4'], x: 10.15, z: -3.05, w: 5.6 }] },
      notes: [
        { at: bkAt(12), title: '档位表', text: '这里只画到 16；真实配置共 58 档、到 8192（cuda_graph_hook.py:580-597）。' },
        { at: tkAt(2), title: '4 个 token 位', text: '数字是 positions。4 个真 token 正好填满第一档，不用补。' },
      ] },
    { title: '补齐不超过 2 倍：走分段图',
      text: '凑上去会多算补出来的 token 位，所以还要查一句：补齐后的数不能超过真 token 数的 2 倍（_MAX_PREFILL_CUDA_GRAPH_PADDING_FACTOR = 2，第 205 行）。4 ≤ 4 × 2，通过，can_run_graph 为真，_forward_raw 走分段图（model_runner.py:2485-2509）。',
      code: ['python/sglang/srt/model_executor/runner/prefill_cuda_graph_runner.py', 1681, 1687],
      view: V_PRE,
      state: { fn: fnP('PrefillCudaGraphRunner.can_run_graph'), ...FB_DONE, route: { hot: 'p', act: 'p' }, bucket: { who: 'BC', pick: 4, mode: 'gold' }, vd: [{ t: ['补齐后 4 ≤ 真 token 4 × 2', '→ can_run_graph 为真：走分段图'], x: 10.15, z: -3.05, w: 5.6 }] },
      notes: [
        { at: vdAt(10.15, -3.05), title: '为什么限 2 倍', text: '源码注释（第 202-204 行）：补出的 token 位也要真算，档位稀的地方补多了，省下的发射开销抵不上多做的计算。' },
        { at: [RLX, PT + 0.05, RC.p.z], title: '走上这条路', text: '橙色短轨 = 这一次前向走的路。' },
      ] },
    { title: '分段回放：注意力现算',
      text: 'load_batch 先把 4 个 token 的输入抄进第 4 档那张图的固定缓冲（prefill_cuda_graph_runner.py:2230-2271），然后回放。"分段"是说图在每层的注意力处断开：线性层、MLP 这些按档位整段回放；到了注意力，跳出图、即时执行，并且只拿前 n 个 token，n = global_num_token_non_padded_cpu = 4（第 275 行）。【推断：照源码判断，没在 GPU 上跑过】一层里面怎么算见"Qwen3"零件。',
      code: ['python/sglang/srt/layers/radix_attention.py', 290, 301],
      view: V_PRE,
      state: { fn: fnP('RadixAttention._eager_attention'), ...FB_DONE, route: { act: 'p' }, bucket: { who: 'BC', pick: 4, mode: 'gold' }, seg: { hot: 'attn' }, vd: [{ t: ['q[:n]、k[:n]、v[:n]', 'n = 真 token 数 = 4'], x: 10.15, z: -3.05, w: 5.0 }] },
      notes: [
        { at: sgAt(1), title: '注意力：现算', text: '【推断】注意力的形状随每条序列已有多长而变（B、C 各要读 10 个 K/V），录不进固定形状的图。' },
        { at: sgAt(2), title: '段：回放', text: '两处断点之间的那段计算（线性层、MLP 等）按第 4 档录好，整段一次发射。' },
      ] },
    { title: '对照 A·P：10 个凑到 12',
      text: '换一次前向作对照：轮 A1 的 A·P。A 一个 token 都没命中，10 个全送。10 不在档位表里，向上凑到 12，补 2 个 token 位；12 ≤ 10 × 2，照样走分段图。段按 12 个 token 位跑，补的 2 位算出的东西没人用；注意力只算前 10 个（n = 10）【推断】。',
      code: ['python/sglang/srt/model_executor/runner/base_cuda_graph_runner.py', 202, 203],
      view: V_PRE,
      state: { fn: ['_pad_to_bucket(10, 档位表)', '对照：轮 A1 · 前向 A·P（prefill）'], route: { act: 'p' }, bucket: { who: 'A', pick: 12, mode: 'hot' }, seg: { hot: 'attn' }, vd: [{ t: ['_pad_to_bucket(10) = 12：补 2 个 token 位', '12 ≤ 10 × 2 → 用图；注意力 n = 10'], x: 10.15, z: -3.7, w: 6.4 }] },
      notes: [
        { at: tkAt(10), title: '补出来的 2 位', text: '只占图的固定缓冲，不对应任何请求；注意力不碰它们。数字 0–9 是 A 的 positions。' },
        { at: bkAt(12), title: '挑中第 12 档', text: '二分找不小于 10 的最小一档：12【本机验证：用 SGLang 自己的 _pad_to_bucket 跑出 10 → 12、4 → 4】。' },
      ] },
    { title: '回到 BC·P：只取每条最后一位',
      text: '回到 BC·P。28 层跑完，4 个 token 位各有一份隐藏状态，但下一个 token 只看每条最后一位：last_index = cumsum(extend_seq_lens) − 1 = cumsum([2, 2]) − 1 = [1, 3]。只拿第 1、3 个 token 位过 lm_head，得到 next_token_logits，形状 [2, 151936]：每条一排分数，词表里每个 id 一个。',
      code: ['python/sglang/srt/layers/logits_processor.py', 1155, 1156],
      view: V_FRONT,
      state: { fn: fnP('LogitsProcessor._get_pruned_states'), ...FB_DONE, hid: { hot: [1, 3] }, logits: { set: 'P', hot: true }, vd: [{ t: ['cumsum([2, 2]) − 1 = [1, 3]'], x: 2.7, z: 3.3, w: 3.4 }] },
      notes: [
        { at: hidAt(1), title: '第 1、3 个 token 位', text: 'B 的位置 9、C 的位置 9：各条的最后一个。位置 8 那两位的隐藏状态不进 lm_head。' },
        { at: barAt('B', 3), title: '一排分数（示意）', text: '真实每排 151936 个，这里只画 12 根。' },
      ] },
    { title: '温度 0 早被改写',
      text: '采样前看参数。演示传的是 temperature = 0【演示参数】。这件事早在主进程建 SamplingParams 对象时就处理了：温度小于 1e-6（_SAMPLING_EPS）就改成 temperature = 1.0、top_k = 1。top_k = 1 是"只在分数最高的 1 个里挑"，也就是贪心。所以到这里不会除以 0。',
      code: ['python/sglang/srt/sampling/sampling_params.py', 328, 331],
      view: V(-15, 2.2, -2.5, 7.4),
      state: { fn: ['SamplingParams.__post_init__', '回看：主进程建请求时就改好了'], ...FB_DONE, logits: { set: 'P' }, samp: { p: 'hot' } },
      notes: [
        { at: [-9.35, PT + 0.12, 4.6], title: '0 → 1.0，top_k → 1', text: 'A、B、C 三条都一样。' },
      ] },
    { title: '采样只看"是不是全贪心"',
      text: '采样器不看温度，看这一批的 facts.all_greedy：各条 top_k 里最大的不超过 1 就为真（第 74 行）。B、C 都是 top_k = 1，为真。',
      code: ['python/sglang/srt/sampling/sampling_batch_info.py', 73, 76],
      view: V(-15, 2.2, -2.5, 7.4),
      state: { fn: fnP('Sampler.forward'), ...FB_DONE, logits: { set: 'P' }, samp: { p: 'gold', g: 'hot' } },
      notes: [
        { at: [-9.35, PT + 0.12, 5.85], title: 'all_greedy = True', text: '只要有一条 top_k > 1，就不走贪心这条路。' },
      ] },
    { title: '贪心 = argmax',
      text: 'all_greedy 为真，Sampler 直接对每排分数取最大值的下标（sampler_argmax）：不做 softmax、不除温度、不抽随机数。B 那排最高的是 26194（ Tokyo），C 那排是 21718（ Rome）【假设：示例输出，不是真实模型跑出来的】。',
      code: ['python/sglang/srt/layers/sampler.py', 200, 208],
      view: V_FRONT,
      state: { fn: fnP('Sampler.forward → sampler_argmax'), ...FB_DONE, logits: { set: 'P', arg: 'hot' }, samp: { p: 'gold', g: 'gold' }, nti: { v: [26194, 21718], mode: 'hot' } },
      notes: [
        { at: barAt('B', 5), title: '为什么不走 softmax', text: 'softmax 不改变谁最大【外部：数学】，贪心只要最大的那个，算概率是白算。' },
        { at: ntiAt('C'), title: 'next_token_ids', text: '一条一个，留在 GPU 上。分数相等时取下标小的（kernels/ops/sampling/__init__.py:129）【本机验证】。' },
      ] },
    { title: '写进 FutureMap 格 3、格 4',
      text: 'next_token_ids 交回调度器（tp_worker.py:843-847）。overlap 下 CPU 不等结果，先把它写进 FutureMap：一块常驻 GPU 的数组，格号就是 req_to_token 的行号（future_indices = req_pool_indices，scheduler.py:6275）。B 在行 3 → 格 3 = 26194；C 在行 4 → 格 4 = 21718。这次写排在 GPU 上，下一轮的前向直接从这里取输入，token 不必先回 CPU（细节见"FutureMap"零件）。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 874, 876],
      view: V(0.8, 2.6, 8.6, 8.4),
      state: { fn: fnP('Scheduler._relay_forward_payload'), ...FB_DONE, logits: LOGP, nti: { v: [26194, 21718], mode: 'gold' }, fmap: { v: [...FM0, 26194, 21718], own: [0, 0, 0, 'B', 'C'], mode: { 3: 'hot', 4: 'hot' }, link: 'hot' } },
      notes: [
        { at: fmAt(4), title: '格 4 先给 A、后给 C', text: '写之前格 4 装的是 A 最后采出的 13。行 4 先给 A、后给 C，格子跟着行号走；C 并没有继承 A 的任何东西。' },
        { at: fmAt(1), title: '未初始化', text: '没写过的格子是 torch.empty 留下的随便什么值（overlap_utils.py:358-364）。' },
        { at: fmAt(0), title: '格 0', text: '对应占位行 0，留给 CUDA graph 补出来的假条目（第 338-339 行注释，最后两步演）。' },
      ] },
    { title: 'copy 流拷回 CPU',
      text: 'CPU 侧也要这两个 token（判断结束、发给 Detokenizer），于是在 copy 流（三条 CUDA 流之一）上排一次 GPU → CPU 的异步拷贝：copy 流先等 forward 流，再拷 next_token_ids（managers/utils.py:287）。到这里这一轮只是"已发射"，GPU 未必算完；拷回的值下一轮处理结果时才读（见"结果处理"零件）。',
      code: ['python/sglang/srt/managers/scheduler.py', 6664, 6669],
      view: V_OUT,
      state: { fn: fnP('Scheduler._copy_result_to_cpu'), ...FB_DONE, logits: LOGP, nti: { v: [26194, 21718], mode: 'gold' }, fmap: { v: [...FM0, 26194, 21718], own: [0, 0, 0, 'B', 'C'], mode: { 3: 'trail', 4: 'trail' }, link: 'trail' }, cpu: { v: '[26194, 21718]', mode: 'hot' } },
      notes: [
        { at: [NX - 0.5, PT + 0.12, 8.45], title: 'CPU 上一份', text: '异步拷贝：CPU 发出指令就往下走，不等。' },
        { at: fmAt(3), title: 'GPU 上一份', text: '浅橙 = 上一步写的。下一轮的输入从这里取。' },
      ] },
    { title: '轮 B2：输入从格 3、格 4 取',
      text: '下一轮：轮 B2，前向 BC·D1，是 decode（每条只算 1 个新 token）。调度器给每条加了一个槽（22、23），seq_lens 变成 [11, 11]。input_ids 不是从 CPU 送来的：前向一开头按行号从 FutureMap 取，output_tokens_buf[[3, 4]] = [26194, 21718]，正是上一轮刚写进去的。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 176, 177],
      view: V_CARD,
      state: { fn: fnD('resolve_forward_inputs'), sb: 'D', sbHot: ['ids'], fmap: { v: [...FM0, 26194, 21718], own: [0, 0, 0, 'B', 'C'], mode: { 3: 'hot', 4: 'hot' } }, cpu: { v: '[26194, 21718]', mode: '' },
        vd: [{ t: ['output_tokens_buf[[3, 4]]', '= [26194, 21718]'], x: -3.3, z: RZ.ids, w: 5.2 }] },
      notes: [
        { at: sbAt('ids', 0, 2), title: '上一轮的输出 = 这一轮的输入', text: '26194（B）、21718（C）。' },
        { at: sbAt('ocl', 1, 2), title: '槽 22、23', text: 'B、C 这次新 token 的 K/V 写进这两个槽。' },
        { at: sbAt('pre'), title: 'decode 不用', text: 'prefix_lens / extend_lens 里还是旧值，decode 不读。' },
      ] },
    { title: 'decode：positions = seq_lens − 1',
      text: 'init_new 照样借用四个张量；decode 没有 extend 长度（extend_* 为 None，第 1079-1080 行）。positions 直接 = seq_lens − 1（下限截到 0）= [10, 10]：每条这次送的那个 token 是序列里的最后一个，位置 = 长度 − 1【本机验证】。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1326, 1328],
      view: V_FB,
      state: { fn: fnD('ForwardBatch.init_new'), sb: 'D', fb: 'D', fbRows: [...CARD, 'pre', 'ext', 'pos'], fbHot: ['pos'], links: LINKS4, vd: [{ t: ['clamp(seq_lens − 1, 0)', '= [11, 11] − 1 = [10, 10]'], x: VDX, z: 0.6, w: 4.8 }] },
      notes: [
        { at: fbAt('pos', 0, 2), title: 'B、C 都在位置 10', text: '两条都已有 11 个 token（位置 0–10），这次算的是位置 10 的那个。' },
        { at: fbAt('ext'), title: 'None', text: 'decode 时不建 extend 字段。' },
      ] },
    { title: '选路：decode 图能用',
      text: '_forward_raw 照样先判 ①：DECODE 属于能用图的模式；decode 图的 can_run_graph 还要求批大小不超过录过的最大批：2 ≤ max_bs 4【假设下推断：4 行小池子下最大是 4】。通过，回放 decode 图，后两条路不再看。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1014, 1018],
      view: V_ROUTE,
      state: { fn: fnD('DecodeCudaGraphRunner.can_run_graph'), fb: 'D', fbRows: [...CARD, 'pre', 'ext', 'pos'], fbGold: ['pos'], route: { hot: 'd', act: 'd' }, vd: [{ t: ['DECODE：能用图的模式', 'bs 2 ≤ max_bs 4 → 回放 decode 图'], x: 10.15, z: -0.6, w: 5.8 }] },
      notes: [
        { at: rcAt('d'), title: '① 成立', text: 'model_runner.py:2462-2466：直接回放，return，后面的分段图和即时执行都不看。' },
      ] },
    { title: '挑图：表里正好有 2',
      text: 'decode 图按批大小各录一张：图里每个张量的形状固定，批大小变了就得另录一张【外部：CUDA graph】。真实配置（max_bs 256）录 36 种批大小【本机验证】；我们假设的 4 行小池子下，表被截到 req_to_token 的行数，只录 1、2、4【假设下推断，未实跑】。挑"不小于 raw_bs 的最小一张"：表里正好有 2，bs = 2，不补。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1800, 1802],
      view: V(1.6, -8.0, 14.95, -3.4),
      state: { fn: fnD('DecodeCudaGraphRunner.load_batch'), route: { act: 'd' }, dbs: { pick: 2, raw: 2, mode: 'hot' }, vd: [{ t: ['bs = _pad_to_bucket(2, [1, 2, 4])', '= 2 → 不补'], x: 11.45, z: -4.6, w: 5.6 }] },
      notes: [
        { at: dbAt(4), title: '表里没有 3', text: '3 条时就得用 4 那张图，补 1 条（最后两步演）。' },
        { at: [6.9, PT + 0.1, ZDB], title: 'capture_bs', text: '真实配置的 36 种是 1、2、4、8、12、16、24、32……256；被 req_to_token 的行数截断见 base_cuda_graph_runner.py:117-124。' },
      ] },
    { title: '抄进图的固定缓冲',
      text: '图录的时候记住的是缓冲的地址，回放时就读那几块地址【外部：CUDA graph】，所以每次回放前要把这一批的输入抄进去：fill_from 把 input_ids、positions、out_cache_loc、req_pool_indices、seq_lens 抄进前 2 条。注意力要的元数据在图外填：FA3 的 page_table 抄 req_to_token 行 3、行 4 的前 11 格，cache_seqlens = [11, 11]（flashattention_backend.py:3726-3734）。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1814, 1822],
      view: V(5.2, -7.6, 14.95, -2.2),
      state: { fn: fnD('buffer_registry.fill_from'), dbs: { pick: 2, raw: 2, mode: 'gold' }, buf: { m: 'D', mode: 'hot' } },
      notes: [
        { at: bufAt(3, 2), title: '条 2、3 这张图不读', text: '缓冲按最大批 4 条开，bs = 2 的图只读前 2 条。' },
        { at: bufAt(0, 5), title: 'page_table（图外填）', text: '不是 fill_from 抄的，是注意力后端在图外填的元数据。行 3 = [1..8, 18, 19, 22]，行 4 = [1..8, 20, 21, 23]：注意力按它去 KV 池读历史 K/V（见"Qwen3"零件）。' },
      ] },
    { title: '一次回放 → [13, 13]',
      text: 'backend.replay 一次发射整张图：嵌入 → 28 层 → norm → lm_head，CPU 不再一个个算子地下指令，这就是录图省下的开销【外部：CUDA graph】。输出的 logits 先切回前 raw_bs 条（这里正好 2 条），图外照前面一样贪心 argmax → [13, 13]（两条都是"."）【假设：示例输出】，写进 FutureMap 格 3、格 4。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 2151, 2151],
      view: V(-7.0, 2.6, 8.6, 8.4),
      state: { fn: fnD('backend.replay → sampler_argmax'), dbs: { pick: 2, raw: 2, mode: 'gold' }, buf: { m: 'D', mode: '' }, logits: { set: 'D', arg: 'hot' }, nti: { v: [13, 13], mode: 'hot' }, fmap: { v: [...FM0, 13, 13], own: [0, 0, 0, 'B', 'C'], mode: { 3: 'hot', 4: 'hot' }, link: 'hot' },
        vd: [{ t: ['replay：嵌入 → 28 层 → norm → lm_head', 'logits[:raw_bs] → argmax'], x: -0.6, z: 2.85, w: 6.4 }] },
      notes: [
        { at: barAt('B', 2), title: '每条一排（示意）', text: '形状 [2, 151936]；decode 每条只有 1 个 token 位，不用再挑最后一位。' },
        { at: fmAt(3), title: '格 3、格 4 = 13', text: '下一轮 BC·D2 的输入，照此类推直到 BC·D7。' },
      ] },
    { title: '假设：这一轮有 3 条在跑',
      text: '【假设】演示时间线里批大小只有 1、2，从没补过。假设某一轮有 3 条在跑：表里没有 3，挑不小于 3 的最小一张 = 4，raw_bs = 3、bs = 4，补 1 条。补的这条不对应任何请求（不为它造 token 数据），fill_from 按每个缓冲的填充策略给它填：req_pool_indices、out_cache_loc、positions 填 0，seq_lens 填 1（FA3 的填充值，flashattention_backend.py:4116-4118）；input_ids 不清零（第 1840 行注释：补的位不读）。',
      code: ['python/sglang/srt/model_executor/cuda_graph_buffer_registry.py', 682, 695],
      view: V_HYP,
      state: { fn: ['DecodeCudaGraphRunner.load_batch', '假设：某一轮 3 条在跑'], hypo: true, dbs: { pick: 4, raw: 3, mode: 'hot' }, buf: { m: 'H', mode: 'hot' }, hpl: 'hot' },
      notes: [
        { at: bufAt(3, 3), title: '补的那条：行 0', text: 'req_pool_indices = 0：它读 req_to_token 行 0 的前 seq_lens = 1 格，那一格是槽 0。' },
        { at: [11.2, PT + 0.1, -0.45], title: '写进槽 0', text: 'out_cache_loc = 0：这条算出的一份没用的 K/V 写进槽 0。【推断：照各缓冲的填充策略读出，没在 GPU 上跑过】' },
        { at: dbAt(4), title: 'raw_bs = 3 → bs = 4', text: '3 条真的 + 1 条补的；真的那 3 条照常抄（虚线 = 假设，未造数据）。' },
      ] },
    { title: '假设：补的那条无害',
      text: '图照 4 条跑完，输出先切回前 raw_bs = 3 条（第 2171-2175 行），补的那条的 logits 不出图、不被采样。它碰过的地方都是专门留出的占位：req_to_token 的行 0（memory_pool.py:527-529 注释：补齐的批默认 req_pool_indices = 0，假读写落在这里无害）、KV 池的槽 0；FutureMap 的格 0、采样参数表的第 0 列同理（overlap_utils.py:338-339；sampling_params_pool.py:131-133）。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 2171, 2175],
      view: V_HYP2,
      state: { fn: ['DecodeCudaGraphRunner.execute', '假设：某一轮 3 条在跑'], hypo: true, dbs: { pick: 4, raw: 3, mode: 'gold' }, buf: { m: 'H', mode: '' }, hpl: 'trail', hlog: true, vd: [{ t: ['logits[: raw_num_token]', '→ 只留前 3 条'], x: 11.2, z: 0.8, w: 4.4 }] },
      notes: [
        { at: [HB.x, PT + 0.1, 0.1 + 3 * 0.65], title: '补的那条', text: '算了，但结果在这里切掉。' },
        { at: [11.2, PT + 0.1, -0.45], title: '对照另一种做法', text: '【外部】nano-vllm 给补的那条填槽号 −1，写 K/V 的内核见到 −1 直接跳过；SGLang 让它真写，写进没人用的槽 0。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: '一次前向：造批、选路、采样',
    intro: '调度器每一轮交来一个批，这一层把它变成一次前向：先造 ForwardBatch、算出每个 token 的位置，再选怎么跑（回放录好的 decode 图 / prefill 走分段图 / 即时执行），跑完 28 层取 logits、采样出下一个 token，写进 FutureMap 给下一轮当输入。用全局示例的两次前向：轮 B1 的 BC·P（B、C 各 2 个 token 的 prefill）和轮 B2 的 BC·D1（两条 decode），中间对照一次 A·P；最后两步是【假设】：一轮有 3 条时怎么补齐。画面左边是两张卡，中间是选路板，右边是各条路的工作区，前排是 logits、采样和 FutureMap。本场景另有约定：格子底色是请求的身份色（B 紫、C 棕、A 玫红）。',
    steps, set,
  };
}
