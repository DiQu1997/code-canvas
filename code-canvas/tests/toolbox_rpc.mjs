// Calls to another machine and comparing on the page: what the signs at both ends of a wire say, what runs along it, where two things that are compared
// are marked and what the sign between them says. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_rpc.mjs     (fixture: tests/fixtures/zoom-toolbox-rpc.json, whose scene is scenes/toolbox-rpc.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-rpc.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-rpc-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };
const is = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// what the reader sees, read off the page: positions are measured on the screen, not taken from the state
const read = () => {
  const box = e => e.getBoundingClientRect(), hit = (a, b, by = 1) => a.left < b.right - by && b.left < a.right - by && a.top < b.bottom - by && b.top < a.bottom - by;
  const all = q => [...document.querySelectorAll(q)], ents = all('[data-ent]').filter(e => e.querySelector('.box')).map(e => ({id: e.dataset.ent, r: box(e.querySelector('.box'))}));
  const signs = all('.sign').map(g => ({call: g.dataset.call, end: g.dataset.end, says: g.textContent, cls: g.getAttribute('class').split(' ')[1], r: box(g.querySelector('rect')), stroke: getComputedStyle(g.querySelector('rect')).stroke, fits: [...g.querySelectorAll('text')].every(t => box(t).right < box(g).right && box(t).left > box(g).left) && !hit(...[...g.querySelectorAll('text')].map(box), 0)}));
  const labels = all('.wl:not(.hid)').map(box), P = document.querySelector('.pair');
  // what an outline is drawn around: the cell, field, node or row whose middle it has
  const mid = r => [r.left + r.width / 2, r.top + r.height / 2], around = r => { const [x, y] = mid(r), e = ents.find(e => x > e.r.left && x < e.r.right && y > e.r.top && y < e.r.bottom)?.id, near = [...document.querySelectorAll(`[data-ent="${e}"] text`)].filter(t => t.textContent && (q => { const [a, b] = mid(q); return a > r.left && a < r.right && b > r.top && b < r.bottom; })(box(t))).map(t => t.textContent); return [e, near.join(' ')]; };
  const out = {signs: Object.fromEntries(signs.map(s => [s.call + '@' + s.end, s.says])), cls: Object.fromEntries(signs.map(s => [s.call + '@' + s.end, s.cls])), red: signs.filter(s => s.cls === 'twice').map(s => s.stroke),
    messy: signs.filter((s, i) => !s.fits || ents.some(e => hit(e.r, s.r)) || labels.some(l => hit(l, s.r)) || signs.some((q, k) => k > i && hit(q.r, s.r))).map(s => s.call + '@' + s.end),
    df: P ? [...P.querySelectorAll('.df')].map(r => around(box(r))) : [], solo: P ? [...P.querySelectorAll('.solo')].map(r => around(box(r))) : [], ties: P ? P.querySelectorAll('.tie').length : 0, sign: P?.querySelector('text').textContent ?? '', same: !!P?.classList.contains('same'), dash: P?.querySelector('.solo') ? getComputedStyle(P.querySelector('.solo')).strokeDasharray : '',
    clear: !P || !ents.some(e => hit(e.r, box(P.querySelector('.say')))), chips: Object.fromEntries(all('[data-ent]').filter(e => e.querySelector('.chip')).map(e => [e.dataset.ent, e.querySelector('.chip text').textContent])), wide: document.documentElement.scrollWidth <= innerWidth};
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  out.picture = JSON.stringify([all('[data-ent]').map(e => norm(e.outerHTML)), all('.sign,.pair,.item,.ptr').map(g => norm(g.outerHTML)).sort(), all('.wire').map(w => [...w.classList].sort().join(' ')), all('.pkt').length, all('.wire.hot').length]);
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

const html = page('rpc.html');
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '', {p, errs, go, settle} = await open(html, mobile);
  const N = await p.evaluate(() => __zoom.steps().length), S = [];
  for (let i = 1; i <= N; i++) { await go(i); S[i] = await settle(); }
  const all = f => S.slice(1).map(f), ends = (s, id) => [s.signs[id + '@a'], s.signs[id + '@b']];

  check(tag + 'no sign before the first call', !Object.keys(S[1].signs).length, S[1].signs);
  check(tag + 'without dedup: what the two ends say, step by step', is(S.slice(2, 9).map(s => ends(s, 'c1')), [['c1等应答 · 第 1 次', 'c1没收到'], ['c1超时', 'c1没收到'], ['c1等应答 · 第 2 次', 'c1执行 ×1'], ['c1等应答 · 第 2 次', 'c1执行 ×1'], ['c1超时', 'c1执行 ×1'], ['c1等应答 · 第 3 次', 'c1执行 ×2'], ['c1✓ 拿到了', 'c1执行 ×2']]), all(s => s.signs));
  check(tag + 'carried out twice is in the colour of a warning, once is not', S[4].cls['c1@b'] === 'once' && S[7].cls['c1@b'] === 'twice' && S[7].red.length === 1 && !S[4].red.length, [S[4].cls, S[7]]);
  check(tag + 'with dedup: recognised, not carried out again, no warning', is([11, 12, 13, 14].map(i => ends(S[i], 'c2')), [['c2等应答 · 第 1 次', 'c2执行 ×1'], ['c2超时', 'c2执行 ×1'], ['c2等应答 · 第 2 次', 'c2重复 · 没再执行'], ['c2✓ 拿到了', 'c2重复 · 没再执行']]) && S.slice(11).every(s => !s.red.length), all(s => s.signs));
  check(tag + 'an answer nobody waits for stays on the caller\'s sign', S[15].signs['c2@a'] === 'c2✓ 拿到了 · 迟到 ×1' && S[16].signs['c2@a'] === S[15].signs['c2@a'], S[15].signs);
  check(tag + 'the signs of a hidden wire are not there', S.slice(10).every(s => !('c1@a' in s.signs)), all(s => Object.keys(s.signs)));
  check(tag + 'the caller waits for the call, and goes on after an answer or a timeout', is(all(s => s.chips.cli).slice(0, 8), ['● running', '‖ blocked on c1', '● running', '‖ blocked on c1', '‖ blocked on c1', '● running', '‖ blocked on c1', '● running']), all(s => s.chips.cli));
  check(tag + 'compare: exactly the cells that differ are outlined, joined by one line, and the sign counts them', is(S[9].df, [['want', '70'], ['got', '40']]) && S[9].ties === 1 && S[9].sign === '1 处不同' && !S[9].same && !S[9].solo.length, S[9]);
  check(tag + 'compare: one of the two changes, and everything about it is gone', !S[10].df.length && !S[10].sign && !S[10].ties && S.slice(1, 9).every(s => !s.sign), S[10]);
  check(tag + 'compare: the same', S[16].sign === '相同' && S[16].same && !S[16].df.length && !S[16].ties, S[16]);
  check(tag + 'the signs stand clear of entities, labels and each other, their words fit; nothing too wide', S.slice(1).every(s => !s.messy.length && s.clear && s.wide), all(s => [s.messy, s.clear, s.wide]));

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(900); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[2, 300, 1], [2, 900, 1], [4, 500, 3], [5, 900, 4], [7, 1100, 6], [8, 500, 7], [9, 200, 8], [10, 200, 9], [13, 500, 12], [13, 1200, 11], [15, 1100, 14], [15, 1700, 14], [16, 300, 15]]) {   // cut an animation short, then go back
    await go(i - 1); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1300); if ((await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);

  if (!mobile) {
    // on the way: every frame of a step: what runs along the wire (in the coordinates of the scene), and what the signs, the caller and the notes say meanwhile
    const film = async (i, ms) => { await go(i - 1); await settle(); return p.evaluate(([i, ms]) => new Promise(done => { const F = [], t0 = performance.now(), look = () => { F.push({pk: [...document.querySelectorAll('.pkt[transform]')].map(g => { const [x] = g.getAttribute('transform').match(/-?[\d.]+/g).map(Number); return {x, o: +g.getAttribute('opacity'), says: g.textContent, full: g.querySelector('rect').style.fill, lost: !!g.querySelector('path')}; }), a: document.querySelector('.sign[data-end=a]')?.textContent, b: document.querySelector('.sign[data-end=b]')?.textContent, chip: document.querySelector('[data-ent=cli] .chip text').textContent, note: document.querySelector('.casn')?.textContent || ''}); performance.now() - t0 < ms ? requestAnimationFrame(look) : done(F); }; __zoom.goStep(i); look(); }), [i - 1, ms]); };
    const L = 240, R = 680, xs = F => F.flatMap(f => f.pk.filter(q => q.o > .5).map(q => q.x)), half = (L + R) / 2;
    const lost = await film(2, 2600), ok = await film(4, 1800), gone = await film(5, 2600), done = await film(8, 1800), dup = await film(13, 2200), late = await film(15, 4800);
    check('a request that is lost: from the caller to half way, no further, crossed out there', Math.min(...xs(lost)) < L + 20 && Math.max(...xs(lost)) < half + 3 && lost.some(f => f.pk.some(q => q.lost)) && !lost.at(-1).pk.length, [Math.min(...xs(lost)), Math.max(...xs(lost))]);
    check('a request that gets there: all the way, and only then does the other end say so', Math.max(...xs(ok)) > R - 5 && ok.filter(f => f.pk.some(q => q.x < R - 60)).every(f => f.b === 'c1没收到') && ok.at(-1).b === 'c1执行 ×1', ok.at(-1));
    check('an answer runs back, looks different, and is lost half way', Math.max(...xs(gone)) > R - 20 && Math.min(...xs(gone)) > half - 3 && gone.some(f => f.pk.some(q => q.lost)) && gone.find(f => f.pk.length).pk[0].says === '↩ c1' && gone.find(f => f.pk.length).pk[0].full !== ok.find(f => f.pk.length).pk[0].full, gone.find(f => f.pk.length));
    check('the caller goes on when the answer is there, not when it sets out', done.filter(f => f.pk.some(q => q.x > L + 60)).every(f => f.chip === '‖ blocked on c1' && f.a === 'c1等应答 · 第 3 次') && done.at(-1).chip === '● running' && done.at(-1).a === 'c1✓ 拿到了', done.at(-1));
    check('a request that arrives twice: two, one behind the other', Math.max(...dup.map(f => f.pk.length)) === 2 && dup.filter(f => f.pk.length === 2).every(f => f.pk[0].x >= f.pk[1].x) && dup.some(f => f.pk.length === 2 && f.pk[0].x - f.pk[1].x > 60), Math.max(...dup.map(f => f.pk.length)));
    check('a late answer: arrives, bounces off, a note says why; then both go', Math.min(...xs(late)) < L + 5 && late.some(f => f.note === '迟到，没人在等') && !late.at(-1).pk.length && !late.at(-1).note, [Math.min(...xs(late)), late.at(-1)]);
  }
  await p.close();
}

