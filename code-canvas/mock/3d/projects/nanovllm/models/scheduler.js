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
      text: '新请求排队尾；prefill 从排头逐条看，剩下的这步全排上了才移进运行队列。', ref: ['nanovllm/engine/scheduler.py', 22, 51] },
    { at: at(KX, portTop + 0.02, (KZ0 + KZ1) / 2), title: '请队尾下车',
      text: 'decode 时块不够，就把运行队列的队尾退回等待队列最前面，让出它的块。', ref: ['nanovllm/engine/scheduler.py', 60, 62] },
    { at: at(COL[0], COL_Y + COL_H, COL[1]), title: '预算 512',
      text: '每步最多算 512 个 token（演示值）；只有这一批的第一条可以被切开。', ref: ['nanovllm/engine/scheduler.py', 42, 46] },
    { at: at(TRAY.x1 - 0.08, trayTop, TZ), title: '这一步的名单',
      text: '挑中的序列和各算几个；排上任何 prefill 就直接返回，不做 decode。', ref: ['nanovllm/engine/scheduler.py', 54, 55] },
  ];

  return { group, top, stand: [STAND[0] * w / 4.6, STAND[1] * d / 3.0], set, legend };
}
