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
// 场景从后往前六排：调用方算出来的键和哈希 → 16 个分片 → 14 号分片的里面（in_use_ 槽、lru_ 槽、哈希表、用量）
// → 现开一个文件时用到的局部变量 → Env → 磁盘上的 000036.ldb。
//
// 部件 → 源码
//   后排 橙牌 文件号 / key 8 块 / hash 8 块   FindTable 的 file_number、buf（EncodeFixed64）、Lookup 里的 hash    db/table_cache.cc:44-46, util/cache.cc:379
//       哈希是按 util/hash.cc 的算法对这 8 个字节真算出来的：39 → 0xe929d2a0，36 → 0xe0531b9f（31 → 0x0e07c343，22 → 0x1ff48fab）
//   16 块分片牌                              shard_[kNumShards]，hash >> 28 选一片                               util/cache.cc:350-351, 355, 363
//       0 号、1 号牌后面的小卡 = 000031、000022（按哈希落在那两片，不展开）
//   大底板 = 14 号分片                        一个 LRUCache：一把锁、usage_ / capacity_、两条链、一张哈希表        util/cache.cc:181-196
//   in_use_ / lru_ 两条槽                    两条环形双向链表的链头；条目在哪条槽里 = 挂在哪条链上                 util/cache.cc:187-194
//   lru_ 槽后沿的长箭头                       lru_.next 最旧、lru_.prev 最新，淘汰从最旧一头删                     util/cache.cc:188, 295-296
//   table_ 的 4 个桶                         HandleTable：list_[hash & (length_ - 1)]，初始 4 个桶                util/cache.cc:115-116, 124
//   条目卡（深色托板）                         LRUHandle：键、refs、in_cache（左半）；value → TableAndFile（右半）   util/cache.cc:43-54, db/table_cache.cc:14-17
//   桶 → 条目卡的箭头                         桶里存的条目地址（*ptr）                                           util/cache.cc:76, 83
//   橙色套环 + 舌片 ptr / e / handle / tf     FindPointer 的 ptr、Lookup / Insert 的 e、FindTable 的 handle、tf    util/cache.cc:116, 256, 274; db/table_cache.cc:47, 69
//   墨色套环 old                             淘汰循环里的 old = lru_.next                                       util/cache.cc:296
//   usage_ / capacity_ 两块牌                 这一片的用量和容量；990 摊到 16 片，每片 62                          util/cache.cc:367, db/db_impl.cc:121-124
//   前面 fname / file / table / 文件尾        FindTable 和 Table::Open 的局部变量                                db/table_cache.cc:49-52, table/table.cc:45-71
//   Env 那一条                               env_->NewRandomAccessFile：读写磁盘都经过 Env                       db/table_cache.cc:52
//   最前排 000036.ldb                         数据块 | 元索引块 | 索引块 | 文件尾 48 字节                          table/format.h:46-53, table/format.cc:32-41
//       数据块画成一整段（有多少块这里不关心，也没读）
//
// 数据：规程里的全局示例数据。条目卡在槽里的左右位置固定（000039 靠"最旧"一头，000036 靠"最新"一头），只在两条槽之间前后挪。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', DGREY = '#868e96', LGREY = '#e9ecef';
  const light = K.shade(color, 1.45), trayC = K.shade(color, 0.72), CALL2 = K.shade(CALL, 1.6);

  // 尺寸
  const W = 13.2, D = 15.45, FT = 0.12, PT = FT + 0.05;                    // 地板；14 号分片底板的顶面
  const PX0 = -6.45, PX1 = 6.45, PZ0 = -5.575, PZ1 = 3.625;                 // 14 号分片底板的范围
  const TABW = (PX1 - PX0) / 16, tabX = (i) => PX0 + (i + 0.5) * TABW;    // 16 块分片牌沿底板后沿排开
  const ZS = -7.075, ZTAB = -5.975;                                        // 后排（键、哈希）和分片牌的 z
  const EW = 4.8, ED = 2.3, XA = -1.45, XB = 3.85, HX = -5.35;            // 条目卡的宽 / 深；000039、000036 两列；链头
  const ZU = -4.125, ZDIR = -1.825, ZL = -0.275, ZBK = 2.275, ZFR = 3.175;         // in_use_ 槽、新旧箭头、lru_ 槽、桶、用量那一排
  const ZM = 4.6, ZENV = 5.725, ZDK = 6.85, MY = FT + 0.04;                             // 局部变量那一排、Env、磁盘
  const laneZ = { use: ZU, lru: ZL, gone: ZL };
  const bktX = (k) => XA + 1.7 + k * (XB - XA) / 3;                         // 桶排在两张卡的右沿下面：桶 → 卡的箭头贴着卡的右边走
  const CY = PT + 0.02, CH = 0.14;                                        // 条目卡的底、厚
  const REQX = -3.85, KEYHX = -2.37, byteX = (i) => -1.72 + i * 0.52, HASHHX = 2.91, digX = (i) => 3.59 + i * 0.38;
  const FX = -1.95, TX = 0.05, FNX = -4.75, segX = (i) => 2.4 + i * 1.6;  // file、table、fname、文件尾三段在局部变量那一排的 x
  const DTX = -5.1, DIX = 2.8, DFX = 5.1;                                 // 磁盘文件上：文件名、索引块、文件尾的 x
  const VOX = 1.4, VFZ = -0.57, VTZ = 0.52;                               // 条目卡上 value 两块的位置（相对卡心）

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05));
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

  // ── 地板、14 号分片的底板
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  put(group, K.box(PX1 - PX0, PT - FT, PZ1 - PZ0, K.shade(color, 1.6), 0.15), 0, FT, (PZ0 + PZ1) / 2);

  // ── 后排：调用方手里的 文件号 → key（8 字节）→ hash（8 位十六进制）
  for (const f of [39, 36]) {
    tog('req' + f, put(group, plate('文件号 ' + f, 1.7, 0.8, CALL), REQX, FT, ZS));
    tog('b' + f, put(group, plate(f === 39 ? '27' : '24', 0.49, 0.8, PAPER, { h: 0.1 }), byteX(0), FT, ZS));
  }
  tog('key', put(group, plate('key', 0.7, 0.8, CALL2), KEYHX, FT, ZS));
  tog('key', fixed([REQX + 0.85, FT + 0.2, ZS], [KEYHX - 0.33, FT + 0.2, ZS]));
  for (let i = 1; i < 8; i++) tog('key', put(group, plate('00', 0.49, 0.8, PAPER, { h: 0.1 }), byteX(i), FT, ZS));
  tog('hash', put(group, plate('hash', 0.9, 0.8, CALL2), HASHHX, FT, ZS));
  tog('hash', fixed([byteX(7) + 0.25, FT + 0.2, ZS], [HASHHX - 0.45, FT + 0.2, ZS]));
  const HASH = { 39: 'e929d2a0', 36: 'e0531b9f' };
  for (const f of [39, 36]) for (let i = 0; i < 8; i++) {
    const end = i === 0 || i === 7, name = 'h' + f + (end ? '_' + i : '');
    tog(name, put(group, plate(HASH[f][i], 0.35, 0.8, PAPER, { h: 0.1 }), digX(i), FT, ZS));
    if (end) tog(name + 'L', put(group, plate(HASH[f][i], 0.37, 0.84, GOLD, { h: 0.18 }), digX(i), FT, ZS));   // 正在被取用的那一位：金色、垫高
  }
  // 调用方查表的结果（读文件的过程在别的零件里演）：占哈希那一段的位置
  tog('u39', put(group, plate('000039 里没有 lemon', 3.95, 0.8, CALL), 4.45, FT, ZS));
  tog('u36', put(group, plate('000036 里 lemon = "4"', 3.95, 0.8, CALL), 4.45, FT, ZS));

  // ── 16 个分片：shard_[0..15]。14 号亮着，下面的大底板就是它的里面；0、1 号后面各躺着一张小卡
  for (let i = 0; i < 16; i++) {
    put(group, plate(String(i), TABW - 0.06, 0.65, i === 14 ? color : i < 2 ? light : LGREY, { h: i === 14 ? 0.16 : 0.08 }), tabX(i), FT, ZTAB);
  }
  put(group, plate('000031', 0.7, 1.3, PAPER, { rot: true }), tabX(0), FT, ZTAB - 1.02);
  put(group, plate('000022', 0.7, 1.3, PAPER, { rot: true }), tabX(1), FT, ZTAB - 1.02);
  tog('shard', put(group, K.box(TABW + 0.12, 0.07, 0.83, GOLD, 0.05), tabX(14), FT, ZTAB));
  tog('shard', fixed([digX(0) + 0.1, FT + 0.34, ZS + 0.47], [tabX(14) - 0.25, FT + 0.34, ZTAB - 0.38]));
  tog('shard', put(group, plate(['hash >> 28', '最高 4 位 e → 14 号分片'], 4.6, 1.5, GOLD), XB, CY, ZU - 0.2));

  // ── 14 号分片里面：两条槽（两条链表）+ 链头
  put(group, noShadow(K.box(PX1 - PX0 - 0.14, 0.02, ED + 0.12, light, 0.08)), 0, PT, ZU);
  put(group, noShadow(K.box(PX1 - PX0 - 0.14, 0.02, ED + 0.95, LGREY, 0.08)), 0, PT, ZL - 0.4);
  put(group, plate(['in_use_', '有人在用', '不会淘汰'], 2.0, ED, color, { h: 0.12 }), HX, PT, ZU);
  put(group, plate(['lru_', '没人在用', '可以淘汰'], 2.0, ED, DGREY, { h: 0.12 }), HX, PT, ZL);
  { // lru_ 的新旧方向：一条平躺的长箭头，从最新一头指向最旧一头（淘汰从箭头尖那头开始）
    const x0 = XA - EW / 2, x1 = XB + EW / 2, s = new THREE.Shape();
    s.moveTo(x1, -0.33); s.lineTo(x0 + 0.5, -0.33); s.lineTo(x0 + 0.5, -0.4); s.lineTo(x0, 0);
    s.lineTo(x0 + 0.5, 0.4); s.lineTo(x0 + 0.5, 0.33); s.lineTo(x1, 0.33); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    put(group, noShadow(K.solid(geo, DGREY)), 0, CY, ZDIR);
    put(group, K.silk('最旧 · 满了先删这头', 3.8, 0.66, { ink: '#ffffff' }), x0 + 2.45, CY + 0.052, ZDIR);
    put(group, K.silk('最新 · 刚放回的', 3.2, 0.66, { ink: '#ffffff' }), x1 - 2.35, CY + 0.052, ZDIR);
  }
  // 链上的小箭头：链头 → 第一个 → 第二个
  const chainY = CY + 0.09;
  tog('cLA', fixed([HX + 1.0, chainY, ZL], [XA - EW / 2, chainY, ZL]));
  tog('cLAB', fixed([XA + EW / 2, chainY, ZL], [XB - EW / 2, chainY, ZL]));
  tog('cUA', fixed([HX + 1.0, chainY, ZU], [XA - EW / 2, chainY, ZU]));
  tog('cUB', fixed([HX + 1.0, chainY, ZU], [XB - EW / 2, chainY, ZU]));

  // ── 哈希表 table_：4 个桶。有条目的桶是主色，空桶是灰的
  put(group, plate('table_ 哈希表：4 个桶', 5.4, 0.8, trayC), -3.6, PT, ZBK);
  for (let k = 0; k < 4; k++) {
    const empty = put(group, plate('桶 ' + k, 1.6, 0.8, GREY), bktX(k), PT, ZBK);
    if (k === 0 || k === 3) { tog('k' + k + 'e', empty); tog('k' + k + 'f', put(group, plate('桶 ' + k, 1.6, 0.8, color, { h: 0.12 }), bktX(k), PT, ZBK)); }
  }
  for (const k of [0, 3]) {   // ptr：套住一个桶的环 + 往后伸的舌片
    const g = tog('ptr' + k, put(group, new THREE.Group(), bktX(k), PT, ZBK));
    g.add(K.box(1.6 + 0.2, 0.06, 0.8 + 0.2, CALL, 0.07));
    g.add(K.at(K.box(0.75, 0.07, 0.95, CALL, 0.05), -0.42, 0, -0.85));
    g.add(K.at(K.silk('ptr', 0.7, 0.86, { rot: true, ink: K.inkOn(CALL) }), -0.42, 0.082, -0.85));
    noShadow(g);
  }
  const bktTail = (k) => [bktX(k) + 0.4, PT + 0.22, ZBK - 0.42], bktTip = (k, z) => [bktX(k) + 0.4, PT + 0.22, z + ED / 2 + 0.04];
  const kA = arrow(INK), kB = arrow(INK);
  group.add(kA, kB);

  // ── 用量那一排：这一片的名字、usage_、capacity_
  put(group, plate('14 号分片里面', 2.7, 0.7, color), -5.0, PT, ZFR);
  tog('us1', put(group, plate('usage_ = 1', 3.4, 0.7, light), -1.7, PT, ZFR));
  tog('us2', put(group, plate('usage_ = 2', 3.4, 0.7, light), -1.7, PT, ZFR));
  tog('cap62', put(group, plate('capacity_ = 62', 4.4, 0.7, trayC), 2.45, PT, ZFR));
  tog('cap1', put(group, plate('假设 capacity_ = 1', 4.4, 0.7, DGREY), 2.45, PT, ZFR));

  // ── 条目卡：左半 LRUHandle 记的账（键、refs、in_cache），右半 value（TableAndFile 的两块）
  const filePiece = () => plate('file 句柄', 1.8, 1.0, GREY, { h: 0.1 });
  const tablePiece = () => plate('table 索引', 1.8, 1.1, PAPER, { h: 0.1 });
  function ring(col, text) {   // 套住整张卡的环 + 从前沿左边伸出来的舌片，印着变量名
    const g = new THREE.Group();
    g.add(K.box(EW + 0.3, 0.07, ED + 0.3, col, 0.14));
    g.add(K.at(K.box(1.8, 0.07, 0.75, col, 0.05), -VOX, 0, ED / 2 + 0.34));
    g.add(K.at(K.silk(text, 1.7, 0.75, { ink: K.inkOn(col) }), -VOX, 0.082, ED / 2 + 0.36));
    return noShadow(g);
  }
  function card(id, x, fileNo, own) {
    const g = tog(id, put(group, new THREE.Group(), x, CY, ZL));
    tog(id + 'e', put(g, ring(CALL, 'e'), 0, 0, 0));
    tog(id + 'h', put(g, ring(CALL, 'handle'), 0, 0, 0));
    g.add(K.box(EW, CH, ED, trayC, 0.1));
    put(g, plate(fileNo, 2.7, 0.7, PAPER, { h: 0.05 }), -0.95, CH, -0.72);
    put(g, K.silk('refs', 0.95, 0.62, { ink: '#ffffff' }), -1.8, CH + 0.012, 0);
    for (let v = 0; v < 3; v++) {   // refs：一排 0 1 2，当前值那块亮起
      tog(id + 'i' + v, put(g, plate(String(v), 0.5, 0.6, LGREY, { h: 0.04 }), -1.0 + v * 0.55, CH, 0));
      tog(id + 'r' + v, put(g, plate(String(v), 0.5, 0.6, GOLD, { h: 0.14 }), -1.0 + v * 0.55, CH, 0));
    }
    put(g, plate('in_cache true', 2.7, 0.68, light, { h: 0.05 }), -0.95, CH, 0.72);
    if (own) { put(g, filePiece(), VOX, CH, VFZ); put(g, tablePiece(), VOX, CH, VTZ); }
    return g;
  }
  const cardA = card('A', XA, '000039', true), cardB = card('B', XB, '000036', false);
  // 000036 的 value 两块单独做：先在前面一块块造出来，Insert 之后搬到它的条目卡上
  const fileB = tog('file', put(group, filePiece(), FX, MY, ZM)), tableB = tog('tbl', put(group, tablePiece(), TX, MY, ZM));
  // 被淘汰的 000039：半透明的空壳 + 一块牌子；外面套着 old
  const ghost = tog('Ag', put(group, new THREE.Group(), XA, CY, ZL));
  ghost.add(ring(INK, 'old'));
  ghost.add(K.box(EW, CH, ED, GREY, 0.1, { opacity: 0.45 }));
  put(ghost, noShadow(plate(['000039 已淘汰', 'in_cache false · refs 0', '索引已释放 · 文件已关'], 4.4, 2.0, DGREY, { h: 0.05 })), 0, CH, 0);

  // ── 结果牌：放在 000036 那一列的 lru_ 槽里（需要它的时候那个位置都空着）
  const VERD = {
    bkt0: [['hash & (4 − 1) = 0', '最低 2 位 → 0 号桶'], CALL2],
    hit: [['哈希相同 · 键相同', '找到了，就是它'], color],
    miss: [['最低 2 位 = 3', '3 号桶是空的 → 没找到'], INK],
    under: [['2 ≤ 62', '没超 → 不淘汰'], INK],
    over: [['假设：2 > 1', '超了 → 删最旧的'], DGREY],
  };
  for (const k of Object.keys(VERD)) tog('v_' + k, put(group, plate(VERD[k][0], 4.2, 1.9, VERD[k][1]), XB - 0.25, CY, ZL));

  // ── 前面三排：现开 000036 时的局部变量（内存）｜ Env ｜ 磁盘上的 000036.ldb
  put(group, noShadow(K.box(PX1 - PX0, MY - FT, 1.45, PAPER, 0.12)), 0, FT, ZM);
  tog('idle', put(group, K.silk('现开一个文件时用到的局部变量（在内存里）', 9, 0.8, { ink: DGREY }), 0, MY + 0.012, ZM));
  put(group, plate('Env：读写磁盘都从这里过', PX1 - PX0, 0.6, GREY, { h: 0.1 }), 0, FT, ZENV);
  put(group, K.box(PX1 - PX0, 0.04, 1.45, LGREY, 0.12), 0, FT, ZDK);
  const DY = FT + 0.04, DSEG = 1.25;
  put(group, plate('000036.ldb', 2.6, DSEG, trayC, { h: 0.1 }), DTX, DY, ZDK);
  put(group, plate(['数据块', '一块都没读'], 3.6, DSEG, light, { h: 0.1 }), -1.95, DY, ZDK);
  put(group, plate('元索引块', 1.9, DSEG, GREY, { h: 0.1 }), 0.85, DY, ZDK);
  put(group, plate('索引块', 1.9, DSEG, PAPER, { h: 0.1 }), DIX, DY, ZDK);
  put(group, plate(['文件尾', '48 字节'], 2.6, DSEG, GOLD, { h: 0.1 }), DFX, DY, ZDK);
  tog('hf', put(group, K.box(2.6 + 0.2, 0.06, DSEG + 0.2, CALL, 0.08), DFX, DY, ZDK));     // 正在读的那一段：橙边
  tog('hi', put(group, K.box(1.9 + 0.2, 0.06, DSEG + 0.2, CALL, 0.08), DIX, DY, ZDK));
  tog('fn', put(group, plate('fname = 000036.ldb', 3.3, 0.8, CALL2), FNX, MY, ZM));
  const arrY = FT + 0.26, memF = ZM + 0.66, dskB = ZDK - DSEG / 2 - 0.04;                  // 局部变量那一排的前沿、磁盘文件的后沿
  tog('te', fixed([FX - 0.6, arrY, memF - 0.1], [DTX + 1.0, arrY, dskB]));
  const tfG = tog('tf', put(group, new THREE.Group(), (FX + TX) / 2, MY, ZM));
  tfG.add(K.box(4.1, 0.05, 1.4, CALL, 0.08));
  put(tfG, plate(['tf', 'TableAndFile'], 3.3, 1.25, CALL), FNX - (FX + TX) / 2, 0, 0);
  tog('raw', put(group, plate(['读进来的 48 个字节', '还没解开'], 4.75, 1.25, GOLD, { h: 0.12 }), segX(1), MY, ZM));
  [[['元索引块', '的位置'], GREY], [['索引块', '的位置'], PAPER], [['魔数', '8 字节'], GOLD]].forEach(([t, c], i) =>
    tog('dec', put(group, plate(t, 1.55, 1.25, c, { h: 0.12 }), segX(i), MY, ZM)));
  tog('r1', fixed([DFX, arrY, dskB], [DFX, arrY, memF], CALL));
  tog('ih', fixed([segX(1) - 0.3, arrY, memF], [DIX + 0.45, arrY, dskB]));
  tog('r2', fixed([DIX - 0.5, arrY, dskB], [TX + 0.5, arrY, memF - 0.1], CALL));

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   n 39|36         调用方要的文件号（后排印哪一份）     key / hash  后排显示键 / 哈希
  //   shard           标出"最高 4 位 → 分片"              low         标出哈希最低一位（挑桶用）
  //   ptr 0|3         ptr 指着哪个桶                      verdict     结果牌：bkt0 hit miss under over
  //   a 'lru'|'use'|'gone'  000039 那条在哪条链上（gone = 被淘汰；默认 lru）   ar 它的 refs（默认 1）   at 它身上的变量名 'e'|'handle'
  //   b 'use'|'lru'   000036 那条在哪条链上（缺省 = 还没进缓存）   br / bt 同上
  //   open 1..5       现开 000036 做到哪：1 打开文件 2 读了文件尾 3 解开 4 读了索引块 5 包成 tf
  //   use 'u39'|'u36' 调用方查表的结果牌（占哈希的位置）    cap1        假设这一片的容量只有 1
  function pose(s) {
    const n = {};
    for (const k of Object.keys(T)) n[k] = 0;
    const on = (k, c) => { n[k] = c ? 1 : 0; };
    const f = s.n, a = s.a || 'lru', b = s.b, ar = s.ar ?? 1, open = s.open || 0;
    for (const g of [39, 36]) {
      const me = f === g;
      on('req' + g, me); on('b' + g, me && s.key); on('h' + g, me && s.hash);
      on('h' + g + '_0', me && s.hash && !s.shard); on('h' + g + '_0L', me && s.hash && s.shard);
      on('h' + g + '_7', me && s.hash && !s.low); on('h' + g + '_7L', me && s.hash && s.low);
    }
    on('key', s.key); on('hash', s.hash); on('shard', s.shard);
    on('ptr0', s.ptr === 0); on('ptr3', s.ptr === 3);
    if (s.verdict) on('v_' + s.verdict, 1);
    if (s.use) on(s.use, 1);
    on('A', a !== 'gone'); on('Ag', a === 'gone'); on('Ae', s.at === 'e'); on('Ah', s.at === 'handle');
    on('B', b); on('Be', s.bt === 'e'); on('Bh', s.bt === 'handle');
    for (let v = 0; v < 3; v++) { on('Ar' + v, ar === v); on('Ai' + v, ar !== v); on('Br' + v, s.br === v); on('Bi' + v, s.br !== v); }
    on('k0f', a !== 'gone'); on('k0e', a === 'gone'); on('k3f', b); on('k3e', !b);
    on('cLA', a === 'lru'); on('cLAB', a === 'lru' && b === 'lru'); on('cUA', a === 'use'); on('cUB', b === 'use' && a !== 'use');
    const usage = (a !== 'gone' ? 1 : 0) + (b ? 1 : 0);
    on('us1', usage === 1); on('us2', usage === 2); on('cap62', !s.cap1); on('cap1', s.cap1);
    on('idle', open === 0); on('fn', open >= 1 && open <= 4); on('file', open >= 1 || b); on('tbl', open >= 4 || b); on('tf', open === 5);
    on('te', open >= 1 && open <= 4); on('raw', open === 2); on('dec', open === 3 || open === 4);
    on('r1', open === 2); on('hf', open === 2); on('ih', open === 3 || open === 4); on('hi', open === 3 || open === 4); on('r2', open === 4);
    n.ka = a !== 'gone' ? 1 : 0; n.kb = b ? 1 : 0;
    n.az = laneZ[a]; n.bz = laneZ[b || 'use'];
    [n.fx, n.fy, n.fz] = b ? [XB + VOX, CY + CH, laneZ[b] + VFZ] : [FX, MY, ZM];
    [n.tx, n.ty, n.tz] = b ? [XB + VOX, CY + CH, laneZ[b] + VTZ] : [TX, MY, ZM];
    return n;
  }
  function apply(n) {
    for (const k of Object.keys(T)) for (const o of T[k]) vis(o, n[k]);
    cardA.position.z = n.az; cardB.position.z = n.bz;
    fileB.position.set(n.fx, n.fy, n.fz); tableB.position.set(n.tx, n.ty, n.tz);
    aim(kA, bktTail(0), bktTip(0, n.az)); vis(kA, n.ka);
    aim(kB, bktTail(3), bktTip(3, n.bz)); vis(kB, n.kb);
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
    stay('B', ['bz']); stay('file', ['fx', 'fy', 'fz']); stay('tbl', ['tx', 'ty', 'tz']);
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to)) n[k] = from[k] + (to[k] - from[k]) * t;
      cur = n;
      apply(n);
    });
  }

  // ── 小步骤
  const cardAt = (x, lane) => [x - 2.32, CY + CH + 0.02, laneZ[lane] - 1.07];                // 条目卡的左后角
  const refsAt = (x, lane) => [x - 2.25, CY + CH + 0.04, laneZ[lane] + 0.3];                 // refs 那一行的左端
  const tongueAt = (x, lane) => [x - VOX - 0.8, CY + 0.1, laneZ[lane] + ED / 2 + 0.38];      // 套环舌片的左端
  const headAt = (z) => [HX - 0.9, PT + 0.24, z - 1.05];
  const ptrAt = (k) => [bktX(k) - 0.42, PT + 0.1, ZBK - 1.28], verdAt = [XB + 1.75, CY + 0.1, ZL - 0.85];
  const byte0 = [byteX(0), FT + 0.14, ZS - 0.38], dig = (i) => [digX(i), FT + 0.3, ZS - 0.4], useAt = [4.45 - 1.85, FT + 0.1, ZS - 0.36];
  const usageAt = [-1.7 - 1.6, PT + 0.1, ZFR + 0.3], capAt = [2.45 + 2.1, PT + 0.1, ZFR + 0.3];
  const S39 = { n: 39, key: 1, hash: 1 }, S36 = { n: 36, key: 1, hash: 1 };
  const steps = [
    { title: '文件号编码成 8 字节的键',
      text: '读 lemon 时先要查 000039.ldb。TableCache::Get 调 FindTable(39)，到缓存里找“已经打开的 000039”。缓存只认字节串当键，所以先把文件号 39 写成固定的 8 个字节，低位在前：39 的十六进制是 27，后面跟 7 个 00。',
      code: ['db/table_cache.cc', 44, 46],
      state: { n: 39, key: 1 },
      notes: [
        { at: byte0, title: '8 个字节的键', text: '固定 8 字节、低位在前，所以是 27 00 00 00 00 00 00 00。' },
        { at: cardAt(XA, 'lru'), title: '一个缓存条目', text: '已经打开的 000039。左半是缓存记的账：键、refs、in_cache；右半是它的值：打开的文件 + 读进内存的索引。' },
        { at: [tabX(0) + 0.4, FT + 0.1, ZTAB - 1.6], title: '另外两个开着的', text: '000031、000022 也开着，但按哈希落在 0 号和 1 号分片，这次用不到，不展开画。' },
      ] },
    { title: '算哈希，挑出一个分片',
      text: 'cache_->Lookup(key) 先对这 8 个字节算一个 32 位的哈希：0xe929d2a0。缓存内部分成 16 个分片，每片有自己的一把锁、一张哈希表、两条链表。取哈希的最高 4 位决定去哪一片：十六进制第一位 e 就是 14。分片是为了让多个线程同时查不同文件时，少抢同一把锁。',
      code: ['util/cache.cc', 378, 380],
      state: { ...S39, shard: 1 },
      notes: [
        { at: dig(0), title: '最高 4 位', text: '第一位十六进制 e = 14，对应代码里的 hash >> 28。' },
        { at: [tabX(14) + 0.3, FT + 0.2, ZTAB + 0.28], title: '14 号分片', text: '下面这一大块就是 14 号分片的里面。每片容量 62：总容量 990 摊到 16 片，向上取整。' },
      ] },
    { title: '在哈希表里挑一个桶',
      text: '进到 14 号分片，先上这一片的锁，再查它的哈希表 table_。表现在有 4 个桶（一建出来就是 4 个，条目多了再翻倍）。用哈希的最低 2 位挑桶：0xe929d2a0 的最后一位是 0，落在 0 号桶。ptr 指着这个桶。',
      code: ['util/cache.cc', 115, 116],
      state: { ...S39, low: 1, ptr: 0, verdict: 'bkt0' },
      notes: [
        { at: ptrAt(0), title: 'ptr 指着 0 号桶', text: 'ptr 先指着桶本身；桶里存的才是条目的地址。' },
        { at: dig(7), title: '最低 2 位', text: '4 个桶只看最低 2 位。最后一位十六进制是 0，二进制 0000，取后两位得 0。' },
        { at: [bktX(2), PT + 0.1, ZBK + 0.34], title: '为什么才 4 个桶', text: '条目数超过桶数才翻倍，保持平均每个桶不到 1 个条目。这一片现在只有 1 个条目。' },
      ] },
    { title: '比桶里的条目：找到',
      text: '0 号桶里挂着一个条目。同一个桶里可能挂着好几个条目，所以要逐个比：先比完整的 32 位哈希（一个整数，快），相同再比键的 8 个字节。这里两样都相同，循环一轮没走就停下：要找的就是 000039 这一条。Lookup 把它记作 e。',
      code: ['util/cache.cc', 117, 120],
      state: { ...S39, ptr: 0, verdict: 'hit', at: 'e' },
      notes: [
        { at: [bktX(0) + 0.4, PT + 0.22, (ZBK - 0.42 + ZL + ED / 2) / 2], title: '桶里存着条目的地址', text: '同一个桶的其他条目会用 next_hash 串在它后面；这里只有一个。' },
        { at: tongueAt(XA, 'lru'), title: 'e：找到的条目', text: '橙色套环套住的就是 LRUCache::Lookup 里的 e。' },
        { at: verdAt, title: '先比哈希再比键', text: '不匹配的条目绝大多数在比哈希这一步就排除了，用不着逐字节比键。' },
      ] },
    { title: '先挪到 in_use_',
      text: '找到后调 Ref(e)。此刻它的 refs 是 1：只有缓存自己拿着，没有调用方在用，所以它躺在 lru_ 这条“可以淘汰”的链上。现在有人要用了，先把它从 lru_ 摘下来，接到 in_use_ 上。淘汰只从 lru_ 里挑，挪过来以后就不会在使用途中被删掉。',
      code: ['util/cache.cc', 219, 223],
      state: { ...S39, a: 'use', at: 'e' },
      notes: [
        { at: cardAt(XA, 'use'), title: '换了一条链', text: '条目在内存里没搬动，只是改了它和邻居的 next / prev 指针。画面上是从前面的槽挪到后面的槽。' },
        { at: headAt(ZL), title: 'lru_ 空了', text: 'lru_ 上只放 refs = 1 的条目：只有缓存自己拿着。' },
        { at: headAt(ZU), title: 'in_use_', text: '这条链上是 refs ≥ 2 的条目：除了缓存，还有调用方拿着。' },
      ] },
    { title: 'refs 加 1，交出去',
      text: 'refs 从 1 变成 2：一份是缓存的，一份是这次调用方的。然后 Lookup 把 e 当作 handle 返回给调用方。命中的全过程就是：算一次哈希、比一次键、改几根指针，没有碰磁盘。',
      code: ['util/cache.cc', 224, 224],
      state: { ...S39, a: 'use', ar: 2, at: 'handle' },
      notes: [
        { at: refsAt(XA, 'use'), title: 'refs = 2', text: '引用计数：谁拿着这个条目谁占 1。减到 0 才真正释放。' },
        { at: tongueAt(XA, 'use'), title: 'handle', text: '调用方手里的 handle 就是这个条目的地址，凭它取出里面的 Table。' },
      ] },
    { title: '用完放回 lru_',
      text: '调用方凭 handle 取出 Table，在 000039 里查 lemon（怎么读文件在表文件那个零件里演；结果是这里没有）。用完调 Release，里面是 Unref：refs 减 1 回到 1，只剩缓存自己那一份，于是从 in_use_ 摘下，接到 lru_ 最新的一头。此刻 lru_ 上只有它一个，它既是最旧也是最新。',
      code: ['util/cache.cc', 227, 238],
      state: { n: 39, key: 1, use: 'u39' },
      notes: [
        { at: useAt, title: '这次白查了', text: '000039 的键范围盖住了 lemon，里面却没有，所以还得去下一个文件 000036。' },
        { at: refsAt(XA, 'lru'), title: 'refs 回到 1', text: '和进来时正好相反：先减引用，减到只剩缓存那一份，就换回 lru_。' },
        { at: [XB + EW / 2 - 0.2, CY + 0.08, ZDIR + 0.2], title: '最新的一头', text: '放回时总是接在链头的前面，也就是 lru_.prev；lru_.next 那头是最久没人用的。' },
      ] },
    { title: '再要 000036',
      text: 'lemon 还可能在 000036.ldb 里，于是再来一遍 FindTable(36)。键是 24 后面 7 个 00（36 的十六进制是 24），哈希算出来是 0xe0531b9f，最高 4 位还是 e，又落在 14 号分片。这是碰巧：去哪一片只由哈希决定。',
      code: ['db/table_cache.cc', 44, 47],
      state: { ...S36, shard: 1 },
      notes: [
        { at: byte0, title: '新的键', text: '只有第一个字节不同：27 换成了 24。' },
        { at: dig(0), title: '又是 e', text: '哈希完全不一样了，但最高 4 位碰巧相同，所以还是 14 号分片。' },
      ] },
    { title: '3 号桶是空的：没找到',
      text: '这次哈希的最后一位是 f，最低 2 位是 3，落在 3 号桶。桶里是空指针，比较的循环一轮都不用走，Lookup 返回空：缓存里没有 000036。没有调 Ref，两条链都没动。',
      code: ['util/cache.cc', 115, 120],
      state: { ...S36, low: 1, ptr: 3, verdict: 'miss' },
      notes: [
        { at: ptrAt(3), title: 'ptr 指着 3 号桶', text: '桶是灰的：里面是空指针，没挂任何条目。' },
        { at: dig(7), title: '最低 2 位', text: '十六进制 f 是二进制 1111，取后两位得 3。' },
      ] },
    { title: '拼出文件名，打开文件',
      text: '没命中就现开一个。先拼文件名：数据库目录 + 6 位文件号 + .ldb，得到 000036.ldb；再经 Env 打开成一个可以随机读的文件对象 file。每开一个都占着一份系统资源，这正是这个缓存要限量的原因。（要是 .ldb 打不开，会再试一次旧版本用的后缀 .sst。）',
      code: ['db/table_cache.cc', 48, 52],
      state: { ...S36, open: 1 },
      notes: [
        { at: [FNX - 1.55, FT + 0.1, ZM - 0.3], title: 'fname', text: 'TableFileName 拼出来的名字。' },
        { at: [FX + 0.8, FT + 0.12, ZM - 0.42], title: 'file：打开的文件', text: '以后读这个文件的任何一段，都通过它。' },
        { at: [-6.0, FT + 0.12, ZENV], title: '经过 Env', text: 'LevelDB 不直接调操作系统，读写文件都走 Env 这一层。' },
      ] },
    { title: '读文件末尾的 48 个字节',
      text: '把 file 交给 Table::Open。表文件的“目录”放在末尾：最后固定 48 个字节，叫文件尾。所以第一次读磁盘，读的是从“文件长度 − 48”开始的 48 个字节。文件长度不用问磁盘，调用方从版本账本里带过来了。',
      code: ['table/table.cc', 45, 48],
      state: { ...S36, open: 2 },
      notes: [
        { at: [DFX + 1.2, DY + 0.12, ZDK + 0.5], title: '文件尾', text: '每个表文件的最后 48 字节，长度固定，所以不用先知道文件里有什么就能读到它。' },
        { at: [segX(1) - 2.25, FT + 0.14, ZM - 0.5], title: '读进内存的 48 字节', text: '第一次读磁盘。还没解开，只是一串字节。' },
      ] },
    { title: '解出索引块在哪',
      text: '文件尾里装着三样：元索引块的位置、索引块的位置（各是“偏移 + 长度”，两个一共占 40 字节，不足的补零），和 8 字节的魔数。先核对魔数，对不上就说明这不是表文件；再解出两个位置。索引块的位置就是 footer.index_handle()。',
      code: ['table/table.cc', 51, 53],
      state: { ...S36, open: 3 },
      notes: [
        { at: [segX(1) + 0.68, FT + 0.14, ZM - 0.52], title: '索引块的位置', text: '偏移 + 长度，告诉你索引块从文件的哪里开始、有多长。' },
        { at: [segX(2) + 0.68, FT + 0.14, ZM - 0.52], title: '魔数', text: '固定值 0xdb4775248b80fb57，写在每个表文件的最后 8 个字节。' },
        { at: [DIX + 0.85, DY + 0.12, ZDK + 0.5], title: '指到这一段', text: '黑箭头：解出来的位置指着磁盘上的索引块。此刻还没读它。' },
      ] },
    { title: '把索引块读进内存',
      text: '按解出来的位置第二次读磁盘：把索引块整块读进内存，包成一个 Table 对象。索引块里每个数据块占一条：一个分界键（不小于这一块里所有的键）加这一块在文件里的位置。有了它，以后查任何键都能直接算出该读哪一块。数据块此刻一块都没读。',
      code: ['table/table.cc', 61, 71],
      state: { ...S36, open: 4 },
      notes: [
        { at: [TX - 0.8, FT + 0.12, ZM - 0.48], title: 'table：带着索引', text: 'Table 对象里留着整块索引和 file，用到哪个数据块再去读哪个。' },
        { at: [-1.95 - 1.65, DY + 0.12, ZDK + 0.5], title: '数据块没读', text: '打开一个表文件一共只读两次磁盘：文件尾和索引块。默认没配过滤器，元索引块也不读。' },
      ] },
    { title: '文件和表包成一个值',
      text: '缓存里一个条目的值只能是一个指针，所以把 file 和 table 装进一个小结构 TableAndFile，叫 tf，交给 Insert。一起交过去的还有两样：它占 1 个单位的容量；一个删除函数 DeleteEntry，将来这个条目被淘汰时，由它释放 Table、关掉文件。',
      code: ['db/table_cache.cc', 69, 72],
      state: { ...S36, open: 5 },
      notes: [
        { at: [FNX - 1.5, FT + 0.1, ZM - 0.5], title: 'tf', text: '只有两个字段：file 和 table。' },
        { at: [TX + 0.95, FT + 0.1, ZM - 0.6], title: '按个数算容量', text: '每个表文件都算 1，不看文件多大。所以这个缓存的容量就是“最多同时开多少个表文件”。' },
      ] },
    { title: 'Insert：新条目进缓存',
      text: 'Insert 在 14 号分片里新造一个条目 e，记上键、哈希、tf 和删除函数。refs 直接是 2：一份给缓存，一份给马上要返回的 handle。in_cache 置真；调用方立刻要用，所以它直接接在 in_use_ 上；usage_ 加上它占的 1，变成 2。最后把它挂进哈希表的 3 号桶。',
      code: ['util/cache.cc', 282, 290],
      state: { ...S36, b: 'use', br: 2, bt: 'e' },
      notes: [
        { at: refsAt(XB, 'use'), title: '一上来就是 2', text: '新条目不经过 lru_：造出来就有人在用。' },
        { at: [bktX(3) + 0.4, PT + 0.22, ZL], title: '3 号桶有主了', text: '下次再要 000036，在这里就能找到。' },
        { at: usageAt, title: 'usage_ = 2', text: '这一片现在记着两个条目，各占 1。' },
      ] },
    { title: '查用量：没超，不淘汰',
      text: '每次 Insert 的最后都查一次：这一片的 usage_ 超过 capacity_ 了吗？现在是 2 对 62，没超，循环一轮都不走，直接把 handle 返回给调用方。',
      code: ['util/cache.cc', 295, 302],
      state: { ...S36, b: 'use', br: 2, bt: 'handle', verdict: 'under' },
      notes: [
        { at: capAt, title: 'capacity_ = 62', text: '默认最多开 1000 个文件，留 10 个给别处，剩 990 个摊到 16 片。' },
        { at: verdAt, title: '比的是这一片', text: '每一片各管各的用量，淘汰也只在这一片里挑。' },
      ] },
    { title: '用完放回：排在最新一头',
      text: '调用方凭 handle 在 000036 里查到 lemon = "4"，然后 Release。和刚才一样：refs 减到 1，从 in_use_ 挪回 lru_，接在最新的一头。现在 lru_ 上有两个：000039 先放回，排在最旧一头；000036 后放回，排在最新一头。将来这一片满了，先走的是 000039。',
      code: ['util/cache.cc', 246, 252],
      state: { n: 36, key: 1, b: 'lru', br: 1, use: 'u36' },
      notes: [
        { at: [(XA + XB) / 2, chainY + 0.1, ZL], title: '按放回的先后排队', text: '链头 → 000039 → 000036。谁最久没被用，谁离链头的 next 最近。' },
        { at: useAt, title: '读到了', text: 'Get("lemon") 的答案 "4" 来自这个刚打开的文件。' },
        { at: headAt(ZU), title: 'in_use_ 空了', text: '没有调用方拿着任何条目了。两个文件都还开着，等下次用。' },
      ] },
    { title: '假设满了：从最旧的删起',
      text: '这一步是假设：真实容量是每片 62，远没满。假设这一片的容量只有 1，回到第 15 步 Insert 刚把 000036 记进来的那一刻：usage_ 2 > capacity_ 1，超了。循环取 lru_.next，也就是最旧的 000039，记作 old：从哈希表摘掉、从 lru_ 摘掉、in_cache 置假、usage_ 减 1、refs 减到 0，于是调用删除函数，释放索引、关掉文件。000036 在 in_use_ 上，循环根本不看那条链；要是 lru_ 已经空了，就算还超着也不再删。',
      code: ['util/cache.cc', 295, 298],
      state: { ...S36, cap1: 1, a: 'gone', b: 'use', br: 2, bt: 'handle', verdict: 'over' },
      notes: [
        { at: tongueAt(XA, 'lru'), title: 'old：最旧的那个', text: 'lru_.next。它的 refs 一定是 1，没人在用，删掉不会坑到谁。' },
        { at: cardAt(XB, 'use'), title: '在用的不动', text: 'in_use_ 上的条目有人拿着，淘汰循环只扫 lru_。' },
        { at: capAt, title: '这是假设', text: '真实的 capacity_ 是 62。这里改成 1，只为把淘汰演出来。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.0,
    title: '怎么拿到一个打开的表文件',
    intro: 'TableCache 里此刻开着三个表文件：000039、000031、000022。读 lemon 要先后用到 000039（已经开着，直接用）和 000036（没开，要现开一个放进来）。橙色的牌子、套环是代码里的局部变量。',
    steps, set,
  };
}
