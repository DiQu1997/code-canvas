// 把一个 3D 场景页走一遍：逐步播放、逐步直达、往回跳、放到一半跳走，核对画面；播放时还核对动画演的是不是事件说的那几件、先后对不对。
//   node tools/walk_scene.cjs <页面.html> [截图目录]
//   截图：<截图目录>/step-NN.png（1440×860，每一步放完时读者看到的画面）
// “画面”= __scene3d.snapshot()，从 3D 物体上读出来的；“状态”= 构建时嵌进页面的 states。
// 用 tools/env.sh 里的 CANVAS_TEST_CHROMIUM 和 NODE_PATH（playwright）。
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');

// 一个状态该画成什么样，写成和 snapshot() 一样的形状。没有 3D 视图的实体只看 Item 在不在它那里
// 分文件的视图各带一份预期，放在 tools/expect/<组>.cjs，导出（都可以不写）：
//   ents:    { <type>: (e, x, { S, st, str, cell }) => 这种实体在 snapshot().ents[id] 里除 vars / items 之外的字段 }
//   slotted: [type…]   Item 贴在它的某个节点上（位置写 [实体, 节点]，同一处的几个不计先后），像 map / tree
//   items:   (d, st, id) => Item 上印着的字 [..]，不归它管就返回 undefined（Item 的新种类用）
//   refs:    { <type>: (e, at) => 指针落在它身上时 snapshot 里读回来的 at }
//   over:    (S, st) => snapshot().over 该是什么（登记了 OVERLAYS 的才写）
const PLUG = fs.readdirSync(path.join(__dirname, 'expect')).filter((f) => f.endsWith('.cjs')).sort().map((f) => require(path.join(__dirname, 'expect', f)));
const P_ENTS = Object.assign({}, ...PLUG.map((p) => p.ents || {})), P_REFS = Object.assign({}, ...PLUG.map((p) => p.refs || {}));
const KNOWN = ['thread', 'external', 'queue', 'stack', 'array', 'map', 'counter', 'capacity', 'tree', 'log', ...Object.keys(P_ENTS)];
const SLOT = ['map', 'tree', ...PLUG.flatMap((p) => p.slotted || [])];
function expected(S, st, step) {
  const ENT = Object.fromEntries(S.entities.map((e) => [e.id, e])), out = { ents: {}, items: {}, ptr: {}, wires: {}, dim: [], fx: 0 };
  const cell = (e, at) => (Array.isArray(at) ? at[0] * e.cols + at[1] : at), str = (v) => String(v ?? '');
  const f = step && step.focus && step.focus.length ? step.focus : null;
  for (const e of S.entities) {
    if (e.type === 'group') continue;
    if (f && !f.includes(e.id)) out.dim.push(e.id);
    const x = st.ent[e.id], o = out.ents[e.id] = { vars: {}, items: [] };
    for (const k in x.vars) if (!k.startsWith('_')) o.vars[k] = str(x.vars[k]);
    const ids = Object.entries(st.loc).filter(([k]) => k.split('/')[0] === e.id).flatMap(([, v]) => v);
    o.items = e.type === 'stack' ? [...ids].reverse() : KNOWN.includes(e.type) && !SLOT.includes(e.type) ? ids : [...ids].sort();
    if (e.type === 'thread') o.state = x.state === 'run' ? '● running' : x.state === 'blocked' ? '‖ blocked' + (x.on ? ' on ' + x.on : '') : '○ ' + (x.on || 'idle');
    if (e.type === 'counter') o.n = x.n + (e.unit ? ' ' + e.unit : '');
    if (e.type === 'array') {
      o.vals = {}; o.who = {};
      x.vals.forEach((v, i) => { if (v) o.vals[i] = str(v.v); const w = (v && v.who) || x.cells[i]; if (w) o.who[i] = w; });
      o.cur = Object.fromEntries(Object.entries(x.cur).map(([k, at]) => [k, cell(e, at)]));
      o.spans = Object.fromEntries(Object.entries(x.spans).map(([k, s]) => [k, [s.row || 0, s.from, s.to, str(s.label)]]));
    }
    if (e.type === 'log') { o.cur = { ...x.cur }; o.spans = Object.fromEntries(Object.entries(x.spans).map(([k, s]) => [k, [0, s.from, s.to, str(s.label)]])); }
    if (e.type === 'capacity') { o.segs = x.segs; o.tally = `剩 ${e.total - x.segs.reduce((a, [, n]) => a + n, 0)} / ${e.total}`; }
    if (P_ENTS[e.type]) Object.assign(o, P_ENTS[e.type](e, x, { S, st, str, cell }));
    if (e.type === 'tree') o.nodes = Object.fromEntries(x.nodes.map((n) => [n.id, [n.parent ?? null, str(n.label), ...(n.note ? [str(n.note)] : []), ...(n.tag ? [str(n.tag)] : [])]]));
  }
  for (const [loc, ids] of Object.entries(st.loc)) for (const id of ids) {
    const [ent, slot] = loc.split('/'), d = { label: id, ...st.item[id] };
    const own = PLUG.map((p) => p.items && p.items(d, st, id)).find((t) => t !== undefined);
    out.items[id] = { at: SLOT.includes(ENT[ent].type) ? [ent, slot] : [ent], text: own || [...(d.kind === 'gray' ? [] : [str(d.label)]), ...(d.kind === 'req' ? [`${d.done || 0} / ${d.total || 1}`] : []), ...(d.tag && d.kind !== 'gray' ? [d.tag] : [])] };
  }
  const ref = ([id, at]) => (at === undefined || !KNOWN.includes(ENT[id].type) ? [id] : [id, P_REFS[ENT[id].type] ? P_REFS[ENT[id].type](ENT[id], at) : ENT[id].type === 'array' ? cell(ENT[id], at) : at]);
  for (const [id, p] of Object.entries(st.ptr)) out.ptr[id] = { from: ref(p.from), to: ref(p.to), label: str(p.label) };
  out.wires = { ...st.wires }; // 场景里写的连线，加上通道自己带出来的两头
  const over = PLUG.filter((p) => p.over).map((p) => p.over(S, st));
  if (over.length) out.over = Object.assign({}, ...over);
  return out;
}
// 两边整理成能直接比的样子：指着整个实体的指针只比实体；一行里几个 Item 的先后不算
function tidy(S, snap, want) {
  const s = JSON.parse(JSON.stringify(snap)), type = Object.fromEntries(S.entities.map((e) => [e.id, e.type]));
  delete s.cam; // 镜头不在状态里，只在“播放到达 = 直接跳到”里比
  for (const id in s.ents) if (!KNOWN.includes(type[id]) || SLOT.includes(type[id])) s.ents[id].items.sort();
  for (const id in s.ptr) for (const k of ['from', 'to']) if (want.ptr[id] && want.ptr[id][k].length === 1) s.ptr[id][k].length = 1;
  return s;
}
// 一拍里：该演的事件都有动画声明演了它，同一样东西的几件事按先后开始。said：播放器记下的 [{ i 第几条事件, ev, at 毫秒 }]
// 没有 ent 的事件按它说的是什么分：Item 的广播和归还、Future、线程、跨机器的调用（只有调用的 id）、并排比（两边 a / b）
const kindOf = (S, q) => (q.ent ? S.entities.find((e) => e.id === q.ent).type : ['fanned', 'unborrowed'].includes(q.ev) ? 'item' : q.item ? 'future' : q.who ? 'thread' : q.id ? 'call' : 'pair') + '.' + q.ev;
// 说的东西到这一拍结束时已经不在了（图的节点先因为断了边换层、同一拍又摘掉）：没有东西可演，不算漏
const gone = (q, st) => q.ev === 'relayered' && Object.keys(q.layers).every((id) => !st.ent[q.ent].nodes.some((n) => n.id === id));
function unplayed(S, st, events, said, quiet, where) {
  const bad = said.filter((t) => t.i < 0).map((t) => `${where}：动画说在演 ${t.ev}，但它不是这一拍的事件`), before = {};
  events.forEach((q, i) => {
    const kind = kindOf(S, q), at = Math.min(...said.filter((t) => t.i === i).map((t) => t.at)), one = `第 ${i + 1} 条事件 ${kind} ${JSON.stringify(q)}`, who = q.ent || q.item || q.who || q.id || '并排比', pre = before[who];
    if (quiet[kind]) { if (at < Infinity) bad.push(`${where}，${one}：在"不演的事件"表里，却有动画声明演了它`); return; }
    if (at === Infinity) { if (!gone(q, st)) bad.push(`${where}，${one}：没有动画演它`); return; }
    if (pre && at < pre.at) bad.push(`${where}，${one}：顺序反了，它从 ${at} 毫秒开始演，排在它前面的${pre.one} 到 ${pre.at} 毫秒才开始`);
    if (!pre || at > pre.at) before[who] = { at, one };
  });
  return bad;
}
const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k])])) : v);
function diff(a, b, at = '') {
  if (JSON.stringify(plain(a)) === JSON.stringify(plain(b))) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], at + '.' + k));
  return [`${at.slice(1)}：画面 ${JSON.stringify(a)}，应当 ${JSON.stringify(b)}`];
}

