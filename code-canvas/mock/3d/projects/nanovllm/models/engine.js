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
  const stepSilk = (n) => counterOf('s' + n, '第 ' + n + ' 轮', HR * 1.75, HR * 0.72, -HR * 0.2);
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
      text: '没做完就再跑一轮 step：挑人 → 上 GPU 算 → 记账。',
      ref: ['nanovllm/engine/llm_engine.py', 49, 53] },
    { at: [CX + HR * 0.62, yH, CZ - HR * 0.35], title: '第几轮',
      text: '主循环调一次 step() 叫一轮；每轮返回 token 数：prefill 记总数，decode 记负的条数。',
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
    const showCount = (ph === 'loop' || ph === 'ready') && st.step > 0; // 第 1 轮开始之前没有"第 0 轮"，计数台空着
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

// ───────────────────────── 进入内部：引擎怎么搭起来，generate 怎么跑 258 轮 ─────────────────────────
//
// 口径（story.md 第 10 节）：主循环调一次 step() 叫"第 N 轮"；"第 N 步"只指右边的讲解小步骤。
//
// 画面是 2 × 3 的六块台面，中间一条过道。后排是构造（__init__）留下的东西，前排是 generate 用的东西：
//   后左 config（Config 的 11 个字段，按 config.py 的顺序）   后中 self 的五个成员 + Sequence 类的两个属性   后右 rank 1 进程
//   前左 prompts / sampling_params + 调度器的两个队列   前中 主循环：step() 的三站和局部变量
//   前右 generate 的局部变量：t、两个速度、进度条、outputs 字典 → 排序后的列表；外加一行印在台面上的旁注（每轮 num_tokens）
//   过道 函数牌 + 橙色小人（rank 0 主线程此刻在哪个函数里）；墨色结果牌、横幅也放在过道上
//
// 部件 → 源码（nanovllm/engine/llm_engine.py，另注明的除外）
//   前左 kwargs / config_fields / config_kwargs（只在第 2 步）  :18-19
//   后左 config 表                     :20；config.py:8-25（max_model_len :25；num_kvcache_blocks 被 model_runner.py:113 就地改写；eos :33）
//   后中 Sequence.block_size / counter  :21；sequence.py:15-16, 19（预热的假序列用掉 0：model_runner.py:97）
//   后中 ps / events / model_runner / tokenizer / scheduler   :22-34；调度器读走的字段 scheduler.py:10-15
//   后右 进程 1 卡片 + event + 蓝色小人（rank 1 主线程；构造完进入 loop 躺下等：model_runner.py:45-48, 61-74）   :25-30
//   后右 共享内存（第 16 步）model_runner.py:76-89；两卡分工板（第 17 步）model_runner.py:214-220，linear.py:155，embed_head.py:41, 64
//   过道 atexit 牌（只在第 9 步）       :35, 37-41
//   前左 prompts / sampling_params 表、编码后的 token 数   :60-70, 43-47
//   前左 waiting / running 两个队列里的号码牌（名字 · seq_id）   scheduler.py:16-23
//   前中 while 牌 + 第几轮             :73；scheduler.py:19-20
//   前中 三站 schedule / call("run") / postprocess   :50, 52, 53
//   前中 seqs / is_prefill / num_tokens / token_ids / output   :50-55, 75
//   前右 t :74；prefill_throughput / decode_throughput   :72, 76-79
//   前右 旁注：每轮 num_tokens（不是变量，只印在台面上：把 story.md 7.6 的时间线摆出来）
//   前右 pbar :66, 80-83, 86-87；outputs 字典（按放进去的先后排）:71, 84-85 → 从 :88 起 outputs 是排好序的列表 :88-90
//
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；金 = 收进字典、之后不再变的结果；墨色牌 = 比较 / 计算结果，用完就收；
// 深灰白字 = 变量名牌；半透明 + 虚线边 = 已经不存在的东西。过道上零件主色的浅色牌 = 主线程此刻所在的函数。
// 数据：story.md 第 7.1、7.4、7.6 节（2 卡、预算 512、5 块；A/B/C；完成顺序 B → C → A），一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, BLUE = opts.threads.r1, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', DGREY = '#868e96', NAME = '#495057', LBL = '#5c636a';
  const PADC = '#f1f3f5', TRAYC = '#dee2e6', FNC = K.shade(color, 1.65);

  // ── 尺寸
  const W = 21.6, D = 16, FT = 0.12, PT = FT + 0.04, Y = PT + 0.3, AZ = -0.4;   // 地板；台面顶；箭头高度；过道中线
  const COLS = [[-10.6, -3.7], [-3.5, 3.9], [4.1, 10.6]], ROWS = [[-7.8, -1.25], [0.45, 7.8]];
  const colX = (c) => (COLS[c][0] + COLS[c][1]) / 2, rowZ = (r) => (ROWS[r][0] + ROWS[r][1]) / 2;
  const cfgZ = (k) => -6.88 + 0.53 * k, CN_X = -8.55, CV_X = -5.15;                    // 后左 config（11 行）
  const memZ = (k) => -6.7 + 0.72 * k, MN_X = -2.2, MV_X = 1.5;                        // 后中 self 的成员
  const SQZ = { bs: -2.4, ctr: -1.75 }, SN_X = -1.85, SV_X = 1.85;                      // 后中 Sequence 类
  const EVZ = -4.6, MAN1 = [9.75, -5.9], SHZ = -3.4;   // 后右
  const PNZ = { h: 1.0, r0: 1.95, r1: 3.05, j: 4.45 };   // 前右：两卡分工板（只在第 17 步，那时这块台面还空着）
  const WQZ = 1.6, RQZ = 2.4, QN_X = -9.15, QT_X = -5.75, qX = (j) => -7.05 + 1.25 * j; // 前左 两个队列
  const PHZ = 3.3, prmZ = (i) => 4.0 + 0.7 * i, PP_X = -9.05, PS_X = -6.25, PN_X = -4.35, SLZ = 6.05;
  const LHZ = 1.6, STZ = 2.65, stX = (i) => -2.35 + 2.55 * i, varZ = (k) => 3.75 + 0.65 * k, VN_X = -2.3, VV_X = 1.3;   // 前中
  const FMINK = { x: 0.2, z: 7.2, w: 7.2, d: 1.0 };
  const TTZ = 0.98, TPZ = [1.6, 2.2], TN_X = 5.9, TV_X = 9.15, TLHZ = 2.75, TLZ = [3.3, 3.9], PBZ = 4.6, DHZ = 5.3, dZ = (k) => 5.95 + 0.62 * k;   // 前右
  const RHZ = 1.55, rZ = (k) => 2.3 + 0.7 * k;
  const TLW = [0.6, 0.6, 0.6, 0.6, 0.6, 0.85, 1.2];
  const tlX = (i) => { let x = 5.25; for (let k = 0; k < i; k++) x += TLW[k] + 0.03; return x + TLW[i] / 2; };

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线框：短条围成的框，平躺，原点在框心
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
  const label = (t, w, d = 0.45) => K.silk(t, w, d, { ink: LBL });
  // 套环：垫在一格下面、四边露出来的一块薄板。userData.tint = 要改色的那块
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  // 实线框：四根细条，平躺，原点在框心
  function frame(w, d, col, t = 0.05) {
    const g = new THREE.Group();
    g.add(K.at(K.box(w, 0.04, t, col, 0.02, { edges: false }), 0, 0, -d / 2), K.at(K.box(w, 0.04, t, col, 0.02, { edges: false }), 0, 0, d / 2));
    g.add(K.at(K.box(t, 0.04, d, col, 0.02, { edges: false }), -w / 2, 0, 0), K.at(K.box(t, 0.04, d, col, 0.02, { edges: false }), w / 2, 0, 0));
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
  // 线程小人：站着 = 在跑，躺下 = 睡着等待
  function person(col, o = {}) {
    const g = new THREE.Group(), body = new THREE.Group();
    body.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    body.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    if (o.lie) { body.rotation.z = Math.PI / 2; body.position.set(0.55, 0.3, 0); }
    g.add(body);
    return g;
  }

  // ── 常驻：地板、六块台面
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const [x0, x1] of COLS) for (const [z0, z1] of ROWS) {
    put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  }

  // ── 数据（story.md 第 7 节）。config 的 11 行按 config.py:8-18 的顺序
  const CFG_ROWS = [['model', 'Qwen3-0.6B 目录'], ['max_num_batched_tokens', '512'], ['max_num_seqs', '512'], ['max_model_len', '4096'],
    ['gpu_memory_utilization', '0.9'], ['tensor_parallel_size', '2'], ['enforce_eager', 'False'], ['hf_config', 'config.json 的内容'],
    ['eos', '-1'], ['kvcache_block_size', '256'], ['num_kvcache_blocks', '-1']];
  const C = { model: 0, budget: 1, nseqs: 2, mlen: 3, util: 4, tp: 5, eager: 6, hf: 7, eos: 8, bs: 9, nb: 10 };
  const MEM = [['ps', '[进程 1]'], ['events', '[Event 1]'], ['model_runner', 'ModelRunner（rank 0）'], ['tokenizer', 'Qwen3 的分词器'], ['scheduler', 'Scheduler（5 个 KV 块）']];
  const PRM = [['A · S + 报修问题', '0.6 · 最多 256', '767'], ['B · S + 问保修', '0.6 · 最多 3', '530'], ['C · 自我介绍', '0.6 · 最多 8', '10']];
  const VARS = [['seqs', 'seqs'], ['isp', 'is_prefill'], ['num', 'num_tokens'], ['tok', 'token_ids'], ['out', 'output']];
  const STN = [['schedule()', '问调度器挑谁'], ['call("run")', '交给 GPU 算'], ['postprocess()', '记账']];
  const TL = [['1', '512'], ['2', '283'], ['3', '−3'], ['4', '−2'], ['5', '12'], ['6–10', '各 −2'], ['11–258', '各 −1']];
  const ZONES = [[0, 0, 'config', '卡数 · 预算 · 块大小'], [1, 0, 'self 的成员', '进程 · 分词器 · 调度器'], [2, 0, 'rank 1 进程', '构造时起的第二个进程'],
    [0, 1, 'generate 的输入', '三条请求 · 两个队列'], [1, 1, '主循环', '每轮调一次 step()'], [2, 1, '结果', '收齐 · 排序 · 交回']];

  // ── 状态 → 画面。所有会变的东西都是"条目"：按名字建一次，之后只改显隐和位置（和颜色）
  // 状态字段（都可省）：
  //   zones                   第 1 步的六块大字（只讲布局）
  //   fn [两行], fx           过道上的函数牌（中心 x）+ 橙色小人（牌子右边）
  //   sieve                   第 2 步的过筛：kwargs → config_fields → config_kwargs
  //   cfg, cfgV {行: 值}, cfgHot [行]        config 表；cfgV 覆盖某几行的值
  //   mem n, memHot [行]     self 的前 n 个成员      seqc { bs, ctr }, seqHot ['bs' | 'ctr']   Sequence 类的两个属性
  //   r1 'up' | 'down', r1Hot 1（卡片和 event）| 'ev'（只 event）  rank 1 进程      atexit  过道上的登记牌
  //   shm                     共享内存里的命令（第 16 步）      split   两卡分工板（第 17 步）
  //   q { w: [号码牌], r: [号码牌], hot: ['w' | 'r' | 号码牌] }   两个队列
  //   prm, enc n, encHot [行]  prompts / sampling_params 表；前 n 条已编码
  //   loop { n: 第几轮, nHot, st: 站（undefined = 不画三站，null = 都不亮）, v: { seqs, isp, num, tok, out }, hot: [变量], tokGhost }
  //   fr { t, tHot, tp: [两个速度], tpHot, tl: 旁注格数, tlHot, pbar, pbarHot, dict: [[键, 值, 何时]…], dictHot, dictGhost, keysHot, res: [...], resHot }
  //   ink [{ t: [两行], x, z, w, d }]   墨色结果牌      arrows [[名, a, b]]   橙色箭头      banner 'jump'
  function build(s, want0) {
    let want = want0;
    const wb = s.dimBack ? (k, m, p, c) => want0(k, m, p, c, 0.3) : want0;   // 后排（构造那一段）的条目
    if (s.zones) ZONES.forEach(([c, r, t, sub]) => want('zone' + c + r, () => K.silk(t, COLS[c][1] - COLS[c][0] - 0.8, 2.2, { sub, ink: NAME }), [colX(c), PT + 0.012, rowZ(r)]));
    if (s.fn) {
      const fw = s.fw || 3.6;
      want(`fn|${s.fn.join('|')}|${fw}`, () => plate(s.fn, fw, s.fd || 1.15, FNC), [s.fx, PT, AZ]);
      want('man', () => person(CALL), [s.fx + fw / 2 + 0.45, PT, AZ]);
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
      want('cfgN', () => plate('config', 1.7, 0.5, NAME), [-9.7, PT, -7.45]);
      want('cfgT', () => label('Config 对象 · 构造函数里的局部变量', 4.9, 0.45), [-6.2, PT + 0.012, -7.45]);
      const hot = new Set(s.cfgHot || []), ov = s.cfgV || {};
      CFG_ROWS.forEach(([n, v], k) => {
        const val = ov[k] ?? v, h = hot.has(k);
        want('cfgn' + k, () => cell(n, 3.9, LGREY, 0.46), [CN_X, PT, cfgZ(k)]);
        want(`cfgv${k}|${val}|${h ? 1 : 0}`, () => cell(val, 2.75, h ? CALL : PAPER, 0.46), [CV_X, PT, cfgZ(k)]);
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
      const hc = s.r1Hot === 1 ? 1 : 0, he = s.r1Hot ? 1 : 0;
      want('r1T', () => label('rank 1 进程 · spawn 起的第二个进程', 6.2, 0.5), [7.35, PT + 0.012, -7.4]);
      want('r1card|' + hc, () => plate(['进程 1', '入口 ModelRunner', '(config, 1, event)'], 4.6, 1.9, hc ? CALL : PAPER), [6.45, PT, -6.1]);
      want('r1evN', () => plate('event', 1.4, 0.6, NAME), [4.9, PT, EVZ]);
      want('r1evV|' + he, () => cell('Event 1', 3.1, he ? CALL : PAPER), [7.25, PT, EVZ]);
      want('r1man|' + s.r1, () => person(BLUE, { lie: s.r1 === 'down' }), [MAN1[0], PT, MAN1[1]]);
    }
    want = want0;
    // 后右：共享内存里的命令（rank 0 写、rank 1 读）
    if (s.shm) {
      want('shmT', () => label('共享内存 · 两个进程都看得见（1 MiB）', 5.6, 0.45), [7.35, PT + 0.012, SHZ + 0.62]);
      want('shmN', () => plate('shm', 1.3, 0.6, NAME), [4.85, PT, SHZ]);
      want('shmV', () => cell("['run', [A], True] 的字节", 4.85, CALL), [8.05, PT, SHZ]);
    }
    // 后右：两卡分工板
    if (s.split) {
      want('pnT', () => label('run(seqs, True)：两个进程各跑一遍', 6.2, 0.45), [7.35, PT + 0.012, PNZ.h]);
      [['r0', ['rank 0', 'GPU 0'], ['采样 →', '1 个 token'], CALL], ['r1', ['rank 1', 'GPU 1'], ['不采样 →', 'None'], PAPER]].forEach(([k, n, out, oc]) => {
        want('pn' + k, () => plate(n, 1.6, 0.9, LGREY), [5.05, PT, PNZ[k]]);
        want('pm' + k, () => cell(['同样的 512 个 token', '× 自己那半份权重'], 2.8, PAPER, 0.9), [7.35, PT, PNZ[k]]);
        want('po' + k, () => cell(out, 1.75, oc, 0.9), [9.65, PT, PNZ[k]]);
      });
      want('pj', () => cell(['每层注意力、MLP 算完各 all_reduce：两卡结果相加', '最后打分各算半张，gather 到 rank 0 拼接'], 6.35, LGREY, 1.2), [7.35, PT, PNZ.j]);
    }
    if (s.atexit) want('atexit', () => plate(['atexit.register(self.exit)', '进程退出时叫 rank 1 收工'], 4.6, 1.1, CALL), [-4.2, PT, AZ]);
    // 前左：两个队列
    if (s.q) {
      const hot = new Set(s.q.hot || []);
      [['w', 'scheduler.waiting', WQZ], ['r', 'scheduler.running', RQZ]].forEach(([k, n, z]) => {
        want('qn' + k, () => plate(n, 2.8, 0.6, NAME), [QN_X, PT, z]);
        if (hot.has(k)) want('qring' + k, () => ring(4.15, 0.9, 0.03), [QT_X, PT, z], CALL);
        want('qt' + k, () => noShadow(K.box(3.95, 0.05, 0.74, TRAYC, 0.08)), [QT_X, PT, z]);
        (s.q[k] || []).forEach((lb, j) => want(`chip|${lb}|${hot.has(lb) ? 1 : 0}`, () => plate(lb, 1.15, 0.6, hot.has(lb) ? CALL : PAPER, { h: 0.12 }), [qX(j), PT + 0.05, z]));
      });
    }
    // 前左：prompts / sampling_params
    if (s.prm) {
      want('prmN', () => plate('prompts', 3.0, 0.55, NAME), [PP_X, PT, PHZ]);
      want('spN', () => plate('sampling_params', 2.5, 0.55, NAME), [PS_X, PT, PHZ]);
      want('encN', () => label('编码后', 1.3), [PN_X, PT + 0.012, PHZ]);
      want('sLbl', () => label('S = A、B 开头共用的系统提示，512 个 token', 6.6, 0.42), [-7.15, PT + 0.012, SLZ]);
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
      if (F.t) {
        want('ttn', () => plate('t', 3.4, 0.5, NAME), [TN_X, PT, TTZ]);
        want(`ttv|${F.t}|${F.tHot ? 1 : 0}`, () => cell(F.t, 2.95, F.tHot ? CALL : PAPER, 0.5), [TV_X, PT, TTZ]);
      }
      if (F.tp) ['prefill_throughput', 'decode_throughput'].forEach((n, i) => {
        const h = (F.tpHot || []).includes(i);
        want('tpn' + i, () => plate(n, 3.4, 0.56, NAME), [TN_X, PT, TPZ[i]]);
        want(`tpv${i}|${F.tp[i]}|${h ? 1 : 0}`, () => cell(F.tp[i], 2.95, h ? CALL : PAPER, 0.56), [TV_X, PT, TPZ[i]]);
      });
      // 旁注：只印在台面上的字，没有底板——它不是变量
      if (F.tl) {
        want('tlh', () => K.silk('旁注：每轮的 num_tokens，不是变量', 5.6, 0.38, { ink: LBL }), [7.35, PT + 0.012, TLHZ]);
        want('tlf', () => frame(6.3, 1.7, DGREY), [7.4, PT + 0.01, 3.4]);
        want('tlk0', () => K.silk('轮', 0.7, 0.45, { ink: LBL }), [4.75, PT + 0.012, TLZ[0]]);
        want('tlk1', () => K.silk('个数', 0.7, 0.5, { ink: LBL }), [4.75, PT + 0.012, TLZ[1]]);
        TL.slice(0, F.tl).forEach(([r, v], i) => {
          const h = F.tlHot === i;
          want('tlr' + i, () => K.silk(r, TLW[i], 0.45, { ink: LBL }), [tlX(i), PT + 0.012, TLZ[0]]);
          want(`tlv${i}|${h ? 1 : 0}`, () => K.silk(v, TLW[i], 0.6, { ink: h ? CALL : INK }), [tlX(i), PT + 0.012, TLZ[1]]);
        });
      }
      if (F.pbar) {
        want('pbn', () => plate('pbar', 1.3, 0.56, NAME), [4.85, PT, PBZ]);
        want(`pbv|${F.pbar}|${F.pbarHot ? 1 : 0}`, () => cell(F.pbar, 2.6, F.pbarHot ? CALL : PAPER, 0.56), [6.9, PT, PBZ]);
      }
      if (F.dict) {
        const dg = F.dictGhost ? 1 : 0;
        want('dn|' + dg, () => (dg ? ghost('outputs（旧字典）', 2.6, 0.56) : plate('outputs', 1.6, 0.56, NAME)), [dg ? 5.45 : 4.95, PT, DHZ]);
        want('dt', () => label('键 = seq_id，按放入先后', 3.7, 0.5), [8.75, PT + 0.012, DHZ]);
        F.dict.forEach(([key, val, tag], k) => {
          const z = dZ(k), kh = F.keysHot ? 1 : 0;
          if ((F.dictHot || []).includes(k)) want('dvring' + k, () => ring(3.6, 0.74), [7.05, PT, z], CALL);
          want(`dk${k}|${key}|${kh}|${dg}`, () => (dg ? ghost('键 ' + key, 1.0, 0.56) : cell('键 ' + key, 1.0, kh ? CALL : PAPER, 0.56)), [4.75, PT, z]);
          want(`dv${k}|${val}|${dg}`, () => (dg ? ghost(val, 3.4, 0.56) : goldP(val, 3.4, 0.56)), [7.05, PT, z]);
          want(`dw${k}|${tag}|${dg}`, () => (dg ? ghost(tag, 1.7, 0.56) : cell(tag, 1.7, LGREY, 0.56)), [9.7, PT, z]);
        });
      }
      if (F.res) {
        want('rn', () => plate('outputs（从 :88 起是列表）', 4.4, 0.56, NAME), [6.35, PT, RHZ]);
        F.res.forEach((v, k) => {
          if (F.resHot) want('rring' + k, () => ring(5.5, 0.74), [7.8, PT, rZ(k)], CALL);
          want('ri' + k, () => cell('[' + k + ']', 0.9, LGREY, 0.56), [4.65, PT, rZ(k)]);
          want('rv' + k + '|' + v, () => goldP(v, 5.3, 0.56), [7.8, PT, rZ(k)]);
        });
      }
    }
    (s.ink || []).forEach((p, i) => want('ink' + i + '|' + p.t.join('|'), () => plate(p.t, p.w || 4.6, p.d || 1.1, INK), [p.x, PT, p.z]));
    (s.arrows || []).forEach(([k, a, b]) => arr(want, 'arr' + k, a, b, CALL));
    if (s.banner === 'jump') {
      want('ban|jump', () => {
        const g = new THREE.Group();
        g.add(K.box(6.3, 0.06, 1.3, INK, 0.08));
        g.add(K.at(plate(['跳时间：第 5 轮 → 第 258 轮', 'C 第 10 轮做完，A 第 258 轮做完'], 6.15, 1.15, PAPER, { h: 0.06 }), 0, 0.06, 0));
        return noShadow(g);
      }, [7.35, PT, AZ]);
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
  const ttAt = top(TV_X, TTZ), tpAt = (i) => top(TV_X, TPZ[i]), tlAt = (i) => top(tlX(i), TLZ[1], 0.03), pbAt = top(6.9, PBZ);
  const dAt = (k) => top(7.05, dZ(k)), dkAt = (k) => top(4.75, dZ(k)), rAt = (k) => top(7.8, rZ(k));
  const manAt = (fx) => [fx + 2.25, PT + 0.9, AZ], inkAt = (x, z = AZ) => top(x, z, 0.1);

  // ── 每一步的底子
  const SQ0 = { bs: '256', ctr: '下一个号：0' }, SQ1 = { bs: '256', ctr: '下一个号：1' };
  const FNI = { fn: ['LLMEngine.__init__', '构造'], fx: 0.6 };
  const BUILT = { cfg: 1, cfgV: { [C.nb]: '5', [C.eos]: '151645' }, mem: 5, seqc: SQ1, r1: 'down' };     // 构造完
  const ABC = ['A · 1', 'B · 2', 'C · 3'];
  const BUILTG = { ...BUILT, dimBack: 1 };                                                    // generate 那一段：后排调淡
  const GEN = { ...BUILTG, seqc: { bs: '256', ctr: '下一个号：4' }, prm: 1, enc: 3, q: { w: ABC, r: [] } };   // 三条都加进来之后
  const FNG = (fx, sub) => ({ fn: ['LLMEngine.generate', sub], fx });
  const FNS = (sub) => ({ fn: ['LLMEngine.step', sub], fx: -0.9 });
  const V1 = { seqs: '[A]（本轮只排 512 个）', isp: 'True', num: '512', tok: '[A 的一个新 token]', out: '[]' };
  const V3 = { seqs: '[A, B, C]', isp: 'False', num: '−3', tok: '[A#2, B#2, C#2]', out: '[]' };
  const V4 = { seqs: '[A, B]', isp: 'False', num: '−2', tok: '[A#3, B#3]', out: '[(2, [B#1, B#2, B#3])]' };
  const V258 = { seqs: '[A]', isp: 'False', num: '−1', tok: '[A#256]', out: '[(1, A 的 256 个)]' };
  const DB = ['2', 'B#1, B#2, B#3', '第 4 轮放入'], DC = ['3', 'C#1 … C#8（8 个）', '第 10 轮放入'], DA = ['1', 'A#1 … A#256（256 个）', '第 258 轮放入'];
  const TP23 = ['283 ÷ 第 2 轮秒数', '3 ÷ 第 3 轮秒数'];
  const FR_END = { tp: ['12 ÷ 第 5 轮秒数', '1 ÷ 第 258 轮秒数'], tl: 7, pbar: '3 / 3', dict: [DB, DC, DA] };
  const VB = [-10.6, -7.8, -3.7, 0.35], VFL = [-10.6, -1.15, -3.7, 7.8], VQ = [-10.6, -1.15, 3.9, 3.0];
  const VFM = [-3.5, -1.15, 3.9, 7.8], VFR = [4.1, -1.15, 10.6, 7.8], VFRT = [4.1, -1.15, 10.6, 5.0];
  const R1 = { ...GEN, dimBack: 0 };                                                           // 派活那两步：后排不调淡

  const steps = [
    { title: '先搭起来，再一轮轮跑',
      text: '你写 LLM(路径, tensor_parallel_size=2, max_num_batched_tokens=512)。LLM 就是 LLMEngine，一行没改（llm.py:4-5）。场景分两段：后排是构造时搭起来的东西（左起：配置、引擎握着的成员、第二个进程），前排是调 generate 时用的（左起：输入和队列、主循环、结果）。过道上的橙色小人是你的进程的主线程，旁边的牌子写着它此刻在哪个函数里。',
      code: ['nanovllm/llm.py', 4, 5],
      state: { zones: 1, fn: ['LLM(…)'], fx: -1.2, fw: 4.0, fd: 1.5 },
      notes: [
        { at: top(colX(1), rowZ(0)), title: '后排：构造', text: '第 2–9 步：LLMEngine.__init__ 依次建好这些东西。' },
        { at: top(colX(1), rowZ(1)), title: '前排：generate', text: '第 10–26 步：收下三条请求，主循环跑 258 轮，按顺序交回三段文字。' },
        { at: manAt(-1.0), title: '橙色小人', text: 'rank 0 进程（你的进程）的主线程：调 LLM(...)、调 generate 的就是它。旁边的牌子 = 它此刻在哪个函数里，现在是你的代码在调 LLM(…)。' },
      ] },
    { title: '只留 Config 的字段',
      text: '构造函数先把 Config 的 11 个字段名收成集合 config_fields，再从你给的关键字参数里只挑名字在集合里的，放进 config_kwargs。本例两项都在，原样留下；名字不在里面的参数会被悄悄丢掉，不报错。',
      code: ['nanovllm/engine/llm_engine.py', 17, 19],
      view: VFL,
      state: { sieve: 1, fn: ['LLMEngine.__init__', '构造'], fx: -8.4 },
      notes: [
        { at: top(-7.15, 2.75), title: '你给的两项', text: '都是【演示参数】：卡数 2（默认 1）；预算 512（默认 16384），调小才看得到 A 分两轮算；块足够多时，也只有这样 B 才借得到 A 的前缀。' },
        { at: top(-7.15, 4.55), title: 'config_fields', text: 'fields(Config) 的名字：model、max_num_batched_tokens……kvcache_block_size、num_kvcache_blocks，共 11 个（config.py:8-18）。' },
        { at: top(-7.15, 6.95), title: 'config_kwargs', text: '过筛后的字典，下一步原样交给 Config。' },
      ] },
    { title: '建 Config：自检',
      text: 'Config(model, **config_kwargs)（llm_engine.py:20）：给了的用你的值，没给的用默认值。建好后 __post_init__ 自检：模型目录要存在、块大小要是 256 的倍数、卡数在 1–8；再读模型目录里的 config.json 存进 hf_config，把 max_model_len 压到模型支持的长度以内：min(4096, 40960) = 4096。',
      code: ['nanovllm/config.py', 20, 25],
      view: VB,
      state: { cfg: 1, cfgHot: [C.mlen, C.hf], ink: [{ t: ['min(4096, 40960)', '= 4096'], x: -8.4, z: AZ, w: 4.0 }], ...FNI },
      notes: [
        { at: cfgAt(C.mlen), title: 'max_model_len = 4096', text: '40960 是 Qwen3-0.6B 的 max_position_embeddings【外部：不在本仓库，来自模型的 config.json】。' },
        { at: cfgAt(C.hf), title: 'hf_config', text: '模型目录里 config.json 的内容（层数、头数……）。之后建模型、定精度都读它。' },
        { at: cfgAt(C.nb), title: '两个占位 -1', text: 'num_kvcache_blocks 要等 ModelRunner 量完显存才知道；上面三行的 eos 要等分词器。' },
      ] },
    { title: '每块 256 个 token',
      text: '把 config 里的块大小抄给 Sequence 类：Sequence.block_size = 256。这是类属性，之后建的每条序列都按它算自己占几块。一块装 256 个 token 的 K/V（模型给每个 token 算出的两组向量，后面的 token 做注意力时要回头读）。类里写的默认值本来就是 256（sequence.py:15），这一行让它跟着配置走。',
      code: ['nanovllm/engine/llm_engine.py', 21, 21],
      view: [-10.6, -3.6, 3.9, 0.35],
      state: { cfg: 1, cfgHot: [C.bs], seqc: SQ0, seqHot: ['bs'], ...FNI },
      notes: [
        { at: cfgAt(C.bs), title: '读这一格', text: 'kvcache_block_size 默认 256，而且必须是 256 的倍数（config.py:17, 22）。' },
        { at: sqAt('bs'), title: '类属性', text: '所有 Sequence 共用一份：一条 767 个 token 的序列占 (767 + 255) // 256 = 3 块。' },
        { at: sqAt('ctr'), title: '另一个类属性', text: '发 seq_id 的计数器，下一个号是 0。第 6 步会看到 0 被谁领走。' },
      ] },
    { title: '起 rank 1 进程',
      text: 'ps、events 先是两个空列表。卡数 2，range(1, 2) 只有 i = 1：建一个 Event（跨进程的开关，用来叫醒对方），用 spawn 方式起一个新的 Python 进程，入口直接就是 ModelRunner(config, 1, event)；启动后把进程和 Event 分别记进 ps、events。蓝色小人是新进程的主线程，它开始跑自己那份 ModelRunner 的构造。',
      code: ['nanovllm/engine/llm_engine.py', 22, 30],
      view: [-3.5, -7.8, 10.6, -4.0],
      state: { cfg: 1, mem: 2, memHot: [0, 1], seqc: SQ0, r1: 'up', r1Hot: 1, ink: [{ t: ['range(1, 2)：卡数是 2', '只有 i = 1，起 1 个进程'], x: 1.2, z: -4.75, w: 5.0 }], ...FNI },
      notes: [
        { at: memAt(0), title: 'ps = [进程 1]', text: '退出时要逐个 join，等它们结束（llm_engine.py:40-41）。' },
        { at: memAt(1), title: 'events = [Event 1]', text: '下一步整个交给 rank 0 的 ModelRunner：派活时靠它叫醒 rank 1。' },
        { at: top(6.45, -6.1), title: '构造的最后在等命令', text: 'rank 1 的构造最后进入循环等命令，直到收到 exit 才返回（model_runner.py:45-48, 61-66）。config 是 pickle 过去的一份副本。' },
      ] },
    { title: '建 ModelRunner',
      text: '在自己的进程里建 rank 0 的 ModelRunner，events 整个交给它。它的构造和 rank 1 做的一样（在 ModelRunner 的几个零件里演）：加入两卡的通信组；装权重——线性层和词表每卡只装一半（"半份模型"），归一化层的小向量每卡一份完整的；预热——拿一条 512 个 0 的假序列跑一遍，量出计算时最多占多少显存；把剩下的显存切成 KV 块；录 CUDA graph。这里只看它留下的三处变化。',
      code: ['nanovllm/engine/llm_engine.py', 31, 31],
      view: [-6.6, -7.1, 3.9, 0.35],
      state: { cfg: 1, cfgV: { [C.nb]: '5' }, cfgHot: [C.nb], mem: 3, memHot: [2], seqc: SQ1, seqHot: ['ctr'], r1: 'down', ...FNI },
      notes: [
        { at: memAt(2), title: 'self.model_runner', text: '之后每一轮都通过它把活交给 GPU（llm_engine.py:52）。rank 1 也过了同一道 barrier，接着挂上共享内存、进 loop 等命令（model_runner.py:46-48），它的构造函数要到收到 exit 才返回。蓝色小人躺下。' },
        { at: cfgAt(C.nb), title: '-1 → 5', text: '改的就是这个 config（model_runner.py:113）；第 8 步建调度器时按它建 5 块。5 是本例【假设】：真实块数由显存算出，常是几百到几千块【推断：源码没写，按代码和显卡推的】。' },
        { at: sqAt('ctr'), title: '下一个号：1', text: '预热造了 1 条 512 个 0 的假序列，领走了 0（model_runner.py:97）。所以真请求从 1 开始编号。' },
      ] },
    { title: '分词器和 eos',
      text: '用模型目录里的分词器文件建分词器。只有 rank 0 建：编码、解码文字都在这个进程里做，rank 1 从来不碰文字。再把分词器的结束符号记进 config.eos：Qwen3 的是 <|im_end|>，151645【外部：取决于分词器】。调度器靠它判断一条序列是不是自己说完了。',
      code: ['nanovllm/engine/llm_engine.py', 32, 33],
      view: [-6.6, -5.0, 3.9, 0.35],
      state: { cfg: 1, cfgV: { [C.nb]: '5', [C.eos]: '151645' }, cfgHot: [C.eos], mem: 4, memHot: [3], seqc: SQ1, r1: 'down', ...FNI },
      notes: [
        { at: memAt(3), title: 'self.tokenizer', text: 'generate 开头用它把文字编成 token 号，结尾再解码回文字（llm_engine.py:45, 89）。' },
        { at: cfgAt(C.eos), title: 'eos = 151645', text: '本例【假设】A、B、C 都没有提前采到它，各自写满 max_tokens。' },
      ] },
    { title: '建调度器：抄走 5 项',
      text: 'Scheduler(config) 从 config 抄走四个数：一轮最多排多少 token（512）、最多几条序列（512）、eos、块大小 256；再按 num_kvcache_blocks = 5 建 BlockManager，并建好等待、运行两个空队列（scheduler.py:10-17）。橙色的五格就是它读走的。',
      code: ['nanovllm/engine/scheduler.py', 10, 17],
      view: [-6.6, -7.0, 3.9, -1.0],
      state: { ...BUILT, cfgHot: [C.budget, C.nseqs, C.eos, C.bs, C.nb], memHot: [4], ...FNI },
      notes: [
        { at: memAt(4), title: 'self.scheduler', text: '里面有等待、运行两个队列（generate 时在左前方出现）和管 5 个 KV 块的 BlockManager。' },
        { at: cfgAt(C.budget), title: '预算 512', text: '只管 prefill：一轮里 prefill 排上的 token（提示词，或被抢占后重新 prefill 的）加起来不超过它（scheduler.py:32）。' },
        { at: cfgAt(C.nb), title: '5 块', text: 'BlockManager 按这个数建 5 个空块（块管理零件里演）。' },
      ] },
    { title: '登记退出时收工',
      text: '构造的最后一行：atexit.register(self.exit)。Python 进程退出时会自动调 exit：通过 call("exit") 叫 rank 1 收工，再 join 等它结束（llm_engine.py:37-41）。构造到此结束，橙色小人回到你的代码。',
      code: ['nanovllm/engine/llm_engine.py', 35, 41],
      view: [-6.8, -4.4, 4.0, 0.6],
      state: { ...BUILT, atexit: 1, ...FNI },
      notes: [
        { at: inkAt(-4.2), title: 'atexit', text: '不用你手动关：程序结束时自动调 exit。' },
        { at: memAt(4), title: '构造完', text: 'self 的五个成员都齐了；后排之后不再变，generate 那一段会调淡。' },
      ] },
    { title: 'generate 收下三条',
      text: '你接着调 llm.generate(prompts, sampling_params)。prompts 是三段已经套好聊天模板的文字；sampling_params 本例传的是列表，每条一份：温度都是 0.6，最多生成 256 / 3 / 8 个 token。要是只传一个，llm_engine.py:67-68 会把它复制三份。',
      code: ['nanovllm/engine/llm_engine.py', 60, 68],
      view: [-10.6, -1.15, -3.7, 6.4],
      state: { ...BUILTG, prm: 1, ...FNG(-8.4, '你的代码调用') },
      notes: [
        { at: prmAt(0, 'p'), title: '三段文字（示意）', text: 'A、B 开头是同一段 512 个 token 的系统提示 S【假设】；A 接着问一个洗衣机报修的长问题，B 问保修期；C 没有系统提示。' },
        { at: prmAt(1, 's'), title: '一条一份', text: 'SamplingParams 只有 temperature、max_tokens、ignore_eos 三个字段（sampling_params.py:6-8）。B 的 3、C 的 8 是【演示参数】。' },
      ] },
    { title: '加入 A：编码、领号',
      text: 'zip 把两个列表一对一配好，逐条 add_request（llm_engine.py:69-70）。A 是字符串，先用 self.tokenizer 编码成 767 个 token 号；再建 Sequence：从 Sequence.counter 领号，A 领到 1，状态 WAITING，温度和 max_tokens 抄进序列。最后 scheduler.add 把它接到等待队列末尾。',
      code: ['nanovllm/engine/llm_engine.py', 43, 47],
      view: VFL,
      state: { ...BUILTG, seqc: { bs: '256', ctr: '下一个号：2' }, prm: 1, enc: 1, encHot: [0], q: { w: ['A · 1'], r: [], hot: ['A · 1'] },
        ink: [{ t: ['next(Sequence.counter) → 1', '0 已被预热的假序列领走'], x: -7.15, z: 7.25, w: 6.6, d: 0.95 }], ...FNG(-8.4, '你的代码调用') },
      notes: [
        { at: prmAt(0, 'n'), title: '767 个 token', text: '512 个系统提示 + 255 个问题（示意数）。' },
        { at: inkAt(-7.15, 7.25), title: 'seq_id = 1', text: '计数器是类级别的，整个进程共用（sequence.py:16, 19）。' },
        { at: qAt('w', 0), title: '号码牌 = 名字 · seq_id', text: '等待队列 waiting：还没算完提示词的序列排在这里。' },
      ] },
    { title: 'B、C 照此类推',
      text: 'B 编码成 530 个 token，领号 2；C 编码成 10 个，领号 3。三条按加入的先后排在等待队列里：[A, B, C]。generate 只在这里加请求，之后就进循环，不再收新的。',
      code: ['nanovllm/engine/llm_engine.py', 69, 70],
      view: [-10.6, -1.15, -3.7, 6.4],
      state: { ...GEN, encHot: [1, 2], q: { w: ABC, r: [], hot: ['B · 2', 'C · 3'] }, ...FNG(-8.4, '你的代码调用') },
      notes: [
        { at: qAt('w', 2), title: '[A, B, C]', text: 'seq_id 1、2、3 就是加入的先后。' },
        { at: prmAt(2, 'n'), title: 'C 只有 10 个', text: '一句"自我介绍"套上聊天模板。' },
        { at: top(-8.4, AZ, 0.1), title: '跑着时能再加吗？', text: 'generate 不行：它先加完全部请求再进循环。add_request、step 是公开方法，自己写循环可以边加边跑【推断：源码没有这样的示例】；源码没有锁，多线程同时调不安全【推断】。' },
      ] },
    { title: '还有活吗：看两个队列',
      text: 'llm_engine.py:73 while not self.is_finished()：引擎转问调度器，调度器看两个队列，都空才算做完。等待队列里的序列还要做 prefill（把提示词整段过一遍模型）；运行队列里的做 decode（每轮生成 1 个新 token）。现在等待队列里有 3 条，没做完，进第 1 轮。',
      code: ['nanovllm/engine/scheduler.py', 19, 20],
      view: VQ,
      state: { ...GEN, loop: { n: '第 1 轮', nHot: 1 }, q: { w: ABC, r: [], hot: ['w', 'r'] },
        ink: [{ t: ['等待 3 条、运行 0 条', '→ 还没做完，进第 1 轮'], x: 0.2, z: AZ, w: 5.6 }], ...FNG(-8.4, '主循环') },
      notes: [
        { at: qAt('w', 1), title: '等待队列 → prefill', text: '提示词还没算完的序列。' },
        { at: top(QT_X, RQZ), title: '运行队列 → decode', text: '提示词算完、正在一个一个生成新 token 的序列。现在是空的。' },
        { at: lrAt, title: '第几轮', text: '一轮 = 一次 step()。本例一共 258 轮。右边讲解的"第 N 步"是另一回事。' },
      ] },
    { title: '第 1 轮：问调度器',
      text: 'step() 第一件事：问调度器这一轮让谁算、算几个。调度器只挑了 A，而且只排它的前 512 个 token：预算就 512，A 的 767 个要分两轮算，B、C 这一轮排不上（怎么挑的在调度器零件里演）。is_prefill = True：这一轮做的是 prefill。',
      code: ['nanovllm/engine/llm_engine.py', 49, 50],
      view: VFM,
      state: { ...GEN, loop: { n: '第 1 轮', st: 0, v: { seqs: V1.seqs, isp: V1.isp }, hot: ['seqs', 'isp'] }, ...FNS('第 1 轮') },
      notes: [
        { at: stAt(0), title: 'scheduler.schedule()', text: '返回这一轮的序列列表和"是不是 prefill"。' },
        { at: varAt(0), title: 'seqs = [A]', text: 'A 没算完，仍留在等待队列排头（scheduler.py:48-52）。' },
      ] },
    { title: '本轮 token 数：512',
      text: 'num_tokens 记这一轮算了多少：prefill 时把每条序列这一轮排上的 token 数加起来，只有 A 的 512，所以是 512。decode 时记成负的条数（第 3 轮是 −3）。为什么一个正负号就够分：同一轮里不会既有 prefill 又有 decode——调度器只要排上了 prefill 就直接返回，decode 留到下一轮（scheduler.py:54-55）。',
      code: ['nanovllm/engine/llm_engine.py', 51, 51],
      view: VFM,
      state: { ...GEN, loop: { n: '第 1 轮', st: null, v: { seqs: V1.seqs, isp: V1.isp, num: V1.num }, hot: ['isp', 'num'] },
        ink: [{ t: ['is_prefill 为真 → 把排上的 token 数相加', 'A 的 512 → num_tokens = 512'], ...FMINK }], ...FNS('第 1 轮') },
      notes: [
        { at: varAt(2), title: 'num_tokens = 512', text: '这一轮 GPU 要算的 token 总数。' },
        { at: inkAt(FMINK.x, FMINK.z), title: '正负号的用处', text: '回到 generate 后按符号决定更新哪个速度（llm_engine.py:76-79）。' },
      ] },
    { title: '派活：叫醒 rank 1',
      text: 'self.model_runner.call("run", seqs, True)。两张卡要一起算，所以 rank 0 先把这条命令（方法名 + 参数，参数里就有 A 这条序列）pickle 成字节写进共享内存，再拨一下 events 里的 Event 叫醒 rank 1；然后自己也去调 run。rank 1 的主线程一直睡在 loop 里等这个信号（model_runner.py:61-74）。',
      code: ['nanovllm/engine/model_runner.py', 76, 89],
      view: [-1.0, -6.6, 10.6, 0.6],
      state: { ...R1, memHot: [1], r1: 'up', r1Hot: 'ev', shm: 1, arrows: [['ev', [MV_X + 2.4, Y, memZ(1)], [4.1, Y, EVZ - 0.05]]],
        loop: { n: '第 1 轮', st: 1, v: { seqs: V1.seqs, isp: V1.isp, num: V1.num } }, fn: ['ModelRunner.call', '"run", seqs, True'], fx: 1.0 },
      notes: [
        { at: top(8.05, SHZ), title: '写进共享内存', text: '前 4 个字节记长度，后面是命令的字节（model_runner.py:78-81）。' },
        { at: top(7.25, EVZ), title: 'event.set()', text: '叫醒 rank 1（model_runner.py:82-83）。蓝色小人站起来 = rank 1 主线程醒了，读出同一条命令。' },
        { at: manAt(1.0), title: '不等回话', text: 'rank 0 写完就接着自己调 run（model_runner.py:88-89）。' },
      ] },
    { title: '两张卡各算一半',
      text: '两个进程跑的是同一个 run(seqs, True)：rank 1 读到同样的 seqs，打包出一模一样的输入（A 的前 512 个 token）。不同的只是权重：每个线性层、词表每卡只装了一半，所以每卡只算出一半的结果；每层里注意力、MLP 算完各做一次 all_reduce，把两卡的结果加起来，两边又拿到完整的数接着往下算。最后打分各算半张词表，gather 到 rank 0 拼成整张；只有 rank 0 采样，得到 1 个 token。rank 1 的 run 返回 None，回去等下一条命令。',
      code: ['nanovllm/engine/model_runner.py', 214, 220],
      view: [3.3, -1.2, 10.6, 5.2],
      state: { ...R1, r1: 'up', split: 1, loop: { n: '第 1 轮', st: 1, v: { seqs: V1.seqs, isp: V1.isp, num: V1.num } }, fn: ['ModelRunner.run', 'rank 0 · 第 1 轮'], fx: 5.3 },
      notes: [
        { at: top(9.65, PNZ.r0), title: '只有 rank 0 采样', text: 'rank 0 主线程在 .tolist() 处等 GPU 算完，拿到 1 个 token 交回 step()（model_runner.py:216, 218）。' },
        { at: top(9.65, PNZ.r1), title: 'rank 1 交回什么？', text: '什么也不交：run 返回 None。它那一半的结果在前向途中已经通过 all_reduce、gather 合进 rank 0 了，不走共享内存。' },
        { at: top(7.35, PNZ.j), title: '在哪里合', text: 'o_proj、down_proj 之后 all_reduce（linear.py:155），词表查表也 all_reduce 相加（embed_head.py:41），打分 gather（embed_head.py:64）。细节见并行线性层、词表零件。' },
      ] },
    { title: '记账：A 还没算完',
      text: 'scheduler.postprocess 记账：A 这一轮算了 512 个，可它有 767 个，提示词还没算完。刚采的 token 是接在位置 511（从 0 数）后面猜的，不是接在整段提示词后面，不算数，扔掉（scheduler.py:86-87）。源码没为这种情况另走一条路：照样算打分、照样采样，记账时扔掉。A 留在等待队列排头，下一轮接着算剩下的 255 个。',
      code: ['nanovllm/engine/scheduler.py', 81, 88],
      view: VFM,
      state: { ...GEN, loop: { n: '第 1 轮', st: 2, v: { seqs: V1.seqs, isp: V1.isp, num: V1.num, tok: V1.tok }, tokGhost: 1 },
        ink: [{ t: ['A 已算 512 个 对 共 767 个', '→ 提示词没算完，这个 token 扔掉'], ...FMINK }], ...FNS('第 1 轮') },
      notes: [
        { at: stAt(2), title: 'postprocess', text: '记账还包括登记写满的 KV 块（见块管理）；序列做完也在这里判。' },
        { at: varAt(3), title: '扔掉', text: '半透明 + 虚线边 = 这个 token 不会进 A 的 token 列表。' },
      ] },
    { title: '没人做完：返回空列表',
      text: 'step() 把这一轮 seqs 里已经结束的序列挑出来，每条给 (seq_id, 生成的 token)。第 1 轮谁都没结束，是空列表。返回 ([], 512)：generate 接到的是 output = []、num_tokens = 512。output 是空的，llm_engine.py:84-86 的循环一次都不走。',
      code: ['nanovllm/engine/llm_engine.py', 54, 55],
      view: VFM,
      state: { ...GEN, loop: { n: '第 1 轮', st: null, v: V1, hot: ['out', 'num'], tokGhost: 1 }, ...FNS('第 1 轮') },
      notes: [
        { at: varAt(4), title: 'output = []', text: 'step 里这个列表叫 outputs，回到 generate 叫 output（llm_engine.py:75）。' },
        { at: varAt(2), title: '一起返回', text: 'num_tokens 原样交回 generate。' },
      ] },
    { title: '记下 prefill 速度',
      text: '回到 generate：num_tokens = 512 > 0，是 prefill 轮，prefill_throughput = 512 ÷ 这一轮的秒数；秒数 = 现在的 perf_counter() 减去 t，t 是这一轮开头记下的时刻（llm_engine.py:74）。两个速度进循环前都设成 0（:72），这里是直接覆盖，不是累加平均。进度条 pbar（generate 开头建的，:66）后面显示的就是这两个数（:80-83）。',
      code: ['nanovllm/engine/llm_engine.py', 74, 77],
      view: VFRT,
      state: { ...GEN, loop: { n: '第 1 轮', st: null, v: V1, tokGhost: 1 }, fr: { t: '第 1 轮开头的时刻', tHot: 1, tp: ['512 ÷ 第 1 轮秒数', '0.0'], tpHot: [0], tl: 1, tlHot: 0, pbar: '0 / 3' },
        ink: [{ t: ['num_tokens = 512 > 0', '→ 这一轮是 prefill'], x: 7.35, z: AZ, w: 6.0 }], ...FNG(0.6, '第 1 轮') },
      notes: [
        { at: ttAt, title: 't', text: '每轮开头 t = perf_counter()，记下当时的时刻。' },
        { at: tpAt(0), title: '只记最近一轮', text: '下一个 prefill 轮会把它覆盖掉（llm_engine.py:77 是赋值）。' },
        { at: tlAt(0), title: '旁注', text: '印在台面上、没有底板的这一行不是变量，只是把每轮的 num_tokens 摆出来给你看。' },
      ] },
    { title: '第 2、3 轮照此类推',
      text: '第 2 轮还是 prefill：A 剩下的 255 个 + B 的 18 个 + C 的 10 个 = 283，prefill_throughput 被覆盖成 283 ÷ 秒数。B 的开头 512 个和 A 一样，A 上一轮已经算好，直接借用，不用再算——这就是前缀缓存，也是把预算调小到 512 的原因（在块管理零件里演）。第 3 轮是 decode：A、B、C 各生成 1 个，num_tokens = −3，走 else 分支，decode_throughput = 3 ÷ 秒数。两轮都没有序列做完。',
      code: ['nanovllm/engine/llm_engine.py', 76, 79],
      view: VFRT,
      state: { ...GEN, q: { w: [], r: ABC }, loop: { n: '第 3 轮', st: null, v: V3 }, fr: { t: '第 3 轮开头的时刻', tp: TP23, tpHot: [0, 1], tl: 3, tlHot: 2, pbar: '0 / 3' },
        ink: [{ t: ['第 3 轮：num_tokens = −3 < 0', '→ decode，速度 = 3 ÷ 秒数'], x: 7.35, z: AZ, w: 6.0 }], ...FNG(0.6, '第 3 轮') },
      notes: [
        { at: tlAt(1), title: '283', text: '255 + 18 + 10。B 只算 18 个，是前缀缓存的功劳。' },
        { at: tlAt(2), title: '−3', text: 'decode 轮记负的条数：3 条各 1 个。' },
        { at: tpAt(1), title: '两个速度分开记', text: 'prefill 一轮算几百个，decode 一轮每条只算 1 个，分开记才各有参考价值【推断：源码没写理由】。' },
      ] },
    { title: '第 4 轮：B 做完了',
      text: '第 4 轮 decode：A 的第 769 个 token（位置 768，从 0 数）要放进新的一块，可 5 块全占着，调度器把运行队列里最后进来的 C 请回等待队列、收回它的块给 A（抢占，在调度器零件里演；C 已生成的 C#1、C#2 不会丢）。这一轮只算 A、B，num_tokens = −2。B 生成了第 3 个 token，到了它的 max_tokens，做完了；step 返回 [(2, [B#1, B#2, B#3])]，generate 把它放进 outputs 字典（进循环前建的空字典，:71）：outputs[2] = 这 3 个 token，进度条 +1。',
      code: ['nanovllm/engine/llm_engine.py', 84, 86],
      view: [-3.5, 3.2, 10.6, 7.8],
      state: { ...GEN, q: { w: ['C · 3'], r: ['A · 1'], hot: ['C · 3'] }, loop: { n: '第 4 轮', st: null, v: V4, hot: ['out'] },
        fr: { pbar: '1 / 3', pbarHot: 1, dict: [DB], dictHot: [0] }, ...FNG(0.6, '第 4 轮') },
      notes: [
        { at: varAt(4), title: '(seq_id, token)', text: 'completion_token_ids：只要生成的部分，不含提示词（sequence.py:51-53）。' },
        { at: dAt(0), title: 'outputs[2]', text: 'B 最先做完，但它的键是 2。金色 = 收下了，之后不再变。' },
      ] },
    { title: '跳时间：C、A 也做完',
      text: '跳过中间：第 5 轮 C 重新 prefill 12 个（10 个提示词 + 已生成的 C#1、C#2），A 停一轮；第 6–10 轮 A、C 各生成 1 个；第 10 轮 C 写满 8 个、做完，放进 outputs[3]。之后只剩 A，每轮 1 个；第 258 轮 A 写满 256 个、做完，放进 outputs[1]（【假设】都没提前采到结束符）。字典里的先后就是放进去的先后：2、3、1。',
      code: ['nanovllm/engine/llm_engine.py', 84, 86],
      view: VFR,
      state: { ...GEN, q: { w: [], r: [] }, loop: { n: '第 258 轮', st: null, v: V258 }, fr: { ...FR_END, pbarHot: 1, dictHot: [1, 2] }, banner: 'jump', ...FNG(0.6, '第 258 轮') },
      notes: [
        { at: dAt(1), title: 'outputs[3]', text: 'C 的 8 个 token，第 10 轮收到。' },
        { at: dAt(2), title: 'outputs[1]', text: 'A 的 256 个 token，第 258 轮收到。' },
        { at: tlAt(6), title: '258 轮', text: '第 1–5 轮（5）+ 第 6–10 轮（5）+ 第 11–258 轮（248）= 258。A 从第 2 轮起每轮出 1 个、只在第 5 轮停一轮，256 个正好到第 258 轮。' },
      ] },
    { title: '两个队列都空：出循环',
      text: 'A 做完时，调度器把它移出运行队列（scheduler.py:92）。llm_engine.py:73 再问 is_finished：等待、运行都空了，循环结束，一共跑了 258 轮。',
      code: ['nanovllm/engine/scheduler.py', 19, 20],
      view: VQ,
      state: { ...GEN, q: { w: [], r: [], hot: ['w', 'r'] }, loop: { n: '第 258 轮', st: null, v: V258 }, fr: FR_END,
        ink: [{ t: ['等待 0 条、运行 0 条', '→ 做完了，跳出循环'], x: 0.2, z: AZ, w: 5.6 }], ...FNG(-8.4, '出循环') },
      notes: [
        { at: top(QT_X, WQZ), title: '都空了', text: 'is_finished() 返回 True。' },
        { at: lrAt, title: '停在第 258 轮', text: '不会多跑一轮空的。' },
      ] },
    { title: '按 seq_id 排好序',
      text: '字典里的先后是做完的先后（2、3、1），可你要的是和 prompts 一一对应。llm_engine.py:88 把键排序：sorted([2, 3, 1]) = [1, 2, 3]，按这个顺序取值。seq_id 是加入时按先后领的，排完正好是 [A, B, C]。outputs 这个名字从这一行起指向新的列表。上一行（:87）已经关掉了进度条。',
      code: ['nanovllm/engine/llm_engine.py', 88, 88],
      view: VFR,
      state: { ...GEN, q: { w: [], r: [] }, loop: { n: '第 258 轮', v: V258 },
        fr: { pbar: '3 / 3 · 已关闭', dict: [DB, DC, DA], keysHot: 1, res: ['键 1 · A#1 … A#256', '键 2 · B#1, B#2, B#3', '键 3 · C#1 … C#8'], resHot: 1 },
        ink: [{ t: ['sorted([2, 3, 1])', '= [1, 2, 3]'], x: 7.35, z: AZ, w: 5.0 }], ...FNG(0.6, '收尾') },
      notes: [
        { at: dkAt(0), title: '读出全部的键', text: '橙色 = 这一步读的。' },
        { at: rAt(0), title: '[A, B, C]', text: '完成顺序是 B、C、A，交回的顺序是 A、B、C。' },
        { at: inkAt(7.35), title: '为什么能对上', text: 'seq_id 从 1 起按加入先后发（预热用掉了 0），所以排序 = 你传进来的顺序。' },
      ] },
    { title: '解码成文字，交回',
      text: '每段 token 号用分词器解码成文字，包成 {"text": 文字, "token_ids": token 号}，整个列表交回你的代码：下标从 0 数，outputs[0] 是 A 的回答，[1] 是 B 的，[2] 是 C 的。旧字典没人再引用了。引擎和 rank 1 进程都还在，可以再调 generate（块管理里那条请求 D 就是这么来的）。',
      code: ['nanovllm/engine/llm_engine.py', 89, 90],
      view: VFR,
      state: { ...GEN, q: { w: [], r: [] }, loop: { n: '第 258 轮', v: V258 },
        fr: { pbar: '3 / 3 · 已关闭', dict: [DB, DC, DA], dictGhost: 1, res: ['{text: A 的回答, token_ids: 256 个}', '{text: B 的回答, token_ids: 3 个}', '{text: C 的回答, token_ids: 8 个}'], resHot: 1 },
        fn: ['返回你的代码', 'generate 结束'], fx: 6.3 },
      notes: [
        { at: rAt(0), title: 'outputs[0]', text: '对应 prompts[0]，也就是 A。' },
        { at: dAt(1), title: '旧字典', text: 'llm_engine.py:88 之后没人引用，半透明 + 虚线边 = 已经不在了。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '搭起引擎，再跑 258 轮',
    intro: '你调 LLM(…) 和 llm.generate(…) 时，你的进程的主线程在 LLMEngine 里走两段：先是构造，把配置、第二个进程、ModelRunner、分词器、调度器搭起来；再是 generate 的主循环。主循环每调一次 step()（问调度器 → 交给 GPU → 记账）叫"一轮"，本例共 258 轮（怎么数出来的见第 23 步）；右边一条条讲解叫"步"，两者不是一回事。数据是全局示例：两张卡【演示参数】；一轮最多算 512 个 token（【演示参数】，默认 16384，故意调小，让 A 分两轮算；块足够多时，B 也只有这样才借得到 A 的前缀，见第 2 步）；三条请求 A（767 个 token，最多生成 256 个）、B（530 个，3 个）、C（10 个，8 个）（3、8 是【演示参数】），【假设】都没提前采到结束符，所以完成顺序是 B、C、A。文中标记：【演示参数】= 为演示改过的参数；【假设】= 本例设定的数；【外部】= 不在本仓库里；【推断】= 源码没写，按代码推的。',
    steps, set,
  };
}
