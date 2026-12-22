// 3D 系统层原型：一块板子 = 一个进程，零件 = 模块，小人 = 线程，板外 = 外部资源。
// 场景完全由项目的数据（projects/<项目>/scene.json）决定；每个零件长什么样由那个项目 models/ 里的模型决定；
// 这里只有相机、步骤回放、状态下发和标注。
import * as K from './kit.js';
import * as PROPS from './props.js'; // 道具工具箱：模型的 brief（模块这一层的小场景）用它搭
import MODELS from '@models'; // 构建时指到 projects/<项目>/models/_index.js

const THREE = K.THREE;
const D = JSON.parse(document.getElementById('scene-data').textContent);
const $ = (s) => document.querySelector(s);
const stage = $('#stage');

// ---------- 渲染器、相机、灯 ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('#gl'), antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0xf4ecdd);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // 影子只在东西真的动了时重算；光是挪镜头不用，能省掉近一半的绘制
let shadowStale = true;
const scene = new THREE.Scene();
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600);
const sun = K.lights(scene);
const world = new THREE.Group(); // 整体场景；进入某个零件内部时整个藏起来
scene.add(world);

// ---------- 零件 ----------
const P = {}; // id -> { def, group, body, model, top: Vector3 }
const FIXED = ['board', 'zone', 'shelf', 'mark']; // 这几类只是地面，不会被抬起，也不能点
const baseY = { ground: 0 }; // 每块板子、垫高区、货架的顶面高度；零件的 on 指到哪个，就摆在哪个上面
const threadIds = Object.keys(D.threads);
const threadColors = Object.fromEntries(threadIds.map((t) => [t, D.threads[t].color]));

function dashedRect(w, d, color) {
  const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2], [-w / 2, -d / 2]]
    .map(([x, z]) => new THREE.Vector3(x, 0, z));
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color, dashSize: 0.18, gapSize: 0.12, transparent: true, opacity: 0.75 }));
  line.computeLineDistances();
  return line;
}

// 模型自己坐标里的一个点（站位、图例锚点），按零件的 rot 转到零件摆好之后的方向
function turned(def, x, y, z) {
  const r = -(def.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [x * c + z * s, y, -x * s + z * c];
}

function addPart(def) {
  const y0 = baseY[def.on] ?? 0;
  const group = new THREE.Group(), body = new THREE.Group(); // body 会被隐藏 / 抬起，插座留在原地
  group.position.set(def.x + def.w / 2, y0, def.z + def.d / 2);
  group.add(body);
  let model = null, top = 0;
  if (def.kind === 'mark') {
    body.add(K.at(K.silk(def.label, def.w, def.d, { ink: '#8a7f6a' }), 0, 0.012, 0));
  } else {
    // rot：零件绕竖轴转 90° 的倍数（模型的 +x 转到世界的 +z 是 90）。w、d 写的是转完之后占的地方，所以转 90 / 270 时模型拿到的宽深要对调
    const quarter = (def.rot || 0) % 180 !== 0;
    model = (MODELS[def.model] || MODELS.slab).default(K, { w: quarter ? def.d : def.w, d: quarter ? def.w : def.d, h: def.h, color: def.color, label: def.label, sub: def.sub, flat: def.flat, lid: def.kind === 'lid', threads: threadColors });
    model.group.rotation.y = -(def.rot || 0) * Math.PI / 180;
    body.add(model.group);
    top = model.top;
  }
  if (def.socket) group.add(K.at(dashedRect(def.w + 0.16, def.d + 0.16, D.parts.some((q) => q.id === def.on && q.kind === 'shelf') ? 0x9a8f7a : 0xaab4c8), 0, 0.02, 0));
  world.add(group);
  const [sx, , sz] = turned(def, ...((model && model.stand) ? [model.stand[0], 0, model.stand[1]] : [0, 0, 0]));
  P[def.id] = { def, group, body, model, home: group.position.clone(), top: new THREE.Vector3(def.x + def.w / 2 + sx, y0 + top, def.z + def.d / 2 + sz) };
  body.userData.partId = def.id;
  if (FIXED.includes(def.kind)) baseY[def.id] = y0 + top; // 别的零件可以摆在它上面
}

// 每块板子 = 一个进程：板子本体 + 两排金色引脚 + 左下角的名字
for (const B of D.boards) {
  addPart({ id: B.id, kind: 'board', on: 'ground', x: B.x, z: B.z, w: B.w, d: B.d, h: B.h, color: B.color, flat: true });
  const [name, kind] = B.label.split(' · ');
  world.add(K.at(K.silk(name, 3.6, 2.0, { ink: '#9fb0d0', sub: kind }), B.x + 2.3, B.h + 0.012, B.z + B.d - 1.8));
  const n = Math.floor((B.w - 1) / 0.55);
  const pins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.1, 0.2), new THREE.MeshLambertMaterial({ color: 0xe0b34a }), n * 2);
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    m.setPosition(B.x + 0.7 + i * 0.55, B.h + 0.05, B.z + 0.3); pins.setMatrixAt(i, m);
    m.setPosition(B.x + 0.7 + i * 0.55, B.h + 0.05, B.z + B.d - 0.3); pins.setMatrixAt(n + i, m);
  }
  world.add(pins);
}
// 板子上垫高的一块 = 一个库：它里面的零件都是这个库的模块，它外面、板子里面的是调用它的代码
for (const z of D.zones || []) {
  addPart({ id: z.id, kind: 'zone', on: z.on, x: z.x, z: z.z, w: z.w, d: z.d, h: z.h, color: z.color, flat: true });
  const a = z.labelAt;
  world.add(K.at(K.silk(z.label, a.w, a.d, { ink: '#b9c6e2', sub: z.sub }), a.x + a.w / 2, baseY[z.id] + 0.012, a.z + a.d / 2));
}
D.parts.filter((p) => p.kind === 'shelf').forEach(addPart);
D.parts.filter((p) => p.kind !== 'shelf' && p.kind !== 'token').forEach(addPart);

// 排线：把两个东西之间的空隙用一条扁平排线接起来。两者在 x 方向上隔开就横着走，否则竖着（沿 z）走；
// at 是排线在另一个方向上的起点，d 是排线的宽度
for (const l of D.links) {
  const a = P[l.from].def, b = P[l.to].def, n = 6;
  const alongX = a.x + a.w <= b.x || b.x + b.w <= a.x;
  const [p, q] = alongX ? [a.x < b.x ? a : b, a.x < b.x ? b : a] : [a.z < b.z ? a : b, a.z < b.z ? b : a];
  const s0 = (alongX ? p.x + p.w : p.z + p.d) - 0.1, s1 = (alongX ? q.x : q.z) + 0.1;
  for (let i = 0; i < n; i++) {
    const w = l.d / n, c = l.at + w * (i + 0.5), m = new THREE.Mesh(
      alongX ? new THREE.BoxGeometry(s1 - s0, 0.08, w * 0.92) : new THREE.BoxGeometry(w * 0.92, 0.08, s1 - s0),
      new THREE.MeshLambertMaterial({ color: i % 2 ? 0xdee2e6 : 0xadb5bd }));
    m.castShadow = true;
    world.add(alongX ? K.at(m, (s0 + s1) / 2, 0.2, c) : K.at(m, c, 0.2, (s0 + s1) / 2));
  }
}
{ // 地面只负责接影子
  const g = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ opacity: 0.16 }));
  g.rotation.x = -Math.PI / 2; g.position.y = -0.01; g.receiveShadow = true;
  scene.add(g);
}

// 线程小人
function makeToken(color) {
  const g = new THREE.Group();
  g.add(K.cyl(0.3, 0.03, '#ffffff', { edges: false, seg: 28 }));
  g.add(K.cyl(0.22, 0.46, color, { rTop: 0.1, edges: false, seg: 20 }));
  g.add(K.at(K.solid(new THREE.SphereGeometry(0.17, 20, 14), color, { edges: false }), 0, 0.6, 0));
  g.scale.setScalar(1.3);
  world.add(g);
  return g;
}
const T = {};
threadIds.forEach((id) => { T[id] = makeToken(D.threads[id].color); });
// 小人站在零件给的位置上；不同线程错开一点，免得叠在一起
function standAt(partId, threadId) {
  const p = P[partId], i = threadIds.indexOf(threadId), n = threadIds.length;
  return p.top.clone().add(new THREE.Vector3(0, 0, (i - (n - 1) / 2) * 2 * Math.min(p.def.d * 0.2, 0.5)));
}

