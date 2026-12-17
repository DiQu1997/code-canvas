// models/sstfile.js —— 磁盘上的一个表文件（.ldb），写完就不再改
//
// 比喻：一条切好片的面包躺在托板上。从左（-x）到右（+x）就是文件从头到尾的字节顺序：
// 一排数据块，隔一道缝，末尾一小截是元索引块、索引块（一张划了线的白卡片）、文件尾（黑色封口）。
//
// 部件 → 源码
//   5 片黄色厚片   数据块，键有序，约 4KB 一块：doc/table_format.md:5-8、26-30；include/leveldb/options.h:101
//                  （真实文件 2MB 上下、约 500 块，这里只画 5 块示意）
//   浅色薄片       元索引块：doc/table_format.md:12、37-39
//                  （过滤块是可选的，默认 filter_policy = nullptr 时没有，不画：include/leveldb/options.h:147）
//   白卡片 + 5 道线 索引块，每个数据块一条（它的最大键 → 它的位置 BlockHandle）：doc/table_format.md:13、41-44；
//                  table/table_builder.cc:107；table/format.h:23-26
//   黑色封口       文件尾 Footer，固定 48 字节，记着索引块在哪，以魔数结尾：doc/table_format.md:14、46-53；table/format.h:48-53
//   前沿小标签     文件名后缀 .ldb：db/filename.cc:33-36
//
// 状态 { reading, fresh }，默认都为 false
//   reading  调用方线程在读：索引块和其中一个数据块变成调用方的橙色，那一块还被抽高一截 ——
//            先查索引、再只读一块：table/table.cc:214-240
//   fresh    后台线程刚写出来的新文件：托板变成后台线程的蓝色：db/db_impl.cc:505-519
export const demo = [
  { reading: false, fresh: false },
  { reading: true, fresh: false },
  { reading: false, fresh: true },
  { reading: true, fresh: true },
];

const PAPER = '#fffaf0', N = 5, PICK = 3; // 画 5 个数据块；被读的是第 4 块

export default function sstfile(K, { w, d, color, label, threads }) {
  const T = K.THREE, group = new T.Group(), col = (c) => new T.Color(c);
  const add = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, baseH = 0.08, blkH = 0.34, top = baseH + blkH;
  const baseCol = K.shade(color, 0.72);

  // 托板：整个文件的底；前沿留一条放标签
  const base = add(K.box(w, baseH, d, baseCol, 0.07), 0, 0, 0);
  const z0 = -hd + 0.03, z1 = hd - 0.38, ld = z1 - z0, zc = (z0 + z1) / 2; // 这排块占的 z 范围
  if (label) {
    const tw = w * 0.6, td = 0.3, tx = -hw + 0.05 + tw / 2, tz = hd - 0.03 - td / 2;
    add(K.box(tw, 0.02, td, PAPER, 0.04), tx, baseH, tz);
    add(K.silk(label, tw, td, { ink: K.INK }), tx, baseH + 0.026, tz);
  }

  // 沿 x 排开：数据块 ×N | 元索引 | 索引 | 文件尾
  const gap = 0.025, metaW = 0.07, idxW = 0.22, footW = 0.1, split = 0.11;
  const xa = -hw + 0.04, xb = hw - 0.04, tailW = metaW + idxW + footW + 2 * gap;
  const bw = (xb - xa - tailW - split - (N - 1) * gap) / N;
  const blocks = [];
  for (let i = 0; i < N; i++) blocks.push(add(K.box(bw, blkH, ld, color, 0.03), xa + bw / 2 + i * (bw + gap), baseH, zc));
  let x = xb - tailW;
  add(K.box(metaW, blkH * 0.8, ld, K.shade(color, 1.55), 0.02), x + metaW / 2, baseH, zc);
  x += metaW + gap;
  const idxX = x + idxW / 2, index = add(K.box(idxW, blkH, ld, PAPER, 0.03), idxX, baseH, zc);
  const rows = [];
  for (let i = 0; i < N; i++) {
    rows.push(add(K.box(idxW * 0.66, 0.012, 0.035, K.INK, 0.01, { edges: false }), idxX, top, zc + (i - (N - 1) / 2) * (ld / (N + 0.6))));
  }
  x += idxW + gap;
  const footH = blkH * 0.72;
  add(K.box(footW, footH, ld, K.INK, 0.02), x + footW / 2, baseH, zc);

  // 状态：lit / fresh 各是 0..1 的量，可以从任意中间值直接走到任意目标
  const cData = col(color), cIdx = col(PAPER), cBase = col(baseCol), cCaller = col(threads.caller), cBg = col(threads.bg);
  const cInk = col(K.INK), cWhite = col('#ffffff'), tmp = new T.Color();
  const mix = (a, b, k) => tmp.copy(a).lerp(b, k);
  const cur = { lit: 0, fresh: 0 };
  let gen = 0;
  function draw() {
    K.paint(blocks[PICK], mix(cData, cCaller, cur.lit));
    blocks[PICK].position.y = baseH + 0.2 * cur.lit;
    K.paint(index, mix(cIdx, cCaller, cur.lit));
    rows.forEach((r, i) => K.paint(r, mix(cInk, i === PICK ? cWhite : cCaller, cur.lit)));
    K.paint(base, mix(cBase, cBg, cur.fresh));
  }
  function set(state, animate) {
    const to = { lit: state.reading ? 1 : 0, fresh: state.fresh ? 1 : 0 }, from = { ...cur }, g = ++gen;
    const step = (k) => {
      if (g !== gen) return;
      cur.lit = from.lit + (to.lit - from.lit) * k;
      cur.fresh = from.fresh + (to.fresh - from.fresh) * k;
      draw();
    };
    if (animate) K.tween(450, step); else step(1);
  }
  draw();

  // 小人站在前两片数据块上，把被读的第 4 块和末尾的索引让出来
  const legend = [
    { at: [xa + bw / 2 + bw + gap, baseH + blkH / 2, z1], // 第 2 个数据块朝前的那一面：小人站在顶上也挡不住
      title: '数据块约4KB',
      text: '键值按键排好序，攒够约 4KB（默认值） 就封成一块，一块接一块往后写。',
      ref: ['include/leveldb/options.h', 97, 101] },
    { at: [idxX, top, zc - ld * 0.3],
      title: '索引块',
      text: '每个数据块在这里有一条。读的时候先查它，再只去读那一块。',
      ref: ['table/table.cc', 218, 228] },
    { at: [xb, baseH + footH / 2, zc + ld * 0.3], // 文件尾朝 +x 的那一面
      title: '文件尾48字节',
      text: '长度固定，在文件最末尾，记着索引块的位置；打开文件先读它。',
      ref: ['table/format.h', 46, 63] },
  ];
  return { group, top, stand: [xa + bw + gap / 2, zc + 0.04], set, legend };
}

