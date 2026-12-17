// NCCL 进程组（两张 GPU 之间的集合通信）
//
// 比喻：一座桥 / 交换台。一根横梁从左边 GPU 0 穿到右边 GPU 1，两头各压着一个托盘，正中是汇合用的圆台；
// 圆台和托盘之间的两段梁上画这次的流向，barrier 时圆台上立一道闸。
//
// 部件 → 源码
//   横梁 + 圆台   进程组本身：dist.init_process_group("nccl", "tcp://localhost:2333", ...)（nanovllm/engine/model_runner.py:26）；
//                 圆台上印这次在做哪种操作
//   左 / 右托盘   rank 0 / rank 1 各自 GPU 上参与这次通信的张量
//   橙 / 蓝块     哪一份来自 rank 0（橙）、哪一份来自 rank 1（蓝）
//   梁上的箭头    两段都朝外 = all_reduce（两边都拿回整份）；两段都朝左 = gather 到 rank 0
//
// 状态：{ op: null | 'init' | 'barrier' | 'all_reduce' | 'gather' }，默认 null（托盘空、梁上无箭头）
//   init        橙块、蓝块并排站上圆台：两个进程各自入组，在这里等到对方（model_runner.py:26）
//   barrier     圆台上立起一道开着的闸，橙块、蓝块分站两边：两边都到了才放行（model_runner.py:44, 46, 53）
//   all_reduce  两边托盘上都是"橙叠蓝"的一摞，箭头朝两边：两卡的部分和相加，两边都拿到整份
//               （nanovllm/layers/linear.py:154-155；词嵌入 nanovllm/layers/embed_head.py:39-41）。叠起来 = 相加
//   gather      左托盘上橙、蓝首尾接成一长条，右托盘只剩一个空位（None），箭头都朝左：
//               rank 1 的半张词表分数交给 rank 0 拼成整张（embed_head.py:62-65）。接成长条 = 拼接
// 橙蓝两色在这里只表示"这一份是哪个 rank 贡献的"；NCCL 会合的是两张卡上的内核，不是两个主线程。
export const demo = [{ op: null }, { op: 'init' }, { op: 'barrier' }, { op: 'all_reduce' }, { op: 'gather' }];

const WORD = { init: '入组', barrier: '等齐', all_reduce: '相加', gather: '拼到 0' };

