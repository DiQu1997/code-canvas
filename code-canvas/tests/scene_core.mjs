// The rules of the scene tools (sceneCore in template/zoom.html) stand on their own: they run in Node without a page, and the page plays
// exactly what they work out. Usage: node tests/scene_core.mjs
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { runInNewContext } from 'vm';
import { coreText, replay } from '../scene_core.mjs';
const { chromium } = await import(process.env.CANVAS_TEST_PW || 'playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url))), read = f => readFileSync(join(root, f), 'utf8'), json = v => JSON.stringify(v);
let pass = 0, fails = 0; const check = (n, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || got === undefined ? '' : '  → ' + json(got))); ok ? pass++ : fails++; };
const template = read('template/zoom.html'), fixture = n => JSON.parse(read(`tests/fixtures/zoom-${n}.json`));
const SCENES = Object.fromEntries(['kafka', 'radix', 'toolbox', 'toolbox-wait', 'toolbox-time', 'toolbox-links', 'toolbox-bytes', 'toolbox-math', 'toolbox-flow', 'toolbox-share', 'toolbox-rpc'].map(n => [n, fixture(n).scene]));
SCENES.vllm = JSON.parse(read('scenes/vllm.json'));

/* ---- the text ---- */
const marks = ['/*SCENE_CORE_BEGIN*/', '/*SCENE_CORE_END*/'].map(m => template.split(m).length - 1);
check('each marker stands in the template exactly once', json(marks) === '[1,1]', marks);
const code = coreText().replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, ''), page = code.match(/\b(document|window|matchMedia|svg|getTotalLength|getAttribute|setAttribute|E\(|tw\()/g);
check('the core names nothing of the page, no drawing and no text width', !page, page);
// an empty context has the language itself and nothing else: no document, no window, no timers
const alone = Object.entries(SCENES).filter(([, s]) => runInNewContext(`'use strict';${coreText()}JSON.stringify(sceneCore(JSON.parse(text)).replay())`, {text: json(s)}) !== json(replay(s))).map(([n]) => n);
check('it runs with nothing but the language around it, with the same result', !alone.length, alone);

/* ---- Node and the page ---- */
const wait = fixture('toolbox-wait'), file = join(mkdtempSync(join(tmpdir(), 'canvas-scene-core-')), 'wait.html');
writeFileSync(file, template.replace('/*ZOOM_DATA*/null', () => json(wait).replace(/<\//g, '<\\/')));
const b = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? {executablePath: process.env.CANVAS_TEST_CHROMIUM} : {});
const p = await b.newPage({viewport: {width: 1400, height: 860}}), errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('file://' + file); await p.waitForTimeout(500);
for (const [name, scene] of Object.entries(SCENES)) {
  const before = json(scene), a = json(replay(scene)), again = json(replay(scene)), there = await p.evaluate(sc => JSON.stringify(__zoom.replay(sc)), scene), n = JSON.parse(a).length;
  check(`${name}: ${n} states, the same twice, and the scene is left as it was`, a === again && json(scene) === before && n === scene.steps.length + 1);
  check(`${name}: the page works out the same states`, a === there);
}

/* ---- what the page plays ---- */
// read off the picture: who holds, who waits (in line), what a thread's badge, a timer's face and a future say
const seen = () => Object.fromEntries([...document.querySelectorAll('[data-ent]')].map(e => { const all = [...e.querySelectorAll('.plate')], who = r => all.filter(q => q.dataset.role === r), line = q => +(q.querySelector('.ord')?.textContent || 0);
  return [e.dataset.ent, {chip: e.querySelector('.chip text')?.textContent, hold: who('hold').map(q => q.dataset.who).sort(), wait: who('wait').sort((a, b) => line(a) - line(b)).map(q => q.dataset.who), send: who('send').map(q => q.dataset.who), recv: who('recv').map(q => q.dataset.who).sort(),
    timer: e.querySelector('.tmx')?.textContent}]; }).concat([['futures', [...document.querySelectorAll('.item[data-fut]')].map(g => g.querySelector('text').textContent.split(' ')[0] + ' ' + g.dataset.fut).sort()]]));
// the same, from a state
const told = (scene, s) => Object.fromEntries(scene.entities.map(e => { const x = s.ent[e.id], who = L => (L || []).map(q => q.who), bell = e.type === 'lock' || e.type === 'bell';
  return [e.id, {chip: e.type !== 'thread' ? undefined : x.state === 'run' ? '● running' : x.state === 'blocked' ? '‖ blocked' + (x.on ? ' on ' + x.on : '') : '○ ' + (x.on || 'idle'), hold: who(x.held).sort(), wait: bell ? who(x.waitq) : [], send: who(x.sendq).slice(0, 1), recv: who(x.recvq).sort(),
    timer: e.type !== 'timer' ? undefined : x.armed ? String(x.for) : '空闲'}]; }).concat([['futures', Object.entries(s.item).filter(([, v]) => v.fut).map(([k, v]) => (v.label || k) + ' ' + v.fut.s).sort()]]));
const states = replay(wait.scene), off = [], kinds = new Set();
for (let i = 0; i < wait.scene.steps.length; i++) {
  await p.evaluate(k => { __zoom.goStep(k); }, i);
  for (let t = 0; t < 200; t++) { await p.waitForTimeout(60); if (!(await p.evaluate(() => __zoom.busy()))) break; }
  await p.waitForTimeout(1000);                              // plates that were let go fade out
  const a = JSON.parse(json(await p.evaluate(seen))), c = JSON.parse(json(told(wait.scene, states[i + 1])));
  for (const k in c) { if (json(a[k]) !== json(c[k])) off.push([i + 1, k, a[k], c[k]]); for (const f in c[k]) if (Array.isArray(c[k]) || c[k][f].length) kinds.add(Array.isArray(c[k]) ? k : f); }
}
check(`toolbox-wait: after each of the ${wait.scene.steps.length} steps the picture says what the state says (${[...kinds].sort().join(', ')})`, !off.length && [...kinds].sort().join() === 'chip,futures,hold,send,timer,wait', off.length ? off.slice(0, 3) : [...kinds]);
check('the states the page played from are those of the core, and drawing them all changed none', await p.evaluate(() => JSON.stringify(__zoom.cur().scene.snaps)) === json(states));
check('no error on the page', !errs.length, errs);
await b.close();
console.log(`${pass} PASS, ${fails} FAIL`);
process.exit(fails ? 1 : 0);
