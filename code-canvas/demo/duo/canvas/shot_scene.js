// shot_scene.js —— 机器图（scene.html）的自检 + 固定一组截图
// 用法：node shot_scene.js <scene.html> <输出目录> [--check] [--dsf2] [--steps] [--node <节点id>] [--all]
//   --check  只做机械排版检查（不截图、不点交互，几秒钟）—— 改坐标时反复跑这个，不花看图的钱
//   --node   查下层某个节点（不写就是顶层）：它有机器图就全套检查；是源码页 / 文字页就只截图。截图文件名前面带上节点 id
//   --all    顶层和每个下层节点各查一遍（「未展开」的空页跳过）
// 做四件事：① 交互自检（图层 / 说明卡 / 推演，桌面 1440×900 + 手机 390×844 带触摸）
//          ② 机械排版检查（线标签压框、线穿过别的框、框里放不下、字被截断）—— 打印成 LAYOUT 行
//          ③ 固定 8 张截图（d1~d5 桌面，p1~p3 手机）；--steps 额外把每一步推演各截一张
//          ④ 图上有「钻进去」时：真点一次，看是不是到了下层、下层是不是空页、能不能回来（多截 d6 / p4 两张）
//          ⑥ 形状和线（见 shapes）：不同 kind 的框轮廓不同、读写数据的线和别的线不同、线标签不是小方框、箭头接在轮廓上
//          ⑤ 每个节点打开后先查「量到的位置 = 点得中的位置」（见 geom）—— 这条是查舞台自己的，报 FAIL 不是内容的错
//   --dsf2   按两倍屏幕密度跑（截图给人看时用；交互和 ⑤ 在两种密度下都该过）
// 只在无头 Chromium 里跑：iOS Safari 的手势和渲染这里验不到。
// 找不到 playwright 包 / 它带的浏览器时，和 tests/ 一样用环境变量指：CANVAS_TEST_PW（包路径）、CANVAS_TEST_CHROMIUM（浏览器可执行文件）
const { chromium } = require(process.env.CANVAS_TEST_PW || 'playwright');
const path = require('path'), fs = require('fs');
const argv = process.argv.slice(2), pos = [], flags = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--node') flags.node = argv[++i];
  else if (argv[i].slice(0, 2) === '--') flags[argv[i].slice(2)] = true;
  else pos.push(argv[i]);
}
const [file, outDir] = pos;
const DSF = flags.dsf2 ? 2 : 1, ALL = !!flags.steps, CHECK = !!flags.check, EVERY = !!flags.all;
if (!file || !outDir || flags.node === undefined && argv.indexOf('--node') >= 0) { console.error('用法：node shot_scene.js <scene.html> <输出目录> [--check] [--dsf2] [--steps] [--node <节点id>] [--all]'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const base = 'file://' + path.resolve(file);
let NODE = null;      // 正在查哪个节点的机器图；null = 顶层
const url = () => base + (NODE ? '#/' + NODE : '');
const tg = t => NODE ? t + ' · ' + NODE : t;
let pass = 0, fail = 0; const lay = new Map(), seen = {};
function ok(c, msg, extra) { if (NODE) msg = msg.replace(/^\[(桌面|手机)\]/, '[$1 · ' + NODE + ']'); if (c) { pass++; console.log('PASS ' + msg); } else { fail++; console.log('FAIL ' + msg + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); } }
function listen(page, errs) {
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
}
async function settle(page, extra) {
  await page.waitForTimeout(90);
  await page.evaluate(() => { window.__lt = null; window.__ln = 0; });
  await page.waitForFunction(() => {
    const c = window.__cv; if (!c || c.flying()) { window.__ln = 0; return false; }
    const t = c.t(), k = [t.x.toFixed(2), t.y.toFixed(2), t.k.toFixed(5)].join();
    window.__ln = window.__lt === k ? window.__ln + 1 : 0; window.__lt = k; return window.__ln >= 2;
  }, null, { polling: 140, timeout: 9000 });
  await page.waitForTimeout(extra == null ? 450 : extra);
}
const sc = page => page.evaluate(() => window.__cv.scene.get());
const rect = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
const shot = (page, name) => CHECK ? null : page.screenshot({ path: path.join(outDir, (NODE ? NODE + '-' : '') + name + '.png') });

// 机械排版检查：在页面里量真实像素
async function layout(page, vp, where) {
  (seen[vp] = seen[vp] || []).push(where);
  const out = await page.evaluate(() => {
    const s = window.__cv.scene.get(), fig = document.querySelector('.nf.cur > .card .scn'), out = [];
    if (!s || !fig) return out;
    const R = e => e.getBoundingClientRect();
    const hit = (a, b, pad) => a.left < b.right - pad && a.right > b.left + pad && a.top < b.bottom - pad && a.bottom > b.top + pad;
    const parts = [...fig.querySelectorAll('.pt')], labels = [...fig.querySelectorAll('.wl')], box = R(fig.querySelector('.sci'));
    labels.forEach(l => { const r = R(l); if (r.left < box.left - 2 || r.right > box.right + 2 || r.top < box.top - 2 || r.bottom > box.bottom + 2) out.push('线标签「' + l.dataset.w + '」伸到画幅外面了'); });
    labels.forEach(l => parts.forEach(p => { if (hit(R(l), R(p), 2)) out.push('线标签「' + l.dataset.w + '」压在部件「' + p.dataset.p + '」上'); }));
    labels.forEach((l, i) => labels.slice(i + 1).forEach(m => { if (hit(R(l), R(m), 2)) out.push('线标签「' + l.dataset.w + '」和「' + m.dataset.w + '」叠在一起'); }));
    parts.forEach(p => {
      const id = p.dataset.p, g = p.querySelector('.ptg'), t = p.querySelector('.pts'), h = p.querySelector('.pth');
      if (g && g.firstElementChild && (g.scrollHeight > g.clientHeight + 1 || g.scrollWidth > g.clientWidth + 1)) out.push('部件「' + id + '」框里的小图放不下（框太小或小图太大）');
      if (g && g.firstElementChild && g.clientHeight < 8) out.push('部件「' + id + '」的小图被挤没了（框太矮）');
      if (t && t.scrollHeight > t.clientHeight + 1) out.push('部件「' + id + '」框底那句话超过两行被截断');
      if (h && h.scrollWidth > h.clientWidth + 1) out.push('部件「' + id + '」的名字一行放不下');
    });
    // 形状伸出框外的那一截（圆柱的盖和底、判断框的尖、外部框的竖杠、文档的波浪底）
    parts.forEach(p => {
      const b = p.querySelector(':scope > svg.psh .shb'); if (!b) return;
      const r = R(b), pr = R(p);
      parts.forEach(q => { if (q !== p && hit(r, R(q), 1)) out.push('部件「' + p.dataset.p + '」伸出框外的形状压到了部件「' + q.dataset.p + '」'); });
      labels.forEach(l => { const lr = R(l); if (hit(lr, r, 2) && !hit(lr, pr, 2)) out.push('线标签「' + l.dataset.w + '」压在部件「' + p.dataset.p + '」伸出框外的形状上'); });
    });
    fig.querySelectorAll('.wr').forEach(g => {
      const id = g.dataset.w, ends = s.ends[id] || [], p = g.querySelector('.wp'), L = p.getTotalLength(), m = p.getScreenCTM(), bad = {};
      for (let i = 1; i < 28; i++) {
        const q = p.getPointAtLength(L * i / 28), x = m.a * q.x + m.c * q.y + m.e, y = m.b * q.x + m.d * q.y + m.f;
        parts.forEach(pt => { if (ends.indexOf(pt.dataset.p) >= 0) return; const r = R(pt); if (x > r.left + 2 && x < r.right - 2 && y > r.top + 2 && y < r.bottom - 2) bad[pt.dataset.p] = 1; });
      }
      Object.keys(bad).forEach(k => out.push('连线「' + id + '」从部件「' + k + '」身上穿过去了'));
    });
    return out;
  });
  out.forEach(m => { const k = '[' + vp + '] ' + m; if (!lay.has(k)) lay.set(k, { vp, at: [] }); const a = lay.get(k).at; if (a.indexOf(where) < 0) a.push(where); });
}
// 形状和线：作者嫌「所有的都是一个小方块和简单的线条」。在主流程图层、没进推演时量：
//   ① 不同种类（kind）的部件，轮廓真的不一样（在框外 / 框角上打一圈探针，看点落不落在画出来的形状里）
//   ② 读写数据的线（碰到 store 的）和别的线，画出来不是同一个样子
//   ③ 线上的字不是一个个带边框的小方块
//   ④ 每支箭头的尖都正好落在目标部件的轮廓上（形状鼓出框外时，线要跟着接到轮廓上，不能扎进去或悬空）
// 另外 layout() 里查：部件伸出框外的形状不压到别的部件、不被线标签压住
const SHP_IN = `window.__shpIn = (p, x, y, edge) => {   // (x, y) 是部件框自己的坐标（左上角 = 0,0，未缩放）
  const sv = p.querySelector(':scope > svg.psh');
  if (sv) {
    const pt = sv.createSVGPoint(); pt.x = x; pt.y = y;
    return [...sv.querySelectorAll('.shb,.shx')].some(e => (!e.classList.contains('shx') && e.isPointInFill(pt)) || (edge && e.isPointInStroke(pt)));
  }
  const w = p.offsetWidth, h = p.offsetHeight, r = parseFloat(getComputedStyle(p).borderTopLeftRadius) || 0;
  if (x < 0 || y < 0 || x > w || y > h) return false;
  const cx = Math.min(Math.max(x, r), w - r), cy = Math.min(Math.max(y, r), h - r);
  return (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r + .01;
};`;
async function shapes(page, vp) {
  await page.evaluate(SHP_IN);
  const r = await page.evaluate(() => {
    const fig = document.querySelector('.nf.cur > .card .scn'), s = window.__cv.scene.get(), out = { sig: {}, bad: [], wires: {}, lab: [], n: 0 };
    if (!fig || !s) return null;
    const inn = window.__shpIn, parts = [...fig.querySelectorAll('.pt')], kind = p => ([...p.classList].find(c => c.slice(0, 2) === 'k-') || 'k-act').slice(2), byId = {};
    parts.forEach(p => {
      byId[p.dataset.p] = p; const k = kind(p), w = p.offsetWidth, h = p.offsetHeight;
      if (out.sig[k]) return;
      const pr = [[-4.5, h / 2], [-5, h / 2], [w + 5, h / 2], [w / 2, -3], [w / 2, h + 3], [w / 4, h + 6], [2, 2], [w - 2, 2], [2, h - 2], [w - 2, h - 2], [3, h * .85], [w - 3, h * .15], [w / 2, h / 2]];
      out.sig[k] = pr.map(q => inn(p, q[0], q[1], true) ? 1 : 0).join('');
    });
    fig.querySelectorAll('.wr').forEach(g => {
      const e = s.ends[g.dataset.w] || [], dat = e.some(i => byId[i] && kind(byId[i]) === 'store'), wp = g.querySelector('.wp'), wb = g.querySelector('.wb');
      const key = getComputedStyle(wp).stroke + '|' + getComputedStyle(wp).strokeWidth + '|' + (wb && +getComputedStyle(wb).opacity > 0 ? 'pipe' : '');
      (out.wires[dat ? 'dat' : 'other'] = out.wires[dat ? 'dat' : 'other'] || new Set()).add(key);
      if (!e[1] || e[0] === e[1] || !byId[e[1]]) return;
      // 箭头尖 = 多边形第一个点；离开目标的方向 = 尖 → 缺口（第三个点），老样式没缺口就用底边中点
      const P = g.querySelector('.wa').points, tip = P.getItem(0), back = P.numberOfItems >= 4 ? P.getItem(2) : { x: (P.getItem(1).x + P.getItem(2).x) / 2, y: (P.getItem(1).y + P.getItem(2).y) / 2 };
      let nx = back.x - tip.x, ny = back.y - tip.y; const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
      const t = byId[e[1]], lx = tip.x - t.offsetLeft, ly = tip.y - t.offsetTop;
      let touch = false; for (let d = 0; d <= 3; d += .5) if (inn(t, lx - nx * d, ly - ny * d, true)) { touch = true; break; }
      const deep = inn(t, lx + nx * 3, ly + ny * 3, false);
      out.n++;
      if (!touch || deep) out.bad.push(g.dataset.w + (touch ? '：箭头尖往外 3px 还在「' + e[1] + '」的形状里（扎进去了）' : '：箭头尖离「' + e[1] + '」的轮廓超过 3px（悬空）'));
    });
    out.wires = { dat: [...(out.wires.dat || [])], other: [...(out.wires.other || [])] };
    fig.querySelectorAll('.wl').forEach(l => { const cs = getComputedStyle(l), a = (cs.borderTopColor.match(/[\d.]+/g) || []).map(Number); if (parseFloat(cs.borderTopWidth) > 0 && (a.length < 4 || a[3] > 0)) out.lab.push(l.dataset.w); });
    return out;
  });
  if (!r) return;
  const ks = Object.keys(r.sig), same = [];
  ks.forEach((a, i) => ks.slice(i + 1).forEach(b => { if (r.sig[a] === r.sig[b]) same.push(a + '=' + b); }));
  if (ks.length > 1) ok(same.length === 0, '[' + vp + '] 不同种类的部件画成不同的形状（' + ks.join(' / ') + '）', { 轮廓一样的: same, 探针: r.sig });
  if (r.wires.dat.length && r.wires.other.length) ok(!r.wires.dat.some(k => r.wires.other.indexOf(k) >= 0), '[' + vp + '] 读写数据的线（碰到 store）和别的线画得不一样', r.wires);
  ok(r.lab.length === 0, '[' + vp + '] 线上的字不是带边框的小方块', r.lab.slice(0, 5));
  if (r.n) ok(r.bad.length === 0, '[' + vp + '] 每支箭头的尖都落在目标部件的轮廓上（' + r.n + ' 条线）', r.bad.slice(0, 4));
}
async function allLayouts(page, tag, s) {
  for (const l of ['main', 'why', 'trap']) { await page.evaluate(x => window.__cv.scene.lens(x), l); await page.waitForTimeout(60); await layout(page, tag, ({ main: '主流程', why: '为什么', trap: '易混点' })[l] + '图层'); }
  await page.evaluate(() => window.__cv.scene.lens('main'));
  for (let i = 0; i < s.n; i++) { await page.evaluate(x => window.__cv.scene.step(x), i); await page.waitForTimeout(60); await layout(page, tag, '第 ' + (i + 1) + ' 步'); }
  await page.evaluate(() => window.__cv.scene.step(-1)); await settle(page, 200);
}

// 「量到的位置」是不是「点得中的位置」：抽当前页里几个看得见的可点元素，从它量到的矩形中心往上下左右各扫一遍，
// 看真正能点中它的范围有没有跑到矩形外面去。页面是一层套一层缩小摆进去的，浏览器画一页时会把它的落点取整，
// 排版位置要是带小数，放大几十上百倍以后「量到的」和「画出来的」能差几十像素：镜头停歪、按量到的位置点会点空。
// 舞台已经把落点补成整数（template_zoom.html 的 snapAll），这一条是防它再坏。每个节点、每种屏幕密度都查。
async function geom(page, vp) {
  const r = await page.evaluate(() => {
    const f = document.querySelector('.nf.cur'), W = document.getElementById('world'), vw = innerWidth, vh = innerHeight, out = { n: 0, bad: [] };
    const pick = sel => [...f.querySelectorAll(sel)].filter(e => e.closest('.nf') === f);
    let els = pick('.pt,.wl,a.ref,a.cm,.q,button.tgl,.sx,summary');
    if (els.length < 3) els = els.concat(pick(':scope > .card > *, :scope > .kz > .kzh'));
    for (const e of els) {
      if (out.n >= 6) break;
      const b = e.getBoundingClientRect();
      if (b.width < 8 || b.height < 8 || b.left < 2 || b.top < 50 || b.right > vw - 2 || b.bottom > vh - 2) continue;
      const cx = b.left + b.width / 2, cy = b.top + b.height / 2, c = document.elementFromPoint(cx, cy);
      if (c && !W.contains(c)) continue;                        // 被固定面板盖住的不算
      const scan = (ax, half, oy) => {
        let lo = null, hi = null;
        for (let d = -Math.ceil(half) - 160; d <= Math.ceil(half) + 160; d++) { const t = document.elementFromPoint(cx + (ax ? 0 : d), cy + (ax ? d : oy)); if (t && e.contains(t)) { if (lo === null) lo = d; hi = d; } }
        return lo === null ? null : [lo, hi];
      };
      // 先竖着扫出「真正点得中的那一段」，再在那一段的正中间横着扫
      const y = scan(1, b.height / 2, 0), x = y ? scan(0, b.width / 2, (y[0] + y[1]) / 2) : null, nm = e.tagName.toLowerCase() + (e.classList[0] ? '.' + e.classList[0] : '');
      const inY = y && y[0] >= -b.height / 2 - 2 && y[1] <= b.height / 2 + 2, inX = x && x[0] >= -b.width / 2 - 2 && x[1] <= b.width / 2 + 2;
      if (c && !e.contains(c) && inY && inX) continue;          // 中心被页面里别的东西压住、其余都在矩形里：是遮挡，不是位置偏
      out.n++;
      if (!y || !x) { out.bad.push(nm + '：从量到的中心往上下 160px 都点不中它'); continue; }
      if (!inY || !inX) out.bad.push(nm + '：点得中的位置比量到的位置偏了 竖向 ' + ((y[0] + y[1]) / 2) + 'px、横向 ' + ((x[0] + x[1]) / 2) + 'px（这一页放大 ' + Math.round(window.__cv.t().k * 10) / 10 + ' 倍）');
    }
    return out;
  });
  if (!r.n) { console.log('INFO [' + tg(vp) + '] 这一页当前屏里没有可抽查的元素，「量到的位置 = 点得中的位置」没查'); return; }
  ok(r.bad.length === 0, '[' + vp + '] 量到的位置就是点得中的位置（抽了 ' + r.n + ' 个元素，上下左右各扫一遍）', r.bad.slice(0, 3));
}

// 钉在代码行上的批注：默认收起（不占正文的行距），那几行染色可点；点开像 PDF 便签浮在那几行旁边、不把下面的代码挤开；能关掉。
// 查的是当前页卡片里第一处「屏幕上看得见」的带批注代码行；这一页没有带批注的代码就只打一行 INFO。
async function codeNotes(page, vp, touch, errs) {
  const S = '.nf.cur > .card figure.code';
  const st = await page.evaluate(S => {
    const ns = [...document.querySelectorAll(S + ' .cb .note')], ls = [...document.querySelectorAll(S + ' .cl.hl')];
    if (!ns.length) return null;
    const shown = ns.filter(n => n.getBoundingClientRect().height > 0).length, vh = innerHeight;
    const bad = ls.filter(l => !l.classList.contains('nl')).length;
    const vis = ls.filter(l => { const r = l.getBoundingClientRect(); return r.top > 70 && r.bottom < vh - 260 && r.height > 4 && r.left >= 0 && r.right <= innerWidth; });
    vis.forEach((l, i) => l.dataset.ck = i ? '' : '1');
    return { n: ns.length, shown, lines: ls.length, notClickable: bad, marks: document.querySelectorAll(S + ' .nmk').length, vis: vis.length };
  }, S);
  if (!st) { console.log('INFO [' + tg(vp) + '] 这一页没有钉在代码行上的批注，「批注收起 / 点开」没查'); return; }
  ok(st.shown === 0, '[' + vp + '] 代码批注默认收起，不夹在代码中间（' + st.n + ' 条）', st);
  ok(st.notClickable === 0 && st.marks > 0, '[' + vp + '] 有批注的行染色、可点、行尾有「注」标记', st);
  if (!st.vis) { console.log('INFO [' + tg(vp) + '] 当前屏里没有带批注的代码行，「点开便签」没查'); return; }
  const L = S + ' .cl[data-ck="1"]';
  const before = await page.evaluate(([S, L]) => { const c = [...document.querySelectorAll(S + ' .cl')].pop(); return c.getBoundingClientRect().top - document.querySelector(L).getBoundingClientRect().top; }, [S, L]);
  if (touch) await page.tap(L); else await page.click(L);
  await settle(page, 300);
  const o = await page.evaluate(([S, L]) => {
    const l = document.querySelector(L), k = (l.dataset.nk || '').split(' ')[0], n = k && document.querySelector('.nf.cur > .card [id="nt-' + k + '"]');
    if (!n) return { h: 0, missing: '这一行没标它的批注（data-nk）' };
    // 便签挂在这条批注管的那几行（被点亮的 .on）的最后一行下面
    const r = n.getBoundingClientRect(), lr = l.getBoundingClientRect(), c = [...document.querySelectorAll(S + ' .cl')].pop();
    const end = Math.max(...[...l.closest('figure').querySelectorAll('.cl.on')].map(x => x.getBoundingClientRect().bottom), lr.bottom);
    return { h: r.height, pos: getComputedStyle(n).position, top: r.top, bottom: r.bottom, left: r.left, right: r.right, lineBottom: end, lineTop: lr.top, lastLine: c.getBoundingClientRect().top, vw: innerWidth, vh: innerHeight, on: l.classList.contains('on') };
  }, [S, L]);
  ok(o.h > 10 && o.on, '[' + vp + '] ' + (touch ? '点' : '单击') + '带批注的行 → 批注便签弹出来、那几行加深', o);
  ok(o.pos === 'absolute' && Math.abs((o.lastLine - o.lineTop) - before) < 1, '[' + vp + '] 便签浮在代码上，不把下面的代码挤开', Object.assign({ before }, o));
  ok(o.top >= o.lineBottom - 3 && o.top <= o.lineBottom + 40, '[' + vp + '] 便签贴着被点的那几行', o);
  ok(o.left >= 0 && o.right <= o.vw && o.top >= 48 && o.bottom <= o.vh, '[' + vp + '] 便签整个在屏幕里', o);
  await shot(page, (vp === '手机' ? 'p' : 'd') + '-note-open');
  const nx = await page.$('.nf.cur > .card .cb .note.pop .nx');
  if (nx) { if (touch) await nx.tap(); else await nx.click(); }
  await page.waitForTimeout(150);
  const left = await page.evaluate(S => [...document.querySelectorAll(S + ' .cb .note')].filter(n => n.getBoundingClientRect().height > 0).length, S);
  ok(!!nx && left === 0, '[' + vp + '] 点便签上的 ✕ 收起', { nx: !!nx, left });
  ok(errs.length === 0, '[' + vp + '] 批注便签没有 JS 报错', errs.slice(0, 3));
}

// 没有机器图的下层页（源码页 / 文字页）：只看是不是空页、有没有报错，截一张（手机截整页）
async function plain(page, vp, name, errs) {
  const st = await page.evaluate(() => { const f = document.querySelector('.nf.cur'); return { stub: f.classList.contains('stub'), code: f.querySelectorAll(':scope > .card figure.code').length }; });
  console.log('INFO [' + tg(vp) + '] 这一页没有机器图（源码页 / 文字页），只截图：代码块 ' + st.code + ' 段');
  ok(!st.stub, '[' + vp + '] 这一页有内容（不是「未展开」的空页）');
  ok(errs.length === 0, '[' + vp + '] 没有 JS 报错', errs.slice(0, 3));
  if (!CHECK) await page.screenshot({ path: path.join(outDir, NODE + '-' + name + '.png'), fullPage: vp === '手机' });
}

// 「钻进去」：把每张说明卡打开看一眼有没有按钮；有的话真点第一个，看到没到下层、下层是不是空页、回不回得来
async function dive(page, vp, s, touch) {
  const here = await page.evaluate(() => window.__cv.cur()), gos = {};
  for (const id of s.ids) {
    await page.evaluate(x => window.__cv.scene.open(x), id); await page.waitForTimeout(40);
    const g = await page.evaluate(() => [...document.querySelectorAll('#xp .xgo[data-go]')].map(e => e.dataset.go));
    if (g.length) gos[id] = g;
  }
  await page.evaluate(() => window.__cv.scene.close()); await settle(page, 150);
  const from = Object.keys(gos);
  if (!from.length) { console.log('INFO [' + tg(vp) + '] 这张图上没有带「钻进去」的说明卡（这张图下面没有再下一层就不用管）'); return; }
  const tos = [...new Set([].concat(...from.map(k => gos[k])))];
  const stubs = await page.evaluate(ids => ids.filter(i => { const f = document.querySelector('.nf[data-id="' + i + '"]'); return !f || f.classList.contains('stub'); }), tos);
  ok(stubs.length === 0, '[' + vp + '] 「钻进去」指到的 ' + tos.length + ' 个页面都有内容（不是「未展开」的空页）', stubs);
  const id = from[0], to = gos[id][0], btn = '#xp .xgo[data-go="' + to + '"]';
  await page.evaluate(x => window.__cv.scene.open(x), id); await settle(page);
  await page.evaluate(q => document.querySelector(q).scrollIntoView({ block: 'nearest' }), btn); await page.waitForTimeout(120);
  let hit = true;
  try { if (touch) await page.tap(btn, { timeout: 4000 }); else await page.click(btn, { timeout: 4000 }); } catch (e) { hit = false; }
  ok(hit, '[' + vp + '] 说明卡「' + id + '」里的「钻进去」按钮点得到（没被别的东西挡住）');
  if (!hit) { await page.evaluate(() => window.__cv.scene.close()); return; }
  await settle(page);
  const st = await page.evaluate(() => ({ cur: window.__cv.cur(), xp: !document.getElementById('xp').hidden }));
  ok(st.cur === to, '[' + vp + '] 点「钻进去」→ 到了下层「' + to + '」', st);
  ok(!st.xp, '[' + vp + '] 到了下层，上一层的说明卡收起来了', st);
  await shot(page, (touch ? 'p4' : 'd6') + '-dive');
  await page.evaluate(x => window.__cv.go(x), here); await settle(page);
  ok(await page.evaluate(() => window.__cv.cur()) === here, '[' + vp + '] 能回到这张图');
}

async function desktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DSF });
  const page = await ctx.newPage(); const errs = []; listen(page, errs);
  await page.goto(url()); await page.waitForSelector('.nf.cur'); await settle(page);
  if (NODE) ok(await page.evaluate(() => window.__cv.cur()) === NODE, '[桌面] 打开的是要查的节点', await page.evaluate(() => window.__cv.cur()));
  await geom(page, '桌面');
  let s = await sc(page);
  if (!s && NODE) { await plain(page, '桌面', 'd-page', errs); await codeNotes(page, '桌面', false, errs); await ctx.close(); return; }
  ok(!!s, '[桌面] 打开的这一页有机器图');
  if (!s) { await shot(page, 'd1-overview'); await ctx.close(); return; }
  ok(!s.mob, '[桌面] 用的是桌面那套坐标', s.mob);
  let f = await rect(page, '.nf.cur > .card .scn .scw'), pl = await rect(page, '#play');
  ok(f && pl && f.x >= 0 && f.r <= 1440 && f.y >= 48 && f.b <= pl.y + 1, '[桌面] 整张机器图在推演条上方、一屏看全', { fig: f, play: pl });
  await shot(page, 'd1-overview');
  await allLayouts(page, tg('桌面'), s);
  await shapes(page, '桌面');
  if (CHECK) { ok(errs.length === 0, '[桌面] 没有 JS 报错', errs.slice(0, 3)); await ctx.close(); return; }

  await page.click('#play [data-lens="why"]'); await page.waitForTimeout(250);
  ok((await sc(page)).lens === 'why' && await page.evaluate(() => document.querySelector('.nf.cur > .card .scn').classList.contains('l-why')), '[桌面] 点「为什么」切到为什么图层');
  await shot(page, 'd2-why');
  await page.click('#play [data-lens="trap"]'); await page.waitForTimeout(250);
  ok((await sc(page)).lens === 'trap', '[桌面] 点「易混点」切到易混点图层');
  await shot(page, 'd3-trap');
  await page.click('#play [data-lens="main"]'); await page.waitForTimeout(150);

  const parts = s.ids.filter(i => !s.ends[i]), wires = s.ids.filter(i => s.ends[i]);
  const pid = parts[Math.min(1, parts.length - 1)];
  await page.click('.nf.cur > .card .scn .pt[data-p="' + pid + '"]'); await settle(page);
  let xp = await rect(page, '#xp'), pr = await rect(page, '.nf.cur > .card .scn .pt[data-p="' + pid + '"]');
  ok((await sc(page)).open === pid && !!xp, '[桌面] 点部件 → 说明卡打开', pid);
  ok(xp && pr && pr.r <= xp.x + 1 && pr.x >= 0, '[桌面] 被点的部件没被说明卡挡住', { part: pr, panel: xp });
  const secs = await page.evaluate(() => [...document.querySelectorAll('#xp .xs h5')].map(e => e.textContent));
  ok(secs.length >= 3, '[桌面] 说明卡有 干什么 / 怎么设计 / 为什么 三栏', secs);
  await shot(page, 'd4-card');
  if (wires.length) {
    await page.click('.nf.cur > .card .scn .wl[data-w="' + wires[0] + '"]'); await settle(page);
    ok((await sc(page)).open === wires[0], '[桌面] 点线上的标签 → 换成这条线的说明卡', wires[0]);
    await page.keyboard.press('ArrowRight'); await settle(page, 150);
    ok((await sc(page)).open === s.ids[(s.ids.indexOf(wires[0]) + 1) % s.ids.length], '[桌面] → 键翻到下一张说明卡');
  }
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  ok((await sc(page)).open === null && !(await rect(page, '#xp')), '[桌面] Esc 关掉说明卡');

  if (s.n) {
    await page.click('#play [data-st="1"]'); await settle(page);
    ok((await sc(page)).step === 0, '[桌面] 点 ▶ 进入第 1 步');
    const mid = Math.min(s.n - 1, Math.max(1, Math.floor(s.n / 2)));
    for (let i = 0; i < s.n; i++) {
      await page.evaluate(x => window.__cv.scene.step(x), i); await settle(page, 250);
      const fx = await page.evaluate(() => document.querySelectorAll('.nf.cur > .card .scn .pt.fx,.nf.cur > .card .scn .wl.fx').length);
      if (i === 0) ok(fx > 0, '[桌面] 推演时有部件 / 连线被点亮', fx);
      if (ALL) await shot(page, 'ds' + (i + 1) + '-step');
      if (i === mid) await shot(page, 'd5-step' + (i + 1));
    }
    await page.keyboard.press(','); await page.waitForTimeout(200);
    ok((await sc(page)).step === s.n - 2, '[桌面] , 键退一步');
    f = await rect(page, '.nf.cur > .card .scn .scw'); pl = await rect(page, '#play');
    ok(f && pl && f.b <= pl.y + 1, '[桌面] 推演时机器图仍在推演条上方', { fig: f, play: pl });
    await page.evaluate(() => window.__cv.scene.step(-1));
  }
  await dive(page, '桌面', s, false);
  await codeNotes(page, '桌面', false, errs);
  ok(errs.length === 0, '[桌面] 没有 JS 报错', errs.slice(0, 3));
  await ctx.close();
}

