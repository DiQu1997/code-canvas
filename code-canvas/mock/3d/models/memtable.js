// MemTable（mem_ / imm_ 共用）：一张按键有序的内存表，底层是跳表。
//
// 比喻：一排按键顺序并肩躺着的"记录条"，每条靠里的一端竖着一摞板块——摞几块就是这个节点有几层，
// 同一层的板块被一根横杆从表头串起来（高层的横杆跨过矮节点 = 查找时跳着走）。前面一条槽是内存用量。
//
// 部件 → 源码
//   白色记录条     一条编码好的记录（klen|key|tag|vlen|value），从 Arena 里分配   db/memtable.cc:76-99
//   条上的一摞方块  SkipList::Node 的 next_[]，每块一层；层数由 RandomHeight 定    db/skiplist.h:144-177, 240-249
//                  （每升一层概率 1/4：这里 12 个节点 = 9 个 1 层 + 2 个 2 层 + 1 个 3 层）
//   最左的深色高柱  head_，按 kMaxHeight = 12 层建，12 层全画出来：深色厚块 = max_height_   db/skiplist.h:100, 326-331, 344-357
//                  已用到的层（和节点的层对齐），上面一摞半透明薄片 = 还没用到的层，一片一层
//                  （没用到的层压薄是为了不超高度上限；层数是真的，厚度不是比例尺）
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
const MAXH = 12;                                        // kMaxHeight：表头的层数
const LEVELS = 3;                                       // 这些节点用到的最高层（要几根横杆）

