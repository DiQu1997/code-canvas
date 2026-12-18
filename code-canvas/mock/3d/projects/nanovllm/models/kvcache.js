// models/kvcache.js —— 每张 GPU 上的 KV cache（kv0 / kv1）
//
// 比喻：一个五道槽的槽架。5 道并排的长槽 = 5 个块，每道从左往右是 256 个槽；写进来的 K/V 像夹层板
// 一样从条头往右铺进槽里，铺到哪里就是这一块写了多少个槽。
//
// 部件 → 源码
//   5 道槽（从后往前 块0…块4）     kv_cache 张量的"块"那一维，形状 (2, 28, 5, 256, 4, 128)：
//                              nanovllm/engine/model_runner.py:115（5 块是故事里的假设，块数由 :113 算出）
//   条头的"块 N"牌              块号；槽号 = 块号 × 256 + 块内位置：model_runner.py:154-160, 181
//   槽底的横棱、墙顶的刻线       每块 256 个槽（kvcache_block_size，nanovllm/config.py:17），一格 16 个槽
//   已写部分 = 下深上浅两层夹板  K 和 V（第 0 维），末端截面上的细缝暗示 28 层各有一份：
//                              model_runner.py:112, 115-121（每层 Attention 拿 kv_cache[0, 层] / [1, 层]）
//   空着的槽底（深色）           还没写入的槽
//   条头旁的纸牌（S/A/B/C/D）    这一块装的是谁的 token（S = A、B、D 共用的系统提示）；块换主人只清记账，
//                              不清显存：nanovllm/engine/block_manager.py:20-23
//   条尾的数字                   这块现在的主人写了几个槽（前主人留下的旧 K/V 不画）
//   墙顶压边和条头变成线程色      这一步写入了这一块：写入只认槽号，nanovllm/layers/attention.py:21-30, 59-63
//
// 状态 { rank: 0|1, fill: [5 个 0..256], who: [5 个 null|'S'|'A'|'B'|'C'|'D'], write: [块号…] }
//   fill  这块现在的主人写了几个槽（旧 K/V 不画），夹板按比例从条头铺到这里，条尾印数字
//   who   每块装着谁的 token，印在纸牌上；null 时是半透明的空牌
//   write 这一轮写入的地方：块号 = 整块（墙顶压边和条头变线程色）；[块号, 起, 止] = 只这几个槽（块内位置，从 0 数，止不含），
//         在槽条顶上压一道线程色的短条、条头也亮；[] 时都不亮
export const demo = [
  { rank: 0, fill: [0, 0, 0, 0, 0], who: [null, null, null, null, null], write: [] },
  { rank: 0, fill: [256, 256, 0, 0, 0], who: ['S', 'S', null, null, null], write: [0, 1] },
  { rank: 0, fill: [256, 256, 255, 18, 10], who: ['S', 'S', 'A', 'B', 'C'], write: [2, 3, 4] },
  { rank: 1, fill: [256, 256, 255, 18, 10], who: ['S', 'S', 'A', 'B', 'C'], write: [2, 3, 4] },
  { rank: 0, fill: [256, 256, 256, 20, 1], who: ['S', 'S', 'A', 'B', 'A'], write: [[4, 0, 1], [3, 19, 20]] },
  { rank: 1, fill: [256, 256, 256, 19, 11], who: ['S', 'S', 'A', 'B', 'C'], write: [[2, 255, 256], [3, 18, 19], [4, 10, 11]] },
];

const N = 5, SLOTS = 256, PAPER = '#fffaf0', INK = '#1b1f27';

