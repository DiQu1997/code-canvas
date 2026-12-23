// Ring, log records, record layout and call stack on the page. Which slot comes next, where a record is cut and which frame is running is worked
// out by the replay; this reads it back off the picture. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_bytes.mjs     (fixture: tests/fixtures/zoom-toolbox-bytes.json, whose scene is scenes/toolbox-bytes.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-bytes.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-bytes-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
const html = page('bytes.html');
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };

// what the reader sees, read off the page: positions are measured on the screen, not taken from the state
const read = () => {
  const box = e => e.getBoundingClientRect(), mid = r => [r.left + r.width / 2, r.top + r.height / 2], shown = t => t.getAttribute('opacity') !== '0' && t.textContent !== '';
  const clash = L => L.some((a, i) => L.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
  const at = (e, x, y) => { const q = new DOMPoint(x, y).matrixTransform(e.getScreenCTM()); return [q.x, q.y]; };   // a point in the element's own coordinates, on the screen
  const inside = (r, [x, y]) => x > r.left - 1 && x < r.right + 1 && y > r.top - 1 && y < r.bottom + 1;
  const ring = e => { const S = [...e.querySelectorAll('[data-i]')], a = box(S[0]), n = S.length, B = S.map(box), c = [(Math.min(...B.map(r => r.left)) + Math.max(...B.map(r => r.right))) / 2, (Math.min(...B.map(r => r.top)) + Math.max(...B.map(r => r.bottom))) / 2];
    const slot = ([x, y]) => ((Math.round((Math.atan2(y - c[1], x - c[0]) / 2 / Math.PI + .25) * n)) % n + n) % n, V = Array(n).fill('');
    for (const t of e.querySelectorAll('.vl')) if (t.textContent && !t.closest('.tag2')) V[slot(mid(box(t)))] = t.textContent;
    const mark = k => { const m = e.querySelector(`.rwm[data-id="${k}"] path`); return m ? slot(at(m, 0, 0)) : null; }, tip = p => { const m = p.getAttribute('d').match(/L(-?[\d.]+)[ ,](-?[\d.]+)M/); return slot(at(p, +m[1], +m[2])); };
    const T = [...e.querySelectorAll('.tag2')].map(g => ({id: g.dataset.id, kind: g.getAttribute('class').slice(5), at: slot(mid(box(g.querySelector('circle')))), r: box(g.querySelector('rect'))})), arc = e.querySelector('.arc'), d = arc.getAttribute('d');
    const ends = d ? [0, arc.getTotalLength()].map(v => { const q = arc.getPointAtLength(v); return slot(at(arc, q.x, q.y)); }) : null, E = box(e.querySelector('.box'));
    return {v: V, r: mark('r'), w: mark('w'), hold: [...e.querySelectorAll('.hold')].map(t => t.textContent).join() + '|' + [...e.querySelectorAll('.none')].map(t => t.textContent).join(''), hands: Object.fromEntries([...e.querySelectorAll('.hand')].map(h => [h.dataset.id, tip(h.querySelector('path'))])),
      tags: T.map(t => `${t.id} ${t.kind} ${t.at}`), find: ends, turn: d ? arc.getTotalLength() : 0, note: e.querySelector('.fnd')?.textContent || '', clash: clash(T.map(t => t.r)), out: T.some(t => t.r.left < E.left || t.r.right > E.right || t.r.top < E.top || t.r.bottom > E.bottom), idx: [...e.querySelectorAll('.ofs')].map(t => +t.textContent)}; };
  // the scale of a band is read off its own offsets: the first and the last one written under it
  const log = (e, a, z) => { const b = box(e.querySelector('.band')), off = x => a + (z - a) * (x - b.left) / b.width, m = e.querySelectorAll('.mk');
    const S = [...e.querySelectorAll('.rseg')].map(g => { const r = box(g.querySelector('rect')); return {id: g.dataset.rec, k: g.dataset.id, a: Math.round(off(r.left)), b: Math.round(off(r.right)), t: [...g.querySelectorAll('text')].map(t => t.textContent).filter(Boolean).join(' '), c: g.querySelector('rect').style.stroke, link: g.querySelector('circle').getAttribute('opacity') === '1', r}; }).sort((p, q) => p.a - q.a);
    return {segs: S.map(s => `${s.id || 'pad'}:${s.a}-${s.b}`), text: S.map(s => s.t), colours: S.map(s => s.c), links: S.filter(s => s.link).map(s => s.k), cur: Object.fromEntries([...m].map(g => [g.dataset.id, [Math.round(off(at(g, 0, 0)[0])), g.querySelector('text').textContent]])), offs: [...e.querySelectorAll('.ofs')].map(t => +t.textContent), gone: shown(e.querySelector('.none')) && [...e.querySelectorAll('.none')].map(t => t.textContent).filter(t => t === '已丢掉').length > 0, end: e.querySelector('.cnt').textContent, clash: clash(S.map(s => s.r)), offClash: clash([...e.querySelectorAll('.ofs')].map(box))}; };
  const record = e => { const F = [...e.querySelectorAll('.fld')].map(g => { const [l, s, v] = g.querySelectorAll('text'); return {l: l.textContent, s: s.textContent, v: v.textContent, in: !!g.closest('.inner'), r: box(g.querySelector('rect')), fits: [l, s, v].every(t => !t.textContent || box(t).left > box(g.querySelector('rect')).left - 1 && box(t).right < box(g.querySelector('rect')).right + 1), cut: !!g.querySelector('.brk')}; }).sort((a, b) => a.r.left - b.r.left), O = F.filter(f => !f.in), I = F.filter(f => f.in), T = [...e.querySelectorAll('.ofs')];
    return {vals: Object.fromEntries(F.map(f => [(f.in ? '>' : '') + f.l, f.v])), order: O.map(f => f.l), sizes: F.map(f => f.s), inner: I.map(f => f.l), outOffs: T.filter(t => !t.closest('.inner')).map(t => +t.textContent).sort((a, b) => a - b), inOffs: T.filter(t => t.closest('.inner')).map(t => +t.textContent).sort((a, b) => a - b), fits: F.every(f => f.fits), cut: F.filter(f => f.cut).map(f => f.l), clash: clash(F.map(f => f.r)), offClash: clash(T.map(box)),
      cur: Object.fromEntries([...e.querySelectorAll('.mk')].map(g => { const x = at(g, 0, 0)[0], f = O.findIndex(f => x < f.r.right - 3); return [g.dataset.id, [g.querySelector('text').textContent, Math.abs(x - O[0].r.left) < 4 ? 0 : f < 0 || Math.abs(x - O[f].r.left) < 4 ? f : 'in ' + O[f].l]]; })), total: e.querySelector('.cnt').textContent}; };
  const stack = e => { const F = [...e.querySelectorAll('.frm')].filter(shown).map(g => ({id: g.dataset.id, fn: g.querySelector('.fn').textContent, v: g.querySelector('.fv').textContent, top: g.classList.contains('top'), r: box(g.querySelector('rect'))})).sort((a, b) => b.r.top - a.r.top);
    return {fs: F.map(f => f.id), fn: F.map(f => f.fn), top: F.filter(f => f.top).map(f => f.id), vars: Object.fromEntries(F.map(f => [f.id, f.v])), n: e.querySelector('.cnt').textContent, lost: e.querySelector('.uncaught').textContent, deep: e.querySelector('.none').textContent, clash: clash(F.map(f => f.r))}; };
  const span = {}, ptrs = {}, out = {span, ptrs}; const sc = __zoom.scene();
  for (const e of document.querySelectorAll('[data-ent]')) { const s = sc.entities.find(q => q.id === e.dataset.ent), f = {ring, log: e => log(e, ...s.range), record, callstack: stack}[s.type]; if (f) out[s.id] = f(e); for (const g of e.querySelectorAll('.span')) span[g.dataset.id] = [box(g.querySelector('rect')).left, box(g.querySelector('rect')).right].map(x => x - box(e).left); }
  for (const g of document.querySelectorAll('.ptr')) { const p = g.querySelector('path'), E = [0, p.getTotalLength()].map(v => { const q = p.getPointAtLength(v); return at(p, q.x, q.y); }); ptrs[g.dataset.id] = E.map(q => [...document.querySelectorAll('.rseg rect,.fld rect,.frm rect')].filter(r => inside(box(r), q)).map(r => { const G = r.closest('.rseg,.fld,.frm'); return G.dataset.rec || G.dataset.id || G.querySelector('text').textContent; })[0] || '-').join('>'); }
  // everything that is drawn, except effects that are on their way out; order inside a group carries no meaning
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  const bits = [...document.querySelectorAll('[data-ent]')].map(e => { const c = e.cloneNode(true), sel = '.rseg,.tag2,.inner,.frm,[data-id]', P = [...c.querySelectorAll(sel)].map(p => norm(p.outerHTML)).sort(); c.querySelectorAll(sel).forEach(p => p.remove()); return norm(c.outerHTML) + P.join(); });
  out.picture = JSON.stringify([bits, [...document.querySelectorAll('.item,.ptr')].map(g => norm(g.outerHTML)).sort(), document.querySelectorAll('.wire.hot,.lookup').length]);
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
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '', {p, errs, go, settle} = await open(html, mobile);
  const N = await p.evaluate(() => __zoom.steps().length), S = [];
  for (let i = 1; i <= N; i++) { await go(i); S[i] = await settle(); }
  const each = (f, steps) => steps.map(i => f(S[i])), all = f => S.slice(1).map(f);

  check(tag + 'ring: what is in which slot', is(each(s => s.ring.v.join(), [1, 2, 3, 10, 13, 15]), [',,,,,m1,,', ',,,,,m1,m2,m3', ',,,,,,m2,m3', ',,,,,,,m3', ',,,,,,,', 'm4,m5,,,,,,']), all(s => s.ring.v));
  check(tag + 'ring: the read and the write marker, both past the end and on at 0', is(each(s => [s.ring.r, s.ring.w], [1, 2, 3, 10, 13, 15]), [[5, 6], [5, 0], [6, 0], [7, 0], [0, 0], [0, 2]]), all(s => [s.ring.r, s.ring.w]));
  check(tag + 'ring: how many there are; empty says so', is(each(s => s.ring.hold, [1, 2, 13, 15]), ['1 / 8 格|', '3 / 8 格|', '0 / 8 格|空', '2 / 8 格|']), all(s => s.ring.hold));
  check(tag + 'record: the fields in order, offsets added up from the sizes', S.slice(1).every(s => is(s.rec.order, ['crc32', 'length', 'type', 'payload']) && is(s.rec.outOffs, [0, 4, 6, 7, 35]) && s.rec.total === '共 35 字节'), S[1].rec);
  check(tag + 'record: values appear where they are written', is(each(s => ['crc32', 'length', 'type', 'payload'].map(k => s.rec.vals[k]), [4, 5]), [['', '', '', ''], ['9f3a61c0', '28', 'PUT', '']]), [S[4].rec.vals, S[5].rec.vals]);
  check(tag + 'record: unfolded: what is inside, with offsets that go on from outside; folded again it is gone', is(S[6].rec.inner, ['key', 'value']) && is(S[6].rec.inOffs, [7, 15, 35]) && S[6].rec.vals['>key'] === 'user:042' && S[6].rec.vals['>value'] === 'name=Lina, city=Rome' && !S[5].rec.inner.length && !S[7].rec.inner.length, [S[5].rec, S[6].rec, S[7].rec]);
  check(tag + 'record: the cursor stands at the edge of a field', is(each(s => s.rec.cur.at, [1, 5, 6]), [['写到 0', 0], ['写到 7', 3], ['写到 35', -1]]), all(s => s.rec.cur));
  check(tag + 'log: records one after the other; m2 is cut at 64', is(each(s => s.log.segs, [7, 8, 11, 16]), [[], ['m1:0-35'], ['m1:0-35', 'm2:35-64', 'm2:64-78'], ['m1:0-35', 'm2:35-64', 'm2:64-78', 'm3:78-108']]), all(s => s.log.segs));
  check(tag + 'log: both pieces in one colour, joined by a mark; nobody else has it', S[16].log.colours[1] === S[16].log.colours[2] && new Set(S[16].log.colours).size === 3 && is(S[16].log.links, ['m2/1']), S[16].log);
  check(tag + 'log: label and size are written in, every offset below', is(S[16].log.text, ['m1 35', 'm2 29', '…m2 14', 'm3 30']) && is([...S[16].log.offs].sort((a, b) => a - b), [0, 35, 64, 78, 108, 192]) && S[16].log.end === '3 条 · 末尾 108', S[16].log);
  check(tag + 'log: the cursor follows', is(each(s => s.log.cur.sync, [8, 9, 12, 14, 17]), [[0, '已刷盘 0'], [35, '已刷盘 35'], [78, '已刷盘 78'], [78, '已刷盘 78'], [108, '已刷盘 108']]), all(s => s.log.cur));
  check(tag + 'log: truncate leaves m3 and says the rest is gone', is(S[18].log.segs, ['m3:78-108']) && S[18].log.gone && !S[17].log.gone, S[18].log);
  check(tag + 'call stack: who is on it, from the bottom up', is(each(s => s.cs.fs.join(), [2, 3, 4, 7, 9, 13, 14, 16, 17]), ['run', 'run,flush1', 'run,flush1,app1,enc1', 'run,flush1,app1', 'run', 'run,flush3,app3,wr3', 'run,flush3', 'run,flush3,app4', 'run']), all(s => s.cs.fs.join()));
  check(tag + 'call stack: the uppermost one is marked as running, and only that', S.slice(1).every(s => is(s.cs.top, s.cs.fs.slice(-1)) && s.cs.n === s.cs.fs.length + ' 帧'), all(s => [s.cs.top, s.cs.n]));
  check(tag + 'call stack: a value returned goes into the variable below', S[4].cs.vars.app1 === 'msg: m1' && S[7].cs.vars.app1 === 'msg: m1 · rec: 35 字节' && S[14].cs.vars.flush3 === 'msg: m3 · 第几次: 2', [S[7].cs.vars, S[14].cs.vars]);
  check(tag + 'nothing stands on anything else', S.slice(1).every(s => !s.log.clash && !s.log.offClash && !s.rec.clash && !s.rec.offClash && s.rec.fits && !s.cs.clash), all(s => [s.log.clash, s.log.offClash, s.rec.clash, s.rec.offClash, s.cs.clash]));

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[2, 1500, 1], [3, 900, 2], [5, 400, 4], [6, 300, 5], [6, 1500, 5], [7, 300, 6], [7, 1100, 4], [8, 1100, 7], [9, 500, 8], [11, 1200, 10], [12, 1500, 11], [14, 300, 13], [14, 900, 13], [14, 1500, 12], [15, 1000, 14], [18, 300, 17]]) {   // cut an animation short, then go back
    await go(i - 1); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1600); if ((await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);
  await p.close();
}

