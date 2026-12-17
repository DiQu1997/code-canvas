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