async function phone(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: DSF, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(); const errs = []; listen(page, errs);
  await page.goto(url()); await page.waitForSelector('.nf.cur'); await settle(page);
  if (NODE) ok(await page.evaluate(() => window.__cv.cur()) === NODE, '[手机] 打开的是要查的节点', await page.evaluate(() => window.__cv.cur()));
  await geom(page, '手机');
  const s = await sc(page);
  if (!s && NODE) { await plain(page, '手机', 'p-page', errs); await codeNotes(page, '手机', true, errs); await ctx.close(); return; }
  ok(!!s, '[手机] 打开的这一页有机器图');
  if (!s) { await shot(page, 'p1-overview'); await ctx.close(); return; }
  ok(s.mob, '[手机] 用的是手机那套坐标（m / mw / mh）', s.mob);
  let f = await rect(page, '.nf.cur > .card .scn .scw'), pl = await rect(page, '#play');
  ok(f && f.x >= 0 && f.r <= 390, '[手机] 机器图左右不出屏', f);
  ok(pl && pl.x >= 0 && pl.r <= 390 && pl.b <= 844, '[手机] 推演条不出屏', pl);
  await shot(page, 'p1-overview');
  await allLayouts(page, tg('手机'), s);
  await shapes(page, '手机');
  if (CHECK) { ok(errs.length === 0, '[手机] 没有 JS 报错', errs.slice(0, 3)); await ctx.close(); return; }

  const parts = s.ids.filter(i => !s.ends[i]);
  const pid = parts[Math.min(1, parts.length - 1)];
  await page.evaluate(id => { const e = document.querySelector('.nf.cur > .card .scn .pt[data-p="' + id + '"]'); const r = e.getBoundingClientRect(); window.__in = r.top > 56 && r.bottom < innerHeight - 8; }, pid);
  if (!(await page.evaluate(() => window.__in))) { await page.evaluate(id => window.__cv.scene.open(id), pid); await settle(page); await page.evaluate(() => window.__cv.scene.close()); await settle(page, 150); }
  await page.tap('.nf.cur > .card .scn .pt[data-p="' + pid + '"]'); await settle(page);
  let xp = await rect(page, '#xp'), pr = await rect(page, '.nf.cur > .card .scn .pt[data-p="' + pid + '"]');
  ok((await sc(page)).open === pid && !!xp, '[手机] 点部件 → 说明卡从底部升起', pid);
  ok(xp && pr && pr.b <= xp.y + 1 && pr.y >= 48, '[手机] 被点的部件露在说明卡上方', { part: pr, panel: xp });
  ok(xp && xp.h <= 844 * .6 + 2, '[手机] 说明卡不超过屏幕六成高', xp);
  await shot(page, 'p2-card');
  await page.tap('#xp .xx'); await page.waitForTimeout(250);
  ok((await sc(page)).open === null, '[手机] 点 ✕ 关掉说明卡');

  await page.tap('#play [data-lens="why"]'); await page.waitForTimeout(200);
  ok((await sc(page)).lens === 'why', '[手机] 点「为什么」切图层');
  await page.tap('#play [data-lens="main"]'); await page.waitForTimeout(150);
  if (s.n) {
    await page.tap('#play [data-st="1"]'); await settle(page);
    ok((await sc(page)).step === 0, '[手机] 点 ▶ 进入第 1 步');
    const mid = Math.min(s.n - 1, Math.max(1, Math.floor(s.n / 2))); const hid = [];
    for (let i = 0; i < s.n; i++) {
      await page.evaluate(x => window.__cv.scene.step(x), i); await settle(page, 250);
      if (ALL) await shot(page, 'ps' + (i + 1) + '-step');
      // 每一步的主角（focus 的第一个）都得露在推演条上方：部件要整个露出来，连线露出一截就算
      pl = await rect(page, '#play');
      const vis = await page.evaluate(top => {
        const id = (window.__cv.scene.get().focus || [])[0]; if (!id) return null;
        const e = document.querySelector('.nf.cur > .card .scn .pt[data-p="' + id + '"]'), w = e ? null : document.querySelector('.nf.cur > .card .scn .wl[data-w="' + id + '"]');
        if (!e && !w) return null;
        const r = (e || w).getBoundingClientRect();
        return e ? (r.top >= 47 && r.bottom <= top + 1 && r.left >= -1 && r.right <= 391) : (r.bottom > 60 && r.top < top - 12 && r.right > 0 && r.left < 390);
      }, pl.y);
      if (vis === false) hid.push(i + 1);
      if (i === mid) await shot(page, 'p3-step' + (i + 1));
    }
    ok(hid.length === 0, '[手机] 每一步的主角（focus 的第一个）都在推演条上方看得见', hid.length ? '看不见的步：' + hid.join('、') : null);
    pl = await rect(page, '#play');
    ok(pl && pl.h <= 844 * .5, '[手机] 推演条不超过半屏', pl);
    await page.evaluate(() => window.__cv.scene.step(-1)); await settle(page, 150);
  }
  await dive(page, '手机', s, true);
  await codeNotes(page, '手机', true, errs);
  ok(errs.length === 0, '[手机] 没有 JS 报错', errs.slice(0, 3));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch(process.env.CANVAS_TEST_CHROMIUM ? { executablePath: process.env.CANVAS_TEST_CHROMIUM } : {});
  let subs = [], rest = [];      // 下层节点：带机器图的 / 不带的（源码页、文字页）
  try {
    const pg = await browser.newPage(); await pg.goto(base); await pg.waitForSelector('.nf.cur');
    const all = await pg.evaluate(() => [...document.querySelectorAll('.nf')].filter(e => e.dataset.id !== window.__cv.cur() && !e.classList.contains('stub')).map(e => ({ id: e.dataset.id, sc: e.classList.contains('sc') })));
    subs = all.filter(x => x.sc).map(x => x.id); rest = all.filter(x => !x.sc).map(x => x.id);
    await pg.close();
    if (flags.node && !all.some(x => x.id === flags.node)) console.log('注意：页面里没有「' + flags.node + '」这个有内容的节点（有：' + (all.map(x => x.id).join('、') || '无') + '）');
    for (const n of (EVERY ? [null].concat(subs, rest) : [flags.node || null])) {
      NODE = n;
      if (EVERY) console.log('\n—— ' + (n ? '下层节点 ' + n : '顶层') + ' ——');
      await desktop(browser); await phone(browser);
    }
  } catch (e) { fail++; console.log('FAIL 脚本中断：' + e.message.split('\n')[0]); }
  await browser.close();
  lay.forEach((v, k) => console.log('LAYOUT ' + k + '（' + (v.at.length === seen[v.vp].length ? '所有图层和步骤' : v.at.join('、')) + '）'));
  console.log('\n交互自检 ' + pass + ' PASS / ' + fail + ' FAIL；排版问题 ' + lay.size + ' 条' + (lay.size ? '（每条都要改掉，或说明为什么可以留）' : ''));
  if (!EVERY && !flags.node && (subs.length || rest.length)) console.log('这次只查了顶层那张图。下层还有：带机器图的 ' + (subs.join('、') || '无') + '；源码页 / 文字页 ' + (rest.join('、') || '无') + ' —— 用 --node <id> 单独查（源码页只截图），或 --all 一次全查');
  if (!CHECK) console.log('截图在 ' + path.resolve(outDir));
  process.exit(fail ? 1 : 0);
})();
