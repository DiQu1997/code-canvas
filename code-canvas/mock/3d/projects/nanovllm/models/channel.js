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
      text: '构造完就进 loop：读命令、执行同名方法；收到 exit 才跳出。', ref: ['nanovllm/engine/model_runner.py', 61, 66] },
    { at: [(inX0 + inX1) / 2, DECK + 0.05, INZ], title: '只有去程',
      text: 'rank 1 的 run 返回 None；它算的东西经 NCCL 交回，不走这里。', ref: ['nanovllm/engine/model_runner.py', 214, 220] },
  ];

  return {
    group, top: DECK, stand: [SX, SZ], set,
    get legend() { return rank === 1 ? legend1 : legend0; },
  };
}
