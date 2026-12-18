// ZMQ 单向管道（PUSH → PULL），地址 ipc://<临时文件>。同一个模型摆三处：① 请求管、② 出 token 管、③ 回文本管。
//
// 比喻：一条明槽（敞口的传送槽）。左头是推的插口（PUSH），右头是收的插口（PULL），槽底的箭纹只朝 +x；
// 某一头接上了，那头的插口变实、外侧插着一根插头；包是一只深色的信封，躺在槽里，信封上贴着它装的是哪几条请求。
//
// 部件 → 源码（路径从 python/sglang/srt/ 起）
//   整条槽        一条 PUSH→PULL 管道，地址是 ipc:// + 一个临时文件名（server_args.py:963-965）
//   左插口 PUSH   ① TokenizerManager 的 send_to_scheduler，bind（managers/tokenizer_manager.py:1025-1027）
//                 ② Scheduler 的 send_to_detokenizer，connect（managers/scheduler_components/ipc_channels.py:59-61）
//                 ③ Detokenizer 的 send_to_tokenizer，connect（managers/detokenizer_manager.py:109-111）
//   右插口 PULL   ① Scheduler 的 recv_from_tokenizer，connect（ipc_channels.py:36-38）
//                 ② Detokenizer 的 recv_from_scheduler，bind（detokenizer_manager.py:102-104）
//                 ③ TokenizerManager 的 recv_from_detokenizer，bind（tokenizer_manager.py:1021-1023）
//   插口上的小字  bind / connect（get_zmq_socket 的第 4 个参数，utils/network.py:522-527）
//   信封          一个包：一个 pickle 过的 Python 对象（默认 SGLANG_USE_PICKLE_IPC=True，environ.py:448；
//                 send_pyobj / recv_pyobj，managers/io_struct.py:3222-3232）。①：TokenizedGenerateReqInput，
//                 或一批的 BatchTokenizedGenerateReqInput；②：BatchTokenIDOutput；③：BatchStrOutput
//   信封上的色块  这个包里装着哪几条请求（A / B / C 的身份色 + 字母）；"B+C" 是一个包里两条
//
// 三根管用同一个模型，哪一头 bind 由名字开头的 ①②③ 决定（opts 里没有零件 id）。
// 状态 { ends: 0|1|2, pkt: ''|'A'|'B+C' }，默认 { ends: 2, pkt: '' }
//   ends  接上了几头：0 = 两个插口都是虚的占位；1 = connect 的那一头先接上（三根管都是 Scheduler 先 connect，
//         早于 bind 一方；ZMQ 允许 connect 早于 bind【外部】）；2 = 两头都接上
//   pkt   管里此刻的包；'' = 空槽。包出现时从 PUSH 那头滑进来，消失时朝 PULL 那头滑走
export const demo = [
  { ends: 0, pkt: '' },
  { ends: 1, pkt: '' },
  { ends: 2, pkt: '' },
  { ends: 2, pkt: 'A' },
  { ends: 2, pkt: 'B+C' },
];

const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };
const SRT = 'python/sglang/srt/';
// 每根管：哪一头 bind、装什么、出处
const PIPES = {
  '①': {
    bind: 'push', obj: 'TokenizedGenerateReqInput',
    bindText: '推端在主进程 bind 这个地址；收端 Scheduler 来 connect。',
  },
  '②': {
    bind: 'pull', obj: 'BatchTokenIDOutput',
    bindText: '收端在 Detokenizer bind 这个地址；推端 Scheduler 来 connect。',
  },
  '③': {
    bind: 'pull', obj: 'BatchStrOutput',
    bindText: '收端在主进程 bind 这个地址；推端 Detokenizer 来 connect。',
  },
};

