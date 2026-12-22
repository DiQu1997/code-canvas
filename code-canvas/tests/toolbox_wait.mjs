// Waiting and synchronising on the page: lock, bell, future, channel, timer. Who holds, who waits and who wakes is worked out by
// the replay; this reads it back off the picture. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_wait.mjs     (fixture: tests/fixtures/zoom-toolbox-wait.json, whose scene is scenes/toolbox-wait.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-wait.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-wait-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
const html = page('wait.html');
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };

// what the reader sees, read off the page
const read = () => {
  const ent = id => document.querySelector(`[data-ent="${id}"]`), num = s => s.match(/-?[\d.]+/g).map(Number), box = e => e.getBoundingClientRect();
  const inside = (r, b) => { const x = r.left + r.width / 2, y = r.top + r.height / 2; return x > b.left && x < b.right && y > b.top && y < b.bottom; };
  const items = [...document.querySelectorAll('.item')].map(g => ({g, t: [...g.children].find(c => c.tagName === 'text').textContent, r: box(g.querySelector('.b')), o: +g.getAttribute('opacity')}));
  const plates = id => ent(id) ? [...ent(id).querySelectorAll('.plate')].map(p => ({who: p.dataset.who, role: p.dataset.role, text: [...p.querySelectorAll('text')].map(t => t.textContent).join(' '), at: num(p.getAttribute('transform')), r: box(p), spin: !!p.querySelector('.spin')}))
    .sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]) : [];
  const of = (id, role) => plates(id).filter(p => p.role === role).map(p => p.text);
  const chip = id => ent(id).querySelector('.chip text').textContent;
  const tubes = id => [...ent(id).querySelectorAll('path.tube')].map(box);
  const chan = id => { const T = tubes(id), l = Math.min(...T.map(b => b.left)), r = Math.max(...T.map(b => b.right)), e = box(ent(id)), mine = items.filter(q => q.o > 0 && inside(q.r, e)).sort((a, b) => b.r.left - a.r.left);
    return {buf: mine.filter(q => q.r.left > l && q.r.right < r).map(q => q.t), out: mine.filter(q => q.r.right <= l + 8).map(q => q.t), send: of(id, 'send'), recv: of(id, 'recv'), cnt: ent(id).querySelector('.cnt').textContent, shut: ent(id).querySelector('.shut').getAttribute('opacity')}; };
  const fut = {}; for (const q of items) if (q.g.dataset.fut) { const s = getComputedStyle(q.g.querySelector('.b')); fut[q.t.split(' ')[0]] = {s: q.g.dataset.fut, t: q.t, dash: s.strokeDasharray !== 'none', fill: s.fill, stroke: s.stroke, chips: [...q.g.querySelectorAll('.thenc text')].map(t => t.textContent)}; }
  const awaits = Object.fromEntries([...document.querySelectorAll('.await')].map(p => { const m = p.getScreenCTM(), L = p.getTotalLength(), pt = v => { const q = p.getPointAtLength(v).matrixTransform(m); return [q.x, q.y]; }; return [p.dataset.id, {a: pt(0), b: pt(L)}]; }));
  const near = ([x, y], r) => x > r.left - 6 && x < r.right + 6 && y > r.top - 6 && y < r.bottom + 14;
  const awaitOk = (fid, who) => { const w = awaits[fid + '<' + who], q = items.find(q => q.t.startsWith(fid)); return !!w && near(w.a, box(ent(who))) && near(w.b, q.r); };
  const tm = id => { const e = ent(id), a = e.querySelector('.tma'), [on, all] = a.getAttribute('stroke-dasharray').split(' ').map(Number); return [e.querySelector('.tmx').textContent, Math.round(on / all * 100) / 100, !!e.querySelector('.idle')].join('|'); };
  // everything that is drawn, except effects that are on their way out; order inside a group carries no meaning
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  const bits = [...document.querySelectorAll('[data-ent]')].map(e => { const c = e.cloneNode(true), P = [...c.querySelectorAll('.plate')].map(p => norm(p.outerHTML)).sort(); c.querySelectorAll('.plate').forEach(p => p.remove()); return norm(c.outerHTML) + P.join(); });
  const picture = JSON.stringify([bits, [...document.querySelectorAll('.item')].map(g => norm(g.outerHTML)).sort(), [...document.querySelectorAll('.await')].map(g => norm(g.outerHTML)).sort(), document.querySelectorAll('.wire.hot,.lookup,.chipn,.thenc.lit,.plate.lit').length]);
  return {lock: {held: of('lock', 'hold'), wait: of('lock', 'wait'), locked: !!ent('lock').querySelector('.held')}, bell: of('work', 'wait'), jobs: chan('jobs'), w1: chip('w1'), w2: chip('w2'), caller: chip('caller'),
    fut, awaits: Object.keys(awaits), awaitOk: [awaitOk('F1', 'caller'), awaitOk('F2', 'caller')], timer: tm('timeout'), picture,
    lab: ent('rw') && {rw: [of('rw', 'hold'), of('rw', 'wait')], spin: plates('spin').map(p => p.role + p.spin), sem: [ent('sem').querySelector('.kind').textContent, of('sem', 'hold'), of('sem', 'wait')],
      ev: !!ent('ev').querySelector('.bell.on'), la: [ent('la').querySelector('.left').textContent, plates('la').length], raw: chan('raw'), every: tm('every') + ent('every').querySelector('.cnt').textContent}};
};

