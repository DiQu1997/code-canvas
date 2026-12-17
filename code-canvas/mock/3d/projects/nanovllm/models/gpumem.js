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
//   5 个白块 "5 块"          allocate_kv_cache：块数 = (total×0.9 − used − (peak − current)) // 每块字节，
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
  const PAPER = '#fffaf0', GREY = '#ced4da', STEEL = '#868e96';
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
  for (let i = 0; i < NKV; i++) kvs.push(put(K.box(KL, SEG, SD, PAPER, 0.04), span(KL), FLOOR, ZB));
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
      kvs.forEach((m) => K.paint(m, phase === 'kv' ? hi : PAPER));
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
