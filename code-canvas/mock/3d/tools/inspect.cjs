// 零件特写：逐个"点开"零件（镜头推近、摆出它的全部图例），各截一张。用于第 2 关看造型和图例锚点。
//   node tools/inspect.cjs <页面.html> <输出目录> <零件id,零件id,...> [停在哪一步的 hash，默认 1-1]
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const [html, out, ids, hash = '1-1'] = process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + path.resolve(html) + '#' + hash);
  await p.waitForFunction(() => window.__stage && window.__stage.ready);
  for (const id of ids.split(',')) {
    await p.evaluate((id) => window.__stage.inspect(id), id);
    await p.waitForTimeout(900);
    await p.screenshot({ path: path.join(out, `in-${id}.png`), clip: { x: 0, y: 0, width: 1040, height: 800 } });
  }
  console.log(errs.length ? '页面报错：' + errs.join(' | ') : '没有报错');
  await b.close();
})();
