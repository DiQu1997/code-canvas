// MANIFEST（记表文件增减的流水账）
//
// 比喻：斜放在账台上的一页账，一行一笔，只往下添；每一笔里写着"删了哪几个文件、加了哪几个文件"。
//
// 部件 → 源码
//   白色账页          MANIFEST 文件本身，格式就是日志，变化一条条追加在后面（doc/impl.md:46-50）
//   一条紫色横条 = 一笔  一条 VersionEdit 记录：EncodeTo 编码后 AddRecord 追加并 Sync
//                     （db/version_edit.cc:42-85；db/version_set.cc:820-831）
//   行首灰色小格       这一笔带的编号：日志文件号、下一个可用的文件号、最后的序号
//                     （version_edit.cc:47-62；每一笔都会带上，version_set.cc:778-790）
//   "−" + 半透明小块   删掉一个表文件：kDeletedFile（层号, 文件号）（version_edit.cc:70-74；version_edit.h:74-76）
//   "+" + 白色小块     新增一个表文件：kNewFile（层号, 文件号, 大小, 最小键, 最大键）（version_edit.cc:76-84；version_edit.h:63-71）
//   行内先 − 后 +      就是 EncodeTo 写出的顺序：先删的，后加的
//   没写到的行只有格线  还没记的空位
//
// 每笔里几个 −、几个 + 是示意数据：第 1 笔是新开账本时的整份抄录（只有 +，version_set.cc:803-812 WriteSnapshot），
// 只有 + 的是内存表刷成一个新文件，有 − 有 + 的是合并（旧的删掉、新的加上）。
//
// 状态：{ entries: 0..6 } 已经记了几笔（默认 3）。增加时新的一行在末尾从左往右写出来。
export const demo = [{ entries: 0 }, { entries: 3 }, { entries: 4 }, { entries: 6 }];

const EDITS = [
  { del: 0, add: 3 },
  { del: 0, add: 1 },
  { del: 2, add: 1 },
  { del: 0, add: 1 },
  { del: 3, add: 1 },
  { del: 0, add: 1 },
];
const PAPER = '#fffaf0', GREY = '#868e96';

export default function manifest(K, { w, d, color, label }) {
  const T = K.THREE, group = new T.Group();
  const baseH = 0.14, frontD = 0.6;
  const zb = -d / 2 + 0.04, zf = d / 2 - frontD - 0.02;   // 斜面的后沿、前沿
  const y0 = 0.05, y1 = 0.72, ww = w - 0.16;              // 斜面前后沿比底板高多少

  group.add(K.box(w, baseH, d, color, 0.1));

  // 账台：侧面是梯形的楔子，沿 x 挤出
  const prof = new T.Shape();
  prof.moveTo(-zf, 0); prof.lineTo(-zb, 0); prof.lineTo(-zb, y1); prof.lineTo(-zf, y0); prof.closePath();
  const wedge = new T.ExtrudeGeometry(prof, { depth: ww, bevelEnabled: false });
  wedge.rotateY(Math.PI / 2); wedge.translate(-ww / 2, 0, 0);
  group.add(K.at(K.solid(wedge, K.shade(color, 0.8)), 0, baseH, 0));

  // 斜面坐标系：x 不变，z 沿斜面往下（往前），y 是斜面的法线
  const run = zf - zb, rise = y1 - y0, S = Math.hypot(run, rise);
  const page = new T.Group();
  page.position.set(0, baseH + (y0 + y1) / 2, (zf + zb) / 2);
  page.rotation.x = Math.atan2(rise, run);
  group.add(page);

  const pw = ww - 0.14, pl = S - 0.06, ph = 0.02;
  page.add(K.box(pw, ph, pl, PAPER, 0.04));

  const N = EDITS.length, pitch = (pl - 0.06) / N, rowD = pitch - 0.045, rw = pw - 0.12;
  const rowZ = (i) => -pl / 2 + 0.03 + (i + 0.5) * pitch;
  const plus = (() => {       // "+" 字形，平躺
    const a = 0.066, t = 0.023, s = new T.Shape();
    [[-t, -a], [t, -a], [t, -t], [a, -t], [a, t], [t, t], [t, a], [-t, a], [-t, t], [-a, t], [-a, -t], [-t, -t]]
      .forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    const g = new T.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return g;
  })();

  const tokX = (j) => 0.3 + j * 0.52, chipDX = 0.3;   // 行内第 j 个"± 文件"的起点；小块中心离起点多远
  const rows = EDITS.map((e, i) => {
    page.add(K.at(K.box(rw, 0.006, 0.014, '#ced4da', 0.004, { edges: false }), 0, ph, rowZ(i) + pitch / 2 - 0.01)); // 格线
    const g = new T.Group(), bh = 0.03;
    g.position.set(-rw / 2, ph, rowZ(i));
    g.add(K.at(K.box(rw, bh, rowD, color, 0.03), rw / 2, 0, 0));
    g.add(K.at(K.box(0.1, 0.03, rowD - 0.05, GREY, 0.02), 0.11, bh, 0));
    for (let j = 0; j < e.del + e.add; j++) {
      const del = j < e.del, x = tokX(j);
      g.add(K.at(del ? K.box(0.132, 0.03, 0.046, K.INK, 0.008, { edges: false }) : K.solid(plus, K.INK, { edges: false }), x + 0.066, bh, 0));
      g.add(K.at(del ? K.box(0.26, 0.025, rowD - 0.04, K.INK, 0.02, { opacity: 0.4 }) : K.box(0.26, 0.07, rowD - 0.04, PAPER, 0.02), x + chipDX, bh, 0));
    }
    page.add(g);
    return g;
  });

  const fz = d / 2 - frontD / 2 - 0.02;
  // 账页坐标（行内 x、离纸面的高度、第几行）→ 零件坐标，给图例用
  const cs = Math.cos(page.rotation.x), sn = Math.sin(page.rotation.x);
  const onRow = (i, x, h) => [-rw / 2 + x, page.position.y + (ph + h) * cs - rowZ(i) * sn, page.position.z + (ph + h) * sn + rowZ(i) * cs];
  if (label) group.add(K.at(K.silk(label, w - 1.3, 0.56, { ink: K.inkOn(color) }), -0.5, baseH + 0.012, fz));

  const cur = rows.map(() => 0);
  const show = (i, k) => { cur[i] = k; rows[i].visible = k > 0.001; rows[i].scale.x = Math.max(k, 0.001); };
  const showAll = (f) => rows.forEach((_, i) => show(i, f(i)));
  let gen = 0;
  showAll(() => 0);

  return {
    group,
    top: baseH,
    stand: [w / 2 - 0.42, fz],
    set(state, animate) {
      const v = state && state.entries != null ? state.entries : 3;
      const n = Math.max(0, Math.min(N, Math.round(v)));
      const mine = ++gen, from = cur.slice(), to = (i) => (i < n ? 1 : 0);
      if (!animate) { showAll(to); return; }
      K.tween(450, (k) => { if (mine === gen) showAll((i) => from[i] + (to(i) - from[i]) * k); });
    },
    legend: [
      { at: onRow(2, tokX(EDITS[2].del) + chipDX, 0.1),   // 第 3 笔里的"+ 文件"
        title: '一行一次变化',
        text: '一条记录是一次变化：哪一层加了哪个文件、删了哪个文件。',
        ref: ['db/version_edit.cc', 70, 84] },
      { at: onRow(0, 0.11, 0.06),                         // 第 1 笔的行首
        title: '启动时重放',
        text: '启动时把这些变化从头重放一遍，就知道现在有哪些表文件、各在第几层。',
        ref: ['db/version_set.cc', 909, 924] },
      { at: onRow(3, tokX(0) + chipDX, 0.1),              // 第 4 笔：刷出新文件后记的那一笔
        title: '记进来才算数',
        text: '新表文件要记进这里并落盘才算数；没记上的文件会被当垃圾删掉。',
        ref: ['db/version_set.cc', 824, 826] },
    ],
  };
}