// ---------- 相机：锁定等距视角，只能平移 / 缩放 / 每次转 90° ----------
let az = Math.PI / 4, el = K.EL, zoom = 1, fitHalf = 10; // el = 俯角：K.EL 是等距的斜视，接近 90° 是正上方俯视
const target = new THREE.Vector3(), home = new THREE.Vector3();
const bounds = new THREE.Box3();
const solids = () => Object.values(P).filter((p) => p.def.kind === 'board' || p.def.kind === 'shelf');
const corners = (def, h) => [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) =>
  new THREE.Vector3(def.x + def.w * i, h * k, def.z + def.d * j))));
for (const p of solids()) for (const q of corners(p.def, 2)) bounds.expandByPoint(q);
const center = bounds.getCenter(new THREE.Vector3());
const camDir = () => new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
const camRight = () => new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
const camUp = () => new THREE.Vector3().crossVectors(camDir(), camRight());
const small = () => stage.clientWidth < 700;

// 算出"刚好装下整个场景"的相机位置
function fit() {
  const W = stage.clientWidth, H = stage.clientHeight, r = camRight(), u = camUp();
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of solids()) for (const q of corners(p.def, 2.2)) {
    const a = q.sub(center).dot(r), b = q.dot(u);
    u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
  }
  home.copy(center).addScaledVector(r, (u0 + u1) / 2).addScaledVector(u, (v0 + v1) / 2);
  fitHalf = Math.max((v1 - v0) / 2, (u1 - u0) / 2 / (W / H)) * (small() ? 1.04 : 1.1);
}
let fly = null; // 相机飞向某处的过渡
function flyTo(to, z, ms = 520) {
  fly = { from: target.clone(), fz: zoom, to, z, t0: performance.now(), ms };
  draw();
}
const overview = (ms) => { fit(); flyTo(home.clone(), 1, ms); }; // 视角可能被转过，先按当前朝向重算全景
// 一个零件连同站在它上面的小人所占的盒子
const partBox = (p) => corners(p.def, 1).map((q) => q.setY(q.y ? p.top.y + 1.5 : p.home.y));
// 镜头对准这一步落脚的零件，四周留出放图例的地方。不把出发点也框进来：
// 线程从远处跳过来时那样会把落点缩得比图例卡片还小，镜头飞过去的过程本身已经交代了它从哪来。
function focus(pts, ms, fill) { // fill：内部场景，尽量占满画面，不给四周留放卡片的边
  const r = camRight(), u = camUp(), W = stage.clientWidth, H = stage.clientHeight;
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of pts) {
    const a = p.dot(r), b = p.dot(u);
    u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
  }
  const sm = small(), half = Math.max((v1 - v0) / 2 + (fill ? 0.5 : sm ? 1.4 : 2.3), ((u1 - u0) / 2 + (fill ? 0.5 : sm ? 1.0 : 4.4)) / (W / H));
  const mid = new THREE.Vector3().addScaledVector(r, (u0 + u1) / 2).addScaledVector(u, (v0 + v1) / 2)
    .addScaledVector(camDir(), center.dot(camDir()));
  // 最近只推到画面半高 5.3 个单位（手机 3.9）：用绝对尺度，场景再大，放大后的零件也一样大
  flyTo(mid, fill ? fitHalf / half : Math.max(1, fitHalf / Math.max(half, sm ? 3.9 : 5.3)), ms);
}
function placeCam() {
  const W = stage.clientWidth, H = stage.clientHeight, half = fitHalf / zoom;
  renderer.setSize(W, H, false);
  cam.top = half; cam.bottom = -half; cam.left = -half * W / H; cam.right = half * W / H;
  cam.position.copy(target).addScaledVector(camDir(), 150);
  cam.up.copy(camUp()); // 俯视到正上方时 (0,1,0) 会和视线重合，所以用屏幕的上方向
  cam.lookAt(target);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  K.faceSilks(camRight());
  sun.target.position.copy(center);
  sun.position.copy(center).add(new THREE.Vector3(-10, 26, 4).applyAxisAngle(new THREE.Vector3(0, 1, 0), az - Math.PI / 4));
  const s = sun.shadow.camera;
  s.left = s.bottom = -30; s.right = s.top = 30; s.near = 1; s.far = 90; s.updateProjectionMatrix();
}
const toScreen = (v) => {
  const q = v.clone().project(cam);
  return [(q.x * 0.5 + 0.5) * stage.clientWidth, (-q.y * 0.5 + 0.5) * stage.clientHeight];
};

// ---------- 步骤回放 ----------
let L = 0, S = 0;
const marks = new THREE.Group(); // 轨迹和落点光圈
world.add(marks);
let hops = [], applyGen = 0; // 正在跳的小人（一步里可能几个一起跳）
const lesson = () => D.lessons[L];
// 课可以是一棵树（分层的讲法）：最上面一课最宏观，课里的盖板 / 零件带 opens，点开就进到下一层的那一课；没有 parent 的课照旧平铺。
const tree = D.lessons.some((l) => l.parent != null);
const lessonAt = Object.fromEntries(D.lessons.filter((l) => l.id != null).map((l) => [l.id, D.lessons.indexOf(l)]));
const parentOf = (l) => (D.lessons[l].parent != null ? lessonAt[D.lessons[l].parent] : -1);
const kidsOf = (l) => D.lessons.map((x, i) => i).filter((i) => D.lessons[l].id != null && D.lessons[i].parent === D.lessons[l].id);
const pathTo = (l) => (parentOf(l) < 0 ? [l] : [...pathTo(parentOf(l)), l]);
const came = {}; // 点开某一层时，上一层停在第几步；回去时回到那一步
const deepen = (hex, k = 0.5) => { const raw = new THREE.Color(hex); return '#' + (K.lum(raw) > 0.45 ? raw.lerp(new THREE.Color(K.INK), k) : raw).getHexString(); }; // 浅色压深，白字才读得出
const stepColor = (st) => (st.thread ? D.threads[st.thread].color : deepen(P[way(st).slice(-1)[0]].def.color, 0.55)); // 没有线程的步（只是指着一样东西讲）用那个零件的颜色
const way = (st) => (Array.isArray(st.at) ? st.at : [st.at]);
const legendOf = (id) => ((P[id].model && P[id].model.legend) || []).map((l) => ({ part: P[id], l }));
// 这一步讲哪几条图例：步骤里点了名就用点名的（可以指到旁边别的零件上），没点名就是落点零件的全部
const legendFor = (st) => (st.cards ? st.cards.map(([id, title]) => legendOf(id).find((x) => x.l.title === title)) : legendOf(way(st).slice(-1)[0]));
let inspecting = null; // 正在单独查看的零件（点出来的），不属于任何步骤
// 进入零件内部：整个画面换成这个零件自己的大场景，有它自己的一串小步骤，把内部算法一步步演出来
let deep = null; // { id, m, i }
const DEEPS = {};
const hasDeep = (id) => !!(MODELS[P[id].def.model] && MODELS[P[id].def.model].deep);
const deepBox = (m) => [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) =>
  new THREE.Vector3((i - 0.5) * m.size[0], k * (m.height || 3), (j - 0.5) * m.size[1]))));
