// 场景脚本的 3D 播放器：吃 tools/build_scene.py 嵌进页面的 { scene, states, events }：states 是每一拍之后的状态，events 是走到它的那一拍里规矩决定了什么（scene-core.md）。
// 只做两件事：按一个状态把画面摆出来（跳转），从上一个状态过渡到下一个（播放）。规矩都在 2D 那边，这里没有。
// 各种实体怎么画在 scene_views.js。
import * as K from './kit.js';
import * as SV from './scene_views.js';
import './views/index.js'; // 分文件的视图：各自往 SV.VIEWS / ITEMS / OVERLAYS 里登记

const THREE = K.THREE, $ = (s) => document.querySelector(s), U = SV.U;
const { scene: S, states, events } = JSON.parse($('#scene-data').textContent);
const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

// ───────────── 画布、灯、镜头 ─────────────
const BG = '#f4ecdd', stage = $('#stage'), gl = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas: gl, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(BG);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const root = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600), sun = K.lights(root);
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.14 }));
  g.rotation.x = -Math.PI / 2; g.position.y = -0.01; g.receiveShadow = true;
  root.add(g);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; // 大块平面上不起斑点
}
const HOME = { az: 0, el: 0.98 }; // 正对着、从 56° 往下看：平躺的字和立着的面都读得到
const view = { ...HOME, zoom: 1, x: 0, z: 0, y: 0, half: 10 };
const axes = (az = view.az, el = view.el) => ({
  right: new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)),
  up: new THREE.Vector3(-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)),
  back: new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)),
});

// ───────────── 动画：cancel() 之后没放完的全部作废，不再碰画面 ─────────────
let tweens = [], idle = [];
let dirty = true;
// ev：这段动画在演哪条事件（o.events 里的那个对象，或几个的数组）。真的跑起来了才记进 told，走查拿它去对事件清单
let told = []; // 最近放的这一步里，每一拍一份：[{ i 第几条事件（-1 = 不是这一拍的）, ev 名字, at 离这一拍开始多少毫秒 }]
let cue = { events: [], t: 0 }; // 正在放的这一拍：它的事件、从什么时候开始
let clock = 0; // 记录用的时刻。一口气排下的几段（一次 render、一帧）用同一个，延迟一样就记成同时开始，不受先造谁、造了多久影响
function play(ms, fn, delay = 0, ev) { tweens.push({ t0: performance.now() + delay, ms, fn, ev: [ev || []].flat(), due: clock + delay }); }
function tell(t) {
  for (const q of t.ev) told[told.length - 1].push({ i: cue.events.indexOf(q), ev: q.ev, at: Math.round(t.due - cue.t) });
  t.ev = [];
}
const settled = () => (tweens.length ? new Promise((res) => idle.push(res)) : Promise.resolve());
const release = () => { const w = idle; idle = []; w.forEach((f) => f()); };
function cancel() { tweens = []; release(); }
function runTweens(now) {
  clock = performance.now();
  for (const t of [...tweens]) {
    if (now < t.t0) continue;
    tell(t);
    const k = Math.min(1, (now - t.t0) / t.ms);
    try { t.fn(k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)); } catch (e) { errors.push(String(e && e.message || e)); tweens.splice(tweens.indexOf(t), 1); continue; } // 一段动画出错：记下来、丢掉它，别让整页定住（不然这一步永远"没放完"）
    if (k >= 1) tweens.splice(tweens.indexOf(t), 1);
  }
  if (!tweens.length) release();
}

// ───────────── 世界 ─────────────
const ENT = Object.fromEntries(S.entities.map((e) => [e.id, e])), ITEMS = { ...S.items }, V = {};
for (const st of [...states].reverse()) for (const id in st.item) if (st.item[id].copyOf) ITEMS[id] = st.item[id]; // 副本不一定声明过；它一出现时的样子就是它的声明
const box = S.entities.reduce((b, e) => [Math.min(b[0], e.x), Math.min(b[1], e.y), Math.max(b[2], e.x + e.w), Math.max(b[3], e.y + e.h)], [1e9, 1e9, -1e9, -1e9]);
const world = {
  x: (box[0] + box[2]) / 2 / U, z: (box[1] + box[3]) / 2 / U,
  who: (id) => (ITEMS[id] ? SV.col(ITEMS[id].color) : SV.C.faint),
  name: (id) => (ITEMS[id] ? ITEMS[id].label || id : ENT[id] ? ENT[id].title : id === 'other' ? '别的' : id), // 和 2D 的 nameOf 一样：Item 印标签，实体印标题
  isItem: (id) => !!ITEMS[id],
  states, // 整个场景每一拍的状态：要全程用同一把尺的视图（柱子的高度）在 make 里看得到
  ops: [...(S.setup || []), ...S.steps.flatMap((s) => (s.beats || []).flat())],
};
const entG = new THREE.Group(), wireG = new THREE.Group(), itemG = new THREE.Group(), ptrG = new THREE.Group(), fxG = new THREE.Group(), overG = new THREE.Group();
root.add(entG, wireG, itemG, ptrG, fxG, overG);
for (const e of S.entities) { V[e.id] = SV.make(K, e, world); entG.add(V[e.id].group); }
const toWorld = (v, p) => new THREE.Vector3(...p).add(v.group.position);

