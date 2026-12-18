// models/attention.js —— 每一层里的 Attention（attn / attn1，两块板上各一个）
//
// 比喻：一张两道工序的工作台。左后是"进料斗"，装着这一步新算出的 k、v；一台吊臂把它们按槽号投进中间那排
// 槽架（① 写槽）。右后是"注意力台"，台上是查询 Q 和一排 K/V 列（② 算注意力）。K/V 从哪来有两条路：
// 后面一座短桥直接从进料斗接过来（刚算的），或者一根导管往前、经块表接到槽架上（缓存里的）。
// 槽架就是 KV cache 里属于这一层的那两片（前面 GPU 上的 KV cache 是它们的全体）。
//
// 部件 → 源码（nanovllm/ 下）
//   槽架：后排 K、前排 V，各 5 块         self.k_cache / v_cache = kv_cache[0/1, 层]，每片 (5 块, 256, 4 头, 128)：
//                                     engine/model_runner.py:115-120（5 块是故事里的假设）
//   槽架上的细刻线                       每块 256 个槽，一格画 32 个槽（只是刻度）
//   槽架上亮起的格子                      这一步写进的槽，位置照故事第 7.7 节的 slot_mapping，按 state.step 取：
//                                     1 → 0…511；2 → 512…766、768…785、1024…1033；3 → 767、786、1034；
//                                     5 → 768…779（C 重算，写进块 3）。没给 step 时按 mode：prefill 画第 1 步、
//                                     prefill-cache 画第 2 步、decode 画第 3 步
//   进料斗里的料堆（深 = k，浅 = v）       这一步新 token 的 k、v，形状 (N, 4, 128)：layers/attention.py:59, 34-35；
//                                     models/qwen3.py:78-81。一堆 = 一条序列，高低只示意行数多少
//   吊臂 + 投放头                        store_kvcache：每行一个 Triton 程序，读自己的槽号，把 K、V 写进那一槽，
//                                     槽号 -1 直接返回：layers/attention.py:21-30, 40, 62-63
//   ① 写槽 → ② 注意力 两块牌 + 中间箭头   先写（:62-63）后算（:64-74）
//   注意力台上的 4 根 K/V 列（下深 K 上浅 V）  每卡 4 个 KV 头（models/qwen3.py:35；layers/attention.py:56）；
//                                     8 个查询头共用这 4 组，由 flash-attn 处理（分组查询注意力）
//   台前的 Q 料堆（纸白，旁边印 Q）                 这一步的查询 q：每条序列一堆；decode 时每条只有 1 行（:72 q.unsqueeze(1)）
//   后面的短桥                            prefill 且没有块表：k、v 就用刚算的（:64-70，跳过 :65-66）
//   右边的导管 + 块表格子                  有块表的 prefill（:65-66 把 k、v 换成整块缓存）和 decode（:71-74）
//                                     都经块表从缓存读；块表 [[0,1,2],[0,1,3],[4,-1,-1]] 是第 2、3 步的真值，
//                                     -1 的格子画成空位（engine/model_runner.py:123-127, 162-163）
//
// 状态 { rank: 0|1, mode: null|'prefill'|'prefill-cache'|'decode', step: null|1|2|3|5 }，默认 { rank, mode: null, step: null }
//   step 只在 mode 不是 null 时起作用：决定亮哪些槽（第 5 步的料堆也换成 C 的 12 行那么矮）
//   null            吊臂停在进料斗上方，料斗和 Q 都空，两条读路都是中性灰，块表是空位（Context 里没有）
//   'prefill'       ① 先亮：吊臂移到槽架上、投放头落下、写进的槽亮；② 再亮：短桥亮（读刚算的）；料堆 1 堆
//   'prefill-cache' ① 同上；② 导管 + 块表亮（经块表读缓存）；料堆 3 堆（A 255 行、B 18 行、C 10 行，高低示意）
//   'decode'        ① 同上，但只亮 3 个单槽；② 导管 + 块表亮；料堆和 Q 都是 3 片薄片——每条序列只有 1 行
//   "这一步"的高亮：rank 0 用 opts.threads.caller（橙），rank 1 用 opts.threads.r1（蓝）。
export const demo = [
  { rank: 0, mode: null },
  { rank: 0, mode: 'prefill' },
  { rank: 0, mode: 'prefill-cache' },
  { rank: 0, mode: 'decode' },
  { rank: 1, mode: 'prefill-cache' },
  { rank: 0, mode: 'prefill', step: 5 },
];

const PAPER = '#fffaf0', GREY = '#ced4da', METAL = '#868e96';
// 每种走法：三堆料（进料斗里的 k/v，台上的 q）各多高；读哪条路；这一步写进的槽 [起, 止)
const MODES = {
  null: { piles: [0, 0, 0], fresh: 0, cache: 0, write: 0, runs: [] },
  prefill: { piles: [0, 0.4, 0], fresh: 1, cache: 0, write: 1, runs: [[0, 512]] },
  'prefill-cache': { piles: [0.4, 0.17, 0.12], fresh: 0, cache: 1, write: 1, runs: [[512, 767], [768, 786], [1024, 1034]] },
  decode: { piles: [0.045, 0.045, 0.045], fresh: 0, cache: 1, write: 1, runs: [[767, 768], [786, 787], [1034, 1035]] },
};
// 引擎第几步 → 这一步写进的槽 [起, 止)（故事第 7.7 节）；piles 不写就用 mode 的
const STEPS = {
  1: { runs: [[0, 512]] },
  2: { runs: [[512, 767], [768, 786], [1024, 1034]] },
  3: { runs: [[767, 768], [786, 787], [1034, 1035]] },
  5: { runs: [[768, 780]], piles: [0, 0.13, 0] },
};
const TABLE = [[0, 1, 2], [0, 1, 3], [4, -1, -1]]; // 第 2、3 步的块表
const NB = 5, SLOTS = 256;

