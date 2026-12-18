// models/weights.js —— Qwen3-0.6B 的全部权重（bf16，一张卡装整份，摆在 GPU 底座上）
//
// 比喻：一排竖着插的切片（像卡片盒里的一排卡片），从后往前是 词嵌入 + 第 0…27 层；每片厚度按参数量画。
//
// 部件 → 源码（路径相对 python/sglang/srt/）
//   最后面一块厚片   词嵌入 151936 × 1024【外部：config】：models/qwen2.py:375-378；
//                    输出层就是它（tie_word_embeddings）：models/qwen3.py:814-815。
//                    厚度按参数量：155,582,464 ÷ 每层 15,730,944 ≈ 9.9 层那么厚【推断：按尺寸算】
//   28 片薄切片      28 层解码层（Qwen3DecoderLayer）：models/qwen2.py:397-398、models/qwen3.py:734；层数来自 config【外部】
//   前沿名牌         名字 + 副标题；合计约 5.96 亿参数 × 2 字节 ≈ 1.2 GB（story.md 第 5 节【外部 / 推断】）
//   整份、不切       tp_size = 1【默认】，一张卡装全部，不像 nano-vllm 那样两卡各一半
//   装入             开机时 Scheduler 进程 ModelRunner.initialize → load_model 读进这张卡：model_executor/model_runner.py:879, 1692-1699
//
// 状态 { loaded: bool }，默认 true
//   false = 空架子：切片都不在，只剩一块虚线空位（名字仍在）；true = 全部插满（动画里从后往前一片片插上，只是示意）
export const demo = [
  { loaded: false },
  { loaded: true },
];

const LAYERS = 28, LAYER_P = 15730944, EMB_P = 155582464, EMB_U = EMB_P / LAYER_P;

export default function weights(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, trayH = 0.06, H = 1.0, top = trayH;
  const trayCol = K.shade(color, 0.72);

  const ghost = (gw, gh, gd, c) => {
    const geo = K.rbox(gw, gh, gd, 0.04), m = K.solid(geo, c, { opacity: 0.35, edges: false });
    const ln = new T.LineSegments(new T.EdgesGeometry(geo, 40),
      new T.LineDashedMaterial({ color: K.shade(c, 0.45), dashSize: 0.12, gapSize: 0.08 }));
    ln.computeLineDistances();
    m.add(ln);
    return m;
  };

  add(K.box(w, trayH, d, trayCol, 0.1), 0, 0, 0);

  // 切片区：x ∈ [-sx, sx]，z ∈ [z0, z1]
  const sx = hw - 0.15, z0 = -hd + 0.15, z1 = 0.95;
  const U = (z1 - z0) / (LAYERS + EMB_U), gap = U * 0.5, sw = 2 * sx;

  const slices = []; // [0] 词嵌入，[1..28] 第 0..27 层
  const embD = EMB_U * U - gap;
  slices.push(add(K.box(sw, H, embD, K.shade(color, 0.8), 0.03), 0, trayH, z0 + embD / 2));
  for (let i = 0; i < LAYERS; i++) {
    const zc = z0 + (EMB_U + i + 0.5) * U;
    slices.push(add(K.box(sw, H, U - gap, i % 2 ? K.shade(color, 0.8) : color, 0.01), 0, trayH, zc));
  }
  // 顶上两处标注：词嵌入那块印"词嵌入 = 输出层"，层区中间印"28 层"
  const embTxt = add(K.silk('词嵌入 = 输出层', sw - 0.4, Math.min(0.62, embD - 0.06), { ink: K.INK }), 0, trayH + H + 0.012, z0 + embD / 2);
  const lz0 = z0 + EMB_U * U, layerZc = (lz0 + z1) / 2;
  const layTxt = add(K.silk('第 0 … 27 层', sw - 0.6, 0.62, { ink: K.INK }), 0, trayH + H + 0.012, layerZc);
  const slot = add(ghost(sw, H, z1 - z0, color), 0, trayH, (z0 + z1) / 2);

  // 前沿名牌（左边），右边空出来给小人
  const nameW = 3.4, nz0 = z1 + 0.08;
  add(K.silk(label, nameW, hd - 0.06 - nz0, { ink: K.inkOn(trayCol), sub: sub ? sub + ' · bf16' : 'bf16' }),
    -hw + 0.1 + nameW / 2, trayH + 0.012, (nz0 + hd - 0.06) / 2);

  const legend = [
    { at: [-sx * 0.4, trayH + H, layerZc], title: '28 层',
      text: '28 层解码层【外部：config】，每层约 1573 万个参数，一片一层。',
      ref: ['python/sglang/srt/models/qwen2.py', 397, 398] },
    { at: [sx * 0.5, trayH + H, z0 + embD / 2], title: '词嵌入兼输出层',
      text: '词嵌入 151936 词 × 1024 维【外部】；配置开了共用，输出层不另存。',
      ref: ['python/sglang/srt/models/qwen3.py', 814, 815] },
    { at: [sx, trayH + H / 2, (z0 + z1) / 2], title: '开机时读进来',
      text: 'Scheduler 进程开机时从磁盘读进这张卡；之后每次前向都要读它。',
      ref: ['python/sglang/srt/model_executor/model_runner.py', 1692, 1699] },
    { at: [-hw + 0.6, trayH, hd - 0.35], title: '整份 1.2GB',
      text: '约 5.96 亿参数、每个 2 字节【外部】；tp_size 默认 1，不切分。',
      ref: ['python/sglang/srt/arg_groups/fields/parallel.py', 50, 56] },
  ];

  const n = slices.length, cur = new Array(n).fill(1);
  const apply = (i, s) => {
    cur[i] = s;
    slices[i].scale.y = Math.max(0.001, s);
    slices[i].visible = s > 0.002;
  };
  function set(st = {}, animate) {
    const full = st.loaded ?? true;
    const target = slices.map(() => (full ? 1 : 0));
    const done = () => { embTxt.visible = layTxt.visible = full; slot.visible = !full; };
    if (!animate) { target.forEach((t, i) => apply(i, t)); done(); return; }
    const from = cur.slice();
    slot.visible = true; embTxt.visible = layTxt.visible = false;
    // 从后往前一片片插上 / 从前往后一片片拔走
    K.tween(550, (k) => {
      slices.forEach((_, i) => {
        const r = full ? i / n : (n - 1 - i) / n, e = Math.max(0, Math.min(1, k * 2 - r));
        apply(i, from[i] + (target[i] - from[i]) * e);
      });
      if (k >= 1) { target.forEach((t, i) => apply(i, t)); done(); }
    });
  }
  set({}, false);

  return { group, top, stand: [hw - 0.6, (nz0 + hd) / 2], set, legend };
}
