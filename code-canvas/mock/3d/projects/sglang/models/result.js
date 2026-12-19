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
//   ① 最后排：轮次条（轮 2…轮 9，每块下行 = 这一轮处理的是哪一步的结果）
//   ② 处理道：在途队列 inflight_steps → "正在处理"托盘（拷回来的 token 落在上面）→ copy_done；
//      右边两个名单托盘 running_reqs / running_batch，里面放着 A 的字母片（A 在不在名单上一眼看得见）；A.inflight_steps 计数
//   ③ A 的账本：上行是 token（位置 0–9 提示，10–17 输出，上限 8 个），下行是 req_to_token 行 4 里记的槽号（位置 p → 槽 p+1，位置 17 没有）；
//      上方两个指针 prefix_len、send_token_offset 贴在格子之间的缝上；下方是前缀树保管的那段和 kv_committed_len / owned_kv_len；左下是空闲行
//   ④ 处理顺序梯：这一轮依次做的七件事，橙 = 正在做，金 = 已有结论（结论印在下半行），虚 = 还没轮到；prefill 和 decode 的前两件次序不同
//   ⑤ 最前排：Scheduler 主线程 + 函数牌；A 的 finished_reason / finished_len、KV 操作的小队列；前缀树里 A 这一支（锁计数、A.lock 指向哪）；
//      要发给 Detokenizer 的包和 token 管
//
// 部件 → 源码（下面 srt/ = python/sglang/srt/）
//   轮次的先后（先排、发射，再处理上一步）      srt/managers/scheduler.py:2515-2552
//   inflight_steps / popleft                  scheduler.py:2497-2500, 2541；A.inflight_steps：srt/managers/schedule_batch.py:801-808
//   still_in_batch（看名单，不看批）           scheduler.py:5909-5918；batch_result_processor.py:399-404
//   prefill 先查后等 / decode 先等后查          srt/managers/scheduler_components/batch_result_processor.py:438, 446；1342-1343
//   A.output_ids 追加                         batch_result_processor.py:474, 560；1445
//   判结束 / FINISH_LENGTH / finished_len     srt/managers/req.py:1498-1535
//   kv_ops 里排 checkpoint / release_ops 排释放  batch_result_processor.py:588-592；1390, 1893-1897
//   发不发 / 打包 / header / 推进管道          srt/managers/scheduler_components/output_streamer.py:587-618, 623-634, 645-650, 356-357
//   先发后放                                 srt/managers/scheduler_components/request_retirer.py:212-225
//   prefix_len = extend_end（checkpoint）      srt/mem_cache/common.py:286-301
//   kv_committed_len                         req.py:166, 246-250（decode 分配槽时就记上）
//   owned_kv_len / 交树 / 解锁 / 尾巴 / 还行    req.py:930-948；common.py:474-511
//   提示边界再插一次（在 release 的 checkpoint 里） srt/mem_cache/unified_radix_cache.py:2018-2042
//   换锁（checkpoint 里：解旧锁、锁新节点）     unified_radix_cache.py:2060-2074
//   剔出运行批（没有第 9 次前向）               scheduler.py:5994-5998；req.py:1117-1119
//
// 数据：story.md 7.2（提示）、7.3（A 的输出【假设】）、7.5（逐轮时间线、槽号、行号、树、锁计数）、7.7（发给 Detokenizer 的那一包）。
// 槽号、kv_committed_len、kv_allocated_len 照仓库 .review/check 下的树与池逐时刻状态（A 结束时 committed = allocated = 17，finished_len = 8）。
// 轮号照 story 第 10.1 节：A1…A10 → 轮 1…10。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const LGREY = '#e9ecef', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8', GREY = '#ced4da';
  const COLA = RID.A, FNC = '#e9ecef';

  // ── 尺寸
  const SW = 27, SD = 14.2, FT = 0.12, PT = FT + 0.06;
  const U = 1.0, GAPO = 0.5, XP0 = -10.0;                        // 一格宽；提示与输出之间的缝；位置 0 的 x
  const X = (p) => XP0 + p * U + (p >= 10 ? GAPO : 0);
  const BX = (b) => (b <= 0 ? X(0) - U / 2 : b >= 18 ? X(17) + U / 2 : (X(b - 1) + X(b)) / 2);   // 第 b 格左边那条缝
  const ZRD = -6.35, ZQ = -4.45;                                  // 轮次条 / 处理道
  const ZPT = -3.15, ZHD = -2.42, ZTK = -1.7, ZSL = -0.82, ZTR = -0.2, ZQB = 0.5, ZOW = 1.3, ZCP = 2.05;
  const ZLD = ZRD;                                                // 处理顺序梯：和轮次条同一排，在右半
  const ZFN = 2.75, ZOP = 5.2, FDX = 11.4, ZFR = -0.85, ZFL = -0.2; // 函数牌、KV 操作队列；两个字段在账本右端
  const TRX = -1.4, ZROOT = 2.7, ZNP = 3.95, ZNL = 5.65;         // 前缀树：根、提示那一段、输出那片叶子
  const PKX = 7.6, PKZ = 4.6, PIPEX = 12.6, PIZ0 = 2.4, PIZ1 = 7.0;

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
  function rotPlate(text, w, d, col, h = 0.08) {
    const g = new THREE.Group();
    g.add(K.box(w, h, d, col, 0.06));
    g.add(K.at(K.silk(text, w - 0.1, d - 0.2, { ink: K.inkOn(col), rot: true }), 0, h + 0.012, 0));
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  // 名单托盘：上半印名字，下半放 A 的字母片
  function tray(name, w, d) {
    const g = new THREE.Group();
    g.add(K.box(w, 0.05, d, GREY, 0.08));
    g.add(K.at(K.silk(name, w - 0.2, 0.46, { ink: INK }), 0, 0.062, -d / 2 + 0.32));
    g.userData.tint = g.children[0];
    return noShadow(g);
  }
  const chipA = () => plate('A', 0.8, 0.62, COLA, { h: 0.14, ink: '#ffffff' });

  // ── 常驻：地板
  group.add(K.box(SW, FT, SD, K.shade(opts.color, 1.9), 0.2));

  // ── 状态 → 画面（字段都可省；没出现的部件不画）
  //   round  2…9      q { cells: [[行], 'ghost'?], proc: '标题' }   cd  copy_done：''|'hot'
  //   tok    { k, at: 'tray'|'cell'|'pkg' }  正在搬的那个输出（其余 k < outN 的在格子里）
  //   lists  { rr: 1|0, rb: 1|0, hot: 'rr'|'rb' }   inf [n, 'hot'?]
  //   band   画 A 的账本   outN / outHot / hlTok / slotHot / kc / kcHot / pp / sto / tree / owned / noKV / rowRet / lim
  //   free   空闲行：'taken'（4 被 A 拿着）| 'back'（4 还回来）
  //   ld     { k: 'p'|'d', cur, done: { 下标: 结论 } }
  //   fr fl  [值, 模式]   ops { n: 'kv_ops'|'release_ops', card, m }   mt { np, nl, lock: 'root'|'p'|'l'|'none', hot }
  //   pkg    'none' | { ids, hdr, hot }   env 'pkg'|'pipe'   vd [{ t, x, z, w }]   fn [两行]
  const RS = ['A·P', 'A·D1', 'A·D2', 'A·D3', 'A·D4', 'A·D5', 'A·D6', 'A·D7'];
  const RX = (i) => -12.4 + i * 1.6;
  const QX = [-12.2, -10.0], PRX = -6.5, CDX = -3.8, RRX = -0.6, RBX = 2.8, INFX = 7.4;
  const LDN = { p: ['查名单', '等拷贝', '记', '判', '排 KV 操作', '发', '做 KV 操作'], d: ['等拷贝', '查名单', '记', '判', '排 KV 操作', '发', '做 KV 操作'] };
  const LX = (i) => 1.45 + i * 1.83, LW = 1.75, LDD = 1.2;
  const FRX = -10.9, FVX = -7.3;
  const IDX = (k) => 4.6 + k * 0.84, HDX = (k) => 5.3 + k * 0.84;
  const col3 = (m) => (m === 'hot' ? HOT : m === 'gold' ? GOLD : PAPER);

  function build(s, W) {
    // ① 轮次条
    const ci = (s.round || 0) - 2;
    RS.forEach((f, i) => {
      const lines = ['轮 ' + (i + 2), '处理 ' + f];
      if (i > ci) W(`rd${i}|f`, () => ghost(lines, 1.48, 0.95), [RX(i), PT - 0.04, ZRD]);
      else W(`rd${i}|${i === ci ? 'c' : 'p'}`, () => plate(lines, 1.48, 0.95, i === ci ? PAPER : LGREY, { h: 0.1 }), [RX(i), PT - 0.04, ZRD]);
    });
    if (ci >= 0) W('rdf', () => frame(1.62, 1.1, INK), [RX(ci), PT, ZRD]);

    // ② 处理道
    const q = s.q || {};
    W('qname', () => plate('在途 inflight_steps', 4.2, 0.42, NAME, { h: 0.04 }), [(QX[0] + QX[1]) / 2, PT - 0.05, ZQ - 0.82]);
    W('qtray', () => noShadow(K.box(4.4, 0.05, 1.25, GREY, 0.08)), [(QX[0] + QX[1]) / 2, FT, ZQ]);
    (q.cells || []).forEach((c, i) => {
      const [lines, g] = c, key = `qc${i}|${g ? 'g' : ''}|${[].concat(lines).join('/')}`;
      W(key, () => (g ? ghost(lines, 2.0, 1.05) : plate(lines, 2.0, 1.05, PAPER, { h: 0.1 })), [QX[i], PT, ZQ]);
    });
    W('parrow', () => noShadow(K.box(0.6, 0.05, 0.16, DGREY, 0.02, { edges: false })), [-8.6, PT, ZQ]);
    W('ptray', () => noShadow(K.box(3.2, 0.05, 1.6, GREY, 0.08)), [PRX, FT, ZQ]);
    W(`pcap|${q.proc || ''}`, () => plate(q.proc ? '正在处理：' + q.proc : '正在处理：（空）', 3.0, 0.44, LGREY, { h: 0.03 }), [PRX, PT - 0.04, ZQ - 0.5]);
    if (q.wait) W(`pwait|${q.wait}`, () => ghost(q.wait, 2.0, 0.66), [PRX, PT, ZQ + 0.3]);
    if (s.cd !== undefined) W('cd', () => plate('copy_done', 1.9, 0.62, LGREY, { h: 0.08 }), [CDX, PT - 0.04, ZQ], s.cd === 'hot' ? HOT : LGREY);

    if (s.lists) {
      const L = s.lists;
      W('rrT', () => tray('running_reqs', 3.1, 1.6), [RRX, FT, ZQ], L.hot === 'rr' ? HOT : GREY);
      W('rbT', () => tray('running_batch', 3.1, 1.6), [RBX, FT, ZQ], L.hot === 'rb' ? HOT : GREY);
      if (L.rr) W('rrA', chipA, [RRX, PT, ZQ + 0.3]); else W('rrE', () => ghost('空', 1.4, 0.62), [RRX, PT, ZQ + 0.3]);
      if (L.rb) W('rbA', chipA, [RBX, PT, ZQ + 0.3]); else W('rbE', () => ghost('空', 1.4, 0.62), [RBX, PT, ZQ + 0.3]);
    }
    if (s.inf) W(`inf|${s.inf[0]}`, () => tag('A.inflight_steps = ' + s.inf[0]), [INFX, PT - 0.05, ZQ], s.inf[1] === 'hot' ? HOT : GREY);

    // ③ A 的账本
    const outN = s.outN || 0, tok = s.tok;
    const outHot = new Set(s.outHot || []), outTrail = new Set(s.outTrail || []);
    if (s.band) {
      W('bA', () => plate('A', 0.7, 0.7, COLA, { h: 0.14, ink: '#ffffff' }), [-11.8, PT - 0.04, ZTK]);
      W('hdP', () => plate('提示（位置 0–9）', X(9) - X(0) + U - 0.1, 0.5, LGREY, { h: 0.03 }), [(X(0) + X(9)) / 2, PT - 0.04, ZHD]);
      W('hdO', () => plate('输出 A.output_ids（位置 10–17）', X(17) - X(10) + U - 0.1, 0.5, LGREY, { h: 0.03 }), [(X(10) + X(17)) / 2, PT - 0.04, ZHD]);
      W(`lrow|${s.rowRet ? 1 : 0}`, () => (s.rowRet ? ghost('行 4', 1.2, 0.58) : plate('行 4', 1.2, 0.58, LGREY, { h: 0.05 })), [-11.8, PT - 0.04, ZSL]);
      const hlTok = new Set(s.hlTok || []);
      for (let p = 0; p < 10; p++) W(`t${p}`, () => plate(String(PA[p]), U - 0.08, 0.84, PAPER, { h: 0.1 }), [X(p), PT, ZTK], hlTok.has(p) ? HOT : PAPER);
      for (let k = 0; k < 8; k++) if (k >= outN && !(tok && tok.k === k)) W(`te${k}`, () => ghost('空', U - 0.08, 0.84), [X(10 + k), PT, ZTK]);
      W('stop', () => noShadow(K.box(0.08, 0.34, 0.95, DGREY, 0.02)), [BX(18) + 0.12, PT - 0.04, ZTK]);
      const lim = s.lim === 'done';
      W(`lim|${lim ? 1 : 0}`, () => plate(lim ? ['已结束', 'length 8'] : ['上限', '8 个'], 1.5, 1.05, lim ? GOLD : LGREY, { h: 0.08 }), [BX(18) + 1.0, PT - 0.04, ZTK]);
      const kc = s.kc || 0, slotHot = new Set(s.slotHot || []);
      for (let p = 0; p < 17; p++) {
        if (p >= kc) continue;
        if (s.rowRet) W(`s${p}|g`, () => ghost(String(p + 1), U - 0.08, 0.58), [X(p), PT, ZSL]);
        else W(`s${p}`, () => plate(String(p + 1), U - 0.08, 0.58, LGREY, { h: 0.06 }), [X(p), PT, ZSL], slotHot.has(p) ? HOT : LGREY);
      }
      if (s.noKV) W('s17|nokv', () => ghost('无槽', U - 0.08, 0.58), [X(17), PT, ZSL]);
      if (s.tree) {
        const [n, m] = s.tree, x0 = BX(0) + 0.04, x1 = BX(n) - 0.04;
        W(`tree|${n}`, () => noShadow(K.box(x1 - x0, 0.05, 0.5, GREY, 0.05)), [(x0 + x1) / 2, PT - 0.04, ZTR], m === 'hot' ? HOT : GREY);
        const lab = n === 10 ? '前缀树保管：位置 0–9（槽 1–10）' : '前缀树保管：位置 0–16（槽 1–17）';
        W(`treeL|${n}`, () => plate(lab, 6.4, 0.42, LGREY, { h: 0.03 }), [n === 10 ? (x0 + x1) / 2 : x1 - 3.6, PT + 0.01, ZTR], m === 'hot' ? HOT : GREY);
      }
      const eTag = (key, text, b, side, z, zEnd, mv) => W(`${key}|${text}|${side}`, () => edgeTag(text, side, zEnd - z), [BX(b), PT - 0.04, z], mv ? HOT : GREY);
      if (s.pp) eTag('pp', `prefix_len = ${s.pp[0]}`, s.pp[0], s.pp[0] === 0 ? 1 : -1, ZPT, ZTK - 0.42, s.pp[1] === 'hot');
      if (s.sto) eTag('sto', `send_token_offset = ${s.sto[0]}`, 10 + s.sto[0], s.sto[0] === 0 ? 1 : -1, ZPT, ZTK - 0.42, s.sto[1] === 'hot');
      if (kc) eTag('kc', `kv_committed_len = ${kc}`, kc, -1, ZQB, ZSL + 0.3, s.kcHot);
      if (s.owned) eTag('own', `owned_kv_len = ${s.owned[0]}`, s.owned[0], -1, ZOW, ZSL + 0.3, s.owned[1] === 'hot');
      if (s.cpl) eTag('cpl', `cache_protected_len = ${s.cpl[0]}`, s.cpl[0], -1, ZCP, ZSL + 0.3, s.cpl[1] === 'hot');
    }
    // 输出 token：格子里的 + 正在搬的那一个（同一把钥匙，换位置就是"搬"）
    for (let k = 0; k < 8; k++) {
      const moving = tok && tok.k === k;
      if (k >= outN && !moving) continue;
      let p = [X(10 + k), PT, ZTK];
      if (moving && tok.at === 'tray') p = [PRX, PT, ZQ + 0.3];
      const c = moving || outHot.has(k) ? HOT : outTrail.has(k) ? TRAIL : GOLD;
      W(`o${k}`, () => plate(String(AO[k]), U - 0.08, 0.84, PAPER, { h: 0.12 }), p, c);
    }

    // 空闲行
    if (s.free) {
      W('frT', () => plate('空闲行', 1.3, 0.55, NAME, { h: 0.05 }), [-11.95, PT - 0.04, ZQB]);
      for (let j = 0; j < 4; j++) {
        const r = j + 1, gone = r === 4 && s.free === 'taken';
        W(`fr${j}|${gone ? 'g' : ''}`, () => (gone ? ghost(String(r), 0.7, 0.55) : plate(String(r), 0.7, 0.55, LGREY, { h: 0.06 })), [-10.7 + j * 0.8, PT - 0.04, ZQB], r === 4 && s.free === 'back' ? HOT : undefined);
      }
    }

    // ④ 处理顺序梯
    if (s.ld) {
      const { k, cur, done = {} } = s.ld, names = LDN[k];
      names.forEach((nm, i) => {
        const has = done[i] !== undefined, isCur = i === cur;
        const lines = [nm, has ? done[i] : isCur ? '……' : ' '];
        const key = `ld${i}|${nm}|${has ? done[i] : ''}|${isCur ? 'c' : ''}`;
        if (!has && !isCur) W(key, () => ghost(lines, LW, LDD), [LX(i), PT - 0.04, ZLD]);
        else W(key, () => plate(lines, LW, LDD, isCur ? HOT : GOLD, { h: 0.08 }), [LX(i), PT - 0.04, ZLD]);
      });
    }

    // ⑤ 前排：线程 + 函数牌
    W('man', () => person(MAN), [-12.5, PT - 0.04, ZFN]);
    if (s.fn) W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 6.4, 1.15, FNC, { h: 0.1 }), [-8.6, PT - 0.04, ZFN]);
    const field = (key, name, z, v) => {
      if (!v) return;
      W(`${key}v|${v[0]}`, () => plate(`${name} = ${v[0]}`, 4.0, 0.62, PAPER, { h: 0.1 }), [FDX, PT - 0.04, z], col3(v[1]));
    };
    field('fr', 'A.finished_reason', ZFR, s.fr);
    field('fl', 'A.finished_len', ZFL, s.fl);
    if (s.ops) {
      const { n, card, m } = s.ops;
      W(`opn|${n}`, () => plate(n, 3.4, 0.56, NAME, { h: 0.06 }), [FRX, PT - 0.04, ZOP]);
      W('opT', () => noShadow(K.box(3.5, 0.05, 0.8, GREY, 0.08)), [FVX, FT, ZOP]);
      if (card) W(`opc|${card}`, () => plate(card, 3.3, 0.6, PAPER, { h: 0.1 }), [FVX, PT, ZOP], col3(m));
      else W('opc|none', () => ghost('空', 2.0, 0.56), [FVX, PT, ZOP]);
    }

    // 前缀树里 A 这一支
    if (s.mt) {
      const { np, nl, lock, hot } = s.mt;
      W('mtCap', () => plate('前缀树 · 只画 A 这一支', 3.6, 0.5, LGREY, { h: 0.03 }), [TRX + 3.1, PT - 0.04, ZROOT]);
      W('mtRoot', () => noShadow(K.cyl(0.42, 0.1, GREY)), [TRX, FT, ZROOT]);
      W('mtRootL', () => plate('根', 0.6, 0.5, GREY, { h: 0.02 }), [TRX, FT + 0.1, ZROOT]);
      if (np !== undefined) {
        W('mtS1', () => noShadow(K.box(0.1, 0.04, ZNP - ZROOT - 0.8, DGREY, 0.02, { edges: false })), [TRX, FT, (ZROOT + ZNP) / 2 - 0.05]);
        W('mtP', () => plate(['A 的提示那一段', '10 个 · 槽 1–10'], 3.6, 0.95, PAPER, { h: 0.1 }), [TRX, PT - 0.04, ZNP], hot === 'p' ? HOT : PAPER);
        W(`mtPl|${np}`, () => plate('锁计数 ' + np, 1.5, 0.56, LGREY, { h: 0.06 }), [TRX + 2.65, PT - 0.04, ZNP], hot === 'pl' ? HOT : LGREY);
      }
      if (nl !== undefined) {
        W('mtS2', () => noShadow(K.box(0.1, 0.04, ZNL - ZNP - 0.95, DGREY, 0.02, { edges: false })), [TRX, FT, (ZNP + ZNL) / 2]);
        W('mtL', () => plate(['A 的输出那片叶子', '7 个 · 槽 11–17'], 3.6, 0.95, PAPER, { h: 0.1 }), [TRX, PT - 0.04, ZNL], hot === 'l' ? HOT : PAPER);
        W(`mtLl|${nl}`, () => plate('锁计数 ' + nl, 1.5, 0.56, LGREY, { h: 0.06 }), [TRX + 2.65, PT - 0.04, ZNL], hot === 'pl' ? HOT : LGREY);
      }
      if (lock === 'none') W('lockN', () => ghost('A.lock = None', 2.6, 0.58), [TRX - 3.3, PT, ZNP]);
      else W('lockT', () => tag('A.lock →'), [TRX - (lock === 'root' ? 1.55 : 2.95), PT - 0.04, lock === 'root' ? ZROOT : lock === 'p' ? ZNP : ZNL], hot === 'lock' ? HOT : GREY);
    }

    // 包 + token 管
    if (s.pkg) {
      W('pipe', () => noShadow(K.box(1.0, 0.3, PIZ1 - PIZ0, GREY, 0.06)), [PIPEX, FT, (PIZ0 + PIZ1) / 2]);
      W('pipeL', () => rotPlate('token 管 → Detokenizer', 0.85, 3.6, LGREY, 0.02), [PIPEX, FT + 0.3, PIZ1 - 2.0]);
    }
    if (s.pkg === 'none') W('pkg|none', () => ghost(['这一轮不发：', '没有包'], 4.0, 1.4), [PKX, PT - 0.04, PKZ]);
    else if (s.pkg && s.pkg !== 'gone') {
      const { hdr, hot } = s.pkg;
      W('pkg|base', () => noShadow(K.box(7.0, 0.06, 4.1, PAPER, 0.12)), [PKX, FT, PKZ]);
      W('pkg|title', () => plate('一包 BatchTokenIDOutput', 4.6, 0.46, LGREY, { h: 0.04 }), [PKX + 1.0, PT - 0.03, 2.9]);
      W('pkg|rid', chipA, [4.75, PT - 0.03, 3.65]);
      W('pkg|ridL', () => plate('rids', 0.9, 0.42, NAME, { h: 0.04 }), [5.75, PT - 0.03, 3.65]);
      W('pkg|fr', () => plate('finished_reasons：length 8', 4.4, 0.5, PAPER, { h: 0.06 }), [8.55, PT - 0.03, 3.65], hot === 'ids' ? HOT : GOLD);
      W('pkg|l1', () => plate('output_ids：抄了 8 个编号', 5.0, 0.42, LGREY, { h: 0.02 }), [PKX, PT - 0.03, 4.3]);
      AO.forEach((t, k) => W(`pkg|id${k}`, () => plate(String(t), 0.8, 0.56, PAPER, { h: 0.08 }), [IDX(k), PT - 0.03, 4.9], hot === 'ids' ? HOT : GOLD));
      if (hdr) {
        W('pkg|l2', () => plate('detokenize_headers：提示最后 5 个', 5.6, 0.42, LGREY, { h: 0.02 }), [PKX, PT - 0.03, 5.55]);
        PA.slice(5).forEach((t, k) => W(`pkg|h${k}`, () => plate(String(t), 0.8, 0.56, PAPER, { h: 0.08 }), [HDX(k), PT - 0.03, 6.15], hot === 'hdr' ? HOT : GOLD));
      }
    }
    if (s.env) W('env', () => plate(['包 1', 'A'], 1.3, 0.95, PAPER, { h: 0.14 }), s.env === 'pipe' ? [PIPEX, FT + 0.3, PIZ0 + 0.8] : [4.75, PT + 0.03, 2.9], s.env === 'pipe' ? HOT : GOLD);

    (s.vd || []).forEach((v, i) => W(`vd${i}|${v.t.join('|')}`, () => plate(v.t, v.w, 0.52 * v.t.length + 0.14, INK, { h: 0.08 }), [v.x, PT - 0.04, v.z]));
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
    K.tween(520, (k) => { if (me === gen) step(k); });
  }

  // ── 锚点和镜头
  const tokAt = (p) => [X(p), PT + 0.12, ZTK];
  const slotAt = (p) => [X(p), PT + 0.08, ZSL];
  const ldAt = (i) => [LX(i), PT + 0.1, ZLD];
  const qAt = (i) => [QX[i], PT + 0.1, ZQ];
  const procAt = () => [PRX, PT + 0.1, ZQ + 0.3];
  const tagAt = (b, side, text, z) => [BX(b) + side * (tw(text) / 2 + 0.07), PT + 0.12, z];
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.0];

  // ── 每一步的底子
  const LST = { rr: 1, rb: 1 };
  const B2 = { round: 2, lists: LST, band: true, kc: 11, outN: 0, pp: [0], free: 'taken', fn: ['process_batch_result_prefill(A·P)', '轮 2 · 处理 A 的 prefill 的结果'] };
  const qB2 = { cells: [[['A·D1', '已发射']]], proc: 'A·P 的结果' };
  const LP = (cur, done) => ({ k: 'p', cur, done });
  const LD = (cur, done) => ({ k: 'd', cur, done });
  const dP = { 0: '在', 1: '拷回了', 2: '+12095', 3: '没结束', 4: 'checkpoint', 5: '不发', 6: '提示进树' };
  const pick = (o, n) => Object.fromEntries(Object.entries(o).filter(([i]) => +i < n));
  const KVOP = (m = '') => ({ n: 'kv_ops', card: 'checkpoint_kv_cache(A)', m });
  const B3 = { round: 3, lists: LST, inf: [2], band: true, kc: 12, outN: 1, pp: [10], sto: [0], tree: [10], free: 'taken',
    fr: ['None'], fl: ['None'], ops: { n: 'release_ops' }, mt: { np: 1, lock: 'p' }, cd: '', pkg: 'none',
    fn: ['process_batch_result_decode(A·D1)', '轮 3 · 处理 A·D1 的结果'] };
  const B9 = { round: 9, lists: { rr: 1, rb: 0 }, inf: [1], band: true, kc: 17, outN: 7, pp: [10], sto: [0], tree: [10], free: 'taken',
    fr: ['None'], fl: ['None'], ops: { n: 'release_ops' }, mt: { np: 1, lock: 'p' }, cd: '',
    fn: ['process_batch_result_decode(A·D7)', '轮 9 · 处理 A·D7 的结果'] };
  const q9 = { cells: [[['没有新的', '前向'], 1]], proc: 'A·D7 的结果' };
  const d9 = { 0: '拷回了', 1: '在', 2: '+13，满 8 个', 3: 'length 8', 4: '排释放', 5: '发：包 1' };
  const FIN = ['FINISH_LENGTH(8)', 'gold'], FL8 = ['8', 'gold'];
  const REL = (m = '') => ({ n: 'release_ops', card: '_release_finished_req(A)', m });
  const E9 = { ...B9, q: q9, outN: 8, noKV: true, lim: 'done', fr: FIN, fl: FL8, ops: REL() };

  const steps = [
    { title: '轮 2：先发射，后处理',
      text: '调度器的主循环转一次叫一轮。前向（模型算一遍）的名字照请求记：A·P 是 A 的 prefill（把提示里还没算过的 token 一次算完；A 没有可借的前缀，10 个全算），A·D1 是 A 的第 1 次 decode（再出一个 token）。本演示里一轮的先后是：收请求 → 排下一批 → 发射（把前向交给 GPU 排队）→ 处理上一轮发射的那一步。所以轮 2 先发射 A·D1，再回头处理 A·P 的结果。',
      code: ['python/sglang/srt/managers/scheduler.py', 2541, 2548],
      view: V(-13.3, ZRD - 0.6, -3.5, ZQ + 0.9),
      state: { round: 2, q: { cells: [[['A·P', '结果待处理']], [['A·D1', '刚发射']]] } },
      notes: [
        { at: [RX(0), PT + 0.12, ZRD], title: '轮 2 处理 A·P', text: 'A 在轮 1 到达、轮 9 结束。每块下行写的是这一轮处理哪一步的结果：轮 2 处理 A·P，轮 3 处理 A·D1……轮 9 处理 A·D7。' },
        { at: qAt(0), title: '在途队列', text: 'inflight_steps：已经发射、结果还没被 CPU 处理的那几步。发射时排到队尾（第 2541 行），处理时从队头取（第 2548 行）：A·P 排在队头。' },
        { at: qAt(1), title: 'A·D1 已发射', text: '调度器只知道它已发射；GPU 多半还在算，不保证已算完。' },
      ] },
    { title: '取出 A·P，先查名单',
      text: '处理从队头取出 A·P（inflight_steps.popleft()，scheduler.py:2499），走 prefill 的处理函数。它先逐条查批里的请求还在不在：在 running_reqs（在跑的请求名单）等三份名单里就算在。A 的字母片在 running_reqs 托盘里 → 这一条照常记。',
      code: ['python/sglang/srt/managers/scheduler.py', 5909, 5918],
      view: V(-8.3, ZRD - 0.6, 4.5, ZQ + 1.9),
      state: { round: 2, q: { cells: [[['A·D1', '已发射']]], proc: 'A·P 的结果', wait: '结果待拷回' }, cd: '', lists: { ...LST, hot: 'rr' },
        ld: LP(0, {}), fn: ['process_batch_result_prefill(A·P)', '轮 2 · 处理 A 的 prefill 的结果'],
        vd: [{ t: ['A 在 running_reqs 里？', '在 → 这一条照常记'], x: -0.6, z: ZQ + 1.55, w: 4.8 }] },
      notes: [
        { at: [RRX, PT + 0.2, ZQ + 0.3], title: 'A 在名单上', text: 'running_reqs 是名单，不是批：A 从轮 2 起在这上面，直到释放。旁边的 running_batch 才是运行批：每轮一起排 decode 的那几条。' },
        { at: [-0.6, PT + 0.1, ZQ + 1.55], title: '不在名单上的', text: '另两份名单是 prefill_launched_reqs、chunked_reqs（右边代码）。发射之后已离开三份名单的请求——结束后被释放、被退让（显存不够请回等待队列）、被中止（被取消）——这一条什么都不记。' },
        { at: ldAt(0), title: '这一轮要做的七件事', text: '从左到右是 prefill 处理函数里的先后：橙 = 正在做，金 = 已有结论（印在下半行），虚线 = 还没轮到。' },
        { at: procAt(), title: '结果待拷回', text: '此刻还没等拷贝，下一步才等。' },
      ] },
    { title: '等：只等 A·P 的拷贝',
      text: 'A·P 采样出的 token 编号在 GPU 上；发射时已经在单独的 copy 流（流 = GPU 上一条按顺序执行的指令队列）上排了一次拷回 CPU，拷完记下事件 copy_done。copy_done.synchronize() 让主线程停在这里等它：只等 A·P 那份拷贝，不等刚发射的 A·D1。拷回来的是 [12095]，落在托盘上。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 444, 446],
      view: V(-13.3, ZRD - 0.6, 4.3, ZQ + 0.9),
      state: { round: 2, q: { cells: [[['A·D1', '不等它']]], proc: 'A·P 的结果' }, cd: 'hot', lists: LST, tok: { k: 0, at: 'tray' },
        ld: LP(1, pick(dP, 1)), fn: B2.fn },
      notes: [
        { at: [CDX, PT + 0.1, ZQ], title: 'copy_done', text: 'A·P 那次拷贝完成时记下的事件。橙 = 这一步在等它。' },
        { at: procAt(), title: '12095 拷回来了', text: '它是 A 的第 1 个输出 token，12095 是“ Paris”。A 的 8 个输出都是示例，真实模型没跑过【假设】。' },
        { at: qAt(0), title: 'A·D1 不等', text: '这份拷贝排上时只等 forward 流（排前向计算的那条流）里已排的 A·P（scheduler.py:6664），A·D1 是之后才排的。它的结果下一轮再处理。' },
      ] },
    { title: 'A 的账本：token 和槽',
      text: '先认一下 A 的账本。上行是 token：位置 0–9 是提示，10–17 留给 A.output_ids（最多 8 个）。下行是 req_to_token（一条请求一行）第 4 行：位置 p 的 K/V（模型算出、之后每步要读的缓存）存在 KV 池的哪个槽；位置从 0 数、槽从 1 数（槽 0 是占位），所以位置 p 在槽 p + 1。',
      code: ['python/sglang/srt/managers/req.py', 246, 250],
      view: V(-12.4, ZPT - 0.5, 10.0, ZQB + 0.5),
      state: { ...B2, q: qB2, cd: '', ld: LP(-1, pick(dP, 2)), tok: { k: 0, at: 'tray' }, kcHot: true, slotHot: [10] },
      notes: [
        { at: slotAt(10), title: '槽 11 已经分了', text: 'kv_committed_len 记的是已提交的 K/V 到第几个位置。普通 decode 一分到槽就记上（右边代码），所以本演示里它总等于已分到槽的位置数：轮 2 排 A·D1 时给位置 10 分了槽 11，它此刻是 11；槽 11 的 K/V 归已发射的 A·D1 写，不保证已写完。' },
        { at: tagAt(0, 1, 'prefix_len = 0', ZPT), title: 'prefix_len = 0', text: '匹配时它 = 命中长度；A 进来时树是空的，命中 0。之后每次 checkpoint 会更新它。' },
        { at: [-10.7 + 3 * 0.8, PT, ZQB], title: '行 4 被 A 拿着', text: '空闲行从列表尾部拿（1 2 3 4，A 拿走 4）。右边代码框里的 slots 指的是槽。KV 池 32 个槽、4 行【假设】。' },
      ] },
    { title: '记：12095 落进位置 10',
      text: 'next_token_ids.tolist() 把拷回来的结果变成 Python 列表（第 474 行），批里只有 A 一条，它那一个 append 进 A.output_ids：托盘上的 12095 搬进位置 10，现在 1 个。它的 K/V 要等 A·D1 把它送进模型才算出来，写进槽 11。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 558, 560],
      view: V(-8.3, ZQ - 0.9, 8.4, ZTK + 0.6),
      state: { ...B2, q: qB2, cd: '', ld: LP(2, pick(dP, 2)), tok: { k: 0, at: 'cell' } },
      notes: [
        { at: tokAt(10), title: '位置 10：12095', text: '橙 = 这一步写进去的。' },
        { at: ldAt(1), title: '“等拷贝”有了结论', text: '变金，下半行印着结论。' },
      ] },
    { title: '判：1 个，没到上限',
      text: 'update_finish_state 依次查：有没有停止串（没设）、新 token 是不是 EOS（表示“说完了”的 token）或停止 token（12095 不是）、输出够不够 max_new_tokens。len(output_ids) = 1，没到上限 8：都不成立，A.finished_reason 还是 None（None = 没结束）。',
      code: ['python/sglang/srt/managers/req.py', 1525, 1535],
      view: V(-0.3, ZHD - 0.4, 13.4, ZQB + 0.9),
      state: { ...B2, q: qB2, cd: '', ld: LP(3, pick(dP, 3)), outN: 1, fr: ['None', 'hot'], fl: ['None'],
        vd: [{ t: ['len 1 对上限 8', '→ 没到，没结束'], x: 11.1, z: ZQB + 0.35, w: 4.4 }] },
      notes: [
        { at: [BX(18) + 1.0, PT + 0.1, ZTK], title: '上限 8', text: '格子到这道挡板为止：max_new_tokens = 8【演示参数】。' },
        { at: [FDX, PT + 0.1, ZFR], title: 'finished_reason', text: '这一步读了它（橙），值没变。' },
      ] },
    { title: '排：checkpoint 入队',
      text: '没结束，而且 A 这一条不是 decode 条（A·P 是 prefill 批）→ 往 kv_ops 里排一个 checkpoint_kv_cache(A)：把 prefill 算好 K/V 的那段交给前缀树（按 token 序列存 K/V，同前缀的后来者可借用）——存一下进度，请求接着跑。只是排上，现在不做：要等“发”之后。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 588, 592],
      view: V(-12.6, ZFN - 0.7, -1.0, ZOP + 0.6),
      state: { ...B2, q: qB2, cd: '', ld: LP(4, pick(dP, 4)), outN: 1, fr: ['None'], fl: ['None'], ops: KVOP('hot') },
      notes: [
        { at: [FVX, PT + 0.15, ZOP], title: 'kv_ops', text: '这一批每条请求的 KV 操作，按条排队，最后一起做。卡片落进队列 = 排上了。' },
        { at: ldAt(4), title: 'checkpoint 和释放', text: 'checkpoint：没结束，把算好的交给树，行和锁留着。释放：结束了，交树、解锁、还行（轮 9 会看到）。' },
      ] },
    { title: '发：非流式，这一轮不发',
      text: '接下来 stream_then_release 先“发”、后执行 kv_ops。“发”= 把新 token 的编号打包给 Detokenizer（把编号拼成文字的进程）。A 没结束、是非流式请求（客户端只要最后的全文）：默认每 50 个 token 中途发一次、结束时再发一次。1 % 50 ≠ 0 → 不发；A 只有 8 个输出，所以只在结束时发。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 615, 618],
      view: V(-0.5, ZPT - 0.5, 13.4, PIZ1),
      state: { ...B2, q: qB2, cd: '', ld: LP(5, pick(dP, 5)), outN: 1, fr: ['None'], fl: ['None'], ops: KVOP(), sto: [0, 'hot'], pkg: 'none' },
      notes: [
        { at: tagAt(10, 1, 'send_token_offset = 0', ZPT), title: 'send_token_offset = 0', text: '贴在输出格的缝上：缝左边是已经发出去的，现在一个都没有。' },
        { at: [PKX, PT + 0.08, PKZ], title: '没有包', text: '虚线 = 不存在：这一轮 Detokenizer 什么都收不到。' },
        { at: [PKX + 1.3, PT + 0.08, PKZ + 0.35], title: '非流式为什么还中途发', text: 'stream=False、SGLANG_FORCE_STREAM_INTERVAL = 50 都是默认值。源码只注释了"每 N 个 token 发一次中间结果"（environ.py:791），没写为什么；可能是为了输出很长时让 Detokenizer 分批解码，不必在结束时一次解一大段【推断】。' },
      ] },
    { title: '做 checkpoint：提示进树',
      text: '发完（这次没发）才执行 kv_ops：checkpoint 交到位置 extend_end = 10 为止（第 292 行），也就是位置 0–9、槽 1–10，前缀树里长出“A 的提示那一段”（怎么插见“前缀树”零件）。A.lock 从根换到这一段，锁计数 = 1：有人锁着的节点，显存不够时也不会被删掉腾槽（见“锁与逐出”零件）。',
      code: ['python/sglang/srt/mem_cache/common.py', 298, 301],
      view: V(-12.4, ZPT - 0.5, 3.6, ZNP + 0.6),
      state: { ...B2, q: qB2, cd: '', ld: LP(6, pick(dP, 6)), outN: 1, fr: ['None'], fl: ['None'], ops: KVOP('hot'), tree: [10, 'hot'], pp: [10, 'hot'], slotHot: RG(0, 9), pkg: 'none', sto: [0], inf: [2],
        mt: { np: 1, lock: 'p', hot: 'p' } },
      notes: [
        { at: [(BX(0) + BX(10)) / 2, PT + 0.05, ZTR], title: '前缀树保管 0–9', text: '槽 1–10 从此归树管；A 的行 4 里还记着这些槽号，照常用。kv_committed_len 此刻是 11，但交的只是 prefill 算完的这 10 个——槽 11 归已发射的 A·D1 写。' },
        { at: tagAt(10, -1, 'prefix_len = 10', ZPT), title: 'prefix_len：0 → 10', text: '它不是“定死的命中长度”：每次 checkpoint 之后设成 extend_end（这次 prefill 算到哪）；本演示里也正好是交给树的长度。前缀树场景里它 = 命中长度，那是匹配时的初值。' },
        { at: [TRX - 2.95, PT + 0.1, ZNP], title: 'A.lock：根 → 提示那一段', text: '原来指向根（根上不计数）。锁是路径上的计数，不是开关。' },
      ] },
    { title: '轮 2 收尾：在途减一',
      text: '结果处理完，_on_step_processed 把这一批每条请求的在途计数各减 1：A.inflight_steps 从 2（A·P、A·D1 都在途）变成 1（只剩 A·D1）。轮 9 排批时要看这个数。下一轮再从队头取 A·D1。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 806, 808],
      view: V(-13.3, ZRD - 0.6, 10.0, ZQ + 0.9),
      state: { ...B2, q: { cells: [[['A·D1', '在途']]] }, inf: [1, 'hot'], sto: [0], cd: '', ld: LP(-1, dP), outN: 1, fr: ['None'], fl: ['None'], ops: { n: 'kv_ops' }, tree: [10], pp: [10], pkg: 'none',
        mt: { np: 1, lock: 'p' }, fn: ['_on_step_processed(A·P)', '轮 2 · 收尾'] },
      notes: [
        { at: [INFX, PT + 0.12, ZQ], title: 'A.inflight_steps：2 → 1', text: '发射时 +1（schedule_batch.py:801-804），处理完 −1。' },
        { at: qAt(0), title: '队里只剩 A·D1', text: '它在轮 3 被取出。' },
      ] },
    { title: '轮 3：先等拷贝，再查名单',
      text: '轮 3 照样先排、发射 A·D2，再从队头取出 A·D1。这回走 decode 的处理函数，次序和 prefill 那个相反：先 copy_done.synchronize()，只等 A·D1 的拷贝、不等 A·D2；再查 A 还在不在名单上——在。拷回来的是 [25521]。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1341, 1343],
      view: V(-13.3, ZRD - 0.6, 6.0, ZQ + 0.9),
      state: { ...B3, q: { cells: [[['A·D2', '不等它']]], proc: 'A·D1 的结果' }, cd: 'hot', tok: { k: 1, at: 'tray' }, ld: LD(1, { 0: '拷回了' }), lists: { ...LST, hot: 'rr' } },
      notes: [
        { at: [RX(1), PT + 0.12, ZRD], title: '轮 3', text: '处理 A·D1 的结果。' },
        { at: ldAt(0), title: 'decode：先等后查', text: 'prefill 的处理函数先查名单（第 438 行）再等拷贝（第 446 行）；decode 的先等（第 1342 行）再查（第 1343 行）。顺序梯换成 decode 的顺序，七件事重新答。' },
        { at: procAt(), title: '25521', text: '示例输出：一个空格加 ✨ 的前两个字节，故意设成拆开的字符，给“Detokenizer”零件用【假设】。' },
      ] },
    { title: '记：25521 落进位置 11',
      text: '本演示不开投机解码（先猜几个 token、再一次验证），decode 一步每条只出 1 个 token：A 这一条是 [25521]，extend 进 A.output_ids，现在 2 个。用 extend 不用 append，是因为开了投机解码时一步可能出好几个。它的 K/V 由已发射的 A·D2 写进槽 12。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1444, 1448],
      view: V(-8.3, ZQ - 0.9, 8.4, ZSL + 0.4),
      state: { ...B3, q: { cells: [[['A·D2', '已发射']]], proc: 'A·D1 的结果' }, tok: { k: 1, at: 'cell' }, ld: LD(2, { 0: '拷回了', 1: '在' }), slotHot: [11] },
      notes: [
        { at: tokAt(11), title: '位置 11：25521', text: '橙 = 这一步写进去的。' },
        { at: slotAt(11), title: '槽 12', text: '轮 3 排 A·D2 时分给位置 11 的，kv_committed_len 随之 11 → 12。' },
      ] },
    { title: '判、排、发、做：都没事',
      text: '剩下四件照轮 2 那样答：len 2 对 8 → 没结束；没结束的 decode 条什么 KV 操作都不排；先发：非流式、2 % 50 ≠ 0 → 不发；再执行 release_ops：空的（这几行）。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1515, 1521],
      view: V(0.4, ZRD - 0.7, 13.4, ZQ + 0.9),
      state: { ...B3, q: { cells: [[['A·D2', '已发射']]], proc: 'A·D1 的结果' }, outN: 2, outHot: [1], ld: LD(-1, { 0: '拷回了', 1: '在', 2: '+25521', 3: '没结束', 4: '不排', 5: '不发', 6: '无事可做' }),
        ops: { n: 'release_ops', m: 'hot' } },
      notes: [
        { at: ldAt(6), title: 'release_ops 是空的', text: '这一轮没有请求结束，也不存进度：decode 算出的 K/V 先只记在 A 自己的行里，等整条结束时一起交给前缀树。decode 的处理函数里这个队列叫 release_ops（第 1390 行），和 prefill 那边的 kv_ops 是两个函数各自的局部变量。' },
        { at: ldAt(4), title: '为什么不排', text: '只有没结束的 prefill 条排 checkpoint；decode 条只在结束时排释放（第 1893-1897 行）。' },
      ] },
    { title: '轮 4–8：照此类推',
      text: '之后五轮一模一样：每轮先排、发射下一次 decode（多分一个槽），再处理上一次的结果，追加 1 个 token，不结束、不排、不发。轮 8 处理完 A·D6，A.output_ids 有 7 个；轮 8 排批时 6 + 1 < 8，A 留在运行批里，于是发射了 A·D7——A 的最后一次前向。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1445, 1448],
      view: V(-13.3, ZRD - 0.6, 10.0, ZQB + 0.5),
      state: { ...B3, round: 8, kc: 17, outN: 7, outHot: RG(2, 6), kcHot: true, inf: [1], q: { cells: [[['A·D7', '在途']]] }, cd: '', ld: LD(-1, { 0: '拷回了', 1: '在', 2: '+4226', 3: '没结束', 4: '不排', 5: '不发', 6: '无事可做' }),
        fn: ['process_batch_result_decode', '轮 4–8 · 每轮同样七件事'] },
      notes: [
        { at: tokAt(14), title: '五轮各落一格', text: '101、374、279、1290、4226【假设】。' },
        { at: tagAt(17, -1, 'kv_committed_len = 17', ZQB), title: 'kv_committed_len = 17', text: '位置 0–16 都分了槽；位置 16 的 K/V 归已发射的 A·D7 写。' },
        { at: qAt(0), title: 'A·D7 在途', text: '它在轮 9 被处理。' },
      ] },
    { title: '轮 9 先排：A 被剔出运行批',
      text: '轮 9 排批时，先找“在途那一步一记上就到上限”的请求：A 已确认 7 个输出，第 8 个还在途（A·D7），7 + 1 ≥ 8 → 把 A 从运行批 running_batch 里剔掉（这几行）。运行批空了，这一轮不发射，A 的第 8 个输出不会再被送进模型、也就没有 K/V。running_reqs 名单里 A 还在。',
      code: ['python/sglang/srt/managers/scheduler.py', 5998, 6002],
      view: V(-4.5, ZRD - 0.6, 11.4, ZQ + 0.9),
      state: { ...B9, q: { cells: [[['A·D7', '在途']], [['没有 A·D8', '不发射'], 1]] }, lists: { rr: 1, rb: 0, hot: 'rb' }, outN: 7,
        fn: ['update_running_batch', '轮 9 · 先排批：剔掉 A'], vd: [{ t: ['A：已确认 7 个 + 在途 1 个 ≥ 8', '→ 剔出运行批，这一轮不发射'], x: 7.2, z: ZRD, w: 7.4 }], ld: undefined },
      notes: [
        { at: [RBX, PT + 0.15, ZQ + 0.3], title: '运行批空了', text: 'A 的字母片离开 running_batch；running_reqs 里还在：剔的是批，不是名单。' },
        { at: [7.2, PT + 0.1, ZRD], title: '没有第 9 次前向', text: 'next_output_finishes_by_length（req.py:1117-1119）；只在 overlap 循环（CPU 处理和 GPU 计算重叠着跑的主循环）里开（scheduler.py:2495、5984）。' },
      ] },
    { title: 'A·D7：先等，再查名单',
      text: '接着照常处理上一步：取出 A·D7，先等 copy_done（和前几轮一样），再逐条查 A 还在不在。运行批里已经没有 A，但查的是名单：running_reqs 里还有 A → 这一条照常提交，不跳过。拷回来的是 [13]。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1341, 1343],
      view: V(-8.3, ZRD - 0.6, 4.5, ZQ + 0.9),
      state: { ...B9, q: q9, cd: 'hot', tok: { k: 7, at: 'tray' }, lists: { rr: 1, rb: 0, hot: 'rr' }, ld: LD(1, { 0: '拷回了' }) },
      notes: [
        { at: [RRX, PT + 0.2, ZQ + 0.3], title: '名单里还有 A', text: 'still_in_batch 查的是 running_reqs 等三份名单（scheduler.py:5909-5918）。真正离开了的请求（结束后被释放、被退让、被中止）不在名单上，它那一条才跳过（第 1399-1402 行）。' },
        { at: procAt(), title: '13', text: 'A 的第 8 个输出“.”【假设】。' },
      ] },
    { title: '记：13 落进位置 17',
      text: '13 extend 进 A.output_ids：8 个满了。它在位置 17：只是被采样出来，从没被送进模型算过，所以行 4 里位置 17 没有槽、没有 K/V。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1444, 1446],
      view: V(-8.3, ZQ - 0.9, 10.0, ZSL + 0.4),
      state: { ...B9, q: q9, tok: { k: 7, at: 'cell' }, noKV: true, ld: LD(2, { 0: '拷回了', 1: '在' }) },
      notes: [
        { at: tokAt(17), title: '第 8 个：13', text: '橙 = 这一步写进去的。' },
        { at: slotAt(17), title: '位置 17：无槽', text: 'A 上一步已被剔出运行批，没有谁会把 13 送进模型。' },
      ] },
    { title: '判：8 个到上限，按长度结束',
      text: 'update_finish_state：没有停止串，13 不是 EOS；len(output_ids) = 8 ≥ max_new_tokens 8 → finished_reason = FINISH_LENGTH(length = 8)，finished_len = 8（发出去的输出到第 8 个为止）。从这一刻起 A.finished() 为真。',
      code: ['python/sglang/srt/managers/req.py', 1529, 1535],
      view: V(-0.3, ZHD - 0.4, 13.4, ZQB + 0.9),
      state: { ...B9, q: q9, outN: 8, noKV: true, lim: 'done', ld: LD(3, { 0: '拷回了', 1: '在', 2: '+13，满 8 个' }), fr: ['FINISH_LENGTH(8)', 'hot'], fl: ['8', 'hot'] },
      notes: [
        { at: [BX(18) + 1.0, PT + 0.1, ZTK], title: '已结束', text: '格子满到挡板：按长度结束。' },
        { at: [FDX, PT + 0.1, ZFR], title: 'finished_reason', text: 'None → FINISH_LENGTH(8)。' },
        { at: [FDX, PT + 0.1, ZFL], title: 'finished_len = 8', text: '发包时 output_ids 只取到这里（req.py:887-891）。' },
      ] },
    { title: '排：释放入队',
      text: '结束了 → 往 release_ops 里排 _release_finished_req(A, cache=True)：整条释放，释放前先把有 K/V 的部分交给前缀树。同样只是排上：stream_then_release 会先把包发出去，再执行它。',
      code: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1893, 1897],
      view: V(-12.6, ZFN - 0.7, -1.0, ZOP + 0.6),
      state: { ...E9, ld: LD(4, pick(d9, 4)), ops: REL('hot') },
      notes: [
        { at: [FVX, PT + 0.15, ZOP], title: 'release_ops', text: '这一批里结束的请求的释放，“发”之后才执行（第 1390、1515-1521 行）。' },
      ] },
    { title: '发：把 8 个编号抄进包',
      text: 'stream_then_release 先发。A 已经结束，必发（output_streamer.py:587-593）。把这一条记进包里：请求号 rid "A"、结束原因 length 8、从 send_token_offset 0 起的全部 8 个输出编号。轮 2–8 一次都没发，这是 A 的第一包，也是最后一包。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 623, 634],
      view: V(-0.5, ZPT - 0.5, 13.4, PIZ1),
      state: { ...E9, ld: LD(5, pick(d9, 5)), outHot: RG(0, 7), sto: [8, 'hot'], pkg: { hot: 'ids' }, env: 'pkg' },
      notes: [
        { at: tagAt(18, -1, 'send_token_offset = 8', ZPT), title: 'send_token_offset：0 → 8', text: '缝移到输出格的末尾：8 个都发出去了。' },
        { at: [IDX(3), PT + 0.1, 4.9], title: '8 个编号', text: '编号是抄过去的，A 的账本里一个不少。只发编号，不发文字；文字由 Detokenizer 拼。' },
      ] },
    { title: '包里带上提示的最后 5 个',
      text: '这是 A 第一次发，所以这一条还附一个 header：提示的最后 5 个 token [576, 6722, 315, 9625, 374]（只第一包带，req.py:1270-1274）。Detokenizer 拼第一个输出的文字时要参照它左边的几个 token；为什么是 5 个，见“Detokenizer”零件。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 645, 650],
      view: V(-5.6, ZPT - 0.5, 13.4, PIZ1),
      state: { ...E9, ld: LD(5, pick(d9, 5)), sto: [8], hlTok: RG(5, 9), pkg: { hdr: true, hot: 'hdr' }, env: 'pkg' },
      notes: [
        { at: tokAt(7), title: '位置 5–9', text: 'header 从提示里取的就是这 5 个（incremental_detokenize.py:90-92）。' },
        { at: [HDX(2), PT + 0.1, 6.15], title: '提示尾巴', text: '橙 = 这一步写进包里的。' },
      ] },
    { title: '包推进 token 管',
      text: '整批的条都记完，打成一包 BatchTokenIDOutput（本演示这一包只有 A 一条），send_to_detokenizer.send_output 推进 token 管：Scheduler 通往 Detokenizer 进程的管道，底下是 ZMQ【外部】。Detokenizer 收到后怎么拼成文字，见“Detokenizer”零件。',
      code: ['python/sglang/srt/managers/scheduler_components/output_streamer.py', 356, 357],
      view: V(3.6, ZFN - 0.6, 13.4, PIZ1),
      state: { ...E9, ld: LD(-1, d9), sto: [8], pkg: 'gone', env: 'pipe', fn: ['send_to_detokenizer.send_output', '轮 9 · 包进管道'] },
      notes: [
        { at: [PIPEX, PT + 0.5, PIZ0 + 0.8], title: '包 1', text: 'Detokenizer 全程收到的第一包。B、C 在轮 19 同一轮结束时也是一次发、一包两条。' },
        { at: tokAt(16), title: '包里是拷贝', text: '包里装的是编号的拷贝，之后释放 K/V 不影响它。' },
      ] },
    { title: '放：A 离开 running_reqs',
      text: '发完才执行 release_ops：request_retirer.release(A)。第一件事是把 A 从它所在的名单 running_reqs 里拿掉，从此查名单查不到 A。为什么先发后放？源码只规定了这个顺序（request_retirer.py:212-225），没写理由；可能是为了让结果尽早出门，包里是编号的拷贝、释放不影响它【推断】。',
      code: ['python/sglang/srt/managers/scheduler_components/request_retirer.py', 97, 99],
      view: V(-3.0, ZRD - 0.6, 13.4, ZQ + 0.9),
      state: { ...E9, ld: LD(6, d9), sto: [8], lists: { rr: 0, rb: 0, hot: 'rr' }, env: 'pipe', pkg: 'gone', fn: ['request_retirer.release(A)', '轮 9 · 后放'] },
      notes: [
        { at: [RRX, PT + 0.15, ZQ + 0.3], title: 'running_reqs 空了', text: '_leave_owner_list：A 离开自己所在的那份名单。' },
        { at: ldAt(6), title: '最后一件：做 KV 操作', text: '只有本批没有附加输出时是先发后放（batch_result_processor.py:1507-1509）；本演示没有附加输出。' },
      ] },
    { title: '放：17 个交给前缀树',
      text: 'release_kv_cache 先算出 A 名下有 K/V 的长度 owned_kv_len = 17（第 8 个输出没有 K/V，不算），然后 checkpoint 交给前缀树（这几行）：位置 0–16、槽 1–17。提示的 10 个早在轮 2 进了树，新增的是 7 个输出那片叶子（树枝末端、下面没再挂东西的节点；槽 11–17）。',
      code: ['python/sglang/srt/mem_cache/common.py', 484, 486],
      view: V(-5.6, ZTK - 0.5, 8.6, ZNL + 0.6),
      state: { ...E9, ld: LD(6, d9), sto: [8], lists: { rr: 0, rb: 0 }, env: 'pipe', pkg: 'gone', tree: [17, 'hot'], owned: [17, 'hot'], slotHot: RG(10, 16),
        mt: { np: 1, nl: 1, lock: 'l', hot: 'l' }, fn: ['release_kv_cache(A)', '轮 9 · 后放'] },
      notes: [
        { at: tagAt(17, -1, 'owned_kv_len = 17', ZQB), title: 'owned_kv_len = 17', text: 'req.py:941-948 取 kv_committed_len 和“提示 + finished_len”的小者。' },
        { at: [TRX, PT + 0.15, ZNL], title: '新叶：A 的输出', text: '槽 11–17 第一次交给前缀树。同一次 checkpoint 里提示还会在边界再插一次，见“前缀树”“锁与逐出”零件。' },
        { at: [TRX - 2.95, PT + 0.1, ZNL], title: 'A.lock 换到叶子', text: 'checkpoint 里先解旧锁、再锁新节点（unified_radix_cache.py:2060-2074）：两段的锁计数都是 1。' },
      ] },
    { title: '放：解锁，尾巴是空的',
      text: '交完之后，A 自己要还的只有树没收下的那段 [cache_protected_len, owned_kv_len)：交树时 cache_protected_len 设成了 17，这段是空的。接着放开 A 的锁：路径上的锁计数各减 1，两段都归 0，A.lock = None。最后“多分配的尾巴” [17, 17) 也是空的。',
      code: ['python/sglang/srt/mem_cache/common.py', 495, 505],
      view: V(-6.0, ZFN - 0.6, 11.2, ZNL + 0.6),
      state: { ...E9, ld: LD(6, d9), sto: [8], lists: { rr: 0, rb: 0 }, env: 'pipe', pkg: 'gone', tree: [17], owned: [17], mt: { np: 0, nl: 0, lock: 'none', hot: 'pl' },
        cpl: [17, 'hot'], fn: ['release_kv_cache(A)', '轮 9 · 后放'], vd: [{ t: ['[cache_protected_len 17, owned 17) → 空', '尾巴 [owned 17, kv_allocated_len 17) → 空'], x: 7.4, z: PKZ, w: 7.4 }] },
      notes: [
        { at: [TRX + 2.65, PT + 0.1, ZNP], title: '锁计数归 0', text: '提示那一段和输出那片叶子都没人锁了：之后显存不够时，没锁的叶子可以被逐出（见“锁与逐出”零件）。' },
        { at: tagAt(17, -1, 'cache_protected_len = 17', ZCP), title: 'cache_protected_len = 17', text: '树保管的长度：checkpoint 交树时设的（unified_radix_cache.py:2078）。它左边的槽归树管，不归 A 还（第 495 行注释）。' },
        { at: [7.4, PT + 0.1, PKZ], title: '这两段什么时候不空', text: '前一段：树只收按页对齐的部分，一页装多个 token（page_size > 1）时凑不满一页的尾巴由请求自己还。后一段：按 EOS 之类的停止 token 结束时，overlap 已经多发射了一步、多分了一个槽（第 555-558 行注释），在这里还掉。本演示按长度结束、一页一个 token，两段都空。' },
      ] },
    { title: '放：行 4 还回，账结清',
      text: '最后把行 4 还给 req_to_token：空闲行回到 1 2 3 4。行 4 里的旧槽号不清，下一个拿到行 4 的请求会逐格覆盖。槽 1–17 的 K/V 留在树里，等后来的请求借用（槽和行的去向见“KV 池与分配器”零件）。A 在调度器这一侧的账到此结清。',
      code: ['python/sglang/srt/mem_cache/common.py', 506, 511],
      view: V(-12.6, ZPT - 0.5, 9.0, ZQB + 0.5),
      state: { ...E9, ld: LD(-1, { ...d9, 6: '释放完' }), sto: [8], lists: { rr: 0, rb: 0 }, env: 'pipe', pkg: 'gone', tree: [17], owned: [17], rowRet: true, free: 'back', mt: { np: 0, nl: 0, lock: 'none' },
        fn: ['release_row(A)', '轮 9 · 账结清'] },
      notes: [
        { at: [-10.7 + 3 * 0.8, PT + 0.1, ZQB], title: '行 4 回到空闲行', text: '还到列表尾部；B、C 进来时一次切走尾部两个 [3, 4]，B 得 3、C 得 4。' },
        { at: slotAt(5), title: '行 4 不再归 A', text: '虚线 = A 不再有这一行；树里的槽号还在。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: '结果处理：记、判、发、放',
    intro: '调度器每一轮都要处理上一轮发射的那一步的结果：等它拷回 CPU、记下新 token、判断结束没有、决定发不发给 Detokenizer、给 K/V 存进度或释放。用请求 A 走一遍：轮 2 处理它的 prefill，轮 3–8 各处理一次 decode，轮 9 处理最后一步、按长度结束（A 的 8 个输出是示例【假设】）。结束时先发包、再释放：源码只规定了这个顺序、没写理由，下面说到理由的地方都标【推断】。',
    steps, set,
  };
}
