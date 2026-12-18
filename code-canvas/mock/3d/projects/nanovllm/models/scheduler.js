// 调度器 Scheduler（nanovllm/engine/scheduler.py）—— 比喻：一张调度台。后排两条传送带首尾在右边接成一个"U"，
// 前面一个"这一步"的托盘，右后角一根预算刻度柱，托盘左边一个 prefill / decode 两档开关。
//
// 部件 → 源码（nanovllm/engine/scheduler.py，除非另注）
//   后排传送带"等待"   self.waiting: deque（16）。新请求从左边队尾进 append（23）；排头在右端（挡板那头），
//                      prefill 从排头看起 waiting[0]（31），算完的 popleft 移去运行队列（50–51）
//   前排传送带"运行"   self.running: deque（17）。从右边入口 append 进来（51），往左走，排头在左端挡板那头；
//                      decode 从排头 popleft（59），排完 extendleft 原样放回排头（72）
//   右端交接口         两条队伍在这里接上：prefill 算完的从等待排头出来、进运行队尾（50–51）；
//                      抢占时运行队尾 pop 出来（62），退回等待最前面 appendleft（79）
//   白色小方块（字母）  一条请求 Sequence，印着 A/B/C/D
//   墨色箭头 + 墨色垫圈 被抢占的那条：preempt(self.running.pop())（62、75–79）
//   刻度柱             这一步的 token 预算 max_num_batched_tokens（12；演示 512，nanovllm/config.py:9），
//                      剩多少 = remaining（32），柱里的料随 num_batched_tokens（47）减少；decode 不看预算，柱子灰掉（57–70）
//   托盘里的橙色票     scheduled_seqs（26、52、70）：这一步挑中的序列 + 各算几个 num_scheduled_tokens（46、67）
//   两档开关           schedule() 的第二个返回值 is_prefill：排上任何 prefill 就返回 True（54–55），否则走 decode（57–73）
//
// 状态 { waiting: [名字…], running: [名字…], batch: [[名字, 个数]…], mode: null|'prefill'|'decode', budget: 0..512, preempt: null|名字 }
//   waiting / running  两条队伍里各排着谁，从排头起
//   batch              托盘里的票，每张一条；空列表 = 空托盘
//   budget             柱子的料位 + 柱前小牌上的数；mode = 'decode' 时柱子灰掉、小牌印"—"
//   mode               开关亮哪一档（橙）；null 两档都不亮
//   preempt            被抢占的那条：不在任何队伍里时，歪倒在交接口上；已经回到等待队伍时，脚下垫一圈墨色。两种情况交接口上都有一支墨色箭头指向等待队伍
export const demo = [
  { waiting: ['A', 'B', 'C'] },
  { waiting: ['A', 'B', 'C'], batch: [['A', 512]], mode: 'prefill', budget: 0 },
  { waiting: [], running: ['A', 'B', 'C'], batch: [['A', 255], ['B', 18], ['C', 10]], mode: 'prefill', budget: 229 },
  { running: ['A', 'B', 'C'], batch: [['A', 1], ['B', 1], ['C', 1]], mode: 'decode' },
  { running: ['B'], preempt: 'C', mode: 'decode' },
  { waiting: ['C'], running: ['B'], preempt: 'C', mode: 'decode' },
];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96';
const NAMES = ['A', 'B', 'C', 'D'];
const BUDGET = 512;                        // max_num_batched_tokens，演示参数
// 按 4.6 × 3.0 设计
const BASE = 0.12;                         // 底板厚
const BX0 = -2.25, BX1 = 1.02;             // 传送带左右沿
const ZW = -1.1, ZR = -0.3, BD = 0.6;     // 等待 / 运行两条带的中线、深
const BELT_T = BASE + 0.06;                // 带面
const SLOT = 0.62;
const WX = (i) => 0.62 - i * SLOT;         // 等待：排头在右
const RX = (i) => -1.3 + i * SLOT;         // 运行：排头在左
const CUBE = 0.44, CUBE_H = 0.36;
const PORT = [1.36, 0.56];                 // 交接口：中心 x、宽
const EJECT = [PORT[0], ZR];               // 被抢占、还没回到等待队伍时歪在这里
const COL = [2.0, -1.0], COL_W = 0.44, COL_H = 1.0, COL_Y = BASE + 0.06;  // 预算柱
const NUM = [2.0, -0.33];                  // 预算数字牌
const TRAY = { x0: 0.82, x1: 2.25, z0: 0.12, z1: 1.45 };
const ROWZ = [0.35, 0.785, 1.22];          // 托盘里三张票
const SW = { x0: -1.35, x1: 0.68, z: 0.3, d: 0.4 };  // prefill / decode 开关
const STAND = [-1.85, 0.8];

