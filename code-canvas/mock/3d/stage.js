// 3D 系统层原型：一块板子 = 一个进程，芯片 = 模块，小人 = 线程，板外 = 外部资源。
// 场景完全由数据（leveldb.json）决定；这里只有零件、相机、步骤回放和标注。
import * as THREE from 'three';

const D = JSON.parse(document.getElementById('scene-data').textContent);
const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const INK = '#1b1f27';

// ---------- 渲染器、相机、灯 ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('#gl'), antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0xf4ecdd);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600);
scene.add(new THREE.HemisphereLight(0xffffff, 0xd9cdb8, 1.25));
const sun = new THREE.DirectionalLight(0xffffff, 1.7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.radius = 4;
scene.add(sun, sun.target);

// ---------- 零件 ----------
function rbox(w, h, d, r) {
  r = Math.max(0.01, Math.min(r, w / 2 - 0.01, d / 2 - 0.01));
  const x = -w / 2, y = -d / 2, s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); // 挤出方向转到 +Y，底面落在 y=0
  return g;
}

const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

const silks = [];
// 印在零件顶面的字（像电路板上的丝印）。rot=90 时字沿 z 方向排，给又窄又长的零件用。
function silk(def, ink) {
  const rot = def.labelRot === 90;
  const lw = rot ? def.d : def.w, ld = rot ? def.w : def.d; // 字的走向长度 / 字高方向长度
  const PX = 110, cw = Math.round(lw * PX), ch = Math.round(ld * PX);
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d');
  g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  const font = (px, bold) => `${bold ? 700 : 500} ${px}px -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;
  const fit = (text, px, bold) => {
    g.font = font(px, bold);
    while (px > 12 && g.measureText(text).width > cw * 0.88) { px -= 2; g.font = font(px, bold); }
    return px;
  };
  const two = !!def.sub;
  let px = fit(def.label, Math.min(ch * (two ? 0.34 : 0.5), 92), true);
  g.fillText(def.label, cw / 2, two ? ch * 0.36 : ch / 2);
  if (two) {
    g.globalAlpha = 0.8;
    fit(def.sub, Math.min(px * 0.62, ch * 0.2), false);
    g.fillText(def.sub, cw / 2, ch * 0.7);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const geo = new THREE.PlaneGeometry(lw, ld);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.userData.base = rot ? Math.PI / 2 : 0;
  m.rotation.y = m.userData.base;
  silks.push(m);
  return m;
}

function dashedRect(w, d, color) {
  const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2], [-w / 2, -d / 2]]
    .map(([x, z]) => new THREE.Vector3(x, 0, z));
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color, dashSize: 0.18, gapSize: 0.12, transparent: true, opacity: 0.75 }));
  line.computeLineDistances();
  return line;
}

const P = {}; // id -> { def, group, top: Vector3, mat, base }
const B = D.board;
const baseY = { ground: 0, board: B.h };

function addBox(def) {
  const y0 = baseY[def.on] ?? 0;
  const color = new THREE.Color(def.color);
  const group = new THREE.Group();
  group.position.set(def.x + def.w / 2, y0, def.z + def.d / 2);
  const body = new THREE.Group(); // 会被隐藏/抬起的部分；插座留在原地
  group.add(body);
  const mat = new THREE.MeshLambertMaterial({ color });
  const geo = rbox(def.w, def.h, def.d, def.kind === 'chip' ? 0.16 : 0.1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  body.add(mesh, new THREE.LineSegments(new THREE.EdgesGeometry(geo, 40),
    new THREE.LineBasicMaterial({ color: color.clone().multiplyScalar(0.5) })));
  if (def.label) {
    // 大底座的名字印在远端一条窄边上，中间留给放在它上面的东西
    const far = def.labelAt === 'far';
    const s = silk(far ? { w: def.w * 0.8, d: 0.95, label: def.label } : def, lum(color) > 0.3 ? INK : '#ffffff');
    s.position.y = def.h + 0.012;
    if (far) s.position.z = -def.d / 2 + 0.62;
    body.add(s);
  }
  if (def.socket) {
    const sock = dashedRect(def.w + 0.16, def.d + 0.16, def.on === 'board' ? 0xaab4c8 : 0x9a8f7a);
    sock.position.y = 0.02;
    group.add(sock);
  }
  scene.add(group);
  P[def.id] = { def, group, body, mat, top: new THREE.Vector3(def.x + def.w / 2, y0 + def.h, def.z + def.d / 2) };
  if (def.kind === 'shelf') baseY[def.id] = def.h;
}

function addMark(def) {
  const group = new THREE.Group();
  const y0 = baseY[def.on] ?? 0;
  group.position.set(def.x + def.w / 2, y0, def.z + def.d / 2);
  const s = silk({ ...def, label: def.label }, '#8a7f6a');
  s.position.y = 0.012;
  group.add(s);
  scene.add(group);
  P[def.id] = { def, group, body: group, top: new THREE.Vector3(def.x + def.w / 2, y0, def.z + def.d / 2) };
}

// 板子本体 + 两排金色引脚
addBox({ id: '@board', kind: 'board', on: 'ground', x: 0, z: 0, w: B.w, d: B.d, h: B.h, color: B.color });
{
  const [name, kind] = B.label.split(' · ');
  const s = silk({ w: 3.4, d: 1.9, label: name, sub: kind }, '#9fb0d0');
  s.position.set(2.2, B.h + 0.012, B.d - 1.75);
  scene.add(s);
  const n = Math.floor((B.w - 1) / 0.55);
  const pins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.1, 0.2),
    new THREE.MeshLambertMaterial({ color: 0xe0b34a }), n * 2);
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    m.setPosition(0.7 + i * 0.55, B.h + 0.05, 0.3); pins.setMatrixAt(i, m);
    m.setPosition(0.7 + i * 0.55, B.h + 0.05, B.d - 0.3); pins.setMatrixAt(n + i, m);
  }
  scene.add(pins);
}
D.parts.filter((p) => p.kind === 'shelf').forEach(addBox);
D.parts.filter((p) => !['shelf', 'token', 'mark'].includes(p.kind)).forEach(addBox);
D.parts.filter((p) => p.kind === 'mark').forEach(addMark);

// 排线：把板边的出口和板外的东西连起来
for (const l of D.links) {
  const a = P[l.from].def, b = P[l.to].def;
  const x0 = a.x + a.w - 0.1, x1 = b.x + 0.1, cols = [0xadb5bd, 0xdee2e6, 0xadb5bd, 0xdee2e6, 0xadb5bd, 0xdee2e6];
  cols.forEach((c, i) => {
    const w = l.d / cols.length;
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.08, w * 0.92), new THREE.MeshLambertMaterial({ color: c }));
    m.position.set((x0 + x1) / 2, 0.2, l.z + w * (i + 0.5));
    m.castShadow = true;
    scene.add(m);
  });
}

// 地面只负责接影子
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.16 }));
  g.rotation.x = -Math.PI / 2; g.position.y = -0.01; g.receiveShadow = true;
  scene.add(g);
}

// 线程小人
const threadIds = Object.keys(D.threads);
function makeToken(color) {
  const g = new THREE.Group(), c = new THREE.Color(color);
  const mat = new THREE.MeshLambertMaterial({ color: c });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.22, 0.46, 20), mat);
  body.position.y = 0.23;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), mat);
  head.position.y = 0.6;
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 28), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  ring.position.y = 0.015;
  [body, head, ring].forEach((m) => { m.castShadow = true; g.add(m); });
  g.scale.setScalar(1.3);
  scene.add(g);
  return g;
}
const T = {}; // 线程 id -> 小人
threadIds.forEach((id) => { T[id] = makeToken(D.threads[id].color); });
// 小人站在零件顶上；不同线程错开一点，免得叠在一起
function standAt(partId, threadId) {
  const p = P[partId], i = threadIds.indexOf(threadId), n = threadIds.length;
  const spread = Math.min(p.def.d * 0.28, 0.55);
  return p.top.clone().add(new THREE.Vector3(0, 0, (i - (n - 1) / 2) * 2 * spread));
}
for (const def of D.parts.filter((p) => p.kind === 'token')) {
  const g = makeToken(D.threads[def.thread].color);
  g.position.copy(P[def.at].top).add(new THREE.Vector3(def.dx || 0, 0, def.dz || 0));
  g.scale.setScalar(1.05);
  P[def.id] = { def, group: g, body: g, top: g.position };
}

// ---------- 相机：锁定等距视角，只能平移 / 缩放 / 每次转 90° ----------
const EL = Math.atan(1 / Math.SQRT2);
let az = Math.PI / 4, zoom = 1, fitHalf = 10;
const target = new THREE.Vector3();
const bounds = new THREE.Box3();
for (const p of Object.values(P)) if (p.def.w) bounds.expandByObject(p.group);
bounds.max.y += 1.2;
const camDir = () => new THREE.Vector3(Math.sin(az) * Math.cos(EL), Math.sin(EL), Math.cos(az) * Math.cos(EL));
const camRight = () => new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
const camUp = () => new THREE.Vector3().crossVectors(camDir(), camRight());

function size() {
  const W = stage.clientWidth, H = stage.clientHeight;
  renderer.setSize(W, H, false);
  return [W, H];
}
// 让整个场景刚好装进画面
function fit() {
  const [W, H] = size(), r = camRight(), u = camUp(), c = bounds.getCenter(new THREE.Vector3());
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const p of solids()) for (const q of corners({ ...p.def, h: p.def.h + 1.6 }, 0)) {
    const a = q.sub(c).dot(r), b = q.dot(u);
    u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
  }
  target.copy(c).addScaledVector(r, (u0 + u1) / 2).addScaledVector(u, (v0 + v1) / 2);
  fitHalf = Math.max((v1 - v0) / 2, (u1 - u0) / 2 / (W / H)) * (W < 700 ? 1.04 : 1.1);
  zoom = 1;
}
function placeCam() {
  const [W, H] = size(), half = fitHalf / zoom;
  cam.top = half; cam.bottom = -half; cam.left = -half * W / H; cam.right = half * W / H;
  cam.position.copy(target).addScaledVector(camDir(), 120);
  cam.up.set(0, 1, 0);
  cam.lookAt(target);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  // 转了视角以后，字要跟着掉头，保证永远从左往右读
  const right = camRight();
  for (const m of silks) {
    const b = m.userData.base;
    m.rotation.y = b + (Math.cos(b) * right.x - Math.sin(b) * right.z < -0.01 ? Math.PI : 0);
  }
  const c = bounds.getCenter(new THREE.Vector3());
  sun.target.position.copy(c);
  sun.position.copy(c).add(new THREE.Vector3(-10, 26, 4).applyAxisAngle(new THREE.Vector3(0, 1, 0), az - Math.PI / 4));
  const s = sun.shadow.camera;
  s.left = s.bottom = -24; s.right = s.top = 24; s.near = 1; s.far = 80; s.updateProjectionMatrix();
}
const toScreen = (v) => {
  const q = v.clone().project(cam);
  return [(q.x * 0.5 + 0.5) * stage.clientWidth, (-q.y * 0.5 + 0.5) * stage.clientHeight];
};

// ---------- 步骤回放 ----------
let L = 0, S = 0;
const trails = new THREE.Group();
scene.add(trails);
let tween = null;

const lesson = () => D.lessons[L];
const way = (st) => (Array.isArray(st.at) ? st.at : [st.at]);

// 从这一课开头重放到第 upto 步，得到：每个线程走过的折线、零件显隐、每一步的落点
function replay(upto) {
  const pos = {}, vis = {}, legs = [];
  threadIds.forEach((t) => { pos[t] = standAt(D.threads[t].home, t); });
  D.parts.forEach((p) => { vis[p.id] = !p.hidden; });
  lesson().steps.slice(0, upto + 1).forEach((st, i) => {
    const pts = [pos[st.thread].clone()];
    for (const id of way(st)) pts.push(standAt(id, st.thread));
    pos[st.thread] = pts[pts.length - 1];
    legs.push({ i, thread: st.thread, pts, land: way(st).slice(-1)[0] });
    for (const [op, id] of st.fx || []) vis[id] = op === 'show';
  });
  return { pos, vis, legs };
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

function apply(animate) {
  const steps = lesson().steps, { pos, vis, legs } = replay(S);
  for (const p of D.parts) P[p.id].body.visible = vis[p.id];
  // 轨迹
  trails.clear();
  // 只画当前这一跳，上一跳留个淡影；更早的只留编号，不然线会叠成一团
  for (const leg of legs.slice(-2)) {
    const path = legCurve(leg.pts);
    if (!path.curves.length) continue;
    const cur = leg.i === S;
    const tube = new THREE.Mesh(new THREE.TubeGeometry(path, 48 * path.curves.length, cur ? 0.07 : 0.045, 8),
      new THREE.MeshBasicMaterial({ color: D.threads[leg.thread].color, transparent: true, opacity: cur ? 1 : 0.3 }));
    trails.add(tube);
  }
  // 当前落点抬起来一点并提亮
  const land = steps.length ? legs[S].land : null;
  for (const p of Object.values(P)) {
    if (!p.mat || p.def.kind === 'board' || p.def.kind === 'shelf') continue;
    const on = p.def.id === land;
    p.body.position.y = on ? 0.14 : 0;
    p.mat.emissive.set(on ? p.def.color : '#000000');
    p.mat.emissiveIntensity = on ? 0.28 : 0;
  }
  // 小人
  tween = null;
  threadIds.forEach((t) => T[t].position.copy(pos[t]));
  if (animate && steps.length) {
    const leg = legs[S], path = legCurve(leg.pts);
    if (path.curves.length) tween = { path, tok: T[leg.thread], end: pos[leg.thread], t0: performance.now(), ms: 520 * path.curves.length };
  }
  panel();
  cards(land);
  location.hash = `${L + 1}-${S + 1}`;
  draw();
}

// ---------- 右侧面板 ----------
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function panel() {
  const ls = lesson(), n = ls.steps.length;
  let h = `<div class="kicker">第 ${L + 1} 课 / 共 ${D.lessons.length} 课</div><h2>${esc(ls.title)}</h2><p class="intro">${esc(ls.intro)}</p>`;
  if (!n) {
    h += `<h3>这块板子怎么看</h3><dl class="howto">${D.howto.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
    h += `<p class="scope">${esc(D.not_covered)}</p>`;
  } else {
    h += '<ol class="steps">' + ls.steps.map((st, i) => {
      const c = D.threads[st.thread].color, cur = i === S;
      let li = `<li class="${cur ? 'cur' : i < S ? 'done' : ''}" data-i="${i}"><span class="n" style="background:${c}">${i + 1}</span><div><b>${esc(st.title)}</b>`;
      if (cur) {
        li += `<p>${esc(st.text)}</p>`;
        if (st.src) {
          const [f, a, b] = st.code;
          li += `<div class="code"><div class="ref">${esc(f)}:${a}–${b}</div><pre>${st.src.map((ln, k) => `<i>${a + k}</i>${esc(ln) || ' '}`).join('\n')}</pre></div>`;
        }
      }
      return li + '</div></li>';
    }).join('') + '</ol>';
  }
  $('#body').innerHTML = h;
  const last = S >= n - 1;
  $('#prev').disabled = L === 0 && S === 0;
  $('#next').textContent = last ? (L < D.lessons.length - 1 ? '下一课 →' : '到头了') : '下一步 →';
  $('#next').disabled = last && L === D.lessons.length - 1;
  document.querySelectorAll('#lessons button').forEach((b, i) => b.classList.toggle('on', i === L));
  const cur = $('#body li.cur');
  if (cur && window.innerWidth >= 760) cur.scrollIntoView({ block: 'nearest' });
}
function go(l, s, animate) {
  L = Math.max(0, Math.min(D.lessons.length - 1, l));
  S = Math.max(0, Math.min(Math.max(0, lesson().steps.length - 1), s));
  apply(animate);
}
const next = () => (S < lesson().steps.length - 1 ? go(L, S + 1, true) : go(L + 1, 0, true));
const prev = () => (S > 0 ? go(L, S - 1, false) : L > 0 && go(L - 1, D.lessons[L - 1].steps.length - 1, false));

