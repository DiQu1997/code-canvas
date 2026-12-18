// models/weights.js —— 这张卡上的半份模型参数（bf16，摆在 GPU 底座上）
//
// 比喻：一排竖着插的切片（像一排卡片），从后往前是 词嵌入 + 第 0…27 层；每一片都从中间切开，
// 这张卡只装着自己那一半，另一半是一块虚线的空位——它在另一张卡上。
//
// 部件 → 源码
//   28 片薄切片      28 层解码层，nanovllm/models/qwen3.py:170。每层的大矩阵按卡切开，这张卡只拿第 tp_rank 份：
//                    按输出切 nanovllm/layers/linear.py:63-70，按输入切 :140-150。每片厚度一样（每层每卡 7,866,624 个参数）
//   后面一块厚片     词嵌入：词表 151936 行切两半，每卡 75968 行，nanovllm/layers/embed_head.py:21-24；
//                    输出层和它共用同一份（tie）：nanovllm/models/qwen3.py:202-203。
//                    厚度按参数量画：77,791,232 ÷ 7,866,624 ≈ 9.9 层那么厚
//   中间的切口 + 虚线空位   另一半参数在另一张卡上；两卡各算一半，再 all_reduce 加起来：linear.py:153-155
//   前沿名牌         名字 + "28 层 + 词嵌入 · bf16"；bf16 来自 model_runner.py:29（set_default_dtype）
//   （RMSNorm 的小向量每卡各一份完整的，太小，不单画；每卡合计 298,057,728 个参数 ≈ 568.5 MiB，见 story.md 7.3）
//
// 状态 { rank: 0|1, loaded: 0..1 }，默认 loaded = 1
//   rank    这张卡装的是哪一半：rank 0 是前一半（左边实心），rank 1 是后一半（右边实心）——start_idx = tp_rank × shard_size
//   loaded  1 = 全部装满；0 = 空架子（只剩两块虚线空位）；中间值从后往前一片片插上，只是进度示意，不代表真实的读入顺序
export const demo = [
  { rank: 0, loaded: 1 },
  { rank: 1, loaded: 1 },
  { rank: 0, loaded: 0 },
];

const LAYERS = 28, LAYER_P = 7866624, EMB_P = 77791232, EMB_U = EMB_P / LAYER_P;

