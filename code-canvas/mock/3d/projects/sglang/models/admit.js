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
// 画面从后到前（相机从 +x、+z 斜着看；每一步的 view 只框这一步在动的那一块）：
//   ① 后排：KV 池 32 个槽，一行 10 个（第一行正好是 A 的提示 = 槽 1–10）；右边一列"图例牌"写出 受保护 / 可逐出 / 空槽 各几个；
//      再右是锁：lock_ref 计数的挂锁 + 一列"谁加的这 1"小牌（每块 = 一次 +1）。假设步最后排多一条横幅。
//   ② 中排：当前候选的账——左"要价"单（5 项 → total_tokens），中"余额"单（3 项 → remaining_total），右边比较牌 / 放行章；
//      最右是两个累计数 total_offset、current_offset 和记账算式（墨色）。换段那两步，账单的位置先用来摆"池子里这些槽是谁的"。
//   ③ 前排：轮次牌、函数牌 + Scheduler 主线程；中间三个变量（名额、new_token_ratio、rem_chunk_tokens）；右边 waiting_queue、can_run_list。
//
// 部件 → 源码（路径从仓库根写起；srt/ = python/sglang/srt/）
//   要价单 total_tokens     len(fill_ids) − prefix_len + max_new + page_size + 槽位预留     srt/managers/scheduler_components/prefill_admission.py:1482-1488
//                           名牌 ↔ 代码：full_untruncated_fill_ids / prefix_len / _swa_new_tokens（:461-472）/ per_req_token_overhead（:354-358）/
//                           _request_slot_reserve_for_req（:559-567 → srt/mem_cache/allocator/base.py:153-160 恒 0）
//   余额单 remaining_total  available + evictable − total_offset                          srt/mem_cache/prefill_budget.py:245-258
//   比较牌 / 放行章          total_tokens < remaining_total 才放行                          prefill_budget.py:350-353；拒绝 → NO_TOKEN prefill_admission.py:1570-1571, 522-527
//   累计数                   记账：+= immediate + max_new / += immediate                    prefill_budget.py:429-436；还收不收 prefill_admission.py:606-621、1475
//   挂锁 + 小牌              lock_ref；临时锁 prefill_admission.py:1137-1142, 1312（要价在锁外 :1301）；提交锁 :1667；0→1 才挪账 srt/mem_cache/unified_cache/components/full.py:314-319
//   匹配                     req.init_next_round_input → match_kv_cache（srt/managers/req.py:1208-1215），候选循环里轮到谁才做（srt/managers/scheduler.py:5631）
//   KV 池格子                空槽 = allocator.available_size()；可逐出 / 受保护 = 树的两本账
//   new_token_ratio          在跑请求的输出按它打折预留                                     prefill_admission.py:324-330, 406-416
//   名额                     min(上限 − 在跑, 空行)                                         srt/managers/scheduler.py:5206-5219（上限 = max_running_requests【假设】4，:5191-5196）
//   蓝色小人                 Scheduler 进程的主线程：准入在它的事件循环里做
//
// 颜色按 model-spec 第十一节：橙 = 这一步读 / 写的；金 = 算定的结果；墨色牌 = 比较 / 计算结果，用完就收；深灰白字 = 变量名牌；
// 半透明 + 虚线边 = 假设中的 / 不存在的。本场景另有约定：请求色块和锁上的小牌用请求的身份色（A 玫红、B 紫、C 棕），并印着字母。
// 数据：story.md 7.4（预算、锁的真实次序、24 槽对照）、7.5 的轮 1 / 轮 11；轮号按 story 10.1 用数字。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const PAPER = '#fffaf0', LGREY = '#e9ecef', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a';
  const RIDC = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };

  // ── 尺寸
  const SW = 22, SD = 16, FT = 0.12, PT = FT + 0.04;
  // KV 池：一行 10 个槽
  const GX0 = -10.5, CP = 0.82, CWID = 0.74, CDEP = 0.68, ZG0 = -6.0, ZP = 0.78;
  const cx = (i) => GX0 + (((i - 1) % 10) + 0.5) * CP, cz = (i) => ZG0 + Math.floor((i - 1) / 10) * ZP;
  const PTX = -6.4, PTZ = -6.8;                                     // 池子标题
  const LX = 0.5, LW = 4.4, LZ = (k) => -6.25 + k * 0.72;            // 图例牌
  const LKX = 5.0, LKTZ = -6.25, LKZ = -4.45, HX = 8.65, HZ = (k) => -6.3 + k * 0.85;   // 锁
  const BANZ = -7.56;                                                // 假设横幅
  // 中排：账单
  const ZH = -2.15, ZL = [-1.35, -0.67, 0.01, 0.69, 1.37];
  const A = { op: -10.3, nx: -8.45, vx: -6.35, res: 2.15, sep: 1.76, mid: -7.9 };
  const Bl = { op: -5.0, nx: -3.15, vx: -1.05, res: 0.8, sep: 0.41, mid: -2.6 };
  const NW = 3.0, VW1 = 1.1, LD = 0.58, MINIRES = -0.6;
  const VDX = 1.75, VDZ = 0.3, VDW = 3.0, HTZ = -1.55, FLW = 4.6, FLZ = 2.1;
  const CX = 7.35, CW = 6.0, CALC0 = 0.75;
  const OWNX = -6.4, OWNZ = (i) => -2.25 + i * 0.75;
  // 前排
  const ZV = (i) => 3.7 + i * 0.75, VNX = -0.6, VVX = 2.25;
  const QX = 5.6, QZ = 3.7, CRZ = 4.7, QC = (i) => 7.45 + i * 0.95;

  const ASKN = ['len(fill_ids)', 'prefix_len', 'max_new', 'page_size', '槽位预留'], ASKOP = ['', '−', '+', '+', '+'];
  const BALN = ['空槽 available', '可逐出 evictable', 'total_offset'], BALOP = ['', '+', '−'];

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
  function op(sym) {
    const g = new THREE.Group();
    g.add(K.cyl(0.25, 0.06, MGREY, { seg: 20 }));
    g.add(K.at(K.silk(sym, 0.44, 0.44, { ink: INK }), 0, 0.072, 0));
    return noShadow(g);
  }
  function padlock(n, hot) {
    const g = new THREE.Group();
    g.add(K.box(1.5, 0.26, 1.0, hot ? HOT : PAPER, 0.06));
    const sh = K.solid(new THREE.TorusGeometry(0.34, 0.08, 8, 18, Math.PI), DGREY, { edges: false });
    sh.position.set(0, 0.26, -0.46);
    g.add(sh);
    g.add(K.at(K.silk(String(n), 1.2, 0.9, { ink: K.inkOn(hot ? HOT : PAPER) }), 0, 0.272, 0.04));
    return noShadow(g);
  }
  // 值牌：mode 'read' = 这一步读（纸白 + 橙框）/ 'hot' = 这一步写出（橙）/ 'gold' = 算定 / '' 中性
  function val(v, mode, w = VW1) {
    const g = new THREE.Group(), c = mode === 'hot' ? HOT : mode === 'gold' ? GOLD : PAPER;
    g.add(plate(String(v), w, LD, c, { h: 0.1 }));
    if (mode === 'read') g.add(K.at(frame(w + 0.04, LD + 0.04, HOT, 0.07), 0, 0.06, 0));
    if (mode === 'gold') g.add(K.at(frame(w + 0.02, LD + 0.02, INK, 0.05), 0, 0.06, 0));
    return noShadow(g);
  }

  // ── 常驻：地板
  group.add(K.box(SW, FT, SD, K.shade(color, 1.9), 0.2));

  // 图例：池子分几段，各几个
  function legend(p) {
    const n = p.n || 32, tree = p.tree || 0, prot = p.prot || 0, bn = p.bnew ? 2 : 0, out = [];
    if (prot) out.push(['prot', `受保护 protected ${prot}`, p.hot ? HOT : DGREY]);
    if (tree > prot) out.push(['evict', `可逐出 evictable ${tree - prot}`, LGREY]);
    if (bn) out.push(['b', 'B 已占 2（槽 18、19）', K.shade(RIDC.B, 1.5)]);
    out.push(['free', `空槽 available ${n - tree - bn}`, PAPER]);
    if (n < 32) out.push(['none', `假设下没有 ${32 - n}（槽 ${n + 1}–32）`, null]);
    return out;
  }

  // ── 状态 → 画面（字段都可省）
  //   titles 全貌步的大字区名    round 轮次牌    fn [函数, 小字] 函数牌 + Scheduler 小人    vars [[名, 值, 'hot'|'read'|'']]
  //   queue [rid]  cand 正在定价的那个（橙框）  crl [rid]
  //   pool { n 32|24, tree, prot, hot 受保护那段这一步刚挪, bnew B 刚分到的 18、19, split 树在槽 8、9 之间劈开, splitHot }
  //   owners [行]  池子里的槽是谁的（只在换段那两步）
  //   lock { holders: ['Bt','B','Ct','C'] 每块 = 一次 +1, hot 这一步动了 }
  //   who 候选字母  ask / bal { v: [值], m: 'read'|'', res, rm: 'hot'|'gold', mini: '算式' }  cmp [行] 墨色比较牌  stamp 'ok'|'no'
  //   off [total_offset, current_offset]  offHot  calc [行] 墨色算式    hypo 假设横幅 + 虚线框 + 账本旁的小牌
  function build(s, W) {
    // 全貌步的大字区名
    if (s.titles) {
      W('t.led', () => noShadow(K.silk('账本：要价 · 余额 · 比大小', 9.0, 1.0, { ink: INK })), [-4.6, FT + 0.01, 0.2]);
      W('t.cnt', () => noShadow(K.silk('累计预留', 5.0, 1.0, { ink: INK })), [CX, FT + 0.01, -0.4]);
    }
    // 前排：轮次、函数、小人
    if (s.round) W(`round|${s.round}`, () => plate(s.round, 2.4, 0.7, PAPER, { h: 0.06, dash: INK }), [-9.4, PT, 3.7]);
    if (s.fn) {
      W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 5.4, 1.2, LGREY, { h: 0.1 }), [-7.7, PT, 5.3]);
      W('man', () => person(MAN), [-4.25, PT, 4.95]);
      W('manTag', () => plate('Scheduler 主线程', 3.0, 0.58, NAME, { h: 0.05 }), [-4.25, PT, 6.15]);
    }
    (s.vars || []).forEach(([name, v, mode], i) => {
      W(`vn${i}|${name}`, () => plate(name, 3.4, 0.6, NAME, { h: 0.06 }), [VNX, PT, ZV(i)]);
      W(`vv${i}|${v}|${mode}`, () => val(v, mode, 2.0), [VVX, PT, ZV(i)]);
    });
    if (s.queue) {
      W('qtag', () => plate('waiting_queue', 2.6, 0.6, NAME, { h: 0.05 }), [QX, PT, QZ]);
      if (!s.queue.length) W('q0|none', () => plate('[ ]', 0.85, 0.72, PAPER, { h: 0.06 }), [QC(0), PT, QZ]);
      s.queue.forEach((r, i) => {
        W(`q${i}|${r}`, () => plate(r, 0.85, 0.72, RIDC[r], { h: 0.12 }), [QC(i), PT, QZ]);
        if (s.cand === r) W(`qf${i}`, () => frame(0.95, 0.82, HOT), [QC(i), PT + 0.06, QZ]);
      });
      W('ctag', () => plate('can_run_list', 2.6, 0.6, NAME, { h: 0.05 }), [QX, PT, CRZ]);
      const crl = s.crl || [];
      if (!crl.length) W('crl0|none', () => plate('[ ]', 0.85, 0.72, PAPER, { h: 0.06 }), [QC(0), PT, CRZ]);
      crl.forEach((r, i) => W(`crl${i}|${r}`, () => plate(r, 0.85, 0.72, RIDC[r], { h: 0.12 }), [QC(i), PT, CRZ]));
    }
    // KV 池
    if (s.pool) {
      const p = s.pool, n = p.n || 32, tree = p.tree || 0, prot = p.prot || 0;
      W(`ptitle|${n}`, () => plate(`KV 池 · ${n} 个槽【假设】`, 6.6, 0.62, LGREY, { h: 0.06 }), [PTX, PT, PTZ]);
      const kind = (i) => (i > n ? 'none' : i <= prot ? 'prot' : i <= tree ? 'evict' : p.bnew && (i === 18 || i === 19) ? 'b' : 'free');
      for (let i = 1; i <= 32; i++) {
        const k = kind(i);
        if (k === 'none') { W(`cell${i}|none`, () => ghost(String(i), CWID, CDEP), [cx(i), PT, cz(i)]); continue; }
        const c = k === 'prot' ? (p.hot ? HOT : DGREY) : k === 'evict' ? LGREY : k === 'b' ? K.shade(RIDC.B, 1.5) : PAPER;
        W(`cell${i}|${c}`, () => plate(String(i), CWID, CDEP, c, { h: 0.1 }), [cx(i), PT, cz(i)]);
      }
      if (p.split) W(`split|${!!p.splitHot}`, () => noShadow(K.box(0.1, 0.3, 0.86, p.splitHot ? HOT : INK, 0.03, { edges: false })), [GX0 + 8 * CP, PT, cz(1)]);
      legend(p).forEach(([k, t, c], j) => W(`leg${j}|${t}|${c}`, () => (c ? plate(t, LW, 0.6, c, { h: 0.08 }) : ghost(t, LW, 0.6)), [LX, PT, LZ(j)]));
    }
    (s.owners || []).forEach((t, i) => W(`own${i}|${t}`, () => plate(t, 8.0, 0.6, LGREY, { h: 0.06 }), [OWNX, PT, OWNZ(i)]));
    // 换段那两步：把同一段的槽框在一起（每段都在同一行里）
    (s.groups || []).forEach(([a, b]) => W(`grp${a}-${b}`, () => frame(cx(b) - cx(a) + CWID + 0.08, CDEP + 0.1, INK, 0.06), [(cx(a) + cx(b)) / 2, PT + 0.1, cz(a)]));
    // 锁
    if (s.lock) {
      const hs = s.lock.holders || [];
      W('locktag', () => plate(['lock_ref（锁计数）', '共享的前 8 个 token'], 3.4, 1.3, NAME, { h: 0.05 }), [LKX, PT, LKTZ]);
      W(`lock|${hs.length}|${!!s.lock.hot}`, () => padlock(hs.length, s.lock.hot), [LKX, PT, LKZ]);
      const lab = { Bt: ['B 的临时锁', K.shade(RIDC.B, 1.45)], B: ['B 的 req.lock', RIDC.B], Ct: ['C 的临时锁', K.shade(RIDC.C, 1.5)], C: ['C 的 req.lock', RIDC.C] };
      hs.forEach((h, k) => W(`hold${k}|${h}`, () => plate(lab[h][0], 3.5, 0.7, lab[h][1], { h: 0.08 }), [HX, PT, HZ(k)]));
      if (!hs.length) W('hold0|none', () => plate('没人锁', 3.5, 0.7, PAPER, { h: 0.05 }), [HX, PT, HZ(0)]);
    }
    // 账单
    if (s.who) W(`who|${s.who}`, () => plate(s.who, 1.2, 0.9, RIDC[s.who], { h: 0.14 }), [-10.0, PT, ZH]);
    const sheet = (key, o, G, names, ops, label, rname) => {
      if (!o) return;
      W(`${key}h`, () => plate(label, 2.4, 0.6, LGREY, { h: 0.05 }), [key === 'a' ? -7.9 : G.nx, PT, ZH]);
      const rz = o.mini ? MINIRES : G.res;
      if (o.mini) W(`${key}mini|${o.mini}`, () => plate(o.mini, 4.2, LD, PAPER, { h: 0.06 }), [G.mid, PT, ZL[0]]);
      else {
        o.v.forEach((v, i) => {
          if (ops[i]) W(`${key}o${i}|${ops[i]}`, () => op(ops[i]), [G.op, PT, ZL[i]]);
          W(`${key}n${i}|${names[i]}`, () => plate(names[i], NW, LD, NAME, { h: 0.05 }), [G.nx, PT, ZL[i]]);
          W(`${key}v${i}|${v}|${o.m}`, () => val(v, o.m === 'read' ? 'read' : ''), [G.vx, PT, ZL[i]]);
        });
        W(`${key}sep`, () => noShadow(K.box(NW + VW1 + 0.6, 0.04, 0.06, DGREY, 0.02, { edges: false })), [G.mid - 0.25, PT, G.sep]);
      }
      if (o.res !== undefined) {
        W(`${key}ro`, () => op('='), [G.op, PT, rz]);
        W(`${key}rn|${rname}`, () => plate(rname, NW, LD, NAME, { h: 0.05 }), [G.nx, PT, rz]);
        W(`${key}rv|${o.res}|${o.rm}`, () => val(o.res, o.rm || 'gold'), [G.vx, PT, rz]);
      }
    };
    sheet('a', s.ask, A, ASKN, ASKOP, '要价', 'total_tokens');
    sheet('b', s.bal, Bl, BALN, BALOP, '余额', 'remaining_total');
    if (s.cmp) W(`cmp|${s.cmp.join('|')}`, () => plate(s.cmp, VDW, 1.3, INK, { h: 0.1 }), [VDX, PT, VDZ]);
    if (s.stamp) {
      const a = s.ask.res, b = s.bal.res, ok = s.stamp === 'ok', t = ok ? ['放行', `${a} < ${b}`] : ['拒绝', `${a} < ${b} 不成立`];
      W(`st|${t.join('|')}`, () => { const g = plate(t, VDW, 1.5, ok ? GOLD : PAPER, { h: 0.1, ink: INK }); g.add(K.at(frame(VDW + 0.04, 1.54, INK, 0.06), 0, 0.06, 0)); return g; }, [VDX, PT, VDZ]);
    }
    // 累计数 + 记账算式
    if (s.off) {
      const [to, co] = s.off, c = s.offHot ? HOT : PAPER;
      W('totag', () => plate('total_offset · 总预留', CW, 0.58, NAME, { h: 0.05 }), [CX, PT, -2.2]);
      W(`toval|${to}|${c}`, () => plate(String(to), CW, 0.78, c, { h: 0.12 }), [CX, PT, -1.45]);
      W('cotag', () => plate('current_offset · 立即占', CW, 0.58, NAME, { h: 0.05 }), [CX, PT, -0.55]);
      W(`coval|${co}|${c}`, () => plate(String(co), CW, 0.78, c, { h: 0.12 }), [CX, PT, 0.2]);
    }
    if (s.calc) { const d = 0.58 * s.calc.length + 0.16; W(`calc|${s.calc.join('|')}`, () => plate(s.calc, CW + 0.2, d, INK, { h: 0.1 }), [CX, PT, CALC0 + d / 2]); }
    // 运行批上的"满了"标志：[文字两行, 'hot'|'old'|'']
    if (s.full) {
      const [t, m] = s.full;
      W(`full|${t.join('|')}|${m}`, () => (m === 'old' ? plate(t, FLW, 1.2, LGREY, { h: 0.06, opacity: 0.55, dash: DGREY, ink: DGREY })
        : plate(t, FLW, 1.2, m === 'hot' ? HOT : PAPER, { h: 0.1 })), [VDX - 0.15, PT, FLZ]);
    }
    // 假设：横幅 + 一圈虚线 + 账本旁的小牌
    if (s.hypo) {
      W(`hypo|${s.hypo}`, () => plate(s.hypo, 20.0, 0.66, PAPER, { h: 0.08, dash: INK }), [0, PT, BANZ]);
      W('hypoRect', () => dashRect(SW - 0.36, SD - 0.36, INK, 0.08), [0, FT + 0.002, 0]);
      W('hypoTag', () => plate('假设 · 24 槽', VDW, 0.72, PAPER, { h: 0.06, dash: INK }), [VDX, PT, HTZ]);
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

  // ── 标注锚点
  const T = PT + 0.12;
  const cellAt = (i) => [cx(i), T, cz(i)];
  const legAt = (p, kind) => [LX, T, LZ(legend(p).findIndex((e) => e[0] === kind))];
  const ownAt = (i) => [OWNX, T, OWNZ(i)];
  const lockAt = [LKX, PT + 0.3, LKZ], holdAt = (k) => [HX, T, HZ(k)];
  const aV = (i) => [A.vx, T, ZL[i]], aR = [A.vx, T, A.res], aMini = [A.vx, T, MINIRES];
  const bV = (i) => [Bl.vx, T, ZL[i]], bR = [Bl.vx, T, Bl.res], bMini = [Bl.vx, T, MINIRES];
  const vdAt = [VDX, T, VDZ];
  const toAt = [CX, T, -1.45], coAt = [CX, T, 0.2], calcAt = (n) => [CX, T, CALC0 + (0.58 * n + 0.16) / 2];
  const varAt = (i) => [VVX, T, ZV(i)], qAt = (i) => [QC(i), T, QZ], crlAt = (i) => [QC(i), T, CRZ];

  // ── 镜头
  const V = (x0, z0, x1, z1) => [x0, z0, x1, z1, 1.0];
  const V_ALL = V(-11, -8, 11, 8);
  const V_FRONTR = V(-2.4, 3.2, 10.5, 5.6);         // 变量 + 队列
  const V_CNTV = V(-2.4, -2.6, 10.5, 5.6);          // 累计数 + 变量 + 队列
  const V_ASK = V(-10.7, -2.7, -5.7, 2.6);          // 要价单
  const V_BAL = V(-5.4, -6.7, 2.9, 1.3);            // 图例 + 余额单
  const V_CARD = V(-10.7, -2.7, 3.3, 2.6);          // 要价 + 余额 + 比较
  const V_CNT = V(4.1, -2.6, 10.5, 5.1);            // 累计数 + 算式 + 名单
  const V_POOLX = V(-10.7, -7.1, 2.8, -0.3);        // 池子 + 图例 + "谁的槽"
  const V_LOCKL = V(-4.4, -7.1, 10.5, -3.0);        // 池子右端 + 图例 + 锁
  const V_LOCK = V(-1.8, -7.1, 10.5, -3.0);         // 图例 + 锁
  const V_LOCKCNT = V(3.3, -7.0, 10.5, 2.7);        // 锁 + 累计数 + 算式
  const V_LOCKCRL = V(3.3, -7.0, 10.5, 5.1);        // 锁 + 累计数 + 名单
  const V_HYPO = V(-5.4, -8.0, 3.4, 1.2);           // 假设起点：横幅 + 池子右半 + 图例 + 余额 + 放行章

  // ── 每一步的底子
  const VARS = (cap = '', ratio = '', chunk = '') => [['名额', '4', cap], ['new_token_ratio', '0.7', ratio], ['rem_chunk_tokens', '8192', chunk]];
  const FN1 = ['get_new_batch_prefill()', '轮 1 · 挑这一轮的 prefill 批'];
  const FNA = ['adder.add_one_req(A)', '轮 1 · 给 A 定价'];
  const FN11 = ['get_new_batch_prefill()', '轮 11 · 挑这一轮的 prefill 批'];
  const FNB = ['adder.add_one_req(B)', '轮 11 · 给 B 定价'];
  const FNC = ['adder.add_one_req(C)', '轮 11 · 给 C 定价'];
  const FNBH = ['adder.add_one_req(B)', '轮 11（假设）· 给 B 定价'], FNCH = ['adder.add_one_req(C)', '轮 11（假设）· 给 C 定价'];
  const R1 = { round: '轮 1', fn: FN1, vars: VARS(), pool: { n: 32 }, queue: ['A'] };
  const R11 = { round: '轮 11', fn: FN11, vars: VARS() };
  const ASK_A = [10, 0, 8, 1, 0], ASK_BC = [10, 8, 8, 1, 0], MINI_BC = '10 − 8 + 8 + 1 + 0';
  const P17 = { n: 32, tree: 17 }, P17S = { ...P17, split: 1 }, P8 = { ...P17S, prot: 8 };
  const L = (...h) => ({ holders: h }), LH = (...h) => ({ holders: h, hot: 1 });
  const A1 = { ...R1, fn: FNA, cand: 'A', off: [0, 0], who: 'A' };
  const B11 = { ...R11, fn: FNB, queue: ['B', 'C'], cand: 'B', off: [0, 0], who: 'B', pool: P8 };
  const askB = { v: ASK_BC, m: '', res: 11 };
  const C11 = { ...R11, fn: FNC, queue: ['B', 'C'], cand: 'C', crl: ['B'], off: [11, 3], who: 'C', pool: P8, ask: { mini: MINI_BC, res: 11 } };
  const HYPO = '假设：池子只有 24 槽 —— 不是时间线上发生的事，只拿来对照';
  const H24 = { hypo: HYPO, round: '轮 11（假设）', fn: FNBH, vars: VARS(), queue: ['B', 'C'], pool: { n: 24, tree: 17, prot: 8, split: 1 } };
  const H24B = { ...H24, round: '轮 12（假设）', fn: ['get_new_batch_prefill()', '轮 12（假设）· C 再试一次'], queue: ['C'], crl: [], pool: { ...H24.pool, bnew: 1 } };

  const steps = [
    // ───── 轮 1：A 一个人
    { title: '一轮准入：布局',
      text: '轮 1：请求 A 刚进等待队列。队列不空、运行批（正在逐个出 token 的那批请求）也没标"满"，调度器不在开头返回（右边代码），往下挑这一轮的 prefill 批（prefill：把请求还没算过的提示 token 一次算完）。后排是 KV 池（一个槽存一个 token 的 K/V），中间是账本，画面右侧记累计预留，前排是等待队列、放行名单和几个变量。',
      code: ['python/sglang/srt/managers/scheduler.py', 5364, 5367],
      view: V_ALL,
      state: { ...R1, titles: 1 },
      notes: [
        { at: cellAt(15), title: 'KV 池', text: '32 个槽（槽 0 是占位，不算）【假设】。轮 1 时前缀树（存着算过的 token，给后来的请求复用）是空的，32 个全空。' },
        { at: [-4.6, T, 0.2], title: '账本', text: '先空着：一会儿给 A 定价时出现。' },
        { at: qAt(0), title: '等待队列 [A]', text: 'A 的 10 个提示 token 刚到。' },
      ] },
    { title: '名额：最多再收 4 条',
      text: '先看人数：名额 = min(上限 − 在跑的条数, 空着的行) = min(4 − 0, 4) = 4。上限 max_running_requests 和可用的行（req_to_token 表一行放一条请求）都是 4【假设】。中间那段注释和两个 beam 项本演示里都是 0。排队用默认的 FCFS（先来先服务）：没设优先级就不重排。',
      code: ['python/sglang/srt/managers/scheduler.py', 5206, 5219],
      view: V_FRONTR,
      state: { ...R1, vars: VARS('hot') },
      notes: [
        { at: varAt(0), title: '名额 = 4', text: 'slot_budget = 4 − 0，row_budget = 空行 4，取小。' },
        { at: qAt(0), title: 'FCFS 不动顺序', text: '只有设了优先级才按优先级排。' },
        { at: [VNX, T, ZV(1)], title: '另两块牌后面才用', text: 'new_token_ratio：估在跑请求还会出多少 token 的折扣（第 25 步）；rem_chunk_tokens：一次 prefill 输入 token 数的上限（第 16 步）。' },
      ] },
    { title: '建账本：预留从 0 起',
      text: '要挑 prefill 时新建一本账（PrefillAdder），账上两个累计数：总预留 total_offset 替放行的请求连将来的输出一起记，立即占 current_offset 只记这次 prefill 要占的槽（每条另加一页余量），都从 0 起。新建时先替在跑的请求预留它们将来的输出（右边代码）：轮 1 没人在跑，加 0。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 324, 330],
      view: V_CNTV,
      state: { ...R1, off: [0, 0], offHot: 1 },
      notes: [
        { at: toAt, title: '两个累计数都从 0 起', text: '后面每个候选算余额时，都要先扣掉总预留。' },
      ] },
    { title: 'A 的要价：19',
      text: '给 A 定价，按"把它跑完要多少"算：要新算的 token 10（命中 0）+ 最多还会输出的 8 + 一页余量 1（按页分配时一条请求可能多用一页）+ 槽位预留 0（有的分配器要给请求另留槽，本演示用的不要）= 19。牌子和代码的对应见标注 ③。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1479, 1488],
      view: V_ASK,
      state: { ...A1, ask: { v: ASK_A, m: 'read', res: 19, rm: 'hot' } },
      notes: [
        { at: aV(2), title: 'max_new = 8', text: 'min(8 − 已出 0, 4096)：4096 是估将来输出时每条请求的封顶（有个环境变量可改，默认 4096）。A 还会生成最多 8 个 token，每个都可能要一个槽。' },
        { at: aV(3), title: '+1：一页余量', text: '右边开头的注释：按页分配时一条请求可能多用一页。page_size 默认 1，一页就是一个槽。' },
        { at: aR, title: '牌子 ↔ 代码', text: 'len(fill_ids) = full_untruncated_fill_ids 的长度；prefix_len = 在前缀树里命中的长度；max_new = _swa_new_tokens(req)；page_size = per_req_token_overhead；槽位预留 = _request_slot_reserve_for_req(req)，本演示用的分配器恒给 0。' },
      ] },
    { title: 'A 的余额 32：放行',
      text: '余额 remaining_total = 空槽 + 可逐出 − total_offset（右边代码）= 32 + 0 − 0 = 32。"可逐出"是树里没人锁的 token：槽不够时可以逐出、把槽收回来，所以也算进余额（见"锁与逐出"零件）。再比大小：要价严格小于余额才放行，19 < 32，A 放行。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 254, 258],
      view: V_CARD,
      state: { ...A1, ask: { v: ASK_A, m: '', res: 19 }, bal: { v: [32, 0, 0], m: 'read', res: 32, rm: 'hot' }, stamp: 'ok' },
      notes: [
        { at: bV(0), title: '空槽 32', text: 'allocator.available_size()：空闲槽的个数。' },
        { at: bV(1), title: '可逐出 0', text: 'tree_cache.evictable_size()：树是空的。A 命中 0、停在树根上，根不计锁，所以轮 1 看不到临时锁（B 那一轮会看到）。' },
        { at: vdAt, title: '严格小于', text: '等于也不行（prefill_budget.py 第 352 行）。' },
      ] },
    { title: '记账：19 / 11',
      text: '放行后 A 进本轮名单 can_run_list，再记账：immediate = 新算 10 + 一页余量 1 + 0 = 11；总预留加 11 + 将来的输出 8 → 19，立即占只加 11。本演示里立即占只在"还收不收下一个"那一查被读（第 16 步）；总预留每次都比它加得多、余额总先见底，所以卡人的从来是总预留。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 429, 436],
      view: V_CNT,
      state: { ...A1, crl: ['A'], ask: { v: ASK_A, m: '', res: 19 }, bal: { v: [32, 0, 0], m: '', res: 32 }, stamp: 'ok',
        off: [19, 11], offHot: 1, calc: ['immediate 10 + 1 + 0 = 11', 'total_offset 0 + 11 + 8 = 19', 'current_offset 0 + 11 = 11'] },
      notes: [
        { at: toAt, title: 'total_offset = 19', text: '替 A 连将来的 8 个输出一起预留。' },
        { at: coAt, title: '立即占 = 11', text: 'A 的 prefill 拿走 10 个槽，另 1 个是按页分配留的余量（一页 1 个槽时用不上）。另有几条路会拿它的余额去比，本演示都不走，比如定长请求（ignore_eos：不理会结束符、必须出满 max_new 个）的放行检查。' },
        { at: crlAt(0), title: 'can_run_list = [A]', text: '这只是记账：放行的请求进这一轮的 prefill 批，真正分行、分槽在组批时（见"KV 池与分配器"零件）。队列里没有下一个，轮 1 的准入结束。' },
      ] },

    // ───── 换段：轮 11
    { title: '换段：轮 11 前的池子',
      text: '时间跳到轮 11（A 在轮 9 结束，轮 10 空转）。A 留在前缀树里 17 个 token，占槽 1–17：提示 10 个 + 输出 7 个（输出是【假设】的）；A 的第 8 个输出从没送进模型算过，没有 K/V。A 的锁已放掉，17 个全算可逐出；空槽是 18–32 共 15 个。账本看池子只读这两个数（右边代码）。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 245, 254],
      view: V_POOLX,
      state: { ...R11, pool: P17, owners: ['槽 1–10：A 的提示（10 个 token）', '槽 11–17：A 的输出（7 个；第 8 个没有 K/V）'], groups: [[1, 10], [11, 17]], queue: [] },
      notes: [
        { at: legAt(P17, 'evict'), title: '可逐出 17', text: '10 + 7，没人锁。' },
        { at: ownAt(1), title: '为什么是 7 个', text: '第 8 个输出没被前向过，没有 K/V 可存（怎么进树见"前缀树"零件）。' },
        { at: legAt(P17, 'free'), title: '空槽 15', text: '槽 18–32。' },
      ] },
    { title: '轮 11：B、C 到达',
      text: '轮 11 开头，B、C 由同一条批消息送到，一起进等待队列，B 在前。它们的提示和 A 只差倒数第二个 token（Japan、Italy 对 France）。队列不空，照轮 1 新建账本，两个累计数从 0 起；运行批是空的，没有要预留的。前缀树此刻还没动：匹配要等候选循环轮到 B 才做。',
      code: ['python/sglang/srt/managers/scheduler.py', 5456, 5462],
      view: V_CNTV,
      state: { ...R11, pool: P17, queue: ['B', 'C'], off: [0, 0], offHot: 1 },
      notes: [
        { at: qAt(0), title: 'waiting_queue = [B, C]', text: 'B："Answer in one word. The capital of Japan is"；C：同一句换成 Italy。B 在前，先给 B 定价。' },
        { at: toAt, title: '新账本，从 0 起', text: '轮 1 那本账早就不在了：每次挑 prefill 都新建。' },
      ] },
    { title: 'B 匹配：命中前 8 个',
      text: '候选循环轮到 B，先拿它的 token 去前缀树里匹配（右边这几行）：前 8 个和 A 的提示相同，prefix_len = 8。A 的提示那一段在第 8 个之后被劈成两段：三条请求共享的前 8 个（槽 1–8）和 A 独有的 France is（槽 9、10）。B 借用槽 1–8 里 A 算好的 K/V，只剩 2 个要新算。',
      code: ['python/sglang/srt/managers/req.py', 1208, 1215],
      view: V_POOLX,
      state: { ...R11, fn: FNB, queue: ['B', 'C'], cand: 'B', off: [0, 0], pool: { ...P17S, splitHot: 1 },
        owners: ['槽 1–8：三条请求共享的前 8 个（B 命中）', '槽 9–10：A 独有的 France is', '槽 11–17：A 的输出（7 个）'], groups: [[1, 8], [9, 10], [11, 17]] },
      notes: [
        { at: [GX0 + 8 * CP, T + 0.2, cz(1)], title: '在槽 8、9 之间劈开', text: '橙色竖条：A 的提示那一段从这里断成两段（怎么劈见"前缀树"零件）。' },
        { at: ownAt(0), title: 'prefix_len = 8', text: '命中的部分不用再算，也不占新槽。' },
        { at: legAt(P17, 'evict'), title: '可逐出仍是 17', text: '劈开只是把一段拆成两段，不动槽，也还没人锁。' },
      ] },
    { title: 'B 的要价：11',
      text: '给 B 定价（第 1301 行，算法同 A）：10 − 8 + 8 + 1 + 0 = 11。只有 2 个新 token 要算，将来的 8 个输出照样全额算上。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1300, 1301],
      view: V_ASK,
      state: { ...B11, pool: P17S, ask: { v: ASK_BC, m: 'read', res: 11, rm: 'hot' } },
      notes: [
        { at: aV(1), title: 'prefix_len = 8', text: '上一步匹配的结果。' },
        { at: aR, title: 'total_tokens = 11', text: '2 个新算 + 8 个将来的输出 + 1 页余量。' },
      ] },
    { title: '进入 with：临时锁 0→1',
      text: '要价算好后进入 with 块（右边最后一行）：进块时给 B 命中的那段（共享的前 8 个）加一把临时锁，块里算余额、比大小、提交都做完，出块时自动解开。lock_ref 是计数：每把锁 +1，不为 0 的段不会被逐出；这把临时锁让它 0 → 1。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1310, 1312],
      view: V_LOCK,
      state: { ...B11, lock: LH('Bt'), pool: P8, ask: askB },
      notes: [
        { at: lockAt, title: '为什么要锁', text: '右边的注释：临时钉住，把这段前缀从可逐出的预算里排除。怎么排除，下一步看。' },
        { at: holdAt(0), title: 'B 的临时锁', text: '要价在进块之前（第 1301 行）就算好了，所以这把锁只影响余额、不影响要价。' },
      ] },
    { title: '加锁时挪账 17→9',
      text: '加这把锁时还挪了一笔账（右边代码）：原值是 0，所以先把这 8 个 token 从"可逐出"挪到"受保护"——可逐出 17 → 9、受保护 0 → 8，再 +1。不挪的话，这 8 个槽会同时被算成"B 要借用的"和"可以逐出来腾地方的"【推断】。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 314, 319],
      view: V_LOCKL,
      state: { ...B11, lock: L('Bt'), pool: { ...P8, hot: 1 }, ask: askB },
      notes: [
        { at: legAt(P8, 'prot'), title: '受保护 8', text: '共享的前 8 个，锁着，不会被逐出。' },
        { at: legAt(P8, 'evict'), title: '可逐出 9', text: '剩下 France is 2 个 + A 的输出 7 个，没人锁。' },
      ] },
    { title: 'B 的余额 24：放行',
      text: '余额 = 空槽 15 + 可逐出 9 − total_offset 0 = 24——可逐出读到的是加了临时锁之后的 9，不是 17。再比大小（同 A，严格小于）：11 < 24，B 放行。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 254, 258],
      view: V_CARD,
      state: { ...B11, lock: L('Bt'), ask: askB, bal: { v: [15, 9, 0], m: 'read', res: 24, rm: 'hot' }, stamp: 'ok' },
      notes: [
        { at: bV(1), title: '可逐出 = 9', text: '上一步刚从 17 降下来。' },
        { at: bR, title: 'remaining_total = 24', text: '15 + 9 − 0。' },
        { at: vdAt, title: '11 < 24', text: '放行章：这个结论不会再变。' },
      ] },
    { title: '提交：lock_ref 1 → 2',
      text: '还在 with 块里就提交（第 1667 行）：req.lock = lock(B 命中的那段)，这是 B 自己的锁，要一直拿到 B 结束才放，lock_ref 1 → 2；下一行把 B 记进本轮名单 can_run_list。这一下不挪账：原值不是 0，那 8 个早已在"受保护"里。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1666, 1668],
      view: V_LOCK,
      state: { ...B11, lock: LH('Bt', 'B'), crl: ['B'], ask: askB, bal: { v: [15, 9, 0], m: '', res: 24 }, stamp: 'ok' },
      notes: [
        { at: lockAt, title: 'lock_ref = 2', text: '临时锁 1 + B 的锁 1。' },
        { at: holdAt(1), title: 'B 的 req.lock', text: 'B 结束释放时才减掉。' },
        { at: legAt(P8, 'prot'), title: '受保护仍是 8', text: '只有 0 → 1 那一下挪账。' },
      ] },
    { title: '记账 11 / 3，出 with 2→1',
      text: '照 A 那次记账：immediate = 新算 2 + 一页 1 + 0 = 3；total_offset = 0 + 3 + 8 = 11；current_offset = 0 + 3 = 3。记完 with 块结束，临时锁解开：lock_ref 2 → 1，只剩 B 自己那把（减到 0 才挪账，这次不挪）。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 429, 436],
      view: V_LOCKCNT,
      state: { ...B11, lock: LH('B'), crl: ['B'], ask: askB, bal: { v: [15, 9, 0], m: '', res: 24 }, stamp: 'ok',
        off: [11, 3], offHot: 1, calc: ['immediate 2 + 1 + 0 = 3', 'total_offset 0 + 3 + 8 = 11', 'current_offset 0 + 3 = 3'] },
      notes: [
        { at: toAt, title: '替 B 预留 11', text: 'B 只占 2 个新槽，账本却替它留了 11：2 个新槽、1 页余量、将来的 8 个输出。给 C 算余额时要先扣掉。' },
        { at: lockAt, title: 'lock_ref = 1', text: 'B 这一段，锁的次序是 0 → 1 → 2 → 1。' },
      ] },
    { title: '还收不收：CONTINUE',
      text: '出块后 add_one_req 返回 budget_state()（右边代码），决定还看不看下一个：两个余额都 > 0，两项输入量的额度也没用完，返回 CONTINUE，接着看 C。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 606, 621],
      view: V_CNT,
      state: { ...B11, lock: L('B'), crl: ['B'], ask: askB, bal: { v: [15, 9, 0], m: '', res: 24 }, stamp: 'ok',
        off: [11, 3], calc: ['remaining_total 15 + 9 − 11 = 13', 'remaining_current 15 + 9 − 3 = 21', 'rem_chunk_tokens 8192 − 2 = 8190', '都 > 0 → CONTINUE'] },
      notes: [
        { at: [CX - 1.6, T, 1.1], title: '两个余额', text: '第 607 行的 admits_more() 查 remaining_total、remaining_current 都 > 0；后者 = 空槽 + 可逐出 − 立即占。本演示里读立即占的就是这一查（看每个候选之前、每放行一条之后各查一次）；它的余额 21 总比总预留的 13 大，先见底的总是总预留。' },
        { at: [CX - 1.6, T, 2.3], title: '两项输入量的额度', text: '都是一次 prefill 输入 token 数的上限：rem_input_tokens 默认 16384；rem_chunk_tokens 是前排那块 8192，超过它的长提示要分块算。本演示离上限很远，B 各用掉 2。' },
      ] },

    // ───── C：同一个节点，不再挪账
    { title: 'C：命中 8，要价 11',
      text: 'C 照 B 的路子走：先匹配，命中同一段共享的前 8 个——树已经劈开，这回不再劈；要价 10 − 8 + 8 + 1 + 0 = 11（右边就是 B 那时算过的式子），不再逐项演。B 那一张账单收起来了，它的结果都记在画面右侧的累计数里。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 1482, 1488],
      view: V_ASK,
      state: { ...C11, lock: L('B'), ask: { mini: MINI_BC, res: 11, rm: 'hot' } },
      notes: [
        { at: aMini, title: 'C 的要价 11', text: '和 B 一样：2 个新算 + 8 个将来的输出 + 1 页余量。' },
      ] },
    { title: 'C 临时锁 1→2：不挪账',
      text: 'C 进 with 加临时锁：lock_ref 1 → 2。这回原值是 1 不是 0，右边第一行的条件不成立，不挪账，可逐出仍是 9——同一段 8 个槽不会被扣两次。',
      code: ['python/sglang/srt/mem_cache/unified_cache/components/full.py', 314, 319],
      view: V_LOCKL,
      state: { ...C11, lock: LH('B', 'Ct') },
      notes: [
        { at: lockAt, title: 'lock_ref = 2', text: 'B 的锁 + C 的临时锁，叠在同一个计数上。' },
        { at: legAt(P8, 'evict'), title: '可逐出仍是 9', text: 'if cd.lock_ref == 0 才挪，这次跳过。' },
      ] },
    { title: 'C 的余额 13：放行',
      text: '余额 = 空槽 15 + 可逐出 9 − total_offset 11 = 13：C 只要 2 个新槽、空槽有 15 个，余额却只有 13，因为账本先扣掉了替 B 预留的 11。11 严格小于 13，C 也放行，但只差 2（标注）。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 256, 258],
      view: V_CARD,
      state: { ...C11, lock: L('B', 'Ct'), bal: { v: [15, 9, 11], m: 'read', res: 13, rm: 'hot' }, stamp: 'ok' },
      notes: [
        { at: bV(2), title: '扣掉 B 的 11', text: '来自 total_offset：B 的 2 个新槽 + 1 页 + 将来的 8 个输出。' },
        { at: vdAt, title: '只差 2', text: 'C 的余额 = 空槽（池子 − 17）+ 可逐出 9 − B 的 11 = 池子 − 19。池子至少 31 个槽 C 才能和 B 同批；30 个时 11 < 11 不成立。' },
      ] },
    { title: 'C 提交 2→3，记账 22/6',
      text: '照 B 那次：提交 req.lock，lock_ref 2 → 3（C 的临时锁还没解开，所以瞬时是 3），C 进 can_run_list；记账 total_offset = 11 + 3 + 8 = 22，current_offset = 3 + 3 = 6。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 429, 436],
      view: V_LOCKCRL,
      state: { ...C11, lock: LH('B', 'Ct', 'C'), crl: ['B', 'C'], bal: { v: [15, 9, 11], m: '', res: 13 }, stamp: 'ok',
        off: [22, 6], offHot: 1, calc: ['immediate 2 + 1 + 0 = 3', 'total_offset 11 + 3 + 8 = 22', 'current_offset 3 + 3 = 6'] },
      notes: [
        { at: lockAt, title: 'lock_ref = 3', text: 'B 的锁、C 的临时锁、C 的锁。' },
        { at: toAt, title: 'total_offset = 22', text: '替 B、C 各留 11。' },
        { at: crlAt(1), title: 'can_run_list = [B, C]', text: 'C 提交时记进来。' },
      ] },
    { title: '出 with 3→2；交给组批',
      text: 'C 的 with 结束，临时锁解开：lock_ref 3 → 2，B、C 各持 1 把。账上还剩 15 + 9 − 22 = 2、15 + 9 − 6 = 18，都 > 0，可等待队列空了，循环结束。can_run_list = [B, C] 交出去，新建一个两条的 prefill 批（右边代码；分行、分槽在组批时做，见"ScheduleBatch"零件）。',
      code: ['python/sglang/srt/managers/scheduler.py', 5749, 5758],
      view: V_LOCKCRL,
      state: { ...R11, fn: ['get_new_batch_prefill()', '轮 11 · 放行名单交给组批'], queue: [], crl: ['B', 'C'], pool: P8, lock: LH('B', 'C'), off: [22, 6] },
      notes: [
        { at: lockAt, title: 'lock_ref = 2', text: 'C 这一段的次序是 1 → 2 → 3 → 2。' },
        { at: crlAt(0), title: 'can_run_list = [B, C]', text: '这两条组成轮 11 的 prefill 批。本演示里全程没有请求被拒。' },
      ] },
    { title: '预留防的是什么',
      text: '总预留防的是新放进来的和已经在跑的请求，之后逐个出 token（decode）时一起不够用。它只保证放行那一刻账算得过来：两个数都不带到下一次挑 prefill，下次建账本再按在跑请求的实际情况重估。估少了、decode 时真不够，靠排 decode 前的检查兜底（右边代码）。',
      code: ['python/sglang/srt/mem_cache/allocator/base.py', 322, 336],
      view: V_CNT,
      state: { ...R11, fn: ['get_new_batch_prefill()', '轮 11 · 这本账管什么'], queue: [], crl: ['B', 'C'], pool: P8, off: [22, 6],
        calc: ['总预留 22：B、C 以后最多要的', '立即占 6：prefill 拿的 4 + 2 页余量', '轮 12–20 队列空，没再建账本', 'decode 前：不够先逐出，再比'] },
      notes: [
        { at: toAt, title: '22 只活这一次', text: '准入用的临时账，不是长期占着的额度。轮 1、轮 11 建账本时运行批都是空的，没有替在跑请求估的那份；后面 24 槽的对照里会看到它。' },
        { at: coAt, title: '立即占 6', text: 'prefill 拿的 4 个槽 + 2 页余量；本演示里只在"还收不收"那一查被读，从没卡过人。' },
        { at: calcAt(4), title: 'decode 前的检查', text: '右边代码先向前缀树要槽（逐出，本演示在轮 17 发生一次），再比空槽够不够。还不够时先等快结束的请求释放，再不然才把请求退回等待队列（退让）；这两支本演示都没发生。' },
      ] },

    // ───── 假设：池子只有 24 槽
    { title: '假设：池子只有 24 槽',
      text: '假设：池子只有 24 个槽——不是时间线上发生的事，只拿同一个轮 11 做对照。A 留下的 17 个照旧，空槽只剩槽 18–24 共 7 个，槽 25–32 不存在。B 照旧走一遍：要价 11 < 余额 7 + 9 − 0 = 16，放行，记账 11 / 3。',
      code: ['python/sglang/srt/mem_cache/prefill_budget.py', 245, 258],
      view: V_HYPO,
      state: { ...H24, cand: 'B', crl: ['B'], lock: L('B'), off: [11, 3], who: 'B',
        ask: { mini: MINI_BC, res: 11 }, bal: { mini: '7 + 9 − 0', res: 16, rm: 'hot' }, stamp: 'ok' },
      notes: [
        { at: legAt({ n: 24, tree: 17, prot: 8 }, 'free'), title: '空槽只剩 7', text: '槽 18–24。' },
        { at: cellAt(28), title: '槽 25–32 不存在', text: '虚线格 = 假设下没有的槽。' },
        { at: bMini, title: 'B 的余额 16', text: '7 + 9 − 0，B 照样放行（11 < 16）。' },
      ] },
    { title: '假设：C 余额 5，拒绝',
      text: 'C 的要价还是 11；余额 = 空槽 7 + 可逐出 9 − total_offset 11 = 5，11 < 5 不成立，被拒：是账本已替 B 预留了 11，不是空槽不够。候选循环停下，运行批上立起"满了"的标志（右边代码）。可此刻的运行批是个空的旧对象；下一轮运行批换成 B 的批这个新对象，标志没跟过来。',
      code: ['python/sglang/srt/managers/scheduler.py', 5667, 5671],
      view: V(-10.7, -2.7, 4.7, 2.9),
      state: { ...H24, fn: FNCH, cand: 'C', crl: ['B'], lock: L('B', 'Ct'), off: [11, 3], who: 'C',
        ask: { mini: MINI_BC, res: 11 }, bal: { v: [7, 9, 11], m: 'read', res: 5, rm: 'hot' }, stamp: 'no',
        full: [['运行批（空的旧对象）', 'batch_is_full = True'], 'hot'] },
      notes: [
        { at: bR, title: '余额 5', text: '7 + 9 − 11。C 这一轮只要 2 个新槽，空槽有 7 个。' },
        { at: vdAt, title: '拒绝', text: '同一个 C、同样的要价 11：32 槽时余额 13 放行，24 槽时余额 5 被拒。' },
        { at: [VDX - 0.15, T, FLZ], title: '"满了"的标志', text: '判据是"本轮名单或运行批里已经有人"（先等它们跑完再试才有意义）；本轮放行过 B，所以为真。' },
      ] },
    { title: '假设：下一轮先替 B 预留',
      text: '还在 24 槽的假设里：轮 12 C 再试一次，此时 B 的 prefill 已拿走槽 18、19，空槽剩 5。新账本先替在跑的 B 预留将来的输出，这回打折：B 已出 0 个（第一个输出还没处理），(8 − 0) × new_token_ratio 0.7 = 5.6（右边代码）。',
      code: ['python/sglang/srt/managers/scheduler_components/prefill_admission.py', 406, 416],
      view: V_CNTV,
      state: { ...H24B, vars: VARS('', 'hot'), lock: L('B'), off: [5.6, 0], offHot: 1,
        calc: ['B：8 − 已出 0 = 8', '8 × new_token_ratio 0.7 = 5.6', 'total_offset 0 + 5.6 = 5.6'],
        full: [['运行批换成 B 的批', 'batch_is_full = False'], ''] },
      notes: [
        { at: calcAt(3), title: '为什么打折', text: '在跑的请求可能提前遇到结束符（EOS）停下，所以打折；0.7 是初值，随 decode 轮慢慢降。刚准入的按 max_new 全额算，为什么两样算，源码没说。' },
        { at: toAt, title: 'total_offset = 5.6', text: '建账本时就记进去了，C 的余额里扣的就是它。' },
      ] },
    { title: '假设：C 余额 8.4，再拒',
      text: 'C 的要价仍是 11；余额 = 空槽 5（槽 20–24，B 拿走了 18、19）+ 可逐出 9 − 5.6 = 8.4，11 < 8.4 不成立 → 再拒。这回标志立在有 B 的运行批上，之后每轮挑 prefill 一开头就返回（右边代码），直到 B 结束、被剔出运行批时标志才清掉。整份演示里只有这里 new_token_ratio 真起作用。',
      code: ['python/sglang/srt/managers/scheduler.py', 5364, 5367],
      view: V(-5.4, -6.7, 4.7, 2.9),
      state: { ...H24B, cand: 'C', lock: L('B', 'Ct'), off: [5.6, 0], who: 'C',
        ask: { mini: MINI_BC, res: 11 }, bal: { v: [5, 9, 5.6], m: 'read', res: 8.4, rm: 'hot' }, stamp: 'no',
        full: [['运行批（有 B）', 'batch_is_full = True'], 'hot'] },
      notes: [
        { at: legAt(H24B.pool, 'free'), title: '空槽 5', text: '槽 20–24。' },
        { at: bR, title: '余额 8.4', text: '5 + 9 − 5.6。' },
        { at: [VDX - 0.15, T, FLZ], title: 'C 什么时候能进', text: 'B 结束后锁放掉，它占的槽都算可逐出，下一次建账本时余额就够 C 了【推断】。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.0,
    title: '准入：一轮放谁进来的账',
    intro: '调度器每次要挑 prefill 批时，给等待队列里的每个候选算一笔账：把它跑完要多少（要价）、池子还剩多少（余额），严格小于才放行，放行名单交给组批。数据用轮 1 的 A 和轮 11 的 B、C（A 独自跑轮 1–10，在轮 9 结束，轮 10 是紧接着的那一轮空转；之后的空转不编号），最后四步换成"池子只有 24 槽"做对照，KV 池 32 槽、4 行是小数字【假设】。请求的色块印着字母（A 玫红、B 紫、C 棕）。',
    steps, set,
  };
}

// ───────────────────────── 模块这一层：用道具搭的小场景 ─────────────────────────
// 分层的讲法里，点开"准入与预算"先看到的不是板子上的零件，而是这一个：等待的请求从 Queue 出来，
// 到 Capacity（KV 池的 32 个槽【假设】）上比一比要价，装得下就进放行名单，装不下回队尾。
// 步的文字在 scene.json 的 layers 里（节点 m_admit），这里的 acts 和那里的步一一对应。数字照 story 第 7 节。
export function brief(K, P) {
  const A = '#d6336c', B = '#7950f2', C = '#a05a2c'; // 三条请求的身份色
  const TUBE = [0, 0.02, 2.5];
  function make() {
    const group = new K.THREE.Group();
    group.add(K.at(K.box(15.6, 0.12, 9.6, '#fffaf0', 0.3), 0, -0.12, 0));
    const put = (tool, x, z) => { group.add(K.at(tool.group, x, 0, z)); return tool; };
    const queue = put(P.queue(K, { slots: 3 }), -3.6, -2.3);
    const run = put(P.array(K, { rows: 1, cols: 3, rowLabels: false, title: 'can_run_list' }), 4.9, -2.3);
    const seg = [{ key: 'locked', label: 'locked', color: '#868e96' }, { key: 'held', label: 'reserved', color: '#ffd43b' }];
    const pool = put(P.capacity(K, { total: 32, segs: seg }), TUBE[0], TUBE[2]);
    const pool24 = put(P.capacity(K, { total: 24, segs: seg, width: 6.75 }), -1.125, TUBE[2]); // 对照用：同样的比例尺，短一截
    pool24.group.visible = false;
    group.add(K.at(K.silk('waiting_queue', 3, 0.5, { ink: '#868e96' }), -3.6, 0.012, -0.6));
    const cap = K.at(K.silk('KV 池：32 个槽【假设】', 4.2, 0.5, { ink: '#868e96' }), 0, 0.012, 4.1);
    const cap24 = K.at(K.silk('假设：池子只有 24 个槽', 4.2, 0.5, { ink: '#e8590c' }), 0, 0.012, 4.1);
    cap24.visible = false;
    group.add(cap, cap24);
    const item = { A: P.item(K, { label: 'A', color: A }), B: P.item(K, { label: 'B', color: B }), C: P.item(K, { label: 'C', color: C }) };
    return { group, queue, run, pool, pool24, cap, cap24, item };
  }
  // 最前面那条出队 → 到池子上方 → 比要价。装得下：记成 reserved，进放行名单的第 cell 格；装不下：回队尾
  async function ask(S, pool, name, n, cell) {
    const it = await S.queue.shift({ keep: true });
    await P.carry(K, it, S.group, [TUBE[0] - 3.6, 2.3, TUBE[2]], { lift: 1.0 });
    const ok = await pool.fits(n, { label: `${name} 要 ${n}`, color: it.userData.color, strict: true, into: 'held' });
    if (ok) await S.run.put(0, cell, it); else await S.queue.push(it);
    return ok;
  }
  const acts = [
    async (S) => { await S.queue.push(S.item.A); },                              // 1 A 在等待队列里
    async (S) => { await ask(S, S.pool, 'A', 19, 0); },                           // 2 A 要 19，free 32：放行
    async (S) => {                                                               // 3 换到轮 11：账丢掉，A 已跑完，B、C 到了
      const a = S.run.take(0, 0);
      await Promise.all([P.vanish(K, a, 300), S.pool.set({ held: 0 })]);
      await S.queue.push(S.item.B); await S.queue.push(S.item.C);
    },
    async (S) => { await S.pool.set({ locked: 8 }); await ask(S, S.pool, 'B', 11, 0); },  // 4 锁住借的 8 个，B 要 11，free 24：放行
    async (S) => { await ask(S, S.pool, 'C', 11, 1); },                           // 5 C 要 11，free 13：放行
    async (S) => {                                                               // 6 对照：只有 24 个槽，C 被拒
      S.pool.group.visible = false; S.cap.visible = false; S.pool24.group.visible = true; S.cap24.visible = true;
      await S.pool24.set({ locked: 8, held: 11 }, 1);
      const c = S.run.take(0, 1);
      await S.queue.push(c);
      await ask(S, S.pool24, 'C', 11, 1);
    },
  ];
  return { size: [15.6, 9.6], height: 2.8, make, acts };
}

