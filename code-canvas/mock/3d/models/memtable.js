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
// 画面从后到前四排：① 跳表（表头 + 节点的塔 + 每层的"下一个"箭头） ② 塔正面伸出来的变量名牌
// ③ 每个节点的记录条（键、序号） ④ 拿去比较的键（key 卡片）和比较结果；讲到字节时这里摆出那条记录的 15 个字节。
//
// 颜色按 model-spec 第十一节：橙 = 这一步读 / 写 / 挪动的；浅橙 = 前几步走过的；金 = 算定不再变的；
// 墨色牌子 = 比较结果；深灰名牌 = 变量名；半透明 + 虚线边 = 还不存在的 / 假设的 / 已经不在的。
//
// 部件 → 源码
//   节点的塔         SkipList::Node 的 next_[]，一块一层                              db/skiplist.h:144-177
//   黑箭头           next_[层] 指向谁；橙 = 这一步读 / 写的那根，浅橙 = 前几步读过 / 写过的   db/skiplist.h:151-162
//   灰色虚线箭头      被改掉的旧指向；假设那一步里假想的指向
//   表头            head_，按 kMaxHeight = 12 层建；深色 3 块 = 已用到的层，             db/skiplist.h:100, 326-331
//                   上面 9 片半透明薄片 = 还没用到的层（压薄了画，层数是真的）
//   灰色半透明柱      nullptr：这一层后面没有节点了，比较时算无穷大                       db/skiplist.h:253-256
//   套环 + 名牌 x     FindGreaterOrEqual 的局部变量 x（当前节点），套在第 level 层那一块上   db/skiplist.h:262
//   两端的层号牌      level（当前层），表头和尽头各一排、同时亮；接链表时改显示循环变量 i     db/skiplist.h:263, 360
//   套环 + 名牌 next  x 在这一层的下一个节点                                             db/skiplist.h:265
//   金色名牌 prev[]   每层的前驱，Insert 里的 Node* prev[kMaxHeight]                      db/skiplist.h:270, 338
//   名牌"新节点 x"    Insert 自己的变量 x（和查找里的 x 不是同一个）                        db/skiplist.h:359
//   深灰框卡片 key    要插入 / 要查找的键：写入时就是那条编码好的记录，造出节点后它成了     db/memtable.cc:99, 103
//                   新节点的记录条（Node::key 指向它）
//   墨色牌子         一次比较的结果，"节点的键·序号 对 要找的键·序号 → 结论"              db/dbformat.cc:47-63
//   5 段字节         一条记录：键长 1 | 键 4 | 序号和类型 8 | 值长 1 | 值 1               db/memtable.cc:78-98
//   新节点悬空        造出来、还没接好的节点就画在它真正的位置（grape 和 mango 之间），     db/skiplist.h:359-365
//                   悬空一点；没有指针指向它时半透明 + 虚线边，接好后落下
//   橙色小人 "读者"   另一个正在读的线程：读不等写，随时可能正沿这条链走                    db/skiplist.h:8-14
//   橙色小人"线程 A"  正在插入的写线程（写队列的队首）；旁边的灰锁 = 大锁此刻是放开的       db/db_impl.cc:1230-1245
//
// 数据：规程里的全局示例数据（kiwi 细演，同一批的 fig、lime 用一步摆上）。状态字段见 pose() 上面的注释。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, ORANGE = opts.threads.caller, INK = K.INK;
  const PAPER = '#fffaf0', GOLD = '#e0b34a', GREY = '#ced4da', DGREY = '#868e96', NAME = '#495057', TRAIL = '#ffc9a8';
  const nodeC = K.shade(color, 1.35), headC = K.shade(color, 0.55);

  // 列号：0 表头，1–9 节点（按键序；fig / kiwi / lime 是这一批新写的），10 尽头，11 假设那一步里的 kiwi·104
  const KEYS = ['apple', 'banana', 'cherry', 'fig', 'grape', 'kiwi', 'lime', 'mango', 'peach'];
  const SEQ = [97, 95, 100, 102, 96, 101, 103, 98, 99], HT = [1, 2, 1, 1, 3, 2, 1, 1, 2];
  const HEAD = 0, CHERRY = 3, FIG = 4, GRAPE = 5, KIWI = 6, LIME = 7, MANGO = 8, PEACH = 9, NIL = 10, HYP = 11;

  // 尺寸
  const W = 24.3, D = 10, FT = 0.12;                         // 地板
  const XS = [0, 1.9, 3.8, 5.7, 7.6, 9.5, 13.7, 15.7, 17.7, 19.7, 22.2, 11.6].map((v) => v - 11.1);   // 每列的 x；grape 和 kiwi 之间留宽，假设那一步要插一个
  const colX = (c) => XS[c];
  const BW = 1.25, BD = 0.7, HL = 0.7, BH = 0.5, Y0 = FT + 0.1;   // 塔上一块的宽 / 深，层距，块高，第 0 层的底
  const HW = 1.0, LIFT = 0.35;                               // 假设节点的宽；没接好的新节点悬空多高（旧箭头正好从它的两块之间穿过）
  const ZF = -2.6, zc = ZF - BD / 2;                         // 塔的正面 / 中心
  const yb = (L) => Y0 + L * HL, ym = (L) => yb(L) + BH / 2;
  const TW = 0.6, TL = 1.5;                                  // 变量名牌：宽、长
  const SW = 1.5, LL = 1.6, ZL = -0.1, ZS1 = ZL + LL / 2;    // 记录条：宽，印字那段的长和中心，前端
  const ZLANE = 1.73, ZV = 3.95;                             // key 卡片、比较结果所在的 z
  const half = (c) => (c === HYP ? HW : BW) / 2;
  const tagAt = (c, L) => [colX(c), yb(L), ZF];
  const tail = (c, L, dy = 0) => [colX(c) + half(c), ym(L) + dy, ZF - 0.12];
  const tip = (c, L, dy = 0) => [colX(c) - half(c) - 0.06, ym(L) + dy, ZF - 0.12];
  const mix = (a, b, t) => a.map((v, j) => v + (b[j] - v) * t);

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };   // 薄片不投影子，免得把下面的字压暗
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
  // 虚线边：给一个实体描一圈虚线（"还不存在 / 假设 / 已经不在"的统一画法）
  function dashEdge(m) {
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 40), new THREE.LineDashedMaterial({ color: INK, dashSize: 0.12, gapSize: 0.08 }));
    l.computeLineDistances();
    m.add(l);
    return l;
  }
  // 能在"半透明 + 虚线边"和实心之间切换的块
  function ghostable(w, h, d, col) {
    const m = K.box(w, h, d, col, 0.06, { opacity: 0.99 });
    m.userData.dash = dashEdge(m);
    m.userData.dash.visible = false;
    return m;
  }
  function setGhost(m, on) {
    m.material.opacity = on ? 0.38 : 1;
    m.material.depthWrite = !on;
    m.children[0].visible = !on;
    m.userData.dash.visible = on;
  }
  const ghostBox = (w, h, d, col, op = 0.38) => {
    const m = K.box(w, h, d, col, 0.06, { edges: false, opacity: op });
    m.material.depthWrite = false;
    dashEdge(m);
    return m;
  };
  // 记录条上的两行字：键（大）和序号。字沿 z 方向排
  function label(key, sub, s = 1) {
    const g = new THREE.Group();
    g.add(K.at(K.silk(key, 0.84 * s, LL, { rot: true }), -0.31 * s, 0, 0), K.at(K.silk(sub, 0.6 * s, LL, { rot: true }), 0.42 * s, 0, 0));
    return g;
  }
  // 变量名牌：从塔上某一块的正面伸出来的一片舌头，印着变量名。原点 = 那一块正面底边的中点。
  // slot -1 / +1 占左半 / 右半（两个变量落在同一块上时并排），0 占满；belt 再加一圈套环（指针类变量）
  function tag(text, col, slot, o = {}) {
    const g = new THREE.Group(), w = o.w ?? TW, cx = slot * 0.31, y = o.y ?? 0.1, len = o.len ?? TL;
    if (o.belt) g.userData.belt = put(g, K.box(BW + 0.12, 0.09, BD + 0.12, o.beltC || GREY, 0.06), 0, (o.beltY ?? y) - 0.01, -BD / 2);
    g.userData.tongue = put(g, K.box(w, 0.07, len, col, 0.05), cx, y, len / 2 - 0.03);
    put(g, K.silk(text, w - 0.04, len - 0.1, { rot: !o.flat, ink: K.inkOn(col), sub: o.sub }), cx, y + 0.082, len / 2);
    return noShadow(g);
  }
  const recolor = (m, col) => { if (m.userData.col !== col) { m.userData.col = col; K.paint(m, col); } };
  // 箭头：沿自己的 +x 方向，aim 时摆到 a → b。材质一律带透明度，好把这一步无关的调淡
  function arrow(col) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.075, 0.075), hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false, opacity: 0.99 }), head = K.solid(hg, col, { edges: false, opacity: 0.99 });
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
  const THICK = { [INK]: 1, [ORANGE]: 1.5, [TRAIL]: 1.35 };
  function tint(g, col, alpha) {   // 橙色、浅橙的几根同时加粗
    const u = g.userData;
    u.shaft.material.opacity = u.head.material.opacity = alpha;
    if (u.col === col) return;
    u.col = col;
    K.paint(u.shaft, col);
    K.paint(u.head, col);
    u.shaft.scale.y = u.shaft.scale.z = THICK[col];
    u.head.scale.setScalar(THICK[col] > 1 ? 1.2 : 1);
  }
  // 灰色虚线箭头：从 p0 沿 +x 到 x1
  function dashArrow(p0, x1) {
    const g = put(group, new THREE.Group(), ...p0), len = x1 - p0[0], n = Math.max(1, Math.floor((len - 0.3) / 0.36));
    for (let i = 0; i < n; i++) put(g, K.solid(new THREE.BoxGeometry(0.2, 0.075, 0.075), DGREY, { edges: false }), 0.1 + i * (len - 0.3) / n, 0, 0);
    const hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    hg.rotateZ(-Math.PI / 2);
    put(g, K.solid(hg, DGREY, { edges: false }), len - 0.15, 0, 0);
    return g;
  }
  // 线程小人：橙色（调用方线程），原点在脚底；名牌 nameAt = [x, y, z] 相对脚底
  function person(name, nameAt, nw = 1.0) {
    const g = put(group, new THREE.Group(), 0, 0, 0);
    g.add(K.cyl(0.16, 0.3, ORANGE, { rTop: 0.07, edges: false, seg: 16 }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.12, 16, 10), ORANGE, { edges: false }), 0, 0.42, 0));
    put(g, plate(name, nw, 0.5, NAME, { h: 0.05 }), ...nameAt);
    return noShadow(g);
  }

  // ── 地板
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));

  // ── ① 表头 head_：3 层已用（深色），上面 9 层还没用到（半透明薄片），顶上一块牌子写明一共 12 层
  const xh = colX(HEAD), xn = colX(NIL);
  put(group, K.box(BW + 0.14, 0.1, BD + 0.14, headC, 0.06), xh, FT, zc);
  for (let L = 0; L < 3; L++) put(group, K.box(BW, BH, BD, headC, 0.06), xh, yb(L), zc);
  const YT = yb(2) + BH + 0.04, THIN = 0.13, YTOP = YT + 9 * THIN;
  for (let i = 0; i < 9; i++) put(group, K.box(BW, 0.085, BD, headC, 0.06, { opacity: 0.5 }), xh, YT + i * THIN, zc);
  put(group, noShadow(plate(['最高 12 层', '9 层还空着'], BW, BD + 1.4, PAPER, { rot: true, h: 0.07 })), xh, YTOP, ZF - BD + (BD + 1.4) / 2);
  // 尽头 nullptr：一根半透明的柱子，前面一条灰色的条写明
  put(group, K.box(BW, 3 * HL - 0.12, BD, GREY, 0.06, { opacity: 0.5 }), xn, Y0, zc);
  put(group, K.box(SW, 0.1, ZS1 - (ZF - BD - 0.06), GREY, 0.04), xn, FT, (ZF - BD - 0.06 + ZS1) / 2);
  put(group, label('nullptr', '后面没有了'), xn, Y0 + 0.012, ZL);
  // 层号牌，表头和尽头各一排：平时灰色写"第 N 层"，查找时亮起 level = N，接链表时亮起 i = N（深灰名牌；这一步变了就是橙色）
  // （表头上挂左半边，给 x 让出右半边；尽头上挂右半边，离 peach 远一点，next 在那里改挂左半边）
  const gauge = [0, 1, 2].map((L) => [HEAD, NIL].map((c) => {
    const mk = (t, col) => put(group, tag(t, col, c === HEAD ? -1 : 1, { len: 2.0 }), ...tagAt(c, L));
    return { idle: mk('第 ' + L + ' 层', GREY), level: mk('level = ' + L, NAME), i: L < 2 ? mk('i = ' + L, NAME) : null };
  }));

  // ── ① ③ 节点：塔 + 记录条。原有的 6 个直接摆好；fig、lime 到"同一批的另外两条"那一步才出现
  const zb = ZF - BD - 0.06, later = {};
  KEYS.forEach((key, i) => {
    const c = i + 1, g = put(group, new THREE.Group(), colX(c), 0, 0);
    if (c === KIWI) return;
    put(g, K.box(SW, 0.1, ZS1 - zb, PAPER, 0.04), 0, FT, (zb + ZS1) / 2);
    put(g, label(key, '序号 ' + SEQ[i]), 0, Y0 + 0.012, ZL);
    for (let L = 0; L < HT[i]; L++) put(g, K.box(BW, BH, BD, nodeC, 0.06), 0, yb(L), zc);
    if (c === FIG || c === LIME) { later[c] = g; g.position.set(colX(c), 0, zc); g.children.forEach((o) => { o.position.z -= zc; }); }
  });

  // ── 新节点 kiwi：塔（2 层）+ 塔到记录条之间的那段纸条；记录条本身就是 key 卡片挪过来的。
  //    就在它真正的位置上；没接好时悬空 LIFT，没有指针指向它时半透明 + 虚线边
  const xk = colX(KIWI);
  const kiwiG = put(group, new THREE.Group(), xk, Y0, zc), runG = put(group, new THREE.Group(), xk, FT, zc);
  const kiwiParts = [0, 1].map((L) => put(kiwiG, ghostable(BW, BH, BD, nodeC), 0, L * HL, 0));
  { const z0 = -BD / 2 - 0.06, z1 = ZL - LL / 2 + 0.05 - zc; kiwiParts.push(put(runG, ghostable(SW - 0.04, 0.09, z1 - z0, PAPER), 0, 0, (z0 + z1) / 2)); }
  // Insert 自己的变量 x：套环套住第 1 层，名牌"新节点 x（Insert 里的）"像一面小旗立在节点顶上
  //（立得比第 2 层的箭头还高，免得挡住下面正在改的指针）
  const insX = put(kiwiG, new THREE.Group(), 0, 0, 0), FLAG = 1.58;
  insX.userData.belt = put(insX, K.box(BW + 0.12, 0.09, BD + 0.12, GREY, 0.06), 0, HL + 0.09, 0);
  put(insX, K.cyl(0.04, FLAG - HL - BH, NAME, { edges: false, seg: 8 }), 0, HL + BH, 0);
  put(insX, plate(['新节点 x', '（Insert 里的）'], 2.3, 1.05, NAME, { h: 0.06 }), 0, FLAG, 0);
  noShadow(insX);
  const iTags = [0, 1].map((L) => put(kiwiG, tag('i = ' + L, NAME, -1, { len: 1.1 }), 0, L * HL, BD / 2));   // 循环变量 i：挂在新节点正在接的那一层
  // 抽签（RandomHeight）：新节点将来的位置上的虚影 + 同一列地上的一列签
  const rhG = put(group, new THREE.Group(), xk, Y0 + LIFT, zc), rhC = put(group, new THREE.Group(), xk, FT, -1.08);
  for (let L = 0; L < 3; L++) put(rhG, ghostBox(BW, BH, BD, L < 2 ? nodeC : GREY, L < 2 ? 0.45 : 0.3), 0, L * HL, 0);
  [['第 1 层：一定有', nodeC], ['第 2 层：¼ 抽中', nodeC], ['第 3 层：没抽中，停', GREY], ['height = 2', GOLD]].forEach(([t, c], i) =>
    put(rhC, plate(t, 3.4, 0.62, c), 0, 0, (i - 1.5) * 0.68));

  // ── 假设那一步：另一个线程刚写进的 kiwi·104（1 层），插在 grape 和 kiwi·101 之间；连同两根假想的指向、一条横幅
  const xy = colX(HYP), hypoG = put(group, new THREE.Group(), 0, 0, 0);
  put(hypoG, ghostBox(HW, BH, BD, nodeC, 0.45), xy, Y0, zc);
  put(hypoG, ghostBox(1.1, 0.1, ZS1 - zb, PAPER, 0.5), xy, FT, (zb + ZS1) / 2);
  put(hypoG, label('kiwi', '序号 104', 0.72), xy + 0.04, Y0 + 0.012, ZL).traverse((o) => { o.renderOrder = 2; });   // 字画在半透明的纸条之后，免得被它洗淡
  hypoG.add(dashArrow(tail(GRAPE, 0), tip(HYP, 0)[0]), dashArrow(tail(HYP, 0), tip(KIWI, 0)[0]));
  const BANX = colX(LIME) - 0.2, BANZ = 2.0;
  const banner = put(group, plate(['假设：另一个线程', '此刻刚写进 kiwi·104', '（示例里没有这一条）'], 3.4, 1.8, PAPER, { h: 0.06 }), BANX, FT, BANZ);
  dashEdge(banner.children[0]);

  // ── ① 箭头：每个节点每一层的"下一个"。键 = '列:层'
  const arrows = {};
  [[0, 0, 1], [1, 0, 2], [2, 0, 3], [MANGO, 0, PEACH], [PEACH, 0, NIL], [0, 1, 2], [2, 1, GRAPE], [PEACH, 1, NIL], [0, 2, GRAPE], [GRAPE, 2, NIL],
    [CHERRY, 0, GRAPE], [FIG, 0, GRAPE], [GRAPE, 0, MANGO], [GRAPE, 1, PEACH], [KIWI, 0, MANGO], [KIWI, 1, PEACH], [LIME, 0, MANGO]].forEach(([a, L, b]) => {
    const g = arrows[a + ':' + L] = arrow(INK);
    aim(g, tail(a, L), tip(b, L));
    group.add(g);
  });
  // 被改掉的旧指针：留一根灰色的虚线箭头，看得出"原来指向谁"
  const ghosts = [[GRAPE, 0, MANGO], [GRAPE, 1, PEACH]].map(([a, L, b]) => dashArrow(tail(a, L), tip(b, L)[0]));

  // ── ② 变量名牌（深灰底白字；指针类带套环，套环平时中性灰，这一步挪动了就变橙）
  const xTag = put(group, tag('x', NAME, 1, { belt: true, beltY: 0.32, len: 1.0, flat: true }), 0, 0, 0);
  const nextTags = [1, -1].map((slot) => put(group, tag('next', NAME, slot, { belt: true, len: 1.1 }), 0, 0, 0));   // 右半 / 左半（只在尽头用）
  const prevTags = [0, 1, 2].map((L) => put(group, tag('prev[' + L + ']', GOLD, -1, { belt: true, beltC: GOLD }), ...tagAt(GRAPE, L)));
  // 另一个正在读的线程：橙色小人，旁边一块"读者"名牌（头顶上方是上一层的箭头，名牌只好放在身边）。两个，名牌一个朝前一个朝后
  const readers = [1, -1].map((s) => person('读者', [0, 0.02, s * 0.62], 0.9));
  // 正在插入的线程 A（写队列的队首）和旁边那把开着的大锁：只在讲"谁在写"的那一步出现
  const WRX = colX(LIME) + 0.2, writer = person(['线程 A（写）'], [0, 0.62, 0], 1.6);
  writer.position.set(WRX, FT, -0.5);
  const lockG = put(group, new THREE.Group(), WRX, FT, 1.0);
  lockG.add(K.box(0.62, 0.44, 0.34, GREY, 0.08));
  { const piv = put(lockG, new THREE.Group(), -0.2, 0.44 + 0.16, 0), arc = new THREE.TorusGeometry(0.2, 0.05, 8, 20, Math.PI);
    put(piv, K.solid(arc, GREY, { edges: false }), 0.2, 0.08, 0);
    for (const x of [0, 0.4]) put(piv, K.cyl(0.05, 0.12, GREY, { edges: false, seg: 10 }), x, -0.04, 0);
    piv.rotation.y = -1.0; }                      // 锁梁抬起、甩开 = 没人拿着
  put(lockG, plate('大锁：开着', 1.6, 0.5, GREY), 0, 0, 0.6);
  // 冻结的内存表：此刻不存在，留一个虚线边的空位
  const frozenG = put(group, ghostBox(3.6, 0.08, 1.3, PAPER, 0.5), 8.6, FT, 1.9);
  for (const [t, z] of [['冻结的内存表', -0.3], ['此刻没有', 0.3]]) put(frozenG, K.silk(t, 3.4, 0.6), 0, 0.092, z).renderOrder = 2;

  // ── ④ key 卡片：深灰框（变量名牌）+ 纸面。纸面和节点的记录条同样大小、同样格式
  function card(faces) {
    const g = put(group, new THREE.Group(), 0, FT, 0), frame = new THREE.Group();
    frame.add(K.at(K.box(SW + 0.2, 0.05, LL + 0.76, NAME, 0.06), 0, 0, 0.3));
    frame.add(K.at(K.silk('key', SW, 0.6, { ink: '#ffffff' }), 0, 0.062, 1.1));
    g.add(frame, K.box(SW, 0.1, LL, PAPER, 0.04));
    const silks = faces.map(([t, sub]) => put(g, label(t, sub), 0, 0.112, 0));
    return { g, frame, silks };
  }
  const rec = card([['kiwi', '序号 101']]);                          // 写入的那条记录
  const look = card([['kiwi', '序号 103'], ['lemon', '序号 103']]);   // 读的时候拼出来的查找键
  const cmpF = put(group, K.box(SW + 0.26, 0.06, LL + 0.26, ORANGE, 0.06), 0, FT, ZL);   // 正在被比较的那条记录条：橙边
  // 比较结果：墨色牌子，"节点的键·序号 对 要找的键·序号 → 结论"
  const VERD = {
    lt: [['grape·96 对 kiwi·101', '键更小 → 往右走'], 4.1],
    nil: [['空指针 对 kiwi·101', '算无穷大 → 不小于'], 3.8],
    ge1: [['peach·99 对 kiwi·101', '键更大 → 不小于'], 4.1],
    ge0: [['mango·98 对 kiwi·101', '键更大 → 不小于'], 4.1],
    r1: [['grape·96 对 kiwi·103', '键更小 → 往右走'], 4.1],
    r2: [['空指针 对 kiwi·103', '算无穷大 → 不小于'], 3.8],
    r3: [['kiwi·101 对 kiwi·103', '同键，序号大的在前 → 不小于'], 5.1],
    r4: [['kiwi·101 对 kiwi·103', '不小于，已到第 0 层 → 返回'], 5.1],
    h104: [['kiwi·104 对 kiwi·103', '104 更新，排在前面 → 越过它'], 5.1],
    hit: [['kiwi 对 kiwi', '用户键相同 → 就是它'], 3.8],
    l1: [['lime·103 对 lemon·103', '键更大 → 不小于，停'], 4.5],
    miss: [['lime 对 lemon', '用户键不同 → 没有'], 3.8],
  };
  const verdG = put(group, new THREE.Group(), 0, FT, ZV), verds = {};
  for (const k of Object.keys(VERD)) verds[k] = put(verdG, plate(VERD[k][0], VERD[k][1], 1.3, INK), 0, 0, 0);
  const verdX = (c, k) => Math.min(colX(c), W / 2 - (k ? VERD[k][1] : 4.1) / 2 - 0.15);
  const VALX = xk + 3.7, EXITX = 8.6;
  const valG = put(group, plate(['value = "7"', '找到了，返回 true'], 3.2, 1.3, GOLD), VALX, FT, ZV);
  const exitG = put(group, plate(['内存表里没有', '去磁盘上的表文件找'], 3.6, 1.3, GREY), EXITX, FT, ZV);

  // ── 这条记录的 15 个字节放大看，躺在 arena 的一段内存上。一个字节占 U 宽。只在讲字节的两步出现
  const U = 0.6, RX0 = -8.7, ZR = 2.2, ZN = 3.1, ZA = 3.95, ZZ = 3.0, zoomG = put(group, new THREE.Group(), RX0 + 7.5 * 0.6, FT, ZZ);
  const zput = (obj, x, y, z) => put(zoomG, obj, x - zoomG.position.x, y, z - zoomG.position.z);
  zput(K.box(15 * U + 0.3, 0.12, 2.9, GREY, 0.08), RX0 + 7.5 * U, 0, ZZ);
  const SEG = [[1, '12', '键长', '#e9ecef'], [4, 'kiwi', '键 · 4 字节', PAPER], [8, '序号 101 · 类型 1', '序号和类型 · 8 字节', GOLD],
    [1, '1', '值长', '#e9ecef'], [1, '7', '值', PAPER]];
  const segs = [], segX = [];
  SEG.reduce((x, [n, top, name, c]) => {
    const w = n * U, cx = x + w / 2;
    segs.push(zput(plate(top, w - 0.05, 1.0, c, { h: 0.26, r: 0.04 }), cx, 0.12, ZR));
    zput(K.silk(name, w - 0.02, 0.7, { rot: n === 1 }), cx, 0.132, ZN);
    segX.push(cx);
    return x + w;
  }, RX0);
  zput(K.silk('arena 里的一段内存 · 这条记录共 15 字节', 15 * U - 0.2, 0.66), RX0 + 7.5 * U, 0.132, ZA);

  // ── 状态 → 画面
  // 状态字段（都可省）：
  //   x [列, 层]        当前节点 / 当前层上的套环 + 名牌 x     next [列, 层]   next 的套环 + 名牌
  //   level / i 层号    两端亮哪块层号牌（i 还会挂在新节点正在接的那一层）   prev 0..3   已填的 prev（从 prev[2] 往下数）
  //   mv ['x', 'next', 'level', 'i', 'nx']   这一步挪动 / 赋值了的变量：套环或层号牌变橙（nx = Insert 的 x）
  //   card 列 | 'node'  记录卡片在哪一列的比较位，或已成为新节点的记录条；不给 = 还没有这张卡     frame 0|1  卡片的框（默认 1）
  //   look [字, 列]     查找键卡片                           cmp 列         哪条记录条正在被比较（橙边 + 结果牌）
  //   verdict           结果牌的字                           hot ['列:层']  橙色的箭头（这一步）   trail [...]  浅橙的箭头（之前）
  //   dim + lit [...]   把 hot / trail / lit 之外的箭头调淡到 0.35     readers [[x,y,z], …]  读者小人站在哪（最多两个）
  //   rh 抽签   node 新节点造出来了   out 'ghost' | 'hang'  新节点悬空（ghost 还半透明）   link 0..4 已做完几次指针赋值
  //   ghost 0|1 显示哪一层的旧指针   writer 线程 A 和大锁   more fig、lime 也接好了   zoom 15 个字节   zh 抬起键 / 标记 / 值三段
  //   val 取出的值   exit 去别处找   frozen 冻结表的空位   hypo 假设 kiwi·104
  const MOVERS = ['cx', 'nx', 'cd', 'lk', 'vd', 'r0', 'r1'];
  function pose(s) {
    const n = {}, mv = (k, p) => { n[k + 's'] = p ? 1 : 0; [n[k + 'x'], n[k + 'y'], n[k + 'z']] = p || [0, 0, 0]; };
    mv('cx', s.x && tagAt(...s.x));
    mv('nx', s.next && tagAt(...s.next));
    mv('cd', s.card == null ? null : s.card === 'node' ? [xk, FT, ZL] : [colX(s.card), FT, ZLANE]);
    mv('lk', s.look && [colX(s.look[1]), FT, ZLANE]);
    mv('vd', s.cmp != null && [verdX(s.cmp, s.verdict), FT, ZV]);
    n.cmx = s.cmp != null ? colX(s.cmp) : 0;
    mv('r0', s.readers && s.readers[0]);
    mv('r1', s.readers && s.readers[1]);
    n.cf = s.frame ?? 1;
    for (let L = 0; L < 3; L++) n['p' + L] = (s.prev || 0) >= 3 - L ? 1 : 0;
    const link = s.link || 0, keep = new Set([...(s.hot || []), ...(s.trail || []), ...(s.lit || [])]);
    n.lf = s.out ? 1 : 0;
    n.g0 = link >= 2 ? 1 : 0; n.g1 = link >= 4 ? 1 : 0;      // grape 的两根指针：0 = 指着原来的节点，1 = 指着新节点
    n.k0 = link >= 1 ? 1 : 0; n.k1 = link >= 3 ? 1 : 0;      // 新节点自己的两根指针：有没有
    n.h0 = s.ghost === 0 ? 1 : 0; n.h1 = s.ghost === 1 ? 1 : 0;
    n.m = s.more ? 1 : 0;
    n.rh = s.rh ? 1 : 0; n.nd = s.node ? 1 : 0; n.xn = s.node && s.out ? 1 : 0;
    n.i0 = s.node && s.i === 0 ? 1 : 0; n.i1 = s.node && s.i === 1 ? 1 : 0;
    n.zm = s.zoom ? 1 : 0; n.zh = s.zh ? 1 : 0; n.vl = s.val ? 1 : 0; n.ex = s.exit ? 1 : 0;
    n.wr = s.writer ? 1 : 0; n.fz = s.frozen ? 1 : 0; n.hy = s.hypo ? 1 : 0;
    for (const k of Object.keys(arrows)) n['a' + k] = s.dim && !keep.has(k) ? 0.35 : 1;
    return { n, d: { level: s.level, i: s.i, verdict: s.verdict, hot: new Set(s.hot || []), trail: new Set(s.trail || []),
      mv: new Set(s.mv || []), ghostN: s.out === 'ghost', nextHyp: !!s.next && s.next[0] === HYP, cmpHyp: s.cmp === HYP, look: s.look ? s.look[0] : null, nextLeft: !!s.next && s.next[0] === NIL } };
  }
  let ghostNow = null;
  function apply({ n, d }) {
    const hotC = (k) => (d.mv.has(k) ? ORANGE : null);
    xTag.position.set(n.cxx, n.cxy, n.cxz); vis(xTag, n.cxs); recolor(xTag.userData.belt, hotC('x') || GREY);
    nextTags.forEach((t, j) => {
      t.position.set(n.nxx, n.nxy, n.nxz); vis(t, (j === 1) === d.nextLeft ? n.nxs : 0); recolor(t.userData.belt, hotC('next') || GREY);
      t.userData.belt.scale.x = d.nextHyp ? (HW + 0.12) / (BW + 0.12) : 1;   // 套在窄一些的假设节点上
    });
    prevTags.forEach((t, L) => vis(t, n['p' + L]));
    iTags.forEach((t, L) => { vis(t, n['i' + L]); recolor(t.userData.tongue, hotC('i') || NAME); });
    gauge.forEach((ends, L) => ends.forEach((g) => {
      g.level.visible = d.level === L;
      recolor(g.level.userData.tongue, hotC('level') || NAME);
      if (g.i) { g.i.visible = d.i === L; recolor(g.i.userData.tongue, hotC('i') || NAME); }
      g.idle.visible = d.level !== L && d.i !== L;
    }));
    readers.forEach((r, j) => { r.position.set(n['r' + j + 'x'], n['r' + j + 'y'], n['r' + j + 'z']); vis(r, n['r' + j + 's']); });
    rec.g.position.set(n.cdx, n.cdy, n.cdz); vis(rec.g, n.cds); vis(rec.frame, n.cf);
    look.g.position.set(n.lkx, n.lky, n.lkz); vis(look.g, n.lks);
    look.silks[0].visible = d.look !== 'lemon'; look.silks[1].visible = d.look === 'lemon';
    cmpF.position.x = n.cmx; vis(cmpF, d.cmpHyp ? 0 : n.vds);   // 假设的那条纸条不描橙边：它是半透明的，橙边会把它染成橙色
    verdG.position.set(n.vdx, n.vdy, n.vdz); vis(verdG, d.verdict ? n.vds : 0);
    for (const k of Object.keys(verds)) verds[k].visible = d.verdict === k;
    for (const k of Object.keys(arrows)) tint(arrows[k], d.hot.has(k) ? ORANGE : d.trail.has(k) ? TRAIL : INK, n['a' + k]);
    const dy = LIFT * n.lf;
    kiwiG.position.y = Y0 + dy; vis(kiwiG, n.nd); vis(runG, n.nd); vis(insX, n.xn);
    recolor(insX.userData.belt, hotC('nx') || GREY);
    if (ghostNow !== d.ghostN) { ghostNow = d.ghostN; kiwiParts.forEach((m) => setGhost(m, ghostNow)); }
    vis(later[FIG], n.m); vis(later[LIME], n.m);
    const k0 = tail(KIWI, 0, dy), k1 = tail(KIWI, 1, dy);
    aim(arrows[CHERRY + ':0'], tail(CHERRY, 0), mix(tip(GRAPE, 0), tip(FIG, 0), n.m));
    aim(arrows[FIG + ':0'], tail(FIG, 0), mix(tail(FIG, 0), tip(GRAPE, 0), n.m));
    aim(arrows[LIME + ':0'], tail(LIME, 0), mix(tail(LIME, 0), tip(MANGO, 0), n.m));
    aim(arrows[GRAPE + ':0'], tail(GRAPE, 0), mix(tip(MANGO, 0), tip(KIWI, 0, dy), n.g0));
    aim(arrows[GRAPE + ':1'], tail(GRAPE, 1), mix(tip(PEACH, 1), tip(KIWI, 1, dy), n.g1));
    aim(arrows[KIWI + ':0'], k0, mix(k0, mix(tip(MANGO, 0), tip(LIME, 0), n.m), n.k0));
    aim(arrows[KIWI + ':1'], k1, mix(k1, tip(PEACH, 1), n.k1));
    vis(ghosts[0], n.h0); vis(ghosts[1], n.h1);
    vis(rhG, n.rh); vis(rhC, n.rh);
    vis(zoomG, n.zm); vis(valG, n.vl); vis(exitG, n.ex);
    vis(writer, n.wr); vis(lockG, n.wr); vis(frozenG, n.fz); hypoG.visible = n.hy > 0.5; vis(banner, n.hy);
    [1, 2, 4].forEach((i) => { segs[i].position.y = 0.12 + 0.1 * n.zh; });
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
    if (from.vds < 0.02) from.cmx = to.n.cmx; else if (to.n.vds < 0.02) to.n.cmx = from.cmx;
    K.tween(480, (t) => {
      if (me !== gen) return;
      const n = {};
      for (const k of Object.keys(to.n)) n[k] = from[k] + (to.n[k] - from[k]) * t;
      cur = { n, d: to.d };
      apply(cur);
    });
  }

  // ── 小步骤
  const xAt = (c, L) => [colX(c) + 0.31, yb(L) + 0.4, ZF + 0.5];                                  // 标注锚点：x 的名牌上
  const nextAt = (c, L) => [colX(c) + (c === NIL ? -0.31 : 0.31), yb(L) + 0.18, ZF + 0.55];         // next 的名牌上
  const prevAt = (L) => [colX(GRAPE) - 0.31, yb(L) + 0.18, ZF + 0.75];                             // prev[L] 的名牌上
  const mid = (a, b, t = 0.5) => mix(a, b, t);
  const on = (p) => [p[0], p[1] + 0.04, p[2]];                       // 小人站在箭头上
  const lane = (c) => [colX(c), Y0, ZLANE], verdAt = (c, k) => [verdX(c, k), FT + 0.1, ZV];
  const colsView = (c0, c1, z0, z1, h) => [colX(c0) - 1.3, z0, colX(c1) + 1.3, z1, h];
  const VL = [xh - 1.6, -3.6, colX(GRAPE) + 1.3, 4.8, 3.5], VR = [colX(GRAPE) - 2.0, -3.6, xn + 1.0, 4.8, 2.4];   // 左半（表头…grape）/ 右半（grape…尽头）
  const VALL = [-W / 2 + 0.3, -3.6, W / 2 - 0.3, 1.0, 3.5];                                                        // 整张跳表（不含前面的空地）
  const VK0 = [colX(GRAPE) - 0.8, -3.6, colX(MANGO) + 0.8, -0.6, 2.4], VK1 = [colX(GRAPE) - 0.8, -3.6, colX(PEACH) + 0.8, -0.6, 2.4];              // 接指针的近景
  const H1 = ['0:2'], H2 = ['0:2', '5:2'], H3 = ['0:2', '5:2', '5:1'];
  const NEW = { card: 'node', prev: 3, node: 1, dim: 1 }, DONE = { card: 'node', frame: 0, node: 1, link: 4, more: 1 };
  const kTop = (L, dy = LIFT) => [xk, yb(L) + BH + dy, zc];          // 新节点第 L 层那一块的顶面中心
  const steps = [
    { title: '先认识这张表',
      text: '内存表：最新写入的数据先放在内存里的一张有序表，它的结构叫跳表。每根绿柱是一个节点，按键从小到大排，柱前的纸条是它存的那条记录。柱子有几层高，每层就有一根箭头指向这一层的下一个节点：最底层把所有节点串起来，越高的层跨得越远。',
      code: ['db/skiplist.h', 175, 176],
      view: VALL,
      state: {},
      notes: [
        { at: [colX(GRAPE), yb(2) + BH, zc], title: '节点和层数', text: 'grape 这个节点有 3 层，apple 只有 1 层。层数是插入时随机抽的，后面会演。' },
        { at: mid(tail(HEAD, 2), tip(GRAPE, 2), 0.6), title: '每层的下一个', text: '最上面那根：第 2 层从表头直接指到 grape，跨过了三个矮节点。查找靠它少走很多步。' },
        { at: [xh, YTOP + 0.08, zc], title: '表头和尽头', text: '最左的深色柱是表头，不存记录，一次建满 12 层（上限）；最右的灰柱表示“后面没有了”。' },
      ] },
    { title: '把记录编码成一串字节',
      view: [RX0 - 0.6, 1.0, xk + 1.3, 4.8, 1.0],
      text: '这一批要写三条：kiwi、fig、lime，序号 101、102、103。序号是每条写入领到的先后编号，和键的大小无关；同一个键有新旧几条时靠它分新旧。先看第一条 Put("kiwi", "7")：MemTable::Add 向 arena（内存表自己的内存池：一块块向系统要，块里只往后切）要 15 个连续的字节，依次写进键长、键、8 字节的“序号和类型”、值长、值。键长写的是 12：排序用的键 = kiwi 这 4 个字节 + 后面那 8 个字节。',
      code: ['db/memtable.cc', 86, 98],
      state: { card: KIWI, zoom: 1 },
      notes: [
        { at: [segX[2], FT + 0.38, ZR], title: '序号和类型', text: '序号 101 左移 8 位，空出最低一个字节放类型：1 是普通值，0 是删除标记。金色 = 写定之后不再改。' },
        { at: [RX0 + 7.5 * U, FT + 0.13, ZZ + 0.6], title: '内存从 arena 切', text: '记录和节点都从 arena 里一段段切出来，中途不单独归还，整张表销毁时一起还。' },
        { at: lane(KIWI), title: '同一条记录', text: '这张卡片是它的缩略：键和序号，深灰框上印着变量名 key。接下来拿它到跳表里找位置。' },
      ] },
    { title: '从表头的最高层出发',
      view: [VL[0], VL[1], VL[2], 3.6, VL[4]],
      text: '编码好的记录交给跳表的 Insert，它先调 FindGreaterOrEqual 找位置：第一个不比 kiwi 小的节点。x 是当前站的节点，从表头开始；level 是当前所在的层，从目前用到的最高层（第 2 层）开始。',
      code: ['db/skiplist.h', 262, 263],
      state: { card: HEAD, x: [HEAD, 2], level: 2, mv: ['x', 'level'] },
      notes: [
        { at: xAt(HEAD, 2), title: 'x：当前节点', text: '深灰名牌写着变量名。套环套在哪个节点的哪一层，查找就正站在那里；套环变橙 = 这一步它动了。' },
        { at: [xh - 0.31, yb(2) + 0.18, ZF + 1.2], title: 'level：当前层', text: '层号从 0 数起。现在最高的节点（grape）有 3 层，所以从第 2 层起步。表的两端各有一排层号牌，亮的那块就是 level。' },
        { at: lane(HEAD), title: 'key：要找的键', text: 'kiwi，序号 101。每次比较都把它拿到被比的节点跟前。' },
      ] },
    { title: '看下一个节点：grape',
      view: VL,
      text: '读出 x 在这一层的“下一个”，叫 next：表头在第 2 层直接指向 grape。把 grape 和要找的 kiwi 比一比：先比键，grape 排在 kiwi 前面，更小。',
      code: ['db/skiplist.h', 265, 266],
      state: { card: GRAPE, x: [HEAD, 2], level: 2, next: [GRAPE, 2], cmp: GRAPE, verdict: 'lt', hot: H1, mv: ['next'] },
      notes: [
        { at: mid(tail(HEAD, 2), tip(GRAPE, 2)), title: '正在读的指针', text: '橙色 = 这一步读的那根：表头第 2 层的“下一个”。' },
        { at: nextAt(GRAPE, 2), title: 'next', text: 'x 在这一层的下一个节点，就是这次要比的对象。' },
        { at: verdAt(GRAPE, 'lt'), title: '比较结果', text: '橙边的 grape·96 对卡片上的 kiwi·101。键不同时只看键；键相同才轮到序号。' },
      ] },
    { title: '更小，x 往右走一格',
      view: VL,
      text: '下一个节点比要找的键小，说明目标还在更右边，于是 x = next，x 站到 grape 上。层号不变，还在第 2 层。这一步就越过了三个节点。',
      code: ['db/skiplist.h', 267, 268],
      state: { card: GRAPE, x: [GRAPE, 2], level: 2, trail: H1, mv: ['x'] },
      notes: [{ at: xAt(GRAPE, 2), title: 'x 到了 grape', text: '套环从表头移到 grape 的第 2 层。刚才那根箭头变成浅橙：走过的路。比较牌和 next 用完收走了。' }] },
    { title: '再看下一个：到头了',
      view: VR,
      text: 'grape 在第 2 层后面没有节点了，next 是空指针。规矩是空指针算无穷大，比任何键都大，所以这次的结果是“不小于”，不能再往右走。',
      code: ['db/skiplist.h', 253, 256],
      state: { card: NIL, x: [GRAPE, 2], level: 2, next: [NIL, 2], cmp: NIL, verdict: 'nil', hot: ['5:2'], trail: H1, mv: ['next'] },
      notes: [
        { at: nextAt(NIL, 2), title: '空指针', text: '这一层的链到此为止。把它当成无穷大，循环里就不用单独处理“走到头”。' },
        { at: mid(tail(GRAPE, 2), tip(NIL, 2)), title: '正在读的指针', text: 'grape 第 2 层的“下一个”：空。' },
      ] },
    { title: '记下 prev[2]，降一层',
      view: VR,
      text: '这一层走不动了：把 x 记进 prev[2]，意思是“在第 2 层，新节点的前一个是 grape”，接链表时要用。然后 level 减 1（两端的层号牌从第 2 层换到第 1 层），x 不换节点，改到第 1 层接着找。',
      code: ['db/skiplist.h', 269, 276],
      state: { card: GRAPE, x: [GRAPE, 1], level: 1, prev: 1, trail: H2, mv: ['x', 'level'] },
      notes: [
        { at: prevAt(2), title: '记下 prev[2]', text: '金色 = 记下之后不再动。prev 数组有 12 格，这次查找会从上往下填 3 格。' },
        { at: xAt(GRAPE, 1), title: 'x 降到第 1 层', text: '节点没换，只是改看它第 1 层的指针。' },
        { at: [xn + 0.31, yb(1) + 0.18, ZF + 1.2], title: 'level = 1', text: '层号牌亮到第 1 层，变橙表示这一步改了它。' },
      ] },
    { title: '第 1 层：看 peach',
      view: VR,
      text: '第 1 层里 grape 的下一个是 peach，越过了 mango。peach 排在 kiwi 后面，键更大，不小于。',
      code: ['db/skiplist.h', 265, 266],
      state: { card: PEACH, x: [GRAPE, 1], level: 1, prev: 1, next: [PEACH, 1], cmp: PEACH, verdict: 'ge1', hot: ['5:1'], trail: H2, mv: ['next'] },
      notes: [
        { at: mid(tail(GRAPE, 1), tip(PEACH, 1)), title: '正在读的指针', text: 'grape 第 1 层的“下一个”指向 peach。' },
        { at: verdAt(PEACH, 'ge1'), title: '比较结果', text: 'peach·99 对 kiwi·101：键更大，所以不能往右走。' },
      ] },
    { title: '记下 prev[1]，再降层',
      view: VR,
      text: '和上一层一样处理：prev[1] 记下 grape，level 再减 1，到第 0 层。x 仍然站在 grape 上。',
      code: ['db/skiplist.h', 269, 276],
      state: { card: GRAPE, x: [GRAPE, 0], level: 0, prev: 2, trail: H3, mv: ['x', 'level'] },
      notes: [
        { at: prevAt(1), title: '记下 prev[1]', text: '第 1 层里，新节点的前一个也是 grape。' },
        { at: xAt(GRAPE, 0), title: 'x 降到第 0 层', text: '最底层：这一层串着全部节点。' },
      ] },
    { title: '第 0 层：找到位置',
      view: VR,
      text: '照此类推：第 0 层里 grape 的下一个是 mango，键更大，不小于，prev[0] 记下 grape。这回已经是第 0 层，没法再降，函数返回 mango：它就是第一个不比 kiwi 小的节点，新节点要插在 grape 和 mango 之间。',
      code: ['db/skiplist.h', 265, 272],
      state: { card: MANGO, x: [GRAPE, 0], level: 0, prev: 3, next: [MANGO, 0], cmp: MANGO, verdict: 'ge0', hot: ['5:0'], trail: H3, mv: ['next'] },
      notes: [
        { at: prevAt(0), title: 'prev 填齐了', text: '三层的前驱都是 grape。接链表时每一层只动 prev 里记下的那个节点。' },
        { at: nextAt(MANGO, 0), title: '返回的就是它', text: '橙色是这一步读的那根，浅橙是前面读过的 3 根：一共比了 4 次。' },
      ] },
    { title: '抽签定新节点几层',
      view: colsView(GRAPE, MANGO, -3.9, 0.6, 2.6),
      text: 'RandomHeight 从 1 层起，每次有四分之一的概率再加一层，抽不中就停，上限 12 层。这次第一下抽中、第二下没中，height = 2。2 没超过现在的最高层 3，表头不用动。查找用过的 x、level、next 随函数返回都收走了；prev 留着，新节点只有 2 层，接下来用到的是 prev[0] 和 prev[1]，prev[2] 用不上。',
      code: ['db/skiplist.h', 242, 246],
      state: { card: KIWI, prev: 3, rh: 1 },
      notes: [
        { at: [xk, yb(1) + BH / 2 + LIFT, zc], title: 'height = 2', text: '半透明、虚线边的是还没造出来的节点，就画在它将来的位置：grape 和 mango 之间。两层；最上面灰色那块是没抽中的第 3 层。' },
        { at: [xk, FT + 0.08, -1.08 - 0.34], title: '每升一层 ¼', text: '所以平均四分之三的节点是 1 层，每高一层数量约减到四分之一，高层的箭头才能跨得远。' },
      ] },
    { title: '造出新节点',
      view: colsView(GRAPE, LIME, -3.9, 1.8, 2.6),
      text: 'NewNode 向 arena 要一块内存：一个指向那条 15 字节记录的指针，加上 2 个“下一个”指针。Insert 把它存进自己的变量 x，和刚才查找里的 x 不是同一个变量。此刻没有任何指针指向它，别的线程看不见，所以画成半透明、悬在它的位置上。干这些活的是线程 A；不会有第二个线程同时往里插：跳表要求写操作由外面保证一次一个（skiplist.h:11），LevelDB 写内存表时放开了大锁，靠写队列保证只有队首在写（db_impl.cc:1230-1235，见写队列零件）。',
      code: ['db/skiplist.h', 180, 185],
      state: { ...NEW, dim: 0, out: 'ghost', writer: 1, mv: ['nx'] },
      notes: [
        { at: [xk, Y0 + LIFT + FLAG + 0.08, zc], title: 'Insert 里的 x', text: '立在节点上的名牌“新节点 x”：Insert 自己的变量，套环套着刚造出的节点；套环变橙 = 这一步刚赋值。' },
        { at: [xk, Y0, ZL], title: '键指向那条记录', text: '节点里不存键的内容，只存一个指针，指向前面编码好的那 15 个字节。' },
        { at: [WRX, FT + 0.4, -0.5], title: '只有线程 A 在写', text: '橙色小人是线程 A，此刻是写队列的队首。大锁开着（灰色、锁梁甩开）：读的线程在跳表里查找时不拿锁，写的线程靠写队列一个接一个来。' },
      ] },
    { title: '第 0 层：新节点先指出去',
      view: VK0,
      text: '循环从 i = 0 开始，每层做两件事。第一件：把新节点第 0 层的“下一个”填成 prev[0]（grape）此刻的下一个，也就是 mango。这时还没有指针指向新节点，正在读的线程（橙色小人“读者”）看不到它，照旧从 grape 走到 mango。所以这一笔用不带屏障的普通写入（NoBarrier_SetNext）就够：此刻没人读得到它，下一步用带屏障的写入公布新节点时，这一笔会跟着一起被看见（skiplist.h:361-362）。',
      code: ['db/skiplist.h', 360, 363],
      state: { ...NEW, out: 'ghost', link: 1, i: 0, hot: ['6:0'], lit: ['5:0'], mv: ['i'], readers: [on(mid(tail(GRAPE, 0), tip(MANGO, 0), 0.2))] },
      notes: [
        { at: mid(tail(KIWI, 0, LIFT), tip(MANGO, 0)), title: '新写的指针', text: '橙色：新节点第 0 层 → mango。照抄的是 grape 此刻指向的那个节点。' },
        { at: mid(tail(GRAPE, 0), tip(MANGO, 0), 0.75), title: '旧链原封不动', text: 'grape → mango 还在，从悬空的新节点底下穿过。别的箭头调淡了，只留这一步相关的两根。' },
        { at: on(mid(tail(GRAPE, 0), tip(MANGO, 0), 0.2)), title: '读者', text: '读的线程不和写的线程互相等待，随时可能正沿着这条链走。此刻它走的是旧路。' },
      ] },
    { title: '第 0 层：再改 grape',
      view: VK0,
      text: '第二件：把 grape 第 0 层的“下一个”从 mango 改成新节点。这一笔用 SetNext，是“发布”式写入：别的线程一旦读到这个新指针，也一定看得到在它之前写好的内容，也就是新节点的记录和它的“下一个”（skiplist.h:157-161）。要是顺序反过来、先改 grape，后到的读者就会站在一个“下一个”还没填的节点上。',
      code: ['db/skiplist.h', 364, 364],
      state: { ...NEW, out: 'hang', link: 2, ghost: 0, i: 0, hot: ['5:0'], trail: ['6:0'],
        readers: [on(mid(tail(GRAPE, 0), tip(MANGO, 0), 0.8)), on(mid(tail(GRAPE, 0), tip(KIWI, 0, LIFT), 0.45))] },
      notes: [
        { at: mid(tail(GRAPE, 0), tip(KIWI, 0, LIFT), 0.8), title: '改掉的这一根', text: '橙色是现在的指向（新节点），灰色虚线是原来的指向（mango）。从这一刻起新节点能被走到，画成实心；第 1 层还没接，所以还悬着。' },
        { at: on(mid(tail(GRAPE, 0), tip(MANGO, 0), 0.8)), title: '先到的读者', text: '改之前就读了 grape 的指针，手里拿的是旧指向，直接到 mango。它没看到新节点，也没有走错。' },
        { at: on(mid(tail(GRAPE, 0), tip(KIWI, 0, LIFT), 0.45)), title: '后到的读者', text: '改之后才读，走 grape → 新节点 → mango。新节点的“下一个”上一步已经填好，发布式写入保证它看得到。' },
      ] },
    { title: '第 1 层：新节点先指出去',
      view: VK1,
      text: 'i = 1，同样两件事。先把新节点第 1 层的“下一个”填成 prev[1]（grape）在第 1 层的下一个：peach。新节点已经在第 0 层的链里，但第 1 层还没有指针指向它；在第 1 层读的线程照旧从 grape 跳到 peach。',
      code: ['db/skiplist.h', 360, 363],
      state: { ...NEW, out: 'hang', link: 3, i: 1, hot: ['6:1'], lit: ['5:1'], trail: ['5:0', '6:0'], mv: ['i'], readers: [on(mid(tail(GRAPE, 1), tip(PEACH, 1), 0.16))] },
      notes: [
        { at: mid(tail(KIWI, 1, LIFT), tip(PEACH, 1)), title: '新写的指针', text: '橙色：新节点第 1 层 → peach。浅橙是上两步在第 0 层写好的两根。' },
        { at: on(mid(tail(GRAPE, 1), tip(PEACH, 1), 0.16)), title: '读者', text: '第 1 层的旧路 grape → peach 没变，从新节点的两块之间穿过。它要找的键若在这两者之间，降到第 0 层时仍会经过新节点。' },
      ] },
    { title: '第 1 层：再改 grape',
      view: VK1,
      text: '把 grape 第 1 层的“下一个”从 peach 改成新节点，同样是发布式写入，读者同样两条路都接得上。两层都接好，循环结束。prev[2] 没派上用场：新节点只有 2 层。',
      code: ['db/skiplist.h', 364, 365],
      state: { ...NEW, out: 'hang', link: 4, ghost: 1, i: 1, hot: ['5:1'], trail: ['5:0', '6:0', '6:1'],
        readers: [on(mid(tail(GRAPE, 1), tip(PEACH, 1), 0.72)), on(mid(tail(GRAPE, 1), tip(KIWI, 1, LIFT), 0.3))] },
      notes: [
        { at: mid(tail(GRAPE, 1), tip(KIWI, 1, LIFT), 0.8), title: '改掉的这一根', text: '橙色是现在的指向（新节点），灰色虚线是原来的指向（peach）。' },
        { at: on(mid(tail(GRAPE, 1), tip(KIWI, 1, LIFT), 0.3)), title: '后到的读者', text: '走 grape → 新节点 → peach；先到的那个照旧直接到 peach。' },
      ] },
    { title: 'kiwi 接好了',
      view: colsView(GRAPE, PEACH, -3.9, 1.0, 2.0),
      text: 'kiwi 写完了：新节点不再悬着，和别的节点没有区别。整个过程没有删除、也没有搬动任何节点，老节点里只改了 grape 的两根指针（浅橙的 4 根是这次写过的指针）。源码开头写明：节点接进表以后，除了“下一个”指针，内容不再改；节点也不会被删，直到整张表销毁。',
      code: ['db/skiplist.h', 18, 26],
      state: { card: 'node', frame: 0, node: 1, link: 4, trail: ['5:0', '5:1', '6:0', '6:1'] },
      notes: [
        { at: kTop(1, 0), title: 'kiwi · 101', text: '2 层：第 0 层在 grape 和 mango 之间，第 1 层在 grape 和 peach 之间。' },
        { at: mid(tail(GRAPE, 1), tip(KIWI, 1)), title: 'grape 改过的两根', text: '原来分别指向 mango 和 peach，现在都指向 kiwi。' },
      ] },
    { title: 'fig、lime 也插好了',
      text: '时间往后跳一点：同一批里还有 fig（序号 102）和 lime（序号 103），线程 A 照同样的过程各插了一遍（编码、找位置、抽签、接指针），这里不再重演。两个都抽到 1 层，所以只接进第 0 层。到这里三条写入都进了内存表，表里共 9 条，最新的序号是 103。',
      code: ['db/write_batch.cc', 121, 124],
      view: colsView(CHERRY, MANGO, -3.9, 1.0, 2.2),
      state: { ...DONE, hot: ['3:0', '4:0', '6:0', '7:0'] },
      notes: [
        { at: [colX(FIG), yb(0) + BH, zc], title: 'fig · 102', text: '插在 cherry 和 grape 之间，1 层：cherry 第 0 层改指 fig，fig 指向 grape。橙色是这两次插入写的 4 根指针。' },
        { at: [colX(LIME), yb(0) + BH, zc], title: 'lime · 103', text: '插在 kiwi 和 mango 之间，1 层：kiwi 第 0 层改指 lime，lime 指向 mango。' },
      ] },
    { title: '读 kiwi：到 grape',
      view: VL,
      text: '三条写入提交之后，来了一次 Get("kiwi")。查找键 = kiwi + 此刻最新的序号 103，意思是“只看序号不超过 103 的数据”，后面会举例。MemTable::Get 调 Seek，里面就是刚才那个 FindGreaterOrEqual，只是不记 prev。第一跳和写入时一样：表头第 2 层的下一个是 grape，键更小，x 走到 grape。',
      code: ['db/memtable.cc', 102, 105],
      state: { ...DONE, look: ['kiwi', GRAPE], x: [GRAPE, 2], level: 2, cmp: GRAPE, verdict: 'r1', hot: H1, mv: ['x', 'level'] },
      notes: [
        { at: lane(GRAPE), title: '查找键', text: '键 kiwi + 序号 103。写入时那张卡片是 kiwi·101，这张是读的人带来的。' },
        { at: xAt(GRAPE, 2), title: 'x 到了 grape', text: '这一步把“比较”和“走过去”画在了一起：比的是 grape，结果是更小。' },
      ] },
    { title: '第 2 层到头，降一层',
      view: VR,
      text: 'grape 在第 2 层后面是空指针，算无穷大，不小于。读的时候没有 prev 要记，直接把 level 减 1：x 留在 grape，改看第 1 层。',
      code: ['db/skiplist.h', 269, 276],
      state: { ...DONE, look: ['kiwi', NIL], x: [GRAPE, 1], level: 1, next: [NIL, 2], cmp: NIL, verdict: 'r2', hot: ['5:2'], trail: H1, mv: ['x', 'level', 'next'] },
      notes: [
        { at: nextAt(NIL, 2), title: '刚比过的 next', text: '第 2 层的尽头。' },
        { at: xAt(GRAPE, 1), title: 'x 降到第 1 层', text: '层号牌也换到了第 1 层。' },
      ] },
    { title: '同一个键：比序号',
      view: VR,
      text: '第 1 层里 grape 的下一个就是 kiwi 节点。键相同，这时才比序号：规则是序号大的排前面。查找键带着 103，排在 101 这条的前面，所以这个节点不小于查找键，不往右走，再降一层。',
      code: ['db/dbformat.cc', 52, 61],
      state: { ...DONE, look: ['kiwi', KIWI], x: [GRAPE, 0], level: 0, next: [KIWI, 1], cmp: KIWI, verdict: 'r3', hot: ['5:1'], trail: H2, mv: ['x', 'level', 'next'] },
      notes: [
        { at: verdAt(KIWI, 'r3'), title: '比较结果', text: '节点 kiwi·101 对查找键 kiwi·103：同一个键，103 排在 101 前面，所以节点不小于查找键。' },
        { at: nextAt(KIWI, 1), title: '刚比过的 next', text: 'grape 第 1 层的下一个：写入时接上的那根指针。' },
        { at: xAt(GRAPE, 0), title: 'x 降到第 0 层', text: '还站在 grape 上。' },
      ] },
    { title: '第 0 层：停在 kiwi',
      view: VR,
      text: '第 0 层里 grape 的下一个还是 kiwi，同样不小于。已经是第 0 层，返回这个节点。一共比了 4 次，路线和写入时一样：先在高层大步跨，再一层层降下来。',
      code: ['db/skiplist.h', 269, 272],
      state: { ...DONE, look: ['kiwi', KIWI], x: [GRAPE, 0], level: 0, next: [KIWI, 0], cmp: KIWI, verdict: 'r4', hot: ['5:0'], trail: H3, mv: ['next'] },
      notes: [
        { at: nextAt(KIWI, 0), title: '返回的节点', text: 'next 落在 kiwi 的第 0 层，Seek 就停在这里。' },
        { at: mid(tail(GRAPE, 0), tip(KIWI, 0)), title: '读过的指针', text: '橙色是这一步读的；浅橙是前面读过的 3 根：表头→grape、grape→空、grape→kiwi（第 1 层）。' },
      ] },
    { title: '假设：此刻又写进 kiwi·104',
      view: colsView(GRAPE, LIME, -3.9, 4.8, 2.0),
      text: '假设（示例里没有这件事）：就在这次读的同时，另一个线程给 kiwi 写了个新值，序号 104，抽到 1 层。同一个键序号大的排前面，所以它插在 grape 和 kiwi·101 之间。这次读带着 103：kiwi·104 对查找键 kiwi·103，104 更新、排在前面，算“更小”，x 越过它；下一个 kiwi·101 不小于，停在 101，读到的还是 "7"。带序号 = 只看这一刻以前的数据。',
      code: ['db/memtable.cc', 113, 115],
      state: { ...DONE, hypo: 1, dim: 1, look: ['kiwi', HYP], x: [GRAPE, 0], level: 0, next: [HYP, 0], cmp: HYP, verdict: 'h104', trail: H3, mv: ['next'] },
      notes: [
        { at: [BANX, FT + 0.1, BANZ], title: '这是假设', text: '虚线边、半透明的节点和虚线箭头都是假想的：示例数据里只有 kiwi·101。' },
        { at: verdAt(HYP, 'h104'), title: '越过 104', text: '比 103 更新的版本排在更前面，查找从它身上越过去。' },
        { at: [xk, yb(1) + BH, zc], title: '停在 101', text: '越过 104 之后，下一个就是 kiwi·101，不小于查找键，停下。' },
      ] },
    { title: '核对键，看类型，取值',
      view: [RX0 - 0.6, -1.1, VALX + 1.8, 4.8, 1.2],
      text: '回到真实情况（没有 104 那一条）。Seek 只保证“不小于”，停下的节点未必就是要找的键，所以再比一次用户键（不带序号的键）：kiwi = kiwi，是它。然后看那 8 个字节里最低的一个字节：1 是普通值，就把后面的值 "7" 拷出来返回；如果是 0（删除标记），就回答“已删除”。',
      code: ['db/memtable.cc', 116, 127],
      state: { ...DONE, look: ['kiwi', KIWI], next: [KIWI, 0], cmp: KIWI, verdict: 'hit', zoom: 1, zh: 1, val: 1 },
      notes: [
        { at: [segX[1], FT + 0.6, ZR], title: '用户键相同', text: '去掉末尾 8 个字节，剩下的就是用户键，用用户的比较器（默认是逐字节比）和要找的键比。' },
        { at: [segX[2], FT + 0.6, ZR], title: '类型是 1', text: '普通值。删除在这里也是一条记录，只是类型为 0。' },
        { at: [segX[4], FT + 0.6, ZR], title: '取出值', text: '按“值长”读出后面的 1 个字节："7"。金色牌子是交还给调用方的结果。' },
      ] },
    { title: '读 lemon：同样的走法',
      view: VR,
      text: '换一个键：Get("lemon")，查找键 = lemon + 103。走法一样，这里一次画出整条路线：第 2 层表头 → grape，到头，降到第 1 层；grape → kiwi（kiwi 比 lemon 小，x 走到 kiwi）；kiwi 的下一个 peach 不小于，降到第 0 层；kiwi 的下一个是 lime，不小于，停。',
      code: ['db/skiplist.h', 264, 277],
      state: { ...DONE, look: ['lemon', LIME], x: [KIWI, 0], level: 0, next: [LIME, 0], cmp: LIME, verdict: 'l1', hot: ['6:0'], trail: ['0:2', '5:2', '5:1', '6:1'], mv: ['x', 'next'] },
      notes: [
        { at: xAt(KIWI, 0), title: 'x 停在 kiwi', text: '第 1 层从 grape 走到 kiwi，再降到第 0 层。' },
        { at: nextAt(LIME, 0), title: '返回的节点', text: '第一个不小于 lemon 的是 lime（le 在 li 前面）。' },
        { at: mid(tail(KIWI, 1), tip(PEACH, 1)), title: '读过的指针', text: '浅橙的 4 根加橙色的最后一根，比了 5 次。' },
      ] },
    { title: '不是它：去磁盘上找',
      view: colsView(KIWI, NIL, -3.9, 4.8, 2.0),
      text: '核对用户键：lime ≠ lemon，说明内存表里没有 lemon，Get 返回 false。调用方接着找冻结的内存表（写满后不再改、等着写成文件的那一张），此刻没有这张表；于是去磁盘上的表文件（内存表刷到磁盘上的、不再修改的有序文件）里找。',
      code: ['db/db_impl.cc', 1148, 1153],
      state: { ...DONE, look: ['lemon', LIME], next: [LIME, 0], cmp: LIME, verdict: 'miss', exit: 1, frozen: 1, trail: ['0:2', '5:2', '5:1', '6:1', '6:0'] },
      notes: [
        { at: verdAt(LIME, 'miss'), title: '不小于，但不是它', text: '停下的节点键不同，就是没有。' },
        { at: [EXITX, FT + 0.1, 1.9], title: '冻结的内存表：没有', text: '虚线边的空位：写满之后会有一张冻结的内存表排在这里，此刻还没有，跳过。' },
        { at: [EXITX, FT + 0.1, ZV], title: '往下找', text: '内存表只是第一站：先内存表，再冻结的内存表，最后是磁盘上的表文件。后面的事在表文件那几个零件里演。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 3.6,
    title: '一条记录怎么写进来、怎么被读到',
    intro: '这是一次写入的后半段和随后的两次读。前面在写队列那个零件里，线程 A 当上队首，把 kiwi、fig、lime 三条 Put 合成一批（序号 101–103）写进了日志；现在 A 把它们逐条插进内存表。之后 Get("kiwi") 和 Get("lemon") 先到内存表里找，找不到再往冻结的内存表和磁盘上的表文件找。本场景另有一个约定：悬空的节点是还没接好的新节点。',
    steps, set,
  };
}
