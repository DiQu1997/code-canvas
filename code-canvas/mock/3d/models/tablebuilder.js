// BuildTable + TableBuilder：把冻结的内存表按键的顺序读一遍，写成一个不可再改的 .ldb 表文件。
//
// 比喻：一条压块生产线。左边滑道上一条条白色记录按键的顺序（面上印着 a、b、c…，a 最先进）排队滑到压头下摞起来，
// 摞满一块（约 4KB）就压成一块琥珀色的数据块，接到右边那条"文件"的末尾；每压出一块，它前面的托盘里多一张索引卡。
// 收尾时索引卡收成一块索引块，连同元索引块和文件尾接在文件最后。
//
// 部件 → 源码
//   滑道上的白色记录条    BuildTable 的循环：iter 从头走到尾，每条 builder->Add(key, value)    db/builder.cc:21, 34-37
//                        （和内存表零件里躺着的白色记录条是同一样东西）
//   记录条上的 a、b、c…   键：Add 要求每个键都比上一个大                                      table/table_builder.cc:98-100
//   压头下垫板上的那一摞  Rep::data_block：正在攒的那一块                                    table/table_builder.cc:43, 117
//   压机（横梁上印 4KB）  攒到 options.block_size 就 Flush → WriteBlock：封块、压缩            table/table_builder.cc:119-122, 131, 148-186
//                        block_size 默认 4 * 1024                                            include/leveldb/options.h:101
//   右边一条琥珀色的块    已经 Append 进文件的数据块，按写入先后从左往右排（offset 递增）       table/table_builder.cc:195-207
//   前面托盘里的白卡      Rep::index_block：每个数据块一条（分隔键 → 块的位置）。一块的索引卡要等
//                        下一块的第一个键到了才记（pending_index_entry），最后一张在 Finish 里补上  table/table_builder.cc:44, 50-60, 102-109, 245-251
//   文件末尾三截          Finish：元索引块（浅色薄片）、索引块（白，5 道线 = 托盘里那 5 张卡）、文件尾（黑） table/table_builder.cc:227-266
//                        文件尾定长 48 字节：两个 BlockHandle + 魔数                          table/format.h:50-53, doc/table_format.md:5-15
//   成品的长相            和磁盘上的表文件（models/sstfile.js）一样：5 块 + 浅薄片 + 划线白卡 + 黑封口，从 -x 到 +x
//   没画的                过滤块（默认 filter_policy 为空，不写）；每块后面 5 字节的块尾（类型 + crc）；
//                        一张 4MB 的内存表实际会压出上千块、每块几十条记录，这里只画 5 块、每块 3 条
//
// 状态 { progress: 0..1 }，默认 0
//   0          空闲：滑道、压机、文件台面、索引托盘全空
//   0..0.68    一条条 Add：记录条顺着滑道滑到压头下摞起来，摞满 3 条压成一块；0.5 时 = 3 块数据块 + 3 张索引卡 + 压头下 2 条 + 滑道上 3 条
//   0.68..1    Finish：0.8 写元索引块，0.9 索引卡收成索引块（托盘清空），1 写文件尾
//   1          做完：5 块数据块 + 元索引 + 索引 + 文件尾 连成一条摆在出料端，机器里空了
// 过渡：progress 变大时按中间值匀速走过去（0→1 约 900ms）；变小（成品被拿走、或往回翻）时直接清到目标，不倒放。
export const demo = [{ progress: 0 }, { progress: 0.5 }, { progress: 1 }];

const NB = 5;           // 画出来的数据块数
const PER = 3;          // 画出来的"一块里攒几条记录"
const QUEUE = 3;        // 滑道上同时排着几条
const DATA_END = 0.68;  // progress 到这里 Add 完，之后是 Finish
const META_AT = 0.8, INDEX_AT = 0.9;

