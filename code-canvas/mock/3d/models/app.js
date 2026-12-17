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
