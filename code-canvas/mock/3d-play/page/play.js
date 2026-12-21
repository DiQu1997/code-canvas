// 3D 探索页：一个池子大小的滑块 + 一条轮次时间轴。画面上的每样东西都由预先算好的轨迹决定——
// 轨迹是 SGLang 自己的调度循环跑出来的（见 ../sim），这里不含任何"照源码重写"的规则。
import * as K from '@kit';
import admitModel from '@sglang/admit.js';
import poolModel from './models/pool.js';
import treeModel from './models/tree.js';
import rowsModel from './models/rows.js';
import reqsModel from './models/reqs.js';
import meterModel from './models/meter.js';
import { derive, describer, summary, marks } from './view.js';
import { cards } from './templates.js';
import { HOT, TREE } from './lib.js';

const THREE = K.THREE;
const D = JSON.parse(document.getElementById('play-data').textContent);
const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const POOLS = Object.keys(D.traces).map(Number).sort((a, b) => a - b);
const DESC = describer(D.meta);

// ---------- 渲染器、相机、灯（和引擎的 stage.js 同一套设定；镜头正对着板子斜着往下看，字是横的） ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('#gl'), antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0xf4ecdd);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -300, 600);
const sun = K.lights(scene);
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ opacity: 0.16 }));
  g.rotation.x = -Math.PI / 2; g.position.y = -0.01; g.receiveShadow = true;
  scene.add(g);
}

// ---------- 板子和零件 ----------
const BOARD = { w: 25.4, d: 18.6, h: 0.4, color: '#243049' };
const world = new THREE.Group();
scene.add(world);
world.add(K.at(K.box(BOARD.w, BOARD.h, BOARD.d, BOARD.color, 0.3), 0, 0, 0));
const threads = { caller: '#ff5c00', sched: HOT, detok: '#2f9e44' };
const place = (model, x0, z0, w, d, scale = 1) => {
  model.group.scale.setScalar(scale);
  model.group.position.set(x0 + w / 2, BOARD.h, z0 + d / 2);
  world.add(model.group);
  return model;
};
const LX = -12.2, LW = 7.3, RX = -4.4, RW = 16.6, Z0 = -8.8;
const P = {
  reqs: place(reqsModel(K, { w: LW, d: 3.95, color: '#f59f00', label: '三条请求', sub: '各在哪 · 出了几个', asked: D.meta.asked }), LX, Z0, LW, 3.95),
  admit: place(admitModel(K, { w: 5.8, d: 4.0, color: '#e67700', label: '准入的账', sub: 'PrefillAdder', threads }), LX + 0.05, Z0 + 4.6, LW - 0.1, 4.95, 1.24),
  meter: place(meterModel(K, { w: LW, d: 6.1, color: '#5c940d', label: '槽此刻在哪', sub: '四处加起来 = 池子大小' }), LX, Z0 + 11.1, LW, 6.1),
  tree: place(treeModel(K, { w: RW, d: 6.75, color: TREE, label: '前缀树 · 锁', sub: 'UnifiedRadixCache · 格上是槽号' }), RX, Z0, RW, 6.75),
  pool: place(poolModel(K, { w: RW, d: 4.75, color: '#0c8599', label: 'KV 池', sub: '一格一个槽 · 颜色 = 这个槽此刻在哪' }), RX, Z0 + 7.2, RW, 4.75),
  rows: place(rowsModel(K, { w: RW, d: 4.8, color: '#66d9e8', label: 'req_to_token', sub: '一行一条在跑的请求 · 格里是槽号' }), RX, Z0 + 12.4, RW, 4.8),
};