// 连线：贴着地面的管子，形状照 2D（两头各沿出边的方向伸一段）
const KIND = { call: ['c2'], queue: ['c1'], ret: ['c4', 0.3, 0.25], cb: ['c3', 0.08, 0.2], ipc: ['c6', 0.35, 0.18], data: ['c6'] };
const DIR = { l: [-1, 0], r: [1, 0], t: [0, -1], b: [0, 1] };
function anchor([id, side, t = 0.5]) {
  const e = ENT[id], pad = V[id].pad, over = side === 'b' ? pad.front : side === 't' ? -pad.back : side === 'r' ? pad.r : -pad.l; // 标题写在外面的实体，从桌垫的边上出发
  const px = side === 'l' ? e.x : side === 'r' ? e.x + e.w : e.x + e.w * t, py = side === 't' ? e.y : side === 'b' ? e.y + e.h : e.y + e.h * t;
  return new THREE.Vector3(px / U - world.x + (DIR[side][0] && over), 0.12, py / U - world.z + (DIR[side][1] && over));
}
class Part extends THREE.Curve { // 一条曲线的一段
  constructor(c, a, b) { super(); Object.assign(this, { c, a, b }); }
  getPoint(t, v = new THREE.Vector3()) { return this.c.getPointAt(this.a + (this.b - this.a) * t, v); }
}
const tube = (curve, r, color, seg = 40) => K.solid(new THREE.TubeGeometry(curve, seg, r, 8), color, { edges: false });
function head(curve, color, r) { // 箭头：尖正好落在曲线的末端
  const g = new THREE.ConeGeometry(r, r * 2.4, 16); g.translate(0, -r * 1.2, 0);
  const m = K.solid(g, color, { edges: false });
  m.position.copy(curve.getPoint(1)); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), curve.getTangent(1));
  return m;
}
// 通道两头的线不写在场景里，由通道自己带出来（照 2D 的 channelWires）：哪一头朝哪边看两个实体的相对位置
const chanWires = S.entities.filter((e) => e.type === 'channel').flatMap((e) => [['from', '<', 'l', e.x], ['to', '>', 'r', e.x + e.w]].flatMap(([k, sep, end, px]) => [].concat(e[k] || []).map((id) => {
  const o = ENT[id], side = px > o.x + o.w + 20 ? 'r' : px < o.x - 20 ? 'l' : o.y + o.h / 2 < e.y ? 'b' : 't', a = [id, side], b = [e.id, end];
  return { id: e.id + sep + id, a: k === 'from' ? a : b, b: k === 'from' ? b : a, kind: (e.kind || 'chan') === 'chan' ? 'queue' : 'ipc' };
})));
const WIRES = Object.fromEntries([...(S.wires || []), ...chanWires].map((w) => {
  const a = anchor(w.a), b = anchor(w.b), d = Math.max(0.75, a.distanceTo(b) * (w.bend || 0.4)), out = (p, s) => p.clone().add(new THREE.Vector3(DIR[s][0] * d, 0, DIR[s][1] * d));
  const curve = new THREE.CubicBezierCurve3(a, out(a, w.a[1]), out(b, w.b[1]), b), [c, dash, gap] = KIND[w.kind] || KIND.call, color = SV.col(c), g = new THREE.Group(), len = curve.getLength();
  if (!dash) g.add(tube(curve, 0.055, color));
  else for (let t = 0; t < len; t += dash + gap) g.add(tube(new Part(curve, t / len, Math.min(1, (t + dash) / len)), 0.055, color, 6));
  g.add(head(curve, color, 0.17));
  if (w.label) { // 横着的线：写在线的上面；竖着的：写在右边
    const p = curve.getPointAt(w.lt || 0.5), t = curve.getTangentAt(w.lt || 0.5), flat = Math.abs(t.x) > Math.abs(t.z);
    g.add(K.at(SV.text(K, w.label, 0.34, { ink: SV.mix(color, '#000000', 0.2), align: flat ? 'c' : 'l' }), p.x + (flat ? 0 : 0.25), 0.4, p.z + (flat ? -0.25 : 0.35)));
  }
  wireG.add(g);
  return [w.id, { ...w, curve, g, color, ends: [w.a[0], w.b[0]] }];
}));

// ───────────── 把一个状态摆出来 ─────────────
let focus = null;
const lit = (id) => !focus || focus.includes(id);
const idsIn = (st, id) => Object.entries(st.loc).filter(([k]) => k.split('/')[0] === id).flatMap(([, ids]) => ids);

