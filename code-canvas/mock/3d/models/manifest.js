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
// 道具分批出现，每一步用 view 把镜头推到正在动的那一块。后排（-z）是内存，中间一排是内存里的字节串，最前是磁盘。
//
//   后台线程小人 + 挂锁     跑 CompactMemTable 的后台线程；mu（DBImpl::mutex_）拿着时锁涂蓝、挨着它   db/db_impl.cc:549-557
//                          LogAndApply 写账本那一段放开（锁变灰、锁梁抬起、挪开）                 db/version_set.cc:816-840
//   变化单 edit            VersionEdit 的各个字段，设了的才亮：4 个数 + 新增的文件               db/version_edit.h:40-71, 88-101
//                          行的上下顺序 = EncodeTo 写出的顺序                                   db/version_edit.cc:42-85
//   编号牌（变化单左边）    VersionSet 记着的 log_number_ / prev_log_number_ /                  db/version_set.cc:789-790, 845-846
//                          next_file_number_ / last_sequence_，行与变化单上同名的那一行对齐
//   两个托盘               文件清单 Version：每层有哪些文件（files_[level]）。左边旧的，右边新做的 v   db/version_set.cc:792-797
//   灰框 current_          VersionSet::current_，正在生效的文件清单                              db/version_set.cc:764-768
//   “引用数”小牌           Version::refs_，到 0 就释放（只在最后几步出现）                        db/version_set.cc:455-462
//   链表头 + 箭头           dummy_versions_ 和它的 next_（环形双向链表，只画 next_ 一个方向）      db/version_set.cc:771-774
//   两个托盘之间的小台子    Builder：base_ 指着底，added_files 是要加的文件                       db/version_set.cc:598-605, 645-668
//   v 前面的两块墨色牌      读路径怎么用清单里的顺序（插一句的那一步）                             db/version_set.cc:277-279, 285-298, 309-310
//   一排字节 record        EncodeTo 的输出：每一项是“标签 + 内容”，共 41 字节                     db/version_edit.cc:47-62, 76-84
//   磁盘                   MANIFEST-000004：以前的记录 + 新追加的一条（7 字节的头 + 41 字节）      db/log_writer.cc:88-104
//   灰色挡条               已经 Sync 落盘到哪里                                                db/version_set.cc:825-827
//   CURRENT 卡片           里面只有账本的名字，重启时先读它                                      db/version_set.cc:869-880
//
// 颜色按规程第十一节：橙 = 这一步正在读或写的；金 = 已经算定、不再变的值；墨 = 计算结果牌；深灰白字 = 变量名牌；
// 半透明 + 虚线边 = 还没有 / 已经不存在；蓝只给后台线程小人和它拿着的锁。
// 数据：规程里“内存表写满之后的刷盘”那一节。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, BG = opts.threads.bg, HOT = opts.threads.caller, INK = K.INK;
  const GOLD = '#e0b34a', STEEL = '#ced4da', IRON = '#868e96', WHITE = '#ffffff', NAME = '#495057';
  const lite = K.shade(color, 1.45), dark = K.shade(color, 0.5);

  const W = 22.6, D = 10.4, Y = 0.12;                      // 地板的宽、深、顶面高度
  const ZB = -5.05;                                        // 内存区的后沿；下面所有的 z 都从它量起

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线边：一圈短条，围住 w × d 的一块，摆在高度 y
  function dashFrame(w, d, col, y) {
    const g = new THREE.Group(), L = 0.2, G = 0.11, T = 0.045;
    const edge = (len, horiz, fixed) => {
      const n = Math.max(1, Math.round((len + G) / (L + G))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + step * (i + 0.5), seg = step - G;
        const m = K.box(horiz ? seg : T, 0.03, horiz ? T : seg, col, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, y, fixed) : K.at(m, fixed, y, c));
      }
    };
    edge(w, true, -d / 2 + T / 2); edge(w, true, d / 2 - T / 2); edge(d, false, -w / 2 + T / 2); edge(d, false, w / 2 - T / 2);
    return g;
  }
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份；g.userData.box 是那块板，改色用；dash 时加虚线边
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length, box = K.box(w, h, d, col, o.r ?? 0.05, o.opacity != null ? { opacity: o.opacity } : undefined);
    g.add(box);
    g.userData.box = box;
    if (o.dash) g.add(dashFrame(w, d, IRON, h + 0.005));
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
    const silks = texts.map((t) => put(g, K.silk(t, w - 0.1, d - 0.06, { ink: o.ink || K.inkOn(col) }), 0, h + 0.012, 0));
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
  const line = (col, a, b, parent = group) => { const h = new THREE.Group(), g = aim(arrow(col), a, b); h.add(g); h.userData = g.userData; parent.add(h); return h; };
  const tint = (ln, col) => { K.paint(ln.userData.shaft, col); K.paint(ln.userData.head, col); };

  // ── 地板
  group.add(K.box(W, Y, D, K.shade(color, 1.85), 0.2));

  // ── 变化单 edit。行的上下顺序就是 EncodeTo 写出的顺序
  const EX0 = -7.75, EW = 4.9, ECX = EX0 + EW / 2, ET = Y + 0.1, EZ1 = ZB + 5.25;   // 左沿、宽、中线、卡面高度、前沿
  const NXC = EX0 + 1.23, VXC = EX0 + 3.63;                                         // 名字格、值格的 x
  const rowZ = (i) => ZB + 0.92 + i * 0.6, ZDIM = ZB + 3.25, ZLAB = ZB + 3.73, ZSTR = ZB + 4.6;
  const stripX = (j) => EX0 + 0.57 + j * 0.94;
  const editG = put(group, new THREE.Group(), 0, 0, 0);
  put(editG, K.box(EW, 0.1, EZ1 - ZB, lite, 0.1), ECX, Y, (ZB + EZ1) / 2);
  put(editG, K.box(EW - 0.1, 0.12, 0.5, dark, 0.05), ECX, ET, ZB + 0.3);
  put(editG, K.silk('变化单：这次变了什么', 3.3, 0.46, { ink: WHITE }), ECX + 0.65, ET + 0.132, ZB + 0.3);
  put(editG, plate('edit', 1.1, 0.48, NAME, { h: 0.18 }), EX0 + 0.65, ET, ZB + 0.3);
  const FIELDS = [['日志号', '47'], ['前一个日志号', '0'], ['下一个文件号', '49'], ['最后序号', '103']];
  const eRows = FIELDS.map(([name, val], i) => {
    put(editG, plate(name, 2.3, 0.54, color), NXC, ET, rowZ(i));
    return { off: put(editG, plate('没设', 2.38, 0.54, STEEL, { opacity: 0.5, dash: 1 }), VXC, ET, rowZ(i)),
      on: put(editG, plate(val, 2.38, 0.54, GOLD), VXC, ET, rowZ(i)) };
  });
  put(editG, plate('比较器名、合并位置、删掉的文件：没设', EW - 0.16, 0.42, STEEL, { opacity: 0.5, dash: 1 }), ECX, ET, ZDIM);
  put(editG, plate('新增的文件（AddFile 的 5 个参数）', EW - 0.16, 0.46, color), ECX, ET, ZLAB);
  const STRIPS = [['0', '层号'], ['48', '文件号'], ['317', '大小·字节'], ['apple', '序号 97'], ['peach', '序号 99']];
  const fileRow = { frame: put(editG, K.box(EW - 0.02, 0.05, 1.36, HOT, 0.08), ECX, ET, ZSTR),   // 橙框：这一步正在动这一行
    off: put(editG, new THREE.Group(), 0, ET, ZSTR), on: put(editG, new THREE.Group(), 0, ET, ZSTR) };
  STRIPS.forEach(([t, sub], j) => {
    put(fileRow.off, K.box(0.88, 0.08, 1.2, STEEL, 0.05, { opacity: 0.5 }), stripX(j), 0, 0);
    put(fileRow.off, dashFrame(0.88, 1.2, IRON, 0.085), stripX(j), 0, 0);
    put(fileRow.on, K.box(0.88, 0.08, 1.2, GOLD, 0.05), stripX(j), 0, 0);
    put(fileRow.on, K.silk(t, 0.46, 1.12, { rot: true }), stripX(j) - 0.19, 0.092, 0);     // 大字和小字各占一条，小字才够大
    put(fileRow.on, K.silk(sub, 0.4, 1.12, { rot: true }), stripX(j) + 0.23, 0.092, 0);
  });
  noShadow(editG);

  // ── 编号牌：内存里（VersionSet）记着的四个数，每行和变化单上同名的那一行对齐
  const PX = -9.4, PW = 2.7, panG = put(group, new THREE.Group(), 0, 0, 0);
  put(panG, K.box(PW, 0.1, 3.1, lite, 0.1), PX, Y, ZB + 1.55);
  put(panG, K.box(PW - 0.1, 0.12, 0.5, dark, 0.05), PX, ET, ZB + 0.3);
  put(panG, K.silk('内存里记着的编号', PW - 0.2, 0.44, { ink: WHITE }), PX, ET + 0.132, ZB + 0.3);
  const vsRows = [put(panG, multi(['日志号 41', '日志号 41 → 47'], PW - 0.12, 0.54, PAPER), PX, ET, rowZ(0)),
    put(panG, plate('前一个日志号 0', PW - 0.12, 0.54, PAPER), PX, ET, rowZ(1)),
    put(panG, plate('下一个文件号 49', PW - 0.12, 0.54, PAPER), PX, ET, rowZ(2)),
    put(panG, plate('最后序号 103', PW - 0.12, 0.54, PAPER), PX, ET, rowZ(3))];
  noShadow(panG);

  // ── 文件清单 Version：左边是旧的，右边是新做的 v
  const VX = [0, 8.4], TW = 5.0, TD = 4.45, ZT = ZB + TD / 2, ZBAR = ZB + 0.3, ZTONG = ZB + TD + 0.33;
  const slotZ = (k) => ZB + 0.98 + k * 0.74, ZL1 = ZB + 3.25, ZL2 = ZB + 3.9;
  const LBX = -TW / 2 + 0.68, LBW = 1.16, CHX = 0.62, CHW = TW - 1.36;               // 层名牌、文件格的 x 和宽
  const FILE = { 48: ['000048', 'apple … peach'], 36: ['000036', 'apple … melon'], 39: ['000039', 'cherry … orange'] };
  function version(cx, files) {
    const g = put(group, new THREE.Group(), cx, Y, 0), fill = new THREE.Group(), chips = {};
    put(g, K.box(TW, 0.1, TD, lite, 0.1), 0, 0, ZT);
    put(g, K.box(TW - 0.1, 0.3, 0.5, dark, 0.05), 0, 0.1, ZBAR);
    put(g, K.silk('文件清单', 1.7, 0.46, { ink: WHITE }), -TW / 2 + 1.05, 0.412, ZBAR);
    put(g, plate('第 0 层', LBW, 2.14, color), LBX, 0.1, slotZ(1));
    put(g, plate('第 1 层', LBW, 0.56, color), LBX, 0.1, ZL1);
    put(g, plate('第 2 层', LBW, 0.56, color), LBX, 0.1, ZL2);
    files.forEach((f, k) => {
      chips[f] = put(fill, K.box(CHW, 0.08, 0.66, PAPER, 0.05), CHX, 0.1, slotZ(k));
      put(fill, K.silk(FILE[f][0], 1.08, 0.6), CHX - CHW / 2 + 0.6, 0.192, slotZ(k));
      put(fill, K.silk(FILE[f][1], CHW - 1.2, 0.6), CHX + 0.58, 0.192, slotZ(k));
    });
    put(fill, plate('000031  000032  000033', CHW, 0.56, PAPER), CHX, 0.1, ZL1);
    put(fill, plate('000020 … 000023', CHW, 0.56, PAPER), CHX, 0.1, ZL2);
    g.add(noShadow(fill));
    return { g, fill, chips };
  }
  const oldV = version(VX[0], [36, 39]), newV = version(VX[1], [48, 36, 39]);
  const vTag = put(newV.g, plate('v', 1.1, 0.6, NAME, { h: 0.1 }), 1.6, 0, ZTONG);
  const refNew = put(newV.g, multi(['引用数 0 → 1', '引用数 1'], 2.1, 0.42, PAPER, { h: 0.06 }), TW / 2 - 1.2, 0.4, ZBAR);
  const ghost = put(group, new THREE.Group(), VX[0], Y, ZT);
  ghost.add(K.box(TW, 0.06, TD, STEEL, 0.1, { opacity: 0.4 }));
  ghost.add(dashFrame(TW, TD, IRON, 0.07));
  put(ghost, K.silk('旧清单：已释放', 3.4, 0.7), 0, 0.072, 0.3);
  put(ghost, plate('引用数 1 → 0', 2.6, 0.56, HOT), 0, 0.06, -0.7);
  noShadow(ghost);
  // current_：套住整个托盘的框（中性灰，这一步挪动它时变橙）+ 前面伸出的深灰名牌
  const curG = put(group, new THREE.Group(), VX[0], Y, 0), curBars = [];
  for (const sg of [-1, 1]) {
    curBars.push(put(curG, K.box(TW + 0.34, 0.15, 0.14, IRON, 0.04), 0, 0, ZT + sg * (TD / 2 + 0.1)));
    curBars.push(put(curG, K.box(0.14, 0.15, TD + 0.34, IRON, 0.04), sg * (TW / 2 + 0.1), 0, ZT));
  }
  put(curG, plate('current_', 2.0, 0.6, NAME, { h: 0.1 }), -1.2, 0, ZTONG);
  noShadow(curG);

  // ── 两份清单之间：后面是后台线程和大锁，前面是 Builder（临时工作台），Builder 收走后这里放链表头
  const MXC = 4.2, ZMAN = ZB + 0.72, MANX = MXC - 0.78, ZTAG = ZB + 1.58;
  const LOCK = [[MXC + 0.95, ZB + 0.62], [MXC + 0.28, ZB + 0.62]];                // 锁放开时待的地方、拿着时（挨着小人）
  const manG = put(group, new THREE.Group(), MANX, Y, ZMAN);
  manG.add(K.cyl(0.3, 0.68, BG, { rTop: 0.14, seg: 20 }));
  manG.add(K.at(K.solid(new THREE.SphereGeometry(0.23, 20, 12), BG, { edges: false }), 0, 0.88, 0));
  const manTag = put(group, plate('后台线程', 1.3, 0.92, PAPER), MANX, Y, ZTAG);
  const lockG = put(group, new THREE.Group(), 0, Y, 0);
  const lockBody = put(lockG, K.box(0.95, 0.58, 0.46, STEEL, 0.1), 0, 0, 0), shackle = put(lockG, new THREE.Group(), 0, 0.4, 0);
  put(shackle, K.box(0.11, 0.5, 0.11, IRON, 0.03), -0.26, 0, 0);
  put(shackle, K.box(0.11, 0.5, 0.11, IRON, 0.03), 0.26, 0, 0);
  put(shackle, K.box(0.63, 0.11, 0.11, IRON, 0.03), 0, 0.5, 0);
  const lockTag = put(group, plate('大锁', 1.42, 0.92, PAPER), MXC + 0.69, Y, ZTAG);      // 拿着 / 放开看锁本身：颜色、锁梁、摆在哪
  const ZBT = ZB + 2.4, ZBB = ZB + 3.02, ZBC = ZB + 3.8, BW = 2.8, bG = put(group, new THREE.Group(), MXC, Y, 0);
  put(bG, K.box(BW, 0.1, 2.35, lite, 0.1), 0, 0, ZB + 3.275);
  put(bG, K.box(BW - 0.1, 0.3, 0.46, dark, 0.05), 0, 0.1, ZBT);
  put(bG, K.silk('Builder：临时工作台', BW - 0.3, 0.42, { ink: WHITE }), 0, 0.412, ZBT);
  const baseG = put(bG, new THREE.Group(), 0, 0, 0);
  put(baseG, plate('base_：底', 1.3, 0.48, NAME), 0.62, 0.1, ZBB);
  line(IRON, [-0.1, 0.3, ZBB], [VX[0] + TW / 2 + 0.2 - MXC, 0.3, ZBB], baseG);
  const addLab = put(bG, K.silk('第 0 层要加', 1.25, 0.5), -0.68, 0.112, ZBC), allLab = put(bG, K.silk('4 条里要加', 1.25, 0.5), -0.68, 0.112, ZBC);
  const addChip = put(bG, multi(['000048', '全部文件'], 1.3, 0.6, PAPER), 0.7, 0.1, ZBC);
  noShadow(bG);
  const headG = put(group, new THREE.Group(), 0, 0, 0), ZHD = ZB + 3.1;
  put(headG, plate('链表头', 1.4, 0.7, dark, { h: 0.4 }), MXC - 0.5, Y, ZHD);
  const listA = line(IRON, [MXC + 0.25, Y + 0.3, ZHD], [VX[1] - TW / 2 - 0.2, Y + 0.3, ZHD], headG);

  // ── 插一句：读的时候怎么用清单里的顺序（v 前面两块墨色结果牌）
  const ZRD0 = ZTONG + 0.95, ZRD1 = ZTONG + 2.15, readG = put(group, new THREE.Group(), VX[1], Y, 0);
  put(readG, plate(['读第 0 层：不按这个顺序', '盖住目标键的，按文件号 48 → 39 → 36 查'], TW + 0.2, 1.05, INK, { h: 0.1 }), 0, 0, ZRD0);
  put(readG, plate(['读第 1 层起：靠这个顺序', '按最小键排好，才能二分查找'], TW + 0.2, 1.05, INK, { h: 0.1 }), 0, 0, ZRD1);
  noShadow(readG);

  // ── 字节串 record（中间一排）：EncodeTo 一段段写出来
  // [第几项, 宽, 字, 颜色]；第 0–3 项是四个数，第 4 项是新增文件的前四段，第 5 项是两个键
  const CELLS = [
    [0, 0.7, ['标签', '2'], color], [0, 0.95, '47', GOLD],
    [1, 0.7, ['标签', '9'], color], [1, 0.95, '0', GOLD],
    [2, 0.7, ['标签', '3'], color], [2, 0.95, '49', GOLD],
    [3, 0.7, ['标签', '4'], color], [3, 0.95, '103', GOLD],
    [4, 0.7, ['标签', '7'], color], [4, 0.9, ['层号', '0'], GOLD], [4, 1.2, ['文件号', '48'], GOLD], [4, 1.6, ['大小 317', '占 2 字节'], GOLD],
    [5, 0.7, ['键长', '13'], GOLD], [5, 1.5, ['apple', '序号 97'], GOLD], [5, 0.7, ['键长', '13'], GOLD], [5, 1.5, ['peach', '序号 99'], GOLD],
  ];
  const NAMES = [['日志号'], ['前一个日志号'], ['下一个文件号'], ['最后序号'], ['新增文件'], ['最小键', '最大键']];
  const BYTES = [0, 2, 8, 13, 41], UPTO = [0, 1, 4, 5, 6];      // enc = 0..4 时 record 里有几个字节、已经写了前几项
  const ZM = ZB + 6.3, CD = 1.1, RX0 = -6.3, recG = put(group, new THREE.Group(), RX0, Y, ZM);   // 这一排的 z、格子的深、起点
  const cellX = [], items = [], itemX = [];                                                   // itemX[k] = [左沿, 右沿]（场景坐标）
  {
    let x = 0;
    for (let k = 0; k < 6; k++) {
      const mine = CELLS.map((c, i) => [c, i]).filter(([c]) => c[0] === k), w = mine.reduce((s, [c]) => s + c[1], 0);
      const g = put(recG, new THREE.Group(), x + w / 2, 0, 0);
      const frame = put(g, K.box(w + 0.16, 0.05, CD + 0.16, HOT, 0.06), 0, 0, 0);
      let cx = -w / 2;
      for (const [c, i] of mine) {
        put(g, plate(c[2], c[1] - 0.05, CD, c[3], { h: 0.26, r: 0.04 }), cx + c[1] / 2, 0, 0);
        cellX[i] = x + w / 2 + cx + c[1] / 2;
        cx += c[1];
      }
      const lw = (k < 4 ? w + 0.16 : w) / NAMES[k].length;
      NAMES[k].forEach((t, j, a) => put(g, K.silk(t, lw - 0.06, 0.46), (j - (a.length - 1) / 2) * w / a.length, 0.012, CD / 2 + 0.27));
      items.push({ g, frame });
      itemX.push([RX0 + x, RX0 + x + w]);
      x += w + (k < 4 ? 0.2 : 0);
    }
  }
  // 行首的深灰名牌：变量名 record + 现在有几个字节
  const capG = put(group, new THREE.Group(), RX0 - 0.8, Y, ZM);
  capG.add(K.box(1.3, 0.16, CD, NAME, 0.06));
  put(capG, K.silk('record', 0.6, CD - 0.1, { rot: true, ink: WHITE }), -0.31, 0.172, 0);
  const capN = BYTES.map((b) => put(capG, K.silk(b + ' 字节', 0.6, CD - 0.1, { rot: true, ink: WHITE }), 0.31, 0.172, 0));
  noShadow(capG);

  // ── 磁盘（最前）：MANIFEST-000004；CURRENT 到重启那一步才出现
  const ZF = ZB + 9.0, YP = Y + 0.12, ZFL = ZB + 7.99, ZLIP = ZB + 9.78;   // 账页上那排格子的 z，账页顶面，格子后面那行小字，最前面那条边
  const CX = -9.3, MX = -6.05, OLDX = (i) => -4.2 + i * 0.8, HX0 = -2.0, HW = 3.0, DW = 4.8, DX = HX0 + HW + DW / 2;
  const diskG = put(group, new THREE.Group(), 0, 0, 0);
  put(diskG, K.box(14.3, 0.08, 2.4, STEEL, 0.1), -0.45, Y, ZB + 8.85);
  put(diskG, K.box(13.9, 0.04, 2.24, PAPER, 0.06), -0.45, Y + 0.08, ZB + 8.85);
  put(diskG, plate(['MANIFEST', '-000004'], 2.3, 1.0, color, { h: 0.26 }), MX, YP, ZF);
  put(diskG, K.silk('磁盘上的账本', 2.3, 0.44), MX, YP + 0.012, ZFL);
  for (let i = 0; i < 3; i++) put(diskG, plate('第 ' + (i + 1) + ' 条', 0.74, 1.0, color, { h: 0.26, rot: true }), OLDX(i), YP, ZF);
  put(diskG, K.silk('以前记的 3 条', 2.3, 0.44), OLDX(1), YP + 0.012, ZFL);
  // 落盘挡条：左边的都已经 Sync 过
  const SYNC0 = HX0 - 0.1, SYNC1 = DX + DW / 2 + 0.1, syncG = put(diskG, new THREE.Group(), SYNC0, Y + 0.08, 0);
  const syncBar = put(syncG, K.box(0.08, 0.34, 1.62, IRON, 0.02), 0, 0, ZF + 0.26);
  const syncTong = put(syncG, plate('已落盘到这', 2.3, 0.5, IRON, { h: 0.1, ink: WHITE }), -1.19, 0, ZLIP);
  noShadow(diskG);
  // CURRENT：账本左边的一张卡片
  const curFG = put(group, new THREE.Group(), 0, 0, 0);
  put(curFG, K.box(3.3, 0.08, 2.4, STEEL, 0.1), CX, Y, ZB + 8.85);
  const curFrame = put(curFG, K.box(3.1, 0.05, 1.44, HOT, 0.08), CX, Y + 0.08, ZF);
  put(curFG, plate(['CURRENT', 'MANIFEST-000004'], 2.9, 1.24, PAPER), CX, Y + 0.08, ZF);
  put(curFG, K.silk('磁盘上的小文件', 2.9, 0.44), CX, Y + 0.092, ZFL);
  line(IRON, [CX + 1.5, Y + 0.3, ZF], [MX - 1.2, Y + 0.3, ZF], curFG);
  noShadow(curFG);
  // 新追加的一条：7 字节的头 + 41 字节的数据
  const newG = put(group, new THREE.Group(), 1.1, YP, 0);
  const newFrame = put(newG, K.box(DW + HW + 0.16, 0.05, 1.16, HOT, 0.06), (HX0 + DX + DW / 2) / 2 - 1.1, 0, ZF);
  put(newG, plate(['校验和', '4 字节'], 0.95, 1.0, dark, { h: 0.26 }), HX0 + 0.5 - 1.1, 0, ZF);
  put(newG, plate(['长度 41', '2 字节'], 1.0, 1.0, dark, { h: 0.26 }), HX0 + 1.5 - 1.1, 0, ZF);
  put(newG, plate(['类型 1', '1 字节'], 0.95, 1.0, dark, { h: 0.26 }), HX0 + 2.5 - 1.1, 0, ZF);
  put(newG, K.silk('7 字节的头', 2.4, 0.44), HX0 + HW / 2 - 1.1, 0.012, ZFL);
  put(newG, plate(['第 4 条的数据：41 字节', '变化单编码出的那一串'], DW - 0.05, 1.0, GOLD, { h: 0.26 }), DX - 1.1, 0, ZF);
  put(newG, K.silk('新追加的这条', 2.6, 0.44), DX - 1.1, 0.012, ZFL);
  noShadow(newG);
  const WAX = DX + 1.3, YW = Y + 0.5, ZW0 = ZM + CD / 2 + 0.6, ZW1 = ZF - 0.52;
  const writeA = line(HOT, [WAX, YW, ZW0], [WAX, YW, ZW1]), readA = line(HOT, [WAX, YW, ZW1], [WAX, YW, ZW0]);

  // ── “重启之后”的横幅：三处各一块，重启那几步的镜头里各看得到一块
  const BANX = 6.7 + 1.1, banG = put(group, new THREE.Group(), 0, 0, 0);
  put(banG, plate(['重启', '之后'], 2.6, 1.5, dark, { ink: WHITE }), PX, Y, ZM);
  put(banG, plate(['重启', '之后'], 1.9, 1.8, dark, { ink: WHITE }), BANX, Y, ZB + 8.85);
  put(banG, plate(['重启之后', '内存是空的，从磁盘恢复'], 3.6, 1.5, dark, { ink: WHITE }), -0.55, Y, ZB + 2.0);
  noShadow(banG);

  // ── 状态 → 画面
  // 状态字段（都可省；没写的道具就不出现）：
  //   edit 0          不画变化单（默认画）             e 0|1|3|5   变化单上已经设了几项（1 新增的文件，3 再加两个日志号，5 全了）
  //   hot [行号]      变化单上这一步正在读 / 写的行（0–3 四个数：值格变橙；4 新增的文件：围一圈橙框）
  //   panel 1         编号牌                           vsHot [行号]  编号牌上这一步用到的行      lognum 47   日志号那行写成 41 → 47
  //   old 'live' | 'ghost' | 'gone'  旧清单（默认 live）；ghost 时上面有“引用数 1 → 0”
  //   v 0|1|2         新清单 v：没有 / 空的 / 填好了    vhot 1   48 号那一格是橙的      vtag 0   隐去 v 的名牌
  //   refs 1|2        v 上的引用数小牌：1 = “0 → 1”（橙），2 = “1”
  //   cur 0|1         current_ 套着旧的 / 新的          curhot 1   这一步正在挪它（框变橙）
  //   bld 0|1|2|3     Builder：没有 / 只有底 / 摆上了 48 号 / 重启时攒了 4 条的文件    bhot 1   要加的那一格是橙的
  //   lock 0|1        大锁放开 / 后台线程拿着（不写 = 不画后台线程和锁）   list 1   链表头和它的箭头       lhot 1   箭头是橙的
  //   rd 1            v 前面两块“读的时候怎么用这个顺序”的墨色牌
  //   enc 0..4        record 里已经编了几组（1 日志号，2 四个数，3 新增文件的前四段，4 全部）；ehot [项号] 带橙框的项
  //   disk 1          磁盘上的账本                      file 1   末尾多了新的一条       fhot 1   新的一条带橙框
  //   sync 1          落盘挡条在末尾                    shot 1   挡条是橙的             write / read 1   record 和账本之间的箭头
  //   current 1       CURRENT 卡片                      chot 1   它带橙框               restart 1   “重启之后”的横幅
  function pose(s) {
    const e = s.e || 0, enc = s.enc == null ? -1 : s.enc, old = s.old || 'live', b = (v) => (v ? 1 : 0), cur = b(s.cur);
    const n = { ed: b(s.edit !== 0), f0: b(e >= 3), f1: b(e >= 3), f2: b(e >= 5), f3: b(e >= 5), f4: b(e >= 1), pn: b(s.panel),
      ol: b(old === 'live'), gh: b(old === 'ghost'), nv: b(s.v), vf: b(s.v === 2), cu: cur, cv: b(cur ? s.v : old !== 'gone'),
      bd: b(s.bld), bc: b(s.bld >= 2), th: b(s.lock != null), lk: b(s.lock === 1), hd: b(s.list), rd: b(s.rd),
      rt: b(enc >= 0), dk: b(s.disk), fl: b(s.file), sy: b(s.sync), cf: b(s.current), rs: b(s.restart) };
    for (let k = 0; k < 6; k++) n['c' + k] = b(enc >= 0 && k < UPTO[enc]);
    return { n, d: { hot: new Set(s.hot || []), vsHot: new Set(s.vsHot || []), ehot: new Set(s.ehot || []), lognum: s.lognum || 41,
      held: s.lock === 1, bytes: Math.max(enc, 0), vtag: s.vtag !== 0, vhot: !!s.vhot, refs: s.refs || 0, curhot: !!s.curhot,
      bld: s.bld || 0, bhot: !!s.bhot, lhot: !!s.lhot, fhot: !!s.fhot, shot: !!s.shot, chot: !!s.chot, write: !!s.write, read: !!s.read } };
  }
  function apply({ n, d }) {
    vis(editG, n.ed);
    eRows.forEach((r, i) => { vis(r.on, n['f' + i]); vis(r.off, 1 - n['f' + i]); K.paint(r.on.userData.box, d.hot.has(i) ? HOT : GOLD); });
    vis(fileRow.on, n.f4); vis(fileRow.off, 1 - n.f4); fileRow.frame.visible = d.hot.has(4);
    vis(panG, n.pn);
    vsRows.forEach((r, i) => K.paint(r.userData.box, d.vsHot.has(i) ? HOT : PAPER));
    vsRows[0].userData.show(d.lognum === 47 ? 1 : 0);
    vis(oldV.g, n.ol); vis(ghost, n.gh);
    vis(newV.g, n.nv); vis(newV.fill, n.vf); vTag.visible = d.vtag;
    K.paint(newV.chips[48], d.vhot ? HOT : PAPER);
    refNew.visible = d.refs > 0; refNew.userData.show(d.refs - 1); K.paint(refNew.userData.box, d.refs === 1 ? HOT : PAPER);
    curG.position.x = VX[0] + (VX[1] - VX[0]) * n.cu; vis(curG, n.cv);
    curBars.forEach((m) => K.paint(m, d.curhot ? HOT : IRON));
    vis(bG, n.bd); vis(addChip, n.bc);
    baseG.visible = d.bld < 3; addLab.visible = d.bld < 3; allLab.visible = d.bld === 3;
    addChip.userData.show(d.bld === 3 ? 1 : 0); K.paint(addChip.userData.box, d.bhot ? HOT : PAPER);
    vis(manG, n.th); vis(manTag, n.th); vis(lockG, n.th); vis(lockTag, n.th);
    lockG.position.x = LOCK[0][0] + (LOCK[1][0] - LOCK[0][0]) * n.lk;
    lockG.position.z = LOCK[0][1] + (LOCK[1][1] - LOCK[0][1]) * n.lk;
    shackle.position.y = 0.4 + 0.3 * (1 - n.lk);
    K.paint(lockBody, d.held ? BG : STEEL);
        vis(headG, n.hd); tint(listA, d.lhot ? HOT : IRON);
    vis(readG, n.rd);
    items.forEach((it, k) => { vis(it.g, n['c' + k]); it.frame.visible = d.ehot.has(k); });
    vis(capG, n.rt); capN.forEach((s, i) => { s.visible = i === d.bytes; });
    vis(diskG, n.dk); vis(curFG, n.cf); curFrame.visible = d.chot;
    vis(newG, n.fl); newFrame.visible = d.fhot;
    writeA.visible = d.write; readA.visible = d.read;
    syncG.position.x = SYNC0 + (SYNC1 - SYNC0) * n.sy;
    K.paint(syncBar, d.shot ? HOT : IRON); K.paint(syncTong.userData.box, d.shot ? HOT : IRON);
    vis(banG, n.rs);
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
  // 镜头：[x0, z0, x1, z1, 要框进来的高度]
  const Z0 = ZB - 0.12, ZE = EZ1 + 0.15, ZR = ZM + CD / 2 + 0.65, ZD0 = ZB + 7.55, ZD1 = ZB + 10.15, ZLV = ZTONG + 0.4;
  const VIEW = {
    all: [EX0 - 0.15, Z0, MXC + 1.55, ZE, 1.4],                 // 变化单 + 旧清单 + 后台线程和锁
    edit: [EX0 - 0.15, Z0, EX0 + EW + 0.15, ZE, 0.8],           // 只看变化单
    nums: [PX - 1.5, Z0, EX0 + EW + 0.15, ZE, 0.8],             // 编号牌 + 变化单
    lists: [VX[0] - TW / 2 - 0.25, Z0, VX[1] + TW / 2 + 0.25, ZLV, 1.4],   // 两份清单、Builder、后台线程和锁
    left: [VX[0] - TW / 2 - 0.25, Z0, MXC + BW / 2 + 0.15, ZLV, 1.4],     // 旧清单 + 中间那一格
    right: [MXC - BW / 2 - 0.15, Z0, VX[1] + TW / 2 + 0.25, ZLV, 1.4],    // 中间那一格 + 新清单
    vread: [VX[1] - TW / 2 - 0.25, Z0, VX[1] + TW / 2 + 0.25, ZRD1 + 0.65, 0.8],  // 新清单 + 前面两块牌
    enc0: [EX0 - 0.15, Z0, EX0 + EW + 0.15, ZR, 0.8],           // 变化单 + record 的头一项
    enc1: [EX0 - 0.15, Z0, itemX[3][1] + 0.4, ZR, 0.8],         // 变化单 + record 的四个数
    file1: [EX0 - 0.15, ZLAB - 0.35, itemX[4][1] + 0.3, ZR, 0.8],  // 变化单的下半 + 新增文件的前四段
    file2: [itemX[4][0] - 0.3, ZM - 1.0, itemX[5][1] + 0.3, ZR, 0.8],   // 新增文件 + 两个键
    append: [MX - 1.35, ZM - 0.7, DX + DW / 2 + 0.9, ZD1, 0.7], // record + 账本
    disk: [MX - 1.35, ZD0, DX + DW / 2 + 0.9, ZD1, 0.8],        // 账本
    boot: [CX - 1.75, ZM - 0.9, MX + 1.4, ZD1, 0.8],            // CURRENT + 账本的名字 + 横幅
    read: [MX - 1.35, ZM - 0.7, BANX + 1.1, ZD1, 0.7],          // record + 账本 + 横幅
  };
  const eVal = (i) => [VXC, ET + 0.09, rowZ(i)], eStrip = (j) => [stripX(j), ET + 0.09, ZSTR];
  const vSlot = (v, k) => [VX[v] + CHX, Y + 0.19, slotZ(k)], pRow = (i) => [PX, ET + 0.09, rowZ(i)];
  const cell = (i) => [RX0 + cellX[i], Y + 0.27, ZM], capAt = [RX0 - 0.8, Y + 0.17, ZM];
  const lockAt = (held) => [LOCK[held][0], Y + 0.3, LOCK[held][1]], manAt = [MANX, Y + 0.5, ZMAN], curAt = (v) => [VX[v] - 1.2, Y + 0.11, ZTONG];
  const hdrAt = [HX0 + 1.5, YP + 0.27, ZF], dataAt = [DX, YP + 0.27, ZF], syncAt = (x) => [x - 1.19, Y + 0.19, ZLIP];
  const ED = { e: 5, lock: 1 }, MEM = { ...ED, panel: 1, v: 2 }, ENC = { ...MEM, lock: 0 }, DONE = { ...MEM, disk: 1, file: 1, sync: 1 };
  const BOOT = { edit: 0, old: 'gone', disk: 1, file: 1, sync: 1, current: 1, restart: 1 };
  const steps = [
    { title: '谁来记这笔账',
      text: '这是刷盘的收尾。后台线程（蓝色小人）在跑 CompactMemTable，此刻拿着数据库的大锁：挂锁涂成它的蓝色，摆在它身边。它先备好一张空的变化单 edit（左边，各项都还没设），再调用 WriteLevel0Table 把冻结的内存表写成表文件 000048.ldb（造表在别的零件里演；写文件那段 WriteLevel0Table 会暂时放开大锁，写完再拿回来，db/db_impl.cc 518–520）。中间是此刻正在生效的文件清单，套着它的框叫 current_。',
      code: ['db/db_impl.cc', 549, 557],
      view: VIEW.all,
      state: { e: 0, lock: 1 },
      notes: [
        { at: manAt, title: '后台线程拿着大锁', text: '站着表示在跑。挂锁涂成它的蓝色、挨着它，表示大锁在它手里；改文件清单、改 current_ 都要拿着这把锁。' },
        { at: [ECX, ET + 0.09, rowZ(1)], title: '空的变化单', text: '半透明、虚线边的格子表示这一项还没设。' },
        { at: vSlot(0, 0), title: '现在的文件清单', text: '表文件是内存表写满后刷到磁盘上的、不再修改的有序文件，分成 7 层：第 0 层是内存表直接刷下来的，文件之间键范围会重叠；往下各层同一层的文件互不重叠，多数是后台整理出来的。这里画了第 0–2 层，第 3–6 层是空的。' },
      ] },
    { title: '新文件记到变化单上',
      text: '000048.ldb 写好了，先定它放哪一层：它的键范围 apple … peach 和第 0 层已有的两个文件重叠，所以放在第 0 层。AddFile 把这件事记到变化单上，一共 5 样：层号、文件号、大小、最小键、最大键。这时磁盘上已经有这个文件，但文件清单里还没有它。',
      code: ['db/db_impl.cc', 531, 540],
      view: VIEW.edit,
      state: { e: 1, hot: [4], lock: 1 },
      notes: [
        { at: eStrip(3), title: '带序号的键', text: '序号是每条写入领到的先后编号。这里记的键都带着序号：最小的一条是 apple（序号 97），最大的一条是 peach（序号 99）。' },
        { at: eStrip(2), title: '大小 317 字节', text: '整个 000048.ldb 的字节数，是造表那个零件里算出来的。' },
      ] },
    { title: '记下新的日志号',
      text: '日志文件和表文件共用一套文件编号：000041.log 是冻结的那张内存表对应的旧日志，000047.log 是写满时换上的新日志，48 给了新表文件。冻结表里的数据已经进了 000048.ldb，41 号日志用不着了，所以变化单上记“日志号 47”：以后恢复从 47 号日志读起就够。同时记下的“前一个日志号 0”是老版本留下的字段，这里填 0，后面不再提它。',
      code: ['db/db_impl.cc', 565, 569],
      view: VIEW.edit,
      state: { e: 3, hot: [0, 1], lock: 1 },
      notes: [{ at: eVal(0), title: '日志号 47', text: '这个数要等记进账本并落盘之后才算数，到那时更早的日志才可以删。' }] },
    { title: '补上文件号和序号',
      text: '进入 LogAndApply，也就是“记账并让它生效”的那个函数。不管调用方记了什么，它都再补两项：下一个可用的文件号 49、最后用掉的序号 103，照抄的是内存里此刻记着的数（左边那块编号牌）。每一笔账都带上这两个数，重启时读到最后一笔，就知道文件号和序号该从哪里接着用。',
      code: ['db/version_set.cc', 778, 790],
      view: VIEW.nums,
      state: { e: 5, hot: [2, 3], panel: 1, vsHot: [2, 3], lock: 1 },
      notes: [
        { at: pRow(2), title: '从这里照抄', text: '48 号已经给了新表文件，下一个可用的是 49；最近三条写入用掉了序号 101–103。' },
        { at: pRow(0), title: '这里还是 41', text: '内存里记着的日志号还没改。要等这笔账落盘之后，才改成变化单上的 47。' },
      ] },
    { title: '另做一份新的文件清单',
      text: '文件清单建好之后，里面的文件列表就不再改动，因为读数据的线程可能正拿着它在查。所以要变，就另做一份新的，代码里叫 v，此刻每一层都是空的。框 current_ 套着的是正在生效的那一份。造完表重新拿回大锁之后，后台线程就一直拿着它（造表时 WriteLevel0Table 暂时放开过）。',
      code: ['db/version_set.cc', 792, 792],
      view: VIEW.lists,
      state: { ...ED, panel: 1, v: 1 },
      notes: [
        { at: vSlot(1, 1), title: 'v 还是空的', text: '三层都没有文件。' },
        { at: curAt(0), title: 'current_', text: '读操作从它这里拿到文件清单。' },
        { at: lockAt(1), title: '大锁在后台线程手里', text: '锁涂成拿着它的线程的颜色。' },
      ] },
    { title: 'Builder 先记住底',
      text: 'Builder 是个临时工作台，用来把“旧清单 + 这次的变化”合成新清单。先让它记住底：base_ 指着 current_ 套着的那一份。它不改底，只另外记“在底之上加什么、删什么”。',
      code: ['db/version_set.cc', 793, 794],
      view: VIEW.left,
      state: { ...ED, panel: 1, v: 1, bld: 1 },
      notes: [{ at: [MXC - 0.8, Y + 0.3, ZBB], title: 'base_ 指着底', text: '箭头指向旧清单。' }] },
    { title: '摆上要加的文件',
      text: 'Apply 把变化单过一遍：这次只有一项“第 0 层加 000048”，就把它放进 Builder 第 0 层“要加”的那一栏。旧清单没有动。',
      code: ['db/version_set.cc', 666, 667],
      view: VIEW.left,
      state: { ...ED, panel: 1, v: 1, bld: 2, bhot: 1 },
      notes: [{ at: [MXC + 0.7, Y + 0.19, ZBC], title: '要加的文件', text: '代码里这一栏叫 added_files，里面的文件按最小键排好。' }] },
    { title: '合出新清单 v',
      text: 'SaveTo 逐层把“底里原有的文件”和“要加的文件”合到一起写进 v，每一层都按最小键排。第 0 层：48 号和 36 号都从 apple 开始，39 号从 cherry 开始，所以顺序是 48、36、39。第 1、2 层没有变化，原样带过来。v 已经完整，但 current_ 还套着旧清单：读操作看到的仍是两个文件。',
      code: ['db/version_set.cc', 683, 696],
      view: VIEW.right,
      state: { ...MEM, bld: 2, vhot: 1 },
      notes: [
        { at: vSlot(1, 0), title: '48 号排在最前', text: '两个文件都从 apple 开始时，再比键上带的序号，序号大的在前。36 号是更早刷下来的文件，里面的序号都比 48 号里的小，所以 48 号在前。' },
        { at: [VX[1] + CHX, Y + 0.19, ZL1], title: '下面各层原样带过来', text: '这次没有删文件，也没有往第 1、2 层加文件。' },
      ] },
    { title: '插一句：读时怎么用这个顺序',
      text: '这一步不在记账的流程里，是读数据时的代码，回答“清单为什么按最小键排”。每一层都用同一个比较器存成同一种有序列表。第 1 层往下，同层文件互不重叠，读的时候就在这个顺序上二分查找，直接找到唯一可能装着目标键的那个文件。第 0 层的文件互相重叠，这个顺序帮不上：读的时候先挑出范围盖住目标键的文件，再另按文件号从新到旧排一遍，逐个去查。源码没有单独说第 0 层为什么也按最小键存，它和别的层走的是同一段合并代码。',
      code: ['db/version_set.cc', 285, 298],
      view: VIEW.vread,
      state: { ...MEM, bld: 2, rd: 1 },
      notes: [
        { at: [VX[1], Y + 0.1, ZRD0], title: '第 0 层：另排一遍', text: '按文件号从大到小（NewestFirst）：文件号大的刷得晚、数据新，同一个键先在新文件里找到就不用往旧的找了。' },
        { at: [VX[1], Y + 0.1, ZRD1], title: '第 1 层起：二分查找', text: 'FindFile 在按最小键排好的文件列表上二分（version_set.cc 第 310 行），找出最大键不小于目标键的第一个文件。' },
      ] },
    { title: '放开大锁',
      text: '接下来要写磁盘，慢。LogAndApply 在这里把大锁放开：挂锁变灰、锁梁抬起，离开了后台线程；后台线程还站着，接着去写账本。写账本的这段时间，别的线程照常读写，它们看到的还是旧清单。数据库打开之后，来记账的只有后台线程，而后台任务一次只跑一个，所以账本不会被两个人同时写。Builder 已经用完，收走了。',
      code: ['db/version_set.cc', 816, 818],
      view: VIEW.left,
      state: { ...ENC },
      notes: [{ at: lockAt(0), title: '大锁放开了', text: '没人拿着时是灰色、锁梁打开，也不挨着线程。到落盘结束才重新拿回来。' }] },
    { title: '编码：日志号',
      text: '要写进账本的是一串字节，先在内存里拼好，代码里叫 record。EncodeTo 按固定顺序把变化单一项项看过去：设了的才写，没设的跳过（最前面的比较器名没设，跳过）。每一项的写法都一样：先写一个标签，说明“后面是什么”，再写内容。日志号的标签是 2，内容是 47；数字用变长整数，小于 128 的数占 1 个字节，所以这一项共 2 个字节。',
      code: ['db/version_edit.cc', 43, 50],
      view: VIEW.enc0,
      state: { ...ENC, enc: 1, hot: [0], ehot: [0] },
      notes: [
        { at: cell(0), title: '标签 2', text: '标签的数值写在源码里（kLogNumber = 2）。它已经写进了磁盘上的账本，源码注释说不该再改。' },
        { at: cell(1), title: '内容 47', text: '就是变化单上橙色那一格的值。' },
        { at: capAt, title: 'record：2 字节', text: '深灰名牌上是变量名 record 和它现在的长度。' },
      ] },
    { title: '其余三个数照此类推',
      text: '前一个日志号、下一个文件号、最后序号，写法和日志号一样，各是“标签 + 内容”2 个字节：标签 9 配 0，标签 3 配 49，标签 4 配 103。标签的数值和写的先后不是一回事，读的一方靠标签认出后面是什么。有了后两项，重启后文件号从 49 接着往后编，不会和账本里记过的文件撞号；序号至少从 103 往后编，重放日志时遇到更晚的写入还会再往后推。到这里 record 有 8 个字节。',
      code: ['db/version_edit.cc', 51, 62],
      view: VIEW.enc1,
      state: { ...ENC, enc: 2, hot: [1, 2, 3], ehot: [1, 2, 3] },
      notes: [{ at: capAt, title: 'record：8 字节', text: '四个数，每个 2 字节。' }] },
    { title: '编码：新增文件',
      text: '合并位置、删掉的文件这次都没有，对应的两个循环一圈也不转。然后是新增的文件：先写标签 7，后面依次是层号 0、文件号 48、文件大小 317，都是变长整数。317 超过 127，一个字节装不下，占 2 个字节。这一段共 5 个字节。',
      code: ['db/version_edit.cc', 76, 81],
      view: VIEW.file1,
      state: { ...ENC, enc: 3, hot: [4], ehot: [4] },
      notes: [
        { at: cell(8), title: '标签 7', text: 'kNewFile = 7，表示后面是一个新增的文件。' },
        { at: cell(11), title: '317 占 2 字节', text: '变长整数每个字节装 7 位：128 到 16383 之间的数占 2 个字节。' },
      ] },
    { title: '编码：最小键、最大键',
      text: '两个键各写成“长度 + 内容”。内容是带序号的键：apple 这 5 个字节，后面跟 8 个字节装序号和类型，共 13 个字节；peach 同理。长度 13 占 1 个字节。有了这两个键，以后查一个键时不用打开文件，就能判断它可不可能在这个文件里。整张变化单编完，record 一共 41 个字节。',
      code: ['db/version_edit.cc', 82, 84],
      view: VIEW.file2,
      state: { ...ENC, enc: 4, hot: [4], ehot: [5] },
      notes: [
        { at: cell(13), title: '最小键 13 字节', text: 'apple（5 字节）+ 序号 97 和类型（8 字节）。' },
        { at: cell(15), title: '一共 41 字节', text: '四个数 8 字节 + 新增文件 33 字节（5 + 14 + 14）。' },
      ] },
    { title: '追加到账本末尾',
      text: '账本是磁盘上的一个文件，名字是 MANIFEST-000004，里面是一条条记录，只往后添。AddRecord 把这 41 个字节当作一条新记录接在末尾，前面加 7 个字节的头（校验和 4、长度 2、类型 1），和预写日志用的是同一套格式。此时字节已经交给操作系统，但还不保证在盘上：灰色挡条“已落盘到这”没有动。',
      code: ['db/log_writer.cc', 94, 104],
      view: VIEW.append,
      state: { ...ENC, enc: 4, disk: 1, file: 1, fhot: 1, write: 1 },
      notes: [
        { at: hdrAt, title: '7 字节的头', text: '长度 41 就是那串字节的长度；类型 1 表示这是完整的一条，没有被切成几段。' },
        { at: [OLDX(1), YP + 0.27, ZF], title: '以前记的 3 条', text: '第 1 条是开这本账本时抄下的整份文件清单，后面每条是一次变化。画 3 条只是示意。' },
        { at: dataAt, title: '41 字节的数据', text: '就是上面 record 那一串，原样写进文件。这里缩成了一块，没有再逐段画。' },
      ] },
    { title: 'Sync 落盘',
      text: 'Sync 要求操作系统把账本真正写到盘上，写完才返回：灰色挡条挪到了末尾（这一步是橙的）。这是分界点。假如返回之前掉电，这一笔可能不在账本上，重启后就当没发生过：000048.ldb 没有任何账提到它，会被当垃圾删掉，数据从还没删的日志里重新读回来（日志里已经到盘上的部分；示例的写入没要求立刻落盘，掉电时日志末尾也可能缺一截）。假如返回之后掉电，这一笔在，重启后文件清单里就有 48 号文件。',
      code: ['db/version_set.cc', 824, 827],
      view: VIEW.disk,
      state: { ...ENC, enc: 4, disk: 1, file: 1, sync: 1, shot: 1 },
      notes: [
        { at: syncAt(SYNC1), title: '挡条挪到末尾', text: '挡条左边的都已经在盘上。' },
        { at: hdrAt, title: '要么有，要么没有', text: '掉电时只写了一半的记录，重启读到文件末尾时会把它当作没写过，不会读出半笔账。' },
      ] },
    { title: '拿回大锁，成功才装',
      text: '账本写完，重新拿回大锁。落盘成功才往下把新清单装上；失败的话 v 直接扔掉，内存里的文件清单保持原样。先把账记牢，再让内存里的清单生效。源码没写为什么，但能看出这样排的好处：清单一生效，后面就会据此删掉用不着的旧日志；要是那时账还没记牢就掉电，48 号文件不被承认，旧日志又没了，数据就丢了。',
      code: ['db/version_set.cc', 839, 848],
      view: VIEW.left,
      state: { ...DONE },
      notes: [
        { at: lockAt(1), title: '大锁拿回来了', text: '挂锁变回蓝色，回到后台线程身边。下面几步都拿着它。' },
        { at: curAt(0), title: '还套着旧的', text: '到这一步为止，读操作用的都是旧清单。' },
      ] },
    { title: '旧清单没人用了，释放',
      text: '装新清单的第一件事是放开旧的。每份文件清单都记着“有几处在用它”，叫引用数；current_ 不再用旧清单，它的引用数减 1。这次没有别的读操作握着它，1 减到 0，当场释放。假如此刻有读操作或迭代器还握着它，引用数到不了 0，它会留到那些人用完：他们手里那份文件列表从头到尾不变。',
      code: ['db/version_set.cc', 762, 766],
      view: VIEW.left,
      state: { ...DONE, old: 'ghost' },
      notes: [
        { at: [VX[0], Y + 0.14, ZT - 0.7], title: '引用数 1 → 0', text: '到 0 就释放（半透明、虚线边：已经不存在）。它握着的 36、39 号文件信息还被新清单握着，不受影响。' },
        { at: curAt(0), title: 'current_ 还没改', text: '下一行就改。全程拿着大锁，别的线程看不到这个中间状态。' },
      ] },
    { title: 'current_ 改指新清单',
      text: 'current_ = v，并给 v 记上一处引用（引用数 0 → 1）。框挪到了 v 上（这一步是橙的）。从这一刻起，新来的读操作拿到的文件清单里第 0 层有三个文件，000048.ldb 正式生效。',
      code: ['db/version_set.cc', 767, 768],
      view: VIEW.right,
      state: { ...DONE, old: 'gone', cur: 1, curhot: 1, refs: 1 },
      notes: [{ at: curAt(1), title: 'current_ 到了 v', text: '框套住哪一份，哪一份就是正在生效的文件清单。' }] },
    { title: '接到清单的链表上',
      text: '所有还有人在用的文件清单串成一条链表，清理没用的文件时，靠它知道哪些表文件还有人用、不能删。这一步把 v 接到链表上。这次旧清单已经释放，链上只有 v 这一份。',
      code: ['db/version_set.cc', 770, 774],
      view: VIEW.right,
      state: { ...DONE, old: 'gone', cur: 1, refs: 2, list: 1, lhot: 1 },
      notes: [{ at: [(MXC + 0.25 + VX[1] - TW / 2 - 0.2) / 2, Y + 0.3, ZHD], title: '链表头指向 v', text: '链表是环形双向的，这里只画了一个方向。' }] },
    { title: '内存里的日志号改成 47',
      text: '回到 LogAndApply，最后把内存里记着的日志号从 41 改成变化单上的 47。到这里这笔账记完了。接下来丢掉冻结的内存表、删掉 000041.log，是别的零件的事，不在这里演。',
      code: ['db/version_set.cc', 845, 846],
      view: VIEW.nums,
      state: { ...DONE, old: 'gone', cur: 1, refs: 2, list: 1, lognum: 47, vsHot: [0], hot: [0] },
      notes: [{ at: pRow(0), title: '41 → 47', text: '照抄变化单上的日志号。' }] },
    { title: '重启：先读 CURRENT',
      text: '时间跳到下一次打开数据库（深紫色横幅“重启之后”）。内存里什么都没有，文件清单要从磁盘上恢复。Recover 先读一个叫 CURRENT 的小文件，里面只有一行：账本的文件名 MANIFEST-000004。',
      code: ['db/version_set.cc', 869, 880],
      view: VIEW.boot,
      state: { ...BOOT, chot: 1 },
      notes: [{ at: [CX, Y + 0.17, ZF], title: '先读 CURRENT', text: '靠它知道该打开哪一本账本。' }] },
    { title: '重启：读出一条记录',
      text: '打开账本，从头一条条读记录。画面上是读到第 4 条（刚才追加的那条）时的样子：去掉 7 字节的头，拿到 41 个字节。前 3 条已经照下面两步的办法处理过。只写了一半的记录，在这里会被当作没写过。',
      code: ['db/version_set.cc', 905, 910],
      view: VIEW.read,
      state: { ...BOOT, enc: 4, fhot: 1, read: 1 },
      notes: [{ at: dataAt, title: '读到第 4 条', text: '橙色箭头：从账本读进内存。' }] },
    { title: '重启：解码成变化单',
      text: '把编码倒过来做：读一个标签，按标签认出后面是什么，填进一张空的变化单，一直读到这条记录结束。解出来的变化单和当初写进去的一模一样。遇到不认识的标签，会报“账本损坏”。',
      code: ['db/version_set.cc', 911, 912],
      view: VIEW.enc1,
      state: { ...BOOT, edit: 1, e: 5, hot: [0, 1, 2, 3, 4], enc: 4 },
      notes: [{ at: cell(0), title: '按标签填回去', text: '标签 2 后面的 47 填进“日志号”，其余同理。' }] },
    { title: '重启：重放出文件清单',
      text: '每解出一张变化单，就交给 Builder 套上去；全部读完，和前面一样合出文件清单，装成 current_。刚才那一笔如果落了盘，这里就读得到，第 0 层就是三个文件；没落盘就读不到，文件清单里就没有它。（重放完通常还会另开一本新账本，那一段不在这里演。）',
      code: ['db/version_set.cc', 922, 924],
      view: VIEW.lists,
      state: { ...BOOT, edit: 1, e: 5, v: 2, vtag: 0, cur: 1, bld: 3 },
      notes: [
        { at: [MXC + 0.7, Y + 0.19, ZBC], title: 'Builder 攒着 4 条', text: '重启时的底是一份空清单，4 条记录里提到的文件都摆在“要加”里。' },
        { at: vSlot(1, 0), title: '重放出的文件清单', text: '和掉电前内存里的那一份一样。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.6,
    title: '多了一个表文件，账怎么记',
    intro: '这是“内存表写满、刷到磁盘”的最后一段。前面，后台线程已经把冻结的内存表（写满后不再改、等着被写成文件的那一张）写成了一个新的表文件 000048.ldb；这里看数据库怎么把“多了一个文件”记下来并让它生效；后面丢掉冻结的内存表、删旧日志，不在这里演。三个叫法：变化单 = VersionEdit（这次变了什么），文件清单 = Version（每一层有哪些表文件），账本 = MANIFEST（磁盘上记着每次变化的文件）。最后四步跳到下一次打开数据库，画面上有深紫色的“重启之后”横幅。',
    steps, set,
  };
}
