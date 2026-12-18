// Qwen3 · 28 层解码层 —— 比喻：一摞 28 片一样的楼板，底下垫着词嵌入，顶上一层掀开露出这一层里的四段，
// 最后面立着 lm_head；前沿一根灰色导轨（残差）从底爬到顶，沿着顶层前沿走，只碰两块归一化。
//
// 部件 → 源码（nanovllm/ 下）
//   底座上的纸白厚板     embed_tokens = VocabParallelEmbedding（models/qwen3.py:169, 178）
//   28 片楼板            layers = 28 个 Qwen3DecoderLayer，一层的输出喂下一层（models/qwen3.py:170, 180-181；28 来自 config）
//   顶层上的四段（左→右）
//     浅色薄条           input_layernorm（RMSNorm，models/qwen3.py:143, 152-155；layers/layernorm.py:16-40）
//     深色块 + 8 片竖鳍   self_attn：qkv_proj → q/k 各一次 RMSNorm → 旋转编码 → Attention → o_proj（models/qwen3.py:77-87）
//                       8 片 = 每卡 8 个注意力头（16 头 ÷ 2 卡，models/qwen3.py:32）
//     浅色薄条           post_attention_layernorm（models/qwen3.py:144, 157）
//     两块并排 + 一块窄的 mlp：gate_up_proj（gate、up 两半）→ SiLU(gate)×up → down_proj（models/qwen3.py:113-117；layers/activation.py:8-11）
//   灰色导轨             残差：每层返回 (hidden, residual)，加法挪进下一个 RMSNorm（models/qwen3.py:152-159；layers/layernorm.py:29-40）
//                       导轨只碰两块归一化条——加残差就发生在那里
//   最后面：浅色窄条 + 纸白高条  norm（最后一个 RMSNorm，models/qwen3.py:171, 182）+ lm_head（models/qwen3.py:201, 212-216）
//                       lm_head 和词嵌入同为纸白：两者共用一份权重（models/qwen3.py:202-203）
//   "×28" 标尺           楼板的层数
//   前面的托盘 + 小方块   这一步送进来的 token（input_ids，models/qwen3.py:175-178）
//
// 状态：{ rank: 0|1, run: null|'prefill'|'decode' }，默认 run = null。
//   null      静止：楼板是主色深浅相间，托盘空着。
//   'prefill' 整摞楼板亮成这一侧线程的颜色（rank 0 橙、rank 1 蓝），托盘里挤满两排 token：一次一大批。
//   'decode'  整摞同样亮起，托盘里只有分开放的 3 个 token：每条序列 1 个。
export const demo = [
  { rank: 0, run: null },
  { rank: 0, run: 'prefill' },
  { rank: 0, run: 'decode' },
  { rank: 1, run: 'prefill' },
];

const PAPER = '#fffaf0', RAIL = '#ced4da', RAIL_DARK = '#868e96';
const LAYERS = 28;

export default function qwen3(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const put = (obj, x, y, z) => { group.add(K.at(obj, x, y, z)); return obj; };
  // 以左右 / 前后边界给出一块盒子
  const slab = (x0, x1, y, h, z0, z1, col, r = 0.04, o) => put(K.box(x1 - x0, h, z1 - z0, col, r, o), (x0 + x1) / 2, y, (z0 + z1) / 2);

  const baseColor = K.shade(color, 0.55);
  const NORM = K.shade(color, 1.7), DARK = K.shade(color, 0.7), MID = K.shade(color, 1.35);

  // ── 尺寸 ──
  const BASE = 0.1, EMB = 0.16, P = 0.037;                     // 底座、词嵌入板、每层楼板的厚
  const SX0 = -w / 2 + 0.1, SX1 = 1.5, SZ0 = -d / 2 + 0.1, SZ1 = 0.4;   // 楼板的左右、前后
  const Y0 = BASE + EMB, Y1 = Y0 + LAYERS * P;                 // 楼板摞的底和顶
  const PZ = 0.92;                                             // 词嵌入板向前伸出的前沿

  // 底座
  put(K.box(w, BASE, d, baseColor, 0.12), 0, 0, 0);

  // 词嵌入：纸白厚板，向前伸出一截当"门廊"，上面印名字
  const EX1 = SX1 + 0.35;
  slab(SX0, EX1, BASE, EMB, SZ0, PZ, PAPER, 0.06);
  put(K.silk('词嵌入', 1.5, PZ - SZ1 - 0.06, {}), SX0 + 0.95, Y0 + 0.012, (SZ1 + PZ) / 2);

  // 28 片楼板，深浅相间
  const floors = [];
  for (let i = 0; i < LAYERS; i++) {
    const m = slab(SX0, SX1, Y0 + i * P, P, SZ0, SZ1, i % 2 ? MID : color, 0.04);
    floors.push({ m, rest: new T.Color(i % 2 ? MID : color), cur: new T.Color(i % 2 ? MID : color) });
  }

  // 顶层掀开：四段从左到右，归一化 → 注意力 → 归一化 → MLP
  const ZB = -1.68, ZF = 0.05, ZN = 0.17;                      // 段的后沿、注意力/MLP 的前沿、归一化的前沿（碰到导轨）
  const N1 = [SX0 + 0.1, SX0 + 0.48], AT = [N1[1] + 0.1, N1[1] + 1.4];
  const N2 = [AT[1] + 0.1, AT[1] + 0.48], MLP = [N2[1] + 0.1, SX1 - 0.08];
  slab(N1[0], N1[1], Y1, 0.1, ZB, ZN, NORM, 0.03);
  slab(N2[0], N2[1], Y1, 0.1, ZB, ZN, NORM, 0.03);
  // 注意力：深色底块 + 8 片竖鳍（每卡 8 个头）
  const ATH = 0.1;
  slab(AT[0], AT[1], Y1, ATH, ZB, ZF, DARK, 0.04);
  const HEADS = 8, hp = (AT[1] - AT[0]) / HEADS;
  for (let i = 0; i < HEADS; i++) {
    const x = AT[0] + hp * (i + 0.5);
    slab(x - 0.045, x + 0.045, Y1 + ATH, 0.13, ZB + 0.15, ZF - 0.15, PAPER, 0.02);
  }
  // MLP：gate、up 两块并排（宽），后接一块窄的 down
  const GU = [MLP[0], MLP[0] + 0.72], DN = [GU[1] + 0.1, MLP[1]];
  const zMid = (ZB + ZF) / 2;
  slab(GU[0], GU[1], Y1, 0.18, ZB, zMid - 0.04, MID, 0.03);
  slab(GU[0], GU[1], Y1, 0.18, zMid + 0.04, ZF, MID, 0.03);
  slab(DN[0], DN[1], Y1, 0.12, zMid - 0.42, zMid + 0.42, DARK, 0.03);

  // 最后面：最后一个归一化 + lm_head（纸白，和词嵌入同色 = 共用权重）
  const CZ = [-2.0, -1.8], LZ = [SZ0 + 0.02, -2.06];
  slab(SX0 + 0.05, SX1 - 0.05, Y1, 0.12, CZ[0], CZ[1], NORM, 0.03);
  const LH = 0.26;
  slab(SX0 + 0.05, SX1 - 0.05, Y1, LH, LZ[0], LZ[1], PAPER, 0.05);
  put(K.silk('lm_head', 1.5, LZ[1] - LZ[0] - 0.04, { ink: K.INK }), SX0 + 1.1, Y1 + LH + 0.012, (LZ[0] + LZ[1]) / 2);

  // 残差导轨：右前角一根竖杆从词嵌入爬到顶，再沿顶层前沿向左走到第一块归一化；右端伸出一块牌子
  const RX = SX1 + 0.08, RZ = 0.26, RW = 0.16, AH = 0.08;
  slab(RX - RW / 2, RX + RW / 2, Y0, Y1 + AH - Y0, RZ - RW / 2, RZ + RW / 2, RAIL, 0.03);
  slab(N1[0], RX + RW / 2, Y1, AH, ZN, SZ1 + 0.02, RAIL, 0.03);
  const TAB = [RX + RW / 2, w / 2 - 0.04], TZ = [-0.12, 0.5];
  slab(TAB[0], TAB[1], Y1, 0.05, TZ[0], TZ[1], RAIL, 0.04);
  put(K.silk('残差', TAB[1] - TAB[0] - 0.06, TZ[1] - TZ[0] - 0.08, { ink: K.INK }), (TAB[0] + TAB[1]) / 2, Y1 + 0.062, (TZ[0] + TZ[1]) / 2);

  // ×28 标尺：右后方一根竖杆，和楼板摞一样高，顶上一块牌子
  const BX = 2.02, BZ = -1.95;
  slab(BX - 0.04, BX + 0.04, BASE, Y1 - BASE, BZ - 0.04, BZ + 0.04, RAIL_DARK, 0.02);
  const CAP = [1.68, w / 2 - 0.04], CAPZ = [BZ - 0.3, BZ + 0.3];
  slab(CAP[0], CAP[1], Y1 - 0.04, 0.05, CAPZ[0], CAPZ[1], RAIL, 0.04);
  put(K.silk('×28', CAP[1] - CAP[0] - 0.06, CAPZ[1] - CAPZ[0] - 0.08, { ink: K.INK }), (CAP[0] + CAP[1]) / 2, Y1 + 0.022, BZ);

  // 托盘：这一步送进来的 token
  const TX = [-1.3, w / 2 - 0.06], TRZ = [1.0, 1.52];
  slab(TX[0], TX[1], BASE, 0.05, TRZ[0], TRZ[1], RAIL, 0.05);
  const TY = BASE + 0.05, TS = 0.18, TH = 0.12;
  const tiles = [];
  const tile = (x, z, s, kind) => {
    const m = put(K.box(s, TH, s, threads.caller, 0.03), x, TY, z);
    tiles.push({ m, kind, s: 0 });
  };
  const NCOL = 13, pitch = (TX[1] - TX[0] - 0.12) / NCOL;
  for (const z of [1.14, 1.38]) for (let i = 0; i < NCOL; i++) tile(TX[0] + 0.06 + pitch * (i + 0.5), z, TS, 'prefill');
  for (const x of [-0.75, 0.5, 1.75]) tile(x, (TRZ[0] + TRZ[1]) / 2, 0.26, 'decode');

  // 名字：前面一条平地，左前角留给小人
  const LX0 = -1.4, LZ0 = 1.58;
  if (label) put(K.silk(label, w / 2 - 0.05 - LX0, d / 2 - 0.04 - LZ0, { sub, ink: K.inkOn(baseColor) }),
    (LX0 + w / 2 - 0.05) / 2, BASE + 0.012, (LZ0 + d / 2 - 0.04) / 2);

  // ── 状态 ──
  const showTile = (t, s) => { t.s = s; t.m.visible = s > 0.001; t.m.scale.setScalar(Math.max(s, 0.001)); };
  const tmp = new T.Color();
  let gen = 0;
  function set(state, animate) {
    const st = state || {}, run = st.run || null, hot = st.rank === 1 ? threads.r1 : threads.caller, g = ++gen;
    const lit = [new T.Color(hot), new T.Color(K.shade(hot, 1.35))];
    const to = floors.map((f, i) => (run ? lit[i % 2] : f.rest));
    const from = floors.map((f) => f.cur.clone());
    const tTo = tiles.map((t) => (t.kind === run ? 1 : 0)), tFrom = tiles.map((t) => t.s);
    for (const t of tiles) K.paint(t.m, hot);
    const apply = (k) => {
      floors.forEach((f, i) => { f.cur.copy(from[i]).lerp(to[i], k); K.paint(f.m, tmp.copy(f.cur)); });
      tiles.forEach((t, i) => showTile(t, tFrom[i] + (tTo[i] - tFrom[i]) * k));
    };
    if (animate) K.tween(450, (k) => { if (g === gen) apply(k); });
    else apply(1);
  }
  set({ rank: 0, run: null }, false);

  // ── 图例 ──
  const legend = [
    { at: [SX0 + 0.9, Y0 + 14 * P, SZ1], title: '28 层一个样',
      text: '同一种解码层叠了 28 层，上一层的输出直接喂给下一层。',
      ref: ['nanovllm/models/qwen3.py', 180, 181] },
    { at: [(AT[0] + AT[1]) / 2, Y1 + ATH + 0.13, zMid], title: '一层里的四段',
      text: '归一化 → 注意力（每卡 8 个头）→ 归一化 → MLP。',
      ref: ['nanovllm/models/qwen3.py', 152, 158] },
    { at: [RX, (Y0 + Y1) / 2, RZ + RW / 2], title: '残差另走一路',
      text: '每层交出两样：结果和残差；加残差挪到下一个归一化里一起做。',
      ref: ['nanovllm/layers/layernorm.py', 35, 36] },
    { at: [SX0 + 2.6, Y1 + LH, (LZ[0] + LZ[1]) / 2], title: '头尾共用权重',
      text: '最上面的 lm_head 直接用词嵌入那张表算每个词的分数。',
      ref: ['nanovllm/models/qwen3.py', 202, 203] },
  ];

  return { group, top: BASE, stand: [-w / 2 + 0.5, 1.75], set, legend };
}

