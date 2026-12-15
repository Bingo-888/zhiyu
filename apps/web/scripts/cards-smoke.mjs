import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin =
  process.env.ZHIYU_WEB_ORIGIN ??
  process.env.ZHIYU_URL ??
  'http://127.0.0.1:3000';
const browser = await chromium.launch({
  channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
});

function installHooks() {
  const hooks = {
    counts: {},
    failOnce: null,
    failMessage: '模拟保存失败',
    delayFor: {},
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage);
      }
      if (hooks.delayFor[operation] > 0) {
        return new Promise((resolve) => setTimeout(resolve, hooks.delayFor[operation]));
      }
      return undefined;
    },
  };
  window.__zhiyuRepositoryHooks = hooks;
}

const appearance = (style, theme, motion) =>
  JSON.stringify({ version: 2, style, theme, motion });

let failure;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    acceptDownloads: true,
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const action = (pattern) => page.getByRole('button', { name: pattern });
  // Deck header action carries a deck-scoped aria-label; header primary is plain 「新增卡片」.
  const deckAdd = () => page.getByRole('button', { name: /^在牌组「.*」中新增卡片$/ });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const setHooks = (patch) =>
    page.evaluate((value) => Object.assign(window.__zhiyuRepositoryHooks, value), patch);
  const item = (front) =>
    page.locator('.cards-row').filter({ has: page.getByText(front, { exact: true }) });
  const addCard = async (front, back) => {
    await deckAdd().click();
    const next = page.getByRole('dialog', { name: '新增卡片' });
    await next.getByLabel('正面').fill(front);
    await next.getByLabel('背面').fill(back);
    await next.getByRole('button', { name: '新增', exact: true }).click();
    await next.waitFor({ state: 'hidden' });
  };

  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await button('新建项目').click();
  const projectDialog = page.getByRole('dialog', { name: '新建项目' });
  await projectDialog.getByLabel('项目名称').fill('卡片专注验收');
  await projectDialog.getByRole('button', { name: '创建', exact: true }).click();
  await projectDialog.waitFor({ state: 'hidden' });
  await button('卡片专注验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);

  await tab('目录').click();
  await button('新建章节').click();
  const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
  await chapterDialog.getByLabel('章节名称').fill('第一章 算法');
  await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
  await chapterDialog.waitFor({ state: 'hidden' });
  await button('添加任务点').click();
  const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
  await taskDialog.getByRole('radio', { name: /牌组任务点/ }).check();
  await taskDialog.getByLabel('牌组名称').fill('复杂度牌组');
  await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
  await taskDialog.waitFor({ state: 'hidden' });
  await tab('更多').click();
  await page.getByRole('button', { name: /^(查看卡片|查看牌组)$/ }).click();
  await page.waitForURL(new RegExp(`/project/${projectId}/cards$`));

  // Empty deck gives a direct first action and one primary control.
  await page.getByRole('heading', { name: '复杂度牌组', exact: true }).waitFor();
  await page.getByText('这个牌组还没有卡片。', { exact: false }).waitFor();
  assert.equal(await page.locator('.cards-panel .ui-button-primary:visible').count(), 1);

  await button('新增卡片').click();
  let dialog = page.getByRole('dialog', { name: '新增卡片' });
  await dialog.getByRole('button', { name: '新增', exact: true }).click();
  await dialog.getByText('请填写卡片正面', { exact: true }).waitFor();
  await dialog.getByLabel('正面').fill('二分查找的时间复杂度是多少？');
  await dialog.getByLabel('背面').fill('最坏情况下是 O(log n)。');
  await setHooks({ failOnce: 'createCard', failMessage: '磁盘暂时不可写' });
  await dialog.getByRole('button', { name: '新增', exact: true }).click();
  await dialog.getByText('磁盘暂时不可写', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('正面').inputValue(), '二分查找的时间复杂度是多少？');
  await dialog.getByRole('button', { name: '新增', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText('已添加卡片', { exact: true }).waitFor();

  await deckAdd().click();
  dialog = page.getByRole('dialog', { name: '新增卡片' });
  await dialog.getByLabel('正面').fill('稳定排序会改变相等元素吗？');
  await dialog.getByLabel('背面').fill('不会改变相等元素的相对顺序。');
  await dialog.getByRole('button', { name: '新增', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  // Due cards promote review as the sole primary action.
  assert.equal(await page.locator('.cards-panel .ui-button-primary:visible').count(), 1);
  assert.match(await page.locator('.cards-panel .ui-button-primary:visible').innerText(), /开始复习/);
  await item('二分查找的时间复杂度是多少？')
    .getByText('新卡片', { exact: true })
    .waitFor();
  await item('二分查找的时间复杂度是多少？')
    .getByText('最坏情况下是 O(log n)。', { exact: true })
    .waitFor();

  // Failed pause keeps the row and its values, then retry succeeds.
  await setHooks({ failOnce: 'suspendCard', failMessage: '暂停暂时失败' });
  await button('暂停卡片「二分查找的时间复杂度是多少？」').click();
  await item('二分查找的时间复杂度是多少？')
    .getByText('暂停暂时失败', { exact: true })
    .waitFor();
  await button('暂停卡片「二分查找的时间复杂度是多少？」').click();
  await item('二分查找的时间复杂度是多少？')
    .getByText('已暂停', { exact: true })
    .waitFor();

  // Rename through the deck overflow and keep the value after a failed write.
  await page.locator('summary[aria-label="管理牌组「复杂度牌组」"]').click();
  await button('重命名牌组「复杂度牌组」').click();
  dialog = page.getByRole('dialog', { name: '重命名牌组' });
  await dialog.getByLabel('牌组名称').fill('算法复杂度');
  await setHooks({ failOnce: 'renameDeck', failMessage: '改名没有保存' });
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.getByText('改名没有保存', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('牌组名称').inputValue(), '算法复杂度');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '算法复杂度', exact: true }).waitFor();

  // Anki import retains its chosen file on failure and retries in place.
  await button('导入 Anki').click();
  dialog = page.getByRole('dialog', { name: '导入 Anki 卡片' });
  await dialog.locator('input[type=file]').setInputFiles({
    name: '排序补充.tsv',
    mimeType: 'text/tab-separated-values',
    buffer: Buffer.from('堆是稳定的排序吗？\t不是。\n'),
  });
  await dialog.getByText('已选择：排序补充.tsv', { exact: true }).waitFor();
  await setHooks({ failOnce: 'importCards', failMessage: '文件读取正常但写入失败' });
  await dialog.getByRole('button', { name: '开始导入', exact: true }).click();
  await dialog.getByText('文件读取正常但写入失败', { exact: true }).waitFor();
  await dialog.getByText('已选择：排序补充.tsv', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '开始导入', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText('堆是稳定的排序吗？', { exact: true }).waitFor();

  // A fresh browser load of the history-only review URL lands on cards.
  await page.goto(`${origin}/project/${encodeURIComponent(projectId)}/review`);
  await page.waitForURL(new RegExp(`/project/${encodeURIComponent(projectId)}/cards$`));
  await page.getByRole('heading', { name: '算法复杂度', exact: true }).waitFor();

  // Focused review has no project tabs, settings, or assistant.
  await button('开始复习').click();
  await page.getByRole('button', { name: '显示答案', exact: true }).waitFor();
  assert.equal(await page.locator('.workspace-tabs').count(), 0);
  assert.equal(await page.locator('.workspace-header').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'AI 助手', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '项目设置', exact: true }).count(), 0);

  const question = page.locator('#review-current-question');
  const beforeAnswer = await question.boundingBox();
  await button('显示答案').click();
  const afterAnswer = await question.boundingBox();
  assert.ok(beforeAnswer && afterAnswer && Math.abs(beforeAnswer.y - afterAnswer.y) <= 1);
  for (const label of ['重来', '困难', '良好', '简单']) {
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).waitFor();
  }

  // A failed rating preserves the card and answer; retry uses the same rating.
  await setHooks({ failOnce: 'reviewCard', failMessage: '评分写入失败' });
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.getByText(/评分写入失败。当前卡片和答案已保留/).waitFor();
  assert.equal(await page.locator('.review-card-answer').count(), 1);
  const currentQuestion = await question.innerText();
  await button('重试保存').click();
  await page.waitForFunction(
    (previous) => document.querySelector('#review-current-question')?.textContent !== previous,
    currentQuestion,
  );

  // Rapid duplicate activation while a delayed write is pending produces one review.
  const beforeCount = await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.reviewCard || 0);
  await button('显示答案').click();
  await setHooks({ delayFor: { reviewCard: 450 } });
  await page.evaluate(() => {
    const target = [...document.querySelectorAll('button')].find((node) =>
      node.getAttribute('aria-label')?.startsWith('良好'),
    );
    target?.click();
    target?.click();
  });
  await page.getByText('本轮复习完成', { exact: true }).waitFor();
  const afterCount = await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.reviewCard || 0);
  assert.equal(afterCount - beforeCount, 1, '延迟写入期间快速双击只能提交一次评分');
  await page.getByText(/本轮共复习 2 张卡片/).waitFor();
  await button('返回卡片页').click();

  // Gallery deletion requires acknowledgement and explains the cascade.
  await page.locator('summary[aria-label="更多操作：卡片「堆是稳定的排序吗？」"]').click();
  await button('删除卡片「堆是稳定的排序吗？」').click();
  dialog = page.getByRole('dialog', { name: '删除卡片' });
  const deleteButton = dialog.getByRole('button', { name: '确认删除', exact: true });
  assert.equal(await deleteButton.isDisabled(), true);
  await dialog.getByText(/牌组和其他卡片保留/).waitFor();
  await dialog.getByRole('checkbox').check();
  await deleteButton.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.getByText('堆是稳定的排序吗？', { exact: true }).count(), 0);
  await setHooks({ delayFor: {} });

  // Standard motion overlaps the departing and arriving cards within one enter duration.
  await addCard('第一次换卡后的题面', '第一次换卡后的答案');
  await addCard('第二次换卡后的题面', '第二次换卡后的答案');
  await page.evaluate(() => {
    localStorage.setItem(
      'zhiyu:appearance',
      JSON.stringify({ version: 2, style: 'md3', theme: 'light', motion: 'standard' }),
    );
    Object.assign(document.documentElement.dataset, {
      style: 'md3',
      theme: 'light',
      motion: 'standard',
    });
  });
  await button('开始复习').click();
  await button('显示答案').click();
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.locator('.review-card-outgoing').waitFor();
  const standardSwap = await page.evaluate(() => {
    const fill = document.querySelector('.review-progress-fill');
    return {
      outgoing: document.querySelectorAll('.review-card-outgoing').length,
      entering: document.querySelectorAll('.review-card-entering').length,
      progress: fill ? getComputedStyle(fill).transitionDuration.split(',')[0] : '',
      now: document.querySelector('.review-progress')?.getAttribute('aria-valuenow'),
    };
  });
  assert.equal(standardSwap.outgoing, 1, '标准动效需要保留退场旧卡');
  assert.equal(standardSwap.entering, 1, '标准动效需要同帧进入新卡');
  assert.ok(parseFloat(standardSwap.progress) > 0 && parseFloat(standardSwap.progress) <= 0.26);
  assert.equal(standardSwap.now, '1');
  await page.evaluate(() => {
    [...document.querySelectorAll('button')]
      .find((node) => node.textContent?.trim() === '显示答案')
      ?.click();
  });
  assert.equal(await page.locator('.review-card-outgoing').count(), 0);
  assert.equal(await page.locator('.review-card-answer').count(), 1);
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'reduced';
  });
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.getByText('本轮复习完成', { exact: true }).waitFor();
  assert.equal(await page.locator('.review-card-outgoing').count(), 0);
  assert.equal(
    await page.locator('.review-progress').getAttribute('aria-valuenow'),
    '2',
    '减弱动效直接到最终进度',
  );
  await button('返回卡片页').click();

  // Leaving during a delayed write clears the transition and only records that rating once.
  await addCard('离开时正在评分的卡片', '写入完成后不应留在复习页。');
  await button('开始复习').click();
  await button('显示答案').click();
  const leaveBefore = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  await setHooks({ delayFor: { reviewCard: 600 } });
  await page.getByRole('button', { name: /^良好/ }).click();
  await button('返回卡片').click();
  await page.getByRole('heading', { name: '算法复杂度', exact: true }).waitFor();
  await page.waitForTimeout(700);
  assert.equal(await page.locator('.review-focus').count(), 0);
  const leaveAfter = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  assert.equal(leaveAfter - leaveBefore, 1, '离开只允许已经发起的单次写入完成');
  await item('离开时正在评分的卡片').getByText('未到期', { exact: true }).waitFor();
  await setHooks({ delayFor: {} });

  // Reduced motion advances immediately, still reports state, and leaves stable review layouts.
  await addCard('减弱动效第一张', '新卡同帧就绪。');
  await addCard('减弱动效第二张', '旧卡不保留退场节点。');
  await page.evaluate(() => {
    localStorage.setItem(
      'zhiyu:appearance',
      JSON.stringify({ version: 2, style: 'md3', theme: 'light', motion: 'reduced' }),
    );
    Object.assign(document.documentElement.dataset, {
      style: 'md3',
      theme: 'light',
      motion: 'reduced',
    });
  });
  await button('开始复习').click();
  await button('显示答案').click();
  const reducedBefore = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  await setHooks({ delayFor: { reviewCard: 250 } });
  await page.evaluate(() => {
    const target = [...document.querySelectorAll('button')].find((node) =>
      node.getAttribute('aria-label')?.startsWith('良好'),
    );
    target?.click();
    target?.click();
  });
  await page.getByText('减弱动效第二张', { exact: true }).waitFor();
  const reducedAfter = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  assert.equal(reducedAfter - reducedBefore, 1, '减弱动效下快速双击仍只写入一次');
  assert.equal(await page.locator('.review-card-outgoing').count(), 0);
  await setHooks({ delayFor: {} });
  await button('显示答案').click();

  for (const width of [390, 600, 900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const style of ['md3', 'winui']) {
      for (const theme of ['light', 'dark']) {
        for (const motion of ['standard', 'reduced']) {
          const layout = await page.evaluate(
            ({ styleName, themeName, motionName }) => {
              Object.assign(document.documentElement.dataset, {
                style: styleName,
                theme: themeName,
                motion: motionName,
              });
              const controls = [...document.querySelectorAll('.review-focus button')]
                .filter((node) => node.getClientRects().length > 0)
                .map((node) => {
                  const rect = node.getBoundingClientRect();
                  return { width: rect.width, height: rect.height, right: rect.right };
                });
              return {
                overflow: document.documentElement.scrollWidth - window.innerWidth,
                controls,
              };
            },
            { styleName: style, themeName: theme, motionName: motion },
          );
          assert.ok(
            layout.overflow <= 1,
            `复习 ${width}/${style}/${theme}/${motion} 横向溢出 ${layout.overflow}`,
          );
          assert.ok(
            layout.controls.every((control) => control.width >= 44 && control.height >= 44),
            `复习 ${width}/${style}/${theme}/${motion} 存在小于 44 的命中区`,
          );
          assert.ok(layout.controls.every((control) => control.right <= width + 1));
        }
      }
    }
  }

  // 200% text on the revealed review page and reduced-motion failure/retry.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    Object.assign(document.documentElement.dataset, {
      style: 'md3',
      theme: 'light',
      motion: 'reduced',
    });
    const style = document.createElement('style');
    style.id = 'cards-review-text-zoom';
    style.textContent =
      ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-section:40px;--line-height-section:56px;}';
    document.head.append(style);
  });
  const reviewZoomOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(reviewZoomOverflow <= 1, `复习页 200% 文本放大横向溢出 ${reviewZoomOverflow}px`);
  await page.locator('#cards-review-text-zoom').evaluate((node) => node.remove());
  await setHooks({ failOnce: 'reviewCard', failMessage: '减弱模式下也不能吞掉失败' });
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.getByText(/减弱模式下也不能吞掉失败。当前卡片和答案已保留/).waitFor();
  assert.equal(await page.locator('.review-card-answer').count(), 1);
  await button('重试保存').click();
  await page.getByText('本轮复习完成', { exact: true }).waitFor();
  assert.equal(await page.locator('.review-card-outgoing').count(), 0);
  assert.equal(await page.locator('.review-progress').getAttribute('aria-valuenow'), '2');
  await button('返回卡片页').click();

  // The same leave cleanup holds with reduced motion: unmount is immediate and no late transition remains.
  await addCard('减弱模式下离开的卡片', '只写入一次并回到卡片页。');
  await button('开始复习').click();
  await button('显示答案').click();
  const reducedLeaveBefore = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  await setHooks({ delayFor: { reviewCard: 450 } });
  await page.getByRole('button', { name: /^良好/ }).click();
  await button('返回卡片').click();
  await page.getByRole('heading', { name: '算法复杂度', exact: true }).waitFor();
  await page.waitForTimeout(550);
  const reducedLeaveAfter = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  assert.equal(reducedLeaveAfter - reducedLeaveBefore, 1);
  assert.equal(await page.locator('.review-focus').count(), 0);
  await item('减弱模式下离开的卡片').getByText('未到期', { exact: true }).waitFor();
  await setHooks({ delayFor: {} });

  // Responsive and appearance matrix: no overflow and every visible control stays >=44.
  for (const width of [390, 600, 900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const style of ['md3', 'winui']) {
      for (const theme of ['light', 'dark']) {
        for (const motion of ['standard', 'reduced']) {
          await page.evaluate(
            ({ value }) => localStorage.setItem('zhiyu:appearance', value),
            { value: appearance(style, theme, motion) },
          );
          await page.reload();
          await page.getByRole('heading', { name: '算法复杂度', exact: true }).waitFor();
          const layout = await page.evaluate(() => {
            const controls = [...document.querySelectorAll('.cards-panel button, .cards-panel summary')]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => {
                const rect = node.getBoundingClientRect();
                return { width: rect.width, height: rect.height, right: rect.right };
              });
            return {
              overflow: document.documentElement.scrollWidth - window.innerWidth,
              controls,
            };
          });
          assert.ok(layout.overflow <= 1, `${width}/${style}/${theme}/${motion} 横向溢出 ${layout.overflow}`);
          assert.ok(
            layout.controls.every((control) => control.width >= 44 && control.height >= 44),
            `${width}/${style}/${theme}/${motion} 存在小于 44 的命中区`,
          );
          assert.ok(layout.controls.every((control) => control.right <= width + 1));
        }
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    ({ value }) => localStorage.setItem('zhiyu:appearance', value),
    { value: appearance('md3', 'light', 'reduced') },
  );
  await page.reload();
  await page.getByRole('heading', { name: '算法复杂度', exact: true }).waitFor();
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent =
      ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-section:40px;--line-height-section:56px;}';
    document.head.append(style);
  });
  const zoomOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(zoomOverflow <= 1, `200% 文本放大横向溢出 ${zoomOverflow}px`);

  assert.deepEqual(errors, [], `页面运行错误：${errors.join('\n')}`);
  console.log('卡片页、专注复习、失败重试、防重与响应式冒烟全部通过');
} catch (error) {
  failure = error;
}
if (failure) {
  await Promise.race([
    browser.close(),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  throw failure;
}
void browser.close().catch(() => {});
process.exit(0);
