// Copy, fanout and borrow on the page: where the copies are and that they look like copies, what the borrow lines join and what the count says, who
// got one of a broadcast. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_share.mjs     (fixture: tests/fixtures/zoom-toolbox-share.json, whose scene is scenes/toolbox-share.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-share.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-share-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };
const is = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// what the reader sees, read off the page: positions are measured on the screen, not taken from the state
const read = () => {
  const box = e => e.getBoundingClientRect(), mid = r => [r.left + r.width / 2, r.top + r.height / 2], holds = (r, [x, y], by = 0) => x > r.left - by && x < r.right + by && y > r.top - by && y < r.bottom + by;
  const at = (el, v) => { const q = el.getPointAtLength(v), m = el.getScreenCTM(); return [m.a * q.x + m.e, m.d * q.y + m.f]; };
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const ents = [...document.querySelectorAll('[data-ent]')].filter(e => e.querySelector('.box')).map(e => ({id: e.dataset.ent, r: box(e.querySelector('.box'))}));
  const items = [...document.querySelectorAll('.item')].map(g => { const [t] = g.querySelectorAll('text'), tag = g.querySelector('.tag'), r = box(g.querySelector('rect.b')), marks = [...g.querySelectorAll('.cpy,.bwn')];
    return {says: t.textContent, tag: tag.textContent, r, in: ents.filter(e => holds(e.r, mid(r))).map(e => e.id).join(), copy: g.querySelector('.cpy')?.textContent || '', lent: g.querySelector('.bwn')?.textContent || '', alone: !!g.querySelector('.bwn.mut'), fill: getComputedStyle(g.querySelector('rect.b')).fill,
      tidy: marks.every(m => !hit(box(m.querySelector('text')), box(t)) && box(m.querySelector('text')).left > box(m).left && box(m.querySelector('text')).right < box(m).right) && !(marks.length > 1 && hit(box(marks[0]), box(marks[1])))}; });
  const list = f => items.map(f).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
  const z = document.querySelector('.cam').getScreenCTM().a;
  // a borrow line: from the edge of an entity or an item to the edge of an item
  const lines = [...document.querySelectorAll('.borrow')].map(p => { const a = at(p, 0), b = at(p, p.getTotalLength()), S = getComputedStyle(p), near = q => items.find(i => holds(i.r, q, 2 * z))?.says, on = items.find(i => holds(i.r, b, 2 * z));
    return {id: p.dataset.id, from: near(a) || ents.filter(e => holds(e.r, a, 2 * z)).map(e => e.id).join(), to: on?.says, color: S.stroke, dash: S.strokeDasharray, end: !!p.getAttribute('marker-end'), alone: p.classList.contains('mut')}; });
  const wait = document.createElementNS('http://www.w3.org/2000/svg', 'path'); wait.setAttribute('class', 'await'); document.querySelector('.cam').append(wait); const W = getComputedStyle(wait), looks = [W.stroke, W.strokeDasharray]; wait.remove();
  const out = {items: list(i => [i.says, i.in, i.tag]), copies: list(i => [i.says, i.in]).filter(([s, e]) => items.some(i => i.says === s && i.in === e && i.copy === '副本')), originals: items.filter(i => !i.copy).map(i => i.says).sort(), lent: Object.fromEntries(items.filter(i => i.lent).map(i => [i.says, i.lent])), alone: items.filter(i => i.alone).map(i => i.says),
    lines, looks, tidy: items.filter(i => !i.tidy).map(i => i.says), fills: Object.fromEntries(items.map(i => [i.says + '@' + i.in, i.fill])), subs: [...document.querySelectorAll('.wire:not(.hid)')].length, wide: document.documentElement.scrollWidth <= innerWidth};
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  out.picture = JSON.stringify([[...document.querySelectorAll('[data-ent]')].map(e => norm(e.outerHTML)), [...document.querySelectorAll('.item,.ptr,.borrow,.await')].map(g => norm(g.outerHTML)).sort(), [...document.querySelectorAll('.wire')].map(w => w.getAttribute('class')), document.querySelectorAll('.wire.hot').length]);
  return out;
};

const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
const open = async (url, mobile) => {
  const p = await b.newPage(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1400, height: 860}});
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(url); await p.waitForTimeout(800);
  const go = n => p.evaluate(i => { __zoom.goStep(i) }, n - 1);
  const settle = async () => { for (let i = 0; i < 200; i++) { if (!(await p.evaluate(() => __zoom.busy()))) break; await p.waitForTimeout(60); } await p.waitForTimeout(1300); return p.evaluate(read); };
  return {p, errs, go, settle};
};
const ends = s => s.lines.map(l => l.from + ' → ' + l.to).sort();