// ---------- 标注卡 + 引线 ----------
let cardEls = [];
function anchorOf(id) {
  if (id[0] === '@') return T[id.slice(1)].position.clone().setY(T[id.slice(1)].position.y + 0.6);
  return P[id].top.clone();
}
function cards(land) {
  $('#cards').innerHTML = '';
  cardEls = lesson().callouts.map((c) => {
    const raw = new THREE.Color(c.at[0] === '@' ? D.threads[c.at.slice(1)].color : P[c.at].def.color);
    const color = '#' + (lum(raw) > 0.45 ? raw.lerp(new THREE.Color(INK), 0.5) : raw).getHexString(); // 浅色零件的卡片描边压深一点
    const el = document.createElement('div');
    el.className = 'card' + (c.at === land ? ' on' : '');
    el.style.setProperty('--c', color);
    el.innerHTML = `<b>${esc(c.title)}</b><p>${esc(c.text)}</p>`;
    $('#cards').appendChild(el);
    return { el, at: c.at, color };
  });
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
const corners = (def, y0) => [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) =>
  new THREE.Vector3(def.x + def.w * i, y0 + def.h * k, def.z + def.d * j))));
const solids = () => Object.values(P).filter((p) => p.def.kind === 'board' || p.def.kind === 'shelf');

