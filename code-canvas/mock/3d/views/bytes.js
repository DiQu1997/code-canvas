// 环、日志的记录、记录布局、调用栈：ring、log 的 append / truncate、record、callstack 的 3D 画法。只有画法，没有规矩：状态是构建时算好的。
// 接口和共用的小工具见 ../scene_views.js 开头和 ../references/scene-player.md。
import { VIEWS, CAPS, C, col, em, lerp, mix, text, texts, sync, slide, keyed, retire, slab, put, headIn, drop, cursors, bands, readBands, happened, as, later, pace, passing, layer } from '../scene_views.js';

const HUES = ['c2', 'c1', 'c3', 'c4', 'c6', 'c5']; // 没有主人的记录、字段轮着用的颜色，次序和 2D 一样
const PAPER = '#fffdf8';
const near = (v) => +v.toFixed(2);
// 标题那一行右边的字
const corner = (V, s, { ink = C.muted } = {}) => [s + ink, () => V.K.at(text(V.K, s, 0.34, { ink, align: 'r' }), V.W / 2 - 0.28, V.h0 + 0.012, -V.D / 2 + 0.8)];
// 两点之间的一根细条：造一根单位长的，再摆过去
const stick = (K, color, h = 0.06, t = 0.06) => K.solid(new K.THREE.BoxGeometry(1, h, t), color, { edges: false });
function span(bar, [x0, z0], [x1, z1], y) {
  bar.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
  bar.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
  bar.scale.x = Math.max(0.001, Math.hypot(x1 - x0, z1 - z0));
}
// 带底色的一块小牌
function plate(K, s, size, color, { ink = '#ffffff', h = 0.2, max = 99, r = 0.1 } = {}) {
  const g = new K.THREE.Group(), t = text(K, s, size, { ink, max }), w = t.userData.w + 0.22;
  g.add(K.box(w, h, size * 1.35, color, r), K.at(t, 0, h + 0.012, 0));
  g.userData.w = w;
  return g;
}

