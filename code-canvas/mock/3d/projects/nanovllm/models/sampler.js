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

// ───────────────────────── 进入内部：一行分数怎么变成一个 token ─────────────────────────
//
// 左边一大块是 rank 0 的 GPU：三张"3 行 × 4 列"的表从后往前排——logits（分数）、probs（概率）、E（噪声），
// 表与表之间的空地放墨色计算牌；每张表右边一列是"一行一个数"的量（温度竖成的一列、采样结果 sample_tokens）；
// 最前面一条是"为什么这就是抽样"的对照板。右边后半是 rank 0 主线程（CPU）手里的东西，右前一块是 rank 1。
//
// 部件 → 源码
//   CPU 的 temperatures 列表 → GPU 的 (3,) 一排        prepare_sample                                     model_runner.py:190-193
//   logits 表（A 行展开，B、C 两行调淡）                run_model 的结果，(3, 151936)，图里缩成 4 列        model_runner.py:217
//   温度竖成的一列                                      temperatures.unsqueeze(dim=1)                       sampler.py:9
//   logits 名牌换成 float32 副本                        logits.float().div_(…)                              sampler.py:9
//   probs 表                                            torch.softmax(logits, dim=-1)                       sampler.py:10
//   E 表（源码里没名字）                                torch.empty_like(probs).exponential_(1).clamp_min_(1e-10)   sampler.py:11
//   probs 名牌下的"已 ÷ E"                              probs.div_(…)：原地改写                             sampler.py:11
//   sample_tokens 一列                                  .argmax(dim=-1)                                      sampler.py:11-12
//   token_ids（CPU）+ 躺下的小人                        .tolist()：拷回 CPU，主线程等 GPU                     model_runner.py:218
//   rank 1 的两块虚线牌                                 rank 1 上 temperatures、token_ids 都是 None          model_runner.py:216, 218
//   SamplingParams 卡                                   三个字段；temperature 必须 > 1e-10                  sampling_params.py:4-11
//
// 颜色按 model-spec 第十一节。数据：story.md 7.8（【假设】词表 4 个词、噪声是假设的一次抽样），
// 第 3 步 A 那一行，温度 0.6；一个数都没改。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, R1 = opts.threads.r1, INK = K.INK;
  const LGREY = '#e9ecef', GREY = '#ced4da', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a';
  const PADC = '#f1f3f5', FNC = K.shade(color, 1.75);

  // ── 尺寸
  const W = 20.8, D = 22, FT = 0.12, PT = FT + 0.04, Y = PT + 0.3;
  const GX0 = -10.3, GX1 = 1.5, CX0 = 1.9, CX1 = 10.3, ZT = -10.8, ZB = 10.8;   // GPU 台面、CPU 台面
  const NAME_X = -9.15, colX = (j) => -7.3 + 1.75 * j, CW = 1.6;               // 名牌 / 行名一列；四个词
  const GRID_X = (colX(0) + colX(3)) / 2, GRID_W = 3 * 1.75 + CW;
  const RC_X = -0.1, RCW = 1.8;                                                 // 表右边"一行一个数"的一列
  const MX = (colX(0) - CW / 2 + RC_X + RCW / 2) / 2, MW = RC_X + RCW / 2 - (colX(0) - CW / 2);   // 计算牌：跨整张表
  const blk = (hd) => ({ hd, A: hd + 1.1, B: hd + 1.9, C: hd + 2.52 });
  const BZ = { 1: blk(-8.4), 2: blk(-2.05), 3: blk(4.05) };
  const AD = 0.85, RD = 0.5;                                                   // A 行深、B / C 行深
  const M1 = -4.07, M2 = 2.15;                                                 // 两块计算牌空地的中心
  const TRZ = -9.75, trX = (i) => -4.4 + 1.45 * i;                             // GPU 上的 (3,) 温度：和下面的表隔开一段
  const CPX = (CX0 + CX1) / 2;
  const TKZ = BZ[2].A, tkX = (i) => 3.6 + 1.5 * i, VCZ = 0.6, FNZ = 2.45, FN_X = 4.6, MAN_X = 8.9, MANZ = 2.2;
  const SPZ = -5.6, VSZ = -3.3, R1Z0 = 4.0, R1X = 4.9;
  const BX0 = -10.0, BL = 11.2, BSZ = 7.65, BP = [0.783, 0.148, 0.064, 0.005];   // 对照板：尺子起点、长度、z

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
  // 印着字的平板，原点在底面中心；多行各占一等份。o.opacity 半透明，o.dash 虚线边，o.ink 字色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    const b = K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined);
    g.add(b); g.userData.tint = b;
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => {
      const m = K.silk(t, w - 0.12, (d - 0.06) / n, { ink });
      m.renderOrder = 2;   // 字压在半透明的牌身之上，不被它盖淡
      g.add(K.at(m, 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n));
    });
    return noShadow(g);
  }
  const cell = (t, w, col, d) => plate(t, w, d, col, { h: 0.1 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY });
  const faded = (w, d) => plate('…', w, d, PAPER, { h: 0.06, opacity: 0.4, ink: DGREY });
  const ink = (lines, w, d) => plate(lines, w, d, INK);
  const nameP = (t, w, d) => plate(t, w, d ?? ([].concat(t).length > 1 ? 0.92 : 0.7), NAME);
  // 金色结果牌：带一圈墨色的边，免得和零件的琥珀主色混
  function goldc(t, w, d) {
    const g = new THREE.Group();
    g.add(K.box(w + 0.12, 0.05, d + 0.12, INK, 0.06));
    g.add(K.at(plate(t, w, d, GOLD, { h: 0.1 }), 0, 0.05, 0));
    return noShadow(g);
  }
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  function arrow(col) {
    const g = new THREE.Group(), sg = new THREE.BoxGeometry(1, 0.1, 0.1), hg = new THREE.ConeGeometry(0.19, 0.38, 14);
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
    g.userData.shaft.scale.x = Math.max(len - 0.34, 0.001);
    g.userData.head.position.x = len - 0.19;
    return g;
  }
  // 线程小人；lie = 躺下（在等）
  function person(col, lie) {
    const g = new THREE.Group(), b = new THREE.Group();
    b.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    b.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    if (lie) { b.rotation.z = Math.PI / 2; b.position.set(0.55, 0.3, 0); }
    g.add(b);
    return g;
  }

  // ── 常驻：地板、三块台面、区名、两个线程的名牌
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const [x0, x1, z0, z1] of [[GX0, GX1, ZT, ZB], [CX0, CX1, ZT, R1Z0 - 0.4], [CX0, CX1, R1Z0, ZB]]) {
    put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  }
  put(group, K.silk('GPU', 1.3, 0.62, { ink: DGREY }), -9.55, PT + 0.012, TRZ);
  put(group, K.silk('CPU · rank 0 的主线程', 6.4, 0.6, { ink: DGREY }), CPX, PT + 0.012, -10.55);
  put(group, K.silk('rank 1 进程 · 另一张卡', 6.4, 0.6, { ink: DGREY }), CPX, PT + 0.012, R1Z0 + 0.5);
  put(group, nameP('rank 0 主线程', 2.2, 0.5), MAN_X, PT, MANZ + 1.05);
  put(group, nameP('rank 1 主线程', 2.2, 0.5), MAN_X, PT, 7.4);

  // ── 数据（story.md 7.8）
  const VALS = {
    raw: ['2.0', '1.0', '0.5', '−1.0'], div: ['3.333', '1.667', '0.833', '−1.667'],
    p: ['0.783', '0.148', '0.064', '0.005'], q: ['0.313', '0.739', '0.071', '0.013'], q2: ['0.978', '0.164', '0.043', '0.009'],
    e: ['2.5', '0.2', '0.9', '0.4'], e2: ['0.8', '0.9', '1.5', '0.6'],
  };

  // ── 状态 → 画面（条目按名字建一次，之后只改显隐、位置、颜色）
  // 状态字段（都可省）：
  //   fn [函数, 小字] / lie      CPU 区的函数牌 + rank 0 小人（lie = 躺下等）     r1  rank 1 的小人和两块 None
  //   tlist / trow / tcol 1|2    CPU 温度列表 / GPU 上的 (3,) / 竖成的一列（2 = 这一步写或读，橙）
  //   L / P / E  值的名字（VALS）  三张表 A 行的值；xHot A 行这一步写（橙）、xRing 这一步读（橙环）；q2 / e2 是假设（虚线）
  //   LnHot / Pn [名牌小字] / PnHot   名牌这一步换了所指 / 内容（橙环）
  //   S '1' | '0'（0 = 假设）、Sring   sample_tokens     tok 1|2  CPU 的 token_ids（2 = 定了，金）
  //   arr ['tl' | 'tc' | 'tok']   这一步的数据流向（橙）
  //   vm { z, d, lines } / vc [行] / vs [行]  墨色计算牌：GPU 表间 / CPU / SamplingParams 旁     nok  不存在的 top_k / top_p
  //   sp 'real' | 'zero'   board  对照板   banner 'e2' | 't0'
  function block(want, b, nm, sub, vals, o) {
    const z = BZ[b];
    want(`n${b}|${sub || ''}`, () => nameP(sub ? [nm, sub] : nm, 1.9), [NAME_X, PT, z.hd]);
    if (o.nHot) want('nring' + b, () => ring(2.15, 1.18), [NAME_X, PT, z.hd], CALL);
    for (let j = 0; j < 4; j++) want(`h${b}${j}`, () => K.silk('词 ' + j, 0.9, 0.42, { ink: DGREY }), [colX(j), PT + 0.012, z.hd]);
    want('ra' + b, () => K.silk('A', 0.6, 0.62, { ink: INK }), [NAME_X, PT + 0.012, z.A]);
    for (const r of ['B', 'C']) {
      want(`r${r}${b}`, () => K.silk(r, 0.45, 0.42, { ink: DGREY }), [NAME_X, PT + 0.012, z[r]]);
      for (let j = 0; j < 4; j++) want(`f${b}${r}${j}`, () => faded(CW, RD), [colX(j), PT, z[r]]);
    }
    const g = vals === VALS.q2 || vals === VALS.e2;
    vals.forEach((v, j) => want(`a${b}${j}|${v}|${o.hot ? 1 : 0}`,
      () => (g ? ghost(v, CW, AD) : cell(v, CW, o.hot ? CALL : PAPER, AD)), [colX(j), PT, z.A]));
    if (o.ring) want('aring' + b, () => ring(GRID_W + 0.26, AD + 0.26), [GRID_X, PT, z.A], CALL);
  }
  function arr(want, key, a, b, col = CALL) {
    want(key + '|' + col, () => {
      const g = new THREE.Group();
      g.add(aim(arrow(col), [0, 0, 0], [b[0] - a[0], b[1] - a[1], b[2] - a[2]]));
      return noShadow(g);
    }, a);
  }
  function banner(text, w, d) {
    const g = new THREE.Group();
    g.add(K.box(w, 0.06, d, INK, 0.08));
    g.add(K.at(plate(text, w - 0.15, d - 0.15, PAPER, { h: 0.06, dash: INK }), 0, 0.06, 0));
    return noShadow(g);
  }

  function build(s, want) {
    // CPU：函数牌 + 小人
    if (s.fn) {
      want('fn|' + s.fn.join('|'), () => plate(s.fn, 5.4, 1.3, FNC), [FN_X, PT, FNZ]);
      want('man|' + (s.lie ? 1 : 0), () => person(CALL, s.lie), [MAN_X, PT, MANZ]);
    }
    // rank 1
    if (s.r1) {
      want('r1man', () => person(R1), [MAN_X, PT, 6.4]);
      want('r1a', () => ghost(['logits = None', '整张分数只 gather 给 rank 0'], 5.6, 1.3), [R1X, PT, 5.85]);
      want('r1b', () => ghost(['temperatures = None', 'token_ids = None'], 5.6, 1.3), [R1X, PT, 7.45]);
    }
    // 温度：CPU 列表 → GPU (3,) → 竖成一列
    if (s.tlist) {
      want('tlname', () => nameP('temperatures 列表', 3.1, 0.8), [8.6, PT, TRZ]);
      want('tlval|' + s.tlist, () => cell('[0.6, 0.6, 0.6]', 4.9, s.tlist === 2 ? CALL : PAPER, 0.8), [4.45, PT, TRZ]);
    }
    if (s.trow) {
      want('trname', () => nameP('temperatures (3,)', 2.9, 0.8), [-6.9, PT, TRZ]);
      for (let i = 0; i < 3; i++) want(`tr${i}|${s.trow}`, () => cell('0.6', 1.3, s.trow === 2 ? CALL : PAPER, 0.8), [trX(i), PT, TRZ]);
      if (s.trRing) want('trring', () => ring(2 * 1.45 + 1.3 + 0.26, 1.06), [trX(1), PT, TRZ], CALL);
    }
    if (s.tcol) {
      want('tcname', () => nameP(['.unsqueeze(1)', '(3, 1)'], 2.4), [RC_X, PT, BZ[1].hd]);
      for (const r of ['A', 'B', 'C']) want(`tc${r}|${s.tcol}`, () => cell('0.6', RCW, s.tcol === 2 ? CALL : PAPER, r === 'A' ? AD : RD), [RC_X, PT, BZ[1][r]]);
    }
    // 三张表
    if (s.L) block(want, 1, 'logits', s.LnHot ? 'float32 副本' : null, VALS[s.L], { hot: s.LHot, ring: s.LRing, nHot: s.LnHot });
    if (s.P) block(want, 2, 'probs', s.Pn, VALS[s.P], { hot: s.PHot, ring: s.PRing, nHot: s.PnHot });
    if (s.E) block(want, 3, 'E', '（没起名）', VALS[s.E], { hot: s.EHot, ring: s.ERing });
    // sample_tokens
    if (s.S) {
      want('sname', () => nameP(['sample_tokens', '(3,)'], 2.4), [RC_X, PT, BZ[2].hd]);
      want('sA|' + s.S, () => (s.S === '0' ? ghost('0', RCW, AD) : goldc('1', RCW, AD)), [RC_X, PT, BZ[2].A]);
      for (const r of ['B', 'C']) want('s' + r, () => faded(RCW, RD), [RC_X, PT, BZ[2][r]]);
      if (s.Sring) want('sring', () => ring(RCW + 0.28, AD + 0.28), [RC_X, PT, BZ[2].A], CALL);
    }
    // token_ids（CPU）
    if (s.tok) {
      want('tkname', () => nameP('token_ids', 2.6), [tkX(1), PT, BZ[2].hd]);
      const T = s.tok === 2 ? [['1', 'A#2'], ['…', 'B#2'], ['…', 'C#2']] : [['1'], ['…'], ['…']];
      T.forEach((t, i) => want(`tk${i}|${s.tok}`, () => (s.tok === 2 ? goldc(t, 1.35, AD) : cell(t, 1.35, CALL, AD)), [tkX(i), PT, TKZ]));
    }
    // 数据流向
    for (const a of s.arr || []) {
      if (a === 'tl') arr(want, 'a-tl', [CX0 + 0.1, Y, TRZ], [trX(2) + 0.7, Y, TRZ]);
      if (a === 'tok') arr(want, 'a-tok', [RC_X + RCW / 2 + 0.05, Y, TKZ], [tkX(0) - 0.72, Y, TKZ]);
    }
    // 计算牌
    if (s.vm) want('vm|' + s.vm.lines.join('|'), () => ink(s.vm.lines, MW, s.vm.d), [MX, PT, s.vm.z]);
    if (s.vc) want('vc|' + s.vc.join('|'), () => ink(s.vc, 8.2, 1.3), [CPX, PT, VCZ]);
    if (s.vs) want('vs|' + s.vs.join('|'), () => ink(s.vs, 8.2, 1.3), [CPX, PT, VSZ]);
    if (s.nok) want('nok', () => ghost(['top_k、top_p', '没有这两个字段'], 8.2, 1.3), [CPX, PT, VSZ]);
    // SamplingParams
    if (s.sp === 'real') want('sp', () => plate(['A 的 SamplingParams', 'temperature = 0.6', 'max_tokens = 256', 'ignore_eos = False'], 8.2, 2.6, PAPER), [CPX, PT, SPZ]);
    if (s.sp === 'zero') want('sp0', () => ghost(['假设的 SamplingParams', 'temperature = 0', 'max_tokens = 256', 'ignore_eos = False'], 8.2, 2.6), [CPX, PT, SPZ]);
    // 对照板：概率尺子 + 两种做法
    if (s.board) {
      want('strip', () => {
        const g = new THREE.Group();
        let x = BX0;
        BP.forEach((p, i) => {
          const w = p * BL, cx = x + w / 2, c = i % 2 ? GREY : PAPER;
          g.add(K.at(K.box(Math.max(w - 0.03, 0.05), 0.12, 1.1, c, 0.02), cx, 0, 0));
          const lab = [['词 0 · 0.783', 3.4], [['词 1', '0.148'], 1.5]][i];
          if (lab) g.add(K.at(plate(lab[0], lab[1], 1.0, c, { h: 0.01, r: 0.02 }), cx, 0.12, 0));
          x += w;
        });
        g.add(K.at(K.silk('0', 0.4, 0.5, { ink: INK }), BX0 - 0.3, 0.012, 0), K.at(K.silk('1', 0.4, 0.5, { ink: INK }), BX0 + BL + 0.28, 0.012, 0));
        return noShadow(g);
      }, [0, PT, BSZ]);
      want('cap', () => K.silk('按概率抽：在 0 到 1 的尺子上随手点一下，落进哪段选哪个词', 7.6, 0.56, { ink: INK }), [-6.15, PT + 0.012, BSZ + 0.95]);
      want('cap2', () => K.silk('词 2 占 0.064，词 3 只占 0.005', 3.4, 0.5, { ink: DGREY }), [-0.55, PT + 0.012, BSZ + 0.95]);
      want('old', () => ghost(['常见做法（源码里没有）', '先累加：0.783 · 0.930 · 0.995 · 1', '再二分查找落点在哪段'], 5.6, 1.55), [-7.35, PT, BSZ + 2.35]);
      want('new', () => plate(['这里：每个词抽一个 E ~ Exp(1)', '选 p ÷ E 最大的那个', '被选中的机会恰好 = p【外部】'], 5.7, 1.55, PAPER), [-1.4, PT, BSZ + 2.35]);
    }
    // 假设
    if (s.banner === 'e2') {
      want('bnE', () => banner('假设：换一组噪声 E′', MW, 0.9), [MX, PT, M2 - 0.85]);
      want('frE', () => dashRect(GX1 - GX0 - 0.1, BZ[3].C + 0.4 - (BZ[2].hd - 0.6), INK, 0.1), [(GX0 + GX1) / 2, PT + 0.01, (BZ[3].C + 0.4 + BZ[2].hd - 0.6) / 2]);
    }
    if (s.banner === 't0') {
      want('bnT', () => banner('假设：传 temperature = 0', 8.2, 0.9), [CPX, PT, -8.95]);
      want('frT', () => dashRect(CX1 - CX0 - 0.2, 7.6, INK, 0.1), [CPX, PT + 0.01, -6.1]);
    }
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const wanted = new Map();
    build(state || {}, (key, make, p, col) => wanted.set(key, { make, p, col }));
    for (const [key, w] of wanted) if (!items.has(key)) {
      const it = { obj: w.make(), s: 0, p: w.p.slice(), col: null };
      group.add(it.obj);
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
    const step = (k) => { for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); } };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点
  const top = (x, z, dy = 0.12) => [x, PT + dy, z];
  const cellAt = (b, j) => top(colX(j), BZ[b].A), rowAt = (b, r) => top(GRID_X, BZ[b][r], 0.08), nameAt = (b) => top(NAME_X, BZ[b].hd);
  const rcAt = (b) => top(RC_X + 0.55, BZ[b].A + 0.15, 0.16), vmAt = (z) => top(MX, z), trAt = (i) => top(trX(i), TRZ);
  const tkAt = (i) => top(tkX(i) + 0.4, TKZ + 0.15, 0.16), fnAt = top(FN_X, FNZ), manAt = [MAN_X, PT + 0.35, MANZ];

  // ── 每一步的底子
  const FN_SMP = ['Sampler.forward', 'run() 第 218 行调进来'];
  const VM_DIV = { z: M1, d: 2.8, lines: ['.float()：bf16 → 另做一份 float32', '2.0 ÷ 0.6 = 3.333', '1.0 ÷ 0.6 = 1.667', '0.5 ÷ 0.6 = 0.833', '−1.0 ÷ 0.6 = −1.667'] };
  const VM_SM = { z: M1, d: 2.8, lines: ['e^3.333 = 28.03 → 0.783', 'e^1.667 = 5.29 → 0.148', 'e^0.833 = 2.30 → 0.064', 'e^−1.667 = 0.19 → 0.005', '→ 前面各除以四个之和 35.82'] };
  const VM_E = { z: M2, d: 1.5, lines: ['empty_like：和 probs 一样大的空表', 'exponential_(1)：每格抽一个 Exp(1)'] };
  const VM_CL = { z: M2, d: 1.5, lines: ['2.5 · 0.2 · 0.9 · 0.4 对 下限 1e-10', '都更大 → 原样不动'] };
  const VM_DV = { z: M2, d: 2.5, lines: ['0.783 ÷ 2.5 = 0.313', '0.148 ÷ 0.2 = 0.739', '0.064 ÷ 0.9 = 0.071', '0.005 ÷ 0.4 = 0.013'] };
  const VM_AM = { z: M2 - 0.4, d: 1.5, lines: ['0.313 · 0.739 · 0.071 · 0.013 里最大', '0.739 → 下标 1（概率只有 0.148）'] };
  const VM_E2 = { z: M2 + 0.45, d: 0.95, lines: ['p ÷ E′ 里最大的是 0.978 → 下标 0'] };
  const LOG = { L: 'div' };
  const DONE = { ...LOG, P: 'q', Pn: '已 ÷ E', E: 'e', S: '1' };     // 采样算完之后 GPU 上的样子
  const R1V = [CX0 - 0.2, R1Z0 - 1.6, CX1 + 0.2, 8.3];

  const steps = [
    { title: '只有 rank 0 采样',
      text: '引擎第 3 步是 decode：A、B、C 各算 1 个新 token。两个进程的主线程都在执行同一个 run()（rank 1 是收到派活命令后调的），但温度只在 rank 0 准备（第 216 行），采样也只在 rank 0 做（第 218 行）；rank 1 上这两样都是 None，它的 run() 返回 None。这一层只看 rank 0：左边一大块是它的 GPU，右边是它的主线程。',
      code: ['nanovllm/engine/model_runner.py', 214, 220],
      view: R1V,
      state: { fn: ['run(seqs, is_prefill=False)', 'engine 第 3 步 · decode'], r1: 1 },
      notes: [
        { at: fnAt, title: 'run() 两边都跑', text: '模型前向要两张卡一起算，所以 rank 1 也进 run()；采样只要一份结果，只在 rank 0 做。' },
        { at: top(R1X, 7.45), title: 'rank 1：None', text: '它算的那半张词表的分数已经 gather 给 rank 0（在词表并行那一层演），自己手里不留。' },
      ] },
    { title: '收集温度，送上 GPU',
      text: 'prepare_sample 先把这一批每条序列的温度排成一个列表：A、B、C 都是 0.6（各自 SamplingParams 里的 temperature）。再做成 float32 张量，放进锁页内存（GPU 能直接异步读的内存），异步拷上 GPU：non_blocking=True 表示 CPU 不等拷完就往下走。到了 GPU 上，它的形状是 (3,)：一条序列一个数。',
      code: ['nanovllm/engine/model_runner.py', 190, 193],
      view: [-10.3, -10.0, 10.3, -8.7],
      state: { fn: ['prepare_sample(seqs)', 'run() 第 216 行'], tlist: 2, trow: 2, arr: ['tl'] },
      notes: [
        { at: top(4.45, TRZ), title: '先是 Python 列表', text: '[seq.temperature for seq in seqs]（第 191 行）。' },
        { at: trAt(1), title: '再是 GPU 上的 (3,)', text: '同一个名字 temperatures 改指 GPU 上的张量（第 192 行）。' },
      ] },
    { title: 'logits 到了',
      text: '接着 run_model 让整个模型在 GPU 上算一遍，得到 logits：每条序列对词表里每个词各一个分数，形状 (3, 151936)。这里假设词表只有 4 个词：A 那一行是 [2.0, 1.0, 0.5, −1.0]。B、C 两行同样有分数，这一层不展开。分数越大，模型越觉得这个词该是下一个；但它们还不是概率。',
      code: ['nanovllm/engine/model_runner.py', 217, 217],
      view: [-10.3, -8.9, -1.0, -5.5],
      state: { fn: ['run_model(…)', 'run() 第 217 行'], L: 'raw', LHot: 1 },
      notes: [
        { at: cellAt(1, 0), title: 'A 这一行', text: '真实是 151936 个数，图里只画 4 个。' },
        { at: nameAt(1), title: 'bf16', text: '模型用 bf16（16 位浮点）算【外部：Qwen3-0.6B 的配置】，分数也是 bf16。' },
        { at: rowAt(1, 'B'), title: 'B、C 两行', text: '和 A 行一起算，一起走完下面每一步；只是不展开。' },
      ] },
    { title: '温度竖成一列',
      text: '进入 Sampler.forward（它带 @torch.compile：第一次调用时 PyTorch 把这几行编译成合并的 GPU 内核，算出来一样【外部】）。第 9 行先把 temperatures 从 (3,) 变成 (3, 1)：unsqueeze(dim=1) 只是换个看法，不复制数据。竖成一列后，第几行就对着第几条序列的温度，相除时这一个数会沿整行铺开（广播）。',
      code: ['nanovllm/layers/sampler.py', 7, 9],
      view: [-10.3, -10.3, 1.5, -5.5],
      state: { fn: FN_SMP, trow: 1, trRing: 1, tcol: 2, L: 'raw' },
      notes: [
        { at: rcAt(1), title: '(3, 1)：一行一个', text: 'A 行对着 A 的温度，B 对 B，C 对 C。' },
        { at: trAt(1), title: '原来的 (3,)', text: '不竖起来的话，(3,) 会和 151936 那一维对齐，形状对不上。' },
      ] },
    { title: '每行除以温度',
      text: 'logits.float() 先另做一份 float32 的副本，div_ 再在这份副本上原地相除：每一行除以自己那条序列的温度。A 行 [2.0, 1.0, 0.5, −1.0] ÷ 0.6 = [3.333, 1.667, 0.833, −1.667]，B、C 两行同样除以 0.6。温度小于 1，差距就被放大：照这样算下去第 0 个词的概率是 0.783，不除的话只有约 0.609。',
      code: ['nanovllm/layers/sampler.py', 9, 9],
      view: [-10.3, -9.0, 1.5, -2.5],
      state: { fn: FN_SMP, trow: 1, tcol: 1, ...LOG, LHot: 1, LnHot: 1, vm: VM_DIV },
      notes: [
        { at: vmAt(M1), title: '逐格相除', text: '除数 0.6 来自右边那一列，沿整行铺开。' },
        { at: nameAt(1), title: '名字改指副本', text: 'logits 这个名字现在指 float32 的副本；原来那份 bf16 不再用。' },
        { at: cellAt(1, 1), title: '原地改写', text: 'div_ 带下划线：直接改这张表，不另开新表。' },
      ] },
    { title: 'softmax：变成概率',
      text: 'softmax 把一行分数变成一行概率：每格取 e 的这么多次方，再除以整行之和。A 行：e^3.333 = 28.03、e^1.667 = 5.29、e^0.833 = 2.30、e^−1.667 = 0.19，和是 35.82，于是概率是 [0.783, 0.148, 0.064, 0.005]，加起来是 1。结果是一张新表 probs，形状仍是 (3, 151936)。温度用完了，收起来。',
      code: ['nanovllm/layers/sampler.py', 10, 10],
      view: [-10.3, -7.9, 1.5, -0.4],
      state: { fn: FN_SMP, ...LOG, LRing: 1, P: 'p', PHot: 1, vm: VM_SM },
      notes: [
        { at: vmAt(M1), title: 'e^x，再除以和', text: 'torch 实际会先减去每行最大值防止溢出，结果一样【外部】。' },
        { at: cellAt(2, 0), title: '0.783', text: '第 0 个词最可能，但不是唯一的可能。' },
        { at: nameAt(2), title: 'probs：新的一张表', text: 'logits 那张留在原处，不再改。' },
      ] },
    { title: '每格抽一个噪声',
      text: '第 11 行从里往外读。torch.empty_like(probs) 先开一张和 probs 一样大的空表；exponential_(1) 往每一格填一个随机数，服从均值为 1 的指数分布 Exp(1)：越接近 0 越常见，多数落在 0 到 2 之间，偶尔很大。这张表源码里没起名字，这里叫它 E。本例假设 A 行抽到 [2.5, 0.2, 0.9, 0.4]。',
      code: ['nanovllm/layers/sampler.py', 11, 11],
      view: [-10.3, 0.8, 1.5, 7.0],
      state: { fn: FN_SMP, ...LOG, P: 'p', E: 'e', EHot: 1, vm: VM_E },
      notes: [
        { at: cellAt(3, 1), title: '假设的一次抽样', text: '每一步采样都重新抽，每次都不一样。' },
        { at: nameAt(3), title: 'E 没有名字', text: '只活在第 11 行这一个表达式里，用完就扔。' },
      ] },
    { title: '噪声不低于 1e-10',
      text: 'clamp_min_(1e-10) 把小于 1e-10 的格子改成 1e-10。下一步要拿 E 当除数；要是抽到 0（或小到存不下的数），除出来就是无穷大。【推断】这个下限就是防这个的。本例 A 行的四个数都远大于 1e-10，原样不动。',
      code: ['nanovllm/layers/sampler.py', 11, 11],
      view: [-10.3, 0.8, 1.5, 7.0],
      state: { fn: FN_SMP, ...LOG, P: 'p', E: 'e', ERing: 1, vm: VM_CL },
      notes: [
        { at: vmAt(M2), title: '比较结果', text: '四个数逐个和 1e-10 比，都更大。' },
        { at: cellAt(3, 1), title: '0.2 也远大于下限', text: '1e-10 是 0.0000000001。' },
      ] },
    { title: '概率除以噪声',
      text: 'probs.div_(E)：A 行每一格的概率除以同一格的噪声，[0.783, 0.148, 0.064, 0.005] ÷ [2.5, 0.2, 0.9, 0.4] = [0.313, 0.739, 0.071, 0.013]。div_ 是原地改写：probs 这张表里从此不再是概率，而是“概率 ÷ 噪声”。第 1 个词概率小，但抽到的噪声更小（0.2），除出来反而最大。',
      code: ['nanovllm/layers/sampler.py', 11, 11],
      view: [-10.3, -2.7, 1.5, 5.7],
      state: { fn: FN_SMP, ...LOG, P: 'q', PHot: 1, Pn: '已 ÷ E', PnHot: 1, E: 'e', ERing: 1, vm: VM_DV },
      notes: [
        { at: vmAt(M2), title: '逐格相除', text: '同一列的概率除以同一列的噪声，各格互不相干。' },
        { at: cellAt(2, 1), title: '0.148 ÷ 0.2 = 0.739', text: '噪声小，这个词就被抬高了。' },
        { at: nameAt(2), title: '还叫 probs', text: '名字没变，里面的数已经换了。' },
      ] },
    { title: '取最大：第 1 个词',
      text: 'argmax(dim=-1) 在每一行里找最大那一格的下标。A 行 [0.313, 0.739, 0.071, 0.013] 里最大的是 0.739，下标 1——选中的是概率只有 0.148 的那个词，而不是最可能的第 0 个：这是抽样，不是挑最大概率（贪心）。B、C 两行同样各出一个下标。结果 sample_tokens 形状 (3,)，还在 GPU 上，forward 把它返回。',
      code: ['nanovllm/layers/sampler.py', 11, 12],
      view: [-10.3, -2.7, 1.5, 3.0],
      state: { fn: FN_SMP, ...DONE, PRing: 1, vm: VM_AM },
      notes: [
        { at: rcAt(2), title: 'sample_tokens', text: '一行一个下标；A 行是 1。金色 = 定下来了。' },
        { at: vmAt(M2 - 0.4), title: '比较结果', text: '四个数里 0.739 最大。' },
        { at: cellAt(2, 0), title: '最可能的这次没选上', text: '概率 0.783 的第 0 个词，这次被噪声压下去了。' },
      ] },
    { title: '假设：换一组噪声',
      text: '假设回到除以噪声之前，这一次抽到的是 E′ = [0.8, 0.9, 1.5, 0.6]（也是假设的数）。概率 ÷ E′ = [0.978, 0.164, 0.043, 0.009]，最大的是第 0 个词。同一行概率，噪声不同，选出来的词就不同；每一步采样都会重新抽噪声。',
      code: ['nanovllm/layers/sampler.py', 11, 11],
      view: [-10.3, -2.7, 1.5, 7.0],
      state: { fn: FN_SMP, ...LOG, P: 'q2', Pn: '已 ÷ E′', E: 'e2', S: '0', banner: 'e2', vm: VM_E2 },
      notes: [
        { at: top(MX - 3.0, M2 - 0.85), title: '这是假设', text: '虚线框里的数都是假设：真实这次抽到的是前面的 E。' },
        { at: cellAt(3, 0), title: 'E′ 的第 0 格是 0.8', text: '第 0 个词的噪声不大、概率又最大，这回它赢。' },
        { at: rcAt(2), title: '这回是 0', text: '下标 0：最可能的那个词。' },
      ] },
    { title: '为什么这就是抽样',
      text: '回到真实那一次。“按概率抽”的意思是：第 0 个词有 78.3% 的机会被选中，第 1 个词 14.8%……常见做法是把概率排成一根 0 到 1 的尺子，算出累加和，再随机点一个位置、二分查找它落在哪段。这里换了个办法：每个词各抽一个 Exp(1) 噪声，选“概率 ÷ 噪声”最大的那个。数学上可以证明，词 i 这样被选中的机会恰好是它的概率 pᵢ【外部：数学结论，源码里没写】。好处是不用累加、不用查找：一次逐格除法加一次 argmax，GPU 上每格各算各的。',
      code: ['nanovllm/layers/sampler.py', 11, 11],
      view: [-10.3, 7.0, 1.5, 10.8],
      state: { fn: FN_SMP, ...DONE, board: 1 },
      notes: [
        { at: top(BX0 + BL * (0.783 + 0.074), BSZ + 0.42, 0.14), title: '词 1 这段只占 0.148', text: '真实那一次选中的就是它：小概率的词也会被抽到。' },
        { at: top(-7.35, BSZ + 2.35), title: '常见做法', text: '源码里没有，只为对照：要先累加、再查找。' },
        { at: top(-1.4, BSZ + 2.35), title: '这里的做法', text: '第 11 行一行做完：除以噪声，取最大。' },
      ] },
    { title: '拷回 CPU：在这里等',
      text: '回到 run() 第 218 行：.tolist() 把 GPU 上的 sample_tokens 拷回 CPU，变成 Python 列表 token_ids。前面那些运算，CPU 只是把它们排进 GPU 的任务队列就往下走；.tolist() 要拿到真正的数，所以 rank 0 主线程停在这里，等 GPU 把排着的活全部做完、结果拷回来。',
      code: ['nanovllm/engine/model_runner.py', 218, 218],
      view: [-1.3, -2.6, 10.3, 3.6],
      state: { fn: ['.tolist()', 'run() 第 218 行'], lie: 1, ...DONE, Sring: 1, arr: ['tok'], tok: 1, vc: ['GPU 把排着的活全做完，才拷得回来', '主线程躺下：在等'] },
      notes: [
        { at: manAt, title: '躺着 = 在等', text: '结果拷回来之前，这个线程什么也不做。' },
        { at: tkAt(0), title: 'token_ids', text: '普通的 Python 列表，在 CPU 内存里：[1, …, …]。' },
        { at: rcAt(2), title: '从这里读', text: 'GPU 上的 sample_tokens。' },
      ] },
    { title: '交回调度器',
      text: 'run() 返回 token_ids（rank 1 返回 None）。引擎的 step() 拿到后交给 scheduler.postprocess 记账：按顺序一条序列配一个 token。A 拿到下标 1——在真实词表里，它就是全局示例里的 A#2——A 从 768 个 token 变成 769 个；B、C 也各拿到 B#2、C#2。',
      code: ['nanovllm/engine/llm_engine.py', 52, 53],
      view: [1.7, -2.6, 10.3, 3.6],
      state: { fn: ['step() → postprocess', 'engine 第 3 步 · 记账'], ...DONE, tok: 2, vc: ['A 追加 A#2：768 → 769 个 token', 'B、C 各追加 B#2、C#2'] },
      notes: [
        { at: tkAt(0), title: '下标 1 = A#2', text: '4 个词是假设；真实词表里它是某个 token 号，记作 A#2。' },
        { at: top(CPX, VCZ), title: '追加', text: 'seq.append_token（scheduler.py:88）。' },
      ] },
    { title: '参数只有三个',
      text: '温度从哪来？每条请求带一份 SamplingParams，只有三项：temperature（默认 1.0）、max_tokens（默认 64）、ignore_eos（默认 False）。A 传的是 temperature 0.6、max_tokens 256。没有 top-k、top-p 这类“只在前几个词里抽”的参数：Sampler 总是在整张词表上按概率抽。',
      code: ['nanovllm/sampling_params.py', 4, 8],
      view: [1.7, -7.2, 10.3, -2.4],
      state: { sp: 'real', nok: 1 },
      notes: [
        { at: top(CPX, SPZ - 0.3), title: 'A 的参数', text: '照 example.py:11：temperature 0.6、max_tokens 256。' },
        { at: top(CPX, VSZ), title: '没有截断', text: '虚线 = 不存在。' },
      ] },
    { title: '假设：温度设成 0',
      text: '假设有人想要贪心（每次都选概率最大的词），传了 temperature = 0。构造 SamplingParams 时 __post_init__ 就断言失败：“greedy sampling is not permitted”。【推断】Sampler 里只有“除以温度再抽”这一条路，温度为 0 时第 9 行会除以 0。想接近贪心，只能传一个很小的温度：差距被放得极大，概率几乎全压到分数最高的词上。',
      code: ['nanovllm/sampling_params.py', 10, 11],
      view: [1.7, -10.3, 10.3, -2.2],
      state: { sp: 'zero', banner: 't0', vs: ['0 > 1e-10？ 不成立', '→ 断言失败：greedy sampling is not permitted'] },
      notes: [
        { at: top(CPX - 2.5, -8.95), title: '这是假设', text: '本例三条请求的温度都是 0.6。' },
        { at: top(CPX, VSZ), title: '比较结果', text: 'assert temperature > 1e-10（第 11 行）。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.2,
    title: '一行分数变成一个 token',
    intro: '这是 rank 0 每一步的最后一段：模型刚算出每条序列对整张词表的分数（logits），这里把每一行变成一个 token，再交回调度器记账。数据是全局示例的引擎第 3 步（decode）：A、B、C 三行，温度都是 0.6。【假设】词表缩成 4 个词（真实是 151936 个），噪声是假设的一次抽样。只把 A 那一行展开演，B、C 两行同样算、调淡带过。',
    steps, set,
  };
}
