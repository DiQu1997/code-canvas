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
//   右：每条路的工作区。后排 = decode 图（批大小表、raw_bs / bs、图的固定缓冲）；中排 = 分段图（token 档位、两排 token 位、28 层的段与断点）
//   前排：采样参数；隐藏状态 → 每条一排 logits（示意）→ next_token_ids → FutureMap 的 5 格 → copy 流拷回 CPU
//
// 部件 → 源码（路径从仓库根写起；下面 srt/ = python/sglang/srt/）
//   两张卡、借用          ForwardBatch.init_new        srt/model_executor/forward_batch_info.py:1134-1142（借用的注释 :513）
//   extend 长度上 GPU     :1345-1352     positions / extend_start_loc  :2712-2723（GPU 上走同公式的 triton 版 :2696-2701）
//   decode 的 positions   :1326-1328     真 token 数  :1480-1482, 1504
//   开机录图              srt/managers/scheduler.py:1301-1303 → srt/model_executor/model_runner.py:1533-1543
//                         → srt/model_executor/model_runner_components/cuda_graph_setup.py:481-499（先 prefill 后 decode）；
//                         decode 录图喂假批 decode_cuda_graph_runner.py:1138
//   选路                  srt/model_executor/model_runner.py:2435-2444（① decode 图）, 2485-2509（② 分段图）, 2511-2514（③ 即时执行）
//   token 档位、2 倍上限  srt/model_executor/runner/prefill_cuda_graph_runner.py:205, 1579-1687（can_replay_locally）；档位表 srt/arg_groups/cuda_graph_hook.py:580-597
//   段与断点              srt/layers/radix_attention.py:260-301（@eager_on_graph；n / kv_n / cache_n :275-278）；
//                         attention_query_tokens 只在上下文并行时改 n（srt/layers/cp/padding.py:65-71）
//   批大小表、挑图        srt/model_executor/runner/base_cuda_graph_runner.py:88-125, 189-203；decode_cuda_graph_runner.py:1014-1018, 1801
//   固定缓冲与补齐        decode_cuda_graph_runner.py:1814-1822；srt/model_executor/cuda_graph_buffer_registry.py:666-713；
//                         seq_lens 的填充值 srt/layers/attention/flashattention_backend.py:4116-4118
//   回放、切回真实条数    decode_cuda_graph_runner.py:2151, 2171-2175
//   取最后一位的 logits   srt/layers/logits_processor.py:1155-1156
//   采样                  srt/sampling/sampling_params.py:328-331；srt/sampling/sampling_batch_info.py:73-76；srt/layers/sampler.py:200-208
//                         （_use_aiter 只在 ROCm 上为真：srt/utils/aiter.py:27-29）
//   FutureMap             srt/managers/overlap_utils.py:176-177（读）, 874-876（写）；srt/managers/scheduler.py:6275, 6659-6669
//   占位行 0 / 槽 0       srt/mem_cache/memory_pool.py:528-529；overlap_utils.py:338-339；srt/sampling/sampling_params_pool.py:131-133
//
// 颜色按 model-spec 第十一节。本场景另有约定：格子底色是请求的身份色（B 紫、C 棕、A 玫红）。
// 数据：story.md 7.6（BC·P、BC·D1、A·P）；positions、档位、批大小表、贪心规则照 .review/check/r4_forward_pieces.py 的输出。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const HOT = opts.threads.caller, INK = K.INK;
  const COL = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
  const GREY = STEEL, LGREY = '#e9ecef', DGREY = IRON, NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';
  // 零件主色是紫色，和 B 的身份色太近：地板、卡底一律用中性色
  const FNC = GREY, LINEC = '#868e96', FLOOR = '#efede7', BASE = '#dee2e6';
  const MAN = opts.threads.sched;
  const tint = (o) => K.shade(COL[o], 1.7);
  const U = '未初始化';

  // ── 尺寸
  const SW = 34, SD = 18, FT = 0.12, PT = FT + 0.06;
  // 卡片列（值列加宽到 5：4 格一排时每格 1.25，5 位数的 token id 也读得清）
  const SBN = [-16.8, -14.0], SBV = [-13.9, -8.9], LNK = -8.35, FBV = [-7.8, -2.8], FBN = [-2.7, 1.3];
  const mid = (r) => (r[0] + r[1]) / 2, wid = (r) => r[1] - r[0];
  const RZ = { mode: -7.2, bs: -6.4, ids: -5.6, rpi: -4.8, seq: -4.0, ocl: -3.2, pre: -2.4, ext: -1.6, pos: -0.8, esl: 0.0, ntp: 0.95 };
  const ROWS = [
    ['mode', 'forward_mode', 'forward_mode', '＝'], ['bs', 'reqs', 'batch_size'], ['ids', 'input_ids', 'input_ids', '＝'],
    ['rpi', 'req_pool_indices', 'req_pool_indices', '＝'], ['seq', 'seq_lens', 'seq_lens', '＝'], ['ocl', 'out_cache_loc', 'out_cache_loc', '＝'],
    ['pre', 'prefix_lens', 'extend_prefix_lens', '→'], ['ext', 'extend_lens', 'extend_seq_lens', '→'],
    ['pos', null, 'positions'], ['esl', null, 'extend_start_loc'], ['ntp', null, ['global_num_token_', 'non_padded_cpu']],
  ];
  const FNP = [-13.4, 2.75];                          // 函数牌（只在左卡的步出现）
  // 选路板、工作区
  const RX = 3.5, RW = 3.2, RLX = 5.35, WX0 = 5.6, WX1 = 16.4, WXC = (WX0 + WX1) / 2;
  const RC = { d: { z: -4.9, d: 1.7, t: ['① decode 图', '按批大小录好'] }, p: { z: -0.6, d: 1.7, t: ['② 分段图', '按 token 档位录好'] }, e: { z: 1.7, d: 0.8, t: ['③ 即时执行'] } };
  const TP = 0.75, NTK = 12, tokX = (i) => WX0 + TP * (i + 0.5), ZBK = -2.0, ZTK = { BC: -1.25, A: -0.45 }, ZSG = 0.3, ZSL = 1.12;
  const ROWX = 15.55;                                 // token 位那两排右端的行名
  const SEGW = { S: 0.8, A: 1.5, D: 0.5 }, SEQ = ['S', 'A0', 'S', 'A1', 'S', 'D', 'A27', 'S'], SEGX0 = WX0 + 0.47;
  const DBX = { 1: 9.3, 2: 10.5, 4: 11.7 }, ZDB = -7.25, ZCT = -6.45, ZBH = -5.88;
  const BZ = [-5.4, -4.85, -4.3, -3.75, -3.2, -2.65], XC = [9.05, 10.65, 12.25, 13.85], CW = 1.45;
  const BUFN = ['input_ids', 'positions', 'out_cache_loc', 'req_pool_indices', 'seq_lens', 'page_table（FA3）'];
  // 前排
  const HX = [-3.0, -2.0, -1.0, 0.0], ZH = 3.3, LZ = { B: 4.8, C: 6.9 }, barX = (i) => -5.5 + i * 0.6, ZTG = 8.35;
  const NX = 3.0, FZ = [3.3, 4.2, 5.1, 6.0, 6.9], FLX = 5.3, FVX = 6.9;
  const HB = { x: 7.1, w: 3.0 }, HLZ = 0.5, HLD = 1.0;                      // 假设步：横幅、4 条 logits 摆在分段图工作区的左半（那几步不显示分段图）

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
  // token 位那两排：BC·P 的 4 个 / A·P 的 10 个（牌子上写"哪条·位置"，和档位的数分开）
  const TOK = { BC: [['B', 8], ['B', 9], ['C', 8], ['C', 9]], A: [...Array(10).keys()].map((p) => ['A', p]) };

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
  // "录好的一串内核"（示意）：一排小方块装在一个框里
  function kernels(col = GREY) {
    const g = new THREE.Group(), n = 6, s = 0.42, gap = 0.14, w = n * s + (n - 1) * gap;
    for (let i = 0; i < n; i++) g.add(K.at(K.box(s, 0.18, s, col, 0.04), -w / 2 + s / 2 + i * (s + gap), 0, 0));
    g.add(K.at(frame(w + 0.3, s + 0.3, DGREY, 0.06), 0, 0, 0));
    return noShadow(g);
  }
  const cellX = (r, n, i) => r[0] + wid(r) * (i + 0.5) / n;
  const modeCol = (m, dflt) => (m === 'hot' ? HOT : m === 'gold' ? GOLD : m === 'trail' ? TRAIL : dflt);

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
  //   fn [函数, 小字]           函数牌 + Scheduler 主线程（只在左卡的步出现）
  //   sb 'P'|'D'  sbHot [行]     左卡 ScheduleBatch（BC·P / BC·D1）
  //   fb 'P'|'D'  fbRows [行] fbHot [行] fbGold [行] posN 显示几格 posMode {格: 颜色}    右卡 ForwardBatch
  //   links [行] linkHot [行]   两卡之间的"＝ / →"牌
  //   route { hot: 'd'|'p'|'e', act: 'd'|'p' }   选路板（hot = 这一步判的那张，act = 走上的那条路）
  //   rec                       开机录好的图：两条图路上各一串"录好的内核"、批大小表、档位表
  //   bucket { rows ['BC'] | ['BC','A'], pick, mode }   token 档位 + token 位（pick 属于最后一排）
  //   seg { hot 'attn' }  28 层的段与断点
  //   hid { hot [token 位] }    logits { set 'P'|'D', hot, arg 'hot'|'gold' }   samp { p }  采样参数
  //   nti { v, mode }           fmap { v[5], own[5], mode {格: 颜色}, link, old }   cpu { v, mode }
  //   dbs { pick, raw, mode }   decode 批大小表    buf { m 'D'|'H0'|'H', mode }  图的固定缓冲    hypo  假设横幅
  //   hpl  占位行 0 / 槽 0 两块牌     hlog  假设下 4 条 logits     vd [{ t, x, z, w }]  墨色结果牌
  function build(s, W) {
    // 函数牌 + 小人
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.4, 1.15, FNC, { h: 0.1 }), [FNP[0], PT - 0.04, FNP[1]]);
      W('man', () => person(MAN), [FNP[0] + 3.9, PT - 0.04, FNP[1] - 0.15]);
      W('manTag', () => plate('Scheduler 主线程', 2.6, 0.52, NAME, { h: 0.05 }), [FNP[0] + 4.1, PT - 0.04, FNP[1] + 0.9]);
    }
    // 左卡
    if (s.sb) {
      const D = SBD[s.sb], hot = new Set(s.sbHot || []);
      W('sbBase', () => noShadow(K.box(SBV[1] - SBN[0] + 0.3, 0.04, 7.35, BASE, 0.1)), [mid([SBN[0] - 0.15, SBV[1] + 0.15]), FT, -4.8]);
      W(`sbHead|${s.sb}`, () => plate(`ScheduleBatch · ${s.sb === 'P' ? '轮 11' : '轮 12'}`, SBV[1] - SBN[0], 0.6, PAPER, { h: 0.08, dash: INK }), [mid([SBN[0], SBV[1]]), PT, -8.1]);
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
      W(`fbHead|${s.fb}`, () => plate(`ForwardBatch · 前向 ${s.fb === 'P' ? 'BC·P' : 'BC·D1'}`, FBN[1] - FBV[0], 0.6, PAPER, { h: 0.08, dash: INK }), [mid([FBV[0], FBN[1]]), PT, -8.1]);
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
      W(`lnkBar|${k}|${lh.has(k)}`, () => noShadow(K.box(0.9, 0.04, 0.14, lh.has(k) ? HOT : LINEC, 0.02, { edges: false })), [LNK, PT, RZ[k]]);
      W(`lnk|${k}|${c}`, () => plate(sym, 0.62, 0.54, c, { h: 0.12, r: 0.15 }), [LNK, PT, RZ[k]]);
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
    if (s.route || s.bucket || s.seg) W('floorP', () => noShadow(K.box(WX1 - WX0, 0.03, 3.75, BASE, 0.08)), [WXC, FT, -0.575]);
    if (s.route) {
      W('floorE', () => noShadow(K.box(WX1 - WX0, 0.03, 0.8, BASE, 0.08)), [WXC, FT, RC.e.z]);
      W('eTxt', () => plate('逐个算子直接发射（本演示没走这条）', 6.2, 0.5, PAPER, { h: 0.05 }), [WXC, PT - 0.02, RC.e.z]);
    }
    // 开机录好的图（示意）
    if (s.rec) {
      W('recD', () => kernels(), [8.0, PT, -4.4]);
      W('recDTxt', () => plate(['一张图 = 录好的一串内核', '每种批大小录一张'], 4.4, 1.2, PAPER, { h: 0.05 }), [8.0, PT - 0.02, -3.2]);
      W('recP', () => kernels(), [8.0, PT, -0.9]);
      W('recPTxt', () => plate('每个 token 档位录一张', 4.4, 0.7, PAPER, { h: 0.05 }), [8.0, PT - 0.02, 0.0]);
    }
    // 分段图：档位 + token 位（画到第 12 档）
    if (s.bucket) {
      const B = s.bucket, rows = B.rows || ['BC'], lastRow = rows[rows.length - 1];
      const z0 = ZTK[rows[0]], z1 = ZTK[lastRow];
      for (const n of [4, 8, 12]) {
        const x = WX0 + TP * n, c = n === B.pick ? modeCol(B.mode, PAPER) : PAPER;
        W(`bk|${n}|${c}`, () => plate(`档 ${n}`, 1.3, 0.62, c, { h: 0.16 }), [x, PT, ZBK]);
        if (rows.length) W(`post|${n}|${rows.length}`, () => noShadow(K.box(0.06, 0.16, z1 - z0 + 0.8, DGREY, 0.01, { edges: false })), [x, PT, (z0 + z1) / 2]);
      }
      W('bkTxt', () => plate('token 档位', 1.6, 0.5, NAME, { h: 0.06 }), [WX0 + 0.9, PT, ZBK]);
      for (const r of rows) {
        const toks = TOK[r], z = ZTK[r], pick = r === lastRow ? B.pick : 0;
        W(`row|${r}`, () => plate(r === 'BC' ? 'BC·P' : 'A·P', 1.5, 0.62, NAME, { h: 0.06 }), [ROWX, PT, z]);
        for (let i = 0; i < NTK; i++) {
          if (i < toks.length) { const [o, p] = toks[i]; W(`tk${r}${i}`, () => plate(`${o}·${p}`, TP - 0.06, 0.62, tint(o), { h: 0.1 }), [tokX(i), PT, z]); }
          else if (i < pick) W(`tk${r}${i}|pad`, () => plate('补', TP - 0.06, 0.62, LGREY, { h: 0.06, dash: INK, ink: INK }), [tokX(i), PT, z]);
          else W(`tk${r}${i}|empty`, () => plate('', TP - 0.06, 0.62, LGREY, { h: 0.03 }), [tokX(i), PT, z]);
        }
      }
    }
    // 分段图：28 层的段与断点
    if (s.seg) {
      const hotA = s.seg.hot === 'attn';
      let x = SEGX0;
      SEQ.forEach((k, i) => {
        const w = SEGW[k[0]], cx = x + w / 2;
        if (k === 'S') W(`sg${i}`, () => plate('段', w, 0.95, GREY, { h: 0.22 }), [cx, PT, ZSG]);
        else if (k === 'D') W(`sg${i}`, () => noShadow(K.silk('…', w, 0.5, { ink: INK })), [cx, PT + 0.02, ZSG]);
        else W(`sg${i}|${hotA}`, () => plate(['注意力', `第 ${k.slice(1)} 层`], w, 0.95, hotA ? HOT : PAPER, { h: 0.1 }), [cx, PT, ZSG]);
        x += w + 0.08;
      });
      W('sgTxt', () => plate('28 层：段 = 按档位回放　注意力 = 断点处现算', 8.4, 0.5, PAPER, { h: 0.05 }), [SEGX0 + 4.3, PT - 0.02, ZSL]);
    }
    // decode 图：批大小表
    if (s.dbs) {
      const B = s.dbs;
      W('dbsTag', () => tag('capture_bs'), [6.9, PT, ZDB], GREY);
      for (const b of [1, 2, 4]) {
        const pk = b === B.pick, c = pk ? modeCol(B.mode, PAPER) : PAPER;
        W(`dbs|${b}|${c}|${pk}`, () => plate(String(b), 0.9, 0.62, c, { h: 0.24 }), [DBX[b], PT + (pk ? 0.14 : 0), ZDB]);
      }
      if (B.raw) {
        W(`raw|${B.raw}`, () => tag(`raw_bs = ${B.raw}`), [6.9, PT, ZCT], B.mode === 'hot' ? HOT : GREY);
        W(`bsT|${B.pick}`, () => tag(`bs = ${B.pick}`), [DBX[B.pick], PT, ZCT], B.mode === 'hot' ? HOT : GREY);
      }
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
        } else if (m === 'D') W(`bufCol${j}|unused`, () => plate(['这张图', '不读'], CW - 0.06, dz, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY, ink: DGREY }), [XC[j], PT, zc]);
        else if (j < 3) W(`bufCol${j}|h`, () => hyp(['真的', `第 ${j + 1} 条`], CW - 0.06, dz), [XC[j], PT, zc]);
        else if (m === 'H0') W('bufCol3|h0', () => ghost(['补的', '第 4 条'], CW - 0.06, dz), [XC[3], PT, zc]);
        else {
          for (let r = 0; r < 6; r++) W(`buf3.${r}|pad|${BUF.H[r]}|${s.buf.mode}`, () => plate(String(BUF.H[r]), CW - 0.12, 0.46, s.buf.mode === 'hot' ? HOT : PAPER, { h: 0.08 }), [XC[3], PT, BZ[r]]);
          W('buf3dash', () => dashRect(CW + 0.04, dz + 0.1, INK), [XC[3], PT + 0.1, zc]);
        }
      }
    }
    // 假设：横幅（摆在选路板的位置）、占位行 0 / 槽 0
    if (s.hypo) W('ban', () => hyp(['假设：某一轮', '有 3 条在跑', '（时间线里没有）'], HB.w, 1.5), [HB.x, PT, -1.35]);
    if (s.hpl) {
      const c = s.hpl === 'hot' ? HOT : TRAIL;
      W(`hpl1|${c}`, () => hyp('读：行 0 → 槽 0', 4.4, 0.7, c), [11.2, PT, -1.55]);
      W(`hpl2|${c}`, () => hyp('写：K/V → 槽 0', 4.4, 0.7, c), [11.2, PT, -0.55]);
      W(`hplL1|${c}`, () => line([[13.6, -2.42], [13.6, -1.55], [13.4, -1.55]], c), [13.6, PT, -2.42]);
      W(`hplL2|${c}`, () => line([[14.25, -2.42], [14.25, -0.55], [13.4, -0.55]], c), [14.25, PT, -2.42]);
    }
    if (s.hlog) {
      ['第 1 条的 logits', '第 2 条的 logits', '第 3 条的 logits'].forEach((t, i) => W(`hlog${i}`, () => hyp(t, 3.4, 0.62), [HB.x, PT, HLZ + i * HLD]));
      W('hlog3', () => plate('补的第 4 条：切掉', 3.4, 0.62, LGREY, { h: 0.05, opacity: 0.6, dash: INK, ink: INK }), [HB.x, PT, HLZ + 3 * HLD]);
      W('hlogCut', () => noShadow(K.box(3.9, 0.05, 0.1, HOT, 0.02, { edges: false })), [HB.x, PT + 0.02, HLZ + 2.5 * HLD]);
    }
    // 前排：隐藏状态
    if (s.hid) {
      const hot = new Set(s.hid.hot || []), lab = ['B·8', 'B·9', 'C·8', 'C·9'];
      HX.forEach((x, i) => { const c = hot.has(i) ? HOT : tint(T4[i]); W(`hid${i}|${c}`, () => plate(lab[i], 0.9, 0.56, c, { h: 0.1 }), [x, PT, ZH]); });
      W('hidTag', () => tag('hidden_states'), [-5.3, PT, ZH], GREY);
    }
    // 前排：每条一排 logits（示意）。柱子用请求的身份色（深一号），挑中的那根才变橙 / 金
    if (s.logits) {
      const L = s.logits;
      W('logTag', () => tag('next_token_logits'), [-2.2, PT, ZTG], GREY);
      for (const [o, peak, id, seed] of LOG[L.set]) {
        const z = LZ[o], bw = barX(11) - barX(0) + 0.8;
        W(`logId|${o}`, () => plate(o, 0.62, 0.62, COL[o], { h: 0.1 }), [-6.3, PT, z]);
        W(`logId2|${o}`, () => plate(o, 0.5, 0.5, COL[o], { h: 0.1 }), [1.75, PT, z]);
        W(`logBase|${o}`, () => noShadow(K.box(bw, 0.03, 0.8, tint(o), 0.06)), [(barX(0) + barX(11)) / 2, FT, z]);
        if (L.hot) W(`logHot|${o}`, () => frame(bw + 0.1, 0.9, HOT), [(barX(0) + barX(11)) / 2, PT - 0.02, z]);
        for (let i = 0; i < 12; i++) {
          const h = i === peak ? 0.55 : 0.08 + 0.24 * Math.abs(Math.sin(seed * 7.13 + i * 2.37));
          const c = i === peak && L.arg ? modeCol(L.arg, GREY) : K.shade(COL[o], 1.35);
          W(`bar|${L.set}|${o}|${i}|${c}`, () => noShadow(K.box(0.44, h, 0.5, c, 0.04)), [barX(i), FT, z]);
        }
        if (L.arg) { const c = modeCol(L.arg, PAPER); W(`logArg|${L.set}|${o}|${c}`, () => plate(String(id), 1.2, 0.44, c, { h: 0.06 }), [barX(peak), PT, z + 0.6]); }
      }
    }
    // 前排：采样参数
    if (s.samp) {
      W('spN', () => plate('SamplingParams', 2.9, 0.9, NAME, { h: 0.06 }), [-13.15, PT, 4.6]);
      W(`spV|${s.samp.p}`, () => plate(['temperature 0 → 1.0', 'top_k → 1'], 4.4, 0.9, modeCol(s.samp.p, PAPER), { h: 0.1 }), [-9.35, PT, 4.6]);
    }
    // 前排：next_token_ids
    if (s.nti) {
      W('ntiTag', () => tag('next_token_ids'), [NX, PT, 3.95], GREY);
      R2.forEach((o, i) => { const c = modeCol(s.nti.mode, tint(o)); W(`nti|${o}|${s.nti.v[i]}|${c}`, () => plate(`${o}：${s.nti.v[i]}`, 1.7, 0.62, c, { h: 0.1 }), [NX, PT, LZ[o]]); });
    }
    // 前排：FutureMap
    if (s.fmap) {
      const F = s.fmap, md = F.mode || {};
      W('fmTag', () => tag('FutureMap.output_tokens_buf'), [7.1, PT, 7.95], GREY);
      F.v.forEach((v, i) => {
        W(`fmL${i}`, () => plate(`格 ${i}`, 0.9, 0.72, PAPER, { h: 0.06 }), [FLX, PT, FZ[i]]);
        if (v === U) W(`fm${i}|U`, () => ghost(U, 2.0, 0.72), [FVX, PT, FZ[i]]);
        else { const c = modeCol(md[i], F.own && F.own[i] ? tint(F.own[i]) : PAPER); W(`fm${i}|${v}|${c}`, () => plate(F.own && F.own[i] ? `${F.own[i]}：${v}` : String(v), 2.0, 0.72, c, { h: 0.1 }), [FVX, PT, FZ[i]]); }
      });
      for (const [i, v] of Object.entries(F.old || {})) W(`fmOld${i}|${v}`, () => plate(`被盖掉：${v}（A 留下的）`, 3.3, 0.72, LGREY, { h: 0.05, opacity: 0.6, dash: INK, ink: INK }), [FVX + 2.8, PT, FZ[i]]);
      if (F.link) {
        const c = F.link === 'hot' ? HOT : F.link === 'trail' ? TRAIL : LINEC;
        W(`fmL3|${c}`, () => line([[NX + 0.85, LZ.B], [4.3, LZ.B], [4.3, FZ[3]], [4.85, FZ[3]]], c), [NX + 0.85, PT - 0.03, LZ.B]);
        W(`fmL4|${c}`, () => line([[NX + 0.85, LZ.C], [4.85, LZ.C]], c), [NX + 0.85, PT - 0.03, LZ.C]);
      }
    }
    if (s.cpu) {
      const c = modeCol(s.cpu.mode, PAPER);
      W(`cpu|${s.cpu.v}|${c}`, () => plate(['copy 流 → CPU 一份', s.cpu.v], 2.9, 1.0, c, { h: 0.1 }), [NX - 0.5, PT, 8.55]);
      W(`cpuL|${c}`, () => line([[NX, LZ.C + 0.31], [NX, 8.05]], s.cpu.mode === 'hot' ? HOT : LINEC), [NX, PT - 0.03, LZ.C + 0.31]);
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
  const lnkAt = (k) => [LNK, PT + 0.12, RZ[k]];
  const rcAt = (k) => [RX, PT + 0.12, RC[k].z];
  const bkAt = (n) => [WX0 + TP * n, PT + 0.18, ZBK];
  const tkAt = (r, i) => [tokX(i), PT + 0.12, ZTK[r]];
  const sgAt = (i) => { let x = SEGX0; for (let j = 0; j < i; j++) x += SEGW[SEQ[j][0]] + 0.08; return [x + SEGW[SEQ[i][0]] / 2, PT + 0.22, ZSG]; };
  const dbAt = (b) => [DBX[b], PT + 0.3, ZDB];
  const bufAt = (j, r) => [XC[j], PT + 0.1, BZ[r]];
  const hidAt = (i) => [HX[i], PT + 0.12, ZH];
  const barAt = (o, i) => [barX(i), FT + 0.4, LZ[o]];
  const ntiAt = (o) => [NX, PT + 0.12, LZ[o]];
  const fmAt = (i) => [FVX, PT + 0.12, FZ[i]];
  const vdAt = (x, z) => [x, PT + 0.1, z];

  const fnP = (f) => [f, '轮 11 · 前向 BC·P（prefill）'];
  const CARD = ['mode', 'bs', 'ids', 'rpi', 'seq', 'ocl'];
  const LINKS4 = ['mode', 'ids', 'rpi', 'seq', 'ocl'];
  const FBP = { fb: 'P' };
    const LOGP = { set: 'P', arg: 'gold' };
  const FM0 = [U, U, U];
  const FMBC = (v, mode, link, old) => ({ v: [...FM0, ...v], own: [0, 0, 0, 'B', 'C'], mode, link, old });
  const VDX = mid(FBV), VDZ = 2.45;                 // 右卡步的结果牌：右卡值列的正前方
  const V_SB = V(-17, -8.6, -8.4, 3.9), V_CARD = V(-17, -8.6, 1.6, -1.0), V_FB = V(-8.2, -8.7, 1.6, 3.0), V_ROUTE = V(1.6, -7.8, 16.6, 2.2), V_ROUTE2 = V(1.6, -7.8, 13.6, 2.2);
  const V_PRE = V(1.6, -3.7, 16.6, 1.4), V_SEG = V(5.0, -3.7, 16.6, 1.6), V_FRONT = V(-7.0, 2.6, 4.4, 8.8), V_HYP = V(5.2, -7.8, 15.0, 0.4), V_HYP2 = V(5.2, -6.4, 15.0, 4.0);

  const steps = [
    { title: '轮 11：接过一个批',
      text: '轮 11（调度循环转一圈叫一轮），调度器把 B、C 两条请求拼成一个批（ScheduleBatch），在这几行交给 ForwardBatch.init_new，准备跑一次前向 BC·P。这是 prefill（源码叫 EXTEND）：B、C 的前 8 个 token 前缀树里已有 A 当年算好的 K/V，所以这一批只送 4 个 token——B、C 各自的位置 8、9（位置从 0 数）。',
      code: ['python/sglang/srt/managers/tp_worker.py', 736, 743],
      view: V_SB,
      state: { fn: fnP('TpModelWorker.forward_batch_generation'), sb: 'P' },
      notes: [
        { at: sbAt('ids', 2, 4), title: 'input_ids：4 个 token', text: '左两格 6323、374 是 B 的 Japan is，右两格 15344、374 是 C 的 Italy is——和最上面 reqs 那一行的 B、C 上下对齐。' },
        { at: sbAt('rpi', 1, 2), title: '行 3、行 4', text: 'req_to_token 表一条请求一行，按位置记它的槽号；req_pool_indices 就是行号。空闲行从列表尾部拿：A 当年拿走 4、结束后还回；B、C 一次切走尾部两个 [3, 4]，按顺序 B 得 3、C 得 4。表只有 4 行是【假设】。' },
        { at: sbAt('ocl', 1, 4), title: '要写的 4 个槽', text: '这 4 个 token 的 K/V 写进槽 18–21（槽：KV 池里存一个 token 的 K/V 的位置；池子只有 32 个槽是【假设】）。' },
      ] },
    { title: 'init_new：借，不拷',
      text: 'ForwardBatch 装一次前向要的全部输入，由 init_new 现造。forward_mode 照抄 EXTEND，batch_size = len(seq_lens) = 2；input_ids、req_pool_indices、seq_lens、out_cache_loc 四个字段直接指向 ScheduleBatch 里的同一个张量对象，不复制（第 513 行注释写明是"借用"）。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1134, 1142],
      view: V_CARD,
      state: { sb: 'P', fb: 'P', fbRows: CARD, fbHot: CARD, links: LINKS4, linkHot: LINKS4 },
      notes: [
        { at: lnkAt('ids'), title: '＝ 同一个张量', text: '两边是同一块显存里的同一个张量，只是多了一个名字。源码没说为什么借；【推断】省掉一次拷贝。' },
        { at: fbAt('bs'), title: 'batch_size = 2', text: '条数 = len(seq_lens)。' },
      ] },
    { title: 'extend 长度拷上 GPU',
      text: 'prefill 还要知道每条"已有几个、这次算几个"：extend_prefix_lens = [8, 8]（前缀树命中的长度），extend_seq_lens = [2, 2]（这次要算的）。它们在 ScheduleBatch 里是 CPU 上的 Python 列表，这里各新造一个 GPU 张量（默认经 pinned 内存、非阻塞地拷），同时把原列表留作 CPU 镜像 *_cpu，CPU 侧再要用时不必从 GPU 读回。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1345, 1352],
      view: V_CARD,
      state: { sb: 'P', fb: 'P', links: [...LINKS4, 'pre', 'ext'], fbRows: [...CARD, 'pre', 'ext'], fbHot: ['pre', 'ext'], fbGold: ['bs'], linkHot: ['pre', 'ext'] },
      notes: [
        { at: lnkAt('pre'), title: '→ = 新拷一份', text: '和上面四个"＝"不同：这里是新造的 GPU 张量。' },
        { at: fbAt('ext', 1, 2), title: 'B、C 各算 2 个', text: '各算位置 8、9。' },
      ] },
    { title: 'positions：B 从 8 数起',
      text: 'positions 是这批里每个 token 的位置，模型拿它做位置编码（见"Qwen3"零件）。prefill 时逐条生成：从这条的 prefix_len 数起，数 extend_len 个。第一条 B：arange(8, 8 + 2) = [8, 9]；B 的位置 0–7 已在前缀树里，这次不送。代码框里是好读的 torch 版；H100 上实际走同一公式的 triton 内核（第 2696-2701 行）【推断：同一公式】。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 2712, 2720],
      view: V_FB,
      state: { ...FBP, fbRows: [...CARD, 'pre', 'ext', 'pos'], fbGold: ['bs'], posN: 2, posMode: { 0: 'hot', 1: 'hot' }, vd: [{ t: ['B：arange(8, 8 + 2)', '= [8, 9]'], x: VDX, z: VDZ, w: 4.4 }] },
      notes: [
        { at: fbAt('pos', 0, 4), title: 'B 的两个位置', text: '写在 positions 的第 0、1 个 token 位，和上面 input_ids 的 6323、374 一一对应。' },
        { at: vdAt(VDX, VDZ), title: '计算', text: 'prefix_len = 8，extend_len = 2。' },
      ] },
    { title: 'positions：C 也从 8 数起',
      text: '第二条 C 同样命中 8 个、算 2 个：arange(8, 10) = [8, 9]。两条拼起来 positions = [8, 9, 8, 9]：同一个位置号在一批里出现两次没关系，每条各算各的。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 2712, 2723],
      view: V_FB,
      state: { ...FBP, fbRows: [...CARD, 'pre', 'ext', 'pos'], fbGold: ['bs'], posN: 4, posMode: { 0: 'gold', 1: 'gold', 2: 'hot', 3: 'hot' }, vd: [{ t: ['C：arange(8, 10) = [8, 9]', 'cat → [8, 9, 8, 9]'], x: VDX, z: VDZ, w: 4.6 }] },
      notes: [
        { at: fbAt('pos', 2, 4), title: 'C 的两个位置', text: '橙 = 这一步写的；B 那两格上一步写完，变金 = 已算定。' },
      ] },
    { title: 'extend_start_loc = [0, 2]',
      text: 'extend_start_loc 记每条的 token 在这批里从第几个 token 位开始：先全填 0，再从第二条起放"前面各条 extend 长度的累加"：cumsum([2]) = [2]。所以 B 从第 0 个 token 位起、C 从第 2 个起。【推断】之后按条切分这一长串 token 时用。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 2721, 2722],
      view: V_FB,
      state: { ...FBP, fbRows: [...CARD, 'pre', 'ext', 'pos', 'esl'], fbGold: ['bs', 'pos'], fbHot: ['esl'], vd: [{ t: ['zeros_like → [0, 0]', '[1:] = cumsum([2]) → [0, 2]'], x: VDX, z: VDZ, w: 4.6 }] },
      notes: [
        { at: fbAt('esl', 1, 2), title: 'C 从第 2 位起', text: '对照上面的 input_ids：第 2 个 token 位是 15344，正是 C 的第一个。' },
      ] },
    { title: '记下真 token 数：4',
      text: '_init_num_token_non_padded 先数这批真有几个 token：num_tokens = len(input_ids) = 4。non_padded 是"不算补齐"：后面挑图时 token 数可能被向上凑大，这个数留着告诉后面"真的只有几个"。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1480, 1482],
      view: V_FB,
      state: { ...FBP, fbGold: ['bs', 'pos', 'esl'], fbHot: ['ntp'], vd: [{ t: ['len(input_ids) = 4'], x: VDX, z: VDZ, w: 4.0 }] },
      notes: [
        { at: fbAt('ntp'), title: '存进 …_cpu', text: '这个 4 在同一函数末尾存进 global_num_token_non_padded_cpu（CPU 上的一个整数）——这一行在下面第 1504 行，不在代码框里。分段图里每层的注意力只算这么多个（第 12 步）。' },
      ] },
    { title: '三条路：开机时就备好',
      text: '接下来要选这次前向怎么跑。三条路开机时就备好了：Scheduler 建好模型后调 init_cuda_graphs，先录 prefill 的分段图、再录 decode 图（cuda_graph_setup.py:481-499）。CUDA graph 是把一串 GPU 内核连同它们读写的地址录下来，之后一次发射【外部：CUDA graph】；形状是录死的，所以 decode 图按批大小每种录一张，分段图按 token 数每个档位录一张，录的时候喂的是一份假的批（decode_cuda_graph_runner.py:1138）。',
      code: ['python/sglang/srt/model_executor/model_runner.py', 1533, 1543],
      view: V_ROUTE,
      state: { route: {}, rec: true, dbs: {}, bucket: { rows: [], pick: 0 } },
      notes: [
        { at: rcAt('d'), title: '① decode 图', text: '每种批大小一张。真实配置录 36 种；本演示假设 req_to_token 只有 4 行，只录 1、2、4【假设下推断】。' },
        { at: rcAt('p'), title: '② 分段图', text: '每个 token 档位一张，默认 58 档：4、8、12、16、…、8192。"分段"是什么，第 12 步讲。' },
        { at: rcAt('e'), title: '③ 即时执行', text: '不录图，逐个算子直接发射。三个 runner 就是代码里的那三行。' },
      ] },
    { title: '选路①：不是 decode 图',
      text: 'ModelRunner._forward_raw 按顺序判三条路。① decode 图：forward_mode 要属于能用图的模式（DECODE 等，forward_mode.py:92-98），并且 decode 图自己的 can_run_graph 为真。这一批是 EXTEND，第一个条件就不成立，不回放。',
      code: ['python/sglang/srt/model_executor/model_runner.py', 2435, 2444],
      view: V_ROUTE2,
      state: { route: { hot: 'd' }, vd: [{ t: ['forward_mode = EXTEND', '能用 decode 图的模式吗？→ 否'], x: 10.6, z: -4.9, w: 5.6 }] },
      notes: [
        { at: rcAt('d'), title: '① 不成立', text: 'decode 图在第 20 步（下一轮的 decode）才用上。' },
      ] },
    { title: '选路②：4 个 token 凑档位',
      text: '② 分段图：先过 can_run_graph。它经 can_replay_locally 判一串条件（LoRA、输入嵌入、要不要 logprob、上下文上限……），本演示都不触发【推断】；然后看 4 ≤ 最大一档 8192，再把 4 向上凑到最近一档：_pad_to_bucket 二分找"不小于它的最小一档"，正好是 4。',
      code: ['python/sglang/srt/model_executor/runner/prefill_cuda_graph_runner.py', 1671, 1675],
      view: V_PRE,
      state: { route: { hot: 'p' }, bucket: { rows: ['BC'], pick: 4, mode: 'hot' }, vd: [{ t: ['padded_num_tokens', '= _pad_to_bucket(4, 档位表) = 4'], x: 11.0, z: -3.1, w: 5.6 }] },
      notes: [
        { at: bkAt(12), title: '档位表', text: '这里只画到 12；真实配置共 58 档、到 8192。' },
        { at: tkAt('BC', 2), title: '4 个 token 位', text: '牌子上写"哪条·位置"：C·8 是 C 的位置 8。4 个真 token 正好填满第 4 档，一个都不用补。' },
      ] },
    { title: '补齐不超过 2 倍：走分段图',
      text: '凑上去会多算补出来的 token 位，所以还要查：补齐后的数不能超过真 token 数的 2 倍（第 205 行的常量）。4 ≤ 4 × 2，通过；_forward_raw 那里并列的另几个条件本演示也满足，于是走分段图（model_runner.py:2485-2494）【推断：照源码逐条判断，没在 GPU 上跑】。',
      code: ['python/sglang/srt/model_executor/runner/prefill_cuda_graph_runner.py', 1681, 1687],
      view: V_PRE,
      state: { route: { hot: 'p', act: 'p' }, bucket: { rows: ['BC'], pick: 4, mode: 'gold' }, vd: [{ t: ['补齐后 4 ≤ 真 token 4 × 2', '→ 用分段图'], x: 11.0, z: -3.1, w: 5.6 }] },
      notes: [
        { at: vdAt(11.0, -3.1), title: '为什么限 2 倍', text: '源码注释（第 202-204 行）：回放会把补出的 token 位也真算一遍，档位稀的地方补多了，省下的发射开销抵不上多做的计算。真 token 数比最小一档还小时不查这条（第 1681 行），4 不是这种情况。' },
        { at: [RLX, PT + 0.05, RC.p.z], title: '走上这条路', text: '橙色短轨 = 这一次前向走的路。' },
      ] },
    { title: '分段回放：注意力现算',
      text: '回放前先把 4 个 token 的输入抄进第 4 档那张图的固定缓冲。"分段"是说图在每层的注意力处断开：断点之间的线性层、MLP 整段回放；到了注意力，跳出图即时执行（_eager_attention 带着 @eager_on_graph），并且只取真 token：代码框里 q[:n]、k[:kv_n]、v[:kv_n] 只把前 4 个交给注意力内核，cache_tokens=cache_n 让只有前 4 个的 K/V 写进 KV 池。n 是查询几个 token，kv_n 是这次新算的 K/V 几个，cache_n 是写进 KV 池几个，三个都是 4。',
      code: ['python/sglang/srt/layers/radix_attention.py', 289, 301],
      view: V_SEG,
      state: { bucket: { rows: ['BC'], pick: 4, mode: 'gold' }, seg: { hot: 'attn' }, vd: [{ t: ['n = kv_n = cache_n = 4', 'q[:4]、k[:4]、v[:4] → 注意力'], x: 11.0, z: -3.1, w: 5.6 }] },
      notes: [
        { at: sgAt(1), title: '注意力：现算', text: '"注意力在图外执行、只取前 n 个"照源码读出；为什么要这样是【推断】：注意力的形状随每条序列已有多长而变（B、C 各要读 10 个 K/V），录不进固定形状的图。整条路没在 GPU 上跑过。' },
        { at: sgAt(2), title: '段：回放', text: '两处断点之间的计算（线性层、MLP 等）按第 4 档录好，整段一次发射。一层里面怎么算见"Qwen3"零件。' },
        { at: vdAt(11.0, -3.1), title: '三个 4 从哪来', text: '在这个函数开头（上面第 275-278 行，不在代码框里）都取 global_num_token_non_padded_cpu = 4；第 278 行只在上下文并行（把一条序列拆到几张卡上）时改 n，本演示不改。' },
      ] },
    { title: '对照 A·P：10 个凑到 12',
      text: '换一次前向作对照：轮 1 的 A·P（A 的 prefill；那时前缀树是空的，10 个 token 全送）。10 不在档位表里，向上凑到 12，补 2 个 token 位；12 ≤ 10 × 2，照样走分段图，注意力只算前 10 个【推断】。这里补的是 token 位；decode 图补的是"条"（批里凑一条假请求），本演示的真实时间线里一次也没有，最后三步用假设演。',
      code: ['python/sglang/srt/model_executor/runner/base_cuda_graph_runner.py', 202, 203],
      view: V_SEG,
      state: { bucket: { rows: ['BC', 'A'], pick: 12, mode: 'hot' }, vd: [{ t: ['_pad_to_bucket(10) = 12：补 2 个 token 位', '12 ≤ 10 × 2 → 用图；注意力 n = 10'], x: 11.0, z: -3.1, w: 6.6 }] },
      notes: [
        { at: tkAt('A', 10), title: '补出来的 2 个 token 位', text: '只占图的固定缓冲，不对应任何请求；段照算、结果没人用，注意力不碰它们。' },
        { at: bkAt(12), title: '挑中第 12 档', text: '二分找不小于 10 的最小一档：12。上一排是 BC·P，4 个正好落在第 4 档。' },
      ] },
    { title: '回到 BC·P：只取每条最后一个',
      text: '回到 BC·P。28 层跑完，4 个 token 位各有一份隐藏状态，但下一个 token 只看每条的最后一个：last_index = cumsum(extend_seq_lens) − 1 = cumsum([2, 2]) − 1 = [1, 3]，也就是 B 的位置 9、C 的位置 9（这批 4 个 token 位里的第 1、3 个，从 0 数）。只拿这两份过 lm_head，得到 next_token_logits，形状 [2, 151936]：每条一排分数，词表里每个 id 一个。',
      code: ['python/sglang/srt/layers/logits_processor.py', 1155, 1156],
      view: V_FRONT,
      state: { hid: { hot: [1, 3] }, logits: { set: 'P', hot: true }, vd: [{ t: ['cumsum([2, 2]) − 1 = [1, 3]'], x: 2.6, z: 3.3, w: 3.4 }] },
      notes: [
        { at: hidAt(1), title: 'B·9 和 C·9', text: 'B 的位置 9、C 的位置 9：各条最后一个。位置 8 那两份隐藏状态不进 lm_head。' },
        { at: barAt('B', 3), title: '一排分数（示意）', text: '真实每排 151936 个，这里只画 12 根。上排 B、下排 C，两头都印着字母。' },
      ] },
    { title: '温度 0 早被改成 top_k = 1',
      text: '采样前先看参数。演示传的是 temperature = 0【演示参数】，这件事早在主进程建 SamplingParams 对象时就处理了：温度小于 1e-6（_SAMPLING_EPS）就改成 temperature = 1.0、top_k = 1。top_k = 1 是"只在分数最高的 1 个里挑"，也就是贪心，所以后面不会除以 0。',
      code: ['python/sglang/srt/sampling/sampling_params.py', 328, 331],
      view: V(-15.0, 3.2, -6.8, 6.0),
      state: { samp: { p: 'hot' } },
      notes: [
        { at: [-9.35, PT + 0.12, 4.6], title: '0 → 1.0，top_k → 1', text: 'A、B、C 三条都一样。' },
      ] },
    { title: '全是贪心 → argmax',
      text: '采样器先看这一批的 facts.all_greedy：各条 top_k 里最大的不超过 1 就为真（sampling_batch_info.py:74）；B、C 都是 1，为真。于是直接对每排分数取最大值的下标（sampler_argmax）：不做 softmax、不除温度、不抽随机数。B 那排最高的是 26194（" Tokyo"），C 那排是 21718（" Rome"）【假设：示例输出，不是真实模型跑出来的】。代码里 _use_aiter 那一支只在 AMD 显卡（ROCm）上走，H100 上走 else。',
      code: ['python/sglang/srt/layers/sampler.py', 200, 208],
      view: V_FRONT,
      state: { logits: { set: 'P', arg: 'hot' }, nti: { v: [26194, 21718], mode: 'hot' }, vd: [{ t: ['all_greedy：最大 top_k 1 ≤ 1 → True'], x: -2.2, z: 2.9, w: 5.8 }] },
      notes: [
        { at: barAt('B', 5), title: '为什么不走 softmax', text: 'softmax 不改变谁最大【外部：数学】，贪心只要最大的那个，算概率是白算。' },
        { at: ntiAt('C'), title: 'next_token_ids', text: '一条一个，留在 GPU 上。分数相等时取下标小的（kernels/ops/sampling/__init__.py:128-133）。' },
      ] },
    { title: '写进 FutureMap 格 3、格 4',
      text: 'next_token_ids 交回调度器。本演示开着 overlap（CPU 不等 GPU 算完就去排下一轮），所以调度器把它写进 FutureMap：一块常驻 GPU 的数组，格号就是行号（future_indices = req_pool_indices，scheduler.py:6275）。B 在行 3 → 格 3 = 26194；C 在行 4 → 格 4 = 21718。下一轮的前向直接从这里取输入，token 不必先回 CPU（细节见"FutureMap"零件）。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 874, 876],
      view: V(0.8, 2.6, 11.4, 9.2),
      state: { logits: LOGP, nti: { v: [26194, 21718], mode: 'gold' }, fmap: FMBC([26194, 21718], { 3: 'hot', 4: 'hot' }, 'hot', { 4: 13 }), cpu: { v: '[26194, 21718]', mode: '' } },
      notes: [
        { at: [FVX + 2.8, PT + 0.1, FZ[4]], title: '格 4：13 被盖掉', text: '写之前格 4 装的是 A 最后采出的 13（格子从不清空）。行 4 先给 A、后给 C，格子跟着行号走；C 并没有继承 A 的任何东西。' },
        { at: fmAt(1), title: '未初始化', text: '开机后从没写过的格子，是 torch.empty 留下的随便什么值（overlap_utils.py:358-364）。格 0 留给补出来的假条目（最后三步）。' },
        { at: [NX - 0.5, PT + 0.12, 8.55], title: 'CPU 也要一份', text: '判断结束、发给 Detokenizer 都在 CPU 上：copy 流随后把它异步拷回 CPU，CPU 发出指令就往下走、不等【外部：PyTorch 的非阻塞拷贝】；下一轮处理结果时才读（见"调度循环"零件）。' },
      ] },
    { title: '轮 12：输入从格 3、格 4 取',
      text: '下一轮：轮 12，前向 BC·D1（B、C 同批的第 1 次 decode，每条只算 1 个新 token）。调度器给每条加了一个槽（22、23），seq_lens 变成 [11, 11]。input_ids 不是从 CPU 送来的：前向一开头按行号从 FutureMap 取，output_tokens_buf[[3, 4]] = [26194, 21718]，正是上一轮刚写进去的。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 176, 177],
      view: V(-17, -8.7, -2.6, -0.9),
      state: { sb: 'D', sbHot: ['ids'], vd: [{ t: ['从 FutureMap 取：', 'output_tokens_buf[[3, 4]]', '= [26194, 21718]'], x: -5.6, z: RZ.ids, w: 5.0 }] },
      notes: [
        { at: sbAt('ids', 0, 2), title: '上一轮的输出 = 这一轮的输入', text: '26194（B）、21718（C）。' },
        { at: sbAt('ocl', 1, 2), title: '槽 22、23', text: 'B、C 这次新 token 的 K/V 写进这两个槽。' },
        { at: sbAt('pre'), title: 'decode 不用', text: 'prefix_lens / extend_lens 里还是旧值，decode 不读。' },
      ] },
    { title: 'decode：positions = seq_lens − 1',
      text: 'init_new 照样借用四个张量；decode 不建 extend 长度（两个字段是 None）。positions 直接 = seq_lens − 1（下限截到 0）= [10, 10]：每条这次送的那个 token 是序列里的最后一个，位置 = 长度 − 1。CUDA 上走同一公式的 JIT 内核【推断：同一公式】。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1326, 1328],
      view: V_FB,
      state: { fb: 'D', fbRows: [...CARD, 'pre', 'ext', 'pos'], fbHot: ['pos'], vd: [{ t: ['clamp(seq_lens − 1, 0)', '= [11, 11] − 1 = [10, 10]'], x: VDX, z: 0.6, w: 4.8 }] },
      notes: [
        { at: fbAt('pos', 0, 2), title: 'B、C 都在位置 10', text: '两条都已有 11 个 token（位置 0–10），这次算的是位置 10 的那个。' },
        { at: fbAt('ext'), title: 'None', text: 'decode 时不建 extend 字段。' },
      ] },
    { title: '选路①：这次 decode 图能用',
      text: '_forward_raw 照样先判 ①：DECODE 属于能用图的模式；decode 图的 can_run_graph 再看批大小——默认没关补齐，所以只比"不超过录过的最大批"：2 ≤ max_bs 4【假设下推断：4 行小池子下最大是 4】。通过，回放 decode 图，后两条路不再看（model_runner.py:2462-2467）。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1014, 1018],
      view: V_ROUTE2,
      state: { route: { hot: 'd', act: 'd' }, vd: [{ t: ['DECODE：能用图的模式', 'bs 2 ≤ max_bs 4 → 回放 decode 图'], x: 10.6, z: -0.6, w: 5.8 }] },
      notes: [
        { at: rcAt('d'), title: '① 成立', text: '直接回放、return，后面的分段图和即时执行都不看。' },
      ] },
    { title: '挑图：表里正好有 2',
      text: 'decode 图按批大小各录一张（第 8 步）。真实配置（max_bs 256）录 36 种批大小；本演示假设的 4 行小池子下，表被截到 req_to_token 的行数，只录 1、2、4【假设下推断，未实跑】。挑"不小于 raw_bs 的最小一张"：表里正好有 2，bs = 2，不补。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1800, 1802],
      view: V(1.6, -8.0, 15.0, -3.4),
      state: { route: { act: 'd' }, dbs: { pick: 2, raw: 2, mode: 'hot' }, vd: [{ t: ['bs = _pad_to_bucket(2, [1, 2, 4])', '= 2 → 不补'], x: 11.45, z: -4.6, w: 5.6 }] },
      notes: [
        { at: dbAt(4), title: '表里没有 3', text: '3 条时就得用 4 那张图、补 1 条（最后三步演）。' },
        { at: [6.9, PT + 0.1, ZDB], title: 'capture_bs', text: '真实配置的 36 种是 1、2、4、8、12、16、24、32……256；被 req_to_token 的行数截断见 base_cuda_graph_runner.py:117-124。' },
      ] },
    { title: '抄进图的固定缓冲',
      text: '图录的时候记住的是缓冲的地址，回放时就读那几块地址【外部：CUDA graph】，所以每次回放前要把这一批的输入抄进去：fill_from 把 input_ids、positions、out_cache_loc、req_pool_indices、seq_lens 抄进前 2 条。注意力的元数据在图外另填：FA3（FlashAttention 3，H100 上默认的注意力内核）要一张 page_table——每条一排槽号，就是 req_to_token 行 3、行 4 的前 11 格；cache_seqlens = [11, 11] 告诉它每条已有几个 K/V（flashattention_backend.py:3726-3734）。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1814, 1822],
      view: V(5.2, -7.6, 15.0, -2.2),
      state: { dbs: { pick: 2, raw: 2, mode: 'gold' }, buf: { m: 'D', mode: 'hot' } },
      notes: [
        { at: bufAt(3, 2), title: '条 2、3 这张图不读', text: '缓冲按最大批 4 条开，bs = 2 的图只读前 2 条。' },
        { at: bufAt(0, 5), title: 'page_table（图外填）', text: '行 3 = [1..8, 18, 19, 22]，行 4 = [1..8, 20, 21, 23]：注意力照它去 KV 池读历史 K/V（见"Qwen3"零件）。' },
      ] },
    { title: '一次回放 → [13, 13]',
      text: 'backend.replay 一次发射整张图：嵌入 → 28 层 → norm → lm_head，CPU 不再一个个算子地下指令，这就是录图省下的开销【外部：CUDA graph】。输出的 logits 先切回前 raw_bs 条（这里正好 2 条），图外照前面一样贪心 argmax → [13, 13]（两条都是"."）【假设：示例输出】，再写进 FutureMap 格 3、格 4。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 2151, 2151],
      view: V(-7.0, 2.6, 9.2, 8.8),
      state: { logits: { set: 'D', arg: 'hot' }, nti: { v: [13, 13], mode: 'hot' }, fmap: FMBC([13, 13], { 3: 'hot', 4: 'hot' }, 'hot'),
        vd: [{ t: ['replay：嵌入 → 28 层 → norm → lm_head', 'logits[:raw_bs] → argmax'], x: -1.6, z: 3.4, w: 6.4 }] },
      notes: [
        { at: barAt('B', 2), title: '每条一排（示意）', text: '形状 [2, 151936]；decode 每条只有 1 个 token 位，不用再挑最后一个。' },
        { at: fmAt(3), title: '格 3、格 4 = 13', text: '轮 13 的 BC·D2 从这里取输入，照此类推直到 BC·D7。' },
      ] },
    { title: '假设：3 条在跑，挑 4 号图',
      text: '【假设】下面三步不是本演示的时间线：真实时间线里 decode 批只有 1 条或 2 条，从没补过条。假设某一轮有 3 条在跑：表里没有 3，挑不小于 3 的最小一张 = 4，于是 raw_bs = 3、bs = 4，要补 1 条——批里凑一条假请求。它不对应任何请求，我们也不为它造 token 数据。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1800, 1802],
      view: V_HYP,
      state: { hypo: true, dbs: { pick: 4, raw: 3, mode: 'hot' }, buf: { m: 'H0' } },
      notes: [
        { at: dbAt(4), title: 'raw_bs = 3 → bs = 4', text: '3 条真的 + 1 条补的。虚线 = 假设。' },
        { at: bufAt(3, 2), title: '补的第 4 条', text: '它的缓冲里填什么，下一步看。' },
      ] },
    { title: '假设：补的那条填 0 和 1',
      text: 'fill_from 按每个缓冲的填充策略给补的那条填值：req_pool_indices、out_cache_loc、positions 填 0（ZERO），seq_lens 填 1（FA3 的填充值，flashattention_backend.py:4116-4118）；input_ids 不清零（第 1840 行注释：补的位不读）。于是它读 req_to_token 行 0 的前 1 格——那一格是槽 0；算出的一份没用的 K/V 也写进槽 0【推断：照填充策略读出，没在 GPU 上跑过】。',
      code: ['python/sglang/srt/model_executor/cuda_graph_buffer_registry.py', 682, 695],
      view: V_HYP,
      state: { hypo: true, dbs: { pick: 4, raw: 3, mode: 'gold' }, buf: { m: 'H', mode: 'hot' }, hpl: 'hot' },
      notes: [
        { at: bufAt(3, 3), title: 'req_pool_indices = 0', text: '→ 读 req_to_token 的行 0：占位行。' },
        { at: [11.2, PT + 0.1, -0.55], title: 'out_cache_loc = 0', text: '→ K/V 写进槽 0：KV 池的占位槽。' },
      ] },
    { title: '假设：补的那条无害',
      text: '图照 4 条跑完，输出先切回前 raw_bs = 3 条，补的那条的 logits 不出图、不被采样。它碰过的都是专门留的占位：req_to_token 的行 0（memory_pool.py:528-529 注释：补齐的批默认 req_pool_indices = 0，假读写落在这里无害）和 KV 池的槽 0；FutureMap 的格 0、采样参数表的第 0 列同理（overlap_utils.py:338-339；sampling_params_pool.py:131-133）。',
      code: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 2171, 2175],
      view: V_HYP2,
      state: { hypo: true, dbs: { pick: 4, raw: 3, mode: 'gold' }, buf: { m: 'H', mode: '' }, hpl: 'trail', hlog: true, vd: [{ t: ['logits[: raw_num_token]', '→ 只留前 3 条'], x: 11.8, z: 1.5, w: 4.4 }] },
      notes: [
        { at: [HB.x, PT + 0.1, HLZ + 3 * HLD], title: '补的那条', text: '算了，但结果在这里切掉。' },
        { at: [11.2, PT + 0.1, -0.55], title: '对照另一种做法', text: '【外部】另一个开源推理引擎 nano-vllm 给补的那条填槽号 −1，写 K/V 的内核见到 −1 直接跳过；SGLang 让它真写，写进没人用的槽 0。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: '一次前向：造批、选路、采样',
    intro: '调度器每一轮排好一个批（谁进批、写哪些槽都已定好），这一层把它变成一次 GPU 前向：造 ForwardBatch、算每个 token 的位置、选怎么跑、取 logits、贪心采样出下一个 token，写进 FutureMap 给下一轮当输入；结果怎么处理交给调度循环。主角是两条同时到达的请求 B、C，它们提示的前 8 个 token 和之前跑完的 A 相同。前向的记法：A·P = A 的 prefill，BC·P = B、C 同批的 prefill，BC·D1 = 它们同批的第 1 次 decode。主线是轮 11 的 BC·P 和轮 12 的 BC·D1，中间对照一次轮 1 的 A·P，最后三步是【假设】。格子底色是请求的身份色（B 紫、C 棕、A 玫红）。',
    steps, set,
  };
}