export default function memtable(K, opts) {
  const { w, d, color, label, sub } = opts;
  const THREE = K.THREE, group = new THREE.Group();
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da';
  const BASE = 0.14, KEYH = 0.09, HL = 0.22, Y0 = BASE + KEYH;    // Y0：第 0 层板块的底
  const THIN = 0.045;                                            // 表头上还没用到的层：一层占这么高
  const POST = 0.16, FIN = 0.44, PITCH = 0.225, GAP = 0.035;     // 板块的宽（x）、深（z），节点间距，层与层之间的缝
  const HEADX = -w / 2 + 0.18, X0 = HEADX + 0.25;                // 表头 / 第一个节点的 x
  const ZS0 = -d / 2 + 0.06, ZS1 = ZS0 + 0.76;                   // 记录条的前后两端
  const ZT = ZS0 + FIN / 2;                                      // 板块和横杆所在的 z（最靠里）
  const towerC = K.shade(color, 1.3), headC = K.shade(color, 0.5), barC = towerC;

  // 底板 + 名字
  group.add(K.box(w, BASE, d, color, 0.14));
  const ZL = (ZS1 + 0.44 + d / 2 - 0.06) / 2, LD = d / 2 - 0.06 - (ZS1 + 0.44);
  if (label) group.add(K.at(K.silk(label, 2.0, LD, { sub, ink: K.inkOn(color) }), w / 2 - 1.08, BASE + 0.012, ZL));

  // 表头 head_：底座 + 12 层。用到的层是深色厚块，没用到的是半透明薄片（高度在 apply 里按 max_height_ 排）
  group.add(K.at(K.box(0.2, KEYH, FIN, headC, 0.02), HEADX, BASE, ZT));
  const headSolid = [], headGhost = [];
  for (let L = 0; L < MAXH; L++) {
    headSolid.push(K.at(K.box(0.2, 1, FIN, headC, 0.02), HEADX, 0, ZT));
    headGhost.push(K.at(K.box(0.2, 1, FIN, towerC, 0.02, { opacity: 0.5 }), HEADX, 0, ZT));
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
  const SH = Y0 + LEVELS * HL + (MAXH - LEVELS) * THIN + 0.025 - BASE, SZ0 = -d / 2 + 0.03, SZ1 = ZS1 + 0.04;
  const shell = K.at(K.box(w - 0.1, SH, SZ1 - SZ0, GREY, 0.06, { opacity: 0.42 }), 0, BASE, (SZ0 + SZ1) / 2);
  shell.material.depthWrite = false;
  const seal = new THREE.Group(), SX = 0.5, ZC = (SZ0 + SZ1) / 2;
  seal.add(K.at(K.box(0.12, 0.02, SZ1 - SZ0 + 0.04, GOLD, 0.01), 0, BASE + SH, ZC));     // 封条：翻过壳顶
  seal.add(K.at(K.box(0.12, SH, 0.02, GOLD, 0.01), 0, BASE, SZ1 + 0.02));                // 再垂到正面
  seal.add(K.at(K.box(0.76, 0.025, 0.56, GOLD, 0.03), 0, BASE + SH + 0.02, ZC));          // 封签
  seal.add(K.at(K.silk('只读', 0.76, 0.56, { ink: K.INK }), 0, BASE + SH + 0.057, ZC));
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
    for (let L = 0, y = Y0; L < MAXH; L++) {
      const u = Math.min(1, Math.max(0, mh - L)), pitch = THIN + (HL - THIN) * u, on = u > 0.5;
      const m = on ? headSolid[L] : headGhost[L];
      headSolid[L].visible = on;
      headGhost[L].visible = !on;
      m.position.y = y;
      m.scale.y = pitch * (on ? 1 - GAP / HL : 0.55);
      y += pitch;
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
    legend: [
      { at: [X0 + 4 * PITCH, Y0, ZS1 - 0.14], title: '按键排好的记录',
        text: '每条记录是一个节点，按键从小到大排成一串；新记录先找到自己的位置再插进去。',
        ref: ['db/skiplist.h', 335, 365] },
      { at: [X0 + 2 * PITCH, Y0 + 1.5 * HL, ZT + FIN / 2], title: '高节点跳着走',
        text: '查找从最高一层出发，下一个节点的键还不够大就直接跳过去，否则降一层再找。',
        ref: ['db/skiplist.h', 263, 276] },
      { at: [HEADX, Y0 + LEVELS * HL + THIN / 2, ZT + FIN / 2], title: '最高 12 层',
        text: '节点最多 12 层；每升一层的概率是四分之一，所以四分之三只有 1 层。',
        ref: ['db/skiplist.h', 242, 244] },
      { at: [w / 2 - 0.38, BASE + 0.12, GZ], title: '写满就冻结',
        text: '内存用量超过 默认的 4MB，整张表原样变成只读的 imm_，再换一张空表接着写。',
        ref: ['db/db_impl.cc', 1353, 1398] },
    ],
    set(state, animate) {
      const to = target(state || {}), from = cur, me = ++gen;
      if (!animate) return apply(to);
      K.tween(450, (k) => { if (me === gen) apply(to.map((t, i) => from[i] + (t - from[i]) * k)); });
    },
  };
}

// ───────────────────────── 进入内部：一条记录怎么写进跳表，又怎么被读到 ─────────────────────────
//
// 画面从后到前四排：① 跳表（表头 + 节点的塔 + 每层的"下一个"箭头） ② 塔正面伸出来的变量标签
// ③ 每个节点的记录条（键、序号） ④ 拿去比较的键（key 卡片）和比较结果；讲到字节时这里摆出那条记录的 15 个字节。
//
// 部件 → 源码
//   节点的塔         SkipList::Node 的 next_[]，一块一层                              db/skiplist.h:144-177
//   黑箭头           next_[层] 指向谁；橙色 = 这一步读过 / 正在写的那根                  db/skiplist.h:151-162
//   表头            head_，按 kMaxHeight = 12 层建；深色 3 块 = 已用到的层，             db/skiplist.h:100, 326-331
//                   上面 9 片半透明薄片 = 还没用到的层（压薄了画，层数是真的）
//   灰色半透明板      nullptr：这一层后面没有节点了，比较时算无穷大                       db/skiplist.h:253-256
//   橙色套环 x       FindGreaterOrEqual 的局部变量 x（当前节点），套在第 level 层那一块上   db/skiplist.h:262
//   表头上的层号牌    level（当前层）；接链表时改显示循环变量 i                           db/skiplist.h:263, 360
//   黑色标签 next    x 在这一层的下一个节点                                             db/skiplist.h:265
//   金色套环 prev[]  每层的前驱，Insert 里的 Node* prev[kMaxHeight]                      db/skiplist.h:270, 338
//   橙框卡片 key     要插入 / 要查找的键：写入时就是那条编码好的记录，造出节点后它成了     db/memtable.cc:99, 103
//                   新节点的记录条（Node::key 指向它）
//   5 段字节         一条记录：键长 1 | 键 4 | 序号和类型 8 | 值长 1 | 值 1               db/memtable.cc:78-98
//   新节点靠后一排    还没接好的节点画在队列后面，只为看清每根指针怎么改；接好后画回队列里     db/skiplist.h:359-365
//                   （画法而已：节点在内存里从不搬动）
//
// 数据：规程里的全局示例数据。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', DGREY = '#868e96';
  const nodeC = K.shade(color, 1.35), headC = K.shade(color, 0.55), CALL2 = K.shade(CALL, 1.6);

  const KEYS = ['apple', 'banana', 'cherry', 'grape', 'kiwi', 'mango', 'peach'];
  const SEQ = [97, 95, 100, 96, 101, 98, 99], HT = [1, 2, 1, 3, 2, 1, 2];
  const HEAD = 0, GRAPE = 4, KIWI = 5, MANGO = 6, PEACH = 7, NIL = 8;   // 列号：0 表头，1–7 节点，8 尽头

  // 尺寸
  const W = 19.8, D = 9.2, FT = 0.12;                        // 地板
  const P = 1.9, PK = 2.9, XH = -8.7;                        // 列距（新节点那一列两边留宽一些），表头的 x
  const colX = (c) => XH + Math.min(c, GRAPE) * P + (c > GRAPE ? PK : 0) + (c > KIWI ? PK : 0) + (c > MANGO ? P : 0) + (c > PEACH ? 2.2 : 0);
  const BW = 1.15, BD = 0.7, HL = 0.62, BH = 0.5, Y0 = FT + 0.1;   // 塔上一块的宽 / 深，层距，块高，第 0 层的底
  const ZF = -2.4, zc = ZF - BD / 2, OUT = -1.2;             // 塔的正面 / 中心；没接好的新节点靠后多少（负 = 往后）
  const yb = (L) => Y0 + L * HL, ym = (L) => yb(L) + BH / 2;
  const TW = 0.54, TL = 1.4;                                 // 变量标签：宽、长
  const SW = 0.98, LL = 1.5, ZL = -0.1, ZS1 = ZL + LL / 2;   // 记录条：宽，印字那段的长和中心，前端
  const ZLANE = 1.6, ZV = 3.62, VW = 2.9;                              // key 卡片、比较结果所在的 z
  const tagAt = (c, L) => [colX(c), yb(L), ZF];
  const tail = (c, L, dz = 0) => [colX(c) + BW / 2, ym(L), ZF - 0.12 + dz];
  const tip = (c, L, dz = 0) => [colX(c) - (c === NIL ? 0.45 : BW / 2) - 0.06, ym(L), ZF - 0.12 + dz];
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };   // 薄片不投影子，免得把下面的字压暗

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  // 一块印着字的平板，原点在底面中心。lines 多于一行时各占一等份
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05));
    lines.forEach((t, i) => g.add(o.rot
      ? K.at(K.silk(t, (w - 0.06) / n, d - 0.08, { rot: true, ink }), (i - (n - 1) / 2) * (w - 0.06) / n, h + 0.012, 0)
      : K.at(K.silk(t, w - 0.1, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return g;
  }
  // 变量标签：从塔上某一块的正面伸出来的一片舌头，印着变量名。原点 = 那一块正面底边的中点。
  // slot -1 / +1 占左半 / 右半（两个变量落在同一块上时并排），0 占整宽；belt 再加一圈套环
  function tag(text, col, slot, o = {}) {
    const g = new THREE.Group(), w = slot ? TW : BW, cx = slot * 0.3, y = o.y ?? 0.1, len = o.len ?? TL;
    if (o.belt) g.add(K.at(K.box(BW + 0.12, 0.09, BD + 0.12, col, 0.06), 0, y - 0.01, -BD / 2));
    g.add(K.at(K.box(w, 0.07, len, col, 0.05), cx, y, len / 2 - 0.03));
    g.add(K.at(K.silk(text, w - 0.04, len - 0.1, { rot: !o.flat, ink: K.inkOn(col) }), cx, y + 0.082, len / 2));
    return noShadow(g);
  }
  // 箭头：沿自己的 +x 方向，aim 时摆到 a → b
  function arrow(col, opt) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.075, 0.075), hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false, ...opt }), head = K.solid(hg, col, { edges: false, ...opt });
    g.add(shaft, head);
    g.userData = { shaft, head, col };
    return g;
  }
  const VX = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  function aim(g, a, b) {
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.position.set(a[0], a[1], a[2]);
    g.visible = len > 0.32;
    if (len > 1e-6) g.quaternion.setFromUnitVectors(VX, dir.multiplyScalar(1 / len));
    g.userData.shaft.scale.x = Math.max(len - 0.28, 0.001);
    g.userData.head.position.x = len - 0.15;
  }
  function tint(g, col) {   // 橙色的那几根同时加粗
    if (g.userData.col === col) return;
    g.userData.col = col;
    K.paint(g.userData.shaft, col);
    K.paint(g.userData.head, col);
    const k = col === INK ? 1 : 1.5;
    g.userData.shaft.scale.y = g.userData.shaft.scale.z = k;
    g.userData.head.scale.setScalar(col === INK ? 1 : 1.2);
  }

  // ── 地板
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));

  // ── ① 表头 head_：3 层已用（深色），上面 9 层还没用到（半透明薄片），顶上一块牌子写明一共 12 层
  const xh = colX(HEAD);
  put(group, K.box(BW + 0.14, 0.1, BD + 0.14, headC, 0.06), xh, FT, zc);
  for (let L = 0; L < 3; L++) put(group, K.box(BW, BH, BD, headC, 0.06), xh, yb(L), zc);
  const YT = yb(2) + BH + 0.04, THIN = 0.13, YTOP = YT + 9 * THIN;
  for (let i = 0; i < 9; i++) put(group, K.box(BW, 0.085, BD, headC, 0.06, { opacity: 0.5 }), xh, YT + i * THIN, zc);
  put(group, noShadow(plate(['最高 12 层', '上面 9 层没用到'], BW, BD + 1.3, PAPER, { rot: true, h: 0.07 })), xh, YTOP, ZF - BD + (BD + 1.3) / 2);
  // 层号牌：平时灰色写"第 N 层"，查找时亮起 level = N，接链表时亮起 i = N
  const gauge = [0, 1, 2].map((L) => {
    const o = tagAt(HEAD, L), mk = (t, c) => put(group, tag(t, c, -1, { len: 1.7 }), ...o);
    return { idle: mk('第 ' + L + ' 层', GREY), level: mk('level = ' + L, CALL2), i: L < 2 ? mk('i = ' + L, CALL2) : null };
  });

  // ── ① ③ 已有的 6 个节点：塔 + 记录条
  const zb = ZF - BD - 0.06;
  KEYS.forEach((key, i) => {
    const c = i + 1, x = colX(c);
    if (c === KIWI) return;
    put(group, K.box(SW, 0.1, ZS1 - zb, PAPER, 0.04), x, FT, (zb + ZS1) / 2);
    put(group, K.silk(key, SW - 0.06, LL, { rot: true, sub: '序号 ' + SEQ[i] }), x, Y0 + 0.012, ZL);
    for (let L = 0; L < HT[i]; L++) put(group, K.box(BW, BH, BD, nodeC, 0.06), x, yb(L), zc);
  });
  // 尽头 nullptr：一块半透明的板，前面一条灰色的条写明
  const xn = colX(NIL);
  put(group, K.box(0.9, 3 * HL - 0.12, 0.4, GREY, 0.05, { opacity: 0.55 }), xn, Y0, ZF - 0.2);
  put(group, K.box(SW, 0.1, ZS1 - (ZF - 0.46), GREY, 0.04), xn, FT, (ZF - 0.46 + ZS1) / 2);
  put(group, K.silk('nullptr', SW - 0.06, LL, { rot: true, sub: '后面没有了' }), xn, Y0 + 0.012, ZL);

  // ── 新节点 kiwi：塔（2 层）+ 塔到记录条之间的那段纸条；记录条本身就是 key 卡片挪过来的。没接好时塔靠后 |OUT|
  const xk = colX(KIWI);
  const kiwiG = put(group, new THREE.Group(), xk, Y0, zc), runG = put(group, new THREE.Group(), xk, FT, zc);
  for (let L = 0; L < 2; L++) put(kiwiG, K.box(BW, BH, BD, nodeC, 0.06), 0, L * HL, 0);
  { const z0 = -BD / 2 - 0.06, z1 = ZL - 0.75 - (zc + OUT); put(runG, K.box(SW - 0.04, 0.09, z1 - z0, PAPER, 0.04), 0, 0, (z0 + z1) / 2); }
  const badge = put(kiwiG, plate('x', 0.95, 0.52, CALL, { h: 0.05 }), 0, HL + BH, 0);   // Insert 里新节点叫 x
  // 抽签（RandomHeight）：新节点位置上的虚影 + 同一列前面地上的一列签
  const RHX = xk, RHZ = 2.7;
  const rhG = put(group, new THREE.Group(), xk, Y0, zc + OUT), rhC = put(group, new THREE.Group(), RHX, FT, RHZ);
  for (let L = 0; L < 3; L++) put(rhG, K.box(BW, BH, BD, L < 2 ? nodeC : GREY, 0.06, { opacity: L < 2 ? 0.55 : 0.4 }), 0, L * HL, 0);
  [['第 1 层：一定有', nodeC], ['第 2 层：¼ 抽中', nodeC], ['第 3 层：没抽中，停', GREY], ['height = 2', CALL]].forEach(([t, c], i) =>
    put(rhC, plate(t, 2.7, 0.62, c), 0, 0, (i - 1.5) * 0.68));

  // ── ① 箭头：每个节点每一层的"下一个"
  const arrows = {};
  [[0, 0, 1], [1, 0, 2], [2, 0, 3], [3, 0, 4], [6, 0, 7], [7, 0, 8], [0, 1, 2], [2, 1, 4], [7, 1, 8], [0, 2, 4], [4, 2, 8],
    [GRAPE, 0, MANGO], [GRAPE, 1, PEACH], [KIWI, 0, MANGO], [KIWI, 1, PEACH]].forEach(([a, L, b]) => {
    const g = arrows[a + ':' + L] = arrow(INK);
    aim(g, tail(a, L), tip(b, L));
    group.add(g);
  });
  // 被改掉的旧指针：留一根灰色的虚线箭头，看得出"原来指向谁"
  const ghosts = [[GRAPE, 0, MANGO], [GRAPE, 1, PEACH]].map(([a, L, b]) => {
    const p0 = tail(a, L), len = tip(b, L)[0] - p0[0], g = put(group, new THREE.Group(), ...p0), n = Math.floor((len - 0.3) / 0.36);
    for (let i = 0; i < n; i++) put(g, K.solid(new THREE.BoxGeometry(0.2, 0.075, 0.075), DGREY, { edges: false }), 0.1 + i * (len - 0.3) / n, 0, 0);
    const hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    hg.rotateZ(-Math.PI / 2);
    put(g, K.solid(hg, DGREY, { edges: false }), len - 0.15, 0, 0);
    return g;
  });

  // ── ② 变量标签
  const xTag = put(group, tag('x', CALL, 1, { belt: true, y: 0.32, len: 1.0, flat: true }), 0, 0, 0);
  const nextTag = put(group, tag('next', INK, -1, { len: 1.1 }), 0, 0, 0);
  const prevTags = [0, 1, 2].map((L) => put(group, tag('prev[' + L + ']', GOLD, -1, { belt: true }), ...tagAt(GRAPE, L)));

  // ── ④ key 卡片：橙框 + 纸面。纸面和节点的记录条同样大小、同样格式
  function card(faces) {
    const g = put(group, new THREE.Group(), 0, FT, 0), frame = new THREE.Group();
    frame.add(K.at(K.box(SW + 0.2, 0.05, 2.16, CALL, 0.06), 0, 0, 0.25));
    frame.add(K.at(K.silk('key', SW, 0.5, { ink: '#ffffff' }), 0, 0.062, 1.05));
    g.add(frame, K.box(SW, 0.1, LL, PAPER, 0.04));
    const silks = faces.map(([t, sub]) => put(g, K.silk(t, SW - 0.06, LL, { rot: true, sub }), 0, 0.112, 0));
    return { g, frame, silks };
  }
  const rec = card([['kiwi', '序号 101']]);                          // 写入的那条记录
  const look = card([['kiwi', '序号 103'], ['lemon', '序号 103']]);   // 读的时候拼出来的查找键
  const goldF = put(group, K.box(SW + 0.26, 0.06, LL + 0.26, GOLD, 0.06), 0, FT, ZL);   // 被比较的那条记录条的金边
  const VERD = {
    lt: [['grape < kiwi', '小于 → 往右走'], color],
    nil: [['空指针 = 无穷大', '不小于 → 不走'], INK],
    ge1: [['peach ≥ kiwi', '不小于 → 降一层'], INK],
    ge0: [['mango ≥ kiwi', '不小于 → 就是这'], INK],
    seek: [['kiwi ≥ kiwi', '不小于 → 停在这'], INK],
    hit: [['kiwi = kiwi', '用户键相同'], GOLD],
    miss: [['mango ≠ lemon', '用户键不同'], DGREY],
  };
  const verdG = put(group, new THREE.Group(), 0, FT, ZV), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, plate(VERD[k][0], VW, 1.3, VERD[k][1]), 0, 0, 0);
  const VALX = xk + 3.0, EXITX = W / 2 - 1.6;
  const valG = put(group, plate(['value = "7"', '找到了，返回'], 2.7, 1.3, CALL), VALX, FT, ZV);
  const exitG = put(group, plate(['内存表里没有', '再找 imm_ 和磁盘'], 2.9, 1.3, DGREY), EXITX, FT, ZV);

  // ── 这条记录的 15 个字节放大看，躺在 arena 的一段内存上。一个字节占 U 宽。只在讲字节的两步出现
  const U = 0.52, RX0 = -9.1, ZR = 2.0, ZN = 2.85, ZA = 3.7, zoomG = put(group, new THREE.Group(), RX0 + 7.5 * 0.52, FT, 2.8);
  const zput = (obj, x, y, z) => put(zoomG, obj, x - zoomG.position.x, y, z - zoomG.position.z);
  zput(K.box(15 * U + 0.3, 0.12, 2.9, GREY, 0.08), RX0 + 7.5 * U, 0, 2.8);
  const SEG = [[1, '12', '键长', '#e9ecef'], [4, 'kiwi', '键 · 4 字节', PAPER], [8, '序号 101 · 类型 1', '序号和类型 · 8 字节', GOLD],
    [1, '1', '值长', '#e9ecef'], [1, '7', '值', nodeC]];
  const segs = [], segX = [];
  SEG.reduce((x, [n, top, name, c]) => {
    const w = n * U, cx = x + w / 2;
    segs.push(zput(plate(top, w - 0.05, 1.0, c, { h: 0.26, r: 0.04 }), cx, 0.12, ZR));
    zput(K.silk(name, w - 0.04, 0.66, { rot: n === 1 }), cx, 0.132, ZN);
    segX.push(cx);
    return x + w;
  }, RX0);
  zput(K.silk('arena 里的一段内存 · 这条记录共 15 字节', 15 * U - 0.2, 0.62), RX0 + 7.5 * U, 0.132, ZA);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   x [列, 层]        当前节点 / 当前层上的橙色套环        next [列, 层]   黑色 next 标签
  //   level / i 层号    表头上亮哪块层号牌、写哪个变量名      prev 0..3      已填的 prev（从 prev[2] 往下数）
  //   card 列 | 'node'  记录卡片在哪一列的比较位，或已成为新节点的记录条     frame 0|1  卡片的橙框（默认 1）
  //   look [字, 列]     查找键卡片                           cmp 列         哪条记录条正在被比较（金边 + 结果牌）
  //   verdict           结果牌的字                           hot ['列:层']   橙色的箭头
  //   rh 抽签   node 新节点造出来了   out 新节点还没接好（靠后）   link 0..4 已做完几次指针赋值   ghost 0|1 显示哪一层的旧指针
  //   zoom 15 个字节   zh 抬起键 / 标记 / 值三段   val 取出的值   exit 去别处找
  const MOVERS = ['cx', 'nx', 'cd', 'lk', 'vd'];
  function pose(s) {
    const n = {}, mv = (k, p) => { n[k + 's'] = p ? 1 : 0; [n[k + 'x'], n[k + 'y'], n[k + 'z']] = p || [0, 0, 0]; };
    mv('cx', s.x && tagAt(...s.x));
    mv('nx', s.next && [colX(s.next[0]) + (s.next[0] === NIL ? 0.6 : 0), yb(s.next[1]), ZF]);   // 尽头那块板上挂在右半边，离 peach 远一点
    mv('cd', s.card === 'node' ? [xk, FT, ZL] : [colX(s.card ?? HEAD), FT, ZLANE]);
    mv('lk', s.look && [colX(s.look[1]), FT, ZLANE]);
    mv('vd', s.cmp != null && [Math.min(colX(s.cmp), W / 2 - VW / 2 - 0.15), FT, ZV]);
    n.cf = s.frame ?? 1;
    for (let L = 0; L < 3; L++) n['p' + L] = (s.prev || 0) >= 3 - L ? 1 : 0;
    const link = s.link || 0;
    n.kz = s.out ? OUT : 0;
    n.g0 = link >= 2 ? 1 : 0; n.g1 = link >= 4 ? 1 : 0;      // grape 的两根指针：0 = 指着原来的节点，1 = 指着新节点
    n.k0 = link >= 1 ? 1 : 0; n.k1 = link >= 3 ? 1 : 0;      // 新节点自己的两根指针：有没有
    n.h0 = s.ghost === 0 ? 1 : 0; n.h1 = s.ghost === 1 ? 1 : 0;
    n.rh = s.rh ? 1 : 0; n.nd = s.node ? 1 : 0; n.xn = s.node && s.out ? 1 : 0;
    n.zm = s.zoom ? 1 : 0; n.zh = s.zh ? 1 : 0; n.vl = s.val ? 1 : 0; n.ex = s.exit ? 1 : 0;
    return { n, d: { level: s.level, i: s.i, verdict: s.verdict, hot: new Set(s.hot || []), look: s.look ? s.look[0] : null } };
  }
  const mix = (a, b, t) => a.map((v, j) => v + (b[j] - v) * t);
  function apply({ n, d }) {
    xTag.position.set(n.cxx, n.cxy, n.cxz); vis(xTag, n.cxs);
    nextTag.position.set(n.nxx, n.nxy, n.nxz); vis(nextTag, n.nxs);
    prevTags.forEach((t, L) => vis(t, n['p' + L]));
    gauge.forEach((g, L) => {
      g.level.visible = d.level === L;
      if (g.i) g.i.visible = d.i === L;
      g.idle.visible = d.level !== L && d.i !== L;
    });
    rec.g.position.set(n.cdx, n.cdy, n.cdz); vis(rec.frame, n.cf);
    look.g.position.set(n.lkx, n.lky, n.lkz); vis(look.g, n.lks);
    look.silks[0].visible = d.look !== 'lemon'; look.silks[1].visible = d.look === 'lemon';
    goldF.position.x = n.vdx > colX(PEACH) + 0.1 ? xn : n.vdx; vis(goldF, n.vds);
    verdG.position.set(n.vdx, n.vdy, n.vdz); vis(verdG, d.verdict ? n.vds : 0);
    for (const k of Object.keys(verds)) verds[k].visible = d.verdict === k;
    for (const k of Object.keys(arrows)) tint(arrows[k], d.hot.has(k) ? CALL : INK);
    kiwiG.position.z = runG.position.z = zc + n.kz; vis(kiwiG, n.nd); vis(runG, n.nd); vis(badge, n.xn);
    aim(arrows[GRAPE + ':0'], tail(GRAPE, 0), mix(tip(MANGO, 0), tip(KIWI, 0, n.kz), n.g0));
    aim(arrows[GRAPE + ':1'], tail(GRAPE, 1), mix(tip(PEACH, 1), tip(KIWI, 1, n.kz), n.g1));
    aim(arrows[KIWI + ':0'], tail(KIWI, 0, n.kz), mix(tail(KIWI, 0, n.kz), tip(MANGO, 0), n.k0));
    aim(arrows[KIWI + ':1'], tail(KIWI, 1, n.kz), mix(tail(KIWI, 1, n.kz), tip(PEACH, 1), n.k1));
    vis(ghosts[0], n.h0); vis(ghosts[1], n.h1);
    vis(rhG, n.rh); vis(rhC, n.rh);
    vis(zoomG, n.zm); vis(valG, n.vl); vis(exitG, n.ex);
    [1, 2, 4].forEach((i) => { segs[i].position.y = 0.12 + 0.22 * n.zh; });
  }
  let cur = pose({}), gen = 0;
  apply(cur);
  function set(state, animate) {
    const to = pose(state || {}), from = { ...cur.n }, me = ++gen;
    if (!animate) { cur = to; return apply(to); }
    for (const k of MOVERS) for (const a of ['x', 'y', 'z']) {   // 刚出现的东西直接出现在目的地，消失的东西原地消失，不满场飞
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
  const tagTip = (c, L, slot) => [colX(c) + slot * 0.3, yb(L) + 0.3, ZF + 0.7];
  const mid = (a, b) => a.map((v, j) => (v + b[j]) / 2);
  const lane = (c) => [colX(c), Y0, ZLANE], verdAt = (c) => [Math.min(colX(c), W / 2 - VW / 2 - 0.15), FT + 0.1, ZV];
  const PATH_KIWI = ['0:2', '4:2', '4:1', '4:0'], PATH_LEMON = ['0:2', '4:2', '4:1', '5:1', '5:0'];
  const NEW = { card: 'node', prev: 3, node: 1, out: 1 }, DONE = { card: 'node', frame: 0, node: 1, link: 4 };
  const steps = [
    { title: '把记录编码成一串字节',
      text: 'Put("kiwi", "7") 走到 MemTable::Add。它先算出总长度，向 arena 要一段 15 字节的连续内存，再依次写进去：键长、键、8 字节的“序号和类型”、值长、值。键长写的是 12：排序用的键 = kiwi 这 4 个字节 + 后面那 8 个字节。',
      code: ['db/memtable.cc', 86, 98],
      state: { card: KIWI, zoom: 1 },
      notes: [
        { at: [segX[2], FT + 0.4, ZR], title: '序号和类型', text: '序号 101 左移 8 位，空出最低一个字节放类型：1 是普通值，0 是删除标记。' },
        { at: [RX0 + 3 * U, FT + 0.14, ZA], title: '内存从 arena 切', text: '记录和节点都从 arena 里一段段切出来，中途不单独释放，整张表销毁时一起还。' },
        { at: lane(KIWI), title: '同一条记录', text: '这张橙框卡片是它的缩略：键和序号。接下来拿它到跳表里找位置。' },
      ] },
    { title: '从表头的最高层出发',
      text: '编码好的记录交给跳表的 Insert，它先调 FindGreaterOrEqual 找位置：第一个不比 kiwi 小的节点。x 是当前站的节点，从表头开始；level 是当前所在的层，从目前用到的最高层（第 2 层）开始。',
      code: ['db/skiplist.h', 262, 263],
      state: { card: HEAD, x: [HEAD, 2], level: 2 },
      notes: [
        { at: tagTip(HEAD, 2, 1), title: 'x：当前节点', text: '橙色套环套在哪个节点的哪一层，查找就正站在那里。' },
        { at: [xh - 0.3, yb(2) + 0.2, ZF + 1.3], title: 'level：当前层', text: '层号从 0 数起。现在最高的节点（grape）有 3 层，所以从第 2 层起步。' },
        { at: [xh, YTOP + 0.08, zc], title: '表头有 12 层', text: '层数上限是 12，表头一次建满。上面 9 片薄片是还没用到的层，压薄了画。' },
      ] },
    { title: '看下一个节点：grape',
      text: '读出 x 在这一层的“下一个”，叫 next。表头在第 2 层直接指向 grape，中间三个矮节点被跨过去了。把 grape 和要找的 kiwi 比一比：grape 排在 kiwi 前面，更小。',
      code: ['db/skiplist.h', 265, 266],
      state: { card: GRAPE, x: [HEAD, 2], level: 2, next: [GRAPE, 2], cmp: GRAPE, verdict: 'lt', hot: ['0:2'] },
      notes: [
        { at: mid(tail(HEAD, 2), tip(GRAPE, 2)), title: '第 2 层的指针', text: '高层的一根指针跨过 apple、banana、cherry，这就是跳表快的原因。' },
        { at: verdAt(GRAPE), title: '比的是这两条', text: '金边的 grape 和橙框的 kiwi。先比键；键相同时序号大的排前面。' },
      ] },
    { title: '更小，x 往右走一格',
      text: '下一个节点比要找的键小，说明目标还在更右边，于是 x = next，x 站到 grape 上。层号不变，还在第 2 层。这一步就越过了三个节点。',
      code: ['db/skiplist.h', 267, 268],
      state: { card: GRAPE, x: [GRAPE, 2], level: 2, hot: ['0:2'] },
      notes: [{ at: tagTip(GRAPE, 2, 1), title: 'x 到了 grape', text: '套环从表头移到 grape 的第 2 层。' }] },
    { title: '再看下一个：到头了',
      text: 'grape 在第 2 层后面没有节点了，next 是空指针。规矩是空指针算无穷大，比任何键都大，所以这次的结果是“不小于”，不能再往右走。',
      code: ['db/skiplist.h', 253, 256],
      state: { card: NIL, x: [GRAPE, 2], level: 2, next: [NIL, 2], cmp: NIL, verdict: 'nil', hot: ['0:2', '4:2'] },
      notes: [{ at: [xn, ym(2), ZF], title: '空指针', text: '这一层的链到此为止。把它当成无穷大，循环里就不用单独处理“走到头”。' }] },
    { title: '记下 prev[2]，降一层',
      text: '这一层走不动了：把 x 记进 prev[2]，意思是“在第 2 层，新节点的前一个是 grape”，待会儿接链表要用。然后 level 减 1，x 不动，改到第 1 层接着找。',
      code: ['db/skiplist.h', 269, 276],
      state: { card: GRAPE, x: [GRAPE, 1], level: 1, prev: 1, hot: ['0:2', '4:2'] },
      notes: [
        { at: tagTip(GRAPE, 2, -1), title: '记下 prev[2]', text: '金色套环留在 grape 的第 2 层。prev 数组有 12 格，这次用得到 3 格。' },
        { at: tagTip(GRAPE, 1, 1), title: 'x 降到第 1 层', text: '节点没换，只是改看它第 1 层的指针。' },
      ] },
    { title: '第 1 层：也不小于',
      text: '第 1 层里 grape 的下一个是 peach。peach 排在 kiwi 后面，不小于，所以照样处理：prev[1] 记下 grape，level 再减 1，到第 0 层。',
      code: ['db/skiplist.h', 265, 275],
      state: { card: PEACH, x: [GRAPE, 0], level: 0, prev: 2, next: [PEACH, 1], cmp: PEACH, verdict: 'ge1', hot: ['0:2', '4:2', '4:1'] },
      notes: [
        { at: mid(tail(GRAPE, 1), tip(PEACH, 1)), title: '刚读的指针', text: 'grape 第 1 层指向 peach，越过了 mango。' },
        { at: tagTip(GRAPE, 1, -1), title: '记下 prev[1]', text: '第 1 层里，新节点的前一个也是 grape。' },
      ] },
    { title: '第 0 层：找到位置',
      text: '最底层里 grape 的下一个是 mango，也不小于 kiwi，prev[0] 记下 grape。已经是第 0 层，没法再降，返回 mango：它就是第一个不比 kiwi 小的节点，新节点要插在 grape 和 mango 之间。',
      code: ['db/skiplist.h', 265, 272],
      state: { card: MANGO, x: [GRAPE, 0], level: 0, prev: 3, next: [MANGO, 0], cmp: MANGO, verdict: 'ge0', hot: ['0:2', '4:2', '4:1', '4:0'] },
      notes: [
        { at: tagTip(GRAPE, 0, -1), title: 'prev 填齐了', text: '三层的前驱都是 grape。接链表时每一层只动 prev 里记下的那个节点。' },
        { at: tagTip(MANGO, 0, -1), title: '返回的就是它', text: '橙色箭头是这次查找读过的 4 根指针，一共只比了 4 次。' },
      ] },
    { title: '抽签定新节点几层',
      text: 'RandomHeight 从 1 层起，每次有四分之一的概率再加一层，抽不中就停，最多加到 12 层。这次第一下抽中、第二下没中，height = 2。2 没超过现在的最高层 3，表头不用动。',
      code: ['db/skiplist.h', 242, 246],
      state: { card: 'node', out: 1, prev: 3, rh: 1 },
      notes: [
        { at: [xk, Y0 + HL + BH, zc + OUT], title: 'height = 2', text: '虚影是即将造出来的节点：两层。灰色那块是没抽中的第 3 层。' },
        { at: [RHX, FT + 0.08, RHZ - 0.34], title: '每升一层 ¼', text: '所以四分之三的节点只有 1 层，每高一层数量约减到四分之一，查找才能大步跨。' },
      ] },
    { title: '造出新节点 x',
      text: 'NewNode 向 arena 要一块内存：一个指向那条记录的键指针，加上 2 个“下一个”指针（几层就几个）。Insert 里管它叫 x。此刻没有任何指针指向它，别的线程看不见它。',
      code: ['db/skiplist.h', 180, 185],
      state: { ...NEW },
      notes: [
        { at: [xk, Y0 + HL + BH + 0.06, zc + OUT], title: '新节点 x', text: '还没接好，所以画在队列后面一排。这只是画法：节点在内存里本来就不挨着，也从不搬动。' },
        { at: [xk, Y0, ZL], title: '键指向那条记录', text: '节点里不存键的内容，只存一个指针，指向第 1 步编码好的那 15 字节。' },
      ] },
    { title: '第 0 层：新节点先指出去',
      text: '循环从 i = 0 开始，每层做两件事。第一件：让新节点第 0 层的“下一个”指向 prev[0] 现在的下一个，也就是 mango。此时 grape 仍然指着 mango，链表一点没变；这一笔写在还没人看得见的节点上，所以用不带同步保障的写法就够。',
      code: ['db/skiplist.h', 360, 363],
      state: { ...NEW, link: 1, i: 0, hot: ['5:0'] },
      notes: [
        { at: mid(tail(KIWI, 0, OUT), tip(MANGO, 0)), title: '新写的指针', text: '新节点 → mango。照抄的是 grape 此刻指向的那个节点。' },
        { at: mid(tail(GRAPE, 0), tip(MANGO, 0)), title: '旧链原封不动', text: 'grape → mango 还在，正在读的线程照旧走这条路。' },
      ] },
    { title: '第 0 层：再改 grape',
      text: '第二件：把 prev[0]（grape）第 0 层的“下一个”从 mango 改成新节点。就这一下，新节点对外可见。顺序不能反：读的线程不拿锁，可能正沿这条链走；要是先改 grape，它会走到一个“下一个”还没填的节点上，后面的 mango、peach 就丢了。',
      code: ['db/skiplist.h', 364, 364],
      state: { ...NEW, link: 2, ghost: 0, i: 0, hot: ['4:0'] },
      notes: [
        { at: mid(tail(GRAPE, 0), tip(KIWI, 0, OUT)), title: '改掉的这一根', text: '橙色是现在的指向（新节点）。这一笔是“发布”式写入：别人顺着它读过来，看到的一定是填好的节点。' },
        { at: mid(tail(GRAPE, 0), tip(MANGO, 0)), title: '原来的指向', text: '灰色虚线：它原来指着 mango。' },
        { at: mid(tail(KIWI, 0, OUT), tip(MANGO, 0)), title: '后半段早已接好', text: '读的线程在改之前还是之后经过 grape，顺着走都能到 mango。' },
      ] },
    { title: '第 1 层：新节点先指出去',
      text: 'i = 1，同样两件事。先让新节点第 1 层指向 prev[1]（grape）在第 1 层的下一个：peach。这时新节点已经在第 0 层的链里，但第 1 层还没人指向它；读的线程在第 1 层照旧从 grape 跳到 peach，降到第 0 层再找，结果不受影响。',
      code: ['db/skiplist.h', 360, 363],
      state: { ...NEW, link: 3, i: 1, hot: ['5:1'] },
      notes: [{ at: mid(tail(KIWI, 1, OUT), tip(PEACH, 1)), title: '新写的指针', text: '新节点第 1 层 → peach。grape 第 1 层仍指着 peach。' }] },
    { title: '第 1 层：再改 grape',
      text: '把 grape 第 1 层的“下一个”从 peach 改成新节点。两层都接好，循环结束，写入完成。全程没有删除、没有搬动任何节点，老节点里只改了 grape 的两根指针。',
      code: ['db/skiplist.h', 364, 365],
      state: { ...NEW, link: 4, ghost: 1, i: 1, hot: ['4:1'] },
      notes: [
        { at: mid(tail(GRAPE, 1), tip(KIWI, 1, OUT)), title: '改掉的这一根', text: '橙色是现在的指向：新节点。' },
        { at: mid(tail(GRAPE, 1), tip(PEACH, 1)), title: '原来的指向', text: '灰色虚线：它原来指着 peach。' },
      ] },
    { title: '读 kiwi：照样找一遍',
      text: 'Get("kiwi") 把键和此刻最新的序号 103 拼成查找键，再 Seek：里面就是刚才那个 FindGreaterOrEqual，只是不记 prev。路线：表头 → grape（第 2 层）→ 降到第 1 层 → 降到第 0 层，停在 kiwi 上。',
      code: ['db/memtable.cc', 102, 106],
      state: { ...DONE, look: ['kiwi', KIWI], x: [GRAPE, 0], level: 0, next: [KIWI, 0], cmp: KIWI, verdict: 'seek', hot: PATH_KIWI },
      notes: [
        { at: [xk, yb(1) + BH, zc], title: '新节点已在队列里', text: '接好了，画回队列里（内存里它没动过）。从此它和别的节点没有区别。' },
        { at: lane(KIWI), title: '查找键', text: '键 kiwi + 序号 103（三条写入提交后的最新序号）。同一个键序号大的排前面，所以停下的是不超过 103 的最新一条，也就是序号 101 的 kiwi。' },
        { at: tagTip(KIWI, 0, -1), title: '停在这个节点', text: '橙色箭头是读过的指针：和写入时走的是同一条阶梯路线。' },
      ] },
    { title: '核对键，看类型，取值',
      text: 'Seek 只保证“不小于”，停下的节点未必就是要找的键，所以再比一次用户键：kiwi = kiwi，是它。然后看那 8 个字节里最低的一个字节：1 是普通值，就把后面的值 "7" 拷出来返回；如果是 0（删除标记），就直接回答“已删除”。',
      code: ['db/memtable.cc', 116, 127],
      state: { ...DONE, look: ['kiwi', KIWI], next: [KIWI, 0], cmp: KIWI, verdict: 'hit', zoom: 1, zh: 1, val: 1 },
      notes: [
        { at: [segX[1], FT + 0.8, ZR], title: '① 用户键相同', text: '去掉末尾 8 个字节，剩下的就是用户键，和要找的键逐字节比较。' },
        { at: [segX[2], FT + 0.8, ZR], title: '② 类型是 1', text: '普通值。删除在这里也是一条记录，只是类型为 0。' },
        { at: [segX[4], FT + 0.8, ZR], title: '③ 取出值', text: '按“值长”读出后面的 1 个字节："7"。' },
      ] },
    { title: '读 lemon：这里没有',
      text: '同样的找法：表头 → grape → 在第 1 层走到刚插入的 kiwi → 降到第 0 层，下一个是 mango，停。比用户键：mango ≠ lemon，说明内存表里没有 lemon，Get 返回 false。调用方接着去找冻结的那张表 imm_（如果有），再去找磁盘上的文件。',
      code: ['db/db_impl.cc', 1148, 1153],
      state: { ...DONE, look: ['lemon', MANGO], x: [KIWI, 0], level: 0, next: [MANGO, 0], cmp: MANGO, verdict: 'miss', hot: PATH_LEMON, exit: 1 },
      notes: [
        { at: tagTip(KIWI, 0, 1), title: '路过新节点', text: '第 1 层从 grape 走到 kiwi：刚接进去的指针已经在帮查找省步数。' },
        { at: verdAt(MANGO), title: '不小于，但不是它', text: '第一个不小于 lemon 的是 mango。键不同，就是没有。' },
        { at: [EXITX, FT + 0.1, ZV], title: '往下找', text: '内存表只是第一站：先 mem_，再 imm_，最后是磁盘上的表文件。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 3.6,
    title: '一条记录怎么写进来、怎么被读到',
    intro: '表里已有 apple、banana、cherry、grape、mango、peach 六条记录。先写入 Put("kiwi", "7")（序号 101），再读 kiwi 和 lemon。橙色的 x、level、next 和金色的 prev[] 就是代码里的局部变量。',
    steps, set,
  };
}
