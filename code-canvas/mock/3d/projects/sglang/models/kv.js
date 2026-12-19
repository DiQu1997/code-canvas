// kv：KV 池的"账房"那一半——两个空闲队列。真正存 K/V 的大数组（kvbuf）和 req_to_token 表（r2t）画在板外 GPU 上，不在这里。
// 比喻：后面一条 U 形传送带 = 空闲槽号队列 free_pages，号码牌按队列顺序排在带上（前排从左往右是队首 0–15 号位，
// 绕过右端的弯到后排、从右往左是 16–31 号位）；左前角是出口（头部，分配从这里切走），左后角是入口（还回来的接在队尾）；
// 前左一只托盘 = 这一步刚从出口拿走的槽号；前右一个 4 格小架 = 空闲行号 free_slots，右端是尾部（拿和还都在尾部）。
//
// 部件 → 源码（python/sglang/srt/mem_cache/）
//   传送带上的号码牌（顺序 = 张量里的顺序）      TokenToKVPoolAllocator.free_pages：clear() 建成 arange(1, size+1)，槽 0 不进队   allocator/token.py:42-46
//   左前角"出"箭头 + 托盘里的蓝底牌             alloc(n)：select_index = free_pages[:n]，free_pages = free_pages[n:]            allocator/token.py:54-63
//   左后角"进"箭头                               free(idx)：need_sort=False 时 free_pages = cat(free_pages, idx)，接到尾部        allocator/token.py:65-75
//   前右小架里的行号块                           ReqToTokenPool.free_slots = list(range(1, size+1))，行 0 占位                   memory_pool.py:526-536
//     架子右端 = 尾部                            alloc_rows：free_slots[-n:] 从尾部拿；free_rows：extend 还到尾部                memory_pool.py:572-595
//
// 状态 { on, free: [槽号…], freeRows: [行号…], hot: [槽号…] }
//   默认 { on: true, free: [1..32], freeRows: [1,2,3,4], hot: [] }
//   free      空闲槽号，按队列顺序（头部先被拿走）；乱序也照样摆，例如 [32, 11, 12, …]
//   freeRows  空闲行号，按列表顺序从架子左端摆起，最右那块是尾部
//   hot       这一步刚从头部拿走的槽号：从出口滑进托盘，托盘底亮成 Scheduler 线程的蓝色（最多 10 张）
//   on:false  还没建：整体半透明 + 虚线轮廓，名字照常可见
// 不在 free、也不在 hot 里的槽号 = 已经分给请求或挂在前缀树上，在这里不画（它们的 K/V 在板外 kvbuf 里）。
const R = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
export const demo = [
  { free: R(1, 32), freeRows: [1, 2, 3, 4], hot: [] },
  { free: R(11, 32), freeRows: [1, 2, 3], hot: R(1, 10) },
  { free: R(18, 32), freeRows: [1, 2, 3, 4], hot: [] },
  { free: R(22, 32), freeRows: [1, 2], hot: [18, 19, 20, 21] },
  { free: [32], freeRows: [1, 2], hot: [] },
  { free: [12, 13, 14, 15, 16, 17], freeRows: [1, 2], hot: [32, 11] },
  { free: [14, 15, 16, 17], freeRows: [1, 2, 3, 4], hot: [] },
  { on: false, free: [], freeRows: [] },
];

const NS = 32, NR = 4, MAXHOT = 10;
const PAPER = '#fffaf0';
const DEF = { on: true, free: R(1, NS), freeRows: [1, 2, 3, 4], hot: [] };

