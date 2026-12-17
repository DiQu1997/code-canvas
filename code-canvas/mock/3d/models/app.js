// models/app.js —— "你的代码"：嵌入 LevelDB 的那个程序自己的代码。
//
// 比喻：一页代码纸，只有四行伸出纸外、变成金手指插进板边的接口座——
//       你的程序碰数据库，只经过这四个触点。接口座朝 +x，也就是 DBImpl 那一侧。
//
// 部件 → 源码
//   底板（主色）        调用方的程序本身。LevelDB 是个库（doc/index.md:6 "The leveldb library provides ..."）
//   代码纸 + 三行灰条   打开数据库的那几行：#include "leveldb/db.h" / leveldb::DB* db; / DB::Open(...)
//                       doc/index.md:18, 20, 23；DB::Open 的声明在 include/leveldb/db.h:53
//   四行深灰短条        每次调用前面的 "s = db->"（doc/index.md:63-65, 83）
//   接口座（深灰长块）  class DB，include/leveldb/db.h:46
//   四根金手指          DB 的四个读写入口，顺序同头文件：
//                       Put db.h:66 / Delete db.h:73 / Write db.h:78 / Get db.h:87
//   手指尖上的小方块    这次调用带的数据（只在调用时出现；Options 那个参数不是数据，没画）：
//                       Put(key, value) 两块实心（db.h:66-67）；
//                       Get(key, std::string* value) 一块实心 + 一块半透明的空位，等着被填（db.h:87-88）
//
// 状态 { call: null | "Put" | "Get" }，默认 null
//   null  四根手指一样矮、一样金，平静
//   "Put" / "Get"  那一根手指顶起来、变成调用方线程的橙色（这个线程正卡在这次调用里没返回），
//                  指尖摆出这次调用带的参数
export const demo = [{ call: null }, { call: 'Put' }, { call: 'Get' }];

const METHODS = ['Put', 'Delete', 'Write', 'Get']; // include/leveldb/db.h 里的声明顺序
// 调用时带的数据：true = 调用方给的，false = 等数据库填的空位
const ARGS = { Put: [true, true], Get: [true, false] };

const GOLD = '#e0b34a', PAPER = '#fffaf0', GREY = '#ced4da', DARK = '#868e96';

export default function app(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const group = new K.THREE.Group();
  const H = 0.26;                     // 底板厚
  const REST = 0.12, UP = 0.24;       // 手指平时 / 被调用时的高度（从底板面算）
  const x0 = -w / 2, z0 = -d / 2;

  group.add(K.box(w, H, d, color, 0.16));

  // 后排：左边留给小人站，右边印名字
  group.add(K.at(K.silk(label, 1.7, 0.8, { sub, ink: K.inkOn(color) }), x0 + 2.05, H + 0.012, z0 + 0.62));

  // 代码纸
  const sheetZ = z0 + 1.35, sheetD = d - 1.35 - 0.12, sheetW = 1.82, sheetH = 0.05;
  const sheetX = x0 + 0.14;
  group.add(K.at(K.box(sheetW, sheetH, sheetD, PAPER, 0.06), sheetX + sheetW / 2, H, sheetZ + sheetD / 2));
  const line = (len, z, c, dep) => K.at(K.box(len, 0.03, dep, c, 0.03, { edges: false }), sheetX + 0.16 + len / 2, H + sheetH, z);
  const LINES = [1.1, 0.8, 1.5], lineZ = (i) => sheetZ + 0.15 + i * 0.19; // 第三行是 DB::Open
  LINES.forEach((len, i) => group.add(line(len, lineZ(i), GREY, 0.09)));

  // 四根金手指，指尖插进板边的接口座
  const PITCH = 0.56, FD = 0.5, rowZ = (i) => sheetZ + 0.92 + i * PITCH;
  const seatX0 = w / 2 - 0.4, seatX1 = w / 2 - 0.03, SEAT = 0.2;
  const fx0 = sheetX + 0.9, fx1 = seatX0 + 0.04, FW = fx1 - fx0;
  group.add(K.at(K.box(seatX1 - seatX0, SEAT, 3 * PITCH + FD + 0.16, DARK, 0.06), (seatX0 + seatX1) / 2, H, (rowZ(0) + rowZ(3)) / 2));

  const chipX = fx1 - 0.44; // 指尖放数据小方块的位置
  const rows = METHODS.map((name, i) => {
    const z = rowZ(i);
    group.add(line(0.62, z, DARK, 0.11));
    const finger = K.at(K.box(FW, REST, FD, GOLD, 0.06), (fx0 + fx1) / 2, H, z);
    const cap = K.at(new K.THREE.Group(), 0, H + REST, z); // 跟着手指顶面升降的东西
    const dark = K.at(K.silk(name, 0.95, 0.48, { ink: K.INK }), fx0 + 0.5, 0.012, 0);
    const lit = K.at(K.silk(name, 0.95, 0.48, { ink: '#ffffff' }), fx0 + 0.5, 0.012, 0);
    const chips = new K.THREE.Group();
    (ARGS[name] || []).forEach((given, j) => {
      chips.add(K.at(K.box(0.2, 0.09, 0.3, given ? K.INK : PAPER, 0.04, given ? {} : { opacity: 0.45 }), chipX + j * 0.26, 0, 0));
    });
    cap.add(dark, lit, chips);
    group.add(finger, cap);
    return { name, finger, cap, dark, lit, chips, h: REST };
  });

  let gen = 0;
  function set(state, animate) {
    const call = (state && state.call) || null, my = ++gen;
    const plan = rows.map((r) => {
      const on = r.name === call;
      K.paint(r.finger, on ? threads.caller : GOLD);
      r.dark.visible = !on; r.lit.visible = on; r.chips.visible = on;
      return { r, from: r.h, to: on ? UP : REST };
    });
    const apply = (k) => {
      if (my !== gen) return;
      for (const { r, from, to } of plan) {
        r.h = from + (to - from) * k;
        r.finger.scale.y = r.h / REST;
        r.cap.position.y = H + r.h;
      }
    };
    if (animate) K.tween(400, apply); else apply(1);
  }
  set({}, false);

  const tip = (i) => [chipX + 0.13, H + REST, rowZ(i)];
  const legend = [
    { at: [sheetX + 0.16 + LINES[2] / 2, H + sheetH + 0.03, lineZ(2)], title: '打开数据库',
      text: 'Open 交回一个 db 指针，之后每次调用都经过它。', ref: ['include/leveldb/db.h', 49, 54] },
    { at: [(seatX0 + seatX1) / 2, H + SEAT, (rowZ(1) + rowZ(2)) / 2], title: '按键读写就这四个',
      text: '写只有 Put、Delete、Write 三个函数，按键读一条只有 Get。', ref: ['include/leveldb/db.h', 66, 88] },
    { at: tip(0), title: 'Put：键和值',
      text: 'Put 交出一个键和一个值，只拿回一个状态：成功或失败。', ref: ['include/leveldb/db.h', 63, 67] },
    { at: tip(3), title: 'Get 的空位',
      text: 'Get 交出键，再递进去一个字符串；找到了，值就填在里面。', ref: ['include/leveldb/db.h', 80, 88] },
  ];

  return { group, top: H, stand: [x0 + 0.55, z0 + 0.95], set, legend };
}

