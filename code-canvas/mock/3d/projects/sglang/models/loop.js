// models/loop.js —— Scheduler 主线程的调度循环 event_loop_overlap。比喻：一圈转盘，四站成一圈，中间的转盘印着第几轮；
// 右边三个托盘：等待队列、运行批、在途队列。
//
// 部件 → 源码（python/sglang/srt/managers/scheduler.py，另注的除外）
//   环形轨道 + 箭头        while True: 每转一次 = 一轮                                               :2502
//     站「收请求」          self.ingest_requests()：把请求管里的东西抽干，放进等待队列                   :2510
//     站「排下一步」        get_next_batch_to_run(...)：挑 prefill 或 decode，更新运行批                 :2529-2533
//     站「发射」            run_batch(batch) 把前向排进 GPU 就返回；inflight_steps.push(...)            :2537-2541
//     站「处理上一步」      if self.last_batch: pop_and_process() → popleft 后 process_batch_result      :2497-2500, 2546-2548
//     （没批也没上一步）    on_idle()：空转，四站都不亮                                                 :2549-2551
//   中间圆台              第几轮（story 的编号 A1…A10、B1…B10），空转时印"空转"
//   托盘「等待队列」        self.waiting_queue                                                       :1551
//   托盘「运行批」          self.running_batch（decode 的那一批）                                      :1555
//   托盘「在途」            self.inflight_steps：InflightStep(batch, result) 的 deque，队尾 push、队首 popleft
//                          （scheduler_components/inflight_steps.py:33-37）。队首在左，箭头指向「处理上一步」
//   请求小牌              身份色 + 字母（A 玫红 / B 紫 / C 棕）
//   在途的牌子            一次前向：左端色条 = 哪几条请求，印名字 A·P、A·D1、BC·D5
//
// 状态 { on, round, phase: idle|recv|plan|launch|process, waiting: [rid], running: [rid], inflight: [前向名] }
//   phase   当前站涂成 Scheduler 主线程的蓝并抬起；idle 四站都不亮
//   round   中间圆台上的字
//   inflight 最多 2 个；phase=launch 时队尾那块（刚发射的）垫一圈蓝
//   on:false 整体半透明 + 虚线外框，名字照常可见
export const demo = [
  { round: '', phase: 'idle', waiting: [], running: [], inflight: [] },
  { round: 'A1', phase: 'recv', waiting: ['A'] },
  { round: 'A1', phase: 'launch', waiting: [], inflight: ['A·P'] },
  { round: 'A2', phase: 'launch', running: ['A'], inflight: ['A·P', 'A·D1'] },
  { round: 'A2', phase: 'process', inflight: ['A·D1'] },
  { round: 'B2', phase: 'launch', running: ['B', 'C'], inflight: ['BC·P', 'BC·D1'] },
  { round: 'B1', phase: 'recv', waiting: ['B', 'C'], running: [], inflight: [] },
  { on: false },
];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const SRC = 'python/sglang/srt/managers/scheduler.py';
// 按 5.8 × 4.6 设计
const BASE = 0.14;
const CX = -1.22, CZ = -0.32, R = 1.2, TW = 0.3;         // 环：圆心、半径、轨道宽
const PW = 1.0, PD = 0.84, PH = 0.1;                      // 站台
// 四站：从后方开始，从上往下看逆时针走
const STATIONS = [
  ['recv', ['收请求'], -Math.PI / 2],
  ['plan', ['排', '下一步'], Math.PI],
  ['launch', ['发射'], Math.PI / 2],
  ['process', ['处理', '上一步'], 0],
];
const sxz = (a, r = R) => [CX + r * Math.cos(a), CZ + r * Math.sin(a)];
const DISC_R = 0.56, DISC_H = 0.2;
// 右边三个托盘：在途放中间，紧挨着「处理上一步」站
const QX0 = 0.55, QX1 = 2.84, QCX = (QX0 + QX1) / 2, QW = QX1 - QX0;
const TRAYS = [['waiting', '等待队列', -2.26], ['inflight', '在途', -0.96], ['running', '运行批', 0.42]];
const LBL_D = 0.4, TRAY_D = 0.78, TRAY_H = 0.05;
const trayZ = (z0) => z0 + LBL_D + 0.03 + TRAY_D / 2;
const CHIP = 0.52, CHIP_H = 0.24, CHIP_SP = 0.68;
const chipX = (i) => QX0 + 0.4 + i * CHIP_SP;
const PL_W = 0.9, PL_D = 0.56, PL_H = 0.12;
const plX = (i) => QX0 + 0.36 + PL_W / 2 + i * (PL_W + 0.08);
const STAND = [-2.38, 1.76];

