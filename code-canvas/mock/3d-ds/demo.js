// 示范页：三个数据结构道具摆在一张桌面上，用按钮操作。相机和灯照 3D 讲解页的画风（等距斜视、平涂、软影）。
import * as K from '../3d/kit.js';
import { queue, stack, hashmap, PALETTE } from './props.js';

const THREE = K.THREE, $ = (s) => document.querySelector(s);
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({ canvas: $('#gl'), antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0xf4ecdd);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600), sun = K.lights(scene);
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.16 }));
  g.rotation.x = -Math.PI / 2; g.position.y = -0.01; g.receiveShadow = true;
  scene.add(g);
}

// 三个道具沿屏幕的水平方向排开，各自转 45° 正对着镜头：传送带在画面上从左到右，抽屉柜的门板正对着你
const Q = queue(K), S = stack(K), M = hashmap(K);
const spots = [[Q, -8.7, '队列 · 传送带', '先进先出'], [S, 0.7, '栈 · 弹簧托盘筒', '后进先出'], [M, 8.1, 'Map · 抽屉柜', '按名字直接找到']];
for (const [p, t, name, sub] of spots) {
  const w = p.footprint[0] + 1.2, d = p.footprint[1] + 2.4, holder = new THREE.Group();
  holder.rotation.y = Math.PI / 4;
  holder.position.set(t * Math.SQRT1_2, 0, -t * Math.SQRT1_2);
  holder.add(K.at(K.box(w, 0.12, d, '#fffaf0', 0.3), 0, -0.12, 0.5));
  holder.add(K.at(K.silk(name, Math.min(w - 0.6, 5.2), 0.95, { ink: '#495057', sub }), 0, 0.012, d / 2 + 0.5 - 0.7));
  holder.add(p.group);
  scene.add(holder);
}

// 相机：等距斜视；左键拖动转方位，滚轮缩放
let az = Math.PI / 4, el = K.EL, half = 5.2;
const target = new THREE.Vector3(0, 0.9, 0);
function draw() {
  const W = stage.clientWidth, H = stage.clientHeight;
  renderer.setSize(W, H, false);
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const h = Math.max(half, 14.8 / (W / H)); // 窄屏时拉远，三个都装得下
  cam.top = h; cam.bottom = -h; cam.left = -h * W / H; cam.right = h * W / H;
  cam.position.copy(target).addScaledVector(dir, 150);
  cam.lookAt(target); cam.updateProjectionMatrix();
  K.faceSilks(new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)));
  sun.target.position.copy(target);
  sun.position.copy(target).add(new THREE.Vector3(-10, 26, 4).applyAxisAngle(new THREE.Vector3(0, 1, 0), az - Math.PI / 4));
  const s = sun.shadow.camera; s.left = s.bottom = -22; s.right = s.top = 22; s.near = 1; s.far = 90; s.updateProjectionMatrix();
  renderer.render(scene, cam);
}
(function loop(now) { K.runTweens(now); draw(); requestAnimationFrame(loop); })(performance.now());
let drag = null;
const gl = $('#gl');
gl.addEventListener('pointerdown', (e) => { drag = e.clientX; gl.setPointerCapture(e.pointerId); });
gl.addEventListener('pointermove', (e) => { if (drag !== null) { az -= (e.clientX - drag) * 0.008; drag = e.clientX; } });
gl.addEventListener('pointerup', () => { drag = null; });
gl.addEventListener('wheel', (e) => { e.preventDefault(); half = Math.max(3.5, Math.min(14, half * Math.exp(e.deltaY * 0.0015))); }, { passive: false });

// ---------- 按钮 ----------
// 每个道具一条队：连着点几下，动作一个接一个放，不会叠在一起
const lines = { q: Promise.resolve(), s: Promise.resolve(), m: Promise.resolve() };
const run = (k, fn) => { lines[k] = lines[k].then(fn).catch((e) => console.error(e)); return lines[k]; };
const say = (id, html) => { $(id).innerHTML = html; };

let qn = 0;
const qState = () => (Q.items.length ? `排着：<b>${Q.items.map((x) => x.label).join(' ')}</b>（左边是队头，先出）` : '空的');
$('#q-in').onclick = () => run('q', async () => {
  if (Q.full) return say('#q-say', '满了：先出队一个再进。');
  const label = String.fromCharCode(65 + qn % 26), color = PALETTE[qn++ % PALETTE.length];
  await Q.push(label, color);
  say('#q-say', `<b>${label}</b> 从入口进来，自己滚到队尾。${qState()}`);
});
$('#q-out').onclick = () => run('q', async () => {
  const label = await Q.shift();
  say('#q-say', label ? `挡板抬起，最前面的 <b>${label}</b> 出去了，后面的各往前挪一格。${qState()}` : '队列是空的，没有东西可出。');
});

const CALLS = ['main', 'load', 'parse', 'read', 'seek', 'copy', 'hash'];
const sState = () => (S.items.length ? `从上到下：<b>${S.items.map((x) => x.label).reverse().join(' ← ')}</b>` : '空的');
$('#s-push').onclick = () => run('s', async () => {
  if (S.full) return say('#s-say', '满了：筒只有这么深。');
  const n = S.items.length, label = CALLS[n % CALLS.length];
  await S.push(label, PALETTE[(n + 2) % PALETTE.length]);
  say('#s-say', `<b>${label}</b> 压在最上面，整摞往下沉了一格。${sState()}`);
});
$('#s-pop').onclick = () => run('s', async () => {
  const label = await S.pop();
  say('#s-say', label ? `只能拿最上面的 <b>${label}</b>；拿走以后整摞弹上来一格。${sState()}` : '栈是空的。');
});

const PAIRS = [['cat', 7], ['dog', 2], ['owl', 9], ['fox', 4], ['bee', 1], ['ant', 5]];
let mn = 0, gn = 0;
$('#m-put').onclick = () => run('m', async () => {
  if (mn >= PAIRS.length) return say('#m-say', '示范用的 6 张卡片都存进去了。');
  const [key, val] = PAIRS[mn], b = await M.put(key, val, PALETTE[mn++ % PALETTE.length]), n = M.drawers[b].cards.length;
  say('#m-say', `"${key}" 算出来是 <b>${b} 号</b>抽屉，只拉开这一个放进去。` + (n > 1 ? `这个抽屉里已经有 ${n - 1} 张了（撞号），新的排在后面。` : ''));
});
$('#m-get').onclick = () => run('m', async () => {
  const stored = PAIRS.slice(0, mn).map((p) => p[0]), ask = [...stored.slice().reverse(), 'emu'];
  const key = ask[gn++ % ask.length], r = await M.get(key);
  say('#m-say', r.val !== null ? `取 "${key}"：算出 <b>${r.bucket} 号</b>，只开这一个抽屉，翻了 ${r.looked} 张就找到，值是 <b>${r.val}</b>。别的抽屉碰都没碰。`
    : `取 "${key}"：算出 <b>${r.bucket} 号</b>，这个抽屉里${r.looked ? `翻了 ${r.looked} 张都不是` : '是空的'}，所以没有这个名字。`);
});

// 开场先各放几样，画面不空
(async () => {
  for (let i = 0; i < 3; i++) $('#q-in').click();
  for (let i = 0; i < 3; i++) $('#s-push').click();
  for (let i = 0; i < 3; i++) $('#m-put').click();
  await Promise.all(Object.values(lines));
  window.__ready = true;
})();
window.__lines = lines;
