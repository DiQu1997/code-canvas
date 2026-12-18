// node try_shot.cjs <html> <out-prefix>  → <prefix>.near.png（看细节）和 <prefix>.far.png（看全景里的大小）
const { chromium } = require('playwright');
(async () => {
  const [html, out, mode] = process.argv.slice(2);
  const browser = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errs = [];
  if (mode === 'deep') { // 零件内部：每一小步一张。画面尺寸和正式页面里的 3D 区一样大（1440×860 的桌面上右边是面板，3D 区约 1040×800），
    // 自检时看到的取景和字号才是读者看到的
    const page = await browser.newPage({ viewport: { width: 1040, height: 800 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto('file://' + html);
    await page.waitForFunction(() => window.__ready, null, { timeout: 15000 }).catch(() => errs.push('页面没有跑到 ready'));
    const n = await page.evaluate(() => window.__n || 0);
    for (let k = 0; k < n; k++) {
      await page.evaluate((i) => window.__go(i), k);
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${out}.deep-${k + 1}.png` });
    }
    errs.push(...(await page.evaluate(() => window.__errs || [])));
    await browser.close();
    const uniq = [...new Set(errs)];
    console.log(n + ' 步。' + (uniq.length ? 'ERRORS:\n' + uniq.join('\n') : 'no errors'));
    process.exit(uniq.length ? 1 : 0);
  }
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