// ---------- 相机：固定的斜俯视，刚好装下整块板子；滚轮缩放、拖动平移 ----------
const EL = (58 * Math.PI) / 180;
const dir = new THREE.Vector3(0, Math.sin(EL), Math.cos(EL)), right = new THREE.Vector3(1, 0, 0), up = new THREE.Vector3().crossVectors(dir, right);
const target = new THREE.Vector3(0, 0, 0);
let zoom = 1, pan = [0, 0];
function placeCam() {
  const W = stage.clientWidth, H = stage.clientHeight;
  // 板子在屏幕上占的宽和高（世界单位）；上下各留出盖在画面上的滑块条和时间轴
  const topPad = small() ? 0 : 92, botPad = small() ? 0 : 104;
  const needW = BOARD.w + 0.8, needH = BOARD.d * Math.sin(EL) + 1.6 * Math.cos(EL) + 0.6;
  const ppu = Math.min(W / needW, (H - topPad - botPad) / needH) * zoom;
  const halfH = H / ppu / 2;
  renderer.setSize(W, H, false);
  cam.top = halfH; cam.bottom = -halfH; cam.left = -W / ppu / 2; cam.right = W / ppu / 2;
  const shift = ((botPad - topPad) / 2) / ppu;        // 把板子挪到两条覆盖层之间的正中
  const t = target.clone().addScaledVector(up, -shift + pan[1]).addScaledVector(right, pan[0]);
  cam.position.copy(t).addScaledVector(dir, 150);
  cam.up.copy(up);
  cam.lookAt(t);
  cam.updateProjectionMatrix();
  K.faceSilks(right);
  sun.target.position.set(0, 0, 0);
  sun.position.set(-10, 26, 8);
  const s = sun.shadow.camera;
  s.left = s.bottom = -22; s.right = s.top = 22; s.near = 1; s.far = 90; s.updateProjectionMatrix();
}
const small = () => window.innerWidth < 900;
let pending = false;
function draw() {
  if (pending) return;
  pending = true;
  requestAnimationFrame((now) => {
    pending = false;
    const more = K.runTweens(now);
    placeCam();
    renderer.render(scene, cam);
    if (more) draw();
  });
}
K.hooks.draw = draw;
window.addEventListener('resize', draw);
$('#gl').addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.max(1, Math.min(3, zoom * (e.deltaY < 0 ? 1.1 : 0.91))); if (zoom === 1) pan = [0, 0]; draw(); }, { passive: false });
{
  let drag = null;
  const gl = $('#gl');
  gl.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY, ...pan]; gl.setPointerCapture(e.pointerId); });
  gl.addEventListener('pointermove', (e) => {
    if (!drag || zoom === 1) return;
    const k = (cam.right - cam.left) / stage.clientWidth;
    pan = [drag[2] - (e.clientX - drag[0]) * k, drag[3] + (e.clientY - drag[1]) * k];
    draw();
  });
  gl.addEventListener('pointerup', () => { drag = null; });
}

// ---------- 状态：池子大小 + 第几轮 ----------
let pool = 32, ri = 0, tab = 'round', playing = null;
const trace = () => D.traces[pool];
const answers = {};   // 关卡 id → 选了第几个

function go(p, r, animate) {
  pool = Math.max(POOLS[0], Math.min(POOLS[POOLS.length - 1], p));
  ri = Math.max(0, Math.min(trace().rounds.length - 1, r));
  const v = derive(trace(), ri, D.meta);
  P.pool.set(v); P.tree.set(v); P.rows.set(v); P.reqs.set(v.reqs); P.meter.set(v);
  P.admit.set(v.ledger, !!animate);
  history.replaceState(null, '', `#p${pool}-r${ri + 1}`);
  controls(v);
  panel(v);
  draw();
}

