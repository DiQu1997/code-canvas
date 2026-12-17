// node try_shot.cjs <html> <out-prefix>  → <prefix>.near.png（看细节）和 <prefix>.far.png（看全景里的大小）
const { chromium } = require('playwright');
(async () => {
  const [html, out] = process.argv.slice(2);
  const browser = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errs = [];
  for (const [tag, w, h, scale] of [['near', 1500, 560, 1], ['far', 1500, 560, 0.24]]) {
    const page = await browser.newPage({ viewport: { width: Math.round(w * scale) + (scale < 1 ? 0 : 0), height: Math.round(h * scale) }, deviceScaleFactor: scale < 1 ? 2 : 1 });
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto('file://' + html);
    await page.waitForFunction(() => window.__ready, null, { timeout: 15000 }).catch(() => errs.push('页面没有跑到 ready'));
    await page.waitForTimeout(300);
    errs.push(...(await page.evaluate(() => window.__errs || [])));
    await page.screenshot({ path: `${out}.${tag}.png` });
    await page.close();
  }
  await browser.close();
  const uniq = [...new Set(errs)];
  console.log(uniq.length ? 'ERRORS:\n' + uniq.join('\n') : 'no errors');
  process.exit(uniq.length ? 1 : 0);
})();
