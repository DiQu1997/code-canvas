// Sampler · 采样 —— 比喻：一台四条并排小轨道的抽签机，最后汇进一个漏斗，吐出一枚 token 牌。
//
// 每条轨道 = 词表里的一个词（词表缩成 4 个，用 story.md 7.8 的例子：第 3 步 A 那一行，温度 0.6）。
// 从后（-x）往前（+x）走一遍 Sampler.forward（nanovllm/layers/sampler.py:8-12）：
//   扁平的深色格子    一行 logits，每个词一个分数（model_runner.py:218 传进来的 logits 的一行）
//   门框 "÷温度"      logits.float().div_(temperatures)（sampler.py:9）；温度来自 prepare_sample（model_runner.py:190-193）
//   主色柱子          softmax 之后的概率 [0.783, 0.148, 0.064, 0.005]（sampler.py:10），柱高按真比例
//   骰子 "÷噪声"      每个词各抽一个 Exp(1) 噪声，下限 1e-10（sampler.py:11 exponential_(1).clamp_min_）
//   第二排柱子        概率 ÷ 噪声 [0.313, 0.739, 0.071, 0.013]（噪声是 7.8 假设的一次抽样），最高的那根是主色
//   漏斗 "取最大"     argmax(dim=-1)，每行取一个（sampler.py:11）
//   滑槽 + 托盘       sample_tokens.tolist() 拷回 CPU、交给调度器（model_runner.py:218）
//
// 状态 { rank: 0|1, out: null|[字符串…] }，默认 { rank: 0, out: null }
//   out    这一步采出来的 token：托盘里一排橙色小牌，胜出的柱顶和漏斗口同时亮橙；'A#?' 那枚是半透明（之后会被扔掉）
//   rank 1 建了 Sampler（model_runner.py:33）但从不调用（:218 的 if rank == 0）：所有"数据"（格子、柱子、骰子）
//          都是半透明的空位，托盘永远空着；机器本身（门框、漏斗、滑槽、托盘）照样在
export const demo = [
  { rank: 0, out: null },
  { rank: 0, out: ['A#1', 'B#1', 'C#1'] },
  { rank: 0, out: ['A#?'] },
  { rank: 1, out: null },
];

const PAPER = '#fffaf0', IRON = '#868e96', STEEL = '#ced4da';
const PROB = [0.783, 0.148, 0.064, 0.005];          // softmax 之后（story.md 7.8）
const NOISE = [2.5, 0.2, 0.9, 0.4];                 // 假设的一次抽样（7.8）
const SCORE = PROB.map((p, i) => p / NOISE[i]);     // [0.313, 0.739, 0.071, 0.013]
const WIN = SCORE.indexOf(Math.max(...SCORE));      // 第 1 个词（概率只有 0.148）
const PIPS = [[[-1, -1], [0, 0], [1, 1]], [[0, 0]], [[-1, -1], [1, 1]], [[0, 0]]];   // 骰子顶面的点：只为认出是骰子