export default function weights(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, trayH = 0.06, H = 1.05, top = trayH;
  const trayCol = K.shade(color, 0.72);

  // 半透明 + 虚线边：空位
  const ghost = (gw, gh, gd, c) => {
    const geo = K.rbox(gw, gh, gd, 0.04), m = K.solid(geo, c, { opacity: 0.35, edges: false });
    const ln = new T.LineSegments(new T.EdgesGeometry(geo, 40),
      new T.LineDashedMaterial({ color: K.shade(c, 0.45), dashSize: 0.12, gapSize: 0.08 }));
    ln.computeLineDistances();
    m.add(ln);
    return m;
  };

  add(K.box(w, trayH, d, trayCol, 0.1), 0, 0, 0);

  // 切片区：x ∈ [-sx, sx]，中间切口宽 2·cut；z ∈ [z0, z1]
  const sx = hw - 0.15, cut = 0.07, halfW = sx - cut, z0 = -hd + 0.15, z1 = 0.85;
  const U = (z1 - z0) / (LAYERS + EMB_U), gap = U * 0.36;
  const halfX = (r) => (r === 0 ? -1 : 1) * (cut + halfW / 2); // rank r 的那一半的中心

  // 自己那一半：一组可以整体换边的切片
  const own = new T.Group();
  group.add(own);
  const slices = []; // 从后往前：[0] 是词嵌入，[1..28] 是第 0..27 层
  const embD = EMB_U * U - gap;
  slices.push(add(K.box(halfW, H, embD, K.shade(color, 0.8), 0.03), 0, trayH, z0 + embD / 2, own));
  const embTop = add(K.silk('词嵌入', halfW - 0.3, Math.min(0.62, embD - 0.08), { ink: K.INK }), 0, trayH + H + 0.012, z0 + embD / 2, own);
  for (let i = 0; i < LAYERS; i++) {
    const zc = z0 + (EMB_U + i + 0.5) * U;
    slices.push(add(K.box(halfW, H, U - gap, i % 2 ? K.shade(color, 0.84) : color, 0.01), 0, trayH, zc, own));
  }
  const ownGhost = add(ghost(halfW, H, z1 - z0, color), 0, trayH, (z0 + z1) / 2, own);

  // 另一半：一整块虚线空位，顶上写它在哪张卡
  const other = new T.Group();
  group.add(other);
  add(ghost(halfW, H, z1 - z0, color), 0, trayH, (z0 + z1) / 2, other);
  const otherTag = [0, 1].map((r) => add(K.silk('另一半在 GPU ' + (1 - r), halfW - 0.4, 0.6, { ink: K.INK }), 0, trayH + H + 0.012, -0.2, other));

  // 前沿名牌（左边），右边空出来给小人站
  const nameW = 3.5, nameD = hd - z1 - 0.2;
  add(K.silk(label, nameW, nameD, { ink: K.inkOn(trayCol), sub: sub || '28 层 + 词嵌入 · bf16' }), -hw + 0.1 + nameW / 2, trayH + 0.012, (z1 + hd) / 2 + 0.02);

  const layerZ = z0 + (EMB_U + LAYERS * 0.6) * U;
  const legend = [
    { at: [0, trayH + H, layerZ], title: '28 层各切一半',
      text: '每层的大矩阵按卡切成两份，这张卡只装自己那一份（第 rank 份）。',
      ref: ['nanovllm/layers/linear.py', 65, 70] },
    { at: [0, trayH + H, z0 + embD / 2], title: '词嵌入兼输出层',
      text: '词表 151936 行切两半，这张卡装 75968 行；输出层和它共用同一份。',
      ref: ['nanovllm/layers/embed_head.py', 21, 24] },
    { at: [0, trayH + H / 2, z1], title: '另一半在别的卡',
      text: '另一半参数在另一张卡上；两卡各算一半，再用 all_reduce 加起来。',
      ref: ['nanovllm/layers/linear.py', 153, 155] },
    { at: [-hw + 0.5, trayH, hd - 0.3], title: '每卡多大',
      text: '每卡约 2.98 亿个参数，bf16 每个 2 字节，合 568.5 MiB。',
      ref: ['nanovllm/engine/model_runner.py', 29, 29] },
  ];

  // 每片的"插入程度"0..1：从后往前一片片插上
  const n = slices.length, cur = new Array(n).fill(1);
  const apply = (i, s) => {
    cur[i] = s;
    slices[i].scale.y = Math.max(0.001, s);
    slices[i].visible = s > 0.002;
  };
  function set(st = {}, animate) {
    const rank = st.rank === 1 ? 1 : 0, loaded = Math.max(0, Math.min(1, st.loaded ?? 1));
    own.position.x = halfX(rank);
    other.position.x = halfX(1 - rank);
    otherTag.forEach((m, r) => { m.visible = r === rank; });
    legend[0].at[0] = legend[1].at[0] = halfX(rank);
    legend[2].at[0] = halfX(1 - rank);
    const target = slices.map((_, i) => Math.max(0, Math.min(1, loaded * n - i)));
    const full = loaded >= 1;
    const done = () => { embTop.visible = target[0] >= 1; ownGhost.visible = !full; };
    if (!animate) { target.forEach((t, i) => apply(i, t)); done(); return; }
    const from = cur.slice();
    ownGhost.visible = !full || from.some((f) => f < 1);
    K.tween(500, (k) => {
      target.forEach((t, i) => apply(i, from[i] + (t - from[i]) * k));
      embTop.visible = cur[0] >= 1;
      if (k >= 1) done();
    });
  }
  set({}, false);

  return { group, top, stand: [hw - 0.75, hd - 0.7], set, legend };
}
