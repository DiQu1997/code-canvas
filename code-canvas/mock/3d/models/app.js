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
// 画面从后到前：① 调用方的代码行（站在行首的橙色小人 = 调用方线程，正在执行这一行）+ 这次调用带的参数卡（key / value / snapshot）
// ② 一条托盘：一格一个字节，字节后面一条矮台印着这一段叫什么 ③ 托盘前面的变量名牌 ④ 这一步的结果牌 / 后半场的取法条和"问三处"
// ⑤ 最前沿一条横幅（只在换场和"假设"时出现）。
// 前半场托盘是 batch.rep_（DB::Put 栈上的批次，托盘跟着字符串变长），后半场是 lkey.space_（DBImpl::Get 栈上的查找键）；中间有一步换场。
//
// 颜色（规程第十一节）：橙 = 这一步正在读或写的（刚写的字节垫橙块、这一步挪动的变量套环 / 立杆、这一步走的箭头）；
// 浅橙 = 之前执行过的那行代码；金 = 算定不再变的值（snapshot、序号和类型合成的那个数、记下的 start_ / kstart_ / end_、取回的值）；
// 墨色牌 = 这一步算出 / 比出的结果，下一步就收；深灰牌白字 = 变量名牌；半透明 + 虚线边 = 还没有 / 不存在 / 假设的。
// "类型"字段一律画成带墨色描边的金格，和序号的金格分开。
//
// 部件 → 源码
//   代码行 + 橙色小人    db->Put("kiwi", "7") / db->Get("lemon", &value)，小人站在正在执行的那一行   db/db_impl.cc:1489, 1121
//   key / value 卡      两个 Slice：指针 + 长度，指着调用方自己的内存                              include/leveldb/slice.h:33-39
//   托盘 batch.rep_     WriteBatch 唯一的成员：一个 std::string                                    include/leveldb/write_batch.h:78
//   8 格半透明虚线 + 4 格灰  12 字节的头：序号 fixed64（还没领）+ 条数 fixed32                       db/write_batch.cc:26-27, 29, 35-38
//   描边金 1 格         类型 kTypeValue = 1                                                        db/write_batch.cc:100, db/dbformat.h:54
//   浅灰 1 格 + 白 4 格  键长（varint32）+ 键；浅灰 1 格 + 深灰 1 格：值长 + 值                      db/write_batch.cc:101-102, util/coding.cc:72-75
//   深灰牌 size()       rep_.size()：这个字符串现在多长，追加就接在这里（下标类：立在末尾那条缝上）
//   橙色垫块            这一步刚写的字节
//   白卡 Writer w + 箭头  DBImpl::Write 里的 Writer，只记着批次的地址                               db/db_impl.cc:1207-1208
//   三个小人 A / B / C   三条写入各自的调用方线程；"最新序号"牌是 versions_ 的 last_sequence：100 → 103   db/db_impl.cc:1257
//   snapshot 卡         这次读用的序号 = versions_->LastSequence() = 103                           db/db_impl.cc:1125-1131
//   托盘 lkey.space_    LookupKey 自带的 200 字节数组（只画 20 格）；半透明虚线薄片 = 还没写的空位       db/dbformat.h:215, db/dbformat.cc:117-126
//   名牌 dst + 套环      构造函数里的局部变量 dst：下一个字节写在哪一格                               db/dbformat.cc:119-133
//   名牌 + 套环          成员 start_ / kstart_ / end_：三个记下来的位置（end_ 指着最后一个字节的后一格）  db/dbformat.h:212-214
//   金色长条            PackSequenceAndType 算出的那个 64 位整数：高 56 位序号、低 8 位类型            db/dbformat.cc:15-19
//   浅灰 13 + 白 5 格 + 描边金 1 + 金 7 格  klength（= 用户键 5 + 8）、用户键、tag 按低位在前写成的 8 个字节   db/dbformat.cc:127-133
//   三条取法            memtable_key() / internal_key() / user_key()                               db/dbformat.h:196, 199, 202
//   内存表里 kiwi 那条   一条记录在内存表里是连着的一串：键长 | 键 | 标记 | 值长 | 值                  db/memtable.cc:78-97
//   三处                内存表 → 冻结的内存表 → 表文件，前一处找到就不往下问                        db/db_impl.cc:1147-1153
//
// 数据：规程里的全局示例数据。A 的 Put("kiwi", "7")；三条写完后最新序号 103；Get("lemon") 最后在 000036.ldb 里找到序号 60、值 "4" 的那条。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const trayC = K.shade(color, 0.1), WHITE = '#ffffff', NAME = '#495057', HIST = '#ffc9a8';

  // 尺寸
  const U = 0.68, X0 = -6.45, bx = (i) => X0 + i * U;          // 一个字节的宽；第 i 个字节的左边缘
  const W = 15.8, D = 9.1, FT = 0.12, TH = 0.1, YT = FT + TH;  // 地板；托盘厚；托盘面
  const CH = 0.34, CD = 1.0, LH = 0.2, LD = 1.3, LIFT = 0.22;  // 字节格高 / 深；名字矮台高 / 深；刚写的字节抬起多少
  const TZ1 = 0, ZC = TZ1 - 0.1 - CD / 2, ZLG = ZC - CD / 2 - 0.05 - LD / 2, TZ0 = ZLG - LD / 2 - 0.1, ZM = (TZ0 + TZ1) / 2;   // 托盘前沿、字节格、矮台、托盘后沿
  const AD = 1.4, ZA = TZ0 - 0.45 - AD / 2;                    // 参数卡的深、中线
  const VW = 4.8, VD = 1.5, ZV = TZ1 + 2.0 + VD / 2;           // 结果牌的宽、深、中线
  const ROWZ = [TZ1 + 0.55, TZ1 + 1.4], PD = 0.7;              // 变量牌的两排（近 / 远）和牌深
  const ZBAN = ZV + VD / 2 + 0.65;                             // 最前沿的横幅
  const TX0 = X0 - 0.85;                                       // 托盘左端（名牌块的左边缘）

  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  // 虚线边：沿 w × d 的矩形一圈短块（原点在中心，底面 y=0）
  function dashFrame(w, d, col, o = {}) {
    const g = new THREE.Group(), t = o.t ?? 0.05, h = o.h ?? 0.03, step = o.step ?? 0.3;
    const side = (len, horiz, off) => {
      const n = Math.max(2, Math.round(len / step)), seg = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + seg * (i + 0.5), l = seg * 0.6;
        put(g, K.box(horiz ? l : t, h, horiz ? t : l, col, 0.01, { edges: false }), horiz ? c : off, 0, horiz ? off : c);
      }
    };
    for (const s of [-1, 1]) { side(w, true, s * (d - t) / 2); side(d, false, s * (w - t) / 2); }
    return noShadow(g);
  }
  // 墨色描边：贴在顶面四边的一圈细条（"类型"格专用）
  function rimTop(w, d, t = 0.07) {
    const g = new THREE.Group();
    for (const s of [-1, 1]) {
      put(g, K.box(w, 0.03, t, INK, 0.01, { edges: false }), 0, 0, s * (d - t) / 2);
      put(g, K.box(t, 0.03, d, INK, 0.01, { edges: false }), s * (w - t) / 2, 0, 0);
    }
    return noShadow(g);
  }
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份。o: { h, r, ink, op 半透明, dash 虚线边, rim 墨色描边 }
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.1, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.06, o.op ? { opacity: o.op } : undefined));
    if (o.dash) put(g, dashFrame(w - 0.1, d - 0.1, o.dash === true ? INK : o.dash), 0, h, 0);
    if (o.rim) put(g, rimTop(w, d), 0, h, 0);
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.2, (d - 0.1) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.1) / n)));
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
  // 线程小人（和外层板子上的一样：橙 = 调用方线程），头顶一块名牌。原点在脚底
  function pawn(name) {
    const g = new THREE.Group();
    g.add(K.cyl(0.25, 0.56, CALL, { rTop: 0.13, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.19, 20, 14), CALL, { edges: false }), 0, 0.75, 0));
    put(g, plate(name, 1.7, 0.62, CALL, { h: 0.04, ink: WHITE }), 0, 1.02, -0.25);
    return g;
  }

  // ── 地板
  group.add(K.box(W, FT, D, color, 0.2));

  // ── ① 后排：调用方的代码行，橙色小人站在正在执行的那一行的行首；执行过的那一行垫浅橙（Get 那一行到换场之后才出现）
  const SX = -4.25, SWD = 6.1, LINEZ = [ZA - 0.35, ZA + 0.35], PAWNX = SX - SWD / 2 + 0.5;   // 小人站在纸上、行首；字往右让开
  put(group, K.box(SWD, 0.06, AD + 0.1, PAPER, 0.06), SX, FT, ZA);
  const lines = [['put', 'db->Put("kiwi", "7")'], ['get', 'db->Get("lemon", &value)']].map(([id, t], i) => ({ id,
    hist: put(group, K.box(SWD - 1.1, 0.05, 0.64, HIST, 0.05), SX + 0.47, FT + 0.06, LINEZ[i]),
    text: put(group, K.silk(t, SWD - 1.3, 0.6), SX + 0.5, FT + 0.122, LINEZ[i]) }));
  const me = put(group, pawn('调用方'), PAWNX, FT + 0.06, LINEZ[0]);
  function card(x, faces) {   // faces: { 名字: [两行字, 颜色, 选项] }；橙边 = 这一步正在读或写它
    const g = put(group, new THREE.Group(), x, FT, ZA), f = {};
    const frame = put(g, K.box(2.6 + 0.26, 0.05, AD + 0.26, CALL, 0.08), 0, 0, 0);
    for (const id of Object.keys(faces)) f[id] = put(g, plate(faces[id][0], 2.6, AD, faces[id][1], faces[id][2]), 0, 0, 0);
    return { g, frame, f, x };
  }
  const keyC = card(0.3, { put: [['key', 'kiwi · 4 字节'], PAPER], get: [['key', 'lemon · 5 字节'], PAPER] });
  const valC = card(3.15, { put: [['value', '7 · 1 字节'], DARK], empty: [['value', '还没有内容'], PAPER, { op: 0.5, dash: true }], filled: [['value', '4 · 1 字节'], GOLD] });
  const snapC = card(6.0, { get: [['snapshot', '= 103'], GOLD] });
  const CARDS = { key: keyC, value: valC, snap: snapC };

  // ── ② 托盘：左端一块高出来的名牌（深灰白字 = 变量名），后面的托板跟着内容变长（rep_ 是个会变长的字符串；space_ 是定长数组，只画 20 格）
  const NB = 0.62, trayG = put(group, new THREE.Group(), 0, FT, ZM);
  put(trayG, K.box(0.75, NB, TZ1 - TZ0, NAME, 0.1), TX0 + 0.375, 0, 0);
  const trayName = ['batch.rep_', 'lkey.space_'].map((t) =>
    put(trayG, K.silk(t, 0.72, TZ1 - TZ0 - 0.16, { rot: true, ink: WHITE }), TX0 + 0.375, NB + 0.012, 0));
  const bedGeo = new THREE.BoxGeometry(1, TH, TZ1 - TZ0);
  bedGeo.translate(0.5, TH / 2, 0);
  const bed = put(trayG, K.solid(bedGeo, trayC), X0 - 0.12, 0, 0);
  // space_ 的空位：半透明、虚线边的薄片
  const ghostG = put(group, new THREE.Group(), bx(10), YT, ZM);
  for (let i = 0; i < 20; i++) {
    put(ghostG, K.box(U - 0.18, 0.07, CD - 0.14, PAPER, 0.04, { opacity: 0.35 }), bx(i + 0.5) - bx(10), 0, ZC - ZM);
    put(ghostG, dashFrame(U - 0.18, CD - 0.14, PAPER, { t: 0.04, step: 0.22 }), bx(i + 0.5) - bx(10), 0.07, ZC - ZM);
  }
  put(ghostG, K.silk('共 200 字节', 6 * U - 0.4, 0.7, { ink: WHITE }), bx(17) - bx(10), 0.012, ZLG - ZM);

  // 一段字节：后面一条矮台印名字（多格的横着印两行，单格的竖着排，字都朝同一个方向），前面一格一个字节。
  // 刚写的那一步整段抬起，下面垫一块橙色。o: { ink, op 半透明, dash 虚线边颜色, rim 墨色描边（类型格）, band / dz 名字排法 }
  function segment(a, bytes, name, col, o = {}) {
    const n = bytes.length, w = n * U, cx = bx(a) + w / 2, ink = o.ink || K.inkOn(col), op = o.op ? { opacity: o.op } : undefined;
    const g = put(group, new THREE.Group(), cx, YT, ZM), band = o.band || (LD - 0.1) / 2;   // o.dz / o.band：相邻两个竖排名字前后错开半个字，免得被横着连读
    put(g, K.box(w - 0.1, LH, LD, col, 0.05, op), 0, 0, ZLG - ZM);
    if (o.rim) put(g, rimTop(w - 0.1, LD), 0, LH, ZLG - ZM);
    name.forEach((t, i) => put(g, K.silk(t, w - 0.04, band, { ink }), 0, LH + 0.012, ZLG - ZM + (o.dz || 0) + (i - (name.length - 1) / 2) * band));
    const faces = bytes.map((t, i) => {
      const x = (i - (n - 1) / 2) * U;
      put(g, K.box(U - 0.1, CH, CD, col, 0.05, op), x, 0, ZC - ZM);
      if (o.rim) put(g, rimTop(U - 0.1, CD), x, CH, ZC - ZM);
      return [].concat(t).map((s) => put(g, K.silk(s, U - 0.04, CD - 0.1, { ink }), x, CH + 0.012, ZC - ZM));
    });
    if (o.dash) {
      put(g, dashFrame(w - 0.08, CD + 0.02, o.dash), 0, CH, ZC - ZM);
      put(g, dashFrame(w - 0.08, LD + 0.02, o.dash), 0, LH, ZLG - ZM);
    }
    const plinth = put(group, K.box(w - 0.04, LIFT, TZ1 - TZ0 - 0.12, CALL, 0.05), cx, YT, ZM);
    return { g, plinth, faces };
  }
  // WriteBatch::rep_（db/write_batch.cc:5-14）：序号 8 | 条数 4 | 类型 1 | 键长 | 键 | 值长 | 值
  const BEND = [8, 12, 13, 14, 18, 19, 20], BID = { seq: 0, cnt: 1, type: 2, klen: 3, key: 4, vlen: 5, val: 6 };
  const bsegs = [
    segment(0, Array(8).fill('0'), ['序号 · 8 字节', '还没领'], PAPER, { op: 0.4, ink: WHITE, dash: PAPER }),
    segment(8, [['0', '1'], '0', '0', '0'], ['条数', '4 字节'], GREY),
    segment(12, ['1'], ['类', '型'], GOLD, { band: 0.5, dz: -0.13, rim: true }),
    segment(13, ['4'], ['键', '长'], GREY, { band: 0.5, dz: 0.13 }),
    segment(14, [...'kiwi'], ['键', '4 字节'], PAPER),
    segment(18, ['1'], ['值', '长'], GREY),
    segment(19, ['7'], ['值'], DARK),
  ];
  // LookupKey（db/dbformat.h:205-209）：klength | userkey | tag。tag 按低位在前写：第 1 个字节是类型，后 7 个是序号
  const LBEG = [0, 1, 6, 7], LEND = [1, 6, 7, 14], LID = { klen: 0, ukey: 1, type: 2, seq: 3 };
  const lsegs = [
    segment(0, ['13'], ['键', '长'], GREY),
    segment(1, [...'lemon'], ['用户键', '5 字节'], PAPER),
    segment(6, ['1'], ['类', '型'], GOLD, { rim: true }),
    segment(7, ['103', '0', '0', '0', '0', '0', '0'], ['序号', '7 字节'], GOLD),
  ];

  // ── ③ 变量。名牌一律深灰白字。指针类（dst、start_、kstart_、end_）：套环套在它指着的那一格上，一根细梁伸到托盘前面，梁边一块名牌。
  // 套环：这一步挪到这 / 刚记下 = 橙；记下之后不再动的成员 = 金；没在动的局部变量 = 浅灰。
  // side -1 / +1：牌在梁的左 / 右；row 0 / 1：牌在近排 / 远排（两个变量挨着时错开）。原点 = 所指那一格的中心
  function flag(texts, side, row, pw, collar) {
    const g = put(group, new THREE.Group(), 0, FT, 0), off = side * 0.06, z0 = ZC + CD / 2, z1 = ROWZ[row] + PD / 2, px = off + side * (pw / 2 + 0.035);
    const ring = collar && put(g, K.box(collar[0], 0.08, collar[1], GREY, 0.04), 0, TH, ZC);
    const beam = put(g, K.box(0.07, TH + 0.12, z1 - z0, NAME, 0.02), off, 0, (z0 + z1) / 2);
    put(g, K.box(pw, 0.08, PD, NAME, 0.05), px, 0, ROWZ[row]);
    const silks = [].concat(texts).map((t) => put(g, K.silk(t, pw - 0.1, PD - 0.04, { ink: WHITE }), px, 0.092, ROWZ[row]));
    return { g: noShadow(g), silks, ring, beam, at: (c) => [bx(c + 0.5) + px, FT + 0.09, ROWZ[row]] };
  }
  // 下标类（size()）：没有套环，梁立在"最后一个字节之后"的那条缝上；这一步挪了，梁是橙色。原点 = 那条缝
  const SIZES = [12, 13, 14, 18, 20];
  const sizeP = flag(SIZES.map((v) => 'size() = ' + v), -1, 0, 2.0, null);
  const dstP = flag('dst', 1, 0, 1.0, [U, CD + 0.06]);
  const flags = [['start_', 0, 0, 1.5], ['kstart_', 1, 1, 1.7], ['end_', 14, 0, 1.2]].map(([t, c, row, pw]) => {
    const p = flag(t, -1, row, pw, [U - 0.08, CD + 0.26]);
    p.g.position.x = bx(c + 0.5);
    p.cell = c; p.name = t;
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
  };
  const verdG = put(group, new THREE.Group(), 0, FT, ZV), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, plate(VERD[k][0], VW, VD, INK), 0, 0, VERD[k][2] || 0);

  // 橙色箭头：这一步的字节是从哪张参数卡抄来的（只在前半场用）
  const copyA = put(group, arrow(CALL), 0, 0, 0);
  // 第 7 步：DBImpl::Write 里的 Writer，只记着批次的地址；箭头（这一步写下的 w.batch）指到批次的开头（名牌块）
  const WRX = -4.9, WRZ = TZ1 + 1.7, wrG = put(group, new THREE.Group(), WRX, FT, WRZ);
  put(wrG, K.box(4.4 + 0.26, 0.05, VD + 0.26, CALL, 0.08), 0, 0, 0);
  put(wrG, plate(['Writer w', 'batch = 这个批次的地址'], 4.4, VD, PAPER), 0, 0, 0);
  wrG.add(aim(arrow(CALL), [-1.7, 0.3, -VD / 2 + 0.05], [TX0 + 0.375 - WRX, 0.3, TZ1 + 0.1 - WRZ]));
  // 换场：三条已经提交的写入，各自身后站着写它的那个调用方线程；箭头指到数据库记下的"最新序号"
  const LZ = ZM, LSX = 4.6, RECX = [-5.6, -2.8, 0.0], lastG = put(group, new THREE.Group(), 0, FT, LZ);
  [['线程 A', 'kiwi', 101], ['线程 B', 'fig', 102], ['线程 C', 'lime', 103]].forEach(([who, k, s], i) => {
    put(lastG, plate([k, '序号 ' + s], 2.5, 1.5, PAPER), RECX[i], 0, 0.15);
    put(lastG, pawn(who), RECX[i], 0, -0.98);
  });
  lastG.add(aim(arrow(CALL), [1.35, 0.25, 0.15], [LSX - 1.85, 0.25, 0.15]));
  const seqG = put(group, new THREE.Group(), LSX, FT, LZ + 0.15);
  put(seqG, K.box(3.3 + 0.26, 0.05, 1.5 + 0.26, CALL, 0.08), 0, 0, 0);
  const seqFace = [['最新序号', '100 → 103'], ['最新序号', '103']].map((t) => put(seqG, plate(t, 3.3, 1.5, PAPER), 0, 0, 0));
  const snapA = put(group, aim(arrow(CALL), [LSX + 0.9, FT + 0.3, LZ - 0.8], [snapC.x - 0.1, FT + 0.3, ZA + AD / 2 + 0.08]), LSX + 0.9, FT + 0.3, LZ - 0.8);
  // 第 13、14 步：PackSequenceAndType 算出的那个 64 位整数，按平常的写法摆：高位（序号）在左，最低一个字节（类型，描边）在右
  const PKX = bx(6), PKZ = ROWZ[1] + 0.35, packG = put(group, new THREE.Group(), PKX + 3.7, FT, PKZ);
  put(packG, plate('序号 103 · 高 56 位', 4.4, 0.9, GOLD, { h: 0.16 }), -3.7 + 2.2, 0, 0);
  put(packG, plate('类型 1 · 低 8 位', 2.9, 0.9, GOLD, { h: 0.16, rim: true }), -3.7 + 4.45 + 1.45, 0, 0);
  // 第 15、16 步：查找键和它要找的那条记录，按数据库里的顺序摆；箭头 = 往后取第一条。半透明虚线那张是"假设"的记录
  const orderG = put(group, new THREE.Group(), 0, FT, ZV), OW = 2.7, OXG = -6.1, OX0 = -3.1, OX1 = 0.7;
  put(orderG, plate(['lemon · 103', '查找键'], OW, VD, PAPER), OX0, 0, 0);
  put(orderG, plate(['lemon · 60', '值 4'], OW, VD, PAPER), OX1, 0, 0);
  orderG.add(aim(arrow(CALL), [OX0 + OW / 2 + 0.06, 0.2, 0], [OX1 - OW / 2 - 0.03, 0.2, 0]));
  const hypoC = put(group, plate(['lemon · 104', '假设的一条'], OW, VD, PAPER, { op: 0.5, dash: true }), OXG, FT, ZV);
  // 第 17、18 步：同一串字节的三种取法。每条横跨它取的那几格，右边印着给谁用
  const SLZ = [2.2, 3.1, 4.0], SLD = 0.75;
  const slices = [['memtable_key() · 14 字节 → 给内存表', 0, 14], ['internal_key() · 13 字节 → 给表文件', 1, 14], ['user_key() · 5 字节', 1, 6, '→ 核对是不是 lemon']]
    .map(([t, a, b, use], i) => {
      const w = bx(b) - bx(a) - 0.04, g = put(group, new THREE.Group(), (bx(a) + bx(b)) / 2, FT, SLZ[i]);
      put(g, plate(t, w, SLD, PAPER), 0, 0, 0);
      if (use) put(g, K.silk(use, 4.0, 0.62), w / 2 + 0.25 + 2.0, 0.012, 0);
      return g;
    });
  // 第 18 步：内存表里 kiwi 那一条（连着的一串：键长 12 | kiwi | 标记 | 值长 1 | 7），和上面托盘里的查找键左端对齐着看
  const KSZ = 2.55, KCH = 0.26, kiwiG = put(group, new THREE.Group(), 0, FT, KSZ);
  [['12', GREY], ...[...'kiwi'].map((c) => [c, PAPER]), ['1', GOLD, 1], ['101', GOLD], ...Array(6).fill(['0', GOLD]), ['1', GREY], ['7', DARK]]
    .forEach(([t, col, rim], i) => {
      put(kiwiG, K.box(U - 0.1, KCH, SLD, col, 0.05), bx(i + 0.5), 0, 0);
      if (rim) put(kiwiG, rimTop(U - 0.1, SLD), bx(i + 0.5), KCH, 0);
      put(kiwiG, K.silk(t, U - 0.06, SLD - 0.06, { ink: K.inkOn(col) }), bx(i + 0.5), KCH + 0.012, 0);
    });
  const kiwiHot = put(kiwiG, K.box(U + 0.02, 0.05, SLD + 0.24, CALL, 0.05), bx(0.5), 0, 0);   // 比较时先读的那一格
  put(kiwiG, K.silk('内存表里 kiwi 那一条：键长 12 · 键 kiwi · 8 字节标记 · 值长 1 · 值 7', 15 * U, 0.58), bx(7.5), 0.012, 0.8);
  // 第 19、20 步：查找键依次问的三处（前一处找到就不往下问），每处下面一块墨色结果牌
  const PLZ = 2.35, PLD = 0.95, PRZ = 3.58, PRD = 1.2, PLW = 4.2, PLX = [-5.45, -0.6, 4.25];
  const placeG = put(group, new THREE.Group(), 0, FT, 0);
  [['内存表 mem_', {}], ['冻结的内存表 imm_', { op: 0.5, dash: true }], ['表文件 000036.ldb', {}]]
    .forEach(([t, o], i) => put(placeG, plate(t, PLW, PLD, PAPER, o), PLX[i], 0, PLZ));
  const askA = [0, 1].map((i) => aim(put(placeG, arrow(CALL), 0, 0, 0), [PLX[i] + PLW / 2 + 0.04, 0.25, PLZ], [PLX[i + 1] - PLW / 2 - 0.02, 0.25, PLZ]));
  const res = [['停在 lime：', 'lime 对 lemon → 不同'], ['imm_ 为空 → 跳过'], ['找到 lemon · 60', '不再往下问'], ['lemon 对 lemon → 相同', '类型 1 → 抄出值 4']]
    .map((t, i) => put(placeG, plate(t, PLW - 0.2, PRD, INK), PLX[Math.min(i, 2)], 0, PRZ));
  // ⑤ 横幅：换场（中性灰）、"假设"（纸白 + 虚线边）
  const banG = put(group, new THREE.Group(), 0, FT, ZBAN), bans = {
    swap: put(banG, plate('换场：Put 已经返回，批次销毁了 —— 下面看 Get', W - 1.2, 0.76, DARK), 0, 0, 0),
    hypo: put(banG, plate('假设：示例数据里没有 lemon · 104 这一条', W - 1.2, 0.76, PAPER, { dash: true }), 0, 0, 0),
  };

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   call 'put' | 'swap' | 'get'   前半场 / 换场 / 后半场：决定小人站在哪一行、摆哪几张参数卡（默认 put）
  //   n 0..20              batch.rep_ 已有几个字节        cnt 0|1   头里的条数      size   size() 小牌立在第几个字节之前
  //   hot ['seq', …]       刚写的那几段（抬起 + 橙垫）     wr 1  Writer 卡
  //   lk 1                 lkey.space_ 托盘和空位出现      m 0..14  查找键已写几个字节   lhot ['klen', …]
  //   dst 第几格           f 0..3  已记下 start_ / kstart_ / end_ 中的前几个
  //   mv ['size', 'dst', 'start_', …]  这一步挪动 / 刚记下的变量（套环或立杆变橙）
  //   use 'key'|'value'|'snap'  哪张参数卡镶橙边           verd     结果牌的字
  //   src [卡, 第几个字节]  从参数卡指到刚写的那一段的箭头（可以带小数 = 那一段的正中）
  //   last 1  三条已提交的写入   seq 1|2  "最新序号"牌（1 = 100 → 103，2 = 103 并指向 snapshot）
  //   pack 1  那个 64 位整数的金色长条   order 1  排序示意   hypo 1  假设的那一条   val 'filled'  value 卡填上了   ban 'swap'|'hypo'  横幅
  //   sl 1|2  1 = 三种取法的三条；2 = 换成内存表里 kiwi 那一条，和查找键对照
  //   pl 1|2  问三处（1 = 依次问、三块结果牌；2 = 只留第三处的核对结果）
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
    n.tr = (isPut && s.n) || (get && s.lk) ? 1 : 0;
    n.tl = get ? 20 : (s.n || 0);
    n.gh = get && s.lk ? 1 : 0;
    mv('sz', s.size == null ? null : bx(s.size));
    mv('ds', s.dst == null ? null : bx(s.dst + 0.5));
    n.dsy = s.dst == null ? 0 : ringY(s.dst);
    mv('vd', s.verd ? clampX(VERD[s.verd][1]) : null);
    flags.forEach((p, i) => { n['f' + i] = (s.f || 0) > i ? 1 : 0; n['fy' + i] = ringY(p.cell); });
    n.ca = call === 'swap' ? 0 : 1; n.sn = get ? 1 : 0;
    n.wr = s.wr ? 1 : 0; n.la = s.last ? 1 : 0; n.sqp = s.seq ? 1 : 0;
    n.cp = s.src ? 1 : 0; n.pk = s.pack ? 1 : 0; n.or = s.order ? 1 : 0; n.hy = s.hypo ? 1 : 0; n.bn = s.ban ? 1 : 0;
    slices.forEach((_, i) => { n['sl' + i] = s.sl === 1 ? 1 : 0; });
    n.kw = s.sl === 2 ? 1 : 0; n.pl = s.pl ? 1 : 0;
    return { n, d: { call, cnt: s.cnt ? 1 : 0, size: s.size, verd: s.verd, src: s.src, seq: s.seq, ban: s.ban, use: s.use, mv: s.mv || [],
      sl: s.sl, pl: s.pl, vface: isPut ? 'put' : s.val === 'filled' ? 'filled' : 'empty' } };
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
      l.text.visible = l.id === 'put' || get;
      l.hist.visible = l.id === 'put' && d.call !== 'put';
    });
    me.visible = d.call !== 'swap';
    me.position.z = LINEZ[get ? 1 : 0];
    keyC.f.put.visible = !get; keyC.f.get.visible = get;
    for (const id of Object.keys(valC.f)) valC.f[id].visible = id === d.vface;
    vis(keyC.g, n.ca); vis(valC.g, n.ca); vis(snapC.g, n.sn);
    keyC.frame.visible = d.use === 'key'; valC.frame.visible = d.use === 'value'; snapC.frame.visible = d.use === 'snap';
    trayG.visible = n.tr > 0.02;
    bed.scale.x = Math.max(n.tl * U + 0.27, 0.001);
    trayName[0].visible = !get; trayName[1].visible = get;
    vis(ghostG, n.gh);
    bsegs.forEach((sg, i) => applySeg(sg, n['b' + i], n['bh' + i]));
    lsegs.forEach((sg, i) => applySeg(sg, n['l' + i], n['lh' + i]));
    bsegs[1].faces[0][0].visible = !d.cnt; bsegs[1].faces[0][1].visible = !!d.cnt;
    // 变量：这一步挪动的 → 橙；记下不再动的成员 → 金；没在动的局部变量 → 中性
    const moved = (k) => d.mv.includes(k);
    sizeP.g.position.x = n.szx; vis(sizeP.g, n.szs);
    sizeP.silks.forEach((m, i) => { m.visible = SIZES[i] === d.size; });
    K.paint(sizeP.beam, moved('size') ? CALL : NAME);
    dstP.g.position.x = n.dsx; vis(dstP.g, n.dss); dstP.ring.position.y = TH + n.dsy + 0.06;
    K.paint(dstP.ring, moved('dst') ? CALL : GREY);
    flags.forEach((p, i) => { vis(p.g, n['f' + i]); p.ring.position.y = TH + n['fy' + i]; K.paint(p.ring, moved(p.name) ? CALL : GOLD); });
    verdG.position.x = n.vdx; vis(verdG, n.vds);
    for (const k of Object.keys(verds)) verds[k].visible = d.verd === k;
    vis(wrG, n.wr); vis(lastG, n.la); vis(seqG, n.sqp); vis(packG, n.pk); vis(orderG, n.or); vis(hypoC, n.hy); vis(banG, n.bn);
    seqFace[0].visible = d.seq !== 2; seqFace[1].visible = d.seq === 2;
    snapA.visible = d.seq === 2 && n.sqp > 0.5;
    for (const k of Object.keys(bans)) bans[k].visible = d.ban === k;
    if (d.src) aim(copyA, [CARDS[d.src[0]].x + 0.95, FT + 0.26, ZA + AD / 2 + 0.1], [bx(d.src[1]), YT + LIFT + LH + 0.16, TZ0 + 0.3]);
    copyA.visible = !!d.src && n.cp > 0.5;
    slices.forEach((g, i) => vis(g, n['sl' + i]));
    vis(kiwiG, n.kw); kiwiHot.visible = d.sl === 2;
    vis(placeG, n.pl);
    askA.forEach((a) => { a.visible = d.pl === 1; });
    res.forEach((r, i) => { r.visible = d.pl === 1 ? i < 3 : i === 3; });
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, my = ++gen;
    if (!animate) { cur = to; return apply(to); }
    for (const k of MOVERS) {   // 刚出现的东西直接出现在目的地，消失的东西原地消失
      if (from[k + 's'] < 0.02) from[k + 'x'] = to.n[k + 'x'];
      else if (to.n[k + 's'] < 0.02) to.n[k + 'x'] = from[k + 'x'];
    }
    if (from.tr < 0.02) from.tl = to.n.tl;
    K.tween(480, (t) => {
      if (my !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤。标注的锚点落在所说的东西的中心（编号圆点由页面放到旁边的空地上）
  const cellAt = (i, hot) => [bx(i + 0.5), YT + CH + (hot ? LIFT : 0), ZC];              // 第 i 个字节格的顶面
  const nameAt = (a, n, hot) => [bx(a + n / 2), YT + LH + (hot ? LIFT : 0), ZLG];        // 这一段的名字矮台
  const cardAt = (c) => [c.x, FT + 0.1, ZA];
  const verdAt = (k) => [clampX(VERD[k][1]), FT + 0.1, ZV + (VERD[k][2] || 0)];
  const slAt = (i) => [slices[i].position.x, FT + 0.1, SLZ[i]];
  const ZB = ZA - AD / 2 - 0.15, ZF = ZV + VD / 2 + 0.1;                                 // 镜头：最靠后 / 最靠前框到哪
  const front = (x0, x1) => [x0, TZ0 - 0.1, x1, ZF, 1.3], full = (x0, x1) => [x0, ZB, x1, ZF, 1.3];
  const PUT = { call: 'put', cnt: 1 }, GET = { call: 'get', lk: 1 }, KEY = { ...GET, m: 14, f: 3 };
  const steps = [
    { title: 'Put 进来：先造空批次',
      text: '调用方的代码调 db->Put("kiwi", "7")，进到 DB::Put（db/db_impl.cc:1489）。它不直接写数据，第一行先在自己的栈上声明一个 WriteBatch（批次）。批次里只有一个字符串 rep_；构造函数调 Clear，把它清空再拉长到 kHeader = 12 个字节：前 8 个留给序号，后 4 个是条数，此刻全是 0。序号是每条写入领到的先后编号，同一个键有新旧几条时靠它分新旧；现在还没领。',
      code: ['db/write_batch.cc', 27, 38],
      view: [-7.8, ZB, 7.7, ZF, 1.3],
      state: { call: 'put', n: 12, size: 12, mv: ['size'], verd: 'hdr' },
      notes: [
        { at: [PAWNX, FT + 0.5, LINEZ[0]], title: '调用方线程', text: '橙色小人就是调这一行的那个线程。它一直卡在 Put 里，直到 Put 返回。key、value 两张卡是它传进来的键和值，此刻一个字节都还没抄。' },
        { at: nameAt(0, 8), title: '序号：8 个字节', text: '半透明、虚线边：字节已经在了（都是 0），但序号还没领。条数那 4 个字节是 0：空批次。' },
        { at: sizeAt(12), title: 'size()：rep_ 现在多长', text: '名牌立在 rep_ 的末尾，往后每追加一段，它就往右挪；挪动的那一步立杆是橙色。' },
      ] },
    { title: '条数加 1',
      text: 'batch.Put(key, value) 的第一行：读出头里的条数 0，加 1，再写回去。条数是 4 个字节的整数，低位字节放在前面，所以变的是这 4 个字节里的第一个。rep_ 没有变长，size() 还是 12。',
      code: ['db/write_batch.cc', 98, 99],
      view: front(-3.6, 2.6),
      state: { ...PUT, n: 12, size: 12, hot: ['cnt'], verd: 'cnt' },
      notes: [
        { at: cellAt(8, 1), title: '0 变成 1', text: 'SetCount 把整数 1 写进第 8–11 个字节（db/write_batch.cc:86-88）。' },
        { at: sizeAt(12), title: 'size() 没动', text: '只改了头里已有的字节，没有追加，所以立杆不是橙色。' },
      ] },
    { title: '追加 1 字节：类型',
      text: '接着在 rep_ 末尾追加一个字节，值是 kTypeValue = 1，意思是“这是一条写入”。Delete 走的是同一条路，只是这个字节写 0（kTypeDeletion），后面只跟键、没有值。所以在 LevelDB 里，删除也是往批次里加一条记录。',
      code: ['db/write_batch.cc', 100, 100],
      view: front(-1.6, 4.8),
      state: { ...PUT, n: 13, size: 13, mv: ['size'], hot: ['type'], verd: 'type' },
      notes: [
        { at: cellAt(12, 1), title: '类型：1', text: '1 = 写入，0 = 删除（db/dbformat.h:54）。读批次的人先看这个字节，才知道后面跟几段。“类型”在这个场景里一律画成带墨色描边的格子。' },
        { at: sizeAt(13), title: 'size() = 13', text: 'rep_ 从 12 字节长到 13 字节。' },
      ] },
    { title: '追加键长：4',
      text: 'PutLengthPrefixedSlice 写一段“带长度的字节串”，分两步。第一步写长度：key.size() = 4，用变长整数（varint）编码，小于 128 的数占 1 个字节。读的人靠这个长度知道键到哪里结束。',
      code: ['util/coding.cc', 72, 73],
      view: full(-1.4, 5.6),
      state: { ...PUT, n: 14, size: 14, mv: ['size'], hot: ['klen'], use: 'key', src: ['key', 13.5], verd: 'klen' },
      notes: [
        { at: cellAt(13, 1), title: '键长：4', text: 'varint 每个字节装 7 位，最高位表示“后面还有”。4 用 1 个字节就够。' },
        { at: cardAt(keyC), title: '长度从这里来', text: 'key 是一个 Slice：一个指针加一个长度，指着调用方自己的内存。长度它自己记着，不用数。' },
      ] },
    { title: '追加键的 4 个字节',
      text: '第二步把键的内容原样接在后面：k、i、w、i 四个字节。键在这里第一次被复制，从调用方的内存抄进 rep_。',
      code: ['util/coding.cc', 74, 74],
      view: full(-1.4, 7.4),
      state: { ...PUT, n: 18, size: 18, mv: ['size'], hot: ['key'], use: 'key', src: ['key', 16], verd: 'key' },
      notes: [
        { at: nameAt(14, 4, 1), title: '键：kiwi', text: '原样 4 个字节，不加引号，也不加结尾的 0。' },
        { at: sizeAt(18), title: 'size() = 18', text: '13 + 键长 1 + 键 4。' },
      ] },
    { title: '值也一样：值长 + 值',
      text: '对 value 照样再做一遍：先写长度 1，再写内容 7（一个字符，占 1 个字节）。batch.Put 到此结束。一次 Put("kiwi", "7") 变成了 20 个字节：头 12 + 类型 1 + 键长 1 + 键 4 + 值长 1 + 值 1。',
      code: ['db/write_batch.cc', 102, 102],
      view: full(1.4, 7.7),
      state: { ...PUT, n: 20, size: 20, mv: ['size'], hot: ['vlen', 'val'], use: 'value', src: ['value', 19], verd: 'val' },
      notes: [
        { at: cellAt(18, 1), title: '值长：1', text: '和键长一样是 varint。' },
        { at: cellAt(19, 1), title: '值：7', text: '字符 7 的那一个字节。' },
        { at: cardAt(valC), title: '从 value 抄来', text: '值也是在这里第一次被复制，从调用方的内存抄进 rep_。' },
      ] },
    { title: '把批次的地址交给 Write',
      text: 'DB::Put 的最后一行：Write(opt, &batch)。交出去的是这个批次的地址，不是拷贝；Write 里用一张叫 Writer 的小卡把地址记下。注意头 8 个字节此刻还是 0：序号还没领。接下来的排队、领序号、写日志，在“写队列”那个零件里演。',
      code: ['db/db_impl.cc', 1489, 1493],
      view: front(-7.8, 7.7),
      state: { ...PUT, n: 20, size: 20, wr: 1, verd: 'hand' },
      notes: [
        { at: nameAt(0, 8), title: '序号还是 0', text: '半透明、虚线边的 8 个字节。这个场景里它不会变。' },
        { at: [WRX, FT + 0.1, WRZ], title: 'Writer 记着地址', text: 'w.batch = updates（db/db_impl.cc:1208）。橙色箭头就是这一步写下的地址，指着批次的开头：批次本身还在调用方的栈上，没有挪动。' },
        { at: sizeAt(20), title: '一共 20 个字节', text: 'Delete 和你自己拼的 WriteBatch，最后也是走这个 Write。' },
      ] },
    { title: '换场：三条写入都提交了',
      text: '这一步换场。db->Put 返回了，DB::Put 栈上的那个批次随之销毁，所以托盘没了。同一段时间里还有两个线程在写：线程 B 写 fig，线程 C 写 lime。三条被合成一批一起提交，各领到一个序号：101、102、103（怎么排队、怎么合并，在“写队列”零件里演）。提交完，数据库记下的“最新序号”从 100 变成 103。',
      code: ['db/db_impl.cc', 1257, 1257],
      state: { call: 'swap', last: 1, seq: 1, ban: 'swap' },
      notes: [
        { at: [RECX[0], FT + 0.5, LZ - 0.98], title: '线程 A 就是刚才的调用方', text: '前 7 步那个小人。它写的 kiwi 领到的序号是 101。' },
        { at: [RECX[2], FT + 0.1, LZ + 0.15], title: '另外两个线程写的', text: 'fig 和 lime 是线程 B、C 各自的 Put。这个场景没演它们打包的过程，和 kiwi 是一样的。' },
        { at: [LSX, FT + 0.1, LZ + 0.15], title: '最新序号：100 → 103', text: '这一步写的就是它（橙边）。提交之前是 100，这一批 3 条，所以是 103。' },
      ] },
    { title: 'Get：先记下最新序号',
      text: '调用方的代码接着调 db->Get("lemon", &value)（小人站到了这一行；上一行已经执行完，垫成浅橙）。Get 先定下“这次读看到哪一刻的数据”：调用方可以指定一个快照（按过去某个序号时的样子读），这里没指定，就取此刻的最新序号，snapshot = 103。value 是调用方递进来的一个空字符串，找到了才往里填。',
      code: ['db/db_impl.cc', 1125, 1131],
      view: [-7.9, ZB, 7.7, LZ + 0.95, 1.3],
      state: { call: 'get', seq: 2, use: 'snap' },
      notes: [
        { at: cardAt(snapC), title: 'snapshot = 103', text: '金色 = 定下就不再变。读的过程中别人再写进来的记录，序号都比 103 大，这次读不认。' },
        { at: [LSX, FT + 0.1, LZ + 0.15], title: '从这里读来', text: 'versions_->LastSequence()：上一步记下的那个 103。' },
        { at: cardAt(valC), title: '等着被填的空位', text: '半透明、虚线边 = 还没有内容。最后一步会填上。' },
      ] },
    { title: '查找键就放在栈上',
      text: 'Get 接着造一个 LookupKey（查找键，db/db_impl.cc:1147），把调用方给的键和序号拼成数据库内部用的键。先估要多少字节：键 5 个，再留 13 个的余量（长度最多占 5 个，后面的标记占 8 个），一共 18。LookupKey 自带一个 200 字节的数组 space_，够用，就直接写在里面，不另外要内存。dst 是“下一个字节写在哪一格”，start_ 记下开头；此刻都指着第 0 格。',
      code: ['db/dbformat.cc', 117, 126],
      view: front(-7.8, 7.7),
      state: { ...GET, m: 0, dst: 0, f: 1, mv: ['dst', 'start_'], verd: 'need' },
      notes: [
        { at: dstP.at(0), title: 'dst：写到哪了', text: '局部变量，这几步里会一路往右走。套环套着的就是它指的那一格；哪一步挪了，套环就是橙色。' },
        { at: flags[0].at(0), title: 'start_：开头', text: '成员变量。这一步刚记下，套环是橙色；之后变金色：记下就不再动。' },
        { at: [bx(17), YT + 0.02, ZLG], title: '200 字节的空位', text: '半透明、虚线边 = 还没写。只画了前 20 格。键超过 187 个字节时才另外 new 一块（db/dbformat.cc:124）。这里的 13 是余量，和下一步写进去的那个 13 不是一回事。' },
      ] },
    { title: '写进键长：13',
      text: '第一个字节写长度，同样是 varint。写的是 13 而不是 5：这个长度算的是“用户键 5 个字节 + 后面 8 个字节的标记”（这个 13 是 5 + 8 算出来的，上一步那个 13 是预留的余量，只是碰巧相等）。写完 dst 往后挪 1 格，kstart_ 记下这个位置：键的内容从这里开始。',
      code: ['db/dbformat.cc', 127, 128],
      view: front(-7.8, -0.8),
      state: { ...GET, m: 1, dst: 1, f: 2, mv: ['dst', 'kstart_'], lhot: ['klen'], verd: 'k13' },
      notes: [
        { at: cellAt(0, 1), title: '13 = 5 + 8', text: 'lemon 的 5 个字节，加上后面“序号和类型”的 8 个字节。' },
        { at: flags[1].at(1), title: 'kstart_：跳过长度的开头', text: '内存表要从 start_ 起、带着这个长度的整串；表文件那边要从 kstart_ 起、不带长度的那段。所以两个起点都记下。为什么两边要的不一样，第 17、18 步说。' },
        { at: dstP.at(1), title: 'dst 挪了 1 格', text: '和 kstart_ 指着同一格：下一个字节写在这。' },
      ] },
    { title: '拷进用户键 lemon',
      text: 'memcpy 把 lemon 这 5 个字节原样抄进来，dst 往后挪 5 格。和批次里一样是“先长度、后键”，只是这里的长度多算了后面 8 个字节；再往后也不同：批次里键的后面跟着值，查找键的后面跟着序号。',
      code: ['db/dbformat.cc', 129, 130],
      view: front(-7.8, -0.3),
      state: { ...GET, m: 6, dst: 6, f: 2, mv: ['dst'], lhot: ['ukey'], verd: 'cpy' },
      notes: [
        { at: nameAt(1, 5, 1), title: '用户键', text: '就是调用方传进来的 lemon，一个字节不改。' },
        { at: dstP.at(6), title: 'dst 指着第 6 格', text: '标记从这一格写起。' },
      ] },
    { title: '序号和类型合成一个数',
      text: 'PackSequenceAndType 把两个数合成一个 64 位整数：序号左移 8 位，空出最低的一个字节放类型。103 左移 8 位是 26368，再或上类型 1，得 26369。金色长条就是这个整数按平常写法的样子：序号在高位（左），类型在最低一个字节（右，带墨色描边）。类型这里固定用 1，原因等讲完排序规则再说（第 15 步）。这一步还没往 space_ 里写，dst 也没动。',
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
      state: { ...GET, m: 14, dst: 14, f: 3, mv: ['dst', 'end_'], lhot: ['type', 'seq'], pack: 1, verd: 'tag' },
      notes: [
        { at: cellAt(6, 1), title: '类型在最前', text: '带墨色描边的这一格。低位在前，所以它排在序号前面。' },
        { at: nameAt(7, 7, 1), title: '序号占 7 个字节', text: '103 一个字节就装下了，后面 6 个是 0。' },
        { at: flags[2].at(14), title: 'end_：结尾', text: '指着最后一个字节的后一格（还空着）。dst 的活干完了，也停在这。' },
      ] },
    { title: '为什么查找键带序号',
      text: '同一个键可以有好几条记录：每次 Put、Delete 都是新加一条，旧的不改，靠序号分新旧。数据库里的记录先按键从小到大排；键相同的按序号从大到小排，新的在前。查找就是“站到查找键该在的位置，往后取第一条”：lemon·103 排在 lemon·60 前面，往后第一条就是 lemon·60，也就是序号不超过 103 的里面最新的那条。',
      code: ['db/dbformat.cc', 48, 61],
      view: [-4.9, ZC - CD / 2 - 0.1, 7.7, ZF, 1.3],
      state: { ...KEY, order: 1, verd: 'order' },
      notes: [
        { at: [OX0, FT + 0.1, ZV], title: '查找键', text: '刚拼好的那 14 个字节：键 lemon，序号 103。' },
        { at: [OX1, FT + 0.1, ZV], title: '往后第一条', text: '示例数据里 lemon 只有这一条：序号 60，值 4。橙色箭头 = 这一步走的“往后取第一条”。' },
        { at: verdAt('order'), title: '类型为什么取 1', text: '键和序号都相同时再比类型，大的在前。查找键取类型里最大的 1，就不会排到同序号的记录后面去（db/dbformat.h:55-61）。' },
      ] },
    { title: '假设：以后又写了 lemon',
      text: '这一步是假设，示例数据里没有。假如这次读定下 snapshot = 103 之后，又有人写了一条 lemon，它领到的序号是 104。104 比 103 大，按刚才的规则它排在查找键前面；查找是往后取第一条，碰不到它。所以这次读看到的还是 lemon·60：带着“开始那一刻的最新序号”去找，读到的就是那一刻的数据。',
      code: ['db/dbformat.cc', 53, 61],
      view: [-7.7, ZC - CD / 2 - 0.1, 7.7, ZBAN + 0.4, 1.3],
      state: { ...KEY, order: 1, hypo: 1, ban: 'hypo', verd: 'hypo' },
      notes: [
        { at: [OXG, FT + 0.1, ZV], title: '假设的一条', text: '半透明、虚线边 = 实际没有。它比查找键新，排在查找键前面。' },
        { at: [OX1, FT + 0.1, ZV], title: '读到的还是它', text: '从查找键往后数，第一条仍然是 lemon·60。' },
      ] },
    { title: '一串字节，三种取法',
      text: '回到真实的数据（没有 104 那一条）。查找键造好了，Get 拿它去查之前先看它怎么交出去：LookupKey 不复制字节，只靠记下的三个位置给出三种取法（db/dbformat.h:196、199、202）。从 start_ 到 end_ 是带长度的整串 14 字节，给内存表；从 kstart_ 到 end_ 是不带长度的 13 字节（键 + 标记），给表文件；从 kstart_ 起、去掉最后 8 个字节，是光秃秃的用户键 lemon，用来核对找到的那条是不是同一个键。',
      code: ['db/dbformat.h', 195, 202],
      view: [-7.9, TZ0 - 0.1, 4.6, 4.45, 1.3],
      state: { ...KEY, sl: 1 },
      notes: [
        { at: slAt(0), title: 'memtable_key()', text: 'start_ 到 end_：键长 13 + lemon + 8 字节标记。内存表的 Get 用它（db/memtable.cc:103）。' },
        { at: slAt(1), title: 'internal_key()', text: 'kstart_ 到 end_：lemon + 8 字节标记。表文件那边用它（db/version_set.cc:389）。' },
        { at: slAt(2), title: 'user_key()', text: 'kstart_ 起 5 个字节：lemon。找到一条之后拿它核对键是不是一样（db/memtable.cc:120，db/version_set.cc:394）。' },
      ] },
    { title: '内存表为什么要带长度',
      text: '内存表里每条记录存成连着的一串：键长、键、8 字节标记、值长、值（db/memtable.cc:78-83），表里只记这一串开头的地址；查找时交给它的也只是一个地址（memtable.cc:105）。所以它比较两条时，得先读开头的长度，才知道键到哪为止、后面哪些是值（memtable.cc:28-33）。查找键要跟它比，就得长成同一个样子：带长度的 memtable_key。表文件不一样：文件里每条记录的长度另外记着（table/block_builder.cc:16-21），键交过去时本身就带着长度，所以给它不带长度的 internal_key。',
      code: ['db/memtable.cc', 28, 33],
      view: [-7.9, TZ0 - 0.1, 4.6, 3.8, 1.3],
      state: { ...KEY, sl: 2, lhot: ['klen'] },
      notes: [
        { at: [bx(0.5), FT + KCH, KSZ], title: '先读这个 12', text: 'kiwi 的键长 12 = kiwi 4 + 标记 8。读完这 12 个字节，后面才是值长和值。' },
        { at: cellAt(0, 1), title: '查找键也先读 13', text: '同一个比较函数对两边都先读长度：查找键这边读到 13，往后 13 个字节是键 + 标记。' },
        { at: flags[0].at(0), title: '所以给内存表整串', text: '从 start_ 起，连长度一起交出去：上一步的 memtable_key()。' },
      ] },
    { title: '依次问三处',
      text: '拿着查找键依次问三处，前一处找到就不再往下问（db/db_impl.cc:1148-1153）。先问内存表（最新写入先放在内存里的那张有序表）：它停在 lime，不是 lemon，没有。再问冻结的内存表（写满后等着写成文件的那一张）：此刻不存在，跳过。最后问磁盘上的表文件（内存表写满后刷到磁盘上、不再修改的有序文件）：在 000036.ldb 里找到 lemon·60。每一处具体怎么找，在内存表和表文件那几个零件里演。',
      code: ['db/db_impl.cc', 1147, 1153],
      view: [-7.7, 1.7, 6.5, 4.3, 1.0],
      state: { ...KEY, pl: 1 },
      notes: [
        { at: [PLX[0], FT + 0.1, PRZ], title: '内存表：没有', text: '站到 lemon·103 该在的位置，往后第一条是 lime；键不一样，就是没有 lemon，往下问。' },
        { at: [PLX[1], FT + 0.1, PLZ], title: '冻结的内存表：不存在', text: '半透明、虚线边 = 此刻没有这张表。' },
        { at: [PLX[2], FT + 0.1, PRZ], title: '表文件：找到了', text: '在 000036.ldb 里找到 lemon·60。' },
      ] },
    { title: '核对键，值填回 value',
      text: '表文件那边找到 lemon·60 这条之后，交给 SaveValue：先用 user_key() 核对它的键确实是 lemon，再看类型是 1（写入，不是删除），就把值 4 抄进调用方递进来的那个字符串（db/version_set.cc:271）。Get 返回成功，调用方的 value 里就是 4。',
      code: ['db/version_set.cc', 268, 272],
      view: [1.3, ZB, 7.7, 4.3, 1.3],
      state: { ...KEY, pl: 2, use: 'value', val: 'filled' },
      notes: [
        { at: cardAt(valC), title: 'value 填上了', text: '第 9 步还是空的那个字符串，现在是 4。金色 = 取回的值，不再变。' },
        { at: [PLX[2], FT + 0.1, PRZ], title: '核对，然后抄值', text: '键相同、类型是写入，才抄值；如果类型是 0（删除），就当作没找到。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.4,
    title: 'Put 和 Get 各带进去什么',
    intro: '这是一次写入和一次读取刚进数据库的那一小段：调用方的代码调 Put("kiwi", "7") 和 Get("lemon")，看它们在交给数据库内部之前各被打包成哪几个字节，最后看 Get 拿着查找键问了哪几处、值怎么回到调用方手里。中间的排队、写日志、每一处具体怎么查，在写队列、内存表、表文件等零件里演。托盘上一格是一个字节；“类型”字节一律画成带墨色描边的格子。',
    steps, set,
  };
}
