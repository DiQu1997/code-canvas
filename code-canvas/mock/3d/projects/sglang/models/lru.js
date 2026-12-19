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

// ───────────────────────── 进入内部：锁怎么沿路径计数、两本账什么时候挪、显存不够时删谁 ─────────────────────────
//
// 画面从后到前：
//   ① 后半：前缀树。左头圆墩 = 根；一张卡 = 一个节点（名条 + 节点里几个 token；槽号；访问先后名次；右端挂锁上印 lock_ref）。
//      三条车道：后道 = 根 / 共享段 / A 的两段，中道 = B，前道 = C。卡外一圈框 = 这个节点在"可逐出叶子"集合里。
//      右侧一列 = 逐出时临时建的小顶堆（最旧在顶），下面是"弹出"的位置。
//   ② 中间一排小牌：一个节点 lock_ref 的逐次变化（哪一下挪了账）。
//   ③ 32 格的条【假设：池子 32 个槽】：从左起浅绿 = evictable，深绿 = protected，白 = 请求手里（已分给在跑的请求、还没进树），
//      橙 = 待还（刚逐出、还没交给分配器），虚线 = 空闲。
//   ④ free_pages 一排（只在逐出那段出现）。
//   ⑤ 左前方：局部变量；右前方：函数牌 + Scheduler 主线程的小人。
//
// 部件 → 源码（路径从仓库根写起；srt/ = python/sglang/srt/）
//   节点卡上的挂锁数字      component_data[FULL].lock_ref                              srt/mem_cache/unified_cache/components/full.py:304-321, 358-370
//   根的挂锁恒为 1          root_node 的 lock_ref = 1，加锁 / 解锁走到根就停           srt/mem_cache/unified_cache/unified_tree_core.py:584-590；full.py:309, 358
//   名次"最旧 / 第 n 旧"     last_access_time：进程级计数器，只看先后                    unified_tree_core.py:134, 186-187；srt/mem_cache/evict_policy.py:17-19
//   32 格的条两段           component_protected_size_ / component_evictable_size_       unified_tree_core.py:592-593；full.py:314-318, 363-366, 173
//   卡外一圈框              evictable_device_leaves（无锁、没有带 K/V 的孩子、不是根）  unified_tree_core.py:1806-1811, 2699-2715
//   右侧一列                _evict_device_heap：heapify / heappop / 父节点推进堆        full.py:192-232
//   free_pages 一排         TokenToKVPoolAllocator：从头拿、还到尾                     srt/mem_cache/allocator/token.py:54-75
//   request_cnt / walk_quota / tracker  一趟逐出的缺口、上限、已逐出                    srt/mem_cache/unified_radix_cache.py:1035-1056, 1439-1470, 1592-1593
//   蓝色小人                Scheduler 进程的主线程：准入、分配、checkpoint / release 都在它的循环里
//
// 颜色按 model-spec 第十一节。本场景另有约定：节点名条用请求的身份色（A 洋红、B 紫、C 棕，共享段灰）；条的深绿 / 浅绿是两本账。
// 数据：story.md 第 7.4、7.5 节；锁和账的逐次变化照 .review/check/r3_out_lru.txt、r3_out_same32.txt（重跑 r3_lru_scene.py 输出逐字相同），
// 24 槽的两步【假设】照 r3_out_seq24.txt（C 第 4 次 decode 那一趟）。最后一步【假设】（轮 17 要 9 个而不是 2 个）用同一套装置
// （r3_tree_timeline / r3_common）走到轮 17 开头，再调 tree_cache.evict_for_alloc(KVDemand(full_tokens=9)) 实跑：堆 [N_A_out] → 弹出、
// 还 11–17 → 空闲 8 < 9 → N_A_tail 推进堆 → 弹出、还 9、10 → 空闲 10 ≥ 9 停；free_pages = [32, 11..17, 9, 10]，evictable 0 / protected 12。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const LGREY = '#e9ecef', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8', GREY = LMETAL, IRON = METAL;
  const PROT = K.shade(color, 0.6), EVIC = K.shade(color, 1.55), FNC = K.shade(color, 1.65), LINEC = K.shade(color, 0.5);

  // ── 尺寸
  const SW = 25.6, SD = 16.6, FT = 0.12, PT = FT + 0.06;
  const ZA = -6.2, ZB = -3.4, ZC = -0.6, CD = 1.9, CW = 5.0, LKW = 1.62;   // 三条车道；卡的深、宽；卡右端挂锁占的宽
  const LANE = { A: ZA, B: ZB, C: ZC };
  const COLX = [null, -7.9, -2.3, 3.3], XR = -11.7;                  // 三列卡的中心；根
  const HX = 8.8, HW = 3.8, HZ = [-6.2, -5.1, -4.0], PZ = [-1.9, -0.85];   // 堆：一列；弹出的位置
  const ZQ = 1.0, ZL = 2.05, ZBAR = 3.1, ZF = 4.35, VZ0 = -3.55, VDZ = 0.92;
  const XB0 = -10.2, BP = 0.52, XF0 = -10.0, FP = 0.8, XQ0 = -9.6;

  // ── 节点（树节点的名字照 story 开头；槽号照 r3_out_same32.txt）
  const ND = {
    NA: { x0: COLX[1] - CW / 2, x1: COLX[2] + CW / 2, lane: 'A', name: 'N_A · 10 个', slots: '槽 1–10', who: 'A' },
    NS: { col: 1, lane: 'A', name: 'N_shared · 8 个', slots: '槽 1–8', who: 'S' },
    NT: { col: 2, lane: 'A', name: 'N_A_tail · 2 个', slots: '槽 9、10', who: 'A' },
    NAO: { col: 3, lane: 'A', name: 'N_A_out · 7 个', slots: '槽 11–17', who: 'A' },
    NB: { col: 2, lane: 'B', name: 'N_B · 2 个', slots: '槽 18、19', who: 'B' },
    NC: { col: 2, lane: 'C', name: 'N_C · 2 个', slots: '槽 20、21', who: 'C' },
    NBO: { col: 3, lane: 'B', name: 'N_B_out · 7 个', slots: '槽 22, 24 … 12', who: 'B' },
    NCO: { col: 3, lane: 'C', name: 'N_C_out · 7 个', slots: '槽 23, 25 … 13', who: 'C' },
  };
  for (const n of Object.values(ND)) if (n.col) { n.x0 = COLX[n.col] - CW / 2; n.x1 = COLX[n.col] + CW / 2; }
  const CNT = { NA: 10, NS: 8, NT: 2, NAO: 7, NB: 2, NC: 2, NBO: 7, NCO: 7 };
  const SHORT = { NA: 'N_A', NS: 'N_shared', NT: 'N_A_tail', NAO: 'N_A_out', NB: 'N_B', NC: 'N_C', NBO: 'N_B_out', NCO: 'N_C_out' };
  const idc = (who) => (who === 'S' ? GREY : ID[who]);
  const parentOf = (id, has) => ({ NA: 'root', NS: 'root', NT: 'NS', NAO: has.NA ? 'NA' : 'NT', NB: 'NS', NC: 'NS', NBO: 'NB', NCO: 'NC' })[id];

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
    return noShadow(g);
  }
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY, ink: DGREY });
  function frame(w, d, col, t = 0.1) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, col, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  // 变量名牌：套环（平时浅灰，这一步动了就是橙）+ 深灰白字的牌
  function tag(text, col) {
    const w = tw(text) * 1.2, d = 0.62, g = new THREE.Group();
    g.add(K.box(w + 0.14, 0.05, d + 0.14, col, 0.06), K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    return noShadow(g);
  }
  function line(pts, col = LINEC) {
    const g = new THREE.Group(), [x0, z0] = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], lx = Math.abs(b[0] - a[0]), lz = Math.abs(b[1] - a[1]);
      if (lx + lz < 0.01) continue;
      g.add(K.at(K.box(Math.max(lx, 0.12), 0.06, Math.max(lz, 0.12), col, 0.01, { edges: false }), (a[0] + b[0]) / 2 - x0, 0, (a[1] + b[1]) / 2 - z0));
    }
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 挂锁：锁身印 lock_ref 的数；数是 0 时锁梁抬起（开着）
  function padlock(n, col) {
    const g = new THREE.Group();
    g.add(K.box(1.42, 0.14, 1.4, col, 0.08));
    const sh = K.solid(new THREE.TorusGeometry(0.3, 0.07, 8, 18, Math.PI), IRON, { edges: false });
    sh.position.set(0, 0.14 + (n > 0 ? 0 : 0.2), -0.52);
    g.add(sh);
    g.add(K.at(K.silk(String(n), 1.3, 1.1, { ink: K.inkOn(col) }), 0, 0.152, 0.08));
    return noShadow(g);
  }
  const rankText = (r) => (r === 1 ? '最旧' : `第 ${r} 旧`);
  const BAR_ORDER = ['e', 'p', 'h', 'x', 'f'];
  const BAR_NAME = { e: 'evictable', p: 'protected', h: '请求手里', x: '待还', f: '空闲' };

  // ── 常驻：地板、根（根的锁恒为 1）
  group.add(K.box(SW, FT, SD, K.shade(color, 1.85), 0.2));
  { const r = K.at(K.cyl(0.5, 0.4, GREY, { seg: 28 }), XR, FT, ZA); r.castShadow = false; group.add(r);
    group.add(K.at(K.silk('根', 0.7, 0.6, { ink: INK }), XR, FT + 0.412, ZA)); }

  // ── 状态 → 画面（字段都可省）
  //   tree [节点 id]   ghost [id] 刚被逐出的（虚线）   lk {id: lock_ref}   lkHot [id]   rank {id: 名次}   rankHot 1
  //   hotNode [id] 橙框   leaf {id: 'hot'|'on'} 可逐出叶子的一圈框   chk {id: 结果}   slotsAlt {id: 槽号字}   rootHot 1
  //   ptr [[名字, id|'root', 动了]]   seq { name, chips: [[字, 'hot'|'trail'|'']] }
  //   bar { p, e, pool, hot: [段, 'start'|'end', 格数], lbl: ['p'|'e'] }   free { tiles, hot }
  //   heap { rows: [[id, 'hot'|'']], pop: [[id, 'hot'|'']], empty: 1 }   vars   fn   vd { t, x, z, w }   hypo 横幅字
  function build(s, W) {
    const has = Object.fromEntries((s.tree || []).map((id) => [id, 1]));
    const lk = s.lk || {}, lkHot = new Set(s.lkHot || []), rank = s.rank || {}, hotN = new Set(s.hotNode || []), leaf = s.leaf || {}, chk = s.chk || {};
    // 根的锁
    W(`root.lk|${s.rootHot ? 1 : 0}`, () => padlock(1, s.rootHot ? HOT : PAPER), [XR, PT, ZA + 1.45]);
    if (s.rootTag) W('root.lkT', () => tag('lock_ref', GREY), [XR + 2.15, PT, ZA + 1.5]);
    // 节点
    for (const id of s.tree || []) {
      const n = ND[id], z = LANE[n.lane], w = n.x1 - n.x0, cx = (n.x0 + n.x1) / 2, c = idc(n.who);
      W(`${id}.card|${w}|${n.lane}`, () => noShadow(K.box(w, 0.06, CD, n.who === 'S' ? LGREY : K.shade(c, 1.6), 0.1)), [cx, FT, z]);
      const sx0 = n.x0 + 0.08, sx1 = n.x1 - LKW;
      W(`${id}.name|${n.name}|${w}`, () => plate(n.name, sx1 - sx0, 0.8, c, { h: 0.08 }), [(sx0 + sx1) / 2, PT, z - 0.45]);
      const slots = (s.slotsAlt || {})[id] || n.slots, rx1 = sx1, rx0 = rank[id] ? rx1 - 1.3 : rx1;
      W(`${id}.slots|${slots}|${w}|${rx0.toFixed(2)}`, () => plate(slots, rx0 - 0.06 - sx0, 0.74, PAPER, { h: 0.06 }), [(sx0 + rx0 - 0.06) / 2, PT, z + 0.47]);
      if (rank[id]) W(`${id}.rank|${rank[id]}|${s.rankHot ? 1 : 0}`, () => plate(rankText(rank[id]), 1.3, 0.74, s.rankHot ? HOT : '#fff3bf', { h: 0.08 }), [rx1 - 0.65, PT, z + 0.47]);
      W(`${id}.lk|${lk[id] ?? 0}|${lkHot.has(id) ? 1 : 0}`, () => padlock(lk[id] ?? 0, lkHot.has(id) ? HOT : PAPER), [n.x1 - LKW / 2 + 0.02, PT, z + 0.08]);
      if ((s.lkHot || [])[0] === id) W(`${id}.lkT`, () => tag('lock_ref', GREY), [n.x1 - LKW / 2 - 0.3, PT - 0.04, z - CD / 2 - 0.46]);
      if (hotN.has(id)) W(`${id}.hot|${w}`, () => frame(w + 0.16, CD + 0.16, HOT), [cx, FT + 0.02, z]);
      if (leaf[id]) W(`${id}.leaf|${leaf[id]}|${w}`, () => frame(w + 0.4, CD + 0.36, leaf[id] === 'hot' ? HOT : LINEC, 0.12), [cx, FT + 0.01, z]);
      if (chk[id]) W(`${id}.chk|${chk[id]}`, () => plate(chk[id], w - LKW - 0.1, 0.8, INK, { h: 0.08 }), [n.x0 + (w - LKW) / 2 + 0.02, PT + 0.1, z + 0.47]);
      // 连到父节点
      const p = parentOf(id, has);
      if (p === 'root') W(`edge|${id}`, () => line([[XR + 0.5, ZA], [n.x0, ZA]]), [XR + 0.5, FT + 0.005, ZA]);
      else if (has[p]) {
        const q = ND[p], xm = (q.x1 + n.x0) / 2, pz = LANE[q.lane];
        W(`edge|${id}|${p}`, () => line([[q.x1, pz], [xm, pz], [xm, z], [n.x0, z]]), [q.x1, FT + 0.005, pz]);
      }
    }
    for (const g of s.ghost || []) {
      const [id, st] = [].concat(g), n = ND[id], w = n.x1 - n.x0, t2 = `${n.slots} ${st || '已还'}`;
      W(`${id}.ghost|${t2}`, () => ghost([`${SHORT[id]} · 已逐出`, t2], w, CD), [(n.x0 + n.x1) / 2, FT, LANE[n.lane]]);
    }
    // 指针名牌：贴在节点卡后沿
    for (const [name, id, mv] of s.ptr || []) {
      const p = id === 'root' ? [XR + 0.2, PT - 0.04, ZA - 1.3] : [ND[id].x0 + tw(name) * 0.6 + 0.2, PT - 0.04, LANE[ND[id].lane] - CD / 2 - 0.46];
      W(`ptr|${name}|${mv ? 1 : 0}`, () => tag(name, mv ? HOT : GREY), p);
    }
    // lock_ref 的逐次变化
    if (s.seq) {
      W(`seqN|${s.seq.name}`, () => plate(s.seq.name, tw(s.seq.name), 0.66, NAME, { h: 0.06 }), [XQ0 - 0.2 - tw(s.seq.name) / 2, PT, ZQ]);
      let x = XQ0;
      s.seq.chips.forEach(([t, mode], i) => {
        const w = tw(t) * 1.15 + 0.1, c = mode === 'hot' ? HOT : mode === 'trail' ? TRAIL : PAPER;
        W(`seq${i}|${t}|${c}`, () => plate(t, w, 0.76, c, { h: 0.08 }), [x + w / 2, PT, ZQ]);
        x += w + 0.22;
      });
    }
    // 32 格的条：从左到右 evictable | protected | 请求手里（已分给在跑的请求、还没进树）| 待还 | 空闲
    if (s.bar) {
      const b = s.bar, pool = b.pool || 32, [hs, hside, hn] = b.hot || [];
      W(`barN|${pool}`, () => plate([`${pool} 个槽`, '【假设】'], 2.1, 1.2, PAPER, { h: 0.06, dash: pool === 32 ? null : INK }), [XB0 - 1.35, PT, ZBAR]);
      const n = { e: b.e, p: b.p, h: b.h || 0, x: b.x || 0 };
      n.f = pool - n.e - n.p - n.h - n.x;
      const st = {}, en = {};
      let acc = 0;
      for (const k of BAR_ORDER) { st[k] = acc; acc += n[k]; en[k] = acc; }
      const seg = (i) => BAR_ORDER.find((k) => i < en[k]);
      for (let i = 0; i < 32; i++) {
        const x = XB0 + i * BP + BP / 2;
        if (i >= pool) { W(`cell${i}|none`, () => noShadow(new THREE.Group()), [x, FT, ZBAR]); continue; }
        const k = seg(i), hot = k === hs && (hside === 'end' ? i >= en[k] - hn : i < st[k] + hn);
        if (k === 'f' && !hot) { W(`cell${i}|f`, () => ghost('', BP - 0.06, 0.8), [x, FT, ZBAR]); continue; }
        const c = hot || k === 'x' ? HOT : k === 'p' ? PROT : k === 'e' ? EVIC : PAPER, h = k === 'p' ? 0.34 : k === 'e' ? 0.22 : 0.12;
        W(`cell${i}|${c}|${h}`, () => noShadow(K.box(BP - 0.06, h, 0.8, c, 0.03)), [x, FT, ZBAR]);
      }
      // 各段的标签：放在各段中点上方，从左到右不重叠；个数为 0 的段不标
      const lbl = new Set(b.lbl || []);
      let xr = XB0 - 0.4;
      for (const k of BAR_ORDER) {
        const v = n[k];
        if (!v && (k === 'h' || k === 'x')) continue;
        const mid = XB0 + (st[k] + en[k]) / 2 * BP;
        if (k !== 'e' && k !== 'p') {
          const t = `${BAR_NAME[k]} ${v}`, w = tw(t) * 1.2;
          const x = Math.max(mid, xr + w / 2 + 0.2);
          W(`lbl.${k}|${t}`, () => plate(t, w, 0.7, k === 'x' ? HOT : PAPER, { h: 0.06 }), [x, PT, ZL]);
          xr = x + w / 2;
          continue;
        }
        const wn = tw(BAR_NAME[k]) * 1.2, wv = 1.0, wt = wn + wv + 0.08;
        const x = Math.max(mid, xr + wt / 2 + 0.2);
        W(`lbl.${k}n`, () => plate(BAR_NAME[k], wn, 0.7, NAME, { h: 0.06 }), [x - wt / 2 + wn / 2, PT, ZL]);
        const c = lbl.has(k) ? HOT : PAPER;
        W(`lbl.${k}v|${v}|${c}`, () => plate(String(v), wv, 0.7, c, { h: 0.1 }), [x + wt / 2 - wv / 2, PT, ZL]);
        xr = x + wt / 2;
      }
    }
    // free_pages
    if (s.free) {
      const hot = new Set(s.free.hot || []);
      W('freeN', () => plate('free_pages', tw('free_pages') * 1.2, 0.7, NAME, { h: 0.06 }), [XF0 - 0.25 - tw('free_pages') * 0.6, PT, ZF]);
      s.free.tiles.forEach((t, i) => {
        const c = hot.has(t) ? HOT : PAPER;
        W(`free${i}|${t}|${c}`, () => plate(String(t), FP - 0.08, 0.76, c, { h: 0.08 }), [XF0 + i * FP + FP / 2, PT, ZF]);
      });
      if (!s.free.tiles.length) W('free.empty', () => ghost('（空）', 1.6, 0.62), [XF0 + 0.8, PT, ZF]);
    }
    // 堆
    if (s.heap) {
      const h = s.heap;
      W('heapN', () => plate(['_evict_device_heap', '小顶堆 · 最旧在顶'], HW, 1.2, NAME, { h: 0.06 }), [HX, PT, -7.45]);
      const card = (id, mode, t) => plate(`${SHORT[id]} · ${t}`, HW - 0.2, 0.86, mode === 'hot' ? HOT : PAPER, { h: 0.1 });
      (h.rows || []).forEach(([id, mode], i) => W(`heap${i}|${id}|${mode}|${h.rk[id]}`, () => card(id, mode, rankText(h.rk[id])), [HX, PT, HZ[i]]));
      if (!(h.rows || []).length) W('heap.empty', () => ghost('（空）', HW - 0.2, 0.86), [HX, PT, HZ[0]]);
      if ((h.pop || []).length) {
        W('popN', () => plate('弹出（x）', 2.0, 0.66, NAME, { h: 0.06 }), [HX - HW / 2 + 1.0, PT, -2.85]);
        // 弹出的卡：刚弹出（橙）时印名次，之后印它有几个 token
        h.pop.forEach(([id, mode], i) => {
          const t = mode === 'hot' && h.rk[id] ? rankText(h.rk[id]) : `${CNT[id]} 个 token`;
          W(`pop${i}|${id}|${mode}|${t}`, () => card(id, mode, t), [HX, PT, PZ[i]]);
        });
      }
    }
    if (s.vd) W(`vd|${s.vd.t.join('|')}`, () => plate(s.vd.t, s.vd.w, (s.vd.lh || 0.66) * s.vd.t.length + 0.14, INK, { h: 0.08 }), [s.vd.x, PT + (s.vd.y || 0), s.vd.z]);
    // 局部变量：放在右侧第三列 B、C 两道的空位上（逐出那段这里没有节点）
    (s.vars || []).forEach(([name, val, mode], i) => {
      const z = VZ0 + i * VDZ, c = mode === 'hot' ? HOT : mode === 'gold' ? GOLD : PAPER;
      W(`vn${i}|${name}`, () => plate(name, 3.4, 0.76, NAME, { h: 0.06 }), [2.0, PT, z]);
      W(`vv${i}|${val}|${c}`, () => plate(val, 3.2, 0.76, c, { h: 0.1 }), [5.4, PT, z]);
    });
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.0, 1.5, FNC, { h: 0.1 }), [-7.9, PT, -1.9]);
      W('man', () => person(MAN), [-11.6, PT, -2.1]);
      W('manTag', () => plate('Scheduler 主线程', 2.9, 0.62, NAME, { h: 0.05 }), [-11.2, PT, -0.8]);
    }
    if (s.hypo) {
      W(`hypo|${s.hypo}`, () => plate(s.hypo, 14.0, 0.8, PAPER, { h: 0.06, dash: INK }), [-1.2, PT, -7.85]);
      W('hypoFrame', () => dashRect(SW - 0.3, SD - 0.3, INK, 0.08), [0, FT + 0.01, 0]);
    }
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p) => wanted.set(key, { make, p }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice() };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key), s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 锚点
  const cardAt = (id) => [(ND[id].x0 + ND[id].x1) / 2 - 0.8, PT + 0.1, LANE[ND[id].lane] - 0.45];
  const lockAt = (id) => [ND[id].x1 - LKW / 2, PT + 0.16, LANE[ND[id].lane] + 0.08];
  const rankAt = (id) => [ND[id].x1 - LKW - 0.65, PT + 0.1, LANE[ND[id].lane] + 0.47];
  const chkAt = (id) => [ND[id].x0 + (ND[id].x1 - ND[id].x0 - LKW) / 2, PT + 0.2, LANE[ND[id].lane] + 0.47];
  const rootLock = [XR, PT + 0.16, ZA + 1.45];
  const cellAt = (i) => [XB0 + i * BP + BP / 2, FT + 0.3, ZBAR];
  const freeAt = (i) => [XF0 + i * FP + FP / 2, PT + 0.1, ZF];
  const seqAt = (x) => [x, PT + 0.1, ZQ];
  const varAt = (i) => [5.4, PT + 0.1, VZ0 + i * VDZ];
  const heapAt = (i) => [HX, PT + 0.12, HZ[i]];
  const popAt = (i) => [HX, PT + 0.12, PZ[i]];
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.0];
  // 常用的镜头
  const V_TREE = V(-12.7, -7.9, 6.0, 3.6);           // 树 + 次序 + 条
  const V_LOCK = V(-12.7, -7.9, 0.4, 3.6);           // 左半树（N_shared 那一段）+ 次序 + 条
  const V_EV = V(-12.7, -7.9, 10.8, 4.9);            // 逐出：树 + 堆 + 条 + free_pages
  const V_LOW = V(-12.8, 1.5, 5.0, 7.9);            // 条 + free_pages + 变量 + 函数牌

  // ── 每一步的数据
  const T_A9 = ['NA', 'NAO'], T_B1 = ['NS', 'NT', 'NAO'], T_B2 = ['NS', 'NT', 'NAO', 'NB', 'NC'], T_B7 = ['NS', 'NT', 'NB', 'NC'];
  const L_B1 = (ns) => ({ NS: ns, NT: 0, NAO: 0 });
  const L_B2 = { NS: 2, NT: 0, NAO: 0, NB: 1, NC: 1 };
  const R_B2 = { NAO: 1, NT: 2, NB: 3, NS: 4, NC: 5 };
  const R_S24 = { NT: 1, NBO: 2, NB: 3, NS: 4, NC: 5 };
  const fnB1 = (f) => [f, '轮 11 · 准入'];
  const fnB7 = (f) => [f, '轮 17 · 给 decode 拿槽'];
  const qB = (k) => {   // B 进临时锁 / 提交 / 退出临时锁，前 k 下
    const c = [['B 临时锁 0→1 · 挪 8'], ['B 提交 1→2 · 不挪'], ['B 退出临时锁 2→1 · 不挪']].slice(0, k);
    return c.map(([t], i) => [t, i === k - 1 ? 'hot' : 'trail']);
  };
  const SEQ = (chips) => ({ name: 'N_shared.lock_ref', chips });
  const FREE_B7 = [32, 11, 12, 13, 14, 15, 16, 17];
  const RG = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const LV = 'lv · 上一个被逐出的';
  const TRK = 'tracker · 已逐出';
  const S24 = ['NS', 'NT', 'NB', 'NC', 'NBO'], L_S24 = { NS: 1, NT: 0, NB: 0, NC: 1, NBO: 0 };
  const SLOT24 = { NC: '槽 13、14', NBO: '槽 20 … 24, 11, 12' };
  const HYPO24 = '假设：池子只有 24 个槽（其余照全局示例）';
  const HYPO9 = '假设：轮 17 一次要 9 个槽（其余照真实的轮 17）';

  const steps = [
    { title: 'A 结束后：树和两本账',
      text: '轮 9，A 生成完 8 个 token、放掉了锁【假设：输出内容是示例】。树里两个节点：N_A（A 的 10 个提示 token，槽 1–10）和它下面的 N_A_out（A 的前 7 个输出，槽 11–17；第 8 个没算过 K/V，不进树）。树里的 token 记两本账：没锁、可以删的记 evictable，锁住、不能删的记 protected；现在是 17 / 0（下文都按这个顺序写）。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 592, 593],
      view: V_TREE,
      state: { tree: T_A9, lk: { NA: 0, NAO: 0 }, rank: { NAO: 1, NA: 2 }, rootTag: 1, bar: { e: 17, p: 0 }, fn: ['release_kv_cache(A)', '轮 9 · A 结束'] },
      notes: [
        { at: lockAt('NAO'), title: '挂锁上的数 = lock_ref', text: '锁不是开关，是计数：每条在跑的请求把自己那条路径（从它的节点一直到根）上的节点各 +1。0 = 没人锁（锁梁抬起）。' },
        { at: cellAt(8), title: '32 格的条', text: '槽 = KV 池里放一个 token 的 K/V 的位置；池子 32 个槽【假设】，真实 H100 上是几十万个。从左起：浅绿 = evictable，深绿 = protected，白 = 已分给在跑的请求、还没进树，虚线 = 空闲。新节点一建好，它的 token 先记进 evictable（unified_tree_core.py:1767-1769）。' },
        { at: [XR, PT + 0.42, ZA], title: '根和名条', text: '根不存 token，它的锁开机就设成 1（第 590 行）。节点名条是请求的身份色、名字里带请求字母，共享段灰。' },
      ] },
    { title: '名次牌：N_A_out 比 N_A 旧',
      text: 'A 结束时 release 把它有 K/V 的 17 个 token 整条交给树：前 10 个（提示）轮 2 那次 checkpoint（把算好 K/V 的 token 存进树）就进了树，走过去对上、不重复记；新增的只有 7 个输出那片叶子 N_A_out。接着沿提示再插一次（这几行），又走了一遍 N_A、刷新了它的先后，所以 N_A_out 比 N_A 旧。',
      code: ['python/sglang/srt/mem_cache/unified_radix_cache.py', 2018, 2031],
      view: V(-12.7, -7.9, 6.0, -4.2),
      state: { tree: T_A9, lk: { NA: 0, NAO: 0 }, rank: { NAO: 1, NA: 2 }, rankHot: 1, hotNode: ['NA'], bar: { e: 17, p: 0 }, fn: ['insert(A 的提示)', '轮 9 · 在提示边界再插一次'] },
      notes: [
        { at: rankAt('NAO'), title: '名次 = 访问先后', text: '每个节点记着 last_access_time：一个进程级的计数器，数值随实现和调用次数变，只有先后有意义，所以这里只印名次。"最旧" = 最久没被访问。' },
        { at: cardAt('NA'), title: '再插一次提示', text: '这几行开头的注释说用意是在提示边界把节点切开，好让逐出能只删输出、留下提示。A 的提示正好 10 个、边界上本来就是两个节点，这一下只走一遍 N_A。' },
      ] },
    { title: '轮 11：B 要价算完，进临时锁',
      text: '轮 11，B、C 同一轮到达。B 匹配时把 N_A 劈成 N_shared（三条请求共享的前 8 个 token，槽 1–8）和 N_A_tail（A 独有的 France is，槽 9、10），命中到 N_shared（B.last_node）。准入时先在锁外算好 B 的要价，再用 with 把这条路径临时锁上（这几行；进 with 块加锁，出块时自动解），余额在锁里算。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1310, 1312],
      view: V_LOCK,
      state: { tree: T_B1, lk: L_B1(0), bar: { e: 17, p: 0 }, ptr: [['B.last_node', 'NS', 1]], fn: fnB1('with _lock_node(B.last_node)') },
      notes: [
        { at: cardAt('NS'), title: 'N_shared：槽 1–8', text: 'A、B、C 三条共有的 8 个 token（Answer in one word. The capital of）。' },
        { at: cellAt(12), title: '还是 17 / 0', text: '劈开只切槽号（怎么劈见"前缀树"零件），三个节点都没锁，17 个仍全在 evictable。临时锁的用意（第 1310 行注释）：让这段前缀不算进"可逐出"的余额。' },
      ] },
    { title: 'N_shared 0 → 1 挪账，到根停',
      text: 'lock 从 B.last_node 出发往根走，cur 指着当前节点。cur = N_shared：它的 lock_ref 原来是 0，于是先把它的 8 个 token 从 evictable 挪到 protected（17 / 0 → 9 / 8），再加到 1。然后 cur 上到根，循环条件"cur 不是根"不成立，停：根从不加减锁。只有"原来是 0"的节点才挪账；路径更长时，路径上每个节点各 +1，其中原来是 0 的各挪自己的 token 数。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 309, 321],
      view: V_LOCK,
      state: { tree: T_B1, lk: L_B1(1), lkHot: ['NS'], bar: { e: 9, p: 8, hot: ['p', 'start', 8], lbl: ['e', 'p'] }, ptr: [['cur', 'root', 1]], rootTag: 1, seq: SEQ(qB(1)), fn: fnB1('acquire_component_lock') },
      notes: [
        { at: lockAt('NS'), title: 'lock_ref 0 → 1', text: '橙 = 这一步写的。' },
        { at: cellAt(12), title: '8 格挪进 protected', text: '条上橙色的 8 格：N_shared 的 8 个 token 换了账本。账只记个数，槽和 K/V 都没动。' },
        { at: rootLock, title: '到根停', text: '加锁、解锁的循环都在根前停下（full.py:309、358）；根的 1 是开机时设的（unified_tree_core.py:590）。' },
      ] },
    { title: 'B 提交：1 → 2，不挪',
      text: '余额够、放行，就在 with 里面提交：req.lock = lock(B.last_node)，同一条路径再加一次。N_shared 1 → 2。这回 lock_ref 原来是 1、不是 0，账不动，仍是 9 / 8。req.lock 记下这把锁，之后靠它解。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1666, 1667],
      view: V_LOCK,
      state: { tree: T_B1, lk: L_B1(2), lkHot: ['NS'], bar: { e: 9, p: 8 }, seq: SEQ(qB(2)), fn: fnB1('_commit_prefill_admission(B)'),
        vd: { t: ['lock_ref 原来是 1', '不是 0 → 只 +1，不挪账'], x: -2.3, z: -3.4, w: 4.6 } },
      notes: [
        { at: lockAt('NS'), title: '1 → 2', text: '提交在临时锁的 with 里面做（prefill_admission.py:1312、1472），所以这时临时锁还在。' },
        { at: [-2.3, PT + 0.1, -3.4], title: '比较', text: '墨色牌 = 一次比较的结果，用完就收。' },
      ] },
    { title: '退出临时锁：2 → 1，不挪',
      text: 'with 块结束，finally 里解掉临时锁：从 N_shared 往根走，每个节点 −1。只有"减之前是 1"、也就是这一下要降到 0 的节点才把 token 挪回 evictable；N_shared 是 2 → 1，不挪。B 的准入走完：N_shared 留着 B 提交的那一把，lock_ref 1，账 9 / 8。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 358, 367],
      view: V_LOCK,
      state: { tree: T_B1, lk: L_B1(1), lkHot: ['NS'], bar: { e: 9, p: 8 }, seq: SEQ(qB(3)), fn: fnB1('退出 with → unlock'),
        vd: { t: ['lock_ref 原来是 2', '不是 1 → 只 −1，不挪账'], x: -2.3, z: -3.4, w: 4.6 } },
      notes: [
        { at: seqAt(XQ0 + 9.5), title: 'B 的三下', text: '0→1（挪 8）、1→2、2→1：只有第一下挪了账。' },
        { at: lockAt('NS'), title: '要是没放行', text: '解临时锁写在 finally 里（prefill_admission.py:1137-1142），放不放行都会解。B 若被拒，就没有提交那一下，N_shared 会 1 → 0，8 个挪回 evictable，账回到 17 / 0。' },
      ] },
    { title: 'C 照此三下：1→2→3→2',
      text: '接着轮到 C，C 也命中到 N_shared，照 B 的做法走同样三下：临时锁 1 → 2、提交 2 → 3、退出临时锁 3 → 2。三下都不是 0 ↔ 1，账一下都没动。轮 11 结束：N_shared 的 lock_ref 是 2（B、C 各一把），账 9 / 8；中间出现过一个瞬时的 3。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1137, 1142],
      view: V(-12.7, -7.9, 10.4, 3.6),
      state: { tree: T_B1, lk: L_B1(2), lkHot: ['NS'], bar: { e: 9, p: 8 }, fn: ['with _lock_node(C.last_node)', '轮 11 · 紧接着给 C 准入'],
        seq: SEQ([...qB(3).map(([t]) => [t, 'trail']), ['C 临时锁 1→2', 'hot'], ['C 提交 2→3', 'hot'], ['C 退出 3→2', 'hot']]) },
      notes: [
        { at: seqAt(XQ0 + 17.0), title: 'C 的三下都不挪', text: '中间那个 3 只存在于 C 提交到退出临时锁之间。' },
        { at: lockAt('NS'), title: 'lock_ref = 2', text: 'B、C 各持有一把：计数，不是开关。' },
      ] },
    { title: '轮 12：B 插进树，新叶先记 evictable',
      text: '轮 12，B、C 的 prefill 算完，各自 checkpoint：把刚算好 K/V 的 token 插进树（怎么插见"前缀树"零件）。先看 B：长出新叶 N_B（槽 18、19，B 的 Japan is）。新节点一建好，它的 2 个 token 先记进 evictable：9 / 8 → 11 / 8。此刻 N_B 还没被锁，B 的锁还挂在 N_shared 上。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 1765, 1769],
      view: V_LOCK,
      state: { tree: ['NS', 'NT', 'NAO', 'NB'], lk: { NS: 2, NT: 0, NAO: 0, NB: 0 }, hotNode: ['NB'], bar: { e: 11, p: 8, h: 4, hot: ['e', 'end', 2], lbl: ['e'] }, fn: ['checkpoint(B) → insert', '轮 12 · prefill 算完'] },
      notes: [
        { at: cardAt('NB'), title: 'N_B：槽 18、19', text: 'B 在这次 prefill 里新算的位置 8、9（从 0 数）。' },
        { at: cellAt(10), title: 'evictable +2', text: '条上橙色的 2 格：原来在 B 手里、还没进树，现在进了树、记 evictable。' },
        { at: cellAt(21), title: '请求手里 4', text: 'C 的槽 20、21（还没插进树），加上这一轮先给 B、C 拿好的下一步的槽 22、23。' },
      ] },
    { title: '换锁①：先解旧锁',
      text: '插完要把 B 的锁从 N_shared 换到新叶 N_B，次序是先解、后锁。先 unlock(req.lock)：解的是 B 准入时锁的那条路径，N_shared 2 → 1。减之前是 2、不是 1，账不动，仍是 11 / 8。',
      code: ['python/sglang/srt/mem_cache/unified_radix_cache.py', 2060, 2060],
      view: V_LOCK,
      state: { tree: ['NS', 'NT', 'NAO', 'NB'], lk: { NS: 1, NT: 0, NAO: 0, NB: 0 }, lkHot: ['NS'], bar: { e: 11, p: 8, h: 4 }, ptr: [['cur', 'NS', 1]], fn: ['unlock(req.lock)', '轮 12 · checkpoint(B) 换锁'],
        seq: { name: 'B 换锁', chips: [['解旧锁：N_shared 2→1 · 不挪', 'hot']] } },
      notes: [
        { at: lockAt('NS'), title: '2 → 1', text: '剩下的 1 是 C 的那把。' },
        { at: lockAt('NB'), title: '为什么先解后锁', text: '源码没写为什么选这个次序。这一瞬 B 一个锁都没有，但第 2060 行到第 2067 行之间只有注释，同一个线程里接着就锁，中间没有会逐出的调用。反过来先锁后解，最后的数也一样（N_shared 会短暂到 3）【推断】。' },
      ] },
    { title: '换锁②：再锁新叶',
      text: '再 lock(N_B)，从新叶往根走：N_B 原来是 0 → 它的 2 个 token 挪进 protected（11 / 8 → 9 / 10），再 +1；cur 上到 N_shared：1 → 2，不挪；到根停。B 的锁现在挂在 N_B 上，路径 N_B:1 ← N_shared:2。',
      code: ['python/sglang/srt/mem_cache/unified_radix_cache.py', 2067, 2068],
      view: V_LOCK,
      state: { tree: ['NS', 'NT', 'NAO', 'NB'], lk: { NS: 2, NT: 0, NAO: 0, NB: 1 }, lkHot: ['NB', 'NS'], bar: { e: 9, p: 10, h: 4, hot: ['p', 'end', 2], lbl: ['e', 'p'] }, ptr: [['cur', 'NB', 1]], fn: ['lock(N_B)', '轮 12 · checkpoint(B) 换锁'],
        seq: { name: 'B 换锁', chips: [['解旧锁：N_shared 2→1 · 不挪', 'trail'], ['锁 N_B 0→1 · 挪 2', 'hot'], ['N_shared 1→2 · 不挪', 'hot']] } },
      notes: [
        { at: lockAt('NB'), title: 'N_B 0 → 1，挪 2', text: '路径上原来是 0 的只有它。' },
        { at: cellAt(17), title: '9 / 10', text: '条上橙色的 2 格：N_B 的 2 个 token 从 evictable 换到 protected。' },
      ] },
    { title: 'C 照此：N_C 1，N_shared 2',
      text: '照此类推，C 插进树、长出 N_C（C 独有的 Italy is，槽 20、21；evictable +2 → 11 / 10），先解旧锁（N_shared 2 → 1），再锁新叶（N_C 0 → 1 挪 2，N_shared 1 → 2）。轮 12 结束：N_shared 2、N_B 1、N_C 1；账 9 / 12。还可逐出的 9 个是 N_A_tail 的 2 个加 N_A_out 的 7 个。',
      code: ['python/sglang/srt/mem_cache/unified_radix_cache.py', 2060, 2068],
      view: V_TREE,
      state: { tree: T_B2, lk: L_B2, lkHot: ['NC', 'NS'], bar: { e: 9, p: 12, h: 2, hot: ['p', 'end', 2], lbl: ['p'] }, fn: ['checkpoint(C)', '轮 12 · 照 B 那样换锁'],
        seq: { name: 'C 换锁', chips: [['插 N_C · evictable +2', 'hot'], ['解旧锁：N_shared 2→1', 'hot'], ['锁 N_C 0→1 · 挪 2', 'hot'], ['N_shared 1→2', 'hot']] } },
      notes: [
        { at: lockAt('NC'), title: 'N_C：1', text: 'C 的锁挂到了自己的新叶上。代码框中间那几行注释讲带状态的模型（mamba），本演示不走。' },
        { at: cardAt('NT'), title: '没锁的两段', text: 'N_A_tail、N_A_out 只属于已经结束的 A，没人锁：账上的 9 个 evictable 就是它们。' },
      ] },
    { title: '轮 17：要 2 个槽，只剩 1 个',
      text: '时间跳到轮 17。轮 12 到 16 每轮给 B、C 各拿 1 个槽写下一个 token 的 K/V（槽 22–31），这些槽在 B、C 结束前不进树，画在"请求手里"，树和账都没动。空闲从上一步的 9 减到 1，只剩槽 32。这一轮又要 2 个：1 < 2，于是先叫树逐出（evict_for_alloc），再分配。本演示里全程只有这一次逐出。',
      code: ['python/sglang/srt/mem_cache/allocator/base.py', 316, 320],
      view: V(-12.8, -4.3, 6.6, 4.9),
      state: { tree: T_B2, lk: L_B2, bar: { e: 9, p: 12, h: 10 }, free: { tiles: [32] }, fn: fnB7('evict_to_free_tokens(2)'),
        vars: [['num_tokens', '2', 'hot'], ['available_size()', '1', 'hot']],
        vd: { t: ['空闲 1 对 要 2', '不够 → evict_for_alloc(2)'], x: 2.6, z: 4.9, w: 5.0 } },
      notes: [
        { at: freeAt(0), title: '只剩槽 32', text: '槽从 free_pages 头部拿（token.py:61-62）。代码里的 page 就是我们说的槽。' },
        { at: cellAt(26), title: '请求手里 10 / 空闲 1', text: '白格 = B、C 手里还没进树的槽 22–31；最右的虚线格 = 唯一空着的槽 32。' },
        { at: [2.6, PT + 0.1, 4.9], title: '为什么会不够', text: '只因为我们假设的池子只有 32 个槽；真实 H100 上有几十万个槽，这条时间线一次逐出都不会有【推断】。' },
      ] },
    { title: '缺口 1，上限 9',
      text: '先算缺口：要 2、空闲 1，缺 1（request_cnt）。这次是替分配要槽（to_target 为真），上限 walk_quota 取 max(缺口 1, 已逐出 0 + 全部可逐出 9) = 9；已逐出指这次调用里已经逐出的数。说成人话：能逐的最多全逐光，但每逐出一个就看一眼池子，空闲够 2 个就停。',
      code: ['python/sglang/srt/mem_cache/unified_radix_cache.py', 1456, 1461],
      view: V(-12.8, -5.0, 7.6, 4.9),
      state: { tree: T_B2, lk: L_B2, bar: { e: 9, p: 12, h: 10 }, free: { tiles: [32] }, fn: fnB7('evict_for_alloc(2)'),
        vars: [['request_cnt', '2 − 1 = 1', 'hot'], ['walk_quota', 'max(1, 0+9) = 9', 'hot'], ['停手：空闲 ≥', '2', 'hot']] },
      notes: [
        { at: varAt(1), title: '为什么不按"逐够缺口"停', text: '第 1441-1442 行注释说：有些情形下逐出后腾出的槽不能马上复用，所以分配请求要逐到池子真有空为止。哪些情形注释只点了名、没展开【源码没说】。本演示里还回的槽当场拼回 free_pages（第 18 步），逐出几个就多几个空槽，两种停法结果一样；准入当余额算的"可逐出 9"也兑得出来（第 26 步的对照把 9 个逐光）。' },
        { at: varAt(2), title: '停手条件', text: 'target_reached：池子可用 ≥ 需求（第 1437 行）。' },
        { at: freeAt(0), title: '空闲 1', text: '缺口 = 需求 2 − 池子已有 1（unified_radix_cache.py:1039-1042）。' },
      ] },
    { title: '谁是可逐出的叶子',
      text: '能被逐出的节点要同时满足：不是根、没被锁、下面没有还带着 K/V 的孩子。树平时就维护着这个集合（evictable_device_leaves），这里替它逐个对一遍：只有 N_A_out 符合。这就是 A 的输出先走的直接原因：它是叶子，A 的提示那段下面还挂着它。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 2706, 2715],
      view: V(-12.7, -7.9, 6.0, 0.6),
      state: { tree: T_B2, lk: L_B2, bar: { e: 9, p: 12, h: 10 }, leaf: { NAO: 'hot' }, fn: ['判据（平时增量维护）', '轮 17 · 这里替它对一遍'],
        chk: { NS: '锁 2 → 不是', NT: '孩子带 K/V → 不是', NAO: '没锁、没孩子 → 是', NB: '锁 1 → 不是', NC: '锁 1 → 不是' } },
      notes: [
        { at: chkAt('NT'), title: '为什么非叶子不能删', text: 'N_A_out 的 K/V 是接在 France is 后面算的；删了中间的 N_A_tail，N_A_out 就从根走不到、再也借不出去【推断】。源码只写了规则：孩子还带 K/V 就不算叶子（第 2710-2714 行）。' },
        { at: chkAt('NS'), title: '祖先也删不了', text: 'B 锁的是 N_B，但加锁一路加到根，N_shared 也是 2：锁住一个节点，等于锁住它到根的整条路径。' },
        { at: rootLock, title: '根不算', text: '第 2706 行第一条就排除根；根的锁又恒为 1。' },
      ] },
    { title: '建堆：只有 N_A_out',
      text: '这一趟逐出开始：把集合里的叶子按访问先后建成小顶堆（heapq.heapify），最旧的在堆顶（LRU 的排序键就是 last_access_time）。本演示里集合只有 N_A_out 一个，堆就是 [N_A_out]，"最旧的先走"在这里看不出来，后面的【假设】步里堆里会有两个。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 192, 200],
      view: V(-5.2, -7.9, 10.9, -0.2),
      state: { tree: T_B2, lk: L_B2, rank: R_B2, bar: { e: 9, p: 12, h: 10 }, leaf: { NAO: 'on' }, free: { tiles: [32] }, fn: fnB7('_evict_device_start(9)'),
        heap: { rows: [['NAO', 'hot']], rk: R_B2 } },
      notes: [
        { at: heapAt(0), title: '堆顶 = 最旧', text: '只有在集合里的叶子才进堆；request_cnt 这里收到的是上限 9（第 194 行）。' },
        { at: rankAt('NT'), title: '名次的来历', text: 'N_A_out 自轮 9 后没人碰过，最旧；N_A_tail 上一次被碰是轮 11 B 劈开 N_A 时，第 2 旧，但它不是叶子、不进堆；轮 12 C 插进树时又走过 N_shared，所以它比 N_B 新、比 N_C 旧。' },
      ] },
    { title: '弹出堆顶 N_A_out',
      text: '取下一个要逐出的节点。有一条"先看上一个被逐出节点的父节点能不能补进堆"的规则，这一趟刚开始用不上，第 26 步再演。然后看 tracker（这一趟已逐出的 token 数）：0 < 上限 9、堆不空 → heappop 弹出 N_A_out，再核一次它仍是候选，记成 lv（上一个被逐出的）。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 220, 226],
      view: V(-0.4, -8.0, 10.9, 2.2),
      state: { tree: T_B2, lk: L_B2, rank: R_B2, hotNode: ['NAO'], bar: { e: 9, p: 12, h: 10 }, free: { tiles: [32] }, fn: fnB7('_evict_device_next_node'), ptr: [[LV, 'NAO', 1]],
        heap: { rows: [], pop: [['NAO', 'hot']], rk: R_B2 },
        vd: { t: ['已逐出 0 对 上限 9', '没到、堆不空 → 弹出'], x: 8.8, z: 0.9, w: 4.2 } },
      notes: [
        { at: popAt(0), title: '弹出', text: '_, x = heappop(…)（第 222 行）。' },
        { at: [ND.NAO.x0 + 1.6, PT + 0.1, ZA - CD / 2 - 0.46], title: 'lv = N_A_out', text: '下一次取节点时，先看 lv 的父节点能不能补进堆（第 211-219 行）。' },
      ] },
    { title: '删掉 N_A_out，N_A_tail 成叶子',
      text: 'N_A_out 整个删掉（第 2242 行）：它的 7 个槽号 [11..17] 先放进待还列表，evictable 减 7（9 / 12 → 2 / 12）。它的父节点 N_A_tail 随即重判：没锁、下面不再有带 K/V 的孩子 → 成了可逐出的叶子。但它不在堆里——堆是这一趟开始时用当时的叶子建的。',
      code: ['python/sglang/srt/mem_cache/unified_cache/unified_tree_core.py', 2241, 2252],
      view: V(-7.6, -7.9, 10.9, 3.8),
      state: { tree: T_B7, ghost: [['NAO', '待还']], lk: L_B2, rank: { NT: 1, NB: 2, NS: 3, NC: 4 }, leaf: { NT: 'hot' }, bar: { e: 2, p: 12, h: 10, x: 7, lbl: ['e'] }, free: { tiles: [32] }, fn: fnB7('_delete_unbacked_device_leaf'),
        heap: { rows: [], pop: [['NAO', '']], rk: R_B2 }, vars: [[TRK, '7', 'hot']] },
      notes: [
        { at: cellAt(27), title: '7 格待还', text: '账上少了 7 个可逐出的 token（full.py:166-173），tracker 记已逐出 7；这 7 个槽下一步才回到 free_pages。' },
        { at: cardAt('NT'), title: '新的叶子', text: '先从它的孩子表里摘掉 N_A_out（第 2251 行），再重判它（第 2252 行）。N_A_out 走了，其余节点的名次各往前挪一位，N_A_tail 成了最旧。' },
        { at: heapAt(0), title: '堆里没有它', text: '要进这一趟的堆，得等下一次取节点时"补父节点"那一下；够了就不会有下一次。' },
      ] },
    { title: '槽 11–17 还给分配器',
      text: '待还列表立刻交给分配器 free：默认配置下 need_sort 为假（kv_cache_configurator.py:3496），走第 73 行，直接拼到 free_pages 尾部 → [32, 11, 12, …, 17]。空闲从 1 变成 8。代码里的 page 就是我们说的槽。',
      code: ['python/sglang/srt/mem_cache/allocator/token.py', 65, 73],
      view: V(-12.8, -4.3, 6.6, 4.9),
      state: { tree: T_B7, lk: L_B2, leaf: { NT: 'on' }, bar: { e: 2, p: 12, h: 10, hot: ['f', 'end', 7] }, free: { tiles: FREE_B7, hot: RG(11, 17) }, fn: fnB7('allocator.free([11..17])'),
        vars: [[TRK, '7', ''], ['available_size()', '8', 'hot']] },
      notes: [
        { at: freeAt(4), title: '拼到尾部', text: '还回的槽排在原有空闲槽后面；所以下一次先拿的是 32。' },
        { at: varAt(1), title: '空闲 8', text: '逐出的结果马上兑现：每弹一个节点，就把它的槽交给分配器（unified_radix_cache.py:1313-1318）。' },
      ] },
    { title: '空闲 8 ≥ 2：这一趟停',
      text: '每逐出一个就检查一次停手条件：空闲 8 ≥ 要的 2，够了，跳出；收尾时把堆清空。N_A_tail 虽然已是没锁的叶子，没进过这一趟的堆，这一趟就不碰它——本演示里它一直留到最后。',
      code: ['python/sglang/srt/mem_cache/unified_radix_cache.py', 1592, 1598],
      view: V(-5.2, -7.9, 10.9, 2.2),
      state: { tree: T_B7, lk: L_B2, rank: { NT: 1, NB: 2, NS: 3, NC: 4 }, leaf: { NT: 'on' }, bar: { e: 2, p: 12, h: 10 }, free: { tiles: FREE_B7 }, fn: fnB7('target_reached → break'),
        heap: { rows: [], rk: R_B2 }, vars: [[TRK, '7', ''], ['available_size()', '8', '']],
        vd: { t: ['空闲 8 对 要 2', '够了 → 停，堆清空'], x: 8.8, z: -1.6, w: 4.4 } },
      notes: [
        { at: [8.8, PT + 0.1, -1.6], title: '为什么不多删一点', text: '源码注释只说分配请求"池子有空就停"（第 1441-1442 行）。树里的 K/V 是留给后来的请求借的，多删一个就少一段能复用的前缀【推断】。' },
        { at: heapAt(0), title: '堆清空', text: '_evict_device_end 把堆和 lv 都清掉（full.py:229-232）；下一趟会重新建。' },
      ] },
    { title: 'B 拿 32、C 拿 11',
      text: '回到分配：alloc(2) 从 free_pages 头部取 2 个 → [32, 11]，按批里的顺序 B 拿 32、C 拿 11。槽 11 之前装的是 A 位置 10 的 K/V，现在要装 C 位置 15 的；C 并没有继承 A 的任何东西，只是用了空出来的槽。空闲剩 [12..17]。（代码里的 page 就是我们说的槽。）',
      code: ['python/sglang/srt/mem_cache/allocator/token.py', 61, 63],
      view: V(-12.8, -4.3, 6.6, 4.9),
      state: { tree: T_B7, lk: L_B2, leaf: { NT: 'on' }, bar: { e: 2, p: 12, h: 12, hot: ['h', 'end', 2] }, free: { tiles: RG(12, 17) }, fn: fnB7('alloc(2)'),
        vars: [['available_size()', '6', 'hot']],
        vd: { t: ['取头部 2 个 → [32, 11]', 'B ← 32，C ← 11'], x: 2.4, z: 4.35, w: 5.0 } },
      notes: [
        { at: freeAt(0), title: '[12..17]', text: '轮 18 再拿 12、13；轮 19 两条都结束，剩 [14..17]。' },
        { at: [2.4, PT + 0.1, 4.35], title: '槽 11 换了主人', text: '槽怎么分配、两级寻址见"KV 池与分配器"零件。' },
      ] },
    { title: '轮 19：B 结束，先插进树、换锁',
      text: '轮 19，B、C 同时生成满 8 个，先 release B。release 第一件事是 checkpoint（第 486 行），和轮 12 调的是同一个函数：B 的 7 个输出插进树，长出新叶 N_B_out；再照轮 12 那样先解旧锁、后锁新叶，B 的锁挂到 N_B_out 上。账从 2 / 12 起，这三下各变一次，见下面那排牌。',
      code: ['python/sglang/srt/mem_cache/common.py', 484, 486],
      view: V_TREE,
      state: { tree: [...T_B7, 'NBO'], lk: { NS: 2, NT: 0, NB: 1, NC: 1, NBO: 1 }, lkHot: ['NB', 'NBO'], hotNode: ['NBO'], bar: { e: 2, p: 19, h: 7, hot: ['p', 'end', 9], lbl: ['e', 'p'] }, fn: ['release_kv_cache(B) → checkpoint', '轮 19 · B、C 结束'],
        seq: { name: 'B 的账 · 起点 2 / 12', chips: [['插 7 → 9 / 12', 'trail'], ['解旧锁 +2 → 11 / 10', 'trail'], ['锁新叶 −9 → 2 / 19', 'hot']] } },
      notes: [
        { at: seqAt(XQ0 + 1.6), title: '账的逐次', text: '每块写的是这一下之后的 evictable / protected。插 7：N_B_out 的 7 个新记 evictable；解旧锁：N_B 1→0，它的 2 个挪回 evictable；锁新叶：N_B_out 7 + N_B 2 挪进 protected。N_shared 一直没碰到 0，不挪。' },
        { at: cardAt('NBO'), title: 'N_B_out：7 个', text: 'B 的前 7 个输出；第 8 个没有 K/V，不进树。输出内容是【假设】。' },
      ] },
    { title: '再整条解锁：B 放完',
      text: '换锁刚把 B 的锁挂到新叶上，release 紧接着整条解掉（这两行）：N_B_out、N_B 1 → 0，9 个挪回 evictable；N_shared 2 → 1，不挪。B 放完：11 / 10。',
      code: ['python/sglang/srt/mem_cache/common.py', 501, 502],
      view: V_TREE,
      state: { tree: [...T_B7, 'NBO'], lk: { NS: 1, NT: 0, NB: 0, NC: 1, NBO: 0 }, lkHot: ['NS', 'NB', 'NBO'], leaf: { NT: 'on', NBO: 'on' }, bar: { e: 11, p: 10, h: 7, hot: ['e', 'end', 9], lbl: ['e', 'p'] }, fn: ['release_kv_cache(B) → unlock', '轮 19 · B、C 结束'],
        seq: { name: 'B 的账 · 起点 2 / 12', chips: [['插 7 → 9 / 12', 'trail'], ['解旧锁 +2 → 11 / 10', 'trail'], ['锁新叶 −9 → 2 / 19', 'trail'], ['整条解锁 → 11 / 10', 'hot']] } },
      notes: [
        { at: lockAt('NS'), title: 'N_shared 2→1→2→1', text: '一直没碰到 0，它的 8 个一直在 protected：C 还锁着它。' },
        { at: seqAt(XQ0 + 1.6), title: '为什么刚锁上就解', text: 'release 复用了给还在跑的请求用的 checkpoint，那个函数最后总把锁挂到新叶上，结束的请求再在这里解掉。源码没写为什么这样组合【推断】。' },
        { at: lockAt('NBO'), title: '回到 0', text: 'N_B_out、N_B 都回到 0。N_B_out 没锁、没孩子，进了可逐出叶子集合；N_B 下面挂着它，不算。' },
      ] },
    { title: 'C 照此：账回到 28 / 0',
      text: '再 release C，同样四下（C 的 7 个输出插进树成 N_C_out）。不同的是 N_shared：解旧锁时它 1 → 0，8 个挪回 evictable；锁新叶时又 0 → 1，挪回 protected；整条解锁时再 1 → 0。最终树里 28 个 token 全没锁：evictable 28 / protected 0，空闲 4（槽 14–17）。照此刻的访问先后，最旧的是 N_A_tail：树要是没再被碰过，下一次逐出先挑它。',
      code: ['python/sglang/srt/mem_cache/common.py', 501, 502],
      view: V_TREE,
      state: { tree: [...T_B7, 'NBO', 'NCO'], lk: { NS: 0, NT: 0, NB: 0, NC: 0, NBO: 0, NCO: 0 }, lkHot: ['NS', 'NC', 'NCO'], rank: { NT: 1, NBO: 2, NB: 3, NCO: 4, NS: 5, NC: 6 }, leaf: { NT: 'on', NBO: 'on', NCO: 'on' },
        bar: { e: 28, p: 0, lbl: ['p', 'e'] }, fn: ['release_kv_cache(C)', '轮 19 · B、C 结束'],
        seq: { name: 'C 的账', chips: [['插 N_C_out → 18 / 10', 'hot'], ['解旧锁 → 28 / 0', 'hot'], ['锁新叶 → 11 / 17', 'hot'], ['整条解锁 → 28 / 0', 'hot']] } },
      notes: [
        { at: cellAt(14), title: '28 / 0', text: '树里 28 + 空闲 4 = 32。' },
        { at: rankAt('NT'), title: '最旧的是 N_A_tail', text: '从旧到新：N_A_tail、N_B_out、N_B、N_C_out、N_shared、N_C。B、C 结束时也在提示边界再插了一次，所以 N_B 比 N_B_out 新。' },
        { at: cardAt('NT'), title: '三片叶子', text: 'N_A_tail、N_B_out、N_C_out：没锁、下面没孩子，都在可逐出叶子集合里。' },
      ] },
    { title: '假设：24 槽时的起点',
      text: '换一个对照，不是时间线：池子只有 24 个槽，其余照全局示例【假设】。这个起点由画面里黑牌上的四条推出，不必逐条核对，只记住两件：树里有两片没锁的叶子 N_A_tail、N_B_out；C 第 4 次 decode 要 1 个槽，空闲 0。下一步看这两片谁先走。',
      code: ['python/sglang/srt/mem_cache/allocator/base.py', 316, 320],
      view: V(-12.6, -8.3, 12.4, 3.7),
      state: { hypo: HYPO24, tree: S24, ghost: ['NAO'], lk: L_S24, slotsAlt: SLOT24, leaf: { NT: 'on', NBO: 'on' },
        bar: { e: 11, p: 10, h: 3, pool: 24 }, fn: ['C 第 4 次 decode：要 1 个槽', '【假设】24 槽'],
        vd: { t: ['① 轮 11，C 的余额', '7 + 9 − 11 = 5 < 11 → 拒', '② B 第 6 次 decode', '时空闲已是 0 → 逐出 N_A_out', '③ B 用掉 11、12 后结束', 'C 进来拿 13、14', '④ C 再 decode 3 次', '用掉 15–17 → 空闲 0'], x: 9.5, z: -4.5, w: 6.5, lh: 0.78 } },
      notes: [
        { at: [9.5, PT + 0.1, -6.3], title: '① 为什么 C 被拒', text: 'C 的余额 = 空闲 7 + 可逐出 9 − 已替 B 预留的 11 = 5，要价 11 不够（账怎么算见"准入"零件）。C 留在等待队列：下一轮再试一次也不够（余额 8.4），之后运行批立着"已满"的旗，每轮挑 prefill 一开头就返回，B 释放后的下一轮才进。' },
        { at: cardAt('NT'), title: '两片没锁的叶子', text: 'N_A_tail 和 B 的输出 N_B_out。N_B 没锁，但下面挂着 N_B_out，不是叶子；N_shared、N_C 被 C 锁着。' },
        { at: cellAt(22), title: '空闲 0', text: 'evictable 11 + protected 10 + C 手里的 3（槽 15–17）= 24。' },
      ] },
    { title: '假设：堆里两个，先走更旧的',
      text: '这一趟和轮 17 那趟一样开始，只是集合里有两片叶子：N_A_tail（最旧）在堆顶，N_B_out（第 2 旧）在下。heappop 弹出更旧的 N_A_tail，还槽 9、10：evictable 11 → 9，空闲 0 → 2 ≥ 要的 1，这一趟停。N_B_out 留在树里，到 C 第 6 次 decode 才被下一趟逐出。',
      code: ['python/sglang/srt/mem_cache/evict_policy.py', 17, 19],
      view: V(-8.0, -8.4, 10.9, 3.6),
      state: { hypo: HYPO24, tree: ['NS', 'NB', 'NC', 'NBO'], ghost: ['NAO', 'NT'], lk: L_S24, slotsAlt: SLOT24, rank: R_S24, leaf: { NBO: 'on' },
        bar: { e: 9, p: 10, h: 3, pool: 24, hot: ['f', 'start', 2], lbl: ['e'] }, free: { tiles: [9, 10], hot: [9, 10] }, fn: ['C 第 4 次 decode → 逐出', '【假设】24 槽'],
        heap: { rows: [['NBO', '']], pop: [['NT', 'hot']], rk: R_S24 },
        vd: { t: ['最旧 对 第 2 旧', '→ 先弹 N_A_tail'], x: 8.8, z: 0.6, w: 4.4 } },
      notes: [
        { at: popAt(0), title: '更旧的先走', text: '堆按 last_access_time 排，最小的在顶：N_A_tail 上一次被碰是 B 匹配时，N_B_out 是 B 结束时插进来的。' },
        { at: heapAt(0), title: 'N_B_out 还在堆里', text: '够了就停；这一趟结束时堆清空，它要等下一趟。' },
      ] },
    { title: '假设：轮 17 一次要 9 个槽',
      text: '最后一个对照，演真实时间线没走到的一段代码。起点是真实的轮 17（空闲 [32]，9 / 12），只把"要 2 个"改成"要 9 个"，上限 max(缺口 8, 9) = 9。弹出 N_A_out、还 7 个，空闲 8 < 9，接着取：先看上一个被逐出节点的父节点 N_A_tail，它已是没锁的叶子 → 推进堆 → 弹出、还 9、10；空闲 10 ≥ 9，停。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 210, 219],
      view: V(-10.8, -8.4, 10.9, 4.9),
      state: { hypo: HYPO9, tree: ['NS', 'NB', 'NC'], ghost: ['NAO', 'NT'], lk: L_B2,
        bar: { e: 0, p: 12, h: 10, hot: ['f', 'end', 9], lbl: ['e'] }, free: { tiles: [...FREE_B7, 9, 10], hot: [...RG(11, 17), 9, 10] }, fn: ['evict_for_alloc(9)', '【假设】轮 17 要 9 个'],
        heap: { rows: [], pop: [['NAO', ''], ['NT', 'hot']], rk: {} },
        vd: { t: ['空闲 8 对 要 9 → 还不够', 'N_A_tail 推进堆 → 同一趟弹出'], x: 3.3, z: -1.9, w: 6.4 } },
      notes: [
        { at: popAt(1), title: '父节点在同一趟里进堆', text: '第 211-219 行：lv 的父节点若已是候选，先推进堆，再弹。它之前不在这一趟的堆里，这是第一次进。' },
        { at: freeAt(9), title: '[32, 11..17, 9, 10]', text: '两次还槽都拼到尾部。' },
        { at: [3.3, PT + 0.1, -1.9], title: '真实里什么时候会这样', text: '逐出一片叶子、槽还回去之后，池子里的空闲还不够这次要的数，才接着取：上一个被逐出节点的父节点若已是没锁的叶子，先补进堆，再和堆里其余叶子比谁更旧。这里堆是空的，所以轮到 N_A_tail。本演示真实时间线里唯一的那次逐出（轮 17）和上一步的 24 槽对照，都是删一片就够了。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.0,
    title: '锁与逐出：路径计数和 LRU',
    intro: '前缀树里的 token 什么时候不能删、显存不够时删谁：锁是沿路径的计数，逐出时从没锁的叶子里挑最久没访问的，够用就停。从 A 在轮 9 结束讲起：B、C 在轮 11 进来上锁、轮 12 换锁，轮 17 槽不够、逐出 A 的输出，轮 19 两条结束、全部解锁。最后三步是对照用的【假设】，不是时间线。',
    steps, set,
  };
}