// ───────────────────────── 进入内部：一次 Put 变成了哪些字节；一次 Get 带进去的是什么 ─────────────────────────
//
// 画面从后到前：① 调用方的代码行 + 这次调用带的参数卡（key / value / snapshot）
// ② 一条托盘：一格一个字节，字节后面一条矮台印着这一段叫什么 ③ 托盘前面的变量牌 ④ 这一步的结果牌 ⑤ 最前沿一条横幅（只在换场和"假设"时出现）。
// 前半场托盘是 batch.rep_（DB::Put 栈上的批次，托盘跟着字符串变长），后半场是 lkey.space_（DBImpl::Get 栈上的查找键）；中间有一步换场。
//
// 颜色（规程第十节）：橙 = 这一步正在读或写的；金 = 已经记下、不再动的；墨色牌 = 这一步算出的结果；半透明 = 还没有 / 假设的。
//
// 部件 → 源码
//   代码行              db->Put("kiwi", "7") / db->Get("lemon", &value)；橙底 = 正在执行的那一行            db/db_impl.cc:1489, 1121
//   key / value 卡      两个 Slice：指针 + 长度，指着调用方自己的内存                              include/leveldb/slice.h:33-39
//   托盘 batch.rep_     WriteBatch 唯一的成员：一个 std::string                                    include/leveldb/write_batch.h:78
//   8 格半透明 + 4 格灰  12 字节的头：序号 fixed64（还没领，所以半透明）+ 条数 fixed32                 db/write_batch.cc:5-8, 27, 35-38
//   深金 1 格           类型 kTypeValue = 1                                                        db/write_batch.cc:100, db/dbformat.h:54
//   浅灰 1 格 + 白 4 格  键长（varint32）+ 键；浅灰 1 格 + 深灰 1 格：值长 + 值                      db/write_batch.cc:101-102, util/coding.cc:72-75
//   橙色小牌 size()     rep_.size()：这个字符串现在多长，追加就接在这里（下标类：贴在末尾旁的小牌）
//   橙色垫块            这一步刚写的字节
//   白卡 Writer w + 箭头  DBImpl::Write 里的 Writer，只记着批次的地址                               db/db_impl.cc:1207-1208
//   金牌 最新序号        versions_ 里的 last_sequence：三条写入提交后从 100 变成 103                 db/db_impl.cc:1257
//   snapshot 卡         这次读用的序号 = versions_->LastSequence() = 103                           db/db_impl.cc:1125-1131
//   托盘 lkey.space_    LookupKey 自带的 200 字节数组（只画 20 格）；半透明薄片 = 还没写的空位         db/dbformat.h:215, db/dbformat.cc:119-126
//   橙色套环 + 牌 dst   构造函数里的局部变量 dst：下一个字节写在哪一格                               db/dbformat.cc:120-133
//   金色套环 + 牌       成员 start_ / kstart_ / end_：三个记下来的位置（end_ 指着最后一个字节的后一格）  db/dbformat.h:205-214
//   金色长条            PackSequenceAndType 算出的那个 64 位整数：高 56 位序号、低 8 位类型            db/dbformat.cc:15-19
//   浅灰 13 + 白 5 格 + 深金 1 + 金 7 格  klength（= 用户键 5 + 8）、用户键、tag 按低位在前写成的 8 个字节   db/dbformat.cc:127-133
//
// 数据：规程里的全局示例数据。A 的 Put("kiwi", "7")；三条写完后最新序号 103；Get("lemon") 最后在 000036.ldb 里找到序号 60、值 "4" 的那条。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const trayC = K.shade(color, 0.1), DGOLD = K.shade(GOLD, 0.62), WHITE = '#ffffff';

  // 尺寸
  const U = 0.68, X0 = -6.45, bx = (i) => X0 + i * U;          // 一个字节的宽；第 i 个字节的左边缘
  const W = 15.8, D = 9.1, FT = 0.12, TH = 0.1, YT = FT + TH;  // 地板；托盘厚；托盘面
  const CH = 0.34, CD = 1.0, LH = 0.2, LD = 1.3, LIFT = 0.22;  // 字节格高 / 深；名字矮台高 / 深；刚写的字节抬起多少
  const TZ1 = 0, ZC = TZ1 - 0.1 - CD / 2, ZLG = ZC - CD / 2 - 0.05 - LD / 2, TZ0 = ZLG - LD / 2 - 0.1, ZM = (TZ0 + TZ1) / 2;   // 托盘前沿、字节格、矮台、托盘后沿
  const AD = 1.4, ZA = TZ0 - 0.45 - AD / 2;                    // 参数卡的深、中线
  const VW = 4.8, VD = 1.5, ZV = TZ1 + 2.0 + VD / 2;           // 结果牌的宽、深、中线
  const ROWZ = [TZ1 + 0.55, TZ1 + 1.4], PD = 0.7;              // 变量牌的两排（近 / 远）和牌深
  const ZBAN = ZV + VD / 2 + 0.55;                             // 最前沿的横幅
  const TX0 = X0 - 0.85;                                       // 托盘左端（名牌块的左边缘）

  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.1, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.06, o.op ? { opacity: o.op } : undefined));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.14, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return g;
  }
  // 箭头：沿自己的 +x 方向，aim 时摆到 a → b
  function arrow(col) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.09, 0.09), hg = new THREE.ConeGeometry(0.17, 0.34, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false }), head = K.solid(hg, col, { edges: false });
    g.add(shaft, head);
    g.userData = { shaft, head };
    return g;
  }
  const VX = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  function aim(g, a, b) {
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.position.set(a[0], a[1], a[2]);
    g.quaternion.setFromUnitVectors(VX, dir.multiplyScalar(1 / len));
    g.userData.shaft.scale.x = len - 0.3;
    g.userData.head.position.x = len - 0.17;
    return g;
  }

  // ── 地板
  group.add(K.box(W, FT, D, color, 0.2));

  // ── ① 后排：调用方的代码行（橙底 = 正在执行的那一行；Get 那一行到换场之后才出现），右边是这次调用带的东西
  const SX = -4.25, SWD = 6.1;
  put(group, K.box(SWD, 0.06, AD + 0.1, PAPER, 0.06), SX, FT, ZA);
  const lines = [['put', 'db->Put("kiwi", "7")'], ['get', 'db->Get("lemon", &value)']].map(([id, t], i) => {
    const z = ZA + (i - 0.5) * 0.7;
    return { id,
      back: put(group, K.box(SWD - 0.16, 0.05, 0.64, CALL, 0.05), SX, FT + 0.06, z),
      dark: put(group, K.silk(t, SWD - 0.4, 0.6), SX, FT + 0.072, z),
      lit: put(group, K.silk(t, SWD - 0.4, 0.6, { ink: WHITE }), SX, FT + 0.122, z) };
  });
  function card(x, faces) {   // faces: { 名字: [两行字, 颜色, 选项] }；橙边 = 这一步正在读或写它
    const g = put(group, new THREE.Group(), x, FT, ZA), f = {};
    const frame = put(g, K.box(2.6 + 0.26, 0.05, AD + 0.26, CALL, 0.08), 0, 0, 0);
    for (const id of Object.keys(faces)) f[id] = put(g, plate(faces[id][0], 2.6, AD, faces[id][1], faces[id][2]), 0, 0, 0);
    return { g, frame, f, x };
  }
  const keyC = card(0.3, { put: [['key', 'kiwi · 4 字节'], PAPER], get: [['key', 'lemon · 5 字节'], PAPER] });
  const valC = card(3.15, { put: [['value', '7 · 1 字节'], DARK], empty: [['value', '还没有内容'], PAPER, { op: 0.5 }], filled: [['value', '4 · 1 字节'], DARK] });
  const snapC = card(6.0, { get: [['snapshot', '= 103'], GOLD] });
  const CARDS = { key: keyC, value: valC, snap: snapC };

  // ── ② 托盘：左端一块高出来的名牌，后面的托板跟着内容变长（rep_ 是个会变长的字符串；space_ 是定长数组，只画 20 格）
  const NB = 0.62, trayG = put(group, new THREE.Group(), 0, FT, ZM);
  put(trayG, K.box(0.75, NB, TZ1 - TZ0, trayC, 0.1), TX0 + 0.375, 0, 0);
  const trayName = ['batch.rep_', 'lkey.space_'].map((t) =>
    put(trayG, K.silk(t, 0.72, TZ1 - TZ0 - 0.16, { rot: true, ink: WHITE }), TX0 + 0.375, NB + 0.012, 0));
  const bedGeo = new THREE.BoxGeometry(1, TH, TZ1 - TZ0);
  bedGeo.translate(0.5, TH / 2, 0);
  const bed = put(trayG, K.solid(bedGeo, trayC), X0 - 0.12, 0, 0);
  // space_ 的空位：半透明薄片
  const ghostG = put(group, new THREE.Group(), bx(10), YT, ZM);
  for (let i = 0; i < 20; i++) put(ghostG, K.box(U - 0.18, 0.07, CD - 0.14, PAPER, 0.04, { opacity: 0.45 }), bx(i + 0.5) - bx(10), 0, ZC - ZM);
  put(ghostG, K.silk('共 200 字节', 6 * U - 0.4, 0.7, { ink: WHITE }), bx(17) - bx(10), 0.012, ZLG - ZM);

  // 一段字节：后面一条矮台印名字（多格的横着印两行，单格的竖着排，字都朝同一个方向），前面一格一个字节。
  // 刚写的那一步整段抬起，下面垫一块橙色
  function segment(a, bytes, name, col, o = {}) {
    const n = bytes.length, w = n * U, cx = bx(a) + w / 2, ink = o.ink || K.inkOn(col), op = o.op ? { opacity: o.op } : undefined;
    const g = put(group, new THREE.Group(), cx, YT, ZM), band = o.band || (LD - 0.1) / 2;   // o.dz / o.band：相邻两个竖排名字前后错开半个字，免得被横着连读
    put(g, K.box(w - 0.1, LH, LD, col, 0.05, op), 0, 0, ZLG - ZM);
    name.forEach((t, i) => put(g, K.silk(t, w - 0.04, band, { ink }), 0, LH + 0.012, ZLG - ZM + (o.dz || 0) + (i - (name.length - 1) / 2) * band));
    const faces = bytes.map((t, i) => {
      const x = (i - (n - 1) / 2) * U;
      put(g, K.box(U - 0.1, CH, CD, col, 0.05, op), x, 0, ZC - ZM);
      return [].concat(t).map((s) => put(g, K.silk(s, U - 0.04, CD - 0.1, { ink }), x, CH + 0.012, ZC - ZM));
    });
    const plinth = put(group, K.box(w - 0.04, LIFT, TZ1 - TZ0 - 0.12, CALL, 0.05), cx, YT, ZM);
    return { g, plinth, faces };
  }
  // WriteBatch::rep_（db/write_batch.cc:5-14）：序号 8 | 条数 4 | 类型 1 | 键长 | 键 | 值长 | 值
  const BEND = [8, 12, 13, 14, 18, 19, 20], BID = { seq: 0, cnt: 1, type: 2, klen: 3, key: 4, vlen: 5, val: 6 };
  const bsegs = [
    segment(0, Array(8).fill('0'), ['序号 · 8 字节', '还没领'], PAPER, { op: 0.4, ink: WHITE }),
    segment(8, [['0', '1'], '0', '0', '0'], ['条数', '4 字节'], GREY),
    segment(12, ['1'], ['类', '型'], DGOLD, { band: 0.5, dz: -0.13 }),
    segment(13, ['4'], ['键', '长'], GREY, { band: 0.5, dz: 0.13 }),
    segment(14, [...'kiwi'], ['键', '4 字节'], PAPER),
    segment(18, ['1'], ['值', '长'], GREY),
    segment(19, ['7'], ['值'], DARK),
  ];
  // 第 7 步：序号那 8 格外面围一圈橙框 = 这一步要看的地方
  const fence = put(group, new THREE.Group(), bx(4), YT, ZM);
  { const fw = 8 * U + 0.02, fd = TZ1 - TZ0 - 0.06, t = 0.07, h = CH + 0.08;
    for (const sgn of [-1, 1]) {
      put(fence, K.box(fw, h, t, CALL, 0.02), 0, 0, sgn * (fd - t) / 2);
      put(fence, K.box(t, h, fd, CALL, 0.02), sgn * (fw - t) / 2, 0, 0);
    } }
  // LookupKey（db/dbformat.h:205-209）：klength | userkey | tag。tag 按低位在前写：第 1 个字节是类型，后 7 个是序号
  const LBEG = [0, 1, 6, 7], LEND = [1, 6, 7, 14], LID = { klen: 0, ukey: 1, type: 2, seq: 3 };
  const lsegs = [
    segment(0, ['13'], ['键', '长'], GREY),
    segment(1, [...'lemon'], ['用户键', '5 字节'], PAPER),
    segment(6, ['1'], ['类', '型'], DGOLD),
    segment(7, ['103', '0', '0', '0', '0', '0', '0'], ['序号', '7 字节'], GOLD),
  ];

  // ── ③ 变量。指针类（dst、start_、kstart_、end_）：套环套在它指着的那一格上，一根细梁伸到托盘前面，梁边一块牌印着名字。
  // side -1 / +1：牌在梁的左 / 右；row 0 / 1：牌在近排 / 远排（两个变量挨着时错开）。原点 = 所指那一格的中心
  function flag(texts, col, side, row, pw, collar) {
    const g = put(group, new THREE.Group(), 0, FT, 0), off = side * 0.06, z0 = ZC + CD / 2, z1 = ROWZ[row] + PD / 2;
    const ring = collar && put(g, K.box(collar[0], 0.08, collar[1], col, 0.04), 0, TH, ZC);
    put(g, K.box(0.07, TH + 0.12, z1 - z0, col, 0.02), off, 0, (z0 + z1) / 2);
    put(g, K.box(pw, 0.08, PD, col, 0.05), off + side * (pw / 2 + 0.035), 0, ROWZ[row]);
    const silks = [].concat(texts).map((t) => put(g, K.silk(t, pw - 0.1, PD - 0.04, { ink: K.inkOn(col) }), off + side * (pw / 2 + 0.035), 0.092, ROWZ[row]));
    return { g: noShadow(g), silks, ring, at: (c) => [bx(c + 0.5) + off + side * (pw / 2 + 0.035), FT + 0.09, ROWZ[row]] };
  }
  // 下标类（size()）：没有套环，梁立在"最后一个字节之后"的那条缝上。原点 = 那条缝
  const SIZES = [12, 13, 14, 18, 20];
  const sizeP = flag(SIZES.map((v) => 'size() = ' + v), CALL, -1, 0, 2.0, null);
  const dstP = flag('dst', CALL, 1, 0, 1.0, [U, CD + 0.06]);
  const flags = [['start_', 0, 0, 1.5], ['kstart_', 1, 1, 1.7], ['end_', 14, 0, 1.2]].map(([t, c, row, pw]) => {
    const p = flag(t, GOLD, -1, row, pw, [U - 0.08, CD + 0.26]);
    p.g.position.x = bx(c + 0.5);
    p.cell = c;
    return p;
  });
  const sizeAt = (n) => [bx(n) - 0.06 - 1.035, FT + 0.09, ROWZ[0]];

  // ── ④ 结果牌（墨色）：这一步算出来的那句话，摆在相关字节的正前方，下一步就换掉
  const XM = W / 2 - VW / 2 - 0.2, clampX = (x) => Math.max(-XM, Math.min(XM, x));
  const VERD = {
    hdr: [['kHeader = 12', '序号 8 字节 + 条数 4 字节'], bx(6)],
    cnt: [['条数 0 + 1 = 1', '4 个字节，低位在前'], bx(8.5)],
    type: [['kTypeValue = 1', '删除的话这里是 0'], bx(12.5)],
    klen: [['key.size() = 4', '小于 128 → 1 个字节装下'], bx(13.5)],
    key: [['照抄键的 4 个字节', '13 + 1 + 4 = 18'], bx(16)],
    val: [['值长 1，再抄值 7', '18 + 1 + 1 = 20'], bx(19)],
    hand: [['交出去的是批次的地址', '头里的序号此刻还是 0'], 3.2],
    need: [['needed = 5 + 13 = 18', '13 = 长度最多 5 + 标记 8'], bx(5)],
    k13: [['usize + 8 = 5 + 8 = 13', '键长把后 8 个字节也算上'], bx(4)],
    cpy: [['memcpy 5 个字节', 'dst 往后挪 5 格'], bx(3.5)],
    pack: [['103 << 8 = 26368', '26368 | 1 = 26369'], bx(10), 0.85],   // 第三个数：往前让开金色长条
    tag: [['26369 写成 8 个字节', '低位在前：1、103、0 …'], bx(10), 0.85],
    order: [['lemon·103 对 lemon·60', '键相同 → 序号大的在前'], XM],
    hypo: [['lemon·104 对 lemon·103', '序号更大 → 排在查找键前面'], XM],
    found: [['内存表里没有 → 去磁盘找', '000036.ldb 里找到 → 值 4'], XM],
  };
  const verdG = put(group, new THREE.Group(), 0, FT, ZV), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, plate(VERD[k][0], VW, VD, INK), 0, 0, VERD[k][2] || 0);

  // 橙色箭头：这一步的字节是从哪张参数卡抄来的（只在前半场用）
  const copyA = put(group, arrow(CALL), 0, 0, 0);
  // 第 7 步：DBImpl::Write 里的 Writer，只记着批次的地址；箭头指到批次的开头（名牌块）
  const WRX = -4.9, WRZ = TZ1 + 1.7, wrG = put(group, new THREE.Group(), WRX, FT, WRZ);
  put(wrG, K.box(4.4 + 0.26, 0.05, VD + 0.26, CALL, 0.08), 0, 0, 0);
  put(wrG, plate(['Writer w', 'batch = 这个批次的地址'], 4.4, VD, PAPER), 0, 0, 0);
  wrG.add(aim(arrow(INK), [-1.7, 0.3, -VD / 2 + 0.05], [TX0 + 0.375 - WRX, 0.3, TZ1 + 0.1 - WRZ]));
  // 换场：三条已经提交的写入（各是哪个线程写的），和数据库记下的"最新序号"
  const LZ = ZM, LSX = 4.6, lastG = put(group, new THREE.Group(), 0, FT, LZ);
  [['线程 A', 'kiwi', 101, -5.6], ['线程 B', 'fig', 102, -2.8], ['线程 C', 'lime', 103, 0.0]].forEach(([who, k, s, x]) =>
    put(lastG, plate([who, k, '序号 ' + s], 2.5, 1.9, PAPER), x, 0, 0));
  lastG.add(aim(arrow(INK), [1.35, 0.25, 0], [LSX - 1.75, 0.25, 0]));
  const seqG = put(group, new THREE.Group(), LSX, FT, LZ);
  const seqFace = [['最新序号', '100 → 103'], ['最新序号', '103']].map((t) => put(seqG, plate(t, 3.3, 1.5, GOLD), 0, 0, 0));
  const snapA = put(group, aim(arrow(CALL), [LSX + 0.9, FT + 0.3, LZ - 0.8], [snapC.x - 0.1, FT + 0.3, ZA + AD / 2 + 0.08]), LSX + 0.9, FT + 0.3, LZ - 0.8);
  // 第 13、14 步：PackSequenceAndType 算出的那个 64 位整数，按平常的写法摆：高位（序号）在左，最低一个字节（类型）在右
  const PKX = bx(6), PKZ = ROWZ[1] + 0.35, packG = put(group, new THREE.Group(), PKX + 3.7, FT, PKZ);
  put(packG, plate('序号 103 · 高 56 位', 4.4, 0.9, GOLD, { h: 0.16 }), -3.7 + 2.2, 0, 0);
  put(packG, plate('类型 1 · 低 8 位', 2.9, 0.9, DGOLD, { h: 0.16 }), -3.7 + 4.45 + 1.45, 0, 0);
  // 第 15–17 步：查找键和它要找的那条记录，按数据库里的顺序摆。半透明那张是"假设"的记录
  const orderG = put(group, new THREE.Group(), 0, FT, ZV), OW = 2.7, OXG = -6.1, OX0 = -3.1, OX1 = 0.7;
  put(orderG, K.box(OW + 0.26, 0.05, VD + 0.26, CALL, 0.08), OX0, 0, 0);
  put(orderG, plate(['lemon · 103', '查找键'], OW, VD, PAPER), OX0, 0, 0);
  put(orderG, plate(['lemon · 60', '值 4'], OW, VD, PAPER), OX1, 0, 0);
  orderG.add(aim(arrow(INK), [OX0 + OW / 2 + 0.16, 0.2, 0], [OX1 - OW / 2 - 0.03, 0.2, 0]));
  const hypoC = put(group, plate(['lemon · 104', '假设的一条'], OW, VD, PAPER, { op: 0.5 }), OXG, FT, ZV);
  // ⑤ 横幅：换场、"假设"
  const banG = put(group, new THREE.Group(), 0, FT, ZBAN), bans = {
    swap: put(banG, plate('换场：Put 已经返回，批次销毁了 —— 下面看 Get', W - 1.2, 0.8, DARK), 0, 0, 0),
    hypo: put(banG, plate('假设：示例数据里没有 lemon · 104 这一条', W - 1.2, 0.8, DARK), 0, 0, 0),
  };

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   call 'put' | 'swap' | 'get'   前半场 / 换场 / 后半场：决定哪一行代码亮着、摆哪几张参数卡（默认 put）
  //   n 0..20              batch.rep_ 已有几个字节        cnt 0|1   头里的条数      size   size() 小牌立在第几个字节之前
  //   hot ['seq', …]       刚写的那几段（抬起 + 橙垫）     sq 1     序号那 8 格围橙框   wr 1  Writer 卡
  //   lk 1                 lkey.space_ 托盘和空位出现      m 0..14  查找键已写几个字节   lhot ['klen', …]
  //   dst 第几格           f 0..3  已记下 start_ / kstart_ / end_ 中的前几个
  //   use 'key'|'value'|'snap'  哪张参数卡镶橙边           verd     结果牌的字
  //   src [卡, 第几个字节]  从参数卡指到刚写的那一段的箭头（可以带小数 = 那一段的正中）
  //   last 1  三条已提交的写入   seq 1|2  "最新序号"金牌（1 = 100 → 103，2 = 103 并指向 snapshot）
  //   pack 1  那个 64 位整数的金色长条   order 1  排序示意   hypo 1  假设的那一条   val 'filled'  value 卡填上了   ban 'swap'|'hypo'  横幅
  const MOVERS = ['sz', 'ds', 'vd'];
  function pose(s) {
    const n = {}, call = s.call || 'put', isPut = call === 'put', get = call === 'get', hot = s.hot || [], lhot = s.lhot || [];
    const mv = (k, x) => { n[k + 's'] = x == null ? 0 : 1; n[k + 'x'] = x == null ? 0 : x; };
    bsegs.forEach((_, i) => { n['b' + i] = isPut && (s.n || 0) >= BEND[i] ? 1 : 0; });
    lsegs.forEach((_, i) => { n['l' + i] = get && (s.m || 0) >= LEND[i] ? 1 : 0; });
    for (const k of Object.keys(BID)) n['bh' + BID[k]] = hot.includes(k) ? 1 : 0;
    for (const k of Object.keys(LID)) n['lh' + LID[k]] = lhot.includes(k) ? 1 : 0;
    // 套环跟着所指那一格的高度走：那一格还没写就落在托盘面上
    const ringY = (c) => { const i = LBEG.findIndex((b, j) => c >= b && c < LEND[j]); return i >= 0 && n['l' + i] ? 0.1 + LIFT * n['lh' + i] : 0; };
    n.sq = s.sq ? 1 : 0;
    n.tr = (isPut && s.n) || (get && s.lk) ? 1 : 0;
    n.tl = get ? 20 : (s.n || 0);
    n.gh = get && s.lk ? 1 : 0;
    mv('sz', s.size == null ? null : bx(s.size));
    mv('ds', s.dst == null ? null : bx(s.dst + 0.5));
    n.dsy = s.dst == null ? 0 : ringY(s.dst);
    mv('vd', s.verd ? clampX(VERD[s.verd][1]) : null);
    flags.forEach((p, i) => { n['f' + i] = (s.f || 0) > i ? 1 : 0; n['fy' + i] = ringY(p.cell); });
    n.uk = s.use === 'key' ? 1 : 0; n.uv = s.use === 'value' ? 1 : 0; n.us = s.use === 'snap' ? 1 : 0;
    n.ca = call === 'swap' ? 0 : 1; n.sn = get ? 1 : 0;
    n.wr = s.wr ? 1 : 0; n.la = s.last ? 1 : 0; n.sqp = s.seq ? 1 : 0; n.sna = s.seq === 2 ? 1 : 0;
    n.cp = s.src ? 1 : 0; n.pk = s.pack ? 1 : 0; n.or = s.order ? 1 : 0; n.hy = s.hypo ? 1 : 0; n.bn = s.ban ? 1 : 0;
    return { n, d: { call, cnt: s.cnt ? 1 : 0, size: s.size, verd: s.verd, src: s.src, seq: s.seq, ban: s.ban, vface: isPut ? 'put' : s.val === 'filled' ? 'filled' : 'empty' } };
  }
  function applySeg(sg, show, lift) {
    vis(sg.g, show);
    sg.g.position.y = YT + LIFT * lift;
    sg.plinth.visible = show > 0.5 && lift > 0.02;
    sg.plinth.scale.y = Math.max(lift, 0.001);
  }
  function apply({ n, d }) {
    const get = d.call === 'get';
    lines.forEach((l) => {
      const on = l.id === d.call, shown = l.id === 'put' || get;
      l.back.visible = l.lit.visible = on; l.dark.visible = shown && !on;
    });
    keyC.f.put.visible = !get; keyC.f.get.visible = get;
    for (const id of Object.keys(valC.f)) valC.f[id].visible = id === d.vface;
    vis(keyC.g, n.ca); vis(valC.g, n.ca); vis(snapC.g, n.sn);
    vis(keyC.frame, n.uk); vis(valC.frame, n.uv); vis(snapC.frame, n.us);
    trayG.visible = n.tr > 0.02;
    bed.scale.x = Math.max(n.tl * U + 0.27, 0.001);
    trayName[0].visible = !get; trayName[1].visible = get;
    vis(ghostG, n.gh);
    bsegs.forEach((sg, i) => applySeg(sg, n['b' + i], n['bh' + i]));
    vis(fence, n.sq);
    lsegs.forEach((sg, i) => applySeg(sg, n['l' + i], n['lh' + i]));
    bsegs[1].faces[0][0].visible = !d.cnt; bsegs[1].faces[0][1].visible = !!d.cnt;
    sizeP.g.position.x = n.szx; vis(sizeP.g, n.szs);
    sizeP.silks.forEach((m, i) => { m.visible = SIZES[i] === d.size; });
    dstP.g.position.x = n.dsx; vis(dstP.g, n.dss); dstP.ring.position.y = TH + n.dsy + 0.06;
    flags.forEach((p, i) => { vis(p.g, n['f' + i]); p.ring.position.y = TH + n['fy' + i]; });
    verdG.position.x = n.vdx; vis(verdG, n.vds);
    for (const k of Object.keys(verds)) verds[k].visible = d.verd === k;
    vis(wrG, n.wr); vis(lastG, n.la); vis(seqG, n.sqp); vis(packG, n.pk); vis(orderG, n.or); vis(hypoC, n.hy); vis(banG, n.bn);
    seqFace[0].visible = d.seq !== 2; seqFace[1].visible = d.seq === 2;
    snapA.visible = n.sna > 0.5;
    for (const k of Object.keys(bans)) bans[k].visible = d.ban === k;
    if (d.src) aim(copyA, [CARDS[d.src[0]].x + 0.95, FT + 0.26, ZA + AD / 2 + 0.1], [bx(d.src[1]), YT + LIFT + LH + 0.16, TZ0 + 0.3]);
    copyA.visible = !!d.src && n.cp > 0.5;
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    for (const k of MOVERS) {   // 刚出现的东西直接出现在目的地，消失的东西原地消失
      if (from[k + 's'] < 0.02) from[k + 'x'] = to.n[k + 'x'];
      else if (to.n[k + 's'] < 0.02) to.n[k + 'x'] = from[k + 'x'];
    }
    if (from.tr < 0.02) from.tl = to.n.tl;
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤。标注的锚点正好落在所说的东西上（编号圆点由页面画在右上方）
  const cellAt = (i, hot) => [bx(i + 0.5), YT + CH + (hot ? LIFT : 0), ZC];              // 第 i 个字节格的顶面
  const nameAt = (a, n, hot) => [bx(a + n / 2), YT + LH + (hot ? LIFT : 0), ZLG];        // 这一段的名字矮台
  const cardAt = (c) => [c.x, FT + 0.1, ZA];
  const verdAt = (k) => [clampX(VERD[k][1]), FT + 0.1, ZV + (VERD[k][2] || 0)];
  const ZB = ZA - AD / 2 - 0.15, ZF = ZV + VD / 2 + 0.1;                                 // 镜头：最靠后 / 最靠前框到哪
  const front = (x0, x1) => [x0, TZ0 - 0.1, x1, ZF, 1.3], full = (x0, x1) => [x0, ZB, x1, ZF, 1.3];
  const PUT = { call: 'put', cnt: 1 }, GET = { call: 'get', lk: 1 };
  const steps = [
    { title: 'Put 进来：先造空批次',
      text: '调用方的代码调 db->Put("kiwi", "7")，进到 DB::Put（db/db_impl.cc:1489）。它不直接写数据，第一行先在自己的栈上声明一个 WriteBatch（批次）。批次里只有一个字符串 rep_；构造函数调 Clear，把它清空再拉长到 kHeader = 12 个字节：前 8 个留给序号，后 4 个是条数，此刻全是 0。序号是每条写入领到的先后编号，同一个键有新旧几条时靠它分新旧；现在还没领。',
      code: ['db/write_batch.cc', 27, 38],
      state: { call: 'put', n: 12, size: 12, verd: 'hdr' },
      notes: [
        { at: nameAt(0, 8), title: '序号：8 个字节', text: '画成半透明：字节已经在了（都是 0），但序号还没领。' },
        { at: nameAt(8, 4), title: '条数：4 个字节', text: '这一批里有几条操作。空批次是 0。' },
        { at: sizeAt(12), title: 'size()：rep_ 现在多长', text: '橙色小牌立在 rep_ 的末尾，往后每追加一段，它就往右挪。key、value 两张卡是调用方传进来的键和值，此刻一个字节都还没抄。' },
      ] },
    { title: '条数加 1',
      text: 'batch.Put(key, value) 的第一行：读出头里的条数 0，加 1，再写回去。条数是 4 个字节的整数，低位字节放在前面，所以变的是这 4 个字节里的第一个。rep_ 没有变长，size() 还是 12。',
      code: ['db/write_batch.cc', 98, 99],
      view: front(-3.6, 2.6),
      state: { ...PUT, n: 12, size: 12, hot: ['cnt'], verd: 'cnt' },
      notes: [
        { at: cellAt(8, 1), title: '0 变成 1', text: 'SetCount 把整数 1 写进第 8–11 个字节（db/write_batch.cc:86-88）。' },
        { at: sizeAt(12), title: 'size() 没动', text: '只改了头里已有的字节，没有追加。' },
      ] },
    { title: '追加 1 字节：类型',
      text: '接着在 rep_ 末尾追加一个字节，值是 kTypeValue = 1，意思是“这是一条写入”。Delete 走的是同一条路，只是这个字节写 0（kTypeDeletion），后面只跟键、没有值。所以在 LevelDB 里，删除也是往批次里加一条记录。',
      code: ['db/write_batch.cc', 100, 100],
      view: front(-1.6, 4.8),
      state: { ...PUT, n: 13, size: 13, hot: ['type'], verd: 'type' },
      notes: [
        { at: cellAt(12, 1), title: '类型：1', text: '1 = 写入，0 = 删除（db/dbformat.h:54）。读批次的人先看这个字节，才知道后面跟几段。' },
        { at: sizeAt(13), title: 'size() = 13', text: 'rep_ 从 12 字节长到 13 字节。' },
      ] },
    { title: '追加键长：4',
      text: 'PutLengthPrefixedSlice 写一段“带长度的字节串”，分两步。第一步写长度：key.size() = 4，用变长整数（varint）编码，小于 128 的数占 1 个字节。读的人靠这个长度知道键到哪里结束。',
      code: ['util/coding.cc', 72, 73],
      view: full(-1.4, 5.6),
      state: { ...PUT, n: 14, size: 14, hot: ['klen'], use: 'key', src: ['key', 13.5], verd: 'klen' },
      notes: [
        { at: cellAt(13, 1), title: '键长：4', text: 'varint 每个字节装 7 位，最高位表示“后面还有”。4 用 1 个字节就够。' },
        { at: cardAt(keyC), title: '长度从这里来', text: 'key 是一个 Slice：一个指针加一个长度，指着调用方自己的内存。长度它自己记着，不用数。' },
      ] },
    { title: '追加键的 4 个字节',
      text: '第二步把键的内容原样接在后面：k、i、w、i 四个字节。键在这里第一次被复制，从调用方的内存抄进 rep_。',
      code: ['util/coding.cc', 74, 74],
      view: full(-1.4, 7.4),
      state: { ...PUT, n: 18, size: 18, hot: ['key'], use: 'key', src: ['key', 16], verd: 'key' },
      notes: [
        { at: nameAt(14, 4, 1), title: '键：kiwi', text: '原样 4 个字节，不加引号，也不加结尾的 0。' },
        { at: sizeAt(18), title: 'size() = 18', text: '13 + 键长 1 + 键 4。' },
      ] },
    { title: '值也一样：值长 + 值',
      text: '对 value 照样再做一遍：先写长度 1，再写内容 7（一个字符，占 1 个字节）。batch.Put 到此结束。一次 Put("kiwi", "7") 变成了 20 个字节：头 12 + 类型 1 + 键长 1 + 键 4 + 值长 1 + 值 1。',
      code: ['db/write_batch.cc', 102, 102],
      view: full(1.4, 7.7),
      state: { ...PUT, n: 20, size: 20, hot: ['vlen', 'val'], use: 'value', src: ['value', 19], verd: 'val' },
      notes: [
        { at: cellAt(18, 1), title: '值长：1', text: '和键长一样是 varint。' },
        { at: cellAt(19, 1), title: '值：7', text: '字符 7 的那一个字节。' },
        { at: cardAt(valC), title: '从 value 抄来', text: '值也是在这里第一次被复制，从调用方的内存抄进 rep_。' },
      ] },
    { title: '把批次的地址交给 Write',
      text: 'DB::Put 的最后一行：Write(opt, &batch)。交出去的是这个批次的地址，不是拷贝；Write 里用一张叫 Writer 的小卡把地址记下。注意头 8 个字节此刻还是 0：序号还没领。接下来的排队、领序号、写日志，在“写队列”那个零件里演。',
      code: ['db/db_impl.cc', 1489, 1493],
      view: front(-7.8, 7.7),
      state: { ...PUT, n: 20, size: 20, sq: 1, wr: 1, verd: 'hand' },
      notes: [
        { at: nameAt(0, 8), title: '序号还是 0', text: '橙框圈着的 8 个字节。这个场景里它不会变。' },
        { at: [WRX, FT + 0.1, WRZ], title: 'Writer 记着地址', text: 'w.batch = updates（db/db_impl.cc:1208）。箭头指着批次的开头：批次本身还在调用方的栈上，没有挪动。' },
        { at: sizeAt(20), title: '一共 20 个字节', text: 'Delete 和你自己拼的 WriteBatch，最后也是走这个 Write。' },
      ] },
    { title: '换场：三条写入都提交了',
      text: '这一步换场。db->Put 返回了，DB::Put 栈上的那个批次随之销毁，所以画面清空。同一段时间里还有两个线程在写：线程 B 写 fig，线程 C 写 lime。三条被合成一批一起提交，各领到一个序号：101、102、103（怎么排队、怎么合并，在“写队列”零件里演）。提交完，数据库记下的“最新序号”从 100 变成 103。',
      code: ['db/db_impl.cc', 1257, 1257],
      state: { call: 'swap', last: 1, seq: 1, ban: 'swap' },
      notes: [
        { at: [-5.6, FT + 0.1, LZ], title: '刚才那一条', text: '线程 A 就是前 7 步的调用方：kiwi 领到的序号是 101。' },
        { at: [0, FT + 0.1, LZ], title: '另外两个线程写的', text: 'fig 和 lime 是线程 B、C 各自的 Put，这个场景没演它们打包的过程，和 kiwi 是一样的。' },
        { at: [LSX, FT + 0.1, LZ], title: '最新序号：103', text: '提交之前是 100，这一批 3 条，所以是 103。' },
      ] },
    { title: 'Get：先记下最新序号',
      text: '现在调用方的下一行：db->Get("lemon", &value)。Get 先定下“这次读看到哪一刻的数据”：调用方可以指定一个快照（按过去某个序号时的样子读），这里没指定，就取此刻的最新序号，snapshot = 103。value 是调用方递进来的一个空字符串，找到了才往里填。',
      code: ['db/db_impl.cc', 1125, 1131],
      view: [-7.6, ZB, 7.7, LZ + 0.8, 1.3],
      state: { call: 'get', seq: 2, use: 'snap' },
      notes: [
        { at: cardAt(snapC), title: 'snapshot = 103', text: '读的过程中别人再写进来的记录，序号都比 103 大，这次读不认。' },
        { at: [LSX, FT + 0.1, LZ], title: '从这里读来', text: 'versions_->LastSequence()：上一步记下的那个 103。' },
        { at: cardAt(valC), title: '等着被填的空位', text: '半透明 = 还没有内容。最后一步会填上。' },
      ] },
    { title: '查找键就放在栈上',
      text: 'Get 接着造一个 LookupKey（db/db_impl.cc:1147），把调用方给的键和序号拼成数据库内部用的键。先估要多少字节：键 5 个，再留 13 个的余量（长度最多占 5 个，后面的标记占 8 个），一共 18。LookupKey 自带一个 200 字节的数组 space_，够用，就直接写在里面，不另外要内存。dst 是“下一个字节写在哪一格”，start_ 记下开头；此刻都指着第 0 格。',
      code: ['db/dbformat.cc', 117, 126],
      view: front(-7.8, 7.7),
      state: { ...GET, m: 0, dst: 0, f: 1, verd: 'need' },
      notes: [
        { at: dstP.at(0), title: 'dst：写到哪了', text: '橙色 = 局部变量，这几步里会一路往右走。套环套着的就是它指的那一格。' },
        { at: flags[0].at(0), title: 'start_：开头', text: '金色 = 成员变量，记下就不动了。' },
        { at: [bx(17), YT + 0.02, ZLG], title: '200 字节的空位', text: '只画了前 20 格。键超过 187 个字节时才另外 new 一块（db/dbformat.cc:124）。这里的 13 是余量，和下一步写进去的那个 13 不是一回事。' },
      ] },
    { title: '写进键长：13',
      text: '第一个字节写长度，同样是 varint。写的是 13 而不是 5：这个长度算的是“用户键 5 个字节 + 后面 8 个字节的标记”（这个 13 是 5 + 8 算出来的，上一步那个 13 是预留的余量，只是碰巧相等）。写完 dst 往后挪 1 格，kstart_ 记下这个位置：键的内容从这里开始。',
      code: ['db/dbformat.cc', 127, 128],
      view: front(-7.8, -0.8),
      state: { ...GET, m: 1, dst: 1, f: 2, lhot: ['klen'], verd: 'k13' },
      notes: [
        { at: cellAt(0, 1), title: '13 = 5 + 8', text: 'lemon 的 5 个字节，加上后面“序号和类型”的 8 个字节。' },
        { at: flags[1].at(1), title: 'kstart_：键的开头', text: '后面查找时，有的地方要连前面的长度一起用，有的地方不要长度，所以把“键从哪开始”单独记下。' },
        { at: dstP.at(1), title: 'dst 挪了 1 格', text: '和 kstart_ 指着同一格：下一个字节写在这。' },
      ] },
    { title: '拷进用户键 lemon',
      text: 'memcpy 把 lemon 这 5 个字节原样抄进来，dst 往后挪 5 格。和批次里一样是“先长度、后键”，只是这里的长度多算了后面 8 个字节；再往后也不同：批次里键的后面跟着值，查找键的后面跟着序号。',
      code: ['db/dbformat.cc', 129, 130],
      view: front(-7.8, -0.3),
      state: { ...GET, m: 6, dst: 6, f: 2, lhot: ['ukey'], verd: 'cpy' },
      notes: [
        { at: nameAt(1, 5, 1), title: '用户键', text: '就是调用方传进来的 lemon，一个字节不改。' },
        { at: dstP.at(6), title: 'dst 指着第 6 格', text: '标记从这一格写起。' },
      ] },
    { title: '序号和类型合成一个数',
      text: 'PackSequenceAndType 把两个数合成一个 64 位整数：序号左移 8 位，空出最低的一个字节放类型。103 左移 8 位是 26368，再或上类型 1，得 26369。金色长条就是这个整数按平常写法的样子：序号在高位（左），类型在最低一个字节（右）。类型这里固定用 1，原因等讲完排序规则再说（第 15 步）。这一步还没往 space_ 里写。',
      code: ['db/dbformat.cc', 15, 19],
      view: [-3.0, TZ0 - 0.1, 5.6, ZF + 0.85, 1.3],
      state: { ...GET, m: 6, dst: 6, f: 2, pack: 1, verd: 'pack' },
      notes: [
        { at: [PKX + 2.2, FT + 0.16, PKZ], title: '高 56 位：序号', text: '第 9 步记下的 snapshot = 103。序号因此最大到 2 的 56 次方减 1。' },
        { at: [PKX + 5.9, FT + 0.16, PKZ], title: '低 8 位：类型', text: '1 = 写入，0 = 删除，和批次里那个类型字节是同一套编号。' },
      ] },
    { title: '写下 8 字节标记',
      text: 'EncodeFixed64 把 26369 按“低位字节在前”写成 8 个字节。所以长条最右边的类型反而第一个写进去：第一个字节是 1（类型），第二个是 103（序号最低的那个字节），其余 6 个是 0。dst 往后挪 8 格，end_ 记下结尾。查找键完成，一共 14 个字节：键长 1 + 用户键 5 + 标记 8。',
      code: ['db/dbformat.cc', 131, 133],
      view: [-3.0, TZ0 - 0.1, 5.6, ZF + 0.85, 1.3],
      state: { ...GET, m: 14, dst: 14, f: 3, lhot: ['type', 'seq'], pack: 1, verd: 'tag' },
      notes: [
        { at: cellAt(6, 1), title: '类型在最前', text: '深金色这一格。低位在前，所以它排在序号前面。' },
        { at: nameAt(7, 7, 1), title: '序号占 7 个字节', text: '103 一个字节就装下了，后面 6 个是 0。' },
        { at: flags[2].at(14), title: 'end_：结尾', text: '指着最后一个字节的后一格（还空着）。dst 的活干完了，也停在这。' },
      ] },
    { title: '为什么查找键带序号',
      text: '同一个键可以有好几条记录：每次 Put、Delete 都是新加一条，旧的不改，靠序号分新旧。数据库里的记录先按键从小到大排；键相同的按序号从大到小排，新的在前。查找就是“站到查找键该在的位置，往后取第一条”：lemon·103 排在 lemon·60 前面，往后第一条就是 lemon·60，也就是序号不超过 103 的里面最新的那条。',
      code: ['db/dbformat.cc', 48, 61],
      view: [-4.9, ZC - CD / 2 - 0.1, 7.7, ZF, 1.3],
      state: { ...GET, m: 14, f: 3, order: 1, verd: 'order' },
      notes: [
        { at: [OX0, FT + 0.1, ZV], title: '查找键', text: '刚拼好的那 14 个字节：键 lemon，序号 103。' },
        { at: [OX1, FT + 0.1, ZV], title: '往后第一条', text: '示例数据里 lemon 只有这一条：序号 60，值 4。' },
        { at: verdAt('order'), title: '类型为什么取 1', text: '键和序号都相同时再比类型，大的在前。查找键取类型里最大的 1，就不会排到同序号的记录后面去（db/dbformat.h:55-61）。' },
      ] },
    { title: '假设：以后又写了 lemon',
      text: '这一步是假设，示例数据里没有。假如这次读定下 snapshot = 103 之后，又有人写了一条 lemon，它领到的序号是 104。104 比 103 大，按刚才的规则它排在查找键前面；查找是往后取第一条，碰不到它。所以这次读看到的还是 lemon·60：带着“开始那一刻的最新序号”去找，读到的就是那一刻的数据。',
      code: ['db/dbformat.cc', 53, 61],
      view: [-7.7, ZC - CD / 2 - 0.1, 7.7, ZBAN + 0.5, 1.3],
      state: { ...GET, m: 14, f: 3, order: 1, hypo: 1, ban: 'hypo', verd: 'hypo' },
      notes: [
        { at: [OXG, FT + 0.1, ZV], title: '假设的一条', text: '半透明 = 实际没有。它比查找键新，排在查找键前面。' },
        { at: [OX1, FT + 0.1, ZV], title: '读到的还是它', text: '从查找键往后数，第一条仍然是 lemon·60。' },
      ] },
    { title: '交出查找键，取回 4',
      text: '回到真实的数据（没有 104 那一条）。查找键交出去，依次问三处：先问内存表，也就是最新写入先放在内存里的那张有序表，里面没有 lemon；冻结的内存表（写满后等着写成文件的那一张）此刻不存在；最后到磁盘上的表文件里找，表文件是内存表写满后刷到磁盘上、不再修改的有序文件，在 000036.ldb 里找到 lemon·60。它的值 4 被填进调用方递进来的那个字符串，Get 返回。这三处各自怎么找，在内存表、文件清单和表文件那几个零件里演。',
      code: ['db/db_impl.cc', 1147, 1155],
      view: full(-7.7, 7.7),
      state: { ...GET, m: 14, f: 3, order: 1, use: 'value', val: 'filled', verd: 'found' },
      notes: [
        { at: cardAt(valC), title: 'value 填上了', text: '第 9 步还是空的那个字符串，现在是 4。' },
        { at: flags[1].at(1), title: '两种用法', text: '内存表拿从 start_ 起的整串（带长度）去比；表文件那边用从 kstart_ 起的那一段（不带长度）。' },
        { at: verdAt('found'), title: '在哪找到的', text: '内存表里没有，是在磁盘上的表文件 000036.ldb 里找到的。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.4,
    title: 'Put 和 Get 各带进去什么',
    intro: '这是一次写入和一次读取刚进数据库的那一小段：调用方的代码调 Put("kiwi", "7") 和 Get("lemon")，看它们在交给数据库内部之前，各被打包成哪几个字节。之后的排队、写日志、查找，在写队列、内存表、表文件等零件里演。橙色 = 这一步正在读或写的；金色 = 已经记下、不再动的；墨色牌子 = 这一步算出的结果；半透明 = 还没有的或假设的。',
    steps, set,
  };
}
