// 循环、流水线、分派和状态机：loop、pipeline、dispatch、statemachine 的 3D 画法。只有画法，没有规矩：状态是构建时算好的。
// 接口和共用的小工具见 ../scene_views.js 开头和 ../references/scene-player.md。
import { VIEWS, C, U, em, lerp, pick, text, texts, sync, slide, keyed, retire, slab, put, drop, happened, as, later, pace, gap, layer } from '../scene_views.js';

const HOT = '#e8590c', LIT = '#ffd8a8', PLAIN = '#f1f3f5', PLATE = '#343a40', WAY = '#868e96'; // 此刻在哪：和栈的“顶”、时间线的“现在”同一个颜色
const Y = 0.18; // 底板的上表面
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wide = (s, size) => em(s) * size / 0.88; // 一行字多宽

// 底板和标题：类别和标题写在一行；V.top 是标题占掉的深度
function board(V, kind) {
  const { K, e, W, D } = V;
  slab(V, Y, '#fffdf8');
  const k = put(V, text(K, kind, 0.29, { ink: C.muted, align: 'l' }), -W / 2 + 0.28, Y + 0.012, -D / 2 + 0.38), x = k.userData.w + 0.4;
  put(V, text(K, e.title, 0.42, { align: 'l', max: W - 0.3 - x }), -W / 2 + x, Y + 0.012, -D / 2 + 0.36);
  if (e.sub) put(V, text(K, e.sub, 0.3, { ink: C.muted, align: 'l', max: W - 0.5, bold: false }), -W / 2 + 0.28, Y + 0.012, -D / 2 + 0.85);
  V.top = e.sub ? 1.2 : 0.8;
}
// 一个亮点沿曲线走过去，放完不留
function bead(V, o, curve, ms) {
  const m = V.K.solid(new V.K.THREE.SphereGeometry(0.2, 20, 14), HOT, { edges: false, glow: 0.5 });
  V.dyn.add(m);
  o.play(ms, (k) => { m.position.copy(curve.getPointAt(k)); if (k === 1) drop(V.K, m); });
}
// 平躺的箭头，尖在原点，朝 (dx, dz)
function tip(K, c, dx, dz, r = 0.17) {
  const T = K.THREE, g = new T.ConeGeometry(r, r * 2.1, 16); g.translate(0, -r * 1.05, 0);
  const m = K.solid(g, c, { edges: false });
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(dx, 0, dz).normalize());
  return m;
}
// 斜对着人的一块牌子，中心在原点
function plaque(K, s, w, size, back, ink) {
  const g = new K.THREE.Group();
  g.rotation.x = 0.6;
  g.add(K.at(K.box(w, 0.08, size * 1.45, back, 0.08), 0, -0.08, 0), K.at(text(K, s, size, { ink, max: w - 0.12 }), 0, 0.012, 0));
  return g;
}
const nearest = (list, p, of) => list.reduce((a, b) => { const d = (q) => { const [x, z] = of(q); return Math.hypot(x - p.x, z - p.z); }; return d(b) < d(a) ? b : a; });
const along = (list, by) => [...list].sort((a, b) => by(a) - by(b)); // 按画出来的位置排
const lit = (list, on) => list.filter((g) => g.userData[on]).map((g) => g.userData.key.replace(/^\w+:/, ''));