// 一个 Item 此刻长什么样：声明 + 状态；它的种类另有状态（Future 有没有值）就并进来
const itemDef = (st, id) => { const d = { label: id, ...st.item[id] }, k = SV.ITEMS[d.kind]; return k && k.state ? { ...d, ...k.state(st, id) } : d; };
// 事件里点了名的 Item 这一拍怎么走，按先后。pts：路过哪些点（空的 = 平着滑过去，null = 照常跳过去）。
// 通道的沿两头的连线走，中间穿过管子；流水线里一拍走了几段的，每一段都到一下
function routes(st, events) {
  const out = new Map(), was = {};
  for (const q of events) {
    const ends = { delivered: ['<' + q.from, '>' + q.to], buffered: ['<' + q.from], stopped: ['<' + q.who], received: ['>' + q.who], refilled: [] }[q.ev];
    if (!st.item[q.item] || !(ends || q.ev === 'routed' || q.ev === 'advanced')) continue;
    const r = out.get(q.item) || { pts: null, turn: out.size };
    out.set(q.item, r);
    if (ends) (r.pts ??= []).push(...ends.map((s) => WIRES[q.ent + s]).filter(Boolean).flatMap((w) => w.curve.getSpacedPoints(16).map((p) => p.setY(0.6))));
    if (q.ev === 'advanced') {
      const p = was[q.item], v = V[q.ent];
      if (p) (r.pts ??= []).push(toWorld(v, v.kit.seat(v, `${p.dir}.${p.to}`, 0, [SV.itemSize(itemDef(st, q.item))])));
      was[q.item] = q;
    }
  }
  return out;
}
// 从一处到另一处的两种走法，k → 摆好位置。沿连线：先到线头，走完，再落座
function ride(g, from, to, hop) {
  const w = WIRES[hop.via], at = (t) => w.curve.getPointAt(hop.rev ? 1 - t : t), a = at(0), b = at(1), high = Math.max(from.y, to.y) + 0.7;
  return (k) => {
    const p = at(k);
    g.position.set(p.x + (1 - k) * (from.x - a.x) + k * (to.x - b.x), 0, p.z + (1 - k) * (from.z - a.z) + k * (to.z - b.z));
    g.position.y = k < 0.2 ? from.y + (high - from.y) * k * 5 : k > 0.8 ? high + (to.y - high) * (k - 0.8) * 5 : high;
  };
}
const leap = (g, from, to, far = from.distanceTo(to)) => (k) => { g.position.lerpVectors(from, to, k); g.position.y += Math.min(2, 0.3 + far * 0.15) * Math.sin(Math.PI * k); };
// 这一拍里分出来的副本：{ 副本: { item 从谁分出来, hop 沿哪条线, t 什么时候, ev 哪条事件 } }
function births(o) {
  const out = {}, at = SV.turns(o);
  o.beat.forEach((q, op) => { if (q.op === 'copy') out[q.as] = { item: q.item, to: q.to, hop: q.via && q, t: at(op) }; });
  for (const q of o.events) if (q.ev === 'fanned') q.copies.forEach((id, i) => { out[id] = { item: q.item, to: [q.to[i]], hop: { via: q.wires[i] }, t: at(q.op), ev: q }; });
  return out;
}
const SPLIT = 250; // 副本先叠在原件上这么久，再走
function showItems(st, o) {
  const plan = routes(st, o.events), wait = SV.gap(plan.size);
  const have = Object.fromEntries(itemG.children.filter((g) => !g.userData.leaving).map((g) => [g.userData.id, g])), seen = new Set();
  const via = Object.fromEntries(o.beat.filter((q) => q.op === 'move' && q.via).map((q) => [q.item, q])), born = births(o);
  const seatOf = ([ent, slot = 'hand'], d, i = 0, sizes = [SV.itemSize(d)]) => toWorld(V[ent], V[ent].kit.seat(V[ent], slot, i, sizes));
  const was = OVER.was = (id) => { // 一个 Item 在这一拍开始时在哪；这一拍才有的：它刚放下的地方，副本就是原件那里
    if (have[id]) return have[id].position.clone();
    if (born[id]) return was(born[id].item);
    const q = o.beat.find((v) => (v.op === 'spawn' || v.op === 'move') && v.item === id);
    return seatOf(q.at || q.to, { label: id, ...ITEMS[id] });
  };
  const start = Object.fromEntries(Object.keys(born).map((id) => [id, was(id)]));
  for (const [loc, ids] of Object.entries(st.loc)) {
    const [ent, slot] = loc.split('/'), sizes = ids.map((id) => SV.itemSize(itemDef(st, id)));
    ids.forEach((id, i) => {
      seen.add(id);
      const { borrows, ...def } = itemDef(st, id), sig = JSON.stringify(def), b = born[id]; // 谁借着它不写在它身上（views/verbs.js 画）
      const to = toWorld(V[ent], V[ent].kit.seat(V[ent], slot, i, sizes));
      if (b && have[id]) { have[id].userData.leaving = true; SV.leave(K, have[id], o.play); } // 同一个 id 上一次的那份走掉，这是新的一份
      let g = b ? null : have[id];
      const old = g;
      if (!g || g.userData.sig !== sig) { // 新来的，或者牌子上的字变了：重做一个，接着原来的位置
        g = SV.item(K, def);
        Object.assign(g.userData, { id, sig });
        itemG.add(g);
        if (old) { g.position.copy(old.position); SV.drop(K, old); } else g.position.copy(to);
      }
      g.userData.ent = ent;
      if (g.userData.front) g.userData.front.visible = ENT[ent].type === 'stack' && i < ids.length - 1;
      if (!o.play) return;
      const route = plan.get(id), delay = b ? b.t + SPLIT : route ? route.turn * wait : 0, evs = b ? b.ev : o.events.filter((q) => q.item === id && q.ent && ['channel', 'pipeline'].includes(ENT[q.ent].type)); // 通道和流水线的事件，演的就是 Item 自己怎么走
      if (b) { // 副本：叠在原件上冒出来，再分开
        g.position.copy(start[id]); g.position.y += 0.02; g.visible = false;
        play(SPLIT, (k) => { g.visible = true; g.scale.setScalar(1 + 0.15 * Math.sin(Math.PI * k)); }, b.t, evs);
      } else if (!old && route && route.pts && route.pts.length) { g.position.copy(route.pts[0]); g.visible = false; play(250, (k) => { g.visible = true; g.userData.fade = k; }, delay, evs); }
      else if (!old) { g.visible = false; play(450, (k) => { g.visible = true; g.userData.fade = Math.min(1, 2 * k); g.position.y = to.y + 1.2 * (1 - k); g.scale.setScalar(0.6 + 0.4 * k); }, delay, evs); return; }
      const from = g.position.clone(), far = from.distanceTo(to);
      if (far < 0.01) { if (old !== g) play(450, (k) => { g.position.y = to.y + 0.4 * Math.sin(Math.PI * k); }); return; }
      g.userData.moving = true;
      const hop = via[id] || (b && b.hop), end = (k) => { if (k === 1) { g.position.copy(to); g.userData.moving = false; } };
      if (route && route.pts) {
        const path = new THREE.CurvePath(), stops = [from, ...route.pts, to];
        stops.slice(1).forEach((p, i) => { if (p.distanceTo(stops[i]) > 1e-3) path.add(new THREE.LineCurve3(stops[i], p)); });
        play(Math.min(1800, 500 + 110 * path.getLength()), (k) => { g.position.copy(path.getPointAt(k)); end(k); }, delay, evs);
      } else if (hop) { const go = ride(g, from, to, hop); play(1150, (k) => { go(k); end(k); }, b ? delay : 0, b && b.ev); }
      else { const go = leap(g, from, to); play(Math.min(1000, 450 + far * 60), (k) => { go(k); end(k); }, delay, evs); }
    });
  }
  const fans = o.events.filter((q) => q.ev === 'fanned'), at = SV.turns(o), fade = (g, ms, delay, ev) => play(ms, (k) => { g.userData.fade = 1 - k; if (k === 1) SV.drop(K, g); }, delay, ev);
  for (const id in have) if (!seen.has(id)) {
    const g = have[id], q = fans.find((v) => v.item === id);
    g.userData.leaving = true;
    if (q) fade(g, q.copies.length ? 320 : 1100, at(q.op) + SPLIT, q.copies.length ? undefined : q); else SV.leave(K, g, o.play); // 广播出去的：等副本分开了再没；没人订阅就原地慢慢淡掉
  }
  // 同一拍里来了又走、状态里已经没有的：副本照样飞过去再没，没人要的那一个照样露一面
  for (const id in born) if (!seen.has(id)) {
    const b = born[id], d = { label: id, ...(ITEMS[id] || ITEMS[b.item]), copyOf: b.item }, g = SV.item(K, d), to = seatOf(b.to, d), go = b.hop ? ride(g, start[id], to, b.hop) : leap(g, start[id], to);
    g.visible = false; fxG.add(g);
    play(1150, (k) => { g.visible = true; go(k); g.userData.fade = Math.min(1, 5 - 5 * k); if (k === 1) SV.drop(K, g); }, b.t + SPLIT, b.ev);
  }
  for (const q of fans) if (!q.copies.length && !have[q.item] && !seen.has(q.item)) {
    const g = SV.item(K, { label: q.item, ...ITEMS[q.item] });
    g.position.copy(was(q.item)); fxG.add(g); fade(g, 1100, at(q.op) + SPLIT, q);
  }
}

