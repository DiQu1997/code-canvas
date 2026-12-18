// ModelRunner · 显存与 CUDA graph：开机时一张卡的显存怎么被一截截分掉，decode 时挑一张录像回放。
//
// 比喻：后排一条"显存槽"，从左往右是这张卡的显存，一截截被占上；前排一个录像架，36 盘录像带按批大小从小到大立着。
//
// 部件 → 源码（nanovllm/engine/model_runner.py，除非另注）
//   灰色长槽                 这张卡的显存（total）；空着的地方 = 还没人用                        :106
//   深紫一截"权重"           建模型、装权重时就占上（默认设备已改成 cuda）                        :30-32
//                           （公式里减的是 used = total − free，权重之外还有 CUDA 运行时等，这里不细分）  :106-107
//   高柱（预热时）/ 淡色空位  预热：1 条 512 个 0 的假序列跑一次 prefill，量出前向的峰值显存；
//                           之后"峰值 − 当前"这一截被留空，给以后的前向放临时激活               :91-101, 108-109, 113
//   5 个浅青块 "5 块"          allocate_kv_cache：块数 = (total×0.9 − used − (peak − current)) // 每块字节，
//                           每卡每块 14 MiB；演示的假设显存数算出 5 块，申请 kv_cache (2,28,5,256,4,128)  :112-115
//   浅紫一截                 graph_pool：36 张录像共用的一个显存池（第一张录完时建）                :236, 242-245
//   右端空槽                 剩下没分出去的（10% 余量等）
//   录像架上 36 盘带         graph_bs = [1,2,4,8] + 16…512 每 16 一个，共 36；按从大到小的顺序录     :234, 238-246
//                           （前 4 盘和后面 32 盘之间留一道缝，对应列表的两段）
//   回放：被抽出的那盘 + 牌   decode、非 eager、批 ≤ 512：挑不小于批大小的最小一张，抄输入、回放      :197-211
//                           批 3 → 那张 4（多出的一行槽号填 -1）；批 2 → 正好那张 2
//
// 状态 { rank: 0|1, phase: null|'warmup'|'kv'|'graphs'|'ready'|'replay', bs: null|整数 }，默认 phase 'ready'
//   null    只有权重占了一截，其余空槽、录像架空
//   warmup  权重右边冒出一根高柱（峰值），涂成这一步的线程色
//   kv      高柱缩回成淡色空位；剩下的地方出现 5 个 KV 块，涂成线程色
//   graphs  浅紫的录像池出现、涂成线程色；录像架上的带从 512 那头往 1 那头依次立起来（动画时）
//   ready   全部分好，都是常色
//   replay  bs 选中的那盘带被抽高、涂成线程色，前面立一块"bs N"牌
//   线程色：rank 0 用 threads.caller（橙），rank 1 用 threads.r1（蓝）
export const demo = [
  { rank: 0, phase: null },
  { rank: 0, phase: 'warmup' },
  { rank: 0, phase: 'kv' },
  { rank: 0, phase: 'graphs' },
  { rank: 0, phase: 'ready' },
  { rank: 0, phase: 'replay', bs: 4 },
  { rank: 1, phase: 'replay', bs: 2 },
];

const GRAPH_BS = [1, 2, 4, 8];
for (let b = 16; b <= 512; b += 16) GRAPH_BS.push(b);    // 共 36 个
const NT = GRAPH_BS.length;
const NKV = 5;

export default function gpumem(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const group = new K.THREE.Group();
  const GREY = '#ced4da', STEEL = '#868e96', KVC = '#66d9e8';   // KVC：和 GPU 上的 KV cache 零件同色
  const WEIGHT = K.shade(color, 0.6), LIGHT = K.shade(color, 1.4), GHOST = K.shade(color, 1.6);
  const put = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;

  // ── 底板、名字
  const BASE = 0.14;
  put(K.box(w, BASE, d, color, 0.14), 0, 0, 0);

  // ── 后排：显存槽，从左往右是一张卡的显存
  const TRAY_X0 = -hw + 0.12, TRAY_X1 = hw - 0.12, TRAY_Z0 = -hd + 0.1, TRAY_Z1 = -0.55;
  const TRAY_H = 0.08, FLOOR = BASE + TRAY_H;
  const ZB = (TRAY_Z0 + TRAY_Z1) / 2, SD = TRAY_Z1 - TRAY_Z0 - 0.14;   // 各截的中心 z、深
  put(K.box(TRAY_X1 - TRAY_X0, TRAY_H, TRAY_Z1 - TRAY_Z0, STEEL, 0.06), (TRAY_X0 + TRAY_X1) / 2, BASE, ZB);
  const SEG = 0.46, TOP = FLOOR + SEG;
  const GAP = 0.035;
  let x = TRAY_X0 + 0.07;
  const span = (len) => { const m = x + len / 2; x += len + GAP; return m; };

  const WX = span(1.12), WL = 1.12;
  put(K.box(WL, SEG, SD, WEIGHT, 0.06), WX, FLOOR, ZB);
  put(K.silk('权重', 0.9, 0.5, { ink: '#ffffff' }), WX, TOP + 0.012, ZB);

  // 峰值：预热时是一根高柱；之后留成一截淡色空位
  const RL = 0.3, RX = span(RL);
  const SPIKE_H = 1.38 - FLOOR;
  const ridge = new K.THREE.Shape();                                // 从侧面看是一座山：底宽、顶窄
  ridge.moveTo(-SD / 2, 0); ridge.lineTo(SD / 2, 0); ridge.lineTo(0.12, 1); ridge.lineTo(-0.12, 1); ridge.closePath();
  const ridgeGeo = new K.THREE.ExtrudeGeometry(ridge, { depth: RL, bevelEnabled: false });
  ridgeGeo.translate(0, 0, -RL / 2);
  ridgeGeo.rotateY(Math.PI / 2);
  const spike = put(K.solid(ridgeGeo, color), RX, FLOOR, ZB);
  const ghost = put(K.box(RL, SEG, SD, GHOST, 0.05, { opacity: 0.45 }), RX, FLOOR, ZB);

  // KV 块
  const KL = 0.28, kvs = [];
  for (let i = 0; i < NKV; i++) kvs.push(put(K.box(KL, SEG, SD, KVC, 0.04), span(KL), FLOOR, ZB));
  const KVX = (kvs[0].position.x + kvs[NKV - 1].position.x) / 2;
  const kvText = put(K.silk('5 块', 1.3, 0.5), KVX, TOP + 0.012, ZB);

  // 录像池
  const PL = 0.46, PX = span(PL);
  const pool = put(K.box(PL, SEG, SD, LIGHT, 0.05), PX, FLOOR, ZB);

  // ── 中排：录像架，36 盘带按批大小从小到大（左 → 右）立着
  const SH_Z0 = -0.38, SH_Z1 = 0.78, SH_H = 0.06, SHELF = BASE + SH_H;
  put(K.box(w - 0.24, SH_H, SH_Z1 - SH_Z0, GREY, 0.06), 0, BASE, (SH_Z0 + SH_Z1) / 2);
  const TW = 0.072, TH = 0.3, TD = 0.5, PITCH = 0.103, SPLIT = 0.09;
  const TZ = SH_Z0 + 0.04 + TD / 2;
  const T0 = -(PITCH * (NT - 1) + SPLIT) / 2;
  const tapes = GRAPH_BS.map((bs, i) => put(K.box(TW, TH, TD, LIGHT, 0.02), T0 + i * PITCH + (i >= 4 ? SPLIT : 0), SHELF, TZ));
  const LZ = (TZ + TD / 2 + SH_Z1) / 2;                                // 架子前沿那条放牌子的地方
  const rackText = put(K.silk('36 张', 0.9, 0.4, { ink: K.inkOn(GREY) }), 1.35, SHELF + 0.012, LZ);
  const LIFT = 0.3;

  // 回放时的"bs N"牌：立在被抽出的那盘带正前方
  const tag = new K.THREE.Group();
  const tagBox = K.box(0.66, 0.06, 0.4, color, 0.05);
  tag.add(tagBox);
  const tagTexts = {};
  const tagText = (bs, hi) => {
    if (!tagTexts[bs]) {
      tagTexts[bs] = K.at(K.silk('bs ' + bs, 0.62, 0.36, { ink: '#ffffff' }), 0, 0.072, 0);
      tag.add(tagTexts[bs]);
    }
    for (const k in tagTexts) tagTexts[k].visible = +k === bs;
    K.paint(tagBox, hi);
  };
  put(tag, 0, SHELF, LZ);

  // ── 前排：名字，右前角留给小人
  put(K.silk(label, 2.8, 0.95, { sub, ink: K.inkOn(color) }), -hw + 0.12 + 1.4, BASE + 0.012, 1.5);

  // ── 状态
  const PHASES = [null, 'warmup', 'kv', 'graphs', 'ready', 'replay'];
  const target = (phase, sel) => ({
    spike: phase === 'warmup' ? 1 : 0,
    res: phase && phase !== 'warmup' ? 1 : 0,
    kv: ['kv', 'graphs', 'ready', 'replay'].includes(phase) ? 1 : 0,
    pool: ['graphs', 'ready', 'replay'].includes(phase) ? 1 : 0,
    tapes: ['graphs', 'ready', 'replay'].includes(phase) ? NT : 0,
    lift: phase === 'replay' && sel >= 0 ? 1 : 0,
  });
  let cur = target(null, -1), sel = -1, gen = 0;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const grow = (m, s) => { m.visible = s > 0.02; m.scale.y = Math.max(s, 0.001); };

  function apply(v) {
    cur = v;
    spike.visible = v.spike > 0.02;
    spike.scale.y = SEG + (SPIKE_H - SEG) * v.spike;
    ghost.visible = v.res > 0.02;
    ghost.material.opacity = 0.35 + 0.1 * v.res;
    kvs.forEach((m, i) => grow(m, clamp(v.kv * NKV - i)));
    kvText.visible = v.kv > 0.98;
    grow(pool, v.pool);
    tapes.forEach((m, i) => {
      grow(m, clamp(v.tapes - (NT - 1 - i)));          // 从 512 那头往 1 那头依次录
      m.position.y = SHELF + (i === sel ? LIFT * v.lift : 0);
    });
    rackText.visible = v.tapes > NT - 0.02;
    tag.visible = sel >= 0 && v.lift > 0.02;
    tag.scale.setScalar(Math.max(0.001, v.lift));
  }
  apply(cur);

  const legend = [
    { at: [WX, TOP, ZB],
      title: '权重先占一截',
      text: '建模型时权重就直接放在卡上；两卡时每卡约放一半。',
      ref: ['nanovllm/engine/model_runner.py', 30, 32] },
    { at: [RX, TOP, TRAY_Z1 - 0.07],
      title: '预热量出的峰值',
      text: '用 1 条 512 个 0 的假序列跑一次，量出前向最多要多少临时显存，这截留空。',
      ref: ['nanovllm/engine/model_runner.py', 92, 100] },
    { at: [kvs[3].position.x, TOP, ZB],
      title: '剩下的切成块',
      text: '总量×0.9 减已用、再减峰值余量，按每块 14 MiB 切；演示是 5 块。',
      ref: ['nanovllm/engine/model_runner.py', 112, 113] },
    { at: [tapes[20].position.x, SHELF + TH, TZ],
      title: '36 张录像',
      text: '批 1、2、4、8，再从 16 起每隔 16 到 512；用时挑够用的最小一张。',
      ref: ['nanovllm/engine/model_runner.py', 234, 238] },
  ];

  return {
    group,
    top: BASE,
    stand: [hw - 0.6, 1.5],
    legend,
    set(state, animate) {
      const s = state || {};
      const phase = PHASES.includes(s.phase) ? s.phase : (s.phase === undefined ? 'ready' : null);
      const hi = s.rank === 1 ? threads.r1 : threads.caller;
      const bs = Number(s.bs);
      const nextSel = phase === 'replay' && bs > 0 ? GRAPH_BS.findIndex((b) => b >= bs) : -1;

      // 颜色立刻到位：这一步在动的东西涂线程色，其余回常色
      K.paint(spike, hi);
      kvs.forEach((m) => K.paint(m, phase === 'kv' ? hi : KVC));
      K.paint(pool, phase === 'graphs' ? hi : LIGHT);
      tapes.forEach((m, i) => K.paint(m, i === nextSel ? hi : LIGHT));
      if (nextSel >= 0) {
        tagText(GRAPH_BS[nextSel], hi);
        tag.position.x = Math.max(-hw + 0.45, tapes[nextSel].position.x);
      }

      const to = target(phase, nextSel);
      const g = ++gen;
      if (nextSel !== sel) { sel = nextSel; tapes.forEach((m) => { m.position.y = SHELF; }); cur = { ...cur, lift: 0 }; }
      if (!animate) { apply(to); return; }
      const from = { ...cur };
      const ms = to.tapes !== from.tapes ? 600 : 420;
      K.tween(ms, (k) => {
        if (g !== gen) return;
        const v = {};
        for (const key in to) v[key] = from[key] + (to[key] - from[key]) * k;
        apply(v);
      });
    },
  };
}

