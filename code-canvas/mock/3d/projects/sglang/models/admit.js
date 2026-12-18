// 准入与预算 PrefillAdder + PrefillBudget —— 比喻：一张记账台。中间一本账簿，每个候选一行：
// 左边请求色块（A/B/C），右边两根并排的条——上面是"要价"，下面是"余额"，同一把尺子从同一头量起，一眼看出谁长；
// 行尾一枚印章："放行"或"拒绝"，印章上写着这次比较。账簿后面两只计数窗，是已经替放行的请求预留下来的两个累计数。
//
// 部件 → 源码（python/sglang/srt/ 下）
//   账簿的一行          PrefillAdder.add_one_req 对一个候选做一次定价 + 判定（managers/scheduler_components/prefill_admission.py:1291-1345）
//   要价条（请求色）    _prefill_charge：len(fill_ids) − prefix_len + max_new + page_size(1) + 0（prefill_admission.py:1482-1488；
//                      max_new = min(max_new_tokens − 已出, 4096) 在 :461-472）
//   余额条（中性灰）    remaining_total = 空槽 + 可逐出 − total_offset（mem_cache/prefill_budget.py:245-258）
//   印章               total_tokens < remaining_total 才算装得下（mem_cache/prefill_budget.py:350-353）；不下就 NO_TOKEN（prefill_admission.py:148）
//   两只计数窗          放行后记账：total_offset += 新算 + 1 + max_new，current_offset += 新算 + 1（mem_cache/prefill_budget.py:429-436）
//   尺子               条长按 token 数，满格 32 = 【假设】的池子大小
//
// 状态 { on, rows: [{rid, ask, bal, ok}] (0–2 行), offset: [total_offset, current_offset] }
//   rows    每行：请求色块印 rid；要价条、余额条按 token 数伸长，条尾印数；印章 ok=放行（主色深）/ 拒绝（主色淡）
//           拒绝章是淡色、歪着盖的
//           最后一行 = 这一步刚记的那行，周围一圈蓝框（Scheduler 线程的颜色）
//   offset  两只计数窗里的数
//   on      false = 还没建：整体半透明 + 虚线轮廓，名字照常看得见
export const demo = [
  { rows: [], offset: [0, 0] },
  { rows: [{ rid: 'A', ask: 19, bal: 32, ok: true }], offset: [19, 11] },
  { rows: [{ rid: 'B', ask: 11, bal: 24, ok: true }], offset: [11, 3] },
  { rows: [{ rid: 'B', ask: 11, bal: 24, ok: true }, { rid: 'C', ask: 11, bal: 13, ok: true }], offset: [22, 6] },
  { rows: [{ rid: 'B', ask: 11, bal: 16, ok: true }, { rid: 'C', ask: 11, bal: 5, ok: false }], offset: [11, 3] },
  { on: false },
];

const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const PAPER = '#fffaf0', METAL = '#ced4da', STEEL = '#868e96';
const W0 = 5.8, D0 = 4.0, BASE = 0.14;
// 账簿：x −2.8..2.8，z −1.15..0.95；两行，各 0.95 深
const BK = { x0: -2.8, x1: 2.8, z0: -1.15, z1: 0.95 }, PAGE_T = BASE + 0.1;
const ROWZ = [-0.62, 0.42], ROW_D = 0.9;
const CHIP_X = -2.47, CHIP = 0.46;
const BAR_X0 = -2.12, TOK = 0.088, FULL = 32;           // 尺子：每 token 0.088，满格 32
const LANE = [-0.2, 0.2], LANE_D = 0.32;               // 两根条相对行中心的 z
const STAMP = { x: 2.28, w: 0.9, d: 0.78 };
// 计数窗：账簿后面一条
const CNT = { z: -1.58, d: 0.76, xs: [-1.38, 1.38], w: 2.6, h: 0.36 };
// 名字 + 小人站位：最前面一条
const NAME = { x: -0.5, z: 1.47, w: 4.6, d: 0.86 }, STAND = [2.33, 1.47];