// ───────────── ring：一张圆桌，格子围成一圈，0 号在最里面（画面的上边），顺时针数 ─────────────
const CELL = 0.8, TAG = 0.5; // 一格从里到外多宽；牌子的前后有多宽
const angle = (n, v) => (v / n - 0.25) * 2 * Math.PI;
const onRing = (V, v, r) => [r * Math.cos(angle(V.n, v)), r * Math.sin(angle(V.n, v))];
const posAt = (n, x, z) => ((Math.atan2(z, x) / (2 * Math.PI) + 0.25) * n + n) % n; // 反过来：这个方向上是几号位置
const slotAt = (V, x, z) => Math.round(posAt(V.n, x, z)) % V.n;
// 牌子站在外侧，尽量正对着自己的位置；被前面的占了就往旁边让，再不行往外退（和 2D 的 ringTags 同一个排法）
function tagSpots(V, R, places) {
  const L = [], w = V.tagW;
  for (const p of places) {
    const [c, s] = onRing(V, p.at, 1), side = Math.min((w + 0.12) / Math.max(1e-6, Math.abs(s)), (TAG + 0.12) / Math.max(1e-6, Math.abs(c)));
    let d = R + V.rim + Math.abs(c) * w / 2 + Math.abs(s) * TAG / 2, q;
    const free = ([x, z]) => !L.some((b) => Math.abs(b.x - x) < w + 0.1 && Math.abs(b.z - z) < TAG + 0.1);
    while (!(q = [0, side, -side].map((t) => [d * c - t * s, d * s + t * c]).find(free))) d += 0.1;
    L.push({ p, x: q[0], z: q[1] });
  }
  return L;
}
const fits = (V, R, places) => tagSpots(V, R, places).every((q) => Math.abs(q.x) + V.tagW / 2 < V.room[0] && Math.abs(q.z) + TAG / 2 < V.room[1]);
// 一圈里的一块：从位置 a 到 b、半径 r0 到 r1、高 h
function sector(K, V, a, b, r0, r1, h, color) {
  const T = K.THREE, m = Math.max(2, Math.ceil((b - a) / V.n * 48)), edge = (r) => Array.from({ length: m + 1 }, (_, i) => { const [x, z] = onRing(V, lerp(a, b, i / m), r); return new T.Vector2(x, -z); });
  const geo = new T.ExtrudeGeometry(new T.Shape([...edge(r1), ...edge(r0).reverse()]), { depth: h, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  return K.solid(geo, color);
}
// 一个尖头，尖在原点，朝 -x（point 再把它转向圆心）
function tip(K, color, len, h) {
  const T = K.THREE, geo = new T.ExtrudeGeometry(new T.Shape([[len, len * 0.8], [len, -len * 0.8], [0, 0]].map((p) => new T.Vector2(...p))), { depth: h, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  return K.solid(geo, color, { edges: false });
}
const point = (V, obj, v, r, y, out = false) => { const [x, z] = onRing(V, v, r); obj.position.set(x, y, z); obj.rotation.y = -angle(V.n, v) + (out ? Math.PI : 0); };
// 游标和读写位置只会顺时针走：从 6 到 1 要经过 7 和 0。所以记的是一直累加的位置。n：往前走几格
function clockwise(V, key, to, n, o, make, draw) {
  const was = V.dyn.children.find((c) => c.userData.key === key), q = was && was.userData.q;
  return slide(V, key, [q ? q[0] + n(q[0]) : to], o, make, (g, [v]) => draw(g, v));
}

VIEWS.ring = {
  make(V) {
    const { K, e, W, D } = V, n = V.n = e.slots, top = e.sub ? 1.5 : 1.1, places = [];
    V.h0 = 0.12; V.h = 0.55; V.y = V.h0 + 0.3; // 桌面多高
    slab(V, V.h0, PAPER);
    headIn(V, V.h0 + 0.012, e.kind || 'ring');
    V.buffer = !!e.full || V.ops.some((q) => q.op === 'enq');
    V.fine = n >= 24; // 格子太密：不分格，只有刻度
    V.rim = V.buffer ? 0.95 : 0.5;
    V.room = [W / 2 - 0.15, (D - top) / 2 - 0.1];
    V.tagW = Math.min(2.1, Math.max(0, ...V.ops.filter((q) => q.op === 'place').map((q) => em(q.label) * 0.36 / 0.88)) + 0.3);
    let R = Math.min(...V.room) - (V.buffer ? 0.8 : 0.15);
    for (const q of V.ops) { // 整个场景里挂得最满的时候也要放得下
      if (q.op === 'place') places.push(q);
      if (q.op === 'unplace') places.splice(places.findIndex((p) => p.id === q.id), 1);
      while (R > 1.5 && !fits(V, R, places)) R -= 0.05;
    }
    V.R = R; V.r = R - CELL;
    V.dyn.position.z = top / 2; // 圆心：会变的东西都从圆心量
    const table = K.at(new K.THREE.Group(), 0, V.h0, top / 2);
    table.add(K.cyl(R + 0.1, 0.3, '#e3cfa6', { seg: 72 }));
    for (let i = 0; i < n; i++) {
      if (!V.fine) table.add(K.at(sector(K, V, i - 0.48, i + 0.48, V.r, R, 0.04, '#faf7ef'), 0, 0.3, 0));
      else { const bar = stick(K, '#7d6b45', 0.03, 0.04); span(bar, onRing(V, i, R - (i % (n / 4) ? 0.2 : 0.45)), onRing(V, i, R), 0.31); table.add(bar); }
    }
    V.group.add(table);
  },
  show(V, x, o) {
    const { K, e, n, R, r, y } = V, wrote = happened(V, o, 'enqueued'), lost = happened(V, o, 'overwrote'), read = happened(V, o, 'dequeued'), hands = e.cursors || [];
    const cells = (slots, ev) => Object.fromEntries(slots.flatMap((q, i) => (q ? [['cell' + i, [JSON.stringify(q), () => {
        const g = new K.THREE.Group(), item = V.isItem(q.who), [cx, cz] = onRing(V, i, R - CELL / 2), wide = Math.min(CELL * 1.3, 2 * (R - CELL / 2) * Math.sin(Math.PI / n)) - 0.06, by = q.who && !item && !V.fine;
        g.add(sector(K, V, i - 0.47, i + 0.47, r + 0.02, R - 0.02, 0.26, mix(item ? V.who(q.who) : C.c2, '#ffffff', 0.5)));
        if (!V.fine) g.add(K.at(text(K, q.v, 0.42, { max: wide }), cx, 0.272, cz - (by ? 0.12 : 0)));
        if (by) g.add(K.at(text(K, V.name(q.who), 0.24, { ink: C.muted, max: wide }), cx, 0.272, cz + 0.2));
        Object.assign(g.userData, { raw: q, v: String(q.v), who: q.who || null, cx, cz });
        return K.at(g, 0, y + 0.04, 0);
      }, ev && ev.slot === i ? ev : undefined]]] : [])));
    // 被盖掉的（红）、读走的（绿）：从那一格里升起来走掉
    const rise = (q, o) => passing(V, o, sector(K, V, q.slot - 0.47, q.slot + 0.47, r + 0.02, R - 0.02, 0.1, q.ev === 'overwrote' ? C.c5 : C.c4), 700, (g, t) => { g.position.y = y + 0.35 + 0.8 * t; g.userData.fade = 1 - t * t; }, 0, q);
    // 一次写、一次读按先后来：从现在画着的往后推。下一件动的还是这一格，就让写进去的多留一会儿
    const acts = happened(V, o, 'enqueued', 'dequeued'), over = (q) => lost.find((v) => v.op === q.op), wait = acts.map((q, k) => (q.ev === 'enqueued' && acts[k + 1] && acts[k + 1].slot === q.slot ? 600 : q.ev === 'enqueued' && !over(q) ? 225 : 250));
    const p = pace(o, wait.reduce((a, b) => a + b, 0) + 700), slots = x.slots.map(() => null), drawn = () => keyed(V, 'cell').filter((g) => !g.userData.leaving);
    for (const g of drawn()) slots[+g.userData.key.slice(4)] = g.userData.raw;
    let t = 0;
    acts.forEach((q, k) => {
      const put = q.ev === 'enqueued', now = [...(k === acts.length - 1 ? x.slots : (slots[q.slot] = put ? { v: o.beat[q.op].v, who: o.beat[q.op].who } : null, slots))];
      later(p, t, () => {
        if (over(q)) rise(over(q), p);
        if (!put) rise(q, p);
        else for (const g of drawn()) if (g.userData.key === 'cell' + q.slot) g.userData.sig = null; // 写进来的和原来的一样，也是新的一份
        sync(V, cells(now, put ? q : null), p, 'fall');
      });
      t += wait[k];
    });
    if (!acts.length) sync(V, cells(x.slots), o, 'fall');

    const want = {}, put = [];
    const used = V.fine ? [...new Set([...x.places.map((p) => p.at), ...Object.values(x.cur), ...(x.found ? [x.found.from] : []), ...(V.buffer ? [x.r, x.w] : []), 0, n / 4, n / 2, 3 * n / 4])].filter(Number.isInteger) : x.slots.map((_, i) => i);
    for (const i of used) {
      const [px, pz] = onRing(V, i, r - 0.3);
      if (put.some((q) => Math.hypot(q[0] - px, q[1] - pz) < 0.36)) continue;
      put.push([px, pz]);
      want['ix' + i] = ['', () => K.at(text(K, i, 0.3, { ink: '#6b5a36' }), px, y + 0.012, pz)];
    }
    if (V.buffer) {
      const s = `${x.len} / ${n} 格`, full = x.len === n ? '满' : x.len ? '' : '空';
      if (hands.length) want.n = this.corner(V, full ? `${s} · ${full}` : s); // 中间让给指针，数写到标题那一行
      else {
        want.n = [s + full, () => K.at(text(K, s, 0.42, { max: 2 * (r - 0.52) }), 0, y + 0.012, full ? -0.22 : 0)];
        if (full) want.full = [full, () => K.at(plate(K, full, 0.36, full === '满' ? C.c5 : '#7b8490', { h: 0.12 }), 0, y, 0.38)];
      }
    }
    const spots = tagSpots(V, R, x.places);
    sync(V, want, o);

    const tags = new Set();
    for (const { p, x: tx, z: tz } of spots) {
      const key = `tag:${p.id}:${p.kind}:${p.label}`, node = p.kind === 'node', c = node ? '#34537a' : '#f2dfb0';
      tags.add(key);
      slide(V, key, [tx, tz], o, () => { // node：高的方块；key：矮的圆角片
        const g = new K.THREE.Group(), bar = stick(K, node ? c : '#b08d45', 0.06, 0.07), peg = K.cyl(0.1, node ? 0.4 : 0.2, node ? c : '#b08d45', { edges: false });
        g.add(bar, peg, K.at(K.box(V.tagW, node ? 0.42 : 0.18, TAG, c, node ? 0.06 : 0.25), 0, 0, 0), K.at(text(K, p.label, 0.36, { ink: node ? '#ffffff' : C.ink, max: V.tagW - 0.1 }), 0, (node ? 0.42 : 0.18) + 0.012, 0));
        Object.assign(g.userData, { id: p.id, node, bar, peg });
        return g;
      }, (g, [a, b]) => {
        const at = onRing(V, p.at, R - 0.05);
        g.position.set(a, y - 0.02, b);
        g.userData.peg.position.set(at[0] - a, 0.03, at[1] - b);
        span(g.userData.bar, [at[0] - a, at[1] - b], [0, 0], 0.1);
      });
    }
    retire(V, 'tag:', tags, o);

    hands.forEach((c, i) => { // 指针：从圆心出来，尖头落在圈外（格子里有值时停在圈内，不压着值）
      const paint = col(c.color), end = V.buffer ? r - 0.42 : R + 0.14;
      const g = clockwise(V, 'cur:' + c.id, x.cur[c.id], (q) => ((x.cur[c.id] - q) % n + n) % n, o, () => {
        const obj = new K.THREE.Group(), bar = stick(K, paint, 0.08, 0.11), arrow = tip(K, paint, 0.34, 0.2);
        obj.add(bar, arrow, K.at(K.cyl(0.16, 0.2, paint, { edges: false }), 0, y, 0));
        Object.assign(obj.userData, { bar, arrow });
        return obj;
      }, (obj, v) => {
        point(V, obj.userData.arrow, v, end, y + 0.08, V.buffer);
        span(obj.userData.bar, [0, 0], onRing(V, v, V.buffer ? end - 0.3 : end), y + 0.12);
        if (obj.userData.name) { const [px, pz] = onRing(V, v, r * (i % 2 ? 0.3 : 0.58)); obj.userData.name.position.set(px, y + 0.1, pz); }
      });
      const s = `${c.label} ${x.cur[c.id]}`;
      if (g.userData.shown === s) return;
      if (g.userData.name) drop(K, g.userData.name);
      const name = plate(K, s, 0.32, paint), [px, pz] = onRing(V, g.userData.q[0], r * (i % 2 ? 0.3 : 0.58));
      g.add(K.at(name, px, y + 0.1, pz));
      Object.assign(g.userData, { shown: s, name });
    });

    if (V.buffer) { // 读、写：同一格时一左一右
      const aside = Math.max(0.2, 0.3 * n / (2 * Math.PI * (R + 0.5)));
      for (const [key, at, k, s, c, go] of [['pos:r', x.r, -aside, '读', C.c4, read.length + lost.length], ['pos:w', x.w, aside, '写', C.c5, wrote.length]]) clockwise(V, key, at, () => go, o, () => {
        const g = new K.THREE.Group(), arrow = tip(K, c, 0.28, 0.2), name = plate(K, s, 0.36, c);
        g.add(arrow, name);
        Object.assign(g.userData, { arrow, name, k });
        return g;
      }, (g, v) => { const [px, pz] = onRing(V, v + k, R + 0.64); point(V, g.userData.arrow, v + k, R + 0.12, V.h0 + 0.2); g.userData.name.position.set(px, V.h0 + 0.2, pz); });
    }

    // 找：从出发的位置顺时针走到找到的那个节点，走到了它才亮。一拍里找了几次就走几次
    const seek = (f, o, ev) => { // ev：这一下是哪条事件；没有 = 只是照状态摆
      const L = layer(V, 'found'), key = f && `way:${f.from}:${f.at}:${f.id}`, q = f && spots.find((t) => t.p.id === f.id);
      if (ev) { retire(L, 'way:', new Set(), o); sync(L, {}, o); }
      if (f) slide(L, key, [(f.at - f.from + n) % n], as(o, ev), () => {
        const g = new K.THREE.Group(), [px, pz] = onRing(V, f.from, R + 0.02);
        g.add(K.at(K.solid(new K.THREE.SphereGeometry(0.17, 20, 14), C.c1, { edges: false }), px, y + 0.25, pz));
        return g;
      }, (g, [len]) => {
        for (const ch of g.children.slice(1)) drop(K, ch);
        if (len < 0.01) return;
        const T = K.THREE, m = Math.max(2, Math.ceil(len / n * 64)), pts = Array.from({ length: m + 1 }, (_, i) => { const [px, pz] = onRing(V, f.from + len * i / m, R + 0.02); return new T.Vector3(px, y + 0.25, pz); });
        const arrow = tip(K, C.c1, 0.34, 0.16), end = pts[m], back = pts[m - 1];
        arrow.position.copy(end); arrow.position.y -= 0.08;
        arrow.rotation.y = -Math.atan2(back.z - end.z, back.x - end.x);
        g.add(K.solid(new T.TubeGeometry(new T.CatmullRomCurve3(pts), m * 2, 0.075, 8), C.c1, { edges: false }), arrow);
      }, [0]);
      retire(L, 'way:', new Set([key]), o);
      later(o, ev ? 600 : 0, () => sync(L, f ? {
        hit: [JSON.stringify([f, q.x, q.z]), () => K.at(K.box(V.tagW + 0.26, 0.16, TAG + 0.26, C.c1, 0.16, { edges: false, glow: 0.35 }), q.x, y - 0.06, q.z), ev],
        says: this.corner(V, `${f.from} → ${q.p.label}`, { ink: mix(C.c1, '#000000', 0.25) }),
      } : {}, o));
    };
    const E = happened(V, o, 'found').filter((q) => spots.some((t) => t.p.id === q.id)), quick = pace(o, 1050 * E.length);
    E.forEach((q, i) => later(quick, 1050 * i, () => seek({ from: q.from, at: q.at, id: q.id }, quick, q)));
    if (!E.length) seek(x.found, o); else if (!x.found) later(quick, 1050 * E.length, () => seek(null, quick));
  },
  corner(V, s, opt) { const [sig, make] = corner(V, s, opt); return [sig, () => { const g = make(); g.position.z -= V.dyn.position.z; return g; }]; }, // corner 从实体的中心量，这里从圆心量
  read(V) {
    const at = (p) => slotAt(V, p.x, p.z), said = (k) => keyed(V, k).flatMap(texts).join('|'), own = (g, part) => g.position.clone().add(g.userData[part].position);
    const cells = keyed(V, 'cell').map((g) => [at({ x: g.userData.cx, z: g.userData.cz }), g]), tags = keyed(V, 'tag:'), L = layer(V, 'found'), hit = keyed(L, 'hit')[0], way = keyed(L, 'way:')[0];
    const out = {
      vals: Object.fromEntries(cells.map(([i, g]) => [i, V.fine ? g.userData.v : texts(g)[0]])),
      who: Object.fromEntries(cells.filter(([, g]) => g.userData.who).map(([i, g]) => [i, g.userData.who])),
      places: Object.fromEntries(tags.map((g) => [g.userData.id, [at(own(g, 'peg')), g.userData.node ? 'node' : 'key', texts(g).join('')]])),
      cur: Object.fromEntries(keyed(V, 'cur:').map((g) => [g.userData.key.slice(4), at(g.userData.arrow.position)])),
      found: !way ? null : [at(way.children[0].position), at(way.children[way.children.length > 1 ? 2 : 0].position), tags.find((g) => Math.hypot(g.position.x - hit.position.x, g.position.z - hit.position.z) < 0.01).userData.id],
    };
    if (V.buffer) {
      const pos = (k) => { const g = keyed(V, 'pos:' + k)[0], p = g.userData.arrow.position; return Math.round(posAt(V.n, p.x, p.z) - g.userData.k + V.n) % V.n; };
      Object.assign(out, { r: pos('r'), w: pos('w'), n: said('n'), full: said('full') });
    }
    return out;
  },
};

// ───────────── 日志的记录、记录的字段都是一条横带：上面、下面给游标和区间留出几行 ─────────────
function lanes(V, top, depth) {
  const list = V.e.cursors || [], down = list.some((c) => c.side === 'b');
  V.z0 = -V.D / 2 + top + (list.some((c) => c.side !== 'b') ? 1.12 : 0); V.z1 = V.z0 + depth;
  V.off = V.z1 + 0.24; // 偏移写在哪一行
  V.end = V.z1 + 0.38 + (down ? 0.72 : 0);
  if (V.ops.some((q) => q.op === 'span')) { V.spanZ = V.end + 0.17; V.end += 0.4; }
}
function marks(V, x, o, to) {
  cursors(V, x, o, (at, up) => [to(at), up ? V.z0 : V.z1 + 0.42], V.h + 0.36, (m, at) => `${m.label} ${at}`);
  bands(V, x, o, (s) => [to(s.from), to(s.to), V.z0 - 0.07, V.z1 + 0.07, V.spanZ], V.h, 0.36);
}
const edgeTo = (z0, z1, toward) => (toward < (z0 + z1) / 2 ? z0 + 0.06 : z1 - 0.06); // 指针落在靠着对方的那条边上

// ───────────── log：有记录的那种画成一条带子；没有记录的照旧 ─────────────
const axis = VIEWS.log;
CAPS.logRecords = true;
VIEWS.log = {
  ...axis,
  make(V) {
    const { K, e } = V, [a, b] = e.range, B = e.blockSize;
    V.recs = !!B || V.ops.some((q) => q.op === 'append');
    if (!V.recs) return axis.make(V);
    V.h = V.h0 = 0.18;
    slab(V, V.h, PAPER);
    headIn(V, V.h + 0.012, e.kind || 'log');
    lanes(V, e.sub ? 1.5 : 1.12, 0.95);
    V.at = (v) => -V.W / 2 + 0.55 + (V.W - 1.1) * (v - a) / (b - a);
    V.val = (x) => a + (x + V.W / 2 - 0.55) / (V.W - 1.1) * (b - a);
    V.hue = {};
    for (const q of V.ops) if (q.op === 'append') V.hue[q.id] ??= HUES[Object.keys(V.hue).length % 6];
    const mid = (V.z0 + V.z1) / 2;
    put(V, K.box(V.W - 1.1, 0.05, 0.95, '#ebe7da', 0.03, { edges: false }), 0, V.h, mid);
    if (B) for (let k = Math.floor(a / B); k * B < b; k++) { // 块的分界是一道矮墙，块号写在下面
      const p = V.at(Math.max(a, k * B)), q = V.at(Math.min(b, (k + 1) * B));
      if (k * B > a) put(V, K.box(0.06, 0.46, 1.25, '#495057', 0.01, { edges: false }), p, V.h, mid);
      put(V, text(K, `块 ${k}`, 0.29, { ink: C.muted, max: q - p }), (p + q) / 2, V.h + 0.012, V.end + 0.2);
    }
  },
  show(V, x, o) {
    if (!V.recs) return axis.show(V, x, o);
    const { K, e } = V, mid = (V.z0 + V.z1) / 2, blocks = {}, want = {};
    const block = (a, b, h, color) => { const w = V.at(b) - V.at(a), g = K.at(new K.THREE.Group(), (V.at(a) + V.at(b)) / 2, V.h + 0.05, mid); g.add(K.box(Math.max(0.02, w - 0.05), h, 0.95, color, 0.06)); g.userData.w = w; return g; };
    for (const r of x.recs) r.segs.forEach(([a, b], k) => {
      const item = V.isItem(r.who), c = item ? V.who(r.who) : col(V.hue[r.id]), more = k < r.segs.length - 1;
      blocks[`rec:${r.id}/${k}`] = [JSON.stringify([a, b, r.label, more]), () => {
        const g = block(a, b, 0.34, mix(c, '#ffffff', 0.45)), w = g.userData.w - 0.12, less = w - (k ? 0.2 : 0) - (more ? 0.2 : 0), dx = (k ? 0.1 : 0) - (more ? 0.1 : 0), name = (k ? '…' : '') + (r.label ?? r.id), size = `${b - a}${r.who && !item ? ` · ${V.name(r.who)}` : ''}`;
        const two = em(name) * 0.26 <= w; // 字写不下就只写大小
        if (two) g.add(K.at(text(K, name, 0.4, { max: w }), 0, 0.352, -0.2));
        g.add(K.at(text(K, em(size) * 0.22 <= less ? size : b - a, two ? 0.32 : 0.36, { ink: '#3d454e', max: less }), dx, 0.352, two ? 0.22 : 0));
        if (k) g.add(K.at(plate(K, '接', 0.27, mix(c, '#000000', 0.25), { h: 0.24 }), -g.userData.w / 2, 0.3, 0.42)); // 跨在分界上的一块：和前面那段是同一条
        Object.assign(g.userData, { rec: r.id, name: r.label ?? r.id, two });
        return g;
      }, happened(V, o, 'appended').find((q) => q.id === r.id), a];
    });
    for (const [a, b] of x.pads) blocks['pad:' + a] = [String(b), () => { // 填掉的：矮一点，满是斜线
      const g = block(a, b, 0.16, '#e4e2da'), w = g.userData.w - 0.05, d = 0.95;
      for (let c = -d + 0.2; c < w; c += 0.24) { const u = Math.max(0, -c), v = Math.min(d, w - c), bar = stick(K, '#a9a698', 0.02, 0.05); if (v - u < 0.05) continue; span(bar, [c + u - w / 2, u - d / 2], [c + v - w / 2, v - d / 2], 0.17); g.add(bar); }
      const s = `填充 ${b - a}`;
      if (w > 0.45) g.add(K.at(plate(K, em(s) * 0.26 < w ? s : b - a, 0.3, '#ffffff', { ink: C.muted, h: 0.06, max: w - 0.2 }), 0, 0.17, 0));
      return g;
    }, happened(V, o, 'padded').find((q) => q.from === a), a];
    sync(V, Object.fromEntries(Object.entries(blocks).sort(([, p], [, q]) => p[3] - q[3])), o, 'fall'); // 按位置先后落下：先填满块尾，再写下一条

    const cuts = [x.end, ...x.recs.map((r) => r.segs[0][0]), ...x.recs.flatMap((r) => r.segs.slice(1).map((q) => q[0])), ...x.pads.map((p) => p[0]), e.range[1], e.range[0]], done = [];
    for (const v of cuts) { // 偏移：从要紧的写起，挤不下的不写；末尾那个写得重
      const w = em(v) * 0.34 + 0.08, px = V.at(v);
      if (done.some(([q, u]) => Math.abs(q - px) < (u + w) / 2)) continue;
      done.push([px, w]);
      want['off:' + v] = [String(v === x.end), () => K.at(text(K, v, 0.3, { ink: v === x.end ? '#b3400a' : C.muted }), px, V.h + 0.012, V.off)];
    }
    want.n = corner(V, x.end > e.range[0] ? `${x.recs.length} 条 · 末尾 ${x.end}` : '空的');
    sync(V, want, o);
    slide(V, 'end', [V.at(x.end)], o, () => { // 末尾：下一条从这里接着写
      const g = new K.THREE.Group();
      g.add(K.box(0.08, 0.5, 1.05, '#e8590c', 0.02, { edges: false }));
      return g;
    }, (g, [px]) => g.position.set(px, V.h, mid));
    if (x.start > e.range[0]) slide(V, 'gone', [V.at(x.start)], as(o, happened(V, o, 'truncated').pop()), () => {
      const g = new K.THREE.Group();
      g.add(K.solid(new K.THREE.BoxGeometry(1, 0.12, 0.95), '#c9c6bb', { edges: false, opacity: 0.45 }), text(K, '已丢掉', 0.38, { ink: C.muted, max: V.at(x.start) - V.at(e.range[0]) }));
      return g;
    }, (g, [px]) => {
      const x0 = V.at(e.range[0]), w = Math.max(0.001, px - x0), m = (x0 + px) / 2;
      g.children[0].position.set(m, V.h + 0.12, mid); g.children[0].scale.x = w;
      g.children[1].position.set(m, V.h + 0.26, mid);
    }, [V.at(e.range[0])]);
    marks(V, x, o, V.at);
  },
  read(V) {
    const out = axis.read(V);
    if (!V.recs) return out;
    const ends = (g) => { const b = new V.K.THREE.Box3().setFromBufferAttribute(g.children[0].geometry.attributes.position); return [near(V.val(g.position.x + b.min.x - 0.025)), near(V.val(g.position.x + b.max.x + 0.025))]; };
    const recs = {}, gone = keyed(V, 'gone')[0];
    for (const g of keyed(V, 'rec:').sort((a, b) => a.position.x - b.position.x)) {
      const t = texts(g), r = recs[g.userData.rec] ??= { name: g.userData.name, segs: [], hues: [] }, m = g.children[0].material, hue = (m.userData.was ? m.userData.was.color : m.color).getHexString();
      if (g.userData.two) r.name = t[0].replace(/^…/, '');
      r.segs.push([...ends(g), parseInt(t[g.userData.two ? 1 : 0], 10), t.includes('接')]);
      if (!r.hues.includes(hue)) r.hues.push(hue);
    }
    for (const r of Object.values(recs)) r.hues = r.hues.length;
    return { ...out, recs, pads: keyed(V, 'pad:').map(ends).sort((a, b) => a[0] - b[0]), gone: gone ? near(V.val(gone.children[0].position.x + gone.children[0].scale.x / 2)) : null, end: near(V.val(keyed(V, 'end')[0].position.x)), n: keyed(V, 'n').flatMap(texts).join('|') };
  },
  spot(V, at, toward) {
    if (at === undefined) return [0, V.h, 0];
    const L = keyed(V, 'rec:').filter((g) => !g.userData.leaving && g.userData.rec === at), x0 = Math.min(...L.map((g) => g.position.x - g.userData.w / 2)), x1 = Math.max(...L.map((g) => g.position.x + g.userData.w / 2));
    return [(x0 + x1) / 2, V.h + 0.4, edgeTo(V.z0, V.z1, toward)];
  },
  find(V, x) { const g = V.recs && keyed(V, 'rec:').find((q) => Math.abs(x - q.position.x) <= q.userData.w / 2 + 1e-6); return g ? g.userData.rec : null; },
};

// ───────────── record：一根长条按字段切开 ─────────────
const FIELD = 1.2; // 字段的前后有多宽
// 每个字段画多宽：按大小分，但不窄过写在里面的字（和 2D 的 fieldLay 同一个排法）
function fieldLay(V, F, pre, base) {
  const W = V.W - 0.7, unit = V.e.unit || '字节', least = 0.85, wide = (s, size) => em(s) * size / 0.88;
  const want = F.map((f) => Math.min(3.4, Math.max(least, 0.24 + Math.max(wide(f.label, 0.31), wide(`${f.size} ${unit}`, 0.27), ...V.ops.filter((q) => q.op === 'write' && q.field === pre + f.id).map((q) => wide(q.v, 0.38))))));
  const need = want.reduce((a, b) => a + b, 0);
  let ws;
  if (need >= W) { const k = (W - least * F.length) / (need - least * F.length || 1); ws = want.map((v) => least + (v - least) * k); }
  else for (const fixed = new Set(); ;) {
    const rest = W - want.reduce((a, v, i) => a + (fixed.has(i) ? v : 0), 0), all = F.reduce((a, f, i) => a + (fixed.has(i) ? 0 : f.size), 0), i = F.findIndex((f, j) => !fixed.has(j) && f.size / all * rest < want[j] - 1e-6);
    if (i < 0) { ws = F.map((f, j) => (fixed.has(j) ? want[j] : f.size / all * rest)); break; }
    fixed.add(i);
  }
  const dense = Math.max(...F.map((f, i) => ws[i] / f.size));
  let x = -W / 2, at = base;
  const L = F.map((f, i) => { const q = { f, i, path: pre + f.id, x, w: ws[i], at, cut: ws[i] / f.size < 0.1 * dense }; x += ws[i]; at += f.size; return q; });
  const first = (hit) => L.find(hit) || L[L.length - 1];
  return {
    L, end: at,
    x: (v) => { const q = first((p) => v <= p.at + p.f.size); return q.x + q.w * (v - q.at) / q.f.size; },
    val: (px) => { const q = first((p) => px <= p.x + p.w + 1e-6); return q.at + q.f.size * (px - q.x) / q.w; },
  };
}
// 折断：一道锯齿形的缝，两边描边
function rip(K, h) {
  const T = K.THREE, g = new T.Group(), zig = [[0.1, -0.5], [-0.1, -0.2], [0.12, 0.08], [-0.08, 0.5]].map(([x, z]) => [x, z * (FIELD + 0.04)]);
  for (const [dx, w, c, up] of [[-0.1, 0.05, '#495057', 0.03], [0.1, 0.05, '#495057', 0.03], [0, 0.16, PAPER, 0.02]]) {
    const geo = new T.ExtrudeGeometry(new T.Shape([...zig.map(([x, z]) => new T.Vector2(x + dx - w / 2, -z)), ...[...zig].reverse().map(([x, z]) => new T.Vector2(x + dx + w / 2, -z))]), { depth: h + up, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    g.add(K.solid(geo, c, { edges: false }));
  }
  return g;
}
// 一行字段要摆的东西，交给 sync；z 是这一行的中间
function fields(V, x, lay, z, hue0) {
  const { K } = V, unit = V.e.unit || '字节', want = {};
  lay.L.forEach((q, i) => {
    const val = String(x.vals[q.path] ?? (q.f.fields || []).map((f) => x.vals[`${q.path}.${f.id}`]).filter((v) => v != null).join(' · ')); // 外层没写、里层写了：显示里层的几个
    want['f:' + q.path] = [val, () => {
      const g = K.at(new K.THREE.Group(), q.x + q.w / 2, V.h, z), h = val ? 0.34 : 0.16, c = col(HUES[(hue0 + i) % 6]), w = q.w - 0.12, size = `${q.f.size} ${unit}`, P = g.userData.parts = {};
      const line = (name, s, sz, dz, opt) => { P[name] = text(K, s, sz, opt); g.add(K.at(P[name], 0, h + 0.012, dz)); };
      g.add(K.box(q.w - 0.05, h, FIELD, mix(c, '#ffffff', val ? 0.55 : 0.88), 0.05));
      line('label', q.f.label, 0.31, -0.43, { ink: '#3d454e', max: w });
      if (val) line('val', val, 0.4, -0.02, { max: q.cut ? q.w - 1.1 : w });
      line('size', em(size) * 0.2 <= w ? size : q.f.size, 0.27, 0.43, { ink: '#3d454e', max: w });
      if (q.cut) g.add(K.at(rip(K, h), q.w / 2 - 0.35, 0, 0));
      P.off = text(K, q.at, 0.29, { ink: C.muted, max: Math.min(q.w, i ? lay.L[i - 1].w : q.w) - 0.06 });
      g.add(K.at(P.off, -q.w / 2, 0.012, FIELD / 2 + 0.2));
      Object.assign(g.userData, { path: q.path, w: q.w });
      return g;
    }];
  });
  const last = lay.L[lay.L.length - 1];
  want.total = [String(lay.end), () => K.at(text(K, lay.end, 0.29, { ink: C.muted, max: last.w - 0.06 }), last.x + last.w, V.h + 0.012, z + FIELD / 2 + 0.2)];
  return want;
}
const readFields = (V) => Object.fromEntries(keyed(V, 'f:').sort((a, b) => a.position.x - b.position.x).map((g) => { const { label, val, size, off } = g.userData.parts, said = (t) => (t ? t.userData.text : ''); return [g.userData.path, [said(label), parseInt(said(size), 10), +said(off), said(val)]]; }));

VIEWS.record = {
  make(V) {
    const { e } = V;
    V.h = V.h0 = 0.18;
    slab(V, V.h, PAPER);
    headIn(V, V.h + 0.012, e.kind || 'record');
    const top = e.sub ? 1.45 : 1.02;
    lanes(V, top, FIELD);
    const spare = V.D / 2 - V.end - (e.fields.some((f) => f.fields) ? 0.58 + FIELD + 0.4 : 0); // 前面还空着多少
    if (spare > 0) lanes(V, top + Math.min(0.28, spare), FIELD); // 字段有厚度，斜着看会挡住紧挨在后面的标题：有空就往前让一点
    V.zy = V.end + 0.58; // 展开的那一根从哪里开始
    V.lay = fieldLay(V, e.fields, '', 0);
    V.inner = Object.fromEntries(V.lay.L.filter((q) => q.f.fields).map((q) => [q.path, fieldLay(V, q.f.fields, q.path + '.', q.at)]));
    const s = `共 ${V.lay.end} ${e.unit || '字节'}`;
    V.total = corner(V, s)[1]();
    V.group.add(V.total);
  },
  show(V, x, o) {
    const { K } = V, open = x.open, key = 'zoom:' + open;
    sync(V, fields(V, x, V.lay, (V.z0 + V.z1) / 2, 0), o);
    if (open) { // 从被展开的那一段下面长出来，拉到整行宽
      const q = V.lay.L.find((p) => p.path === open), W = V.W - 0.7;
      const g = slide(V, key, [1], o, () => {
        const obj = new K.THREE.Group(), box = new K.THREE.Group(), lines = [stick(K, C.muted), stick(K, C.muted)];
        obj.add(box, ...lines);
        Object.assign(obj.userData, { box, lines });
        return obj;
      }, (obj, [k]) => {
        const l = lerp(q.x, -W / 2, k), r = lerp(q.x + q.w, W / 2, k), { box, lines } = obj.userData;
        box.position.x = (l + r) / 2; box.scale.x = (r - l) / W;
        span(lines[0], [q.x + 0.03, V.end + 0.22], [l + 0.03, V.zy], V.h + 0.34); span(lines[1], [q.x + q.w - 0.03, V.end + 0.22], [r - 0.03, V.zy], V.h + 0.34);
      }, [0]);
      sync({ ...V, dyn: g.userData.box }, fields(V, x, V.inner[open], V.zy + FIELD / 2, q.i + 1), o);
    }
    retire(V, 'zoom:', new Set([key]), o);
    marks(V, x, o, V.lay.x);
  },
  read(V) {
    const z = keyed(V, 'zoom:')[0], val = (px) => near(V.lay.val(px)), L = keyed(V, 'f:');
    let open = null;
    if (z) { // 两根线的上端夹着哪个字段，展开的就是哪个
      const [a, b] = z.userData.lines.map((l) => l.position.x - Math.cos(l.rotation.y) * l.scale.x / 2), g = L.find((q) => Math.abs((a + b) / 2 - q.position.x) < q.userData.w / 2);
      open = [g.userData.path, readFields({ dyn: z.userData.box })];
    }
    return {
      fields: readFields(V), open, total: parseInt(texts(V.total)[0].slice(2), 10),
      cur: Object.fromEntries(keyed(V, 'cur:').map((g) => [g.userData.key.slice(4), val(g.userData.q[0])])),
      spans: readBands(V, (q) => [val(q[0]), val(q[1])]),
    };
  },
  spot(V, at, toward) {
    if (at === undefined) return [0, V.h, 0];
    const top = V.lay.L.find((q) => q.path === at), q = top || V.inner[at.split('.')[0]].L.find((p) => p.path === at), z0 = top ? V.z0 : V.zy;
    return [q.x + q.w / 2, V.h + 0.36, edgeTo(z0, z0 + FIELD, toward)];
  },
  box(V, at) { // 里层的字段收着时，就是装着它的那个外层字段
    const out = at.split('.')[0], open = at !== out && keyed(V, 'zoom:' + out).some((g) => !g.userData.leaving), q = (open ? V.inner[out].L.find((p) => p.path === at) : V.lay.L.find((p) => p.path === out));
    const drawn = keyed(open ? { dyn: keyed(V, 'zoom:' + out).find((g) => !g.userData.leaving).userData.box } : V, 'f:' + q.path).find((g) => g.userData.key === 'f:' + q.path && !g.userData.leaving);
    return { x: q.x + q.w / 2, z: (open ? V.zy : V.z0) + FIELD / 2, w: q.w, d: FIELD + 0.2, y: V.h + (drawn.userData.parts.val ? 0.34 : 0.16) }; // 描在字段外面一点，不压着前沿那行大小
  },
  find(V, x, z) {
    const zoom = keyed(V, 'zoom:').find((g) => !g.userData.leaving), L = zoom && z > (V.z1 + V.zy) / 2 ? V.inner[zoom.userData.key.slice(5)].L : V.lay.L, q = L.find((p) => x >= p.x && x <= p.x + p.w);
    return q ? q.path : null;
  },
};

// ───────────── callstack：帧往上摞。每一块比下面那块往里缩一截，露出下面那块写字的一条 ─────────────
const RISE = 0.26, TREAD = 0.6, DEEP = 0.85; // 一帧多厚；往里缩多少；一块板子前后多宽
VIEWS.callstack = {
  make(V) {
    const { e } = V;
    V.h0 = 0.18;
    slab(V, V.h0, PAPER);
    headIn(V, V.h0 + 0.012, e.kind || 'call stack');
    V.fit = Math.max(1, Math.floor((V.D - 1.59) / 0.774)); // 厚度在画面上也占地方，一帧一共占 0.774；摞满了也不挡标题
    V.h = V.h0 + RISE * V.fit;
    V.front = V.D / 2 - 0.2;
  },
  show(V, x, o) {
    // 一拍里几次调用、返回、出错：从最后的样子照着操作和事件倒推出每一次之后栈里有谁，再一次一次演
    const known = (id) => { const g = keyed(V, 'frm:').find((q) => q.userData.id === id), c = V.ops.find((q) => q.op === 'call' && q.id === id); return g ? g.userData.f : c ? { id, fn: c.fn, vars: { ...c.vars } } : { id, ...(V.e.frames || []).find((f) => f.id === id) }; };
    const acts = [];
    let F = x.frames;
    for (const [q, op] of [...o.beat.entries()].map(([op, q]) => [q, op]).filter(([q]) => q.ent === V.e.id).reverse()) {
      const ev = happened(V, o, 'returned', 'unwound').find((v) => v.op === op), gone = !ev ? [] : ev.ev === 'returned' ? [ev.frame] : ev.gone;
      acts.unshift({ frames: F, gone, ev, err: ev && ev.ev === 'unwound', lost: ev && ev.caughtBy === null, v: q.v, ms: gone.length ? gone.length * (ev.ev === 'unwound' ? 520 : 380) + (q.v == null ? 400 : 1000) : 650 });
      F = q.op === 'call' ? F.slice(0, -1) : [...F, ...[...gone].reverse().map(known)];
    }
    if (acts.length < 2) return this.pose(V, x.frames, acts[0] || { gone: [], lost: x.last && x.last.op === 'throw' && !x.last.catch, v: x.last && x.last.v }, o);
    const p = pace(o, acts.reduce((a, q) => a + q.ms, 0));
    acts.reduce((t, q) => { later(p, t, () => this.pose(V, q.frames, q, p)); return t + q.ms; }, 0);
  },
  pose(V, F, act, o) { // act：这一下弹掉了谁、是哪条事件、是不是出错、带着什么值
    const { K, W } = V, n = F.length, hide = n > V.fit ? n - V.fit + 1 : 0, keep = new Set(F.slice(hide).map((f) => 'frm:' + f.id));
    const levelAt = (l) => [V.h0 + RISE * l, V.front - TREAD * l];
    const place = (g, [y, z]) => g.position.set(0, y, z);
    const room = W - 1.05, wide = (s, sz) => em(s) * sz / 0.88;
    const lineOf = (f, run) => { // 一帧上的两段字各占多宽：函数名在左，局部变量在右，挤的时候各让一点
      const vars = Object.entries(f.vars).map(([k, v]) => `${k}: ${v}`).join(' · '), sz = run ? 0.42 : 0.37, a = wide(f.fn, sz), b = vars ? wide(vars, sz) : 0;
      const left = Math.min(a, vars ? Math.max(room * 0.45, room - b - 0.2) : room);
      return { vars, sz, left, right: Math.min(b, room - left - 0.2) };
    };
    const dress = (g, f, how) => { // 一帧的样子：停着的暗，在跑的亮、厚、字大，被异常弹掉的红
      const sig = JSON.stringify([f, how]);
      if (g.userData.shown === sig) return;
      if (g.userData.card) drop(K, g.userData.card);
      const card = new K.THREE.Group(), run = how === 'run', h = run ? RISE + 0.14 : RISE, { vars, sz, left, right } = lineOf(f, run), ink = how === 'err' ? '#ffffff' : run ? C.ink : '#4a525c';
      card.add(K.at(K.box(W - 0.5, h, DEEP, how === 'err' ? C.c5 : run ? '#ffd27a' : '#dde3ea', 0.08), 0, 0, -DEEP / 2), K.at(text(K, f.fn, sz, { ink, align: 'l', max: left }), -W / 2 + 0.6, h + 0.012, -TREAD / 2));
      if (run) card.add(K.at(K.box(0.14, h + 0.02, DEEP, '#e8590c', 0.02, { edges: false }), -W / 2 + 0.32, 0, -DEEP / 2 + 0.01));
      if (vars) card.add(K.at(text(K, vars, sz, { ink, align: 'r', max: right }), W / 2 - 0.45, h + 0.012, -TREAD / 2));
      g.add(card);
      Object.assign(g.userData, { card, shown: sig, id: f.id, f, run });
    };
    // 弹掉的（事件说的）：从最上面一帧一帧走
    const gap = act.err ? 520 : 380, gone = keyed(V, 'frm:').filter((g) => !g.userData.leaving && !keep.has(g.userData.key));
    const popped = act.gone.map((id) => gone.find((g) => g.userData.id === id)).filter(Boolean), wait = popped.length * gap;
    gone.forEach((g) => { g.userData.leaving = true; });
    popped.forEach((g, i) => {
      const from = g.position.clone();
      o.play(gap - 20, (k) => {
        if (act.err) dress(g, g.userData.f, 'err');
        g.position.set(from.x + (act.err ? 1.4 * k * k : 0), from.y + 0.9 * k, from.z);
        g.userData.fade = 1 - k * k;
        if (k === 1) drop(K, g);
      }, i * gap, act.ev);
    });
    for (const g of gone) if (!popped.includes(g)) o.play(320, (k) => { g.userData.fade = 1 - k; if (k === 1) drop(K, g); }); // 太深了：缩进“+n 帧”里

    F.forEach((f, i) => {
      if (i < hide) return;
      const [y, z] = levelAt(hide ? i - hide + 1 : i), how = i === n - 1 ? 'run' : 'rest', to = [y, z];
      const g = slide(V, 'frm:' + f.id, to, o, () => { const obj = new K.THREE.Group(); dress(obj, f, how); return obj; }, place, [y + 1.3, z]);
      const { left, right } = lineOf(f, how === 'run'), free = room - left - right;
      g.userData.to = [free > 0.6 ? -W / 2 + 0.6 + left + free / 2 : -W / 2 + 0.42, y, z]; // 指针落在两段字中间的空处（不管它是不是还在路上）
      later(o, wait, () => dress(g, f, how));
    });
    const lost = act.lost, want = { n: corner(V, `${n} 帧`) };
    const floor = (s, color, ink) => [s, () => { const g = K.at(new K.THREE.Group(), 0, V.h0, V.front); g.add(K.at(K.box(W - 0.5, RISE, DEEP, color, 0.08), 0, 0, -DEEP / 2), K.at(text(K, s, 0.4, { ink, max: W - 1 }), 0, RISE + 0.012, -TREAD / 2)); return g; }];
    if (hide) want.deep = floor(`…+${hide} 帧`, '#c3cad2', '#4a525c');
    if (lost) want.lost = floor(`✕ ${act.v}：没人接`, C.c5, '#ffffff');
    if (!n && !lost) want.empty = ['', () => K.at(text(K, '空的', 0.36, { ink: C.faint }), 0, V.h0 + 0.012, V.front - TREAD / 2)];
    sync(V, want, o, 'fade', wait);

    if (!o.play || !n || !popped.length) return;
    const [y, z] = levelAt(hide ? n - hide : n - 1), say = (s, c) => plate(K, s, 0.38, c, { h: 0.24 });
    const flash = (c, delay) => passing(V, o, K.box(W - 0.2, RISE, DEEP + 0.3, c, 0.1, { edges: false }), 1000, (m, k) => { m.position.set(0, y + 0.04, z - DEEP / 2); m.userData.fade = 1 - k; }, delay); // 板子四周露出的一圈，不盖住字
    if (act.err) {
      passing(V, o, say(`${act.v}`, C.c5), wait + 200, (g, k) => g.position.set(0, lerp(y + RISE * popped.length, y, k) + 0.75, lerp(z - TREAD * popped.length, z, k) - TREAD / 2));
      flash(C.c5, wait + 200);
    } else if (act.v != null) { // 返回值落到下面那一帧上
      passing(V, o, say(`返回 ${act.v}`, C.c6), 750, (g, k) => g.position.set(W / 2 - 1.8, y + lerp(1.6, 0.45, k), z - TREAD / 2), 150);
      flash(C.c6, 900);
    }
  },
  read(V) {
    const L = keyed(V, 'frm:').sort((a, b) => a.position.y - b.position.y), said = (k) => keyed(V, k).flatMap(texts).join('|');
    return {
      frames: L.map((g) => { const [fn, vars] = texts(g); return [g.userData.id, fn, vars || '']; }),
      run: L.filter((g) => g.userData.run).map((g) => g.userData.id), topmost: L.length ? L[L.length - 1].userData.id : null,
      n: said('n'), folded: said('deep'), lost: said('lost'),
    };
  },
  spot(V, at) {
    if (at === undefined) return [0, V.h, 0];
    const g = keyed(V, 'frm:').find((q) => !q.userData.leaving && q.userData.id === at), [x, y, z] = g ? g.userData.to : [0, V.h0, V.front];
    return [x, y + RISE + 0.14, z - TREAD / 2];
  },
  find(V, x, z) { const L = keyed(V, 'frm:').filter((g) => !g.userData.leaving), g = L.find((q) => Math.abs(z - q.position.z + TREAD / 2) < TREAD / 2); return g ? g.userData.id : null; },
};
