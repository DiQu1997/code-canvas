// projects/sglang/models/qwen3.js —— Qwen3 · 28 层解码层 + RadixAttention + FA3（板 S，GPU 上跑的那段模型）
//
// 比喻：后面一摞 28 片一样的楼板（28 层），中间有一片颜色浅（"其中一层"）；那一层被剖开摆在前面：
// 一块注意力台，正面开两个口——左口"① 写槽"往前送出一列槽号牌（out_cache_loc），
// 右口"② 按表读槽"往前伸出两条格带（page_table 的一行一条，亮几格 = 这一行读几格）。先写后读。
//
// 部件 → 源码（python/sglang/srt/ 下）
//   28 片楼板            self.layers：28 个 Qwen3DecoderLayer，一层的输出喂下一层（models/qwen3.py:756-764；
//                       层数来自 config.num_hidden_layers，models/qwen2.py:397-398；28 是 Qwen3-0.6B 的 config【外部】）
//   浅色那一片 = 前面的剖面  每层都有一个 RadixAttention（models/qwen3.py:274-281），前向里调它（:532）
//   注意力台              RadixAttention → FA3 后端 forward_extend / forward_decode（layers/radix_attention.py:156-310）
//   ① 写口 + 槽号牌列      先 store：把这次新 token 的 K、V 写进 out_cache_loc 指的槽（KVWriteLoc.loc = out_cache_loc，
//                       mem_cache/memory_pool.py:2060-2061；prefill layers/attention/flashattention_backend.py:2054-2067、
//                       decode :2801-2811）
//   ② 读口 + 两条格带      再按 page_table 读：page_table = req_to_token[req_pool_indices, :max_seq_len_k]，一条请求一行
//                       （flashattention_backend.py:1646-1648），交给 flash_attn_with_kvcache（prefill :2463、decode :3035-3040），
//                       每行读 cache_seqlens 格（:1640）。格带最多 17 格（req_to_token 只画前 17 列，story.md 第 5 节）
//
// 状态 { on, write: 槽号[], readRows: 行号[], readLen: 每行读几格 }，缺省 { on: true, write: [], readRows: [], readLen: 0 }
//   readLen 0       没在跑：两个口都暗，槽号牌收起，格带全是空格
//   write           每个槽号一块蓝牌从写口排出去；4 个以内逐块印号，多于 4 个且连续时整列印一个范围（如"槽 1–10"）
//   readRows/readLen 每行一条格带，前 readLen 格亮起；格带前头印"行 4 × 11 格"（两行时"行 3、4 × 10 格"）。
//                   每行末尾 write.length ÷ 行数 格是深蓝 = 这次刚写进去又马上读到的（先写后读），前面浅蓝 = 早先写好的历史
//                   （BC·P 的前 8 格就是 A 当初写的槽 1–8；"是谁写的"这块零件不知道，看 r2t / kvbuf）
//   on: false       还没建：整体半透明 + 虚线轮廓，名字仍在
export const demo = [
  { write: [], readRows: [], readLen: 0 },
  { write: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], readRows: [4], readLen: 10 },
  { write: [11], readRows: [4], readLen: 11 },
  { write: [18, 19, 20, 21], readRows: [3, 4], readLen: 10 },
  { write: [32, 11], readRows: [3, 4], readLen: 16 },
  { on: false },
];

const PAPER = '#fffaf0', GREY = '#ced4da';
const LAYERS = 28, WMAX = 10, RCOLS = 17;

