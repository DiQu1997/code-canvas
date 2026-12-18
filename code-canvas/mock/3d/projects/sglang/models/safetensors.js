// models/safetensors.js —— *.safetensors（整份模型权重，磁盘上）
//
// 比喻：一座长条的张量仓。左边一大块是词嵌入表，右边 28 列是 28 层，每列按 7 张矩阵分成 7 格。
// 面积按真实参数量摆：词嵌入 151936 × 1024 ≈ 1.56 亿，约等于 10 层（每层约 1573 万）。
//
// 部件 → 源码（SGLang @ adda3cac78）
//   左边大块"词嵌入"   model.embed_tokens：VocabParallelEmbedding(vocab_size, hidden_size)（python/sglang/srt/models/qwen2.py:375-377）；
//                       tie_word_embeddings 时输出层 lm_head 直接就是这张表（models/qwen3.py:814-815）
//   右边 28 列          model.layers.{0..27}：按 num_hidden_layers 建（models/qwen2.py:397-398）
//   每列后 4 格（深）   self_attn.q_proj / k_proj / v_proj / o_proj，宽窄 2:1:1:2（16 头 / 8 KV 头 × 128，hidden 1024）
//   每列前 3 格（浅）   mlp.gate_proj / up_proj / down_proj，各 3072 × 1024
//                       装进去时 q/k/v 拼成一张 qkv_proj、gate/up 拼成 gate_up_proj（models/qwen3.py:883-889, 933-943）
//   （各种 norm.weight 只有 128 或 1024 个数，按比例画不出来，不画）
//   蓝色龙门            被读：只有 Scheduler 进程读它（ModelRunner.load_model，model_executor/model_runner.py:879）；
//                       默认的多线程读法逐个文件以 CPU 方式打开、把张量全取出来（model_loader/weight_utils.py:1656-1663），
//                       再一张张装进 GPU 上的模型（models/qwen3.py:882 load_weights）
//   底板四周的边        平时金属灰；被读时变蓝（Scheduler 主线程）
//
// 尺寸【外部：Qwen3-0.6B 的 config.json，story 7.1 末"模型尺寸"】：28 层、hidden 1024、头 16 / KV 头 8、head_dim 128、MLP 中间 3072、词表 151936、bf16。
// 状态：{ read: false|true }（默认 false）。read = 正在被读：底板的边变蓝，龙门从仓上立起来，跨在一列上（示意正一张张地读）。
export const demo = [{ read: false }, { read: true }];

const METAL = '#ced4da';
const LAYERS = 28;
// 每层 7 张矩阵的参数量（单位：1024 × 1024）：q 2、k 1、v 1、o 2、gate 3、up 3、down 3
const BANDS = [['q', 2], ['k', 1], ['v', 1], ['o', 2], ['gate', 3], ['up', 3], ['down', 3]];
const PER_LAYER = BANDS.reduce((s, b) => s + b[1], 0);   // 15
const EMBED = 151936 / 1024;                             // 148.4，同一单位
const READ_COL = 9;                                      // 龙门跨在哪一列上（只是示意"正在一张张读"）

// 把几个几何体并成一个（每层同一格的 28 块并成一个 mesh，省 mesh 数）
function merge(T, geos) {
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const n = parts.reduce((s, g) => s + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  }
  const m = new T.BufferGeometry();
  m.setAttribute('position', new T.BufferAttribute(pos, 3));
  m.setAttribute('normal', new T.BufferAttribute(nor, 3));
  return m;
}