// ---------- 上面的滑块条、下面的时间轴 ----------
function controls(v) {
  const s = summary(trace());
  $('#pool').value = pool;
  $('#poolN').textContent = pool;
  const chips = [];
  if (s.refusedAtDoor) chips.push(['bad', '三条都在进门时被拒']);
  else {
    const outs = Object.values(s.outs);
    chips.push([outs[0] < D.meta.asked ? 'warn' : 'ok', `每条出 ${outs[0]} 个`]);
    chips.push(s.cWait === 0 ? ['ok', 'C 和 B 同批'] : s.cWait === 1 ? ['warn', 'C 晚 1 轮进'] : ['bad', `C 晚 ${s.cWait} 轮进`]);
    chips.push([s.evictions ? 'warn' : 'ok', s.evictions ? `逐出 ${s.evictions} 次` : '没有逐出']);
  }
  chips.push(['', `共 ${s.rounds} 轮`]);
  $('#chips').innerHTML = chips.map(([c, t]) => `<span class="chip ${c}">${t}</span>`).join('');
  const tl = $('#ticks');
  tl.innerHTML = trace().rounds.map((r, i) => {
    const m = marks(r);
    const cls = [i === ri ? 'cur' : '', m.idle ? 'idle' : '', m.prefill ? 'prefill' : m.decode ? 'decode' : ''].join(' ');
    const dots = [m.arrive ? '<i class="d arrive" title="有请求到达"></i>' : '', m.refused ? '<i class="d refused" title="有请求被拒"></i>' : '',
      m.evict ? '<i class="d evict" title="逐出"></i>' : '', m.done ? '<i class="d done" title="有请求结束"></i>' : ''].join('');
    return `<button class="${cls}" data-i="${i}" title="轮 ${r.n}"><span>${dots}</span><b>${r.n}</b></button>`;
  }).join('');
  $('#prev').disabled = ri === 0;
  $('#next').disabled = ri === trace().rounds.length - 1;
}
$('#pool').addEventListener('input', (e) => go(+e.target.value, ri));
$('#ticks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { stop(); go(pool, +b.dataset.i, true); } });
$('#prev').addEventListener('click', () => { stop(); go(pool, ri - 1, true); });
$('#next').addEventListener('click', () => { stop(); go(pool, ri + 1, true); });
function stop() { if (playing) { clearInterval(playing); playing = null; $('#play').textContent = '▶ 连着放'; } }
$('#play').addEventListener('click', () => {
  if (playing) return stop();
  if (ri === trace().rounds.length - 1) go(pool, 0);
  $('#play').textContent = '❚❚ 停';
  playing = setInterval(() => { if (ri >= trace().rounds.length - 1) stop(); else go(pool, ri + 1, true); }, 1100);
});
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowRight') { stop(); go(pool, ri + 1, true); }
  if (e.key === 'ArrowLeft') { stop(); go(pool, ri - 1, true); }
  if (e.key === 'ArrowUp') { stop(); go(pool + 1, ri); }
  if (e.key === 'ArrowDown') { stop(); go(pool - 1, ri); }
});

// ---------- 右栏 ----------
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function refHtml(name) {
  const r = D.refs[name];
  if (!r) return `<span class="ref missing">缺出处 ${esc(name)}</span>`;
  const lines = `${r.a}${r.b > r.a ? '-' + r.b : ''}`, full = r.file.replace('python/sglang/srt/', '');
  return `<details class="code"><summary title="${esc(full)}:${lines}">${esc(full.split('/').pop())}:${lines}</summary><pre>${r.lines.map((ln, k) => `<i>${r.a + k}</i>${ln}`).join('\n')}</pre></details>`;
}
function panel(v) {
  $('#tabs').innerHTML = [['round', '这一轮'], ['quiz', '先猜后验'], ['about', '哪些是真的']]
    .map(([id, t]) => `<button class="${tab === id ? 'on' : ''}" data-tab="${id}">${t}</button>`).join('');
  if (tab === 'quiz') return quiz();
  if (tab === 'about') return about();
  const tr = trace(), st = v.state;
  const ctx = {
    pool, round: v.round.n, state: st, prev: v.prev,
    describeNode: (n) => {
      const src = v.prev ? v.prev.tree : st.tree, node = src.find((m) => String(m.slots) === String(n.slots));
      return node ? DESC.describe(src, node) : '一片叶子';
    },
  };
  const cs = cards(v.events, ctx);
  const queue = st.free.length ? `[${st.free.slice(0, 12).join(', ')}${st.free.length > 12 ? ', …' : ''}]` : '空';
  $('#body').innerHTML = `
    <div class="kicker">池子 ${pool} 个槽【假设】 · 共 ${tr.rounds.length} 轮</div>
    <h2>轮 ${v.round.n}${v.round.idle ? ' · 空转' : ''}</h2>
    <p class="order">一轮里的先后：收请求 → 排（准入、分槽、逐出都在这里）→ 发射 → 处理上一步的结果。下面的卡片就是这一轮里代码真的做了的事，按发生的次序。</p>
    <ol class="cards">${cs.map((c) => `
      <li class="${c.tone}"><b>${esc(c.title)}</b>${c.lines.map((l) => `<p>${esc(l)}</p>`).join('')}
      ${c.refs.length ? `<div class="refs">${c.refs.map(refHtml).join('')}</div>` : ''}</li>`).join('')}</ol>
    <dl class="facts">
      <dt>空闲队列（队首在前）</dt><dd>${queue}，共 ${st.free.length} 个</dd>
      <dt>两本账</dt><dd>可逐出 ${st.evictable} · 受保护 ${st.protected}</dd>
      <dt>new_token_ratio</dt><dd>${st.ratio.toFixed(6)}</dd>
      <dt>等待队列 / 运行批</dt><dd>[${st.waiting.join(', ')}] / [${st.running_batch.join(', ')}]${st.batch_is_full ? '（标着“已满”）' : ''}</dd>
    </dl>`;
  $('#body').scrollTop = 0;
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { tab = b.dataset.tab; go(pool, ri); } });

