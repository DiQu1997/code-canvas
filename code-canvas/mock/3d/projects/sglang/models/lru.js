// lru · 锁与逐出：一本"两栏账"加一条"出堆滑道"。
//   后排一根 32 格的槽条【假设：池子 32 个槽】：从左起深色 = protected（被锁住的树里 token），接着浅色 = evictable（树里没锁的），
//   其余是空底（不在树里：空闲，或在跑请求手里还没进树）。protected 那段上压一把挂锁。前排两块计数牌印两本账的数。
//   右侧一条滑道 = 逐出时临时建的小顶堆：候选叶子的卡片排一列，最旧的在出口（+z 一端）；被弹出的那张滑出出口、涂成 Scheduler 蓝。
//
// 部件 → 源码（python/sglang/srt/mem_cache/）
//   两块计数牌 / 槽条两段      component_protected_size_ / component_evictable_size_       unified_cache/unified_tree_core.py:592-593
//   挂锁（protected 段）       acquire_component_lock：沿路径到根逐个 lock_ref += 1，0→1 时把 token 从 evictable 挪进 protected
//                                                                                        unified_cache/components/full.py:307-321
//   解锁挪回                   release_component_lock：1→0 时挪回 evictable，并更新可逐出叶子集合    full.py:356-369
//   滑道里的卡片               _evict_device_heap：由 evictable_device_leaves 建堆（heapify）    full.py:192-200
//   排序依据（最旧在出口）     LRUStrategy.get_priority = last_access_time                       evict_policy.py:17-19
//   滑出出口的蓝卡             heappop 弹出堆顶 → 删叶子、evictable 减去它的 token 数             full.py:221-226, 153-173
//
// 状态 { on, evictable, protected, heap: [名字…]（最旧在前，≤3）, pop: '' | 名字 }
//   pop 若也在 heap 里，按"已弹出"画（不再占滑道的格子）。名字以 A / B / C 开头时卡片左端加请求身份色块并印字母。
export const demo = [
  { evictable: 0, protected: 0, heap: [], pop: '' },
  { evictable: 0, protected: 10 },
  { evictable: 17, protected: 0 },
  { evictable: 9, protected: 8 },
  { evictable: 9, protected: 12 },
  { evictable: 9, protected: 12, heap: ['A 的输出'], pop: '' },
  { evictable: 2, protected: 12, heap: ['A 的输出'], pop: 'A 的输出' },
  { evictable: 28, protected: 0, heap: [], pop: '' },
  { on: false },
];

const PAPER = '#fffaf0', METAL = '#868e96', LMETAL = '#ced4da';
const ID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const SLOTS = 32;

