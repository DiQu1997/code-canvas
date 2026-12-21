// 走一遍整个页面：外层每一课每一步、每个有内部场景的零件的每一小步，都截一张图，并报告缺代码的步和页面报错。
//   node tools/walk.cjs <页面.html> <输出目录> [--only-deep a,b] [--no-deep] [--no-shots]
//   截图：<输出目录>/outer/so-<课号>-<步>.png（课号从 0 数，0 = 全景导览；步从 1 数），<输出目录>/deep/<零件>-<步号>.png（1440×860，读者看到的就是这些）
// 用 tools/env.sh 里的 CANVAS_TEST_CHROMIUM 和 NODE_PATH（playwright）。
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const [html, out, ...rest] = process.argv.slice(2);
  const only = rest.includes('--only-deep') ? rest[rest.indexOf('--only-deep') + 1].split(',') : null;
  const shots = !rest.includes('--no-shots');
  const noDeep = rest.includes('--no-deep'); // 只走外层（改外层课程时用）
  for (const d of ['outer', 'deep']) fs.mkdirSync(path.join(out, d), { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const url = 'file://' + path.resolve(html);
  await page.goto(url + '#1-1');
  await page.waitForFunction(() => window.__stage && window.__stage.ready);
  const D = await page.evaluate(() => JSON.parse(document.getElementById('scene-data').textContent));

  // 外层：每一步直达（不靠动画），截图、记下没有代码的步
  let outer = 0; const noCode = [];
  if (!only) for (let l = 0; l < D.lessons.length; l++) {
    const n = Math.max(1, D.lessons[l].steps.length);
    for (let s = 0; s < n; s++) {
      await page.goto(url + `#${l + 1}-${s + 1}`); await page.reload();
      await page.waitForFunction(() => window.__stage && window.__stage.ready); await page.waitForTimeout(700);
      if (D.lessons[l].steps.length && D.lessons[l].steps[s].code && !(await page.evaluate(() => document.querySelectorAll('li.cur .code pre').length))) noCode.push(`${l}-${s + 1}`); // 分层的课里上面几层的步本来就没有代码
      if (shots) await page.screenshot({ path: path.join(out, 'outer', `so-${l}-${s + 1}.png`) });
      outer++;
    }
  }
  console.log(`外层 ${outer} 站${noCode.length ? '，缺代码：' + noCode.join(' ') : '，每步都有代码'}`);

  // 内部：每个模型只走一次（两块板上的复制品共用一个内部场景）
  await page.goto(url + '#1-1'); await page.reload(); await page.waitForFunction(() => window.__stage && window.__stage.ready);
  const seen = new Set(); let total = 0;
  for (const p of D.parts) {
    if (noDeep || !p.model || seen.has(p.model) || (only && !only.includes(p.id))) continue;
    seen.add(p.model);
    await page.evaluate((i) => window.__stage.enter(i), p.id); await page.waitForTimeout(700);
    if (!(await page.evaluate(() => location.hash)).startsWith('#in-' + p.id)) continue; // 没有内部场景
    const before = errs.length; let n = 0, notes = 0; const miss = [];
    for (;;) {
      n++;
      if (!(await page.evaluate(() => document.querySelectorAll('li.cur .code pre').length))) miss.push(n);
      notes += await page.evaluate(() => document.querySelectorAll('li.cur .pins li').length);
      if (shots) await page.screenshot({ path: path.join(out, 'deep', `${p.id}-${String(n).padStart(2, '0')}.png`) });
      if ((await page.evaluate(() => document.querySelector('#next').textContent)).includes('回到整体') || n > 40) break;
      await page.keyboard.press('ArrowRight'); await page.waitForTimeout(650);
    }
    total += n;
    const title = await page.evaluate(() => document.querySelector('#body h2').textContent);
    console.log(`  ${p.id.padEnd(10)} ${String(n).padStart(2)} 步 | ${notes} 条标注 | ${miss.length ? '缺代码：' + miss : '每步都有代码'} | ${title}${errs.length > before ? ' | 报错 ' + errs.slice(before).join(' / ') : ''}`);
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400);
  }
  console.log(`内部 ${seen.size} 个模型里走了 ${total} 小步`);
  console.log(errs.length ? '页面报错：\n' + [...new Set(errs)].join('\n') : '没有报错');
  await browser.close();
  process.exit(errs.length || noCode.length ? 1 : 0);
})();
