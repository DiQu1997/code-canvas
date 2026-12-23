// Tensor, distribution, ruler with marks and graph on the page. Whether shapes fit, which mark a value goes to, which bar is picked and what comes after
// what is worked out by the replay; this reads it back off the picture. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_math.mjs     (fixture: tests/fixtures/zoom-toolbox-math.json, whose scene is scenes/toolbox-math.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-math.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-math-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
const html = page('math.html');
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };

// what the reader sees, read off the page: positions are measured on the screen, not taken from the state
const read = () => {
  const box = e => e.getBoundingClientRect(), mid = r => [r.left + r.width / 2, r.top + r.height / 2], holds = (r, [x, y], by = 0) => x > r.left + by && x < r.right - by && y > r.top + by && y < r.bottom - by;
  const at = (el, x, y) => { const m = el.getScreenCTM(); return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]; }, texts = (e, s) => [...e.querySelectorAll(s)].map(t => t.textContent).filter(Boolean);
  const clash = L => L.some((a, i) => L.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
  const inside = (e, s) => { const B = box(e.querySelector('.box')); return [...e.querySelectorAll(s)].filter(t => t.textContent && !t.closest('.badge')).every(t => { const r = box(t); return r.left > B.left - 1 && r.right < B.right + 1 && r.top > B.top - 1 && r.bottom < B.bottom + 1; }); };
  const tensor = e => { const C = [...e.querySelectorAll('.tcell[data-i]')].map(r => ({i: r.dataset.i, r: box(r), t: r.nextElementSibling?.matches('.tval') ? r.nextElementSibling : null})), V = C.filter(c => c.t && c.t.textContent), B = box(e.querySelector('.box'));
    return {n: C.length, vals: Object.fromEntries(V.map(c => [c.i, c.t.textContent])), shape: e.querySelector('.tshape').textContent, dims: texts(e, '.tdim'), gaps: e.querySelectorAll('.tcell.gap').length, fits: V.every(c => holds(c.r, mid(box(c.t))) && box(c.t).left > c.r.left - 1 && box(c.t).right < c.r.right + 1) && C.every(c => c.r.right < B.right && c.r.bottom < B.bottom && c.r.top > B.top),
      side: Object.fromEntries([...e.querySelectorAll('.tdim')].map(t => { const [x, y] = mid(box(t)), F = C.filter(c => c.t).map(c => c.r); return [t.textContent, x < Math.min(...F.map(r => r.left)) ? 'left' : y < Math.min(...F.map(r => r.top)) ? 'top' : '?']; })),
      slices: Object.fromEntries([...e.querySelectorAll('.tsl')].map(g => [g.dataset.id, C.filter(c => c.t && holds(box(g.querySelector('path')), mid(c.r))).map(c => c.i).join(' ')])), framed: Object.fromEntries([...e.querySelectorAll('.tsl')].map(g => [g.dataset.id, g.dataset.slice])), said: texts(e, '.tcap')}; };
  const dist = e => { const B = [...e.querySelectorAll('.dbar')].map(g => ({id: g.dataset.id, v: g.querySelector('.dval').textContent, l: g.querySelector('.dlab').textContent, r: box(g.querySelector('rect')), cut: g.classList.contains('cut'), got: g.classList.contains('got')})), S = [...e.querySelectorAll('.useg')].map(g => ({id: g.dataset.id, r: box(g.querySelector('rect'))})), M = e.querySelector('.umk');
    const on = M.getAttribute('opacity') === '1', x = on ? at(M, 0, 0)[0] + .2 : 0;
    return {ids: B.map(b => b.id), v: B.map(b => b.v), h: B.map(b => b.r.height), w: B.map(b => b.r.width), below: B.filter(b => b.r.top + b.r.height / 2 > Math.min(...B.map(q => q.r.bottom)) + 1).map(b => b.id), cut: B.filter(b => b.cut).map(b => b.id), got: B.filter(b => b.got).map(b => b.id), unit: e.querySelector('.cnt').textContent, band: S.map(s => s.id), share: S.map(s => s.r.width / S.reduce((a, q) => a + q.r.width, 0)),
      u: on ? S.filter(s => x >= s.r.left && x < s.r.right).map(s => s.id).join() : null, ut: M.textContent, inside: inside(e, 'text'), clash: clash(texts(e, '.dval').map((_, i) => box(e.querySelectorAll('.dval')[i])))}; };
  const buckets = e => { const T = [...e.querySelectorAll('.btick')].map(g => ({m: +g.dataset.mark, x: mid(box(g.querySelector('path')))[0], got: g.classList.contains('got')})), P = [...e.querySelectorAll('.bdrop')];
    return {drops: Object.fromEntries(P.map(g => { const x = mid(box(g.querySelector('circle')))[0], L = T.filter(t => t.x < x - .5), arc = g.querySelector('.barc'), d = arc.getAttribute('d'), end = d && at(arc, +d.match(/ (-?[\d.]+) (-?[\d.]+)m/)[1], 0)[0], hit = T.find(t => Math.abs(t.x - x) < .5);
      return [g.dataset.id, {on: hit ? hit.m : [L.length ? L[L.length - 1].m : null, T[L.length]?.m ?? null], to: d ? T.find(t => Math.abs(t.x - end) < 1).m : null, say: g.querySelector('.bsay').textContent, label: g.querySelector('text').textContent, no: g.classList.contains('no')}]; })), got: T.filter(t => t.got).map(t => t.m), marks: T.map(t => t.m), inside: inside(e, 'text'), clash: clash([...e.querySelectorAll('.bdrop text')].map(box))}; };
  const graph = e => { const N = [...e.querySelectorAll('.gnode')].map(g => ({id: g.dataset.id, r: box(g.querySelector('.gbox')), n: g.querySelector('.n1+text')?.textContent, o: g.querySelector('.n2+text')?.textContent, been: g.classList.contains('been'), loop: g.classList.contains('loop'), fill: g.querySelector('.gbox').style.fill, tag: g.querySelector('.tntag')?.textContent || ''})), G = [...e.querySelectorAll('.gedge')], B = box(e.querySelector('.box'));
    const through = []; for (const g of G) { const p = g.querySelector('path'), L = p.getTotalLength(), [a, b] = g.dataset.edge.split('>'); for (let v = 0; v <= L; v += 2) { const q = p.getPointAtLength(v), z = at(p, q.x, q.y); for (const n of N) if (holds(n.r, z, n.id === a || n.id === b ? 3 : -1)) through.push(g.dataset.edge + ' through ' + n.id); if (!holds(B, z)) through.push(g.dataset.edge + ' leaves the box'); } }
    const ends = G.filter(g => { const p = g.querySelector('path'), d = p.getAttribute('d'), [a, b] = g.dataset.edge.split('>').map(i => N.find(n => n.id === i).r), s = p.getPointAtLength(0), m = d.match(/L(-?[\d.]+) (-?[\d.]+)L[^L]*$/), z = at(p, +m[1], +m[2]), y = at(p, s.x, s.y), near = (r, [x, y]) => x > r.left - 4 && x < r.right + 4 && y > r.top - 4 && y < r.bottom + 4; return !near(a, y) || !near(b, z); }).map(g => g.dataset.edge);
    return {ids: N.map(n => n.id), at: Object.fromEntries(N.map(n => [n.id, mid(n.r).map(Math.round)])), edges: G.map(g => g.dataset.edge).sort(), back: G.filter(g => g.classList.contains('back')).map(g => g.dataset.edge), loop: [N.filter(n => n.loop).map(n => n.id).sort().join(), G.filter(g => g.classList.contains('loop')).map(g => g.dataset.edge).sort().join()], visited: Object.fromEntries(N.filter(n => n.been).map(n => [n.id, n.n])), order: Object.fromEntries(N.filter(n => n.o).map(n => [n.id, n.o])),
      fills: Object.fromEntries(N.map(n => [n.id, n.fill])), tags: N.map(n => n.tag).filter(Boolean), through: [...new Set(through)], ends, clash: clash(N.map(n => n.r)), out: N.some(n => n.r.left < B.left || n.r.right > B.right || n.r.top < B.top || n.r.bottom > B.bottom), note: e.querySelector('.fnd')?.textContent || '', legend: texts(e, '.gleg')}; };
  const out = {ptrs: {}, hold: {}}, sc = __zoom.scene();
  for (const e of document.querySelectorAll('[data-ent]')) { const s = sc.entities.find(q => q.id === e.dataset.ent), f = {tensor, dist, buckets, graph}[s.type]; if (f) out[s.id] = f(e); }
  const spots = [...document.querySelectorAll('.tcell[data-i],.gnode .gbox')], near = q => spots.filter(r => { const b = box(r); return q[0] > b.left - 4 && q[0] < b.right + 4 && q[1] > b.top - 4 && q[1] < b.bottom + 4; }).map(r => r.dataset.i || r.parentNode.dataset.id);
  for (const g of document.querySelectorAll('.ptr')) { const p = g.querySelector('path'); out.ptrs[g.dataset.id] = [0, p.getTotalLength()].map(v => { const q = p.getPointAtLength(v); return near(at(p, q.x, q.y)); }); }
  for (const g of document.querySelectorAll('.item')) { const c = mid(box(g.querySelector('rect'))); out.hold[g.querySelector('text').textContent] = [...document.querySelectorAll('.gnode')].filter(n => { const b = box(n.querySelector('.gbox')); return Math.abs(c[1] - b.top) < 8 && c[0] > b.left && c[0] < b.right + 12; }).map(n => n.dataset.id).join(); }
  // everything that is drawn, except effects that are on their way out; order inside a group carries no meaning
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  const bits = [...document.querySelectorAll('[data-ent]')].map(e => { const c = e.cloneNode(true), sel = '[data-id]', P = [...c.querySelectorAll(sel)].map(p => norm(p.outerHTML)).sort(); c.querySelectorAll(sel).forEach(p => p.remove()); return norm(c.outerHTML) + P.join(); });
  out.picture = JSON.stringify([bits, [...document.querySelectorAll('.item,.ptr')].map(g => norm(g.outerHTML)).sort(), document.querySelectorAll('.wire.hot,.lookup,.ghost').length]);
  return out;
};

