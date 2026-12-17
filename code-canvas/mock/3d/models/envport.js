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
// 两件事先后演，各占一整块场地（同一块地板，按状态里的 scene 换景；第 15 步是明说的换段）：
//
// 甲（scene 'io'）一条日志记录的字节怎么到磁盘。从左到右一条流水线，每一站靠里有一条印着名字的台沿：
//   来料台          日志模块要写的那条记录：头 7 字节 + 数据 35 字节                  db/log_writer.cc:99-101
//                   （35 = 批次头 12 + kiwi 8 + fig 7 + lime 8，db/write_batch.cc:27,100-102）
//   托盘 buf_       PosixWritableFile 的写缓冲 char buf_[65536]                      util/env_posix.cc:59,458
//   隔板 + 名牌      pos_：buf_ 里已经攒到哪                                          util/env_posix.cc:457,459
//   小旗 data       WriteUnbuffered 的两个变量：从哪写起、还剩多少（size）             util/env_posix.cc:360,369-370
//   横条 ::write    系统调用，字节从进程进到操作系统的页缓存                           util/env_posix.cc:362
//   横条 fdatasync  系统调用，等操作系统把页缓存里的数据写到盘上                       util/env_posix.cc:409-411
//   名牌 fd_        文件描述符，两个系统调用都靠它指明文件                             util/env_posix.cc:460
//   页缓存 / 盘     两个停靠的位置；各自“进程崩溃 / 机器掉电丢不丢”                   include/leveldb/options.h:171-184
//   “副本”薄块      拷走之后留在原处的那份（每一站都是拷贝，原件不会消失）；本场景自己的约定，用中性淡色，不用半透明
//   没按比例：托盘折断线左边只是 buf_ 最前面的 42 个字节（放大了约一千倍），右边才是其余六万多字节。
//   大块写入的三步假设里没有折断线：整个托盘代表 65536 字节。
//
// 乙（scene 'bg'）一件活怎么交到后台线程手里。左边一块台子是 DBImpl 那边，右边一块是 Env 里面：
//   挂锁 + 名牌      两把锁各一把：DBImpl 的 mutex_（db/db_impl.cc:1212,1235,690）、
//                    Env 的 background_work_mutex_（util/env_posix.cc:768）；被谁拿着就涂成谁的颜色、摆到它身边，
//                    没人拿着时回原位、灰色、锁梁抬起
//   标志牌           started_background_thread_                                      util/env_posix.cc:770
//   条件变量牌       background_work_cv_，发信号的那一步亮橙色                        util/env_posix.cc:769
//   料架             background_work_queue_，左队尾右队首；画 3 格，实际没有上限       util/env_posix.cc:772
//   一对牌子         一件活 BackgroundWorkItem { function, arg }；这一步被挪动时底下垫橙边                      util/env_posix.cc:760-766
//   小人             站着 = 在跑，躺下 = 在等（睡在条件变量上，或等一把锁）；头顶的牌写着此刻的状态
//
// 数据：规程里的全局示例数据（这个进程早就刷过盘，后台线程已经建好、睡着）。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const T = K.THREE, group = new T.Group();
  const color = opts.color, CALL = opts.threads.caller, BGC = opts.threads.bg, INK = K.INK;
  const PALE = K.shade(color, 1.45), DARK = K.shade(color, 0.72), DISKC = K.shade(color, 0.5);
  const NAME = '#495057', GRAYL = '#ced4da';                  // 变量名牌（深灰白字）；中性浅灰
  const HDRC = '#efe3c8', COPYC = '#eceff1';                  // 头 / 函数那块（偏暖的纸色，中性）；留在原处的副本
  const FLOOR = K.shade(color, 1.8);
  const W = 21, D = 8.4, FT = 0.12;

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const silk = (...a) => { const m = K.silk(...a); m.renderOrder = 2; return m; };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份；rot 时字沿 z 排
  function plate(lines, w, d, col, o = {}) {
    const g = new T.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05));
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(silk(t, (w - 0.06) / n, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  // 同一块牌子的两副面孔：平时一种颜色，亮起来另一种
  function duo(lines, w, d, off, on, o = {}) {
    const g = new T.Group(), a = plate(lines, w, d, off, o), b = plate(lines, w, d, on, o);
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
  // 地面上一圈虚线（“假设”的记号）
  function dashRect(parent, x0, z0, x1, z1, y, th) {
    const g = put(parent, new T.Group(), 0, y, 0);
    for (const [ax, az, bx, bz] of [[x0, z0, x1, z0], [x0, z1, x1, z1], [x0, z0, x0, z1], [x1, z0, x1, z1]]) {
      const along = az === bz, L = Math.abs(along ? bx - ax : bz - az), n = Math.max(1, Math.round(L / 0.7)), dl = (L / n) * 0.6;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        g.add(K.at(K.box(along ? dl : th, 0.03, along ? th : dl, INK, 0.01, { edges: false }), ax + (bx - ax) * t, 0, az + (bz - az) * t));
      }
    }
    return noShadow(g);
  }
  // 线程小人：站着 = 在跑，躺下 = 在等；头顶一块两行的牌子：哪个线程、此刻什么状态
  const BUB = 1.5;
  function pawn(parent, col, name, states, off = 0.6) {   // off：头顶牌子往 +x 偏多少
    const g = put(parent, new T.Group(), 0, 0, 0), body = put(g, new T.Group(), 0, 0, 0);
    body.add(K.cyl(0.36, 0.75, col, { rTop: 0.16, seg: 20 }));
    body.add(K.at(K.solid(new T.SphereGeometry(0.27, 20, 12), col, { edges: false }), 0, 0.95, 0));
    const say = pick(g, off, BUB, 0, Object.fromEntries(Object.keys(states).map((k) => [k, plate([name, states[k]], 3.4, 1.3, col, { h: 0.05, ink: '#ffffff' })])));
    return { g, body, say };
  }
  const lie = (p, k) => { p.body.rotation.z = Math.PI / 2 * k; p.body.position.set(0.6 * k, 0.36 * k, 0); };   // 朝 -x 躺下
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
  const hotPaint = (ms, on) => ms.forEach((m) => K.paint(m, on ? CALL : NAME));   // 指针：平时深灰，这一步被挪动时橙色

  const floor = K.box(W, FT, D, FLOOR, 0.2);
  group.add(floor);
  const A = put(group, new T.Group(), 0, 0, 0), B = put(group, new T.Group(), 0, 0, 0);
  // “假设”：地板四周一圈虚线 + 一条横幅（横幅位置跟着这一步的镜头走）
  const hypoEdge = dashRect(group, -W / 2 + 0.12, -D / 2 + 0.12, W / 2 - 0.12, D / 2 - 0.12, FT + 0.11, 0.13);
  const banner = put(group, new T.Group(), 0, FT, 0);
  banner.add(K.box(6.4, 0.05, 1.3, INK, 0.08));
  const bannerText = pick(banner, 0, 0.05, 0, {
    sync: plate('假设：这次写入要求了 sync', 6.2, 1.1, PAPER, { h: 0.06 }),
    big: plate('假设：一次交来 200000 字节', 6.2, 1.1, PAPER, { h: 0.06 }),
    first: plate('假设：这是进程第一次派活', 6.2, 1.1, PAPER, { h: 0.06 }),
  });

  // ═════════ 甲：字节怎么到磁盘 ═════════
  const ZT = -1.9, BD = 1.5, BH = 0.3, U = 3 / 35;            // 流水线的中线；字节块的深、高；一个字节画多宽
  const HW = 7 * U, PW = 35 * U, RW = HW + PW;                // 头 0.6、数据 3.0、一条记录 3.6
  const SRC0 = -10.15, BUF0 = -5.95, PC0 = 0.95, DK0 = 6.25;  // 四个位置上“第 0 个字节”的 x
  const YP = FT + 0.14, YD = FT + 0.45;                       // 垫板面、盘面的高度
  const X0 = { src: SRC0, buf: BUF0, pc: PC0, disk: DK0 }, Y0 = { src: YP, buf: YP, pc: YP, disk: YD };
  const TX0 = BUF0 - 0.15, TX1 = TX0 + 5.6, TD = BD + 0.2, TXM = (TX0 + TX1) / 2;   // 托盘
  const WRX = 0.2, FSX = 5.3, FDX = (WRX + FSX) / 2, FDZ = -0.42;                   // 两条系统调用横条、fd_ 名牌
  const DKX = DK0 + RW / 2, DKR = 2.05;
  const LZ0 = -4.1, LZ1 = ZT - TD / 2, LZ = (LZ0 + LZ1) / 2, LH = 0.5;              // 每一站靠里的那条名字台沿
  const ZV = 1.65, RD = 1.3, ZF = 3.4;                        // 判断牌 / 耐久牌那一排的 z、深；最前一排的 z
  // 台沿：大字是这一站的名字，小字是补充
  function ledge(parent, main, sub, x0, x1, col) {
    const g = put(parent, new T.Group(), (x0 + x1) / 2, FT, LZ), w = x1 - x0, d = LZ1 - LZ0, ink = K.inkOn(col);
    g.add(K.box(w, LH, d, col, 0.06));
    g.add(K.at(silk(main, w - 0.12, d * 0.58, { ink }), 0, LH + 0.012, -d * 0.19));
    if (sub) g.add(K.at(silk(sub, w - 0.12, d * 0.36, { ink }), 0, LH + 0.012, d * 0.3));
    return noShadow(g);
  }

  // 来料台 + 调用方线程
  put(A, K.box(RW + 0.2, 0.14, TD, PALE, 0.06), SRC0 + RW / 2, FT, ZT);
  const srcName = pick(A, 0, 0, 0, {
    rec: ledge(A, '日志模块交来的记录', '头 7 + 数据 35 = 42 字节', SRC0 - 0.1, SRC0 + RW + 0.1, PALE),
    big: ledge(A, '假设的一次 Append', '共 200000 字节', SRC0 - 0.1, SRC0 + RW + 0.1, PALE),
  });
  const callerA = pawn(A, CALL, '调用方线程 A', { log: '正在写日志' });
  callerA.g.position.set(SRC0 + 0.3, FT, 3.4);
  callerA.say('log');
  // 托盘 buf_：三面有沿，朝 ::write 的一头敞着；折断线右边是其余六万多字节
  put(A, K.box(TX1 - TX0, 0.14, TD, color, 0.05), TXM, FT, ZT);
  put(A, K.box(TX1 - TX0, 0.22, 0.07, DARK, 0.02), TXM, YP, ZT + TD / 2 - 0.035);
  put(A, K.box(0.07, 0.22, TD, DARK, 0.02), TX0 + 0.035, YP, ZT);
  const BRK = BUF0 + RW + 0.22, brk = put(A, new T.Group(), 0, 0, 0);
  for (const dx of [0, 0.16]) put(brk, K.box(0.05, 0.03, BD + 0.1, INK, 0.01, { edges: false }), BRK + dx, YP, ZT).rotation.y = 0.3;
  put(A, silk('65536', 0.7, BD - 0.1, { rot: true }), TX1 - 0.5, YP + 0.012, ZT);
  const bufName = pick(A, 0, 0, 0, {
    rec: ledge(A, 'buf_：64KB 的写缓冲', '折断线左边只是前 42 字节（放大画）', TX0, TX1, color),
    big: ledge(A, 'buf_：64KB 的写缓冲', '这几步里整个托盘 = 65536 字节', TX0, TX1, color),
  });
  // 两条系统调用 + 它们共用的 fd_ + 页缓存 + 盘：常驻的结构，一开场就在
  const wrStrip = put(A, duo('::write', 0.9, 2.2, STEEL, CALL, { rot: true }), WRX, FT, ZT);   // 亮橙色 = 这一步正在执行
  put(A, K.box(RW + 0.2, 0.14, TD, STEEL, 0.06), PC0 + RW / 2, FT, ZT);
  ledge(A, '页缓存', '操作系统的内存', PC0 - 0.1, PC0 + RW + 0.1, STEEL);
  put(A, plate('fd_：000041.log 的文件描述符', FSX - WRX + 0.9, 0.64, NAME), FDX, FT, FDZ);
  const fsStrip = put(A, duo('fdatasync', 0.9, 2.2, STEEL, CALL, { rot: true }), FSX, FT, ZT);
  [DISKC, K.shade(DISKC, 0.75), DISKC].forEach((c, i) => put(A, K.cyl(DKR - (i === 1 ? 0.06 : 0), 0.15, c, { seg: 48 }), DKX, FT + i * 0.15, ZT));
  put(A, silk('盘 · 000041.log', 3.2, 0.82, { ink: '#ffffff' }), DKX, YD + 0.012, ZT + 1.1);
  // 三个位置各一块“丢不丢”的牌；橙框框住数据此刻所在的那一块
  const durG = put(A, new T.Group(), 0, FT, ZV), DURX = { buf: TXM, pc: PC0 + RW / 2, disk: DKX };
  put(durG, plate(['在 buf_ 里：进程崩溃就丢', '机器掉电也丢'], 4.6, RD, PAPER), DURX.buf, 0, 0);
  put(durG, plate(['在页缓存里：进程崩溃不丢', '机器掉电可能丢'], 4.6, RD, PAPER), DURX.pc, 0, 0);
  put(durG, plate(['在盘上：进程崩溃不丢', '机器掉电也不丢'], 4.0, RD, PAPER), DURX.disk, 0, 0);
  const hereF = put(A, K.box(4.9, 0.05, RD + 0.3, CALL, 0.08), 0, FT, ZV);
  // 字节块：头和数据（中性色）；这一步正在被拷的那块底下垫一圈橙边
  function block(lines, w, col, rot) {
    const g = put(A, new T.Group(), 0, 0, ZT), hot = K.box(w + 0.18, BH * 0.5, BD + 0.18, CALL, 0.06, { edges: false });
    g.add(K.at(hot, 0, -0.02, 0), plate(lines, w - 0.04, BD, col, { h: BH, r: 0.04, rot }));
    g.userData.hot = hot;
    return noShadow(g);
  }
  const hdr = block('头 7 字节', HW, HDRC, true);
  const pay = block(['数据 35 字节', 'kiwi · fig · lime'], PW, PAPER);
  // 副本：拷走之后留在原处的那份——更淡、更薄，印着“副本”
  function copyAt(w, x, y, lines = '副本') {
    const g = put(A, new T.Group(), x, y, ZT), rot = w < 1.4;
    lines = [].concat(lines);
    g.add(K.box(w - 0.04, 0.1, BD, COPYC, 0.04));
    lines.forEach((t, i) => g.add(K.at(silk(t, rot ? 0.5 : Math.min(w - 0.25, 4.8), rot ? BD - 0.2 : 0.55, { rot, ink: '#5c636a' }),
      0, 0.112, rot ? 0 : (i - (lines.length - 1) / 2) * 0.6)));
    return noShadow(g);
  }
  const copy = (place, isHdr) => copyAt(isHdr ? HW : PW, X0[place] + (isHdr ? HW / 2 : HW + PW / 2), Y0[place]);
  const gh = { srcH: copy('src', 1), srcP: copy('src', 0), bufH: copy('buf', 1), bufP: copy('buf', 0), pcH: copy('pc', 1), pcP: copy('pc', 0) };
  // pos_：托盘里一道隔板 + 伸到前面的一块名牌（牌子在隔板左边），写着当前的值
  const posG = put(A, new T.Group(), 0, 0, 0), ZE = ZT + TD / 2;
  const posParts = [
    put(posG, K.box(0.07, BH, TD + 0.06, NAME, 0.01, { edges: false }), 0.035, YP, ZT),   // 不比字节块高，免得挡住它左边那块的字
    put(posG, K.box(0.1, 0.06, 0.4, NAME, 0.01, { edges: false }), 0.03, FT, ZE + 0.2),
  ];
  const posText = pick(posG, -1.05, FT, ZE + 0.7, {
    0: plate('pos_ = 0', 2.1, 0.64, NAME), 7: plate('pos_ = 7', 2.1, 0.64, NAME), 42: plate('pos_ = 42', 2.1, 0.64, NAME),
    back: plate('pos_：65536 → 0', 3.0, 0.64, NAME),
  });
  posText.g.children[3].position.x = -0.45;
  // data / size：WriteUnbuffered 的两个变量，一面小旗（牌子在旗杆右边、比 pos_ 的牌子靠外一排）
  const dataG = put(A, new T.Group(), 0, 0, 0);
  const dataParts = [put(dataG, K.box(0.1, 0.06, 1.08, NAME, 0.01, { edges: false }), 0.1, FT, ZE + 0.54)];
  const dataText = pick(dataG, 1.5, FT, ZE + 1.4, {
    42: plate('data，size = 42', 3.0, 0.64, NAME), 0: plate('data，size = 0', 3.0, 0.64, NAME),
  });
  // 大块写入（假设的另一次 Append）：来料分成先后两截
  const B1 = 65536 / 200000 * RW, B2 = RW - B1, OY = 0.45, OZ = ZT + TD / 2 + 0.3;   // 直写的那条路贴着托盘外沿绕过去，不压托盘里的字
  const big = {
    srcA: put(A, plate('65536', B1 - 0.04, BD, PAPER, { h: BH, r: 0.04, rot: true }), SRC0 + B1 / 2, YP, ZT),
    srcB: put(A, plate(['后面还有', '134464 字节'], B2 - 0.04, BD, PAPER, { h: BH, r: 0.04 }), SRC0 + B1 + B2 / 2, YP, ZT),
    srcAg: copyAt(B1, SRC0 + B1 / 2, YP),
    srcBg: copyAt(B2, SRC0 + B1 + B2 / 2, YP),
    buf: copyAt(TX1 - TX0 - 0.3, TXM + 0.05, YP, ['副本：这 65536 字节', '已整个写出，不再算数']),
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
    r6: [['size：42 − 42 = 0', '→ 不用再写，出循环'], 4.4, -4.3, ZF],
    r8: [['要求 sync 了吗？没有', '→ 不等落盘，写日志到此返回'], 5.6, 2.6, ZF],
    r9: [['pos_ 对 0：缓冲是空的', '→ Sync 里再 Flush 一次也没东西写'], 6.4, -2.6, ZF],
    r10: [['fdatasync 返回 0', '→ 盘上写好了，Sync 才返回'], 5.4, 0.8, ZF],
    r11: [['200000 对 空位 65536', '→ 只拷得下 65536'], 4.6, -6.7, ZV],
    r12: [['还剩 134464，不是 0', '→ 先 FlushBuffer 把缓冲写出'], 5.4, -6.3, ZV],
    r13: [['134464 对 65536：不小于', '→ 不进 buf_，直接 ::write'], 5.4, -6.3, ZV],
  };
  const resA = {};
  for (const k of Object.keys(RA)) resA[k] = put(A, plate(RA[k][0], RA[k][1], RD, INK), RA[k][2], FT, RA[k][3]);

  // ═════════ 乙：一件活怎么交到后台线程手里 ═════════
  const YI = FT + 0.1, YQ = YI + 0.14;                        // 两块台面、料架面
  const DBX = -8.3, EX = 0.6, CVX = 8.2;                      // DBImpl 的锁、Env 的锁、条件变量各自的中线
  const LKZ = -3.7, LBZ = -2.67, HDZ = -1.72;                 // 挂锁、锁名牌、“在谁手里”牌的 z
  const QX = 3.2, QZ = 1.2, QS = 2.3, FLZ = -0.75;            // 料架的中心、一格的宽；标志那一排的 z
  const ZFB = 3.5;                                            // 乙里最前一排（台子外面的地板上）的 z
  put(B, K.box(5.3, 0.1, 6.9, PALE, 0.15), -7.65, FT, -0.65);
  put(B, silk('DBImpl 这边', 0.7, 2.6, { rot: true }), -9.75, YI + 0.012, 0.05);
  put(B, K.box(14.9, 0.1, 6.9, color, 0.15), 2.85, FT, -0.65);
  put(B, silk('Env 里面', 2.4, 0.8), 8.6, YI + 0.012, -0.9);
  // 挂锁：有人拿着时锁梁落下、锁身涂成拿锁线程的颜色、跟到那个线程身边
  function padlock(parent) {
    const g = put(parent, new T.Group(), 0, YI, 0), body = K.box(1.1, 0.62, 0.6, STEEL, 0.08);
    const shackle = K.solid(new T.TorusGeometry(0.3, 0.075, 8, 20, Math.PI), K.shade(STEEL, 0.6), { edges: false });
    g.add(body, shackle);
    return { g, body, shackle };
  }
  const HOLD = { none: STEEL, caller: CALL, bg: BGC };
  const holders = (parent, x, w) => pick(parent, x, YI, HDZ, {
    none: plate('没人拿着', w, 0.64, PAPER, { ink: STEEL }),
    caller: plate('在调用方线程手里', w, 0.64, PAPER),
    bg: plate('在后台线程手里', w, 0.64, PAPER),
  });
  // DBImpl 的大锁（一开场就在）
  const dbLock = padlock(B);
  put(B, plate(['DBImpl 的大锁', 'mutex_'], 3.0, 1.26, NAME), DBX, YI, LBZ);
  const dbHolder = holders(B, DBX, 3.0);
  // Env 自己的锁 + 标志（第 17 步出场）
  const lv1 = put(B, new T.Group(), 0, 0, 0);
  const envLock = padlock(lv1);
  put(lv1, plate(['Env 自己的锁', 'background_work_mutex_'], 4.4, 1.26, NAME), EX, YI, LBZ);
  const envHolder = holders(lv1, EX, 4.4);
  put(lv1, plate('started_background_thread_', 5.0, 0.64, NAME), EX + 0.3, YI, FLZ);
  const FVX = EX + 0.3 + 2.5 + 1.35;
  const flagText = pick(lv1, FVX, YI, FLZ, {
    true: plate('= true', 2.5, 0.64, GOLD),                   // 金 = 早就定下、不再动
    flip: plate('false → true', 2.5, 0.64, CALL),             // 橙 = 这一步正在改
  });
  // 工作队列 + 条件变量（第 18 步出场）
  const lv2 = put(B, new T.Group(), 0, 0, 0);
  put(lv2, K.box(8.0, 0.14, 1.7, DARK, 0.06), QX, YI, QZ);
  put(lv2, plate('队尾', 0.56, 1.5, GRAYL, { rot: true, h: 0.05 }), QX - 3.68, YQ, QZ);
  put(lv2, plate('队首', 0.56, 1.5, GRAYL, { rot: true, h: 0.05 }), QX + 3.68, YQ, QZ);
  for (const i of [-1, 0, 1]) put(lv2, K.box(QS - 0.12, 0.07, 1.44, '#e9ecef', 0.05), QX + i * QS, YQ, QZ);
  put(lv2, plate('background_work_queue_', 4.6, 0.64, NAME), QX, YI, QZ + 1.22);
  const cvPlate = put(lv2, duo(['条件变量：没活时睡在这', 'background_work_cv_'], 4.0, 1.26, NAME, CALL), CVX, YI, LBZ);
  // 一件活：函数 + 参数；这一步被挪动时底下垫一圈橙边
  const item = put(B, new T.Group(), 0, 0, 0), itemHot = K.box(2.4, 0.05, 1.62, CALL, 0.08, { edges: false });
  item.add(itemHot);
  item.add(K.at(plate('函数 BGWork', 2.1, 0.64, HDRC, { h: 0.24 }), 0, 0.05, -0.33), K.at(plate('参数 this', 2.1, 0.64, PAPER, { h: 0.18 }), 0, 0.05, 0.33));
  const ISPOT = { hand: [-7.9, YI, 1.9], handIn: [-3.1, YI, 1.5], queue: [QX + QS, YQ + 0.02, QZ], vars: [8.9, YI, 1.6], carry: [-3.1, YI, 1.5], bench: [-7.9, YI, 1.9] };
  // 两个小人，头顶各一块状态牌
  const callerB = pawn(B, CALL, '调用方线程', { db: '拿着 DBImpl 的大锁', both: '两把锁都拿着', still: '回来了，大锁还在手里', log: '放开大锁，去写日志', away: '在别处写日志' }, 1.1);
  const bgB = pawn(B, BGC, '后台线程', { sleep: '睡着，等活', wake: '被叫醒，等 Env 的锁', held: '拿着 Env 的锁', carry: '带着这件活去调用', dbwait: '等 DBImpl 的大锁', work: '拿到大锁，在干活', fresh: '刚建好，等 Env 的锁' }, 1.1);
  const WAITS = new Set(['sleep', 'wake', 'dbwait', 'fresh']);    // 这几种状态下后台线程躺着
  // 站位都挑过：小人和它头顶的牌子从默认视角看不压住别的字。log 在台子外面的地板上（调用方离开去写日志）
  const SPOT = { dbHome: [-5.75, 0.8], envIn: [-3.3, -2.2], log: [-10.0, 3.6],
    sleep: [CVX - 2.6, -2.9], envWait: [EX + 3.4, -2.9], carry: [-3.1, -0.6], dbWait: [-5.4, -2.9], work: [-5.75, 0.8] };
  const SAYX = { log: 0.2 };                                   // 站在 log 时头顶牌子少往右偏，免得压住那件活
  // 挂锁在原位 / 跟在某个站位的小人身边时摆在哪
  const LOCKAT = { home: { db: [DBX, LKZ], env: [EX, LKZ] },
    dbHome: { db: [-5.55, 2.25] }, work: { db: [-5.55, 2.25] }, envIn: { db: [-2.7, -0.9], env: [-3.9, -0.6] }, envWait: { env: [4.15, -1.6] } };
  // 判断牌（墨色）和后台线程的两个局部变量（名牌）
  const RB = {
    q15: [['建过后台线程了吗？true', '→ 跳过，不用再建'], 5.4, 2.6, QZ + 0.2, INK],
    q16: [['队列空吗？空', '→ 发 Signal，叫醒睡着的线程'], 5.6, QX, ZFB, INK],
    q18: [['队列空吗？不空', '→ 不再睡，往下走'], 4.6, QX, ZFB, INK],
    v19: [['background_work_function', 'background_work_arg'], 5.0, 7.6, ZFB, NAME],
    q21: [['大锁在谁手里？调用方', '→ BackgroundCall 停在第一行等'], 5.6, -7.5, ZFB, INK],
    q23: [['队列空吗？空', '→ Wait()：睡下，并放开 Env 的锁'], 6.0, QX, ZFB, INK],
    q24: [['建过后台线程了吗？false', '→ 改成 true，建一个，detach'], 5.6, 5.2, ZFB, INK],
  };
  const resB = {};
  for (const k of Object.keys(RB)) resB[k] = put(B, plate(RB[k][0], RB[k][1], RD, RB[k][4]), RB[k][2], RB[k][3] < 2.9 ? YI : FT, RB[k][3]);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   scene 'io' | 'bg'   演哪件事（默认 'io'）     show [键]   这一步露哪几块判断牌
  //   hypo 'sync' | 'big' | 'first'   这一步是假设：地板四周一圈虚线 + 横幅；bn [x, z] 横幅放哪
  //   甲：hdr / pay 'src' | 'buf' | 'pc' | 'disk' | 'none'   头 / 数据那块字节此刻在哪（默认 'src'）；离开过的站自动留“副本”
  //       hot ['hdr', 'pay']   这一步正在被拷的块（垫橙边）   lift 1 头被拿起来   ghost 1 buf_ 里那份副本还在（pos_ 归零前）
  //       pos 0 | 7 | 42 | 'back'   pos_ 的牌子    pm 1   pos_ 这一步被改（隔板变橙）
  //       data 字节偏移 + size 42 | 0   data 小旗指在哪、写着还剩多少（缺省 = 不显示）   dm 1   data 这一步被改
  //       wr / fs 1   ::write / fdatasync 正在执行    dur 1 露出三块“丢不丢”的牌   here 'pc' | 'disk'   橙框框住哪一块
  //       big 1 | 2 | 3   大块写入演到哪：1 来料摆好，2 前 65536 已经过缓冲写出，3 后 134464 直接写出
  //   乙：b 0 | 1 | 2     Env 里的道具出到哪（1 加锁和标志，2 加队列和条件变量）
  //       caller / bgp   两个小人各站哪（SPOT 的键）   cb / bb   各自头顶状态牌的键（bb 是等待类的就躺下）
  //       lock / dbmu 'caller' | 'bg'   Env 的锁 / DBImpl 的大锁被谁拿着（缺省 = 没人）
  //       flag 'true' | 'flip'   标志牌上的字      sig 1   条件变量这一步刚发过信号
  //       item 'hand' | 'handIn' | 'queue' | 'vars' | 'carry' | 'bench'   那件活在哪（缺省 = 不显示）   hi 1   它这一步在挪
  const MOVERS = [['hs', ['hx', 'hy']], ['ps', ['px', 'py']], ['ds', ['dx']], ['is', ['ix', 'iy', 'iz']]];
  function lockAt(which, who, s) {
    if (!who) return LOCKAT.home[which];
    const spot = who === 'caller' ? s.caller || 'dbHome' : s.bgp || 'sleep';
    return LOCKAT[spot][which];
  }
  function pose(s) {
    const n = {}, hp = s.hdr || 'src', pp = s.pay || 'src', b = s.b || 0;
    n.hs = hp === 'none' ? 0 : 1; n.hx = (X0[hp] ?? SRC0) + HW / 2; n.hy = (Y0[hp] ?? YP) + (s.lift ? 0.3 : 0);
    n.ps = pp === 'none' ? 0 : 1; n.px = (X0[pp] ?? SRC0) + HW + PW / 2; n.py = Y0[pp] ?? YP;
    n.fx = BUF0 + (typeof s.pos === 'number' ? s.pos : 0) * U;
    n.ds = s.data != null ? 1 : 0; n.dx = BUF0 + (s.data || 0) * U;
    n.dur = s.dur ? 1 : 0;
    n.l1 = b >= 1 ? 1 : 0; n.l2 = b >= 2 ? 1 : 0;
    [n.cx, n.cz] = SPOT[s.caller || 'dbHome'];
    [n.bx, n.bz] = SPOT[s.bgp || 'sleep'];
    n.bl = WAITS.has(s.bb || 'sleep') ? 1 : 0;
    n.is = s.item ? 1 : 0; [n.ix, n.iy, n.iz] = ISPOT[s.item || 'hand'];
    [n.dlx, n.dlz] = lockAt('db', s.dbmu, s); [n.elx, n.elz] = lockAt('env', s.lock, s);
    n.eo = s.lock ? 0 : 1; n.do = s.dbmu ? 0 : 1;             // 两把挂锁的锁梁：1 = 抬起（没人拿）
    const [bnx, bnz] = s.bn || [0, 0];
    return { n, d: { io: (s.scene || 'io') === 'io', pos: s.pos ?? 0, size: s.size ?? 42, show: new Set(s.show || []), wr: !!s.wr, fs: !!s.fs,
      hot: new Set(s.hot || []), pm: !!s.pm, dm: !!s.dm,
      here: s.here || null, big: s.big || 0, hypo: s.hypo || null, bnx, bnz,
      srcH: hp !== 'src' && hp !== 'none', srcP: pp !== 'src' && pp !== 'none', bufG: !!s.ghost, pcG: hp === 'disk',
      cs: s.caller || 'dbHome', lock: s.lock || 'none', dbmu: s.dbmu || 'none', flag: s.flag || 'true', sig: !!s.sig, item: s.item || null, hi: !!s.hi,
      cb: s.cb || 'db', bb: s.bb || 'sleep' } };
  }
  function shackle(l, open) { l.shackle.position.set(0.14 * open, 0.58 + 0.26 * open, 0); }
  function apply({ n, d }) {
    A.visible = d.io; B.visible = !d.io;
    hypoEdge.visible = banner.visible = !!d.hypo; banner.position.set(d.bnx, FT, d.bnz); if (d.hypo) bannerText(d.hypo);
    // 甲
    hdr.position.set(n.hx, n.hy, ZT); vis(hdr, n.hs); hdr.userData.hot.visible = d.hot.has('hdr');
    pay.position.set(n.px, n.py, ZT); vis(pay, n.ps); pay.userData.hot.visible = d.hot.has('pay');
    gh.srcH.visible = d.srcH; gh.srcP.visible = d.srcP; gh.bufH.visible = gh.bufP.visible = d.bufG; gh.pcH.visible = gh.pcP.visible = d.pcG;
    posG.position.x = n.fx; posText(d.pos); hotPaint(posParts, d.pm);
    dataG.position.x = n.dx; vis(dataG, n.ds); dataText(d.size); hotPaint(dataParts, d.dm);
    wrStrip.userData.lit(d.wr); fsStrip.userData.lit(d.fs);
    vis(durG, n.dur); hereF.visible = !!d.here && n.dur > 0.5; if (d.here) hereF.position.x = DURX[d.here];
    srcName(d.big ? 'big' : 'rec'); bufName(d.big ? 'big' : 'rec'); brk.visible = !d.big;
    big.srcA.visible = d.big === 1; big.srcB.visible = d.big === 1 || d.big === 2;
    big.srcAg.visible = d.big >= 2; big.srcBg.visible = d.big === 3;
    big.buf.visible = big.pcA.visible = d.big >= 2; big.pcB.visible = big.arrow.visible = d.big === 3;
    for (const k of Object.keys(resA)) resA[k].visible = d.show.has(k);
    // 乙
    for (const k of Object.keys(resB)) resB[k].visible = d.show.has(k);
    vis(lv1, n.l1); vis(lv2, n.l2);
    callerB.g.position.set(n.cx, n.cz > 2.9 ? FT : YI, n.cz); callerB.say(d.cb);
    bgB.g.position.set(n.bx, YI, n.bz); bgB.say(d.bb); lie(bgB, n.bl);
    item.position.set(n.ix, n.iy, n.iz); vis(item, n.is);
    itemHot.visible = d.hi; callerB.say.g.position.x = SAYX[d.cs] ?? 1.1;
    dbLock.g.position.set(n.dlx, YI, n.dlz); envLock.g.position.set(n.elx, YI, n.elz);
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
  const head = (k) => [SPOT[k][0] + (SAYX[k] ?? 1.1), YI + BUB + 0.07, SPOT[k][1]];         // 某个站位上小人头顶的状态牌
  const holderAt = (x) => [x, YI + 0.1, HDZ];
  const lockOf = (spot, which) => [LOCKAT[spot][which][0], YI + 0.4, LOCKAT[spot][which][1]];
  const V = { left: [-10.5, -4.2, -0.2, 2.4], tray: [-6.4, -4.2, 0.9, 2.4], loop: [-6.6, -4.2, 0.9, 4.1], mid: [-6.4, -4.2, 5.0, 2.4],
    three: [-6.4, -4.2, 10.4, 4.2], right: [-2.1, -4.2, 10.4, 4.2], leftF: [-10.5, -4.2, -0.2, 4.2], bigV: [-10.5, -4.2, 5.0, 4.2],
    envL: [-4.8, -4.2, 6.6, 3.0, 2.2], envR: [-0.9, -4.2, 10.4, 4.2, 2.2], envAll: [-4.8, -4.2, 10.4, 4.2, 2.2], hand: [-6.6, -4.2, 7.4, 3.0, 2.2],
    take: [1.0, -4.2, 10.4, 4.2, 2.2], db: [-10.4, -4.2, -1.4, 4.2, 2.2] };
  const BUFS = { hdr: 'buf', pay: 'buf', pos: 42 }, PC = { hdr: 'pc', pay: 'pc', pos: 0, dur: 1, here: 'pc' };
  const BIG = { hdr: 'none', pay: 'none', hypo: 'big', bn: [-4.0, ZF] };
  const E0 = { scene: 'bg', dbmu: 'caller', flag: 'true', bgp: 'sleep', bb: 'sleep' };              // 调用方拿着大锁，后台线程睡着
  const E1 = { ...E0, b: 2, caller: 'dbHome', cb: 'still', bgp: 'envWait', bb: 'wake' };          // Schedule 返回之后
  const steps = [
    { title: '一条记录要走的路',
      text: '线程 A 是写队列的队首，已经把三个线程的写入合成一个批次、放开了大锁，交给日志模块编成一条 42 字节的日志记录，要写进日志文件 000041.log。日志模块把它交给 Env 的文件对象（PosixWritableFile）：先 Append 7 字节的头，再 Append 35 字节的数据，最后 Flush。画面从左到右就是这些字节要走的路：来料台 → 文件对象自己的缓冲 buf_ → 系统调用 ::write → 操作系统的页缓存 → 系统调用 fdatasync → 盘。这一路都是线程 A 自己在跑；写完日志，它再把批次插进内存表。',
      code: ['db/log_writer.cc', 99, 103],
      state: {},
      notes: [
        { at: [SRC0 + RW / 2, FT + LH + 0.1, LZ], title: '要写的那条记录', text: '7 字节的头在左，35 字节的数据在右，装着 kiwi、fig、lime 三条写入。' },
        { at: [TXM, FT + LH + 0.1, LZ], title: '先进缓冲', text: '两次 Append 都只是拷进这块内存；Flush 时才第一次找操作系统。' },
        { at: [DKX, YD + 0.03, ZT], title: '最后才到盘上', text: '要不要等它真正写到盘上，看这次写入是否要求了 sync。' },
      ] },
    { title: '交来 7 字节的头：能拷多少', view: V.left,
      text: '日志模块先交来 7 字节的头。Append 不马上找操作系统，而是先算这次能往缓冲 buf_ 里拷多少：buf_ 一共 65536 字节（64KB），pos_ 记着已经攒到哪，现在是 0，空位比 7 大得多，7 个字节全放得下。',
      code: ['util/env_posix.cc', 293, 298],
      state: { lift: 1, show: ['r1'] },
      notes: [
        { at: [TXM, FT + LH + 0.1, LZ], title: 'buf_：写缓冲', text: '每个打开着的可写文件自带这一块 65536 字节的内存。托盘没按比例画：折断线左边那一段只是它最前面的 42 个字节，放大了约一千倍；折断线右边代表其余的六万多字节。' },
        { at: posAt(0), title: 'pos_：攒到哪了', text: 'buf_ 里从开头到 pos_ 之前，是攒着还没交出去的字节。托盘里那道深灰隔板就立在 pos_ 的位置上。' },
        { at: [SRC0 + HW / 2, YP + 0.3 + BH + 0.03, ZT], title: '7 字节的头', text: '校验和 4 字节 + 长度 2 字节 + 类型 1 字节，日志模块已经填好。' },
      ] },
    { title: '头拷进 buf_，pos_ 到 7', view: V.left,
      text: 'memcpy（内存拷贝）把这 7 个字节拷到 buf_ 里 pos_ 指的地方，pos_ 往后移 7。要写的已经一个不剩（write_size 减到 0），Append 直接返回。此刻一个字节都还没交给操作系统，文件一点没变。来料台上留下一块印着“副本”的淡色薄块：拷贝不会让原件消失，后面每一站都这样画。',
      code: ['util/env_posix.cc', 299, 305],
      state: { hdr: 'buf', pos: 7, pm: 1, hot: ['hdr'], show: ['r2'] },
      notes: [
        { at: onBlock('buf', 3.5), title: '只是进程里的一次拷贝', text: '没有系统调用，所以很快。代价是：这时进程一崩，这 7 个字节就没了。' },
        { at: posAt(7), title: 'pos_ = 7', text: '隔板跟着往后挪了 7 个字节（橙色 = 这一步刚挪过）。' },
        { at: [SRC0 + HW / 2, YP + 0.13, ZT], title: '留在原处的副本', text: '已经拷走、这里不再需要的那份。' },
      ] },
    { title: '数据 35 字节照样拷进来', view: V.left,
      text: '日志模块紧接着第二次调 Append，交来记录的数据部分：35 字节，是三条写入合成的一个批次（12 字节的批次头，加 kiwi、fig、lime 各 8、7、8 字节）。走的还是刚才那几行：35 比剩下的空位 65529 小得多，全拷进 buf_，pos_ 从 7 移到 42，返回。',
      code: ['util/env_posix.cc', 298, 305],
      state: { ...BUFS, pm: 1, hot: ['pay'], show: ['r3'] },
      notes: [
        { at: onBlock('buf', 24), title: '整条记录都在缓冲里', text: '7 + 35 = 42 个字节，头和数据挨着放，仍然没有出进程。卡片的大小不代表字节多少：这两块正好铺到折断线，只因为折断线左边画的就是前 42 个字节。' },
        { at: posAt(42), title: 'pos_ = 42', text: '两次 Append 之后攒了 42 个字节，等着一起交出去。' },
      ] },
    { title: 'Flush：把缓冲交出去', view: V.tray,
      text: '日志模块每写出一段记录就调一次 Flush（db/log_writer.cc 第 103 行；这条 42 字节的记录只有一段）。Flush 就是 FlushBuffer：把 buf_ 里攒着的 pos_ 个字节整个交给 WriteUnbuffered。后者有两个变量：data 指着还没写出去的第一个字节，现在是 buf_ 的开头；size 是还剩多少没写，现在是 42。',
      code: ['util/env_posix.cc', 354, 355],
      state: { ...BUFS, data: 0, size: 42, dm: 1 },
      notes: [
        { at: dataAt(0), title: 'data 和 size', text: '小旗：旗杆立在 data 指的那个字节上（现在是第 0 个），名牌上写着 size。' },
        { at: posAt(42), title: 'size 就是 pos_', text: '要交出去的正是 buf_ 里攒着的那 42 个字节。' },
      ] },
    { title: '::write：交给操作系统', view: V.mid,
      text: 'WriteUnbuffered 调系统调用（进程请操作系统办事的入口）::write(fd_, data, 42)：请操作系统把 data 起的 42 个字节接着写进 fd_ 指的那个文件，也就是 000041.log。这次系统一口气全收下，返回 42。字节进了操作系统的页缓存——那是系统的内存，还不是盘。buf_ 里留下一份副本：系统拿走的是拷贝。',
      code: ['util/env_posix.cc', 360, 362],
      state: { hdr: 'pc', pay: 'pc', hot: ['hdr', 'pay'], ghost: 1, pos: 42, data: 0, size: 42, wr: 1, show: ['r5'] },
      notes: [
        { at: [WRX, FT + 0.1, ZT + 0.8], title: '第一次出进程', text: '整条流水线上，到这一步才第一次找操作系统。之前的两次 Append 都只是内存拷贝。' },
        { at: [FDX, FT + 0.1, FDZ], title: 'fd_：文件描述符', text: '打开 000041.log 时操作系统给的一个整数，之后每次系统调用都靠它指明是哪个文件。' },
        { at: [PC0 + RW / 2, FT + LH + 0.1, LZ], title: '页缓存', text: '操作系统替文件攒数据的内存。数据到了这里，写盘就是操作系统的事了。' },
      ] },
    { title: '循环收尾：一圈就写完', view: V.loop,
      text: '::write 外面套着一个循环，因为系统不保证一次写完：返回负数而错误是 EINTR（被信号打断，什么都没写），就原样再调一次；否则把 data 往后移、size 减掉这次写出去的字节数，size 没到 0 就接着写剩下的。这次 data 前移 42，size = 42 − 42 = 0，一圈就出循环，返回成功。',
      code: ['util/env_posix.cc', 363, 372],
      state: { hdr: 'pc', pay: 'pc', ghost: 1, pos: 42, data: 42, size: 0, dm: 1, show: ['r6'] },
      notes: [
        { at: dataAt(42), title: 'data 前移 42，size 归 0', text: '小旗从第 0 个字节挪到了第 42 个字节。要是系统只收下一部分，它会停在半路，size 还大于 0，下一圈从那里接着写。' },
        { at: resAt(RA, 'r6'), title: '别的错误才算失败', text: 'EINTR 之外的错误直接返回失败，不重试。' },
      ] },
    { title: 'pos_ 归零，缓冲腾空', view: V.tray,
      text: '回到 FlushBuffer：WriteUnbuffered 返回后，把 pos_ 置 0。从这一刻起 buf_ 里那 42 个旧字节不再算数，所以画面上把 buf_ 里的副本拿掉了；内存里其实没有擦，下一条记录来了直接盖在上面。Flush 返回，日志模块这条记录就写完了。',
      code: ['util/env_posix.cc', 355, 357],
      state: { hdr: 'pc', pay: 'pc', pos: 0, pm: 1 },
      notes: [
        { at: posAt(0), title: 'pos_ = 0', text: '隔板回到托盘开头，整块缓冲又可以从头用。' },
      ] },
    { title: '此刻数据在哪：页缓存', view: V.three,
      text: '这次写入没有要求 sync（sync 的意思是：等数据真正落到盘上才算写完），所以 Env 这边到此为止，控制权回到上层。这时那 42 个字节在操作系统的页缓存里，盘上还没有：LevelDB 进程哪怕马上崩溃，操作系统照样会把它们写到盘上，不丢；可要是整台机器掉电，页缓存跟着没了，这条记录就可能丢。',
      code: ['include/leveldb/options.h', 176, 179],
      state: { ...PC, show: ['r8'] },
      notes: [
        { at: [DURX.pc, FT + 0.1, ZV], title: '数据停在这', text: '橙框框住的是数据现在所在的地方。不要求 sync 的写入，扛崩溃的能力和直接调 write() 差不多：扛得住进程崩溃，扛不住掉电。' },
        { at: [DKX, YD + 0.03, ZT], title: '盘上还没有', text: '什么时候真正写盘由操作系统决定，LevelDB 不等。' },
      ] },
    { title: '假设：这次写入要求 sync', view: V.three,
      text: '从这里起是假设（地板四周围上一圈虚线，挂着“假设”横幅）：假如这次写入要求了 sync——示例里并没有。那么日志记录写完之后，上层（数据库的总管 DBImpl）会对这个日志文件多调一步 Sync()。Sync 先保证缓冲里没有剩货，于是再 FlushBuffer 一次；刚才已经 Flush 过，pos_ 是 0，这一次没有东西可写，字节块都没动。下一步才是关键。',
      code: ['db/db_impl.cc', 1238, 1239],
      state: { ...PC, hypo: 'sync', bn: [5.4, ZF], show: ['r9'] },
      notes: [
        { at: [5.4, FT + 0.12, ZF], title: '这是假设', text: '虚线框加这条横幅 = 这一步演的是“如果……会怎样”，不是示例里真实发生的事。' },
        { at: posAt(0), title: '缓冲是空的', text: '要是调 Sync 之前没 Flush 过，攒着的字节会在这里先写出去，保证 sync 的是全部数据。' },
      ] },
    { title: '假设：fdatasync 等盘确认', view: V.right,
      text: 'Sync 接着调 SyncFd，里面是系统调用 fdatasync(fd_)（没有 fdatasync 的系统用 fsync；macOS 上先试 F_FULLFSYNC）。它要求操作系统把这个文件在页缓存里的数据真正写到盘上，写好了才返回。这一等比内存拷贝慢得多，options.h 里也写明 sync 的写入更慢；换来的是机器掉电也不丢。页缓存里留着一份副本：数据是抄到盘上，不是搬走。',
      code: ['util/env_posix.cc', 408, 415],
      state: { hdr: 'disk', pay: 'disk', hot: ['hdr', 'pay'], pos: 0, dur: 1, here: 'disk', fs: 1, hypo: 'sync', bn: [7.0, ZF], show: ['r10'] },
      notes: [
        { at: [FSX, FT + 0.1, ZT + 0.8], title: '等在这一步', text: '线程 A 停在这个系统调用里，直到操作系统说写好了。' },
        { at: [DURX.disk, FT + 0.1, ZV], title: '到盘上了', text: '要求 sync 的写入，扛崩溃的能力和 write() 之后再 fsync() 差不多：机器掉电也不丢。' },
      ] },
    { title: '假设：换成一次 200000 字节', view: V.leftF,
      text: '换一个例子，仍然是假设：刚才那条记录不看了，缓冲是空的（pos_ = 0），这时有人一次 Append 交来 200000 字节。还是先算能拷多少：空位只有 65536，比 200000 小，所以这次只拷得下 65536 字节，后面还有 134464 字节没着落。这三步里托盘没有折断线，整个托盘就代表 65536 字节。',
      code: ['util/env_posix.cc', 293, 298],
      state: { ...BIG, big: 1, pos: 0, show: ['r11'] },
      notes: [
        { at: [SRC0 + B1 / 2, YP + BH + 0.03, ZT], title: '先拷的 65536 字节', text: '正好是整个缓冲的大小。' },
        { at: [SRC0 + B1 + B2 / 2, YP + BH + 0.03, ZT], title: '后面的 134464 字节', text: '200000 − 65536。这两块的宽度是按字节数的比例画的。' },
      ] },
    { title: '假设：填满缓冲，整个写出', view: V.bigV,
      text: '拷 65536 字节把 buf_ 从头填到尾，pos_ 到了 65536；还剩 134464 字节没处放，Append 不能返回。于是先 FlushBuffer：和前面一样用 ::write 把整个缓冲交给操作系统，pos_ 回到 0。托盘里铺满整盘的那一长条，就是刚写出去的 65536 字节留下的副本。',
      code: ['util/env_posix.cc', 299, 311],
      state: { ...BIG, big: 2, pos: 'back', pm: 1, wr: 1, show: ['r12'] },
      notes: [
        { at: [TXM + 0.05, YP + 0.13, ZT], title: '整个缓冲写出去了', text: '这 65536 个字节已经交给操作系统，buf_ 里这份副本不再算数。' },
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
    { title: '第二件事：派活给后台线程', view: [-9.3, -3.6, 8.0, 2.9, 2.2],
      text: '换一块板，讲第二件事；时间也往后跳。后来有一次写入发现内存表（最新数据先放在内存里的那张有序表）写满了，调用方线程把它冻结（不再改）、换上一张新的，接着要找人把冻结的那张写成表文件（磁盘上不再修改的有序文件）。左边这块台子是 DBImpl（数据库的总管）那边：调用方此刻拿着它的大锁 mutex_，DBImpl 的大部分状态都归这把锁保护。右边这块是 Env 里面：Env 的后台线程早就建好了，这会儿没活，躺着睡觉（小人躺下 = 在等，不占 CPU）。',
      code: ['db/db_impl.cc', 668, 669],
      state: { ...E0, caller: 'dbHome', cb: 'db' },
      notes: [
        { at: lockOf('dbHome', 'db'), title: 'DBImpl 的大锁', text: '挂锁涂成橙色、摆在调用方身边 = 调用方线程拿着。这个函数第一行 AssertHeld 就是在确认这一点；后面调 Schedule 的前后它都不放。' },
        { at: head('sleep'), title: '后台线程：睡着', text: '这个进程早就刷过盘，后台线程在第一次派活时就建好了，之后一直活着：有活干活，没活睡觉。' },
      ] },
    { title: '要派的一件活：函数 + 参数', view: V.db,
      text: '调用方不自己干这件活，而是调 Env 的 Schedule，交过去一对东西：一个函数指针 BGWork（内容就是“把冻结的内存表写成表文件”）和一个参数 this（这个数据库对象）。交出去之前先把 background_compaction_scheduled_ 记成 true，免得同一件活被派两次。',
      code: ['db/db_impl.cc', 680, 681],
      state: { ...E0, caller: 'dbHome', cb: 'db', item: 'hand', hi: 1 },
      notes: [
        { at: [ISPOT.hand[0], YI + 0.32, ISPOT.hand[2]], title: '一件活 = 函数 + 参数', text: '上面一块是要调的函数 DBImpl::BGWork，下面一块是调它时传的参数。Env 不需要知道这件活是什么，只管换一个线程来调它。' },
        { at: lockOf('dbHome', 'db'), title: '大锁还拿着', text: '派活这一路，调用方一直拿着 DBImpl 的大锁。' },
      ] },
    { title: '拿 Env 的锁；线程早已建好', view: V.envL,
      text: '调用方带着这一对进了 Schedule。第一件事：锁上 background_work_mutex_。这是 Env 自己的一把锁，只保护 Env 里的三样东西（下面这个标志，和后面要出场的条件变量、工作队列），和 DBImpl 的大锁是两把不同的锁；此刻调用方两把都拿着。拿到锁后先看标志 started_background_thread_：true，后台线程建过了，建线程那几行跳过。',
      code: ['util/env_posix.cc', 817, 820],
      state: { ...E0, b: 1, caller: 'envIn', cb: 'both', lock: 'caller', item: 'handIn', hi: 1, show: ['q15'] },
      notes: [
        { at: lockOf('envIn', 'env'), title: 'Env 的锁：调用方拿着', text: '锁梁落下，锁身涂成橙色，跟到了调用方身边；它在原位留下名牌和“在调用方线程手里”。接下来看标志、发信号、放队列，都在这把锁里做。' },
        { at: [FVX, YI + 0.1, FLZ], title: '标志是 true', text: '金色 = 早就定下、不再改。它在进程第一次派活时从 false 改成 true，见最后一步。' },
        { at: head('envIn'), title: '两把锁都在它手里', text: '身边两把橙色挂锁：大锁和 Env 的锁。' },
      ] },
    { title: '队列是空的：发信号叫醒它', view: V.envAll,
      text: '接着看工作队列 background_work_queue_：空的。队列空，后台线程就可能正睡在条件变量 background_work_cv_ 上等活（条件变量就是“没活时睡在这、有人发信号就醒”的地方），所以发一个 Signal。这一次它确实睡着，被叫醒了；但它醒来得先拿回 Env 的锁才能往下走，而锁还在调用方手里，所以它挪到锁这边，接着躺着等。',
      code: ['util/env_posix.cc', 826, 829],
      state: { ...E0, b: 2, caller: 'envIn', cb: 'both', lock: 'caller', item: 'handIn', sig: 1, bgp: 'envWait', bb: 'wake', show: ['q16'] },
      notes: [
        { at: [CVX, YI + 0.1, LBZ], title: '发了信号', text: '亮橙色 = 这一步刚 Signal 过。它叫醒一个正睡在这个条件变量上的线程。' },
        { at: head('envWait'), title: '醒了，在等 Env 的锁', text: '后台线程从条件变量旁挪到了锁这边：醒是醒了，还动不了，所以仍然躺着。' },
        { at: [QX, YQ + 0.1, QZ], title: '队列不空时不发', text: '队列不空时不用发信号：前面的活还没被取走，后台线程下次在锁里看队列时一定看得到，不会睡过去。画 3 格只为画得下，真实的队列没有长度上限。' },
      ] },
    { title: '活进队列，放锁，返回', view: V.hand,
      text: '把“函数指针 + 参数”这一对做成一个 BackgroundWorkItem，放进队列（队里只有它，所以它就在队首）。然后放开 Env 的锁，Schedule 返回。调用方不等这件活做完，回 DBImpl 那边接着干自己的事——注意它手里还拿着 DBImpl 的大锁。',
      code: ['util/env_posix.cc', 831, 833],
      state: { ...E1, item: 'queue', hi: 1 },
      notes: [
        { at: [QX + QS, YQ + 0.3, QZ], title: '进了队列', text: '这一对一旦做出来就不再改，所以两个线程先后碰它不需要别的保护。' },
        { at: [EX, YI + 0.4, LKZ], title: 'Env 的锁放开了', text: '挂锁回到原位，锁梁抬起、锁身变回灰色：没人拿着。等在旁边的后台线程马上就能拿到。' },
        { at: head('dbHome'), title: '调用方回去了', text: '它回到 DBImpl 那块台子上，大锁还跟在它身边。' },
      ] },
    { title: '后台线程拿回锁，再看队列', view: V.envR,
      text: 'Env 的锁一放开，等着的后台线程拿到了，Wait 这才返回，它站了起来。它睡觉的那一行套在 while 里：醒来不直接干活，而是再看一遍队列，还空就接着睡。这一次队列里有活，循环结束，往下走。（它当初睡下时，Wait 替它把 Env 的锁放开了，不然别人没法往队列里放活；第 25 步能看到那个瞬间。）',
      code: ['util/env_posix.cc', 839, 842],
      state: { ...E1, lock: 'bg', item: 'queue', bb: 'held', show: ['q18'] },
      notes: [
        { at: lockOf('envWait', 'env'), title: 'Env 的锁：后台线程拿着', text: '锁梁落下，锁身涂成蓝色，摆到后台线程身边。看队列、取活都要在锁里做。' },
        { at: [QX + QS, YQ + 0.3, QZ], title: '队首有活', text: '所以 while 的条件不成立，不再 Wait。' },
      ] },
    { title: '取出队首这一对，弹出', view: V.take,
      text: '把队首那件活的两个字段拷进自己的两个局部变量 background_work_function 和 background_work_arg，再把它从队列里弹出。要先拷出来：弹出之后队列里那一项就没了。到这里队列又空了，Env 的锁还在后台线程手里。',
      code: ['util/env_posix.cc', 844, 847],
      state: { ...E1, lock: 'bg', item: 'vars', hi: 1, bb: 'held', show: ['v19'] },
      notes: [
        { at: [ISPOT.vars[0], YI + 0.32, ISPOT.vars[2]], title: '到了后台线程手里', text: '写着函数的那块就是 background_work_function，写着参数的那块是 background_work_arg。' },
        { at: [QX + QS, YQ + 0.1, QZ], title: '队首空了', text: 'pop 之后队列回到空的状态。' },
      ] },
    { title: '先放 Env 的锁，再去调用', view: V.envL,
      text: '先放开 Env 的锁，然后才调用 background_work_function(background_work_arg)。顺序要紧：这件活要写文件，会跑很久；要是拿着 Env 的锁去跑，这期间谁调 Schedule 都会卡在第一行拿不到锁，派活的人就被干活的人挡住了。Env 的这把锁只管标志、条件变量和队列这几样，活取完就放。后台线程带着这一对离开队列，往 DBImpl 那边去。',
      code: ['util/env_posix.cc', 849, 850],
      state: { ...E1, item: 'carry', hi: 1, bgp: 'carry', bb: 'carry' },
      notes: [
        { at: [EX, YI + 0.4, LKZ], title: 'Env 的锁放开了', text: '挂锁回到原位、变回灰色。别的线程现在随时可以进 Schedule 往队列里放新的活。' },
        { at: head('carry'), title: '在锁外面跑', text: '从这里起，后台线程干的事和 Env 的锁无关了。' },
      ] },
    { title: 'BGWork：先等 DBImpl 的大锁', view: V.db,
      text: '被调用的函数是 DBImpl::BGWork，它只做一件事：把参数转回 DBImpl，调它的 BackgroundCall。BackgroundCall 第一行就要拿 DBImpl 的大锁 mutex_。可这把锁一直在调用方手里——它调 Schedule 之前就拿着，返回之后也没放。所以后台线程停在这一行，躺在大锁的名牌旁边等。',
      code: ['db/db_impl.cc', 685, 690],
      state: { ...E1, item: 'bench', hi: 1, bgp: 'dbWait', bb: 'dbwait', show: ['q21'] },
      notes: [
        { at: lockOf('dbHome', 'db'), title: '大锁还在调用方身边', text: '从第 15 步到现在，调用方线程一直拿着它，没有放过。' },
        { at: head('dbWait'), title: '后台线程在等', text: '这时它手里一把锁都没有：Env 的锁已经放了，DBImpl 的锁还没拿到。' },
      ] },
    { title: '调用方放大锁，后台开工', view: V.db,
      text: '调用方那边：Schedule 返回后，它确认新换上的内存表有空位，给这次写入排好序号，然后在动手写日志之前放开大锁（db/db_impl.cc 第 1235 行）。写日志就是第一段演的那条流水线，慢，不拿着大锁做。大锁放开后，等着的后台线程拿到了，开始干那件活：把冻结的内存表写成表文件（这件活在表文件的场景里演；真正写文件那一段它会把大锁暂时放开，db/db_impl.cc 518–520）。那这时第三个线程想写入，会不会和调用方同时往日志里 Append？不会：它拿到大锁后先把自己挂到写队列 writers_ 的队尾，不是队首就睡下等（db/db_impl.cc 1212–1216），只有队首线程会走到写日志这一步——见“写队列”那个零件。',
      code: ['db/db_impl.cc', 1234, 1236],
      state: { ...E1, caller: 'log', cb: 'log', dbmu: 'bg', item: 'bench', bgp: 'work', bb: 'work' },
      notes: [
        { at: lockOf('work', 'db'), title: '大锁换了人', text: '挂锁从调用方身边到了后台线程身边，橙色变成蓝色：调用方放开，后台线程拿到。' },
        { at: head('log'), title: '调用方去写日志', text: '它不拿大锁去写日志。别的写线程进来也只能在写队列里排着，等它写完叫醒下一个。' },
        { at: head('work'), title: '后台线程在干活', text: '它站在取出来的那一对旁边：正在执行的就是 BGWork(this)。' },
      ] },
    { title: '干完回来：队列空，睡下', view: [-9.0, -4.2, 8.0, 4.2, 2.2],
      text: '活干完，BackgroundCall 返回时放开 DBImpl 的大锁，BGWork 返回，后台线程回到自己那个循环的开头：拿 Env 的锁，看队列。假设这期间没人再派活，队列是空的，它就调 Wait 躺下睡在条件变量上；Wait 在它睡下的同时替它放开 Env 的锁，所以两把挂锁都回到原位、没人拿着。下次有人调 Schedule，看到队列是空的发出 Signal，叫醒的就是它——回到第 18 步。这个循环没有出口。',
      code: ['util/env_posix.cc', 836, 842],
      state: { scene: 'bg', b: 2, flag: 'true', caller: 'log', cb: 'away', bgp: 'sleep', bb: 'sleep', show: ['q23'] },
      notes: [
        { at: head('sleep'), title: '睡在条件变量上', text: '睡着的线程不占 CPU，等下一个 Signal。' },
        { at: [EX, YI + 0.4, LKZ], title: 'Env 的锁：睡下时放开', text: '它是拿着这把锁去看队列的；Wait 让它睡下的同时把锁放开，醒来时再替它拿回来。' },
        { at: [DBX, YI + 0.4, LKZ], title: '大锁也放开了', text: 'BackgroundCall 结束时放的。' },
      ] },
    { title: '假设：这是第一次派活', view: V.envAll,
      text: '最后补一个假设（虚线框 + 横幅）：假如这是进程启动以来第一次调 Schedule——示例里不是。这时标志 started_background_thread_ 还是 false，后台线程不存在。调用方拿着 Env 的锁，把标志改成 true，建一个新线程去跑 BackgroundThreadMain，随即 detach（放手让它自己跑，不等它结束）。标志不会再改回 false，所以 Schedule 用的后台线程只建这一次。新线程跑起来第一件事是拿 Env 的锁；这时锁还在调用方手里，它得等。接下来那个 Signal 这次没人在等，落空也不要紧：新线程拿到锁后会先看队列，那时活已经在里面了。',
      code: ['util/env_posix.cc', 819, 824],
      state: { ...E0, b: 2, caller: 'envIn', cb: 'both', lock: 'caller', flag: 'flip', item: 'handIn', bgp: 'envWait', bb: 'fresh', hypo: 'first', bn: [-1.4, 3.3], show: ['q24'] },
      notes: [
        { at: [FVX, YI + 0.1, FLZ], title: 'false → true', text: '橙色 = 这一步正在改。改过这一次，之后每次 Schedule 看到的都是 true。' },
        { at: head('envWait'), title: '刚建好的线程', text: '它还没睡过，一上来就躺着等 Env 的锁。' },
        { at: [CVX, YI + 0.1, LBZ], title: '这次没人睡在这', text: '条件变量上没有线程在等，Signal 发了也没人听见。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 2.4,
    title: '字节怎么落盘，活怎么派给后台',
    intro: '这是一次写入最底下的两段路，都经过 Env——LevelDB 访问文件、线程、时钟这些系统功能时经过的那一层接口：上面是数据库自己的代码，下面是操作系统。第一段（1–14 步）：写队列队首的线程 A 放开大锁去写日志，日志模块交来一条 42 字节的记录（7 字节的头 + 35 字节的数据，装着 kiwi、fig、lime 三条写入，写往 000041.log），看它怎么一站站走向磁盘；写完日志 A 再去写内存表。第二段（15–26 步）：后来内存表写满，“把它写成表文件”这件活怎么交到后台线程手里，那件活本身在表文件的场景里演。本场景自己的约定：小人头顶的牌子写着这个线程此刻的状态；印着“副本”的淡色薄块，是字节拷走之后留在原处的那份。',
    steps, set,
  };
}
