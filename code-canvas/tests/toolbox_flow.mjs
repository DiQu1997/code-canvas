// Loop, pipeline, dispatch and state machine on the page. Which station, stage, branch or state comes next is worked out by the replay; this reads it
// back off the picture. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_flow.mjs     (fixture: tests/fixtures/zoom-toolbox-flow.json, whose scene is scenes/toolbox-flow.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-flow.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-flow-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };
const is = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// what the reader sees, read off the page: positions are measured on the screen, not taken from the state
const read = () => {
  const box = e => e.getBoundingClientRect(), mid = r => [r.left + r.width / 2, r.top + r.height / 2], holds = (r, [x, y], by = 0) => x > r.left + by && x < r.right - by && y > r.top + by && y < r.bottom - by;
  const at = (el, v) => { const q = el.getPointAtLength(v), m = el.getScreenCTM(); return [m.a * q.x + m.e, m.d * q.y + m.f]; };
  const clash = L => L.some((a, i) => L.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
  const items = [...document.querySelectorAll('.item')].map(g => ({id: g.querySelector('text').textContent, r: box(g.querySelector('rect'))}));
  const inside = r => items.filter(i => holds(r, mid(i.r))).map(i => i.id), shown = e => +(e.getAttribute('opacity') ?? 1) > .5;
  // no text outside its box or over another one
  const tidy = e => { const B = box(e.querySelector('.box')), T = [...e.querySelectorAll('text')].filter(t => t.textContent && !t.closest('.badge,.var') && !(t.closest('.here') && !shown(t.closest('.here')))).map(box); return !clash(T) && T.every(r => r.left > B.left && r.right < B.right && r.top > B.top - 1 && r.bottom < B.bottom); };
  const fits = r => items.filter(i => holds(r, mid(i.r))).every(i => i.r.left > r.left && i.r.right < r.right && i.r.top > r.top && i.r.bottom < r.bottom);
  const loop = e => { const S = [...e.querySelectorAll('.lst')].map(g => ({id: g.dataset.id, r: box(g.querySelector('.lbx')), on: g.classList.contains('on'), pale: +getComputedStyle(g).opacity < .5})), M = e.querySelector('.here'), c = mid(box(M));
    const way = [...e.querySelectorAll('.fway')].filter((p, k) => { const L = p.getTotalLength(), a = at(p, 0); return !(L > 0) || S.some(s => holds(s.r, a)); }).length;
    return {at: shown(M) ? S.filter(s => holds(s.r, c)).map(s => s.id).join() : null, on: S.filter(s => s.on).map(s => s.id), pale: S.filter(s => s.pale).map(s => s.id), who: shown(M) ? M.textContent : '', says: [...e.querySelectorAll('.rnd,.rnd+.fsay')].map(t => t.textContent).filter(Boolean), spots: S.map(s => mid(s.r)), arrows: e.querySelectorAll('.fway').length, way, tidy: tidy(e) && !clash(S.map(s => s.r))}; };
  const pipeline = e => { const P = [...e.querySelectorAll('.plane')].map(r => ({k: r.dataset.lane, r: box(r), on: r.classList.contains('on')})), M = e.querySelector('.here');
    return {lanes: P.map(p => p.k), at: Object.fromEntries(P.flatMap(p => inside(p.r).map(i => [i, p.k]))), mark: shown(M) ? P.filter(p => holds(p.r, mid(box(M)))).map(p => p.k).join() : null, on: P.filter(p => p.on).map(p => p.k), spots: P.map(p => mid(p.r)), fits: P.every(p => fits(p.r)) && !clash([...items.filter(i => P.some(p => holds(p.r, mid(i.r)))).map(i => i.r), ...(shown(M) ? [box(M)] : [])]), tidy: tidy(e)}; };
  const dispatch = e => { const B = [...e.querySelectorAll('.dbr')].map(g => ({id: g.dataset.id, r: box(g.querySelector('.dbx')), on: g.classList.contains('on'), n: g.querySelector('.fsay').textContent})), C = [...e.querySelectorAll('.fon')], hot = [...e.querySelectorAll('.fway.on')].filter(p => p.getTotalLength() > 0).map(p => at(p, p.getTotalLength()));
    return {looks: e.querySelector('.vl').textContent, on: B.filter(b => b.on).map(b => b.id), n: Object.fromEntries(B.map(b => [b.id, b.n])), cond: C.map(t => t.textContent), bold: C.filter(t => t.classList.contains('on')).map(t => t.textContent), at: Object.fromEntries(B.flatMap(b => inside(b.r).map(i => [i, b.id]))), leads: B.filter(b => hot.some(([x, y]) => x > b.r.left && x < b.r.right && Math.abs(y - b.r.top) < 6)).map(b => b.id), fits: B.every(b => fits(b.r)), tidy: tidy(e)}; };
  const statemachine = e => { const S = [...e.querySelectorAll('.sst')].map(g => ({id: g.dataset.id, r: box(g.querySelector('.sbx')), on: g.classList.contains('on'), end: !!g.querySelector('.sfin')})), P = [...e.querySelectorAll('.fway')], L = [...e.querySelectorAll('.fon')], near = q => S.filter(s => holds(s.r, q, -6)).map(s => s.id).join(), B = box(e.querySelector('.box'));
    // arcs and tips come in pairs, in the order of the labels
    const arcs = L.map((t, i) => { const p = P[2 * i], n = p.getTotalLength(), m = at(p, n / 2), a = near(at(p, 0)), b = near(at(p, n)); return {edge: a + '>' + b, said: t.dataset.edge, on: t.textContent, hot: p.classList.contains('on') && P[2 * i + 1].classList.contains('on') && t.classList.contains('on'), above: m[1] < Math.min(...S.map(s => s.r.top)), below: m[1] > Math.max(...S.map(s => s.r.bottom)), out: [0, .25, .5, .75, 1].some(v => !holds(B, at(p, v * n)))}; });
    return {on: S.filter(s => s.on).map(s => s.id), end: S.filter(s => s.end).map(s => s.id), hot: arcs.filter(a => a.hot).map(a => a.on), arcs: Object.fromEntries(arcs.map(a => [a.edge + ' ' + a.on, a.above ? 'above' : a.below ? 'below' : 'between'])), wrong: arcs.filter(a => a.edge !== a.said || a.out), rows: new Set(S.map(s => Math.round(s.r.top))).size, tidy: tidy(e) && !clash(S.map(s => s.r))}; };
  const out = {items: items.map(i => i.id).sort()}, sc = __zoom.scene();
  for (const e of document.querySelectorAll('[data-ent]')) { const s = sc.entities.find(q => q.id === e.dataset.ent), f = {loop, pipeline, dispatch, statemachine}[s.type]; if (f) out[s.id] = f(e); }
  // everything that is drawn, except effects that are on their way out; order inside a group carries no meaning
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  out.picture = JSON.stringify([[...document.querySelectorAll('[data-ent]')].map(e => norm(e.outerHTML)), [...document.querySelectorAll('.item,.ptr')].map(g => norm(g.outerHTML)).sort(), document.querySelectorAll('.wire.hot').length]);
  out.wide = document.documentElement.scrollWidth <= innerWidth;
  return out;
};

const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
const open = async (url, mobile) => {
  const p = await b.newPage(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1400, height: 860}});
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(url); await p.waitForTimeout(800); const src = readFileSync(fileURLToPath(url), 'utf8'), data = JSON.parse(src.match(/^const DATA=(.*);$/m)[1]); await p.evaluate(s => { __zoom.scene = () => s }, data.scene);
  const go = n => p.evaluate(i => { __zoom.goStep(i) }, n - 1);
  const settle = async () => { for (let i = 0; i < 200; i++) { if (!(await p.evaluate(() => __zoom.busy()))) break; await p.waitForTimeout(60); } await p.waitForTimeout(1300); return p.evaluate(read); };
  return {p, errs, go, settle};
};

