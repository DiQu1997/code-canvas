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

// ───────────────────────── 进入内部：一轮里从等待队列放谁进来，是一笔账 ─────────────────────────
//
// 画面从后到前：
//   ① 最后排：【假设】横幅（只在假设步出现）；N_shared 的 lock_ref（挂锁 + 一排"谁加的这 1"小牌）
//   ② KV 池的 32 个槽（一格一个槽，印槽号），下面一排括号把它分成 空槽 / 可逐出 / 受保护 —— 余额的前两项从这里读
//   ③ 账本：每个候选一块，上一行是要价机（5 块输入牌 → 运算 → total_tokens），下一行是余额机（3 块输入牌 → remaining_total）；
//      右边是比较牌 / 放行章；最右是两个累计数 total_offset、current_offset 和记账算式
//   ④ 最前排：轮次牌、waiting_queue、can_run_list、函数牌 + Scheduler 主线程；右边是这一步用到的标量变量
//
// 部件 → 源码（路径从仓库根写起；srt/ = python/sglang/srt/）
//   要价机 total_tokens     len(fill_ids) − prefix_len + max_new + page_size + 槽位预留     srt/managers/scheduler_components/prefill_admission.py:1482-1488
//   max_new                 min(max_new_tokens − 已出, 4096)                               prefill_admission.py:461-472（_swa_new_tokens）
//   余额机 remaining_total  available + evictable − total_offset                          srt/mem_cache/prefill_budget.py:245-258
//   比较牌 / 放行章          total_tokens < remaining_total 才放行                          prefill_budget.py:350-353；拒绝 → NO_TOKEN prefill_admission.py:1570-1571, 522-527
//   total_offset / current_offset  记账：+= immediate + max_new / += immediate           prefill_budget.py:429-436
//   挂锁 + 小牌              N_shared 的 lock_ref；临时锁 prefill_admission.py:1137-1142, 1312；提交锁 :1667；0→1 才挪账 srt/mem_cache/unified_cache/components/full.py:314-319
//   KV 池格子                空槽 = allocator.available_size()（srt/mem_cache/allocator/token.py:50-52）；可逐出 / 受保护 = 树的两本账
//   new_token_ratio          在跑请求的输出按它打折预留                                     prefill_admission.py:324-330, 406-416
//   蓝色小人                 Scheduler 进程的主线程：准入在它的事件循环里做
//
// 颜色按 model-spec 第十一节：橙 = 这一步读 / 写的；金 = 算定的结果；墨色牌 = 比较 / 计算结果，用完就收；深灰白字 = 变量名牌；
// 半透明 + 虚线边 = 假设中的 / 不存在的。本场景另有约定：请求色块和锁上的小牌用请求的身份色（A 玫红、B 紫、C 棕）。
// 数据：story.md 7.4（预算、锁的真实次序、24 槽对照）、7.5 轮 A1 / B1；算式照 .review/check/r2_budget.py --with-24 的输出。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const PAPER = '#fffaf0', LGREY = '#e9ecef', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';

  // ── 尺寸
  const SW = 26, SD = 15.4, FT = 0.12, PT = FT + 0.04;
  // KV 池
  const CW = 0.56, PX0 = -9.4, ZPOOL = -5.45, ZBR = -4.78, ZBL = -4.32;
  const cx = (i) => PX0 + (i - 0.5) * CW;                    // 第 i 个槽（1 起）的 x
  // 锁
  const ZLOCK = -6.45, XLOCK = -8.25, XHOLD = (k) => -6.55 + k * 2.0;
  // 账本
  const XRID = -12.2, XKIND = -11.05, CHW = 2.1, CHG = 0.55;
  const xc = (i) => -9.3 + i * (CHW + CHG);                 // 第 i 块输入牌的 x
  const XRES = 3.95, RESW = 2.4, XV = 6.75, VW = 2.9;          // 结果牌、比较牌 / 放行章
  const ZA = [-3.05, 0.25], DZB = 1.5;                       // 两块账的"要价"行 z；"余额"行 = 要价行 + DZB
  // 累计数
  const XCNT = 10.75, CNTW = 3.6, ZTO = -3.1, ZCO = -1.7, ZCALC = 0.55;
  // 前排
  const ZQ = 3.65, ZFN = 5.25;
  const XVN = 1.9, XVV = 5.35, ZV0 = 3.65, DZV = 0.76;

  const ASKN = ['len(fill_ids)', 'prefix_len', 'max_new', 'page_size', '槽位预留'], ASKOP = ['−', '+', '+', '+'];
  const BALN = ['空槽 available', '可逐出 evictable', 'total_offset'], BALOP = ['+', '−'];
  const RUNN = ['max_new_tokens − 已出', 'new_token_ratio'], RUNOP = ['×'];

  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  function dashRect(w, d, col, t = 0.05) {
    const g = new THREE.Group(), DL = 0.22, GAP = 0.13;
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
  // 一块印着字的平板，原点在底面中心。o.opacity 半透明，o.dash 虚线边颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.opacity) g.children[0].material.depthWrite = false;
    if (o.dash) g.add(K.at(dashRect(w - 0.06, d - 0.06, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.1, (d - 0.04) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.04) / n)));
    return noShadow(g);
  }
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY, ink: DGREY });
  function frame(w, d, col, t = 0.08) {
    const g = new THREE.Group();
    for (const [bw, bd, x, z] of [[w + t, t, 0, -d / 2], [w + t, t, 0, d / 2], [t, d, -w / 2, 0], [t, d, w / 2, 0]]) g.add(K.at(K.box(bw, 0.05, bd, col, 0.02, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 一块输入牌：上面深灰名牌（变量名），下面值牌。mode：'read' 这一步读（值牌纸白 + 橙框）/ 'hot' 这一步写（橙）/ 'gold' 算定 / '' 中性
  function chip(name, val, mode, w = CHW) {
    const g = new THREE.Group();
    g.add(K.at(plate(name, w, 0.5, NAME, { h: 0.05 }), 0, 0, -0.38));
    const c = mode === 'hot' ? HOT : mode === 'gold' ? GOLD : PAPER;
    g.add(K.at(plate(String(val), w, 0.66, c, { h: 0.1 }), 0, 0, 0.22));
    if (mode === 'read') g.add(K.at(frame(w + 0.06, 0.72, HOT), 0, 0.06, 0.22));
    if (mode === 'gold') g.add(K.at(frame(w + 0.04, 0.7, INK, 0.05), 0, 0.06, 0.22));
    return noShadow(g);
  }
  function op(sym) {
    const g = new THREE.Group();
    g.add(K.cyl(0.26, 0.06, MGREY, { seg: 20 }));
    g.add(K.at(K.silk(sym, 0.46, 0.46, { ink: INK }), 0, 0.072, 0));
    return noShadow(g);
  }
  function padlock(n, hot) {
    const g = new THREE.Group();
    g.add(K.box(1.1, 0.24, 0.7, hot ? HOT : PAPER, 0.06));
    const sh = K.solid(new THREE.TorusGeometry(0.26, 0.07, 8, 18, Math.PI), DGREY, { edges: false });
    sh.position.set(0, 0.24, -0.33);
    g.add(sh);
    g.add(K.at(K.silk(String(n), 0.9, 0.62, { ink: K.inkOn(hot ? HOT : PAPER) }), 0, 0.252, 0.02));
    return noShadow(g);
  }
  const RIDC = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };

  // ── 常驻：地板
  group.add(K.box(SW, FT, SD, K.shade(color, 1.9), 0.2));

  // ── 状态 → 画面（字段都可省）
  //   round  轮次牌文字    fn [函数, 小字]  函数牌 + Scheduler 小人
  //   queue  [rid]  waiting_queue    cand  正在定价的那个（橙框）    crl [rid]  can_run_list
  //   pool   { n 32|24, tree 0|17, prot 0|8, hot 受保护那段这一步刚挪, bnew B 刚分到的 18、19 }
  //   lock   { holders: ['Bt','B','Ct','C'] 每块 = 一次 +1, hot 这一步动了 }
  //   rows   [{ who, ask: [5 个值], askM 'read'|'gold'|'', bal: [3 个值], balM, res: [要价, 余额], cmp: [行] 墨色比较牌, stamp 'ok'|'no' }]
  //   off    [total_offset, current_offset]   offHot   calc [行] 记账算式（墨色）
  //   vars   [[名字, 值, 'hot'|'gold'|'']]    hypo [横幅两行]
  function build(s, W) {
    // 轮次、队列、函数牌
    if (s.round) W(`round|${s.round}`, () => plate(s.round, 2.1, 0.64, PAPER, { h: 0.06, dash: INK }), [-11.75, PT, ZQ]);
    if (s.queue) {
      W('qtag', () => plate('waiting_queue', 2.6, 0.5, NAME, { h: 0.05 }), [-8.85, PT, ZQ]);
      s.queue.forEach((r, i) => {
        W(`q${i}|${r}`, () => plate(r, 0.78, 0.64, RIDC[r], { h: 0.1 }), [-7.05 + i * 0.92, PT, ZQ]);
        if (s.cand === r) W(`qf${i}`, () => frame(0.86, 0.72, HOT), [-7.05 + i * 0.92, PT + 0.06, ZQ]);
      });
      W('ctag', () => plate('can_run_list', 2.3, 0.5, NAME, { h: 0.05 }), [-3.95, PT, ZQ]);
      const crl = s.crl || [];
      if (!crl.length) W('crl0', () => plate('[ ]', 0.78, 0.64, PAPER, { h: 0.06 }), [-2.3, PT, ZQ]);
      crl.forEach((r, i) => W(`crl${i}|${r}`, () => plate(r, 0.78, 0.64, RIDC[r], { h: 0.1 }), [-2.3 + i * 0.92, PT, ZQ]));
    }
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.0, 1.15, LGREY, { h: 0.1 }), [-10.0, PT, ZFN]);
      W('man', () => person(MAN), [-6.85, PT, ZFN]);
      W('manTag', () => plate('Scheduler 主线程', 2.7, 0.55, NAME, { h: 0.05 }), [-4.6, PT, ZFN]);
    }
    // KV 池
    if (s.pool) {
      const p = s.pool, n = p.n || 32, tree = p.tree || 0, prot = p.prot || 0;
      W(`ptitle|${n}`, () => plate(['KV 池', `【假设】${n} 槽`], 2.5, 1.0, LGREY, { h: 0.08 }), [-11.45, PT, ZPOOL + 0.12]);
      const kind = (i) => (i > n ? 'none' : i <= prot ? 'prot' : i <= tree ? 'evict' : p.bnew && (i === 18 || i === 19) ? 'b' : 'free');
      for (let i = 1; i <= 32; i++) {
        const k = kind(i);
        if (k === 'none') { W(`cell${i}|none`, () => ghost(String(i), CW - 0.06, 0.74), [cx(i), PT, ZPOOL]); continue; }
        const c = k === 'prot' ? (p.hot ? HOT : DGREY) : k === 'evict' ? LGREY : k === 'b' ? K.shade(RIDC.B, 1.5) : PAPER;
        W(`cell${i}|${c}`, () => plate(String(i), CW - 0.06, 0.74, c, { h: 0.1 }), [cx(i), PT, ZPOOL]);
      }
      // 括号：每一段一根横杆 + 一块牌
      const segs = [];
      if (prot) segs.push([1, prot, `受保护 protected ${prot}`, p.hot ? HOT : DGREY]);
      if (tree > prot) segs.push([prot + 1, tree, `可逐出 evictable ${tree - prot}`, LGREY]);
      if (p.bnew) segs.push([18, 19, 'B 已占', K.shade(RIDC.B, 1.5)]);
      const f0 = p.bnew ? 20 : tree + 1;
      if (n >= f0) segs.push([f0, n, `空槽 available ${n - f0 + 1}`, PAPER]);
      if (n < 32) segs.push([n + 1, 32, '假设下没有', LGREY, 1]);
      for (const [a, b, t, c, gh] of segs) {
        const x0 = cx(a) - CW / 2 + 0.05, x1 = cx(b) + CW / 2 - 0.05, xm = (x0 + x1) / 2;
        W(`br|${a}-${b}|${c}`, () => noShadow(K.box(x1 - x0, 0.05, 0.09, gh ? MGREY : DGREY, 0.02, { edges: false })), [xm, PT, ZBR]);
        W(`bl|${a}-${b}|${t}|${c}`, () => (gh ? ghost(t, x1 - x0, 0.62) : plate(t, x1 - x0, 0.62, c, { h: 0.06 })), [xm, PT, ZBL]);
      }
    }
    // 锁
    if (s.lock) {
      const hs = s.lock.holders || [];
      W('locktag', () => plate('N_shared 的 lock_ref', 2.9, 0.52, NAME, { h: 0.05 }), [-11.3, PT, ZLOCK]);
      W(`lock|${hs.length}|${!!s.lock.hot}`, () => padlock(hs.length, s.lock.hot), [XLOCK, PT, ZLOCK]);
      const lab = { Bt: ['B 临时锁', K.shade(RIDC.B, 1.45)], B: ['B 的 req.lock', RIDC.B], Ct: ['C 临时锁', K.shade(RIDC.C, 1.5)], C: ['C 的 req.lock', RIDC.C] };
      hs.forEach((h, k) => W(`hold${k}|${h}`, () => plate(lab[h][0], 1.85, 0.6, lab[h][1], { h: 0.08 }), [XHOLD(k), PT, ZLOCK]));
      if (!hs.length) W('hold0|none', () => plate('没人锁', 1.85, 0.6, PAPER, { h: 0.05 }), [XHOLD(0), PT, ZLOCK]);
    }
    // 账本
    (s.rows || []).forEach((r, k) => {
      if (!r) return;
      const za = ZA[k], zb = za + DZB, zm = (za + zb) / 2;
      W(`rid${k}|${r.who}|${!!r.run}`, () => plate(r.who, 0.95, r.run ? 1.1 : 2.2, RIDC[r.who], { h: 0.12 }), [XRID, PT, r.run ? za + 0.1 : zm]);
      const res = r.res || [];
      const band = (z, tag) => W(`band${k}${tag}`, () => noShadow(K.box(XRES + RESW / 2 + 0.25 - (XKIND - 0.6), 0.02, 1.36, '#f1f3f5', 0.1, { edges: false })), [(XRES + RESW / 2 + 0.25 + XKIND - 0.6) / 2, FT, z - 0.08]);
      if (r.run || r.ask) band(za, 'a');
      if (r.bal) band(zb, 'b');
      if (r.run) {
        W(`kind${k}r`, () => plate('预留', 0.95, 0.6, PAPER, { h: 0.05 }), [XKIND, PT, za + 0.2]);
        r.run.forEach((v, i) => W(`r${k}.${i}|${RUNN[i]}|${v}|${r.runM}`, () => chip(RUNN[i], v, r.runM === 'read' ? 'read' : ''), [xc(i), PT, za]));
        RUNOP.forEach((o, i) => W(`ro${k}.${i}|${o}`, () => op(o), [xc(i) + (CHW + CHG) / 2, PT, za + 0.22]));
        W(`re${k}`, () => op('='), [xc(1) + (CHW + CHG) / 2 + 0.05, PT, za + 0.22]);
        const l0 = xc(1) + (CHW + CHG) / 2 + 0.3, l1 = XRES - RESW / 2 - 0.08;
        W(`rl${k}`, () => noShadow(K.box(l1 - l0, 0.04, 0.08, MGREY, 0.02, { edges: false })), [(l0 + l1) / 2, PT, za + 0.22]);
        W(`rr${k}|${res[0]}|${r.runM}`, () => chip('B 的预留', res[0], r.runM === 'read' ? 'hot' : 'gold', RESW), [XRES, PT, za]);
      }
      if (r.ask) {
        W(`kind${k}a`, () => plate('要价', 0.95, 0.6, PAPER, { h: 0.05 }), [XKIND, PT, za + 0.2]);
        if (r.mini || r.miniA) W(`af${k}|${r.ask.join()}`, () => plate(`${r.ask[0]} − ${r.ask[1]} + ${r.ask[2]} + ${r.ask[3]} + ${r.ask[4]}  =`, 5.0, 0.62, PAPER, { h: 0.05 }), [XRES - RESW / 2 - 2.7, PT, za + 0.22]);
        else {
        r.ask.forEach((v, i) => W(`a${k}.${i}|${ASKN[i]}|${v}|${r.askM}`, () => chip(ASKN[i], v, r.askM === 'read' ? 'read' : ''), [xc(i), PT, za]));
        ASKOP.forEach((o, i) => W(`ao${k}.${i}|${o}`, () => op(o), [xc(i) + (CHW + CHG) / 2, PT, za + 0.22]));
        W(`ae${k}`, () => op('='), [xc(4) + (CHW + CHG) / 2 + 0.05, PT, za + 0.22]);
        }
        W(`ar${k}|${res[0]}|${r.askM}`, () => chip('total_tokens', res[0], r.askM === 'read' ? 'hot' : 'gold', RESW), [XRES, PT, za]);
      }
      if (r.bal) {
        W(`kind${k}b`, () => plate('余额', 0.95, 0.6, PAPER, { h: 0.05 }), [XKIND, PT, zb + 0.2]);
        if (r.mini) W(`bf${k}|${r.bal.join()}`, () => plate(`${r.bal[0]} + ${r.bal[1]} − ${r.bal[2]}  =`, 5.0, 0.62, PAPER, { h: 0.05 }), [XRES - RESW / 2 - 2.7, PT, zb + 0.22]);
        else {
        r.bal.forEach((v, i) => W(`b${k}.${i}|${BALN[i]}|${v}|${r.balM}`, () => chip(BALN[i], v, r.balM === 'read' ? 'read' : ''), [xc(i), PT, zb]));
        BALOP.forEach((o, i) => W(`bo${k}.${i}|${o}`, () => op(o), [xc(i) + (CHW + CHG) / 2, PT, zb + 0.22]));
        W(`be${k}`, () => op('='), [xc(2) + (CHW + CHG) / 2 + 0.05, PT, zb + 0.22]);
        const l0 = xc(2) + (CHW + CHG) / 2 + 0.3, l1 = XRES - RESW / 2 - 0.08;
        W(`bl${k}`, () => noShadow(K.box(l1 - l0, 0.04, 0.08, MGREY, 0.02, { edges: false })), [(l0 + l1) / 2, PT, zb + 0.22]);
        }
        W(`br${k}|${res[1]}|${r.balM}`, () => chip('remaining_total', res[1], r.balM === 'read' ? 'hot' : 'gold', RESW), [XRES, PT, zb]);
      }
      if (r.cmp) W(`cmp${k}|${r.cmp.join('|')}`, () => plate(r.cmp, VW, 0.5 * r.cmp.length + 0.2, INK, { h: 0.1 }), [XV, PT, zm]);
      if (r.stamp) {
        const ok = r.stamp === 'ok', t = ok ? ['放行', `${res[0]} < ${res[1]}`] : ['拒绝', `${res[0]} < ${res[1]} 不成立`];
        W(`st${k}|${t.join('|')}`, () => { const g = plate(t, VW - 0.4, 1.25, ok ? GOLD : PAPER, { h: 0.1, ink: INK }); g.add(K.at(frame(VW - 0.36, 1.29, INK, 0.06), 0, 0.06, 0)); return g; }, [XV, PT, zm]);
      }
    });
    // 累计数 + 记账算式
    if (s.off) {
      const [to, co] = s.off, c = s.offHot ? HOT : PAPER;
      W('totag', () => plate('total_offset · 总预留', CNTW, 0.5, NAME, { h: 0.05 }), [XCNT, PT, ZTO - 0.55]);
      W(`toval|${to}|${c}`, () => plate(String(to), CNTW, 0.72, c, { h: 0.12 }), [XCNT, PT, ZTO + 0.1]);
      W('cotag', () => plate('current_offset · 立即占', CNTW, 0.5, NAME, { h: 0.05 }), [XCNT, PT, ZCO - 0.55]);
      W(`coval|${co}|${c}`, () => plate(String(co), CNTW, 0.72, c, { h: 0.12 }), [XCNT, PT, ZCO + 0.1]);
    }
    if (s.calc) W(`calc|${s.calc.join('|')}`, () => plate(s.calc, 4.6, 0.6 * s.calc.length + 0.16, INK, { h: 0.1 }), [10.55, PT, ZCALC + 0.3 * (s.calc.length - 3)]);
    // 前排右：变量
    (s.vars || []).forEach(([name, val, mode], i) => {
      const z = ZV0 + i * DZV, c = mode === 'hot' ? HOT : mode === 'gold' ? GOLD : PAPER;
      W(`vn${i}|${name}`, () => plate(name, 3.9, 0.6, NAME, { h: 0.06 }), [XVN, PT, z]);
      W(`vv${i}|${val}|${c}`, () => plate(val, 2.8, 0.6, c, { h: 0.1 }), [XVV, PT, z]);
    });
    // 假设：横幅 + 一圈虚线把池子和账本框起来
    if (s.hypo) {
      W(`hypo|${s.hypo.join('|')}`, () => plate(s.hypo, 12.0, 0.7, PAPER, { h: 0.08, dash: INK }), [0.6, PT, -7.22]);
      W('hypoRect', () => dashRect(SW - 0.36, SD - 0.36, INK, 0.08), [0, FT + 0.002, 0]);
    }
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p) => wanted.set(key, { make, p }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice() };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 镜头和标注锚点
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.0];
  const aAt = (k, i) => [xc(i) + 0.6, PT + 0.14, ZA[k] + 0.22];          // 要价第 i 块值牌
  const bAt = (k, i) => [xc(i) + 0.6, PT + 0.14, ZA[k] + DZB + 0.22];    // 余额第 i 块值牌
  const arAt = (k) => [XRES + 0.7, PT + 0.14, ZA[k] + 0.22];
  const brAt = (k) => [XRES + 0.7, PT + 0.14, ZA[k] + DZB + 0.22];
  const vAt = (k) => [XV, PT + 0.14, ZA[k] + DZB / 2];
  const cellAt = (i) => [cx(i), PT + 0.12, ZPOOL];
  const blAt = (a, b) => [(cx(a) + cx(b)) / 2, PT + 0.08, ZBL];
  const lockAt = [XLOCK, PT + 0.24, ZLOCK], holdAt = (k) => [XHOLD(k), PT + 0.1, ZLOCK];
  const toAt = [XCNT, PT + 0.14, ZTO + 0.1], coAt = [XCNT, PT + 0.14, ZCO + 0.1], calcAt = [10.55, PT + 0.12, ZCALC];
  const varAt = (i) => [XVV, PT + 0.12, ZV0 + i * DZV];
  const qAt = (i) => [-7.05 + i * 0.92, PT + 0.12, ZQ], crlAt = (i) => [-2.3 + i * 0.92, PT + 0.12, ZQ];

  // 常用视野
  const V_ALL = V(-13, -7.7, 13, 7.7);
  const V_ROW0 = V(-12.7, -3.8, 8.4, -0.8);
  const V_ASK0 = V(-12.7, -3.8, 5.3, -2.0);
  const V_ROW1 = V(-12.7, -0.5, 8.4, 2.4);
  const V_BAL0 = V(-12.7, -5.9, 5.3, -0.8);
  const V_BAL1 = V(-12.7, -5.9, 5.3, 2.4);
  const V_CNT = V(0.9, -4.0, 12.9, 1.6);
  const V_LOCK = V(-12.8, -6.9, 9.0, -3.9);
  const V_Q = V(-12.9, 2.9, 7.4, 6.9);

  // ── 每一步的底子
  const FA = ['get_new_batch_prefill()', '轮 A1 · 排这一轮的 prefill 批'];
  const FA_ADD = ['adder.add_one_req(A)', '轮 A1 · 给 A 定价'];
  const FB_ADD = ['adder.add_one_req(B)', '轮 B1 · 给 B 定价'];
  const FC_ADD = ['adder.add_one_req(C)', '轮 B1 · 给 C 定价'];
  const VARS = (ratio = '', chunk = '', cap = '') => [['new_token_ratio', '0.7', ratio], ['rem_chunk_tokens', '8192', chunk], ['名额 num_allocatable', '4', cap]];
  const A0 = { round: '轮 A1', queue: ['A'], fn: FA, pool: { n: 32 } };
  const ASK_A = [10, 0, 8, 1, 0], ASK_BC = [10, 8, 8, 1, 0];
  const P17 = { n: 32, tree: 17 }, P8 = { n: 32, tree: 17, prot: 8 };
  const B0 = { round: '轮 B1', queue: ['B', 'C'], pool: P8 };
  const rowB = (o) => ({ who: 'B', ask: ASK_BC, askM: '', bal: [15, 9, 0], balM: '', res: [11, 24], stamp: 'ok', ...o });
  const rowC = (o) => ({ who: 'C', ask: ASK_BC, askM: '', miniA: 1, res: [11, 13], ...o });
  const L = (...h) => ({ holders: h });
  const LH = (...h) => ({ holders: h, hot: 1 });

  const steps = [
    { title: '一轮准入：布局',
      text: '轮 A1（调度器的事件循环转一次叫一轮）：请求 A 刚进等待队列，调度器要决定这一轮把谁放进 prefill 批（prefill：把一条请求还没算过的 prompt token 一次算完）。这个决定是一笔账：后排是 KV 池的槽（一个槽存一个 token 的 K/V），中间是账本——每个候选一块，上一行算"要价"，下一行算"余额"，右边比大小、记账；前排是等待队列和这一步在跑的函数。',
      code: ['python/sglang/srt/managers/scheduler.py', 5456, 5462],
      view: V_ALL,
      state: { ...A0, vars: VARS() },
      notes: [
        { at: cellAt(16), title: 'KV 池', text: '【假设】32 个槽（槽 0 是占位，不算）。A1 时树是空的，32 个全空。' },
        { at: [XRES - 3, PT + 0.1, -1.6], title: '账本', text: '先空着：一会儿给 A 定价时出现第一块。' },
        { at: qAt(0), title: '等待队列 [A]', text: 'A 的 10 个 prompt token 刚到。' },
      ] },
    { title: '名额：最多再收 4 条',
      text: '先看人数上限：名额 = min(上限 4 − 在跑的 0, 空着的行 4) = 4（行：req_to_token 表里一条请求占一行，【假设】可用 4 行）。排序用默认的 FCFS（先来先服务）：没设优先级时排序函数什么也不做，队列保持到达顺序。',
      code: ['python/sglang/srt/managers/scheduler.py', 5206, 5219],
      view: V_Q,
      state: { ...A0, vars: VARS('', '', 'hot') },
      notes: [
        { at: varAt(2), title: '名额 = 4', text: 'slot_budget = 4 − 0，row_budget = 空行 4，取小（第 5206、5212-5219 行）。' },
        { at: qAt(0), title: 'FCFS 不动顺序', text: 'priority_sign 为 None 时 sort 直接返回（rankers/cache_agnostic.py:35）。' },
      ] },
    { title: '建账本：预留从 0 起',
      text: '每轮新建一个 PrefillAdder，里面带一本账（PrefillBudget），两个累计数 total_offset、current_offset 都从 0 起。新建时先替"在跑的请求"预留它们将来的输出：A1 没有在跑的请求，这一项加 0。new_token_ratio 0.7 也传进来了，但这一轮没东西可乘；rem_chunk_tokens = 8192 是一次 prefill 最多算几个 token（H100 默认值）。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 324, 330],
      view: V(0.0, -4.0, 12.9, 6.6),
      state: { ...A0, off: [0, 0], offHot: 1, vars: VARS('hot', 'hot', '') },
      notes: [
        { at: toAt, title: 'total_offset = 0', text: '已经替别人预留的总量（含将来的输出）。' },
        { at: coAt, title: 'current_offset = 0', text: '这一轮马上要占的量（不含将来的输出）。' },
        { at: varAt(0), title: 'new_token_ratio = 0.7', text: '默认初值。只用来给在跑请求的输出打折；本时间线里它没影响任何一个数，最后的假设步才用上。' },
      ] },
    { title: 'A 的要价：19',
      text: '给 A 定价，按"把它跑完要多少"算，不按"现在要多少"：要新算的 token（10 − 命中的 0）+ 最多还会输出的 max_new（min(8 − 已出 0, 4096) = 8；4096 是默认的上限）+ 一页余量 page_size 1 + 槽位预留 0 = 19。命中长度 prefix_len 是前缀树查出来的（见"前缀树"零件）。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1482, 1488],
      view: V_ASK0,
      state: { ...A0, cand: 'A', fn: FA_ADD, off: [0, 0], rows: [{ who: 'A', ask: ASK_A, askM: 'read', res: [19] }] },
      notes: [
        { at: aAt(0, 2), title: 'max_new = 8', text: '要价里算上了将来的输出：A 还会生成最多 8 个 token，每个都要一个槽。' },
        { at: aAt(0, 3), title: '+1 是什么', text: '每条请求一页的余量（page_size，默认 1）。源码注释：分页分配器给一条请求可能多用一页（第 1479-1481 行）。' },
        { at: arAt(0), title: 'total_tokens = 19', text: '橙 = 这一步刚算出；下一步变金。' },
      ] },
    { title: 'A 的余额：32',
      text: '余额 remaining_total = 空槽 + 可逐出 − 已经替别人预留的（total_offset）。空槽从分配器读：32 个；可逐出从前缀树读：树是空的，0；total_offset 还是 0。余额 = 32 + 0 − 0 = 32。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 245, 258],
      view: V_BAL0,
      state: { ...A0, cand: 'A', fn: FA_ADD, off: [0, 0], rows: [{ who: 'A', ask: ASK_A, askM: '', bal: [32, 0, 0], balM: 'read', res: [19, 32] }] },
      notes: [
        { at: blAt(1, 32), title: '空槽 32', text: 'allocator.available_size()：空闲槽的个数。' },
        { at: bAt(0, 1), title: '可逐出也算余额', text: '树里没人锁的段，分配器不够时可以逐出、把槽收回来（怎么逐出见"锁与逐出"零件），所以算作可用。' },
        { at: brAt(0), title: 'remaining_total = 32', text: '每次读都现算，不是存下来的数。' },
      ] },
    { title: '19 < 32：放行',
      text: '比大小：要价严格小于余额才放行（第 352 行用的是 <，等于也不行）。19 < 32，A 装得下。另一道关是这一轮的计算量：A 要新算 10 个，不超过 rem_chunk_tokens 8192，不用切块。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 350, 353],
      view: V_ROW0,
      state: { ...A0, cand: 'A', fn: FA_ADD, off: [0, 0], rows: [{ who: 'A', ask: ASK_A, askM: '', bal: [32, 0, 0], balM: '', res: [19, 32], cmp: ['19 < 32', '→ 放行'] }] },
      notes: [
        { at: vAt(0), title: '严格小于', text: '墨色牌 = 一次比较的结果，用完就收。' },
      ] },
    { title: '记账：19 / 11',
      text: '放行后记账（reserve）：immediate（马上要占的）= 新算 10 + 一页 1 + 0 = 11；total_offset += 11 + 将来的输出 8 → 19；current_offset += 11 → 11。注意这只是记账：槽还没分配，真正拿槽在组批时（见"KV 池与分配器"零件）。A 进了 can_run_list。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 429, 436],
      view: V(-3.8, -4.0, 12.9, 3.4),
      state: { ...A0, fn: FA_ADD, crl: ['A'], off: [19, 11], offHot: 1, calc: ['immediate 10 + 1 + 0 = 11', 'total_offset 0 + 11 + 8 = 19', 'current_offset 0 + 11 = 11'],
        rows: [{ who: 'A', ask: ASK_A, askM: '', bal: [32, 0, 0], balM: '', res: [19, 32], stamp: 'ok' }] },
      notes: [
        { at: toAt, title: 'total_offset = 19', text: '替 A 连将来的 8 个输出一起预留。后来的候选算余额时要先扣掉它。' },
        { at: coAt, title: 'current_offset = 11', text: '这一轮 prefill 马上要占的。' },
        { at: crlAt(0), title: 'can_run_list = [A]', text: '放行的请求排进这一轮的 prefill 批（_admit，prefill_admission.py:426-428）。' },
      ] },
    { title: '还能收，但队列空了',
      text: '放行后再看一眼账：remaining_total = 32 − 19 = 13，remaining_current = 32 − 11 = 21，两个都 > 0，返回 CONTINUE（还能收下一个）。可等待队列里只有 A，循环结束。轮 A1 的账就这些：A 单独成一批去 prefill。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 606, 609],
      view: V(-3.8, -4.0, 12.9, 3.4),
      state: { ...A0, fn: FA_ADD, crl: ['A'], off: [19, 11], calc: ['remaining_total 32 − 19 = 13', 'remaining_current 32 − 11 = 21', '都 > 0 → CONTINUE'],
        rows: [{ who: 'A', ask: ASK_A, askM: '', bal: [32, 0, 0], balM: '', res: [19, 32], stamp: 'ok' }] },
      notes: [
        { at: calcAt, title: '两个都要 > 0', text: 'has_capacity（prefill_budget.py:272）。这决定的是"下一个候选还看不看"，不是 A 进不进。' },
      ] },
    { title: '换段：轮 B1，新账本',
      text: '时间跳到轮 B1：A 已经结束，它算过的 17 个 token 留在前缀树里（槽 1–17，没人锁），空槽是 18–32 共 15 个。B、C 同一轮到达，B 在前。新的一轮新建账本，两个累计数又从 0 起；没有在跑的请求，不预留。',
      code: ['python/sglang/srt/managers/scheduler.py', 5456, 5462],
      view: V_LOCK,
      state: { round: '轮 B1', queue: ['B', 'C'], fn: ['get_new_batch_prefill()', '轮 B1 · 排这一轮的 prefill 批'], pool: P17, lock: L(), off: [0, 0] },
      notes: [
        { at: blAt(1, 17), title: '可逐出 17', text: 'A 留下的 N_A（prompt 10 个）+ N_A_out（输出 7 个），A 结束时锁已放掉。' },
        { at: blAt(18, 32), title: '空槽 15', text: '槽 18–32。' },
        { at: lockAt, title: 'N_shared 的锁 = 0', text: 'lock_ref 是计数：每条用到这个节点的请求给它 +1；不为 0 的节点不会被逐出。' },
      ] },
    { title: 'B 的要价：11',
      text: 'B 刚在前缀树里匹配完（scheduler.py:5631）：命中 8 个 token（和 A 共有的 Answer in one word. The capital of），N_A 在第 8 位劈成 N_shared 8 + N_A_tail 2（见"前缀树"零件），B 借用 N_shared 那 8 个槽里 A 当年算好的 K/V。要价 = 10 − 8 + 8 + 1 + 0 = 11：只有 2 个新 token 要算，但将来的 8 个输出照样全额算上。定价在加临时锁之前（第 1301 行），锁只影响余额。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1482, 1488],
      view: V_ASK0,
      state: { ...B0, pool: P17, lock: L(), cand: 'B', fn: FB_ADD, off: [0, 0], rows: [{ who: 'B', ask: ASK_BC, askM: 'read', res: [11] }] },
      notes: [
        { at: aAt(0, 1), title: 'prefix_len = 8', text: '命中的部分不用再算，也不占新槽。' },
        { at: arAt(0), title: 'total_tokens = 11', text: '2 个新算 + 8 个将来的输出 + 1 页余量。' },
      ] },
    { title: '临时锁 B：0 → 1',
      text: '进入 with self._lock_node(B.last_node)：给 B 命中的节点 N_shared 临时加一把锁，lock_ref 0 → 1。源码注释写明用意："临时钉住，把这段前缀从可逐出的预算里排除"。不锁的话，B 要借的这 8 个槽会被算成可逐出——可一旦真被逐出，B 就没得借了，同一批槽被算了两次。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1310, 1312],
      view: V_LOCK,
      state: { ...B0, pool: P17, lock: LH('Bt'), cand: 'B', fn: FB_ADD, off: [0, 0], rows: [{ who: 'B', ask: ASK_BC, askM: '', res: [11] }] },
      notes: [
        { at: lockAt, title: 'lock_ref = 1', text: '橙 = 这一步刚改。' },
        { at: holdAt(0), title: 'B 临时锁', text: '这一把只活在 with 块里：定价、提交都在块内，出块就解开（prefill_admission.py:1137-1142）。' },
      ] },
    { title: '0→1 才挪账：17 → 9',
      text: '加锁时沿路径往根走，遇到 lock_ref 原来是 0 的节点，把它那段 token 数从"可逐出"挪到"受保护"：N_shared 的 8 个，可逐出 17 → 9，受保护 0 → 8。锁的账本怎么挪、怎么挪回来，细节见"锁与逐出"零件；这里只用它的结论：锁住的不算可逐出。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 314, 319],
      view: V_LOCK,
      state: { ...B0, pool: { ...P8, hot: 1 }, lock: L('Bt'), cand: 'B', fn: FB_ADD, off: [0, 0], rows: [{ who: 'B', ask: ASK_BC, askM: '', res: [11] }] },
      notes: [
        { at: cellAt(4), title: '槽 1–8 受保护', text: 'N_shared 的 8 个槽：B 要借用它们，不能再当可逐出。' },
        { at: blAt(9, 17), title: '可逐出 9', text: '剩下 N_A_tail 2 + N_A_out 7，没人锁。' },
      ] },
    { title: 'B 的余额：24',
      text: '余额 = 空槽 15 + 可逐出 9 − total_offset 0 = 24。可逐出读到的是加了临时锁之后的 9，不是 17。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 245, 258],
      view: V_BAL0,
      state: { ...B0, lock: L('Bt'), cand: 'B', fn: FB_ADD, off: [0, 0], rows: [{ who: 'B', ask: ASK_BC, askM: '', bal: [15, 9, 0], balM: 'read', res: [11, 24] }] },
      notes: [
        { at: bAt(0, 1), title: '可逐出 = 9', text: '上一步刚从 17 降下来。' },
        { at: brAt(0), title: 'remaining_total = 24', text: '15 + 9 − 0。' },
      ] },
    { title: '11 < 24：放行',
      text: '要价 11 严格小于余额 24，B 装得下。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 350, 353],
      view: V_ROW0,
      state: { ...B0, lock: L('Bt'), cand: 'B', fn: FB_ADD, off: [0, 0], rows: [rowB({ stamp: null, cmp: ['11 < 24', '→ 放行'] })] },
      notes: [{ at: vAt(0), title: '11 < 24', text: '墨色牌用完就收：下一步换成金色的放行章。' }] },
    { title: '提交：B 的锁 1 → 2',
      text: '还在 with 块里面就提交（第 1472 行）：req.lock = lock(N_shared)，这是 B 自己的锁，要一直拿到 B 结束才放。lock_ref 1 → 2。这一下不挪账：lock_ref 原来不是 0，那 8 个早已在"受保护"里了。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1666, 1668],
      view: V_LOCK,
      state: { ...B0, lock: LH('Bt', 'B'), cand: 'B', fn: FB_ADD, crl: ['B'], off: [0, 0], rows: [rowB()] },
      notes: [
        { at: lockAt, title: 'lock_ref = 2', text: '临时锁 1 + B 的锁 1。' },
        { at: holdAt(1), title: 'B 的 req.lock', text: 'B 结束释放时才减掉。' },
        { at: blAt(1, 8), title: '受保护仍是 8', text: '只有 0 → 1 那一下挪账。' },
      ] },
    { title: '记账：11 / 3',
      text: '照 A 那次记账：immediate = 新算 2 + 一页 1 + 0 = 3；total_offset = 0 + 3 + 8 = 11；current_offset = 0 + 3 = 3。B 只占 2 个新槽，账本却替它留了 11：2 个新槽、1 页余量、将来的 8 个输出。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 429, 436],
      view: V(-3.8, -4.0, 12.9, 3.4),
      state: { ...B0, lock: L('Bt', 'B'), cand: 'B', fn: FB_ADD, crl: ['B'], off: [11, 3], offHot: 1, calc: ['immediate 2 + 1 + 0 = 3', 'total_offset 0 + 3 + 8 = 11', 'current_offset 0 + 3 = 3'], rows: [rowB()] },
      notes: [
        { at: toAt, title: '替 B 预留 11', text: '接下来给 C 算余额时，要先扣掉这 11。' },
      ] },
    { title: '出 with：临时锁解开 2 → 1',
      text: '提交完，with 块结束，finally 里解开临时锁：lock_ref 2 → 1。净结果：B 持有 1 把锁。2 → 1 也不挪账（只有 1 → 0 那一下才挪回可逐出，full.py:363-366），所以槽 1–8 仍受保护。再看名额：can_run_list 1 条 < 4，账上 remaining_total 13、remaining_current 21 都 > 0，接着看 C。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1139, 1142],
      view: V_LOCK,
      state: { ...B0, lock: LH('B'), cand: 'B', fn: FB_ADD, crl: ['B'], off: [11, 3], rows: [rowB()] },
      notes: [
        { at: lockAt, title: 'lock_ref = 1', text: 'B 定价这一段，锁的次序是 0 → 1 → 2 → 1。' },
        { at: cellAt(4), title: '仍受保护', text: 'B 的锁还在。' },
      ] },
    { title: 'C：临时锁 1 → 2，不挪账',
      text: 'C 命中同一个 N_shared，要价照 B 的算式得 11（10 − 8 + 8 + 1 + 0，不再逐项演）。B 那一块只留结果。C 进 with 加临时锁：lock_ref 1 → 2。这回原值是 1 不是 0，不挪账，可逐出仍是 9——同一段 8 个槽不会被扣两次。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 314, 319],
      view: V(-12.8, -6.9, 9.0, 2.0),
      state: { ...B0, lock: LH('B', 'Ct'), cand: 'C', fn: FC_ADD, crl: ['B'], off: [11, 3], rows: [rowB({ mini: 1 }), rowC({ res: [11] })] },
      notes: [
        { at: holdAt(1), title: 'C 临时锁', text: '和 B 的锁叠在同一个计数上。' },
        { at: blAt(9, 17), title: '可逐出仍是 9', text: 'if cd.lock_ref == 0 才挪（第 314 行），这次跳过。' },
        { at: arAt(1), title: 'C 要价 11', text: '和 B 同样的算式，这一步不是重点，直接写成金色结果。' },
      ] },
    { title: 'C 的余额：13',
      text: '余额 = 空槽 15 + 可逐出 9 − total_offset 11 = 13。C 这一轮只要 2 个新槽，空槽明明有 15 个，余额却只有 13：账本先扣掉了替 B 预留的 11。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 256, 258],
      view: V_BAL1,
      state: { ...B0, lock: L('B', 'Ct'), cand: 'C', fn: FC_ADD, crl: ['B'], off: [11, 3], rows: [rowB({ mini: 1 }), rowC({ bal: [15, 9, 11], balM: 'read' })] },
      notes: [
        { at: bAt(1, 2), title: '扣掉 B 的 11', text: '来自 total_offset：B 的 2 个新槽 + 1 页 + 将来的 8 个输出。' },
        { at: brAt(1), title: 'remaining_total = 13', text: '15 + 9 − 11。' },
      ] },
    { title: '11 < 13：放行',
      text: '11 严格小于 13，C 也放行。差得不多：C 的余额 = 池子大小 − 19（A 留下的 17 里只有 N_shared 的 8 个被锁、不算可逐出；B 的 11）。池子 ≥ 31 槽，C 才能和 B 同一批；30 槽时 11 < 11 不成立。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 350, 353],
      view: V_ROW1,
      state: { ...B0, lock: L('B', 'Ct'), cand: 'C', fn: FC_ADD, crl: ['B'], off: [11, 3], rows: [rowB({ mini: 1 }), rowC({ bal: [15, 9, 11], balM: '', cmp: ['11 < 13', '→ 放行'] })] },
      notes: [
        { at: vAt(1), title: '只差 2', text: '本机用 SGLang 的预算算式跑过 30、31、32 槽三种池子：30 拒、31 和 32 放行（r2_budget.py）。' },
      ] },
    { title: 'C 提交 2→3，记账 22 / 6',
      text: '照 B 那次：提交 req.lock = lock(N_shared)，lock_ref 2 → 3（瞬时的 3：临时锁还没解开）；记账 total_offset = 11 + 3 + 8 = 22，current_offset = 3 + 3 = 6。C 进 can_run_list。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1666, 1668],
      view: V(-9.2, -6.9, 12.9, 2.0),
      state: { ...B0, lock: LH('B', 'Ct', 'C'), cand: 'C', fn: FC_ADD, crl: ['B', 'C'], off: [22, 6], offHot: 1, calc: ['immediate 2 + 1 + 0 = 3', 'total_offset 11 + 3 + 8 = 22', 'current_offset 3 + 3 = 6'],
        rows: [rowB({ mini: 1 }), rowC({ bal: [15, 9, 11], balM: '', stamp: 'ok' })] },
      notes: [
        { at: lockAt, title: 'lock_ref = 3', text: 'B 的锁、C 的临时锁、C 的锁。' },
        { at: toAt, title: 'total_offset = 22', text: '替 B、C 各留 11。' },
      ] },
    { title: '出 with 3→2；交给组批',
      text: 'C 的 with 结束，临时锁解开：lock_ref 3 → 2，B、C 各持 1 把。账上还剩 remaining_total 24 − 22 = 2、remaining_current 24 − 6 = 18，都 > 0，可等待队列里没有下一个候选了。can_run_list = [B, C] 交出去（B、C 随后从等待队列里移走）组成一个两条的 prefill 批（见"ScheduleBatch"零件）。全程没有拒绝任何请求。',
      code: ['python/sglang/srt/managers/scheduler.py', 5704, 5705],
      view: V(-12.9, -6.9, 1.0, 4.2),
      state: { ...B0, lock: LH('B', 'C'), fn: ['get_new_batch_prefill()', '轮 B1 · 收完，交给组批'], crl: ['B', 'C'], off: [22, 6],
        rows: [rowB({ mini: 1 }), rowC({ bal: [15, 9, 11], balM: '', stamp: 'ok' })] },
      notes: [
        { at: lockAt, title: 'lock_ref = 2', text: 'C 这一段的次序是 1 → 2 → 3 → 2。' },
        { at: crlAt(1), title: 'can_run_list = [B, C]', text: '组批时才真正给它们分行、分槽（B 行 3、C 行 4；槽 18–21）。' },
      ] },
    { title: '假设：池子只有 24 槽',
      text: '假设：池子只有 24 槽——这不是时间线上发生的事，只是拿同一轮 B1 对照一下。A 留下的 17 个照旧，空槽只剩槽 18–24 共 7 个。B：要价 11，余额 7 + 9 − 0 = 16，放行，记账 11 / 3。C：要价还是 11，余额 7 + 9 − 11 = 5，11 < 5 不成立 → 拒绝（NO_TOKEN）。C 这一轮只要 2 个新槽、空槽有 7 个，被拒是因为账本已经替 B 预留了 11。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1570, 1571],
      view: V(-13, -7.7, 8.6, 2.6),
      state: { hypo: ['假设：池子只有 24 槽（轮 B1 对照）· 这不是时间线上发生的事'], round: '轮 B1（假设）', queue: ['B', 'C'], cand: 'C', fn: FC_ADD, crl: ['B'],
        pool: { n: 24, tree: 17, prot: 8 }, lock: L('B', 'Ct'), off: [11, 3],
        rows: [rowB({ mini: 1, bal: [7, 9, 0], res: [11, 16] }), rowC({ bal: [7, 9, 11], balM: 'read', res: [11, 5], stamp: 'no' })] },
      notes: [
        { at: brAt(1), title: '余额 5', text: '7 + 9 − 11。拒绝后照样出 with，C 的临时锁解开（2 → 1）。' },
        { at: blAt(25, 32), title: '槽 25–32 不存在', text: '虚线格 = 假设下没有的槽。' },
        { at: vAt(1), title: '拒绝 NO_TOKEN', text: '_refused() 返回 NO_TOKEN（prefill_admission.py:522-527）；调度器把 batch_is_full 置真、停止看后面的候选（scheduler.py:5667-5671）。' },
      ] },
    { title: '假设：下一轮 C 再试，仍拒',
      text: '还在 24 槽的假设里，下一轮（B2）：B 已经在跑（运行批换成了 B 的 prefill 批这个新对象，batch_is_full 回到 False），C 再试一次。新账本先替在跑的 B 预留将来的输出，但打了折：(8 − 已出 0) × new_token_ratio 0.7 = 5.6。空槽 5（B 拿走了 18、19），可逐出 9，余额 = 5 + 9 − 5.6 = 8.4；11 < 8.4 不成立，再拒，这回 batch_is_full 留在真批上，C 要等 B 结束（之后余额 16，放行）。这是全项目唯一让 new_token_ratio 真起作用的地方。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 406, 416],
      view: V(-13, -7.7, 8.6, 2.6),
      state: { hypo: ['假设：池子只有 24 槽（下一轮 B2，C 重试）· 这不是时间线上发生的事'], round: '轮 B2（假设）', queue: ['C'], cand: 'C', fn: ['adder.add_one_req(C)', '轮 B2（假设）· C 重试'], crl: [],
        pool: { n: 24, tree: 17, prot: 8, bnew: 1 }, lock: L('B', 'Ct'), off: [5.6, 0],
        rows: [{ who: 'B', run: [8, 0.7], runM: 'read', res: [5.6] }, rowC({ bal: [5, 9, 5.6], balM: 'read', res: [11, 8.4], stamp: 'no' })] },
      notes: [
        { at: aAt(0, 1), title: '为什么只对在跑的打折', text: 'new_token_ratio 是对"在跑请求还会输出多少"的估计（可能提前遇到 EOS 停下）：初值 0.7，每个 decode 轮减约 0.001，空转时重置。源码注释：定长（ignore_eos）的请求不打折（第 407 行）。刚准入的按 max_new 全额算（第 1582 行）；为什么新来的不打折，源码没说。' },
        { at: arAt(0), title: 'B 的预留 5.6', text: '新账本一建好就记进 total_offset（第 324-330 行），C 的余额里扣的就是它。' },
        { at: brAt(1), title: '余额 8.4', text: '5 + 9 − 5.6。拒绝后 batch_is_full 置真（运行批不空），之后每轮 prefill 一开头就返回，直到 B 结束。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.0,
    title: '准入：一轮放谁进来的账',
    intro: '调度器每一轮从等待队列里挑请求进 prefill 批，挑法是一笔账：给每个候选定价，按"把它跑完要多少"算（要新算的 token + 最多还会输出的 token + 一页余量），再和余额比（空槽 + 可逐出 − 已经替前面的人预留的），严格小于才放行。用全局示例：轮 A1 给 A 定价（19 < 32），轮 B1 给 B、C 定价（11 < 24、11 < 13）；中间照真实次序演 N_shared 上锁数的变化；最后用两步假设看池子只有 24 槽时 C 为什么被拒。本场景另有约定：每个候选的色块用请求的身份色（A 玫红、B 紫、C 棕）。',
    steps, set,
  };
}