// 指针：从格子上方拱起来、落到另一格上方的一道弧。拱多高：同一个实体里的，按距离拱高（中间隔着的格子要让出来）；
// 跨实体的，只拱一点，再抬到越过中间所有的实体——拱得太高，几根一起会扫过目标的标题。
// side === 'front'（视图的 spot 第四个数说的）：目标是一排东西、前面有过道，就贴着过道绕到它前沿再进去，不从它左右邻居的字上面划过
function arc(a, b, ids, side) {
  const d = b.clone().sub(a);
  let lift = ids[0] === ids[1] ? 0.7 + 0.3 * d.length() : 0.6 + 0.1 * d.length();
  const make = () => new THREE.CubicBezierCurve3(a, a.clone().addScaledVector(d, 0.3).setY(a.y + lift), side === 'front' ? new THREE.Vector3(b.x, b.y + 0.15, b.z + Math.max(1, 0.2 * d.length())) : b.clone().addScaledVector(d, -0.3).setY(b.y + lift), b);
  const hits = (c) => c.getPoints(30).some((p) => S.entities.some((e) => {
    const v = V[e.id];
    return e.type !== 'group' && !ids.includes(e.id) && Math.abs(p.x - v.group.position.x) < v.W / 2 + 0.2 && Math.abs(p.z - v.group.position.z) < v.D / 2 + 0.2 && p.y < v.h + 0.9;
  }));
  let c = make();
  while (hits(c) && lift < 15) { lift += 0.5; c = make(); }
  return c;
}
const refSpot = ([id, at], other) => { const v = V[id], w = V[other[0]]; return toWorld(v, v.kit.spot(v, at, (w.kit.spot(w, other[1], 0)[2] + w.group.position.z) - v.group.position.z)); };
const ends = (p) => [refSpot(p.from, p.to), refSpot(p.to, p.from)];
const sideOf = ([id, at]) => V[id].kit.spot(V[id], at, 0)[3];
function drawPtr(g, a, b, part = 1, landed = part === 1) {
  for (const ch of [...g.children]) if (ch !== g.userData.label) SV.drop(K, ch);
  const p = g.userData.p, c = SV.col(p.color), curve = arc(a, b, [p.from[0], p.to[0]], sideOf(p.to));
  Object.assign(g.userData, { a, b, curve });
  const shown = part < 1 ? new Part(curve, 0, Math.max(0.01, part)) : curve;
  g.add(tube(shown, 0.06, c), head(shown, c, 0.2), K.at(K.solid(new THREE.SphereGeometry(0.1, 16, 12), c, { edges: false }), a.x, a.y, a.z));
  const v = V[p.to[0]];
  if (landed && v.cell && p.to[1] !== undefined) { // 指着的那一格描一圈边：箭头再细也会压住一点列号，光看箭头分不清是哪格
    const at = v.cell(SV.cellAt(v.e, p.to[1])), o = v.group.position;
    for (const s of [-1, 1]) g.add(K.at(K.box(v.cw, 0.1, 0.07, c, 0.02, { edges: false }), o.x + at.x, 0.42, o.z + at.z + s * v.ch / 2), K.at(K.box(0.07, 0.1, v.ch, c, 0.02, { edges: false }), o.x + at.x + s * v.cw / 2, 0.42, o.z + at.z));
  }
  if (g.userData.label) { const m = curve.getPoint(0.5); g.userData.label.position.set(m.x + 0.25, m.y, m.z); }
}
function showPtrs(st, o) {
  const have = Object.fromEntries(ptrG.children.filter((g) => !g.userData.leaving).map((g) => [g.userData.id, g]));
  for (const id in have) if (!st.ptr[id]) { have[id].userData.leaving = true; SV.leave(K, have[id], o.play); }
  for (const [id, p] of Object.entries(st.ptr)) {
    const [a, b] = ends(p), g = have[id] || new THREE.Group(), was = have[id] && [g.userData.a, g.userData.b];
    if (!was) { g.userData = { id }; ptrG.add(g); }
    if (!was || (g.userData.p.label || '') !== (p.label || '')) {
      if (g.userData.label) SV.drop(K, g.userData.label);
      g.userData.label = p.label ? SV.text(K, p.label, 0.34, { ink: SV.col(p.color), align: 'l' }) : null;
      if (g.userData.label) g.add(g.userData.label);
    }
    g.userData.p = p;
    if (!o.play) drawPtr(g, a, b);
    else if (!was) play(650, (k) => drawPtr(g, a, b, k));
    else play(650, (k) => drawPtr(g, was[0].clone().lerp(a, k), was[1].clone().lerp(b, k), 1, k === 1));
  }
}

