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