export default function attention(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;
  const kC = K.shade(color, 0.6), vC = K.shade(color, 1.6), deckC = K.shade(color, 1.35), darkC = K.shade(color, 0.5);

  // ── 版面（z 从后到前）：后排两台机器 | 工序牌 | 槽架 · 块表 | 名字 ──
  const BASE = 0.12;
  const BZ0 = -hd + 0.08, BZ1 = -0.72;             // 后排机器
  const HX0 = -hw + 0.1, HX1 = -0.5;                // 进料斗
  const TX0 = 0.3, TX1 = hw - 0.1;                  // 注意力台
  const PZ0 = -0.69, PZ1 = -0.3;                    // 工序牌
  const RZ0 = -0.22, RZ1 = 0.66;                    // 槽架
  const RX0 = -hw + 0.08, RX1 = 1.2;                // 槽架
  const BOOMX = -0.92;                              // 吊臂所在的 x（1、2 两块之间）

  group.add(K.box(w, BASE, d, color, 0.14));

  // 名字：前沿右边（左边留给小人站）
  const LX0 = -1.3, LX1 = hw - 0.08, LZ0 = 0.8, LZ1 = hd - 0.06;
  add(K.silk(label, LX1 - LX0, LZ1 - LZ0, { sub, ink: K.inkOn(color) }), (LX0 + LX1) / 2, BASE + 0.012, (LZ0 + LZ1) / 2);

  // ── 槽架：k_cache（后排）、v_cache（前排），各 5 块 ──
  const RG = 0.04, BW = (RX1 - RX0 - RG * (NB - 1)) / NB;
  const laneZ = [[RZ0 + 0.05, (RZ0 + RZ1) / 2 - 0.025], [(RZ0 + RZ1) / 2 + 0.025, RZ1 - 0.05]];
  const RH = 0.1, RTOP = BASE + 0.04 + RH;
  add(K.box(RX1 - RX0, 0.04, RZ1 - RZ0, darkC, 0.05), (RX0 + RX1) / 2, BASE, (RZ0 + RZ1) / 2);
  const bx = (b) => RX0 + BW / 2 + b * (BW + RG);
  const slotX = (s) => bx(Math.floor(s / SLOTS)) - BW / 2 + ((s % SLOTS) / SLOTS) * BW;
  for (let b = 0; b < NB; b++) {
    laneZ.forEach(([z0, z1], i) => add(K.box(BW, RH, z1 - z0, i ? PAPER : GREY, 0.02), bx(b), BASE + 0.04, (z0 + z1) / 2));
  }
  { // 刻度：每块 8 格（一格 32 个槽）
    const pts = [];
    for (let b = 0; b < NB; b++) for (let t = 1; t < 8; t++) {
      const x = bx(b) - BW / 2 + (BW * t) / 8;
      for (const [z0, z1] of laneZ) pts.push(new T.Vector3(x, RTOP + 0.003, z0 + 0.03), new T.Vector3(x, RTOP + 0.003, z1 - 0.03));
    }
    group.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(pts), new T.LineBasicMaterial({ color: METAL })));
  }
  // 这一步写进的槽：最多 3 段 × K、V 两排；一段跨块时拆成每块一段（prefill 的 0…511 跨块 0、1）
  const runMeshes = [];
  for (let i = 0; i < 4; i++) {
    runMeshes.push(laneZ.map(([z0, z1]) => add(K.box(1, 0.03, z1 - z0 - 0.04, threads.caller, 0.005), 0, RTOP, (z0 + z1) / 2)));
  }
  const pieces = (runs) => {   // [起, 止) → 每块内的一段 [x0, x1]
    const out = [];
    for (const [a, b] of runs) for (let s = a; s < b;) {
      const e = Math.min(b, (Math.floor(s / SLOTS) + 1) * SLOTS);
      const x0 = slotX(s), x1 = x0 + ((e - s) / SLOTS) * BW;
      out.push([x0, x1]);
      s = e;
    }
    return out;
  };

  // ── 进料斗：这一步新算的 k、v，每条序列一堆（深 = k，浅 = v）──
  const TRAY = 0.1;
  add(K.box(HX1 - HX0, TRAY, BZ1 - BZ0, deckC, 0.08), (HX0 + HX1) / 2, BASE, (BZ0 + BZ1) / 2);
  add(K.box(HX1 - HX0 - 0.16, 0.012, BZ1 - BZ0 - 0.16, K.shade(color, 0.75), 0.05), (HX0 + HX1) / 2, BASE + TRAY, (BZ0 + BZ1) / 2);
  const PILEX = [-1.98, -1.43, -0.88], PW = 0.42, PZ = [BZ0 + 0.16, (BZ0 + BZ1) / 2, BZ1 - 0.16];
  const kvPiles = PILEX.map((x) => [
    add(K.box(PW, 1, PZ[1] - PZ[0] - 0.02, kC, 0.03), x, BASE + TRAY + 0.012, (PZ[0] + PZ[1]) / 2 - 0.01),
    add(K.box(PW, 1, PZ[2] - PZ[1] - 0.02, vC, 0.03), x, BASE + TRAY + 0.012, (PZ[1] + PZ[2]) / 2 + 0.01),
  ]);

  // ── 吊臂：立柱在工序牌一排，横梁沿 z 从进料斗上方伸到槽架上方 ──
  const POSTZ = (PZ0 + PZ1) / 2, BOOMY = 0.86, BZA = -1.4, BZB = (RZ0 + RZ1) / 2;
  add(K.cyl(0.07, BOOMY, METAL, { seg: 14 }), BOOMX, BASE, POSTZ);
  add(K.cyl(0.12, 0.04, K.shade(METAL, 0.7), { seg: 14 }), BOOMX, BASE, POSTZ);
  add(K.box(0.1, 0.07, BZB - BZA + 0.24, METAL, 0.02), BOOMX, BASE + BOOMY, (BZA + BZB) / 2);
  const carriage = new T.Group();
  add(K.box(0.24, 0.1, 0.24, GREY, 0.03), 0, -0.05, 0, carriage);
  const rod = add(K.solid(new T.CylinderGeometry(0.022, 0.022, 1, 8).translate(0, -0.5, 0), METAL, { edges: false }), 0, -0.05, 0, carriage);
  const head = new T.Group();
  const headBody = add(K.box(0.26, 0.07, 0.26, METAL, 0.03), 0, 0, 0, head);
  const chip = new T.Group();   // 夹着的一行：后半 K，前半 V
  add(K.box(0.16, 0.06, 0.1, kC, 0.01), 0, 0, -0.055, chip);
  add(K.box(0.16, 0.06, 0.1, vC, 0.01), 0, 0, 0.055, chip);
  add(chip, 0, -0.065, 0, head);
  carriage.add(head);
  add(carriage, BOOMX, BASE + BOOMY, BZA);

  // ── 注意力台：4 根 K/V 列（下深 K 上浅 V）+ 台前的 Q ──
  const DECK = 0.2, DTOP = BASE + DECK;
  add(K.box(TX1 - TX0, DECK, BZ1 - BZ0, deckC, 0.1), (TX0 + TX1) / 2, BASE, (BZ0 + BZ1) / 2);
  const COLX = [0.68, 1.12, 1.56, 2.0], COLZ = BZ0 + 0.3, CH = 0.3;
  for (const x of COLX) {
    add(K.box(0.3, CH, 0.32, kC, 0.04), x, DTOP, COLZ);
    add(K.box(0.3, CH, 0.32, vC, 0.04), x, DTOP + CH + 0.01, COLZ);
  }
  const QX = [0.62, 0.98, 1.34], QZ = BZ1 - 0.22;
  const qPiles = QX.map((x) => add(K.box(0.28, 1, 0.28, PAPER, 0.03), x, DTOP, QZ));
  add(K.silk('Q', 0.5, 0.36, { ink: K.INK }), 1.82, DTOP + 0.005, QZ);

  // ── 两条读路 ──
  // 短桥：进料斗 → 台（读刚算的 k、v）
  const BRZ = (BZ0 + BZ1) / 2 - 0.08;
  const bridge = add(K.box(TX0 - HX1 + 0.2, 0.06, 0.3, GREY, 0.02), (HX1 + TX0) / 2, BASE + 0.2, BRZ);
  add(K.box(0.08, 0.2, 0.2, METAL, 0.02), (HX1 + TX0) / 2, BASE, BRZ);
  // 块表：3 行（序列）× 3 格（块号），-1 是空位；在槽架右边
  const GX0 = RX1 + 0.12, GX1 = hw - 0.08, GZ0 = RZ0, GZ1 = RZ1;
  add(K.box(GX1 - GX0, 0.05, GZ1 - GZ0, PAPER, 0.05), (GX0 + GX1) / 2, BASE, (GZ0 + GZ1) / 2);
  const cells = [], CW = 0.24, CD = 0.15, CG = 0.04;
  const cellX0 = (GX0 + GX1) / 2 - (3 * CW + 2 * CG) / 2 + CW / 2, cellZ0 = GZ0 + 0.36;
  add(K.silk('块表', GX1 - GX0 - 0.1, 0.3, { ink: K.INK }), (GX0 + GX1) / 2, BASE + 0.062, GZ0 + 0.18);
  TABLE.forEach((row, r) => row.forEach((b, c) => {
    const m = add(K.box(CW, 0.05, CD, GREY, 0.02, { opacity: 0.4 }), cellX0 + c * (CW + CG), BASE + 0.05, cellZ0 + r * (CD + CG));
    cells.push({ m, b });
  }));
  // 导管：台前 → 块表（经块表读缓存），再一节连到槽架
  const CX = 2.02, CZ0 = BZ1 - 0.02, CZ1 = GZ0 + 0.02, CY = BASE + 0.14;
  const conduit = add(K.solid(new T.CylinderGeometry(0.12, 0.12, CZ1 - CZ0, 16).rotateX(Math.PI / 2), GREY), CX, CY, (CZ0 + CZ1) / 2);
  add(K.box(0.28, 0.06, 0.1, darkC, 0.02), CX, BASE + 0.05, GZ0 + 0.02);
  const link = add(K.box(GX0 - RX1 + 0.08, 0.05, 0.14, GREY, 0.01), (RX1 + GX0) / 2, BASE + 0.05, (RZ0 + RZ1) / 2);

  // ── 工序牌：① 写槽 → ② 注意力 ──
  const PZC = (PZ0 + PZ1) / 2;
  function badge(text, x0, x1) {
    const plate = add(K.box(x1 - x0, 0.05, PZ1 - PZ0, PAPER, 0.06), (x0 + x1) / 2, BASE, PZC);
    const ink = add(K.silk(text, x1 - x0 - 0.06, PZ1 - PZ0 - 0.02, { ink: K.INK }), (x0 + x1) / 2, BASE + 0.062, PZC);
    const lit = add(K.silk(text, x1 - x0 - 0.06, PZ1 - PZ0 - 0.02, { ink: '#ffffff' }), (x0 + x1) / 2, BASE + 0.062, PZC);
    return { plate, ink, lit };
  }
  const b1 = badge('① 写槽', BOOMX + 0.16, 0.16);   // 在吊臂立柱右边：左边那段会被放下的吊杆挡住
  const b2 = badge('② 注意力', 0.56, 1.7);
  const ARX0 = 0.2, ARX1 = 0.52;
  { // 箭头 ①→②
    const s = new T.Shape(), L = ARX1 - ARX0, hwid = 0.035, tip = 0.11;
    s.moveTo(0, -hwid); s.lineTo(L - tip, -hwid); s.lineTo(L - tip, -0.09); s.lineTo(L, 0);
    s.lineTo(L - tip, 0.09); s.lineTo(L - tip, hwid); s.lineTo(0, hwid); s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    add(K.solid(g, K.INK, { edges: false }), ARX0, BASE, PZC);
  }

  // ── 状态 → 一串数：[写入进度, 3 堆高, 读刚算的, 读缓存]；写进哪些槽另记 ──
  let rank = 0, runs = [], cur = null, gen = 0;
  const vec = (M) => [M.write, ...M.piles, M.fresh, M.cache];
  function setBadge(p, on, hl) {
    K.paint(p.plate, on ? hl : PAPER);
    p.ink.visible = !on;
    p.lit.visible = on;
  }
  function apply(v) {
    const hl = rank === 1 ? threads.r1 : threads.caller;
    const wr = v[0];
    // 吊臂：先沿横梁移到槽架上方，再放下投放头
    const zMove = Math.min(1, wr / 0.6), drop = Math.max(0, (wr - 0.5) / 0.5);
    carriage.position.z = BZA + (BZB - BZA) * zMove;
    const hang0 = 0.16, hang1 = BOOMY - 0.05 - (RTOP + 0.11 - BASE);
    const hang = hang0 + (hang1 - hang0) * drop;
    rod.scale.y = hang;
    head.position.y = -0.05 - hang - 0.07;
    chip.visible = wr > 0.02;
    K.paint(headBody, wr > 0.5 ? hl : METAL);
    const ps = drop > 0.98 ? pieces(runs) : [];
    runMeshes.forEach((pair, i) => pair.forEach((m) => {
      const p = ps[i];
      m.visible = !!p;
      if (!p) return;
      const wid = Math.max(p[1] - p[0], 0.03);
      m.scale.x = wid;
      m.position.x = p[1] - p[0] < 0.03 ? (p[0] + p[1]) / 2 : p[0] + wid / 2;
      K.paint(m, hl);
    }));
    setBadge(b1, wr > 0.5, hl);
    // 料堆：进料斗里的 k/v 和台上的 q 同步
    for (let i = 0; i < 3; i++) {
      const h = v[1 + i];
      for (const m of kvPiles[i]) { m.visible = h > 0.004; m.scale.y = Math.max(h, 0.001); }
      qPiles[i].visible = h > 0.004; qPiles[i].scale.y = Math.max(h, 0.001);
    }
    // 读路
    const fresh = v[4], cache = v[5];
    K.paint(bridge, fresh > 0.5 ? hl : GREY);
    K.paint(conduit, cache > 0.5 ? hl : GREY);
    K.paint(link, cache > 0.5 ? hl : GREY);
    for (const { m, b } of cells) {
      const on = cache > 0.5 && b >= 0;
      K.paint(m, on ? hl : GREY);
      m.material.opacity = m.children[0].material.opacity = on ? 1 : 0.4;
      m.material.depthWrite = on;
    }
    setBadge(b2, fresh > 0.5 || cache > 0.5, hl);
    cur = v;
  }
  apply(vec(MODES.null));

  return {
    group,
    top: BASE,
    stand: [-1.95, 1.3],
    legend: [
      { at: [bx(3), RTOP, laneZ[0][1]], title: '这一层的槽',
        text: 'KV cache 里这一层的两片（K、V），各 5 块，每块 256 个槽。',
        ref: ['nanovllm/engine/model_runner.py', 115, 120] },
      { at: [BOOMX, BASE + BOOMY + 0.07, BZA + 0.1], title: '① 按槽号写入',
        text: '每个新 token 由一个内核程序按槽号写入 K、V；槽号 -1 直接跳过。',
        ref: ['nanovllm/layers/attention.py', 21, 30] },
      { at: [CX, CY + 0.1, (CZ0 + CZ1) / 2], title: '② 两条读路',
        text: 'prefill 没有块表时用刚算的 k、v；其余走法经块表从缓存里读。',
        ref: ['nanovllm/layers/attention.py', 64, 74] },
      { at: [(ARX0 + ARX1) / 2, BASE + 0.03, PZC], title: '为什么先写',
        text: '有块表时 K/V 全从缓存读，新 token 的 K/V 得先写进去才看得到。',
        ref: ['nanovllm/layers/attention.py', 62, 66] },
    ],
    set(state, animate) {
      state = state || {};
      rank = state.rank === 1 ? 1 : 0;
      const M0 = MODES[state.mode] || MODES.null;
      const S = M0 !== MODES.null && STEPS[state.step];
      const M = S ? { ...M0, runs: S.runs, piles: S.piles || M0.piles } : M0;
      runs = M.runs;
      const to = vec(M), from = cur, me = ++gen;
      if (!animate) return apply(to);
      // 先 ① 后 ②：前半程走吊臂和料堆，后半程才亮读路
      K.tween(600, (k) => {
        if (me !== gen) return;
        const k1 = Math.min(1, k * 2), k2 = Math.max(0, k * 2 - 1);
        apply(to.map((t, i) => from[i] + (t - from[i]) * (i < 4 ? k1 : k2)));
      });
    },
  };
}