const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
const open = async (url, mobile) => {
  const p = await b.newPage(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1400, height: 860}});
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(url); await p.waitForTimeout(800); const src = readFileSync(fileURLToPath(url), 'utf8'), data = JSON.parse(src.match(/^const DATA=(.*);$/m)[1]); await p.evaluate(s => { __zoom.scene = () => s }, data.scene);
  const go = n => p.evaluate(i => { __zoom.goStep(i) }, n - 1);
  const settle = async () => { for (let i = 0; i < 200; i++) { if (!(await p.evaluate(() => __zoom.busy()))) break; await p.waitForTimeout(60); } await p.waitForTimeout(1500); return p.evaluate(read); };   // the last glow and the camera are done within this
  return {p, errs, go, settle};
};
const is = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const row = (t, i) => Object.entries(t.vals).filter(([k]) => k.startsWith(i + ',')).map(([, v]) => v).join(' '), list = t => Object.values(t.vals).join(' ');
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '', {p, errs, go, settle} = await open(html, mobile);
  const N = await p.evaluate(() => __zoom.steps().length), S = [];
  for (let i = 1; i <= N; i++) { await go(i); S[i] = await settle(); }
  const each = (f, steps) => steps.map(i => f(S[i])), all = f => S.slice(1).map(f), T = ['emb', 'x', 'w', 'b', 'one', 'logits', 'a'];

  check(tag + 'tensor: how many cells, and the shape written on it', is(T.map(i => [S[1][i].n, S[1][i].shape]), [[24, '6 × 4'], [16, '4 × 4'], [24, '4 × 6'], [6, '6'], [4, '4'], [24, '4 × 6'], [6, '6']]), T.map(i => [S[1][i].n, S[1][i].shape]));
  check(tag + 'tensor: every dimension named with its size, rows on the left, columns on top', is(S[1].emb.side, {'维 4': 'top', '词 6': 'left'}) && is(S[1].logits.side, {'词 6': 'top', '条 4': 'left'}) && is(S[1].b.side, {'词 6': 'top'}), [S[1].emb.side, S[1].logits.side, S[1].b.side]);
  check(tag + 'tensor: every number stays inside its cell, every cell inside the box', S.slice(1).every(s => T.every(i => s[i].fits)), all(s => T.filter(i => !s[i].fits)));
  check(tag + 'take: the row of the table arrives, another one each time', is(each(s => list(s.one), [2, 3, 4, 5]), ['', '1 0.5 0 1', '0.3 0.7 0.5 0.1', '0.2 0.4 0.9 0.3']) && [[3, 4], [4, 3], [5, 5]].every(([s, r]) => list(S[s].one) === row(S[s].emb, r)), all(s => list(s.one)));
  check(tag + 'put: the input fills row by row', is(each(s => Object.keys(s.x.vals).length, [2, 3, 4, 5, 6]), [0, 4, 8, 12, 16]) && row(S[6].x, 0) === '1 0.5 0 1' && row(S[6].x, 3) === '0 0 0 0', all(s => s.x.vals));
  check(tag + 'matmul: empty before, full after', !list(S[6].logits) && row(S[7].logits, 0) === '0.5 2.6 2.3 1.8 0.5 0.6' && row(S[7].logits, 3) === '0 0 0 0 0 0', [S[6].logits, S[7].logits]);
  check(tag + 'slice: one row and one column are framed, exactly these cells', S[8].x.slices.r === '0,0 0,1 0,2 0,3' && S[8].w.slices.c === '0,1 1,1 2,1 3,1' && is(S[7].x.slices, {}) && is(S[9].x.slices, {}), [S[8].x.slices, S[8].w.slices]);
  check(tag + 'add: the one row is added to every row', row(S[9].logits, 0) === '0.8 3 2.6 2 0.6 0.6' && row(S[9].logits, 3) === list(S[9].b), S[9].logits);
  check(tag + 'slice: what it stands for is written below it', S[10].logits.slices.a === '0,0 0,1 0,2 0,3 0,4 0,5' && is(S[10].logits.said, ['请求 A']) && !S[9].logits.said.length, S[10].logits);
  check(tag + 'take: a row of the scores', !list(S[10].a) && list(S[11].a) === row(S[11].logits, 0), S[11].a);
  check(tag + 'dist: six bars that say what the tensor says', S[12].next.ids.length === 6 && S[12].next.v.join(' ') === list(S[12].a) && S[12].next.unit === '分数（分）', S[12].next);
  const prop = (s, m) => s.next.h.every((h, i) => Math.abs(h / Math.max(...s.next.h) - m[i] / Math.max(...m)) < .03);
  check(tag + 'dist: as high as their numbers', prop(S[12], [.8, 3, 2.6, 2, .6, .6]) && prop(S[16], [.761, 63.1, 28.4, 8.54, .51, .51]), [S[12].next.h, S[16].next.h]);
  check(tag + 'dist: divided by 0.5, everything is twice as high', S[13].next.v.join(' ') === '1.6 6 5.2 4 1.2 1.2' && Math.abs(S[13].next.h[1] / S[13].next.w[1] / (S[12].next.h[1] / S[12].next.w[1]) - 2) < .05, [S[12].next, S[13].next]);
  check(tag + 'dist: after softmax they are percentages, and add up', S[14].next.v.every(v => v.endsWith('%')) && Math.abs(S[14].next.v.reduce((a, v) => a + parseFloat(v), 0) - 100) < .2 && S[14].next.unit === '概率 %' && S[13].next.v.every(v => !v.includes('%')), S[14].next);
  check(tag + 'dist: cut leaves three, the others are grey and off the band', is(S[15].next.cut, ['the', 'is', 'big']) && is(S[15].next.band, ['paris', 'rome', 'city']) && !S[14].next.cut.length && S[14].next.band.length === 6, S[15].next);
  check(tag + 'dist: on the band everyone has its share', S[15].next.share.every((v, i) => Math.abs(v - [.631, .284, .0854][i]) < .01), S[15].next.share);
  check(tag + 'dist: u stands in the part of Rome, and Rome is picked', S[16].next.u === 'rome' && S[16].next.ut === 'u = 0.7' && is(S[16].next.got, ['rome']) && !S[15].next.got.length && S[15].next.u === null, S[16].next);
  check(tag + 'dist: nothing written on anything else or outside', S.slice(1).every(s => s.next.inside && !s.next.clash), all(s => s.next));
  check(tag + 'buckets: 3 stands between 2 and 4, goes to 4, pads 1', is(S[1].sizes.drops, {b1: {on: [2, 4], to: 4, say: '补 1 条', label: '这一批 3 条', no: false}}) && is(S[1].sizes.got, [4]), S[1].sizes);
  check(tag + 'buckets: later 5 goes to 8, pads 3; the first one is gone', is(S[18].sizes.drops, {b2: {on: [4, 8], to: 8, say: '补 3 条', label: '下一批 5 条', no: false}}) && is(S[18].sizes.got, [8]) && S[18].sizes.inside, S[18].sizes);
  check(tag + 'graph: four nodes, three edges, side by side in the order of the arrows', S[1].plan.ids.length === 4 && is(S[1].plan.edges, ['bias>pick', 'emb>mul', 'mul>bias']) && is(Object.entries(S[1].plan.at).sort((a, b) => a[1][0] - b[1][0]).map(q => q[0]), ['emb', 'mul', 'bias', 'pick']), S[1].plan);
  check(tag + 'graph: sort writes 1 to 4, not in the order declared', is(S[1].plan.order, {}) && is(S[2].plan.order, {pick: '4', bias: '3', mul: '2', emb: '1'}), S[2].plan.order);
  check(tag + 'graph: visited one after the other', is(each(s => Object.keys(s.plan.visited).length, [2, 3, 6, 7, 9, 12, 13]), [0, 1, 1, 2, 3, 3, 4]) && is(S[13].plan.visited, {pick: '4', bias: '3', mul: '2', emb: '1'}), all(s => s.plan.visited));
  check(tag + 'graph: arrows from node to node, through none', S.slice(1).every(s => !s.plan.through.length && !s.plan.ends.length && !s.plan.clash && !s.plan.out), S[2].plan);

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[1, 1300, 1], [2, 900, 1], [3, 300, 2], [3, 1400, 2], [3, 2300, 1], [6, 400, 5], [7, 1200, 6], [7, 1900, 6], [8, 500, 7], [9, 1300, 8], [10, 300, 9], [11, 700, 10], [12, 500, 11], [13, 1200, 12], [14, 300, 13], [15, 300, 14], [16, 300, 15], [16, 800, 14], [18, 300, 17], [18, 1300, 16]]) {   // cut an animation short, then go back
    await go(Math.max(1, i - 1)); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1600 + (i === back ? 2500 : 0)); if ((await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);
  await p.close();
}

