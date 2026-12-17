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