const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
const open = async (url, mobile) => {
  const p = await b.newPage(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1400, height: 860}});
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(url); await p.waitForTimeout(800);
  const go = n => p.evaluate(i => { __zoom.goStep(i) }, n - 1);
  const settle = async () => { for (let i = 0; i < 200; i++) { if (!(await p.evaluate(() => __zoom.busy()))) break; await p.waitForTimeout(60); } await p.waitForTimeout(1200); return p.evaluate(read); };   // the last glow and the camera are done within this
  return {p, errs, go, settle};
};
const is = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '', {p, errs, go, settle} = await open(html, mobile);
  const N = await p.evaluate(() => __zoom.steps().length), S = [];
  let ripple = 0, lit = 0;
  for (let i = 1; i <= N; i++) {
    await go(i);
    if (i === 4 || i === 10) for (let k = 0; k < 70; k++) { const [r, l] = await p.evaluate(() => [document.querySelector('[data-ent="work"] .bell').getAttribute('transform').includes('rotate'), !!document.querySelector('.thenc.lit')]); ripple += i === 4 && r; lit += i === 10 && l; await p.waitForTimeout(40); }
    S[i] = await settle();
  }

  check(tag + 'bell: both workers wait on it in the order they came', is(S[1].bell, ['1 W1', '2 W2']), S[1].bell);
  check(tag + 'a thread that has to wait is blocked, and says on what', S[1].w1 === '‖ blocked on 有活了' && S[7].caller === '‖ blocked on F1' && S[8].w2 === '‖ blocked on 表锁' && S[14].caller === '‖ blocked on jobs', [S[1].w1, S[7].caller, S[8].w2, S[14].caller]);
  check(tag + 'bell: it shakes, and one ring wakes one', ripple > 0 && is(S[4].bell, ['1 W2']) && S[4].w1.includes('running') && S[4].w2.includes('blocked') && !S[6].bell.length, [ripple, S[4].bell, S[4].w1, S[4].w2]);
  check(tag + 'lock: W1 holds it, W2 is in line', is(S[8].lock, {held: ['W1'], wait: ['1 W2'], locked: true}), S[8].lock);
  check(tag + 'lock: after the release W2 holds it and runs', is(S[9].lock, {held: ['W2'], wait: [], locked: true}) && S[9].w2.includes('running'), S[9].lock);
  check(tag + 'lock: open once nobody holds it', is(S[13].lock, {held: [], wait: [], locked: false}), S[13].lock);
  const {F1: f0} = S[7].fut, {F1: f1} = S[10].fut, {F2: f2} = S[12].fut;
  check(tag + 'future: pending is dashed and hollow, a value fills it, a failure is another colour', f0.s === 'wait' && f0.t === 'F1 …' && f0.dash && f1.s === 'ok' && f1.t === 'F1 = 13' && !f1.dash && f1.fill !== f0.fill && f2.s === 'err' && f2.t === 'F2 ✕ 超时' && f2.stroke !== S[7].fut.F2.stroke, [f0, f1, f2]);
  check(tag + 'future: the callback hangs on it, lights up when the value comes, and is gone', is(S[2].fut.F1.chips, ['λ 记日志']) && lit > 0 && !f1.chips.length, [S[2].fut.F1.chips, lit]);
  check(tag + 'await: a line from the caller to the future, gone when it wakes', !S[6].awaits.length && is(S[7].awaits, ['F1<caller']) && S[7].awaitOk[0] && !S[10].awaits.length && is(S[11].awaits, ['F2<caller']) && S[11].awaitOk[1] && !S[12].awaits.length && S[12].caller.includes('running'), [S[7].awaits, S[7].awaitOk, S[11].awaitOk]);
  check(tag + 'channel: one item in the buffer, then taken', is(S[3].jobs.buf, ['J1']) && S[3].jobs.cnt === '1 / 2' && !S[5].jobs.buf.length, S[3].jobs);
  check(tag + 'channel: full with two; the third stands outside with its sender', is(S[14].jobs.buf, ['J3', 'J4']) && is(S[14].jobs.out, ['J5']) && is(S[14].jobs.send, ['调用方']), S[14].jobs);
  check(tag + 'channel: one is taken, the third goes in by itself and the sender runs', is(S[15].jobs.buf, ['J4', 'J5']) && !S[15].jobs.out.length && !S[15].jobs.send.length && S[15].caller.includes('running'), S[15].jobs);
  check(tag + 'timer: wound up, cancelled, wound up again and run down, gone off', is([6, 7, 10, 11, 12].map(i => S[i].timer), ['空闲|0|true', '5 s|1|false', '空闲|0|true', '5 s|0.2|false', '空闲|0|true']), [6, 7, 10, 11, 12].map(i => S[i].timer));

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[4, 350, 1], [4, 900, 3], [6, 1500, 5], [7, 1200, 2], [8, 1300, 7], [9, 1400, 8], [10, 1500, 7], [11, 500, 6], [12, 300, 11], [12, 1700, 11], [14, 2500, 13], [15, 500, 14]]) {   // cut an animation short, then go back
    await go(i - 1); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1400); if ((await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);
  await p.close();
}