// 这一小步镜头框住哪一块：步骤里给了 view: [x0, z0, x1, z1, 高?] 就推近到那一块，没给就看整个场景
function deepView(ms) {
  const v = deep.m.steps[deep.i].view;
  focus(v ? [0, 1].flatMap((k) => [[v[0], v[1]], [v[2], v[1]], [v[0], v[3]], [v[2], v[3]]].map(([x, z]) => new THREE.Vector3(x, k * (v[4] ?? 1.6), z)))
    : deepBox(deep.m), ms, true);
}
function enter(id, i = 0, animate = false) {
  if (!hasDeep(id)) return;
  hideBrief();
  const d = P[id].def;
  if (!DEEPS[id]) {
    DEEPS[id] = MODELS[d.model].deep(K, { color: d.color, label: d.label, sub: d.sub, threads: threadColors });
    scene.add(DEEPS[id].group);
  }
  for (const k of Object.keys(DEEPS)) DEEPS[k].group.visible = k === id;
  world.visible = false;
  const m = DEEPS[id], fresh = !deep || deep.id !== id;
  deep = { id, m, i: Math.max(0, Math.min(m.steps.length - 1, i)) };
  inspecting = null;
  shadowStale = true;
  m.set(m.steps[deep.i].state || {}, animate && !fresh);
  deepView(animate && !fresh ? 650 : 0);
  // 内部场景占满了画面，没有空地放卡片：画面上只留带编号的小圆点，文字放在右边面板里
  $('#cards').innerHTML = '';
  avoid = [];
  cardEls = [];
  panel();
  history.replaceState(null, '', `#in-${id}-${deep.i + 1}`);
  draw();
}
function leave() {
  for (const k of Object.keys(DEEPS)) DEEPS[k].group.visible = false;
  world.visible = true;
  deep = null;
}

// ---------- 用道具搭的小场景（brief）----------
// 分层的课里，模块这一层如果它的模型导出了 brief，这一课就不看板子，改看一个用道具工具箱搭的小场景：
//   export function brief(K, P, { color, label }) → { size: [宽, 深], height?, make() → { group, … }, acts: [async (S) => {…}, …] }
// make 搭出开场的样子；acts 和这一课的步一一对应，第 i 步就是做 acts[i]（动作是道具的操作，带动画）。
// 道具是"做动作"而不是"摆状态"，所以直接跳到第 N 步时：重新 make，开着瞬间完成把前 N−1 步做一遍，再放第 N 步的动画。
// 道具是正对着读者摆的（传送带从左到右），所以这时镜头转到正面（方位 0），离开时转回去。
const BRIEFS = {};
let briefOn = null, briefGen = 0, azBefore = 0;
const briefOf = (l) => { const id = D.lessons[l].part, m = id && P[id] && MODELS[P[id].def.model]; return m && m.brief ? id : null; };
const briefBox = (b) => [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => new THREE.Vector3((i - 0.5) * b.size[0], k * (b.height || 2.6), (j - 0.5) * b.size[1]))));
function hideBrief() {
  if (!briefOn) return;
  briefGen++;
  for (const b of Object.values(BRIEFS)) if (b.S) b.S.group.visible = false;
  world.visible = true;
  az = azBefore; briefOn = null;
}
async function showBrief(id, animate) {
  const d = P[id].def, gen = ++briefGen;
  const b = BRIEFS[id] || (BRIEFS[id] = MODELS[d.model].brief(K, PROPS, { color: d.color, label: d.label }));
  if (!briefOn) { azBefore = az; az = 0; }
  briefOn = id;
  world.visible = false;
  for (const k of Object.keys(DEEPS)) DEEPS[k].group.visible = false;
  for (const o of Object.values(BRIEFS)) if (o.S) scene.remove(o.S.group);
  b.S = b.make(); scene.add(b.S.group);
  marks.clear(); $('#cards').innerHTML = ''; avoid = []; cardEls = [];
  shadowStale = true;
  focus(briefBox(b), animate ? 600 : 0, true);
  panel();
  history.replaceState(null, '', `#${L + 1}-${S + 1}`);
  draw();
  PROPS.instant(true);
  for (let i = 0; i < S && gen === briefGen; i++) await b.acts[i](b.S);
  if (gen !== briefGen) return;
  PROPS.instant(!animate);
  shadowStale = true; draw();
  await b.acts[S](b.S);
  if (gen === briefGen) PROPS.instant(false);
}

// 从这一课开头重放到第 upto 步：每个线程在哪、零件显隐、每个零件的状态、每一步走过的折线
function replay(upto) {
  const pos = {}, vis = {}, state = {}, legs = [], moves = [];
  // 在板子上走的 Item（一条请求、一包 token）：课的开头可以先摆几个（items），步里用 ['item', id, { at, via?, from?, label?, color?, kind?, gone? }] 让它走。
  // 记的是"现在在哪"，所以跳到任意一步都摆得对；上一步的样子另存一份，用来放"从哪走过来"的动画。
  let items = {}, itemsWas = {};
  for (const [id, it] of Object.entries(lesson().items || {})) items[id] = { ...it, _i: -1 };
  const on = {}; // 每个线程此刻站在哪个零件上
  // 每课从时间线上不同的地方开始：课里可以给开头的状态（state），也可以列出这时还不存在的零件和线程（absent，线程写 @id）
  const ls = lesson(), absent = ls.absent || [], init = ls.state || {}, homes = ls.homes || {};
  threadIds.forEach((t) => { on[t] = homes[t] || D.threads[t].home; pos[t] = standAt(on[t], t); vis['@' + t] = !absent.includes('@' + t); });
  D.parts.forEach((p) => { vis[p.id] = !p.hidden && !absent.includes(p.id); state[p.id] = { ...(p.state || {}), ...(init[p.id] || {}) }; });
  ls.steps.slice(0, upto + 1).forEach((st, i) => {
    if (i === upto) itemsWas = Object.fromEntries(Object.entries(items).map(([id, it]) => [id, { ...it }]));
    // 这一步的主角线程走一段；also 里的线程同一时刻也各走一段（比如两张卡上的进程一起算）。还没出现的线程第一次走就出现
    for (const mv of [st, ...(st.also || [])]) {
      if (!mv.thread) { const land = way(mv).slice(-1)[0]; legs.push({ i, main: mv === st, thread: null, pts: [P[land].top.clone()], from: null, land }); continue; } // 没有线程：谁也不动，只是指着这个零件讲（步号圆圈落在零件上）
      vis['@' + mv.thread] = true;
      const pts = [pos[mv.thread].clone()];
      for (const id of way(mv)) pts.push(standAt(id, mv.thread));
      pos[mv.thread] = pts[pts.length - 1];
      legs.push({ i, main: mv === st, thread: mv.thread, pts, from: on[mv.thread], land: way(mv).slice(-1)[0] });
      on[mv.thread] = way(mv).slice(-1)[0];
    }
    for (const [op, id, arg] of st.fx || []) {
      if (op === 'set') Object.assign(state[id], arg);
      else if (op === 'item') { if (arg.gone) delete items[id]; else items[id] = { ...(items[id] || {}), via: null, from: null, ...arg, _i: i }; }
      else {
        vis[id] = op === 'show';
        if (i === upto && arg && arg.from) moves.push([id, arg.from]); // 这一步里"从别处挪过来"的零件
      }
    }
    for (const g of legs) { // 没有线程的步：这个零件上摆着 Item 时，步号圆圈让到这一排 Item 的后面，不压住牌子上的字
      const dd = P[g.land].def, here = Object.values(items).filter((it) => it.at === g.land);
      if (g.i !== i || g.thread || dd.kind === 'lid' || !here.length) continue;
      const sc = ls.itemScale || 1, total = here.reduce((a, it) => a + itemWide(it), 0) + 0.3 * (here.length - 1);
      g.pts = [new THREE.Vector3(dd.x + dd.w / 2 - (total / 2 - 0.4) * sc, P[g.land].top.y + 0.55 * sc, dd.z + dd.d / 2 - 0.95 * sc)]; // 这一排的左头、靠里一点：还在零件上，又不压字
    }
  });
  return { pos, vis, state, legs, moves, items, itemsWas };
}
// 两点之间一道抛物线；走的时候像跳过去，不用在板子上绕路
function arc(a, b) {
  const mid = a.clone().lerp(b, 0.5);
  mid.y = Math.max(a.y, b.y) + 1.1 + a.distanceTo(b) * 0.16;
  return new THREE.QuadraticBezierCurve3(a.clone().setY(a.y + 0.35), mid, b.clone().setY(b.y + 0.35));
}
function legCurve(pts) {
  const path = new THREE.CurvePath();
  for (let i = 1; i < pts.length; i++) if (pts[i - 1].distanceTo(pts[i]) > 0.05) path.add(arc(pts[i - 1], pts[i]));
  return path;
}

