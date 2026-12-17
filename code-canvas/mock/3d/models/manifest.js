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
