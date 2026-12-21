// 页面自查：每个池子大小的每一轮都切过去一次（不许报错、不许有缺模板的卡片），再把滑块、时间轴、键盘、关卡各点一遍。
//   node tools/check.cjs        用 ../3d/tools/env.sh 里的 CANVAS_TEST_CHROMIUM 和 NODE_PATH（playwright）
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CANVAS_TEST_CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const errs = [], fails = [];
  let n = 0;
  const ok = (name, cond) => { n++; if (!cond) fails.push(name); };
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto('file://' + path.resolve(__dirname, '..', '..', '3d-play.html'));
  await page.waitForFunction(() => window.__play && window.__play.ready);

  // 1. 全部 (池子, 轮)
  const bad = await page.evaluate(() => {
    const out = []; let stops = 0;
    for (const p of window.__play.pools) {
      window.__play.go(p, 1);
      for (let r = 1; r <= window.__play.rounds(); r++) {
        window.__play.go(p, r); stops++;
        const cards = [...document.querySelectorAll('#body .cards li')];
        if (!cards.length) out.push(`池子 ${p} 轮 ${r}：没有卡片`);
        if (document.querySelector('#body .ref.missing')) out.push(`池子 ${p} 轮 ${r}：缺出处`);
        if (cards.some((c) => /没有模板/.test(c.textContent))) out.push(`池子 ${p} 轮 ${r}：缺模板`);
        if (document.querySelector('#body h2').textContent.indexOf(`轮 ${r}`) !== 0) out.push(`池子 ${p} 轮 ${r}：标题不对`);
      }
    }
    return { out, stops };
  });
  ok(`走遍 ${bad.stops} 站：${bad.out.slice(0, 5).join('；')}`, bad.out.length === 0);

  // 2. 滑块
  await page.evaluate(() => { const s = document.querySelector('#pool'); s.value = 27; s.dispatchEvent(new Event('input', { bubbles: true })); });
  ok('滑块拖到 27：大数字跟着变', (await page.textContent('#poolN')) === '27');
  ok('滑块拖到 27：小结里写着 C 晚 1 轮进', (await page.textContent('#chips')).includes('C 晚 1 轮进'));
  // 3. 时间轴、按钮、键盘
  await page.click('#ticks button[data-i="11"]');
  ok('点时间轴第 12 格', (await page.textContent('#body h2')).startsWith('轮 12'));
  ok('地址栏记下了位置', (await page.evaluate(() => location.hash)) === '#p27-r12');
  await page.click('#next');
  ok('下一轮', (await page.textContent('#body h2')).startsWith('轮 13'));
  await page.click('#prev'); await page.keyboard.press('ArrowLeft');
  ok('上一轮 + 左方向键', (await page.textContent('#body h2')).startsWith('轮 11'));
  await page.keyboard.press('ArrowUp');
  ok('上方向键：池子 +1', (await page.textContent('#poolN')) === '28');
  // 4. 出处能点开，里面是带行号的源码
  await page.click('#body details.code summary');
  ok('出处点开有源码', (await page.locator('#body details.code[open] pre i').count()) > 0);
  // 5. 关卡
  await page.click('#tabs button[data-tab="quiz"]');
  ok('三个关卡', (await page.locator('#body .level').count()) === 3);
  ok('没答之前不露答案', (await page.locator('#body .verdict').count()) === 0 && (await page.locator('#body .opts .right').count()) === 0);
  await page.click('#body .level:nth-of-type(2) .opts button:nth-child(1)');
  ok('答错：标出选的和对的', (await page.locator('#body .opts .wrong').count()) === 1 && (await page.textContent('#body .level.answered .verdict')).includes('31 个槽'));
  await page.click('#body .level.answered .jumps button:nth-child(1)');
  ok('“去看”跳到那个池子大小和那一轮', (await page.evaluate(() => location.hash)) === '#p30-r11' && (await page.textContent('#body h2')).startsWith('轮 11'));
  ok('跳过去的那一轮里 C 被拒', (await page.textContent('#body')).includes('给 C 算账：被拒'));
  // 6. 连着放
  await page.evaluate(() => window.__play.go(12, 1));
  await page.click('#play'); await page.waitForTimeout(2600);
  ok('连着放会自己往前走', !(await page.textContent('#body h2')).startsWith('轮 1 ') && (await page.textContent('#body h2')) !== '轮 1');

  console.log(fails.length ? '没通过：\n  ' + fails.join('\n  ') : `${n} 项全部通过`);
  console.log(errs.length ? '页面报错：\n' + [...new Set(errs)].join('\n') : '没有报错');
  await browser.close();
  process.exit(fails.length || errs.length ? 1 : 0);
})();
