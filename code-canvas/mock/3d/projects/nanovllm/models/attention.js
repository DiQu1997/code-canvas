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
//   槽架上亮起的格子                      这一步写进的槽，位置照故事第 7.7 节的 slot_mapping：
//                                     prefill 画第 1 步（槽 0…511）；带块表的 prefill 是第 2 步（512…766、768…785、
//                                     1024…1033）；decode 是第 3 步（767、786、1034）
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
// 状态 { rank: 0|1, mode: null|'prefill'|'prefill-cache'|'decode' }，默认 { rank, mode: null }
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
];

const PAPER = '#fffaf0', GREY = '#ced4da', METAL = '#868e96';
// 每种走法：三堆料（进料斗里的 k/v，台上的 q）各多高；读哪条路；这一步写进的槽 [起, 止)
const MODES = {
  null: { piles: [0, 0, 0], fresh: 0, cache: 0, write: 0, runs: [] },
  prefill: { piles: [0, 0.4, 0], fresh: 1, cache: 0, write: 1, runs: [[0, 512]] },
  'prefill-cache': { piles: [0.4, 0.17, 0.12], fresh: 0, cache: 1, write: 1, runs: [[512, 767], [768, 786], [1024, 1034]] },
  decode: { piles: [0.045, 0.045, 0.045], fresh: 0, cache: 1, write: 1, runs: [[767, 768], [786, 787], [1034, 1035]] },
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
      const M = MODES[state.mode] || MODES.null;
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
