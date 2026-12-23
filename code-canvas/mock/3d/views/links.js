// 链式结构和堆：list、skiplist、heap、hashtable 的 3D 画法。只有画法，没有规矩：状态是构建时算好的。
// 接口和共用的小工具见 ../scene_views.js 开头和 ../references/scene-player.md。
import { VIEWS, OVERLAYS, C, col, em, mix, text, texts, slide, keyed, retire, slab, put, headIn, drop, clear } from '../scene_views.js';

// ───────────── 这一组共用的 ─────────────
const HIT = C.c6, MISS = C.c5, SEEN = C.c1, ROD = '#6c757d', HOP = 300; // HOP：找的时候每走一格多少毫秒
const FACE = Math.PI / 2 - 0.98; // 把平躺的字仰起这么多，正好对着默认镜头
const top = (e) => (e.sub ? 1.65 : 1.25); // 标题占掉的深度
const mine = (V, o, ...ops) => o.beat.some((q) => q.ent === V.e.id && ops.includes(q.op));
const live = (V, prefix) => keyed(V, prefix).filter((g) => !g.userData.leaving);
const name = (g) => g.userData.key.slice(g.userData.key.indexOf(':') + 1);
const nearest = (list, x, z) => list.reduce((a, b) => (a && Math.hypot(a.x - x, a.z - z) <= Math.hypot(b.x - x, b.z - z) ? a : b), null);

// 一样东西的外观：签名变了就重做。delay：等路径走到这里再变
function dress(V, g, sig, make, o, delay = 0) {
  if (g.userData.shown === sig) return;
  g.userData.shown = sig;
  const go = () => { if (g.userData.card) drop(V.K, g.userData.card); g.add(g.userData.card = make()); };
  if (o.play && delay) o.play(1, (k) => { if (k === 1) go(); }, delay); else go();
}
const still = (V, key, o) => slide(V, key, [0], o, () => new V.K.THREE.Group(), () => {});
// 跟着别的东西走的线：别的东西滑动时每帧重画
function follow(V, key, o, draw) {
  const g = still(V, key, o), again = () => { clear(V.K, g); draw(g); };
  again();
  if (o.play) o.play(700, again);
}
const jumpUp = (g, o, y, high) => o.play(650, (k) => { g.position.y = y + high * Math.sin(Math.PI * k); });

function rod(K, a, b, r, c) {
  const T = K.THREE, p = new T.Vector3(...a), d = new T.Vector3(...b).sub(p), m = K.solid(new T.CylinderGeometry(r, r, Math.max(0.01, d.length()), 10), c, { edges: false });
  m.position.copy(p).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize());
  return m;
}
function arrow(K, g, pts, c, r = 0.045) { // 折线，末端一个箭头，尖正好在最后一点
  const T = K.THREE, n = pts.length, end = new T.Vector3(...pts[n - 1]), d = end.clone().sub(new T.Vector3(...pts[n - 2])).normalize(), neck = end.clone().addScaledVector(d, -r * 4);
  pts.slice(1).forEach((p, i) => g.add(rod(K, pts[i], i === n - 2 ? neck.toArray() : p, r, c)));
  const cone = K.solid(new T.ConeGeometry(r * 2.8, r * 5, 14).translate(0, -r * 2.5, 0), c, { edges: false });
  cone.position.copy(end); cone.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d);
  g.add(cone);
}
// 印在 w × d 的面上的两样字：a 大 b 小，并排或者上下，哪种字大用哪种
function face(K, a, b, w, d, stack = false) {
  const g = new K.THREE.Group(), A = text(K, a, 0.42);
  if (b === undefined || b === '') { A.scale.setScalar(Math.min(1, w / A.userData.w, d / 0.55)); g.add(A); return g; }
  const B = text(K, b, 0.31, { ink: '#3b4450' }), wa = A.userData.w, wb = B.userData.w;
  const side = Math.min(1, w / (wa + wb + 0.1), d / 0.55), over = Math.min(1, w / Math.max(wa, wb), d / 0.82), beside = !stack && side >= over;
  if (beside) { A.position.x = -wb / 2 - 0.05; B.position.set(wa / 2 + 0.05, 0, 0.04); } else { A.position.z = -0.17; B.position.z = 0.23; }
  g.add(A, B); g.scale.setScalar(beside ? side : over);
  return g;
}
// 指针的弧线从远处跨过来，难免压到标题和名字：让这些字画在线的上面
const above = (obj) => { obj.traverse((m) => { if (m.material && m.material.map) m.material.depthTest = false; }); return obj; };
const block = (K, w, h, d, c, f) => { const g = new K.THREE.Group(); g.add(K.box(w, h, d, c, 0.1)); if (f) { f.position.y = h + 0.012; g.add(f); } return g; };
// 右上角：几个 / 几项
const count = (V, s, o) => dress(V, still(V, 'count', o), s, () => V.K.at(above(text(V.K, s, 0.32, { ink: C.muted, align: 'r' })), V.W / 2 - 0.25, (V.floor ?? V.h) + 0.014, -V.D / 2 + 0.35), o);
// 标题后面：找的结果，等路走完再写（不放在右上角：指针从右边出去，会压着它）
const verdict = (V, f, o) => dress(V, still(V, 'note', o), JSON.stringify(f), () => {
  if (!f) return new V.K.THREE.Group();
  const t = above(text(V.K, `${f.key} ${f.hit ? '✓ 找到' : '✕ 没有'}`, 0.4, { ink: f.hit ? HIT : MISS, align: 'l' }));
  return V.K.at(t, Math.min(-V.W / 2 + 0.75 + em(V.e.title) * 0.48, V.W / 2 - 0.2 - t.userData.w), (V.floor ?? V.h) + 0.014, -V.D / 2 + 0.825);
}, o, f ? HOP * f.path.length : 0);
const says = (V, key) => live(V, key).flatMap(texts).join('|');
const empty = (V, yes, o) => dress(V, still(V, 'empty', o), String(yes), () => V.K.at(yes ? text(V.K, '空的', 0.36, { ink: C.muted, align: 'l' }) : new V.K.THREE.Group(), -V.W / 2 + 0.3, (V.floor ?? V.h) + 0.014, -V.D / 2 + top(V.e) + 0.35), o);