export default function qwen3(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const HOT = threads.sched;
  const put = (obj, x, y, z) => { group.add(K.at(obj, x, y, z)); return obj; };
  const slab = (x0, x1, y, h, z0, z1, col, r = 0.04, o) => put(K.box(x1 - x0, h, z1 - z0, col, r, o), (x0 + x1) / 2, y, (z0 + z1) / 2);

  const baseCol = K.shade(color, 0.55), MID = K.shade(color, 1.3), PALE = K.shade(color, 1.75), DARK = K.shade(color, 0.45);
  const X0 = -w / 2 + 0.12, X1 = w / 2 - 0.12, Z0 = -d / 2 + 0.12, Z1 = d / 2 - 0.1;

  // ── 底座 ──
  const BASE = 0.1;
  put(K.box(w, BASE, d, baseCol, 0.14), 0, 0, 0);

  // ── 后面：28 片楼板，片与片之间留缝；第 14 片是浅色，并向前探出一截（= 前面剖开的那一层） ──
  const SZ1 = -1.98, P = 0.04, PT = 0.024, CUT = 13;
  slab(X0, X0 + 0.16, BASE, LAYERS * P, Z0, SZ1, DARK, 0.03);              // 左侧的脊（只为把楼板撑住）
  for (let i = 0; i < LAYERS; i++) {
    const cut = i === CUT;
    slab(X0, X1, BASE + i * P + (P - PT), PT, Z0, cut ? SZ1 + 0.26 : SZ1, cut ? PALE : (i % 2 ? MID : color), 0.05);
  }
  const STOP = BASE + LAYERS * P;
  slab(X0, X1, STOP, 0.04, Z0, SZ1, color, 0.06);
  const NAME_Y = STOP + 0.04 + 0.012;
  if (label) put(K.silk(label, X1 - X0 - 0.2, SZ1 - Z0 - 0.3, { sub, ink: K.inkOn(color) }), 0, NAME_Y, (Z0 + SZ1) / 2);

  // ── 前面：剖开的一层（浅色台面） ──
  const PZ0 = -1.7, PY = BASE + 0.06;
  slab(X0, X1, BASE, 0.06, PZ0, Z1, PALE, 0.06);

  // 注意力台：后半印名字，前半印两个口的名字
  const CZ0 = -1.62, CZ1 = -0.12, CH = 0.3, CY = PY + CH;
  slab(X0 + 0.02, X1 - 0.02, PY, CH, CZ0, CZ1, color, 0.06);
  put(K.silk('RadixAttention · FA3', X1 - X0 - 0.3, 0.48, { ink: K.inkOn(color) }), 0, CY + 0.012, CZ0 + 0.3);

  // 两个口的 x 范围
  const WX = [X0 + 0.05, -0.45], RX = [-0.25, X1 - 0.05];
  const LZ = (CZ0 + 0.6 + CZ1) / 2, LD = CZ1 - CZ0 - 0.62;
  put(K.silk('① 写槽', WX[1] - WX[0], LD, { sub: 'out_cache_loc', ink: K.inkOn(color) }), (WX[0] + WX[1]) / 2, CY + 0.012, LZ);
  put(K.silk('② 按表读槽', RX[1] - RX[0], LD, { sub: 'page_table', ink: K.inkOn(color) }), (RX[0] + RX[1]) / 2, CY + 0.012, LZ);

  // 口：台子正面两块浅灰的框，框里一块"口"，平时暗，跑的时候亮
  const mouths = [];
  for (const [a, b] of [WX, RX]) {
    slab(a + 0.05, b - 0.05, PY, 0.26, CZ1, CZ1 + 0.1, GREY, 0.03);
    mouths.push(slab(a + 0.16, b - 0.16, PY + 0.05, 0.16, CZ1 + 0.08, CZ1 + 0.13, DARK, 0.02));
  }

  // 两条托槽
  const TZ0 = 0.1, TZ1 = 3.15, TY = PY + 0.03;
  slab(WX[0] + 0.05, WX[1] - 0.05, PY, 0.03, TZ0 - 0.05, TZ1 + 0.05, GREY, 0.04);
  slab(RX[0] + 0.05, RX[1] - 0.05, PY, 0.03, TZ0 - 0.05, TZ1 + 0.05, GREY, 0.04);

  // ① 写：最多 10 块槽号牌。4 块以内排成大牌（印得下号），多了排成 10 格的细牌
  const WCX = (WX[0] + WX[1]) / 2, WCW = WX[1] - WX[0] - 0.24, CHIP_H = 0.07;
  const pitch = (n) => (TZ1 - TZ0) / (n > 4 ? WMAX : 4);
  const wz = (i, n) => TZ0 + pitch(n) * (i + 0.5);
  const wcells = [];
  for (let i = 0; i < WMAX; i++) {
    const chip = put(K.box(WCW, CHIP_H, 1, HOT, 0.03), WCX, TY, wz(i, 1));
    wcells.push({ chip, s: 0, z: wz(i, 1), dz: pitch(1) * 0.8 });
  }

  // ② 读：两条格带，每条 17 格
  const rp = (TZ1 - TZ0) / RCOLS, SW = (RX[1] - RX[0] - 0.3) / 2;
  const sx = (j) => RX[0] + 0.15 + SW * (j + 0.5);
  const rz = (i) => TZ0 + rp * (i + 0.5);
  const strips = [0, 1].map((j) => {
    const cells = [];
    for (let i = 0; i < RCOLS; i++) {
      const m = slab(sx(j) - SW / 2 + 0.06, sx(j) + SW / 2 - 0.06, TY, 0.04, rz(i) - rp * 0.38, rz(i) + rp * 0.38, PAPER, 0.02);
      cells.push({ m, cur: new T.Color(PAPER) });
    }
    return cells;
  });

  // 字（按需生成、缓存）：读口前头的"行 × 格"、写牌上的号或范围
  const FZ = (TZ1 + 0.1 + Z1) / 2, FD = Z1 - TZ1 - 0.16;
  const cache = new Map();
  const silkAt = (key, make) => { if (!cache.has(key)) { const m = make(); m.visible = false; cache.set(key, m); } return cache.get(key); };
  const readTag = (t) => silkAt('r:' + t, () => put(K.silk(t, RX[1] - RX[0] - 0.05, FD, { ink: K.INK }), (RX[0] + RX[1]) / 2, PY + 0.012, FZ));
  const rangeTag = (t, n) => silkAt('g:' + t + n, () => put(K.silk(t, WCW - 0.1, pitch(WMAX) * n - 0.12, { ink: '#ffffff', rot: true }),
    WCX, TY + CHIP_H + 0.014, TZ0 + pitch(WMAX) * n / 2));
  const numTag = (i, v) => silkAt('n:' + i + ':' + v, () => put(K.silk(String(v), WCW - 0.1, pitch(1) * 0.7, { ink: '#ffffff' }),
    WCX, TY + CHIP_H + 0.014, wz(i, 1)));

  // ── 还没建：虚线轮廓 ──
  const HMAX = NAME_Y;
  const outline = new T.LineSegments(new T.EdgesGeometry(K.rbox(w - 0.04, HMAX, d - 0.04, 0.12), 40),
    new T.LineDashedMaterial({ color: K.shade(color, 0.45), dashSize: 0.14, gapSize: 0.09 }));
  outline.computeLineDistances();
  put(outline, 0, 0, 0);
  const bodies = [];
  group.traverse((o) => { if (o.isMesh && o.material.isMeshLambertMaterial) bodies.push(o); });

  // ── 状态 ──
  const tmp = new T.Color(), cPaper = new T.Color(PAPER), cHot = new T.Color(HOT), cOld = new T.Color(K.shade(HOT, 1.55));
  const showChip = (c, s) => { c.s = s; c.chip.visible = s > 0.001; c.chip.scale.set(1, Math.max(s, 0.001), Math.max(s * c.dz, 0.001)); c.chip.position.z = c.z; };
  let gen = 0;
  function set(state, animate) {
    const st = state || {}, g = ++gen;
    const on = st.on !== false;
    const write = (st.write || []).slice(0, WMAX), rows = (st.readRows || []).slice(0, 2);
    const len = Math.min(RCOLS, st.readLen || 0), run = on && len > 0;

    // 在不在
    outline.visible = !on;
    for (const m of bodies) {
      m.material.transparent = !on; m.material.opacity = on ? 1 : 0.35; m.material.depthWrite = on;
      for (const ch of m.children) if (ch.isLineSegments) ch.visible = on;
    }

    // 字：先全部收起，再按状态亮
    for (const m of cache.values()) m.visible = false;
    const wOn = run ? write : [];
    const consecutive = wOn.every((v, i) => i === 0 || v === wOn[i - 1] + 1);
    if (wOn.length > 4 && consecutive) rangeTag('槽 ' + wOn[0] + '–' + wOn[wOn.length - 1], wOn.length).visible = true;
    else wOn.forEach((v, i) => { numTag(i, v).visible = true; });
    if (run && rows.length) readTag('行 ' + rows.join('、') + ' × ' + len + ' 格').visible = true;

    // 目标
    const chipTo = wcells.map((_, i) => (i < wOn.length ? 1 : 0)), chipFrom = wcells.map((c) => c.s);
    wcells.forEach((c, i) => { c.z = wz(i, wOn.length); c.dz = pitch(wOn.length) * 0.8; });
    const fresh = rows.length ? Math.round(wOn.length / rows.length) : 0;   // 每行末尾几格是这一次刚写的（先写后读）
    const cellTo = strips.map((cells, j) => cells.map((_, i) =>
      (!run || j >= rows.length || i >= len ? cPaper : i >= len - fresh ? cHot : cOld)));
    const cellFrom = strips.map((cells) => cells.map((c) => c.cur.clone()));
    for (const m of mouths) K.paint(m, run ? HOT : DARK);
    const apply = (k) => {
      wcells.forEach((c, i) => showChip(c, chipFrom[i] + (chipTo[i] - chipFrom[i]) * k));
      strips.forEach((cells, j) => cells.forEach((c, i) => { c.cur.copy(cellFrom[j][i]).lerp(cellTo[j][i], k); K.paint(c.m, tmp.copy(c.cur)); }));
    };
    if (animate) K.tween(450, (k) => { if (g === gen) apply(k); });
    else apply(1);
  }
  set({}, false);

  // ── 图例 ──
  const legend = [
    { at: [X1 - 0.3, BASE + CUT * P, (Z0 + SZ1) / 2], title: '28 层一个样',
      text: '同一种解码层叠 28 层【外部】，上一层的输出直接喂给下一层。',
      ref: ['python/sglang/srt/models/qwen3.py', 756, 764] },
    { at: [WCX, TY + CHIP_H, wz(1, 1)], title: '先写槽',
      text: '每层把新 token 的 K/V 写进调度器给的槽 out_cache_loc。',
      ref: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2801, 2811] },
    { at: [sx(0), TY + 0.04, rz(9)], title: '再按表读槽',
      text: '再按 page_table（req_to_token 这几行）的槽号读 K/V。',
      ref: ['python/sglang/srt/layers/attention/flashattention_backend.py', 1646, 1648] },
    { at: [sx(1), TY + 0.04, rz(3)], title: '借来的历史',
      text: '借前缀的请求，表里前几格是别人当初写的槽，照样读，不拷贝。',
      ref: ['python/sglang/srt/layers/attention/flashattention_backend.py', 3035, 3040] },
  ];

  return { group, top: PY, stand: [(WX[0] + WX[1]) / 2, (TZ1 + Z1) / 2 + 0.05], set, legend };
}