export default function kv(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const SCHED = threads.sched;
  const BELT = K.shade(color, 0.55), TRAY = K.shade(color, 0.7), LIGHT = K.shade(color, 1.7);
  const BASE = 0.12;
  group.add(K.box(w, BASE, d, color, 0.14));

  // ── 传送带（后部）：两排 16 个位，右端绕弯。u = 队列里的下标（0 = 队首）
  const P = 0.35, X0 = -w / 2 + 0.85, ZF = -0.5, ZB = -1.08, BH = 0.05, CH = 0.13;
  const CW = 0.31, CD = 0.46;
  const beltX0 = -w / 2 + 0.06, beltX1 = X0 + 15 * P + CW / 2 + 0.12;
  group.add(K.at(K.box(beltX1 - beltX0, BH, ZF - ZB + CD + 0.16, BELT, 0.12), (beltX0 + beltX1) / 2, BASE, (ZF + ZB) / 2));
  // 两排之间的一道隔条，右端留出弯道
  group.add(K.at(K.box(15 * P, 0.04, 0.05, TRAY, 0.02), X0 + 7.5 * P - P * 0.5, BASE + BH, (ZF + ZB) / 2));
  const qpos = (u) => {
    if (u <= 15) return [X0 + u * P, ZF];
    if (u >= 16) return [X0 + (31 - u) * P, ZB];
    return [X0 + 15 * P, ZF + (ZB - ZF) * (u - 15)];
  };
  const QY = BASE + BH;
  // 左端两只箭头：前 = 出口（头部，朝 −x 指出去），后 = 入口（尾部，朝 +x 指进来）
  const arrowGeo = (dir, L = 0.5, H = 0.24) => {
    const s = new T.Shape();
    s.moveTo(-L / 2 * dir, 0); s.lineTo(L / 2 * dir, -H); s.lineTo(L / 2 * dir, H); s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return g;
  };
  const EX = X0 - P - 0.02;
  group.add(K.at(K.solid(arrowGeo(1), PAPER), EX - 0.05, QY, ZF));   // 尖朝 −x
  group.add(K.at(K.solid(arrowGeo(-1), PAPER), EX - 0.05, QY, ZB));  // 尖朝 +x
  group.add(K.at(K.silk('出', 0.36, 0.36, { ink: K.INK }), EX + 0.02, QY + 0.072, ZF));
  group.add(K.at(K.silk('进', 0.36, 0.36, { ink: K.INK }), EX - 0.14, QY + 0.072, ZB));

  // 号码牌：每个槽号一张
  const chips = [];
  for (let n = 1; n <= NS; n++) {
    const g = new T.Group();
    g.add(K.box(CW, CH, CD, PAPER, 0.05));
    g.add(K.at(K.silk(String(n), CW - 0.02, CD - 0.06, { ink: K.INK }), 0, CH + 0.012, 0));
    group.add(g);
    chips.push({ g, x: 0, y: QY, z: 0, s: 0, u: null });
  }

  // ── 前左：托盘，放这一步刚拿走的槽号（5 列 × 2 排）
  const TX0 = -w / 2 + 0.08, TX1 = TX0 + 2.15, TZ0 = 0.02, TZ1 = d / 2 - 0.06;
  group.add(K.at(K.box(TX1 - TX0, 0.05, TZ1 - TZ0, TRAY, 0.08), (TX0 + TX1) / 2, BASE, (TZ0 + TZ1) / 2));
  group.add(K.at(K.silk('刚拿走', 1.3, 0.34, { ink: PAPER }), (TX0 + TX1) / 2, BASE + 0.062, TZ0 + 0.2));
  const TP = 0.42, TZP = 0.56;
  const tpos = (k) => [TX0 + 0.25 + (k % 5) * TP, TZ0 + 0.66 + Math.floor(k / 5) * TZP];
  const TY = BASE + 0.05 + 0.05;
  const pads = [];
  for (let k = 0; k < MAXHOT; k++) {
    const [x, z] = tpos(k);
    const p = K.at(K.box(CW + 0.1, 0.05, CD + 0.08, SCHED, 0.06), x, BASE + 0.05, z);
    group.add(p); pads.push(p);
  }

  // ── 前右：空闲行号的小架，4 个位，右端是尾部
  const RX1 = w / 2 - 0.08, RX0 = RX1 - 2.05, RZ0 = 0.02, RZ1 = d / 2 - 0.06;
  group.add(K.at(K.box(RX1 - RX0, 0.05, RZ1 - RZ0, TRAY, 0.08), (RX0 + RX1) / 2, BASE, (RZ0 + RZ1) / 2));
  group.add(K.at(K.silk('空闲行', 1.0, 0.34, { ink: PAPER }), RX0 + 0.9, BASE + 0.062, RZ1 - 0.24));
  const RP = 0.44, RW = 0.38, RD = 0.74, RH = 0.26;
  const rpos = (j) => [RX0 + 0.25 + j * RP, RZ0 + 0.52];
  // 右端一只小箭头：这一头是列表的尾部
  group.add(K.at(K.solid(arrowGeo(-1, 0.22, 0.16), PAPER), RX1 - 0.15, BASE + 0.05, rpos(0)[1]));
  for (let j = 0; j < NR; j++) {
    const [x, z] = rpos(j);
    group.add(K.at(K.box(RW + 0.06, 0.025, RD + 0.06, K.shade(color, 0.5), 0.05), x, BASE + 0.05, z));
  }
  const RY = BASE + 0.075;
  const rows = [];
  for (let r = 1; r <= NR; r++) {
    const g = new T.Group();
    g.add(K.box(RW, RH, RD, LIGHT, 0.06));
    g.add(K.at(K.silk('行', RW - 0.06, 0.26, { ink: K.INK }), 0, RH + 0.012, -0.2));
    g.add(K.at(K.silk(String(r), RW - 0.06, 0.4, { ink: K.INK }), 0, RH + 0.012, 0.12));
    group.add(g);
    rows.push({ g, x: 0, z: 0, s: 0 });
  }

  // ── 名字：前排中间
  const NX0 = TX1 + 0.1, NX1 = RX0 - 0.1;
  if (label) group.add(K.at(K.silk(label, NX1 - NX0, 0.9, { sub, ink: K.inkOn(color) }), (NX0 + NX1) / 2, BASE + 0.012, (TZ0 + TZ1) / 2 + 0.05));

  // ── 还没建（on:false）：一圈虚线轮廓，合成一个 mesh
  const dash = (() => {
    const pos = [], idx = [], t = 0.07, DL = 0.4, GAP = 0.22, hw = w / 2 - 0.05, hd = d / 2 - 0.05;
    const rect = (cx, cz, sx, sz) => {
      const b = pos.length / 3;
      pos.push(cx - sx / 2, 0, cz - sz / 2, cx + sx / 2, 0, cz - sz / 2, cx + sx / 2, 0, cz + sz / 2, cx - sx / 2, 0, cz + sz / 2);
      idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    };
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), st = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * st, l = st - GAP;
        if (horiz) rect(c, off, l, t); else rect(off, c, t, l);
      }
    };
    side(2 * hw, true, -hd); side(2 * hw, true, hd); side(2 * hd, false, -hw); side(2 * hd, false, hw);
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const m = K.solid(g, K.INK, { edges: false });
    m.castShadow = false;
    return K.at(m, 0, BASE + 0.015, 0);
  })();
  group.add(dash);
  // 半透明化时要动的材质：除丝印和虚线外的全部
  const mats = [];
  group.traverse((o) => {
    if (o === dash || !o.material || o.material.map) return;
    mats.push(o.material);
  });

  const place = (c) => {
    c.g.visible = c.s > 0.02;
    c.g.scale.setScalar(Math.max(c.s, 0.02));
    c.g.position.set(c.x, c.y, c.z);
  };
  const lerp = (a, b, k) => a + (b - a) * k;

  let seq = 0;
  function set(state, animate) {
    const st = state || {};
    const on = st.on !== false;
    const free = (Array.isArray(st.free) ? st.free : DEF.free).filter((n) => n >= 1 && n <= NS);
    const hot = (Array.isArray(st.hot) ? st.hot : []).filter((n) => n >= 1 && n <= NS && !free.includes(n)).slice(0, MAXHOT);
    const freeRows = (Array.isArray(st.freeRows) ? st.freeRows : DEF.freeRows).filter((r) => r >= 1 && r <= NR);
    const gen = ++seq;

    // 立刻切换的：占位外观、托盘底色
    for (const m of mats) { m.transparent = !on; m.opacity = on ? 1 : 0.4; m.needsUpdate = true; }
    dash.visible = !on;
    pads.forEach((p, k) => { p.visible = k < hot.length; });

    // 号码牌的目标
    const plan = chips.map((c, i) => {
      const n = i + 1, j = free.indexOf(n), h = hot.indexOf(n);
      const from = { x: c.x, y: c.y, z: c.z, s: c.s, u: c.u };
      let to;
      if (j >= 0) { const [x, z] = qpos(j); to = { kind: 'q', u: j, x, y: QY, z, s: 1 }; }
      else if (h >= 0) { const [x, z] = tpos(h); to = { kind: 't', x, y: TY, z, s: 1 }; }
      else to = { kind: 'off', x: c.x, y: c.y, z: c.z, s: 0 };
      // 原来不在场的：进队的从入口滑进来，进托盘的直接出现在托盘里
      if (from.s < 0.02) {
        if (to.kind === 'q') { const [x, z] = qpos(NS); Object.assign(from, { x, z, y: QY, u: NS }); }
        else Object.assign(from, { x: to.x, y: to.y, z: to.z, u: null });
      }
      return { c, from, to };
    });
    const rplan = rows.map((r, i) => {
      const j = freeRows.indexOf(i + 1);
      const from = { x: r.x, z: r.z, s: r.s };
      const to = j >= 0 ? { x: rpos(j)[0], z: rpos(j)[1], s: 1 } : { x: r.x, z: r.z, s: 0 };
      if (from.s < 0.02) { from.x = to.x; from.z = to.z; }
      return { r, from, to };
    });

    const step = (k) => {
      if (gen !== seq) return;
      for (const { c, from: a, to: b } of plan) {
        if (b.kind === 'q' && a.u != null) {
          // 沿传送带走：按队列下标插值，转弯处跟着弯道
          c.u = lerp(a.u, b.u, k);
          const [x, z] = qpos(c.u); c.x = x; c.z = z; c.y = QY;
        } else if (b.kind === 't' && a.u != null) {
          // 先沿带子走到出口，再落进托盘
          if (k < 0.5) { c.u = lerp(a.u, -1, k * 2); const [x, z] = qpos(c.u); c.x = x; c.z = z; c.y = QY; }
          else { const [ex, ez] = qpos(-1), q = (k - 0.5) * 2; c.u = null; c.x = lerp(ex, b.x, q); c.z = lerp(ez, b.z, q); c.y = lerp(QY, b.y, q); }
        } else {
          c.u = b.kind === 'q' && k >= 1 ? b.u : null;
          c.x = lerp(a.x, b.x, k); c.y = lerp(a.y, b.y, k); c.z = lerp(a.z, b.z, k);
        }
        c.s = lerp(a.s, b.s, k);
        if (k >= 1) c.u = b.kind === 'q' ? b.u : null;
        place(c);
      }
      for (const { r, from: a, to: b } of rplan) {
        r.x = lerp(a.x, b.x, k); r.z = lerp(a.z, b.z, k); r.s = lerp(a.s, b.s, k);
        r.g.visible = r.s > 0.02; r.g.scale.setScalar(Math.max(r.s, 0.02)); r.g.position.set(r.x, RY, r.z);
      }
    };
    if (animate) K.tween(520, step); else step(1);
  }
  set({}, false);

  const [hx, hz] = qpos(0), [mx, mz] = qpos(24), [lx, lz] = rpos(NR - 1);
  const legend = [
    { at: [hx, QY + CH, hz],
      title: '从头部拿槽',
      text: '要 n 个槽就从队首切走 n 个，剩下的还是原来的先后。',
      ref: ['python/sglang/srt/mem_cache/allocator/token.py', 61, 63] },
    { at: [EX - 0.05, QY + 0.06, ZB],
      title: '还到队尾',
      text: '还回的槽号接在队尾，所以用过一阵后队列是乱序的，如 32, 11, 12…',
      ref: ['python/sglang/srt/mem_cache/allocator/token.py', 65, 75] },
    { at: [mx, QY + CH, mz],
      title: '开机全是空闲',
      text: '开机时队列是 1…32【假设】；槽 0 留给补齐的 token 位写，不进队列。',
      ref: ['python/sglang/srt/mem_cache/allocator/token.py', 42, 46] },
    { at: [lx, RY + RH, lz],
      title: '空闲行',
      text: '一条请求占表里一行；行号从尾部拿、还到尾部。【假设】可用行 1–4。',
      ref: ['python/sglang/srt/mem_cache/memory_pool.py', 582, 595] },
  ];

  return { group, top: BASE, stand: [w / 2 - 0.42, (ZF + ZB) / 2], set, legend };
}