// ───────────── list：一节节车厢，中间是箭头；放不下折到下一行 ─────────────
const GAP = 0.7, ND = 1.05, NH = 0.42;
VIEWS.list = {
  make(V) {
    const { K, e } = V, all = [...e.nodes, ...V.ops.filter((q) => q.op === 'insert' || q.op === 'node').map((q) => q.set || q)];
    V.h = 0.18; V.at = {};
    slab(V, V.h, '#fffdf8');
    headIn(V, V.h + 0.012, e.kind || (e.double ? 'linked list · 双向' : 'linked list'));
    above(V.group);
    V.nw = Math.min(3.25, V.W - 1.4, Math.max(1.4, ...all.map((n) => 0.5 + Math.max(em(n.label || '') * 0.48, em(n.note || '') * 0.353))));
    V.per = Math.max(1, Math.floor((V.W - 0.7 + GAP) / (V.nw + GAP)));
  },
  show(V, x, o) {
    const { K, e } = V, w = V.nw, hopped = mine(V, o, 'tofront');
    V.at = Object.fromEntries(x.nodes.map((n, i) => [n.id, { x: -V.W / 2 + 0.35 + w / 2 + (i % V.per) * (w + GAP), z: -V.D / 2 + top(e) + 0.1 + ND / 2 + Math.floor(i / V.per) * 1.85 }]));
    x.nodes.forEach((n, i) => {
      const p = V.at[n.id], g = slide(V, 'n:' + n.id, [p.x, p.z, V.h], o, () => new K.THREE.Group(), (q, [a, b, y]) => q.position.set(a, y, b), [p.x, p.z, V.h + 1.6]); // 新节点从上面落下来
      dress(V, g, JSON.stringify([n.label, n.note, n.color]), () => block(K, w, NH, ND, n.color ? mix(col(n.color), '#ffffff', 0.6) : '#dce8fa', K.at(above(face(K, n.label, n.note, w - 0.35, ND - 0.1, true)), 0.12, 0, 0)), o);
      if (hopped && i === 0) jumpUp(g, o, V.h, 1.5); // 挪到头：抬起来越过别人
    });
    retire(V, 'n:', new Set(x.nodes.map((n) => 'n:' + n.id)), o);
    const G = Object.fromEntries(live(V, 'n:').map((g) => [name(g), g]));
    follow(V, 'links', o, (box) => x.nodes.slice(1).forEach((n, i) => {
      const a = G[x.nodes[i].id].position, b = G[n.id].position, off = e.double ? 0.2 : 0, ya = a.y + NH / 2, yb = b.y + NH / 2, r = a.x + w / 2, l = b.x - w / 2, mid = V.at[x.nodes[i].id].z + ND / 2 + 0.62;
      const wrap = V.at[n.id].z !== V.at[x.nodes[i].id].z; // 折行：右边出去，从两行中间绕回左边
      const way = (s, z) => (wrap ? [[r, ya, a.z + s], [r + 0.3 - s / 2, ya, a.z + s], [r + 0.3 - s / 2, ya, mid + z], [l - 0.22 + s / 3, yb, mid + z], [l - 0.22 + s / 3, yb, b.z + s], [l, yb, b.z + s]] : [[r, ya, a.z + s], [l, yb, b.z + s]]);
      arrow(K, box, way(-off, off / 2), ROD);
      if (e.double) arrow(K, box, way(off, -off / 2).reverse(), ROD);
    }));
    const flag = (key, s, n, side, c) => { // HEAD / TAIL：节点前沿的一块牌子
      if (!n) return retire(V, key, new Set(), o);
      const p = V.at[n.id], g = slide(V, key, [p.x + side * (w / 2 - 0.45), p.z + ND / 2 + 0.24], o, () => new K.THREE.Group(), (q, [a, b]) => q.position.set(a, V.h, b));
      dress(V, g, s, () => block(K, 0.9, 0.14, 0.36, c, text(K, s, 0.28, { ink: '#ffffff' })), o);
    };
    flag('head', 'HEAD', x.nodes[0], -1, C.c2); flag('tail', 'TAIL', x.nodes[x.nodes.length - 1], 1, '#495057');
    empty(V, !x.nodes.length, o);
  },
  read(V) {
    const G = live(V, 'n:').sort((a, b) => (Math.abs(a.position.z - b.position.z) > 0.5 ? a.position.z - b.position.z : a.position.x - b.position.x));
    const by = (key) => live(V, key).map((f) => VIEWS.list.find(V, f.position.x, f.position.z)).join('|');
    return { nodes: G.map((g) => [name(g), ...texts(g)]), head: by('head'), tail: by('tail'), arrows: live(V, 'links')[0].children.filter((m) => m.geometry.type === 'ConeGeometry').length, empty: says(V, 'empty') };
  },
  // 落在左前角：线从左边来，不压节点上的字
  spot(V, id) { if (id === undefined) return [0, V.h, 0]; const p = V.at[id]; return [p.x - V.nw / 2 + 0.12, V.h + NH + 0.05, p.z + ND / 2 - 0.12, 'front']; }, // 落在前沿的左角；从前面的过道进来
  find(V, x, z) { // 看画着的节点，不看算好的位置
    const d = (g) => Math.hypot(Math.max(0, Math.abs(x - g.position.x) - V.nw / 2), Math.max(0, Math.abs(z - g.position.z) - ND / 2)), G = live(V, 'n:');
    return G.length ? name(G.reduce((a, b) => (d(b) < d(a) ? b : a))) : null;
  },
  seat(V, id, i, sizes) { const p = V.at[id]; return [p.x + V.nw / 2 + 0.2 - sizes[i].w / 2 - sizes.slice(0, i).reduce((a, s) => a + s.w + 0.1, 0), V.h + NH + 0.03, p.z - 0.72]; },
};