// ───────────── loop：一圈跑道，站台在跑道上，执行者那块棋子顺时针走；圈中间一块牌子写第几圈 ─────────────
const STOP = 1.36, SPOT = 0.39; // 站台多深：后半边写站名，前半边停棋子
VIEWS.loop = {
  make(V) {
    const { K, e, W, D } = V, T = K.THREE, S = e.stations, n = S.length;
    board(V, e.kind || 'loop');
    V.by = e.by ? V.name(e.by) : '当前';
    const w = V.sw = Math.min(clamp(Math.max(...S.map((s) => wide(s.label, 0.42) + 0.3), wide(V.by, 0.36) + 0.85), 1.6, 3), (W - 2.85) / 2);
    const rx = (W - 0.4 - w) / 2, ry = (D - V.top - 0.15 - STOP) / 2, cz = V.cz = (V.top - 0.15) / 2;
    V.at = (v) => [rx * Math.sin(2 * Math.PI * v / n), cz - ry * Math.cos(2 * Math.PI * v / n)];
    const ring = new T.Shape(), hole = new T.Path();
    ring.absellipse(0, 0, rx + 0.24, ry + 0.24, 0, 2 * Math.PI); hole.absellipse(0, 0, rx - 0.24, ry - 0.24, 0, 2 * Math.PI); ring.holes.push(hole);
    const track = new T.ExtrudeGeometry(ring, { depth: 0.08, bevelEnabled: false, curveSegments: 64 }); track.rotateX(-Math.PI / 2);
    put(V, K.solid(track, '#dee2e6'), 0, Y, cz);
    const under = (v, k) => { const [x, z] = V.at(v), [a, b] = V.at(k); return Math.abs(x - a) < w / 2 && Math.abs(z - b) < STOP / 2; };
    for (let k = 0; k < n; k++) { // 两站之间露出来的那一截跑道，正中一个箭头
      let a = k, b = k + 1;
      while (a < b && under(a, k)) a += 0.01;
      while (a < b && under(b, k + 1)) b -= 0.01;
      const m = (a + b) / 2, [x0, z0] = V.at(m - 0.02), [x1, z1] = V.at(m + 0.02), d = Math.hypot(x1 - x0, z1 - z0);
      put(V, tip(K, '#495057', x1 - x0, z1 - z0, 0.2), x1 + (x1 - x0) / d * 0.2, Y + 0.16, z1 + (z1 - z0) / d * 0.2);
    }
    // 中间那块牌子
    const room = 2 * (rx - w / 2) - 0.3, sw = V.sign = clamp(room, 1.6, 3.4);
    V.face = (obj) => { obj.rotation.x = 0.4; return K.at(obj, 0, Y + 0.32, cz); };
    const stand = V.face(new T.Group());
    stand.add(K.at(K.box(sw, 0.14, 1.6, PLATE, 0.18), 0, -0.14, 0));
    V.group.add(stand);
    V.h = 0.55;
  },
  show(V, x, o) {
    const { K, e } = V, S = e.stations.map((s) => s.id), n = S.length, E = happened(V, o, 'skipped', 'newRound', 'arrived', 'left');
    const all = E.reduce((a, q) => a + ({ arrived: 700, newRound: 200 }[q.ev] || 0), 0), p = pace(o, all + 400), pale = lit(keyed(layer(V, 'stops'), 'stop:').filter((g) => !g.userData.leaving), 'pale'); // 现在画着的、这一圈跳过了的
    const paint = (at, skipped, evs = []) => sync(layer(V, 'stops'), Object.fromEntries(e.stations.map((s, k) => {
      const on = s.id === at, pale = skipped.includes(s.id), h = pale ? 0.1 : 0.24;
      return ['stop:' + s.id, [`${on}${pale}`, () => { // 这一圈被跳过的：矮下去、褪色
        const g = new K.THREE.Group(), [px, pz] = V.at(k);
        g.add(K.box(V.sw, h, STOP, pale ? '#f4f1ea' : on ? LIT : '#ffffff', 0.18, { edges: !pale }));
        g.add(K.at(text(K, s.label, 0.42, { ink: pale ? '#b9b6ad' : C.ink, max: V.sw - 0.16 }), 0, h + 0.012, -0.36));
        g.add(K.at(K.box(V.sw - 0.24, 0.02, 0.46, pale ? '#ece8de' : on ? '#ffc078' : '#e9ecef', 0.2, { edges: false }), 0, h, SPOT));
        Object.assign(g.userData, { on, pale });
        return K.at(g, px, Y + 0.02, pz);
      }, evs.find((q) => q.stations.includes(s.id))]];
    })), p);
    const say = (big, small = '') => sync(layer(V, 'sign'), { sign: [big + small, () => {
      const g = new K.THREE.Group();
      g.add(K.at(text(K, big, 0.66, { ink: '#ffffff', max: V.sign - 0.2 }), 0, 0.012, small ? -0.24 : 0));
      if (small) g.add(K.at(text(K, small, 0.4, { ink: '#ffd43b', max: V.sign - 0.2 }), 0, 0.012, 0.44));
      return V.face(g);
    }] }, p);
    const round = (r, skipped) => say(`第 ${r} 圈`, skipped.length ? `跳过 ${skipped.length} 站` : '');
    const land = () => { paint(x.at, x.skipped); if (x.stopped) say('已退出', `走了 ${x.round} 圈`); else if (x.round) round(x.round, x.skipped); else say('还没开始'); };
    const ride = (at, r, evs) => slide(V, 'mark', [(r - 1) * n + S.indexOf(at)], as(p, evs), () => { // 一共走过几站：所以总是顺时针
      const g = new K.THREE.Group(), w = V.sw - 0.2;
      g.add(K.box(w, 0.13, 0.48, HOT, 0.2), K.at(text(K, V.by, 0.36, { ink: '#ffffff', max: w - 0.6 }), 0.2, 0.142, 0));
      g.add(K.at(K.cyl(0.17, 0.36, HOT, { rTop: 0.09, edges: false }), -w / 2 + 0.24, 0.13, 0), K.at(K.solid(new K.THREE.SphereGeometry(0.14, 20, 14), HOT, { edges: false }), -w / 2 + 0.24, 0.57, 0));
      return g;
    }, (g, [v]) => { const [px, pz] = V.at(v); g.position.set(px, Y + 0.28, pz + SPOT); });
    if (!E.length) { if (x.at !== null) ride(x.at, x.round); return land(); }
    let t = 0, gone = pale, skips = [], turn = []; // skips、turn：还没演的跳过、新一圈，等棋子动的时候一起演
    E.forEach((q, i) => { // 一件一件演：先跳过的先淡掉，棋子再动，到了站台才亮
      const next = E[i + 1], last = i === E.length - 1, now = t;
      if (q.ev === 'skipped') {
        const list = gone = [...gone, ...q.stations];
        if (next && next.ev === 'newRound') { later(p, now, () => { paint(null, list, [q]); round(next.round - 1, list); }); t += 500; } else skips.push(q); // continue：这一圈剩下的站先淡掉
      }
      if (q.ev === 'newRound') { gone = []; turn = [q]; if (i && E[i - 1].ev === 'skipped') t += 200; }
      if (q.ev === 'arrived') {
        const list = gone, late = skips, both = [...turn, q]; // 新的一圈就是棋子跨过起点的这一段，和到站是同一段
        skips = []; turn = [];
        later(p, t, () => { paint(null, list, late); ride(q.station, q.round, both); });
        t += 700;
        later(p, t - 50, () => { if (last) land(); else { paint(q.station, list); round(q.round, list); } });
      }
      if (q.ev === 'left') later(p, now, () => { land(); retire(V, 'mark', new Set(), as(p, q)); });
    });
  },
  read(V) {
    const mark = keyed(V, 'mark'), stops = keyed(layer(V, 'stops'), 'stop:'), ids = V.e.stations.map((s) => s.id);
    return {
      at: mark.map((g) => ids[nearest(ids.map((_, k) => k), { x: g.position.x, z: g.position.z - SPOT }, V.at)]), by: mark.map((g) => texts(g).join('')),
      stops: along(stops, (g) => (Math.atan2(g.position.x, V.cz - g.position.z) + 2 * Math.PI + 0.01) % (2 * Math.PI)).map((g) => texts(g).join('')), // 从最后面那一站起顺时针
      on: lit(stops, 'on'), pale: lit(stops, 'pale').sort(), sign: keyed(layer(V, 'sign'), 'sign').flatMap(texts),
    };
  },
};

