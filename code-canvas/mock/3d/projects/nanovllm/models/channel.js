// 派活通道 · ModelRunner.call —— 同一段代码，两块板上各一份：rank 0 是投件口，rank 1 是收件盒。
//
// 比喻：一条只有去程的信件通道。命令是一张"信"：左头 4 小格是长度（4 字节，小端），后面是 pickle 的 [方法名, 参数…]。
// 两块板上命令都朝 +x 走（rank 0 板在左、共享内存在两板之间、rank 1 板在右）：rank 0 那份的箭头从投件口伸出右边沿，
// rank 1 那份的箭头从左边沿伸进收件盒。模型构造时不知道自己是哪个 rank，rank 由 set 的状态给，两套部件按 rank 显示其一。
//
// 部件 → 源码（nanovllm/engine/model_runner.py）
//   rank 0 投件口（红色邮筒，顶上一道投信缝）  write_shm：pickle → shm.buf[0:4] 写长度 n → shm.buf[4:n+4] 写数据   :76-81
//   rank 0 半插进缝里的信                      data = pickle.dumps([method_name, *args])；4 小格 = 4 字节长度        :78-80
//   rank 0 拉铃杆                              for event in self.event: event.set()（rank 0 手里是 worker 的 Event 列表） :82-83
//   rank 0 朝外的箭头                          call：rank 0 且多卡才先 write_shm，然后不等回音就自己执行同名方法  :85-89
//   rank 1 朝里的箭头 + 收件盒 + 盒里的信      read_shm：读前 4 字节得 n，pickle.loads 出 [方法名, 参数…]           :71-72
//   rank 1 铃架上的铃                          self.event.wait() 睡在这里；读完 self.event.clear()                   :70, :73
//   rank 1 绕着小人的循环箭头                  loop：while True 读命令 → self.call 执行；method_name == "exit" 才 break :61-66；构造完就进 loop :45-48
//   没画的：共享内存本身（板外的那块浅红零件）、shm.close / unlink 的退出收尾（:50-55）。
//
// 状态 { rank: 0|1, cmd: null|'run'|'exit', wait: true|false }（缺省 rank 0、cmd null；rank 1 缺省 wait true）
//   rank 0  cmd 有值：信半插在缝里（印 run / exit，顶边橙）、拉铃杆拉下（橙）、朝外箭头亮橙；null：缝空、杆竖着、箭头暗
//   rank 1  wait true：铃灰、静止，盒空，循环箭头实心（在循环里睡着）
//           wait false + cmd：铃蓝并摆起、信浮在盒口（顶边蓝）、朝里箭头亮蓝
//           wait false + cmd null：开机还没进循环——循环箭头和进件箭头都半透明（共享内存还没挂上），铃灰，盒空
//           cmd 'exit'：信印 exit，循环箭头变半透明（跳出循环）
export const demo = [
  { rank: 0, cmd: null },
  { rank: 0, cmd: 'run' },
  { rank: 1, cmd: null, wait: true },
  { rank: 1, cmd: 'run', wait: false },
  { rank: 1, cmd: null, wait: false },
];

const PAPER = '#fffaf0', STEEL = '#868e96', STEEL_L = '#ced4da';