(async () => {
  const [html, out] = process.argv.slice(2);
  if (out) fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  let pass = 0, fail = 0;
  const check = (name, bad) => { if (bad.length) { fail++; console.log(`FAIL ${name}\n     ${bad.slice(0, 6).join('\n     ')}`); } else { pass++; console.log('PASS ' + name); } };
  await page.goto('file://' + path.resolve(html));
  await page.waitForFunction(() => window.__scene3d && window.__scene3d.ready, null, { timeout: 60000 });
  const { scene: S, states, events } = await page.evaluate(() => JSON.parse(document.getElementById('scene-data').textContent));
  const last = []; S.steps.reduce((n, s) => (last.push(n + (s.beats || []).length), last[last.length - 1]), 0);
  const N = S.steps.length, nn = (i) => String(i + 1).padStart(2, '0');
  const snap = () => page.evaluate(() => window.__scene3d.snapshot());
  const go = (i) => page.evaluate((k) => window.__scene3d.go(k), i), jump = (i) => page.evaluate((k) => window.__scene3d.jump(k), i);
  const paint = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const versus = (got, i) => { const want = expected(S, states[i < 0 ? 0 : last[i]], S.steps[i]); return diff(tidy(S, got, want), want); };

  check(`一共 ${N} 步`, (await page.evaluate(() => window.__scene3d.steps)) === N ? [] : ['步数不对']);
  check('开场：3D 的画面 = 构建时的状态', versus(await snap(), -1));
  const played = [], told = () => page.evaluate(() => window.__scene3d.told()), quiet = await page.evaluate(() => window.__scene3d.quiet), seen = {}; // seen：每种事件演过几次
  for (let i = 0; i < N; i++) {
    await go(i); await paint();
    const said = await told(), first = last[i] - said.length, count = (S.steps[i].beats || []).length;
    played.push(await snap());
    if (out) await page.screenshot({ path: path.join(out, `step-${nn(i)}.png`) });
    const panel = await page.evaluate(() => [window.__scene3d.at(), document.querySelector('#text').textContent, document.querySelector('#value').textContent]);
    check(`第 ${i + 1} 步，播放：3D 的画面 = 构建时的状态`, [...versus(played[i], i), ...diff(panel, [i, S.steps[i].text, S.steps[i].value || ''], '.面板')]);
    check(`第 ${i + 1} 步，播放：该演的事件都演了、先后对`, [...diff(said.length, count, '.放了几拍'), ...said.flatMap((t, b) => unplayed(S, states[first + b + 1], events[first + b + 1], t, quiet, `第 ${b + 1} 拍`))]);
    said.forEach((t, b) => events[first + b + 1].forEach((q, k) => { const kind = kindOf(S, q); seen[kind] = (seen[kind] || 0) + t.some((v) => v.i === k); }));
  }
  for (let i = 0; i < N; i++) {
    await jump(i);
    const got = await snap();
    check(`第 ${i + 1} 步，直达：3D 的画面 = 构建时的状态，什么都没演`, [...versus(got, i), ...diff(await told(), [], '.演了')]);
    check(`第 ${i + 1} 步：播放到达 = 直接跳到`, diff(played[i], got));
  }
  for (let i = N - 1; i > 0; i -= 3) { await go(i - 1); check(`从后面退回第 ${i} 步，没有残影`, diff(await snap(), played[i - 1])); }
  // 放到一半走开：每一步都打断一次，去处轮流是 跳到开头附近 / 退一步 / 接着点下一步
  for (let i = 0; i < N; i++) {
    const to = [Math.floor(i / 2), Math.max(0, i - 1), Math.min(N - 1, i + 1)][i % 3], ms = [120, 500, 900, 1400][i % 4];
    await jump(i - 1);
    await page.evaluate(([k, wait, t]) => { window.__scene3d.go(k); return new Promise((r) => setTimeout(r, wait)).then(() => window.__scene3d.go(t)); }, [i, ms, to]);
    await page.waitForTimeout(400);
    check(`第 ${i + 1} 步放了 ${ms} 毫秒时去第 ${to + 1} 步，没有残影`, diff(await snap(), played[to]));
  }
  await jump(0); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(100);
  const right = await page.evaluate(() => window.__scene3d.at());
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(100);
  check('键盘左右键', diff([right, await page.evaluate(() => window.__scene3d.at())], [Math.min(1, N - 1), 0], '.在第几步'));
  check('全程没有页面报错', [...new Set([...errs, ...(await page.evaluate(() => window.__scene3d.errors))])]);
  await browser.close();
  if (process.env.WALK_COVER) fs.writeFileSync(process.env.WALK_COVER, JSON.stringify({ quiet, seen })); // walk_cases.sh 汇总用：每种事件演过几次（0 = 出现了没演）
  console.log(`${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