// ── 进入内部：刷盘之后，“多了一个表文件”这笔账怎么记下来、又怎么生效 ──────────────────────────────
//
// 场景分两半。后半（-z）是内存：变化单、清单、临时工作台、大锁；前半（+z）先是一行内存里的字节串，最前面是磁盘。
//
//   左后  变化单 edit        VersionEdit 的各个字段，设了的才亮：4 个数 + 新增的文件               db/version_edit.h:40-71, 88-101
//                           行的上下顺序 = EncodeTo 写出的顺序                                   db/version_edit.cc:42-85
//   中后  两个托盘           Version：每层有哪些文件（files_[level]）。左边是旧的，右边是新做的 v    db/version_set.cc:792-797
//         托盘标题上三盏灯    引用数 refs_（0 / 1 / 2），到 0 就释放                               db/version_set.cc:455-462
//         黑色套环 current_  VersionSet::current_，正在生效的清单                                 db/version_set.cc:764-768
//         链表头 + 箭头       dummy_versions_ 和它的 next_（环形双向链表，只画 next_ 一个方向）      db/version_set.cc:771-774
//         中间的小台子        Builder：base_ 指着底，added_files 是要加的文件                       db/version_set.cc:598-605, 645-668
//   右后  挂锁               LogAndApply 的参数 mu（DBImpl::mutex_），写账本那一段是放开的          db/version_set.cc:816-840
//         三行数             VersionSet 记着的 next_file_number_ / last_sequence_ / log_number_   db/version_set.cc:789-790, 845
//   前排  一行字节 record    EncodeTo 的输出：每一项是“标签 + 内容”，共 41 字节                     db/version_edit.cc:47-62, 76-84
//   最前  磁盘               MANIFEST-000004：以前的记录 + 新追加的一条（7 字节的头 + 41 字节）      db/log_writer.cc:88-101
//         灰色挡条           已经 Sync 落盘到哪里                                                db/version_set.cc:825-827
//         CURRENT 卡片       里面只有账本的名字，重启时先读它                                      db/version_set.cc:869-880
//
// 数据：规程里“内存表写满之后的刷盘”那一节。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, BG = opts.threads.bg, CALL = opts.threads.caller, INK = K.INK;
  const GOLD = '#e0b34a', STEEL = '#ced4da', IRON = '#868e96', WHITE = '#ffffff';
  const lite = K.shade(color, 1.45), dark = K.shade(color, 0.5), BG2 = K.shade(BG, 1.7);

  const W = 20.6, D = 10.0, Y = 0.12;                      // 地板的宽、深、顶面高度
  const ZB = -4.8;                                         // 内存区的后沿

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份；g.userData.box 是那块板，改色用
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length, box = K.box(w, h, d, col, o.r ?? 0.05, o.opacity != null ? { opacity: o.opacity } : undefined);
    g.add(box);
    g.userData.box = box;
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(K.silk(t, (w - 0.06) / n, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  // 同一块板上叠几句话，一次只显示一句：g.userData.show(i)
  function multi(texts, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, box = K.box(w, h, d, col, 0.05);
    g.add(box);
    g.userData.box = box;
    const silks = texts.map((t) => put(g, K.silk(t, w - 0.1, d - 0.06, { ink: K.inkOn(col), rot: o.rot }), 0, h + 0.012, 0));
    g.userData.show = (i) => silks.forEach((s, j) => { s.visible = j === i; });
    return noShadow(g);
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
  const VX1 = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  function aim(g, a, b) {
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.position.set(a[0], a[1], a[2]);
    g.quaternion.setFromUnitVectors(VX1, dir.multiplyScalar(1 / len));
    g.userData.shaft.scale.x = Math.max(len - 0.32, 0.001);
    g.userData.head.position.x = len - 0.17;
    return g;
  }
  const line = (col, a, b, parent = group) => { const h = new THREE.Group(); h.add(aim(arrow(col), a, b)); parent.add(h); return h; };

  // ── 地板
  group.add(K.box(W, Y, D, K.shade(color, 1.85), 0.2));

  // ── 变化单 edit（左后）。行的上下顺序就是 EncodeTo 写出的顺序
  const EX0 = -10.15, EW = 4.9, ECX = EX0 + EW / 2, ET = Y + 0.1, EZ1 = 0.45;   // 左沿、宽、中线、卡面高度、前沿
  const NXC = EX0 + 1.23, VXC = EX0 + 3.63;                                     // 名字格、值格的 x
  const rowZ = (i) => ZB + 0.92 + i * 0.6, ZDIM = -1.55, ZLAB = -1.07, ZSTR = -0.2;
  const stripX = (j) => EX0 + 0.57 + j * 0.94;
  put(group, K.box(EW, 0.1, EZ1 - ZB, lite, 0.1), ECX, Y, (ZB + EZ1) / 2);
  put(group, K.box(EW - 0.1, 0.12, 0.5, dark, 0.05), ECX, ET, ZB + 0.3);
  put(group, K.silk('VersionEdit：这次变了什么', 3.4, 0.44, { ink: WHITE }), ECX + 0.6, ET + 0.132, ZB + 0.3);
  const editTag = { bg: put(group, plate('edit', 1.1, 0.48, BG, { h: 0.18 }), EX0 + 0.65, ET, ZB + 0.3),
    caller: put(group, plate('edit', 1.1, 0.48, CALL, { h: 0.18 }), EX0 + 0.65, ET, ZB + 0.3) };
  const FIELDS = [['日志号', '47'], ['前一个日志号', '0'], ['下一个文件号', '49'], ['最后序号', '103']];
  const eRows = FIELDS.map(([name, val], i) => {
    put(group, plate(name, 2.3, 0.54, color), NXC, ET, rowZ(i));
    return { off: put(group, plate('没设', 2.38, 0.54, STEEL, { opacity: 0.5 }), VXC, ET, rowZ(i)),
      on: put(group, plate(val, 2.38, 0.54, PAPER), VXC, ET, rowZ(i)) };
  });
  put(group, plate('比较器名、合并位置、删掉的文件：没设', EW - 0.16, 0.42, STEEL, { opacity: 0.5 }), ECX, ET, ZDIM);
  put(group, plate('新增的文件（AddFile 的 5 个参数）', EW - 0.16, 0.46, color), ECX, ET, ZLAB);
  const STRIPS = [['0', '层号'], ['48', '文件号'], ['大小', '几百字节'], ['apple', '序号 97'], ['peach', '序号 99']];
  const fileRow = { frame: put(group, K.box(EW - 0.02, 0.05, 1.36, BG, 0.08), ECX, ET, ZSTR),   // 蓝框：这一步正在动这一行
    off: put(group, new THREE.Group(), 0, ET, ZSTR), on: put(group, new THREE.Group(), 0, ET, ZSTR) };
  STRIPS.forEach(([t, sub], j) => {
    put(fileRow.off, K.box(0.88, 0.08, 1.2, STEEL, 0.05, { opacity: 0.5 }), stripX(j), 0, 0);
    put(fileRow.on, K.box(0.88, 0.08, 1.2, GOLD, 0.05), stripX(j), 0, 0);
    put(fileRow.on, K.silk(t, 0.84, 1.14, { rot: true, sub }), stripX(j), 0.092, 0);
  });
  noShadow(fileRow.on);

  // ── 清单 Version（中后）：左边是旧的，右边是新做的 v
  const VX = [-1.55, 5.05], TW = 4.3, TD = 4.45, ZT = ZB + TD / 2, ZBAR = ZB + 0.3, ZTONG = ZB + TD + 0.33;
  const slotZ = (k) => -3.82 + k * 0.74, ZL1 = -1.55, ZL2 = -0.9;
  const FILE = { 48: ['000048', 'apple … peach'], 36: ['000036', 'apple … melon'], 39: ['000039', 'cherry … orange'] };
  function version(cx, files) {
    const g = put(group, new THREE.Group(), cx, Y, 0), fill = new THREE.Group();
    put(g, K.box(TW, 0.1, TD, lite, 0.1), 0, 0, ZT);
    put(g, K.box(TW - 0.1, 0.3, 0.5, dark, 0.05), 0, 0.1, ZBAR);
    put(g, K.silk('Version', 1.5, 0.46, { ink: WHITE }), -1.25, 0.412, ZBAR);
    put(g, K.silk('refs_', 0.9, 0.42, { ink: WHITE }), 0.3, 0.412, ZBAR);
    const lamps = [0, 1, 2].map((i) => ({
      off: put(g, plate(String(i), 0.4, 0.4, K.shade(color, 0.75), { h: 0.04 }), 1.05 + i * 0.44, 0.4, ZBAR),
      on: put(g, plate(String(i), 0.4, 0.4, PAPER, { h: 0.1 }), 1.05 + i * 0.44, 0.4, ZBAR) }));
    put(g, plate('第 0 层', 0.95, 2.14, color), -1.6, 0.1, slotZ(1));
    put(g, plate('第 1 层', 0.95, 0.56, color), -1.6, 0.1, ZL1);
    put(g, plate('第 2 层', 0.95, 0.56, color), -1.6, 0.1, ZL2);
    files.forEach((f, k) => {
      put(fill, K.box(3.15, 0.08, 0.66, f === 48 ? GOLD : PAPER, 0.05), 0.5, 0.1, slotZ(k));
      put(fill, K.silk(FILE[f][0], 1.1, 0.6), -0.5, 0.192, slotZ(k));
      put(fill, K.silk(FILE[f][1], 1.95, 0.5), 1.07, 0.192, slotZ(k));
    });
    put(fill, plate('000031  000032  000033', 3.15, 0.56, PAPER), 0.5, 0.1, ZL1);
    put(fill, plate('000020 … 000023', 3.15, 0.56, PAPER), 0.5, 0.1, ZL2);
    g.add(noShadow(fill));
    return { g, fill, lamps };
  }
  const oldV = version(VX[0], [36, 39]), newV = version(VX[1], [48, 36, 39]);
  const vTag = put(newV.g, plate('v', 1.1, 0.6, BG, { h: 0.1 }), 1.4, 0, ZTONG);
  const ghost = put(group, new THREE.Group(), VX[0], Y, ZT);
  ghost.add(K.box(TW, 0.06, TD, STEEL, 0.1, { opacity: 0.4 }));
  put(ghost, K.silk('旧清单：已释放', 3.4, 0.7), 0, 0.072, 0);
  // current_：套住整个托盘的黑环 + 前面伸出的舌片
  const curG = put(group, new THREE.Group(), VX[0], Y, 0);
  for (const sg of [-1, 1]) {
    put(curG, K.box(TW + 0.34, 0.15, 0.14, INK, 0.04), 0, 0, ZT + sg * (TD / 2 + 0.1));
    put(curG, K.box(0.14, 0.15, TD + 0.34, INK, 0.04), sg * (TW / 2 + 0.1), 0, ZT);
  }
  put(curG, plate('current_', 2.0, 0.6, INK, { h: 0.1 }), -1.0, 0, ZTONG);
  noShadow(curG);
  // 版本链表：表头 + next_
  const HX = -4.75, YA = Y + 0.27;
  put(group, K.box(0.7, 0.4, 1.6, dark, 0.06), HX, Y, ZB + 0.8);
  put(group, K.silk('链表头', 0.64, 1.5, { rot: true, ink: WHITE }), HX, Y + 0.412, ZB + 0.8);
  const listA = { old: line(INK, [HX + 0.35, YA, ZBAR], [VX[0] - TW / 2 - 0.03, YA, ZBAR]),
    new: line(INK, [HX + 0.35, YA, ZBAR], [VX[1] - TW / 2 - 0.03, YA, ZBAR]) };

  // ── Builder（两份清单之间的临时工作台）
  const BX = 1.75, bG = put(group, new THREE.Group(), BX, Y, 0);
  put(bG, K.box(1.9, 0.1, 3.5, lite, 0.1), 0, 0, -2.55);
  put(bG, K.box(1.8, 0.3, 0.5, dark, 0.05), 0, 0.1, -4.0);
  put(bG, K.silk('Builder', 1.6, 0.46, { ink: WHITE }), 0, 0.412, -4.0);
  put(bG, K.silk('base_', 1.0, 0.44), 0.4, 0.112, -3.35);
  line(INK, [-0.15, 0.3, -3.35], [VX[0] + TW / 2 + 0.03 - BX, 0.3, -3.35], bG);
  put(bG, K.silk('第 0 层要加', 1.76, 0.5), 0, 0.112, -2.72);
  const addChip = put(bG, plate('000048', 1.7, 0.6, GOLD), 0, 0.1, -2.14);
  put(bG, K.silk('added_files', 1.76, 0.4), 0, 0.112, -1.62);
  put(bG, K.silk('要删的：无', 1.76, 0.46), 0, 0.112, -1.12);

  // ── 大锁 + VersionSet 记着的几个数（右后）
  const RX = 8.85, RW = 2.65, lockG = put(group, new THREE.Group(), RX, Y, -4.45);
  const lockBody = put(lockG, K.box(1.2, 0.7, 0.5, BG, 0.1), 0, 0, 0), shackle = put(lockG, new THREE.Group(), 0, 0.45, 0);
  put(shackle, K.box(0.12, 0.55, 0.12, IRON, 0.03), -0.32, 0, 0);
  put(shackle, K.box(0.12, 0.55, 0.12, IRON, 0.03), 0.32, 0, 0);
  put(shackle, K.box(0.76, 0.12, 0.12, IRON, 0.03), 0, 0.55, 0);
  const ZLK = -3.5;
  const lockLab = { bg: put(group, plate(['大锁 mutex_', '后台线程拿着'], RW, 1.1, BG), RX, Y, ZLK),
    off: put(group, plate(['大锁 mutex_', '放开了，别人可读写'], RW, 1.1, STEEL), RX, Y, ZLK),
    caller: put(group, plate(['大锁 mutex_', '开库的线程拿着'], RW, 1.1, CALL), RX, Y, ZLK) };
  const vsZ = (i) => -1.92 + i * 0.6;
  put(group, K.box(RW, 0.1, 2.45, lite, 0.1), RX, Y, -1.575);
  put(group, K.box(RW - 0.1, 0.12, 0.44, dark, 0.05), RX, ET, -2.5);
  put(group, K.silk('VersionSet 记着的数', RW - 0.2, 0.4, { ink: WHITE }), RX, ET + 0.132, -2.5);
  const vsRows = [put(group, plate('下一个文件号 49', RW - 0.12, 0.54, PAPER), RX, ET, vsZ(0)),
    put(group, plate('最后序号 103', RW - 0.12, 0.54, PAPER), RX, ET, vsZ(1)),
    put(group, multi(['日志号 41', '日志号 47'], RW - 0.12, 0.54, PAPER), RX, ET, vsZ(2))];
  const vsBlank = put(group, plate(['这几个数也要', '从账本里读回来'], RW - 0.12, 1.74, STEEL, { opacity: 0.5 }), RX, ET, vsZ(1));

  // ── 字节串 record（中间一排）：EncodeTo 一段段写出来
  // [第几项, 宽, 字, 颜色]；第 0–3 项是四个数，第 4 项是新增文件的前四段，第 5 项是两个键
  const CELLS = [
    [0, 0.8, ['标签', '2'], color], [0, 1.0, '47', PAPER],
    [1, 0.8, ['标签', '9'], color], [1, 1.0, '0', PAPER],
    [2, 0.8, ['标签', '3'], color], [2, 1.0, '49', PAPER],
    [3, 0.8, ['标签', '4'], color], [3, 1.0, '103', PAPER],
    [4, 0.8, ['标签', '7'], color], [4, 0.8, ['层号', '0'], GOLD], [4, 0.9, ['文件号', '48'], GOLD], [4, 1.0, ['大小', '2 字节'], GOLD],
    [5, 0.75, ['键长', '13'], GOLD], [5, 1.65, ['apple', '序号 97'], GOLD], [5, 0.75, ['键长', '13'], GOLD], [5, 1.65, ['peach', '序号 99'], GOLD],
  ];
  const NAMES = [['日志号'], ['前一个日志号'], ['下一个文件号'], ['最后序号'], ['新增文件'], ['最小键', '最大键']];
  const BYTES = [0, 2, 4, 6, 8, 13, 41];
  const ZM = 1.25, CD = 1.1, RX0 = -6.2, recG = put(group, new THREE.Group(), RX0, Y, ZM);   // 这一排的 z、格子的深、起点
  const cellX = [], items = [];
  {
    let x = 0;
    for (let k = 0; k < 6; k++) {
      const mine = CELLS.map((c, i) => [c, i]).filter(([c]) => c[0] === k), w = mine.reduce((s, [c]) => s + c[1], 0);
      const g = put(recG, new THREE.Group(), x + w / 2, 0, 0);
      const frame = put(g, K.box(w + 0.16, 0.05, CD + 0.16, BG, 0.06), 0, 0, 0);
      let cx = -w / 2;
      for (const [c, i] of mine) {
        put(g, plate(c[2], c[1] - 0.05, CD, c[3], { h: 0.26, r: 0.04 }), cx + c[1] / 2, 0, 0);
        cellX[i] = x + w / 2 + cx + c[1] / 2;
        cx += c[1];
      }
      NAMES[k].forEach((t, j, a) => put(g, K.silk(t, w / a.length - 0.1, 0.46), (j - (a.length - 1) / 2) * w / a.length, 0.012, CD / 2 + 0.25));
      items.push({ g, frame });
      x += w + (k < 4 ? 0.2 : 0);
    }
  }
  // 这一排的底（半透明 = 还没有）；record 这个变量出现之前，上面写一句话
  put(group, K.box(17.9, 0.03, CD + 0.2, STEEL, 0.1, { opacity: 0.4 }), RX0 + 7.45, Y, ZM);
  const laneText = put(group, K.silk('编码出的字节串会排在这里（现在还没有）', 8, 0.5), RX0 + 7.45, Y + 0.045, ZM);
  // 行首的蓝色牌子：变量名 record + 现在有几个字节
  const capG = put(group, new THREE.Group(), RX0 - 0.8, Y, ZM);
  capG.add(K.box(1.3, 0.16, CD, BG, 0.06));
  put(capG, K.silk('record', 0.6, CD - 0.1, { rot: true, ink: WHITE }), -0.31, 0.172, 0);
  const capN = BYTES.map((b) => put(capG, K.silk(b + ' 字节', 0.6, CD - 0.1, { rot: true, ink: WHITE }), 0.31, 0.172, 0));
  noShadow(capG);

  // ── 磁盘（最前）：CURRENT + MANIFEST-000004
  const ZF = 3.95, YP = Y + 0.12, ZFL = 2.94, ZLIP = 4.72;     // 账页上那排格子的 z，账页顶面，格子后面那行小字，最前面那条边
  const CX = -8.6, MX = -5.3, OLDX = (i) => -3.5 + i * 0.8, HX0 = -1.3, DX = 3.85, DW = 5.0;
  put(group, K.box(18.6, 0.08, 2.4, STEEL, 0.1), -0.9, Y, 3.78);
  put(group, K.box(14.9, 0.04, 2.24, PAPER, 0.06), 0.85, Y + 0.08, 3.78);
  put(group, K.silk('磁盘上的文件', 2.9, 0.42), CX, Y + 0.092, ZFL - 0.12);
  const curFrame = put(group, K.box(3.1, 0.05, 1.44, CALL, 0.08), CX, Y + 0.08, ZF);
  put(group, plate(['CURRENT', 'MANIFEST-000004'], 2.9, 1.24, PAPER), CX, Y + 0.08, ZF);
  line(INK, [CX + 1.48, Y + 0.3, ZF], [MX - 1.18, Y + 0.3, ZF]);
  put(group, plate(['MANIFEST', '-000004'], 2.3, 1.0, color, { h: 0.26 }), MX, YP, ZF);
  put(group, K.silk('账本，只往后添', 2.3, 0.44), MX, YP + 0.012, ZFL);
  for (let i = 0; i < 3; i++) put(group, plate('第 ' + (i + 1) + ' 条', 0.74, 1.0, color, { h: 0.26, rot: true }), OLDX(i), YP, ZF);
  put(group, K.silk('以前记的 3 条', 2.3, 0.44), OLDX(1), YP + 0.012, ZFL);
  put(group, K.box(1.0, 0.05, 1.0, STEEL, 0.05, { opacity: 0.45 }), DX + DW / 2 + 0.75, YP, ZF);
  // 新追加的一条：7 字节的头（配色和日志模块一样：校验和深色、长度金色、类型墨色）+ 41 字节的数据
  const newG = put(group, new THREE.Group(), 1.1, YP, 0);
  put(newG, plate(['校验和', '4 字节'], 0.95, 1.0, dark, { h: 0.26 }), HX0 + 0.5 - 1.1, 0, ZF);
  put(newG, plate(['长度', '41'], 0.85, 1.0, GOLD, { h: 0.26 }), HX0 + 1.45 - 1.1, 0, ZF);
  put(newG, plate(['类型', '1'], 0.7, 1.0, INK, { h: 0.26 }), HX0 + 2.275 - 1.1, 0, ZF);
  put(newG, K.silk('7 字节的头', 2.4, 0.44), HX0 + 1.325 - 1.1, 0.012, ZFL);
  put(newG, plate(['第 4 条的数据：41 字节', '变化单编码出的那一串'], DW - 0.05, 1.0, PAPER, { h: 0.26 }), DX - 1.1, 0, ZF);
  put(newG, K.silk('新追加的这条', 2.6, 0.44), DX - 1.1, 0.012, ZFL);
  noShadow(newG);
  const WAX = DX + 2.05, writeA = line(BG, [WAX, Y + 0.5, ZM + CD / 2 + 0.6], [WAX, Y + 0.5, ZF - 0.5]);
  // 落盘挡条：左边的都已经 Sync 过
  const SYNC0 = HX0 - 0.1, SYNC1 = DX + DW / 2 + 0.1, syncG = put(group, new THREE.Group(), SYNC0, Y + 0.08, 0);
  put(syncG, K.box(0.08, 0.46, 1.62, INK, 0.02), 0, 0, ZF + 0.26);
  put(syncG, plate('已落盘到这', 2.3, 0.5, INK, { h: 0.1 }), -1.19, 0, ZLIP);
  noShadow(syncG);

  // ── 重启重放时才出现的东西（最后一步）
  const rpG = put(group, new THREE.Group(), 0, 0, 0);
  line(CALL, [-2.7, Y + 0.45, 2.55], [-5.9, Y + 0.45, 0.6], rpG);
  put(rpG, plate('一条条读出来，解码成变化单', 5.0, 0.6, CALL), -0.6, Y, 1.5);
  line(CALL, [EX0 + EW + 0.1, Y + 0.45, rowZ(2)], [VX[1] - TW / 2 - 0.05, Y + 0.45, rowZ(2)], rpG);
  put(rpG, plate('Builder 逐条套上，读完合出清单', 5.4, 0.6, CALL), -1.4, Y, -1.9);
  noShadow(rpG);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   e 0|1|3|5       变化单上已经设了几项（1 = 新增的文件，3 = 再加两个日志号，5 = 再加文件号和序号）
  //   hot [行号]      变化单上这一步正在动的行（0–3 四个数：值格变蓝；4 新增的文件：围一圈蓝框）
  //   vsHot [行号]    VersionSet 那三行里这一步用到的
  //   v 0|1|2         新清单 v：没有 / 空的 / 填好了          vtag 0 隐去 v 的舌片
  //   bld 0|1         Builder 在不在（在的时候 added_files 里有 48 号）
  //   refs [旧, 新]   两份清单的引用数（默认 [1, 0]）          old 'live' | 'ghost' | 'gone'   旧清单
  //   cur 0|1         current_ 套着旧的 / 新的                list 'old' | 'none' | 'new'     链表头的 next_ 指着谁
  //   lock 0|1        大锁（默认 1 拿着）                      who 'bg' | 'caller'             此刻干活的是哪个线程
  //   enc 0..6        record 里已经编了几项（不写 = 没有 record 这个变量）；最新那一项带蓝框
  //   file 0|1        账本末尾多了新的一条                     write 1    从 record 指向账本的箭头
  //   sync 0|1        落盘挡条挪到末尾
  //   lognum 41|47    VersionSet 记着的日志号                  replay 0|1  重启重放的箭头
  function pose(s) {
    const e = s.e || 0, enc = s.enc == null ? -1 : s.enc, old = s.old || 'live', refs = s.refs || [1, 0], b = (v) => (v ? 1 : 0);
    const n = { f0: b(e >= 3), f1: b(e >= 3), f2: b(e >= 5), f3: b(e >= 5), f4: b(e >= 1),
      nv: b(s.v), vf: b(s.v === 2), bd: b(s.bld), lk: b(s.lock !== 0), fl: b(s.file), sy: b(s.sync), cu: b(s.cur),
      ol: b(old === 'live'), gh: b(old === 'ghost'), rp: b(s.replay), rt: b(enc >= 0) };
    for (let k = 0; k < 6; k++) n['c' + k] = b(enc > k);
    return { n, d: { hot: new Set(s.hot || []), vsHot: new Set(s.vsHot || []), refs, list: s.list || 'old', who: s.who || 'bg',
      lock: s.lock !== 0, hotc: s.file ? -1 : enc - 1, bytes: Math.max(enc, 0), lognum: s.lognum || 41, vtag: s.vtag !== 0,
      write: !!s.write, replay: !!s.replay, lane: enc < 0 && !s.file } };
  }
  function apply({ n, d }) {
    eRows.forEach((r, i) => { vis(r.on, n['f' + i]); vis(r.off, 1 - n['f' + i]); K.paint(r.on.userData.box, d.hot.has(i) ? BG2 : PAPER); });
    vis(fileRow.on, n.f4); vis(fileRow.off, 1 - n.f4);
    fileRow.frame.visible = d.hot.has(4);
    editTag.bg.visible = d.who === 'bg'; editTag.caller.visible = d.who !== 'bg';
    vis(oldV.g, n.ol); vis(ghost, n.gh);
    vis(newV.g, n.nv); vis(newV.fill, n.vf); vTag.visible = d.vtag;
    [oldV, newV].forEach((v, j) => v.lamps.forEach((l, i) => { l.on.visible = d.refs[j] === i; l.off.visible = d.refs[j] !== i; }));
    curG.position.x = VX[0] + (VX[1] - VX[0]) * n.cu;
    listA.old.visible = d.list === 'old'; listA.new.visible = d.list === 'new';
    vis(bG, n.bd);
    shackle.position.y = 0.45 + 0.32 * (1 - n.lk);
    K.paint(lockBody, !d.lock ? STEEL : d.who === 'bg' ? BG : CALL);
    lockLab.off.visible = !d.lock; lockLab.bg.visible = d.lock && d.who === 'bg'; lockLab.caller.visible = d.lock && d.who !== 'bg';
    vsRows.forEach((r, i) => { r.visible = !d.replay; K.paint(r.userData.box, d.vsHot.has(i) ? BG2 : PAPER); });
    vsRows[2].userData.show(d.lognum === 47 ? 1 : 0);
    vsBlank.visible = d.replay;
    items.forEach((it, k) => { vis(it.g, n['c' + k]); it.frame.visible = d.hotc === k; });
    laneText.visible = d.lane;
    vis(capG, n.rt); capN.forEach((s, i) => { s.visible = i === d.bytes; });
    vis(newG, n.fl); writeA.visible = d.write;
    syncG.position.x = SYNC0 + (SYNC1 - SYNC0) * n.sy;
    vis(rpG, n.rp); curFrame.visible = d.replay;
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤
  const eVal = (i) => [VXC + 0.85, ET + 0.1, rowZ(i)], eStrip = (j) => [stripX(j), ET + 0.1, ZSTR - 0.5];
  const vSlot = (v, k) => [VX[v] + 1.95, Y + 0.2, slotZ(k)], vBar = (v) => [VX[v] + 1.5, Y + 0.52, ZBAR - 0.2];
  const cell = (i) => [RX0 + cellX[i], Y + 0.28, ZM - CD / 2 + 0.08];
  const capAt = [RX0 - 0.8, Y + 0.18, ZM - CD / 2 + 0.08], lockAt = [RX - 1.15, Y + 0.1, ZLK], curAt = (v) => [VX[v] - 1.85, Y + 0.12, ZTONG];
  const hdrAt = [HX0 + 0.5, YP + 0.28, ZF - 0.42], dataAt = [DX - 2.2, YP + 0.28, ZF - 0.42];
  const ED = { e: 5, v: 2 }, ENC = { ...ED, lock: 0 }, DONE = { ...ED, file: 1, sync: 1 };
  const steps = [
    { title: '新文件记到变化单上',
      text: '后台线程刚把冻结的内存表写成 000048.ldb。它的键范围 apple … peach 和第 0 层已有的两个文件重叠，所以只能放在第 0 层。AddFile 把“第 0 层多了 48 号文件”记到一张变化单（VersionEdit）上，一共 5 样：层号、文件号、大小、最小键、最大键。这时磁盘上已经有这个文件，但清单和账本都还不知道它。',
      code: ['db/db_impl.cc', 531, 540],
      state: { e: 1, hot: [4], refs: [2, 0] },
      notes: [
        { at: eStrip(3), title: '带序号的键', text: '最小键、最大键记的是内部键：用户键后面再跟 8 个字节的序号和类型。apple 那条是序号 97，peach 是序号 99。' },
        { at: eVal(0), title: '别的还没设', text: '变化单只记“这次变了什么”。灰色的格子是还没设的字段，没设的将来不会写进账本。' },
        { at: vSlot(0, 1), title: '现在的清单', text: '一份 Version 记着每一层有哪些文件，第 0 层现在是 36、39 两个。引用数 2：current_ 一份，这次刷盘临时握着一份。' },
      ] },
    { title: '再记两个日志号',
      text: '表文件写成功了，再往变化单上记两项。SetLogNumber(47)：冻结表里的数据已经进了 000048.ldb，47 号之前的日志（000041.log）不再需要，以后恢复只用从 47 号日志读起。SetPrevLogNumber(0)：这是老版本留下的字段，现在总是记 0。',
      code: ['db/db_impl.cc', 565, 569],
      state: { e: 3, hot: [0, 1] },
      notes: [
        { at: eVal(0), title: '日志号 47', text: '47 是内存表写满时换上的新日志 000047.log。这个数记进账本并落盘之后，更早的日志才可以删。' },
        { at: eVal(1), title: '前一个日志号 0', text: '0 表示“没有”。源码注释说这个字段现在已经不用，留着只为读得懂老版本写下的账本。' },
        { at: vBar(0), title: '引用数回到 1', text: '刷盘临时握着的那一份已经放掉，只剩 current_ 这一份。' },
      ] },
    { title: '补上文件号和序号',
      text: '进入 LogAndApply。它先确认变化单上的日志号没有倒退，然后不管调用方记了什么，一律再补两项：下一个可用的文件号 49、最后用掉的序号 103，都是照抄 VersionSet 此刻记着的数。每一笔账都带上这两个数，重启时读到最后一笔，就知道文件号和序号该从哪里接着用。',
      code: ['db/version_set.cc', 778, 790],
      state: { e: 5, hot: [2, 3], vsHot: [0, 1] },
      notes: [
        { at: [RX - 1.15, ET + 0.1, vsZ(0)], title: '从这里照抄', text: '48 号已经给了新表文件，所以下一个可用的是 49；kiwi、fig、lime 用掉了 101–103，所以最后序号是 103。' },
        { at: eVal(2), title: '变化单填齐了', text: '四个数加一个新增的文件。比较器名、合并位置、删掉的文件这次用不到，保持没设。' },
      ] },
    { title: '以当前清单为底，摆上变化',
      text: '清单一旦建好就不再改，因为读的线程可能正拿着它。所以要变，就另做一份新的 v，此刻还是空的。Builder 是个临时工作台：以 current_ 指着的清单为底（握住它，引用数 1 → 2，免得中途被释放），再由 Apply 把变化单上的“第 0 层加 48 号”摆上来。旧清单一个字没动。',
      code: ['db/version_set.cc', 792, 795],
      state: { ...ED, v: 1, bld: 1, refs: [2, 0] },
      notes: [
        { at: [VX[1] + 0.5, Y + 0.2, slotZ(1)], title: 'v 还是空的', text: '蓝色舌片 v 是 LogAndApply 里的局部变量。引用数 0：还没有任何人指着它。' },
        { at: [BX + 0.7, Y + 0.2, -2.14], title: '要加的文件', text: 'Apply 把变化单里新增的文件抄一份，放进第 0 层的 added_files（version_set.cc 第 667 行）。' },
        { at: [BX - 0.75, Y + 0.32, -3.35], title: 'base_ 指着底', text: 'Builder 不改底，只记“在它之上加什么、删什么”。' },
      ] },
    { title: '合出新清单 v',
      text: 'SaveTo 逐层把“底里原有的文件”和“要加的文件”按最小键的顺序合到一起，写进 v。第 0 层：48 号的最小键是 apple（序号 97），36 号的最小键也是 apple 但序号更旧；同一个键序号大的排前面，所以顺序是 48、36、39。第 1、2 层没有变化，原样带过来。此刻 v 已经完整，但 current_ 还套在旧清单上：读操作看到的仍是两个文件。',
      code: ['db/version_set.cc', 683, 696],
      state: { ...ED, bld: 1, refs: [2, 0] },
      notes: [
        { at: vSlot(1, 0), title: '48 号排在最前', text: '清单里第 0 层按最小键排。真正读的时候，第 0 层的文件会另按文件号从新到旧去查。' },
        { at: [VX[1] + 1.95, Y + 0.2, ZL1], title: '原样带过来', text: '下面几层指的是同一批文件信息，不复制，只把各自的引用数加 1。第 3–6 层是空的，没画。' },
        { at: curAt(0), title: '还没生效', text: 'current_ 没动。新清单只是做好了放在一边。' },
      ] },
    { title: '放开大锁，准备编码',
      text: '接下来要写磁盘，慢。LogAndApply 在这里把大锁放开：写账本的这段时间，别的线程照常读写，它们看到的还是旧清单。来记账的只有后台线程，而后台任务一次只跑一个，所以账本不会被两个人同时写。Builder 已经用完销毁，旧清单的引用数回到 1。record 是一个空字符串，下面把变化单编码进去。',
      code: ['db/version_set.cc', 816, 823],
      state: { ...ENC, enc: 0 },
      notes: [
        { at: lockAt, title: '大锁放开了', text: '挂锁的锁梁抬起、变灰。一直到落盘结束才会重新拿回来。' },
        { at: capAt, title: 'record 是空的', text: '蓝色牌子 record 是后台线程手里的一个字符串，编码出的字节就接在它右边这一排。' },
      ] },
    { title: '编码：日志号',
      text: 'EncodeTo 按固定顺序一项项看：设了的才写，没设的跳过。每一项的写法都一样：先写一个标签，说明“后面是什么”，再写内容。数字都用变长整数，小于 128 的数只占 1 个字节。比较器名没设，跳过；日志号设了，写下标签 2 和内容 47，共 2 个字节。',
      code: ['db/version_edit.cc', 43, 50],
      state: { ...ENC, enc: 1, hot: [0] },
      notes: [
        { at: cell(0), title: '标签 2：日志号', text: '标签的数值在源码里写死（kLogNumber = 2）。它们已经写进了磁盘上的文件，所以永远不能改。' },
        { at: cell(1), title: '内容 47', text: '变长整数：47 小于 128，一个字节就够。' },
        { at: eVal(0), title: '正在编这一格', text: '蓝色标出变化单上此刻被编码的那一项。' },
      ] },
    { title: '编码：前一个日志号',
      text: '下一项：前一个日志号也设了（值是 0），照样写：标签 9，内容 0。标签的数值和写出的先后不是一回事：这一项排第二个写，标签却是 9。源码注释里说 8 曾经另有用途，已经废弃，不再拿来用。读的一方靠标签认出后面是什么。',
      code: ['db/version_edit.cc', 51, 54],
      state: { ...ENC, enc: 2, hot: [1] },
      notes: [{ at: cell(2), title: '标签 9', text: 'kPrevLogNumber = 9。读的一方遇到不认识的标签会报“账本损坏”。' }] },
    { title: '编码：下一个文件号',
      text: '下一个可用的文件号：标签 3，内容 49。重启后文件号从这里接着往后编，不会和已有的文件撞号。',
      code: ['db/version_edit.cc', 55, 58],
      state: { ...ENC, enc: 3, hot: [2] },
      notes: [{ at: cell(4), title: '标签 3', text: 'kNextFileNumber = 3。' }] },
    { title: '编码：最后序号',
      text: '最后用掉的序号：标签 4，内容 103。重启后新写入的序号从它后面接着编。到这里 record 有 8 个字节，四个数各占 2 个字节。',
      code: ['db/version_edit.cc', 59, 62],
      state: { ...ENC, enc: 4, hot: [3] },
      notes: [{ at: cell(6), title: '标签 4', text: 'kLastSequence = 4。' }] },
    { title: '编码：新增文件的前四段',
      text: '合并位置、删掉的文件这次都没有，对应的两个循环一圈也不转。然后是新增的文件：先写标签 7，后面依次是层号 0、文件号 48、文件大小，都是变长整数。大小是几百，超过 127，所以占 2 个字节。这一段共 5 个字节。',
      code: ['db/version_edit.cc', 76, 81],
      state: { ...ENC, enc: 5, hot: [4] },
      notes: [
        { at: cell(8), title: '标签 7：新增文件', text: 'kNewFile = 7。删掉一个文件用的是标签 6，后面只跟层号和文件号。' },
        { at: cell(11), title: '大小占 2 字节', text: '变长整数每个字节装 7 位：128 到 16383 之间的数占 2 个字节。演示数据没有给出这个文件的确切大小。' },
      ] },
    { title: '编码：最小键、最大键',
      text: '两个键各写成“长度 + 内容”。内容是内部键：apple 这 5 个字节，后面跟 8 个字节的序号和类型，共 13 个字节；peach 同理。长度 13 占 1 个字节。有了这两个键，以后查一个键时不用打开文件就能判断它可能不可能在里面。整张变化单编完，record 一共 41 个字节。',
      code: ['db/version_edit.cc', 82, 84],
      state: { ...ENC, enc: 6, hot: [4] },
      notes: [
        { at: cell(13), title: '最小键 13 字节', text: 'apple（5 字节）+ 序号 97 和类型（8 字节）。' },
        { at: capAt, title: '一共 41 字节', text: '四个数 8 字节 + 新增文件 33 字节（5 + 14 + 14）。' },
      ] },
    { title: '追加到账本末尾',
      text: 'AddRecord 把这 41 个字节当作一条记录，接在账本 MANIFEST-000004 的末尾。账本用的就是预写日志那套格式：每条记录前面加 7 个字节的头（校验和 4、长度 2、类型 1）。前面的记录一个字节都不动，只往后添。此时字节已经交给操作系统，但还不保证在盘上：灰色挡条没动。',
      code: ['db/log_writer.cc', 88, 101],
      state: { ...ENC, enc: 6, file: 1, write: 1 },
      notes: [
        { at: hdrAt, title: '7 字节的头', text: '长度 41 就是刚才那串字节的长度；类型 1 表示这是完整的一条，没有被切成几段。' },
        { at: [OLDX(0), YP + 0.28, ZF - 0.42], title: '以前记的', text: '第 1 条是开这本账本时抄下的整份清单，后面每条是一次变化。画 3 条只是示意。' },
        { at: dataAt, title: '41 字节的数据', text: '就是上面 record 那一串，原样写进文件。画面上把它缩成了一块，没有再逐段画。' },
      ] },
    { title: 'Sync 落盘',
      text: 'Sync 要求操作系统把账本真正写到盘上，写完才返回。这是整件事的分界点。返回之前掉电：这一笔可能不在账本上，重启后就当没发生过，000048.ldb 没有任何账提到它，会被当垃圾删掉，数据从还没删的日志里重新恢复。返回之后掉电：这一笔在，重启后清单里就有 48 号文件。',
      code: ['db/version_set.cc', 824, 827],
      state: { ...ENC, enc: 6, file: 1, sync: 1 },
      notes: [
        { at: [SYNC1 - 1.6, Y + 0.2, ZLIP], title: '挡条挪到末尾', text: '挡条左边的都已经在盘上。' },
        { at: hdrAt, title: '要么有，要么没有', text: '掉电时只写了一半的记录，重启读到文件末尾时会把它当作没写过，不会读出半笔账。' },
        { at: lockAt, title: '全程没拿大锁', text: '从编码到落盘，别的线程一直能读能写。' },
      ] },
    { title: '拿回大锁，成功才装',
      text: '账本写完，重新拿回大锁。只有落盘成功才往下把新清单装上；失败的话 v 直接扔掉，内存里的清单一点没变。顺序是有意的：先把账记牢，再让内存里的清单生效。因为清单一生效，后面就会据此删掉用不着的旧日志；要是那时账还没记牢就掉电，48 号文件不被承认，旧日志又没了，数据就丢了。',
      code: ['db/version_set.cc', 839, 848],
      state: { ...DONE },
      notes: [
        { at: lockAt, title: '大锁拿回来了', text: '改 current_ 和版本链表必须拿着锁。' },
        { at: curAt(0), title: '还指着旧的', text: '到这一步为止，所有读操作用的都是旧清单。' },
      ] },
    { title: '旧清单的引用数减 1',
      text: 'AppendVersion 先处理旧清单：current_ 不再需要它，引用数减 1。这次没有别人在用，1 减到 0，旧清单当场释放，并从版本链表上摘掉。如果此刻有读操作或迭代器还握着它，引用数到不了 0，它会留在链表上，等那些人用完再释放：他们手里那份文件列表从头到尾不会变。',
      code: ['db/version_set.cc', 760, 766],
      state: { ...DONE, old: 'ghost', refs: [0, 0], list: 'none' },
      notes: [
        { at: [VX[0], Y + 0.1, ZT - 0.6], title: '引用数到 0', text: '旧清单释放时，把它握着的每个文件信息的引用数也减 1；36、39 号还被新清单握着，所以不受影响。' },
        { at: curAt(0), title: '下一行就改', text: 'current_ 此刻还留在原处，紧接着的一行把它改掉。全程拿着大锁，没有人会看到这个中间状态。' },
      ] },
    { title: 'current_ 改指新清单',
      text: 'current_ = v，v 的引用数 0 → 1，再把 v 接到版本链表上。从这一刻起，新来的读操作拿到的清单里第 0 层有三个文件，000048.ldb 正式生效。回到 LogAndApply，把 VersionSet 记着的日志号改成 47（第 845 行）；随后 CompactMemTable 丢掉冻结的内存表，000041.log 也可以删了。',
      code: ['db/version_set.cc', 767, 774],
      state: { ...DONE, old: 'gone', cur: 1, refs: [0, 1], list: 'new', lognum: 47, vsHot: [2] },
      notes: [
        { at: curAt(1), title: 'current_ 到了 v', text: '黑色套环套住的就是正在生效的清单。' },
        { at: [(HX + VX[1] - TW / 2) / 2, YA, ZBAR], title: '接上链表', text: '链表头的 next_ 指向 v。链表是环形双向的，这里只画了一个方向。' },
        { at: [RX - 1.15, ET + 0.1, vsZ(2)], title: '日志号 41 → 47', text: '内存里记的日志号也跟上账本。' },
      ] },
    { title: '重启时照账本重放',
      text: '下次打开数据库时，内存里什么都没有。Recover 先读 CURRENT 文件，得到账本的名字 MANIFEST-000004；再从头一条条读记录，每条解码成一张变化单，交给 Builder 套上去；全部读完，SaveTo 合出清单，装成 current_。刚才那一笔如果落了盘，这里就读得到，第 0 层就是三个文件；没落盘就读不到，清单里就没有它。',
      code: ['db/version_set.cc', 909, 924],
      state: { ...DONE, old: 'gone', cur: 1, refs: [0, 1], list: 'new', lognum: 47, who: 'caller', vtag: 0, replay: 1 },
      notes: [
        { at: [CX + 1.2, Y + 0.2, ZF - 0.5], title: '先读 CURRENT', text: '里面只有一行：账本的文件名。' },
        { at: dataAt, title: '读到第 4 条', text: '前 3 条已经照样重放过。画面上的变化单，就是第 4 条解码出来的样子，和当初写进去的一模一样。' },
        { at: vSlot(1, 0), title: '重放出的清单', text: '重放完，通常还会另开一本新账本：先抄一份整份清单，再把 CURRENT 改过去。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.6,
    title: '多了一个表文件，账怎么记',
    intro: '内存表刷盘刚写出 000048.ldb（第 0 层，apple … peach）。接下来看这笔变化怎么写成一张变化单、编码成 41 个字节追加到账本 MANIFEST-000004 并落盘，然后内存里的清单才换成新的。蓝色的 edit、v、record 是后台线程手里的变量，黑色的 current_ 套着正在生效的清单。',
    steps, set,
  };
}
