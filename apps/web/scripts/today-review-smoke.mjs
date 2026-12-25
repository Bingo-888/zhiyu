import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { TEXT_ZOOM_CSS } from './lib/acceptance-plan.mjs';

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
        const ms = hooks.delayFor[operation];
        delete hooks.delayFor[operation];
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
      return undefined;
    },
  };
  try {
    const pendingFail = sessionStorage.getItem('zhiyu:today-smoke-fail-once');
    if (pendingFail) {
      hooks.failOnce = pendingFail;
      hooks.failMessage =
        sessionStorage.getItem('zhiyu:today-smoke-fail-message') || '模拟保存失败';
      sessionStorage.removeItem('zhiyu:today-smoke-fail-once');
      sessionStorage.removeItem('zhiyu:today-smoke-fail-message');
    }
  } catch {

  }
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
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const setHooks = (patch) =>
    page.evaluate((value) => Object.assign(window.__zhiyuRepositoryHooks, value), patch);
  const deckAdd = (deckTitle) =>
    page.getByRole('button', { name: `在牌组「${deckTitle}」中新增卡片`, exact: true });

  async function createProject(title) {
    await button('新建项目').click();
    const dialog = page.getByRole('dialog', { name: '新建项目' });
    await dialog.getByLabel('项目名称').fill(title);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
  }

  async function seedProject(title, deckTitle, cards) {
    await button(title).click();
    await page.waitForURL(/\/project\/[^/]+$/);
    await tab('目录').click();
    await button('新建章节').click();
    const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
    await chapterDialog.getByLabel('章节名称').fill('第一章');
    await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
    await chapterDialog.waitFor({ state: 'hidden' });
    await button('添加任务点').click();
    const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
    await taskDialog.getByRole('radio', { name: /牌组任务点/ }).check();
    await taskDialog.getByLabel('牌组名称').fill(deckTitle);
    await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
    await taskDialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: deckTitle, exact: true }).waitFor();

    for (let index = 0; index < cards.length; index += 1) {
      if (index === 0) {
        await tab('更多').click();
        await page.getByRole('button', { name: /^(查看卡片|查看牌组)$/ }).click();
        await page.waitForURL(/\/cards$/);
        await page.getByRole('heading', { name: deckTitle, exact: true }).waitFor();
        await button('新增卡片').click();
      } else {
        await deckAdd(deckTitle).click();
      }
      const cardDialog = page.getByRole('dialog', { name: '新增卡片' });
      await cardDialog.getByLabel('正面').fill(cards[index].front);
      await cardDialog.getByLabel('背面').fill(cards[index].back);
      await cardDialog.getByRole('button', { name: '新增', exact: true }).click();
      await cardDialog.waitFor({ state: 'hidden' });
    }
  }

  async function resolveTokenColor(token) {
    return page.evaluate((name) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${name})`;
      probe.style.position = 'absolute';
      probe.style.pointerEvents = 'none';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, token);
  }

  async function assertZhiyuAccent(buttonLocator, label) {
    const expected = await resolveTokenColor('--color-accent');
    const actual = await buttonLocator.evaluate((node) => getComputedStyle(node).backgroundColor);
    assert.equal(actual, expected, `${label} 应为实心行动色主按钮`);
  }





  {
    await page.goto(origin);
    await page.getByText('暂无项目', { exact: true }).waitFor();
    await page.evaluate(() => {
      sessionStorage.setItem('zhiyu:today-smoke-fail-once', 'getTodayReviewQueue');
      sessionStorage.setItem('zhiyu:today-smoke-fail-message', '今日队列暂时不可读');
    });
    await page.goto(`${origin}/today`);
    await page.getByRole('heading', { name: '无法汇总今日复习', exact: true }).waitFor();
    await page.getByText('今日队列暂时不可读', { exact: true }).waitFor();
    await button('重试').click();
    await page.getByText('还没有可复习的卡片', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-today-state="empty"]').count(), 1);
  await page.waitForFunction(() => document.activeElement?.id === 'today-review-empty-title');
    assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1);
    await button('返回项目').click();
    await page.waitForURL((url) => url.pathname === '/');
    await page.getByText('暂无项目', { exact: true }).waitFor();
    assert.equal(await page.locator('.today-cue').count(), 0, '空项目列表不显示没有意义的今日提示');
    assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1);
  }






  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await createProject('线性代数');
  await page.locator('.today-cue-clear').waitFor();
  assert.match(await page.locator('.today-cue-clear').innerText(), /今天没有到期卡片/);
  assert.match(await page.locator('.today-cue-clear').innerText(), /项目里还没有抽认卡/);
  assert.equal(await page.locator('.today-cue-clear button').count(), 0, '清零提示不抢主操作');

  await seedProject('线性代数', '向量', [
    { front: '向量是什么？', back: '同时具有大小和方向的量。' },
    { front: '零向量有什么性质？', back: '它的方向任意，与任何向量相加都不改变对方。' },
  ]);
  await page.goto(origin);
  await page.locator('[data-today-cue="due"]').waitFor();
  await page.locator('[data-today-cue="due"]').waitFor();
  assert.match(await page.locator('[data-today-cue="due"]').innerText(), /有 2 张卡片等你复习/);
  assert.equal(await page.locator('.today-cue-active button.ui-button-primary').count(), 1);
  assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1, '有到期时全页唯一主操作是开始今日复习');
  assert.match(
    await page.locator('button.ui-button-primary:visible').innerText(),
    /开始今日复习/,
  );
  await assertZhiyuAccent(page.locator('.today-cue-active .ui-button-primary'), '今日复习入口');
  assert.notEqual(
    await page.getByRole('button', { name: '新建项目', exact: true }).evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    ),
    await resolveTokenColor('--color-accent'),
    '有到期时新建项目降为次按钮，不再与开始复习争夺主色',
  );

  await createProject('英语精读');
  await page.locator('.today-cue-active').waitFor();

  await button('英语精读').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  await tab('目录').click();


  await assertZhiyuAccent(button('新建章节'), '项目目录的唯一主操作');
  await button('新建章节').click();
  let chapterDialog = page.getByRole('dialog', { name: '新建章节' });
  await chapterDialog.getByLabel('章节名称').fill('第一章');
  await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
  await chapterDialog.waitFor({ state: 'hidden' });
  await button('添加任务点').click();
  let taskDialog = page.getByRole('dialog', { name: '新建任务点' });
  await taskDialog.getByRole('radio', { name: /牌组任务点/ }).check();
  await taskDialog.getByLabel('牌组名称').fill('核心词汇');
  await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
  await taskDialog.waitFor({ state: 'hidden' });
  await tab('更多').click();
  await page.getByRole('button', { name: /^(查看卡片|查看牌组)$/ }).click();
  await page.waitForURL(/\/cards$/);
  await button('新增卡片').click();
  let cardDialog = page.getByRole('dialog', { name: '新增卡片' });
  await cardDialog.getByLabel('正面').fill('ephemeral 是什么意思？');
  await cardDialog.getByLabel('背面').fill('短暂的；转瞬即逝的。');
  await cardDialog.getByRole('button', { name: '新增', exact: true }).click();
  await cardDialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '核心词汇', exact: true }).waitFor();
  await assertZhiyuAccent(page.locator('.cards-panel .ui-button-primary:visible'), '卡片页唯一主操作');

  await page.goto(origin);
  await page.locator('[data-today-cue="due"]').waitFor();
  assert.match(await page.locator('[data-today-cue="due"]').innerText(), /有 3 张卡片等你复习/);
  assert.match(await page.locator('[data-today-cue="due"]').innerText(), /新卡片 3 张 · 来自 2 个项目/);
  const dueCueText = await page.locator('.today-cue-projects').innerText();
  assert.match(dueCueText, /线性代数\s*2\s*张/);
  assert.match(dueCueText, /英语精读\s*1\s*张/);





  await page.evaluate(() => {
    sessionStorage.setItem('zhiyu:today-smoke-fail-once', 'getTodayReviewQueue');
    sessionStorage.setItem('zhiyu:today-smoke-fail-message', '今日队列暂时不可读');
  });
  await page.reload();
  await page.getByRole('heading', { name: '线性代数', exact: true }).waitFor();
  const todayAlert = page.getByRole('alert').filter({ hasText: '无法读取今日复习' });
  await todayAlert.waitFor();
  assert.match(await todayAlert.innerText(), /今日队列暂时不可读/);
  assert.equal(await page.locator('.project-card').count(), 2, '今日队列失败不阻塞项目列表');
  assert.equal(await page.locator('[data-today-cue]').count(), 0);
  await button('重试今日复习').click();
  await page.locator('[data-today-cue="due"]').waitFor();
  assert.equal(await todayAlert.count(), 0);





  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        const label = `${style}/${theme}/${motion}`;
        await page.goto(origin);
        await page.evaluate(
          ({ value }) => localStorage.setItem('zhiyu:appearance', value),
          { value: appearance(style, theme, motion) },
        );
        await page.reload();
        await page.locator('[data-today-cue="due"]').waitFor();
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await page.waitForTimeout(40);
          const root = await page.evaluate(() => {
            const html = document.documentElement;
            const cue = document.querySelector('.today-cue');
            const overflow = html.scrollWidth - window.innerWidth;
            const outside = cue
              ? [...cue.querySelectorAll('*')]
                  .filter((node) => node instanceof HTMLElement && node.getClientRects().length > 0)
                  .filter((node) => {
                    const rect = node.getBoundingClientRect();
                    return rect.right > window.innerWidth + 1 || rect.left < -1;
                  })
                  .map((node) => node.className || node.tagName)
              : ['missing-cue'];
            const controls = [...document.querySelectorAll('.today-cue .ui-button')]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => {
                const rect = node.getBoundingClientRect();
                return {
                  label: node.textContent?.trim(),
                  width: rect.width,
                  height: rect.height,
                };
              });
            const badges = [...document.querySelectorAll('.today-cue .ui-badge')]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => ({
                label: node.textContent?.trim(),
                clipped: node.scrollWidth > node.clientWidth + 1,
              }));
            const primary = document.querySelector('.today-cue .ui-button-primary');
            const probe = document.createElement('span');
            probe.style.color = 'var(--color-accent)';
            probe.style.position = 'absolute';
            probe.style.pointerEvents = 'none';
            document.body.append(probe);
            const accent = getComputedStyle(probe).color;
            probe.remove();
            return {
              style: html.dataset.style,
              theme: html.dataset.theme,
              motion: html.dataset.motion,
              overflow,
              outside,
              controls,
              badges,
              primaryCount: [...document.querySelectorAll('button.ui-button-primary')].filter(
                (node) => node.getClientRects().length > 0,
              ).length,
              primaryBg: primary ? getComputedStyle(primary).backgroundColor : '',
              accent,
            };
          });
          assert.deepEqual(
            { style: root.style, theme: root.theme, motion: root.motion },
            { style, theme, motion },
            `${label}@${width}: 根外观`,
          );
          assert.ok(root.overflow <= 1, `${label}@${width}: 入口横向溢出 ${root.overflow}`);
          assert.deepEqual(root.outside, [], `${label}@${width}: 入口内容越界`);
          assert.equal(root.primaryCount, 1, `${label}@${width}: 入口唯一主按钮`);
          assert.equal(root.primaryBg, root.accent, `${label}@${width}: 主按钮行动色`);
          assert.ok(
            root.controls.every((item) => item.width >= 44 && item.height >= 44),
            `${label}@${width}: 入口按钮命中区不足 ${JSON.stringify(root.controls)}`,
          );
          assert.ok(
            root.badges.every((item) => !item.clipped),
            `${label}@${width}: 入口项目徽标裁切 ${JSON.stringify(root.badges)}`,
          );
        }

        await page.goto(`${origin}/today`);
        await page.locator('[data-today-state="active"]').waitFor();
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await page.waitForTimeout(40);
          const session = await page.evaluate(() => {
            const html = document.documentElement;
            const overflow = html.scrollWidth - window.innerWidth;
            const focus = document.querySelector('.today-review-focus');
            const outside = focus
              ? [...focus.querySelectorAll('*')]
                  .filter((node) => node instanceof HTMLElement && node.getClientRects().length > 0)
                  .filter((node) => {
                    const rect = node.getBoundingClientRect();
                    return rect.right > window.innerWidth + 1 || rect.left < -1;
                  })
                  .map((node) => node.className || node.tagName)
              : ['missing-focus'];
            const controls = [...document.querySelectorAll('.today-review-focus .ui-button')]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => {
                const rect = node.getBoundingClientRect();
                return { label: node.textContent?.trim(), width: rect.width, height: rect.height };
              });
            const primary = document.querySelector('.today-review-focus .ui-button-primary');
            const probe = document.createElement('span');
            probe.style.color = 'var(--color-accent)';
            probe.style.position = 'absolute';
            probe.style.pointerEvents = 'none';
            document.body.append(probe);
            const accent = getComputedStyle(probe).color;
            probe.remove();
            return {
              style: html.dataset.style,
              theme: html.dataset.theme,
              motion: html.dataset.motion,
              overflow,
              outside,
              controls,
              primaryText: primary?.textContent?.trim() ?? '',
              primaryBg: primary ? getComputedStyle(primary).backgroundColor : '',
              accent,
              answerVisible: Boolean(document.querySelector('.review-answer-visible')),
              tabs: document.querySelectorAll('.workspace-tabs').length,
              assistant: [...document.querySelectorAll('button')].some((node) => node.textContent?.trim() === 'AI 助手'),
            };
          });
          assert.deepEqual(
            { style: session.style, theme: session.theme, motion: session.motion },
            { style, theme, motion },
            `${label}@${width}: 会话根外观`,
          );
          assert.ok(session.overflow <= 1, `${label}@${width}: 会话横向溢出 ${session.overflow}`);
          assert.deepEqual(session.outside, [], `${label}@${width}: 会话内容越界`);
          assert.equal(session.primaryText, '显示答案');
          assert.equal(session.primaryBg, session.accent, `${label}@${width}: 会话主按钮行动色`);
          assert.equal(session.answerVisible, false, '矩阵检查前答案不泄漏');
          assert.equal(session.tabs, 0);
          assert.equal(session.assistant, false);
          assert.ok(session.controls.length >= 2);
          assert.ok(
            session.controls.every((item) => item.width >= 44 && item.height >= 44),
            `${label}@${width}: 会话命中区不足`,
          );
        }
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin);
  await page.evaluate(
    ({ value }) => localStorage.setItem('zhiyu:appearance', value),
    { value: appearance('md3', 'light', 'reduced') },
  );
  await page.reload();
  await page.locator('[data-today-cue="due"]').waitFor();
  const zoomStyle = ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
  await page.evaluate((css) => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
  }, zoomStyle);
  const zoomCue = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    outside: [...document.querySelectorAll('.today-cue *')]
      .filter((node) => node instanceof HTMLElement && node.getClientRects().length > 0)
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.right > window.innerWidth + 1 || rect.left < -1;
      })
      .map((node) => node.className || node.tagName),
  }));
  assert.ok(zoomCue.overflow <= 1, `200% 文本入口横向溢出 ${zoomCue.overflow}`);
  assert.deepEqual(zoomCue.outside, [], '200% 文本入口越界');

  await page.goto(`${origin}/today`);
  await page.locator('[data-today-state="active"]').waitFor();
  await page.evaluate((css) => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
  }, zoomStyle);
  const zoomSession = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    outside: [...document.querySelectorAll('.today-review-focus *')]
      .filter((node) => node instanceof HTMLElement && node.getClientRects().length > 0)
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.right > window.innerWidth + 1 || rect.left < -1;
      })
      .map((node) => node.className || node.tagName),
    primary: document.querySelector('.today-review-focus .ui-button-primary')?.textContent?.trim(),
  }));
  assert.ok(zoomSession.overflow <= 1, `200% 文本会话横向溢出 ${zoomSession.overflow}`);
  assert.deepEqual(zoomSession.outside, [], '200% 文本会话越界');
  assert.equal(zoomSession.primary, '显示答案');






  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(
    ({ value }) => localStorage.setItem('zhiyu:appearance', value),
    { value: appearance('md3', 'light', 'standard') },
  );
  await page.goto(origin);
  await page.locator('[data-today-cue="due"]').waitFor();
  await button('开始今日复习').click();
  await page.waitForURL(/\/today$/);
  await page.locator('[data-today-state="active"]').waitFor();
  assert.equal(await page.getByRole('heading', { name: '今日复习', exact: true }).count(), 1);
  await page.waitForFunction(() => document.activeElement?.id === 'review-current-question');
  assert.equal(await page.locator('.workspace-tabs').count(), 0, '今日复习不挂载项目页签');
  assert.equal(await page.getByRole('button', { name: 'AI 助手', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '项目设置', exact: true }).count(), 0);
  assert.equal(await page.locator('.review-card-answer').count(), 0, '显示答案前不泄漏背面');

  const question = page.locator('#review-current-question');
  assert.equal((await question.innerText()).trim(), '向量是什么？');
  const firstOrigin = await page.locator('.today-card-origin').innerText();
  assert.match(firstOrigin, /新卡片/);
  assert.match(firstOrigin, /来自项目「线性代数」· 牌组「向量」/);
  assert.match(await page.locator('.today-review-focus').innerText(), /已完成 0 \/ 3/);
  assert.equal(await page.locator('.today-review-focus .ui-button-primary').count(), 1);
  assert.equal((await page.locator('.today-review-focus .ui-button-primary').innerText()).trim(), '显示答案');
  await assertZhiyuAccent(page.locator('.today-review-focus .ui-button-primary'), '今日会话主操作');

  const beforeAnswer = await question.boundingBox();
  await button('显示答案').click();
  const afterAnswer = await question.boundingBox();
  assert.ok(beforeAnswer && afterAnswer && Math.abs(beforeAnswer.y - afterAnswer.y) <= 1, '揭晓答案不推动题面');
  assert.equal(await page.locator('.review-card-answer').count(), 1);
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('role') === 'region' && document.activeElement?.getAttribute('aria-label') === '答案',
  );
  for (const label of ['重来', '困难', '良好', '简单']) {
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).waitFor();
  }
  await assertZhiyuAccent(
    page.getByRole('button', { name: /^良好/ }),
    '评分区的良好主操作',
  );

  await setHooks({ failOnce: 'reviewCard', failMessage: '评分写入失败' });
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.getByText(/评分写入失败。当前卡片和答案已保留/).waitFor();
  assert.equal((await question.innerText()).trim(), '向量是什么？');
  assert.equal(await page.locator('.review-card-answer').count(), 1);
  await button('重试保存').click();
  await page.waitForFunction(
    (previous) => document.querySelector('#review-current-question')?.textContent !== previous,
    '向量是什么？',
  );
  await page.waitForFunction(() => document.activeElement?.id === 'review-current-question');
  assert.equal((await question.innerText()).trim(), '零向量有什么性质？');
  assert.match(await page.locator('article[data-today-card-id] .review-card-meta').innerText(), /第 2 \/ 3 张/);

  const beforeDuplicate = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  await button('显示答案').click();
  await setHooks({ delayFor: { reviewCard: 450 } });
  await page.evaluate(() => {
    const target = [...document.querySelectorAll('button')].find((node) =>
      node.getAttribute('aria-label')?.startsWith('良好'),
    );
    target?.click();
    target?.click();
  });
  await page.waitForFunction(
    () => document.querySelector('#review-current-question')?.textContent === 'ephemeral 是什么意思？',
  );
  const afterDuplicate = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.reviewCard || 0,
  );
  assert.equal(afterDuplicate - beforeDuplicate, 1, '延迟写入期间双击只提交一次评分');
  assert.match(await page.locator('article[data-today-card-id] .review-card-meta').innerText(), /第 3 \/ 3 张/);
  assert.match(await page.locator('.today-card-origin').innerText(), /来自项目「英语精读」· 牌组「核心词汇」/);
  assert.equal(
    await page.locator('article[data-today-card-id] .review-card-answer').count(),
    0,
    '进入下一张仍先显示正面',
  );

  await button('显示答案').click();
  await page.getByRole('button', { name: /^简单/ }).click();
  await page.locator('[data-today-state="complete"]').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'today-review-complete-title');
  const completeText = await page.locator('.today-review-focus').innerText();
  assert.match(completeText, /本轮今日复习完成/);
  assert.match(completeText, /本轮完成 3 张卡片：新卡片 3 张，来自 2 个项目/);
  assert.match(completeText, /评分已保存，下次复习已排好/);
  assert.match(completeText, /新到期或需要再次巩固的卡片，会在下次进入时重新汇总/);
  assert.match(completeText, /已完成 3 \/ 3/);
  const originRows = await page.locator('.today-review-origins li').allInnerTexts();
  assert.ok(originRows.some((text) => /线性代数\s*2 张/.test(text)), `项目分布缺少线性代数：${originRows}`);
  assert.ok(originRows.some((text) => /英语精读\s*1 张/.test(text)), `项目分布缺少英语精读：${originRows}`);
  assert.equal(await page.locator('.today-review-focus .ui-button-primary').count(), 1);
  assert.equal((await page.locator('.today-review-focus .ui-button-primary').innerText()).trim(), '返回项目');
  await assertZhiyuAccent(page.locator('.today-review-focus .ui-button-primary'), '完成页主操作');

  await button('返回项目').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.locator('[data-today-cue="clear"]').waitFor();
  const clearedCue = await page.locator('.today-cue-clear').innerText();
  assert.match(clearedCue, /今天没有到期卡片/);
  assert.match(clearedCue, /下一次到期：/);
  assert.equal(await page.locator('.today-cue button').count(), 0);
  assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1, '清零后新建项目恢复唯一主按钮');
  assert.match(await page.locator('button.ui-button-primary:visible').innerText(), /新建项目/);
  await page.waitForFunction(
    () => document.activeElement?.tagName === 'H1' && document.activeElement?.textContent?.trim() === '项目',
    null,
    { timeout: 3000 },
  );
  await assertZhiyuAccent(page.locator('button.ui-button-primary:visible'), '清零后的新建项目');
  const cardTexts = await page.locator('.project-card').allInnerTexts();
  assert.ok(cardTexts.every((text) => /到期卡片 0/.test(text)), `清零后各项目到期数应刷新：${cardTexts}`);

  await createProject('分轮冒烟');
  const roundCards = Array.from({ length: 21 }, (_, index) => ({
    front: `分轮题目 ${index + 1}`,
    back: `分轮答案 ${index + 1}`,
  }));
  await seedProject('分轮冒烟', '分轮牌组', roundCards);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin);
  await page.getByRole('heading', { name: '有 21 张卡片等你复习' }).waitFor();
  await button('开始今日复习').click();
  const roundNotice = page.getByText('进入本轮时，另有 1 张到期卡片未纳入。', { exact: false });
  await roundNotice.waitFor();
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuemax'), '20');
  const roundZoomStyle = await page.addStyleTag({ content: TEXT_ZOOM_CSS });
  const noticeFits = await roundNotice.evaluate((node) => {
    const { left, right } = node.getBoundingClientRect();
    return left >= 0 && right <= window.innerWidth && node.scrollWidth <= node.clientWidth;
  });
  assert.ok(noticeFits, '390px 下 200% 文本的余量提示应完整换行');
  await roundZoomStyle.evaluate((node) => node.remove());
  for (const card of roundCards.slice(0, 20)) {
    await page.waitForFunction(
      (front) => document.querySelector('#review-current-question')?.textContent === front,
      card.front,
    );
    await button('显示答案').click();
    await page.getByRole('button', { name: /^简单/ }).click();
  }
  const completedRound = page.locator('[data-today-state="complete"]');
  await completedRound.waitFor();
  await roundNotice.waitFor();
  assert.match(await completedRound.innerText(), /本轮完成 20 张卡片：新卡片 20 张/);
  await button('撤回上一张评分').click();
  await page.waitForFunction(
    () => document.querySelector('#review-current-question')?.textContent === '分轮题目 20',
  );
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '19');
  await button('显示答案').click();
  await page.getByRole('button', { name: /^简单/ }).click();
  await completedRound.waitFor();
  await button('返回项目').click();
  await page.getByRole('heading', { name: '有 1 张卡片等你复习' }).waitFor();
  await button('开始今日复习').click();
  await page.waitForFunction(
    () => document.querySelector('#review-current-question')?.textContent === '分轮题目 21',
  );
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuemax'), '1');
  assert.equal(await roundNotice.count(), 0);

  assert.deepEqual(errors, [], `页面运行错误：${errors.join('\n')}`);
  console.log('今日复习：跨项目汇总、入口隔离、失败重试、防重、完成分布、真实计数、390/1440 外观矩阵与分轮续接全部通过');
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