// ───────────────────────── 进入内部：两级寻址，以及行和槽怎么拿、怎么还 ─────────────────────────
//
// 画面从后到前：
//   ① 最后排：空闲槽队列 free_pages（号码牌；左上角是头部，一排 16 张，放不下就在右端折回、第二排从右往左，和外层的 U 形传送带同一个读法）
//   ② 队列下面一条线：托盘 out_cache_loc（这次刚拿到的槽，和队列头部对齐）；或者空闲行 free_slots + req_pool_indices（两者不同时出现）；
//      右边是函数牌 + Scheduler 主线程的小人（GPU 上的步骤小人不在场）
//   ③ 中间：req_to_token 表，行 0（占位）+ 行 1–4，列 = 序列里的位置 0–16；格子里印槽号；行首小牌 = 这一行归谁（印字母）
//   ④ 前排：KV 池第 l 层的 k_buffer，33 个槽（槽 0 占位 + 1–32），底色和字母 = 槽里存的是谁的 K/V；后面叠着的薄板 = 另外 27 层；
//      右边一栏放说明牌（虚线框的说明、算式）
//
// 部件 → 源码（路径从仓库根写起；下面 mc/ = python/sglang/srt/mem_cache/）
//   free_pages 号码牌        TokenToKVPoolAllocator.free_pages：开机 arange(1, 33)，槽 0 不进队      mc/allocator/token.py:43-46
//   从头部切 / 接到尾部       alloc：free_pages[:n]；free（need_sort=False）：cat 到尾部               mc/allocator/token.py:58-63, 69-73
//   free_slots 行号块         ReqToTokenPool.free_slots = [1..4]；alloc_rows 从尾部切，free_rows 接尾部 mc/memory_pool.py:536, 580-583, 595
//   req_to_token 格子         (5, row_width) 的 int32 表，行 0 占位                                    mc/memory_pool.py:528-536
//   写表                      prefill：前缀段抄树上的槽号 + 新段写 out_cache_loc；decode：写 seq_lens 那一格  mc/allocation.py:136-145, 822-826
//   k_buffer 一层             形状 (size + page_size, 8, 128) = 33 个槽                                 mc/memory_pool.py:2973-2977
//   两级寻址                  page_table = req_to_token[行, :长度]；FA3 拿 k_cache + page_table 去取     python/sglang/srt/layers/attention/flashattention_backend.py:1646-1648, 2463-2467
//   轮 17 的逐出              check_decode_mem → 分配器 evict_to_free_tokens：空闲 1 < 2 → 树逐出       python/sglang/srt/managers/scheduler.py:6007；managers/schedule_batch.py:1591-1611；mc/allocator/base.py:316-320
//                             差多少逐多少（shortfall = 2 − 1）                                         mc/base_prefix_cache.py:678-702
//
// 颜色按 model-spec 第十一节。本场景另有约定：行首小牌和 KV 池里的槽印着请求的字母、涂着它的身份色（A 玫红、B 紫、C 棕）：
// 这一行归谁、这个槽里存的是谁的 K/V；半透明的格子 = 没写过 / 没人再读的旧值。
// 轮号用 story 第 10.1 节的数字写法（A1→1 … A9→9，B1→11 … B9→19）。
// 数据：story.md 7.4、7.5；槽号、行号逐个对过 .review/check/r3_out_same32.txt（r3_tree_timeline.py same 32 重跑一致）。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const COL = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
  const TINT = { A: K.shade(COL.A, 1.62), B: K.shade(COL.B, 1.6), C: K.shade(COL.C, 1.62) };
  const GREY = '#ced4da', LGREY = '#e9ecef', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';
  const FNC = K.shade(color, 1.65);

  // ── 尺寸
  const SW = 24.4, SD = 17, FT = 0.12;
  const QZ1 = -7.55, QZ2 = -6.6, QX0 = -7.5, QP = 0.98, CHW = 0.86, CHD = 0.8;   // 队列：一排 16 张，第二排从右往左
  const TZ = -5.22, SX0 = -7.4, SP = 0.92;                                  // 托盘 / 空闲行那条线
  const HZ = -4.15, CX0 = -6.9, CP = 0.95, CW = 0.87, CD = 0.85;            // 表头；表格
  const RZ = (r) => -3.2 + r * 0.95;
  const KZ0 = 3.4, KRP = 1.1, KX0 = -6.4, KP = 1.15, KW = 1.05, KD = 0.9, KH = FT + 0.3;   // KV 池：三排，每排 11 个槽
  const QX = (i) => QX0 + (i < 16 ? i : 31 - i) * QP, QZ = (i) => (i < 16 ? QZ1 : QZ2);
  const SX = (j) => SX0 + j * SP, CX = (p) => CX0 + p * CP;
  const KX = (s) => KX0 + (s % 11) * KP, KZ = (s) => KZ0 + Math.floor(s / 11) * KRP;
  const RLX = -9.0, OWX = -7.75, ROWX = -11.05;                             // 行号牌、归属小牌、row 指示器
  const CARDX = 9.55, CARDW = 5.0;                                          // KV 池右边那一栏说明牌
  const FNX = 6.5, MANX = 9.85;                                             // 函数牌、小人

  // ── 数据（story.md 7.4 / 7.5；r3_out_same32.txt）
  const RG = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const ROW_A = RG(1, 17);
  const ROW_B = [...RG(1, 8), 18, 19, 22, 24, 26, 28, 30, 32, 12];
  const ROW_C = [...RG(1, 8), 20, 21, 23, 25, 27, 29, 31, 11, 13];

  // ── 小工具（照 radix.js 的 deep 抄来）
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
  function solidRect(w, d, col, t = 0.05) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w, t, 0, -d / 2], [w, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.03, bd, col, 0.01, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => { if (t !== '') g.add(K.at(K.silk(t, w - 0.1, (d - 0.04) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.04) / n)); });
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  const LINE = 0.64;                                     // 说明牌每行的深度：再小字就读不清
  const card = (lines, w, col = INK) => plate(lines, w, LINE * [].concat(lines).length + 0.12, col, { h: 0.08 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, ink: DGREY });
  const TD = 0.68;
  function tag(text, w = tw(text), d = TD) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  // 名牌 + 一根短杆：杆立在原点，牌子在杆的左边（side −1）/ 右边（+1）/ 正中（0）；杆沿 z 伸出 len（正 = 往前）
  function postTag(text, side, len) {
    const g = new THREE.Group(), w = tw(text), t = tag(text, w);
    const tz = -Math.sign(len) * (TD / 2 + 0.07 + Math.abs(len));
    g.add(K.at(t, side * (w / 2 + 0.07), 0, tz));
    const post = K.box(0.1, 0.05, Math.abs(len) + 0.05, GREY, 0.02, { edges: false });
    g.add(K.at(post, 0, 0.02, tz + Math.sign(len) * (TD / 2 + 0.07 + Math.abs(len) / 2)));
    g.userData.tint = t.userData.tint;
    g.userData.post = post;
    return noShadow(g);
  }
  // 一根立体的线：一串点（场景坐标），原点在第一个点；末端一颗小球（head = 'cone' 时是箭头）
  function wire(pts, col, r = 0.045, head = 'ball') {
    const g = new THREE.Group(), o = new THREE.Vector3(...pts[0]), Y = new THREE.Vector3(0, 1, 0);
    for (let i = 1; i < pts.length; i++) {
      const a = new THREE.Vector3(...pts[i - 1]).sub(o), b = new THREE.Vector3(...pts[i]).sub(o), len = a.distanceTo(b);
      if (len < 0.01) continue;
      const m = K.solid(new THREE.CylinderGeometry(r, r, len, 8), col, { edges: false });
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(Y, b.clone().sub(a).normalize());
      g.add(m);
    }
    const end = new THREE.Vector3(...pts[pts.length - 1]).sub(o);
    if (head === 'cone') {
      const prev = new THREE.Vector3(...pts[pts.length - 2]).sub(o), dir = end.clone().sub(prev).normalize();
      const cone = K.solid(new THREE.ConeGeometry(r * 3.2, r * 7, 14), col, { edges: false });
      cone.position.copy(end);
      cone.quaternion.setFromUnitVectors(Y, dir);
      g.add(cone);
    } else g.add(K.at(K.solid(new THREE.SphereGeometry(r * 2.4, 12, 8), col, { edges: false }), ...end.toArray()));
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // KV 池里的一个槽：槽号在左、请求字母在右（有主的时候）
  function slotPlate(sl, who, hot) {
    const g = new THREE.Group();
    if (!who && !hot) return plate(String(sl), KW, KD, LGREY, { h: 0.05, opacity: 0.5, ink: DGREY });
    const col = hot ? HOT : TINT[who];
    g.add(K.box(KW, 0.08, KD, col, 0.05));
    if (!who) { g.add(K.at(K.silk(String(sl), KW - 0.1, KD - 0.04, { ink: K.inkOn(col) }), 0, 0.092, 0)); return noShadow(g); }
    g.add(K.at(K.silk(String(sl), 0.62, KD - 0.04, { ink: K.inkOn(col) }), -0.18, 0.092, 0));
    g.add(K.at(K.silk(who, 0.34, KD - 0.1, { ink: hot ? '#ffffff' : K.shade(COL[who], 0.8) }), 0.33, 0.092, 0));
    return noShadow(g);
  }

  // ── 常驻：地板、KV 池的层叠底座
  group.add(K.box(SW, FT, SD, K.shade(color, 1.85), 0.2));
  const kx0 = KX(0) - KW / 2 - 0.25, kx1 = KX(10) + KW / 2 + 0.25, kz0 = KZ(0) - KD / 2 - 0.25, kz1 = KZ(32) + KD / 2 + 0.25;
  for (let i = 3; i >= 0; i--) {   // i = 0 是第 l 层（最前、最高），后面三块代表另外 27 层
    const h = 0.3 - i * 0.06, slab = K.box(kx1 - kx0, h, kz1 - kz0, i ? K.shade(color, 1.5 - i * 0.08) : K.shade(color, 1.3), 0.1);
    slab.castShadow = false;
    group.add(K.at(slab, (kx0 + kx1) / 2 + i * 0.25, FT, (kz0 + kz1) / 2 + i * 0.25));
  }

  // ── 状态 → 画面（字段都可省）
  //   fn [函数, 小字]；gpu: true = 这一步在 GPU 上，小人不在场
  //   q [槽号…] 空闲队列；qHot [槽号…] 这一步刚接到尾部的
  //   tray [槽号…] out_cache_loc；trayMode 'hot' | 'gold'
  //   shelf [行号…] free_slots；shelfHot [行号…]；rpi [文字, 动了] req_pool_indices
  //   own { 行: 'A'|'B'|'C' }；rowHot [行]
  //   t { 行: [槽号…] } 表里有效的格子；stale { 行: [槽号…] } 旧值（画在有效格子之后的列上）
  //   hot / trail [[行, 位置]…]
  //   kv { 槽: 'A'|'B'|'C' } 槽里存的是谁的 K/V；kvHot [槽…]
  //   br [[槽起, 槽止]…] 槽外面的虚线框；brText [行…] 右栏上方的说明
  //   row / pos / slot [值, 动了] 两级寻址的三个指示器
  //   wires [[行, 位置, 槽, 颜色, 高度]]
  //   vd { t: [行…], x, z, w } 结果牌（墨色）；note { t, x, z, w } 抄过来的关键数（金边纸牌）
  function build(s, W) {
    // 队列
    const q = s.q || [], qHot = new Set(s.qHot || []);
    if (s.q) {
      W('qname', () => tag('free_pages（槽）'), [-10.4, FT, QZ1], GREY);
      q.forEach((n, i) => W(`chip|${n}`, () => plate(String(n), CHW, CHD, PAPER, { h: 0.12 }), [QX(i), FT, QZ(i)], qHot.has(n) ? HOT : PAPER));
      if (q.length) {
        W('qhead', () => plate('头', 0.56, 0.72, PAPER, { h: 0.05, dash: INK }), [QX0 - 0.74, FT, QZ1]);
        if (q.length > 16) {
          const xr = QX(15) + CHW / 2 + 0.08;
          W('qturn', () => wire([[xr, FT + 0.14, QZ1], [xr + 0.62, FT + 0.14, QZ1], [xr + 0.62, FT + 0.14, QZ2], [xr + 0.14, FT + 0.14, QZ2]], DGREY, 0.08, 'cone'), [xr, FT + 0.14, QZ1]);
        }
        const L = q.length - 1, dx = L < 16 ? 1 : -1;
        W(`qtail|${dx}`, () => plate('尾', 0.56, 0.72, PAPER, { h: 0.05, dash: INK }), [QX(L) + dx * 0.74, FT, QZ(L)]);
      }
    }
    // 托盘：out_cache_loc
    const tray = s.tray || [];
    if (tray.length) {
      W('tname', () => tag('out_cache_loc'), [-10.55, FT, TZ], GREY);
      const x0 = QX(0) - CHW / 2 - 0.12, x1 = QX(tray.length - 1) + CHW / 2 + 0.12;
      W(`tbase|${tray.length}`, () => noShadow(K.box(x1 - x0, 0.05, CHD + 0.24, K.shade(color, 1.35), 0.06)), [(x0 + x1) / 2, FT, TZ]);
      tray.forEach((n, i) => W(`chip|${n}`, () => plate(String(n), CHW, CHD, PAPER, { h: 0.12 }), [QX(i), FT + 0.05, TZ], s.trayMode === 'gold' ? GOLD : HOT));
    }
    // 空闲行
    if (s.shelf) {
      const sh = s.shelf, sHot = new Set(s.shelfHot || []);
      W('sname', () => tag('free_slots（行）'), [-10.4, FT, TZ], GREY);
      W('sbase', () => noShadow(K.box(4 * SP + 0.2, 0.05, CHD + 0.24, K.shade(color, 1.35), 0.06)), [SX0 + 1.5 * SP, FT, TZ]);
      sh.forEach((r, j) => W(`srow|${r}`, () => plate(`行 ${r}`, 0.84, CHD, PAPER, { h: 0.12 }), [SX(j), FT + 0.05, TZ], sHot.has(r) ? HOT : PAPER));
      if (sh.length) W('stail', () => plate('尾', 0.56, 0.72, PAPER, { h: 0.05, dash: INK }), [SX(sh.length - 1) + 0.76, FT, TZ]);
    }
    if (s.rpi) W(`rpi|${s.rpi[0]}`, () => tag(`req_pool_indices = ${s.rpi[0]}`), [0.2, FT, TZ + 0.15], s.rpi[1] ? HOT : GREY);
    // 表
    W('tblname', () => tag('req_to_token'), [-10.6, FT, HZ], GREY);
    W('poslbl', () => plate('位置 →', 1.15, 0.66, PAPER, { h: 0.04 }), [-8.25, FT, HZ]);
    for (let p = 0; p <= 16; p++) W(`hdr|${p}`, () => plate(String(p), CW, 0.8, LGREY, { h: 0.04 }), [CX(p), FT, HZ]);
    W('row0l', () => plate('行 0', 1.3, CD, GREY, { h: 0.06 }), [RLX, FT, RZ(0)]);
    W('row0', () => plate('', CX(16) - CX(0) + CW, CD, GREY, { h: 0.05 }), [(CX(0) + CX(16)) / 2, FT, RZ(0)]);
    W('row0t', () => plate('占位：不分给真请求 · 下面每格印的是槽号', 8.6, 0.66, GREY, { h: 0.03 }), [CX(0) + 4.0, FT + 0.05, RZ(0)]);
    const own = s.own || {}, rowHot = new Set(s.rowHot || []), t = s.t || {}, stale = s.stale || {};
    const hot = new Set((s.hot || []).map(([r, p]) => r + ':' + p)), trail = new Set((s.trail || []).map(([r, p]) => r + ':' + p));
    for (let r = 1; r <= 4; r++) {
      W(`rowbg|${r}`, () => plate('', CX(16) - CX(0) + CW, CD, LGREY, { h: 0.03, opacity: 0.5 }), [(CX(0) + CX(16)) / 2, FT, RZ(r)]);
      W(`rl|${r}`, () => plate(`行 ${r}`, 1.3, CD, PAPER, { h: 0.08 }), [RLX, FT, RZ(r)], rowHot.has(r) ? HOT : PAPER);
      if (own[r]) W(`own|${r}|${own[r]}`, () => plate(own[r], 0.6, CD, COL[own[r]], { h: 0.1 }), [OWX, FT, RZ(r)]);
      else W(`own|${r}|`, () => noShadow(dashRect(0.56, CD - 0.06, DGREY, 0.04)), [OWX, FT + 0.01, RZ(r)]);
      const vals = t[r] || [];
      vals.forEach((v, p) => {
        const k = r + ':' + p, c = hot.has(k) ? HOT : trail.has(k) ? TRAIL : PAPER;
        W(`cell|${r}|${p}|${v}|${c}`, () => plate(String(v), CW, CD, c, { h: 0.1 }), [CX(p), FT, RZ(r)]);
      });
      (stale[r] || []).forEach((v, p) => {
        if (p < vals.length) return;
        W(`stale|${r}|${p}|${v}`, () => ghost(String(v), CW, CD), [CX(p), FT, RZ(r)]);
      });
    }
    // KV 池
    W('kname', () => tag('k_buffer[l]：第 l 层'), [-9.9, FT, KZ(11)], GREY);
    const kv = s.kv || {}, kvHot = new Set(s.kvHot || []);
    for (let sl = 0; sl <= 32; sl++) {
      let make, key;
      if (sl === 0) { key = 'kv|0'; make = () => plate('0', KW, KD, GREY, { h: 0.08 }); }
      else { const who = kv[sl] || '', h = kvHot.has(sl); key = `kv|${sl}|${who}|${h ? 'hot' : ''}`; make = () => slotPlate(sl, who, h); }
      W(key, make, [KX(sl), KH, KZ(sl)]);
    }
    W('kv0lbl', () => plate('槽 0 占位 →', 1.8, 0.64, GREY, { h: 0.03 }), [KX(0) - KW / 2 - 1.25, FT, KZ(0)]);
    // 虚线框：一段槽号外面一圈（跨排时每排一圈）
    for (const [a, b] of s.br || []) {
      for (let r = Math.floor(a / 11); r <= Math.floor(b / 11); r++) {
        const s0 = Math.max(a, r * 11), s1 = Math.min(b, r * 11 + 10), x0 = KX(s0) - KW / 2 - 0.06, x1 = KX(s1) + KW / 2 + 0.06;
        W(`brf|${s0}|${s1}`, () => solidRect(x1 - x0, KD + 0.14, INK, 0.07), [(x0 + x1) / 2, KH + 0.1, KZ(s0)]);
      }
    }
    if (s.brText) W(`brt|${s.brText.join('|')}`, () => { const g = plate(s.brText, CARDW, LINE * s.brText.length + 0.12, LGREY, { h: 0.05 }); g.add(K.at(solidRect(CARDW - 0.06, LINE * s.brText.length + 0.06, INK, 0.07), 0, 0.055, 0)); return g; }, [CARDX, FT, 2.55 + (LINE * s.brText.length + 0.12) / 2]);
    // 两级寻址的指示器
    if (s.row) W(`arow|${s.row[0]}`, () => tag(`row = ${s.row[0]}`), [ROWX, FT, RZ(s.row[0])], s.row[1] ? HOT : GREY);
    if (s.pos) W(`apos|${s.pos[0]}`, () => postTag(`pos = ${s.pos[0]}`, 0, -0.3), [CX(s.pos[0]), FT, RZ(4) + CD / 2 + 0.02], s.pos[1] ? HOT : GREY);
    if (s.slot) W(`aslot|${s.slot[0]}`, () => postTag(`槽 = ${s.slot[0]}`, 0, 0.3), [KX(s.slot[0]), FT, KZ(s.slot[0]) - KD / 2 - 0.02], s.slot[1] ? HOT : GREY);
    for (const [r, p, sl, c, hgt] of s.wires || []) {
      // 线从格子的左前角升起、贴着低处往前走，再拐到槽的左后角落下：不压住格里的数
      const H = hgt ?? 0.5, x0 = CX(p) - CW / 2 + 0.09, z0 = RZ(r) + CD / 2 - 0.09, zK = KZ(sl) - KD / 2 - 0.3, xs = KX(sl) - KW / 2 + 0.14, zs = KZ(sl) - KD / 2 + 0.14;
      const pts = [[x0, FT + 0.12, z0], [x0, H, z0], [x0, H, zK], [xs, H, zK], [xs, H, zs], [xs, KH + 0.1, zs]];
      W(`wire|${r}|${p}|${sl}|${c}`, () => wire(pts, c), pts[0]);
    }
    if (s.vd) W(`vd|${s.vd.t.join('|')}`, () => card(s.vd.t, s.vd.w), [s.vd.x, FT, s.vd.z]);
    if (s.note) W(`note|${s.note.t.join('|')}`, () => plate(s.note.t, s.note.w, LINE * s.note.t.length + 0.12, PAPER, { h: 0.06, dash: GOLD }), [s.note.x, FT, s.note.z]);
    // 函数牌 + Scheduler 主线程（GPU 上的步骤小人不在场）
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.0, 1.26, FNC, { h: 0.1 }), [FNX, FT, TZ]);
      if (!s.gpu) {
        W('man', () => person(MAN), [MANX, FT, TZ]);
        W('manTag', () => plate('Scheduler 主线程', 2.9, 0.62, NAME, { h: 0.05 }), [10.6, FT, HZ]);
      }
    }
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
      if (w && w.col && it.col !== w.col && it.obj.userData.tint) {
        it.col = w.col;
        K.paint(it.obj.userData.tint, w.col);
        if (it.obj.userData.post) K.paint(it.obj.userData.post, w.col);
      }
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
  const ALL = V(-12.2, -8.5, 12.2, 8.5);
  const V_Q = V(-12.2, -8.2, 10.3, -4.6);             // 队列 + 托盘 + 函数牌
  const V_SHELF = V(-12.2, -5.8, 2.9, 1.1);           // 空闲行 + 表的左半边
  const V_W = V(-12.2, -5.8, 3.4, 1.1);               // 托盘 + 表的左半边（写前 11 格）
  const V_ROWS = V(-9.8, -4.6, 9.0, 2.9);             // 整张表 + 表下面的说明牌
  const V_KV = V(-7.6, 2.4, 12.1, 7.1);               // KV 池 + 右栏说明牌
  const chipAt = (i) => [QX(i), FT + 0.14, QZ(i)];
  const trayAt = (i) => [QX(i), FT + 0.2, TZ];
  const cellAt = (r, p) => [CX(p), FT + 0.12, RZ(r)];
  const kvAt = (sl) => [KX(sl), KH + 0.1, KZ(sl)];
  const shelfAt = (j) => [SX(j), FT + 0.2, TZ];
  const rlAt = (r) => [RLX, FT + 0.1, RZ(r)];
  const at = (x, z) => [x, FT + 0.1, z];
  const cardZ = (n, top = 3.0) => top + (LINE * n + 0.12) / 2;   // 右栏一块 n 行的牌，上沿在 top

  // ── 时间线上的几个时刻（story.md 7.5；r3_out_same32.txt）
  const Q0 = RG(1, 32), SH0 = [1, 2, 3, 4];
  const kvOf = (who, list) => Object.fromEntries(list.map((sl) => [sl, who]));
  const KV_A10 = kvOf('A', RG(1, 10)), KV_A17 = kvOf('A', RG(1, 17));
  const kvBC = (n) => ({ ...KV_A17, ...kvOf('B', ROW_B.slice(8, n)), ...kvOf('C', ROW_C.slice(8, n)) });   // B、C 前 n 个位置写过之后
  const kvAfterEvict = (n) => { const k = kvBC(Math.min(n, 15)); for (const sl of RG(11, 17)) delete k[sl]; return { ...k, ...kvOf('B', ROW_B.slice(15, n)), ...kvOf('C', ROW_C.slice(15, n)) }; };
  const BC = (n) => ({ 3: ROW_B.slice(0, n), 4: ROW_C.slice(0, n) });
  const STALE4 = { 4: ROW_A };
  const fnBoot = ['ReqToTokenPool / 分配器建好', '开机 · Scheduler 初始化时'];
  const fnA1 = ['alloc_for_extend(A 的批)', '轮 1 · A 准入之后'];
  const fnAP = ['A·P 前向 · 第 l 层', '轮 1 发射 · 在 GPU 上执行'];
  const fnA2 = ['alloc_for_decode(A)', '轮 2 · 排 A·D1'];
  const fnA9 = ['release_kv_cache(A)', '轮 9 · A 结束'];
  const fnB1 = ['alloc_for_extend(B、C 的批)', '轮 11 · B、C 准入之后'];
  const fnBP = ['BC·P 前向 · 第 l 层', '轮 11 发射 · 在 GPU 上执行'];
  const fnB7 = ['alloc_for_decode(B、C)', '轮 17 · 排 BC·D6'];
  const fnB9 = ['release_kv_cache(B)、(C)', '轮 19 · B、C 结束'];
  const BOOT = { fn: fnBoot, q: Q0, kv: {} };
  const A1 = { fn: fnA1, q: RG(11, 32), own: { 4: 'A' } };
  const A8 = { fn: ['alloc_for_decode(A)', '轮 3–8 · 每轮一次'], q: RG(18, 32), own: { 4: 'A' }, t: { 4: ROW_A }, kv: KV_A17 };
  const B1 = { fn: fnB1, own: { 3: 'B', 4: 'C' }, stale: STALE4 };
  const RA = (a, b, r = 4) => RG(a, b).map((p) => [r, p]);

  const steps = [
    { title: '开机：三样东西',
      text: '这一步只认位置。后排是空闲槽队列：槽是显存里存一个 token 的 K/V 的位置，源码里叫 page，所以这个队列叫 free_pages。中间是 req_to_token 表，一条请求占一行。前排是 KV 池本身。池子 32 个槽、开机时队列是 1、2、…、32【假设】。',
      code: ['python/sglang/srt/mem_cache/allocator/token.py', 43, 46],
      view: ALL,
      state: { ...BOOT },
      notes: [
        { at: chipAt(5), title: 'free_pages：1…32', text: '一张牌 = 一个空闲槽的槽号。左端"头"先被拿走；一排放不下，在右端顺着箭头折回第二排，第二排左端的 32 是"尾"。' },
        { at: cellAt(2, 8), title: 'req_to_token', text: '列 = 序列里的位置（从 0 数）。只画前 17 列：本演示里一条请求最多 17 个 token 有 K/V；真实的行宽按模型上下文长度再留余量（memory_pool.py:542-545 注释）。' },
        { at: kvAt(20), title: 'KV 池', text: '一格一个槽，槽号和队列里的牌一一对应。' },
      ] },
    { title: 'req_to_token 和空闲行',
      text: 'req_to_token 是 GPU 上的一张整数表，开机全是 0。可用的有 4 行【假设】。代码另外多建一个占位的行 0。空着的行记在 Python 列表 free_slots 里：[1, 2, 3, 4]，行 0 不在里面。注意源码的叫法和我们相反（右上的对照牌）：slot 是我们说的行，page 是我们说的槽。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 528, 536],
      view: V(-12.2, -5.8, 9.0, 1.1),
      state: { ...BOOT, shelf: SH0, note: { t: ['我们叫 → 源码叫 → 空闲的记在', '行 → slot → free_slots', '槽 → page → free_pages'], x: 5.4, z: -1.15, w: 6.4 } },
      notes: [
        { at: rlAt(0), title: '行 0：占位', text: '源码注释（第 528-529 行）：decode 回放开机时录好的 CUDA graph，批里条数凑不到录过的大小时，补几条假请求凑数；它们默认用行 0，读写落在这里不伤人。' },
        { at: shelfAt(1), title: 'free_slots = [1, 2, 3, 4]', text: '空闲行号。拿行、还行都在右端（"尾"）。' },
        { at: [5.4, FT + 0.1, -1.15], title: '叫法对照', text: 'page_size = 1 时一页就是一个槽。这张牌只管 free_slots、free_pages 这两个名字；别处的 slot 不一定是行（第 10 步的 alloc_token_slots 拿的就是槽）。' },
      ] },
    { title: 'KV 池：33 个槽 × 28 层',
      text: '每一层各有一块 k_buffer（存 K）和一块 v_buffer（存 V），第一维是槽（代码里叫 rows，指槽数，不是表的行）：32 + page_size = 33，多出来的是占位的槽 0。page_size 是一页装几个 token，默认 1，所以本演示里一页就是一个槽。画面只画第 l 层的 k_buffer；Qwen3-0.6B 一共 28 层【外部】。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 2973, 2977],
      view: V(-12.1, 2.2, 7.0, 7.1),
      state: { ...BOOT },
      notes: [
        { at: kvAt(0), title: '槽 0：占位', text: '不进空闲队列（token.py:43 注释）：补齐出来的假 token 把 K/V 写到槽 0，不会弄脏真请求的槽。' },
        { at: [kx1 + 0.55, FT + 0.2, kz1 + 0.5], title: '28 层叠着', text: '同一个槽号在每一层指同一个 token。Qwen3-0.6B 用 bf16 存（每个数 2 字节）：一个 token 每层 K+V = 8 个头 × 128 维 × 2 × 2 字节 = 4 KiB，28 层约 112 KiB【推断：按形状算】。' },
        { at: kvAt(14), title: 'page_size = 1', text: '一个槽装一个 token（arg_groups/overrides.py:1831-1832；H100 上用 FA3 做注意力时的默认）。准入场景里"每条请求一页余量"的页就是它。' },
      ] },
    { title: '轮 1：A 拿一行',
      text: '轮 1，A 被准入后，alloc_for_extend 先给它拿一行：从 free_slots（空闲行）的尾部切下最后 1 个 → [4]，所以 A 在行 4。为什么从尾部拿：源码注释说，从尾部弹只动被拿走的几个，从头部弹要把整个列表往前挪（第 580-581 行）。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 580, 583],
      view: V_SHELF,
      state: { ...BOOT, fn: fnA1, shelf: [1, 2, 3], own: { 4: 'A' }, rowHot: [4], rpi: ['[4]', 1] },
      notes: [
        { at: shelfAt(1), title: '剩 [1, 2, 3]', text: 'free_slots[-1:] = [4] 被切走。' },
        { at: rlAt(4), title: '行 4 归 A', text: '行首小牌印上 A。A 用多少个位置，就写这一行的前多少格。' },
        { at: [0.2, FT + 0.12, TZ], title: 'req_pool_indices = [4]', text: '这一批每条请求拿到的行号；后面写表、读表都靠它。' },
      ] },
    { title: 'A 拿 10 个槽：从头部切',
      text: 'A 命中 0 个，10 个提示 token 都要算，要 10 个新槽。分配器先看够不够（要 10、有 32，第 58 行），再从 free_pages（空闲槽）头部切下前 10 个 [1..10]：这就是 out_cache_loc，这一批每个新 token 一个槽。队列剩 [11..32]，先后不变。',
      code: ['python/sglang/srt/mem_cache/allocator/token.py', 58, 63],
      view: V_Q,
      state: { ...BOOT, ...A1, tray: RG(1, 10), trayMode: 'hot' },
      notes: [
        { at: trayAt(4), title: 'out_cache_loc = [1..10]', text: 'free_pages[:10]（第 61 行）。这一批新 token 的 K/V 将写去的槽。' },
        { at: chipAt(0), title: '新的头部是 11', text: 'free_pages = free_pages[10:]（第 62 行）。' },
      ] },
    { title: '写行 4：位置 0–9 ← 槽 1–10',
      text: '把槽号写进 A 那一行：A 没有可抄的前缀，只写新算的这段，req_to_token[4, 0:10] = out_cache_loc。从此"A 位置 p 的 K/V 在哪个槽"，查行 4 第 p 格就知道。代码框里是不支持 triton 时逐条请求的写法，好读；H100 上由 GPU 上的一段内核程序（同文件第 99–127 行）一次做完同样的事。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 141, 145],
      view: V_W,
      state: { ...BOOT, ...A1, tray: RG(1, 10), trayMode: 'gold', t: { 4: RG(1, 10) }, hot: RA(0, 9) },
      notes: [
        { at: cellAt(4, 4), title: '位置 0–9 = 槽 1–10', text: 'slice(prefix_len 0, seq_len 10) ← out_cache_loc[0:10]。格里印的是槽号，表头是位置。' },
        { at: trayAt(7), title: '金 = 已定的值', text: '这一批拿到的槽号，写表时照抄。' },
      ] },
    { title: 'A·P：K/V 写进槽 1–10',
      text: 'A·P 是 A 的 prefill 那次前向（记法：A·P = A 的 prefill，A·D1 = A 的第 1 次 decode；BC·P、BC·D6 是 B、C 同批的那几次）。它在轮 1 发射给 GPU，调度器不等它算完。GPU 上每一层算出这 10 个 token 的 K、V，按 out_cache_loc 写进本层的槽 1–10（代码里的 loc；中间 _kv_fused 那几行本演示不走）；28 层槽号都一样。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 3481, 3491],
      view: V_KV,
      state: { ...BOOT, ...A1, fn: fnAP, gpu: true, t: { 4: RG(1, 10) }, kv: KV_A10, kvHot: RG(1, 10),
        vd: { t: ['loc = out_cache_loc', '→ 每层的槽 1–10'], x: CARDX, z: cardZ(2), w: CARDW } },
      notes: [
        { at: kvAt(5), title: '写进 10 个槽', text: '橙 = 这一步写的；之后它们印着 A、涂 A 的玫红。' },
        { at: at(CARDX, cardZ(2)), title: '写的时候不查表', text: '直接按这批拿到的槽号写；读的时候才查表（下两步）。' },
      ] },
    { title: '两级寻址①：查表得槽 6',
      text: '同一次 A·P 里，第 l 层算注意力要读回 A 位置 5 的 K。注意力内核 FA3（FlashAttention 3，H100 上默认用它）拿到的不是槽号，而是 page_table：就是把 A 那一行的前 10 格切出来交给它。第一级：行 4、位置 5 → req_to_token[4, 5] = 6。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 1646, 1648],
      view: V(-12.2, -4.7, 3.2, 2.9),
      state: { ...BOOT, ...A1, fn: fnAP, gpu: true, t: { 4: RG(1, 10) }, kv: KV_A10, row: [4, 1], pos: [5, 1], hot: [[4, 5]],
        vd: { t: ['req_to_token[4, 5] = 6'], x: -9.9, z: 2.0, w: 4.4 } },
      notes: [
        { at: [ROWX, FT + 0.12, RZ(4)], title: 'row = 4', text: 'A 的行号（req_pool_indices 里的那个数）。' },
        { at: [CX(5), FT + 0.12, RZ(4) + CD / 2 + 0.02 + 0.37 + TD / 2], title: 'pos = 5', text: 'A 序列里的位置 5（token 576，" The"）。' },
        { at: cellAt(4, 5), title: '这一格印着 6', text: '槽号。第一级寻址到此为止。代码里的 max_seq_len_k = 这一批里最长那条的长度，这里是 10。' },
      ] },
    { title: '两级寻址②：取 k_buffer[l][6]',
      text: '第二级：槽 6 → 本层 k_buffer 的第 6 格，A·P 刚写进去的 A 位置 5 的 K 就在那里。这一级在 FA3 内核里做：整块 k_cache 和 page_table 一起交给它，它按表去取【外部】。名牌"槽 = 6"指的是 KV 池里的槽号。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2463, 2467],
      view: V(-9.8, -0.4, 6.0, 6.3),
      state: { ...BOOT, ...A1, fn: fnAP, gpu: true, t: { 4: RG(1, 10) }, kv: KV_A10, kvHot: [6], row: [4], pos: [5], slot: [6, 1], trail: [[4, 5]], wires: [[4, 5, 6, HOT]] },
      notes: [
        { at: kvAt(6), title: 'k_buffer[l][6]', text: 'A 位置 5 的 K。v_buffer[l][6] 里是它的 V，同一个槽号。为什么不给每条请求一段连续显存？源码没直说：槽可以零散地拿、零散地还；借前缀时只要抄槽号，K/V 不用搬【推断】。' },
        { at: [(CX(5) + KX(6)) / 2 - 0.4, 1.35, (RZ(4) + KZ(6)) / 2], title: '行、位置 → 槽 → K/V', text: '两级：表把"第几条请求的第几个位置"翻译成槽号，槽号再指到每一层的显存。' },
      ] },
    { title: '轮 2：decode 拿 1 个槽',
      text: '轮 2，A 进入 decode：每轮只算 1 个新 token，只要 1 个槽。page_size = 1 时走第 785 行 alloc_token_slots(bs × 1)，批里只有 A，bs = 1。照样从头部切 → [11]，队列剩 [12..32]。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 783, 785],
      view: V_Q,
      state: { ...BOOT, ...A1, fn: fnA2, q: RG(12, 32), tray: [11], trayMode: 'hot', t: { 4: RG(1, 10) }, kv: KV_A10 },
      notes: [
        { at: trayAt(0), title: 'out_cache_loc = [11]', text: 'bs = 1（批里一条），每条 1 个 token。' },
        { at: chipAt(0), title: '头部变成 12', text: '一次只切走一个。' },
        { at: at(FNX, TZ), title: '提示这时进树', text: '同一轮后半段处理 A·P 的结果时，A 的 10 个提示 token 进了前缀树：树接手槽 1–10（见"前缀树"零件）。' },
      ] },
    { title: '写进第 10 格',
      text: 'decode 写表只写一格：写在这条请求"现在的长度" seq_lens = 10 那一格（新 token 还没算进长度），所以 req_to_token[4, 10] = 11。位置 10 放的是 A 的第 1 个输出 12095（" Paris"），轮 2 发射的 A·D1 会把它的 K/V 写进槽 11。输出 token 是【假设】，真实模型没跑过。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 822, 826],
      view: V_W,
      state: { ...BOOT, ...A1, fn: fnA2, q: RG(12, 32), tray: [11], trayMode: 'gold', t: { 4: RG(1, 11) }, hot: [[4, 10]], kv: KV_A10,
        vd: { t: ['req_to_token[4, 10] = 11'], x: -1.0, z: RZ(2) + 0.47, w: 4.6 } },
      notes: [
        { at: cellAt(4, 10), title: '位置 10 → 槽 11', text: '位置 10 是 A 的第 1 个输出（" Paris"）。' },
        { at: at(-1.0, RZ(2) + 0.47), title: '写在长度那一格', text: 'locs = seq_lens = [10]：长度 10 = 位置 0–9 已占，新 token 就是位置 10。' },
      ] },
    { title: '轮 3–8：照此类推',
      text: '之后每轮一样：从头部拿 1 个槽、写到下一格。轮 3 拿 12 → 位置 11 … 轮 8 拿 17 → 位置 16，行 4 = [1..17]。A 一共 8 个输出，但第 8 个是最后一次前向 A·D7 算出来的，之后不再前向，没有 K/V、不占槽：A 只占 10 + 7 = 17 格。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 783, 785],
      view: V_ROWS,
      state: { ...A8, hot: RA(11, 16), trail: [[4, 10]],
        vd: { t: ['第 8 个输出不再前向，不占槽', 'A 共 10 + 7 = 17 格'], x: CARDX, z: 2.0, w: CARDW } },
      notes: [
        { at: cellAt(4, 13), title: '行 4 = [1..17]', text: '17 格恰好连着：本演示里 A 独占池子时才这么整齐。' },
        { at: at(CARDX, 2.0), title: '17 而不是 18', text: '10 个提示 + 7 个有 K/V 的输出。第 8 个输出只是被采样出来，没有再算它的 K/V。' },
      ] },
    { title: '轮 9：A 结束，槽一个不还',
      text: 'A 在轮 9 结束（轮 10 空转）。提示的 10 个 token 轮 2 就进了前缀树；这次先把 7 个输出（槽 11–17）也插进树（第 486 行），树接手的从 10 个变成 17 个。然后这几行只还"A 占了、树没接手"的那段：要还的 = A 占的 17 − 树接手的 17 = 0，一个槽都不还。',
      code: ['python/sglang/srt/mem_cache/common.py', 495, 500],
      view: V_KV,
      state: { ...A8, fn: fnA9, br: [[1, 17]], brText: ['黑框 = 归前缀树保管', '1–10 轮 2 进树', '11–17 这次进树'],
        vd: { t: ['树接手 17 个（原 10 个）', 'A 占了 17 个', '要还 17 − 17 = 0 个'], x: CARDX, z: cardZ(3, 5.5), w: CARDW } },
      notes: [
        { at: [KX(8), KH + 0.12, KZ(8) - KD / 2 - 0.05], title: '归树保管', text: '插树时 protect_prefix(17)（unified_radix_cache.py:2078）。槽 1–17 什么时候还，由前缀树的逐出决定（见"锁与逐出"零件）。' },
        { at: at(CARDX, cardZ(3, 5.5)), title: '只还树没接手的那段', text: '第 495 行注释：保护着的前缀不归这条请求还。代码里树接手的长度叫 cache_protected_len，A 占的叫 owned_kv_len，要还的范围 [17, 17) 是空的。' },
      ] },
    { title: '行 4 还回尾部',
      text: '接着把行 4 接回 free_slots（空闲行）的尾部，又是 [1, 2, 3, 4]。表里行 4 的数不清零，成了没人读的旧值：下一个拿到行 4 的请求会逐格覆盖；没覆盖到的读不到——注意力只读到这条请求的长度为止【外部】。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 595, 595],
      view: V_SHELF,
      state: { ...A8, fn: fnA9, own: {}, t: {}, stale: STALE4, shelf: SH0, shelfHot: [4] },
      notes: [
        { at: shelfAt(3), title: '4 接回尾部', text: 'self.free_slots.extend([4])（第 595 行）。' },
        { at: cellAt(4, 3), title: '半透明 = 旧值', text: '数还在表里，但行 4 已经不归任何请求。' },
      ] },
    { title: '轮 11：B、C 一次拿两行',
      text: '轮 11，B、C 同批 prefill。从 free_slots 尾部切下最后 2 个 → [3, 4]，按批里的顺序分：B（在前）得行 3，C 得行 4，剩 [1, 2]。A 用过的行 4 又给了 C，但 C 没有继承 A 的任何东西：行号只是空出来的位置。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 562, 570],
      view: V_SHELF,
      state: { ...A8, ...B1, q: RG(18, 32), shelf: [1, 2], rowHot: [3, 4], rpi: ['[3, 4]', 1], t: {} },
      notes: [
        { at: rlAt(3), title: 'B = 行 3、C = 行 4', text: 'select_index[0] 给批里第一条，select_index[1] 给第二条（第 566-569 行）。' },
        { at: shelfAt(1), title: '剩 [1, 2]', text: 'free_slots[-2:] = [3, 4] 被切走。' },
        { at: [0.2, FT + 0.12, TZ], title: 'req_pool_indices = [3, 4]', text: '这一批两条请求各自的行号。' },
      ] },
    { title: '拿 4 个槽：[18..21]',
      text: 'B、C 各命中前缀树里 A 留下的前 8 个，各要算 2 个（位置 8、9），一共要 4 个新槽。先 make_room(4)：空闲 15 个，够，不逐出；再 alloc(4) 从头部切 → [18, 19, 20, 21]，队列剩 [22..32]。',
      code: ['python/sglang/srt/mem_cache/static_kv_storage.py', 286, 287],
      view: V_Q,
      state: { ...A8, ...B1, q: RG(22, 32), tray: RG(18, 21), trayMode: 'hot', t: {} },
      notes: [
        { at: trayAt(1), title: 'out_cache_loc = [18..21]', text: '按批里的顺序：B 的位置 8、9，C 的位置 8、9。' },
        { at: chipAt(0), title: 'make_room(4)', text: '空闲 15 ≥ 4，前缀树一个都不用逐出。' },
      ] },
    { title: '写两行：前 8 格抄同样的槽号',
      text: '写表分两段（同一段代码，逐条请求的写法；H100 上由一段内核程序一次做完，同第 6 步）。前缀段：树把 B、C 命中的那段前缀上的槽号拼出来，都是 [1..8]，抄进行 3、行 4 的前 8 格——两行指向同一批槽。新算段：行 3 的位置 8、9 ← 18、19，行 4 的 ← 20、21。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 136, 145],
      view: V(-12.2, -5.8, 9.0, 1.1),
      state: { ...A8, ...B1, q: RG(22, 32), tray: RG(18, 21), trayMode: 'gold', t: BC(10), hot: [...RA(0, 9, 3), ...RA(0, 9, 4)] },
      notes: [
        { at: cellAt(3, 3), title: '前缀段：抄 [1..8]', text: 'slice(0, prefix_len 8) ← 树上的槽号（第 137-140 行）。抄的只是 8 个整数。' },
        { at: cellAt(4, 9), title: '新算段', text: 'slice(8, 10) ← out_cache_loc 里属于这一条的那 2 个（第 141-144 行）。' },
        { at: cellAt(4, 13), title: '旧值', text: 'A 留在行 4 位置 10–16 的槽号 11–17。C 的长度只到 10，读不到；之后 C 每轮写一格，逐格盖掉。' },
      ] },
    { title: '两行指向同一批槽',
      text: 'BC·P 发射后，GPU 先把 B、C 位置 8、9 的 K/V 写进槽 18–21，再按表读：第 l 层要 B 位置 5 的 K → req_to_token[3, 5] = 6 → k_buffer[l][6]；C 位置 5 也查到 6。槽 6 里是 A·P 算的那份，三条请求读同一份。借前缀就是抄槽号，K/V 不复制、不搬家。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 1646, 1648],
      view: V(-9.8, -1.4, 6.8, 6.3),
      state: { ...A8, ...B1, q: RG(22, 32), fn: fnBP, gpu: true, t: BC(10), kv: kvBC(10), kvHot: [6], hot: [[3, 5], [4, 5]], br: [[1, 8]],
        trail: [...RA(0, 7, 3), ...RA(0, 7, 4)], wires: [[3, 5, 6, HOT, 0.45], [4, 5, 6, HOT, 0.85]] },
      notes: [
        { at: kvAt(6), title: '槽 6：A·P 写的', text: 'B、C 的位置 5 都查到这里：两根橙线一根从行 3 来、一根从行 4 来，落在同一个槽。两行前 8 格（浅橙）都是 1–8，对应虚线框里的 8 个槽。' },
        { at: kvAt(19), title: 'B 位置 9 → 槽 19', text: '新算的段各有各的槽：B 的 18、19（紫），C 的 20、21（棕）。' },
        { at: cellAt(3, 7), title: 'page_table', text: '= req_to_token[[3, 4], :10]，两行一起交给 FA3。' },
      ] },
    { title: '轮 12：一次拿 2 个',
      text: 'decode 批里有两条，alloc(2) 从头部切 → [22, 23]，B 拿 22、C 拿 23；写表：req_to_token[3, 10] = 22、req_to_token[4, 10] = 23（两条现在的长度都是 10）。C 这一格盖掉了 A 留下的旧值 11。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 822, 826],
      view: V(-12.2, -8.2, 3.5, 1.1),
      state: { ...A8, ...B1, fn: ['alloc_for_decode(B、C)', '轮 12 · 排 BC·D1'], q: RG(24, 32), tray: [22, 23], trayMode: 'gold', t: BC(11), kv: kvBC(10), hot: [[3, 10], [4, 10]] },
      notes: [
        { at: trayAt(0), title: 'out_cache_loc = [22, 23]', text: '一条一个：第 0 个给 B，第 1 个给 C。' },
        { at: cellAt(4, 10), title: '位置 10 → 23', text: '写的位置 = seq_lens = [10, 10]。' },
      ] },
    { title: '轮 13–16：队列只剩 [32]',
      text: '照此类推，每轮成对拿：24/25、26/27、28/29、30/31，B 拿双数、C 拿单数，写到位置 11–14；GPU 再把 K/V 写进这些槽。到轮 16 结束，空闲队列只剩 [32] 一个槽。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 783, 785],
      view: V_ROWS,
      state: { ...A8, ...B1, fn: ['alloc_for_decode(B、C)', '轮 13–16 · 每轮一次'], q: [32], t: BC(15), kv: kvBC(15), hot: [...RA(11, 14, 3), ...RA(11, 14, 4)], trail: [[3, 10], [4, 10]],
        note: { t: ['free_pages 只剩 [32]'], x: CARDX, z: 2.0, w: CARDW } },
      notes: [
        { at: cellAt(3, 12), title: '槽号交错', text: '同一行里的槽号隔一个跳一个：两条轮流从同一个队列头部拿。' },
        { at: at(CARDX, 2.0), title: '只剩 [32]', text: '队列里的头和尾是同一张牌。下一轮要 2 个。' },
      ] },
    { title: '轮 17：空闲不够，先逐出',
      text: '轮 17 排 decode 之前，调度器先问"下一步装得下吗"（check_decode_mem），落到分配器这里：要 2 个、空闲只有 1 个（第 318 行），就请前缀树逐出（第 319 行）。树只从没人锁的叶子整片逐出，这时只有 A 的输出那片（槽 11–17，见右边的小树），一片 7 个，够了。',
      code: ['python/sglang/srt/mem_cache/allocator/base.py', 316, 320],
      view: V_KV,
      state: { ...A8, ...B1, fn: ['check_decode_mem()', '轮 17 · 排 BC·D6 之前'], q: [32], t: BC(15), kv: kvBC(15), kvHot: RG(11, 17), br: [[11, 17]],
        note: { t: ['前缀树此刻：', '共享前 8 个 [1–8]：B、C 锁着', '→ France is [9, 10]：有孩子', '→→ A 的输出 [11–17]：叶子', '→ B、C 各自的 [18–21]：锁着'], x: 9.3, z: cardZ(5, 2.6), w: 5.8 } },
      notes: [
        { at: kvAt(14), title: 'A 的输出那片叶子', text: '槽 11–17 = A 的位置 10–16。B、C 都没走到这里，没人锁它，又最久没用。' },
        { at: kvAt(9), title: '槽 9、10 留着', text: 'A 独有的 France is，下面挂着 A 的输出，不是叶子。挑谁、为什么见"锁与逐出"零件。' },
        { at: at(9.3, cardZ(5, 2.6)), title: '谁触发、逐多少', text: '是排 decode 前的检查触发的（scheduler.py:6007），不是分配本身；差额 = 要的 2 − 空闲 1 = 1，但一片叶子整片逐出，还回 7 个。' },
      ] },
    { title: '还回的 7 个接在队尾',
      text: '树把这 7 个槽还给分配器：不排序，直接拼到 free_pages（空闲槽）的尾部，队列变成 [32, 11, 12, …, 17]——还回来的接在队尾，所以用过一阵后队列是乱序的。槽里的旧 K/V 不擦，只是没有任何一行再指向它们。',
      code: ['python/sglang/srt/mem_cache/allocator/token.py', 69, 73],
      view: V_Q,
      state: { ...A8, ...B1, fn: ['check_decode_mem()', '轮 17 · 排 BC·D6 之前'], q: [32, ...RG(11, 17)], qHot: RG(11, 17), t: BC(15), kv: kvAfterEvict(15) },
      notes: [
        { at: chipAt(4), title: '接在 32 后面', text: 'torch.cat((free_pages, free_index))（第 73 行）。' },
        { at: chipAt(0), title: '32 还在头部', text: '原来剩的那一个，下一步先被拿走。还到队尾是默认 need_sort = False 时的行为，本演示里如此。' },
      ] },
    { title: 'alloc(2) → [32, 11]',
      text: '这时空闲 8 个，分配本身不用再逐出。照常从头部切 2 个（代码里的 free_pages 就是空闲槽队列）：[32, 11]，按批里的顺序 B 拿 32、C 拿 11——C 拿到的正是 A 的位置 10 住过的槽。队列剩 [12..17]。',
      code: ['python/sglang/srt/mem_cache/allocator/token.py', 61, 63],
      view: V_Q,
      state: { ...A8, ...B1, fn: fnB7, q: RG(12, 17), tray: [32, 11], trayMode: 'hot', t: BC(15), kv: kvAfterEvict(15) },
      notes: [
        { at: trayAt(1), title: 'C 拿 11', text: '队列里排第二的是刚还回来的 11。' },
        { at: chipAt(0), title: '剩 [12..17]', text: '6 个。' },
      ] },
    { title: '位置 15：C 住进槽 11',
      text: '写表：req_to_token[3, 15] = 32、req_to_token[4, 15] = 11。轮 17 发射的 BC·D6（B、C 同批的第 6 次 decode）会把位置 15 的 K/V 写进槽 32、11。槽 11 先装 A 的位置 10，现在装 C 的位置 15：同一个槽号先后属于两条请求，中间隔着一次逐出。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 822, 826],
      view: V(-9.8, -1.4, 8.4, 6.3),
      state: { ...A8, ...B1, fn: fnB7, q: RG(12, 17), t: BC(16), kv: kvAfterEvict(16), kvHot: [32, 11], hot: [[3, 15], [4, 15]] },
      notes: [
        { at: kvAt(11), title: '槽 11：A → C', text: '先装 A 的位置 10（轮 2 拿的），轮 17 被逐出还回，现在装 C 的位置 15。' },
        { at: cellAt(4, 15), title: 'req_to_token[4, 15] = 11', text: '行 4、槽 11 都"先给 A、后给 C"，C 并没有继承 A 的任何东西。' },
        { at: kvAt(32), title: 'B 拿 32', text: '队列原来剩的最后一个。' },
      ] },
    { title: '轮 18：最后一次拿槽',
      text: '轮 18 最后一次拿槽：[12, 13] → 位置 16（B 12、C 13），队列剩 [14, 15, 16, 17]。这时一行里的槽号东一个西一个，靠表一格一格翻译。B、C 的第 8 个输出同样不再前向、不占槽。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 783, 785],
      view: V_ROWS,
      state: { ...A8, ...B1, fn: ['alloc_for_decode(B、C)', '轮 18 · 排 BC·D7'], q: RG(14, 17), t: BC(17), kv: kvAfterEvict(17), hot: [[3, 16], [4, 16]],
        note: { t: ['free_pages 剩 [14..17]'], x: CARDX, z: 2.0, w: CARDW } },
      notes: [
        { at: cellAt(3, 16), title: '位置 16', text: 'B、C 的第 7 个输出。第 8 个输出不再前向，不占槽。' },
        { at: at(CARDX, 2.0), title: '剩 [14..17]', text: '到最后都没用上。' },
      ] },
    { title: '轮 19：只还行，不还槽',
      text: 'B、C 在轮 19 同时结束（轮 20 空转），照 A 那次：各把 7 个输出插进树，要还的都是 17 − 17 = 0，一个槽都不还，队列还是 [14..17]；再先 B 后 C 各还一行，free_slots 又是 [1, 2, 3, 4]。树里 28 个槽 + 空闲 4 个 = 32。',
      code: ['python/sglang/srt/mem_cache/common.py', 496, 510],
      view: V_KV,
      state: { ...A8, fn: fnB9, own: {}, q: RG(14, 17), shelf: SH0, shelfHot: [3, 4], t: {}, stale: { 3: ROW_B, 4: ROW_C }, kv: kvAfterEvict(17), br: [[1, 13], [18, 32]],
        brText: ['黑框 = 树里 28 个', '槽 1–13、18–32'],
        vd: { t: ['空闲 4 个：槽 14–17', '行 3、4 还回', 'free_slots = [1, 2, 3, 4]'], x: CARDX, z: cardZ(3, 4.75), w: CARDW } },
      notes: [
        { at: kvAt(11), title: '槽 11 现在是 C 的', text: '装着 C 的位置 15，归树保管，等下一个请求来借或被逐出。' },
        { at: kvAt(15), title: '槽 14–17 空着', text: '空闲槽一个没多。' },
        { at: at(CARDX, cardZ(3, 4.75)), title: '28 + 4 = 32', text: '行 3、4 的数照旧留在表里，没人读。结束的请求把槽留在树里、不还给空闲队列；之后不够时靠逐出收回【推断】。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.6,
    title: 'KV 池：拿行、拿槽、还',
    intro: 'Scheduler 主线程每排一批，都要给新 token 找地方放 K/V：在 req_to_token 表里拿一行，从空闲队列拿槽，把槽号写进这一行；读的时候反过来按表查槽。这一层从开机走到 B、C 结束（A 独自跑轮 1–10，在轮 9 结束、轮 10 空转；B、C 一起跑轮 11–20；两段之间的空转不编号），池子 32 个槽、表 4 行是演示用的【假设】。行首小牌和槽上印着请求字母、涂它的颜色（A 玫红、B 紫、C 棕）。',
    steps, set,
  };
}