// ───────────────────────── 进入内部：一层注意力先把新 K/V 写进槽，再从哪里读 K/V ─────────────────────────
//
// 画面是 2 × 2 四块台面（rank 0 这张卡上的任意一层）：
//   后左 forward 收到的 q、k、v + 写入内核的对照表（程序号 idx → 第 idx 行 → slot_mapping[idx]）+ 内核的局部变量；
//        写入内核那几步，结果牌放在对照表上方（不压在写入箭头的路上）
//   后右 全局 Context（只摆这一步用到的字段；块表三行到"读缓存"那一步才展开）
//   前左 这一层的 k_cache / v_cache：5 块一行一块，每行 256 个槽（每行上面的宽条 = K，下面的窄条 = V，形状相同，宽窄只为区分）
//   前右 flash-attn（注意力内核）和它的输入 q、k/v，输出 o；函数牌 + rank 0 主线程小人（站在发起前向的函数牌旁，不跟着算子走）
//
// 部件 → 源码（nanovllm/ 下）
//   k_cache / v_cache 的 5 行 × 256 槽   kv_cache[0/1, 层]，每卡 (5, 256, 4, 128)：engine/model_runner.py:115-121；5 块是故事里的假设
//   块号牌"块 b · 槽 …"                 槽号 = 块号 × 256 + 块内第几格：engine/model_runner.py:154-161, 181；这一步注意力读到的块，牌子变橙
//   淡粉的格段                           已经写进去的 K/V，印着是谁的 token、哪些槽（故事第 7.5、7.7 节）
//   灰粉 + "旧数据"                      块换了主人后显存里留下的旧 K/V（block_manager.py:20-23 只改记账，不清显存）
//   橙色格段                             这一步写进的槽：layers/attention.py:28-30
//   格段外圈的橙框                       这一步注意力读的范围：layers/attention.py:67-74（经块表、按长度）
//   q / k / v 形状牌                     layers/attention.py:59；models/qwen3.py:79-81（每卡 8 个查询头、4 个 KV 头、128）
//   对照表三行                           store_kvcache 的 N 个程序：idx = program_id（:21），slot = slot_mapping[idx]（:22）
//   N、D、idx、slot 名牌                 :34-35, :21-22
//   Context 板                           utils/context.py:5-14；由 engine/model_runner.py:169, 187 填好；第 3 轮的补行见 :203-210
//   k, v 输入牌                          第 66 行把 k、v 换成整张缓存；decode 直接读缓存（:72）
//   flash-attn 台                        flash_attn_varlen_func（:67-70）/ flash_attn_with_kvcache（:72-74），外部库
//   查询头 → KV 头的连线                 8 个查询头两两共用 4 个 KV 头，由 flash-attn 完成【外部】
//
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；墨色牌 = 计算 / 比较结果，用完就收；深灰白字 = 变量名牌；
// 半透明 + 虚线边 = 不存在 / 还没写 / 假设（只用于这些）。假设那一步整个场景围一圈墨色虚线，并挂横幅。
// 真实存在的旧 K/V 不用虚线，用褪色的主色 + "旧数据"字样。
// 数据：story.md 第 7 节（5 块、每块 256 槽；第 1、2、3、4 轮的槽号、块表、长度），一个数都没改。
// 轮 / 步按 story 第 10 节：引擎调一次 step() 叫"第 N 轮"，"第 N 步"只指这里讲解的小步骤。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057';
  const PADC = '#f1f3f5', FNC = K.shade(color, 1.8);
  const SEGK = K.shade(color, 1.55), SEGV = K.shade(color, 1.3), LANEV = '#dee2e6';
  // 旧数据：主色褪成灰粉（实心，不是虚线——它真实存在）
  const OLDK = '#' + new THREE.Color(SEGK).lerp(new THREE.Color('#ced4da'), 0.6).getHexString(), OLDV = '#' + new THREE.Color(SEGV).lerp(new THREE.Color('#adb5bd'), 0.6).getHexString();

  // ── 尺寸
  const W = 20.4, D = 16.4, FT = 0.12, PT = FT + 0.04;
  const PADS = [[-10.0, 3.0, -8.1, -0.6], [3.2, 10.0, -8.1, -0.6], [-10.0, 3.0, -0.4, 8.1], [3.2, 10.0, -0.4, 8.1]];
  // 前左：缓存（块号牌 | k/v 记号 | 256 个槽）
  const LX0 = -5.75, LX1 = 2.8, SW = (LX1 - LX0) / 256, MINW = 0.14;
  const rowZ = (b) => 1.7 + 1.44 * b, KZ = (b) => rowZ(b) - 0.2, VZ = (b) => rowZ(b) + 0.42;
  const KD = 0.85, VD = 0.32, LH = 0.1, LT = PT + LH, BL_X = -7.925, BL_W = 3.75;
  // 后左：形状牌、对照表、内核变量、结果牌（结果牌在对照表上方，和形状牌不同时出现）
  const SHZ = -7.1, GLZ = -6.25, IDZ = -5.55, TKZ = -4.65, SLZ = -3.75, CD = 0.8, RN_X = -8.55, CX0 = -7.05;
  const KV1Z = -2.4, KV2Z = -1.45, IL_X = -5.0, IL_Z = -7.25, JB_X = -1.3, JB_Z = -1.55;
  const KVP = [['idx', KV1Z, -9.55, -7.92], ['slot', KV2Z, -9.55, -7.92]];
  // 后右：Context（只摆用到的字段，往上挤紧）
  const CN_X = 4.525, CV_X = 7.85, CZ = (k) => -6.85 + 0.8 * k, BZ = (nf, r) => -6.8 + 0.8 * nf + 0.7 * r, BTX = (j) => 6.7 + 0.8 * j;
  // 前右：注意力台
  const MN_X = 3.9, MV_X = 7.1, MQZ = 0.25, MKZ = 1.15, MZ = 2.6, MX = 6.6, OZ = 3.95, IRZ = 5.5, FNZ = 7.3, FN_X = 5.7, MAN_X = 8.9;

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  function dashRect(w, d, col, t = 0.06) {
    const g = new THREE.Group(), DL = 0.24, GAP = 0.14;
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
  // 印着字的平板，原点在底面中心；多行各占一等份。o.opacity 半透明，o.dash 虚线边颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash, 0.05), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.12, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = CD) => plate(t, w, d, col, { h: 0.1 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY, ink: '#495057' });
  const tag = (t, w, d = CD) => plate(t, w, d, NAME, { h: 0.08 });
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  function arrow(col, r = 0.075) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, r, r), hg = new THREE.ConeGeometry(r * 2, 0.3, 14);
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
  function person() {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, CALL, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), CALL, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 粗估一行字要多宽（汉字算宽一些）
  const textW = (t) => { let n = 0; for (const ch of String(t)) n += /[　-鿿＀-￯]/.test(ch) ? 1.6 : 1; return 0.21 * n + 0.4; };

  // ── 常驻：地板、四块台面
  group.add(K.box(W, FT, D, K.shade(color, 1.88), 0.2));
  for (const [x0, x1, z0, z1] of PADS) put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);

  // ── 数据（故事第 7 节）
  const RANGE = (a, b) => (b - a > 1 ? `槽 ${a}–${b - 1}` : `槽 ${a}`);
  const S01 = [[0, 256, 's0…s255'], [256, 512, 's256…s511']];
  // 缓存里有什么：[起, 止, 谁的 token, 画法, 整句标签（可省）]；画法 'ghost' = 假设里还没写（虚线），'old' = 换了主人留下的旧数据，'bare' = 不印字
  const CONT = {
    e: [],
    1: S01,
    '2a': [...S01, [512, 767, 'a0…a254']],
    '2b': [...S01, [512, 767, 'a0…a254'], [768, 786, 'b0…b17']],
    2: [...S01, [512, 767, 'a0…a254'], [768, 786, 'b0…b17'], [1024, 1034, 'c0…c9']],
    h: [...S01, [512, 767, '还没写', 'ghost'], [768, 786, '还没写', 'ghost'], [1024, 1034, '还没写', 'ghost']],
    3: [...S01, [512, 768, 'a0…a254, A#1'], [768, 787, 'b0…b17, B#1'], [1024, 1035, 'c0…c9, C#1']],
    '4a': [...S01, [512, 768, 'a0…a254, A#1'], [768, 787, 'b0…b17, B#1'], [1024, 1035, '旧数据：C 的 c0…c9, C#1', 'old']],
    4: [...S01, [512, 768, 'a0…a254, A#1'], [768, 788, 'b0…b17, B#1, B#2'], [1024, 1025, 'A#2', 'bare'], [1025, 1035, '', 'old', '槽 1024 = A#2 · 1025–1034 = C 的旧数据']],
  };
  const SHAPES = { 1: ['(512, 8, 128)', '(512, 4, 128)'], 2: ['(283, 8, 128)', '(283, 4, 128)'], 3: ['(3, 8, 128)', '(3, 4, 128)'], '3p': ['(4, 8, 128)', '(4, 4, 128)'], 4: ['(2, 8, 128)', '(2, 4, 128)'] };
  const BT3 = [['A', [0, 1, 2]], ['B', [0, 1, 3]], ['C', [4, -1, -1]]];
  const CTX = {
    1: { is_prefill: 'True', cu_q: '[0, 512]', cu_k: '[0, 512]', lens: null, bt: null },
    2: { is_prefill: 'True', cu_q: '[0, 255, 273, 283]', cu_k: '[0, 767, 1297, 1307]', lens: null, bt: BT3 },
    3: { is_prefill: 'False', cu_q: null, cu_k: null, lens: '[768, 531, 11]', bt: BT3 },
    '3p': { is_prefill: 'False', cu_q: null, cu_k: null, lens: '[768, 531, 11, 0]', bt: BT3 },
    4: { is_prefill: 'False', cu_q: null, cu_k: null, lens: '[769, 532]', bt: [['A', [0, 1, 2, 4]], ['B', [0, 1, 3, -1]]] },
  };
  const CFN = { is_prefill: 'is_prefill', cu_q: 'cu_seqlens_q', cu_k: 'cu_seqlens_k', lens: 'context_lens' };
  // prefill 摆 is_prefill、cu_seqlens_q / k；decode 摆 is_prefill、context_lens。块表在它们下面
  const ctxF = (c) => (c.lens ? ['is_prefill', 'lens'] : ['is_prefill', 'cu_q', 'cu_k']);
  // 对照表：[组, 程序号, 第 idx 行是谁, 槽号]；只有组号的是省略号
  const TBL = {
    1: { g: ['A 的前 512 行：s0…s511（位置 0…511）'], c: [[0, 0, 's0', 0], [0, 1, 's1', 1], [0], [0, 255, 's255', 255], [0, 256, 's256', 256], [0], [0, 511, 's511', 511]] },
    2: { g: ['A 的 255 行', 'B 的 18 行', 'C 的 10 行'],
      c: [[0, 0, 'a0', 512], [0, 1, 'a1', 513], [0], [0, 254, 'a254', 766], [1, 255, 'b0', 768], [1], [1, 272, 'b17', 785], [2, 273, 'c0', 1024], [2], [2, 282, 'c9', 1033]] },
    3: { g: ['A', 'B', 'C'], c: [[0, 0, 'A#1', 767], [1, 1, 'B#1', 786], [2, 2, 'C#1', 1034]] },
    '3p': { g: ['A', 'B', 'C', '补的一行'], c: [[0, 0, 'A#1', 767], [1, 1, 'B#1', 786], [2, 2, 'C#1', 1034], [3, 3, '空行', -1]] },
    4: { g: ['A', 'B'], c: [[0, 0, 'A#2', 1024], [1, 1, 'B#2', 787]] },
  };
  const NUMW = 0.95, ELLW = 0.45, CG = 0.08, GG = 0.22;
  function colLayout(t) {
    const xs = [], spans = [];
    let x = CX0, g = -1;
    for (const c of t.c) {
      if (c[0] !== g) { if (g >= 0) x += GG; g = c[0]; spans[g] = [x, x]; }
      const w = c.length > 1 ? NUMW : ELLW;
      xs.push(x + w / 2);
      spans[g][1] = x + w;
      x += w + CG;
    }
    return { xs, spans };
  }

  // 槽段 [a, b) → 每块一段 [块, x0, x1]
  function pieces(a, b) {
    const out = [];
    for (let s = a; s < b;) {
      const blk = Math.floor(s / 256), e = Math.min(b, (blk + 1) * 256);
      let x0 = LX0 + (s % 256) * SW, x1 = x0 + (e - s) * SW;
      if (x1 - x0 < MINW) { x1 = x0 + MINW; if (x1 > LX1) { x1 = LX1; x0 = LX1 - MINW; } }
      out.push([blk, x0, x1]);
      s = e;
    }
    return out;
  }

  // ── 状态 → 画面。所有会变的东西都是条目：按名字建一次，之后只改显隐和位置（和套环颜色）
  // 状态字段（都可省）：
  //   fn [函数, 小字]   函数牌 + 小人      banner 'hypo' | 'jump'
  //   cache 'e' | 1 | 2 | 'h' | 3 | '4a' | 4   缓存里有什么      now [[起, 止]…] 这一步写的槽      read [[起, 止]…] 这一步读的范围（读到的块，块号牌变橙）
  //   shapes 1 | 2 | 3 | '3p' | 4   q、k、v 的形状     shapeHot  形状牌亮
  //   ctx 1 | 2 | 3 | '3p' | 4      Context 板        ctxHot [字段…]（'bt' = 块表）   btHot 行号   btLater 块表先只写"有"，不展开
  //   tbl 1 | 2 | 3 | '3p' | 4      对照表            ring [[起列, 止列, 橙]…]   wr [[列, 槽]…] 写入箭头   slotHot [列…]
  //   kvars { idx, slot, hot: [名…] }   内核的局部变量（N、D 写在结果牌上）      inkL / inkR [两行]  左上 / 右的结果牌
  //   mach { kind: 'varlen' | 'kvcache', q, kv, kvHot, qHot }   注意力台      o 输出形状      gqa  查询头 → KV 头
  function build(s, want) {
    // 缓存：表头、块号牌、空槽条常驻（从第 1 步就要讲）
    if (s.cache != null) {
      want('chead', () => {
        const g = new THREE.Group();
        g.add(K.at(tag('k_cache', 1.7, 0.7), -9.1, 0, 0.15));
        g.add(K.at(cell('每块上面的宽条 = K', 3.9, '#fffaf0', 0.7), -6.25, 0, 0.15));
        g.add(K.at(tag('v_cache', 1.7, 0.7), -3.25, 0, 0.15));
        g.add(K.at(cell('下面的窄条 = V（形状相同）', 4.85, '#fffaf0', 0.7), 0.4, 0, 0.15));
        g.add(K.at(K.silk('块内第几格（从 0 数）→', BL_W, 0.5, { ink: NAME }), BL_X, 0.012, 0.85));
        for (const off of [0, 64, 128, 192, 255]) g.add(K.at(K.silk(String(off), 0.8, 0.5, { ink: NAME }), LX0 + (off + 0.5) * SW, 0.012, 0.85));
        for (let b = 0; b < 5; b++) {
          g.add(K.at(K.silk('k', 0.3, 0.5, { ink: DGREY }), LX0 - 0.2, 0.012, KZ(b)));
          g.add(K.at(K.silk('v', 0.3, 0.32, { ink: DGREY }), LX0 - 0.2, 0.012, VZ(b)));
          g.add(K.at(K.box(LX1 - LX0, LH, KD, '#fffaf0', 0.03), (LX0 + LX1) / 2, 0, KZ(b)));
          g.add(K.at(K.box(LX1 - LX0, LH, VD, LANEV, 0.03), (LX0 + LX1) / 2, 0, VZ(b)));
        }
        return noShadow(g);
      }, [0, PT, 0]);
      const readBlk = new Set();
      for (const [a, b] of s.read || []) for (const [blk] of pieces(a, b)) readBlk.add(blk);
      for (let b = 0; b < 5; b++) {
        const hot = readBlk.has(b);
        want(`blk|${b}|${hot ? 1 : 0}`, () => {   // 块号和槽号放一行；两段字各给定宽，五块的字一样大
          const g = plate([], BL_W, 1.2, hot ? CALL : LGREY, { h: 0.1 }), ink = hot ? '#ffffff' : INK;
          g.add(K.at(K.silk('块 ' + b, 0.95, 0.72, { ink }), -BL_W / 2 + 0.55, 0.112, 0));
          g.add(K.at(K.silk(`槽 ${b * 256}–${b * 256 + 255}`, 2.65, 0.72, { ink }), BL_W / 2 - 1.42, 0.112, 0));
          return g;
        }, [BL_X, PT, rowZ(b) - 0.02]);
      }
      for (const [a, b, who, kind, lab] of CONT[s.cache]) {
        const gh = kind === 'ghost', old = kind === 'old', label = lab || who + ' · ' + RANGE(a, b);
        const ck = gh ? LGREY : old ? OLDK : SEGK, cv = gh ? LGREY : old ? OLDV : SEGV, op = gh ? { opacity: 0.45 } : undefined;
        for (const [blk, x0, x1] of pieces(a, b)) {
          const w = x1 - x0, cx = (x0 + x1) / 2;
          want(`seg|${a}|${b}|${who}`, () => {
            const g = new THREE.Group();
            g.add(K.at(K.box(w, 0.09, KD - 0.06, ck, 0.02, op), 0, 0, KZ(blk)));
            g.add(K.at(K.box(w, 0.09, VD - 0.06, cv, 0.02, op), 0, 0, VZ(blk)));
            if (gh) g.add(K.at(dashRect(w + 0.02, VZ(blk) - KZ(blk) + VD / 2 + KD / 2, INK, 0.045), 0, 0.1, (KZ(blk) - KD / 2 + VZ(blk) + VD / 2) / 2));
            return noShadow(g);
          }, [cx, LT, 0]);
          if (kind === 'bare') continue;
          if (w > textW(label) * 1.3 + 0.3) want(`seglab|${a}|${b}|${who}`, () => K.silk(label, w - 0.2, 0.7, { ink: INK }), [cx, LT + 0.15, KZ(blk)]);
          else {   // 太窄：字印在它右边的空槽上，前面一个箭头指回去
            const t = '← ' + label, tw = Math.min(textW(t) * 1.3, LX1 - x1 - 0.2);
            want(`segtag|${a}|${b}|${who}`, () => K.silk(t, tw, 0.7, { ink: gh || old ? NAME : INK }), [x1 + 0.1 + tw / 2, LT + 0.012, KZ(blk)]);
          }
        }
      }
      for (const [a, b] of s.now || []) for (const [blk, x0, x1] of pieces(a, b)) {
        want(`now|${a}|${b}|${blk}`, () => {
          const g = new THREE.Group(), w = x1 - x0;
          g.add(K.at(K.box(w, 0.13, KD - 0.04, CALL, 0.02), 0, 0, KZ(blk)));
          g.add(K.at(K.box(w, 0.13, VD - 0.04, CALL, 0.02), 0, 0, VZ(blk)));
          if (b - a === 1) {   // 单个槽太细：竖一面小旗，印上槽号
            const fx = Math.min(1.0, LX1 - (x0 + x1) / 2 - 0.55);
            g.add(K.at(K.cyl(0.035, 0.75, CALL, { seg: 8, edges: false }), 0, 0, KZ(blk)));
            g.add(K.at(plate(String(a), 1.1, 0.62, CALL, { h: 0.06 }), fx, 0.75, KZ(blk) - 0.1));
          }
          return noShadow(g);
        }, [(x0 + x1) / 2, LT, 0]);
      }
      for (const [a, b] of s.read || []) for (const [blk, x0, x1] of pieces(a, b)) {
        const z0 = KZ(blk) - KD / 2 - 0.13, z1 = VZ(blk) + VD / 2 + 0.13;
        want(`read|${blk}|${a}|${b}`, () => ring(x1 - x0 + 0.26, z1 - z0, 0.05), [(x0 + x1) / 2, PT, (z0 + z1) / 2], CALL);
      }
    }
    // q、k、v 的形状
    if (s.shapes != null) {
      const [qs, ks] = SHAPES[s.shapes], hot = s.shapeHot ? CALL : '#fffaf0';
      want('shead', () => K.silk('forward(q, k, v) 收到的三个张量（rank 0 这张卡）', 8.0, 0.45, { ink: DGREY }), [-5.2, PT + 0.012, -7.82]);
      [['q', qs, -9.45, -7.55], ['k', ks, -5.45, -3.55], ['v', ks, -1.45, 0.45]].forEach(([n, v, nx, vx]) => {
        want('sn' + n, () => tag(n, 0.8, CD), [nx, PT, SHZ]);
        want(`sv${n}|${v}|${hot}`, () => cell(v, 3.0, hot, CD), [vx, PT, SHZ]);
      });
    }
    // 对照表：程序号 → 第几行 → 槽号
    if (s.tbl != null) {
      const t = TBL[s.tbl], { xs, spans } = colLayout(t), sh = new Set(s.slotHot || []);
      [['idx 程序号', IDZ], ['k、v 的行', TKZ], ['slot_mapping', SLZ]].forEach(([n, z]) => want('rn' + z, () => tag(n, 2.7, CD), [RN_X, PT, z]));
      t.g.forEach((gl, g) => want(`gl|${s.tbl}|${g}`, () => K.silk(gl, Math.max(spans[g][1] - spans[g][0], 0.9), 0.55, { ink: DGREY }), [(spans[g][0] + spans[g][1]) / 2, PT + 0.012, GLZ]));
      t.c.forEach((c, i) => {
        const x = xs[i];
        if (c.length === 1) {
          for (const z of [IDZ, TKZ, SLZ]) want(`ell|${s.tbl}|${i}|${z}`, () => K.silk('…', 0.45, 0.5, { ink: INK }), [x, PT + 0.012, z]);
          return;
        }
        want(`ci|${s.tbl}|${i}`, () => cell(String(c[1]), NUMW, '#fffaf0'), [x, PT, IDZ]);
        want(`ct|${s.tbl}|${i}`, () => cell(c[2], NUMW, c[3] < 0 ? LGREY : '#fffaf0'), [x, PT, TKZ]);
        want(`cs|${s.tbl}|${i}|${sh.has(i) ? 1 : 0}`, () => cell(String(c[3]), NUMW, sh.has(i) ? CALL : '#fffaf0'), [x, PT, SLZ]);
      });
      (s.ring || []).forEach(([i0, i1, hv], k) => {
        const x0 = xs[i0] - (t.c[i0].length > 1 ? NUMW : ELLW) / 2, x1 = xs[i1] + (t.c[i1].length > 1 ? NUMW : ELLW) / 2;
        want('cring' + k, () => ring(1, 1, 0.05), [(x0 + x1) / 2, PT, (IDZ + SLZ) / 2], hv ? CALL : GREY);
        wantScale.set('cring' + k, [x1 - x0 + 0.18, SLZ - IDZ + CD + 0.24]);
      });
      for (const [i, slot] of s.wr || []) {
        const blk = Math.floor(slot / 256), px = pieces(slot, slot + 1)[0];
        arr(want, `wr|${s.tbl}|${i}|${slot}`, [xs[i], PT + 0.5, SLZ + CD / 2 + 0.05], [(px[1] + px[2]) / 2, LT + 0.25, KZ(blk) - KD / 2], CALL);
      }
    }
    // 内核的局部变量
    if (s.kvars) {
      const v = s.kvars, hot = new Set(v.hot || []);
      KVP.forEach(([n, z, nx, vx]) => {
        if (v[n] == null) return;
        want('kn' + n, () => tag(n, 0.8, 0.8), [nx, PT, z]);
        want(`kv${n}|${v[n]}|${hot.has(n) ? 1 : 0}`, () => cell(v[n], 2.3, hot.has(n) ? CALL : '#fffaf0', 0.8), [vx, PT, z]);
      });
    }
    if (s.inkL) want('inkL|' + s.inkL.join('|'), () => plate(s.inkL, 8.6, 1.3, INK), [IL_X, PT, IL_Z]);
    // Context：只摆这一步用到的字段
    if (s.ctx != null) {
      const c = CTX[s.ctx], hot = new Set(s.ctxHot || []), F = ctxF(c), nf = F.length;
      want('ctxhead', () => tag('context = get_context()', 6.5, 0.65), [6.6, PT, -7.7]);
      F.forEach((f, k) => {
        want('cn' + f, () => tag(CFN[f], 2.35, 0.72), [CN_X, PT, CZ(k)]);
        want(`cv${f}|${c[f]}|${hot.has(f) ? 1 : 0}`, () => cell(c[f], 4.0, hot.has(f) ? CALL : '#fffaf0', 0.72), [CV_X, PT, CZ(k)]);
      });
      if (!c.bt) {
        want('cnbt', () => tag('block_tables', 2.35, 0.72), [CN_X, PT, BZ(nf, 0)]);
        want('cvbt|none', () => ghost('None：不带块表', 4.0, 0.72), [CV_X, PT, BZ(nf, 0)]);
      } else if (s.btLater) {
        want('cnbt', () => tag('block_tables', 2.35, 0.72), [CN_X, PT, BZ(nf, 0)]);
        want('cvbt|later', () => cell('有（读缓存时再展开）', 4.0, '#fffaf0', 0.72), [CV_X, PT, BZ(nf, 0)]);
      } else {
        want('cnbt', () => tag('block_tables', 2.35, 0.72), [CN_X, PT, BZ(nf, 1)]);
        c.bt.forEach(([who, row], r) => {
          const rh = s.btHot === r || hot.has('bt');
          want(`btl|${who}|${r}`, () => K.silk(who, 0.5, 0.55, { ink: INK }), [6.08, PT + 0.012, BZ(nf, r)]);
          row.forEach((b, j) => want(`bt|${r}|${j}|${b}|${rh ? 1 : 0}`, () => (b < 0 ? ghost('-1', 0.74, 0.62) : cell(String(b), 0.74, rh ? CALL : '#fffaf0', 0.62)), [BTX(j), PT, BZ(nf, r)]));
        });
      }
    }
    // 注意力台
    if (s.mach) {
      const m = s.mach;
      want('mqn', () => tag('q', 1.0, CD), [MN_X, PT, MQZ]);
      want(`mqv|${m.q}|${m.qHot ? 1 : 0}`, () => cell(m.q, 5.3, m.qHot ? CALL : '#fffaf0'), [MV_X, PT, MQZ]);
      want('mkn', () => tag('k, v', 1.0, CD), [MN_X, PT, MKZ]);
      want(`mkv|${m.kv}|${m.kvHot ? 1 : 0}`, () => cell(m.kv, 5.3, m.kvHot ? CALL : '#fffaf0'), [MV_X, PT, MKZ]);
      const fname = m.kind === 'kvcache' ? 'flash_attn_with_kvcache' : 'flash_attn_varlen_func';
      want('mach|' + fname, () => {
        const g = new THREE.Group();
        g.add(K.box(6.4, 0.32, 1.55, MGREY, 0.1));
        g.add(K.at(K.silk(fname, 6.0, 0.78, { ink: INK }), 0, 0.332, -0.3));
        g.add(K.at(K.silk('causal=True · flash-attn 库【外部】', 5.8, 0.58, { ink: '#343a40' }), 0, 0.332, 0.4));
        return noShadow(g);
      }, [MX, PT, MZ]);
    }
    if (s.o) {
      want('on', () => tag('o', 1.0, CD), [MN_X, PT, OZ]);
      want('ov|' + s.o, () => cell(s.o, 5.3, CALL), [MV_X, PT, OZ]);
    }
    if (s.inkR) want('inkR|' + s.inkR.join('|'), () => plate(s.inkR, 6.5, 1.75, INK), [MX, PT, IRZ]);
    if (s.gqa) {
      const qc = (h) => 4.95 + 0.66 * h, kc = (k) => (qc(2 * k) + qc(2 * k + 1)) / 2, GQ = 4.0, GK = 5.55;
      want('gq', () => tag('q 头', 1.1, 0.7), [3.9, PT, GQ]);
      want('gk', () => tag('kv 头', 1.1, 0.7), [3.9, PT, GK]);
      for (let h = 0; h < 8; h++) {
        want('gqc' + h, () => cell(String(h), 0.6, '#fffaf0', 0.7), [qc(h), PT, GQ]);
        arr(want, 'gqa' + h, [qc(h), PT + 0.25, GQ + 0.38], [kc(h >> 1), PT + 0.2, GK - 0.38], DGREY, 0.05);
      }
      for (let k = 0; k < 4; k++) want('gkc' + k, () => cell(String(k), 1.25, SEGK, 0.7), [kc(k), PT, GK]);
    }
    // 函数牌 + 小人、横幅
    if (s.fn) {
      want('fn|' + s.fn.join('|'), () => plate(s.fn, 4.7, 1.4, FNC, { ink: INK }), [FN_X, PT, FNZ]);
      want('man', person, [MAN_X, PT, FNZ]);
    }
    if (s.banner === 'hypo') {
      want('hypoB', () => { const g = new THREE.Group(); g.add(K.box(6.5, 0.06, 1.55, INK, 0.08)); g.add(K.at(plate(['假设：如果先算注意力、后写缓存', '真实源码是先写（第 63 行在前）'], 6.35, 1.4, '#fffaf0', { h: 0.06, dash: INK, ink: INK }), 0, 0.06, 0)); return noShadow(g); }, [MX, PT, FNZ]);
      want('hypoF', () => dashRect(W - 0.25, D - 0.25, INK, 0.1), [0, PT + 0.01, 0]);
    }
    if (s.banner === 'jump') {
      want('jumpB', () => { const g = new THREE.Group(); g.add(K.box(5.9, 0.06, 1.75, INK, 0.08)); g.add(K.at(plate(['跳时间：到第 4 轮', 'C 被抢占，块 4 给了 A'], 5.75, 1.6, '#fffaf0', { h: 0.06, ink: INK }), 0, 0.06, 0)); return noShadow(g); }, [JB_X, PT, JB_Z]);
    }
  }
  function arr(want, key, a, b, col = INK, r = 0.075) {
    want(key + '|' + col, () => {
      const g = new THREE.Group();
      g.add(aim(arrow(col, r), [0, 0, 0], [b[0] - a[0], b[1] - a[1], b[2] - a[2]]));
      return noShadow(g);
    }, a);
  }

  const items = new Map(), wantScale = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); if (it.sc) it.obj.scale.set(it.sc[0] * Math.max(it.s, 0.001), Math.max(it.s, 0.001), it.sc[1] * Math.max(it.s, 0.001)); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    wantScale.clear();
    build(state || {}, (key, make, p, col) => wanted.set(key, { make, p, col }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null, sc: null };
      group.add(it.obj);
      items.set(key, it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p, sc1 = wantScale.get(key) || it.sc;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1, c0: it.s < 0.02 || !it.sc ? sc1 : it.sc, c1: sc1 });
    }
    const step = (k) => {
      for (const q of plan) {
        q.it.s = q.s0 + (q.s1 - q.s0) * k;
        q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k);
        q.it.sc = q.c1 ? q.c0.map((v, j) => v + (q.c1[j] - v) * k) : null;
        place(q.it);
      }
    };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点
  const top = (x, z, dy = 0.12) => [x, PT + dy, z];
  const slotAt = (s) => { const [b, x0, x1] = pieces(s, s + 1)[0]; return top((x0 + x1) / 2, KZ(b), 0.2); };
  const midAt = (a, b) => { const [blk, x0, x1] = pieces(a, b)[0]; return top((x0 + x1) / 2, KZ(blk), 0.2); };
  const blkAt = (b) => top(BL_X, rowZ(b));
  const ctxAt = (k) => top(CV_X, CZ(k)), btAt = (r, j = 1, nf = 3) => top(BTX(j), BZ(nf, r));
  const colAt = (tbl, i, z = SLZ) => top(colLayout(TBL[tbl]).xs[i], z), shapeAt = (i) => top([-7.55, -3.55, 0.45][i], SHZ);
  const kvAt = (n) => { const r = KVP.find((e) => e[0] === n); return top(r[3], r[1]); };
  const ilAt = top(IL_X, IL_Z), irAt = top(MX, IRZ), mqAt = top(MV_X, MQZ), mkAt = top(MV_X, MKZ), oAt = top(MV_X, OZ);

  // ── 每一步
  // 小人 = rank 0 主线程，站在发起这次前向的函数牌旁：prefill 是 run_model 逐个发起 GPU 算子，decode 是回放录好的 graph
  const RUN = (n) => ['run_model()', `第 ${n} 轮 · prefill`];
  const REPLAY = (n) => ['graph.replay()', `第 ${n} 轮 · decode 回放`];
  const VIEW_FRONT = [-10.1, -0.5, 10.1, 8.2], VIEW_BACK = [-10.1, -8.2, 10.1, -0.5];
  const P1V = [-10.1, -8.2, 3.1, -0.5], P4V = [3.1, -0.5, 10.1, 8.2];
  const KC = (b) => [-10.1, -8.1, 3.1, rowZ(b) + 0.7];                                  // 结果牌 + 对照表 + 缓存的前几块
  const RD = (b0, b1) => [-10.1, rowZ(b0) - 0.95, 10.1, Math.max(rowZ(b1) + 0.7, IRZ + 0.95)];   // 缓存的几块 + 注意力台
  const M2 = (kv, q = '(283, 8, 128)', o = {}) => ({ kind: 'varlen', q, kv, ...o });
  const MD = { kind: 'kvcache', q: '(4, 1, 8, 128) · 每条 1 个查询', kv: '直接读 k_cache、v_cache' };
  const MD2 = { kind: 'kvcache', q: '(2, 1, 8, 128) · 每条 1 个查询', kv: '直接读 k_cache、v_cache' };

  const steps = [
    { title: '这一层的两片缓存',
      text: 'KV 缓存存的是模型给每个 token 算出的 K、V 两组向量：后面的 token 做注意力时要回头读它们。开机时 allocate_kv_cache 一次申请一整块 kv_cache，每卡形状 (2, 28 层, 5 块, 256, 4 头, 128)（层数、KV 头数、128 维都来自模型的 config.json【外部】，KV 头两卡各一半），再逐层发下去：第 n 层拿 kv_cache[0, n] 当 k_cache、kv_cache[1, n] 当 v_cache。画面上每块占一行：上面的宽条是这一块的 K，下面的窄条是同一块的 V，两者形状一样，宽窄只为区分；顶上 0、64…255 是块内第几格。本例假设只有 5 块【假设】；真实块数由空闲显存算出，常见显卡上大约几百到几千块【推断】。',
      code: ['nanovllm/engine/model_runner.py', 115, 121],
      view: VIEW_FRONT,
      state: { fn: ['allocate_kv_cache()', '开机时 · 每层发两片'], cache: 'e', inkR: ['kv_cache (2, 28, 5, 256, 4, 128)', '第 n 层：[0, n] 是 K，[1, n] 是 V'] },
      notes: [
        { at: blkAt(2), title: '槽号', text: '槽号 = 块号 × 256 + 块内第几格（都从 0 数）。一个槽放一个 token 的 K（4 头 × 128 个数），v_cache 同一槽放它的 V。' },
        { at: top(-6.25, 0.15), title: '上 K 下 V', text: '每一行上面的宽条是 k_cache 里这一块，下面的窄条是 v_cache 里同一块；两片都是 (5, 256, 4, 128)。' },
        { at: irAt, title: '每层一份', text: '28 层各有自己的两片，都是同一块 kv_cache 的切片（model_runner.py:119-120）。' },
      ] },
    { title: '第 1 轮：收到 q、k、v',
      text: '引擎主循环调一次 step() 叫一轮。第 1 轮是 prefill（把提示词送进模型算；一条长提示词可以分几轮算完）。A 有 767 个 token，本例一轮最多算 512 个【演示参数，默认 16384】，所以 A 分两轮算，这一轮只算 s0…s511。这一层的 qkv_proj 已把它们投影成 q、k、v（q、k 还做过归一化和旋转位置编码，v 没有，qwen3.py:77-85），forward 收到的就是这三个张量。',
      code: ['nanovllm/layers/attention.py', 59, 59],
      view: [-10.1, -8.2, 3.1, -5.6],
      state: { fn: RUN(1), cache: 'e', shapes: 1, shapeHot: 1 },
      notes: [
        { at: shapeAt(0), title: 'q：512 行', text: '512 个 token × 8 个查询头 × 128。k、v 各 4 个头（rank 0 这张卡的一半）。' },
        { at: shapeAt(2), title: 'v 没转', text: '旋转位置编码只作用在 q、k 上。' },
      ] },
    { title: '取出 Context',
      text: 'forward 的第一件事是 get_context()：取出跑模型前 prepare_prefill 填好的全局 Context，里面是这一批的打包信息。这里只摆用到的几项：is_prefill 为真；cu_seqlens_q / _k 说每条序列在这一批里从第几行到第几行，这一轮只有 A 一条，查询和键都是 0 到 512；键不比查询多，所以没有块表（model_runner.py:162）。第 61 行再拿出这一层的 k_cache、v_cache。',
      code: ['nanovllm/layers/attention.py', 60, 61],
      view: [3.1, -8.2, 10.1, -2.4],
      state: { fn: RUN(1), cache: 'e', shapes: 1, ctx: 1, ctxHot: ['is_prefill', 'cu_q', 'cu_k'] },
      notes: [
        { at: ctxAt(1), title: 'cu_seqlens', text: '每条序列在这一批里从第几行到第几行：只有 A 一条，0 到 512。键也是 512 个。' },
        { at: top(CV_X, BZ(3, 0)), title: '没有块表', text: '要读的键不比这一轮新算的多，就不建块表（model_runner.py:162）。' },
      ] },
    { title: '先写：512 个槽',
      text: 'k_cache 不是空的（开机预热那一次还没分缓存，会跳过这里），于是先调 store_kvcache。它在 GPU 上一次启动 512 个 Triton 小程序，每行一个：程序号 idx 就是行号，它读 slot_mapping[idx]，把第 idx 行的 k、v 写进 k_cache、v_cache 的那一槽。slot_mapping 由 prepare_prefill 按块表算好：A 的块表 [0, 1, 2]，前 256 行落块 0（槽 0…255），后 256 行落块 1（槽 256…511）。这一轮的注意力其实用不到缓存，写进去是给后面几轮读的。',
      code: ['nanovllm/layers/attention.py', 62, 63],
      view: KC(1),
      state: { fn: RUN(1), cache: 1, now: [[0, 512]], ctx: 1, tbl: 1, wr: [[0, 0], [6, 511]], inkL: ['N = 512 行 → 启动 512 个程序', 'D = 4 × 128 = 512：一行正好一个槽'] },
      notes: [
        { at: colAt(1, 3), title: 'slot_mapping', text: '第 idx 行要去的槽号。这一轮正好是 0…511。' },
        { at: midAt(0, 256), title: '块 0、1 写满', text: '橙色 = 这一步写进的槽：s0…s511 的 K、V。' },
        { at: ilAt, title: '一行 512 个数', text: '4 个 KV 头 × 128，正好是一个槽的大小。' },
      ] },
    { title: '没有块表：用刚算的',
      text: 'context.is_prefill 为真，block_tables 是 None，于是 k、v 不换，直接把刚算的 512 行交给 flash_attn_varlen_func（flash-attn 库里的注意力内核）。causal=True：每个查询只看它自己和它前面的键，s0 只看 1 个，s511 看 512 个。cu_seqlens_q / _k 告诉它每条序列在这 512 行里从哪到哪（这里只有 A 一条）。',
      code: ['nanovllm/layers/attention.py', 64, 70],
      view: P4V,
      state: { fn: RUN(1), cache: 1, ctx: 1, mach: M2('刚算的 k、v · (512, 4, 128)', '(512, 8, 128)', { kvHot: 1 }), inkR: ['block_tables 是 None → 不读缓存', 's0 看 1 个键 … s511 看 512 个'] },
      notes: [
        { at: mkAt, title: '刚算的 k、v', text: '不经缓存：就是 forward 收到的那两个张量。' },
        { at: irAt, title: '因果', text: '第 i 个查询看第 0…i 个键。' },
      ] },
    { title: '两个查询头共用 KV 头',
      text: 'q 有 8 个头，k、v 只有 4 个（Qwen3-0.6B 共 16 个查询头、8 个 KV 头，来自模型的 config.json【外部】；两卡各一半）。两个查询头共用一个 KV 头，叫分组查询注意力，KV 缓存因此只用存一半。配对由 flash-attn 按头数自动完成，本仓库里没有这段代码【外部】：查询头 0、1 用 KV 头 0，2、3 用 1，以此类推。',
      code: ['nanovllm/models/qwen3.py', 79, 81],
      view: P4V,
      state: { fn: RUN(1), cache: 1, ctx: 1, mach: M2('刚算的 k、v · (512, 4, 128)', '(512, 8, 128)'), gqa: 1 },
      notes: [
        { at: top(5.28, 4.0), title: '查询头 0、1', text: '这两个头的查询，都和 KV 头 0 的键、值算注意力。' },
        { at: top(9.24, 5.55), title: 'KV 头 3', text: '缓存里每个槽只存 4 个 KV 头。' },
      ] },
    { title: '第 2 轮：三条共 283 个',
      text: '换例子：第 2 轮，还是 prefill，这一批三条序列共 283 行：A 剩下的 255 个（a0…a254，位置 512…766）；B 的 18 个（b0…b17，位置 512…529；B 开头 512 个和 A 一样，前缀缓存命中，不用再算）；C 的 10 个（位置 0…9）。cu_seqlens_q 是这三段在 283 行里的分界，cu_seqlens_k 是每条要读的键数累加：A 767、B 530、C 10。键比查询多，所以这一批带块表（model_runner.py:162-163），等读缓存时再展开看。',
      code: ['nanovllm/layers/attention.py', 59, 61],
      view: VIEW_BACK,
      state: { fn: RUN(2), cache: 1, shapes: 2, ctx: 2, btLater: 1, shapeHot: 1 },
      notes: [
        { at: ctxAt(2), title: '要读的键', text: '0 → 767（A）→ 1297（+530，B）→ 1307（+10，C）。' },
        { at: ctxAt(1), title: '283 行的分界', text: 'A 占第 0…254 行，B 占 255…272，C 占 273…282。' },
        { at: shapeAt(0), title: 'q：283 行', text: 'A、B、C 三段首尾相接，靠 cu_seqlens_q 分开。' },
      ] },
    { title: '283 个程序，各写一行',
      text: 'store_kvcache 先算 N = 283 行、D = 4 × 128 = 512，再核对形状：k_cache 里相邻两个槽正好隔 512 个数（第 38 行）；kv_cache 是一整块连续张量，块与块首尾相接（model_runner.py:115），所以第 slot 槽从 slot × 512 开始。然后启动 283 个程序。下面这张表把三条序列的行和槽号对齐摆着：程序号 = 行号，slot_mapping 的第几个数就是第几行要去的槽。',
      code: ['nanovllm/layers/attention.py', 33, 40],
      view: P1V,
      state: { fn: RUN(2), cache: 1, ctx: 2, btLater: 1, tbl: 2, inkL: ['N = 283 行 → 启动 283 个程序', 'D = 512：第 slot 槽从 slot × 512 开始'] },
      notes: [
        { at: ilAt, title: 'N = 283', text: 'key 的行数，也是程序的个数。' },
        { at: colAt(2, 4), title: 'B 从 768 起', text: 'B 的第一行不接着 A 的 766，而是跳到 768。下面一步步看。' },
      ] },
    { title: '程序 0 → 槽 512',
      text: '第 0 号程序：idx = 0，从 slot_mapping 读出 slot = 512，不是 -1，于是读 k 的第 0 行（a0 的 K，4 头 × 128 个数），写到 k_cache 第 512 槽，也就是块 2 的第 0 格；v 的第 0 行同样写进 v_cache 的第 512 槽。块 2 是 A 块表 [0, 1, 2] 的第 2 项（项号从 0 数），它的第 0 格对应 A 的位置 512。',
      code: ['nanovllm/layers/attention.py', 21, 30],
      view: KC(2),
      state: { fn: RUN(2), cache: 1, now: [[512, 513]], ctx: 2, btLater: 1, tbl: 2, ring: [[0, 0, 1]], wr: [[0, 512]], kvars: { idx: '0', slot: '512', hot: ['idx', 'slot'] }, inkL: ['slot = 512，不是 -1', '→ 块 2 第 0 格（A 块表 [0, 1, 2] 的第 2 项）'] },
      notes: [
        { at: kvAt('idx'), title: 'idx = 0', text: 'tl.program_id(0)：第几号程序，就处理第几行。' },
        { at: slotAt(512), title: '槽 512', text: '2 × 256 + 0。橙色 = 这一步写的那一格。' },
      ] },
    { title: '照此类推：A 写到 766',
      text: '程序之间互不相干，在 GPU 上同时跑；这里按顺序看。程序 1…254 照此类推：A 的 255 行（程序 0…254）落在槽 512…766。槽 767（块 2 的最后一格）这一轮没人写：它留给 A 的第 768 个 token（A#1），这一轮结束才采出来，下一轮 decode 才写。',
      code: ['nanovllm/layers/attention.py', 24, 30],
      view: KC(2),
      state: { fn: RUN(2), cache: '2a', now: [[512, 767]], ctx: 2, btLater: 1, tbl: 2, ring: [[0, 3, 1]], wr: [[3, 766]], kvars: { idx: '0…254', slot: '512…766', hot: ['idx', 'slot'] } },
      notes: [
        { at: midAt(512, 767), title: 'a0…a254', text: '槽 512…766：块 2 的前 255 格。' },
        { at: slotAt(767), title: '767 还空着', text: 'A 块表的第 2 项（块 2）还有 1 格没用。' },
      ] },
    { title: '程序 255 → 槽 768',
      text: '程序 255 是 B 的第一行（b0），slot_mapping 给的是 768，不是 767：B 的块表是 [0, 1, 3]，它的位置 512 落在第 2 项块 3 的第 0 格，3 × 256 = 768。块 0、1 是和 A 共用的前缀块，b0…b17 一行都不往那里写。B 的 18 行（程序 255…272）落在槽 768…785。',
      code: ['nanovllm/layers/attention.py', 21, 30],
      view: KC(3),
      state: { fn: RUN(2), cache: '2b', now: [[768, 786]], ctx: 2, btLater: 1, tbl: 2, ring: [[4, 6, 1]], wr: [[4, 768]], kvars: { idx: '255…272', slot: '768…785', hot: ['idx', 'slot'] } },
      notes: [
        { at: slotAt(768), title: '块 3 第 0 格', text: '槽 768…785。B 的前 512 个 K/V 已经在块 0、1 里，不重写。' },
        { at: colAt(2, 4), title: 'slot = 768', text: '槽号由块表翻译而来（model_runner.py:154-161）。' },
      ] },
    { title: 'C 的 10 行写进块 4',
      text: 'C 的块表只有 [4]：程序 273…282 把 c0…c9 写进块 4 的前 10 格，槽 1024…1033。283 个程序都写完了：三条序列这一轮的新 K/V 都已经在缓存里。',
      code: ['nanovllm/layers/attention.py', 21, 30],
      view: KC(4),
      state: { fn: RUN(2), cache: 2, now: [[1024, 1034]], ctx: 2, btLater: 1, tbl: 2, ring: [[7, 9, 1]], wr: [[7, 1024]], kvars: { idx: '273…282', slot: '1024…1033', hot: ['idx', 'slot'] } },
      notes: [
        { at: slotAt(1029), title: '块 4', text: '4 × 256 = 1024 起。' },
        { at: midAt(0, 256), title: '块 0、1 没动', text: '它们装的还是第 1 轮写下的 s0…s511。' },
      ] },
    { title: '有块表：整批读缓存',
      text: '再看 Context：is_prefill 为真，block_tables 不是 None，于是第 66 行把 k、v 换成 k_cache、v_cache：注意力不再用刚算的 283 行，而是经块表到缓存里读。A、B 本来就得读缓存：A 要读自己第 1 轮写的 512 个，B 要读 A 留下的 512 个，这些这一轮都没算。没有前缀的 C 为什么也跟着换？开关是整批一个：建块表时比的是整批的总键数和总查询数（model_runner.py:162），这里第 65 行只看 block_tables 是不是 None，一次 flash_attn_varlen_func 只接一份 k、v。源码没说为什么这样设计；C 的新 K/V 第 63 行已经写进缓存，从缓存读到的和刚算的是同一份，结果不变【推断】。整批改成从缓存读，速度上有没有代价，源码没说、也没测。',
      code: ['nanovllm/layers/attention.py', 64, 66],
      view: [3.1, -8.1, 10.1, 6.4],
      state: { fn: RUN(2), cache: 2, ctx: 2, ctxHot: ['is_prefill', 'bt'], mach: M2('k_cache、v_cache（整张缓存）', '(283, 8, 128)', { kvHot: 1 }), inkR: ['block_tables 不是 None', '→ k、v = k_cache、v_cache'] },
      notes: [
        { at: btAt(1, 1), title: '块表三行', text: '每条序列一行：第 i 段 256 个 token 存在哪一块（i 从 0 数）。B 的第 0、1 项就是 A 的块 0、1。' },
        { at: ctxAt(0), title: '整批一个开关', text: 'model_runner.py:162 建块表、这里第 65 行换 k、v，都是对整批，不分哪条序列要读缓存。' },
      ] },
    { title: 'A 的 255 个查询',
      text: 'flash_attn_varlen_func 按 cu_seqlens 把 283 个查询分成三段。A 那段 255 个，按块表第 0 行 [0, 1, 2] 找到块 0、1、2。键比查询多时，因果遮挡对齐到末尾【外部：flash-attn 的约定】：a0 在位置 512，看位置 0…512 共 513 个键；a254 在位置 766，看 0…766 共 767 个。其中 512 个在块 0、1，是第 1 轮写的。',
      code: ['nanovllm/layers/attention.py', 67, 70],
      view: RD(0, 2),
      state: { fn: RUN(2), cache: 2, read: [[0, 767]], ctx: 2, btHot: 0, mach: M2('经块表 A 行 [0, 1, 2] 读缓存', 'A 段：第 0…254 行', { kvHot: 1, qHot: 1 }), inkR: ['a0（位置 512）看 0…512：513 个', 'a254（位置 766）看 0…766：767 个'] },
      notes: [
        { at: midAt(256, 512), title: '读的范围', text: '橙框 = A 的查询这一步读的槽：0…766。块号牌变橙的块 0、1、2 就是它读的块。' },
        { at: irAt, title: '最多 767 个键', text: '= cu_seqlens_k 里 A 那段的长度。' },
      ] },
    { title: 'B 的 18 个查询',
      text: 'B 那段 18 个查询，块表第 1 行 [0, 1, 3]：它的第 0、1 项是物理块 0、1，第 2 项是物理块 3。b17 在位置 529，最多看 530 个键：位置 0…511 在块 0、1，是第 1 轮替 A 写下的，B 一个都没算；位置 512…529 在块 3 的槽 768…785，是刚才写进去的。块 2（A 自己的 a0…a254）不在 B 的块表里，B 不读。',
      code: ['nanovllm/layers/attention.py', 67, 70],
      view: RD(0, 3),
      state: { fn: RUN(2), cache: 2, read: [[0, 512], [768, 786]], ctx: 2, btHot: 1, mach: M2('经块表 B 行 [0, 1, 3] 读缓存', 'B 段：第 255…272 行', { kvHot: 1, qHot: 1 }), inkR: ['b0（位置 512）看 513 个键', 'b17 看 530 个：512 个在块 0、1'] },
      notes: [
        { at: midAt(0, 256), title: 'A 写下的', text: '第 1 轮写进的 s0…s511。B 的提示词前 512 个和它一样。' },
        { at: slotAt(777), title: '块 3 只读 18 格', text: '槽 768…785：B 自己的 18 个，刚才写的。块 3 后面的格子是空的，不读。' },
        { at: blkAt(2), title: '块 2 不读', text: '块号牌没变橙：B 的块表里没有块 2。' },
      ] },
    { title: 'C 的 10 个查询',
      text: 'C 那段 10 个查询，块表第 2 行 [4, -1, -1]：只有一块，-1 是补齐用的空位，用不到【外部：flash-attn 的行为，只按长度去查块表】。c0 只看自己，c9 看 c0…c9 共 10 个，全在槽 1024…1033。三条序列共用同一张缓存，每条只经自己那行块表、只读到自己的长度：B 读块 0、1 是它的块表让它读的（共享前缀），C 的块表里没有它们，就读不到。',
      code: ['nanovllm/layers/attention.py', 67, 70],
      view: RD(3, 4),
      state: { fn: RUN(2), cache: 2, read: [[1024, 1034]], ctx: 2, btHot: 2, mach: M2('经块表 C 行 [4, -1, -1] 读缓存', 'C 段：第 273…282 行', { kvHot: 1, qHot: 1 }), inkR: ['c0 看 1 个键', 'c9 看 c0…c9：10 个'] },
      notes: [
        { at: slotAt(1029), title: '只在块 4', text: '槽 1024…1033。' },
        { at: mkAt, title: '-1 不读', text: 'C 只有 10 个键，用不到块表里那两个 -1（第 1、2 项，从 0 数）。' },
      ] },
    { title: '假设：如果先算、后写',
      text: '假设：如果把第 63 行挪到注意力之后（源码不是这样）。B 的 b0 在位置 512，要读块 3 第 0 格（槽 768）的 K，可这时那里还没写：块 3 这一轮才第一次用，里面是 torch.empty 申请显存时留下的未初始化的值（model_runner.py:115）。A 的 a0 要读槽 512，也一样。注意力会把这些垃圾值当成自己的 K、V 算进去。所以只要从缓存读（带块表的 prefill、所有 decode），新 token 自己的 K/V 必须先写进去。',
      code: ['nanovllm/layers/attention.py', 62, 66],
      view: VIEW_FRONT,
      state: { banner: 'hypo', cache: 'h', read: [[0, 512], [768, 786]], ctx: 2, mach: M2('经块表 B 行 [0, 1, 3] 读缓存', 'B 段：第 255…272 行'), inkR: ['如果先算：b0 要读槽 768 的 K', '→ 那里还没写：未初始化的值'] },
      notes: [
        { at: midAt(768, 786), title: '还没写', text: '虚线框 = 假设里此刻还不存在的 K/V。' },
        { at: top(MX, FNZ), title: '这是假设', text: '虚线框住的整个画面都是假设。真实顺序是先写（第 63 行）再算（第 64-74 行），下一步回到真实。' },
        { at: irAt, title: '读到的是垃圾值', text: '算出来的注意力是错的；源码里没有检查能发现这一点【推断】。' },
      ] },
    { title: '回到真实：decode',
      text: '回到真实的顺序（先写后算）。换例子：第 3 轮是 decode，三条序列各算 1 个新 token：上一轮采出的 A#1、B#1、C#1，位置 767、530、10。is_prefill 为假，没有 cu_seqlens；context_lens 是三条序列现在的长度 [768, 531, 11]（含这一轮的新 token）；块表每轮由 prepare_decode 重建，内容和上一轮一样。每条只有一个槽号：块表最后一块 × 256 + 最后一块里的 token 数 − 1，A 是 2 × 256 + 256 − 1 = 767（model_runner.py:181）。',
      code: ['nanovllm/layers/attention.py', 59, 61],
      view: VIEW_BACK,
      state: { fn: ['run_model()', '第 3 轮 · decode'], cache: 2, shapes: 3, ctx: 3, tbl: 3, shapeHot: 1 },
      notes: [
        { at: ctxAt(1), title: 'context_lens', text: '每条序列连同这个新 token 一共多长：decode 要读这么多个键。' },
        { at: colAt(3, 1), title: '786', text: 'B：3 × 256 + 19 − 1。C：4 × 256 + 11 − 1 = 1034。' },
        { at: ctxAt(0), title: 'decode 分支', text: '这一轮走 decode 那条分支（第 71 行）。' },
      ] },
    { title: '补成批 4：多一行 -1',
      text: 'decode 要没开 enforce_eager、批也不超过 512，才走 CUDA graph（第 197 行）。本例没传 enforce_eager（用默认值 False；仓库自带的 example.py 传了 True，就不录、不走），批是 3，所以走录像。开机时按批大小 1、2、4、8… 各录了一遍前向，这一轮主线程不逐行执行 forward，而是回放录好的那串 GPU 操作。批 3 没录过，用能装下它的最小的批 4（第 202 行），于是 q、k、v 都多出一行。回放前把 slot_mapping 整条先填 -1、context_lens 先清零，再抄进前 3 行：补出来的第 3 行（从 0 数）槽号 -1，长度 0。',
      code: ['nanovllm/engine/model_runner.py', 197, 210],
      view: [-10.4, -8.4, 10.1, 0.0],   // 比上一步略宽：和上一步同一个镜头时，页面会在补出来的那一列长好之前就摆好编号
      state: { fn: REPLAY(3), cache: 2, shapes: '3p', ctx: '3p', tbl: '3p', slotHot: [3], ctxHot: ['lens'], shapeHot: 1 },
      notes: [
        { at: top(colLayout(TBL['3p']).xs[3] + NUMW / 2 + 0.08, SLZ), title: '补的一行：-1', text: 'fill_(-1) 之后只抄了前 3 个（第 206-207 行）。' },
        { at: top(CV_X + 1.9, CZ(1)), title: '长度 0', text: 'zero_() 之后只抄了前 3 个（第 208-209 行）。' },
      ] },
    { title: '程序 0–2 写三个槽',
      text: '4 个程序。前 3 个照常写：A#1 → 槽 767（块 2 的最后一格，块 2 写满了）；B#1 → 786（块 3 第 18 格）；C#1 → 1034（块 4 第 10 格）。decode 也是先写再算：注意力马上要从缓存里读这三个新 K/V。',
      code: ['nanovllm/layers/attention.py', 24, 30],
      view: KC(4),
      state: { fn: REPLAY(3), cache: 3, now: [[767, 768], [786, 787], [1034, 1035]], ctx: '3p', tbl: '3p', ring: [[0, 2, 1]], wr: [[0, 767], [1, 786], [2, 1034]], kvars: { idx: '0、1、2', slot: '767、786、1034', hot: ['idx', 'slot'] } },
      notes: [
        { at: slotAt(767), title: '块 2 满了', text: 'A#1 填上了第 2 轮留空的那一格。' },
        { at: slotAt(786), title: '槽 786', text: 'B#1 接在 b17 后面。' },
        { at: slotAt(1034), title: '槽 1034', text: 'C#1 接在 c9 后面。' },
      ] },
    { title: '程序 3：-1，直接返回',
      text: '第 3 号程序读到 slot = -1，第 23 行直接 return：这一行是补出来的，k、v 里是没用的值，什么都不写。要是没有这一判断，它会按负的偏移写到这一层缓存前面的显存里，弄脏别的数据【推断】。',
      code: ['nanovllm/layers/attention.py', 21, 23],
      view: P1V,
      state: { fn: REPLAY(3), cache: 3, ctx: '3p', tbl: '3p', ring: [[3, 3, 1]], slotHot: [3], kvars: { idx: '3', slot: '-1', hot: ['idx', 'slot'] }, inkL: ['slot = -1 → return', '补的这一行什么都不写'] },
      notes: [
        { at: kvAt('slot'), title: 'slot = -1', text: '第 22 行读出来的。' },
        { at: ilAt, title: '直接返回', text: '第 24-30 行都不执行。' },
      ] },
    { title: '按长度和块表读历史',
      text: 'is_prefill 为假，走 decode 分支：q 加一维成 (4, 1, 8, 128)，每条序列 1 个查询。flash_attn_with_kvcache 直接读 k_cache、v_cache：源码只是把 context_lens 和块表传进去，按长度读多少、按块表去哪读，是 flash-attn 的行为【外部：flash-attn 的行为】。A 读 768 个（块 0、1、2 全部），B 读 531 个（块 0、1 加槽 768…786），C 读 11 个（槽 1024…1034）；补的第 3 行长度 0，什么都不读。只有 1 个查询时 causal 不挡任何键：它本来就该看全部历史【外部：flash-attn 的约定】。',
      code: ['nanovllm/layers/attention.py', 71, 74],
      view: VIEW_FRONT,
      state: { fn: REPLAY(3), cache: 3, read: [[0, 768], [768, 787], [1024, 1035]], ctx: '3p', ctxHot: ['lens', 'bt'], mach: { ...MD, kvHot: 1, qHot: 1 }, inkR: ['A 768 个 · B 531 个 · C 11 个', '补的第 3 行长度 0：不读'] },
      notes: [
        { at: midAt(512, 768), title: 'A 的历史', text: '经块表 [0, 1, 2]：块 2 刚被 A#1 写满。' },
        { at: slotAt(780), title: 'B 的历史', text: '块 0、1（和 A 共用）加块 3 的前 19 格。' },
        { at: mqAt, title: 'q.unsqueeze(1)', text: '第 72 行：每条序列一个查询。' },
      ] },
    { title: '返回 o',
      text: 'flash-attn 给每个查询、每个头算出一个 128 维的结果，o 和 q 同形状：(4, 1, 8, 128)。forward 返回它；回到 Qwen3Attention，展平成每行 1024 个数交给 o_proj（qwen3.py:86-87）。补的第 3 行一路算到底，最后取 logits 前被切掉（model_runner.py:212）。prefill 时也一样，只是 o 是 (283, 8, 128) 这样的形状。',
      code: ['nanovllm/layers/attention.py', 75, 75],
      view: P4V,
      state: { fn: REPLAY(3), cache: 3, ctx: '3p', mach: MD, o: '(4, 1, 8, 128)', inkR: ['展平成 (4, 1024)', '交给 o_proj（两卡相加在那里）'] },
      notes: [
        { at: oAt, title: 'o', text: '每个 token、每个查询头一个 128 维的向量。' },
        { at: irAt, title: '回到上一层', text: 'o_proj 之后两卡的半成品做 all_reduce 相加（另一个零件讲）。' },
      ] },
    { title: '跳时间：块 4 换主人',
      text: '跳到第 4 轮：A 要新块而空闲块用光，调度器抢占了 C，把块 4 还回来再分给 A，A 的块表变成 [0, 1, 2, 4]。块换主人时只重置 BlockManager 里的记账（引用计数、哈希、token 列表），显存里块 4 没人动：槽 1024…1034 还是 C 的旧 K/V（画成褪成灰粉的实心条，印着"旧数据"）。这一轮 decode 批 2：A#2、B#2，槽号 1024、787。',
      code: ['nanovllm/engine/block_manager.py', 20, 23],
      view: KC(4),
      state: { banner: 'jump', cache: '4a', shapes: 4, ctx: 4, tbl: 4 },
      notes: [
        { at: midAt(1024, 1035), title: '旧数据', text: '灰粉 + "旧数据" = C 留下的 K/V：已经不属于任何序列，但显存里还在。' },
        { at: colAt(4, 0), title: 'A#2 → 槽 1024', text: '块表 [0, 1, 2, 4] 的第 3 项（从 0 数）是块 4，第 0 格。' },
      ] },
    { title: '先写：A#2 盖掉 c0',
      text: '先写：程序 0 把 A#2 写进槽 1024，也就是块 4 的第 0 格，正好盖掉 C 留下的 c0；程序 1 把 B#2 写进槽 787。槽 1025…1034 没人写，还是 C 的旧数据。',
      code: ['nanovllm/layers/attention.py', 62, 63],
      view: KC(4),
      state: { fn: REPLAY(4), cache: 4, now: [[1024, 1025], [787, 788]], ctx: 4, tbl: 4, ring: [[0, 1, 1]], wr: [[0, 1024], [1, 787]], kvars: { idx: '0、1', slot: '1024、787', hot: ['idx', 'slot'] }, inkL: ['A#2 → 槽 1024：盖掉 c0 的旧 K/V', 'B#2 → 槽 787'] },
      notes: [
        { at: slotAt(1024), title: '槽 1024', text: 'A#2 写进块 4 的第 0 格。' },
        { at: midAt(1025, 1035), title: '旧数据还在', text: 'c1…c9、C#1 的 K/V 没被清掉。' },
        { at: slotAt(787), title: 'B#2', text: '接在 B#1 后面，槽 787。' },
      ] },
    { title: '再读：A 只读到 1024',
      text: '再读：A 的长度是 769，经块表 [0, 1, 2, 4] 读位置 0…767（块 0、1、2）和位置 768，也就是块 4 第 0 格、槽 1024。槽 1025…1034 还是 C 的旧数据，但 A 的长度只到这里，读不到：源码只是把长度 769 传进去，按 context_lens 读多少是 flash-attn 的行为【外部：flash-attn 的行为】。所以块换主人不用清零。',
      code: ['nanovllm/layers/attention.py', 71, 74],
      view: RD(0, 4),
      state: { fn: REPLAY(4), cache: 4, read: [[0, 768], [1024, 1025]], ctx: 4, ctxHot: ['lens'], btHot: 0, mach: { ...MD2, kvHot: 1, qHot: 1 }, inkR: ['A 长度 769：读槽 0…767 和 1024', '1025…1034 是旧数据，不读'] },
      notes: [
        { at: slotAt(1024), title: '只读到这里', text: 'A 的第 768 个位置在块 4 第 0 格。' },
        { at: midAt(1025, 1035), title: '旧数据读不到', text: '它们在 A 的长度之外。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.3,
    title: '先写 K/V 进槽，再算注意力',
    intro: '这是 28 层（Qwen3-0.6B 的层数【外部】）里任意一层的注意力，rank 0 这张卡（rank 1 同时做一样的事，只是另外 4 个 KV 头）。它每次先把这一轮新 token 的 K、V 按槽号写进这一层的缓存，再算注意力。数据是全局示例：5 块、每块 256 个槽【假设】；A（767 个）、B（530 个）开头共用 512 个 token 的系统提示 s0…s511，C 只有 10 个。引擎调一次 step() 叫一轮：依次看第 1 轮（A 的前 512 个，不读缓存）、第 2 轮（三条序列 283 个，经块表读缓存）、第 3 轮（decode），最后跳到第 4 轮看块换主人。本场景的约定：缓存每块一行，上面宽条是 K、下面窄条是 V；淡粉的格段 = 已经写进去的 K/V，褪成灰粉、印着"旧数据"的格段 = 块换了主人后显存里留下的旧 K/V（真实存在，所以不画虚线）；套在缓存外面的橙框 = 这一步注意力读的范围，读到的块号牌也变橙。',
    steps, set,
  };
}
