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
import { cards, stopTitle } from './templates.js';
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

// ---------- 状态：池子大小 + 第几轮 + 这一轮里的第几站 ----------
// 一轮（调度循环转一圈）里有几个小站：到达 → 给每条请求算账 → 逐出 → 发射 → 处理上一步的结果。每一站的画面是那一刻的真实状态。
let pool = 32, ri = 0, si = 0, tab = 'round', playing = null;
const trace = () => D.traces[pool];
const stops = (r = ri) => trace().rounds[r].stops;
const answers = {};   // 关卡 id → 选了第几个

// s：第几站（从 0 数）；'last' = 这一轮的最后一站；'price:C' 这样的名字 = 那一站
function go(p, r, s = 'last', animate = false) {
  pool = Math.max(POOLS[0], Math.min(POOLS[POOLS.length - 1], p));
  ri = Math.max(0, Math.min(trace().rounds.length - 1, r));
  const n = stops().length, named = typeof s === 'string' && s !== 'last' ? stops().findIndex((x) => x.kind === s) : -1;
  si = named >= 0 ? named : s === 'last' || typeof s === 'string' ? n - 1 : Math.max(0, Math.min(n - 1, s));
  const v = derive(trace(), ri, si, D.meta);
  P.pool.set(v); P.tree.set(v); P.rows.set(v); P.reqs.set(v.reqs); P.meter.set(v);
  P.admit.set(v.ledger, animate);
  history.replaceState(null, '', `#p${pool}-r${ri + 1}-s${si + 1}`);
  controls();
  panel(v);
  draw();
}
// 往前 / 往后一站，到头就跨到下一轮 / 上一轮
function step(d) {
  if (d > 0) { if (si < stops().length - 1) go(pool, ri, si + 1, true); else if (ri < trace().rounds.length - 1) go(pool, ri + 1, 0, true); }
  else if (si > 0) go(pool, ri, si - 1, true); else if (ri > 0) go(pool, ri - 1, 'last', true);
}
const atEnd = () => ri === trace().rounds.length - 1 && si === stops().length - 1;

// ---------- 上面的滑块条、下面的时间轴 ----------
function controls() {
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
  $('#ticks').innerHTML = trace().rounds.map((r, i) => {
    const m = marks(r);
    const cls = [i === ri ? 'cur' : '', m.idle ? 'idle' : '', m.prefill ? 'prefill' : m.decode ? 'decode' : ''].join(' ');
    const dots = [m.arrive ? '<i class="d arrive" title="有请求到达"></i>' : '', m.refused ? '<i class="d refused" title="有请求被拒"></i>' : '',
      m.evict ? '<i class="d evict" title="逐出"></i>' : '', m.done ? '<i class="d done" title="有请求结束"></i>' : ''].join('');
    return `<button class="${cls}" data-i="${i}" title="轮 ${r.n}（${r.stops.length} 站）"><span>${dots}</span><b>${r.n}</b></button>`;
  }).join('');
  $('#prev').disabled = ri === 0 && si === 0;
  $('#next').disabled = atEnd();
}
$('#pool').addEventListener('input', (e) => go(+e.target.value, ri, si));
$('#ticks').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { stop(); go(pool, +b.dataset.i, 0, true); } });
$('#prev').addEventListener('click', () => { stop(); step(-1); });
$('#next').addEventListener('click', () => { stop(); step(1); });
function stop() { if (playing) { clearInterval(playing); playing = null; $('#play').textContent = '▶ 连着放'; } }
$('#play').addEventListener('click', () => {
  if (playing) return stop();
  if (atEnd()) go(pool, 0, 0);
  $('#play').textContent = '❚❚ 停';
  playing = setInterval(() => { if (atEnd()) stop(); else step(1); }, 1300);
});
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowRight') { stop(); step(1); }
  if (e.key === 'ArrowLeft') { stop(); step(-1); }
  if (e.key === 'ArrowUp') { stop(); go(pool + 1, ri, si); }
  if (e.key === 'ArrowDown') { stop(); go(pool - 1, ri, si); }
});