export default function sampler(K, opts) {
  const { w, d, color, label, sub } = opts;
  const T = K.THREE, group = new T.Group();
  const HOT = opts.threads.caller;
  const W = w / 2, D = d / 2, BH = 0.1, UNIT = 1.1;   // 底座高；概率 1.0 = 柱高 1.1
  const put = (o, x, y, z) => { group.add(K.at(o, x, y, z)); return o; };

  // 底座
  const baseC = K.shade(color, 0.7);
  put(K.box(w, BH, d, baseC, 0.12), 0, 0, 0);

  // 四条轨道：后半部分（z ∈ [-D+0.05, -0.15]），词 0 在最后面
  const z0 = -D + 0.05, z1 = -0.04, pitch = (z1 - z0) / 4;
  const zL = [0, 1, 2, 3].map((i) => z0 + pitch * (i + 0.5));
  const xA = -W + 0.3, xG = -W + 0.66, xB = -W + 1.05, xD = -W + 1.6, xC = -W + 2.15;
  const xF = 1.0, zF = -0.68;                        // 漏斗
  const laneEnd = xF - 0.44, laneLen = laneEnd - (-W + 0.08);
  for (const z of zL) put(K.box(laneLen, 0.015, pitch - 0.07, K.shade(color, 1.6), 0.02, { edges: false }), (-W + 0.08 + laneEnd) / 2, BH, z);

  const data = [];                                   // rank 1 时变成半透明空位的东西
  const keep = (o) => { data.push(o); return o; };

  // logits：一行扁平的格子
  for (const z of zL) keep(put(K.box(0.36, 0.05, pitch - 0.1, K.shade(color, 0.5), 0.02), xA, BH, z));

  // 门框 ÷温度
  const gateC = K.shade(color, 0.55), gH = 0.3, gz0 = z0 - 0.01, gz1 = z1 + 0.03;
  put(K.box(0.08, gH, 0.08, gateC, 0.02), xG, BH, gz0 + 0.04);
  put(K.box(0.08, gH, 0.08, gateC, 0.02), xG, BH, gz1 - 0.04);
  put(K.box(0.1, 0.05, gz1 - gz0, gateC, 0.02), xG, BH + gH, (gz0 + gz1) / 2);

  // 概率柱
  const hB = PROB.map((p) => Math.max(0.02, p * UNIT));
  zL.forEach((z, i) => keep(put(K.box(0.3, hB[i], 0.2, color, 0.03), xB, BH, z)));

  // 骰子：每个词一个噪声
  const DS = 0.22;
  zL.forEach((z, i) => {
    keep(put(K.box(DS, DS, DS, PAPER, 0.035), xD, BH, z));
    for (const [a, b] of PIPS[i]) keep(put(K.cyl(0.022, 0.012, K.INK, { edges: false, seg: 10 }), xD + a * 0.06, BH + DS, z + b * 0.06));
  });

  // 概率 ÷ 噪声：胜出的那根是主色，其余淡一号
  const hC = SCORE.map((q) => Math.max(0.02, q * UNIT));
  zL.forEach((z, i) => keep(put(K.box(0.3, hC[i], 0.2, i === WIN ? color : K.shade(color, 1.5), 0.03), xC, BH, z)));
  const cap = put(K.box(0.36, 0.05, 0.26, HOT, 0.02), xC, BH + hC[WIN], zL[WIN]);

  // 漏斗：取最大
  const neckH = 0.3, fH = 0.38, fTop = BH + neckH + fH;
  put(K.cyl(0.08, neckH, K.shade(color, 0.6)), xF, BH, zF);
  put(K.cyl(0.1, fH, color, { rTop: 0.42, seg: 28 }), xF, BH + neckH, zF);
  put(K.cyl(0.36, 0.01, K.shade(color, 0.4), { edges: false, seg: 28 }), xF, fTop, zF);
  const ringGeo = new T.TorusGeometry(0.4, 0.03, 8, 32);
  ringGeo.rotateX(Math.PI / 2);
  const ring = put(K.solid(ringGeo, K.shade(color, 0.6), { edges: false }), xF, fTop, zF);

  // 托盘（右前）与滑槽（漏斗 → 托盘）
  const tx0 = 0.72, tx1 = W - 0.05, tz0 = 0.3, tz1 = D - 0.05, TH = 0.06;
  put(K.box(tx1 - tx0, TH, tz1 - tz0, STEEL, 0.06), (tx0 + tx1) / 2, BH, (tz0 + tz1) / 2);
  put(K.box(tx1 - tx0, 0.1, 0.05, IRON, 0.02), (tx0 + tx1) / 2, BH, tz0 + 0.025);
  const cz0 = zF + 0.1, cz1 = tz0 + 0.05;
  put(K.box(0.2, 0.07, cz1 - cz0, K.shade(color, 0.6), 0.03), xF, BH, (cz0 + cz1) / 2);

  // token 牌：最多 3 枚，字按状态换
  const tileX = (i) => xF + i * 0.46, tileZ = (tz0 + tz1) / 2 + 0.03, tileY = BH + TH;
  const tiles = [0, 1, 2].map((i) => {
    const g = new T.Group(), b = K.box(0.4, 0.08, 0.46, HOT, 0.04);
    g.add(b);
    g.userData = { box: b, text: null, silk: null };
    group.add(K.at(g, tileX(i), tileY, tileZ));
    return g;
  });
  const silkCache = {};
  const tileText = (g, text) => {
    if (g.userData.text === text) return;
    if (g.userData.silk) g.remove(g.userData.silk);
    const s = silkCache[text] || (silkCache[text] = K.silk(text, 0.38, 0.34, { ink: K.inkOn(HOT) }));
    g.add(K.at(s, 0, 0.092, 0));
    g.userData.text = text; g.userData.silk = s;
  };

  // 名牌（左前）和三个短标注（轨道前面一排小纸片）
  const nx0 = -W + 0.05, nx1 = 0.62, nz0 = 0.3, nz1 = D - 0.05, plateC = K.shade(color, 1.35);
  put(K.box(nx1 - nx0, 0.08, nz1 - nz0, plateC, 0.06), (nx0 + nx1) / 2, BH, (nz0 + nz1) / 2);
  if (label) put(K.silk(label, nx1 - nx0 - 0.15, nz1 - nz0 - 0.02, { sub, ink: K.inkOn(plateC) }), (nx0 + nx1) / 2, BH + 0.092, (nz0 + nz1) / 2);
  const zTag = (z1 + nz0) / 2;
  [['÷温度', xG], ['÷噪声', xD], ['取最大', xF - 0.6]].forEach(([t, x]) => {
    put(K.box(0.66, 0.025, 0.31, PAPER, 0.03, { edges: false }), x, BH, zTag);
    put(K.silk(t, 0.64, 0.3), x, BH + 0.037, zTag);
  });

  // 状态
  const fade = (m, ghost, op = 0.35) => {
    const o = ghost ? op : 1;
    m.material.transparent = o < 1; m.material.opacity = o; m.material.needsUpdate = true;
    m.castShadow = o === 1;
    for (const ch of m.children) if (ch.isLineSegments) { ch.material.transparent = o < 1; ch.material.opacity = o; ch.material.needsUpdate = true; }
  };
  let gen = 0;
  function set(state, animate) {
    const rank = (state && state.rank) === 1 ? 1 : 0;
    const out = rank === 0 && state && Array.isArray(state.out) ? state.out.slice(0, 3) : [];
    const me = ++gen;
    for (const m of data) fade(m, rank === 1);
    cap.visible = out.length > 0;
    K.paint(ring, out.length ? HOT : K.shade(color, 0.6));
    tiles.forEach((g, i) => {
      g.visible = i < out.length;
      g.scale.setScalar(1);
      g.position.z = tileZ;
      if (!g.visible) return;
      tileText(g, out[i]);
      fade(g.userData.box, /\?/.test(out[i]), 0.5);    // 'A#?'：采出来了，但之后会被扔掉
    });
    if (!animate || !out.length) return;
    K.tween(450, (k) => {
      if (me !== gen) return;
      tiles.forEach((g, i) => {
        if (!g.visible) return;
        const kk = Math.min(1, Math.max(0, k * 1.6 - i * 0.3));
        g.scale.setScalar(0.3 + 0.7 * kk);
        g.position.z = tileZ - 0.4 * (1 - kk);
      });
    });
  }
  set({ rank: 0, out: null }, false);

  const legend = [
    { at: [xB, BH + hB[0], zL[0]], title: '除温度成概率',
      text: '每条序列一行分数，除以它的温度再 softmax 成概率；图里词表缩成 4 个。',
      ref: ['nanovllm/layers/sampler.py', 9, 10] },
    { at: [xD, BH + DS, zL[1]], title: '每词一个噪声',
      text: '每个词各抽一个指数分布的随机数，概率除以它；下限 1e-10 防止除以 0。',
      ref: ['nanovllm/layers/sampler.py', 11, 11] },
    { at: [xF, fTop, zF], title: '取最大＝抽样',
      text: '除完取最大，各词被选中的机会正好等于它的概率；图里 0.148 的词胜出。',
      ref: ['nanovllm/layers/sampler.py', 11, 11] },
    { at: [tileX(1), tileY, tileZ], title: '拷回 CPU',
      text: '只有 rank 0 调用；.tolist() 拷回 CPU，要等 GPU 算完。',
      ref: ['nanovllm/engine/model_runner.py', 218, 218] },
  ];

  return { group, top: BH, stand: [W - 0.5, -0.72], set, legend };
}
