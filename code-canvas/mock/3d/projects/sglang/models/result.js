// models/result.js —— 结果处理与回收（板 S）。比喻：一条三站的流水线 + 一块输出进度板。
//   后排一条导轨上三站，从左到右：记结果（commit）→ 发出（send）→ 释放（release）；当前站涂成 Scheduler 主线程的蓝色。
//   前排托盘上每条在跑请求一行 8 格：已确认的输出 token 一格一格填上身份色，满 8 格那一行后面翻起"结束"牌。
//
// 部件 → 源码（python/sglang/srt/managers/scheduler_components/ 下，另注明的除外）
//   站「记结果」 + 一摞 token 片   等上一步拷回 CPU：copy_done.synchronize()；output_ids.extend / append；判结束
//                                  batch_result_processor.py:1341-1342, 1445-1449（prefill 一侧 :445-446, 560-564）
//   站「发出」 + 信封              stream_output → OutputStreamer.accept：结束了才发（非流式中途只在整 50 时发）→
//                                  打包 BatchTokenIDOutput 推给 Detokenizer   output_streamer.py:587-618, 337-357, 902
//   站「释放」 + 回收盒            request_retirer.release：离开 running_reqs、release_kv_cache（K/V 交前缀树、解锁、还行）
//                                  request_retirer.py:97-118；mem_cache/common.py:474-511
//   站的先后（导轨 + 箭头）        stream_then_release：先 stream()，再 run_release_ops   request_retirer.py:212-223
//   进度板每行                     一条请求的 Req.output_ids；8 格 = max_new_tokens（本演示的参数）
//   行尾挡板 + 墨色"结束"牌        len(output_ids) >= max_new_tokens → FINISH_LENGTH   managers/req.py:1529-1535
//   蓝色底框 + 加高的一格          "记结果"这一步刚追加的那个 token
//
// 状态 { on, doing: ''|'commit'|'send'|'release', outs: { A: n, … } }，默认 { on: true, doing: '', outs: {} }
//   on:false   还没建：全体半透明 + 虚线边，名字照常
//   doing      当前站涂蓝、字变白；send 时信封升起、印上这一包里的请求（"A"、"B+C"）
//   outs       按字母序占前两行；没用到的行是虚的空位；n 格填身份色，n=8 翻起"结束"牌，右边印 "n / 8"
export const demo = [
  { doing: '', outs: {} },
  { doing: 'commit', outs: { A: 1 } },
  { doing: '', outs: { A: 7 } },
  { doing: 'commit', outs: { A: 8 } },
  { doing: 'send', outs: { A: 8 } },
  { doing: 'release', outs: { A: 8 } },
  { doing: 'commit', outs: { B: 5, C: 5 } },
  { doing: 'send', outs: { B: 8, C: 8 } },
  { on: false },
];

