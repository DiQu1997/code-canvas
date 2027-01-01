// 张量、分布、分档、图：tensor、dist、buckets、graph 的 3D 画法。只有画法，没有规矩：状态是构建时算好的。
// 接口和共用的小工具见 ../scene_views.js 开头和 ../references/scene-player.md。
import { VIEWS, U, C, col, mix, em, text, texts, sync, slide, keyed, retire, slab, put, drop, happened, as, later, pace, passing, layer } from '../scene_views.js';

const num3 = (v) => (Math.abs(v) < 1e-9 ? '0' : String(+v.toPrecision(3))), pct = (v) => num3(v * 100) + '%';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const LEAN = Math.PI / 2 - 0.98; // 默认镜头从 0.98 弧度往下看：字仰起这么多就正对着人
const RISE = Math.cos(0.98) / Math.sin(0.98); // 高 1 在画面上等于往后退这么多
const stand = (K, t) => { const g = new K.THREE.Group(); g.rotation.x = LEAN; g.add(t); return g; };
const delayed = (o, ms) => (o.play && ms ? { ...o, play: (t, f, d = 0, ev) => o.play(t, f, d + ms, ev) } : o);
const together = (o, spread = 400) => (o.play ? { ...o, play: (t, f, d = 0, ev) => o.play(t, f, Math.min(d, spread), ev) } : o); // 几十格一起出来，不一格格等
// 过一会儿才换的：新的那个先藏着。全透明的东西照样会挡住它后面的旧字
function swap(L, want, o, ms, spread = 0) {
  sync(L, want, together(delayed(o, ms), spread));
  if (o.play && ms) for (const g of L.dyn.children) if (g.userData.fade === 0) { g.visible = false; later(o, ms, () => { g.visible = true; }); }
}
const waits = (o) => (o.beat.some((q) => q.op === 'pulse') ? 600 : 0); // 连线上有亮点在走：到了再变
const shownIn = (V, name) => layer(V, name).dyn.children.flatMap(texts);
// 标题一行：小字类别 + 标题，右边留 room；返回标题下面从哪开始（离后沿多远）
function head(V, kind, room, z = -V.D / 2 + 0.38) {
  const { K, e } = V, y = V.h + 0.012, k = text(K, kind, 0.27, { ink: C.muted, align: 'l' }), x = -V.W / 2 + 0.25;
  put(V, k, x, y, z);
  put(V, text(K, e.title, 0.4, { align: 'l', max: V.W - k.userData.w - room - 0.6 }), x + k.userData.w + 0.12, y, z);
  if (e.sub) put(V, text(K, e.sub, 0.29, { ink: C.muted, align: 'l', max: V.W - 0.5, bold: false }), x, y, z + 0.42);
  return e.sub ? 1.12 : 0.7;
}
const corner = (V, s, size, ink, z = -V.D / 2 + 0.38) => V.K.at(text(V.K, s, size, { ink, align: 'r' }), V.W / 2 - 0.2, V.h + 0.012, z);

