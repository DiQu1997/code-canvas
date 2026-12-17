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
// 画面从后到前四排：① 调用方的两行代码 + 这次调用带的参数（key / value / snapshot 三张卡）
// ② 一条托盘：上面一格一个字节，字节后面一条矮台写着这一段叫什么 ③ 托盘前面伸出来的变量舌片 ④ 这一步的结果牌。
// 前半场托盘是 batch.rep_（DB::Put 栈上的批次），后半场是 lkey.space_（DBImpl::Get 栈上的查找键）。
//
// 部件 → 源码
//   两行代码            db->Put("kiwi", "7") / db->Get("lemon", &value)；橙底 = 调用方线程正卡在这一行   db/db_impl.cc:1489, 1121
//   key / value 卡      两个 Slice：指针 + 长度，指着调用方自己的内存                              include/leveldb/slice.h:33-39
//   托盘 batch.rep_     WriteBatch 唯一的成员：一个 std::string                                    include/leveldb/write_batch.h:78
//   8 格半透明金 + 4 格灰  12 字节的头：序号 fixed64（还没定，所以半透明）+ 条数 fixed32             db/write_batch.cc:5-8, 27, 35-38
//   金 1 格             类型 kTypeValue = 1                                                        db/write_batch.cc:100, db/dbformat.h:54
//   浅灰 1 格 + 白 4 格  键长（varint32）+ 键；浅灰 1 格 + 黑 1 格：值长 + 值                        db/write_batch.cc:101-102, util/coding.cc:72-75
//   橙色舌片 size()     rep_.size()：这个字符串现在多长，追加就接在这里
//   橙色垫块            这一步刚写的字节（橙 = 调用方线程写的）
//   黑卡 Writer w + 箭头  DBImpl::Write 里的 Writer，只记着批次的地址                               db/db_impl.cc:1207-1208
//   snapshot 卡         这次读用的序号 = versions_->LastSequence() = 103                           db/db_impl.cc:1125-1131
//   托盘 lkey.space_    LookupKey 自带的 200 字节数组（只画 20 格）；半透明薄片 = 还没写的空位         db/dbformat.h:215, db/dbformat.cc:119-126
//   橙色舌片 dst        构造函数里的局部变量 dst：下一个字节写在哪                                   db/dbformat.cc:120-133
//   金色舌片            成员 start_ / kstart_ / end_：三个记下来的位置                              db/dbformat.h:205-214
//   浅灰 13 + 白 5 格 + 金 8 格  klength（= 用户键 5 + 8）、用户键、tag = (序号 << 8) | 类型，低位字节在前   db/dbformat.cc:15-19, 127-133
//
// 数据：规程里的全局示例数据。A 的 Put("kiwi", "7")；三条写完后最新序号 103；Get("lemon") 最后在 000036.ldb 里找到序号 60 的那条。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const trayC = K.shade(color, 0.1), LGREY = GREY;

  // 尺寸
  const U = 0.68, X0 = -6.45, bx = (i) => X0 + i * U;        // 一个字节的宽；第 i 个字节的左边缘（指针指着第 i 个字节时就站在这）
  const W = 15.2, D = 8.2, FT = 0.12, TH = 0.1, YT = FT + TH; // 地板；托盘厚；托盘面
  const CH = 0.34, CD = 1.0, LH = 0.2, LD = 0.95, LIFT = 0.22; // 字节格高 / 深；名字矮台高 / 深；刚写的字节抬起多少
  const ZA = -3.3, ZLG = -1.73, ZC = -0.7, ZM = -1.2, ZV = 3.2; // 四排的 z：参数卡、矮台、字节格、（托盘中线）、结果牌
  const AD = 1.4, VW = 4.8, VD = 1.5;                         // 参数卡的深；结果牌的宽、深
  const TX0 = X0 - 0.85, TX1 = bx(20) + 0.15, TZ0 = ZLG - LD / 2 - 0.1, TZ1 = ZC + CD / 2 + 0.1;   // 托盘的范围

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

  // ── ① 后排：调用方的两行代码（橙底 = 线程正卡在这一行），右边三张卡是这次调用带的东西
  const SX = -4.25, SWD = 6.1;
  put(group, K.box(SWD, 0.06, AD + 0.1, PAPER, 0.06), SX, FT, ZA);
  const lines = [['put', 'db->Put("kiwi", "7")'], ['get', 'db->Get("lemon", &value)']].map(([id, t], i) => {
    const z = ZA + (i - 0.5) * 0.7;
    return { id,
      back: put(group, K.box(SWD - 0.16, 0.05, 0.64, CALL, 0.05), SX, FT + 0.06, z),
      dark: put(group, K.silk(t, SWD - 0.4, 0.6), SX, FT + 0.072, z),
      lit: put(group, K.silk(t, SWD - 0.4, 0.6, { ink: '#ffffff' }), SX, FT + 0.122, z) };
  });
  function card(x, faces) {   // faces: { put / get: [两行字, 颜色, 选项] }；橙边 = 这一步正在读它
    const g = put(group, new THREE.Group(), x, FT, ZA), f = {};
    const frame = put(g, K.box(2.6 + 0.26, 0.05, AD + 0.26, CALL, 0.08), 0, 0, 0);
    for (const id of Object.keys(faces)) f[id] = put(g, plate(faces[id][0], 2.6, AD, faces[id][1], faces[id][2]), 0, 0, 0);
    return { g, frame, f, x };
  }
  const keyC = card(0.3, { put: [['key', 'kiwi · 4 字节'], PAPER], get: [['key', 'lemon · 5 字节'], PAPER] });
  const valC = card(3.15, { put: [['value', '7 · 1 字节'], INK], get: [['value', '空的，等着被填'], PAPER, { op: 0.5 }] });
  const snapC = card(6.0, { get: [['snapshot', '= 103'], GOLD] });
  const CARDS = { key: keyC, value: valC, snap: snapC };

  // ── ② 托盘：前半场是 batch.rep_，后半场是 lkey.space_
  const trayG = put(group, new THREE.Group(), (TX0 + TX1) / 2, FT, (TZ0 + TZ1) / 2);
  trayG.add(K.box(TX1 - TX0, TH, TZ1 - TZ0, trayC, 0.1));
  const NB = 0.62;                                              // 托盘左端一块高出来的名牌：比抬起的字节还高，不会被挡
  put(trayG, K.box(0.75, NB, TZ1 - TZ0, trayC, 0.1), TX0 + 0.375 - (TX0 + TX1) / 2, 0, 0);
  const trayName = ['batch.rep_', 'lkey.space_'].map((t) =>
    put(trayG, K.silk(t, 0.72, TZ1 - TZ0 - 0.16, { rot: true, ink: '#ffffff' }), TX0 + 0.375 - (TX0 + TX1) / 2, NB + 0.012, 0));
  // space_ 的空位：半透明薄片（200 字节只画 20 格）
  const ghostG = put(group, new THREE.Group(), bx(10), YT, ZM);
  for (let i = 0; i < 20; i++) put(ghostG, K.box(U - 0.18, 0.07, CD - 0.14, PAPER, 0.04, { opacity: 0.45 }), bx(i + 0.5) - bx(10), 0, ZC - ZM);
  put(ghostG, K.silk('共 200 字节', 6 * U - 0.4, LD - 0.15, { ink: '#ffffff' }), bx(17) - bx(10), 0.012, ZLG - ZM);

  // 一段字节：后面一条矮台印名字，前面一格一个字节。刚写的那一步整段抬起，下面垫一块橙色
  function segment(a, bytes, name, col, o = {}) {
    const n = bytes.length, w = n * U, cx = bx(a) + w / 2, ink = K.inkOn(col), op = o.op ? { opacity: o.op } : undefined;
    const g = put(group, new THREE.Group(), cx, YT, ZM);
    put(g, K.box(w - 0.1, LH, LD, col, 0.05, op), 0, 0, ZLG - ZM);
    put(g, K.silk(name, n === 1 ? 0.66 : w - 0.16, LD - 0.12, { rot: n === 1, ink }), 0, LH + 0.012, ZLG - ZM);   // 单格的名字竖着印，字框放宽一点字才够大
    const faces = bytes.map((t, i) => {
      const x = (i - (n - 1) / 2) * U;
      put(g, K.box(U - 0.1, CH, CD, col, 0.05, op), x, 0, ZC - ZM);
      return [].concat(t).map((s) => put(g, K.silk(s, U - 0.04, CD - 0.1, { ink, rot: s.length > 2 }), x, CH + 0.012, ZC - ZM));   // 三位数竖着印才放得下
    });
    const plinth = put(group, K.box(w - 0.04, LIFT, TZ1 - TZ0 - 0.12, CALL, 0.05), cx, YT, (TZ0 + TZ1) / 2);
    return { g, plinth, faces };
  }
  // WriteBatch::rep_（db/write_batch.cc:5-14）：序号 8 | 条数 4 | 类型 1 | 键长 | 键 | 值长 | 值
  const BEND = [8, 12, 13, 14, 18, 19, 20], BID = { seq: 0, cnt: 1, type: 2, klen: 3, key: 4, vlen: 5, val: 6 };
  const bsegs = [
    segment(0, Array(8).fill('0'), '序号 · 8 字节 · 还没定', GOLD, { op: 0.55 }),
    segment(8, [['0', '1'], '0', '0', '0'], '条数 · 4 字节', DARK),
    segment(12, ['1'], '类型', GOLD),
    segment(13, ['4'], '键长', LGREY),
    segment(14, [...'kiwi'], '键 · 4 字节', PAPER),
    segment(18, ['1'], '值长', LGREY),
    segment(19, ['7'], '值', INK),
  ];
  // 第 7 步：序号那 8 格外面围一圈金框 = "看这里，还是 0"
  const fence = put(group, new THREE.Group(), bx(4), YT, (TZ0 + TZ1) / 2);
  { const fw = 8 * U + 0.02, fd = TZ1 - TZ0 - 0.06, t = 0.07, h = CH + 0.08;
    for (const sgn of [-1, 1]) {
      put(fence, K.box(fw, h, t, GOLD, 0.02), 0, 0, sgn * (fd - t) / 2);
      put(fence, K.box(t, h, fd, GOLD, 0.02), sgn * (fw - t) / 2, 0, 0);
    } }
  // LookupKey（db/dbformat.h:205-209）：klength | userkey | tag。tag 按低位在前写：第 1 个字节是类型，后 7 个是序号
  const LEND = [1, 6, 7, 14], LID = { klen: 0, ukey: 1, type: 2, seq: 3 };
  const lsegs = [
    segment(0, ['13'], '键长', LGREY),
    segment(1, [...'lemon'], '用户键 · 5 字节', PAPER),
    segment(6, ['1'], '类型', GOLD),
    segment(7, ['103', '0', '0', '0', '0', '0', '0'], '序号 · 7 字节', GOLD),
  ];

  // ── ③ 变量：一片立在两个字节之间的刀片 + 托盘前面伸出来的舌片，印着变量名。原点 = 它指着的那个字节的左边缘
  // slot -1 / +1：舌片在刀片左边 / 右边；off：两个变量站在同一处时刀片各让开一点
  function pointer(texts, col, slot, len, off) {
    const g = put(group, new THREE.Group(), 0, FT, 0), zb0 = ZC - CD / 2 - 0.05, TWD = 0.62, CUT = 0.4;
    put(g, K.box(0.05, TH + CH + 0.05, TZ1 - zb0, col, 0.02), off, 0, (zb0 + TZ1) / 2);   // 刀片：只比字节格高一线，不挡字
    const sh = new THREE.Shape();                                                         // 舌片：靠托盘的一边削成斜角，尖对着那条缝
    sh.moveTo(0, 0); sh.lineTo(slot * TWD, -CUT); sh.lineTo(slot * TWD, -len); sh.lineTo(0, -len); sh.closePath();
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    put(g, K.solid(geo, col), off, 0, TZ1);
    const zt = TZ1 + CUT + (len - CUT) / 2;
    const silks = [].concat(texts).map((t) => put(g, K.silk(t, 0.74, len - CUT - 0.08, { rot: true, ink: K.inkOn(col) }), slot * TWD / 2 + off, 0.082, zt));
    return { g: noShadow(g), silks };
  }
  const SIZES = [12, 13, 14, 18, 20];
  const sizeP = pointer(SIZES.map((v) => 'size()=' + v), CALL, -1, 2.5, 0);
  const dstP = pointer('dst', CALL, 1, 2.2, 0.03);
  const flags = [['start_', 0], ['kstart_', 1], ['end_', 14]].map(([t, b]) => {
    const p = pointer(t, GOLD, -1, 2.2, -0.03);
    p.g.position.x = bx(b);
    return p;
  });

  // ── ④ 结果牌：这一步算出来 / 要记住的那句话，摆在相关字节的正前方
  const XM = W / 2 - VW / 2 - 0.2, clampX = (x) => Math.max(-XM, Math.min(XM, x));
  const VERD = {
    hdr: [['kHeader = 12', '序号 8 字节 + 条数 4 字节'], bx(6)],
    cnt: [['条数 0 + 1 = 1', '4 个字节，低位在前'], bx(8.5)],
    type: [['kTypeValue = 1', '删除的话这里是 0'], bx(12.5)],
    klen: [['key.size() = 4', '小于 128，1 个字节装下'], bx(13.5)],
    key: [['照抄键的 4 个字节', '13 + 1 + 4 = 18'], bx(16)],
    val: [['值长 1，再抄值 7', '一共 20 个字节'], bx(19)],
    seq0: [['序号还是 0', '排到队首才定：101'], bx(4)],
    last: [['LastSequence() = 103', '这次读只认 ≤ 103 的记录'], 2.6],
    need: [['needed = 5 + 13 = 18', '≤ 200，不用另要内存'], bx(4)],
    k13: [['usize + 8 = 13', '长度把后 8 个字节也算上'], bx(4)],
    cpy: [['memcpy 5 个字节', 'dst 前进 5 格'], bx(3.5)],
    pack: [['103 << 8 = 26368', '26368 | 1 = 26369'], bx(10)],
    tag: [['26369 写成 8 个字节', '低位在前：1、103、0 …'], bx(10)],
    order: [['键相同：序号大的在前', '往后第一条就是要找的'], XM],
  };
  const verdG = put(group, new THREE.Group(), 0, FT, ZV), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, plate(VERD[k][0], VW, VD, INK), 0, 0, 0);

  // 橙色箭头：这一步的字节是从哪张参数卡抄来的（只在前半场用：后半场参数卡离得远，箭头会压住那两行代码）
  const copyA = put(group, arrow(CALL), 0, 0, 0);
  // 第 7 步：DBImpl::Write 里的 Writer，只记着批次的地址
  const WRX = 3.7, wrG = put(group, new THREE.Group(), WRX, FT, ZV);
  put(wrG, plate(['Writer w', 'w.batch = &batch'], 4.4, VD, CALL), 0, 0, 0);
  wrG.add(aim(arrow(INK), [-1.2, 0.3, -VD / 2 + 0.1], [-1.2, 0.3, TZ1 + 0.06 - ZV]));
  // 第 8 步：刚写进去的那一批（合并后的 3 条），最新序号从这里来
  const LZ = -1.1, lastG = put(group, new THREE.Group(), 0, FT, LZ);
  put(lastG, plate(['刚写进去的那一批', '起始序号 101 · 共 3 条'], 4.4, 1.5, DARK), -4.9, 0, 0);
  put(lastG, K.box(2.3 + 0.26, 0.05, 1.5 + 0.26, GOLD, 0.08), 4.0, 0, 0);
  [['kiwi', 101, -1.2], ['fig', 102, 1.4], ['lime', 103, 4.0]].forEach(([k, s, x]) => put(lastG, plate([k, '序号 ' + s], 2.3, 1.5, PAPER), x, 0, 0));
  lastG.add(aim(arrow(INK), [4.6, 0.3, -0.85], [snapC.x - 0.3, 0.3, ZA + AD / 2 + 0.12 - LZ]));
  // 第 14 步：查找键和它要找的那条记录，按数据库里的顺序摆
  // 半透明那张是假设（"还没有"的记录），只为说明比查找键新的版本排在它前面
  const orderG = put(group, new THREE.Group(), 0, FT, ZV), OW = 2.7, OXG = -5.95, OX0 = -2.95, OX1 = 0.85;
  put(orderG, plate(['lemon · 104', '假如以后有人写'], OW, VD, PAPER, { op: 0.5 }), OXG, 0, 0);
  put(orderG, K.box(OW + 0.26, 0.05, VD + 0.26, CALL, 0.08), OX0, 0, 0);
  put(orderG, plate(['lemon · 103', '查找键'], OW, VD, PAPER), OX0, 0, 0);
  put(orderG, plate(['lemon · 60', '磁盘上那一条'], OW, VD, PAPER), OX1, 0, 0);
  orderG.add(aim(arrow(INK), [OX0 + OW / 2 + 0.16, 0.2, 0], [OX1 - OW / 2 - 0.03, 0.2, 0]));

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   call 'put' | 'get'   哪一行代码亮着（默认 put）
  //   n 0..20              batch.rep_ 已有几个字节        cnt 0|1   头里的条数      size   size() 舌片指着第几个字节
  //   hot ['seq', …]       刚写的那几段（抬起 + 橙垫）     sq 1     序号那 8 格垫金色（"看这里"）   wr 1  Writer 卡
  //   lk 1                 lkey.space_ 托盘和空位出现      m 0..14  查找键已写几个字节   lhot ['klen', …]
  //   dst 第几个字节       f 0..3  已记下 start_ / kstart_ / end_ 中的前几个
  //   use 'key'|'value'|'snap'  哪张参数卡镶橙边           verd     结果牌的字       last 1  刚写的那一批   order 1  排序示意
  //   src [卡, 第几个字节]  从参数卡指到刚写的那一段的箭头（第几个字节可以带小数 = 那一段的正中）
  const MOVERS = ['sz', 'ds', 'vd'];
  function pose(s) {
    const n = {}, get = s.call === 'get', hot = s.hot || [], lhot = s.lhot || [];
    const mv = (k, x) => { n[k + 's'] = x == null ? 0 : 1; n[k + 'x'] = x == null ? 0 : x; };
    bsegs.forEach((_, i) => { n['b' + i] = !get && (s.n || 0) >= BEND[i] ? 1 : 0; });
    lsegs.forEach((_, i) => { n['l' + i] = get && (s.m || 0) >= LEND[i] ? 1 : 0; });
    for (const k of Object.keys(BID)) n['bh' + BID[k]] = hot.includes(k) ? 1 : 0;
    for (const k of Object.keys(LID)) n['lh' + LID[k]] = lhot.includes(k) ? 1 : 0;
    n.sq = s.sq ? 1 : 0;
    n.tr = !get || s.lk ? 1 : 0; n.gh = get && s.lk ? 1 : 0;
    mv('sz', s.size == null ? null : bx(s.size));
    mv('ds', s.dst == null ? null : bx(s.dst));
    mv('vd', s.verd ? clampX(VERD[s.verd][1]) : null);
    for (let i = 0; i < 3; i++) n['f' + i] = (s.f || 0) > i ? 1 : 0;
    n.uk = s.use === 'key' ? 1 : 0; n.uv = s.use === 'value' ? 1 : 0; n.us = s.use === 'snap' ? 1 : 0;
    n.sn = get ? 1 : 0; n.wr = s.wr ? 1 : 0; n.la = s.last ? 1 : 0; n.or = s.order ? 1 : 0;
    n.cp = s.src ? 1 : 0;
    return { n, d: { get, cnt: s.cnt ? 1 : 0, size: s.size, verd: s.verd, src: s.src } };
  }
  function applySeg(sg, show, lift) {
    vis(sg.g, show);
    sg.g.position.y = YT + LIFT * lift;
    sg.plinth.visible = show > 0.5 && lift > 0.02;
    sg.plinth.scale.y = Math.max(lift, 0.001);
  }
  function apply({ n, d }) {
    lines.forEach((l) => { const on = (l.id === 'get') === d.get; l.back.visible = l.lit.visible = on; l.dark.visible = !on; });
    for (const c of [keyC, valC, snapC]) for (const id of Object.keys(c.f)) c.f[id].visible = (id === 'get') === d.get;
    vis(keyC.frame, n.uk); vis(valC.frame, n.uv); vis(snapC.frame, n.us); vis(snapC.g, n.sn);
    vis(trayG, n.tr); vis(ghostG, n.gh);
    trayName[0].visible = !d.get; trayName[1].visible = d.get;
    bsegs.forEach((sg, i) => applySeg(sg, n['b' + i], n['bh' + i]));
    vis(fence, n.sq);
    lsegs.forEach((sg, i) => applySeg(sg, n['l' + i], n['lh' + i]));
    bsegs[1].faces[0][0].visible = !d.cnt; bsegs[1].faces[0][1].visible = !!d.cnt;
    sizeP.g.position.x = n.szx; vis(sizeP.g, n.szs);
    sizeP.silks.forEach((m, i) => { m.visible = SIZES[i] === d.size; });
    dstP.g.position.x = n.dsx; vis(dstP.g, n.dss);
    flags.forEach((p, i) => vis(p.g, n['f' + i]));
    verdG.position.x = n.vdx; vis(verdG, n.vds);
    for (const k of Object.keys(verds)) verds[k].visible = d.verd === k;
    vis(wrG, n.wr); vis(lastG, n.la); vis(orderG, n.or);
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
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤
  const cellAt = (i, hot) => [bx(i + 0.5), YT + CH + (hot ? LIFT : 0), ZC + 0.3];          // 第 i 个字节格的顶面（靠前，不压字）
  const nameAt = (a, n, hot) => [bx(a + n / 2), YT + LH + (hot ? LIFT : 0), ZLG - 0.3];   // 这一段名字矮台的后沿
  const ptrAt = (b, slot) => [bx(b) + slot * 0.2, FT + 0.08, TZ1 + 0.2];                   // 变量舌片的尖（没印字的那一角）
  const cardAt = (c) => [c.x + 1.05, FT + 0.1, ZA + AD / 2 - 0.12];                       // 参数卡的右前角
  const verdAt = (k) => [clampX(VERD[k][1]) + VW / 2 - 0.3, FT + 0.1, ZV + VD / 2 - 0.2];
  const PUT = { call: 'put', cnt: 1 }, GET = { call: 'get', lk: 1 };
  const steps = [
    { title: 'Put 进来：先造空批次',
      text: 'db->Put("kiwi", "7") 进到 DB::Put（db/db_impl.cc:1489）。它不直接写数据，第一行先在自己的栈上声明一个 WriteBatch。WriteBatch 里只有一个字符串 rep_；构造函数调 Clear，把它清空再拉长到 kHeader = 12 个字节：前 8 个留给序号，后 4 个是条数，此刻全是 0。',
      code: ['db/write_batch.cc', 27, 38],
      state: { call: 'put', n: 12, size: 12, verd: 'hdr' },
      notes: [
        { at: nameAt(0, 8), title: '序号：8 个字节', text: '这一批第一条记录的序号。现在还不知道是多少，所以画成半透明；字节本身是 0。' },
        { at: nameAt(8, 4), title: '条数：4 个字节', text: '这一批里有几条操作。空批次是 0。' },
        { at: cardAt(keyC), title: '键和值还没被复制', text: 'key、value 是两个 Slice：一个指针加一个长度，指着调用方自己的内存。到这一步一个字节都没抄。' },
      ] },
    { title: '条数加 1',
      text: 'batch.Put(key, value) 的第一行：读出头里的条数 0，加 1，再写回去。条数是 4 个字节的整数，低位字节放在前面，所以变的是这 4 个字节里的第一个。rep_ 没有变长，size() 还是 12。',
      code: ['db/write_batch.cc', 98, 99],
      state: { ...PUT, n: 12, size: 12, hot: ['cnt'], verd: 'cnt' },
      notes: [
        { at: cellAt(8, 1), title: '0 变成 1', text: 'SetCount 把整数 1 写进第 8–11 个字节（db/write_batch.cc:86-88）。' },
        { at: ptrAt(12, -1), title: 'size()：rep_ 现在多长', text: '橙色舌片指着 rep_ 的末尾，下一次追加就接在这里。这一步它没动。' },
      ] },
    { title: '追加 1 字节：类型',
      text: '接着在 rep_ 末尾追加一个字节，值是 kTypeValue = 1，意思是“这是一条写入”。Delete 走的是同一条路，只是这个字节写 0（kTypeDeletion），后面只跟键、没有值。所以在 LevelDB 里，删除也是往批次里加一条记录。',
      code: ['db/write_batch.cc', 100, 100],
      state: { ...PUT, n: 13, size: 13, hot: ['type'], verd: 'type' },
      notes: [
        { at: cellAt(12, 1), title: '类型：1', text: '1 = 写入，0 = 删除（db/dbformat.h:54）。读批次的人先看这个字节，才知道后面跟几段。' },
        { at: ptrAt(13, -1), title: 'size() = 13', text: 'rep_ 从 12 字节长到 13 字节。' },
      ] },
    { title: '追加键长：4',
      text: 'PutLengthPrefixedSlice 写一段“带长度的字节串”，分两步。第一步写长度：key.size() = 4，用变长整数（varint）编码，小于 128 的数只占 1 个字节。键里可以有任意字节，没法靠结尾符判断到哪结束，所以长度要先写在前面。',
      code: ['util/coding.cc', 72, 73],
      state: { ...PUT, n: 14, size: 14, hot: ['klen'], use: 'key', src: ['key', 13.5], verd: 'klen' },
      notes: [
        { at: cellAt(13, 1), title: '键长：4', text: 'varint 每个字节装 7 位，最高位表示“后面还有”。4 用 1 个字节就够。' },
        { at: cardAt(keyC), title: '长度从这里来', text: 'Slice 自己记着长度，不用数。' },
      ] },
    { title: '追加键的 4 个字节',
      text: '第二步把键的内容原样接在后面：k、i、w、i 四个字节。键在这里第一次被复制，从调用方的内存抄进 rep_；从此批次不再依赖调用方那块内存。',
      code: ['util/coding.cc', 74, 74],
      state: { ...PUT, n: 18, size: 18, hot: ['key'], use: 'key', src: ['key', 16], verd: 'key' },
      notes: [
        { at: nameAt(14, 4, 1), title: '键：kiwi', text: '原样 4 个字节，不加引号，也不加结尾的 0。' },
        { at: ptrAt(18, -1), title: 'size() = 18', text: '13 + 键长 1 + 键 4。' },
      ] },
    { title: '值也一样：值长 + 值',
      text: '对 value 再做一遍同样的事：先写长度 1，再写内容 7（一个字符，占 1 个字节）。batch.Put 到此结束。一次 Put("kiwi", "7") 变成了 20 个字节：头 12 + 类型 1 + 键长 1 + 键 4 + 值长 1 + 值 1。',
      code: ['db/write_batch.cc', 102, 102],
      state: { ...PUT, n: 20, size: 20, hot: ['vlen', 'val'], use: 'value', src: ['value', 19], verd: 'val' },
      notes: [
        { at: cellAt(18, 1), title: '值长：1', text: '和键长一样是 varint。' },
        { at: cellAt(19, 1), title: '值：7', text: '字符 7 的那一个字节。' },
        { at: cardAt(valC), title: '从 value 抄来', text: '值也只在这里复制一次。' },
      ] },
    { title: '把批次交给 Write',
      text: 'DB::Put 的最后一行：Write(opt, &batch)。交出去的是批次的地址，不是拷贝：DBImpl::Write 把地址装进一个 Writer，排进写队列，写完之前调用方线程一直待在 Write 里。注意头 8 个字节还是 0。序号要等排到队首才定：线程 A 正好在队首，它在 DBImpl::Write 里把线程 B、C 的批次也并进来，合成一个 3 条的批次，在合并出来的那一份头上填 101（db/db_impl.cc:1227）；你栈上这一份的序号一直是 0。',
      code: ['db/db_impl.cc', 1489, 1493],
      state: { ...PUT, n: 20, size: 20, sq: 1, wr: 1, verd: 'seq0' },
      notes: [
        { at: nameAt(0, 8), title: '序号还是 0', text: '填序号的地方在 DBImpl 零件里：排到写队列队首之后，DBImpl::Write 调 SetSequence。' },
        { at: [WRX + 1.9, FT + 0.1, ZV + VD / 2 - 0.2], title: 'Writer 只记地址', text: 'w.batch = updates（db/db_impl.cc:1208）。批次还在调用方的栈上，所以写完之前 Put 不能返回。' },
        { at: ptrAt(20, -1), title: '一共 20 个字节', text: 'Delete 和你自己拼的 WriteBatch 最后也是走这个 Write。' },
      ] },
    { title: 'Get：先记下最新序号',
      text: 'Put 返回，栈上的批次随之销毁。现在调 db->Get("lemon", &value)。Get 先定下“这次读看到哪一刻的数据”：没有指定快照，就取此刻最新的序号。刚才合并的那一批写了 kiwi、fig、lime 三条，序号 101、102、103，所以 snapshot = 103。',
      code: ['db/db_impl.cc', 1125, 1131],
      state: { call: 'get', last: 1, use: 'snap', verd: 'last' },
      notes: [
        { at: [4.0 + 0.9, FT + 0.1, LZ + 0.55], title: '最新的一条', text: '那一批写完后，DBImpl 把最新序号记成 103（db/db_impl.cc:1257）。' },
        { at: cardAt(snapC), title: 'snapshot = 103', text: '每条记录都带着自己的序号。读的过程中别人再写进来的，序号都比 103 大，这次读不认。' },
        { at: cardAt(valC), title: '等着被填的空位', text: 'value 是调用方递进来的一个字符串，找到了才往里填。' },
      ] },
    { title: '查找键就放在栈上',
      text: 'Get 接着造一个 LookupKey（db/db_impl.cc:1147），把用户键和序号拼成数据库内部用的键。先估要多少字节：键 5 个，再加最多 13 个，一共 18。LookupKey 自带一个 200 字节的数组 space_，够用，就直接写在里面，不另外要内存——每次读都要造一个查找键，这样省掉一次分配。dst 是“下一个字节写在哪”，start_ 记下开头。',
      code: ['db/dbformat.cc', 117, 126],
      state: { ...GET, m: 0, dst: 0, f: 1, use: 'key', verd: 'need' },
      notes: [
        { at: ptrAt(0, 1), title: 'dst 和 start_', text: '橙色的 dst 是局部变量，会一路往右走；金色的 start_ 是成员，记下就不动了。此刻都指着第 0 个字节。' },
        { at: [bx(17), YT + 0.02, ZLG - 0.3], title: '200 字节的空位', text: '只画了前 20 格。键超过 187 个字节时才另外 new 一块（db/dbformat.cc:124）。' },
      ] },
    { title: '写进键长：13',
      text: '第一个字节写长度，同样是 varint。写的是 13 而不是 5：这个长度算的是“用户键 5 个字节 + 后面 8 个字节的标记”。写完 dst 前进 1 格，kstart_ 记下这个位置：键的内容从这里开始。内存表里每条记录也是这样开头的，所以这串字节可以直接拿去和内存表里的记录比。',
      code: ['db/dbformat.cc', 127, 128],
      state: { ...GET, m: 1, dst: 1, f: 2, lhot: ['klen'], use: 'key', verd: 'k13' },
      notes: [
        { at: cellAt(0, 1), title: '13 = 5 + 8', text: 'lemon 的 5 个字节，加上后面“序号和类型”的 8 个字节。' },
        { at: ptrAt(1, -1), title: 'kstart_', text: '从 start_ 算起（带长度）是给内存表用的键；从 kstart_ 算起（不带长度）是给磁盘上的表文件用的键。' },
      ] },
    { title: '拷进用户键 lemon',
      text: 'memcpy 把 lemon 这 5 个字节原样抄进来，dst 前进 5 格。到这里和批次里“键长 + 键”的写法一样，差别在后面：批次里键的后面跟着值，查找键的后面跟着序号。',
      code: ['db/dbformat.cc', 129, 130],
      state: { ...GET, m: 6, dst: 6, f: 2, lhot: ['ukey'], use: 'key', verd: 'cpy' },
      notes: [
        { at: nameAt(1, 5, 1), title: '用户键', text: '就是调用方传进来的 lemon，一个字节不改。' },
        { at: ptrAt(6, 1), title: 'dst 前进 5 格', text: '指着第 6 个字节，标记从这里写起。' },
      ] },
    { title: '序号和类型挤进 8 字节',
      text: 'PackSequenceAndType 把两个数合成一个 64 位整数：序号左移 8 位，空出最低的一个字节放类型。103 左移 8 位是 26368，再或上类型 1，得 26369。查找时类型固定取 1（kValueTypeForSeek）：键和序号都相同时，这个数大的排前面，取最大的类型，查找键就不会排到同序号的记录后面去。',
      code: ['db/dbformat.cc', 15, 19],
      state: { ...GET, m: 6, dst: 6, f: 2, use: 'snap', verd: 'pack' },
      notes: [
        { at: cardAt(snapC), title: '序号：103', text: '第 8 步记下的“此刻最新的序号”。' },
        { at: verdAt('pack'), title: '算出来的标记', text: '一个整数里装着两样东西：高 56 位是序号，低 8 位是类型。所以序号最大只能到 2 的 56 次方减 1。' },
      ] },
    { title: '写下 8 字节标记',
      text: 'EncodeFixed64 把 26369 按低位在前写成 8 个字节：第一个字节是 1（类型），第二个是 103（序号最低的那个字节），其余是 0。dst 前进 8 格，end_ 记下结尾。查找键完成，一共 14 个字节：键长 1 + 用户键 5 + 标记 8。',
      code: ['db/dbformat.cc', 131, 133],
      state: { ...GET, m: 14, dst: 14, f: 3, lhot: ['type', 'seq'], verd: 'tag' },
      notes: [
        { at: cellAt(6, 1), title: '类型在最前', text: '低位在前，所以类型这个字节反而排在序号前面。' },
        { at: nameAt(7, 7, 1), title: '序号占 7 个字节', text: '103 一个字节就装下了，后面 6 个是 0。' },
        { at: ptrAt(14, -1), title: 'end_', text: 'start_、kstart_、end_ 三个位置圈出三种键：带长度的、不带长度的、去掉末尾 8 字节的用户键。' },
      ] },
    { title: '为什么查找键带序号',
      text: '同一个键可以有好几个版本：每次 Put、Delete 都是新加一条，旧的不改。数据库里的记录先按用户键从小到大排，键相同的按序号从大到小排，新的在前。查找就是“从查找键的位置往后，取第一条”：lemon·103 排在 lemon·60 前面，往后第一条就是 lemon·60，也就是不晚于此刻的最新一条。假如这之后有人又写了 lemon（序号 104），它排在查找键前面，这次读不会看到。',
      code: ['db/dbformat.cc', 48, 61],
      state: { ...GET, m: 14, f: 3, order: 1, verd: 'order' },
      notes: [
        { at: [OX0 + 1.1, FT + 0.1, ZV + VD / 2 - 0.2], title: '查找键', text: '刚拼好的那 14 个字节。先交给内存表找（db/db_impl.cc:1148），没有再去磁盘。' },
        { at: [OX1 + 1.1, FT + 0.1, ZV + VD / 2 - 0.2], title: '找到的是它', text: '内存表里没有 lemon；这一条在磁盘上的 000036.ldb 里，序号 60，值是 4。' },
        { at: verdAt('order'), title: '排序规则', text: '先比用户键；相同再比那 8 个字节合成的整数，大的排前面。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.4,
    title: 'Put 和 Get 各带进去什么',
    intro: '线程 A 调 db->Put("kiwi", "7")：看这次调用在进数据库之前被打包成哪 20 个字节。再调 db->Get("lemon", &value)：看查找键的 14 个字节是怎么拼出来的。橙色的 size()、dst 和金色的 start_、kstart_、end_ 就是代码里的变量。',
    steps, set,
  };
}
