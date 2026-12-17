// BlockManager：一张记账台。后排 5 个记录格 = 5 个 KV 块的账（只记账，显存里的 KV 不归它碰）；
// 中间一条带箭头的轨道 = 空闲队列，号码牌从左边先出；前右一个小托盘 = 哈希表。
//
// 部件 → 源码（nanovllm/engine/block_manager.py）
//   后排记录格（托底 + 浅青块身 + 大号块号）   blocks: list[Block]，每块 block_id                       :8-14, :30
//     块身颜色：浅青 = 有人在用（ref ≥ 1），近白 = 空闲（ref 0）                                         :12, :97-99
//   贴在块身顶面前半的纸标签 h0/h1/h2           Block.hash；-1（没有）画成半透明空标签                    :13, :16-18
//     释放不清标签：只有块被重新分配出去时才清                                                           :47-49
//   块身前面的黑色筹码 + "×n"                   Block.ref_count：几条序列在用这一块                       :12, :84, :97
//   中间带箭头的轨道 + 纸白号码牌               free_block_ids: deque，popleft 从左取、append 接到右边    :32, :44, :56
//     不在队里的号码牌缩进自己的记录格 = 在 used_block_ids 里                                           :33, :50, :55
//   前右托盘里的卡片 "h0→0"                     hash_to_block_id: dict，前缀缓存靠它命中                  :31, :65, :120
//   这一步命中的块：块身和表里那一行涂橙（只在 rank 0，用 threads.caller）                              :62-70
//
// 状态 { free: [块号…], refcount: [每块引用计数], hash: [null | 'h0' | 'h1' | 'h2'], hit: [块号…] }
//   默认 { free: [0,1,2,3,4], refcount: [0,0,0,0,0], hash: [null×5], hit: [] }
//   ref 的长度就是块数：ref = [] 时 BlockManager 还没建，台面上一个记录格也没有
//   free  队里号码牌的顺序（左边是下一个被取走的）
//   hash  每块登记的哈希；哈希表里的卡片由它推出（hk → 块号）
//   hit   这一步查表命中的块：块身、表卡涂橙
export const demo = [
  { free: [], refcount: [], hash: [], hit: [] },
  { free: [0, 1, 2, 3, 4], refcount: [0, 0, 0, 0, 0], hash: [null, null, null, null, null], hit: [] },
  { free: [3, 4], refcount: [1, 1, 1, 0, 0], hash: ['h0', 'h1', null, null, null], hit: [] },
  { free: [4], refcount: [2, 2, 1, 1, 0], hash: ['h0', 'h1', null, null, null], hit: [0, 1] },
  { free: [3, 4, 2, 1, 0], refcount: [0, 0, 0, 0, 0], hash: ['h0', 'h1', 'h2', null, null], hit: [] },
];

const N = 5;
const PAPER = '#fffaf0';
const DEF = { free: [0, 1, 2, 3, 4], refcount: [0, 0, 0, 0, 0], hash: [null, null, null, null, null], hit: [] };

