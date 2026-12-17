// Env —— 板边的一排插座：LevelDB 碰操作系统的唯一出口。
//
// 比喻：主板边缘的接口排。一条长底板贴着板边，朝外（+x）的一侧并排立着三个插座，每个插座是一类系统能力，
// 插座朝外那一面的金针数 = 这一类里 Env 的虚函数个数；底板靠里的一侧是线程走的过道和后台工作队列；
// 最里头一段平底板印名字。
//
// 部件 → 源码（include/leveldb/env.h，util/env_posix.cc）
//   文件插座（正中最宽的一个，13 针）      NewSequentialFile … UnlockFile 共 13 个文件 / 目录 / 文件锁函数
//                                          （不算已废弃的 DeleteFile / DeleteDir 两个别名）  env.h:74-190
//     朝外的箭头 = 写                      WritableFile::Append / Flush / Sync             env.h:277-289，env_posix.cc:293-351
//     朝里的箭头 = 读                      SequentialFile::Read、RandomAccessFile::Read    env.h:239,270，env_posix.cc:145,212
//   时间插座（文件和线程之间，顶上立一只钟，2 针）  NowMicros / SleepForMicroseconds   env.h:215,218
//   线程插座（最靠前，顶上一个小人，2 针） Schedule / StartThread，都是 std::thread          env.h:198,202，env_posix.cc:694-698,819-824
//   后台队列（线程插座背后的料架）         std::queue<BackgroundWorkItem> background_work_queue_   env_posix.cc:772
//     架上的一件活 = 金块 + 白块           BackgroundWorkItem { function, arg }            env_posix.cc:760-766
//     靠近小人站位的一头是队首             BackgroundThreadMain 从 front() 取活，队列空就睡在这里   env_posix.cc:835-852；Schedule 往队尾放   env_posix.cc:831
//   没画的：GetTestDirectory、NewLogger（env.h:208,211）；PosixWritableFile 的 64KB 写缓冲 buf_。
//   队列本身没有长度上限，画 3 格只是因为状态最多给到 3。
//
// 状态 { queued: 0..3, io: null | "write" | "read" | "thread" }
//   queued  料架上从队首起摆几件活（没活的格子是半透明空位）
//   io      "write" 文件插座上朝外的箭头亮金色并浮起；"read" 朝里的箭头亮；"thread" 线程插座顶上的小人亮；null 全灭
export const demo = [
  { queued: 0, io: null },
  { queued: 1, io: 'thread' },
  { queued: 0, io: 'write' },
  { queued: 0, io: 'read' },
  { queued: 3, io: null },
];

const GOLD = '#e0b34a', PAPER = '#fffaf0', STEEL = '#868e96';

export default function envport(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const DECK = 0.2;                       // 底板厚；过道就是底板的上表面
  const xf = w / 2 - 0.1, xc = xf - 0.45; // 插座朝外那一面的 x、插座中心的 x（插座进深 0.9）
  const shell = K.shade(color, 1.5), ink = K.inkOn(shell);

  add(K.box(w, DECK, d, color, 0.1), 0, 0, 0);

  // 一个插座：金属壳 + 朝外一面的黑色插口 + 一排金针。z0..z1 是它占的那一段，top 是壳顶高度，plateTop 是插口上沿
  function socket(z0, z1, top, pins, plateTop) {
    const len = z1 - z0, zc = (z0 + z1) / 2;
    add(K.box(0.9, top - DECK, len, shell, 0.06), xc, DECK, zc);
    const ph = plateTop - DECK - 0.08;
    add(K.box(0.03, ph, len - 0.2, K.INK, 0.01, { edges: false }), xf + 0.015, DECK + 0.08, zc);
    const step = (len - 0.2) / pins, pinZ = (i) => z0 + 0.1 + step * (i + 0.5);
    for (let i = 0; i < pins; i++) {
      add(K.box(0.05, ph - 0.1, Math.min(0.1, step * 0.45), GOLD, 0.01, { edges: false, glow: 0.3 }), xf + 0.055, DECK + 0.13, pinZ(i));
    }
    return { zc, pin: (i) => [xf + 0.08, DECK + 0.13 + (ph - 0.1) / 2, pinZ(i)] };
  }
  const tag = (text, z) => add(K.silk(text, 0.62, 0.8, { rot: true, ink }), xc, 0, z);

  // ---- 名字：最里头一整段平底板，字沿 z 排。不往文件插座那边靠：紧挨它的 0.8 从默认视角看会被插座挡住 ----
  const nameLen = 2.66, nameZ = -d / 2 + 0.03 + nameLen / 2;
  if (label) add(K.silk(label, w - 0.3, nameLen, { sub, rot: true, ink: K.inkOn(color) }), 0, DECK + 0.012, nameZ);

  // ---- 文件：对着通往磁盘的排线（z -1.5 … 2.1），顶上两个箭头：朝里 = 读，朝外 = 写 ----
  const fTop = 0.75;
  const file = socket(-1.5, 2.1, fTop, 13, fTop - 0.1);
  tag('文件', 0.3).position.y = fTop + 0.012;
  function arrow(out, zc) {
    add(K.box(0.8, 0.03, 1.08, K.INK, 0.05, { edges: false }), xc, fTop, zc);
    const s = new T.Shape(), L = 0.34, W = 0.4, S = 0.17;
    [[-L, -S], [0, -S], [0, -W], [L, 0], [0, W], [0, S], [-L, S]].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    const g = new T.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const m = K.solid(g, STEEL, { glow: 0.01 });
    if (!out) m.rotation.y = Math.PI;
    return add(m, xc, fTop + 0.03, zc);
  }
  const readArrow = arrow(false, -0.9), writeArrow = arrow(true, 1.5);

  // ---- 时间：夹在文件和线程之间，顶上立一只钟 ----
  const hTop = 0.7, tz0 = 2.3, tz1 = 3.5;
  socket(tz0, tz1, hTop, 2, hTop - 0.1);
  tag('时间', tz1 - 0.42).position.y = hTop + 0.012;
  const clock = new T.Group(), dial = K.cyl(0.23, 0.05, PAPER, { seg: 28 });
  dial.rotation.z = -Math.PI / 2;   // 钟面朝外（+x）
  clock.add(K.at(dial, -0.025, 0, 0));
  for (const [len, ang] of [[0.18, 0], [0.13, Math.PI * 0.62]]) {
    const h = K.at(K.box(0.02, len, 0.035, K.INK, 0.008, { edges: false }), 0.03, 0, 0);
    h.rotation.x = ang;
    clock.add(h);
  }
  add(clock, xc, hTop + 0.22, tz0 + 0.26);

  // ---- 线程：最靠前，顶上一个小人（起线程） ----
  const hz0 = d / 2 - 1.25;
  socket(hz0, d / 2 - 0.1, hTop, 2, hTop - 0.1);
  tag('线程', d / 2 - 0.52).position.y = hTop + 0.012;
  const pawn = new T.Group();
  const pawnBody = K.cyl(0.14, 0.24, STEEL, { rTop: 0.06, seg: 16, glow: 0.01 });
  const pawnHead = K.at(K.solid(new T.SphereGeometry(0.1, 16, 10), STEEL, { edges: false, glow: 0.01 }), 0, 0.31, 0);
  pawn.add(pawnBody, pawnHead);
  add(pawn, xc, hTop, hz0 + 0.2);

  // ---- 后台队列：线程插座背后的料架，队首挨着小人站位 ----
  const qx = -w / 2 + 0.55, qTop = 0.62, qz0 = d / 2 - 1.9, qz1 = d / 2 - 0.1;
  add(K.box(1.0, qTop - DECK, qz1 - qz0, K.shade(color, 0.72), 0.06), qx, DECK, (qz0 + qz1) / 2);
  const qTag = [qx + 0.27, qTop + 0.012, (qz0 + qz1) / 2];
  add(K.silk('后台队列', 0.42, 1.5, { rot: true, ink: '#ffffff' }), ...qTag);
  const slots = [0, 1, 2].map((i) => {
    const z = qz0 + 0.33 + i * 0.57, x = qx - 0.24;
    const empty = add(K.box(0.44, 0.16, 0.44, PAPER, 0.04, { opacity: 0.4 }), x, qTop, z);
    const item = new T.Group();   // 一件活 = { function, arg }
    item.add(K.at(K.box(0.44, 0.2, 0.26, GOLD, 0.04, { glow: 0.35 }), 0, 0, -0.09));
    item.add(K.at(K.box(0.44, 0.14, 0.16, PAPER, 0.04), 0, 0, 0.14));
    add(item, x, qTop, z);
    return { empty, item, a: 0 };
  });

  // ---- 状态 ----
  const lamps = { read: { parts: [readArrow], y: readArrow.position.y, lift: readArrow, a: 0 },
    write: { parts: [writeArrow], y: writeArrow.position.y, lift: writeArrow, a: 0 },
    thread: { parts: [pawnBody, pawnHead], y: pawn.position.y, lift: pawn, a: 0 } };
  const cOff = new T.Color(STEEL), cOn = new T.Color(GOLD), cMix = new T.Color();
  function lamp(l, a) {
    l.a = a;
    cMix.lerpColors(cOff, cOn, a);
    for (const m of l.parts) { m.material.emissiveIntensity = 0.01 + 0.6 * a; K.paint(m, cMix); }
    l.lift.position.y = l.y + 0.06 * a;
  }
  function slot(s, a) {
    s.a = a;
    s.item.visible = a > 0.02;
    s.item.scale.setScalar(Math.max(a, 0.02));
    s.empty.visible = a < 0.5;
  }
  let gen = 0;
  function set(state, animate) {
    const st = state || {}, n = Math.max(0, Math.min(3, Math.round(st.queued ?? 0))), io = st.io ?? null;
    const my = ++gen;
    const lampFrom = {}, slotFrom = slots.map((s) => s.a);
    for (const k in lamps) lampFrom[k] = lamps[k].a;
    const apply = (k) => {
      if (my !== gen) return;
      for (const key in lamps) lamp(lamps[key], lampFrom[key] + ((io === key ? 1 : 0) - lampFrom[key]) * k);
      slots.forEach((s, i) => slot(s, slotFrom[i] + ((i < n ? 1 : 0) - slotFrom[i]) * k));
    };
    if (animate) K.tween(420, apply); else apply(1);
  }
  set({}, false);

  const legend = [
    { at: [0, DECK, nameZ], title: '整个可以换掉',
      text: '文件、线程、时钟这些系统功能都走这个接口；换个实现就能跑在别的系统或内存里。', ref: ['include/leveldb/env.h', 5, 8] },
    { at: file.pin(3), title: '13 个文件函数',
      text: '开文件、删除、改名、加锁等 13 个（不算两个废弃别名）；数据文件读写都走这里。', ref: ['include/leveldb/env.h', 74, 190] },
    { at: [writeArrow.position.x, fTop + 0.06, writeArrow.position.z], title: '写先攒 64KB',
      text: '追加的数据先放进 64KB 缓冲；攒满、Flush、Sync 或关文件时交给系统。', ref: ['util/env_posix.cc', 293, 332] },
    { at: qTag, title: '后台工作队列',
      text: '后台线程只有一个，第一次有活才创建；没活时就睡在这条队列上。', ref: ['util/env_posix.cc', 820, 842] },
  ];

  return { group, top: DECK, stand: [-w / 2 + 0.55, 2.0], set, legend };
}

