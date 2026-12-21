// 截图自查：node tools/shot.cjs <输出目录> <池子>-<轮>[@tab] ...   （例：32-11 27-12 15-1 32-1@quiz）
// 用 ../3d/tools/env.sh 里的 CANVAS_TEST_CHROMIUM 和 NODE_PATH（playwright）。加 --phone 用手机宽度。
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const args = process.argv.slice(2), phone = args.includes('--phone');
  const [out, ...shots] = args.filter((a) => a !== '--phone');
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 860 }, deviceScaleFactor: phone ? 2 : 1 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto('file://' + path.resolve(__dirname, '..', '..', '3d-play.html'));
  await page.waitForFunction(() => window.__play && window.__play.ready);
  for (const s of shots) {
    const [pr, tab] = s.split('@'), [p, r] = pr.split('-').map(Number);
    await page.evaluate(([p, r, tab]) => { window.__play.tab(tab || 'round'); window.__play.go(p, r); }, [p, r, tab]);
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(out, `p${p}-r${r}${tab ? '-' + tab : ''}${phone ? '-phone' : ''}.png`), fullPage: phone });
  }
  console.log(errs.length ? '页面报错：\n' + [...new Set(errs)].join('\n') : `截了 ${shots.length} 张，没有报错`);
  await browser.close();
  process.exit(errs.length ? 1 : 0);
})();