export default function safetensors(K, { w, d, color, label, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, p = group) => { p.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, baseH = 0.12, HOT = threads.sched;

  add(K.box(w, baseH, d, K.shade(color, 1.45), 0.14), 0, 0, 0);
  const rimT = 0.1, rimH = 0.035;
  const rims = [
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, -hd + 0.02 + rimT / 2),
    add(K.box(w - 0.04, rimH, rimT, METAL, 0.03), 0, baseH, hd - 0.02 - rimT / 2),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), -hw + 0.02 + rimT / 2, baseH, 0),
    add(K.box(rimT, rimH, d - 0.04 - 2 * rimT, METAL, 0.03), hw - 0.02 - rimT / 2, baseH, 0),
  ];

  // 仓区：x ∈ [ax0, ax1]，z ∈ [az0, az1]；前沿留一条印名字
  const ax0 = -hw + 0.16, ax1 = hw - 0.16, az0 = -hd + 0.16, az1 = hd - 0.74, D = az1 - az0;
  const gapE = 0.14, colGap = 0.04;
  const unitW = (ax1 - ax0 - gapE) / (LAYERS + EMBED / PER_LAYER);  // 一列的宽度（含列缝）
  const EW = unitW * EMBED / PER_LAYER, lx0 = ax0 + EW + gapE;      // 词嵌入块宽；第 0 层左沿
  const colX = (i) => lx0 + (i + 0.5) * unitW;
  const H = 0.36, yT = baseH + H;

  // 词嵌入：一大块，深色
  const emb = K.shade(color, 0.55);
  add(K.box(EW - 0.02, H, D, emb, 0.06), ax0 + EW / 2, baseH, (az0 + az1) / 2);
  add(K.silk('词嵌入', EW - 0.6, 0.9, { ink: '#ffffff' }), ax0 + EW / 2, yT + 0.012, (az0 + az1) / 2);

  // 28 列 × 7 格：后 4 格注意力（深），前 3 格 MLP（浅）；两组之间留一道宽缝
  const bandGap = 0.03, groupGap = 0.09;
  const u = (D - bandGap * (BANDS.length - 2) - groupGap) / PER_LAYER;
  const ATTN = [K.shade(color, 0.74), K.shade(color, 0.64)], MLP = [color, K.shade(color, 1.22)];
  const bandZ = [];
  let z = az0;
  BANDS.forEach(([name, n], b) => {
    const bd = n * u, zc = z + bd / 2;
    bandZ.push(zc);
    const geos = [];
    for (let i = 0; i < LAYERS; i++) {
      const g = K.rbox(unitW - colGap, H, bd - 0.004, 0.025);
      g.translate(colX(i), baseH, zc);
      geos.push(g);
    }
    group.add(K.solid(merge(T, geos), b < 4 ? ATTN[b % 2] : MLP[(b - 4) % 2]));
    z += bd + (b === 3 ? groupGap : bandGap);
  });

  // 前沿：名字在词嵌入下面；第 0 层、第 27 层各一个小号码
  const fD = 0.6, fz = hd - 0.08 - fD / 2;
  const nameX0 = colX(3), nameX1 = colX(24); // 名字印在 28 列的正下方；词嵌入下面留给小人站
  if (label) add(K.silk(label, nameX1 - nameX0, fD, { ink: K.INK }), (nameX0 + nameX1) / 2, baseH + 0.012, fz);
  const numW = 0.7;
  add(K.silk('层 0', numW, 0.42, { ink: K.INK, bold: false }), lx0 + numW / 2 - 0.02, baseH + 0.012, fz);
  add(K.silk('层 27', numW, 0.42, { ink: K.INK, bold: false }), ax1 - numW / 2 + 0.02, baseH + 0.012, fz);

  // 被读：一座蓝色龙门跨在仓上
  const gx = colX(READ_COL), gTop = 0.92, post = 0.12;
  const gantry = new T.Group();
  gantry.position.set(gx, baseH, 0);
  const gz0 = -hd + 0.1, gz1 = az1 + 0.14;
  const gm = [
    add(K.box(post, gTop - baseH - post, post, HOT, 0.03), 0, 0, gz0),
    add(K.box(post, gTop - baseH - post, post, HOT, 0.03), 0, 0, gz1),
    add(K.box(unitW + 0.06, post, gz1 - gz0 + post, HOT, 0.04), 0, gTop - baseH - post, (gz0 + gz1) / 2),
  ];
  gm.forEach((m) => gantry.add(m));
  group.add(gantry);

  const neutral = new T.Color(METAL), hot = new T.Color(HOT);
  let cur = 0, gen = 0;
  const apply = (k) => {
    cur = k;
    const c = '#' + neutral.clone().lerp(hot, k).getHexString();
    for (const r of rims) K.paint(r, c);
    gantry.visible = k > 0.001;
    gantry.scale.y = Math.max(k, 0.001);
  };
  apply(0);

  return {
    group,
    top: baseH,
    stand: [ax0 + EW / 2, fz - 0.02],
    set(state, animate) {
      const to = state && state.read ? 1 : 0, from = cur, mine = ++gen;
      if (!animate) { apply(to); return; }
      K.tween(450, (k) => { if (mine === gen) apply(from + (to - from) * k); });
    },
    legend: [
      { at: [ax0 + EW * 0.3, yT, az0 + D * 0.22],
        title: '词嵌入最大',
        text: '151936 词 × 1024 维 ≈ 1.56 亿个数，一张顶 10 层【外部】。',
        ref: ['python/sglang/srt/models/qwen2.py', 375, 377] },
      { at: [ax0 + EW * 0.75, yT, az1 - D * 0.15],
        title: '输出层共用它',
        text: '输出层不另建一张表，直接用这张词嵌入（tie_word_embeddings）。',
        ref: ['python/sglang/srt/models/qwen3.py', 814, 815] },
      { at: [colX(20), yT, bandZ[0]],
        title: '每层 7 张矩阵',
        text: '每层注意力 4 张、前馈 3 张；q/k/v、gate/up 装进去时各拼成一张。',
        ref: ['python/sglang/srt/models/qwen3.py', 883, 889] },
      { at: [gx, yT, bandZ[5]],
        title: '只有 Scheduler 读',
        text: '只有 Scheduler 进程读它：在 CPU 上取出张量，再装进 GPU 显存。',
        ref: ['python/sglang/srt/model_loader/weight_utils.py', 1656, 1663] },
    ],
  };
}
