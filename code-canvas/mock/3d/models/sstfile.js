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
// 场景分两半。后面一条灰托盘是磁盘，上面躺着整个文件（从左到右 = 字节顺序）；前面是内存：
// 右边是打开文件时就读进来的索引块，左边是这次读出来的数据块 2（读之前那里是空地）。
// 道具到讲它的那一步才出现，用完就收；每一步用 view 把镜头推到正在看的那一块。
//
// 部件 → 源码
//   托盘上的一排       文件布局：数据块 ×4、（过滤块的空位）、元索引块、索引块、48 字节文件尾      doc/table_format.md:4-15
//   每块后面的深色薄片  块的尾巴 5 字节：1 字节压缩类型 + 4 字节校验和                          table/format.h:78-79
//   灰色底座 + 灰箭头   磁盘上这一块在内存里有一份：索引块打开时就读了                          table/table.cc:61-71
//   索引表的一列        一条索引：分隔键 → BlockHandle（偏移、大小）                           doc/table_format.md:41-44
//                     分隔键写文件时尽量挑短的：cherry（没缩成）/ h / lj / n                  table/table_builder.cc:102-108；util/comparator.cc:31-66
//   “重启点 N” 格子     重启点数组的一项（实际存在块尾，这里摆在它指向的那一条后面）             table/block_builder.cc:24-27
//                     索引块每条都是重启点；数据块默认每 16 条一个                            table/table_builder.cc:35；include/leveldb/options.h:106
//   left / mid / right 舌片   Seek 里二分用的三个局部变量                                    table/block.cc:168-169, 189
//   橙色围边 + 舌片     迭代器此刻指着的那一条：iiter、block_iter                             table/table.cc:218, 228
//   target 卡片 / 一条  要找的键 lemon · 序号 103                                           table/block.cc:165
//   橙框 + 墨色结果牌   正在比较的键、比较结果                                               table/block.cc:200, 224
//   handle 两格         BlockHandle 的 offset / size，各一个变长整数                         table/format.cc:24-30
//   半透明的浅托盘      块缓存：查了没有；这次读出来的块（没压缩、映射来的）也没放进去           table/table.cc:168-184；table/format.cc:104-111
//   数据表的一列        一条记录：shared | non_shared | value_length | 键里新增的部分 | 值     table/block_builder.cc:16-22
//   key_ 那一条         迭代器拼出来的当前键：先截到 shared 个字节，再接上 non_shared 个字节    table/block.cc:269-270
//   最后三块金牌        SaveValue 拆出来的用户键 / 序号 / 类型                                db/version_set.cc:262-275
//
// 颜色（规程第十节）：橙 = 这一步正在读的位置和变量；金 = 已经确定、不再变的数；墨色牌子 = 一次比较或判断的结果；
// 灰色底座和灰箭头 = 内存里有一份；半透明 = 不存在 / 被丢掉的。
//
// 数据：规程里的全局示例数据（000036.ldb · apple … melon · lemon = "4" · 序号 60 · 查找键的序号 103）；其余的键、序号、值是这里定的。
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
  const W = 20, D = 11, FT = 0.12;
  const TH = 0.18, TY = FT + TH, BH = 0.55, BD = 1.3, ZK = -4.4, LD = 1.1, ZLB = -3.13;   // 托盘、磁盘上的块、块前面的标签
  const DX0 = -8.45, DP = 3.1, DW = 2.9, bx = (i) => DX0 + i * DP + DW / 2;               // 数据块在托盘上的位置
  const XF = 4.47, XM = 5.7, XI = 7.3, XFT = 9.02;                                        // 过滤块空位、元索引块、索引块、文件尾
  const MT = FT + 0.06, CH = 0.14, PL = 0.16, IK = 0.1;                                   // 纸垫的顶面、格子的厚度、灰色底座的高、分隔键那一行
  const ZT = -1.3, TL = 1.1, ZR = -0.95;                                                  // 舌片的根、长度；重启点那一行
  const XLi = 0.85, CWi = 1.9, iX = (c) => 2.65 + c * 2.05;                               // 索引表：表头列、列宽、各列
  const XLd = -9.0, CWd = 1.8, dX = (c) => -7.2 + c * 1.95;                               // 数据表
  const IZ1 = 2.45, DZ1 = 2.6;                                                            // 两张表各自的前沿
  const XdC = -5.125, ZdC = 0.125;                                                        // 数据表的中心
  const ZI1 = 3.4, LI = 1.4;                                                              // 索引表前面那一排牌子：中心、深
  const ZV = 3.3, ZKEY = 4.24, ZTG = 5.01, SD = 0.72;                                     // 数据表前面：三个数一排，key_ 一条，target 一条（条深 SD）
  const XVD = -2.75, ZVD = 4.625, VDW = 4.4;                                              // 数据表前面的比较结果牌
  const XARI = 7.78, XARD = -0.9;                                                        // 两根灰箭头的 x：都走在两列之间 / 用不到的那一列后面

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 放在 (x, y, z) 的一个组；返回 [组, 往里放东西的函数（仍然写场景坐标）]。整组出现 / 消失时绕自己的中心缩放
  const sub = (x, y, z) => { const g = put(group, new THREE.Group(), x, y, z); return [g, (obj, ax, ay, az) => put(g, obj, ax - x, ay - y, az - z)]; };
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
    g.add(K.at(K.box(0.6, 0.1, TL, col, 0.05), 0, 0, -TL / 2));
    g.add(K.at(K.silk(text, 0.56 * BIG, TL - 0.06, { rot: true, ink: K.inkOn(col) }), 0, 0.112, -TL / 2));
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
  // 箭头：原点在起点 a，指向 b
  const VX = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  function arrow(col, a, b, k = 1) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.075 * k, 0.075 * k), hg = new THREE.ConeGeometry(0.15 * k, 0.3 * k, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false }), head = K.solid(hg, col, { edges: false });
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.add(shaft, head);
    g.quaternion.setFromUnitVectors(VX, dir.multiplyScalar(1 / len));
    shaft.scale.x = len - 0.28 * k;
    head.position.x = len - 0.15 * k;
    return g;
  }
  // 一条：左边一块印着名字的小牌，后面接几段。pieces: [字, 宽, 颜色, 额外选项]
  const SX0 = -9.8, TABW = 1.1;
  function strip(g, cx, z, pieces) {
    pieces.reduce((x, [t, w, col, o]) => { put(g, plate(t, w - 0.05, SD, col, { h: 0.12, ...o }), x + w / 2 - cx, 0, z); return x + w; }, SX0 + TABW + 0.05);
  }

  // ── 地板
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));

  // ── 磁盘：一条托盘，文件躺在上面。每个块前面一块标签：起先只写名字，讲到 BlockHandle 时换成偏移和大小。
  // 内存里有一份的块，垫在一块灰色的底座上（索引块讲到时就有；数据块 2 读出来以后才有）
  put(group, K.box(19.7, TH, 2.72, GREY, 0.12), 0, FT, -3.85);
  put(group, plate(['000036.ldb', '磁盘 · 415 字节'], 1.2, 2.44, PAPER, { rot: true, h: BH }), -9.15, TY, -3.81);   // 和块一样高，不然被数据块 0 挡住
  const label = (lines, w, x, col = PAPER, h = 0.06) => put(group, noShadow(plate(lines, w, LD, col, { h })), x, TY, ZLB);
  const trailer = (g, x, y) => put(g, K.box(0.1, BH * 0.8, BD, K.shade(color, 0.6), 0.02), x + 0.05, y, ZK);
  const topText = (g, t, w, x, y, ink) => put(g, K.silk(t, (w - 0.1) * BIG, BD - 0.1, { rot: true, ink }), x, y + BH + 0.012, ZK);
  const b2G = put(group, new THREE.Group(), 0, 0, 0), ixG = put(group, new THREE.Group(), 0, 0, 0);   // 这两块读进内存后会被垫高
  const nameLabs = [], offLabs = [];
  BLK.forEach((b, i) => {
    const x = bx(i), n = b.keys.length, g = i === 2 ? b2G : group;
    put(g, K.box(DW, BH, BD, color, 0.05), x, TY, ZK);
    trailer(g, x + DW / 2, TY);
    b.keys.forEach((k, j) => put(g, K.silk(k, 0.6, BD - 0.06, { rot: true }), x + (j - (n - 1) / 2) * 0.72, TY + BH + 0.012, ZK));   // 字块收窄到最长的键也不用缩，各个键才一样大
    nameLabs.push(label('数据块 ' + i, DW + 0.1, x + 0.05));
    offLabs.push(label(['数据块 ' + i, '偏移 ' + b.off + ' · 大小 ' + b.size], DW + 0.1, x + 0.05));
  });
  const filterBox = put(group, K.box(0.95, BH, BD, GREY, 0.05, { opacity: 0.5 }), XF, TY, ZK);   // 过滤块：没配过滤策略，文件里没有这一块
  const filterLab = label(['过滤块', '没有'], 0.95, XF, LGREY);
  put(group, K.box(1.2, BH, BD, K.shade(color, 1.55), 0.05), XM, TY, ZK);
  trailer(group, XM + 0.6, TY);
  topText(group, '元索引块', 1.2, XM, TY);
  offLabs.push(label(['偏移 266', '大小 8'], 1.3, XM + 0.05));
  const ixBase = put(group, K.box(1.66, PL, BD + 0.06, DGREY, 0.05), XI + 0.05, TY, ZK);
  put(ixG, K.box(1.5, BH, BD, PAPER, 0.05), XI, TY, ZK);
  trailer(ixG, XI + 0.75, TY);
  topText(ixG, '索引块', 1.5, XI, TY);
  const ixLab = label(['偏移 279', '大小 83'], 1.6, XI + 0.05);
  put(group, K.box(1.45, BH, BD, INK, 0.05), XFT, TY, ZK);
  topText(group, '文件尾', 1.45, XFT, TY, '#ffffff');
  label(['固定长度', '48 字节'], 1.45, XFT);
  const b2Base = put(group, K.box(DW + 0.16, PL, BD + 0.06, DGREY, 0.05), bx(2) + 0.05, TY, ZK);
  const litG = put(group, noShadow(plate(['数据块 2', '偏移 127 · 大小 70'], DW + 0.1, LD, CALL2, { h: 0.09 })), bx(2) + 0.05, TY, ZLB);

  // ── 内存右半：索引块。一列一条，从后往前：（重启点）、分隔键、块的偏移、块的大小。灰箭头从磁盘上的索引块指过来
  const [idxG, iput] = sub(4.925, FT, 0.05);
  const icell = (lines, w, d, col, x, z) => iput(plate(lines, w, d, col, { h: CH }), x, MT, z);
  iput(K.box(9.85, 0.06, 5.0, matC, 0.1), 4.925, FT, 0.05);
  icell(['索引块', '在内存里'], 1.5, 1.05, DGREY, XLi, ZT - 0.55);
  icell('分隔键', 1.5, 1.26, GREY, XLi, IK);
  icell('块的偏移', 1.5, 0.76, GREY, XLi, 1.2);
  icell('块的大小', 1.5, 0.76, GREY, XLi, 2.05);
  BLK.forEach((b, i) => {
    icell(b.sep, CWi, 1.26, PAPER, iX(i), IK);
    icell(String(b.off), CWi, 0.76, PAPER, iX(i), 1.2);
    icell(String(b.size), CWi, 0.76, PAPER, iX(i), 2.05);
  });
  const ARI = [[XARI, TY + 0.12, -2.5], [XARI, MT + 0.14, ZT - 0.25]];
  iput(arrow(DGREY, ...ARI, 1.8), ...ARI[0]);
  const [rpG, rpPut] = sub(4.925, MT, ZR);   // 重启点那一行：讲到重启点时才出现
  rpPut(plate('重启点', 1.5, 0.66, GREY, { h: CH }), XLi, MT, ZR);
  BLK.forEach((b, i) => rpPut(plate('重启点 ' + i, CWi, 0.66, LGREY, { h: CH }), iX(i), MT, ZR));

  // ── 内存左半：这次读出来的数据块 2。先是一整块还没解开的 70 字节（外加刚读进来时带着的 5 字节尾巴），再展开成一列一条记录
  const [matG, mput] = sub(XdC, FT, ZdC);
  mput(K.box(9.55, 0.06, 5.15, matC, 0.1), XdC, FT, ZdC);
  const slabG = put(group, plate(['数据块 2 的内容', '70 个字节，还没解开看'], 5.8, 2.2, PAPER, { h: 0.3 }), -5.2, MT, 0.5);
  const tailG = put(group, plate(['尾巴 5 字节', '类型 0 · 校验和'], 1.9, 2.2, K.shade(color, 0.6), { h: 0.24 }), -1.3, MT, 0.5);
  const [ttlG, tput] = sub(XLd, MT, ZT - 0.55);
  tput(plate(['数据块 2', '在内存里'], 1.6, 1.05, DGREY, { h: CH }), XLd, MT, ZT - 0.55);
  const ARD = [[XARD, TY + 0.12, -2.5], [XARD, MT + 0.14, ZT - 0.05]];
  const dArrow = put(group, arrow(DGREY, ...ARD, 1.8), ...ARD[0]);
  const READ = [[XARD, TY + 0.2, -2.5], [-2.4, MT + 0.5, -0.75]];
  const readA = put(group, arrow(CALL, ...READ, 2.2), ...READ[0]);
  const [rowsG, dput] = sub(XdC, FT, ZdC);
  const dcell = (lines, w, d, col, x, z) => dput(plate(lines, w, d, col, { h: CH }), x, MT, z);
  const ROWZ = [0.075, 1.35, 2.3], XCHIP = -9.6, XLAB = -8.79;   // 三行的中心；行号小牌、行名的 x
  [['三个数', 1.21], [['键里', '新增的'], 1.16], ['值', 0.56]].forEach(([t, d], r) => {
    dcell(String(r + 1), 0.4, Math.min(d, 0.56), DGREY, XCHIP, ROWZ[r]);   // 1、2、3：这三行在文件里的先后
    dcell(t, 1.18, d, GREY, XLAB, ROWZ[r]);
  });
  ENT.forEach((e, c) => {
    const x = dX(c);
    [['共用 ' + e.sh, LGREY], ['新增 ' + e.ns, PAPER], ['值长 1', cellC]].forEach(([t, col], j) => {
      dput(K.box(0.58, CH, 1.21, col, 0.04), x + (j - 1) * 0.6, MT, ROWZ[0]);
      dput(K.silk(t, 0.54 * BIG, 1.17, { rot: true }), x + (j - 1) * 0.6, MT + CH + 0.012, ROWZ[0]);
    });
    dput(K.box(CWd, CH, 1.16, PAPER, 0.05), x, MT, ROWZ[1]);
    dput(K.silk(e.delta, CWd - 0.1, 0.66 * BIG, {}), x, MT + CH + 0.012, ROWZ[1] - 0.25);
    dput(K.silk('+ 序号 ' + e.seq, CWd - 0.1, 0.5 * BIG, { bold: false }), x, MT + CH + 0.012, ROWZ[1] + 0.31);
    dcell('"' + e.val + '"', CWd, 0.56, cellC, x, ROWZ[2]);
  });
  const [drpG, drpPut] = sub((XLd + dX(0)) / 2, MT, ZR);   // 数据块的重启点：只有 0 号一个
  drpPut(plate('重启点', 1.6, 0.66, GREY, { h: CH }), XLd, MT, ZR);
  drpPut(plate('重启点 0', CWd, 0.66, LGREY, { h: CH }), dX(0), MT, ZR);

  // ── 块缓存：一个半透明的浅托盘，里面没有这个文件的块。查的时候、读完以后各有一块墨色的结果牌
  const XCA = -7.55, ZCA = 4.0, XCP = -2.8;
  const [cacheG, cput] = sub(XCA, FT, ZCA);
  cput(K.box(4.5, 0.22, 2.0, PAPER, 0.1, { opacity: 0.5 }), XCA, FT, ZCA);
  cput(K.silk('块缓存', 4.2, 1.0, { ink: DGREY }), XCA, FT + 0.235, ZCA - 0.4);
  cput(K.silk('默认 8MB · 所有表文件共用', 4.3, 0.7, { ink: DGREY }), XCA, FT + 0.235, ZCA + 0.45);
  const lookupG = put(group, plate(['查：缓存号 + 偏移 127', '没有 → 去读文件'], 4.6, 1.5, INK), XCP, FT, ZCA);
  const nocacheG = put(group, plate(['cachable = false', '内存是映射来的 → 不放进去'], 4.6, 1.5, INK), XCP, FT, ZCA);

  // ── 变量：二分的 left / mid / right，两个迭代器，正在读的格子的橙框
  const tagL = put(group, tongue('left', CALL2), 0, MT, ZT), tagR = put(group, tongue('right', CALL2), 0, MT, ZT);
  const tagM = put(group, tongue('mid', CALL), 0, MT, ZT);
  const itG = put(group, ring('iiter', CWi, IZ1, 1.5), 0, MT, 0), btG = put(group, ring('block_iter', CWd, DZ1, 2.5), 0, MT, 0);
  const frameK = put(group, noShadow(K.box(CWi + 0.2, 0.12, 1.46, CALL, 0.06)), 0, MT, IK);
  const frameV = put(group, noShadow(K.box(CWi + 0.2, 0.12, 1.81, CALL, 0.06)), iX(2), MT, 1.625);

  // ── 索引表前面：要找的键（灰框卡片）、比较结果、BlockHandle 的两个数、过滤块那一问
  const cardG = put(group, new THREE.Group(), 0, FT, 0);
  cardG.add(K.box(1.9, 0.05, LI, DGREY, 0.06));
  cardG.add(K.at(plate(['lemon', '序号 103'], 1.7, 0.9, PAPER, { h: 0.1 }), 0, 0, -0.2));
  cardG.add(K.at(K.silk('target', 1.7, 0.42 * BIG, { ink: '#ffffff' }), 0, 0.062, 0.48));
  const VERD = {   // 比较结果牌：几行字；第二项为真 = 数据表那一边的（更宽，位置固定）
    imid2: [['lj 对 lemon', '不小于 → 收右边']],
    imid1: [['h 对 lemon', '小于 → 收左边']],
    ilin1: [['h 对 lemon', '小于 → 看下一条']],
    ilin2: [['lj 对 lemon', '不小于 → 停在这']],
    d0: [['kiwi 对 lemon', '小于 → 看下一条'], 1],
    d1: [['leek 对 lemon', '小于 → 看下一条'], 1],
    d2: [['lemon·60 对 lemon·103', '键相同，序号大的排前面', '103 在前 → 不小于，停'], 1],
    save: [['lemon 对 lemon', '用户键相同，类型是 1', '→ 就是它，取出值'], 1],
  };
  const verdG = put(group, new THREE.Group(), 0, FT, 0), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, VERD[k][1] ? plate(VERD[k][0], VDW, 1.49, INK) : plate(VERD[k][0], 2.9, LI, INK), 0, 0, 0);
  const handleG = put(group, new THREE.Group(), iX(2), FT, ZI1);
  put(handleG, plate('handle', 0.6, LI, DGREY, { rot: true }), -2.7, 0, 0);
  put(handleG, plate(['offset = 127', '占 1 个字节'], 2.3, LI, GOLD), -1.2, 0, 0);
  put(handleG, plate(['size = 70', '占 1 个字节'], 2.3, LI, GOLD), 1.2, 0, 0);
  const XFP = 1.95;
  const filterG = put(group, plate(['filter 是空指针', '没配 → 不问，直接读'], 3.5, LI, INK), XFP, FT, ZI1);

  // ── 数据表前面：当前这一条的三个数（一排）；下面 key_ 和 target 上下对齐成两条，右边是比较结果
  const VARS = [
    [['shared = 0', '不沿用上一个键'], ['non_shared = 12', '新增 kiwi + 8 字节'], ['value_length = 1', '值占 1 字节："2"']],
    [['shared = 0', '不沿用上一个键'], ['non_shared = 12', '新增 leek + 8 字节'], ['value_length = 1', '值占 1 字节："8"']],
    [['shared = 2', '沿用前 2 字节 le'], ['non_shared = 11', '新增 mon + 8 字节'], ['value_length = 1', '值占 1 字节："4"']],
  ];
  const SLOT3 = [[-8.6, 2.4], [-5.6, 3.4], [-2.15, 3.3]], SLOTS = [[-8.1, 3.4], [-4.8, 3.0], [-1.8, 2.8]];   // [中心, 宽]
  const row3 = (texts, col, slots) => {
    const g = new THREE.Group();
    slots.forEach(([x, w], j) => put(g, plate(texts[j], w, 1.0, col), x - XdC, 0, 0));
    return g;
  };
  const varG = put(group, new THREE.Group(), XdC, FT, ZV);
  const varSets = VARS.map((v) => put(varG, row3(v, CALL2, SLOT3), 0, 0, 0));
  const saveG = put(group, row3([['user_key = lemon', '去掉末尾 8 字节'], ['sequence = 60', '序号：高 7 字节'], ['type = 1', '类型：1 是普通值']], GOLD, SLOTS), XdC, FT, ZV);
  const XSTRIP = -7.4, UW = 2.0, QW = 1.6;   // 一条的中心；键那一段、序号那一段的宽（两条对齐）
  const tab = (g, text, col) => put(g, plate(text, TABW, SD, col, { h: 0.12 }), SX0 + TABW / 2 - XSTRIP, 0, 0);
  const keyG = put(group, new THREE.Group(), XSTRIP, FT, ZKEY);
  tab(keyG, 'key_', CALL);
  const KEYV = {
    empty: [['（空）', UW + QW, LGREY]],
    kiwi: [['kiwi', UW, PAPER], ['序号 52', QW, LGREY]],
    leek: [['leek', UW, PAPER], ['序号 47', QW, LGREY]],
    le: [['le', 0.8, GOLD], ['ek · 序号 47', UW + QW - 0.8, LGREY, { opt: { opacity: 0.45 }, ink: DGREY }]],
    lemon: [['le', 0.8, GOLD], ['mon', UW - 0.8, PAPER], ['序号 60', QW, LGREY]],
  };
  const keyVar = {};
  for (const k of Object.keys(KEYV)) strip(keyVar[k] = put(keyG, new THREE.Group(), 0, 0, 0), XSTRIP, 0, KEYV[k]);
  const tgtG = put(group, new THREE.Group(), XSTRIP, FT, ZTG);
  tab(tgtG, 'target', DGREY);
  strip(tgtG, XSTRIP, 0, [['lemon', UW, PAPER], ['序号 103', QW, LGREY]]);
  const valG = put(group, plate('value = "4" · 找到了', TABW + UW + QW + 0.05, SD, GOLD, { h: 0.12 }), XSTRIP, FT, ZKEY);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   idx 索引表（连同磁盘上索引块的灰底座、它的偏移标签）   rp 索引表的重启点那一行   offs 磁盘上各块的标签换成带偏移和大小的
  //   card 'park' | 索引列号   target 卡片：停在表头前 / 某一列索引前
  //   left / right / mid ['i' | 'd', 重启点号]   二分的三个变量，贴在哪张表的哪个重启点上
  //   cmp 索引列号   哪条分隔键正在被比较（橙框）        verdict   结果牌的字（VERD 的键）
  //   it / bit 列号  iiter / block_iter 指着哪一条       gv   索引那一条的值（偏移、大小）加橙框
  //   handle BlockHandle 两格   lit 磁盘上数据块 2 的标签亮起（要读 / 正在读）   filter 过滤块的空位和那一问
  //   cache 块缓存   lookup 查块缓存的结果牌   nocache 没放进块缓存的结果牌
  //   mem 数据块 2 到了内存（纸垫；磁盘上那一块垫上灰底座）   tail 刚读进来时带着的 5 字节尾巴   read 读文件的橙箭头
  //   blk 包成了 Block（标题牌、灰箭头）   rows 展开成一列一条记录   drp 数据块的重启点那一行
  //   vars 0..2 当前记录的三个数   key 'empty' | 'kiwi' | 'leek' | 'le' | 'lemon'  key_ 的内容   tgt 数据表前的 target 那一条
  //   save SaveValue 拆出的三项   val 取出的值
  const MOVERS = ['cd', 'vd', 'gk', 'tl', 'tr', 'tm', 'it', 'bt'];
  const FLAGS = ['idx', 'rp', 'offs', 'gv', 'handle', 'lit', 'filter', 'cache', 'lookup', 'nocache', 'mem', 'tail', 'read', 'blk', 'rows', 'drp', 'tgt', 'save', 'val'];
  const colX = (t, c) => (t === 'd' ? dX(c) : iX(c)), XPARK = XLi + 0.2;
  function pose(s) {
    const n = {}, mv = (k, p) => { n[k + 's'] = p ? 1 : 0; [n[k + 'x'], n[k + 'z']] = p || [0, 0]; };
    const cardAt = s.card === 'park' ? [XPARK, ZI1] : s.card != null ? [iX(s.card), ZI1] : null;
    mv('cd', cardAt);
    mv('vd', s.verdict && (VERD[s.verdict][1] ? [XVD, ZVD] : [(cardAt || [XPARK])[0] - 2.5, ZI1]));
    mv('gk', s.cmp != null && [iX(s.cmp), 0]);
    [['tl', s.left, -1], ['tr', s.right, 1], ['tm', s.mid, 0]].forEach(([k, v, slot]) => mv(k, v && [colX(...v) + slot * 0.62, 0]));
    mv('it', s.it != null && [iX(s.it), 0]);
    mv('bt', s.bit != null && [dX(s.bit), 0]);
    for (const k of FLAGS) n[k] = s[k] ? 1 : 0;
    n.slab = s.mem && !s.rows ? 1 : 0;
    n.vr = s.vars != null ? 1 : 0; n.ky = s.key ? 1 : 0;
    return { n, d: { verdict: s.verdict, vars: s.vars, key: s.key } };
  }
  function apply({ n, d }) {
    cardG.position.set(n.cdx, FT, n.cdz); vis(cardG, n.cds);
    verdG.position.set(n.vdx, FT, n.vdz); vis(verdG, n.vds);
    for (const k of Object.keys(verds)) verds[k].visible = d.verdict === k;
    [['gk', frameK], ['tl', tagL], ['tr', tagR], ['tm', tagM], ['it', itG], ['bt', btG]].forEach(([k, g]) => { g.position.x = n[k + 'x']; vis(g, n[k + 's']); });
    vis(idxG, n.idx); vis(ixBase, n.idx); vis(ixLab, n.idx); ixG.position.y = PL * n.idx; vis(rpG, n.rp);
    nameLabs.forEach((g) => vis(g, 1 - n.offs)); offLabs.forEach((g) => vis(g, n.offs));
    vis(frameV, n.gv); vis(handleG, n.handle); vis(litG, n.lit); vis(filterG, n.filter); vis(filterBox, n.filter); vis(filterLab, n.filter);
    vis(cacheG, n.cache); vis(lookupG, n.lookup); vis(nocacheG, n.nocache);
    vis(matG, n.mem); vis(b2Base, n.mem); b2G.position.y = PL * n.mem; vis(slabG, n.slab); vis(tailG, n.tail); vis(readA, n.read);
    vis(ttlG, n.blk); vis(dArrow, n.blk); vis(rowsG, n.rows); vis(drpG, n.drp);
    vis(varG, n.vr); varSets.forEach((g, i) => { g.visible = d.vars === i; });
    vis(keyG, n.ky); for (const k of Object.keys(keyVar)) keyVar[k].visible = d.key === k;
    vis(tgtG, n.tgt); vis(saveG, n.save); vis(valG, n.val);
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

  // ── 镜头：每一步框住正在看的那一块 [x0, z0, x1, z1, 高]
  const V_FILE = [-10, -5.5, 10, -2.3, 1.2], V_OPEN = [0, -5.5, 10, 2.7], V_IDX = [0, -2.6, 10, 4.3, 1.0];
  const V_HANDLE = [-2.6, -5.5, 10, 4.3], V_FILTER = [0, -5.5, 10, 4.3], V_CACHE = [-10, 2.8, -0.2, 5.3, 1.0];
  const V_READ = [-10, -5.5, 1, 5.2], V_ROWS = [-10, -2.6, -0.2, 2.9, 1.0], V_DATA = [-10, -2.6, -0.2, 5.5, 1.0];

  // ── 小步骤。标注的锚点正好落在所说的东西上（页面把编号圆点画在它右上方）
  const YC = MT + CH + 0.02, YP = FT + 0.1;                              // 格子顶面、地上牌子的顶面
  const blockTop = (i, dx) => [bx(i) + dx, TY + BH + 0.05, ZK + 0.5];   // 磁盘上数据块的顶面，两个键之间
  const tagAt = (t, c, slot) => [colX(t, c) + slot * 0.62, MT + 0.12, ZT - TL / 2];
  const sepAt = (c) => [iX(c), YC, IK], rpAt = (t, c) => [colX(t, c), YC, ZR];
  const verdAt = (c) => [iX(c) - 2.5, YP, ZI1], ringAt = (t, c) => [colX(t, c) + (t === 'd' ? 0.45 : 0), MT + 0.12, ZT - 0.5];
  const dVerd = [XVD, YP, ZVD], var3 = (slots, j) => [slots[j][0], YP, ZV];
  const keyAt = (dx) => [SX0 + TABW + 0.05 + dx, FT + 0.14, ZKEY], tgtAt = (dx) => [SX0 + TABW + 0.05 + dx, FT + 0.14, ZTG];
  const I = (c) => ['i', c], Dd = (c) => ['d', c];
  const IDX = { idx: 1, rp: 1 };                                             // 索引表和它的重启点
  const GOT = { ...IDX, it: 2, handle: 1, offs: 1 };                        // 索引查完：迭代器停在 2 号，手里有 BlockHandle
  const IN = { ...IDX, it: 2, offs: 1, mem: 1, blk: 1, rows: 1 };           // 数据块 2 在内存里、展开了
  const SEEK = { ...IN, drp: 1, tgt: 1 };                                   // 在数据块里查找
  const steps = [
    { title: '表文件的布局', view: V_FILE,
      text: '表文件是内存表写满后刷到磁盘上的、不再修改的有序文件。000036.ldb 从头到尾依次是：4 个数据块（键值按键排好序），元索引块，索引块，最后是固定 48 字节的文件尾。画面上从左到右就是文件里从前到后。',
      code: ['doc/table_format.md', 4, 15],
      state: {},
      notes: [
        { at: blockTop(0, 0.36), title: '数据块', text: '里面的键值按键排序。默认攒够约 4KB 封一块（可调），往往上百条；演示里每 3–4 条就封一块，字节数按不压缩算。' },
        { at: [XI, TY + BH + 0.05, ZK + 0.45], title: '索引块', text: '记着每个数据块管哪一段键、在文件的哪个位置。找一个键，先查它。' },
        { at: [XFT, TY + BH + 0.05, ZK + 0.45], title: '文件尾 48 字节', text: '位置固定在文件最末尾，记着元索引块和索引块各在哪，以一个魔数结尾。打开文件时先读它。' },
      ] },
    { title: '索引块已经在内存里', view: V_OPEN,
      text: '000036.ldb 是为这次读现开的。打开时先读文件尾，再按它记的位置（偏移 279、大小 83）把索引块读进内存，之后一直留着；数据块一块都还没读。索引里每个数据块占一条：一个分隔键，加上那一块在文件里的偏移和大小。',
      code: ['table/table.cc', 61, 71],
      state: { idx: 1 },
      notes: [
        { at: [XARI, MT + 0.2, -1.9], title: '内存里有一份', text: '灰色底座加灰箭头的意思是：磁盘上这一块在内存里有一份，就是箭头指着的这张表。' },
        { at: sepAt(1), title: '分隔键', text: '索引里代表一个数据块的键：不小于这一块里所有的键，又小于下一块的第一个键。写文件时尽量挑短的：grape 和 kiwi 之间挑了 h；挑不出来就照用这一块的最后一个键，比如 cherry。' },
        { at: sepAt(3), title: '最后一块的 n', text: '最后一块后面没有下一块，就拿它的最后一个键 melon，把第一个字母加一，得到 n。' },
      ] },
    { title: '要找的键；查找分两段', view: V_IDX,
      text: 'Table::InternalGet 先查索引块。要找的键是 lemon 加上序号 103：序号是每条写入领到的先后编号，103 是这次读开始时最新的那个。在索引块上建一个迭代器 iiter，调 Seek，目标是第一条“分隔键不小于 lemon”的索引。Seek 分两段做：先用二分定一个起点，再从起点一条条往后比。',
      code: ['table/table.cc', 218, 219],
      state: { idx: 1, card: 'park' },
      notes: [
        { at: [XPARK, FT + 0.12, ZI1 - 0.2], title: '要找的键', text: 'InternalGet 里叫 k，传进 Seek 后叫 target。比较时先比键；键相同再比序号，序号大的排前面。' },
      ] },
    { title: '重启点；left 和 right', view: V_IDX,
      text: '二分是在“重启点”上做的。重启点是块里可以直接跳过去读的位置：那一条保证存着完整的键，块尾有一张表记着每个重启点在哪。索引块写的时候把间隔定成 1，每条都是重启点，二分能直接落到任何一条上；数据块默认每 16 条才一个，中间的条目省掉和上一个键相同的开头，省地方，代价是要从重启点起顺着读。第一段要找的是最后一个“键小于 lemon”的重启点，两头从 left = 0、right = 3 开始。',
      code: ['table/block.cc', 166, 169],
      state: { ...IDX, card: 'park', left: I(0), right: I(3) },
      notes: [
        { at: rpAt('i', 1), title: '重启点', text: '块尾那张表里的一项。这里把每一项摆在它指向的那一条后面。' },
        { at: tagAt('i', 0, -1), title: 'left', text: '二分的左头，记的是重启点的编号。' },
        { at: tagAt('i', 3, 1), title: 'right', text: '二分的右头。' },
      ] },
    { title: '二分：先看中间的 lj', view: V_IDX,
      text: 'mid = (left + right + 1) / 2 = 2。按 2 号重启点记的位置，直接解出那一条的键：lj。拿它和 lemon 比：第一个字母相同，第二个字母 j 排在 e 后面，所以 lj 不小于 lemon。键不同，就用不着比序号。',
      code: ['table/block.cc', 188, 200],
      state: { ...IDX, card: 2, left: I(0), right: I(3), mid: I(2), cmp: 2, verdict: 'imid2' },
      notes: [
        { at: tagAt('i', 2, 0), title: 'mid = 2', text: '这一轮要看的重启点。加 1 再除以 2 是往上取整，保证范围每轮都缩小。' },
        { at: verdAt(2), title: '比的是这两个', text: '橙框里的 lj 和 target 卡片上的 lemon。' },
      ] },
    { title: '不小于：right 收到 1', view: V_IDX,
      text: '2 号的键不小于 lemon，它不是要找的“键小于 lemon 的重启点”，它右边的更不是，于是 right = mid − 1 = 1。候选还剩 0 号和 1 号。',
      code: ['table/block.cc', 204, 208],
      state: { ...IDX, card: 2, left: I(0), right: I(1) },
      notes: [{ at: tagAt('i', 1, 1), title: 'right = 1', text: '从 3 号挪到 1 号：2 号、3 号被排除了。' }] },
    { title: '再看中间：h', view: V_IDX,
      text: '现在 left = 0、right = 1，mid = (0 + 1 + 1) / 2 = 1。1 号重启点那一条的键是 h。h 排在 lemon 前面，更小。',
      code: ['table/block.cc', 189, 200],
      state: { ...IDX, card: 1, left: I(0), right: I(1), mid: I(1), cmp: 1, verdict: 'imid1' },
      notes: [
        { at: tagAt('i', 1, 0), title: 'mid = 1', text: '和 right 落在同一个重启点上。' },
        { at: verdAt(1), title: '比的是这两个', text: '橙框里的 h 和 target 卡片上的 lemon。' },
      ] },
    { title: '更小：left 跟到 1', view: V_IDX,
      text: '1 号的键小于 lemon，它左边的就不用看了，left = mid = 1。left 和 right 碰到一起，第一段结束：1 号是最后一个键小于 lemon 的重启点，要找的那一条就在它后面。',
      code: ['table/block.cc', 200, 203],
      state: { ...IDX, card: 1, left: I(1), right: I(1) },
      notes: [{ at: tagAt('i', 1, -1), title: 'left = right = 1', text: '4 条索引比了 2 次。真实的文件有几百条索引，二分省下的就多了。' }] },
    { title: '第二段：从 1 号起顺着比', view: V_IDX,
      text: 'SeekToRestartPoint(1) 把迭代器放到 1 号重启点，然后一条条往后解码、比较，找第一条不小于 lemon 的。第一条就是刚才比过的 h：二分只负责定起点，到这里要重新解一遍、再比一遍。h 小于 lemon，继续看下一条。',
      code: ['table/block.cc', 216, 226],
      state: { ...IDX, card: 1, it: 1, cmp: 1, verdict: 'ilin1' },
      notes: [
        { at: ringAt('i', 1), title: '迭代器 iiter', text: '橙色围边套住哪一条，迭代器此刻就指着哪一条。' },
        { at: verdAt(1), title: '又比了一次', text: '和二分时是同一次比较，结果一样。' },
      ] },
    { title: '下一条 lj：停', view: V_IDX,
      text: 'ParseNextKey 解出下一条，键是 lj。lj 不小于 lemon，Seek 返回，迭代器停在 2 号这一条上：这就是第一条分隔键不小于 lemon 的索引。数据块 1 里的键都不超过 h，数据块 2 里的键都不超过 lj，所以 lemon 如果在这个文件里，就在数据块 2 里。',
      code: ['table/block.cc', 220, 227],
      state: { ...IDX, card: 2, it: 2, cmp: 2, verdict: 'ilin2' },
      notes: [
        { at: ringAt('i', 2), title: 'iiter 停在这', text: '程序此刻并不知道数据块 2 里有没有 lemon，只知道别的块里没有。' },
      ] },
    { title: '这一条的值：块的位置', view: V_HANDLE,
      text: '迭代器的值 iiter->value() 是一小段字节，编码着一个 BlockHandle：偏移和大小两个数。偏移 127、大小 70 的意思是：数据块 2 从文件的偏移 127 开始，长 70 个字节。接下来就凭这两个数去取这一块。两个数都是变长整数：小于 128 的只占 1 个字节，大了就多占。',
      code: ['table/table.cc', 220, 221],
      state: { ...GOT, gv: 1, lit: 1 },
      notes: [
        { at: [iX(2) - 1.2, YP, ZI1], title: '去哪读、读多少', text: '编码一共 2 个字节：7f 46。3 号那一条的偏移 202 就要占 2 个字节。真正解码在稍后的 BlockReader 里。' },
        { at: [bx(2) + 0.05, TY + 0.1, ZLB], title: '指的是这一段', text: '文件里从偏移 127 起的 70 个字节。各块的标签现在都写上了偏移和大小，和索引表里的数一一对应。' },
      ] },
    { title: '过滤块：没配，跳过', view: V_FILTER,
      text: '这个库没配过滤策略（默认就没有），rep_->filter 是空指针，这一段判断直接落到 else。如果配了（比如布隆过滤器），文件里会多一个过滤块，这里先问它“这一块里可能有 lemon 吗”；它说没有，就不用去读数据块了。',
      code: ['table/table.cc', 222, 227],
      state: { ...GOT, filter: 1 },
      notes: [
        { at: [XF, TY + BH + 0.05, ZK], title: '过滤块的位置', text: '半透明 = 这个文件里没有。配了过滤策略才有，夹在数据块和元索引块之间；元索引块就是用来记它在哪的，现在是空的，只有 8 个字节。' },
        { at: [XFP, YP, ZI1], title: '不问，直接读', text: '没有过滤器，就只能把这一块取出来再看。' },
      ] },
    { title: '先查块缓存：没有', view: V_CACHE,
      text: 'BlockReader 先把偏移 127、大小 70 解出来，再去块缓存里找。块缓存缓存的是读出来的数据块，所有表文件共用，默认 8MB（缓存“打开的表文件”的是另一个，叫表缓存）。找的时候用“缓存号 + 块的偏移”当键：缓存号是打开这个表文件时向块缓存领的一个编号，用来区分不同文件的块。000036.ldb 是刚打开的，它的块还没进过缓存，没找到。',
      code: ['table/table.cc', 160, 173],
      state: { ...GOT, lit: 1, cache: 1, lookup: 1 },
      notes: [
        { at: [XCA, FT + 0.25, ZCA], title: '块缓存', text: '半透明 = 里面没有这个文件的块。你不配它，库也会自己建一个 8MB 的。' },
        { at: [XCP, YP, ZCA], title: '没找到', text: '找到的话直接拿来用，不用再向文件要。' },
      ] },
    { title: '向文件要这一块', view: V_READ,
      text: 'ReadBlock 向文件要 70 + 5 个字节：70 是块本身，5 是每个块后面都跟着的尾巴（1 字节压缩类型 + 4 字节校验和）。读选项要求时才核对校验和，默认不核对。演示里按没压缩算，类型是 0。文件打开以后，查 lemon 向文件要数据就这一次。',
      code: ['table/format.cc', 77, 80],
      state: { ...GOT, lit: 1, cache: 1, mem: 1, tail: 1, read: 1 },
      notes: [
        { at: [(READ[0][0] + READ[1][0]) / 2, (READ[0][1] + READ[1][1]) / 2, (READ[0][2] + READ[1][2]) / 2], title: '要 75 个字节', text: '从偏移 127 起，一次拿到手。' },
        { at: [-5.2, MT + 0.32, 0.5], title: '块本身', text: '70 个字节，就是 BlockHandle 里的那个大小。' },
        { at: [-1.3, MT + 0.26, 0.5], title: '5 字节的尾巴', text: '这一块压没压缩，以及校验和。磁盘上每个块后面那片深色薄片就是它。' },
      ] },
    { title: '包成 Block；没进块缓存', view: V_READ,
      text: '类型是“没压缩”，这 70 个字节直接能用，尾巴不要了。按默认情况（64 位的 Linux、macOS 上，表文件用内存映射打开），拿到的就是映射出来的那段内存，ReadBlock 没有另外分配，于是标成 cachable = false：再放进块缓存，同一份数据就存了两遍。BlockReader 把它包成一个 Block 对象，这次不放进块缓存。要是这一块压缩过（解压要另外分配内存），或者文件不是映射读的，才会放进去，下次省一次读。',
      code: ['table/format.cc', 102, 111],
      state: { ...IDX, it: 2, offs: 1, cache: 1, nocache: 1, mem: 1, blk: 1 },
      notes: [
        { at: [XLd, YC, ZT - 0.55], title: '数据块 2 在内存里', text: '磁盘上那一块也垫上了灰色底座。' },
        { at: [XCP, YP, ZCA], title: '不放进块缓存', text: '放不放看两件事：这段内存是不是 ReadBlock 自己分配的，以及读选项里的 fill_cache（默认是放）。' },
        { at: [XCA, FT + 0.25, ZCA], title: '块缓存没变', text: '里面还是没有 000036.ldb 的块。' },
      ] },
    { title: '这一块里面长什么样', view: V_ROWS,
      text: '数据块 2 里是 4 条记录，一列一条。每条依次是三样：三个数，键里新增的那部分，值。三个数是 shared（和上一个键开头相同、没再存的字节数，表里写“共用”）、non_shared（这一条自己存了几个字节的键，“新增”）、value_length（“值长”）。存下来的键后面都带着 8 个字节的序号和类型，所以 kiwi 是 4 + 8 = 12。相邻的键开头相同的部分只存一次：lemon 那一列共用 2，只存了 mon。',
      code: ['table/block_builder.cc', 16, 22],
      state: { ...IN },
      notes: [
        { at: [XCHIP, YC, ROWZ[0]], title: '文件里的先后', text: '1、2、3 是每条记录里这三样在文件里从前到后的顺序；一条记录写完，紧接着就是下一条（右边那一列）。' },
        { at: [dX(2) - 0.6, YC, ROWZ[0]], title: '共用 2', text: 'lemon 和上一个键 leek 开头的 le 相同，这 2 个字节没再存。' },
        { at: [dX(0), YC, ROWZ[1]], title: '键里新增的部分', text: 'kiwi 前面没有键可以沿用，整个键都存着，后面跟 8 字节的序号（52）和类型。' },
      ] },
    { title: '在这一块里 Seek', view: V_DATA,
      text: '在这一块上再建一个迭代器 block_iter，同样 Seek(target)，跑的是和索引块同一段代码，也分两段。数据块默认每 16 条放一个重启点，这一块只有 4 条，重启点只有 0 号一个：left = right = 0，没什么可二分的，第二段就从 0 号开始。key_ 是迭代器手里拼出来的当前键，此刻还是空的。',
      code: ['table/block.cc', 165, 169],
      state: { ...SEEK, left: Dd(0), right: Dd(0), key: 'empty' },
      notes: [
        { at: rpAt('d', 0), title: '只有一个重启点', text: '只有重启点保证存着完整的键（别的条目要是和上一个键开头不同，也会是完整的）。真实的一块有上百条、好几个重启点：先二分跳到附近，再顺着解码十来条。' },
        { at: keyAt(1.8), title: 'key_', text: '块里的键省掉了开头，单看一条拼不出完整的键，所以迭代器要自己攒着。' },
        { at: tgtAt(1.8), title: 'target', text: '还是那个要找的键：lemon，序号 103。和 key_ 上下对齐，方便比。' },
      ] },
    { title: '第 1 条：解出 kiwi', view: V_DATA,
      text: 'ParseNextKey 读第 1 条开头的三个数：0、12、1。shared = 0，不沿用上一个键；把这一条自己存的 12 个字节接进 key_：kiwi 加上 8 字节的序号和类型（序号 52）。再往后的 1 个字节是它的值。',
      code: ['table/block.cc', 262, 271],
      state: { ...SEEK, bit: 0, vars: 0, key: 'kiwi' },
      notes: [
        { at: ringAt('d', 0), title: 'block_iter', text: '数据块上的迭代器，现在指着第 1 条。' },
        { at: var3(SLOT3, 1), title: '解出的三个数', text: '代码里的三个局部变量，就是这一列最上面三格里的数。' },
        { at: keyAt(1.0), title: 'key_ = kiwi', text: '拼出来的完整键和它的序号。' },
      ] },
    { title: 'kiwi 对 lemon：小于', view: V_DATA,
      text: '拿拼出来的 key_ 和 target 比（比的是完整的键，不是文件里存的那一小段）：kiwi 排在 lemon 前面，小于。循环继续，去解下一条。',
      code: ['table/block.cc', 220, 226],
      state: { ...SEEK, bit: 0, key: 'kiwi', verdict: 'd0' },
      notes: [{ at: dVerd, title: '比较结果', text: '上面一条是 key_，下面一条是 target。键不同，用不着看序号。' }] },
    { title: '第 2 条：leek，照样', view: V_DATA,
      text: '第 2 条照此办理。三个数是 0、12、1：leek 和上一个键 kiwi 第一个字母就不同，整个键照存。key_ 换成 leek（序号 47），和 lemon 比：前两个字母相同，第三个字母 e 排在 m 前面，小于，再往后。',
      code: ['table/block.cc', 220, 226],
      state: { ...SEEK, bit: 1, vars: 1, key: 'leek', verdict: 'd1' },
      notes: [
        { at: ringAt('d', 1), title: '往后挪了一条', text: '每解一条，block_iter 往后走一条，key_ 换成新的键。' },
      ] },
    { title: '第 3 条：只留下 le', view: V_DATA,
      text: '这一条开头的三个数是 2、11、1。shared = 2 的意思是：它的键和上一个键 leek 开头 2 个字节相同，文件里就没再存这 2 个字节。所以先把 key_ 截短，只留前 2 个字节：le。',
      code: ['table/block.cc', 263, 269],
      state: { ...SEEK, bit: 2, vars: 2, key: 'le' },
      notes: [
        { at: var3(SLOT3, 0), title: 'shared = 2', text: '写文件时算出来的：这个键和前一个键从头数有几个字节一样。' },
        { at: keyAt(0.4), title: '留下的前缀', text: '金色 = 沿用上一个键的部分，定下来了。key_ 原来是 leek，后面的 ek 和序号被截掉（半透明）。' },
        { at: [dX(2), YC, ROWZ[1]], title: '文件里存的', text: '这一列就是磁盘上的样子：没有 le，只有 2、11、1、mon……' },
      ] },
    { title: '接上 mon，拼出 lemon', view: V_DATA,
      text: '再把这一条自己存的 11 个字节接到后面：mon 加上 8 字节的序号和类型。key_ = lemon，序号 60；紧跟着的 1 个字节是它的值。相邻的键越像，省下的越多；代价是要从重启点开始一条条拼，没法从中间直接读。',
      code: ['table/block.cc', 268, 271],
      state: { ...SEEK, bit: 2, vars: 2, key: 'lemon' },
      notes: [
        { at: keyAt(1.4), title: '接上的部分', text: '金色的 le 是沿用的，mon 和序号 60 是这一条自己存的。' },
        { at: var3(SLOT3, 1), title: 'non_shared = 11', text: 'mon 3 个字节，加序号和类型 8 个字节。' },
      ] },
    { title: 'lemon·60 对 lemon·103：停', view: V_DATA,
      text: '比较：键相同，这回要比序号。规矩是同一个键序号大的排前面，也就是新的在前。target 带的是 103，这一条是 60，所以 target 排在前、这一条排在后：key_ 不小于 target。Seek 返回，迭代器停在这一条上。',
      code: ['table/block.cc', 224, 226],
      state: { ...SEEK, bit: 2, key: 'lemon', verdict: 'd2' },
      notes: [
        { at: dVerd, title: '不小于，停', text: '两条上下对着看：键都是 lemon，序号一个 60、一个 103。' },
        { at: tgtAt(UW + 0.8), title: '为什么带 103', text: '同一个键有新旧几条时，新的排前面。target 带着这次读能看到的最新序号 103，就排在所有序号不超过 103 的 lemon 前面；往后碰到的第一条，就是其中最新的那条。这一块里 lemon 只有序号 60 这一条。' },
      ] },
    { title: '交给 SaveValue 取值', view: V_DATA,
      text: 'InternalGet 把停下的这一条交给回调 SaveValue。Seek 只保证“不小于”，停下的未必是要找的键，所以再核对一次：把键拆成用户键 lemon、序号 60、类型 1。用户键和要找的相同；类型 1 是普通值（0 是删除标记），于是把值 "4" 拷出来，状态记成“找到了”，一路交回给 Get。',
      code: ['db/version_set.cc', 262, 275],
      state: { ...SEEK, bit: 2, save: 1, verdict: 'save', val: 1 },
      notes: [
        { at: var3(SLOTS, 0), title: '拆开内部键', text: '末尾 8 个字节是序号和类型，去掉它们剩下的才是用户写进来的键。' },
        { at: var3(SLOTS, 2), title: '类型是 1', text: '删除在文件里也是一条记录，类型为 0；碰到它就回答“已删除”。' },
        { at: [XSTRIP, FT + 0.14, ZKEY], title: '取出值', text: '按 value_length 读出键后面的 1 个字节："4"。Get("lemon") 到此结束。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.5,
    title: '000036.ldb 里找 lemon',
    intro: '这是 Get("lemon") 的后半段：内存表里没有；磁盘第 0 层先读了较新的 000039.ldb，里面也没有，这才轮到较旧的 000036.ldb（键范围 apple … melon）。这里演在这一个文件里怎么找，找到的值交回给 Get。文件里 13 个键分在 4 个数据块里：为了画得下，演示里每 3–4 条就封一块（默认是攒够约 4KB）。颜色：橙色 = 这一步正在读的位置和变量；金色 = 已经确定、不再变的数；墨色牌子 = 一次比较或判断的结果；灰色底座和灰箭头 = 这一块在内存里有一份；半透明 = 不存在或被丢掉的。',
    steps, set,
  };
}