export default function scheduler(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group(), g = new T.Group();
  g.scale.set(w / 4.6, 1, d / 3.0);
  group.add(g);
  const add = (o, x, y, z, parent = g) => { parent.add(K.at(o, x, y, z)); return o; };
  const ORANGE = threads.caller;
  const dark = K.shade(color, 0.55), mid = K.shade(color, 0.78), light = K.shade(color, 1.35), pale = K.shade(color, 1.6);
  const prism = (pts, h, c, opt) => {     // (x, z) 多边形挤出成薄板
    const s = new T.Shape();
    pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
    const geo = new T.ExtrudeGeometry(s, { depth: h, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    return K.solid(geo, c, opt);
  };
  // 同一处印不同的字：每种字只造一次，换字时只切显示
  const swapper = (parent, make) => {
    const cache = new Map();
    return (text) => {
      for (const [t, m] of cache) m.visible = t === text;
      if (text != null && !cache.has(text)) { const m = make(text); parent.add(m); cache.set(text, m); }
    };
  };

  // ── 底板
  add(K.box(4.6, BASE, 3.0, color, 0.14), 0, 0, 0);

  // ── 两条传送带
  const chevron = (dir) => prism([[-0.07, -0.13], [0.0, -0.13], [0.09, 0], [0.0, 0.13], [-0.07, 0.13], [0.02, 0]].map(([x, z]) => [x * dir, z]),
    0.012, light, { edges: false });
  for (const [z, dir, slotX, word] of [[ZW, 1, WX, '等待'], [ZR, -1, RX, '运行']]) {
    add(K.box(BX1 - BX0, BELT_T - BASE, BD, dark, 0.06), (BX0 + BX1) / 2, BASE, z);
    // 名字印在带子左端的一块浅色牌上
    add(K.box(0.6, 0.03, BD - 0.08, pale, 0.04), BX0 + 0.34, BELT_T, z);
    add(K.silk(word, 0.56, BD - 0.12, { ink: K.INK }), BX0 + 0.34, BELT_T + 0.042, z);
    // 两侧的护栏
    for (const s of [-1, 1]) add(K.box(BX1 - BX0 - 0.7, 0.05, 0.04, METAL, 0.015), (BX0 + 0.7 + BX1) / 2, BELT_T, z + s * (BD / 2 - 0.02));
    // 地上的箭头：画在相邻两格之间，方块挡不住
    for (let i = 0; i < 4; i++) add(chevron(dir), slotX(i) - dir * SLOT / 2, BELT_T + 0.002, z);
    // 排头的挡板
    const headX = dir > 0 ? WX(0) + CUBE / 2 + 0.1 : RX(0) - CUBE / 2 - 0.1;
    add(K.box(0.07, 0.14, BD - 0.06, METAL, 0.02), headX, BELT_T, z);
  }
  // ── 右端交接口：两条带在这里接上
  add(K.box(PORT[1], 0.04, ZR - ZW + BD, mid, 0.08), PORT[0], BASE, (ZW + ZR) / 2);
  const portTop = BASE + 0.04;
  // 抢占箭头：从运行队伍的入口拐上去，指进等待队伍的排头
  const KX = PORT[0], KW = 0.12, KZ0 = -0.6, KZ1 = ZW - 0.06;
  const kick = add(prism([[KX - KW / 2, KZ0], [KX + KW / 2, KZ0], [KX + KW / 2, KZ1 - KW / 2], [KX - 0.24, KZ1 - KW / 2],
    [KX - 0.24, KZ1 - 0.16], [KX - 0.42, KZ1], [KX - 0.24, KZ1 + 0.16], [KX - 0.24, KZ1 + KW / 2], [KX - KW / 2, KZ1 + KW / 2]],
  0.02, K.INK), 0, BELT_T + 0.004, 0);

  // ── 预算刻度柱（右后角）
  add(K.box(COL_W + 0.18, 0.06, COL_W + 0.18, STEEL, 0.05), COL[0], BASE, COL[1]);
  const glass = add(K.box(COL_W, COL_H, COL_W, METAL, 0.05, { opacity: 0.38 }), COL[0], COL_Y, COL[1]);
  glass.renderOrder = 2;
  const fill = add(K.box(COL_W - 0.06, 1, COL_W - 0.06, mid, 0.04), COL[0], COL_Y, COL[1]);
  for (let k = 1; k <= 3; k++) {           // 每 128 一道刻度，贴在朝前的那一面
    add(K.box(0.16, 0.025, 0.02, K.INK, 0.005, { edges: false }), COL[0] + COL_W / 2 - 0.1, COL_Y + COL_H * k / 4 - 0.012, COL[1] + COL_W / 2 + 0.01);
  }
  add(K.box(0.56, 0.05, 0.44, PAPER, 0.05), NUM[0], BASE, NUM[1]);
  const numSilk = swapper(g, (t) => K.at(K.silk(t, 0.52, 0.4, { ink: K.INK }), NUM[0], BASE + 0.062, NUM[1]));

  // ── prefill / decode 两档开关
  add(K.box(SW.x1 - SW.x0, 0.04, SW.d + 0.08, STEEL, 0.06), (SW.x0 + SW.x1) / 2, BASE, SW.z);
  const keyW = (SW.x1 - SW.x0 - 0.12) / 2;
  const keys = ['prefill', 'decode'].map((word, i) => {
    const k = new T.Group(), body = K.box(keyW, 0.05, SW.d, PAPER, 0.05);
    k.add(body);
    const ink = { off: K.silk(word, keyW - 0.08, SW.d - 0.08, { ink: K.INK }), on: K.silk(word, keyW - 0.08, SW.d - 0.08, { ink: K.inkOn(ORANGE) }) };
    k.add(K.at(ink.off, 0, 0.062, 0), K.at(ink.on, 0, 0.062, 0));
    add(k, SW.x0 + 0.04 + keyW / 2 + i * (keyW + 0.04), BASE + 0.04, SW.z);
    return { k, body, ink, word };
  });

  // ── "这一步"的托盘
  const TW = TRAY.x1 - TRAY.x0, TD = TRAY.z1 - TRAY.z0, TX = (TRAY.x0 + TRAY.x1) / 2, TZ = (TRAY.z0 + TRAY.z1) / 2;
  add(K.box(TW, 0.06, TD, METAL, 0.08), TX, BASE, TZ);
  add(K.box(TW - 0.12, 0.012, TD - 0.12, pale, 0.05, { edges: false }), TX, BASE + 0.06, TZ);
  const trayTop = BASE + 0.072;
  const tickets = ROWZ.map((z) => {
    const t = new T.Group();
    t.add(K.box(TW - 0.16, 0.06, 0.38, ORANGE, 0.05));
    const chip = K.at(K.box(0.3, 0.07, 0.3, PAPER, 0.04), -TW / 2 + 0.3, 0.06, 0);
    t.add(chip);
    const letter = swapper(t, (s) => K.at(K.silk(s, 0.28, 0.28, { ink: K.INK }), -TW / 2 + 0.3, 0.142, 0));
    const count = swapper(t, (s) => K.at(K.silk(s, TW - 0.62, 0.34, { ink: K.inkOn(ORANGE) }), 0.2, 0.072, 0));
    add(t, TX, trayTop, z);
    return { t, letter, count, z };
  });

  // ── 名字、小人站的垫子
  add(K.silk(label, 2.0, 0.85, { sub, ink: K.inkOn(color) }), (SW.x0 + SW.x1) / 2, BASE + 0.012, 1.03);
  add(K.box(0.78, 0.04, 1.2, light, 0.1), STAND[0], BASE, STAND[1]);
  const top = BASE + 0.04;

  // ── 请求小方块：A、B、C、D 各一个
  const cubes = NAMES.map((n) => {
    const c = new T.Group();
    const collar = K.at(K.box(CUBE + 0.14, 0.05, CUBE + 0.14, K.INK, 0.05), 0, 0, 0);
    c.add(collar);
    c.add(K.box(CUBE, CUBE_H, CUBE, PAPER, 0.06));
    c.add(K.at(K.silk(n, CUBE - 0.06, CUBE - 0.06, { ink: K.INK }), 0, CUBE_H + 0.012, 0));
    g.add(c);
    return { c, collar, cur: null, to: null };
  });

  let gen = 0;
  const cur = { fill: null, keyY: [0, 0] };
  function set(state = {}, animate) {
    const waiting = state.waiting || [], running = state.running || [], batch = state.batch || [];
    const mode = state.mode ?? null, preempt = state.preempt ?? null;
    const budget = Math.max(0, Math.min(BUDGET, state.budget ?? BUDGET));
    const decode = mode === 'decode';

    // 方块去哪：[x, y, z, 大小, 歪倒角]
    cubes.forEach((m, i) => {
      const n = NAMES[i];
      let p = null;
      if (waiting.includes(n)) p = [WX(waiting.indexOf(n)), BELT_T, ZW, 1, 0];
      else if (running.includes(n)) p = [RX(running.indexOf(n)), BELT_T, ZR, 1, 0];
      else if (preempt === n) p = [EJECT[0], portTop + 0.07, EJECT[1], 1, 0.28];
      m.to = p || (m.cur ? [m.cur[0], m.cur[1], m.cur[2], 0, 0] : [0, BELT_T, ZW, 0, 0]);
      m.collar.visible = preempt === n;
    });
    kick.visible = preempt != null;

    // 托盘里的票
    tickets.forEach((tk, i) => {
      const b = batch[i];
      tk.t.visible = !!b;
      if (b) { tk.letter(String(b[0])); tk.count(b[1] + ' 个'); }
    });

    // 预算柱
    K.paint(fill, decode ? STEEL : mid);
    numSilk(decode ? '—' : String(budget));
    const fillTo = decode ? COL_H - 0.02 : (COL_H - 0.02) * budget / BUDGET;

    // 开关
    const keyTo = keys.map((k) => (k.word === mode ? 0.07 : 0));
    keys.forEach((k) => {
      const on = k.word === mode;
      K.paint(k.body, on ? ORANGE : PAPER);
      k.ink.on.visible = on; k.ink.off.visible = !on;
    });

    const me = ++gen;
    const from = cubes.map((m) => {
      if (!m.cur) return m.to;
      return m.cur[3] < 0.01 ? m.to.map((v, j) => (j === 3 ? 0 : v)) : m.cur.slice(); // 原来不在的就地冒出来
    });
    const f0 = cur.fill ?? fillTo, k0 = cur.keyY.slice();
    const step = (k) => {
      if (me !== gen) return;
      cubes.forEach((m, i) => {
        m.cur = m.to.map((v, j) => from[i][j] + (v - from[i][j]) * k);
        const [x, y, z, s, tilt] = m.cur;
        m.c.position.set(x, y, z);
        m.c.scale.setScalar(Math.max(s, 0.001));
        m.c.rotation.z = -tilt;
        m.c.visible = s > 0.01;
      });
      cur.fill = f0 + (fillTo - f0) * k;
      fill.scale.y = Math.max(cur.fill, 0.001);
      fill.visible = cur.fill > 0.005;
      keys.forEach((kk, i) => { cur.keyY[i] = k0[i] + (keyTo[i] - k0[i]) * k; kk.k.position.y = BASE + 0.04 + cur.keyY[i]; });
    };
    if (animate) K.tween(480, step); else step(1);
  }
  set({}, false);

  const at = (x, y, z) => [x * w / 4.6, y, z * d / 3.0];
  const legend = [
    { at: at(WX(0) + CUBE / 2 + 0.1, BELT_T + 0.14, ZW), title: '等待队列',
      text: '新请求排队尾；prefill 从排头逐条看，这一轮能把剩下的全排上就当场移进运行队列。', ref: ['nanovllm/engine/scheduler.py', 22, 51] },
    { at: at(KX, portTop + 0.02, (KZ0 + KZ1) / 2), title: '请队尾下车',
      text: 'decode 时块不够，就把运行队列的队尾退回等待队列最前面，让出它的块。', ref: ['nanovllm/engine/scheduler.py', 60, 62] },
    { at: at(COL[0], COL_Y + COL_H, COL[1]), title: '预算 512',
      text: '每轮最多算 512 个（演示参数）；只有第一条能分段算，其余放不下就等下一轮。', ref: ['nanovllm/engine/scheduler.py', 42, 46] },
    { at: at(TRAY.x1 - 0.08, trayTop, TZ), title: '这一轮的名单',
      text: '挑中的序列和各算几个；排上任何 prefill 就直接返回，不做 decode。', ref: ['nanovllm/engine/scheduler.py', 54, 55] },
  ];

  return { group, top, stand: [STAND[0] * w / 4.6, STAND[1] * d / 3.0], set, legend };
}

// ───────────────────────── 进入内部：引擎第 1–5 轮，调度器的五次决定 ─────────────────────────
//
// 画面：左列是正在跑的函数和它的局部变量，下面是"问 BlockManager"的窗口；右边从后往前四条道：
//   waiting（等待队列）  scheduled_seqs（这一轮的名单）  running（运行队列）  取出来的序列（decode 时 popleft / pop 出来、暂时不在任何队列里）
//   前排一块墨色结果牌（右边算的东西用它），左列底下另一块（左边的局部变量用它）
//
// 部件 → 源码（nanovllm/engine/scheduler.py，另注明的除外）
//   两条队列的托盘 + 每一头的操作牌   waiting / running 都是 deque（16-17）；用到的操作：append（23、51）、popleft（50、59）、
//                                    appendleft（79）、pop（62）、extendleft（72）。这一步用到的那块牌亮成橙色
//   白卡                              一条 Sequence：num_tokens / num_cached_tokens / block_table（sequence.py:23, 25, 28）
//   套环 + "seq" 名牌                 局部变量 seq：prefill 时是 waiting[0]（31），decode 时是 popleft 出来的那条（59）
//   名单托盘上的票                    scheduled_seqs（26、52、70）；票上的数 = 那条的 num_scheduled_tokens（46、67）
//   名单右端的金牌（return …）         返回值 (scheduled_seqs, is_prefill)（55、73）
//   运行队列名牌右端的"第 N 轮"        引擎主循环调第几次 step()（llm_engine.py:49-50）
//   左列函数牌 + 橙色小人             schedule() 跑在 rank 0 进程的主线程（llm_engine.py:50）
//   左列一行行深灰名牌 + 值格          num_batched_tokens（27）、remaining（32）、num_cached_blocks（36）、num_tokens（39、41）；
//                                    预算 self.max_num_batched_tokens = 512（12；演示参数，config.py:9 默认 16384）
//   BlockManager 窗口                 can_allocate / allocate / can_append / may_append 的问与答（36、45、60、69）——块账本身在 BlockManager 场景
//
// 颜色按 model-spec 第十一节。数据：story.md 第 7.4、7.6 节（A 767、B 530、C 10，预算 512，5 块），一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a';
  const PADC = '#f1f3f5', TRAYC = '#dee2e6', FNC = K.shade(color, 1.78);

  // ── 尺寸
  const W = 21.4, D = 15, FT = 0.12, PT = FT + 0.04, TT = PT + 0.05;      // 地板；台面顶；托盘顶
  const LX = -7.3, LW = 6.6, LNX = -8.6, LVX = -5.35;                    // 左列：中心、宽；变量名牌、值格
  const QX0 = -3.6, QX1 = 10.5, QCX = (QX0 + QX1) / 2, QW = QX1 - QX0;   // 右边四条道
  const OLX = -2.3, ORX = 9.2, OPW = 2.45;                             // 左端 / 右端的操作牌
  const CW = 2.7, CD = 2.0, SP = 2.95, sx = (i) => 0.5 + SP * i, SLX = sx(1), SLW = 8.6;   // 卡片和三个槽位
  const WHZ = -7.0, WZ = -5.55, SHZ = -3.5, SZ = -2.25, RHZ = -0.95, RZ = 0.5, LZ = 3.45, MZ = 6.2;
  const FNZ = -6.92, CNZ = -6.05, rowZ = (k) => -5.15 + 0.85 * k, CLZ = -1.15;
  const BHZ = 0.42, BQZ = 1.62, BAZ = 4.0;

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  function dashRect(w, d, col, t = 0.06) {
    const g = new THREE.Group(), DL = 0.24, GAP = 0.14;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = step - GAP;
        const m = K.box(horiz ? l : t, 0.03, horiz ? t : l, col, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, true, -d / 2); side(w, true, d / 2); side(d, false, -w / 2); side(d, false, w / 2);
    return noShadow(g);
  }
  // 一块印着字的平板，原点在底面中心；lines 多于一行时各占一等份
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    const base = K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined);
    g.add(base);
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.14, (d - 0.06) / n, { ink, bold: o.bold }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    g.userData.tint = base;
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.72) => plate(t, w, d, col, { h: 0.1 });
  // 金牌（算定的值）：底下垫一圈墨色描边，免得和主色的淡琥珀混
  function gold(lines, w, d) {
    const g = new THREE.Group();
    g.add(K.box(w + 0.12, 0.08, d + 0.12, INK, 0.07));
    g.add(K.at(plate(lines, w, d, GOLD, { h: 0.1 }), 0, 0.04, 0));
    return noShadow(g);
  }
  // 套环：垫在下面、四边露出来的一块薄板。userData.tint = 要改色的那块
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.1);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  function arrow(len, col) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(0.075, 0.075, Math.max(len - 0.28, 0.01)), hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    sg.translate(0, 0, (len - 0.28) / 2);
    hg.rotateX(Math.PI / 2); hg.translate(0, 0, len - 0.15);
    g.add(K.solid(sg, col, { edges: false }), K.solid(hg, col, { edges: false }));
    return noShadow(g);
  }
  function person() {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, CALL, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), CALL, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 一条序列的白卡：三行 —— 名字和 token 数 / 已缓存 / 块表。哪一行这一步被读写，就在那一行底下垫一条橙色
  const LD = (CD - 0.1) / 3, lz = (k) => (k - 1) * LD;
  function makeCard() {
    const g = new THREE.Group(), base = K.box(CW, 0.12, CD, PAPER, 0.07);
    g.add(base);
    const strips = [0, 1, 2].map((k) => put(g, K.box(CW - 0.14, 0.02, LD - 0.06, CALL, 0.03, { edges: false }), 0, 0.12, lz(k)));
    g.userData = { tint: base, strips, lines: [new Map(), new Map(), new Map()] };
    return noShadow(g);
  }
  function updCard(g, texts, hot) {
    const u = g.userData;
    texts.forEach((t, k) => {
      u.strips[k].visible = hot.includes(k);
      for (const [s, m] of u.lines[k]) m.visible = s === t;
      if (!u.lines[k].has(t)) {
        const m = K.at(K.silk(t, CW - 0.18, LD - 0.02, { ink: INK, bold: k === 0 }), 0, 0.152, lz(k));
        g.add(m); u.lines[k].set(t, m);
      }
    });
  }
  const cardText = (id, [n, c, bt]) => [`${id} · ${n} 个`, `已缓存 ${c}`, `块表 ${bt === '[]' ? '[ ]' : bt}`];

  // ── 常驻：地板、台面、两条队列（托盘、名牌、两头的操作牌）
  group.add(K.box(W, FT, D, K.shade(color, 1.88), 0.2));
  for (const [x0, x1, z0, z1] of [[-10.6, -3.95, -7.4, -0.1], [-10.6, -3.95, 0.0, 7.4], [-3.75, 10.6, -7.4, 2.3], [-3.75, 10.6, 2.4, 7.4]]) {
    put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  }
  for (const [z, name] of [[WZ, 'waiting · 等待队列（deque，两头都能进出）'], [RZ, 'running · 运行队列（deque）']]) {
    put(group, noShadow(K.box(QW, TT - PT, 2.2, TRAYC, 0.1)), QCX, PT, z);
    put(group, plate(name, SLW, 0.5, NAME), SLX, PT, z === WZ ? WHZ : RHZ);
  }
  // 操作牌：上行是源码里的名字，下行说清从哪一头、是进还是出（不画箭头，读者看不懂箭头朝向）
  const OPS = {
    'w.popleft': [['popleft', '从左头取出'], OLX, WZ - 0.5], 'w.appendleft': [['appendleft', '从左头塞入'], OLX, WZ + 0.5], 'w.append': [['append', '从右头塞入'], ORX, WZ],
    'r.popleft': [['popleft', '从左头取出'], OLX, RZ - 0.5], 'r.extendleft': [['extendleft', '从左头整批塞入'], OLX, RZ + 0.5],
    'r.append': [['append', '从右头塞入'], ORX, RZ - 0.5], 'r.pop': [['pop', '从右头取出'], ORX, RZ + 0.5],
  };

  // ── 数据（story.md 第 7.6 节）：每条 [num_tokens, num_cached_tokens, block_table]
  const C0 = { A: [767, 0, '[]'], B: [530, 0, '[]'], C: [10, 0, '[]'] };
  const C1 = { ...C0, A: [767, 0, '[0,1,2]'] };                                       // 第 1 轮 allocate(A) 之后
  const C2 = { ...C0, A: [767, 512, '[0,1,2]'] };                                     // 第 1 轮记账之后
  const C2B = { ...C2, B: [530, 512, '[0,1,3]'] }, C2C = { ...C2B, C: [10, 0, '[4]'] };
  const C3 = { A: [768, 767, '[0,1,2]'], B: [531, 530, '[0,1,3]'], C: [11, 10, '[4]'] };   // 第 2 轮记账之后
  const C4 = { A: [769, 768, '[0,1,2]'], B: [532, 531, '[0,1,3]'], C: [12, 11, '[4]'] };   // 第 3 轮记账之后
  const C4P = { ...C4, C: [12, 0, '[]'] }, C4A = { ...C4P, A: [769, 768, '[0,1,2,4]'] };
  const C5 = { ...C4P, A: [770, 769, '[0,1,2,4]'] }, C5C = { ...C5, C: [12, 0, '[3]'] };

  // ── 状态 → 画面。会变的东西都是"条目"：按名字建一次，之后只改显隐、位置、颜色（卡片还会换字）
  // 状态字段（都可省）：
  //   fn '…'               左列的函数牌 + 小人
  //   W / R [名字…]         两条队列里各排着谁（从左往右）    L [[名字, 槽位]…]  取出来、暂时不在队列里的序列
  //   c { 名字: [n, 已缓存, 块表] }    ch { 名字: [行…] }  卡片上这一步读写的行     hotCards [名字]  这一步挪的卡（套环变橙）
  //   ghost [[名字, 槽位]]  运行队列里已经被删掉的序列（半透明 + 虚线边）
  //   seq 名字 / seqHot     局部变量 seq 指着哪张卡（套环 + 名牌；这一步挪了它就变橙）
  //   ops [..]             这一步用到的队列操作
  //   S [[名字, 个数]…] / sHot [下标…] / sRing  名单和票；sRing = 这一步读 / 建了这张空名单    ret '([A], True)'  返回值
  //   rnd '第 N 轮'         引擎主循环的第几轮
  //   loc { nbt, rem, ncb, nt: [值, 橙] }   左列的局部变量     calcL / calcM [行…]  墨色结果牌
  //   bm { q: [行…], a: [行…] }   BlockManager 窗口：问什么、答什么
  function build(s, want) {
    const c = s.c || C0, ch = s.ch || {};
    const pos = {};
    (s.W || []).forEach((id, i) => (pos[id] = [sx(i), TT, WZ]));
    (s.R || []).forEach((id, i) => (pos[id] = [sx(i), TT, RZ]));
    (s.L || []).forEach(([id, i]) => (pos[id] = [sx(i), PT, LZ]));
    for (const id of Object.keys(pos)) {
      const p = pos[id];
      want('card' + id, makeCard, [p[0], p[1] + 0.05, p[2]], { upd: (g) => updCard(g, cardText(id, c[id]), ch[id] || []) });
    }
    (s.ghost || []).forEach(([id, i]) => want('ghost' + id, () => plate([id + ' · 已结束', '移出运行队列'], CW, CD, LGREY, { h: 0.08, opacity: 0.45, dash: DGREY }), [sx(i), TT, RZ]));
    if (s.seq && pos[s.seq]) {
      const p = pos[s.seq];
      want('seqring', () => ring(CW + 0.2, CD + 0.2), p, { col: s.seqHot ? CALL : GREY });
      want('seqtag', () => plate('seq', 1.3, 0.55, NAME), [p[0] - CW / 2 + 0.65, p[1], p[2] + CD / 2 + 0.42]);
    }
    (s.hotCards || []).forEach((id) => want('hring' + id, () => ring(CW + 0.2, CD + 0.2), pos[id], { col: CALL }));
    const lit = new Set(s.ops || []);
    for (const [k, [t, x, z]] of Object.entries(OPS)) {
      const on = lit.has(k);
      want(`op|${k}|${on ? 1 : 0}`, () => plate(t, OPW, 0.96, on ? CALL : PAPER, { h: 0.06 }), [x, TT, z]);
    }
    // 名单
    if (s.S) {
      want('srow', () => {
        const g = new THREE.Group();
        put(g, K.box(QW, TT - PT, 1.8, TRAYC, 0.1), QCX, PT, SZ);
        put(g, plate(['scheduled', '_seqs'], OPW, 1.5, NAME), OLX, TT, SZ);
        put(g, K.silk('票：哪一条 + 这一轮算几个（num_scheduled_tokens）', SLW, 0.58, { ink: NAME }), SLX, PT + 0.012, SHZ);
        return noShadow(g);
      }, [0, 0, 0]);
      if (s.sRing) want('sring', () => ring(QW + 0.3, 2.1, 0.03), [QCX, PT, SZ], { col: CALL });
      const sh = new Set(s.sHot || []);
      s.S.forEach(([id, n], i) => want(`tik${i}|${id}|${n}|${sh.has(i) ? 1 : 0}`, () => plate([id, `算 ${n} 个`], CW, 1.5, sh.has(i) ? CALL : PAPER, { h: 0.1 }), [sx(i), TT, SZ]));
      // 返回值：一块带墨色描边的金牌，把整个元组写出来（不再给名单套金框，免得和橙色混）
      if (s.ret) want('ret|' + s.ret, () => gold(['return', s.ret], 2.6, 1.55), [ORX + 0.05, TT, SZ]);
    }
    // 第几轮：引擎主循环调第几次 step()。放在运行队列名牌的右端，近景里也框得进来
    if (s.rnd) want('rnd|' + s.rnd, () => plate(s.rnd, 2.6, 0.6, FNC), [ORX + 0.05, PT, RHZ]);
    // 取出来的序列那条道（示意：此刻只有局部变量 seq / preempt 的参数拿着它，不在任何队列里）
    if (s.L) want('limbo', () => {
      const g = new THREE.Group();
      put(g, K.box(QW, 0.02, 2.3, LGREY, 0.1, { edges: false }), QCX, PT, LZ);
      put(g, K.silk('已取出，', OPW, 0.6, { ink: NAME }), OLX, PT + 0.03, LZ - 0.35);
      put(g, K.silk('不在任何队列里', OPW, 0.6, { ink: NAME }), OLX, PT + 0.03, LZ + 0.35);
      return noShadow(g);
    }, [0, 0, 0]);
    // 左列：函数牌 + 小人、局部变量
    if (s.fn) {
      want('fn|' + s.fn, () => plate(s.fn, 5.5, 0.75, FNC), [-6.85, PT, FNZ]);
      want('man', person, [-10.05, PT, FNZ]);
    }
    if (s.loc) {
      want('const', () => plate('self.max_num_batched_tokens = 512', LW, 0.6, LGREY, { ink: INK }), [LX, PT, CNZ]);
      [['nbt', 'num_batched_tokens'], ['rem', 'remaining'], ['ncb', 'num_cached_blocks'], ['nt', 'num_tokens']].forEach(([k, name], i) => {
        const v = s.loc[k];
        if (!v) return;
        want('lt' + k, () => plate(name, 3.9, 0.72, NAME), [LNX, PT, rowZ(i)]);
        want(`lv${k}|${v[0]}|${v[1] ? 1 : 0}`, () => cell(v[0], 2.3, v[1] ? CALL : PAPER), [LVX, PT, rowZ(i)]);
      });
    }
    if (s.calcL) want('calcL|' + s.calcL.join('|'), () => plate(s.calcL, LW, 1.8, INK), [LX, PT, CLZ]);
    if (s.calcM) want('calcM|' + s.calcM.join('|'), () => plate(s.calcM, 7.9, Math.max(1.7, 0.72 * s.calcM.length), INK), [0.4, PT, MZ]);
    // BlockManager 窗口
    if (s.bm) {
      want('bmhead', () => plate('问 BlockManager', LW, 0.55, NAME), [LX, PT, BHZ]);
      want('bmq|' + s.bm.q.join('|'), () => plate(s.bm.q, LW - 0.3, 1.5, PAPER), [LX, PT, BQZ]);
      want('bmarr', () => arrow(0.66, INK), [LX, PT + 0.06, 2.42]);
      want('bma|' + s.bm.a.join('|'), () => gold(s.bm.a, LW - 0.3, 1.8), [LX, PT, BAZ]);
    }
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, o = {}) => wanted.set(key, { make, p, ...o }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      if (w && w.upd) w.upd(it.obj);
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点、镜头
  const top = (x, z, dy = 0.15) => [x, PT + dy, z];
  const cardAt = (row, i, line = 0) => top(sx(i) - 0.3, { w: WZ, r: RZ, l: LZ }[row] + lz(line), 0.3);
  const tikAt = (i) => top(sx(i), SZ, 0.2), rowAt = (k) => top(LVX, rowZ(k), 0.2), opAt = (k) => top(OPS[k][1], OPS[k][2], 0.12);
  const calcLAt = top(LX, CLZ), calcMAt = top(0.4, MZ), bmAt = top(LX, BAZ, 0.25), retAt = top(ORX, SZ, 0.25), fnAt = top(-6.85, FNZ);
  const V_QL = [-10.6, -7.4, 2.0, -0.1], V_L = [-10.6, -7.4, -3.9, -0.1], V_LBM = [-10.6, -5.6, -3.9, 5.0], V_BMW = [-10.6, -6.7, 2.0, 5.0], V_LS = [-10.6, -5.6, 1.6, -0.2];
  const V_Q = [-3.8, -7.35, 10.7, 2.3], V_SW = [-3.8, -7.35, 10.7, -0.5], V_DEC = [-3.8, -3.3, 10.7, 5.1], V_DL = [-10.6, -3.3, 2.0, 5.0], V_RM = [-3.8, -1.4, 10.7, 7.1];

  // ── 每一步的底子（"第 N 轮" = 引擎主循环第 N 次调 step()）
  const FN = (k) => `schedule() · 第 ${k} 轮`;
  const ABC = ['A', 'B', 'C'];
  const R1 = { fn: FN(1), rnd: '第 1 轮' };
  const P1 = { ...R1, W: ABC, c: C1, seq: 'A' };                                       // 第 1 轮分完块之后
  const P2 = { fn: FN(2), rnd: '第 2 轮', c: C2 };
  const D3 = { fn: FN(3), rnd: '第 3 轮', W: [], c: C3, loc: { nbt: ['0'] } };
  const D4 = { fn: FN(4), rnd: '第 4 轮', c: C4, loc: { nbt: ['0'] } };

  const steps = [
    { title: '开场：三条请求排队',
      text: '建 LLMEngine 时也建好调度器，它有两条双端队列（deque，左右两头都能进出）：waiting 放还要做 prefill（把提示词整段算一遍）的序列，running 放已经在逐个出 token（decode）的序列。generate 把 A（767 个 token）、B（530 个）、C（10 个）依次 add：append 从右头塞进等待队列，所以排头（最左）是 A。白卡就是一条序列：有几个 token、已缓存几个（它们的 K/V 已经算好、存在显存的 KV 块里）、块表（存它 K/V 的那几块的块号）。',
      code: ['nanovllm/engine/scheduler.py', 16, 23],
      view: V_Q,
      state: { W: ABC, c: C0, ops: ['w.append'], hotCards: ABC },
      notes: [
        { at: opAt('w.append'), title: '新请求从右头进', text: 'add 就是 waiting.append(seq)（第 23 行）。A、B、C 按这个顺序加进来。' },
        { at: cardAt('w', 0), title: '排头在左边', text: '调度时从 waiting[0] 看起，也就是最左边的 A。' },
        { at: opAt('r.pop'), title: '两头的操作牌', text: '上行是源码里的操作名，下行是从哪一头、进还是出。这一步用到的亮成橙色。' },
      ] },
    { title: '第 1 轮：schedule() 开张',
      text: '引擎主循环每调一次 step() 叫一轮。每一轮开头先调 schedule()（llm_engine.py:50），问"这一轮让谁算、各算几个"。两个局部变量：scheduled_seqs 是这一轮挑中的序列（名单），先是空列表；num_batched_tokens 是这一轮已经排了几个 token，先是 0。预算 max_num_batched_tokens = 512：一轮最多算这么多个 token【演示参数，默认 16384，config.py:9】。',
      code: ['nanovllm/engine/scheduler.py', 25, 27],
      view: V_QL,
      state: { ...R1, W: ABC, c: C0, loc: { nbt: ['0', 1] }, S: [], sRing: 1 },
      notes: [
        { at: fnAt, title: '谁在跑', text: 'rank 0 进程的主线程（调 generate 的那个线程）在跑 schedule()。' },
        { at: rowAt(0), title: 'num_batched_tokens = 0', text: '这一轮已经排了几个 token。' },
        { at: tikAt(0), title: '空名单', text: 'scheduled_seqs = []。挑中一条，就在这里放一张票：写着哪一条、这一轮算它几个 token（num_scheduled_tokens）。' },
      ] },
    { title: '看排头 A：剩 512',
      text: 'while 的条件：等待队列不空，名单还不到 max_num_seqs 条（默认 512），进循环。seq = waiting[0]：只看排头，不把它取出来。remaining = 预算 512 − 已排的 0 = 512，不是 0，往下走。',
      code: ['nanovllm/engine/scheduler.py', 30, 34],
      view: V_QL,
      state: { ...R1, W: ABC, c: C0, seq: 'A', seqHot: 1, loc: { nbt: ['0'], rem: ['512', 1] }, S: [], calcL: ['remaining = 512 − 0 = 512', '不是 0 → 往下走'] },
      notes: [
        { at: cardAt('w', 0), title: 'seq = waiting[0]', text: '只是指着排头，A 还在等待队列里。' },
        { at: rowAt(1), title: 'remaining = 512', text: '这一轮还能排几个 token。' },
        { at: calcLAt, title: '计算结果', text: '等于 0 就 break（第 33-34 行），这次不是。' },
      ] },
    { title: '命中 0 块，要算 767 个',
      text: 'A 的块表是空的（还没分过块），先问 BlockManager.can_allocate(A)：开头有几块能直接用缓存里现成的 K/V（前缀缓存），剩下要的新块够不够。哈希表还是空的，命中 0 块；A 要 3 块、空闲 5 块，够，返回 0。块不够时返回 -1，这里就 break，这一轮的 prefill 到此为止。接着 num_tokens = 767 − 0 × 256 = 767：命中的块不用再算，其余都要算。左边这个窗口只画问了什么、答了什么；BlockManager 怎么判断，在它自己的场景里演。',
      code: ['nanovllm/engine/scheduler.py', 35, 39],
      view: V_LBM,
      state: { ...R1, W: ABC, c: C0, seq: 'A', loc: { nbt: ['0'], rem: ['512'], ncb: ['0', 1], nt: ['767', 1] }, S: [],
        bm: { q: ['A 的块表是空的 → 问', 'can_allocate(A)'], a: ['返回 0', '开头命中 0 块 · 空闲块够'] } },
      notes: [
        { at: bmAt, title: '拿回的答案', text: 'num_cached_blocks = 0：A 开头没有能直接用的块。金色 = 算定的值。' },
        { at: rowAt(2), title: 'num_cached_blocks = 0', text: '答案存进这个局部变量。' },
        { at: rowAt(3), title: 'num_tokens = 767', text: '767 − 0 × 256：每块 256 个 token，命中几块就少算几块。' },
      ] },
    { title: '算不完，但它是第一条',
      text: '剩下的预算 512 比 A 要算的 767 少，这一轮算不完它。但第 42 行还要求名单里已经有人才 break：名单是空的，A 是这一批的第一条，放行——这一轮先算一部分，下一轮接着算，叫分段算（chunked prefill）。源码注释写明只有第一条能分段；名单里已经有人时，这里就 break，后面的等下一轮。',
      code: ['nanovllm/engine/scheduler.py', 42, 43],
      view: V_LS,
      state: { ...R1, W: ABC, c: C0, seq: 'A', loc: { nbt: ['0'], rem: ['512', 1], ncb: ['0'], nt: ['767', 1] }, S: [], sRing: 1,
        calcL: ['512 < 767 → 真；名单是空的 → 假', '两个都真才 break → 放行，分段算'] },
      notes: [
        { at: calcLAt, title: '比较结果', text: 'remaining < num_tokens 且 scheduled_seqs 不空，才 break。' },
        { at: tikAt(0), title: '名单还空', text: '所以 A 可以分段算。排在名单第二条以后的，不许分段。' },
      ] },
    { title: '一次给足 3 块',
      text: 'A 的块表还空，调 allocate(A, 0)：BlockManager 按 A 的全长 767 个 token 一次给足 3 块（767 ÷ 256 向上取整），不是按这一轮要算的 512 个。A 的块表变成 [0, 1, 2]。',
      code: ['nanovllm/engine/scheduler.py', 44, 45],
      view: V_BMW,
      state: { ...R1, W: ABC, c: C1, ch: { A: [2] }, seq: 'A', loc: { nbt: ['0'], rem: ['512'], ncb: ['0'], nt: ['767'] }, S: [],
        bm: { q: ['A 的块表还是空的 →', 'allocate(A, 0)'], a: ['A 的块表 = [0, 1, 2]', '按全长 767 一次给 3 块'] } },
      notes: [
        { at: cardAt('w', 0, 2), title: '块表 [0, 1, 2]', text: '橙色 = 这一步写的那一行。' },
        { at: bmAt, title: '按全长给', text: '下一轮接着算的 255 个，块已经备好了。' },
      ] },
    { title: '这一轮只算 512 个',
      text: 'num_scheduled_tokens = min(num_tokens, remaining) = min(767, 512) = 512：A 这一轮算 512 个，剩下 255 个下一轮再算。这个数记在 A 身上（seq.num_scheduled_tokens），打包输入时按它取 token（model_runner.py:140）。num_batched_tokens = 0 + 512 = 512。',
      code: ['nanovllm/engine/scheduler.py', 46, 47],
      view: V_L,
      state: { ...R1, W: ABC, c: C1, seq: 'A', loc: { nbt: ['512', 1], rem: ['512'], ncb: ['0'], nt: ['767'] }, S: [],
        calcL: ['A.num_scheduled_tokens', '= min(767, 512) = 512', 'num_batched_tokens = 0 + 512'] },
      notes: [
        { at: calcLAt, title: '取小的那个', text: '要算的和剩下的预算，哪个小就算几个。' },
        { at: rowAt(0), title: 'num_batched_tokens = 512', text: '预算用光了。' },
      ] },
    { title: '排不完：留在排头',
      text: '已缓存 0 + 这一轮排上的 512 = 512，不等于 767：A 的提示词这一轮排不完，不出等待队列（不 popleft），状态还是 WAITING。但它进了这一轮的名单：scheduled_seqs = [A]，票上记着 512。',
      code: ['nanovllm/engine/scheduler.py', 48, 52],
      view: V_QL,
      state: { ...P1, loc: { nbt: ['512'], rem: ['512'], ncb: ['0'], nt: ['767'] }, S: [['A', 512]], sHot: [0],
        calcL: ['已缓存 0 + 512 = 512 ≠ 767', '→ 不出等待队列，只进名单'] },
      notes: [
        { at: tikAt(0), title: '名单 [A]', text: '票上的 512 就是 A.num_scheduled_tokens。' },
        { at: cardAt('w', 0), title: 'A 还在排头', text: '这一轮能把剩下的全排上的，才当场转 RUNNING、移进运行队列（第 48-51 行）。' },
      ] },
    { title: '排头还是 A：剩 0，停',
      text: '回到 while：A 没出队，排头还是它。remaining = 512 − 512 = 0，break。B、C 这一轮连看都没被看到。',
      code: ['nanovllm/engine/scheduler.py', 30, 34],
      view: V_QL,
      state: { ...P1, seqHot: 1, loc: { nbt: ['512'], rem: ['0', 1], ncb: ['0'], nt: ['767'] }, S: [['A', 512]],
        calcL: ['remaining = 512 − 512 = 0', '= 0 → break'] },
      notes: [
        { at: rowAt(1), title: 'remaining = 0', text: '预算一个都不剩。' },
        { at: cardAt('w', 1), title: 'B、C 没机会', text: '它们排在 A 后面，这一轮轮不到。' },
      ] },
    { title: '返回 ([A], True)',
      text: '名单不空，直接返回 (scheduled_seqs, True)：True 表示这是一个 prefill 批。后面 decode 那一段（第 57 行起）这一轮根本不走：只要排上了 prefill，这一轮就不做 decode。引擎把 A 的前 512 个 token 交给 GPU 去算。',
      code: ['nanovllm/engine/scheduler.py', 54, 55],
      view: V_SW,
      state: { ...P1, loc: { nbt: ['512'], rem: ['0'], ncb: ['0'], nt: ['767'] }, S: [['A', 512]], ret: '([A], True)' },
      notes: [
        { at: retAt, title: '返回值', text: '右端这块金牌就是 schedule() 交回给引擎的东西：名单 [A]，和 is_prefill = True。' },
        { at: tikAt(0), title: '这一轮只有 A', text: '一条吃满 512 的预算。' },
      ] },
    { title: '第 2 轮：A 只剩 255 个',
      text: '第 1 轮算完，postprocess 记账（第 84-87 行）：A 的已缓存 0 → 512；这一轮采出的 token 扔掉，因为提示词还没算完。第 2 轮，schedule() 从头来：名单空、累计 0。排头还是 A，remaining = 512。A 已经有块表，不再问 BlockManager，走 else：num_tokens = 767 − 已缓存 512 = 255。',
      code: ['nanovllm/engine/scheduler.py', 40, 41],
      view: V_QL,
      state: { ...P2, W: ABC, ch: { A: [1] }, seq: 'A', seqHot: 1, loc: { nbt: ['0'], rem: ['512'], nt: ['255', 1] }, S: [],
        calcL: ['A 有块表 → 不问 BlockManager', 'num_tokens = 767 − 512 = 255'] },
      notes: [
        { at: cardAt('w', 0, 1), title: '已缓存 512', text: '第 1 轮算完的 512 个，K/V 已经在块 0、1 里。' },
        { at: calcLAt, title: '只算剩下的', text: '有块表说明已经分过块：直接用已缓存数扣。' },
      ] },
    { title: 'A 能排完：当场转运行',
      text: '255 ≤ 512，不用分段。num_scheduled_tokens = min(255, 512) = 255。已缓存 512 + 这一轮排上的 255 = 767，剩下的这一轮全排上了：就在调度这里，当场把状态改成 RUNNING，从等待队列左头 popleft 出来，append 从右头塞进运行队列——这时 GPU 还没开始算。它也进名单，票上记 255。',
      code: ['nanovllm/engine/scheduler.py', 46, 52],
      view: V_Q,
      state: { ...P2, W: ['B', 'C'], R: ['A'], seq: 'A', seqHot: 1, ops: ['w.popleft', 'r.append'], S: [['A', 255]], sHot: [0],
        loc: { nbt: ['255'], rem: ['512'], nt: ['255'] } },
      notes: [
        { at: opAt('w.popleft'), title: '从左头出等待', text: 'waiting.popleft()：出来的正是排头 A。' },
        { at: opAt('r.append'), title: '从右头进运行', text: 'running.append(seq)：运行队列原来是空的。' },
        { at: tikAt(0), title: '票上 255', text: 'A 的提示词只剩这么多。' },
      ] },
    { title: 'B：命中 2 块，要算 18',
      text: '回到循环，排头变成 B。remaining = 512 − 255 = 257。B 没有块表，问 can_allocate(B)：B 开头 512 个 token 和 A 的一模一样（同一段系统提示），第 1 轮算完后这两块的哈希已经登记进前缀缓存，对得上，命中 2 块；空闲块也够 B 再要的 1 块，返回 2。于是 num_tokens = 530 − 2 × 256 = 18：命中的 512 个不用再算。',
      code: ['nanovllm/engine/scheduler.py', 31, 39],
      view: V_BMW,
      state: { ...P2, W: ['B', 'C'], R: ['A'], seq: 'B', seqHot: 1, S: [['A', 255]], loc: { nbt: ['255'], rem: ['257', 1], ncb: ['2', 1], nt: ['18', 1] },
        bm: { q: ['B 的块表是空的 → 问', 'can_allocate(B)'], a: ['返回 2', '开头 2 块的哈希对得上'] } },
      notes: [
        { at: rowAt(1), title: 'remaining = 257', text: '512 − 已排的 255。' },
        { at: bmAt, title: '命中 2 块', text: 'B 开头 512 个 token 的 K/V，第 1 轮替 A 算好了。哈希怎么登记、怎么比对，在 BlockManager 场景里演。' },
        { at: rowAt(3), title: 'num_tokens = 18', text: '530 − 2 × 256。' },
      ] },
    { title: 'B 排上：共用块 0、1',
      text: '18 ≤ 257，放行。allocate(B, 2)：开头两块的哈希对得上，B 直接共用 A 的块 0、1（不再算，也不另占块），再拿一块新的 3：B 的块表 [0, 1, 3]、已缓存 512。这一轮排 18 个；512 + 18 = 530，剩下的全排上了，和 A 一样当场转 RUNNING：出等待、进运行、进名单。',
      code: ['nanovllm/engine/scheduler.py', 42, 52],
      view: V_Q,
      state: { ...P2, c: C2B, W: ['C'], R: ['A', 'B'], ch: { B: [1, 2] }, seq: 'B', seqHot: 1, ops: ['w.popleft', 'r.append'], S: [['A', 255], ['B', 18]], sHot: [1] },
      notes: [
        { at: cardAt('r', 1, 2), title: '块表 [0, 1, 3]', text: '块 0、1 和 A 共用，只有块 3 是新的。' },
        { at: tikAt(1), title: '票上 18', text: '只算 B 自己的问题那 18 个 token。' },
      ] },
    { title: 'C 也排上，返回',
      text: '排头变成 C：remaining = 512 − 273 = 239；can_allocate(C) 返回 0（C 只有 1 块，没有能命中的），num_tokens = 10 ≤ 239，allocate 给块 4；10 个这一轮全排上，当场转 RUNNING、进运行队列。等待队列空了，while 条件不成立，循环结束；名单不空 → 返回 ([A, B, C], True)。这一轮一共 255 + 18 + 10 = 283 个 token。',
      code: ['nanovllm/engine/scheduler.py', 44, 55],
      view: V_Q,
      state: { ...P2, c: C2C, W: [], R: ABC, ch: { C: [2] }, seq: 'C', seqHot: 1, ops: ['w.popleft', 'r.append'], S: [['A', 255], ['B', 18], ['C', 10]], sHot: [2], ret: '([A, B, C], True)' },
      notes: [
        { at: cardAt('r', 2, 2), title: 'C 拿到块 4', text: '空闲块用光了：5 块全被 A、B、C 占着。' },
        { at: retAt, title: '又是 prefill 批', text: '三条一起算，一共 283 个 token。' },
      ] },
    { title: '第 2 轮算完：记账',
      text: 'GPU 算完第 2 轮，引擎调 postprocess 记账：名单上每一条，已缓存加上这一轮算的个数——A 512 + 255 = 767、B 512 + 18 = 530、C 0 + 10 = 10，都到了提示词全长，于是各接上刚采出的 1 个新 token：A 767 → 768、B 530 → 531、C 10 → 11。',
      code: ['nanovllm/engine/scheduler.py', 81, 88],
      view: V_RM,
      state: { fn: 'postprocess() · 第 2 轮算完后', rnd: '第 2 轮 · 记账', R: ABC, c: C3, ch: { A: [0, 1], B: [0, 1], C: [0, 1] },
        calcM: ['已缓存 + 这一轮算的 = 提示词全长', '→ 各接上 1 个新 token'] },
      notes: [
        { at: cardAt('r', 0), title: 'A 768 个', text: '已缓存 767：提示词都算过了；新接上的 A#1 还没算，下一轮 decode 算它。' },
        { at: calcMAt, title: '这回接得上', text: '第 86 行：prefill 批里已缓存还不到全长的才跳过、不接新 token（第 1 轮的 A 就是这样）。' },
      ] },
    { title: '第 3 轮：decode，取出 A',
      text: '第 3 轮，schedule() 从头来。等待队列空，prefill 的 while 一轮都不进；名单空，第 54 行不返回，往下做 decode。decode 从运行队列左头 popleft 取出 A。前排这条灰道是示意：取出来的序列此刻只被局部变量 seq 拿着，不在任何队列里。',
      code: ['nanovllm/engine/scheduler.py', 54, 59],
      view: V_DEC,
      state: { ...D3, R: ['B', 'C'], L: [['A', 0]], seq: 'A', seqHot: 1, ops: ['r.popleft'], S: [] },
      notes: [
        { at: opAt('r.popleft'), title: '从左头取', text: 'seq = self.running.popleft()（第 59 行）。' },
        { at: cardAt('l', 0), title: 'A 被取出来了', text: '运行队列里只剩 [B, C]。' },
        { at: tikAt(0), title: '名单还空', text: '这一轮没有 prefill，所以没在第 55 行返回。' },
      ] },
    { title: 'A 不用新块：走 else',
      text: '内层 while 的条件是"不能追加"：问 can_append(A)。A 有 768 个 token，这一轮要算的是最后那个 A#1，位置 767（从 0 数）；768 % 256 = 0，它落在块 2 的最后一格，不要新块 → True，条件为假，循环一次都不进。Python 的 while … else：循环正常结束（没被 break 打断）就走 else。于是 A 排上：num_scheduled_tokens = 1，is_prefill = False，may_append 这次什么都不做，进名单。',
      code: ['nanovllm/engine/scheduler.py', 60, 70],
      view: V_DL,
      state: { ...D3, R: ['B', 'C'], L: [['A', 0]], seq: 'A', S: [['A', 1]], sHot: [0],
        bm: { q: ['能再写一个 token 吗？', 'can_append(A)'], a: ['True', '768 % 256 = 0：不要新块'] },
        calcL: ['not True → 假：一次都不进', '没被 break → 走 else：排上'] },
      notes: [
        { at: bmAt, title: '能追加', text: '余数是 1 才说明最后那个 token 落在新一块的第 0 格（block_manager.py:103-104）。' },
        { at: calcLAt, title: 'while … else', text: 'else 只在循环没被 break 时走。' },
        { at: tikAt(0), title: '票上 1', text: 'decode 时每条只算 1 个 token。' },
      ] },
    { title: 'B、C 同样排上，放回',
      text: 'B（531 % 256 = 19）、C（11 个）也不用新块，照此类推各排 1 个；运行队列取空了，循环结束。名单用 extendleft(reversed(...)) 从左头放回运行队列：extendleft 是一个一个往左塞的，先倒过来，塞完才是原来的顺序 [A, B, C]。返回 ([A, B, C], False)：False = decode 批。decode 不看预算：这一段一次都没算 remaining（预算只在 prefill 循环里用，第 32 行），只受 max_num_seqs 限制（第 58 行）。',
      code: ['nanovllm/engine/scheduler.py', 72, 73],
      view: V_DEC,
      state: { ...D3, R: ABC, L: [], hotCards: ABC, ops: ['r.extendleft'], S: [['A', 1], ['B', 1], ['C', 1]], sHot: [1, 2], ret: '([A, B, C], False)' },
      notes: [
        { at: opAt('r.extendleft'), title: '从左头整批放回', text: '先塞 C、再塞 B、最后塞 A，A 又在最左。' },
        { at: retAt, title: 'is_prefill = False', text: '这一轮三条各算 1 个，一共 3 个 token。' },
      ] },
    { title: '第 4 轮：A 要新块，没有',
      text: '第 3 轮记账后 A 769 个、B 532 个、C 12 个。第 4 轮还是 decode：popleft 取出 A，问 can_append(A)：769 % 256 = 1，要算的 A#2 在位置 768（从 0 数），是 A 的第 3 段（从 0 数）的第 0 格，块表里只有 3 块，要一块新的；5 块全被 A、B、C 占着，空闲 0 块 → False。条件"不能追加"成立，进内层循环。',
      code: ['nanovllm/engine/scheduler.py', 58, 60],
      view: V_DL,
      state: { ...D4, R: ['B', 'C'], L: [['A', 0]], ch: { A: [0] }, seq: 'A', seqHot: 1, ops: ['r.popleft'], S: [],
        bm: { q: ['能再写一个 token 吗？', 'can_append(A)'], a: ['False', '769 % 256 = 1：要新块，空闲 0'] } },
      notes: [
        { at: cardAt('l', 0), title: 'A 769 个', text: '位置 768 的 A#2 要写进一块新块。' },
        { at: bmAt, title: '没有空块', text: '返回 False，while 的条件 not False 为真。' },
      ] },
    { title: '请队尾 C 下车',
      text: '运行队列里还有 [B, C]，不空 → self.running.pop()：从右头取出队尾 C，交给 preempt。被请下车的是最后进运行队列的 C，不是正在要块的 A，也不是 B。源码没写为什么挑队尾【推断：让先进运行队列的先跑完】；后果是最后进来的那条最容易被请下车、回头整段重算。',
      code: ['nanovllm/engine/scheduler.py', 61, 62],
      view: V_RM,
      state: { ...D4, R: ['B'], L: [['A', 0], ['C', 2]], seq: 'A', hotCards: ['C'], ops: ['r.pop'], S: [],
        calcM: ['self.running = [B, C]，不空', '→ pop()：右头的队尾 C 出来'] },
      notes: [
        { at: opAt('r.pop'), title: '从右头取', text: 'pop() 取的是队尾，也就是最后进运行队列的那条。' },
        { at: cardAt('l', 2), title: 'C 被取出来', text: '马上交给 preempt(C)。' },
        { at: calcMAt, title: '先看还有没有别人', text: '运行队列空了才会抢占 A 自己（第 63-65 行）。' },
      ] },
    { title: 'preempt(C)：退回等待',
      text: 'preempt(C)：状态改回 WAITING、is_prefill 改回 True；deallocate(C) 把它的块还给 BlockManager（C 只有块 4，引用归 0、回空闲队列，细节在 BlockManager 场景里），块表清空、已缓存归 0；最后 appendleft 从左头插回等待队列最前面，下一轮最先轮到它。C 已经生成的 2 个 token 留在它的 token 列表里，所以还是 12 个。',
      code: ['nanovllm/engine/scheduler.py', 75, 79],
      view: [-3.8, -7.35, 10.7, 5.1],
      state: { ...D4, fn: 'preempt(C) · 在 schedule() 里调', c: C4P, W: ['C'], R: ['B'], L: [['A', 0]], ch: { C: [1, 2] }, hotCards: ['C'], seq: 'A', ops: ['w.appendleft'], S: [] },
      notes: [
        { at: opAt('w.appendleft'), title: '插回最前面', text: 'waiting.appendleft(seq)：下一轮 prefill 先看它。' },
        { at: cardAt('w', 0, 2), title: '块表清空', text: '已缓存归 0：下次重新 prefill（C 只有 1 块，整段重算）。' },
      ] },
    { title: '再问：A 能写了',
      text: '内层 while 回到条件，再问 can_append(A)：块 4 刚还回来，空闲 1 ≥ 1 → True，条件为假，循环结束，没被 break 打断 → 走 else：A 排上 1 个。may_append(A) 见 769 % 256 = 1，从空闲队列取一块——正是块 4，A 的块表变成 [0, 1, 2, 4]。要是运行队列里已经没有别人可请，第 63-65 行就抢占 A 自己再 break，else 不走，A 这一轮不排上；本例没走到那里。',
      code: ['nanovllm/engine/scheduler.py', 60, 70],
      view: V_DL,
      state: { ...D4, c: C4A, W: ['C'], R: ['B'], L: [['A', 0]], ch: { A: [2] }, seq: 'A', seqHot: 1, S: [['A', 1]], sHot: [0],
        bm: { q: ['再问一次', 'can_append(A)'], a: ['True', '空闲 1 块（块 4 刚还回来）'] },
        calcL: ['not True → 假：循环结束', '没被 break → 走 else：排上'] },
      notes: [
        { at: cardAt('l', 0, 2), title: '块表 [0, 1, 2, 4]', text: 'may_append 拿到的就是 C 刚还回来的块 4。' },
        { at: calcLAt, title: '这回走 else', text: '循环里抢占了 C，再判断时条件变假，没被 break。' },
      ] },
    { title: 'B 排上，返回',
      text: 'A 排上后，外层循环再从运行队列 popleft 取出 B：532 % 256 = 20，不要新块，排上 1 个。运行队列取空，循环结束；名单 [A, B] 用 extendleft 从左头放回运行队列，还是 [A, B]。返回 ([A, B], False)：这一轮只有两条，C 在等待队列里等。',
      code: ['nanovllm/engine/scheduler.py', 66, 73],
      view: V_Q,
      state: { ...D4, c: C4A, W: ['C'], R: ['A', 'B'], hotCards: ['A', 'B'], ops: ['r.extendleft'], S: [['A', 1], ['B', 1]], sHot: [1], ret: '([A, B], False)' },
      notes: [
        { at: tikAt(1), title: 'B 也排上', text: 'B 的块表 [0, 1, 3] 最后一块还没写满。' },
        { at: cardAt('w', 0), title: 'C 在等', text: '下一轮一开头就轮到它。' },
      ] },
    { title: '记账：B 结束',
      text: 'GPU 算完第 4 轮，postprocess 给 A、B 各接上一个新 token：A 770 个；B 生成的 token 数到了 max_tokens = 3【演示参数】→ FINISHED。deallocate(B) 倒着还块：块 3 引用归 0、回空闲队列；块 0、1 只从 2 减到 1，A 还在用。最后 running.remove(B)：按值找到就删，不看它在哪一头（这里 B 恰好在队尾）。运行队列只剩 [A]。',
      code: ['nanovllm/engine/scheduler.py', 88, 92],
      view: V_RM,
      state: { fn: 'postprocess() · 第 4 轮算完后', rnd: '第 4 轮 · 记账', c: C5, W: ['C'], R: ['A'], ghost: [['B', 1]], ch: { A: [0, 1] },
        calcM: ['B 生成 3 个 = max_tokens → FINISHED', 'deallocate：块 3 回空闲；块 0、1 引用 2→1', 'running.remove(B)：按值删，不看位置'] },
      notes: [
        { at: top(sx(1), RZ, 0.2), title: 'B 不在了', text: '半透明 + 虚线边 = 已经不存在。' },
        { at: cardAt('r', 0), title: 'A 770 个', text: '已缓存 769：这一轮算的那 1 个也算进去了。' },
        { at: calcMAt, title: '还块只还到 0 的', text: 'deallocate 给每块引用减 1，减到 0 的才回空闲队列（block_manager.py:94-99）。' },
      ] },
    { title: '第 5 轮：C 重算，A 停',
      text: '第 5 轮：等待队列里有 C，先做 prefill。C 的块表空，can_allocate(C) 返回 0（B 刚还回的块 3 够用），num_tokens = 12：被抢占前生成的 2 个 token 还在，和 10 个提示词一起整段重算。allocate 给块 3；12 个这一轮全排上，当场转 RUNNING、进运行队列 [A, C]。名单不空 → 直接返回 ([C], True)：decode 那段这一轮不走，A 停一轮。',
      code: ['nanovllm/engine/scheduler.py', 44, 55],
      view: V_Q,
      state: { fn: FN(5), rnd: '第 5 轮', c: C5C, W: [], R: ['A', 'C'], ch: { C: [2] }, seq: 'C', seqHot: 1, ops: ['w.popleft', 'r.append'], S: [['C', 12]], sHot: [0], ret: '([C], True)',
        loc: { nbt: ['12'], rem: ['512'], ncb: ['0'], nt: ['12'] } },
      notes: [
        { at: tikAt(0), title: '12 个全部重算', text: 'C 只有 1 块，而最后一块从来不查缓存（block_manager.py:62 的循环只走到倒数第二块）；何况原来的块 4 从没写满、没有哈希，也早给了 A。' },
        { at: cardAt('r', 0), title: 'A 这一轮不动', text: '排上了 prefill 就在第 55 行返回。这是这种写法的代价：只要等待队列里有能排上的序列，这一轮就只做 prefill，源码没给 decode 留份额。' },
        { at: cardAt('r', 1), title: 'C 会不会一直被抢？', text: '被抢的序列插回等待队列最前（第 79 行），下一轮 prefill 又先于 decode（第 30-55 行），所以它最先重新排上。但源码没有抢占次数上限、也没有防饿死的机制：块一直紧张时，运行队列队尾那条可能再被抢、再整段重算【推断】。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.3,
    title: '每一轮挑谁、各算几个',
    intro: '引擎主循环每调一次 step() 叫一轮（llm_engine.py:49-50）。每一轮开头先问调度器：这一轮让哪些序列算、各算几个 token；拿到名单后交给 ModelRunner 去 GPU 上算，算完再回到调度器记账。数据是全局示例：A（767 个 token）、B（530 个，开头 512 个和 A 一样）、C（10 个）按 A、B、C 加入；一轮最多算 512 个 token【演示参数，默认 16384】，KV 块只有 5 块【假设】。依次走第 1–5 轮：A 分两轮算、B 命中前缀缓存只算 18 个、decode、块不够时抢占 C、C 整段重算。下面说"第 N 轮"指引擎的一轮，"第 N 步"只指右边这些讲解小步骤。',
    steps, set,
  };
}