// ---------- 关卡：先选答案，再去拖滑块看真代码跑出来的结果 ----------
function quiz() {
  $('#body').innerHTML = `
    <div class="kicker">先猜，再拖滑块验证</div>
    <h2>三个关卡</h2>
    <p class="order">答案不是我们写的：每个池子大小都由 SGLang 自己的调度循环跑过一遍，下面的“正确答案”是从那 ${POOLS.length} 条轨迹里数出来的。</p>
    ${D.levels.map((L, k) => {
    const picked = answers[L.id];
    return `<section class="level ${picked === undefined ? '' : 'answered'}">
        <h3>第 ${k + 1} 关 · ${esc(L.title)}</h3>
        <p>${esc(L.question)}</p>
        <div class="opts">${L.options.map((o, j) => `<button data-level="${L.id}" data-j="${j}" class="${picked === undefined ? '' : o === L.answer ? 'right' : j === picked ? 'wrong' : ''}">${o} 个槽</button>`).join('')}</div>
        ${picked === undefined ? '' : `
          <p class="verdict">${L.options[picked] === L.answer ? '对了。' : `不是 ${L.options[picked]}。`}真代码跑出来的答案是 <b>${L.answer} 个槽</b>。</p>
          ${L.why.map((w) => `<p>${esc(w)}</p>`).join('')}
          <div class="jumps">${L.see.map((s) => `<button data-pool="${s.pool}" data-round="${s.round}">去看 ${s.pool} 槽 · 轮 ${s.round}：${esc(s.what)}</button>`).join('')}</div>`}
      </section>`;
  }).join('')}`;
}
$('#body').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.level) { answers[b.dataset.level] = +b.dataset.j; quiz(); }
  if (b.dataset.pool) { tab = 'round'; go(+b.dataset.pool, +b.dataset.round - 1); }
});

function about() {
  $('#body').innerHTML = `
    <div class="kicker">这页上哪些是真代码算的</div>
    <h2>真的，和假设的</h2>
    <h3>真代码算的</h3>
    <p>每一轮的次序、谁被放行或被拒、要价和余额、分到哪一行哪些槽、劈不劈节点、锁和两本账、哪一轮逐出哪片叶子、请求什么时候结束——全部由 SGLang（${esc(D.meta.repo)}@${esc(D.meta.commit)}）自己的调度循环跑出来，一行没改。池子大小 ${POOLS[0]}–${POOLS[POOLS.length - 1]} 各跑了一遍，拖滑块只是在换看哪一遍。</p>
    <h3>假设</h3>
    <p>没有 GPU：模型输出哪些 token 是设定的（三条都没有结束符，所以都按长度结束；token 是什么不影响上面任何一个决定）。池子大小、req_to_token 只有 4 行、三条请求什么时候到，是演示的设定——真实的 H100 上池子有几十万个槽，这条时间线一次逐出都不会有。</p>
    <h3>没有画的</h3>
    <p>GPU 上的前向、和 Detokenizer 之间的往来、流式输出。讲的是 Python 版的前缀树核心（线上默认是 Rust 版，两者接口相同）。</p>
    <h3>讲解文字</h3>
    <p>右栏的每张卡片是按“事件的类型”写的一个模板，数是从轨迹里填的；模板里的每句事实对过源码，点开卡片下面的出处能看到那几行。</p>`;
}

// ---------- 开场 ----------
const m = /^#p(\d+)-r(\d+)$/.exec(location.hash);
go(m ? +m[1] : 32, m ? +m[2] - 1 : 0);
window.__play = { ready: true, go: (p, r) => go(p, r - 1), tab: (t) => { tab = t; go(pool, ri); }, pools: POOLS, rounds: () => trace().rounds.length };
