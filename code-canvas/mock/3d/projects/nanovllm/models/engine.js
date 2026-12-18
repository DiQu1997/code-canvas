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

// ───────────────────────── 进入内部：引擎怎么搭起来，generate 怎么转 258 圈 ─────────────────────────
//
// 画面是 2 × 3 的六块台面，中间一条过道。后排是构造（__init__）留下的东西，前排是 generate 用的东西：
//   后左 config（Config 对象的 9 个字段）   后中 self 的五个成员 + Sequence 类的两个属性   后右 rank 1 进程
//   前左 prompts / sampling_params + 调度器的两个队列   前中 主循环：step() 的三站和局部变量
//   前右 generate 的局部变量：两个速度、每圈 num_tokens 的记录条、进度条、outputs 字典 → 排序后的列表
//   过道 函数牌 + 橙色小人（rank 0 主线程此刻在哪个函数里）；墨色结果牌、横幅也放在过道上
//
// 部件 → 源码（nanovllm/engine/llm_engine.py，另注明的除外）
//   前左 kwargs / config_fields / config_kwargs（只在第 2 步）  :18-19
//   后左 config 表                     :20；config.py:8-25（max_model_len :25；num_kvcache_blocks 被 model_runner.py:113 就地改写；eos :33）
//   后中 Sequence.block_size / counter  :21；sequence.py:15-16, 19（预热的假序列用掉 0：model_runner.py:97）
//   后中 ps / events / model_runner / tokenizer / scheduler   :22-34
//   后右 进程 1 卡片 + event + 蓝色小人（rank 1 主线程；构造完进入 loop 躺下等：model_runner.py:45-48）   :25-30
//   过道 atexit 牌（只在第 8 步）       :35, 37-41
//   前左 prompts / sampling_params 表、编码后的 token 数   :60-70, 43-47
//   前左 waiting / running 两个队列里的号码牌（名字 · seq_id）   scheduler.py:16-23
//   前中 while 牌 + 第几圈             :73；scheduler.py:19-20
//   前中 三站 schedule / call("run") / postprocess   :50, 52, 53
//   前中 seqs / is_prefill / num_tokens / token_ids / output   :50-55, 75
//   前右 prefill_throughput / decode_throughput   :72, 76-79
//   前右 每圈 num_tokens 的记录条（不是变量：把 story.md 7.6 的时间线摆出来）
//   前右 pbar :66, 86-87；outputs 字典（按放进去的先后排）:71, 84-85 → 第 88 行起 outputs 是排好序的列表 :88-90
//
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；金 = 收进字典、之后不再变的结果；墨色牌 = 比较 / 计算结果，用完就收；
// 深灰白字 = 变量名牌；半透明 + 虚线边 = 不存在 / 假设（假设那一步整个场景围一圈墨色虚线，并挂横幅）。
// 数据：story.md 第 7.1、7.4、7.6 节（2 卡、预算 512、5 块；A/B/C；完成顺序 B → C → A），一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, BLUE = opts.threads.r1, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', DGREY = '#868e96', NAME = '#495057';
  const PADC = '#f1f3f5', TRAYC = '#dee2e6', FNC = K.shade(color, 1.65);

  // ── 尺寸
  const W = 21.6, D = 16, FT = 0.12, PT = FT + 0.04, Y = PT + 0.3, AZ = -0.4;   // 地板；台面顶；箭头高度；过道中线
  const COLS = [[-10.6, -3.7], [-3.5, 3.9], [4.1, 10.6]], ROWS = [[-7.8, -1.25], [0.45, 7.8]];
  const colX = (c) => (COLS[c][0] + COLS[c][1]) / 2, rowZ = (r) => (ROWS[r][0] + ROWS[r][1]) / 2;
  const cfgZ = (k) => -6.75 + 0.6 * k, CN_X = -8.55, CV_X = -5.15;                     // 后左 config
  const memZ = (k) => -6.7 + 0.72 * k, MN_X = -2.2, MV_X = 1.5;                        // 后中 self 的成员
  const SQZ = { bs: -2.4, ctr: -1.75 }, SN_X = -1.85, SV_X = 1.85;                      // 后中 Sequence 类
  const EVZ = -4.6, MAN1 = [9.75, -5.9];                                               // 后右
  const WQZ = 1.6, RQZ = 2.4, QN_X = -9.15, QT_X = -5.75, qX = (j) => -7.05 + 1.25 * j; // 前左 两个队列
  const PHZ = 3.3, prmZ = (i) => 4.0 + 0.7 * i, PP_X = -9.05, PS_X = -6.25, PN_X = -4.35;
  const LHZ = 1.6, STZ = 2.65, stX = (i) => -2.35 + 2.55 * i, varZ = (k) => 3.75 + 0.65 * k, VN_X = -2.3, VV_X = 1.3;   // 前中
  const FMINK = { x: 0.2, z: 7.2, w: 7.2, d: 1.0 };
  const TPZ = [1.55, 2.2], TN_X = 5.9, TV_X = 9.15, TLHZ = 2.85, TLZ = [3.35, 3.9], PBZ = 4.65, DHZ = 5.3, dZ = (k) => 5.95 + 0.62 * k;   // 前右
  const RHZ = 1.55, rZ = (k) => 2.3 + 0.7 * k;
  const TLW = [0.7, 0.7, 0.7, 0.7, 0.7, 1.0, 1.4];
  const tlX = (i) => { let x = 4.2; for (let k = 0; k < i; k++) x += TLW[k] + 0.04; return x + TLW[i] / 2; };

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线框：一圈短条，平躺，原点在框心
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
  // 一块印着字的平板，原点在底面中心；lines 多于一行时各占一等份。o.opacity 半透明，o.dash 虚线边的颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.12, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.6) => plate(t, w, d, col, { h: 0.1 });
  const goldP = (t, w, d) => plate(t, w, d, GOLD, { h: 0.12 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY });
  const label = (t, w, d = 0.45) => K.silk(t, w, d, { ink: DGREY });
  // 套环：垫在一格下面、四边露出来的一块薄板。userData.tint = 要改色的那块
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  // 实线框：四根细条，平躺，原点在框心（"这一步新建的这一片"）
  function frame(w, d, col, t = 0.09) {
    const g = new THREE.Group();
    g.add(K.at(K.box(w, 0.05, t, col, 0.02, { edges: false }), 0, 0, -d / 2), K.at(K.box(w, 0.05, t, col, 0.02, { edges: false }), 0, 0, d / 2));
    g.add(K.at(K.box(t, 0.05, d, col, 0.02, { edges: false }), -w / 2, 0, 0), K.at(K.box(t, 0.05, d, col, 0.02, { edges: false }), w / 2, 0, 0));
    return noShadow(g);
  }
  // 调淡：整件东西的不透明度乘 f（构造那一段的东西，在 generate 那一段先调淡）
  function fadeObj(obj, f) {
    obj.traverse((o) => {
      const m = o.material;
      if (!m) return;
      if (!m.userData.op0) m.userData.op0 = { op: m.opacity, tr: m.transparent, dw: m.depthWrite };
      const b = m.userData.op0;
      m.transparent = f < 1 ? true : b.tr;
      m.opacity = b.op * f;
      m.depthWrite = f < 1 ? false : b.dw;
      m.needsUpdate = true;
      if (o.isMesh) o.castShadow = f < 1 ? false : o.castShadow;
    });
  }
  // 箭头：沿自己的 +x，摆到 a → b
  function arrow(col) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.075, 0.075), hg = new THREE.ConeGeometry(0.15, 0.3, 14);
    sg.translate(0.5, 0, 0);
    hg.rotateZ(-Math.PI / 2);
    const shaft = K.solid(sg, col, { edges: false }), head = K.solid(hg, col, { edges: false });
    g.add(shaft, head);
    g.userData = { shaft, head };
    return g;
  }
  const VXU = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  function aim(g, a, b) {
    const len = dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).length();
    g.position.set(a[0], a[1], a[2]);
    if (len > 1e-6) g.quaternion.setFromUnitVectors(VXU, dir.multiplyScalar(1 / len));
    g.userData.shaft.scale.x = Math.max(len - 0.28, 0.001);
    g.userData.head.position.x = len - 0.15;
    return g;
  }
  // 线程小人：站着 = 在跑，躺下 = 睡着等待；opacity = 假设里的线程
  function person(col, o = {}) {
    const g = new THREE.Group(), body = new THREE.Group(), op = o.opacity ? { opacity: o.opacity } : {};
    body.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false, ...op }));
    body.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false, ...op }), 0, 0.85, 0));
    if (o.lie) { body.rotation.z = Math.PI / 2; body.position.set(0.55, 0.3, 0); }
    g.add(body);
    return g;
  }

  // ── 常驻：地板、六块台面
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const [x0, x1] of COLS) for (const [z0, z1] of ROWS) {
    put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  }

  // ── 数据（story.md 第 7 节）
  const CFG_ROWS = [['model', 'Qwen3-0.6B 目录'], ['max_num_batched_tokens', '512'], ['max_num_seqs', '512'], ['max_model_len', '4096'],
    ['gpu_memory_utilization', '0.9'], ['tensor_parallel_size', '2'], ['kvcache_block_size', '256'], ['num_kvcache_blocks', '-1'], ['eos', '-1']];
  const MEM = [['ps', '[进程 1]'], ['events', '[Event 1]'], ['model_runner', 'ModelRunner（rank 0）'], ['tokenizer', 'Qwen3 的分词器'], ['scheduler', 'Scheduler（5 个 KV 块）']];
  const PRM = [['A · S + 报修 E21', '0.6 · 最多 256', '767'], ['B · S + 问保修', '0.6 · 最多 3', '530'], ['C · 自我介绍', '0.6 · 最多 8', '10']];
  const VARS = [['seqs', 'seqs'], ['isp', 'is_prefill'], ['num', 'num_tokens'], ['tok', 'token_ids'], ['out', 'output']];
  const STN = [['schedule()', '问调度器挑谁'], ['call("run")', '交给 GPU 算'], ['postprocess()', '记账']];
  const TL = [['1', '512'], ['2', '283'], ['3', '−3'], ['4', '−2'], ['5', '12'], ['6–10', '各 −2'], ['11–258', '各 −1']];
  const ZONES = [[0, 0, 'config', '卡数 · 预算 · 块大小'], [1, 0, 'self 的成员', '进程 · 分词器 · 调度器'], [2, 0, 'rank 1 进程', '构造时起的第二个进程'],
    [0, 1, 'generate 的输入', '三条请求 · 两个队列'], [1, 1, '主循环', '每圈调一次 step()'], [2, 1, '结果', '收齐 · 排序 · 交回']];

  // ── 状态 → 画面。所有会变的东西都是"条目"：按名字建一次，之后只改显隐和位置（和颜色）
  // 状态字段（都可省）：
  //   zones                   第 1 步的六块大字（只讲布局）
  //   fn [两行], fx           过道上的函数牌（中心 x）+ 橙色小人（牌子右边）
  //   sieve                   第 2 步的过筛：kwargs → config_fields → config_kwargs
  //   cfg, cfgV {行: 值}, cfgHot [行]        config 表；cfgV 覆盖某几行的值
  //   mem n, memHot [行]     self 的前 n 个成员      seqc { bs, ctr }, seqHot ['bs' | 'ctr']   Sequence 类的两个属性
  //   r1 'up' | 'down', r1Hot  rank 1 进程（蓝色小人站着 / 躺下）        atexit  过道上的登记牌
  //   q { w: [号码牌], r: [号码牌], hot: ['w' | 'r' | 号码牌], ghost: 假设里的号码牌 }   两个队列
  //   prm, enc n, encHot [行]  prompts / sampling_params 表；前 n 条已编码
  //   loop { n: 第几圈, nHot, st: 站（undefined = 不画三站，null = 都不亮）, v: { seqs, isp, num, tok, out }, hot: [变量], tokGhost }
  //   fr { tp: [两个速度], tpHot, tl: 记录条格数, tlHot, pbar, pbarHot, dict: [[键, 值, 何时]…], dictHot, dictRing, dictGhost, keysHot, res: [...], resHot }
  //   ink [{ t: [两行], x, z, w, d }]   墨色结果牌      arrows [[名, a, b]]   橙色箭头
  //   banner 'jump' | 'hypo'   other  假设里的另一个线程
  function build(s, want0) {
    let want = want0;
    const wb = s.dimBack ? (k, m, p, c) => want0(k, m, p, c, 0.3) : want0;   // 后排（构造那一段）的条目
    if (s.zones) ZONES.forEach(([c, r, t, sub]) => want('zone' + c + r, () => K.silk(t, COLS[c][1] - COLS[c][0] - 0.8, 2.2, { sub, ink: DGREY }), [colX(c), PT + 0.012, rowZ(r)]));
    if (s.fn) {
      want('fn|' + s.fn.join('|'), () => plate(s.fn, 3.0, 0.95, FNC), [s.fx, PT, AZ]);
      want('man', () => person(CALL), [s.fx + 2.25, PT, AZ]);
    }
    // 第 2 步：过筛
    if (s.sieve) {
      want('kwN', () => plate('kwargs', 2.0, 0.7, NAME), [-9.5, PT, 1.45]);
      want('kw0', () => cell('tensor_parallel_size = 2', 6.6, PAPER, 0.8), [-7.15, PT, 2.3]);
      want('kw1', () => cell('max_num_batched_tokens = 512', 6.6, PAPER, 0.8), [-7.15, PT, 3.2]);
      want('cf', () => plate(['config_fields：Config 的 11 个字段名', '名字在里面才留下'], 6.6, 1.3, LGREY), [-7.15, PT, 4.55]);
      want('ckN', () => plate('config_kwargs', 2.8, 0.7, NAME), [-9.1, PT, 5.75]);
      want('ck0', () => cell('tensor_parallel_size = 2', 6.6, CALL, 0.8), [-7.15, PT, 6.55]);
      want('ck1', () => cell('max_num_batched_tokens = 512', 6.6, CALL, 0.8), [-7.15, PT, 7.35]);
    }
    // 后左：config
    if (s.cfg) {
      want = wb;
      want('cfgN', () => plate('config', 1.7, 0.55, NAME), [-9.7, PT, -7.4]);
      want('cfgT', () => label('Config 对象 · 构造函数里的局部变量', 4.9, 0.5), [-6.2, PT + 0.012, -7.4]);
      const hot = new Set(s.cfgHot || []), ov = s.cfgV || {};
      CFG_ROWS.forEach(([n, v], k) => {
        const val = ov[k] ?? v, h = hot.has(k);
        want('cfgn' + k, () => cell(n, 3.9, LGREY, 0.52), [CN_X, PT, cfgZ(k)]);
        want(`cfgv${k}|${val}|${h ? 1 : 0}`, () => cell(val, 2.75, h ? CALL : PAPER, 0.52), [CV_X, PT, cfgZ(k)]);
      });
    }
    // 后中：self 的成员、Sequence 类
    if (s.mem) {
      want = wb;
      want('selfN', () => plate('self', 1.2, 0.55, NAME), [-2.85, PT, -7.4]);
      want('selfT', () => label('LLMEngine 自己的成员', 5.0, 0.5), [1.0, PT + 0.012, -7.4]);
      const hot = new Set(s.memHot || []);
      MEM.slice(0, s.mem).forEach(([n, v], k) => {
        want('memn' + k, () => plate(n, 2.5, 0.6, NAME), [MN_X, PT, memZ(k)]);
        want(`memv${k}|${hot.has(k) ? 1 : 0}`, () => cell(v, 4.65, hot.has(k) ? CALL : PAPER), [MV_X, PT, memZ(k)]);
      });
    }
    if (s.seqc) {
      want('sqT', () => label('Sequence 类的属性（所有序列共用）', 6.0), [0.2, PT + 0.012, -3.05]);
      const hot = new Set(s.seqHot || []);
      [['bs', 'Sequence.block_size'], ['ctr', 'Sequence.counter']].forEach(([k, n]) => {
        want('sqn' + k, () => plate(n, 3.2, 0.55, NAME), [SN_X, PT, SQZ[k]]);
        want(`sqv${k}|${s.seqc[k]}|${hot.has(k) ? 1 : 0}`, () => cell(s.seqc[k], 3.9, hot.has(k) ? CALL : PAPER, 0.55), [SV_X, PT, SQZ[k]]);
      });
    }
    // 后右：rank 1 进程
    if (s.r1) {
      want = wb;
      const h = s.r1Hot ? 1 : 0;
      want('r1T', () => label('rank 1 进程 · spawn 起的第二个进程', 6.2, 0.5), [7.35, PT + 0.012, -7.4]);
      want('r1card|' + h, () => plate(['进程 1', '入口 ModelRunner', '(config, 1, event)'], 4.6, 1.9, h ? CALL : PAPER), [6.45, PT, -6.1]);
      want('r1evN', () => plate('event', 1.4, 0.6, NAME), [4.9, PT, EVZ]);
      want('r1evV|' + h, () => cell('Event 1', 3.1, h ? CALL : PAPER), [7.25, PT, EVZ]);
      want('r1man|' + s.r1, () => person(BLUE, { lie: s.r1 === 'down' }), [MAN1[0], PT, MAN1[1]]);
    }
    want = want0;
    if (s.atexit) want('atexit', () => plate(['atexit.register(self.exit)', '进程退出时叫 rank 1 收工'], 4.6, 1.1, PAPER), [-4.2, PT, AZ]);
    // 前左：两个队列
    if (s.q) {
      const hot = new Set(s.q.hot || []);
      [['w', 'scheduler.waiting', WQZ], ['r', 'scheduler.running', RQZ]].forEach(([k, n, z]) => {
        want('qn' + k, () => plate(n, 2.8, 0.6, NAME), [QN_X, PT, z]);
        if (hot.has(k)) want('qring' + k, () => ring(4.15, 0.9, 0.03), [QT_X, PT, z], CALL);
        want('qt' + k, () => noShadow(K.box(3.95, 0.05, 0.74, TRAYC, 0.08)), [QT_X, PT, z]);
        (s.q[k] || []).forEach((lb, j) => want(`chip|${lb}|${hot.has(lb) ? 1 : 0}`, () => plate(lb, 1.15, 0.6, hot.has(lb) ? CALL : PAPER, { h: 0.12 }), [qX(j), PT + 0.05, z]));
      });
      if (s.q.ghost) want('qghost', () => ghost(s.q.ghost, 1.15, 0.6), [qX((s.q.w || []).length), PT + 0.05, WQZ]);
    }
    // 前左：prompts / sampling_params
    if (s.prm) {
      want('prmN', () => plate('prompts', 3.0, 0.55, NAME), [PP_X, PT, PHZ]);
      want('spN', () => plate('sampling_params', 2.5, 0.55, NAME), [PS_X, PT, PHZ]);
      want('encN', () => label('编码后', 1.3), [PN_X, PT + 0.012, PHZ]);
      const hot = new Set(s.encHot || []);
      PRM.forEach(([p, sp, n], i) => {
        want('prmp' + i, () => cell(p, 3.0, PAPER), [PP_X, PT, prmZ(i)]);
        want('prms' + i, () => cell(sp, 2.5, PAPER), [PS_X, PT, prmZ(i)]);
        if (i < (s.enc || 0)) want(`prmn${i}|${hot.has(i) ? 1 : 0}`, () => cell(n + ' 个', 1.3, hot.has(i) ? CALL : PAPER), [PN_X, PT, prmZ(i)]);
      });
    }
    // 前中：主循环
    if (s.loop) {
      const L = s.loop, hot = new Set(L.hot || []);
      want('lh', () => cell('while not self.is_finished():', 4.5, LGREY), [-1.15, PT, LHZ]);
      want(`lr|${L.n}|${L.nHot ? 1 : 0}`, () => cell(L.n, 2.6, L.nHot ? CALL : PAPER), [2.5, PT, LHZ]);
      if (L.st !== undefined) {
        STN.forEach((t, i) => want(`st${i}|${L.st === i ? 1 : 0}`, () => plate(t, 2.05, 1.0, L.st === i ? CALL : PAPER, { h: 0.12 }), [stX(i), PT, STZ]));
        [0, 1].forEach((i) => want('sta' + i, () => K.silk('→', 0.45, 0.5, { ink: INK }), [stX(i) + 1.275, PT + 0.012, STZ]));
      }
      VARS.forEach(([k, n], j) => {
        const v = (L.v || {})[k];
        if (v == null) return;
        want('vn' + j, () => plate(n, 2.2, 0.56, NAME), [VN_X, PT, varZ(j)]);
        if (k === 'tok' && L.tokGhost) want(`vv${j}|${v}|ghost`, () => ghost(v + ' → 扔掉', 4.85, 0.56), [VV_X, PT, varZ(j)]);
        else want(`vv${j}|${v}|${hot.has(k) ? 1 : 0}`, () => cell(v, 4.85, hot.has(k) ? CALL : PAPER, 0.56), [VV_X, PT, varZ(j)]);
      });
    }
    // 前右：generate 的局部变量和结果
    if (s.fr) {
      const F = s.fr;
      if (F.tp) ['prefill_throughput', 'decode_throughput'].forEach((n, i) => {
        const h = (F.tpHot || []).includes(i);
        want('tpn' + i, () => plate(n, 3.4, 0.56, NAME), [TN_X, PT, TPZ[i]]);
        want(`tpv${i}|${F.tp[i]}|${h ? 1 : 0}`, () => cell(F.tp[i], 2.95, h ? CALL : PAPER, 0.56), [TV_X, PT, TPZ[i]]);
      });
      if (F.tl) {
        want('tlh', () => label('每圈的 num_tokens（只是记录，不是变量）', 5.4, 0.4), [6.95, PT + 0.012, TLHZ]);
        TL.slice(0, F.tl).forEach(([r, v], i) => {
          want('tlr' + i, () => cell(r, TLW[i], LGREY, 0.48), [tlX(i), PT, TLZ[0]]);
          want(`tlv${i}|${F.tlHot === i ? 1 : 0}`, () => cell(v, TLW[i], F.tlHot === i ? CALL : PAPER, 0.5), [tlX(i), PT, TLZ[1]]);
        });
      }
      if (F.pbar) {
        want('pbn', () => plate('pbar', 1.3, 0.56, NAME), [4.85, PT, PBZ]);
        want(`pbv|${F.pbar}|${F.pbarHot ? 1 : 0}`, () => cell(F.pbar, 2.6, F.pbarHot ? CALL : PAPER, 0.56), [6.9, PT, PBZ]);
      }
      if (F.dict) {
        const dg = F.dictGhost ? 1 : 0;
        want('dn|' + dg, () => (dg ? ghost('outputs（旧字典）', 2.6, 0.56) : plate('outputs', 1.6, 0.56, NAME)), [dg ? 5.45 : 4.95, PT, DHZ]);
        want('dt', () => label('字典 · 键 = seq_id · 按放进去的先后', 3.7), [8.75, PT + 0.012, DHZ]);
        if (F.dictRing) want('dframe', () => frame(6.55, 2.0, CALL), [7.35, PT + 0.02, dZ(1)]);
        for (let k = 0; k < 3; k++) {
          const e = F.dict[k], z = dZ(k);
          if (!e) { want('de' + k, () => ghost('空', 6.3, 0.56), [7.35, PT, z]); continue; }
          const [key, val, tag] = e, kh = F.keysHot ? 1 : 0;
          if ((F.dictHot || []).includes(k)) want('dvring' + k, () => ring(3.6, 0.74), [7.05, PT, z], CALL);
          want(`dk${k}|${key}|${kh}|${dg}`, () => (dg ? ghost('键 ' + key, 1.0, 0.56) : cell('键 ' + key, 1.0, kh ? CALL : PAPER, 0.56)), [4.75, PT, z]);
          want(`dv${k}|${val}|${dg}`, () => (dg ? ghost(val, 3.4, 0.56) : goldP(val, 3.4, 0.56)), [7.05, PT, z]);
          want(`dw${k}|${tag}|${dg}`, () => (dg ? ghost(tag, 1.7, 0.56) : cell(tag, 1.7, LGREY, 0.56)), [9.7, PT, z]);
        }
      }
      if (F.res) {
        want('rn', () => plate('outputs（第 88 行起是列表）', 4.4, 0.56, NAME), [6.35, PT, RHZ]);
        F.res.forEach((v, k) => {
          if (F.resHot) want('rring' + k, () => ring(5.5, 0.74), [7.8, PT, rZ(k)], CALL);
          want('ri' + k, () => cell('[' + k + ']', 0.9, LGREY, 0.56), [4.65, PT, rZ(k)]);
          want('rv' + k + '|' + v, () => goldP(v, 5.3, 0.56), [7.8, PT, rZ(k)]);
        });
      }
    }
    (s.ink || []).forEach((p, i) => want('ink' + i + '|' + p.t.join('|'), () => plate(p.t, p.w || 4.6, p.d || 1.1, INK), [p.x, PT, p.z]));
    (s.arrows || []).forEach(([k, a, b]) => arr(want, 'arr' + k, a, b, CALL));
    if (s.banner) {
      const hypo = s.banner === 'hypo';
      const [x, w, lines] = hypo ? [-3.75, 6.3, ['假设：第 3 圈时想再加一条 D', '本例没有这件事']] : [7.35, 6.3, ['跳时间：第 5 → 258 圈', 'C 第 10 圈做完，A 第 258 圈做完']];
      want('ban|' + s.banner, () => {
        const g = new THREE.Group();
        g.add(K.box(w, 0.06, 1.3, INK, 0.08));
        g.add(K.at(plate(lines, w - 0.15, 1.15, PAPER, { h: 0.06, dash: hypo ? INK : null }), 0, 0.06, 0));
        return noShadow(g);
      }, [x, PT, AZ]);
      if (hypo) want('hypoF', () => dashRect(W - 0.25, D - 0.25, INK, 0.1), [0, PT + 0.01, 0]);
    }
    if (s.other) {
      want('oman', () => person(CALL, { opacity: 0.45 }), [-10.0, PT, AZ]);
      want('otag', () => ghost(['另一个线程', 'add_request(D)'], 2.5, 1.1), [-8.2, PT, AZ]);
      arr(want, 'oarr', [-7.3, Y, 0.2], [qX(0) - 0.05, Y, WQZ - 0.36], DGREY);
    }
  }
  function arr(want, key, a, b, col = INK) {
    want(key + '|' + col, () => {
      const g = new THREE.Group();
      g.add(aim(arrow(col), [0, 0, 0], [b[0] - a[0], b[1] - a[1], b[2] - a[2]]));
      return noShadow(g);
    }, a);
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, col, dim = 1) => wanted.set(key, { make, p, col, dim }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null, f: 1 };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      if (w && w.dim !== it.f) { it.f = w.dim; fadeObj(it.obj, w.dim); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });   // 刚出现的直接出现在目的地，不满场飞
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点
  const top = (x, z, dy = 0.12) => [x, PT + dy, z];
  const cfgAt = (k) => top(CV_X, cfgZ(k)), memAt = (k) => top(MV_X, memZ(k)), sqAt = (k) => top(SV_X, SQZ[k]);
  const prmAt = (i, c) => top({ p: PP_X, s: PS_X, n: PN_X }[c], prmZ(i)), qAt = (k, j) => top(qX(j), k === 'w' ? WQZ : RQZ, 0.19);
  const varAt = (j) => top(VV_X, varZ(j)), stAt = (i) => top(stX(i), STZ, 0.14), lrAt = top(2.5, LHZ);
  const tpAt = (i) => top(TV_X, TPZ[i]), tlAt = (i) => top(tlX(i), TLZ[1]), pbAt = top(6.9, PBZ);
  const dAt = (k) => top(7.05, dZ(k)), dkAt = (k) => top(4.75, dZ(k)), rAt = (k) => top(7.8, rZ(k));
  const manAt = (fx) => [fx + 2.25, PT + 0.9, AZ], inkAt = (x, z = AZ) => top(x, z, 0.1);

  // ── 每一步的底子
  const SQ0 = { bs: '256', ctr: '下一个号：0' }, SQ1 = { bs: '256', ctr: '下一个号：1' };
  const FNI = { fn: ['LLMEngine.__init__', '构造'], fx: 0.6 };
  const BUILT = { cfg: 1, cfgV: { 7: '5', 8: '151645' }, mem: 5, seqc: SQ1, r1: 'down' };     // 构造完
  const ABC = ['A · 1', 'B · 2', 'C · 3'];
  const BUILTG = { ...BUILT, dimBack: 1 };                                                    // generate 那一段：后排调淡
  const GEN = { ...BUILTG, seqc: { bs: '256', ctr: '下一个号：4' }, prm: 1, enc: 3, q: { w: ABC, r: [] } };   // 三条都加进来之后
  const FR0 = { tp: ['0.0', '0.0'], pbar: '0 / 3', dict: [] };
  const FNG = (fx, sub) => ({ fn: ['LLMEngine.generate', sub], fx });
  const FNS = (sub) => ({ fn: ['LLMEngine.step', sub], fx: -0.9 });
  const V1 = { seqs: '[A]（本圈只排 512 个）', isp: 'True', num: '512', tok: '[A 的一个新 token]', out: '[]' };
  const V3 = { seqs: '[A, B, C]', isp: 'False', num: '−3', tok: '[A#2, B#2, C#2]', out: '[]' };
  const V4 = { seqs: '[A, B]', isp: 'False', num: '−2', tok: '[A#3, B#3]', out: '[(2, [B#1, B#2, B#3])]' };
  const V258 = { seqs: '[A]', isp: 'False', num: '−1', tok: '[A#256]', out: '[(1, A 的 256 个)]' };
  const DB = ['2', 'B#1, B#2, B#3', '第 4 圈放入'], DC = ['3', 'C#1 … C#8（8 个）', '第 10 圈放入'], DA = ['1', 'A#1 … A#256（256 个）', '第 258 圈放入'];
  const FR_END = { tp: ['12 ÷ 第 5 圈秒数', '1 ÷ 第 258 圈秒数'], tl: 7, pbar: '3 / 3', dict: [DB, DC, DA] };
  const VB = [-10.6, -7.8, -3.7, 0.35], VFL = [-10.6, -1.15, -3.7, 7.8], VQ = [-10.6, -1.15, 3.9, 3.0];
  const VFM = [-3.5, -1.15, 3.9, 7.8], VFR = [4.1, -1.15, 10.6, 7.8], VFRT = [4.1, -1.15, 10.6, 4.9];

  const steps = [
    { title: '先搭起来，再转圈',
      text: '你写 LLM(路径, tensor_parallel_size=2, max_num_batched_tokens=512)。LLM 就是 LLMEngine，一行没改。这个场景分两段：后排是构造时搭起来的东西（左起：配置、引擎握着的成员、第二个进程），前排是调 generate 时用的（左起：输入和队列、主循环、结果）。过道上的橙色小人是你的进程的主线程，旁边的牌子写着它此刻在哪个函数里。',
      code: ['nanovllm/llm.py', 4, 5],
      state: { zones: 1, fn: ['LLM(路径, …)', '你的代码'], fx: -1.2 },
      notes: [
        { at: top(colX(1), rowZ(0)), title: '后排：构造', text: '第 2–8 步：LLMEngine.__init__ 依次建好这些东西。' },
        { at: top(colX(1), rowZ(1)), title: '前排：generate', text: '第 9–25 步：收下三条请求，转 258 圈，按顺序交回三段文字。最后一步是假设。' },
        { at: manAt(-1.2), title: '橙色小人', text: 'rank 0 进程（你的进程）的主线程：调 LLM(...)、调 generate 的就是它。' },
      ] },
    { title: '只留 Config 的字段',
      text: '构造函数先把 Config 的 11 个字段名收成集合 config_fields，再从你给的关键字参数里只挑名字在集合里的，放进 config_kwargs。本例两项都在，原样留下；名字不在里面的参数会被悄悄丢掉，不报错。',
      code: ['nanovllm/engine/llm_engine.py', 17, 19],
      view: VFL,
      state: { sieve: 1, fn: ['LLMEngine.__init__', '构造'], fx: -8.4 },
      notes: [
        { at: top(-7.15, 2.75), title: '你给的两项', text: '卡数 2 是演示参数（默认 1）；512 也是（默认 16384），调小预算才看得到切块和前缀缓存。' },
        { at: top(-7.15, 4.55), title: 'config_fields', text: 'fields(Config) 的名字：model、max_num_batched_tokens……hf_config、eos，共 11 个。' },
        { at: top(-7.15, 6.95), title: 'config_kwargs', text: '过筛后的字典，下一步原样交给 Config。' },
      ] },
    { title: '建 Config：自检',
      text: 'Config(model, **config_kwargs)（llm_engine.py:20）：给了的用你的值，没给的用默认值。建好后 __post_init__ 自检：模型目录要存在、块大小要是 256 的倍数、卡数在 1–8；再读模型目录里的 config.json 存进 hf_config，把 max_model_len 压到模型支持的长度以内：min(4096, 40960) = 4096。',
      code: ['nanovllm/config.py', 20, 25],
      view: VB,
      state: { cfg: 1, cfgHot: [3], ink: [{ t: ['min(4096, 40960)', '= 4096'], x: -8.4, z: AZ, w: 4.0 }], ...FNI },
      notes: [
        { at: cfgAt(3), title: 'max_model_len = 4096', text: '40960 是 Qwen3-0.6B 的 max_position_embeddings【外部：模型的 config.json】。' },
        { at: cfgAt(7), title: '块数先是 -1', text: '占位：要等 ModelRunner 量完显存才知道能切几块。' },
        { at: cfgAt(8), title: 'eos 也是 -1', text: '等分词器建好再填。' },
      ] },
    { title: '每块 256 个 token',
      text: '把 config 里的块大小抄给 Sequence 类：Sequence.block_size = 256。这是类属性，之后建的每条序列都按它算自己占几块。一块装 256 个 token 的 K/V（模型给每个 token 算出的两组向量，后面的 token 做注意力时要回头读）。类里写的默认值本来就是 256（sequence.py:15），这一行让它跟着配置走。',
      code: ['nanovllm/engine/llm_engine.py', 21, 21],
      view: [-10.6, -3.6, 3.9, 0.35],
      state: { cfg: 1, cfgHot: [6], seqc: SQ0, seqHot: ['bs'], arrows: [['bs', [CV_X + 1.42, PT + 0.35, cfgZ(6)], [SV_X - 1.85, PT + 0.35, SQZ.bs]]], ...FNI },
      notes: [
        { at: cfgAt(6), title: '读这一格', text: 'kvcache_block_size 默认 256，而且必须是 256 的倍数（config.py:17, 22）。' },
        { at: sqAt('bs'), title: '类属性', text: '所有 Sequence 共用一份：一条 767 个 token 的序列占 (767 + 255) // 256 = 3 块。' },
        { at: sqAt('ctr'), title: '另一个类属性', text: '发 seq_id 的计数器，下一个号是 0。第 6 步会看到 0 被谁领走。' },
      ] },
    { title: '起 rank 1 进程',
      text: 'ps、events 先是两个空列表。卡数 2，range(1, 2) 只有 i = 1：建一个 Event（跨进程的开关，用来叫醒对方），用 spawn 方式起一个新的 Python 进程，入口直接就是 ModelRunner(config, 1, event)；启动后把进程和 Event 分别记进 ps、events。蓝色小人是新进程的主线程，它开始跑自己那份 ModelRunner 的构造。',
      code: ['nanovllm/engine/llm_engine.py', 22, 30],
      view: [-3.5, -7.8, 10.6, -4.0],
      state: { cfg: 1, mem: 2, memHot: [0, 1], seqc: SQ0, r1: 'up', r1Hot: 1, ink: [{ t: ['range(1, 2)：卡数是 2', '只有 i = 1，起 1 个进程'], x: 1.2, z: -4.75, w: 5.0 }], ...FNI },
      notes: [
        { at: memAt(0), title: 'ps = [进程 1]', text: '退出时要逐个 join，等它们结束（第 40-41 行）。' },
        { at: memAt(1), title: 'events = [Event 1]', text: '下一步整个交给 rank 0 的 ModelRunner：派活时靠它叫醒 rank 1。' },
        { at: top(6.45, -6.1), title: '不返回的构造', text: 'rank 1 的构造最后进入循环等命令，一直不返回（model_runner.py:45-48）。config 是 pickle 过去的一份副本。' },
      ] },
    { title: '建 ModelRunner',
      text: '在自己的进程里建 rank 0 的 ModelRunner，events 整个交给它。构造里做的事（和 rank 1 入组、装半份模型、预热、切 KV 块、录 CUDA graph）在 ModelRunner 的几个零件里演；这里看它留下的三处变化：self.model_runner 有了；config.num_kvcache_blocks 被就地改成算出的块数 5（本例假设）；预热造的那条假序列领走了序号 0。',
      code: ['nanovllm/engine/llm_engine.py', 31, 31],
      view: [-6.6, -7.1, 3.9, 0.35],
      state: { cfg: 1, cfgV: { 7: '5' }, cfgHot: [7], mem: 3, memHot: [2], seqc: SQ1, seqHot: ['ctr'], r1: 'down', ...FNI },
      notes: [
        { at: memAt(2), title: 'self.model_runner', text: '之后每一圈都通过它把活交给 GPU（第 52 行）。' },
        { at: cfgAt(7), title: '-1 → 5', text: '改的就是这个 config（model_runner.py:113）；下一步建调度器时按它建 5 块。真实值是几百到几千块。' },
        { at: sqAt('ctr'), title: '下一个号：1', text: '预热造了 1 条 512 个 0 的假序列，领走了 0（model_runner.py:97）。所以真请求从 1 开始编号。' },
      ] },
    { title: '分词器和 eos',
      text: '用模型目录里的分词器文件建分词器。只有 rank 0 建：编码、解码文字都在这个进程里做，rank 1 从来不碰文字。再把分词器的结束符号记进 config.eos：Qwen3 的是 <|im_end|>，151645【外部：取决于分词器】。调度器靠它判断一条序列是不是自己说完了。',
      code: ['nanovllm/engine/llm_engine.py', 32, 33],
      view: [-6.6, -5.0, 3.9, 0.35],
      state: { cfg: 1, cfgV: { 7: '5', 8: '151645' }, cfgHot: [8], mem: 4, memHot: [3], seqc: SQ1, r1: 'down', ...FNI },
      notes: [
        { at: memAt(3), title: 'self.tokenizer', text: 'generate 开头用它把文字编成 token 号，结尾再解码回文字（第 45、89 行）。' },
        { at: cfgAt(8), title: 'eos = 151645', text: '本例假设 A、B、C 都没有提前采到它，各自写满 max_tokens。' },
      ] },
    { title: '建调度器，登记退出',
      text: 'Scheduler(config) 从 config 抄走 max_num_batched_tokens、max_num_seqs、块大小、eos，并按 num_kvcache_blocks = 5 建 BlockManager（scheduler.py:10-17）。最后 atexit 登记 self.exit：Python 进程退出时，它叫 rank 1 收工、等它结束（第 37-41 行）。构造到此结束，橙色小人回到你的代码。',
      code: ['nanovllm/engine/llm_engine.py', 34, 35],
      view: [-6.6, -6.6, 3.9, 0.35],
      state: { ...BUILT, cfgHot: [1, 2, 6, 7, 8], memHot: [4], atexit: 1, ...FNI },
      notes: [
        { at: memAt(4), title: 'self.scheduler', text: '里面有等待、运行两个队列（generate 时在左前方出现）和 5 块的 BlockManager。' },
        { at: cfgAt(7), title: '橙色的格子', text: '调度器构造时读走的字段。' },
        { at: inkAt(-4.2), title: 'atexit', text: '不用你手动关：程序结束时自动调 exit。' },
      ] },
    { title: 'generate 收下三条',
      text: '你接着调 llm.generate(prompts, sampling_params)。prompts 是三段已经套好聊天模板的文字；sampling_params 本例传的是列表，每条一份：温度都是 0.6，最多生成 256 / 3 / 8 个 token。要是只传一个，第 67-68 行会把它复制三份。',
      code: ['nanovllm/engine/llm_engine.py', 60, 68],
      view: [-10.6, -1.15, -3.7, 5.9],
      state: { ...BUILTG, prm: 1, ...FNG(-8.4, '你的代码调用') },
      notes: [
        { at: prmAt(0, 'p'), title: '三段文字（示意）', text: 'A、B 开头是同一段 512 个 token 的系统提示 S；C 没有系统提示。' },
        { at: prmAt(1, 's'), title: '一条一份', text: 'SamplingParams 只有 temperature、max_tokens、ignore_eos 三个字段（sampling_params.py:6-8）。B、C 的上限是演示参数。' },
      ] },
    { title: '加入 A：编码、领号',
      text: 'zip 把两个列表一对一配好，逐条 add_request（第 69-70 行）。A 是字符串，先用 self.tokenizer 编码成 767 个 token 号；再建 Sequence：从 Sequence.counter 领号，A 领到 1，状态 WAITING，温度和 max_tokens 抄进序列。最后 scheduler.add 把它接到等待队列末尾。',
      code: ['nanovllm/engine/llm_engine.py', 43, 47],
      view: VFL,
      state: { ...BUILTG, seqc: { bs: '256', ctr: '下一个号：2' }, prm: 1, enc: 1, encHot: [0], q: { w: ['A · 1'], r: [], hot: ['A · 1'] },
        ink: [{ t: ['next(Sequence.counter) → 1', '0 已被预热的假序列领走'], x: -7.15, z: 6.6, w: 6.6 }], ...FNG(-8.4, '你的代码调用') },
      notes: [
        { at: prmAt(0, 'n'), title: '767 个 token', text: '512 个系统提示 + 255 个问题（示意数）。' },
        { at: inkAt(-7.15, 6.6), title: 'seq_id = 1', text: '计数器是类级别的，整个进程共用（sequence.py:16, 19）。' },
        { at: qAt('w', 0), title: '号码牌 = 名字 · seq_id', text: '等待队列 waiting：还没算完提示词的序列排在这里。' },
      ] },
    { title: 'B、C 照此类推',
      text: 'B 编码成 530 个 token，领号 2；C 编码成 10 个，领号 3。三条按加入的先后排在等待队列里：[A, B, C]。generate 只在这里加请求，之后就进循环，不再收新的（最后一步的假设会回到这件事）。',
      code: ['nanovllm/engine/llm_engine.py', 69, 70],
      view: [-10.6, -1.15, -3.7, 6.0],
      state: { ...GEN, encHot: [1, 2], q: { w: ABC, r: [], hot: ['B · 2', 'C · 3'] }, ...FNG(-8.4, '你的代码调用') },
      notes: [
        { at: qAt('w', 2), title: '[A, B, C]', text: 'seq_id 1、2、3 就是加入的先后。' },
        { at: prmAt(2, 'n'), title: 'C 只有 10 个', text: '一句"自我介绍"套上聊天模板。' },
      ] },
    { title: '结果字典、速度、进度条',
      text: 'outputs 是一个空字典：键将是 seq_id，值是那条序列生成的 token 号。两个速度 prefill_throughput、decode_throughput 从 0 开始。第 66 行开的进度条 pbar 也在这里：共 3 条，做完 0 条。',
      code: ['nanovllm/engine/llm_engine.py', 71, 72],
      view: VFR,
      state: { ...GEN, fr: { ...FR0, tpHot: [0, 1], pbarHot: 1, dictRing: 1 }, ...FNG(6.3, '你的代码调用') },
      notes: [
        { at: dAt(1), title: '空字典', text: '只在 generate 里存在，函数返回就没了。' },
        { at: tpAt(0), title: '两个速度', text: '每圈算完更新一个，显示在进度条后面（第 80-83 行）。' },
        { at: pbAt, title: '进度条', text: '每有一条做完就 +1（第 86 行）。' },
      ] },
    { title: '还有活吗：看两个队列',
      text: '第 73 行 while not self.is_finished()：引擎转问调度器（第 57-58 行），调度器看两个队列，等待和运行都空才算做完。现在等待队列里有 3 条，没做完，进第 1 圈。',
      code: ['nanovllm/engine/scheduler.py', 19, 20],
      view: VQ,
      state: { ...GEN, fr: FR0, loop: { n: '第 1 圈', nHot: 1 }, q: { w: ABC, r: [], hot: ['w', 'r'] },
        ink: [{ t: ['等待 3 条、运行 0 条', '→ 还没做完，进第 1 圈'], x: 0.2, z: AZ, w: 5.6 }], ...FNG(-8.4, '主循环') },
      notes: [
        { at: qAt('w', 1), title: '等待队列', text: '还没算完提示词的序列（prefill 没做完）。' },
        { at: top(QT_X, RQZ), title: '运行队列', text: '提示词算完、正在一个一个生成新 token 的序列。现在是空的。' },
        { at: lrAt, title: '第几圈', text: '一圈 = 一次 step()，也就是引擎的第几步。本例一共 258 圈。' },
      ] },
    { title: '第 1 圈：问调度器',
      text: 'step() 第一件事：问调度器这一圈让谁算、算几个。调度器只挑了 A，而且只排它的前 512 个 token：预算就 512，A 的 767 个要切成两圈算，B、C 这一圈排不上（怎么挑的在调度器里演）。is_prefill = True：这一圈是 prefill（把提示词整段过一遍模型），不是一次生成一个 token 的 decode。',
      code: ['nanovllm/engine/llm_engine.py', 49, 50],
      view: VFM,
      state: { ...GEN, fr: FR0, loop: { n: '第 1 圈', st: 0, v: { seqs: V1.seqs, isp: V1.isp }, hot: ['seqs', 'isp'] }, ...FNS('第 1 圈') },
      notes: [
        { at: stAt(0), title: 'scheduler.schedule()', text: '返回这一圈的序列列表和"是不是 prefill"。' },
        { at: varAt(0), title: 'seqs = [A]', text: 'A 没算完，仍留在等待队列排头（scheduler.py:48-52）。' },
        { at: varAt(1), title: 'is_prefill', text: '同一圈里不会既有 prefill 又有 decode（scheduler.py:54-55）。' },
      ] },
    { title: '本圈 token 数：512',
      text: 'num_tokens 记这一圈算了多少：prefill 时把每条序列这一圈排上的 token 数加起来，只有 A 的 512，所以是 512。decode 时记成负的条数（第 3 圈会看到 −3）：正负号就用来分开两种圈。',
      code: ['nanovllm/engine/llm_engine.py', 51, 51],
      view: VFM,
      state: { ...GEN, fr: FR0, loop: { n: '第 1 圈', st: null, v: { seqs: V1.seqs, isp: V1.isp, num: V1.num }, hot: ['isp', 'num'] },
        ink: [{ t: ['is_prefill 为真 → 把排上的 token 数相加', 'A 的 512 → num_tokens = 512'], ...FMINK }], ...FNS('第 1 圈') },
      notes: [
        { at: varAt(2), title: 'num_tokens = 512', text: '这一圈 GPU 要算的 token 总数。' },
        { at: inkAt(FMINK.x, FMINK.z), title: '为什么分正负', text: '回到 generate 后按符号决定更新哪个速度（第 76-79 行）。' },
      ] },
    { title: '交给 GPU 算',
      text: 'self.model_runner.call("run", seqs, True)：rank 0 先把这条命令写进共享内存、叫醒 rank 1，然后自己也跑（rank 1 那边在派活通道里演）。两张卡一起把 A 的 512 个 token 过一遍模型，只有 rank 0 采样，返回一个列表：每条序列一个新 token。',
      code: ['nanovllm/engine/llm_engine.py', 52, 52],
      view: VFM,
      state: { ...GEN, r1: 'up', fr: FR0, loop: { n: '第 1 圈', st: 1, v: { seqs: V1.seqs, isp: V1.isp, num: V1.num, tok: V1.tok }, hot: ['tok'] }, ...FNS('第 1 圈') },
      notes: [
        { at: stAt(1), title: 'call("run")', text: 'rank 0 主线程在这里等 GPU 算完、拿回采样结果（model_runner.py:218）。' },
        { at: varAt(3), title: 'token_ids', text: '接在前 512 个后面猜出来的一个 token。' },
      ] },
    { title: '记账：A 还没算完',
      text: 'scheduler.postprocess 记账：A 这一圈算了 512 个，可它有 767 个，提示词还没算完。刚采的 token 是接在第 512 个后面猜的，不是接在整段提示词后面，不算数，扔掉（scheduler.py:86-87）。A 留在等待队列排头，下一圈接着算剩下的 255 个。',
      code: ['nanovllm/engine/llm_engine.py', 53, 53],
      view: VFM,
      state: { ...GEN, fr: FR0, loop: { n: '第 1 圈', st: 2, v: { seqs: V1.seqs, isp: V1.isp, num: V1.num, tok: V1.tok }, tokGhost: 1 },
        ink: [{ t: ['A 已算 512 个 对 共 767 个', '→ 提示词没算完，这个 token 扔掉'], ...FMINK }], ...FNS('第 1 圈') },
      notes: [
        { at: stAt(2), title: 'postprocess', text: '记账还包括登记写满的 KV 块（见块管理）；序列做完也在这里判。' },
        { at: varAt(3), title: '扔掉', text: '半透明 + 虚线边 = 这个 token 不会进 A 的 token 列表。' },
      ] },
    { title: '没人做完：返回空列表',
      text: 'step() 把这一圈 seqs 里已经结束的序列挑出来，每条给 (seq_id, 生成的 token)。第 1 圈谁都没结束，是空列表。返回 ([], 512)：generate 接到的是 output = []、num_tokens = 512。output 是空的，第 84-86 行的循环一次都不走，字典不动。',
      code: ['nanovllm/engine/llm_engine.py', 54, 55],
      view: VFM,
      state: { ...GEN, fr: FR0, loop: { n: '第 1 圈', st: null, v: V1, hot: ['out', 'num'], tokGhost: 1 }, ...FNS('第 1 圈') },
      notes: [
        { at: varAt(4), title: 'output = []', text: 'step 里这个列表叫 outputs，回到 generate 叫 output（第 75 行）。' },
        { at: varAt(2), title: '一起返回', text: 'num_tokens 原样交回 generate。' },
      ] },
    { title: '记下 prefill 速度',
      text: '回到 generate：num_tokens = 512 > 0，是 prefill 圈，prefill_throughput = 512 ÷ 这一圈花的秒数（现在的 perf_counter() 减去开头的 t）。注意是直接覆盖，不是累加平均：进度条后面显示的是最近那一圈的速度。',
      code: ['nanovllm/engine/llm_engine.py', 76, 77],
      view: VFRT,
      state: { ...GEN, loop: { n: '第 1 圈', st: null, v: V1, tokGhost: 1 }, fr: { tp: ['512 ÷ 第 1 圈秒数', '0.0'], tpHot: [0], tl: 1, tlHot: 0, pbar: '0 / 3', dict: [] },
        ink: [{ t: ['num_tokens = 512 > 0', '→ 这一圈是 prefill'], x: 7.35, z: AZ, w: 6.0 }], ...FNG(0.6, '第 1 圈') },
      notes: [
        { at: tpAt(0), title: '只记最近一圈', text: '下一个 prefill 圈会把它覆盖掉（第 77 行是赋值）。' },
        { at: tlAt(0), title: '记录条', text: '这一条不是变量，只是把每圈的 num_tokens 摆出来给你看。' },
      ] },
    { title: '第 2、3 圈照此类推',
      text: '第 2 圈还是 prefill：A 剩下的 255 个 + B 的 18 个（开头 512 个命中前缀缓存，不用再算）+ C 的 10 个 = 283，prefill_throughput 被覆盖成 283 ÷ 秒数。第 3 圈是 decode：A、B、C 各生成 1 个，num_tokens = −3，走 else 分支，decode_throughput = 3 ÷ 秒数。两圈都没有序列做完，字典还是空的。',
      code: ['nanovllm/engine/llm_engine.py', 76, 79],
      view: VFRT,
      state: { ...GEN, q: { w: [], r: ABC }, loop: { n: '第 3 圈', st: null, v: V3 }, fr: { tp: ['283 ÷ 第 2 圈秒数', '3 ÷ 第 3 圈秒数'], tpHot: [0, 1], tl: 3, tlHot: 2, pbar: '0 / 3', dict: [] },
        ink: [{ t: ['第 3 圈：num_tokens = −3 < 0', '→ decode，速度 = 3 ÷ 秒数'], x: 7.35, z: AZ, w: 6.0 }], ...FNG(0.6, '第 3 圈') },
      notes: [
        { at: tlAt(1), title: '283', text: '255 + 18 + 10。B 只算 18 个，是前缀缓存的功劳（见块管理）。' },
        { at: tlAt(2), title: '−3', text: 'decode 圈记负的条数：3 条各 1 个。' },
        { at: tpAt(1), title: '两个速度分开记', text: 'prefill 一圈算几百个，decode 一圈每条只算 1 个，放一起比没有意义。' },
      ] },
    { title: '第 4 圈：B 做完了',
      text: '第 4 圈 decode：C 被抢占、让出块（在调度器里演），只算 A、B，num_tokens = −2。B 生成了第 3 个 token，等于它的 max_tokens 3，做完了；step 返回 [(2, [B#1, B#2, B#3])]。generate 把它放进字典：outputs[2] = 这 3 个 token，进度条 +1。B 最先做完，但它的键是 2。',
      code: ['nanovllm/engine/llm_engine.py', 84, 86],
      view: [-3.5, 3.4, 10.6, 7.8],
      state: { ...GEN, q: { w: ['C · 3'], r: ['A · 1'] }, loop: { n: '第 4 圈', st: null, v: V4, hot: ['out'] },
        fr: { tp: ['283 ÷ 第 2 圈秒数', '2 ÷ 第 4 圈秒数'], tl: 4, tlHot: 3, pbar: '1 / 3', pbarHot: 1, dict: [DB], dictHot: [0] }, ...FNG(0.6, '第 4 圈') },
      notes: [
        { at: varAt(4), title: '(seq_id, token)', text: 'completion_token_ids：只要生成的部分，不含提示词（sequence.py:51-53）。' },
        { at: dAt(0), title: 'outputs[2]', text: '金色 = 收下了，之后不再变。' },
        { at: pbAt, title: '1 / 3', text: '进度条按做完的条数走。' },
      ] },
    { title: '跳时间：C、A 也做完',
      text: '跳过中间：第 5 圈 C 重新 prefill（12 个），第 6–10 圈 A、C 各生成 1 个；第 10 圈 C 写满 8 个、做完，放进 outputs[3]。之后只剩 A，每圈 1 个；第 258 圈 A 写满 256 个、做完，放进 outputs[1]。字典里的先后就是放进去的先后：2、3、1。',
      code: ['nanovllm/engine/llm_engine.py', 84, 86],
      view: VFR,
      state: { ...GEN, q: { w: [], r: [] }, loop: { n: '第 258 圈', st: null, v: V258 }, fr: { ...FR_END, pbarHot: 1, dictHot: [1, 2] }, banner: 'jump', ...FNG(0.6, '第 258 圈') },
      notes: [
        { at: dAt(1), title: 'outputs[3]', text: 'C 的 8 个 token，第 10 圈收到。' },
        { at: dAt(2), title: 'outputs[1]', text: 'A 的 256 个 token，第 258 圈收到。' },
        { at: tlAt(6), title: '258 圈', text: '1 + 1 + 1 + 1 + 1 + 5 + 248 = 258。' },
      ] },
    { title: '两个队列都空：出循环',
      text: 'A 做完时，调度器把它移出运行队列（scheduler.py:92）。第 73 行再问 is_finished：等待、运行都空了，循环结束，一共转了 258 圈。',
      code: ['nanovllm/engine/scheduler.py', 19, 20],
      view: VQ,
      state: { ...GEN, q: { w: [], r: [], hot: ['w', 'r'] }, loop: { n: '第 258 圈', st: null, v: V258 }, fr: FR_END,
        ink: [{ t: ['等待 0 条、运行 0 条', '→ 做完了，跳出循环'], x: 0.2, z: AZ, w: 5.6 }], ...FNG(-8.4, '出循环') },
      notes: [
        { at: top(QT_X, WQZ), title: '都空了', text: 'is_finished() 返回 True。' },
        { at: lrAt, title: '停在第 258 圈', text: '不会多转一圈空的。' },
      ] },
    { title: '按 seq_id 排好序',
      text: '字典里的先后是做完的先后（2、3、1），可你要的是和 prompts 一一对应。第 88 行把键排序：sorted([2, 3, 1]) = [1, 2, 3]，按这个顺序取值。seq_id 是加入时按先后领的，排完正好是 [A, B, C]。outputs 这个名字从这一行起指向新的列表。第 87 行已经关掉了进度条。',
      code: ['nanovllm/engine/llm_engine.py', 88, 88],
      view: VFR,
      state: { ...GEN, q: { w: [], r: [] }, loop: { n: '第 258 圈', v: V258 },
        fr: { pbar: '3 / 3 · 已关闭', dict: [DB, DC, DA], keysHot: 1, res: ['键 1 · A#1 … A#256', '键 2 · B#1, B#2, B#3', '键 3 · C#1 … C#8'], resHot: 1 },
        ink: [{ t: ['sorted([2, 3, 1])', '= [1, 2, 3]'], x: 7.35, z: AZ, w: 5.0 }], ...FNG(0.6, '收尾') },
      notes: [
        { at: dkAt(0), title: '读出全部的键', text: '橙色 = 这一步读的。' },
        { at: rAt(0), title: '[A, B, C]', text: '完成顺序是 B、C、A，交回的顺序是 A、B、C。' },
        { at: inkAt(7.35), title: '为什么能对上', text: 'seq_id 从 1 起按加入先后发（预热用掉了 0），所以排序 = 你传进来的顺序。' },
      ] },
    { title: '解码成文字，交回',
      text: '每段 token 号用分词器解码成文字，包成 {"text": 文字, "token_ids": token 号}，整个列表交回你的代码：outputs[0] 是 A 的回答，[1] 是 B 的，[2] 是 C 的。旧字典没人再引用了。引擎和 rank 1 进程都还在，可以再调 generate（块管理里那条请求 D 就是这么来的）。',
      code: ['nanovllm/engine/llm_engine.py', 89, 90],
      view: VFR,
      state: { ...GEN, q: { w: [], r: [] }, loop: { n: '第 258 圈', v: V258 },
        fr: { pbar: '3 / 3 · 已关闭', dict: [DB, DC, DA], dictGhost: 1, res: ['{text: A 的回答, token_ids: 256 个}', '{text: B 的回答, token_ids: 3 个}', '{text: C 的回答, token_ids: 8 个}'], resHot: 1 },
        fn: ['返回你的代码', 'generate 结束'], fx: 6.3 },
      notes: [
        { at: rAt(0), title: 'outputs[0]', text: '对应你传进来的第 1 段文字 A。' },
        { at: dAt(1), title: '旧字典', text: '第 88 行之后没人引用，半透明 + 虚线边 = 已经不在了。' },
      ] },
    { title: '假设：跑着时再加 D',
      text: '假设（本例没有这件事）：第 3 圈时你想再加一条 D。generate 自己做不到：它在进循环前就把 prompts 全加完了（第 69-70 行），调用它的线程一直在循环里出不来。另开一个线程去调 add_request？源码里没有任何锁，也没说能不能这样用，按代码看不安全【推断】。add_request 和 step 都是公开方法，自己写循环可以边加边跑【推断：源码没有这样的示例】。',
      code: ['nanovllm/engine/llm_engine.py', 69, 73],
      view: VQ,
      state: { ...GEN, q: { w: [], r: ABC, ghost: 'D · 4' }, loop: { n: '第 3 圈', st: null, v: V3 }, fr: { tp: ['283 ÷ 第 2 圈秒数', '3 ÷ 第 3 圈秒数'], tl: 3, pbar: '0 / 3', dict: [] },
        banner: 'hypo', other: 1, fn: ['LLMEngine.step', '第 3 圈'], fx: 0.95 },
      notes: [
        { at: top(-3.75, AZ), title: '这是假设', text: '虚线框 = 假设。本例是等 generate 返回后，再调一次 generate 加 D。' },
        { at: top(-8.2, AZ), title: '另一个线程', text: '同时去改等待队列、块表，没有锁保护【推断：不安全】。' },
        { at: qAt('w', 0), title: '自己写循环', text: '先 add_request，再反复 step()，中途随时 add_request【推断】。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '搭起引擎，再转 258 圈',
    intro: '这是你调 LLM(…) 和 llm.generate(…) 时，你的进程的主线程在 LLMEngine 里走的两段：先是构造，把配置、第二个进程、ModelRunner、分词器、调度器搭起来；再是 generate 的主循环，每圈问调度器、交给 GPU、记账，一共 258 圈。每圈里调度器、GPU 怎么干活在各自的零件里演，这里只看引擎自己手里的变量。数据是全局示例：两张卡，一步最多算 512 个 token（演示参数，默认 16384）；三条请求 A（767 个 token，最多生成 256 个）、B（530 个，3 个）、C（10 个，8 个），完成顺序 B、C、A。',
    steps, set,
  };
}
