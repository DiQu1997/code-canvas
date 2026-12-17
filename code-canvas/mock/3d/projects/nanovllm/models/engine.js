// models/engine.js —— LLMEngine：总调度。比喻：一块中枢台座，左后方一圈环形轨道（generate 的主循环），
// 轨道上三个站，轨道中间是计数台（转到第几圈），右后方一个三格抽屉柜（结果字典），右前方一块分词器。
//
// 部件 → 源码（nanovllm/engine/llm_engine.py）
//   台座                 class LLMEngine 本体                                                   :15
//   环形轨道 + 箭头      while not self.is_finished(): self.step()，一圈 = 一次 step            :73-75, 49-55
//     站「挑人」          self.scheduler.schedule()        —— 调度器（构造时建，:34）            :50
//     站「上 GPU」        self.model_runner.call("run", …) —— rank 0 的 ModelRunner（构造时建，:31） :52
//     站「记账」          self.scheduler.postprocess(…)    —— 还是那个调度器                      :53
//   计数台（中间圆台）   第几圈 step（第 N 步）；小字 = step 返回的 num_tokens：                  :51, 55, 76-79
//                        prefill 是本步 token 总数（正），decode 是 −本步条数（负）
//   三格抽屉柜           outputs = {}：以 seq_id 为键的字典，只在 generate 里存在                :71, 84-85
//     格子 1/2/3          seq_id（A=1、B=2、C=3；0 被预热的假序列用掉）                           model_runner.py:97
//     拉出的金块 + 字母    outputs[seq_id] = token_ids：做完的那条（金 = 收下后不再变）           :85
//     抽屉面上的黑点      第几个做完（1 点 = 最先做完），用来对比"做完的顺序 ≠ 序号"
//                        最后按 seq_id 排好再解码                                                :88-89
//   分词器块             self.tokenizer：编码 prompt、解码结果                                   :32, 45, 89
//
// 状态 { phase: 'idle'|'build'|'ready'|'loop', step, tokens, done: [名字…] }，默认 {phase:'ready', step:0, tokens:null, done:[]}
//   idle   还没建：除台座和名字外全是半透明 + 虚线边
//   build  正在构造：三样被握住的东西（两个调度器站、ModelRunner 站、分词器）涂成橙色 = 这一步正在建；
//          轨道、计数台、抽屉柜仍是虚的（generate 还没开始）
//   ready  建好了、没在跑：全部实心中性色；抽屉柜仍是虚的（outputs 只在 generate 里才有）；step>0 时计数台照常显示
//   loop   主循环在转：轨道和箭头变橙；计数台印"第 N 步"，tokens 非空时下面印"返回 −3"；
//          done 里的请求，对应 seq_id 那格抽屉拉出来、露出金块，抽屉面上的点数 = 第几个做完
export const demo = [
  { phase: 'idle' },
  { phase: 'build' },
  { phase: 'ready' },
  { phase: 'loop', step: 3, tokens: -3, done: [] },
  { phase: 'loop', step: 4, tokens: -2, done: ['B'] },
  { phase: 'loop', step: 258, done: ['B', 'C', 'A'] },
];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96', GOLD = '#e0b34a';
const SEQ = ['A', 'B', 'C']; // seq_id 1、2、3