// ───────────── pipeline：一条传送带，每个阶段一个工位，后面立着写阶段名的门楣。onion：里外两条带子，最里面那个工位把它们连起来 ─────────────
VIEWS.pipeline = {
  make(V) {
    const { K, e, W, D } = V, T = K.THREE, n = e.stages.length, last = n - 1, L = e.onion ? 1.5 : 0.65, gap = 0.65, end = e.onion ? 0.3 : 0.65;
    board(V, (e.kind || 'pipeline') + (e.exclusive ? ' · 一段一个' : ''));
    V.h = Y + 0.3;
    const w = V.pw = (W - L - end - gap * last) / n, z0 = -D / 2 + V.top + 0.6, z1 = D / 2 - 0.15, half = (z1 - z0) / 2;
    V.x = (i) => -W / 2 + L + i * (w + gap) + w / 2;
    V.lane = (i, dir) => (e.onion && i < last ? [dir === 'out' ? z1 - half / 2 : z0 + half / 2, half] : [z0 + half, 2 * half]); // [正中的 z, 多深]
    const belt = (a, b, z) => { // 带子：一条带面、两条边梁
      const wd = Math.min(1, half - 0.2);
      put(V, K.box(b - a, 0.06, wd, '#e9ecef', 0.05, { edges: false }), (a + b) / 2, Y, z);
      for (const s of [-1, 1]) put(V, K.box(b - a, 0.16, 0.07, WAY, 0.02, { edges: false }), (a + b) / 2, Y, z + s * wd / 2);
    };
    const ways = e.onion ? ['in', 'out'] : ['in'];
    for (const d of ways) {
      const z = V.lane(0, d)[0], s = d === 'in' ? 1 : -1;
      belt(-W / 2 + 0.12, e.onion ? V.x(last) : W / 2 - 0.12, z);
      for (let i = 0; i < last; i++) put(V, tip(K, '#495057', s, 0, 0.2), V.x(i) + w / 2 + gap / 2 + s * 0.2, Y + 0.24, z);
      if (e.onion) put(V, text(K, d === 'in' ? '进去 →' : '← 出来', 0.38, { ink: '#495057', max: L - 0.2 }), -W / 2 + L / 2 + 0.04, Y + 0.072, z);
      else for (const x of [-W / 2 + 0.55, W / 2 - 0.15]) put(V, tip(K, '#495057', 1, 0, 0.2), x, Y + 0.24, z);
    }
    V.signs = [];
    e.stages.forEach((s, i) => {
      put(V, K.box(w, 0.12, z1 - z0, '#dee2e6', 0.12), V.x(i), Y, z0 + half);
      for (const k of [-1, 1]) put(V, K.box(0.1, 0.24, 0.1, '#495057', 0.02), V.x(i) + k * (w / 2 - 0.12), Y, z0 - 0.2);
      V.signs.push(put(V, plaque(K, s.label, w, 0.42, '#495057', '#ffffff'), V.x(i), Y + 0.31, z0 - 0.2));
    });
    if (e.onion) { // 最里面那个工位上的掉头箭头。画在垫子上面，Item 停在弯里
      const zi = V.lane(0, 'in')[0], zo = V.lane(0, 'out')[0], r = (zo - zi) / 2, x0 = V.x(last) - w / 2 + 0.3, x1 = V.x(last) + w / 2 - 0.2 - Math.min(r, w / 3), y = Y + 0.24, k = Math.min(r, w / 3) * 1.33;
      const path = new T.CurvePath(), v = (x, z) => new T.Vector3(x, y, z);
      path.add(new T.LineCurve3(v(x0, zi), v(x1, zi))); path.add(new T.CubicBezierCurve3(v(x1, zi), v(x1 + k, zi), v(x1 + k, zo), v(x1, zo))); path.add(new T.LineCurve3(v(x1, zo), v(x0 + 0.3, zo)));
      put(V, K.solid(new T.TubeGeometry(path, 80, 0.05, 8), WAY, { edges: false }), 0, 0, 0);
      put(V, tip(K, WAY, -1, 0, 0.17), x0, y, zo);
    }
  },
  show(V, x, o) { // 占着的那几道亮起来，无名标记一段一段走到位
    V.mark = x.mark;
    const E = happened(V, o, 'turnedBack', 'advanced').filter((q) => q.item === null), p = pace(o, 700 * E.length), at = (m) => m && `${m.dir}.${m.stage}`;
    if (!E.length) return lanes(V, x.mark, o);
    E.forEach((q, i) => later(p, 700 * i, () => lanes(V, i === E.length - 1 ? x.mark : q.ev === 'advanced' ? { stage: q.to, dir: q.dir } : { stage: q.stage, dir: q.auto ? 'in' : 'out' }, p, q.ev === 'turnedBack', q)));
  },
  seat(V, slot, i, sizes) {
    const [dir, id] = cut(slot), k = V.e.stages.findIndex((s) => s.id === id);
    return [V.x(k) + beside(sizes, V.mark && slot === `${V.mark.dir}.${V.mark.stage}`, V.pw)(i), Y + 0.2, V.lane(k, dir)[0] + 0.15];
  },
  read(V) {
    const mark = keyed(V, 'mark'), lanes = keyed(V, 'lane:');
    return {
      stages: along(V.signs, (g) => g.position.x).flatMap(texts), lanes: along(lanes, (g) => g.position.x * 100 + g.position.z).map((g) => g.userData.key.slice(5)), // 从左到右，一个工位里先里后外
      mark: mark.map((g) => [VIEWS.pipeline.find(V, g.position.x, g.position.z), Math.cos(g.children[1].rotation.y) > 0 ? '→' : '←']), on: lanes.filter((g) => g.userData.on).map((g) => VIEWS.pipeline.find(V, g.position.x, g.position.z)).sort(),
    };
  },
  find(V, x, z) {
    const i = pick(V.e.stages.map((_, k) => k), x, V.x), two = V.e.onion && i < V.e.stages.length - 1;
    return (two ? pick(['in', 'out'], z, (d) => V.lane(i, d)[0]) : 'in') + '.' + V.e.stages[i].id;
  },
};
const cut = (slot) => { const d = slot.indexOf('.'); return [slot.slice(0, d), slot.slice(d + 1)]; };
const DISC = 0.62; // 无名标记的直径
// 一道里并排的几个，无名标记（在这一道就）站在最后：第 i 个离工位正中多远
const beside = (sizes, marked, pw) => row([...sizes.map((s) => s.w), ...(marked ? [DISC] : [])], pw - 0.2);
function row(w, room) {
  const all = w.reduce((a, b) => a + b, 0), gap = w.length > 1 ? Math.min(0.14, (room - all) / (w.length - 1)) : 0;
  return (i) => w.slice(0, i).reduce((a, b) => a + b + gap, 0) + w[i] / 2 - (all + gap * (w.length - 1)) / 2;
}
// 占着的那几道亮起来，无名标记站到 m；turn：它在这里掉头；ev：这一下是哪条事件
function lanes(V, m, o, turn, ev) {
  const { K, e } = V, on = new Set([...Object.keys(o.slots).filter((s) => o.slots[s].length), ...(m ? [`${m.dir}.${m.stage}`] : [])]);
  sync(V, Object.fromEntries(e.stages.flatMap((s, i) => (e.onion && i < e.stages.length - 1 ? ['in', 'out'] : ['in']).map((d) => {
    const slot = d + '.' + s.id, lit = on.has(slot), [z, dp] = V.lane(i, d);
    return ['lane:' + slot, [String(lit), () => {
      const g = K.box(V.pw - 0.16, 0.05, dp - 0.14, lit ? LIT : '#ffffff', 0.12);
      if (lit) for (const k of [-1, 1]) g.add(K.at(K.box(V.pw - 0.16, 0.1, 0.07, HOT, 0.02, { edges: false }), 0, 0, k * (dp / 2 - 0.1)), K.at(K.box(0.07, 0.1, dp - 0.14, HOT, 0.02, { edges: false }), k * (V.pw / 2 - 0.11), 0, 0));
      g.userData.on = lit;
      return K.at(g, V.x(i), Y + 0.12, z);
    }]];
  }))), o);
  if (!m) return retire(V, 'mark', new Set(), o);
  const slot = `${m.dir}.${m.stage}`, k = e.stages.findIndex((s) => s.id === m.stage), sizes = o.slots[slot] || [];
  const g = slide(V, 'mark', [V.x(k) + beside(sizes, true, V.pw)(sizes.length), V.lane(k, m.dir)[0] + 0.1], turn ? o : as(o, ev), () => {
    const obj = new K.THREE.Group(), turn = new K.THREE.Group(); // 圆台上一个箭头，转向时只转箭头
    turn.add(K.at(tip(K, '#ffffff', 1, 0, 0.17), 0.18, 0, 0));
    obj.add(K.cyl(DISC / 2, 0.3, HOT, { rTop: DISC / 2 - 0.04 }), K.at(turn, 0, 0.34, 0));
    return obj;
  }, (obj, [x, z]) => obj.position.set(x, Y + 0.18, z));
  const arrow = g.children[1].rotation, was = arrow.y, to = turn || m.dir === 'out' ? Math.PI : 0;
  if (turn) o.play(450, (k) => { arrow.y = lerp(was, to, k); }, 0, ev); else arrow.y = to;
}