export default function tablebuilder(K, opts) {
  const { w, d, color, label, sub } = opts;
  const group = new K.THREE.Group();
  const PAPER = '#fffaf0', GREY = '#ced4da', STEEL = '#868e96';
  const BLOCK = K.shade(color, 1.1), META = K.shade(color, 1.55), BEDC = K.shade(color, 0.72);
  const put = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };

  const hw = w / 2, hd = d / 2;
  const BASE = 0.14, DECK = BASE + 0.12;       // 底板顶面 / 生产线台面
  const ZL = -hd + 0.55, LINE_D = 0.62;        // 生产线中心线的 z 和它的深
  const XP = -hw + 0.92;                       // 压机中心的 x
  const X0 = XP + 0.36;                        // 文件起点（第一块数据块的左边）
  const BH = 0.4, BD = 0.52;                   // 块的高、深
  const ZC = -hd + 0.13;                       // 压机立柱（在生产线后面）
  const ZT = ZL + LINE_D / 2 + 0.19, TRAY_TOP = BASE + 0.05; // 索引托盘（在生产线前面）
  const BEAM_Y = 1.2, BEAM_H = 0.16, BEAM_Z0 = -hd + 0.02, BEAM_D = 0.82;

  // 底板、名字
  put(K.box(w, BASE, d, color, 0.12), 0, 0, 0);
  put(K.silk(label, 1.9, 0.86, { sub, ink: K.inkOn(color) }), hw - 0.97, BASE + 0.012, hd - 0.45);

  // 生产线台面：从进料端一直到出料端
  put(K.box(w - 0.04, DECK - BASE, LINE_D, BEDC, 0.05), 0, BASE, ZL);

  // 进料滑道：进料端高、压机端低
  const RAMP_X0 = -hw + 0.02, RAMP_X1 = XP - 0.2, RAMP_L = RAMP_X1 - RAMP_X0, RAMP_H = 0.2;
  const wedge = new K.THREE.Shape();
  wedge.moveTo(0, 0); wedge.lineTo(RAMP_L, 0); wedge.lineTo(0, RAMP_H); wedge.closePath();
  const wedgeGeo = new K.THREE.ExtrudeGeometry(wedge, { depth: 0.52, bevelEnabled: false });
  wedgeGeo.translate(0, 0, -0.26);
  put(K.solid(wedgeGeo, GREY), RAMP_X0, DECK, ZL);
  const rampY = (x) => DECK + RAMP_H * Math.max(0, Math.min(1, (RAMP_X1 - x) / RAMP_L));

  // 压机：后立柱 + 横梁 + 活塞杆 + 压头 + 垫板（正在攒的那一块放在垫板上）
  put(K.box(0.46, BEAM_Y - BASE, 0.22, STEEL, 0.05), XP, BASE, ZC);
  put(K.box(0.46, BEAM_H, BEAM_D, STEEL, 0.05), XP, BEAM_Y, BEAM_Z0 + BEAM_D / 2);
  put(K.silk('4KB', 0.44, 0.34, { ink: K.inkOn(STEEL) }), XP, BEAM_Y + BEAM_H + 0.012, -hd + 0.62);
  const rod = put(K.cyl(0.05, 1, GREY, { seg: 12 }), XP, 0, ZL);
  const head = put(K.box(0.34, 0.12, 0.54, GREY, 0.04), XP, 0, ZL);
  const PAD = DECK + 0.02;
  put(K.box(0.34, PAD - DECK, 0.54, GREY, 0.04), XP, DECK, ZL);

  // 记录条：一条躺着的白色记录，面上印着它的键。按键的顺序一条条造好，谁排在哪由 apply 决定
  const REC_W = 0.19, REC_H = BH / PER - 0.003, REC_D = 0.46;   // 摞满 PER 条正好是一块数据块的大小
  const TILT = Math.atan(RAMP_H / RAMP_L);
  const QPITCH = 0.2, slotX = (q) => XP - 0.36 - q * QPITCH;    // 滑道上第 q 个排队位（0 最靠压机）
  const entries = [];
  for (let e = 0; e < NB * PER; e++) {
    const g = new K.THREE.Group();
    g.add(K.box(REC_W, REC_H, REC_D, PAPER, 0.02));
    g.add(K.at(K.silk(String.fromCharCode(97 + e), REC_W, REC_D * 0.8), 0, REC_H + 0.004, 0));
    entries.push(put(g, 0, 0, ZL));
  }
  const HEAD_UP = 0.84, HEAD_DOWN = PAD + BH + 0.01;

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
  const IDX_W = 0.18, FOOT_H = BH * 0.72;
  const metaindex = seg(0.06, BH * 0.8, META), indexBlock = seg(IDX_W, BH, PAPER), footer = seg(0.09, FOOT_H, K.INK);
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
    const entF = Math.min(1, p / DATA_END) * NB * PER;       // 已经 Add 进来多少条（带小数：下一条走到半路）
    const arrived = Math.min(NB * PER, Math.floor(entF + 1e-9));
    const phase = entF - arrived;
    const written = Math.floor(arrived / PER);                // 已经写进文件的数据块
    const held = arrived - written * PER;                     // 压头下攒着几张

    entries.forEach((g, e) => {
      const q = e - arrived;                                  // 还排在滑道上的第几位；负数 = 已经摞到压头下了
      g.visible = p > 0 && e >= written * PER && q < QUEUE;
      if (!g.visible) return;
      if (q < 0) {                                            // 摞在垫板上
        g.position.set(XP, PAD + (e - written * PER) * (BH / PER), ZL); g.rotation.z = 0;
      } else if (q > 0) {                                     // 在滑道上往前挪一位
        const px = slotX(q) + (slotX(q - 1) - slotX(q)) * phase;
        g.position.set(px, rampY(px), ZL); g.rotation.z = -TILT;
      } else {                                                // 排头这一条：离开滑道，先抬到位再平移到那一摞上面
        const x0 = slotX(0), lift = Math.min(1, phase * 2.2);
        g.position.set(x0 + (XP - x0) * phase, rampY(x0) + (PAD + held * (BH / PER) - rampY(x0)) * lift, ZL);
        g.rotation.z = -TILT * (1 - lift);
      }
    });

    const full = (held + phase) / PER;                        // 这一块攒了几成；快满时压头往下走
    const dip = full > 0.6 ? (full - 0.6) / 0.4 : 0;
    head.position.y = HEAD_UP + (HEAD_DOWN - HEAD_UP) * dip;
    rod.position.y = head.position.y + 0.12;
    rod.scale.y = BEAM_Y - rod.position.y;

    blocks.forEach((b, i) => { b.g.visible = i < written; });
    metaindex.g.visible = p >= META_AT - 1e-9;
    indexBlock.g.visible = p >= INDEX_AT - 1e-9;
    footer.g.visible = p >= 1 - 1e-9;

    // 索引卡：一块的卡要等下一块的第一条记录到了才记；索引块写出去之后托盘清空
    const noted = indexBlock.g.visible ? 0 : (held > 0 ? written : Math.max(0, written - 1));
    cards.forEach((m, i) => { m.visible = i < noted; });
  }
  apply(0);

  // K.tween 给的 k 是缓进缓出的；这里还原成匀速，记录条才不会在中段快得看不清
  const linear = (k) => (k < 0.5 ? Math.sqrt(k / 2) : 1 - Math.sqrt((1 - k) / 2));

  const legend = [
    { at: [RAMP_X0 + RAMP_L * 0.3, rampY(RAMP_X0 + RAMP_L * 0.3), ZL + 0.26],   // 滑道朝前的那条边
      title: '按键从小到大',
      text: '记录必须按键从小到大一条条加进来；内存表本来就是这个顺序。',
      ref: ['table/table_builder.cc', 98, 100] },
    { at: [XP, BEAM_Y + BEAM_H / 2, BEAM_Z0 + BEAM_D],                           // 压机横梁朝前的那一面
      title: '约 4KB 一块',
      text: '记录先攒着，估计大小到了默认的 4KB 就封成一块，写进文件。',
      ref: ['table/table_builder.cc', 119, 122] },
    { at: [blocks[1].mid, TRAY_TOP, ZT + 0.12],                                  // 索引托盘靠前的边
      title: '每块一条索引',
      text: '每写出一块记一条：一个分隔键，加这一块在文件里的位置和大小。',
      ref: ['table/table_builder.cc', 104, 107] },
    { at: [footer.mid, DECK, ZL + BD / 2],                                       // 文件尾落脚的地方（出料端）
      title: '索引块和文件尾',
      text: '收尾时把索引写成一块，再写定长 48 字节的文件尾指向它。',
      ref: ['table/table_builder.cc', 252, 262] },
  ];

  return {
    group,
    top: BASE,
    stand: [-hw + 0.42, hd - 0.42],
    legend,
    set(state, animate) {
      const raw = Number(state && state.progress);
      const target = Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0));
      const g = ++gen, from = cur;
      if (animate && target > from) {
        K.tween(300 + 600 * (target - from), (k) => { if (g === gen) apply(from + (target - from) * linear(k)); });
      } else apply(target);
    },
  };
}
