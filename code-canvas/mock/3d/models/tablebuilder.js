// BuildTable + TableBuilder：把冻结的内存表按键的顺序读一遍，写成一个不可再改的 .ldb 表文件。
//
// 比喻：一条压块生产线。左边滑道上一张张白色记录按顺序排队滑进来，在压机下面攒够一块（约 4KB）就压成一块
// 琥珀色的数据块，接到右边那条"文件"的末尾；每压出一块，它前面的托盘里多一张索引卡。
// 收尾时索引卡收成一块索引块，连同元索引块和文件尾接在文件最后。
//
// 部件 → 源码
//   滑道上的白色记录片    BuildTable 的循环：iter 从头走到尾，每条 builder->Add(key, value)    db/builder.cc:21, 34-37
//                        （键必须严格递增）                                                  table/table_builder.cc:98-100
//   压机下的垫板和上面的记录片  Rep::data_block：正在攒的那一块                                   table/table_builder.cc:43, 117
//   压机（横梁上印 4KB）  攒到 options.block_size 就 Flush → WriteBlock：封块、压缩            table/table_builder.cc:119-122, 131, 148-186
//                        block_size 默认 4 * 1024                                            include/leveldb/options.h:101
//   右边一条琥珀色的块    已经 Append 进文件的数据块，按写入先后从左往右排（offset 递增）       table/table_builder.cc:195-207
//   前面托盘里的白卡      Rep::index_block：每个数据块一条（分隔键 → 块的位置）。一块的索引卡要等
//                        下一块的第一个键到了才记（pending_index_entry），最后一张在 Finish 里补上  table/table_builder.cc:44, 50-60, 102-109, 245-251
//   文件末尾三截          Finish：元索引块（浅色薄片）、索引块（白，5 道线 = 托盘里那 5 张卡）、文件尾（黑） table/table_builder.cc:227-266
//                        文件尾定长 48 字节：两个 BlockHandle + 魔数                          table/format.h:53, doc/table_format.md:5-15
//   没画的                过滤块（默认 filter_policy 为空，不写）；每块后面 5 字节的块尾（类型 + crc）；一张 4MB 的内存表实际会压出上千块，这里只画 5 块
//
// 状态 { progress: 0..1 }，默认 0
//   0          空闲：滑道、压机、文件台面、索引托盘全空
//   0..0.7     一条条 Add：记录片顺着滑道往压机走，压机下攒满（画成 4 片）就压成一块；0.5 时 = 3 块数据块 + 3 张索引卡 + 压机下 2 片
//   0.7..1     Finish：0.8 写元索引块，0.9 索引卡收成索引块（托盘清空），1 写文件尾
//   1          做完：5 块数据块 + 元索引 + 索引 + 文件尾 连成一条摆在出料端，机器里空了
export const demo = [{ progress: 0 }, { progress: 0.5 }, { progress: 1 }];

const NB = 5;          // 画出来的数据块数
const PER = 4;         // 画出来的"一块里攒几片记录"
const QUEUE = 5;       // 滑道上排队的记录片数
const DATA_END = 0.7;  // progress 到这里 Add 完，之后是 Finish

