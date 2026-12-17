// MemTable（mem_ / imm_ 共用）：一张按键有序的内存表，底层是跳表。
//
// 比喻：一排按键顺序并肩躺着的"记录条"，每条靠里的一端竖着一摞板块——摞几块就是这个节点有几层，
// 同一层的板块被一根横杆从表头串起来（高层的横杆跨过矮节点 = 查找时跳着走）。前面一条槽是内存用量。
//
// 部件 → 源码
//   白色记录条     一条编码好的记录（klen|key|tag|vlen|value），从 Arena 里分配   db/memtable.cc:76-99
//   条上的一摞方块  SkipList::Node 的 next_[]，每块一层；层数由 RandomHeight 定    db/skiplist.h:144-177, 240-249
//                  （每升一层概率 1/4：这里 12 个节点 = 9 个 1 层 + 2 个 2 层 + 1 个 3 层）
//   最左的深色高柱  head_，按 kMaxHeight 建；实心段 = max_height_ 已用到的层，       db/skiplist.h:100, 326-331, 344-357
//                  半透明段 = 还没用到的层（真实是 12 层，受高度上限只画了 4 层）
//   黑色横杆       每一层的链：head_ → 所有够高的节点；FindGreaterOrEqual 从最高层往下走 db/skiplist.h:260-281
//   新节点插在中间  Insert 按键找到位置再接入，不是追加在末尾                       db/skiplist.h:335-366
//   前面的槽 + 金牌 arena_.MemoryUsage() 对 write_buffer_size（默认 4MB）          db/memtable.cc:26, util/arena.h:33, include/leveldb/options.h:83, db/db_impl.cc:1354
//   灰罩 + 金色封条 imm_ = mem_：同一张表原样挪过去，从此只读                       db/db_impl.cc:1396
//
// 状态 { fill: 0..1, frozen: bool }，默认 { fill: 0.4, frozen: false }
//   fill    节点数 = round(fill × 12)，按键序从表头往右排；槽里的条同步变长，到 1 顶到 4MB 金牌并变金色
//   frozen  结构不变，罩上半透明灰壳、节点褪成灰色、壳上一道金封条和"只读"封签
export const demo = [
  { fill: 0, frozen: false },
  { fill: 0.4, frozen: false },
  { fill: 1, frozen: false },
  { fill: 1, frozen: true },
];

const N = 12;                                           // 画出来的节点槽位（按键序）
const HEIGHTS = [1, 1, 2, 1, 1, 3, 1, 1, 1, 2, 1, 1];   // 每个槽位节点的层数：9/2/1，约 3/4 是 1 层
const ORDER = [1, 9, 5, 7, 3, 2, 10, 0, 6, 11, 4, 8];   // 写入的先后：新键落在已有键之间
const HEAD_LEVELS = 4;                                  // 表头画出的层数（真实 kMaxHeight = 12）
const LEVELS = 3;                                       // 用到的最高层（要几根横杆）

