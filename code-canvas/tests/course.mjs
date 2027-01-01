// A canvas whose modules have scenes of their own: the bar at the bottom plays the scene of the page one is on, every scene keeps its
// place, and the scenes in order read as one course (the system's, then each module's).
// Usage: node tests/course.mjs     (fixture: tests/fixtures/zoom-course.json)
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const html = join(mkdtempSync(join(tmpdir(), 'canvas-course-')), 'course.html');
writeFileSync(html, readFileSync(join(root, 'template/zoom.html'), 'utf8').replace('/*ZOOM_DATA*/null', () => readFileSync(join(root, 'tests/fixtures/zoom-course.json'), 'utf8').replace(/<\//g, '<\\/')));
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + JSON.stringify(got))); ok ? pass++ : fails++; };

// what the reader sees
const read = () => {
  const c = __zoom.cur(), T = id => document.getElementById(id).textContent, on = e => !e.closest('.dim');
  return {page: c.type + (c.id ? ':' + c.id : '') + (c.ids ? ':' + c.ids : ''), meta: T('smeta'), says: T('stxt'), value: T('sval'), ref: T('sref'), next: T('next'), crumb: [...document.querySelectorAll('#crumb button')].map(b => b.textContent),
    ents: [...document.querySelectorAll('[data-ent]')].map(e => e.dataset.ent), lit: [...document.querySelectorAll('[data-ent]')].filter(on).map(e => e.dataset.ent), items: [...document.querySelectorAll('.item text')].map(t => t.textContent).filter(Boolean),
    doors: [...document.querySelectorAll('[data-ent]')].filter(e => e.dataset.key).map(e => e.dataset.ent), info: document.getElementById('infoBody').innerText.replace(/\s+/g, ' '), code: [...document.querySelectorAll('#infoBody .cl.cur .x')].map(x => x.textContent),
    spills: [...document.querySelectorAll('.item')].filter(g => g.querySelector('rect.b') && g.querySelector('text')).filter(g => g.querySelector('text').getBoundingClientRect().width > g.querySelector('rect.b').getBoundingClientRect().width - 6).map(g => g.querySelector('text').textContent), touching: (() => { const R = [...document.querySelectorAll('.item rect.b')].map(r => r.getBoundingClientRect()); let n = 0; R.forEach((a, i) => R.slice(i + 1).forEach(b => { if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) n++; })); return n; })(), layers: document.querySelectorAll('.layer').length, wide: document.documentElement.scrollWidth > innerWidth, bar: document.getElementById('story').getBoundingClientRect().height}; };
