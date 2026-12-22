// The first batch of scene tools on the page: values in cells, cursor, span, pointer, lookup, counter, stack.
// The rule they all live by: a picture depends only on its step. Walking to a step, jumping back to it, or cutting an
// animation short and going back must all give the same picture.
// Usage: node tests/toolbox.mjs     (fixture: tests/fixtures/zoom-toolbox.json, whose scene is scenes/toolbox.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
const html = page('toolbox.html');
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };

// what the reader sees, read off the page
const read = () => {
  const ent = id => document.querySelector(`[data-ent="${id}"]`), num = (e, k) => +e.getAttribute(k);
  const cells = id => [...ent(id).querySelectorAll('.cell')].map(c => ({x: num(c, 'x'), y: num(c, 'y'), w: num(c, 'width'), h: num(c, 'height'), fill: c.getAttribute('fill')}));
  const vals = id => { const out = {}; for (const t of ent(id).querySelectorAll('.cv')) if (t.textContent) out[t.dataset.i] = t.textContent; return out; };
  const pos = e => e.getAttribute('transform').match(/-?[\d.]+/g).map(Number);
  const cursor = (id, k) => { const [x, y] = pos(ent(id).querySelector(`.mk[data-id="${k}"]`)); return cells(id).findIndex(c => x > c.x && x < c.x + c.w && y > c.y - 8 && y < c.y + c.h); };
  const spans = id => Object.fromEntries([...ent(id).querySelectorAll('.span')].map(s => { const r = s.querySelector('rect'), [x, y, w, h] = ['x', 'y', 'width', 'height'].map(k => num(r, k));
    return [s.dataset.id, {label: s.querySelector('text').textContent, cells: cells(id).flatMap((c, i) => c.x + c.w / 2 > x && c.x + c.w / 2 < x + w && c.y + c.h / 2 > y && c.y + c.h / 2 < y + h ? [i] : [])}]; }));
  const ptrs = Object.fromEntries([...document.querySelectorAll('.ptr')].map(p => { const path = p.querySelector('path'), L = path.getTotalLength(), a = path.getPointAtLength(0), b = path.getPointAtLength(L);
    return [p.dataset.id, {a: [a.x, a.y], b: [b.x, b.y], dim: p.classList.contains('dim')}]; }));
  const inEnt = id => { const b = ent(id).querySelector('.pipe').getBoundingClientRect(); return [...document.querySelectorAll('.item')].map(g => ({t: g.querySelector('text').textContent, r: g.getBoundingClientRect()}))
    .filter(q => q.r.left > b.left && q.r.right < b.right && q.r.top > b.top - 5 && q.r.bottom < b.bottom + 5).sort((p, q) => p.r.top - q.r.top).map(q => q.t); };
  const n = id => ent(id).querySelector('.num text').textContent;
  const abs = (id, i) => { const [x, y] = pos(ent(id)), c = cells(id)[i]; return {x: x + c.x, y: y + c.y, w: c.w, h: c.h}; };
  const nums = s => String(s).replace(/-?\d+\.\d+/g, v => (+v).toFixed(1));
  const picture = JSON.stringify({ents: [...document.querySelectorAll('[data-ent]')].map(e => [e.dataset.ent, e.getAttribute('class'), [...e.querySelectorAll('text')].map(t => t.textContent).filter(Boolean),
      [...e.querySelectorAll('.cell')].map(c => c.getAttribute('fill')), [...e.querySelectorAll('.mk')].map(m => nums(m.getAttribute('transform'))), [...e.querySelectorAll('.span')].map(s => nums(s.innerHTML) + s.getAttribute('opacity'))]),
    ptrs: [...document.querySelectorAll('.ptr')].map(p => nums(p.outerHTML)), items: [...document.querySelectorAll('.item')].map(g => g.querySelector('text').textContent + nums(g.getAttribute('transform')) + g.getAttribute('opacity')).sort(),
    left: document.querySelectorAll('.lookup,.chipn').length}).replace(/ flash/g, '');
  return {table: vals('table'), cursor: cursor('table', 'rd'), spans: spans('table'), poolSpans: spans('pool'), ptrs, stack: inEnt('rows'), count: ent('rows').querySelector('.cnt').textContent,
    free: n('free'), own: n('own'), ref: n('ref'), from: abs('table', 41), to: abs('pool', 6), fills: cells('pool').map(c => c.fill), picture};
};

