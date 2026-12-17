import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = process.env.ZHIYU_WEB_ORIGIN ?? process.env.ZHIYU_URL ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium' });

/**
 * Installs the repository test seam (apps/web/app/lib/storage.ts) before the
 * app boots. Tests can make one operation reject, delay it, or count calls.
 */
function installHooks() {
  const hooks = {
    delayMs: 0,
    delayFor: {},
    failOnce: null,
    failMessage: '模拟保存失败',
    counts: {},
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
      if (hooks.delayMs > 0) {
        return new Promise((resolve) => setTimeout(resolve, hooks.delayMs));
      }
      return undefined;
    },
  };
  window.__zhiyuRepositoryHooks = hooks;
}

function setHooks(patch) {
  Object.assign(window.__zhiyuRepositoryHooks, patch);
}

const appearance = (style, theme, motion) =>
  JSON.stringify({ version: 2, style, theme, motion });

const primaryCount = (page) => page.locator('button.ui-button-primary:visible').count();

let failure;
try {
  // ---------------------------------------------------------------------
  // 1. Named loading skeleton, empty state and the single primary action.
  // ---------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    });
    await context.addInitScript(installHooks);
    await context.addInitScript(() => {
      window.__zhiyuRepositoryHooks.delayFor.listProjectOverviews = 700;
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    const loading = page.getByRole('status').filter({ hasText: '正在加载项目列表' });
    await loading.waitFor();
    assert.equal(await page.locator('.ui-skeleton-card').count(), 3, '加载时有骨架卡片占位');
    assert.equal(await page.getByText('暂无项目', { exact: true }).count(), 0);
    await page.getByText('暂无项目', { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => document.activeElement === document.body),
      true,
      '仅访问项目页不应把焦点抢到页面标题',
    );
    assert.equal(await primaryCount(page), 1, '空列表只有一个实心主按钮');
    const create = page.getByRole('button', { name: '新建项目', exact: true });
    assert.equal(await create.count(), 1, '空列表里的「新建项目」是唯一入口');
    assert.ok((await page.locator('.ui-empty-state').innerText()).includes('从一个学习目标开始'));
    assert.equal(await page.locator('.ui-skeleton-card').count(), 0, '加载完成后骨架立即消失');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ---------------------------------------------------------------------
  // 2. Initial load failure shows an alert + retry, retry recovers.
  // ---------------------------------------------------------------------
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addInitScript(installHooks);
    await context.addInitScript(() => {
      window.__zhiyuRepositoryHooks.failOnce = 'listProjectOverviews';
      window.__zhiyuRepositoryHooks.failMessage = '模拟读取失败';
    });
    const page = await context.newPage();
    await page.goto(origin);
    const errorState = page.getByRole('alert').filter({ hasText: '无法加载项目列表' });
    await errorState.waitFor();
    assert.ok((await errorState.innerText()).includes('模拟读取失败'));
    assert.equal(await page.getByRole('heading', { name: '项目', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: '新建项目', exact: true }).count(), 0);
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await page.getByText('暂无项目', { exact: true }).waitFor();
    assert.equal(await errorState.count(), 0);
    await context.close();
  }

  // ---------------------------------------------------------------------
  // 3. Full CRUD, keyboard, focus, validation, failure retry, busy,
  //    double-submit guard, cascade confirmation and toast semantics.
  // ---------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    });
    await context.addInitScript(installHooks);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
    await page.getByText('暂无项目', { exact: true }).waitFor();

    // Focus enters, Escape closes, focus returns to the trigger.
    const emptyCreate = page.getByRole('button', { name: '新建项目', exact: true });
    await emptyCreate.click();
    const createDialog = page.getByRole('dialog', { name: '新建项目' });
    await createDialog.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'project-title');
    assert.equal(
      await page.evaluate(() => document.querySelector('dialog.ui-dialog')?.matches(':modal')),
      true,
      '弹窗以模态方式打开',
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => document.querySelector('dialog.ui-dialog')?.dataset.phase === 'exiting',
      null,
      { timeout: 1000 },
    );
    await createDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () => document.activeElement?.textContent?.trim() === '新建项目',
      null,
      { timeout: 2000 },
    );

    // Field validation is near the field, linked and announced.
    await emptyCreate.click();
    await createDialog.waitFor();
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    const fieldError = createDialog.getByRole('alert');
    await fieldError.waitFor();
    assert.equal(await fieldError.innerText(), '请输入项目名称');
    const titleInput = createDialog.getByLabel('项目名称');
    assert.equal(await titleInput.getAttribute('aria-invalid'), 'true');
    const describedBy = await titleInput.getAttribute('aria-describedby');
    assert.ok(describedBy?.includes('project-title-error'));
    await page.waitForFunction(
      () => document.activeElement?.id === 'project-title',
      null,
      { timeout: 2000 },
    );
    assert.equal(await titleInput.evaluate((node) => node === document.activeElement), true);
    assert.equal(await createDialog.isVisible(), true);
    await titleInput.fill('线性代数');
    assert.equal(await titleInput.getAttribute('aria-invalid'), null);
    await titleInput.press('Enter');
    await createDialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: '线性代数', exact: true }).waitFor();
    await page.locator('.ui-toast').filter({ hasText: '已创建项目' }).waitFor();
    assert.equal(await page.locator('.ui-toast').count(), 1, '同一时刻只有一个 Toast');
    const toastStyle = await page.locator('.ui-toast-region').evaluate((node) => ({
      pointerEvents: getComputedStyle(node).pointerEvents,
      focused: document.activeElement?.closest('.ui-toast-region') !== null,
      live: node.getAttribute('aria-live'),
      role: node.getAttribute('role'),
      animation: node.querySelector('.ui-toast')
        ? getComputedStyle(node.querySelector('.ui-toast')).animationName
        : 'missing',
    }));
    assert.equal(toastStyle.pointerEvents, 'none', 'Toast 不拦截指针');
    assert.equal(toastStyle.focused, false, 'Toast 不接收焦点');
    assert.equal(toastStyle.live, 'polite');
    assert.equal(toastStyle.role, 'status');
    assert.equal(toastStyle.animation, 'ui-toast-pulse', '标准动效 Toast 应轻脉冲');

    const firstCard = page.locator('.project-card').filter({ hasText: '线性代数' });
    assert.equal(
      await firstCard.getByRole('progressbar').getAttribute('aria-valuetext'),
      '还没有任务点（已完成 0 / 0）',
    );
    const firstText = await firstCard.innerText();
    for (const expected of ['已完成 0 / 0 个任务点', '资料 0', '章节 0', '到期卡片 0', '最近活动', '刚刚']) {
      assert.ok(firstText.includes(expected), `项目卡片摘要缺少「${expected}」：${firstText}`);
    }
    assert.equal(await primaryCount(page), 1, '有项目时页头只有一个实心主按钮');
    assert.equal(await projectAnimation(page), 'none', '卡片不做首屏淡入');

    // Keyboard-only create of the second project.
    await page.getByRole('button', { name: '新建项目', exact: true }).focus();
    await page.keyboard.press('Enter');
    const secondDialog = page.getByRole('dialog', { name: '新建项目' });
    await secondDialog.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'project-title');
    await page.keyboard.type('英语精读');
    await page.keyboard.press('Enter');
    await secondDialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: '英语精读', exact: true }).waitFor();
    assert.equal(await page.locator('.ui-toast').count(), 1, '连续成功也只保留一个 Toast');
    assert.equal((await page.locator('.ui-toast').innerText()).trim(), '已创建项目');

    // Rename dialog: initial focus, focus trap, Escape returns to the trigger.
    const renameTrigger = page.getByRole('button', { name: '重命名 线性代数', exact: true });
    await renameTrigger.click();
    const renameDialog = page.getByRole('dialog', { name: '重命名项目' });
    await renameDialog.waitFor();
    const nameInput = renameDialog.getByLabel('项目名称');
    assert.equal(await nameInput.inputValue(), '线性代数');
    assert.equal(await nameInput.evaluate((node) => node === document.activeElement), true);
    const saveButton = renameDialog.getByRole('button', { name: '保存', exact: true });
    await saveButton.focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '关闭重命名项目');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), '保存');
    await page.keyboard.press('Escape');
    await renameDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === '重命名 线性代数',
      null,
      { timeout: 2000 },
    );

    await renameTrigger.click();
    await renameDialog.waitFor();
    await nameInput.fill('高等代数');

    // Save failure keeps the form, the typed title and shows a retryable reason.
    await page.evaluate(setHooks, { failOnce: 'renameProject', failMessage: '磁盘已满，请稍后重试' });
    await renameDialog.getByRole('button', { name: '保存', exact: true }).click();
    const renameError = renameDialog.getByRole('alert');
    await renameError.waitFor();
    assert.equal(await renameError.innerText(), '磁盘已满，请稍后重试');
    assert.equal(await nameInput.inputValue(), '高等代数');
    assert.equal(await nameInput.getAttribute('aria-invalid'), 'true');
    assert.equal(await renameDialog.isVisible(), true);
    assert.equal(await page.getByRole('heading', { name: '线性代数', exact: true }).count(), 1);
    assert.equal(await page.locator('.ui-toast').filter({ hasText: '已重命名项目' }).count(), 0);

    // Busy disables the button, shows progress and ignores duplicate submits.
    await page.evaluate(setHooks, { delayMs: 350, counts: {} });
    await renameDialog.getByRole('button', { name: '保存', exact: true }).click();
    await page.waitForTimeout(60);
    const busySave = renameDialog.getByRole('button', { name: '保存', exact: true });
    assert.equal(await busySave.isDisabled(), true);
    assert.equal(await busySave.getAttribute('aria-busy'), 'true');
    assert.ok((await renameDialog.innerText()).includes('正在保存…'));
    await page.evaluate(() => {
      const form = document.querySelector('dialog.ui-dialog form');
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(
      () => document.querySelector('dialog.ui-dialog')?.dataset.phase === 'exiting',
      null,
      { timeout: 3000 },
    );
    await page.evaluate(() => {
      const form = document.querySelector('dialog.ui-dialog form');
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await renameDialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: '高等代数', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.renameProject), 1);
    await page.locator('.ui-toast').filter({ hasText: '已重命名项目' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: '线性代数', exact: true }).count(), 0);
    await page.evaluate(setHooks, { delayMs: 0 });

    // Seed real content so the delete dialog shows its cascade list.
    await page.getByRole('button', { name: '高等代数', exact: true }).click();
    const directoryTab = page.getByRole('tab', { name: '目录', exact: true });
    await directoryTab.waitFor();
    await directoryTab.click();
    await page.getByRole('button', { name: '新建章节', exact: true }).click();
    const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
    await chapterDialog.getByLabel('章节名称').fill('向量');
    await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
    await chapterDialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: '向量', exact: true }).waitFor();
    await page.getByRole('button', { name: '添加任务点', exact: true }).click();
    const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
    await taskDialog.getByRole('radio', { name: /牌组任务点/ }).check();
    await taskDialog.getByLabel('牌组名称').fill('概念牌组');
    await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
    await taskDialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: '概念牌组', exact: true }).waitFor();
    await page.getByRole('button', { name: '返回项目', exact: true }).click();
    await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
    await page.getByText('已完成 0 / 1 个任务点').waitFor();
    const refreshed = await page.locator('.project-card').filter({ hasText: '高等代数' }).innerText();
    assert.ok(refreshed.includes('章节 1'), `返回后章节数应刷新：${refreshed}`);
    assert.ok(refreshed.includes('资料 0'));
    assert.ok(refreshed.includes('到期卡片 0'));

    // Delete requires acknowledgement and shows the actual cascade.
    await page.getByRole('button', { name: '删除 高等代数', exact: true }).click();
    const deleteDialog = page.getByRole('dialog', { name: '删除项目' });
    await deleteDialog.waitFor();
    assert.equal(await deleteDialog.evaluate((node) => node.querySelector('input[type="checkbox"]') === document.activeElement), true);
    const confirmDelete = deleteDialog.getByRole('button', { name: '确认删除', exact: true });
    assert.equal(await confirmDelete.isDisabled(), true, '未勾选时确认不可用');
    const cascade = deleteDialog.getByRole('list', { name: '级联删除清单' });
    const cascadeText = await cascade.innerText();
    assert.ok(cascadeText.includes('章节 1 个 · 任务点 1 个'), cascadeText);
    assert.ok(cascadeText.includes('牌组 1 个 · 卡片 0 张'), cascadeText);
    assert.ok((await deleteDialog.innerText()).includes('无法恢复'));
    const checkbox = deleteDialog.getByLabel('我已知晓，删除后无法恢复');
    assert.equal(await checkbox.isChecked(), false);
    await checkbox.check();
    assert.equal(await confirmDelete.isDisabled(), false);

    // Success toast and a refresh error coexist: success never clears errors.
    await page.evaluate(setHooks, {
      delayMs: 300,
      counts: {},
      failOnce: 'listProjectOverviews',
      failMessage: '模拟读取刷新失败',
    });
    await confirmDelete.click();
    await page.waitForTimeout(60);
    const busyConfirm = deleteDialog.getByRole('button', { name: '确认删除', exact: true });
    assert.equal(await busyConfirm.isDisabled(), true);
    assert.equal(await busyConfirm.getAttribute('aria-busy'), 'true');
    assert.ok((await deleteDialog.innerText()).includes('正在删除…'));
    await deleteDialog.waitFor({ state: 'hidden' });
    await page.getByText('已删除项目', { exact: true }).waitFor();
    const refreshError = page.getByRole('alert').filter({ hasText: '模拟读取刷新失败' });
    await refreshError.waitFor();
    assert.equal(await page.getByRole('heading', { name: '高等代数', exact: true }).count(), 0);
    assert.equal(await page.getByRole('heading', { name: '英语精读', exact: true }).count(), 1);
    assert.equal(await page.locator('.ui-toast').count(), 1);
    assert.equal(await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.deleteProject), 1);
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '项目', null, { timeout: 3000 });
    await page.evaluate(setHooks, { delayMs: 0 });
    await refreshError.getByRole('button', { name: '重试', exact: true }).click();
    await page.getByRole('heading', { name: '英语精读', exact: true }).waitFor();
    assert.equal(await refreshError.count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ---------------------------------------------------------------------
  // 4. Reduced motion: no animation on entry/exit, closes to final state.
  // ---------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    });
    await context.addInitScript(installHooks);
    await context.addInitScript(() => {
      localStorage.setItem(
        'zhiyu:appearance',
        JSON.stringify({ version: 2, style: 'md3', theme: 'light', motion: 'reduced' }),
      );
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByText('暂无项目', { exact: true }).waitFor();
    assert.equal(await page.locator('html').evaluate((root) => root.dataset.motion), 'reduced');
    await page.getByRole('button', { name: '新建项目', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '新建项目' });
    await dialog.waitFor();
    const reduced = await page.locator('dialog.ui-dialog').evaluate((node) => ({
      animation: getComputedStyle(node).animationName,
      transition: getComputedStyle(node).transitionDuration,
    }));
    assert.equal(reduced.animation, 'none', '减弱动效下弹窗没有动画');
    assert.equal(reduced.transition, '0s');
    await page.evaluate(() => {
      window.__observedPhases = [];
      const node = document.querySelector('dialog.ui-dialog');
      window.__phaseObserver = new MutationObserver(() => {
        window.__observedPhases.push(node.dataset.phase);
      });
      window.__phaseObserver.observe(node, { attributes: true, attributeFilter: ['data-phase'] });
    });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    const observedPhases = await page.evaluate(() => {
      window.__phaseObserver?.disconnect();
      return window.__observedPhases;
    });
    assert.ok(
      !observedPhases.includes('exiting'),
      `减弱动效下不应进入退场中间态：${observedPhases.join(',')}`,
    );
    // Presence reaches its final phase before the native-dialog close effect
    // commits; wait for that same final condition instead of observing a
    // single microtask boundary.
    await page.waitForFunction(
      () => document.querySelector('dialog.ui-dialog')?.open !== true,
      null,
      { timeout: 2000 },
    );
    assert.equal(await page.evaluate(() => document.querySelector('dialog.ui-dialog')?.open ?? false), false);
    await page.getByRole('button', { name: '新建项目', exact: true }).focus();
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    await page.keyboard.type('无动效');
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: '无动效', exact: true }).waitFor();
    await page.locator('.ui-toast').filter({ hasText: '已创建项目' }).waitFor();
    assert.equal(
      await page.locator('.ui-toast').evaluate((node) => getComputedStyle(node).animationName),
      'none',
      '减弱动效 Toast 应立即到终态',
    );
    await context.close();
  }

  // ---------------------------------------------------------------------
  // 5. Responsive matrix: 390 / 720 / 1008 / 1440 × style × theme × motion.
  // ---------------------------------------------------------------------
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    });
    await context.addInitScript(installHooks);
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByText('暂无项目', { exact: true }).waitFor();
    for (const title of ['数学一', '数学二', '数学三']) {
      await page.getByRole('button', { name: '新建项目', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '新建项目' });
      await dialog.waitFor();
      await dialog.getByLabel('项目名称').fill(title);
      await dialog.getByRole('button', { name: '创建', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
    }
    await page.locator('.ui-toast').waitFor({ state: 'detached' }).catch(() => {});

    for (const style of ['md3', 'winui']) {
      for (const theme of ['light', 'dark']) {
        for (const motion of ['standard', 'reduced']) {
          await page.evaluate(
            ({ style, theme, motion, value }) => {
              localStorage.setItem('zhiyu:appearance', value);
            },
            { style, theme, motion, value: appearance(style, theme, motion) },
          );
          await page.reload();
          await page.getByRole('heading', { name: '数学一', exact: true }).waitFor();
          const root = await page.locator('html').evaluate((node) => ({
            style: node.dataset.style,
            theme: node.dataset.theme,
            motion: node.dataset.motion,
          }));
          assert.deepEqual(root, { style, theme, motion });
          const label = `${style}/${theme}/${motion}`;
          for (const width of [390, 720, 1008, 1440]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await page.waitForTimeout(40);
            const layout = await page.evaluate(() => {
              const cards = [...document.querySelectorAll('.project-card')];
              const firstTop = cards[0]?.getBoundingClientRect().top ?? 0;
              const columns = cards.filter(
                (card) => Math.abs(card.getBoundingClientRect().top - firstTop) < 2,
              ).length;
              const overflow = document.documentElement.scrollWidth - window.innerWidth;
              const overflowElements = [...document.querySelectorAll('body *')]
                .filter((node) => {
                  const rect = node.getBoundingClientRect();
                  return rect.width > 0 && (rect.right > window.innerWidth + 1 || rect.left < -1);
                })
                .slice(0, 5)
                .map((node) => node.className || node.tagName);
              const interactive = [
                ...document.querySelectorAll(
                  '.ui-button, .ui-icon-button, .project-card-link, .ui-check input',
                ),
              ]
                .filter((node) => node.getClientRects().length > 0)
                .map((node) => {
                  const rect = node.getBoundingClientRect();
                  return {
                    label: node.getAttribute('aria-label') || node.textContent?.trim(),
                    width: rect.width,
                    height: rect.height,
                  };
                });
              return {
                columns,
                overflow,
                overflowElements,
                tooSmall: interactive.filter((item) => item.width < 44 || item.height < 44),
                cardAnimation: cards.length ? getComputedStyle(cards[0]).animationName : '',
                cardTransform: cards.length ? getComputedStyle(cards[0]).transform : '',
                primary: document.querySelectorAll('button.ui-button-primary').length,
              };
            });
            assert.ok(layout.overflow <= 1, `${label}@${width}: 横向溢出 ${layout.overflow}px ${layout.overflowElements}`);
            assert.equal(layout.columns, width < 600 ? 1 : width < 1008 ? 2 : 3, `${label}@${width}: 列数 ${layout.columns}`);
            assert.deepEqual(layout.tooSmall, [], `${label}@${width}: 命中区不足 44×44`);
            assert.equal(layout.cardAnimation, 'none', `${label}@${width}: 卡片不做入场动画`);
            assert.equal(layout.cardTransform, 'none', `${label}@${width}: 卡片悬停不上浮`);
            assert.equal(layout.primary, 1, `${label}@${width}: 只有一个实心主按钮`);
          }

          // Dialog form: rounded + narrow is a bottom sheet, everything else centered.
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(40);
          await page.getByRole('button', { name: '新建项目', exact: true }).click();
          const dialog = page.getByRole('dialog', { name: '新建项目' });
          await dialog.waitFor();
          await page.locator('dialog.ui-dialog').evaluate((node) =>
            Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {}))),
          );
          const sheet = await page.locator('dialog.ui-dialog').evaluate((node) => {
            const rect = node.getBoundingClientRect();
            const handle = node.querySelector('.ui-dialog-handle');
            const style = getComputedStyle(node);
            return {
              width: rect.width,
              left: rect.left,
              bottom: rect.bottom,
              top: rect.top,
              animation: style.animationName,
              handle: handle ? getComputedStyle(handle).display : 'missing',
            };
          });
          const expectedSheet = style === 'md3';
          assert.equal(sheet.handle, expectedSheet ? 'block' : 'none', `${label}: 底部表单把手`);
          assert.equal(
            sheet.animation,
            motion === 'reduced' ? 'none' : expectedSheet ? 'ui-sheet-enter' : 'ui-dialog-enter-compact',
            `${label}: 弹窗动画`,
          );
          if (expectedSheet) {
            assert.ok(Math.abs(sheet.width - 390) <= 1, `${label}: 底部表单铺满宽度`);
            assert.ok(Math.abs(sheet.bottom - 844) <= 2, `${label}: 底部表单贴住视口底部`);
            assert.ok(sheet.top > 200, `${label}: 底部表单从底部出现`);
          } else {
            assert.ok(Math.abs(sheet.width - 358) <= 1, `${label}: 紧凑窄屏仍是居中对话框`);
            assert.ok(sheet.bottom < 840 && sheet.top > 20, `${label}: 居中对话框不贴底`);
          }
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });

          if (style === 'md3') {
            await page.setViewportSize({ width: 720, height: 900 });
            await page.waitForTimeout(40);
            await page.getByRole('button', { name: '新建项目', exact: true }).click();
            await dialog.waitFor();
            await page.locator('dialog.ui-dialog').evaluate((node) =>
              Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {}))),
            );
            const centered = await page.locator('dialog.ui-dialog').evaluate((node) => {
              const rect = node.getBoundingClientRect();
              return {
                width: rect.width,
                centre: rect.left + rect.width / 2,
                animation: getComputedStyle(node).animationName,
                handle: getComputedStyle(node.querySelector('.ui-dialog-handle')).display,
              };
            });
            assert.ok(Math.abs(centered.width - 480) <= 1, `${label}@720: 居中对话框宽 480`);
            assert.ok(Math.abs(centered.centre - 360) <= 2, `${label}@720: 对话框水平居中`);
            assert.equal(centered.handle, 'none');
            assert.equal(centered.animation, motion === 'reduced' ? 'none' : 'ui-dialog-enter');
            await page.keyboard.press('Escape');
            await dialog.waitFor({ state: 'hidden' });
          }
        }
      }
    }

    // 200% text zoom at 390px: list and dialog reflow without overflow.
    await page.evaluate(() => {
      localStorage.setItem(
        'zhiyu:appearance',
        JSON.stringify({ version: 2, style: 'md3', theme: 'light', motion: 'standard' }),
      );
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.getByRole('heading', { name: '数学一', exact: true }).waitFor();
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'test-text-zoom';
      style.textContent =
        ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
      document.head.append(style);
    });
    await page.waitForTimeout(50);
    const zoomed = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const clipped = [...document.querySelectorAll('.project-card, .ui-button, .ui-badge')]
        .filter((node) => node.getClientRects().length > 0)
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.className);
      return { overflow, clipped };
    });
    assert.ok(zoomed.overflow <= 1, `200% 文本放大横向溢出 ${zoomed.overflow}px`);
    assert.deepEqual(zoomed.clipped, [], `200% 文本放大内容被截断：${zoomed.clipped}`);
    await page.getByRole('button', { name: '新建项目', exact: true }).click();
    const zoomedDialog = page.getByRole('dialog', { name: '新建项目' });
    await zoomedDialog.waitFor();
    await zoomedDialog.evaluate((node) =>
      Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {}))),
    );
    const bounds = await zoomedDialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    assert.ok(bounds.left >= -1 && bounds.right <= bounds.innerWidth + 1, '200% 文本放大弹窗不越界');
    assert.ok(bounds.top >= -1 && bounds.bottom <= bounds.innerHeight + 1, '200% 文本放大弹窗在视口内');
    assert.ok(bounds.scrollWidth - bounds.innerWidth <= 1, '200% 文本放大弹窗打开时无横向溢出');
    await context.close();
  }

  console.log('projects-smoke: 全部通过');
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

function projectAnimation(page) {
  return page.locator('.project-card').first().evaluate((node) => getComputedStyle(node).animationName);
}