export default function nccl(K, { w, d, color, label, sub, threads }) {
  const T = K.THREE, group = new T.Group();
  const baseH = 0.1, dark = K.shade(color, 0.45);
  group.add(K.box(w, baseH, d, color, 0.12));

  // ---- 一根横梁从左（GPU 0）穿到右（GPU 1）：两头是托盘，正中是汇合圆台 ----
  const zc = -0.15, beamH = 0.1, beamTop = baseH + beamH;
  group.add(K.at(K.box(w - 0.06, beamH, 0.26, dark, 0.04), 0, baseH, zc));
  const hubR = 0.38, hubH = 0.16, hubTop = baseH + hubH;
  group.add(K.at(K.cyl(hubR, hubH, '#ced4da', { seg: 32 }), 0, baseH, zc));
  const words = {};
  for (const [op, t] of Object.entries(WORD)) {
    const s = K.at(K.silk(t, hubR * 1.6, 0.34, { ink: K.INK }), 0, hubTop + 0.012, zc + 0.1);   // 偏前，入组时方块站在后半边不挡字
    s.visible = false;
    group.add(s);
    words[op] = s;
  }

  // 托盘：压在横梁两头上
  const bayX = 1.13, bayW = 0.58, bayL = 2.1, bayH = 0.14, bayTop = baseH + bayH;
  for (const sx of [-1, 1]) group.add(K.at(K.box(bayW, bayH, bayL, K.shade(color, 0.7), 0.05), sx * bayX, baseH, zc));

  // 张量块：SW × SH × SL
  const SW = 0.46, SL = 0.8, SH = 0.16;
  const slab = (c, opt) => { const m = K.box(SW, SH, SL, c, 0.04, opt); group.add(m); return m; };
  const L0 = slab(threads.caller), L1 = slab(threads.r1), R0 = slab(threads.caller), R1 = slab(threads.r1);
  const ghost = slab('#fffaf0', { opacity: 0.4 });
  const none = K.silk('None', SW - 0.04, 0.3, { ink: '#495057' });
  group.add(none);

  // 横梁上、圆台和托盘之间的两段箭头（纸白，平躺）。dir = -1 尖朝左，+1 尖朝右
  const segA = hubR + 0.03, segB = bayX - bayW / 2 - 0.03, segLen = segB - segA;
  const arrow = (cx, dir) => {
    const s = new T.Shape(), a = segLen / 2, hd = 0.2, sh = 0.05, hw = 0.13;
    [[-a, 0], [-a + hd, -hw], [-a + hd, -sh], [a, -sh], [a, sh], [-a + hd, sh], [-a + hd, hw]]
      .forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    if (dir > 0) g.rotateY(Math.PI);
    const m = K.at(K.solid(g, '#fffaf0'), cx, beamTop, zc);
    group.add(m);
    return m;
  };
  const mid = (segA + segB) / 2;
  // all_reduce：两段都朝外（两边都拿回整份）；gather：两段都朝左（右边的交给左边）
  const outL = arrow(-mid, -1), outR = arrow(mid, 1), inR = arrow(mid, -1);
  const arrows = { all_reduce: [outL, outR], gather: [outL, inR] };

  // 闸：圆台前后两根柱子 + 顶上的横杆（打开）
  const gate = new T.Group(), postH = 0.66, gz = hubR + 0.14;
  for (const s of [-1, 1]) gate.add(K.at(K.cyl(0.05, postH, '#868e96', { seg: 12 }), 0, 0, s * gz));
  gate.add(K.at(K.box(0.09, 0.08, 2 * gz + 0.14, '#868e96', 0.03), 0, postH - 0.02, 0));
  group.add(K.at(gate, 0, baseH, zc));

  // 入组 / 等齐时，两边各一个"到了"的方块
  const CU = 0.26;
  const cubeA = K.box(CU, CU, CU, threads.caller, 0.05), cubeB = K.box(CU, CU, CU, threads.r1, 0.05);
  group.add(cubeA, cubeB);

  // ---- 名字 ----
  const nameD = 0.95, nameZ = d / 2 - 0.06 - nameD / 2;
  if (label) group.add(K.at(K.silk(label, w - 0.3, nameD, { sub, ink: K.inkOn(color) }), 0, baseH + 0.012, nameZ));

  // ---- 状态 → 每个会动的东西的位置 [x, y, z]（null = 不出现）----
  const H = [0, -1, 0];   // 藏起来时的位置（不出现时也要有个起点给动画用）
  function layout(op) {
    const p = { L0: null, L1: null, R0: null, R1: null, ghost: null, A: null, B: null, gate: false };
    if (op === 'init') { p.A = [-0.15, hubTop, zc - 0.2]; p.B = [0.15, hubTop, zc - 0.2]; }
    if (op === 'barrier') { p.gate = true; p.A = [-mid, beamTop, zc]; p.B = [mid, beamTop, zc]; }
    if (op === 'all_reduce') {
      p.L0 = [-bayX, bayTop, zc]; p.L1 = [-bayX, bayTop + SH, zc];
      p.R0 = [bayX, bayTop, zc]; p.R1 = [bayX, bayTop + SH, zc];
    }
    if (op === 'gather') {
      p.L0 = [-bayX, bayTop, zc - SL / 2 - 0.01]; p.L1 = [-bayX, bayTop, zc + SL / 2 + 0.01];
      p.ghost = [bayX, bayTop, zc];
    }
    return p;
  }
  const movers = { L0, L1, R0, R1, ghost, A: cubeA, B: cubeB };
  // 出现的东西从哪儿来：蓝块在 gather 里从右边托盘滑过来，其余原地长出
  const origin = { L1: (op) => (op === 'gather' ? [bayX, bayTop, zc] : null) };
  const pos = {};
  for (const k of Object.keys(movers)) pos[k] = null;

  let gen = 0;
  function place(k, from, to, t) {
    const m = movers[k];
    if (!to) { m.visible = false; return; }
    m.visible = true;
    const a = from || to;
    m.position.set(a[0] + (to[0] - a[0]) * t, a[1] + (to[1] - a[1]) * t, a[2] + (to[2] - a[2]) * t);
    m.scale.setScalar(from ? 1 : Math.max(0.001, t));
  }

  return {
    group,
    top: baseH,
    stand: [0, -d / 2 + 0.36],
    set(state, animate) {
      const op = state && state.op ? state.op : null;
      const p = layout(op);
      for (const [k, s] of Object.entries(words)) s.visible = k === op;
      for (const m of [outL, outR, inR]) m.visible = (arrows[op] || []).includes(m);
      gate.visible = p.gate;
      none.visible = !!p.ghost;
      if (p.ghost) none.position.set(p.ghost[0], p.ghost[1] + SH + 0.012, p.ghost[2]);
      const from = {};
      for (const k of Object.keys(movers)) {
        from[k] = pos[k] || (origin[k] && origin[k](op)) || null;
        pos[k] = p[k];
      }
      const mine = ++gen;
      if (!animate) { for (const k of Object.keys(movers)) place(k, p[k], p[k], 1); return; }
      K.tween(500, (t) => { if (mine === gen) for (const k of Object.keys(movers)) place(k, from[k], p[k], t); });
    },
    legend: [
      { at: [0, hubTop, zc],                                       // 汇合圆台
        title: '汇合建组',
        text: '在 localhost:2333 汇合建组；TCP 只管汇合，数据走 NCCL。',
        ref: ['nanovllm/engine/model_runner.py', 26, 26] },
      { at: [bayX, bayTop, zc],                                    // 右托盘中央
        title: '部分和相加',
        text: '每层 2 次：两卡的部分和相加，两边都拿到整份；会合的是 GPU，主线程不等。',
        ref: ['nanovllm/layers/linear.py', 154, 155] },
      { at: [-bayX, bayTop, zc - SL / 2],                          // 左托盘后半
        title: '拼到 rank 0',
        text: 'rank 1 把半张词表的分数交给 rank 0 拼成整张，自己拿到 None。',
        ref: ['nanovllm/layers/embed_head.py', 63, 65] },
      { at: [0, baseH + 0.3, zc + gz],                             // 圆台前面那根闸柱
        title: '等齐再走',
        text: '开机搭共享内存时、退出时各一次 barrier：两边都到了才一起往下走。',
        ref: ['nanovllm/engine/model_runner.py', 44, 46] },
    ],
  };
}
