import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const rootDir = fileURLToPath(new URL('../../../', import.meta.url));
const artifactsDir = join(rootDir, '.artifacts');
const origin = (
  process.env.ZHIYU_WEB_ORIGIN
  ?? process.env.ZHIYU_URL
  ?? 'http://127.0.0.1:3217'
).replace(/\/+$/, '');
await mkdir(artifactsDir, { recursive: true });

const TEXT_ZOOM_CSS =
  ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;'
  + '--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;'
  + '--font-size-section:40px;--line-height-section:56px;--font-size-page-title:48px;--line-height-page-title:64px;}';

const UNDO_TEMP = '撤回没有完成，请重试。当前卡片、答案与已保存的评分保持不变。';
const UNDO_CONFLICT = '撤回未完成：这张卡片或所在牌组的复习状态在评分后已经变化，本次评分没有回退。当前界面保持不变。';
const UNDO_UNAVAILABLE = '这次撤回已不可用，撤回按钮已移除；当前界面与已保存的评分保持不变。';

function installHooks() {
  const probe = {
    counts: {},
    workspaces: {},
    reviewResults: [],
    undoResults: [],
    overviews: null,
    failUndoOnce: null,
    delayOnce: null,
    delayFor: {},
    reviewsUpdated: 0,
  };
  window.__zhiyuProbe = probe;
  window.addEventListener('zhiyu:reviews-updated', () => {
    probe.reviewsUpdated += 1;
  });
  window.__zhiyuRepositoryHooks = {
    counts: probe.counts,
    before(operation) {
      probe.counts[operation] = (probe.counts[operation] || 0) + 1;
      if (operation === 'undoLastReview' && probe.failUndoOnce) {
        const failure = probe.failUndoOnce;
        probe.failUndoOnce = null;
        const error = new Error(failure.message || 'simulated undo failure');
        if (failure.code) error.code = failure.code;
        throw error;
      }
      if (probe.delayOnce && probe.delayOnce.operation === operation) {
        const ms = probe.delayOnce.ms;
        probe.delayOnce = null;
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
      if ((probe.delayFor[operation] || 0) > 0) {
        const ms = probe.delayFor[operation];
        delete probe.delayFor[operation];
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
      return undefined;
    },
    after(operation, args, result) {
      if (operation === 'workspace' && typeof args[0] === 'string') {
        try {
          probe.workspaces[args[0]] = JSON.parse(JSON.stringify(result));
        } catch {
          // Test evidence only.
        }
      }
      if (operation === 'reviewCard') probe.reviewResults.push(result);
      if (operation === 'undoLastReview') probe.undoResults.push(result);
      if (operation === 'listProjectOverviews') {
        try {
          probe.overviews = JSON.parse(JSON.stringify(result));
        } catch {
          // Test evidence only.
        }
      }
    },
  };
}

const browser = await chromium.launch({
  channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
});

let failure;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  const button = (name) => page.getByRole('button', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const undoButton = () => page.getByRole('button', { name: '撤回上一张评分', exact: true });
  const undoAction = () => page.locator('[data-review-undo-action]');
  const probe = (fn, arg) => page.evaluate(fn, arg);
  const counts = () => page.evaluate(() => ({ ...window.__zhiyuProbe.counts }));

  async function createProjectWithDeck(title, deckTitle, cards) {
    await page.goto(origin);
    await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
    let dialog = page.getByRole('dialog', { name: '新建项目' });
    await dialog.getByLabel('项目名称').fill(title);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await heading(title).waitFor();
    await button(title).click();
    await page.waitForURL(/\/project\/[^/]+$/);
    const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);

    await page.getByRole('tab', { name: '目录', exact: true }).click();
    await button('新建章节').click();
    dialog = page.getByRole('dialog', { name: '新建章节' });
    await dialog.getByLabel('章节名称').fill(`${title}章节`);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('添加任务点').click();
    dialog = page.getByRole('dialog', { name: '新建任务点' });
    await dialog.getByRole('radio', { name: /牌组任务点/ }).check();
    await dialog.getByLabel('牌组名称').fill(deckTitle);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await heading(deckTitle).waitFor();

    await page.getByRole('tab', { name: '更多', exact: true }).click();
    await page.locator('[data-entry="cards"]').click();
    await page.waitForURL(/\/cards$/);
    for (const card of cards) {
      await button(`在牌组「${deckTitle}」中新增卡片`).click();
      dialog = page.getByRole('dialog', { name: '新增卡片' });
      await dialog.getByLabel('正面', { exact: true }).fill(card.front);
      await dialog.getByLabel('背面', { exact: true }).fill(card.back);
      await dialog.getByRole('button', { name: '新增', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.locator('.cards-row').filter({ has: page.getByText(card.front, { exact: true }) }).waitFor();
    }
    return { projectId, title, deckTitle, cards };
  }

  // -------------------------------------------------------------------
  // Seed: project R has a two-card deck; Today has project T1 (single-card deck)
  // and project T2 (two-card deck) so both can first complete a task point.
  // -------------------------------------------------------------------
  const R = await createProjectWithDeck('撤回项目', '双卡牌组', [
    { front: '撤回甲卡', back: '撤回甲答案' },
    { front: '撤回乙卡', back: '撤回乙答案' },
  ]);
  const T1 = await createProjectWithDeck('今日甲项目', '今日甲牌组', [
    { front: '今日甲单卡', back: '今日甲答案' },
  ]);
  const T2 = await createProjectWithDeck('今日乙项目', '今日乙牌组', [
    { front: '今日乙第一卡', back: '今日乙第一答案' },
    { front: '今日乙第二卡', back: '今日乙第二答案' },
  ]);

  const waitWorkspaceCard = (projectId, cardId, expected) =>
    page.waitForFunction(({ projectId: pid, cardId: cid, expected: want }) => {
      const view = window.__zhiyuProbe.workspaces[pid];
      const card = view?.cards?.find((item) => item.id === cid);
      if (!card || !Array.isArray(card.reviews) || card.reviews.length !== want.count) return false;
      if (want.rating !== undefined && card.reviews[want.count - 1]?.rating !== want.rating) return false;
      if (want.due !== undefined && new Date(card.schedule?.due).getTime() !== want.due) return false;
      return true;
    }, { projectId, cardId, expected });

  const waitTaskCompleted = (projectId, completed) =>
    page.waitForFunction(({ pid, value }) =>
      window.__zhiyuProbe.workspaces[pid]?.tasks?.find((task) => task.task_type === 'deck')?.completed === value,
    { pid: projectId, value: completed });

  // -------------------------------------------------------------------
  // 1. Project review (project R, two cards / one deck): pending single undo,
  //    temp failure retry, back to unrevealed previous card, focus, DB restore.
  // -------------------------------------------------------------------
  await page.goto(`${origin}/project/${R.projectId}/cards`);
  await heading(R.deckTitle).waitFor();
  await page.waitForFunction((pid) =>
    window.__zhiyuProbe.workspaces[pid]?.cards?.length === 2, R.projectId);
  const cardA = await page.locator('.cards-row').filter({ has: page.getByText(R.cards[0].front, { exact: true }) }).getAttribute('data-card-id');
  const cardB = await page.locator('.cards-row').filter({ has: page.getByText(R.cards[1].front, { exact: true }) }).getAttribute('data-card-id');
  assert.ok(cardA && cardB && cardA !== cardB);
  const initialWorkspaceR = await probe((pid) => window.__zhiyuProbe.workspaces[pid], R.projectId);
  const initialDueA = new Date(initialWorkspaceR.cards.find((card) => card.id === cardA).schedule.due).getTime();
  const initialDueB = new Date(initialWorkspaceR.cards.find((card) => card.id === cardB).schedule.due).getTime();
  const storageBeforeProject = await probe(() => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
  }));

  await page.locator('.cards-panel .ui-button-primary').click();
  await page.locator('.review-focus').waitFor();
  assert.equal(await undoButton().count(), 0, 'no undo control before any submitted rating');
  assert.equal(await page.locator('#review-current-question').innerText(), R.cards[0].front);
  await button('显示答案').click();
  await page.locator('.review-rating-grid').waitFor();
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.waitForFunction(({ cid }) => window.__zhiyuProbe.counts.reviewCard === 1
    && document.querySelector('.review-card-stage')?.getAttribute('data-swapping') === 'false'
    && document.querySelector('.review-card-question')?.textContent === '撤回乙卡', { cid: cardB });
  await undoButton().waitFor();
  assert.equal(await undoAction().getAttribute('aria-label'), null);
  assert.equal(await undoAction().innerText(), '撤回上一张评分');
  assert.equal(await page.locator('.review-focus .review-progress').getAttribute('aria-valuenow'), '1');
  assert.equal(await page.locator('.review-card-answer').count(), 0, 'next card starts unrevealed');

  // Required layout / appearance / 200% matrix on an actually pending undo state.
  const originalDataset = await probe(() => ({
    style: document.documentElement.dataset.style,
    theme: document.documentElement.dataset.theme,
    motion: document.documentElement.dataset.motion,
  }));
  const matrix = [];
  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        await probe(({ s, t, m }) => {
          document.documentElement.dataset.style = s;
          document.documentElement.dataset.theme = t;
          document.documentElement.dataset.motion = m;
        }, { s: style, t: theme, m: motion });
        for (const [width, height] of [[1440, 900], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(70);
          const label = `${style}/${theme}/${motion}@${width}`;
          const state = await page.evaluate(() => {
            const control = document.querySelector('[data-review-undo-root]');
            const action = document.querySelector('[data-review-undo-action]');
            const rect = action?.getBoundingClientRect();
            return {
              overflow: document.documentElement.scrollWidth - window.innerWidth,
              rect: rect ? { width: rect.width, height: rect.height, left: rect.left, right: rect.right } : null,
              clipped: action ? action.scrollWidth > action.clientWidth + 1 || action.scrollHeight > action.clientHeight + 1 : true,
              controlOverflow: control ? control.scrollWidth - control.clientWidth : null,
              running: document.getAnimations().filter((animation) => animation.playState === 'running').length,
              buttonsBelow44: [...document.querySelectorAll('.review-focus button')]
                .filter((node) => node.getClientRects().length > 0)
                .map((node) => node.getBoundingClientRect())
                .filter((r) => r.width < 43.5 || r.height < 43.5).length,
            };
          });
          assert.ok(state.overflow <= 1, `${label}: horizontal overflow ${state.overflow}`);
          assert.ok(state.rect && state.rect.width >= 44 && state.rect.height >= 44, `${label}: undo hit target ${JSON.stringify(state.rect)}`);
          assert.ok(state.rect.left >= 0 && state.rect.right <= width + 1, `${label}: undo horizontal bounds`);
          assert.equal(state.clipped, false, `${label}: undo text clipped`);
          assert.ok(state.controlOverflow <= 1, `${label}: undo control overflow`);
          assert.equal(state.buttonsBelow44, 0, `${label}: some review action is below 44px`);
          if (motion === 'reduced') assert.equal(state.running, 0, `${label}: animations still running`);
          await undoAction().focus();
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-review-undo-action')), 'true');
          matrix.push(label);
          if (style === 'md3' && theme === 'light' && motion === 'standard' && width === 1440) {
            await page.screenshot({ path: join(artifactsDir, 'review-undo-smoke-active-1440.png'), fullPage: true });
          }
          if (style === 'winui' && theme === 'dark' && motion === 'reduced' && width === 390) {
            await page.screenshot({ path: join(artifactsDir, 'review-undo-smoke-active-390.png'), fullPage: true });
          }
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate((css) => {
          const node = document.createElement('style');
          node.setAttribute('data-review-undo-zoom', 'true');
          node.textContent = css;
          document.head.append(node);
        }, TEXT_ZOOM_CSS);
        await page.waitForTimeout(50);
        const zoom = await page.evaluate(() => {
          const action = document.querySelector('[data-review-undo-action]');
          const control = document.querySelector('[data-review-undo-root]');
          const rect = action?.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            rect: rect ? { width: rect.width, height: rect.height, left: rect.left, right: rect.right } : null,
            clipped: action ? action.scrollWidth > action.clientWidth + 1 || action.scrollHeight > action.clientHeight + 1 : true,
            controlOverflow: control ? control.scrollWidth - control.clientWidth : null,
          };
        });
        const zoomLabel = `${style}/${theme}/${motion}/200%@390`;
        assert.ok(zoom.overflow <= 1, `${zoomLabel}: page overflow ${zoom.overflow}`);
        assert.ok(zoom.rect && zoom.rect.width >= 44 && zoom.rect.height >= 44 && zoom.rect.left >= 0 && zoom.rect.right <= 391, `${zoomLabel}: zoomed hit target ${JSON.stringify(zoom.rect)}`);
        assert.equal(zoom.clipped, false, `${zoomLabel}: undo clipped`);
        assert.ok(zoom.controlOverflow <= 1, `${zoomLabel}: undo control overflow`);
        await page.evaluate(() => document.querySelectorAll('style[data-review-undo-zoom]').forEach((node) => node.remove()));
      }
    }
  }
  await probe((original) => {
    document.documentElement.dataset.style = original.style;
    document.documentElement.dataset.theme = original.theme;
    document.documentElement.dataset.motion = original.motion;
  }, originalDataset);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(80);
  assert.equal(await undoButton().count(), 1, 'unrelated appearance changes never cleared pending handle');

  // Temporary undo error keeps the current card, answer state and retryable button.
  await probe(() => {
    window.__zhiyuProbe.failUndoOnce = { code: 'SQLITE_BUSY', message: 'SQLITE_INTERNAL_SECRET_DRIVER' };
  });
  await button('显示答案').click();
  await page.locator('.review-card-answer').waitFor();
  const undoCountBeforeTemp = (await counts()).undoLastReview || 0;
  await undoButton().click();
  const undoError = page.locator('[data-review-undo-error]');
  await undoError.waitFor();
  assert.equal(await undoError.innerText(), UNDO_TEMP);
  assert.equal((await page.locator('.review-focus').innerText()).includes('SQLITE_INTERNAL_SECRET'), false);
  assert.equal(await page.locator('#review-current-question').innerText(), R.cards[1].front);
  assert.equal(await page.locator('.review-card-answer').isVisible(), true, 'temp failure keeps the already revealed answer');
  assert.ok((await page.locator('.review-card-answer').innerText()).includes(R.cards[1].back));
  assert.equal(await page.locator('.review-focus .review-progress').getAttribute('aria-valuenow'), '1');
  assert.equal(await undoButton().isEnabled(), true);
  assert.equal((await counts()).undoLastReview, undoCountBeforeTemp + 1);
  assert.equal(await undoButton().count(), 1, 'retry keeps its accessible name after temporary failure');

  await undoButton().click();
  await page.waitForFunction(() => document.querySelector('[data-review-undo-action]') === null);
  assert.equal(await page.locator('#review-current-question').innerText(), R.cards[0].front, 'undo returns to previous front');
  assert.equal(await page.locator('.review-card-answer').count(), 0, 'undo returns with answer hidden');
  assert.equal(await page.locator('.review-rating-grid').count(), 0);
  assert.equal(await page.locator('.review-focus .review-progress').getAttribute('aria-valuenow'), '0');
  await page.waitForFunction(() => document.activeElement?.id === 'review-current-question');
  const projectUndoAnnouncement = page.locator('.review-focus [role="status"]').filter({ hasText: '已撤回上一张评分，请重新作答。本轮已完成 0 / 2 张；更早的评分不能再撤回' });
  await projectUndoAnnouncement.waitFor();
  assert.equal(await page.locator('[data-review-undo-error]').count(), 0);
  assert.equal((await counts()).reviewCard || 0, 1, 'undo itself never writes a review');
  await waitWorkspaceCard(R.projectId, cardA, { count: 0, due: initialDueA });
  await waitWorkspaceCard(R.projectId, cardB, { count: 0, due: initialDueB });
  await waitTaskCompleted(R.projectId, 0);
  assert.equal((await probe(() => window.__zhiyuProbe.undoResults.at(-1)?.card?.reviews?.length)), 0);

  // Re-rate with a different grade: only one fresh log, old undone log gone.
  await button('显示答案').click();
  await page.getByRole('button', { name: /^简单/ }).click();
  await page.waitForFunction(({ cid }) => window.__zhiyuProbe.counts.reviewCard === 2
    && document.querySelector('.review-card-question')?.textContent === '撤回乙卡', { cid: cardB });
  await undoButton().waitFor();
  await waitWorkspaceCard(R.projectId, cardA, { count: 1, rating: 4 });

  // Rate B -> completion page; both cards now complete the deck task point.
  await button('显示答案').click();
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.locator('.review-complete').waitFor();
  await page.waitForFunction((pid) => window.__zhiyuProbe.workspaces[pid]?.tasks?.find((task) => task.task_type === 'deck')?.completed === 1, R.projectId);
  await waitWorkspaceCard(R.projectId, cardB, { count: 1, rating: 3 });
  assert.match(await page.locator('.review-complete').innerText(), /本轮复习完成/);
  assert.equal(await page.locator('.review-task-complete').count(), 1);
  assert.match(await page.locator('.review-task-complete').innerText(), /双卡牌组.*已完成/);
  assert.equal(await undoButton().count(), 1, 'completion page exposes pending undo');
  await page.screenshot({ path: join(artifactsDir, 'review-undo-smoke-complete.png') });

  // Real undo from completion page -> back to last card, summary/task notice disappear, task_point restored.
  await undoButton().click();
  await page.waitForFunction(() => document.querySelector('.review-complete') === null);
  assert.equal(await page.locator('#review-current-question').innerText(), R.cards[1].front);
  assert.equal(await page.locator('.review-card-answer').count(), 0);
  assert.equal(await page.locator('.review-focus .review-progress').getAttribute('aria-valuenow'), '1');
  await page.waitForFunction(() => document.activeElement?.id === 'review-current-question');
  assert.equal(await page.locator('.review-task-complete').count(), 0);
  assert.equal(await undoButton().count(), 0, 'after undo no earlier rating can be undone');
  assert.equal((await counts()).reviewCard || 0, 3, 'completion undo does not write a review');
  await waitWorkspaceCard(R.projectId, cardB, { count: 0, due: initialDueB });
  await waitTaskCompleted(R.projectId, 0);
  assert.ok((await probe(() => window.__zhiyuProbe.undoResults.at(-1)?.taskPointRestored?.id)));

  // Re-rate B with Again -> exactly one fresh log and task completion returns once.
  await button('显示答案').click();
  await page.getByRole('button', { name: /^重来/ }).click();
  await page.locator('.review-complete').waitFor();
  await waitWorkspaceCard(R.projectId, cardB, { count: 1, rating: 1 });
  await waitTaskCompleted(R.projectId, 1);
  assert.match(await page.locator('.review-task-complete').innerText(), /双卡牌组.*已完成/);
  assert.equal((await counts()).reviewCard || 0, 4);
  assert.equal(await undoButton().count(), 1);

  // Deterministic conflict injection: current completion screen remains, no cursor change, alert persistent, focus retained.
  await probe(() => {
    window.__zhiyuProbe.failUndoOnce = { code: 'REVIEW_UNDO_CONFLICT', message: 'INTERNAL_CONFLICT_SQL_DETAIL' };
  });
  const conflictUndoBefore = (await counts()).undoLastReview || 0;
  await undoButton().click();
  await page.locator('[data-review-undo-error]').waitFor();
  assert.equal(await page.locator('[data-review-undo-error]').innerText(), UNDO_CONFLICT);
  assert.equal((await page.locator('.review-focus').innerText()).includes('INTERNAL_CONFLICT_SQL_DETAIL'), false);
  assert.equal(await page.locator('.review-complete').count(), 1, 'conflict preserves completion screen');
  assert.equal(await page.locator('.review-focus .review-progress').getAttribute('aria-valuenow'), '2');
  assert.equal(await undoButton().count(), 0, 'conflict burns UI handle');
  await page.waitForFunction(() => document.activeElement?.tagName === 'H3' && document.activeElement?.textContent === '本轮复习完成');
  assert.equal((await counts()).undoLastReview, conflictUndoBefore + 1);
  assert.equal((await counts()).reviewCard || 0, 4);
  await waitWorkspaceCard(R.projectId, cardB, { count: 1, rating: 1 });
  await waitTaskCompleted(R.projectId, 1);
  await button('返回卡片页').click();
  await heading(R.deckTitle).waitFor();
  assert.equal(await undoButton().count(), 0, 'leaving review clears handle');
  await page.reload();
  await heading(R.deckTitle).waitFor();
  assert.equal(await undoButton().count(), 0, 'reload never restores undo');
  const storageAfterProject = await probe(() => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
  }));
  assert.equal(storageAfterProject.local.some((key) => /undo|pending|handle/i.test(key)), false);
  assert.equal(
    storageAfterProject.session.some((key) => /undo|handle/i.test(key)
      || (/pending/i.test(key) && !key.startsWith('zhiyu:workspace-pending-return:'))),
    false,
  );
  assert.equal(await probe(() => Object.keys(sessionStorage)
    .filter((key) => !key.startsWith('zhiyu:workspace-') && !key.startsWith('zhiyu:today-return'))
    .some((key) => /undo|handle|pendingUndo|reviewUndo/i.test(sessionStorage.getItem(key) || ''))), false);
  assert.equal(page.url().includes('undo'), false);
  assert.deepEqual(storageAfterProject.local, storageBeforeProject.local);

  // -------------------------------------------------------------------
  // 2. Today across two projects: cross-project undo returns to exact card;
  //    double-click/delay guards one call; completion undo restores only the
  //    last task point while keeping the other project's completed deck.
  // -------------------------------------------------------------------
  await page.goto(`${origin}/today`);
  await page.locator('[data-today-state="active"]').waitFor();
  await page.locator('[data-today-card-id]').waitFor();
  const todayQueueCalls = (await counts()).getTodayReviewQueue || 0;
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-project'), T1.projectId);
  assert.equal(await undoButton().count(), 0);
  await button('显示答案').click();
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.waitForFunction((pid) => document.querySelector('[data-today-card-id]')?.getAttribute('data-today-project') === pid, T2.projectId);
  await page.waitForFunction(() => document.querySelector('.review-card-stage')?.getAttribute('data-swapping') === 'false');
  assert.equal(await page.locator('#review-current-question').innerText(), T2.cards[0].front);
  assert.equal(await undoButton().count(), 1, 'undo pending after first Today rating');
  assert.equal((await counts()).reviewCard || 0, 1);
  await button('显示答案').click();
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.waitForFunction((front) => document.querySelector('#review-current-question')?.textContent === front, T2.cards[1].front);
  await page.waitForFunction(() => document.querySelector('.review-card-stage')?.getAttribute('data-swapping') === 'false');
  assert.equal((await counts()).reviewCard || 0, 2);
  assert.equal(await undoButton().count(), 1);
  // Reveal the current third card so rating buttons exist while undoing the previous one.
  await button('显示答案').click();
  await page.locator('.review-rating-grid').waitFor();
  const reviewsUpdatedBeforeRapidUndo = await probe(() => window.__zhiyuProbe.reviewsUpdated);
  await probe(() => { window.__zhiyuProbe.delayOnce = { operation: 'undoLastReview', ms: 800 }; });
  const undoBeforeRapid = (await counts()).undoLastReview || 0;
  await undoAction().evaluate((node) => {
    node.click();
    node.click();
  });
  await page.waitForFunction(() =>
    document.querySelector('[data-review-undo-action]')?.getAttribute('aria-busy') === 'true'
    && document.querySelector('[data-review-undo-action]')?.textContent?.includes('正在撤回'));
  assert.equal(await undoButton().isDisabled(), true, 'undoing disables itself with stable accessible name');
  for (const box of await page.locator('.review-rating-grid button').all()) {
    assert.equal(await box.isDisabled(), true, 'undoing disables every rating button');
  }
  assert.equal(await button('退出今日复习').isDisabled(), true, 'undoing blocks exit');
  assert.equal(await page.locator('.review-rating-grid').count(), 1);
  assert.equal((await counts()).undoLastReview, undoBeforeRapid + 1, 'rapid double click issues one undo call');
  await page.waitForFunction((front) => document.querySelector('#review-current-question')?.textContent === front
    && document.querySelector('[data-today-state="active"]') !== null, T2.cards[0].front);
  assert.equal(await undoButton().count(), 0);
  assert.equal(await page.locator('.review-card-answer').count(), 0, 'Today undo returns unrevealed');
  assert.equal(await page.locator('.today-review-focus .review-progress').getAttribute('aria-valuenow'), '1');
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-project'), T2.projectId);
  await page.waitForFunction(() => document.activeElement?.id === 'review-current-question');
  assert.equal((await counts()).getTodayReviewQueue || 0, todayQueueCalls, 'Today undo never reloads queue');
  assert.equal((await counts()).reviewCard || 0, 2, 'Today undo adds no review log');
  assert.equal(await probe(() => window.__zhiyuProbe.reviewsUpdated), reviewsUpdatedBeforeRapidUndo + 1, 'Today undo dispatches reviews-updated');
  assert.equal(await probe(() => window.__zhiyuProbe.undoResults.at(-1)?.card?.reviews?.length), 0);
  const todayUndoAnnouncement = page.locator('.today-review-focus [role="status"]').filter({ hasText: '已撤回上一张评分，请重新作答。本轮已完成 1 / 3 张；更早的评分不能再撤回' });
  await todayUndoAnnouncement.waitFor();

  // Re-answer the undone card with Again, then finish the remaining card.
  await button('显示答案').click();
  await page.getByRole('button', { name: /^重来/ }).click();
  await page.waitForFunction((front) => document.querySelector('#review-current-question')?.textContent === front, T2.cards[1].front);
  await page.waitForFunction(() => document.querySelector('.review-card-stage')?.getAttribute('data-swapping') === 'false');
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-project'), T2.projectId);
  assert.equal((await counts()).reviewCard || 0, 3);
  await button('显示答案').click();
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.locator('[data-today-state="complete"]').waitFor();
  let completeText = await page.locator('[data-today-state="complete"]').innerText();
  assert.match(completeText, /本轮完成 3 张卡片/);
  assert.match(completeText, /来自 2 个项目/);
  assert.match(await page.locator('.today-review-origins').innerText(), /今日甲项目\s*1 张/);
  assert.match(await page.locator('.today-review-origins').innerText(), /今日乙项目\s*2 张/);
  assert.equal(await page.locator('.review-task-complete').count(), 1);
  assert.match(await page.locator('.review-task-complete').innerText(), /今日甲牌组/);
  assert.match(await page.locator('.review-task-complete').innerText(), /今日乙牌组/);
  assert.equal(await undoButton().count(), 1);
  assert.equal((await counts()).reviewCard || 0, 4);
  await page.screenshot({ path: join(artifactsDir, 'review-undo-smoke-today-complete.png') });
  const updatedBeforeCompletionUndo = await probe(() => window.__zhiyuProbe.reviewsUpdated);

  // Completion-page undo returns to card 3; only T2's just-completed task point is restored.
  await undoButton().click();
  await page.locator('[data-today-state="active"]').waitFor();
  await page.waitForFunction((front) => document.querySelector('#review-current-question')?.textContent === front, T2.cards[1].front);
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-project'), T2.projectId);
  assert.equal(await page.locator('.review-card-answer').count(), 0);
  assert.equal(await page.locator('.today-review-focus .review-progress').getAttribute('aria-valuenow'), '2');
  await page.waitForFunction(() => document.activeElement?.id === 'review-current-question');
  assert.equal(await undoButton().count(), 0);
  assert.equal(await page.locator('.review-summary').count(), 0, 'completion summary is gone after undo');
  assert.equal((await counts()).getTodayReviewQueue || 0, todayQueueCalls);
  assert.equal((await counts()).reviewCard || 0, 4);
  assert.ok(await probe(() => window.__zhiyuProbe.undoResults.at(-1)?.taskPointRestored?.id));
  assert.equal(await probe(() => window.__zhiyuProbe.reviewsUpdated), updatedBeforeCompletionUndo + 1);
  const todayCompletionUndoAnnouncement = page.locator('.today-review-focus [role="status"]').filter({ hasText: '已撤回上一张评分，请重新作答。本轮已完成 2 / 3 张；更早的评分不能再撤回' });
  await todayCompletionUndoAnnouncement.waitFor();

  // Re-rate final card with Again: T2 completes again, T1 still listed, each once.
  await button('显示答案').click();
  await page.getByRole('button', { name: /^重来/ }).click();
  await page.locator('[data-today-state="complete"]').waitFor();
  completeText = await page.locator('[data-today-state="complete"]').innerText();
  assert.match(completeText, /本轮完成 3 张卡片/);
  const taskListText = await page.locator('.review-task-complete').innerText();
  assert.equal(taskListText.split('今日甲牌组').length - 1, 1, 'other project task completion kept once');
  assert.equal(taskListText.split('今日乙牌组').length - 1, 1, 're-completed task listed exactly once');
  assert.equal((await counts()).reviewCard || 0, 5);
  assert.equal(await undoButton().count(), 1);

  // UNAVAILABLE injection on this final pending handle: only remove button + generic notice, keep completion view & focus.
  await probe(() => {
    window.__zhiyuProbe.failUndoOnce = { code: 'REVIEW_UNDO_UNAVAILABLE', message: 'INTERNAL_UNAVAILABLE_HANDLE' };
  });
  const unavailUndoBefore = (await counts()).undoLastReview || 0;
  await undoButton().click();
  await page.locator('[data-review-undo-notice]').waitFor();
  assert.equal(await page.locator('[data-review-undo-notice]').innerText(), UNDO_UNAVAILABLE);
  assert.equal((await page.locator('.today-review-focus').innerText()).includes('INTERNAL_UNAVAILABLE_HANDLE'), false);
  assert.equal(await undoButton().count(), 0);
  assert.equal(await page.locator('[data-today-state="complete"]').count(), 1);
  assert.equal(await page.locator('.today-review-focus .review-progress').getAttribute('aria-valuenow'), '3');
  await page.waitForFunction(() => document.activeElement?.id === 'today-review-complete-title');
  assert.equal((await counts()).undoLastReview, unavailUndoBefore + 1);
  assert.equal((await counts()).reviewCard || 0, 5);
  assert.equal((await counts()).getTodayReviewQueue || 0, todayQueueCalls);
  await page.screenshot({ path: join(artifactsDir, 'review-undo-smoke-today-unavailable.png') });

  // Reload/mount clears the pending handle; storage/URL never carry it.
  const todayStorageBeforeReload = await probe(() => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
  }));
  assert.equal(todayStorageBeforeReload.local.some((key) => /undo|pending|handle/i.test(key)), false);
  assert.equal(
    todayStorageBeforeReload.session.some((key) => /undo|handle/i.test(key)
      || (/pending/i.test(key) && !key.startsWith('zhiyu:workspace-pending-return:'))),
    false,
  );
  assert.equal(await probe(() => Object.keys(sessionStorage)
    .filter((key) => !key.startsWith('zhiyu:workspace-'))
    .some((key) => /undo|handle|pendingUndo|reviewUndo/i.test(sessionStorage.getItem(key) || ''))), false);
  await page.reload();
  await page.locator('.today-review-page').waitFor();
  assert.equal(await undoAction().count(), 0, 'reload clears Today undo handle');
  assert.equal(await page.locator('[data-review-undo-notice]').count(), 0);
  const todayStorageAfterReload = await probe(() => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
  }));
  assert.equal(todayStorageAfterReload.local.some((key) => /undo|pending|handle/i.test(key)), false);
  assert.equal(
    todayStorageAfterReload.session.some((key) => /undo|handle/i.test(key)
      || (/pending/i.test(key) && !key.startsWith('zhiyu:workspace-pending-return:'))),
    false,
  );
  assert.equal(page.url().includes('undo'), false);

  // Cross-project DB result after exiting: T1 and T2 both actually have their deck task completed.
  await page.goto(`${origin}/project/${T1.projectId}/cards`);
  await heading(T1.deckTitle).waitFor();
  await page.waitForFunction((pid) => window.__zhiyuProbe.workspaces[pid]?.tasks?.find((task) => task.task_type === 'deck')?.completed === 1, T1.projectId);
  await page.goto(`${origin}/project/${T2.projectId}/cards`);
  await heading(T2.deckTitle).waitFor();
  await page.waitForFunction((pid) => {
    const view = window.__zhiyuProbe.workspaces[pid];
    return view?.tasks?.find((task) => task.task_type === 'deck')?.completed === 1
      && view.cards.find((card) => card.front === '今日乙第一卡')?.reviews?.length === 1
      && view.cards.find((card) => card.front === '今日乙第二卡')?.reviews?.length === 1;
  }, T2.projectId);

  // -------------------------------------------------------------------
  // 3. Slow project-review undo followed immediately by repeated browser Back
  //    to the project list: the pending write keeps the new root mount waiting
  //    and its completion event refreshes overview/due data without a reload.
  // -------------------------------------------------------------------
  const BACK = await createProjectWithDeck('后退项目', '后退牌组', [
    { front: '后退题面', back: '后退答案' },
  ]);
  await page.waitForFunction((pid) => {
    const view = window.__zhiyuProbe.workspaces[pid];
    return view?.cards?.length === 1
      && view.tasks?.find((task) => task.task_type === 'deck')?.completed === 0;
  }, BACK.projectId);
  await page.locator('.cards-panel .ui-button-primary').click();
  await page.locator('.review-focus').waitFor();
  await button('显示答案').click();
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.locator('.review-complete').waitFor();
  await page.waitForFunction((pid) =>
    window.__zhiyuProbe.workspaces[pid]?.tasks?.find((task) => task.task_type === 'deck')?.completed === 1,
  BACK.projectId);
  assert.equal(await undoButton().count(), 1);
  const backEventsBeforeUndo = await probe(() => window.__zhiyuProbe.reviewsUpdated);

  await probe(() => { window.__zhiyuProbe.delayFor.undoLastReview = 2500; });
  await undoButton().click();
  await page.waitForFunction(() =>
    document.querySelector('[data-review-undo-action]')?.getAttribute('aria-busy') === 'true');
  assert.equal(await button('返回卡片').isDisabled(), true, 'undo in flight disables completion header return');
  assert.equal(await button('返回卡片页').isDisabled(), true, 'undo in flight disables completion primary return');

  const backPaths = [];
  for (let index = 0; index < 12; index += 1) {
    if (await probe(() => location.pathname === '/')) break;
    await page.goBack({ waitUntil: 'commit' }).catch(() => {});
    backPaths.push(await probe(() => location.pathname));
    await page.waitForTimeout(60);
  }
  assert.equal(await probe(() => location.pathname), '/', `browser returned to root: ${backPaths.join(' -> ')}`);
  assert.equal(await probe(() => window.__zhiyuProbe.undoResults.length), 0, 'root mounted while real undo is still in flight');
  const rootWhilePending = await probe(() => {
    window.__zhiyuProbe.rootSameDocumentMarker = 'slow-undo-root';
    return {
      counts: { ...window.__zhiyuProbe.counts },
      events: window.__zhiyuProbe.reviewsUpdated,
    };
  });
  assert.equal(rootWhilePending.counts.undoLastReview, 1);

  await page.waitForFunction(() => window.__zhiyuProbe.undoResults.length >= 1, undefined, { timeout: 10000 });
  await page.waitForFunction(() => {
    const card = document.querySelector('.project-card');
    const text = card?.innerText || '';
    return /已完成\s*0\s*\/\s*1\s*个任务点/.test(text) && /到期卡片\s*1/.test(text);
  }, undefined, { timeout: 10000 });
  const rootAfterUndo = await probe((pid) => ({
    counts: { ...window.__zhiyuProbe.counts },
    events: window.__zhiyuProbe.reviewsUpdated,
    marker: window.__zhiyuProbe.rootSameDocumentMarker,
    overview: (window.__zhiyuProbe.overviews || []).find((item) => item.project?.id === pid) || null,
    cardText: document.querySelector('.project-card')?.innerText || '',
  }), BACK.projectId);
  assert.equal(rootAfterUndo.marker, 'slow-undo-root', 'root updated in the same document without refresh');
  assert.ok(rootAfterUndo.counts.listProjectOverviews > rootWhilePending.counts.listProjectOverviews, 'overview read happened after pending undo settled');
  assert.ok(rootAfterUndo.events > rootWhilePending.events, 'completed project undo dispatched reviews-updated');
  assert.equal(rootAfterUndo.overview?.completedTasks, 0, 'real overview completedTasks is restored');
  assert.equal(rootAfterUndo.overview?.dueCardCount, 1, 'real overview dueCardCount is restored');
  assert.match(rootAfterUndo.cardText, /已完成\s*0\s*\/\s*1\s*个任务点/);
  assert.match(rootAfterUndo.cardText, /到期卡片\s*1/);
  assert.equal(backEventsBeforeUndo >= 1, true, 'project rating also dispatched reviews-updated');
  await page.screenshot({ path: join(artifactsDir, 'review-undo-smoke-root-restored.png'), fullPage: true });

  assert.deepEqual(errors, [], `uncaught page errors: ${errors.join(' | ')}`);
  console.log('review-undo-smoke passed', JSON.stringify({
    origin,
    projectReview: { ratings: 4, undoAttempts: 4, matrixCells: matrix.length, zoomCells: matrix.length / 2 },
    today: { ratings: 5, undoAttempts: 3, queueLoads: todayQueueCalls },
    slowUndoRootBack: {
      backs: backPaths.length,
      overviewReadsAfterPending: rootAfterUndo.counts.listProjectOverviews - rootWhilePending.counts.listProjectOverviews,
      overdueBefore: rootWhilePending.counts.listProjectOverviews,
      finalCompletedTasks: rootAfterUndo.overview?.completedTasks,
      finalDueCardCount: rootAfterUndo.overview?.dueCardCount,
    },
    screenshots: [
      'review-undo-smoke-active-1440.png',
      'review-undo-smoke-active-390.png',
      'review-undo-smoke-complete.png',
      'review-undo-smoke-today-complete.png',
      'review-undo-smoke-today-unavailable.png',
      'review-undo-smoke-root-restored.png',
    ],
  }));
} catch (error) {
  failure = error;
  console.error('review-undo-smoke failed', error);
  try {
    const pages = browser.contexts()[0]?.pages();
    if (pages?.[0]) {
      await pages[0].screenshot({ path: join(artifactsDir, 'review-undo-smoke-failure.png'), fullPage: true });
    }
  } catch {
    // Best-effort failure artifact only.
  }
} finally {
  await browser.close();
}
if (failure) throw failure;
