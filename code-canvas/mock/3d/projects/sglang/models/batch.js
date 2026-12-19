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
      text: 'prefill 每条只算 extend_lens 个，前缀的 K/V 已在显存。',
      ref: ['python/sglang/srt/managers/schedule_batch.py', 967, 970] },
    { at: [COLS[1], y0 + 0.09, ROWS.seq.z], title: '换新的数组',
      text: 'decode 每轮 seq_lens 加 1 换新数组：在途的上一步还在读旧的。',
      ref: ['python/sglang/srt/managers/schedule_batch.py', 1771, 1773] },
    { at: [mxc, BH + MH, HEAD.z], title: '两种模式',
      text: 'prefill 设 EXTEND，一次算多个；decode 每条只算 1 个。',
      ref: ['python/sglang/srt/managers/schedule_batch.py', 956, 957] },
  ];

  return { group, top: y0, stand, set, legend };
}

// ───────────────────────── 进入内部：两条被放行的请求怎么拼成一组数组；decode 时每轮怎么换一份新数组 ─────────────────────────
//
// 画面：
//   左后：两张 Req 卡（B 在后、C 在前）。一格 = 一个 token（位置 0–9），下面贴着 prefix_len / extend_end 两条缝上的名牌，
//         上面的 extend_len 括住这次要算的两格；后来多一排槽号（这条请求在 req_to_token 那一行里记的槽）
//   右：批（ScheduleBatch）的托盘，一个字段一排：最左小牌 = 在哪（列表 / CPU / pinned / GPU），深灰名牌 = 字段名，
//         后面是格子，格子下面的色条 + 字母 = 这一格属于批里哪一条；再往右是"还有谁指着这块数据"的名牌（BC·P 那次前向、在途快照）
//   decode 换新数组时，旧数组往右挪开、仍被那块名牌指着；新数组落在字段名旁边
//   前排：KV 池与分配器、FutureMap 两个别的零件（只画拿回来的结果）；函数牌 + Scheduler 主线程
//
// 部件 → 源码（路径从仓库根写起；srt/ = python/sglang/srt/）
//   Req 卡的 token 格         full_untruncated_fill_ids = origin_input_ids + output_ids    srt/managers/req.py:389, 400-403
//   prefix_len / extend_end   这次算 [prefix_len, extend_end)                                srt/managers/req.py:405, 548；srt/mem_cache/common.py:260；
//                                                                                             srt/managers/scheduler_components/prefill_admission.py:1666
//   extend_len                现算的属性 extend_end − prefix_len                             srt/managers/req.py:1121-1123
//   托盘的各排                 ScheduleBatch 的字段（默认 None）                                srt/managers/schedule_batch.py:516-640
//   prefill 时逐排填           prepare_for_extend                                             srt/managers/schedule_batch.py:956-1205
//   行和槽                     alloc_for_extend / alloc_for_decode（交"KV 池与分配器"）        srt/mem_cache/allocation.py:445-622, 769-830
//   "BC·P 那次前向借用"         ForwardBatch 借用批里的同一个张量                               srt/model_executor/forward_batch_info.py:513, 1136-1142
//   "在途快照"                  batch.copy() 放进在途队列，带 seq_lens_cpu                      srt/managers/scheduler.py:2541；srt/managers/schedule_batch.py:1999-2038
//   decode 换新数组            seq_lens = seq_lens + 1 等                                       srt/managers/schedule_batch.py:1766-1777
//   input_ids 从 FutureMap 取  resolve_forward_inputs                                         srt/managers/overlap_utils.py:149-177
// 颜色按 model-spec 第十一节；本场景另有约定：Req 卡底色和格子下面的色条是请求的身份色（B 紫、C 棕）。
// 数据：story.md 7.2、7.5、7.6 的 B1、B2（BC·P、BC·D1）；行号、槽号与 .review/check/r3_out_same32.txt 的 T7、T9 一致。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const COL = RID, LGREY = '#e9ecef', DGREY = '#868e96', NAME = TAG, GOLD = '#e0b34a', GREY = STEEL;
  const FNC = K.shade(color, 1.65), LINEC = K.shade(color, 0.5);

  // ── 尺寸
  const SW = 28, SD = 15.6, FT = 0.12, PT = FT + 0.06;
  // Req 卡
  const CX0 = -13.6, CU = 0.95, CX1 = CX0 + 0.3 + 10 * CU + 0.3, CD = 4.45;
  const CZ0 = { B: -7.6, C: -2.95 };
  const cx = (p) => CX0 + 0.3 + (p + 0.5) * CU, cseam = (b) => CX0 + 0.3 + b * CU;
  const zH = (w) => CZ0[w] + 0.38, zT = (w) => CZ0[w] + 1.38, zS = (w) => CZ0[w] + 2.06, zP = (w) => CZ0[w] + 2.75, zE = (w) => CZ0[w] + 4.09, zL = (w) => CZ0[w] + 3.42;
  // 托盘
  const TX0 = -2.45, TX1 = 13.75, BADGE = -1.8, NAMEL = -1.15, XA = 2.7, TU = 0.98, XO = XA + 2 * TU + 0.62, HW = 2.9, SCX = 7.3;
  const ROWZ = (i) => -7.0 + 0.98 * i, TZ0 = -7.6, TZ1 = ROWZ(9) + 0.62;
  const cellX = (i, split) => XA + (i + 0.5) * TU + (split && i >= 2 ? 0.4 : 0);
  const oldX = (i) => XO + (i + 0.5) * TU;
  const ROWS = [
    ['reqs', 'reqs', '列表'], ['mode', 'forward_mode', ''], ['pre', 'prefix_lens', '列表'], ['ext', 'extend_lens', '列表'],
    ['seq', 'seq_lens', 'GPU'], ['seqc', 'seq_lens_cpu', 'CPU'], ['pin', 'prefill_input_ids_cpu', 'pinned'], ['ids', 'input_ids', 'GPU'],
    ['rpi', 'req_pool_indices', 'GPU'], ['ocl', 'out_cache_loc', 'GPU'],
  ];
  const RI = Object.fromEntries(ROWS.map((r, i) => [r[0], i]));
  const rz = (k) => ROWZ(RI[k]);
  // 前排
  const KVX = [2.2, 7.6], FMX = [8.1, 13.6], BOXZ = [2.95, 6.0];
  const VX0 = -8.4;                                  // 结果牌的默认 x（左前方空地）

  // ── 数据（story.md 7.2 / 7.6）
  const PB = [16141, 304, 825, 3409, 13, 576, 6722, 315, 6323, 374], PC = [16141, 304, 825, 3409, 13, 576, 6722, 315, 15344, 374];
  const TOK = { B: PB, C: PC };
  const SLOT = { B: [1, 2, 3, 4, 5, 6, 7, 8, 18, 19], C: [1, 2, 3, 4, 5, 6, 7, 8, 20, 21] };
  const ROW = { B: 3, C: 4 };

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
  function frame(w, d, col, t = 0.08) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, col, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  const TD = 0.5;
  function tag(text, w = tw(text), d = TD) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  // 贴在一条缝上的名牌：牌子在缝的左边，一根短杆从牌子指到 token 格
  function edgeTag(text, dz) {
    const g = new THREE.Group(), w = tw(text), t = tag(text, w);
    g.add(K.at(t, -(w / 2 + 0.07), 0, 0));
    const post = K.box(0.1, 0.05, Math.abs(dz), GREY, 0.02, { edges: false });
    g.add(K.at(post, 0, 0.02, dz / 2));
    g.userData.tint = t.userData.tint;
    g.userData.post = post;
    return noShadow(g);
  }
  // 平躺的折线；hi = 架高（连线从字段牌连到格子，架在别的东西上面）
  function line(pts, col = LINEC, wd = 0.12, th = 0.06) {
    const g = new THREE.Group(), [x0, z0] = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], lx = Math.abs(b[0] - a[0]), lz = Math.abs(b[1] - a[1]);
      if (lx + lz < 0.01) continue;
      g.add(K.at(K.box(Math.max(lx, wd), th, Math.max(lz, wd), col, 0.01, { edges: false }), (a[0] + b[0]) / 2 - x0, 0, (a[1] + b[1]) / 2 - z0));
    }
    const [xe, ze] = pts[pts.length - 1];
    g.add(K.at(K.box(0.22, th, 0.22, col, 0.03, { edges: false }), xe - x0, 0, ze - z0));
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 一格：上面是值，下面贴一条身份色 + 字母（这格属于哪一条）
  function cell(val, who, col, w = TU - 0.08) {
    const g = new THREE.Group();
    g.add(plate(String(val), w, 0.56, col, { h: 0.1 }));
    if (who) g.add(K.at(plate(who, w, 0.34, COL[who], { h: 0.04 }), 0, 0, 0.45));
    g.userData.tint = g.children[0].userData.tint;
    return noShadow(g);
  }

  // ── 常驻：地板、托盘、两张卡的底、两个别的零件
  group.add(K.box(SW, FT, SD, K.shade(color, 1.85), 0.2));
  group.add(K.at(noShadow(K.box(TX1 - TX0, 0.04, TZ1 - TZ0, K.shade(color, 1.6), 0.12)), (TX0 + TX1) / 2, FT, (TZ0 + TZ1) / 2));
  group.add(K.at(K.silk('ScheduleBatch · 批', 3.2, 0.34, { ink: K.shade(color, 0.6) }), TX1 - 1.75, FT + 0.052, TZ0 - 0.2));
  for (const [x, t] of [[KVX, ['KV 池与分配器', '别的零件：行和槽从这里要']], [FMX, ['FutureMap', '别的零件：上一步采样出的 token']]]) {
    const bx = (x[0] + x[1]) / 2, bw = x[1] - x[0];
    group.add(K.at(noShadow(K.box(bw, 0.06, BOXZ[1] - BOXZ[0], K.shade(color, 1.45), 0.12)), bx, FT, (BOXZ[0] + BOXZ[1]) / 2));
    group.add(K.at(K.silk(t[0], bw - 0.4, 0.46, { ink: INK }), bx, FT + 0.072, BOXZ[0] + 0.4));
    group.add(K.at(K.silk(t[1], bw - 0.4, 0.4, { ink: K.shade(color, 0.45) }), bx, FT + 0.072, BOXZ[0] + 0.88));
  }

  // ── 状态 → 画面（字段都可省）
  //   round / fn            轮次牌；函数牌 + Scheduler 主线程
  //   card { B: [...], C: [...] }   这一步读的部件：'pl' prefix_len、'ee' extend_end、'el' extend_len、't' 位置 8、9 的 token 格
  //   el                    显示 extend_len 名牌        slots  1 = 显示 req_to_token 那一行的槽号，'hot' = 这一步刚写
  //   rows { 键: { c: [[值, 谁]…] | 'none', id 张量身份（同 id 的格子会滑动）, hot: 'all' | [i], gold, split, name, badge,
  //               nameHot, dim, old: { c, id }, hold: 名牌字, holdHot } }    不写的排 = None（虚线格）
  //   mode [值, 'hot'|'gold']   sc { ent: [值, 模式], sum: [值, 模式] }   reqsEmpty  reqs 变成 []
  //   kv [行…] KV 池的结果牌   fm 1 | 'hot'  FutureMap 的两格     wires [[点…]…]  从字段牌连到格子的橙线     vd { t, x, z, w }  结果牌
  function build(s, W) {
    // 函数牌、轮次
    if (s.round) W(`round|${s.round}`, () => plate(s.round, 1.8, 0.6, PAPER, { h: 0.06, dash: INK }), [-12.5, PT - 0.04, 2.35]);
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.6, 1.2, FNC, { h: 0.1 }), [-10.6, PT - 0.04, 6.7]);
      W('man', () => person(MAN), [-7.2, PT - 0.04, 6.65]);
      W('manTag', () => plate('Scheduler 主线程', 2.7, 0.55, NAME, { h: 0.05 }), [-4.9, PT - 0.04, 6.7]);
    }
    // Req 卡
    for (const w of s.noCards ? [] : ['B', 'C']) {
      const hot = new Set((s.card || {})[w] || []);
      W(`c${w}.base`, () => noShadow(K.box(CX1 - CX0, 0.05, CD, K.shade(COL[w], 1.78), 0.12)), [(CX0 + CX1) / 2, FT, CZ0[w] + CD / 2]);
      W(`c${w}.let`, () => plate(w, 0.62, 0.58, COL[w], { h: 0.1 }), [CX0 + 0.62, PT - 0.07, zH(w)]);
      W(`c${w}.name`, () => tag('origin_input_ids'), [CX0 + 1.18 + tw('origin_input_ids') / 2, PT - 0.03, zH(w)], GREY);
      TOK[w].forEach((t, p) => {
        const c = p >= 8 && hot.has('t') ? HOT : p < 8 ? LGREY : PAPER;
        W(`c${w}.t${p}|${t}|${c}`, () => plate(String(t), CU - 0.08, 0.7, c, { h: 0.1 }), [cx(p), PT - 0.03, zT(w)]);
      });
      if (s.slots) {
        SLOT[w].forEach((sl, p) => {
          const c = s.slots === 'hot' ? HOT : p < 8 ? LGREY : K.shade(COL[w], 1.55);
          W(`c${w}.s${p}|${sl}|${c}`, () => plate(String(sl), CU - 0.08, 0.5, c, { h: 0.06 }), [cx(p), PT - 0.03, zS(w)]);
        });
        const rt = `req_to_token 行 ${ROW[w]}`;
        W(`c${w}.rt`, () => edgeTag(rt, -(zE(w) - zS(w) - 0.25)), [CX0 + 0.45 + tw(rt) + 0.07, PT - 0.03, zE(w)], s.slots === 'hot' ? HOT : GREY);
      }
      W(`c${w}.pl`, () => edgeTag('prefix_len = 8', -(zP(w) - zT(w) - 0.35)), [cseam(8), PT - 0.03, zP(w)], hot.has('pl') ? HOT : GREY);
      W(`c${w}.ee`, () => edgeTag('extend_end = 10', -(zE(w) - zT(w) - 0.35)), [cseam(10), PT - 0.03, zE(w)], hot.has('ee') ? HOT : GREY);
      if (s.el) {
        W(`c${w}.el`, () => edgeTag('extend_len = 2', -(zL(w) - zT(w) - 0.44)), [cseam(9), PT - 0.03, zL(w)], hot.has('el') ? HOT : GREY);
        W(`c${w}.br|${hot.has('el')}`, () => line([[cseam(8) + 0.06, 0], [cseam(10) - 0.06, 0]], hot.has('el') ? HOT : DGREY, 0.12, 0.04), [cseam(8) + 0.06, PT + 0.1, zT(w) + 0.42]);
      }
    }
    // 托盘的各排
    const R = s.rows || {};
    for (const [k, defName, defBadge] of ROWS) {
      const z = rz(k), zc = z - 0.08, r = R[k];
      const name = (r && r.name) || defName, nw = Math.min(tw(name), 3.5);
      W(`rn.${k}|${name}`, () => tag(name, nw), [NAMEL + nw / 2 + 0.07, PT, zc], r && r.nameHot ? HOT : GREY);
      const badge = r ? (r.badge ?? defBadge) : '';
      if (badge) W(`rb.${k}|${badge}`, () => plate(badge, 1.0, 0.46, PAPER, { h: 0.05, ink: DGREY }), [BADGE, PT, zc]);
      if (k === 'reqs') {
        if (s.reqsEmpty) W('reqs.empty', () => plate('[ ]', 2.0, 0.56, HOT, { h: 0.1 }), [XA + TU, PT, zc]);
        else ['B', 'C'].forEach((w, i) => W(`reqs.${w}`, () => plate(w, TU - 0.08, 0.56, COL[w], { h: 0.12 }), [cellX(i), PT, zc]));
        continue;
      }
      if (k === 'mode') {
        if (s.mode) W(`mode|${s.mode.join('|')}`, () => plate(s.mode[0], 2 * TU - 0.08, 0.56, s.mode[1] === 'hot' ? HOT : GOLD, { h: 0.1 }), [XA + TU, PT, zc]);
        else W('mode.none', () => ghost('None', 2 * TU - 0.08, 0.5), [XA + TU, PT, zc]);
        continue;
      }
      let end = XA;
      if (!r || r.c === 'none') {
        W(`rg.${k}`, () => ghost('None', 2 * TU - 0.08, 0.5), [XA + TU, PT, zc]);
        if (r && r.hot === 'all') W(`rgh.${k}`, () => frame(2 * TU, 0.62, HOT), [XA + TU, PT + 0.06, zc]);
        end = XA + 2 * TU;
      } else {
        const hot = r.hot === 'all' ? null : new Set(r.hot || []);
        r.c.forEach(([v, w], i) => {
          const col = r.dim ? PAPER : (hot ? hot.has(i) : true) && r.hot ? HOT : r.gold ? GOLD : PAPER;
          W(`t|${r.id || k}.${i}|${v}|${w}|${col}`, () => cell(v, w, col), [cellX(i, r.split), PT, zc]);
        });
        end = cellX(r.c.length - 1, r.split) + TU / 2;
      }
      if (r && r.old) {
        r.old.c.forEach(([v, w], i) => W(`t|${r.old.id}.${i}|${v}|${w}|${r.old.col || GOLD}`, () => cell(v, w, r.old.col || GOLD), [oldX(i), PT, zc]));
        end = oldX(r.old.c.length - 1) + TU / 2;
      }
      if (r && r.hold) {
        const hw = Math.min(tw(r.hold), HW);
        W(`rh.${k}|${r.hold}|${end.toFixed(2)}`, () => tag(r.hold, hw), [end + 0.45 + hw / 2, PT, zc], r.holdHot ? HOT : GREY);
        W(`rl.${k}|${end.toFixed(2)}`, () => line([[end - 0.05, 0], [end + 0.38, 0]], DGREY, 0.08, 0.04), [end - 0.05, PT + 0.02, zc]);
      }
    }
    // 两个标量
    for (const [key, name, row] of [['ent', 'extend_num_tokens', 'ext'], ['sum', 'seq_lens_sum', 'pre']]) {
      const z = rz(row) - 0.08, v = (s.sc || {})[key], w = tw(name);
      W(`sc.${key}`, () => tag(name, w), [SCX + w / 2 + 0.07, PT, z], v && v[1] === 'hot' ? HOT : GREY);
      if (v && v[0] !== 'None') W(`sc.${key}|${v.join('|')}`, () => plate(String(v[0]), 1.0, 0.56, v[1] === 'hot' ? HOT : GOLD, { h: 0.1 }), [SCX + w + 0.75, PT, z]);
      else W(`sc.${key}.none|${v ? v[1] : ''}`, () => ghost('None', 1.0, 0.5), [SCX + w + 0.75, PT, z]);
    }
    // 别的零件给回来的结果
    if (s.kv) W(`kv|${s.kv.t.join('|')}|${s.kv.hot}`, () => plate(s.kv.t, 3.8, 0.5 * s.kv.t.length + 0.1, s.kv.hot ? HOT : PAPER, { h: 0.08 }), [KVX[1] - 2.1, PT - 0.03, BOXZ[0] + 1.9 + 0.25 * s.kv.t.length]);
    if (s.fm) {
      [['buf[3]', 26194, 'B'], ['buf[4]', 21718, 'C']].forEach(([n, v, w], i) => {
        const x = FMX[0] + 1.4 + i * 2.7, c = s.fm === 'hot' ? HOT : GOLD;
        W(`fm.n${i}`, () => plate(n, 1.2, 0.44, NAME, { h: 0.05 }), [x - 0.6, PT - 0.03, BOXZ[0] + 2.35]);
        W(`fm.v${i}|${c}`, () => cell(v, w, c, 1.3), [x + 0.75, PT - 0.03, BOXZ[0] + 2.25]);
      });
    }
    (s.wires || []).forEach((pts, i) => W(`wire${i}|${pts.flat().map((v) => v.toFixed(2)).join(',')}`, () => line(pts, HOT, 0.09, 0.05), [pts[0][0], PT + 0.3, pts[0][1]]));
    if (s.vd) W(`vd|${s.vd.t.join('|')}`, () => plate(s.vd.t, s.vd.w, 0.52 * s.vd.t.length + 0.12, INK, { h: 0.08 }), [s.vd.x ?? VX0, PT - 0.04, s.vd.z ?? 2.6]);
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

  // ── 连线：Req 卡上的字段牌 → 走卡和托盘之间的过道（B 走 x = −3.2，C 走 −2.8）→ 沿排与排的缝 → 落到目标格
  //   B 从目标排的后缝进、落在格子上沿；C 从前缝进、落在色条下沿，两根线不重叠
  const LB = -3.2, LC = -2.8;
  const wireB = (x0, z0, k, i, split) => { const z = rz(k), x = cellX(i, split); return [[x0, z0], [LB, z0], [LB, z - 0.41], [x, z - 0.41], [x, z - 0.3]]; };
  const wireC = (x0, z0, k, i, split) => { const z = rz(k), x = cellX(i, split); return [[x0, z0], [LC, z0], [LC, z + 0.57], [x, z + 0.57], [x, z + 0.48]]; };
  const midX = (a, b, split) => (cellX(a, split) + cellX(b, split)) / 2;
  const wB2 = (x0, z0, k, a, b, split) => { const p = wireB(x0, z0, k, a, split); const x = midX(a, b, split); p[3][0] = x; p[4][0] = x; return p; };
  const wC2 = (x0, z0, k, a, b, split) => { const p = wireC(x0, z0, k, a, split); const x = midX(a, b, split); p[3][0] = x; p[4][0] = x; return p; };

  // ── 标注锚点、镜头
  const cellAt = (k, i, split) => [cellX(i, split), PT + 0.12, rz(k) - 0.08];
  const oldAt = (k, i) => [oldX(i), PT + 0.12, rz(k) - 0.08];
  const nameAt = (k) => [NAMEL + 1.2, PT + 0.12, rz(k) - 0.08];
  const holdAt = (k, end) => [end + 0.45 + 1.2, PT + 0.12, rz(k) - 0.08];
  const END2 = XA + 2 * TU, END4 = XA + 4 * TU, OEND2 = XO + 2 * TU, OEND4 = XO + 4 * TU;
  const tokAt = (w, p) => [cx(p), PT + 0.1, zT(w)];
  const slotAt = (w, p) => [cx(p), PT + 0.08, zS(w)];
  const plAt = (w) => [cseam(8) - 1.6, PT + 0.12, zP(w)];
  const eeAt = (w) => [cseam(10) - 1.7, PT + 0.12, zE(w)];
  const elAt = (w) => [cseam(9) - 1.6, PT + 0.12, zL(w)];
  const scAt = (row) => [SCX + 1.8, PT + 0.12, rz(row) - 0.08];
  const vdAt = (x = VX0, z = 2.6) => [x, PT + 0.08, z];
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.2];

  // ── 每一步的底子
  const B = PB, C = PC;
  const IDS_LOCAL = [[B[8], 'B'], [B[9], 'B'], [C[8], 'C'], [C[9], 'C']];
  const OCL = [[18, 'B'], [19, 'B'], [20, 'C'], [21, 'C']];
  const fnInit = ['ScheduleBatch.init_new([B, C])', '轮 B1 · 准入之后'];
  const fnExt = ['prepare_for_extend()', '轮 B1 · 组 prefill 批'];
  const fnRun = ['run_batch(batch)', '轮 B1 · 发射 BC·P'];
  const fnDec = ['prepare_for_decode()', '轮 B2 · 组 decode 批'];
  const R0 = { round: '轮 B1', fn: fnExt };
  // prefill 各排逐步填好之后的样子
  const rPre = { c: [[8, 'B'], [8, 'C']], gold: 1 }, rExt = { c: [[2, 'B'], [2, 'C']], gold: 1 };
  const rSeq = { c: [[10, 'B'], [10, 'C']], id: 'seq10', gold: 1 }, rSeqc = { c: [[10, 'B'], [10, 'C']], id: 'seqc10', gold: 1 };
  const rPin = { c: IDS_LOCAL, id: 'pin', gold: 1, badge: 'pinned' };
  const rRpi = { c: [[3, 'B'], [4, 'C']], id: 'rpi', gold: 1 }, rOcl = { c: OCL, id: 'ocl4', gold: 1 };
  const ROWS_FULL = { pre: rPre, ext: rExt, seq: rSeq, seqc: rSeqc, pin: { ...rPin, name: 'prefill_input_ids_cpu' }, rpi: rRpi, ocl: rOcl };
  const EXT_DONE = { ...R0, slots: 1, el: 1, mode: ['EXTEND', 'gold'], sc: { ent: [4, 'gold'], sum: [20, 'gold'] } };
  const HOLD = 'BC·P 前向借用';
  const IDS4 = { c: IDS_LOCAL, id: 'ids4', gold: 1 };
  // 发射之后
  const AFTER = {
    ...EXT_DONE, fn: fnRun,
    rows: { ...ROWS_FULL, pin: { c: 'none' }, ids: { c: 'none', old: { c: IDS_LOCAL, id: 'ids4' }, hold: HOLD },
      seq: { ...rSeq, hold: HOLD }, seqc: { ...rSeqc, hold: '在途快照也指着' }, ocl: { ...rOcl, hold: HOLD } },
  };
  const B2 = { ...AFTER, round: '轮 B2', fn: fnDec, mode: ['DECODE', 'gold'] };
  const DIMPE = { pre: { ...rPre, dim: 1, gold: 0 }, ext: { ...rExt, dim: 1, gold: 0 } };
  const ROWS_D = { ...AFTER.rows, seqc: rSeqc, ...DIMPE };       // decode 各步的底子：在途快照那块名牌到 seq_lens_cpu 换新时再出现

  const steps = [
    { title: '全貌：B、C 装进一个批',
      text: '轮 B1（调度器的循环转一次叫一轮）。准入刚放行 B、C 两条请求（怎么算的见"准入与预算"零件）。ScheduleBatch.init_new 用它们建一个批：此刻只装进 reqs 列表和几个共享的池子引用，右边托盘里其余字段都还是 None（虚线格）。左边是两条请求各自的 Req 对象，前排是另外两个零件。接下来看 prepare_for_extend 怎么把这些字段一排一排填起来。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 757, 761],
      state: { round: '轮 B1', fn: fnInit },
      notes: [
        { at: cellAt('reqs', 0), title: '批里的条', text: '批里第 0 条是 B、第 1 条是 C。下面每个数组的第 i 格都属于第 i 条（格子下面的色条和字母）。' },
        { at: tokAt('B', 4), title: 'Req：一条请求的账', text: '每条请求一个 Req 对象，记着它的 token、算到哪、借了多少。' },
        { at: cellAt('seq', 0), title: '字段默认是 None', text: '这些字段定义时的默认值都是 None（schedule_batch.py:516-640），prefill 之前没人填。' },
      ] },
    { title: 'B 的账：借 8、算到 10',
      text: 'B 的 prompt 有 10 个 token，占位置 0–9（从 0 数）。准入前查前缀树：前 8 个和 A 相同、K/V 已经算好，所以 prefix_len = 8（common.py:260）。准入提交时定下这次算到哪：extend_end = prefix_len + 这次要算的个数 = 10（第 1666 行）。这次要算的就是 [prefix_len, extend_end) 这一段：位置 8、9。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1665, 1666],
      view: V(-13.8, -7.8, -3.3, -3.0),
      state: { ...R0, fn: ['_commit_prefill_admission(B)', '轮 B1 · 准入时定下的账'], card: { B: ['pl', 'ee', 't'] } },
      notes: [
        { at: plAt('B'), title: 'prefix_len = 8', text: '变量名牌贴在一条缝上：缝左边 8 个 token 是借来的。' },
        { at: eeAt('B'), title: 'extend_end = 10', text: '这一轮算到第 10 格左边的缝为止（不含）。' },
        { at: tokAt('B', 3), title: '灰格：借来的前缀', text: '这 8 个 token 的 K/V 在前缀树的 N_shared 节点里（A 当初算的），这次不再算。' },
      ] },
    { title: 'C 一样；要算 2 个',
      text: 'C 和 B 一样：前 8 个命中，prefix_len = 8、extend_end = 10。extend_len 不是存下来的字段，而是现算的属性：extend_end − prefix_len（req.py:1121-1123），两条都是 2。两条一共 20 个 token，这次真正要算的只有 4 个。',
      code: ['python/sglang/srt/managers/req.py', 1121, 1123],
      view: V(-13.8, -7.8, -3.3, 3.5),
      state: { ...R0, fn: ['Req.extend_len', '轮 B1 · 现算的属性'], el: 1, card: { B: ['el'], C: ['el', 'pl', 'ee'] },
        vd: { t: ['extend_len = extend_end − prefix_len', 'B：10 − 8 = 2；C：10 − 8 = 2'], x: -8.4, z: 2.75, w: 7.2 } },
      notes: [
        { at: elAt('C'), title: 'extend_len = 2', text: 'token 格前沿那道橙色短杠括住的就是这次要算的两格：位置 8、9。' },
        { at: vdAt(-8.4, 2.75), title: '计算', text: '墨色牌 = 一次计算的结果，用完就收。' },
      ] },
    { title: '模式设成 EXTEND',
      text: 'prepare_for_extend 第一件事：把批的 forward_mode 设成 EXTEND，也就是 prefill——把每条还没算过的 prompt token 一次算完。模型那边按模式选怎么跑（见"模型执行"零件）。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 957, 957],
      view: V(-2.7, -7.8, 9.0, -4.4),
      state: { ...R0, el: 1, mode: ['EXTEND', 'hot'] },
      notes: [{ at: cellAt('mode', 0.5), title: 'forward_mode', text: '橙 = 这一步写的。之后不再变的值变成金色。' }] },
    { title: 'B 要算的两个 id',
      text: 'input_ids = [r.get_extend_ids() for r in reqs]：逐条取"这次要算的 token"，先放在一个局部列表里。get_extend_ids 切的是 full_untruncated_fill_ids[prefix_len : extend_end]（req.py:1138）；这个数组 = origin_input_ids + 已有的输出，B 还没有输出，所以就是这 10 个里的位置 8、9：[6323, 374]（Japan is）。它成了列表的第一段。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 965, 965],
      view: V(-6.4, -7.2, 5.6, -0.5),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], card: { B: ['t'] },
        rows: { pin: { c: IDS_LOCAL.slice(0, 2), split: 1, hot: 'all', name: '局部 input_ids', badge: '列表' } },
        wires: [wB2(cseam(10), zT('B'), 'pin', 0, 1, true)] },
      notes: [
        { at: tokAt('B', 8), title: '位置 8、9', text: '橙 = 这一步读的两格。' },
        { at: cellAt('pin', 0.5, true), title: '局部 input_ids', text: '一条一段：此刻是一个列表，里面装着每条自己的那段 id，还没拼起来。' },
      ] },
    { title: 'C 照此；合计 4 个',
      text: '照此，C 取位置 8、9：[15344, 374]（Italy is），成了第二段。下一行 extend_num_tokens = 各段长度之和 = 2 + 2 = 4：这一批前向一共要算 4 个 token。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 965, 966],
      view: V(-6.4, -4.6, 12.4, -0.4),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], card: { C: ['t'] }, sc: { ent: [4, 'hot'] },
        rows: { pin: { c: IDS_LOCAL, split: 1, hot: [2, 3], gold: 1, name: '局部 input_ids', badge: '列表' } },
        wires: [wC2(cseam(10), zT('C'), 'pin', 2, 3, true)] },
      notes: [
        { at: tokAt('C', 8), title: 'C 的位置 8、9', text: '15344、374。' },
        { at: scAt('ext'), title: 'extend_num_tokens = 4', text: '两条 × 各 2 个。' },
      ] },
    { title: '填 seq_lens',
      text: 'seq_lens = [r.extend_end for r in reqs]：每条在这次前向算完以后有多长。B 的 extend_end 填第 0 格，C 的填第 1 格，都是 10。注意是 10 不是 2：模型算这 2 个新 token 时，注意力要看整条序列的 10 个位置，前 8 个的 K/V 从槽里读（后面细讲）。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 967, 967],
      view: V(-7.4, -4.6, 5.2, 1.0),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], card: { B: ['ee'], C: ['ee'] }, sc: { ent: [4, 'gold'] },
        rows: { pin: { c: IDS_LOCAL, split: 1, gold: 1, name: '局部 input_ids', badge: '列表' }, seq: { c: [[10, 'B'], [10, 'C']], hot: 'all', name: '局部 seq_lens', badge: '列表', id: 'seqL' } },
        wires: [wireB(cseam(10), zE('B'), 'seq', 0), wireC(cseam(10), zE('C'), 'seq', 1)] },
      notes: [
        { at: cellAt('seq', 0), title: 'B.extend_end → 第 0 格', text: '橙线从 B 的 extend_end 名牌连过来。' },
        { at: cellAt('seq', 1), title: 'C.extend_end → 第 1 格', text: '批里第 i 格 = 第 i 条请求的字段。' },
      ] },
    { title: '填 prefix_lens',
      text: 'prefix_lens = [r.prefix_len for r in reqs]：每条借了多少。B 的 8 填第 0 格，C 的 8 填第 1 格。这是一个普通的 Python 列表，只在 CPU 上。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 969, 969],
      view: V(-9.2, -5.6, 5.2, 0.3),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], card: { B: ['pl'], C: ['pl'] }, sc: { ent: [4, 'gold'] },
        rows: { pin: { c: IDS_LOCAL, split: 1, gold: 1, name: '局部 input_ids', badge: '列表' }, seq: { c: [[10, 'B'], [10, 'C']], gold: 1, name: '局部 seq_lens', badge: '列表', id: 'seqL' },
          pre: { c: [[8, 'B'], [8, 'C']], hot: 'all', name: '局部 prefix_lens' } },
        wires: [wireB(cseam(8), zP('B'), 'pre', 0), wireC(cseam(8), zP('C'), 'pre', 1)] },
      notes: [{ at: cellAt('pre', 0), title: '从 prefix_len 来', text: '两条都借了前 8 个。' }] },
    { title: '填 extend_lens',
      text: 'extend_lens = [r.extend_len for r in reqs]：每条这次算几个，都是 2。三排的关系：seq_lens = prefix_lens + extend_lens，每一格都成立。批里每条的 token 在拍平的 id 里占几格，就靠 extend_lens 来切。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 970, 970],
      view: V(-13.4, -4.9, 5.2, 1.3),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], card: { B: ['el'], C: ['el'] }, sc: { ent: [4, 'gold'] },
        rows: { pin: { c: IDS_LOCAL, split: 1, gold: 1, name: '局部 input_ids', badge: '列表' }, seq: { c: [[10, 'B'], [10, 'C']], gold: 1, name: '局部 seq_lens', badge: '列表', id: 'seqL' },
          pre: { c: [[8, 'B'], [8, 'C']], gold: 1, name: '局部 prefix_lens' }, ext: { c: [[2, 'B'], [2, 'C']], hot: 'all', name: '局部 extend_lens' } },
        wires: [wireB(cseam(9), zL('B'), 'ext', 0), wireC(cseam(9), zL('C'), 'ext', 1)],
        vd: { t: ['seq = prefix + extend', '[10,10] = [8,8] + [2,2]'], x: -11.15, z: 0.62, w: 4.5 } },
      notes: [
        { at: cellAt('ext', 0), title: '从 extend_len 来', text: '橙线从 extend_len 名牌连过来。' },
        { at: vdAt(-11.15, 0.62), title: '三者的关系', text: '序列长 = 借来的 + 这次算的。' },
      ] },
    { title: '拍平成一排，留在 CPU',
      text: 'flatten_arrays_to_pinned_cpu 把两段 id 首尾接成一个张量 [6323, 374, 15344, 374]，放在 pinned（锁页）CPU 内存里，先不拷上 GPU。源码注释说拷上 GPU 这件事推迟到 forward 轨道（GPU 上跑前向的那条 CUDA 流）上做（第 982-983 行）；【推断】这样调度这边不用等这次拷贝。前 2 格是 B 的、后 2 格是 C 的。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 981, 984],
      view: V(-2.7, -5.6, 12.6, 0.4),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], sc: { ent: [4, 'gold'] },
        rows: { pin: { c: IDS_LOCAL, id: 'pin', hot: 'all', name: 'pinned_input_ids', badge: 'pinned', nameHot: 1 }, seq: { c: [[10, 'B'], [10, 'C']], gold: 1, name: '局部 seq_lens', badge: '列表', id: 'seqL' },
          pre: { c: [[8, 'B'], [8, 'C']], gold: 1, name: '局部 prefix_lens' }, ext: { c: [[2, 'B'], [2, 'C']], gold: 1, name: '局部 extend_lens' } } },
      notes: [
        { at: cellAt('pin', 1.5), title: '一排 4 个', text: '两段之间的空隙合上了：模型那边看到的是一串 4 个 token，第几个属于哪条靠 extend_lens 切。' },
        { at: [BADGE, PT + 0.1, rz('pin') - 0.08], title: 'pinned', text: '锁页内存，可以异步拷上 GPU【外部：PyTorch / CUDA】。' },
      ] },
    { title: 'seq_lens 上 GPU',
      text: 'seq_lens 列表变成张量，异步拷上 GPU（non_blocking：发出拷贝就往下走【外部】）；另建一份 seq_lens_cpu 留在 CPU（【推断】调度这边读长度就不用等 GPU）。然后存进批：prefix_lens、extend_lens 就是那两个 Python 列表，seq_lens 是 GPU 张量，extend_num_tokens = 4。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 985, 998],
      view: V(-2.7, -5.6, 8.0, -0.4),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], sc: { ent: [4, 'gold'] },
        rows: { pin: { ...rPin, name: 'pinned_input_ids' }, seq: { ...rSeq, hot: 'all', nameHot: 1, gold: 0 }, seqc: { ...rSeqc, hot: 'all', nameHot: 1, gold: 0 },
          pre: { ...rPre, nameHot: 1 }, ext: { ...rExt, nameHot: 1 } } },
      notes: [
        { at: cellAt('seq', 0.5), title: 'seq_lens：GPU 张量', text: '左边小牌写着它在哪：GPU。' },
        { at: cellAt('seqc', 0.5), title: 'seq_lens_cpu', text: '同样的数，CPU 上另一份。' },
        { at: nameAt('pre'), title: '名字改了', text: '局部变量存成批的字段：self.prefix_lens 等（第 994-998 行）。' },
      ] },
    { title: '向 KV 池要行和槽',
      text: 'alloc_for_extend 向"KV 池与分配器"零件要两样东西（怎么分配在那个零件里演）：每条一行 req_to_token（记这条请求每个位置的 K/V 在哪个槽）→ 行 3、4；这次要算的 4 个 token 各一个新槽 → 槽 18–21。前两个槽给 B、后两个给 C，和拍平的 4 个 id 一一对应：id 第 k 个算出的 K/V 就写进第 k 个槽。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 1023, 1025],
      view: V(-2.7, 0.2, 8.0, 6.1),
      state: { ...R0, el: 1, mode: ['EXTEND', 'gold'], sc: { ent: [4, 'gold'] },
        rows: { pre: rPre, ext: rExt, seq: rSeq, seqc: rSeqc, pin: { ...rPin, name: 'pinned_input_ids' },
          rpi: { ...rRpi, hot: 'all', gold: 0, name: '局部 req_pool_indices' }, ocl: { ...rOcl, hot: 'all', gold: 0, name: '局部 out_cache_loc' } },
        kv: { t: ['给回：行 [3, 4]', '槽 [18, 19, 20, 21]'], hot: 1 } },
      notes: [
        { at: cellAt('rpi', 0.5), title: 'req_pool_indices = [3, 4]', text: 'B 用行 3、C 用行 4。' },
        { at: cellAt('ocl', 1.5), title: 'out_cache_loc', text: '这次前向新算出的 4 份 K/V 写到哪 4 个槽。' },
        { at: [KVX[1] - 2.1, PT + 0.1, BOXZ[0] + 2.1], title: '只画拿回来的结果', text: '行从空闲行的尾部弹、槽从空闲槽的头部拿，见"KV 池与分配器"零件。' },
      ] },
    { title: '为什么只送 4 个',
      text: '同一个函数里接着把每条的行填好：前 prefix_len 格写前缀树里已有的槽 1–8（A 当初算的 K/V），后 extend_len 格写刚拿到的新槽。于是 B 的行 3 = [1..8, 18, 19]，C 的行 4 = [1..8, 20, 21]。模型只吃 4 个新 token；算注意力时按 seq_lens = 10 顺着这一行把前 8 个的 K/V 读出来（见"模型执行"零件）。两条共 20 个 token，送进模型的只有 4 个。',
      code: ['python/sglang/srt/mem_cache/allocation.py', 609, 622],
      view: V(-13.8, -7.8, -3.3, 3.5),
      state: { ...EXT_DONE, slots: 'hot', sc: { ent: [4, 'gold'] }, rows: { ...ROWS_FULL, pin: { ...rPin, name: 'pinned_input_ids' }, rpi: { ...rRpi, name: '局部 req_pool_indices' }, ocl: { ...rOcl, name: '局部 out_cache_loc' } },
        vd: { t: ['前 8 格：树里的槽 1–8（借）', '后 2 格：新槽（这次算）'], x: -8.4, z: 2.75, w: 6.4 } },
      notes: [
        { at: slotAt('B', 3), title: '槽 1–8：两条共用', text: 'B、C 的行里前 8 格都是槽 1–8：同一份 K/V，谁都不再算。' },
        { at: slotAt('B', 8.5), title: 'B：槽 18、19', text: '位置 8、9 这次新算，K/V 写到这里。' },
        { at: slotAt('C', 8.5), title: 'C：槽 20、21', text: '写行的细节见"KV 池与分配器"零件。' },
      ] },
    { title: 'input_ids 留空',
      text: '最后存字段：self.input_ids = None——要算的 id 不放在这里，而放在 prefill_input_ids_cpu（就是那个 pinned 张量）；req_pool_indices、out_cache_loc 存进批；seq_lens_sum = 10 + 10 = 20（第 1205 行）。prefill 批组好了。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 1178, 1183],
      view: V(-2.7, -5.6, 12.6, 2.4),
      state: { ...EXT_DONE, sc: { ent: [4, 'gold'], sum: [20, 'hot'] },
        rows: { ...ROWS_FULL, pin: { ...rPin, name: 'prefill_input_ids_cpu', nameHot: 1 }, ids: { c: 'none', hot: 'all' }, rpi: { ...rRpi, nameHot: 1 }, ocl: { ...rOcl, nameHot: 1 } } },
      notes: [
        { at: cellAt('ids', 0.5), title: 'input_ids = None', text: '橙框 = 这一步写的：写的就是 None。GPU 上还没有这 4 个 id。' },
        { at: nameAt('pin'), title: 'prefill_input_ids_cpu', text: '4 个 id 还在 CPU 上。' },
        { at: scAt('pre'), title: 'seq_lens_sum = 20', text: '两条序列的总长。' },
      ] },
    { title: '发射时 id 才上 GPU',
      text: '轮 B1 把这批发射出去（这次前向记作 BC·P）。在 forward 轨道上，resolve_forward_inputs 才把 pinned 的 4 个 id 拷上 GPU，存进 input_ids，并把 prefill_input_ids_cpu 清成 None（第 173-174 行）。发射 = 排上 forward 轨道，GPU 什么时候算完，CPU 这边不等。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 149, 150],
      view: V(-2.7, -3.0, 9.0, 2.4),
      state: { ...EXT_DONE, fn: ['resolve_forward_inputs(batch)', '轮 B1 · 发射 BC·P'], rows: { ...ROWS_FULL, pin: { c: 'none', hot: 'all' }, ids: { ...IDS4, hot: 'all', gold: 0 } } },
      notes: [
        { at: cellAt('ids', 1.5), title: 'input_ids：4 个，在 GPU', text: '橙 = 这一步写的新张量。' },
        { at: cellAt('pin', 0.5), title: '清成 None', text: 'CPU 上那份用完就放掉。' },
      ] },
    { title: '前向借用，不拷贝',
      text: '真正交给模型的是 ForwardBatch（一次前向的全部输入）。它的 input_ids、req_pool_indices、seq_lens、out_cache_loc 直接借用批里的同一个张量，没有拷贝（forward_batch_info.py:513 注释写明是借用）。右边的名牌"BC·P 那次前向借用"就是第二个指着同一块数据的名字。下一轮要用到这一点。',
      code: ['python/sglang/srt/model_executor/forward_batch_info.py', 1136, 1142],
      view: V(-2.7, -3.6, 10.4, 2.4),
      state: { ...EXT_DONE, fn: ['ForwardBatch.init_new(batch)', '轮 B1 · BC·P 前向入口'],
        rows: { ...ROWS_FULL, pin: { c: 'none' }, ids: { ...IDS4, hold: HOLD, holdHot: 1 }, seq: { ...rSeq, hold: HOLD, holdHot: 1 }, ocl: { ...rOcl, hold: HOLD, holdHot: 1 } } },
      notes: [
        { at: holdAt('seq', END2), title: '同一个张量，两个名字', text: '批的 seq_lens 和 BC·P 的 ForwardBatch.seq_lens 指着同一块 GPU 内存。' },
        { at: holdAt('ids', END4), title: '借了四个', text: '注释列的是 input_ids、req_pool_indices、seq_lens、out_cache_loc；画面只给其中三排挂了名牌，req_pool_indices 同样被借用。' },
      ] },
    { title: '发射后再置成 None',
      text: '发射完，批的 input_ids 马上改回 None（注释：下一轮的 input_ids 经 FutureMap 中转）。改的只是批这边的名字；BC·P 的 ForwardBatch 手里那个张量不受影响——画面上它挪到一边，仍有名牌指着。随后批的一份浅快照 batch.copy() 放进在途队列，留给下一轮处理 BC·P 的结果用（scheduler.py:2541）：快照里有 seq_lens_cpu，没有 GPU 上的 seq_lens。',
      code: ['python/sglang/srt/managers/scheduler.py', 6325, 6326],
      view: V(-2.7, -3.6, 12.8, 2.4),
      state: { ...AFTER, rows: { ...AFTER.rows, ids: { ...AFTER.rows.ids, hot: 'all' }, seqc: { ...AFTER.rows.seqc, holdHot: 1 } } },
      notes: [
        { at: cellAt('ids', 0.5), title: 'input_ids = None', text: '批这边的名字指向 None。' },
        { at: oldAt('ids', 1.5), title: '张量还在', text: 'BC·P 的前向还借着它。' },
        { at: holdAt('seqc', END2), title: '在途快照', text: 'copy() 只带处理结果要用的字段（schedule_batch.py:2000 注释）；还带着 req_pool_indices、out_cache_loc 等，这里只标 seq_lens_cpu。' },
      ] },
    { title: '轮 B2：还是这个对象',
      text: '下一轮 B2。上一轮的批并入运行批：运行批原本是空的，于是运行批就是这个对象本身，不新建（运行批里若已有请求，merge_batch 会把两批的数组拼起来）。接下来就在这个对象上为 decode 改字段。BC·P 只是已发射，GPU 上可能还在算——它借用的那几个张量都还被指着。',
      code: ['python/sglang/srt/managers/scheduler.py', 5086, 5087],
      view: V(-2.7, -7.8, 12.6, 2.4),
      state: { ...AFTER, round: '轮 B2', fn: ['get_next_batch_to_run', '轮 B2 · 并入运行批'] },
      notes: [
        { at: cellAt('reqs', 0.5), title: '同一个对象', text: '运行批就是上一轮组的这个批：reqs 还是 [B, C]，数组一个没动。左边 Req 卡上的账也还没变——处理 BC·P 的结果是这一轮后半段的事。' },
        { at: holdAt('ocl', END4), title: '还借着', text: '格子右边那几块名牌都还在：它们指着的张量没人改。' },
      ] },
    { title: '模式改成 DECODE',
      text: 'prepare_for_decode：模式改成 DECODE，每条只算 1 个新 token。prefix_lens、extend_lens 留着上一轮的旧值，decode 用不到（调淡）。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 1730, 1730],
      view: V(-2.7, -7.8, 8.0, -3.6),
      state: { ...B2, mode: ['DECODE', 'hot'], rows: { ...ROWS_D } },
      notes: [
        { at: cellAt('mode', 0.5), title: 'DECODE', text: '同一个批对象，模式换了。' },
        { at: cellAt('pre', 0.5), title: '旧值不用', text: '还是 [8, 8]、[2, 2]，decode 不读。' },
      ] },
    { title: '新槽：换新张量',
      text: 'alloc_for_decode 给两条各要 1 个槽：22 给 B、23 给 C（交"KV 池与分配器"；它还把这两个槽写进行 3、行 4 的位置 10）。批的 out_cache_loc 改指这个新张量；旧的 [18, 19, 20, 21] 没被改动，挪到一边，BC·P 的前向还借着它。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 1766, 1766],
      view: V(-2.7, 0.2, 12.2, 6.1),
      state: { ...B2, rows: { ...ROWS_D, ocl: { c: [[22, 'B'], [23, 'C']], id: 'ocl2', hot: 'all', old: { c: OCL, id: 'ocl4' }, hold: HOLD } },
        kv: { t: ['给回：槽 [22, 23]'], hot: 1 } },
      notes: [
        { at: cellAt('ocl', 0.5), title: 'out_cache_loc = [22, 23]', text: '这次 decode 每条 1 个新槽。' },
        { at: oldAt('ocl', 1.5), title: '旧的还在', text: '没人改它；BC·P 的前向写 K/V 用的就是它。' },
      ] },
    { title: 'seq_lens 换新数组',
      text: 'self.seq_lens = self.seq_lens + 1 算出一个新张量 [11, 11]，再让 seq_lens 这个名字指过去；旧的 [10, 10] 原样留着。为什么不原地 += 1：注释说新张量是为了不和"排给 overlap 前向的引用"抢——已发射的 BC·P 的 ForwardBatch 借用的就是旧张量，它可能还在 forward 轨道上排队或在跑，【推断】原地加 1 它就可能读到 11。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 1771, 1773],
      view: V(-2.7, -7.8, 12.4, -2.0),
      state: { ...B2, rows: { ...ROWS_D, ocl: { c: [[22, 'B'], [23, 'C']], id: 'ocl2', gold: 1, old: { c: OCL, id: 'ocl4' }, hold: HOLD },
        seq: { c: [[11, 'B'], [11, 'C']], id: 'seq11', hot: 'all', nameHot: 1, old: { c: [[10, 'B'], [10, 'C']], id: 'seq10' }, hold: 'BC·P 还借用着', holdHot: 1 } },
        vd: { t: ['[10, 10] + 1 → 新张量 [11, 11]', '旧张量不动'], x: 9.0, z: -6.45, w: 5.6 } },
      notes: [
        { at: cellAt('seq', 0.5), title: '新的 [11, 11]', text: '名字 seq_lens 指向它。' },
        { at: oldAt('seq', 0.5), title: '旧的 [10, 10]', text: '不是"A 的"，是这一批上一步（BC·P）的：它的前向还借着。' },
        { at: [9.0, PT + 0.1, -6.45], title: '谁保它不被回收', text: '另外，每次发射时批的全部字段在 batch_record_buf 里存两轮（scheduler.py:6094-6106），旧张量在前向用完前不会被释放。' },
      ] },
    { title: 'CPU 那份也换新',
      text: '照此，seq_lens_cpu、orig_seq_lens 也各换一个新张量；seq_lens_sum 置 None，等建 ForwardBatch 时再现算。在途队列里 BC·P 的快照拿着的是旧的 seq_lens_cpu [10, 10]，处理 BC·P 结果时用它，不受这次 +1 影响。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 1774, 1777],
      view: V(-2.7, -5.6, 11.6, -1.2),
      state: { ...B2, sc: { ent: [4, 'gold'], sum: ['None', 'hot'] },
        rows: { ...ROWS_D, ocl: { c: [[22, 'B'], [23, 'C']], id: 'ocl2', gold: 1, old: { c: OCL, id: 'ocl4' }, hold: HOLD },
          seq: { c: [[11, 'B'], [11, 'C']], id: 'seq11', gold: 1, old: { c: [[10, 'B'], [10, 'C']], id: 'seq10' }, hold: 'BC·P 还借用着' },
          seqc: { c: [[11, 'B'], [11, 'C']], id: 'seqc11', hot: 'all', nameHot: 1, old: { c: [[10, 'B'], [10, 'C']], id: 'seqc10' }, hold: '在途快照拿着', holdHot: 1 } } },
      notes: [
        { at: oldAt('seqc', 0.5), title: '快照里的旧值', text: '在途快照拿着 [10, 10]。' },
        { at: scAt('pre'), title: 'seq_lens_sum = None', text: '注释：由 ForwardBatch.init_new 现算。' },
      ] },
    { title: 'id 从 FutureMap 来',
      text: 'prepare_for_decode 不碰 input_ids：它从上一轮发射后就是 None。发射 BC·D1 时，在 forward 轨道的入口用 req_pool_indices = [3, 4] 当下标，从 FutureMap 的 buf 里取出 [26194, 21718]（Tokyo、Rome，【假设】的输出）——这是 BC·P 在同一条 forward 轨道上采样后写进去的，CPU 此刻还不知道这两个数。FutureMap 怎么中转见那个零件。',
      code: ['python/sglang/srt/managers/overlap_utils.py', 176, 177],
      view: V(-2.7, -0.8, 13.8, 6.1),
      state: { ...B2, fn: ['resolve_forward_inputs(batch)', '轮 B2 · 发射 BC·D1'], fm: 'hot', sc: { ent: [4, 'gold'], sum: ['None', 'gold'] },
        rows: { ...ROWS_D, ocl: { c: [[22, 'B'], [23, 'C']], id: 'ocl2', gold: 1, old: { c: OCL, id: 'ocl4' }, hold: HOLD },
          seq: { c: [[11, 'B'], [11, 'C']], id: 'seq11', gold: 1, old: { c: [[10, 'B'], [10, 'C']], id: 'seq10' }, hold: 'BC·P 还借用着' },
          seqc: { c: [[11, 'B'], [11, 'C']], id: 'seqc11', gold: 1, old: { c: [[10, 'B'], [10, 'C']], id: 'seqc10' }, hold: '在途快照拿着' },
          rpi: { ...rRpi, nameHot: 1 },
          ids: { c: [[26194, 'B'], [21718, 'C']], id: 'idsD1', hot: 'all', old: { c: IDS_LOCAL, id: 'ids4' }, hold: HOLD } } },
      notes: [
        { at: cellAt('ids', 0.5), title: 'input_ids = buf[[3, 4]]', text: '按行号取：buf 按 req_to_token 的行号存，不按批里的位置。' },
        { at: [FMX[0] + 2.15, PT + 0.1, BOXZ[0] + 2.25], title: 'FutureMap 的两格', text: '只画了格 3、格 4；BC·P 写的。' },
      ] },
    { title: '轮 B9：剔出批',
      text: '快进到轮 B9：B、C 都凑满 8 个输出，调度器把它们剔出批（filter_batch，scheduler.py:5999）。一条都不留时，reqs 直接换成空列表就返回；数组原样留着不管（注释：批空不空只看 reqs，空批不会再拿去前向）。filter 不还任何槽和行——还显存在 release_kv_cache 里做（见"KV 池与分配器""前缀树"零件）。',
      code: ['python/sglang/srt/managers/schedule_batch.py', 1858, 1861],
      view: V(-2.7, -7.8, 12.6, 2.4),
      state: { round: '轮 B9', fn: ['filter_batch(reqs_to_exclude=[B, C])', '轮 B9 · B、C 都结束'], noCards: 1, mode: ['DECODE', 'gold'], reqsEmpty: 1, sc: { ent: [4, 'gold'], sum: ['None', 'gold'] },
        rows: { ...DIMPE, seq: { c: [[17, 'B'], [17, 'C']], dim: 1 }, seqc: { c: [[17, 'B'], [17, 'C']], dim: 1 }, pin: { c: 'none' }, ids: { c: 'none' },
          rpi: { ...rRpi, dim: 1, gold: 0 }, ocl: { c: [[12, 'B'], [13, 'C']], dim: 1 } } },
      notes: [
        { at: cellAt('reqs', 0.5), title: 'reqs = [ ]', text: '这一步只改了这一个。' },
        { at: cellAt('seq', 0.5), title: '旧数组留着', text: '停在为最后一次前向 BC·D7 组批时的样子：seq_lens [17, 17]、out_cache_loc [12, 13]；input_ids 发射后已置 None。没人再读它们。左边的 Req 卡这里不画了：两条请求的账由 release 处理（见"前缀树""结果处理"零件）。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.2,
    title: '把请求拼成一组张量',
    intro: '准入放行几条请求以后，调度器要把它们拼成交给模型的一组数组：每个字段一排，第 i 格属于批里第 i 条。用全局示例的轮 B1：B、C 同批 prefill，各借前缀树里的 8 个 token、各新算 2 个；组好的批交给"模型执行"零件跑前向；再到轮 B2 的第一次 decode，看这组数组怎么往前推一格——换新数组，而不是原地改。本场景另有约定：Req 卡的底色、格子下面的色条和字母是请求的身份色（B 紫、C 棕）；托盘最左的小牌写这一排数据在哪（列表 / CPU / pinned / GPU）。',
    steps, set,
  };
}