export default function channel(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const ORANGE = threads.caller, BLUE = threads.r1;
  const add = (parent, m, x, y, z) => { parent.add(K.at(m, x, y, z)); return m; };

  const DECK = 0.16;
  const deckC = K.shade(color, 0.55), pale = K.shade(color, 1.5);
  add(group, K.box(w, DECK, d, deckC, 0.12), 0, 0, 0);

  // ---- 名字：最前面一整条 ----
  const nameZ0 = 0.58, nameZ1 = d / 2 - 0.07, nameZ = (nameZ0 + nameZ1) / 2;
  if (label) add(group, K.silk(label, w - 0.3, nameZ1 - nameZ0, { sub, ink: K.inkOn(deckC) }), 0, DECK + 0.012, nameZ);

  // 两份共用的站位（引擎把调用方线程摆在 z-0.5、rank 1 线程摆在 z+0.5）
  const SX = -1.5, SZ = -0.55;
  // 两份共用的"信箱"位置
  const BX = 0.1, BZ = -0.68, BW = 1.6, BD = 1.4;

  // 一张信：左头 4 小格 = 长度，后面印方法名；顶边一条亮色（谁在处理它）
  function letter() {
    const g = new T.Group(), CW = 1.2, CH = 0.72, CT = 0.04;
    g.add(K.box(CW, CH, CT, PAPER, 0.02));
    const face = new T.Group();           // 正面（+z）上的东西：先在一块平躺的面上摆，再整体立起来
    face.rotation.x = Math.PI / 2;
    face.position.set(0, CH / 2, CT / 2 + 0.006);
    g.add(face);
    for (let i = 0; i < 4; i++) add(face, K.box(0.09, 0.01, 0.09, K.INK, 0.01, { edges: false }), -CW / 2 + 0.12 + i * 0.115, 0, -0.06);
    const words = {};
    for (const t of ['run', 'exit']) {
      const s = K.silk(t, 0.66, 0.36, { ink: K.INK });
      words[t] = add(face, s, 0.2, 0.005, -0.06);
    }
    const band = add(g, K.box(CW, 0.07, CT + 0.01, STEEL_L, 0.02, { edges: false, glow: 0.01 }), 0, CH - 0.07, 0);
    return { g, words, band, CW, CH };
  }

  // 一支平躺的箭头（朝 +x），长 len
  function arrow(len, wid) {
    const s = new T.Shape(), hl = 0.3, x0 = -len / 2, x1 = len / 2;
    [[x0, -wid / 4], [x1 - hl, -wid / 4], [x1 - hl, -wid / 2], [x1, 0], [x1 - hl, wid / 2], [x1 - hl, wid / 4], [x0, wid / 4]]
      .forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    const g = new T.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return K.solid(g, pale, { glow: 0.01 });
  }

  // ═════════════ rank 0：投件口 ═════════════
  const r0 = add(group, new T.Group(), 0, 0, 0);
  const boxH = 0.7, boxTop = DECK + boxH;
  add(r0, K.box(BW, boxH, BD, color, 0.2), BX, DECK, BZ);
  add(r0, K.box(BW + 0.08, 0.06, BD + 0.08, K.shade(color, 0.85), 0.22), BX, boxTop, BZ);   // 顶盖
  const lidTop = boxTop + 0.06, slotZ = BZ - 0.25;
  add(r0, K.box(1.3, 0.012, 0.13, K.INK, 0.03, { edges: false }), BX, lidTop, slotZ);   // 投信缝
  add(r0, K.silk('写命令', 1.3, 0.42, { ink: K.inkOn(K.shade(color, 0.85)) }), BX, lidTop + 0.012, BZ + 0.4);
  const L0 = letter();
  const slide0 = add(r0, new T.Group(), BX, lidTop, slotZ);
  const lean0 = add(slide0, new T.Group(), 0, 0, 0);
  lean0.rotation.x = -0.32;
  lean0.add(K.at(L0.g, 0, -0.34, 0));   // 下半截插在缝里
  // 朝外的箭头：从邮筒伸到右边沿
  const out0x0 = BX + BW / 2 + 0.08, out0 = add(r0, arrow(w / 2 - 0.06 - out0x0, 0.6), (out0x0 + w / 2 - 0.06) / 2, DECK, BZ);
  // 拉铃杆：右后角
  const LVX = 1.56, LVZ = -1.2;
  add(r0, K.box(1.12, 0.16, 0.44, K.shade(color, 0.85), 0.06), LVX, DECK, LVZ);
  const pivot = add(r0, new T.Group(), LVX + 0.16, DECK + 0.16, LVZ);
  add(pivot, K.cyl(0.04, 0.72, STEEL, { seg: 10 }), 0, 0, 0);
  const knob = add(pivot, K.solid(new T.SphereGeometry(0.12, 16, 10), STEEL, { edges: false, glow: 0.01 }), 0, 0.76, 0);
  add(r0, K.silk('敲铃', 0.46, 0.4, { ink: K.inkOn(K.shade(color, 0.85)) }), LVX - 0.3, DECK + 0.16 + 0.012, LVZ);

  // ═════════════ rank 1：收件盒 ═════════════
  const r1 = add(group, new T.Group(), 0, 0, 0);
  const wallH = 0.34, wt = 0.08, tx0 = BX - BW / 2, tx1 = BX + BW / 2, tz0 = BZ - BD / 2, tz1 = BZ + BD / 2;
  add(r1, K.box(BW, 0.06, BD, K.shade(color, 0.85), 0.12), BX, DECK, BZ);                     // 盒底
  add(r1, K.box(BW, wallH, wt, color, 0.03), BX, DECK, tz0 + wt / 2);                           // 后墙
  add(r1, K.box(BW, wallH * 0.75, wt, color, 0.03), BX, DECK, tz1 - wt / 2);                    // 前墙（矮一点，看得进盒里）
  add(r1, K.box(wt, wallH, BD - 2 * wt, color, 0.03), tx1 - wt / 2, DECK, BZ);                  // 右墙
  // 左墙在后半段开一个口：信从共享内存那边（-x）进来；箭头走在后面，绕开前面小人脚下的循环箭头
  const INZ = -1.08, gap = 0.48, iz0 = INZ - gap / 2, iz1 = INZ + gap / 2;
  add(r1, K.box(wt, wallH, iz0 - (tz0 + wt), color, 0.03), tx0 + wt / 2, DECK, (tz0 + wt + iz0) / 2);
  add(r1, K.box(wt, wallH, tz1 - wt - iz1, color, 0.03), tx0 + wt / 2, DECK, (iz1 + tz1 - wt) / 2);
  const inX0 = -w / 2 + 0.06, inX1 = tx0 + 0.2;
  const in1 = add(r1, arrow(inX1 - inX0, 0.46), (inX0 + inX1) / 2, DECK, INZ);
  const L1 = letter();
  const lift1 = add(r1, new T.Group(), BX - 0.05, DECK + 0.06, BZ + 0.05);
  const tilt1 = add(lift1, new T.Group(), 0, 0, 0);
  tilt1.add(L1.g);
  // 铃架：右后，两根柱子一根横梁，铃挂在中间
  const FX = 1.6, FZ = -0.9, FW = 1.0, FH = 1.28;
  for (const s of [-1, 1]) add(r1, K.cyl(0.045, FH - DECK, STEEL, { seg: 10 }), FX + s * FW / 2, DECK, FZ);
  add(r1, K.box(FW + 0.12, 0.07, 0.1, STEEL, 0.02), FX, FH - 0.07, FZ);
  const swing = add(r1, new T.Group(), FX, FH - 0.07, FZ);
  const BR = 0.3;
  const prof = [[0.001, -0.6], [BR, -0.6], [BR * 0.96, -0.55], [BR * 0.72, -0.43], [BR * 0.55, -0.27], [BR * 0.45, -0.12], [BR * 0.3, -0.03], [0.001, -0.02]]
    .map(([r, y]) => new T.Vector2(r, y));
  const bell = add(swing, K.solid(new T.LatheGeometry(prof, 24), STEEL_L, { glow: 0.01 }), 0, 0, 0);
  const clap = add(swing, K.solid(new T.SphereGeometry(0.08, 12, 8), STEEL, { edges: false }), 0, -0.64, 0);
  add(r1, K.silk('等铃', 0.8, 0.42, { ink: K.inkOn(deckC) }), FX, DECK + 0.012, FZ + 0.62);
  // 循环箭头：平躺在小人脚下，一圈 300° 加一个箭头
  const RZ = SZ + 0.5, RR = 0.5;
  const ring = add(r1, new T.Group(), SX, DECK + 0.02, RZ);
  const arc = 5.2;
  const tor = new T.TorusGeometry(RR, 0.07, 8, 40, arc);
  tor.rotateX(-Math.PI / 2);
  const ringMesh = add(ring, K.solid(tor, PAPER, { edges: false }), 0, 0, 0);
  const headG = new T.ConeGeometry(0.16, 0.32, 12);
  const head = add(ring, K.solid(headG, PAPER, { edges: false }), 0, 0, 0);
  // 箭头尖放在弧的末端，沿切线方向。torus 在 xy 平面里从 +x 起逆时针，rotateX(-π/2) 后角 a 处的点是 (R cos a, 0, -R sin a)
  head.position.set(RR * Math.cos(arc), 0.06, -RR * Math.sin(arc));
  head.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(-Math.sin(arc), 0, -Math.cos(arc)));
  const ringMats = [ringMesh.material, head.material];

  // ---- 状态 ----
  const cOrange = new T.Color(ORANGE), cBlue = new T.Color(BLUE), cPale = new T.Color(pale), cSteelL = new T.Color(STEEL_L), cSteel = new T.Color(STEEL), mix = new T.Color();
  const lit = (m, from, to, k, glow) => { mix.lerpColors(from, to, k); K.paint(m, mix); m.material.emissiveIntensity = 0.01 + glow * k; };
  const cur = { c0: 0, lv: 0, c1: 0, bell: 0, loop: 1, path: 1 };
  const fade = (mats, a) => { for (const m of mats) { m.opacity = 0.35 + 0.65 * a; m.transparent = a < 0.99; m.depthWrite = a > 0.99; } };
  const pathMats = [in1.material, in1.children[0].material];
  let rank = 0, gen = 0;
  function draw(v) {
    // rank 0
    L0.g.visible = v.c0 > 0.02;
    slide0.scale.setScalar(Math.max(v.c0, 0.02));
    slide0.position.y = lidTop + 0.25 * (1 - v.c0);
    lit(L0.band, cSteelL, cOrange, v.c0, 0.5);
    lit(out0, cPale, cOrange, v.c0, 0.5);
    pivot.rotation.z = 0.2 - 0.65 * v.lv;         // 竖着略往 -x 靠 → 往 +x（rank 1 那边）拉下
    lit(knob, cSteel, cOrange, v.lv, 0.6);
    // rank 1
    L1.g.visible = v.c1 > 0.02;
    lift1.scale.setScalar(Math.max(v.c1, 0.02));
    lift1.position.y = DECK + 0.06 + 0.32 * v.c1;
    tilt1.rotation.x = -0.25 * v.c1;
    lit(L1.band, cSteelL, cBlue, v.c1, 0.5);
    lit(in1, cPale, cBlue, v.c1, 0.5);
    lit(bell, cSteelL, cBlue, v.bell, 0.45);
    lit(clap, cSteel, cBlue, v.bell, 0.3);
    swing.rotation.z = 0.2 * v.bell;
    clap.position.x = -0.07 * v.bell;
    fade(ringMats, v.loop);
    fade(pathMats, v.path);
  }
  function set(state, animate) {
    const st = state || {};
    rank = st.rank === 1 ? 1 : 0;
    const cmd = st.cmd === 'run' || st.cmd === 'exit' ? st.cmd : null;
    const wait = rank === 1 ? (st.wait ?? true) : false;
    r0.visible = rank === 0; r1.visible = rank === 1;
    for (const L of [L0, L1]) for (const t in L.words) L.words[t].visible = t === (cmd || 'run');
    const awake = rank === 1 && !wait && !!cmd;
    const to = {
      c0: rank === 0 && cmd ? 1 : 0, lv: rank === 0 && cmd ? 1 : 0,
      c1: awake ? 1 : 0, bell: awake ? 1 : 0,
      loop: rank === 1 && (wait || (cmd === 'run')) ? 1 : 0,   // 在循环里：睡着等，或醒着在跑 run；没进循环 / 收到 exit 跳出 → 半透明
      path: rank === 1 && !wait && !cmd ? 0 : 1,                // 开机还没进循环：共享内存还没挂上，进件的箭头半透明
    };
    const from = { ...cur }, my = ++gen;
    const step = (k) => {
      if (my !== gen) return;
      for (const key in to) cur[key] = from[key] + (to[key] - from[key]) * k;
      draw(cur);
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  const legend0 = [
    { at: [BX, lidTop, slotZ], title: '先写进共享内存',
      text: '把 [方法名, 参数…] pickle 后写进 1 MiB 共享内存，前 4 字节记长度。', ref: ['nanovllm/engine/model_runner.py', 76, 81] },
    { at: [LVX + 0.16, DECK + 0.16 + 0.25, LVZ], title: '再敲铃',
      text: '给每个 worker 的 Event 置位，把睡着的 rank 1 叫醒。', ref: ['nanovllm/engine/model_runner.py', 82, 83] },
    { at: [(out0x0 + w / 2) / 2, DECK + 0.05, BZ], title: '不等回音',
      text: '敲完铃就自己执行同名方法，不等 rank 1 回话；rank 1 直接执行，不写。', ref: ['nanovllm/engine/model_runner.py', 85, 89] },
  ];
  const legend1 = [
    { at: [FX, FH - 0.45, FZ], title: '睡在 Event 上',
      text: 'read_shm 先 event.wait()：铃没响，这个线程就一直睡着。', ref: ['nanovllm/engine/model_runner.py', 68, 70] },
    { at: [BX + 0.3, DECK + 0.1, BZ + 0.3], title: '读出、清铃',
      text: '醒来按前 4 字节的长度读出命令、反序列化，再清掉 Event。', ref: ['nanovllm/engine/model_runner.py', 71, 74] },
    { at: [SX - RR, DECK + 0.05, RZ], title: '不返回的循环',
      text: '构造函数最后一行就进 loop：读命令、执行；收到 exit 才跳出，构造才返回。', ref: ['nanovllm/engine/model_runner.py', 45, 66] },
    { at: [(inX0 + inX1) / 2, DECK + 0.05, INZ], title: '只有去程',
      text: 'rank 1 的 run 返回 None；它算的东西经 NCCL 交回，不走这里。', ref: ['nanovllm/engine/model_runner.py', 214, 220] },
  ];

  return {
    group, top: DECK, stand: [SX, SZ], set,
    get legend() { return rank === 1 ? legend1 : legend0; },
  };
}


// ───────────── 进入内部：引擎第 3 轮的一条 run 命令怎么从 rank 0 到 rank 1；为什么只有去程 ─────────────
//
// 画面：左 rank 0 进程（橙色小人 = 它的主线程），右 rank 1 进程（蓝色小人 = 它的主线程），中间是两边共用的
// Event 和共享内存，最后面一排是两张 GPU、它们之间的 NCCL 和会合行（barrier / all_reduce / gather 都画在这一行）。
// 站着 = 在跑，躺下 = 在等。"轮" = 引擎主循环调一次 step()（story 第 10 节）。
//
// 部件 → 源码（nanovllm/engine/model_runner.py，另注明的除外）
//   中间 shm.buf                       共享内存 "nanovllm"，2²⁰ 字节：rank 0 建（create=True），rank 1 过 barrier 后挂上   :41-47
//     4 个长度格                       buf[0:4] = n 的 4 字节小端；rank 1 读回 int.from_bytes(..., "little")             :71, :79-80
//     分段的数据行                     buf[4:n+4] = pickle 的 [方法名, 参数…]；分段按 pickletools 的输出（示意 token 号） :72, :78, :81
//     灰色的尾巴                       n 以后的字节没人清，是上一条命令的残留；读的时候只读 n 个字节                       :72, :81
//   中间小旗 + 状态牌                  Event：置位 = 旗升起，清除 = 旗放倒在杆脚                                          :70, :73, :82-83
//                                      rank 0 的 self.event 是 [event]，rank 1 的是 event 本身                            llm_engine.py:26-31
//   两边的名牌 + 值                    rank、world_size、self.event、self.shm；call / write_shm / read_shm / loop 的局部变量  :17-24, :61-89
//   两边的函数牌 + 小人                这一刻在哪个函数里、站着在跑 / 躺下在等；rank 1 进程结束时小人收掉
//   左下 金牌                          Sequence 的 __getstate__：decode 只带 6 样，不带 token 列表                         sequence.py:72-74
//   右下 金牌                          __setstate__ 还原出的副本                                                          sequence.py:76-83
//   后排 GPU 0 / GPU 1 + 一排活         run 排进 GPU 的工作，从左往右跑：回放 graph、打分 + gather、采样（只 rank 0）         :197-220
//   后排中间 NCCL + 会合行             dist.init_process_group(..., "tcp://localhost:2333")；barrier :44 :46 :53；
//                                      all_reduce embed_head.py:41 / linear.py:155；gather embed_head.py:64
//
// 颜色按 model-spec 第十一节：橙 = 这一步读或写的；浅橙 = 前几步开始、还在跑的那块活；金 = 算定的值；墨色牌 = 判断 / 计算结果，
// 用完就收；深灰白字 = 变量名牌；半透明 + 虚线边 = 不存在 / 假设。小人：橙 = rank 0 主线程（threads.caller），蓝 = rank 1 主线程（threads.r1）。
// 数据：story.md 第 7 节（第 3 轮 [A, B, C]，A 瘦身成 (768, 767, 767, 1, [0,1,2], A#1)），一个数没改。
// n = 156、exit 命令 22 字节、第 4 轮命令 133 字节：用仓库的 Sequence 类真跑 pickle.dumps 量的（token 号是示意的，差几个字节）。
export function deep(K, opts) {
  const THREE = K.THREE, group = new THREE.Group();
  const color = opts.color, CALL = opts.threads.caller, R1 = opts.threads.r1, INK = K.INK;
  const PAPER = '#fffaf0', LGREY = '#e9ecef', GREY = '#ced4da', MGREY = '#adb5bd', DGREY = '#868e96', NAME = '#495057', GOLD = '#e0b34a', PALE = '#ffc9a8';
  const PADC = '#f1f3f5', GPUC = '#dee2e6', FNC = K.shade(color, 1.65);

  // ── 尺寸
  const W = 22, D = 12.6, FT = 0.12, PT = FT + 0.04;
  const LN = -9.35, LV = -6.3, RN = 5.225, RV = 8.35, NW = 2.05, VW = 3.9, RD = 0.6;          // 名牌 / 值的 x、宽；行深
  const LC_X = -7.375, RC_X = 7.275, CW = 6.05;                                                // 两边整行宽的东西（机器、金牌、结果牌）
  const ZA = -1.45, ZE = -0.72, ZS = 0.01;                                                      // rank/world_size、self.event、self.shm
  const L_MN = 0.85, L_AR = 1.58, L_MK = 2.36, L_DA = 3.14, L_N = 3.87, SLIM_Z = 4.75;          // rank 0 的局部变量
  const R_N = 0.85, R_MK = 1.6, R_MN = 2.36, R_AR = 3.1, R_CP = 4.5;                            // rank 1 的局部变量
  const FN_Z = -2.6, FN0_X = -7.85, FN1_X = 7.85, MAN0_X = -4.6, MAN1_X = 4.6;                   // 函数牌、小人
  const EV_Z = -3.3, POLE_X = -1.25, EVS_X = 1.5;                                               // Event
  const SH_Z = -2.3, CAP_Z = -1.72, LEN_Z = -0.85, TAIL_Z = 5.15, LAB_X = -2.8, SEG_X = 0.97;   // 共享内存
  const lcX = (i) => -1.0 + 1.35 * i, rowZ = (k) => -0.1 + 0.72 * k;
  const G0X = -7.55, G1X = 7.55, GZ = -5.15, GLZ = -5.68, GTZ = -4.7, LINK_Z = -4.55, NC_Z = -5.5;   // 后排
  const tileX = (gx, i) => gx - 1.95 + 1.95 * i;
  const MEET_Z = -5.45, MEET_NX = -2.7, meetX = (k) => (k ? 2.95 : 0.2);                         // 会合行：名牌 + 两格
  const G0T = ['回放 graph →', '打分+gather →', '采样'], G1T = ['回放 graph →', '打分+gather'];

  const put = (parent, obj, x, y, z) => { parent.add(K.at(obj, x, y, z)); return obj; };
  const vis = (o, s) => { o.visible = s > 0.02; o.scale.setScalar(Math.max(s, 0.001)); };
  const noShadow = (g) => { g.traverse((o) => { o.castShadow = false; }); return g; };
  // 虚线框：一圈短条，平躺，原点在框心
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
  // 一块印着字的平板，原点在底面中心；lines 多于一行时各占一等份。o.opacity 半透明，o.dash 虚线边的颜色
  function plate(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.08, ink = o.ink || K.inkOn(col);
    lines = [].concat(lines);
    const n = lines.length;
    g.add(K.box(w, h, d, col, o.r ?? 0.05, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.08, d - 0.08, o.dash), 0, h + 0.005, 0));
    lines.forEach((t, i) => g.add(K.at(K.silk(t, w - 0.12, (d - 0.06) / n, { ink }), 0, h + 0.012, (i - (n - 1) / 2) * (d - 0.06) / n)));
    return noShadow(g);
  }
  const cell = (t, w, col, d = RD) => plate(t, w, d, col, { h: 0.1 });
  const ghost = (t, w, d) => plate(t, w, d, LGREY, { h: 0.06, opacity: 0.45, dash: DGREY });
  // 一大块底板，字只占中间几行（不让字随底板变大）
  function block(lines, w, d, col, o = {}) {
    const g = new THREE.Group(), h = o.h ?? 0.06, LD = o.ld ?? 0.6;
    lines = [].concat(lines);
    g.add(K.box(w, h, d, col, 0.06, o.opacity ? { opacity: o.opacity } : undefined));
    if (o.dash) g.add(K.at(dashRect(w - 0.1, d - 0.1, o.dash, 0.07), 0, h + 0.005, 0));
    lines.forEach((t, i) => {
      const s = K.silk(t, w - 0.4, LD, { ink: o.ink || INK });
      s.renderOrder = 1;   // 半透明底板按距离排序时可能画在字上面，把字压淡；让字总在底板之后画
      g.add(K.at(s, 0, h + 0.012, (i - (lines.length - 1) / 2) * LD));
    });
    return noShadow(g);
  }
  // 套环：垫在东西下面、四边露出来的一块薄板。userData.tint = 要改色的那块
  function ring(w, d, h = 0.05) {
    const g = new THREE.Group(), m = K.box(w, h, d, GREY, 0.08);
    g.add(m); g.userData.tint = m;
    return noShadow(g);
  }
  // 线程小人：body 可以躺下（头朝 -z）
  function person(col) {
    const g = new THREE.Group(), body = new THREE.Group();
    body.add(K.cyl(0.3, 0.66, col, { rTop: 0.14, seg: 20, edges: false }));
    body.add(K.at(K.solid(new THREE.SphereGeometry(0.22, 20, 14), col, { edges: false }), 0, 0.85, 0));
    g.add(body);
    return { g, body };
  }

  // ── 常驻：地板、四块台面、两边的标题
  group.add(K.box(W, FT, D, K.shade(color, 1.85), 0.2));
  for (const [x0, x1, z0, z1] of [[-10.8, -4.05, -3.95, 6.1], [-3.85, 3.85, -3.95, 6.1], [4.05, 10.8, -3.95, 6.1], [-10.8, 10.8, -6.15, -4.15]]) {
    put(group, noShadow(K.box(x1 - x0, PT - FT, z1 - z0, PADC, 0.12)), (x0 + x1) / 2, FT, (z0 + z1) / 2);
  }
  put(group, K.silk('rank 0 进程 · 你的 Python 进程', 4.9, 0.5, { ink: NAME }), -7.95, PT + 0.012, -3.55);
  put(group, K.silk('rank 1 进程 · spawn 出来的', 5.4, 0.5, { ink: NAME }), 7.55, PT + 0.012, -3.55);
  const men = [person(CALL), person(R1)];
  put(group, men[0].g, MAN0_X, PT, FN_Z);
  put(group, men[1].g, MAN1_X, PT, FN_Z);
  const lieK = [0, 0];
  let goneK = 0;
  const lie = (i, k) => { const b = men[i].body; b.rotation.x = -Math.PI / 2 * k; b.position.set(0, 0.3 * k, 0.35 * k); };

  // ── 数据（第 3 轮那条命令按 pickletools 分段；buf 的下标 = 数据里的偏移 + 4）
  const SEG3 = [['buf[4:17]', '协议头 · 13 字节'], ['buf[17:24]', '"run" · 7 字节'], ['buf[24:70]', '类名 Sequence · 46 字节'],
    ['buf[70:98]', 'A 的状态 · 28 字节'], ['buf[98:131]', 'B 的状态 · 33 字节'], ['buf[131:156]', 'C 的状态 · 25 字节'], ['buf[156:160]', 'False、结尾 · 4 字节']];
  const SEGX = [['buf[4:26]', '["exit"] · 22 字节']];
  const LEN = { len: ['9c', '00', '00', '00'], cmd3: ['9c', '00', '00', '00'], exit: ['16', '00', '00', '00'] };

  // ── 状态 → 画面。所有会变的东西都是"条目"：按名字建一次，之后只改显隐和位置（和颜色）
  // 状态字段（都可省）：
  //   f0 / f1 [两行]        两边的函数牌         p0 / p1 'wait'  小人躺下（缺省站着）   x1  rank 1 进程已结束（小人收掉）
  //   attrHot0/1 evHot0/1 shHot0/1   这一步读 / 写了 rank·world_size、self.event、self.shm    sh1  rank 1 已挂上   sv0 / sv1  self.shm 的值
  //   l { mn, args, data, n } / lHot [键]   rank 0 的局部变量     mach0  pickle.dumps 机器     slim  三条序列瘦身的金牌
  //   r { n, mn, args } / rHot [键]        rank 1 的局部变量     mach1  pickle.loads 机器     copy  A 的副本金牌
  //   v0 / v1 { t, z }      左 / 右的结果牌（墨色）   vm { t, z }  中间的结果牌
  //   shm 'new' | 'old' | 'len' | 'cmd3' | 'exit' | 'chain' | 'gone'    hdrHot  lenHot  rowsHot
  //   ev 'set' | 'clear'    evHot                hypo  假设：虚线框 + 盖上去的第 4 轮命令
  //   gpu  画后排   g0 / g1 { t: [0 排着 | 1 这一步在跑 | 3 前几步起在跑 | 2 跑完], m: 状态 }
  //   meet { n: 名字, c: [[字, 0 没到 | 1 到了 | 2 这一步到], …] }  会合行     ncl  会合结果（墨色，一行，盖在 NCCL 条上）
  //   nc [两行]  后排中间的结果牌   link 'gone'  进程组已销毁   banner { t, x, z, w, d }
  function build(s, want) {
    // 函数牌
    if (s.f0) want('f0|' + s.f0.join('|'), () => plate(s.f0, 5.0, 1.3, FNC), [FN0_X, PT, FN_Z]);
    if (s.f1) want('f1|' + s.f1.join('|'), () => plate(s.f1, 5.0, 1.3, FNC), [FN1_X, PT, FN_Z]);
    if (s.x1) want('gone1', () => ghost(['rank 1', '进程已结束'], 1.55, 1.1), [MAN1_X, PT, FN_Z]);
    // rank / world_size
    [[0, [-9.85, -8.8, -7.15, -5.55], s.attrHot0], [1, [4.75, 5.75, 7.4, 9.0], s.attrHot1]].forEach(([r, [a, b, c, d], hot]) => {
      want('an' + r, () => plate('rank', 1.1, RD, NAME), [a, PT, ZA]);
      want(`av${r}|${hot ? 1 : 0}`, () => cell(String(r), 0.85, hot ? CALL : PAPER), [b, PT, ZA]);
      want('wn' + r, () => plate('world_size', 2.05, RD, NAME), [c, PT, ZA]);
      want(`wv${r}|${hot ? 1 : 0}`, () => cell('2', 0.85, hot ? CALL : PAPER), [d, PT, ZA]);
    });
    row(want, 0, 'self.event', ZE, '[Event]（列表，1 个）', s.evHot0);
    row(want, 1, 'self.event', ZE, 'Event（同一个）', s.evHot1);
    row(want, 0, 'self.shm', ZS, s.sv0 || '"nanovllm"（新建的）', s.shHot0);
    if (s.sh1) row(want, 1, 'self.shm', ZS, s.sv1 || '"nanovllm"（挂上的）', s.shHot1);
    // rank 0 的局部变量
    const l = s.l || {}, lh = new Set(s.lHot || []);
    [['mn', 'method_name', L_MN], ['args', 'args', L_AR], ['data', 'data', L_DA], ['n', 'n', L_N]].forEach(([k, name, z]) => {
      if (l[k] != null) row(want, 0, name, z, l[k], lh.has(k));
    });
    if (s.mach0) want('mk0', () => machine('↓ pickle.dumps：每条序列走 __getstate__ ↓'), [LC_X, PT, L_MK]);
    if (s.slim) want('slim', () => plate(['__getstate__（decode）：每条 6 样', '依次：总长、提示词长、已缓存、', '这一轮算几个、块表、最后一个 token', 'A → (768, 767, 767, 1, [0,1,2], A#1)',
      'B → (531, 530, 530, 1, [0,1,3], B#1)', 'C → (11, 10, 10, 1, [4], C#1)'], CW, 2.9, GOLD, { h: 0.12 }), [LC_X, PT, SLIM_Z]);
    // rank 1 的局部变量
    const r = s.r || {}, rh = new Set(s.rHot || []);
    [['n', 'n', R_N], ['mn', 'method_name', R_MN], ['args', 'args', R_AR]].forEach(([k, name, z]) => {
      if (r[k] != null) row(want, 1, name, z, r[k], rh.has(k));
    });
    if (s.mach1) want('mk1', () => machine('↓ pickle.loads(buf[4:160]) ↓'), [RC_X, PT, R_MK]);
    if (s.copy) want('copy', () => plate(['A 的副本（__setstate__）', '(768, 767, 767, 1, [0,1,2], A#1)', 'token_ids = []，last_token = A#1'], CW, 1.75, GOLD, { h: 0.12 }), [RC_X, PT, R_CP]);
    // 结果牌
    if (s.v0) want('v0|' + s.v0.t.join('|'), () => plate(s.v0.t, CW, 0.62 * s.v0.t.length + 0.1, INK), [LC_X, PT, s.v0.z]);
    if (s.v1) want('v1|' + s.v1.t.join('|'), () => plate(s.v1.t, CW, 0.62 * s.v1.t.length + 0.1, INK), [RC_X, PT, s.v1.z]);
    if (s.vm) want('vm|' + s.vm.t.join('|'), () => plate(s.vm.t, 7.5, 0.72 * s.vm.t.length + 0.1, INK), [0, PT, s.vm.z]);

    // Event：名牌 + 旗杆 + 小旗 + 状态牌。置位 = 旗立在杆顶；清除 = 旗放倒在杆脚
    const on = s.ev === 'set', eh = s.evHot ? 1 : 0;
    want('evname', () => plate('Event', 1.5, 0.62, NAME), [-2.85, PT, EV_Z]);
    want('pole', () => noShadow(K.cyl(0.06, 0.85, MGREY, { seg: 12 })), [POLE_X, PT, EV_Z]);   // 矮一点：杆顶不挡后排的会合牌
    want(`flag|${on}|${eh}`, () => noShadow(on ? K.box(0.85, 0.46, 0.06, eh ? CALL : PAPER, 0.02) : K.box(0.85, 0.05, 0.46, eh ? CALL : PAPER, 0.02)),
      on ? [POLE_X + 0.49, PT + 0.37, EV_Z] : [POLE_X + 0.49, PT, EV_Z + 0.3]);
    want(`evs|${on}|${eh}`, () => cell(on ? '已置位 · 旗升起' : '已清除 · 旗放倒', 2.6, eh ? CALL : PAPER, 0.62), [EVS_X, PT, EV_Z]);

    // 共享内存
    if (s.shm === 'gone') want('shgone', () => ghost('共享内存 "nanovllm" 已 unlink', 7.5, 0.7), [0, PT, SH_Z]);
    else if (s.shm) {
      if (s.hdrHot) want('shring', () => ring(7.75, 0.86), [0, PT, SH_Z], CALL);
      want('shhdr', () => plate('shm.buf · 共享内存 "nanovllm"', 7.5, 0.62, NAME), [0, PT, SH_Z]);
      want('shcap', () => K.silk('2²⁰ = 1 048 576 字节 · 前 4 字节是长度（小端）', 7.4, 0.46, { ink: NAME }), [0, PT + 0.012, CAP_Z]);
      if (s.shm !== 'chain') {
        want('lenlab', () => cell('buf[0:4]', 1.9, LGREY, 0.66), [LAB_X, PT, LEN_Z]);
        const lb = LEN[s.shm], HL = ['85', '00', '00', '00'];
        for (let i = 0; i < 4; i++) {
          if (s.hypo) want('hlen' + i, () => plate(HL[i], 1.15, 0.66, LGREY, { h: 0.06, opacity: 0.6, dash: INK }), [lcX(i), PT, LEN_Z]);
          else if (lb) want(`len${i}|${lb[i]}|${s.lenHot ? 1 : 0}`, () => cell(lb[i], 1.15, s.lenHot ? CALL : PAPER, 0.66), [lcX(i), PT, LEN_Z]);
          else if (s.shm === 'old') want(`len${i}|old`, () => cell('旧', 1.15, LGREY, 0.66), [lcX(i), PT, LEN_Z]);
          else want(`len${i}|new`, () => ghost('·', 1.15, 0.66), [lcX(i), PT, LEN_Z]);
        }
        const BZ = (rowZ(0) - 0.31 + TAIL_Z + 0.5) / 2, BD = TAIL_Z + 0.5 - (rowZ(0) - 0.31);
        if (s.shm === 'new') want('blk|new', () => block(['buf[4:]', '还没写过'], 7.5, BD, LGREY, { opacity: 0.45, dash: DGREY }), [0, PT, BZ]);
        if (s.shm === 'old' || s.shm === 'len') want('blk|old', () => block(['buf[4:…]：第 2 轮那条命令，约 4 KB', 'prefill 每条带整段 token，所以长；rank 1 早读过了'], 7.5, BD, LGREY), [0, PT, BZ]);
        const segs = s.shm === 'cmd3' ? SEG3 : s.shm === 'exit' ? SEGX : null;
        if (segs) {
          const rc = s.rowsHot ? CALL : PAPER;
          segs.forEach(([a, b], k) => {
            if (s.hypo && k <= 4) return;   // 假设那一步：前 133 字节被盖掉
            want(`seglab${k}|${a}`, () => cell(a, 1.9, LGREY, 0.62), [LAB_X, PT, rowZ(k)]);
            want(`seg${k}|${b}|${rc}`, () => cell(b, 5.25, rc, 0.62), [SEG_X, PT, rowZ(k)]);
          });
          if (!s.hypo) {
            const tail = s.shm === 'cmd3' ? ['buf[160:]：第 2 轮那条命令的残留，没人清', 'rank 1 只按 n 读，碰不到它们'] : ['buf[26:]：上一条命令的残留', '照样没人清，也没人读'];
            const tz = s.shm === 'cmd3' ? TAIL_Z : rowZ(1) + 0.3;
            want('tail|' + s.shm, () => plate(tail, 7.5, 1.1, LGREY, { h: 0.06 }), [0, PT, tz]);
          }
        }
        if (s.hypo) want('hcover', () => block(['假设写进来的：第 4 轮的 run [A, B]', '133 字节，盖住了 buf[4:137]'], 7.5, rowZ(4) - rowZ(0) + 0.62, LGREY, { opacity: 0.6, dash: INK, ld: 0.9 }), [0, PT, (rowZ(0) + rowZ(4)) / 2]);
      }
    }

    // 后排：GPU、NCCL、会合行
    if (s.gpu) {
      [[0, G0X, 'GPU 0', G0T, s.g0], [1, G1X, 'GPU 1', G1T, s.g1]].forEach(([g, gx, name, tiles, st]) => {
        want('gpu' + g, () => {
          const o = new THREE.Group();
          o.add(K.box(6.3, 0.14, 1.85, GPUC, 0.1));
          o.add(K.at(K.silk(name, 1.5, 0.6, { ink: INK }), -2.35, 0.152, GLZ - GZ));
          return noShadow(o);
        }, [gx, PT, GZ]);
        const m = st && st.m ? st.m : '空闲';
        want(`gm${g}|${m}`, () => cell(m, 4.3, PAPER, 0.6), [gx + 0.85, PT + 0.14, GLZ]);
        if (st) st.t.forEach((v, i) => {
          if (v === 2) return;
          const c = v === 1 ? CALL : v === 3 ? PALE : PAPER;
          want(`gt${g}${i}|${v}`, () => cell(tiles[i], 1.85, c, 0.62), [tileX(gx, i), PT + 0.14, GTZ]);
        });
      });
      if (s.link === 'gone') want('link|gone', () => ghost('NCCL 进程组已销毁', 8.6, 0.5), [0, PT, LINK_Z]);
      else if (s.ncl) want('ncl|' + s.ncl, () => plate(s.ncl, 8.6, 0.62, INK), [0, PT, LINK_Z]);
      else want('link', () => plate('NCCL（GPU 之间的通信）· 汇合地址 tcp://localhost:2333', 8.6, 0.5, MGREY, { h: 0.06 }), [0, PT, LINK_Z]);
      if (s.meet) {
        want('meetn|' + s.meet.n, () => plate(s.meet.n, 2.9, 0.66, NAME), [MEET_NX, PT, MEET_Z]);
        s.meet.c.forEach(([t, v], k) => {
          want(`meet${k}|${t}|${v}`, () => (v ? cell(t, 2.6, v === 2 ? CALL : PAPER, 0.66) : ghost(t, 2.6, 0.66)), [meetX(k), PT, MEET_Z]);
        });
      }
      if (s.nc) want('nc|' + s.nc.join('|'), () => plate(s.nc, 8.4, 1.15, INK), [0, PT, NC_Z]);
    }

    // 横幅、假设框
    if (s.banner) {
      const b = s.banner;
      want('ban|' + b.t.join('|'), () => {
        const o = new THREE.Group();
        o.add(K.box(b.w, 0.06, b.d, INK, 0.1));
        o.add(K.at(plate(b.t, b.w - 0.16, b.d - 0.16, PAPER, { h: 0.06, dash: s.hypo ? INK : undefined }), 0, 0.06, 0));
        return noShadow(o);
      }, [b.x, PT, b.z]);
    }
    if (s.hypo) want('hypoF', () => dashRect(W - 0.25, D - 0.25, INK, 0.1), [0, PT + 0.01, 0]);
  }
  // 一行变量：深灰名牌 + 值；hot = 这一步读 / 写了它
  function row(want, side, name, z, val, hot) {
    want(`n${side}|${name}`, () => plate(name, NW, RD, NAME), [side ? RN : LN, PT, z]);
    want(`v${side}|${name}|${val}|${hot ? 1 : 0}`, () => cell(val, VW, hot ? CALL : PAPER), [side ? RV : LV, PT, z]);
  }
  // 计算机器：一条灰色的台子
  function machine(t) {
    const g = new THREE.Group();
    g.add(K.box(CW, 0.12, 0.62, MGREY, 0.08), K.at(K.silk(t, CW - 0.2, 0.56, { ink: INK }), 0, 0.132, 0));
    return noShadow(g);
  }

  const items = new Map();
  function place(it) { it.obj.position.set(it.p[0], it.p[1], it.p[2]); vis(it.obj, it.s); }
  let gen = 0;
  function set(state, animate) {
    const st = state || {};
    const wanted = new Map();
    build(st, (key, make, p, col) => wanted.set(key, { make, p, col }));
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
    const to = [st.p0 === 'wait' ? 1 : 0, st.p1 === 'wait' ? 1 : 0], from = lieK.slice();
    const g0 = goneK, g1 = st.x1 ? 1 : 0;
    const step = (k) => {
      for (const q of plan) { q.it.s = q.s0 + (q.s1 - q.s0) * k; q.it.p = q.p0.map((v, j) => v + (q.p1[j] - v) * k); place(q.it); }
      for (let i = 0; i < 2; i++) { lieK[i] = from[i] + (to[i] - from[i]) * k; lie(i, lieK[i]); }
      goneK = g0 + (g1 - g0) * k;
      vis(men[1].g, 1 - goneK);
    };
    const me = ++gen;
    if (!animate) return step(1);
    K.tween(480, (k) => { if (me === gen) step(k); });
  }

  // ── 标注锚点
  const top = (x, z, dy = 0.12) => [x, PT + dy, z];
  const lv = (z) => top(LV, z), rv = (z) => top(RV, z);
  const lenAt = (i) => top(lcX(i), LEN_Z), segAt = (k) => top(SEG_X, rowZ(k)), tailAt = top(0, TAIL_Z, 0.08);
  const evAt = top(EVS_X, EV_Z), flagAt = (up) => (up ? [POLE_X + 0.49, PT + 0.6, EV_Z] : [POLE_X + 0.49, PT + 0.08, EV_Z + 0.3]), hdrAt = top(0, SH_Z);
  const man0 = [MAN0_X, PT + 0.7, FN_Z], fn0 = top(FN0_X, FN_Z), fn1 = top(FN1_X, FN_Z);
  const lowMan = (x) => [x, PT + 0.35, FN_Z - 0.15];
  const gmAt = (g) => top((g ? G1X : G0X) + 0.85, GLZ, 0.26), gtAt = (g, i) => top(tileX(g ? G1X : G0X, i), GTZ, 0.26);
  const meetAt = (k) => top(meetX(k), MEET_Z), ncAt = top(0, NC_Z), linkAt = top(0, LINK_Z, 0.08);
  const lAt = (z) => top(LC_X, z), rAt = (z) => top(RC_X, z);

  // ── 每一步的底子
  const BOOT1 = ['ModelRunner.__init__ 收尾', '可能还在录最后一张 graph'];
  const SLEEP1 = ['read_shm → event.wait()', '睡着：等 Event 置位'];
  const CALL3 = { mn: '"run"', args: '([A, B, C], False)' };
  const RCV = { n: '156', mn: '"run"', args: '[[A, B, C], False]' };
  const BAR = (a, b) => ({ n: 'dist.barrier()', c: [[a ? 'rank 0 到了' : 'rank 0 还没到', a], [b ? 'rank 1 到了' : 'rank 1 还没到', b]] });
  const P2 = { gpu: 1, sh1: 1, p1: 'wait', f1: SLEEP1 };                                       // 第 3 轮，rank 1 还睡着
  const TOLIST = ['run：.tolist()（第 218 行）', '睡着：等 GPU 0 算完采样'];
  const STUCK0 = { t: [3, 0, 0], m: '停在 all_reduce ①：等 GPU 1' };
  const P3 = { gpu: 1, sh1: 1, shm: 'cmd3', l: CALL3, p0: 'wait', f0: TOLIST, g0: STUCK0 };
  const JUMP3 = { t: ['跳时间：引擎第 3 轮', 'decode：A、B、C 各算 1 个 token'], x: LC_X, z: 4.6, w: CW, d: 1.5 };
  const CENTER = [-5.3, -6.3, 5.3, -2.0];

  const steps = [
    { title: 'rank 0 建共享内存',
      text: '开机的最后一段。rank 0 建好了模型、KV 块和 CUDA graph，走到 ModelRunner.__init__ 的末尾（第 41 行）；rank 1 也在做同样的事，快到了。rank 0 看到 world_size = 2 > 1、自己的 rank 是 0，就新建一块名叫 "nanovllm"、2²⁰ = 1 048 576 字节（1 MiB）的共享内存：两个进程都能按名字挂上同一段内存。中间的小旗是 Event，一种跨进程的“门铃”，只有置位、清除两种状态；它是 LLMEngine 起 rank 1 时建的，rank 1 拿到它本身，rank 0 拿到装着它的列表（llm_engine.py:26-31）。',
      code: ['nanovllm/engine/model_runner.py', 41, 43],
      view: [-10.6, -3.95, 4.0, 0.6],
      state: { f0: ['ModelRunner.__init__ 末尾', '多卡、rank 0 → 新建共享内存'], f1: BOOT1, shm: 'new', hdrHot: 1, shHot0: 1, attrHot0: 1, ev: 'clear' },
      notes: [
        { at: hdrAt, title: '新建的共享内存', text: '1 MiB，名字 "nanovllm"（第 43 行）。橙色 = 这一步写的。' },
        { at: evAt, title: 'Event', text: '门铃：rank 0 置位，叫醒睡在上面的 rank 1；rank 1 读完命令再清除。' },
        { at: top(-8.8, ZA), title: 'rank、world_size', text: 'rank 是进程编号（从 0 数）；world_size 是卡数，本例 2【演示参数：默认 1】。' },
      ] },
    { title: 'rank 0 先到，等着',
      text: 'rank 0 建完就调 dist.barrier()（第 44 行）：每个进程都要走到这一句，才一起往下走【外部：PyTorch 的 barrier】。rank 1 的模型早建好了：预热和录 graph 时两张卡已经在 all_reduce 上会合过（见「显存与 CUDA graph」零件），rank 0 能走到这里，rank 1 至少已把最后一次空跑排上了 GPU【推断：依据是 NCCL 要两边都到才往下走】。它这时可能还在录最后一张 graph；谁先到不固定，这里画 rank 0 先到：它躺在这里等。后排中间这一行是“会合行”：两个进程（后面还有两张 GPU）在这里碰头。',
      code: ['nanovllm/engine/model_runner.py', 42, 44],
      view: [-10.6, -6.3, 4.4, -1.9],
      state: { gpu: 1, meet: BAR(2, 0), p0: 'wait', f0: ['dist.barrier()', '睡着：等 rank 1 也到这一句'], f1: BOOT1, shm: 'new' },
      notes: [
        { at: meetAt(0), title: 'rank 0 到了', text: '躺下 = 这个线程停在这一句，不往下走。' },
        { at: meetAt(1), title: 'rank 1 还没到', text: '它可能还在录最后一张 graph（批大小 1，从大往小录）。虚线 = 还没到。' },
      ] },
    { title: 'rank 1 到了才挂上',
      text: 'rank 1 走完自己的初始化，也调到 dist.barrier()（第 46 行）。两边都到了，一起放行：rank 0 站起来，__init__ 结束，回到 LLMEngine。rank 1 过了 barrier，才按名字挂上同一块共享内存（第 47 行）。这个先后保证了它挂的时候共享内存已经在了：rank 0 是建好才进 barrier 的。按名字去挂一块还不存在的共享内存会报错【外部：Python 的行为】。',
      code: ['nanovllm/engine/model_runner.py', 45, 47],
      view: [-4.4, -6.3, 10.6, 0.45],
      state: { gpu: 1, meet: BAR(1, 2), sh1: 1, shHot1: 1, f0: ['过了 barrier', '__init__ 结束，回 LLMEngine'], f1: ['过了 barrier', '按名字挂上共享内存'], shm: 'new' },
      notes: [
        { at: meetAt(1), title: 'rank 1 到了', text: '两个都到，barrier 才放人；rank 0 站起来。' },
        { at: rv(ZS), title: 'self.shm', text: '挂上的，和 rank 0 新建的那块是同一段内存。橙色 = 这一步写的。' },
      ] },
    { title: 'rank 1 进循环，睡下',
      text: '挂上之后，rank 1 调 self.loop()（第 48 行）：一个 while True 循环，读一条命令、执行一条，要等收到 exit 才 break，构造函数才返回（第 61-66 行）。循环第一句 read_shm：先断言自己不是 rank 0（第 69 行），再 event.wait()——Event 没置位，这个线程就停在这里睡着。rank 0 那边回到 LLMEngine，接着建分词器、调度器（llm_engine.py:32-35）。',
      code: ['nanovllm/engine/model_runner.py', 61, 70],
      view: [-3.85, -3.95, 10.6, 0.5],
      state: { gpu: 1, sh1: 1, p1: 'wait', evHot: 1, f0: ['LLMEngine 建好了', '回到你的代码，调 generate'], f1: ['loop → read_shm → wait()', '睡着：等 Event 置位'], shm: 'new' },
      notes: [
        { at: evAt, title: '已清除', text: 'wait() 看到没置位，就不返回。橙色 = 这一步读的。' },
        { at: lowMan(MAN1_X), title: '躺下 = 睡着', text: '蓝色小人是 rank 1 的主线程；本仓库在这个进程里没有再建别的线程。' },
        { at: fn1, title: 'loop()', text: '收到 exit 才跳出来，构造函数这时才返回（第 65-66 行）。' },
      ] },
    { title: '跳到第 3 轮：call',
      text: '跳过一段：你的代码调 generate([A, B, C])，引擎的主循环反复调 step()，调一次叫“一轮”。第 1、2 轮各派过一条 run 命令，rank 1 每次都是读完、把活排上 GPU，又睡回去。现在是第 3 轮：调度器挑出 [A, B, C]，每条只算 1 个新 token（decode）。step 调 call("run", seqs, is_prefill)（第 52 行）：method_name = "run"，args = ([A, B, C], False)，False 表示这一轮不是 prefill。',
      code: ['nanovllm/engine/llm_engine.py', 49, 52],
      view: [-10.6, -3.9, -3.9, 5.5],
      state: { ...P2, shm: 'old', banner: JUMP3, l: CALL3, lHot: ['mn', 'args'], f0: ['call("run", [A, B, C], False)', '第 3 轮 · step 派活'] },
      notes: [
        { at: lAt(4.6), title: '跳时间', text: '中间第 1、2 轮各派过一条命令，派法和下面演的一样。' },
        { at: lv(L_AR), title: 'args', text: '*args 把后面的参数收成一个元组：序列列表，和 is_prefill。' },
      ] },
    { title: '多卡、rank 0：先写',
      text: 'call 第一句（第 86 行）看两件事：多卡吗？自己是 rank 0 吗？都成立，就先调 write_shm 把命令写出去，然后才执行。同一段 call 在 rank 1 上也会跑，那时条件不成立，不写。单卡时也不写——单卡根本不建共享内存（第 41 行）。',
      code: ['nanovllm/engine/model_runner.py', 85, 87],
      view: [-10.6, -3.9, -3.9, 3.7],
      state: { ...P2, shm: 'old', l: CALL3, attrHot0: 1, v0: { t: ['world_size 2 > 1，rank == 0', '都成立 → 先 write_shm'], z: 2.85 }, f0: ['call → write_shm', '先把命令写进共享内存'] },
      notes: [
        { at: top(-5.55, ZA), title: '读了这两个数', text: 'rank、world_size 构造时就记下了（第 22-23 行）。' },
        { at: lAt(2.85), title: '判断结果', text: '只有 rank 0 写，其余进程只读。' },
      ] },
    { title: '打包：三条序列瘦身',
      text: 'write_shm 第 78 行要用 pickle 把 ["run", [A, B, C], False] 变成字节。pickle 遇到序列会调它的 __getstate__（右边代码）：只带 6 样——长度、提示词长度、已缓存数、这一轮算几个、块表、最后一个 token；decode 时最后一样就是那一个 token，prefill 时换成整段 token 列表。三条序列瘦身后就是金牌上的三组数。temperature 不在里面；rank 1 也用不上它：只有 rank 0 准备采样参数（model_runner.py:216）。',
      code: ['nanovllm/engine/sequence.py', 72, 74],
      view: [-10.6, 0.3, -3.9, 6.1],
      state: { ...P2, shm: 'old', l: CALL3, mach0: 1, slim: 1, f0: ['write_shm', 'pickle.dumps 调 __getstate__'] },
      notes: [
        { at: top(LC_X - 2.9, SLIM_Z + 0.24), title: 'A 只带最后一个 token', text: '前 767 个的 K/V 早在缓存里；decode 只需要最后一个 A#1。' },
        { at: top(LC_X + 2.85, L_MK), title: 'pickle.dumps', text: '序列化：把 Python 对象变成一串字节，另一个进程能原样还原。' },
      ] },
    { title: '打包：data 156 字节',
      text: 'pickle.dumps 把整个列表——方法名 "run"、三条瘦身后的序列、False——变成一串字节 data，一共 156 字节（token 号是示意的【假设】，换了号会差几个字节）。第 77 行先断言自己是 rank 0、多卡：只有它写。下一步把这串字节原样写进共享内存。',
      code: ['nanovllm/engine/model_runner.py', 76, 78],
      view: [-10.6, 0.3, -3.9, 6.1],
      state: { ...P2, shm: 'old', l: { ...CALL3, data: '156 字节' }, lHot: ['data'], mach0: 1, v0: { t: ['pickle.dumps(["run", [A, B, C], False])', '→ data：156 字节'], z: 4.75 }, f0: ['write_shm', 'data = pickle.dumps([...])'] },
      notes: [
        { at: top(LV + 1.75, L_DA), title: 'data', text: '这一步算出的字节串。橙色 = 这一步写的。' },
        { at: top(LC_X + 2.3, 4.75 + 0.33), title: '计算', text: '156 字节里怎么分段，写进共享内存时再看。' },
      ] },
    { title: '写长度 n = 156',
      text: 'n = len(data) = 156。shm.buf[0:4] 写进 n 的 4 个字节，按小端排：低位字节在前，156 = 0x9c，所以是 9c 00 00 00（第 79-80 行）。rank 1 先读这 4 个字节，才知道后面该读多长。后面的字节此刻还是第 2 轮那条命令留下的。',
      code: ['nanovllm/engine/model_runner.py', 79, 80],
      view: [-8.4, -1.4, 3.85, 5.3],
      state: { ...P2, shm: 'len', lenHot: 1, l: { ...CALL3, data: '156 字节', n: '156' }, lHot: ['n'], v0: { t: ['n = len(data) = 156 = 0x9c', '小端 4 字节：9c 00 00 00'], z: 5.1 }, f0: ['write_shm', 'shm.buf[0:4] = n 的 4 字节'] },
      notes: [
        { at: lenAt(0), title: '低位在前', text: '0x9c 放在 buf[0]（下标从 0 数），高位的 3 个字节都是 0。' },
        { at: lAt(5.1), title: '计算', text: 'n.to_bytes(4, "little")。' },
      ] },
    { title: '写数据：156 字节',
      text: 'shm.buf[4:160] = data（第 81 行）：156 个字节紧跟在长度后面，画面上按内容分段标出（类名 Sequence 只写一次，B、C 引用它）。160 以后的字节没人清，还是第 2 轮那条命令（约 4 KB）的尾巴；rank 1 只按 n 读，碰不到它们。',
      code: ['nanovllm/engine/model_runner.py', 81, 81],
      view: [-8.4, -1.3, 3.85, 5.8],
      state: { ...P2, shm: 'cmd3', rowsHot: 1, l: { ...CALL3, data: '156 字节', n: '156' }, lHot: ['data'], f0: ['write_shm', 'shm.buf[4:160] = data'] },
      notes: [
        { at: segAt(3), title: 'A 在 buf[70:98]', text: '就是那 6 个数，28 字节。' },
        { at: tailAt, title: '1 MiB 够吗', text: '源码不查长度。prefill 每条带整段 token，一批合计二三十万个 token 才会超，超了这一行会报错【推断】。' },
      ] },
    { title: '敲铃：Event 置位',
      text: '写完再敲铃：for event in self.event: event.set()（第 82-83 行）。rank 0 手里的 self.event 是个列表，每个 worker 进程一个；两卡时只有 1 个。先写字节、后置位，所以 rank 1 被叫醒时，数据已经齐了。',
      code: ['nanovllm/engine/model_runner.py', 82, 83],
      view: [-10.6, -3.95, 5.4, 0.3],
      state: { ...P2, shm: 'cmd3', ev: 'set', evHot: 1, evHot0: 1, l: { ...CALL3, data: '156 字节', n: '156' }, f0: ['write_shm', 'for event in self.event: set()'] },
      notes: [
        { at: flagAt(true), title: '旗升起 = 置位', text: '睡在 wait() 上的 rank 1 会被叫醒。' },
        { at: lv(ZE), title: '一个列表', text: '多卡时每个 worker 一个 Event（llm_engine.py:25-30）。' },
        { at: lowMan(MAN1_X), title: '还躺着', text: '它醒来要一点时间；先看 rank 0 接下来干什么。' },
      ] },
    { title: '不等回音：跑自己的 run',
      text: 'write_shm 返回，call 用 getattr 取出同名方法 run 直接执行（第 88-89 行）——不等 rank 1 回话，这条通道也没有回话可等。run 把这一轮的活排进 GPU 0（后排的小牌），只排队、不等它算完【外部：CUDA 对 CPU 是异步的】。模型切在两张卡上、各算一半，两张卡要在 all_reduce 处碰头、把半成品合起来（第 19 步细看）。GPU 0 跑到第一次 all_reduce（在词嵌入里）就停住：GPU 1 还没活，只能等【外部：NCCL 的行为】。',
      code: ['nanovllm/engine/model_runner.py', 88, 89],
      view: [-10.8, -6.3, -3.9, -1.8],
      state: { ...P2, shm: 'cmd3', ev: 'set', l: CALL3, g0: { t: [1, 0, 0], m: '停在 all_reduce ①：等 GPU 1' }, f0: ['run([A, B, C], False)', '把活排进 GPU 0，不等它算'] },
      notes: [
        { at: gtAt(0, 0), title: '排进去的活', text: '从左往右依次跑，跑完收掉。回放 graph = 重放开机时录好的前向（decode、没开 enforce_eager、批不超过 512 才这样，第 197 行）。' },
        { at: gmAt(0), title: '停住了', text: 'all_reduce 要两张卡都到。GPU 1 还空着。' },
        { at: fn0, title: '没有等回话', text: 'write_shm 之后直接执行，第 88-89 行。' },
      ] },
    { title: 'rank 0 等 GPU 0',
      text: 'run 的第 218 行要把采样结果 .tolist() 拷回 CPU，得等 GPU 0 把采样算完，rank 0 主线程就躺在这里。它等的是自己的 GPU，不是 rank 1；GPU 0 又在等 GPU 1。与此同时 rank 1 正在醒来，下面几步看它。',
      code: ['nanovllm/engine/model_runner.py', 214, 220],
      view: [-10.8, -6.3, -3.9, -1.8],
      state: { ...P2, ...P3, ev: 'set', p1: 'wait', f1: SLEEP1 },
      notes: [
        { at: lowMan(MAN0_X), title: '等自己的 GPU', text: '.tolist() 要拿到采样结果，CPU 只能等 GPU 算完。' },
        { at: gmAt(0), title: 'GPU 0 等 GPU 1', text: '等待一环套一环：线程 → GPU 0 → GPU 1。浅橙 = 前一步就开始跑的。' },
      ] },
    { title: 'rank 1 醒来：读长度',
      text: 'Event 置位了，wait() 返回，rank 1 站起来。先读 shm.buf[0:4]，按小端拼回整数：9c 00 00 00 → n = 156（第 71 行）。',
      code: ['nanovllm/engine/model_runner.py', 70, 71],
      view: [-3.85, -3.95, 10.6, 2.4],
      state: { ...P3, ev: 'set', p1: 'run', r: { n: '156' }, rHot: ['n'], lenHot: 1, v1: { t: ['9c 00 00 00 按小端拼回', 'n = 156'], z: 2.0 }, f1: ['read_shm', '醒了：先读长度'] },
      notes: [
        { at: lenAt(0), title: '读这 4 个字节', text: '橙色 = 这一步读的。' },
        { at: rv(R_N), title: 'n = 156', text: '后面就读 buf[4:160]。' },
        { at: [MAN1_X, PT + 0.7, FN_Z], title: '站起来了', text: 'wait() 返回 = 线程醒了。' },
      ] },
    { title: '反序列化：A 的副本',
      text: '再读 buf[4:160] 这 156 个字节，pickle.loads 还原成 ["run", [A, B, C], False]，拆成 method_name 和 args（第 72 行）。每条序列走 __setstate__（右边代码）：A 的副本 token_ids 是空列表，last_token = A#1，长度、已缓存数、块表照原样。decode 打包只用最后一个 token、长度和块表（model_runner.py:177-181），够了。',
      code: ['nanovllm/engine/sequence.py', 76, 83],
      view: [-3.85, -0.5, 10.6, 5.3],
      state: { ...P3, ev: 'set', p1: 'run', rowsHot: 1, r: RCV, rHot: ['mn', 'args'], mach1: 1, copy: 1, f1: ['read_shm', 'pickle.loads(buf[4:n+4])'] },
      notes: [
        { at: segAt(3), title: '读这 156 个字节', text: '160 以后的残留不读。' },
        { at: rAt(R_CP), title: 'token_ids = []', text: '副本没有 token 列表，只有最后一个 A#1。' },
        { at: rv(R_AR), title: 'args', text: '[序列列表, False]：和 rank 0 那边的参数一样，只是副本。' },
      ] },
    { title: '清 Event',
      text: '读完马上 event.clear()（第 73 行），旗子放倒。下次 read_shm 的 wait() 又会睡，直到 rank 0 再置位。注意是先读、后清；在它清掉之前，rank 0 不会写下一条——为什么，见本场景后面的“假设”一步。',
      code: ['nanovllm/engine/model_runner.py', 73, 74],
      view: [-3.85, -3.95, 10.6, 0.4],
      state: { ...P3, ev: 'clear', evHot: 1, evHot1: 1, p1: 'run', r: RCV, f1: ['read_shm', 'self.event.clear()'] },
      notes: [
        { at: flagAt(false), title: '旗放倒 = 清除', text: '橙色 = 这一步改的。' },
        { at: rv(ZE), title: 'rank 1 的 self.event', text: '就是那一个 Event，不是列表。' },
      ] },
    { title: 'rank 1 执行 run',
      text: 'read_shm 返回，loop 调 self.call("run", [A, B, C], False)（第 64 行）。走的是同一个 call：rank 1 不是 rank 0，不写共享内存，直接 getattr 执行 run（第 86-89 行）。它同样打包这 3 条，把回放 graph、打分 + gather 排进 GPU 1；采样不排：只有 rank 0 采样（第 216、218 行）。',
      code: ['nanovllm/engine/model_runner.py', 85, 89],
      view: [3.9, -6.3, 11.0, 3.6],
      state: { ...P3, ev: 'clear', p1: 'run', r: { mn: RCV.mn, args: RCV.args }, attrHot1: 1, v1: { t: ['rank == 0？不是', '→ 不写，直接执行 run'], z: 1.05 }, g1: { t: [1, 0], m: '开始回放' }, f1: ['call("run", …)', 'rank 1：不写，直接 run'] },
      notes: [
        { at: rAt(1.05), title: '判断结果', text: '同一段代码，rank 1 走的是“不写”那一支。' },
        { at: gtAt(1, 1), title: 'GPU 1 有活了', text: '只有两段：rank 1 不采样。' },
      ] },
    { title: 'rank 1 返回，再睡',
      text: 'rank 1 的 run 不等 GPU：走到第 218 行，自己不是 rank 0，token_ids = None，返回 None（第 216-220 行）。loop 看 method_name 不是 "exit"，回到开头 read_shm，又睡在 Event 上（第 63-65 行）。这时 GPU 1 多半还在算：活已经排好，主线程不用守着【外部：CUDA、NCCL 对 CPU 是异步的】。',
      code: ['nanovllm/engine/model_runner.py', 61, 66],
      view: [3.9, -6.3, 11.0, 1.8],
      state: { ...P3, ev: 'clear', p1: 'wait', r: { mn: RCV.mn, args: RCV.args }, v1: { t: ['run 返回 None', '"run" ≠ "exit" → 回循环开头'], z: 1.05 }, g1: { t: [3, 0], m: '回放中' }, f1: ['read_shm → event.wait()', '睡着：GPU 1 还在算'] },
      notes: [
        { at: rAt(1.05), title: '没有回程', text: '返回值 None 没交给任何人；它算的东西走 GPU 交回。' },
        { at: lowMan(MAN1_X), title: '又睡了', text: '等下一条命令。' },
        { at: gmAt(1), title: 'GPU 1 还在跑', text: 'CPU 线程睡着，GPU 照样算。' },
      ] },
    { title: '两张 GPU 会合',
      text: 'GPU 1 回放到词嵌入那次 all_reduce，GPU 0 早停在那里：两边到齐，一起往下（embed_head.py:41）。all_reduce 是 NCCL（GPU 之间的通信库）提供的会合：两张卡各出一份、逐个相加，两边都拿到和。这里是词表两卡各管半本：查得到的 token 照查，查不到的那行清零，一相加就是完整的向量。之后每层还有 2 次（linear.py:155），28 层共 56 次【外部：Qwen3-0.6B 有 28 层】；加上词嵌入这 1 次，一次前向共 57 次，都在 graph 里这样会合。会合的是两张 GPU 上的内核，不是 CPU 线程：这一刻两个小人都躺着——rank 0 等自己的 GPU，rank 1 等下一条命令【外部：NCCL 的集合通信对 CPU 是异步的】。',
      code: ['nanovllm/layers/embed_head.py', 34, 42],
      view: CENTER,
      state: { ...P3, ev: 'clear', p1: 'wait', f1: SLEEP1, g0: { t: [3, 0, 0], m: '到齐，相加，继续' }, g1: { t: [3, 0], m: '到齐，相加，继续' },
        meet: { n: 'all_reduce ①', c: [['GPU 0 早到了', 1], ['GPU 1 到了', 2]] }, ncl: '到齐 → 两张卡的半份相加，两边都拿到和，接着往下' },
      notes: [
        { at: meetAt(1), title: '会合点', text: 'GPU 1 一到，两边一起往下。橙色 = 这一步到的。' },
        { at: linkAt, title: '相加', text: '每卡只有半本词表，查不到的行是 0，相加才是完整的向量。' },
        { at: lowMan(MAN0_X), title: '线程都不在这', text: '两个小人都躺着，会合发生在 GPU 上。' },
      ] },
    { title: 'gather 交回结果',
      text: '最后打分：每张卡用自己那半本词表给每条序列算出半张分数（logits，每条 75968 列）。gather 也是 NCCL 的会合，把各卡的一份收到一张卡上：这里把 GPU 1 那半张收到 GPU 0，拼接成 151936 列【外部：词表大小】；GPU 1 自己的 logits 变成 None（embed_head.py:62-65）。GPU 0 接着采样，rank 0 的 .tolist() 返回 [A#2, B#2, C#2]，主线程站起来。rank 1 的计算结果就是这样交回的：走 GPU 之间的 NCCL，不走共享内存——这条通道只有去程。',
      code: ['nanovllm/layers/embed_head.py', 56, 66],
      view: CENTER,
      state: { ...P3, p0: 'run', ev: 'clear', p1: 'wait', f1: SLEEP1, g0: { t: [2, 2, 1], m: '拼成整张 → 采样' }, g1: { t: [2, 2], m: '交出半张，自己拿到 None' },
        meet: { n: 'gather → GPU 0', c: [['GPU 0 收下、拼接', 1], ['GPU 1 交出半张', 2]] }, ncl: '拼成 151936 列 → GPU 0 采样 → .tolist() 拿到 [A#2, B#2, C#2]',
        f0: ['run：.tolist() 返回', 'token_ids = [A#2, B#2, C#2]'] },
      notes: [
        { at: meetAt(1), title: '回程在这里', text: 'rank 1 的贡献经 NCCL 交给 GPU 0，不经过共享内存。' },
        { at: man0, title: '站起来了', text: '拿到 A#2、B#2、C#2，交给调度器记账；第 3 轮结束。' },
      ] },
    { title: '假设：马上写下一条',
      text: '假设：rank 0 写完第 3 轮的命令，紧接着又写第 4 轮的 run [A, B]（133 字节，长度 85 00 00 00；第 4 轮 C 被抢占、让出了块，所以只有 A、B，见「Scheduler」零件），而 rank 1 还没来得及读第 3 轮那条。新字节直接盖在旧字节上；Event 本来就是置位的，再置一次也没区别；rank 1 醒来只会读到第 4 轮那条，第 3 轮的命令就丢了。write_shm 里没有任何“等对方读完”的检查（第 76-83 行）。那真实运行里为什么不会这样？下一步。',
      code: ['nanovllm/engine/model_runner.py', 76, 83],
      view: [-3.85, -3.95, 5.4, 6.0],
      state: { gpu: 1, sh1: 1, shm: 'cmd3', hypo: 1, ev: 'set', p1: 'wait', f0: ['假设：马上 write_shm（第 4 轮）', '不等，直接写'], f1: ['read_shm → event.wait()', '还没读到第 3 轮那条'], banner: { t: ['假设：rank 0 不等，马上写下一条'], x: 0, z: 5.25, w: 7.5, d: 0.95 } },
      notes: [
        { at: top(0, (rowZ(0) + rowZ(4)) / 2, 0.08), title: '被盖掉', text: '虚线 = 假设中的东西，真实运行里不会发生。' },
        { at: lowMan(MAN1_X), title: '还没读', text: '假设 rank 1 还睡着，第 3 轮那条一眼都没看。' },
      ] },
    { title: '为什么不会：会合串起顺序',
      text: '回到真实运行。按黑牌上 ① 到 ④ 的先后看：① rank 1 先读完命令、清了 Event（第 71-73 行在第 64 行之前）；② 然后才调 run，把这一轮的活排上 GPU 1；③ GPU 1 跑到 gather 交出半张，GPU 0 的 gather 才完成；④ GPU 0 采样完，rank 0 的 .tolist() 返回、run 返回，它这才能去写下一条。所以 rank 0 写下一条时，上一条一定已经被读走【推断：源码没写这个理由，是从流程推出来的】。',
      code: ['nanovllm/engine/model_runner.py', 61, 74],
      view: [-5.2, -4.8, 5.2, 4.4],
      state: { gpu: 1, sh1: 1, shm: 'chain', ev: 'clear', p1: 'wait', f0: ['准备写第 4 轮的命令', '第 3 轮的 run 已经返回'], f1: ['read_shm → event.wait()', '早已读完、清了 Event'],
        vm: { t: ['【推断】按时间先后：', '① rank 1 读完命令、清了 Event', '② 然后才把活排上 GPU 1', '③ GPU 1 交出半张，GPU 0 的 gather 才完成', '④ 采样完、run 返回，rank 0 才写下一条'], z: 1.95 } },
      notes: [
        { at: top(3.0, 0.45, 0.12), title: '一环套一环', text: '每一环都要前一环先发生，顺序就被串死了。' },
        { at: top(3.45, SH_Z), title: '没有别的防线', text: 'write_shm 不检查 Event、不等确认（第 76-83 行）。run 靠上面这条链；exit 是最后一条，写完不再写。以后要是加一条不经过两卡会合的命令、又紧跟着写下一条，就可能盖掉没读的那条【推断】。' },
        { at: top(4.0, LINK_Z, 0.08), title: '靠的是 GPU 会合', text: '没有回程消息，顺序靠 NCCL 的会合保证。' },
      ] },
    { title: '退出：发 exit',
      text: '跳到程序结束：LLMEngine 构造时用 atexit 登记了自己的 exit（llm_engine.py:35），Python 解释器正常退出时会自动调它【外部：atexit 的行为】。它调 call("exit")（:38），照旧先写后执行：["exit"] pickle 后只有 22 字节，长度 16 00 00 00，写进去、置位。然后 rank 0 执行自己的 exit：close 关掉自己这边的共享内存，进 barrier 等 rank 1（第 51-53 行）。',
      code: ['nanovllm/engine/model_runner.py', 50, 53],
      view: [-10.6, -6.3, 3.85, 2.2],
      state: { gpu: 1, sh1: 1, shm: 'exit', lenHot: 1, rowsHot: 1, ev: 'set', evHot: 1, p0: 'wait', p1: 'wait', meet: BAR(2, 0), sv0: '已 close', shHot0: 1,
        banner: { t: ['跳时间：程序退出', 'atexit → LLMEngine.exit'], x: LC_X, z: 1.45, w: CW, d: 1.5 }, f0: ['exit()：close → barrier', '睡着：等 rank 1 也到'], f1: SLEEP1 },
      notes: [
        { at: segAt(0), title: '["exit"]', text: '22 字节；后面是上一条命令的残留。' },
        { at: meetAt(0), title: 'rank 0 先到', text: '它在等 rank 1 也走到 exit 里的 barrier。' },
        { at: flagAt(true), title: '照样敲铃', text: 'exit 也是一条普通命令。' },
      ] },
    { title: 'rank 1 读到 exit',
      text: 'Event 叫醒 rank 1：读长度 22、读出 ["exit"]、清 Event，loop 调 call("exit")——rank 1 不写，直接执行自己的 exit：close，然后 barrier（第 51-53 行）。两边都到了，放行。',
      code: ['nanovllm/engine/model_runner.py', 61, 66],
      view: [-3.85, -6.3, 10.6, 2.8],
      state: { gpu: 1, sh1: 1, shm: 'exit', ev: 'clear', meet: BAR(1, 2), sv0: '已 close', sv1: '已 close', shHot1: 1, r: { mn: '"exit"', args: '[]' }, rHot: ['mn'],
        f0: ['过了 barrier', '接着 unlink'], f1: ['exit()：close → barrier', '到了 → 两边放行'] },
      notes: [
        { at: rv(R_MN), title: 'method_name = "exit"', text: '这一条执行完，loop 就会跳出。' },
        { at: meetAt(1), title: 'rank 1 也到了', text: '两边一起放行。' },
      ] },
    { title: '收尾：unlink、拆进程组',
      text: '过了 barrier，rank 0 unlink，把 "nanovllm" 这个名字删掉，共享内存就此回收。两边各自等 GPU 收尾（synchronize），再销毁 NCCL 进程组（第 54-59 行）。rank 0 的 exit 返回 LLMEngine.exit，躺在 p.join() 上等 rank 1 的进程结束（llm_engine.py:39-41）。',
      code: ['nanovllm/engine/model_runner.py', 54, 59],
      view: [-5.3, -6.3, 5.3, -1.6],
      state: { gpu: 1, link: 'gone', sh1: 1, shm: 'gone', ev: 'clear', p0: 'wait', sv0: '已 close', sv1: '已 close', r: { mn: '"exit"' },
        nc: ['destroy_process_group()', '两边各自拆掉 NCCL 进程组'], f0: ['LLMEngine.exit：p.join()', '睡着：等 rank 1 进程结束'], f1: ['exit()：拆进程组', '接着返回 loop'] },
      notes: [
        { at: hdrAt, title: 'unlink', text: '只有 rank 0 做（第 54-55 行）；共享内存也是它建的。' },
        { at: ncAt, title: '进程组拆掉', text: '第 59 行，两边各做一次。' },
        { at: lowMan(MAN0_X), title: '等 rank 1 结束', text: 'p.join()：rank 1 的进程跑完它才返回。' },
      ] },
    { title: 'rank 1 进程结束',
      text: 'rank 1 的 exit 返回，loop 看到 method_name == "exit"，break（第 65-66 行）：loop 返回，构造函数也跟着返回——这个进程的入口就是 ModelRunner(config, 1, event)（llm_engine.py:27），入口跑完，进程就结束【外部：multiprocessing 的行为】。rank 0 的 p.join() 等到了，LLMEngine.exit 返回，程序退出。',
      code: ['nanovllm/engine/model_runner.py', 61, 66],
      view: [-5.3, -3.95, 5.3, 0.9],
      state: { gpu: 1, link: 'gone', sh1: 1, shm: 'gone', ev: 'clear', x1: 1, sv0: '已 close', sv1: '已 close', r: { mn: '"exit"' },
        f0: ['LLMEngine.exit 返回', 'join 等到了，程序退出'], f1: ['loop："exit" → break', '构造函数返回，进程结束'],
        vm: { t: ['rank 1："exit" → break → 构造函数返回 → 进程结束', 'rank 0：p.join() 等到了 → LLMEngine.exit 返回'], z: -0.6 } },
      notes: [
        { at: [MAN1_X, PT + 0.15, FN_Z], title: '跳出循环', text: 'rank 1 进程到这里才算跑完。虚线 = 已经不存在。' },
        { at: top(0, -0.6, 0.12), title: '两边各自收尾', text: '左边 join 返回；右边进程没了。' },
      ] },
  ];

  return {
    group, size: [W, D], height: 1.3,
    title: '派活：一条命令只有去程',
    intro: '这是 rank 0（你的 Python 进程）把活派给 rank 1（LLMEngine 用 spawn 起的第二个进程）的那条通道。左右两块是两个进程，小人是各自的主线程：站着 = 在跑，躺下 = 在等。中间是两边共用的一面小旗（Event）和一块共享内存，最后面是两张 GPU。先看开机时通道怎么搭起来，再看引擎第 3 轮（主循环调一次 step() 叫一轮；这一轮是 decode：A、B、C 各算 1 个 token）的那条 run 命令怎么过去、为什么不需要回程，最后看退出。文中【外部】= 不在本仓库里的事实（PyTorch、NCCL、CUDA 的行为），【推断】= 源码没写明、从代码读出来的，【演示参数】【假设】= 为演示设的数。',
    steps, set,
  };
}