export default function engine(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE;
  const ORANGE = (threads && threads.caller) || '#ff5c00';
  const group = new T.Group();
  const H = 0.16; // 台座厚度
  group.add(K.box(w, H, d, color, 0.16));

  // 可以"变虚"的部件：半透明 + 虚线边（还不存在）。每个 solid 额外挂一份虚线描边，变虚时换上
  const ghosts = new Map(); // 组名 → [mesh…]
  const reg = (key, m) => {
    if (!ghosts.has(key)) ghosts.set(key, []);
    ghosts.get(key).push(m);
    const line = m.children.find((c) => c.isLineSegments);
    if (line) {
      const dash = new T.LineSegments(line.geometry, new T.LineDashedMaterial({
        color: line.material.color.clone(), dashSize: 0.07, gapSize: 0.05, transparent: true, opacity: 0.9 }));
      dash.computeLineDistances();
      dash.visible = false;
      m.userData.line = line; m.userData.dash = dash;
      m.add(dash);
    }
    return m;
  };
  const fade = (m, a) => {
    const ghost = a < 0.999;
    const mats = [m.material];
    if (m.userData.line) mats.push(m.userData.line.material);
    for (const mat of mats) {
      const tr = ghost || !!mat.map;
      if (mat.transparent !== tr) { mat.transparent = tr; mat.needsUpdate = true; }
      mat.opacity = a;
      if (!mat.map) mat.depthWrite = !ghost;
    }
    if (m.userData.dash) { m.userData.dash.visible = ghost; m.userData.line.visible = !ghost; }
    if (!m.material.map) m.castShadow = !ghost;
  };

  // ---- 主循环：左后方的圆盘 + 环形轨道 ----
  const CX = -1.0, CZ = -0.42, PR = 1.28, PH = 0.06; // 圆盘中心、半径、厚
  const R = 1.0, BW = 0.28, TH = 0.05;              // 轨道中线半径、宽、厚
  const yP = H + PH, yT = yP + TH;
  const plinth = reg('struct', K.cyl(PR, PH, K.shade(color, 0.72), { seg: 48 }));
  group.add(K.at(plinth, CX, H, CZ));

  const ring = new T.Shape();
  ring.absarc(0, 0, R + BW / 2, 0, Math.PI * 2, false);
  const hole = new T.Path();
  hole.absarc(0, 0, R - BW / 2, 0, Math.PI * 2, true);
  ring.holes.push(hole);
  const rg = new T.ExtrudeGeometry(ring, { depth: TH, bevelEnabled: false, curveSegments: 40 });
  rg.rotateX(-Math.PI / 2);
  const track = reg('track', K.solid(rg, METAL));
  group.add(K.at(track, CX, yP, CZ));

  // 三个站：θ 在 xz 平面里量（x=cosθ, z=sinθ），流向是 θ 增大：挑人(180°) → 上 GPU(300°) → 记账(60°) → 挑人
  const onRing = (deg, r = R) => [CX + r * Math.cos(deg * Math.PI / 180), CZ + r * Math.sin(deg * Math.PI / 180)];
  const SW = 0.7, SH = 0.22, SD = 0.44;
  const stations = [];
  for (const [deg, name] of [[180, '挑人'], [300, '上 GPU'], [60, '记账']]) {
    const [x, z] = onRing(deg);
    const b = reg('held', K.box(SW, SH, SD, PAPER, 0.06));
    group.add(K.at(b, x, yT, z));
    const s = reg('held', K.silk(name, SW - 0.06, SD - 0.06, { ink: K.INK }));
    group.add(K.at(s, x, yT + SH + 0.012, z));
    stations.push(b);
  }
  // 箭头：每段两个，指向流向
  const chev = new T.Shape();
  chev.moveTo(-0.08, -0.1); chev.lineTo(0.09, 0); chev.lineTo(-0.08, 0.1); chev.lineTo(-0.03, 0); chev.closePath();
  const cg = new T.ExtrudeGeometry(chev, { depth: 0.03, bevelEnabled: false });
  cg.rotateX(-Math.PI / 2);
  const chevrons = [];
  for (const deg of [225, 255, 345, 375, 465, 495]) {
    const [x, z] = onRing(deg), t = deg * Math.PI / 180;
    const m = reg('track', K.solid(cg, STEEL, { edges: false }));
    m.rotation.y = Math.atan2(-Math.cos(t), -Math.sin(t)); // 切线 (−sinθ, cosθ) → 绕 y 转 atan2(−dz, dx)
    group.add(K.at(m, x, yT + 0.002, z));
    chevrons.push(m);
  }

  // 计数台：轨道中间的圆台，顶面印"第 N 步"，小字 = 上一步返回的 token 数
  const HR = 0.64, HH = 0.22, yH = yP + HH;
  const hub = reg('hub', K.cyl(HR, HH, PAPER, { seg: 40 }));
  group.add(K.at(hub, CX, yP, CZ));
  // 计数台顶面分两块字：后半"第 N 步"，前半"返回 −3"。按需生成、反复使用
  const counters = new Map(); // 键 → silk
  const counterOf = (key, txt, sw, sd, dz) => {
    if (!counters.has(key)) {
      const s = K.silk(txt, sw, sd, { ink: K.INK });
      group.add(K.at(s, CX, yH + 0.012, CZ + dz));
      s.visible = false;
      counters.set(key, s);
    }
    return counters.get(key);
  };
  const stepSilk = (n) => counterOf('s' + n, '第 ' + n + ' 步', HR * 1.75, HR * 0.72, -HR * 0.2);
  const tokSilk = (t) => counterOf('t' + t, '返回 ' + String(t).replace('-', '−'), HR * 1.3, HR * 0.46, HR * 0.5);

  // ---- 结果字典：右后方三格抽屉柜，格子按 seq_id 1、2、3 ----
  const CW = 1.92, CHt = 0.5, CD = 0.62, CBX = 1.27, CZb = -d / 2 + 0.05; // 柜宽、高、深、中心 x、后沿 z
  const CZf = CZb + CD;                                                      // 柜子前沿
  const cab = reg('dict', K.box(CW, CHt, CD, K.shade(color, 1.45), 0.06));
  group.add(K.at(cab, CBX, H, CZb + CD / 2));
  const PITCH = CW / 3, DW = PITCH - 0.08, OUT = 0.6;
  const drawers = [];
  for (let i = 0; i < 3; i++) {
    const x = CBX - CW / 2 + PITCH * (i + 0.5);
    // 柜顶的格号
    const num = reg('dict', K.silk(String(i + 1), DW, CD - 0.1, { ink: K.INK }));
    group.add(K.at(num, x, H + CHt + 0.012, CZb + CD / 2));
    // 抽屉：面板 + 托盘 + 金块，整体沿 +z 拉出
    const dr = new T.Group();
    const front = reg('dict', K.box(DW, CHt - 0.12, 0.06, METAL, 0.03));
    dr.add(K.at(front, 0, 0.06, 0.03));
    const tray = K.box(DW - 0.06, 0.1, OUT - 0.04, K.shade(color, 1.2), 0.03);
    dr.add(K.at(tray, 0, 0.06, -(OUT - 0.04) / 2));
    const gold = new T.Group();
    gold.add(K.at(K.box(DW - 0.14, 0.2, OUT - 0.12, GOLD, 0.04), 0, 0.16, -(OUT - 0.04) / 2));
    gold.add(K.at(K.silk(SEQ[i], DW - 0.18, OUT - 0.16, { ink: K.INK }), 0, 0.372, -(OUT - 0.04) / 2));
    dr.add(gold);
    // 面板正面的完成次序点（1–3 个）
    const pips = [];
    for (let k = 0; k < 3; k++) {
      const p = K.cyl(0.045, 0.02, K.INK, { edges: false, seg: 12 });
      p.rotation.x = Math.PI / 2;
      dr.add(K.at(p, (k - 1) * 0.13, 0.06 + (CHt - 0.12) * 0.5, 0.062));
      pips.push(p);
    }
    dr.position.set(x, H, CZf - 0.02);
    group.add(dr);
    drawers.push({ dr, gold, pips, tray });
  }

  // ---- 分词器：右前方 ----
  const TW = 1.2, TKH = 0.18, TD = 0.6, TX = 1.58, TZ = 0.2;
  const tokb = reg('held', K.box(TW, TKH, TD, PAPER, 0.06));
  group.add(K.at(tokb, TX, H, TZ));
  group.add(K.at(reg('held', K.silk('分词器', TW - 0.12, TD - 0.14, { ink: K.INK })), TX, H + TKH + 0.012, TZ));

  // ---- 名字：前沿一长条，左前角留给小人 ----
  const NX0 = -0.3, NX1 = w / 2 - 0.06, NZ0 = 0.8, NZ1 = d / 2 - 0.04;
  if (label) group.add(K.at(K.silk(label, NX1 - NX0, NZ1 - NZ0, { ink: K.inkOn(color), sub }), (NX0 + NX1) / 2, H + 0.012, (NZ0 + NZ1) / 2));

  // ---- 图例 ----
  const [lx, lz] = onRing(0);
  const legend = [
    { at: [lx, yT + 0.03, lz], title: '主循环',
      text: '没做完就再转一圈 step：挑人 → 上 GPU 算 → 记账。',
      ref: ['nanovllm/engine/llm_engine.py', 49, 53] },
    { at: [CX + HR * 0.62, yH, CZ - HR * 0.35], title: '第几步',
      text: '每步返回 token 数：prefill 记总数，decode 记负的条数。',
      ref: ['nanovllm/engine/llm_engine.py', 51, 51] },
    { at: [CBX - PITCH / 2, H + CHt, CZb + CD * 0.75], title: '结果按序号排',
      text: '做完的先放进以 seq_id 为键的字典，最后按序号排好再解码成文字。',
      ref: ['nanovllm/engine/llm_engine.py', 84, 89] },
    { at: [TX, H + TKH, TZ], title: '握着三样',
      text: '构造时建好 ModelRunner、分词器、调度器；分词器管编码和解码。',
      ref: ['nanovllm/engine/llm_engine.py', 31, 34] },
  ];

  // ---- 状态 ----
  const heldMeshes = ghosts.get('held').filter((m) => !m.material.map);
  const cur = { held: 1, track: 1, hub: 1, dict: 1, struct: 1, slide: [0, 0, 0],
    heldCol: new T.Color(PAPER), trackCol: new T.Color(METAL), chevCol: new T.Color(STEEL) };
  const apply = () => {
    for (const [key, ms] of ghosts) for (const m of ms) fade(m, cur[key]);
    for (const m of heldMeshes) K.paint(m, '#' + cur.heldCol.getHexString());
    K.paint(track, '#' + cur.trackCol.getHexString());
    for (const c of chevrons) K.paint(c, '#' + cur.chevCol.getHexString());
    drawers.forEach((o, i) => {
      o.dr.position.z = CZf - 0.02 + cur.slide[i];
      o.gold.visible = o.tray.visible = cur.slide[i] > 0.01; // 收着的抽屉托盘藏在柜里
    });
    for (const s of counters.values()) s.material.opacity = cur.hub;
  };

  let gen = 0;
  function set(state, animate) {
    const st = { phase: 'ready', step: 0, tokens: null, done: [], ...(state || {}) };
    const ph = st.phase, done = st.done || [];
    const to = {
      struct: ph === 'idle' ? 0.35 : 1,
      held: ph === 'idle' ? 0.35 : 1,
      track: ph === 'idle' || ph === 'build' ? 0.35 : 1,
      hub: ph === 'idle' || ph === 'build' ? 0.35 : 1,
      dict: ph === 'loop' ? 1 : 0.35,
      slide: SEQ.map((n) => (done.includes(n) ? OUT : 0)),
      heldCol: new T.Color(ph === 'build' ? ORANGE : PAPER),
      trackCol: new T.Color(ph === 'loop' ? ORANGE : METAL),
      chevCol: new T.Color(ph === 'loop' ? PAPER : STEEL),
    };
    // 离散的部分直接换：计数台的字、完成次序点
    const showCount = ph === 'loop' || (ph === 'ready' && st.step > 0);
    const on = new Set();
    if (showCount) on.add(stepSilk(st.step));
    if (ph === 'loop' && st.tokens != null) on.add(tokSilk(st.tokens));
    for (const s of counters.values()) s.visible = on.has(s);
    drawers.forEach((o, i) => {
      const k = done.indexOf(SEQ[i]) + 1;
      o.pips.forEach((p, j) => { p.visible = j < k; });
    });

    const my = ++gen;
    const lerpTo = (t, from) => {
      for (const key of ['struct', 'held', 'track', 'hub', 'dict']) cur[key] = from[key] + (to[key] - from[key]) * t;
      cur.slide = from.slide.map((v, i) => v + (to.slide[i] - v) * t);
      for (const key of ['heldCol', 'trackCol', 'chevCol']) cur[key].copy(from[key]).lerp(to[key], t);
      apply();
    };
    if (!animate) { lerpTo(1, { ...cur, slide: cur.slide.slice(), heldCol: cur.heldCol.clone(), trackCol: cur.trackCol.clone(), chevCol: cur.chevCol.clone() }); return; }
    const from = { ...cur, slide: cur.slide.slice(), heldCol: cur.heldCol.clone(), trackCol: cur.trackCol.clone(), chevCol: cur.chevCol.clone() };
    K.tween(480, (t) => { if (my === gen) lerpTo(t, from); });
  }
  set({}, false);

  return { group, top: H, stand: [-1.82, 1.2], set, legend };
}
