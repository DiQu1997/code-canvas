// TableCache：一座斜面卡带架。每条槽里躺着的卡带 = 一个已经打开的表文件（TableAndFile）。
//
// 部件 → 源码
//   斜面架子 + 6 条槽                 cache_ = NewLRUCache(entries)              db/table_cache.cc:37
//       真实容量 = max_open_files − 10 = 990，这里只画 6 条                      db/db_impl.cc:121-124, include/leveldb/options.h:88
//   一张卡带                          TableAndFile { file, table }               db/table_cache.cc:14-17
//     顶端的灰色提手                  RandomAccessFile* file（占着一个打开的文件） db/table_cache.cc:52
//     末尾划了 4 道线的白卡片         Table 里读进内存的 index_block，每个数据块一条 table/table.cc:55-71（Table::Open）
//     4 片黄色块                      表文件里的数据块：内容还在磁盘上，用到时才经 file 去读（块数只是示意）
//   空槽（整条深色的）                缓存里没有这个文件，要用得先打开再 Insert    db/table_cache.cc:48-73
//   卡带躺在槽底                      在 lru_ 链表上：没人用，按"多久没用"排队     util/cache.cc:187-190
//   卡带被往上抽出一截、发亮          Lookup → Ref，挪到 in_use_ 链表，有人正拿着用 util/cache.cc:219-225, 254-261
//   架子前的箭头条，指向"先淘汰"      lru_.next 是最久没用的，满了从这头删        util/cache.cc:295-301
//
// 状态 { open: 0..6, hit: -1 | 0..5 }，默认 { open: 3, hit: -1 }
//   open  从"先淘汰"那一头起有几张卡带
//   hit   这次读命中第几张：它沿槽往上抽出一截、托板变成发亮的纸白、提手变金色；-1 = 没人在用
export const demo = [
  { open: 0, hit: -1 },
  { open: 3, hit: -1 },
  { open: 3, hit: 1 },
  { open: 6, hit: -1 },
];

const N = 6;
const BLOCK_Y = [0.225, 0.365, 0.505, 0.645]; // 卡带上 4 个数据块沿卡带的位置
const PAPER = '#fffaf0', GOLD = '#e0b34a', STEEL = '#868e96';