const html = page('flow.html');
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '', {p, errs, go, settle} = await open(html, mobile);
  const before = await p.evaluate(read), N = await p.evaluate(() => __zoom.steps().length), S = [];
  for (let i = 1; i <= N; i++) { await go(i); S[i] = await settle(); if (mobile && process.env.SHOT) await p.screenshot({path: `${process.env.SHOT}/phone-${i}.png`}); }
  const all = f => S.slice(1).map(f), nums = L => L.join(' ');

  check(tag + 'loop: before it starts there is no marker, and it says so', before.el.at === null && is(before.el.says, ['还没开始']) && !before.el.on.length, before.el);
  check(tag + 'loop: the marker stands on the station the text speaks of', nums(all(s => s.el.at)) === 'wait wait take disp disp disp disp disp disp wait take disp disp disp timers wait ', all(s => s.el.at));
  check(tag + 'loop: the same station is lit, no other', S.slice(1).every(s => is(s.el.on, s.el.at ? [s.el.at] : [])), all(s => s.el.on));
  check(tag + 'loop: the rounds', is(all(s => s.el.says[0]), [...Array(9).fill('第 1 圈'), ...Array(5).fill('第 2 圈'), '第 3 圈', '第 4 圈', '已退出']), all(s => s.el.says));
  check(tag + 'loop: the skipped stations are pale, in that round only', is(S[15].el.pale, ['take', 'disp']) && is(S[15].el.says, ['第 3 圈', '跳过 2 站']) && S.slice(1).every((s, i) => i === 14 || !s.el.pale.length), all(s => s.el.pale));
  check(tag + 'loop: the marker carries the name of its thread; after break it is gone', S.slice(1, 17).every(s => s.el.who === '工作线程') && S[17].el.at === null && is(S[17].el.says, ['已退出', '走了 4 圈']), all(s => s.el.who));
  { const [t, r, d, l] = S[1].el.spots; check(tag + 'loop: clockwise, the first station on top, an arrow between each two', t[1] < r[1] && r[1] < d[1] && r[0] > t[0] && l[0] < t[0] && Math.abs(r[1] - l[1]) < 1 && S[1].el.arrows === 4 && !S[1].el.way, S[1].el); }
  check(tag + 'pipeline: R1 goes in above, back out below, and leaves', is([6, 7, 8, 9].map(i => S[i].mw.at), [{R1: 'in.log'}, {R1: 'in.handler'}, {R1: 'out.log'}, {}]), all(s => s.mw.at));
  check(tag + 'pipeline: R2 turns at the second stage and never gets to the last', is([12, 13, 14].map(i => S[i].mw.at), [{}, {R2: 'out.auth'}, {}]), all(s => s.mw.at));
  { const k = S[1].mw.lanes, at = i => S[1].mw.spots[k.indexOf(i)]; check(tag + 'pipeline: the way in above the way out, the innermost has one place, stages from left to right', is(k, ['in.log', 'out.log', 'in.auth', 'out.auth', 'in.handler']) && at('in.log')[1] < at('out.log')[1] && Math.abs(at('in.log')[0] - at('out.log')[0]) < 1 && at('out.log')[0] < at('out.auth')[0] && at('out.auth')[0] < at('in.handler')[0], S[1].mw); }
  check(tag + 'pipeline: the place that is taken is lit; the item fits in it', S.slice(1).every(s => is(s.mw.on, Object.values(s.mw.at)) && s.mw.fits), all(s => s.mw.on));
  check(tag + 'dispatch: nothing chosen at first', S[4].route.looks === '还没有来' && !S[4].route.on.length && is(S[4].route.n, {biz: '分到 0 个', ping: '分到 0 个', bad: '分到 0 个'}), S[4].route);
  check(tag + 'dispatch: the conditions stand on the lines', is(S[1].route.cond, ['GET / POST', 'PING', '都不是']), S[1].route.cond);
  check(tag + 'dispatch: GET: the branch, its line and its condition are lit, the item is on it', S[5].route.looks === 'GET' && is(S[5].route.on, ['biz']) && is(S[5].route.leads, ['biz']) && is(S[5].route.bold, ['GET / POST']) && is(S[5].route.at, {R1: 'biz'}) && S[5].route.fits, S[5].route);
  check(tag + 'dispatch: it counts; the item moves on', S[6].route.n.biz === '分到 1 个' && is(S[6].route.at, {}) && S[12].route.n.biz === '分到 2 个' && S[17].route.n.ping === '分到 0 个', [S[6].route, S[12].route]);
  check(tag + 'state machine: the state the connection is in', nums(all(s => s.conn.on.join())) === 'idle idle idle work work work work work idle idle idle work work idle idle closed closed', all(s => s.conn.on));
  check(tag + 'state machine: only the arc just taken is lit, with its label', !S[3].conn.hot.length && is(S[4].conn.hot, ['读完整了']) && is(S[9].conn.hot, ['写完了']) && is(S[16].conn.hot, ['对方断开']), all(s => s.conn.hot));
  check(tag + 'state machine: to the right above, to the left below; every arc from its state to its state, inside the box', is(S[1].conn.arcs, {'idle>read 来了字节': 'above', 'read>work 读完整了': 'above', 'work>write 有应答了': 'above', 'write>idle 写完了': 'below', 'idle>closed 对方断开': 'above'}) && !S[1].conn.wrong.length && S[1].conn.rows === 1, S[1].conn);
  check(tag + 'state machine: the final state looks like one', is(S[1].conn.end, ['closed']), S[1].conn.end);
  check(tag + 'nothing written over anything else or outside its box', S.slice(1).every(s => s.el.tidy && s.mw.tidy && s.route.tidy && s.conn.tidy && s.wide), all(s => [s.el.tidy, s.mw.tidy, s.route.tidy, s.conn.tidy, s.wide]));

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(900); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[1, 200, 1], [3, 400, 2], [4, 300, 3], [4, 1500, 3], [5, 300, 4], [7, 500, 6], [7, 1300, 6], [8, 400, 7], [9, 1500, 8], [10, 1300, 9], [13, 2300, 12], [15, 1500, 14], [15, 2700, 14], [16, 300, 15], [16, 1300, 15], [17, 300, 16]]) {   // cut an animation short, then go back
    await go(Math.max(1, i - 1)); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1300 + (i === back ? 2500 : 0)); if ((await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);
  await p.close();
}

