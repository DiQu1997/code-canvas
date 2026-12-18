// models/graphs.js —— 开机时录好的前向"录像"（CUDA graph），两组，摆在 GPU 底座上
//
// 比喻：一只深色托盘里码着两排录像带。后排是 prefill 分段图，按"这一步共几个 token"分档：
// 4、8、12 三盘单放（印着档位），后面 55 盘竖着排成一溜（16 … 8192），合计 58 档；
// 前排是 decode 图，按"批里几条"分：【假设下推断】4 行的小池子只录 1、2、4 三盘，右边虚线空位是真实配置才有的另外 33 种。
// 回放哪一盘，那一盘就抽起来、涂成 Scheduler 线程的蓝色。
//
// 部件 → 源码（路径相对 python/sglang/srt/）
//   后排 58 盘        prefill 档位表 4..32 每 4、48..256 每 16 …… 4608..8192 每 512：arg_groups/cuda_graph_hook.py:586-595
//                     （真实配置下到 8192 共 58 档，story.md 7.1【本机验证：桶表】）
//   前排 1、2、4      decode 批大小表 [1,2,4,8,12] + 16..256 每 8，共 36 种：cuda_graph_hook.py:611-616；
//                     被截到 req_to_token_pool.size（4 行【假设】）以内：model_executor/runner/base_cuda_graph_runner.py:89, 124
//   虚线空位 8…256    真实配置下才录的 33 种 decode 图（本演示的假设下不录）
//   深色托盘          所有图共用一个图显存池，第一次用时建、之后都复用：model_executor/runner_utils/pool.py:170-176
//   抽起的那盘        prefill 补到最近一档（补得超过 2 倍就不用图）：model_executor/runner/prefill_cuda_graph_runner.py:205, 1675-1686；
//                     decode 回放前先把输入抄进固定缓冲：model_executor/runner/decode_cuda_graph_runner.py:1814-1822
//
// 状态 { on: bool, play: '' | 'prefill12' | 'prefill4' | 'decode1' | 'decode2' }，默认 on = true、play = ''
//   on false = 还没录：所有带子不见，只剩虚线空位（名字和两行说明仍在）
//   play     = 正在回放的那一盘：抬起来、涂蓝
export const demo = [
  { on: false, play: '' },
  { on: true, play: '' },
  { on: true, play: 'prefill12' },
  { on: true, play: 'decode1' },
  { on: true, play: 'prefill4' },
  { on: true, play: 'decode2' },
];

const PAPER = '#fffaf0';