const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
for (const mobile of [false, true]) {
  const tag = mobile ? 'phone: ' : '';
  const p = await b.newPage(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1400, height: 860}});
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto('file://' + html); await p.waitForTimeout(700);
  const settle = async () => { await p.waitForTimeout(120); for (let i = 0; i < 200; i++) { if (!(await p.evaluate(() => __zoom.busy()))) break; await p.waitForTimeout(50); } await p.waitForTimeout(150); return p.evaluate(read); };
  const press = async id => { await p.click('#' + id); return settle(); };
  const tap = async ent => { const r = await p.evaluate(e => { const q = document.querySelector(`[data-ent="${e}"] .box, [data-ent="${e}"] .pipe`).getBoundingClientRect(); return [q.left + 12, q.top + 12]; }, ent); await p.mouse.click(...r); return settle(); };
  const esc = async () => { await p.keyboard.press('Escape'); return settle(); };

  let s = await settle(); const bar = s.bar;
  check(tag + 'the page opens on the system\'s scene, not begun: its opening words and how many steps', s.page === 'sys' && s.meta === '一单的一生 · 共 4 步' && s.says.startsWith('开场：店员收单') && !s.value && !s.items.length, s);
  if (mobile) check(tag + 'an upright phone shows five lines of text at once', await p.evaluate(() => document.getElementById('stxt').clientHeight / parseFloat(getComputedStyle(document.getElementById('stxt')).lineHeight)) > 4.9);
  check(tag + 'what opens into a module can be zoomed into, the guest cannot', s.doors.join() === 'desk,cook,shelf', s.doors);
  const tip = await p.evaluate(() => { const w = document.querySelector('path.wire'), m = w.getScreenCTM(), q = w.getPointAtLength(w.getTotalLength()); return q.x * m.a + m.e - document.querySelector('[data-ent="desk"] .box').getBoundingClientRect().left; });
  check(tag + 'an arrow ends on the edge of the panel, where its head can be seen', Math.abs(tip) < 1, tip);
  s = await press('prev'); check(tag + 'there is nothing before the opening', s.page === 'sys' && s.meta.endsWith('共 4 步'), s.meta);
  s = await press('next'); s = await press('next');
  check(tag + 'a step says which it is and which phase', s.meta === '一单的一生 · 2 / 4 · 下单' && s.value === '1 张' && s.ref === 'course.py:2', s);
  check(tag + 'and the panel shows its line of code', s.code.join() === '    q.append(o)', s.code);

  // into a module: the bar plays that scene now
  s = await tap('desk');
  const at = e => p.evaluate(e => { const r = document.querySelector(`[data-ent="${e}"] .box`).getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round).join(); }, e), arrived = await at('q'); await p.waitForTimeout(1200);
  check(tag + 'on arrival everything is in its place already: the camera does not glide in', arrived === await at('q'), [arrived, await at('q')]);
  check(tag + 'clicking a module opens its own scene, not begun', s.page === 'mod:desk' && s.meta === '单子怎么排 · 共 3 步' && s.says === '开场：队列只有三格。' && s.ents.join() === 'q,n,m,wide', s);
  check(tag + 'its panel says what the module is and lists its cards', /把单子按先后排好/.test(s.info) && /不做菜/.test(s.info) && /put\(\)/.test(s.info) && /take\(\)/.test(s.info) && !/cut\(\)/.test(s.info), s.info);
  check(tag + 'what holds cards can be zoomed into, the rest cannot', s.doors.join() === 'q', s.doors);
  s = await tap('n'); check(tag + 'clicking a thing without a card stays', s.page === 'mod:desk', s.page);
  s = await press('next'); s = await press('next');
  check(tag + 'the steps are the module\'s', s.meta === '单子怎么排 · 2 / 3 · 进' && s.items.slice(0, 2).join() === '甲,乙' && s.code.join() === '    q.append(o)', s);
  s = await tap('q');
  check(tag + 'clicking the thing opens its cards, all of them', s.page === 'card:put,take' && s.crumb.join(' ') === '小饭馆 收单 put() · take()' && s.meta === '单子怎么排 · 2 / 3 · 进', s);
  s = await esc(); check(tag + 'Escape goes back to the module\'s scene as it was left', s.page === 'mod:desk' && s.items.slice(0, 2).join() === '甲,乙' && s.meta.includes('2 / 3'), s);
  s = await esc(); check(tag + 'and then to the system\'s, as that was left', s.page === 'sys' && s.meta === '一单的一生 · 2 / 4 · 下单' && s.items.join() === '单', s);
  s = await tap('desk'); check(tag + 'coming in again: still at its second step', s.page === 'mod:desk' && s.meta.includes('2 / 3') && s.items.slice(0, 2).join() === '甲,乙', s);
  await p.setViewportSize(mobile ? {width: 400, height: 800} : {width: 1300, height: 820}); await p.waitForTimeout(400); s = await settle();
  check(tag + 'a resize keeps the page and the step', s.page === 'mod:desk' && s.meta.includes('2 / 3') && s.items.slice(0, 2).join() === '甲,乙' && s.layers === 1, s);

  // from a step to its code and on: the walk goes on where it was
  s = await esc();
  if (!mobile) { await p.click('#zin'); s = await settle(); check(tag + 'the panel leads to the code of a step of the system', s.page === 'card:put' && s.meta === '一单的一生 · 2 / 4 · 下单', s);
    s = await press('next'); check(tag + 'the next step goes back up and plays the system\'s next one', s.page === 'sys' && s.meta === '一单的一生 · 3 / 4 · 做菜' && s.layers === 1, s); }
  else s = await press('next');

  // the course
  s = await press('next'); check(tag + 'at the last step the button names what comes next', s.meta.includes('4 / 4') && s.next === '下一段：收单 →', s.next);
  check(tag + 'without making the bar taller', s.bar === bar, [bar, s.bar]);
  s = await press('next'); check(tag + 'and leads there, to its opening', s.page === 'mod:desk' && s.meta === '单子怎么排 · 共 3 步' && s.next === '▶|' && !s.items.length, s);
  s = await press('prev'); check(tag + 'going back from an opening leads to the end of the one before', s.page === 'sys' && s.meta.includes('4 / 4'), s);
  await press('next'); await press('next'); await press('next'); s = await press('next'); check(tag + 'the module\'s last step names the next module', s.meta.includes('3 / 3') && s.next === '下一段：厨房 →', s);
  s = await press('next'); check(tag + 'which follows it', s.page === 'mod:kitchen' && s.meta === '厨房里的三站 · 共 2 步', s);
  const place = () => p.evaluate(() => ['in', 'boss'].map(e => [...document.querySelectorAll(`[data-ent="${e}"] rect.slot`)].map(r => getComputedStyle(r).display === 'none' ? 'taken' : 'free').join()).join('|'));
  check(tag + 'a place for an item is drawn where one is left standing, not on a thread that never has any; while one stands there it is not seen', await place() === 'taken|', await place());
  const beside = await p.evaluate(() => { const l = [...document.querySelectorAll('.wl')].find(t => t.textContent === '递进去').getBoundingClientRect(), w = [...document.querySelectorAll('path.wire')].pop(), m = w.getScreenCTM(), q = w.getPointAtLength(w.getTotalLength() / 2); return l.left - (q.x * m.a + m.e); });
  check(tag + 'the words of an upright wire stand beside it', beside > 2, beside);
  await press('next'); s = await press('next'); check(tag + 'after the last scene there is nothing to name: a module without a scene is not part of the course', s.meta.includes('2 / 2') && s.next === '▶|', s);
  check(tag + 'and when it has gone its place is there again, empty', await place() === 'free|', await place());
  s = await press('next'); check(tag + 'the last scene begins again', s.page === 'mod:kitchen' && s.meta.includes('1 / 2'), s);
  s = await press('prev'); check(tag + 'back from the first step is the opening', s.page === 'mod:kitchen' && s.meta.includes('共 2 步'), s);

  // a module without a scene is still its anatomy, and the bar stays with the scene one came from
  await p.evaluate(() => __zoom.goto({type: 'sys'})); await settle(); s = await tap('shelf');
  check(tag + 'a module without a scene shows its anatomy; the bar stays', s.page === 'mod:shelf' && s.meta.startsWith('一单的一生') && !s.ents.length, s);
  s = await press('prev'); check(tag + 'and playing goes back to where it belongs', s.page === 'sys' && s.meta.startsWith('一单的一生 · 3 / 4'), s);
  if (!mobile) {
    await p.keyboard.press('ArrowLeft'); await settle(); await p.keyboard.press('ArrowLeft'); await settle(); await p.keyboard.press('ArrowLeft'); s = await settle(); check(tag + 'the arrow keys walk back to the opening', s.meta.endsWith('共 4 步'), s.meta);
    await p.keyboard.press('ArrowRight'); s = await settle(); check(tag + 'and the first press forward is the first step', s.meta.includes('1 / 4'), s.meta);
    await p.evaluate(() => __zoom.goStep(2)); await settle(); await p.waitForTimeout(1000);   // the picture glides to what the step is about: the cook is on screen then
    const r = await p.evaluate(() => { const q = document.querySelector('[data-ent="cook"] .box').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; });
    await p.mouse.move(...r); await p.mouse.wheel(0, -260); await p.waitForTimeout(500); s = await settle(); check(tag + 'the wheel zooms into the module under the pointer', s.page === 'mod:kitchen', s.page);
    await p.mouse.wheel(0, 260); await p.waitForTimeout(500); s = await settle(); check(tag + 'and out again', s.page === 'sys' && s.meta.includes('3 / 4'), s);
    // by itself: to the end of the scene, and on into the next when asked to
    await p.evaluate(() => __zoom.goStep(3)); await settle(); await p.click('#play'); s = await settle(); const T = await p.textContent('#play');
    check(tag + 'play at the end goes on into the next scene and keeps playing', s.page === 'mod:desk' && T.includes('暂停'), [s.page, T]);
    await p.waitForTimeout(3200); s = await settle(); check(tag + 'its first step comes by itself', s.meta.includes('1 / 3'), s.meta); await p.click('#play');
  }
  // the words on a tag: as wide as they need, and what a step makes of them
  const words = []; await p.evaluate(() => __zoom.goto({type: 'mod', id: 'kitchen'})); await settle(); for (const i of [0, 1]) { await p.evaluate(i => __zoom.goStep(i), i); const q = await settle(); words.push(q.items[0], q.spills.length); }
  check(tag + 'set changes the words on a tag, and the tag is as wide as they need', words.join() === '菜,0,刚炒好的一盘菜,0', words);
  s = await p.evaluate(() => { __zoom.goStep(0) }).then(settle); check(tag + 'and back a step the old words are there again', s.items[0] === '菜', s.items);
  await p.evaluate(() => __zoom.goto({type: 'mod', id: 'desk'})); await settle(); s = await p.evaluate(() => { __zoom.goStep(1) }).then(settle);
  check(tag + 'tags of different widths stand side by side, in a queue and in a row of a map', s.touching === 0 && s.items.join() === '甲,乙,一块很宽的牌子,短,又一块很宽的牌子,窄', [s.touching, s.items]);
  const pale = () => p.evaluate(() => [...document.querySelectorAll('.item')].map(g => `${g.querySelector('text').textContent}:${getComputedStyle(g.querySelector('rect')).opacity}`).join());
  const at2 = await (async () => { await p.evaluate(() => { __zoom.goStep(1) }).then(settle); await p.waitForTimeout(600); return pale(); })(), at3 = await (async () => { await p.evaluate(() => { __zoom.goStep(2) }).then(settle); await p.waitForTimeout(600); return pale(); })();
  check(tag + 'an item is as pale as what it stands on, unless the step does something with it', at2 === '甲:1,乙:1,一块很宽的牌子:1,短:1,又一块很宽的牌子:1,窄:1' && at3 === '乙:1,又一块很宽的牌子:0.32,窄:0.32', [at2, at3]);
  // What is painted, not what the page says of itself: Chrome can paint the text of an SVG at another size than the box it reports. Coming in by the zoom must look the same
  // as just appearing. On a page no mouse has been over, as on a phone: with the mouse there Chrome brings the text up to date by itself.
  const q = await b.newPage(mobile ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true} : {viewport: {width: 1400, height: 860}}); await q.goto('file://' + html); await q.addStyleTag({content: '#hint{display:none}'}); await q.waitForTimeout(700);
  const to = async P => { await q.evaluate(P => __zoom.goto(P), P); await q.waitForTimeout(800); }, desk = {type: 'mod', id: 'desk'};
  const picture = async () => (await q.screenshot({clip: {x: 0, y: 110, width: mobile ? 390 : 1020, height: mobile ? 480 : 540}})).toString('base64');
  const differ = (a, b) => p.evaluate(async L => { const [A, B] = await Promise.all(L.map(async s => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; }));
    let n = 0; for (let k = 0; k < A.length; k += 4) if (Math.max(...[0, 1, 2].map(j => Math.abs(A[k + j] - B[k + j]))) > 48) n++; return n; }, [a, b]);
  await to(desk); const zoomed = await picture(); await to({type: 'card', ids: ['put', 'take'], mod: 'desk'}); await to(desk); const back = await picture(); await to({type: 'mod', id: 'kitchen'}); await to(desk); const faded = await picture(); await q.close();
  const off = [await differ(faded, zoomed), await differ(faded, back)].map(Number); check(tag + 'zoomed into or out to, a scene is painted as it is when it just appears', off.every(n => n < 1000), off);   // the edges of the text differ by a hundred or two; text at the wrong size, by five thousand
  check(tag + 'nothing wider than the screen, no errors', !s.wide && !errs.length, errs);
  await p.close();
}
await b.close();
console.log(`${pass} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
