// models/rails.js —— 三条 CUDA 流（板外 GPU 上，GPU 底座靠近相机的一边）
//
// 比喻：三条并排的轨道（从后往前 schedule / forward / copy），活是轨道上的方块，从 −x 端进、向 +x 端走；
// +x 端是"正在跑"的位置。它们是 GPU 上的指令队列，不是 CPU 线程，所以不画小人。
//
// 部件 → 源码（python/sglang/srt/…）
//   forward 轨道   ModelRunner 建的 forward_stream：model_executor/model_runner.py:565-567；前向 + 采样都排在这里
//   schedule 轨道  init_streams 单开的 schedule_stream：managers/scheduler.py:1986-1995；整个调度循环跑在它的上下文里 :2428-2430
//   copy 轨道      init_overlap 建的 copy_stream：managers/scheduler.py:2062-2068；采样结果拷回 CPU :6664-6676
//   轨道上的方块   一次前向（A·P = A 的 prefill，A·D1 = A 的第 1 次 decode）；左端色条 = 哪条请求（A 橙红 / B 蓝 / C 绿）
//   forward 上两格 run_batch 交上去就返回（:2538），这一轮先 push、再处理上一轮（:2541, :2546-2548），所以最多同时排两个
//   两个闸        forward 开工前先等 schedule（:6261）；copy 等 forward（:6664）——都是 GPU 侧的等，CPU 不等
//
// 状态 { built: ['forward'|'schedule'|'copy' 的子集], fwd: [≤2 个前向名], copy: [≤1 个] }（缺省：三条都建好、道上空）
//   built  没建的轨道只剩虚线框 + 半透明的名牌；两条都建了，它们之间的闸才出现
//   fwd    第 1 个在 +x 端"正在跑"（涂 Scheduler 线程的蓝），第 2 个排在它后面（纸白）；新来的从 −x 端滑进来，走掉的从 +x 端缩没
//   copy   copy 轨道 +x 端的一块（浅蓝），和 forward 上那块对齐
export const demo = [
  { built: [], fwd: [], copy: [] },
  { built: ['forward'] },
  { built: ['forward', 'schedule'] },
  { built: ['forward', 'schedule', 'copy'] },
  { fwd: ['A·P'], copy: [] },
  { fwd: ['A·P', 'A·D1'], copy: ['A·P'] },
  { fwd: ['BC·D5', 'BC·D6'], copy: [] },
];

const PAPER = '#fffaf0', STEEL = '#868e96';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const NAMES = ['schedule', 'forward', 'copy'];