// ───────────── tensor：一张张格子板；3 维是真的隔开摞着的几层，越往里越高，每一层的数都露得出来 ─────────────
const seenOf = (n, max) => (n <= max ? [...Array(n).keys()] : [...Array(max - 2).keys(), null, n - 1]);
const slot = (L, i) => (L.includes(i) ? L.indexOf(i) : L.indexOf(null));
const TENSORS = {}; // 块要从别的张量飞过来，得知道它在哪
const CELL = 0.1, HOT = 0.16, STRIP = 0.36;
function grid(V, s) {
  const n = s.length, L = n > 2 ? seenOf(s[0], 3) : [0], R = n > 1 ? seenOf(s[n - 2], 8) : [0], cols = seenOf(s[n - 1], 8);
  const left = n > 1 ? 0.35 + 0.17 * String(s[n - 2] - 1).length : 0.25, far = 0.12 * (L.length - 1);
  const cw = Math.min(1.6, (V.W - left - 0.25 - far) / cols.length), w = cw * cols.length, x = -V.W / 2 + left + Math.max(0, (V.W - left - 0.25 - far - w) / 2);
  const front = V.D / 2 - (V.cap ? 0.42 : 0) - (V.flip ? V.top + 0.45 : 0), G = { n, L, R, C: cols, cw, w, x, left };
  if (n < 3) {
    const z0 = V.flip ? -V.D / 2 + 0.15 : -V.D / 2 + V.top + 0.54, room = front - 0.36 - z0;
    G.ch = Math.min(1.1, room / R.length); G.d = G.ch * R.length; G.z = z0 + (room - G.d) / 2; G.back = G.up = 0;
  } else { // 里面几层在画面上可以高过后沿一点
    const room = front + V.D / 2 - 0.1, pitch = (room + (V.flip ? 1.2 : -V.top - 0.5)) / L.length;
    G.d = pitch - STRIP - 0.12; G.ch = G.d / R.length; G.z = front - G.d;
    G.back = Math.min(pitch * 0.5, (room - G.d - STRIP) / Math.max(1, L.length - 1)); G.up = (pitch - G.back) / RISE;
  }
  G.at = (l, r, c) => [x + 0.12 * l + (c + 0.5) * cw, V.base + G.up * l, G.z - G.back * l + (r + 0.5) * G.ch];
  return G;
}
const cellsIn = (G) => G.L.flatMap((l, a) => (l === null ? [] : G.R.flatMap((r, b) => G.C.map((c, k) => ({ i: [l, r, c].slice(3 - G.n), gap: r === null || c === null, p: G.at(a, b, k) })))));
const nearest = (V, f) => cellsIn(V.G).reduce((a, q) => (a && f(a.p) <= f(q.p) ? a : q), null).i;
const cellOf = (V, x, y, z) => nearest(V, (p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z));
// 第 dim 维从 a 到 b 的那一片，在每一张板上是哪一块 [左, 右, 后, 前, 高]；dim 不写 = 整个
function parts(G, dim, a, b) {
  const k = dim === undefined ? null : dim - G.n, of = (list, key) => (k === key ? [slot(list, a), slot(list, b)] : [0, list.length - 1]);
  const [l0, l1] = of(G.L, -3), [r0, r1] = of(G.R, -2), [c0, c1] = of(G.C, -1);
  return G.L.map((_, l) => l).filter((l) => l >= l0 && l <= l1).map((l) => { const p = G.at(l, r0, c0), q = G.at(l, r1, c1); return [p[0] - G.cw / 2, q[0] + G.cw / 2, p[2] - G.ch / 2, q[2] + G.ch / 2, p[1]]; });
}
// 这一拍里飞到这个张量的块：[从哪个张量, 那边的哪一片, 落在这边的哪一片, 哪条事件?]。切开、拼起来切在哪看事件；相加、相乘是整块飞，从哪来操作里写着（只有形状、没算出数时也飞）
function flights(id, o) {
  const cut = o.events.filter((q) => q.ev === 'moved' && q.to === id).map((q) => { const part = [q.dim, q.range[0], q.range[1] - 1]; return q.ent === q.from ? [q.from, part, [], q] : [q.from, [], part, q]; });
  return [...cut, ...o.beat.filter((q) => (q.op === 'add' || q.op === 'matmul') && q.ent === id).flatMap((q) => q.from.filter((t) => t !== id).map((t) => [t, [], []]))];
}
VIEWS.tensor = {
  make(V) {
    const { e } = V;
    V.h = 0.14;
    slab(V, V.h, '#fffdf8');
    V.cap = V.ops.some((o) => o.op === 'slice' && o.label); V.base = V.h + 0.05;
    V.flip = e.shape.length > 2; // 几层往里越来越高，会挡住后沿：标题写在前沿
    const lines = e.sub ? 1.12 : 0.7;
    V.top = head(V, e.kind || 'tensor', 1.7, V.headZ = V.flip ? V.D / 2 - lines + 0.35 : -V.D / 2 + 0.38);
    V.h = Math.max(...[e.shape, ...V.ops.filter((o) => o.op === 'reshape').map((o) => o.shape)].map((s) => { const G = grid(V, s); return V.base + G.up * (G.L.length - 1) + 0.3; }));
    TENSORS[e.id] = V;
  },
  show(V, x, o) {
    const { K, e } = V, T = K.THREE, s = x.shape, n = s.length, G = V.G = grid(V, s), top = V.base - 0.05;
    const named = e.dims && String(s) === String(e.shape), name = (i) => (named ? e.dims[i] + ' ' : '') + s[i]; // 换过形状，原来各维的名字就不作数了
    // 板子、下标、各维的名字：形状变了才换
    sync(layer(V, 'board'), {
      ['board' + s]: ['', () => {
        const g = new T.Group(), say = (str, size, X, Y, Z, opt) => { const t = text(K, str, size, { ink: C.muted, ...opt }); t.userData.text = undefined; g.add(K.at(t, X, Y, Z)); };
        G.L.forEach((l, a) => {
          const p = G.at(a, 0, 0), x0 = p[0] - G.cw / 2, z0 = p[2] - G.ch / 2, y = p[1];
          if (n > 2) {
            const w = G.w + G.left + 0.1, X = x0 - G.left + w / 2;
            const sheet = K.at(K.box(w, 0.08, G.d + STRIP + 0.06, l === null ? '#eceae2' : '#dfe3e8', 0.1), X, y - 0.09, z0 - STRIP / 2 + G.d / 2);
            sheet.castShadow = !a; // 上面几层不往下投影子：一投，下面那层的数就发暗
            g.add(sheet);
            if (a) for (const sx of [-1, 1]) g.add(K.at(K.box(0.09, y - 0.09 - top, 0.09, '#adb5bd', 0.02, { edges: false }), X + sx * (w / 2 - 0.1), top, z0 - STRIP + 0.08));
            if (l === null) { say('…', 0.7, X, y + 0.012, z0 + G.d / 2); return; }
            say(`${named ? e.dims[0] : '层'} ${l}`, 0.27, x0 - G.left + 0.1, y + 0.012, z0 - STRIP / 2, { ink: C.ink, align: 'l', max: G.left + G.cw * 0.25 });
          }
          G.C.forEach((c, k) => { if (c !== null) say(c, 0.25, G.at(a, 0, k)[0] + (n > 2 && !k ? 0.1 : 0), y + 0.012, n > 2 ? z0 - STRIP / 2 : z0 + G.d + 0.2); });
          if (n > 1) G.R.forEach((r, k) => { if (r !== null) say(r, 0.25, x0 - 0.1, y + 0.012, G.at(a, k, 0)[2], { align: 'r' }); });
        });
        return g;
      }, happened(V, o, 'reshaped').pop()],
    }, o);
    const dz = V.flip ? V.headZ - 0.45 : V.headZ + (e.sub ? 0.42 : 0) + 0.42, gap = 0.4;
    const labs = (n < 2 ? [name(0) + ' →'] : [...(n > 2 ? [name(0) + ' 层'] : []), name(n - 2) + ' ↓', name(n - 1) + ' →']).map((t) => text(K, t, 0.31, { ink: '#495057', align: 'l' }));
    sync(layer(V, 'dims'), Object.fromEntries(labs.map((t, i) => ['dim' + i, [String(s) + i, () => K.at(t, -V.W / 2 + 0.25 + labs.slice(0, i).reduce((a, q) => a + q.userData.w + gap, 0), top + 0.012, dz)]])), o);
    sync(layer(V, 'shape'), { shape: [String(s), () => K.at(corner(V, s.join(' × '), 0.36, '#495057'), V.W / 2 - 0.2, top + 0.012, V.headZ)] }, o);
    // 飞过来的块落地了，数才出来
    const come = o.play ? flights(e.id, o) : [], step = Math.min(250, 1200 / Math.max(1, come.length)), late = come.length ? 850 + step * (come.length - 1) : waits(o);
    for (const [i, [from, a, b, ev]] of come.entries()) { // 几块按先后动身
      const A = TENSORS[from], hull = (v, q) => { const P = parts(v.G, ...q), at = v.group.position, f = P[0], l = P[P.length - 1]; return [(f[0] + l[1]) / 2 + at.x, (f[4] + l[4]) / 2 + 0.25, (l[2] + f[3]) / 2 + at.z, l[1] - f[0], l[4] - f[4] + 0.2, f[3] - l[2]]; };
      const p = hull(A, a), q = hull(V, b), g = K.solid(new T.BoxGeometry(1, 1, 1), C.c1, { opacity: 0.55 }), lift = 0.6 + 0.12 * Math.hypot(q[0] - p[0], q[2] - p[2]), me = V.group.position;
      g.visible = false; V.dyn.add(g);
      o.play(1000, (k) => {
        g.visible = true;
        const m = p.map((v, i) => v + (q[i] - v) * k);
        g.position.set(m[0] - me.x, m[1] + lift * Math.sin(Math.PI * k), m[2] - me.z); g.scale.set(m[3], m[4], m[5]);
        g.userData.fade = k < 0.85 ? 1 : (1 - k) / 0.15;
        if (k === 1) drop(K, g);
      }, step * i, ev);
    }
    // 格子
    const all = cellsIn(G), nums = Object.values(x.vals), lo = Math.min(...nums), hi = Math.max(...nums), seen = all.filter((q) => !q.gap && x.vals[q.i] !== undefined).map((q) => num3(x.vals[q.i]));
    const size = Math.min(0.5, G.ch * 0.62, (G.cw - 0.14) / (Math.max(0.6, ...seen.map((t) => em(t))) / 0.88)), want = {}, sum = happened(V, o, 'computed').pop();
    all.forEach(({ i, gap: hole, p }, k) => {
      const v = hole ? undefined : x.vals[i], part = hi > lo ? (v - lo) / (hi - lo) : 0.5, has = v !== undefined, h = has ? CELL + (e.heat ? HOT * part * Math.min(1, G.ch) : 0) : 0.03;
      const paint = !has ? (hole ? '#eceae2' : '#f4f5f6') : e.heat ? mix('#fff7ea', C.c1, 0.8 * part) : '#dbe7f7';
      want['cell' + (hole ? '~' + k : i)] = [[s, has && num3(v), h.toFixed(4), paint, size.toFixed(3)].join('|'), () => {
        const g = new T.Group();
        const tile = K.box(G.cw - 0.06, h, G.ch - 0.06, paint, 0.05, { edges: has });
        tile.castShadow = p[1] === V.base;
        g.add(tile);
        if (has) g.add(K.at(text(K, num3(v), size), 0, h + 0.012, 0));
        if (hole) { const t = text(K, '…', 0.36, { ink: C.muted }); t.userData.text = undefined; g.add(K.at(t, 0, h + 0.012, 0)); }
        Object.assign(g.userData, { has, hole, h });
        return K.at(g, ...p);
      }, sum];
    });
    swap(layer(V, 'cells'), want, o, late, 400);
    // 框出来的一片：每一层上各一圈
    const S = layer(V, 'slices'), keep = new Set(), caps = Object.entries(x.slices).filter(([, q]) => q.label);
    for (const [id, q] of Object.entries(x.slices)) parts(G, q.dim, q.from, q.to).forEach((to, k) => {
      const key = `slice:${k}:${id}`, tall = 0.2;
      keep.add(key);
      const g = slide(S, key, to, o, () => {
        const obj = new T.Group();
        for (let i = 0; i < 4; i++) { const b = K.solid(new T.BoxGeometry(1, tall, 1), col(q.color), { edges: false }); b.position.y = tall / 2; obj.add(b); }
        return obj;
      }, (obj, [a, b, z0, z1, y]) => {
        [[(a + b) / 2, z0, b - a + 0.08, 0.08], [(a + b) / 2, z1, b - a + 0.08, 0.08], [a, (z0 + z1) / 2, 0.08, z1 - z0], [b, (z0 + z1) / 2, 0.08, z1 - z0]].forEach(([X, Z, w, d], i) => { obj.children[i].position.x = X; obj.children[i].position.z = Z; obj.children[i].scale.set(w, 1, d); });
        obj.position.y = y;
      }, [to[0], to[0] + 0.01, ...to.slice(2)]);
      g.userData.dim = q.dim;
    });
    retire(S, 'slice:', keep, o);
    const lab = caps.map(([, q]) => text(K, q.label, 0.33, { ink: mix(col(q.color), '#000000', 0.2), align: 'l' }));
    sync(layer(V, 'caps'), Object.fromEntries(caps.map(([id, q], i) => ['cap:' + id, [q.label + q.color + i, () => K.at(lab[i], -V.W / 2 + G.left + lab.slice(0, i).reduce((a, t) => a + t.userData.w + 0.4, 0), top + 0.012, V.flip ? V.headZ - 0.87 : V.D / 2 - 0.25)]])), o);
  },
  read(V) {
    const cells = {}, tall = {}, slices = {}, say = {};
    let drawn = 0;
    for (const g of layer(V, 'cells').dyn.children) {
      drawn++;
      if (!g.userData.has) continue;
      const i = cellOf(V, g.position.x, g.position.y, g.position.z);
      cells[i] = i in cells ? cells[i] + '|' + texts(g).join('') : texts(g).join('');
      if (V.e.heat) tall[i] = +((g.userData.h - CELL) / HOT / Math.min(1, V.G.ch) + 1e-9).toFixed(2);
    }
    for (const g of layer(V, 'caps').dyn.children) say[g.userData.key.slice(4)] = texts(g).join('');
    for (const g of keyed(layer(V, 'slices'), 'slice:')) { // 从框的两个角反查圈住了哪几格
      const id = g.userData.key.split(':').slice(2).join(':'), [a, b, z0, z1, y] = g.userData.q, d = g.userData.dim;
      const p = cellOf(V, a + 0.05, y, z0 + 0.05)[d], q = cellOf(V, b - 0.05, y, z1 - 0.05)[d], was = slices[id];
      slices[id] = [d, was ? was[1] : p, q, say[id] || ''];
    }
    return { shape: shownIn(V, 'shape').join('|'), dims: layer(V, 'dims').dyn.children.flatMap(texts), cells, drawn, slices, ...(V.e.heat ? { tall } : {}) };
  },
  // 落在格子的右上角，不压着数；几层隔得开，靠这个点反查得回来
  spot(V, at) { if (at === undefined) return [0, V.h, 0]; const G = V.G, i = [0, 0, ...at].slice(-3), p = G.at(G.n > 2 ? slot(G.L, i[0]) : 0, slot(G.R, i[1]), slot(G.C, i[2])); return [p[0] + G.cw * 0.32, p[1] + 0.16, p[2] - G.ch * 0.3]; },
  box(V, at) { const G = V.G, i = [0, 0, ...at].slice(-3), p = G.at(G.n > 2 ? slot(G.L, i[0]) : 0, slot(G.R, i[1]), slot(G.C, i[2])); return { x: p[0], z: p[2], w: G.cw, d: G.ch, y: p[1] + 0.12, dot: [G.cw * 0.32, -G.ch * 0.3] }; }, // dot：从中心挪到落点那里，find 才分得清是哪一层
  find: (V, x, z) => nearest(V, (p) => Math.hypot(p[0] + V.G.cw * 0.32 - x, p[2] - V.G.ch * 0.3 - z)),
};