// 把板子上的 Item 摆到这一步该在的地方。这一步里动了的：从上一步的位置（新出现的从 from 那个零件）沿弧线走过来，via 是途经的零件（比如管道）。
const IT = {}; // id → { obj, sig }
const itemWide = (it) => (it.kind === 'crate' ? 1 : Math.max(1.0, Math.min(3.6, 0.5 + 0.36 * String(it.label || '').length))); // 和 props.js 里牌子的宽度同一个算法
function itemSpots(set) { // 每个 Item 站哪：零件顶上排成一排（按牌子的宽度排开，不叠）；盖板很大，排在靠里的半边，不压住盖板上的字
  const scale = lesson().itemScale || 1, by = {}, out = {};
  for (const [id, it] of Object.entries(set)) (by[it.at] = by[it.at] || []).push(id);
  for (const [at, ids] of Object.entries(by)) {
    const p = P[at], d = p.def, lid = d.kind === 'lid';
    const wide = lid && d.w > d.d * 2.5; // 很宽的盖板：排在右头、沿纵深排成一列，不贴着连线的那条边
    const ws = ids.map((id) => itemWide(set[id]) * scale), gap = 0.3 * scale, total = ws.reduce((a, b) => a + b, 0) + gap * (ids.length - 1);
    let x = -total / 2;
    ids.forEach((id, k) => {
      const cx = x + ws[k] / 2; x += ws[k] + gap;
      out[id] = wide ? new THREE.Vector3(d.x + d.w * 0.86, p.top.y, d.z + d.d / 2 + (k - (ids.length - 1) / 2) * 0.95 * scale)
        : new THREE.Vector3(d.x + d.w / 2 + cx, p.top.y + (lid ? 0 : 0.55 * scale), d.z + d.d / 2 - (lid ? d.d * 0.3 : 0)); // 零件上的抬高一点：零件顶上常有立着的小东西
    });
  }
  return out;
}
const partTop = (id) => { const p = P[id], d = p.def; return new THREE.Vector3(d.x + d.w / 2, p.top.y, d.z + d.d / 2); };
function syncItems(items, was, animate, gen) {
  const scale = lesson().itemScale || 1, now = itemSpots(items), before = itemSpots(was);
  for (const id of Object.keys(IT)) if (!items[id]) { const o = IT[id].obj; delete IT[id]; if (animate) PROPS.vanish(K, o, 260); else world.remove(o); }
  for (const [id, it] of Object.entries(items)) {
    const sig = [it.label, it.color, it.kind, scale].join('|'), to = now[id];
    let e = IT[id];
    const fresh = !e || e.sig !== sig;
    if (fresh) { if (e) world.remove(e.obj); e = IT[id] = { obj: PROPS.item(K, { label: it.label, color: it.color, kind: it.kind || 'tag' }), sig }; world.add(e.obj); }
    const o = e.obj, start = animate && it._i === S ? (before[id] || (it.from ? partTop(it.from) : null)) : null;
    o.scale.setScalar(scale); o.position.copy(to);
    if (start && start.distanceTo(to) > 0.05) { // 走过来
      const pts = [start, ...(it.via || []).map(partTop), to], path = new THREE.CurvePath();
      for (let i = 1; i < pts.length; i++) { const mid = pts[i - 1].clone().lerp(pts[i], 0.5); mid.y = Math.max(pts[i - 1].y, pts[i].y) + 1.2 + pts[i - 1].distanceTo(pts[i]) * 0.14; path.add(new THREE.QuadraticBezierCurve3(pts[i - 1], mid, pts[i])); }
      o.position.copy(start);
      K.tween(560 * path.curves.length, (k) => { if (gen === applyGen) o.position.copy(path.getPoint(Math.min(1, k))); });
    } else if (animate && it._i === S && fresh) K.tween(260, (k) => { if (gen === applyGen) o.scale.setScalar(scale * (0.4 + 0.6 * k)); }); // 原地冒出来 / 换了牌子
  }
}

function apply(animate) {
  const steps = lesson().steps, { pos, vis, state, legs, moves, items, itemsWas } = replay(S), gen = ++applyGen;
  inspecting = null;
  shadowStale = true;
  if (deep) leave();
  if (briefOf(L)) { showBrief(briefOf(L), animate).catch((e) => console.error(e)); return; } // 这一课是用道具搭的小场景，不看板子
  hideBrief();
  for (const p of D.parts) {
    const q = P[p.id];
    if (!q) continue;
    q.body.visible = vis[p.id];
    if (q.model && q.model.set) {
      const js = JSON.stringify(state[p.id]);
      if (js !== q.stateJs) { q.model.set(state[p.id], animate && q.stateJs !== undefined); q.stateJs = js; }
    }
  }
  syncItems(items, itemsWas, animate, gen);
  $('#legend').style.visibility = threadIds.some((t) => vis['@' + t]) ? '' : 'hidden'; // 没有小人的课不摆线程的图例
  marks.clear();
  // 只画当前这一步的几跳，上一步留个淡影；更早的只留编号，不然线会叠成一团
  const now = legs.filter((g) => g.i === S), main = now.find((g) => g.main);
  for (const leg of legs.filter((g) => g.i >= S - 1)) {
    const path = legCurve(leg.pts), cur = leg.i === S;
    if (!path.curves.length) continue;
    marks.add(new THREE.Mesh(new THREE.TubeGeometry(path, 48 * path.curves.length, cur ? 0.045 : 0.03, 8),
      new THREE.MeshBasicMaterial({ color: D.threads[leg.thread].color, transparent: true, opacity: cur ? 0.85 : 0.22 })));
  }
  // 当前落点：抬起来一点，脚下垫一圈线程颜色的光（几个线程一起动就有几处）
  const land = steps.length ? main.land : null, lands = now.map((g) => g.land);
  for (const p of Object.values(P)) if (!FIXED.includes(p.def.kind)) p.body.position.set(0, lands.includes(p.def.id) ? 0.14 : 0, 0);
  // 挪过来的零件：从原来那个零件的位置划一道弧飞到自己的位置（冻结的内存表、刚压好的表文件）
  if (animate) for (const [id, from] of moves) {
    const body = P[id].body, lift = body.position.y, off = P[from].home.clone().sub(P[id].home);
    body.position.set(off.x, lift + off.y, off.z);
    K.tween(850, (k) => { if (gen === applyGen) body.position.set(off.x * (1 - k), lift + off.y * (1 - k) + Math.sin(Math.PI * k) * 1.5, off.z * (1 - k)); });
  }
  for (const g of now) {
    const d = P[g.land].def, halo = new THREE.Mesh(K.rbox(d.w + 0.36, 0.03, d.d + 0.36, 0.26),
      new THREE.MeshBasicMaterial({ color: g.thread ? D.threads[g.thread].color : stepColor(steps[S]) }));
    marks.add(K.at(halo, d.x + d.w / 2, (baseY[d.on] ?? 0) + 0.005, d.z + d.d / 2));
  }
  hops = [];
  threadIds.forEach((t) => { T[t].position.copy(pos[t]); T[t].visible = vis['@' + t]; });
  if (steps.length) {
    if (animate) for (const g of now) {
      const path = legCurve(g.pts);
      if (path.curves.length) hops.push({ path, tok: T[g.thread], end: pos[g.thread], t0: performance.now(), ms: 520 * path.curves.length });
    }
    // 镜头框住主角线程的落点和这一步讲到的零件。同时在动的别的线程不硬框进来（它们常在另一块板上，框进来零件就太小了）；
    // 要让读者看它，就在 cards 里点名它那边的零件
    // 课里给了 frame 就整课用同一个取景（分层的课：'all' = 全景，或框住打开的那一块），小人在里面跳，镜头不跟着晃
    const shown = legendFor(steps[S]), fr = steps[S].frame || lesson().frame; // 步自己写了 frame 就用它的（清点一排零件时，一步推近一个）
    if (fr === 'all') overview(animate ? 700 : 0);
    else focus([...new Set([...(fr ? fr.map((id) => P[id]) : [P[land]]), ...shown.map((x) => x.part)])].flatMap(partBox), animate ? 700 : 0);
    cards(shown, [...lands, main.from].filter(Boolean));
  } else {
    overview(animate ? 620 : 0);
    cards(null);
  }
  panel();
  history.replaceState(null, '', `#${L + 1}-${S + 1}`);
  draw();
}