export default function lru(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const SCHED = threads.sched;
  const PROT = K.shade(color, 0.6), EVIC = K.shade(color, 1.55), TRAY = K.shade(color, 0.42);
  const BASE = 0.12;
  group.add(K.box(w, BASE, d, color, 0.14));

  // ── 后排：32 格槽条（x 从左到右槽序只是计数，不是槽号）
  const X0 = -w / 2 + 0.16, X1 = 1.42, P = (X1 - X0) / SLOTS, CW = P * 0.8;
  const BZ = -0.92, BD = 0.56, BT = 0.04, BY = BASE + BT;
  const HP = 0.26, HE = 0.16;                                   // protected / evictable 的格子高
  group.add(K.at(K.box(X1 - X0 + 0.12, BT, BD + 0.14, LMETAL, 0.05), (X0 + X1) / 2, BASE, BZ));
  group.add(K.at(K.box(X1 - X0, 0.012, BD, PAPER, 0.03, { opacity: 0.45 }), (X0 + X1) / 2, BY, BZ));   // 空底
  const cx = (i) => X0 + P * (i + 0.5);
  const cells = [];
  for (let i = 0; i < SLOTS; i++) {
    const m = K.box(CW, HP, BD, PROT, 0.025);
    m.position.set(cx(i), BY, BZ);
    group.add(m); cells.push(m);
  }
  // 挂锁：压在 protected 段中间
  const lock = new T.Group();
  const LB = 0.5, LH = 0.32;
  lock.add(K.box(LB, LH, 0.2, METAL, 0.05));
  const shackle = K.solid(new T.TorusGeometry(0.15, 0.042, 8, 18, Math.PI), LMETAL);
  shackle.position.set(0, LH, 0);
  lock.add(shackle);
  lock.add(K.at(K.box(0.09, 0.012, 0.1, K.INK, 0.02), 0, LH * 0.5, 0.1));   // 锁孔（贴在前脸上方的小块）
  lock.children[2].rotation.x = Math.PI / 2;
  group.add(lock);

  // ── 前排：名字 + 两块计数牌
  const FZ = 0.72, FD = 1.1;
  if (label) group.add(K.at(K.silk(label, 2.1, 0.92, { sub, ink: K.inkOn(color) }), -w / 2 + 0.1 + 1.05, BASE + 0.012, FZ));
  const PW = 1.2, PH = 0.1;
  const plates = [
    { x: -0.62, color: PROT, key: 'protected' },
    { x: 0.7, color: EVIC, key: 'evictable' },
  ];
  for (const p of plates) {
    p.mesh = K.at(K.box(PW, PH, FD, p.color, 0.08), p.x, BASE, FZ);
    group.add(p.mesh);
    p.silks = {};
    p.num = (n) => {
      if (!p.silks[n]) {
        const s = K.at(K.silk(String(n), PW - 0.1, FD - 0.1, { sub: p.key, ink: K.inkOn(p.color) }), p.x, BASE + PH + 0.012, FZ);
        group.add(s); p.silks[n] = s;
      }
      return p.silks[n];
    };
  }

  // ── 右侧：小顶堆滑道，出口朝 +z
  const HX = (1.62 + w / 2) / 2 + 0.02, TW = w / 2 - 1.66, TZ0 = -0.86, TZ1 = 0.48;
  group.add(K.at(K.box(TW, 0.05, TZ1 - TZ0, TRAY, 0.06), HX, BASE, (TZ0 + TZ1) / 2));
  for (const sx of [-1, 1]) group.add(K.at(K.box(0.07, 0.14, TZ1 - TZ0, LMETAL, 0.03), HX + sx * (TW / 2 - 0.035), BASE + 0.05, (TZ0 + TZ1) / 2));
  group.add(K.at(K.silk('小顶堆', 1.1, 0.48, { ink: K.inkOn(color) }), HX - 0.38, BASE + 0.012, -d / 2 + 0.3));
  group.add(K.at(K.silk('最旧先出', 0.9, 0.3, { ink: K.inkOn(color) }), HX - 0.42, BASE + 0.012, TZ1 + 0.2));
  {
    // 出口的箭头（朝 +z），印在滑道末端外的板面上
    const s = new T.Shape(), a = 0.3;
    s.moveTo(-a, 0); s.lineTo(0, a * 0.9); s.lineTo(a, 0); s.lineTo(a * 0.55, 0); s.lineTo(0, a * 0.5); s.lineTo(-a * 0.55, 0); s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false });
    g.rotateX(Math.PI / 2);
    group.add(K.at(K.solid(g, PAPER), HX + 0.45, BASE + 0.03, TZ1 + 0.04));
  }
  const SY = BASE + 0.05, CARDW = TW - 0.26, CARDD = 0.36, CARDH = 0.08;
  const slotZ = (j) => TZ1 - 0.26 - j * 0.42;                     // j = 0 是出口那一格（最旧）
  const POPZ = d / 2 - 0.4, POPY = BASE + 0.22, POPX = HX + 0.05;

  const cards = {};                                             // 名字 → 卡片
  const makeCard = (name) => {
    const g = new T.Group();
    const who = /^[ABC](?![A-Za-z])/.test(name) ? name[0] : null;
    const body = K.box(CARDW, CARDH, CARDD, PAPER, 0.05);
    g.add(body);
    let tx = 0, tw = CARDW - 0.1;
    if (who) {
      const CH = 0.3;
      g.add(K.at(K.box(CH, 0.02, CARDD - 0.08, ID[who], 0.03), -CARDW / 2 + 0.05 + CH / 2, CARDH, 0));
      g.add(K.at(K.silk(who, CH, CARDD - 0.08, { ink: '#ffffff' }), -CARDW / 2 + 0.05 + CH / 2, CARDH + 0.032, 0));
      tx = CH / 2 + 0.04; tw = CARDW - CH - 0.16;
    }
    const txt = {
      ink: K.at(K.silk(name, tw, CARDD - 0.06, { ink: K.INK }), tx, CARDH + 0.012, 0),
      white: K.at(K.silk(name, tw, CARDD - 0.06, { ink: '#ffffff' }), tx, CARDH + 0.012, 0),
    };
    g.add(txt.ink, txt.white);
    group.add(g);
    const c = { g, body, txt, x: HX, y: SY, z: slotZ(0), rx: 0, s: 0, popped: false };
    cards[name] = c;
    return c;
  };
  const placeCard = (c) => {
    c.g.visible = c.s > 0.02;
    c.g.scale.setScalar(Math.max(0.02, c.s));
    c.g.position.set(c.x, c.y, c.z);
    c.g.rotation.x = c.rx;
  };

  // ── 还没建：整体半透明 + 虚线边
  const ghostify = (ghost) => {
    group.traverse((o) => {
      if (!o.isMesh || o.material.map) return;
      const u = o.userData;
      if (u.op0 === undefined) u.op0 = o.material.opacity;
      const a = ghost ? Math.min(u.op0, 0.4) : u.op0;
      const tr = a < 0.999;
      if (o.material.transparent !== tr) { o.material.transparent = tr; o.material.needsUpdate = true; }
      o.material.opacity = a;
      o.material.depthWrite = !tr;
      o.castShadow = !tr;
      const line = o.children.find((ch) => ch.isLineSegments && !ch.userData.dash);
      if (!line) return;
      if (ghost && !u.dash) {
        u.dash = new T.LineSegments(line.geometry, new T.LineDashedMaterial({ color: line.material.color.clone(), dashSize: 0.07, gapSize: 0.05 }));
        u.dash.userData.dash = true;
        u.dash.computeLineDistances();
        o.add(u.dash);
      }
      line.visible = !ghost;
      if (u.dash) u.dash.visible = ghost;
    });
  };

  const cur = { p: 0, e: 0 };
  const drawBar = () => {
    const p = Math.round(cur.p), e = Math.round(cur.e);
    cells.forEach((m, i) => {
      const k = i < p ? 'p' : i < p + e ? 'e' : '';
      m.visible = !!k;
      if (!k) return;
      K.paint(m, k === 'p' ? PROT : EVIC);
      m.scale.y = k === 'p' ? 1 : HE / HP;
    });
    lock.visible = cur.p >= 0.5;
    lock.position.set(X0 + P * cur.p / 2, BY + HP, BZ);
  };

  let seq = 0;
  function set(state, animate) {
    const st = state || {};
    const on = st.on !== false;
    const clampN = (v) => Math.max(0, Math.min(SLOTS, Math.round(+v || 0)));
    const prot = clampN(st.protected), evic = Math.min(clampN(st.evictable), SLOTS - prot);
    const pop = typeof st.pop === 'string' ? st.pop : '';
    const heap = (Array.isArray(st.heap) ? st.heap : []).map(String).filter((n) => n !== pop).slice(0, 3);
    const gen = ++seq;

    for (const p of plates) {
      const n = p.key === 'protected' ? prot : evic;
      for (const s of Object.values(p.silks)) s.visible = false;
      p.num(n).visible = true;
    }

    const names = new Set(heap);
    if (pop) names.add(pop);
    for (const n of names) if (!cards[n]) makeCard(n);
    const from = {}, to = {};
    for (const [n, c] of Object.entries(cards)) {
      from[n] = { x: c.x, y: c.y, z: c.z, rx: c.rx, s: c.s };
      const j = heap.indexOf(n);
      if (n === pop) to[n] = { x: POPX, y: POPY, z: POPZ, rx: 0.32, s: 1 };
      else if (j >= 0) to[n] = { x: HX, y: SY, z: slotZ(j), rx: 0, s: 1 };
      else to[n] = { ...from[n], s: 0 };
      const isPop = n === pop;
      K.paint(c.body, isPop ? SCHED : PAPER);
      c.txt.ink.visible = !isPop; c.txt.white.visible = isPop;
    }
    const p0 = cur.p, e0 = cur.e;
    const step = (k) => {
      if (gen !== seq) return;
      cur.p = p0 + (prot - p0) * k; cur.e = e0 + (evic - e0) * k;
      drawBar();
      for (const [n, c] of Object.entries(cards)) {
        const a = from[n], b = to[n];
        c.x = a.x + (b.x - a.x) * k; c.y = a.y + (b.y - a.y) * k + (b.rx > a.rx ? Math.sin(Math.PI * k) * 0.25 : 0);
        c.z = a.z + (b.z - a.z) * k; c.rx = a.rx + (b.rx - a.rx) * k; c.s = a.s + (b.s - a.s) * k;
        placeCard(c);
      }
    };
    if (animate) K.tween(500, step); else step(1);
    ghostify(!on);
  }
  set({}, false);

  const legend = [
    { at: [cx(20), BY + HE, BZ],
      title: '两本账',
      text: '【假设】共 32 个槽。树里的 token 分两本账：被锁的、没锁的。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 592, 593] },
    { at: [plates[0].x, BASE + PH, FZ - 0.25],
      title: '上锁才挪账',
      text: '锁沿路径到根逐个加 1，0 变 1 时 token 挪进 protected。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 309, 321] },
    { at: [plates[1].x, BASE + PH, FZ + 0.25],
      title: '解锁挪回',
      text: '锁数从 1 降到 0 时挪回 evictable；逐出只从没锁的叶子下手。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 363, 369] },
    { at: [HX, SY, slotZ(1)],
      title: '小顶堆',
      text: '槽不够时，把无锁叶子按访问先后建堆，弹出最旧的删掉，够用就停。',
      ref: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 192, 200] },
  ];

  return { group, top: BASE, stand: [w / 2 - 0.45, -d / 2 + 0.42], set, legend };
}