// ───────────── dist：一排立着的柱子 ─────────────
const HUE = ['c2', 'c1', 'c3', 'c4', 'c6', 'c5'];
// 柱子全程用同一把尺（看整个场景里这个实体的所有状态），不然“都除以 0.5”在画面上什么也没变
const spanOf = (V, prob) => {
  const v = V.walk.filter((x) => x.prob === prob).flatMap((x) => x.bars.map((q) => q.v));
  return [prob ? 0 : Math.min(0, ...v), Math.max(1e-6, ...v)];
};
VIEWS.dist = {
  make(V) {
    const { K, e, W, D } = V, n = e.items.length;
    V.h = 0.14; V.nth = 0; // 第几次抽：又抽中同一个，绿牌子也重新换一次
    slab(V, V.h, '#fffdf8');
    const top = -D / 2 + head(V, e.kind || 'distribution', 2);
    V.belt = V.ops.some((o) => o.op === 'pick' && o.u !== undefined);
    V.lying = n > 8; V.span = { false: spanOf(V, false), true: spanOf(V, true) };
    const low = D / 2 - (V.belt ? 1.4 : 0.1);
    V.zs = D / 2 - 0.42;
    if (V.lying) { // 根数多：横着躺，一根一行
      const st = (low - top - 0.15) / n, lw = Math.min(W * 0.3, Math.max(...e.items.map((q) => em(q.label))) * 0.4 + 0.1);
      V.bw = Math.min(0.6, st * 0.72); V.len = W - lw - 1.75; V.from = -W / 2 + 0.3 + lw;
      V.line = (i) => top + 0.15 + st * (i + 0.5); V.fit = Math.min(0.36, st * 0.75);
    } else {
      const st = (W - 0.5) / n, zb = low - 0.55 - 0.2; // 柱子做薄：顶面太深，矮柱子看着就比值高
      V.bw = Math.min(1.1, st * 0.66); V.deep = Math.min(0.3, V.bw); V.zb = zb; V.zl = low - 0.3; V.st = st;
      V.len = Math.max(0.6, (zb - V.deep / 2 - top - 0.5) / RISE); V.from = V.h;
      V.line = (i) => -W / 2 + 0.25 + st * (i + 0.5); V.fit = Math.min(0.4, (st - 0.14) / (Math.max(...e.items.map((q) => em(q.label))) / 0.88));
    }
    V.at = (v, prob) => { const [lo, hi] = V.span[prob]; return V.from + V.len * clamp((v - lo) / (hi - lo), 0, 1); };
    V.hue = Object.fromEntries(e.items.map((q, i) => [q.id, col(HUE[i % 6])]));
    if (V.belt) put(V, K.box(W - 0.4, 0.05, 0.62, '#eceae2', 0.05, { edges: false }), 0, V.h, V.zs);
  },
  show(V, x, o) {
    const { K, W } = V, T = K.THREE, zero = V.at(0, x.prob), pick = x.pick, soon = delayed(o, waits(o)), cuts = happened(V, o, 'cut'), whole = happened(V, o, 'normalized').pop(), text3 = (q) => (x.prob ? pct(q.v) : num3(q.v));
    sync(layer(V, 'unit'), { unit: [String(x.prob), () => corner(V, x.prob ? '概率 %' : '分数' + (V.e.unit ? `（${V.e.unit}）` : ''), 0.32, C.muted)] }, o);
    slide(V, 'zero', [zero], o, () => K.solid(new T.BoxGeometry(V.lying ? 0.05 : W - 0.4, 0.05, V.lying ? V.line(x.bars.length - 1) - V.line(0) + V.bw : 0.05), '#868e96', { edges: false }), (g, [a]) => (V.lying ? g.position.set(a, V.h + 0.03, (V.line(0) + V.line(x.bars.length - 1)) / 2) : g.position.set(0, a + 0.02, V.zb + V.deep / 2 + 0.05)));
    // 一个也没去掉的那一刀：一片薄板从头扫到尾，谁也没碰倒。后面的事等它扫完
    const swept = cuts.filter((q) => !q.dropped.length), at = (q) => 800 * swept.filter((v) => cuts.indexOf(v) < cuts.indexOf(q)).length, n = x.bars.length, edge = [V.line(0) - V.bw * 0.8, V.line(n - 1) + V.bw * 0.8];
    for (const q of swept) passing(V, soon, V.lying ? K.box(V.len + 0.2, 0.5, 0.16, C.c5, 0.02, { edges: false, opacity: 0.6 }) : K.box(0.16, V.len + 0.3, V.deep + 0.7, C.c5, 0.02, { edges: false, opacity: 0.6 }), 800, (g, k) => { const s = edge[0] + (edge[1] - edge[0]) * k; if (V.lying) g.position.set(V.from + V.len / 2, V.h, s); else g.position.set(s, V.h, V.zb); g.userData.fade = Math.min(1, 8 * k, 8 - 8 * k); }, at(q), q);
    x.bars.forEach((q, i) => {
      const a = V.at(q.v, x.prob), to = q.cut ? [zero, zero + 0.1] : [zero, a], hue = q.cut ? '#b4bac2' : V.hue[q.id];
      const g = slide(V, 'bar:' + q.id, to, as(delayed(soon, cuts.length ? at(cuts[cuts.length - 1]) : 0), q.cut ? cuts.find((v) => v.dropped.includes(q.id)) : whole), () => { const obj = new T.Group(); obj.add(new T.Group(), new T.Group()); return obj; }, (obj, [z, b]) => {
        const lo = Math.min(z, b), len = Math.max(0.03, Math.abs(b - z)), [bar, val] = obj.children;
        if (V.lying) { obj.position.set(0, V.h, V.line(i)); bar.position.set(lo + len / 2, 0.16, 0); bar.scale.set(len, 0.32, V.bw); val.position.set(lo + len + 0.1, 0.2, 0); }
        else { obj.position.set(V.line(i), 0, V.zb); bar.position.set(0, lo + len / 2, 0); bar.scale.set(V.bw, len, V.deep); val.position.set(0, lo + len + 0.32, -V.deep / 2); }
      });
      const s = text3(q), sig = s + hue, [bar, val] = g.children;
      if (g.userData.shown === sig) return;
      Object.assign(g.userData, { shown: sig, cut: q.cut });
      for (const h of [bar, val]) for (const ch of [...h.children]) drop(K, ch);
      bar.add(K.solid(new T.BoxGeometry(1, 1, 1), q.cut ? hue : mix(hue, '#ffffff', 0.25)));
      val.add(stand(K, text(K, s, V.lying ? V.fit : 0.44, { ink: q.cut ? C.muted : C.ink, align: V.lying ? 'l' : 'c', max: V.lying ? 1.2 : V.st - 0.08 })));
    });
    // 名字；挑中的那根：名字换成绿牌子，脚下一圈绿边
    const name = (pick, o, drawn, ev) => swap(layer(V, 'names'), Object.fromEntries(x.bars.map((q, i) => { const got = !!pick && pick.id === q.id; return ['name:' + q.id, [`${got && V.nth}${q.cut}${zero}`, () => {
      const g = new T.Group(), t = text(K, q.label, V.fit, { ink: got ? '#ffffff' : q.cut ? C.muted : C.ink, max: V.lying ? V.from + W / 2 - 0.4 : V.st });
      const w = t.userData.w + 0.16, d = V.lying ? V.bw : 0.52;
      if (got) {
        g.add(K.box(w, 0.1, d, C.c6, 0.1));
        const ring = V.lying ? K.box(V.at(q.v, x.prob) - V.from + 0.1, 0.05, V.bw + 0.12, C.c6, 0.04, { edges: false }) : K.box(V.bw + 0.26, 0.09, V.deep + 0.26, C.c6, 0.08, { edges: false });
        g.add(V.lying ? K.at(ring, (V.at(q.v, x.prob) - V.from) / 2 + w / 2 + 0.1, 0, 0) : K.at(ring, 0, zero - V.h, V.zb - V.zl));
      }
      g.add(K.at(t, 0, got ? 0.112 : 0.012, 0));
      g.userData.got = got;
      return V.lying ? K.at(g, V.from - 0.1 - w / 2, V.h, V.line(i)) : K.at(g, V.line(i), V.h, V.zl);
    }, got ? ev : undefined]]; })), o, drawn);
    // 一拍里抽了几次就演几次；按 u 抽的，先看 u 落在哪，再亮抽中的
    const E = happened(V, o, 'picked'), span = (q) => (q.how === 'u' ? 1500 : 500), p = pace(o, E.reduce((a, q) => a + span(q), 0));
    let t = cuts.length ? at(cuts[cuts.length - 1]) + waits(o) : 0;
    for (const [i, q] of E.entries()) {
      const pick = i === E.length - 1 ? x.pick : { id: q.id, u: o.beat[q.op].u ?? null };
      later(p, t, () => { const drawn = q.how === 'u'; V.nth++; name(pick, p, drawn ? 1150 : 0, drawn ? undefined : q); if (V.belt) pinTo(pick, p, drawn, q); });
      t += span(q);
    }
    if (!E.length) { name(pick, o, 0); if (V.belt) pinTo(pick, o, false); }
    if (!V.belt) return;
    // 累加的带子：留下的几段首尾相接，一共 100%
    const B = layer(V, 'belt'), keep = new Set(), long = W - 0.4;
    let sum = 0;
    if (x.prob) for (const q of x.bars) if (!q.cut) {
      const key = 'seg:' + q.id, w = long * q.v, to = [-long / 2 + long * sum, w];
      keep.add(key); sum += q.v;
      const g = slide(B, key, to, o, () => { const obj = new T.Group(); obj.add(K.solid(new T.BoxGeometry(1, 0.16, 0.56), mix(V.hue[q.id], '#ffffff', 0.45))); return obj; }, (obj, [a, l]) => { obj.position.set(a + l / 2, V.h + 0.1, V.zs); obj.children[0].scale.x = Math.max(0.01, l); }, [to[0], 0.01]);
      if (g.children[1]) drop(K, g.children[1]);
      if (w >= em(q.label) * 0.36 + 0.1) { const t = text(K, q.label, 0.32); t.userData.text = undefined; g.add(K.at(t, 0, 0.092, 0)); }
    }
    retire(B, 'seg:', keep, o);
    function pinTo(pick, o, drawn, ev) {
      const u = pick && pick.u != null ? pick.u : null, P = layer(V, 'pin'), key = 'u:' + u, far = V.W - 0.4;
      retire(P, 'u:', new Set([key]), o);
      if (u === null) return;
      slide(P, key, [-far / 2 + far * u], as(drawn ? { ...o, play: (t, f, d, e) => o.play(1000, f, d, e) } : o, ev), () => {
        const g = new T.Group(), tip = new T.ConeGeometry(0.15, 0.36, 16);
        tip.rotateX(Math.PI);
        g.add(K.at(K.solid(tip, C.c5, { edges: false }), 0, 0.42, 0), K.at(K.box(0.04, 0.3, 0.6, C.c5, 0.01, { edges: false }), 0, 0, 0));
        const s = text(K, 'u = ' + num3(u), 0.38, { ink: C.c5, align: u > 0.75 ? 'r' : 'l' });
        g.add(K.at(stand(K, s), u > 0.75 ? -0.25 : 0.25, 0.48, -0.32));
        return g;
      }, (g, [a]) => g.position.set(a, V.h + 0.02, V.zs), [-far / 2]);
    }
  },
  read(V) {
    const long = V.W - 0.4, names = Object.fromEntries(keyed(layer(V, 'names'), 'name:').map((g) => [g.userData.key.slice(5), g])), zero = V.dyn.children.find((c) => c.userData.key === 'zero');
    const base = V.lying ? zero.position.x : zero.position.y - 0.02;
    const len = (g) => { const b = g.children[0], c = V.lying ? b.position.x : b.position.y, l = V.lying ? b.scale.x : b.scale.y; return l <= 0.03 ? 0 : c > base ? l : -l; };
    const bars = keyed(V, 'bar:').sort((a, b) => (V.lying ? a.position.z - b.position.z : a.position.x - b.position.x)), most = Math.max(1e-9, ...bars.filter((g) => !g.userData.cut).map((g) => Math.abs(len(g))));
    const out = {
      unit: shownIn(V, 'unit').join('|'),
      bars: bars.map((g) => { const id = g.userData.key.slice(4); return [id, texts(names[id]).join(''), texts(g).join(''), g.userData.cut ? '切掉' : Math.round(len(g) / most * 20)]; }),
      got: Object.keys(names).filter((id) => names[id].userData.got),
    };
    if (V.belt) {
      const pin = keyed(layer(V, 'pin'), 'u:')[0];
      out.belt = keyed(layer(V, 'belt'), 'seg:').sort((a, b) => a.position.x - b.position.x).map((g) => [g.userData.key.slice(4), +(g.userData.q[1] / long + 1e-9).toFixed(3)]);
      out.u = pin ? [+((pin.position.x + long / 2) / long + 1e-9).toFixed(3), texts(pin).join('')] : null;
    }
    return out;
  },
};

