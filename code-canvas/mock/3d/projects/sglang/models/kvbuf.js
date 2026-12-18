// models/kvbuf.js —— GPU 显存里的 KV 池：k_buffer[层] / v_buffer[层]（和 r2t 是一对：r2t 的格子里写着槽号，槽号指到这里）
//
// 比喻：一排 33 根并排的"层叠柱"。每根柱子 = 一个槽（page_size 1，一个 token 一个槽），柱子由 28 张薄片叠成 = 28 层，
// 每层在这个槽号上各有一份 K、一份 V；柱子分前后两半：后半 K、前半 V。柱子涂成"写进这个槽的那条请求"的身份色。
// 柱前一条刻度尺上的纸白号牌 = 槽号（和 r2t 格子里的号牌同一种牌子）。
//
// 部件 → 源码（python/sglang/srt/…）
//   33 根柱（槽 0–32）           每层 k_buffer 的第 0 维 rows = size + page_size = 32 + 1【假设：32 个可用槽】：
//                              mem_cache/memory_pool.py:2973-2977
//   柱身上的 28 道层线（右端截面最清楚）+ "共 28 层"  每层一份：fused 按 layer_num 建、k_buffer = [buf[0, :rows] …]：memory_pool.py:3050-3055；
//                              28 层是 Qwen3-0.6B 的配置【外部】
//   后半 K、前半 V               同一块分配的两半 buf[0] / buf[1]：memory_pool.py:3036-3055
//   最左一根灰柱 + "占位"         槽 0 留给 CUDA graph 补齐的假条目写垃圾：mem_cache/allocator/token.py:42-46
//   柱色 + 柱顶字母（A/B/C）      这个槽里现在装着谁写的 K/V；空槽 = 浅色。槽从空闲队列头部拿：allocator/token.py:54-63
//   蓝色边框（Scheduler 线程色）  这一步正在被写（store）或被读的槽：layers/attention/flashattention_backend.py:2054-2067
//   刻度尺上的号牌               槽号；奇偶两排错开印，每个号都印；hot 的号牌变浅蓝
//
// 状态 { own: 32 个字符（第 i 个 = 槽 i：'.' 空、'A'/'B'/'C'），hot: [槽号…], on: bool }
//   缺的字段沿用上一次的值；初值 own 全 '.'、hot []、on true。on false = 还没建：整体半透明 + 虚线框，名字照样看得见
export const demo = [
  { own: '................................', hot: [] },
  { own: 'AAAAAAAAAA......................', hot: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
  { own: 'AAAAAAAAAAAAAAAAA...............', hot: [] },
  { own: 'AAAAAAAAAAAAAAAAABBCC...........', hot: [1, 2, 3, 4, 5, 6, 7, 8] },
  { own: 'AAAAAAAAAACBC....BBCCBCBCBCBCBCB', hot: [12, 13] },
];

const N = 33, LAYERS = 28;
const PAPER = '#fffaf0', INK = '#1b1f27', GREY = '#ced4da';
const RID = { A: '#d6336c', B: '#7950f2', C: '#a05a2c' };

export default function kvbuf(K, opts) {
  const { w, d, color, label, sub, threads } = opts;
  const T = K.THREE, group = new T.Group();
  const add = (m, x, y, z, parent = group) => { parent.add(K.at(m, x, y, z)); return m; };
  const hw = w / 2, hd = d / 2;
  const BLUE = threads.sched, PALE = K.shade(BLUE, 1.62);
  const EMPTY = K.shade(color, 1.55), baseC = K.shade(color, 0.55);

  // ── 版面 ──
  const baseH = 0.08;
  const leftW = 0.62, gap0 = 0.14, rightW = 0.62;          // 左边给槽 0 的"占位"；槽 0 和槽 1 之间多留一道缝；右边给 K / V / 28 层
  const xL = -hw + 0.06, xs = xL + leftW, xe = hw - 0.06 - rightW;
  const P = (xe - xs - gap0) / N, colW = P - 0.035;          // 每根柱的间距与宽
  const cx = (i) => xs + P * (i + 0.5) + (i > 0 ? gap0 : 0);
  const kz0 = -hd + 0.1, halfD = 1.0, kvGap = 0.12;
  const kz = kz0 + halfD / 2, vz = kz0 + halfD + kvGap + halfD / 2, vFront = vz + halfD / 2;
  const stackH = 0.7, lay = stackH / LAYERS, y0 = baseH, yTop = y0 + stackH;
  const rulD = 0.58, r1z = vFront + 0.06 + rulD / 2, r2z = r1z + rulD + 0.05; // 刻度尺两排：偶数槽在后，奇数槽在前
  const tagW = 2 * P - 0.05, tagH = 0.07;
  const frontZ = (r2z + rulD / 2 + hd) / 2;                   // 前沿：名字 + 小人

  group.add(K.box(w, baseH, d, baseC, 0.12));

  // 柱子：K、V 两个 InstancedMesh，每根柱一份实例，颜色随状态换
  const colMat = () => new T.MeshLambertMaterial({ color: '#ffffff' });
  const mkCols = (z) => {
    const g = new T.BoxGeometry(colW, stackH, halfD); g.translate(0, stackH / 2, 0);
    const m = new T.InstancedMesh(g, colMat(), N);
    const M = new T.Matrix4();
    for (let i = 0; i < N; i++) { m.setMatrixAt(i, M.makeTranslation(cx(i), y0, z)); m.setColorAt(i, new T.Color(EMPTY)); }
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const colK = mkCols(kz), colV = mkCols(vz);

  // 线：每根柱的轮廓 + 柱身前面、右侧的 28 层分层线
  {
    const p = [], seg = (a, b) => p.push(...a, ...b);
    const outline = (x, z) => {
      const x0 = x - colW / 2, x1 = x + colW / 2, z0 = z - halfD / 2, z1 = z + halfD / 2;
      for (const y of [y0, yTop]) { seg([x0, y, z0], [x1, y, z0]); seg([x1, y, z0], [x1, y, z1]); seg([x1, y, z1], [x0, y, z1]); seg([x0, y, z1], [x0, y, z0]); }
      for (const [a, b] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) seg([a, y0, b], [a, yTop, b]);
    };
    for (let i = 0; i < N; i++) { outline(cx(i), kz); outline(cx(i), vz); }
    const og = new T.BufferGeometry(); og.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    group.add(new T.LineSegments(og, new T.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.55 })));
    const q = [];
    for (let k = 1; k < LAYERS; k++) {
      const y = y0 + k * lay;
      for (let i = 0; i < N; i++) { const x = cx(i); q.push(x - colW / 2, y, vFront + 0.003, x + colW / 2, y, vFront + 0.003); }
      const xr = cx(N - 1) + colW / 2 + 0.003;
      for (const z of [kz, vz]) q.push(xr, y, z - halfD / 2, xr, y, z + halfD / 2);
    }
    const lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(q, 3));
    group.add(new T.LineSegments(lg, new T.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.4 })));
  }

  // 右端：截面露出 28 层；旁边印 K、V、28 层
  const rx = xe + 0.06 + (rightW - 0.06) / 2, xr0 = xe + 0.06;
  add(K.silk('K', rightW - 0.06, 0.5, { ink: '#ffffff' }), rx, baseH + 0.012, kz);
  add(K.silk('V', rightW - 0.06, 0.5, { ink: '#ffffff' }), rx, baseH + 0.012, vz);

  // 柱顶字母：每根柱一块平面，换贴图（A/B/C 三张）；空槽隐藏
  const letterTex = {};
  for (const L of ['A', 'B', 'C']) letterTex[L] = K.silk(L, colW, 0.5, { ink: '#ffffff' }).material.map;
  const letters = [];
  for (let i = 1; i < N; i++) {
    const s = add(K.silk('A', colW, 0.5, { ink: '#ffffff' }), cx(i), yTop + 0.012, vz + 0.12);
    s.material.map = letterTex.A; s.visible = false;
    letters[i] = s;
  }

  // 刻度尺：两排纸白号牌（一个 InstancedMesh），每个槽号都印
  const tagGeo = new T.BoxGeometry(tagW, tagH, rulD); tagGeo.translate(0, tagH / 2, 0);
  const tags = new T.InstancedMesh(tagGeo, colMat(), N);
  {
    const M = new T.Matrix4();
    for (let i = 0; i < N; i++) {
      tags.setMatrixAt(i, M.makeTranslation(cx(i), baseH, i % 2 ? r2z : r1z));
      tags.setColorAt(i, new T.Color(i === 0 ? GREY : PAPER));
      add(K.silk(String(i), tagW, rulD, { ink: INK }), cx(i), baseH + tagH + 0.012, i % 2 ? r2z : r1z);
    }
    tags.receiveShadow = true;
    group.add(tags);
    // 号牌到柱子的细刻线（前排的号牌离柱子远，刻线把它拉回自己那根柱）
    const p = [];
    for (let i = 0; i < N; i++) { const z1 = i % 2 ? r2z - rulD / 2 : r1z - rulD / 2; p.push(cx(i), baseH + 0.004, vFront, cx(i), baseH + 0.004, z1); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    group.add(new T.LineSegments(g, new T.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.5 })));
  }
  // 槽 0 的"占位"：印在前排，槽 0 正下方往左
  const zhanW = cx(0) + P / 2 + gap0 * 0.5 - xL;
  add(K.box(zhanW, tagH, rulD, GREY, 0.04), xL + zhanW / 2, baseH, r2z);
  add(K.silk('占位', zhanW, rulD, { ink: INK }), xL + zhanW / 2, baseH + tagH + 0.012, r2z);

  // hot：柱顶一圈蓝框（每个 hot 槽 4 根条，InstancedMesh）
  const barH = 0.1, barT = 0.06, frD = 2 * halfD + kvGap;
  const bars = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({ color: BLUE, emissive: new T.Color(BLUE), emissiveIntensity: 0.35 }), N * 4);
  bars.count = 0;
  group.add(bars);

  // 名字
  const nameX0 = -hw + 1.0;
  if (label) add(K.silk(label, 4.2, 0.9, { sub, ink: '#ffffff' }), nameX0 + 2.1, baseH + 0.012, frontZ);
  const layX = (nameX0 + 4.3 + hw) / 2;
  add(K.silk('共 28 层', hw - nameX0 - 4.4, 0.62, { ink: '#ffffff' }), layX, baseH + 0.012, frontZ);

  // 未建好（on: false）时的虚线框
  const dash = (() => {
    const x0 = -hw + 0.02, x1 = hw - 0.02, z0 = -hd + 0.02, z1 = hd - 0.02, y = 0.01;
    const g = new T.BufferGeometry().setFromPoints([new T.Vector3(x0, y, z0), new T.Vector3(x1, y, z0), new T.Vector3(x1, y, z1), new T.Vector3(x0, y, z1), new T.Vector3(x0, y, z0)]);
    const l = new T.Line(g, new T.LineDashedMaterial({ color: INK, dashSize: 0.25, gapSize: 0.15 }));
    l.computeLineDistances(); l.visible = false; group.add(l); return l;
  })();
  const mats = [];
  group.traverse((o) => { if (o.material && !o.isLine) mats.push([o.material, o.material.opacity, o.material.transparent, !!o.material.map]); });
  const setOn = (on) => {
    for (const [m, op, tr, isSilk] of mats) {
      if (isSilk) continue; // 字（名字、号牌）一直看得清
      m.transparent = on ? tr : true; m.opacity = on ? op : 0.38; m.depthWrite = on;
    }
    dash.visible = !on;
  };

  // ── 状态 ──
  const st = { own: '.'.repeat(N - 1), hot: [], on: true };
  const curK = [], curV = [], curT = [];
  for (let i = 0; i < N; i++) { curK.push(new T.Color(i ? EMPTY : GREY)); curV.push(new T.Color(i ? EMPTY : GREY)); curT.push(new T.Color(i ? PAPER : GREY)); }
  let gen = 0;
  function set(state, animate) {
    state = state || {};
    if (typeof state.own === 'string') st.own = state.own;
    if (Array.isArray(state.hot)) st.hot = state.hot.slice();
    if (state.on !== undefined) st.on = state.on !== false;
    setOn(st.on);
    const hot = new Set(st.hot.filter((s) => s >= 0 && s < N));
    const toK = [], toV = [], toT = [];
    for (let i = 0; i < N; i++) {
      const who = i ? st.own[i - 1] : null, c = RID[who];
      toV.push(new T.Color(i === 0 ? GREY : c || EMPTY));
      toK.push(new T.Color(i === 0 ? K.shade(GREY, 0.85) : c ? K.shade(c, 0.78) : K.shade(EMPTY, 0.93)));
      toT.push(new T.Color(hot.has(i) ? PALE : i === 0 ? GREY : PAPER));
      if (i) { letters[i].visible = !!c; if (c) letters[i].material.map = letterTex[who]; }
    }
    // 蓝框：每个 hot 槽四根条，围住 K、V 两半的柱顶
    const M = new T.Matrix4(), q = new T.Quaternion(), sc = new T.Vector3(), ps = new T.Vector3();
    let n = 0;
    const zc = (kz + vz) / 2;
    for (const i of [...hot].sort((a, b) => a - b)) {
      const x = cx(i), fw = P + 0.02, y = yTop + barH / 2;
      bars.setMatrixAt(n++, M.compose(ps.set(x, y, zc - frD / 2), q, sc.set(fw, barH, barT)));
      bars.setMatrixAt(n++, M.compose(ps.set(x, y, zc + frD / 2), q, sc.set(fw, barH, barT)));
      bars.setMatrixAt(n++, M.compose(ps.set(x - fw / 2, y, zc), q, sc.set(barT, barH, frD)));
      bars.setMatrixAt(n++, M.compose(ps.set(x + fw / 2, y, zc), q, sc.set(barT, barH, frD)));
    }
    bars.count = n; bars.instanceMatrix.needsUpdate = true;
    const fromK = curK.map((c) => c.clone()), fromV = curV.map((c) => c.clone()), fromT = curT.map((c) => c.clone()), g = ++gen;
    const step = (k) => {
      if (g !== gen) return;
      for (let i = 0; i < N; i++) {
        curK[i].copy(fromK[i]).lerp(toK[i], k); colK.setColorAt(i, curK[i]);
        curV[i].copy(fromV[i]).lerp(toV[i], k); colV.setColorAt(i, curV[i]);
        curT[i].copy(fromT[i]).lerp(toT[i], k); tags.setColorAt(i, curT[i]);
      }
      colK.instanceColor.needsUpdate = colV.instanceColor.needsUpdate = tags.instanceColor.needsUpdate = true;
      bars.material.opacity = k; bars.material.transparent = k < 1;
    };
    if (animate) K.tween(450, step); else step(1);
  }
  set({}, false);

  const legend = [
    { at: [cx(0), yTop, vz],
      title: '槽 0 是占位',
      text: '可用槽 1–32【假设】；CUDA graph 补的 token 位写进槽 0。',
      ref: ['python/sglang/srt/mem_cache/allocator/token.py', 42, 46] },
    { at: [cx(N - 1) + colW / 2, y0 + stackH * 0.5, (kz + vz) / 2],
      title: '28 层 × K、V',
      text: '每层一份 K、一份 V，各 33 个槽位【假设】；默认是同一块显存的两半。',
      ref: ['python/sglang/srt/mem_cache/memory_pool.py', 3050, 3055] },
    { at: [cx(9), yTop, vz],
      title: '谁写的 K/V',
      text: '颜色是谁写的 K/V；槽从空闲队列头拿：A 拿 1–17，B、C 从 18 起。',
      ref: ['python/sglang/srt/mem_cache/allocator/token.py', 54, 63] },
    { at: [cx(26), yTop, kz],
      title: '先写后读',
      text: '蓝框是这一步写或读的槽：每层先写新 K/V，再按 req_to_token 读。',
      ref: ['python/sglang/srt/layers/attention/flashattention_backend.py', 2054, 2067] },
  ];

  return { group, top: baseH, stand: [-hw + 0.5, frontZ + 0.1], set, legend };
}