export default function graphs(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2, trayH = 0.1, top = trayH;
  const HOT = threads.sched, trayCol = K.shade(color, 0.42), stripCol = K.shade(color, 0.6);

  const ghost = (gw, gh, gd) => {
    const geo = K.rbox(gw, gh, gd, 0.05), m = K.solid(geo, color, { opacity: 0.35, edges: false });
    const ln = new T.LineSegments(new T.EdgesGeometry(geo, 40),
      new T.LineDashedMaterial({ color: K.shade(color, 1.35), dashSize: 0.09, gapSize: 0.07 }));
    ln.computeLineDistances();
    m.add(ln);
    return m;
  };

  add(K.box(w, trayH, d, trayCol, 0.12), 0, 0, 0);

  // 三列单放的带子 + 右边一块（后排是 55 盘那一溜，前排是虚线空位）
  const tW = 0.8, tGap = 0.06, x0 = -hw + 0.1;
  const colX = [0, 1, 2].map((i) => x0 + tW / 2 + i * (tW + tGap));
  const rx0 = x0 + 3 * (tW + tGap) + 0.02, rx1 = hw - 0.1, rW = rx1 - rx0, rX = (rx0 + rx1) / 2;
  const tD = 1.0, tH = 0.2, LIFT = 0.42;
  const rowP = { z: -hd + 0.1 + tD / 2 };                 // 后排：prefill
  const stripP = rowP.z + tD / 2 + 0.05 + 0.18;           // prefill 说明条
  const rowD = { z: stripP + 0.18 + 0.08 + tD / 2 };      // 前排：decode
  const stripD = rowD.z + tD / 2 + 0.05 + 0.18;           // decode 说明条

  const tapes = {}; // 名字 -> { g, body }
  const ghosts = [];
  const tape = (key, num, x, z) => {
    const g = new T.Group();
    const body = add(K.box(tW, tH, tD, color, 0.07), 0, 0, 0, g);
    add(K.box(tW - 0.14, 0.012, 0.52, PAPER, 0.03), 0, tH, -0.2, g);
    add(K.silk(String(num), tW - 0.2, 0.5, { ink: K.INK }), 0, tH + 0.024, -0.2, g);
    add(K.box(tW - 0.3, 0.012, 0.22, K.INK, 0.03), 0, tH, 0.3, g);
    for (const s of [-1, 1]) add(K.cyl(0.07, 0.022, PAPER, { seg: 14, edges: false }), s * 0.17, tH, 0.3, g);
    add(g, x, trayH, z);
    tapes[key] = { g, body };
    ghosts.push(add(ghost(tW, tH, tD), x, trayH, z));
  };
  [4, 8, 12].forEach((n, i) => tape('prefill' + n, n, colX[i], rowP.z));
  [1, 2, 4].forEach((n, i) => tape('decode' + n, n, colX[i], rowD.z));

  // 后排右边：其余 55 档（16 … 8192）竖着排成一溜，一盘一片
  const REST = 55, fileH = 0.5, pitch = (rW - 0.04) / REST;
  // 两种深浅相间，一盘一片看得出来
  const plateSet = [0, 1].map((j) => {
    const n = Math.ceil((REST - j) / 2);
    const m = new T.InstancedMesh(new T.BoxGeometry(pitch * 0.7, fileH, tD - 0.06),
      new T.MeshLambertMaterial({ color: j ? K.shade(color, 0.72) : K.shade(color, 1.12) }), n);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  });
  const mtx = new T.Matrix4();
  for (let i = 0; i < REST; i++) {
    mtx.setPosition(rx0 + 0.02 + pitch * (i + 0.5), trayH + fileH / 2, rowP.z);
    plateSet[i % 2].setMatrixAt(i >> 1, mtx);
  }
  const plateTag = add(K.silk('16 … 8192', rW - 0.1, 0.5, { ink: K.INK, sub: '另 55 档' }), rX, trayH + fileH + 0.012, rowP.z);
  ghosts.push(add(ghost(rW, fileH, tD - 0.06), rX, trayH, rowP.z));

  // 前排右边：真实配置才录的另外 33 种 decode 图，这里是虚线空位
  const restD = add(ghost(rW, tH, tD), rX, trayH, rowD.z);
  const restDTag = add(K.silk('8 … 256', rW - 0.2, 0.62, { ink: PAPER, sub: '【假设】未录' }), rX, trayH + tH + 0.012, rowD.z);

  // 两条说明
  for (const [z, txt] of [[stripP, 'prefill 图 · 按 token 数分档'], [stripD, 'decode 图 · 按批里几条分']]) {
    add(K.box(w - 0.2, 0.02, 0.36, stripCol, 0.05), 0, trayH, z);
    add(K.silk(txt, w - 0.4, 0.34, { ink: K.inkOn(stripCol) }), 0, trayH + 0.032, z);
  }

  // 名字：前沿左边；右前角留给小人
  const nz0 = stripD + 0.24, nameW = 3.0;
  add(K.silk(label, nameW, hd - 0.06 - nz0, { ink: K.inkOn(trayCol), sub }), -hw + 0.1 + nameW / 2, trayH + 0.012, (nz0 + hd - 0.06) / 2);

  const legend = [
    { at: [rX, trayH + fileH, rowP.z], title: 'prefill 图',
      text: 'prefill 图按一步共几个 token 分 58 档（4、8、12 … 8192），补到最近一档。',
      ref: ['python/sglang/srt/arg_groups/cuda_graph_hook.py', 586, 595] },
    { at: [colX[1], trayH + tH, rowD.z - 0.2], title: 'decode 图',
      text: '真实配置录 36 种批大小；【假设】只有 4 行时截到 4 以内，只录 1、2、4。',
      ref: ['python/sglang/srt/model_executor/runner/base_cuda_graph_runner.py', 124, 124] },
    { at: [colX[0], trayH + tH, rowP.z - 0.2], title: '补太多就不用',
      text: 'prefill 补齐后若超过原来 token 数的 2 倍，就不用图、直接跑。',
      ref: ['python/sglang/srt/model_executor/runner/prefill_cuda_graph_runner.py', 1681, 1686] },
    { at: [rX, trayH + tH, rowD.z + 0.3], title: '回放前先抄输入',
      text: '图只认录制时的固定地址，回放前把这一批的输入抄进固定缓冲。',
      ref: ['python/sglang/srt/model_executor/runner/decode_cuda_graph_runner.py', 1814, 1822] },
  ];

  const lift = Object.fromEntries(Object.keys(tapes).map((k) => [k, 0]));
  const place = (k, v) => { lift[k] = v; tapes[k].g.position.y = trayH + v * LIFT; };
  function set(st = {}, animate) {
    const on = st.on ?? true, play = on ? st.play ?? '' : '';
    for (const [k, t] of Object.entries(tapes)) { t.g.visible = on; K.paint(t.body, k === play ? HOT : color); }
    plateSet.forEach((m) => { m.visible = on; }); plateTag.visible = on;
    ghosts.forEach((m) => { m.visible = !on; });
    restD.visible = restDTag.visible = true;
    const from = { ...lift };
    if (!animate) { for (const k in tapes) place(k, k === play ? 1 : 0); return; }
    K.tween(450, (e) => { for (const k in tapes) place(k, from[k] + ((k === play ? 1 : 0) - from[k]) * e); });
  }
  set({}, false);

  return { group, top, stand: [hw - 0.5, (nz0 + hd) / 2], set, legend };
}
