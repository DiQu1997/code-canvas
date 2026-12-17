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
// 两件事先后演，各占一整块场地（同一块地板，按状态里的 scene 换景；第 14 步是明说的换段）：
//
// 甲（scene 'io'）一条日志记录的字节怎么到磁盘。从左到右一条流水线，每一站靠里有一条印着名字的台沿：
//   来料台          日志模块要写的那条记录：头 7 字节 + 数据 35 字节                  db/log_writer.cc:99-101
//                   （35 = 批次头 12 + kiwi 8 + fig 7 + lime 8，db/write_batch.cc:27,100-102）
//   托盘 buf_       PosixWritableFile 的写缓冲 char buf_[65536]                      util/env_posix.cc:59,458
//   墨色隔板 + 墨牌  pos_：buf_ 里已经攒到哪                                          util/env_posix.cc:457,459
//   橙色小旗 data   WriteUnbuffered 的两个变量：从哪写起、还剩多少（size）             util/env_posix.cc:360,369-370
//   横条 ::write    系统调用，字节从进程进到操作系统的页缓存                           util/env_posix.cc:362
//   横条 fdatasync  系统调用，等操作系统把页缓存里的数据写到盘上                       util/env_posix.cc:409-411
//   墨色长牌 fd_    文件描述符，两个系统调用都靠它指明文件                             util/env_posix.cc:460
//   页缓存 / 盘     两个停靠的位置；各自“进程崩溃 / 机器掉电丢不丢”                   include/leveldb/options.h:171-184
//   半透明的字节块   留在原处的旧副本（每一站都是拷贝，原件不会消失）
//   没按比例：托盘折断线左边只是 buf_ 最前面的 42 个字节（放大了约一千倍），右边才是其余六万多字节。
//
// 乙（scene 'bg'）一件活怎么交到后台线程手里。左边一块台子是 DBImpl 那边，右边一块是 Env 里面：
//   挂锁 + 墨牌      两把锁各一把：DBImpl 的 mutex_（db/db_impl.cc:1212,1235,690）、
//                    Env 的 background_work_mutex_（util/env_posix.cc:768）；锁身染成拿锁线程的颜色
//   标志牌           started_background_thread_                                      util/env_posix.cc:770
//   条件变量牌       background_work_cv_，发信号的那一步亮橙色                        util/env_posix.cc:769
//   料架             background_work_queue_，左队尾右队首；画 3 格，实际没有上限       util/env_posix.cc:772
//   金 + 白一对      一件活 BackgroundWorkItem { function, arg }                      util/env_posix.cc:760-766
//   小人头顶的牌     这个线程此刻的状态（睡着 / 等哪把锁 / 拿着哪把锁 / 在干活）
//
// 数据：规程里的全局示例数据（这个进程早就刷过盘，后台线程已经建好、睡着）。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const T = K.THREE, group = new T.Group();
  const color = opts.color, CALL = opts.threads.caller, BGC = opts.threads.bg, INK = K.INK;
  const CALL2 = K.shade(CALL, 1.6), BG2 = K.shade(BGC, 1.6);
  const PALE = K.shade(color, 1.45), DARK = K.shade(color, 0.72), DISKC = K.shade(color, 0.5);
  const NAME = K.shade(color, 0.42);                          // 名字牌 / 变量牌的底色；墨色只留给判断牌
  const FLOOR = K.shade(color, 1.8), FLOOR_IF = K.shade(GOLD, 1.72);   // 平时的地板 / “这一步是假设”的地板
  const W = 21, D = 8.4, FT = 0.12;

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const silk = (...a) => { const m = K.silk(...a); m.renderOrder = 2; return m; };   // 字总是画在板子之后，板子调淡时才不会盖住字
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份；rot 时字沿 z 排
  function plate(lines, w, d, col, o = {}) {
    const g = new T.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(silk(t, (w - 0.06) / n, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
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
    const f = (key) => { for (const k of Object.keys(plates)) plates[k].visible = k === String(key); };
    f.g = g;
    return f;
  }
  // 整组调淡 / 恢复：k = 1 原样，k < 1 半透明
  function fade(g, k) {
    g.traverse((o) => {
      const m = o.material;
      if (!m) return;
      if (o.userData.op == null) { o.userData.op = m.opacity; o.userData.tr = m.transparent; }
      m.transparent = k < 0.99 || o.userData.tr;
      m.opacity = o.userData.op * k;
    });
  }
  // 线程小人，头顶一块两行的牌子：哪个线程、此刻什么状态
  const BUB = 1.5;
  function pawn(parent, col, name, states) {
    const g = put(parent, new T.Group(), 0, 0, 0);
    g.add(K.cyl(0.36, 0.75, col, { rTop: 0.16, seg: 20 }));
    g.add(K.at(K.solid(new T.SphereGeometry(0.27, 20, 12), col, { edges: false }), 0, 0.95, 0));
    const say = pick(g, 0.6, BUB, 0, Object.fromEntries(Object.keys(states).map((k) => [k, plate([name, states[k]], 3.2, 1.1, col, { h: 0.05, ink: '#ffffff' })])));
    return { g, say };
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

  const floor = K.box(W, FT, D, FLOOR, 0.2);
  group.add(floor);
  const A = put(group, new T.Group(), 0, 0, 0), B = put(group, new T.Group(), 0, 0, 0);
  // “假设”的横幅：纸白底、墨边，位置跟着这一步的镜头走
  const banner = put(group, new T.Group(), 0, FT, 0);
  banner.add(K.box(5.6, 0.06, 1.14, INK, 0.08));
  const bannerText = pick(banner, 0, 0.06, 0, {
    sync: plate('假设：这次写入要求了 sync', 5.4, 0.94, PAPER, { h: 0.05 }),
    big: plate('假设：一次交来 200000 字节', 5.4, 0.94, PAPER, { h: 0.05 }),
    first: plate('假设：这是进程第一次派活', 5.4, 0.94, PAPER, { h: 0.05 }),
  });

  // ═════════ 甲：字节怎么到磁盘 ═════════
  const ZT = -1.9, BD = 1.5, BH = 0.3, U = 3 / 35;            // 流水线的中线；字节块的深、高；一个字节画多宽
  const HW = 7 * U, PW = 35 * U, RW = HW + PW;                // 头 0.6、数据 3.0、一条记录 3.6
  const SRC0 = -10.15, BUF0 = -5.95, PC0 = 0.95, DK0 = 6.25;  // 四个位置上“第 0 个字节”的 x
  const YP = FT + 0.14, YD = FT + 0.45;                       // 垫板面、盘面的高度
  const X0 = { src: SRC0, buf: BUF0, pc: PC0, disk: DK0 }, Y0 = { src: YP, buf: YP, pc: YP, disk: YD };
  const TX0 = BUF0 - 0.15, TX1 = TX0 + 5.6, TD = BD + 0.2, TXM = (TX0 + TX1) / 2;   // 托盘
  const WRX = 0.2, FSX = 5.3, FDX = (WRX + FSX) / 2, FDZ = -0.42;                   // 两条系统调用横条、fd_ 长牌
  const DKX = DK0 + RW / 2, DKR = 2.05;
  const LZ0 = -4.1, LZ1 = ZT - TD / 2, LZ = (LZ0 + LZ1) / 2, LH = 0.5;              // 每一站靠里的那条名字台沿
  const ZV = 1.65, RD = 1.3, ZF = 3.4;                        // 判断牌 / 耐久牌那一排的 z、深；最前一排的 z
  const ledge = (parent, lines, x0, x1, col) => put(parent, plate(lines, x1 - x0, LZ1 - LZ0, col, { h: LH, r: 0.06 }), (x0 + x1) / 2, FT, LZ);

  // 来料台 + 调用方线程
  put(A, K.box(RW + 0.2, 0.14, TD, PALE, 0.06), SRC0 + RW / 2, FT, ZT);
  const srcName = pick(A, 0, 0, 0, {
    rec: ledge(A, ['日志模块交来的一条记录', '头 7 + 数据 35 = 42 字节'], SRC0 - 0.1, SRC0 + RW + 0.1, PALE),
    big: ledge(A, ['假设的一次 Append', '共 200000 字节'], SRC0 - 0.1, SRC0 + RW + 0.1, PALE),
  });
  const callerA = pawn(A, CALL, '调用方线程', { log: '正在写日志' });
  callerA.g.position.set(SRC0 + 0.3, FT, 3.4);
  callerA.say('log');
  // 托盘 buf_：三面有沿，朝 ::write 的一头敞着；折断线右边是其余六万多字节
  put(A, K.box(TX1 - TX0, 0.14, TD, color, 0.05), TXM, FT, ZT);
  put(A, K.box(TX1 - TX0, 0.22, 0.07, DARK, 0.02), TXM, YP, ZT + TD / 2 - 0.035);
  put(A, K.box(0.07, 0.22, TD, DARK, 0.02), TX0 + 0.035, YP, ZT);
  const BRK = BUF0 + RW + 0.22;
  for (const dx of [0, 0.16]) put(A, K.box(0.05, 0.03, BD + 0.1, INK, 0.01, { edges: false }), BRK + dx, YP, ZT).rotation.y = 0.3;
  put(A, silk('65536', 0.7, BD - 0.1, { rot: true }), TX1 - 0.5, YP + 0.012, ZT);
  ledge(A, ['buf_：64KB 的写缓冲', '折断线左边只是前 42 字节（放大画）'], TX0, TX1, color);
  // 两条系统调用 + 它们共用的 fd_ + 页缓存（第 5 步才用到，之前调淡）
  const st1 = put(A, new T.Group(), 0, 0, 0);
  const wrStrip = put(st1, duo('::write', 0.9, 2.2, STEEL, CALL, { rot: true }), WRX, FT, ZT);   // 亮橙色 = 这一步正在执行
  put(st1, K.box(RW + 0.2, 0.14, TD, STEEL, 0.06), PC0 + RW / 2, FT, ZT);
  ledge(st1, ['页缓存', '操作系统的内存'], PC0 - 0.1, PC0 + RW + 0.1, STEEL);
  put(st1, plate('fd_：000041.log 的文件描述符', FSX - WRX + 0.9, 0.64, NAME), FDX, FT, FDZ);
  // fdatasync + 盘（第 8 步才用到）
  const st2 = put(A, new T.Group(), 0, 0, 0);
  const fsStrip = put(st2, duo('fdatasync', 0.9, 2.2, STEEL, CALL, { rot: true }), FSX, FT, ZT);
  [DISKC, K.shade(DISKC, 0.75), DISKC].forEach((c, i) => put(st2, K.cyl(DKR - (i === 1 ? 0.06 : 0), 0.15, c, { seg: 48 }), DKX, FT + i * 0.15, ZT));
  put(st2, silk('盘 · 000041.log', 2.9, 0.62, { ink: '#ffffff' }), DKX, YD + 0.012, ZT + 1.33);
  // 三个位置各一块“丢不丢”的牌（第 8–10 步）；橙框框住数据此刻所在的那一块
  const durG = put(A, new T.Group(), 0, FT, ZV), DURX = { buf: TXM, pc: PC0 + RW / 2, disk: DKX };
  put(durG, plate(['在 buf_ 里：进程崩溃就丢', '机器掉电也丢'], 4.6, RD, PAPER), DURX.buf, 0, 0);
  put(durG, plate(['在页缓存里：进程崩溃不丢', '机器掉电可能丢'], 4.6, RD, PAPER), DURX.pc, 0, 0);
  put(durG, plate(['在盘上：进程崩溃不丢', '机器掉电也不丢'], 4.0, RD, PAPER), DURX.disk, 0, 0);
  const hereF = put(A, K.box(4.9, 0.05, RD + 0.3, CALL, 0.08), 0, FT, ZV);
  // 字节块：头（金）和数据（白），外加每一站留在原处的半透明旧副本
  const hdr = put(A, new T.Group(), 0, 0, ZT);
  hdr.add(K.box(HW - 0.04, BH, BD, GOLD, 0.04), K.at(silk('头 7 字节', HW, BD, { rot: true }), 0, BH + 0.012, 0));
  noShadow(hdr);
  const pay = put(A, plate(['数据 35 字节', 'kiwi · fig · lime'], PW - 0.04, BD, PAPER, { h: BH, r: 0.04 }), 0, 0, ZT);
  const ghost = (place, isHdr) => put(A, K.box((isHdr ? HW : PW) - 0.04, BH, BD, isHdr ? GOLD : PAPER, 0.04, { opacity: 0.4 }),
    X0[place] + (isHdr ? HW / 2 : HW + PW / 2), Y0[place], ZT);
  const gh = { srcH: ghost('src', 1), srcP: ghost('src', 0), bufH: ghost('buf', 1), bufP: ghost('buf', 0), pcH: ghost('pc', 1), pcP: ghost('pc', 0) };
  // pos_：托盘里一道墨色隔板 + 伸到前面的一块墨牌（牌子在隔板左边），写着当前的值
  const posG = put(A, new T.Group(), 0, 0, 0), ZE = ZT + TD / 2;
  put(posG, K.box(0.06, BH, TD + 0.06, INK, 0.01, { edges: false }), 0.03, YP, ZT);   // 不比字节块高，免得挡住它左边那块的字
  put(posG, K.box(0.1, 0.06, 0.4, INK, 0.01, { edges: false }), 0.03, FT, ZE + 0.2);
  const posText = pick(posG, -1.05, FT, ZE + 0.7, {
    0: plate('pos_ = 0', 2.1, 0.64, NAME), 7: plate('pos_ = 7', 2.1, 0.64, NAME), 42: plate('pos_ = 42', 2.1, 0.64, NAME),
    back: plate('pos_：65536 → 0', 3.0, 0.64, NAME),
  });
  posText.g.children[3].position.x = -0.45;
  // data / size：WriteUnbuffered 的两个变量，一面橙色小旗（牌子在旗杆右边、比 pos_ 的牌子靠外一排）
  const dataG = put(A, new T.Group(), 0, 0, 0);
  put(dataG, K.box(0.1, 0.06, 1.08, CALL, 0.01, { edges: false }), 0.1, FT, ZE + 0.54);
  const dataText = pick(dataG, 1.5, FT, ZE + 1.4, {
    42: plate('data，size = 42', 3.0, 0.64, CALL2), 0: plate('data，size = 0', 3.0, 0.64, CALL2),
  });
  // 大块写入（假设的另一次 Append）：来料分成先后两截
  const B1 = 65536 / 200000 * RW, B2 = RW - B1, OY = 0.45, OZ = ZT + TD / 2 + 0.3;   // 直写的那条路贴着托盘外沿绕过去，不压托盘里的字
  const big = {
    srcA: put(A, plate('65536', B1 - 0.04, BD, PAPER, { h: BH, r: 0.04, rot: true }), SRC0 + B1 / 2, YP, ZT),
    srcB: put(A, plate(['后面还有', '134464 字节'], B2 - 0.04, BD, PAPER, { h: BH, r: 0.04 }), SRC0 + B1 + B2 / 2, YP, ZT),
    srcAg: put(A, K.box(B1 - 0.04, BH, BD, PAPER, 0.04, { opacity: 0.4 }), SRC0 + B1 / 2, YP, ZT),
    srcBg: put(A, K.box(B2 - 0.04, BH, BD, PAPER, 0.04, { opacity: 0.4 }), SRC0 + B1 + B2 / 2, YP, ZT),
    buf: put(A, plate(['65536 字节：填满了整个 buf_', '已经整个写出去'], TX1 - TX0 - 0.3, BD, PAPER, { h: BH, r: 0.04, opacity: 0.45 }), TXM + 0.05, YP, ZT),
    pcA: put(A, plate('65536', B1 - 0.04, BD, PAPER, { h: BH, r: 0.04, rot: true }), PC0 + B1 / 2, YP, ZT),
    pcB: put(A, plate(['134464 字节', '没经过 buf_'], B2 - 0.04, BD, PAPER, { h: BH, r: 0.04 }), PC0 + B1 + B2 / 2, YP, ZT),
    arrow: put(A, new T.Group(), 0, 0, 0),
  };
  const over = [[SRC0 + RW - 0.3, YP + BH, ZT + 0.55], [SRC0 + RW + 0.35, OY, OZ], [WRX - 0.95, OY, OZ], [WRX - 0.05, 0.3, ZT + 0.6]];
  bar(big.arrow, over[0], over[1], CALL); bar(big.arrow, over[1], over[2], CALL); bar(big.arrow, over[2], over[3], CALL);
  { const hg = new T.ConeGeometry(0.2, 0.4, 14); hg.rotateZ(-Math.PI / 2);
    const head = put(big.arrow, K.solid(hg, CALL, { edges: false }), ...over[3]);
    head.quaternion.setFromUnitVectors(VX, dir.set(over[3][0] - over[2][0], over[3][1] - over[2][1], over[3][2] - over[2][2]).normalize()); }
  // 判断牌（墨色，“A 对 B → 结论”，只在自己那一步出现）：[两行字, 宽, x, z]
  const RA = {
    r1: [['7 对 空位 65536', '→ 全放得下：copy_size = 7'], 5.2, -6.4, ZV],
    r2: [['还剩 write_size = 0', '→ 没有剩的，Append 直接返回'], 5.6, -6.2, ZV],
    r3: [['35 对 空位 65529', '→ 全放得下，pos_ 到 42'], 5.0, -6.5, ZV],
    r5: [['要写 42，::write 返回 42', '→ 这一次全收下了'], 5.0, PC0 + RW / 2, ZV],
    r6: [['size：42 − 42 = 0', '→ 不用再写，出循环'], 4.4, -6.8, ZV],
    r8: [['要求 sync 了吗？没有', '→ 不等落盘，写日志到此返回'], 5.6, 2.6, ZF],
    r9: [['pos_ 对 0：缓冲是空的', '→ Sync 里再 Flush 一次也没东西写'], 6.4, -2.6, ZF],
    r10: [['fdatasync 返回 0', '→ 盘上写好了，Sync 才返回'], 5.4, 1.9, ZF],
    r11: [['200000 对 空位 65536', '→ 只拷得下 65536'], 4.6, -6.7, ZV],
    r12: [['还剩 134464，不是 0', '→ 先 FlushBuffer 把缓冲写出'], 5.4, -6.3, ZV],
    r13: [['134464 对 65536：不小于', '→ 不进 buf_，直接 ::write'], 5.4, -6.3, ZV],
  };
  const resA = {};
  for (const k of Object.keys(RA)) resA[k] = put(A, plate(RA[k][0], RA[k][1], RD, INK), RA[k][2], FT, RA[k][3]);

  // ═════════ 乙：一件活怎么交到后台线程手里 ═════════
  const YI = FT + 0.1, YQ = YI + 0.14;                        // 两块台面、料架面
  const DBX = -8.3, EX = 0.6, CVX = 8.2;                      // DBImpl 的锁、Env 的锁、条件变量各自的中线
  const LKZ = -3.7, LBZ = -2.67, HDZ = -1.72;                 // 挂锁、锁名牌、“谁拿着”牌的 z
  const QX = 3.2, QZ = 1.2, QS = 2.3, FLZ = -0.75;            // 料架的中心、一格的宽；标志那一排的 z
  const ZFB = 3.5;                                            // 乙里最前一排（台子外面的地板上）的 z
  const slabD = put(B, K.box(5.3, 0.1, 6.9, PALE, 0.15), -7.65, FT, -0.65);
  put(B, silk('DBImpl 这边', 2.0, 0.62), -6.2, YI + 0.012, 2.47);
  const slabE = put(B, K.box(14.9, 0.1, 6.9, color, 0.15), 2.85, FT, -0.65);
  put(B, silk('Env 里面', 1.9, 0.62), -0.9, YI + 0.012, 2.47);
  // 挂锁：有人拿着时锁梁落下、锁身染成拿锁线程的颜色
  function padlock(parent, x) {
    const g = put(parent, new T.Group(), x, YI, LKZ), body = K.box(1.1, 0.62, 0.5, STEEL, 0.08);
    const shackle = K.solid(new T.TorusGeometry(0.3, 0.075, 8, 20, Math.PI), K.shade(STEEL, 0.6), { edges: false });
    g.add(body, shackle);
    return { body, shackle };
  }
  const HOLD = { none: STEEL, caller: CALL, bg: BGC };
  const holders = (parent, x, w) => pick(parent, x, YI, HDZ, {
    none: plate('没人拿着', w, 0.64, PALE, { ink: STEEL }),
    caller: plate('调用方线程拿着', w, 0.64, CALL),
    bg: plate('后台线程拿着', w, 0.64, BGC),
  });
  // DBImpl 的大锁（一开场就在）
  const dbLock = padlock(B, DBX);
  put(B, plate(['DBImpl 的大锁', 'mutex_'], 3.0, 1.26, NAME), DBX, YI, LBZ);
  const dbHolder = holders(B, DBX, 3.0);
  // Env 自己的锁 + 标志（第 15 步出场）
  const lv1 = put(B, new T.Group(), 0, 0, 0);
  const envLock = padlock(lv1, EX);
  put(lv1, plate(['Env 自己的锁', 'background_work_mutex_'], 4.4, 1.26, NAME), EX, YI, LBZ);
  const envHolder = holders(lv1, EX, 4.4);
  put(lv1, plate('started_background_thread_', 5.0, 0.64, NAME), EX + 0.3, YI, FLZ);
  const FVX = EX + 0.3 + 2.5 + 1.35;
  const flagText = pick(lv1, FVX, YI, FLZ, {
    true: plate('= true', 2.5, 0.64, GOLD),                   // 金 = 早就定下、不再动
    flip: plate('false → true', 2.5, 0.64, CALL),             // 橙 = 这一步正在改
  });
  // 工作队列 + 条件变量（第 16 步出场）
  const lv2 = put(B, new T.Group(), 0, 0, 0);
  put(lv2, K.box(8.0, 0.14, 1.7, DARK, 0.06), QX, YI, QZ);
  put(lv2, plate('队尾', 0.56, 1.5, NAME, { rot: true, h: 0.05 }), QX - 3.68, YQ, QZ);
  put(lv2, plate('队首', 0.56, 1.5, NAME, { rot: true, h: 0.05 }), QX + 3.68, YQ, QZ);
  for (const i of [-1, 0, 1]) put(lv2, K.box(QS - 0.12, 0.07, 1.44, PAPER, 0.05, { opacity: 0.45 }), QX + i * QS, YQ, QZ);
  put(lv2, plate('background_work_queue_', 4.6, 0.64, NAME), QX, YI, QZ + 1.22);
  const cvPlate = put(lv2, duo(['条件变量：没活时睡在这', 'background_work_cv_'], 4.0, 1.26, NAME, CALL), CVX, YI, LBZ);
  // 一件活：金 = 函数指针，白 = 参数；在谁手里就套谁的框（橙框 = 调用方要派的，蓝框 = 后台线程取出的）
  const item = put(B, new T.Group(), 0, 0, 0);
  const frame = (col, title) => {
    const g = put(item, new T.Group(), 0, 0, -0.4);
    g.add(K.box(2.5, 0.05, 2.3, col, 0.08), K.at(silk(title, 2.3, 0.56, { ink: '#ffffff' }), 0, 0.062, -0.85));
    return noShadow(g);
  };
  const frameC = frame(CALL, '要派的一件活'), frameB = frame(BGC, '取出的这件活');
  item.add(K.at(plate('函数 BGWork', 2.1, 0.64, GOLD, { h: 0.24 }), 0, 0.05, -0.33), K.at(plate('参数 this', 2.1, 0.64, PAPER, { h: 0.18 }), 0, 0.05, 0.33));
  const ISPOT = { hand: [-7.9, YI, 1.6], handIn: [-3.1, YI, 1.6], queue: [QX + QS, YQ + 0.02, QZ], vars: [8.9, YI, 1.6], carry: [-3.1, YI, 1.6], bench: [-7.9, YI, 1.6] };
  // 两个小人，头顶各一块状态牌
  const callerB = pawn(B, CALL, '调用方线程', { db: '拿着 DBImpl 的大锁', both: '两把锁都拿着', still: '回来了，大锁还在手里', log: '放开大锁，去写日志', away: '在别处写日志' });
  const bgB = pawn(B, BGC, '后台线程', { sleep: '睡着', wake: '醒了，在等 Env 的锁', held: '拿着 Env 的锁', carry: '带着这件活去调用', dbwait: '在等 DBImpl 的大锁', work: '拿到大锁，在干活', fresh: '刚建好，在等 Env 的锁' });
  // 站位都挑过：小人和它头顶的牌子从默认视角看不压住别的字。log 在台子外面的地板上（调用方离开去写日志）
  const SPOT = { dbHome: [-5.75, 0.8], envIn: [-3.1, -0.6], log: [-9.9, 3.5],
    sleep: [CVX - 2.6, -2.9], envWait: [EX + 3.4, -2.9], carry: [-3.1, -0.6], dbWait: [-5.4, -2.9], work: [-5.75, 0.8] };
  // 判断牌（墨色）和后台线程的两个局部变量名（蓝）
  const RB = {
    q15: [['建过后台线程了吗？true', '→ 跳过，不用再建'], 5.4, 2.6, QZ + 0.2, INK],
    q16: [['队列空吗？空', '→ 发 Signal，叫醒睡着的线程'], 5.6, QX, ZFB, INK],
    q18: [['队列空吗？不空', '→ 不再睡，往下走'], 4.6, QX, ZFB, INK],
    v19: [['background_work_function', 'background_work_arg'], 5.0, 7.6, ZFB, BG2],
    q21: [['大锁在谁手里？调用方', '→ BackgroundCall 停在第一行等'], 5.6, -7.5, ZFB, INK],
    q23: [['队列空吗？空', '→ Wait()：睡下，并放开 Env 的锁'], 6.0, QX, ZFB, INK],
    q24: [['建过后台线程了吗？false', '→ 改成 true，建一个，detach'], 5.6, 5.2, ZFB, INK],
  };
  const resB = {};
  for (const k of Object.keys(RB)) resB[k] = put(B, plate(RB[k][0], RB[k][1], RD, RB[k][4]), RB[k][2], RB[k][3] < 2.9 ? YI : FT, RB[k][3]);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   scene 'io' | 'bg'   演哪件事（默认 'io'）     show [键]   这一步露哪几块判断牌
  //   hypo 'sync' | 'big' | 'first'   这一步是假设：地板变黄 + 横幅；bn [x, z] 横幅放哪
  //   甲：a 0 | 1 | 2     流水线亮到哪一站（0 只有来料台和 buf_，1 加 ::write / 页缓存 / fd_，2 加 fdatasync / 盘），没亮的调淡
  //       hdr / pay 'src' | 'buf' | 'pc' | 'disk' | 'none'   头 / 数据那块字节此刻在哪（默认 'src'）；离开过的站自动留半透明副本
  //       lift 1 头被拿起来   ghost 1 buf_ 里那份旧副本还在（pos_ 归零前）   pos 0 | 7 | 42 | 'back'   pos_ 的牌子
  //       data 字节偏移 + size 42 | 0   data 小旗指在哪、写着还剩多少（缺省 = 不显示）   wr / fs 1   ::write / fdatasync 正在执行
  //       dur 1 露出三块“丢不丢”的牌   here 'pc' | 'disk'   橙框框住哪一块
  //       big 1 | 2 | 3   大块写入演到哪：1 来料摆好，2 前 65536 已经过缓冲写出，3 后 134464 直接写出
  //   乙：b 0 | 1 | 2     Env 里的道具出到哪（1 加锁和标志，2 加队列和条件变量）
  //       caller / bgp   两个小人各站哪（SPOT 的键）   cb / bb   各自头顶状态牌的键
  //       lock / dbmu 'caller' | 'bg'   Env 的锁 / DBImpl 的大锁被谁拿着（缺省 = 没人）
  //       flag 'true' | 'flip'   标志牌上的字      sig 1   条件变量这一步刚发过信号
  //       item 'hand' | 'handIn' | 'queue' | 'vars' | 'carry' | 'bench'   那件活在哪（缺省 = 不显示）
  const MOVERS = [['hs', ['hx', 'hy']], ['ps', ['px', 'py']], ['ds', ['dx']], ['is', ['ix', 'iy', 'iz']]];
  function pose(s) {
    const n = {}, hp = s.hdr || 'src', pp = s.pay || 'src', a = s.a || 0, b = s.b || 0;
    n.hs = hp === 'none' ? 0 : 1; n.hx = (X0[hp] ?? SRC0) + HW / 2; n.hy = (Y0[hp] ?? YP) + (s.lift ? 0.3 : 0);
    n.ps = pp === 'none' ? 0 : 1; n.px = (X0[pp] ?? SRC0) + HW + PW / 2; n.py = Y0[pp] ?? YP;
    n.fx = BUF0 + (typeof s.pos === 'number' ? s.pos : 0) * U;
    n.ds = s.data != null ? 1 : 0; n.dx = BUF0 + (s.data || 0) * U;
    n.a1 = a >= 1 ? 1 : 0.35; n.a2 = a >= 2 ? 1 : 0.35; n.dur = s.dur ? 1 : 0;
    n.l1 = b >= 1 ? 1 : 0; n.l2 = b >= 2 ? 1 : 0;
    [n.cx, n.cz] = SPOT[s.caller || 'dbHome'];
    [n.bx, n.bz] = SPOT[s.bgp || 'sleep'];
    n.is = s.item ? 1 : 0; [n.ix, n.iy, n.iz] = ISPOT[s.item || 'hand'];
    n.eo = s.lock ? 0 : 1; n.do = s.dbmu ? 0 : 1;             // 两把挂锁的锁梁：1 = 抬起（没人拿）
    const [bnx, bnz] = s.bn || [0, 0];
    return { n, d: { io: (s.scene || 'io') === 'io', pos: s.pos ?? 0, size: s.size ?? 42, show: new Set(s.show || []), wr: !!s.wr, fs: !!s.fs,
      here: s.here || null, big: s.big || 0, hypo: s.hypo || null, bnx, bnz,
      srcH: hp !== 'src' && hp !== 'none', srcP: pp !== 'src' && pp !== 'none', bufG: !!s.ghost, pcG: hp === 'disk',
      lock: s.lock || 'none', dbmu: s.dbmu || 'none', flag: s.flag || 'true', sig: !!s.sig, item: s.item || null,
      cb: s.cb || 'db', bb: s.bb || 'sleep' } };
  }
  function shackle(l, open) { l.shackle.position.set(0.14 * open, 0.58 + 0.26 * open, 0); }
  let tint = null;
  function apply({ n, d }) {
    A.visible = d.io; B.visible = !d.io;
    if (tint !== d.hypo) { tint = d.hypo; K.paint(floor, d.hypo ? FLOOR_IF : FLOOR); K.paint(slabD, d.hypo ? K.shade(GOLD, 1.55) : PALE); K.paint(slabE, d.hypo ? K.shade(GOLD, 1.35) : color); }
    banner.visible = !!d.hypo; banner.position.set(d.bnx, FT, d.bnz); if (d.hypo) bannerText(d.hypo);
    // 甲
    hdr.position.set(n.hx, n.hy, ZT); vis(hdr, n.hs);
    pay.position.set(n.px, n.py, ZT); vis(pay, n.ps);
    gh.srcH.visible = d.srcH; gh.srcP.visible = d.srcP; gh.bufH.visible = gh.bufP.visible = d.bufG; gh.pcH.visible = gh.pcP.visible = d.pcG;
    posG.position.x = n.fx; posText(d.pos);
    dataG.position.x = n.dx; vis(dataG, n.ds); dataText(d.size);
    fade(st1, n.a1); fade(st2, n.a2);
    wrStrip.userData.lit(d.wr); fsStrip.userData.lit(d.fs);
    vis(durG, n.dur); hereF.visible = !!d.here && n.dur > 0.5; if (d.here) hereF.position.x = DURX[d.here];
    srcName(d.big ? 'big' : 'rec');
    big.srcA.visible = d.big === 1; big.srcB.visible = d.big === 1 || d.big === 2;
    big.srcAg.visible = d.big >= 2; big.srcBg.visible = d.big === 3;
    big.buf.visible = big.pcA.visible = d.big >= 2; big.pcB.visible = big.arrow.visible = d.big === 3;
    for (const k of Object.keys(resA)) resA[k].visible = d.show.has(k);
    // 乙
    for (const k of Object.keys(resB)) resB[k].visible = d.show.has(k);
    vis(lv1, n.l1); vis(lv2, n.l2);
    callerB.g.position.set(n.cx, n.cz > 2.9 ? FT : YI, n.cz); callerB.say(d.cb);
    bgB.g.position.set(n.bx, YI, n.bz); bgB.say(d.bb);
    item.position.set(n.ix, n.iy, n.iz); vis(item, n.is);
    frameC.visible = d.item === 'hand' || d.item === 'handIn'; frameB.visible = d.item === 'vars' || d.item === 'carry' || d.item === 'bench';
    shackle(envLock, n.eo); shackle(dbLock, n.do);
    K.paint(envLock.body, HOLD[d.lock]); K.paint(dbLock.body, HOLD[d.dbmu]);
    envHolder(d.lock); dbHolder(d.dbmu);
    flagText(d.flag);
    cvPlate.userData.lit(d.sig);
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
  const onBlock = (place, off) => [X0[place] + off * U, Y0[place] + BH + 0.03, ZT];
  const posAt = (v) => [BUF0 + v * U - 1.05, FT + 0.1, ZE + 0.7], dataAt = (v) => [BUF0 + v * U + 1.5, FT + 0.1, ZE + 1.4];
  const resAt = (R, k) => [R[k][2], (R === RB && R[k][3] < 2.9 ? YI : FT) + 0.1, R[k][3]];
  const head = (k) => [SPOT[k][0], YI + BUB + 0.07, SPOT[k][1]];              // 某个站位上小人头顶的状态牌
  const holderAt = (x) => [x, YI + 0.1, HDZ];
  const V = { left: [-10.5, -4.2, -0.2, 2.4], tray: [-6.4, -4.2, 0.9, 2.4], mid: [-6.4, -4.2, 5.0, 2.4], three: [-6.4, -4.2, 10.4, 4.2], right: [-0.5, -4.2, 10.4, 4.2],
    leftF: [-10.5, -4.2, -0.2, 4.2], bigV: [-10.5, -4.2, 5.0, 4.2],
    envL: [-4.8, -4.2, 6.6, 3.0, 2.2], envR: [-0.9, -4.2, 10.4, 4.2, 2.2], envAll: [-4.8, -4.2, 10.4, 4.2, 2.2], hand: [-6.6, -4.2, 7.4, 3.0, 2.2],
    take: [1.0, -4.2, 10.4, 4.2, 2.2], db: [-10.4, -4.2, -1.4, 4.2, 2.2] };
  const BUFS = { hdr: 'buf', pay: 'buf', pos: 42 }, PC = { a: 2, hdr: 'pc', pay: 'pc', pos: 0, dur: 1, here: 'pc' };
  const BIG = { a: 2, hdr: 'none', pay: 'none', hypo: 'big', bn: [-4.0, ZF] };
  const E0 = { scene: 'bg', dbmu: 'caller', flag: 'true', bgp: 'sleep', bb: 'sleep' };              // 调用方拿着大锁，后台线程睡着
  const E1 = { ...E0, b: 2, caller: 'dbHome', cb: 'still', bgp: 'envWait', bb: 'wake' };          // Schedule 返回之后
  const steps = [
    { title: '交来 7 字节的头：能拷多少',
      text: '上游的日志模块把一条记录分两次交给 Env 的文件对象（PosixWritableFile），先交 7 字节的头。Append 不马上找操作系统，而是先算这次能往自己的缓冲 buf_ 里拷多少：buf_ 一共 65536 字节（64KB），pos_ 记着已经攒到哪，现在是 0，空位比 7 大得多，7 个字节全放得下。右边调淡的几样（::write、页缓存、fdatasync、盘）后面才用到。',
      code: ['util/env_posix.cc', 293, 298],
      state: { lift: 1, show: ['r1'] },
      notes: [
        { at: [TXM, FT + LH + 0.1, LZ], title: 'buf_：写缓冲', text: '每个打开着的可写文件自带这一块 65536 字节的内存。托盘没按比例画：折断线左边那一段只是它最前面的 42 个字节，放大了约一千倍；折断线右边代表其余的六万多字节。' },
        { at: posAt(0), title: 'pos_：攒到哪了', text: 'buf_ 里从开头到 pos_ 之前，是攒着还没交出去的字节。托盘里那道墨色隔板就立在 pos_ 的位置上。' },
        { at: [SRC0 + HW / 2, YP + 0.3 + BH + 0.03, ZT], title: '7 字节的头', text: '校验和 4 字节 + 长度 2 字节 + 类型 1 字节，日志模块已经填好。' },
      ] },
    { title: '头拷进 buf_，pos_ 到 7', view: V.left,
      text: 'memcpy（内存拷贝）把这 7 个字节拷到 buf_ 里 pos_ 指的地方，pos_ 往后移 7。要写的已经一个不剩（write_size 减到 0），Append 直接返回。此刻一个字节都还没交给操作系统，文件一点没变。来料台上留下一块半透明的：拷贝不会让原件消失，后面每一站都这样画。',
      code: ['util/env_posix.cc', 299, 305],
      state: { hdr: 'buf', pos: 7, show: ['r2'] },
      notes: [
        { at: onBlock('buf', 3.5), title: '只是进程里的一次拷贝', text: '没有系统调用，所以很快。代价是：这时进程一崩，这 7 个字节就没了。' },
        { at: posAt(7), title: 'pos_ = 7', text: '隔板跟着往后挪了 7 个字节。' },
        { at: onBlock('src', 3.5), title: '留在原处的那份', text: '半透明 = 已经拷走、这里不再需要的旧副本。' },
      ] },
    { title: '数据 35 字节照样拷进来', view: V.left,
      text: '日志模块紧接着第二次调 Append，交来记录的数据部分：35 字节，是三条写入合成的一个批次（12 字节的批次头，加 kiwi、fig、lime 各 8、7、8 字节）。走的还是刚才那几行：35 比剩下的空位 65529 小得多，全拷进 buf_，pos_ 从 7 移到 42，返回。',
      code: ['db/log_writer.cc', 99, 101],
      state: { ...BUFS, show: ['r3'] },
      notes: [
        { at: onBlock('buf', 24), title: '整条记录都在缓冲里', text: '7 + 35 = 42 个字节，头和数据挨着放，仍然没有出进程。卡片的大小不代表字节多少：这两块正好铺到折断线，只因为折断线左边画的就是前 42 个字节。' },
        { at: posAt(42), title: 'pos_ = 42', text: '两次 Append 之后攒了 42 个字节，等着一起交出去。' },
      ] },
    { title: 'Flush：把缓冲交出去', view: V.tray,
      text: '日志模块每写完一条记录就调一次 Flush（db/log_writer.cc 第 103 行）。Flush 就是 FlushBuffer：把 buf_ 里攒着的 pos_ 个字节整个交给 WriteUnbuffered。后者有两个变量：data 指着还没写出去的第一个字节，现在是 buf_ 的开头；size 是还剩多少没写，现在是 42。',
      code: ['util/env_posix.cc', 354, 355],
      state: { ...BUFS, data: 0, size: 42 },
      notes: [
        { at: dataAt(0), title: 'data 和 size', text: '橙色小旗：旗杆立在 data 指的那个字节上（现在是第 0 个），牌子上写着 size。' },
        { at: posAt(42), title: 'size 就是 pos_', text: '要交出去的正是 buf_ 里攒着的那 42 个字节。' },
      ] },
    { title: '::write：交给操作系统', view: V.mid,
      text: 'WriteUnbuffered 调系统调用（进程请操作系统办事的入口）::write(fd_, data, 42)：请操作系统把 data 起的 42 个字节接着写进 fd_ 指的那个文件，也就是 000041.log。这次系统一口气全收下，返回 42。字节进了操作系统的页缓存——那是系统的内存，还不是盘。buf_ 里那份变成半透明：系统拿走的是副本。',
      code: ['util/env_posix.cc', 360, 362],
      state: { a: 1, hdr: 'pc', pay: 'pc', ghost: 1, pos: 42, data: 0, size: 42, wr: 1, show: ['r5'] },
      notes: [
        { at: [WRX, FT + 0.1, ZT + 0.8], title: '第一次出进程', text: '整条流水线上，到这一步才第一次找操作系统。之前的两次 Append 都只是内存拷贝。' },
        { at: [FDX, FT + 0.1, FDZ], title: 'fd_：文件描述符', text: '打开 000041.log 时操作系统给的一个整数，之后每次系统调用都靠它指明是哪个文件。' },
        { at: [PC0 + RW / 2, FT + LH + 0.1, LZ], title: '页缓存', text: '操作系统替文件攒数据的内存。数据到了这里，写盘就是操作系统的事了。' },
      ] },
    { title: '循环收尾：一圈就写完', view: V.tray,
      text: '::write 外面套着一个循环，因为系统不保证一次写完：返回负数而错误是 EINTR（被信号打断，什么都没写），就原样再调一次；否则把 data 往后移、size 减掉这次写出去的字节数，size 没到 0 就接着写剩下的。这次 data 前移 42，size = 42 − 42 = 0，一圈就出循环，返回成功。',
      code: ['util/env_posix.cc', 363, 372],
      state: { a: 1, hdr: 'pc', pay: 'pc', ghost: 1, pos: 42, data: 42, size: 0, show: ['r6'] },
      notes: [
        { at: dataAt(42), title: 'data 前移 42，size 归 0', text: '小旗从第 0 个字节挪到了第 42 个字节。要是系统只收下一部分，它会停在半路，size 还大于 0，下一圈从那里接着写。' },
        { at: resAt(RA, 'r6'), title: '别的错误才算失败', text: 'EINTR 之外的错误直接返回失败，不重试。' },
      ] },
    { title: 'pos_ 归零，缓冲腾空', view: V.tray,
      text: '回到 FlushBuffer：WriteUnbuffered 返回后，把 pos_ 置 0。从这一刻起 buf_ 里那 42 个旧字节不再算数，所以画面上把那两块半透明的拿掉了；内存里其实没有擦，下一条记录来了直接盖在上面。Flush 返回，日志模块这条记录就写完了。',
      code: ['util/env_posix.cc', 355, 357],
      state: { a: 1, hdr: 'pc', pay: 'pc', pos: 0 },
      notes: [
        { at: posAt(0), title: 'pos_ = 0', text: '隔板回到托盘开头，整块缓冲又可以从头用。' },
      ] },
    { title: '此刻数据在哪：页缓存', view: V.three,
      text: '这次写入没有要求 sync（sync 的意思是：等数据真正落到盘上才算写完），所以 Env 这边到此为止，控制权回到上层。这时那 42 个字节在操作系统的页缓存里，盘上还没有：LevelDB 进程哪怕马上崩溃，操作系统照样会把它们写到盘上，不丢；可要是整台机器掉电，页缓存跟着没了，这条记录就可能丢。',
      code: ['include/leveldb/options.h', 176, 179],
      state: { ...PC, show: ['r8'] },
      notes: [
        { at: [DURX.pc, FT + 0.1, ZV], title: '数据停在这', text: '橙框框住的是数据现在所在的地方。不要求 sync 的写入，保障和直接调 write() 一样：扛得住进程崩溃，扛不住掉电。' },
        { at: [DKX, YD + 0.03, ZT], title: '盘上还没有', text: '什么时候真正写盘由操作系统决定，LevelDB 不等。' },
      ] },
    { title: '假设：这次写入要求 sync', view: V.three,
      text: '从这里起是假设（地板变黄）：假如这次写入要求了 sync——示例里并没有。那么日志记录写完之后，上层（数据库的总管 DBImpl）会对这个日志文件多调一步 Sync()。Sync 先保证缓冲里没有剩货，于是再 FlushBuffer 一次；刚才已经 Flush 过，pos_ 是 0，这一次没有东西可写，字节块都没动。下一步才是关键。',
      code: ['db/db_impl.cc', 1238, 1239],
      state: { ...PC, hypo: 'sync', bn: [5.4, ZF], show: ['r9'] },
      notes: [
        { at: [5.4, FT + 0.12, ZF], title: '这是假设', text: '黄地板加这条横幅 = 这一步演的是“如果……会怎样”，不是示例里真实发生的事。' },
        { at: posAt(0), title: '缓冲是空的', text: '要是调 Sync 之前没 Flush 过，攒着的字节会在这里先写出去，保证 sync 的是全部数据。' },
      ] },
    { title: '假设：fdatasync 等盘确认', view: V.right,
      text: 'Sync 接着调 SyncFd，里面是系统调用 fdatasync(fd_)（没有 fdatasync 的系统用 fsync；macOS 上先试 F_FULLFSYNC）。它要求操作系统把这个文件在页缓存里的数据真正写到盘上，写好了才返回。这一等比内存拷贝慢得多，options.h 里也写明 sync 的写入更慢；换来的是机器掉电也不丢。页缓存里留着半透明的一份：数据是抄到盘上，不是搬走。',
      code: ['util/env_posix.cc', 408, 415],
      state: { a: 2, hdr: 'disk', pay: 'disk', pos: 0, dur: 1, here: 'disk', fs: 1, hypo: 'sync', bn: [7.75, ZF], show: ['r10'] },
      notes: [
        { at: [FSX, FT + 0.1, ZT + 0.8], title: '等在这一步', text: '调用方线程停在这个系统调用里，直到操作系统说写好了。' },
        { at: [DURX.disk, FT + 0.1, ZV], title: '到盘上了', text: '要求 sync 的写入，保障等于 write() 之后再 fsync()：机器掉电也不丢。' },
      ] },
    { title: '假设：换成一次 200000 字节', view: V.leftF,
      text: '换一个例子，仍然是假设：刚才那条记录不看了，缓冲是空的（pos_ = 0），这时有人一次 Append 交来 200000 字节。还是先算能拷多少：空位只有 65536，比 200000 小，所以这次只拷得下 65536 字节，后面还有 134464 字节没着落。',
      code: ['util/env_posix.cc', 293, 298],
      state: { ...BIG, big: 1, pos: 0, show: ['r11'] },
      notes: [
        { at: [SRC0 + B1 / 2, YP + BH + 0.03, ZT], title: '先拷的 65536 字节', text: '正好是整个缓冲的大小。' },
        { at: [SRC0 + B1 + B2 / 2, YP + BH + 0.03, ZT], title: '后面的 134464 字节', text: '200000 − 65536。这两块的宽度是按字节数的比例画的。' },
      ] },
    { title: '假设：填满缓冲，整个写出', view: V.bigV,
      text: '拷 65536 字节把 buf_ 从头填到尾，pos_ 到了 65536；还剩 134464 字节没处放，Append 不能返回。于是先 FlushBuffer：和前面一样用 ::write 把整个缓冲交给操作系统，pos_ 回到 0。托盘里半透明的那一长条就是刚写出去的 65536 字节——这回它一直铺过了折断线，铺满整个托盘。',
      code: ['util/env_posix.cc', 299, 311],
      state: { ...BIG, big: 2, pos: 'back', wr: 1, show: ['r12'] },
      notes: [
        { at: [TXM + 0.05, YP + BH + 0.03, ZT], title: '整个缓冲写出去了', text: '半透明：这 65536 个字节已经交给操作系统，buf_ 里这份不再算数。' },
        { at: [BUF0 - 1.5, FT + 0.1, ZE + 0.7], title: 'pos_：65536 → 0', text: '先被填到头，FlushBuffer 之后又回到 0。' },
        { at: [PC0 + B1 / 2, YP + BH + 0.03, ZT], title: '到了页缓存', text: '前 65536 字节走的是“先进缓冲、再整个写出”的老路。' },
      ] },
    { title: '假设：剩下的直接写', view: V.bigV,
      text: '代码的规矩是：小的进缓冲，大的直接写。剩下的 134464 字节不小于一个缓冲的大小（65536），算大的，于是不经过 buf_，直接拿调用方那块内存去 ::write。要是剩下的不到 65536 字节，就会拷进 buf_，等下一次 Flush 再写出去。',
      code: ['util/env_posix.cc', 313, 319],
      state: { ...BIG, big: 3, pos: 0, wr: 1, show: ['r13'] },
      notes: [
        { at: [(over[1][0] + over[2][0]) / 2, OY + 0.07, OZ], title: '绕过 buf_', text: '橙色这条路从调用方的内存直通 ::write，不进托盘，省掉一次内存拷贝。' },
        { at: [PC0 + B1 + B2 / 2, YP + BH + 0.03, ZT], title: '134464 字节', text: '它们一个字节都没在 buf_ 里停过。' },
      ] },
    { title: '第二件事：派活给后台线程',
      text: '换一块板，讲第二件事；时间也往后跳。后来有一次写入发现内存表（最新数据先放在内存里的那张有序表）写满了。调用方线程（橙）这时拿着 DBImpl 的大锁 mutex_——DBImpl 是数据库的总管，这把锁保护它的全部状态。它把写满的表冻结（不再改）、换上一张新的，然后要找人把冻结的那张写成表文件（磁盘上不再修改的有序文件）。它不自己干，而是调 Env 的 Schedule，交过去一对东西：一个函数指针（BGWork，内容就是“把冻结的内存表写成表文件”）和一个参数（this，这个数据库对象）。Env 的后台线程（蓝）早就建好了，这会儿没活，睡着。',
      code: ['db/db_impl.cc', 681, 681],
      state: { ...E0, caller: 'dbHome', cb: 'db', item: 'hand' },
      notes: [
        { at: [ISPOT.hand[0], YI + 0.32, ISPOT.hand[2]], title: '一件活 = 函数 + 参数', text: '金色是要调的函数 DBImpl::BGWork，白色是调它时传的参数。Env 不需要知道这件活是什么，只管换一个线程来调它。' },
        { at: holderAt(DBX), title: 'DBImpl 的大锁', text: '锁身染成橙色 = 调用方线程拿着。它是进这次写入时拿的，调 Schedule 的前后都不放。' },
        { at: head('sleep'), title: '后台线程：睡着', text: '这个进程早就刷过盘，后台线程在第一次派活时就建好了，之后一直活着：有活干活，没活睡觉。' },
      ] },
    { title: '拿 Env 的锁；线程早已建好', view: V.envL,
      text: '调用方带着这一对进了 Schedule。第一件事：锁上 background_work_mutex_。这是 Env 自己的一把锁，只保护 Env 里的三样东西（下面这个标志，和后面要出场的条件变量、工作队列），和 DBImpl 的大锁是两把不同的锁；此刻调用方两把都拿着。拿到锁后先看标志 started_background_thread_：true，后台线程建过了，建线程那几行跳过。',
      code: ['util/env_posix.cc', 817, 820],
      state: { ...E0, b: 1, caller: 'envIn', cb: 'both', lock: 'caller', item: 'handIn', show: ['q15'] },
      notes: [
        { at: holderAt(EX), title: 'Env 的锁：调用方拿着', text: '锁梁落下，锁身染成橙色。接下来看标志、发信号、放队列，都在这把锁里做。' },
        { at: [FVX, YI + 0.1, FLZ], title: '标志是 true', text: '金色 = 早就定下、不再改。它在进程第一次派活时从 false 改成 true，见最后一步。' },
        { at: head('envIn'), title: '两把锁都在它手里', text: 'DBImpl 的大锁（在左边那块台子上，这一步镜头外）它一直没放。' },
      ] },
    { title: '队列是空的：发信号叫醒它', view: V.envAll,
      text: '接着看工作队列 background_work_queue_：空的。队列空，后台线程就可能正睡在条件变量 background_work_cv_ 上等活（条件变量就是“没活时睡在这、有人发信号就醒”的地方），所以发一个 Signal。这一次它确实睡着，被叫醒了；但它醒来得先拿回 Env 的锁才能往下走，而锁还在调用方手里，所以它站到锁旁边等。',
      code: ['util/env_posix.cc', 826, 829],
      state: { ...E0, b: 2, caller: 'envIn', cb: 'both', lock: 'caller', item: 'handIn', sig: 1, bgp: 'envWait', bb: 'wake', show: ['q16'] },
      notes: [
        { at: [CVX, YI + 0.1, LBZ], title: '发了信号', text: '亮橙色 = 这一步刚 Signal 过。它叫醒一个正睡在这个条件变量上的线程。' },
        { at: head('envWait'), title: '醒了，在等 Env 的锁', text: '后台线程从条件变量旁挪到了锁旁边：醒是醒了，还动不了。' },
        { at: [QX, YQ + 0.1, QZ], title: '队列不空时不发', text: '队列不空时不用发信号：前面的活还没被取走，后台线程下次在锁里看队列时一定看得到，不会睡过去。画 3 格只为画得下，真实的队列没有长度上限。' },
      ] },
    { title: '活进队列，放锁，返回', view: V.hand,
      text: '把“函数指针 + 参数”这一对做成一个 BackgroundWorkItem，放进队列（队里只有它，所以它就在队首）。然后放开 Env 的锁，Schedule 返回。调用方不等这件活做完，回 DBImpl 那边接着干自己的事——注意它手里还拿着 DBImpl 的大锁。',
      code: ['util/env_posix.cc', 831, 833],
      state: { ...E1, item: 'queue' },
      notes: [
        { at: [QX + QS, YQ + 0.3, QZ], title: '进了队列', text: '这一对一旦做出来就不再改，所以两个线程先后碰它不需要别的保护。' },
        { at: holderAt(EX), title: 'Env 的锁放开了', text: '锁梁抬起、锁身变回灰色：没人拿着。等在旁边的后台线程马上就能拿到。' },
        { at: head('dbHome'), title: '调用方回去了', text: '它回到 DBImpl 那块台子上，大锁还在手里。' },
      ] },
    { title: '后台线程拿回锁，再看队列', view: V.envR,
      text: 'Env 的锁一放开，等着的后台线程拿到了，Wait 这才返回。它睡觉的那一行套在 while 里：醒来不直接干活，而是再看一遍队列，还空就接着睡。这一次队列里有活，循环结束，往下走。（它当初睡下时，Wait 替它把 Env 的锁放开了，不然别人没法往队列里放活；第 23 步能看到那个瞬间。）',
      code: ['util/env_posix.cc', 839, 842],
      state: { ...E1, lock: 'bg', item: 'queue', bb: 'held', show: ['q18'] },
      notes: [
        { at: holderAt(EX), title: 'Env 的锁：后台线程拿着', text: '锁梁落下，锁身染成蓝色。看队列、取活都要在锁里做。' },
        { at: [QX + QS, YQ + 0.3, QZ], title: '队首有活', text: '所以 while 的条件不成立，不再 Wait。' },
      ] },
    { title: '取出队首这一对，弹出', view: V.take,
      text: '把队首那件活的两个字段拷进自己的两个局部变量 background_work_function 和 background_work_arg，再把它从队列里弹出。要先拷出来：弹出之后队列里那一项就没了。到这里队列又空了，Env 的锁还在后台线程手里。',
      code: ['util/env_posix.cc', 844, 847],
      state: { ...E1, lock: 'bg', item: 'vars', bb: 'held', show: ['v19'] },
      notes: [
        { at: [ISPOT.vars[0], YI + 0.32, ISPOT.vars[2]], title: '到了后台线程手里', text: '金色那块就是 background_work_function，白色那块是 background_work_arg。' },
        { at: [QX + QS, YQ + 0.1, QZ], title: '队首空了', text: 'pop 之后队列回到空的状态。' },
      ] },
    { title: '先放 Env 的锁，再去调用', view: V.envL,
      text: '先放开 Env 的锁，然后才调用 background_work_function(background_work_arg)。顺序要紧：这件活要写文件，会跑很久；要是拿着 Env 的锁去跑，这期间谁调 Schedule 都会卡在第一行拿不到锁，派活的人就被干活的人挡住了。Env 的这把锁只保护队列，取完就放。后台线程带着这一对离开队列，往 DBImpl 那边去。',
      code: ['util/env_posix.cc', 849, 850],
      state: { ...E1, item: 'carry', bgp: 'carry', bb: 'carry' },
      notes: [
        { at: holderAt(EX), title: 'Env 的锁放开了', text: '锁身变回灰色。别的线程现在随时可以进 Schedule 往队列里放新的活。' },
        { at: head('carry'), title: '在锁外面跑', text: '从这里起，后台线程干的事和 Env 的锁无关了。' },
      ] },
    { title: 'BGWork：先等 DBImpl 的大锁', view: V.db,
      text: '被调用的函数是 DBImpl::BGWork，它只做一件事：把参数转回 DBImpl，调它的 BackgroundCall。BackgroundCall 第一行就要拿 DBImpl 的大锁 mutex_。可这把锁一直在调用方手里——它调 Schedule 之前就拿着，返回之后也没放。所以后台线程停在这一行，站到大锁旁边等。',
      code: ['db/db_impl.cc', 685, 690],
      state: { ...E1, item: 'bench', bgp: 'dbWait', bb: 'dbwait', show: ['q21'] },
      notes: [
        { at: holderAt(DBX), title: '大锁还是橙色', text: '从第 14 步到现在，调用方线程一直拿着它，没有放过。' },
        { at: head('dbWait'), title: '后台线程在等', text: '这时它手里一把锁都没有：Env 的锁已经放了，DBImpl 的锁还没拿到。' },
      ] },
    { title: '调用方放大锁，后台开工', view: V.db,
      text: '调用方那边：Schedule 返回后，它确认新换上的内存表有空位，给这次写入排好序号，然后在动手写日志之前放开大锁（db/db_impl.cc 第 1235 行）。写日志就是第一件事演的那条流水线，慢，不拿着大锁做。大锁放开后，等着的后台线程拿到了，BackgroundCall 往下走，开始干那件活：把冻结的内存表写成表文件。（这件活本身在表文件的场景里演；其中最费时的写文件那一截，它还会把大锁临时放开，这里不演。）',
      code: ['db/db_impl.cc', 1234, 1236],
      state: { ...E1, caller: 'log', cb: 'log', dbmu: 'bg', item: 'bench', bgp: 'work', bb: 'work' },
      notes: [
        { at: holderAt(DBX), title: '大锁换了人', text: '锁身从橙色变成蓝色：调用方放开，后台线程拿到。这就是调用方放锁的那一刻。' },
        { at: head('log'), title: '调用方去写日志', text: '它不拿大锁去写日志，所以别的线程这时可以进来排队，后台线程也能开工。' },
        { at: head('work'), title: '后台线程在干活', text: '它站在取出来的那一对旁边：正在执行的就是 BGWork(this)。' },
      ] },
    { title: '干完回来：队列空，睡下',
      text: '活干完，BackgroundCall 返回时放开 DBImpl 的大锁，BGWork 返回，后台线程回到自己那个循环的开头：拿 Env 的锁，看队列。假设这期间没人再派活，队列是空的，它就调 Wait 睡在条件变量上；Wait 在它睡下的同时替它放开 Env 的锁，所以画面上两把锁都没人拿着。下次有人调 Schedule，看到队列是空的发出 Signal，叫醒的就是它——回到第 16 步。这个循环没有出口。',
      code: ['util/env_posix.cc', 836, 842],
      state: { scene: 'bg', b: 2, flag: 'true', caller: 'log', cb: 'away', bgp: 'sleep', bb: 'sleep', show: ['q23'] },
      notes: [
        { at: head('sleep'), title: '睡在条件变量上', text: '睡着的线程不占 CPU，等下一个 Signal。' },
        { at: holderAt(EX), title: 'Env 的锁：睡下时放开', text: '它是拿着这把锁去看队列的；Wait 让它睡下的同时把锁放开，醒来时再替它拿回来。' },
        { at: holderAt(DBX), title: '大锁也放开了', text: 'BackgroundCall 结束时放的。' },
      ] },
    { title: '假设：这是第一次派活', view: V.envAll,
      text: '最后补一个假设（地板变黄）：假如这是进程启动以来第一次调 Schedule——示例里不是。这时标志 started_background_thread_ 还是 false，后台线程不存在。调用方拿着 Env 的锁，把标志改成 true，建一个新线程去跑 BackgroundThreadMain，随即 detach（放手让它自己跑，不等它结束）。标志不会再改回 false，所以 Schedule 用的后台线程只建这一次。新线程跑起来第一件事是拿 Env 的锁；这时锁还在调用方手里，它得等。接下来那个 Signal 这次没人在等，落空也不要紧：新线程拿到锁后会先看队列，那时活已经在里面了。',
      code: ['util/env_posix.cc', 819, 824],
      state: { ...E0, b: 2, caller: 'envIn', cb: 'both', lock: 'caller', flag: 'flip', item: 'handIn', bgp: 'envWait', bb: 'fresh', hypo: 'first', bn: [-1.4, ZFB], show: ['q24'] },
      notes: [
        { at: [FVX, YI + 0.1, FLZ], title: 'false → true', text: '橙色 = 这一步正在改。改过这一次，之后每次 Schedule 看到的都是 true。' },
        { at: head('envWait'), title: '刚建好的线程', text: '它还没睡过，一上来就在等 Env 的锁。' },
        { at: [CVX, YI + 0.1, LBZ], title: '这次没人睡在这', text: '条件变量上没有线程在等，Signal 发了也没人听见。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 2.4,
    title: '字节怎么落盘，活怎么派给后台',
    intro: '这是一次写入最底下的两段路，都经过 Env——LevelDB 访问文件、线程、时钟这些系统功能时经过的那一层接口：上面是数据库自己的代码，下面是操作系统。第一段（1–13 步）：上游的日志模块交来一条 42 字节的日志记录（7 字节的头 + 35 字节的数据，装着 kiwi、fig、lime 三条写入，写往 000041.log），看它怎么一站站走向磁盘。第二段（14–24 步）：后来内存表写满，“把它写成表文件”这件活怎么交到后台线程手里。橙色小人是调用方线程，蓝色小人是后台线程，头顶的牌子写着它此刻的状态；橙色的牌子和横条是这一步正在读写的东西，墨色牌子是一次判断的结果，半透明的字节块是留在原处的旧副本，整块地板变黄表示这一步是假设。',
    steps, set,
  };
}