// ───────────── dispatch：靠后一张分派台，几条滑道往前扇开，各通到一个支路的平台 ─────────────
const SCREEN = { match: ' · 对上哪条走哪条', hash: ' · 按哈希', round: ' · 轮流' };
const condition = (e, i) => { const b = e.branches[i]; return e.by === 'hash' ? `% ${e.branches.length} = ${i}` : e.by === 'round' ? `第 ${i + 1} 个` : b.default ? '都不是' : Array.isArray(b.when) ? b.when.join(' / ') : `${b.when.lo} ≤ 值 < ${b.when.hi}`; };
VIEWS.dispatch = {
  make(V) {
    const { K, e, W, D } = V, n = e.branches.length, gap = 0.35, deep = 1.15;
    board(V, (e.kind || 'dispatch') + SCREEN[e.by]);
    V.top += 0.1; V.h = 0.55; V.parks = V.ops.some((q) => q.op === 'choose' && q.item);
    V.bw = (W - 0.6 - gap * (n - 1)) / n; V.bd = V.parks ? 2.25 : 1.15;
    V.x = (i) => -W / 2 + 0.3 + i * (V.bw + gap) + V.bw / 2;
    V.bz = D / 2 - 0.15 - V.bd / 2; V.mouth = V.bz - V.bd / 2; // 平台的正中、后沿
    const dw = V.dw = Math.min(5.75, W - 0.7), z = V.dz = -D / 2 + V.top + deep / 2, front = z + deep / 2;
    put(V, K.box(dw, 0.3, deep, '#ced4da', 0.2), 0, Y, z);
    put(V, K.box(dw - 0.16, 0.06, deep - 0.16, PLATE, 0.14, { edges: false }), 0, Y + 0.3, z);
    put(V, text(K, e.by === 'round' ? '轮到谁就给谁' : `看 ${e.key}`, 0.32, { ink: '#ced4da', max: dw - 0.4 }), 0, Y + 0.372, z - 0.28);
    const reach = Math.min(dw / 2 - 0.5, V.x(n - 1) * 0.64);
    V.from = (i) => lerp(-reach, reach, i / (n - 1)); // 滑道在台子前沿的出口
    V.slope = (i, lift = 0) => new K.THREE.LineCurve3(new K.THREE.Vector3(V.from(i), Y + 0.24 + lift, front - 0.04), new K.THREE.Vector3(V.x(i), Y + 0.05 + lift, V.mouth - 0.08));
    V.wd = Math.min(0.8, ...e.branches.slice(1).map((_, i) => { const a = V.slope(i), run = a.v2.z - a.v1.z; return 0.8 * (V.from(i + 1) - V.from(i)) * run / Math.hypot(run, a.v2.x - a.v1.x); })); // 挨着的两条滑道不叠
  },
  show(V, x, o) {
    const { K, e } = V, T = K.THREE, B = e.branches, f = x.last, E = happened(V, o, 'routed'), at = (id) => B.findIndex((b) => b.id === id);
    const say = (f, n) => {
      const next = B[n].label, said = e.by === 'round' ? `${f ? `${f.key === undefined ? '这次' : f.key} → ${B.find((b) => b.id === f.branch).label} · ` : ''}下一个 ${next}` : !f ? '还没有来' : e.by === 'hash' ? `${f.key} → ${f.hash} % ${B.length} = ${f.hash % B.length}` : String(f.key);
      sync(layer(V, 'said'), { said: [said, () => K.at(text(K, said, 0.48, { ink: f || e.by === 'round' ? '#ffd43b' : '#adb5bd', max: V.dw - 0.4 }), 0, Y + 0.372, V.dz + 0.19)] }, o);
    };
    const paint = (hit, counts) => sync(layer(V, 'branches'), Object.fromEntries(B.map((b, i) => [`br:${b.id}`, [`${hit === b.id}${counts[b.id]}`, () => {
      const g = new T.Group(), on = hit === b.id, slope = V.slope(i), run = slope.v2.clone().sub(slope.v1), chute = new T.Group(), h = on ? 0.3 : 0.2;
      const bed = K.solid(new T.BoxGeometry(V.wd, 0.07, run.length()), on ? '#ffa94d' : '#dee2e6', { edges: false });
      chute.add(bed);
      for (const s of [-1, 1]) chute.add(K.at(K.solid(new T.BoxGeometry(0.07, 0.12, run.length()), on ? HOT : WAY, { edges: false }), s * V.wd / 2, 0.03, 0));
      chute.position.copy(slope.getPoint(0.5)); chute.lookAt(slope.v2);
      const deck = K.at(new T.Group(), V.x(i), Y, V.bz), top = -V.bd / 2;
      deck.add(K.box(V.bw, h, V.bd, on ? LIT : PLAIN, 0.18));
      const label = K.at(text(K, b.label, 0.42, { max: V.bw - 0.16 }), 0, h + 0.012, top + 0.38), count = K.at(text(K, `分到 ${counts[b.id]} 个`, 0.36, { ink: on ? '#a63c06' : C.muted, max: V.bw - 0.16 }), 0, h + 0.012, V.bd / 2 - 0.26);
      if (V.parks) deck.add(K.at(K.box(V.bw - 0.2, 0.02, 0.9, on ? '#ffc078' : '#dee2e6', 0.14, { edges: false }), 0, h, top + 1.32));
      deck.add(label, count);
      const cond = K.at(plaque(K, condition(e, i), Math.min(V.bw + 0.2, wide(condition(e, i), 0.38) + 0.4), 0.38, on ? HOT : '#495057', '#ffffff'), V.x(i), Y + 0.42, V.mouth - 0.14);
      g.add(chute, deck, cond);
      Object.assign(g.userData, { on, deck, label, count, cond });
      return g;
    }]])), o);
    const turnTo = (n) => { if (e.by === 'round') slide(V, 'next', [V.from(n)], o, () => tip(K, C.c2, 0, 1, 0.24), (g, [px]) => g.position.set(px, Y + 0.42, V.dz + 1.35)); }; // 轮到哪条滑道
    if (!E.length) { say(f, x.next); turnTo(x.next); return paint(f && f.branch, x.counts); }
    const counts = { ...x.counts }, step = E.length > 1 ? gap(E.length) : 700; // 分派了几次就滑几次；每次都是亮点先沿滑道下去，到了平台才亮、才加一
    for (const q of E) counts[q.branch]--;
    E.forEach((q, i) => {
      const before = { ...counts }, after = { ...counts, [q.branch]: ++counts[q.branch] }, next = E[i + 1] ? at(E[i + 1].branch) : x.next;
      later(o, step * i, () => { say({ key: q.key, hash: o.beat[q.op].hash, branch: q.branch }, next); paint(null, before); bead(V, as(o, q), V.slope(at(q.branch), 0.25), 0.9 * step); });
      later(o, step * (i + 0.9), () => { paint(q.branch, after); turnTo(next); });
    });
  },
  seat(V, slot, i, sizes) { const k = V.e.branches.findIndex((b) => b.id === slot); return [V.x(k) + row(sizes.map((s) => s.w), V.bw - 0.2)(i), Y + 0.32, V.mouth + 1.32]; },
  find: (V, x) => V.e.branches[pick(V.e.branches.map((_, k) => k), x, V.x)].id,
  read(V) {
    const all = keyed(layer(V, 'branches'), 'br:'), of = (g) => VIEWS.dispatch.find(V, g.userData.deck.position.x);
    return {
      said: keyed(layer(V, 'said'), 'said').flatMap(texts), on: all.filter((g) => g.userData.on).map(of),
      branches: along(all, (g) => g.userData.deck.position.x).map((g) => [...texts(g.userData.label), ...texts(g.userData.count), ...texts(g.userData.cond)]),
      next: keyed(V, 'next').map((g) => V.e.branches[pick(V.e.branches.map((_, k) => k), g.position.x, V.from)].id),
    };
  },
};

