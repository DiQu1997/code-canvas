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

// ───────────────────────── 进入内部：5 个 KV 块怎么被分出去、被共用、登记哈希、还回来、又被捡回去 ─────────────────────────
//
// 画面是 2 × 3 的六块台面。后排是 BlockManager 自己的四样成员，前排是正在跑的那个函数和它手里的东西：
//   后左 hash_to_block_id   后中 blocks（5 条 Block 记录）   后右 free_block_ids（上）/ used_block_ids（下）
//   前左 算哈希的台子 + h   前中 局部变量 + 当前序列 seq      前右 函数牌 + 调用方线程小人 + 结果牌 / 横幅
//
// 部件 → 源码（nanovllm/engine/block_manager.py，另注明的除外）
//   blocks 表的一行          Block：block_id / ref_count / hash / token_ids                               :8-23, :30
//   hash 一格的金牌 h0…      Block.hash；-1 = 还没有。金色 = 算定的值                                    :13, :16-18
//   token_ids 一格           Block.token_ids：写满时记下的 token，命中时拿来逐个核对                      :14, :66, :119
//   空闲队列的号码牌         free_block_ids（deque）：popleft 从左取、append 接到右边、remove 从中间摘     :32, :44, :56, :87
//   已用集合的号码牌         used_block_ids（set）：按块号摆，集合本身没有先后                             :33, :50, :55, :88
//   哈希表的三行             hash_to_block_id（dict）：h → 块号                                          :31, :65, :81, :120
//   前左 前缀 ‖ token → xxh64 → h   compute_hash：有前缀先喂前缀的 8 字节小端，再喂 token 的字节           :35-41
//   前中 seq 名牌 + 一段段 block(i) + 右侧 block_table 号码       Sequence.num_blocks / block(i) / block_table   sequence.py:55-65, 28
//   num_cached_tokens 一条   Sequence.num_cached_tokens（allocate 末尾写，hash_blocks 读）                  :92, :111-112
//   局部变量（前中上方两行）  can_allocate 的 num_cached_blocks / num_new_blocks；hash_blocks 的 start / end    :59-61, :111-112
//   左侧窄道上的深灰小牌     下标类变量贴在所指那一行旁边：i（序列的第几段）、block_id / block（哪条记录）  :62-65, :44, :95, :116
//   套在行下面的环           指针类变量的套环：平时中性灰，这一步挪过来 / 读它时变橙
//   橙色小人 + 函数牌        调用这些函数的是调度器，跑在 rank 0 的主线程（调用方线程）                      scheduler.py:36, 45, 60, 69, 78, 83, 91
//
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；金 = 算定的哈希值；墨色牌 = 比较 / 计算结果，用完就收；
// 深灰白字 = 变量名牌；半透明 + 虚线边 = 空位 / 不查 / 假设。假设那一步整个场景围一圈墨色虚线，并挂横幅。
// 数据：story.md 第 7.4–7.6 节（5 块、每块 256 个 token，S / A / B / C / D），一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a';
  const PADC = '#f1f3f5', TRAYC = '#dee2e6', FNC = K.shade(color, 1.65);

  // ── 尺寸
  const W = 19.6, D = 14, FT = 0.12, PT = FT + 0.04, Y = PT + 0.3;    // 地板；台面顶；箭头的高度
  const L_X = -7.0, LANE_X = -3.4, R_X = 7.1;                          // 左列中心、窄道、右列中心
  const ID_X = -1.85, REF_X = -0.45, HSH_X = 1.2, TOK_X = 3.2, TAB_X = 1.0;   // blocks 表的四列
  const rowZ = (i) => -5.2 + 0.92 * i;                                // blocks 的第 i 行
  const entZ = (k) => -4.8 + 1.15 * k;                                  // 哈希表的第 k 行
  const qX = (j) => 5.15 + 0.98 * j, QZ = -5.45, UZ = -2.75;           // 号码牌的槽位；空闲队列、已用集合
  const HZ = 0.05, BZ = 1.75, IZ = 4.0, VLZ = 1.9, PRE_X = -8.25, TIN_X = -5.6, HV_X = -6.9;   // h、xxh64、两个输入、左边的结果牌
  const cntZ = (k) => -0.18 + 0.85 * k, CT_X = -1.95, CV_X = 1.45;     // 局部变量两行
  const SHZ = 1.55, SCZ = 2.3, seqZ = (i) => 3.1 + 0.9 * i, ROW_X = 0.45, BT_X = 3.85, BTTZ = 6.55;   // 序列
  const FNZ = 0.1, FN_X = 6.7, MAN_X = 9.15, VRZ = 1.75;               // 函数牌、小人、右边的结果牌

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线框：一圈短条，平躺，原点在框心
  function dashRect(w, d, col, t = 0.06) {
    const g = new THREE.Group(), DL = 0.24, GAP = 0.14;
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
  // 一块印着字的平板，原点在底面中心；lines 多于一行时各占一等份。o.opacity 半透明，o.dash 虚线边的颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.12, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.78) => plate(t, w, d, col, { h: 0.1 });
  const gold = (t, w, d) => plate(t, w, d, GOLD, { h: 0.12 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY });
  // 套环：垫在一行下面、四边露出来的一块薄板。userData.tint = 要改色的那块
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  // 号码牌：块号。userData.tint = 牌身
  function chip(b) {
    const g = new THREE.Group(), m = K.box(0.84, 0.13, 0.9, PAPER, 0.06);
    g.add(m, K.at(K.silk(String(b), 0.7, 0.8, { ink: INK }), 0, 0.142, 0));
    g.userData.tint = m;
    return noShadow(g);
  }
  // 箭头：沿自己的 +x，摆到 a → b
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
  // 调用方线程：橙色小人
  function person() {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, CALL, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), CALL, { edges: false }), 0, 0.85, 0));
    return g;
  }

  // ── 常驻：地板、六块台面、四样成员的名牌和格子
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const [x0, x1] of [[-9.55, -4.45], [-4.25, 4.45], [4.65, 9.55]]) for (const [z0, z1] of [[-6.85, -1.05], [-0.6, 6.85]]) {
    put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  }
  // 后左：哈希表
  put(group, plate('hash_to_block_id · 字典', 4.9, 0.55, NAME), L_X, PT, -6.5);
  [['哈希值', -8.2, 1.8], ['块号', -5.6, 1.4]].forEach(([t, x, w]) => put(group, K.silk(t, w, 0.5, { ink: DGREY }), x, PT + 0.012, -5.95));
  // 后中：blocks
  put(group, plate('blocks · 5 条 Block 记录', 6.8, 0.55, NAME), TAB_X, PT, -6.5);
  [['block_id', ID_X, 1.0], ['ref_count', REF_X, 1.6], ['hash', HSH_X, 1.5], ['token_ids', TOK_X, 2.3]].forEach(([t, x, w]) =>
    put(group, K.silk(t, w, 0.5, { ink: DGREY }), x, PT + 0.012, -5.95));
  for (let i = 0; i < 5; i++) put(group, cell(String(i), 1.0, LGREY, 0.8), ID_X, PT, rowZ(i));
  // 后右：空闲队列、已用集合
  put(group, plate('free_block_ids · 双端队列', 4.8, 0.55, NAME), R_X, PT, -6.5);
  put(group, noShadow(K.box(4.8, 0.05, 1.25, TRAYC, 0.08)), R_X, PT, QZ);
  put(group, K.silk('← 左边取 · 还回的接右边', 4.7, 0.5, { ink: DGREY }), R_X, PT + 0.012, -4.45);
  put(group, plate('used_block_ids · 集合', 4.8, 0.55, NAME), R_X, PT, -3.8);
  put(group, noShadow(K.box(4.8, 0.05, 1.25, TRAYC, 0.08)), R_X, PT, UZ);
  put(group, K.silk('集合不分先后，按块号摆', 4.7, 0.5, { ink: DGREY }), R_X, PT + 0.012, -1.65);

  // ── 数据
  const T0 = 's0…s255', T1 = 's256…s511', T2 = 'a0…a254, A#1', HS = ['h0', 'h1', 'h2'];
  // 5 条记录：[ref_count, hash, token_ids]；n = 前 n 块登记过哈希（本例只有块 0、1、2 会写满）
  const blk = (refs, n = 0) => refs.map((r, i) => [r, i < n ? HS[i] : null, i < n ? [T0, T1, T2][i] : null]);
  const S0 = 'block(0)：s0…s255', S1 = 'block(1)：s256…s511';
  const SEQ = {
    A767: ['序列 A · 767 个 token', [S0, S1, 'block(2)：a0…a254（255 个）']],
    A768: ['序列 A · 768 个 token', [S0, S1, 'block(2)：a0…a254, A#1']],
    A769: ['序列 A · 769 个 token', [S0, S1, 'block(2)：a0…a254, A#1', 'block(3)：A#2（1 个）']],
    B530: ['序列 B · 530 个 token', [S0, S1, 'block(2)：b0…b17（18 个）']],
    B533: ['序列 B · 533 个 token', [S0, S1, 'block(2)：b0…b17, B#1…B#3']],
    C10: ['序列 C · 10 个 token', ['block(0)：c0…c9（10 个）']],
    C12: ['序列 C · 12 个 token', ['block(0)：c0…c9, C#1, C#2']],
    D532: ['序列 D · 532 个 token', [S0, S1, 'block(2)：D 的问题（20 个）']],
  };

  // ── 状态 → 画面。所有会变的东西都是"条目"：按名字建一次，之后只改显隐和位置（和颜色）
  // 状态字段（都可省）：
  //   fn [函数, 小字]      前右的函数牌 + 小人（缺省 = 此刻没有函数在跑，小人也不画）
  //   B blk(...)           5 条记录      hot ['r0', 'h1', 't2' …]  这一步读 / 写的格子（r = ref_count，h = hash，t = token_ids）
  //   free [..] / used [..]  号码牌在哪   chipHot [块号]  这一步挪的 / 读的号码牌   qHot  这一步数了整条空闲队列
  //   tab 0..3             哈希表登记了前几项（h0, h1, h2）   tabHot k  这一步读 / 写的那一项   into  h → 哈希表的箭头
  //   h '-1' | 'h0' …      局部变量 h    hHot  这一步刚赋值
  //   mach { pre, tok }    算哈希的台子：前缀（null = 不喂）和这一段 token
  //   seq 'A767' …         当前序列      row i / rowHot  正在处理第 i 段（套环变橙 = 这一步挪到这里或读它）   mark i  只圈出这一段   skip i  这一段不查
  //   cached '0'           num_cached_tokens   cachedHot   bt [块号…] / btHot [下标…] / btGhost 下标  块表（ghost = 要一块、还没有）
  //   ptr [名字, 行, 橙]   指着某条记录的变量（block_id / block）
  //   cnt [[名字, 值, 橙]…]  局部变量两行     vl / vr [两行]  左 / 右的结果牌（墨色）    banner 'hypo' | 'jump'
  function build(s, want) {
    const hot = new Set(s.hot || []);
    // blocks 的格子
    (s.B || blk([0, 0, 0, 0, 0])).forEach(([ref, hs, tok], i) => {
      const z = rowZ(i), hc = (k) => (hot.has(k + i) ? CALL : PAPER);
      want(`ref${i}|${ref}|${hc('r')}`, () => cell(String(ref), 1.6, hc('r'), 0.8), [REF_X, PT, z]);
      if (hs) {
        if (hot.has('h' + i)) want('hring' + i, () => ring(1.7, 0.96), [HSH_X, PT, z], CALL);
        want(`hsh${i}|${hs}`, () => gold(hs, 1.4, 0.72), [HSH_X, PT, z]);
      } else want(`hsh${i}|-1|${hc('h')}`, () => cell('-1', 1.5, hc('h'), 0.8), [HSH_X, PT, z]);
      want(`tok${i}|${tok || '[]'}|${hc('t')}`, () => cell(tok || '[]', 2.3, hc('t'), 0.8), [TOK_X, PT, z]);
    });
    // 号码牌：在空闲队列里按顺序排，在已用集合里按块号摆
    const free = s.free || [0, 1, 2, 3, 4], used = s.used || [], ch = new Set(s.chipHot || []);
    for (let b = 0; b < 5; b++) {
      const j = free.indexOf(b), p = j >= 0 ? [qX(j), PT + 0.05, QZ] : used.includes(b) ? [qX(b), PT + 0.05, UZ] : null;
      if (p) want('chip' + b, () => chip(b), p, ch.has(b) ? CALL : PAPER);
    }
    if (s.qHot) want('qring', () => ring(5.0, 1.45, 0.03), [R_X, PT, QZ], CALL);   // 比托盘矮，只露出一圈边
    // 哈希表
    for (let k = 0; k < 3; k++) {
      const z = entZ(k);
      if (k < (s.tab || 0)) {
        if (s.tabHot === k) want('ering' + k, () => ring(4.85, 1.1), [L_X, PT, z], CALL);
        want('ekey' + k, () => gold(HS[k], 1.8, 0.85), [-8.2, PT, z]);
        want('earr' + k, () => K.silk('→', 0.6, 0.6, { ink: INK }), [-6.95, PT + 0.012, z]);
        want('eval' + k, () => cell(String(k), 1.4, PAPER, 0.85), [-5.6, PT, z]);
      } else want('eempty' + k, () => ghost('空', 4.6, 0.85), [L_X, PT, z]);
    }
    // 局部变量 h + 算哈希的台子
    if (s.h != null) {
      want('htag', () => plate('h', 0.9, 0.75, NAME), [-8.95, PT, HZ]);
      if (s.hHot) want('hvring', () => ring(2.6, 0.95), [HV_X, PT, HZ], CALL);
      want('hval|' + s.h, () => (s.h === '-1' ? cell('-1', 2.4, PAPER, 0.75) : gold(s.h, 2.4, 0.75)), [HV_X, PT, HZ]);
    }
    if (s.into) arr(want, 'into', [HV_X, Y, HZ - 0.42], [HV_X, Y, -1.25], CALL);
    if (s.mach) {
      const m = s.mach;
      want('xxh', () => { const g = new THREE.Group(); g.add(K.box(2.8, 0.3, 0.9, MGREY, 0.08), K.at(K.silk('xxh64', 2.6, 0.8, { ink: INK }), 0, 0.312, 0)); return noShadow(g); }, [HV_X, PT, BZ]);
      want('pre|' + (m.pre || '-'), () => (m.pre ? plate(['前缀', m.pre + ' 的 8 字节', '小端'], 2.3, 2.0, GOLD) : ghost(['前缀', 'h = -1', '不喂'], 2.3, 2.0)), [PRE_X, PT, IZ]);
      want('par', () => K.silk('‖', 0.4, 0.9, { ink: INK }), [-6.9, PT + 0.012, IZ]);
      want('tin|' + m.tok + '|' + s.row, () => plate(['block(' + s.row + ')', m.tok, '的字节'], 2.3, 2.0, PAPER), [TIN_X, PT, IZ]);
      arr(want, 'a-pre', [PRE_X + 0.2, Y, IZ - 1.05], [HV_X - 0.7, Y, BZ + 0.48]);
      arr(want, 'a-tin', [TIN_X - 0.2, Y, IZ - 1.05], [HV_X + 0.7, Y, BZ + 0.48]);
      arr(want, 'a-out', [HV_X, Y, BZ - 0.48], [HV_X, Y, HZ + 0.42]);
    }
    // 局部变量（计数类）
    (s.cnt || []).forEach(([name, val, hv], k) => {
      want(`ctag${k}|${name}`, () => plate(name, 4.5, 0.72, NAME), [CT_X, PT, cntZ(k)]);
      want(`cval${k}|${val}|${hv ? 1 : 0}`, () => cell(val, 2.1, hv ? CALL : PAPER, 0.72), [CV_X, PT, cntZ(k)]);
    });
    // 当前序列
    if (s.seq) {
      const [head, rows] = SEQ[s.seq];
      want('seqtag', () => plate('seq', 1.6, 0.7, NAME), [LANE_X, PT, SHZ]);
      want('seqhead|' + head, () => cell(head, 6.7, PAPER, 0.7), [TAB_X, PT, SHZ]);
      if (s.cached != null) want(`cached|${s.cached}|${s.cachedHot ? 1 : 0}`, () => cell('num_cached_tokens = ' + s.cached, 6.7, s.cachedHot ? CALL : LGREY, 0.62), [TAB_X, PT, SCZ]);
      rows.forEach((t, i) => want(`srow${i}|${t}`, () => cell(t, 5.6, PAPER, 0.8), [ROW_X, PT, seqZ(i)]));
      if (s.row != null) {
        want('iring', () => ring(5.85, 1.0), [ROW_X, PT, seqZ(s.row)], s.rowHot ? CALL : GREY);
        want('itag' + s.row, () => plate('i = ' + s.row, 1.6, 0.7, NAME), [LANE_X, PT, seqZ(s.row)]);
      } else if (s.mark != null) want('iring', () => ring(5.85, 1.0), [ROW_X, PT, seqZ(s.mark)], CALL);   // 只圈出这一段，没有循环变量
      if (s.skip != null) want('skip' + s.skip, () => ghost('不查', 1.6, 0.7), [LANE_X, PT, seqZ(s.skip)]);
      const bh = new Set(s.btHot || []);
      (s.bt || []).forEach((b, i) => want(`bt${i}|${b}|${bh.has(i) ? 1 : 0}`, () => {
        const g = chip(b);
        if (bh.has(i)) K.paint(g.userData.tint, CALL);
        return g;
      }, [BT_X, PT, seqZ(i)]));
      if (s.btGhost != null) want('btghost' + s.btGhost, () => ghost('?', 0.9, 0.8), [BT_X, PT, seqZ(s.btGhost)]);
      want('bttag', () => plate('block_table', 2.2, 0.5, NAME), [3.3, PT, BTTZ]);
    }
    // 指着某条记录的变量
    if (s.ptr) {
      const [name, r, hv] = s.ptr;
      want('bring', () => ring(6.95, 0.86), [TAB_X, PT, rowZ(r)], hv ? CALL : GREY);
      want(`ptag|${name}|${r}`, () => plate(name, 1.6, 0.66, NAME), [LANE_X, PT, rowZ(r)]);
    }
    // 函数牌 + 小人
    if (s.fn) {
      want('fn|' + s.fn.join('|'), () => plate(s.fn, 3.9, 1.4, FNC), [FN_X, PT, FNZ]);
      want('man', person, [MAN_X, PT, FNZ]);
    }
    // 结果牌、横幅
    if (s.vl) want('vl|' + s.vl.join('|'), () => plate(s.vl, 4.9, 1.7, INK), [L_X, PT, VLZ]);
    if (s.vr) want('vr|' + s.vr.join('|'), () => plate(s.vr, 4.7, 1.5, INK), [R_X, PT, VRZ]);
    if (s.banner === 'hypo') {
      want('hypoB', () => { const g = new THREE.Group(); g.add(K.box(4.85, 0.06, 1.75, INK, 0.08)); g.add(K.at(plate(['假设：预算用默认的 16384', 'A、B 在第 1 步一起调度'], 4.7, 1.6, PAPER, { h: 0.06, dash: INK }), 0, 0.06, 0)); return noShadow(g); }, [R_X, PT, 0.25]);
      want('hypoF', () => dashRect(W - 0.25, D - 0.25, INK, 0.1), [0, PT + 0.01, 0]);
    }
    if (s.banner === 'jump') {
      want('jumpB', () => { const g = new THREE.Group(); g.add(K.box(6.7, 0.06, 2.35, INK, 0.1)); g.add(K.at(plate(['跳时间：到引擎第 258 步之后', 'A、B、C 都结束了'], 6.55, 2.2, PAPER, { h: 0.06 }), 0, 0.06, 0)); return noShadow(g); }, [TAB_X, PT, 0.65]);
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
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });   // 刚出现的直接出现在目的地，不满场飞
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 镜头和标注锚点
  const top = (x, z, dy = 0.12) => [x, PT + dy, z];
  const cellAt = (col, i) => top({ r: REF_X, h: HSH_X, t: TOK_X, id: ID_X }[col], rowZ(i));
  const entAt = (k) => top(-7.0, entZ(k)), laneAt = (z) => top(LANE_X, z), seqAt = (i) => top(ROW_X, seqZ(i)), btAt = (i) => top(BT_X, seqZ(i), 0.14);
  const hAt = top(HV_X, HZ), preAt = top(PRE_X, IZ), tinAt = top(TIN_X, IZ), vlAt = top(L_X, VLZ), vrAt = top(R_X, VRZ);
  const cntAt = (k) => top(CV_X, cntZ(k)), qAt = (j) => top(qX(j), QZ, 0.19), uAt = (b) => top(qX(b), UZ, 0.19), qTrayAt = top(R_X, QZ, 0.06);

  // ── 每一步的底子
  const fn1 = (f) => [f, 'engine 第 1 步 · 调度'], fn2 = (f) => [f, 'engine 第 2 步 · 调度'], fn4 = (f, w = '调度') => [f, 'engine 第 4 步 · ' + w];
  const AFTER_A = { B: blk([1, 1, 1, 0, 0]), free: [3, 4], used: [0, 1, 2] };             // 第 1 步分完 A
  const AFTER_H1 = { ...AFTER_A, B: blk([1, 1, 1, 0, 0], 2), tab: 2 };                      // 第 1 步记账之后
  const CA_B = { ...AFTER_H1, fn: fn2('can_allocate(B)'), seq: 'B530', skip: 2 };            // 第 2 步，问 B
  const AFTER_C = { B: blk([2, 2, 1, 1, 1], 2), free: [], used: [0, 1, 2, 3, 4], tab: 2 };   // 第 2 步分完 A、B、C
  const AFTER_H2 = { ...AFTER_C, B: blk([2, 2, 1, 1, 1], 3), tab: 3 };                      // 第 3 步记账之后
  const END = { B: blk([0, 0, 0, 0, 0], 3), free: [3, 4, 2, 1, 0], used: [], tab: 3 };      // A、C 都结束之后

  const steps = [
    { title: '开机：5 个空块',
      text: 'GPU 显存里的 KV 缓存（模型给每个 token 算出的 K、V 两组向量，后面的 token 做注意力时要回头读）被切成固定大小的块，每块装 256 个 token。BlockManager 只记账：哪块给了谁、几条序列在共用、块里是哪段 token，不碰显存本身。建调度器时建好它：本例假设 5 块（真实是几百到几千块），全部空闲，0…4 排在空闲队列里；已用集合和哈希表都是空的。',
      code: ['nanovllm/engine/block_manager.py', 28, 33],
      view: [-9.9, -7.0, 9.9, 0.9],
      state: { fn: ['BlockManager(5, 256)', '建调度器时 · __init__'] },
      notes: [
        { at: cellAt('t', 2), title: '一块一条记录', text: 'block_id 是块号；ref_count 是几条序列在用这块；hash 是 -1 表示还没有哈希；token_ids 是块写满时记下的那 256 个 token。' },
        { at: qAt(2), title: '空闲队列', text: '分配从左边取，还回来的接在右边，所以号码的先后有意义。' },
        { at: entAt(1), title: '哈希表', text: '块的哈希 → 块号。前缀缓存（几条请求开头相同时，开头那几块只算一次、大家共用）靠它找块。' },
      ] },
    { title: 'A 来要块：先准备',
      text: '引擎第 1 步，调度器先做 prefill（把提示词整段算一遍，K/V 写进块里）。等待队列排头是 A，它还没有块，调度器先问 can_allocate(A)：要几块新的，开头有几块能用现成的。A 有 767 个 token，num_blocks = (767 + 255) // 256 = 3；block(i) 就是第 i 段 256 个 token，第 2 段只有 255 个。局部变量 h 从 -1 起，num_cached_blocks 从 0 起，num_new_blocks 先记 3。循环只走前 2 段。',
      code: ['nanovllm/engine/block_manager.py', 58, 62],
      view: [-9.9, -0.7, 9.9, 6.3],
      state: { fn: fn1('can_allocate(A)'), seq: 'A767', skip: 2, h: '-1', hHot: 1, cnt: [['num_cached_blocks', '0', 1], ['num_new_blocks', '3', 1]] },
      notes: [
        { at: seqAt(1), title: '一段就是一块', text: 'block(i) = token_ids[i×256 : (i+1)×256]（sequence.py:63-65）。767 个向上取整是 3 块（sequence.py:55-57）。' },
        { at: laneAt(seqZ(2)), title: '最后一段不查', text: 'range(num_blocks - 1)：只查到倒数第二段。为什么，到 B 那里再说。' },
        { at: cntAt(1), title: 'num_new_blocks = 3', text: '先按 3 块都要新的算；命中一块正被别人用着的块，再减一。' },
      ] },
    { title: '第 0 块算出 h0',
      text: 'i = 0：取出 block(0)，也就是 s0…s255，交给 compute_hash（第 63-64 行）。它用 xxh64——一种很快的哈希，把任意字节压成一个 64 位整数。前缀 h 现在是 -1，什么都不喂；再把这 256 个 token 的字节喂进去，得到一个数，这里叫它 h0。h 变成 h0。',
      code: ['nanovllm/engine/block_manager.py', 36, 41],
      view: [-9.9, -0.7, 4.5, 5.1],
      state: { fn: fn1('can_allocate(A)'), seq: 'A767', skip: 2, row: 0, rowHot: 1, mach: { pre: null, tok: 's0…s255' }, h: 'h0', hHot: 1, cnt: [['num_cached_blocks', '0'], ['num_new_blocks', '3']] },
      notes: [
        { at: preAt, title: '没有前缀', text: 'h = -1 时跳过第 38-39 行，只喂 token。' },
        { at: tinAt, title: 'token 的字节', text: 'np.array(token_ids).tobytes()：把 token 号排成整数数组，按字节喂进去（第 40 行）。' },
        { at: hAt, title: 'h = h0', text: '金色 = 算定的值。h0 代表“从头开始的这 256 个 token”。' },
      ] },
    { title: '查表：没有，停',
      text: '拿 h0 查 hash_to_block_id：表是空的，get 返回 -1，于是 break，循环一轮就结束，num_cached_blocks 还是 0。前缀缓存只认从第 0 块起连续命中的块：第一块没命中，后面的就不再查。',
      code: ['nanovllm/engine/block_manager.py', 65, 67],
      view: [-9.9, -7.0, -0.5, 2.9],
      state: { fn: fn1('can_allocate(A)'), seq: 'A767', skip: 2, row: 0, h: 'h0', into: 1, vl: ['h0 在表里吗？', '没有（-1）→ break'], cnt: [['num_cached_blocks', '0'], ['num_new_blocks', '3']] },
      notes: [
        { at: entAt(1), title: '表还是空的', text: '块要写满、并且等这一步算完记账时才登记哈希。此刻一块都没登记过。' },
        { at: vlAt, title: '比较结果', text: '查不到就停：第 1 段连哈希都不算。' },
      ] },
    { title: '空闲够，返回 0',
      text: '循环结束，看空闲块够不够：空闲队列里 5 块，A 要 3 块新的，5 ≥ 3，够。返回 num_cached_blocks，也就是 0：A 开头没有能共用的块。要是不够会返回 -1，调度器这一轮的 prefill 就停下（scheduler.py:36-38）。',
      code: ['nanovllm/engine/block_manager.py', 71, 73],
      view: [-4.4, -7.0, 9.9, 2.6],
      state: { fn: fn1('can_allocate(A)'), seq: 'A767', skip: 2, qHot: 1, vr: ['空闲 5 块 对 要 3 块', '够 → 返回 0'], cnt: [['num_cached_blocks', '0'], ['num_new_blocks', '3']] },
      notes: [
        { at: qTrayAt, title: '数的是这一排', text: 'len(free_block_ids) = 5。' },
        { at: vrAt, title: '比较结果', text: '空闲块数对 num_new_blocks。' },
      ] },
    { title: '从左边取 0、1、2',
      text: '调度器接着调 allocate(A, 0)。没有命中的块，直接走第二个循环（第 90-91 行），给 3 段各调一次 _allocate_block：从空闲队列左边取一个号，确认 ref_count 是 0，reset 把 ref_count 置 1、hash 和 token_ids 清空，再把号放进已用集合。依次取到 0、1、2，记进 A 的 block_table，空闲队列剩 [3, 4]。注意是按全长 767 一次给足 3 块：本例一步最多算 512 个 token（演示参数，默认 16384），这一步 A 只算前 512 个。',
      code: ['nanovllm/engine/block_manager.py', 43, 51],
      view: [-2.5, -7.0, 9.9, 5.3],
      state: { fn: fn1('allocate(A, 0)'), seq: 'A767', ...AFTER_A, hot: ['r0', 'r1', 'r2'], chipHot: [0, 1, 2], bt: [0, 1, 2], btHot: [0, 1, 2], cached: '0', cachedHot: 1, cnt: [['num_cached_blocks', '0']] },
      notes: [
        { at: uAt(1), title: '0、1、2 进了已用集合', text: '号码从空闲队列左边出来，挪进已用集合；橙色 = 这一步挪的。剩下的 3、4 往左补上。' },
        { at: cellAt('r', 1), title: 'ref_count 置 1', text: 'reset：引用计数 1，hash 回到 -1，token_ids 清空。' },
        { at: btAt(1), title: 'A 的块表', text: 'block_table = [0, 1, 2]：A 第 i 段的 K/V 存在块表第 i 个号的块里。num_cached_tokens = 0 × 256 = 0。' },
      ] },
    { title: '记账：哪几块满了',
      text: 'GPU 把这一步的 512 个 token 算完、K/V 写进块 0、1 之后，调度器记账（postprocess）时对每条序列调 hash_blocks（scheduler.py:83）：把这一步刚写满的块登记进哈希表。start = 已缓存的 0 // 256 = 0，end = (0 + 这一步算的 512) // 256 = 2，处理第 0、1 段；第 2 段还没写满，不登记。哈希只在这时登记：同一步里分配块的时候，表里还查不到它们。',
      code: ['nanovllm/engine/block_manager.py', 110, 113],
      view: [-4.4, -0.7, 9.9, 5.3],
      state: { fn: ['hash_blocks(A)', 'engine 第 1 步 · 算完后记账'], seq: 'A767', ...AFTER_A, bt: [0, 1, 2], cached: '0', cnt: [['start', '0', 1], ['end', '2', 1]], vr: ['start = 0 // 256 = 0', 'end = (0 + 512) // 256 = 2'] },
      notes: [
        { at: vrAt, title: '起点和终点', text: '0 是 num_cached_tokens，512 是这一步算的 num_scheduled_tokens。' },
        { at: cntAt(1), title: 'end = 2', text: 'range(start, end) 走第 0、1 段。' },
        { at: seqAt(2), title: '第 2 段没满', text: '255 个，还差 1 个；引擎第 3 步才写满。' },
      ] },
    { title: '块 0 登记 h0',
      text: 'start 是 0，前面没有块，h 从 -1 起。i = 0：block = blocks[block_table[0]]，就是块 0；h = compute_hash(s0…s255, -1) = h0，和刚才查表时算的是同一个数。block.update 把 h0 和这 256 个 token 记进块 0 的记录，再登记 hash_to_block_id[h0] = 0。',
      code: ['nanovllm/engine/block_manager.py', 114, 120],
      view: [-9.9, -7.0, 4.5, 5.1],
      state: { fn: ['hash_blocks(A)', 'engine 第 1 步 · 算完后记账'], seq: 'A767', ...AFTER_A, B: blk([1, 1, 1, 0, 0], 1), tab: 1, tabHot: 0, into: 1, hot: ['h0', 't0'], bt: [0, 1, 2], cached: '0', row: 0, rowHot: 1, mach: { pre: null, tok: 's0…s255' }, h: 'h0', hHot: 1, ptr: ['block', 0, 1], cnt: [['start', '0'], ['end', '2']] },
      notes: [
        { at: cellAt('t', 0), title: '块 0 记下 h0 和 token', text: 'update 同时存下 token_ids：以后有人命中这一块，要拿它逐个核对。' },
        { at: entAt(0), title: '登记 h0 → 0', text: '以后谁算出 h0，就知道去找块 0。' },
        { at: laneAt(rowZ(0)), title: 'block', text: 'hash_blocks 的局部变量：这一轮处理的那条记录。' },
      ] },
    { title: '块 1：把 h0 也喂进去',
      text: 'i = 1：block 是块 1。这回 h 已经是 h0，compute_hash 先喂 h0 的 8 个字节（小端），再喂 s256…s511，得到 h1。所以 h1 代表的是“s0…s511 这一整段”：同样的 s256…s511，前面那块不一样，算出来就不是 h1。块 1 记下 h1 和 token，登记 h1 → 1。',
      code: ['nanovllm/engine/block_manager.py', 115, 120],
      view: [-9.9, -7.0, 4.5, 5.1],
      state: { fn: ['hash_blocks(A)', 'engine 第 1 步 · 算完后记账'], seq: 'A767', ...AFTER_H1, tabHot: 1, into: 1, hot: ['h1', 't1'], bt: [0, 1, 2], cached: '0', row: 1, rowHot: 1, mach: { pre: 'h0', tok: 's256…s511' }, h: 'h1', hHot: 1, ptr: ['block', 1, 1], cnt: [['start', '0'], ['end', '2']] },
      notes: [
        { at: preAt, title: '哈希是一条链', text: '前一块的哈希当前缀喂进去（第 39、118 行）：h1 里含着 h0，h0 里含着 s0…s255。' },
        { at: hAt, title: 'h = h1', text: '后面要是还有满块，就拿 h1 当前缀。' },
        { at: entAt(1), title: '登记 h1 → 1', text: '第 1 步记账完：表里两项，块 0、1 都有了哈希。' },
      ] },
    { title: 'B 的第 0 块：查到块 0',
      text: '引擎第 2 步。A 已经有块，直接排上剩下的 255 个；接着轮到 B（530 个 token = S 的 512 个 + 自己的 18 个），调度器问 can_allocate(B)：也是 3 块，只查前 2 段。i = 0：block(0) 也是 s0…s255，没有前缀，和 A 的第 0 段算出来的一样，还是 h0。这回表里有：h0 → 0，于是 block_id = 0。',
      code: ['nanovllm/engine/block_manager.py', 62, 65],
      view: [-9.9, -7.0, 4.5, 5.1],
      state: { ...CA_B, tabHot: 0, into: 1, row: 0, rowHot: 1, mach: { pre: null, tok: 's0…s255' }, h: 'h0', hHot: 1, ptr: ['block_id', 0, 1], cnt: [['num_cached_blocks', '0'], ['num_new_blocks', '3']] },
      notes: [
        { at: entAt(0), title: '查到了', text: 'get(h0) 返回 0。橙色 = 这一步读的那一项。' },
        { at: laneAt(rowZ(0)), title: 'block_id = 0', text: '局部变量 block_id 指着块 0 的记录。' },
        { at: hAt, title: '同一个 h0', text: '和 A 的第 0 段算出来的一样：内容一样，前缀（都没有）也一样。' },
      ] },
    { title: '逐个比 token：命中',
      text: '哈希对上了还要再核一遍：拿块 0 记下的 token_ids 和 B 的 block(0) 逐个比（第 66 行）。哈希把内容压成一个 64 位数，不同内容碰巧算出同一个数（哈希碰撞）的可能极小，但不是零；逐个比一遍，碰上了也不会认错块。256 个全相同 → 命中，num_cached_blocks 变成 1。',
      code: ['nanovllm/engine/block_manager.py', 66, 68],
      view: [-9.9, -7.0, 4.5, 3.6],
      state: { ...CA_B, hot: ['t0'], row: 0, rowHot: 1, h: 'h0', ptr: ['block_id', 0, 0], vl: ['blocks[0].token_ids 对 block(0)', '256 个逐个相同 → 命中'], cnt: [['num_cached_blocks', '1', 1], ['num_new_blocks', '3']] },
      notes: [
        { at: cellAt('t', 0), title: '块 0 记下的 token', text: '第 1 步记账时 update 存下的 s0…s255。' },
        { at: vlAt, title: '比较结果', text: '有一个不同就当没命中，break。' },
        { at: cntAt(0), title: 'num_cached_blocks = 1', text: '开头 1 块能用现成的。' },
      ] },
    { title: '块 0 有人用：少要一块',
      text: '块 0 的号在已用集合里：A 正用着它，B 直接共用，不必再从空闲队列拿一块，num_new_blocks 从 3 减到 2。要是命中的块没人在用、号还在空闲队列里，就不减——它得从空闲队列里摘出来，照样占掉一个空闲名额（尾声的 D 就是这样）。',
      code: ['nanovllm/engine/block_manager.py', 69, 70],
      view: [-4.4, -7.0, 9.9, 2.6],
      state: { ...CA_B, chipHot: [0], row: 0, h: 'h0', ptr: ['block_id', 0, 0], vr: ['块 0 在 used_block_ids 里？', '在 → 少要一块新的'], cnt: [['num_cached_blocks', '1'], ['num_new_blocks', '2', 1]] },
      notes: [
        { at: uAt(0), title: '0 在集合里', text: '橙色 = 这一步查的号。' },
        { at: cntAt(1), title: 'num_new_blocks = 2', text: '还要 2 块新的。' },
      ] },
    { title: '第 1 块照此类推',
      text: 'i = 1，照此类推：先喂 h 现在的值 h0 的 8 个字节、再喂 s256…s511，算出 h1；表里 h1 → 1；块 1 记下的 token 和 B 的 block(1) 逐个相同；块 1 也在已用集合里。于是 num_cached_blocks = 2，num_new_blocks = 1。',
      code: ['nanovllm/engine/block_manager.py', 62, 70],
      view: [-9.9, -7.0, 4.5, 5.1],
      state: { ...CA_B, tabHot: 1, into: 1, hot: ['t1'], row: 1, rowHot: 1, mach: { pre: 'h0', tok: 's256…s511' }, h: 'h1', hHot: 1, ptr: ['block_id', 1, 1], cnt: [['num_cached_blocks', '2', 1], ['num_new_blocks', '1', 1]] },
      notes: [
        { at: preAt, title: '前缀是 h0', text: 'B 的第 0 段和 A 的一样，h0 才一样，第 1 段才能算出同一个 h1。' },
        { at: entAt(1), title: '查到块 1', text: '再核对 token、再查已用集合，和第 0 段一样。' },
        { at: cntAt(0), title: '2 块命中，还要 1 块', text: '两个计数同时变了，所以都是橙色。' },
      ] },
    { title: '最后一段不查，返回 2',
      text: '循环只到 i = 1（第 62 行）：B 的第 2 段（b0…b17）不查。这一段本来也没写满、不会有哈希；但就算提示词正好是 256 的整数倍，最后一段也不查。源码没写为什么。【推断】要是整段提示词都命中，这一步就没有 token 要算，也拿不到预测下一个 token 的结果；留下最后一段，保证至少算一个。然后看空闲：2 块 ≥ 还要的 1 块，返回 2。',
      code: ['nanovllm/engine/block_manager.py', 71, 73],
      view: [-4.4, -7.0, 9.9, 5.3],
      state: { ...CA_B, qHot: 1, vr: ['空闲 2 块 对 还要 1 块', '够 → 返回 2'], cnt: [['num_cached_blocks', '2'], ['num_new_blocks', '1']] },
      notes: [
        { at: laneAt(seqZ(2)), title: '不查的一段', text: 'range(num_blocks - 1) 根本走不到它。' },
        { at: vrAt, title: '比较结果', text: '空闲队列里还有 3、4 两块。' },
        { at: cntAt(0), title: '返回的就是它', text: 'num_cached_blocks = 2：开头 2 块用现成的。' },
      ] },
    { title: '块 0、1 引用加 1',
      text: 'allocate(B, 2) 先走命中的 2 段：重新算 h0、h1 查表（第 79-81 行），拿到块 0、1。两块都在已用集合里，只把 ref_count 加 1：1 → 2，现在 A、B 两条序列共用它们；块号记进 B 的 block_table：[0, 1]。块 0、1 里是第 1 步替 A 算好的 s0…s511 的 K/V，B 不用再算这 512 个 token。',
      code: ['nanovllm/engine/block_manager.py', 78, 89],
      view: [-4.4, -7.0, 4.6, 5.3],
      state: { ...AFTER_H1, fn: fn2('allocate(B, 2)'), seq: 'B530', B: blk([2, 2, 1, 0, 0], 2), hot: ['r0', 'r1'], bt: [0, 1], btHot: [0, 1], cnt: [['num_cached_blocks', '2']] },
      notes: [
        { at: cellAt('r', 0), title: 'ref_count 1 → 2', text: '几条序列在用这块。降到 0 才算没人用。' },
        { at: btAt(1), title: 'B 的块表 [0, 1]', text: 'B 的前两段指向和 A 同样的两块。' },
      ] },
    { title: '新块：从左边取 3',
      text: '剩下的第 2 段要新的：_allocate_block 从空闲队列左边取出 3（ref_count 置 1、放进已用集合），B 的块表成了 [0, 1, 3]。最后 num_cached_tokens = 2 × 256 = 512：这一步 B 只算后面 18 个 token。',
      code: ['nanovllm/engine/block_manager.py', 90, 92],
      view: [-4.4, -7.0, 9.9, 5.3],
      state: { ...AFTER_H1, fn: fn2('allocate(B, 2)'), seq: 'B530', B: blk([2, 2, 1, 1, 0], 2), free: [4], used: [0, 1, 2, 3], hot: ['r3'], chipHot: [3], bt: [0, 1, 3], btHot: [2], cached: '512', cachedHot: 1, ptr: ['block_id', 3, 1], cnt: [['num_cached_blocks', '2']] },
      notes: [
        { at: uAt(3), title: '3 进了已用集合', text: '空闲队列只剩 4。' },
        { at: top(TAB_X, SCZ), title: 'num_cached_tokens = 512', text: '调度器据此只给 B 排 530 − 512 = 18 个 token。' },
        { at: laneAt(rowZ(3)), title: 'block_id = 3', text: '_allocate_block 里的局部变量：刚取出的块。' },
      ] },
    { title: '假设：A、B 同一步来',
      text: '假设（本例没有这件事）：预算用默认的 16384，A 的 767 个一步就能算完，调度器在第 1 步分完 A 的块，紧接着问 can_allocate(B)。这时 h0、h1 还没登记——要等这一步算完、记账时才登记——表是空的，B 的第 0 段查不到；要 3 块新的，空闲只剩 2 块，返回 -1，B 这一步排不上（scheduler.py:36-38）。块足够多时（真实是上千块）这里会返回 0，B 另占 3 块、把 S 的 512 个再算一遍，不命中。本例 B 能命中，靠的是预算只有 512：A 被切成两步，第 1 步记账时 h0、h1 已经登记。',
      code: ['nanovllm/engine/block_manager.py', 65, 73],
      view: [-9.9, -7.0, 9.9, 3.0],
      state: { ...AFTER_A, seq: 'B530', skip: 2, row: 0, h: 'h0', banner: 'hypo', vl: ['h0 还没登记 → 查不到', '要 3 块、空闲 2 块 → -1'], cnt: [['num_cached_blocks', '0'], ['num_new_blocks', '3']] },
      notes: [
        { at: top(R_X, 0.25), title: '这是假设', text: '虚线框 = 假设。真实的第 1 步里 512 的预算全给了 A，B 根本没被问到。' },
        { at: entAt(1), title: '表还是空的', text: '同一步里刚分的块，哈希还没登记。' },
        { at: vlAt, title: '只有 5 块时', text: 'A 占了 3 块，空闲队列只剩 3、4，B 要 3 块，返回 -1。' },
      ] },
    { title: 'C 拿走块 4，空闲用光',
      text: '回到真实的第 2 步。B 之后是 C（10 个 token，1 块）：can_allocate(C) 的循环一轮都不走（只有 1 段，而最后一段不查），空闲 1 ≥ 1，返回 0；allocate 从左边取出 4。空闲队列空了，5 块全在已用集合里。',
      code: ['nanovllm/engine/block_manager.py', 43, 51],
      view: [-4.4, -7.0, 9.9, 3.6],
      state: { ...AFTER_C, fn: fn2('allocate(C, 0)'), seq: 'C10', hot: ['r4'], chipHot: [4], bt: [4], btHot: [0], ptr: ['block_id', 4, 1], cnt: [['num_cached_blocks', '0']] },
      notes: [
        { at: uAt(4), title: '4 进了已用集合', text: '5 个号都在这里了。' },
        { at: qTrayAt, title: '空闲队列空了', text: 'free_block_ids 里一个号都没有。' },
        { at: btAt(0), title: 'C 的块表 [4]', text: '这一步 A、B、C 一共算 283 个 token。' },
      ] },
    { title: '块 2 登记 h2',
      text: '引擎第 3 步是 decode：每条序列只算 1 个新 token。A 这次算的是第 2 步采出的 A#1（第 767 号位置），K/V 写进块 2 的最后一格，块 2 满了。记账时 hash_blocks(A)：start = 767 // 256 = 2，end = (767 + 1) // 256 = 3，只处理第 2 段。前缀从哪来？start > 0，就取前一块（块 1）记录里的 hash，也就是 h1（第 114 行）。h2 = compute_hash(a0…a254, A#1, h1)，块 2 记下 h2，登记 h2 → 2。',
      code: ['nanovllm/engine/block_manager.py', 110, 120],
      view: [-9.9, -7.0, 4.5, 5.3],
      state: { ...AFTER_H2, fn: ['hash_blocks(A)', 'engine 第 3 步 · 算完后记账'], seq: 'A768', tabHot: 2, into: 1, hot: ['h1', 'h2', 't2'], bt: [0, 1, 2], cached: '767', row: 2, rowHot: 1, mach: { pre: 'h1', tok: 'a0…a254, A#1' }, h: 'h2', hHot: 1, ptr: ['block', 2, 1], cnt: [['start', '2', 1], ['end', '3', 1]] },
      notes: [
        { at: cellAt('h', 1), title: '前缀取自块 1', text: '不是重新算 h0、h1，而是直接读块 1 记录里存着的哈希。' },
        { at: cellAt('t', 2), title: '块 2 记下 h2', text: 'token_ids 是 a0…a254 和 A#1，共 256 个。' },
        { at: entAt(2), title: '登记 h2 → 2', text: '表里三项。之后再没有块写满：B、C、A 后面的块都没满过。' },
      ] },
    { title: 'A 要新块：没有了',
      text: '第 3 步 A 又采出 A#2，现在 769 个 token。引擎第 4 步 decode 前，调度器先问 can_append(A)：769 % 256 = 1，说明 A#2 是第 4 段的第一个 token，要 1 块新的；空闲队列是空的，0 ≥ 1 不成立，返回 False。',
      code: ['nanovllm/engine/block_manager.py', 103, 104],
      view: [-2.5, -7.0, 9.9, 6.3],
      state: { ...AFTER_H2, fn: fn4('can_append(A)'), seq: 'A769', bt: [0, 1, 2], btGhost: 3, mark: 3, qHot: 1, vr: ['769 % 256 = 1 → 要 1 块', '空闲 0 块 → False'] },
      notes: [
        { at: seqAt(3), title: '第 4 段只有 A#2', text: '它的 K/V 要写进一块新块的第 0 格。' },
        { at: btAt(3), title: '还没有块', text: '虚线边的问号：要一块，此刻拿不到。' },
        { at: qTrayAt, title: '空闲 0 块', text: '5 块全被 A、B、C 占着。' },
      ] },
    { title: '抢占 C：块 4 还回来',
      text: 'A 拿不到块，调度器就抢占运行队列队尾的 C（最后进来的那条，scheduler.py:60-62）：C 退回等待队列，它的块全部还回来。deallocate(C) 走 C 的块表 [4]：块 4 的 ref_count 1 → 0，没人用了，_deallocate_block 把 4 移出已用集合、接到空闲队列右边（第 53-56 行）。C 的块表清空、num_cached_tokens 归 0，以后重新 prefill；它已生成的 2 个 token 留在 token 列表里，一起重算。',
      code: ['nanovllm/engine/block_manager.py', 94, 101],
      view: [-4.4, -7.0, 9.9, 3.0],
      state: { ...AFTER_H2, fn: fn4('deallocate(C)', '抢占 C'), seq: 'C12', B: blk([2, 2, 1, 1, 0], 3), free: [4], used: [0, 1, 2, 3], hot: ['r4'], chipHot: [4], cached: '0', cachedHot: 1, ptr: ['block_id', 4, 1] },
      notes: [
        { at: cellAt('r', 4), title: 'ref_count 1 → 0', text: '减到 0 才回收；块 4 只有 C 在用。' },
        { at: qAt(0), title: '4 回到空闲队列', text: '接在右边；队列原来是空的，所以它就在最左。' },
        { at: top(TAB_X, SCZ), title: 'C 的账清了', text: 'block_table 清空、num_cached_tokens = 0（第 100-101 行）。' },
      ] },
    { title: '块 4 给 A',
      text: '调度器回头再问 can_append(A)：空闲 1 ≥ 1，可以。may_append(A) 见 769 % 256 = 1，调 _allocate_block 从左边取出 4，接在 A 的块表后面：[0, 1, 2, 4]。块换主人时只重置这条记录（ref_count、hash、token_ids），显存里 C 留下的旧 K/V 不清；A#2 会写进块 4 的第 0 格。',
      code: ['nanovllm/engine/block_manager.py', 106, 108],
      view: [-4.4, -7.0, 9.9, 6.3],
      state: { ...AFTER_H2, fn: fn4('may_append(A)'), seq: 'A769', hot: ['r4'], chipHot: [4], bt: [0, 1, 2, 4], btHot: [3], ptr: ['block_id', 4, 1] },
      notes: [
        { at: btAt(3), title: 'A 的块表 [0, 1, 2, 4]', text: '第 4 段的 K/V 存在块 4。' },
        { at: uAt(4), title: '4 又进了已用集合', text: '空闲队列又空了。' },
      ] },
    { title: 'B 结束：倒着还',
      text: '同一步里 B 采到第 3 个 token，到了它的 max_tokens = 3，结束，记账时 deallocate(B)。倒着走它的块表 [0, 1, 3]：先块 3，ref_count 1 → 0，回空闲队列；再块 1、块 0，2 → 1，A 还在用，不回收。为什么倒着走？源码没说。【推断】一条序列越靠前的块越可能是和别人共有的前缀；倒着还，靠后的块先进空闲队列、先被重新分走，前缀块排在后面，哈希留得最久。',
      code: ['nanovllm/engine/block_manager.py', 94, 99],
      view: [-2.5, -7.0, 9.9, 5.3],
      state: { ...AFTER_H2, fn: fn4('deallocate(B)', 'B 结束'), seq: 'B533', B: blk([1, 1, 1, 0, 1], 3), free: [3], used: [0, 1, 2, 4], hot: ['r3', 'r1', 'r0'], chipHot: [3], bt: [0, 1, 3], btHot: [0, 1, 2], vr: ['倒着走：3 → 1 → 0', '3 归 0 回收；1、0 减到 1'] },
      notes: [
        { at: btAt(2), title: '从块表末尾往前', text: 'reversed(seq.block_table)（第 95 行）。' },
        { at: cellAt('r', 0), title: '块 0、1 还剩 1', text: '只剩 A 在用，号还在已用集合里。' },
        { at: qAt(0), title: '只回收了 3', text: '空闲队列 [3]。' },
      ] },
    { title: '跳时间：哈希还在',
      text: '跳过中间：第 5 步 C 重新 prefill 拿到块 3，第 10 步 C 结束、块 3 还回来；第 258 步 A 结束，倒着还 [4, 2, 1, 0]。现在 5 块都没人用，空闲队列是 [3, 4, 2, 1, 0]。还块只做两件事：移出已用集合、接到空闲队列右边，不碰哈希。所以块 0、1、2 的记录里 hash 和 token_ids 都还在，表里 h0、h1、h2 也还在。表项只在块被重新分走时删（第 47-48 行），或被别的块算出的同一个哈希覆盖（第 120 行）。',
      code: ['nanovllm/engine/block_manager.py', 53, 56],
      view: [-9.9, -7.0, 9.9, 2.0],
      state: { ...END, banner: 'jump' },
      notes: [
        { at: qAt(3), title: '前缀块排在队尾', text: 'A 倒着还，1、0 最后进队，下次分配最晚轮到它们。' },
        { at: cellAt('h', 1), title: '哈希没清', text: 'ref_count 都是 0，但 hash 和 token_ids 原样留着。' },
        { at: entAt(1), title: '表也没动', text: '没人用、但内容还在的块，仍然能被命中。' },
      ] },
    { title: '尾声 D：命中空闲的块',
      text: '第二次调 generate，来了 D（532 个 = S + 20 个新问题 token，3 块）。can_allocate(D)：第 0 段算出 h0 → 块 0，token 相同，命中；第 1 段 h1 → 块 1，也命中。但块 0、1 不在已用集合里——没人在用，只是哈希还留着——所以 num_new_blocks 不减，还是 3。空闲 5 ≥ 3，返回 2。',
      code: ['nanovllm/engine/block_manager.py', 62, 73],
      view: [-4.4, -7.0, 9.9, 2.6],
      state: { ...END, fn: ['can_allocate(D)', '第二次 generate · 调度'], seq: 'D532', skip: 2, row: 1, h: 'h1', hot: ['t0', 't1'], ptr: ['block_id', 1, 0], vr: ['块 0、1 命中，但都不在已用集合', '还要 3 块；空闲 5 → 返回 2'], cnt: [['num_cached_blocks', '2', 1], ['num_new_blocks', '3']] },
      notes: [
        { at: cellAt('t', 1), title: '内容核对得上', text: 'A 当初记下的 token，和 D 的前两段逐个相同。' },
        { at: top(R_X, UZ), title: '已用集合是空的', text: '所以 num_new_blocks 一块都不减。' },
        { at: cntAt(0), title: '命中 2 块', text: '和 B 一样跳过 512 个 token，不同的是块要从空闲队列里拿回来。' },
      ] },
    { title: '从队列里摘出 0、1',
      text: 'allocate(D, 2)：块 0 不在已用集合里，走 else：ref_count 直接置 1，用 remove 把 0 从空闲队列里摘出来（不管排在哪——本例它和 1 恰好在队尾），放进已用集合；块 1 同样。记录里的哈希和 token 原样留着，D 直接用块 0、1 里 A 当初算好的 K/V。最后一段要新的，照常从左边取：3。空闲队列剩 [4, 2]，D 的块表 [0, 1, 3]。',
      code: ['nanovllm/engine/block_manager.py', 83, 91],
      view: [-2.5, -7.0, 9.9, 5.3],
      state: { ...END, fn: ['allocate(D, 2)', '第二次 generate · 调度'], seq: 'D532', B: blk([1, 1, 0, 1, 0], 3), free: [4, 2], used: [0, 1, 3], hot: ['r0', 'r1', 'r3'], chipHot: [0, 1, 3], bt: [0, 1, 3], btHot: [0, 1, 2], cnt: [['num_cached_blocks', '2']] },
      notes: [
        { at: uAt(1), title: '0、1 从队尾摘回来', text: '只有它们是 remove 摘的；3 是 popleft 从左边取的。' },
        { at: cellAt('r', 0), title: 'ref_count 0 → 1', text: '没人用的块被重新用上，直接置 1。' },
        { at: qAt(0), title: '空闲剩 [4, 2]', text: '块 2 的 h2 也还在表里：要前 768 个 token 和 A 完全一样的请求才命中得了它。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '5 个块的账：分出、共用、捡回',
    intro: '这是调度器每一步要块、还块时用的账本。数据是全局示例：本例假设只有 5 块、每块 256 个 token；A（767 个）、B（530 个）、D（532 个）开头都是同一段 512 个 token 的系统提示 S（s0…s511），C 只有 10 个。演示把一步最多算的 token 数设成 512（默认 16384），A 要分两步算、B 晚一步才上车——前缀缓存就是这么命中的。先按引擎的第 1–4 步走，再跳到全部结束后的第二次 generate（请求 D）。本场景的约定：号码牌在空闲队列里 = 这块空闲，在已用集合里 = 有人在用；h0、h1、h2 是三个 64 位哈希值的简称。',
    steps, set,
  };
}
