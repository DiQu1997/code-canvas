// Linked list, skip list, heap and hash table on the page. Where a key lands, which way a search goes and who sifts up is worked out by the
// replay; this reads it back off the picture. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_links.mjs     (fixture: tests/fixtures/zoom-toolbox-links.json, whose scene is scenes/toolbox-links.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-links.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-links-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
const html = page('links.html');
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };

// what the reader sees, read off the page
const read = () => {
  const ent = id => document.querySelector(`[data-ent="${id}"]`), box = e => e.getBoundingClientRect(), mid = r => [r.left + r.width / 2, r.top + r.height / 2];
  const near = (L, x, y) => L.map(q => [Math.hypot(mid(q.r)[0] - x, mid(q.r)[1] - y), q]).sort((a, b) => a[0] - b[0])[0][1], inside = (r, x, y, m = 3) => x > r.left - m && x < r.right + m && y > r.top - m && y < r.bottom + m;
  const ends = l => { const m = l.getScreenCTM(), P = v => { const q = l.getPointAtLength(v).matrixTransform(m); return [q.x, q.y]; }; return [P(0), P(l.getTotalLength())]; };
  const shown = t => t.getAttribute('opacity') !== '0', clash = L => L.some((a, i) => L.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
  const list = id => { const e = ent(id), N = [...e.querySelectorAll('.lnode')].map(g => ({id: g.dataset.id, t: g.querySelector('.vl').textContent, r: box(g.querySelector('rect'))})).sort((a, b) => Math.abs(a.r.top - b.r.top) > 5 ? a.r.top - b.r.top : a.r.left - b.r.left);
    const [h, t] = [...e.querySelectorAll('.ends')], at = T => shown(T) ? near(N, ...mid(box(T))).id : null;
    return {ids: N.map(n => n.id), head: at(h), tail: at(t), arrows: (e.querySelector('.lnk2').getAttribute('d').match(/M/g) || []).length / 2, rows: new Set(N.map(n => Math.round(n.r.top))).size, clash: clash(N.map(n => n.r)), says: e.querySelector('.none').textContent}; };
  const skip = id => { const e = ent(id), T = [...e.querySelectorAll('.tower')].map(g => ({k: g.querySelector('.vl').textContent, h: +g.querySelector('.tnr').dataset.h, hit: g.querySelector('.tnr').classList.contains('hit'), r: box(g.querySelector('.tnr'))})).sort((a, b) => a.r.left - b.r.left);
    const p = e.querySelector('.fpath'), d = p.getAttribute('d'), L = [...e.querySelectorAll('.ridx')].map(t => ({l: +t.textContent.slice(1), y: mid(box(t))[1]})), m = e.getScreenCTM();
    const path = (d.match(/-?[\d.]+,-?[\d.]+/g) || []).map(s => { const q = new DOMPoint(...s.split(',').map(Number)).matrixTransform(m), t = T.find(t => inside(t.r, q.x, q.y)); return (t ? t.k : '?') + '@' + L.sort((a, b) => Math.abs(a.y - q.y) - Math.abs(b.y - q.y))[0].l; });
    return {towers: T.map(t => t.k + ':' + t.h), path, how: p.getAttribute('class').slice(6), hit: T.filter(t => t.hit).map(t => t.k), note: e.querySelector('.fnd').textContent, clash: clash(T.map(t => t.r))}; };
  const heap = id => { const e = ent(id), N = [...e.querySelectorAll('.hnode')].map(g => { const [T, A] = [g.querySelector('.ht'), g.querySelector('.ha')], q = G => ({r: box(G.querySelector('rect')), t: G.querySelector('.vl').textContent, c: G.querySelector('rect').style.fill}); return {id: g.dataset.id, T: q(T), A: q(A)}; });
    const tree = [...N].sort((a, b) => Math.abs(a.T.r.top - b.T.r.top) > 5 ? a.T.r.top - b.T.r.top : a.T.r.left - b.T.r.left), arr = [...N].sort((a, b) => a.A.r.left - b.A.r.left), idx = [...e.querySelectorAll('.cidx')].filter(shown);
    return {tree: tree.map(n => n.id + ':' + n.T.t), arr: arr.map(n => n.id + ':' + n.A.t), same: N.every(n => n.T.c === n.A.c), idx: idx.map(t => t.textContent + near(N.map(n => ({id: n.id, r: n.A.r})), ...mid(box(t))).id), clash: clash([...N.map(n => n.T.r), ...N.map(n => n.A.r)])}; };
  const hash = id => { const e = ent(id), R = [...e.querySelectorAll('.bkt')].map(r => ({r: box(r), i: r.parentNode.querySelector('.ridx').textContent, how: r.getAttribute('class').slice(3), says: [...r.parentNode.querySelectorAll('.none')].map(t => t.textContent).join('')})).sort((a, b) => a.i - b.i), B = R.map(() => []);
    const N = [...e.querySelectorAll('.hent')].map(r => ({r: box(r), g: r.parentNode})).sort((a, b) => a.r.left - b.r.left); for (const n of N) { const row = R.findIndex(q => mid(n.r)[1] > q.r.top - 1 && mid(n.r)[1] < q.r.bottom + 1); B[row].push(n.g.dataset.id + (n.g.querySelector('.home').textContent && ' ' + n.g.querySelector('.home').textContent)); }
    return {b: B, load: e.querySelector('.cnt').textContent, note: e.querySelector('.fnd').textContent, marks: R.map(q => q.i + q.how + (q.says && ' ' + q.says)).filter(s => s.length > 1), seen: N.filter(n => /seen|hit|miss/.test(n.g.querySelector('.hent').getAttribute('class'))).map(n => n.g.dataset.id + ' ' + n.g.querySelector('.hent').getAttribute('class').slice(5)), clash: clash(N.map(n => n.r))}; };
  const ptrs = {}; for (const g of document.querySelectorAll('.ptr')) { const [a, b] = ends(g.querySelector('path')), on = p => [...document.querySelectorAll('.hent,.lnode rect,.ht rect,.tnr')].filter(r => inside(box(r), ...p)).map(r => r.closest('[data-id]').dataset.id)[0]; ptrs[g.dataset.id] = on(a) + '>' + on(b); }
  // everything that is drawn, except effects that are on their way out; order inside a group carries no meaning
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  const bits = [...document.querySelectorAll('[data-ent]')].map(e => { const c = e.cloneNode(true), sel = '.lnode,.tower,.hnode,[data-id]', P = [...c.querySelectorAll(sel)].map(p => norm(p.outerHTML)).sort(); c.querySelectorAll(sel).forEach(p => p.remove()); return norm(c.outerHTML) + P.join(); });
  const picture = JSON.stringify([bits, [...document.querySelectorAll('.item,.ptr')].map(g => norm(g.outerHTML)).sort(), document.querySelectorAll('.wire.hot,.lookup,.hnode.hot').length]);
  if (ent('one')) { const it = box(document.querySelector('.item')), on = [...ent('one').querySelectorAll('.lnode')].map(g => ({id: g.dataset.id, r: box(g.querySelector('rect'))})); return {one: list('one'), max: heap('max'), full: heap('full'), probe: hash('probe'), item: near(on, it.right, it.bottom).id, ptrs, picture}; }
  return {lru: list('lru'), mem: skip('mem'), exp: heap('exp'), idx: hash('idx'), ptrs, picture};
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
  for (let i = 1; i <= N; i++) { await go(i); S[i] = await settle(); }
  const each = (f, steps) => steps.map(i => f(S[i]));

  check(tag + 'list: the nodes in order, step by step', is(each(s => s.lru.ids.join(), [3, 4, 8, 10, 11, 13, 14, 15, 17, 19]), ['', 'n7', 'n12,n7', 'n3,n12,n7', 'n7,n3,n12', 'n7,n3', 'n9,n7,n3', 'n7,n3', 'n5,n20,n7,n3', 'n20,n5,n7,n3']), S.map(s => s.lru.ids.join()));
  check(tag + 'list: HEAD and TAIL stand by the first and the last; an empty one says so', S.every(s => s.lru.head === (s.lru.ids[0] ?? null) && s.lru.tail === (s.lru.ids[s.lru.ids.length - 1] ?? null)) && S[1].lru.says === '空的' && S[4].lru.says === '', S.map(s => [s.lru.head, s.lru.tail]));
  check(tag + 'list: two arrows between neighbours, there and back', S.every(s => s.lru.arrows === 2 * Math.max(0, s.lru.ids.length - 1)), S.map(s => s.lru.arrows));
  check(tag + 'skip list: 5 has gone in between 3 and 7, two levels high', is(S[1].mem.towers, ['头:4', '3:1', '5:2', '7:3', '9:1', '12:2', '20:4', 'NIL:4']), S[1].mem.towers);
  check(tag + 'skip list: the search for 7: down, one step right on level 3, down to the bottom', is(S[3].mem.path, ['头@4', '头@3', '7@3', '7@2', '7@1']) && S[3].mem.how === 'hit' && is(S[3].mem.hit, ['7']) && S[3].mem.note === '7 ✓ 找到', S[3].mem);
  check(tag + 'skip list: the search for 12 goes over 7', is(S[7].mem.path, ['头@4', '头@3', '7@3', '7@2', '12@2', '12@1']) && is(S[7].mem.hit, ['12']), S[7].mem);
  check(tag + 'skip list: the path is gone after the next operation', [1, 4, 8, 13].every(i => !S[i].mem.path.length && !S[i].mem.hit.length && S[i].mem.note === '') && S[12].mem.path.length > 0, [1, 4, 8, 13].map(i => S[i].mem.path));
  check(tag + 'heap: tree and array hold the same, in the same colours, every index under its cell', S.every(s => is(s.exp.tree, s.exp.arr) && s.exp.same && is(s.exp.idx, s.exp.arr.map((q, i) => i + q.split(':')[0]))), S.map(s => s.exp));
  check(tag + 'heap: push sifts up, remove and pop change the top', is(each(s => s.exp.arr.join(), [5, 9, 10, 13, 14, 15, 17]), ['e7:40', 'e12:25,e7:40', 'e12:25,e7:40,e3:60', 'e7:40,e3:60', 'e9:30,e3:60,e7:40', 'e7:40,e3:60', 'e7:40,e5:45,e20:90,e3:60']), S.map(s => s.exp.arr.join()));
  check(tag + 'hash table: who hangs in which bucket', is(each(s => s.idx.b.map(c => c.join('+')).join('|'), [2, 4, 8, 10, 13, 17]), ['|||', '|k7||', '|k7+k12||', '|k7+k12|k3|', '|k7|k3|', '|k7+k20|k3+k5|']), S.map(s => s.idx.b));
  check(tag + 'hash table: rehash: 8 buckets, everything at hash % 8', is(S[18].idx.b, [[], ['k20'], ['k3'], [], [], ['k7'], ['k5'], []]), S[18].idx.b);
  check(tag + 'hash table: how full it is', is(each(s => s.idx.load, [2, 10, 17, 18]), ['0 项 / 4 个桶', '3 项 / 4 个桶', '4 项 / 4 个桶', '4 项 / 8 个桶']), S.map(s => s.idx.load));
  check(tag + 'hash table: found: the bucket, then green', is(S[6].idx.marks, ['1 seen']) && is(S[6].idx.seen, ['k7 hit']) && S[6].idx.note === 'k7 ✓ 找到', S[6].idx);
  check(tag + 'hash table: not found: along the chain to its end; an empty bucket at once', is(S[7].idx.seen, ['k7 miss']) && S[7].idx.note === 'k12 ✕ 没有' && is(S[2].idx.marks, ['1 miss']), [S[7].idx, S[2].idx]);
  check(tag + 'hash table: the marks are gone after the next operation', [4, 8, 18].every(i => !S[i].idx.marks.length && !S[i].idx.seen.length && !S[i].idx.note), [4, 8, 18].map(i => S[i].idx));
  check(tag + 'pointers: from every entry of the table to its node in the list, also after the rehash', is(S[4].ptrs, {p7: 'k7>n7'}) && is(S[17].ptrs, S[18].ptrs) && S.slice(4).every(s => Object.keys(s.ptrs).length === s.lru.ids.length && Object.entries(s.ptrs).every(([k, v]) => v === `k${k.slice(1)}>n${k.slice(1)}`)), S.map(s => s.ptrs));
  check(tag + 'nothing stands on anything else', S.every(s => !s.lru.clash && !s.mem.clash && !s.exp.clash && !s.idx.clash), S.map(s => [s.lru.clash, s.mem.clash, s.exp.clash, s.idx.clash]));

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[1, 900, 1], [3, 1500, 2], [4, 400, 3], [7, 2500, 6], [8, 1300, 7], [9, 700, 8], [11, 2600, 9], [13, 300, 12], [13, 2700, 10], [14, 1700, 13], [15, 1300, 14], [17, 2600, 5], [18, 300, 17], [19, 1500, 18]]) {   // cut an animation short, then go back
    await go(i - 1); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1400); if (i !== back && (await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);
  await p.close();
}

