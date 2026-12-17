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