const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const MAXN = 8; // max_new_tokens（本演示）
const FONT = (px, b) => `${b ? 700 : 500} ${px}px -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;

export default function result(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE;
  const BLUE = (threads && threads.sched) || '#1971c2';
  const group = new T.Group();
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };

  // 可以改字的丝印（同 nanovllm/models/sequence.js 的写法）
  const plate = (pw, pd, opt = {}, big = 0.6) => {
    const m = K.silk(' ', pw, pd, opt);
    const tex = m.material.map, cv = tex.image, g = cv.getContext('2d');
    let key = null;
    m.write = (text, ink) => {
      const k = [text, ink].join('|');
      if (k === key) return;
      key = k;
      g.clearRect(0, 0, cv.width, cv.height);
      g.fillStyle = ink || opt.ink || K.INK; g.textAlign = 'center'; g.textBaseline = 'middle';
      let px = Math.min(cv.height * big, 96);
      g.font = FONT(px, true);
      while (px > 10 && g.measureText(String(text)).width > cv.width * 0.9) { px -= 2; g.font = FONT(px, true); }
      g.fillText(String(text), cv.width / 2, cv.height / 2);
      tex.needsUpdate = true;
    };
    return m;
  };

  // 变虚：半透明 + 虚线边（还没建 / 空位）
  const all = [];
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
    m.userData.a = 1;
    all.push(m);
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

  // ---- 底板 ----
  const BH = 0.12;
  put(group, reg(K.box(w, BH, d, color, 0.14)), 0, 0, 0);

  // ---- 后排：导轨 + 三站 ----
  const SZ = -1.2, SD = 0.9, SW = 1.1, SH = 0.2, RH = 0.04;
  const RX0 = -1.95, RX1 = w / 2 - 0.08;
  put(group, reg(K.box(RX1 - RX0, RH, 0.34, STEEL, 0.04)), (RX0 + RX1) / 2, BH, SZ);
  const SX = [-1.3, 0.45, 2.2];
  const yS = BH + RH, yST = yS + SH;
  const IZ = SZ - 0.2, TZ = SZ + 0.22; // 站顶：后半放图标，前半印站名
  const stations = ['记结果', '发出', '释放'].map((name, i) => {
    const b = put(group, reg(K.box(SW, SH, SD, PAPER, 0.06)), SX[i], yS, SZ);
    const t = put(group, plate(SW - 0.1, 0.42, {}, 0.62), SX[i], yST + 0.012, TZ);
    t.write(name);
    return { b, t, name };
  });
  // 站间的箭头（流向 +x）
  const chev = new T.Shape();
  chev.moveTo(-0.12, -0.15); chev.lineTo(0.14, 0); chev.lineTo(-0.12, 0.15); chev.lineTo(-0.04, 0); chev.closePath();
  const cg = new T.ExtrudeGeometry(chev, { depth: 0.04, bevelEnabled: false });
  cg.rotateX(-Math.PI / 2);
  for (const x of [(SX[0] + SX[1]) / 2, (SX[1] + SX[2]) / 2]) put(group, reg(K.solid(cg, PAPER)), x, BH + RH, SZ);

  // 记结果：一摞 token 片（追加进 output_ids）
  for (let k = 0; k < 3; k++) put(group, reg(K.box(0.24, 0.05, 0.22, METAL, 0.03)), SX[0] - 0.14 + k * 0.14, yST + k * 0.05, IZ);
  // 发出：信封（send 时升起，印这一包里的请求）
  const env = put(group, new T.Group(), SX[1], yST, IZ);
  const EW = 0.86, ED = 0.44, EH = 0.07;
  env.add(reg(K.box(EW, EH, ED, PAPER, 0.03)));
  const flap = new T.Shape();
  flap.moveTo(-EW / 2 + 0.03, 0); flap.lineTo(EW / 2 - 0.03, 0); flap.lineTo(0, 0.17); flap.closePath();
  const fg = new T.ExtrudeGeometry(flap, { depth: 0.012, bevelEnabled: false });
  fg.rotateX(-Math.PI / 2);
  put(env, reg(K.solid(fg, STEEL)), 0, EH, -ED / 2 + 0.015);
  const envTxt = put(env, plate(EW - 0.1, ED - 0.2, {}, 0.85), 0, EH + 0.014, 0.08);
  // 释放：回收盒（K/V 交回前缀树、还行）
  const BW = 0.5, BD = 0.32, BWH = 0.16, WT = 0.04;
  put(group, reg(K.box(BW, 0.03, BD, STEEL, 0.02)), SX[2], yST, IZ);
  for (const [x, z, bw, bd] of [[0, -BD / 2 + WT / 2, BW, WT], [0, BD / 2 - WT / 2, BW, WT], [-BW / 2 + WT / 2, 0, WT, BD], [BW / 2 - WT / 2, 0, WT, BD]]) {
    put(group, reg(K.box(bw, BWH, bd, STEEL, 0.01)), SX[2] + x, yST, IZ + z);
  }

  // ---- 中排：进度托盘，两行 ----
  const PZ0 = -0.62, PZ1 = 0.64;
  put(group, reg(K.box(w - 0.1, 0.03, PZ1 - PZ0, PAPER, 0.08)), 0, BH, (PZ0 + PZ1) / 2);
  const yP = BH + 0.03;
  const RZ = [-0.3, 0.33], RD = 0.46;
  const TX = -2.5, TW = 0.56;                       // 字母牌
  const CP = 0.36, CX0 = -2.12, CW = 0.3;            // 格子
  const cellX = (i) => CX0 + CP * (i + 0.5);
  const STOPX = CX0 + CP * MAXN + 0.05;             // 行尾挡板
  const FX = STOPX + 0.36, FW = 0.56;                // "结束"牌
  const NX = 2.12, NW = 1.3;                         // "n / 8"
  const FH = 0.12;
  const rows = RZ.map((z) => {
    const r = { z };
    r.tag = put(group, reg(K.box(TW, 0.14, RD, METAL, 0.06)), TX, yP, z);
    r.letter = put(group, plate(TW - 0.06, RD - 0.06, {}, 0.78), TX, yP + 0.14 + 0.012, z);
    r.slots = []; r.fills = [];
    for (let i = 0; i < MAXN; i++) {
      r.slots.push(put(group, reg(K.box(CW, 0.03, RD - 0.04, METAL, 0.03)), cellX(i), yP, z));
      const f = put(group, K.box(CW - 0.02, FH, RD - 0.08, METAL, 0.03), cellX(i), yP + 0.03, z);
      r.fills.push(f);
    }
    r.stop = put(group, reg(K.box(0.05, 0.26, RD, STEEL, 0.01)), STOPX, yP, z);
    r.mark = put(group, K.box(CW + 0.06, 0.09, RD + 0.02, BLUE, 0.03), 0, yP, z);
    r.flag = put(group, new T.Group(), FX, yP, z);
    r.flag.add(K.box(FW, 0.1, RD - 0.06, K.INK, 0.04));
    put(r.flag, plate(FW - 0.06, RD - 0.12, { ink: '#ffffff' }, 0.6), 0, 0.112, 0).write('结束', '#ffffff');
    r.num = put(group, plate(NW, RD - 0.04, {}, 0.66), NX, yP + 0.012, z);
    r.cur = { fill: Array(MAXN).fill(0), flag: 0, a: 0.35 };
    return r;
  });

  // ---- 前排：名字 ----
  const NZ0 = 0.76, NZ1 = d / 2 - 0.06;
  if (label) put(group, K.silk(label, w - 0.3, NZ1 - NZ0, { ink: K.inkOn(color), sub }), 0, BH + 0.012, (NZ0 + NZ1) / 2);

  // ---- 图例 ----
  const legend = [
    { at: [SX[0], yST, SZ], title: '先等结果再记账',
      text: '上一步的结果晚一轮处理：先等它拷回 CPU，再把新 token 记进输出。',
      ref: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1341, 1342] },
    { at: [STOPX, yP + 0.26, RZ[0]], title: '到上限就结束',
      text: '输出数到 max_new_tokens（本演示 8）就按长度结束，不再前向。',
      ref: ['python/sglang/srt/managers/req.py', 1529, 1535] },
    { at: [SX[1], yST + EH, IZ], title: '非流式结束才发',
      text: '非流式请求结束时才发给 Detokenizer；中途只逢默认 50 的倍数发。',
      ref: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 587, 618] },
    { at: [SX[2], yST + 0.03, IZ], title: '先发后放',
      text: '先把包发出去，再释放：请求的 K/V 交给前缀树、解锁、把行还回去。',
      ref: ['python/sglang/srt/managers/scheduler_components/request_retirer.py', 212, 223] },
  ];

  // ---- 状态 ----
  const cur = { on: 1, act: [0, 0, 0], lift: 0 };
  const colOf = (k) => new T.Color(PAPER).lerp(new T.Color(BLUE), k);
  const apply = () => {
    for (const m of all) fade(m, Math.min(cur.on, m.userData.a));
    stations.forEach((s, i) => K.paint(s.b, '#' + colOf(cur.act[i]).getHexString()));
    env.position.y = yST + cur.lift * 0.6;
    for (const r of rows) {
      for (const m of [r.tag, r.stop, ...r.slots]) fade(m, Math.min(cur.on, r.cur.a));
      r.fills.forEach((f, i) => { const k = r.cur.fill[i]; f.visible = k > 0.01; f.scale.set(1, Math.max(0.01, k), 1); });
      r.flag.visible = r.cur.flag > 0.01;
      r.flag.scale.setScalar(Math.max(0.01, r.cur.flag));
    }
  };

  let gen = 0;
  function set(state, animate) {
    const last = { on: true, doing: '', outs: {}, ...(state || {}) };
    const on = last.on !== false, doing = last.doing || '', outs = last.outs || {};
    const names = Object.keys(outs).sort().slice(0, rows.length);
    const DO = ['commit', 'send', 'release'];
    const to = { on: on ? 1 : 0.4, act: DO.map((k) => (on && doing === k ? 1 : 0)), lift: on && doing === 'send' ? 1 : 0 };

    // 字和离散的部分立刻换
    stations.forEach((s, i) => s.t.write(s.name, to.act[i] ? '#ffffff' : K.INK));
    envTxt.write(doing === 'send' ? names.join('+') : ' ');
    const rowTo = rows.map((r, j) => {
      const nm = names[j], n = nm ? Math.max(0, Math.min(MAXN, outs[nm] | 0)) : 0;
      r.letter.write(nm || ' ', '#ffffff');
      r.num.write(nm ? n + ' / ' + MAXN : ' ');
      if (nm) { K.paint(r.tag, RID[nm] || STEEL); r.fills.forEach((f) => K.paint(f, RID[nm] || STEEL)); }
      else K.paint(r.tag, METAL);
      r.mark.visible = on && !!nm && doing === 'commit' && n > 0;
      r.mark.position.x = cellX(Math.max(0, n - 1));
      return { a: nm ? 1 : 0.35, fill: r.fills.map((_, i) => (i < n ? (r.mark.visible && i === n - 1 ? 1.8 : 1) : 0)), flag: nm && n >= MAXN ? 1 : 0 };
    });

    const my = ++gen;
    const from = { on: cur.on, act: cur.act.slice(), lift: cur.lift, rows: rows.map((r) => ({ a: r.cur.a, fill: r.cur.fill.slice(), flag: r.cur.flag })) };
    const step = (t) => {
      const L = (a, b) => a + (b - a) * t;
      cur.on = L(from.on, to.on); cur.lift = L(from.lift, to.lift);
      cur.act = from.act.map((v, i) => L(v, to.act[i]));
      rows.forEach((r, j) => {
        const f = from.rows[j], g = rowTo[j];
        r.cur.a = L(f.a, g.a); r.cur.flag = L(f.flag, g.flag);
        r.cur.fill = f.fill.map((v, i) => L(v, g.fill[i]));
      });
      apply();
    };
    if (!animate) { step(1); return; }
    K.tween(450, (t) => { if (my === gen) step(t); });
  }
  set({}, false);

  return { group, top: BH, stand: [-2.45, -1.2], set, legend };
}

// ───────────────────────── 进入内部：一条请求在调度器这一侧的账（请求 A，从 prefill 的结果回来到整条离开） ─────────────────────────
//
// 画面从后到前：
//   ① 最后排：轮次条（A2…A9，每块下行 = 这一轮处理的是哪一步的结果）
//   ② 在途队列 inflight_steps（发射了、结果还没被 CPU 处理的那几步）→ 正在处理的那一步 → copy_done；右边是墨色结果牌
//   ③ 调度器的三个名单 / 计数：running_reqs、running_batch、A.inflight_steps
//   ④ A 的 token 带：位置 0–9 是 prompt，10–17 是 A.output_ids（8 格）；下行是 req_to_token 行 4 记的槽号（位置 p → 槽 p+1，位置 17 没有）
//      带上方：prefix_len、send_token_offset；带下方：前缀树保管的那段、kv_committed_len、owned_kv_len
//   ⑤ 这一轮的五问：等 / 记 / 判 / 发 / KV 操作（墨色 = 这一步算出的结论，金色 = 这一轮已定）
//   ⑥ 最前排：Scheduler 主线程 + 函数牌；A 的 finished_reason / finished_len / kv_ops·release_ops / lock；要发出的包和 token 管
//
// 部件 → 源码（下面 srt/ = python/sglang/srt/）
//   轮次的先后（先排、发射，再处理上一步）      srt/managers/scheduler.py:2536-2548
//   inflight_steps / pop                      scheduler.py:2497-2500, 2541；A.inflight_steps：srt/managers/schedule_batch.py:801-808
//   still_in_batch（看名单，不看批）           scheduler.py:5909-5918
//   copy_done.synchronize                    srt/managers/scheduler_components/batch_result_processor.py:444-446, 1341-1342
//   A.output_ids 追加                         batch_result_processor.py:559-560, 1445-1447
//   判结束 / FINISH_LENGTH / finished_len     srt/managers/req.py:1525-1535
//   kv_ops 里排 checkpoint / release_ops 排释放  batch_result_processor.py:588-592, 1893-1897
//   发不发 / 打包 / header / 推进管道          srt/managers/scheduler_components/output_streamer.py:615-621, 623-634, 645-650, 343-357
//   先发后放                                 srt/managers/scheduler_components/request_retirer.py:212-223
//   prefix_len = extend_end（checkpoint）      srt/mem_cache/common.py:292-301
//   kv_committed_len                         req.py:166, 246-250（decode 分配时就记上）
//   owned_kv_len / 交树 / 解锁 / 尾巴 / 还行    req.py:930-948；common.py:474-510
//   剔出运行批（没有第 9 次前向）               scheduler.py:5998-5999；req.py:1117-1119
//
// 颜色照 model-spec 第十一节。本场景另有约定：五问卡上的墨色牌是这一步算出的结论，金色牌是这一轮已经定下的结论；换轮时五张卡清空。
// 数据：story.md 7.2（prompt）、7.3（A 的输出【假设】）、7.5（逐轮时间线、槽号）、7.7（发给 Detokenizer 的那一包）；
// 槽号与 kv_committed_len 照 .review/check/r3_out_same32.txt（A 结束时 committed=17 allocated=17，finished_len=8）。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const LGREY = '#e9ecef', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8', GREY = '#ced4da';
  const COLA = RID.A, FNC = '#e9ecef';

  // ── 尺寸
  const SW = 26, SD = 16.8, FT = 0.12, PT = FT + 0.06, OZ = 1.15;
  const U = 1.1, GAPO = 0.6, XP0 = -10.4;                       // 一格宽；prompt 与输出之间的缝；位置 0 的 x
  const X = (p) => XP0 + p * U + (p >= 10 ? GAPO : 0);
  const BX = (b) => (b <= 0 ? X(0) - U / 2 : b >= 18 ? X(17) + U / 2 : (X(b - 1) + X(b)) / 2);   // 第 b 格左边那条缝
  const ZRD = -8.75 + OZ, ZQ = -7.5 + OZ, ZV0 = -6.25 + OZ;        // 轮次条 / 在途队列 / 调度器名单
  const ZQT = -4.85 + OZ, ZHD = -4.1 + OZ, ZTK = -3.35 + OZ, ZSL = -2.5 + OZ, ZTR = -1.85 + OZ, ZQB = -1.05 + OZ;
  const ZCD = 0.5 + OZ, CDD = 2.0;                               // 五问卡的中线、深
  const ZF = [2.5 + OZ, 3.22 + OZ, 3.94 + OZ, 4.66 + OZ];        // 前排变量四行
  const ZMAN = 2.8 + OZ, ZFN = 4.25 + OZ;
  const PKX = 7.75, PKW = 7.2, PZ0 = 2.1 + OZ;                    // 包
  const PIPEX = 12.3, PIZ0 = 2.0 + OZ, PIZ1 = 7.0 + OZ;

  // ── 数据
  const PA = [16141, 304, 825, 3409, 13, 576, 6722, 315, 9625, 374];
  const AO = [12095, 25521, 101, 374, 279, 1290, 4226, 13];       // 【假设】示例输出（story 7.3）
  const RG = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const tw = (t) => { let a = 0, c = 0; for (const ch of String(t)) (ch.charCodeAt(0) > 255 ? c++ : a++); return 0.2 * a + 0.34 * c + 0.3; };
  function dashRect(w, d, col, t = 0.05) {
    const g = new THREE.Group(), DL = 0.2, GAP = 0.12;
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
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.04) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.04) / n)));
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY, ink: DGREY });
  function frame(w, d, col, t = 0.09) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, col, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  const TD = 0.58;
  function tag(text, w = tw(text), d = TD) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  function edgeTag(text, side, dz) {
    const g = new THREE.Group(), w = tw(text), t = tag(text, w);
    g.add(K.at(t, side * (w / 2 + 0.07), 0, 0));
    const post = K.box(0.1, 0.05, Math.abs(dz), GREY, 0.02, { edges: false });
    g.add(K.at(post, 0, 0.12, dz / 2));
    g.userData.tint = t.userData.tint;
    g.userData.post = post;
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 沿 z 排字的一块（给 token 管用）
  function rotPlate(text, w, d, col, h = 0.08) {
    const g = new THREE.Group();
    g.add(K.box(w, h, d, col, 0.06));
    g.add(K.at(K.silk(text, w - 0.1, d - 0.2, { ink: K.inkOn(col), rot: true }), 0, h + 0.012, 0));
    return noShadow(g);
  }

  // ── 常驻：地板
  group.add(K.box(SW, FT, SD, K.shade(opts.color, 1.9), 0.2));

  // ── 状态 → 画面（字段都可省）
  //   round  'A2'…'A9'                     q  { cells: [[行, 'ghost'?]], proc: [行, 'hot'?], badge: [字, 'hot'?] }
  //   bv     { rr, rb, inf: [值, 'hot'|'gold'|''] }   vdB { t, x, w }  后排的墨色结果牌
  //   outN   A.output_ids 有几个      outHot [下标]  这一步写 / 读的输出格     hlTok [位置]  这一步读的 prompt 格
  //   kc     kv_committed_len（有槽的位置数）   noKV  位置 17 画"无 K/V"   rowRet  行 4 已还（槽号行变虚）
  //   tree   [n, 'hot'?]  前缀树保管 [0, n)   pp [b, 'hot'?]  prefix_len   sto [b, 'hot'?]  send_token_offset   owned [b, 'hot'?]
  //   slotHot [位置]   cards { q1…q5: ['ink'|'gold', [行]] }   fn [函数, 小字]
  //   fv     [[名字, 值, 模式]] 前排变量     pkg  'none' | { f: 1|2, hot: 'f'|'h'|'' } | 'sent'    vdF { t, x, z, w }
  const RN = ['A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'];
  const RS = ['A·P', 'A·D1', 'A·D2', 'A·D3', 'A·D4', 'A·D5', 'A·D6', 'A·D7'];
  const RX = (i) => -0.6 + i * 1.6;
  const QX = [-8.9, -6.75], PRX = -3.2, BDX = -0.35;
  const CQ = [['q1', '① 等：结果拷回来了吗'], ['q2', '② 记：追加新 token'], ['q3', '③ 判：结束了吗'], ['q4', '④ 发：这一轮发不发'], ['q5', '⑤ KV：存进度还是释放']];
  const CX = [-10.6, -6.2, -1.8, 2.6, 7.0], CW = 4.2;
  const FVN = -2.95, FVV = 1.15;
  const col3 = (m) => (m === 'hot' ? HOT : m === 'gold' ? GOLD : PAPER);

  function build(s, W) {
    // ① 轮次条
    W('rcap', () => plate('轮（调度循环转一次）· 每块下行 = 这一轮处理谁的结果', 8.8, 0.62, PAPER, { h: 0.05 }), [-7.4, PT - 0.04, ZRD]);
    const ci = RN.indexOf(s.round);
    RN.forEach((r, i) => {
      const lines = ['轮 ' + r, RS[i]];
      if (i > ci) W(`rd${i}|f`, () => ghost(lines, 1.35, 1.0), [RX(i), PT - 0.04, ZRD]);
      else W(`rd${i}|${i === ci ? 'c' : 'p'}`, () => plate(lines, 1.35, 1.0, i === ci ? PAPER : LGREY, { h: 0.1 }), [RX(i), PT - 0.04, ZRD]);
    });
    if (ci >= 0) W('rdf', () => frame(1.5, 1.15, INK), [RX(ci), PT, ZRD]);

    // ② 在途队列 + 正在处理 + copy_done
    const q = s.q || {};
    W('qname', () => tag('inflight_steps', 2.6), [-11.55, PT - 0.05, ZQ], GREY);
    W('qtray', () => noShadow(K.box(4.4, 0.05, 1.4, GREY, 0.08)), [(QX[0] + QX[1]) / 2, FT, ZQ]);
    (q.cells || []).forEach((c, i) => {
      const lines = Array.isArray(c) ? c : c.t;
      if (!Array.isArray(c) && c.ghost) W(`qc${i}|g|${[].concat(lines).join('/')}`, () => ghost(lines, 2.0, 1.1), [QX[i], PT, ZQ]);
      else W(`qc${i}|${[].concat(lines).join('/')}`, () => plate(lines, 2.0, 1.1, PAPER, { h: 0.1 }), [QX[i], PT, ZQ]);
    });
    if (q.proc) {
      const [lines, m] = q.proc, c = m === 'hot' ? HOT : PAPER;
      W(`proc|${lines.join('/')}|${c}`, () => plate(lines, 3.4, 1.2, c, { h: 0.1 }), [PRX, PT - 0.04, ZQ]);
      W('parrow', () => noShadow(K.box(0.55, 0.05, 0.16, DGREY, 0.02, { edges: false })), [-5.32, PT, ZQ]);
      W('pcap', () => plate('正在处理', 1.3, 0.34, LGREY, { h: 0.03 }), [PRX - 1.0, PT - 0.04, ZQ - 0.82]);
    }
    if (q.badge) {
      const [t, m] = q.badge;
      W(`badge|${t}|${m || ''}`, () => plate(t, 1.9, 0.62, m === 'hot' ? HOT : LGREY, { h: 0.08 }), [BDX, PT - 0.04, ZQ]);
    }
    if (s.vdB) W(`vdB|${s.vdB.t.join('|')}`, () => plate(s.vdB.t, s.vdB.w, 0.5 * s.vdB.t.length + 0.14, INK, { h: 0.08 }), [s.vdB.x, PT - 0.04, ZQ]);

    // ③ 调度器的名单 / 计数
    const bv = s.bv || {};
    const pair = (k, name, x, v) => {
      if (!v) return;
      const t = `${name} = ${v[0]}`;
      W(`bv|${k}|${t}`, () => tag(t), [x, PT - 0.05, ZV0], v[1] === 'hot' ? HOT : GREY);
    };
    pair('rr', 'running_reqs', -10.9, bv.rr);
    pair('rb', 'running_batch', -6.6, bv.rb);
    pair('inf', 'A.inflight_steps', -2.0, bv.inf);

    // ④ token 带
    W('bA', () => plate('A', 0.62, 0.5, COLA, { h: 0.1 }), [-11.75, PT - 0.04, ZHD]);
    W('hdP', () => plate('A.origin_input_ids（prompt，位置 0–9）', X(9) - X(0) + U - 0.1, 0.5, LGREY, { h: 0.04 }), [(X(0) + X(9)) / 2, PT - 0.04, ZHD]);
    W('hdO', () => plate('A.output_ids（位置 10–17，上限 8 个）', X(17) - X(10) + U - 0.1, 0.5, LGREY, { h: 0.04 }), [(X(10) + X(17)) / 2, PT - 0.04, ZHD]);
    W('ltok', () => plate('token', 1.25, 0.6, LGREY, { h: 0.05 }), [-11.75, PT - 0.04, ZTK]);
    W(`lrow|${s.rowRet ? 1 : 0}`, () => (s.rowRet ? ghost(['行 4', '已还'], 1.25, 0.62) : plate('行 4', 1.25, 0.62, LGREY, { h: 0.05 })), [-11.75, PT - 0.04, ZSL]);
    const hlTok = new Set(s.hlTok || []), outHot = new Set(s.outHot || []), slotHot = new Set(s.slotHot || []);
    for (let p = 0; p < 10; p++) {
      const c = hlTok.has(p) ? HOT : PAPER;
      W(`t${p}|${c}`, () => plate(String(PA[p]), U - 0.08, 0.84, c, { h: 0.1 }), [X(p), PT, ZTK]);
    }
    const outN = s.outN || 0;
    for (let k = 0; k < 8; k++) {
      const p = 10 + k;
      if (k < outN) {
        const c = outHot.has(k) ? HOT : GOLD;
        W(`t${p}|${c}`, () => plate(String(AO[k]), U - 0.08, 0.84, c, { h: 0.1 }), [X(p), PT, ZTK]);
      } else W(`t${p}|g`, () => ghost('空', U - 0.08, 0.84), [X(p), PT, ZTK]);
    }
    const kc = s.kc || 0;
    for (let p = 0; p < 17; p++) {
      if (p >= kc) continue;
      if (s.rowRet) W(`s${p}|g`, () => ghost(String(p + 1), U - 0.08, 0.58), [X(p), PT, ZSL]);
      else {
        const c = slotHot.has(p) ? HOT : LGREY;
        W(`s${p}|${c}`, () => plate(String(p + 1), U - 0.08, 0.58, c, { h: 0.06 }), [X(p), PT, ZSL]);
      }
    }
    if (s.noKV) {
      W('s17|nokv', () => ghost('无', U - 0.08, 0.58), [X(17), PT, ZSL]);
      W('nokvL', () => ghost('第 8 个输出：没有 K/V', 3.0, 0.56), [X(17) + 1.0, PT, ZTR]);
    }
    if (s.tree) {
      const [n, m] = s.tree, x0 = BX(0) + 0.04, x1 = BX(n) - 0.04, c = m === 'hot' ? HOT : GREY;
      W(`tree|${n}|${c}`, () => noShadow(K.box(x1 - x0, 0.05, 0.56, c, 0.05)), [(x0 + x1) / 2, PT - 0.04, ZTR]);
      const lab = n === 10 ? '前缀树保管：位置 0–9（槽 1–10）' : '整条交给前缀树：位置 0–16（槽 1–17）';
      const lw = n === 10 ? 7.2 : 7.6, lx = n === 10 ? (x0 + x1) / 2 : x1 - lw / 2 - 0.3;
      W(`treeL|${n}|${c}`, () => plate(lab, lw, 0.5, c, { h: 0.03 }), [lx, PT + 0.01, ZTR]);
    }
    const eTag = (key, text, b, side, z, zEnd, mv) => W(`${key}|${text}|${side}`, () => edgeTag(text, side, zEnd - z), [BX(b), PT - 0.04, z], mv ? HOT : GREY);
    if (s.pp) eTag('pp', `prefix_len = ${s.pp[0]}`, s.pp[0], s.pp[0] === 0 ? 1 : -1, ZQT, ZTK - 0.42, s.pp[1] === 'hot');
    if (s.sto) eTag('sto', `send_token_offset = ${s.sto[0]}`, 10 + s.sto[0], s.sto[0] === 0 ? 1 : -1, ZQT, ZTK - 0.42, s.sto[1] === 'hot');
    if (kc) eTag('kc', `kv_committed_len = ${kc}`, kc, 1, ZQB, ZSL + 0.3, s.kcHot);
    if (s.owned) eTag('own', `owned_kv_len = ${s.owned[0]}`, s.owned[0], -1, ZQB, ZSL + 0.3, s.owned[1] === 'hot');

    // ⑤ 五问卡
    const cards = s.cards || {};
    CQ.forEach(([k, title], i) => {
      W(`cb${i}`, () => noShadow(K.box(CW, 0.05, CDD, GREY, 0.1)), [CX[i], FT, ZCD]);
      W(`ct${i}`, () => plate(title, CW - 0.2, 0.5, PAPER, { h: 0.05 }), [CX[i], PT - 0.04, ZCD - CDD / 2 + 0.33]);
      const c = cards[k];
      if (!c) W(`cr${i}|none`, () => ghost('？', CW - 0.3, 1.2), [CX[i], PT - 0.04, ZCD + 0.3]);
      else {
        const [m, lines] = c;
        W(`cr${i}|${m}|${lines.join('|')}`, () => plate(lines, CW - 0.3, 1.2, m === 'ink' ? INK : GOLD, { h: 0.09 }), [CX[i], PT - 0.04, ZCD + 0.3]);
      }
    });

    // ⑥ 前排：线程 + 函数牌
    W('man', () => person(MAN), [-12.05, PT - 0.04, ZMAN]);
    W('manTag', () => plate('Scheduler 主线程', 2.9, 0.55, NAME, { h: 0.05 }), [-9.75, PT - 0.04, ZMAN]);
    if (s.fn) W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 7.0, 1.3, FNC, { h: 0.1 }), [-9.0, PT - 0.04, ZFN]);
    // 前排变量
    (s.fv || []).forEach(([name, val, m], i) => {
      W(`fvn${i}|${name}`, () => plate(name, 3.5, 0.56, NAME, { h: 0.06 }), [FVN, PT - 0.04, ZF[i]]);
      W(`fvv${i}|${val}|${m || ''}`, () => plate(val, 4.4, 0.56, col3(m), { h: 0.1 }), [FVV, PT - 0.04, ZF[i]]);
    });
    // 包 + token 管
    W('pipe', () => noShadow(K.box(0.95, 0.3, PIZ1 - PIZ0, GREY, 0.06)), [PIPEX, FT, (PIZ0 + PIZ1) / 2]);
    W('pipeL', () => rotPlate('token 管 → Detokenizer', 0.8, 3.4, LGREY, 0.02), [PIPEX, FT + 0.3, PIZ1 - 1.8]);
    if (s.pkg === 'none') W('pkg|none', () => ghost(['这一轮不发：', '没有包'], 4.0, 1.4), [PKX, PT - 0.04, PZ0 + 1.6]);
    else if (s.pkg === 'sent') W('pkg|sent', () => rotPlate('包 1：A', 0.85, 1.4, HOT, 0.1), [PIPEX, FT + 0.3, PIZ0 + 0.8]);
    else if (s.pkg) {
      const { f, hot } = s.pkg, cf = hot === 'f' ? HOT : GOLD, chh = hot === 'h' ? HOT : GOLD;
      W('pkg|base', () => noShadow(K.box(PKW + 0.3, 0.06, 4.75, PAPER, 0.12)), [PKX, FT, PZ0 + 2.35]);
      W('pkg|title', () => plate('一包 BatchTokenIDOutput', PKW - 0.4, 0.46, LGREY, { h: 0.04 }), [PKX, PT - 0.03, PZ0 + 0.3]);
      W(`pkg|rid|${cf}`, () => plate("rids = ['A']", 3.0, 0.56, cf, { h: 0.08 }), [PKX - 2.05, PT - 0.03, PZ0 + 0.95]);
      W(`pkg|fr|${cf}`, () => plate('finished_reasons = [length 8]', 3.95, 0.56, cf, { h: 0.08 }), [PKX + 1.55, PT - 0.03, PZ0 + 0.95]);
      W('pkg|l1', () => plate('output_ids_flat：从 send_token_offset 0 起的 8 个', PKW - 0.4, 0.48, PAPER, { h: 0.02 }), [PKX, PT - 0.03, PZ0 + 1.5]);
      AO.forEach((t, k) => W(`pkg|id${k}|${cf}`, () => plate(String(t), 0.84, 0.56, cf, { h: 0.08 }), [PKX - 3.01 + k * 0.86, PT - 0.03, PZ0 + 2.05]));
      if (f >= 2) {
        W('pkg|l2', () => plate('detokenize_headers：prompt 最后 5 个（只第一包带）', PKW - 0.4, 0.48, PAPER, { h: 0.02 }), [PKX, PT - 0.03, PZ0 + 2.65]);
        PA.slice(5).forEach((t, k) => W(`pkg|h${k}|${chh}`, () => plate(String(t), 0.84, 0.56, chh, { h: 0.08 }), [PKX - 1.72 + k * 0.86, PT - 0.03, PZ0 + 3.2]));
      }
    }
    if (s.vdF) W(`vdF|${s.vdF.t.join('|')}`, () => plate(s.vdF.t, s.vdF.w, 0.5 * s.vdF.t.length + 0.14, INK, { h: 0.08 }), [s.vdF.x, PT - 0.04, s.vdF.z]);
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, col) => wanted.set(key, { make, p, col }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col && it.obj.userData.tint) {
        it.col = w.col;
        K.paint(it.obj.userData.tint, w.col);
        if (it.obj.userData.post) K.paint(it.obj.userData.post, w.col);
      }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 锚点和镜头
  const tokAt = (p) => [X(p), PT + 0.12, ZTK];
  const slotAt = (p) => [X(p), PT + 0.08, ZSL];
  const cardAt = (i) => [CX[i], PT + 0.1, ZCD + 0.3];
  const fvAt = (i) => [FVV, PT + 0.1, ZF[i]];
  const bvAt = (k) => [{ rr: -10.9, rb: -6.6, inf: -2.0 }[k], PT + 0.12, ZV0];
  const qAt = (i) => [QX[i], PT + 0.1, ZQ];
  const procAt = () => [PRX, PT + 0.1, ZQ];
  const tagAt = (b, side, text, z) => [BX(b) + side * (tw(text) / 2 + 0.07), PT + 0.12, z];
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.2];
  const VBACK = (x1 = 2.6) => V(-13, ZRD - 0.6, x1, ZV0 + 0.4);
  const VCARD = (x0, x1, z1 = ZF[3] + 0.4) => V(x0, ZCD - CDD / 2 - 0.2, x1, z1);

  // ── 每一步的底子
  const fnP = ['process_batch_result_prefill(A·P)', '轮 A2 · 处理上一步（A 的 prefill）的结果'];
  const fnD = (r, f) => ['process_batch_result_decode(' + f + ')', '轮 ' + r + ' · 处理上一步的结果'];
  const FV = (fr, fl, ops, lock) => [['A.finished_reason', ...fr], ['A.finished_len', ...fl], ...ops, ['A.lock', ...lock]].map((r) => (r.length === 2 ? [...r, ''] : r));
  const A2 = { round: 'A2', bv: { rr: ['[A]'], rb: ['[A]'], inf: ['2'] }, kc: 11, outN: 0, pp: [0], sto: [0], fn: fnP };
  const fvA2 = (ops = ['[ ]'], opsM = '', lock = '根', lockM = '', fr = ['None']) => FV(fr, ['None'], [['kv_ops', ops[0], opsM]], [lock, lockM]);
  const C2 = (o) => ({ ...A2, ...o, q: o.q || { cells: [['A·D1', '已发射']], proc: [['A·P 的结果', '已拷回 CPU']], badge: ['copy_done'] } });
  const A3 = { round: 'A3', bv: { rr: ['[A]'], rb: ['[A]'], inf: ['2'] }, kc: 12, outN: 1, pp: [10], sto: [0], tree: [10], fn: fnD('A3', 'A·D1') };
  const fvD = (ops = '[ ]', opsM = '', fr = ['None'], fl = ['None'], lock = 'N_A', lockM = '') => FV(fr, fl, [['release_ops', ops, opsM]], [lock, lockM]);
  const A9 = { round: 'A9', bv: { rr: ['[A]'], rb: ['[ ]'], inf: ['1'] }, kc: 17, outN: 7, pp: [10], sto: [0], tree: [10], fn: fnD('A9', 'A·D7') };
  const qA9 = { proc: [['A·D7 的结果', '已拷回 CPU']], badge: ['copy_done'] };
  const FIN = ['FINISH_LENGTH(8)', 'gold'], FL8 = ['8', 'gold'];

  const steps = [
    { title: '轮 A2：先发射，后处理',
      text: '调度器的主循环每转一次叫一轮。一轮里的先后是：收请求 → 排下一批 → 发射给 GPU → 处理上一轮发射的那一步的结果（overlap 调度【默认】）。所以轮 A2 处理 A 的 prefill（记作 A·P）的结果时，A 的第一次 decode（A·D1）已经发射出去了。画面从后到前：轮次条和在途队列；A 的 token 带（下行是它在 req_to_token 行 4 里记的槽号——槽 = KV 池里存一个 token 的 K/V 的位置）；这一轮要回答的五个问题；Scheduler 主线程、A 的几个字段和要发给 Detokenizer 的包。',
      code: ['python/sglang/srt/managers/scheduler.py', 2536, 2548],
      view: V(-13, -7.9, 13, 7.9),
      state: { ...A2, q: { cells: [['A·P', '结果待处理'], ['A·D1', '刚发射']] }, fv: fvA2() },
      notes: [
        { at: qAt(0), title: '在途队列', text: 'inflight_steps：已经发射、结果还没被 CPU 处理的那几步。A·P 在队头，A·D1 刚排到队尾。' },
        { at: tokAt(13), title: 'A.output_ids：8 格', text: 'max_new_tokens = 8【演示参数】。现在一个都没有。' },
        { at: cardAt(2), title: '五问', text: '每一轮处理一步结果都要回答这五个问题；下面逐个演。' },
      ] },
    { title: '取出 A·P；A 还在吗',
      text: '处理从队头取出最早发射的那一步 A·P（inflight_steps.popleft()，scheduler.py:2499）。先逐条查批里的请求还在不在：在 running_reqs（在跑的请求名单）、prefill_launched_reqs 或 chunked_reqs 里就算还在。A 在 running_reqs 里，这一条的结果照常记；发射之后中途离开（被剔、被中止）的请求，这一条什么都不记。',
      code: ['python/sglang/srt/managers/scheduler.py', 5914, 5918],
      view: VBACK(7.6),
      state: { ...A2, q: { cells: [['A·D1', '已发射']], proc: [['A·P 的结果', '还在 GPU 上'], 'hot'] }, bv: { ...A2.bv, rr: ['[A]', 'hot'] }, vdB: { t: ['A 在 running_reqs 里？', '在 → 这一条照常记'], x: 4.1, w: 5.6 }, fv: fvA2() },
      notes: [
        { at: procAt(), title: '正在处理 A·P', text: '橙 = 这一步动的。它的结果此刻还在 GPU 上。' },
        { at: bvAt('rr'), title: 'running_reqs', text: '名单，不是批：A 从轮 A2 起在这上面，直到释放。' },
      ] },
    { title: '① 等：只等 A·P 的拷贝',
      text: 'A·P 的结果（采样出的 token 编号）在 GPU 上；发射时已经排了一次拷回 CPU 的异步拷贝，拷完记下事件 copy_done。copy_done.synchronize() 让主线程停在这里等这个事件：只等 A·P 那份拷贝到了，不等刚发射的 A·D1 算完——拷贝走单独的拷贝流，只排在 A·P 后面（scheduler.py:6664）。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 444, 446],
      view: V(-13, ZRD - 0.6, 1.2, ZCD + CDD / 2 + 0.2),
      state: C2({ q: { cells: [['A·D1', '不等它']], proc: [['A·P 的结果', '已拷回 CPU']], badge: ['copy_done', 'hot'] }, cards: { q1: ['ink', ['copy_done.synchronize()', '只等 A·P 的拷贝']] }, fv: fvA2() }),
      notes: [
        { at: [BDX, PT + 0.1, ZQ], title: 'copy_done', text: 'A·P 那次拷贝完成时记下的事件。橙 = 这一步在等它。' },
        { at: qAt(0), title: 'A·D1 不等', text: 'A·D1 已发射（不保证已算完），它的结果下一轮再处理。' },
        { at: cardAt(0), title: '第一问的结论', text: '墨色牌 = 这一步算出的结论。' },
      ] },
    { title: '② 记：12095 追加进来',
      text: 'next_token_ids.tolist() 把拷回来的结果变成 Python 列表 [12095]（第 474 行）。批里只有 A 一条，它那一个 append 进 A.output_ids，现在 1 个。12095 是“ Paris”【假设：示例输出】。它在序列里是位置 10；它的 K/V 要等 A·D1 把它送进模型才算出来，写进槽 11。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 559, 560],
      view: V(-8.6, ZQT - 0.4, 9.6, ZCD + CDD / 2 + 0.2),
      state: C2({ q: { cells: [['A·D1', '已发射']], proc: [['A·P 的结果', '[12095]']], badge: ['copy_done'] }, outN: 1, outHot: [0], cards: { q1: ['gold', ['只等 A·P']], q2: ['ink', ['.tolist() → [12095]', 'output_ids.append(12095)']] }, fv: fvA2() }),
      notes: [
        { at: tokAt(10), title: '位置 10：12095', text: '橙 = 这一步写进去的。' },
        { at: slotAt(10), title: '槽 11 已经分了', text: '这一轮排 A·D1 时给位置 10 分了槽 11，分配时就记进 kv_committed_len（req.py:246-250）；A·D1 正在往里写 K/V。' },
        { at: cardAt(1), title: '金 = 这一轮已定', text: '第一问上一步答完，结论变金。' },
      ] },
    { title: '③ 判：1 < 8，没结束',
      text: 'update_finish_state 依次查：有没有停止串（没设）、新 token 是不是 EOS 或停止 token（12095 不是）、输出够不够 max_new_tokens。len(output_ids) = 1，没到 8，都不成立：finished_reason 还是 None（None = 没结束）。',
      code: ['python/sglang/srt/managers/req.py', 1525, 1535],
      view: VCARD(-8.6, 3.8),
      state: C2({ outN: 1, cards: { q1: ['gold', ['只等 A·P']], q2: ['gold', ['+ 12095，共 1 个']], q3: ['ink', ['不是 EOS；len 1 对 8', '→ 没到，没结束']] }, fv: fvA2(['[ ]'], '', '根', '', ['None', 'hot']) }),
      notes: [
        { at: cardAt(2), title: '1 对 8', text: '8 = max_new_tokens【演示参数】。' },
        { at: fvAt(0), title: 'finished_reason', text: '这一步读了它（橙），值没变。' },
      ] },
    { title: '⑤ prefill 的结果：排 checkpoint',
      text: '没结束，并且 A 这一条不是 decode 条（A·P 是 prefill 批）→ 往 kv_ops 里排一个 checkpoint_kv_cache(A)：把这次 prefill 算好 K/V 的部分交给前缀树存起来——存一下进度，请求接着跑。只是排上、现在不做，要等下面“发”那一步之后。若已经结束，排的就是 release（整条释放），轮 A9 会看到。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 588, 592],
      view: VCARD(-4.9, 9.3),
      state: C2({ outN: 1, cards: { q1: ['gold', ['只等 A·P']], q2: ['gold', ['+ 12095，共 1 个']], q3: ['gold', ['没结束']], q5: ['ink', ['没结束、是 prefill 条', '→ 排一个 checkpoint']] }, fv: fvA2(['[checkpoint_kv_cache(A)]'], 'hot') }),
      notes: [
        { at: fvAt(2), title: 'kv_ops', text: '这一批每条请求的 KV 操作，按条排队，最后一起做。' },
        { at: cardAt(4), title: 'checkpoint 和 release', text: 'checkpoint：没结束，把算好的交给树，行和锁留着。release：结束了，整条交树、解锁、还行。' },
      ] },
    { title: '④ 发：非流式，不发',
      text: 'stream_then_release 先“发”、后执行 kv_ops（第 423-429 行）。发：A 没结束，是非流式请求（stream=False【默认】）——非流式只在 len(output_ids) 是 50 的倍数时发一次中途包（SGLANG_FORCE_STREAM_INTERVAL = 50【默认】），1 % 50 ≠ 0 → 不发，send_token_offset（已经发到第几个输出）留在 0。流式请求默认每一步都发（stream_interval = 1【默认】）。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 615, 621],
      view: V(0.2, ZQT - 0.4, 13, PIZ1 + 0.3),
      state: C2({ outN: 1, sto: [0, 'hot'], pkg: 'none', cards: { q1: ['gold', ['只等 A·P']], q2: ['gold', ['+ 12095，共 1 个']], q3: ['gold', ['没结束']], q4: ['ink', ['非流式；1 % 50 ≠ 0', '→ 不发']], q5: ['gold', ['checkpoint（排着）']] }, fv: fvA2(['[checkpoint_kv_cache(A)]']) }),
      notes: [
        { at: tagAt(10, 1, 'send_token_offset = 0', ZQT), title: 'send_token_offset = 0', text: '贴在 output_ids 的缝上：缝左边是已经发出去的，现在一个都没有。' },
        { at: [PKX, PT + 0.08, PZ0 + 1.6], title: '没有包', text: '虚线 = 不存在：这一轮 Detokenizer 什么都收不到。' },
      ] },
    { title: '再做 checkpoint：prompt 进树',
      text: '发完（这次没发）才执行 kv_ops：checkpoint(A, up_to = extend_end = 10)，把位置 0–9 的 token 和槽 1–10 交给前缀树保管（树里怎么插见“前缀树”零件），A 的锁随之从根换到新节点 N_A（锁的计数见“锁与逐出”零件）。然后 A.prefix_len = 10：下一次若要再 extend，从位置 10 接着来。kv_committed_len 已经是 11，但交的只是 prefill 算完的这 10 个——槽 11 的 K/V 还在由 A·D1 写。',
      code: ['python/sglang/srt/mem_cache/common.py', 292, 301],
      view: V(-12.9, ZQT - 0.4, 6.6, ZF[3] + 0.4),
      state: C2({ outN: 1, tree: [10, 'hot'], pp: [10, 'hot'], slotHot: RG(0, 9), cards: { q1: ['gold', ['只等 A·P']], q2: ['gold', ['+ 12095，共 1 个']], q3: ['gold', ['没结束']], q4: ['gold', ['不发']], q5: ['gold', ['checkpoint：prompt 进树']] }, fv: fvA2(['[checkpoint_kv_cache(A)]'], '', 'N_A', 'hot') }),
      notes: [
        { at: [(BX(0) + BX(10)) / 2, PT + 0.05, ZTR], title: '前缀树保管 0–9', text: '槽 1–10 从此归树管；A 的行 4 里还记着这些槽号，照常用。' },
        { at: tagAt(10, -1, 'prefix_len = 10', ZQT), title: 'prefix_len：0 → 10', text: 'common.py 第 301 行。' },
        { at: fvAt(3), title: 'A.lock：根 → N_A', text: '锁是路径上的计数，不是开关；这里只看它换到了哪个节点。' },
      ] },
    { title: '轮 A2 收尾：在途减一',
      text: '这一步的结果处理完，_on_step_processed 把这一批里每条请求的在途计数各减 1：A.inflight_steps 从 2（A·P、A·D1 都在途）变成 1（只剩 A·D1）。轮 A9 排批时要看这个数。下一轮再从队头取 A·D1。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 806, 808],
      view: VBACK(2.6),
      state: { ...A2, q: { cells: [['A·D1', '在途']] }, bv: { ...A2.bv, inf: ['1', 'hot'] }, outN: 1, tree: [10], pp: [10], fn: ['_on_step_processed(A·P)', '轮 A2 · 收尾'], cards: { q1: ['gold', ['只等 A·P']], q2: ['gold', ['+ 12095，共 1 个']], q3: ['gold', ['没结束']], q4: ['gold', ['不发']], q5: ['gold', ['checkpoint：prompt 进树']] }, fv: fvA2(['[checkpoint_kv_cache(A)]'], '', 'N_A') },
      notes: [
        { at: bvAt('inf'), title: 'A.inflight_steps：2 → 1', text: '发射时 +1（schedule_batch.py:801-804），处理完 −1。' },
        { at: qAt(0), title: '队里只剩 A·D1', text: '它在轮 A3 被取出。' },
      ] },
    { title: '轮 A3：取出 A·D1，等拷贝',
      text: '轮 A3 照样先排、发射 A·D2（又给位置 11 分了槽 12，kv_committed_len = 12），再从队头取出 A·D1：A 还在 running_reqs 里，照常处理。这回走 decode 的处理函数，第一件事同样是 copy_done.synchronize()：只等 A·D1 的拷贝，不等 A·D2。五张卡清空，重新回答。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1341, 1343],
      view: V(-13, ZRD - 0.6, 2.6, ZCD + CDD / 2 + 0.2),
      state: { ...A3, q: { cells: [['A·D2', '不等它']], proc: [['A·D1 的结果', '已拷回 CPU']], badge: ['copy_done', 'hot'] }, cards: { q1: ['ink', ['copy_done.synchronize()', '只等 A·D1 的拷贝']] }, fv: fvD() },
      notes: [
        { at: [RX(1), PT + 0.12, ZRD], title: '轮 A3', text: '处理 A·D1 的结果。' },
        { at: qAt(0), title: 'A·D2 刚发射', text: '每一轮都是：先发射下一步，再处理上一步。' },
        { at: cardAt(0), title: '换轮，卡片清空', text: '五个问题每轮都重新答。' },
      ] },
    { title: '② 记：25521',
      text: 'decode 一步每条只出 1 个 token：A 这一条是 [25521]，extend 进 A.output_ids，现在 2 个。25521 是 ✨ 的前半【假设：示例输出】，半个字怎么拼回文字见“Detokenizer”零件。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1445, 1447],
      view: V(-8.6, ZQT - 0.4, 9.6, ZCD + CDD / 2 + 0.2),
      state: { ...A3, outN: 2, outHot: [1], q: { cells: [['A·D2', '已发射']], proc: [['A·D1 的结果', '[25521]']], badge: ['copy_done'] }, cards: { q1: ['gold', ['只等 A·D1']], q2: ['ink', ['output_ids.extend([25521])', '共 2 个']] }, fv: fvD() },
      notes: [
        { at: tokAt(11), title: '位置 11：25521', text: '它的 K/V 由正在跑的 A·D2 写进槽 12。' },
      ] },
    { title: '③④⑤：没结束、不发、不存',
      text: '剩下三问照轮 A2 那样答，只是数换了：update_finish_state（第 1448 行）查 len 2 对 8 → 没结束；stream_then_release 先发：非流式、2 % 50 ≠ 0 → 不发；再执行 release_ops：空的。decode 中间步什么 KV 操作都不排，也不 checkpoint——新算的 K/V 先只记在 A 自己的行里，等整条结束时一次交给前缀树。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1515, 1521],
      view: VCARD(-8.6, 9.4),
      state: { ...A3, outN: 2, q: { cells: [['A·D2', '已发射']], proc: [['A·D1 的结果', '[25521]']], badge: ['copy_done'] }, cards: { q1: ['gold', ['只等 A·D1']], q2: ['gold', ['+ 25521，共 2 个']], q3: ['ink', ['len 2 对 8', '→ 没结束']], q4: ['ink', ['非流式；2 % 50 ≠ 0', '→ 不发']], q5: ['gold', ['无：decode 中间步', '不存、不放']] }, fv: fvD('[ ]', 'hot') },
      notes: [
        { at: cardAt(4), title: '为什么 decode 不存', text: '只有没结束的 prefill 条排 checkpoint（第 588 行的条件）；decode 条只在结束时排释放（第 1874、1893 行）。' },
        { at: fvAt(2), title: 'release_ops 是空的', text: '这一轮没有请求结束。' },
      ] },
    { title: '轮 A4–A8：照此类推',
      text: '之后五轮一模一样：每轮先排、发射下一次 decode（多分一个槽），再处理上一次的结果，追加 1 个 token，不结束、不发、不存。轮 A8 处理完 A·D6，A.output_ids 有 7 个；kv_committed_len 到 17（槽 17 给了位置 16）。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1445, 1448],
      view: V(-1.6, ZRD - 0.6, 13, ZQB + 0.4),
      state: { ...A3, round: 'A8', kc: 17, outN: 7, outHot: RG(2, 6), bv: { rr: ['[A]'], rb: ['[A]'], inf: ['1'] }, q: { cells: [['A·D7', '在途']] }, fn: ['process_batch_result_decode', '轮 A4–A8 · 每轮同样五问'], kcHot: true, cards: { q1: ['gold', ['只等 A·D6']], q2: ['gold', ['+ 4226，共 7 个']], q3: ['gold', ['7 < 8：没结束']], q4: ['gold', ['不发']], q5: ['gold', ['无']] }, fv: fvD() },
      notes: [
        { at: tokAt(14), title: '五轮各写一格', text: '101、374、279、1290、4226【假设：示例输出】。' },
        { at: tagAt(17, 1, 'kv_committed_len = 17', ZQB), title: 'kv_committed_len = 17', text: '位置 0–16 都分了槽；位置 16 的 K/V 由 A·D7 写。' },
        { at: [RX(6), PT + 0.12, ZRD], title: '轮 A8', text: '处理 A·D6；这一轮排批时 6 + 1 < 8，A 留在运行批里，于是发射了 A·D7——A 的最后一次前向。' },
      ] },
    { title: '轮 A9 先排：A 被剔出运行批',
      text: '轮 A9 排批时，调度循环先找“在途那一步一记上就满额”的请求：A.inflight_steps = 1（A·D7 在途），已有 7 个输出，7 + 1 ≥ 8 → 把 A 从运行批 running_batch 里剔掉。运行批空了，这一轮什么都不发射。所以 A 的第 8 个输出不会再被送进模型：没有第 9 次前向，它也就没有 K/V。只改了运行批，running_reqs 名单里 A 还在。',
      code: ['python/sglang/srt/managers/scheduler.py', 5998, 6002],
      view: VBACK(5.8),
      state: { ...A9, bv: { rr: ['[A]'], rb: ['[ ]', 'hot'], inf: ['1'] }, q: { cells: [['A·D7', '在途'], { t: ['没有 A·D8', '不发射'], ghost: true }] }, vdB: { t: ['轮 A9 排批：A 在途 1 步，7 + 1 ≥ 8', '→ 剔出运行批；这一轮不发射'], x: 2.3, w: 6.6 }, fn: ['update_running_batch', '轮 A9 · 先排批：剔掉 A'], fv: fvD() },
      notes: [
        { at: [2.3, PT + 0.1, ZQ], title: '7 + 1 ≥ 8', text: 'next_output_finishes_by_length（req.py:1117-1119）；只在 overlap 循环里开（scheduler.py:2495、5984）。' },
        { at: qAt(1), title: '没有第 9 次前向', text: '虚线 = 不存在。' },
        { at: bvAt('rb'), title: '运行批空了', text: 'running_reqs 还是 [A]：剔的是批，不是名单。' },
      ] },
    { title: '取出 A·D7：照常记',
      text: '接着照常处理上一步：取出 A·D7，先查 A 还在不在。运行批里已经没有 A，但 still_in_batch 看的是名单：running_reqs 里还有 A → 这一条照常提交，不跳过。等 copy_done 和前几轮一样。真正中途离开的请求（比如被中止）已经不在名单上，它那一条就跳过。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1399, 1405],
      view: V(-13, ZQ - 0.8, 7.3, ZV0 + 0.4),
      state: { ...A9, q: { ...qA9, proc: [['A·D7 的结果', '已拷回 CPU'], 'hot'] }, bv: { rr: ['[A]', 'hot'], rb: ['[ ]'], inf: ['1'] }, vdB: { t: ['A 在 running_reqs 里？', '在 → 照常提交'], x: 4.05, w: 5.6 }, cards: { q1: ['ink', ['copy_done.synchronize()', '只等 A·D7 的拷贝']] }, fv: fvD() },
      notes: [
        { at: bvAt('rr'), title: '名单里还有 A', text: 'scheduler.py:5909-5918：still_in_batch 查的是 running_reqs 等三份名单。' },
        { at: procAt(), title: 'A·D7 的结果', text: '采样出的是 A 的第 8 个输出。' },
      ] },
    { title: '② 记：13，满 8 个',
      text: 'A·D7 采样出 13（“.”【假设：示例输出】），extend 进 A.output_ids：8 个满了。13 在位置 17：它只是被采样出来，从没被送进模型算过，所以行 4 里位置 17 没有槽、没有 K/V。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1445, 1446],
      view: V(-8.6, ZQT - 0.4, 12.9, ZCD + CDD / 2 + 0.2),
      state: { ...A9, q: qA9, outN: 8, outHot: [7], noKV: true, cards: { q1: ['gold', ['只等 A·D7']], q2: ['ink', ['output_ids.extend([13])', '满 8 个']] }, fv: fvD() },
      notes: [
        { at: tokAt(17), title: '第 8 个：13', text: '橙 = 这一步写进去的。' },
        { at: slotAt(17), title: '位置 17：无 K/V', text: '上一步 A 已被剔出运行批，没有谁会把 13 送进模型。' },
      ] },
    { title: '③ 判：8 ≥ 8，按长度结束',
      text: 'update_finish_state：没有停止串，13 不是 EOS；len(output_ids) = 8 ≥ max_new_tokens 8 → finished_reason = FINISH_LENGTH(length = 8)，finished_len = 8（发出去的输出到第 8 个为止）。',
      code: ['python/sglang/srt/managers/req.py', 1529, 1535],
      view: VCARD(-8.6, 3.8),
      state: { ...A9, q: qA9, outN: 8, noKV: true, cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['ink', ['len 8 对 8 → 到了', 'FINISH_LENGTH(8)']] }, fv: fvD('[ ]', '', ['FINISH_LENGTH(8)', 'hot'], ['8', 'hot']) },
      notes: [
        { at: fvAt(0), title: 'finished_reason', text: 'None → FINISH_LENGTH(8)：从这一刻起 A.finished() 为真。' },
        { at: fvAt(1), title: 'finished_len = 8', text: '发包时 output_ids 只取到这里（req.py:887-891）。' },
      ] },
    { title: '⑤ 结束了：排一个 release',
      text: '结束了 → 往 release_ops 里排 _release_finished_req(A, cache=True)：整条释放，释放前先把有 K/V 的部分交给前缀树。同样只是排上：stream_then_release 会先把包发出去，再执行它。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1893, 1897],
      view: VCARD(-4.9, 9.3),
      state: { ...A9, q: qA9, outN: 8, noKV: true, cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['gold', ['按长度结束']], q5: ['ink', ['结束了 → 排 release', '整条释放']] }, fv: fvD('[_release_finished_req(A)]', 'hot', FIN, FL8) },
      notes: [
        { at: fvAt(2), title: 'release_ops', text: '这一批里结束的请求的释放，排在“发”之后执行（第 1389-1390 行）。' },
      ] },
    { title: '先发：打包',
      text: 'stream_output 里 A 已经结束，必发（第 587-593 行）。把这一条记进包里：rid "A"；从 send_token_offset 0 起的全部输出 = 8 个 token 编号；结束原因 length 8。记完 send_token_offset = 8（8 个都发了）。轮 A2–A8 一次都没发，这是 A 的第一包，也是最后一包。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 623, 634],
      view: V(-0.6, ZQT - 0.4, 13, PIZ1 + 0.3),
      state: { ...A9, q: qA9, outN: 8, outHot: RG(0, 7), noKV: true, sto: [8, 'hot'], pkg: { f: 1, hot: 'f' }, cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['gold', ['按长度结束']], q4: ['ink', ['结束了 → 必发']], q5: ['gold', ['release（排着）']] }, fv: fvD('[_release_finished_req(A)]', '', FIN, FL8) },
      notes: [
        { at: tagAt(18, -1, 'send_token_offset = 8', ZQT), title: 'send_token_offset：0 → 8', text: '缝移到 output_ids 的末尾：8 个都发出去了。' },
        { at: [PKX, PT + 0.1, PZ0 + 2.05], title: '8 个 token 编号', text: '只发编号，不发文字；文字由 Detokenizer 拼。' },
      ] },
    { title: '带上 prompt 的最后 5 个',
      text: '这是 A 第一次发，所以这一条还附一个 header：prompt_tail_ids = prompt 的最后 5 个 token [576, 6722, 315, 9625, 374]（之后的包不再带，req.py:1270-1274）。Detokenizer 拼第一个输出的文字时要参照它左边的几个 token；为什么是 5 个，见“Detokenizer”零件。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 645, 650],
      view: V(-5.6, ZQT - 0.4, 13, PIZ1 + 0.3),
      state: { ...A9, q: qA9, outN: 8, noKV: true, sto: [8], hlTok: RG(5, 9), pkg: { f: 2, hot: 'h' }, cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['gold', ['按长度结束']], q4: ['gold', ['发：一包 1 条']], q5: ['gold', ['release（排着）']] }, fv: fvD('[_release_finished_req(A)]', '', FIN, FL8) },
      notes: [
        { at: tokAt(7), title: '位置 5–9', text: 'header 从 prompt 里取的就是这 5 个（incremental_detokenize.py:90-92）。' },
        { at: [PKX, PT + 0.1, PZ0 + 3.2], title: 'prompt_tail_ids', text: '橙 = 这一步写进包里的。' },
      ] },
    { title: '推进 token 管',
      text: '整批的条都记完，打成一条 BatchTokenIDOutput（本演示只有 A 这一条），send_to_detokenizer.send_output 推进通往 Detokenizer 的管道（底下是 ZMQ【外部】）。Detokenizer 收到后怎么解码成文字，见“Detokenizer”零件。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 343, 357],
      view: V(3.4, PZ0 - 0.6, 13, PIZ1 + 0.4),
      state: { ...A9, q: qA9, outN: 8, noKV: true, sto: [8], pkg: 'sent', cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['gold', ['按长度结束']], q4: ['gold', ['发：一包 1 条']], q5: ['gold', ['release（排着）']] }, fn: ['send_to_detokenizer.send_output', '轮 A9 · 包进管道'], fv: fvD('[_release_finished_req(A)]', '', FIN, FL8) },
      notes: [
        { at: [PIPEX, PT + 0.45, PIZ0 + 0.8], title: '包 1', text: 'Detokenizer 全程收到的第一包。' },
        { at: [PIPEX, PT + 0.35, PIZ1 - 1.8], title: 'B、C 那次', text: '轮 B9 B、C 同一轮结束：一次 stream_output，一包两条；发完再按批里的顺序释放 B、C。' },
      ] },
    { title: '后放①：离开 running_reqs',
      text: '发完才执行 release_ops：request_retirer.release(A)。第一件事是把 A 从它所在的名单 running_reqs 里拿掉，从此 still_in_batch(A) 为假。为什么先发后放？stream_then_release 的说明只写了顺序，源码没说理由。【推断】让结果尽早出门；包里装的是 token 编号的拷贝，之后释放 K/V 不影响它。',
      code: ['python/sglang/srt/managers/scheduler_components/request_retirer.py', 97, 99],
      view: V(-13, ZQ - 0.8, 2.6, ZV0 + 0.4),
      state: { ...A9, q: qA9, bv: { rr: ['[ ]', 'hot'], rb: ['[ ]'], inf: ['1'] }, outN: 8, noKV: true, sto: [8], pkg: 'sent', fn: ['request_retirer.release(A)', '轮 A9 · 后放'], cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['gold', ['按长度结束']], q4: ['gold', ['发：一包 1 条']], q5: ['gold', ['release（正在做）']] }, fv: fvD('[_release_finished_req(A)]', '', FIN, FL8) },
      notes: [
        { at: bvAt('rr'), title: 'running_reqs：[A] → [ ]', text: '_leave_owner_list：A 离开自己所在的那份名单。' },
        { at: procAt(), title: '先发后放', text: 'request_retirer.py:212-223：先 stream()，再 run_release_ops。只有本批没有附加输出时是这个顺序（batch_result_processor.py:1507-1509）。' },
      ] },
    { title: '后放②：17 个交给前缀树',
      text: 'release_kv_cache 先算这条请求名下有 K/V 的长度：owned_kv_len = min(kv_committed_len 17, prompt 10 + 输出 8) = 17，第 8 个输出没有 K/V，不算。然后 checkpoint 交给前缀树：位置 0–16 的 token、槽 1–17（前 10 个树里已经有了；怎么插见“前缀树”零件），A 的锁换到插到的最后一个节点 N_A_out。',
      code: ['python/sglang/srt/mem_cache/common.py', 474, 486],
      view: V(-2.3, ZQT - 0.4, 13, ZQB + 0.4),
      state: { ...A9, q: qA9, bv: { rr: ['[ ]'], rb: ['[ ]'], inf: ['1'] }, outN: 8, noKV: true, sto: [8], pkg: 'sent', tree: [17, 'hot'], owned: [17, 'hot'], slotHot: RG(10, 16), cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['gold', ['按长度结束']], q4: ['gold', ['发：一包 1 条']], q5: ['gold', ['release（正在做）']] }, fn: ['release_kv_cache(A)', '轮 A9 · 后放'], fv: fvD('[_release_finished_req(A)]', '', FIN, FL8, 'N_A_out', 'hot') },
      notes: [
        { at: tagAt(17, -1, 'owned_kv_len = 17', ZQB), title: 'owned_kv_len = 17', text: '归 A 管的长度：req.py:941-948 取 kv_committed_len 和 prompt + finished_len 的小者。' },
        { at: slotAt(13), title: '输出的 7 个槽', text: '槽 11–17 第一次交给前缀树。' },
        { at: slotAt(17), title: '换成 EOS 结束会怎样', text: 'overlap 下排批时还不知道那是 EOS，会多发射一步把它送进模型；释放时 drop_inflight_sampled_tail 丢掉那一位的 K/V（common.py:514-529）。本演示按长度结束，没发生。' },
      ] },
    { title: '后放③：解锁、尾巴、还行',
      text: '交完之后：树保管的那段不归 A 还（第 495 行注释）；放开 A 手里的锁（A.lock → None，计数怎么减见“锁与逐出”零件）；再还“多分配的尾巴”——位置从 owned_kv_len 到 kv_allocated_len 的槽：两者都是 17，尾巴是空的，一个槽都不还；最后把行 4 还给 req_to_token（槽和行的去向见“KV 池与分配器”零件）。A 在调度器这一侧的账到此结清。',
      code: ['python/sglang/srt/mem_cache/common.py', 496, 510],
      view: V(-4.9, ZQT - 0.4, 13, ZF[3] + 0.4),
      state: { ...A9, q: qA9, bv: { rr: ['[ ]'], rb: ['[ ]'], inf: ['1'] }, outN: 8, noKV: true, sto: [8], pkg: 'sent', tree: [17], owned: [17], rowRet: true, cards: { q1: ['gold', ['只等 A·D7']], q2: ['gold', ['+ 13，满 8 个']], q3: ['gold', ['按长度结束']], q4: ['gold', ['发：一包 1 条']], q5: ['gold', ['release（正在做）']] }, fn: ['release_kv_cache(A)', '轮 A9 · 后放'], vdF: { t: ['尾巴 = [owned 17, kv_allocated_len 17)', '→ 空：一个槽都不还'], x: 8.1, z: ZF[1], w: 6.6 }, fv: fvD('[_release_finished_req(A)]', '', FIN, FL8, 'None', 'hot') },
      notes: [
        { at: [8.1, PT + 0.1, ZF[1]], title: '尾巴是空的', text: 'kv_allocated_len = 17（r3_out_same32.txt 里 A 结束时 committed = allocated = 17）。' },
        { at: slotAt(5), title: '行 4 还回', text: '虚线 = A 不再有这一行；槽 1–17 的 K/V 留在树里，等后来的请求借用。' },
        { at: fvAt(3), title: 'A.lock → None', text: 'common.py 第 501-502 行。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: '结果处理：先发、后放',
    intro: '一条请求在调度器这一侧的账：从它第一次前向的结果回来，到它整条结束、离开。用请求 A（10 个 prompt token，max_new_tokens = 8【演示参数】，8 个输出是【假设】的示例）：轮 A2 处理 A 的 prefill 结果，轮 A3–A8 每轮处理一次 decode 结果，轮 A9 处理最后一步、按长度结束，先把包发给 Detokenizer，再释放。GPU 怎么算、树怎么插、槽和行怎么还、文字怎么拼，各归各的零件，这里一句话指过去。本场景另有约定：每一轮的五个问题画成五张卡，墨色牌是这一步刚算出的结论，金色牌是这一轮已经定下的结论。',
    steps, set,
  };
}
