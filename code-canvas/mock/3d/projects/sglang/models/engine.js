// models/engine.js —— Engine 外壳（板 M，库区域）。它只做两件事：开机时起两个子进程并等 Scheduler 就绪；
// 之后把同步的 generate() 变成"在自己的 asyncio 循环上跑一次 run_until_complete"。
//
// 比喻：一块深灰底座。左边一圈环形轨道 = self.loop（asyncio 事件循环），前面伸出一根"generate()"摇柄接到轨道上：
//       平时轨道是灰的、停着；只有 generate 在调用时，摇柄和轨道一起变橙、箭头亮起 = 循环只在调用期间转。
//       右边两个插座 = 两个子进程（Scheduler、Detokenizer）：起了一个就插上一个插头，插头连着线出到板外（+x，子进程那一侧）。
//       Scheduler 插座旁边一个小圆口 = 启动用的 mp.Pipe：发参数、等"就绪"回信；等的时候上面立一个沙漏。
//
// 部件 → 源码（python/sglang/srt/entrypoints/engine.py）
//   环形轨道 + 箭头 + 中间圆台   self.loop = self._ensure_event_loop()                              :418, 1551-1561
//   generate() 摇柄 + 连杆       generate 里 self.loop.run_until_complete(generator.__anext__())        :550-552
//   插座「Scheduler」+ 插头       mp.Process(target=run_scheduler_process_with_init_pipe …).start()      :970-981
//   插座「Detokenizer」+ 插头     mp.Process(target=run_detokenizer_process_func …).start()              :1124-1129
//   Pipe 小圆口                   reader, writer = mp.Pipe(duplex=True)（:957）；发参数 _send_scheduler_args（:2159-2164）；
//                                 等就绪 _wait_for_scheduler_ready：每 5 s poll 一次（:2177-2204，调用处 :1482）
//
// 状态 { on, phase: 'idle'|'launch'|'waitready'|'run', kids: 0|1|2 }，默认 { on:true, phase:'idle', kids:0 }
//   on:false   整个零件半透明 + 虚线边（还没建），名字照样看得见
//   kids       已起的子进程数：插上了几个插头；没插的插头是虚的
//   launch     刚插上的那个插头（第 kids 个）变橙；kids=1 时 Pipe 口也变橙（参数正从 Pipe 发过去）
//   waitready  Pipe 口变橙，上面立沙漏（调用方线程阻塞等 Scheduler 回"就绪"）
//   run        摇柄、连杆、轨道变橙，箭头亮白；圆台印"在转"
//   idle       全部中性；圆台印"停着"
export const demo = [
  { phase: 'idle', kids: 0 },
  { phase: 'launch', kids: 1 },
  { phase: 'waitready', kids: 2 },
  { phase: 'run', kids: 2 },
  { phase: 'idle', kids: 2 },
  { on: false },
];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96';