const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '';
  const p = await b.newPage(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1400, height: 860}});
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(html); await p.waitForTimeout(800);
  const go = n => p.evaluate(i => { __zoom.goStep(i) }, n - 1);
  const settle = async () => { for (let i = 0; i < 150; i++) { if (!(await p.evaluate(() => __zoom.busy()))) break; await p.waitForTimeout(60); } await p.waitForTimeout(1000); return p.evaluate(read); };   // the last glow and digit roll end within a second of the last beat
  const at = async n => { await go(n); return settle(); };
  const N = await p.evaluate(() => __zoom.steps().length), S = [];
  let seen = 0;
  for (let i = 1; i <= N; i++) {
    await go(i);
    if (i === 9) for (let k = 0; k < 60 && !seen; k++) { seen = await p.evaluate(() => document.querySelectorAll('.lookup').length); await p.waitForTimeout(50); }
    S[i] = await settle();
  }
  const row3 = s => Array.from({length: 12}, (_, i) => s.table[36 + i] || '').join(' ').trim(), sp = (s, k) => s.spans[k] && s.spans[k].cells.join();

  check(tag + 'array: the values put into the row are on the page', row3(S[4]) === '' && row3(S[5]) === '1 2 3 4 5 6 7 8' && row3(S[7]) === '1 2 3 4 5 6 7 8 18 19', row3(S[7]));
  check(tag + 'array: clear empties the row and leaves the other one alone', row3(S[11]) === '' && S[11].table[0] === '1', S[11].table);
  check(tag + 'array: ownership colours still work beside values', new Set(S[6].fills.slice(1, 18)).size === 1 && S[6].fills[18] === S[6].fills[19] && S[6].fills[18] !== S[6].fills[17] && S[6].fills[19] !== S[6].fills[20]);
  check(tag + 'cursor: points at cell 0, then 5, then 9 of row 3', [8, 9, 10].map(i => S[i].cursor).join() === '36,41,45', [8, 9, 10].map(i => S[i].cursor));
  check(tag + 'span: covers the eight matching cells of row 0', sp(S[2], 'pre') === '0,1,2,3,4,5,6,7' && S[2].spans.pre.label === '和 B 相同', S[2].spans);
  check(tag + 'span: the same id moves to row 3 with a new label', sp(S[5], 'pre') === '36,37,38,39,40,41,42,43' && S[5].spans.pre.label === '借来的' && Object.keys(S[5].spans).length === 1, S[5].spans);
  check(tag + 'span: a second one covers the two new cells, and off removes both', sp(S[7], 'new') === '44,45' && !Object.keys(S[11].spans).length, S[7].spans);
  const {a, b: e} = S[9].ptrs.p || {a: [], b: []}, f = S[9].from, t = S[9].to;
  check(tag + 'point: runs from the bottom edge of the table cell to just above the pool cell', a[0] > f.x && a[0] < f.x + f.w && Math.abs(a[1] - f.y - f.h) < 3 && e[0] > t.x && e[0] < t.x + t.w && e[1] < t.y && e[1] > t.y - 20, S[9].ptrs);
  check(tag + 'point: sending the id again moves the arrow', S[10].ptrs.p.b[0] > S[9].ptrs.p.b[0] + 100 && Object.keys(S[10].ptrs).length === 1);
  check(tag + 'point: off removes it', !Object.keys(S[8].ptrs).length && !Object.keys(S[11].ptrs).length);
  check(tag + 'lookup: a dot walks the path and leaves nothing behind', seen === 1 && S[9].picture.includes('"left":0'));
  check(tag + 'counter: transfer moves 2 across and back, count adds and takes 1', [5, 6, 12].map(i => S[i].free + '/' + S[i].own).join() === '6 格/0 格,4 格/2 格,6 格/0 格' && [3, 4, 13].map(i => S[i].ref).join() === '1,2,1', [S[6].free, S[6].own, S[4].ref]);
  check(tag + 'stack: the last one in is on top, and it leaves first', S[1].stack.join() === '行 3,行 2,行 1' && S[3].stack.join() === '行 2,行 1' && S[3].count === '2' && S[14].stack.join() === '行 3,行 2,行 1', [S[1].stack, S[3].stack]);

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(150); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[3, 500, 2], [5, 300, 4], [6, 1500, 5], [8, 700, 2], [9, 1700, 7], [11, 200, 9], [11, 700, 5], [14, 500, 3]]) {   // cut an animation short, then go back
    await at(i - 1); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1200); if ((await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);
  await p.close();
}

// dimming: a pointer goes faint with either of its ends
{
  const p = await b.newPage({viewport: {width: 1400, height: 860}}); await p.goto(page('dim.html', sc => { sc.steps[9].focus = ['pool']; })); await p.waitForTimeout(600);
  const dim = async i => { await p.evaluate(i => { __zoom.goStep(i) }, i); await p.waitForTimeout(300); return p.evaluate(() => document.querySelector('.ptr').classList.contains('dim')); };
  check('point: bright while both ends are in focus, dim when one is not', !(await dim(8)) && await dim(9) && !(await dim(8)));
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