// ───────────────────────── 进入内部：开机时显存一层层被分掉，decode 时挑一张录像回放 ─────────────────────────
//
// 画面是 3 × 2 六块台面（每块 10.6 见方）。后排是开机的前两件事，前排是录像和回放：
//   后左 A 预热：config 的三个数 → seq_len / num_seqs → 假序列 seqs[0]；底下一条“PyTorch 分配出去的显存”（current + 峰值记录）
//   后中 B 显存账：整张卡（total = used + free）；放大的那一截（留空 peak − current + 5 块 + 余 3.2）；算式牌；config.num_kvcache_blocks
//   后右 C 一块多大：num_kv_heads、head_dim → 2 × 28 × 256 × 4 × 128 × 2 = block_bytes
//   前左 D 录像架：graph_bs 的 36 个批大小（第一排 1、2、4、8，下面四排每排 8 个），录好的是实心带；底下的托盘 = graph_pool；回放时被抽出的那盘 = graph
//   前中 E 固定缓冲：input_ids / positions / slot_mapping / context_lens / block_tables / outputs 的前 4 行（各 512 行）
//   前右 F kv_cache：每层一行 K、一行 V，每行 5 格（= 5 块）；右边是拿到这两片的 Attention 和循环变量 layer_id
//
// 部件 → 源码（nanovllm/engine/model_runner.py，另注明的除外）
//   预热的三个数和两行局部变量          seq_len / num_seqs                                                  :94-96
//   假序列 seqs[0]（12 个“0”方块 + 字段）  Sequence([0] * 512)，num_scheduled_tokens = 512，块表空                  :97-99；sequence.py:19, 28
//   预热时不写缓存                        块表空 → 不算槽号（:149-150）；k_cache 是空张量 → 跳过 store（attention.py:57, 62）
//   PyTorch 显存条（权重 + 旋转表 + 临时张量）、峰值记录那根竖片   empty_cache / reset_peak / 跑一次 / 再 empty_cache    :92-93, :100-101
//   peak / current 名牌                    memory_stats 的 allocated_bytes.all.peak / current                      :108-109
//   整张卡那条 + used / free / total 名牌   mem_get_info；used = total − free                                       :106-107
//   0.9 那根线、放大的那一截、算式牌        int(total × gpu_memory_utilization − used − peak + current) // block_bytes   :113；config.py:12
//   config.num_kvcache_blocks = 5（金）     无条件覆盖 config 里的同名字段；必须 > 0                                 :113-114；config.py:18
//   一块多大的六个因子                     2 × 层数 × 256 × num_kv_heads × head_dim × itemsize                     :110-112
//   kv_cache 表（浅青格 = 显存里的 KV）      torch.empty(2, 28, 5, 256, 4, 128)                                      :115
//   Attention 牌 + 左边金色的 “K · [0, n]”  module.k_cache = kv_cache[0, n]，v_cache = kv_cache[1, n]，layer_id += 1  :116-121
//   E 的六条缓冲                          capture_cudagraph 里建的全零张量；最后存成 graph_vars                     :226-233, :250-257
//   D 的 36 盘带                          graph_bs = [1, 2, 4, 8] + range(16, 513, 16)；倒着录，录进同一个池         :234-248
//   回放：被抽出的带、bs / graph 名牌       不是 prefill、不 eager、bs ≤ 512 → 挑 ≥ bs 的最小一张                      :197-202
//   E 的行 3（槽号 -1、长度 0）             fill_(-1) / zero_() 之后只抄前 bs 行                                     :203-210
//   F 里的橙色小片（槽 767 / 786 / 1034）   store_kvcache_kernel：槽号 -1 的那一行直接 return                         attention.py:21-30
//   橙 / 蓝小人 + 函数牌                   rank 0 / rank 1 的主线程，各在自己的卡上把这些做一遍                      :26-37
//
// 颜色按 model-spec 第十一节：橙 = 这一步读写的；浅橙 = 前几步动过；金 = 算定的值；墨色牌 = 计算 / 比较结果，用完就收；
// 深灰白字 = 变量名牌；虚线边 = 假设的数 / 还不存在 / 已不存在；浅青 = KV 块（和 GPU 上的 KV cache 零件同色）；浅紫 = 录好的 CUDA graph。
// 数据：story.md 第 7.1、7.3、7.7 节（显存数是【假设】，第 3 轮批大小 3），一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, R1 = opts.threads.r1, INK = K.INK;
  const PAPER = '#fffaf0', LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057';
  const GOLD = '#e0b34a', PALE = '#ffc9a8', PADC = '#f1f3f5', TRAYC = '#dee2e6', KVC = '#66d9e8';
  const FNC = K.shade(color, 1.65), WEIGHT = K.shade(color, 0.6), TAPE = K.shade(color, 1.4), POOL = K.shade(color, 1.75);

  // ── 尺寸：六块台面，各 10.6 见方；PAD[k] = [x0, z0]
  const W = 33, D = 22, FT = 0.12, PT = FT + 0.04, Y = PT + 0.45, PS = 10.6;
  const PAD = { A: [-16.2, -10.8], B: [-5.3, -10.8], C: [5.6, -10.8], D: [-16.2, 0.2], E: [-5.3, 0.2], F: [5.6, 0.2] };

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  function dashRect(w, d, col, t = 0.06) {
    const g = new THREE.Group(), DL = 0.22, GAP = 0.13;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = Math.max(step - GAP, 0.04);
        const m = K.box(horiz ? l : t, 0.03, horiz ? t : l, col, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, true, -d / 2); side(w, true, d / 2); side(d, false, -w / 2); side(d, false, w / 2);
    return noShadow(g);
  }
  // 实线方框（四根细条），框住一块要指出来的地方；原点在底面中心
  function frame(w, d, col, t = 0.08, h = 0.4) {
    const g = new THREE.Group(), bar = (bw, bd) => K.box(bw, h, bd, col, 0.02, { edges: false });
    g.add(K.at(bar(w, t), 0, 0, -d / 2), K.at(bar(w, t), 0, 0, d / 2), K.at(bar(t, d), -w / 2, 0, 0), K.at(bar(t, d), w / 2, 0, 0));
    return noShadow(g);
  }
  // 印着字的平板，原点在底面中心；多行各占一等份。o.opacity 半透明，o.dash 虚线边颜色。userData.tint = 板身
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length, box = K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined);
    g.add(box); g.userData.tint = box;
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.12, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.62) => plate(t, w, d, col, { h: 0.1 });
  const gold = (t, w, d = 0.62) => plate(t, w, d, GOLD, { h: 0.12 });
  const ghost = (t, w, d = 0.62) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY });
  const assumed = (t, w, d = 0.62) => plate(t, w, d, PAPER, { h: 0.1, dash: INK });   // 虚线边 = 演示假设的数
  const name = (t, w, d = 0.62) => plate(t, w, d, NAME, { h: 0.08 });
  const ink = (lines, w, d) => plate(lines, w, d, INK, { h: 0.1 });
  const label = (t, w, d = 0.4, col = DGREY) => K.silk(t, w, d, { ink: col });
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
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
  function person(col, tag) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    g.add(K.at(K.silk(tag, 1.0, 0.34, { ink: INK }), 0, 0.012, 0.58));
    return g;
  }
  // 显存条的一截：宽 w（x），原点在底面中心
  function seg(w, d, col, text, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.22;
    const box = K.box(Math.max(w, 0.02), h, d, col, 0.03, o.opacity ? { opacity: o.opacity } : undefined);
    g.add(box); g.userData.tint = box;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    if (text) g.add(K.at(K.silk(text, Math.max(w - 0.12, 0.2), d * 0.7, { ink: o.ink || K.inkOn(col) }), 0, h + 0.012, 0));
    return noShadow(g);
  }

  // ── 常驻：地板、六块台面
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const k in PAD) {
    const [x0, z0] = PAD[k];
    put(group, noShadow(K.box(PS, PT - FT, PS, PADC, 0.12)), x0 + PS / 2, FT, z0 + PS / 2);
  }
  const TITLES = {
    A: ['预热', '量一下前向要多少临时显存'], B: ['显存账', '用了多少、还能给 KV 多少'], C: ['一块多大', '一个 KV 块占几字节'],
    D: ['录像架', '36 张 CUDA graph'], E: ['固定缓冲', '录像读写的 6 块地址'], F: ['kv_cache', '切成 5 块，分给 28 层'],
  };

  // ── A 预热
  const A_CFG = [['max_num_batched_tokens', '512'], ['max_model_len', '4096'], ['max_num_seqs', '512']];
  const cfgZ = (i) => -8.25 + 0.65 * i, locZ = (i) => -5.95 + 0.75 * i;
  const SEQ_Z = -4.15, TOK_Z = -3.42, FLD_Z = -2.7, tokX = (i) => -14.0 + 0.6 * i;
  const BP0 = -15.8, MP = 8.8 / 700, BPZ = -1.15, BPD = 0.7, pxm = (m) => BP0 + m * MP;   // PyTorch 显存条：0…700 MiB
  // ── B 显存账
  const MD = 9.8 / 2048, dxm = (m) => -4.9 + m * MD, DZ = -7.4, DD = 0.8;                 // 整张卡：0…2048 MiB
  const MK = 9.8 / 123.2, kxm = (m) => -4.9 + m * MK, KZ = -4.5, KD = 0.9;                // 放大：used 之后的 123.2 MiB
  // ── C 一块多大
  const fx = (k) => 6.45 + 1.68 * k, FZ = -5.05;
  // ── D 录像架
  // 第一排是 [1, 2, 4, 8]；下面四排每排 8 个：16…128、144…256、272…384、400…512（从左往右、从上往下就是列表的顺序）
  const tcol = (i) => (i < 4 ? i : (i - 4) % 8), trow = (i) => (i < 4 ? 0 : 1 + Math.floor((i - 4) / 8));
  const tx = (i) => -15.2 + 1.22 * tcol(i), tz = (i) => 3.3 + 1.0 * trow(i), SLOT = [-7.6, 9.3];
  // ── E 固定缓冲
  const ecx = (j) => -2.0 + 1.3 * j, erz = (i) => 3.6 + 0.9 * i;
  const BUF = ['input_ids', 'positions', 'slot_mapping', 'context_lens', 'block_tables', 'outputs'];
  const BK = ['ids', 'pos', 'slot', 'lens', 'tab', 'out'];
  const BV0 = { ids: ['0', '0', '0', '0'], pos: ['0', '0', '0', '0'], slot: ['0', '0', '0', '0'], lens: ['0', '0', '0', '0'],
    tab: ['0, 0, 0', '0, 0, 0', '0, 0, 0', '0, 0, 0'], out: ['0', '0', '0', '0'] };
  const BV1 = { ...BV0, ids: ['A#1', 'B#1', 'C#1', '0'], pos: ['767', '530', '10', '0'] };
  const BV2 = { ...BV1, slot: ['767', '786', '1034', '-1'], lens: ['768', '531', '11', '0'], tab: ['0, 1, 2', '0, 1, 3', '4, -1, -1', '0, 0, 0'] };
  // ── F kv_cache
  const fcx = (b) => 6.3 + 0.98 * b, LAYERS = [0, 1, 2, 27];
  const frz = (r, kv) => 3.85 + 1.4 * r + (r === 3 ? 0.45 : 0) + 0.58 * kv;
  const IDX_X = 11.62, ATT_X = 13.68, LID_X = 15.45;

  // ── 状态 → 画面（和 BlockManager 的内部场景同一套做法：每件东西按名字建一次，之后只改显隐、位置、颜色）
  // 状态字段（都可省）：
  //   titles               第 1 步：六块台面的名字
  //   fn [函数, 小字], fz   函数牌 + 两个小人站在哪块台面
  //   A：cfg  config 三行；loc 1 | 'calc'（带算式）；seq 1 | 'new' | 'run'；pbar  PyTorch 显存条；pact 'hot' | 'gone'；
  //      needle 'curHot' | 'cur' | 'hot' | 'pale' | 'idle'；ptags 1 | 'hot'
  //   B：dbar；dtags 1 | 'hot'；dkv  整张卡上的 KV；kbar 'budget' | 'ghost' | 'solid'；nkb 1 | 'hot'
  //   C：cin；heads 1 | 'hot'；bytes 1 | 'hot'
  //   F：kv 1 | 'hot'；col2；attn；disp 已分发几行（0 / 1 / 4）；dispHot [行]；lid [值, 行 | 'end']；writes；hypo
  //   E：buf 1 | 'hot'；bv 0 / 1 / 2；bhot [BK…]；col3；rowl；gv 1 | 'hot'；outv 2（前 3 行读、行 3 丢掉）；ret
  //   D：tapes 'list' | 'first' | 'all'；thot 批大小；pool 1 | 'hot'；gtag；sel 选中的批大小；play；bs；jump
  //   res [行, x, z, w, d]  墨色结果牌；banner 'hypo'
  function build(s, want) {
    const fnHere = (k) => s.fn && s.fz === k;
    // 第 1 步：台面名字
    if (s.titles) for (const k in TITLES) {
      const [x0, z0] = PAD[k];
      want('title' + k, () => K.silk(TITLES[k][0], 8.6, 1.7, { ink: INK }), [x0 + PS / 2, PT + 0.012, z0 + PS / 2]);
      want('titleS' + k, () => K.silk(TITLES[k][1], 9.4, 1.3, { ink: INK }), [x0 + PS / 2, PT + 0.012, z0 + PS / 2 + 1.65]);
    }
    // 函数牌 + 两个小人
    if (s.fn) {
      const [x0, z0] = PAD[s.fz];
      const big = !!s.titles;                                      // 第 1 步看全貌：函数牌做大
      want('fn|' + s.fz + '|' + big + '|' + s.fn.join('|'), () => (big ? plate(s.fn, 9.0, 2.4, FNC) : plate(s.fn, 6.0, 1.45, FNC)), [x0 + (big ? 4.7 : 3.1), PT, z0 + (big ? 1.4 : 0.9)]);
      want('man0|' + s.fz, () => person(CALL, 'rank 0'), [x0 + (big ? 8.4 : 6.75), PT, z0 + (big ? 3.1 : 0.75)]);
      want('man1|' + s.fz, () => person(R1, 'rank 1'), [x0 + (big ? 9.6 : 7.95), PT, z0 + (big ? 3.1 : 0.75)]);
    }

    // ── A 预热
    if (s.cfg) {
      want('cfgH', () => label('config 里的三个数', 4.6, 0.4), [-13.75, PT + 0.012, -8.9]);
      A_CFG.forEach(([n, v], i) => {
        want('cfgN' + i, () => plate(n, 4.7, 0.56, LGREY, { h: 0.06 }), [-13.75, PT, cfgZ(i)]);
        want('cfgV' + i, () => cell(v, 1.4, PAPER, 0.56), [-10.6, PT, cfgZ(i)]);
      });
    }
    if (s.loc) {
      const hot = s.loc === 'calc';
      [['seq_len', '512', 'min(512, 4096) = 512'], ['num_seqs', '1', 'min(512 // 512, 512) = 1']].forEach(([n, v, f], i) => {
        want('locN' + i, () => name(n, 2.4), [-14.8, PT, locZ(i)]);
        want(`locV${i}|${hot ? 1 : 0}`, () => (hot ? cell(v, 1.3, CALL) : gold(v, 1.3)), [-12.85, PT, locZ(i)]);
        if (hot) want('locF' + i, () => ink(f, 6.0, 0.62), [-8.85, PT, locZ(i)]);
      });
    }
    if (s.seq) {
      const run = s.seq === 'run';
      want('seqN', () => name('seqs[0]', 1.7), [-15.15, PT, SEQ_Z]);
      want('seqH|' + (s.seq === 'new' ? 1 : 0), () => cell('Sequence([0] × 512) · seq_id 0', 8.3, s.seq === 'new' ? CALL : PAPER), [-10.1, PT, SEQ_Z]);
      for (let i = 0; i < 12; i++) want('tok' + i, () => plate('0', 0.5, 0.5, PAPER, { h: 0.12 }), [tokX(i), PT, TOK_Z], run ? CALL : PAPER);
      want('tokMore', () => label('… 共 512 个', 1.9, 0.42, INK), [-6.85, PT + 0.012, TOK_Z]);
      want('seqF0', () => cell('num_scheduled_tokens = 512', 5.2, PAPER, 0.56), [-13.4, PT, FLD_Z]);
      want('seqF1', () => ghost('block_table = []', 3.6, 0.56), [-8.85, PT, FLD_Z]);
    }
    if (s.pbar) {
      want('pTitle', () => label('PyTorch 分配出去的显存（0 … 700 MiB）', 5.4, 0.4), [-13.1, PT + 0.012, -1.95]);
      want('pTrack', () => noShadow(K.box(8.8, 0.04, BPD + 0.1, TRAYC, 0.04)), [BP0 + 4.4, PT, BPZ]);
      want('pW', () => seg(568.5 * MP, BPD, WEIGHT, '权重（每卡半份）568.5 MiB'), [pxm(284.25), PT, BPZ]);
      want('pR', () => seg(21.5 * MP, BPD, MGREY), [pxm(579.25), PT, BPZ]);
      if (s.needle === 'curHot') want('pRL', () => label('cos/sin 表等 21.5', 2.0, 0.4, INK), [pxm(579.25) + 0.2, PT + 0.012, -1.95]);
      if (s.pact === 'hot') {
        want('pA|hot', () => seg(50 * MP, BPD, CALL), [pxm(615), PT, BPZ]);
        want('pAL', () => label('临时张量', 1.5, 0.4, INK), [pxm(615) - 0.9, PT + 0.012, -1.95]);
      } else if (s.pact === 'gone') {
        want('pA|gone', () => seg(50 * MP, BPD, LGREY, null, { opacity: 0.45, dash: DGREY, h: 0.12 }), [pxm(615), PT, BPZ]);
        if (!s.ptags) want('pAG', () => label('临时张量（已释放）', 2.6, 0.4, DGREY), [pxm(615) - 1.4, PT + 0.012, -1.95]);
      }
      const n = s.needle || 'idle', atCur = n === 'curHot' || n === 'cur';
      const ncol = n === 'curHot' || n === 'hot' ? CALL : n === 'pale' ? PALE : DGREY;
      want('needle', () => { const g = new THREE.Group(), m = K.box(0.07, 0.32, BPD + 0.2, DGREY, 0.02); g.add(m); g.userData.tint = m; return noShadow(g); },
        [pxm(atCur ? 590 : 640), PT, BPZ], ncol);
      want('needleL', () => label('↑ 峰值记录（最高水位线）', 2.6, 0.42, INK), [Math.min(pxm(atCur ? 590 : 640) + 1.15, -6.95), PT + 0.012, -0.5]);
      if (s.ptags) {
        const hv = s.ptags === 'hot';
        want('ptPN', () => name('peak', 1.0, 0.55), [-9.9, PT, -1.95]);
        want('ptPV|' + hv, () => (hv ? plate('640 MiB', 1.5, 0.55, CALL, { h: 0.1, dash: INK }) : assumed('640 MiB', 1.5, 0.55)), [-8.55, PT, -1.95]);
        want('ptCN', () => name('current', 1.4, 0.5), [-11.2, PT, -0.5]);
        want('ptCV|' + hv, () => (hv ? plate('590 MiB', 1.5, 0.5, CALL, { h: 0.1, dash: INK }) : assumed('590 MiB', 1.5, 0.5)), [-9.65, PT, -0.5]);
      }
    }

    // ── B 显存账
    if (s.dbar) {
      want('dTitle', () => label('cuda:0 整张卡', 2.9, 0.42, INK), [-0.3, PT + 0.012, -8.25]);
      want('dTrack', () => noShadow(K.box(9.9, 0.04, DD + 0.1, TRAYC, 0.04)), [0, PT, DZ]);
      want('dUsed', () => seg(1720 * MD, DD, MGREY, '已占：权重、预热留下的、CUDA 运行时……', { ink: INK }), [dxm(860), PT, DZ]);
      want('dFree', () => seg(328 * MD, DD, PAPER, null), [dxm(1884), PT, DZ]);
      if (s.dkv) want('dKV', () => seg(70 * MD, DD, KVC, null, { h: 0.3 }), [dxm(1755), PT, DZ]);
      want('d09', () => noShadow(K.box(0.07, 0.3, DD + 0.15, INK, 0.01)), [dxm(1843.2), PT, DZ]);
      want('d09L', () => label('× 0.9 = 1843.2', 2.4, 0.42, INK), [3.7, PT + 0.012, -6.6]);
      if (s.dtags) {
        const hv = s.dtags === 'hot';
        want('dUN', () => name('used', 1.1, 0.55), [-4.35, PT, -8.25]);
        want('dUV|' + hv, () => (hv ? cell('1720 MiB', 1.8, CALL, 0.55) : gold('1720 MiB', 1.8, 0.55)), [-2.8, PT, -8.25]);
        want('dFN', () => name('free', 1.0, 0.55), [1.75, PT, -8.25]);
        want('dFV', () => assumed('328 MiB', 1.5, 0.55), [3.05, PT, -8.25]);
        want('dTN', () => name('total', 1.1, 0.55), [-4.35, PT, -6.6]);
        want('dTV', () => assumed('2048 MiB', 1.8, 0.55), [-2.8, PT, -6.6]);
      }
    }
    if (s.kbar) {
      want('kFrame', () => frame(dxm(1843.2) - dxm(1720) + 0.14, DD + 0.24, DGREY), [(dxm(1720) + dxm(1843.2)) / 2, PT, DZ]);
      want('kTitle', () => label('↓ 放大：上面方框里那段（used 之后到 0.9 线），共 123.2 MiB', 9.8, 0.46, INK), [0, PT + 0.012, -5.75]);
      want('kTrack', () => noShadow(K.box(9.9, 0.04, KD + 0.1, TRAYC, 0.04)), [0, PT, KZ]);
      want('kHead', () => seg(50 * MK - 0.04, KD, LGREY, '留空 50 MiB：peak − current', { opacity: 0.55, dash: DGREY, h: 0.12, ink: INK }), [kxm(25), PT, KZ]);
      if (s.kbar === 'budget') want('kBudget', () => seg(73.2 * MK - 0.04, KD, CALL, '73.2 MiB 可以给 KV'), [kxm(86.6), PT, KZ]);
      else {
        for (let b = 0; b < 5; b++) {
          const c = kxm(50 + 14 * b + 7);
          if (s.kbar === 'ghost') want('kB|g' + b, () => seg(14 * MK - 0.06, KD, LGREY, '块 ' + b, { opacity: 0.55, dash: INK, h: 0.12, ink: INK }), [c, PT, KZ]);
          else want('kB|s' + b, () => seg(14 * MK - 0.06, KD, KVC, '块 ' + b, { h: 0.3, ink: INK }), [c, PT, KZ]);
        }
        want('kRest', () => seg(3.2 * MK - 0.02, KD, LGREY, null, { opacity: 0.55, h: 0.12 }), [kxm(121.6), PT, KZ]);
        want('kL', () => label('5 × 14 = 70 MiB', 3.2, 0.42, INK), [kxm(85), PT + 0.012, -3.7]);
        want('kRL', () => label('余 3.2', 1.0, 0.42, INK), [4.4, PT + 0.012, -3.7]);
      }
    }
    if (s.nkb) {
      want('nkbN', () => name('config.num_kvcache_blocks', 4.5, 0.62), [-2.85, PT, -1.0]);
      want('nkbV|' + (s.nkb === 'hot' ? 1 : 0), () => (s.nkb === 'hot' ? cell('5', 1.1, CALL) : gold('5', 1.1)), [0.05, PT, -1.0]);
      want('nkbL', () => label('→ BlockManager 照这个数建 5 块', 4.4, 0.42, INK), [2.95, PT + 0.012, -1.0]);
    }

    // ── C 一块多大
    if (s.cin) {
      want('cH', () => label('从 config.json 和卡数取来', 5.0, 0.38), [8.4, PT + 0.012, -8.85]);
      [['num_key_value_heads', 3.4, 7.45, '8', 9.5], ['world_size', 1.8, 10.9, '2', 12.15], ['head_dim', 1.55, 13.4, '128', 14.75]].forEach(([n, w, x, v, vx], i) => {
        want('cIn' + i, () => plate(n, w, 0.56, LGREY, { h: 0.06 }), [x, PT, -8.2]);
        want('cInV' + i, () => cell(v, v.length > 1 ? 0.85 : 0.6, PAPER, 0.56), [vx, PT, -8.2]);
      });
    }
    if (s.heads) {
      const hv = s.heads === 'hot', rd = s.bytes === 'hot';
      [['num_kv_heads', '4', '8 // 2 = 4（两卡各管一半）'], ['head_dim', '128', 'config.json 里有 head_dim → 128']].forEach(([n, v, f], i) => {
        const z = -7.1 + 0.78 * i;
        want('cLN' + i, () => name(n, 2.7), [7.1, PT, z]);
        want(`cLV${i}|${hv || rd ? 1 : 0}`, () => (hv || rd ? cell(v, 1.1, CALL) : gold(v, 1.1)), [9.15, PT, z]);
        if (hv) want('cLF' + i, () => ink(f, 5.9, 0.62), [13.0, PT, z]);
      });
    }
    if (s.bytes) {
      const hv = s.bytes === 'hot';
      const F = [['2', 'K 和 V'], ['28', '层'], ['256', 'token / 块'], ['4', 'KV 头'], ['128', '维'], ['2', '字节 (bf16)']];
      F.forEach(([v, c], k) => {
        want('fac' + k, () => cell(v, 1.15, PAPER, 0.7), [fx(k), PT, FZ], (k === 3 || k === 4) && hv ? CALL : PAPER);
        want('facL' + k, () => label(c, 1.6, 0.4), [fx(k), PT + 0.012, FZ + 0.68]);
        if (k < 5) want('facX' + k, () => label('×', 0.5, 0.5, INK), [fx(k) + 0.84, PT + 0.012, FZ]);
      });
      want('bbN', () => name('block_bytes', 2.7), [7.1, PT, -3.3]);
      want('bbV|' + hv, () => (hv ? cell('14 MiB', 1.6, CALL) : gold('14 MiB', 1.6)), [9.35, PT, -3.3]);
      if (hv) want('bbF', () => ink('= 14,680,064 字节 = 14 MiB', 5.6, 0.62), [13.15, PT, -3.3]);
    }

    // ── F kv_cache
    if (s.kv) {
      const hv = s.kv === 'hot';
      want('kvN', () => name('kv_cache', 2.0), [6.75, PT, 2.35]);
      want('kvS|' + hv, () => cell('(2, 28, 5, 256, 4, 128) · 70 MiB', 8.2, hv ? CALL : PAPER), [11.95, PT, 2.35]);
      for (let b = 0; b < 5; b++) want('kvH' + b, () => label('块 ' + b, 0.9, 0.4, INK), [fcx(b), PT + 0.012, 3.22]);
      LAYERS.forEach((L, r) => {
        for (let kv = 0; kv < 2; kv++) {
          for (let b = 0; b < 5; b++) want(`kc${r}${kv}${b}`, () => plate('', 0.9, 0.5, KVC, { h: 0.1 }), [fcx(b), PT, frz(r, kv)]);
          const done = s.disp && r < s.disp, hot = done && (s.dispHot || []).includes(r);
          const t = (kv ? 'V' : 'K') + ' · [' + kv + ', ' + L + ']';
          want(`kvi${r}${kv}|${hot ? 'h' : done ? 'g' : 'n'}`, () => (hot ? cell(t, 1.9, CALL, 0.5) : done ? gold(t, 1.9, 0.5) : plate(t, 1.9, 0.5, LGREY, { h: 0.06 })), [IDX_X, PT, frz(r, kv)]);
        }
        if (s.attn) want('att' + r, () => plate(['Attention', '第 ' + L + ' 层'], 1.9, 1.08, LGREY, { h: 0.08 }), [ATT_X, PT, frz(r, 0) + 0.29]);
      });
      want('kvDots', () => label('⋮ 3–26 层', 1.5, 0.42, INK), [6.6, PT + 0.08, 7.88]);
      if (s.writes || s.hypo) want('kvLegW|' + (s.hypo ? 'h' : 'w'), () => label(s.hypo ? '只画了第 0 层；每一层的槽 0 都会这样被写坏' : '只画了第 0 层；第 1–27 层的这 3 个槽也各写一份', 8.6, 0.5, INK), [10.1, PT + 0.012, 10.4]);
      else want('kvLeg', () => label('一格 = 1 层的 1 块：256 槽 × 4 头 × 128 维 × 2 字节 = 256 KiB', 8.6, 0.5, INK), [10.1, PT + 0.012, 10.4]);
      if (s.col2) {
        want('col2', () => frame(1.12, frz(3, 1) - frz(0, 0) + 0.66, DGREY, 0.09, 0.17), [fcx(2), PT, (frz(0, 0) + frz(3, 1)) / 2]);
        want('col2L', () => label('↑ 方框里这一列 = 块 2 = 14 MiB', 4.4, 0.42, INK), [fcx(2) + 1.3, PT + 0.012, 9.8]);
      }
      if (s.lid) {
        const [v, r] = s.lid, z = r === 'end' ? 9.95 : frz(r, 0) + 0.29;
        want('lidR', () => ring(9.3, 1.3), [10.2, PT, r === 'end' ? frz(3, 0) + 0.29 : z], r === 'end' ? GREY : CALL);
        want('lidT|' + v, () => plate(['layer_id', '= ' + v], 1.55, 1.0, NAME, { h: 0.08 }), [LID_X, PT, z]);
      }
      // 写进的槽：只画第 0 层的 K、V 两行；细条落在块里那个槽的位置上（块内位置 / 256），数字印在格子上
      const strip = (op) => { const g = new THREE.Group(), m = K.box(0.09, 0.12, 0.46, CALL, 0.02, op ? { opacity: op } : undefined); g.add(m); g.userData.tint = m; return noShadow(g); };
      const slotX = (b, p) => Math.max(fcx(b) - 0.39, Math.min(fcx(b) + 0.39, fcx(b) - 0.45 + 0.9 * (p + 0.5) / 256));
      if (s.writes) for (let kv = 0; kv < 2; kv++) [[2, 255, '767'], [3, 18, '786'], [4, 10, '1034']].forEach(([b, p, t]) => {
        want(`w${kv}${b}`, () => strip(), [slotX(b, p), PT + 0.1, frz(0, kv)], s.writes === 'hot' ? CALL : PALE);
        want(`wt${kv}${b}`, () => K.silk(t, 0.66, 0.4, { ink: INK }), [fcx(b) + (p > 128 ? -0.06 : 0.06), PT + 0.112, frz(0, kv)]);
      });
      if (s.hypo) for (let kv = 0; kv < 2; kv++) {
        want(`hw${kv}`, () => strip(0.6), [slotX(0, 0), PT + 0.1, frz(0, kv)]);
        want(`hwt${kv}`, () => K.silk('槽 0', 0.66, 0.4, { ink: INK }), [fcx(0) + 0.06, PT + 0.112, frz(0, kv)]);
      }
    }

    // ── E 固定缓冲
    if (s.buf) {
      const hv = s.buf === 'hot', vals = [BV0, BV1, BV2][s.bv || 0], bh = new Set(s.bhot || []);
      if (s.gv) want('gvN|' + s.gv, () => plate('graph_vars', 2.45, 0.6, s.gv === 'hot' ? CALL : NAME, { h: 0.08 }), [-3.95, PT, 2.35]);
      if (s.banner !== 'hypo') want('bufCap', () => label('6 个缓冲，各 512 行（只画前 4 行）', 6.6, 0.42), [1.4, PT + 0.012, 2.35]);
      const heads = s.rowl ? ['行 0 · A', '行 1 · B', '行 2 · C', '行 3 · 多出来的'] : ['行 0', '行 1', '行 2', '行 3'];
      heads.forEach((t, j) => want('bH' + j + '|' + t, () => label(t, 1.3, 0.38, INK), [ecx(j), PT + 0.08, 2.95]));
      want('bHm', () => label('…', 0.7, 0.4, INK), [3.05, PT + 0.012, 3.0]);
      if (s.col3) want('col3', () => ring(1.42, 5.4), [ecx(3), PT, 5.85], GREY);
      BUF.forEach((n, i) => {
        const k = BK[i], z = erz(i);
        want('bN' + i, () => name(n, 2.45, 0.66), [-3.95, PT, z]);
        for (let j = 0; j < 4; j++) {
          let t = vals[k][j], col = hv ? CALL : PAPER, mk = cell;
          if (bh.has(k) && (j < 3 || k === 'slot' || k === 'lens')) col = CALL;
          if (k === 'out' && s.outv) { t = '1024 维'; col = j < 3 ? CALL : col; }
          if (s.hypo && k === 'slot' && j === 3) { t = '0'; mk = (tt, w) => plate(tt, w, 0.66, CALL, { h: 0.1, opacity: 0.55, dash: INK }); }
          if (k === 'out' && s.outv === 2 && j === 3) { t = '丢掉'; mk = (tt, w) => ghost(tt, w, 0.66); }
          want(`bc${i}${j}|${t}|${mk === cell ? col : 'x'}`, () => mk(t, 1.2, col, 0.66), [ecx(j), PT, z]);
        }
        want('bm' + i, () => label('…', 0.6, 0.5, INK), [3.05, PT + 0.012, z]);
      });
      if (s.ret) {
        want('ret', () => ink(['-1 →', 'return'], 1.65, 1.1), [4.45, PT, erz(2) + 0.1]);
        arr(want, 'aRet', [ecx(3) + 0.45, Y, erz(2)], [3.55, Y, erz(2)], INK);
      }
    }
    if (s.banner === 'hypo') {
      want('hypoB', () => { const g = new THREE.Group(); g.add(K.box(6.9, 0.06, 0.8, INK, 0.08)); g.add(K.at(plate('假设：没有 fill_(-1) 这一行', 6.75, 0.68, PAPER, { h: 0.06, dash: INK }), 0, 0.06, 0)); return noShadow(g); }, [1.4, PT, 2.35]);
      want('hypoF', () => dashRect(21.4, 8.9, INK, 0.1), [5.45, PT + 0.01, 6.25]);
    }

    // ── D 录像架
    if (s.tapes) {
      want('gbN', () => name('graph_bs', 2.0, 0.6), [-15.0, PT, 2.35]);
      if (s.jump) want('jumpB', () => { const g = new THREE.Group(); g.add(K.box(7.9, 0.06, 0.8, INK, 0.08)); g.add(K.at(plate('跳到第 3 轮：decode，批大小 3', 7.75, 0.68, PAPER, { h: 0.06 }), 0, 0.06, 0)); return noShadow(g); }, [-9.85, PT, 2.35]);
      else want('gbCap', () => label('[1, 2, 4, 8] + 16, 32 … 512，共 36 个', 7.4, 0.42), [-9.7, PT + 0.012, 2.35]);
      want('rowL', () => label('← [1, 2, 4, 8]　↓ 再从 16 起每隔 16', 4.7, 0.42, INK), [-8.45, PT + 0.08, tz(0)]);
      if (s.pool) {
        want('pool', () => noShadow(K.box(10.0, 0.05, 5.1, POOL, 0.1)), [-10.93, PT, 5.3]);
        if (s.pool === 'hot') want('poolR', () => ring(10.3, 5.4, 0.03), [-10.93, PT, 5.3], CALL);
        want('poolL', () => label('底下这块托盘 = graph_pool：36 张共用这一个显存池', 8.6, 0.4, INK), [-10.93, PT + 0.07, 8.2]);
      }
      const n = s.tapes === 'all' ? 36 : s.tapes === 'first' ? 1 : 0;   // 从 512 那头往回录了几张
      GRAPH_BS.forEach((bs, i) => {
        const rec = i >= 36 - n, selHere = s.sel === bs;
        if (rec) {
          const p = selHere ? [SLOT[0], PT + 0.05, SLOT[1]] : [tx(i), PT + 0.05, tz(i)];
          const col = bs === s.thot || (selHere && (s.play || s.jump)) ? CALL : TAPE;
          want('tape' + i, () => plate(String(bs), 1.08, 0.72, TAPE, { h: 0.22, ink: INK }), p, col);
          if (selHere) want('tapeHole' + i, () => ghost(String(bs), 1.08, 0.72), [tx(i), PT + 0.05, tz(i)]);
        } else want('tapeG' + i, () => ghost(String(bs), 1.08, 0.72), [tx(i), PT + 0.05, tz(i)]);
      });
      if (s.gtag) {
        want('gN', () => name('graphs', 1.4, 0.56), [-15.25, PT, 9.15]);
        const t = n === 36 ? '36 张：批大小 → graph' : n === 1 ? '{ 512: graph }' : '{ } 空字典';
        want('gV|' + t, () => cell(t, 3.7, PAPER, 0.56), [-12.6, PT, 9.15]);
      }
      if (s.sel) want('selN', () => name('graph', 1.3, 0.56), [-9.6, PT, 9.15]);
      if (s.bs) {
        want('bsN', () => name('bs', 0.8, 0.62), [-15.6, PT, 10.2]);
        want('bsV', () => cell('3', 0.6, PAPER), [-14.85, PT, 10.2]);
      }
    }

    // 墨色结果牌
    if (s.res) {
      const [lines, x, z, w, d] = s.res;
      want('res|' + [].concat(lines).join('|'), () => ink(lines, w, d), [x, PT, z]);
    }
  }
  function arr(want, key, a, b, col = INK) {
    want(key + '|' + col, () => {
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
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点
  const top = (x, z, dy = 0.12) => [x, PT + dy, z];
  const padC = (k) => top(PAD[k][0] + PS / 2, PAD[k][1] + PS / 2 + 0.6, 0.02);

  // ── 每一步的底子
  const WFN = ['warmup_model()', '开机 · 预热'];
  const AFN = ['allocate_kv_cache()', '开机 · 切 KV 块'];
  const CFN = ['capture_cudagraph()', '开机 · 录 CUDA graph'];
  const RFN = ['run_model(…, is_prefill=False)', '第 3 轮 · decode'];
  const AW = { pbar: 1, pact: 'gone', needle: 'idle' };                                   // 预热完
  const AL = { ...AW, dbar: 1, dtags: 1, ptags: 1, cin: 1, heads: 1, bytes: 1 };          // allocate_kv_cache 的局部变量都在
  const AK = { ...AW, dbar: 1, dkv: 1, kbar: 'solid', nkb: 1 };                            // 切完块（局部变量已收）
  const AC = { ...AK, kv: 1, attn: 1, disp: 4 };                                         // 28 层都领到了
  const AG = { ...AC, buf: 1, gv: 1, tapes: 'all', pool: 1, gtag: 1 };          // 36 张录完
  const RP = { ...AG, sel: 4, bs: 1, bv: 2, rowl: 1, col3: 1 };                           // 第 3 轮：输入都抄好了

  const steps = [
    { title: '开机：显存要分给谁',
      text: 'rank 0 和 rank 1 两个进程各建一份半宽的 Qwen3、装好各自那一半权重之后，ModelRunner 的构造函数接着做三件事：预热（后左），按剩下的显存算出能切几块 KV、申请 kv_cache 并分给 28 层（后中、后右、前右），再把 decode 的前向录成 CUDA graph（前左的录像架、前中的固定缓冲）。两张卡各做一遍：块数各用自己卡的空闲显存算，彼此不核对；但预热和录 graph 时跑的前向里有 all_reduce（embed_head.py:41、linear.py:155），每到那里两张卡的 GPU 要会合一次【外部：NCCL】。',
      code: ['nanovllm/engine/model_runner.py', 31, 37],
      state: { titles: 1, fn: ['ModelRunner()', '两个进程各跑一遍'], fz: 'A' },
      notes: [
        { at: padC('A'), title: '先预热', text: '跑一次假的 prefill，量出一次前向最多要多少临时显存。' },
        { at: padC('B'), title: '再切 KV 块', text: '剩下的显存按每块 14 MiB 切，本例切出 5 块。' },
        { at: padC('D'), title: '最后录像', text: '默认不开 enforce_eager，所以要录（第 36-37 行）；example.py 传了 enforce_eager=True，就不录。' },
      ] },
    { title: '预热前：峰值清零',
      text: 'warmup_model 先调 empty_cache：PyTorch 缓存着、但没人用的显存还给驱动；再 reset_peak_memory_stats：把“峰值记录”拨回到当前用量【外部：PyTorch 的显存统计】。峰值记录是一根最高水位线：分配出去的显存涨到哪，它跟到哪；回落时它不动，直到下一次 reset。下面这条是 PyTorch 分配出去的显存：此刻主要是权重（两卡每卡一半，568.5 MiB），右边一小截是旋转位置编码的 cos/sin 表（20 MiB）等。从这里起记下的峰值，只算预热这一次前向。',
      code: ['nanovllm/engine/model_runner.py', 91, 93],
      view: [-16.2, -2.5, -5.6, -0.2, 0.6],
      state: { fn: WFN, fz: 'A', pbar: 1, needle: 'curHot' },
      notes: [
        { at: top(pxm(284), BPZ, 0.24), title: '权重已经在卡上', text: '建模型前默认设备改成了 cuda（第 30 行），权重直接建在卡上。' },
        { at: top(pxm(590), BPZ, 0.5), title: '峰值记录拨回当前', text: '橙色 = 这一步动的。reset 之后水位线 = 当前用量。' },
      ] },
    { title: '假序列：512 个 0',
      text: '预热要模拟一轮最重的 prefill。一轮最多算 max_num_batched_tokens = 512 个 token（【演示参数】，默认 16384），一条序列最长 max_model_len = 4096：seq_len = min(512, 4096) = 512，条数 num_seqs = min(512 // 512, 512) = 1。于是造 1 条全是 0 的 512 个 token 的序列，并让它这一次全部算完（num_scheduled_tokens = 512）。它是开机后建的第一条序列，用掉了序号 0，所以真请求 A 的 seq_id 是 1。',
      code: ['nanovllm/engine/model_runner.py', 94, 99],
      view: [-16.2, -9.2, -5.6, -2.3, 0.5],
      state: { fn: WFN, fz: 'A', pbar: 1, needle: 'cur', cfg: 1, loc: 'calc', seq: 'new' },
      notes: [
        { at: top(-10.6, cfgZ(0)), title: '512 是演示参数', text: '默认 16384 时是 min(16384, 4096) = 4096，条数 16384 // 4096 = 4：预热 4 条 × 4096。' },
        { at: top(-8.85, locZ(1)), title: '1 条', text: '墨色牌 = 计算结果，用完就收。' },
        { at: top(-10.1, SEQ_Z), title: 'seq_id 0', text: '序号是 Sequence 类上的计数器，进程里第一条序列拿到 0（sequence.py:16, 19）。' },
      ] },
    { title: '跑 prefill：不写缓存',
      text: 'warmup_model 调 run(seqs, True)，和真的 prefill 走同一条路，只是有两处跳过：打包时这条序列没有块表，不算槽号（model_runner.py:149-150）；每层 Attention 的 k_cache 还是建模型时放的空张量（attention.py:57），numel() 是 0，就不写 KV 缓存（第 62 行）。注意力照算。前向一路产生的临时张量，把 PyTorch 分配出去的显存往上推，峰值记录跟着上去。',
      code: ['nanovllm/layers/attention.py', 59, 63],
      view: [-16.2, -6.5, -5.6, -0.2, 0.6],
      state: { fn: ['run(seqs, True)', 'warmup_model 里 · prefill'], fz: 'A', pbar: 1, pact: 'hot', needle: 'hot', cfg: 1, loc: 1, seq: 'run',
        res: [['块表是空的 → 不算槽号', 'k_cache 是空张量 → 不写缓存'], -8.85, -5.575, 6.0, 1.38] },
      notes: [
        { at: top(-8.85, -5.575, 0.12), title: '两处跳过', text: 'KV 块这时还没分配，没地方可写。' },
        { at: top(tokX(5), TOK_Z, 0.14), title: '512 个 token 一起算', text: '橙色 = 这一步正在算的输入。' },
        { at: top(pxm(615), BPZ, 0.24), title: '临时张量', text: '算完一层就能丢的中间结果；量的就是它最多占多少。' },
      ] },
    { title: '跑完：峰值记录留着',
      text: '前向跑完，临时张量没人用了、被释放，分配出去的显存回到原来的水平；但峰值记录停在最高处，不跟着回落。最后再 empty_cache 一次，把释放出来、还缓存在 PyTorch 手里的显存还给驱动。接下来切 KV 块时，会把“峰值 − 当前”这一截减掉（第 113 行）；【推断】是给以后每一轮前向的临时张量留位置。',
      code: ['nanovllm/engine/model_runner.py', 100, 101],
      view: [-13.0, -2.6, -5.6, -0.2, 0.6],
      state: { fn: WFN, fz: 'A', pbar: 1, pact: 'gone', needle: 'pale', cfg: 1, loc: 1, seq: 1 },
      notes: [
        { at: top(pxm(615), BPZ, 0.14), title: '已释放', text: '虚线边 = 已经不存在的东西。' },
        { at: top(pxm(640), BPZ, 0.5), title: '峰值停在这里', text: '浅橙 = 前几步动过的。' },
      ] },
    { title: '读显存：用掉多少',
      text: 'allocate_kv_cache 先问驱动这张卡的情况：mem_get_info 返回 free（空闲）和 total（总量），used = total − free = 2048 − 328 = 1720 MiB，是整张卡被占的量：权重、刚才预热留下的、CUDA 运行时自己的开销都在里面（同一张卡上要是还有别的进程，也算在内）。这三个数是【假设】的：真实的卡有几十 GB，这里按一张 2 GiB 的小卡算，只为了最后正好切出 5 块。',
      code: ['nanovllm/engine/model_runner.py', 106, 107],
      view: [-5.3, -10.8, 5.3, -4.3, 1.2],
      state: { ...AW, fn: AFN, fz: 'B', dbar: 1, dtags: 'hot', res: [['used = total − free', '= 2048 − 328 = 1720 MiB'], -0.5, -5.2, 7.0, 1.2] },
      notes: [
        { at: top(3.05, -8.25), title: '虚线边 = 假设的数', text: 'free、total 由驱动报告；这里的值是演示用的。' },
        { at: top(dxm(860), DZ, 0.24), title: '已占的', text: '不只是 PyTorch 分配的：还有 CUDA 上下文、缓存着的显存等。' },
        { at: top(dxm(1843.2), DZ, 0.45), title: '0.9 那根线', text: 'gpu_memory_utilization 默认 0.9：整张卡只打算用到九成（config.py:12）。' },
      ] },
    { title: '读峰值和当前',
      text: '再从 PyTorch 自己的账（memory_stats）里读两个数：peak 是峰值记录 640 MiB，current 是此刻分配出去的 590 MiB（也是【假设】的数）。两者之差 50 MiB，就是预热那次前向的临时张量最多占的量。【推断】以后每一轮前向的临时张量也可能要这么多（预热用的正是一轮最多的 512 个 token），得给它留着。',
      code: ['nanovllm/engine/model_runner.py', 108, 109],
      view: [-16.2, -4.2, -5.6, -0.2, 0.6],
      state: { ...AW, fn: AFN, fz: 'B', dbar: 1, dtags: 1, ptags: 'hot', res: [['peak − current = 640 − 590 = 50 MiB', '= 预热那次前向的临时张量'], -10.9, -3.4, 9.6, 1.3] },
      notes: [
        { at: top(-8.55, -1.95), title: 'peak = 640', text: '“分配出去的”从 reset 以来的最高点，就是那根水位线停的地方。' },
        { at: top(-9.65, -0.5), title: 'current = 590', text: '权重 568.5 + cos/sin 表 20 + 零头。' },
        { at: top(-10.9, -3.4), title: '要留的 50 MiB', text: '算块数时会把它减掉。' },
      ] },
    { title: '每卡 4 个 KV 头',
      text: '接着算一块 KV 占多少字节。Qwen3-0.6B 有 8 个 KV 头【外部：模型的 config.json】，两卡各管一半：num_kv_heads = 8 // 2 = 4。每个头的维数 head_dim：config.json 里有这一项，写的是 128【外部】，取到的就是 128。',
      code: ['nanovllm/engine/model_runner.py', 110, 111],
      view: [5.6, -10.8, 16.2, -6.0, 1.2],
      state: { ...AL, fn: AFN, fz: 'C', heads: 'hot', bytes: 0 },
      notes: [
        { at: top(9.15, -7.1), title: 'num_kv_heads = 4', text: '每张卡只存自己那 4 个头的 K、V。' },
        { at: top(14.75, -8.2), title: 'head_dim = 128', text: '第 111 行的 getattr 先找 head_dim，找不到才用 hidden_size // 注意力头数；这里找到了。' },
      ] },
    { title: '一块 14 MiB',
      text: '一块要装 256 个 token 在全部 28 层【外部：模型的 config.json】里的 K 和 V：2（K、V）× 28 层 × 256 个 token × 4 个头 × 128 维 × 2 字节（bf16【外部】）= 14,680,064 字节 = 14 MiB。一卡时 KV 头是 8，一块就是 28 MiB；两卡时同一个块号在两张卡上都有，各存一半的头。',
      code: ['nanovllm/engine/model_runner.py', 112, 112],
      view: [5.6, -8.6, 16.2, -2.8, 0.5],
      state: { ...AL, fn: AFN, fz: 'C', bytes: 'hot' },
      notes: [
        { at: top(fx(3), FZ), title: '读的两个数', text: '橙色 = 这一步读的：刚算出的 num_kv_heads、head_dim。' },
        { at: top(9.35, -3.3), title: 'block_bytes', text: '橙色 = 这一步算出的；下一步起变金色：算定、之后不再变。' },
      ] },
    { title: '给 KV 的 73.2 MiB',
      text: '能给 KV 的显存 = total × 0.9 − used − (peak − current) = 1843.2 − 1720 − 50 = 73.2 MiB。九成之外的 10% 不碰；已占的 1720 先扣掉；再扣 50——正是预热量出来的那一截，【推断】是给以后每一轮前向的临时张量留位置。（源码写成 − peak + current，是一回事。）',
      code: ['nanovllm/engine/model_runner.py', 113, 113],
      view: [-5.3, -8.6, 5.3, -1.8, 0.5],
      state: { ...AL, fn: AFN, fz: 'B', kbar: 'budget', res: [['2048 × 0.9 − 1720 − (640 − 590)', '= 73.2 MiB 可以给 KV'], 0, -2.55, 10.0, 1.3] },
      notes: [
        { at: top(kxm(25), KZ, 0.14), title: '留给临时张量', text: '虚线边 = 留空，不放东西。' },
        { at: top(kxm(86.6), KZ, 0.24), title: '73.2 MiB', text: '橙色 = 这一步算出的。' },
      ] },
    { title: '切成 5 块',
      text: '73.2 MiB 按每块 14 MiB 切：73.2 // 14 = 5，余下 3.2 MiB 不够一块，不用。结果直接写进 config.num_kvcache_blocks——Config 里本来就有这个字段（config.py:18），但这里无条件覆盖，传了也没用；能调的是 gpu_memory_utilization。rank 0 的调度器建 BlockManager 时就按它建 5 块（scheduler.py:15）。块数必须大于 0，否则第 114 行断言失败。画面上 5 块还是虚线边：只算出了数，下一步才真申请。',
      code: ['nanovllm/engine/model_runner.py', 113, 114],
      view: [-5.3, -6.0, 5.3, -0.4, 0.5],
      state: { ...AL, fn: AFN, fz: 'B', kbar: 'ghost', nkb: 'hot', res: [['73.2 MiB // 14 MiB = 5 块', '余 3.2 MiB，不够一块'], 0, -2.55, 10.0, 1.3] },
      notes: [
        { at: top(0.05, -1.0), title: '两张卡一定一样吗', text: '不一定：各用自己卡的空闲显存算，源码不核对；调度器只按 rank 0 算的数建块（llm_engine.py:31, 34）。本例【假设】两边都是 5。' },
        { at: top(3.6, -1.0, 0.02), title: 'rank 1 少一块会怎样', text: '源码没有处理。rank 1 的 kv_cache 只有 4 块，调度器照样会发块 4（槽 1024 起）；写 KV 的内核不查越界（attention.py:28-30）。【推断】会写出这一层那片之外：大张量是连续的，多半落进紧挨着的下一片（下一层的块 0；最后一层的 V 则越出整块 kv_cache），悄悄弄坏别的数据。反过来 rank 1 多几块，只是用不上。' },
      ] },
    { title: '申请 kv_cache',
      text: 'torch.empty 一次申请一整块张量 kv_cache，形状 (2, 28, 5, 256, 4, 128)（维度从 0 数）：第 0 维是 K 和 V，第 1 维是 28 层，第 2 维是 5 个块，每块 256 个槽，每槽 4 个头 × 128 维。一共 5 × 14 = 70 MiB。右边按层画：每层一行 K、一行 V，每行 5 格；同一列就是同一块，一块 = 28 层 × K、V 共 56 格 = 14 MiB。',
      code: ['nanovllm/engine/model_runner.py', 115, 115],
      view: [5.6, 1.9, 16.2, 10.7, 0.5],
      state: { ...AL, ...AK, fn: AFN, fz: 'F', kv: 'hot', col2: 1 },
      notes: [
        { at: top(11.95, 2.35), title: '一整块张量', text: 'empty 只申请、不清零。' },
        { at: top(fcx(2), frz(1, 1)), title: '块 2 = 方框这一列', text: '块号就是第 2 维的下标；BlockManager 说的“块 2”就是这 56 格（画面只画了 4 层，中间 24 层省略）。' },
        { at: top(IDX_X, frz(0, 0), 0.08), title: '[0, 0] 是什么', text: 'kv_cache[0, 0] = 第 0 层的 K，kv_cache[1, 0] = 第 0 层的 V。灰牌 = 这一片还没分给哪一层，下一步分。' },
      ] },
    { title: '第 0 层领到两片',
      text: '再把这块大张量按层分给模型里的 28 个 Attention。model.modules() 按建模型的顺序走遍所有子模块，有 k_cache 和 v_cache 两个属性的就是一层的 Attention。layer_id 从 0 起：第一个遇到的 Attention 拿到 kv_cache[0, 0] 和 kv_cache[1, 0]，然后 layer_id 加 1。这两个都是切片：不复制，指向大张量里同一片显存。',
      code: ['nanovllm/engine/model_runner.py', 116, 121],
      view: [5.6, 0.2, 16.2, 6.3, 1.2],
      state: { ...AK, fn: AFN, fz: 'F', kv: 1, attn: 1, disp: 1, dispHot: [0], lid: [0, 0] },
      notes: [
        { at: top(LID_X, frz(0, 0) + 0.29, 0.1), title: 'layer_id = 0', text: '循环变量：数到第几个 Attention 了。' },
        { at: top(IDX_X, frz(0, 0)), title: 'k_cache ← [0, 0]', text: '橙色 = 这一步赋的值；之后这两片就归第 0 层。' },
        { at: top(ATT_X, frz(1, 0) + 0.29, 0.1), title: '其余还是空的', text: '灰的 = 还没领到，k_cache 仍是建模型时的空张量。' },
      ] },
    { title: '照此类推，28 层领完',
      text: 'layer_id 加到 1，第二个 Attention 拿到 kv_cache[0, 1] 和 kv_cache[1, 1]；照此类推，28 个 Attention 依次拿到自己那一层，循环结束时 layer_id = 28。从此每层写 KV（store_kvcache）、读 KV（flash-attn）都只碰自己这两片。预热那次 k_cache 是空的所以没写缓存，现在不空了。',
      code: ['nanovllm/engine/model_runner.py', 116, 121],
      view: [5.6, 2.0, 16.2, 10.6, 0.5],
      state: { ...AK, fn: AFN, fz: 'F', kv: 1, attn: 1, disp: 4, dispHot: [1, 2, 3], lid: [28, 'end'] },
      notes: [
        { at: top(IDX_X, frz(1, 0)), title: '第 1 层起照此类推', text: '橙色 = 这一步赋的（layer_id 从 1 到 27）。第 0 层上一步已经分定，金色 = 不会再变。' },
        { at: top(LID_X, 9.95, 0.1), title: 'layer_id = 28', text: '一共 28 层，正好用完第 1 维。' },
      ] },
    { title: '录像前：6 个固定缓冲',
      text: '默认不开 enforce_eager，所以要录 CUDA graph：把一次 decode 前向在 GPU 上要发的内核整串录下来，以后照着回放；录下的内核读写的是录像时那几块固定的地址【外部：CUDA graph】。先定最大批 max_bs = min(512, 512) = 512，一条序列最多 (4096 + 255) // 256 = 16 块；再建 6 个全零的缓冲：input_ids、positions、slot_mapping、context_lens 各 512 行，block_tables 512 行 × 16 列，outputs 512 行 × 1024 维（hidden_size【外部】）。',
      code: ['nanovllm/engine/model_runner.py', 226, 233],
      view: [-5.3, 0.2, 5.3, 8.6, 1.2],
      state: { ...AC, fn: CFN, fz: 'E', buf: 'hot' },
      notes: [
        { at: top(ecx(1), erz(2)), title: '全是 0', text: '橙色 = 这一步新建的。录像时就拿这些 0 当输入。' },
        { at: top(ecx(1), erz(4)), title: '每行 16 列', text: '一条序列最多 4096 个 token = 16 块，块表最长 16。' },
        { at: top(ecx(1), erz(5)), title: 'outputs', text: '每行 1024 维：模型最后一层的输出（还不是 logits）。' },
      ] },
    { title: '36 个批大小',
      text: 'graph_bs = [1, 2, 4, 8] + 从 16 起每隔 16 一个直到 512，共 4 + 32 = 36 个：每个批大小录一张。架子上第一排是 1、2、4、8，下面四排每排 8 个：16…128、144…256、272…384、400…512。graphs 是空字典，等着装录好的；graph_pool 先是 None。虚线边的带 = 还没录。【推断】小批量分得细，因为 decode 的批常常很小，挑大一号的录像浪费也小。',
      code: ['nanovllm/engine/model_runner.py', 234, 236],
      view: [-16.2, 1.9, -5.6, 9.6, 0.5],
      state: { ...AC, fn: CFN, fz: 'D', buf: 1, tapes: 'list', gtag: 1 },
      notes: [
        { at: top(tx(3), tz(3)), title: '1、2、4、8', text: '第一排这 4 个来自 [1, 2, 4, 8]。' },
        { at: top(tx(35), tz(35)), title: '最大 512', text: 'range(16, 513, 16) 的最后一个。' },
        { at: top(-13.9, 9.15), title: 'graphs = {}', text: '还没有任何录像。' },
      ] },
    { title: '先录最大的 512',
      text: '倒着走这张表，第一个是 512。set_context 把 slot_mapping、context_lens、block_tables 的前 512 行交给注意力层（decode 模式）；先照常跑一次前向（【推断】让第一次调用才做的编译、分配先做完），再在 torch.cuda.graph 里把同样的前向录下来，结果写进 outputs 的前 512 行。这是第一张：录完拿它的显存池当 graph_pool，放进 graphs[512]。',
      code: ['nanovllm/engine/model_runner.py', 238, 246],
      view: [-16.2, 0.2, -5.6, 9.6, 1.2],
      state: { ...AC, fn: CFN, fz: 'D', buf: 1, tapes: 'first', thot: 512, pool: 'hot', gtag: 1 },
      notes: [
        { at: top(tx(35), tz(35), 0.3), title: '第一张：512', text: '橙色 = 这一步录的。' },
        { at: top(-15.85, 4.8, 0.08), title: 'graph_pool', text: '底下这块托盘。录像要的显存从这个池里出：第一张录完时拿它的池（第 245 行），后面 35 张都把它传进去（第 242 行）。' },
        { at: top(tx(30), tz(30)), title: '为什么从大往小', text: '源码没说。【推断】让共享的池一开始就按最大的需要分好，后面小的直接复用。' },
      ] },
    { title: '往下录到 1，共用一个池',
      text: '接着 496、480 …… 16、8、4、2、1，每张照样先空跑一次、再录，都录进同一个 graph_pool；每张录完 synchronize 等 GPU 做完，再 reset_context。36 张录完，graphs 里是“批大小 → graph”。【推断】同一时刻只回放一张：这个进程的回放都排在同一条 CUDA 流上，一张跑完才轮到下一张【推断】，所以各张的临时张量可以叠在同一片显存里。',
      code: ['nanovllm/engine/model_runner.py', 238, 248],
      view: [-16.2, 0.2, -5.6, 9.6, 1.2],
      state: { ...AC, fn: CFN, fz: 'D', buf: 1, tapes: 'all', thot: 1, pool: 1, gtag: 1 },
      notes: [
        { at: top(tx(0), tz(0), 0.3), title: '最后一张：1', text: '橙色 = 最后录的这一张；其余 35 张前面已录好。' },
        { at: top(-13.9, 9.15), title: '36 张', text: '键就是批大小。' },
      ] },
    { title: '留下 graph_vars',
      text: '最后把这 6 个缓冲存进 self.graph_vars。36 张录像共用它们：批大小 bs 的那张，录的时候读写的就是每个缓冲的前 bs 行。以后回放前，只要把新数据抄进这里，再按回放。显存这一段到这里结束；构造函数接着把默认设备和精度恢复原样（第 38-39 行），rank 0 建共享内存、两边过 barrier、rank 1 过了才挂上（见「派活通道」零件），然后 rank 1 进 loop 等命令，rank 0 回去建分词器和调度器。',
      code: ['nanovllm/engine/model_runner.py', 250, 257],
      view: [-5.3, 1.9, 5.3, 8.6, 0.5],
      state: { ...AG, fn: CFN, fz: 'E', gv: 'hot' },
      notes: [
        { at: top(-3.95, 2.35, 0.1), title: 'graph_vars', text: '一个字典，键就是这 6 个名字。' },
        { at: top(ecx(3), erz(5)), title: '地址不变', text: '回放只会读写这几块，所以输入必须抄进来，不能换一块新张量。' },
      ] },
    { title: '第 3 轮：挑批大小 4',
      text: '跳到第 3 轮（引擎主循环每调一次 step() 算一轮）：decode，A、B、C 各算 1 个 token，批大小 bs = 3。run_model 先看条件：不是 prefill、没开 eager、3 不超过 512，走录像这条路。next(x for x in graph_bs if x >= 3) 从小往大找第一个 ≥ 3 的：1 不够，2 不够，4 够——于是抽出批大小 4 的那张。没有正好是 3 的录像，所以要多算一行。',
      code: ['nanovllm/engine/model_runner.py', 197, 202],
      view: [-16.2, 1.9, -5.6, 10.8, 0.6],
      state: { ...AG, fn: RFN, fz: 'D', jump: 1, bs: 1, sel: 4, res: [['1 ≥ 3？否 · 2 ≥ 3？否 · 4 ≥ 3？是 → 4'], -10.1, 10.2, 8.5, 0.72] },
      notes: [
        { at: top(-9.85, 2.35, 0.1), title: '跳时间', text: '开机早就结束了。这是开机之后引擎主循环的第 3 轮：前两轮是 prefill，这一轮是第一次 decode。' },
        { at: top(SLOT[0], SLOT[1], 0.3), title: 'graph = 批大小 4', text: '橙色 = 这一步挑中的；原位留下虚线边的空位。' },
        { at: top(-10.1, 10.2), title: '比较结果', text: '找第一个不小于 bs 的批大小。' },
      ] },
    { title: '抄输入：前 3 行',
      text: '拿出 graph_vars，把这一轮打包好的 3 个 token 号抄进 input_ids 的前 3 行：A#1、B#1、C#1；位置抄进 positions：767、530、10。行号从 0 数，行 3 是多出来的那一行：没人抄，还是建缓冲时的 0。可那张录像是按 4 行录的，回放时会照样把 4 行都算一遍。',
      code: ['nanovllm/engine/model_runner.py', 203, 205],
      view: [-5.3, 2.6, 5.3, 10.6, 0.5],
      state: { ...RP, fn: RFN, fz: 'E', bv: 1, bhot: ['ids', 'pos'], res: [['input_ids[:3] ← A#1, B#1, C#1', 'positions[:3] ← 767, 530, 10'], 0, 9.75, 10.0, 1.3] },
      notes: [
        { at: top(ecx(1), erz(0)), title: '前 3 行', text: '橙色 = 这一步写的。' },
        { at: top(ecx(3), erz(1)), title: '多出来的行 3', text: '批大小 3，录像是 4：这一行谁也不是，但会被算。' },
      ] },
    { title: '行 3：槽号 -1',
      text: 'slot_mapping 先整条填 -1，再把前 3 行换成这一轮真实的槽号 767、786、1034（槽号 = 块号 × 256 + 块内位置）；context_lens 先整条清零，再写 768、531、11；block_tables 抄进左上角 3 行 × 3 列：[0,1,2]、[0,1,3]、[4,-1,-1]。于是多出来的行 3：槽号 -1、长度 0。',
      code: ['nanovllm/engine/model_runner.py', 206, 210],
      view: [-5.3, 2.6, 5.3, 10.6, 0.5],
      state: { ...RP, fn: RFN, fz: 'E', bhot: ['slot', 'lens', 'tab'], res: [['slot_mapping：整条 -1，再抄前 3 行', 'context_lens：整条 0，再抄前 3 行'], 0, 9.75, 10.0, 1.3] },
      notes: [
        { at: top(ecx(3), erz(2)), title: '槽号 -1', text: '写 KV 的内核见到 -1 就什么也不写。' },
        { at: top(ecx(3), erz(3)), title: '长度 0', text: '读 KV 时这一行一个历史都不看。' },
        { at: top(ecx(3), erz(4)), title: '块表这行没动', text: '只抄了前 3 行 × 3 列；行 3 留着原来的 0，长度是 0 也就用不上。' },
      ] },
    { title: '回放：-1 就返回',
      text: 'graph.replay()：GPU 照录像把整个 decode 前向跑一遍，CPU 不再逐层调 Python【外部：CUDA graph】。每层写 KV 的 Triton 内核一行一个：行 0 读到槽 767，把 A#1 的 K、V 写进块 2 的最后一个槽（767 = 2 × 256 + 255）；B#1 写进槽 786（块 3 的第 18 个槽，从 0 数），C#1 写进槽 1034（块 4 的第 10 个槽）。行 3 读到 -1，attention.py 第 23 行直接 return，什么也不写。画面只画了第 0 层，28 层都这样；rank 1 在自己的卡上也一样。',
      code: ['nanovllm/layers/attention.py', 21, 30],
      view: [-3.2, 2.8, 11.0, 6.4, 0.6],
      state: { ...RP, fn: ['graph.replay()', '第 3 轮 · 回放'], fz: 'E', play: 1, writes: 'hot', ret: 1, bhot: ['slot'] },
      notes: [
        { at: top(fcx(2) + 0.39, frz(0, 0), 0.34), title: '槽 767 在块 2', text: '橙色细条 = 写进的那一个槽，画在块里它所在的位置（767 是块 2 的最后一个）；K、V 各写一份。' },
        { at: top(4.4, erz(2)), title: '-1 → return', text: 'attention.py:23：if slot == -1: return。' },
        { at: top(ecx(1), erz(2)), title: '内核读的槽号', text: '橙色 = 这一步读的。' },
      ] },
    { title: '假设：行 3 不填 -1',
      text: '假设没有 fill_(-1) 那一行：行 3 的槽号就是缓冲里原来的数。这是第一次回放，缓冲建好后这一格从没被写过，还是 0。内核就会把行 3 的假输入（token 0、位置 0）算出的 K、V 写进槽 0——块 0 的第 0 个槽，正是 A、B 共用的系统提示第一个 token s0 的 K/V，每一层都坏一个槽。之后 A、B 每算一个 token 都要回头读它。填 -1，就是告诉内核“这一行不是真的”。',
      code: ['nanovllm/engine/model_runner.py', 206, 207],
      view: [-3.2, 1.9, 11.0, 6.4, 0.6],
      state: { ...RP, fn: ['graph.replay()', '假设：少了 fill_(-1)'], fz: 'E', play: 1, writes: 'hot', hypo: 1, banner: 'hypo', bhot: ['slot'] },
      notes: [
        { at: top(1.4, 2.35, 0.1), title: '这是假设', text: '虚线框和虚线边 = 假设；真实代码有 fill_(-1)。' },
        { at: top(fcx(0) - 0.39, frz(0, 0), 0.34), title: '槽 0 被写坏', text: '块 0 装的是 s0…s255，A、B 都在用。' },
        { at: top(ecx(3), erz(2)), title: '开机时也写过槽 0', text: '录像时槽号全是 0，假数据也写进了槽 0；那会儿块里还没有真数据，【推断】无害。' },
      ] },
    { title: '只取前 3 行',
      text: '回放完，outputs 的 4 行都有值，但只取前 3 行 outputs[:3] 交给 compute_logits（它不在录像里，照常调用），算出 A、B、C 三行的 logits，再拿去采样出 A#2、B#2、C#2。行 3 算了也白算，直接丢掉。',
      code: ['nanovllm/engine/model_runner.py', 211, 212],
      view: [-5.3, 2.6, 5.3, 10.6, 0.5],
      state: { ...RP, fn: ['compute_logits(outputs[:3])', '第 3 轮 · 回放之后'], fz: 'E', outv: 2, writes: 1, res: [['outputs[:3] → compute_logits', '→ A、B、C 三行 logits'], 0, 9.75, 10.0, 1.3] },
      notes: [
        { at: top(ecx(1), erz(5)), title: '前 3 行', text: '橙色 = 这一步读的。' },
        { at: top(ecx(3), erz(5)), title: '行 3 丢掉', text: '虚线边 = 不要了。' },
      ] },
    { title: '对照：prefill 不回放',
      text: '回到 run_model 第一行的条件：is_prefill、enforce_eager、批里超过 512 行，任一成立就直接调模型、不回放。第 1、2、5 轮都是 prefill，送上 GPU 的 token 数是 512、283、12，每轮都不一样，所以这三轮从不碰录像架。【推断】录像要求形状固定【外部】，prefill 的 token 数每轮都变，没法事先按几种大小录好。',
      code: ['nanovllm/engine/model_runner.py', 197, 198],
      view: [-16.2, 0.2, -5.6, 10.8, 1.2],
      state: { ...AG, fn: ['run_model(…, is_prefill=True)', '第 1、2、5 轮 · prefill'], fz: 'D', res: [['第 1、2、5 轮：512 / 283 / 12 个 token', 'is_prefill → 直接调模型，不回放'], -11.0, 10.22, 10.2, 1.1] },
      notes: [
        { at: top(-15.4, 10.22), title: '三轮都不用录像', text: '只有 decode 用：第 3、4 轮和第 6–258 轮。' },
        { at: top(tx(14), tz(14)), title: '录像架没动', text: '没有一张是橙色的。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '显存怎么分、graph 怎么录',
    intro: '开机时，ModelRunner 把一张卡的显存一层层分掉：先跑一次假的 prefill 量出临时张量要多少，再把剩下的切成 KV 块分给 28 层（Qwen3-0.6B 的层数【外部】），最后把 decode 的前向按 36 种批大小录成 CUDA graph（默认不开 enforce_eager 时才录）；之后跳到第 3 轮（引擎主循环每调一次 step() 叫一轮；这一轮 A、B、C 各出 1 个 token，批大小 3），看它怎么挑一张录像回放。两张卡各做一遍，橙色小人是 rank 0，蓝色小人是 rank 1；画面上是 rank 0 那张卡，显存数是为了正好切出 5 块而【假设】的。本场景另有的颜色：深紫 = 权重；浅紫的大牌 = 正在执行的函数；浅紫的带 = 录好的 CUDA graph；浅青 = KV 块。',
    steps, set,
  };
}