const html = page('share.html');
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '', {p, errs, go, settle} = await open(html, mobile);
  const N = await p.evaluate(() => __zoom.steps().length), S = [];
  for (let i = 1; i <= N; i++) { await go(i); S[i] = await settle(); }
  const all = f => S.slice(1).map(f);

  check(tag + 'borrow: M stays with its producer all the while, one of it', S.slice(1, 8).every(s => s.items.length === 1 && s.items[0][0] === 'M' && s.items[0][1] === 'prod'), all(s => s.items));
  check(tag + 'borrow: a line from everybody who borrows to M', is(S.slice(1, 9).map(ends), [[], ['r1 → M'], ['r1 → M', 'r2 → M'], ['r2 → M'], ['r2 → M'], [], ['r1 → M'], []]), all(ends));
  check(tag + 'borrow: the count goes up and down, and away with the last', is(S.slice(1, 9).map(s => s.lent.M || ''), ['', '×1', '×2', '×1', '×1', '', '×1 独占', '']), all(s => s.lent));
  check(tag + 'borrow: an exclusive one looks different, line and count', !S[3].lines.some(l => l.alone) && !S[3].alone.length && S[7].lines[0].alone && is(S[7].alone, ['M']) && S[7].lines[0].color !== S[2].lines[0].color, [S[3].lines, S[7].lines]);
  check(tag + 'borrow: a solid line with a dot at its end, unlike the dashed one of who waits', [2, 3, 7].every(i => S[i].lines.every(l => l.dash === 'none' && l.end && l.color !== S[i].looks[0])) && S[2].looks[1] !== 'none', [S[2].lines, S[2].looks]);
  check(tag + 'copy: the original stays, the copy is marked as one and looks the same', is(S[8].items, [['M', 'prod', '已校对'], ['M′', 'far', '已校对']]) && is(S[8].copies, [['M′', 'far']]) && is(S[8].originals, ['M']) && S[8].fills['M@prod'] === S[8].fills['M′@far'], S[8]);
  check(tag + 'copy: changing the copy leaves the original as it was', is(S[9].items, [['M', 'prod', '已校对'], ['M′', 'far', '已翻译']]), S[9].items);
  check(tag + 'fanout: one for each of the three, all marked, none left in the topic', is(S[10].items[0], ['M', 'topic', '已校对']) && is(S[11].items, [['M', 'mail', '已校对'], ['M', 'push', '已校对'], ['M', 'search', '已校对'], ['M′', 'far', '已翻译']]) && S[11].copies.length === 4 && !S[11].originals.length, S[11]);
  check(tag + 'fanout: after one has unsubscribed only two get N', is(S[14].items, [['M′', 'far', '已翻译'], ['N', 'mail', ''], ['N', 'push', '']]) && S[14].copies.length === 3 && S[12].subs === S[11].subs - 1, S[14]);
  check(tag + 'fanout: nobody listens: K is gone, nobody has it', is(S[16].items, [['M′', 'far', '已翻译']]) && S[15].subs === 2, S[16]);
  check(tag + 'the marks stand clear of the names and of each other; nothing too wide', S.slice(1).every(s => !s.tidy.length && s.wide), all(s => [s.tidy, s.wide]));

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(900); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[2, 200, 1], [4, 200, 3], [6, 300, 5], [7, 300, 6], [7, 1300, 6], [8, 300, 7], [8, 1300, 7], [11, 150, 10], [11, 600, 10], [12, 300, 11], [14, 500, 13], [16, 2300, 15], [16, 2900, 15]]) {   // cut an animation short, then go back
    await go(Math.max(1, i - 1)); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1300); if ((await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);

  if (!mobile) {
    // on the way: every frame of a step, where the items are (in the coordinates of the scene) and what the notes say
    const film = async (i, ms) => { await go(i - 1); await settle(); return p.evaluate(([i, ms]) => new Promise(done => { const F = [], t0 = performance.now(), look = () => { F.push({busy: __zoom.busy(), items: [...document.querySelectorAll('.item[transform]')].map(g => { const [x, y] = g.getAttribute('transform').match(/-?[\d.]+/g).map(Number); return {copy: !!g.querySelector('.cpy'), o: +g.getAttribute('opacity'), x, y}; }), hot: document.querySelectorAll('.wire.hot').length, note: document.querySelector('.casn')?.textContent || ''}); performance.now() - t0 < ms ? requestAnimationFrame(look) : done(F); }; __zoom.goStep(i); look(); }), [i - 1, ms]); };
    const sc = await p.evaluate(() => __zoom.cur().scene.ents.map(e => ({id: e.id, x: e.x, y: e.y, w: e.w, h: e.h}))), ent = id => sc.find(e => e.id === id), hand = id => { const e = ent(id); return [e.x + e.w / 2, e.y + e.h - 45]; }, far = (q, [x, y]) => Math.hypot(q.x - x, q.y - y);
    { const F = await film(8, 2600), C = F.flatMap(f => f.items.filter(q => q.copy)); check('copy: it starts lying on its original, fully there, travels along the wire, and arrives', far(C[0], hand('prod')) < 4 && C.every(q => q.o === 1) && F.some(f => f.hot === 1) && far(C.at(-1), hand('far')) < 1 && new Set(C.map(q => Math.round(q.y))).size > 8, [C[0], C.at(-1)]); }
    { const F = await film(11, 1800), G = F.filter(f => f.items.filter(q => q.copy).length === 4), kids = G[0].items.filter(q => q.copy && q.x > 400); check('fanout: all three start at once from where the original is, each along its own wire', kids.length === 3 && kids.every(q => far(q, [kids[0].x, kids[0].y]) < 8 && q.x > ent('topic').x && q.x < ent('topic').x + ent('topic').w) && Math.max(...F.map(f => f.hot)) === 3, kids); }
    { const F = await film(16, 3600); check('fanout to nobody: it fades where it is, and a note says why; then the note goes', F.some(f => f.note === '没人订阅') && !(await settle()).picture.includes('没人订阅') && F.every(f => f.items.filter(q => q.copy).length === 1), [...new Set(F.map(f => f.note))]); await p.waitForTimeout(1500); check('… and is gone', await p.evaluate(() => !document.querySelector('.casn'))); }
  }
  await p.close();
}

