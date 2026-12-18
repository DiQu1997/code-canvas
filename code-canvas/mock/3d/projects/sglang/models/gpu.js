// models/gpu.js —— 一张 H100（cuda:0），板外的大底座；权重、KV 池、req_to_token、FutureMap、CUDA graph、三条 CUDA 流都摆在它上面
//
// 比喻：平放的一块显卡：绿色 PCB 上一大片深色的显存区，远端一条窄边印着名字，左右两头各一排散热鳍片。
//
// 部件 → 源码（路径相对 python/sglang/srt/）
//   深色显存区（大平面） Scheduler 进程在这张卡上建权重、KV 池、req_to_token、FutureMap、CUDA graph：
//                        managers/scheduler.py:1343（init_memory_pools）；model_executor/model_runner.py:879（load_model）
//   后沿金手指           Scheduler 板的排线插在这：tp_size = 1【默认】，只起一个 Scheduler 进程，它只用 cuda:0：
//                        model_executor/model_runner.py:549（set_device）
//   远端名牌             印名字（GPU · cuda:0（H100））
//   远端两头的散热鳍片   算东西的芯片在卡上；只是"这是一张显卡"的外形提示，不对应具体代码
//
// 没有状态。scene.json 里摆在它上面的零件占 x ∈ [-15.1, 15.1]、z ∈ [-3.6, 4.6]（零件自己的坐标）：这一片必须平且空。
export const demo = [{}];

const METAL = '#ced4da';

export default function gpu(K, { w, d, color, label }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z) => { group.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;
  const pcbH = 0.2, top = 0.32;
  const deckCol = K.shade(color, 0.5), rim = K.shade(color, 0.78);

  // PCB + 显存区：显存区盖住上面零件占的那一片，四周露一圈 PCB 绿边
  add(K.box(w, pcbH, d, color, 0.14), 0, 0, 0);
  const dx0 = -hw + 0.25, dx1 = hw - 0.25, dz0 = -3.75, dz1 = hd - 0.2;
  add(K.box(dx1 - dx0, top - pcbH, dz1 - dz0, deckCol, 0.1), (dx0 + dx1) / 2, pcbH, (dz0 + dz1) / 2);

  // 远端一条窄边：z ∈ [bz0, bz1]
  const bz0 = -hd + 0.15, bz1 = -3.85, bzc = (bz0 + bz1) / 2, bd = bz1 - bz0;
  // 两头各一排散热鳍片（矮，不挡后面的东西）
  const finX = 3.0, nFin = 11, pitch = finX / nFin;
  for (const s of [-1, 1]) {
    const xa = s < 0 ? -hw + 0.3 : hw - 0.3 - finX;
    add(K.box(finX, 0.06, bd, K.INK, 0.05), xa + finX / 2, pcbH, bzc);
    for (let i = 0; i < nFin; i++) add(K.box(0.07, 0.42, bd - 0.12, METAL, 0.02), xa + pitch * (i + 0.5), pcbH + 0.06, bzc);
  }
  // 金手指：Scheduler 板的排线从后沿插进来（scene.json 的 links：世界 x 30–38 → 这里 x ∈ [-5.1, 2.9]）
  const px0 = -5.1, px1 = 2.9, nPin = 26, pp = (px1 - px0) / nPin;
  const pins = new T.InstancedMesh(new T.BoxGeometry(pp * 0.58, 0.03, 0.7), new T.MeshLambertMaterial({ color: '#e0b34a' }), nPin);
  const mtx = new T.Matrix4();
  for (let i = 0; i < nPin; i++) { mtx.setPosition(px0 + pp * (i + 0.5), pcbH + 0.015, -hd + 0.5); pins.setMatrixAt(i, mtx); }
  group.add(pins);
  // 名牌：后沿右段垫高一条，名字印在上面
  const lx0 = px1 + 0.5, lx1 = hw - 0.3 - finX - 0.3, lH = 0.14;
  add(K.box(lx1 - lx0, lH, bd, rim, 0.08), (lx0 + lx1) / 2, pcbH, bzc);
  if (label) add(K.silk(label, lx1 - lx0 - 0.3, bd - 0.1, { ink: K.inkOn(rim) }), (lx0 + lx1) / 2, pcbH + lH + 0.012, bzc);

  const legend = [
    { at: [(px0 + px1) / 2, pcbH + 0.03, -hd + 0.5], title: '一张卡',
      text: 'tp_size 默认 1：只起一个 Scheduler 进程，它只用 cuda:0 这一张卡。',
      ref: ['python/sglang/srt/model_executor/model_runner.py', 549, 549] },
    { at: [dx1 - 0.3, top, dz1 - 0.3], title: '显存里有什么',
      text: 'KV 池和 req_to_token 在这里建；权重、FutureMap、CUDA graph 也都在这张卡上。',
      ref: ['python/sglang/srt/managers/scheduler.py', 1343, 1343] },
  ];

  return { group, top, legend };
}
