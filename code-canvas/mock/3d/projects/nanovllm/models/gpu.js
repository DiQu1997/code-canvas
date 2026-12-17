// models/gpu.js —— 一张显卡（板外的大底座，半份权重 / KV cache / CUDA graph 三个零件摆在它上面）
//
// 比喻：平放的一张显卡。绿色 PCB，中间一大块深色的显存区，后沿一排金手指插着进程的排线，
// 左后角一排散热鳍片（下面就是算东西的芯片），侧边一个接口座接 NCCL 的排线。
//
// 部件 → 源码
//   深色显存区（大平面）   默认设备设成 cuda 之后才建模型，参数直接落在这张卡上：nanovllm/engine/model_runner.py:30-31；
//                          KV 块（:115）、CUDA graph 的显存池（:242-245）也都申请在这里
//   后沿金手指             每个进程只用一张卡 torch.cuda.set_device(rank)：model_runner.py:27；板子的排线从这里插进来
//   侧边接口座             NCCL 进程组：model_runner.py:26；用在 linear.py:155、embed_head.py:41、:64
//                          只画接着 NCCL 的那一侧（cuda:0 在 +x，cuda:1 在 -x，从名字里的 cuda:N 读出）；读不出就两侧都画
//   左后角散热鳍片 + 芯片  前向的矩阵乘、注意力都在卡上算，CPU 在 .tolist() 拷回采样结果时才等它：model_runner.py:217-218
//   后沿名牌               印着这个零件的名字（GPU N · cuda:N）
//
// 没有状态。top 是显存区的高度；x ∈ [-10.45, 10.45]、z ∈ [-2.15, 3.3] 这一片是平的、空的。
export const demo = [{}];

const METAL = '#ced4da', STEEL = '#868e96', GOLD = '#e0b34a';

export default function gpu(K, { w, d, color, label }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;
  const pcbH = 0.22, top = 0.4;
  const deckCol = K.shade(color, 0.55), rim = K.shade(color, 0.8);

  // PCB + 显存区：显存区占满中间，前沿和两侧各露出一点 PCB 的绿边
  add(K.box(w, pcbH, d, color, 0.14), 0, 0, 0);
  const dx0 = -hw + 0.35, dx1 = hw - 0.35, dz0 = -2.15, dz1 = hd - 0.2;
  add(K.box(dx1 - dx0, top - pcbH, dz1 - dz0, deckCol, 0.1), (dx0 + dx1) / 2, pcbH, (dz0 + dz1) / 2);

  // 后沿（-z）一条带子：z ∈ [-hd+0.12, -2.25]
  const bz0 = -hd + 0.12, bz1 = -2.25, bzc = (bz0 + bz1) / 2, bd = bz1 - bz0;

  // 左后角：芯片（深色底座）+ 一排散热鳍片
  const hx0 = -hw + 0.3, hx1 = -5.0, nFin = 16;
  add(K.box(hx1 - hx0, 0.12, bd, K.INK, 0.06), (hx0 + hx1) / 2, pcbH, bzc);
  const pitch = (hx1 - hx0 - 0.1) / nFin;
  for (let i = 0; i < nFin; i++) add(K.box(0.07, 0.62, bd - 0.1, METAL, 0.02), hx0 + 0.05 + pitch * (i + 0.5), pcbH + 0.12, bzc);
  add(K.box(hx1 - hx0 - 0.2, 0.05, 0.1, STEEL, 0.03), (hx0 + hx1) / 2, pcbH + 0.74, bzc); // 一根压条把鳍片串起来

  // 金手指：进程的排线从后沿插进来（场景里排线落在 x ≈ -4.2..2.0）
  const fx0 = -4.45, fx1 = 2.25, nPin = 22, fp = (fx1 - fx0) / nPin;
  const pins = new T.InstancedMesh(new T.BoxGeometry(fp * 0.58, 0.03, 0.62), new T.MeshLambertMaterial({ color: GOLD }), nPin);
  const mtx = new T.Matrix4();
  for (let i = 0; i < nPin; i++) { mtx.setPosition(fx0 + fp * (i + 0.5), pcbH + 0.015, -hd + 0.42); pins.setMatrixAt(i, mtx); }
  group.add(pins);

  // 名牌：后沿右半段垫高一条，名字印在上面
  const lx0 = 2.7, lx1 = hw - 0.3, lH = 0.18;
  add(K.box(lx1 - lx0, lH, bd, rim, 0.08), (lx0 + lx1) / 2, pcbH, bzc);
  if (label) add(K.silk(label, lx1 - lx0 - 0.3, bd - 0.08, { ink: K.inkOn(rim) }), (lx0 + lx1) / 2, pcbH + lH + 0.012, bzc);

  // 侧边接口座（NCCL 排线贴地从侧面插进来，z ∈ [-1.5, 1.5]）
  const m = /cuda:(\d+)/.exec(label || '');
  const sides = m ? [m[1] === '0' ? 1 : -1] : [1, -1];
  const portW = 0.3, portH = 0.52, portD = 3.4;
  for (const s of sides) {
    add(K.box(portW, portH, portD, K.INK, 0.06), s * (hw - portW / 2), 0, 0);
    add(K.box(0.12, 0.04, portD - 0.4, GOLD, 0.03), s * (hw - portW / 2), portH, 0);
  }
  const ps = sides[0];

  const legend = [
    { at: [(fx0 + fx1) / 2, pcbH + 0.03, -hd + 0.42], title: '一个进程一张卡',
      text: 'rank 0 只用 cuda:0，rank 1 只用 cuda:1，各占一张。',
      ref: ['nanovllm/engine/model_runner.py', 27, 27] },
    { at: [ps * (hw - portW / 2), portH + 0.04, 0], title: 'NCCL 接口',
      text: '两卡之间走 NCCL：每层两次 all_reduce，输出层一次 gather。',
      ref: ['nanovllm/engine/model_runner.py', 26, 26] },
    { at: [-4.7, top, dz1 - 0.15], title: '显存',
      text: '先把默认设备设成这张卡再建模型，参数直接落在显存里；KV 块和录像也在这。',
      ref: ['nanovllm/engine/model_runner.py', 30, 31] },
    { at: [(hx0 + hx1) / 2, pcbH + 0.74, bzc], title: '算力在这',
      text: '前向的矩阵乘、注意力都在卡上算；rank 0 拷回采样结果时等它算完。',
      ref: ['nanovllm/engine/model_runner.py', 217, 218] },
  ];

  // 小人站在半份权重和 KV cache 之间的缝里
  return { group, top, stand: [-4.7, 0.6], legend };
}