// ───────────── skiplist：有高矮的塔，每一层一根横梁 ─────────────
const TD = 0.8; // 塔有多深
VIEWS.skiplist = {
  make(V) {
    const { K, e } = V;
    V.floor = 0.18; V.tz = V.D / 2 - 1.45; V.fz = V.tz + TD / 2 + 0.12; // 塔的中心；横梁和找的路所在的那个面，就在塔的正面前头
    V.lh = Math.min(0.95, (V.tz - TD / 2 + V.D / 2 - top(e) - 0.05) / (0.67 * e.levels)); // 塔顶在画面上不碰到标题
    V.h = V.floor;
    slab(V, V.floor, '#fffdf8');
    headIn(V, V.floor + 0.012, e.kind || 'skip list');
    for (let l = 1; l <= e.levels; l++) put(V, text(K, 'L' + l, 0.32, { ink: C.muted }), -V.W / 2 + 0.4, V.floor + (l - 0.5) * V.lh, V.fz).rotation.x = FACE;
  },
  show(V, x, o) {
    const { K, e } = V, T = [{ id: '/head', h: e.levels, label: '头' }, ...x.nodes, { id: '/nil', h: e.levels, label: 'NIL' }], step = (V.W - 0.9) / T.length, w = V.tw = Math.min(1.1, step - 0.45);
    V.at = Object.fromEntries(T.map((n, i) => [n.id, { x: -V.W / 2 + 0.75 + step * (i + 0.5), z: V.tz, h: n.h }]));
    const f = x.found, stop = f && (f.path[f.path.length - 1][0] ?? '/head');
    for (const n of T) {
      const p = V.at[n.id], g = slide(V, 't:' + n.id, [p.x, 1], o, () => new K.THREE.Group(), (q, [a, s]) => { q.position.set(a, V.floor, V.tz); q.scale.y = s; }, [p.x, 0.02]); // 新塔从地上长出来
      const how = n.id === stop ? (f.hit ? 'hit' : 'miss') : '', end = n.id[0] === '/', c = how ? mix(how === 'hit' ? HIT : MISS, '#ffffff', 0.25) : end ? '#ced4da' : '#b9d2f5';
      dress(V, g, JSON.stringify([n.label ?? n.key, n.h, how, w]), () => {
        const t = new K.THREE.Group();
        for (let l = 0; l < n.h; l++) t.add(Object.assign(K.at(K.box(w, V.lh - 0.06, TD, c, 0.08), 0, l * V.lh, 0), { name: 'floor' }));
        t.add(K.at(block(K, Math.min(step - 0.1, w + 0.2), 0.16, 0.62, c, text(K, n.label ?? n.key, 0.46, { max: w + 0.15 })), 0, 0, TD / 2 + 0.57));
        t.userData.how = how;
        return t;
      }, o, how ? HOP * f.path.length : 0);
    }
    retire(V, 't:', new Set(T.map((n) => 't:' + n.id)), o);
    const G = Object.fromEntries(live(V, 't:').map((g) => [name(g), g]));
    follow(V, 'beams', o, (box) => {
      for (let l = 1; l <= e.levels; l++) {
        const R = T.filter((n) => n.h >= l), y = V.floor + (l - 0.5) * V.lh;
        R.slice(1).forEach((n, i) => arrow(K, box, [[G[R[i].id].position.x + w / 2, y, V.fz], [G[n.id].position.x - w / 2, y, V.fz]], ROD, 0.05));
      }
    });
    // 找的路：贴着塔的正面走，每到一处一个结，最后一处是大的
    const path = still(V, 'path', o), c = f && f.hit ? HIT : MISS, pts = f ? f.path.map(([id, l]) => [V.at[id ?? '/head'].x, V.floor + (l - 0.5) * V.lh, V.fz]) : [], fresh = path.userData.shown !== JSON.stringify(f);
    dress(V, path, JSON.stringify(f), () => {
      const g = new K.THREE.Group();
      pts.forEach((p, i) => {
        if (i) g.add(Object.assign(rod(K, pts[i - 1], p, 0.09, c), { name: 'rod' }));
        g.add(Object.assign(K.at(K.solid(new K.THREE.SphereGeometry(i === pts.length - 1 ? 0.21 : 0.13, 18, 12), c, { edges: false }), ...p), { name: 'knot' }));
      });
      return g;
    }, o);
    if (o.play && f && fresh) { // 大的那个结先走一遍，走到哪亮到哪
      const kids = path.userData.card.children, ball = kids[kids.length - 1], last = pts.length - 1;
      o.play(HOP * pts.length, (k) => {
        const v = k * last, i = Math.min(last - 1, Math.floor(v));
        kids.forEach((m, j) => { if (m !== ball) m.visible = Math.ceil(j / 2) <= v; });
        if (last) ball.position.set(...pts[i].map((q, d) => q + (pts[i + 1][d] - q) * (v - i)));
      });
    }
    verdict(V, f, o);
  },
  read(V) {
    const G = live(V, 't:').sort((a, b) => a.position.x - b.position.x), label = (g) => texts(g).join(''), card = live(V, 'path')[0].userData.card;
    const knots = card.children.filter((m) => m.name === 'knot' && m.visible).map((m) => [label(G.reduce((a, b) => (Math.abs(b.position.x - m.position.x) < Math.abs(a.position.x - m.position.x) ? b : a))), Math.round((m.position.y - V.floor) / V.lh + 0.5)]);
    return {
      towers: G.map((g) => [name(g), label(g), g.userData.card.children.filter((m) => m.name === 'floor').length]), path: knots,
      stop: G.filter((g) => g.userData.card.userData.how).map((g) => [label(g), g.userData.card.userData.how]), note: says(V, 'note'),
      beams: live(V, 'beams')[0].children.filter((m) => m.geometry.type === 'ConeGeometry').length,
    };
  },
  spot(V, id) { if (id === undefined) return [0, V.h, 0]; const p = V.at[id]; return [p.x, V.floor + p.h * V.lh, p.z]; },
  find(V, x) { const G = live(V, 't:'); return name(G.reduce((a, b) => (Math.abs(b.position.x - x) < Math.abs(a.position.x - x) ? b : a))); },
};