// what the demo has no use for: overwriting, a timing wheel, hash rings, padding, a record over several blocks, a huge field, a deep stack, nobody to catch
{
  const O = (op, ent, k = {}) => ({op, ent, ...k}), E = (id, type, x, y, w, h, k) => ({id, type, title: id, x, y, w, h, ...k});
  const change = sc => {
    sc.entities = [E('t', 'thread', 0, 0, 180, 135), E('over', 'ring', 210, 0, 240, 250, {slots: 4, full: 'overwrite'}), E('wheel', 'ring', 480, 0, 320, 300, {slots: 12, cursors: [{id: 'now', label: '现在', color: 'c5', at: 0}]}), E('hash', 'ring', 830, 0, 330, 310, {slots: 64}),
      E('pad', 'log', 0, 330, 560, 190, {range: [0, 128], blockSize: 32, onFull: 'pad', cursors: [{id: 'rd', label: '读到', color: 'c2', at: 0, side: 'b'}, {id: 'wr', label: '写到', color: 'c1', at: 0}]}), E('long', 'log', 590, 330, 560, 130, {range: [0, 80], blockSize: 16}),
      E('rec', 'record', 0, 550, 560, 180, {unit: 'B', cursors: [{id: 'c', label: '读到', color: 'c1', at: 0, side: 'b'}], fields: [{id: 'a', label: 'magic', size: 4}, {id: 'b', label: 'body', size: 4096}, {id: 'c', label: 'crc', size: 4}]}), E('cs', 'callstack', 590, 550, 300, 200, {frames: [{id: 'f0', fn: 'main()'}]})];
    sc.items = {it: {label: 'it', color: 'c3'}}; sc.wires = []; sc.setup = [{op: 'spawn', item: 'it', at: ['t']}];
    const f = sc.entities.map(e => e.id), step = (...beats) => ({text: 't', focus: f, beats}), enq = (v, who) => O('enq', 'over', {v, who}), place = (ent, id, at, kind) => O('place', ent, {id, at, label: id, kind}), app = (ent, id, size, who) => O('append', ent, {id, size, label: id, who}), call = i => O('call', 'cs', {id: 'f' + i, fn: `fib(${9 - i})`, vars: {n: 9 - i}});
    sc.steps = [
      step([enq('a', 't'), place('wheel', 't1', 2), place('wheel', 't2', 2), place('wheel', 't3', 3), place('hash', 'n1', 5, 'node'), place('hash', 'n2', 40, 'node'), place('hash', 'k1', 11), app('pad', 'r1', 20), app('long', 'x1', 16), call(1), O('write', 'rec', {field: 'a', v: 'KV01'})], [enq('b'), enq('c', 'it'), enq('d'), app('pad', 'r2', 12, 'it'), call(2)]),
      step([enq('e'), O('cursor', 'wheel', {id: 'now', at: 10}), O('find', 'hash', {from: 11, expect: 'n2'}), app('pad', 'r3', 20), app('long', 'x2', 40), call(3), O('cursor', 'rec', {id: 'c', at: 4})], [app('pad', 'r4', 20, 't'), call(4), O('span', 'rec', {id: 's', from: 4, to: 4100, label: '校验的范围', color: 'c2'})]),
      step([O('cursor', 'wheel', {id: 'now', at: 2}), O('find', 'hash', {from: 41, expect: 'n1'}), {op: 'point', id: 'p1', from: ['cs', 'f4'], to: ['long', 'x2']}, {op: 'point', id: 'p2', from: ['rec', 'b'], to: ['pad', 'r3']}, call(5), O('cursor', 'pad', {id: 'wr', at: 84}), O('cursor', 'pad', {id: 'rd', at: 32})]),
      step([O('unplace', 'wheel', {id: 't1'}), O('find', 'hash', {from: 40, expect: 'n2'}), {op: 'point', id: 'p1', off: true}, O('truncate', 'pad', {to: 32}), O('write', 'rec', {field: 'a', v: ''}), {op: 'lookup', path: [['cs', 'f5'], ['long', 'x2'], ['rec', 'b']]}]),
      step([O('throw', 'cs', {v: 'StackOverflow'}), O('deq', 'over', {expect: 'b'}), O('unplace', 'hash', {id: 'n2'})]),
      step([O('call', 'cs', {id: 'g', fn: 'restart()'})])];
  };
  const {p, errs, go, settle} = await open(page('kinds.html', change));
  const L = []; for (const i of [1, 2, 3, 4, 5, 6]) { await go(i); L[i] = await settle(); if (process.env.SHOT) await p.screenshot({path: `${process.env.SHOT}/kinds-${i}.png`}); }
  check('ring: full, both markers in one place; the next one overwrites the oldest and reading moves on', is([1, 2, 5].map(i => [L[i].over.v.join(''), L[i].over.r, L[i].over.w, L[i].over.hold]), [['abcd', 0, 0, '4 / 4 格 · 满|'], ['ebcd', 1, 1, '4 / 4 格 · 满|'], ['ecd', 2, 1, '3 / 4 格|']]), L.map(l => l.over));
  check('wheel: tasks hang at their positions, the hand turns past 11 and 0', is(L[1].wheel.tags, ['t1 key 2', 't2 key 2', 't3 key 3']) && is(L.slice(1, 5).map(l => l.wheel.hands.now), [0, 10, 2, 2]) && is(L[4].wheel.tags, ['t2 key 2', 't3 key 3']) && L[1].wheel.r === null, L.map(l => l.wheel));
  check('hash ring: clockwise to the first node: 11 → 40, 41 → 5 round the end, 40 → itself', is([2, 3, 4].map(i => L[i].hash.find), [[11, 40], [41, 5], [40, 40]]) && is([2, 3, 4].map(i => L[i].hash.note), ['11 → n2', '41 → n1', '40 → n2']) && L[4].hash.turn < 1 && L[2].hash.tags.includes('n2 node got 40'), L.map(l => l.hash));
  check('hash ring: the way of the search is gone after the next operation; 64 slots: only positions with something, and the quarters', L[5].hash.find === null && L[5].hash.note === '' && is(L[1].hash.idx.sort((a, b) => a - b), [0, 5, 11, 16, 32, 40, 48]), L.map(l => l.hash.idx));
  check('rings: no tag on another one or outside the box', L.slice(1).every(l => !l.wheel.clash && !l.hash.clash && !l.wheel.out && !l.hash.out), L.map(l => [l.wheel, l.hash]));
  check('log, pad: exactly full needs no padding; what does not fit starts in the next block', is(L[1].pad.segs, ['r1:0-20', 'r2:20-32']) && is(L[2].pad.segs, ['r1:0-20', 'r2:20-32', 'r3:32-52', 'pad:52-64', 'r4:64-84']) && L[2].pad.text[3] === '填充 12' && is(L[4].pad.segs, ['r3:32-52', 'pad:52-64', 'r4:64-84']) && L[4].pad.gone, L.map(l => l.pad));
  check('log, split: over three blocks', is(L[2].long.segs, ['x1:0-16', 'x2:16-32', 'x2:32-48', 'x2:48-56']) && is(L[2].long.links, ['x2/1', 'x2/2']), L[2].long);
  check('log: cursors above and below', is(L[3].pad.cur, {rd: [32, '读到 32'], wr: [84, '写到 84']}), L[3].pad.cur);
  check('record: a huge field is broken in the middle, what is written stays inside its field', is(L[1].rec.cut, ['body']) && L.slice(1).every(l => l.rec.fits) && is(L[1].rec.sizes, ['4 B', '4096 B', '4 B']) && is(L[2].rec.cur.c, ['读到 4', 1]) && L[2].span.s, L[1].rec);
  check('record: writing nothing clears the field', L[3].rec.vals.magic === 'KV01' && L[4].rec.vals.magic === '', L.map(l => l.rec.vals));
  check('call stack: too deep: the bottom ones fold up, the running one never', is(L[3].cs.fs, ['f3', 'f4', 'f5']) && L[3].cs.deep === '…+3 帧' && is(L[3].cs.top, ['f5']) && L[1].cs.deep === '', L.map(l => l.cs));
  check('call stack: nobody catches it: empty, and it says so; the next call starts anew', !L[5].cs.fs.length && L[5].cs.lost === '✕ StackOverflow：没人接' && L[6].cs.lost === '' && is(L[6].cs.fs, ['g']), [L[5].cs, L[6].cs]);
  check('pointers reach a frame, a record of a log, a field', is(L[3].ptrs, {p1: 'f4>x2', p2: 'body>r3'}), L[3].ptrs);
  const back = []; for (const i of [5, 4, 3, 2, 1]) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  check('kinds: stepping back gives the same pictures; no page errors', !back.length && !errs.length, [back, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
