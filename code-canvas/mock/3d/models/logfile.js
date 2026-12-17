// 日志文件（预写日志，如 000005.log）
//
// 比喻：一条带刻度的轨道，记录从左往右一段接一段地排上去，只往末尾接，不回头改。
//
// 部件 → 源码
//   暗色轨道        文件本身；空轨道 = 刚创建的空文件
//   竖隔板 + 前沿刻线  块边界，每 kBlockSize = 32768 字节一块（db/log_format.h:27；doc/log_format.md:3）
//   一小段 = 深色头 + 浅色身子
//                   一条物理记录：7 字节的头（校验和 4 + 长度 2 + 类型 1，db/log_format.h:29-30；
//                   db/log_writer.cc:87-95 填头）后面跟数据（log_writer.cc:98-100 先写头再写数据）
//   同色的两段被隔板隔开
//                   一条记录跨了块边界，被切成 FIRST / LAST 两片，每片各带自己的头
//                   （db/log_writer.cc:44-76；doc/log_format.md:36-40）
//   相邻记录深浅交替   只为分清"哪几片属于同一条记录"
//
// 切片位置不是摆出来的：下面 layout() 照 Writer::AddRecord（log_writer.cc:44-76）的循环算。
// 比例是示意：头只有 7 字节，按真比例看不见，这里画宽了；一条记录也画得比常见的大。
//
// 状态：{ records: 0..8 } 文件里已有几条记录（默认 4）。0 = 只有空轨道。增加时新的一段从末尾向右长出来。
export const demo = [{ records: 0 }, { records: 4 }, { records: 5 }, { records: 8 }];

const U = 0.01;          // 版面单位
const BLOCK = 160;       // 一块的长度（↔ kBlockSize）
const HDR = 10;          // 头的长度（↔ kHeaderSize）
const PAYLOAD = [42, 55, 60, 45, 30, 50, 38, 45]; // 8 条记录各自的数据长度
const BLOCKS = 3;

// 照 Writer::AddRecord 的循环把每条记录切成片：[{ s 起点, e 终点 }]
function layout() {
  let off = 0;
  return PAYLOAD.map((len) => {
    const frags = [];
    let left = len;
    do {
      const leftover = BLOCK - (off % BLOCK);
      if (leftover < HDR) off += leftover;            // 块尾放不下一个头：补零，换下一块
      const avail = BLOCK - (off % BLOCK) - HDR;
      const n = Math.min(left, avail);
      frags.push({ s: off, e: off + HDR + n });
      off += HDR + n;
      left -= n;
    } while (left > 0);
    return frags;
  });
}

export default function logfile(K, { w, d, color, label }) {
  const group = new K.THREE.Group();
  const baseH = 0.12, bedH = 0.08, gap = 0.02;
  const len = BLOCKS * BLOCK * U, x0 = -len / 2;
  const bedD = 0.44, bedZ = -d / 2 + 0.03 + bedD / 2;       // 轨道靠后
  const frontD = 0.55, frontZ = d / 2 - frontD / 2;         // 前沿：名字、刻度、站位
  const dark = K.shade(color, 0.45), head = K.shade(color, 0.62);
  const body = [color, K.shade(color, 1.45)];

  group.add(K.box(w, baseH, d, K.shade(color, 0.86), 0.08));
  group.add(K.at(K.box(len + 0.06, bedH, bedD, dark, 0.03), 0, baseH, bedZ));

  // 块边界：轨道上的竖隔板，中间两道再延伸成前沿上的刻线
  for (let b = 0; b <= BLOCKS; b++) {
    const x = x0 + b * BLOCK * U;
    group.add(K.at(K.box(0.03, 0.5, bedD + 0.04, '#868e96', 0.01), x, baseH, bedZ));
    if (b > 0 && b < BLOCKS) group.add(K.at(K.box(0.03, 0.02, frontD - 0.06, '#868e96', 0.01), x, baseH, frontZ));
  }

  // 记录：每条一个组，原点在它的左端，出现时沿 x 从 0 长到 1
  const top = baseH + bedH;
  const recs = layout().map((frags, i) => {
    const g = new K.THREE.Group(), s0 = frags[0].s;
    g.position.set(x0 + s0 * U, top, bedZ);
    for (const f of frags) {
      const a = (f.s - s0) * U + gap, h = (f.s - s0 + HDR) * U, e = (f.e - s0) * U - gap;
      g.add(K.at(K.box(h - a, 0.36, bedD - 0.06, head, 0.02), (a + h) / 2, 0, 0));
      g.add(K.at(K.box(e - h, 0.26, bedD - 0.1, body[i % 2], 0.02), (h + e) / 2, 0, 0));
    }
    group.add(g);
    return g;
  });

  const ink = K.inkOn(color), cell = BLOCK * U, fy = baseH + 0.012;
  if (label) group.add(K.at(K.silk(label, cell - 0.04, frontD, { ink }), x0 + cell / 2, fy, frontZ));
  group.add(K.at(K.silk('每块 32KB', cell - 0.3, 0.42, { ink, bold: false }), x0 + cell * 1.5, fy, frontZ));

  const cur = recs.map(() => 0);
  const show = (i, k) => { cur[i] = k; recs[i].visible = k > 0.001; recs[i].scale.x = Math.max(k, 0.001); };
  let gen = 0;
  show.all = (f) => recs.forEach((_, i) => show(i, f(i)));
  show.all(() => 0);

  return {
    group,
    top: baseH,
    stand: [x0 + cell * 2.5, d / 2 - 0.3],
    set(state, animate) {
      const v = state && state.records != null ? state.records : 4;
      const n = Math.max(0, Math.min(recs.length, Math.round(v)));
      const mine = ++gen, from = cur.slice(), to = (i) => (i < n ? 1 : 0);
      if (!animate) { show.all(to); return; }
      K.tween(450, (k) => { if (mine === gen) show.all((i) => from[i] + (to(i) - from[i]) * k); });
    },
  };
}