// what the demo has no use for: eight stations, back into the middle, a marker without an item, items side by side, the other two ways to dispatch, two rows of states, a state to itself
{
  const O = (op, ent, k = {}) => ({op, ent, ...k}), E = (id, type, x, y, w, h, k) => ({id, type, title: id, x, y, w, h, ...k}), N = (ids, more = {}) => [...ids].map(i => ({id: i, label: i.toUpperCase(), ...more[i]})), T = (...L) => L.map(([from, to, on]) => ({from, to, on}));
  const A = (ent, k) => O('advance', ent, k), change = sc => {
    sc.entities = [E('t', 'external', 0, 0, 260, 135), E('l8', 'loop', 300, 0, 400, 300, {stations: N('abcdefgh')}), E('pp', 'pipeline', 740, 0, 600, 130, {stages: N('abc')}), E('on', 'pipeline', 740, 170, 600, 170, {onion: true, stages: N('abc')}),
      E('ha', 'dispatch', 0, 380, 420, 240, {by: 'hash', key: 'id', branches: N('abcd')}), E('ro', 'dispatch', 460, 380, 400, 240, {by: 'round', branches: N('abc')}), E('ma', 'dispatch', 900, 380, 440, 200, {by: 'match', key: 'offset', branches: N('abc', {a: {when: {lo: 0, hi: 100}}, b: {when: {lo: 100, hi: 200}}, c: {default: true}})}),
      E('s8', 'statemachine', 0, 660, 440, 350, {start: 'a', states: N('abcdefgh').map(s => ({...s, label: '状态 ' + s.label})), transitions: T(['a', 'b', '一'], ['b', 'b', '再来'], ['b', 'a', '退回'], ['b', 'f', '下去'], ['f', 'b', '上来'], ['e', 'g', '跳过'], ['f', 'e', '往左'], ['a', 'b', '另一种'], ['f', 'f', '原地'])})];
    sc.items = Object.fromEntries('xyz'.split('').map(i => [i, {label: i, color: 'c2'}])); sc.wires = []; sc.setup = 'xyz'.split('').map(i => ({op: 'spawn', item: i, at: ['t']}));
    const step = (...ops) => ({text: 't', focus: sc.entities.map(e => e.id), beats: [ops]});
    sc.steps = [step(A('l8'), A('pp'), A('pp', {item: 'x'}), A('on'), O('choose', 'ha', {key: 'u', hash: 7}), O('choose', 'ro'), O('choose', 'ma', {key: 99}), O('go', 's8', {on: '另一种'})),
      step(A('l8', {to: 'd'}), A('pp', {item: 'y'}), A('on'), O('choose', 'ha', {key: 'v', hash: 8, item: 'z'}), O('choose', 'ro'), O('choose', 'ma', {key: 100}), O('go', 's8', {to: 'b'})),
      step(A('l8', {to: 'c'}), A('pp'), A('on'), O('choose', 'ro'), O('choose', 'ma', {key: 200}), O('go', 's8', {on: '下去'})),
      step(A('l8'), A('pp', {item: 'x'}), A('on'), O('choose', 'ro'), O('go', 's8', {to: 'f'})),
      step(O('break', 'l8'), A('pp', {item: 'z'}), A('on'), O('go', 's8', {on: '上来'}))];
  };
  const {p, errs, go, settle} = await open(page('kinds.html', change));
  const L = []; for (const i of [1, 2, 3, 4, 5]) { await go(i); L[i] = await settle(); if (process.env.SHOT) await p.screenshot({path: `${process.env.SHOT}/kinds-${i}.png`}); }
  check('loop: eight stations; ahead, back into the middle of a new round, one further, out', is(L.slice(1).map(l => [l.l8.at, l.l8.pale.join('')]), [['a', ''], ['d', 'bc'], ['c', 'ab'], ['d', 'ab'], [null, 'ab']]) && is(L.slice(1).map(l => l.l8.says[0]), ['第 1 圈', '第 1 圈', '第 2 圈', '第 2 圈', '已退出']) && L[1].l8.who === '当前', L.map(l => l.l8));
  check('pipeline: items and the marker side by side, then apart', L[2].pp.at.x === 'in.a' && L[2].pp.at.y === 'in.a' && L[2].pp.mark === 'in.a' && L[3].pp.mark === 'in.b' && L[4].pp.at.x === 'in.b' && L[4].pp.at.y === 'in.a' && L.slice(1).every(l => l.pp.fits), L.map(l => l.pp));
  check('onion: the marker goes in, round and out', is(L.slice(1).map(l => l.on.mark), ['in.a', 'in.b', 'in.c', 'out.b', 'out.a']), L.map(l => l.on.mark));
  check('dispatch by hash: the sum is written out, the branch follows from it', is([L[1], L[2]].map(l => [l.ha.looks, l.ha.on.join(), l.ha.bold.join()]), [['u → 7 % 4 = 3', 'd', '% 4 = 3'], ['v → 8 % 4 = 0', 'a', '% 4 = 0']]) && is(L[2].ha.at, {z: 'a'}) && is(L[5].ha.at, {}), L.map(l => l.ha));
  check('dispatch in turn: a, b, c, a, and it says who is next', is(L.slice(1, 5).map(l => l.ro.on.join()), ['a', 'b', 'c', 'a']) && is(L[4].ro.n, {a: '分到 2 个', b: '分到 1 个', c: '分到 1 个'}) && L[4].ro.looks.endsWith('下一个 B'), L.map(l => l.ro));
  check('dispatch by range: 99, 100, 200', is(L.slice(1, 4).map(l => l.ma.on.join()), ['a', 'b', 'c']) && is(L[1].ma.cond, ['0 ≤ 值 < 100', '100 ≤ 值 < 200', '都不是']), L.map(l => l.ma));
  check('state machine: two rows; of two ways the one that was named; to itself', L[1].s8.rows === 2 && is(L.slice(1).map(l => [l.s8.on.join(), l.s8.hot.join()]), [['b', '另一种'], ['b', '再来'], ['f', '下去'], ['f', '原地'], ['b', '上来']]) && !L[1].s8.wrong.length, L.map(l => l.s8));
  check('state machine: where the arcs run', is(L[1].s8.arcs, {'a>b 一': 'above', 'b>b 再来': 'above', 'b>a 退回': 'between', 'b>f 下去': 'between', 'f>b 上来': 'between', 'e>g 跳过': 'between', 'f>e 往左': 'below', 'a>b 另一种': 'above', 'f>f 原地': 'below'}), L[1].s8.arcs);
  check('nothing written over anything else', L.slice(1).every(l => ['l8', 'pp', 'on', 'ha', 'ro', 'ma', 's8'].every(i => l[i].tidy)), L.map(l => l && ['l8', 'pp', 'on', 'ha', 'ro', 'ma', 's8'].filter(i => !l[i].tidy)));
  // continue: on the way into the new round the rest of the old one is seen going pale
  await go(2); await p.waitForTimeout(300); await go(3); const seen = []; for (let i = 0; i < 12; i++) { await p.waitForTimeout(60); seen.push((await p.evaluate(read)).l8.pale.join('')); } await settle();
  check('loop: what is left of a round goes pale before the new one starts', seen.some(s => s.includes('efgh')), seen);
  const back = []; for (const i of [4, 3, 2, 1]) { await go(i); await p.waitForTimeout(900); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  check('kinds: stepping back gives the same pictures; no page errors', !back.length && !errs.length, [back, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
