// batch · ScheduleBatch —— 比喻：一只"托盘"。一条请求占托盘里的一竖栏，各个数组是托盘前部并排的几排格子，
// 第 i 格属于第 i 栏的那条请求（张量按批里的下标对齐）。后沿立着名字牌和模式牌。
//
// 部件 → 源码（python/sglang/srt/managers/schedule_batch.py @ adda3cac78）
//   托盘里的请求卡（身份色 + 字母，最多 2 张）  reqs: List[Req]                                      :520
//   模式牌 空 / prefill / decode                 forward_mode：prepare_for_extend 设 EXTEND（:957），prepare_for_decode 设 DECODE（:1730）
//   每栏中间那根长度尺（一格 = 一个 token 位）    seq_lens = extend_end（:967）= prefix_lens（:969）+ extend_lens（:970）：
//                                                prefill 时前 prefix 格是借来的（K/V 已在显存，中性灰），后 extend 格这次新算（蓝）；
//                                                decode 时只有最后一格是这次新算的（每条 1 个 token）
//   seq_lens 一排                                prefill :967 / :1001；decode `self.seq_lens = self.seq_lens + 1` 换新张量（:1771-1773），
//                                                动画里旧的一排抬起淡出、新的一排落下
//   prefix_lens / extend_lens 两排               :969-970，:1001-1002；decode 不用（story.md 7.6：留着旧值），这两排调淡、格子空
//   左列深灰名牌                                 数组的变量名
// 没画的字段：req_pool_indices / out_cache_loc / input_ids——状态里不下发，它们在 kv、r2t、fmap 零件上演。
//
// 状态 { on=true, mode: ''|'extend'|'decode', reqs: [rid…] (0–2), seq: [n…], ext: [n…] }。
// 高亮色 opts.threads.sched（板 S 的小人）只用在"这次前向新算的那几个 token 位"上。on:false = 半透明 + 虚线轮廓的占位。
export const demo = [
  { mode: '', reqs: [], seq: [], ext: [] },
  { mode: 'extend', reqs: ['A'], seq: [10], ext: [10] },
  { mode: 'decode', reqs: ['A'], seq: [11], ext: [] },
  { mode: 'decode', reqs: ['A'], seq: [17] },
  { mode: 'extend', reqs: ['B', 'C'], seq: [10, 10], ext: [2, 2] },
  { mode: 'decode', reqs: ['B', 'C'], seq: [16, 16], ext: [] },
  { on: false },
];

const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const PAPER = '#fffaf0', STEEL = '#ced4da', TAG = '#495057';
const MAXLEN = 17;
const OLD = '#868e96';                 // 长度尺上 K/V 已经在显存里的 token 位（借来的 / 以前算的）

