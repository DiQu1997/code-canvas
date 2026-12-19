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

// ───────────────────────── 进入内部：一个 decode token 过一层——K/V 写进哪个槽、历史 K/V 按哪张表从哪些槽读 ─────────────────────────
// ───────────────────────── 进入内部：一个 decode token 过一层——K/V 写进哪个槽、历史 K/V 按哪张表从哪些槽读 ─────────────────────────
//
// 画面：
//   左列（x < -4）：这一层里张量的形状，从后往前一行一个阶段（input_ids / positions → hidden → qkv → q·k·v → attn_output → o_proj → gate_up → SiLU×up → down）。
//                  每行两条：上 = 第 0 条 B，下 = 第 1 条 C；条长 ∝ 特征维数（6144 = 7 个单位）
//   右区：最后排 layer_id 名牌 + 值；C 的 page_table 行（倒数第 2 步才用）；"谁写的"括注；KV 池这一层的 k_buffer / v_buffer 两行
//        （槽 0–8、18–23 一格一个；B、C 都不读的 9–17 合成一块，空的 24–32 合成一块）；B 的 page_table 行 + 位置号；
//        取出的 11 份 K / V（和 page_table 的格子上下对齐）；右前方是变量（名牌 + 值）
//   左前：函数牌、轮次牌；Scheduler 主线程只在 CPU 真在做事的步出现
//
// 部件 → 源码（下面 srt/ = python/sglang/srt/）
//   layer_id               for i in range(start_layer, end_layer)：28 层依次跑                       srt/models/qwen3.py:756-764
//   左列各行               embed → qkv_proj → split → qk-norm + RoPE → attn → o_proj → MLP         srt/models/qwen3.py:372-373, 424-434, 532-533；srt/models/qwen2.py:128-137
//   k_buffer / v_buffer    每层一个 (size + page_size, 8, 128) 的张量；槽 0 是占位                   srt/mem_cache/memory_pool.py:2973-2977, 2986, 3054-3055
//   out_cache_loc 标签      KVWriteLoc.loc = forward_batch.out_cache_loc                              srt/mem_cache/memory_pool.py:2060-2065
//   page_table 一行 11 格   回放图时图外由 normal_decode_set_metadata 按 req_pool_indices 抄进固定缓冲  srt/layers/attention/flashattention_backend.py:3726-3734, 3895-3909
//   连线                   内核按 page_table 的槽号去 k_buffer[层] 里取                              flashattention_backend.py:3035-3044
//   cache_seqlens          每条读几格                                                                flashattention_backend.py:2977；kernels/ops/attention/metadata.py:595-596
//   前缀为什么能借          前缀树逐个比 token id，相同的那段才交出槽号                               srt/mem_cache/unified_cache/unified_tree_core.py:1095-1100
//
// 颜色照 model-spec 第十一节。本场景另有约定：KV 池格子、page_table 格子、取出的 K/V 格子的淡底色 = 那份 K/V 是谁算的（A 玫红、B 紫、C 棕），
// 括注上写着字母；左列张量条前的字母牌 = 这一条属于哪条请求。张量条本身：橙 = 这一步算出，金 = 前面已算定。
// 轮号照 story 第 10.1 节用数字：轮 1 = A·P，轮 11 = BC·P，轮 12 = BC·D1。
// 数据：story.md 7.1（模型尺寸）、7.5（轮 12 那一行）、7.6（BC·D1 / BC·P 两行）；槽号、行号与 .review/check/r4_forward_pieces.py、r3_out_same32.txt 一致。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, HOT = opts.threads.caller, MAN = opts.threads.sched, INK = K.INK;
  const LGREY = '#e9ecef', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';
  const FNC = K.shade(color, 1.65);
  const IDC = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
  const PALE = { A: K.shade(IDC.A, 1.62), B: K.shade(IDC.B, 1.62), C: K.shade(IDC.C, 1.62) };

  // ── 尺寸
  const SW = 31, SD = 16, FT = 0.12, PT = FT + 0.06;
  // 左列
  const LN_X = -13.6, LN_W = 3.2, LT_X = -11.75, BX0 = -11.45, SC = 7.0 / 6144;
  const ROWZ = { ids: -6.98, pos: -6.38, hid: -5.45, qkv: -4.15, qkvs: -2.85, att: -1.55, o: -0.25, gu: 1.05, act: 2.35, dn: 3.65 };
  const RES_X = -7.55;
  // 右区：格子 0.8 宽、1.0 深；槽 0–8 占第 0–8 格，9–17 合成第 9–11 格，18–23 占第 12–17 格，24–32 合成第 18–19 格
  const CW = 0.8, CD = 1.0, RN_X = -2.95, RN_W = 3.3, X0 = -0.75;
  const ZT = -6.95, ZC = -5.85, ZBR = -4.62, ZK = -3.65, ZV = -2.55, ZOL = -1.4, ZB = 0.05, ZPOS = 1.0, ZGK = 2.05, ZGV = 3.15, ZGR = 4.15;
  const LANE_B = [-1.65, -1.25, -0.85], LANE_C = [-4.45, -4.8, -5.15];   // page_table 第 8、9、10 格的连线拐弯走的横道
  const VZ = (i) => 0.8 * i, VN_X = 10.7, VV_X = 13.85;
  const gx = (g) => X0 + g * CW;
  const slotX = (s) => gx(s <= 8 ? s : s - 6);          // 槽 0–8、18–23
  const B9X = gx(10), B9W = 3 * CW, B24X = gx(18.5), B24W = 2 * CW;
  const cellX = (j) => gx(j + 1);                       // page_table 第 j 格（= 位置 j），前 8 格正好对着槽 1–8
  const zTop = (z) => z - CD / 2, zBot = (z) => z + CD / 2;
  const SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 20, 21, 22, 23];

  // ── 数据（story.md 7.6）
  const PTB = [1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 22], PTC = [1, 2, 3, 4, 5, 6, 7, 8, 20, 21, 23];
  const WB = ['A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'B', 'B', 'B'], WC = ['A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'C', 'C', 'C'];
  const RG = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  const tw = (t) => { let a = 0, c = 0; for (const ch of String(t)) (ch.charCodeAt(0) > 255 ? c++ : a++); return 0.22 * a + 0.38 * c + 0.3; };
  function dashRect(w, d, col, t = 0.05) {
    const g = new THREE.Group(), DL = 0.2, GAP = 0.12;
    const side = (len, horiz, off) => {
      const n = Math.max(1, Math.round((len + GAP) / (DL + GAP))), step = len / n;
      for (let i = 0; i < n; i++) {
        const c = -len / 2 + (i + 0.5) * step, l = Math.max(step - GAP, 0.04);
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
  // 变量名牌：套环（平时浅灰，这一步动了是橙）+ 深灰白字；text 可以是两行
  function tag(text, w, d = 0.62) {
    const g = new THREE.Group(), ring = K.box(w + 0.14, 0.05, d + 0.14, GREY, 0.06);
    g.add(ring, K.at(plate(text, w, d, NAME, { h: 0.06 }), 0, 0.05, 0));
    g.userData.tint = ring;
    return noShadow(g);
  }
  // 折线：平躺在地上，原点在第一个点
  function line(pts, col) {
    const g = new THREE.Group(), [x0, z0] = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], lx = Math.abs(b[0] - a[0]), lz = Math.abs(b[1] - a[1]);
      if (lx + lz < 0.01) continue;
      g.add(K.at(K.box(Math.max(lx, 0.09), 0.05, Math.max(lz, 0.09), col, 0.01, { edges: false }), (a[0] + b[0]) / 2 - x0, 0, (a[1] + b[1]) / 2 - z0));
    }
    return noShadow(g);
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 一叠 28 片薄板（"每层一份"）
  function stack(w, d) {
    const g = new THREE.Group();
    for (let i = 0; i < 28; i++) g.add(K.at(K.box(w, 0.025, d, i % 2 ? K.shade(color, 1.5) : K.shade(color, 1.3), 0.04, { edges: false }), 0, i * 0.04, 0));
    g.add(K.at(K.silk('k / v_buffer', w - 0.1, (d - 0.1) / 2, { ink: INK }), 0, 28 * 0.04 + 0.01, -(d - 0.1) / 4));
    g.add(K.at(K.silk('28 层各一份', w - 0.1, (d - 0.1) / 2, { ink: INK }), 0, 28 * 0.04 + 0.01, (d - 0.1) / 4));
    return noShadow(g);
  }

  // ── 常驻：地板
  group.add(K.box(SW, FT, SD, K.shade(color, 1.85), 0.2));

  // ── 左列各行的定义：名字、形状、分段 [维数, 段名]
  const ROWS = {
    hid: { name: 'hidden', shape: '(2, 1024)', segs: [[1024]] },
    qkv: { name: 'qkv', shape: '(2, 4096)', segs: [[4096]] },
    qkvs: { name: 'q · k · v', shape: '2048 + 1024 + 1024', segs: [[2048, 'q'], [1024, 'k'], [1024, 'v']] },
    att: { name: 'attn_output', shape: '(2, 2048)', segs: [[2048]] },
    o: { name: 'o_proj 输出', shape: '(2, 1024)', segs: [[1024]] },
    gu: { name: 'gate_up', shape: '(2, 6144)', segs: [[3072, 'gate'], [3072, 'up']] },
    act: { name: 'SiLU(gate) × up', shape: '(2, 3072)', segs: [[3072]] },
    dn: { name: 'down = 层输出', shape: '(2, 1024)', segs: [[1024]] },
  };
  const GAPS = 0.1;
  const segSpan = (key) => { let x = BX0; return ROWS[key].segs.map(([n, nm]) => { const a = x, b = x + n * SC; x = b + GAPS; return [a, b, nm, n]; }); };

  // ── 状态 → 画面
  //   intro  'L'  第 1 步的说明牌
  //   ids    { m }  input_ids / positions 两小行      rows [{ k, m: 'hot'|'gold'|'norm'|'heads'|'headsG', name?, shape? }]
  //   res    '' | 'on' | 'hot'   残差那一份
  //   layer  { v, hot }   layer_id 的值      kb  KV 池名牌里的层号      stack  名牌换成 28 片一叠
  //   pool   显示 KV 池           wr  '' | 'hot' | 'done'（槽 22、23）    pre  BC·P 回看：18–21 正在写、22/23 还空
  //   sHot / sTrail  [槽]  这一步读 / 前几步读过的槽（框）    br  显示"谁写的"括注     olc  '' | 'hot' | 'on'  out_cache_loc 标签
  //   ptB / ptC  { m: 'n'|'id'|'hot', hot:[j], trail:[j], len, pos }   lnB / lnC  { hot:[j], trail:[j] }
  //   gather '' | 'on' | 'hot'   q  '' | 'hot' | 'gold'    vars [[名, 值, 'hot'|'gold'|'']]
  //   fn [名, 小字]   man  小人名牌   round  轮次牌   banner  回看横幅   vd { t, x, z, w }
  function build(s, W) {
    W('hdrL', () => plate('左：这一层里的张量（只给形状）', 8.6, 0.6, PAPER, { h: 0.04 }), [-10.9, PT - 0.04, -7.62]);
    const hr = s.stack ? '右：KV 池，28 层每层一份' : `右：KV 池里第 ${s.kb} 层的那一份`;
    if (s.pool) W(`hdrR|${hr}`, () => plate(hr, 8.6, 0.6, PAPER, { h: 0.04 }), [9.6, PT - 0.04, -7.68]);
    if (s.intro === 'L') W('capL', () => plate(['左边：这一层里的张量', '一行一个阶段，往下一行行长出来'], 9.6, 1.9, PAPER, { h: 0.06, dash: INK }), [-9.8, PT - 0.04, -1.6]);
    if (s.banner) W(`banner|${s.banner}`, () => plate(s.banner, 7.6, 0.8, HOT, { h: 0.08, dash: INK }), [4.0, PT - 0.04, 3.0]);

    // 左列
    if (s.ids) {
      const c = s.ids.m === 'gold' ? GOLD : null;
      for (const [k, nm, vb, vc] of [['ids', 'input_ids', 'B: 26194', 'C: 21718'], ['pos', 'positions', 'B: 10', 'C: 10']]) {
        W(`in.${k}`, () => plate(nm, LN_W, 0.5, NAME, { h: 0.06 }), [LN_X, PT - 0.04, ROWZ[k]]);
        W(`iv.${k}b|${c}`, () => plate(vb, 1.6, 0.5, c || PALE.B, { h: 0.08 }), [-10.65, PT - 0.04, ROWZ[k]]);
        W(`iv.${k}c|${c}`, () => plate(vc, 1.6, 0.5, c || PALE.C, { h: 0.08 }), [-8.9, PT - 0.04, ROWZ[k]]);
      }
    }
    for (const r of s.rows || []) {
      const def = ROWS[r.k], z = ROWZ[r.k], name = r.name || def.name, shape = r.shape || def.shape, m = r.m;
      W(`rn.${r.k}|${name}`, () => plate(name, LN_W, 0.52, NAME, { h: 0.06 }), [LN_X, PT - 0.04, z - 0.28]);
      W(`rs.${r.k}|${shape}`, () => plate(shape, LN_W, 0.48, PAPER, { h: 0.06 }), [LN_X, PT - 0.04, z + 0.3]);
      W(`rlB.${r.k}`, () => plate('B', 0.4, 0.4, IDC.B, { h: 0.08 }), [LT_X, PT - 0.04, z - 0.23]);
      W(`rlC.${r.k}`, () => plate('C', 0.4, 0.4, IDC.C, { h: 0.08 }), [LT_X, PT - 0.04, z + 0.23]);
      segSpan(r.k).forEach(([a, b, nm], i) => {
        let c = m === 'hot' ? HOT : GOLD;
        if (m === 'norm') c = nm === 'v' ? GOLD : HOT;
        if (m === 'heads') c = nm === 'q' ? GOLD : HOT;
        for (const [who, dz] of [['B', -0.23], ['C', 0.23]]) {
          W(`seg.${r.k}.${i}.${who}|${c}|${who === 'B' ? nm || '' : ''}`, () => {
            const g = new THREE.Group();
            g.add(K.box(b - a, 0.1, 0.4, c, 0.04));
            if (who === 'B' && nm && b - a > 0.5) g.add(K.at(K.silk(nm, Math.min(b - a - 0.08, 1.4), 0.38, { ink: K.inkOn(c) }), 0, 0.16, 0));
            return noShadow(g);
          }, [(a + b) / 2, PT - 0.04, z + dz]);
        }
        // 按头变形：段里画出分隔线（q 16 个头、k / v 各 8 个头）
        if ((m === 'heads' || m === 'headsG') && nm) {
          const nh = nm === 'q' ? 16 : 8, wd = (b - a) / nh;
          W(`div.${r.k}.${i}`, () => {
            const g = new THREE.Group();
            for (let h = 1; h < nh; h++) g.add(K.at(K.box(0.03, 0.03, 0.9, INK, 0.005, { edges: false }), -(b - a) / 2 + h * wd, 0, 0));
            return noShadow(g);
          }, [(a + b) / 2, PT + 0.055, z]);
        }
      });
    }
    if (s.res) W(`res|${s.res}`, () => plate(['residual（另带一份）', '(2, 1024)'], 3.0, 0.82, s.res === 'hot' ? HOT : PAPER, { h: 0.08 }), [RES_X, PT - 0.04, ROWZ.hid]);

    // 右区：layer_id（名牌 + 值 + 一句说明）
    if (s.layer) {
      W('n.layer', () => tag('layer_id', RN_W - 0.3), [RN_X, PT - 0.04, ZT], s.layer.hot ? HOT : GREY);
      const c = s.layer.hot ? HOT : PAPER;
      W(`lv|${s.layer.v}|${c}`, () => plate(String(s.layer.v), Math.max(1.7, tw(s.layer.v)), 0.72, c, { h: 0.1 }), [0.35 + Math.max(0, tw(s.layer.v) - 1.7) / 2, PT - 0.04, ZT]);
      W('lnote', () => plate('共 28 层（0–27），每层各有一份 KV 池', 7.0, 0.62, PAPER, { h: 0.04 }), [5.1, PT - 0.04, ZT]);
    }
    // KV 池
    if (s.pool) {
      const sHot = new Set(s.sHot || []), sTr = new Set(s.sTrail || []);
      if (s.stack) W('stack', () => stack(RN_W, 1.7), [RN_X, PT - 0.04, (ZK + ZV) / 2]);
      else {
        W(`n.kb|${s.kb}`, () => tag(`k_buffer[${s.kb}]`, RN_W - 0.3), [RN_X, PT - 0.04, ZK], GREY);
        W(`n.vb|${s.kb}`, () => tag(`v_buffer[${s.kb}]`, RN_W - 0.3), [RN_X, PT - 0.04, ZV], GREY);
      }
      for (const sl of SLOTS) {
        const who = sl === 0 ? 'pad' : sl <= 17 ? 'A' : sl <= 19 ? 'B' : sl <= 21 ? 'C' : sl === 22 ? 'B' : 'C';
        let c = who === 'pad' ? GREY : PALE[who], empty = false;
        if (sl >= 22) { if (s.pre || !s.wr) empty = true; else if (s.wr === 'hot') c = HOT; }
        if (s.pre && sl >= 18 && sl <= 21) c = HOT;
        for (const [row, z] of [['k', ZK], ['v', ZV]]) {
          const txt = row === 'k' ? String(sl) : ' ';
          W(`p${row}${sl}|${empty ? 'e' : c}`, () => (empty ? ghost(txt, CW - 0.1, CD - 0.04) : plate(txt, CW - 0.06, CD, c, { h: 0.08 })), [slotX(sl), PT - 0.04, z]);
          if (sHot.has(sl) || sTr.has(sl)) W(`pf${row}${sl}|${sHot.has(sl) ? 'h' : 't'}`, () => frame(CW - 0.04, CD + 0.04, sHot.has(sl) ? HOT : TRAIL, 0.07), [slotX(sl), PT + 0.06, z]);
        }
      }
      const bd = ZV - ZK + CD;
      W('pblk9', () => plate(['槽 9–17', 'A 独有', 'B、C 不读'], B9W - 0.08, bd, PALE.A, { h: 0.08 }), [B9X, PT - 0.04, (ZK + ZV) / 2]);
      W('pblk24', () => ghost(['24–32', '空'], B24W - 0.1, bd - 0.04), [B24X, PT - 0.04, (ZK + ZV) / 2]);
      if (s.br) {
        const span = (a, b) => [slotX(a) - CW / 2 + 0.03, slotX(b) + CW / 2 - 0.03];
        const br = [[...span(1, 8), 'A 写的 · 轮 1', PALE.A], [B9X - B9W / 2 + 0.03, B9X + B9W / 2 - 0.03, 'A 独有', PALE.A],
          [...span(18, 19), 'B 写的', PALE.B], [...span(20, 21), 'C 写的', PALE.C]];
        if (s.wr === 'done' && !s.pre) br.push([...span(22, 22), 'B', PALE.B], [...span(23, 23), 'C', PALE.C]);
        for (const [x0, x1, t, c] of br) W(`br${x0.toFixed(2)}|${t}`, () => plate(t, x1 - x0, 0.72, c, { h: 0.04 }), [(x0 + x1) / 2, PT - 0.04, ZBR]);
      }
      if (s.olc) {
        const x0 = slotX(22) - CW / 2, x1 = slotX(23) + CW / 2;
        W('olc.f', () => frame(x1 - x0 + 0.12, ZV - ZK + CD + 0.16, HOT, 0.08), [(x0 + x1) / 2, PT + 0.07, (ZK + ZV) / 2]);
        const t = 'out_cache_loc = [22, 23]', w = tw(t);
        W(`olc.t|${s.olc}`, () => tag(t, w), [x1 - w / 2, PT - 0.04, ZOL], s.olc === 'hot' ? HOT : GREY);
      }
    }
    // page_table 的两行（名牌两行：变量名 · 哪条请求 + 它是哪一行）
    const ptRow = (who, P, Wh, z, p, ln, lanes, dir) => {
      const hot = new Set(p.hot || []), tr = new Set(p.trail || []), len = p.len || 11;
      W(`n.pt${who}|${len}`, () => tag([`page_table[${who === 'B' ? 0 : 1}]`, `${who}：行 ${who === 'B' ? 3 : 4} 前 ${len} 格`], RN_W - 0.3, 1.24), [RN_X, PT - 0.04, z], p.m === 'hot' ? HOT : GREY);
      for (let j = 0; j < len; j++) {
        const c = p.m === 'hot' ? HOT : p.m === 'n' ? PAPER : PALE[Wh[j]];
        W(`pt${who}${j}|${P[j]}|${c}`, () => plate(String(P[j]), CW - 0.06, CD, c, { h: 0.08 }), [cellX(j), PT - 0.04, z]);
        if (hot.has(j) || tr.has(j)) W(`ptf${who}${j}|${hot.has(j) ? 'h' : 't'}`, () => frame(CW - 0.04, CD + 0.04, hot.has(j) ? HOT : TRAIL, 0.07), [cellX(j), PT + 0.06, z]);
      }
      if (ln) {
        const lh = new Set(ln.hot || []), lt = new Set(ln.trail || []);
        for (let j = 0; j < len; j++) {
          if (!lh.has(j) && !lt.has(j)) continue;
          const c = lh.has(j) ? HOT : TRAIL, cx = cellX(j), sx = slotX(P[j]);
          // dir = -1：表在池子前面（B），线往后走；+1：表在池子后面（C），线往前走
          const z0 = dir < 0 ? zTop(z) : zBot(z), z1 = dir < 0 ? zBot(ZV) : zTop(ZK);
          const pts = j < 8 ? [[cx, z0], [cx, z1]] : [[cx, z0], [cx, lanes[j - 8]], [sx, lanes[j - 8]], [sx, z1]];
          W(`ln${who}${j}|${c}|${len}`, () => line(pts, c), [pts[0][0], PT - 0.02, pts[0][1]]);
        }
      }
    };
    if (s.ptB) {
      ptRow('B', PTB, WB, ZB, s.ptB, s.lnB, LANE_B, -1);
      if (s.ptB.pos !== false) {
        W('pp.name', () => plate('位置', 0.74, 0.8, PAPER, { h: 0.03 }), [-0.78, PT - 0.04, ZPOS]);
        for (let j = 0; j < (s.ptB.len || 11); j++) W(`pp${j}`, () => plate(String(j), CW - 0.12, 0.8, LGREY, { h: 0.04 }), [cellX(j), PT - 0.04, ZPOS]);
      }
    }
    if (s.ptC) ptRow('C', PTC, WC, ZC, s.ptC, s.lnC, LANE_C, 1);
    // 取出的 11 份 K / V（和 page_table 的格子上下对齐）
    if (s.gather) {
      const hot = s.gather === 'hot';
      W(`n.gk|${hot}`, () => tag('取出的 K', RN_W - 0.3), [RN_X, PT - 0.04, ZGK], hot ? HOT : GREY);
      W(`n.gv|${hot}`, () => tag('取出的 V', RN_W - 0.3), [RN_X, PT - 0.04, ZGV], hot ? HOT : GREY);
      for (let j = 0; j < 11; j++) {
        W(`gk${j}|${hot}`, () => plate(String(PTB[j]), CW - 0.1, CD, hot ? HOT : PALE[WB[j]], { h: 0.08 }), [cellX(j), PT - 0.04, ZGK]);
        W(`gv${j}|${hot}`, () => plate(String(PTB[j]), CW - 0.1, CD, hot ? HOT : PALE[WB[j]], { h: 0.08 }), [cellX(j), PT - 0.04, ZGV]);
      }
    }
    if (s.q) W(`q|${s.q}`, () => plate('q：B 的 1 个查询', 2.7, 0.7, s.q === 'hot' ? HOT : GOLD, { h: 0.08 }), [RN_X, PT - 0.04, ZGR]);
    // 结果牌
    if (s.vd) W(`vd|${s.vd.t.join('|')}`, () => plate(s.vd.t, s.vd.w, 0.6 * s.vd.t.length + 0.12, INK, { h: 0.08 }), [s.vd.x, PT - 0.04, s.vd.z]);
    // 变量（右前方）
    (s.vars || []).forEach(([name, val, mode], i) => {
      const c = mode === 'hot' ? HOT : mode === 'gold' ? GOLD : PAPER;
      W(`vn${i}|${name}`, () => plate(name, 3.2, 0.66, NAME, { h: 0.06 }), [VN_X, PT - 0.04, VZ(i)]);
      W(`vv${i}|${val}|${c}`, () => plate(val, 2.9, 0.66, c, { h: 0.1 }), [VV_X, PT - 0.04, VZ(i)]);
    });
    // 函数牌、轮次牌、小人
    if (s.fn) W(`fn|${s.fn.join('|')}`, () => plate(s.fn, 6.4, 1.3, FNC, { h: 0.1 }), [-11.6, PT - 0.04, 5.3]);
    if (s.round) W(`round|${s.round}`, () => plate(s.round, 4.4, 0.66, PAPER, { h: 0.06, dash: INK }), [-12.5, PT - 0.04, 6.8]);
    if (s.man) {
      W('man', () => person(MAN), [-7.6, PT - 0.04, 5.3]);
      W(`manTag|${s.man}`, () => plate(s.man, 3.8, 0.62, NAME, { h: 0.05 }), [-7.6, PT - 0.04, 6.4]);
    }
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, col) => {
      if (wanted.has(key)) throw new Error('qwen3 deep: 重复的键 ' + key);
      wanted.set(key, { make, p, col });
    });
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      group.add(it.obj);
      items.set(key, it);
      place(it);
    }
    const plan = [];
    for (const [key, it] of items) {
      const w = wanted.get(key);
      if (w && w.col && it.col !== w.col && it.obj.userData.tint) { it.col = w.col; K.paint(it.obj.userData.tint, w.col); }
      const s1 = w ? 1 : 0, p1 = w ? w.p : it.p;
      plan.push({ it, s0: it.s, s1, p0: it.s < 0.02 ? p1 : it.p.slice(), p1 });
    }
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 锚点和镜头
  const A = (x, z, y = PT + 0.1) => [x, y, z];
  const segAt = (key, i = 0, who = 'B') => { const [a, b] = segSpan(key)[i]; return A((a + b) / 2, ROWZ[key] + (who === 'B' ? -0.23 : 0.23)); };
  const shapeAt = (key) => A(LN_X, ROWZ[key] + 0.3);
  const slotAt = (sl, z = ZK) => A(slotX(sl), z);
  const cB = (j) => A(cellX(j), ZB), cC = (j) => A(cellX(j), ZC);
  const varAt = (i) => A(VV_X, VZ(i));
  const LV = A(0.35, ZT);
  const V = (x0, z0, x1, z1, h = 1.2) => [x0, z0, x1, z1, h];
  const V_IN = V(-15.3, -8.0, -5.6, -4.6), V_QKV = V(-15.3, -6.2, -5.6, -2.1), V_LOW = V(-15.3, -2.3, -3.8, 4.3);
  const V_L = V(-4.6, -7.5, 8.8, -1.9), V_W = V(7.4, -5.0, 15.4, -0.9);

  // ── 每一步的底子
  const L0 = { v: 0, hot: false };
  const POOL = { pool: true, kb: 0, layer: L0, br: true };
  const IDS = { m: 'gold' };
  const HID = { k: 'hid', m: 'gold', name: 'hidden（归一化后）' };
  const R_PRE = [HID, { k: 'qkv', m: 'gold' }, { k: 'qkvs', m: 'headsG', name: 'q · k · v（转过）', shape: 'q 2048 · k、v (2,8,128)' }];
  const fnW = ['FA3 后端 · forward_decode', '第 0 层 · 先写（GPU 上）'];
  const fnR = ['FA3 后端 · forward_decode', '第 0 层 · 再读（GPU 上）'];
  const RD = '轮 12 · 前向 BC·D1';
  const BASE = { ...POOL, ids: IDS, rows: R_PRE, res: 'on', round: RD };
  const VARS_R = [['out_cache_loc', '[22, 23]', ''], ['req_pool_indices', '[3, 4]', ''], ['cache_seqlens', '[11, 11]', '']];
  const RB = { ...BASE, wr: 'done', fn: fnR, vars: VARS_R };
  const ALL8 = RG(0, 7);
  const ATT = { k: 'att', m: 'gold', shape: '(2,16,128)→(2,2048)' };

  const steps = [
    { title: '左边：这一层的张量',
      text: '轮 12（轮：调度循环转一圈）发射了前向 BC·D1。前向 = GPU 上跑一次模型；名字里的字母是请求名：A·P 是 A 的 prefill，BC·D1 是 B、C 同批的第 1 次 decode。这一批两条：B 是第 0 条、C 是第 1 条，每条只算 1 个新 token。左边这块会一行行长出这一层里的张量，只给形状，数学不展开。',
      code: ['python/sglang/srt/models/qwen3.py', 756, 764],
      view: V(-15.3, -8.0, -4.6, 7.3),
      state: { intro: 'L', fn: ['Qwen3Model.forward', '28 层依次跑'], man: 'Scheduler 主线程', round: RD },
      notes: [
        { at: A(-9.8, -1.6), title: '一行一个阶段', text: '每一行两根横条：上 B、下 C，条前有字母牌。条越长，这一条的数越多。' },
        { at: A(-7.6, 5.3, PT + 0.9), title: '小人只发射', text: 'BC·D1 回放一张录好的 CUDA graph（录好的一串 GPU 操作，回放时整串一次发射）。Scheduler 主线程把它发射出去就回调度循环，这一层的计算都在 GPU 上跑；回放时这些 Python 代码不再逐行执行，GPU 重放的是录图时它们发出的那串内核【推断】。' },
      ] },
    { title: '右边：KV 池第 0 层',
      text: 'KV 池存每个 token 在每一层的 K、V，后面的 token 做注意力时来读。右边是第 0 层的那一份：上一排 k_buffer、下一排 v_buffer，一格一个槽（槽：存一个 token 的 K/V 的位置，从 1 数）。源码把槽叫 page，后面的 page_table 就是"槽号表"。可用槽 1–32【假设：池子只有 32 个槽】。格子的淡底色 = 这份 K/V 是哪条请求算的，上面的括注写着字母。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 2973, 2977],
      view: V(-4.6, -5.1, 15.0, -1.8),
      state: { ...POOL, layer: null, round: RD },
      notes: [
        { at: slotAt(0), title: '槽 0 是占位', text: '源码注释：补齐出来的假 token 往这里写（memory_pool.py:2986）。本演示的 decode 批从没补过条；A·P 那次 prefill 补的是 2 个 token 位，是另一种补齐，见"模型执行"零件。' },
        { at: A(B9X, (ZK + ZV) / 2), title: '槽 9–17 合成一块', text: '9、10 是 A 的 " France is"，11–17 是 A 的 7 个输出 token（输出是【假设】的示例）。B、C 这一步一个都不读，所以合起来画。A 已经结束，这些槽还在前缀树里，没被逐出。' },
        { at: A(RN_X, ZK), title: '28 层各一份', text: '这是第 0 层的那一份。Qwen3-0.6B 有 28 层【外部：config】，每层有自己的一份 k_buffer / v_buffer，槽号是同一套。' },
      ] },
    { title: '输入：两条各 1 个 token',
      text: 'BC·D1 的 input_ids = [26194, 21718]：B 上一步采出的 " Tokyo"、C 的 " Rome"【假设：示例输出，真实模型没跑过】（从哪取来见"调度循环"零件）。positions = [10, 10]：两条都在位置 10（位置从 0 数，前面已有 10 个 token）。第 0 层之前先查词嵌入：每个 token 变成 1024 个数，两条合起来 hidden 的形状是 (2, 1024)。',
      code: ['python/sglang/srt/models/qwen3.py', 746, 749],
      view: V_IN,
      state: { ...POOL, layer: null, ids: { m: '' }, rows: [{ k: 'hid', m: 'hot' }], fn: ['Qwen3Model.forward', '词嵌入 · 进第 0 层之前'], round: RD },
      notes: [
        { at: A(-10.65, ROWZ.ids), title: 'B 是第 0 条', text: '批里的顺序就是调度器排的顺序：B 在前、C 在后。之后每个张量的第 0 行都是 B。' },
        { at: segAt('hid'), title: '条长 = 维数', text: '一条横条代表一条请求的 1024 个数；上 B、下 C。条越长，数越多。' },
        { at: shapeAt('hid'), title: '(2, 1024)', text: '2 条 × 每条 1024 个数（hidden 1024 是 Qwen3-0.6B 的 config【外部】）。' },
      ] },
    { title: '进第 0 层：先归一化',
      text: '进第 0 层（layer_id 从 0 数）。先做输入归一化（RMSNorm），同时残差另带一份，等注意力算完再加回去。代码框里只看得到一个调用 attn_boundary.prepare：它是边界函数，这两件事都合在里面，内部不展开。形状不变，还是 (2, 1024)。',
      code: ['python/sglang/srt/models/qwen3.py', 681, 687],
      view: V_IN,
      state: { ...POOL, layer: { v: 0, hot: true }, ids: IDS, rows: [{ k: 'hid', m: 'hot', name: 'hidden（归一化后）' }], res: 'hot', fn: ['attn_boundary.prepare', '边界函数 · 内部不展开'], round: RD },
      notes: [
        { at: A(RES_X, ROWZ.hid), title: '残差', text: '归一化前的那份留着，注意力的输出要加回到它上面（第 699 行）。' },
        { at: segAt('hid'), title: '橙 = 这一步算出', text: '前几步算定的张量是金色（比如上面的 input_ids）。' },
      ] },
    { title: 'qkv_proj：1024 → 4096',
      text: '一次矩阵乘，把每条的 1024 个数变成 4096 个：q、k、v 三个投影的权重拼在一起，一次算完。4096 = 16 个查询头 × 128 + 8 个 KV 头 × 128 + 8 × 128（查询头是 KV 头的两倍：每 2 个查询头共用 1 个 KV 头，叫 GQA；头数都是 Qwen3-0.6B 的 config【外部】）。',
      code: ['python/sglang/srt/models/qwen3.py', 372, 372],
      view: V(-15.3, -7.0, -5.6, -3.3),
      state: { ...POOL, ids: IDS, rows: [HID, { k: 'qkv', m: 'hot' }], res: 'on', fn: ['self_attn.forward_prepare_native', '第 0 层 · 注意力前半'], round: RD },
      notes: [{ at: segAt('qkv'), title: '(2, 4096)', text: '每条 4096 个数，条长是 hidden 的 4 倍。' }] },
    { title: '切成 q、k、v',
      text: '按 [2048, 1024, 1024] 切开：q (2, 2048)、k (2, 1024)、v (2, 1024)。切开只是取视图、不复制【外部：PyTorch】。k、v 是这个 token 要存进 KV 池的那两份；q 是它拿去"问"历史的那一份，不存。',
      code: ['python/sglang/srt/models/qwen3.py', 373, 373],
      view: V_QKV,
      state: { ...POOL, ids: IDS, rows: [HID, { k: 'qkv', m: 'gold' }, { k: 'qkvs', m: 'hot' }], res: 'on', fn: ['self_attn.forward_prepare_native', '第 0 层 · 注意力前半'], round: RD },
      notes: [
        { at: segAt('qkvs', 1), title: 'k：要存的', text: '1024 = 8 个 KV 头 × 128。v 也是。' },
        { at: segAt('qkvs', 0), title: 'q：不存', text: '2048 = 16 个查询头 × 128，只在这一步的注意力里用。' },
      ] },
    { title: 'q、k 归一化 + RoPE',
      text: 'Qwen3 比 Qwen2 多一步：q、k 每个头各做一次 RMSNorm（默认配置下、JIT 内核可用时，H100 上一个原地内核做完——原地 = 直接改 q、k 本身，不另开一份【推断】；qk_norm.py:100-121）。接着 RoPE 把位置编进 q 和 k：按 positions = 10 把它们转一个和位置有关的角度（qk_norm.py:245），同一个 token 放在别的位置，k 就不一样。v 不动。',
      code: ['python/sglang/srt/models/qwen3.py', 424, 434],
      view: V_QKV,
      state: { ...POOL, ids: IDS, rows: [HID, { k: 'qkv', m: 'gold' }, { k: 'qkvs', m: 'norm', name: 'q · k · v（转过）' }], res: 'on', fn: ['apply_qk_norm_rope', '第 0 层 · 位置 10'], round: RD },
      notes: [
        { at: segAt('qkvs', 1), title: 'k 带上了位置', text: 'K/V 只取决于这个 token 自己、它前面的 token、它的位置。后面会用到这一点。旋转的数学【外部】不展开。' },
        { at: segAt('qkvs', 2, 'C'), title: 'v 不动', text: '金色 = 上一步算定、这一步没碰。' },
      ] },
    { title: '按头变形：(2, 8, 128)',
      text: 'q、k、v 交给这一层的 RadixAttention。它先把 k、v 看成"每条 8 个 KV 头、每头 128 个数"：(2, 8, 128)，只是换个看法、不搬数据。KV 池的一个槽存的正好是一个 token 的这一份：8 × 128 个 K、8 × 128 个 V。q 到后端里再看成 (2, 16, 128)。',
      code: ['python/sglang/srt/layers/radix_attention.py', 193, 201],
      view: V_QKV,
      state: { ...POOL, ids: IDS, rows: [HID, { k: 'qkv', m: 'gold' }, { k: 'qkvs', m: 'heads', name: 'q · k · v（转过）', shape: 'q 2048 · k、v (2,8,128)' }], res: 'on', fn: ['RadixAttention.forward', '第 0 层'], round: RD },
      notes: [
        { at: segAt('qkvs', 1), title: '8 段 = 8 个 KV 头', text: '黑线是头与头的分界。q 的 16 段先画出来，到后端里才真的这么看。' },
        { at: shapeAt('qkvs'), title: '形状牌', text: 'q 还是 (2, 2048)；k、v 已是 (2, 8, 128)。' },
      ] },
    { title: '交给后端：forward_decode',
      text: '这批是 decode（每条只算 1 个新 token），注意力后端走 forward_decode。H100 上默认的后端是 FA3（FlashAttention 3：一个现成的注意力 GPU 内核，SGLang 在外面包了一层后端）。一起传进去的 layer 带着 layer_id = 0：后面写哪一层的 k_buffer、读哪一层的，都看它。',
      code: ['python/sglang/srt/layers/attention/base_attn_backend.py', 427, 436],
      view: V_L,
      state: { ...BASE, layer: { v: 0, hot: true }, fn: fnW },
      notes: [
        { at: LV, title: 'layer_id = 0', text: '每层的 RadixAttention 建的时候就记下了自己是第几层（qwen3.py:274-281）。' },
        { at: A(RN_X, ZK), title: 'k_buffer[0]', text: '第 0 层的那一片。整个池子是 28 片，每层一片。' },
      ] },
    { title: '写到哪：out_cache_loc',
      text: '先写。写到哪由 KVWriteLoc 给出：loc 就是这批的 out_cache_loc = [22, 23]——调度器在轮 12 给 B、C 各分的 1 个新槽（怎么分见"KV 池与分配器"零件）。第 0 条（B）写槽 22，第 1 条（C）写槽 23。代码里的 window_locs 是滑动窗口用的，本演示用不上。',
      code: ['python/sglang/srt/mem_cache/memory_pool.py', 2060, 2065],
      view: V_W,
      state: { ...BASE, olc: 'hot', fn: fnW },
      notes: [
        { at: slotAt(22, ZV), title: '槽 22、23 还空着', text: '虚线格 = 还没写过。B 位置 10 的 K/V 马上写进 22。' },
        { at: A(B24X, (ZK + ZV) / 2), title: '24–32 也空着', text: '本演示到这时还没人用过，合成一块画。' },
      ] },
    { title: '写：槽 22 ← B 的 k、v',
      text: 'store 把 k 的第 0 行（B 的 8 × 128 个数）写进 k_buffer[0] 的槽 22，v 的第 0 行写进 v_buffer[0] 的槽 22；C 的写进 23。两条一次写完（JIT 内核可用时是一个 CUDA 内核 store_cache，memory_pool.py:272-282）。代码里的 k_scale / v_scale、window_write_locs 是量化缓存和滑动窗口用的，本演示用不上。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2801, 2814],
      view: V_W,
      state: { ...BASE, wr: 'hot', olc: 'on', fn: fnW },
      notes: [
        { at: slotAt(22), title: 'k_buffer[0][22]', text: '橙 = 这一步写的格子。下一步起它是 B 的淡紫：这份 K/V 是 B 算的。' },
        { at: slotAt(20, ZV), title: '池子的形状', text: '每层一个 (33, 8, 128) 的张量：33 = 32 槽 + 槽 0【假设】（memory_pool.py:2973-2977）。bf16 下一个槽一层的 K、V 各 2 KiB【推断：按形状算】。' },
      ] },
    { title: '取出这次前向的表',
      text: '再读。读哪些槽，看元数据里的 page_table 和 cache_seqlens。它们不是每层查一次：这次前向开头建一次，存在 forward_metadata 里，28 层都用同一份（代码里那行注释说的就是这个）。page_table 一条一行，按位置记这条请求的 K/V 在哪个槽：第 0 行给 B、第 1 行给 C。cache_seqlens = [11, 11]：每条读 11 格。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2823, 2824],
      view: V(-4.6, -4.9, 15.4, 2.3),
      state: { ...RB, ptB: { m: 'n' }, vars: [['out_cache_loc', '[22, 23]', ''], ['req_pool_indices', '[3, 4]', ''], ['cache_seqlens', '[11, 11]', 'hot']] },
      notes: [
        { at: cB(5), title: 'B 的那一行', text: '11 格，每格一个槽号；下面一排是位置 0–10。C 的那一行最后再看。' },
        { at: slotAt(22), title: '槽 22、23', text: '上一步刚写的：现在是 B、C 的淡色。' },
        { at: varAt(2), title: 'cache_seqlens = 11', text: '= seq_lens：前面 10 个 + 这次 1 个。' },
      ] },
    { title: '表从哪来：图外抄进来',
      text: 'BC·D1 回放录好的 CUDA graph，图只认录图时那块固定的显存【外部：CUDA graph】。所以发射之前，Scheduler 主线程在图外先发一个小内核 normal_decode_set_metadata：按 req_pool_indices = [3, 4]，把 req_to_token 行 3、行 4 的前 11 格抄进固定缓冲里的 page_table，cache_seqlens 填 [11, 11]。行：req_to_token 表的一行，一条请求一行（源码把行叫 slot，和这里的说法正好相反）。抄的是槽号，K/V 一个都不搬。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 3726, 3734],
      view: V(-4.6, -4.9, 15.4, 2.3),
      state: { ...RB, ptB: { m: 'hot' }, man: 'Scheduler 主线程（图外）', fn: ['normal_decode_set_metadata', '回放之前 · 图外'], vars: [['out_cache_loc', '[22, 23]', ''], ['req_pool_indices', '[3, 4]', 'hot'], ['cache_seqlens', '[11, 11]', '']] },
      notes: [
        { at: A(RN_X, ZB), title: '行 3 的前 11 格', text: 'B 的位置 0–10 各在哪个槽。行 3 后面还空着的格子不抄：每条读多少由 cache_seqlens 限定（kernels/ops/attention/metadata.py:595-596）。' },
        { at: varAt(1), title: '为什么是行 3、4', text: '可用行 1–4【假设：只有 4 行】。空闲行从列表尾部拿：A 当初拿走 4；A 还回后 B、C 一次切走尾部的 [3, 4]，B 得 3、C 得 4（见"KV 池与分配器"零件）。' },
        { at: cB(9), title: '只是槽号', text: '橙 = 这一步抄进来的格子。' },
      ] },
    { title: '前 8 格：槽 1–8，A 写的',
      text: '逐格看 B 这一行：位置 0–7 → 槽 1–8。右边的代码不是这一次执行的：它是 prefill 那条路（forward_extend）里的 store，轮 1 的 A·P（A 的 prefill）执行它，把 A 位置 0–9 的 K/V 写进了槽 1–10。B 凭什么能用？轮 11 B 进来时，前缀树逐个比 token id，B 的前 8 个和 A 的完全相同，才把这 8 个槽号交给 B（unified_tree_core.py:1095-1100）；token 相同、位置也相同，算出的 K/V 就相同【外部：因果注意力的数学】。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2054, 2067],
      view: V(-4.6, -5.0, 9.0, 3.0),
      state: { ...RB, ptB: { m: 'id', hot: ALL8 }, lnB: { hot: ALL8 }, sHot: RG(1, 8), vd: { t: ['位置 0–7：A、B 的 token 一样', '→ 同一份 K/V，直接读'], x: 4.6, z: 2.25, w: 6.6 } },
      notes: [
        { at: cB(3), title: '玫红底 = A 算的', text: '格子的底色是这份 K/V 是谁算的；池子上方的括注写着"A 写的 · 轮 1"。' },
        { at: slotAt(4, ZV), title: '和第 11 步的 store', text: 'decode 走 forward_decode 里的那一段（第 2801 行），prefill 走这一段（第 2054 行），调的是同一个 store。window_locs、k_scale 本演示用不上。' },
        { at: A(4.6, 2.25), title: '为什么相同', text: '一个 token 在某一层的 K/V，只由它自己、它前面的 token 和它的位置算出来；这三样 A、B 在位置 0–7 上都一样。' },
      ] },
    { title: '第 8、9 格：B 自己的',
      text: '位置 8、9（" Japan is"）→ 槽 18、19：B 自己在轮 11 的 BC·P（B、C 同批的 prefill）里写的。A 独有的槽 9–17 装的是 " France is" 和 A 的输出，B 这一行跳过它们。decode 这边不管谁写的：读之前只取两样现成的东西，代码首行的 page_table 和末行的 cache_seqlens（中间几行是滑动窗口用的，本演示不走）。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2965, 2977],
      view: V(4.6, -5.0, 11.0, 0.9),
      state: { ...RB, ptB: { m: 'id', hot: [8, 9], trail: ALL8 }, lnB: { hot: [8, 9], trail: ALL8 }, sHot: [18, 19], sTrail: RG(1, 8) },
      notes: [
        { at: cB(8), title: '紫底 = B 算的', text: '槽 18、19。' },
        { at: A(B9X, (ZK + ZV) / 2), title: '跳过 9–17', text: 'A 的位置 8–16 在这里，和 B 的 " Japan is" 不同，B 不读。' },
      ] },
    { title: '第 10 格：槽 22，刚写的',
      text: '位置 10 → 槽 22，就是前面刚写进去的那一格。先写后读，所以这次的 token 自己也在键里：causal = True，查询在位置 10，能看位置 0–10 全部 11 个键【外部：flash-attn 的因果遮罩按 KV 长度右对齐】。要是先读后写，cache_seqlens 照样是 11，第 11 个键读到的就是槽 22 里的旧内容（这里是建池时填的 0），而不是这个 token 自己的 K/V。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2849, 2851],
      view: V(4.6, -5.0, 15.4, 3.7),
      state: { ...RB, ptB: { m: 'id', hot: [10], trail: RG(0, 9) }, lnB: { hot: [10], trail: RG(0, 9) }, sHot: [22], sTrail: [...RG(1, 8), 18, 19], vd: { t: ['查询在位置 10，键在位置 0–10', 'causal → 11 个全看'], x: 11.6, z: 2.95, w: 6.6 } },
      notes: [
        { at: cB(10), title: '第 11 格', text: 'cache_seqlens = 11，正好读到这里为止。' },
        { at: slotAt(22), title: '槽 22', text: '写在 store（第 2801 行）、读在内核调用（第 3035 行），先后就是代码的先后。' },
      ] },
    { title: '读：按 11 个槽号取 K/V',
      text: 'flash_attn_with_kvcache 一次收下：q 看成 (2, 16, 128)，k_cache / v_cache = 第 0 层整片 k_buffer / v_buffer，page_table，cache_seqlens = [11, 11]。内核按表里的槽号去池里取：B 取槽 1–8、18、19、22 的 K 和 V，各 11 份。这就是两级寻址：位置 → 槽号（查表）→ 这一层 k_buffer 里的那一格。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 3035, 3044],
      view: V(-4.6, -4.4, 13.4, 4.6),
      state: { ...RB, vars: [], ptB: { m: 'id' }, lnB: { hot: RG(0, 10) }, sHot: [...RG(1, 8), 18, 19, 22], gather: 'hot', q: 'gold' },
      notes: [
        { at: A(cellX(5), ZGK), title: '11 份 K', text: '和上面的表一格对一格：按位置 0–10 排好，印的是从哪个槽取来的。' },
        { at: A(slotX(19), (ZV + ZB) / 2 - 0.4), title: '一次取 11 个', text: '内核在 GPU 上自己按表取，CPU 不碰。' },
        { at: A(RN_X, ZGR), title: '内核在哪', text: '默认用 sgl-fa3 包里的 FA3 内核（environ.py:1912；kernels/ops/attention/flash_attention_v3.py:35-39, 72-76），不在本仓库【外部】。' },
      ] },
    { title: '注意力：1 个查询对 11 个键',
      text: 'B 只有 1 个查询（位置 10）。每个查询头拿 q 和 11 个 K 各比一次，得到 11 个权重，再对 11 个 V 做加权和，得到 128 个数。16 个查询头、8 个 KV 头：每 2 个查询头共用 1 个 KV 头【外部：GQA，由 flash-attn 处理】。输出 (2, 16, 128)，代码这一行把它摊平成 (2, 2048)。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 3170, 3170],
      view: V(-4.6, 1.4, 8.4, 6.4),
      state: { ...RB, vars: [], ptB: { m: 'id' }, gather: 'on', q: 'hot', rows: [...R_PRE, { k: 'att', m: 'hot', shape: '(2,16,128)→(2,2048)' }], vd: { t: ['1 个查询 × 11 个键 → 11 个权重', '对 11 个 V 加权和 → 每头 128 个数', '输出 (2, 16, 128) → 摊平 (2, 2048)'], x: 4.0, z: 5.3, w: 7.0 } },
      notes: [
        { at: A(RN_X, ZGR), title: 'q', text: '只有这一个查询；11 个键里最后一个（槽 22）就是它自己的 k。' },
        { at: A(4.0, 5.3), title: '数学只到这', text: '打分、softmax、加权和都在内核里【外部】。' },
      ] },
    { title: 'o_proj：2048 → 1024',
      text: '注意力的输出 (2, 2048) 乘 o_proj，回到 (2, 1024)。',
      code: ['python/sglang/srt/models/qwen3.py', 533, 533],
      view: V_LOW,
      state: { ...RB, rows: [...R_PRE, ATT, { k: 'o', m: 'hot' }], fn: ['Qwen3Attention.forward', '第 0 层 · 注意力后半'] },
      notes: [
        { at: segAt('att'), title: 'attn_output', text: '上一步内核的输出，16 个头摊平。' },
        { at: segAt('o'), title: '(2, 1024)', text: '和进层时一样宽，才能加回残差。' },
      ] },
    { title: '加回残差，再归一化',
      text: 'attn_boundary.finish 把注意力的输出加回残差，ffn_boundary.prepare 再做一次归一化，交给 MLP。这两个和进层时一样是边界函数，内部不展开。形状一直是 (2, 1024)。',
      code: ['python/sglang/srt/models/qwen3.py', 699, 703],
      view: V(-15.3, -6.2, -3.8, 0.5),
      state: { ...RB, res: 'hot', rows: [...R_PRE, ATT, { k: 'o', m: 'hot', name: '+ 残差 · 归一化' }], fn: ['attn_boundary.finish 等', '边界函数 · 内部不展开'] },
      notes: [
        { at: A(RES_X, ROWZ.hid), title: '残差用掉了', text: '进层时留的那份，在这里加回去。' },
        { at: segAt('o'), title: '进 MLP 的输入', text: '还是 (2, 1024)。' },
      ] },
    { title: 'MLP：→ 6144 → 3072 → 1024',
      text: 'gate_up_proj 一次算出 gate、up 两半 (2, 6144)；SiLU(gate) × up 得 (2, 3072)；down_proj 压回 (2, 1024)。Qwen3 直接借用 Qwen2 的 MLP（qwen3.py:53）。这就是第 0 层的输出。',
      code: ['python/sglang/srt/models/qwen2.py', 128, 137],
      view: V_LOW,
      state: { ...RB, rows: [...R_PRE, ATT, { k: 'o', m: 'gold', name: '+ 残差 · 归一化' }, { k: 'gu', m: 'hot' }, { k: 'act', m: 'hot' }, { k: 'dn', m: 'hot' }], fn: ['Qwen2MLP.forward', '第 0 层 · MLP'] },
      notes: [
        { at: segAt('gu', 1), title: '两半', text: '前 3072 是 gate、后 3072 是 up（MLP 中间 3072 是 config【外部】）。' },
        { at: segAt('dn'), title: '层输出', text: '(2, 1024)，直接喂给第 1 层。' },
      ] },
    { title: '28 层都这样',
      text: '第 0 层的输出喂给第 1 层，一直到第 27 层，每层把上面的事重做一遍。每层有自己的一份 k_buffer / v_buffer，但槽号是同一批：每层都写自己那份的槽 22、23，读自己那份的槽 1–8、18、19、22；page_table、cache_seqlens 是开头建的那一份，28 层共用。28 层之后再归一化一次、乘 lm_head（和词嵌入共用权重）得到 logits，采样见"模型执行"零件。',
      code: ['python/sglang/srt/models/qwen3.py', 756, 764],
      view: V(-4.6, -7.4, 13.6, -1.9),
      state: { ...RB, ids: null, res: '', kb: '0…27', stack: 1, sTrail: [...RG(1, 8), 18, 19, 22, 23], layer: { v: 27, hot: true }, fn: ['Qwen3Model.forward', 'for i in 0…27'], vars: [], rows: [] },
      notes: [
        { at: LV, title: '到第 27 层', text: 'layer_id 从 0 走到 27，每层一遍。' },
        { at: A(RN_X, (ZK + ZV) / 2, PT + 1.2), title: '28 份，同一套槽号', text: 'k_buffer 是 28 个张量的列表，每层一个（memory_pool.py:3054-3055）；第 l 层写的是 k_buffer[l][22]。' },
        { at: slotAt(5), title: '每层都读 A 的', text: 'A 在 A·P 时每一层都写过槽 1–8，所以 B 在每一层都能借。' },
      ] },
    { title: '同批的 C：读行 4',
      text: '回到第 0 层看第 1 条 C：同样的事和 B 同时做。写槽 23；读 page_table 第 1 行 = req_to_token 行 4 的前 11 格 [1..8, 20, 21, 23]——第 13 步那一次抄表就把两行都抄了。前 8 格是同样的槽 1–8：在这一层里，B、C 读的是同一份 A 当初写的 K/V，没有拷贝。第 8、9 格是 C 自己的槽 20、21，第 10 格是刚写的 23。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 3726, 3734],
      view: V(-4.6, -6.6, 13.4, 0.7),
      state: { ...RB, br: false, layer: null, vars: [], ptB: { m: 'id', pos: false }, lnB: { trail: ALL8 }, ptC: { m: 'id', hot: RG(0, 10) }, lnC: { hot: RG(0, 10) }, sHot: [...RG(1, 8), 20, 21, 23], fn: fnR },
      notes: [
        { at: cC(3), title: '行 4：同样的 1–8', text: '前 8 格和 B 那一行一模一样。' },
        { at: slotAt(5, ZV), title: '一份 K/V，两条在读', text: 'C 的橙线从上面来，B 的浅橙线从下面来，落在同一批槽上。前缀复用在 GPU 这一侧就是这样：表里抄同样的槽号。' },
        { at: cC(9), title: '棕底 = C 算的', text: '槽 20、21（C 的 prefill）、23（这一步刚写）。' },
      ] },
    { title: '对照：prefill 也先写再读',
      text: '回看轮 11 的 BC·P（prefill：把还没算的 prompt token 一次算完）。也是先 store（第 14 步那段代码）再调内核（右边这几行）：out_cache_loc = [18, 19, 20, 21]，先把 B 位置 8、9 的 K/V 写进槽 18、19（C 写 20、21），再按表读——那时 B 的一行是前 10 格 [1..8, 18, 19]，cache_seqlens = [10, 10]，每条 2 个查询（位置 8、9）读 10 个键，因果遮罩让位置 8 只看 0–8【外部】。A·P 也一样。',
      code: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2463, 2469],
      view: V(-4.6, -5.0, 15.4, 3.6),
      state: { pool: true, kb: 0, layer: L0, br: true, pre: true, round: '回看：轮 11 · 前向 BC·P', banner: '回看：轮 11 的 BC·P（不是 BC·D1）', fn: ['FA3 后端 · forward_extend', '轮 11 · 先写再读'],
        ptB: { m: 'id', len: 10, hot: [8, 9] }, lnB: { hot: [8, 9], trail: ALL8 }, sHot: RG(18, 21), sTrail: RG(1, 8),
        vars: [['out_cache_loc', '[18, 19, 20, 21]', 'hot'], ['req_pool_indices', '[3, 4]', ''], ['cache_seqlens', '[10, 10]', '']] },
      notes: [
        { at: slotAt(19), title: '刚写的 18–21', text: '这次 prefill 的 4 个新 token（B、C 各 2 个）。槽 22、23 那时还没写（虚线）。' },
        { at: cB(9), title: '10 格，2 个查询', text: 'B 的位置 0–9；查询是位置 8、9。cu_seqlens_q = [0, 2, 4] 告诉内核每条几个查询（flashattention_backend.py:1669-1674）。' },
      ] },
  ];

  return {
    group, size: [SW, SD], height: 1.6,
    title: '一层：先写槽，再按表读',
    intro: '轮 12 发射的前向 BC·D1 里，B、C 各带 1 个新 token 过 Qwen3 的一层解码层（前面的轮次把 B、C 的 prompt 算完了，这一层的输出最后交给采样）。看三件事：张量的形状怎么变（左边）；这个 token 的 K/V 写进哪个槽；注意力按哪张表、从哪些槽读历史 K/V——B 的前 8 个槽是 A 当初写的。以 B 为主，C 是同批的另一条，最后再看。本场景另有约定：格子的淡底色 = 那份 K/V 是谁算的（A 玫红、B 紫、C 棕），括注上写着字母。',
    steps, set,
  };
}