export default function memtable(K, opts) {
  const { w, d, color, label, sub } = opts;
  const THREE = K.THREE, group = new THREE.Group();
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da';
  const BASE = 0.16, KEYH = 0.1, HL = 0.25, Y0 = BASE + KEYH;    // Y0：第 0 层板块的底
  const POST = 0.16, FIN = 0.44, PITCH = 0.225, GAP = 0.035;     // 板块的宽（x）、深（z），节点间距，层与层之间的缝
  const HEADX = -w / 2 + 0.18, X0 = HEADX + 0.25;                // 表头 / 第一个节点的 x
  const ZS0 = -d / 2 + 0.06, ZS1 = ZS0 + 0.76;                   // 记录条的前后两端
  const ZT = ZS0 + FIN / 2;                                      // 板块和横杆所在的 z（最靠里）
  const towerC = K.shade(color, 1.3), headC = K.shade(color, 0.5), barC = towerC;

  // 底板 + 名字
  group.add(K.box(w, BASE, d, color, 0.14));
  const ZL = (ZS1 + 0.44 + d / 2 - 0.06) / 2, LD = d / 2 - 0.06 - (ZS1 + 0.44);
  if (label) group.add(K.at(K.silk(label, 2.0, LD, { sub, ink: K.inkOn(color) }), w / 2 - 1.08, BASE + 0.012, ZL));

  // 表头 head_：底座 + 每层一块；实心 = 已用到的层，半透明 = 还没用到
  group.add(K.at(K.box(0.2, KEYH, FIN, headC, 0.02), HEADX, BASE, ZT));
  const headSolid = [], headGhost = [];
  for (let L = 0; L < HEAD_LEVELS; L++) {
    headSolid.push(K.at(K.box(0.2, HL - GAP, FIN, headC, 0.02), HEADX, Y0 + L * HL, ZT));
    headGhost.push(K.at(K.box(0.2, HL - GAP, FIN, headC, 0.02, { opacity: 0.4 }), HEADX, Y0 + L * HL, ZT));
    group.add(headSolid[L], headGhost[L]);
  }

  // 节点：一条记录 + 上面一摞 next_ 方块
  const nodes = [], towers = [];
  for (let i = 0; i < N; i++) {
    const g = new THREE.Group();
    g.add(K.at(K.box(0.17, KEYH, ZS1 - ZS0, PAPER, 0.02), 0, BASE, (ZS0 + ZS1) / 2));
    for (let L = 0; L < HEIGHTS[i]; L++) {
      const t = K.at(K.box(POST, HL - GAP, FIN, towerC, 0.02), 0, Y0 + L * HL, ZT);
      towers.push(t);
      g.add(t);
    }
    nodes.push(g);
    group.add(g);
  }

  // 每层一根横杆：从表头连到这一层最后一个节点
  const rails = [];
  for (let L = 0; L < LEVELS; L++) {
    const r = K.solid(new THREE.BoxGeometry(1, 0.06, 0.06), K.INK, { edges: false });
    r.position.set(HEADX, Y0 + (L + 0.5) * HL, ZT);
    rails.push(r);
    group.add(r);
  }

  // 内存用量槽：条的长度 = MemoryUsage / write_buffer_size，右端金牌是 4MB 的线
  const GZ = ZS1 + 0.2, GX0 = -w / 2 + 0.1, GX1 = w / 2 - 0.68, GLEN = GX1 - GX0 - 0.06;
  group.add(K.at(K.box(GX1 - GX0, 0.05, 0.2, K.shade(color, 0.5), 0.04), (GX0 + GX1) / 2, BASE, GZ));
  const bar = K.at(K.solid(new THREE.BoxGeometry(1, 0.07, 0.14), barC), 0, BASE + 0.05 + 0.035, GZ);
  group.add(bar);
  group.add(K.at(K.box(0.56, 0.12, 0.34, GOLD, 0.04), w / 2 - 0.38, BASE, GZ));
  group.add(K.at(K.silk('4MB', 0.56, 0.34, { ink: K.INK }), w / 2 - 0.38, BASE + 0.132, GZ));

  // 冻结：半透明灰壳罩住整串节点，再横跨一道"只读"封条
  const SH = Y0 + HEAD_LEVELS * HL + 0.05 - BASE, SZ0 = -d / 2 + 0.03, SZ1 = ZS1 + 0.04;
  const shell = K.at(K.box(w - 0.1, SH, SZ1 - SZ0, GREY, 0.06, { opacity: 0.42 }), 0, BASE, (SZ0 + SZ1) / 2);
  shell.material.depthWrite = false;
  const seal = new THREE.Group(), SX = 0.5, ZC = (SZ0 + SZ1) / 2;
  seal.add(K.at(K.box(0.12, 0.02, SZ1 - SZ0 + 0.04, GOLD, 0.01), 0, BASE + SH, ZC));     // 封条：翻过壳顶
  seal.add(K.at(K.box(0.12, SH, 0.02, GOLD, 0.01), 0, BASE, SZ1 + 0.02));                // 再垂到正面
  seal.add(K.at(K.box(0.76, 0.03, 0.56, GOLD, 0.03), 0, BASE + SH + 0.02, ZC));          // 封签
  seal.add(K.at(K.silk('只读', 0.76, 0.56, { ink: K.INK }), 0, BASE + SH + 0.062, ZC));
  seal.position.x = SX;
  group.add(shell, seal);

  // 状态 → 一串数：[节点 x ×12, 节点出现程度 ×12, 横杆长度 ×3, 已用层数, 满度, 冻结程度]
  function target(state) {
    const fill = Math.min(1, Math.max(0, state.fill ?? 0.4));
    const n = fill > 0 ? Math.max(1, Math.round(fill * N)) : 0;
    const here = new Set(ORDER.slice(0, n));
    const xs = [], ss = [], ends = new Array(LEVELS).fill(0);
    let rank = 0, mh = 1;
    for (let i = 0; i < N; i++) {
      xs.push(X0 + rank * PITCH);
      ss.push(here.has(i) ? 1 : 0);
      if (!here.has(i)) continue;
      for (let L = 0; L < HEIGHTS[i]; L++) ends[L] = xs[i] - HEADX;
      mh = Math.max(mh, HEIGHTS[i]);
      rank++;
    }
    return [...xs, ...ss, ...ends, mh, fill, state.frozen ? 1 : 0];
  }

  let cur = target({}), gen = 0, grey = null;
  function apply(v) {
    for (let i = 0; i < N; i++) {
      const s = v[N + i];
      nodes[i].position.x = v[i];
      nodes[i].scale.y = Math.max(s, 0.001);
      nodes[i].visible = s > 0.01;
    }
    for (let L = 0; L < LEVELS; L++) {
      const len = v[2 * N + L];
      rails[L].visible = len > 0.01;
      rails[L].scale.x = Math.max(len, 0.001);
      rails[L].position.x = HEADX + len / 2;
    }
    const mh = v[2 * N + LEVELS], g = v[2 * N + LEVELS + 1], f = v[2 * N + LEVELS + 2];
    for (let L = 0; L < HEAD_LEVELS; L++) {
      headSolid[L].visible = mh > L + 0.5;
      headGhost[L].visible = !headSolid[L].visible;
    }
    bar.visible = g > 0.005;
    bar.scale.x = Math.max(g * GLEN, 0.001);
    bar.position.x = GX0 + 0.03 + g * GLEN / 2;
    K.paint(bar, g > 0.995 ? GOLD : barC);
    shell.visible = seal.visible = f > 0.01;
    shell.material.opacity = 0.42 * f;
    shell.children[0].material.opacity = 0.42 * f;
    seal.scale.x = Math.max(f, 0.001);
    if (grey !== f > 0.5) {
      grey = f > 0.5;
      for (const t of towers) K.paint(t, grey ? GREY : towerC);
    }
    cur = v;
  }
  apply(cur);

  return {
    group,
    top: BASE,
    stand: [-w / 2 + 0.5, ZL],
    set(state, animate) {
      const to = target(state || {}), from = cur, me = ++gen;
      if (!animate) return apply(to);
      K.tween(450, (k) => { if (me === gen) apply(to.map((t, i) => from[i] + (t - from[i]) * k)); });
    },
  };
}