// 标注卡不许压在板子和底座上：从锚点朝四周各个方向往外找第一个放得下的空位，取引线最短的那个
function layout() {
  const W = stage.clientWidth, H = stage.clientHeight, small = W < 700;
  const polys = solids().map((p) => hull(corners(p.def, 0).map(toScreen)));
  const keep = [...document.querySelectorAll('#title, #legend, #tools')].map((el) => {
    const r = el.getBoundingClientRect(), s = stage.getBoundingClientRect();
    return { x: r.left - s.left - 6, y: r.top - s.top - 6, w: r.width + 12, h: r.height + 12 };
  });
  const boxes = [];
  const free = (x, y, w, h) => x >= 6 && y >= 6 && x + w <= W - 6 && y + h <= H - 6
    && !polys.some((q) => hitsPoly(q, x, y, w, h))
    && !boxes.concat(keep).some((b) => x < b.x + b.w + 8 && b.x < x + w + 8 && y < b.y + b.h + 8 && b.y < y + h + 8);
  for (const c of cardEls) {
    const [ax, ay] = toScreen(anchorOf(c.at)), w = c.el.offsetWidth, h = c.el.offsetHeight;
    let best = null;
    for (let k = 0; k < 32 && !(best && best.r < 30); k++) {
      const t = k / 32 * Math.PI * 2, dx = Math.cos(t), dy = Math.sin(t), ext = Math.abs(dx) * w / 2 + Math.abs(dy) * h / 2;
      for (let r = small ? 14 : 26; r < (best ? best.r : 900); r += 10) {
        const x = ax + dx * (r + ext) - w / 2, y = ay + dy * (r + ext) - h / 2;
        if (free(x, y, w, h)) { best = { r, x, y }; break; }
      }
    }
    if (!best) best = { x: Math.max(6, Math.min(W - w - 6, ax - w / 2)), y: Math.max(6, ay - h - 30) };
    boxes.push({ c, ax, ay, x: best.x, y: best.y, w, h });
  }
  let svg = '';
  for (const b of boxes) {
    b.c.el.style.transform = `translate(${Math.round(b.x)}px,${Math.round(b.y)}px)`;
    const px = Math.max(b.x, Math.min(b.x + b.w, b.ax)), py = Math.max(b.y, Math.min(b.y + b.h, b.ay));
    svg += `<path d="M${px.toFixed(1)} ${py.toFixed(1)}L${b.ax.toFixed(1)} ${b.ay.toFixed(1)}" stroke="${b.c.color}"/><circle cx="${b.ax.toFixed(1)}" cy="${b.ay.toFixed(1)}" r="4" fill="${b.c.color}"/>`;
  }
  // 每一步落点上的编号
  const { legs } = lesson().steps.length ? replay(S) : { legs: [] }, seen = {};
  for (const leg of legs) {
    const k = (seen[leg.land] = (seen[leg.land] || 0) + 1);
    const cur = leg.i === S, end = leg.pts[leg.pts.length - 1];
    // 当前这一步的编号顶在小人头上；走过的编号贴着落点，免得飘到旁边的零件上
    const [x, y] = toScreen(end.clone().setY(end.y + (cur ? 1.3 : 0.3)));
    const bx = x + (k - 1) * (small ? 14 : 19);
    svg += `<g opacity="${cur ? 1 : 0.6}"><circle cx="${bx.toFixed(1)}" cy="${y.toFixed(1)}" r="${(cur ? 11 : 9) * (small ? 0.75 : 1)}" fill="${D.threads[leg.thread].color}" stroke="#fff" stroke-width="2"/><text x="${bx.toFixed(1)}" y="${(y + 4).toFixed(1)}">${leg.i + 1}</text></g>`;
  }
  const leads = $('#leads');
  leads.setAttribute('viewBox', `0 0 ${W} ${H}`);
  leads.innerHTML = svg;
}