// ───────────── statemachine：一排（或两排）圆垫，当前的升起来；转换是垫子之间的弧 ─────────────
// 排法照 2D 的 smGeom（单位也是它的像素）：往右的弧走后面，往左的走前面，两排之间的走当中；挤在同一边的几条按来处排开，每条弧的字各占一道
const PAD = 34, SAY = 0.36;
function machine(V) {
  const { e } = V, S = e.states, n = S.length, W = e.w - 24, per = n * (clamp(Math.max(...S.map((s) => em(s.label))) * 13 + 20, 56, 130) + 30) <= W ? n : Math.ceil(n / 2);
  const w = Math.min(clamp(Math.max(...S.map((s) => em(s.label))) * 19.5 + 26, 64, 140), W / per - 24), X = (i) => 12 + W / per * (i % per + 0.5), line = (i) => Math.floor(i / per), ports = {}, taken = {};
  const T = e.transitions.map((t, k) => {
    const a = S.findIndex((s) => s.id === t.from), b = S.findIndex((s) => s.id === t.to), ra = line(a), rb = line(b), same = ra === rb, up = same && a !== b ? a < b : ra === 0, side = same ? (up ? 'tt' : 'bb') : ra < rb ? 'bt' : 'tb', dx = b % per - a % per;
    [[a, side[0], dx], [b, side[1], -dx]].forEach(([i, s, d], end) => (ports[i + s] ??= []).push({ k, end, i, o: d ? 1 / d : 0, tie: d > 0 ? -k : k }));
    return { t, a, b, side, group: same ? (up ? 'up' : 'down') + ra : 'cross', x: [0, 0] };
  });
  for (const L of Object.values(ports)) L.sort((p, q) => p.o - q.o || p.tie - q.tie || p.end - q.end).forEach((p, j) => { T[p.k].x[p.end] = X(p.i) + (w - 12) * ((j + 1) / (L.length + 1) - 0.5); });
  for (const q of [...T].sort((p, r) => Math.abs(p.x[0] - p.x[1]) - Math.abs(r.x[0] - r.x[1]))) {
    q.lw = Math.min(W, wide(q.t.on, SAY) * U); q.lx = clamp((q.x[0] + q.x[1]) / 2, 8 + q.lw / 2, e.w - 8 - q.lw / 2);
    const a = Math.min(...q.x, q.lx - q.lw / 2 - 5), b = Math.max(...q.x, q.lx + q.lw / 2 + 5), L = taken[q.group] ??= [];
    q.lane = L.findIndex((l) => l.every(([c, d]) => b <= c || d <= a));
    if (q.lane < 0) q.lane = L.push([]) - 1;
    L[q.lane].push([a, b]);
  }
  const c = (g) => (taken[g] || []).length, two = per < n, all = c('up0') + c('down0') + c('cross') + (c('cross') ? 1 : 0) + c('up1') + c('down1');
  const rows = (P) => {
    const gap = (m, more) => (m ? m * P + more : 0), y0 = V.top * U + gap(c('up0'), 20), b0 = y0 + PAD, mid = b0 + gap(c('down0'), 20), y1 = two ? mid + Math.max(24 + b0 - mid, gap(c('cross'), P) + gap(c('up1'), 14)) : null;
    return { y: [y0, y1], mid, end: (two ? y1 + PAD + gap(c('down1'), 20) : mid) + 6 };
  };
  const P = clamp(20 + (e.h - rows(20).end) / Math.max(1, all), 20, 40), R = rows(P), off = (e.h - R.end) / 2, Z = (i) => R.y[line(i)] + off;
  for (const q of T) {
    const far = (q.lane + 1) * P, down = q.group.startsWith('down');
    q.z = [Z(q.a) + (q.side[0] === 'b' ? PAD : 0), Z(q.b) + (q.side[1] === 'b' ? PAD + 2 : -2)];
    q.top = q.group === 'cross' ? R.mid + off + far : down ? Z(q.a) + PAD + far : Z(q.a) - far;
    q.on = q.group === 'cross' && Math.abs(q.x[0] - q.x[1]) < q.lw + 10; // 几乎直上直下：字压在线上
    q.lz = q.top + (down ? 19 : q.on ? 0 : -9); q.plate = two; // 有上下两排时，竖着的弧会从别人的字下面穿过：字垫一小块底
  }
  return { w, X, Z: (i) => Z(i) + PAD / 2, T };
}
function arcCurve(T, V, q) {
  const v = (x, z) => new T.Vector3(x / U - V.W / 2, Y + 0.26, z / U - V.D / 2), path = new T.CurvePath(), [x0, x1] = q.x, [z0, z1] = q.z, k = q.a === q.b ? 14 : 0;
  if (q.on || k) { const m = (z) => (k ? lerp(z, q.top, 1.33) : (z0 + z1) / 2); path.add(new T.CubicBezierCurve3(v(x0, z0), v(x0 - k, m(z0)), v(x1 + k, m(z0)), v(x1, z1))); return path; }
  const r = clamp((x1 - x0) / 2, -34, 34);
  path.add(new T.QuadraticBezierCurve3(v(x0, z0), v(x0, q.top), v(x0 + r, q.top)));
  if (Math.abs(x1 - x0 - 2 * r) > 0.5) path.add(new T.LineCurve3(v(x0 + r, q.top), v(x1 - r, q.top)));
  path.add(new T.QuadraticBezierCurve3(v(x1 - r, q.top), v(x1, q.top), v(x1, z1)));
  return path;
}
VIEWS.statemachine = {
  make(V) {
    const G = V.G = (board(V, V.e.kind || 'statemachine'), machine(V));
    V.h = Y + 0.4;
    V.at = (i) => [G.X(i) / U - V.W / 2, G.Z(i) / U - V.D / 2];
    V.curves = G.T.map((q) => arcCurve(V.K.THREE, V, q));
  },
  show(V, x, o) {
    const { K, e, G } = V, T = K.THREE, d = PAD / U, w = G.w / U, took = (t, go) => !!go && t.from === go.from && t.on === go.on;
    const paint = (cur, go, o) => sync(V, {
      ...Object.fromEntries(e.states.map((s, i) => [`st:${s.id}`, [String(s.id === cur), () => {
        const g = new T.Group(), on = s.id === cur, h = on ? 0.42 : 0.14, c = on ? LIT : '#e7f0fb', rim = on ? HOT : '#6c8ebf', fin = (e.final || []).includes(s.id);
        const pill = (by, y, tall, color, name) => { const m = K.at(K.box(w - by, tall, d - by, color, d / 2, { edges: false }), 0, y, 0); m.name = name; g.add(m); };
        pill(0, 0, h, rim, 'ring'); pill(0.1, h, 0.012, c, 'face'); // 边一圈深色；终点再套一圈
        if (fin) { pill(0.2, h + 0.012, 0.012, rim, 'ring'); pill(0.28, h + 0.024, 0.012, c, 'face'); }
        g.add(K.at(text(K, s.label, 0.42, { max: w - (fin ? 0.4 : 0.24) }), 0, h + 0.05, 0));
        g.userData.on = on;
        const [px, pz] = V.at(i);
        return K.at(g, px, Y, pz);
      }]])),
      ...Object.fromEntries(G.T.map((q, k) => [`arc:${k}`, [String(took(q.t, go)), () => {
        const g = new T.Group(), on = took(q.t, go), c = on ? HOT : WAY, curve = V.curves[k], a = curve.getPoint(0), b = curve.getPoint(1);
        g.add(K.solid(new T.TubeGeometry(curve, 72, on ? 0.075 : 0.04, 8), c, { edges: false }), K.at(tip(K, c, 0, q.side[1] === 't' ? 1 : -1, on ? 0.2 : 0.16), b.x, b.y, b.z));
        const t = text(K, q.t.on, SAY, { ink: on ? '#c2410c' : '#495057', bold: on }), lx = q.lx / U - V.W / 2, lz = q.lz / U - V.D / 2;
        if (q.plate) g.add(K.at(K.box(t.userData.w + 0.04, 0.02, 0.35, '#fffdf8', 0.05, { edges: false }), lx, Y + 0.35, lz));
        g.add(K.at(t, lx, Y + 0.39, lz));
        Object.assign(g.userData, { on, ends: [a, b] });
        return g;
      }]])),
    }, o);
    const E = happened(V, o, 'transitioned'), p = pace(o, 850 * E.length);
    if (!E.length) return paint(x.cur, x.last, o);
    E.forEach((q, i) => { // 走了几条弧就走几次：弧先亮，亮点走过去，状态才变
      later(p, 850 * i, () => { paint(q.from, q, p); bead(V, as(p, q), V.curves[G.T.findIndex((a) => took(a.t, q))], 750); });
      later(p, 850 * i + 750, () => paint(q.to, q, p));
    });
  },
  read(V) {
    const S = V.e.states, st = (p) => S[nearest(S.map((_, i) => i), p, V.at)].id, pads = keyed(V, 'st:');
    return {
      states: along(pads, (g) => Math.round(g.position.z) * 100 + g.position.x).map((g) => texts(g).join('')), cur: pads.filter((g) => g.userData.on).map((g) => st(g.position)),
      final: pads.filter((g) => g.children.filter((m) => m.name === 'ring').length === 2).map((g) => st(g.position)).sort(),
      arcs: keyed(V, 'arc:').map((g) => [...g.userData.ends.map(st), texts(g).join(''), g.userData.on].join(' ')).sort(),
    };
  },
};