// what the demo has no use for: an item that borrows, one that is borrowed and a copy at once, one that goes and gives back, a kept original, a stack and a queue that subscribe, a request with progress, a future
{
  const O = (op, item, k = {}) => ({op, item, ...k}), E = (id, type, x, y, w, h, k) => ({id, type, title: id, x, y, w, h, ...k}), wire = (id, a, b, k) => ({id, a: [a, 'r'], b: [b, 'l'], kind: 'data', ...k});
  const change = sc => {
    sc.entities = [E('src', 'external', 0, 0, 420, 135), E('one', 'queue', 560, 40, 210, 46), E('two', 'stack', 860, 40, 170, 140), E('th', 'thread', 0, 260, 200, 135), E('late', 'external', 560, 260, 170, 120)];
    sc.wires = [wire('a', 'src', 'one'), wire('b', 'src', 'two'), wire('c', 'src', 'late', {hidden: true})]; sc.items = {R: {label: 'R', color: 'c2', kind: 'req'}, x: {label: 'x', color: 'c1'}, F: {label: 'F', color: 'c3', kind: 'future'}};
    sc.setup = [O('spawn', 'R', {at: ['src']}), O('spawn', 'x', {at: ['src']}), O('spawn', 'F', {at: ['th']}), O('set', 'R', {set: {done: 30, total: 100, tag: 'v1'}})];
    const step = (...ops) => ({text: 't', focus: sc.entities.map(e => e.id), beats: [ops]});
    sc.steps = [step(O('borrow', 'R', {who: 'x'}), O('borrow', 'R', {who: 'th'})), step(O('fanout', 'R', {keep: true}), O('resolve', 'F', {v: '7'})), step(O('gone', 'x'), O('borrow', 'R@one', {who: 'th', mut: true}), O('set', 'R', {set: {done: 80}})), step(O('copy', 'F', {as: 'F2', to: ['late']}), O('unborrow', 'R', {who: 'th'}))];
  };
  const {p, errs, go, settle} = await open(page('kinds.html', change));
  const L = []; for (const i of [1, 2, 3, 4]) { await go(i); L[i] = await settle(); if (process.env.SHOT) await p.screenshot({path: `${process.env.SHOT}/kinds-${i}.png`}); }
  check('an item borrows like anybody else', is(ends(L[1]), ['th → R', 'x → R']) && L[1].lent.R === '×2', L[1].lines);
  check('kept: the original stays, still borrowed; the copies are not', is(L[2].items.filter(([s]) => s === 'R').map(([, e]) => e), ['one', 'src', 'two']) && L[2].copies.length === 2 && is(ends(L[2]), ['th → R', 'x → R']), L[2]);
  check('the borrower goes, and its line with it; the copy can be borrowed on its own', L[3].lines.length === 2 && L[3].alone.length === 1 && !L[3].lines.some(l => l.id === 'R&x'), L[3]);
  { const pg = await p.evaluate(() => [...document.querySelectorAll('.item')].filter(g => g.querySelector('.pg')).map(g => [g.querySelector('.pg').textContent, !!g.querySelector('.cpy')])); check('a request: the copies keep the progress of the moment they were made', is(pg.sort(), [['30 / 100', true], ['30 / 100', true], ['80 / 100', false]]), pg); }
  check('a future with a value: the copy has it too', is(L[4].items.filter(([s]) => s.startsWith('F')), [['F = 7', 'late', ''], ['F = 7', 'th', '']]) && L[4].copies.some(([s, e]) => s === 'F = 7' && e === 'late'), L[4].items);
  check('the marks stand clear of the names and of each other', L.slice(1).every(l => !l.tidy.length), L.map(l => l?.tidy));
  const back = []; for (const i of [3, 2, 1]) { await go(i); await p.waitForTimeout(900); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  check('kinds: stepping back gives the same pictures; no page errors', !back.length && !errs.length, [back, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