// what the demo has no use for: a one-way list in two rows with an item on a node, a max heap, a full heap, probing and tombstones
{
  const O = (op, ent, k = {}) => ({op, ent, ...k}), E = (id, type, x, y, w, h, k) => ({id, type, title: id, x, y, w, h, ...k});
  const {p, errs, go, settle} = await open(page('kinds.html', sc => {
    sc.entities = [E('ext', 'external', 0, 0, 150, 120), E('one', 'list', 200, 0, 330, 200, {nodes: ['a', 'b', 'c', 'd'].map(i => ({id: i, label: i, note: '节点 ' + i}))}), E('max', 'heap', 580, 0, 280, 220, {kind: 'max', items: [9, 8, 8, 2].map((key, i) => ({id: 'm' + i, key}))}),
      E('full', 'heap', 580, 270, 420, 300, {items: Array.from({length: 14}, (_, i) => ({id: 'f' + i, key: 10 + i, label: 'x' + i}))}), E('probe', 'hashtable', 180, 270, 350, 270, {buckets: 5, scheme: 'probe', sub: '线性探测', entries: [{key: 'p', value: '甲', hash: 4}, {key: 'q', value: '乙', hash: 9}, {key: 'r', value: '丙', hash: 0}]})];
    sc.items = {it: {label: 'it', color: 'c1'}}; sc.wires = []; sc.setup = [{op: 'spawn', item: 'it', at: ['one', 'b']}];
    const f = sc.entities.map(e => e.id), step = (...beats) => ({text: 't', focus: f, beats}), look = (key, hash, expect) => O('find', 'probe', {key, hash, expect});
    sc.steps = [
      step([look('r', 0, true), O('pop', 'max', {expect: 'm0'}), {op: 'point', id: 'pt', from: ['probe', 'q'], to: ['one', 'd']}]),
      step([O('remove', 'probe', {key: 'p'}), O('insert', 'one', {id: 'e', label: 'e', after: 'b'}), O('push', 'full', {id: 'new', key: 1, label: 'new'}), {op: 'move', item: 'it', to: ['one', 'd']}]),
      step([look('q', 9, true), O('tofront', 'one', {id: 'd'}), O('rekey', 'max', {id: 'm3', key: 10})]),
      step([look('z', 4, false), O('node', 'one', {id: 'a', set: {label: 'a2', color: 'c3'}}), {op: 'lookup', path: [['probe', 'q'], ['one', 'd'], ['max', 'm3'], ['full', 'f0']]}]),
      step([O('insert', 'probe', {key: 's', value: '丁', hash: 4}), O('remove', 'one', {id: 'a'}), O('remove', 'full', {id: 'f0'})]),
      step([O('rehash', 'probe', {buckets: 8}), O('remove', 'one', {id: 'c'}), O('remove', 'one', {id: 'b'})])];
  }));
  const L = []; for (const i of [1, 2, 3, 4, 5, 6]) { await go(i); L[i] = await settle(); if (process.env.SHOT) await p.screenshot({path: `${process.env.SHOT}/kinds-${i}.png`}); }
  check('list: too long for one row, it goes on in the next; one arrow each', L[1].one.ids.join() === 'a,b,c,d' && L[1].one.rows === 2 && L[1].one.arrows === 3 && L[6].one.ids.join() === 'd,e' && L[6].one.rows === 1, L.map(l => l.one));
  check('list: insert after, tofront, remove', is([2, 3, 5].map(i => L[i].one.ids.join()), ['a,b,e,c,d', 'd,a,b,e,c', 'd,b,e,c']), L.map(l => l.one.ids.join()));
  check('list: an item stands on its node and moves with it', is([1, 2, 3].map(i => L[i].item), ['b', 'd', 'd']), L.map(l => l.item));
  check('max heap: of two equal children the left one came up; a larger key goes to the top', is(L[1].max.arr, ['m1:8', 'm3:2', 'm2:8']) && is(L[3].max.arr, ['m3:10', 'm1:8', 'm2:8']), L.map(l => l.max.arr));
  check('heap: 15 of them still fit, the new smallest on top', L[2].full.arr.length === 15 && L[2].full.arr[0] === 'new:1' && L.every(l => is(l.full.tree, l.full.arr) && !l.full.clash && !l.max.clash), L.map(l => l.full));
  check('probing: who does not stand at home says so', is(L[1].probe.b, [['q 本该在 4'], ['r 本该在 0'], [], [], ['p 本位 4']]), L[1].probe.b);
  check('probing: the slots in the order they were looked at', is(L[1].probe.marks, ['0 seen 看第 1 格', '1 hit 看第 2 格']) && is(L[1].probe.seen.sort(), ['q seen', 'r hit']), L[1].probe);
  check('probing: remove leaves a tombstone, and a search goes on past it', is(L[2].probe.marks, ['4 grave ✕ 墓碑']) && is(L[3].probe.marks, ['0 hit 看第 2 格', '4 grave seen ✕ 墓碑看第 1 格']), [L[2].probe, L[3].probe]);
  check('probing: a slot never used ends the search, in red', is(L[4].probe.marks, ['0 seen 看第 2 格', '1 seen 看第 3 格', '2 miss 看第 4 格', '4 grave seen ✕ 墓碑看第 1 格']) && L[4].probe.note === 'z ✕ 没有', L[4].probe);
  check('probing: the tombstone is used again; rehash brings everybody to a new place', is(L[5].probe.b[4], ['s 本位 4']) && is(L[6].probe.b, [['r 本位 0'], ['q 本位 1'], [], [], ['s 本位 4'], [], [], []]) && L[6].probe.load === '3 项 / 8 个桶', [L[5].probe.b, L[6].probe.b]);
  check('probing: the pointer keeps hold of its entry', L.slice(1).every(l => l.ptrs.pt === 'q>d'), L.map(l => l.ptrs));
  const back = []; for (const i of [5, 4, 3, 2, 1]) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  check('kinds: stepping back gives the same pictures; no page errors', !back.length && !errs.length, [back, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