export default function kvcache(K, { w, d, color, label, threads }) {
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;

  // ── 版面 ──
  const baseH = 0.08;
  const frontD = 0.9, frontZ = hd - frontD / 2;                 // 前沿：小人 + 名字
  const rz0 = -hd + 0.1, rz1 = hd - frontD - 0.06;              // 槽条占的 z 范围
  const pitch = (rz1 - rz0) / N, wallT = 0.09;
  const chD = pitch - 0.1 - 2 * wallT;                          // 槽条里面的宽
  const rowZ = (i) => rz0 + pitch * (i + 0.5);                  // 块 0 在最后面
  const headW = 1.05, badgeW = 0.62, numW = 0.62;
  const hx0 = -hw + 0.06, bx0 = hx0 + headW + 0.06;             // 条头、纸牌
  const x0 = bx0 + badgeW + 0.08, x1 = hw - 0.06 - numW - 0.04; // 槽条从 x0 到 x1
  const L = x1 - x0, numX = x1 + 0.04 + numW / 2;
  const floorH = 0.04, y0 = baseH + floorH, kH = 0.22, vH = 0.22, stackH = kH + vH;
  const headH = 0.86, badgeH = 0.66, capH = 0.05;

  const dark = K.shade(color, 0.42), floorC = K.shade(color, 0.3), wallC = K.shade(color, 0.62), capC = K.shade(color, 0.5);
  const kC = K.shade(color, 0.7), vC = color, headC = K.shade(color, 0.55);

  add(K.box(w, baseH, d, dark, 0.12), 0, 0, 0);
  if (label) add(K.silk(label, 4.4, 0.66, { ink: '#ffffff' }), -hw + 1.0 + 2.2 + 0.2, baseH + 0.012, frontZ);

  // 刻度：一个 InstancedMesh 装下全部刻度——槽底每 16 槽一道横棱（空着的地方看得见），前墙顶上每 16 槽一道刻线
  const ticks = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({ color: INK }), N * 15 * 2);
  {
    const m = new T.Matrix4(), q = new T.Quaternion(), s = new T.Vector3(), p = new T.Vector3();
    let n = 0;
    for (let i = 0; i < N; i++) {
      const z = rowZ(i), big = (k) => k % 4 === 0;
      for (let k = 1; k < 16; k++) {
        const x = x0 + (L * k) / 16;
        ticks.setMatrixAt(n++, m.compose(p.set(x, y0 + 0.012, z), q, s.set(big(k) ? 0.05 : 0.03, 0.024, chD)));
        ticks.setMatrixAt(n++, m.compose(p.set(x, y0 + stackH + 0.006, z + chD / 2 + wallT / 2), q, s.set(big(k) ? 0.045 : 0.03, 0.012, wallT * (big(k) ? 1 : 0.6))));
      }
    }
  }
  group.add(ticks);

  // 每一行：槽底、前后两道墙（槽条的外壳）、条头、纸牌、已写的夹板、条尾数字
  const rows = [];
  for (let i = 0; i < N; i++) {
    const z = rowZ(i);
    const r = { z };
    r.floor = add(K.box(L, floorH, chD + 2 * wallT, floorC, 0.02), x0 + L / 2, baseH, z);
    // 两道墙，墙顶一条压边：这一步写这一块时压边变成线程色
    r.caps = [-1, 1].map((sgn) => {
      const zw = z + sgn * (chD / 2 + wallT / 2);
      add(K.box(L, stackH - capH, wallT, wallC, 0.015), x0 + L / 2, y0, zw);
      return add(K.box(L, capH, wallT, capC, 0.015), x0 + L / 2, y0 + stackH - capH, zw);
    });
    r.head = add(K.box(headW, headH - baseH, chD + 2 * wallT, headC, 0.06), hx0 + headW / 2, baseH, z);
    add(K.silk('块 ' + i, headW, chD + 2 * wallT + 0.14, { ink: '#ffffff' }), hx0 + headW / 2, headH + 0.012, z);
    // 纸牌：有主人时实心印字；没主人（null）时半透明的空牌
    r.badge = add(K.box(badgeW, badgeH - baseH, chD + wallT, PAPER, 0.05, { opacity: 0.999 }), bx0 + badgeW / 2, baseH, z);
    r.letters = {};

    // 夹板：原点在条头，scale.x = 已写 / 256
    const fill = add(new T.Group(), x0, y0, z);
    add(K.box(L, kH, chD - 0.01, kC, 0.02), L / 2, 0, 0, fill);
    add(K.box(L, vH, chD - 0.01, vC, 0.02), L / 2, kH, 0, fill);
    // 末端截面上的细缝：暗示 28 层
    const pts = [], ze = (chD - 0.01) / 2;
    for (const [yb, h] of [[0, kH], [kH, vH]]) {
      for (let k = 1; k < 4; k++) { const y = yb + (h * k) / 4; pts.push(L + 0.003, y, -ze, L + 0.003, y, ze); }
    }
    const sg = new T.BufferGeometry();
    sg.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    fill.add(new T.LineSegments(sg, new T.LineBasicMaterial({ color: K.shade(color, 0.5) })));
    r.fill = fill;
    // 只写了几个槽时：槽条顶上一道线程色短条，标出写进了哪几格
    r.mark = add(K.box(1, 0.05, chD + 2 * wallT + 0.04, '#ffffff', 0.01), x0, y0 + stackH + 0.004, z);
    r.mark.visible = false;
    r.nums = {};
    rows.push(r);
  }

  // 按需造印字的小块并缓存（数字、字母只有几种）
  function textAt(cache, key, make) {
    if (key != null && !cache[key]) cache[key] = make();
    for (const k in cache) cache[k].visible = k === key;
  }
  const letter = (r, who) => textAt(r.letters, who, () =>
    add(K.silk(who, badgeW, chD + wallT + 0.12, { ink: INK }), bx0 + badgeW / 2, badgeH + 0.012, r.z));
  const number = (r, n) => textAt(r.nums, n ? String(n) : null, () =>
    add(K.silk(String(n), numW, chD + 2 * wallT, { ink: '#ffffff' }), numX, baseH + 0.012, r.z));

  // ── 状态 ──
  const cCap = new T.Color(capC), cHead = new T.Color(headC), tmp = new T.Color();
  const cur = { fill: [0, 0, 0, 0, 0], lit: [0, 0, 0, 0, 0], head: [0, 0, 0, 0, 0], rank: 0 };
  let gen = 0;
  function draw() {
    const cT = new T.Color(cur.rank === 1 ? threads.r1 : threads.caller);
    rows.forEach((r, i) => {
      const f = Math.max(0, Math.min(SLOTS, cur.fill[i])) / SLOTS, lit = cur.lit[i];
      // 只写了一两个槽时按比例几乎看不见：至少留一小截（数字照样印真值）
      r.fill.visible = f > 0.001; r.fill.scale.x = f > 0.001 ? Math.max(f, 0.012) : 0.001;
      for (const [m, c, k] of [[r.caps[0], cCap, lit], [r.caps[1], cCap, lit], [r.head, cHead, Math.max(lit, cur.head[i])]]) {
        K.paint(m, tmp.copy(c).lerp(cT, k));
        m.material.emissive.copy(cT).multiplyScalar(0.35 * k);
      }
      if (r.mark.visible) K.paint(r.mark, cT);
    });
  }
  function set(state, animate) {
    state = state || {};
    const fill = state.fill || [], who = state.who || [], write = state.write || [];
    const to = rows.map((_, i) => Math.max(0, Math.min(SLOTS, fill[i] || 0)));
    const whole = write.filter((w) => typeof w === 'number'), ranges = write.filter(Array.isArray);
    // 整块写：压边和条头都亮；只写几个槽：条头亮、压边不亮，改由短条标出那几格
    const toLit = rows.map((_, i) => (whole.includes(i) ? 1 : 0)), toHead = rows.map((_, i) => (ranges.some((w) => w[0] === i) ? 1 : 0));
    rows.forEach((r, i) => {
      const w = ranges.find((v) => v[0] === i);
      r.mark.visible = !!w;
      if (w) {
        const a = Math.max(0, Math.min(SLOTS, w[1])), b = Math.max(a + 1, Math.min(SLOTS, w[2])), len = Math.max((b - a) / SLOTS * L, 0.12);
        r.mark.scale.x = len; r.mark.position.x = x0 + (a / SLOTS) * L + len / 2;
      }
    });
    const from = { fill: cur.fill.slice(), lit: cur.lit.slice(), head: cur.head.slice() }, g = ++gen;
    cur.rank = state.rank === 1 ? 1 : 0;
    rows.forEach((r, i) => {
      letter(r, who[i] ?? null);
      number(r, to[i]);
      const op = who[i] == null ? 0.4 : 1;
      r.badge.material.opacity = op;
      for (const ch of r.badge.children) { ch.material.transparent = true; ch.material.opacity = op; }
    });
    const step = (k) => {
      if (g !== gen) return;
      for (let i = 0; i < N; i++) {
        cur.fill[i] = from.fill[i] + (to[i] - from.fill[i]) * k;
        cur.lit[i] = from.lit[i] + (toLit[i] - from.lit[i]) * k;
        cur.head[i] = from.head[i] + (toHead[i] - from.head[i]) * k;
      }
      draw();
    };
    if (animate) K.tween(500, step); else step(1);
  }
  set({}, false);

  // 图例锚点：都用上面的版面变量算
  const legend = [
    { at: [hx0 + headW / 2, headH, rowZ(0)],
      title: '一块 256 个槽',
      text: '槽号 = 块号 × 256 + 块内位置。演示 5 块【假设】共 1280 个槽，块 1 是槽 256–511。',
      ref: ['nanovllm/engine/model_runner.py', 154, 156] },
    { at: [x1, y0 + stackH * 0.5, rowZ(1)],
      title: '28 层 × K/V',
      text: '每块里 28 层【外部】各有一份 K 和 V；每卡存 4 个 KV 头，每块每卡 14 MiB。',
      ref: ['nanovllm/engine/model_runner.py', 112, 115] },
    { at: [bx0 + badgeW / 2, badgeH, rowZ(3)],
      title: '装着谁的',
      text: 'S 是几条请求共用的系统提示。块换主人只重置记账，旧 K/V 不清（这里不画）。',
      ref: ['nanovllm/engine/block_manager.py', 20, 23] },
    { at: [x0 + L * 0.75, y0 + stackH, rowZ(4) + chD / 2 + wallT / 2],
      title: '写入只认槽号',
      text: '每层注意力先按槽号写入新 K/V，有块表才从缓存读；亮起的是这一轮写的块。',
      ref: ['nanovllm/layers/attention.py', 62, 74] },
  ];

  return { group, top: baseH, stand: [-hw + 0.5, frontZ], set, legend };
}
