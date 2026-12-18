// 启动用的 mp.Pipe（主进程 ↔ Scheduler），只在开机用两次
//
// 比喻：两根桩之间架一根细金属杆（不是 ZMQ 那种带插口的明槽）。左桩是主进程那头，右桩是 Scheduler 那头；
// 杆下面的底板上印一个双头箭头：这根管两个方向都能走。走的时候是一张小纸条骑在杆上，
// 纸条前头的箭头尖指着去向，涂成发它的那个线程的颜色。
//
// 部件 → 源码（路径从 python/sglang/srt/ 起）
//   细杆 + 两根桩  reader, writer = mp.Pipe(duplex=True)：一对双向连接；主进程留 reader，writer 随子进程带过去
//                  （entrypoints/engine.py:957, 970-973）
//   双头箭头        duplex=True，两头都能 send / recv
//   纸条 args       主进程 reader.send((scheduler_args, ()))，scheduler_args = (server_args, port_args, gpu_id,
//                  tp_rank, pp_rank, None)（engine.py:996-1004, 2159-2165）；子进程 pipe.recv() 收到才开始建
//                  Scheduler（managers/data_parallel_controller.py:1057-1058）
//   纸条 ready      Scheduler 建完后 pipe_writer.send(scheduler.get_init_info())（managers/scheduler.py:8223），
//                  内容 {"status": "ready", "max_total_num_tokens", …}（:2339-2345）；主进程每 5 秒 poll 一次等它
//                  （engine.py:2188-2196）
//
// 状态 { msg: ''|'args'|'ready' }，默认 { msg: '' }
//   ''     杆上空着
//   args   纸条从左桩滑到杆的右半，箭头尖朝右（→ Scheduler），橙 = 调用方线程发的
//   ready  纸条从右桩滑到杆的左半，箭头尖朝左（→ 主进程），蓝 = Scheduler 主线程发的
export const demo = [{ msg: '' }, { msg: 'args' }, { msg: 'ready' }];

const SRT = 'python/sglang/srt/';

export default function pipe(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const baseH = 0.1;
  group.add(K.box(w, baseH, d, color, 0.12));

  // ---- 两根桩 + 细杆 ----
  const zr = -d / 2 + 0.5, postR = 0.22, postH = 0.46, px = w / 2 - 0.08 - postR;
  const rodY = baseH + 0.3, rodR = 0.055;
  for (const sx of [-1, 1]) {
    group.add(K.at(K.cyl(postR, postH, K.shade(color, 0.72), { seg: 28 }), sx * px, baseH, zr));
    group.add(K.at(K.cyl(postR * 0.55, 0.03, '#868e96', { seg: 20 }), sx * px, baseH + postH, zr));
  }
  const rg = new T.CylinderGeometry(rodR, rodR, 2 * px, 14);
  rg.rotateZ(Math.PI / 2);
  group.add(K.at(K.solid(rg, '#868e96'), 0, rodY, zr));

  // 底板上的双头箭头（两个方向都能走）
  const s = new T.Shape(), a = px - postR - 0.12, hd = 0.2, hw = 0.13, sh = 0.04;
  [[-a, 0], [-a + hd, -hw], [-a + hd, -sh], [a - hd, -sh], [a - hd, -hw], [a, 0], [a - hd, hw], [a - hd, sh], [-a + hd, sh], [-a + hd, hw]]
    .forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const ag = new T.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
  ag.rotateX(-Math.PI / 2);
  const az = zr + postR + 0.06;                      // 箭头在杆前面一点，别被杆挡住
  group.add(K.at(K.solid(ag, K.shade(color, 0.6), { edges: false }), 0, baseH, az));

  // 两头是谁
  const tagW = 1.0, tagD = 0.32, tagZ = az + hw + 0.04 + tagD / 2;
  group.add(K.at(K.silk('主进程', tagW, tagD), -px + 0.25, baseH + 0.012, tagZ));
  group.add(K.at(K.silk('Scheduler', tagW, tagD), px - 0.25, baseH + 0.012, tagZ));

  // ---- 纸条：骑在杆上，前头一个线程色的箭头尖。dir = +1 朝右（→ Scheduler），-1 朝左（→ 主进程）----
  const cardW = 0.78, cardH = 0.06, cardD = 0.4, cardY = rodY + rodR;
  const notes = {};
  for (const [msg, dir, who] of [['args', 1, 'caller'], ['ready', -1, 'sched']]) {
    const g = new T.Group();
    g.add(K.box(cardW, cardH, cardD, '#fffaf0', 0.04));
    g.add(K.at(K.silk(msg, cardW - 0.08, cardD - 0.06), 0, cardH + 0.012, 0));
    const cg = new T.ConeGeometry(0.15, 0.28, 18);
    cg.rotateZ(-dir * Math.PI / 2);                  // 尖朝 dir
    g.add(K.at(K.solid(cg, threads[who] || '#868e96'), dir * (cardW / 2 + 0.12), cardH / 2, 0));
    g.visible = false;
    group.add(g);
    notes[msg] = { g, dir };
  }
  const restX = (dir) => dir * 0.36, fromX = (dir) => -dir * (px - 0.1);

  // ---- 名字 ----
  const nameD = 0.85, nameZ = d / 2 - 0.06 - nameD / 2;
  if (label) group.add(K.at(K.silk(label, w - 0.3, nameD, { sub, ink: K.inkOn(color) }), 0, baseH + 0.012, nameZ));

  let gen = 0, shown = '';
  const place = (n, x, sc) => {
    n.g.visible = sc > 0.01;
    n.g.position.set(x, cardY, zr);
    n.g.scale.setScalar(Math.max(0.01, sc));
  };

  return {
    group,
    top: baseH,
    stand: [w / 2 - 0.4, d / 2 - 0.4],
    set(state, animate) {
      const msg = state && notes[state.msg] ? state.msg : '';
      const mine = ++gen, prev = shown;
      shown = msg;
      for (const [k, n] of Object.entries(notes)) if (k !== msg && k !== prev) place(n, 0, 0);
      if (!animate) { for (const [k, n] of Object.entries(notes)) place(n, restX(n.dir), k === msg ? 1 : 0); return; }
      K.tween(500, (t) => {
        if (mine !== gen) return;
        if (msg && msg !== prev) { const n = notes[msg]; place(n, fromX(n.dir) + (restX(n.dir) - fromX(n.dir)) * t, 0.3 + 0.7 * t); }
        if (prev && prev !== msg) { const n = notes[prev]; place(n, restX(n.dir) + n.dir * 0.4 * t, 1 - t); }   // 被收走：往前再走一点、消失
      });
    },
    legend: [
      { at: [0, rodY, zr],                                          // 杆的正中
        title: '一根双向 Pipe',
        text: 'mp.Pipe(duplex=True)：两头各一个连接，两边都能发、都能收。',
        ref: ['python/sglang/srt/entrypoints/engine.py', 957, 957] },
      { at: [restX(1), rodY, zr],                                   // args 纸条停的位置
        title: '先发配置',
        text: '主进程把全部配置和管道地址发过去；Scheduler 收到才开始建。',
        ref: ['python/sglang/srt/entrypoints/engine.py', 2159, 2165] },
      { at: [restX(-1), rodY, zr],                                  // ready 纸条停的位置
        title: '再回就绪',
        text: 'Scheduler 建完（含载权重）回 ready；主进程一直等这一包。',
        ref: ['python/sglang/srt/managers/scheduler.py', 8223, 8223] },
    ],
  };
}