function showWires(st, o) {
  for (const w of Object.values(WIRES)) {
    const on = st.wires[w.id];
    if (o.play && on && !w.g.visible) play(500, (k) => { w.g.userData.fade = k; }); else w.g.userData.fade = 1;
    w.g.visible = on;
  }
}

function ring(id, c, delay = 0, ev) { // 整个实体的一圈亮边
  const v = V[id], g = K.at(new THREE.Group(), v.group.position.x, 0.1, v.group.position.z), w = v.W + 0.5, d = v.D + 0.5;
  for (const s of [-1, 1]) g.add(K.at(K.box(w, 0.25, 0.14, c, 0.05, { edges: false }), 0, 0, s * d / 2), K.at(K.box(0.14, 0.25, d, c, 0.05, { edges: false }), s * w / 2, 0, 0));
  g.userData.fade = 0; fxG.add(g);
  play(1000, (k) => { g.scale.setScalar(1 + 0.06 * k); g.userData.fade = 1 - k * k; if (k === 1) SV.drop(K, g); }, delay, ev);
}
// 只在动画里出现、放完不留下的：这些看两个状态的差看不出来：操作写明的看这一拍的操作，cas 成没成看事件
function effects(beat, events) {
  const glow = (id, at, c, delay = 0) => { // 一格（或整个实体）亮一下
    const v = V[id], p = refSpot([id, at], [id, at]), cell = at !== undefined && v.cell;
    const m = K.solid(new THREE.BoxGeometry(cell ? v.cw : 1, 0.5, cell ? v.ch : 0.9), c, { edges: false, opacity: 0.6 });
    m.position.set(p.x, p.y, cell ? v.group.position.z + v.cell(SV.cellAt(v.e, at)).z : p.z); m.userData.fade = 0;
    fxG.add(m);
    play(800, (k) => { m.userData.fade = 1 - k; if (k === 1) SV.drop(K, m); }, delay);
  };
  const bead = (c) => { const m = K.solid(new THREE.SphereGeometry(0.2, 20, 14), c, { edges: false, glow: 0.5 }); m.userData.fade = 0; fxG.add(m); return m; };
  for (const o of beat) {
    if (o.op === 'pulse') {
      const w = WIRES[o.wire], m = bead(w.color), n = o.back ? 2 : 1;
      play(800 * n, (k) => { const t = k * n > 1 ? 2 - k * n : k * n; m.userData.fade = 1; m.position.copy(w.curve.getPointAt(o.rev ? 1 - t : t)); m.position.y = 0.35; if (k === 1) SV.drop(K, m); });
    }
    if (o.op === 'lookup') {
      const c = SV.col(o.color), m = bead(c), HOP = 1000, same = (a, b) => a[0] === b[0] && String(a[1]) === String(b[1]);
      glow(o.path[0][0], o.path[0][1], c);
      for (let i = 1; i < o.path.length; i++) {
        const [p, q] = [o.path[i - 1], o.path[i]];
        const drawn = ptrG.children.find((g) => !g.userData.leaving && same(g.userData.p.from, p) && same(g.userData.p.to, q)); // 已经有指针就沿着它走
        const curve = drawn ? drawn.userData.curve : arc(...ends({ from: p, to: q }), [p[0], q[0]], sideOf(q)), last = i === o.path.length - 1;
        play(HOP - 250, (k) => { m.userData.fade = 1; m.position.copy(curve.getPoint(k)); if (last && k === 1) SV.drop(K, m); }, 250 + (i - 1) * HOP);
        glow(q[0], q[1], c, i * HOP);
      }
    }
    if (o.op === 'transfer') { // 挪账：写着数的小块飞过去
      const a = V[o.from], b = V[o.to], g = SV.item(K, { label: String(o.n), color: 'c1' }), p = toWorld(a, [0, a.h, 0]), q = toWorld(b, [0, b.h, 0]);
      fxG.add(g);
      play(1000, (k) => { g.position.lerpVectors(p, q, k); g.position.y += 1.4 * Math.sin(Math.PI * k); if (k === 1) SV.drop(K, g); });
    }
    if (o.op === 'flash') ring(o.ent, o.color ? SV.col(o.color) : SV.C.c1);
    if (o.op === 'run') { // GPU 在跑：一道光扫过去
      const v = V[o.ent], m = K.solid(new THREE.BoxGeometry(0.35, 0.6, v.D), SV.C.ink, { edges: false, opacity: 0.3 });
      fxG.add(m);
      play(1000, (k) => { m.position.set(v.group.position.x + (k - 0.5) * (v.W - 0.35), 0.4, v.group.position.z); if (k === 1) SV.drop(K, m); });
    }
  }
  for (const id in V) { const all = events.filter((q) => q.ev === 'cas' && q.ent === id); all.forEach((q, i) => ring(id, q.ok ? SV.C.c6 : SV.C.c5, i * SV.gap(all.length), q)); }
}