// ---------- 右侧面板 ----------
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
// 哪几步经过这个零件（落在它上面，或者点名讲了它的图例），点一下就跳过去
function visits(id) {
  const rows = D.lessons.flatMap((ls, l) => ls.steps.map((st, i) => ({ l, i, st }))
    .filter(({ st }) => [st, ...(st.also || [])].some((mv) => way(mv).slice(-1)[0] === id) || (st.cards || []).some(([p]) => p === id)));
  return rows.length ? '<h3>经过它的步骤</h3><ol class="steps">' + rows.map(({ l, i, st }) =>
    `<li data-l="${l}" data-i="${i}"><span class="n" style="background:${stepColor(st)}">${i + 1}</span><div><b>${esc(D.lessons[l].title)} · ${esc(st.title)}</b></div></li>`).join('') + '</ol>' : '';
}
const legendList = (items, cls) => (items.length ? `<ul class="lg ${cls}">${items.map(({ l }) => `<li><b>${esc(l.title)}</b>${esc(l.text)}<small>${esc(l.ref[0])}:${l.ref[1]}${l.ref[2] > l.ref[1] ? '–' + l.ref[2] : ''}</small></li>`).join('')}</ul>` : '');
function panel() {
  const ls = lesson(), n = ls.steps.length;
  const codeBox = (code) => { // 代码由构建脚本按 [文件, 起, 止] 从仓库逐字取好、做好语法高亮（每行一段 HTML），放在 D.src 里
    const src = code && D.src[`${code[0]}:${code[1]}-${code[2]}`];
    return src ? `<div class="code"><div class="ref" title="${esc(code[0])}"><b>${esc(code[0].split('/').pop())}:${code[1]}–${code[2]}</b><span>${esc(code[0].split('/').slice(0, -1).join('/'))}</span></div><pre>${src.map((ln, k) => `<i>${code[1] + k}</i>${ln || ' '}`).join('\n')}</pre></div>` : '';
  };
  const aboutBox = (rows, kid) => (!rows ? '' : kid // 一块东西的介绍：做什么、为什么这样、进来什么出去什么
    ? `<span class="about">${rows.map(([k, v]) => `<span><i>${esc(k)}</i>${esc(v)}</span>`).join('')}</span>`
    : `<dl class="about">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`);
  const dsBox = (id) => { // 这一步点名的数据结构：代码里叫什么、是哪种结构（CS 名词）、具体类型、怎么读，下面是定义它的那几行
    const d = D.structs[id];
    return `<div class="ds"><div class="dsh"><code>${esc(d.name)}</code><em>${esc(d.kind)}</em></div><dl><dt>类型</dt><dd>${esc(d.type)}</dd><dt>怎么读</dt><dd>${esc(d.read)}</dd></dl>${codeBox(d.ref)}${codeBox(d.ref2)}</div>`;
  };
  const diveBtn = (id) => (hasDeep(id) ? `<button class="dive" data-id="${id}">${tree ? '再往里一层：' : ''}进入 ${esc(P[id].def.label)} 内部，一步步看 →</button>` : '');
  if (deep) {
    const d = P[deep.id].def, m = deep.m;
    const badge = deepen(d.color, 0.55); // 浅色零件的步号圈压深，白字才读得出
    $('#body').innerHTML = `<div class="kicker"><a id="up">← ${esc(D.title)}</a> › ${esc(d.label)} 内部</div><h2>${esc(m.title)}</h2><p class="intro${deep.i ? ' folded' : ''}">${esc(m.intro || '')}</p>`
      + '<ol class="steps">' + m.steps.map((st, i) => `<li class="${i === deep.i ? 'cur' : i < deep.i ? 'done' : ''}" data-d="${i}"><span class="n" style="background:${badge}">${i + 1}</span><div><b>${esc(st.title)}</b>`
        + (i === deep.i ? `<p>${esc(st.text)}</p>` + ((st.notes || []).length ? '<ul class="pins">' + st.notes.map((nt, k) =>
          `<li><em style="background:${d.color}">${k + 1}</em><span><b>${esc(nt.title.replace(/^[\u2460-\u2473]\s*/, ''))}</b>${esc(nt.text)}</span></li>`).join('') + '</ul>' : '') + codeBox(st.code) : '')
        + '</div></li>').join('') + '</ol>';
    $('#prev').disabled = false;
    $('#next').disabled = false;
    $('#next').textContent = deep.i < m.steps.length - 1 ? '下一步 →' : '回到整体 →';
    $('#app').classList.add('inside');
    const cur = $('#body li.cur');
    if (deep.i === 0) $('#body').scrollTop = 0; // 第一步要能看到标题和开场白
    else if (cur && !small()) cur.scrollIntoView({ block: 'nearest' });
    return;
  }
  $('#app').classList.remove('inside');
  if (inspecting) {
    const d = P[inspecting].def;
    $('#body').innerHTML = `<div class="kicker">零件</div><h2>${esc(d.label)}</h2>${d.sub ? `<p class="intro">${esc(d.sub)}</p>` : ''}`
      + (legendList(legendOf(inspecting), 'open') || '<p class="scope">这个零件还没有图例。</p>') + diveBtn(inspecting) + visits(inspecting) + '<button id="back">← 回到步骤</button>';
    return;
  }
  const up = parentOf(L), kids = kidsOf(L);
  const kicker = !tree ? `第 ${L + 1} 课 / 共 ${D.lessons.length} 课`
    : up < 0 ? '最上面一层' : pathTo(L).slice(0, -1).map((i) => `<a class="crumb" data-l="${i}">${esc(D.lessons[i].title)}</a>`).join(' › ') + ' ›';
  let h = `<div class="kicker">${kicker}</div><h2>${esc(ls.title)}</h2><p class="intro${n && S ? ' folded' : ''}">${esc(ls.intro)}</p>${aboutBox(ls.about)}`
    + (ls.take && !S ? `<p class="take"><b>要带走的三件事</b>${ls.take.map((t, i) => `<span>${'①②③④'[i]} ${esc(t)}</span>`).join('')}</p>` : ''); // 开场白只在这一课的第 1 步完整显示；之后收成一行（点一下展开），右栏留给当前这一步
  if (!n) {
    h += `<h3>这块板子怎么看</h3><dl class="howto">${D.howto.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
    h += `<p class="scope">${esc(D.not_covered)}</p>`;
  } else {
    h += '<ol class="steps">' + ls.steps.map((st, i) => {
      const c = stepColor(st), cur = i === S;
      let li = `<li class="${cur ? 'cur' : i < S ? 'done' : ''}" data-i="${i}"><span class="n" style="background:${c}">${i + 1}</span><div><b>${esc(st.title)}</b>`;
      if (cur) {
        li += `<p>${esc(st.text)}</p>`;
        li += (st.ds || []).map(dsBox).join('') + codeBox(st.code);
        // 手机上图例卡只放得下标题，正文和出处列在这里
        const at = way(st).slice(-1)[0], to = lessonAt[P[at].def.opens]; // 落在一块盖板 / 一个能点开的零件上：给一个"点开"的按钮；已经在它那一层了才是"进入内部"
        li += legendList(legendFor(st), '') + (to !== undefined && to !== L ? `<button class="dive openk" data-l="${to}">点开 ${esc(P[at].def.label)} →</button>` : diveBtn(at));
      }
      return li + '</div></li>';
    }).join('') + '</ol>';
    if (kids.length) h += `<h3>${up < 0 ? '哪一块都可以点开' : '这一层里可以点开'}</h3><div class="kids">${kids.map((i) => `<button class="openk" data-l="${i}"><b>${esc(D.lessons[i].title)}</b><span>${esc(D.lessons[i].intro)}</span>${aboutBox((D.lessons[i].about || []).slice(0, 1), true)}</button>`).join('')}</div>`;
    if (D.footnote) h += `<p class="scope">${esc(D.footnote)}</p>`;
    if (up >= 0) h += `<button id="upl">← 回到 ${esc(D.lessons[up].title)}</button>`;
  }
  $('#body').innerHTML = h;
  const last = S >= n - 1;
  if (tree) { // 一层讲完：回到上一层；最上面一层讲完就等读者自己点开一块
    $('#prev').disabled = S === 0 && up < 0;
    $('#next').textContent = last ? (up < 0 ? '点开一块往下看' : '回到上一层 ↑') : '下一步 →';
    $('#next').disabled = last && up < 0;
    $('#lessons').innerHTML = pathTo(L).map((i) => `<button data-l="${i}"${i === L ? ' class="on"' : ''}>${esc(D.lessons[i].title)}</button>`).join('<span>›</span>')
      + (kids.length ? '<span>点开 ▸</span>' + kids.map((i) => `<button data-l="${i}" class="kid">${esc(D.lessons[i].title)}</button>`).join('') : '');
  } else {
    $('#prev').disabled = L === 0 && S === 0;
    $('#next').textContent = last ? (L < D.lessons.length - 1 ? '下一课 →' : '到头了') : '下一步 →';
    $('#next').disabled = last && L === D.lessons.length - 1;
    document.querySelectorAll('#lessons button').forEach((b, i) => b.classList.toggle('on', i === L));
  }
  const cur = $('#body li.cur');
  if (S === 0) $('#body').scrollTop = 0;
  else if (cur && !small()) cur.scrollIntoView({ block: 'nearest' });
}
function go(l, s, animate) {
  L = Math.max(0, Math.min(D.lessons.length - 1, l));
  S = Math.max(0, Math.min(Math.max(0, lesson().steps.length - 1), s));
  apply(animate);
}
// 分层的课：跳到树上的另一课。往下点开时记住这一层停在哪一步；回到上面某一层时回到当初离开的那一步
function jump(l, animate = true) {
  const path = pathTo(L), k = path.indexOf(l);
  if (k >= 0 && k < path.length - 1) return go(l, came[path[k + 1]] ?? 0, false);
  if (parentOf(l) === L) came[l] = S;
  go(l, 0, animate);
}
const upLevel = () => parentOf(L) >= 0 && jump(parentOf(L));
const next = () => (deep ? (deep.i < deep.m.steps.length - 1 ? enter(deep.id, deep.i + 1, true) : apply(false))
  : S < lesson().steps.length - 1 ? go(L, S + 1, true) : tree ? upLevel() : go(L + 1, 0, true));
const prev = () => (deep ? (deep.i > 0 ? enter(deep.id, deep.i - 1, false) : apply(false))
  : S > 0 ? go(L, S - 1, false) : tree ? upLevel() : L > 0 && go(L - 1, D.lessons[L - 1].steps.length - 1, false));

// ---------- 标注卡 + 引线 ----------
let cardEls = [];
function anchorOf(c) {
  if (c.pos) return c.pos.clone();
  if (c.part) { const [x, y, z] = turned(c.part.def, ...c.local); return c.part.group.position.clone().add(new THREE.Vector3(x, y + c.part.body.position.y, z)); }
  if (c.at[0] === '@') return T[c.at.slice(1)].position.clone().setY(T[c.at.slice(1)].position.y + 0.6);
  return P[c.at].top.clone();
}
// 全景时标注是这一课的几句导览；放大到某个零件时，换成这个零件自己的图例，引线指到它内部的具体部位
let avoid = []; // 放大时卡片要让开的零件：落点、出发点、被讲到的零件
// items 是这一步要讲的图例（引线指到零件内部的具体部位）；没有 items 就是全景，放这一课的几句导览
function cards(items, keepClear = []) {
  $('#cards').innerHTML = '';
  const tint = (hex) => { // 浅色零件的卡片描边压深一点
    const raw = new THREE.Color(hex);
    return '#' + (K.lum(raw) > 0.45 ? raw.lerp(new THREE.Color(K.INK), 0.5) : raw).getHexString();
  };
  const make = (color, title, text, ref) => {
    const el = document.createElement('div');
    el.className = 'card';
    el.style.setProperty('--c', color);
    el.innerHTML = `<b>${esc(title)}</b><p>${esc(text)}</p>` + (ref ? `<small>${esc(ref[0].split('/').pop())}:${ref[1]}${ref[2] > ref[1] ? '–' + ref[2] : ''}</small>` : '');
    $('#cards').appendChild(el);
    return el;
  };
  if (items) {
    avoid = [...new Set([...keepClear.map((id) => P[id]), ...items.map((x) => x.part)])];
    cardEls = items.map(({ part, l }) => { const color = tint(part.def.color); return { el: make(color, l.title, l.text, l.ref), color, part, local: l.at }; });
  } else {
    avoid = [];
    cardEls = (lesson().callouts || []).map((c) => {
      const color = tint(c.at[0] === '@' ? D.threads[c.at.slice(1)].color : P[c.at].def.color);
      return { el: make(color, c.title, c.text), color, at: c.at };
    });
  }
}
// 点一个零件：镜头对准它，摆出它的全部图例。再点空白处或走一步就回到步骤。
function inspect(id) {
  inspecting = id;
  focus(partBox(P[id]), 600);
  cards(legendOf(id), [id]);
  panel();
  draw();
}
// 凸包（屏幕坐标），用来知道板子和底座在画面上占了哪一块
function hull(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const p of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return half(pts).concat(half(pts.reverse()));
}
const inside = (poly, x, y) => {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (c !== 0) { if (sign && Math.sign(c) !== sign) return false; sign = Math.sign(c); }
  }
  return true;
};
function hitsPoly(poly, x, y, w, h) {
  for (let i = 0; i <= 5; i++) for (let j = 0; j <= 3; j++) if (inside(poly, x + w * i / 5, y + h * j / 3)) return true;
  return poly.some(([px, py]) => px > x && px < x + w && py > y && py < y + h);
}
// 标注卡不许压住它要讲的东西：全景时避开板子和底座，放大时避开当前这个零件。
// 从锚点朝四周找第一个放得下的空位，取引线最短的那个。
function layout() {
  const W = stage.clientWidth, H = stage.clientHeight, sm = small();
  const polys = deep || briefOn ? [] : avoid.length ? avoid.filter((p) => p.def.kind !== 'shelf').map((p) => hull(partBox(p).map(toScreen)))
    : solids().map((p) => hull(corners(p.def, p.top.y).map(toScreen)));
  const keep = [...document.querySelectorAll('#title, #legend, #tools')].map((el) => {
    const r = el.getBoundingClientRect(), s = stage.getBoundingClientRect();
    return { x: r.left - s.left - 6, y: r.top - s.top - 6, w: r.width + 12, h: r.height + 12 };
  });
  const boxes = [];
  const free = (x, y, w, h) => x >= 6 && y >= 6 && x + w <= W - 6 && y + h <= H - 6
    && !polys.some((q) => hitsPoly(q, x, y, w, h))
    && !boxes.concat(keep).some((b) => x < b.x + b.w + 8 && b.x < x + w + 8 && y < b.y + b.h + 8 && b.y < y + h + 8);
  for (const c of cardEls) {
    const [ax, ay] = toScreen(anchorOf(c)), w = c.el.offsetWidth || 1, h = c.el.offsetHeight || 1;
    let best = null;
    if (ax > -40 && ax < W + 40 && ay > -40 && ay < H + 40) {
      for (let k = 0; k < 32 && !(best && best.r < 30); k++) {
        const t = k / 32 * Math.PI * 2, dx = Math.cos(t), dy = Math.sin(t), ext = Math.abs(dx) * w / 2 + Math.abs(dy) * h / 2;
        for (let r = sm ? 14 : 26; r < (best ? best.r : 620); r += 10) {
          const x = ax + dx * (r + ext) - w / 2, y = ay + dy * (r + ext) - h / 2;
          if (free(x, y, w, h)) { best = { r, x, y }; break; }
        }
      }
    }
    c.el.style.visibility = best ? 'visible' : 'hidden';
    if (best) boxes.push({ c, ax, ay, x: best.x, y: best.y, w, h });
  }
  let svg = '';
  for (const b of boxes) {
    b.c.el.style.transform = `translate(${Math.round(b.x)}px,${Math.round(b.y)}px)`;
    const px = Math.max(b.x, Math.min(b.x + b.w, b.ax)), py = Math.max(b.y, Math.min(b.y + b.h, b.ay));
    const d = `M${px.toFixed(1)} ${py.toFixed(1)}L${b.ax.toFixed(1)} ${b.ay.toFixed(1)}`, c = `cx="${b.ax.toFixed(1)}" cy="${b.ay.toFixed(1)}"`;
    svg += `<path class="under" d="${d}"/><path d="${d}" stroke="${b.c.color}"/><circle ${c} r="5.5" fill="#fffdf8"/><circle ${c} r="3.5" fill="${b.c.color}"/>`;
  }
  // 每一步落点上的编号：当前这一步顶在小人头上，醒目；走过的只在每个零件上留最近的那一个，小而淡，
  // 而且当前这一步落脚的零件上不留旧号——同一个零件来回走十几趟时，旧号叠成一摞会盖住当前这一步
  const { legs } = !deep && !briefOn && lesson().steps.length ? replay(S) : { legs: [] };
  const now = legs.filter((g) => g.i === S), here = new Set(now.map((g) => g.land)), last = {};
  for (const g of legs) if (g.i < S && g.thread && !here.has(g.land)) last[g.land] = g; // 没有小人的步不留旧编号：它只是指着一块讲，过去了就过去了
  for (const leg of [...Object.values(last), ...now]) {
    const cur = leg.i === S, end = leg.pts[leg.pts.length - 1];
    const [x, y] = toScreen(end.clone().setY(end.y + (cur ? 1.3 : 0.3)));
    svg += `<g opacity="${cur ? 1 : 0.45}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(cur ? 11 : 7.5) * (sm ? 0.75 : 1)}" fill="${leg.thread ? D.threads[leg.thread].color : stepColor(lesson().steps[leg.i])}" stroke="#fff" stroke-width="2"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}"${cur ? '' : ' style="font-size:9px"'}>${leg.i + 1}</text></g>`;
  }
  if (deep) svg += pinsSvg(W, H);
  $('#leads').setAttribute('viewBox', `0 0 ${W} ${H}`);
  $('#leads').innerHTML = svg;
}