export default function loop(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group(), g = new T.Group();
  g.scale.set(w / 5.8, 1, d / 4.6);
  group.add(g);
  const add = (o, x, y, z, parent = g) => { parent.add(K.at(o, x, y, z)); return o; };
  const BLUE = (threads && threads.sched) || '#1971c2';
  const dark = K.shade(color, 0.62), mid = K.shade(color, 0.8), pale = K.shade(color, 1.55);
  const flat = (pts, h, c, opt) => {   // (x, z) 多边形挤出成薄板
    const s = new T.Shape();
    pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
    const geo = new T.ExtrudeGeometry(s, { depth: h, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    return K.solid(geo, c, opt);
  };
  // 换字：删掉旧的那块丝印，重印一块
  const relabel = (parent, make) => {
    let cur = null, txt;
    return (t) => {
      if (t === txt) return;
      txt = t;
      if (cur) { parent.remove(cur); cur.geometry.dispose(); cur.material.map.dispose(); cur.material.dispose(); }
      cur = t ? make(t) : null;
      if (cur) parent.add(cur);
    };
  };

  // ── 底板
  add(K.box(5.8, BASE, 4.6, color, 0.16), 0, 0, 0);

  // ── 环形轨道
  const ring = new T.Shape();
  ring.absarc(0, 0, R + TW / 2, 0, Math.PI * 2, false);
  const hole = new T.Path();
  hole.absarc(0, 0, R - TW / 2, 0, Math.PI * 2, true);
  ring.holes.push(hole);
  const rg = new T.ExtrudeGeometry(ring, { depth: 0.04, bevelEnabled: false, curveSegments: 40 });
  rg.rotateX(-Math.PI / 2);
  add(K.solid(rg, dark, { edges: false }), CX, BASE, CZ);
  // 箭头：在两站之间，指向前进方向（角度递减）
  for (const a of [-3 * Math.PI / 4, -5 * Math.PI / 4, Math.PI / 4, -Math.PI / 4]) {
    const [x, z] = sxz(a), tx = Math.sin(a), tz = -Math.cos(a);   // 切向（角度递减方向）
    const nx = -tz, nz = tx, L = 0.2, H = 0.13;
    add(flat([[x + tx * L, z + tz * L], [x - tx * L * 0.6 + nx * H, z - tz * L * 0.6 + nz * H],
      [x - tx * L * 0.2, z - tz * L * 0.2], [x - tx * L * 0.6 - nx * H, z - tz * L * 0.6 - nz * H]], 0.02, pale, { edges: false }),
    0, BASE + 0.04, 0);
  }

  // ── 中间圆台：第几轮
  add(K.cyl(DISC_R, DISC_H, PAPER, { seg: 32 }), CX, BASE, CZ);
  const discTop = BASE + DISC_H;
  const roundSilk = relabel(g, (t) => {
    const [a, b] = t.split('|');
    return K.at(K.silk(a, DISC_R * 1.6, b ? 0.72 : 0.5, { ink: K.INK, sub: b }), CX, discTop + 0.012, CZ);
  });

  // ── 四个站台
  const stations = STATIONS.map(([id, word, a]) => {
    const [x, z] = sxz(a), s = new T.Group();
    const pad = K.box(PW, PH, PD, PAPER, 0.08);
    s.add(pad);
    const words = (ink) => {
      const t = new T.Group(), n = word.length, lh = (PD - 0.06) / n;
      word.forEach((wd, i) => t.add(K.at(K.silk(wd, PW - 0.08, lh, { ink }), 0, PH + 0.012, (i - (n - 1) / 2) * lh)));
      return t;
    };
    const off = words(K.INK), on = words('#ffffff');
    s.add(off, on);
    add(s, x, BASE + 0.02, z);
    return { id, s, pad, off, on, x, z, y: 0 };
  });

  // ── 右边三个托盘
  const trays = {};
  for (const [id, word, z0] of TRAYS) {
    add(K.silk(word, 1.3, LBL_D, { ink: K.inkOn(color) }), QX1 - 0.68, BASE + 0.012, z0 + LBL_D / 2);
    const z = trayZ(z0);
    add(K.box(QW, TRAY_H, TRAY_D, METAL, 0.08), QCX, BASE, z);
    trays[id] = z;
  }
  const trayTop = BASE + TRAY_H;
  // 在途队首的出口箭头：指回「处理上一步」站
  {
    const [px, pz] = sxz(0);
    const x0 = QX0 + 0.3, z0 = trays.inflight, x1 = px + PW / 2 - 0.06, z1 = trays.inflight;
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
    const hw = 0.06, hh = 0.16, hl = 0.2;
    const P = (s, n) => [x0 + ux * s + nx * n, z0 + uz * s + nz * n];
    add(flat([P(0, -hw), P(L - hl, -hw), P(L - hl, -hh), P(L, 0), P(L - hl, hh), P(L - hl, hw), P(0, hw)], 0.03, dark, { edges: false }),
      0, BASE + TRAY_H + 0.004, 0);
  }

  // ── 名字、小人站的垫子
  add(K.silk(label, 3.0, 0.9, { sub, ink: K.inkOn(color) }), -0.4, BASE + 0.012, 1.76);
  add(K.box(0.8, 0.04, 0.8, pale, 0.1), STAND[0], BASE, STAND[1]);
  const top = BASE + 0.04;

  // ── 请求小牌 A、B、C
  const chips = Object.keys(RID).map((n) => {
    const c = new T.Group();
    c.add(K.box(CHIP, CHIP_H, CHIP, RID[n], 0.06));
    c.add(K.at(K.silk(n, CHIP - 0.08, CHIP - 0.08, { ink: '#ffffff' }), 0, CHIP_H + 0.012, 0));
    g.add(c);
    return { n, c, cur: null, to: null };
  });

  // ── 在途的两块牌子（按名字认领，换位时滑过去）
  const plates = [0, 1].map(() => {
    const p = new T.Group();
    const collar = K.box(PL_W + 0.14, 0.04, PL_D + 0.14, BLUE, 0.08);
    p.add(collar);
    p.add(K.at(K.box(PL_W, PL_H, PL_D, PAPER, 0.06), 0, 0.02, 0));
    const stripes = [0, 1].map((k) => {
      const s = K.at(K.box(0.09, 0.02, PL_D - 0.1, PAPER, 0.02, { edges: false }), -PL_W / 2 + 0.09 + k * 0.12, PL_H + 0.02, 0);
      p.add(s);
      return s;
    });
    const text = relabel(p, (t) => K.at(K.silk(t, PL_W - 0.34, PL_D - 0.08, { ink: K.INK }), 0.14, PL_H + 0.032, 0));
    g.add(p);
    return { p, collar, stripes, text, name: null, cur: null, to: null };
  });

  // ── 还没建好：虚线外框
  const dash = new T.LineLoop(new T.BufferGeometry().setFromPoints(
    [[-2.86, -2.26], [2.86, -2.26], [2.86, 2.26], [-2.86, 2.26]].map(([x, z]) => new T.Vector3(x, BASE + 0.02, z))),
  new T.LineDashedMaterial({ color: K.INK, dashSize: 0.16, gapSize: 0.1 }));
  dash.computeLineDistances();
  g.add(dash);
  const ghostable = [];
  g.traverse((o) => { if ((o.isMesh || o.isLineSegments) && !o.material.map && o !== dash) { o.userData.wasT = o.material.transparent; ghostable.push(o); } });
  const ghost = (off) => {
    dash.visible = off;
    for (const o of ghostable) {
      o.material.transparent = off || o.userData.wasT || false;
      o.material.opacity = off ? 0.38 : 1;
      o.castShadow = !off && o.isMesh;
      o.material.needsUpdate = true;
    }
  };

  let gen = 0;
  function set(state = {}, animate) {
    const on = state.on !== false;
    const phase = state.phase || 'idle', round = state.round || '';
    const waiting = state.waiting || [], running = state.running || [];
    const inflight = (state.inflight || []).slice(0, 2);
    ghost(!on);

    // 中间圆台
    roundSilk(!on ? '' : round ? (phase === 'idle' ? '轮 ' + round + '|空转' : '轮 ' + round) : (phase === 'idle' ? '空转' : ''));

    // 站台
    const stTo = stations.map((s) => {
      const lit = on && s.id === phase;
      K.paint(s.pad, lit ? BLUE : PAPER);
      s.on.visible = lit; s.off.visible = !lit;
      return lit ? 0.1 : 0;
    });

    // 请求小牌：[x, y, z, 大小]
    chips.forEach((m) => {
      let p = null;
      if (waiting.includes(m.n)) p = [chipX(waiting.indexOf(m.n)), trayTop, trays.waiting, 1];
      else if (running.includes(m.n)) p = [chipX(running.indexOf(m.n)), trayTop, trays.running, 1];
      m.to = p || (m.cur ? [m.cur[0], m.cur[1], m.cur[2], 0] : [chipX(0), trayTop, trays.waiting, 0]);
    });

    // 在途牌子：已经在显示的名字留在原来那块，新的名字找一块空的
    const keep = new Set();
    for (const pl of plates) if (pl.name && inflight.includes(pl.name)) keep.add(pl);
    for (const pl of plates) if (!keep.has(pl)) pl.name = null;
    for (const n of inflight) {
      if (plates.some((pl) => pl.name === n)) continue;
      const pl = plates.find((q) => !q.name);
      pl.name = n; pl.cur = null;
    }
    plates.forEach((pl) => {
      const i = pl.name ? inflight.indexOf(pl.name) : -1;
      if (i >= 0) {
        pl.text(pl.name);
        const who = pl.name.split('·')[0].split('').filter((c) => RID[c]);
        pl.stripes.forEach((s, k) => { s.visible = !!who[k]; if (who[k]) K.paint(s, RID[who[k]]); });
        pl.collar.visible = on && phase === 'launch' && i === inflight.length - 1;
        pl.to = [plX(i), trayTop, trays.inflight, 1];
      } else {
        pl.to = pl.cur ? [pl.cur[0], pl.cur[1], pl.cur[2], 0] : [plX(0), trayTop, trays.inflight, 0];
      }
    });

    const me = ++gen;
    const movers = [...chips, ...plates];
    const from = movers.map((m) => (!m.cur ? m.to.map((v, j) => (j === 3 ? 0 : v)) : m.cur[3] < 0.01 ? m.to.map((v, j) => (j === 3 ? 0 : v)) : m.cur.slice()));
    const y0 = stations.map((s) => s.y);
    const step = (k) => {
      if (me !== gen) return;
      movers.forEach((m, i) => {
        m.cur = m.to.map((v, j) => from[i][j] + (v - from[i][j]) * k);
        const obj = m.c || m.p, [x, y, z, s] = m.cur;
        obj.position.set(x, y, z);
        obj.scale.setScalar(Math.max(s, 0.001));
        obj.visible = s > 0.01;
      });
      stations.forEach((s, i) => { s.y = y0[i] + (stTo[i] - y0[i]) * k; s.s.position.y = BASE + 0.02 + s.y; });
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  const at = (x, y, z) => [x * w / 5.8, y, z * d / 4.6];
  const [lx, lz] = sxz(Math.PI / 2), [rx, rz] = sxz(-Math.PI / 2);
  const legend = [
    { at: at(rx, BASE + PH + 0.02, rz), title: '一轮四件事',
      text: '默认每轮依次：收请求、排下一步、交给 GPU、处理上一步的结果。', ref: ['python/sglang/srt/managers/scheduler.py', 2509, 2548] },
    { at: at(lx, BASE + PH + 0.02, lz), title: '发射就返回',
      text: 'run_batch 只把前向排进 GPU，不等它算完，CPU 马上往下走。', ref: ['python/sglang/srt/managers/scheduler.py', 2537, 2541] },
    { at: at(plX(0), trayTop + PL_H, trays.inflight), title: '在途队列',
      text: '刚发射的排队尾，上一步从队首取出处理；本演示里同时最多挂 2 个。', ref: ['python/sglang/srt/managers/scheduler_components/inflight_steps.py', 33, 37] },
    { at: at(chipX(0), trayTop, trays.waiting), title: '等待与运行',
      text: '新请求进等待队列；prefill 发射后并进运行批，再由 decode 接着算。', ref: ['python/sglang/srt/managers/scheduler.py', 5079, 5090] },
  ];

  return { group, top, stand: [STAND[0] * w / 5.8, STAND[1] * d / 4.6], set, legend };
}

// ───────────────────────── 进入内部：overlap 调度到底怎么重叠（请求 A 的轮 A1–A10） ─────────────────────────
//
// 画面从后到前：
//   ① 最后一排：每一栏的轮号（一栏 = 一轮，时间从左往右）
//   ② 三条泳道：Scheduler 主线程（CPU，蓝色小人在这条道上走）/ forward 流（GPU）/ copy 流（GPU）
//      CPU 道上一轮分几格：排 · 发射 · 等 · 处理；forward 道上是一次次前向（A·P、A·D1…），copy 道上是"拷回"
//   ③ 下方左：循环里的变量（名牌 + 值）；下方右：在途队列 2 格、FutureMap 的 output_tokens_buf 5 格、
//      "buf[4] 依次被写成" 与 "A.output_ids" 两条按输出序号对齐的带子（CPU 那条比 GPU 那条短一格）
//
// 部件 → 源码（路径从仓库根写起；srt/ = python/sglang/srt/）
//   一栏 = 一轮                 event_loop_overlap 的 while 转一次                          srt/managers/scheduler.py:2502-2556
//   CPU 道「排」                 get_next_batch_to_run                                      scheduler.py:2528-2534, 5079-5160
//   CPU 道「发射」               run_batch：只往 GPU 的流里排活就返回                         scheduler.py:2537-2541, 6260-6326
//   CPU 道「等」「处理」          pop_and_process → copy_done.synchronize → 追加 output_ids   scheduler.py:2497-2500, 2546-2548；
//                                                                                          scheduler_components/batch_result_processor.py:445-446, 1341-1342
//   forward 道的方块             一次前向 + 采样 + 写 FutureMap                             scheduler.py:6290-6314；overlap_utils.py:176-177, 874-876
//   copy 道的小块                copy 流等 forward 流后 D2H，记 copy_done                     scheduler.py:6664-6669；managers/utils.py:287, 318
//   在途队列 2 格                inflight_steps：队尾 push、队首 popleft                      scheduler.py:2541, 2499
//   FutureMap 5 格               output_tokens_buf，按 req_to_token 的行号存                 overlap_utils.py:338-339, 358-364
//   蓝色小人                     Scheduler 进程的主线程；躺下 = 在 copy_done 上等
//
// 颜色按 model-spec 第十一节：橙 = 这一步读 / 写的；金 = 已提交、不再变的输出；墨色牌 = 一次判断的结果；深灰白字 = 变量名牌；
// 半透明 + 虚线边 = 没有 / 已被覆盖。本场景另有约定：forward 道方块左端的玫红条 = 请求 A。
// 数据：story.md 7.3、7.5、7.6（A 在行 4，所以用 FutureMap 格 4）；FutureMap 逐轮值照 .review/check/dc1_tokens_futuremap.py 的输出。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const LGREY = '#e9ecef', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a';
  const LANE = '#dee2e6', AC = RID.A;

  // ── 尺寸
  const SW = 26.2, SD = 10.8, FT = 0.12, LT = FT + 0.06;            // 地板；泳道顶
  const ZMAN = -4.85, ZCPU = -3.85, ZF = -2.45, ZCP = -1.2, ZH = -0.25;   // 小人走的那一条、三条泳道的中线、轮号行（时间轴）
  const DCPU = 1.3, DF = 1.3, DCP = 1.0;
  const ZQ = 0.95, ZFM = 2.2, ZFML = 2.9, ZG = 3.7, ZC = 4.55, ZBL = 5.1;   // 在途、FutureMap、两条带子
  const XS = -3.2;                                                    // 下方格子的起点
  const XT = -5.2, TW_ = 3.3;                                         // 下方结构名牌
  const VZ0 = 0.95, VDZ = 0.74;                                       // 左下变量
  const FMX = (i) => XS + 0.75 + i * 1.6, BX = (i) => XS + 0.65 + i * 1.4, QX = (i) => XS + 1.0 + i * 2.1;

  // ── 数据（story.md 7.3 / 7.6）
  const AOUT = [12095, 25521, 101, 374, 279, 1290, 4226, 13];

  // ── 栏：[轮, 类型, 宽]
  const COLS = [['1', 'first', 4.0], ['2', 'full', 3.4], ['3', 'full', 3.1], ['4', 'mini', 1.5], ['5', 'mini', 1.5], ['6', 'mini', 1.5],
    ['7', 'mini', 1.5], ['8', 'mini', 1.5], ['9', 'full', 3.7], ['10', 'idle', 1.4]];
  const SLOTS = {
    first: { recv: [0.02, 0.20], plan: [0.22, 0.46], launch: [0.48, 0.66], none: [0.68, 0.98] },
    full: { plan: [0.03, 0.26], launch: [0.29, 0.52], wait: [0.55, 0.72], proc: [0.74, 0.97] },
    mini: { launch: [0.04, 0.96], wait: [0.45, 0.6] },          // 窄栏：CPU 道只画一块"发射 / 处理"；wait 只用来定 GPU 道方块的边界
    idle: { idle: [0.06, 0.94] },
  };
  const col = {};
  { let x = -10.2; for (const [r, t, w] of COLS) { col[r] = { x0: x, x1: x + w, t, w }; x += w; } }
  const slot = (r, s) => { const c = col[r], f = SLOTS[c.t][s]; return [c.x0 + f[0] * c.w, c.x0 + f[1] * c.w]; };
  const RN = (k) => String(k);

  // ── 时间线上的东西，按出现先后排；state.tl = 最后一个可见的 id
  //   { id, lane: 'c'|'f'|'k', x0, x1, lines, ghost }
  const TL = [];
  const cpu = (r, s, lines, ghost) => { const [x0, x1] = slot(r, s); TL.push({ id: `c:${r}:${s}`, lane: 'c', x0, x1, lines, ghost }); };
  const fwdName = (k) => (k === 0 ? 'A·P' : 'A·D' + k);
  const fwd = (k) => {                       // 第 k 次前向（0 = A·P），在轮 A(k+1) 发射
    const x0 = k === 0 ? slot('1', 'launch')[0] : slot(RN(k + 1), 'wait')[0], x1 = slot(RN(k + 2), 'wait')[0];
    TL.push({ id: 'f:' + k, lane: 'f', x0, x1, k });
    const [c0, c1] = slot(RN(k + 2), 'wait');
    TL.push({ id: 'k:' + k, lane: 'k', x0: c0, x1: c1, k });
  };
  cpu('1', 'recv', ['收', 'A']); cpu('1', 'plan', ['排', 'A·P']); cpu('1', 'launch', ['发射', 'A·P']);
  fwd(0); cpu('1', 'none', ['没有', '上一步'], true);
  for (let j = 2; j <= 8; j++) {
    const r = RN(j), mini = col[r].t === 'mini';
    if (mini) { cpu(r, 'launch', ['发射 ' + fwdName(j - 1), '处理 ' + fwdName(j - 2)]); fwd(j - 1); continue; }
    cpu(r, 'plan', ['排', fwdName(j - 1)]);
    cpu(r, 'launch', ['发射', fwdName(j - 1)]);
    fwd(j - 1);
    cpu(r, 'wait', ['等']);
    cpu(r, 'proc', ['处理', fwdName(j - 2)]);
  }
  cpu('9', 'plan', ['剔除', 'A']); cpu('9', 'launch', ['不', '发射'], true);
  TL.push({ id: 'f:gap', lane: 'f', x0: slot('9', 'wait')[0], x1: col['10'].x1 - 0.1, ghost: true, lines: ['这一轮没有新的前向排上'] });
  cpu('9', 'wait', ['等']); cpu('9', 'proc', ['处理', 'A·D7']);
  cpu('10', 'idle', ['on_idle', '空转']);
  const TLI = Object.fromEntries(TL.map((t, i) => [t.id, i]));
  const tlOf = (id) => TL[TLI[id]];

  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const tw = (t) => { let a = 0, c = 0; for (const ch of String(t)) (ch.charCodeAt(0) > 255 ? c++ : a++); return 0.2 * a + 0.34 * c + 0.3; };
  function dashRect(w, d, colr, t = 0.05) {
    const g = new THREE.Group(), DL = 0.2, GAP = 0.12;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = step - GAP;
        const m = K.box(horiz ? l : t, 0.03, horiz ? t : l, colr, 0.01, { edges: false });
        g.add(horiz ? K.at(m, c, 0, off) : K.at(m, off, 0, c));
      }
    };
    side(w, true, -d / 2); side(w, true, d / 2); side(d, false, -w / 2); side(d, false, w / 2);
    return noShadow(g);
  }
  // 一块印着字的平板，原点在底面中心
  function plate(lines, w, d, c, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(c);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, c, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.04) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.04) / n)));
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY, ink: DGREY });
  function frame(w, d, c, t = 0.09) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, c, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  // 变量名牌：套环（平时浅灰，这一步动了就是橙）+ 深灰白字的牌
  function tag(text, w = tw(text), d = 0.56) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  function person(c, lie) {
    const g = new THREE.Group(), b = new THREE.Group();
    b.add(K.cyl(0.3, 0.66, c, { rTop: 0.14, seg: 20, edges: false }));
    b.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), c, { edges: false }), 0, 0.85, 0));
    if (lie) { b.rotation.z = -Math.PI / 2; b.position.y = 0.3; }
    g.add(b);
    return g;
  }
  const GREY = '#ced4da';
  // 最后一步的对照板：同一段放进 event_loop_normal（scheduler.py:2479-2482）是什么样。时长只是示意
  const CMPX = 4.6, CMPZ = 2.75, CPW = 16.4, CPD = 5.3, CT0 = -4.5, CSC = 1.9;
  const CZR = { oc: -1.25, og: -0.35, nc: 0.75, ng: 1.65 };          // 两排各两条：开 overlap 的 CPU / GPU，不开的 CPU / GPU
  function cmpPanel() {
    const g = new THREE.Group();
    g.add(K.box(CPW, 0.04, CPD, '#f8f9fa', 0.1));
    g.add(K.at(dashRect(CPW - 0.1, CPD - 0.1, DGREY, 0.06), 0, 0.045, 0));
    g.add(K.at(plate('对照（示意）：同一段，放进不开 overlap 的 event_loop_normal', CPW - 0.6, 0.6, DGREY, { h: 0.06 }), 0, 0.04, -2.2));
    const rowLab = (lines, z) => g.add(K.at(plate(lines, 2.3, 1.7, LGREY, { h: 0.05 }), -6.75, 0.04, z));
    rowLab(['开 overlap', '（本场景）'], (CZR.oc + CZR.og) / 2);
    rowLab(['不开 overlap', 'event_loop_normal'], (CZR.nc + CZR.ng) / 2);
    for (const z of [CZR.oc, CZR.nc]) g.add(K.at(plate('CPU', 0.75, 0.8, LANE, { h: 0.05 }), -5.0, 0.04, z));
    for (const z of [CZR.og, CZR.ng]) g.add(K.at(plate('GPU', 0.75, 0.8, LANE, { h: 0.05 }), -5.0, 0.04, z));
    const blk = (t0, t1, z, lines, kind) => {
      const w = (t1 - t0) * CSC - 0.06, x = CT0 + ((t0 + t1) / 2) * CSC;
      const p = kind === 'gap' ? plate(lines, w, 0.8, LGREY, { h: 0.05, opacity: 0.5, dash: DGREY, ink: NAME })
        : plate(lines, w, 0.8, kind === 'wait' ? LGREY : PAPER, { h: 0.1 });
      g.add(K.at(p, x, 0.04, z));
    };
    for (const [a, b, l, k] of [[0.3, 1.5, '排、发射'], [1.5, 3.2, '等 A·P', 'wait'], [3.2, 4.0, '处理'], [4.0, 5.2, '排、发射'],
      [5.2, 6.4, '等 A·D1', 'wait']]) blk(a, b, CZR.oc, l, k);
    for (const [a, b, l] of [[0, 3.2, 'A·P'], [3.2, 6.4, 'A·D1']]) blk(a, b, CZR.og, l);
    for (const [a, b, l, k] of [[0, 3.2, '等 A·P', 'wait'], [3.2, 4.0, '处理'], [4.0, 5.2, '排、发射'], [5.2, 6.4, '等 A·D1', 'wait']]) blk(a, b, CZR.nc, l, k);
    for (const [a, b, l, k] of [[0, 3.2, 'A·P'], [3.2, 5.2, '空着', 'gap'], [5.2, 6.4, 'A·D1…']]) blk(a, b, CZR.ng, l, k);
    g.add(K.at(K.silk('GPU 不空等的前提：CPU 一轮比一次前向快【推断，没量过】；方块长短只是示意', CPW - 1.0, 0.5, { ink: NAME }), 0, 0.05, 2.3));
    return noShadow(g);
  }

  // ── 常驻：地板、三条泳道和道名、各栏的轮号
  group.add(K.box(SW, FT, SD, K.shade(color, 1.88), 0.2));
  const LX0 = col['1'].x0 - 0.1, LX1 = col['10'].x1 + 0.1;
  for (const [z, dd, lines] of [[ZCPU, DCPU, ['CPU 主线程', '按轮对齐']], [ZF, DF, ['GPU forward 流', '只表先后']], [ZCP, DCP, ['GPU copy 流', '只表先后']]]) {
    group.add(K.at(noShadow(K.box(LX1 - LX0, 0.06, dd, LANE, 0.06)), (LX0 + LX1) / 2, FT, z));
    group.add(K.at(plate(lines, 2.6, dd - 0.1, LANE, { h: 0.06 }), -11.65, FT, z));
  }
  const colName = (r) => '轮 ' + r;

  // ── 状态 → 画面
  //   tl      时间线上最后一个可见的 id          hot  [id]  这一步动的方块（橙）
  //   r       当前轮（轮号牌深灰）  rHot 轮号牌橙   man  [CPU 方块 id, 'lie'?]  蓝色小人站 / 躺在哪
  //   src     [前向号 k, 文字]  这一步 forward 方块上的 input_ids 来源牌（橙）   gate  A·P 左端的"先等 schedule 流"牌
  //   q       在途队列 [名字…]  qHot [下标]   pop 正在处理的那一个（队列右边）
  //   fm      格 4 的值（null = 未初始化）  fmHot  格 4 这一步被读 / 写
  //   g       buf[4] 写过几个值   gHot    最新那个是这一步写的
  //   o       A.output_ids 有几个   oHot  最后一个是这一步追加的
  //   vars    [[名字, 值, 'hot'|'']]  左下变量     fn  [函数, 小字]   vd  { t, x, z, w } 墨色结果牌   copyDone  copy_done 灯（'hot'）
  function build(s, W) {
    const hot = new Set(s.hot || []), lastI = s.tl ? TLI[s.tl] : -1;
    // 轮号
    for (const [r] of COLS) {
      const c = col[r], cur = s.r === r, cc = cur ? (s.rHot ? HOT : NAME) : PAPER;
      W(`hd|${r}|${cc}`, () => plate(colName(r), c.w - 0.12, 0.5, cc, { h: 0.06 }), [(c.x0 + c.x1) / 2, FT, ZH]);
    }
    // 时间线
    for (let i = 0; i <= lastI; i++) {
      const t = TL[i], h = hot.has(t.id), xm = (t.x0 + t.x1) / 2, w = t.x1 - t.x0 - 0.06;
      if (t.lane === 'c') {
        const d = DCPU - 0.2, c = h ? HOT : PAPER;
        if (t.ghost) W(`${t.id}|g`, () => ghost(t.lines, w, d), [xm, LT, ZCPU]);
        else W(`${t.id}|${c}`, () => plate(t.lines, w, d, c, { h: 0.12 }), [xm, LT, ZCPU]);
      } else if (t.lane === 'f') {
        const d = DF - 0.2;
        if (t.ghost) { W(`${t.id}|g`, () => ghost(t.lines, w, d), [xm, LT, ZF]); continue; }
        const c = h ? HOT : PAPER, k = t.k, name = fwdName(k);
        const io = k === 0 ? '10 个 id → 12095' : `${AOUT[k - 1]} → ${AOUT[k]}`;
        const src = s.src && s.src[0] === k;
        W(`${t.id}|${c}|${src}`, () => {
          const g = new THREE.Group();
          g.add(K.box(w, 0.12, d, c, 0.05));
          g.add(K.at(K.box(0.2, 0.04, d - 0.1, AC, 0.03, { edges: false }), -w / 2 + 0.16, 0.12, 0));
          const ink = K.inkOn(c), tx0 = -w / 2 + 0.32, tw_ = w - 0.38;
          g.add(K.at(K.silk(name, tw_, d * 0.48, { ink }), tx0 + tw_ / 2, 0.132, -d * 0.24));
          if (!src) g.add(K.at(K.silk(io, tw_, d * 0.42, { ink }), tx0 + tw_ / 2, 0.132, d * 0.24));
          return noShadow(g);
        }, [xm, LT, ZF]);
        if (src) W(`src|${k}|${s.src[1]}`, () => tag(s.src[1], Math.min(tw(s.src[1]), w - 0.5), 0.46), [xm + 0.12, LT + 0.12, ZF + d * 0.22], HOT);
      } else {
        const d = DCP - 0.2, c = h ? HOT : PAPER, big = w > 0.35;
        W(`${t.id}|${c}`, () => plate(big ? ['拷', '回'] : [], w, d, c, { h: 0.1 }), [xm, LT, ZCP]);
      }
    }
    if (s.gate) {
      const t = tlOf('f:0'), gx0 = col['1'].x0 + 0.05, gx1 = t.x0 - 0.06;
      W('gate', () => plate(['等', 'schedule 流'], gx1 - gx0, DF - 0.2, HOT, { h: 0.1, dash: INK }), [(gx0 + gx1) / 2, LT, ZF]);
    }
    if (s.copyDone) {
      const t = tlOf(s.copyDone[0]);
      W(`cd|${s.copyDone[0]}`, () => tag('copy_done', tw('copy_done'), 0.5), [t.x1 + tw('copy_done') / 2 + 0.2, LT, ZCP], s.copyDone[1] ? HOT : GREY);
    }
    // 小人
    if (s.man) {
      const t = tlOf(s.man[0]), lie = s.man[1] === 'lie';
      W(`man|${lie}`, () => person(MAN, lie), lie ? [(t.x0 + t.x1) / 2 - 0.5, FT, ZMAN] : [(t.x0 + t.x1) / 2, FT, ZMAN]);
    }
    if (s.cmp) { W('cmp', cmpPanel, [CMPX, LT - 0.06, CMPZ]); return; }
    if (s.bare) return;                       // 第 1 步只看三条道
    // ── 下方：结构名牌
    W('t.q', () => tag('inflight_steps（在途）', TW_), [XT, LT - 0.06, ZQ]);
    W('t.fm', () => tag('output_tokens_buf', TW_), [XT, LT - 0.06, ZFM]);
    W('t.fm2', () => plate(['FutureMap · 在 GPU 上', '一格 = 一行'], TW_, 0.72, LGREY, { h: 0.04 }), [XT, LT - 0.06, ZFML + 0.05]);
    W('t.g', () => tag('格 4 的历史（示意）', TW_), [XT, LT - 0.06, ZG]);
    W('t.o', () => tag('A.output_ids（CPU）', TW_), [XT, LT - 0.06, ZC]);
    // 在途队列 2 格
    const q = s.q || [], qHot = new Set(s.qHot || []);
    for (let i = 0; i < 2; i++) {
      const x = QX(i);
      W(`q.box${i}`, () => frame(2.0, 0.72, DGREY, 0.06), [x, LT - 0.05, ZQ]);
      W(`q.lab${i}`, () => K.at(K.silk(i ? '队尾' : '队首', 1.0, 0.42, { ink: NAME }), 0, 0, 0), [x, LT - 0.04, ZQ + 0.58]);
      if (q[i]) { const c = qHot.has(i) ? HOT : PAPER; W(`q${i}|${q[i]}|${c}`, () => plate(q[i], 1.8, 0.58, c, { h: 0.12 }), [x, LT - 0.05, ZQ]); }
    }
    if (s.pop) W(`pop|${s.pop}`, () => plate(['popleft →', '正在处理 ' + s.pop], 2.2, 0.8, HOT, { h: 0.08 }), [QX(1) + 2.45, LT - 0.05, ZQ]);
    // FutureMap 5 格
    for (let i = 0; i < 5; i++) {
      const x = FMX(i), v = i === 4 ? s.fm : null;
      if (v == null) W(`fm${i}|u`, () => plate('未初始化', 1.5, 0.85, LGREY, { h: 0.05, opacity: 0.5, dash: DGREY, ink: DGREY }), [x, LT - 0.05, ZFM]);
      else { const c = s.fmHot ? HOT : PAPER; W(`fm${i}|${v}|${c}`, () => plate(String(v), 1.5, 0.85, c, { h: 0.12 }), [x, LT - 0.05, ZFM]); }
      W(`fml${i}`, () => plate(i === 0 ? '格 0 占位' : i === 4 ? '格 4 · A' : '格 ' + i, 1.5, 0.42, i === 4 ? AC : LGREY, { h: 0.03 }), [x, LT - 0.05, ZFML]);
    }
    // 两条带子：同一列 = 第几个输出
    const g = s.g || 0, o = s.o || 0;
    for (let i = 0; i < 8; i++) {
      const x = BX(i);
      if (i < g) {
        const latest = i === g - 1;
        if (!latest) W(`g${i}|old`, () => ghost(String(AOUT[i]), 1.3, 0.68), [x, LT - 0.05, ZG]);
        else { const c = PAPER; W(`g${i}|${c}`, () => plate(String(AOUT[i]), 1.3, 0.68, c, { h: 0.12 }), [x, LT - 0.05, ZG]); }
      } else W(`g${i}|e`, () => frame(1.26, 0.64, GREY, 0.04), [x, LT - 0.05, ZG]);
      if (i < o) { const c = s.oHot && i === o - 1 ? HOT : GOLD; W(`o${i}|${c}`, () => plate(String(AOUT[i]), 1.3, 0.68, c, { h: 0.12 }), [x, LT - 0.05, ZC]); }
      else W(`o${i}|e`, () => frame(1.26, 0.64, GREY, 0.04), [x, LT - 0.05, ZC]);
      W(`bl${i}`, () => K.at(K.silk(`第 ${i + 1} 个`, 1.2, 0.36, { ink: NAME }), 0, 0, 0), [x, LT - 0.04, ZBL]);
    }
    // 结果牌
    if (s.vd) W(`vd|${s.vd.t.join('|')}`, () => plate(s.vd.t, s.vd.w, 0.5 * s.vd.t.length + 0.14, INK, { h: 0.1 }), [s.vd.x, LT + 0.02, s.vd.z]);
    // 左下：变量
    (s.vars || []).forEach(([name, val, mode], i) => {
      const z = VZ0 + i * VDZ, c = mode === 'hot' ? HOT : PAPER;
      W(`vn${i}|${name}`, () => plate(name, 2.8, 0.6, NAME, { h: 0.06 }), [-11.2, LT - 0.06, z]);
      W(`vv${i}|${val}|${c}`, () => plate(val, 2.3, 0.6, c, { h: 0.1 }), [-8.5, LT - 0.06, z]);
    });
    if (s.fn) W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.6, 1.0, LGREY, { h: 0.08 }), [6.6, LT - 0.06, ZQ + 0.1]);
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, c) => wanted.set(key, { make, p, c }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), c: null };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.c && it.c !== w.c && it.obj.userData.tint) { it.c = w.c; K.paint(it.obj.userData.tint, w.c); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 锚点与镜头
  const blk = (id) => { const t = tlOf(id), z = t.lane === 'c' ? ZCPU : t.lane === 'f' ? ZF : ZCP; return [(t.x0 + t.x1) / 2, LT + 0.14, z]; };
  const fmAt = (i) => [FMX(i), LT + 0.08, ZFM];
  const gAt = (i) => [BX(i), LT + 0.08, ZG];
  const oAt = (i) => [BX(i), LT + 0.08, ZC];
  const qAt = (i) => [QX(i), LT + 0.08, ZQ];
  const varAt = (i) => [-9.45, LT + 0.06, VZ0 + i * VDZ];   // 落在值牌左端，不盖住值
  const hdAt = (r) => [(col[r].x0 + col[r].x1) / 2, LT, ZH];
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.0];
  const ZTOP = ZMAN - 0.5;

  // 变量的几种取值
  const VAR = (round, wq, rb, lb, inf, sl, hotIdx = []) => [['轮', round], ['waiting_queue', wq], ['running_batch', rb], ['last_batch', lb], ['A.inflight_steps', String(inf)], ['seq_lens', sl]]
    .map(([n, v], i) => [n, v, hotIdx.includes(i) ? 'hot' : '']);
  const fnLaunch = (k, r) => [`run_batch(${fwdName(k)})`, `轮 ${r} · 发射`];

  const SCH = 'python/sglang/srt/managers/scheduler.py', OVL = 'python/sglang/srt/managers/overlap_utils.py',
    BRP = 'python/sglang/srt/managers/scheduler_components/batch_result_processor.py';
  const CMP = (t, row) => [CMPX + CT0 + t * CSC, LT + 0.1, CMPZ + CZR[row]];   // 对照板上某一时刻、某一排的位置

  const steps = [
    { title: '一条线程、两条流，一栏一轮',
      text: '这一层看 Scheduler 进程的主循环 event_loop_overlap 怎么让 CPU 和 GPU 同时干活。最上面一条是 CPU 上的 Scheduler 主线程（蓝色小人）；下面两条是 GPU 上的流：forward 流跑前向，copy 流把采样结果拷回 CPU。流是 GPU 上按顺序执行的一条任务队列，不是线程【外部：CUDA】。时间从左往右：CPU 那条按轮对齐，一栏是一轮（循环转一次）；GPU 两条上的方块只表示先后。',
      code: ['python/sglang/srt/managers/scheduler.py', 2493, 2500],
      view: V(-13.0, ZTOP, 0.6, 0.2),
      state: { bare: 1 },
      notes: [
        { at: [-11.65, LT + 0.08, ZCPU], title: 'CPU：Scheduler 主线程', text: '排批、发射、处理结果都在这一条上，一个线程按先后做。' },
        { at: [-11.65, LT + 0.08, ZF], title: 'GPU：forward / copy 两条流', text: '另有一条 schedule 流（主线程排批时下的 GPU 活排在它上面），画面上不单画，用到时交代。' },
        { at: hdAt('2'), title: '一栏一轮', text: '轮 1–3 每个动作都演；轮 4–8 画窄一些，照此类推。GPU 方块的长短、落在哪一栏只表示先后，不代表真实时长。' },
      ] },
    { title: '开机后：都还是空的',
      text: '开机后、A 来之前：在途队列 inflight_steps（已发射、结果还没处理的那几步）是空的；last_batch（上一轮发射的批）是 None；运行批 running_batch 是个空批。FutureMap 的 output_tokens_buf 是 GPU 上一排格子，一格对应 req_to_token 的一行（req_to_token：每条请求一行、按位置记槽号的表；4 行【假设】加占位的行 0，共 5 格）。源码把我们说的"行"叫 slot、"槽"叫 page，和字面相反。',
      code: ['python/sglang/srt/managers/scheduler.py', 1555, 1571],
      view: V(-13.2, 0.4, 5.0, 3.3),
      state: { vars: VAR('开机后', '[ ]', '空批', 'None', 0, '—', [3]), fn: ['Scheduler.__init__', '开机时建好'] },
      notes: [
        { at: varAt(3), title: 'last_batch = None', text: '每一轮末尾记下"这一轮发射了哪个批"，下一轮靠它决定有没有上一步要处理（scheduler.py:2546, 2554）。' },
        { at: qAt(0), title: '在途队列', text: '队尾放刚发射的，队首取出处理（scheduler_components/inflight_steps.py:33-37）。' },
        { at: fmAt(2), title: '没写过 = 未初始化', text: '非调试模式下用 torch.empty 建（overlap_utils.py:358-364），里面不是 0。格 0 对应占位行，CUDA graph 补出来的条读写它无害（:338-339）。' },
      ] },
    { title: '轮 1：收到 A',
      text: '轮 1（轮号只数有活的轮：A 独自跑的这一段是轮 1–10）。循环里先收请求：ingest_requests 把请求管里的东西抽干。A（Answer in one word. The capital of France is，10 个 token）进等待队列。',
      code: ['python/sglang/srt/managers/scheduler.py', 2509, 2510],
      view: V(-13.2, ZTOP, -5.0, 2.4),
      state: { tl: 'c:1:recv', hot: ['c:1:recv'], r: '1', rHot: 1, man: ['c:1:recv'], vars: VAR('1', '[A]', '空批', 'None', 0, '—', [0, 1]), fn: ['ingest_requests()', '轮 1 · 收请求'] },
      notes: [
        { at: varAt(1), title: 'waiting_queue = [A]', text: '请求怎么从管道里来，见"三条管道"。' },
        { at: blk('c:1:recv'), title: '蓝色小人', text: 'Scheduler 主线程。它站在哪一格，就是在做哪件事。' },
      ] },
    { title: '轮 1：排出 A·P',
      text: 'get_next_batch_to_run：有等待的请求，先排 prefill（把 prompt 一次算完）。查前缀树、算预算、给 A 拿 req_to_token 的行 4 和槽 1–10（槽 = KV 池里存一个 token 的 K/V 的位置；这几件事见"准入""前缀树""KV 池"零件）。空闲行 [1, 2, 3, 4] 从尾部拿，所以 A 是行 4。排出一个只有 A 的 prefill 批，记作 A·P（A 的 prefill；后面的 A·D1 = A 的第 1 次 decode）。',
      code: ['python/sglang/srt/managers/scheduler.py', 2528, 2534],
      view: V(-13.2, ZTOP, -5.0, 4.9),
      state: { tl: 'c:1:plan', hot: ['c:1:plan'], r: '1', man: ['c:1:plan'], vars: VAR('1', '[ ]', '空批', 'None', 0, '[10]', [1, 5]), fn: ['get_next_batch_to_run()', '轮 1 · 排'] },
      notes: [
        { at: blk('c:1:plan'), title: 'batch = A·P', text: 'plan.batch_to_run：这一轮要发射的批。A·P 自成一批，运行批仍是空的。' },
        { at: varAt(5), title: 'seq_lens = [10]', text: 'A 这一条的长度：10 个 prompt token。' },
      ] },
    { title: '发射 A·P：先等，再拷输入',
      text: 'run_batch(A·P)，A.inflight_steps 0 → 1。模型的计算不在 CPU 上做：run_batch 把活排进 GPU 的 forward 流就返回【外部：CUDA 内核异步发射】。第一件：forward 流 wait_stream(schedule_stream)，先等 schedule 流上已排下的活；这是 GPU 上两条流之间的等，CPU 不停【外部：wait_stream 不阻塞主机线程】。第二件：prefill 的 10 个 token id 早放在 pinned（锁页）CPU 内存里，这里在 forward 流上排一次拷到 GPU。中间 if gpu_only_lens 那几行只在 AMD 卡上走，本演示不走。',
      code: ['python/sglang/srt/managers/scheduler.py', 6260, 6272],
      view: V(-13.2, ZTOP, -3.5, 4.2),
      state: { tl: 'f:0', hot: ['c:1:launch', 'f:0'], r: '1', man: ['c:1:launch'], gate: 1, src: [0, 'input_ids ← pinned CPU'], vars: VAR('1', '[ ]', '空批', 'None', 1, '[10]', [4]), fn: fnLaunch(0, '1') },
      notes: [
        { at: [(col['1'].x0 + tlOf('f:0').x0) / 2, LT + 0.14, ZF], title: '等 schedule 流', text: '虚线边：等的那条流画面上没画。【推断】保证排批时写进显存的东西（比如 req_to_token 的行 4）先落地，前向再读；源码这一行没写注释。' },
        { at: [blk('f:0')[0] + 0.12, LT + 0.2, ZF + 0.27], title: 'input_ids 从哪来', text: 'prefill：pinned CPU 上的 10 个 id 拷到 GPU（overlap_utils.py:149-150, 173）。' },
        { at: blk('c:1:launch'), title: '只是"排上了"', text: '方块画到了下一栏，只表示它在 GPU 上排着；什么时候算完，CPU 不知道。' },
      ] },
    { title: 'GPU 上前向、采样',
      text: '还是排在 forward 流上：模型前向（28 层，见"模型执行"零件），然后采样。贪心采样就是取 logits（模型给词表里每个 token 打的分）最大的那个：12095（" Paris"）。输出的 token 都是【假设】的示例，真实模型没跑过。这个数算出来后留在 GPU 上，CPU 不知道。',
      code: ['python/sglang/srt/managers/scheduler.py', 6290, 6292],
      view: V(-10.6, ZTOP, 0.5, 0.1),
      state: { tl: 'f:0', hot: ['f:0'], r: '1', man: ['c:1:launch'], vars: VAR('1', '[ ]', '空批', 'None', 1, '[10]'), fn: ['forward_batch_generation(A·P)', '轮 1 · 排上 forward 流'],
        vd: { t: ['前向 + argmax → 12095'], x: -2.0, z: ZF, w: 4.2 } },
      notes: [
        { at: blk('f:0'), title: '10 个 id → 12095', text: 'logits 只取最后一个位置（位置 9），所以 prefill 只出 1 个 token。' },
        { at: [-2.0, LT + 0.12, ZF], title: '计算结果', text: '墨色牌 = 一次计算的结果，用完就收。' },
      ] },
    { title: '格 4 写入 12095',
      text: '还在 forward 流上：把采出的 token（代码里叫 bonus_tokens）写进 FutureMap 的第 4 格——4 是 A 在 req_to_token 里的行号，不是它在批里的位置（第 0 条）。这一格留给下一步 decode 当输入。画面上先写出 12095；真正写进去要等 GPU 执行到这里。下面那条"格 4 的历史"是示意：按第几个输出，记下格 4 先后被写成什么。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 874, 876],
      view: V(-9.0, -3.3, 5.0, 4.1),
      state: { tl: 'f:0', hot: ['f:0'], r: '1', man: ['c:1:launch'], fm: 12095, fmHot: 1, g: 1, gHot: 1, vars: VAR('1', '[ ]', '空批', 'None', 1, '[10]'), fn: ['FutureMap.stash：写格 4', '轮 1 · 排上 forward 流'] },
      notes: [
        { at: fmAt(4), title: 'buf[4] = 12095', text: 'output_tokens_buf[req_pool_indices] = bonus_tokens；req_pool_indices = [4]（scheduler.py:6275, 6314 → overlap_utils.py:850-876）。' },
        { at: fmAt(4).map((v, i) => (i === 2 ? v + 0.7 : v)), title: '为什么按行号存', text: '源码注释只说按行号（req_pool_idx）存（overlap_utils.py:338）。【推断】批里有谁、排第几会变（有请求被剔掉，后面的就往前挪），行号在请求结束前不变（本演示没有退让）；按行号存，下一步不管批怎么变都能按自己的行号取到。' },
        { at: gAt(0), title: '格 4 的历史（示意）', text: '格 4 只留最新一个；这条带子把被盖掉的旧值画成虚线，方便和下面 CPU 那条对照。' },
      ] },
    { title: 'copy 流拷回结果',
      text: '最后一件也是排上去的：copy 流先等 forward 流（前向和采样做完），再把 next_token_ids 拷进 CPU 的锁页内存，然后在 copy 流上记一个事件 copy_done。CPU 之后要读这个结果，就等这个事件。这份拷贝和格 4 是两份：格 4 留在 GPU 给下一步当输入，拷回的这份给 CPU 记账。',
      code: ['python/sglang/srt/managers/scheduler.py', 6664, 6669],
      view: V(-10.0, -3.3, 0.5, 0.1),
      state: { tl: 'k:0', hot: ['k:0'], r: '1', man: ['c:1:launch'], fm: 12095, g: 1, copyDone: ['k:0', 1], vars: VAR('1', '[ ]', '空批', 'None', 1, '[10]'), fn: ['_copy_result_to_cpu(A·P)', '轮 1 · 排上 copy 流'] },
      notes: [
        { at: blk('k:0'), title: '拷回 A·P', text: '画在下一栏：copy 流要等 A·P 算完才开始。中间 side_stream_done 那两行本演示不走。' },
        { at: [tlOf('k:0').x1 + 0.95, LT + 0.12, ZCP], title: 'copy_done', text: '一个 CUDA 事件：copy 流执行到这里就"亮"【外部：CUDA event】。记事件在 managers/utils.py:318。CPU 处理 A·P 前在它上面等。' },
      ] },
    { title: 'push A·P；没有上一步',
      text: '以上都只是"排上了"：run_batch 返回时，GPU 多半还在算 A·P（也可能还没开始）。CPU 马上往下走：先 _apply_war_barrier（见标注），再把 A·P 的快照和结果句柄 push 进在途队列——队里只有它一个，既是队首也是队尾。接着看 last_batch：还是 None，没有上一步可处理。轮末记下 last_batch = A·P。',
      code: ['python/sglang/srt/managers/scheduler.py', 2537, 2548],
      view: V(-13.2, ZTOP, -0.8, 3.6),
      state: { tl: 'c:1:none', hot: [], r: '1', man: ['c:1:launch'], fm: 12095, g: 1, q: ['A·P'], qHot: [0], vars: VAR('1', '[ ]', '空批', 'A·P', 1, '[10]', [3]), fn: ['event_loop_overlap', '轮 1 · 收尾'] },
      notes: [
        { at: qAt(0), title: '在途：A·P', text: 'InflightStep(batch.copy(), batch_result)：结果此刻只是一堆还在 GPU 上的张量的句柄。' },
        { at: blk('c:1:none'), title: '没有上一步', text: 'if self.last_batch 不成立；本轮有批，所以也不进 on_idle。' },
        { at: blk('f:0'), title: '_apply_war_barrier', text: '让 schedule 流上之后的写（比如下一轮排批要改的显存）排在这次前向读完共享数据之后，免得前向还没读完就被改。也是 GPU 上两条流之间的先后，CPU 不停【外部】；CUDA 上默认开（managers/utils.py:81-88）。画面上不画。' },
      ] },
    { title: '轮 2：A·P 并入运行批',
      text: '轮 2。没收到新请求（收请求那一下画面上省略）。get_next_batch_to_run 先看 last_batch：A·P 是 prefill，它的请求 A 记进 running_reqs；运行批是空的，于是运行批直接换成 A·P 这个批对象——里面只有 A，下面一直写 [A]。注意：A·P 的结果 CPU 还一眼没看过，A 就已经进了运行批。',
      code: ['python/sglang/srt/managers/scheduler.py', 5079, 5087],
      view: V(-13.2, ZTOP, -2.0, 3.0),
      state: { tl: 'c:2:plan', hot: ['c:2:plan'], r: '2', rHot: 1, man: ['c:2:plan'], fm: 12095, g: 1, q: ['A·P'], vars: VAR('2', '[ ]', '[A]', 'A·P', 1, '[10]', [0, 2]), fn: ['get_next_batch_to_run()', '轮 2 · 排'] },
      notes: [
        { at: varAt(2), title: 'running_batch = [A]', text: 'running_batch = last_batch（第 5087 行）：就是 A·P 那个批对象，从此当 decode 批用。' },
        { at: qAt(0), title: 'A·P 还在途', text: '它的结果下面才处理。' },
      ] },
    { title: '轮 2：A 不剔',
      text: '等待队列空，不排 prefill，走 decode（每条请求只算 1 个新 token）。decode 之前先查：有没有请求在途那一步一提交就凑满 max_new_tokens（本演示 8）？凑满的就剔——从运行批里拿掉。A 有 1 步在途，output_ids 还是空的，0 + 1 = 1 < 8，不剔。',
      code: ['python/sglang/srt/managers/scheduler.py', 5982, 5992],
      view: V(-13.2, ZTOP, 0.5, 3.0),
      state: { tl: 'c:2:plan', hot: ['c:2:plan'], r: '2', man: ['c:2:plan'], fm: 12095, g: 1, q: ['A·P'], vars: VAR('2', '[ ]', '[A]', 'A·P', 1, '[10]'), fn: ['_reqs_finishing_inflight', '轮 2 · 排'],
        vd: { t: ['A 在途 1 步：', '0 + 1 < 8 → 不剔'], x: -1.3, z: ZCPU, w: 3.2 } },
      notes: [
        { at: [-1.3, LT + 0.14, ZCPU], title: '判断', text: 'next_output_finishes_by_length：len(output_ids) + 1 ≥ max_new_tokens（managers/req.py:1117-1119）。只查 inflight_steps > 0 的请求。' },
        { at: varAt(4), title: 'A.inflight_steps = 1', text: '发射时每条 +1、处理完 −1（schedule_batch.py:801-808）。' },
      ] },
    { title: '轮 2：排 A·D1',
      text: 'prepare_for_decode：给 A 拿一个新槽 11，写进 req_to_token 行 4 的位置 10（位置从 0 数，槽从 1 数；见"组批"零件）；seq_lens 加 1 → [11]。用 seq_lens + 1 换一个新张量而不是原地改，因为在途的 A·P 还借用着旧张量 [10]。这样排出 A 的第 1 次 decode：A·D1。',
      code: ['python/sglang/srt/managers/scheduler.py', 6087, 6092],
      view: V(-13.2, ZTOP, -2.0, 5.0),
      state: { tl: 'c:2:plan', hot: ['c:2:plan'], r: '2', man: ['c:2:plan'], fm: 12095, g: 1, q: ['A·P'], vars: VAR('2', '[ ]', '[A]', 'A·P', 1, '[11]', [5]), fn: ['update_running_batch → prepare_for_decode', '轮 2 · 排'] },
      notes: [
        { at: varAt(5), title: 'seq_lens = [11]', text: 'schedule_batch.py:1771-1773 的注释：新张量，免得和排队中的前向抢同一块。' },
        { at: blk('c:2:plan'), title: 'decode', text: '每条请求只算 1 个新 token。' },
      ] },
    { title: '发射 A·D1：读格 4',
      text: 'run_batch(A·D1)，A.inflight_steps 1 → 2（A·P 还没处理，A·D1 又发射了）。decode 批的 input_ids 是空的（上一次 run_batch 末尾清成 None，scheduler.py:6326），于是在 forward 流上按行号从 output_tokens_buf 取：buf[[4]] → [12095]。GPU 到 GPU，不经过 CPU；这时 CPU 手里仍没有 12095。A·D1 排在 A·P 后面，同一条流按顺序执行，所以读到的是 A·P 写过的值【外部：CUDA 同一条流按序执行】。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 176, 177],
      view: V(-7.5, ZTOP, 5.0, 2.8),
      state: { tl: 'f:1', hot: ['c:2:launch', 'f:1'], r: '2', man: ['c:2:launch'], fm: 12095, fmHot: 1, g: 1, q: ['A·P'], src: [1, 'input_ids ← buf[4]'], vars: VAR('2', '[ ]', '[A]', 'A·P', 2, '[11]', [4]), fn: fnLaunch(1, '2'),
        vd: { t: ['A.inflight_steps', '1 + 1 = 2'], x: 2.6, z: ZCPU, w: 3.2 } },
      notes: [
        { at: fmAt(4), title: '读格 4', text: '按 req_pool_indices = [4] 取，得 12095。' },
        { at: [blk('f:1')[0] + 0.12, LT + 0.2, ZF + 0.27], title: 'input_ids ← buf[4]', text: 'decode 的输入不回 CPU：GPU 上 A·P 写、A·D1 读。' },
      ] },
    { title: 'A·D1 写格 4',
      text: 'A·D1 在 forward 流上照样前向、采样 → 25521，写回格 4，盖掉 12095（12095 已经被 A·D1 读走；CPU 要的那份走 copy 流拷回）。copy 流随后排上拷回 A·D1 的结果，同样记一个 copy_done。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 874, 876],
      view: V(-7.5, -3.3, 5.0, 4.1),
      state: { tl: 'k:1', hot: ['f:1'], r: '2', man: ['c:2:launch'], fm: 25521, fmHot: 1, g: 2, gHot: 1, q: ['A·P'], vars: VAR('2', '[ ]', '[A]', 'A·P', 2, '[11]'), fn: ['FutureMap.stash：写格 4', '轮 2 · 排上 forward 流'] },
      notes: [
        { at: fmAt(4), title: 'buf[4] = 25521', text: 'A 的第 2 个输出：一个空格加 ✨ 的前两个字节（✨ 共 3 个字节），单独解出来是 " �"【假设】。' },
        { at: gAt(0), title: '12095 被覆盖', text: '格 4 只存最新一个；历史带上旧值画成虚线。' },
      ] },
    { title: '在途变成 2 个',
      text: 'run_batch 返回，CPU 把 A·D1 push 进在途队列队尾。这时队列里有 A·P、A·D1 两个：每一轮先 push 本轮的、后 pop 上一轮的，所以本演示里轮中最多挂 2 个、轮末剩 1 个。',
      code: ['python/sglang/srt/managers/scheduler.py', 2537, 2541],
      view: V(-7.5, ZTOP, 2.5, 1.5),
      state: { tl: 'k:1', hot: ['c:2:launch'], r: '2', man: ['c:2:launch'], fm: 25521, g: 2, q: ['A·P', 'A·D1'], qHot: [1], vars: VAR('2', '[ ]', '[A]', 'A·P', 2, '[11]'), fn: ['inflight_steps.push(A·D1)', '轮 2 · 发射之后'] },
      notes: [
        { at: qAt(1), title: '队尾：A·D1', text: '刚发射的。' },
        { at: qAt(0), title: '队首：A·P', text: '下一步就取它。' },
      ] },
    { title: '取出 A·P，等它的拷贝',
      text: 'last_batch 是 A·P，于是 pop_and_process：从队首取出 A·P，进 process_batch_result_prefill，一进去就是 copy_done.synchronize()——蓝色小人在这里停下等 GPU（躺下）。等的只是 A·P 那份拷贝（A·P 算完 + 拷回），不等刚发射的 A·D1。overlap 省下的就在这里：小人等的时候，A·D1 已经排在 GPU 上 A·P 的后面，GPU 算完 A·P 不用等 CPU 就能接着算它。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 444, 446],
      view: V(-7.5, ZTOP, 4.5, 1.7),
      state: { tl: 'c:2:wait', hot: ['c:2:wait', 'k:0'], r: '2', man: ['c:2:wait', 'lie'], fm: 25521, g: 2, q: ['A·D1'], pop: 'A·P', copyDone: ['k:0', 1], vars: VAR('2', '[ ]', '[A]', 'A·P', 2, '[11]'), fn: ['pop_and_process → copy_done.synchronize()', '轮 2 · 处理上一步'] },
      notes: [
        { at: blk('c:2:wait'), title: '躺下 = 在等', text: '等 copy_done(A·P)。我们读到的主路径上，小人只在这一处等 GPU。' },
        { at: blk('f:1'), title: '不开 overlap 呢', text: 'event_loop_normal 里 run_batch 之后紧接着处理同一个批的结果（scheduler.py:2481-2482）：下一步要等 CPU 处理完、排完才发射。最后一步对照着画。' },
        { at: [QX(1) + 2.45, LT + 0.12, ZQ], title: '本演示里先发射后处理', text: '三种情况会先处理再排：设了 SGLANG_DISABLE_OVERLAP_AFTER_PREFILL 且上一步是 prefill；语法约束 + 不支持采样栅栏的投机解码；某些自定义 logit processor（scheduler.py:2515-2519, 2558-2582）。本演示都不沾。' },
      ] },
    { title: 'CPU 才拿到 12095',
      text: '拷回的 next_token_ids 转成 Python 列表，追加进 A.output_ids → [12095]，没结束；A 的这一步不再算在途（A.inflight_steps 2 → 1）。对比两条带子：CPU 这边才 1 个，格 4 已经（或马上）是第 2 个——CPU 晚一步，可下一步要的正是格 4 那个数，所以发射下一步不用等 CPU 拿到它。（顺带：A 的 prompt 此时进前缀树；还不发给 Detokenizer，默认每 50 个 token 发一次、结束时再发。）',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 558, 564],
      view: V(-12.4, ZTOP, 1.0, 5.3),
      state: { tl: 'c:2:proc', hot: ['c:2:proc'], r: '2', man: ['c:2:proc'], fm: 25521, g: 2, o: 1, oHot: 1, q: ['A·D1'], vars: VAR('2', '[ ]', '[A]', 'A·D1', 1, '[11]', [3, 4]), fn: ['process_batch_result_prefill(A·P)', '轮 2 · 处理上一步'] },
      notes: [
        { at: oAt(0), title: 'A.output_ids = [12095]', text: 'next_token_ids.tolist()（第 474 行）后 append（第 560 行）。橙 = 这一步追加；之后变金 = 已提交、不再变。' },
        { at: gAt(1), title: '差一步', text: '格 4 = 25521 是第 2 个输出；CPU 还只记到第 1 个。GPU 那格可能还没算完（A·D1 只是排上了）。' },
        { at: varAt(4), title: 'A.inflight_steps 2 → 1', text: '处理完一步减 1（schedule_batch.py:806-808）。轮末 last_batch = A·D1，下一轮处理它。' },
      ] },
    { title: '轮 3：排并发射 A·D2',
      text: '轮 3，同一套，这次一步演完排和发射。A 已在运行批里，不再并入；在途 1 步（A·D1），1 + 1 < 8，不剔；prepare_for_decode：槽 12，seq_lens [12]，排出 A·D2。发射：forward 流从格 4 取 25521 当输入，前向、采样 → 101，写回格 4；copy 流排上拷回；CPU push A·D2，在途又是 2 个。',
      code: ['python/sglang/srt/managers/scheduler.py', 2528, 2541],
      view: V(-4.0, ZTOP, 5.0, 4.2),
      state: { tl: 'k:2', hot: ['c:3:plan', 'c:3:launch', 'f:2'], r: '3', rHot: 1, man: ['c:3:launch'], fm: 101, fmHot: 1, g: 3, gHot: 1, o: 1, q: ['A·D1', 'A·D2'], qHot: [1], src: [2, 'input_ids ← buf[4]'], vars: VAR('3', '[ ]', '[A]', 'A·D1', 2, '[12]', [0, 4, 5]), fn: ['排 → run_batch(A·D2)', '轮 3 · 排、发射'],
        vd: { t: ['1 + 1 < 8 → 不剔', '槽 12，seq_lens [12]'], x: 2.9, z: ZCPU, w: 3.6 } },
      notes: [
        { at: blk('c:3:plan'), title: '不剔', text: '1 + 1 < 8：output_ids 只有 1 个（A·D1 的结果 CPU 还没拿到）。' },
        { at: fmAt(4), title: 'buf[4]：25521 → 101', text: '先读后写，都在 forward 流上按序发生。101 是 ✨ 的第三个字节，和 25521 拼起来才是 " ✨"【假设】。' },
        { at: qAt(1), title: '在途 2 个', text: 'A·D1 还没处理，A·D2 又排上了。' },
      ] },
    { title: '等 A·D1，处理：2 个',
      text: 'pop A·D1，先在 copy_done(A·D1) 上等（和上一轮同一处，在 process_batch_result_decode 开头），然后把 decode 的结果追加进 output_ids → [12095, 25521]。还没结束，也还不发给 Detokenizer。CPU 依旧比格 4 晚一个。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1444, 1448],
      view: V(-4.0, ZTOP, 3.0, 5.3),
      state: { tl: 'c:3:proc', hot: ['c:3:proc'], r: '3', man: ['c:3:proc'], fm: 101, g: 3, o: 2, oHot: 1, q: ['A·D2'], vars: VAR('3', '[ ]', '[A]', 'A·D2', 1, '[12]', [3, 4]), fn: ['process_batch_result_decode(A·D1)', '轮 3 · 处理上一步'] },
      notes: [
        { at: blk('c:3:wait'), title: '等', text: 'copy_done.synchronize()（batch_result_processor.py:1341-1342）。' },
        { at: oAt(1), title: '第 2 个：25521', text: 'req.output_ids.extend(row_output_ids)。' },
        { at: gAt(2), title: 'GPU 已到第 3 个', text: '格 4 = 101。' },
      ] },
    { title: '轮 4–7：照此类推',
      text: '轮 4–7 每轮同一套：排并发射 A·D(k−1)（槽 13、14、15、16，seq_lens 13…16），再等、处理 A·D(k−2)，k 是轮号。从轮 4 起，CPU 那条每轮只画一块"发射 / 处理"。格 4 依次被写成 374、279、1290、4226；output_ids 每轮多一个，到轮 7 末尾 6 个。',
      code: ['python/sglang/srt/managers/scheduler.py', 2536, 2548],
      view: V(-1.0, ZTOP, 8.5, 5.3),
      state: { tl: 'k:6', hot: [], r: '7', rHot: 1, man: ['c:7:launch'], fm: 4226, g: 7, o: 6, q: ['A·D6'], vars: VAR('7', '[ ]', '[A]', 'A·D6', 1, '[16]', [0, 5]), fn: ['event_loop_overlap', '轮 4–7 · 每轮一样'] },
      notes: [
        { at: blk('f:4'), title: '每轮先发射、后处理', text: '每个前向都在上一个的结果被处理之前就排上了；只要 CPU 这一轮比一次前向快，GPU 就不用等 CPU【推断，未测】。' },
        { at: oAt(5), title: '6 个', text: '12095 25521 101 374 279 1290。' },
        { at: gAt(6), title: '格 4 = 4226', text: '第 7 个输出（" answer"）。' },
      ] },
    { title: '轮 8：最后一次前向',
      text: '轮 8：A 在途 1 步，6 + 1 < 8，不剔；槽 17，seq_lens [17]；发射 A·D7：输入格 4 = 4226（位置 16），采出 13（"."），写进格 4。这是 A 的最后一次前向。然后处理 A·D6：output_ids 7 个。',
      code: ['python/sglang/srt/managers/scheduler.py', 5986, 5992],
      view: V(2.0, ZTOP, 9.5, 5.3),
      state: { tl: 'k:7', hot: ['c:8:launch', 'f:7'], r: '8', rHot: 1, man: ['c:8:launch'], fm: 13, fmHot: 1, g: 8, gHot: 1, o: 7, oHot: 1, q: ['A·D7'], vars: VAR('8', '[ ]', '[A]', 'A·D7', 1, '[17]', [0, 3, 5]), fn: ['event_loop_overlap', '轮 8'] },
      notes: [
        { at: blk('f:7'), title: 'A·D7：4226 → 13', text: '第 8 个 token 13 被采出来，但不会再有前向读它，它也就不会有 K/V。' },
        { at: oAt(6), title: '7 个', text: '到 4226 为止。' },
      ] },
    { title: '轮 9：排批前剔除 A',
      text: '轮 9：A 在途 1 步（A·D7），output_ids 已确认 7 个，7 + 1 ≥ 8——在途这一步一提交就凑满 8 个。于是排批之前就把 A 从运行批剔掉（A 还在 running_reqs 名单上），运行批空 → 这一轮没有 decode 批。按长度结束因此不多发射一步（本演示不跑 PD 分离）。',
      code: ['python/sglang/srt/managers/scheduler.py', 5994, 6002],
      view: V(5.0, ZTOP, 13.1, 3.2),
      state: { tl: 'c:9:plan', hot: ['c:9:plan'], r: '9', rHot: 1, man: ['c:9:plan'], fm: 13, g: 8, o: 7, q: ['A·D7'], vars: VAR('9', '[ ]', '空', 'A·D7', 1, '[17]', [0, 2]), fn: ['update_running_batch → filter_batch', '轮 9 · 排'],
        vd: { t: ['A 在途 1 步：', '7 + 1 ≥ 8 → 剔除'], x: 11.0, z: 2.6, w: 3.4 } },
      notes: [
        { at: [11.0, LT + 0.14, 2.6], title: '事先就知道', text: '按长度结束的那一步在排批时就算得出来：enable_skip_finishing_decode 在 overlap 循环开头设为 True（scheduler.py:2495）。' },
        { at: blk('c:9:plan'), title: '遇到 EOS 就不同', text: 'EOS / 停止串事先不知道，会多发射一次 decode：它的 K/V 在释放时丢掉、不进树（mem_cache/common.py:514-529），它的结果因请求已不在名单上被跳过（batch_result_processor.py:1402-1405）。' },
      ] },
    { title: '轮 9：不发射',
      text: 'batch 是 None：不 run_batch、不 push，只记一个 _sched_idled。自 A·P 发射以来，这是第一轮没有新的前向排上 forward 流。',
      code: ['python/sglang/srt/managers/scheduler.py', 2537, 2543],
      view: V(5.0, ZTOP, 13.1, 0.2),
      state: { tl: 'f:gap', hot: [], r: '9', man: ['c:9:plan'], fm: 13, g: 8, o: 7, q: ['A·D7'], vars: VAR('9', '[ ]', '空', 'A·D7', 1, '[17]'), fn: ['event_loop_overlap', '轮 9 · 不发射'] },
      notes: [
        { at: blk('c:9:launch'), title: '不发射', text: 'self._sched_idled = True（第 2543 行），只是一个记号。' },
        { at: blk('f:gap'), title: '格 4 留着 13', text: 'FutureMap 的格子从不清空，也没人再读它。后面 B、C 同批跑时请求 C 会拿到行 4，它的 prefill 先写这一格，之后才有人读（同一条流按序执行【外部】）。' },
      ] },
    { title: '处理 A·D7：凑满 8 个',
      text: 'last_batch 是 A·D7：pop、等它的拷贝、追加 13 → output_ids 8 个，长度到 8 → FINISH_LENGTH(8)。A 虽已被剔出运行批，但还在 running_reqs 名单上（scheduler.py:5909-5918），这一条照常提交。随后先把 8 个 id 发给 Detokenizer、再释放 A（插树、还行），见"结果处理"零件。',
      code: ['python/sglang/srt/managers/req.py', 1529, 1535],
      view: V(3.5, ZTOP, 13.1, 5.3),
      state: { tl: 'c:9:proc', hot: ['c:9:proc'], r: '9', man: ['c:9:proc'], fm: 13, g: 8, o: 8, oHot: 1, q: [], vars: VAR('9', '[ ]', '空', 'None', 0, '[17]', [3, 4]), fn: ['process_batch_result_decode(A·D7)', '轮 9 · 处理上一步'],
        vd: { t: ['len(output_ids) 8 ≥ 8', '→ FINISH_LENGTH(8)'], x: 10.9, z: 3.0, w: 3.6 } },
      notes: [
        { at: oAt(7), title: '第 8 个：13', text: '两条带子这时一样长：GPU 那边没有新的前向了。' },
        { at: [10.9, LT + 0.14, 3.0], title: '结束', text: '先发、后放：stream_then_release（scheduler_components/request_retirer.py:212-225）。' },
        { at: qAt(0), title: '在途空了', text: '本轮没发射，轮末 last_batch 记成 None。' },
      ] },
    { title: '轮 10：空转',
      text: '轮 10：没有批、也没有上一步，于是 on_idle：做空闲时的杂事，其中把 new_token_ratio（准入时估算在跑请求还要多少槽的系数）重置回 0.7——轮 2–8 每排一次 decode 它衰减一小步（0.7 → 0.698997 …），本演示里它不影响任何数。默认 sleep_on_idle = False，小人不睡，下一轮接着去收请求。',
      code: ['python/sglang/srt/managers/scheduler.py', 2546, 2551],
      view: V(5.0, ZTOP, 13.1, 0.6),
      state: { tl: 'c:10:idle', hot: ['c:10:idle'], r: '10', rHot: 1, man: ['c:10:idle'], fm: 13, g: 8, o: 8, q: [], vars: VAR('10', '[ ]', '空', 'None', 0, '[17]', [0]), fn: ['on_idle()', '轮 10 · 空转'] },
      notes: [
        { at: blk('c:10:idle'), title: 'on_idle', text: 'ratio 重置在 scheduler.py:6967；衰减在 :6082。之后的空转轮不再编号。' },
        { at: blk('f:gap'), title: '没有新活', text: 'forward 流上没有新的前向排上，直到 B、C 到来、排出下一个 prefill。' },
      ] },
    { title: '对照：不开 overlap',
      text: '回答"overlap 到底省了什么"。不开 overlap 时（event_loop_normal），一轮是 run_batch 之后紧接着处理同一个批的结果：CPU 等这一步算完、拷回，处理完、排出下一步，才发射下一步——这段时间 GPU 上没有排着的前向。开了 overlap，下一步在等之前就已发射，CPU 的处理和排批藏在 GPU 算下一步的时候做。两种都要等拷贝；省下的是 GPU 空着的那一段。',
      code: ['python/sglang/srt/managers/scheduler.py', 2479, 2482],
      view: V(-3.8, 0.1, 13.0, 5.4),
      state: { cmp: 1, tl: 'c:10:idle', r: '10', man: ['c:10:idle'] },
      notes: [
        { at: CMP(4.2, 'ng'), title: 'GPU 空着', text: '不开 overlap：CPU 处理 A·P、排出并发射 A·D1 的这一段，GPU 上没有排着的前向【推断】。' },
        { at: CMP(4.8, 'og'), title: 'A·D1 早已排着', text: '开了 overlap：CPU 还在等 A·P 的拷贝时，A·D1 已经发射，接在 A·P 后面。' },
        { at: CMP(1.6, 'nc'), title: 'CPU 都要等', text: '两种循环都在 copy_done 上等；区别是等的时候 GPU 有没有下一步可算。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: 'overlap：先发射，后处理',
    intro: 'Scheduler 进程的主循环每转一轮，先排好并发射下一步，再回头处理上一步的结果；下一步要的输入 token 不回 CPU，在 GPU 上经 FutureMap 中转。用全局示例的请求 A（10 个 prompt token，最多输出 8 个）：轮 1–3 每个动作都演，轮 4–8 照此类推，轮 9 剔除、轮 10 空转，最后对照不开 overlap 的样子。本场景另有约定：forward 流方块左端的玫红条 = 请求 A；蓝色小人躺下 = 在等 GPU。',
    steps, set,
  };
}