// 跨实体的东西画在 overG 上；itemAt：一个 Item 现在在哪（还没出现就是 null）
// was：它这一拍开始时在哪；wires：连线（curve、color、ends、g）；ring：整个实体闪一圈；whereIs：一个点落在哪个实体的哪一处
const OVER = { K, V, S: { ...S, items: ITEMS }, ENT, group: overG, items: itemG, wires: WIRES, play, toWorld, ring, whereIs: (p) => whereIs(p), itemAt: (id) => { const g = itemG.children.find((q) => q.userData.id === id && !q.userData.leaving); return g ? g.position : null; } };
const slotsOf = (st, id) => Object.fromEntries(Object.entries(st.loc).filter(([k]) => k.split('/')[0] === id).map(([k, ids]) => [k.split('/')[1], ids.map((i) => ({ id: i, ...SV.itemSize(itemDef(st, i)) }))]));
function render(k, beat) { // beat 有值：从现在的画面过渡到 states[k]；没有：瞬间摆成 states[k]
  const st = states[k], o = { play: beat && play, beat: beat || [], events: beat ? events[k] : [] };
  if (beat) { clock = performance.now(); cue = { events: o.events, t: clock }; told.push([]); }
  else { told = []; cancel(); for (const g of [itemG, ptrG, fxG, overG]) SV.clear(K, g); }
  for (const e of S.entities) { const slots = slotsOf(st, e.id); SV.show(V[e.id], st.ent[e.id], { ...o, slots, ids: Object.values(slots).flat().map((q) => q.id) }); }
  showItems(st, o); showWires(st, o); showPtrs(st, o);
  for (const ov of SV.OVERLAYS) ov.show(OVER, st, o);
  if (beat) effects(beat, o.events);
  dirty = true;
}