// ───────────────────────── 进入内部：3 个 token 的向量怎么穿过 28 层，残差怎么单独带着走 ─────────────────────────
//
// 画面是一张工作台。后排是常驻的背景：左上角 run_model 牌 + rank 0 主线程小人（它只发起一次 graph 回放，始终站在这里），
// 28 块层号牌（self.layers），中间淡紫的"此刻执行到的代码"牌，右边 positions 和旋转编码的 cos/sin 表（只在用到的几步出现）。
// 中排两只"变量托盘"：hidden_states、residual。前排是这一步正在跑的算子："输入托盘 → 算子盒 → 输出托盘"，每一步换一组，用完就收。
// 注意力那三步在右侧摆出 Context 表（位置 / 块表 / 槽 / 长度）和本层的 KV 缓存（5 块）；两次 all_reduce 在右侧摆出"rank 1 的卡"对照。
// 段：前排台面的底色和算子盒的颜色标出这一步在一层的哪一段——注意力粉、MLP 青绿、归一化灰（层外的步骤也是灰）；
// 算子盒靠镜头那条边伸出一块段名小牌（"注意力" / "MLP" / "归一化"）。不读字也分得出这一步是注意力还是 MLP。
// 录像按批大小 4 回放（第 4 行是补位行），画面和形状只画真实的 3 行。
//
// 部件 → 源码（nanovllm/ 下）
//   托盘                 一个张量：深灰名牌 = 变量名，纸白条 = 里面装的是什么，3 道横条 = 3 行（印着 A#1、B#1、C#1），
//                        横条里的小格 = 头（q 8 个、k/v 4 个），灰色底条 = 形状
//   hidden_states 托盘    Qwen3Model.forward / Qwen3DecoderLayer.forward 的 hidden_states   models/qwen3.py:178-183, 146-159
//   residual 托盘         同上的 residual；第 0 层前是 None（虚线框）                       models/qwen3.py:179, 152-155
//   算子盒（按段着色）    RMSNorm、qkv_proj、q/k_norm、旋转编码、flash-attn、o_proj、gate_up、SiluAndMul、down_proj、all_reduce、lm_head
//   28 块层号牌 + 套环    for layer in self.layers：当前层套环（换层那一步橙），走过的层浅橙     models/qwen3.py:170, 180-181
//   cos_sin_cache 表      旋转编码建好的表，按 positions 取行；28 层共用一张（get_rope 带 lru_cache） layers/rotary_embedding.py:29-35, 44-45, 51-59
//   Context 表            输入打包事先算好的 positions / block_tables / slot_mapping / context_lens  engine/model_runner.py:172-187
//   KV 缓存（5 行）       本层的 k_cache / v_cache：(5 块【假设】, 256 槽, 4 个 KV 头, 128)  engine/model_runner.py:113-121；layers/attention.py:10-40, 59-75
//   rank 1 的卡（灰底）    另一张 GPU 上的部分和，只为对照两卡相加                        layers/linear.py:152-156
//   run_model 牌 + 小人   rank 0 主线程只调一次 graph.replay()，不陪着算子走               engine/model_runner.py:200-212, 218
//
// 颜色按 model-spec 第十一节：橙 = 这一步读写的东西；浅橙 = 前几步写过 / 走过；金 = 已算定、不再变的值；
// 墨色牌 = 计算结果，用完就收；深灰白字 = 变量名；半透明 + 虚线 = 还不存在 / 已丢掉 / 假设。
// 数据：story.md 第 7.2 节（两卡、rank 0 视角）和第 7.7 节第 3 轮（A#1、B#1、C#1，位置 767、530、10，槽 767、786、1034），没改一个数。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, INK = K.INK;
  const LGREY = '#e9ecef', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', TRAIL = '#ffc9a8';
  const PADC = '#f1f3f5', FNC = K.shade(color, 1.65), SEG2 = '#e9ecef', SEG3 = '#dee2e6', ZONE = '#dfe3e8';
  // 段：前排台面底色、算子盒颜色、段名小牌（归一化和层外的步骤都用中性灰）
  const SEG = {
    attn: { mat: '#f8e3eb', op: '#e8b4c7', tab: '#d68aa6', name: '注意力' },
    mlp: { mat: '#dff2ea', op: '#a9d9c5', tab: '#76bfa2', name: 'MLP' },
    norm: { mat: PADC, op: MGREY, tab: '#ced4da', name: '归一化' },
  };

  // ── 尺寸
  const W = 22, D = 14.6, FT = 0.12, PT = FT + 0.04, Y = PT + 0.36;   // 地板；台面顶；箭头高度
  const A = -5.0, B = 0.6, C = 6.0, HT = -3.4, HB = HT + 3.2;         // 前排三列的中心 x；中排托盘的上沿、下沿
  const IDS_X = -9.6, POS_X = 4.55, TAB_X = 8.75, TOPZ = -7.0;        // input_ids、positions、cos/sin 表
  const RX = 7.05;                                                     // 右侧一列（Context 表、KV 缓存、rank 1 的卡）的中心 x
  const gx = (i) => -6.6 + 0.68 * (i % 7), gz = (i) => -5.9 + 0.62 * Math.floor(i / 7);   // 层号牌
  const FN = [0.3, -5.45], RUN = [-8.45, -6.35], MAN = [-10.25, -6.35];   // 此刻代码牌、run_model 牌、小人
  const ROWS = ['A#1', 'B#1', 'C#1'];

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
  // 套环：一圈细边框（不是整块垫板，几只托盘挨着时不会连成一片）
  function frame(w, d, col, t = 0.13) {
    const g = new THREE.Group();
    for (const [x, z, a, b] of [[0, -d / 2 + t / 2, w, t], [0, d / 2 - t / 2, w, t], [-w / 2 + t / 2, 0, t, d], [w / 2 - t / 2, 0, t, d]]) g.add(K.at(K.box(a, 0.06, b, col, 0.03, { edges: false }), x, 0, z));
    return noShadow(g);
  }
  const silkOn = (s) => { s.renderOrder = 3; return s; };   // 字画在半透明板之后，免得被盖淡
  // 一块印着字的平板，原点在底面中心；多行各占一等份。o.opacity 半透明，o.dash 虚线边
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(silkOn(K.silk(t, w - 0.14, (d - 0.06) / n, { ink })), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const GH = { opacity: 0.45, dash: DGREY };
  // 算子盒：厚板，顶上印字；seg = 所在的段（盒子着段色，靠镜头那条边的左端伸出段名小牌）；ghost = 假设里的算子
  function opBox(lines, w, d, ghost, seg) {
    const g = new THREE.Group(), h = 0.28, sg = SEG[seg];
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, sg ? sg.op : MGREY, 0.08, ghost ? { opacity: 0.45 } : undefined));
    if (sg) g.add(K.at(plate(sg.name, 1.5, 0.52, sg.tab, { h: 0.1, ink: INK }), -w / 2 + 0.75, 0, d / 2 + 0.24));
    if (ghost) g.add(K.at(dashRect(w - 0.08, d - 0.08, INK), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(silkOn(K.silk(t, w - 0.16, (d - 0.08) / n, { ink: INK })), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.08) / n)));
    return noShadow(g);
  }
  // 张量托盘，原点 = 上沿中点。o: { name, inline, label, segs, segCols, rowH, foot, w, ghost, read, hot, gold }
  // hot：3 道横条涂橙（这一步写的）；gold：涂金（算定的结果）。横条左端印 A#1、B#1、C#1（格子太窄时不印）。
  function tensor(o) {
    const g = new THREE.Group(), w = o.w ?? 4.6, gh = o.ghost ? GH : {};
    let z = 0;
    if (o.name && !o.inline) {
      const nw = o.nameW ?? Math.min(w, 0.27 * o.name.length + 0.6);
      g.add(K.at(plate(o.name, nw, 0.55, NAME, gh), -w / 2 + nw / 2, 0, 0.275));
      z = 0.6;
    }
    const label = [].concat(o.label), lh = o.labelH ?? (label.length > 1 ? 0.95 : 0.8);
    if (o.name && o.inline) {
      const nw = o.nameW ?? 0.9;
      g.add(K.at(plate(o.name, nw, lh, NAME, gh), -w / 2 + nw / 2, 0, z + lh / 2));
      g.add(K.at(plate(label, w - nw - 0.08, lh, PAPER, gh), (nw + 0.08) / 2, 0, z + lh / 2));
    } else g.add(K.at(plate(label, w, lh, PAPER, gh), 0, 0, z + lh / 2));
    z += lh + 0.1;
    const rows = o.rows ?? 3, rh = o.rowH ?? 0.36;
    const segs = Array.isArray(o.segs) ? o.segs : Array(o.segs || 1).fill(1 / (o.segs || 1));
    const fill = o.hot ? CALL : o.gold ? GOLD : null;
    for (let r = 0; r < rows; r++) {
      let x = -w / 2;
      segs.forEach((f, i) => {
        const sw = w * f, col = fill || (o.segCols && o.segCols[i]) || PAPER;
        g.add(K.at(K.box(Math.max(0.05, sw - 0.06), 0.1, rh, col, 0.03, o.ghost ? { opacity: 0.45 } : undefined), x + sw / 2, 0, z + rh / 2));
        if (i === 0 && sw >= 0.9 && !o.ghost) g.add(K.at(silkOn(K.silk(ROWS[r], 0.7, rh - 0.06, { ink: K.inkOn(col) })), x + 0.45, 0.112, z + rh / 2));
        x += sw;
      });
      z += rh + 0.04;
    }
    if (o.foot) {
      const fh = 0.5;
      if (Array.isArray(o.foot)) {
        let x = -w / 2;
        o.foot.forEach(([f, t]) => { const sw = w * f; g.add(K.at(plate(t, sw - 0.06, fh, LGREY, { ...gh, ink: INK }), x + sw / 2, 0, z + fh / 2)); x += sw; });
      } else g.add(K.at(plate(o.foot, w, fh, LGREY, { ...gh, ink: INK }), 0, 0, z + fh / 2));
      z += fh;
    }
    if (o.read) g.add(K.at(frame(w + 0.22, z + 0.2, CALL, 0.1), 0, 0, z / 2));
    return noShadow(g);
  }
  // 一维的小数组（input_ids / positions）：名牌 + 3 个格子 + 形状
  function vec(name, cells, read) {
    const g = new THREE.Group(), w = 2.2;
    g.add(K.at(plate(name, w, 0.55, NAME), 0, 0, 0.275));
    cells.forEach((t, i) => g.add(K.at(plate(t, w - 0.2, 0.7, PAPER, { h: 0.1 }), 0, 0, 0.6 + 0.77 * i + 0.35)));
    g.add(K.at(plate('(3,)', w, 0.45, LGREY, { ink: INK }), 0, 0, 0.6 + 2.31 + 0.225));
    if (read) g.add(K.at(frame(w + 0.36, 3.72, CALL), 0, 0, 1.68));
    return noShadow(g);
  }
  // cos_sin_cache：表按位置从小到大排；被取的那 3 行整行涂色、行上直接印"位置 ← 谁"，不会对错行
  const TROWS = [['0'], ['⋮'], ['10', 'C#1'], ['⋮'], ['530', 'B#1'], ['⋮'], ['767', 'A#1'], ['⋮']];
  const trowZ = (r) => TOPZ + 1.56 + 0.6 * r + 0.28, TB = TOPZ + 1.56 + 0.6 * TROWS.length;
  function table(mode) {
    const g = new THREE.Group(), w = 4.0;
    g.add(K.at(plate('cos_sin_cache', 3.0, 0.55, NAME), -w / 2 + 1.5, 0, 0.275));
    g.add(K.at(plate(['(40960, 1, 128)', '每行：64 个 cos ‖ 64 个 sin'], w, 0.9, PAPER), 0, 0, 0.6 + 0.45));
    TROWS.forEach(([t, who], r) => {
      const z = trowZ(r) - TOPZ, col = who && mode === 'hot' ? CALL : who && mode === 'trail' ? TRAIL : t === '⋮' ? LGREY : PAPER;
      g.add(K.at(plate(who ? `第 ${t} 行 ← ${who}` : t === '⋮' ? '⋮' : `第 ${t} 行`, w, 0.52, col, { h: 0.1 }), 0, 0, z));
    });
    if (mode === 'ring') g.add(K.at(frame(w + 0.36, TB - TOPZ + 0.36, CALL), 0, 0, (TB - TOPZ) / 2));
    return noShadow(g);
  }
  // Context 表：输入打包事先算好、放进 Context 的几样（每行一条序列；graph 的补位行不画）
  // hot：涂橙的列号；lens：是否摆出"长度"一列（第一次用到时才出现）
  const CTX_COLS = [['', 0.95], ['位置', 1.2], ['块表', 1.95], ['槽', 1.45], ['长度', 1.35]];
  const CTX_ROWS = [['A#1', '767', '[0, 1, 2]', '767', '768'], ['B#1', '530', '[0, 1, 3]', '786', '531'], ['C#1', '10', '[4, −1, −1]', '1034', '11']];
  const CTX_W = 7.1, CTX_RH = 0.58;
  const ctxRowZ = (r) => 0.6 + 0.6 + 0.05 + (CTX_RH + 0.06) * r + CTX_RH / 2;   // 相对表的上沿
  function ctxCols(lens) {      // 每列 { h 表头, w 宽, c 中心 x（相对表中心）}；"长度"一列不出现时其余几列撑满
    const cols = CTX_COLS.slice(0, lens ? 5 : 4), k = CTX_W / cols.reduce((s, c) => s + c[1], 0);
    let x = -CTX_W / 2;
    return cols.map(([h, cw]) => { const w = cw * k, c = x + w / 2; x += w; return { h, w, c }; });
  }
  function ctxTable(o) {
    const g = new THREE.Group();
    g.add(K.at(plate('Context：前向之前，输入打包放好的', 4.9, 0.55, NAME), -CTX_W / 2 + 2.45, 0, 0.275));
    ctxCols(o.lens).forEach(({ h, w, c: x }, c) => {
      if (h) g.add(K.at(plate(h, w - 0.06, 0.6, LGREY, { ink: INK }), x, 0, 0.6 + 0.3));
      CTX_ROWS.forEach((row, r) => {
        const col = c === 0 ? LGREY : (o.hot || []).includes(c) ? CALL : PAPER;
        g.add(K.at(plate(row[c], w - 0.06, CTX_RH, col, { h: 0.1, ink: c === 0 ? INK : undefined }), x, 0, ctxRowZ(r)));
      });
    });
    return noShadow(g);
  }
  const ctxX = (c, lens) => RX + ctxCols(lens)[c].c;
  const CTX_Z = -3.6;    // Context 表的上沿
  // 本层的 KV 缓存：5 行 = 5 个块；每行左边是块号和槽号范围，右边是这一块里装着谁的 K/V（宽度不按比例）
  const KV_BLK = [
    [[1, 's0…s255 · A、B 共用']],
    [[1, 's256…s511 · A、B 共用']],
    [[0.6, 'a0…a254'], [0.4, '767 · A#1', 'new']],
    [[0.38, 'b0…b17'], [0.36, '786 · B#1', 'new'], [0.26, '空', 'empty']],
    [[0.38, 'c0…c9'], [0.36, '1034 · C#1', 'new'], [0.26, '空', 'empty']],
  ];
  const KV_WHO = ['A、B 读', 'A、B 读', 'A 读', 'B 读', 'C 读'];
  const KV_RH = 0.9, KV_LW = 1.75;
  const kvRowZ = (b) => 0.62 + (KV_RH + 0.06) * b + KV_RH / 2;      // 相对缓存的上沿
  function kvCache(mode) {
    const g = new THREE.Group(), w = CTX_W, bw = w - KV_LW - 0.08;
    g.add(K.at(plate('k_cache / v_cache', 3.3, 0.55, NAME), -w / 2 + 1.65, 0, 0.275));
    g.add(K.at(plate('第 0 层 · (5, 256, 4, 128)', w - 3.4, 0.55, LGREY, { ink: INK }), 1.7, 0, 0.275));
    KV_BLK.forEach((segs, b) => {
      const z = kvRowZ(b), lo = b * 256;
      g.add(K.at(plate([`块 ${b}`, mode === 'read' ? KV_WHO[b] : `${lo}–${lo + 255}`], KV_LW, KV_RH, LGREY, { ink: INK }), -w / 2 + KV_LW / 2, 0, z));
      let x = -w / 2 + KV_LW + 0.08, readW = 0;
      segs.forEach(([f, t, kind]) => {
        const sw = bw * f;
        if (kind === 'empty') g.add(K.at(plate(t, sw - 0.06, KV_RH - 0.08, LGREY, { ...GH, ink: INK }), x + sw / 2, 0, z));
        else {
          const col = kind === 'new' ? (mode === 'write' ? CALL : TRAIL) : PAPER;
          g.add(K.at(plate(t, sw - 0.06, KV_RH - 0.08, col, { h: 0.1 }), x + sw / 2, 0, z));
          readW += sw;
        }
        x += sw;
      });
      if (mode === 'read') g.add(K.at(frame(readW + 0.06, KV_RH + 0.04, CALL, 0.08), -w / 2 + KV_LW + 0.08 + readW / 2 - 0.03, 0.03, z));
    });
    return noShadow(g);
  }
  const KV_Z = 0.3;      // KV 缓存的上沿
  const kvZ = (b) => KV_Z + kvRowZ(b), kvX = (b, s) => {          // 第 b 块第 s 段的中心 x
    const bw = CTX_W - KV_LW - 0.08;
    let x = RX - CTX_W / 2 + KV_LW + 0.08;
    for (let i = 0; i < s; i++) x += bw * KV_BLK[b][i][0];
    return x + bw * KV_BLK[b][s][0] / 2;
  };
  // rank 1 的卡：灰底一块，和 rank 0 的台面分开，只为对照"两卡相加"
  const ZW = 5.6, ZD = 3.3, ZX = 6.55, ZZ = 1.35;
  function zone() {
    const g = new THREE.Group();
    g.add(K.box(ZW, 0.05, ZD, ZONE, 0.12));
    g.add(K.at(plate('rank 1 的卡（另一张 GPU）', 3.9, 0.5, NAME), -ZW / 2 + 0.15 + 1.95, 0.05, -ZD / 2 + 0.38));
    return noShadow(g);
  }
  // 箭头：平躺在台面上方的一片（从斜上方看，朝哪个方向都认得出箭头）
  function arrow(dx, dz, col) {
    const len = Math.hypot(dx, dz), HL = Math.min(0.42, len * 0.5), hw = 0.08, HW = 0.24, s = new THREE.Shape();
    s.moveTo(0, -hw); s.lineTo(len - HL, -hw); s.lineTo(len - HL, -HW); s.lineTo(len, 0);
    s.lineTo(len - HL, HW); s.lineTo(len - HL, hw); s.lineTo(0, hw); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const m = K.solid(geo, col, { edges: false });
    m.rotation.y = Math.atan2(-dz, dx);
    return m;
  }
  function person(col) {
    const g = new THREE.Group();
    g.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    g.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    return g;
  }
  // 横幅：墨色底 + 纸白面（dash = 假设，面上描虚线）
  function banner(lines, w, d, dash) {
    const g = new THREE.Group();
    g.add(K.box(w, 0.06, d, INK, 0.08));
    g.add(K.at(plate(lines, w - 0.16, d - 0.16, PAPER, { h: 0.06, dash: dash ? INK : null }), 0, 0.06, 0));
    return noShadow(g);
  }

  // ── 常驻：地板、两块台面、run_model 牌和 rank 0 主线程（只发起一次 graph 回放，整场站在这里不动）
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  put(group, noShadow(K.box(W - 0.4, PT - FT, 3.4, PADC, 0.12)), 0, FT, -5.4);
  const frontPad = put(group, noShadow(K.box(W - 0.4, PT - FT, 10.75, PADC, 0.12)), 0, FT, 1.775);   // 前排台面：底色随段变
  put(group, plate(['run_model', 'graph.replay()'], 2.8, 1.3, FNC), RUN[0], PT, RUN[1]);
  put(group, person(CALL), MAN[0], PT, MAN[1]);

  // ── 条目（按状态建，用名字认；名字里带着内容，内容变了就换一件）
  function build(s, want) {
    const J = (o) => JSON.stringify(o);
    if (s.grid) {
      want('gtab', () => plate('self.layers · 28 层（for layer in …）', 4.7, 0.45, NAME), [-4.56, PT, -6.55]);
      for (let i = 0; i < 28; i++) {
        const done = s.done != null && i < s.done, cur = s.layer === i;
        want(`g${i}|${done ? 1 : 0}`, () => plate(String(i), 0.6, 0.52, done ? TRAIL : cur ? PAPER : LGREY, { ink: INK }), [gx(i), PT, gz(i)]);
      }
      if (s.layer != null) want('gring|' + (s.layerHot ? 1 : 0), () => frame(0.82, 0.7, s.layerHot ? CALL : DGREY, 0.1), [gx(s.layer), PT, gz(s.layer)]);
    }
    if (s.fn) want('fn|' + s.fn.join('|'), () => plate(s.fn, 4.6, 1.55, FNC), [FN[0], PT, FN[1]]);
    if (s.ids) want('ids|' + s.ids, () => vec('input_ids', ROWS, s.ids === 'read'), [IDS_X, PT, HT]);
    if (s.pos) want('pos|' + s.pos, () => vec('positions', ['A#1：767', 'B#1：530', 'C#1：10'], s.pos === 'read'), [POS_X, PT, TOPZ]);
    if (s.table) want('tab|' + s.table, () => table(s.table), [TAB_X, PT, TOPZ]);
    if (s.ctx) want('ctx|' + J(s.ctx), () => ctxTable(s.ctx), [RX, PT, CTX_Z]);
    if (s.kv) want('kv|' + s.kv, () => kvCache(s.kv), [RX, PT, KV_Z]);
    if (s.zone) want('zone', zone, [ZX, PT, ZZ]);
    if (s.H) {
      const o = { name: 'hidden_states', foot: '(3, 1024)', label: s.H.label, hot: s.H.hot, gold: s.H.gold, read: s.H.read };
      want('H|' + J(o), () => tensor(o), [A, PT, HT]);
    }
    if (s.R) {
      const o = s.R.none ? { name: 'residual', label: 'None', rows: 0, ghost: true }
        : { name: 'residual', foot: '(3, 1024)', label: s.R.label, hot: s.R.hot, read: s.R.read, ghost: s.R.ghost };
      want('R|' + J(o), () => tensor(o), [B, PT, HT]);
    }
    for (const it of s.items || []) {
      const [t, x, z] = it;
      if (t === 'op') want('op|' + (s.seg || '') + J(it.slice(3)), () => opBox(it[3], it[4], it[5], it[6], s.seg), [x, PT, z]);
      else if (t === 'ink') want('ink|' + J(it.slice(3)), () => plate(it[3], it[4], it[5], INK), [x, PT, z]);
      else if (t === 'gold') want('gold|' + J(it.slice(3)), () => plate(it[3], it[4], it[5], GOLD, { h: 0.12 }), [x, PT, z]);
      else if (t === 'ghost') want('ghost|' + J(it.slice(3)), () => plate(it[3], it[4], it[5], LGREY, GH), [x, PT, z]);
      else if (t === 'ban') want('ban|' + J(it.slice(3)), () => banner(it[3], it[4], it[5], it[6]), [x, PT, z]);
      else if (t === 'ten') want('ten|' + it[3] + '|' + J(it[4]), () => tensor(it[4]), [x, PT + (it[5] || 0), z]);
      else if (t === 'arr') want('arr|' + J(it), () => noShadow(arrow(it[3] - x, it[4] - z, it[5] || CALL)), [x, Y, z]);
    }
    if (s.hypo) want('hypoF', () => dashRect(W - 0.3, D - 0.3, INK, 0.1), [0, PT + 0.01, 0]);
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    K.paint(frontPad, (SEG[(state || {}).seg] || SEG.norm).mat);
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

  // ── 前排要用的几样（位置一次算好，几步共用）
  const top = (x, z, dy = 0.14) => [x, PT + dy, z];
  const Hlab = top(A + 1.9, HT + 1.0), Rlab = top(B + 1.9, HT + 1.0);    // 名字板右端，不压中间的字
  const F_OP = 1.25, F_T = 2.6;                                          // 前排：单列算子盒的中心 z、它下面那只托盘的上沿
  const QKV = { name: 'qkv', label: '(3, 2048)', segs: [0.5, 0.25, 0.25], segCols: [PAPER, SEG2, SEG3], foot: [[0.5, 'q · 1024'], [0.25, 'k · 512'], [0.25, 'v · 512']] };
  const SMALL = { inline: true, w: 4.4, rowH: 0.32 };
  const qT = (lab, extra = {}) => ({ ...SMALL, name: 'q', label: ['(3, 8, 128)', lab], segs: 8, ...extra });
  const kT = (lab, extra = {}) => ({ ...SMALL, name: 'k', label: ['(3, 4, 128)', lab], segs: 4, ...extra });
  const vT = (extra = {}) => ({ ...SMALL, name: 'v', label: ['(3, 4, 128)', '不归一化、不旋转'], segs: 4, ...extra });
  const QZ = 0.5, KZ = 2.82, VZ = 5.14;                                  // q、k、v 的上沿
  const qkvR = B + 2.2, cL = C - 2.2;                                    // q/k/v 托盘的右沿、C 列的左沿
  const O = (extra = {}) => ({ ...SMALL, w: 4.4, name: 'o', label: ['(3, 1, 8, 128)', '每条序列 1 个查询'], segs: 8, ...extra }), OZ = 4.95;
  const Y0 = (extra = {}) => ({ ...SMALL, w: 4.6, name: 'y', label: ['rank 0 的部分和', '(3, 1024)'], ...extra });
  const Y1 = (extra = {}) => ({ ...SMALL, w: 4.6, name: 'y', label: ['rank 1 的部分和', '(3, 1024)'], ...extra });
  const GU = { name: 'gate_up', label: '(3, 3072)', segs: [0.5, 0.5], segCols: [PAPER, SEG2], foot: [[0.5, 'gate · 1536'], [0.5, 'up · 1536']] };
  const XACT = (extra = {}) => ({ name: 'x', label: 'silu(gate) × up', foot: '(3, 1536)', w: 4.4, ...extra }), XZ = 2.85;
  const cosP = ['gold', C, 1.0, 'cos (3, 1, 64)', 4.2, 0.85], sinP = ['gold', C, 2.05, 'sin (3, 1, 64)', 4.2, 0.85];
  // 单列：上面的托盘 → 算子盒 → 下面的托盘
  const down = (x) => [['arr', x, HB + 0.05, x, F_OP - 0.6], ['arr', x, F_OP + 0.6, x, F_T - 0.05]];
  // 加残差 + 归一化的算子盒：横跨两只托盘下方
  const ADD = (lines) => ['op', -2.2, 1.55, lines, 7.6, 1.6];
  const toAdd = [['arr', -4.4, HB + 0.05, -4.4, 0.7], ['arr', -0.6, HB + 0.05, -0.6, 0.7]];
  const addToR = ['arr', 1.0, 0.7, 1.0, HB + 0.05], addToH = ['arr', -5.8, 0.7, -5.8, HB + 0.05];
  // 两卡相加：rank 0 的 y（A 列）+ rank 1 的 y（右边灰底）→ all_reduce 盒（B 列）→ hidden_states
  const Y_Z = 0.6, AR = ['op', B, 1.25, ['all_reduce', '两卡的 y 逐个相加'], 4.4, 1.3];
  const sumIn = [['arr', A + 2.35, 1.25, B - 2.25, 1.25], ['arr', ZX - 2.35, 1.25, B + 2.25, 1.25], ['arr', B - 1.2, 0.55, A + 1.6, HB + 0.1]];

  // ── 每一步的底子
  const fnModel = ['Qwen3Model.forward', '第 3 轮 · 录像里的这一段'];
  const fnLayer = (l, w) => ['Qwen3DecoderLayer.forward', '第 ' + l + ' 层 · ' + w];
  const fnAttn = ['Qwen3Attention.forward', '第 0 层 · self_attn'];
  const L0 = { grid: 1, layer: 0 };
  const e = 'e', ne = 'norm(e)', a0 = 'a₀', ea = 'e + a₀', nea = 'norm(e + a₀)', m0 = 'm₀';
  const ATT = { ...L0, seg: 'attn', fn: fnAttn, H: { label: ne }, R: { label: e } };
  const MLP = { ...L0, seg: 'mlp', fn: fnLayer(0, 'mlp'), R: { label: ea } };
  const VW = [-7.5, -3.65, 3.1, 2.55, 1.0];                              // 两只托盘 + 它们下面的加法盒
  const fnStore = ['Attention.forward', '第 0 层 · 先写缓存'], fnRead = ['Attention.forward', '第 0 层 · decode 分支'];

  const steps = [
    { title: '进来 3 个 token',
      text: '这是第 3 轮（引擎主循环第 3 次调 step()，一次 decode）里的一次模型前向。输入打包已经备好两样：input_ids 是 A、B、C 上一轮各自刚采到的 token（A#1、B#1、C#1），positions 是它们在各自序列里的位置（从 0 数：767、530、10）。这次前向不是一行行跑 Python：开机时已把整段前向"录"成 CUDA graph（把一串 GPU 操作录下来，之后整段重放）。现在 rank 0 主线程在 run_model 里把输入抄进录像的固定缓冲，调一次 graph.replay()，GPU 就照录像把所有算子跑一遍（条件：没开 enforce_eager、批不超过 512，model_runner.py:197）。',
      code: ['nanovllm/engine/model_runner.py', 200, 211],
      view: [-10.9, -7.2, 5.9, 0.1, 1.2],
      state: { grid: 1, fn: fnModel, ids: 1, pos: 1 },
      notes: [
        { at: top(RUN[0] + 1.15, RUN[1], 0.2), title: '小人在做什么', text: 'replay() 只是把整段录像排进 GPU 的队列，马上就返回【外部：CUDA 对 CPU 是异步的】；主线程接着调输出层和采样器（同样只是把活排给 GPU），到 .tolist()（model_runner.py:218）才停下来等 GPU 算完。所以之后各步小人都不动：GPU 一个个算子往下跑，CPU 不跟着走。rank 1 的主线程同样只回放它那份。' },
        { at: top(FN[0] + 2.0, FN[1], 0.2), title: '淡紫牌', text: '此刻 GPU 执行到录像里的哪段代码，之后每步换一块。代码里只有 Qwen3 这一个模型类，ModelRunner 直接建它（model_runner.py:31）。' },
        { at: top(IDS_X + 0.8, HT + 1.72), title: 'input_ids', text: 'decode 时每条序列只送 1 个 token，所以只有 3 行。录像按批大小 1、2、4、8、16… 各录一段（model_runner.py:234），批大小 3 回放的是按 4 录的那段（:202）：录像里每个张量其实都是 4 行，第 4 行是补位行（槽号填 −1、长度填 0，:206-209，算完丢掉）。画面和形状只写真实的 3 行。' },
      ] },
    { title: '词嵌入：查出 (3, 1024)',
      text: 'hidden_states = embed_tokens(input_ids)：每个 token 号在词表里查出一行 1024 个数（hidden 1024），3 个 token 得到 (3, 1024)，记作 e。托盘里印着 A#1、B#1、C#1 的 3 道横条就是这 3 行。词表切成两半放在两张卡上：每卡只查自己那半本，查不到的那行清零，再用 all_reduce 把两卡相加（不是拼）——细节在"词表并行"零件里。',
      code: ['nanovllm/models/qwen3.py', 178, 178],
      view: [-10.9, -3.65, -2.5, 2.4, 1.0],
      state: { grid: 1, fn: fnModel, ids: 'read', H: { label: e, hot: 1 },
        items: [['op', -9.5, 1.5, ['embed_tokens', '查表 · 细节在词表并行'], 2.8, 1.3], ['arr', -9.5, -0.0, -9.5, 0.8], ['arr', -8.05, 1.2, -6.6, HB + 0.05],
          ['ink', A + 0.4, 1.6, ['每个 token 一行 1024 个数', '(3,) → (3, 1024)'], 3.8, 1.3]] },
      notes: [
        { at: Hlab, title: 'e', text: '嵌入结果的简称。之后的残差都从它开始往上加。' },
        { at: top(A + 0.6, HT + 1.68 + 0.4), title: '一道横条 = 一个 token', text: '橙色 = 这一步写的。从上到下是 A#1、B#1、C#1 各自的 1024 个数。' },
      ] },
    { title: '残差先是空，进第 0 层',
      text: 'residual = None：残差这个变量先是空的（虚线框 = 还不存在）。然后 for 循环把 28 个解码层逐个走一遍。每层收三样：positions、hidden_states、residual；交回两样：新的 hidden_states 和新的 residual。现在 layer 指向第 0 层。',
      code: ['nanovllm/models/qwen3.py', 179, 181],
      view: [-7.5, -6.95, 3.1, 0.0, 1.0],
      state: { ...L0, layerHot: 1, fn: fnModel, H: { label: e }, R: { none: 1 } },
      notes: [
        { at: Rlab, title: 'residual = None', text: '第 0 层要靠它判断"前面还没有残差"。' },
        { at: top(gx(0), gz(0)), title: 'layer = 第 0 层', text: '28 层结构相同、权重各一份；上一层交回的两样直接喂下一层。' },
      ] },
    { title: '第 0 层：残差 = 原输入',
      text: '进第 0 层先看残差：是 None，走第 153 行。这一行同时给两个变量赋值：residual 指向原来的输入 e（同一个张量，不复制），hidden_states 换成 e 归一化后的结果。这一步先看残差：它把 e 留住，后面注意力和 MLP 都不碰它。',
      code: ['nanovllm/models/qwen3.py', 152, 153],
      view: VW,
      state: { ...L0, seg: 'norm', fn: fnLayer(0, 'input_layernorm'), H: { label: e, read: 1 }, R: { label: e, hot: 1 },
        items: [['arr', A + 2.35, HT + 1.0, B - 2.35, HT + 1.0], ['ink', -2.2, 1.45, ['residual 是 None', '→ residual = hidden_states（同一个 e）'], 7.6, 1.4]] },
      notes: [
        { at: Rlab, title: 'residual = e', text: '橙色 = 这一步写的。e 现在被两个名字指着。' },
        { at: top(1.3, 1.45, 0.12), title: '计算结果', text: '另一半（hidden_states 换成归一化结果）是下一步。' },
      ] },
    { title: 'RMSNorm：除以均方根',
      text: 'input_layernorm 是 RMSNorm：每个 token 那一行 1024 个数，先算平方的均值 var，再整行乘 1/√(var + eps)，让这一行的均方根变成 1，最后逐维乘一个学到的权重 weight（1024 个数）。eps 防止除以 0（Qwen3-0.6B 配置里是 1e-6【外部】）。中间转成 float32 算，转回原来的 bf16【外部：Qwen3-0.6B 的配置】之后再乘权重（第 25 行）。结果还是 (3, 1024)，记作 norm(e)。',
      code: ['nanovllm/layers/layernorm.py', 17, 26],
      view: [-7.5, -3.65, 3.1, 3.8, 1.0],
      state: { ...L0, seg: 'norm', fn: ['RMSNorm.rms_forward', '第 0 层 · input_layernorm'], H: { label: ne, hot: 1 }, R: { label: e },
        items: [['op', A, 2.35, ['① 转成 float32', '② var = 每行平方的均值', '③ 整行乘 1/√(var + eps)', '④ 转回 bf16，乘 weight'], 4.6, 2.6],
          ['arr', A - 1.4, HB + 0.05, A - 1.4, 1.0], ['arr', A + 1.4, 1.0, A + 1.4, HB + 0.05], ['ink', B, 1.75, ['var：每行一个数', '形状 (3, 1)'], 4.4, 1.3]] },
      notes: [
        { at: top(A + 2.0, 2.35, 0.3), title: '四步', text: '只看一行：1024 个数平方、取平均、加 eps 开方取倒数、乘回去，再乘权重。' },
        { at: top(B + 1.9, 1.75), title: 'var (3, 1)', text: 'A#1、B#1、C#1 各自一个均值，各归一化各的。' },
        { at: Hlab, title: 'hidden_states = norm(e)', text: '第 153 行左边那一半。residual 还是 e。' },
      ] },
    { title: 'QKV 投影：(3, 2048)',
      text: '进注意力。qkv_proj 一次把 q、k、v 三个投影一起算。它切的是输出维（weight 形状是 (输出, 输入)，切第 0 维）：全模型 4096 个输出，每卡 weight 是 (2048, 1024)，(3, 1024) 乘过去得到 (3, 2048)。2048 = 8 个头 × 128（q）+ 4 个 KV 头 × 128（k）+ 4 × 128（v）——全模型 16 个头、8 个 KV 头【外部：Qwen3-0.6B 的配置】，两卡各管一半。这一步两卡不通信，细节在"并行线性层"零件里。',
      code: ['nanovllm/models/qwen3.py', 77, 77],
      view: [-7.5, -3.65, -2.5, 6.0, 1.0],
      state: { ...ATT, H: { label: ne, read: 1 },
        items: [['op', A, F_OP, ['qkv_proj：切输出维', '每卡 weight (2048, 1024)'], 4.6, 1.1], ...down(A), ['ten', A, F_T, 'qkv', { ...QKV, hot: 1 }]] },
      notes: [
        { at: top(A - 0.4, F_T + 2.95), title: 'q 1024 · k 512 · v 512', text: 'q 8 个头、k 和 v 各 4 个头，每个头 128 维。' },
        { at: top(A + 1.95, F_OP, 0.3), title: '一次算三个', text: '三个投影的权重拼成一张，乘一次就够。' },
      ] },
    { title: '切开，再分成头',
      text: 'split 按 [1024, 512, 512] 把每行切成三段：q、k、v。再用 view 把一行拆成"头"：q 是 8 个头 × 128 维 → (3, 8, 128)；k、v 各 4 个头 → (3, 4, 128)。只是换个看法，数据不动。每卡 8 个查询头共用 4 个 KV 头：两个查询头配一个 KV 头【外部：分组查询注意力，配法由 flash-attn 处理，本仓库只把头数不同的 q 和 k、v 传进去】。',
      code: ['nanovllm/models/qwen3.py', 78, 81],
      view: [-7.5, 0.3, 3.0, 7.4, 1.0],
      state: { ...ATT,
        items: [['ten', A, F_T, 'qkv', { ...QKV, read: 1 }], ['ten', B, QZ, 'q', qT('刚切出来', { hot: 1 })], ['ten', B, KZ, 'k', kT('刚切出来', { hot: 1 })], ['ten', B, VZ, 'v', vT({ hot: 1 })],
          ['arr', A + 2.35, 3.4, B - 2.25, QZ + 0.5], ['arr', A + 2.35, 4.0, B - 2.25, KZ + 0.5], ['arr', A + 2.35, 4.6, B - 2.25, VZ + 0.5]] },
      notes: [
        { at: top(B - 1.2, QZ + 1.5), title: '8 个头', text: '横条里的小格就是头。全模型 16 个头按卡数平分，所以头数和 KV 头数都要能被卡数整除（qwen3.py:31, 34）；Config 还限定卡数 1–8（config.py:23）。' },
        { at: top(B - 0.5, KZ + 1.5), title: 'k：4 个 KV 头', text: 'Qwen3-0.6B 有 8 个 KV 头【外部：模型配置】，两卡各 4 个。' },
      ] },
    { title: 'q、k 各自再归一化',
      text: 'Qwen3 这里多一步【外部：模型结构】：q、k 在每个头里再做一次 RMSNorm（和前面同一个类，只是长度是 head_dim 128），v 不做。源码用 qkv_bias 当开关：qkv 没有偏置时才建 q_norm、k_norm（第 68-70 行）并在这里调用。这只是代码写的条件，不是数学上"没偏置就要归一化"；Qwen3-0.6B 的配置 attention_bias = false【外部】，所以会走这一步。形状不变。',
      code: ['nanovllm/models/qwen3.py', 82, 84],
      view: [-1.9, 0.3, 8.3, 5.2, 1.0],
      state: { ...ATT,
        items: [['ten', B, QZ, 'q', qT('归一化后', { hot: 1 })], ['ten', B, KZ, 'k', kT('归一化后', { hot: 1 })], ['ten', B, VZ, 'v', vT()],
          ['op', C, 2.6, ['q_norm / k_norm', '每个头的 128 个数', '各做一次 RMSNorm'], 4.2, 2.6], ['arr', cL - 0.05, QZ + 1.0, qkvR + 0.1, QZ + 1.0], ['arr', cL - 0.05, KZ + 1.0, qkvR + 0.1, KZ + 1.0]] },
      notes: [
        { at: top(B + 1.85, QZ + 0.48), title: 'q 归一化后', text: '8 个头 × 3 行 = 24 次 RMSNorm，每次 128 个数。' },
        { at: top(B + 1.85, VZ + 0.48), title: 'v 不做', text: '源码只对 q、k 调用（qwen3.py:83-84）。【推断】归一化 q、k 是为了稳住 q·k 点积的大小，v 不参与点积。' },
      ] },
    { title: '按位置查 cos/sin 表',
      text: '旋转位置编码（RoPE）按位置给 q、k 转一个角度。cos_sin_cache 是建模型时算好的表：每个位置一行，前 64 个是 cos、后 64 个是 sin，共 40960 行（模型支持的最大位置数【外部：模型配置】）。按 positions [767, 530, 10] 取出 3 行，切成 cos、sin 各 (3, 1, 64)。中间那个 1 是给"头"留的：同一个 token 的所有头用同一行。',
      code: ['nanovllm/layers/rotary_embedding.py', 44, 45],
      view: [3.2, -7.25, 11.0, 2.6, 1.2],
      state: { ...ATT, fn: ['RotaryEmbedding.forward', '第 0 层 · rotary_emb'], pos: 'read', table: 'hot',
        items: [['arr', POS_X + 1.2, TOPZ + 1.6, TAB_X - 2.1, TOPZ + 1.6], cosP, sinP, ['arr', 7.4, TB + 0.05, 7.4, 0.5]] },
      notes: [
        { at: top(TAB_X + 1.75, trowZ(6)), title: '取出的 3 行', text: '按 positions 取出第 767、530、10 行（橙色），每行前 64 个数是 cos、后 64 个是 sin。' },
        { at: top(C + 1.85, 1.0), title: 'cos、sin', text: '金色 = 已算定、不再变的值：这张表建模型时就算好了，前向里只查不算。' },
        { at: top(TAB_X + 1.8, TOPZ + 1.05), title: '28 层共用这一张', text: '每层建注意力时都调 get_rope(128, 128, 40960, θ)，它带 @lru_cache(1)，参数相同就返回同一个对象（rotary_embedding.py:51-59）：全模型只有这一张，40960 × 128 个 float32 = 20 MiB。' },
      ] },
    { title: '转一转 q 和 k',
      text: 'apply_rotary_emb 把每个头的 128 维劈成前后两半 x1、x2，用同一位置的 cos、sin 做一次二维旋转，再拼回去。同一个 token 的 8 个 q 头（k 是 4 个）用同一组角度；位置不同角度就不同。转过之后 q、k 的点积只和两个 token 的位置差有关，注意力就能读出它们隔得多远【外部：RoPE 的数学性质】。形状不变，v 不转。',
      code: ['nanovllm/layers/rotary_embedding.py', 6, 14],
      view: [-1.9, 0.3, 8.3, 5.2, 1.0],
      state: { ...ATT, fn: ['RotaryEmbedding.forward', '第 0 层 · rotary_emb'],
        items: [['ten', B, QZ, 'q', qT('已旋转', { hot: 1 })], ['ten', B, KZ, 'k', kT('已旋转', { hot: 1 })], ['ten', B, VZ, 'v', vT()], cosP, sinP,
          ['ink', C, 4.1, ['x1 = 前 64 维，x2 = 后 64 维', 'y1 = x1·cos − x2·sin', 'y2 = x2·cos + x1·sin'], 4.4, 1.8], ['arr', cL + 0.1, 1.2, qkvR + 0.1, 1.2], ['arr', cL + 0.1, 2.3, qkvR + 0.1, KZ + 0.6]] },
      notes: [
        { at: top(C + 1.95, 4.1), title: '二维旋转', text: '每对 (x1[i], x2[i]) 转一个角度；64 对的转速各不相同。' },
        { at: top(B + 1.85, KZ + 0.48), title: 'k 也转', text: '转过的 k 接着写进 KV 缓存，以后别的 token 读到它时已带着位置。' },
      ] },
    { title: '回看：位置、槽和块表',
      text: '注意力要先把新 k、v 写进 KV 缓存，写到哪由前向之前的输入打包（prepare_decode）算好、放进 Context。先分清三个词。位置：token 在它那条序列里是第几个（从 0 数）。块表：这条序列"第几段 256 个 token → 放在哪个物理块"的翻译表。槽：KV 缓存里的物理地址，槽号 = 块号 × 256 + 块内第几格。A#1 位置 767，在 A 的第 2 段（从 0 数）第 255 格，块表第 2 项是块 2，所以槽也是 767——只是凑巧；B#1 位置 530，第 2 段第 18 格，B 的第 2 项是块 3，槽 = 3 × 256 + 18 = 786；C#1 在块 4，槽 1034。',
      code: ['nanovllm/engine/model_runner.py', 177, 181],
      view: [3.2, -3.75, 10.8, 3.0, 1.0],
      state: { ...ATT, fn: ['ModelRunner.prepare_decode', '回看：前向之前'], ctx: { hot: [3] },
        items: [['ink', RX, 1.75, ['槽 = 块表最后一项 × 256 + 最后一块已有 token 数 − 1', 'A#1：2 × 256 + 256 − 1 = 767', 'B#1：3 × 256 + 19 − 1 = 786', 'C#1：4 × 256 + 11 − 1 = 1034'], CTX_W, 2.2]] },
      notes: [
        { at: top(ctxX(3) + 0.5, CTX_Z + ctxRowZ(1)), title: '槽 ≠ 位置', text: 'B#1 位置 530、槽 786：位置是序列里的第几个，槽是缓存里的地址，中间隔着块表。' },
        { at: top(ctxX(2) + 0.75, CTX_Z + ctxRowZ(0)), title: '块表', text: 'A、B 的前两项都是块 0、1：A、B 开头那 512 个 token【假设】逐个相同（同一段系统提示，记作 S），B 在第 2 轮命中了 A 算好的 S，两条序列共用这两块（见"块管理器"零件）。C 后面的 −1 是补齐成一样长的空位（model_runner.py:125）。' },
      ] },
    { title: '先写：k、v 进缓存',
      text: '进注意力层（Attention.forward）。缓存不空，先调 store_kvcache：k 的第 i 行（4 个头 × 128 = 512 个数）写到 k_cache 的槽 slot_mapping[i]，v 同样写进 v_cache 的同一个槽。k_cache、v_cache 是这一层自己的那一份，形状 (5 块【假设】, 256 槽, 4 个 KV 头, 128)，28 层各一份（model_runner.py:119-120）。块 0、1 里是 S（A、B 共有的那 512 个 token，见上一步）的 K/V（A 第 1 轮写的，B 借用），块 2 里是 A 第 2 轮写的 a0…a254，块 3、4 是 B、C 第 2 轮写的。',
      code: ['nanovllm/layers/attention.py', 59, 63],
      view: [2.0, 0.2, 10.8, 7.2, 1.0],
      state: { ...ATT, fn: fnStore, ctx: { hot: [3] }, kv: 'write',
        items: [['ten', B, QZ, 'q', qT('已旋转')], ['ten', B, KZ, 'k', kT('已旋转', { read: 1 })], ['ten', B, VZ, 'v', vT({ read: 1 })],
          ['arr', qkvR + 0.2, KZ + 1.2, RX - CTX_W / 2 - 0.05, KV_Z + kvRowZ(3)], ['arr', qkvR + 0.2, VZ + 1.2, RX - CTX_W / 2 - 0.05, KV_Z + kvRowZ(4)],
          ['ink', RX, 6.45, ['store_kvcache：第 i 行 → 槽 slot_mapping[i]', '补位行（第 1 步）槽号 −1：内核直接跳过（attention.py:23）'], CTX_W, 1.3]] },
      notes: [
        { at: top(kvX(3, 1) + 0.75, kvZ(3)), title: 'B#1 → 槽 786', text: '块 3 的第 18 格（从 0 数）。前面 768–785 是 B 第 2 轮写的 b0…b17。' },
        { at: top(kvX(2, 1) + 0.85, kvZ(2)), title: '块 2 写满', text: 'A#1 占的是块 2 的最后一格（第 255 格），块 2 从此装满 256 个。' },
        { at: top(RX + 3.35, KV_Z + 0.275), title: '5 块是假设', text: '演示只设了 5 块【假设】，好把每一块都画出来。真实块数由开机时的空闲显存算出（model_runner.py:113），一般是几百到几千块【推断，取决于显卡】。' },
      ] },
    { title: '再读：按块表读历史',
      text: '写完再算注意力。decode 时每条序列只有 1 个查询，q.unsqueeze(1) 给它加一维：(3, 1, 8, 128)。flash_attn_with_kvcache 照 Context 里的块表和长度 [768, 531, 11]，去缓存里读每条序列自己的全部 K/V：A 读块 0、1、2 共 768 个槽；B 读块 0、1 和块 3 的前 19 个，共 531；C 读块 4 的前 11 个。每个查询只和自己序列的键算注意力，输出 o 和这个 q 同形：(3, 1, 8, 128)。细节在"Attention"零件里。',
      code: ['nanovllm/layers/attention.py', 71, 75],
      view: [1.3, 0.2, 10.8, 7.2, 1.0],
      state: { ...ATT, fn: fnRead, ctx: { lens: 1, hot: [2, 4] }, kv: 'read',
        items: [['ten', B, QZ, 'q', qT('已旋转', { read: 1 })], ['op', RX, 6.45, ['flash_attn_with_kvcache(q.unsqueeze(1), …)', '长度 768 / 531 / 11 → o (3, 1, 8, 128)'], CTX_W, 1.3],
          ['arr', qkvR + 0.15, 2.2, RX - CTX_W / 2 - 0.05, 6.0], ['arr', RX - CTX_W / 2 - 0.05, 6.8, qkvR + 0.15, OZ + 1.0], ['ten', B, OZ, 'o', O({ hot: 1 })]] },
      notes: [
        { at: top(RX + 3.3, 6.75, 0.3), title: '长度 768 / 531 / 11', text: 'Context 里的 context_lens：每条序列算上这个新 token 一共几个。A 的 768 已经算上 A#1 自己（槽 767），所以要先写后读，它才看得到自己。' },
        { at: top(RX - CTX_W / 2 + KV_LW - 0.2, KV_Z + kvRowZ(1)), title: '谁读哪几块', text: '块 0、1 被 A、B 两条序列读：同一份 S 的 K/V，只存了一次。B 读块 3 只读到槽 786 为止，后面的"空"不读。' },
        { at: top(B + 1.85, QZ + 0.48), title: 'k、v 托盘收掉了', text: 'decode 分支只把 q 和缓存交给 flash-attn，不再用 k、v 张量本身。8 个查询头配 4 个 KV 头的读法由 flash-attn 处理【外部】。' },
      ] },
    { title: 'o_proj：本卡的部分和',
      text: '先把 o 展平（qwen3.py:87 的 o.flatten(1, -1)）：1 × 8 × 128 = 1024，变成 (3, 1024)，8 个头的输出首尾相接，只是换个看法。再乘 o_proj：它切的是输入维（weight 的第 1 维）——全模型 weight 是 (1024 输出, 2048 输入)，每卡 (1024, 1024)，正好对上这张卡 8 个头的 1024 维。乘出的 y 已是 (3, 1024)，但只是部分和：另外 8 个头的贡献在 rank 1 的卡上。',
      code: ['nanovllm/layers/linear.py', 152, 153],
      view: [-7.5, 0.3, 3.0, 7.3, 1.0],
      state: { ...ATT, fn: ['RowParallelLinear.forward', '第 0 层 · o_proj'],
        items: [['ten', B, OZ, 'o', O({ read: 1 })], ['op', A, 4.45, ['o.flatten → (3, 1024)', 'o_proj：切输入维', '每卡 weight (1024, 1024)'], 4.4, 1.7], ['arr', B - 2.3, OZ + 0.6, A + 2.25, 4.75],
          ['arr', A, 3.55, A, 2.8], ['ten', A, Y_Z, 'y0', Y0({ hot: 1 })]] },
      notes: [
        { at: top(A + 1.95, Y_Z + 0.48), title: '部分和', text: '另一半 8 个头 × 另一半权重，在 rank 1 上同时算。' },
        { at: top(A + 1.95, 4.45, 0.3), title: '切输入维', text: 'weight 形状是 (输出, 输入)。两卡各拿输入维的一半（各 1024），所以每卡只要自己那 8 个头的输出，中间不用先交换（细节在并行线性层）。' },
      ] },
    { title: 'all_reduce：两卡相加 → a₀',
      text: 'all_reduce 让两张卡把各自的 y 逐个相加，加完两边拿到同一个完整结果，记作 a₀（第 0 层注意力的输出）。这是本层第一次卡间通信，走 NCCL：会合的是两张 GPU 上的内核【外部：NCCL 对 CPU 是异步的】，两个主线程都不在这里——rank 0 主线程只在 .tolist() 处等（见第 1 步），rank 1 的派完活就回去等下一轮。self_attn 返回，hidden_states 换成 a₀。',
      code: ['nanovllm/layers/linear.py', 154, 156],
      view: [-7.6, -3.65, 9.5, 3.2, 1.2],
      state: { ...L0, seg: 'attn', fn: ['RowParallelLinear.forward', '第 0 层 · o_proj'], H: { label: a0, hot: 1 }, R: { label: e }, zone: 1,
        items: [['ten', A, Y_Z, 'y0', Y0({ read: 1 })], ['ten', ZX, Y_Z + 0.1, 'y1', Y1({ read: 1 }), 0.05], AR, ...sumIn] },
      notes: [
        { at: top(ZX, ZZ + 1.0, 0.2), title: 'rank 1 的卡', text: '另一张 GPU 上同时算着另外 8 个头，得到它那份部分和。灰底单独画开，表示它不在 rank 0 这张卡上。' },
        { at: top(B + 1.95, 1.25, 0.3), title: '在 GPU 之间相加', text: '两卡的内核在这里会合；没有小人站在这里。' },
        { at: Hlab, title: 'hidden_states = a₀', text: 'residual 还是 e，注意力一路没碰它。' },
      ] },
    { title: '先把残差加上',
      text: '第 157 行：post_attention_layernorm(hidden_states, residual)。带着 residual 调用时走 add_rms_forward：先把注意力输出 a₀ 和残差 e 逐个相加（转成 float32 加），这个和存成新的残差 e + a₀。这就是"残差连接"：每段的输出加回主干上。',
      code: ['nanovllm/layers/layernorm.py', 34, 36],
      view: VW,
      state: { ...L0, seg: 'norm', fn: ['RMSNorm.add_rms_forward', '第 0 层 · post_attention_layernorm'], H: { label: a0, read: 1 }, R: { label: ea, hot: 1 },
        items: [ADD(['① x = a₀ + e', '② residual = x（存回 bf16）']), ...toAdd, addToR] },
      notes: [
        { at: Rlab, title: 'residual = e + a₀', text: '新的残差。旧的 e 这一层里之后不再用到。' },
        { at: top(1.3, 1.55, 0.3), title: '一个函数里', text: '加法和下一步的归一化写在同一个 @torch.compile 函数里。' },
      ] },
    { title: '再归一化',
      text: '同一个函数接着对这个和做 RMSNorm（和第 0 层开头一样的四步），结果交给 hidden_states：norm(e + a₀)。函数一次交回两样：归一化结果和新残差。',
      code: ['nanovllm/layers/layernorm.py', 37, 40],
      view: VW,
      state: { ...L0, seg: 'norm', fn: ['RMSNorm.add_rms_forward', '第 0 层 · post_attention_layernorm'], H: { label: nea, hot: 1 }, R: { label: ea },
        items: [ADD(['③ var = x 每行平方的均值', '④ 乘 1/√(var + eps)，再乘 weight']), addToH] },
      notes: [
        { at: Hlab, title: 'hidden_states = norm(e + a₀)', text: '归一化的是加完残差的和，不是 a₀ 本身。' },
      ] },
    { title: 'gate_up：(3, 3072)',
      text: '进 MLP。第一个矩阵 gate_up_proj 把 gate、up 两个投影并在一起算。它和 qkv_proj 一样切输出维：本卡 weight 是 (3072, 1024)，3072 = gate 1536 + up 1536（全模型 MLP 中间维 3072【外部】，两卡各一半）。(3, 1024) → (3, 3072)，不通信。',
      code: ['nanovllm/models/qwen3.py', 113, 114],
      view: [-7.5, -3.65, -2.5, 6.0, 1.0],
      state: { ...MLP, H: { label: nea, read: 1 },
        items: [['op', A, F_OP, ['gate_up_proj：切输出维', '每卡 weight (3072, 1024)'], 4.6, 1.1], ...down(A), ['ten', A, F_T, 'gu', { ...GU, hot: 1 }]] },
      notes: [
        { at: top(A - 0.4, F_T + 2.95), title: 'gate · up', text: '前一半当"阀门"，后一半是要放过去的值。' },
      ] },
    { title: 'SiLU(gate) × up',
      text: 'SiluAndMul 把 3072 切成前后两半：前一半 gate 过 SiLU（x · sigmoid(x)：负数压向 0，正数基本放行），再逐个乘后一半 up，得到 (3, 1536)。gate 像一排按元素的阀门，决定 up 的每一维放多少过去。',
      code: ['nanovllm/layers/activation.py', 8, 11],
      view: [-7.5, 0.3, 3.0, 6.0, 1.0],
      state: { ...MLP, fn: ['SiluAndMul.forward', '第 0 层 · mlp'], H: { label: nea },
        items: [['ten', A, F_T, 'gu', { ...GU, read: 1 }], ['op', B, 1.3, ['切成两半：gate、up', 'silu(gate) × up'], 4.4, 1.4], ['arr', A + 2.4, 3.2, B - 2.3, 1.5], ['arr', B, 2.05, B, XZ - 0.05],
          ['ten', B, XZ, 'act', XACT({ hot: 1 })]] },
      notes: [
        { at: top(B + 1.95, XZ + 1.0), title: '(3, 1536)', text: '代码里这个结果又叫 x（Qwen3MLP.forward 第 115 行）。' },
      ] },
    { title: 'down_proj：部分和再相加',
      text: 'down_proj 和 o_proj 是同一个类（RowParallelLinear），同样切输入维，走的是第 14、15 步那两件事，这里合成一步：每卡用自己那 1536 维乘出 (3, 1024) 的部分和 y，再 all_reduce 两卡相加——本层第二次、也是最后一次卡间通信。结果记作 m₀（第 0 层 MLP 的输出），交给 hidden_states。',
      code: ['nanovllm/layers/linear.py', 152, 156],
      view: [-7.6, -3.65, 9.5, 5.2, 1.2],
      state: { ...MLP, fn: ['RowParallelLinear.forward', '第 0 层 · down_proj'], H: { label: m0, hot: 1 }, zone: 1,
        items: [['ten', B, XZ, 'act', XACT({ read: 1 })], ['op', A, 4.25, ['down_proj：切输入维', '每卡 weight (1024, 1536)'], 4.4, 1.3], ['arr', B - 2.3, 4.25, A + 2.25, 4.25], ['arr', A, 3.55, A, 2.8],
          ['ten', A, Y_Z, 'y0', Y0({ read: 1 })], ['ten', ZX, Y_Z + 0.1, 'y1', Y1({ read: 1 }), 0.05], AR, ...sumIn] },
      notes: [
        { at: top(A + 1.95, Y_Z + 0.48), title: 'rank 0 的部分和', text: '和 o_proj 那次一样：形状已是 (3, 1024)，但只含这张卡那一半 1536 维的贡献。' },
        { at: Hlab, title: 'hidden_states = m₀', text: 'residual 还是 e + a₀：MLP 一路没碰它。' },
      ] },
    { title: '本层返回：m₀ 没加进残差',
      text: '第 0 层到此结束，交回两样：hidden_states = m₀，residual = e + a₀。注意：MLP 的输出 m₀ 没有加回残差。照"残差连接"的写法，这一层末尾应该是 e + a₀ + m₀；这里把这次加法推迟了——交给下一层的第一个归一化去做。',
      code: ['nanovllm/models/qwen3.py', 158, 159],
      view: [-7.5, -3.65, 3.1, 3.5, 1.0],
      state: { ...MLP, seg: null, fn: fnLayer(0, 'return'), H: { label: m0, read: 1 }, R: { label: ea, read: 1 },
        items: [['ink', -2.2, 1.35, ['return (hidden_states, residual)', '= (m₀, e + a₀)'], 8.6, 1.4], ['ghost', B, 2.85, 'residual 里还没有 m₀', 4.6, 0.8]] },
      notes: [
        { at: Rlab, title: '还是 e + a₀', text: '少了 m₀。这不是漏了，是推迟了。' },
        { at: top(B + 2.0, 2.85), title: '欠着一次加法', text: '虚线 = 还不存在：e + a₀ + m₀ 这个和此刻没人算过。' },
      ] },
    { title: '第 1 层：加法在这里补上',
      text: '第 1 层开头，residual 不再是 None，走第 155 行：input_layernorm(m₀, e + a₀) 用的就是前面那个 add_rms_forward——先加：residual = e + a₀ + m₀，欠的那次加法在这里补上；再归一化，交给 hidden_states。从这层起，每层开头都这样。',
      code: ['nanovllm/models/qwen3.py', 154, 155],
      view: [-7.5, -6.95, 3.1, 2.55, 1.0],
      state: { grid: 1, layer: 1, layerHot: 1, done: 1, seg: 'norm', fn: fnLayer(1, 'input_layernorm'), H: { label: 'norm(e + a₀ + m₀)', hot: 1 }, R: { label: 'e + a₀ + m₀', hot: 1 },
        items: [ADD(['input_layernorm(m₀, e + a₀)', '先加，再归一化']), ...toAdd, addToR, addToH] },
      notes: [
        { at: top(gx(1), gz(1), 0.2), title: 'layer = 第 1 层', text: '橙框套着的"1"号牌是当前层；它左边浅橙的"0"是走过的层。' },
        { at: Rlab, title: 'e + a₀ + m₀', text: '到这里第 0 层的两段输出才都进了残差。' },
      ] },
    { title: '假设：本层末尾就加上',
      text: '假设（源码不是这样）：照教科书写法，第 0 层末尾自己算 x = e + a₀ + m₀ 交出去，第 1 层开头只做归一化。第 1 层拿到的同样是 norm(e + a₀ + m₀)，数学上一样。nano-vllm 推迟这次加法，结果是"加残差"和"归一化"落进同一个编译过的函数（layernorm.py:28-40）。【推断】这样能省掉单独做加法时把 (3, 1024) 整张多读写一遍；最后一层欠的那次加法挪进了最后的 norm（qwen3.py:182），加法总次数不变。',
      code: ['nanovllm/layers/layernorm.py', 28, 40],
      view: [-7.6, -3.65, 7.4, 5.6, 1.0],
      state: { ...MLP, seg: null, fn: fnLayer(0, 'return'), hypo: 1, H: { label: m0 }, R: { label: ea },
        items: [['ban', 2.6, 1.0, ['假设：每层末尾自己把 m₀ 加回残差（源码不是这样）'], 8.6, 0.9, true],
          ['ink', A, 3.75, ['左 · 真实写法：第 1 层开头', 'add_rms(m₀, e + a₀)', '→ norm(e + a₀ + m₀)'], 4.6, 2.9],
          ['ghost', 0.6, 4.1, ['右 · 假设：第 0 层就交出', 'x = e + a₀ + m₀'], 3.9, 1.6], ['arr', 2.6, 4.1, 3.25, 4.1, DGREY],
          ['op', 5.2, 4.1, ['第 1 层只做 norm(x)', '→ norm(e + a₀ + m₀)'], 3.9, 1.6, true]] },
      notes: [
        { at: top(2.35, 4.1), title: '假设的 x', text: '右边虚线的都是假设，源码里不存在这个张量；左边墨色牌是源码真实的写法。' },
        { at: top(6.95, 4.1, 0.3), title: '两边一样', text: '第 1 层拿到的都是 norm(e + a₀ + m₀)，只是加法挪了地方。' },
      ] },
    { title: '跳过：28 层照此类推',
      text: '跳过中间：第 1–27 层结构一样、权重各不相同，每层用上一层交回的 (hidden_states, residual)，开头补上一层欠的加法，末尾再欠一次。走完第 27 层（最后一层）：hidden_states = m₂₇，residual = e + a₀ + m₀ + … + a₂₇，还差 m₂₇。期间每层两次 all_reduce，28 层共 56 次；加上词嵌入那 1 次，一次前向共 57 次（见"并行线性层"零件）。',
      code: ['nanovllm/models/qwen3.py', 180, 181],
      view: [-7.5, -6.95, 3.1, 2.55, 1.0],
      state: { grid: 1, layer: 27, layerHot: 1, done: 27, fn: fnLayer(27, 'return'), H: { label: 'm₂₇', hot: 1 }, R: { label: 'e + a₀ + m₀ + … + a₂₇', hot: 1 },
        items: [['ban', -2.2, 1.45, ['跳过：第 1–27 层照此类推', '每层：归一化 → 注意力 → 归一化 → MLP'], 9.0, 1.7]] },
      notes: [
        { at: top(gx(27), gz(27)), title: '第 27 层', text: '最后一层。28 块牌都走过了。' },
        { at: Rlab, title: '还差 m₂₇', text: '最后一层 MLP 的输出还没进残差。' },
      ] },
    { title: '最后的 norm：补上 m₂₇',
      text: '循环结束，最后一个归一化 self.norm 同样带着残差调用：先把还欠着的 m₂₇ 加上，再归一化。返回的第二样（新残差）用 _ 接住、不再用，所以 residual 托盘收成虚线。28 层推迟的加法到这里全部补齐。录像里 forward 返回的其实是 (4, 1024)，写进录像的输出缓冲（model_runner.py:243）；第 4 行是补位行，graph 外第 212 行只取前 3 行交给输出层。这也是录好的 CUDA graph 的结尾。',
      code: ['nanovllm/models/qwen3.py', 182, 183],
      view: VW,
      state: { grid: 1, done: 28, seg: 'norm', fn: ['Qwen3Model.forward', '最后的 norm'], H: { label: 'norm(e + … + m₂₇)', hot: 1 }, R: { label: '_：不再用', ghost: 1 },
        items: [ADD(['self.norm(m₂₇, residual)', '先补上 m₂₇，再归一化']), ...toAdd, addToH] },
      notes: [
        { at: Hlab, title: '模型的输出', text: '每个 token 一行 1024 个数，交给输出层。' },
        { at: Rlab, title: '_（丢弃的返回值）', text: '加完的和只用来归一化，不再交出去。' },
      ] },
    { title: '交给输出层：logits',
      text: '模型前向到此为止；model_runner.py 第 212 行在 graph 外接着调 compute_logits（qwen3.py:212-216）：lm_head 给每个 token 算词表里每个词的分数。两卡各算半张分数 (3, 75968)，gather 到 rank 0 拼接成 (3, 151936)，rank 1 得到 None。lm_head 的权重就是词嵌入那张表（qwen3.py:202-203；前提是 tie_word_embeddings 为真，0.6B 是真【外部】）。细节在"词表并行"零件里，之后交给采样器。',
      code: ['nanovllm/models/qwen3.py', 212, 216],
      view: [-7.5, -3.65, -2.5, 6.2, 1.0],
      state: { grid: 1, done: 28, fn: ['Qwen3ForCausalLM.compute_logits', 'graph 外 · rank 0 收齐'], H: { label: 'norm(e + … + m₂₇)', read: 1 },
        items: [['op', A, F_OP, ['lm_head：和词嵌入共用权重', '细节在词表并行'], 4.6, 1.1], ...down(A),
          ['ten', A, F_T, 'logits', { name: 'logits', label: '每行：每个词一个分数', hot: 1, foot: '(3, 151936) · 只在 rank 0' }]] },
      notes: [
        { at: top(A + 1.9, F_T + 1.0), title: 'logits', text: '橙色 = 这一步写的。rank 1 那半张分数已经 gather 过来拼在后面。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '一个 token 穿过 28 层',
    intro: '这是第 3 轮（decode）里的一次模型前向：输入打包送来 A、B、C 各 1 个新 token（A#1、B#1、C#1，位置 767、530、10），看它们的向量怎么穿过 28 层解码层，最后交给输出层算分数。选 decode 这一轮，是因为每条序列只有 1 行，看得清；prefill（比如第 2 轮的 283 个 token）走的是同样的 28 层，只是行数多、注意力走另一个分支（见 Attention 零件），也不回放录像。尺寸是 Qwen3-0.6B 的【外部：模型的 config.json】，按两卡【演示参数，默认 1 卡】时 rank 0 这张卡算；数学点到为止。画面三条约定：托盘 = 一个张量，3 道横条 = 3 个 token 各一行；厚块 = 算子；前排台面和算子的颜色 = 这一步在一层的哪一段（粉 = 注意力，青绿 = MLP，灰 = 归一化或层外），算子盒前沿的小牌印着段名。',
    steps, set,
  };
}