// ---------- 画一帧 ----------
let queued = false;
function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame((now) => {
    queued = false;
    if (tween) {
      const k = Math.min(1, (now - tween.t0) / tween.ms), e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
      tween.tok.position.copy(tween.path.getPointAt(e)).y -= 0.35;
      if (k >= 1) { tween.tok.position.copy(tween.end); tween = null; }
    }
    placeCam();
    renderer.render(scene, cam);
    layout();
    if (tween || spin) draw();
  });
}

// ---------- 操作 ----------
let spin = null;
function rotate(dir) {
  const from = az, to = az + dir * Math.PI / 2, t0 = performance.now();
  spin = true;
  (function tick() {
    const k = Math.min(1, (performance.now() - t0) / 320);
    az = from + (to - from) * (k * k * (3 - 2 * k));
    if (k < 1) requestAnimationFrame(tick); else { spin = null; }
    draw();
  })();
}
function zoomBy(f) { zoom = Math.max(0.6, Math.min(5, zoom * f)); draw(); }
const ptrs = new Map();
let pinch = 0;
const gl = $('#gl');
gl.addEventListener('pointerdown', (e) => { gl.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
gl.addEventListener('pointermove', (e) => {
  const p = ptrs.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1];
  ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (ptrs.size === 1) {
    const k = 2 * (fitHalf / zoom) / stage.clientHeight;
    target.addScaledVector(camRight(), -dx * k).addScaledVector(camUp(), dy * k);
    draw();
  } else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (pinch) zoomBy(d / pinch);
    pinch = d;
  }
});
['pointerup', 'pointercancel'].forEach((t) => gl.addEventListener(t, (e) => { ptrs.delete(e.pointerId); pinch = 0; }));
gl.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'arrowright') next(); else if (k === 'arrowleft') prev();
  else if (k === 'q') rotate(-1); else if (k === 'e') rotate(1);
});
$('#next').onclick = next;
$('#prev').onclick = prev;
$('#rl').onclick = () => rotate(-1);
$('#rr').onclick = () => rotate(1);
$('#zi').onclick = () => zoomBy(1.25);
$('#zo').onclick = () => zoomBy(0.8);
$('#home').onclick = () => { az = Math.PI / 4; fit(); draw(); };
$('#body').addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) go(L, +li.dataset.i, false); });

// ---------- 页面骨架 ----------
$('#title').innerHTML = `<b>${esc(D.title)}</b><span>${esc(D.subtitle)}</span>`;
$('#legend').innerHTML = threadIds.map((t) => `<span><i style="background:${D.threads[t].color}"></i>${esc(D.threads[t].label)}</span>`).join('');
$('#lessons').innerHTML = D.lessons.map((l, i) => `<button data-l="${i}"><em>${i + 1}</em>${esc(l.title)}</button>`).join('');
$('#lessons').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(+b.dataset.l, 0, false); });
new ResizeObserver(() => { fit(); draw(); }).observe(stage);

fit();
const m = /^#(\d+)-(\d+)$/.exec(location.hash);
go(m ? m[1] - 1 : 0, m ? m[2] - 1 : 0, false);
window.__stage = { go, ready: true };