// ───────────── heap：后面一座台阶上站着树，根在最高一级；前面一排数组。同一个元素两处同色 ─────────────
const HUES = ['c2', 'c1', 'c3', 'c4', 'c6', 'c5'];
VIEWS.heap = {
  make(V) {
    const { K, e } = V, push = V.ops.filter((q) => q.op === 'push'), cap = Math.max(1, Math.min(15, e.items.length + push.length)), rows = Math.floor(Math.log2(cap)) + 1;
    V.floor = 0.18; V.az = V.D / 2 - 0.95;
    slab(V, V.floor, '#fffdf8');
    headIn(V, V.floor + 0.012, 'heap · ' + (e.kind === 'max' ? '大顶' : '小顶'));
    const room = V.az - 0.6 + V.D / 2 - top(e), p = Math.min(1.45, room / rows), dz = p * 0.73, dy = p * 0.4, front = V.az - 0.65; // 一级台阶往后退 dz、抬高 dy，在画面上正好是 p
    V.nd = dz - 0.14; V.nh = 0.26;
    V.nw = Math.min(1.6, (V.W - 0.5) / 2 ** (rows - 1) - 0.16); V.aw = Math.min(1.2, (V.W - 0.5) / cap);
    for (let d = 0; d < rows; d++) put(V, K.box(V.W - 0.4, dy * (rows - 1 - d) + 0.06, dz, d % 2 ? '#efece2' : '#e6e2d5', 0.03), 0, V.floor, front - dz * (rows - 1 - d) - dz / 2);
    V.h = V.floor + dy * (rows - 1) + 0.06 + V.nh;
    V.tree = Array.from({ length: cap }, (_, i) => { const d = Math.floor(Math.log2(i + 1)), k = i + 1 - 2 ** d; return [(V.W - 0.5) * ((k + 0.5) / 2 ** d - 0.5), V.floor + dy * (rows - 1 - d) + 0.06, front - dz * (rows - 1 - d) - dz / 2]; });
    V.arr = Array.from({ length: cap }, (_, i) => [-V.W / 2 + 0.25 + V.aw * (i + 0.5), V.floor + 0.05, V.az]);
    put(V, K.box(V.aw * cap + 0.08, 0.05, 1.0, '#dfe3e8', 0.05), -V.W / 2 + 0.25 + V.aw * cap / 2, V.floor, V.az);
    V.arr.forEach(([x], i) => put(V, text(K, i, 0.28, { ink: C.muted }), x, V.floor + 0.012, V.az + 0.7));
    V.hue = {};
    for (const q of [...e.items, ...push]) V.hue[q.id] ??= col(HUES[Object.keys(V.hue).length % 6]);
  },
  show(V, x, o) {
    const { K } = V, order = x.items.map((q) => q.id), n = order.length, spot = (i) => [...V.tree[i], ...V.arr[i]];
    // 这一拍换了哪几次（状态里的 swaps，工具记下的）：从最后的样子倒推回每次交换之前，再按顺序放
    const frames = [order];
    if (o.play && mine(V, o, 'push', 'pop', 'remove', 'rekey')) for (const [a, b] of [...x.swaps].reverse()) { const f = [...frames[0]]; [f[a], f[b]] = [f[b], f[a]]; frames.unshift(f); }
    V.at = Object.fromEntries(order.map((id, i) => [id, V.tree[i]]));
    const draw = (g, q) => { g.children[0].position.set(q[0], q[1], q[2]); g.children[1].position.set(q[3], q[4], q[5]); };
    for (const q of x.items) {
      const to = spot(frames[0].indexOf(q.id)), g = slide(V, 'h:' + q.id, to, o, () => { const t = new K.THREE.Group(); t.add(new K.THREE.Group(), new K.THREE.Group()); return t; }, draw, to.map((v, i) => v + (i === 1 || i === 4 ? 1.5 : 0)));
      const sig = JSON.stringify([q.key, q.label]), c = mix(V.hue[q.id], '#ffffff', 0.5);
      if (g.userData.shown === sig) continue;
      if (o.play && g.userData.shown) o.play(600, (k) => { g.position.y = 0.6 * Math.sin(Math.PI * k); }); // 改了键：抬一下
      g.userData.shown = sig;
      for (const p of g.children) clear(K, p);
      g.children[0].add(block(K, V.nw, V.nh, V.nd, c, face(K, q.key, q.label, V.nw - 0.06, V.nd)));
      g.children[1].add(block(K, V.aw - 0.06, 0.2, 0.92, c, face(K, q.key, q.label, V.aw - 0.1, 0.88, true)));
    }
    retire(V, 'h:', new Set(order.map((id) => 'h:' + id)), o);
    frames.slice(1).forEach((f, k) => f.forEach((id, i) => { // 一次交换放完再放下一次
      const was = frames[k].indexOf(id), g = live(V, 'h:').find((h) => name(h) === id), a = spot(was), b = spot(i);
      if (was !== i) o.play(560, (t) => {
        const q = a.map((v, j) => v + (b[j] - v) * t), up = (i < was ? 0.9 : 0.15) * Math.sin(Math.PI * t); // 往上走的从另一个上面越过去
        q[1] += up; q[4] += up;
        g.userData.q = q; draw(g, q);
      }, 900 + 800 * k);
    }));
    dress(V, still(V, 'edges', o), String(n), () => {
      const g = new K.THREE.Group();
      for (let i = 1; i < n; i++) { const a = V.tree[(i - 1) >> 1], b = V.tree[i]; g.add(rod(K, [a[0], a[1] + V.nh / 2, a[2] + V.nd / 2], [b[0], b[1] + V.nh / 2, b[2] - V.nd / 2], 0.05, ROD)); }
      return g;
    }, o);
    count(V, `${n} 个`, o);
    empty(V, !n, o);
  },
  read(V) {
    const G = live(V, 'h:'), near = (S, p) => S.reduce((a, s, i) => (Math.hypot(s[0] - p.x, s[1] - p.y, s[2] - p.z) < Math.hypot(S[a][0] - p.x, S[a][1] - p.y, S[a][2] - p.z) ? i : a), 0);
    const side = (k, S) => { const out = {}; for (const g of G) { const i = near(S, g.children[k].position), t = [name(g), ...texts(g.children[k])]; out[i] = out[i] ? [...out[i], ...t] : t; } return out; };
    const paint = (p) => p.children[0].children[0].material.color.getHexString();
    return { kind: texts(V.group).find((t) => t.startsWith('heap · ')).slice(7), tree: side(0, V.tree), arr: side(1, V.arr), twins: G.every((g) => paint(g.children[0]) === paint(g.children[1])), edges: live(V, 'edges')[0].userData.card.children.length, count: says(V, 'count'), empty: says(V, 'empty') };
  },
  spot(V, id) { if (id === undefined) return [0, V.h, 0]; const p = V.at[id]; return [p[0] - V.nw / 2 + 0.15, p[1] + V.nh, p[2] + V.nd / 2 - 0.1]; },
  find(V, x, z) { const p = nearest(live(V, 'h:').map((g) => ({ id: name(g), x: g.children[0].position.x - V.nw / 2, z: g.children[0].position.z + V.nd / 2 })), x, z); return p && p.id; },
};

