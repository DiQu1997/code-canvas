// 页面自查：每个池子大小的每一轮、每一站都切过去一次（不许报错、不许有缺模板的卡片），再把滑块、时间轴、键盘、关卡各点一遍。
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

  // 1. 全部 (池子, 轮, 站)
  const bad = await page.evaluate(() => {
    const out = []; let stops = 0;
    for (const p of window.__play.pools) {
      window.__play.go(p, 1);
      for (let r = 1; r <= window.__play.rounds(); r++) {
        window.__play.go(p, r, 1);
        for (let s = 1; s <= window.__play.stops(); s++) {
          window.__play.go(p, r, s); stops++;
          const where = `池子 ${p} 轮 ${r} 第 ${s} 站`, cards = [...document.querySelectorAll('#body .stops li.cur .cards li')];
          if (!cards.length) out.push(`${where}：没有卡片`);
          if (document.querySelector('#body .ref.missing')) out.push(`${where}：缺出处`);
          if (cards.some((c) => /没有模板/.test(c.textContent))) out.push(`${where}：缺模板`);
          if (document.querySelector('#body h2').textContent.indexOf(`轮 ${r}`) !== 0) out.push(`${where}：标题不对`);
          if (document.querySelectorAll('#body .stops > li').length !== window.__play.stops()) out.push(`${where}：站数不对`);
        }
      }
    }
    return { out, stops };
  });
  ok(`走遍 ${bad.stops} 站：${bad.out.slice(0, 5).join('；')}`, bad.out.length === 0);

  // 2. 滑块
  await page.evaluate(() => { const s = document.querySelector('#pool'); s.value = 27; s.dispatchEvent(new Event('input', { bubbles: true })); });
  ok('滑块拖到 27：大数字跟着变', (await page.textContent('#poolN')) === '27');
  ok('滑块拖到 27：小结里写着 C 晚 1 轮进', (await page.textContent('#chips')).includes('C 晚 1 轮进'));
  // 3. 时间轴、逐站前进、键盘
  const h2 = () => page.textContent('#body h2'), hash = () => page.evaluate(() => location.hash);
  await page.click('#ticks button[data-i="11"]');
  ok('点时间轴第 12 格：到那一轮的第 1 站', (await h2()).startsWith('轮 12') && (await hash()) === '#p27-r12-s1');
  ok('27 槽轮 12 有三站：给 C 算账、发射 prefill、处理结果',
    (await page.locator('#body .stops > li > b').allTextContents()).join('|') === '给 C 算账|发射 prefill|处理上一步的结果');
  await page.click('#next');
  ok('下一站：同一轮里往前一站', (await hash()) === '#p27-r12-s2' && (await page.textContent('#body .stops li.cur > b')) === '发射 prefill');
  await page.click('#next'); await page.click('#next');
  ok('走完这一轮的最后一站，再按就进下一轮的第 1 站', (await hash()) === '#p27-r13-s1');
  await page.keyboard.press('ArrowLeft');
  ok('左方向键：退回上一轮的最后一站', (await hash()) === '#p27-r12-s3');
  await page.click('#body .stops > li[data-stop="0"]');
  ok('点右栏里的一站就跳过去', (await hash()) === '#p27-r12-s1');
  await page.keyboard.press('ArrowUp');
  ok('上方向键：池子 +1，留在同一轮同一站', (await page.textContent('#poolN')) === '28' && (await hash()) === '#p28-r12-s1');
  // 4. 账本上的数和画面是同一刻：32 槽轮 11 给 B 算账那一站，卡片说空槽 15，右栏的空闲队列也是 15 个
  await page.evaluate(() => window.__play.go(32, 11, 'price:B'));
  const body = await page.textContent('#body');
  ok('算账那一站：卡片上的空槽数 = 那一刻空闲队列的长度', body.includes('余额 = 空槽 15 + 可逐出 9') && body.includes('共 15 个') && body.includes('可逐出 9 · 受保护 8'));
  await page.evaluate(() => window.__play.go(32, 11, 'launch'));
  ok('发射那一站：槽分出去了，空闲队列剩 11 个', (await page.textContent('#body')).includes('共 11 个'));
  // 5. 出处能点开，里面是带行号的源码
  await page.click('#body details.code summary');
  ok('出处点开有源码', (await page.locator('#body details.code[open] pre i').count()) > 0);
  // 6. 关卡
  await page.click('#tabs button[data-tab="quiz"]');
  ok('三个关卡', (await page.locator('#body .level').count()) === 3);
  ok('没答之前不露答案', (await page.locator('#body .verdict').count()) === 0 && (await page.locator('#body .opts .right').count()) === 0);
  await page.click('#body .level:nth-of-type(2) .opts button:nth-child(1)');
  ok('答错：标出选的和对的', (await page.locator('#body .opts .wrong').count()) === 1 && (await page.textContent('#body .level.answered .verdict')).includes('31 个槽'));
  await page.click('#body .level.answered .jumps button:nth-child(1)');
  ok('“去看”跳到那个池子大小、那一轮、给 C 算账的那一站', (await page.evaluate(() => window.__play.at().join(' '))) === '30 11 3 price:C');
  ok('跳过去的那一站里 C 被拒', (await page.textContent('#body .stops li.cur')).includes('给 C 算账：被拒'));
  // 7. 连着放
  await page.evaluate(() => window.__play.go(12, 1, 1));
  await page.click('#play'); await page.waitForTimeout(3000);
  ok('连着放会自己一站一站往前走', (await page.evaluate(() => location.hash)) !== '#p12-r1-s1');

  console.log(fails.length ? '没通过：\n  ' + fails.join('\n  ') : `${n} 项全部通过`);
  console.log(errs.length ? '页面报错：\n' + [...new Set(errs)].join('\n') : '没有报错');
  await browser.close();
  process.exit(fails.length || errs.length ? 1 : 0);
})();