export default function rails(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;
  const BLUE = threads.sched, PALE = K.shade(BLUE, 1.6);

  // ── 版面 ──
  const baseH = 0.08;
  add(K.box(w, baseH, d, color, 0.12), 0, 0, 0);
  // −x 端：名字 + 小人站的地方
  const nameX0 = -hw + 0.1, nameX1 = -10.9, nameCX = (nameX0 + nameX1) / 2;
  if (label) add(K.silk(label, nameX1 - nameX0, 1.5, { sub, ink: K.inkOn(color) }), nameCX, baseH + 0.012, -0.55);
  // 名牌（每条轨道的头）和轨道本身
  const headX0 = -10.75, headW = 2.4, headCX = headX0 + headW / 2;
  const tx0 = headX0 + headW + 0.2, tx1 = hw - 0.12, L = tx1 - tx0;
  // 三条道：从后往前 schedule（窄：本演示不在上面画活）、forward（宽：最多两块）、copy
  const lane = { schedule: [-1.42, 0.5], forward: [-0.86, 1.3], copy: [0.5, 0.95] }; // [z 起, 深]
  const zc = (n) => lane[n][0] + lane[n][1] / 2;
  const floorH = 0.04, railH = 0.12, railT = 0.07, railTop = baseH + floorH + railH;
  const headH = 0.34;
  const floorC = K.shade(color, 0.5), headC = K.shade(color, 0.42), stopC = K.shade(color, 0.32), chevC = K.shade(color, 0.78);

  // 朝 +x 的小三角（平躺）
  const tri = (len, wid, c) => {
    const s = new T.Shape();
    s.moveTo(len / 2, 0); s.lineTo(-len / 2, -wid / 2); s.lineTo(-len / 2, wid / 2); s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return K.solid(g, c);
  };

  const tracks = {};
  for (const n of NAMES) {
    const [z0, ld] = lane[n], z = z0 + ld / 2;
    const t = { z, ld };
    // 建好的轨道：槽底 + 两根钢轨 + 尽头挡块 + 地上的方向箭头
    t.solid = add(new T.Group(), 0, 0, 0);
    add(K.box(L, floorH, ld, floorC, 0.03), tx0 + L / 2, baseH, z, t.solid);
    for (const s of [-1, 1]) add(K.box(L, railH, railT, STEEL, 0.02), tx0 + L / 2, baseH + floorH, z + s * (ld / 2 - railT / 2), t.solid);
    add(K.box(0.16, railH + 0.12, ld, stopC, 0.03), tx1 - 0.08, baseH, z, t.solid);
    for (const x of [-5.2, -1.4, 2.4]) add(tri(0.5, Math.min(0.42, ld * 0.5), chevC), x, baseH + floorH + 0.002, z, t.solid);
    // 还没建：一圈虚线
    const pts = [[tx0, z0], [tx1, z0], [tx1, z0 + ld], [tx0, z0 + ld], [tx0, z0]].map(([x, zz]) => new T.Vector3(x, baseH + 0.02, zz));
    t.ghost = new T.Line(new T.BufferGeometry().setFromPoints(pts), new T.LineDashedMaterial({ color: K.shade(color, 0.3), dashSize: 0.4, gapSize: 0.25 }));
    t.ghost.computeLineDistances();
    group.add(t.ghost);
    t.ghostFloor = add(K.box(L, floorH, ld, floorC, 0.03, { opacity: 0.35, edges: false }), tx0 + L / 2, baseH, z);
    // 名牌：一直在，没建时半透明
    t.head = add(K.box(headW, headH, ld - 0.04, headC, 0.06, { opacity: 0.999 }), headCX, baseH, z);
    add(K.silk(n, headW - 0.1, Math.min(ld - 0.08, 0.7), { ink: '#ffffff' }), headCX, baseH + headH + 0.012, z);
    tracks[n] = t;
  }

  // 两个闸：在轨道入口处，跨在两条道之间；箭头从"被等的"指向"在等的"
  const gateX = tx0 + 0.75;
  const gate = (upper, lower) => {
    const g = add(new T.Group(), gateX, 0, 0);
    const za = zc(upper) + lane[upper][1] / 2 - 0.12, zb = zc(lower) - lane[lower][1] / 2 + 0.12;
    add(K.box(0.34, railTop + 0.08 - baseH, zb - za, STEEL, 0.04), 0, baseH, (za + zb) / 2, g);
    add(tri(0.34, 0.36, PAPER), 0, railTop + 0.08 + 0.004, (za + zb) / 2, g).rotation.y = -Math.PI / 2; // 尖朝 +z
    return g;
  };
  const gates = { fwdWaitsSched: gate('schedule', 'forward'), copyWaitsFwd: gate('forward', 'copy') };

  // ── 方块（按需造，按 "道:名字" 缓存）──
  const BL = 4.2, BH = 0.3;
  const headX = tx1 - 0.25 - BL / 2, secondX = headX - BL - 0.35;
  const entryX = tx0 + BL / 2, exitX = tx1 - BL / 2;
  const blocks = {};
  function block(key, n, name) {
    if (blocks[key]) return blocks[key];
    const bd = lane[n][1] - 0.2;
    const g = add(new T.Group(), entryX, railTop, zc(n));
    const body = add(K.box(BL, BH, bd, PAPER, 0.06), 0, 0, 0, g);
    // 左端色条：哪条请求的前向（BC = 一个批里两条，条子分两半）
    const who = name.split('·')[0].split('').filter((c) => RID[c]);
    const bw = 0.42;
    who.forEach((c, i) => add(K.box(bw, BH + 0.02, bd / who.length, RID[c], 0.02), -BL / 2 + bw / 2 + 0.04, 0, -bd / 2 + (bd / who.length) * (i + 0.5), g));
    const tw = BL - bw - 0.3, tx = bw / 2 + 0.05;
    const inkS = add(K.silk(name, tw, bd - 0.02, { ink: K.INK }), tx, BH + 0.012, 0, g);
    const whiteS = add(K.silk(name, tw, bd - 0.02, { ink: '#ffffff' }), tx, BH + 0.012, 0, g);
    g.visible = false;
    return (blocks[key] = { g, body, inkS, whiteS, x: entryX, s: 0 });
  }

  // ── 状态 ──
  let gen = 0;
  function set(state, animate) {
    state = state || {};
    // 缺的字段用默认值（引擎已经把上一次的值合并进来了）：三条都建好、两条道都空
    const S = { built: state.built || NAMES, fwd: state.fwd || [], copy: state.copy || [] };
    const built = state.on === false ? [] : S.built;
    for (const n of NAMES) {
      const t = tracks[n], on = built.includes(n), op = on ? 1 : 0.4;
      t.solid.visible = on; t.ghost.visible = t.ghostFloor.visible = !on;
      t.head.material.opacity = op;
      for (const ch of t.head.children) { ch.material.transparent = true; ch.material.opacity = op; }
    }
    gates.fwdWaitsSched.visible = built.includes('forward') && built.includes('schedule');
    gates.copyWaitsFwd.visible = built.includes('forward') && built.includes('copy');

    // 目标：key → { x, look }；look: 'run' 蓝底白字 / 'queue' 纸白 / 'copy' 浅蓝
    const want = {};
    if (built.includes('forward')) S.fwd.slice(0, 2).forEach((nm, i) => { want['forward:' + nm] = { n: 'forward', nm, x: i ? secondX : headX, look: i ? 'queue' : 'run' }; });
    if (built.includes('copy')) S.copy.slice(0, 1).forEach((nm) => { want['copy:' + nm] = { n: 'copy', nm, x: headX, look: 'copy' }; });
    for (const [key, v] of Object.entries(want)) {
      const b = block(key, v.n, v.nm);
      K.paint(b.body, v.look === 'run' ? BLUE : v.look === 'copy' ? PALE : PAPER);
      b.inkS.visible = v.look !== 'run'; b.whiteS.visible = v.look === 'run';
    }
    const plan = Object.entries(blocks).map(([key, b]) => {
      const v = want[key];
      if (v) return { b, x0: b.s > 0 ? b.x : entryX, s0: b.s, x1: v.x, s1: 1 };
      return { b, x0: b.x, s0: b.s, x1: b.s > 0 ? Math.min(b.x + 0.4, exitX) : b.x, s1: 0 };
    });
    const g = ++gen;
    const step = (k) => {
      if (g !== gen) return;
      for (const p of plan) {
        p.b.x = p.x0 + (p.x1 - p.x0) * k;
        p.b.s = p.s0 + (p.s1 - p.s0) * k;
        p.b.g.visible = p.b.s > 0.001;
        p.b.g.position.x = p.b.x;
        p.b.g.scale.setScalar(Math.max(0.001, p.b.s));
      }
    };
    if (animate) K.tween(500, step); else step(1);
  }
  set({}, false);

  const legend = [
    { at: [headCX, baseH + headH, zc('schedule')],
      title: 'schedule 流',
      text: '调度器自己的 GPU 小活排在这条流上：整个调度循环跑在它的上下文里。',
      ref: ['python/sglang/srt/managers/scheduler.py', 2428, 2430] },
    { at: [gateX, railTop + 0.08, (zc('schedule') + zc('forward')) / 2],
      title: '先等再开工',
      text: '前向交上 forward 流前先让它等 schedule 流；这是 GPU 侧的等，CPU 不等。',
      ref: ['python/sglang/srt/managers/scheduler.py', 6260, 6261] },
    { at: [secondX, railTop + BH, zc('forward')],
      title: '最多排两个',
      text: '这一轮的前向交上去就返回，再处理上一轮的结果，所以流上最多同时排两个前向。',
      ref: ['python/sglang/srt/managers/scheduler.py', 2536, 2548] },
    { at: [headX + BL / 2 - 0.6, railTop, zc('copy')],
      title: 'copy 流',
      text: 'copy 流先等 forward 流算完，再把采样出的 token 拷回 CPU。',
      ref: ['python/sglang/srt/managers/scheduler.py', 6664, 6676] },
  ];

  return { group, top: baseH, stand: [nameX0 + 0.55, 0.95], set, legend };
}