export default function tablebuilder(K, opts) {
  const { w, d, color, label, sub } = opts;
  const group = new K.THREE.Group();
  const PAPER = '#fffaf0', GREY = '#ced4da', STEEL = '#868e96';
  const BLOCK = K.shade(color, 1.35), META = K.shade(color, 1.55), BEDC = K.shade(color, 0.72);
  const put = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };

  const hw = w / 2, hd = d / 2;
  const BASE = 0.14, DECK = BASE + 0.12;       // 底板顶面 / 生产线台面
  const ZL = -hd + 0.55, LINE_D = 0.62;        // 生产线中心线的 z 和它的深
  const XP = -hw + 0.92;                       // 压机中心的 x
  const X0 = XP + 0.36;                        // 文件起点（第一块数据块的左边）
  const BH = 0.4, BD = 0.52;                   // 块的高、深
  const ZC = -hd + 0.13;                       // 压机立柱（在生产线后面）
  const ZT = ZL + LINE_D / 2 + 0.19, TRAY_TOP = BASE + 0.05; // 索引托盘（在生产线前面）

  // 底板、名字
  put(K.box(w, BASE, d, color, 0.12), 0, 0, 0);
  put(K.silk(label, 1.9, 0.86, { sub, ink: K.inkOn(color) }), hw - 0.97, BASE + 0.012, hd - 0.45);

  // 生产线台面：从进料端一直到出料端
  put(K.box(w - 0.04, DECK - BASE, LINE_D, BEDC, 0.05), 0, BASE, ZL);

  // 进料滑道：进料端高、压机端低，记录片在上面排队往下滑
  const RAMP_X0 = -hw + 0.02, RAMP_X1 = XP - 0.2, RAMP_L = RAMP_X1 - RAMP_X0, RAMP_H = 0.2;
  const wedge = new K.THREE.Shape();
  wedge.moveTo(0, 0); wedge.lineTo(RAMP_L, 0); wedge.lineTo(0, RAMP_H); wedge.closePath();
  const wedgeGeo = new K.THREE.ExtrudeGeometry(wedge, { depth: 0.52, bevelEnabled: false });
  wedgeGeo.translate(0, 0, -0.26);
  put(K.solid(wedgeGeo, GREY), RAMP_X0, DECK, ZL);
  const rampY = (x) => DECK + RAMP_H * Math.max(0, Math.min(1, (RAMP_X1 - x) / RAMP_L));
  const slice = () => K.box(0.035, 0.36, 0.46, PAPER, 0.01);
  const queue = [];
  for (let j = 0; j < QUEUE; j++) queue.push(put(slice(), 0, DECK, ZL));
  const QPITCH = 0.115, QX = XP - 0.24;        // 记录片走到 QX 就进了压机

  // 压机：后立柱 + 横梁 + 活塞杆 + 压头；压头下面是正在攒的那一块
  put(K.box(0.46, 1.2 - BASE, 0.22, STEEL, 0.05), XP, BASE, ZC);
  put(K.box(0.46, 0.16, 0.82, STEEL, 0.05), XP, 1.2, -hd + 0.43);
  put(K.silk('4KB', 0.44, 0.34, { ink: K.inkOn(STEEL) }), XP, 1.372, -hd + 0.62);
  const rod = put(K.cyl(0.05, 1, GREY, { seg: 12 }), XP, 0, ZL);
  const head = put(K.box(0.34, 0.12, 0.54, GREY, 0.04), XP, 0, ZL);
  const PAD = DECK + 0.02;                     // 垫板顶面：正在攒的那一块放在这
  put(K.box(0.34, PAD - DECK, 0.54, GREY, 0.04), XP, DECK, ZL);
  const HEAD_UP = 0.84, HEAD_DOWN = PAD + 0.36 + 0.01;
  const pending = [];
  for (let k = 0; k < PER; k++) pending.push(put(slice(), XP + 0.085 - k * 0.055, PAD, ZL));

  // 文件：从左到右一截一截接起来，和磁盘上的表文件（models/sstfile.js）同一个长相
  let x = X0;
  const GAP = 0.02;
  const seg = (segW, h, c) => {
    const g = new K.THREE.Group(), mid = x + segW / 2;
    g.add(K.at(K.box(segW, h, BD, c, 0.02), mid, 0, 0));
    x += segW + GAP;
    put(g, 0, DECK, ZL);
    return { g, mid };
  };
  const rule = (len) => K.box(len, 0.012, 0.035, K.INK, 0.01, { edges: false }); // 一道线 = 一条索引
  const blocks = [];
  for (let i = 0; i < NB; i++) blocks.push(seg(0.19, BH, BLOCK));
  x += 0.04;
  const IDX_W = 0.18;
  const metaindex = seg(0.06, BH * 0.8, META), indexBlock = seg(IDX_W, BH, PAPER), footer = seg(0.09, BH * 0.72, K.INK);
  for (let i = 0; i < NB; i++) indexBlock.g.add(K.at(rule(IDX_W * 0.66), indexBlock.mid, BH, (i - (NB - 1) / 2) * (BD / (NB + 0.6))));

  // 索引托盘：每个数据块对应一张划了一道线的白卡，摆在那一块的正前方
  const TX0 = X0 - 0.05, TX1 = hw - 0.02;
  put(K.box(TX1 - TX0, TRAY_TOP - BASE, 0.3, STEEL, 0.04), (TX0 + TX1) / 2, BASE, ZT);
  const cards = blocks.map((b) => {
    const g = new K.THREE.Group();
    g.add(K.box(0.15, 0.04, 0.2, PAPER, 0.02), K.at(rule(0.1), 0, 0.04, 0));
    return put(g, b.mid, TRAY_TOP, ZT);
  });
  put(K.silk('索引', 0.36, 0.26, { ink: K.inkOn(STEEL) }), (indexBlock.mid + footer.mid) / 2 - 0.02, TRAY_TOP + 0.012, ZT);

  let cur = 0, gen = 0;
  function apply(p) {
    cur = p;
    const dataF = Math.min(1, p / DATA_END) * NB;          // 已经 Add 进来的量，单位：块
    const written = Math.min(NB, Math.floor(dataF + 1e-9)); // 已经写进文件的数据块
    const frac = written < NB ? dataF - written : 0;
    const held = Math.floor(frac * PER + 1e-9);             // 压机下攒着几片
    const left = Math.round((NB - dataF) * PER * 1e6) / 1e6; // 内存表里还剩多少片没进来
    const phase = (dataF * PER) % 1;

    queue.forEach((m, j) => {
      m.visible = p > 0 && j < left;
      m.position.x = QX - (j + 1 - phase) * QPITCH;
      m.position.y = rampY(m.position.x);
    });
    pending.forEach((m, k) => { m.visible = k < held; });

    const dip = frac > 0.75 ? (frac - 0.75) / 0.25 : 0;    // 攒满前压头往下走
    head.position.y = HEAD_UP + (HEAD_DOWN - HEAD_UP) * dip;
    rod.position.y = head.position.y + 0.12;
    rod.scale.y = 1.2 - rod.position.y;

    blocks.forEach((b, i) => { b.g.visible = i < written; });
    metaindex.g.visible = p >= 0.8 - 1e-9;
    indexBlock.g.visible = p >= 0.9 - 1e-9;
    footer.g.visible = p >= 1 - 1e-9;

    // 索引卡：一块的卡要等下一块的第一条记录到了才记；索引块写出去之后托盘清空
    const noted = indexBlock.g.visible ? 0 : (held > 0 ? written : Math.max(0, written - 1));
    cards.forEach((m, i) => { m.visible = i < noted; });
  }
  apply(0);

  return {
    group,
    top: BASE,
    stand: [-hw + 0.42, hd - 0.42],
    set(state, animate) {
      const raw = Number(state && state.progress);
      const target = Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0));
      const g = ++gen, from = cur;
      if (animate && from !== target) K.tween(600, (k) => { if (g === gen) apply(from + (target - from) * k); });
      else apply(target);
    },
  };
}