// ── 进入内部：在 000036.ldb 里找 lemon —— 先查索引定位到一块，再在那一块里找
//
// 场景分两半。后面一条灰托盘是磁盘，上面躺着整个文件（从左到右 = 字节顺序）；前面两张纸垫是内存：
// 右边是打开文件时就读进来的索引块，左边是块缓存（起初空着，读出来的数据块 2 落在这里）。
//
// 部件 → 源码
//   托盘上的一排       文件布局：数据块 ×4、（过滤块的空位）、元索引块、索引块、48 字节文件尾      doc/table_format.md:4-15
//   每块后面的深色薄片  块的尾巴 5 字节：1 字节压缩类型 + 4 字节校验和                          table/format.h:78-79
//   橙色底座（磁盘上）  这一块在内存里有一份：索引块打开时就读了                                table/table.cc:61-71
//   索引表的一列        一条索引：分隔键 → BlockHandle（偏移、大小）                           doc/table_format.md:41-44
//                     分隔键是写文件时挑的最短的：cherry / h / lj / n                       table/table_builder.cc:102-108
//   “重启点 N” 格子     重启点数组的一项（实际存在块尾，这里摆在它指向的那一条后面）             table/block_builder.cc:24-27
//                     索引块每条都是重启点；数据块每 16 条一个                               table/table_builder.cc:35；include/leveldb/options.h:106
//   left / mid / right 舌片   Seek 里二分用的三个局部变量                                    table/block.cc:168-169, 189
//   橙色围边 + 舌片     迭代器此刻指着的那一条：iiter、block_iter                             table/table.cc:218, 228
//   橙框卡片 target     要找的键                                                           table/block.cc:165
//   金边 + 结果牌       正在比较的键、比较结果                                               table/block.cc:200, 224
//   handle 两格         BlockHandle 的 offset / size，各一个变长整数                         table/format.cc:24-30
//   数据表的一列        一条记录：shared | non_shared | value_length | 键里新增的部分 | 值     table/block_builder.cc:16-22
//   key_ 牌子           迭代器拼出来的当前键：先截到 shared 个字节，再接上 non_shared 个字节    table/block.cc:269-270
//   最后三块牌子        SaveValue 拆出来的用户键 / 序号 / 类型                                db/version_set.cc:262-275
//
// 数据：规程里的全局示例数据（000036.ldb · apple … melon · lemon = "4" · 序号 60）；其余的键、序号、值是这里定的。
// 偏移和大小是照 BlockBuilder 的格式算出来的（不压缩）。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', LGREY = '#e9ecef', DGREY = '#868e96';
  const CALL2 = K.shade(CALL, 1.6), cellC = K.shade(color, 1.45), matC = K.shade(color, 1.62);

  const BLK = [   // 4 个数据块：里面的键、在文件里的偏移和大小、索引里的分隔键
    { keys: ['apple', 'banana', 'cherry'], off: 0, size: 61, sep: 'cherry' },
    { keys: ['date', 'fig', 'grape'], off: 66, size: 56, sep: 'h' },
    { keys: ['kiwi', 'leek', 'lemon', 'lime'], off: 127, size: 70, sep: 'lj' },
    { keys: ['lychee', 'mango', 'melon'], off: 202, size: 59, sep: 'n' },
  ];
  const ENT = [   // 数据块 2 的 4 条：序号、值、shared、non_shared、存下来的那部分键
    { seq: 52, val: '2', sh: 0, ns: 12, delta: 'kiwi' },
    { seq: 47, val: '8', sh: 0, ns: 12, delta: 'leek' },
    { seq: 60, val: '4', sh: 2, ns: 11, delta: 'mon' },
    { seq: 55, val: '5', sh: 1, ns: 11, delta: 'ime' },
  ];

  // 尺寸
  const W = 20, D = 10.7, FT = 0.12;
  const TH = 0.18, TY = FT + TH, BH = 0.55, BD = 1.3, ZK = -4.4, LD = 1.1, ZLB = -3.13;   // 托盘、磁盘上的块、块前面的标签
  const DX0 = -8.45, DP = 3.1, DW = 2.9, bx = (i) => DX0 + i * DP + DW / 2;               // 数据块在托盘上的位置
  const XF = 4.47, XM = 5.7, XI = 7.3, XFT = 9.02;                                        // 过滤块空位、元索引块、索引块、文件尾
  const MT = FT + 0.06, CH = 0.14, PL = 0.14, IK = 0.1;                                   // 纸垫的顶面、格子的厚度、橙色底座的高、分隔键那一行
  const ZT = -1.3, TL = 1.1, ZR = -0.95;                                                  // 舌片的根、长度；重启点那一行
  const XLi = 0.85, CWi = 1.9, iX = (c) => 2.65 + c * 2.05;                               // 索引表：表头列、列宽、各列
  const XLd = -9.0, CWd = 1.8, dX = (c) => -7.2 + c * 1.95;                               // 数据表
  const IZ1 = 2.45, DZ1 = 2.6;                                                            // 两张表各自的前沿
  const XdC = -5.125, ZdC = 0.125;                                                        // 数据表（块缓存）的中心
  const ZI1 = 3.3, ZI2 = 4.6, ZD1 = 3.4, ZD2 = 4.65;                                      // 表前面的两排牌子
  const XKEY = -7.775, XVERD = -4.15, XCARD = -1.55;                                      // 数据表前面：key_ | 结果 | target

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份。
  // K.silk 的字高是那块字的 0.56；这里把每块字放大到 BIG 倍（透明的边互相叠一点），字才够大
  const BIG = 1.3;
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opt));
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(K.silk(t, (w - 0.06) / n * BIG, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(K.silk(t, w - 0.1, (d - 0.06) / n * BIG, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return g;
  }
  // 舌片：印着变量名，原点 = 舌根（贴着重启点格子的后沿），往后伸
  function tongue(text, col) {
    const g = new THREE.Group();
    g.add(K.at(K.box(0.56, 0.1, TL, col, 0.05), 0, 0, -TL / 2));
    g.add(K.at(K.silk(text, 0.52 * BIG, TL - 0.06, { rot: true, ink: K.inkOn(col) }), 0, 0.112, -TL / 2));
    return noShadow(g);
  }
  // 迭代器：套住一整列的围边 + 往后伸的一片舌头，印着迭代器的名字
  function ring(text, cw, z1, tw) {   // tw 舌头的宽：名字长的要宽一些，多出来的往右伸，不压左边的表头
    const g = new THREE.Group(), tx = (tw - cw) / 2 + 0.1;
    g.add(K.at(K.box(cw + 0.22, 0.1, z1 - ZT + 0.22, CALL, 0.08), 0, 0, (ZT + z1) / 2));
    g.add(K.at(K.box(tw, 0.1, 0.95, CALL, 0.05), tx, 0, ZT - 0.5));
    g.add(K.at(K.silk(text, tw - 0.1, 0.85 * BIG, { ink: '#ffffff' }), tx, 0.112, ZT - 0.5));
    return noShadow(g);
  }
  // 箭头：沿自己的 +x 方向，aim 时摆到 a → b
  const VX = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  function arrow(col, a, b, k = 1) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.075 * k, 0.075 * k), hg = new THREE.ConeGeometry(0.15 * k, 0.3 * k, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false }), head = K.solid(hg, col, { edges: false });
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.add(shaft, head);
    g.position.set(a[0], a[1], a[2]);
    g.quaternion.setFromUnitVectors(VX, dir.multiplyScalar(1 / len));
    shaft.scale.x = len - 0.28 * k;
    head.position.x = len - 0.15 * k;
    return g;
  }

  // ── 地板
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));

  // ── 磁盘：一条托盘，文件躺在上面。每个块前面一块标签，写着它在文件里的偏移和大小。
  // 内存里有一份的块，垫在一块橙色的底座上（索引块一直有；数据块 2 读出来以后才有）
  put(group, K.box(19.7, TH, 2.72, GREY, 0.12), 0, FT, -3.85);
  put(group, plate(['000036.ldb', '磁盘 · 415 字节'], 1.2, 2.44, PAPER, { rot: true, h: BH }), -9.15, TY, -3.81);   // 和块一样高，不然被数据块 0 挡住
  const label = (lines, w, x, col = PAPER) => put(group, noShadow(plate(lines, w, LD, col, { h: 0.06 })), x, TY, ZLB);
  const trailer = (g, x, y) => put(g, K.box(0.1, BH * 0.8, BD, K.shade(color, 0.6), 0.02), x + 0.05, y, ZK);
  const topText = (t, w, x, y, ink) => put(group, K.silk(t, (w - 0.1) * BIG, BD - 0.1, { rot: true, ink }), x, y + BH + 0.012, ZK);
  const b2G = put(group, new THREE.Group(), 0, 0, 0);
  BLK.forEach((b, i) => {
    const x = bx(i), n = b.keys.length, g = i === 2 ? b2G : group;
    put(g, K.box(DW, BH, BD, color, 0.05), x, TY, ZK);
    trailer(g, x + DW / 2, TY);
    b.keys.forEach((k, j) => put(g, K.silk(k, 0.6, BD - 0.06, { rot: true }), x + (j - (n - 1) / 2) * 0.72, TY + BH + 0.012, ZK));   // 字块收窄到最长的键也不用缩，各个键才一样大
    label(['数据块 ' + i, '偏移 ' + b.off + ' · 大小 ' + b.size], DW + 0.1, x + 0.05);
  });
  put(group, K.box(0.95, BH, BD, GREY, 0.05, { opacity: 0.45 }), XF, TY, ZK);   // 过滤块：没配过滤策略，文件里没有这一块
  label(['过滤块', '没有'], 0.95, XF, LGREY);
  put(group, K.box(1.2, BH, BD, K.shade(color, 1.55), 0.05), XM, TY, ZK);
  trailer(group, XM + 0.6, TY);
  topText('元索引块', 1.2, XM, TY);
  label(['偏移 266', '大小 8'], 1.3, XM + 0.05);
  put(group, K.box(1.66, PL, BD + 0.06, CALL, 0.05), XI + 0.05, TY, ZK);
  put(group, K.box(1.5, BH, BD, PAPER, 0.05), XI, TY + PL, ZK);
  trailer(group, XI + 0.75, TY + PL);
  topText('索引块', 1.5, XI, TY + PL);
  label(['偏移 279', '大小 83'], 1.6, XI + 0.05);
  put(group, K.box(1.45, BH, BD, INK, 0.05), XFT, TY, ZK);
  topText('文件尾', 1.45, XFT, TY, '#ffffff');
  label(['固定长度', '48 字节'], 1.45, XFT);
  const b2Base = put(group, K.box(DW + 0.16, PL, BD + 0.06, CALL, 0.05), bx(2) + 0.05, TY, ZK);
  const litG = put(group, noShadow(plate(['数据块 2', '偏移 127 · 大小 70'], DW + 0.1, LD, CALL2, { h: 0.09 })), bx(2) + 0.05, TY, ZLB);

  // ── 内存右半：索引块。一列一条，从后往前：重启点、分隔键、块的偏移、块的大小
  const cell = (parent, lines, w, d, col, x, z) => put(parent, plate(lines, w, d, col, { h: CH }), x, MT, z);
  put(group, K.box(9.85, 0.06, 5.0, matC, 0.1), 4.925, FT, 0.05);
  cell(group, ['索引块', '在内存里'], 1.5, 1.05, CALL, XLi, ZT - 0.55);
  cell(group, '重启点', 1.5, 0.66, GREY, XLi, ZR);
  cell(group, '分隔键', 1.5, 1.26, GREY, XLi, IK);
  cell(group, '块的偏移', 1.5, 0.76, GREY, XLi, 1.2);
  cell(group, '块的大小', 1.5, 0.76, GREY, XLi, 2.05);
  BLK.forEach((b, i) => {
    cell(group, '重启点 ' + i, CWi, 0.66, LGREY, iX(i), ZR);
    cell(group, b.sep, CWi, 1.26, PAPER, iX(i), IK);
    cell(group, String(b.off), CWi, 0.76, PAPER, iX(i), 1.2);
    cell(group, String(b.size), CWi, 0.76, PAPER, iX(i), 2.05);
  });

  // ── 内存左半：块缓存。起初是空的（半透明）；数据块 2 读出来以后展开在这里，一列一条记录
  const ghostG = put(group, new THREE.Group(), XdC, FT, ZdC);
  ghostG.add(K.box(9.55, 0.06, 5.15, matC, 0.1, { opacity: 0.5 }));
  ghostG.add(K.at(K.silk('块缓存（默认 8MB）', 7, 1.3, { ink: DGREY }), 0, 0.075, -1.2));
  ghostG.add(K.at(K.silk('000036.ldb 的数据块一块都还没读进来', 8.8, 0.95, { ink: DGREY }), 0, 0.075, -0.1));
  const lookupG = put(group, plate(['Lookup(缓存号, 127)', '没找到 → 去读文件'], 5.2, 1.5, DGREY), XdC, MT, 1.6);
  const dataG = put(group, new THREE.Group(), XdC, FT, ZdC);
  const dput = (obj, x, y, z) => put(dataG, obj, x - XdC, y - FT, z - ZdC);
  const dcell = (lines, w, d, col, x, z) => dput(plate(lines, w, d, col, { h: CH }), x, MT, z);
  dput(K.box(9.55, 0.06, 5.15, matC, 0.1), XdC, FT, ZdC);
  dcell(['数据块 2', '在块缓存里'], 1.6, 1.05, CALL, XLd, ZT - 0.55);
  dcell('重启点', 1.6, 0.66, GREY, XLd, ZR);
  dcell(['每条开头', '三个数'], 1.6, 1.21, GREY, XLd, 0.075);
  dcell(['键里新增', '的那部分'], 1.6, 1.16, GREY, XLd, 1.35);
  dcell('值', 1.6, 0.56, GREY, XLd, 2.3);
  dcell('重启点 0', CWd, 0.66, LGREY, dX(0), ZR);
  ENT.forEach((e, c) => {
    const x = dX(c);
    [['共用 ' + e.sh, e.sh ? GOLD : LGREY], ['新增 ' + e.ns, PAPER], ['值长 1', cellC]].forEach(([t, col], j) => {
      dput(K.box(0.58, CH, 1.21, col, 0.04), x + (j - 1) * 0.6, MT, 0.075);
      dput(K.silk(t, 0.54 * BIG, 1.17, { rot: true }), x + (j - 1) * 0.6, MT + CH + 0.012, 0.075);
    });
    dput(K.box(CWd, CH, 1.16, PAPER, 0.05), x, MT, 1.35);
    dput(K.silk(e.delta, CWd - 0.1, 0.66 * BIG, {}), x, MT + CH + 0.012, 1.1);
    dput(K.silk('+ 序号 ' + e.seq, CWd - 0.1, 0.5 * BIG, { bold: false }), x, MT + CH + 0.012, 1.66);
    dcell('"' + e.val + '"', CWd, 0.56, cellC, x, 2.3);
  });

  // ── 变量：二分的 left / mid / right，两个迭代器，正在比较的格子的金边
  const tagL = put(group, tongue('left', CALL2), 0, MT, ZT), tagR = put(group, tongue('right', CALL2), 0, MT, ZT);
  const tagM = put(group, tongue('mid', CALL), 0, MT, ZT);
  const itG = put(group, ring('iiter', CWi, IZ1, 1.7), 0, MT, 0), btG = put(group, ring('block_iter', CWd, DZ1, 2.5), 0, MT, 0);
  const goldK = put(group, noShadow(K.box(CWi + 0.2, 0.12, 1.46, GOLD, 0.06)), 0, MT, IK);
  const goldV = put(group, noShadow(K.box(CWi + 0.2, 0.12, 1.81, GOLD, 0.06)), iX(2), MT, 1.625);

  // ── 要找的键（橙框卡片）、比较结果
  const cardG = put(group, new THREE.Group(), 0, FT, 0);
  cardG.add(K.box(1.8, 0.05, 1.2, CALL, 0.06));
  cardG.add(K.at(K.box(1.62, 0.1, 0.64, PAPER, 0.04), 0, 0, -0.2));
  cardG.add(K.at(K.silk('lemon', 1.5, 0.6 * BIG), 0, 0.112, -0.2));
  cardG.add(K.at(K.silk('target', 1.6, 0.5 * BIG, { ink: '#ffffff' }), 0, 0.062, 0.36));
  const VERD = {   // [两行字, 颜色, 是不是数据表那一边的]
    imid2: [['lj ≥ lemon', '不小于 → 收右边'], INK],
    imid1: [['h < lemon', '小于 → 收左边'], color],
    ilin1: [['h < lemon', '小于 → 看下一条'], color],
    ilin2: [['lj ≥ lemon', '不小于 → 停在这'], INK],
    d0: [['kiwi < lemon', '小于 → 看下一条'], color, 1],
    d1: [['leek < lemon', '小于 → 看下一条'], color, 1],
    d2: [['lemon ≥ lemon', '不小于 → 停在这'], INK, 1],
    save: [['lemon = lemon', '用户键相同'], GOLD, 1],
  };
  const verdG = put(group, new THREE.Group(), 0, FT, 0), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, plate(VERD[k][0], 2.9, 1.2, VERD[k][1]), 0, 0, 0);

  // ── 索引表前面：BlockHandle 的两个数；过滤块那一问
  const handleG = put(group, new THREE.Group(), iX(2), FT, ZI1);
  put(handleG, plate('handle', 0.6, 1.2, INK, { rot: true }), -2.7, 0, 0);
  put(handleG, plate(['offset = 127', '占 1 个字节'], 2.3, 1.2, CALL2), -1.2, 0, 0);
  put(handleG, plate(['size = 70', '占 1 个字节'], 2.3, 1.2, CALL2), 1.2, 0, 0);
  const filterG = put(group, plate(['filter = nullptr', '没配 → 不问，直接读块'], 4.6, 1.2, DGREY), iX(2) - 0.35, FT, ZI2);

  // ── 数据表前面：当前这一条的三个数（一排）；key_ | 比较结果 | target（一排）
  const VARS = [
    [['shared = 0', '不沿用上一个键'], ['non_shared = 12', '新增 kiwi + 8 字节'], ['value_length = 1', '值占 1 字节："2"']],
    [['shared = 0', '不沿用上一个键'], ['non_shared = 12', '新增 leek + 8 字节'], ['value_length = 1', '值占 1 字节："8"']],
    [['shared = 2', '沿用前 2 字节 le'], ['non_shared = 11', '新增 mon + 8 字节'], ['value_length = 1', '值占 1 字节："4"']],
  ];
  const SLOT3 = [[-8.6, 2.4], [-5.6, 3.4], [-2.15, 3.3]], SLOTS = [[-8.1, 3.4], [-4.8, 3.0], [-1.8, 2.8]];   // [中心, 宽]
  const row3 = (texts, cols, slots = SLOT3) => {
    const g = new THREE.Group();
    slots.forEach(([x, w], j) => put(g, plate(texts[j], w, 1.2, cols[j]), x - XdC, 0, 0));
    return g;
  };
  const varG = put(group, new THREE.Group(), XdC, FT, ZD1);
  const varSets = VARS.map((v) => put(varG, row3(v, [v[0][0].endsWith('0') ? CALL2 : GOLD, CALL2, CALL2]), 0, 0, 0));
  const saveG = put(group, row3([['user_key = lemon', '去掉末尾 8 字节'], ['sequence = 60', '序号：高 7 字节'], ['type = 1', '类型：1 是普通值']],
    [CALL2, CALL2, CALL2], SLOTS), XdC, FT, ZD1);
  const keyG = put(group, new THREE.Group(), XKEY, FT, ZD2);
  put(keyG, plate('key_', 0.8, 1.1, INK), -9.4 - XKEY, 0, 0);
  const piece = (g, text, x0, w, col, o) => put(g, plate(text, w - 0.04, 1.1, col, { h: 0.12, ...o }), x0 + w / 2 - XKEY, 0, 0);
  const KEYV = {
    empty: [['（空）', 3.2, LGREY]],
    kiwi: [['kiwi', 1.9, PAPER], ['序号 52', 1.3, LGREY]],
    leek: [['leek', 1.9, PAPER], ['序号 47', 1.3, LGREY]],
    le: [['le', 0.8, GOLD], ['ek · 序号 47', 2.4, LGREY, { opt: { opacity: 0.45 }, ink: DGREY }]],
    lemon: [['le', 0.8, GOLD], ['mon', 1.1, PAPER], ['序号 60', 1.3, LGREY]],
  };
  const keyVar = {};
  for (const k of Object.keys(KEYV)) {
    const g = keyVar[k] = put(keyG, new THREE.Group(), 0, 0, 0);
    KEYV[k].reduce((x, [t, w, col, o]) => { piece(g, t, x, w, col, o); return x + w; }, -8.95);
  }
  const valG = put(group, plate(['value = "4"', '找到了，返回'], 4.0, 1.1, CALL), XKEY, FT, ZD2);

  // ── 两根箭头，都从托盘前沿指到内存里的那一份：打开文件时读索引块；这一次读数据块 2。贴着地走，不挡标签
  const OPEN = [[XI + 0.05, TY + 0.12, -2.5], [XI + 0.05, MT + 0.14, ZT - 0.05]], READ = [[bx(2), TY + 0.12, -2.5], [dX(2), MT + 0.14, ZT - 0.4]];
  const fly = (col, [a, b]) => {   // 外面套一层放在起点上的组：出现 / 消失时从起点缩放
    const g = put(group, new THREE.Group(), ...a);
    g.add(arrow(col, [0, 0, 0], b.map((v, j) => v - a[j]), 1.8));
    return g;
  };
  const openA = fly(INK, OPEN), readA = fly(CALL, READ);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   card 'park' | 索引列号 | 'd'   target 卡片：停在索引表头前 / 某一列索引前 / 数据表前
  //   left / right / mid ['i' | 'd', 重启点号]   二分的三个变量，贴在哪张表的哪个重启点上
  //   cmp 索引列号   哪条分隔键正在被比较（金边）        verdict   结果牌的字（VERD 的键）
  //   it / bit 列号  iiter / block_iter 指着哪一条       gv   索引那一条的值（偏移、大小）加金边
  //   open 打开文件时读索引块的箭头   handle BlockHandle 两格   lit 磁盘上数据块 2 的标签亮起   filter 过滤块那一问
  //   lookup 查块缓存   read 读文件的箭头   loaded 数据块 2 在内存里了
  //   vars 0..2 当前记录的三个数   key 'empty' | 'kiwi' | 'leek' | 'le' | 'lemon'  key_ 的内容   save SaveValue 拆出的三项   val 取出的值
  const MOVERS = ['cd', 'vd', 'gk', 'tl', 'tr', 'tm', 'it', 'bt'];
  const FLAGS = ['gv', 'open', 'handle', 'lit', 'filter', 'lookup', 'read', 'loaded', 'save', 'val'];
  const colX = (t, c) => (t === 'd' ? dX(c) : iX(c));
  function pose(s) {
    const n = {}, mv = (k, p) => { n[k + 's'] = p ? 1 : 0; [n[k + 'x'], n[k + 'z']] = p || [0, 0]; };
    const cardAt = s.card === 'park' ? [XLi, ZI1] : s.card === 'd' ? [XCARD, ZD2] : s.card != null ? [iX(s.card), ZI1] : null;
    mv('cd', cardAt);
    mv('vd', s.verdict && (VERD[s.verdict][2] ? [XVERD, ZD2] : [(cardAt || [XLi])[0] - 2.45, ZI1]));
    mv('gk', s.cmp != null && [iX(s.cmp), 0]);
    [['tl', s.left, -1], ['tr', s.right, 1], ['tm', s.mid, 0]].forEach(([k, v, slot]) => mv(k, v && [colX(...v) + slot * 0.61, 0]));
    mv('it', s.it != null && [iX(s.it), 0]);
    mv('bt', s.bit != null && [dX(s.bit), 0]);
    for (const k of FLAGS) n[k] = s[k] ? 1 : 0;
    n.vr = s.vars != null ? 1 : 0; n.ky = s.key ? 1 : 0;
    return { n, d: { verdict: s.verdict, vars: s.vars, key: s.key } };
  }
  function apply({ n, d }) {
    cardG.position.set(n.cdx, FT, n.cdz); vis(cardG, n.cds);
    verdG.position.set(n.vdx, FT, n.vdz); vis(verdG, n.vds);
    for (const k of Object.keys(verds)) verds[k].visible = d.verdict === k;
    [['gk', goldK], ['tl', tagL], ['tr', tagR], ['tm', tagM], ['it', itG], ['bt', btG]].forEach(([k, g]) => { g.position.x = n[k + 'x']; vis(g, n[k + 's']); });
    vis(goldV, n.gv); vis(openA, n.open); vis(readA, n.read); vis(handleG, n.handle); vis(litG, n.lit); vis(filterG, n.filter); vis(lookupG, n.lookup);
    vis(dataG, n.loaded); vis(b2Base, n.loaded); b2G.position.y = PL * n.loaded; vis(ghostG, 1 - n.loaded);
    vis(varG, n.vr); varSets.forEach((g, i) => { g.visible = d.vars === i; });
    vis(keyG, n.ky); for (const k of Object.keys(keyVar)) keyVar[k].visible = d.key === k;
    vis(saveG, n.save); vis(valG, n.val);
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    for (const k of MOVERS) for (const a of ['x', 'z']) {   // 刚出现的东西直接出现在目的地，消失的东西原地消失，不满场飞
      if (from[k + 's'] < 0.02) from[k + a] = to.n[k + a];
      else if (to.n[k + 's'] < 0.02) to.n[k + a] = from[k + a];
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
  // 标注的锚点：页面上是直径约 0.5 的圆点，所以尽量落在牌子的边角、两块牌子之间的缝上，不压字
  const YC = MT + CH + 0.05;                                         // 格子顶面
  const blockTop = (i, dx) => [bx(i) + dx, TY + BH + 0.05, ZK + 0.5];   // 磁盘上数据块的顶面，两个键之间
  const tagTip = (t, c, slot) => [colX(t, c) + slot * 0.61, MT + 0.03, ZT - TL - 0.1];
  const sepAt = (c) => [iX(c) + 0.7, YC, IK - 0.4], verdAt = (c) => [iX(c) - 2.45 - 1.3, FT + 0.1, ZI1 - 0.48];
  const ringAt = (t, c) => [colX(t, c), MT + 0.03, ZT - 1.1], dVerd = [(XKEY + 2.0 + XVERD - 1.45) / 2, FT + 0.05, ZD2];
  const seam3 = (slots, j) => [slots[j][0] - slots[j][1] / 2 - 0.05, FT + 0.05, ZD1];   // 一排三块牌子里第 j 块的左边缝
  const I = (c) => ['i', c], Dd = (c) => ['d', c];
  const GOT = { it: 2, gv: 1, handle: 1, lit: 1, card: 'park' };           // 索引查完以后一直留着的
  const IN = { it: 2, handle: 1, lit: 1, loaded: 1, card: 'd' };           // 数据块 2 读进来以后一直留着的
  const steps = [
    { title: '表文件的布局',
      text: '文件从头到尾依次是：4 个数据块（键值按键排好序），元索引块，索引块，最后是固定 48 字节的文件尾；每个块后面都跟着 5 字节的尾巴。000036.ldb 刚被打开：打开时先读文件尾，再按它记的位置把索引块读进内存，之后一直留着。数据块此刻一块都没读，还只在磁盘上。',
      code: ['doc/table_format.md', 4, 15],
      state: { open: 1 },
      notes: [
        { at: blockTop(0, 0.36), title: '数据块', text: '里面的键值按键排序。真实的一块约 4KB、往往上百条；演示里每 3–4 条就封一块，字节数按不压缩算。' },
        { at: [XI + 0.55, TY + 0.22, ZK + BD / 2], title: '索引块已在内存', text: '垫着橙色底座 = 内存里有一份。前面那张表就是它：每个数据块占一条，分隔键 → 那一块的偏移和大小。' },
        { at: [XFT + 0.5, TY + BH * 0.5, ZK + BD / 2], title: '文件尾 48 字节', text: '位置固定在文件最末尾，记着元索引块和索引块各在哪（索引块：偏移 279、大小 83），以一个魔数结尾。' },
      ] },
    { title: '在索引块上建迭代器',
      text: 'Table::InternalGet 先查索引块：建一个迭代器 iiter，调 Seek(lemon)，要找第一条“分隔键不小于 lemon”的索引。Seek 先在重启点上二分，两头是 left = 0、right = 3。重启点是块里存着完整键、可以直接跳过去读的位置；索引块每一条都是重启点，所以 4 条都能参加二分。',
      code: ['table/table.cc', 218, 219],
      state: { card: 'park', left: I(0), right: I(3) },
      notes: [
        { at: [XLi + 0.8, FT + 0.1, ZI1 - 0.5], title: '要找的键', text: 'InternalGet 里叫 k，传进 Seek 后叫 target：lemon 加上这次读的快照序号。先比键；键相同再比序号，序号大的排前面。' },
        { at: tagTip('i', 0, -1), title: 'left 和 right', text: '二分的两头，记的是重启点的编号。重启点数组其实存在块的末尾，这里把每一项摆在它指向的那一条后面。' },
        { at: sepAt(1), title: '分隔键', text: '不小于这一块里所有的键，又小于下一块的第一个键。写文件时挑最短的：grape 和 kiwi 之间挑了 h。' },
      ] },
    { title: '二分：先看中间的 lj',
      text: 'mid = (left + right + 1) / 2 = 2。按 2 号重启点记的位置，直接解出那一条的键：lj。拿它和 lemon 比：第一个字母相同，第二个字母 j 比 e 大，所以 lj 不小于 lemon。',
      code: ['table/block.cc', 188, 200],
      state: { card: 2, left: I(0), right: I(3), mid: I(2), cmp: 2, verdict: 'imid2' },
      notes: [
        { at: tagTip('i', 2, 0), title: 'mid = 2', text: '这一轮要看的重启点。加 1 再除以 2 是往上取整，保证范围每轮都会缩小。' },
        { at: verdAt(2), title: '比的是这两个', text: '金边的 lj 和橙框的 lemon。' },
      ] },
    { title: '不小于：right 收到 1',
      text: '二分要找的是“最后一个键小于 lemon 的重启点”。2 号的键不小于 lemon，它和它右边的都不可能是，于是 right = mid − 1 = 1。还剩 0 号和 1 号两个候选。',
      code: ['table/block.cc', 204, 208],
      state: { card: 2, left: I(0), right: I(1) },
      notes: [{ at: tagTip('i', 1, 1), title: 'right = 1', text: '从 3 号挪到 1 号：2 号、3 号被排除了。' }] },
    { title: '再看中间：h',
      text: '现在 left = 0、right = 1，mid = (0 + 1 + 1) / 2 = 1。1 号重启点那一条的键是 h。h 排在 lemon 前面，更小。',
      code: ['table/block.cc', 189, 200],
      state: { card: 1, left: I(0), right: I(1), mid: I(1), cmp: 1, verdict: 'imid1' },
      notes: [
        { at: tagTip('i', 1, 0), title: 'mid = 1', text: '和 right 落在同一个重启点上。' },
        { at: verdAt(1), title: '比的是这两个', text: '金边的 h 和橙框的 lemon。' },
      ] },
    { title: '更小：left 跟到 1',
      text: '1 号的键小于 lemon，它左边的更不用看，left = mid = 1。left 和 right 碰到一起，循环结束：1 号就是最后一个键小于 lemon 的重启点，要找的那一条一定在它后面不远。',
      code: ['table/block.cc', 200, 203],
      state: { card: 1, left: I(1), right: I(1) },
      notes: [{ at: tagTip('i', 1, -1), title: 'left = right = 1', text: '4 条索引只比了 2 次。真实的文件有几百条索引，二分省下的就多了。' }] },
    { title: '从 1 号起顺着看：h',
      text: 'SeekToRestartPoint(1) 把迭代器放到 1 号重启点，然后一条条往后解码、比较。第一条就是刚才比过的 h：二分只负责定起点，到这里要重新解一遍、再比一遍。h 小于 lemon，继续看下一条。',
      code: ['table/block.cc', 216, 226],
      state: { card: 1, it: 1, cmp: 1, verdict: 'ilin1' },
      notes: [
        { at: ringAt('i', 1), title: '迭代器 iiter', text: '橙色围边套住哪一条，迭代器此刻就指着哪一条。' },
        { at: verdAt(1), title: '又比了一次', text: '和二分时是同一次比较，结果当然一样。' },
      ] },
    { title: '下一条 lj：停',
      text: 'ParseNextKey 解出下一条，键是 lj。lj 不小于 lemon，Seek 返回，迭代器停在 2 号这一条上。它的意思是：数据块 1 里的键都不超过 h，数据块 2 里的键都不超过 lj，所以 lemon 如果在这个文件里，只可能在数据块 2。',
      code: ['table/block.cc', 220, 227],
      state: { card: 2, it: 2, cmp: 2, verdict: 'ilin2' },
      notes: [
        { at: ringAt('i', 2), title: 'iiter 停在这', text: '第一条分隔键不小于 lemon 的索引。' },
        { at: blockTop(2, 0), title: '它管的那一块', text: '程序此刻并不知道里面有没有 lemon，只知道别的块里肯定没有。' },
      ] },
    { title: '这一条的值：块的位置',
      text: '迭代器的值 iiter->value() 是一小段字节，里面编码着一个 BlockHandle：偏移和大小两个数，各是一个变长整数（小于 128 的数只占 1 个字节，大了就多占）。这里是偏移 127、大小 70：数据块 2 从文件的偏移 127 开始，长 70 个字节。',
      code: ['table/table.cc', 220, 221],
      state: { ...GOT },
      notes: [
        { at: [iX(2), FT + 0.05, ZI1 - 0.68], title: 'BlockHandle', text: '一共 2 个字节：7f 46。3 号那一条的偏移 202 就要占 2 个字节。真正解码在稍后的 BlockReader 里。' },
        { at: [bx(2) - 1.25, TY + 0.1, ZLB - 0.4], title: '指的是这一段', text: '文件里从偏移 127 起的 70 个字节，后面还跟着 5 字节的尾巴。' },
      ] },
    { title: '过滤块：没配，跳过',
      text: '这个库没配过滤策略（默认就没有），rep_->filter 是空指针，这一段判断直接落到 else。如果配了（比如布隆过滤器），文件里会多一个过滤块，这里先问它“这一块里可能有 lemon 吗”；它说肯定没有，就不用去读磁盘了。',
      code: ['table/table.cc', 222, 227],
      state: { ...GOT, filter: 1 },
      notes: [
        { at: [XF, TY + BH + 0.05, ZK], title: '过滤块的位置', text: '配了过滤策略才有，夹在数据块和元索引块之间；元索引块就是用来记它在哪的。现在元索引块是空的，只有 8 个字节。' },
        { at: [iX(2) - 0.35 - 2.15, FT + 0.1, ZI2 - 0.45], title: '不问，直接读', text: '没有过滤器，就只能把这一块读出来再看。' },
      ] },
    { title: '先查块缓存：没有',
      text: 'BlockReader 先把那两个数解出来，再去块缓存里找。缓存的键是“这个文件的缓存号 + 块的偏移 127”。000036.ldb 是刚打开的，它的块一块都没进过缓存，所以没找到，只能读文件。块缓存默认 8MB，所有表文件共用。',
      code: ['table/table.cc', 160, 173],
      state: { ...GOT, lookup: 1 },
      notes: [
        { at: [XdC - 2.45, MT + 0.1, 1.0], title: '没找到', text: '找到的话直接拿来用，一次磁盘都不用读。' },
        { at: [XdC + 3.5, MT + 0.02, -1.2], title: '块缓存', text: '放的是读出来的整块数据。你不配它，库也会自己建一个 8MB 的。' },
      ] },
    { title: '从磁盘读出这一块',
      text: 'ReadBlock 一次读 70 + 5 个字节：70 是块本身，5 是尾巴（1 字节压缩类型 + 4 字节校验和）。读选项要求时才核对校验和，默认不核对；类型是压缩过的就先解压，演示里按没压缩算。读出来包成一个 Block 对象，一般还会留在块缓存里。数据块 2 现在在内存里了。',
      code: ['table/format.cc', 77, 80],
      state: { ...GOT, read: 1, loaded: 1 },
      notes: [
        { at: [(READ[0][0] + READ[1][0]) / 2, (READ[0][1] + READ[1][1]) / 2, (READ[0][2] + READ[1][2]) / 2], title: '读 75 个字节', text: '从偏移 127 起，一次读到手。文件打开以后，查 lemon 只读了这一次盘。' },
        { at: [bx(2) + DW / 2 + 0.05, TY + BH * 0.8 + 0.05, ZK + 0.3], title: '5 字节的尾巴', text: '每个块后面都有：这一块压没压缩，以及校验和。' },
        { at: [dX(1), MT + 0.02, ZT - 0.6], title: '4 条记录', text: '每一列是一条记录，从后往前是它在块里的字节顺序：三个数、键里新增的部分、值。' },
      ] },
    { title: '在这一块里 Seek',
      text: '在这一块上再建一个迭代器 block_iter，同样 Seek(lemon)，跑的是同一段代码。数据块每 16 条才放一个重启点，这一块只有 4 条，重启点只有 0 号一个：left = right = 0，没什么可二分的，直接从 0 号开始往后看。key_ 是迭代器手里拼出来的当前键，此刻还是空的。',
      code: ['table/block.cc', 165, 169],
      state: { ...IN, left: Dd(0), right: Dd(0), key: 'empty' },
      notes: [
        { at: [dX(1), MT + 0.02, ZR], title: '只有一个重启点', text: '只有重启点存完整的键。真实的一块有上百条、好几个重启点：先二分跳到附近，再顺着解码十来条。' },
        { at: [-8.75, FT + 0.14, ZD2 - 0.4], title: 'key_', text: '块里的键是压缩过的，单看一条拼不出完整的键，所以迭代器要自己攒着。' },
      ] },
    { title: '第 1 条：kiwi',
      text: '每条记录开头是三个数：shared（和上一个键共用开头几个字节）、non_shared（自己新增几个字节）、value_length（值多长）。第 1 条是重启点，shared = 0，键完整存着：kiwi 加 8 字节的序号和类型，共 12 字节。拼出 key_ = kiwi，比 lemon 小，继续。',
      code: ['table/block.cc', 262, 271],
      state: { ...IN, bit: 0, vars: 0, key: 'kiwi', verdict: 'd0' },
      notes: [
        { at: ringAt('d', 0), title: 'block_iter', text: '数据块上的迭代器，现在指着第 1 条。' },
        { at: seam3(SLOT3, 1), title: '解出的三个数', text: '代码里的三个局部变量，就是这一列最上面三格里的数。' },
        { at: dVerd, title: 'key_ 和 target 比', text: '比的是拼出来的完整键，不是文件里存的那一小段。' },
      ] },
    { title: '第 2 条：leek',
      text: '再解一条。leek 和上一个键 kiwi 第一个字母就不同，shared 还是 0，整个键照存。key_ 换成 leek，仍然比 lemon 小（第三个字母 e 小于 m），再往后看。',
      code: ['table/block.cc', 220, 226],
      state: { ...IN, bit: 1, vars: 1, key: 'leek', verdict: 'd1' },
      notes: [{ at: ringAt('d', 1), title: '往后挪了一条', text: '每解一条，block_iter 往后走一条，key_ 换成新的键。' }] },
    { title: '第 3 条：只留下 le',
      text: '这一条开头的三个数是 2、11、1。shared = 2 的意思是：它的键和上一个键 leek 开头 2 个字节相同，文件里就没再存这 2 个字节。所以先把 key_ 截短，只留前 2 个字节：le。',
      code: ['table/block.cc', 263, 269],
      state: { ...IN, bit: 2, vars: 2, key: 'le' },
      notes: [
        { at: seam3(SLOT3, 0), title: 'shared = 2', text: '写文件时算出来的：这个键和前一个键从头数有几个字节一样。' },
        { at: [-8.55, FT + 0.05, ZD2 - 0.6], title: '留下的前缀', text: 'key_ 原来是 leek，截掉后面的 ek 和序号，剩下 le。' },
        { at: [dX(2) - 0.975, MT + 0.03, 0.075], title: '文件里存的', text: '这一列就是磁盘上的样子：没有 le，只有 2、11、1、mon……' },
      ] },
    { title: '接上 mon，拼出 lemon',
      text: '再把这一条自己存的 11 个字节接到后面：mon 加 8 字节的序号和类型。key_ = lemon（序号 60），紧跟着的 1 个字节是它的值。比较：键相同；要找的键带的是最新的序号，序号大的排前面，所以这一条不小于它。Seek 返回，停在这里。',
      code: ['table/block.cc', 268, 271],
      state: { ...IN, bit: 2, vars: 2, key: 'lemon', verdict: 'd2' },
      notes: [
        { at: [-7.6, FT + 0.05, ZD2 - 0.6], title: '接上的部分', text: '金色的 le 是沿用的，后面是这一条自己存的。' },
        { at: seam3(SLOT3, 1), title: '省下了什么', text: '相邻的键越像，省得越多。代价是不能从中间直接读：必须从重启点开始一条条拼。' },
        { at: dVerd, title: '不小于，停', text: '同一个键可能有新旧几条，这样排保证停在不超过快照的最新一条上。' },
      ] },
    { title: '交给 SaveValue 取值',
      text: 'InternalGet 把停下的这一条交给回调 SaveValue。Seek 只保证“不小于”，停下的未必是要找的键，所以再核对一次：把键拆成用户键 lemon、序号 60、类型 1。用户键和要找的相同；类型 1 是普通值（0 是删除标记），于是把值 "4" 拷出来，状态记成“找到了”。',
      code: ['db/version_set.cc', 262, 275],
      state: { ...IN, bit: 2, save: 1, verdict: 'save', val: 1 },
      notes: [
        { at: seam3(SLOTS, 0), title: '拆开内部键', text: '末尾 8 个字节是序号和类型，去掉它们剩下的才是用户写进来的键。' },
        { at: seam3(SLOTS, 2), title: '类型是 1', text: '删除在文件里也是一条记录，类型为 0；碰到它就回答“已删除”。' },
        { at: [XKEY - 2.1, FT + 0.05, ZD2], title: '取出值', text: '按 value_length 读出后面的 1 个字节："4"。Get("lemon") 到此结束。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.5,
    title: '000036.ldb 里找 lemon',
    intro: 'Get("lemon") 在内存表里没找到，轮到磁盘上的 000036.ldb（键范围 apple … melon）。文件里 13 个键分在 4 个数据块里：为了画得下，演示里每 3–4 条就封一块（真实是攒够约 4KB）。橙色的舌片、围边和牌子是代码里的局部变量。',
    steps, set,
  };
}
