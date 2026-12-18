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
      text: '上一步的结果晚一轮处理：先等它拷回 CPU，再把新 token 追加进这条请求的输出。',
      ref: ['python/sglang/srt/managers/scheduler_components/batch_result_processor.py', 1341, 1342] },
    { at: [STOPX, yP + 0.26, RZ[0]], title: '满 8 个就结束',
      text: '输出个数到了 max_new_tokens（本演示设 8）就按长度结束，不再前向。',
      ref: ['python/sglang/srt/managers/req.py', 1529, 1535] },
    { at: [SX[1], yST + EH, IZ], title: '非流式结束才发',
      text: '非流式请求结束时才打包发给 Detokenizer；中途只在输出数是 50 的倍数时发。',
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
