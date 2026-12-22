// Timeline, gate and version on the page, and the counter's cas. Whether a gate lets through and what becomes of a version is worked
// out by the replay; this reads it back off the picture. And the rule all scene tools live by: a picture depends only on its step.
// Usage: node tests/toolbox_time.mjs     (fixture: tests/fixtures/zoom-toolbox-time.json, whose scene is scenes/toolbox-time.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = (name, change = () => {}) => {
  const d = JSON.parse(readFileSync(join(root, 'tests/fixtures/zoom-toolbox-time.json'), 'utf8')); change(d.scene);
  const f = join(mkdtempSync(join(tmpdir(), 'canvas-toolbox-time-')), name);
  writeFileSync(f, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => JSON.stringify(d).replace(/<\//g, '<\\/'))); return 'file://' + f; };
const html = page('time.html');
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };

// what the reader sees, read off the page
const read = () => {
  const ent = id => document.querySelector(`[data-ent="${id}"]`), box = e => e.getBoundingClientRect(), mid = r => [r.left + r.width / 2, r.top + r.height / 2];
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const timeline = id => { const e = ent(id), heads = [...e.querySelectorAll('.cidx')].map(t => mid(box(t))[0]), names = [...e.querySelectorAll('.tll')], cw = heads[1] - heads[0], x0 = heads[0] - cw / 2;
    const col = x => Math.round((x - x0) / cw * 2) / 2, lane = y => names.map(n => [Math.abs(mid(box(n))[1] - y), n.textContent]).sort((a, b) => a[0] - b[0])[0][1];   // in columns from the left edge, to the nearest half
    const blocks = {}, texts = [], rects = []; for (const g of e.querySelectorAll('.blk2')) { const r = box(g.querySelector('rect')), t = g.querySelector('text'); rects.push(r); texts.push(box(t)); blocks[g.dataset.id] = [lane(mid(r)[1]), col(r.left), col(r.right), t.textContent]; }
    const now = e.querySelector('.now'), msgs = {}; for (const g of e.querySelectorAll('.msg')) { const l = g.querySelector('.mline'), m = l.getScreenCTM(), P = v => { const q = l.getPointAtLength(v).matrixTransform(m); return [q.x, q.y]; }, a = P(0), b = P(l.getTotalLength()), t = box(g.querySelector('text'));
      msgs[g.dataset.id] = {from: [lane(a[1]), (a[0] - x0) / cw], to: [lane(b[1]), (b[0] - x0) / cw], len: b[1] - a[1], lost: g.classList.contains('lost'), clear: !rects.some(r => hit(r, t))}; }
    return {blocks, now: now.getAttribute('opacity') === '0' ? null : [col(box(now.querySelector('path')).left) + 1, e.querySelector('.cidx.on').textContent], msgs, clear: !texts.some((t, i) => texts.some((u, j) => i < j && hit(t, u)))}; };
  const gate = id => { const e = ent(id), arm = e.querySelector('.arm'); return {kind: e.querySelector('.kind').textContent, arm: arm.getAttribute('class').slice(4), angle: Math.round(+arm.getAttribute('transform').match(/rotate\((.*?)\)/)[1]), lamps: [...e.querySelectorAll('.lamp')].map(l => l.getAttribute('class').slice(5)), rows: [...e.querySelectorAll('.rule')].map(q => [...q.querySelectorAll('text')].map(t => t.textContent).join('|')), says: e.querySelector('.rowk')?.textContent}; };
  const version = id => { const e = ent(id), cards = [...e.querySelectorAll('.ver')].map(g => ({id: g.dataset.id, s: g.getAttribute('class').slice(4), t: g.querySelector('.vl').textContent, r: box(g.querySelector('rect')), dash: getComputedStyle(g.querySelector('rect')).strokeDasharray !== 'none', o: getComputedStyle(g.firstChild).opacity})).sort((a, b) => a.r.left - b.r.left), at = mid(box(e.querySelector('.curp')))[0];
    const under = x => cards.find(c => x > c.r.left - 2 && x < c.r.right + 2)?.id;
    return {all: cards.map(c => c.id + ':' + c.s + ' ' + c.t), looks: cards.map(c => c.dash + '/' + c.o), current: under(at), pins: [...e.querySelectorAll('.plate')].map(p => under(box(p).left) + '<' + p.dataset.who).sort(), more: [...e.querySelectorAll('.more')].map(t => t.textContent).filter(Boolean)}; };
  // everything that is drawn, except effects that are on their way out; order inside a group carries no meaning
  const norm = s => s.replace(/-?\d+\.\d+/g, v => (+v).toFixed(1)).replace(/ flash| hot| style=""|transition-delay: ?[^;"]*;?/g, '').replace(/ style="\s*"/g, '');
  const bits = [...document.querySelectorAll('[data-ent]')].map(e => { const c = e.cloneNode(true), sel = '.plate,.blk2,.msg,.ver', P = [...c.querySelectorAll(sel)].map(p => norm(p.outerHTML)).sort(); c.querySelectorAll(sel).forEach(p => p.remove());
    for (const r of c.querySelectorAll('rect[style*=transition]')) r.style.opacity === '0' ? r.remove() : r.removeAttribute('style');   // a capacity keeps the rects of segments it no longer has, unseen
    return norm(c.outerHTML) + P.join(); });
  const picture = JSON.stringify([bits, [...document.querySelectorAll('.item')].map(g => norm(g.outerHTML)).sort(), document.querySelectorAll('.wire.hot,.lookup,.chipn,.casn,.plate.lit').length]);
  return {tl: timeline('rounds'), gate: gate('gate'), ver: version('lens'), kv: ent('kv').querySelector('.cnt').textContent, picture,
    lab: ent('poll') && {poll: gate('poll'), two: gate('two'), num: ent('num').querySelector('.num').textContent, many: version('many'), net: timeline('net')}};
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

  check(tag + 'timeline: the first launch and the forward it starts, half a column each', is(S[3].tl.blocks, {c1: ['Scheduler', 0, .5, '发射 1'], g1: ['GPU', .5, 1, '算第 1 次']}), S[3].tl.blocks);
  check(tag + 'timeline: the same block, still running, reaches into the next round', is(S[5].tl.blocks.g1, ['GPU', .5, 1.5, '算第 1 次']), S[5].tl.blocks.g1);
  check(tag + 'timeline: inside round 3, first launch 3, then the result of 2', is([S[10].tl.blocks.c3, S[10].tl.blocks.p2], [['Scheduler', 2, 2.5, '发射 3'], ['Scheduler', 2.5, 3, '处理 2']]), S[10].tl.blocks);
  check(tag + 'timeline: 14 blocks at the end', Object.keys(S[N].tl.blocks).length === 14, Object.keys(S[N].tl.blocks));
  check(tag + 'timeline: now is where the step says', is([1, 5, 9, 11, 14, 15].map(i => S[i].tl.now), [1, 2, 3, 4, 5, 6].map(c => [c, `轮 ${c} · 现在`])), S.map(s => s.tl.now));
  const m = S[7].tl.msgs; check(tag + 'timeline: an arrow from launch 2 to where its forward starts', Object.keys(m).length === 2 && m.m2.from[0] === 'Scheduler' && m.m2.to[0] === 'GPU' && Math.abs(m.m2.from[1] - 1.25) < .03 && Math.abs(m.m2.to[1] - 1.75) < .03 && !m.m2.lost, m);
  check(tag + 'timeline: no text runs into another, no arrow label sits on a block', S.every(s => s.tl.clear && Object.values(s.tl.msgs).every(q => q.clear)));
  check(tag + 'gate: lets A through: green, the bar up, the numbers in place', is(S[1].gate, {kind: 'gate · 通过', arm: 'open', angle: 78, lamps: ['ok'], rows: ['要价 19|余额 32|<']}), S[1].gate);
  check(tag + 'gate: keeps C out: red, the bar down', is(S[11].gate, {kind: 'gate · 不通过', arm: 'shut', angle: 0, lamps: ['no'], rows: ['要价 15|余额 13|<']}), S[11].gate);
  check(tag + 'gate: the pool really has what the gate says, and C gets in later', S[11].kv === '剩 13 / 32' && S[14].kv === '剩 32 / 32' && S[15].gate.arm === 'open' && S[15].kv === '剩 17 / 32', [11, 14, 15].map(i => S[i].kv));
  check(tag + 'version: the first one is current, and forward 1 looks at it', is(S[4].ver, {all: ['v1:cur [10]'], looks: ['false/1'], current: 'v1', pins: ['v1<f1'], more: []}), S[4].ver);
  check(tag + 'version: the new one is dashed; the marker stays', is(S[5].ver.all, ['v1:cur [10]', 'v2:new [11]']) && is(S[5].ver.looks, ['false/1', 'true/1']) && S[5].ver.current === 'v1', S[5].ver);
  check(tag + 'version: after the swap the marker is on the new one, the old one fades and stays', is(S[6].ver.all, ['v1:old [10]', 'v2:cur [11]']) && is(S[6].ver.looks, ['false/0.45', 'false/1']) && S[6].ver.current === 'v2' && is(S[6].ver.pins, ['v1<f1']), S[6].ver);
  check(tag + 'version: with its pin gone the old one is dropped', is(S[8].ver.all, ['v2:cur [11]']) && is(S[8].ver.pins, ['v2<f2']) && S[8].ver.current === 'v2', S[8].ver);

  const wrong = []; for (let i = N - 1; i >= 1; i--) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== S[i].picture) wrong.push(i); }
  check(tag + 'stepping back: every step looks exactly as it did on the way there', !wrong.length, wrong);
  const cut = []; for (const [i, ms, back] of [[1, 1300, 1], [3, 1500, 2], [5, 400, 4], [5, 1400, 4], [6, 350, 5], [7, 1500, 4], [8, 2300, 6], [9, 2600, 8], [11, 1200, 10], [14, 2600, 13], [15, 500, 11], [16, 1900, 1]]) {   // cut an animation short, then go back
    await go(i - 1); await p.waitForTimeout(150); await go(i); await p.waitForTimeout(ms); await go(back); await p.waitForTimeout(1400); if (i !== back && (await p.evaluate(read)).picture !== S[back].picture) cut.push([i, ms, back]); }
  check(tag + 'going back in the middle of an animation leaves nothing of it behind', !cut.length, cut);
  check(tag + 'no page errors', errs.length === 0, errs);
  await p.close();
}

// what the demo has no use for: counted votes, several rules, a lost message, too many versions, cas
{
  const O = (op, ent, k = {}) => ({op, ent, ...k}), E = (id, type, x, w, h, k) => ({id, type, title: id, x, y: 700, w, h, ...k});
  const {p, errs, go, settle} = await open(page('kinds.html', sc => {
    sc.entities.push(E('poll', 'gate', 0, 260, 110, {votes: {of: 5, need: 3}}), E('two', 'gate', 300, 280, 120, {rules: [{id: 'm', a: '写入', cmp: '<=', b: '上限'}, {id: 'n', a: '代', cmp: '==', b: '代'}]}), E('num', 'counter', 620, 190, 104, {value: 5}),
      E('many', 'version', 0, 330, 130, {y: 860, versions: [{id: 'v1', label: '1'}, {id: 'v2', label: '2'}], current: 'v1'}), E('net', 'timeline', 390, 560, 160, {y: 880, lanes: [{id: 'a', label: '甲'}, {id: 'b', label: '乙'}, {id: 'c', label: '丙'}], cols: 4}));
    const f = ['poll', 'two', 'num', 'many', 'net'], step = (...beats) => ({text: 't', focus: f, beats}), vote = (who, yes) => O('vote', 'poll', {who, yes}), who = 'abcde'; for (const i of who) sc.items[i] = {label: i, color: 'c3'};
    sc.setup = [...who].map(i => ({op: 'spawn', item: i, at: ['gpu']}));
    sc.steps = [
      step([vote('a', true), vote('b', false), O('check', 'two', {rule: 'm', a: 3, b: 3}), O('cas', 'num', {expect: 5, set: 6}), O('msg', 'net', {id: 'm1', from: ['a', 1], to: ['b', 2], label: '投我', lost: true}), O('msg', 'net', {id: 'm2', from: ['c', 4], to: ['b', 4], label: '同意'}), O('fork', 'many', {id: 'v3', from: 'v1', label: '3'})]),
      step([vote('c', true), vote('d', true), O('check', 'two', {rule: 'n', a: 7, b: 7}), O('cas', 'num', {expect: 5, set: 9, ok: false}), O('fork', 'many', {id: 'v4', from: 'v3', label: '4'}), O('pin', 'many', {id: 'v1', who: 'a'}), O('pin', 'many', {id: 'v3', who: 'a'})]),
      step([O('reset', 'poll'), O('reset', 'two'), O('fork', 'many', {id: 'v5', from: 'v4', label: '5'})]),
      step([vote('a', false), vote('b', false), vote('c', false), O('check', 'two', {rule: 'n', a: 7, b: 8}), O('msg', 'net', {id: 'm1', off: true}), O('swap', 'many', {to: 'v5'})])];
  }));
  const L = []; let note = '', noteAt = 0;   // what a failed cas met stays up for 2.6 s: read the picture after that
  for (const i of [1, 2, 3, 4]) { await go(i); if (i === 2) for (let k = 0; k < 20; k++) { const t = await p.evaluate(() => document.querySelector('.casn text')?.textContent); if (t) { note = t; noteAt++; } await p.waitForTimeout(40); } await settle(); await p.waitForTimeout(1600); const s = await p.evaluate(read); L[i] = {...s.lab, picture: s.picture}; }
  check('votes: counting, enough, cleared, can no longer be enough', is([1, 2, 3, 4].map(i => L[i].poll.arm), ['wait', 'open', 'wait', 'shut']) && is(L[1].poll.lamps, ['ok', 'no', '', '', '']) && L[2].poll.says === '赞成 3 · 需要 3' && is(L[3].poll.lamps, ['', '', '', '', '']), L.map(l => l && l.poll));
  check('several rules: half up until every one is checked; one that fails shuts it', is([1, 2, 3, 4].map(i => L[i].two.arm + L[i].two.angle), ['wait32', 'open78', 'wait32', 'shut0']) && is(L[1].two.rows, ['写入 3|上限 3|≤', '代 ?|代 ?|=']) && is(L[4].two.lamps, ['', 'no']), L.map(l => l && l.two));
  check('cas: goes in when it still holds what was seen; otherwise the number stays, and it says what it met', L[1].num === '6' && L[2].num === '6' && noteAt > 0 && note === '看到的是 5，其实是 6', [L[1].num, L[2].num, note]);
  check('version: too many, and the earliest fold up, never the current one', L[1].many.all.length === 3 && is(L[2].many.more, ['…+1']) && is(L[3].many.more, ['…+2']) && L[2].many.all[0] === 'v1:cur 1' && L[4].many.current === 'v5', L.map(l => l && l.many));
  check('msg: a lost one stops halfway; a whole one arrives; off takes it away', L[1].net.msgs.m1.lost && Math.abs(L[1].net.msgs.m1.to[1] - 1) < .1 && L[1].net.msgs.m2.to[0] === '乙' && is(Object.keys(L[4].net.msgs), ['m2']), [L[1].net.msgs, L[4].net.msgs]);
  if (process.env.SHOT) for (const i of [1, 2, 4]) { await go(i); await p.waitForTimeout(1200); await p.screenshot({path: `${process.env.SHOT}/kinds-${i}.png`}); }
  const back = []; for (const i of [3, 2, 1]) { await go(i); await p.waitForTimeout(700); if ((await p.evaluate(read)).picture !== L[i].picture) back.push(i); }
  check('kinds: stepping back gives the same pictures; no page errors', !back.length && !errs.length, [back, errs]);
  await p.close();
}
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