export default function ipc(K, { w, d, color, label, sub }) {
  const T = K.THREE, group = new T.Group();
  const PKEY = PIPES[String(label || '').trim()[0]] ? String(label).trim()[0] : '①';
  const P = PIPES[PKEY];
  const baseH = 0.1;
  group.add(K.box(w, baseH, d, color, 0.12));

  // ---- 明槽：后墙高、前墙矮（相机在 +z 一侧，看得见槽里）----
  const sockW = 0.46, plugL = 0.2;
  const tx = w / 2 - plugL - sockW;                 // 槽的半长
  const tz = 0.45, zc = -d / 2 + 0.08 + tz;          // 槽的半深、中线
  const floorH = 0.06, fy = baseH + floorH;
  group.add(K.at(K.box(2 * tx, floorH, 2 * tz, K.shade(color, 1.25), 0.03), 0, baseH, zc));
  group.add(K.at(K.box(2 * tx, 0.36, 0.08, K.shade(color, 0.78), 0.03), 0, baseH, zc - tz + 0.04));
  group.add(K.at(K.box(2 * tx, 0.12, 0.08, K.shade(color, 0.78), 0.03), 0, baseH, zc + tz - 0.04));

  // 槽底的箭纹：三个尖朝 +x 的 V
  const chevron = (cx) => {
    const s = new T.Shape(), a = 0.16, b = 0.26, t = 0.09;
    [[-a, -b], [-a + t, -b], [a, 0], [-a + t, b], [-a, b], [a - t, 0]].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return K.at(K.solid(g, K.shade(color, 0.55), { edges: false }), cx, fy, zc);
  };
  const chevX = [-0.62, 0, 0.62].map((f) => f * tx);
  for (const cx of chevX) group.add(chevron(cx));

  // ---- 两个插口：实的（接上）和虚的（还没接）各一份，切换可见；接上时外侧插着一根插头 ----
  const sockH = 0.5, sockC = K.shade(color, 0.6);
  const ghostSock = () => {
    const geo = K.rbox(sockW, sockH, 2 * tz, 0.06);
    const m = K.solid(geo, color, { opacity: 0.4, edges: false });
    const ln = new T.LineSegments(new T.EdgesGeometry(geo, 40),
      new T.LineDashedMaterial({ color: K.shade(color, 0.45), dashSize: 0.08, gapSize: 0.06 }));
    ln.computeLineDistances();
    m.add(ln);
    return m;
  };
  const ends = {};
  for (const [key, sx] of [['push', -1], ['pull', 1]]) {
    const x = sx * (tx + sockW / 2);
    const on = K.at(K.box(sockW, sockH, 2 * tz, sockC, 0.06), x, baseH, zc);
    const off = K.at(ghostSock(), x, baseH, zc);
    const pg = new T.CylinderGeometry(0.14, 0.14, plugL, 16);
    pg.rotateZ(Math.PI / 2);
    pg.translate(sx * plugL / 2, 0, 0);               // 从插口外侧面往外伸
    const plug = K.at(K.solid(pg, '#868e96'), sx * (tx + sockW), baseH + 0.28, zc);
    const tag = K.silk(key.toUpperCase(), sockW - 0.06, 2 * tz - 0.1, { ink: '#ffffff', rot: true });
    group.add(on, off, plug, K.at(tag, x, baseH + sockH + 0.012, zc));
    ends[key] = { on, off, plug, tag, x };
  }
  const connFirst = P.bind === 'push' ? 'pull' : 'push';

  // ---- 信封：深色扁盒，上面贴请求的色块 + 字母 ----
  const env = new T.Group();
  const envW = 1.0, envH = 0.14, envD = 0.68;
  env.add(K.box(envW, envH, envD, '#343a40', 0.05));
  const flap = new T.Shape();
  [[-envW / 2 + 0.03, -envD / 2 + 0.03], [envW / 2 - 0.03, -envD / 2 + 0.03], [0, 0.02]].forEach(([x, y], i) => (i ? flap.lineTo(x, y) : flap.moveTo(x, y)));
  const fg = new T.ExtrudeGeometry(flap, { depth: 0.01, bevelEnabled: false });
  fg.rotateX(-Math.PI / 2);                          // 信封口：一块朝后的三角（shape 的 +y → 世界 -z）
  env.add(K.at(K.solid(fg, '#5c636a', { edges: false }), 0, envH, 0));
  const chips = {};
  for (const r of Object.keys(RID)) {
    const c = new T.Group();
    c.add(K.box(0.36, 0.03, 0.4, RID[r], 0.04));
    c.add(K.at(K.silk(r, 0.34, 0.38, { ink: '#ffffff' }), 0, 0.042, 0));
    c.position.set(0, envH + 0.01, 0.1);
    env.add(c);
    chips[r] = c;
  }
  const envX = 0.04 * tx;
  group.add(env);

  // ---- 名字 ----
  const nameD = 1.0, nameZ = d / 2 - 0.06 - nameD / 2;
  if (label) group.add(K.at(K.silk(label, w - 0.3, nameD, { sub, ink: K.inkOn(color) }), 0, baseH + 0.012, nameZ));

  // ---- 状态 ----
  const cur = { plug: { push: 1, pull: 1 }, ex: envX, es: 1, pkt: '' };
  const label3 = (pkt) => {                          // 信封上贴哪几块色块：一块居中，两块左右分开
    const rids = pkt.match(/[ABC]/g) || [];
    for (const r of Object.keys(chips)) chips[r].visible = rids.includes(r);
    rids.forEach((r, i) => { chips[r].position.x = (i - (rids.length - 1) / 2) * 0.42; });
  };
  const apply = (p, ex, es) => {
    for (const k of ['push', 'pull']) {
      ends[k].plug.visible = p[k] > 0.01;
      ends[k].plug.scale.x = Math.max(0.01, p[k]);
    }
    env.visible = es > 0.01;
    env.position.set(ex, fy, zc);
    env.scale.setScalar(Math.max(0.01, es));
    cur.plug = { ...p }; cur.ex = ex; cur.es = es;
  };
  const inX = -tx + envW / 2, outX = tx - envW / 2;  // 包从 PUSH 那头进、朝 PULL 那头走
  let gen = 0;

  return {
    group,
    top: baseH,
    stand: [w / 2 - 0.4, d / 2 - 0.4],
    set(state, animate) {
      const n = state && state.ends != null ? +state.ends : 2;
      const pkt = state && state.pkt ? String(state.pkt) : '';
      const want = { push: n >= 2 || (n === 1 && connFirst === 'push') ? 1 : 0,
                     pull: n >= 2 || (n === 1 && connFirst === 'pull') ? 1 : 0 };
      for (const k of ['push', 'pull']) { ends[k].on.visible = !!want[k]; ends[k].off.visible = !want[k]; }
      const had = cur.es > 0.01 ? cur.pkt : '';
      const mine = ++gen;
      if (!animate) { if (pkt) label3(pkt); apply(want, envX, pkt ? 1 : 0); cur.pkt = pkt; return; }
      const fromP = { ...cur.plug };
      let x0 = cur.ex, s0 = cur.es, x1 = envX, s1 = 1;
      if (pkt && pkt !== had) { label3(pkt); x0 = inX; s0 = 0.02; }   // 新包：从 PUSH 头滑进来
      if (!pkt) { x1 = had ? outX : cur.ex; s1 = 0; }                  // 包被收走：朝 PULL 头滑走
      cur.pkt = pkt;
      K.tween(500, (k) => {
        if (mine !== gen) return;
        apply({ push: fromP.push + (want.push - fromP.push) * k, pull: fromP.pull + (want.pull - fromP.pull) * k },
          x0 + (x1 - x0) * k, s0 + (s1 - s0) * k);
      });
    },
    // 三根管的图例出处各不相同；出处必须是字面量，所以按管道各写一组
    legend: ({
      '①': [
        { at: [ends[P.bind].x, baseH + sockH / 2, zc + tz], title: 'bind 的一头', text: P.bindText,
          ref: ['python/sglang/srt/managers/tokenizer_manager.py', 1025, 1027] },
        { at: [chevX[0], fy, zc], title: '只朝一个方向', text: 'PUSH 只能发、PULL 只能收；包按推进去的先后排队【外部：ZMQ】。',
          ref: ['python/sglang/srt/managers/scheduler_components/ipc_channels.py', 36, 38] },
        { at: [envX, fy + envH, zc], title: '包是 pickle 对象', text: '包是 ' + P.obj + '，默认 pickle 后发。',
          ref: ['python/sglang/srt/managers/io_struct.py', 3222, 3232] },
        { at: [ends[connFirst].x, baseH + sockH / 2, zc + tz], title: '地址是临时文件', text: '地址是 ipc:// 加一个临时文件名，开机时在 PortArgs 里定好。',
          ref: ['python/sglang/srt/server_args.py', 964, 964] },
      ],
      '②': [
        { at: [ends[P.bind].x, baseH + sockH / 2, zc + tz], title: 'bind 的一头', text: P.bindText,
          ref: ['python/sglang/srt/managers/detokenizer_manager.py', 102, 104] },
        { at: [chevX[0], fy, zc], title: '只朝一个方向', text: 'PUSH 只能发、PULL 只能收；包按推进去的先后排队【外部：ZMQ】。',
          ref: ['python/sglang/srt/managers/scheduler_components/ipc_channels.py', 59, 61] },
        { at: [envX, fy + envH, zc], title: '包是 pickle 对象', text: '包是 ' + P.obj + '，默认 pickle 后发。',
          ref: ['python/sglang/srt/managers/io_struct.py', 3222, 3232] },
        { at: [ends[connFirst].x, baseH + sockH / 2, zc + tz], title: '地址是临时文件', text: '地址是 ipc:// 加一个临时文件名，开机时在 PortArgs 里定好。',
          ref: ['python/sglang/srt/server_args.py', 965, 965] },
      ],
      '③': [
        { at: [ends[P.bind].x, baseH + sockH / 2, zc + tz], title: 'bind 的一头', text: P.bindText,
          ref: ['python/sglang/srt/managers/tokenizer_manager.py', 1021, 1023] },
        { at: [chevX[0], fy, zc], title: '只朝一个方向', text: 'PUSH 只能发、PULL 只能收；包按推进去的先后排队【外部：ZMQ】。',
          ref: ['python/sglang/srt/managers/detokenizer_manager.py', 109, 111] },
        { at: [envX, fy + envH, zc], title: '包是 pickle 对象', text: '包是 ' + P.obj + '，默认 pickle 后发。',
          ref: ['python/sglang/srt/managers/io_struct.py', 3222, 3232] },
        { at: [ends[connFirst].x, baseH + sockH / 2, zc + tz], title: '地址是临时文件', text: '地址是 ipc:// 加一个临时文件名，开机时在 PortArgs 里定好。',
          ref: ['python/sglang/srt/server_args.py', 963, 963] },
      ],
    })[PKEY],
  };
}