// what the demo has no use for: the other four types, what only one of the two has, two shapes, a folded field, several calls on one wire, wires that run down and across
{
  const O = (op, k = {}) => ({op, ...k}), E = (id, type, x, y, w, h, k) => ({id, type, title: id, x, y, w, h, ...k}), cmp = (a, b2) => O('compare', {a, b: b2});
  const F = ids => ids.map(id => ({id, label: id, size: 8})), sub = [{id: 'k', label: 'k', size: 4}, {id: 'v', label: 'v', size: 4}], n = (id, label, parent) => ({id, label, parent});
  const change = sc => {
    sc.entities = [E('rx', 'record', 0, 0, 420, 220, {fields: [...F(['len', 'old']), {id: 'data', label: 'data', size: 8, fields: sub}]}), E('ry', 'record', 0, 330, 420, 220, {fields: [...F(['len', 'new']), {id: 'data', label: 'data', size: 8, fields: sub}]}),
      E('tx', 'tree', 560, 0, 300, 280, {nodes: [n('r', 'div'), n('a', 'h1', 'r'), n('b', 'ul', 'r'), n('c', 'li', 'b'), n('x', 'hr', 'r')]}), E('ty', 'tree', 1000, 0, 300, 280, {nodes: [n('r', 'div'), n('a', 'h2', 'r'), n('b', 'ul', 'r'), n('c', 'li', 'r'), n('y', 'em', 'b')]}),
      E('mx', 'map', 0, 700, 240, 170, {rows: ['p', 'q', 'only'].map(id => ({id, label: id}))}), E('my', 'map', 380, 700, 240, 170, {rows: ['p', 'q'].map(id => ({id, label: id}))}),
      E('ax', 'tensor', 760, 700, 200, 150, {shape: [2, 2], values: [[1, 2], [3, 4]]}), E('ay', 'tensor', 1090, 700, 200, 150, {shape: [2, 2], values: [[1, 2], [3, 5]]}), E('az', 'tensor', 1420, 700, 260, 150, {shape: [2, 3]}), E('aw', 'tensor', 1420, 940, 260, 150, {shape: [2, 3]}),
      E('e1', 'external', 1500, 0, 170, 120), E('e2', 'external', 1500, 430, 170, 120), E('e3', 'external', 1900, 0, 170, 120), E('e4', 'external', 2400, 300, 170, 120), E('e5', 'external', 1900, 620, 170, 120), E('e6', 'external', 2430, 620, 170, 120)];
    sc.wires = [{id: 'down', a: ['e1', 'b'], b: ['e2', 't'], kind: 'ipc', label: 'down'}, {id: 'across', a: ['e3', 'r'], b: ['e4', 'l'], kind: 'ipc', label: 'across'}, {id: 'level', a: ['e5', 'r'], b: ['e6', 'l'], kind: 'ipc', label: 'level', dedup: true}];
    sc.items = {A: {label: 'A', color: 'c1'}, B: {label: 'B', color: 'c2'}, C: {label: 'C', color: 'c3'}};
    sc.setup = [O('spawn', {item: 'A', at: ['mx', 'p']}), O('copy', {item: 'A', as: 'A2', to: ['my', 'p']}), O('spawn', {item: 'B', at: ['mx', 'q']}), O('spawn', {item: 'C', at: ['my', 'q']}), O('write', {ent: 'rx', field: 'len', v: '35'}), O('write', {ent: 'ry', field: 'len', v: '35'}), O('write', {ent: 'rx', field: 'data.k', v: 'x'}), O('write', {ent: 'ry', field: 'data.k', v: 'z'}), O('zoom', {ent: 'ry', field: 'data'})];
    const step = (focus, ...ops) => ({text: 't', focus, beats: [ops]}), rpc = (id, wire, fate) => O('rpc', {id, wire, fate}), reply = (id, fate) => O('reply', {id, fate});
    sc.steps = [step(['rx', 'ry'], cmp('rx', 'ry')), step(['tx', 'ty'], cmp('tx', 'ty')), step(['mx', 'my'], cmp('mx', 'my')), step(['mx', 'my'], O('set', {item: 'A2', set: {tag: '改过'}})), step(['mx', 'my'], cmp('mx', 'my')), step(['ax', 'ay'], cmp('ax', 'ay')), step(['ay', 'az'], cmp('ay', 'az')), step(['az', 'aw'], cmp('az', 'aw')), step(['az', 'aw'], O('uncompare')),
      step(['e1', 'e2'], rpc('d1', 'down', 'ok'), rpc('d2', 'down', 'dup'), rpc('d3', 'down', 'lost')), step(['e3', 'e4'], rpc('a1', 'across', 'ok'), rpc('a2', 'across', 'dup')), step(['e5', 'e6'], rpc('l1', 'level', 'dup'), rpc('l2', 'level', 'ok'), rpc('l3', 'level', 'lost')), step(['e5', 'e6'], reply('l1', 'ok'), O('timeout', {id: 'l2'}), O('timeout', {id: 'l3'})), step(['e5', 'e6'], reply('l1', 'ok'), reply('l2', 'ok'))];
  };
  const {p, errs, go, settle} = await open(page('kinds.html', change));
  const L = []; for (let i = 1; i <= 14; i++) { await go(i); L[i] = await settle(); if (process.env.SHOT) await p.screenshot({path: `${process.env.SHOT}/kinds-${String(i).padStart(2, '0')}.png`}); }
  const at = i => L[i].df.map(([e, s]) => e + ': ' + s), solo = i => L[i].solo.map(([e, s]) => e + ': ' + s);
  check('record: a field inside one that is folded shows on the outer one, unfolded on itself; what one side lacks is dashed', L[1].sign === '3 处不同' && L[1].df.length === 2 && at(1)[0].startsWith('rx: data') && /^ry: k/.test(at(1)[1]) && is(L[1].solo.map(([e, s]) => e + ' ' + s.split(' ')[0]), ['rx old', 'ry new']) && L[1].dash !== 'none', L[1]);
  check('tree: another label and another parent on both sides, what only one has dashed', L[2].sign === '4 处不同' && is(at(2), ['tx: h1', 'ty: h2', 'tx: li', 'ty: li']) && is(solo(2), ['tx: hr', 'ty: em']) && L[2].ties === 2, L[2]);
  check('map: a copy is the same as its original, another item is not', L[3].sign === '2 处不同' && L[3].df.length === 2 && at(3).every(s => s.includes(': q')) && is(solo(3), ['mx: only']), L[3]);
  check('map: the copy is changed, the comparison is gone; made again, that row differs too', !L[4].sign && !L[4].df.length && L[5].sign === '3 处不同' && L[5].df.length === 4, [L[4], L[5]]);
  check('tensor: the cell that differs; two shapes; nothing but a shape', is(at(6), ['ax: 4', 'ay: 5']) && L[6].sign === '1 处不同' && L[7].sign === '形状不同' && !L[7].df.length && !L[7].same && L[8].sign === '形状相同' && L[8].same, [L[6], L[7], L[8]]);
  check('uncompare: gone', !L[9].sign, L[9]);
  check('several calls on one wire: a sign for each at both ends, whichever way it runs', is(Object.values(L[10].signs).sort(), ['d1等应答 · 第 1 次', 'd1执行 ×1', 'd2等应答 · 第 1 次', 'd2执行 ×2', 'd3等应答 · 第 1 次', 'd3没收到'].sort()), L[10].signs);
  check('… each call goes its own way', L[14].signs['l1@a'] === 'l1✓ 拿到了 · 迟到 ×1' && L[14].signs['l2@a'] === 'l2超时 · 迟到 ×1' && L[14].signs['l3@a'] === 'l3超时' && L[14].signs['l1@b'] === 'l1重复 · 没再执行', L[14].signs);
  check('the signs stand clear of entities, labels and each other', L.slice(1).every(l => !l.messy.length && l.clear), L.slice(1).map(l => [l.messy, l.clear]));
  const back = []; for (let i = 13; i >= 1; i--) { await go(i); await p.waitForTimeout(900); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  check('kinds: stepping back gives the same pictures; no page errors', !back.length && !errs.length, [back, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