export default function batch(K, opts) {
  const { w, d, color, label, sub } = opts;
  const T = K.THREE, group = new T.Group();
  const HL = opts.threads.sched;
  const TRAY = K.shade(color, 1.75);

  // ── 尺寸：x 方向 = 左列名牌 + 两栏请求；z 方向从后往前 = 名字/模式牌、请求卡、长度尺、三排数组 ──
  const BH = 0.12, TH = 0.04;                        // 底座、托盘底
  const PW = 1.25, xp = -w / 2 + 0.1 + PW / 2;       // 左列名牌
  const CW = 1.42, CG = 0.11;
  const xc0 = xp + PW / 2 + 0.1 + CW / 2;
  const COLS = [xc0, xc0 + CW + CG];
  const zr = (a, b) => ({ z0: a, z1: b, z: (a + b) / 2, d: b - a });
  const HEAD = zr(-d / 2 + 0.1, -d / 2 + 0.95);
  const REQ = zr(-1.95, -1.3);
  const RUL = zr(-1.2, 0.42);
  const ROWS = { seq: zr(0.52, 1.2), pre: zr(1.27, 1.95), ext: zr(2.02, 2.7) };
  const y0 = BH + TH;                                // 托盘面

  const statics = [];                                // on:false 时调淡的常驻部件
  const add = (o, x, y, z, ghostable = true) => { group.add(K.at(o, x, y, z)); if (ghostable) statics.push(o); return o; };

  add(K.box(w, BH, d, color, 0.14), 0, 0, 0);
  // 托盘：一块浅色的盘子，围一圈矮边
  const tz0 = REQ.z0 - 0.07, tz1 = ROWS.ext.z1 + 0.08, tx0 = xp - PW / 2 - 0.04, tx1 = COLS[1] + CW / 2 + 0.05;
  add(K.box(tx1 - tx0, TH, tz1 - tz0, TRAY, 0.08), (tx0 + tx1) / 2, BH, (tz0 + tz1) / 2);
  const RIM = 0.06, RH = 0.08, rimC = K.shade(color, 1.35);
  add(K.box(tx1 - tx0, RH, RIM, rimC, 0.02), (tx0 + tx1) / 2, y0, tz0 + RIM / 2);
  add(K.box(tx1 - tx0, RH, RIM, rimC, 0.02), (tx0 + tx1) / 2, y0, tz1 - RIM / 2);
  add(K.box(RIM, RH, tz1 - tz0, rimC, 0.02), tx1 - RIM / 2, y0, (tz0 + tz1) / 2);
  // 两栏的浅底：每条请求一栏
  for (const xc of COLS) add(K.box(CW, 0.015, tz1 - tz0 - 0.16, PAPER, 0.05, { opacity: 0.55, edges: false }), xc, y0, (tz0 + tz1) / 2);

  // ── 后沿：名字牌（最高）+ 模式牌 ──
  const NH = 0.42, nx0 = -w / 2 + 0.1, nx1 = 0.45;
  add(K.box(nx1 - nx0, NH, HEAD.d, K.shade(color, 0.85), 0.08), (nx0 + nx1) / 2, BH, HEAD.z);
  const nameSilk = K.silk(label || 'ScheduleBatch', nx1 - nx0 - 0.1, HEAD.d - 0.06, { sub, ink: K.inkOn(K.shade(color, 0.85)) });
  add(nameSilk, (nx0 + nx1) / 2, BH + NH + 0.012, HEAD.z, false);
  const mx0 = nx1 + 0.12, mx1 = w / 2 - 0.1, MH = 0.34, mxc = (mx0 + mx1) / 2;
  const modePlate = add(K.box(mx1 - mx0, MH, HEAD.d, PAPER, 0.08), mxc, BH, HEAD.z);
  const modeTxt = {
    '': K.silk('空', mx1 - mx0 - 0.1, HEAD.d - 0.1, { ink: '#868e96', sub: '没有批' }),
    extend: K.silk('prefill', mx1 - mx0 - 0.1, HEAD.d - 0.1, { ink: K.INK, sub: 'EXTEND' }),
    decode: K.silk('decode', mx1 - mx0 - 0.1, HEAD.d - 0.1, { ink: K.INK, sub: 'DECODE' }),
  };
  for (const s of Object.values(modeTxt)) add(s, mxc, BH + MH + 0.012, HEAD.z);

  // ── 左列名牌 ──
  const PH = 0.14;
  const plate = (text, r, o = {}) => {
    const b = add(K.box(PW, PH, r.d - 0.04, TAG, 0.05), xp, y0, r.z);
    const s = add(K.silk(text, PW - 0.06, r.d - 0.08, { ink: '#ffffff', ...o }), xp, y0 + PH + 0.012, r.z);
    return [b, s];
  };
  plate('reqs', REQ);
  const preP = plate('prefix_lens', ROWS.pre), extP = plate('extend_lens', ROWS.ext);
  plate('seq_lens', ROWS.seq);
  const stand = [xp, RUL.z1 - 0.45];                  // 长度尺左边那块空地（1.25 × 1.6）的前半：离后面的 reqs 名牌远一点

  // ── 长度尺：每栏 17 块 token 位小方砖（最长的 seq_lens 是 17），5 块一排、从后往前读；预先摆好，按状态上色 / 隐藏 ──
  const GN = 5, TP = 0.26, TS = 0.21, gz0 = RUL.z0 + 0.12;
  const tileAt = (xc, j) => [xc - (GN - 1) * TP / 2 + (j % GN) * TP, gz0 + Math.floor(j / GN) * TP + TP / 2];
  const zLab = gz0 + Math.ceil(MAXLEN / GN) * TP + 0.26;      // 方砖下面一行：借来几个、新算几个
  const cells = COLS.map((xc) => {
    const a = [];
    for (let j = 0; j < MAXLEN; j++) {
      const m = K.box(TS, 0.1, TS, OLD, 0.03);
      const [x, z] = tileAt(xc, j);
      add(m, x, y0 + 0.015, z);
      a.push(m);
    }
    return a;
  });

  // 会变的内容（请求卡、尺子旁的算式、数组里的数）：每次 set 重建
  const own = [];
  const txt = (t, sw, sd, o) => { const m = K.silk(t, sw, sd, o); own.push(m); return m; };
  const put = (g, o, x, y, z) => { g.add(K.at(o, x, y, z)); return o; };
  function buildBody(st) {
    const g = new T.Group();
    st.reqs.forEach((rid, i) => {
      if (i > 1) return;
      const xc = COLS[i], c = RID[rid] || STEEL;
      put(g, K.box(CW - 0.24, 0.22, REQ.d - 0.14, c, 0.06), xc, y0, REQ.z);
      put(g, txt(rid, CW - 0.4, REQ.d - 0.2, { ink: '#ffffff' }), xc, y0 + 0.232, REQ.z);
      // 方砖下面：借来的 + 新算的
      const n = st.seq[i];
      if (n == null) return;
      let t = null;
      if (st.mode === 'extend' && st.ext[i] != null) t = ['借 ' + (n - st.ext[i]), '新算 ' + st.ext[i]];
      else if (st.mode === 'decode') t = ['已有 ' + (n - 1), '新算 1'];
      if (t) {
        const hw = (CW - 0.12) / 2;
        put(g, txt(t[0], hw - 0.02, 0.42, { ink: TAG }), xc - hw / 2, y0 + 0.02, zLab);
        put(g, txt(t[1], hw - 0.02, 0.42, { ink: K.shade(HL, 0.8) }), xc + hw / 2, y0 + 0.02, zLab);
      }
    });
    // prefix_lens / extend_lens：只有 prefill 时有
    if (st.mode === 'extend') st.reqs.forEach((rid, i) => {
      if (i > 1 || st.seq[i] == null || st.ext[i] == null) return;
      for (const [r, v, hot] of [[ROWS.pre, st.seq[i] - st.ext[i], false], [ROWS.ext, st.ext[i], true]]) {
        put(g, K.box(CW - 0.24, 0.07, r.d - 0.08, hot ? K.shade(HL, 1.7) : PAPER, 0.04), COLS[i], y0, r.z);
        put(g, txt(String(v), CW - 0.4, r.d - 0.12, { ink: K.INK }), COLS[i], y0 + 0.082, r.z);
      }
    });
    return g;
  }
  function buildSeq(st) {
    const g = new T.Group(), r = ROWS.seq;
    st.reqs.forEach((rid, i) => {
      if (i > 1 || st.seq[i] == null) return;
      put(g, K.box(CW - 0.24, 0.09, r.d - 0.06, PAPER, 0.04), COLS[i], y0, r.z);
      put(g, txt(String(st.seq[i]), CW - 0.4, r.d - 0.1, { ink: K.INK }), COLS[i], y0 + 0.102, r.z);
    });
    return g;
  }
  function drop(g) {
    if (!g) return;
    g.parent && g.parent.remove(g);
    g.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
        const k = K.silks.indexOf(o); if (k >= 0) K.silks.splice(k, 1);
      }
    });
  }
  // 调不透明度：记下每个材质原本的不透明度，乘上系数
  function fade(obj, a) {
    obj.traverse((o) => {
      const m = o.material; if (!m) return;
      if (m.userData.a0 == null) m.userData.a0 = m.opacity;
      m.opacity = m.userData.a0 * a;
      m.transparent = m.opacity < 1 || !!m.map;
    });
  }

  // on:false 的虚线轮廓
  const outline = new T.LineSegments(new T.EdgesGeometry(K.rbox(w - 0.04, 0.5, d - 0.04, 0.14), 40),
    new T.LineDashedMaterial({ color: K.shade(color, 0.45), dashSize: 0.16, gapSize: 0.1 }));
  outline.computeLineDistances();
  group.add(outline);

  let body = null, seqRow = null, seqKey = '', bodyKey = '', gen = 0;
  function norm(s) {
    s = s || {};
    const mode = s.mode === 'extend' || s.mode === 'decode' ? s.mode : '';
    return { on: s.on !== false, mode, reqs: (s.reqs || []).slice(0, 2), seq: s.seq || [], ext: s.ext || [] };
  }
  function set(state, animate) {
    const st = norm(state), me = ++gen, ga = st.on ? 1 : 0.4;
    // 常驻部件
    for (const o of statics) fade(o, ga);
    fade(nameSilk, 1);
    outline.visible = !st.on;
    for (const [k, s] of Object.entries(modeTxt)) s.visible = k === st.mode;
    K.paint(modePlate, st.mode ? PAPER : TRAY);
    fade(modePlate, ga * (st.mode ? 1 : 0.5));
    for (const p of [preP, extP]) for (const o of p) fade(o, ga * (st.mode === 'decode' ? 0.4 : 1));
    // 长度尺
    cells.forEach((col, i) => {
      const n = i < st.reqs.length && st.seq[i] != null ? Math.min(MAXLEN, st.seq[i]) : 0;
      const fresh = st.mode === 'decode' ? 1 : st.mode === 'extend' ? Math.min(n, st.ext[i] ?? 0) : 0;
      col.forEach((m, j) => {
        m.visible = j < n;
        K.paint(m, j >= n - fresh ? HL : OLD);
      });
    });
    // 会变的内容
    const bk = JSON.stringify([st.mode, st.reqs, st.ext, st.mode === 'extend' || st.mode === 'decode' ? st.seq : []]);
    const sk = JSON.stringify([st.reqs.length, st.seq]);
    const nb = bk !== bodyKey ? buildBody(st) : null, ns = sk !== seqKey ? buildSeq(st) : null;
    bodyKey = bk; seqKey = sk;
    const ob = nb ? body : null, os = ns ? seqRow : null;
    if (nb) { group.add(nb); body = nb; }
    if (ns) { group.add(ns); seqRow = ns; }
    fade(body, ga); fade(seqRow, ga);
    if (!animate) { drop(ob); drop(os); if (ns) ns.position.y = 0; return; }
    if (nb) fade(nb, 0);
    if (ns) { fade(ns, 0); ns.position.y = 0.35; }
    K.tween(500, (k) => {
      if (me !== gen) { drop(ob); drop(os); return; }
      // 旧的一排抬起淡出，新的一排落下：decode 每轮把 seq_lens 换成一个新数组，不原地改
      if (os) { os.position.y = 0.35 * k; fade(os, ga * (1 - k)); }
      if (ob) fade(ob, ga * (1 - k));
      if (nb) fade(nb, ga * k);
      if (ns) { ns.position.y = 0.35 * (1 - k); fade(ns, ga * k); }
      if (k >= 1) { drop(ob); drop(os); }
    });
  }
  set({}, false);

  const legend = [
    { at: [COLS[0], y0 + 0.22, REQ.z], title: '批里的请求',
      text: '这一轮要一起算的几条请求；下面每个数组的第 i 格都属于第 i 条。',
      ref: ['python/sglang/srt/managers/schedule_batch.py', 520, 520] },
    { at: [tileAt(COLS[1], 7)[0], y0 + 0.115, tileAt(COLS[1], 7)[1]], title: '借来的和新算的',
      text: 'prefill 时每条只算 extend_lens 个，前 prefix_lens 个的 K/V 已在显存里，借用。',
      ref: ['python/sglang/srt/managers/schedule_batch.py', 967, 970] },
    { at: [COLS[1], y0 + 0.09, ROWS.seq.z], title: '换新的数组',
      text: 'decode 每轮把 seq_lens 加 1 换成新数组，不原地改：在途的上一步还在读旧的。',
      ref: ['python/sglang/srt/managers/schedule_batch.py', 1771, 1773] },
    { at: [mxc, BH + MH, HEAD.z], title: '两种模式',
      text: 'prefill 设成 EXTEND（一次算多个 token），decode 设成 DECODE（每条只算 1 个）。',
      ref: ['python/sglang/srt/managers/schedule_batch.py', 956, 957] },
  ];

  return { group, top: y0, stand, set, legend };
}