// the kinds the demo does not use
{
  const O = (op, ent, who, k = {}) => ({op, ent, ...(who ? {who} : {}), ...k}), E = (id, type, x, k) => ({id, type, title: id, x, y: 700, w: 180, h: 110, ...k});
  const {p, errs, go, settle} = await open(page('kinds.html', sc => {
    sc.entities.push(E('rw', 'lock', 0, {kind: 'rw'}), E('spin', 'lock', 200, {kind: 'spin'}), E('sem', 'lock', 400, {permits: 2}), E('ev', 'bell', 600, {kind: 'event'}), E('la', 'bell', 800, {kind: 'latch', count: 2}),
      E('raw', 'channel', 1040, {w: 260, h: 64, from: 'src', to: 'dst'}), E('every', 'timer', 1340, {kind: 'every', w: 140}), E('src', 'external', 1040, {y: 850}), E('dst', 'external', 1240, {y: 850}));
    for (const i of 'abcd') sc.items[i] = {label: i, color: 'c3'};
    const f = ['rw', 'spin', 'sem', 'ev', 'la', 'raw', 'every'], step = (...beats) => ({text: 't', focus: f, beats});
    sc.setup = [...'abcd'].map(i => ({op: 'spawn', item: i, at: ['src']}));
    sc.steps = [step([O('acquire', 'rw', 'a', {mode: 'r'}), O('acquire', 'rw', 'b', {mode: 'w'}), O('acquire', 'rw', 'c', {mode: 'r'}), O('acquire', 'spin', 'a'), O('acquire', 'spin', 'b'), ...['a', 'b', 'c'].map(i => O('acquire', 'sem', i)),
      O('wait', 'la', 'a'), O('ring', 'la'), O('send', 'raw', null, {item: 'd'}), O('arm', 'every', null, {for: '3 s'})]),
      step([O('release', 'rw', 'a'), O('release', 'sem', 'a'), O('ring', 'ev'), O('wait', 'ev', 'a'), O('ring', 'la'), O('recv', 'raw'), O('fire', 'every')]),
      step([O('recv', 'raw'), O('reset', 'ev')])];
  }));
  const L = []; for (const i of [1, 2, 3]) { await go(i); const s = await settle(); L[i] = {...s.lab, picture: s.picture}; }
  check('rw lock: the reader who came after the writer stays behind it', is(L[1].rw, [['a R'], ['1 b W', '2 c R']]) && is(L[2].rw, [['b W'], ['1 c R']]), [L[1].rw, L[2].rw]);
  check('spin lock: the one waiting spins, the holder does not', is([...L[1].spin].sort(), ['holdfalse', 'waittrue']), L[1].spin);
  check('semaphore: says how many are in, the next one follows', is(L[1].sem, ['已用 2 / 2', ['a', 'b'], ['1 c']]) && is(L[2].sem, ['已用 2 / 2', ['b', 'c'], []]), [L[1].sem, L[2].sem]);
  check('event: stays lit until the reset; latch: counts down to 0 and lets go', !L[1].ev && L[2].ev && !L[3].ev && is(L[1].la, ['1', 1]) && is(L[2].la, ['0', 0]), [L[1].la, L[2].la]);
  check('no buffer: the item waits outside, is handed over, then the receiver waits', is(L[1].raw.out, ['d']) && L[1].raw.cnt === '无缓冲' && !L[2].raw.out.length && is(L[3].raw.recv, ['dst']), L.map(l => l && l.raw));
  check('periodic timer: goes off once and is wound up again', L[1].every === '3 s|1|false×0' && L[2].every === '3 s|1|false×1', [L[1].every, L[2].every]);
  const back = []; for (const i of [2, 1]) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  check('kinds: stepping back gives the same pictures; no page errors', !back.length && !errs.length, [back, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