// ───────────── buckets：一把尺，数值落在尺上，拱一道弧到它归的那一档 ─────────────
VIEWS.buckets = {
  make(V) {
    const { K, e, W, D } = V, M = e.marks, st = (W - 1) / M.length;
    V.h = 0.14;
    slab(V, V.h, '#fffdf8');
    const top = -D / 2 + head(V, (e.kind || 'buckets') + (e.mode === 'down' ? ' · 往下落' : ' · 往上凑'), e.maxRatio === undefined ? 0 : 1.6);
    if (e.maxRatio !== undefined) V.group.add(corner(V, `最多 ${e.maxRatio} 倍`, 0.3, C.muted));
    let n = 0, most = 1;
    for (const o of V.ops) { if (o.op === 'land') n++; if (o.op === 'remove') n--; most = Math.max(most, n); }
    // 档位均匀排开；落在两档之间的按比例站
    V.at = (v) => { const i = M.findIndex((m) => m >= v), x = -W / 2 + 0.5; if (i === 0 && v < M[0]) return x; if (i < 0) return W / 2 - 0.5; return x + st * (i + 0.5 - (i ? (M[i] - v) / (M[i] - M[i - 1]) : 0)); };
    V.val = (x) => { const k = (x + W / 2 - 0.5) / st - 0.5, i = clamp(Math.floor(k + 1e-6), 0, M.length - 1); return k < -0.01 ? '更小' : k > M.length - 0.99 ? '更大' : +(M[i] + ((M[i + 1] ?? M[i]) - M[i]) * (k - i)).toFixed(3); };
    V.zr = D / 2 - 0.72 - 0.42 * most;
    V.step = clamp(((V.zr - top - 0.1) / RISE - 0.8) / most, 0.35, 0.9);
    V.hue = {};
    V.ops.filter((o) => o.op === 'land').forEach((o) => { V.hue[o.id] ??= col(['c1', 'c2', 'c3', 'c4'][Object.keys(V.hue).length % 4]); });
    put(V, K.box(W - 0.5, 0.16, 0.36, '#e3c88f', 0.05), 0, V.h, V.zr);
    V.y = V.h + 0.16;
  },
  show(V, x, o) {
    const { K, e, W } = V, T = K.THREE, unit = e.unit ? ' ' + e.unit : '', E = happened(V, o, 'landed', 'rejected').filter((q) => x.drops.some((d) => d.id === q.id));
    const pose = (drops, o, ev) => { // ev：刚落下的那个
      const late = ev ? 700 + waits(o) : 0, soon = delayed(o, waits(o)), got = drops.filter((q) => q.ok).map((q) => q.mark);
      swap(layer(V, 'ticks'), Object.fromEntries(e.marks.map((m) => ['tick:' + m, [String(got.includes(m)), () => { // 用上的那一档：绿牌子
        const g = new T.Group(), on_ = got.includes(m);
        g.add(K.at(K.box(0.07, on_ ? 0.16 : 0.06, 0.36, on_ ? C.c6 : '#495057', 0.01, { edges: false }), 0, 0.16, 0));
        const t = text(K, m, 0.38, { ink: on_ ? '#ffffff' : C.ink });
        if (on_) g.add(K.at(K.box(t.userData.w + 0.24, 0.06, 0.46, C.c6, 0.1, { edges: false }), 0, 0, 0.45));
        g.add(K.at(t, 0, 0.072, 0.45));
        g.userData.got = on_;
        return K.at(g, V.at(m), V.h, V.zr);
      }]])), o, late);
      sync(layer(V, 'drops'), Object.fromEntries(drops.map((q, i) => ['drop:' + q.id, [JSON.stringify([i, q]), () => {
        const g = new T.Group(), c = q.ok ? V.hue[q.id] : C.c5, a = V.at(q.v), b = q.mark === null ? null : V.at(q.mark), H = 0.3 + V.step * (i + 1), near = e.marks.some((m) => Math.abs(V.at(m) - a) < 0.3), row = V.zr + 0.92 + 0.42 * i;
        const place = (t, X, y, z, up) => { const w = t.userData.w / 2 + 0.1; g.add(K.at(up ? stand(K, t) : t, clamp(X, -W / 2 + w, W / 2 - w), y, z)); };
        g.add(K.at(K.solid(new T.SphereGeometry(0.17, 20, 14), c, { edges: false }), a, V.y + 0.15, V.zr));
        const s0 = V.zr + (near ? 0.7 : 0.18), s1 = row - 0.2; // 牵到前面名字上的一根线；正好在刻度边上的从刻度的数下面起，不划过那个数
        if (s1 > s0) g.add(K.at(K.box(0.05, 0.03, s1 - s0, c, 0.01, { edges: false }), a, V.h, (s0 + s1) / 2));
        if (b === null || b === a) g.add(K.at(K.box(0.04, H - 0.1, 0.04, c, 0.01, { edges: false }), a, V.y + 0.2, V.zr));
        if (b !== null && b !== a) {
          const curve = new T.QuadraticBezierCurve3(new T.Vector3(a, V.y + 0.2, V.zr), new T.Vector3((a + b) / 2, V.y + 2 * H - 0.2, V.zr), new T.Vector3(b, V.y + 0.08, V.zr));
          const tip = new T.ConeGeometry(0.13, 0.32, 14); tip.translate(0, -0.16, 0);
          const cone = K.solid(tip, c, { edges: false }); cone.position.copy(curve.getPoint(1)); cone.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), curve.getTangent(1));
          g.add(K.solid(new T.TubeGeometry(curve, 30, 0.045, 8), c, { edges: false }), cone);
          g.userData.curve = curve;
        }
        const pad = num3(Math.abs((q.mark ?? 0) - q.v)), says = q.mark === null ? '没有合适的档' : +pad === 0 ? '正好' : e.mode === 'down' ? `多出 ${pad}${unit}` : `补 ${pad}${unit}`;
        place(text(K, q.label ?? q.v + unit, 0.34, { ink: mix(c, '#000000', 0.2), max: W - 0.4 }), a, V.h + 0.02, row);
        place(text(K, q.mark !== null && !q.ok ? `要${says}，补得太多，不用这一档` : says, 0.36, { ink: q.ok ? C.ink : C.c5, max: W - 0.4 }), b === null ? a : (a + b) / 2, V.y + H + 0.28, V.zr, true);
        Object.assign(g.userData, { red: !q.ok, x: a, end: b === null ? null : b });
        return g;
      }, ev && ev.id === q.id ? ev : undefined]])), soon);
      const g = ev && keyed(layer(V, 'drops'), 'drop:').find((d) => !d.userData.leaving && d.userData.key === 'drop:' + ev.id);
      if (g && g.userData.curve) { // 一颗珠子顺着弧滚到那一档；补得太多的滚到了又退回来
        const ok = ev.ev === 'landed', m = K.solid(new T.SphereGeometry(0.14, 16, 12), ok ? C.c6 : C.c5, { edges: false });
        m.visible = false; V.dyn.add(m);
        soon.play(ok ? 800 : 1200, (k) => { m.visible = true; m.position.copy(g.userData.curve.getPoint(ok ? k : k < 0.6 ? k / 0.6 : (1 - k) / 0.4)); if (k === 1) drop(K, m); }, 250);
      }
    };
    const p = pace(o, 1450 * E.length); // 一拍里来了几个就一个一个落
    E.forEach((q, i) => later(p, 1450 * i, () => pose(x.drops.filter((d) => !E.slice(i + 1).some((v) => v.id === d.id)), p, q)));
    if (!E.length) pose(x.drops, o);
  },
  read(V) {
    const T = keyed(layer(V, 'ticks'), 'tick:'), name = (g) => texts(g).join('');
    return {
      marks: [...T].sort((a, b) => a.position.x - b.position.x).map(name), got: T.filter((g) => g.userData.got).map(name),
      drops: Object.fromEntries(keyed(layer(V, 'drops'), 'drop:').map((g) => {
        const { end, red, x } = g.userData, to = g.userData.curve ? g.userData.curve.getPoint(1).x : end;
        return [g.userData.key.slice(5), [V.val(x), to === null ? null : name(T.find((t) => Math.abs(t.position.x - to) < 0.01)), red, ...texts(g)]];
      })),
    };
  },
};

