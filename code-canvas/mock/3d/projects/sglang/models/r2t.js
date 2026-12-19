// models/r2t.js —— GPU 显存里的 req_to_token 表（和 kvbuf 是一对：格子里的号牌 = KV 池刻度尺上的槽号）
//
// 比喻：一张 5 行 × 17 列的号牌表。每行 = 一条在跑的请求，第几列 = 这条请求的第几个位置，格子里的纸白号牌 = 那个位置的
// K/V 存在 KV 池的几号槽。行首一块身份色的牌说这一行现在归谁（A / B / C）。
// 两行在同几列写着同样的槽号时，两行之间的缝里压一根墨色连接条、这些格变浅灰：这就是借来的前缀（K/V 只有一份，两行都指它）。
//
// 部件 → 源码（python/sglang/srt/…）
//   5 行（行 0 灰 + "占位"）       req_to_token = zeros((size + 1, row_width))，行 0 给 CUDA graph 补齐的假条目：
//                               mem_cache/memory_pool.py:527-535（可用行 1–4 是【假设】）
//   17 列 + 后排位置刻度           每行真实宽度 row_width = 上下文长度 + decode 预留：mem_cache/allocation_sizing.py:118-124；
//                               只画前 17 列（每条请求最多用到位置 0–16）
//   格子里的号牌                   写表：前缀 [0:prefix_len] ← 树里的槽号，新的 [prefix_len:seq_len] ← out_cache_loc：
//                               mem_cache/allocation.py:136-140（好读的逐条写法；H100 上由 :118-127 的内核一次写完）
//   行首身份牌                     这一行现在归哪条请求；行从空闲行表尾部拿：mem_cache/memory_pool.py:580-587
//   墨色连接条 + 浅灰格            相邻两行同几列是同一个槽号（B、C 的前 8 格都是 A 写的槽 1–8）
//   蓝色边框 + 浅蓝号牌            这一步刚写或正在读的格子；读时 FA3 取 req_to_token[行, :长度] 当 page_table：
//                               layers/attention/flashattention_backend.py:1646-1648
//
// 状态 { rows: {"行号": [槽号…]}, who: {"行号": 'A'|'B'|'C'}, hot: [[行, 列]…], on: bool }
//   缺的字段沿用上一次的值；初值 rows {}、who {}、hot []、on true。on false = 还没建：半透明 + 虚线框，名字照样看得见
export const demo = [
  { rows: {}, who: {}, hot: [] },
  { rows: { 4: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, who: { 4: 'A' }, hot: [[4, 0], [4, 1], [4, 2], [4, 3], [4, 4], [4, 5], [4, 6], [4, 7], [4, 8], [4, 9]] },
  { rows: { 4: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] }, who: { 4: 'A' }, hot: [] },
  { rows: { 3: [1, 2, 3, 4, 5, 6, 7, 8, 18, 19], 4: [1, 2, 3, 4, 5, 6, 7, 8, 20, 21] }, who: { 3: 'B', 4: 'C' }, hot: [[3, 8], [3, 9], [4, 8], [4, 9]] },
  { rows: { 3: [1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 22, 24, 26, 28, 30, 32, 12], 4: [1, 2, 3, 4, 5, 6, 7, 8, 20, 21, 23, 25, 27, 29, 31, 11, 13] }, who: { 3: 'B', 4: 'C' }, hot: [[3, 16], [4, 16]] },
];

const R = 5, C = 17;
const PAPER = '#fffaf0', INK = '#1b1f27', GREY = '#ced4da';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };

export default function r2t(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;
  const BLUE = threads.sched, PALE = K.shade(BLUE, 1.62);
  const EMPTY = K.shade(color, 0.85), baseC = K.shade(color, 0.55), wellC = K.shade(color, 0.4), headC = K.shade(color, 0.8);

  // ── 版面 ──
  const baseH = 0.08;
  const numW = 0.42, badgeW = 0.5;
  const xn = -hw + 0.06 + numW / 2, xb = -hw + 0.06 + numW + 0.05 + badgeW / 2;
  const x0 = -hw + 0.06 + numW + 0.05 + badgeW + 0.08, x1 = hw - 0.06;
  const P = (x1 - x0) / C, cellW = P - 0.035;
  const cx = (c) => x0 + P * (c + 0.5);
  const hdrD = 0.42, z0 = -hd + 0.06 + hdrD + 0.05;
  const z1 = hd - 0.06 - 0.92;                                // 前沿留给名字和小人
  const PR = (z1 - z0) / R, cellD = PR - 0.07;
  const rz = (r) => z0 + PR * (r + 0.5);
  const hdrZ = -hd + 0.06 + hdrD / 2, frontZ = (z1 + hd) / 2;
  const wellH = 0.03, tileH = 0.1, yTile = baseH + wellH;

  group.add(K.box(w, baseH, d, baseC, 0.12));

  // 每一行的底槽（一条长凹槽）
  for (let r = 0; r < R; r++) add(K.box(x1 - x0 + 0.04, wellH, cellD + 0.06, wellC, 0.04), (x0 + x1) / 2, baseH, rz(r));

  // 后排：位置刻度（每 4 列印一个号）+ "位置"
  add(K.box(x1 - x0 + 0.04, 0.04, hdrD, headC, 0.04), (x0 + x1) / 2, baseH, hdrZ);
  for (const c of [0, 4, 8, 12, 16]) add(K.silk(String(c), 0.5, hdrD, { ink: INK }), cx(c), baseH + 0.052, hdrZ);
  add(K.silk('位置', numW + badgeW + 0.05, hdrD, { ink: '#ffffff' }), (xn + xb) / 2, baseH + 0.012, hdrZ);

  // 号牌格：一个 InstancedMesh（85 格），空格缩成一片薄底
  const cellGeo = new T.BoxGeometry(cellW, tileH, cellD); cellGeo.translate(0, tileH / 2, 0);
  const cells = new T.InstancedMesh(cellGeo, new T.MeshLambertMaterial({ color: '#ffffff' }), R * C);
  cells.castShadow = cells.receiveShadow = true;
  group.add(cells);
  // 号牌上的数字：每格一块平面，换贴图（数字贴图按需造、缓存）
  const numTex = {};
  const tex = (n) => numTex[n] || (numTex[n] = K.silk(String(n), cellW, cellD, { ink: INK }).material.map);
  const nums = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const s = add(K.silk('0', cellW, cellD, { ink: INK }), cx(c), yTile + tileH + 0.012, rz(r));
    s.visible = false; nums.push(s);
  }

  // 行首：行号牌 + 身份牌（行 0 印"占位"）
  const badges = [], badgeL = [];
  const letterTex = {};
  for (const L of ['A', 'B', 'C']) letterTex[L] = K.silk(L, badgeW, cellD, { ink: '#ffffff' }).material.map;
  for (let r = 0; r < R; r++) {
    add(K.box(numW, 0.12, cellD, r === 0 ? GREY : PAPER, 0.04), xn, baseH, rz(r));
    add(K.silk(String(r), numW, cellD, { ink: INK }), xn, baseH + 0.132, rz(r));
    if (r === 0) {
      add(K.box(badgeW, 0.06, cellD, GREY, 0.04), xb, baseH, rz(r));
      add(K.silk('占位', badgeW, cellD, { ink: INK }), xb, baseH + 0.072, rz(r));
      continue;
    }
    const b = add(K.box(badgeW, 0.24, cellD, PAPER, 0.06), xb, baseH, rz(r));
    const l = add(K.silk('A', badgeW, cellD, { ink: '#ffffff' }), xb, baseH + 0.252, rz(r));
    badges[r] = b; badgeL[r] = l;
  }

  // "=" 连接条：上下相邻两行同一列同一个槽号时，跨过两行之间的缝
  const links = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({ color: INK }), (R - 1) * C);
  links.count = 0; group.add(links);
  // hot：蓝框（每格 4 根条）
  const bars = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({ color: BLUE, emissive: new T.Color(BLUE), emissiveIntensity: 0.35 }), R * C * 4);
  bars.count = 0; group.add(bars);

  // 名字
  if (label) add(K.silk(label, 4.4, 0.86, { sub, ink: '#ffffff' }), -hw + 1.0 + 2.4, baseH + 0.012, frontZ);

  // 未建好（on: false）
  const dash = (() => {
    const a = -hw + 0.02, b = hw - 0.02, c = -hd + 0.02, e = hd - 0.02, y = 0.01;
    const g = new T.BufferGeometry().setFromPoints([new T.Vector3(a, y, c), new T.Vector3(b, y, c), new T.Vector3(b, y, e), new T.Vector3(a, y, e), new T.Vector3(a, y, c)]);
    const l = new T.Line(g, new T.LineDashedMaterial({ color: INK, dashSize: 0.25, gapSize: 0.15 }));
    l.computeLineDistances(); l.visible = false; group.add(l); return l;
  })();
  const mats = [];
  group.traverse((o) => { if (o.material && !o.isLine) mats.push([o.material, o.material.opacity, o.material.transparent, !!o.material.map]); });
  const setOn = (on) => {
    for (const [m, op, tr, isSilk] of mats) {
      if (isSilk) continue;
      m.transparent = on ? tr : true; m.opacity = on ? op : 0.38; m.depthWrite = on;
    }
    dash.visible = !on;
  };

  // ── 状态 ──
  const st = { rows: {}, who: {}, hot: [], on: true };
  const cur = Array.from({ length: R * C }, () => ({ s: 0, c: new T.Color(EMPTY) }));
  const M = new T.Matrix4(), q = new T.Quaternion(), sc = new T.Vector3(), ps = new T.Vector3();
  let gen = 0;
  function set(state, animate) {
    state = state || {};
    if (state.rows) st.rows = state.rows;
    if (state.who) st.who = state.who;
    if (Array.isArray(state.hot)) st.hot = state.hot;
    if (state.on !== undefined) st.on = state.on !== false;
    setOn(st.on);
    const val = (r, c) => { const a = st.rows[r] || st.rows[String(r)]; return a && c < a.length ? a[c] : null; };
    const hot = new Set(st.hot.map(([r, c]) => r * C + c));
    // 同一列里出现在不止一行的槽号 = 借来的前缀
    const shared = new Set();
    for (let c = 0; c < C; c++) for (let r = 1; r < R; r++) for (let r2 = r + 1; r2 < R; r2++) {
      const v = val(r, c);
      if (v != null && v === val(r2, c)) { shared.add(r * C + c); shared.add(r2 * C + c); }
    }
    const to = [];
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const i = r * C + c, v = r === 0 ? null : val(r, c);
      to.push({ s: v != null ? 1 : 0, c: new T.Color(v == null ? EMPTY : hot.has(i) ? PALE : shared.has(i) ? GREY : PAPER) });
      nums[i].visible = v != null;
      if (v != null) nums[i].material.map = tex(v);
    }
    for (let r = 1; r < R; r++) {
      const who = st.who[r] || st.who[String(r)], col = RID[who];
      badges[r].visible = badgeL[r].visible = !!col;
      if (col) { K.paint(badges[r], col); badgeL[r].material.map = letterTex[who]; }
    }
    // 连接条：相邻两行同列同号的一段连续列，在两行之间的缝里压一根墨色长条
    let n = 0;
    for (let r = 1; r < R - 1; r++) {
      for (let c = 0; c < C;) {
        const same = (k) => { const v = val(r, k); return v != null && v === val(r + 1, k); };
        if (!same(c)) { c++; continue; }
        let e = c; while (e + 1 < C && same(e + 1)) e++;
        const xa = cx(c) - P / 2 + 0.02, xe = cx(e) + P / 2 - 0.02, zm = (rz(r) + rz(r + 1)) / 2;
        links.setMatrixAt(n++, M.compose(ps.set((xa + xe) / 2, yTile + tileH / 2, zm), q, sc.set(xe - xa, tileH + 0.06, PR - cellD + 0.02)));
        c = e + 1;
      }
    }
    links.count = n; links.instanceMatrix.needsUpdate = true;
    // 蓝框
    n = 0;
    const bh = 0.04, bt = 0.03, yb = yTile + tileH + bh / 2;
    for (const i of hot) {
      const r = Math.floor(i / C), c = i % C;
      if (r < 0 || r >= R || c < 0 || c >= C) continue;
      const x = cx(c), z = rz(r), fw = P + 0.01, fd = cellD + 0.05;
      bars.setMatrixAt(n++, M.compose(ps.set(x, yb, z - fd / 2), q, sc.set(fw, bh, bt)));
      bars.setMatrixAt(n++, M.compose(ps.set(x, yb, z + fd / 2), q, sc.set(fw, bh, bt)));
      bars.setMatrixAt(n++, M.compose(ps.set(x - fw / 2, yb, z), q, sc.set(bt, bh, fd)));
      bars.setMatrixAt(n++, M.compose(ps.set(x + fw / 2, yb, z), q, sc.set(bt, bh, fd)));
    }
    bars.count = n; bars.instanceMatrix.needsUpdate = true;

    const from = cur.map((o) => ({ s: o.s, c: o.c.clone() })), g = ++gen;
    const step = (k) => {
      if (g !== gen) return;
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
        const i = r * C + c, o = cur[i];
        o.s = from[i].s + (to[i].s - from[i].s) * k;
        o.c.copy(from[i].c).lerp(to[i].c, k);
        const s = Math.max(o.s, 0.02);
        cells.setMatrixAt(i, M.compose(ps.set(cx(c), yTile, rz(r)), q, sc.set(1, s, 1)));
        cells.setColorAt(i, o.c);
        nums[i].position.y = yTile + tileH * s + 0.012;
      }
      cells.instanceMatrix.needsUpdate = true; cells.instanceColor.needsUpdate = true;
      bars.material.opacity = k; bars.material.transparent = k < 1;
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  const legend = [
    { at: [xb, baseH + 0.07, rz(0)],
      title: '行 0 是占位',
      text: '可用行 1–4【假设】；CUDA graph 补齐的条默认读写行 0。',
      ref: ['python/sglang/srt/mem_cache/memory_pool.py', 527, 535] },
    { at: [cx(12), yTile + tileH, rz(2)],
      title: '一行一条请求',
      text: '第几格就是第几个位置，格里写着那个位置的 K/V 存在几号槽。',
      ref: ['python/sglang/srt/mem_cache/allocation.py', 136, 145] },
    { at: [cx(3), yTile + tileH, (rz(3) + rz(4)) / 2],
      title: '借来的前缀',
      text: 'B、C 的前 8 格抄的是树里 A 写的槽 1–8；K/V 只有一份，不复制。',
      ref: ['python/sglang/srt/mem_cache/allocation.py', 136, 140] },
    { at: [xb, baseH + 0.24, rz(4)],
      title: '按行读 K/V',
      text: '注意力取 req_to_token[行, :长度] 当页表，按槽号读 KV 池。',
      ref: ['python/sglang/srt/layers/attention/flashattention_backend.py', 1646, 1648] },
  ];

  return { group, top: baseH, stand: [-hw + 0.5, frontZ + 0.05], set, legend };
}
