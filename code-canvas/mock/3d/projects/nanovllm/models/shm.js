// 共享内存 "nanovllm" 1 MiB + Event（rank 0 → rank 1 的命令通道，只有去程）
//
// 比喻：一块字节格（内存条的一角）+ 一根信号旗。rank 0 把命令写进格子、把旗升起来；rank 1 看见旗升起，
// 读走命令，再把旗放下。
//
// 部件 → 源码（nanovllm/engine/model_runner.py）
//   字节格（4 行 × 13 格） 这块共享内存的开头几格。整块 2**20 字节、名叫 "nanovllm"，rank 0 建（:43），
//                         rank 1 过了 barrier 按名字挂上（:46-47）；只有两卡及以上才有（:41）
//   深色的前 4 格          长度：pickle 后的字节数，写在 buf[0:4]，小端（:79-80；读：:71）
//   印着命令的格子          buf[4:n+4]，pickle 的 [方法名, 参数…]（:78, 81；读：:72）
//   最后一排空格            1 MiB 里没用到的部分（写之前不检查长度会不会超）
//   地上的箭头 → +x         单向：只有 rank 0 写（:77 断言 rank == 0），只有 rank 1 读（:69 断言 rank > 0）；
//                         rank 1 的结果不走这里，走 NCCL
//   信号旗                 Event，每个 worker 一个，由 LLMEngine 用 spawn 上下文建（llm_engine.py:26-30）；
//                         rank 0 写完置位（:82-83），rank 1 在 event.wait() 上睡、读完 clear（:70, 73）
//
// 写满多少格是示意（真比例下 1 MiB 里一条命令连一行都占不满）：decode 的序列只带最后一个 token
// （sequence.py:72-74），所以 decode 命令画得短（一行），prefill 带整段 token 列表，画得长（两三行）。
//
// 状态：{ msg: null|字符串, set: false|true }，默认 { msg: null, set: false }
//   msg  最近一次写进去的命令；null = 还没写过（格子全空、长度格也空）
//   set  Event 是否置位：旗升到顶、涂成 rank 0 的橙色；false = 旗落到底、灰色
export const demo = [
  { msg: null, set: false },
  { msg: 'run [A] prefill', set: true },
  { msg: 'run [A, B, C] decode', set: false },
];

const COLS = 13, ROWS = 4, HDR = 4;          // 每行 13 格；前 4 格是长度
const PX = 0.22, PZ = 0.36, CX = 0.19, CZ = 0.31;
const LOW = 0.05, HIGH = 0.16;               // 空格 / 写过的格子的高度

// 一条命令占几格（示意）：decode 一行，prefill 一条序列两行，多条序列三行
function cellsFor(msg) {
  if (!msg) return 0;
  const row = COLS - HDR;
  if (!/prefill/.test(msg)) return row;
  const inside = (msg.match(/\[([^\]]*)\]/) || [, ''])[1];
  return inside.split(',').length > 1 ? row + 2 * COLS : row + COLS;
}