// ───────────── 调暗：每帧按“原来的样子 × 有多暗 × 淡入淡出”算出材质 ─────────────
const bg = new THREE.Color(BG);
function tone(obj, dim, fade = 1) {
  const f = fade * (obj.userData.fade ?? 1), m = obj.material;
  if (m) {
    const was = m.userData.was ??= { color: m.color.clone(), opacity: m.opacity, transparent: m.transparent };
    if (was.put) { // 两帧之间有人重新上了色、改了透明度（K.paint、动画）：那才是它现在"原来的样子"，不能拿第一次见到的盖回去
      if (!m.color.equals(was.put.color)) was.color.copy(m.color);
      if (m.opacity !== was.put.opacity) was.opacity = m.opacity;
    }
    m.opacity = was.opacity * f * (m.map ? 1 - 0.55 * dim : 1);
    m.color.copy(was.color);
    if (!m.map) m.color.lerp(bg, 0.6 * dim);
    const clearish = was.transparent || f < 1;
    if (m.transparent !== clearish) { m.transparent = clearish; m.needsUpdate = true; }
    (was.put ??= { color: new THREE.Color() }).color.copy(m.color); was.put.opacity = m.opacity;
  }
  for (const ch of obj.children) tone(ch, dim, f);
}
function toneAll() {
  for (const id in V) tone(V[id].group, ENT[id].type === 'group' || lit(id) ? 0 : 1);
  for (const w of Object.values(WIRES)) tone(w.g, w.ends.every(lit) ? 0 : 1);
  for (const g of itemG.children) tone(g, g.userData.moving || lit(g.userData.ent) ? 0 : 1);
  for (const g of ptrG.children) tone(g, lit(g.userData.p.from[0]) && lit(g.userData.p.to[0]) ? 0 : 1);
  for (const g of fxG.children) tone(g, 0);
  for (const g of overG.children) tone(g, (g.userData.ends || []).every(lit) ? 0 : 1); // 跨实体的东西：两头（ends）都亮着才亮
}

// ───────────── 镜头：框住这一步点名的实体，加上这一步里变了的（没点名但在变的也得看得见） ─────────────
let moved = [];
const changedIn = (i) => {
  const a = states[after(i - 1)], b = states[after(i)], sig = (st, id) => JSON.stringify([st.ent[id], idsIn(st, id)]);
  return S.entities.filter((e) => e.type !== 'group' && sig(a, e.id) !== sig(b, e.id)).map((e) => e.id);
};
function frame(animate) {
  const { right, up } = axes(), b = [1e9, 1e9, -1e9, -1e9];
  for (const e of S.entities) {
    if (focus && !focus.includes(e.id) && !moved.includes(e.id)) continue;
    const v = V[e.id], c = v.group.position, n = Object.keys(states[0].ent[e.id].vars).length;
    for (const x of [-v.W / 2 - v.pad.l, v.W / 2 + v.pad.r]) for (const z of [-v.D / 2 - v.pad.back - 0.2, v.D / 2 + v.pad.front + 0.35 + 0.46 * n]) for (const y of [0, v.h + (e.type === 'stack' ? 1.6 : 0.6)]) {
      const p = new THREE.Vector3(c.x + x, y, c.z + z), r = p.dot(right), t = p.dot(up);
      b[0] = Math.min(b[0], r); b[1] = Math.min(b[1], t); b[2] = Math.max(b[2], r); b[3] = Math.max(b[3], t);
    }
  }
  const mid = right.clone().multiplyScalar((b[0] + b[2]) / 2).addScaledVector(up, (b[1] + b[3]) / 2);
  const from = { ...view }, to = { x: mid.x, y: mid.y, z: mid.z, zoom: 1, half: Math.max(4.2, 1.05 * Math.max((b[3] - b[1]) / 2, (b[2] - b[0]) / 2 * stage.clientHeight / stage.clientWidth)) };
  if (animate) play(600, (k) => { for (const q in to) view[q] = k === 1 ? to[q] : from[q] + (to[q] - from[q]) * k; }); else Object.assign(view, to);
}
function draw() {
  const w = stage.clientWidth, h = stage.clientHeight, { right, back } = axes(), half = view.half / view.zoom;
  if (gl.width !== Math.round(w * renderer.getPixelRatio()) || gl.height !== Math.round(h * renderer.getPixelRatio())) renderer.setSize(w, h, false);
  cam.top = half; cam.bottom = -half; cam.left = -half * w / h; cam.right = half * w / h;
  const at = new THREE.Vector3(view.x, view.y, view.z);
  cam.position.copy(at).addScaledVector(back, 150);
  cam.lookAt(at); cam.updateProjectionMatrix();
  K.faceSilks(right);
  sun.target.position.copy(at);
  sun.position.copy(at).add(new THREE.Vector3(-10, 30, 6));
  const s = sun.shadow.camera; s.left = s.bottom = -28; s.right = s.top = 28; s.near = 1; s.far = 120; s.updateProjectionMatrix();
  toneAll();
  renderer.render(root, cam);
}
(function loop(now) {
  if (tweens.length) { runTweens(now); dirty = true; }
  if (dirty) { dirty = false; draw(); }
  requestAnimationFrame(loop);
})(performance.now());
new ResizeObserver(() => { frame(false); dirty = true; }).observe(stage);

let drag = null;
gl.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; gl.setPointerCapture(e.pointerId); });
gl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  view.az -= (e.clientX - drag[0]) * 0.006; view.el = Math.max(0.35, Math.min(1.5, view.el + (e.clientY - drag[1]) * 0.005));
  drag = [e.clientX, e.clientY]; dirty = true;
});
gl.addEventListener('pointerup', () => { drag = null; });
gl.addEventListener('wheel', (e) => { e.preventDefault(); view.zoom = Math.max(0.4, Math.min(5, view.zoom * Math.exp(-e.deltaY * 0.0015))); dirty = true; }, { passive: false });

