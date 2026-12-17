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
  const nativeDialogs = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => {
    nativeDialogs.push(dialog.message());
    void dialog.dismiss();
  });

  const button = (name) => page.getByRole('button', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const setHooks = (patch) =>
    page.evaluate((value) => Object.assign(window.__zhiyuRepositoryHooks, value), patch);
  const setAppearance = (style = 'md3', theme = 'light', motion = 'standard') =>
    page.evaluate(
      ({ styleName, themeName, motionName }) => {
        localStorage.setItem(
          'zhiyu:appearance',
          JSON.stringify({
            version: 2,
            style: styleName,
            theme: themeName,
            motion: motionName,
          }),
        );
        Object.assign(document.documentElement.dataset, {
          style: styleName,
          theme: themeName,
          motion: motionName,
        });
      },
      { styleName: style, themeName: theme, motionName: motion },
    );

  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await button('新建项目').click();
  let dialog = page.getByRole('dialog', { name: '新建项目' });
  await dialog.getByLabel('项目名称').fill('测验验收');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await button('测验验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);

  await tab('目录').click();
  await button('新建章节').click();
  dialog = page.getByRole('dialog', { name: '新建章节' });
  await dialog.getByLabel('章节名称').fill('第一章 学习闭环');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });

  async function addTask(kind, title) {
    await button('添加任务点').click();
    const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
    await taskDialog
      .getByRole('radio', {
        name: kind === 'deck' ? /牌组任务点/ : /测验任务点/,
      })
      .check();
    await taskDialog
      .getByLabel(kind === 'deck' ? '牌组名称' : '测验名称')
      .fill(title);
    await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
    await taskDialog.waitFor({ state: 'hidden' });
  }
  await addTask('deck', '错题复习');
  await addTask('deck', '备用牌组');
  await addTask('quiz', '学习闭环测验');

  await tab('更多').click();
  await page.getByRole('button', { name: /^(进入|查看)测验$/ }).click();
  await heading('项目测验').waitFor();

  // Empty quiz emphasizes adding a question instead of a disabled start button.
  const card = page.locator('.quiz-card').filter({ has: heading('学习闭环测验') });
  await card.getByText('第一章 学习闭环', { exact: true }).waitFor();
  await card.getByText('待添加题目', { exact: true }).waitFor();
  await card.getByText('0 道题 · 暂无题型', { exact: true }).waitFor();
  assert.equal(await card.getByRole('button', { name: '开始作答', exact: true }).count(), 0);
  await card.getByRole('button', { name: '添加题目', exact: true }).click();

  dialog = page.getByRole('dialog', { name: '新增题目' });
  await dialog.getByLabel('题型', { exact: true }).selectOption('multiple');
  await dialog.getByLabel('选项 A', { exact: true }).fill('2');
  await dialog.getByLabel('选项 B', { exact: true }).fill('4');
  await dialog.getByRole('button', { name: '添加选项', exact: true }).click();
  await dialog.getByLabel('选项 C', { exact: true }).fill('5');
  await dialog.getByLabel('题型', { exact: true }).selectOption('boolean');
  await dialog.getByLabel('题型', { exact: true }).selectOption('multiple');
  assert.equal(
    await dialog.getByLabel('选项 C', { exact: true }).inputValue(),
    '5',
    '切换题型后应保留可编辑选项',
  );
  await dialog.getByLabel('题干', { exact: true }).fill('');
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.getByText(/题干不能为空/).waitFor();

  const longPrompt =
    '在一个很长的题干里，请选出所有既属于偶数、又能说明当前复习概念的项目，并确认较长的文字在窄屏与放大后仍能完整读到';
  await dialog.getByLabel('题干', { exact: true }).fill(longPrompt);
  await dialog.getByLabel('选项 A', { exact: true }).fill('2');
  await dialog.getByLabel('选项 B', { exact: true }).fill('4');
  await dialog.getByLabel('选项 C', { exact: true }).fill('5');
  await dialog.getByRole('checkbox', { name: '正确答案 A', exact: true }).check();
  await dialog.getByRole('checkbox', { name: '正确答案 B', exact: true }).check();
  await dialog
    .getByLabel('解析', { exact: true })
    .fill('2 和 4 都是偶数，5 不是；多选题要求所有正确项完全一致。');
  await setHooks({ failOnce: 'saveQuizQuestion', failMessage: '题目暂时无法写入' });
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.getByText('题目暂时无法写入', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('题干', { exact: true }).inputValue(), longPrompt);
  assert.equal(
    await dialog.getByRole('checkbox', { name: '正确答案 A', exact: true }).isChecked(),
    true,
  );
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await card.getByText('1 道题 · 多选 1', { exact: true }).waitFor();

  async function addQuestion({ type, prompt, options, correct, explanation }) {
    await card.getByRole('button', { name: '添加题目', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '新增题目' });
    await editor.getByLabel('题型', { exact: true }).selectOption(type);
    await editor.getByLabel('题干', { exact: true }).fill(prompt);
    for (const [index, option] of options.entries()) {
      const letter = String.fromCharCode(65 + index);
      if (type !== 'boolean') {
        if (index >= 2) {
          await editor.getByRole('button', { name: '添加选项', exact: true }).click();
        }
        await editor.getByLabel(`选项 ${letter}`, { exact: true }).fill(option);
      }
      if (correct.includes(index)) {
        await editor
          .getByRole(type === 'multiple' ? 'checkbox' : 'radio', {
            name: `正确答案 ${letter}`,
            exact: true,
          })
          .check();
      }
    }
    await editor.getByLabel('解析', { exact: true }).fill(explanation);
    await editor.getByRole('button', { name: '保存题目', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
  }

  await addQuestion({
    type: 'single',
    prompt: '1 + 1 等于多少？',
    options: ['1', '2'],
    correct: [1],
    explanation: '1 加 1 等于 2。',
  });
  await addQuestion({
    type: 'boolean',
    prompt: '0 是偶数。',
    options: ['正确', '错误'],
    correct: [0],
    explanation: '0 可以写成 2 × 0，所以是偶数。',
  });
  await addQuestion({
    type: 'single',
    prompt: '即将删除的第四题',
    options: ['甲', '乙'],
    correct: [0],
    explanation: '用于验证删除确认。',
  });
  await card.getByText('4 道题 · 单选 2 · 多选 1 · 判断 1', { exact: true }).waitFor();
  await card.getByText('最高分', { exact: true }).waitFor();
  await card.getByText('最近成绩', { exact: true }).waitFor();

  // Question edits retain the draft after failure and refresh only after success.
  await card.getByText('管理题目（4）', { exact: true }).click();
  await card.getByRole('button', { name: '编辑第 2 题', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '编辑题目' });
  const editedPrompt = '1 + 1 等于多少？（已核对）';
  await dialog.getByLabel('题干', { exact: true }).fill(editedPrompt);
  await setHooks({ failOnce: 'saveQuizQuestion', failMessage: '编辑没有保存' });
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.getByText('编辑没有保存', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('题干', { exact: true }).inputValue(), editedPrompt);
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await card.getByText(editedPrompt, { exact: true }).waitFor();

  // Deletion uses the product dialog and retains its acknowledgement after failure.
  await card.getByRole('button', { name: '删除第 4 题', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '删除题目' });
  const confirmDelete = dialog.getByRole('button', { name: '确认删除题目', exact: true });
  assert.equal(await confirmDelete.isDisabled(), true);
  await dialog.getByRole('checkbox').check();
  await setHooks({ failOnce: 'deleteQuizQuestion', failMessage: '删除暂时失败' });
  await confirmDelete.click();
  await dialog.getByText('删除暂时失败', { exact: true }).waitFor();
  await confirmDelete.click();
  await dialog.waitFor({ state: 'hidden' });
  await card.getByText('3 道题 · 单选 1 · 多选 1 · 判断 1', { exact: true }).waitFor();

  await setAppearance('md3', 'light', 'standard');
  const startButton = card.getByRole('button', { name: '开始作答', exact: true });
  await startButton.scrollIntoViewIfNeeded();
  // Scroll to an offset that is reachable both now and after returning from the
  // focus session (the card rebuilds collapsed, so the page is shorter then).
  await page.evaluate(() => window.scrollTo(0, 40));
  await startButton.focus({ preventScroll: true });
  const listScroll = await page.evaluate(() => window.scrollY);
  await startButton.click();
  await page.getByText('专注作答', { exact: true }).waitFor();

  // Focus mode removes project chrome and gives inputs their native roles.
  assert.equal(await page.locator('.workspace-tabs').count(), 0);
  assert.equal(await page.locator('.workspace-header').count(), 0);
  assert.equal(await button('AI 助手').count(), 0);
  assert.equal(await button('项目设置').count(), 0);
  assert.equal(await page.getByText('1 加 1 等于 2。', { exact: false }).count(), 0);
  // Visible rules copy mentions 「正确答案」; assert no answer/explanation containers or answer text exist yet.
  assert.equal(await page.locator('.quiz-result-card, .quiz-result-list, .quiz-explanation').count(), 0);
  assert.equal(await page.getByText('解析', { exact: true }).count(), 0);
  assert.equal(await page.getByText('1 加 1 等于 2。', { exact: true }).count(), 0);

  await page.getByRole('checkbox', { name: /^第 1 题A：/ }).check();
  await button('提交答案').click();
  await page.getByRole('alert').getByText('还有 2 道题未作答', { exact: true }).waitFor();
  const focusedInvalidQuestion = await page
    .waitForFunction(
      () =>
        document.activeElement?.getAttribute('data-invalid') === 'true' &&
        document.activeElement?.classList.contains('quiz-question-card'),
      null,
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    );
  assert.equal(await page.locator('.quiz-question-card[data-invalid=true]').count(), 2);
  assert.equal(
    focusedInvalidQuestion,
    true,
    '提交漏题后应聚焦第一道未作答题',
  );
  const pulse = await page.locator('.quiz-question-card[data-pulse=true]').evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      name: style.animationName,
      duration: style.animationDuration,
      iterations: style.animationIterationCount,
    };
  });
  assert.equal(pulse.name, 'quiz-missing-pulse');
  assert.ok(parseFloat(pulse.duration) > 0 && parseFloat(pulse.duration) <= 0.2);
  assert.equal(pulse.iterations, '1');

  const firstQuestionChoice = page.getByRole('checkbox', { name: /^第 1 题A：/ });
  await firstQuestionChoice.uncheck();
  await page.getByText('还有 3 道题未作答', { exact: true }).waitFor();
  assert.equal(await page.locator('.quiz-question-card[data-invalid=true]').count(), 3);
  await firstQuestionChoice.check();
  await page.getByText('还有 2 道题未作答', { exact: true }).waitFor();
  assert.equal(await page.locator('.quiz-question-card[data-invalid=true]').count(), 2);
  await page.getByRole('radio', { name: /^第 2 题A：/ }).check();
  await page.getByText('还有 1 道题未作答', { exact: true }).waitFor();
  assert.equal(await page.locator('.quiz-question-card[data-invalid=true]').count(), 1);
  await page.getByRole('radio', { name: /^第 3 题B：/ }).check();
  assert.equal(await page.locator('.quiz-question-card[data-invalid=true]').count(), 0);

  // A failed grading write preserves every answer and retries without switching early.
  await setHooks({ failOnce: 'submitQuiz', failMessage: '判分写入失败' });
  await button('提交答案').click();
  await page.getByText(/判分写入失败。作答已保留，请重试提交/).waitFor();
  assert.equal(await page.locator('.quiz-result-hero').count(), 0);
  assert.equal(await page.getByRole('checkbox', { name: /^第 1 题A：/ }).isChecked(), true);
  assert.equal(await page.getByRole('radio', { name: /^第 2 题A：/ }).isChecked(), true);
  await button('重试提交').click();
  await page.locator('.quiz-result-score').filter({ hasText: '0 / 3' }).waitFor();
  assert.equal(await page.locator('.quiz-result-hero').count(), 1);

  // Final score, percentage, verdicts and explanations are all readable at once.
  const firstResult = await page.evaluate(() => ({
    score: document.querySelector('.quiz-result-score')?.textContent?.replace(/\s+/g, ' ').trim(),
    status: document.querySelector('.quiz-result-verdict')?.textContent?.trim(),
    correctCards: document.querySelectorAll('.quiz-result-card[data-correct=true]').length,
    wrongCards: document.querySelectorAll('.quiz-result-card[data-correct=false]').length,
    correctOptions: document.querySelectorAll(
      '.quiz-result-option[data-status=correct], .quiz-result-option[data-status=correct-selected]',
    ).length,
    wrongOptions: document.querySelectorAll('.quiz-result-option[data-status=wrong]').length,
    explanations: document.querySelectorAll('.quiz-explanation').length,
    progressNow: document.querySelector('.quiz-result-progress')?.getAttribute('aria-valuenow'),
    animation: getComputedStyle(document.querySelector('.quiz-result-progress-fill')).animationName,
  }));
  assert.match(firstResult.score ?? '', /0\s*\/\s*3/);
  assert.match(firstResult.score ?? '', /0%/);
  assert.equal(firstResult.status, '全部答错，共 3 题');
  assert.equal(firstResult.correctCards, 0);
  assert.equal(firstResult.wrongCards, 3);
  // Q1 is a multi-select answered with only one of its two correct options:
  // the card is 回答错误 but the chosen option renders as correct-selected (✓ 你的选择 · 正确答案),
  // not as a wrong choice. Only Q2:A and Q3:B are genuinely wrong selections.
  assert.equal(firstResult.correctOptions, 4);
  assert.equal(firstResult.wrongOptions, 2);
  assert.equal(firstResult.explanations, 3);
  assert.equal(firstResult.progressNow, '0');
  assert.equal(firstResult.animation, 'quiz-score-reveal');
  await page
    .locator('.quiz-option-verdict')
    .filter({ hasText: '你的选择 · 正确答案' })
    .first()
    .waitFor();
  await page.locator('.quiz-option-verdict').filter({ hasText: '正确答案' }).first().waitFor();
  await page
    .locator('.quiz-option-verdict')
    .filter({ hasText: '你的选择 · 错误' })
    .first()
    .waitFor();

  const markDelays = await page.locator('.quiz-result-marks span').evaluateAll((nodes) =>
    nodes.map((node) => parseFloat(getComputedStyle(node).animationDelay)),
  );
  assert.deepEqual(markDelays, [0, 0.035, 0.07]);

  // Standard result layout holds across every responsive/style/theme/motion combination.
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
              const controls = [...document.querySelectorAll(
                '.quiz-result-focus button, .quiz-result-option',
              )]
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
          assert.ok(layout.overflow <= 1, `结果 ${width}/${style}/${theme}/${motion} 溢出`);
          assert.ok(layout.controls.every((control) => control.height >= 44));
          assert.ok(layout.controls.every((control) => control.right <= width + 1));
        }
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'quiz-result-text-zoom';
    style.textContent =
      ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-section:40px;--line-height-section:56px;}';
    document.head.append(style);
  });
  const resultZoomOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(resultZoomOverflow <= 1, `结果页 200% 文本横向溢出 ${resultZoomOverflow}px`);
  await page.locator('#quiz-result-text-zoom').evaluate((node) => node.remove());

  // Wrong-to-deck preserves its selection on failure and reports real add/skip counts.
  await button('错题转卡（3）').click();
  dialog = page.getByRole('dialog', { name: '错题转卡' });
  await dialog.getByLabel('目标牌组').selectOption({ label: '错题复习' });
  await setHooks({ failOnce: 'quizWrongToDeck', failMessage: '转卡暂时失败' });
  await dialog.getByRole('button', { name: '加入牌组', exact: true }).click();
  await dialog.getByText('转卡暂时失败', { exact: true }).waitFor();
  assert.equal(await dialog.getByLabel('目标牌组').inputValue(), await dialog.getByLabel('目标牌组').locator('option', { hasText: '错题复习' }).getAttribute('value'));
  await dialog.getByRole('button', { name: '加入牌组', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page
    .locator('.quiz-conversion-status')
    .filter({ hasText: '已把第 1 次作答的错题加入「错题复习」：新增 3 张，跳过 0 张重复卡片' })
    .waitFor();

  // Returning restores the list scroll position and the invoking start button.
  await page.setViewportSize({ width: 1280, height: 720 });
  await setAppearance('md3', 'light', 'standard');
  await button('返回测验').click();
  await heading('项目测验').waitFor();
  await page.waitForURL(new RegExp(`/project/${projectId}/quizzes$`));
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-focus-key')?.startsWith('quiz:start:') === true,
    null,
    { timeout: 5000 },
  );
  const restoredScroll = await page.evaluate(() => window.scrollY);
  assert.ok(Math.abs(restoredScroll - listScroll) <= 2, `返回滚动 ${restoredScroll} / ${listScroll}`);

  // History keeps the same highest/latest semantics and deduplicates the same attempt.
  await card.getByText('作答历史（1）', { exact: true }).click();
  await card.getByText('0 / 3（0%）', { exact: true }).waitFor();
  await card.getByText('错题 3', { exact: true }).waitFor();
  await card.getByRole('button', { name: '第 1 次作答错题转卡', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '错题转卡' });
  await dialog.getByLabel('目标牌组').selectOption({ label: '错题复习' });
  await dialog.getByRole('button', { name: '加入牌组', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page
    .locator('.quiz-list-status')
    .filter({ hasText: '已把第 1 次作答的错题加入「错题复习」：新增 0 张，跳过 3 张重复卡片' })
    .waitFor();

  // Retake with every answer correct: reduced motion reaches the final result immediately.
  await card.getByRole('button', { name: '重新作答', exact: true }).click();
  await page.getByText('专注作答', { exact: true }).waitFor();
  await page.getByRole('checkbox', { name: /^第 1 题A：/ }).check();
  await page.getByRole('checkbox', { name: /^第 1 题B：/ }).check();
  await page.getByRole('radio', { name: /^第 2 题B：/ }).check();
  await page.getByRole('radio', { name: /^第 3 题A：/ }).check();
  await setAppearance('md3', 'light', 'reduced');
  await button('提交答案').click();
  await page.locator('.quiz-result-score').filter({ hasText: '3 / 3' }).waitFor();
  assert.match(await page.locator('.quiz-result-score').innerText(), /100%/);
  assert.equal(await page.locator('.quiz-result-card[data-correct=true]').count(), 3);
  assert.equal(await page.locator('.quiz-result-option[data-status=wrong]').count(), 0);
  assert.equal(
    await page.locator('.quiz-result-progress-fill').evaluate((node) => getComputedStyle(node).animationName),
    'none',
  );
  await page.getByText('本次全部答对，没有需要加入牌组的错题。', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^错题转卡/ }).count(), 0);
  await button('返回测验列表').click();
  await heading('项目测验').waitFor();

  // Reduced motion keeps the missing-answer border, icon, text and focus without a pulse.
  await card.getByRole('button', { name: '重新作答', exact: true }).click();
  await button('提交答案').click();
  await page.getByText('还有 3 道题未作答', { exact: true }).waitFor();
  assert.equal(await page.locator('.quiz-question-card[data-invalid=true]').count(), 3);
  const reducedFocusedInvalidQuestion = await page
    .waitForFunction(
      () =>
        document.activeElement?.getAttribute('data-invalid') === 'true' &&
        document.activeElement?.classList.contains('quiz-question-card'),
      null,
      { timeout: 5000 },
    )
    .then(
      () => true,
      () => false,
    );
  assert.equal(
    reducedFocusedInvalidQuestion,
    true,
    '减弱动效下提交漏题后应聚焦第一道未作答题',
  );
  assert.equal(
    await page.locator('.quiz-question-card[data-invalid=true]').first().evaluate((node) => ({
      animation: getComputedStyle(node).animationName,
      text: node.textContent,
      focused: document.activeElement === node,
    })).then((state) =>
      state.animation === 'none' &&
      state.text.includes('这道题尚未作答') &&
      state.focused,
    ),
    true,
  );
  await button('返回测验').click();
  await heading('项目测验').waitFor();

  // A delayed quick double submit sends one grading write; list distinguishes best and latest.
  await setAppearance('md3', 'light', 'standard');
  await card.getByRole('button', { name: '重新作答', exact: true }).click();
  await page.getByRole('checkbox', { name: /^第 1 题A：/ }).check();
  await page.getByRole('checkbox', { name: /^第 1 题B：/ }).check();
  await page.getByRole('radio', { name: /^第 2 题A：/ }).check();
  await page.getByRole('radio', { name: /^第 3 题B：/ }).check();
  const submitsBefore = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.submitQuiz || 0,
  );
  await setHooks({ delayFor: { submitQuiz: 450 } });
  await page.evaluate(() => {
    const submit = [...document.querySelectorAll('button')].find(
      (node) => node.textContent?.trim() === '提交答案',
    );
    submit.click();
    submit.click();
  });
  await page.locator('.quiz-result-score').filter({ hasText: '1 / 3' }).waitFor();
  const submitsAfter = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.submitQuiz || 0,
  );
  assert.equal(submitsAfter - submitsBefore, 1, '快速连续提交只能判分一次');
  await button('返回测验列表').click();
  await card.getByText('作答历史（3）', { exact: true }).click();
  const bestRow = card.locator('.quiz-history-item').filter({ hasText: '第 2 次作答' });
  const latestRow = card.locator('.quiz-history-item').filter({ hasText: '第 3 次作答' });
  await bestRow.getByText('最高', { exact: true }).waitFor();
  await latestRow.getByText('最近', { exact: true }).waitFor();

  // Leaving during a delayed submit clears the focus UI, records once, and leaves no overlay.
  await setHooks({ delayFor: {} });
  await card.getByRole('button', { name: '重新作答', exact: true }).click();
  for (const letter of ['A', 'B']) {
    await page.getByRole('checkbox', { name: new RegExp(`^第 1 题${letter}：`) }).check();
  }
  await page.getByRole('radio', { name: /^第 2 题A：/ }).check();
  await page.getByRole('radio', { name: /^第 3 题B：/ }).check();
  const leaveBefore = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.submitQuiz || 0,
  );
  await setHooks({ delayFor: { submitQuiz: 500 } });
  await button('提交答案').click();
  await button('返回测验').click();
  await heading('项目测验').waitFor();
  await page.waitForTimeout(650);
  assert.equal(await page.locator('.quiz-focus').count(), 0);
  assert.equal(await page.locator('.quiz-result-hero').count(), 0);
  const leaveAfter = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.submitQuiz || 0,
  );
  assert.equal(leaveAfter - leaveBefore, 1);
  await card.getByText('作答历史（4）', { exact: true }).waitFor();
  await setHooks({ delayFor: {} });

  // List and focused answering hold at every width, appearance, and 200% text.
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
              const controls = [...document.querySelectorAll(
                '.quiz-panel button, .quiz-panel summary',
              )]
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
          assert.ok(layout.overflow <= 1, `列表 ${width}/${style}/${theme}/${motion} 溢出`);
          assert.ok(layout.controls.every((control) => control.width >= 44));
          assert.ok(layout.controls.every((control) => control.height >= 44));
          assert.ok(layout.controls.every((control) => control.right <= width + 1));
        }
      }
    }
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await setAppearance();
  await card.getByRole('button', { name: '重新作答', exact: true }).click();
  await page.getByText('专注作答', { exact: true }).waitFor();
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
              const controls = [...document.querySelectorAll(
                '.quiz-focus button, .quiz-answer-option',
              )]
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
          assert.ok(layout.overflow <= 1, `作答 ${width}/${style}/${theme}/${motion} 溢出`);
          assert.ok(layout.controls.every((control) => control.height >= 44));
          assert.ok(layout.controls.every((control) => control.right <= width + 1));
        }
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await setAppearance('md3', 'light', 'reduced');
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'quiz-focus-text-zoom';
    style.textContent =
      ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-section:40px;--line-height-section:56px;}';
    document.head.append(style);
  });
  const focusZoomOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(focusZoomOverflow <= 1, `作答页 200% 文本横向溢出 ${focusZoomOverflow}px`);
  await page.locator('#quiz-focus-text-zoom').evaluate((node) => node.remove());
  await button('返回测验').click();
  await heading('项目测验').waitFor();

  // A project without decks explicitly gives the next step instead of dead-ending.
  await page.getByRole('link', { name: '项目', exact: true }).click();
  await heading('项目').waitFor();
  await button('新建项目').click();
  dialog = page.getByRole('dialog', { name: '新建项目' });
  await dialog.getByLabel('项目名称').fill('无牌组测验');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await button('无牌组测验').click();
  await tab('目录').click();
  await button('新建章节').click();
  dialog = page.getByRole('dialog', { name: '新建章节' });
  await dialog.getByLabel('章节名称').fill('无牌组章节');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await addTask('quiz', '无牌组测验任务');
  await tab('更多').click();
  await page.getByRole('button', { name: /^(进入|查看)测验$/ }).click();
  await heading('项目测验').waitFor();
  await button('添加题目').click();
  dialog = page.getByRole('dialog', { name: '新增题目' });
  await dialog.getByLabel('题干').fill('没有牌组时错题如何继续？');
  await dialog.getByLabel('选项 A', { exact: true }).fill('正确项');
  await dialog.getByLabel('选项 B', { exact: true }).fill('错误项');
  await dialog.getByRole('radio', { name: '正确答案 A', exact: true }).check();
  await dialog.getByLabel('解析').fill('先创建牌组，再从历史转卡。');
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await button('开始作答').click();
  await page.getByRole('radio', { name: /B：错误项/ }).check();
  await button('提交答案').click();
  await page.locator('.quiz-result-score').filter({ hasText: '0 / 1' }).waitFor();
  await page.getByText(/项目还没有牌组/).waitFor();
  await button('前往创建牌组').click();
  const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
  await taskDialog.getByRole('radio', { name: /牌组任务点/ }).waitFor();

  assert.deepEqual(nativeDialogs, [], '产品内确认不得调用浏览器原生对话框');
  assert.deepEqual(errors, [], `页面运行错误：${errors.join('\n')}`);
  console.log('测验列表、专注作答、漏答引导、结果揭晓、转卡与响应式冒烟全部通过');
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