export default function shm(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const baseH = 0.1;
  const base = color, empty = '#fffaf0', full = K.shade(color, 0.8), head = K.shade(color, 0.5);
  group.add(K.box(w, baseH, d, base, 0.12));

  // ---- 字节格：行 0 在后（-z），从左往右、从后往前一格一格编号 ----
  const x0 = -(COLS - 1) * PX / 2, zg = -0.25, z0 = zg - (ROWS - 1) * PZ / 2;
  group.add(K.at(K.box(COLS * PX + 0.08, 0.03, ROWS * PZ + 0.06, K.shade(color, 0.62), 0.05), 0, baseH, zg));
  const tray = baseH + 0.03;
  const cells = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const m = K.box(CX, 1, CZ, empty, 0.03);
    group.add(K.at(m, x0 + c * PX, tray, z0 + r * PZ));
    cells.push(m);
  }
  const cellX = (c) => x0 + c * PX, rowZ = (r) => z0 + r * PZ;

  // 长度格上的字
  const hdrW = HDR * PX - 0.03, hdrX = (cellX(0) + cellX(HDR - 1)) / 2;
  const lenSilk = K.at(K.silk('长度', hdrW, CZ, { ink: '#ffffff' }), hdrX, 0, rowZ(0));
  group.add(lenSilk);
  // 命令文字印在第 0 行的数据格上；每种命令一块字，用到时才造
  const msgW = (COLS - HDR) * PX - 0.03, msgX = (cellX(HDR) + cellX(COLS - 1)) / 2;
  const msgSilks = new Map();
  const msgSilk = (msg) => {
    if (!msgSilks.has(msg)) {
      const s = K.at(K.silk(msg, msgW, CZ, { ink: '#ffffff' }), msgX, tray + HIGH + 0.012, rowZ(0));
      s.visible = false;
      s.rotation.y = lenSilk.rotation.y;   // 跟着别的字掉头（视角转过来后才造的字也要朝对）
      group.add(s);
      msgSilks.set(msg, s);
    }
    return msgSilks.get(msg);
  };

  // ---- 地上的单向箭头：从左（rank 0）指向右（rank 1）----
  const az = zg + ROWS * PZ / 2 + 0.16, tip = w / 2 - 0.1, tail = -w / 2 + 0.1, neck = tip - 0.3;
  const s = new T.Shape();
  [[tail, -0.045], [neck, -0.045], [neck, -0.12], [tip, 0], [neck, 0.12], [neck, 0.045], [tail, 0.045]]
    .forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const ag = new T.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false });
  ag.rotateX(-Math.PI / 2);
  group.add(K.at(K.solid(ag, head), 0, baseH, az));

  // ---- 名字 ----
  const nameD = 0.86, nameZ = d / 2 - 0.06 - nameD / 2;
  if (label) group.add(K.at(K.silk(label, w - 0.3, nameD, { sub, ink: K.inkOn(base) }), 0, baseH + 0.012, nameZ));

  // ---- 信号旗（Event）：在后面一条，旗面朝 +x（rank 1 那边）飘 ----
  const fx = 0.35, fz = -d / 2 + 0.34, poleH = 1.0, flagW = 0.6, flagH = 0.34;
  group.add(K.at(K.cyl(0.13, 0.06, '#868e96'), fx, baseH, fz));
  group.add(K.at(K.cyl(0.035, poleH, '#ced4da', { seg: 12 }), fx, baseH, fz));
  group.add(K.at(K.solid(new T.SphereGeometry(0.06, 14, 10), '#e0b34a'), fx, baseH + poleH + 0.02, fz));
  const flag = K.box(flagW, flagH, 0.04, '#868e96', 0.02);
  group.add(flag);
  const flagLow = baseH + 0.1, flagHigh = baseH + poleH - flagH - 0.02;
  flag.position.set(fx + 0.02 + flagW / 2, flagLow, fz);

  // ---- 状态 ----
  const cur = { h: cells.map(() => LOW), fy: flagLow };
  const apply = (h, fy) => {
    cells.forEach((m, i) => { m.scale.y = h[i]; });
    lenSilk.position.y = tray + h[0] + 0.012;
    flag.position.y = fy;
    cur.h = h.slice(); cur.fy = fy;
  };
  apply(cur.h, cur.fy);
  let gen = 0;

  return {
    group,
    top: baseH,
    stand: [-0.85, fz],
    set(state, animate) {
      const msg = state && state.msg != null ? String(state.msg) : null;
      const set = !!(state && state.set);
      const n = cellsFor(msg);
      // 写过的格子抬高、着色：长度格深色，命令格主色；没写的是纸白。长度格没写时也留一点颜色，好认出"开头 4 格"
      const to = cells.map((m, i) => {
        const isHdr = i < HDR, on = !!msg && (isHdr || i - HDR < n);
        K.paint(m, isHdr ? (on ? head : full) : (on ? full : empty));
        return on ? HIGH : LOW;
      });
      for (const sk of msgSilks.values()) sk.visible = false;
      if (msg) msgSilk(msg).visible = true;
      K.paint(flag, set ? threads.caller : '#868e96');
      const fy = set ? flagHigh : flagLow;
      const mine = ++gen;
      if (!animate) { apply(to, fy); return; }
      const fromH = cur.h.slice(), fromY = cur.fy;
      K.tween(450, (k) => {
        if (mine !== gen) return;
        apply(fromH.map((a, i) => a + (to[i] - a) * k), fromY + (fy - fromY) * k);
      });
    },
    legend: [
      { at: [hdrX, tray + LOW, rowZ(0)],                                   // 长度格
        title: '前 4 字节是长度',
        text: '先写命令有多少字节（小端），后面紧跟命令本身；写之前不查会不会超过 1 MiB。',
        ref: ['nanovllm/engine/model_runner.py', 79, 81] },
      { at: [cellX(8), tray + LOW, rowZ(2)],                               // 数据格中部
        title: '命令本体',
        text: 'pickle 后的 [方法名, 参数…]，如 run、一批序列、是否 prefill。',
        ref: ['nanovllm/engine/model_runner.py', 78, 78] },
      { at: [fx + 0.02 + flagW / 2, flagLow + flagH / 2, fz],              // 旗（落下时的位置）
        title: 'Event 叫醒',
        text: 'rank 0 写完就置位；rank 1 睡在 wait() 上，醒来读完命令再清掉。',
        ref: ['nanovllm/engine/model_runner.py', 70, 73] },
      { at: [tip - 0.15, baseH + 0.04, az],                                // 箭头尖
        title: '只有去程',
        text: '只有 rank 0 写、rank 1 读；rank 1 的结果走 NCCL 交回。',
        ref: ['nanovllm/engine/model_runner.py', 76, 77] },
    ],
  };
}