// ───────────────────────── 进入内部 ─────────────────────────
// 两件事先后演，各占一整块场地（同一块地板，按状态里的 scene 换景）：
//
// 甲（scene 'io'）一条日志记录的字节怎么到磁盘。从左到右一条流水线：
//   来料台          日志模块要写的那条记录：头 7 字节 + 批次 35 字节                  db/log_writer.cc:99-101
//                   （35 = 批次头 12 + kiwi 8 + fig 7 + lime 8，db/write_batch.cc:27,100-102）
//   托盘 buf_       PosixWritableFile 的写缓冲 char buf_[65536]                      util/env_posix.cc:59,458
//   墨色隔板 + 墨牌  pos_：buf_ 里已经攒到哪                                          util/env_posix.cc:457,459
//   橙色舌片 data   WriteUnbuffered 的局部变量：还没写出去的第一个字节                 util/env_posix.cc:360,369
//   横条 ::write    系统调用，字节从进程进到操作系统的页缓存                           util/env_posix.cc:362
//   横条 fdatasync  系统调用，等操作系统把页缓存里的数据写到盘上                       util/env_posix.cc:409-411
//   墨色长牌 fd_    文件描述符，两个系统调用都靠它指明文件                             util/env_posix.cc:460
//   页缓存 / 盘     两个停靠的位置；各自“进程崩溃 / 机器掉电丢不丢”                   include/leveldb/options.h:171-184
//   没按比例：42 个字节只占 64KB 缓冲的万分之六，托盘中间画了折断线。
//
// 乙（scene 'bg'）一件活怎么交到后台线程手里。中间一块台子是 Env 内部：
//   挂锁 + 墨牌      background_work_mutex_，下面一行写着此刻谁拿着                   util/env_posix.cc:768
//   false / true 牌  started_background_thread_                                      util/env_posix.cc:770
//   条件变量牌       background_work_cv_，发信号时亮金色                              util/env_posix.cc:769
//   料架             background_work_queue_，左队尾右队首；画 3 格，实际没有上限       util/env_posix.cc:772
//   金 + 白一对      一件活 BackgroundWorkItem { function, arg }                      util/env_posix.cc:760-766
//   左边             调用方线程（橙）、DBImpl 的大锁 mutex_、它要派的那件活             db/db_impl.cc:669,681
//   右边             后台线程（蓝）、它此刻的状态牌、取出来的活（两个局部变量）         util/env_posix.cc:835-851
//
// 数据：规程里的全局示例数据。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const T = K.THREE, group = new T.Group();
  const color = opts.color, CALL = opts.threads.caller, BGC = opts.threads.bg, INK = K.INK;
  const CALL2 = K.shade(CALL, 1.6), BG2 = K.shade(BGC, 1.6);
  const PALE = K.shade(color, 1.45), DARK = K.shade(color, 0.72), DISKC = K.shade(color, 0.5);
  const W = 20.4, D = 8.4, FT = 0.12;

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份；rot 时字沿 z 排
  function plate(lines, w, d, col, o = {}) {
    const g = new T.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(K.silk(t, (w - 0.06) / n, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    if (o.opacity) g.children.slice(1).forEach((m) => { m.renderOrder = 2; });   // 半透明的板不能盖到自己的字上面
    return noShadow(g);
  }
  // 同一块牌子的两副面孔：平时一种颜色，亮起来另一种
  function duo(lines, w, d, off, on, o = {}) {
    const g = new T.Group(), a = plate(lines, w, d, off, { ...o, ink: o.inkOff }), b = plate(lines, w, d, on, { ...o, ink: o.inkOn });
    g.add(a, b);
    g.userData.lit = (k) => { a.visible = !k; b.visible = !!k; };
    g.userData.lit(false);
    return g;
  }
  // 几块牌子占同一个位置，一次只露一块
  function pick(parent, x, y, z, plates) {
    const g = put(parent, new T.Group(), x, y, z);
    for (const k of Object.keys(plates)) g.add(plates[k]);
    return (key) => { for (const k of Object.keys(plates)) plates[k].visible = k === key; };
  }
  // 线程小人
  function pawn(col, opacity) {
    const g = new T.Group(), o = opacity ? { opacity } : {};
    g.add(K.cyl(0.36, 0.75, col, { rTop: 0.16, seg: 20, ...o }));
    g.add(K.at(K.solid(new T.SphereGeometry(0.27, 20, 12), col, { edges: false, ...o }), 0, 0.95, 0));
    return g;
  }
  // 一段直杆：a → b
  const VX = new T.Vector3(1, 0, 0), dir = new T.Vector3();
  function bar(parent, a, b, col, th = 0.12) {
    const geo = new T.BoxGeometry(1, th, th);
    geo.translate(0.5, 0, 0);
    const m = put(parent, K.solid(geo, col, { edges: false }), ...a), len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    m.quaternion.setFromUnitVectors(VX, dir.multiplyScalar(1 / len));
    m.scale.x = len;
    return m;
  }

  group.add(K.box(W, FT, D, K.shade(color, 1.8), 0.2));
  const A = put(group, new T.Group(), 0, 0, 0), B = put(group, new T.Group(), 0, 0, 0);
  const ZR = 3.25, RD = 1.3;                                  // 前排“结果牌”的 z 和深

  // ═════════ 甲：字节怎么到磁盘 ═════════
  const ZT = -1.9, BD = 1.5, BH = 0.3, U = 3 / 35;            // 流水线的中线；字节块的深、高；一个字节画多宽
  const HW = 7 * U, PW = 35 * U, RW = HW + PW;                // 头 0.6、批次 3.0、一条记录 3.6
  const SRC0 = -9.85, BUF0 = -5.65, PC0 = 0.65, DK0 = 5.95;   // 四个位置上“第 0 个字节”的 x
  const YP = FT + 0.14, YD = FT + 0.45;                       // 垫板面、盘面的高度
  const X0 = { src: SRC0, buf: BUF0, pc: PC0, disk: DK0 }, Y0 = { src: YP, buf: YP, pc: YP, disk: YD };
  const TX0 = -5.8, TX1 = -0.8, TD = BD + 0.2, TXM = (TX0 + TX1) / 2;   // 托盘
  const WRX = -0.1, FSX = 5.0, FDX = (WRX + FSX) / 2, FDZ = -0.42;      // 两条系统调用横条、fd_ 长牌
  const DKX = DK0 + RW / 2, DKR = 2.05;
  const ZL = 1.35, LD = 1.86;                                 // 一排“位置牌”的 z 和深

  // 来料台 + 调用方线程
  put(A, K.box(RW + 0.2, 0.14, TD, PALE, 0.06), SRC0 + RW / 2, FT, ZT);
  put(A, plate(['日志模块交来的', '一条记录', '共 42 字节'], RW + 0.2, LD, PAPER), SRC0 + RW / 2, FT, ZL);
  put(A, pawn(CALL), SRC0 + RW / 2, FT, ZT - 1.6);
  // 托盘 buf_：三面有沿，朝 ::write 的一头敞着；靠右画折断线，再往右是第 65536 个字节
  put(A, K.box(TX1 - TX0, 0.14, TD, color, 0.05), TXM, FT, ZT);
  for (const s of [-1, 1]) put(A, K.box(TX1 - TX0, 0.22, 0.07, DARK, 0.02), TXM, YP, ZT + s * (TD / 2 - 0.035));
  put(A, K.box(0.07, 0.22, TD, DARK, 0.02), TX0 + 0.035, YP, ZT);
  for (const dx of [0, 0.16]) put(A, K.box(0.05, 0.03, BD + 0.1, INK, 0.01, { edges: false }), BUF0 + RW + 0.2 + dx, YP, ZT).rotation.y = 0.3;
  put(A, K.silk('65536', 0.7, BD - 0.1, { rot: true }), TX1 - 0.42, YP + 0.012, ZT);
  // 两条系统调用 + 它们共用的 fd_
  const wrStrip = put(A, duo('::write', 0.9, 2.2, STEEL, CALL, { rot: true }), WRX, FT, ZT);   // 亮橙色 = 调用方线程正停在这个系统调用里
  const fsStrip = put(A, duo('fdatasync', 0.9, 2.2, STEEL, CALL, { rot: true }), FSX, FT, ZT);
  put(A, plate('fd_：000041.log 的文件描述符', FSX - WRX + 0.9, 0.64, INK), FDX, FT, FDZ);
  // 页缓存、盘
  put(A, K.box(RW + 0.2, 0.14, TD, STEEL, 0.06), PC0 + RW / 2, FT, ZT);
  [DISKC, K.shade(DISKC, 0.75), DISKC].forEach((c, i) => put(A, K.cyl(DKR - (i === 1 ? 0.06 : 0), 0.15, c, { seg: 48 }), DKX, FT + i * 0.15, ZT));
  // 三个位置各一块牌：数据在哪，哪块亮金色
  const zone = {
    buf: put(A, duo(['buf_ · 64KB 写缓冲', '进程崩溃：丢', '机器掉电：丢'], TX1 - TX0, LD, PAPER, GOLD), TXM, FT, ZL),
    pc: put(A, duo(['页缓存 · 系统的内存', '进程崩溃：不丢', '机器掉电：可能丢'], RW + 0.2, LD, PAPER, GOLD), PC0 + RW / 2, FT, ZL),
    disk: put(A, duo(['盘上 · 000041.log', '进程崩溃：不丢', '机器掉电：不丢'], RW + 0.3, LD, PAPER, GOLD), DKX, FT, ZL),
  };
  // 字节块：头（金）和批次（白），外加留在 buf_ 里的两块虚影
  const hdr = put(A, new T.Group(), 0, 0, ZT);
  hdr.add(K.box(HW - 0.04, BH, BD, GOLD, 0.04), K.at(K.silk('头 7 字节', HW, BD, { rot: true }), 0, BH + 0.012, 0));
  noShadow(hdr);
  const pay = put(A, plate(['批次 35 字节', 'kiwi · fig · lime'], PW - 0.04, BD, PAPER, { h: BH, r: 0.04 }), 0, 0, ZT);
  const ghosts = put(A, new T.Group(), 0, YP, ZT);
  put(ghosts, K.box(HW - 0.04, BH, BD, GOLD, 0.04, { opacity: 0.4 }), BUF0 + HW / 2, 0, 0);
  put(ghosts, K.box(PW - 0.04, BH, BD, PAPER, 0.04, { opacity: 0.4 }), BUF0 + HW + PW / 2, 0, 0);
  // pos_：托盘里一道墨色隔板 + 伸到前面的一块墨牌，写着当前的值
  const posG = put(A, new T.Group(), 0, 0, 0);
  put(posG, K.box(0.06, BH, TD + 0.06, INK, 0.01, { edges: false }), 0.03, YP, ZT);   // 不比字节块高，免得从前面看挡住它左边那块的字
  put(posG, K.box(0.1, 0.06, 0.4, INK, 0.01, { edges: false }), 0, FT, ZT + TD / 2 + 0.2);
  const posText = pick(posG, 0, FT, ZT + TD / 2 + 0.7, Object.fromEntries([0, 7, 42].map((v) => [v, plate('pos_ = ' + v, 2.1, 0.64, INK)])));
  // data：WriteUnbuffered 的局部变量，托盘背后伸出来的橙色舌片
  const DTY = YP + BH, DTZ = ZT - TD / 2 - 0.55;             // 搭在托盘靠里的沿上、和字节块顶面一样高，才不被托盘挡住
  const dataTag = put(A, new T.Group(), 0, DTY, DTZ);
  put(dataTag, K.box(0.6, 0.07, 1.3, CALL2, 0.05), 0.24, 0, 0);
  put(dataTag, K.silk('data', 0.56, 1.2, { rot: true }), 0.24, 0.082, 0);
  noShadow(dataTag);
  // 大块写入（假设的另一次 Append）
  const bigG = put(A, new T.Group(), 0, 0, 0), B1 = 65536 / 200000 * RW, OY = 1.15;
  put(bigG, plate(['一次 Append', '200000 字节'], RW - 0.04, BD, PAPER, { h: BH, r: 0.04 }), SRC0 + RW / 2, YP, ZT);
  put(bigG, plate(['前 65536 字节', '先填满 buf_ 再一起写出'], TX1 - TX0 - 0.3, BD, PAPER, { h: BH, r: 0.04, opacity: 0.45 }), TXM + 0.05, YP, ZT);
  put(bigG, plate('65536', B1 - 0.04, BD, PAPER, { h: BH, r: 0.04, rot: true }), PC0 + B1 / 2, YP, ZT);
  put(bigG, plate(['134464 字节', '没经过 buf_'], RW - B1 - 0.04, BD, CALL2, { h: BH, r: 0.04 }), PC0 + B1 + (RW - B1) / 2, YP, ZT);
  const OZ = ZT - 0.8;                                        // 贴着托盘靠里的沿走，少挡托盘里的字
  const over = [[SRC0 + RW - 0.3, YP + BH, OZ], [SRC0 + RW + 0.3, OY, OZ], [WRX - 0.9, OY, OZ], [WRX - 0.05, 0.42, OZ]];
  bar(bigG, over[0], over[1], CALL); bar(bigG, over[1], over[2], CALL); bar(bigG, over[2], over[3], CALL);
  { const hg = new T.ConeGeometry(0.2, 0.4, 14); hg.rotateZ(-Math.PI / 2);
    const head = put(bigG, K.solid(hg, CALL, { edges: false }), ...over[3]);
    head.quaternion.setFromUnitVectors(VX, dir.set(over[3][0] - over[2][0], over[3][1] - over[2][1], 0).normalize()); }
  // 前排结果牌
  const RA = {
    cs7: [['copy_size = min(7, 65536 − 0) = 7', '缓冲空着 65536 字节，7 个全放得下'], 6.6, -6.4, CALL2],
    ws0: [['write_size = 7 − 7 = 0', '没有剩下的 → Append 直接返回'], 6.0, -6.4, CALL2],
    cs35: [['第二次 Append：copy_size = 35', 'write_size = 0 → 也直接返回'], 6.0, -6.4, CALL2],
    size42: [['WriteUnbuffered(buf_, pos_)', 'data = buf_，size = 42'], 5.6, -3.3, CALL2],
    wr42: [['write_result = 42', '系统一次全收下了'], 4.4, -0.1, CALL2],
    size0: [['size = 42 − 42 = 0', '不用再写 → 出循环'], 4.4, -3.3, CALL2],
    ret: [['没要求 sync：写日志到此结束', '什么时候写盘，由操作系统定'], 6.0, 2.6, CALL2],
    hypo: [['假设：这次写入要求 sync', '（示例里的三个 Put 都没要求）'], 6.0, -6.4, GOLD],
    nof: [['Sync 先再 FlushBuffer 一次', 'pos_ = 0，没有东西要写'], 5.6, 0.3, CALL2],
    fsok: [['fdatasync(fd_) 返回 0', '盘确认写好，Sync 才返回'], 5.2, 6.4, CALL2],
    hypo2: [['假设：一次 Append 交来 200000 字节', '（缓冲是空的，pos_ = 0）'], 6.6, -6.4, GOLD],
    big: [['还剩 134464 字节 ≥ 65536', '不进 buf_，直接 ::write'], 5.6, 1.2, CALL2],
  };
  const resA = {};
  for (const k of Object.keys(RA)) resA[k] = put(A, plate(RA[k][0], RA[k][1], RD, RA[k][3]), RA[k][2], FT, ZR);

  // ═════════ 乙：一件活怎么交到后台线程手里 ═════════
  const YI = FT + 0.1, YQ = YI + 0.14;                        // Env 台面、料架面
  const CX = -8.4, GX = 8.5;                                  // 调用方一侧、后台线程一侧的中线
  const LKZ = -3.72, QZ = 0.55, QS = 2.3;                     // 挂锁的 z；料架的 z、一格的宽
  put(B, K.box(13.2, 0.1, 6.4, color, 0.15), 0, FT, -0.95);
  put(B, K.silk('PosixEnv 里面', 2.3, 0.6), -5.3, YI + 0.012, 1.85);
  // 挂锁：held 时锁梁落下、锁身染成拿锁线程的颜色
  function padlock(parent, x, y, z) {
    const g = put(parent, new T.Group(), x, y, z), body = K.box(1.1, 0.62, 0.5, STEEL, 0.08);
    const shackle = K.solid(new T.TorusGeometry(0.3, 0.075, 8, 20, Math.PI), K.shade(STEEL, 0.6), { edges: false });
    g.add(body, shackle);
    shackle.position.y = 0.58;
    return { body, shackle };
  }
  const HOLD = { none: STEEL, caller: CALL, bg: BGC };
  // Env 自己的锁
  const envLock = padlock(B, 0, YI, LKZ);
  put(B, plate(['Env 自己的锁', 'background_work_mutex_'], 4.4, 1.26, INK), 0, YI, -2.67);
  const envHolder = pick(B, 0, YI, -1.72, {
    none: plate('没人拿着', 4.4, 0.64, PALE, { ink: STEEL }),
    caller: plate('调用方线程拿着', 4.4, 0.64, CALL),
    bg: plate('后台线程拿着', 4.4, 0.64, BGC),
  });
  // 标志 started_background_thread_
  put(B, plate('started_background_thread_', 5.0, 0.64, INK), -4.05, YI, -3.65);
  const FTX = -3.35;
  const flagF = put(B, duo('false', 1.8, 0.64, PALE, GOLD, { inkOff: STEEL }), FTX - 1.9, YI, -2.97);
  const flagT = put(B, duo('true', 1.8, 0.64, PALE, GOLD, { inkOff: STEEL }), FTX, YI, -2.97);
  // 条件变量
  const cvPlate = put(B, duo(['条件变量：等活的地方', 'background_work_cv_'], 4.0, 1.26, INK, GOLD), 4.4, YI, -3.3);
  // 工作队列
  put(B, K.box(8.0, 0.14, 1.7, DARK, 0.06), 0, YI, QZ);
  put(B, plate('队尾', 0.56, 1.5, INK, { rot: true, h: 0.05 }), -3.68, YQ, QZ);
  put(B, plate('队首', 0.56, 1.5, INK, { rot: true, h: 0.05 }), 3.68, YQ, QZ);
  for (const i of [-1, 0, 1]) put(B, K.box(QS - 0.12, 0.07, 1.44, PAPER, 0.05, { opacity: 0.45 }), i * QS, YQ, QZ);
  put(B, plate('background_work_queue_', 4.6, 0.64, INK), 0, YI, 1.8);
  // 调用方一侧：DBImpl 的大锁、要派的活
  const dbLock = padlock(B, CX, FT, LKZ);
  put(B, plate(['DBImpl 的大锁', 'mutex_'], 3.0, 1.26, INK), CX, FT, -2.67);
  const dbHolder = pick(B, CX, FT, -1.72, {
    none: plate('Env 不碰这把锁', 3.0, 0.64, PALE, { ink: STEEL }),
    caller: plate('调用方线程拿着', 3.0, 0.64, CALL),
    bg: plate('后台线程来拿', 3.0, 0.64, BGC),
  });
  const CCZ = 1.35, BCZ = 0.45;                               // 两张“活”的卡片：标题在靠里一头，活放在靠外一头
  put(B, K.box(2.5, 0.05, 2.3, CALL, 0.08), CX, FT, CCZ);
  put(B, K.silk('要派的一件活', 2.3, 0.56, { ink: '#ffffff' }), CX, FT + 0.062, CCZ - 0.85);
  // 后台线程一侧：状态牌（当前那块亮蓝）、取出来的活
  put(B, plate('后台线程此刻', 3.2, 0.62, INK), GX, FT, -3.75);
  const BGS = { none: '还没创建', blocked: '在等锁', awake: '醒着', asleep: '睡着，等信号' };
  const bgState = {};
  Object.keys(BGS).forEach((k, i) => { bgState[k] = put(B, duo(BGS[k], 3.2, 0.62, PALE, BGC, { inkOff: STEEL }), GX, FT, -3.13 + i * 0.62); });
  const BVX = 5.4;
  put(B, K.box(2.5, 0.05, 2.3, BGC, 0.08), BVX, YI, BCZ);
  put(B, K.silk('取出的这件活', 2.3, 0.56, { ink: '#ffffff' }), BVX, YI + 0.062, BCZ - 0.85);
  // 小人
  const SPOT = { home: [CX - 1.0, -0.3], lock: [-2.9, -0.95], bgHome: [GX, 0.3], bgLock: [3.5, -0.9], bgSleep: [6.0, -1.3] };
  const callerP = put(B, pawn(CALL), 0, 0, 0), bgP = put(B, pawn(BGC), 0, 0, 0);
  const bgGhost = put(B, pawn(BGC, 0.4), SPOT.bgHome[0], FT, SPOT.bgHome[1]);
  // 一件活：金 = 函数指针，白 = 参数
  const item = put(B, new T.Group(), 0, 0, 0);
  item.add(K.at(plate('函数 BGWork', 2.1, 0.64, GOLD, { h: 0.24 }), 0, 0, -0.33), K.at(plate('参数 this', 2.1, 0.64, PAPER, { h: 0.18 }), 0, 0, 0.33));
  const ISPOT = { hand: [CX, FT + 0.05, CCZ + 0.4], queue: [QS, YQ + 0.07, QZ], vars: [BVX, YI + 0.05, BCZ + 0.4], exit: [GX, FT, 1.7] };
  // 前排结果牌
  const RB = {
    call: [['调用方线程调', 'Schedule(&DBImpl::BGWork, this)'], 6.4, -6.8, CALL2],
    made: [['建好一个线程，随即 detach', '标志已是 true，以后不会再建'], 6.0, -3.2, CALL2],
    sig: [['Signal()：叫醒一个在等的线程', '这一次其实没人在等'], 6.0, 3.0, CALL2],
    ret: [['放锁，Schedule 返回', '调用方不等这件活做完'], 5.2, -7.4, CALL2],
    chk: [['queue_.empty() 是 false', '有活 → 不用睡'], 5.0, 3.0, BG2],
    vars: [['background_work_function', 'background_work_arg'], 5.0, BVX, BG2],
    out: [['锁已经放开', '这才调用 function(arg)'], 5.0, 7.4, BG2],
    bgcall: [['BGWork(this)', '→ DBImpl::BackgroundCall()'], 5.4, 7.2, BG2],
    sleep: [['queue_.empty() 是 true', 'Wait()：睡下，并把锁让出来'], 5.6, 5.4, BG2],
  };
  const resB = {};
  for (const k of Object.keys(RB)) resB[k] = put(B, plate(RB[k][0], RB[k][1], RD, RB[k][3]), RB[k][2], FT, ZR);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   scene 'io' | 'bg'   演哪件事（默认 'io'）          show [键]   前排亮哪几块结果牌
  //   甲：hdr / pay 'src' | 'buf' | 'pc' | 'disk' | 'none'   头 / 批次那块字节此刻在哪（默认 'src'）
  //       lift 1 头被拿起来   ghost 1 buf_ 里留着已交出去的虚影   pos 0 | 7 | 42   pos_ 的值
  //       data 字节偏移   data 舌片指在哪（缺省 = 不显示）   wr / fs 1   ::write / fdatasync 正在执行
  //       lit 'buf' | 'pc' | 'disk'   数据最远到了哪（那块位置牌亮金色）   big 1   大块写入那幅画
  //   乙：caller 'home' | 'lock'   调用方小人站哪        bgp 'bgLock' | 'bgSleep' | 'bgHome'   后台小人站哪（缺省 = 还没创建）
  //       bgs 'none' | 'blocked' | 'awake' | 'asleep'   后台线程状态牌
  //       lock / dbmu 'caller' | 'bg'   Env 的锁 / DBImpl 的大锁被谁拿着（缺省 = 没人 / 此刻不相干，锁梁不抬）
  //       started 1   标志已是 true      sig 1   条件变量刚发过信号
  //       item 'hand' | 'queue' | 'vars' | 'exit'   那件活在哪（缺省 = 不显示）
  const MOVERS = [['hs', ['hx', 'hy']], ['ps', ['px', 'py']], ['ds', ['dx']], ['bs', ['bx', 'bz']], ['is', ['ix', 'iy', 'iz']]];
  function pose(s) {
    const n = {}, hp = s.hdr || 'src', pp = s.pay || 'src';
    n.hs = hp === 'none' ? 0 : 1; n.hx = (X0[hp] ?? SRC0) + HW / 2; n.hy = (Y0[hp] ?? YP) + (s.lift ? 0.3 : 0);
    n.ps = pp === 'none' ? 0 : 1; n.px = (X0[pp] ?? SRC0) + HW + PW / 2; n.py = Y0[pp] ?? YP;
    n.gh = s.ghost ? 1 : 0; n.fx = BUF0 + (s.pos || 0) * U; n.big = s.big ? 1 : 0;
    n.ds = s.data != null ? 1 : 0; n.dx = BUF0 + (s.data || 0) * U;
    [n.cx, n.cz] = SPOT[s.caller || 'home'];
    n.bs = s.bgp ? 1 : 0; [n.bx, n.bz] = SPOT[s.bgp || 'bgHome'];
    n.is = s.item ? 1 : 0; [n.ix, n.iy, n.iz] = ISPOT[s.item || 'hand'];
    n.eo = s.lock ? 0 : 1;                                    // Env 那把挂锁的锁梁：1 = 抬起（没人拿）
    return { n, d: { io: (s.scene || 'io') === 'io', pos: s.pos || 0, show: new Set(s.show || []), lit: s.lit || null, wr: !!s.wr, fs: !!s.fs,
      lock: s.lock || 'none', dbmu: s.dbmu || 'none', started: !!s.started, sig: !!s.sig, bgs: s.bgs || 'none' } };
  }
  function shackle(l, open) { l.shackle.position.set(0.14 * open, 0.58 + 0.26 * open, 0); }
  function apply({ n, d }) {
    A.visible = d.io; B.visible = !d.io;
    hdr.position.set(n.hx, n.hy, ZT); vis(hdr, n.hs);
    pay.position.set(n.px, n.py, ZT); vis(pay, n.ps);
    vis(ghosts, n.gh); vis(bigG, n.big);
    posG.position.x = n.fx; posText(String(d.pos));
    dataTag.position.x = n.dx; vis(dataTag, n.ds);
    wrStrip.userData.lit(d.wr); fsStrip.userData.lit(d.fs);
    for (const k of Object.keys(zone)) zone[k].userData.lit(d.lit === k);
    for (const k of Object.keys(resA)) resA[k].visible = d.show.has(k);
    for (const k of Object.keys(resB)) resB[k].visible = d.show.has(k);
    callerP.position.set(n.cx, n.cx > -6.6 ? YI : FT, n.cz);
    bgP.position.set(n.bx, n.bx < 6.6 ? YI : FT, n.bz); vis(bgP, n.bs); vis(bgGhost, 1 - n.bs);
    item.position.set(n.ix, n.iy, n.iz); vis(item, n.is);
    shackle(envLock, n.eo);
    K.paint(envLock.body, HOLD[d.lock]); K.paint(dbLock.body, HOLD[d.dbmu]);
    envHolder(d.lock); dbHolder(d.dbmu);
    flagF.userData.lit(!d.started); flagT.userData.lit(d.started);
    cvPlate.userData.lit(d.sig);
    for (const k of Object.keys(bgState)) bgState[k].userData.lit(d.bgs === k);
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate || to.d.io !== cur.d.io) { cur = to; return apply(to); }   // 换景不做过渡
    for (const [flag, keys] of MOVERS) for (const k of keys) {   // 刚出现的东西直接出现在目的地，消失的东西原地消失
      if (from[flag] < 0.02) from[k] = to.n[k];
      else if (to.n[flag] < 0.02) to.n[k] = from[k];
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
  const onBlock = (place, off) => [X0[place] + off * U, Y0[place] + BH + 0.05, ZT];
  const posAt = (v) => [BUF0 + v * U, FT + 0.12, ZT + TD / 2 + 0.7], resAt = (R, k) => [R[k][2], FT + 0.1, ZR];
  const zoneAt = (k) => [zone[k].position.x, FT + 0.1, ZL];
  const BUF = { hdr: 'buf', pay: 'buf', pos: 42, lit: 'buf' }, PC = { hdr: 'pc', pay: 'pc', pos: 0, lit: 'pc' };
  const S1 = { scene: 'bg', dbmu: 'caller', item: 'hand' };                               // 调用方进 Schedule 之前
  const S2 = { ...S1, caller: 'lock', lock: 'caller', started: 1, bgp: 'bgLock', bgs: 'blocked' };   // 线程建好之后、放锁之前
  const S3 = { scene: 'bg', started: 1, bgp: 'bgLock', bgs: 'awake' };                    // 后台线程接手之后
  const steps = [
    { title: '交来 7 字节的头：能拷多少',
      text: '日志模块把一条记录分两次交给文件对象，先是 7 字节的头。PosixWritableFile::Append 并不马上找操作系统，而是先算这次能往自己的缓冲 buf_ 里拷多少：缓冲一共 65536 字节，pos_ 记着已经用到哪，现在是 0，所以 7 个字节全放得下。',
      code: ['util/env_posix.cc', 293, 298],
      state: { lift: 1, show: ['cs7'] },
      notes: [
        { at: [TXM + 0.6, YP + 0.05, ZT], title: 'buf_：64KB 的缓冲', text: '每个打开着的可写文件自带一块 65536 字节的缓冲。托盘没按比例画：这条 42 字节的记录其实只占它的万分之六，中间的折断线就是这个意思。' },
        { at: posAt(0), title: 'pos_：攒到哪了', text: 'buf_ 里从开头到 pos_ 之前，是攒着还没交出去的字节。墨色隔板就立在 pos_ 的位置上。' },
        { at: [SRC0 + HW / 2, YP + 0.3 + BH + 0.05, ZT], title: '7 字节的头', text: '校验和 4 字节 + 长度 2 字节 + 类型 1 字节，日志模块已经填好。' },
      ] },
    { title: '头拷进 buf_，pos_ 到 7',
      text: 'memcpy 把这 7 个字节拷到 buf_ 里 pos_ 指的地方，pos_ 往后移 7。要写的已经一个不剩（write_size 减到 0），Append 直接返回。注意此刻一个字节都还没交给操作系统，文件一点没变。',
      code: ['util/env_posix.cc', 299, 305],
      state: { hdr: 'buf', pos: 7, lit: 'buf', show: ['ws0'] },
      notes: [
        { at: onBlock('buf', 3.5), title: '只是进程里的一次拷贝', text: '没有系统调用，所以很快。代价是：这时进程一崩，这 7 个字节就没了。' },
        { at: posAt(7), title: 'pos_ = 7', text: '隔板跟着往后挪了 7 个字节。' },
      ] },
    { title: '数据 35 字节照样拷进来',
      text: '日志模块紧接着第二次调 Append，交来记录的数据部分：合并后的批次，35 字节（12 字节的批次头，加 kiwi、fig、lime 三条各 8、7、8 字节）。走的还是刚才那几行：35 比剩下的空位小得多，全拷进 buf_，pos_ 从 7 移到 42，返回。',
      code: ['db/log_writer.cc', 99, 101],
      state: { ...BUF, show: ['cs35'] },
      notes: [
        { at: onBlock('buf', 24), title: '整条记录都在缓冲里', text: '7 + 35 = 42 个字节，头和数据挨着放，仍然没有出进程。' },
        { at: posAt(42), title: 'pos_ = 42', text: '两次 Append 之后攒了 42 个字节，等着一起交出去。' },
      ] },
    { title: 'Flush：把缓冲交出去',
      text: '日志模块每写完一条记录都调一次 Flush（db/log_writer.cc 第 103 行）。Flush 就是 FlushBuffer：把 buf_ 里攒着的 pos_ 个字节整个交给 WriteUnbuffered。后者有两个参数当局部变量用：data 指着还没写出去的第一个字节，size 是还剩多少，现在是 42。',
      code: ['util/env_posix.cc', 354, 355],
      state: { ...BUF, data: 0, show: ['size42'] },
      notes: [
        { at: [BUF0 + 0.24, DTY + 0.1, DTZ], title: 'data：从哪写起', text: '橙色舌片。现在指着 buf_ 的开头，也就是头的第一个字节。' },
        { at: resAt(RA, 'size42'), title: 'size = 42', text: '还要写出去的字节数，就是 pos_ 的值。' },
      ] },
    { title: '::write：交给操作系统',
      text: 'WriteUnbuffered 调系统调用 ::write(fd_, data, 42)：请操作系统把 data 起的 42 个字节接着写进 fd_ 这个文件（000041.log）。这次系统一口气全收下，返回 42。字节现在进了操作系统的页缓存——那是系统的内存，还不是盘。',
      code: ['util/env_posix.cc', 360, 362],
      state: { hdr: 'pc', pay: 'pc', ghost: 1, pos: 42, data: 0, wr: 1, lit: 'pc', show: ['wr42'] },
      notes: [
        { at: [WRX, FT + 0.1, ZT + 0.75], title: '第一次出进程', text: '整条流水线上，到这一步才第一次找操作系统。之前的两次 Append 都只是内存拷贝。' },
        { at: [FDX, FT + 0.1, FDZ], title: 'fd_：文件描述符', text: '打开 000041.log 时操作系统给的一个整数，之后每次系统调用都靠它指明是哪个文件。' },
        { at: [BUF0 + HW + PW / 2, YP + BH + 0.03, ZT], title: 'buf_ 里那份还在', text: '系统拿走的是副本。缓冲里这些旧字节要等 pos_ 归零才算作废，所以画成半透明。' },
      ] },
    { title: '写完：出循环，pos_ 归零',
      text: '::write 可能只写了一部分，也可能被信号打断，所以外面套着一个循环：返回负数而错误是 EINTR，就原样重试；否则 data 往后移、size 减掉写出去的字节数，没减到 0 就接着写。这次 42 − 42 = 0，一圈就出循环。回到 FlushBuffer，把 pos_ 置 0：缓冲腾空，下一条记录从头放。',
      code: ['util/env_posix.cc', 363, 372],
      state: { ...PC, data: 42, show: ['size0'] },
      notes: [
        { at: [BUF0 + 42 * U + 0.24, DTY + 0.1, DTZ], title: 'data 前移了 42', text: '要是系统只收下一部分，data 就停在半路，下一圈从这里接着写。' },
        { at: posAt(0), title: 'pos_ = 0', text: '第 356 行。buf_ 里的旧字节不用擦，下次直接盖掉。' },
        { at: resAt(RA, 'size0'), title: 'EINTR 就重试', text: '系统调用被信号打断时什么都没写，不算错误，再调一次就行。别的错误才返回失败。' },
      ] },
    { title: '此刻数据在哪：页缓存',
      text: '示例里的三个 Put 都没要求 sync，所以日志到这里就算写完，接下来去写内存表。此刻这 42 个字节在操作系统的页缓存里：LevelDB 进程哪怕马上崩溃，系统照样会把它们写进盘，不丢；可要是整台机器掉电，页缓存跟着没了，这条记录就可能丢。',
      code: ['include/leveldb/options.h', 176, 179],
      state: { ...PC, show: ['ret'] },
      notes: [
        { at: zoneAt('pc'), title: '数据停在这', text: '不要求 sync 的写入，保障和直接调 write() 一样：扛得住进程崩溃，扛不住掉电。' },
        { at: [DKX, YD + 0.05, ZT], title: '盘上还没有', text: '什么时候真正写盘由操作系统决定，LevelDB 不等。' },
      ] },
    { title: '假设要求 sync：调 Sync',
      text: '换个情形：假如这次写入带了 sync = true（示例里没有，这是假设）。那么日志记录写完后，DBImpl 会多调一步 logfile_->Sync()（db/db_impl.cc 第 1238–1239 行）。Sync 开头有一步只对账本文件生效，日志文件跳过；接着确保缓冲里没有剩货：再 FlushBuffer 一次——刚才已经 Flush 过，pos_ 是 0，没有东西可写。然后才是关键的 SyncFd。',
      code: ['util/env_posix.cc', 345, 350],
      state: { ...PC, show: ['hypo', 'nof'] },
      notes: [
        { at: resAt(RA, 'hypo'), title: '这是假设', text: '示例里的三个 Put 都没要求 sync。这一步和下一步演的是“如果要求了”会多做什么。' },
        { at: posAt(0), title: '缓冲是空的', text: '如果调 Sync 之前没有 Flush 过，攒着的字节会在这里先写出去，保证 sync 的是全部数据。' },
      ] },
    { title: 'fdatasync：等盘确认',
      text: 'SyncFd 调 fdatasync(fd_)（没有 fdatasync 的系统用 fsync，macOS 上先试 F_FULLFSYNC）。它要求操作系统把这个文件在页缓存里的数据真正写到盘上，而且一直等到写好才返回。这一等比内存拷贝慢得多，options.h 里也写明 sync 的写入更慢；换来的是掉电也不丢。',
      code: ['util/env_posix.cc', 408, 415],
      state: { hdr: 'disk', pay: 'disk', pos: 0, fs: 1, lit: 'disk', show: ['hypo', 'fsok'] },
      notes: [
        { at: [FSX, FT + 0.1, ZT + 0.75], title: '等在这一步', text: '调用方线程停在这个系统调用里，直到操作系统说写好了。' },
        { at: zoneAt('disk'), title: '到盘上了', text: '要求 sync 的写入，保障等于 write() 之后再 fsync()：机器掉电也不丢。' },
      ] },
    { title: '大块写入：绕过缓冲',
      text: '再假设一次 Append 交来 200000 字节，这时缓冲是空的。先拷 65536 字节把 buf_ 填满，FlushBuffer 整个写出去；还剩 134464 字节，不少于一个缓冲的大小，就不再往 buf_ 里倒一遍，直接拿调用方的那块内存去 ::write。要是剩下的不到 65536 字节，才会放进 buf_ 等下次。',
      code: ['util/env_posix.cc', 307, 319],
      state: { hdr: 'none', pay: 'none', big: 1, pos: 0, wr: 1, lit: 'pc', show: ['hypo2', 'big'] },
      notes: [
        { at: [TXM + 0.05, YP + BH + 0.03, ZT - 0.4], title: '前 65536 字节', text: '先把缓冲填满，再整个写出去。画成半透明：它们已经交出去了，pos_ 又回到 0。' },
        { at: [(over[1][0] + over[2][0]) / 2, OY + 0.08, OZ], title: '剩下的直接写', text: '橙色这条路从调用方的内存直通 ::write，从 buf_ 上面跨过去，省掉一次内存拷贝。' },
        { at: [PC0 + B1 + (RW - B1) / 2, YP + BH + 0.05, ZT], title: '134464 字节', text: '200000 − 65536。它们一个字节都没在 buf_ 里停过。' },
      ] },
    { title: '内存表满了：要派一件活',
      text: '第二件事。调用方线程写入时发现内存表满了：它把旧表冻结、换上新表（这时它正拿着 DBImpl 的大锁 mutex_），然后得找人把冻结的表刷到盘上。它不自己干，而是调 env_->Schedule(&DBImpl::BGWork, this)。交出去的就是一对东西：一个函数指针，一个参数。',
      code: ['db/db_impl.cc', 676, 681],
      state: { ...S1, show: ['call'] },
      notes: [
        { at: [CX, FT + 0.3, CCZ + 0.4], title: '一件活 = 函数 + 参数', text: '金色是要调的函数 DBImpl::BGWork，白色是调它时传的参数：这个 DBImpl 对象自己的地址。' },
        { at: [CX, FT + 0.1, -1.72], title: 'DBImpl 的大锁', text: '保护数据库自己的状态。调用方调 Schedule 的时候一直拿着它。' },
        { at: [GX, FT + 0.1, -3.13], title: '后台线程还不存在', text: 'Env 要等第一次有人派活才建它。半透明的小人是“还没有”。' },
      ] },
    { title: '先拿 Env 自己的锁',
      text: 'Schedule 进门第一件事是锁上 background_work_mutex_。这是 Env 自己的一把锁，只保护台子上这三样：“建过线程没有”的标志、条件变量、工作队列。它和 DBImpl 的大锁是两把不同的锁——此刻调用方两把都拿着。',
      code: ['util/env_posix.cc', 814, 817],
      state: { ...S1, caller: 'lock', lock: 'caller', show: ['call'] },
      notes: [
        { at: [0, YI + 0.1, -1.72], title: 'Env 的锁：调用方拿着', text: '锁梁落下，锁身染成橙色。接下来几步改标志、发信号、放队列，都在这把锁里做。' },
        { at: [CX, FT + 0.75, LKZ], title: '另一把锁', text: 'DBImpl 的 mutex_ 管数据库的状态，Env 的代码从头到尾不碰它。' },
      ] },
    { title: '后台线程还没有：建一个',
      text: '看标志 started_background_thread_：false，后台线程还没建过。于是把标志改成 true，建一个新线程去跑 BackgroundThreadMain，然后 detach（放手让它自己跑，以后不等它结束）。标志再也不会改回 false，所以 Schedule 用的后台线程一共只有这一个。新线程一跑起来就去拿 Env 的锁，被调用方挡在外面。',
      code: ['util/env_posix.cc', 819, 824],
      state: { ...S2, show: ['made'] },
      notes: [
        { at: [FTX, YI + 0.1, -2.97], title: '标志改成 true', text: '下一次再有人调 Schedule，看到 true 就跳过这一段。' },
        { at: [SPOT.bgLock[0], YI + 1.25, SPOT.bgLock[1]], title: '新线程：在等锁', text: '它的主循环第一行就是拿这把锁，而锁还在调用方手里。' },
      ] },
    { title: '队列是空的：发一个信号',
      text: '队列此刻是空的，后台线程有可能正睡在条件变量上等活，所以发一个 Signal 叫醒它。这一次其实没人在等（新线程还卡在拿锁上），信号落空，不要紧：后台线程睡之前一定先在锁里看一眼队列，而活马上就在同一把锁里放进去，漏不掉。队列不空时不用发：那说明后台线程手头有活，没在睡。',
      code: ['util/env_posix.cc', 826, 829],
      state: { ...S2, sig: 1, show: ['sig'] },
      notes: [
        { at: [4.4, YI + 0.1, -3.3], title: '发了信号', text: '亮金色表示刚 Signal 过。它只叫醒正睡在这个条件变量上的线程；没人睡，就什么也不发生。' },
        { at: [0, YQ + 0.1, QZ], title: '队列是空的', text: '三个空格。画 3 格只是为了画得下，真实的队列没有长度上限。' },
      ] },
    { title: '活进队列，放锁，返回',
      text: '把“函数指针 + 参数”这一对构造成一个 BackgroundWorkItem，放到 background_work_queue_ 的队尾（队里只有它，所以它同时也是队首）。然后放开 Env 的锁，Schedule 返回。调用方不等这件活做完，回去接着写它的数据：刷盘可能要很久，等不起。',
      code: ['util/env_posix.cc', 831, 833],
      state: { ...S1, item: 'queue', started: 1, bgp: 'bgLock', bgs: 'blocked', show: ['ret'] },
      notes: [
        { at: [QS, YQ + 0.36, QZ], title: '进了队列', text: '这一对一旦构造出来就不再改，所以两个线程先后碰它不需要别的保护。' },
        { at: [0, YI + 0.1, -1.72], title: '锁放开了', text: '锁梁抬起。等在旁边的后台线程马上就能拿到。' },
        { at: [SPOT.home[0], FT + 1.25, SPOT.home[1]], title: '调用方走了', text: '它回 DBImpl 接着干自己的事，DBImpl 的大锁还在它手里。' },
      ] },
    { title: '后台线程拿到锁，看队列',
      text: '锁一放开，后台线程拿到了。它的主循环每一圈都是：拿锁，然后看队列——空就在条件变量上睡（Wait 睡下的同时把锁让出来，醒来时重新拿回），而且是 while：醒来再看一遍，仍然空就接着睡。这一次队列里有活，一次都不用睡。',
      code: ['util/env_posix.cc', 835, 842],
      state: { ...S3, lock: 'bg', item: 'queue', show: ['chk'] },
      notes: [
        { at: [0, YI + 0.1, -1.72], title: 'Env 的锁：后台线程拿着', text: '锁身染成蓝色。看队列、取活都必须在锁里做。' },
        { at: [GX, FT + 0.1, -1.89], title: '醒着', text: '状态牌从“在等锁”换到“醒着”。' },
      ] },
    { title: '取出队首这一对，弹出',
      text: '把队首那件活的两个字段拷进自己的局部变量 background_work_function 和 background_work_arg，然后把它从队列里弹出。必须先拷出来：弹出之后队列里那一项就没了。到这里队列又空了，锁还在后台线程手里。',
      code: ['util/env_posix.cc', 844, 847],
      state: { ...S3, lock: 'bg', item: 'vars', show: ['vars'] },
      notes: [
        { at: [BVX, YI + 0.32, BCZ + 0.4], title: '到了后台线程手里', text: '金色那块就是 background_work_function，白色那块是 background_work_arg。' },
        { at: [QS, YQ + 0.1, QZ], title: '队首空了', text: 'pop 之后队列回到空的状态。' },
      ] },
    { title: '先放锁，再调用',
      text: '先放开 Env 的锁，再调用 background_work_function(background_work_arg)。顺序很要紧：这件活是刷盘，可能跑很久；要是拿着锁去跑，这期间谁调 Schedule 都会卡在第一行拿不到锁，派活的人就被干活的人挡住了。这把锁只保护队列，取完就该放。',
      code: ['util/env_posix.cc', 849, 850],
      state: { ...S3, bgp: 'bgHome', item: 'exit', show: ['out'] },
      notes: [
        { at: [0, YI + 0.1, -1.72], title: '锁已经放开', text: '别的线程现在随时可以进 Schedule 往队列里放新的活。' },
        { at: [GX, FT + 0.3, 1.7], title: '在锁外面跑', text: '后台线程带着这一对离开 Env 的台子，去执行它。' },
      ] },
    { title: '被调的函数回到 DBImpl',
      text: '那个函数指针指向 DBImpl::BGWork，参数就是当初传的 this。BGWork 只做一件事：把 void* 转回 DBImpl*，调它的 BackgroundCall。BackgroundCall 进门先拿 DBImpl 的大锁 mutex_，然后才去刷盘。从这里起就回到 DBImpl 了；Env 只负责“换一个线程来调这个函数”。',
      code: ['db/db_impl.cc', 685, 690],
      state: { ...S3, bgp: 'bgHome', item: 'exit', dbmu: 'bg', show: ['bgcall'] },
      notes: [
        { at: [CX, FT + 0.1, -1.72], title: '这才轮到大锁', text: '后台线程是在 DBImpl 的代码里拿 mutex_ 的（调用方若还没放，它就等一会儿）。这时 Env 的锁早已放开。' },
        { at: resAt(RB, 'bgcall'), title: '回到 DBImpl', text: '函数指针 + void* 参数是 C 的老办法：Env 不需要认识 DBImpl，也能替它在另一个线程里调用。' },
      ] },
    { title: '干完回来：队列空就睡',
      text: '活干完，函数返回，后台线程回到循环开头：拿锁，看队列。假设这期间没人再派活，队列是空的，它就调 Wait 睡在条件变量上，同时把锁让出来。下一次有人调 Schedule，看到队列是空的，发出的 Signal 叫醒的就是它。这个循环没有出口，线程一直活着。',
      code: ['util/env_posix.cc', 836, 842],
      state: { scene: 'bg', started: 1, bgp: 'bgSleep', bgs: 'asleep', show: ['sleep'] },
      notes: [
        { at: [SPOT.bgSleep[0], YI + 1.25, SPOT.bgSleep[1]], title: '睡在条件变量上', text: '睡着的线程不占 CPU。第 14 步那个 Signal 就是为这种时候准备的。' },
        { at: [0, YI + 0.1, -1.72], title: '锁让出来了', text: 'Wait 睡下时自动放锁，否则别人永远没法往队列里放活，它也就永远等不到。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 2.2,
    title: '字节怎么落盘，活怎么派给后台',
    intro: '两件事先后演。先看那条日志记录（7 字节的头 + 35 字节的批次，写往 000041.log）怎么一站站到磁盘：缓冲里 → 页缓存里 → 盘上。再看内存表写满时，刷盘这件活怎么交到后台线程手里。橙色是调用方线程，蓝色是后台线程。',
    steps, set,
  };
}