// ───────────── hashtable：左边一列带号的桶。拉链：桶后面挂一串；探测：每格一个浅槽 ─────────────
const BX = 0.25, BW = 0.85, EG = 0.5, EH = 0.36; // 桶从哪开始、多宽；链上两项隔多远；一项多高
VIEWS.hashtable = {
  make(V) {
    const { K, e } = V, all = [...(e.entries || []), ...V.ops.filter((q) => q.op === 'insert')];
    V.h = 0.18; V.at = {}; V.probe = e.scheme === 'probe';
    slab(V, V.h, '#fffdf8');
    headIn(V, V.h + 0.012, 'hash table · ' + (V.probe ? '开放寻址' : '拉链'));
    above(V.group);
    V.ew = Math.max(1.4, ...all.map((q) => em(q.key) * 0.48 + em(q.value ?? '') * 0.353 + 0.55));
    if (V.probe) V.ew = Math.min(V.ew, V.W - BX - BW - 3.6); // 右边留给“本该在第几格”和“看第几格”
  },
  show(V, x, o) {
    const { K } = V, n = x.buckets, room = V.D - top(V.e) - 0.2, rh = Math.min(1.15, room / n), d = Math.min(0.85, rh - 0.1), f = x.found, X0 = -V.W / 2 + BX + BW, z = (i) => -V.D / 2 + top(V.e) + 0.1 + rh * (i + 0.5);
    const chain = (i) => x.entries.filter((q) => q.hash % n === i), rowOf = (q) => (V.probe ? x.slots.findIndex((s) => s && s.key === q.key) : q.hash % n);
    const w = V.probe ? V.ew : Math.min(V.ew, (V.W - BX - BW - 0.2) / Math.max(1, ...Array.from({ length: n }, (_, i) => chain(i).length)) - EG);
    // 路径上的第几处、是不是停在这里
    const seen = (k) => { const i = f ? f.path.indexOf(k) : -1; return i < 0 ? { how: '', wait: 0 } : { i, how: i < f.path.length - 1 ? 'seen' : f.hit ? 'hit' : 'miss', wait: HOP * (i + 1) }; };
    const paint = (how, plain) => ({ '': plain, seen: mix(SEEN, '#ffffff', 0.45), hit: mix(HIT, '#ffffff', 0.35), miss: mix(MISS, '#ffffff', 0.35) }[how]);
    V.w = w; V.d = d;
    V.at = Object.fromEntries(x.entries.map((q) => { const i = rowOf(q); return [q.key, { x: V.probe ? X0 + 0.15 + w / 2 : X0 + EG + w / 2 + chain(i).indexOf(q) * (w + EG), z: z(i) }]; }));
    for (let i = 0; i < n; i++) {
      const g = slide(V, 'b:' + i, [z(i)], o, () => new K.THREE.Group(), (q, [a]) => q.position.set(-V.W / 2 + BX + BW / 2, V.h, a)), s = seen(i), dead = V.probe && x.slots[i] && x.slots[i].key === null;
      dress(V, g, JSON.stringify([d, s, dead]), () => {
        const t = block(K, BW, 0.3, d, paint(s.how, '#ced4da'), text(K, i, Math.min(0.42, d * 0.62)));
        t.userData.how = s.how;
        if (V.probe) {
          const cx = BW / 2 + 0.15 + w / 2;
          t.add(K.at(K.box(w + 0.1, 0.05, d, paint(s.how, '#e4e7eb'), 0.05), cx, 0, 0));
          if (dead) t.add(K.at(K.box(w - 0.1, 0.14, d - 0.1, '#495057', 0.05), cx, 0.05, 0), Object.assign(K.at(text(K, '✕ 墓碑', Math.min(0.36, d * 0.55), { ink: '#ffffff', max: w - 0.15 }), cx, 0.202, 0), { name: 'grave' }));
          if (s.how) t.add(Object.assign(K.at(text(K, `看第 ${s.i + 1} 格`, Math.min(0.34, d * 0.55), { ink: s.how === 'hit' ? HIT : s.how === 'miss' ? MISS : mix(SEEN, '#000000', 0.3), align: 'r' }), V.W - BX - BW / 2 - 0.2, 0.012, 0), { name: 'look' }));
        }
        return t;
      }, o, s.wait);
    }
    retire(V, 'b:', new Set(Array.from({ length: n }, (_, i) => 'b:' + i)), o);
    for (const q of x.entries) {
      const p = V.at[q.key], home = q.hash % n, row = rowOf(q), s = V.probe ? { how: '', wait: 0, ...(f && f.path.includes(row) ? seen(row) : {}) } : seen(q.key);
      const g = slide(V, 'e:' + q.key, [p.x, p.z, V.h + 0.05], o, () => new K.THREE.Group(), (m, [a, b, y]) => m.position.set(a, y, b), V.probe ? [p.x, z(home), V.h + 1] : [p.x, p.z, V.h + 1.4]); // 探测：先到本位，再滑到落脚的那格
      dress(V, g, JSON.stringify([q.value, w, d, s, home, row]), () => {
        const t = block(K, w, EH, d - 0.06, paint(s.how, '#dcd6f7'), K.at(above(face(K, q.key, q.value ?? '', w - 0.35, d - 0.08)), -0.12, 0, 0));
        t.userData.how = s.how;
        if (V.probe) t.add(Object.assign(K.at(text(K, home === row ? `本位 ${home}` : `本该在 ${home}`, Math.min(0.32, d * 0.55), { ink: home === row ? C.muted : mix(SEEN, '#000000', 0.25), align: 'l' }), w / 2 + 0.2, 0, 0), { name: 'home' }));
        return t;
      }, o, s.wait);
      if (mine(V, o, 'rehash')) jumpUp(g, o, V.h + 0.05, 0.9);
    }
    retire(V, 'e:', new Set(x.entries.map((q) => 'e:' + q.key)), o);
    const B = Object.fromEntries([...live(V, 'b:'), ...live(V, 'e:')].map((g) => [g.userData.key, g]));
    const sig = JSON.stringify(f), lit = !o.play || V.sig === sig; // 走过的那几根线，等走到头再变色
    V.sig = sig;
    const lines = (box, on) => {
      for (let i = 0; i < n; i++) {
        let from = B['b:' + i].position, half = BW / 2;
        for (const q of chain(i)) {
          const to = B['e:' + q.key].position, hot = on && seen(q.key).how;
          arrow(K, box, [[from.x + half, from.y + 0.17, from.z], [to.x - w / 2, to.y + 0.17, to.z]], hot ? (f.hit ? HIT : MISS) : ROD, hot ? 0.08 : 0.05);
          from = to; half = w / 2;
        }
      }
    };
    if (!V.probe) {
      follow(V, 'chain', o, (box) => lines(box, lit));
      if (!lit && f) o.play(1, (k) => { if (k === 1) { const box = still(V, 'chain', o); clear(K, box); lines(box, true); } }, 700 + HOP * f.path.length);
    }
    count(V, `${x.entries.length} 项 / ${n} 个桶`, o);
    verdict(V, f, o);
  },
  read(V) {
    const B = live(V, 'b:'), rows = {}, bucket = (g) => +texts(g)[0], at = (z) => B.reduce((a, b) => (Math.abs(b.position.z - z) < Math.abs(a.position.z - z) ? b : a));
    const named = (g, s) => g.userData.card.children.filter((m) => m.name === s).flatMap(texts), E = live(V, 'e:').sort((a, b) => a.position.x - b.position.x);
    for (const g of B) rows[bucket(g)] = named(g, 'grave');
    for (const g of E) rows[bucket(at(g.position.z))].push(texts(g).join(' '));
    const lit = [...B, ...E].filter((g) => g.userData.card.userData.how), how = (g) => g.userData.card.userData.how;
    const path = V.probe
      ? B.filter((g) => how(g)).sort((a, b) => named(a, 'look')[0].match(/\d+/)[0] - named(b, 'look')[0].match(/\d+/)[0]).map((g) => [bucket(g), how(g)])
      : lit.map((g) => [B.includes(g) ? bucket(g) : name(g), how(g)]);
    return { rows, path, load: says(V, 'count'), note: says(V, 'note') };
  },
  spot(V, key) { if (key === undefined) return [0, V.h, 0]; const p = V.at[key]; return [p.x + V.w / 2 - 0.12, V.h + 0.05 + EH, p.z]; },
  find(V, x, z) { const p = nearest(live(V, 'e:').map((g) => ({ id: name(g), x: g.position.x + V.w / 2 - 0.12, z: g.position.z })), x, z); return p && p.id; },
};

