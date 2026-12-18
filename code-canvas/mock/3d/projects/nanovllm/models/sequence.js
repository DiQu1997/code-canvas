// models/sequence.js —— Sequence：每条请求一本账。比喻：一个账本夹，左边是书脊（印名字），右边三张账卡竖排，一条请求一张。
//
// 部件 → 源码（nanovllm/engine/sequence.py，下同）
//   书脊               class Sequence：每条请求建一个对象，A/B/C/D 各一张卡                          sequence.py:14-31
//   卡上的大字母       哪条请求（A/B/C/D，对应 seq_id 1/2/3/4；seq_id 本身没印）                     sequence.py:16, 19
//   状态牌             status：WAITING / RUNNING / FINISHED（浅灰"等待" / 墨色"运行" / 合上盖子"完成"） sequence.py:8-11, 20
//   长度条（深色槽）    token_ids：提示词 + 已生成的 token；纸白段长度 = num_tokens，按 1024 满格画      sequence.py:21-23, 67-70
//     三道刻线          每 256 个 token 一个 KV 块（block_size = 256），刻线就是块界                  sequence.py:15, 55-57
//     金色段            num_cached_tokens：K/V 已经写进缓存的个数（命中前缀或上一步算完后累加）       sequence.py:25；scheduler.py:84；block_manager.py:92
//   块表小格           block_table：第 i 格 = 存第 i 段 256 个 token 的 KV 块号，最多 4 格（最长 1023 < 4×256） sequence.py:28；block_manager.py:89-91, 106-108
//   右边的数字         num_tokens（大字）和 num_cached_tokens（"缓存 N"）                               sequence.py:23, 25
//   （某一行没有序列时那张卡不画，露出底板）
//   盖子               FINISHED：释放块、块表清空、缓存归 0（scheduler.py:88-92, block_manager.py:94-101），卡合上，盖上印总长
//
// 状态 { A, B, C, D }，每个 null 或 { st: 'W'|'R'|'F', n, cached, table: [块号…] }；默认全 null。
//   三行固定：A 在后排、B 中间、C 前排；D（第二次 generate）只在 A 为 null 时出现，占后排。null 的行不画卡。
//   被抢占的 C：状态牌回到"等待"、块表格子全空、金色段归 0，但纸白段和数字仍是 12（token 不丢，scheduler.py:75-79）。
export const demo = [
  { A: { st: 'W', n: 767, cached: 0, table: [] }, B: { st: 'W', n: 530, cached: 0, table: [] }, C: { st: 'W', n: 10, cached: 0, table: [] } },
  { A: { st: 'R', n: 768, cached: 767, table: [0, 1, 2] }, B: { st: 'R', n: 531, cached: 530, table: [0, 1, 3] }, C: { st: 'R', n: 11, cached: 10, table: [4] } },
  { A: { st: 'R', n: 769, cached: 768, table: [0, 1, 2, 4] }, B: { st: 'R', n: 532, cached: 531, table: [0, 1, 3] }, C: { st: 'W', n: 12, cached: 0, table: [] } },
  { A: { st: 'R', n: 770, cached: 769, table: [0, 1, 2, 4] }, B: { st: 'F', n: 533, cached: 0, table: [] }, C: { st: 'W', n: 12, cached: 0, table: [] } },
  { A: null, B: null, C: null, D: { st: 'W', n: 532, cached: 512, table: [0, 1, 3] } },
];

