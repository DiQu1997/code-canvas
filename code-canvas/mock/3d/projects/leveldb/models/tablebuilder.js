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

// ────────────────────────────────────────────────────────────────────────────────────────────────
// 进入内部：冻结的内存表里的九条记录，怎么一条条压成表文件 000048.ldb。
//
// 场景从后往前三排，全部平躺；道具到第一次讲到它的那一步才出现：
//   后排  冻结内存表的九条记录 + iter 套环；中间是求分隔键的比较台（用时才摆出来）；右边是新文件的档案 meta
//   中排  TableBuilder 的账本（Rep 的成员）：左边 data_block 托盘，中间三块变量牌，右边 index_block 托盘
//   前排  文件 000048.ldb：一截一截从左往右接长；游标 + 变量牌 = offset
//
// 颜色照规程第十一节：变量名一律印在深灰名牌上；值格平时中性，这一步改了变橙，定下不再变的是金；
// 行、块底下露出橙边 = 这一步刚写进去的；墨色牌子 = 一次比较的结论，用完就收；虚线边 + 半透明 = 假设或不存在。
//
// 部件 → 源码
//   九条记录 + iter 套环     BuildTable 的循环：SeekToFirst / Valid / Next                    db/builder.cc:21, 34-37
//   meta 四格                FileMetaData：number、smallest、largest、file_size               db/builder.cc:20, 32, 39, 45
//   last_key 牌              Rep::last_key：上一个加进来的键；求分隔键时被原地改短              table/table_builder.cc:45, 104, 115, 246
//   pending_index_entry 牌   Rep::pending_index_entry：上一块的索引还欠着                       table/table_builder.cc:59, 108, 133
//   pending_handle 牌        Rep::pending_handle：刚写完那一块的（偏移, 大小）                  table/table_builder.cc:60, 131, 195-196
//   data_block 托盘          Rep::data_block；一行 = 一条记录的五段                             table/block_builder.cc:16-21, 89-98
//   托盘最下面一行（灰）      块尾：重启点数组 + 个数                                           table/block_builder.cc:24-26, 62-66
//   重启点小图（假设）        读的时候先在重启点之间二分，再顺着解                               table/block.cc:165-228
//   index_block 托盘         Rep::index_block：分隔键 → 那一块的 BlockHandle                    table/table_builder.cc:44, 105-107
//   比较台                   FindShortestSeparator / FindShortSuccessor                       util/comparator.cc:31-66
//   文件里的琥珀色块          WriteRawBlock 追加的块内容；深色窄条 = 5 字节块尾                  table/table_builder.cc:197-204, table/format.h:79
//   offset 游标 + 牌          Rep::offset：文件写到哪了                                         table/table_builder.cc:41, 206, 264
//   浅色窄块 / 白块 / 灰块    元索引块 / 索引块 / 48 字节文件尾                                 table/table_builder.cc:228-265, table/format.cc:32-39
//
// 字节数是照格式一条条算出来的（见下面 entB / BSZ / ISZ），前提：每 3 条满一块、每个值 1 字节、块不压缩。
// 文件各段的宽度按字节数的比例画（1 字节 0.056），只有 5 字节块尾和 8 字节元索引块为了印得下字画宽了。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', DGREY = '#868e96', LIGHT = '#e9ecef', NAME = '#495057', FOOT = '#adb5bd';
  const DARK = K.shade(color, 0.6);
  const BLOCK = K.shade(color, 1.1), META = K.shade(color, 1.55), TRAY = K.shade(color, 1.6), VALC = K.shade(color, 1.3);

  // ── 数据：规程里“内存表写满之后的刷盘”那一节
  const KEYS = ['apple', 'banana', 'cherry', 'fig', 'grape', 'kiwi', 'lime', 'mango', 'peach'];
  const SEQ = [97, 95, 100, 102, 96, 101, 103, 98, 99];
  const SEP = ['d', 'kiwi', 'q'];                            // 三个分隔键（推导见求分隔键的那三步）
  const varint = (v) => (v < 128 ? 1 : 2);
  const entB = (i) => 3 + (KEYS[i].length + 8) + 1;          // 三个数字各 1 字节 + 键（用户键 + 8）+ 值 1 字节
  const BSZ = [0, 1, 2].map((b) => entB(3 * b) + entB(3 * b + 1) + entB(3 * b + 2) + 4 + 4);   // + 一个重启点 + 个数
  const BOFF = [0, BSZ[0] + 5, BSZ[0] + BSZ[1] + 10];
  const MOFF = BOFF[2] + BSZ[2] + 5, MSZ = 8;                // 空的元索引块：一个重启点 + 个数
  const IOFF = MOFF + MSZ + 5;
  const ISZ = SEP.reduce((a, k, b) => a + 3 + (k.length + 8) + varint(BOFF[b]) + varint(BSZ[b]), 0) + 3 * 4 + 4;
  const FOFF = IOFF + ISZ + 5, FSZ = 48, TOTAL = FOFF + FSZ;
  const OFFS = [0, BOFF[1], BOFF[2], MOFF, IOFF, FOFF, TOTAL];   // offset 先后取过的值
  const OFFP = [0, 2, 4, 6, 8, 10, 11];                          // 取这个值时文件里已有几截
  const hText = (o, s) => '偏移 ' + o + ' · 大小 ' + s;

  // ── 小工具（画法沿用内存表那个样板）
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线边：沿矩形四边摆一串小短条（WebGL 的线只有 1 像素宽，太淡）
  function dashes(w, d, y, col) {
    const g = new THREE.Group(), L = 0.24, GP = 0.14, T = 0.05;
    const side = (len, fn) => {
      const n = Math.max(1, Math.round((len + GP) / (L + GP))), step = len / n;
      for (let i = 0; i < n; i++) fn(-len / 2 + step * (i + 0.5), Math.max(0.05, step - GP));
    };
    side(w, (c, l) => { for (const z of [-d / 2, d / 2]) g.add(K.at(K.box(l, 0.02, T, col, 0.005, { edges: false }), c, y, z)); });
    side(d, (c, l) => { for (const x of [-w / 2, w / 2]) g.add(K.at(K.box(T, 0.02, l, col, 0.005, { edges: false }), x, y, c)); });
    return noShadow(g);
  }
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份。
  // o.outline：底下垫一圈墨色（金色结果牌用，免得和零件的琥珀色混）；o.dash：虚线边的颜色；o.opacity：半透明
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.1, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    if (o.outline) g.add(K.box(w + 0.12, h * 0.7, d + 0.12, INK, (o.r ?? 0.05) + 0.04));
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(dashes(w + 0.1, d + 0.1, h + 0.012, o.dash));
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(K.silk(t, (w - 0.06) / n, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return g;
  }
  // 变量牌：后半条深灰名牌（变量名，白字），前面一格是它此刻的值（几种值各印一份，只亮一份）。
  // 值格平时中性纸白，这一步改了涂橙，定下不再变的涂金
  function varPlate(name, values, w, d) {
    const g = new THREE.Group(), dn = Math.min(0.58, d * 0.46), dv = d - dn - 0.03, vals = {};
    const cell = put(g, K.box(w, 0.1, dv, PAPER, 0.05), 0, 0, d / 2 - dv / 2);
    put(g, plate(name, w, dn, NAME, { h: 0.12 }), 0, 0, -d / 2 + dn / 2);
    values.forEach((v) => { vals[v] = put(g, K.silk(v, w - 0.16, dv - 0.06), 0, 0.112, d / 2 - dv / 2); });
    return { g, show(v) { for (const k of values) vals[k].visible = k === String(v); }, paint(c) { K.paint(cell, c); } };
  }
  // 橙边：垫在一行 / 一块底下，比它大一圈；只在“这一步刚写进去”时露出来
  const rim = (w, d) => noShadow(K.box(w + 0.24, 0.05, d + 0.24, CALL, 0.06));

  // ── 尺寸
  const W = 20.4, D = 13, FT = 0.12;
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));

  // ── 后排左：冻结的内存表，九条记录 + 尽头
  const RECW = 0.84, recX = (i) => -9.55 + i * 0.92, END = 9;
  const ZK0 = -5.75, ZK1 = -4.05, ZI = -3.6;                 // 记录条的后端 / 前端，iter 舌片的 z
  const ZTITLE = -6.12, TD = 0.66;
  put(group, plate('冻结的内存表：9 条记录，已按键排好', recX(END) + RECW / 2 - (recX(0) - RECW / 2), TD, DGREY),
    (recX(0) + recX(END)) / 2, FT, ZTITLE);
  KEYS.forEach((k, i) => put(group, plate(k, RECW, ZK1 - ZK0, PAPER, { rot: true, r: 0.04 }), recX(i), FT, (ZK0 + ZK1) / 2));
  put(group, plate('后面没有了', RECW, ZK1 - ZK0, GREY, { rot: true, r: 0.04, opacity: 0.45, dash: DGREY }), recX(END), FT, (ZK0 + ZK1) / 2);
  // iter：套环 + 名牌。套环平时深灰，这一步挪了就变橙
  const iterG = put(group, new THREE.Group(), recX(0), FT, 0);
  const iterRing = put(iterG, K.box(RECW + 0.2, 0.06, ZK1 - ZK0 + 0.2, NAME, 0.06), 0, 0, (ZK0 + ZK1) / 2);
  put(iterG, plate('iter', RECW + 0.2, 0.8, NAME, { r: 0.05 }), 0, 0, ZI);
  noShadow(iterG);

  // ── 后排右：meta（FileMetaData），四格摆成两行
  const MW = 2.35, MDEP = 1.38, metaX = (j) => 6.35 + (j % 2) * 2.45, metaZ = (j) => -5.08 + (j >> 1) * 1.46;
  put(group, plate('meta：新文件的档案', 2.45 + MW, TD, DGREY), (metaX(0) + metaX(1)) / 2, FT, ZTITLE);
  const metaV = {};
  [['number', ['48']], ['file_size', ['0', String(TOTAL)]], ['smallest', ['—', 'apple']], ['largest', ['—', 'peach']]].forEach(([name, values], j) => {
    metaV[name] = varPlate(name, values, MW, MDEP);
    put(group, noShadow(metaV[name].g), metaX(j), FT, metaZ(j));
  });
  metaV.number.show('48'); metaV.number.paint(GOLD);

  // ── 中排：TableBuilder 的账本
  const ZB0 = -2.55, ZB1 = 1.5, ZBM = (ZB0 + ZB1) / 2;
  const CD = 0.72, CH = 0.14, TRH = 0.06, CG = 0.04, HD = 0.56;
  const RZ = [-2.2, -1.3, -0.5, 0.3, 1.1];                   // 表头、三条记录、块尾
  const head = (g, t, w, x) => put(g, plate(t, w, HD, DARK, { h: 0.1, r: 0.04 }), x, TRH, RZ[0]);   // 表头：托盘后沿一条深色的
  // 左：data_block 托盘。一行一条记录，六格：相同 | 不同 | 值长 | 键（用户键 | 序号）| 值
  const dataG = put(group, new THREE.Group(), 0, FT, 0);
  const CW = [0.85, 0.85, 0.85, 1.8, 1.85, 0.75], DX0 = -9.3;
  const colX = [], colEnd = CW.reduce((x, w) => { colX.push(x + w / 2); return x + w + CG; }, DX0) - CG;
  const DTX = (DX0 + colEnd) / 2, DTW = colEnd - DX0 + 0.1;
  put(dataG, plate('data_block', 0.66, ZB1 - ZB0, NAME, { rot: true }), DX0 - 0.4, 0, ZBM);
  put(dataG, K.box(DTW, TRH, ZB1 - ZB0, TRAY, 0.06), DTX, 0, ZBM);
  [['相同', colX[0], CW[0]], ['不同', colX[1], CW[1]], ['值长', colX[2], CW[2]],
    ['键里不同的部分', (colX[3] + colX[4]) / 2, CW[3] + CW[4] + CG], ['值', colX[5], CW[5]]].forEach(([t, x, w]) => head(dataG, t, w, x));
  const entries = KEYS.map((k, e) => {
    const g = put(dataG, new THREE.Group(), 0, TRH, RZ[1 + (e % 3)]);
    g.userData.rim = put(g, rim(DTW - 0.1, CD), DTX, 0, 0);
    [['0', LIGHT], [String(k.length + 8), LIGHT], ['1', LIGHT], [k, PAPER], ['序号 ' + SEQ[e], LIGHT], ['…', VALC]].forEach(([t, c], j) =>
      put(g, plate(t, CW[j], CD, c, { h: CH, r: 0.04 }), colX[j], 0, 0));
    return noShadow(g);
  });
  const RSW = [3.7, DTW - 0.1 - 3.7 - CG], rstG = put(dataG, new THREE.Group(), 0, TRH, RZ[4]);
  rstG.userData.rim = put(rstG, rim(DTW - 0.1, CD), DTX, 0, 0);
  put(rstG, plate('重启点 [0] = 0', RSW[0], CD, GREY, { h: CH, r: 0.04 }), DX0 + RSW[0] / 2, 0, 0);
  put(rstG, plate('重启点个数 = 1', RSW[1], CD, GREY, { h: CH, r: 0.04 }), DX0 + RSW[0] + CG + RSW[1] / 2, 0, 0);
  noShadow(rstG);
  // 中：三块变量牌（Rep 的成员），下面一格留给墨色的结论牌
  const SCX = 0.4, SCW = 4.4, SD = 1.2, ZS = [-1.95, -0.68, 0.59], ZV = 1.86, VD = 1.1;
  const lastV = varPlate('last_key', ['apple', 'banana', 'cherry', 'd', 'kiwi', 'peach', 'q'], SCW, SD);
  put(group, noShadow(lastV.g), SCX, FT, ZS[0]);
  const pendV = varPlate('pending_index_entry', ['false', 'true'], SCW, SD);
  put(group, noShadow(pendV.g), SCX, FT, ZS[1]);
  const PHV = [0, 1, 2].map((b) => hText(BOFF[b], BSZ[b]));
  const phV = varPlate('pending_handle', PHV, SCW, SD);
  put(group, noShadow(phV.g), SCX, FT, ZS[2]);
  // 右：index_block 托盘。一行一条：分隔键 → 那一块的位置
  const idxG = put(group, new THREE.Group(), 0, FT, 0);
  const IX0 = 3.6, IW = [1.6, 3.6], IZ1 = 0.75, IXK = IX0 + IW[0] / 2, IXH = IX0 + IW[0] + CG + IW[1] / 2, ITW = IW[0] + CG + IW[1] + 0.1;
  put(idxG, plate('index_block', 0.66, IZ1 - ZB0, NAME, { rot: true }), IX0 - 0.4, 0, (ZB0 + IZ1) / 2);
  put(idxG, K.box(ITW, TRH, IZ1 - ZB0, TRAY, 0.06), IX0 + ITW / 2 - 0.05, 0, (ZB0 + IZ1) / 2);
  head(idxG, '分隔键', IW[0], IXK); head(idxG, '块的位置和大小', IW[1], IXH);
  const idxRows = SEP.map((k, b) => {
    const g = put(idxG, new THREE.Group(), 0, TRH, RZ[1 + b]);
    g.userData.rim = put(g, rim(ITW - 0.1, CD), IX0 + ITW / 2 - 0.05, 0, 0);
    put(g, plate(k, IW[0], CD, GOLD, { h: CH, r: 0.04, outline: true }), IXK, 0, 0);
    put(g, plate(hText(BOFF[b], BSZ[b]), IW[1], CD, LIGHT, { h: CH, r: 0.04 }), IXH, 0, 0);
    return noShadow(g);
  });

  // ── 墨色的结论牌：一次比较的结果，“A 对 B → 结论”，只在那一步出现
  const verdicts = {};
  const verdict = (name, lines, w, x, z) => { verdicts[name] = put(group, noShadow(plate(lines, w, VD, INK)), x, FT, z); };
  verdict('order', ['banana 对 apple', '→ 更大，顺序对'], SCW, SCX, ZV);
  verdict('prefix', ['apple 对 banana', '→ 第 1 个字节就不同：相同 0'], SCW, SCX, ZV);
  verdict('full', ['已有 3 条 对 约定的 3 条', '→ 够一块了，封块'], SCW, SCX, ZV);
  verdict('empty', ['data_block 对 空', '→ 是空的，直接返回'], SCW, SCX, ZV);

  // ── 重启点的小图（假设）：一块 40 条、每 16 条一个重启点。只在讲重启点那一步出现，摆在变量牌那一列的空处。
  // 一行 = 一段：左边灰格是这一段开头那条（重启点，整个键都存下），右边是后面只存不同部分的那些条。
  // 第 16 条那一格带墨边 = 二分选中的；它右边的箭头 = 从这里往后顺着解
  const RX = SCX, RZ0 = -1.3, RZ1 = 2.48, RW = SCW;
  const rsxG = put(group, new THREE.Group(), RX, FT, 0);
  put(rsxG, K.box(RW, 0.04, RZ1 - RZ0, PAPER, 0.06, { opacity: 0.5 }), 0, 0, (RZ0 + RZ1) / 2);
  rsxG.add(K.at(dashes(RW, RZ1 - RZ0, 0.05, DGREY), 0, 0, (RZ0 + RZ1) / 2));
  put(rsxG, plate(['假设：一块有 40 条', '每 16 条一个重启点'], RW - 0.3, 0.95, PAPER, { h: 0.06, dash: INK }), 0, 0.04, RZ0 + 0.55);
  const RSD = 0.56, rsz = (k) => RZ0 + 1.42 + k * (RSD + 0.07), CAPX = -1.38, CAPW = 1.3, RESTX0 = CAPX + CAPW / 2 + 0.06, RESTW = RW / 2 - 0.12 - RESTX0;
  [[0, 15], [16, 15], [32, 7]].forEach(([i, rest], k) => {
    put(rsxG, plate('第 ' + i + ' 条', CAPW, RSD, GREY, { h: 0.08, r: 0.04, outline: k === 1 }), CAPX, 0.04, rsz(k));
    const g = put(rsxG, new THREE.Group(), RESTX0 + RESTW / 2, 0.04, rsz(k));
    g.add(K.box(RESTW, 0.05, RSD, LIGHT, 0.04, { opacity: 0.7 }));
    put(g, K.silk('后面 ' + rest + ' 条', 1.55, RSD - 0.1), RESTW / 2 - 0.9, 0.062, 0);
  });
  const AX0 = RESTX0 + 0.12, AX1 = RESTX0 + RESTW - 1.85;
  put(rsxG, K.box(AX1 - AX0, 0.03, 0.08, INK, 0.01, { edges: false }), (AX0 + AX1) / 2, 0.1, rsz(1));
  const tip = put(rsxG, K.solid(new THREE.ConeGeometry(0.13, 0.28, 12), INK, { edges: false }), AX1 + 0.12, 0.12, rsz(1));
  tip.rotation.z = -Math.PI / 2;
  put(rsxG, plate('先在重启点里二分，再往后顺着解', RW - 0.3, 0.6, PAPER, { h: 0.05 }), 0, 0.04, RZ1 - 0.38);
  noShadow(rsxG);

  // ── 后排中：求分隔键的比较台。三种各摆一套，只亮一套。
  // 键按字节一格一格排开（格子等宽、等间距，读起来还是一个整词）；正在比的那个字节涂橙，算出的结果是带墨边的金格
  const BX0 = -0.45, LW = 1.5, LCW = 0.62, LG = 0.05, BCD = 0.7, BRZ = [-6.08, -5.22, -4.36], BWX = BX0 + LW + 0.1;
  const BVW = LW + 0.1 + 6 * (LCW + LG), BVX = BX0 + BVW / 2, BVZ = -3.3;
  const byteX = (j) => BWX + j * (LCW + LG) + LCW / 2;
  const benches = {};
  function bench(name, rows, lines) {
    const g = benches[name] = put(group, new THREE.Group(), 0, FT, 0);
    rows.forEach(([r, label, word, kind]) => {   // kind: 'res' = 算出的结果；否则第 0 个字节是正在比的
      put(g, plate(label, LW, BCD, kind === 'res' ? LIGHT : NAME, { r: 0.04 }), BX0 + LW / 2, 0, BRZ[r]);
      [...word].forEach((ch, j) => put(g, plate(ch, LCW, BCD, kind === 'res' ? GOLD : j === 0 ? CALL : PAPER,
        { h: CH, r: 0.04, outline: kind === 'res' }), byteX(j), 0, BRZ[r]));
    });
    put(g, plate(lines, BVW, 1.15, INK), BVX, 0, BVZ);
    noShadow(g);
  }
  bench('cf', [[0, 'start', 'cherry'], [1, 'limit', 'fig'], [2, '结果', 'd', 'res']], ['c + 1 = d 对 f', '→ 更小，可以截短：用 d']);
  bench('kl', [[0, 'start', 'kiwi'], [1, 'limit', 'lime'], [2, '结果', 'kiwi', 'res']], ['k + 1 = l 对 l', '→ 不更小，不缩短：用 kiwi']);
  bench('p', [[0, 'key', 'peach'], [2, '结果', 'q', 'res']], ['p 对 0xff', '→ 还能加一：p + 1 = q，用 q']);

  // ── 前排：文件。一截一截从左往右接
  const RAILZ = 3.75, FD = 1.8, RH = 0.08, SH = 0.3, SB = 0.056, TRW = 0.55, GAP = 0.03, FX0 = -9.9;
  const ZBAND = RAILZ - (FD + 0.3) / 2;                       // 文件后沿
  const FTX = 6.6, FTZ = ZBAND - 0.85;
  const rail = put(group, K.box(20, RH, FD + 0.3, GREY, 0.05), 0, FT, RAILZ);
  const fileTitle = put(group, plate('000048.ldb：新表文件，只能往末尾追加', 6.8, 0.66, DGREY), FTX, FT, FTZ);
  const SEGS = [];
  let sx = FX0;
  const seg = (w, p) => {
    const g = new THREE.Group();
    g.userData.rim = put(g, rim(w, FD), 0, 0, 0);
    g.add(p);
    SEGS.push({ g: put(group, noShadow(g), sx + w / 2, FT + RH, RAILZ), x0: sx, mid: sx + w / 2, w });
    sx += w + GAP;
  };
  const trailer = () => seg(TRW, plate('块尾 5 字节', TRW, FD, DARK, { h: SH, rot: true, r: 0.03 }));
  for (let b = 0; b < 3; b++) {
    seg(BSZ[b] * SB, plate(['数据块 ' + (b + 1), KEYS.slice(3 * b, 3 * b + 3).join(' '), hText(BOFF[b], BSZ[b])], BSZ[b] * SB, FD, BLOCK, { h: SH, r: 0.03 }));
    trailer();
  }
  seg(0.8, plate('元索引块', 0.8, FD, META, { h: SH, rot: true, r: 0.03 }));
  trailer();
  seg(ISZ * SB, plate(['索引块', SEP.join(' · '), hText(IOFF, ISZ)], ISZ * SB, FD, PAPER, { h: SH, r: 0.03 }));
  trailer();
  seg(FSZ * SB, plate(['文件尾', FSZ + ' 字节', '偏移 ' + FOFF], FSZ * SB, FD, FOOT, { h: SH, r: 0.03 }));
  const NSEG = SEGS.length;                                   // 11 截
  const cutX = (p) => (p < NSEG ? SEGS[p].x0 - GAP / 2 : sx - GAP / 2);   // 写了 p 截之后文件的末尾在哪
  // offset：横在那个位置上的游标 + 前面一块变量牌；平时深灰，这一步挪了就变橙
  const ZO = 5.6, OW = 1.6, clampX = (x) => Math.max(-W / 2 + OW / 2 + 0.05, Math.min(W / 2 - OW / 2 - 0.05, x));
  const offX = (k) => cutX(OFFP[k]);
  const pin = put(group, K.box(0.1, 0.45, FD + 0.5, NAME, 0.02), 0, FT, RAILZ + 0.1);
  const offV = varPlate('offset', OFFS.map(String), OW, 1.3);
  put(group, noShadow(offV.g), 0, FT, ZO);
  // 两处放大：5 字节的块尾；48 字节的文件尾
  const TZX = [-9.15, -7.5];
  const tzG = put(group, new THREE.Group(), 0, FT, ZO), fzG = put(group, new THREE.Group(), 0, FT, ZO);
  put(tzG, plate(['类型', '1 字节'], 1.6, 1.3, DARK), TZX[0], 0, 0);
  put(tzG, plate(['校验和', '4 字节'], 1.6, 1.3, DARK), TZX[1], 0, 0);
  const FZ = [[3.2, ['元索引块的位置', hText(MOFF, MSZ)]], [3.2, ['索引块的位置', hText(IOFF, ISZ)]], [1.6, ['补齐', '34 字节']], [1.5, ['魔数', '8 字节']]];
  const fzX = [];
  FZ.reduce((x, [w, lines]) => { put(fzG, plate(lines, w, 1.3, LIGHT), x + w / 2, 0, 0); fzX.push(x + w / 2); return x + w + 0.05; }, -1.2);
  noShadow(tzG); noShadow(fzG);
  const OKX = 5.4;
  verdict('ok', ['打开试读', '→ 读得出，文件留下'], SCW, OKX, ZO);

  // ── 状态 → 画面
  // 状态字段（都可省；省了的道具就不出现）：
  //   iter 0..9      迭代器站在第几条上（9 = 走完）          file 0|1    文件建出来了
  //   tb 0|1         TableBuilder 造出来了（托盘 + offset）   last        last_key 的值（省 = 这块牌子还没出现）
  //   blk, ent       data_block 里是第 blk 块的前 ent 条      rst 0|1     块尾（重启点）补上了
  //   pieces 0..11   文件里已经写了几截                       off 0..6    offset 取 OFFS 里第几个值
  //   ib 0|1         pending_index_entry 牌和 index_block 托盘出现了    pend 0|1    pending_index_entry
  //   ph 0..2        pending_handle 记的是第几块（省 = 牌子还没出现）   idx 0..3    index_block 里有几条
  //   bench          比较台摆哪一套                           verdict     亮哪块结论牌
  //   tz / fz        放大块尾 / 文件尾                        small / large / fsize  meta 里这几格填上了没有
  //   rsx 0|1        重启点的小图（假设）
  //   hot [...]      这一步刚写过的：变量名（iter / off / last / pend / ph / small / large / fsize）变橙；
  //                  'e3' / 's4' / 'i1' / 'rst' = 第 3 条记录 / 第 4 截文件 / 第 1 条索引 / 重启点那一行露出橙边
  function pose(s) {
    const n = {}, pieces = s.pieces || 0, blk = s.blk || 0, ent = s.ent || 0;
    n.is = s.iter != null ? 1 : 0; n.ix = recX(s.iter || 0);
    n.fl = s.file ? 1 : 0; n.tb = s.tb ? 1 : 0; n.lk = s.last ? 1 : 0; n.ib = s.ib ? 1 : 0; n.ph = s.ph != null ? 1 : 0;
    n.ox = offX(s.off || 0);
    for (let i = 0; i < NSEG; i++) n['s' + i] = i < pieces ? 1 : 0;
    for (let e = 0; e < 9; e++) n['e' + e] = e >= blk * 3 && e < blk * 3 + ent ? 1 : 0;
    for (let b = 0; b < 3; b++) n['i' + b] = b < (s.idx || 0) ? 1 : 0;
    n.rs = s.rst ? 1 : 0; n.tz = s.tz ? 1 : 0; n.fz = s.fz ? 1 : 0; n.rx = s.rsx ? 1 : 0;
    return { n, d: { off: OFFS[s.off || 0], last: s.last || 'apple', pend: !!s.pend, ph: s.ph || 0, bench: s.bench || null, verdict: s.verdict || null,
      small: !!s.small, large: !!s.large, fsize: !!s.fsize, hot: new Set(s.hot || []) } };
  }
  function apply({ n, d }) {
    const hot = (k) => d.hot.has(k), fixed = (k, done) => (hot(k) ? CALL : done ? GOLD : PAPER), moving = (k) => (hot(k) ? CALL : PAPER);
    iterG.position.x = n.ix; vis(iterG, n.is); K.paint(iterRing, hot('iter') ? CALL : NAME);
    metaV.smallest.show(d.small ? 'apple' : '—'); metaV.largest.show(d.large ? 'peach' : '—'); metaV.file_size.show(d.fsize ? TOTAL : 0);
    metaV.smallest.paint(fixed('small', d.small)); metaV.largest.paint(fixed('large', d.large)); metaV.file_size.paint(fixed('fsize', d.fsize));
    vis(rail, n.fl); vis(fileTitle, n.fl);
    vis(dataG, n.tb); vis(pin, n.tb); vis(offV.g, n.tb);
    offV.paint(moving('off')); K.paint(pin, hot('off') ? CALL : NAME);
    vis(lastV.g, n.lk); lastV.show(d.last); lastV.paint(moving('last'));
    vis(pendV.g, n.ib); vis(idxG, n.ib); pendV.show(d.pend); pendV.paint(moving('pend'));
    vis(phV.g, n.ph); phV.show(PHV[d.ph]); phV.paint(moving('ph'));
    entries.forEach((g, e) => { vis(g, n['e' + e]); g.userData.rim.visible = hot('e' + e); });
    vis(rstG, n.rs); rstG.userData.rim.visible = hot('rst');
    idxRows.forEach((g, b) => { vis(g, n['i' + b]); g.userData.rim.visible = hot('i' + b); });
    SEGS.forEach((s, i) => { vis(s.g, n['s' + i]); s.g.userData.rim.visible = hot('s' + i); });
    pin.position.x = n.ox; offV.g.position.x = clampX(n.ox); offV.show(d.off);
    vis(tzG, n.tz); vis(fzG, n.fz); vis(rsxG, n.rx);
    for (const k of Object.keys(benches)) benches[k].visible = d.bench === k;
    for (const k of Object.keys(verdicts)) verdicts[k].visible = d.verdict === k;
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    if (from.is < 0.02) from.ix = to.n.ix;       // 刚出现的东西直接出现在目的地
    if (from.tb < 0.02) from.ox = to.n.ox;
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤
  // 标注的锚点落在所说那件东西的中心（页面会把编号放到旁边的空地上）
  const YP = FT + 0.12, YC = FT + TRH + CH;
  const atIter = (i) => [recX(i), YP, ZI], atRec = (i) => [recX(i), YP, (ZK0 + ZK1) / 2], atMeta = (j) => [metaX(j), YP, metaZ(j) + 0.25];
  const atLast = [SCX, YP, ZS[0] + 0.25], atPend = [SCX, YP, ZS[1] + 0.25], atPh = [SCX, YP, ZS[2] + 0.25], atVerd = [SCX, YP, ZV];
  const atCell = (row, col) => [colX[col], YC, RZ[1 + row]], atTray = (row) => [DTX, FT + TRH, RZ[1 + row]];
  const atIdx = (b) => [IXK, YC, RZ[1 + b]];
  const atSeg = (i) => [SEGS[i].mid, FT + RH + SH, RAILZ], atBench = (r, j = 0) => [byteX(j), YC, BRZ[r]], atBV = [BVX, YP, BVZ];
  const atOff = (k) => [clampX(offX(k)), YP, ZO + 0.3];
  // 近景：[x0, z0, x1, z1]
  const V_BACK = [-10.2, -6.6, 10.2, -2.95];     // 后排：记录 + iter + meta
  const V_ADD = [-10.2, -6.5, 2.8, 2.5];         // 记录 + data_block + 变量牌 + 结论牌
  const V_TRAY = [-10.2, -2.75, 2.8, 2.5];       // data_block + 变量牌 + 结论牌
  const V_FLUSH = [-10.2, -2.75, 2.8, 6.5];      // data_block + 变量牌 + 文件的左半
  const V_IDX = [-2, -2.75, 9.1, 1.3];           // 变量牌 + index_block
  const V_SEP = [-2, -6.6, 9.1, 1.0];            // 比较台 + 变量牌 + index_block
  const F = { file: 1, tb: 1, small: 1 }, G = { ...F, ib: 1 }, E = { ...G, iter: END, large: 1 };
  const steps = [
    { title: '迭代器站到第一条',
      view: V_BACK,
      text: 'BuildTable 拿到两样东西。一是冻结内存表的迭代器 iter：可以把它当成一根指着“当前这一条”的手指。SeekToFirst() 让它站到键最小的那条 apple 上；表里本来就按键排好了，之后一路 Next()，记录就从小到大一条条出来。二是新文件的档案 meta：文件号 48 是调用方事先领好的，大小先记 0，最小键、最大键还空着。',
      code: ['db/builder.cc', 20, 21],
      state: { iter: 0, hot: ['iter'] },
      notes: [
        { at: atIter(0), title: 'iter：读到哪了', text: '套环套着哪一条，迭代器此刻就站在哪一条上。这一步它刚站上去，所以套环是橙色；之后不动的步骤里是深灰。' },
        { at: atRec(4), title: '冻结的内存表', text: '写满后不再改、等着被写成文件的那张内存表。九条记录已按键从小到大排好。' },
        { at: atMeta(0), title: 'meta：新文件的档案', text: '文件号、大小、最小键、最大键。写完后交给文件清单：那张表记着每一层有哪些文件、各管哪一段键。48 是定下的，所以是金色。' },
      ] },
    { title: '新建 000048.ldb',
      view: [-10.2, 1.3, 10.2, 5.0],
      text: '用文件号拼出文件名：48 补成六位，加上 .ldb。然后经 Env（LevelDB 访问文件、线程这些系统功能时经过的那层接口）新建一个文件。这个文件只能往末尾追加，此刻一个字节都没有。',
      code: ['db/builder.cc', 23, 26],
      state: { iter: 0, file: 1 },
      notes: [
        { at: [FTX, YP, FTZ], title: '文件名', text: 'TableFileName(dbname, 48) → 000048.ldb。' },
        { at: [0, FT + RH, RAILZ], title: '空文件', text: '这条灰色长条就是它。接下来从左往右一截截接长，长度按字节数的比例画。' },
      ] },
    { title: '造一个 TableBuilder',
      view: [-10.2, -2.75, -1.4, 6.45],
      text: '围着这个文件造一个 TableBuilder，往文件里写的活都归它。它带着两样东西出场：一只托盘 data_block，记录先攒在这里，攒够一块再写进文件；一个数 offset，记着文件已经写到哪了，现在是 0。',
      code: ['db/builder.cc', 31, 31],
      state: { iter: 0, file: 1, tb: 1, hot: ['off'] },
      notes: [
        { at: atTray(1), title: 'data_block：攒记录的托盘', text: '一行放一条记录，现在是空的。表头五栏的意思等第一条进来再讲。' },
        { at: atOff(0), title: 'offset = 0', text: '游标横在文件的这个位置上：下一个字节就写在这里。' },
      ] },
    { title: '记下最小键',
      view: V_BACK,
      text: '把 iter 此刻指着的键记成这个文件的最小键：smallest = apple。迭代器从小到大走，第一条就是最小的。',
      code: ['db/builder.cc', 32, 32],
      state: { iter: 0, ...F, hot: ['small'] },
      notes: [
        { at: atIter(0), title: 'iter 还在 apple', text: '读的就是它指着的这一条的键。' },
        { at: atMeta(2), title: 'smallest = apple', text: '这一步刚写上，所以是橙色；之后不会再变，就变成金色。' },
      ] },
    { title: 'Add(apple)：第一条',
      view: [-10.2, -6.5, 2.8, -0.7],
      text: '循环第一圈：把 iter 指着的键和值交给 builder->Add。它是第一条，没有上一条可比，直接做两件事：把 apple 记进 last_key（上一个加进来的键，后面要拿它比大小）；把这条记录追加进托盘。托盘里一行就是一条记录，分五段：三个数字，然后是键、值。',
      code: ['table/table_builder.cc', 115, 117],
      state: { iter: 0, ...F, ent: 1, last: 'apple', hot: ['last', 'e0'] },
      notes: [
        { at: atCell(0, 1), title: '三个数字', text: '和上一条相同的字节数 0，不同的字节数 13，值的长度 1。' },
        { at: [(colX[3] + colX[4]) / 2, YC, RZ[1]], title: '键：13 个字节', text: 'apple 这 5 个字节，加 8 个字节的序号和类型。序号是每条写入领到的先后编号，同一个键有新旧几条时靠它分新旧；apple 的是 97。' },
        { at: atCell(0, 5), title: '值', text: '示例数据没给每条记录的值，这里都印成“…”，按 1 个字节算。' },
      ] },
    { title: 'banana：先查顺序',
      view: V_ADD,
      text: 'iter 走到下一条 banana，再调 Add。这回有上一条了，先查一件事：新来的键要比 last_key 大。表文件里的记录从小到大排，读的时候才能二分查找；顺序不对，这里的断言就会报错（assert 只在调试构建里检查）。banana 比 apple 大，通过。',
      code: ['table/table_builder.cc', 98, 100],
      state: { iter: 1, ...F, ent: 1, last: 'apple', verdict: 'order', hot: ['iter'] },
      notes: [
        { at: atIter(1), title: 'iter 走了一格', text: 'BuildTable 的循环每圈 Next() 一次，再把新的一条交给 Add。' },
        { at: atVerd, title: '比的是这两个键', text: '新来的 banana 和 last_key 里的 apple。墨色牌子是一次比较的结论，下一步就收走。' },
      ] },
    { title: '只存和上一条不同的',
      view: V_TRAY,
      text: 'last_key 改记 banana，然后 banana 进托盘。进去之前，先数它和托盘里上一条的键开头有几个字节相同：相同的部分不再存，只存后面不同的那一截，键相近的记录靠这个省地方。apple 和 banana 第 1 个字节就不同，相同 0 字节，banana 整个存下：14 字节。照实说：这九个键开头两两不同，所以这个场景里每一条的“相同”都是 0，一个字节也没省。真能省字节的例子在“磁盘上的表文件”那个零件里。',
      code: ['table/block_builder.cc', 77, 89],
      state: { iter: 1, ...F, ent: 2, last: 'banana', verdict: 'prefix', hot: ['last', 'e1'] },
      notes: [
        { at: atVerd, title: '从头逐字节比', text: 'a 和 b 不同，循环一圈都没走，相同的字节数就是 0。' },
        { at: atCell(1, 1), title: '0 · 14 · 1', text: '相同 0 字节；不同 14 字节（banana 6 + 序号和类型 8）；值 1 字节。' },
        { at: atLast, title: 'last_key = banana', text: '每加一条就改记一次。' },
      ] },
    { title: 'cherry 进来：够一块了',
      view: V_ADD,
      text: 'cherry 照样：比 banana 大；last_key 改记 cherry；进托盘（相同还是 0）。每加完一条，都估一下托盘里这一块现在多大，到了 block_size 就封块。block_size 默认是 4096 字节，这三条才 61 字节，远远不到；演示里约定满 3 条就算够（后面两块也照这个约定），于是调 Flush()。',
      code: ['table/table_builder.cc', 115, 122],
      state: { iter: 2, ...F, ent: 3, last: 'cherry', verdict: 'full', hot: ['iter', 'last', 'e2'] },
      notes: [
        { at: atVerd, title: '演示的约定', text: '真实是估计大小到 block_size（默认 4096 字节）才封块；像这样十几字节一条的记录，一块能装两百多条。' },
        { at: atTray(2), title: '估计大小 61', text: '三条记录 17 + 18 + 18 = 53 字节，加上封块时要补的 8 字节。' },
      ] },
    { title: '封块：补上重启点',
      view: V_TRAY,
      text: 'Flush 调 WriteBlock，头一件事是让这一块收尾：在三条记录后面补上“重启点”数组，再补重启点的个数，各占 4 字节。重启点是块里那些整个键都存下、没省开头的记录的位置，默认每 16 条设一个；这一块才 3 条，只有块首 apple 那一个。它帮的是读：右边小图假设一块有 40 条、3 个重启点。查一个键时，先在这几个重启点的整键之间二分，选出最后一个比要找的键小的，再从它往后一条条解，最多解十几条；要是只有块首一个重启点，就得从头解过去。完整的查找在“磁盘上的表文件”那个零件里演。',
      code: ['table/block_builder.cc', 62, 66],
      state: { iter: 2, ...F, ent: 3, rst: 1, last: 'cherry', rsx: 1, hot: ['rst'] },
      notes: [
        { at: [DX0 + RSW[0] / 2, YC, RZ[4]], title: '重启点数组', text: '只有一项：0，指向块里第 0 个字节，也就是 apple 那条的开头。4 字节；后面的个数 1 也占 4 字节。整块 53 + 8 = 61 字节。' },
        { at: [RX + CAPX, FT + 0.15, rsz(1)], title: '假设：一块 40 条', text: '第 0、16、32 条是重启点，存的是整个键，可以直接拿来比。读的时候先在这三个之间二分，选出最后一个比要找的键小的（比如带墨边的第 16 条；table/block.cc 165–209 行），再从它往后一条条解（219–227 行）。' },
      ] },
    { title: '这一块追加进文件',
      view: V_FLUSH,
      text: 'WriteBlock 接着调 WriteRawBlock。先把这一块的位置记进变量 pending_handle：从文件的 offset = 0 处开始、长 61 字节；再把这 61 字节追加到文件末尾。写完，托盘清空，准备攒下一块。写之前本来还有一步压缩，演示按“原样存”来算，下一步的块尾里会讲。',
      code: ['table/table_builder.cc', 195, 197],
      state: { iter: 2, ...F, pieces: 1, ph: 0, last: 'cherry', hot: ['ph', 's0'] },
      notes: [
        { at: atSeg(0), title: '第 1 块进了文件', text: '61 字节：三条记录 53 + 重启点 8。底下的橙边表示它是这一步写进去的。' },
        { at: atPh, title: 'pending_handle', text: '记的就是这一块：偏移 0、大小 61，和文件里那一块上印的一样。读的时候凭这两个数就能把这一块从文件里取出来。' },
        { at: atTray(1), title: '托盘空了', text: '三条记录和重启点都搬进了文件。' },
      ] },
    { title: '后跟 5 字节块尾',
      view: [-10.2, 1.2, -2.2, 6.5],
      text: '每个块后面都跟一个 5 字节的块尾：1 字节记这一块用了哪种压缩，4 字节是内容连同类型的校验和，读的时候拿来核对。两段都追加完，offset 才前进：61 + 5 = 66，下一块从这里开始写。',
      code: ['table/table_builder.cc', 199, 206],
      state: { iter: 2, ...F, pieces: 2, off: 1, ph: 0, last: 'cherry', tz: 1, hot: ['off', 's1'] },
      notes: [
        { at: [TZX[0], YP, ZO], title: '类型：怎么压的', text: '默认先用 Snappy 试着压，压完省不到八分之一就原样存。演示按原样存算，所以这一块还是 61 字节。' },
        { at: atSeg(1), title: '块尾在这', text: '深色窄条。pending_handle 记的大小 61 不含它。' },
        { at: atOff(1), title: 'offset = 66', text: '游标从 0 挪到了块尾后面。' },
      ] },
    { title: '欠着一条索引',
      view: V_IDX,
      text: '回到 Flush：把 pending_index_entry 设成 true。光有数据块还不够，读的人得知道哪个键在哪一块，所以 TableBuilder 另有一只托盘 index_block，相当于块的目录：每个数据块一条，记“分隔键 → 这一块的位置”。第 1 块已经在文件里，它的那条目录却故意先不记，欠着，等下一个键来了再记。',
      code: ['table/table_builder.cc', 131, 134],
      state: { iter: 2, ...G, pieces: 2, off: 1, ph: 0, pend: 1, last: 'cherry', hot: ['pend'] },
      notes: [
        { at: atPend, title: '欠账的标记', text: 'true = 上一块的索引还没记。' },
        { at: [IXH, FT + TRH, RZ[2]], title: '索引块：块的目录', text: '现在还是空的。为什么要等下一个键，下一步就知道。' },
      ] },
    { title: 'fig 来了：求分隔键',
      view: [-7.5, -6.6, 5.3, 0.2],
      text: 'iter 走到 fig，Add 发现还欠着一条索引，先还账。分隔键是索引里用来代表一个数据块的键：不小于这一块里所有的键，又小于下一块的第一个键。上一块最后的键 cherry 本身就够格，但可以更短：从头逐字节比 cherry 和 fig，第一个不同的字节是 c 和 f（橙格），把 c 加一变成 d，后面全截掉。d 比 cherry 大、比 fig 小，只有 1 个字节。等下一个键来了才记索引，为的就是这个：分隔键越短，索引块越小，而索引块在文件打开期间一直放在内存里。',
      code: ['util/comparator.cc', 36, 48],
      state: { iter: 3, ...G, pieces: 2, off: 1, ph: 0, pend: 1, last: 'd', bench: 'cf', hot: ['iter', 'last'] },
      notes: [
        { at: atBench(0), title: '第一个不同的字节', text: 'start 是上一块最后的键 cherry（就是 last_key），limit 是新来的 fig。一个字节一格，橙格是第一个不同的字节：c 和 f。' },
        { at: atBench(2), title: '结果：d', text: 'c 加一是 d，而且 d 仍然小于 f，才允许截短；否则原样不动。' },
        { at: atLast, title: 'last_key 被改成 d', text: '算法直接改在 last_key 上。真正记下的是 d 再接 8 个字节（序号取最大值），因为表里的键都带这 8 个字节。' },
      ] },
    { title: '索引记下 d → 第 1 块',
      view: V_IDX,
      text: '把 pending_handle 记的位置（偏移 0、大小 61）和分隔键 d 配成一条，加进 index_block；账还清了，pending_index_entry 改回 false。以后要找一个不大于 d 的键，查到这一条就知道去读第 1 块。这之后 fig 才进托盘，成为第二块的第一条。',
      code: ['table/table_builder.cc', 105, 108],
      state: { iter: 3, ...G, pieces: 2, off: 1, ph: 0, idx: 1, last: 'd', hot: ['pend', 'i0'] },
      notes: [
        { at: atIdx(0), title: '第一条索引', text: '金色的 d 是算好的分隔键；右边是从 pending_handle 抄来的第 1 块的位置，偏移和大小各用变长数字存，这里各占 1 字节。' },
        { at: atPend, title: '账还清了', text: '改回 false。' },
      ] },
    { title: '第二块：又攒满三条',
      view: V_ADD,
      text: 'fig 进托盘，接着 grape、kiwi 照前面的样子一条条加进来：先查顺序，再数相同的开头（都是 0），存下，last_key 跟着改记。到 kiwi 满三条，按约定又够一块了。三条分别是 15、17、16 字节。',
      code: ['table/table_builder.cc', 115, 122],
      state: { iter: 5, ...G, pieces: 2, off: 1, ph: 0, idx: 1, blk: 1, ent: 3, last: 'kiwi', verdict: 'full', hot: ['iter', 'last', 'e3', 'e4', 'e5'] },
      notes: [
        { at: atCell(1, 3), title: '三条都在托盘里', text: 'fig、grape、kiwi。“不同”那一栏 11、13、12 就是键长加 8。' },
        { at: atVerd, title: '又满了', text: '和第一块同一个约定。' },
      ] },
    { title: '第二块进文件',
      view: V_FLUSH,
      text: '和第一块一样的几步：补上重启点（8 字节），把位置记进 pending_handle，内容追加进文件，再跟 5 字节块尾。第二块从 offset = 66 开始，长 15 + 17 + 16 + 8 = 56 字节；offset 前进到 66 + 56 + 5 = 127。回到 Flush，pending_index_entry 又设成 true：第 2 块的索引也先欠着。',
      code: ['table/table_builder.cc', 129, 134],
      state: { iter: 5, ...G, pieces: 4, off: 2, ph: 1, pend: 1, idx: 1, last: 'kiwi', hot: ['ph', 'pend', 'off', 's2', 's3'] },
      notes: [
        { at: atSeg(2), title: '第 2 块', text: '偏移 66、大小 56。' },
        { at: atPh, title: 'pending_handle 换了', text: '现在记的是第 2 块的位置。' },
        { at: atOff(2), title: 'offset = 127', text: '66 + 56 + 5。' },
      ] },
    { title: 'kiwi、lime：缩不了',
      view: [-4.7, -6.6, 9.1, 1.0],
      text: 'iter 走到 lime，又该还账：求 kiwi 和 lime 之间的分隔键。第一个不同的字节是 k 和 l。k 加一就是 l，和 lime 的开头一样大——规则要求加一之后仍然严格小于对方那个字节，不满足。算法只看这一个字节，不再往后试，于是不缩短，原样用 kiwi。索引块照样记下第二条：kiwi →（偏移 66，大小 56），pending_index_entry 改回 false。',
      code: ['util/comparator.cc', 44, 48],
      state: { iter: 6, ...G, pieces: 4, off: 2, ph: 1, idx: 2, last: 'kiwi', bench: 'kl', hot: ['iter', 'pend', 'i1'] },
      notes: [
        { at: atBench(1), title: 'k 和 l 挨着', text: 'k + 1 = l，不小于 limit 的 l，条件不成立，start 原样不动。' },
        { at: atBV, title: '缩不了', text: '所以 last_key 还是 kiwi，没有变。' },
        { at: atIdx(1), title: '第二条索引', text: '分隔键就是 kiwi 自己（连它那 8 个字节一起），指向第 2 块。' },
      ] },
    { title: '第三块：攒满三条',
      view: V_ADD,
      text: '还完账，lime 进托盘，成为第三块的第一条；接着 mango、peach 照样一条条加进来（16、17、17 字节），last_key 跟着改记到 peach。peach 是第三条，按约定托盘又满了。',
      code: ['table/table_builder.cc', 115, 122],
      state: { iter: 8, ...G, pieces: 4, off: 2, ph: 1, idx: 2, blk: 2, ent: 3, last: 'peach', verdict: 'full', hot: ['iter', 'last', 'e6', 'e7', 'e8'] },
      notes: [
        { at: atCell(2, 3), title: '三条都在托盘里', text: 'lime、mango、peach。“不同”那一栏 12、13、13 还是键长加 8。' },
        { at: atIter(8), title: 'iter 在最后一条上', text: '九条都交给过 Add 了。' },
        { at: atVerd, title: '第三次满', text: '还是同一个约定。' },
      ] },
    { title: '第三块进文件',
      view: V_FLUSH,
      text: '和前两块一样：补重启点，位置记进 pending_handle，内容追加进文件，后跟块尾。第三块从 127 开始，长 58 字节；offset 前进到 127 + 58 + 5 = 190。三个数据块都写完了。pending_index_entry 第三次设成 true。',
      code: ['table/table_builder.cc', 125, 134],
      state: { iter: 8, ...G, pieces: 6, off: 3, ph: 2, pend: 1, idx: 2, last: 'peach', hot: ['ph', 'pend', 'off', 's4', 's5'] },
      notes: [
        { at: atSeg(4), title: '第 3 块', text: '58 字节：lime 16 + mango 17 + peach 17，加重启点 8。' },
        { at: atPh, title: 'pending_handle', text: '偏移 127、大小 58。' },
        { at: atPend, title: '第三次欠账', text: '这回后面不会再有键来了，要等 Finish 自己还。' },
      ] },
    { title: '迭代器走完：记最大键',
      view: V_BACK,
      text: '再 Next()，后面没有了，iter 失效，循环结束。变量 key 里还留着最后一条的键，于是 meta 的最大键记成 peach：这个文件管的键范围就是 apple … peach。以后查一个键，先看它落不落在这个范围里，不在就不用读这个文件。',
      code: ['db/builder.cc', 34, 40],
      state: { ...E, pieces: 6, off: 3, ph: 2, pend: 1, idx: 2, last: 'peach', hot: ['iter', 'large'] },
      notes: [
        { at: atIter(END), title: 'iter 走到头', text: 'Valid() 为假，循环退出。' },
        { at: atMeta(3), title: '最大键', text: '最后一条就是最大的。' },
      ] },
    { title: 'Finish：没有东西可刷',
      view: V_FLUSH,
      text: 'BuildTable 调 builder->Finish() 收尾。它第一句就是 Flush()：万一托盘里还剩着没凑满一块的记录，要先封块写出去。这回托盘是空的——最后一块在 peach 进来时已经写掉了——Flush 看了一眼就直接返回。按默认的 4KB 封块时，最后剩下的记录通常凑不满一块，就是靠这一句写出去的。',
      code: ['table/table_builder.cc', 125, 129],
      state: { ...E, pieces: 6, off: 3, ph: 2, pend: 1, idx: 2, last: 'peach', verdict: 'empty' },
      notes: [
        { at: atTray(1), title: '托盘是空的', text: '没有记录可写。' },
        { at: atVerd, title: '直接返回', text: '文件没有变，offset 还停在 190。' },
      ] },
    { title: '先写一个空的元索引块',
      view: [-2.6, 1.2, 7.6, 6.5],
      text: '文件格式规定的顺序是：数据块、附加块、元索引块、索引块、文件尾，代码就按这个顺序写，所以索引块还要等一等。附加块眼下会写的是“过滤块”（帮读的人不读数据块就排除掉不存在的键），打开数据库时配了才有；这里没配，跳过。元索引块是附加块的目录，现在没有东西可记，是个 8 字节的空块。它照样后跟 5 字节块尾，offset 从 190 前进到 203。',
      code: ['table/table_builder.cc', 228, 241],
      state: { ...E, pieces: 8, off: 4, ph: 2, pend: 1, idx: 2, last: 'peach', hot: ['off', 's6', 's7'] },
      notes: [
        { at: atSeg(6), title: '元索引块', text: '偏移 190、大小 8：只有一个重启点和个数，没有条目。写文件尾时要用到这个位置。' },
        { at: atOff(4), title: 'offset = 203', text: '190 + 8 + 5。' },
      ] },
    { title: '最后一条索引：q',
      view: V_SEP,
      text: '第三块的索引还欠着，可后面没有键了，没法卡上限。这时只要一个不小于 peach 的短键：FindShortSuccessor 从头找第一个还能加一的字节（不是 0xff 的那个，这里就是第一个字节 p），加一变成 q，后面截掉。索引块记下第三条：q →（偏移 127，大小 58），pending_index_entry 改回 false。三块各有一条了。',
      code: ['table/table_builder.cc', 245, 251],
      state: { ...E, pieces: 8, off: 4, ph: 2, idx: 3, last: 'q', bench: 'p', hot: ['last', 'pend', 'i2'] },
      notes: [
        { at: atBench(0), title: '第一个能加一的字节', text: 'p 不是 0xff，能加一。' },
        { at: atBench(2), title: '结果：q', text: '只要比 peach 大就行，所以取最短的 q。和前两次一样，改在 last_key 上。' },
        { at: atIdx(2), title: '第三条索引', text: '三个分隔键：d、kiwi、q。' },
      ] },
    { title: '写出索引块',
      view: [1.4, -2.75, 9.6, 6.5],
      text: '三条索引齐了，index_block 也当成一个块写进文件：61 字节，从 203 开始，后面跟块尾，offset 到 269；写完托盘清空。读的时候在这三个分隔键里二分：比如找 kiwi，第一个不小于它的分隔键是 kiwi，于是去读第 2 块。',
      code: ['table/table_builder.cc', 252, 252],
      state: { ...E, pieces: 10, off: 5, last: 'q', hot: ['off', 's8', 's9'] },
      notes: [
        { at: atSeg(8), title: '索引块', text: '偏移 203、大小 61：三条共 45 字节，加 3 个重启点和个数 16 字节。索引块的重启点间隔设成了 1，每一条都能参加二分。' },
        { at: atOff(5), title: 'offset = 269', text: '203 + 61 + 5。' },
      ] },
    { title: '48 字节的文件尾',
      view: [-1.6, 1.2, 10.2, 6.5],
      text: '最后是定长 48 字节的文件尾：先写元索引块的位置（190, 8），再写索引块的位置（203, 61），补 0 凑满 40 字节，最后是 8 字节的魔数，用来认出“这是一个表文件”。长度固定，读的人才能从文件末尾往回数 48 字节找到它。文件尾后面没有块尾，offset 到 317：文件写完了。',
      code: ['table/format.cc', 32, 39],
      state: { ...E, pieces: 11, off: 6, last: 'q', fz: 1, hot: ['off', 's10'] },
      notes: [
        { at: [fzX[1], YP, ZO], title: '两个位置', text: '各用变长数字存，这里各占 3 字节。' },
        { at: [fzX[3], YP, ZO], title: '补齐和魔数', text: '两个位置最多占 40 字节，不足的补 0（这里补 34）。魔数是固定的 8 字节。' },
        { at: atSeg(10), title: '文件尾', text: '从偏移 269 起的 48 字节。' },
      ] },
    { title: 'Sync、Close、试读',
      view: [1.4, -6.6, 10.2, 6.5],
      text: '回到 BuildTable：Finish 一返回，文件大小 317（就是 offset 停下的地方）先记进 meta（第 45 行）。Sync() 让操作系统把数据真正落到盘上，然后 Close()。紧接着经表缓存（TableCache，缓存打开的表文件）把它打开试读一次，读得出来才留下，否则删掉。以后读它的顺序：先读末尾的文件尾，拿到索引块的位置；在索引块的分隔键里找出键可能在的那一块；再去读那一个数据块。这条读路径在“磁盘上的表文件”那个零件里一步步演。',
      code: ['db/builder.cc', 51, 63],
      state: { ...E, pieces: 11, off: 6, last: 'q', fsize: 1, verdict: 'ok', hot: ['fsize'] },
      notes: [
        { at: atMeta(1), title: 'file_size = 317', text: '档案四格都填好了，交给后面的文件清单记账。' },
        { at: atSeg(10), title: '读：先到文件尾', text: '位置固定在文件末尾，里面记着索引块在哪（偏移 203，大小 61）。' },
        { at: atSeg(8), title: '再查索引块', text: '在 d、kiwi、q 里找第一个不小于要找的键的分隔键，它指着一个数据块。比如找 grape：d 小于 grape，kiwi 不小于，于是读第 2 块。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '九条记录怎么压成一个表文件',
    intro: '这是“内存表写满之后刷盘”里的一段。前面：内存表写满后被冻结（不再改，等着写成文件），后台线程接手。这里：BuildTable 把它写成磁盘上的一个表文件，也就是一个不再修改的有序文件；BuildTable 是放开大锁跑的（db/db_impl.cc 518–520），写文件期间别的线程照常读写。后面：把新文件的档案交给文件清单记账。冻结的表里有九条记录，apple … peach，新文件是 000048.ldb。演示约定满 3 条就封一块（默认是攒够约 4KB），字节数按“每个值 1 字节、不压缩”算。本场景另有一个约定：一行记录或文件里的一截底下露出橙边，表示它是这一步刚写进去的。',
    steps, set,
  };
}