export default function engine(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, CALL = threads.caller;
  const group = new T.Group();
  const put = (obj, x, y, z, parent = group) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
  const H = 0.16;

  // 每个实体都能变虚：挂一份虚线描边，变虚时换上
  const solids = [];
  const reg = (m) => {
    const line = m.children.find((c) => c.isLineSegments);
    if (line) {
      const dash = new T.LineSegments(line.geometry, new T.LineDashedMaterial({
        color: line.material.color.clone(), dashSize: 0.07, gapSize: 0.05, transparent: true, opacity: 0.9 }));
      dash.computeLineDistances();
      dash.visible = false;
      m.userData.line = line; m.userData.dash = dash;
      m.add(dash);
    }
    solids.push(m);
    return m;
  };
  const fade = (m, a) => {
    const ghost = a < 0.999;
    const mats = [m.material];
    if (m.userData.line) mats.push(m.userData.line.material);
    for (const mat of mats) {
      if (mat.transparent !== ghost) { mat.transparent = ghost; mat.needsUpdate = true; }
      mat.opacity = a;
      mat.depthWrite = !ghost;
    }
    if (m.userData.dash) { m.userData.dash.visible = ghost; m.userData.line.visible = !ghost; }
    m.castShadow = !ghost;
  };
  const R = (m) => reg(m);

  const base = put(R(K.box(w, H, d, color, 0.16)), 0, 0, 0);

  // ── 左：asyncio 循环 self.loop ──
  const CX = x0 + 1.62, CZ = -0.3, PR = 1.42, PH = 0.06;
  const RR = 1.04, BW = 0.3, TH = 0.06;
  const yP = H + PH, yT = yP + TH;
  put(R(K.cyl(PR, PH, K.shade(color, 0.75), { seg: 48 })), CX, H, CZ);
  const ring = new T.Shape();
  ring.absarc(0, 0, RR + BW / 2, 0, Math.PI * 2, false);
  const hole = new T.Path();
  hole.absarc(0, 0, RR - BW / 2, 0, Math.PI * 2, true);
  ring.holes.push(hole);
  const rg = new T.ExtrudeGeometry(ring, { depth: TH, bevelEnabled: false, curveSegments: 40 });
  rg.rotateX(-Math.PI / 2);
  const track = put(R(K.solid(rg, METAL)), CX, yP, CZ);
  const chev = new T.Shape();
  chev.moveTo(-0.09, -0.11); chev.lineTo(0.1, 0); chev.lineTo(-0.09, 0.11); chev.lineTo(-0.03, 0); chev.closePath();
  const cgeo = new T.ExtrudeGeometry(chev, { depth: 0.03, bevelEnabled: false });
  cgeo.rotateX(-Math.PI / 2);
  const chevrons = [];
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * Math.PI * 2 + 0.3;
    const m = put(R(K.solid(cgeo, STEEL, { edges: false })), CX + RR * Math.cos(t), yT + 0.002, CZ + RR * Math.sin(t));
    m.rotation.y = Math.atan2(-Math.cos(t), -Math.sin(t));
    chevrons.push(m);
  }
  const HR = 0.7, HH = 0.2, yH = yP + HH;
  put(R(K.cyl(HR, HH, PAPER, { seg: 40 })), CX, yP, CZ);
  put(K.silk('self.loop', HR * 1.6, 0.42, { ink: K.INK }), CX, yH + 0.012, CZ - 0.2);
  const hubIdle = put(K.silk('停着', HR * 1.1, 0.36, { ink: K.shade(STEEL, 0.75) }), CX, yH + 0.012, CZ + 0.24);
  const hubRun = put(K.silk('在转', HR * 1.1, 0.36, { ink: CALL }), CX, yH + 0.012, CZ + 0.24);

  // generate() 摇柄：前沿一块手柄板 + 一根连杆接到轨道外沿
  const GZ = z1 - 0.42, GW = 1.7, GD = 0.6, GH = 0.12;
  const crank = put(R(K.box(GW, GH, GD, PAPER, 0.08)), CX, H, GZ);
  const crankDark = put(K.silk('generate()', GW - 0.14, GD - 0.12, { ink: K.INK }), CX, H + GH + 0.012, GZ);
  const crankLit = put(K.silk('generate()', GW - 0.14, GD - 0.12, { ink: '#ffffff' }), CX, H + GH + 0.012, GZ);
  const rodZ0 = CZ + RR + BW / 2 - 0.02, rodZ1 = GZ - GD / 2;
  const rod = put(R(K.box(0.18, 0.1, rodZ1 - rodZ0 + 0.04, STEEL, 0.03)), CX, H + 0.02, (rodZ0 + rodZ1) / 2);

  // ── 右：两个子进程插座（插头朝 +x，连线出到板外） ──
  const SX0 = 0.62, HX0 = 2.62, HX1 = 3.12, SD = 1.0, SH = 0.28;
  const sockets = [['Scheduler', -1.22], ['Detokenizer', 0.28]].map(([name, z]) => {
    put(R(K.box(HX0 - SX0, SH, SD, METAL, 0.08)), (SX0 + HX0) / 2, H, z);
    put(K.silk(name, HX0 - SX0 - 0.12, SD - 0.1, { ink: K.INK, sub: '子进程' }), (SX0 + HX0) / 2, H + SH + 0.012, z);
    put(R(K.box(HX1 - HX0, 0.6, SD, STEEL, 0.08)), (HX0 + HX1) / 2, H, z);           // 插座外壳
    put(R(K.box(0.04, 0.3, 0.5, K.INK, 0.01, { edges: false })), HX1 + 0.005, H + 0.15, z);  // 插孔
    const body = put(R(K.box(0.3, 0.3, 0.5, PAPER, 0.05)), HX1 + 0.12, H + 0.15, z);   // 插头
    const CLn = x1 - HX1 - 0.26;
    const cable = put(R(K.box(CLn, 0.12, 0.18, PAPER, 0.03)), HX1 + 0.27 + CLn / 2, H + 0.24, z);  // 连到板外的线
    return { body, cable };
  });

  // 启动用的 mp.Pipe：Scheduler 插座左边的小圆口，等就绪时上面立沙漏
  const PX = 0.06, PZ = -1.22, PRd = 0.28, PHt = 0.22;   // 底座 + 顶盖（顶盖换色）
  put(R(K.cyl(PRd, PHt, METAL, { seg: 28 })), PX, H, PZ);
  const pipeTop = put(R(K.cyl(PRd - 0.06, 0.06, PAPER, { seg: 28 })), PX, H + PHt, PZ);
  put(K.silk('Pipe', 0.9, 0.36, { ink: K.inkOn(color) }), PX, H + 0.012, PZ + 0.5);
  const glass = new T.Group();
  glass.add(K.cyl(0.18, 0.04, CALL, { seg: 16 }));
  glass.add(K.at(K.cyl(0.15, 0.22, CALL, { rTop: 0.03, seg: 16 }), 0, 0.04, 0));
  glass.add(K.at(K.cyl(0.03, 0.22, CALL, { rTop: 0.15, seg: 16 }), 0, 0.26, 0));
  glass.add(K.at(K.cyl(0.18, 0.04, CALL, { seg: 16 }), 0, 0.48, 0));
  put(glass, PX, H + PHt + 0.06, PZ);

  // ── 名字：前右一条，左边留给小人 ──
  const NX0 = 0.55, NX1 = x1 - 0.08, NZ0 = 1.1, NZ1 = z1 - 0.08;
  put(K.silk(label, NX1 - NX0, NZ1 - NZ0, { ink: K.inkOn(color), sub }), (NX0 + NX1) / 2, H + 0.012, (NZ0 + NZ1) / 2);

  // ── 状态 ──
  const cur = {
    on: 1, plugA: [0.38, 0.38],
    track: new T.Color(METAL), chev: new T.Color(STEEL), crank: new T.Color(PAPER), rod: new T.Color(STEEL),
    plug: [new T.Color(PAPER), new T.Color(PAPER)], pipe: new T.Color(PAPER), glass: 0,
  };
  const hex = (c) => '#' + c.getHexString();
  const apply = () => {
    K.paint(track, hex(cur.track));
    for (const c of chevrons) K.paint(c, hex(cur.chev));
    K.paint(crank, hex(cur.crank));
    K.paint(rod, hex(cur.rod));
    K.paint(pipeTop, hex(cur.pipe));
    sockets.forEach((s, i) => { K.paint(s.body, hex(cur.plug[i])); K.paint(s.cable, hex(cur.plug[i])); });
    const plugMeshes = new Set(sockets.flatMap((s) => [s.body, s.cable]));
    for (const m of solids) {
      if (m === base) { fade(m, cur.on < 0.999 ? Math.max(0.5, cur.on) : 1); continue; }
      const i = sockets.findIndex((s) => s.body === m || s.cable === m);
      fade(m, Math.min(cur.on, plugMeshes.has(m) ? cur.plugA[i] : 1));
    }
    glass.visible = cur.glass > 0.01;
    glass.scale.setScalar(Math.max(cur.glass, 0.001));
  };

  let gen = 0;
  function set(state, animate) {
    const st = { on: true, phase: 'idle', kids: 0, ...(state || {}) };
    const on = st.on !== false, ph = st.phase, kids = st.kids || 0;
    const run = on && ph === 'run', wait = on && ph === 'waitready';
    const to = {
      on: on ? 1 : 0.4,
      plugA: [0, 1].map((i) => (i < kids ? 1 : 0.38)),
      track: new T.Color(run ? CALL : METAL),
      chev: new T.Color(run ? PAPER : STEEL),
      crank: new T.Color(run ? CALL : PAPER),
      rod: new T.Color(run ? CALL : STEEL),
      plug: [0, 1].map((i) => new T.Color(on && ph === 'launch' && i === kids - 1 ? CALL : PAPER)),
      pipe: new T.Color(wait || (on && ph === 'launch' && kids === 1) ? CALL : PAPER),
      glass: wait ? 1 : 0,
    };
    crankDark.visible = !run; crankLit.visible = run;
    hubIdle.visible = !run; hubRun.visible = run;
    const from = {
      on: cur.on, plugA: cur.plugA.slice(), glass: cur.glass,
      track: cur.track.clone(), chev: cur.chev.clone(), crank: cur.crank.clone(), rod: cur.rod.clone(),
      plug: cur.plug.map((c) => c.clone()), pipe: cur.pipe.clone(),
    };
    const my = ++gen;
    const step = (t) => {
      if (my !== gen) return;
      cur.on = from.on + (to.on - from.on) * t;
      cur.glass = from.glass + (to.glass - from.glass) * t;
      cur.plugA = from.plugA.map((v, i) => v + (to.plugA[i] - v) * t);
      for (const k of ['track', 'chev', 'crank', 'rod', 'pipe']) cur[k].copy(from[k]).lerp(to[k], t);
      cur.plug.forEach((c, i) => c.copy(from.plug[i]).lerp(to.plug[i], t));
      apply();
    };
    if (animate) K.tween(480, step); else step(1);
  }
  set({}, false);

  const legend = [
    { at: [CX + RR, yT + 0.03, CZ], title: '只在调用时转',
      text: 'generate 在这个 asyncio 循环上跑到拿到结果为止；不调用时循环不转。',
      ref: ['python/sglang/srt/entrypoints/engine.py', 550, 552] },
    { at: [HX1 + 0.27, H + 0.3, -1.22], title: '起 Scheduler',
      text: '用 spawn 方式起 Scheduler 进程，参数随后从 Pipe 发过去。',
      ref: ['python/sglang/srt/entrypoints/engine.py', 970, 981] },
    { at: [HX1 + 0.27, H + 0.3, 0.28], title: '起 Detokenizer',
      text: '再起 Detokenizer 进程，它负责把 token 变回文字。',
      ref: ['python/sglang/srt/entrypoints/engine.py', 1124, 1129] },
    { at: [PX, H + PHt + 0.06, PZ], title: '等就绪',
      text: '每 5 秒查一次 Pipe，等 Scheduler 载完模型回一句"就绪"。',
      ref: ['python/sglang/srt/entrypoints/engine.py', 2188, 2194] },
  ];

  return { group, top: H, stand: [-0.05, 1.55], set, legend };
}