const PAPER = '#fffaf0', METAL = '#ced4da', GOLD = '#e0b34a';
const BLOCK = 256, SEGS = 4, FULL = BLOCK * SEGS;
const FONT = (px, b) => `${b ? 700 : 500} ${px}px -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;

export default function sequence(K, { w, d, color, label, sub }) {
  const T = K.THREE;
  const group = new T.Group();
  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };

  // 可以改字的丝印：先用 K.silk 建好，之后在它自己的画布上重写（字体与 K.silk 一致），不增减 mesh
  const plate = (pw, pd, opt = {}, big = 0.6) => {
    const m = K.silk(' ', pw, pd, opt);
    const tex = m.material.map, cv = tex.image, g = cv.getContext('2d');
    let key = null;
    m.write = (text, s, ink) => {
      const k = [text, s, ink].join('|');
      if (k === key) return;
      key = k;
      const cw = cv.width, ch = cv.height;
      g.clearRect(0, 0, cw, ch);
      g.fillStyle = ink || opt.ink || K.INK; g.textAlign = 'center'; g.textBaseline = 'middle';
      const fit = (t, px, b) => { g.font = FONT(px, b); while (px > 10 && g.measureText(t).width > cw * 0.92) { px -= 2; g.font = FONT(px, b); } return px; };
      g.globalAlpha = 1;
      const px = fit(String(text), Math.min(ch * (s ? 0.42 : big), 96), true);
      g.fillText(String(text), cw / 2, s ? ch * 0.33 : ch / 2);
      if (s) { g.globalAlpha = 0.85; fit(s, Math.min(px * 0.78, ch * 0.3), false); g.fillText(s, cw / 2, ch * 0.75); }
      tex.needsUpdate = true;
    };
    return m;
  };

  // ---- 底板与书脊 ----
  const BH = 0.1;
  group.add(K.box(w, BH, d, color, 0.14));
  const SX0 = -w / 2 + 0.03, SX1 = -1.46, SW = SX1 - SX0, SXC = (SX0 + SX1) / 2, SH = 0.36, ST = BH + SH;
  put(group, K.box(SW, SH, d - 0.06, K.shade(color, 0.85), 0.14), SXC, BH, 0);
  // 名字印在书脊前段（沿 z），后段留给小人站
  const NZ0 = -0.36, NZ1 = d / 2 - 0.08;
  if (label) put(group, K.silk(label, SW - 0.08, NZ1 - NZ0, { ink: K.inkOn(K.shade(color, 0.85)), sub, rot: true }), SXC, ST + 0.012, (NZ0 + NZ1) / 2);
  const stand = [SXC, (-d / 2 + NZ0) / 2];

  // ---- 三行账卡 ----
  const CX0 = -1.38, CX1 = w / 2 - 0.06, CW = CX1 - CX0, CXC = (CX0 + CX1) / 2;
  const RD = 0.72, ZR = [-0.81, 0, 0.81];
  const PH = 0.05, CT = BH + PH;                       // 卡片厚度、卡面高度
  const LX = -1.15, LW = 0.4;                          // 字母
  const GX = -0.66, GW = 0.54, GD = 0.5, GH = 0.05;    // 状态牌
  const TX0 = -0.33, TL = 1.64, SEG = TL / SEGS;       // 长度条：左端、全长、每格（一块）
  const TZ = -0.18, TD = 0.28, TH = 0.02;              // 长度条的 z、深、槽厚
  const CZ = 0.16, CD = 0.32, CH = 0.06;               // 块表小格
  const NX = 1.77, NW = 0.86;                          // 右边的数字
  const LID = 0.11;                                    // 盖子厚度（盖住卡面上所有东西）
  const segX = (i) => TX0 + (i + 0.5) * SEG;
  const lenOf = (n) => (n > 0 ? Math.max(0.035, Math.min(1, n / FULL) * TL) : 0);
  const barGeo = (h) => K.rbox(1, h, TD - 0.06, 0.012).translate(0.5, 0, 0); // 从 x=0 往右长，scale.x 就是长度

  const rows = ZR.map((z) => {
    const r = {};
    const g = r.g = put(group, new T.Group(), CXC, 0, z);
    const ox = -CXC; // 行内坐标：x 加上 ox 就是零件坐标
    put(g, K.box(CW, PH, RD, PAPER, 0.06), 0, BH, 0);
    r.letter = put(g, plate(LW, RD - 0.08, {}, 0.7), LX + ox, CT + 0.012, 0);
    r.badge = put(g, K.box(GW, GH, GD, METAL, 0.06), GX + ox, CT, 0);
    r.badgeTxt = put(g, plate(GW - 0.04, GD - 0.06, {}, 0.62), GX + ox, CT + GH + 0.012, 0);
    // 长度条：深色槽 + 纸白段（num_tokens）+ 金色段（num_cached_tokens）+ 三道块界刻线
    put(g, K.box(TL + 0.04, TH, TD, K.shade(color, 0.55), 0.03), TX0 + TL / 2 + ox, CT, TZ);
    r.fillN = put(g, K.solid(barGeo(0.035), PAPER), TX0 + ox, CT + TH, TZ);
    r.fillC = put(g, K.solid(barGeo(0.05), GOLD), TX0 + ox, CT + TH, TZ);
    for (let i = 1; i < SEGS; i++) put(g, K.box(0.02, TH + 0.065, TD, K.shade(color, 0.45), 0.006, { edges: false }), TX0 + i * SEG + ox, CT, TZ);
    // 块表：有块时立起一个小格，印块号；没有就空着
    r.cells = []; r.digits = [];
    for (let i = 0; i < SEGS; i++) {
      const c = put(g, new T.Group(), segX(i) + ox, CT, CZ);
      c.add(K.box(SEG - 0.05, CH, CD, METAL, 0.04));
      r.digits.push(put(c, plate(SEG - 0.08, CD - 0.03, {}, 0.85), 0, CH + 0.012, 0));
      r.cells.push(c);
    }
    r.nums = put(g, plate(NW, RD - 0.08), NX + ox, CT + 0.012, 0);
    // 盖子：完成时从后沿翻下来盖住卡面
    r.pivot = put(g, new T.Group(), 0, CT, -RD / 2);
    r.lid = put(r.pivot, K.box(CW, LID, RD, K.shade(color, 1.45), 0.06), 0, 0, RD / 2);
    r.lidTxt = put(r.pivot, plate(CW * 0.6, RD - 0.12), 0, LID + 0.012, RD / 2);
    r.cur = { show: 0, nL: 0, cL: 0, cell: [0, 0, 0, 0], cov: 0, badge: new T.Color(METAL) };
    return r;
  });

  const apply = (r) => {
    const c = r.cur;
    r.g.visible = c.show > 0.001;
    r.g.scale.set(1, Math.max(0.001, c.show), Math.max(0.001, c.show));
    r.fillN.visible = c.nL > 0.0005; r.fillN.scale.x = Math.max(0.0005, c.nL);
    r.fillC.visible = c.cL > 0.0005; r.fillC.scale.x = Math.max(0.0005, c.cL);
    c.cell.forEach((k, i) => { r.cells[i].visible = k > 0.001; r.cells[i].scale.setScalar(Math.max(0.001, k)); });
    r.pivot.visible = c.cov > 0.001;
    r.pivot.rotation.x = -(1 - c.cov) * Math.PI / 2;
    K.paint(r.badge, '#' + c.badge.getHexString());
  };

  // ---- 图例 ----
  const legend = [
    { at: [segX(3), CT + TH, ZR[0] + TZ], title: '长度条',
      text: '这条请求的全部 token：提示词加已生成的。每 256 个占一个 KV 块，刻线就是块界。',
      ref: ['nanovllm/engine/sequence.py', 55, 57] },
    { at: [segX(0), CT + TH + 0.05, ZR[1] + TZ], title: '金色：已缓存',
      text: 'num_cached_tokens：K/V 已经写进 GPU 缓存的 token 数，这些不用再算。',
      ref: ['nanovllm/engine/scheduler.py', 84, 84] },
    { at: [segX(2), CT + CH, ZR[1] + CZ], title: '块表',
      text: 'block_table：第 i 格记着第 i 段 token 存在哪个 KV 块；几条请求可以共用同一块。',
      ref: ['nanovllm/engine/block_manager.py', 89, 91] },
    { at: [GX, CT + GH, ZR[2]], title: '状态',
      text: '等待 / 运行 / 完成。被抢占时退回等待、块表清空、缓存归 0，但 token 一个不丢。',
      ref: ['nanovllm/engine/scheduler.py', 75, 79] },
  ];

  // ---- 状态 ----
  let gen = 0;
  function set(state, animate) {
    const st = state || {};
    const pick = [st.A ? 'A' : st.D ? 'D' : null, st.B ? 'B' : null, st.C ? 'C' : null];
    const my = ++gen;
    rows.forEach((r, i) => {
      const name = pick[i], s = name ? st[name] : null;
      const table = (s && s.table) || [];
      const fin = !!s && s.st === 'F';
      const to = {
        show: s ? 1 : 0,
        nL: s ? lenOf(s.n) : 0,
        cL: s ? lenOf(Math.min(s.cached || 0, s.n)) : 0,
        cell: [0, 1, 2, 3].map((k) => (k < table.length ? 1 : 0)),
        cov: fin ? 1 : 0,
        badge: new T.Color(s && s.st === 'R' ? K.INK : METAL),
      };
      if (s) { // 字立刻换成新值；块号只在有块时改，消失的格子缩掉前保留旧号
        r.letter.write(name);
        r.badgeTxt.write(s.st === 'R' ? '运行' : s.st === 'F' ? '完成' : '等待', null, s.st === 'R' ? '#ffffff' : K.INK);
        r.nums.write(String(s.n), '缓存 ' + (s.cached || 0));
        table.slice(0, SEGS).forEach((b, k) => r.digits[k].write(String(b)));
        if (fin) r.lidTxt.write(name + ' 完成', '共 ' + s.n + ' 个 token');
      }
      const c = r.cur;
      if (!animate) { Object.assign(c, to, { cell: to.cell.slice(), badge: to.badge }); apply(r); return; }
      const from = { ...c, cell: c.cell.slice(), badge: c.badge.clone() };
      K.tween(500, (t) => {
        if (my !== gen) return;
        const L = (a, b) => a + (b - a) * t;
        c.show = L(from.show, to.show); c.nL = L(from.nL, to.nL); c.cL = L(from.cL, to.cL);
        c.cell = from.cell.map((v, k) => L(v, to.cell[k]));
        c.cov = L(from.cov, to.cov);
        c.badge = from.badge.clone().lerp(to.badge, t);
        apply(r);
      });
    });
  }
  set({}, false);

  return { group, top: ST, stand, set, legend };
}

// ───────────────────────── 进入内部：A 的账本在引擎第 0–4 步怎么变、派活时怎么瘦身；C 被抢占后剩下什么 ─────────────────────────
//
// 画面从左到右四块台面，行一一对齐（同一行 = 同一个字段）：
//   左  rank 0 上的 Sequence 对象：后排一条"类上的属性"（block_size、counter），表头一行（对象名 · 函数牌 · 橙色小人），
//       下面 10 行字段；右半边空处是"计算牌"（@property 现算：输入 → 公式 → 结果牌）
//   中  共享内存：__getstate__ 打出的 6 元组，第 [0]–[4] 格对着它来源的那一行，[5] last_state 对着 token_ids / last_token 两行
//   右  rank 1 进程里 __setstate__ 还原出的副本 + 蓝色小人
//   最右 rank 1 跑 run 时拿这个副本算什么（prepare_prefill / prepare_decode 读了哪几样）
//
// 部件 → 源码（nanovllm/engine/sequence.py，另注明的除外）
//   class 条：block_size = 256、counter = count()（类上，所有 Sequence 共用）                 :15-16；llm_engine.py:21
//     号码 0 "预热"：ModelRunner 预热造的假序列先领走了 0                                      model_runner.py:97
//   10 行字段：seq_id / status / is_prefill / num_tokens / num_prompt_tokens / num_cached_tokens /
//     num_scheduled_tokens / block_table / token_ids / last_token（顺序按 6 元组排，便于对齐）    :19-28
//   token_ids 一行：一段 256 个画成一样长（a0…a254 是 255 个），生成的 token 一个一格——不按比例   :21, :67-68
//   token 行上面一排 block(i) 括条：第 i 段的范围                                              :55-57, :63-65
//   block_table 的号码牌摆在它那一段的正上方：第 i 段的 K/V 存在 block_table[i] 号块           :28；block_manager.py:89-91, 106-108
//   计算牌：num_blocks / last_block_num_tokens / block(i) / num_completion_tokens / completion_token_ids  :43-65
//   6 元组：(num_tokens, num_prompt_tokens, num_cached_tokens, num_scheduled_tokens, block_table, last_state)  :72-74
//   rank 1 副本：只有这 7 样；seq_id、status、is_prefill 没赋值，副本上不存在（虚线"没有"）     :76-83
//   最右一栏：prefill 读 num_cached_tokens / num_scheduled_tokens / token_ids / block_table      model_runner.py:139-161
//            decode 读 last_token / len(seq) / block_table / last_block_num_tokens             model_runner.py:177-181
//   橙色小人 = rank 0 主线程（调 generate 的线程）；蓝色小人 = rank 1 主线程，躺着 = 在 event.wait() 上睡   model_runner.py:61-74
//
// 颜色按 model-spec 第十一节：橙 = 这一步写的格子 / 读的格子下面的套环；金 = 建好后不再变的字段（seq_id、num_prompt_tokens）；
// 墨色牌 = 计算 / 比较的结果，用完就收；深灰白字 = 字段名牌；半透明 + 虚线边 = 不存在 / 还没有 / 假设。
// 数据：story.md 第 7.4、7.6、7.7 节（A 767 个、max_tokens 256；C 的抢占；第 3 步 A 打包成 (768, 767, 767, 1, [0,1,2], A#1)）。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, BLUE = opts.threads.r1, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057';
  const PADC = '#f1f3f5', TRAYC = '#dee2e6', FNC = K.shade(color, 1.65);

  // ── 尺寸（版面坐标；整块再平移 OX，让场景以原点为中心）
  const OX = -3.25, W = 30.5, D = 12.4, FT = 0.12, PT = FT + 0.04, AY = PT + 0.22;
  const lay = new THREE.Group();
  lay.position.x = OX;
  group.add(lay);
  const NM_X = -9.75, NM_W = 3.7, VL_X = -6.5, VL_W = 2.4;            // 左：名牌列、值列
  const TG_X = 4.5, SL_X = 6.4, SL_W = 2.8;                            // 中：元组下标、格
  const N1_X = 9.95, N1_W = 3.4, V1_X = 13.05, V1_W = 2.4;             // 右：副本的名牌列、值列
  const US_X = 16.45, US_W = 3.6;                                      // 最右：rank 1 拿它算什么
  const HZ = -4.17, CLZ = -5.49, BRZ = 3.955;                          // 表头行、class 条、block(i) 括条
  const CX = -0.4, CIN = -2.42, COP = -0.3, COUT = 1.85, CW = 7.0;     // 计算牌：输入 / 公式 / 结果
  const RZ = { id: -2.9, st: -2.02, pf: -1.14, n: -0.26, np: 0.62, nc: 1.5, ns: 2.38, bt: 3.26, tok: 4.65, last: 5.53 };
  const ROWS = [['id', 'seq_id'], ['st', 'status'], ['pf', 'is_prefill'], ['n', 'num_tokens'], ['np', 'num_prompt_tokens'],
    ['nc', 'num_cached_tokens'], ['ns', 'num_scheduled_tokens'], ['bt', 'block_table'], ['tok', 'token_ids'], ['last', 'last_token']];
  const TUP = ['n', 'np', 'nc', 'ns', 'bt'];                            // 6 元组的前 5 格，[5] 是 last_state

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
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
  // 一块印着字的平板，原点在底面中心；lines 多于一行时各占一等份。userData.tint = 板身（改色用）
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    const body = K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined);
    g.add(body); g.userData.tint = body;
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.12, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = 0.74) => plate(t, w, d, col, { h: 0.1 });
  const ghost = (t, w, d = 0.74) => plate(t, w, d, LGREY, { h: 0.05, opacity: 0.45, dash: DGREY });
  const name = (t, w, d = 0.72) => plate(t, w, d, NAME, { h: 0.06 });
  const ink = (t, w, d) => plate(t, w, d, INK, { h: 0.12 });
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  function chip(t) {
    const g = new THREE.Group(), m = K.box(1.0, 0.13, 0.7, PAPER, 0.06);
    g.add(m, K.at(K.silk(t, 0.86, 0.6, { ink: INK }), 0, 0.142, 0));
    g.userData.tint = m;
    return noShadow(g);
  }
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
  // 线程小人：站着 = 在跑；躺下 = 睡着等（rank 1 在 event.wait() 上）
  function person(col, lying) {
    const g = new THREE.Group(), b = new THREE.Group();
    b.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    b.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    if (lying) { b.rotation.z = Math.PI / 2; b.position.set(0.5, 0.3, 0); }
    g.add(b);
    return g;
  }

  // ── 常驻：地板、四块台面、表头
  put(lay, K.box(W, FT, D, K.shade(color, 1.85), 0.2), -OX, 0, 0);
  for (const [x0, x1] of [[-11.85, 3.85], [4.05, 7.95], [8.15, 14.35], [14.55, 18.35]]) {
    put(lay, noShadow(K.box(x1 - x0, PT - FT, 12.1, PADC, 0.12)), (x0 + x1) / 2, FT, 0);
  }
  put(lay, noShadow(K.box(13.2, 0.03, 1.02, TRAYC, 0.08)), -5.1, PT, CLZ);           // class 条的托盘
  const CT = PT + 0.03;
  put(lay, name('Sequence 类', 2.5, 0.85), -10.4, CT, CLZ);
  put(lay, name('block_size', 1.9), -8.05, CT, CLZ);
  put(lay, cell('256', 1.0, PAPER, 0.7), -6.6, CT, CLZ);
  put(lay, name('counter', 1.5), -5.15, CT, CLZ);
  const tixX = (i) => -3.55 + 1.38 * i, TIX = ['0 · 预热', '1 → A', '2 → B', '3 → C'];
  put(lay, plate(['__getstate__ 打包', '6 元组 → 共享内存'], 3.7, 2.3, NAME, { h: 0.06 }), 6.0, PT, -4.78);
  put(lay, plate(['rank 1 进程', '__setstate__', '还原出的副本'], 3.4, 2.3, NAME, { h: 0.06 }), N1_X, PT, -4.78);
  put(lay, plate(['rank 1 跑 run 时', '读了它的哪几样'], 3.6, 2.3, NAME, { h: 0.06 }), US_X, PT, -4.78);

  // ── 数据：token 段（'p' = 一段约 256 个，'g' = 生成的一个）和每个 block(i) 覆盖哪几段
  const SEQS = {
    A: { pieces: [['s0…s255', 'p'], ['s256…s511', 'p'], ['a0…a254', 'p'], ['A#1', 'g'], ['A#2', 'g'], ['A#3', 'g']], blocks: [[0, 0], [1, 1], [2, 3], [4, 5]] },
    C: { pieces: [['c0…c9', 'p'], ['C#1', 'g'], ['C#2', 'g']], blocks: [[0, 2]] },
  };
  const TX0 = -7.7, PW = 2.6, GW = 1.1, GAP = 0.06;
  function pieceLayout(list) {
    let x = TX0;
    return list.map(([t, k]) => { const w = k === 'p' ? PW : GW, c = x + w / 2; x += w + GAP; return { t, w, c, x0: c - w / 2, x1: c + w / 2 }; });
  }
  function blockSpans(who, np) {
    const P = pieceLayout(SEQS[who].pieces.slice(0, np));
    return SEQS[who].blocks.filter(([a]) => a < np).map(([a, b]) => { const x0 = P[a].x0, x1 = P[Math.min(b, np - 1)].x1; return { x0, x1, c: (x0 + x1) / 2, w: x1 - x0 }; });
  }

  // ── 状态 → 画面（同 blockmanager 的做法：每个会变的东西是一个按名字建一次的"条目"，之后只改显隐、位置、颜色）
  // 状态字段（都可省）：
  //   who 'A' | 'C'   v { id, st, pf, n, np, nc, ns, last }   pieces 有几段 token   bt [块号…]   rows 只画这几行（缺省全画）
  //   hot [行…] 这一步写的格子（橙）   read [行…] 这一步读的格子（橙色套环）
  //   brk 画 block(i) 括条   brkHot i   pieceHot / pieceRing [段号…]   btHot [下标…]   btGhost i（这一段还没有块）
  //   tix 计数器发出了几个号   tixHot 这一步发的那个
  //   fn [函数, 小字]  函数牌 + 橙色小人      calc { in, op, out }  计算牌      vr [行…]  只有一块结果牌
  //   pk { vals [5 格], last [行…], dec [行…], ghostLast }  6 元组     r1 { 行: 值 }  rank 1 副本（hot1 = 全部刚写）
  //   use { 行: 文字 | null }  最右一栏（null = 不读）   read1 [行…]   blue 'lie' | 'up'   banner 'C' | 'hypo'
  function build(s, want) {
    const who = s.who || 'A', v = s.v || {}, hot = new Set(s.hot || []), read = new Set(s.read || []);
    const rows = s.rows || ROWS.map((r) => r[0]);
    const np = s.pieces || 3, P = pieceLayout(SEQS[who].pieces.slice(0, np)), spans = blockSpans(who, np);
    const fixed = { id: 1, np: 1 };   // 建好后不再变的字段：金色
    // 表头
    want('title|' + who, () => name('序列 ' + who + '（rank 0）', NM_W, 1.0), [NM_X, PT, HZ]);
    // class 条：计数器发出的号
    const tix = s.tix ?? 4;
    if (tix >= 0) TIX.forEach((t, i) => {
      if (i < tix) want(`tix${i}|${s.tixHot === i ? 1 : 0}`, () => cell(t, 1.25, s.tixHot === i ? CALL : PAPER, 0.8), [tixX(i), CT, CLZ]);
      else want('tixg' + i, () => ghost(String(i), 1.25, 0.8), [tixX(i), CT, CLZ]);
    });
    // 字段
    for (const [k, label] of ROWS) {
      if (!rows.includes(k)) continue;
      const z = RZ[k];
      want('nm|' + k, () => name(label, NM_W), [NM_X, PT, z]);
      if (s.layout) continue;
      if (k === 'tok') {
        P.forEach((p, i) => {
          const h = (s.pieceHot || []).includes(i);
          if ((s.pieceRing || []).includes(i)) want(`pring${i}|${who}`, () => ring(p.w + 0.22, 0.96), [p.c, PT, z], CALL);
          want(`pc${i}|${who}|${h ? 1 : 0}`, () => cell(p.t, p.w, h ? CALL : PAPER), [p.c, PT, z]);
        });
        continue;
      }
      if (k === 'bt') {
        const bt = s.bt || [], bh = new Set(s.btHot || []);
        if (!bt.length) want(`bt[]|${hot.has('bt') ? 1 : 0}`, () => cell('[ ]', VL_W, hot.has('bt') ? CALL : PAPER), [VL_X, PT, z]);
        bt.forEach((b, i) => { if (spans[i]) want(`bt${i}|${b}|${bh.has(i) ? 1 : 0}`, () => { const g = chip(String(b)); if (bh.has(i)) K.paint(g.userData.tint, CALL); return g; }, [spans[i].c, PT, z]); });
        if (s.btGhost != null && spans[s.btGhost]) want('btg' + s.btGhost, () => ghost('?', 0.84, 0.7), [spans[s.btGhost].c, PT, z]);
        continue;
      }
      const val = v[k] == null ? '' : String(v[k]);
      const col = hot.has(k) ? CALL : fixed[k] ? GOLD : PAPER;
      if (read.has(k)) want('rring|' + k, () => ring(VL_W + 0.26, 0.96), [VL_X, PT, z], CALL);
      want(`v|${k}|${val}|${col}`, () => cell(val, VL_W, col), [VL_X, PT, z]);
    }
    if (s.brk && !s.layout) spans.forEach((b, i) => want(`brk${i}|${b.w.toFixed(2)}|${s.brkHot === i ? 1 : 0}`, () => plate('block(' + i + ')', b.w, 0.6, s.brkHot === i ? CALL : LGREY, { h: 0.04 }), [b.c, PT, BRZ]));
    // 函数牌 + 橙色小人
    if (s.fn) {
      want('fn|' + s.fn.join('|'), () => plate(s.fn, 6.2, 1.3, FNC), [-0.8, PT, HZ]);
      want('man', () => person(CALL), [3.15, PT, HZ]);
    }
    // 计算牌
    if (s.calc || s.vr || s.banner === 'C') want('cpad', () => noShadow(K.box(7.4, 0.03, 6.05, TRAYC, 0.1)), [CX, PT, -0.275]);
    if (s.calc) {
      const c = s.calc;
      want('cin|' + c.in.join('|'), () => plate(c.in, CW, 1.4, PAPER), [CX, PT + 0.03, CIN]);
      want('cop|' + c.op.join('|'), () => plate(c.op, CW, 1.5, MGREY, { h: 0.28 }), [CX, PT + 0.03, COP]);
      want('cout|' + c.out.join('|'), () => ink(c.out, CW, 1.4), [CX, PT + 0.03, COUT]);
      arr(want, 'ca1', [CX, AY + 0.03, CIN + 0.72], [CX, AY + 0.03, COP - 0.77]);
      arr(want, 'ca2', [CX, AY + 0.03, COP + 0.77], [CX, AY + 0.03, COUT - 0.72]);
    }
    if (s.vr) want('vr|' + s.vr.join('|'), () => ink(s.vr, CW, 2.6), [CX, PT + 0.03, COP]);
    if (s.banner === 'C') want('bannerC', () => { const g = new THREE.Group(); g.add(K.box(CW, 0.06, 2.4, INK, 0.1)); g.add(K.at(plate(['换例子：序列 C', '引擎第 4 步 · 被抢占之前'], CW - 0.16, 2.24, PAPER, { h: 0.06 }), 0, 0.06, 0)); return noShadow(g); }, [CX, PT + 0.03, COP]);
    // 6 元组
    if (s.pk) {
      const pk = s.pk, hk = pk.hot ? CALL : PAPER;
      TUP.forEach((k, i) => {
        want('tg' + i, () => name('[' + i + ']', 0.62, 0.66), [TG_X, PT, RZ[k]]);
        want(`sl${i}|${pk.vals[i]}|${hk}`, () => cell(pk.vals[i], SL_W, hk), [SL_X, PT, RZ[k]]);
      });
      const z5 = (RZ.tok + RZ.last) / 2, d5 = RZ.last - RZ.tok + 0.74;
      want('tg5', () => name('[5]', 0.62, 0.66), [TG_X, PT, z5]);
      if (pk.ghostLast) want('sl5g|' + pk.last.join('|'), () => { const g = plate(pk.last, SL_W, d5, LGREY, { h: 0.05, opacity: 0.45, dash: INK }); g.traverse((o) => { if (o.material && o.material.map) o.renderOrder = 2; }); return g; }, [SL_X, PT, z5]);
      else want(`sl5|${pk.last.join('|')}|${hk}`, () => plate(pk.last, SL_W, d5, hk, { h: 0.1 }), [SL_X, PT, z5]);
      if (pk.dec) want('dec|' + pk.dec.join('|'), () => ink(pk.dec, 3.7, 2.45), [6.0, PT, -2.02]);
    }
    // rank 1 的副本：名牌在元组或副本出现时就画
    if (s.pk || s.r1 || s.layout) for (const [k, label] of ROWS) want('n1|' + k, () => name(label, N1_W), [N1_X, PT, RZ[k]]);
    if (s.r1) {
      const r1 = s.r1, rd = new Set(s.read1 || []);
      for (const [k] of ROWS) {
        const z = RZ[k];
        if (!(k in r1)) { want('r1g|' + k, () => ghost('没有', V1_W), [V1_X, PT, z]); continue; }
        if (rd.has(k)) want('r1ring|' + k, () => ring(V1_W + 0.26, 0.96), [V1_X, PT, z], CALL);
        const col = s.hot1 ? CALL : PAPER;
        want(`r1|${k}|${r1[k]}|${col}`, () => cell(r1[k], V1_W, col), [V1_X, PT, z]);
      }
    }
    if (s.blue) want('blue|' + s.blue, () => person(BLUE, s.blue === 'lie'), [s.blue === 'lie' ? 12.3 : 13.05, PT, -4.78]);
    // 最右：rank 1 读了哪几样
    if (s.use) for (const [k] of ROWS) {
      if (!(k in s.use)) continue;
      const t = s.use[k];
      if (t == null) want('ug|' + k, () => ghost('不读', US_W), [US_X, PT, RZ[k]]);
      else want('u|' + k + '|' + t, () => ink(t, US_W, 0.74), [US_X, PT, RZ[k]]);
    }
    // 假设
    if (s.banner === 'hypo') {
      want('hypoB', () => { const g = new THREE.Group(); g.add(K.box(3.7, 0.06, 2.45, INK, 0.08)); g.add(K.at(plate(['假设：decode 也', '带整段 token_ids', '（源码不是这样）'], 3.56, 2.3, PAPER, { h: 0.06, dash: INK }), 0, 0.06, 0)); return noShadow(g); }, [6.0, PT, -2.02]);
      want('hypoF', () => dashRect(14.5, 12.3, INK, 0.1), [11.2, PT + 0.01, 0]);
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
    build(state || {}, (key, make, p, col) => wanted.set(key, { make, p, col }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      lay.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((x, j) => x + (q.p1[j] - x) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 镜头和标注锚点（版面坐标 → 场景坐标）
  const at = (x, z, dy = 0.14) => [x + OX, PT + dy, z];
  const V = (x0, z0, x1, z1) => [x0 + OX, z0, x1 + OX, z1];
  const vAt = (k) => at(VL_X, RZ[k]), nAt = (k) => at(NM_X, RZ[k]), v1At = (k) => at(V1_X, RZ[k]), uAt = (k) => at(US_X, RZ[k]);
  const slAt = (i) => at(SL_X, i < 5 ? RZ[TUP[i]] : (RZ.tok + RZ.last) / 2);
  const pcAt = (who, n, i) => at(pieceLayout(SEQS[who].pieces.slice(0, n))[i].c, RZ.tok);
  const brAt = (who, n, i) => at(blockSpans(who, n)[i].c, BRZ, 0.08);
  const btAt = (who, n, i) => at(blockSpans(who, n)[i].c, RZ.bt, 0.16);
  const cAt = (z) => at(CX, z, 0.2), tixAt = (i) => at(tixX(i), CLZ);
  const V_CARD = V(-12, -4.85, 3.95, 6.0), V_CALC = V(-12, -4.85, 3.95, 2.85), V_PK = V(-4.0, -6.1, 14.45, 6.0), V_R1 = V(8.05, -6.1, 18.45, 6.0), V_R1W = V(4.0, -6.1, 18.45, 6.0);

  // ── 每一步的底子：A 在各个时刻的账
  const A0 = { id: 1, st: 'WAITING', pf: 'True', n: 767, np: 767, nc: 0, ns: 0, last: 'a254' };
  const S1 = { who: 'A', v: A0, pieces: 3, tix: 4 };                                   // 建好之后
  const S1B = { ...S1, brk: true, bt: [0, 1, 2] };                                     // 第 1 步分完块
  const V512 = { ...A0, ns: 512 }, V1D = { ...A0, nc: 512 };                            // 第 1 步排上 512 个 / 记完账
  const V2 = { ...V1D, ns: 255 }, V2R = { ...V2, st: 'RUNNING' };                       // 第 2 步排上 255 个 / 转运行
  const V768 = { ...V2R, nc: 767, ns: 0, n: 768, last: 'A#1' };                         // 第 2 步记完账
  const V3 = { ...V768, ns: 1, pf: 'False' };                                          // 第 3 步排上
  const V769 = { ...V3, nc: 768, ns: 0, n: 769, last: 'A#2' };                          // 第 3 步记完账
  const V4 = { ...V769, ns: 1 }, V770 = { ...V4, nc: 769, ns: 0, n: 770, last: 'A#3' }; // 第 4 步排上 / 记完账
  const C0 = { id: 3, st: 'RUNNING', pf: 'False', n: 12, np: 10, nc: 11, ns: 0, last: 'C#2' };
  const SC = { who: 'C', pieces: 3, brk: true, tix: 4 };
  const fn1 = (f, w) => [f, '引擎第 1 步 · ' + w], fn2 = (f, w) => [f, '引擎第 2 步 · ' + w];
  const fn3 = (f, w) => [f, '引擎第 3 步 · ' + w], fn4 = (f, w) => [f, '引擎第 4 步 · ' + w];
  const PRE = { vals: ['767', '767', '0', '512', '[0, 1, 2]'], last: ['last_state =', '整段 767 个'] };
  const DEC = { vals: ['768', '767', '767', '1', '[0, 1, 2]'], last: ['last_state', 'A#1'] };
  const R1PRE = { n: '767', np: '767', nc: '0', ns: '512', bt: '[0, 1, 2]', tok: '整段 767 个', last: 'a254' };
  const R1DEC = { n: '768', np: '767', nc: '767', ns: '1', bt: '[0, 1, 2]', tok: '[ ] 空列表', last: 'A#1' };
  const USE_DEC = { n: '位置 767 · 长度 768', np: null, nc: null, ns: null, bt: '写进槽 767', tok: null, last: '输入 A#1' };

  const steps = [
    { title: '台面：一个对象一本账',
      text: '每条请求在 rank 0 上是一个 Sequence 对象。左边是 A 的对象：后排一条是类上的两个属性（所有 Sequence 共用），下面 10 张深灰名牌是它的字段，值随后填进名牌右边。中间是派活时把它打包出去的 6 元组，右边是 rank 1 进程里还原出的副本，最右是 rank 1 拿副本算了什么——这三块后面才用到。行与行对齐：同一行就是同一个字段。',
      code: ['nanovllm/engine/sequence.py', 14, 16],
      state: { who: 'A', layout: 1, tix: -1 },
      notes: [
        { at: nAt('tok'), title: 'A 的字段', text: '顺序按打包时的 6 元组排，不是 __init__ 里的顺序。' },
        { at: at(6.0, -4.78, 0.1), title: '派活时打包', text: '两张卡时，rank 0 每一步把要跑的序列 pickle 进共享内存。' },
        { at: at(N1_X, RZ.st, 0.1), title: 'rank 1 的副本', text: '同样的名字，但有几样根本不存在。' },
      ] },
    { title: '领编号：seq_id = 1',
      text: 'generate 收到 A、B、C 三条 prompt，逐条 add_request：先编码成 token，再建 Sequence 对象。__init__ 第一件事是领编号：counter 是类上的计数器，所有 Sequence 共用，next 一次发一个号。开机预热时 ModelRunner 造过一条 512 个 0 的假序列，先领走了 0，所以 A 拿到 1，B、C 接着拿 2、3。',
      code: ['nanovllm/engine/sequence.py', 18, 19],
      view: V(-12, -6.15, 3.95, -2.3),
      state: { who: 'A', rows: ['id'], v: A0, hot: ['id'], tix: 2, tixHot: 1, fn: ['Sequence(prompt, sp)', 'add_request · generate 刚开始'] },
      notes: [
        { at: tixAt(0), title: '0 被预热用掉', text: 'model_runner.py:97 造的假序列。默认参数下预热造 4 条，会用掉 0–3，A 就是 4。' },
        { at: vAt('id'), title: 'seq_id = 1', text: 'generate 最后按它排序返回结果（llm_engine.py:88），所以返回顺序是 A、B、C。' },
        { at: tixAt(2), title: '还没发的号', text: 'B、C 随后建对象时领 2、3。' },
      ] },
    { title: '其余字段一次填好',
      text: 'status 是 WAITING（等着调度）。token_ids 是 prompt 的一份拷贝：767 个 = 系统提示 s0…s511 + 问题 a0…a254，last_token 是最后一个 a254。num_tokens、num_prompt_tokens 都是 767：前者以后每生成一个加 1，后者一直是 767。num_cached_tokens（K/V 已经写进缓存的个数）和 num_scheduled_tokens（这一步要算的个数）从 0 起；is_prefill 为 True（还在算提示词）；block_table 是空的，还没分到 KV 块。第 29-31 行另存了 temperature、max_tokens 256、ignore_eos，没画。',
      code: ['nanovllm/engine/sequence.py', 20, 28],
      view: V_CARD,
      state: { ...S1, tix: 2, hot: ['st', 'pf', 'n', 'np', 'nc', 'ns', 'bt', 'last'], pieceHot: [0, 1, 2], fn: ['Sequence(prompt, sp)', 'add_request · __init__'] },
      notes: [
        { at: pcAt('A', 3, 1), title: '不按比例', text: '每段 256 个画成一样长（a0…a254 是 255 个）；后面生成的 token 一个一格。' },
        { at: vAt('np'), title: '提示词的个数', text: '提示词和生成内容的分界线，之后不再变——下一步起印成金色。' },
        { at: vAt('bt'), title: 'block_table 还空', text: '将来第 i 格记着第 i 段 token 的 K/V 存在哪个 KV 块里。' },
      ] },
    { title: 'num_blocks = 3',
      text: '下面几个是 @property：不存，每次读到时现算。num_blocks 是这条序列要占几个 KV 块：767 个按每块 256 个向上取整，(767 + 256 − 1) // 256 = 3。第一次有人读它，是引擎第 1 步 BlockManager 判断能不能给 A 分块的时候（block_manager.py:61）。',
      code: ['nanovllm/engine/sequence.py', 55, 57],
      view: V_CALC,
      state: { ...S1, read: ['n'], calc: { in: ['num_tokens = 767', 'block_size = 256（类上的）'], op: ['@property num_blocks', '(767 + 256 − 1) // 256'], out: ['3 块'] } },
      notes: [
        { at: vAt('n'), title: '读 num_tokens', text: '橙色套环 = 这一步读的格子。' },
        { at: cAt(COUT), title: '向上取整', text: '两块装 512 个不够，第 3 块只装 255 个。' },
      ] },
    { title: '最后一块装几个：255',
      text: 'last_block_num_tokens = num_tokens − (num_blocks − 1) × 256 = 767 − 512 = 255：最后一块装了 255 个，还差 1 个满。decode 打包时要拿它算新 token 的 K/V 写进最后一块的哪一格（model_runner.py:181），第 3 步会再见到。',
      code: ['nanovllm/engine/sequence.py', 59, 61],
      view: V_CALC,
      state: { ...S1, read: ['n'], calc: { in: ['num_tokens = 767', 'num_blocks = 3'], op: ['@property last_block_num_tokens', '767 − (3 − 1) × 256'], out: ['255 个'] } },
      notes: [
        { at: cAt(CIN), title: '又读了一次 num_blocks', text: 'property 互相调用：每读一次就现算一次。' },
        { at: cAt(COUT), title: '差 1 个满', text: '第 2 步追加的 A#1 正好填满它。' },
      ] },
    { title: 'block(0)：第 0 段',
      text: 'block(i) 返回第 i 段 token 的切片：token_ids[i×256 : (i+1)×256]。block(0) 就是 s0…s255。上面一排括条是三段的范围：block(0)、block(1) 各 256 个，block(2) 只有 a0…a254 这 255 个。BlockManager 拿这些切片算前缀哈希、核对块里的内容（block_manager.py:63-66, 116）。',
      code: ['nanovllm/engine/sequence.py', 63, 65],
      view: V_CARD,
      state: { ...S1, brk: true, brkHot: 0, pieceRing: [0], calc: { in: ['token_ids（767 个）', 'i = 0'], op: ['block(0)', 'token_ids[0 : 256]'], out: ['s0…s255（256 个）'] } },
      notes: [
        { at: pcAt('A', 3, 0), title: '切出来的就是这一段', text: '橙色套环 = 这一步读的。' },
        { at: brAt('A', 3, 2), title: 'block(2) 只有 255 个', text: '个数就是上一步算的 last_block_num_tokens。' },
      ] },
    { title: '分块：块表 [0,1,2]',
      text: '引擎第 1 步，调度器排 A 之前先给它分块（scheduler.py:45）。BlockManager.allocate 按 num_blocks = 3 一次给足 3 块：从空闲队列依次取出 0、1、2，追加进 block_table。每个号就摆在它那一段的正上方：第 i 段的 K/V 存在 block_table[i] 号块里。没有命中前缀缓存，所以 num_cached_tokens = 0 × 256，还是 0。分块的细节在 BlockManager 场景里演。',
      code: ['nanovllm/engine/block_manager.py', 90, 92],
      view: V_CARD,
      state: { ...S1B, hot: ['nc'], btHot: [0, 1, 2], fn: fn1('allocate(A, 0)', '调度') },
      notes: [
        { at: btAt('A', 3, 2), title: '第 2 段 → 块 2', text: '按全长 767 一次分 3 块，不是按这一步要算的 512 个。' },
        { at: vAt('nc'), title: '写了一遍 0', text: 'allocate 最后一行：命中 0 块 × 256。' },
      ] },
    { title: '这一步只排 512 个',
      text: '要算的是 767 − 0 = 767 个，这一步的预算只剩 512（演示参数，默认 16384）；A 是这一批第一条，允许切块，于是 num_scheduled_tokens = min(767, 512) = 512。接着比：已缓存 0 + 这一步 512 ≠ 767，算完这一步也还差 255 个，所以 status 不改，A 留在等待队列排头。',
      code: ['nanovllm/engine/scheduler.py', 46, 52],
      view: V_CALC,
      state: { ...S1B, v: V512, hot: ['ns'], read: ['nc', 'n'], fn: fn1('schedule()', 'prefill'), calc: { in: ['要算 767 − 0 = 767', '预算还剩 512'], op: ['min(767, 512) = 512', '再比 0 + 512 对 767'], out: ['不等 → 不改 status', '仍是 WAITING'] } },
      notes: [
        { at: vAt('ns'), title: '这一步算 512 个', text: 's0…s511。剩下 a0…a254 留到第 2 步。' },
        { at: cAt(COUT), title: '比较结果', text: '只有一步之内能算完，才转 RUNNING（第 48-51 行）。' },
        { at: vAt('st'), title: '没动', text: '还是 WAITING。' },
      ] },
    { title: '派活：prefill 带整段',
      text: '调度完，LLMEngine.step 调 call("run", [A], True)（llm_engine.py:52）。两卡时 rank 0 先把这条命令 pickle 进共享内存。pickle 一个 Sequence 调的是它的 __getstate__：只打包 6 样——四个计数、块表，最后一样 last_state。A 的 is_prefill 是 True，last_state 就是整段 token_ids，767 个全带上。seq_id、status、is_prefill 不打包；是不是 prefill 作为 run 的参数另传。',
      code: ['nanovllm/engine/sequence.py', 72, 74],
      view: V_PK,
      state: { ...S1B, v: V512, fn: fn1('call("run", [A], True)', '派活'), pk: { ...PRE, hot: 1, dec: ['is_prefill 是 True', '→ last_state', '= 整段 token_ids'] }, blue: 'lie' },
      notes: [
        { at: at(6.0, -2.02, 0.2), title: '取哪一样', text: 'last_token if not is_prefill else token_ids（第 73 行）。' },
        { at: slAt(5), title: '[5] = 整段 767 个', text: '6 元组按行对着来源：[0] 是 num_tokens … [4] 是 block_table。' },
        { at: at(12.8, -4.78, 0.35), title: 'rank 1 在睡', text: '躺着 = 在 event.wait() 上等；rank 0 写完置位 event 才醒（model_runner.py:70, 82-83）。' },
      ] },
    { title: 'rank 1：整段都在',
      text: 'rank 1 醒来，读出数据反序列化（model_runner.py:70-72）。还原对象时不调 __init__，调 __setstate__：按顺序拆回 6 样；last_state 是列表，就当 token_ids，last_token 取它最后一个 a254。没被赋值的 seq_id、status、is_prefill 在副本上不存在。最右一栏是 rank 1 跑 run 时读了哪几样：prefill 要从 token_ids 里切出这一步的 s0…s511 当输入（model_runner.py:139-144），所以必须带整段。',
      code: ['nanovllm/engine/sequence.py', 76, 80],
      view: V_R1W,
      state: { ...S1B, v: V512, fn: fn1('run([A], True)', '两个进程各跑一份'), pk: PRE, r1: R1PRE, hot1: 1, blue: 'up',
        use: { n: null, np: null, nc: '从位置 0 起', ns: '切 512 个', bt: '写进槽 0…511', tok: '输入 s0…s511', last: null } },
      notes: [
        { at: v1At('id'), title: '没有这几样', text: '__init__ 没跑过，副本上没有 seq_id、status、is_prefill 这几个属性。' },
        { at: uAt('tok'), title: 'prefill 要整段', text: 'seq[start:end] 从 token_ids 里切出这一步的 512 个（model_runner.py:143）。' },
        { at: uAt('bt'), title: '槽号', text: '块号 × 256 + 块内位置：K/V 写进块 0、1（model_runner.py:151-161）。' },
      ] },
    { title: '记账：已缓存 512',
      text: '两张卡算完这 512 个、rank 0 采样出一个 token 后，调度器记账（第 83 行先登记哈希，在 BlockManager 场景里演）：num_cached_tokens += 512，这 512 个的 K/V 已经在块 0、1 里；num_scheduled_tokens 归 0。再比：这一批是 prefill，已缓存 512 < 767，提示词还没算完，采出的 token 不算数，continue，不追加。',
      code: ['nanovllm/engine/scheduler.py', 84, 87],
      view: V_CALC,
      state: { ...S1B, v: V1D, hot: ['nc', 'ns'], fn: fn1('postprocess', '算完后记账'), vr: ['这一批是 prefill', '且 512 < 767', '→ continue，token 扔掉'] },
      notes: [
        { at: vAt('nc'), title: '0 → 512', text: 'num_cached_tokens += num_scheduled_tokens。' },
        { at: cAt(COP), title: '比较结果', text: '这里的 is_prefill 是这一批的参数，不是 A 的字段。' },
      ] },
    { title: '第 2 步：255 个算得完',
      text: '引擎第 2 步，A 还在等待队列排头。它已经有块表，不再分块，要算的是 num_tokens − num_cached_tokens = 767 − 512 = 255 个；预算 512 够，num_scheduled_tokens = 255。接着比：已缓存 512 + 这一步 255 = 767，正好是全长，这一步算完提示词就齐了，于是 status 改成 RUNNING，A 从等待队列挪进运行队列。同一步里 B、C 也排上了，它们的账不在这张台面上。',
      code: ['nanovllm/engine/scheduler.py', 40, 51],
      view: V_CALC,
      state: { ...S1B, v: V2R, hot: ['ns', 'st'], read: ['n', 'nc'], fn: fn2('schedule()', 'prefill'), calc: { in: ['已有块表：不再分块', '要算 767 − 512 = 255'], op: ['min(255, 预算 512) = 255', '再比 512 + 255 对 767'], out: ['相等 → RUNNING', '挪进运行队列'] } },
      notes: [
        { at: vAt('ns'), title: '255 个', text: 'a0…a254，位置从 512 接着算。' },
        { at: vAt('st'), title: 'WAITING → RUNNING', text: '以后每一步 decode 都从运行队列里取它。' },
        { at: cAt(COUT), title: '比较结果', text: '和第 1 步那次比较对照：那时 0 + 512 ≠ 767。' },
      ] },
    { title: '记账：A#1 进账',
      text: '第 2 步算完记账：num_cached_tokens = 512 + 255 = 767，num_scheduled_tokens 归 0。这回 767 不小于 767，不再 continue，调 append_token(A#1)（sequence.py:67-70）：token_ids 追加 A#1，last_token 换成 A#1，num_tokens 加 1 成 768。A#1 落在第 2 段最后一格，block(2) 正好 256 个。',
      code: ['nanovllm/engine/scheduler.py', 84, 88],
      view: V_CARD,
      state: { ...S1B, v: V768, pieces: 4, hot: ['nc', 'ns', 'n', 'last'], pieceHot: [3], brkHot: 2, fn: fn2('postprocess', '算完后记账') },
      notes: [
        { at: pcAt('A', 4, 3), title: '追加 A#1', text: '第 2 步采样出的 token。' },
        { at: vAt('nc'), title: '已缓存 767，总共 768', text: 'A#1 自己的 K/V 还没算：第 3 步把它当输入，算完写进块 2 最后一格。' },
        { at: brAt('A', 4, 2), title: 'block(2) 满了', text: 'a0…a254 加 A#1，共 256 个。' },
      ] },
    { title: '已生成：1 个',
      text: '记账接着判断结束（scheduler.py:89）：采到 eos，或已生成的个数到了 max_tokens。已生成的个数是现算的：num_completion_tokens = num_tokens − num_prompt_tokens = 768 − 767 = 1，离 A 的 max_tokens 256 还远，A 接着跑。',
      code: ['nanovllm/engine/sequence.py', 43, 45],
      view: V_CALC,
      state: { ...S1B, v: V768, pieces: 4, read: ['n', 'np'], fn: fn2('postprocess', '判断结束'), calc: { in: ['num_tokens = 768', 'num_prompt_tokens = 767'], op: ['@property num_completion_tokens', '768 − 767'], out: ['1；对 max_tokens 256', '→ 没结束'] } },
      notes: [
        { at: vAt('np'), title: '分界线', text: '提示词个数不变，生成的个数就是两者之差。' },
        { at: cAt(COUT), title: '比较结果', text: 'A 要生成满 256 个，第 258 步才结束。' },
      ] },
    { title: '第 3 步：decode',
      text: '引擎第 3 步，等待队列空了，进 decode：从运行队列取出 A，先问 can_append：768 % 256 = 0，新 token 不在新一段的开头，不用新块。于是 num_scheduled_tokens = 1、is_prefill 置 False，may_append 什么也不做。',
      code: ['nanovllm/engine/scheduler.py', 66, 69],
      view: V_CALC,
      state: { ...S1B, v: V3, pieces: 4, hot: ['ns', 'pf'], fn: fn3('schedule()', 'decode'), vr: ['768 % 256 = 0', '→ 不用新块'] },
      notes: [
        { at: vAt('pf'), title: 'True → False', text: '从这一步起 A 是 decode：每步只算 1 个 token。' },
        { at: cAt(COP), title: '比较结果', text: '余数是 1 才要新块：说明最后一个 token 是新一段的第一个（block_manager.py:103-108）。' },
      ] },
    { title: '派活：只带 A#1',
      text: '这回 is_prefill 是 False，__getstate__ 的 last_state 取 last_token：768 个 token 一个不带，只带 A#1。打包出去的就是 (768, 767, 767, 1, [0, 1, 2], A#1)。B、C 同样各只带一个 token。',
      code: ['nanovllm/engine/sequence.py', 72, 74],
      view: V_PK,
      state: { ...S1B, v: V3, pieces: 4, fn: fn3('call("run", [A, B, C], False)', '派活'), pk: { ...DEC, hot: 1, dec: ['is_prefill 是 False', '→ last_state', '= last_token'] }, blue: 'lie' },
      notes: [
        { at: slAt(5), title: '[5] 只有 A#1', text: '对比第 1 步：那时这一格是整段 767 个。' },
        { at: slAt(2), title: '[2] 已缓存 767', text: '前 767 个的 K/V 已经在两张卡的块 0、1、2 里。' },
      ] },
    { title: 'rank 1：列表是空的',
      text: 'rank 1 还原：last_state 不是列表，走 else——token_ids 设成空列表，last_token = A#1。num_tokens 照样是 768：长度靠这个计数记着，len(seq) 返回的就是它（sequence.py:33-34），不数列表。所以 rank 1 上 A 的副本说自己有 768 个 token，手里却一个都没有。',
      code: ['nanovllm/engine/sequence.py', 76, 83],
      view: V_R1W,
      state: { ...S1B, v: V3, pieces: 4, fn: fn3('run([A, B, C], False)', '两个进程各跑一份'), pk: DEC, r1: R1DEC, hot1: 1, blue: 'up' },
      notes: [
        { at: v1At('tok'), title: 'token_ids = []', text: '第 82 行。' },
        { at: v1At('last'), title: 'last_token = A#1', text: '第 83 行：这一步要算的就是它。' },
        { at: v1At('n'), title: '长度还在', text: '768 来自元组的 [0]。' },
      ] },
    { title: 'rank 1 只用这几样',
      text: 'decode 打包（prepare_decode）每条序列只读三样：last_token 当这一步的输入；len(seq) 即 num_tokens，给出位置 767 和注意力要看的长度 768；块表和 last_block_num_tokens 算出 A#1 的 K/V 写进哪个槽：2 × 256 + 256 − 1 = 767。前面 767 个 token 的 K/V 早在两张卡的块里，注意力按块表去读，用不着 token 本身。temperature 也不在副本上：只有 rank 0 采样（model_runner.py:216-218）。',
      code: ['nanovllm/engine/model_runner.py', 177, 181],
      view: V_R1,
      state: { ...S1B, v: V3, pieces: 4, fn: fn3('run([A, B, C], False)', '两个进程各跑一份'), r1: R1DEC, read1: ['n', 'bt', 'last'], blue: 'up', use: USE_DEC },
      notes: [
        { at: uAt('last'), title: '输入就是 A#1', text: '第 178 行。' },
        { at: uAt('bt'), title: '槽 767', text: '块表最后一个号 2 × 256 + 最后一块的个数 256 − 1（第 181 行）。' },
        { at: uAt('tok'), title: 'token_ids 不读', text: '空列表不碍事。' },
      ] },
    { title: '假设：decode 也带整段',
      text: '假设（源码不是这样）：decode 时也把整段 token_ids 打包。rank 1 照样一个都不读，白送。pickle 一个 token 号约 4 字节（实测），A 一条约 3 KB；一批 256 条、每条 1024 个 token 就约 1 MiB，正好是共享内存的大小（model_runner.py:43），而 decode 每一步都要发一次。源码没写为什么瘦身。【推断】只带一个 token，decode 的消息就不随序列变长而变大。prefill 照样带整段，源码也不检查长度。',
      code: ['nanovllm/engine/sequence.py', 72, 74],
      view: V(3.95, -6.2, 18.5, 6.1),
      state: { ...S1B, v: V3, pieces: 4, pk: { ...DEC, last: ['整段 768 个', '约 3 KB'], ghostLast: 1 }, banner: 'hypo', r1: R1DEC, blue: 'up', use: USE_DEC },
      notes: [
        { at: slAt(5), title: '多送 768 个', text: '虚线 = 假设，源码里这一格只有 A#1。' },
        { at: uAt('tok'), title: '还是不读', text: 'rank 1 的 decode 只读最后一个 token。' },
      ] },
    { title: '第 3 步后：要第 4 段',
      text: '跳到第 3 步记账之后：已缓存 768，追加 A#2，A 有 769 个 token。A#2 是第 4 段的第一个，num_blocks 现算成 (769 + 255) // 256 = 4，可块表只有 3 格——第 4 段还没有块（虚线问号）。序列的块数是现算的，块表要等下一次调度才补。',
      code: ['nanovllm/engine/sequence.py', 55, 57],
      view: V_CARD,
      state: { ...S1B, v: V769, pieces: 5, hot: ['nc', 'n', 'last'], pieceHot: [4], brkHot: 3, btGhost: 3, fn: fn3('postprocess', '算完后记账'),
        calc: { in: ['num_tokens = 769'], op: ['@property num_blocks', '(769 + 255) // 256'], out: ['4 块；块表只有 3 格'] } },
      notes: [
        { at: pcAt('A', 5, 4), title: 'A#2 开了新一段', text: '位置 768 = 3 × 256，第 4 段的第 0 个。' },
        { at: btAt('A', 5, 3), title: '还没有块', text: '虚线边 = 还不存在。' },
      ] },
    { title: '第 4 步：补上块 4',
      text: '引擎第 4 步，调度器先问 can_append(A)：769 % 256 = 1，要一块新的；空闲队列是空的，于是抢占运行队列队尾的 C，C 的块 4 还回来（scheduler.py:60-62）。再问一次就行了，走 else：num_scheduled_tokens = 1，may_append 把块 4 接到块表后面（block_manager.py:106-108），块表成了 [0, 1, 2, 4]。',
      code: ['nanovllm/engine/scheduler.py', 66, 69],
      view: V_CARD,
      state: { ...S1B, v: V4, pieces: 5, bt: [0, 1, 2, 4], hot: ['ns'], btHot: [3], fn: fn4('schedule()', 'decode'), vr: ['769 % 256 = 1 → 要新块', '空闲 0 块 → 先抢占 C', '再问：拿到块 4'] },
      notes: [
        { at: btAt('A', 5, 3), title: '第 4 段 → 块 4', text: '块 4 原来是 C 的，C 被抢占才空出来。' },
        { at: cAt(COP), title: '比较结果', text: 'C 怎么被抢占，最后三步换成 C 来看。' },
      ] },
    { title: '第 4 步记账：770 个',
      text: '算完记账：已缓存 768 + 1 = 769，num_scheduled_tokens 归 0，追加 A#3，A 有 770 个 token；第 4 段（存在块 4）现在是 A#2、A#3。之后 A 每一步就这样加 1，直到第 258 步生成满 256 个、共 1023 个时结束。',
      code: ['nanovllm/engine/scheduler.py', 84, 88],
      view: V_CARD,
      state: { ...S1B, v: V770, pieces: 6, bt: [0, 1, 2, 4], hot: ['nc', 'ns', 'n', 'last'], pieceHot: [5], fn: fn4('postprocess', '算完后记账') },
      notes: [
        { at: pcAt('A', 6, 5), title: '追加 A#3', text: '767 → 768 → 769 → 770：每步 decode 加 1。' },
        { at: vAt('nc'), title: '已缓存 769', text: '总是比 num_tokens 少 1：最新的那个要下一步才算。' },
      ] },
    { title: '换例子：抢占前的 C',
      text: '换一条序列看：同一个第 4 步，A 要不到块，调度器抢占运行队列队尾的 C。这是 C 被抢占前的账：seq_id 3；12 个 token = 10 个提示词 c0…c9 + 已生成的 C#1、C#2；已缓存 11（C#2 的 K/V 还没算）；块表 [4]，12 个 token 都在块 4 里。',
      code: ['nanovllm/engine/scheduler.py', 58, 62],
      view: V(-12, -6.1, 3.95, 6.0),
      state: { ...SC, v: C0, bt: [4], banner: 'C', fn: fn4('schedule()', '抢占') },
      notes: [
        { at: vAt('id'), title: 'C 是 3 号', text: '建对象时从 counter 领的号，一直不变。' },
        { at: btAt('C', 3, 0), title: '块表 [4]', text: '马上要被拿走。' },
        { at: vAt('nc'), title: '已缓存 11', text: '12 个里前 11 个的 K/V 在块 4 里。' },
      ] },
    { title: '抢占：块表清空',
      text: 'preempt 改两个字段：status 回到 WAITING，is_prefill 回到 True（下次得重新 prefill）。再调 deallocate：块 4 还回空闲队列，然后 num_cached_tokens 归 0、block_table 清空（block_manager.py:100-101）。最后 C 插回等待队列最前面。token_ids、num_tokens、num_prompt_tokens 一个都没动。',
      code: ['nanovllm/engine/scheduler.py', 75, 79],
      view: V_CARD,
      state: { ...SC, v: { ...C0, st: 'WAITING', pf: 'True', nc: 0 }, bt: [], hot: ['st', 'pf', 'nc', 'bt'], fn: fn4('preempt(C)', '抢占') },
      notes: [
        { at: vAt('bt'), title: '块表空了', text: '块 4 马上给了 A。' },
        { at: vAt('nc'), title: '已缓存归 0', text: '块没了，里面的 K/V 不再算 C 的。' },
        { at: pcAt('C', 3, 2), title: 'token 都在', text: '12 个一个不少。' },
      ] },
    { title: 'token 一个不丢',
      text: '被抢占丢的是 K/V 的位置，不是 token：已生成的 C#1、C#2 还在 token_ids 里，num_prompt_tokens 还是 10，completion_token_ids = token_ids[10:] 照样是 [C#1, C#2]。第 5 步 C 重新 prefill：块表为空，调度器重新问 can_allocate，12 个 token 全部重算，C#1、C#2 也一起当输入（scheduler.py:35-39）。',
      code: ['nanovllm/engine/sequence.py', 47, 53],
      view: V_CARD,
      state: { ...SC, v: { ...C0, st: 'WAITING', pf: 'True', nc: 0 }, bt: [], read: ['np'], pieceRing: [1, 2], calc: { in: ['token_ids（12 个）', 'num_prompt_tokens = 10'], op: ['@property completion_token_ids', 'token_ids[10 :]'], out: ['[C#1, C#2]'] } },
      notes: [
        { at: pcAt('C', 3, 1), title: '已生成的两个', text: '橙色套环 = 这一步读的。' },
        { at: cAt(COUT), title: '结果', text: 'C 结束时交回的也是这一段（llm_engine.py:54）。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: 'Sequence：一条请求的账本',
    intro: '这是 rank 0 上一条请求的账本（Sequence 对象），和派活时发给 rank 1 的那份瘦身副本。数据是全局示例：A 有 767 个 token（系统提示 s0…s511 + 问题 a0…a254），max_tokens 256；演示参数让一步最多算 512 个 token，A 的提示词分两步算完。先跟着 A 走引擎第 0–4 步，看各个计数怎么变（767 → 768 → 769 → 770）、派活时怎么打包；最后换成被抢占的 C，看账本剩下什么。本场景的约定：行与行对齐，同一行是同一个字段；每段 256 个 token 画成一样长，生成的 token 一个一格（不按比例）。',
    steps, set,
  };
}