export default function blockmanager(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const CALL = threads.caller;
  const dark = K.shade(color, 0.62), rail = K.shade(color, 0.42);
  const USED = K.shade(color, 1.45), FREE = K.shade(color, 1.85);
  const BASE = 0.12;
  group.add(K.box(w, BASE, d, color, 0.14));

  // ── 后排：5 个记录格（x 从左到右 0..4），右后角留给小人
  const CX0 = -w / 2 + 0.05, PITCH = 0.74, CW = 0.68;
  const cx = (i) => CX0 + PITCH * (i + 0.5);
  const CZ = -0.825, CD = 1.25, TRAY = 0.06;
  // 相对格心：块身在后（最高），哈希标签贴在块身顶面的前半，筹码在最前
  const BODYZ = -0.25, BODYD = 0.68, BODYH = 0.2, NUMZ = BODYZ - 0.18, TAGZ = BODYZ + 0.165, COINZ = 0.37;
  const COINR = 0.2, COINH = 0.1, MAXC = 3;
  const cells = [];
  for (let i = 0; i < N; i++) {
    const g = new T.Group();
    g.add(K.box(CW, TRAY, CD, dark, 0.06));
    const TOP = TRAY + BODYH;
    const tagEmpty = K.at(K.box(0.56, 0.02, 0.3, PAPER, 0.04, { opacity: 0.35 }), 0, TOP, TAGZ);
    const tag = K.at(K.box(0.56, 0.04, 0.3, PAPER, 0.04), 0, TOP, TAGZ);
    const body = K.at(K.box(0.6, BODYH, BODYD, USED, 0.06), 0, TRAY, BODYZ);
    const num = K.at(K.silk(String(i), 0.5, 0.3, { ink: K.INK }), 0, TOP + 0.012, NUMZ);
    g.add(tagEmpty, tag, body, num);
    const coins = [];
    for (let k = 0; k < MAXC; k++) {
      const c = K.cyl(COINR, COINH * 0.9, K.INK, { seg: 20 });
      c.position.set(0, TRAY + k * COINH, COINZ);
      g.add(c); coins.push(c);
    }
    const digits = [];
    for (let k = 0; k <= MAXC; k++) {
      const s = K.silk('×' + k, 0.36, 0.3, { ink: '#ffffff' });
      s.position.set(0, 0, COINZ);
      g.add(s); digits.push(s);
    }
    group.add(K.at(g, cx(i), BASE, CZ));
    cells.push({ g, tag, tagEmpty, tagSilks: {}, body, coins, digits, s: 1, c: 0 });
  }
  const tagSilk = (cell, text) => {
    if (!cell.tagSilks[text]) {
      const s = K.at(K.silk(text, 0.54, 0.3, { ink: K.INK }), 0, TRAY + BODYH + 0.052, TAGZ);
      cell.g.add(s); cell.tagSilks[text] = s;
    }
    return cell.tagSilks[text];
  };

  // ── 中间：空闲队列轨道，箭头朝左（popleft 那一头）
  const QZ = 0.17, QH = 0.05;
  {
    const x0 = -w / 2 + 0.05, x1 = w / 2 - 0.05, hx = x0 + 0.32, hb = 0.2, hh = 0.25;
    const s = new T.Shape();
    s.moveTo(x1, -hb); s.lineTo(hx, -hb); s.lineTo(hx, -hh); s.lineTo(x0, 0);
    s.lineTo(hx, hh); s.lineTo(hx, hb); s.lineTo(x1, hb); s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: QH, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    group.add(K.at(K.solid(geo, rail), 0, BASE, QZ));
    group.add(K.at(K.silk('空闲队列', 1.15, 0.34, { ink: PAPER }), x1 - 0.62, BASE + QH + 0.012, QZ));
  }
  const QX0 = -1.62, QP = 0.56, QY = BASE + QH;
  const qx = (j) => QX0 + j * QP;
  const chips = [];
  for (let i = 0; i < N; i++) {
    const g = new T.Group();
    g.add(K.box(0.46, 0.13, 0.36, PAPER, 0.05));
    g.add(K.at(K.silk(String(i), 0.36, 0.32, { ink: K.INK }), 0, 0.142, 0));
    group.add(g);
    chips.push({ g, x: qx(i), z: QZ, y: QY, s: 1 });
  }

  // ── 前右：哈希表托盘，3 张卡位
  const HX0 = 0.1, HX1 = w / 2 - 0.05, HZ0 = 0.52, HZ1 = d / 2 - 0.05;
  group.add(K.at(K.box(HX1 - HX0, 0.06, HZ1 - HZ0, dark, 0.06), (HX0 + HX1) / 2, BASE, (HZ0 + HZ1) / 2));
  group.add(K.at(K.silk('哈希表', 1.1, 0.3, { ink: PAPER }), HX0 + 0.62, BASE + 0.072, HZ0 + 0.2));
  const EZ = HZ1 - 0.3, EW = 0.62, ED = 0.48, EP = (HX1 - HX0 - 0.12) / 3;
  const ex = (k) => HX0 + 0.06 + EP * (k + 0.5);
  const entries = [];
  for (let k = 0; k < 3; k++) {
    const empty = K.at(K.box(EW, 0.03, ED, PAPER, 0.04, { opacity: 0.35 }), ex(k), BASE + 0.06, EZ);
    const card = K.at(K.box(EW, 0.06, ED, PAPER, 0.04), ex(k), BASE + 0.06, EZ);
    group.add(empty, card);
    entries.push({ empty, card, silks: {} });
  }
  const entrySilk = (e, k, text) => {
    if (!e.silks[text]) {
      const s = K.at(K.silk(text, EW - 0.06, ED - 0.08, { ink: K.INK }), ex(k), BASE + 0.132, EZ);
      group.add(s); e.silks[text] = s;
    }
    return e.silks[text];
  };

  // ── 名字：前左
  if (label) {
    group.add(K.at(K.silk(label, 2.2, 0.86, { sub, ink: K.inkOn(color) }), (-w / 2 + 0.05 + HX0 - 0.05) / 2, BASE + 0.012, (HZ0 + HZ1) / 2));
  }

  const placeCell = (c) => {
    c.g.visible = c.s > 0.02;
    c.g.scale.setScalar(Math.max(c.s, 0.02));
    c.coins.forEach((m, k) => {
      const f = Math.max(0, Math.min(1, c.c - k));
      m.visible = f > 0.02;
      m.scale.set(1, Math.max(f, 0.02), 1);
      m.position.y = TRAY + k * COINH;
    });
    for (const s of c.digits) s.position.y = TRAY + c.c * COINH + 0.012;
  };
  const placeChip = (c) => {
    c.g.visible = c.s > 0.02;
    c.g.scale.setScalar(Math.max(c.s, 0.02));
    c.g.position.set(c.x, c.y, c.z);
  };

  let seq = 0;
  function set(state, animate) {
    const st = state || {};
    const ref = Array.isArray(st.refcount) ? st.refcount : DEF.refcount;
    const n = Math.min(N, ref.length);
    const free = (Array.isArray(st.free) ? st.free : DEF.free).filter((b) => b >= 0 && b < n);
    const hash = Array.isArray(st.hash) ? st.hash : DEF.hash;
    const hit = new Set(Array.isArray(st.hit) ? st.hit : DEF.hit);
    const gen = ++seq;

    // 立刻切换的：颜色、标签、表卡
    cells.forEach((c, i) => {
      const r = Math.max(0, Math.min(MAXC, Math.round(ref[i] || 0)));
      const on = hit.has(i);
      K.paint(c.body, on ? CALL : r > 0 ? USED : FREE);
      const h = i < n ? hash[i] : null;
      c.tag.visible = !!h; c.tagEmpty.visible = !h;
      for (const s of Object.values(c.tagSilks)) s.visible = false;
      if (h) tagSilk(c, h).visible = true;
      c.digits.forEach((s, k) => { s.visible = k === r; });
    });
    const reg = [];
    for (let i = 0; i < n; i++) if (hash[i]) reg.push([hash[i], i]);
    reg.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    entries.forEach((e, k) => {
      for (const s of Object.values(e.silks)) s.visible = false;
      const r = reg[k];
      e.card.visible = !!r; e.empty.visible = !r;
      if (r) {
        entrySilk(e, k, r[0] + '→' + r[1]).visible = true;
        K.paint(e.card, hit.has(r[1]) ? CALL : PAPER);
      }
    });

    // 过渡的：记录格出现、筹码高度、号码牌位置
    const fromC = cells.map((c) => ({ s: c.s, c: c.c }));
    const toC = cells.map((c, i) => ({ s: i < n ? 1 : 0, c: i < n ? Math.max(0, Math.min(MAXC, Math.round(ref[i] || 0))) : 0 }));
    const fromQ = chips.map((c) => ({ x: c.x, y: c.y, z: c.z, s: c.s }));
    const toQ = chips.map((c, i) => {
      const j = free.indexOf(i);
      if (j >= 0) return { x: qx(j), y: QY, z: QZ, s: 1 };
      return { x: cx(i), y: BASE + TRAY + BODYH * 0.5, z: CZ + BODYZ, s: 0 }; // 被取走：缩进自己的记录格
    });
    const step = (k) => {
      if (gen !== seq) return;
      cells.forEach((c, i) => {
        c.s = fromC[i].s + (toC[i].s - fromC[i].s) * k;
        c.c = fromC[i].c + (toC[i].c - fromC[i].c) * k;
        placeCell(c);
      });
      chips.forEach((c, i) => {
        const a = fromQ[i], b = toQ[i];
        c.x = a.x + (b.x - a.x) * k; c.y = a.y + (b.y - a.y) * k; c.z = a.z + (b.z - a.z) * k; c.s = a.s + (b.s - a.s) * k;
        placeChip(c);
      });
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  const legend = [
    { at: [cx(0), BASE + TRAY + BODYH + 0.04, CZ + TAGZ],
      title: '哈希标签',
      text: '块写满 256 个 token 才有哈希。释放时不清，没人用的块还能被命中。',
      ref: ['nanovllm/engine/block_manager.py', 47, 49] },
    { at: [cx(1), BASE + TRAY + COINH * 1.5, CZ + COINZ],
      title: '引用计数',
      text: '几条序列在共用这一块。B 借 A 的前缀时块 0、1 变成 2；降到 0 才算空闲。',
      ref: ['nanovllm/engine/block_manager.py', 83, 99] },
    { at: [qx(0) - 0.3, BASE + QH, QZ],
      title: '空闲队列',
      text: '分配从左边取，释放接到右边，所以顺序有意义。',
      ref: ['nanovllm/engine/block_manager.py', 43, 56] },
    { at: [ex(1), BASE + 0.12, EZ],
      title: '哈希 → 块号',
      text: '每块的哈希把前一块的也算进去；新请求逐块查表，命中就共用那一块。',
      ref: ['nanovllm/engine/block_manager.py', 62, 70] },
  ];

  return { group, top: BASE, stand: [w / 2 - 0.42, CZ], set, legend };
}