// ───────────── 步进 ─────────────
const last = []; // last[i]：第 i 步放完之后是第几个状态
S.steps.reduce((n, s) => (last.push(n + (s.beats || []).length), last[last.length - 1]), 0);
const after = (i) => (i < 0 ? 0 : last[i]);
let cur = -1, turn = 0, playing = false;
function enter(i, animate) {
  cur = i;
  const s = S.steps[i];
  focus = s && s.focus && s.focus.length ? s.focus : null;
  moved = s ? changedIn(i) : [];
  $('#tick').textContent = s ? `${i + 1} / ${S.steps.length}${s.tick ? ' · ' + s.tick : ''}` : '开场';
  $('#text').textContent = s ? s.text : S.intro || '';
  $('#value').textContent = (s && s.value) || '';
  $('#prev').disabled = i < 0; $('#next').disabled = i === S.steps.length - 1;
  document.querySelectorAll('#dots button').forEach((b, k) => b.classList.toggle('on', k === i));
  frame(animate);
}
function jump(i) {
  turn++; playing = false;
  render(after(i));
  enter(i, false);
}
async function go(i) { // 下一步：一拍一拍放过去；别的步：直接跳
  if (i !== cur + 1) return jump(i);
  if (playing) render(after(cur)); // 上一步还没放完：先一下子摆到它的结尾
  const my = ++turn;
  playing = true;
  told = [];
  enter(i, true);
  for (const [b, beat] of (S.steps[i].beats || []).entries()) {
    render(after(i - 1) + b + 1, beat);
    await settled();
    if (my !== turn) return;
    await new Promise((res) => setTimeout(res, 150));
    if (my !== turn) return;
  }
  await settled();
  if (my === turn) playing = false;
}
const step = (d) => { const i = cur + d; if (i >= -1 && i < S.steps.length) go(i); };
$('#title').textContent = S.title; $('#sub').textContent = S.subtitle || '';
$('#dots').innerHTML = S.steps.map((_, i) => `<button data-i="${i}">${i + 1}</button>`).join('');
$('#dots').onclick = (e) => { const b = e.target.closest('button'); if (b) go(+b.dataset.i); };
$('#prev').onclick = () => step(-1);
$('#next').onclick = () => step(1);
$('#home').onclick = () => { Object.assign(view, HOME); frame(false); dirty = true; };
window.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); });

// ───────────── 现在画面上有什么：全部从 3D 物体上读（位置反推在哪、印着的字是什么） ─────────────
const whereIs = (p) => { // 这个点落在哪个实体的地盘上
  const e = S.entities.find((q) => q.type !== 'group' && Math.abs(p.x - V[q.id].group.position.x) <= V[q.id].W / 2 + 0.3 && Math.abs(p.z - V[q.id].group.position.z) <= V[q.id].D / 2 + 0.3);
  if (!e) return [null];
  const at = V[e.id].kit.find(V[e.id], p.x - V[e.id].group.position.x, p.z - V[e.id].group.position.z);
  return at === null ? [e.id] : [e.id, at];
};
function snapshot() {
  const out = { ents: {}, items: {}, ptr: {}, wires: {}, dim: S.entities.filter((e) => e.type !== 'group' && !lit(e.id)).map((e) => e.id), fx: fxG.children.length, cam: [view.x, view.y, view.z, view.half].map((v) => +v.toFixed(2)) };
  for (const e of S.entities) if (e.type !== 'group') out.ents[e.id] = { ...SV.read(V[e.id]), items: [] };
  const v = { stack: (g) => -g.position.y, queue: (g, q) => (q.v ? g.position.z : -g.position.x), ...SV.ORDER }; // 栈从顶到底，队列从队首到队尾，其余从左到右
  const list = itemG.children.map((g) => ({ g, at: whereIs(g.position) }));
  for (const { g, at } of list) { const id = g.userData.id in out.items ? g.userData.id + '（残影）' : g.userData.id; out.items[id] = { at, text: SV.texts(g) }; g.userData.seen = id; }
  for (const id in out.ents) {
    const by = v[ENT[id].type] || ((g) => g.position.x);
    out.ents[id].items = list.filter((q) => q.at[0] === id).sort((a, b) => by(a.g, V[id]) - by(b.g, V[id])).map((q) => q.g.userData.seen);
  }
  for (const g of ptrG.children) out.ptr[g.userData.id in out.ptr ? g.userData.id + '（残影）' : g.userData.id] = { from: whereIs(g.userData.a), to: whereIs(g.userData.b), label: g.userData.label ? g.userData.label.userData.text : '' };
  for (const id in WIRES) out.wires[id] = WIRES[id].g.visible;
  if (SV.OVERLAYS.length) out.over = Object.assign({}, ...SV.OVERLAYS.map((ov) => (ov.read ? ov.read(OVER) : {})));
  return out;
}

jump(-1);
window.__scene3d = { steps: S.steps.length, go, jump, at: () => cur, snapshot, told: () => told, quiet: SV.QUIET, errors, ready: true };