export default function admit(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group(), g = new T.Group();
  g.scale.set(w / W0, 1, d / D0);
  group.add(g);
  const HI = threads.sched;
  const dark = K.shade(color, 0.62), light = K.shade(color, 1.35), pale = K.shade(color, 1.75);
  const add = (o, x, y, z, parent = g) => { parent.add(K.at(o, x, y, z)); return o; };
  const swapper = (parent, make) => {
    const cache = new Map();
    return (text) => {
      for (const [t, m] of cache) m.visible = t === text;
      if (text != null && !cache.has(text)) { const m = make(text); parent.add(m); cache.set(text, m); }
    };
  };
  const ghostable = [];   // 半透明占位时要调淡的东西（名字除外）

  // ── 底板
  ghostable.push(add(K.box(W0, BASE, D0, color, 0.16), 0, 0, 0));

  // ── 账簿：深色封皮 + 纸页 + 行线 + 尺子刻度
  ghostable.push(add(K.box(BK.x1 - BK.x0, 0.05, BK.z1 - BK.z0, dark, 0.08), (BK.x0 + BK.x1) / 2, BASE, (BK.z0 + BK.z1) / 2));
  ghostable.push(add(K.box(BK.x1 - BK.x0 - 0.1, 0.05, BK.z1 - BK.z0 - 0.1, PAPER, 0.06), (BK.x0 + BK.x1) / 2, BASE + 0.05, (BK.z0 + BK.z1) / 2));
  const line = (x0, x1, z, c = METAL) => ghostable.push(add(K.box(x1 - x0, 0.006, 0.025, c, 0.005, { edges: false }), (x0 + x1) / 2, PAGE_T, z));
  line(BK.x0 + 0.1, BK.x1 - 0.1, (ROWZ[0] + ROWZ[1]) / 2);                 // 两行之间的横线
  ghostable.push(add(K.box(0.025, 0.006, BK.z1 - BK.z0 - 0.16, METAL, 0.005, { edges: false }), BAR_X0 - 0.04, PAGE_T, (BK.z0 + BK.z1) / 2)); // 尺子起点
  for (const k of [8, 16, 24, 32]) {                                         // 每 8 个 token 一道浅刻度，满格 32 处深一点
    ghostable.push(add(K.box(0.02, 0.006, BK.z1 - BK.z0 - 0.16, k === 32 ? STEEL : METAL, 0.005, { edges: false }),
      BAR_X0 + k * TOK, PAGE_T, (BK.z0 + BK.z1) / 2));
  }
  const pageTop = PAGE_T + 0.006;

  // ── 两行
  const unit = (h, depth, c) => K.box(1, h, depth, c, 0.02);   // x 方向单位长，靠 scale.x 伸长
  const rows = ROWZ.map((z) => {
    const r = new T.Group();
    add(r, 0, pageTop, z);
    const chip = add(K.box(CHIP, 0.12, CHIP + 0.18, PAPER, 0.06), CHIP_X, 0, 0, r);
    const letter = swapper(r, (s) => K.at(K.silk(s, CHIP - 0.06, CHIP - 0.06, { ink: '#ffffff' }), CHIP_X, 0.132, 0));
    const ask = add(unit(0.14, LANE_D, PAPER), 0, 0, LANE[0], r);
    const bal = add(unit(0.08, LANE_D, METAL), 0, 0, LANE[1], r);
    const askTxt = new T.Group(), balTxt = new T.Group();
    r.add(askTxt, balTxt);
    const askNum = swapper(askTxt, (s) => K.at(K.silk(s, 0.86, LANE_D + 0.04, { ink: K.INK, bold: true }), 0.47, 0.012, LANE[0]));
    const balNum = swapper(balTxt, (s) => K.at(K.silk(s, 0.86, LANE_D + 0.04, { ink: K.INK, bold: true }), 0.47, 0.012, LANE[1]));
    // 印章：一块方章，ok 主色深 / 拒绝纸白 + 斜杠
    const st = add(new T.Group(), STAMP.x, 0, 0, r);
    const stBody = add(K.box(STAMP.w, 0.1, STAMP.d, dark, 0.1), 0, 0, 0, st);
    const stText = swapper(st, (key) => {
      const [word, cmp, okFlag] = key.split('|');
      return K.at(K.silk(word, STAMP.w - 0.08, STAMP.d - 0.06, { sub: cmp, ink: okFlag === '1' ? '#ffffff' : K.INK }), 0, 0.112, 0);
    });
    // 这一步刚记的那行：一圈 Scheduler 蓝
    const ring = new T.Group();
    const RW = BK.x1 - BK.x0 - 0.2, RD = ROW_D, RT = 0.045;
    for (const [bw, bd, x, zz] of [[RW, RT, 0, -RD / 2], [RW, RT, 0, RD / 2], [RT, RD, -RW / 2, 0], [RT, RD, RW / 2, 0]]) {
      add(K.box(bw, 0.02, bd, HI, 0.01, { edges: false }), x, 0, zz, ring);
    }
    add(ring, (BK.x0 + BK.x1) / 2, 0.002, 0, r);
    return { r, chip, letter, ask, bal, askTxt, balTxt, askNum, balNum, stBody, st, stText, ring, cur: [0, 0, 0], to: [0, 0, 0] };
  });

  // ── 计数窗：total_offset、current_offset
  const counters = CNT.xs.map((x, i) => {
    ghostable.push(add(K.box(CNT.w, CNT.h, CNT.d, dark, 0.1), x, BASE, CNT.z));
    ghostable.push(add(K.box(CNT.w - 0.14, 0.02, CNT.d - 0.12, PAPER, 0.06), x, BASE + CNT.h, CNT.z));
    const y = BASE + CNT.h + 0.022, half = (CNT.w - 0.2) / 2;
    ghostable.push(add(K.silk(i === 0 ? '总预留' : '立即占', half + 0.1, CNT.d - 0.14, { sub: i === 0 ? 'total_offset' : 'current_offset', ink: K.INK }),
      x + half / 2 + 0.05, y, CNT.z));
    return swapper(g, (n) => K.at(K.silk(n, half - 0.25, CNT.d - 0.1, { ink: K.INK }), x - half / 2, y, CNT.z));
  });

  // ── 名字、小人站的垫子
  const nameSilk = add(K.silk(label, NAME.w, NAME.d, { sub, ink: K.inkOn(color) }), NAME.x, BASE + 0.012, NAME.z);
  ghostable.push(add(K.box(0.8, 0.04, 0.8, light, 0.1), STAND[0], BASE, STAND[1]));
  const top = BASE + 0.04;

  // ── 占位用的虚线轮廓
  const dashLine = (() => {            // 一圈主色的短划，摆在底板顶面边上
    const dl = new T.Group(), hw = W0 / 2 - 0.1, hd = D0 / 2 - 0.1, DL = 0.42, GAP = 0.2, TH = 0.07;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + step * (i + 0.5), seg = step - GAP;
        add(K.box(horiz ? seg : TH, 0.02, horiz ? TH : seg, color, 0.01, { edges: false }), horiz ? c : off, BASE + 0.003, horiz ? off : c, dl);
      }
    };
    side(2 * hw, true, -hd); side(2 * hw, true, hd); side(2 * hd, false, -hw); side(2 * hd, false, hw);
    g.add(dl);
    return dl;
  })();
  const mats = [];
  for (const o of ghostable) o.traverse((m) => { if (m.material) mats.push([m.material, m.material.opacity, m.material.transparent]); });
  for (const rw of rows) rw.r.traverse((m) => { if (m.material) mats.push([m.material, m.material.opacity, m.material.transparent]); });
  const ghost = (on) => {
    for (const [m, op, tr] of mats) {
      const want = on ? op : op * 0.4;
      if (m.opacity !== want) { m.opacity = want; m.transparent = !on || tr; m.needsUpdate = true; }
    }
    dashLine.visible = !on;
    nameSilk.material.opacity = 1;
  };

  let gen = 0;
  function set(s = {}, animate) {
    // 引擎把每一步的增量并进完整状态后再调 set，所以这里缺的字段一律按默认值
    const state = { rows: s.rows || [], offset: s.offset || [0, 0], on: s.on !== false };
    const list = state.rows.slice(0, 2);
    ghost(state.on);
    counters.forEach((c, i) => c(String(state.offset[i] ?? 0)));

    rows.forEach((rw, i) => {
      const row = list[i];
      if (!row) { rw.to = [0, 0, 0]; return; }
      const c = RID[row.rid] || STEEL;
      K.paint(rw.chip, c);
      K.paint(rw.ask, c);
      rw.letter(String(row.rid));
      rw.askNum('要价 ' + row.ask);
      rw.balNum('余额 ' + row.bal);
      K.paint(rw.stBody, row.ok ? dark : pale);
      rw.st.rotation.y = row.ok ? 0 : 0.18;           // 拒绝章歪着盖
      rw.stText(row.ok ? `放行|${row.ask} < ${row.bal}|1` : `拒绝|${row.ask} ≥ ${row.bal}|0`);
      rw.ring.visible = i === list.length - 1;
      rw.to = [Math.min(FULL, Math.max(0, row.ask)), Math.min(FULL, Math.max(0, row.bal)), 1];
    });

    const me = ++gen;
    const from = rows.map((rw) => (rw.cur[2] < 0.01 ? [0, 0, rw.to[2]] : rw.cur.slice()));
    const step = (k) => {
      if (me !== gen) return;
      rows.forEach((rw, i) => {
        const f = from[i];
        rw.cur = rw.to.map((v, j) => f[j] + (v - f[j]) * k);
        const [a, b, s] = rw.cur;
        rw.r.visible = s > 0.01;
        rw.r.scale.set(1, Math.max(s, 0.001), 1);
        const la = Math.max(a * TOK, 0.001), lb = Math.max(b * TOK, 0.001);
        rw.ask.scale.x = la; rw.ask.position.x = BAR_X0 + la / 2;
        rw.bal.scale.x = lb; rw.bal.position.x = BAR_X0 + lb / 2;
        rw.askTxt.position.x = BAR_X0 + la; rw.balTxt.position.x = BAR_X0 + lb;
      });
    };
    if (animate) K.tween(480, step); else step(1);
  }
  set({}, false);

  const sx = w / W0, sz = d / D0, at = (x, y, z) => [x * sx, y, z * sz];
  const legend = [
    { at: at(BAR_X0 + 0.85, pageTop + 0.14, ROWZ[0] + LANE[0]), title: '要价',
      text: '新算的 + 最多还会输出的 + 一页余量（默认 1）；A：10+8+1=19。',
      ref: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1482, 1488] },
    { at: at(BAR_X0 + 0.2, pageTop + 0.08, ROWZ[0] + LANE[1]), title: '余额',
      text: '空槽 + 可逐出的 − 已替别人预留的；A 那时是 32+0−0=32【假设】。',
      ref: ['python/sglang/srt/mem_cache/prefill_budget.py', 245, 258] },
    { at: at(STAMP.x, pageTop + 0.13, ROWZ[0]), title: '严格小于才放行',
      text: '要价必须严格小于余额，否则这一轮不放它进来。',
      ref: ['python/sglang/srt/mem_cache/prefill_budget.py', 350, 353] },
    { at: at(CNT.xs[0], BASE + CNT.h, CNT.z), title: '放行就记账',
      text: '总预留加 新算 + 一页 + 将来的输出；立即占只加 新算 + 一页。',
      ref: ['python/sglang/srt/mem_cache/prefill_budget.py', 429, 436] },
  ];

  return { group, top, stand: [STAND[0] * sx, STAND[1] * sz], set, legend };
}