// ───────────── graph：分层排好的节点和箭头 ─────────────
// 排法照 2D 的 graphWalk / graphLayers（层数在状态里）/ gGeom / edgePath：同一层按声明的先后，跨层的边走自己的一道，回边从外侧绕。单位是 2D 的像素
const GH = 36, LANE = 14;
function layout(V, x) {
  const { e } = V, lr = (e.dir || 'LR') === 'LR', ids = x.nodes.map((n) => n.id), B = {}, E = [], isBack = (q) => x.layer[q.to] <= x.layer[q.from];
  if (!ids.length) return { lr, B, E };
  const N = Math.max(...Object.values(x.layer)) + 1, backs = x.edges.filter(isBack), room = backs.length ? 18 : 0, top = V.top * U;
  const U0 = (lr ? 14 : top) + room, U1 = (lr ? e.w - 14 : e.h - 14) - room, V0 = lr ? top : 10, V1 = (lr ? e.h : e.w) - 8 - 10 * backs.length;
  const rows = Array.from({ length: N }, (_, k) => [...ids.filter((i) => x.layer[i] === k), ...x.edges.filter((q) => x.layer[q.from] < k && k < x.layer[q.to])]), isId = (q) => typeof q === 'string';
  const most = Math.max(...rows.map((r) => r.filter(isId).length)), lanes = Math.max(...rows.map((r) => r.filter((q) => !isId(q)).length * LANE));
  const nw = clamp(V.want, 48, lr ? (U1 - U0 - 34 * (N - 1)) / N : Math.min(150, (V1 - V0 - lanes) / most - 18)), nu = lr ? nw : GH, nv = lr ? GH : nw;
  const gap = N > 1 ? Math.min(lr ? 110 : 64, (U1 - U0 - N * nu) / (N - 1)) : 0, u0 = (U0 + U1 - N * nu - (N - 1) * gap) / 2, lane = new Map(), at = (u, v) => (lr ? [u / U - V.W / 2, v / U - V.D / 2] : [v / U - V.W / 2, u / U - V.D / 2]);
  rows.forEach((r, k) => {
    const n = r.filter(isId).length, gv = Math.min(34, (V1 - V0 - (r.length - n) * LANE) / n - nv), u = u0 + k * (nu + gap);
    let v = (V0 + V1 - n * (nv + gv) - (r.length - n) * LANE) / 2;
    for (const q of r) if (isId(q)) { const mid = v + gv / 2 + nv / 2, [X, Z] = at(u + nu / 2, mid); B[q] = { x: X, z: Z, w: nw / U, d: GH / U, u, v: mid }; v += nv + gv; } else { lane.set(q, [...(lane.get(q) || []), [u, v + LANE / 2], [u + nu, v + LANE / 2]]); v += LANE; }
  });
  for (const q of x.edges) {
    const a = B[q.from], b = B[q.to], i = backs.indexOf(q), end = [b.u - 1, b.v];
    let P;
    if (i < 0) P = [[a.u + nu, a.v], ...(lane.get(q) || []), end];
    else { const low = V1 + 4 + 10 * i, r = a.u + nu + 9 + (5 * i) % 20, l = b.u - 14 - (5 * i) % 20; P = [[a.u + nu, a.v + 8], [r, a.v + 8], [r, low], [l, low], [l, b.v], end]; } // 出去，绕到最外面，再从前头进来
    E.push({ q, back: i >= 0, p: P.map((p) => at(...p)) });
  }
  return { lr, B, E };
}
function edgeCurve(T, { p, back }, lr, y) {
  const P = p.map(([x, z]) => new T.Vector3(x, y, z)), c = new T.CurvePath();
  if (back) { // 直着走，拐角抹圆
    let from = P[0];
    for (let i = 1; i < P.length; i++) {
      const b = P[i], n = P[i + 1];
      if (!n) { c.add(new T.LineCurve3(from, b)); break; }
      const near = (q) => b.clone().lerp(q, Math.min(0.15 / (b.distanceTo(q) || 1), 0.5)), s = near(P[i - 1]), t = near(n);
      c.add(new T.LineCurve3(from, s)); c.add(new T.QuadraticBezierCurve3(s, b, t)); from = t;
    }
  } else for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], m = lr ? (a.x + b.x) / 2 : (a.z + b.z) / 2; // 层和层之间拐弯，路过一层时顺着那一道直走
    c.add(i % 2 ? new T.CubicBezierCurve3(a, lr ? new T.Vector3(m, y, a.z) : new T.Vector3(a.x, y, m), lr ? new T.Vector3(m, y, b.z) : new T.Vector3(b.x, y, m), b) : new T.LineCurve3(a, b));
  }
  return c;
}
VIEWS.graph = {
  make(V) {
    const { e } = V, finds = V.ops.some((o) => o.op === 'find');
    V.h = 0.14; V.nodes = {};
    slab(V, V.h, '#fffdf8');
    V.top = head(V, e.kind || 'graph', finds ? 3 : 0);
    V.legZ = -V.D / 2 + V.top + 0.17;
    if (V.ops.some((o) => o.op === 'mark' && o.label)) V.top += 0.42;
    V.want = Math.max(48, ...[...e.nodes, ...V.ops.filter((o) => o.op === 'node').map((o) => o.set || o)].map((n) => Math.max(em(n.label || '') * 18, em(n.note || '') * 13))) + 18;
  },
  show(V, x, o) {
    const { K } = V, T = K.THREE, L = layout(V, x), been = Object.fromEntries(x.visited.map((q) => [q.id, q.n])), cyc = (x.found && x.found.cycle) || [], keep = new Set();
    // 哪些节点因为什么变：走到的、排出的、在环上的按先后一个个亮起来（抬一下）；操作点名改的马上抬；次序和结论作废的只是换掉
    const lift = {}, why = {}, E = happened(V, o, 'visited', 'sorted', 'cycle'), named = E.flatMap((q) => (q.ev === 'visited' ? [q.id] : q.ev === 'sorted' ? q.order : q.ids || []).map((id) => [id, q])), each = Math.min(260, 1500 / Math.max(1, named.length));
    named.forEach(([id, q], i) => { lift[id] ??= each * i; why[id] ??= q; });
    for (const q of o.beat) if (q.ent === V.e.id) for (const id of q.op === 'mark' ? q.ids || [] : q.op === 'node' ? [q.id] : []) lift[id] ??= 0;
    const done = named.length > 1 ? each * named.length : 0, told = new Set(), turn = (q) => { const n = named.filter(([, v]) => E.indexOf(v) < E.indexOf(q)).length; return n === named.length ? done : each * n; }; // turn：这件事从什么时候开始
    V.nodes = L.B;
    const inCycle = (q) => cyc.some((a, i) => q.from === a && q.to === cyc[(i + 1) % cyc.length]);
    swap(layer(V, 'edges'), Object.fromEntries(L.E.map(({ q, back, p }) => {
      const kind = inCycle(q) ? 'loop' : q.from in been && q.to in been ? 'been' : '';
      return [`edge:${q.from}>${q.to}`, [JSON.stringify([p, kind, q.label]), () => {
        const g = new T.Group(), c = kind === 'loop' ? C.c5 : kind === 'been' ? '#343a40' : back ? C.c3 : '#9aa2ad', r = kind ? 0.06 : 0.045, curve = edgeCurve(T, { p, back }, L.lr, V.h + 0.12);
        const tip = new T.ConeGeometry(0.15, 0.34, 14); tip.translate(0, -0.17, 0);
        const cone = K.solid(tip, c, { edges: false }), end = p[p.length - 1], pre = p[p.length - 2], dir = L.lr ? [Math.sign(end[0] - pre[0]) || 1, 0] : [0, Math.sign(end[1] - pre[1]) || 1];
        cone.position.set(end[0], V.h + 0.12, end[1]); cone.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(dir[0], 0, dir[1]));
        g.add(K.solid(new T.TubeGeometry(curve, 48, r, 8), c, { edges: false }), cone);
        if (q.label) { const i = back ? 2 : 0, m = [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2], flat = L.lr || back; g.add(K.at(text(K, q.label, 0.31, { ink: mix(c, '#000000', 0.3), align: flat ? 'c' : 'l' }), m[0] + (flat ? 0 : 0.15), V.h + 0.3, m[1] - (flat ? 0.22 : 0))); }
        const a = curve.getPoint(0), b = curve.getPoint(1);
        Object.assign(g.userData, { ends: [[a.x, a.z], [b.x, b.z]], loop: kind === 'loop' });
        return g;
      }]];
    })), o, done, 400);
    for (const n of x.nodes) {
      const b = L.B[n.id], key = 'node:' + n.id, m = x.marks[n.id], walked = n.id in been, hot = cyc.includes(n.id), i = x.order ? x.order.indexOf(n.id) + 1 : 0;
      keep.add(key);
      const g = slide(V, key, [b.x, b.z], as(o, happened(V, o, 'relayered').filter((q) => n.id in q.layers)), () => new T.Group(), (obj, q) => obj.position.set(q[0], V.h, q[1]));
      const c = m ? col(m.color) : n.color ? col(n.color) : null, h = b.h = walked ? 0.42 : 0.18, sig = JSON.stringify([n, m, been[n.id], hot, i, b.w]); // 走过的变厚、变实
      if (g.userData.shown === sig) continue;
      g.userData.shown = sig;
      if (g.userData.card) told.add(why[n.id]);
      later(o, g.userData.card ? lift[n.id] || 0 : 0, () => {
        const old = g.userData.card;
        if (old) drop(K, old);
        const card = new T.Group(), fill = c ? mix(c, '#ffffff', m || walked ? 0.45 : 0.75) : walked ? '#a9c8ee' : '#f1f3f5', parts = {}, w = b.w, d = b.d;
        if (hot) card.add(K.box(w + 0.2, 0.1, d + 0.2, C.c5, 0.24, { edges: false }));
        card.add(K.box(w, h, d, fill, 0.2));
        const say = (k, s, size, X, Z, opt) => card.add(parts[k] = K.at(text(K, s, size, opt), X, h + 0.012, Z));
        say('label', n.label, 0.4, 0, n.note ? -0.13 : 0, { max: w - 0.16 });
        if (n.note) say('note', n.note, 0.28, 0, 0.22, { ink: C.muted, max: w - 0.16 });
        const badge = (k, s, X, Z, back, ink) => { // 角上的小圆牌
          const t = text(K, s, 0.3, { ink }), r = Math.max(0.24, t.userData.w / 2 + 0.08);
          card.add(K.at(K.cyl(r, 0.14, back), X, h - 0.02, Z), K.at(t, X, h + 0.132, Z)); parts[k] = t;
        };
        if (walked) badge('n', been[n.id], -w / 2, -d / 2, '#343a40', '#ffffff');
        if (i) badge('order', i, -w / 2, d / 2, '#ffffff', C.ink);
        if (n.tag) { const t = text(K, n.tag, 0.27, { ink: '#ffffff' }), W = t.userData.w + 0.16; card.add(K.at(K.box(W, 0.12, 0.34, '#5b6470', 0.08), w / 2 + 0.1 - W / 2, h - 0.02, d / 2), K.at(t, w / 2 + 0.1 - W / 2, h + 0.112, d / 2)); parts.tag = t; }
        if (o.play && old && n.id in lift) o.play(500, (k) => { card.position.y = 0.4 * Math.sin(Math.PI * k); }, 0, why[n.id]);
        g.add(card);
        Object.assign(g.userData, { card, parts, h, hot, mark: m ? m.color || '' : null });
      });
    }
    retire(V, 'node:', keep, o);
    const legend = [...new Map(Object.values(x.marks).filter((m) => m.label).map((m) => [m.label, m.color]))].map(([l, c]) => ({ c, t: text(K, '■ ' + l, 0.31, { ink: mix(col(c), '#000000', 0.1), align: 'l' }) }));
    sync(layer(V, 'legend'), Object.fromEntries(legend.map(({ c, t }, i) => ['leg' + t.userData.text, [c + i, () => K.at(t, -V.W / 2 + 0.25 + legend.slice(0, i).reduce((a, q) => a + q.t.userData.w + 0.4, 0), V.h + 0.012, V.legZ)]])), o);
    const said = !x.found ? '' : cyc.length ? `有环 · ${cyc.length} 个节点` : '没有环';
    const F = layer(V, 'found'), was = keyed(F, 'found').find((g) => !g.userData.leaving), none = E.filter((q) => q.ev === 'cycle' && !q.ids), first = said === '没有环' && !(was && was.userData.sig === said) ? none[0] : null;
    swap(F, said ? { found: [said, () => corner(V, said, 0.36, cyc.length ? C.c5 : C.c6), first] } : {}, o, first ? turn(first) : done);
    // 又做了一遍、结论还是原来的：排出的、环上的节点照样一个个抬一下；没有环的，沿着边再找一圈，然后“没有环”亮一下
    named.forEach(([id, q], i) => { if (!told.has(q) && keep.has('node:' + id)) { const g = keyed(V, 'node:').find((g) => g.userData.key === 'node:' + id); o.play(500, (k) => { if (g.userData.card) g.userData.card.position.y = 0.4 * Math.sin(Math.PI * k); }, each * i, q); } });
    let free = first ? turn(first) + 400 : 0;
    for (const q of none) if (q !== first) {
      const step = Math.min(300, 1200 / Math.max(1, L.E.length)), t = Math.max(free, turn(q));
      free = t + step * L.E.length + 600;
      L.E.forEach((d, i) => { const curve = edgeCurve(T, d, L.lr, V.h + 0.3); passing(V, o, K.solid(new T.SphereGeometry(0.17, 18, 12), C.c6, { edges: false, glow: 0.4 }), step, (m, k) => m.position.copy(curve.getPoint(k)), t + step * i, q); });
      const label = said === '没有环' ? keyed(F, 'found').find((g) => !g.userData.leaving) : null, blink = (g, k) => { g.scale.setScalar(1 + 0.25 * Math.sin(Math.PI * k)); g.userData.fade = 1 - 0.7 * Math.sin(2 * Math.PI * k) ** 2; };
      if (label) o.play(600, (k) => blink(label, k), t + step * L.E.length, q); else if (!said) passing(V, o, corner(V, '没有环', 0.36, C.c6), 900, (g, k) => { g.userData.fade = Math.min(1, 5 * k, 5 - 5 * k); }, t + step * L.E.length, q);
    }
  },
  read(V) {
    const nodes = {}, say = (t) => (t ? t.userData.text : null);
    for (const g of keyed(V, 'node:')) { const { parts: p, h, hot, mark } = g.userData; nodes[g.userData.key.slice(5)] = { label: say(p.label), note: say(p.note), tag: say(p.tag), n: say(p.n), order: say(p.order), solid: h > 0.3, mark, hot }; }
    return {
      nodes, edges: Object.fromEntries(keyed(layer(V, 'edges'), 'edge:').map((g) => [g.userData.ends.map(([x, z]) => VIEWS.graph.find(V, x, z)).join('>'), [texts(g).join(''), g.userData.loop]])),
      legend: shownIn(V, 'legend'), found: shownIn(V, 'found').join('|'),
    };
  },
  spot(V, at) { if (at === undefined) return [0, V.h, 0]; const b = V.nodes[at]; return [b.x, V.h + b.h + 0.1, b.z - b.d / 2 + 0.06]; },
  find(V, x, z) { const d = (b) => Math.hypot(Math.max(0, Math.abs(x - b.x) - b.w / 2), Math.max(0, Math.abs(z - b.z) - b.d / 2)); return Object.keys(V.nodes).reduce((a, i) => (a === null || d(V.nodes[i]) < d(V.nodes[a]) ? i : a), null); },
  seat(V, slotId, i, sizes) { const b = V.nodes[slotId]; return [b.x + b.w / 2 - sizes[i].w / 2 + 0.2 - sizes.slice(0, i).reduce((a, s) => a + s.w + 0.1, 0), V.h + b.h + 0.05, b.z - b.d / 2 - 0.25]; },
};
