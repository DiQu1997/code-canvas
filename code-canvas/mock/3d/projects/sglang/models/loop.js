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
