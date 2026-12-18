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
      ref: ['python/sglang/srt/mem_cache/allocator/token.py', 54, 63] },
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