// what the demo has no use for: three dimensions, long sides, split / concat / reshape, many bars, below zero, top-p, the highest one, falling down to a mark,
// no mark at all, too much padding, cycles, walking backwards, marks, edges that pass a layer, nodes that come and go
{
  const O = (op, ent, k = {}) => ({op, ent, ...k}), E = (id, type, x, y, w, h, k) => ({id, type, title: id, x, y, w, h, ...k}), node = (...L) => L.map(i => ({id: i, label: i}));
  const change = sc => {
    sc.entities = [E('t', 'thread', 0, 0, 150, 135), E('cube', 'tensor', 180, 0, 220, 190, {shape: [5, 3, 4], dims: ['头', '行', '列'], values: [...Array(5).keys()].map(l => [0, 1, 2].map(r => [0, 1, 2, 3].map(c => l * 100 + r * 10 + c)))}), E('flat', 'tensor', 430, 0, 180, 150, {shape: [3, 4]}), E('big', 'tensor', 640, 0, 300, 250, {shape: [32000, 768], dims: ['词表', '维']}),
      E('m', 'tensor', 970, 0, 260, 160, {shape: [2, 6], dims: ['甲', '乙'], values: [[1, -2, 3, 0.12345, 1234.5, 6], [7, 8, 9, 10, 11, 0.1]], heat: true}), E('m1', 'tensor', 970, 190, 120, 110, {shape: [2, 2]}), E('m2', 'tensor', 1110, 190, 160, 110, {shape: [2, 4]}), E('back', 'tensor', 970, 330, 280, 140, {shape: [2, 6]}),
      E('many', 'dist', 0, 280, 280, 260, {items: [...Array(10).keys()].map(i => ({id: 'k' + i, label: '词 ' + i, v: [1, -2, 4, 0, 3, -1, 2, 5, -3, 1][i]}))}), E('tie', 'dist', 310, 280, 220, 240, {items: ['a', 'b', 'c', 'd'].map(i => ({id: i, label: i, v: 1}))}), E('neg', 'dist', 560, 280, 220, 190, {items: [{id: 'p', label: 'p', v: 2}, {id: 'q', label: 'q', v: -1}]}),
      E('down', 'buckets', 0, 570, 330, 190, {marks: [8, 16, 32, 64], mode: 'down', unit: 'KB'}), E('up', 'buckets', 360, 570, 420, 250, {marks: [1, 4, 16], maxRatio: 2, unit: '条'}),
      E('wait', 'graph', 810, 500, 260, 330, {dir: 'TB', cyclic: true, nodes: node('T1', 'T2', 'T3', 'T4'), edges: [['T1', 'T2'], ['T2', 'T3'], ['T1', 'T3']]}), E('grad', 'graph', 1100, 500, 420, 230, {order: 'reverse', nodes: node('x', 'w', 'mul', 'add', 'loss'), edges: [['x', 'mul'], ['w', 'mul'], ['mul', 'add'], ['x', 'add'], ['w', 'loss'], ['add', 'loss']]}), E('gc', 'graph', 0, 850, 420, 230, {nodes: node('root', 'a', 'b', 'c', 'd'), edges: [['root', 'a'], ['a', 'b'], ['c', 'd']]})];
    sc.items = {it: {label: 'it', color: 'c3'}}; sc.wires = []; sc.setup = [{op: 'spawn', item: 'it', at: ['t']}];
    const f = sc.entities.map(e => e.id), step = (...beats) => ({text: 't', focus: f, beats}), visit = id => O('visit', 'grad', {id});
    sc.steps = [
      step([O('take', 'cube', {dim: 0, index: 2, into: 'flat'}), O('slice', 'cube', {id: 'l', dim: 0, from: 0, to: 0, color: 'c5', label: '第 0 个头'}), O('slice', 'big', {id: 's', dim: 0, from: 500, to: 500}), O('put', 'big', {at: [31999, 767], v: 0.5}), O('split', 'm', {dim: 1, into: ['m1', 'm2']}), O('scale', 'many', {div: 2}), O('softmax', 'tie'), O('pick', 'neg', {how: 'max', expect: 'p'}),
        O('land', 'down', {id: 'd1', v: 30, expect: 16}), O('land', 'up', {id: 'u1', v: 17, expect: null}), O('find', 'wait', {cycle: true, expect: false}), O('sort', 'grad'), visit('loss'), O('mark', 'gc', {ids: ['root', 'a', 'b'], color: 'c6', label: '还活着'})]),
      step([O('slice', 'cube', {id: 'l', from: 4, to: 4}), O('slice', 'cube', {id: 'r', dim: 1, from: 1, to: 2, color: 'c2', label: '两行'}), O('concat', 'back', {dim: 1, from: ['m1', 'm2']}), O('cut', 'many', {top: 4}), O('cut', 'tie', {p: .5}), O('land', 'down', {id: 'd2', v: 5, expect: null}), O('land', 'up', {id: 'u2', v: 1.5, expect: null}), O('edge', 'wait', {from: 'T3', to: 'T1', label: '等'}), visit('add'), O('mark', 'gc', {ids: ['c', 'd'], color: 'c5', label: '回收'}), O('mark', 'gc', {ids: ['b'], color: 'c2'})]),
      step([O('reshape', 'back', {shape: [3, 4]}), O('softmax', 'many'), O('pick', 'tie', {u: .5, expect: 'b'}), O('land', 'down', {id: 'd3', v: 64, expect: 64}), O('land', 'up', {id: 'u3', v: 4, expect: 4}), O('find', 'wait', {cycle: true, expect: true}), visit('mul'), O('edge', 'gc', {from: 'c', to: 'd', off: true}), {op: 'move', item: 'it', to: ['gc', 'b']}, {op: 'point', id: 'p1', from: ['m', [1, 5]], to: ['back', [2, 3]]}, {op: 'point', id: 'p2', from: ['flat', [0, 0]], to: ['wait', 'T1']}]),
      step([O('clear', 'flat', {at: [0, 0]}), O('slice', 'cube', {id: 'r', off: true}), O('remove', 'down', {id: 'd1'}), O('unnode', 'gc', {id: 'c'}), O('node', 'gc', {id: 'e', label: '新的', note: '刚分配'}), O('edge', 'gc', {from: 'a', to: 'e'}), O('node', 'gc', {id: 'd', set: {tag: 'ref 0', color: 'c5'}}), O('node', 'wait', {id: 'T4', set: {label: '第四个'}}), visit('x'), {op: 'lookup', path: [['flat', [1, 1]], ['wait', 'T2'], ['cube', [4, 1, 1]]]}, {op: 'point', id: 'p1', off: true}, O('pick', 'many', {how: 'max', expect: 'k7'})]),
      step([O('find', 'wait', {off: true}), O('edge', 'wait', {from: 'T4', to: 'T4'}), O('edge', 'wait', {from: 'T2', to: 'T1'}), O('mark', 'gc', {off: true}), O('mark', 'grad', {off: true})])];
  };
  const {p, errs, go, settle} = await open(page('kinds.html', change));
  const L = []; for (const i of [1, 2, 3, 4, 5]) { await go(i); L[i] = await settle(); if (process.env.SHOT) { await p.addStyleTag({content: '.ov,.infoT{opacity:0}'}); await p.screenshot({path: `${process.env.SHOT}/kinds-${i}.png`}); } }
  check('tensor: three dimensions: three layers one behind the other, the first in front with its numbers, how many there are', L[1].cube.n === 24 && L[1].cube.gaps === 12 && Object.keys(L[1].cube.vals).every(k => k.startsWith('0,')) && is(L[1].cube.dims, ['列 4', '头 × 5', '行 3']) && L[1].cube.shape === '5 × 3 × 4', L[1].cube);
  check('take: layer 2 of three dimensions, a layer that is not even drawn', list(L[1].flat) === '200 201 202 203 210 211 212 213 220 221 222 223', L[1].flat);
  check('tensor: long sides: the first six, a gap, the last one; the real size at the side', L[1].big.n === 49 && L[1].big.gaps === 15 && is(L[1].big.vals, {'31999,767': '0.5'}) && is(L[1].big.dims, ['维 768', '词表 32000']) && L[1].big.shape === '32000 × 768' && L[1].big.slices.s === '', L[1].big);
  check('split and concat: apart and together again', list(L[1].m1) === '1 -2 7 8' && list(L[1].m2) === '3 0.123 1230 6 9 10 11 0.1' && list(L[2].back) === list(L[2].m), [L[1].m1, L[1].m2, L[2].back]);
  check('reshape: the same numbers in the same order, other sides', L[2].back.shape === '2 × 6' && L[3].back.shape === '3 × 4' && L[3].back.n === 12 && list(L[3].back) === list(L[2].back), L[3].back);
  check('slice: moved to the last layer; two rows; both named', L[2].cube.slices.r === '0,1,0 0,1,1 0,1,2 0,1,3 0,2,0 0,2,1 0,2,2 0,2,3' && L[1].cube.framed.l === '0,0,0' && L[2].cube.framed.l === '0,4,4' && is(L[2].cube.said, ['第 0 个头　两行']) && !('r' in L[4].cube.slices) && 'l' in L[4].cube.slices, L[2].cube);
  check('clear empties a cell', L[3].flat.vals['0,0'] === '200' && !('0,0' in L[4].flat.vals), L[4].flat);
  check('tensors: all numbers fit', L.slice(1).every(l => ['cube', 'flat', 'big', 'm', 'm1', 'm2', 'back'].every(i => l[i].fits)), L.map(l => l && ['cube', 'flat', 'big', 'm', 'm1', 'm2', 'back'].filter(i => !l[i].fits)));
  check('dist: ten bars lie down; the four highest stay, of equals the first', L[1].many.ids.length === 10 && Math.max(...L[1].many.h) - Math.min(...L[1].many.h) < 1 && L[1].many.w[7] > L[1].many.w[4] && is(L[2].many.cut, ['k0', 'k1', 'k3', 'k5', 'k8', 'k9']) && is(L[3].many.v.slice(0, 2), ['0%', '0%']) && is(L[4].many.got, ['k7']), L.map(l => l.many));
  check('dist: below zero the bar hangs down', is(L[1].neg.below, ['q']) && is(L[1].neg.got, ['p']) && L[1].neg.u === null, L[1].neg);
  check('dist: four equal ones: 25 % each; p = 0.5 leaves two of 50 %; u = 0.5 is the start of the second', is(L[1].tie.v, Array(4).fill('25%')) && is(L[2].tie.cut, ['c', 'd']) && is(L[2].tie.v.slice(0, 2), ['50%', '50%']) && L[3].tie.u === 'b' && is(L[3].tie.got, ['b']), L.map(l => l.tie));
  check('buckets, down: 30 falls to 16, 5 to nothing, 64 is exactly one', is(L[3].down.drops, {d1: {on: [16, 32], to: 16, say: '多出 14 KB', label: '30 KB', no: false}, d2: {on: [null, 8], to: null, say: '没有合适的档', label: '5 KB', no: true}, d3: {on: 64, to: null, say: '正好', label: '64 KB', no: false}}) && is(L[3].down.got, [16, 64]) && is(Object.keys(L[4].down.drops), ['d2', 'd3']), L[3].down);
  check('buckets, up: past the last one there is none; more than twice as much is not used', is(L[3].up.drops, {u1: {on: [16, null], to: null, say: '没有合适的档', label: '17 条', no: true}, u2: {on: [1, 4], to: 4, say: '要补 2.5 条，补得太多，不用这一档', label: '1.5 条', no: true}, u3: {on: 4, to: null, say: '正好', label: '4 条', no: false}}) && is(L[2].up.got, []) && is(L[3].up.got, [4]), L[3].up);
  check('buckets: several at once, nothing written over anything else', L.slice(1).every(l => l.down.inside && l.up.inside && !l.down.clash && !l.up.clash), L.map(l => [l.down, l.up]));
  check('dist: all texts inside', L.slice(1).every(l => l.many.inside && l.tie.inside && l.neg.inside), L.map(l => [l.many.inside, l.tie.inside, l.neg.inside]));
  check('graph, top to bottom: no cycle; an edge back is bent and gets its label; the cycle is found and stays lit', L[1].wait.note === '没有环' && L[1].wait.at.T1[1] < L[1].wait.at.T2[1] && L[1].wait.at.T2[1] < L[1].wait.at.T3[1] && is(L[2].wait.back, ['T3>T1']) && L[2].wait.note === '' && is(L[3].wait.loop, ['T1,T2,T3', 'T1>T2,T2>T3,T3>T1']) && L[3].wait.note === '有环 · 3 个节点' && is(L[4].wait.loop, L[3].wait.loop) && is(L[5].wait.loop, ['', '']), L.map(l => l.wait));
  check('graph: an edge to itself and two back at once', is(L[5].wait.back.sort(), ['T2>T1', 'T3>T1', 'T4>T4']), L[5].wait);
  check('graph, reverse: walked from the end; sort runs forward', is(L[1].grad.order, {x: '1', w: '2', mul: '3', add: '4', loss: '5'}) && is(L[4].grad.visited, {x: '4', mul: '3', add: '2', loss: '1'}) && is(L[5].grad.visited, {}), L.map(l => l.grad));
  check('graph: marks: two groups named, a node in another colour, all gone after off', is(L[1].gc.legend, ['■ 还活着　']) && is(L[2].gc.legend, ['■ 还活着　■ 回收　']) && L[2].gc.fills.b.includes('c2') && L[2].gc.fills.c.includes('c5') && L[1].gc.fills.c === '' && is(L[5].gc.legend, []) && L[5].gc.fills.root === '', L.map(l => l.gc));
  check('graph: nodes and edges come and go', is(L[4].gc.ids, ['root', 'a', 'b', 'd', 'e']) && is(L[4].gc.edges, ['a>b', 'a>e', 'root>a']) && is(L[4].gc.tags, ['ref 0']), L[4].gc);
  check('graph: no edge through a node, out of the box or ending nowhere, no node on another, whatever the shape', L.slice(1).every(l => ['wait', 'grad', 'gc'].every(i => !l[i].through.length && !l[i].ends.length && !l[i].clash && !l[i].out)), L.map(l => ['wait', 'grad', 'gc'].map(i => [l[i].through, l[i].ends, l[i].clash, l[i].out])));
  check('an item sits on a node; pointers reach a cell and a node', L[3].hold.it === 'b' && L[3].ptrs.p1[0].includes('1,5') && L[3].ptrs.p1[1].includes('2,3') && L[3].ptrs.p2[0].includes('0,0') && L[3].ptrs.p2[1].includes('T1') && !L[4].ptrs.p1, [L[3].hold, L[3].ptrs]);
  const back = []; for (const i of [4, 3, 2, 1]) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  const mid = []; for (const [i, ms] of [[2, 300], [2, 900], [3, 300], [3, 700], [4, 300], [5, 300]]) { await go(i - 1); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(i - 1); await p.waitForTimeout(1600); if ((await p.evaluate(read)).picture !== L[i - 1].picture) mid.push([i, ms]); }
  check('kinds: stepping back gives the same pictures, also from the middle of an animation; no page errors', !back.length && !mid.length && !errs.length, [back, mid, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