export default function tablecache(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const dark = K.shade(color, 0.6), pit = K.shade(color, 0.22), tray = K.shade(color, 0.72);
  const BASE = 0.14;
  group.add(K.box(w, BASE, d, color, 0.14));

  // 斜面架子：靠后放（它最高）。侧面是三角形，斜面朝前上方 45°，正对默认视角
  const rw = w - 0.16, pitch = (rw - 0.05) / N;
  const zb = -d / 2 + 0.04, RUN = 0.84, zf = zb + RUN, LIP = 0.05, SLOPE = RUN * Math.SQRT2;
  {
    const s = new T.Shape();
    s.moveTo(0, 0); s.lineTo(0, LIP); s.lineTo(RUN, LIP + RUN); s.lineTo(RUN, 0); s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: rw, bevelEnabled: false });
    geo.rotateY(Math.PI / 2); // 截面的横轴 → -z，拉伸方向 → +x
    group.add(K.at(K.solid(geo, dark), -rw / 2, BASE, zf));
  }
  // 斜面上的东西都放进这个组：组内 y 沿斜面向上，z 垂直斜面向外
  const ramp = new T.Group();
  ramp.position.set(0, BASE + LIP, zf);
  ramp.rotation.x = -Math.PI / 4;
  group.add(ramp);
  for (let i = 0; i <= N; i++) { // 槽与槽之间的棱
    ramp.add(K.at(K.box(0.05, SLOPE, 0.06, dark, 0.01), -rw / 2 + 0.025 + i * pitch, 0, 0.03));
  }

  const L = 0.8, S0 = 0.05, PULL = 0.26; // 卡带长度、槽底留边、命中时抽出多少
  const cards = [];
  const slotX = (i) => -rw / 2 + 0.025 + (i + 0.5) * pitch;
  for (let i = 0; i < N; i++) {
    const x = slotX(i);
    ramp.add(K.at(K.box(pitch - 0.05, SLOPE - 0.04, 0.012, pit, 0.02, { edges: false }), x, 0.02, 0.006)); // 槽
    const g = new T.Group();
    // 样子照着磁盘上的表文件缩小：深色托板上一片片黄色数据块，末尾一张划了线的白色索引卡
    const body = K.at(K.box(0.4, L, 0.1, tray, 0.03), 0, 0, 0.05);
    const lit = K.at(K.box(0.4, L, 0.1, PAPER, 0.03, { glow: 0.4 }), 0, 0, 0.05); // 命中时换上的亮托板
    const blocks = BLOCK_Y.map((y) => K.at(K.box(0.28, 0.11, 0.03, color, 0.01), 0, y, 0.115));
    const index = K.at(K.box(0.28, 0.16, 0.03, PAPER, 0.01), 0, 0.04, 0.115);
    const rows = BLOCK_Y.map((_, j) => K.at(K.box(0.2, 0.014, 0.008, K.INK, 0.003, { edges: false }), 0, 0.065 + j * 0.035, 0.134)); // 每个数据块一条
    const grip = K.at(K.box(0.4, 0.07, 0.13, STEEL, 0.03), 0, L - 0.01, 0.055);
    g.add(body, lit, ...blocks, index, ...rows, grip);
    ramp.add(K.at(g, x, S0, 0.012));
    cards.push({ g, body, lit, grip, s: 0, pull: 0 });
  }

  // 淘汰方向：架子前一条平躺的箭头，从"新来的"一头指向"最久没用"的一头
  const x0 = -rw / 2, x1 = rw / 2, az = zf + 0.22, RAIL = 0.05;
  {
    const s = new T.Shape();
    s.moveTo(x1, -0.16); s.lineTo(x0 + 0.3, -0.16); s.lineTo(x0 + 0.3, -0.2); s.lineTo(x0, 0);
    s.lineTo(x0 + 0.3, 0.2); s.lineTo(x0 + 0.3, 0.16); s.lineTo(x1, 0.16); s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: RAIL, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    group.add(K.at(K.solid(geo, dark), 0, BASE, az));
    group.add(K.at(K.silk('先淘汰', 0.85, 0.32, { ink: PAPER }), x0 + 0.78, BASE + 0.062, az));
    group.add(K.at(K.silk('容量 990', 0.95, 0.32, { ink: PAPER }), x1 - 0.56, BASE + 0.062, az));
  }

  if (label) {
    group.add(K.at(K.silk(label, 1.9, 0.86, { sub, ink: K.inkOn(color) }), 0.5, BASE + 0.012, d / 2 - 0.45));
  }

  const place = (c) => {
    c.g.visible = c.s > 0.02;
    c.g.scale.setScalar(Math.max(c.s, 0.02));
    c.g.position.y = S0 + c.pull * PULL;
  };
  cards.forEach(place);

  let seq = 0;
  function set(state, animate) {
    const st = state || {};
    const open = Math.max(0, Math.min(N, Math.round(st.open ?? 3)));
    const hit = st.hit >= 0 && st.hit < open ? Math.round(st.hit) : -1;
    const gen = ++seq;
    const from = cards.map((c) => ({ s: c.s, pull: c.pull }));
    cards.forEach((c, i) => {
      const on = i === hit;
      c.body.visible = !on;
      c.lit.visible = on;
      K.paint(c.grip, on ? GOLD : STEEL);
    });
    const step = (k) => {
      if (gen !== seq) return; // 被更新的一次 set 取代了
      cards.forEach((c, i) => {
        c.s = from[i].s + ((i < open ? 1 : 0) - from[i].s) * k;
        c.pull = from[i].pull + ((i === hit ? 1 : 0) - from[i].pull) * k;
        place(c);
      });
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  // 斜面组里的点 (x, 沿斜面, 垂直斜面) → 零件坐标
  const onRamp = (x, y, z) => [x, BASE + LIP + (y + z) * Math.SQRT1_2, zf + (z - y) * Math.SQRT1_2];
  const legend = [
    { at: onRamp(slotX(0), S0 + L * 0.5, 0.13),
      title: '句柄 + 索引',
      text: '一张卡 = 开着的文件句柄 + 读进内存的索引；数据块本身还在磁盘上。',
      ref: ['db/table_cache.cc', 14, 17] },
    { at: onRamp(slotX(N - 1), SLOPE - 0.1, 0.02),
      title: '按文件号找',
      text: '键是文件号。槽里有就直接用，没有才去磁盘打开，再放进来。',
      ref: ['db/table_cache.cc', 44, 73] },
    { at: [x1 - 0.56, BASE + RAIL, az],
      title: '容量 990',
      text: '默认约 990 个表：max_open_files 1000 减去预留的 10。',
      ref: ['db/db_impl.cc', 121, 124] },
    { at: [x0 + 0.15, BASE + RAIL, az],
      title: '满了先淘汰谁',
      text: '没人在用的按多久没用排队，放满后从最久没用的那个删起。',
      ref: ['util/cache.cc', 295, 296] },
  ];

  return { group, top: BASE, stand: [-1.15, d / 2 - 0.3], set, legend };
}

// ───────────────────────── 进入内部：怎么拿到一个"打开的表文件" ─────────────────────────
// 场景从后往前：调用方算出来的键和哈希 → 16 个分片 → 14 号分片的里面（in_use_ 一排、lru_ 一排、哈希表、读线程 + 锁 + 用量）
// → 现开一个文件时才出现的三排（内存里的局部变量、Env、磁盘上的 000036.ldb）。没讲到的东西先不出现，用完就收。
//
// 部件 → 源码
//   后排 文件号 / key 8 块 / hash 8 块        FindTable 的 file_number、buf（EncodeFixed64）、Lookup 里的 hash    db/table_cache.cc:44-46, util/cache.cc:379
//       哈希是按 util/hash.cc 的算法对这 8 个字节真算出来的：39 → 0xe929d2a0，36 → 0xe0531b9f（31 → 0x0e07c343，22 → 0x1ff48fab）
//   16 块分片牌                              shard_[kNumShards]，hash >> 28 选一片                               util/cache.cc:350-351, 355, 363
//       0 号、1 号牌后面的小卡 = 000031、000022（按哈希落在那两片，不展开）
//   大底板 = 14 号分片                        一个 LRUCache：一把锁、usage_ / capacity_、两条链、一张哈希表        util/cache.cc:181-196
//       每片的 capacity_ / usage_ 各算各的，片与片之间不借容量                                                  util/cache.cc:181, 185, 366-370, 295
//   橙色小人 + 挂锁 + 锁的状态牌              读线程；mutex_。Lookup / Release / Insert 进门就拿、返回时放          util/cache.cc:184, 255, 264, 272
//       拿着：锁身涂橙、合上、挪到小人身边；空着：灰、锁梁甩开、回原位；FindTable 在 Lookup 和 Insert 之间不拿它   db/table_cache.cc:47-72
//   in_use_ / lru_ 两排                      两条环形双向链表的链头；条目排在哪一排 = 挂在哪条链上                 util/cache.cc:187-194
//       落位固定：in_use_ 只有一个位置；lru_ 从链头往右越来越新。"最旧 / 最新"两块小牌贴在 lru_.next / lru_.prev 那个条目后面   util/cache.cc:188, 246-252
//   table_ 的 4 个桶                         HandleTable：list_[hash & (length_ - 1)]，初始 4 个桶；空桶 = 半透明 + 虚线边   util/cache.cc:115-116, 124
//   条目卡（灰托板）                          LRUHandle：键、refs、in_cache（左半"缓存记的账"）；value → TableAndFile（右半"它的值"）  util/cache.cc:43-54, db/table_cache.cc:14-17
//   桶 → 条目卡的箭头                         桶里存的条目地址（*ptr）                                           util/cache.cc:76, 83
//   套环 + 深灰名牌 ptr / e / handle / old    FindPointer 的 ptr、Lookup / Insert 的 e、FindTable 的 handle、淘汰循环的 old   util/cache.cc:116, 256, 274, 296; db/table_cache.cc:47
//   usage_ / capacity_ 两块牌                 这一片的用量和容量；默认 990 摊到 16 片，每片 62                     util/cache.cc:367, db/db_impl.cc:121-124
//   前面 fname / file / table / 文件尾 / tf   FindTable 和 Table::Open 的局部变量                                db/table_cache.cc:49-52, 69-71; table/table.cc:45-71
//   Env 那一条                               env_->NewRandomAccessFile：读写磁盘都经过 Env                       db/table_cache.cc:52
//   最前排 000036.ldb                         数据块 | 元索引块 | 索引块 | 文件尾 48 字节                          table/format.h:46-53, table/format.cc:32-41
//       数据块画成一整段（有多少块这里不关心，也没读）
//
// 颜色按规程第十一节：结构一律中性（纸白、灰）；橙 = 这一步在动的（套环、刚改的格子、这一步走的箭头）；金 = 算定的值（键、哈希、
// 解出来的位置）；墨色牌 = 比较或计算的结果，用完就收；深灰白字 = 变量名牌；半透明 + 虚线边 = 空位、已删、假设。
// 假设的几步：整个分片围一圈墨色虚线，左后角换成"假设"横幅，假设的容量牌是虚线边。
// 数据：规程里的全局示例数据。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const PAPER = '#fffaf0', LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a';
  const PADC = '#f1f3f5', STRIP = '#e2e6ea';                                // 分片底板、两条链的底条：中性

  // 尺寸
  const W = 13.2, D = 16.2, FT = 0.12, PT = FT + 0.05;                    // 地板；14 号分片底板的顶面
  const PX0 = -6.45, PX1 = 6.45, PZ0 = -5.8, PZ1 = 4.0;                   // 14 号分片底板的范围
  const TABW = (PX1 - PX0) / 16, tabX = (i) => PX0 + (i + 0.5) * TABW;    // 16 块分片牌沿底板后沿排开
  const ZS = -7.45, ZTAB = -6.2;                                          // 后排（键、哈希）和分片牌的 z
  const EW = 4.8, ED = 2.6, XA = -1.45, XB = 3.85;                        // 条目卡的宽 / 深；两列的 x
  const ZU = -4.2, ZFLAG = -2.0, ZL = -0.15, ZBK = 2.55, ZFR = 3.5;       // in_use_ 一排、新旧小牌、lru_ 一排、桶、锁和用量那一排
  const HXL = -5.35, HXU = XB - EW / 2 - 0.5 - 1.0;                       // lru_ 链头、in_use_ 链头的 x（in_use_ 的位置在右边那一列）
  const ZM = 4.975, ZENV = 6.1, ZDK = 7.225, MY = FT + 0.04;              // 局部变量那一排、Env、磁盘；垫板的顶面
  const XSTG = -0.6, ZSTG = 5.9;                                          // 新条目刚分配出来、还没进缓存时放的地方
  const SLOT = { lru0: [XA, ZL], lru1: [XB, ZL], use: [XB, ZU], stg: [XSTG, ZSTG] };
  const bktX = (k) => XA + 1.7 + k * (XB - XA) / 3;                       // 桶排在两列卡的右沿下面：桶 → 卡的箭头贴着卡的右边走
  const CY = PT + 0.02, CH = 0.14;                                        // 条目卡的底、厚
  const REQX = -3.85, KEYHX = -2.37, byteX = (i) => -1.72 + i * 0.52, HASHHX = 2.91, digX = (i) => 3.59 + i * 0.38;
  const LBX = -5.75, FNX = -3.55, FX = -0.95, TX = 0.95, segX = (i) => 2.725 + i * 1.45;   // 局部变量那一排：小标签、fname、file、table、文件尾三段
  const DTX = -3.95, DIX = 2.8, DFX = 5.05;                               // 磁盘文件上：文件名、索引块、文件尾的 x
  const VOX = 1.425, VFZ = -0.275, VTZ = 0.73;                            // 条目卡上 value 两块的位置（相对卡心）
  const PERX = -5.95, LKHX = -5.1, LKFX = -4.1;                           // 读线程小人；锁被它拿着时 / 空着时的位置
  const LKPX = -1.95, USX = 0.8, CPX = 3.7;                             // 锁的状态牌、usage_、capacity_ 的 x
  const VDX = XB - 0.4;                                                  // 结果牌放在 lru_ 一排右边那个位置（要用它的时候那里都空着）

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线框：一圈短条，平躺，原点在框心。用于空位、已删、假设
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
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份。o.opacity 半透明，o.dash 虚线边的颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(K.silk(t, (w - 0.06) / n, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return g;
  }
  // 箭头：沿自己的 +x 方向，aim 时摆到 a → b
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
  // 受状态控制显隐的东西：名字 → 物体们。pose() 给每个名字算出 0 / 1
  const T = {};
  const tog = (name, obj) => { (T[name] = T[name] || []).push(obj); return obj; };
  const fixed = (a, b, col = INK) => { const g = aim(arrow(col), a, b); group.add(g); return g; };

  // ── 地板、14 号分片的底板（中性）
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  put(group, K.box(PX1 - PX0, PT - FT, PZ1 - PZ0, PADC, 0.15), 0, FT, (PZ0 + PZ1) / 2);

  // ── 后排：调用方手里的 文件号 → key（8 字节）→ hash（8 位十六进制）。键和哈希是算定的值：写出来的那一步橙，之后金
  for (const f of [39, 36]) tog('req' + f, put(group, plate('文件号 ' + f, 1.7, 0.8, PAPER), REQX, FT, ZS));
  tog('key', put(group, plate('key', 0.7, 0.8, NAME), KEYHX, FT, ZS));
  tog('key', fixed([REQX + 0.85, FT + 0.2, ZS], [KEYHX - 0.33, FT + 0.2, ZS]));
  const BYTE0 = { 39: '27', 36: '24' };
  for (const f of [39, 36]) for (const hot of [false, true]) for (let i = 0; i < 8; i++) {
    tog('kb' + f + (hot ? 'o' : 'g'), put(group, plate(i ? '00' : BYTE0[f], 0.49, 0.8, hot ? CALL : GOLD, { h: 0.1 }), byteX(i), FT, ZS));
  }
  tog('hash', put(group, plate('hash', 0.9, 0.8, NAME), HASHHX, FT, ZS));
  tog('hash', fixed([byteX(7) + 0.25, FT + 0.2, ZS], [HASHHX - 0.45, FT + 0.2, ZS]));
  const HASH = { 39: 'e929d2a0', 36: 'e0531b9f' };
  for (const f of [39, 36]) for (let i = 0; i < 8; i++) {
    tog('hd' + f, put(group, plate(HASH[f][i], 0.35, 0.8, GOLD, { h: 0.1 }), digX(i), FT, ZS));
    if (i === 0 || i === 7) tog('hd' + f + '_' + i, put(group, plate(HASH[f][i], 0.37, 0.84, CALL, { h: 0.18 }), digX(i), FT, ZS));   // 这一步正在被取用的那一位：橙色、垫高
  }

  // ── 16 个分片：shard_[0..15]。14 号是纸白、垫高，下面的大底板就是它的里面；0、1 号后面各躺着一张小条目卡
  for (let i = 0; i < 16; i++) {
    put(group, plate(String(i), TABW - 0.06, 0.65, i === 14 ? PAPER : LGREY, { h: i === 14 ? 0.16 : 0.08 }), tabX(i), FT, ZTAB);
  }
  [['000031', 0], ['000022', 1]].forEach(([t, i]) => {
    put(group, K.box(0.74, 0.07, 1.36, MGREY, 0.06), tabX(i), FT, ZTAB - 1.03);
    put(group, plate(t, 0.62, 1.26, PAPER, { rot: true, h: 0.04 }), tabX(i), FT + 0.07, ZTAB - 1.03);
  });
  tog('shard', put(group, K.box(TABW + 0.14, 0.07, 0.85, CALL, 0.05), tabX(14), FT, ZTAB));
  tog('shard', fixed([digX(0) + 0.1, FT + 0.34, ZS + 0.47], [tabX(14) - 0.25, FT + 0.34, ZTAB - 0.4], CALL));
  tog('shard', put(group, plate(['hash >> 28：最高 4 位是 e', '→ 14 号分片'], 4.6, 1.7, INK), SLOT.use[0], CY, SLOT.use[1]));

  // ── 14 号分片里面。左后角：这一片的名字牌；假设的几步换成墨边的"假设"横幅，并给整个分片围一圈虚线
  const TPX = (PX0 + HXU - 1.0) / 2 - 0.05, TPW = HXU - 1.0 - PX0 - 0.5;
  tog('name', put(group, plate(['14 号分片里面', '一把锁 · 一张哈希表', '两条链：in_use_ 和 lru_'], TPW, 2.4, GREY), TPX, PT, ZU));
  const ban = tog('hypo', put(group, new THREE.Group(), TPX, PT, ZU));
  ban.add(K.box(TPW + 0.2, 0.1, 2.6, INK, 0.1));
  put(ban, plate(['假设：', '这一片的容量只有 1', '（默认其实是 62）'], TPW, 2.4, PAPER, { h: 0.06 }), 0, 0.1, 0);
  tog('hypo', put(group, dashRect(PX1 - PX0 + 0.12, PZ1 - PZ0 + 0.12, INK, 0.09), 0, PT + 0.005, (PZ0 + PZ1) / 2));
  // 两排（两条链表）+ 链头
  { const x0 = HXU - 1.1, x1 = PX1 - 0.07;
    put(group, noShadow(K.box(x1 - x0, 0.02, ED + 0.12, STRIP, 0.08)), (x0 + x1) / 2, PT, ZU);
    const z0 = ZFLAG - 0.4, z1 = ZL + ED / 2 + 0.06;
    put(group, noShadow(K.box(PX1 - PX0 - 0.14, 0.02, z1 - z0, STRIP, 0.08)), 0, PT, (z0 + z1) / 2); }
  put(group, plate(['in_use_', '有人在用', '不会淘汰'], 2.0, ED, GREY, { h: 0.12 }), HXU, PT, ZU);
  put(group, plate(['lru_', '没人在用', '可以淘汰'], 2.0, ED, GREY, { h: 0.12 }), HXL, PT, ZL);
  // lru_ 的新旧：两块小牌，贴在 lru_.next（最旧）和 lru_.prev（最新）那个条目的后沿
  tog('oldF', put(group, noShadow(plate('最旧：先删', 2.3, 0.8, PAPER, { h: 0.05 })), XA - 1.22, CY, ZFLAG));
  const newF = tog('newF', put(group, noShadow(plate('最新：刚放回', 2.3, 0.8, PAPER, { h: 0.05 })), XA + 1.22, CY, ZFLAG));
  // 链上的小箭头：链头 → 第一个 → 第二个
  const chainY = CY + 0.09;
  tog('cLA', fixed([HXL + 1.0, chainY, ZL], [XA - EW / 2, chainY, ZL]));
  tog('cLAB', fixed([XA + EW / 2, chainY, ZL], [XB - EW / 2, chainY, ZL]));
  tog('cU', fixed([HXU + 1.0, chainY, ZU], [XB - EW / 2, chainY, ZU]));

  // ── 哈希表 table_：4 个桶。有条目的桶是实心纸白（刚挂上的那一步橙），空桶是半透明 + 虚线边
  tog('bk', put(group, plate('table_ 哈希表：4 个桶', 5.4, 0.8, GREY), -3.6, PT, ZBK));
  for (let k = 0; k < 4; k++) {
    const empty = put(group, plate('桶 ' + k + '：空', 1.6, 0.8, LGREY, { opacity: 0.5, dash: DGREY }), bktX(k), PT, ZBK);
    if (k === 0 || k === 3) {
      tog('k' + k + 'e', empty);
      tog('k' + k + 'f', put(group, plate('桶 ' + k, 1.6, 0.8, PAPER, { h: 0.12 }), bktX(k), PT, ZBK));
      tog('k' + k + 'h', put(group, plate('桶 ' + k, 1.6, 0.8, CALL, { h: 0.12 }), bktX(k), PT, ZBK));
    } else tog('bk', empty);
  }
  for (const k of [0, 3]) for (const hot of [false, true]) {   // ptr：套住一个桶的环 + 往后伸的深灰名牌；这一步刚挪到这里时环是橙的
    const g = tog('ptr' + k + (hot ? 'H' : ''), put(group, new THREE.Group(), bktX(k), PT, ZBK));
    g.add(K.box(1.6 + 0.2, 0.06, 0.8 + 0.2, hot ? CALL : DGREY, 0.07));
    g.add(K.at(K.box(0.75, 0.07, 0.95, NAME, 0.05), -0.42, 0, -0.85));
    g.add(K.at(K.silk('ptr', 0.7, 0.86, { rot: true, ink: '#ffffff' }), -0.42, 0.082, -0.85));
    noShadow(g);
  }
  const bktTail = (k) => [bktX(k) + 0.4, PT + 0.22, ZBK - 0.42], cardCorner = (x, z) => [x + 2.1, PT + 0.22, z + ED / 2 + 0.04];
  const kA = arrow(INK), kB = arrow(INK);
  group.add(kA, kB);

  // ── 最前一排：读线程（橙色小人）、这一片的锁 mutex_、锁的状态牌、usage_、capacity_
  const man = put(group, new THREE.Group(), PERX, PT, ZFR);
  man.add(K.cyl(0.3, 0.66, CALL, { rTop: 0.14, seg: 20, edges: false }));
  man.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), CALL, { edges: false }), 0, 0.85, 0));
  function padlock(col, open) {   // 平躺的挂锁：锁身 + 锁梁；开着的时候锁梁甩开
    const g = new THREE.Group(), tg = new THREE.TorusGeometry(0.17, 0.05, 8, 18, Math.PI);
    tg.rotateX(-Math.PI / 2);
    g.add(K.at(K.box(0.66, 0.18, 0.42, col, 0.08), 0, 0, 0.14));
    const sh = K.at(K.solid(tg, DGREY, { edges: false }), open ? 0.12 : 0, 0.09, open ? -0.2 : -0.07);
    if (open) sh.rotation.y = 0.55;
    g.add(sh);
    g.scale.setScalar(1.5);
    return noShadow(g);
  }
  tog('lkO', put(group, padlock(GREY, true), LKFX, PT, ZFR - 0.2));
  tog('lkC', put(group, padlock(CALL, false), LKHX, PT, ZFR - 0.2));
  tog('lkfree', put(group, plate('锁：空着', 3.0, 0.8, PAPER), LKPX, PT, ZFR));
  tog('lkheld', put(group, plate('锁：读线程拿着', 3.0, 0.8, PAPER), LKPX, PT, ZFR));
  tog('lkblip', put(group, plate('锁：拿了又放', 3.0, 0.8, PAPER), LKPX, PT, ZFR));
  for (const v of [1, 2]) {
    tog('us' + v, put(group, plate('usage_ = ' + v, 2.3, 0.8, PAPER), USX, PT, ZFR));
    tog('us' + v + 'h', put(group, plate('usage_ = ' + v, 2.3, 0.8, CALL, { h: 0.14 }), USX, PT, ZFR));   // 这一步刚改的：橙色
  }
  tog('cap62', put(group, plate('capacity_ = 62', 3.2, 0.8, PAPER), CPX, PT, ZFR));
  tog('cap1', put(group, plate('capacity_ = 1', 3.2, 0.8, LGREY, { opacity: 0.6, dash: INK }), CPX, PT, ZFR));

  // ── 条目卡：左半"缓存记的账"（键、refs、in_cache），右半"它的值"（TableAndFile 的两块）
  const valuePiece = (text, col) => plate(text, 1.75, 0.95, col, { h: 0.1 });
  function ring(text, hot) {   // 套住整张卡的环 + 从前沿左边伸出来的深灰名牌，印着变量名；这一步刚指到它时环是橙的
    const g = new THREE.Group();
    g.add(K.box(EW + 0.3, 0.07, ED + 0.3, hot ? CALL : DGREY, 0.14));
    g.add(K.at(K.box(1.8, 0.07, 0.75, NAME, 0.05), -1.4, 0, ED / 2 + 0.34));
    g.add(K.at(K.silk(text, 1.7, 0.75, { ink: '#ffffff' }), -1.4, 0.082, ED / 2 + 0.36));
    return noShadow(g);
  }
  function card(id, fileNo, own) {
    const g = tog(id, put(group, new THREE.Group(), 0, CY, 0));
    for (const t of ['e', 'handle', 'old']) for (const hot of [false, true]) tog(id + '_' + t + (hot ? 'H' : ''), put(g, ring(t, hot), 0, 0, 0));
    g.add(K.box(EW, CH, ED, MGREY, 0.1));
    put(g, K.silk('缓存记的账', 2.6, 0.5, { ink: INK }), -0.925, CH + 0.012, -1.02);
    put(g, K.silk('它的值', 1.7, 0.5, { ink: INK }), VOX, CH + 0.012, -1.02);
    put(g, K.box(0.04, 0.02, ED - 0.2, PAPER, 0.01, { edges: false }), 0.5, CH, 0);
    put(g, plate('键 ' + fileNo, 2.75, 0.62, PAPER, { h: 0.05 }), -0.925, CH, -0.42);
    for (const v of [1, 2]) for (const hot of [false, true]) {
      tog(id + 'r' + v + (hot ? 'h' : ''), put(g, plate('refs = ' + v, 2.75, 0.62, hot ? CALL : PAPER, { h: hot ? 0.1 : 0.05 }), -0.925, CH, 0.24));
    }
    for (const [k, t] of [['ict', 'true'], ['icf', 'false']]) for (const hot of [false, true]) {
      tog(id + k + (hot ? 'H' : ''), put(g, plate('in_cache = ' + t, 2.75, 0.62, hot ? CALL : PAPER, { h: hot ? 0.1 : 0.05 }), -0.925, CH, 0.9));
    }
    if (own) { put(g, valuePiece('file 句柄', GREY), VOX, CH, VFZ); put(g, valuePiece('table 索引', PAPER), VOX, CH, VTZ); }
    return g;
  }
  const cardA = card('A', '000039', true), cardB = card('B', '000036', false);
  // 000036 的 value 两块单独做：先在前面一块块造出来（造出来的那一步橙），包成 tf，再随新条目搬进缓存
  const fileB = tog('file', put(group, new THREE.Group(), FX, MY, ZM)), tableB = tog('tbl', put(group, new THREE.Group(), TX, MY, ZM));
  tog('fileN', fileB.add(valuePiece('file 句柄', GREY)).children.at(-1));
  tog('fileH', fileB.add(valuePiece('file 句柄', CALL)).children.at(-1));
  tog('tblN', tableB.add(valuePiece('table 索引', PAPER)).children.at(-1));
  tog('tblH', tableB.add(valuePiece('table 索引', CALL)).children.at(-1));
  // 被删掉的 000039：半透明 + 虚线边的空壳，一块大字牌
  const ghost = tog('Ag', put(group, new THREE.Group(), XA, CY, ZL));
  ghost.add(K.box(EW, CH, ED, MGREY, 0.1, { opacity: 0.35 }));
  put(ghost, dashRect(EW + 0.1, ED + 0.1, INK, 0.08), 0, CH + 0.01, 0);
  put(ghost, noShadow(plate(['000039 已删除', 'refs = 0 → 删除函数', '释放 Table · 关闭文件'], 4.3, 2.3, LGREY, { h: 0.05 })), 0, CH, 0);

  // ── 结果牌：一次计算或比较的结果，墨色，用完就收
  const VERD = {
    bkt0: ['哈希末位 0，最低 2 位 = 0', '→ 0 号桶'],
    hit: ['哈希对哈希、键对键', '→ 都相同，找到了'],
    miss: ['哈希末位 f，最低 2 位 = 3', '→ 3 号桶，里面是空的'],
    under: ['用量 2 对 容量 62', '→ 没超，不淘汰'],
    over: ['假设：用量 2 对 容量 1', '→ 超了，删最旧的'],
    stop: ['假设：用量 1 对 容量 1', '→ 不超，停下'],
  };
  for (const k of Object.keys(VERD)) tog('v_' + k, put(group, plate(VERD[k], 4.0, 2.0, INK), VDX, CY, ZL));

  // ── 前面三排（讲到"现开一个"才出现）：内存里的局部变量 ｜ Env ｜ 磁盘上的 000036.ldb
  const rowW = PX1 - PX0, DY = FT + 0.04, DSEG = 1.25;
  tog('open', put(group, noShadow(K.box(rowW, MY - FT, 1.45, PAPER, 0.12)), 0, FT, ZM));
  tog('open', put(group, K.silk('内存里', 1.1, 0.9, { ink: DGREY }), LBX, MY + 0.012, ZM));
  tog('open', put(group, plate('Env：进出磁盘都经过的一层接口', rowW, 0.6, GREY, { h: 0.1 }), 0, FT, ZENV));
  tog('open', put(group, K.box(rowW, DY - FT, 1.45, LGREY, 0.12), 0, FT, ZDK));
  tog('open', put(group, K.silk('磁盘上', 1.1, 0.9, { ink: DGREY }), LBX, DY + 0.012, ZDK));
  tog('open', put(group, plate('000036.ldb', 2.2, DSEG, MGREY, { h: 0.1 }), DTX, DY, ZDK));
  tog('open', put(group, plate(['数据块', '一块都没读'], 2.8, DSEG, PAPER, { h: 0.1 }), -1.4, DY, ZDK));
  tog('open', put(group, plate('元索引块', 1.8, DSEG, GREY, { h: 0.1 }), 0.95, DY, ZDK));
  tog('open', put(group, plate('索引块', 1.8, DSEG, PAPER, { h: 0.1 }), DIX, DY, ZDK));
  tog('open', put(group, plate(['文件尾', '48 字节'], 2.6, DSEG, GREY, { h: 0.1 }), DFX, DY, ZDK));
  tog('hf', put(group, K.box(2.6 + 0.2, 0.06, DSEG + 0.2, CALL, 0.08), DFX, DY, ZDK));     // 这一步正在读的那一段：橙边
  tog('hi', put(group, K.box(1.8 + 0.2, 0.06, DSEG + 0.2, CALL, 0.08), DIX, DY, ZDK));
  tog('fn', put(group, plate('fname', 1.0, 0.8, NAME), FNX - 1.0, MY, ZM));
  tog('fnN', put(group, plate('000036.ldb', 1.95, 0.8, PAPER), FNX + 0.5, MY, ZM));
  tog('fnH', put(group, plate('000036.ldb', 1.95, 0.8, CALL), FNX + 0.5, MY, ZM));
  const arrY = FT + 0.26, memF = ZM + 0.66, dskB = ZDK - DSEG / 2 - 0.04;                  // 局部变量那一排的前沿、磁盘文件的后沿
  tog('te', fixed([FX - 0.6, arrY, memF - 0.1], [DTX + 0.8, arrY, dskB]));
  const tfG = tog('tf', put(group, new THREE.Group(), (FX + TX) / 2, MY, ZM));
  tfG.add(K.box(3.95, 0.05, 1.2, CALL, 0.08));
  put(tfG, plate(['tf', 'TableAndFile'], 3.0, 1.25, NAME), FNX - (FX + TX) / 2, 0, 0);
  tog('raw', put(group, plate(['读进来的 48 个字节', '还没解开'], 4.3, 1.25, CALL, { h: 0.12 }), segX(1), MY, ZM));
  [['元索引块', '的位置'], ['索引块', '的位置'], ['魔数', '8 字节']].forEach((t, i) => {
    tog('decH', put(group, plate(t, 1.4, 1.25, CALL, { h: 0.12 }), segX(i), MY, ZM));   // 刚解出来：橙
    tog('decG', put(group, plate(t, 1.4, 1.25, GOLD, { h: 0.12 }), segX(i), MY, ZM));   // 之后：金（算定的值）
  });
  tog('r1', fixed([DFX, arrY, dskB], [DFX, arrY, memF], CALL));
  tog('ih', fixed([segX(1) - 0.3, arrY, memF], [DIX + 0.45, arrY, dskB]));
  tog('r2', fixed([DIX - 0.5, arrY, dskB], [TX + 0.5, arrY, memF - 0.1], CALL));
  // 新条目刚分配出来的那一刻：一块垫板 + 说明牌
  tog('stg', put(group, noShadow(K.box(EW + 0.9, MY - FT, ED + 0.9, PAPER, 0.15)), XSTG, FT, ZSTG + 0.2));
  tog('stg', put(group, plate(['刚分配出来', '还不在缓存里', '哪条链都没接'], 3.3, 2.2, LGREY), 4.55, FT, ZSTG));

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   n 39|36         调用方要的文件号     key 1|'w'  键（'w' = 这一步刚写出来，橙）   hash  哈希   hd 0|7  哪一位哈希这一步被取用   shard  "最高 4 位 → 分片"
  //   lock 'free'|'held'|'blip'  分片锁：空着 / 读线程拿着 / 这一步里拿了又放（缺省 = 还没讲到，不画）
  //   bk              哈希表那一排出现     ptr 0|3  ptr 指着哪个桶   ph  ptr 这一步刚挪   b3  000036 已挂进 3 号桶   b3h  这一步刚挂
  //   verdict         结果牌：bkt0 hit miss under over stop
  //   a 'lru'|'use'|'off'|'gone'  000039 那条在哪条链上（off = 已从表和链上摘下、还没释放；gone = 已释放；默认 lru）
  //       ar 它的 refs（默认 1）  arh refs 这一步刚改  aih in_cache 这一步刚改  at 它身上的变量名 'e'|'handle'|'old'  ath 这一步刚指过来
  //   b 'new'|'use'|'lru'   000036 那条：刚分配 / 在 in_use_ / 在 lru_（缺省 = 还没有）   br / brh / bih / bt / bth 同上
  //   us 1|2          usage_（缺省 = 用量那两块牌还没出现）   ush  这一步刚改      cap1  假设容量只有 1      hypo  假设：横幅 + 虚线框
  //   open 1..5       现开 000036 做到哪：1 打开文件 2 读了文件尾 3 解开 4 读了索引块 5 包成 tf
  function pose(s) {
    const n = {};
    for (const k of Object.keys(T)) n[k] = 0;
    const on = (k, c) => { n[k] = c ? 1 : 0; };
    const f = s.n, a = s.a || 'lru', b = s.b, ar = s.ar ?? 1, open = s.open || 0;
    for (const g of [39, 36]) {
      const me = f === g;
      on('req' + g, me);
      on('kb' + g + 'g', me && s.key === 1); on('kb' + g + 'o', me && s.key === 'w');
      on('hd' + g, me && s.hash);
      for (const i of [0, 7]) on('hd' + g + '_' + i, me && s.hash && s.hd === i);
    }
    on('key', s.key); on('hash', s.hash); on('shard', s.shard);
    on('name', !s.hypo); on('hypo', s.hypo);
    on('lkO', s.lock === 'free' || s.lock === 'blip'); on('lkC', s.lock === 'held');
    if (s.lock) on('lk' + s.lock, 1);
    on('bk', s.bk);
    if (s.ptr != null) on('ptr' + s.ptr + (s.ph ? 'H' : ''), 1);
    const linkedA = a === 'lru' || a === 'use';
    on('k0f', s.bk && linkedA); on('k0e', s.bk && !linkedA);
    on('k3f', s.bk && s.b3 && !s.b3h); on('k3h', s.bk && s.b3 && s.b3h); on('k3e', s.bk && !s.b3);
    if (s.verdict) on('v_' + s.verdict, 1);
    on('A', a !== 'gone'); on('Ag', a === 'gone');
    on('A' + (a === 'off' ? 'icf' : 'ict') + (s.aih ? 'H' : ''), 1);
    if (s.at && a !== 'gone') on('A_' + s.at + (s.ath ? 'H' : ''), 1);
    on('Ar' + ar + (s.arh ? 'h' : ''), 1);
    on('B', b);
    if (b) on('B' + (b === 'new' ? 'icf' : 'ict') + (s.bih ? 'H' : ''), 1);
    if (s.bt) on('B_' + s.bt + (s.bth ? 'H' : ''), 1);
    if (s.br) on('Br' + s.br + (s.brh ? 'h' : ''), 1);
    on('cLA', a === 'lru'); on('cLAB', a === 'lru' && b === 'lru'); on('cU', a === 'use' || b === 'use');
    on('oldF', a === 'lru'); on('newF', a === 'lru' || b === 'lru');
    if (s.us) on('us' + s.us + (s.ush ? 'h' : ''), 1);
    on('cap62', s.us && !s.cap1); on('cap1', s.us && s.cap1);
    on('open', open >= 1); on('fn', open >= 1 && open <= 4); on('fnH', open === 1); on('fnN', open >= 2 && open <= 4);
    on('file', open >= 1 || b); on('fileH', open === 1); on('fileN', open !== 1);
    on('tbl', open >= 4 || b); on('tblH', open === 4); on('tblN', open !== 4);
    on('tf', open === 5);
    on('te', open >= 1 && open <= 4); on('raw', open === 2); on('decH', open === 3); on('decG', open === 4);
    on('r1', open === 2); on('hf', open === 2); on('ih', open === 3 || open === 4); on('hi', open === 4); on('r2', open === 4);
    on('stg', b === 'new');
    n.ka = s.bk && linkedA ? 1 : 0; n.kb = s.bk && s.b3 ? 1 : 0;
    [n.ax, n.az] = SLOT[a === 'use' ? 'use' : 'lru0'];
    [n.bx, n.bz] = SLOT[b === 'new' ? 'stg' : b === 'lru' ? 'lru1' : 'use'];
    n.by = b === 'new' ? MY : CY;
    [n.fx, n.fy, n.fz] = b ? [n.bx + VOX, n.by + CH, n.bz + VFZ] : [FX, MY, ZM];
    [n.tx, n.ty, n.tz] = b ? [n.bx + VOX, n.by + CH, n.bz + VTZ] : [TX, MY, ZM];
    n.nfx = (b === 'lru' ? XB : XA) + 1.22;
    return n;
  }
  function apply(n) {
    for (const k of Object.keys(T)) for (const o of T[k]) vis(o, n[k]);
    cardA.position.set(n.ax, CY, n.az); cardB.position.set(n.bx, n.by, n.bz);
    fileB.position.set(n.fx, n.fy, n.fz); tableB.position.set(n.tx, n.ty, n.tz);
    newF.position.x = n.nfx;
    aim(kA, bktTail(0), cardCorner(n.ax, n.az)); vis(kA, n.ka);
    aim(kB, bktTail(3), cardCorner(n.bx, n.bz)); vis(kB, n.kb);
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    const stay = (flag, keys) => {   // 刚出现的东西直接出现在目的地，消失的原地消失，不满场飞
      if (from[flag] < 0.02) for (const k of keys) from[k] = to[k];
      else if (to[flag] < 0.02) for (const k of keys) to[k] = from[k];
    };
    stay('A', ['ax', 'az']); stay('B', ['bx', 'by', 'bz']); stay('file', ['fx', 'fy', 'fz']); stay('tbl', ['tx', 'ty', 'tz']); stay('newF', ['nfx']);
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to)) n[k] = from[k] + (to[k] - from[k]) * t;
      cur = n;
      apply(n);
    });
  }

  // ── 小步骤
  // 镜头：不写 = 全貌。近景：后排到 lru_ 一排（第 1 步）/ 后排到 in_use_ 一排 / lru_ 一排到锁 / 整个 14 号分片 / 锁那一排到最前面
  const V_TOP = [-W / 2, -D / 2, W / 2, ZL + ED / 2 + 0.2, 0.8];
  const V_STRIP = [-W / 2, -D / 2, W / 2, ZU + ED / 2 + 0.1, 0.8], V_LOW = [-W / 2, ZFLAG - 0.5, W / 2, PZ1 + 0.1, 1.2];
  const V_PAD = [-W / 2, PZ0 - 0.1, W / 2, PZ1 + 0.1, 1.2], V_OPEN = [-W / 2, ZFR - 0.55, W / 2, D / 2, 1.2];
  const cardAt = (slot, dx, dz) => [SLOT[slot][0] + dx, CY + CH + 0.07, SLOT[slot][1] + dz];
  const keyOn = (slot) => cardAt(slot, -0.925, -0.42), refsOn = (slot) => cardAt(slot, -0.925, 0.24), icOn = (slot) => cardAt(slot, -0.925, 0.9);
  const tongueOn = (slot) => [SLOT[slot][0] - 1.4, CY + 0.1, SLOT[slot][1] + ED / 2 + 0.36];
  const ptrAt = (k) => [bktX(k) - 0.42, PT + 0.1, ZBK - 0.85], bktAt = (k) => [bktX(k), PT + 0.14, ZBK];
  const manAt = [PERX, PT + 0.85, ZFR], heldAt = [LKHX, PT + 0.2, ZFR - 0.2], freeAt = [LKFX, PT + 0.2, ZFR - 0.2];
  const lockAt = [LKPX, PT + 0.1, ZFR], usAt = [USX, PT + 0.12, ZFR], capAt = [CPX, PT + 0.1, ZFR], verdAt = [VDX, CY + 0.1, ZL];
  const byte0 = [byteX(0), FT + 0.12, ZS], dig0 = [digX(0), FT + 0.2, ZS];
  const L39 = { n: 39, bk: 1 }, L36 = { n: 36, bk: 1 };                     // 哈希表那一排出现以后的底子
  const INS = { ...L36, lock: 'held', b: 'use', br: 2, bt: 'e', us: 2, b3: 1 };   // Insert 刚把 000036 挂进哈希表的那一刻
  const HYP = { ...INS, hypo: 1, cap1: 1 };
  const steps = [
    { title: '文件号编码成 8 字节的键',
      text: '读 lemon 时先要用表文件 000039.ldb（表文件：磁盘上写好就不再修改的有序文件）。TableCache::Get 调 FindTable(39)，到表缓存里找“已经打开的 000039”。缓存用字节串当键，所以先把文件号 39 写成固定的 8 个字节，低位在前：39 的十六进制是 27，后面跟 7 个 00。这个表缓存存的是打开的表文件；之后读数据块用的块缓存是另一个缓存。',
      code: ['db/table_cache.cc', 44, 46],
      view: V_TOP,
      state: { n: 39, key: 'w' },
      notes: [
        { at: byte0, title: '8 个字节的键', text: '固定 8 字节、低位在前，所以是 27 00 00 00 00 00 00 00。这一步刚写出来，所以是橙色；之后它不再变，换成金色。' },
        { at: keyOn('lru0'), title: '一个缓存条目', text: '已经打开的 000039。左半是缓存记的账：键、引用数 refs、是否还在缓存里 in_cache；右半是它的值：打开的文件和读进内存的索引。' },
        { at: [tabX(1), FT + 0.12, ZTAB - 1.03], title: '另外两个开着的', text: '这两张小卡也是条目：000031、000022。它们按哈希落在 0 号和 1 号分片，这次用不到，不展开画。' },
      ] },
    { title: '算哈希，挑出一个分片',
      text: 'cache_->Lookup(key) 先对这 8 个字节算出一个 32 位的哈希 0xe929d2a0，这时还没拿任何锁。缓存分成 16 个分片，每片有自己的一把锁、一张哈希表、两条链表；哈希的最高 4 位决定去哪一片：第一位 e 就是 14。分片的用意源码没写明，看结构是让几个线程同时查不同文件时少抢同一把锁；代价是每片的容量各算各的（默认 62），片与片之间不互相借，常用文件要是碰巧挤在同一片，这一片会先开始关文件，别的片却还有空位——源码只靠哈希把文件摊开，没有写注释讨论这个取舍。',
      code: ['util/cache.cc', 378, 380],
      view: V_STRIP,
      state: { n: 39, key: 1, hash: 1, hd: 0, shard: 1 },
      notes: [
        { at: dig0, title: '最高 4 位', text: '第一位十六进制 e = 14，对应代码里的 hash >> 28。哈希是算定的值，所以是金色；这一步正被取用的那一位垫高、橙色。' },
        { at: [tabX(14), FT + 0.18, ZTAB], title: '14 号分片', text: '下面那一大块就是 14 号分片的里面。默认配置下每片容量 62：默认最多同时开 1000 个文件，留 10 个给别处，剩下 990 个给表缓存，摊到 16 片向上取整。' },
        { at: [TPX, PT + 0.1, ZU], title: '容量不跨片', text: '每个分片自己记 capacity_ 和 usage_（util/cache.cc 第 181、185 行），构造时把总容量平分给 16 片（第 366–370 行），淘汰也只在本片里挑（第 295 行）。' },
      ] },
    { title: '进这一片，先拿它的锁',
      text: '进到 14 号分片的 Lookup，第一行就是拿这一片的锁 mutex_。从现在到 Lookup 返回，别的线程不能查、也不能改这一片；另外 15 片各有各的锁，不受影响。画面上锁合上、涂成橙色，挪到橙色小人身边：小人就是这个读线程，它正拿着这把锁。',
      code: ['util/cache.cc', 254, 255],
      view: V_LOW,
      state: { n: 39, key: 1, hash: 1, lock: 'held' },
      notes: [
        { at: heldAt, title: '分片锁 mutex_', text: '这一片的哈希表、两条链、用量都归它管。拿和放都跟着函数走：进门拿，返回时放。' },
        { at: manAt, title: '读线程', text: '调用 Get 的那个线程。整段都是它在跑：查缓存、开文件、往缓存里放。' },
      ] },
    { title: '在哈希表里挑一个桶',
      text: '拿着锁查这一片的哈希表 table_。表现在有 4 个桶（一建出来就是 4 个，条目数超过桶数才翻倍）。用哈希的最低 2 位挑桶：0xe929d2a0 的最后一位是 0，落在 0 号桶。ptr 指着这个桶。',
      code: ['util/cache.cc', 115, 116],
      view: V_LOW,
      state: { ...L39, key: 1, hash: 1, lock: 'held', ptr: 0, ph: 1, verdict: 'bkt0' },
      notes: [
        { at: ptrAt(0), title: 'ptr 指着 0 号桶', text: 'ptr 先指着桶本身；桶里存的才是条目的地址。套环是橙色：这一步刚指过来。' },
        { at: verdAt, title: '怎么算出 0', text: '4 个桶，所以只看哈希的最低 2 位（hash & 3）。末位十六进制 0 写成二进制是 0000，后两位是 00，也就是 0。' },
        { at: bktAt(2), title: '虚线边的是空桶', text: '条目数超过桶数才翻倍，让平均每个桶不超过 1 个条目。这一片现在只有 1 个条目，另外 3 个桶都是空的。' },
      ] },
    { title: '比桶里的条目：找到',
      text: '0 号桶里挂着一个条目。同一个桶里可能挂着好几个条目，所以要逐个比：先比完整的 32 位哈希（一个整数，比得快），相同再比键的 8 个字节。这里两样都相同，循环一轮没走就停下：要找的就是 000039 这一条。Lookup 把它记作 e。',
      code: ['util/cache.cc', 117, 120],
      view: V_LOW,
      state: { ...L39, key: 1, hash: 1, lock: 'held', ptr: 0, verdict: 'hit', at: 'e', ath: 1 },
      notes: [
        { at: [bktX(0) + 0.4, PT + 0.22, (ZBK - 0.42 + ZL + ED / 2) / 2], title: '桶里存着条目的地址', text: '同一个桶的其他条目会用 next_hash 串在它后面；这里只有一个。' },
        { at: tongueOn('lru0'), title: 'e：找到的条目', text: '套住整张卡的环加深灰名牌 e，就是 LRUCache::Lookup 里的 e；环是橙色，因为这一步刚指过来。' },
        { at: verdAt, title: '先比哈希再比键', text: '哈希不同的条目在第一道比较就排除了，用不着逐字节比键。' },
      ] },
    { title: '有人用了：挪链、加引用',
      text: '找到后调 Ref(e)。此刻 refs 是 1：只有缓存自己拿着，所以它排在 lru_ 这条“没人在用、可以淘汰”的链上。现在有人要用了：先把它从 lru_ 摘下来，接到 in_use_ 上；再把 refs 加到 2，一份是缓存的，一份是这次调用方的。淘汰只从 lru_ 里挑，挪过来以后就不会在使用途中被删掉。桶号的结果牌和 ptr 用完了，收掉。',
      code: ['util/cache.cc', 219, 225],
      view: V_PAD,
      state: { ...L39, lock: 'held', a: 'use', ar: 2, arh: 1, at: 'e' },
      notes: [
        { at: keyOn('use'), title: '换了一条链', text: '条目在内存里没搬动，只是改了它和邻居的 next / prev 指针。画面上是从 lru_ 那一排挪到 in_use_ 这一排。' },
        { at: refsOn('use'), title: 'refs 从 1 变成 2', text: '引用计数：谁拿着这个条目谁占 1，减到 0 才真正释放。橙色表示这一步刚改。' },
        { at: [HXL, PT + 0.14, ZL], title: 'lru_ 空了', text: 'lru_ 上排的是 refs = 1 的条目：只有缓存自己拿着。' },
      ] },
    { title: '放锁，交出 handle',
      text: 'Lookup 返回：锁在这时放开，e 被当作 handle 交给调用方。命中的全过程就是：算一次哈希、拿一次锁、比一次键、改几根指针，没有碰磁盘。锁放开以后别的线程又能进这一片；这个条目排在 in_use_ 上，淘汰轮不到它。',
      code: ['util/cache.cc', 257, 260],
      view: V_PAD,
      state: { ...L39, lock: 'free', a: 'use', ar: 2, at: 'handle', ath: 1 },
      notes: [
        { at: freeAt, title: '锁放开了', text: '锁梁甩开、变回灰色，离开小人回到原位：这一片现在没人锁着。' },
        { at: tongueOn('use'), title: 'handle', text: '调用方手里的 handle 就是这个条目的地址，凭它取出里面的 Table。' },
      ] },
    { title: '用完放回 lru_',
      text: '调用方凭 handle 取出 Table，在 000039 里查 lemon，结果是这里没有（读文件的过程在表文件那个零件里用 000036 演）。用完调 Release：它再拿一次这一片的锁，refs 减 1 回到 1，只剩缓存自己那一份，于是把条目从 in_use_ 摘下、接到 lru_ 最新的一头，然后放锁。此刻 lru_ 上只有它一个，所以“最旧”“最新”两块小牌都贴在它身上。',
      code: ['util/cache.cc', 227, 238],
      view: V_PAD,
      state: { ...L39, lock: 'blip', ar: 1, arh: 1 },
      notes: [
        { at: lockAt, title: '这一步里拿了又放', text: 'Release 从进门到返回都拿着这一片的锁（util/cache.cc 第 264 行），返回时放开，所以画面上锁已经是空着的。' },
        { at: refsOn('lru0'), title: 'refs 回到 1', text: '和进来时正好相反：先减引用，减到只剩缓存那一份，就换回 lru_。' },
        { at: [XA + 1.22, CY + 0.1, ZFLAG], title: '最新的一头', text: '放回时接在链头的前面，也就是 lru_.prev；lru_.next 那头是最久没人用的。链上只有一个条目时，两头是同一个。' },
      ] },
    { title: '再要 000036',
      text: 'lemon 还可能在 000036.ldb 里，于是再来一遍 FindTable(36)，前两步照此类推：键是 24 后面 7 个 00（36 的十六进制是 24），哈希算出来是 0xe0531b9f，最高 4 位还是 e，又落在 14 号分片。这是碰巧：去哪一片只由哈希决定。',
      code: ['db/table_cache.cc', 44, 47],
      view: V_STRIP,
      state: { ...L36, key: 'w', hash: 1, hd: 0, shard: 1, lock: 'free' },
      notes: [
        { at: byte0, title: '新的键', text: '只有第一个字节不同：27 换成了 24。' },
        { at: dig0, title: '又是 e', text: '哈希完全不一样了，但最高 4 位碰巧相同，所以还是 14 号分片。' },
      ] },
    { title: '拿锁查 3 号桶：空的',
      text: '和刚才一样，先拿这一片的锁，再挑桶：这次哈希的最后一位是 f，最低 2 位是 3，落在 3 号桶。桶里是空指针，比较的循环一轮都不用走：这一片里没有 000036。',
      code: ['util/cache.cc', 115, 120],
      view: V_LOW,
      state: { ...L36, key: 1, hash: 1, lock: 'held', ptr: 3, ph: 1, verdict: 'miss' },
      notes: [
        { at: ptrAt(3), title: 'ptr 指着 3 号桶', text: '桶是半透明、虚线边的：里面是空指针，没挂任何条目。' },
        { at: verdAt, title: '怎么算出 3', text: '十六进制 f 写成二进制是 1111，后两位是 11，也就是 3。' },
        { at: heldAt, title: '又拿了一次锁', text: '每次 Lookup 都是进门拿、返回放。' },
      ] },
    { title: '没找到：放锁，空手返回',
      text: 'Lookup 返回空指针，锁在返回时放开。没有调 Ref，两条链都没动。接下来要去磁盘上现开这个文件，要读两次磁盘，比查缓存慢得多；这段时间不拿这一片的锁，别的线程照样能查这一片。（读路径在查内存表和表文件之前，也已经把数据库的大锁放开了。）',
      code: ['util/cache.cc', 254, 261],
      view: V_LOW,
      state: { ...L36, lock: 'free' },
      notes: [
        { at: freeAt, title: '开文件期间不拿锁', text: 'FindTable 在这次 Lookup 和后面的 Insert 之间，不拿表缓存的任何锁。代价是：两个线程可能同时发现没有 000036，各开一次；到第 19 步说它们怎么收场。' },
        { at: bktAt(3), title: '3 号桶还空着', text: '结果牌和 ptr 用完收掉了。' },
      ] },
    { title: '拼出文件名，打开文件',
      text: '没命中就现开一个。画面前面多出三排：内存里的局部变量、Env、磁盘上的文件。先拼文件名：数据库目录 + 6 位文件号 + .ldb，得到 000036.ldb；再经 Env（LevelDB 访问文件这类系统功能时经过的那层接口）打开成一个可以随机读的文件对象 file。每开一个文件都占着一份系统资源，所以这个缓存要限量。（要是 .ldb 打不开，会再试一次旧版本用的后缀 .sst。）',
      code: ['db/table_cache.cc', 48, 52],
      view: V_OPEN,
      state: { ...L36, lock: 'free', open: 1 },
      notes: [
        { at: [FNX + 0.5, MY + 0.1, ZM], title: 'fname', text: 'TableFileName 拼出来的名字。橙色：这一步刚写出来。' },
        { at: [FX, MY + 0.12, ZM], title: 'file：打开的文件', text: '以后读这个文件的任何一段，都通过它。黑箭头表示它指着磁盘上的那个文件。' },
        { at: [DTX, DY + 0.12, ZDK], title: '磁盘上的 000036.ldb', text: '此刻只是打开了，一个字节都还没读。锁一直空着，到第 17 步才再拿。' },
      ] },
    { title: '读文件末尾的 48 个字节',
      text: '把 file 交给 Table::Open。表文件把自己的“目录”放在末尾：最后固定 48 个字节，叫文件尾。所以第一次读磁盘，读的是从“文件长度 − 48”开始的 48 个字节。文件长度不用问磁盘：文件清单（记着每一层有哪些表文件的那张表）里记着每个文件的大小，调用方带过来了。',
      code: ['table/table.cc', 45, 48],
      view: V_OPEN,
      state: { ...L36, lock: 'free', open: 2 },
      notes: [
        { at: [DFX, DY + 0.12, ZDK], title: '文件尾', text: '每个表文件的最后 48 字节，长度固定，所以不用先知道文件里有什么就能读到它。' },
        { at: [segX(1), MY + 0.14, ZM], title: '读进内存的 48 字节', text: '第一次读磁盘。还没解开，只是一串字节。' },
      ] },
    { title: '解出索引块在哪',
      text: '文件尾里装着三样：元索引块的位置、索引块的位置（各是“偏移 + 长度”，两个一共占 40 字节，不足的补零），和 8 字节的魔数。先核对魔数，对不上就说明这不是表文件；再解出两个位置。索引块是这个文件的目录，下一步读它。元索引块登记的是可选的过滤器，默认没配，这次用不到。',
      code: ['table/table.cc', 51, 53],
      view: V_OPEN,
      state: { ...L36, lock: 'free', open: 3 },
      notes: [
        { at: [segX(1), MY + 0.14, ZM], title: '索引块的位置', text: '偏移 + 长度，告诉你索引块从文件的哪里开始、有多长。' },
        { at: [segX(2), MY + 0.14, ZM], title: '魔数', text: '固定值 0xdb4775248b80fb57，写在每个表文件的最后 8 个字节。' },
        { at: [DIX, DY + 0.12, ZDK], title: '指到这一段', text: '黑箭头：解出来的位置指着磁盘上的索引块。此刻还没读它。' },
      ] },
    { title: '把索引块读进内存',
      text: '按解出来的位置第二次读磁盘：把索引块整块读进内存，包成一个 Table 对象。索引块里每个数据块占一条：一个分隔键（不小于这一块里所有的键、又小于下一块的第一个键）加这一块在文件里的位置。有了它，以后查一个键就能直接算出该读哪一块。数据块此刻一块都没读。',
      code: ['table/table.cc', 61, 71],
      view: V_OPEN,
      state: { ...L36, lock: 'free', open: 4 },
      notes: [
        { at: [TX, MY + 0.12, ZM], title: 'table：带着索引', text: 'Table 对象里留着整块索引和 file，用到哪个数据块再去读哪个。' },
        { at: [-1.4, DY + 0.12, ZDK], title: '数据块没读', text: '默认没配过滤器，打开一个表文件只读两次磁盘：文件尾和索引块。两次都没拿分片锁。' },
      ] },
    { title: '文件和表包成一个值',
      text: '缓存里一个条目的值是一个指针，所以把 file 和 table 装进一个小结构 TableAndFile，叫 tf，交给 Insert。一起交过去的还有两样：它占 1 个单位的容量；一个删除函数 DeleteEntry，将来这个条目被删时，由它释放 Table、关掉文件。fname 和文件尾那三段已经用完，画面上收掉了。',
      code: ['db/table_cache.cc', 69, 72],
      view: V_OPEN,
      state: { ...L36, lock: 'free', open: 5 },
      notes: [
        { at: [FNX, MY + 0.1, ZM], title: 'tf', text: '只有两个字段：file 和 table。' },
        { at: [(FX + TX) / 2, MY + 0.14, ZM], title: '按个数算容量', text: '每个表文件都算 1，不看文件多大。所以容量数的是表文件的个数，大致就是最多同时开着几个。' },
      ] },
    { title: 'Insert：拿锁，造出条目',
      text: 'Insert 重新算一遍哈希、找到 14 号分片，进门又是先拿这一片的锁。然后分配一个新条目 e，记上键、哈希、值（tf）、删除函数和它占的容量 1。此刻 refs = 1，这一份是给马上要返回的 handle 的；in_cache = false：它还不在缓存里，哪条链都没接。磁盘和 Env 那两排演完了，画面上收起来。',
      code: ['util/cache.cc', 272, 283],
      view: V_OPEN,
      state: { ...L36, lock: 'held', b: 'new', br: 1, bt: 'e', bth: 1, us: 1 },
      notes: [
        { at: heldAt, title: '这时才又拿锁', text: '两次读盘都做完了才拿。从这里到 Insert 返回一直拿着。' },
        { at: refsOn('stg'), title: '新条目 e', text: 'refs = 1、in_cache = false。tf 的两块（file、table）就是它的值。' },
        { at: usAt, title: 'usage_ 和 capacity_', text: '这一片现在的用量是 1：记着 000039 一个条目。旁边是容量，默认配置下是 62。' },
      ] },
    { title: '缓存也拿一份引用',
      text: '容量大于 0，说明缓存是开着的：refs 再加 1 变成 2，这一份是缓存自己的；in_cache 置成 true；因为调用方马上要用，它直接接在 in_use_ 上，不经过 lru_。落的位置就是第 6 步 000039 待过的那个位置。',
      code: ['util/cache.cc', 285, 288],
      view: V_PAD,
      state: { ...L36, lock: 'held', b: 'use', br: 2, brh: 1, bih: 1, bt: 'e', us: 1 },
      notes: [
        { at: refsOn('use'), title: 'refs 从 1 变成 2', text: '一份是返回给调用方的 handle，一份是缓存的。' },
        { at: icOn('use'), title: 'in_cache = true', text: '从这一刻起它算缓存里的条目。' },
        { at: [HXU, PT + 0.14, ZU], title: '接在 in_use_ 上', text: '新条目一进来就有人在用。' },
      ] },
    { title: '用量加 1，挂进 3 号桶',
      text: 'usage_ 加上它占的 1，从 1 变成 2。然后把它挂进哈希表：键的哈希最低 2 位是 3，进 3 号桶，以后再要 000036 就能在这里找到。哈希表的 Insert 遇到同一个键的旧条目，会把旧的换下来交给调用处收尾；这次桶是空的，没有旧条目。',
      code: ['util/cache.cc', 289, 290],
      view: V_PAD,
      state: { ...INS, ush: 1, b3h: 1 },
      notes: [
        { at: usAt, title: 'usage_ 从 1 变成 2', text: '这一片现在记着两个条目，各占 1。' },
        { at: [bktX(3) + 0.4, PT + 0.22, (ZBK + ZL) / 2], title: '3 号桶有主了', text: '桶从虚线空位变成实心，箭头指着新条目；橙色是因为这一步刚挂上。' },
        { at: bktAt(3), title: '要是两个线程都开了它', text: '这次没有发生，只用文字回答第 11 步的问题：另一个线程如果先插了同一个键，这里会把它那一条顶出缓存（in_cache 置假、用量减回去、收回缓存那份引用）。要是它的调用方还拿着 handle，照样能用，等 Release、引用归零才关文件；已经放回了的，这里就当场关掉。所以同一个文件可能被开两次，缓存里留下的是后插入的那一份。' },
      ] },
    { title: '查用量：没超，放锁返回',
      text: 'Insert 的最后查一次：这一片的 usage_ 超过 capacity_ 了吗？2 对 62，没超，淘汰的循环一轮都不走。Insert 返回，锁放开，handle 交给调用方。',
      code: ['util/cache.cc', 295, 304],
      view: V_PAD,
      state: { ...INS, lock: 'free', bt: 'handle', bth: 1, verdict: 'under' },
      notes: [
        { at: verdAt, title: '比的是这一片', text: '每一片各管各的用量，淘汰也只在这一片里挑。' },
        { at: capAt, title: 'capacity_ = 62', text: '默认值：990 摊到 16 片。把 max_open_files 调大调小，它跟着变。' },
        { at: freeAt, title: '锁放开了', text: 'Insert 返回时放。' },
      ] },
    { title: '用完放回：排在最新一头',
      text: '调用方凭 handle 在 000036 里查到 lemon = "4"（怎么查，在表文件那个零件里演），然后 Release，和第 8 步照此类推：拿锁、refs 减到 1、从 in_use_ 摘下接到 lru_ 最新的一头、放锁。现在 lru_ 上有两个：000039 先放回，排在最旧一头；000036 后放回，排在最新一头。如果在这之前两个都没再被用过，这一片满了先走的是 000039。',
      code: ['util/cache.cc', 246, 252],
      view: V_PAD,
      state: { ...L36, lock: 'blip', b: 'lru', br: 1, brh: 1, us: 2, b3: 1 },
      notes: [
        { at: [(XA + XB) / 2, chainY + 0.1, ZL], title: '按放回的先后排队', text: '链头 → 000039 → 000036，越往右越新。' },
        { at: [XB + 1.22, CY + 0.1, ZFLAG], title: '“最新”换人了', text: '“最新”那块小牌从 000039 挪到了 000036 身上；“最旧”还贴在 000039 上。' },
        { at: [HXU, PT + 0.14, ZU], title: 'in_use_ 空了', text: '没有调用方拿着条目了。两个文件都还开着，等下次用。' },
      ] },
    { title: '假设：倒回刚插入时',
      text: '下面五步是假设：整个分片围上一圈墨色虚线，左后角换成“假设”横幅。默认每片容量 62，这个例子远没满，演不出淘汰。所以假设这一片的容量只有 1，并且把时间倒回第 19 步结束的那一刻：000036 刚接上 in_use_、挂进 3 号桶，usage_ 是 2，Insert 还拿着锁，正要查用量。000039 排在 lru_ 上。',
      code: ['util/cache.cc', 295, 295],
      view: V_PAD,
      state: HYP,
      notes: [
        { at: [TPX, PT + 0.2, ZU], title: '假设开始', text: '从这一步到最后都是假设，和前面真实的结局（两个条目都留在 lru_ 上）无关。' },
        { at: capAt, title: '假设的容量', text: '虚线边的牌子是假设出来的值。真实的默认值是 62，这里改成 1，只为把淘汰演出来。' },
        { at: keyOn('use'), title: '倒回到这里', text: '000036 回到 in_use_ 上，refs = 2；锁还在 Insert 手里。' },
      ] },
    { title: '假设：超了，取最旧的',
      text: '假设里 usage_ 2 对 capacity_ 1，超了，而且 lru_ 不是空的，于是进循环：取 lru_.next，也就是排在最旧一头的 000039，记作 old。in_use_ 上的 000036 有人拿着，循环只看 lru_，轮不到它；要是 lru_ 是空的，就算还超着也不删。',
      code: ['util/cache.cc', 295, 297],
      view: V_PAD,
      state: { ...HYP, verdict: 'over', at: 'old', ath: 1 },
      notes: [
        { at: tongueOn('lru0'), title: 'old：lru_.next', text: 'lru_ 上的条目 refs 都是 1（代码里有断言），没有调用方在用。' },
        { at: verdAt, title: '比出来超了', text: '用量 2 对假设的容量 1。' },
        { at: keyOn('use'), title: '在用的不动', text: 'in_use_ 上的条目有人拿着，淘汰的循环只扫 lru_。' },
      ] },
    { title: '假设：从表里和链上摘下',
      text: '先把 old 从哈希表里摘掉（第 298 行的 table_.Remove）：0 号桶空了，别的线程再也找不到它。再交给 FinishErase：从 lru_ 上摘下，in_cache 置成 false，usage_ 减去它占的 1，回到 1。这时条目本身还在，refs 还是 1：缓存那一份还没收回。',
      code: ['util/cache.cc', 309, 314],
      view: V_PAD,
      state: { ...HYP, a: 'off', aih: 1, at: 'old', us: 1, ush: 1 },
      notes: [
        { at: bktAt(0), title: '0 号桶空了', text: '哈希表里先摘掉，所以从这一刻起谁也查不到 000039。' },
        { at: icOn('lru0'), title: 'in_cache = false', text: '不再算缓存里的条目；它也不在任何一条链上了（链头指向它的箭头没了）。' },
        { at: usAt, title: 'usage_ 回到 1', text: '只剩 000036 一个条目，正好等于假设的容量。' },
      ] },
    { title: '假设：引用归零，关文件',
      text: 'FinishErase 最后收回缓存那一份引用（Unref）：refs 从 1 减到 0，没人再拿着它，于是调用当初登记的删除函数 DeleteEntry：释放 Table（连同读进内存的索引）、关掉文件，再释放条目本身。这些都是拿着分片锁做的。下次再要 000039，就得像 000036 那样现开。',
      code: ['util/cache.cc', 227, 233],
      view: V_PAD,
      state: { ...HYP, a: 'gone', us: 1 },
      notes: [
        { at: [XA, CY + CH + 0.1, ZL], title: '000039 这一条没了', text: '半透明 + 虚线边：已经不存在的东西。它开着的文件也关了。' },
        { at: heldAt, title: '锁还拿着', text: '删除函数在 Insert 拿着的锁里执行；关文件这一下也算在锁里。' },
      ] },
    { title: '假设：再比一次，停下',
      text: '淘汰的循环回头再比：usage_ 1 对 capacity_ 1，不超，循环停下。Insert 返回，放锁，000036 的 handle 交给调用方。假设到此结束；真实的情形是第 21 步那样，两个条目都留在 lru_ 上。',
      code: ['util/cache.cc', 295, 304],
      view: V_PAD,
      state: { ...HYP, a: 'gone', us: 1, lock: 'free', verdict: 'stop', bt: 'handle', bth: 1 },
      notes: [
        { at: verdAt, title: '不超了', text: '用量 1 对假设的容量 1：相等不算超，循环条件是“大于”。' },
        { at: freeAt, title: '锁放开了', text: 'Insert 返回时放。' },
        { at: tongueOn('use'), title: 'handle', text: '调用方拿到的是新插入的 000036。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '怎么拿到一个打开的表文件',
    intro: '这是 Get("lemon") 中间的一段：内存表里没找到，文件清单挑出两个可能有 lemon 的表文件，先 000039、后 000036，逐个向表缓存（TableCache）要“打开好的表文件”；拿到以后怎么在文件里找键，由表文件那个零件接着演。表缓存里此刻开着 000039、000031、000022 三个。前 21 步是真实发生的：000039 命中一次，000036 现开一次；最后五步是假设，把容量改小，演一次淘汰。本场景的约定：条目卡排在哪一排，就是挂在哪条链上。',
    steps, set,
  };
}