// ---------- 右栏 ----------
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function refHtml(name) {
  const r = D.refs[name];
  if (!r) return `<span class="ref missing">缺出处 ${esc(name)}</span>`;
  const lines = `${r.a}${r.b > r.a ? '-' + r.b : ''}`, full = r.file.replace('python/sglang/srt/', '');
  return `<details class="code"><summary title="${esc(full)}:${lines}">${esc(full.split('/').pop())}:${lines}</summary><pre>${r.lines.map((ln, k) => `<i>${r.a + k}</i>${ln}`).join('\n')}</pre></details>`;
}
const cardHtml = (c) => `<li class="${c.tone}"><b>${esc(c.title)}</b>${c.lines.map((l) => `<p>${esc(l)}</p>`).join('')}
  ${c.refs.length ? `<div class="refs">${c.refs.map(refHtml).join('')}</div>` : ''}</li>`;
// 这一站的画面是哪一刻
function moment(v) {
  const kind = v.stop.kind;
  if (kind.startsWith('price:')) return `画面是给 ${kind.slice(6)} 算账那一刻账本看到的样子：它命中的那一段正被临时锁着，槽还没分。`;
  if (kind === 'evict') return '画面是刚逐出完、槽还没分出去的那一刻。';
  if (kind === 'launch') return '画面是槽分完、这一步刚发射出去的那一刻。';
  if (kind === 'arrive') return '画面是请求刚进等待队列的那一刻，还没开始算账。';
  return '画面是这一轮结束时的样子。';
}
function panel(v) {
  $('#tabs').innerHTML = [['round', '这一轮'], ['quiz', '先猜后验'], ['about', '哪些是真的']]
    .map(([id, t]) => `<button class="${tab === id ? 'on' : ''}" data-tab="${id}">${t}</button>`).join('');
  if (tab === 'quiz') return quiz();
  if (tab === 'about') return about();
  const tr = trace(), st = v.state, round = v.round;
  // 这一轮的每一站各有自己的卡片；走过的收起成一行，还没到的只露名字
  const sections = round.stops.map((sp, k) => {
    const ev = round.events.slice(k ? round.stops[k - 1].upto : 0, sp.upto), title = stopTitle(sp, ev);
    if (k !== si) return `<li class="${k < si ? 'past' : 'future'}" data-stop="${k}"><em>${k + 1}</em><b>${esc(title)}</b></li>`;
    const src = v.prev ? v.prev.tree : st.tree;
    const cs = cards(ev, {
      pool, state: st, all: round.events, roundEnd: v.roundEnd, prevRound: v.prevRound, first: k === 0,
      describeNode: (n) => { const node = src.find((m) => String(m.slots) === String(n.slots)); return node ? DESC.describe(src, node) : '一片叶子'; },
    });
    return `<li class="cur" data-stop="${k}"><em>${k + 1}</em><b>${esc(title)}</b><p class="moment">${moment(v)}</p><ol class="cards">${cs.map(cardHtml).join('')}</ol></li>`;
  }).join('');
  const queue = st.free.length ? `[${st.free.slice(0, 12).join(', ')}${st.free.length > 12 ? ', …' : ''}]` : '空';
  $('#body').innerHTML = `
    <div class="kicker">池子 ${pool} 个槽【假设】 · 共 ${tr.rounds.length} 轮</div>
    <h2>轮 ${round.n}${round.idle ? ' · 空转' : ''} <small>第 ${si + 1} / ${round.stops.length} 站</small></h2>
    <p class="order">一轮 = 调度循环转一圈，里面的事有先后：收请求 → 排（准入、逐出、分槽）→ 发射 → 处理上一步的结果。下面一站一站走，每一站的画面是那一刻的真实状态。</p>
    <ol class="stops">${sections}</ol>
    <dl class="facts">
      <dt>空闲队列（队首在前）</dt><dd>${queue}，共 ${st.free.length} 个</dd>
      <dt>两本账</dt><dd>可逐出 ${st.evictable} · 受保护 ${st.protected}</dd>
      <dt>new_token_ratio</dt><dd>${st.ratio.toFixed(6)}</dd>
      <dt>等待队列 / 运行批</dt><dd>[${st.waiting.join(', ')}] / [${st.running_batch.join(', ')}]${st.batch_is_full ? '（标着“已满”）' : ''}</dd>
    </dl>`;
  const cur = $('#body .stops li.cur');
  // 当前这一站已经在第一屏里就不滚，免得把轮号顶出去
  const body = $('#body');
  body.scrollTop = cur && cur.offsetTop > body.clientHeight * 0.45 ? cur.offsetTop - 120 : 0;
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { tab = b.dataset.tab; go(pool, ri, si); } });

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
          <div class="jumps">${L.see.map((s) => `<button data-pool="${s.pool}" data-round="${s.round}" data-at="${s.stop}">去看 ${s.pool} 槽 · 轮 ${s.round}：${esc(s.what)}</button>`).join('')}</div>`}
      </section>`;
  }).join('')}`;
}
$('#body').addEventListener('click', (e) => {
  const b = e.target.closest('button'), sp = e.target.closest('.stops > li');
  if (b && b.dataset.level) { answers[b.dataset.level] = +b.dataset.j; quiz(); }
  else if (b && b.dataset.pool) { tab = 'round'; go(+b.dataset.pool, +b.dataset.round - 1, b.dataset.at); }
  else if (sp && !sp.classList.contains('cur') && !e.target.closest('details')) { stop(); go(pool, ri, +sp.dataset.stop, true); }
});

function about() {
  $('#body').innerHTML = `
    <div class="kicker">这页上哪些是真代码算的</div>
    <h2>真的，和假设的</h2>
    <h3>真代码算的</h3>
    <p>每一轮的次序、谁被放行或被拒、要价和余额、分到哪一行哪些槽、劈不劈节点、锁和两本账、哪一轮逐出哪片叶子、请求什么时候结束——全部由 SGLang（${esc(D.meta.repo)}@${esc(D.meta.commit)}）自己的调度循环跑出来，一行没改。池子大小 ${POOLS[0]}–${POOLS[POOLS.length - 1]} 各跑了一遍，拖滑块只是在换看哪一遍。</p>
    <p>一轮里的每个小站，画面都是代码跑到那一刻时拍下的状态，不是按轮末的状态倒推的。</p>
    <h3>假设</h3>
    <p>没有 GPU：模型输出哪些 token 是设定的（三条都没有结束符，所以都按长度结束；token 是什么不影响上面任何一个决定）。池子大小、req_to_token 只有 4 行、三条请求什么时候到，是演示的设定——真实的 H100 上池子有几十万个槽，这条时间线一次逐出都不会有。</p>
    <h3>没有画的</h3>
    <p>GPU 上的前向、和 Detokenizer 之间的往来、流式输出。讲的是 Python 版的前缀树核心（线上默认是 Rust 版，两者接口相同）。</p>
    <h3>讲解文字</h3>
    <p>右栏的每张卡片是按“事件的类型”写的一个模板，数是从轨迹里填的；模板里的每句事实对过源码，点开卡片下面的出处能看到那几行。</p>`;
}

// ---------- 开场 ----------
const m = /^#p(\d+)-r(\d+)(?:-s(\d+))?$/.exec(location.hash);
go(m ? +m[1] : 32, m ? +m[2] - 1 : 0, m && m[3] ? +m[3] - 1 : m ? 'last' : 0);
// 给截图和自查用：轮从 1 数；s 可以是第几站（从 1 数）、站名（'price:C'）或不给（最后一站）
window.__play = {
  ready: true, pools: POOLS,
  go: (p, r, s) => go(p, r - 1, typeof s === 'number' ? s - 1 : s || 'last'),
  tab: (t) => { tab = t; go(pool, ri, si); },
  rounds: () => trace().rounds.length, stops: () => stops().length, at: () => [pool, ri + 1, si + 1, stops()[si].kind],
};