// ---------- 内部场景的标注编号 ----------
// 锚点只画一个空心小圈，不遮住所指的字；编号圆圈放到附近一块"空地"上，用短线连回锚点。
// 空地是在刚渲染好的这一帧里找的：在锚点四周试一圈位置，挑颜色最均匀（底板）、离锚点又不太远、不和别的圆圈挤在一起的那个。
const shot = document.createElement('canvas'), shotCtx = shot.getContext('2d', { willReadFrequently: true });
let pinCache = { key: '', spots: [], ends: [] };
function pinsSvg(W, H) {
  const notes = deep.m.steps[deep.i].notes || [];
  if (!notes.length) return '';
  const anchors = notes.map((nt) => toScreen(new THREE.Vector3(...nt.at)));
  const key = deep.id + deep.i + anchors.map((a) => a.map(Math.round).join(',')).join(';');
  if (key !== pinCache.key) {
    const S = 2; // 缩小 2 倍再取像素：缩到 4 倍时细小的字会糊成一片"空地"，编号圆圈就落到数字上
    shot.width = Math.ceil(W / S); shot.height = Math.ceil(H / S);
    shotCtx.drawImage(renderer.domElement, 0, 0, shot.width, shot.height);
    const px = shotCtx.getImageData(0, 0, shot.width, shot.height).data;
    // 一个圆圈大小的方块里颜色起伏多大：越小越像空地
    const busy = (x, y) => {
      const cx = Math.round(x / S), cy = Math.round(y / S), r = 8; // 看圆圈周围 ±16 像素：圆圈半径 11，再留一点边
      let n = 0, sum = [0, 0, 0], sq = 0;
      const vals = [];
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        const xx = cx + i, yy = cy + j;
        if (xx < 0 || yy < 0 || xx >= shot.width || yy >= shot.height) return 1e9;
        const o = (yy * shot.width + xx) * 4, v = [px[o], px[o + 1], px[o + 2]];
        vals.push(v); sum[0] += v[0]; sum[1] += v[1]; sum[2] += v[2]; n++;
      }
      const m = sum.map((t) => t / n);
      for (const v of vals) sq += (v[0] - m[0]) ** 2 + (v[1] - m[1]) ** 2 + (v[2] - m[2]) ** 2;
      return Math.sqrt(sq / n);
    };
    const keep = [...document.querySelectorAll('#title, #legend, #tools')].map((el) => {
      const r = el.getBoundingClientRect(), s = stage.getBoundingClientRect();
      return [r.left - s.left - 14, r.top - s.top - 14, r.right - s.left + 14, r.bottom - s.top + 14];
    });
    const spots = [];
    anchors.forEach(([ax, ay]) => {
      let best = null;
      for (const dist of [46, 66, 90, 120, 160, 210]) for (let k = 0; k < 16; k++) {
        const t = (k / 16) * Math.PI * 2 - Math.PI / 4, x = ax + Math.cos(t) * dist, y = ay + Math.sin(t) * dist;
        if (x < 16 || y < 16 || x > W - 16 || y > H - 16) continue;
        if (keep.some(([l, tp, r, b]) => x > l && x < r && y > tp && y < b)) continue;
        if (spots.some(([sx, sy]) => Math.hypot(sx - x, sy - y) < 30)) continue;
        if (anchors.some(([bx, by]) => Math.hypot(bx - x, by - y) < 22)) continue; // 也别盖住别的锚点
        const score = busy(x, y) + dist * 0.12;
        if (!best || score < best[2]) best = [x, y, score];
      }
      spots.push(best ? [best[0], best[1]] : [ax + 30, ay - 34]);
    });
    // 引线从编号圆圈出发朝锚点走，碰到和底板颜色明显不同的地方（物体的边）就停：线指着那个东西，但不压它上面的字
    const at = (x, y) => { const o = (Math.round(y / S) * shot.width + Math.round(x / S)) * 4; return [px[o], px[o + 1], px[o + 2]]; };
    const ends = anchors.map(([ax, ay], k) => {
      const [x, y] = spots[k], floor = at(x, y), d = Math.hypot(x - ax, y - ay);
      for (let t = 14; t < d - 2; t += 2) {
        const qx = x + ((ax - x) / d) * t, qy = y + ((ay - y) / d) * t, c = at(qx, qy);
        if (Math.abs(c[0] - floor[0]) + Math.abs(c[1] - floor[1]) + Math.abs(c[2] - floor[2]) > 60) {
          if (d - t <= 50) return [qx, qy, true];
          break; // 碰到的边离锚点太远，说明是路上别的东西，不是它要指的那个
        }
      }
      return [ax + ((x - ax) / d) * Math.min(14, d), ay + ((y - ay) / d) * Math.min(14, d), false];
    });
    pinCache = { key, spots, ends };
  }
  let out = '';
  anchors.forEach((_, k) => {
    const [x, y] = pinCache.spots[k], [tx, ty, onEdge] = pinCache.ends[k], d = Math.hypot(x - tx, y - ty) || 1;
    const ex = x - ((x - tx) / d) * 11, ey = y - ((y - ty) / d) * 11;
    const line = `M${tx.toFixed(1)} ${ty.toFixed(1)}L${ex.toFixed(1)} ${ey.toFixed(1)}`;
    out += `<path class="under" d="${line}"/><path class="pinline" d="${line}"/>`
      + (onEdge ? `<circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="3.2" fill="#1b1f27" stroke="#fffdf8" stroke-width="1.5"/>` : '') // 只有停在物体边上才点一下，免得点在字上
      + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="#1b1f27" stroke="#fffdf8" stroke-width="2"/><text class="pin" x="${x.toFixed(1)}" y="${(y + 4.5).toFixed(1)}">${k + 1}</text>`;
  });
  return out;
}

// ---------- 画一帧 ----------
const tickers = Object.values(P).filter((p) => p.model && p.model.tick);
let queued = false, spin = false, wasAnim = false;
function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame((now) => {
    queued = false;
    hops = hops.filter((h) => {
      const k = Math.min(1, (now - h.t0) / h.ms), e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
      h.tok.position.copy(h.path.getPointAt(e)).y -= 0.35;
      if (k < 1) return true;
      h.tok.position.copy(h.end);
      return false;
    });
    if (fly) {
      const k = fly.ms ? Math.min(1, (now - fly.t0) / fly.ms) : 1, e = k * k * (3 - 2 * k);
      target.lerpVectors(fly.from, fly.to, e);
      zoom = fly.fz + (fly.z - fly.fz) * e;
      if (k >= 1) fly = null;
    }
    const moving = hops.length > 0, busy = K.runTweens(now);
    // 动画刚停的那一帧：内部场景的编号圆圈要按最终画面重新找空地（动画开头那一帧新东西还没长出来，会落到它们身上）
    const anim = moving || !!fly || busy || spin;
    if (wasAnim && !anim) pinCache.key = '';
    wasAnim = anim;
    renderer.shadowMap.needsUpdate = shadowStale || busy || moving || spin;
    shadowStale = busy || moving || spin; // 动画的最后一帧之后再补算一次
    for (const p of tickers) if (p.body.visible) p.model.tick(now / 1000);
    placeCam();
    renderer.render(scene, cam);
    layout();
    if (moving || fly || spin || busy || tickers.length) draw();
  });
}
K.hooks.draw = draw;

// ---------- 操作 ----------
// 转到某个朝向（方位角、俯角），平滑过去
const EL_MIN = 0.2, EL_MAX = 1.553; // 约 11° 到 89°：再低平放的字就看不见了；到 90° 方向会退化
function turnTo(az2, el2, ms = 360) {
  const a0 = az, e0 = el, t0 = performance.now();
  el2 = Math.max(EL_MIN, Math.min(EL_MAX, el2));
  spin = true;
  (function tick() {
    const k = Math.min(1, (performance.now() - t0) / ms), e = k * k * (3 - 2 * k);
    az = a0 + (az2 - a0) * e; el = e0 + (el2 - e0) * e;
    if (k < 1) requestAnimationFrame(tick); else spin = false;
    draw();
  })();
}
const rotate = (dir) => turnTo(az + dir * Math.PI / 2, el);
const nearestAxis = () => Math.round((az - 0.01) / (Math.PI / 2)) * (Math.PI / 2); // 斜视默认 45° 正好在两轴中间：偏向 0°，场景沿左右排开、字是正的 // 正着看：方位对齐到最近的正方向，板子横平竖直
const nearestIso = () => Math.round((az - Math.PI / 4) / (Math.PI / 2)) * (Math.PI / 2) + Math.PI / 4;
function zoomBy(f) { fly = null; zoom = Math.max(0.6, Math.min(12, zoom * f)); draw(); }
const ptrs = new Map();
let pinch = 0;
const gl = $('#gl');
let downAt = null;
const ray = new THREE.Raycaster();
function pick(x, y) {
  const r = gl.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1), cam);
  const bodies = Object.values(P).filter((p) => !FIXED.includes(p.def.kind) && p.body.visible).map((p) => p.body);
  for (const hit of ray.intersectObjects(bodies, true)) {
    if (!hit.object.isMesh || hit.object.material.transparent) continue; // 丝印和半透明的壳不算点中
    for (let o = hit.object; o; o = o.parent) if (o.userData.partId) return o.userData.partId;
  }
  return null;
}
let dragMode = 'orbit';
gl.addEventListener('contextmenu', (e) => e.preventDefault());
gl.addEventListener('pointerdown', (e) => {
  gl.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0;
  downAt = ptrs.size === 1 ? [e.clientX, e.clientY] : null;
  dragMode = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'orbit'; // 左键 / 单指转视角，右键或按住 Shift 平移
});
gl.addEventListener('pointermove', (e) => {
  const p = ptrs.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1];
  ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  const pan = (mx, my) => {
    const k = 2 * (fitHalf / zoom) / stage.clientHeight;
    fly = null;
    target.addScaledVector(camRight(), -mx * k).addScaledVector(camUp(), my * k);
  };
  if (ptrs.size === 1) {
    if (dragMode === 'pan') pan(dx, dy);
    else { // 绕着画面中心转：左右拖动转方位，上下拖动改俯角
      az -= dx * 0.008;
      el = Math.max(EL_MIN, Math.min(EL_MAX, el + dy * 0.006));
    }
    draw();
  } else if (ptrs.size === 2) { // 双指：捏合缩放，一起移动是平移
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) zoomBy(d / pinch);
    pinch = d;
    pan(dx / 2, dy / 2);
    draw();
  }
});
['pointerup', 'pointercancel'].forEach((t) => gl.addEventListener(t, (e) => { ptrs.delete(e.pointerId); pinch = 0; }));
gl.addEventListener('pointerup', (e) => { // 没拖动的一次点按 = 点零件
  if (deep || briefOn || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) return;
  const id = pick(e.clientX, e.clientY), to = id ? lessonAt[P[id].def.opens] : undefined;
  if (to !== undefined && to !== L) jump(to); // 点一块盖板 / 一个能点开的零件：进到它那一层
  else if (id) inspect(id); else if (inspecting) apply(false);
});
gl.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'arrowright') next(); else if (k === 'arrowleft') prev();
  else if (k === 'q') rotate(-1); else if (k === 'e') rotate(1);
  else if (k === 'w') turnTo(az, el + Math.PI / 12); else if (k === 's') turnTo(az, el - Math.PI / 12);
  else if (k === 't') turnTo(nearestAxis(), EL_MAX); else if (k === 'r') turnTo(nearestIso(), K.EL);
});
$('#next').onclick = next;
$('#prev').onclick = prev;
$('#rl').onclick = () => rotate(-1);
$('#rr').onclick = () => rotate(1);
$('#top').onclick = () => turnTo(nearestAxis(), EL_MAX); // 正上方俯视，并摆正
$('#iso').onclick = () => turnTo(nearestIso(), K.EL); // 回到斜视
$('#zi').onclick = () => zoomBy(1.25);
$('#zo').onclick = () => zoomBy(0.8);
$('#home').onclick = () => (deep ? focus(deepBox(deep.m), 420, true) : briefOn ? focus(briefBox(BRIEFS[briefOn]), 420, true) : overview(420)); // 内部场景里也是回到全貌
$('#body').addEventListener('click', (e) => {
  const folded = e.target.closest('.intro.folded'); if (folded) { folded.classList.toggle('open'); return; }
  if (e.target.closest('#back') || e.target.closest('#up')) return apply(false);
  if (e.target.closest('#upl')) return upLevel();
  const ok = e.target.closest('.openk, .crumb'); if (ok) return jump(+ok.dataset.l);
  const dive = e.target.closest('button.dive'), ds = e.target.closest('li[data-d]');
  if (dive) return enter(dive.dataset.id);
  if (ds) return enter(deep.id, +ds.dataset.d, false);
  const li = e.target.closest('li[data-i]');
  if (li) go(li.dataset.l === undefined ? L : +li.dataset.l, +li.dataset.i, false);
});

// ---------- 页面骨架 ----------
$('#title').innerHTML = `<b>${esc(D.title)}</b><span>${esc(D.subtitle)}</span>`;
$('#keys').innerHTML = [[D.threads.caller.color, '这一步在读或写'], ['#ffc9a8', '前几步动过'], ['#e0b34a', '已算定、不再变'], ['#1b1f27', '比较 / 计算结果'], ['#495057', '变量名牌']]
  .map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('') + '<span><i class="dash"></i>假设 / 不存在</span>';
$('#legend').innerHTML = threadIds.map((t) => `<span><i style="background:${D.threads[t].color}"></i>${esc(D.threads[t].label)}</span>`).join('');
if (!tree) $('#lessons').innerHTML = D.lessons.map((l, i) => `<button data-l="${i}"><em>${i + 1}</em>${esc(l.title)}</button>`).join(''); // 分层的课：这一栏是"从顶层到这里的路 + 这一层能点开的"，每次由 panel() 重画
$('#lessons').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) (tree ? jump(+b.dataset.l) : go(+b.dataset.l, 0, false)); });

fit();
target.copy(home);
const m = /^#(\d+)-(\d+)$/.exec(location.hash), din = /^#in-(\w+)-(\d+)$/.exec(location.hash);
go(m ? m[1] - 1 : 0, m ? m[2] - 1 : 0, false);
if (din && P[din[1]]) enter(din[1], din[2] - 1);
new ResizeObserver(() => { fit(); if (deep) deepView(0); else apply(false); }).observe(stage);
window.__stage = { go, overview, inspect, enter, info: () => ({ ...renderer.info.render, inspecting, fitHalf, zoom }), ready: true };