// ───────────── 哈希表的一项指着链表的一个节点（LRU 缓存） ─────────────
// 几根弧线难免交叉：每一对的两头各贴一条同色的边，不用顺着线找。颜色跟着被指的节点走
const LINK = (S, p) => { const t = (id) => S.entities.find((e) => e.id === id).type; return p.from && p.from[1] !== undefined && p.to[1] !== undefined && t(p.from[0]) === 'hashtable' && t(p.to[0]) === 'list'; };
let goals = null; // 整个场景里被这样指过的节点，按先后
const tabs = (X, type, prefix) => X.S.entities.filter((e) => e.type === type).flatMap((e) => live(X.V[e.id], prefix).map((g) => [`${e.id}/${name(g)}`, g]));
OVERLAYS.push({
  show(X, st, o) {
    const { K, S, V } = X, want = {};
    goals ??= [...new Set([...(S.setup || []), ...S.steps.flatMap((s) => (s.beats || []).flat())].filter((q) => q.op === 'point' && LINK(S, q)).map((q) => q.to.join('/')))];
    for (const p of Object.values(st.ptr)) if (LINK(S, p)) want[p.from.join('/')] = want[p.to.join('/')] = p.to.join('/');
    for (const [id, g] of [...tabs(X, 'hashtable', 'e:'), ...tabs(X, 'list', 'n:')]) {
      const old = g.userData.tab, to = want[id], v = V[id.split('/')[0]], left = v.e.type === 'list', sig = to && JSON.stringify([to, v.w, v.d]);
      if (old && old.userData.sig === sig) continue;
      if (old) drop(K, old);
      g.userData.tab = null;
      if (!to) continue;
      const i = goals.indexOf(to), c = col(HUES[i % 6]), tab = K.box(0.2, (left ? NH : EH) + 0.05, (left ? ND : v.d - 0.06) + 0.02, i % 12 < 6 ? c : mix(c, '#000000', 0.4), 0.05);
      tab.position.x = left ? -v.nw / 2 + 0.1 : v.w / 2 - 0.1;
      Object.assign(tab.userData, { sig, to });
      g.add(g.userData.tab = tab);
      if (o.play && !old) o.play(400, (k) => { tab.userData.fade = k; });
    }
  },
  read(X) { // 每一对：从哪一项到哪个节点，两头的颜色（调暗之前的）是不是一样
    const paint = (g) => { const m = g && g.userData.tab && g.userData.tab.material; return m && (m.userData.was || m).color.getHexString(); }, nodes = Object.fromEntries(tabs(X, 'list', 'n:'));
    return { pairs: Object.fromEntries(tabs(X, 'hashtable', 'e:').filter(([, g]) => g.userData.tab).map(([id, g]) => [id, [g.userData.tab.userData.to, paint(g) === paint(nodes[g.userData.tab.userData.to])]])) };
  },
});
