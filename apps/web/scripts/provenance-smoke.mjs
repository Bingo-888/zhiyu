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

const PDF = '同名资料.pdf';
const TEXT_ZOOM_CSS =
  ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;'
  + '--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;'
  + '--font-size-section:40px;--line-height-section:56px;--font-size-page-title:48px;--line-height-page-title:64px;}';

function installHooks() {
  const probe = {
    counts: {},
    delayOnce: null,
    delayFor: {},
    failOnce: null,
    failMessage: '',
    workspaces: {},
    reviewResults: [],
    staleLinks: (() => {
      try {
        return JSON.parse(sessionStorage.getItem('zhiyu:provenance-stale-links') || '{}');
      } catch {
        return {};
      }
    })(),
  };
  window.__zhiyuProbe = probe;
  const hooks = {
    counts: probe.counts,
    delayOnce: probe.delayOnce,
    delayFor: probe.delayFor,
    failOnce: null,
    failMessage: '',
    before(operation) {
      probe.counts[operation] = (probe.counts[operation] || 0) + 1;
      if (probe.failOnce === operation) {
        probe.failOnce = null;
        throw new Error(probe.failMessage || 'simulated repository failure');
      }
      if (probe.delayOnce && probe.delayOnce.operation === operation) {
        const ms = probe.delayOnce.ms;
        probe.delayOnce = null;
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
      if (probe.delayFor[operation] > 0) {
        const ms = probe.delayFor[operation];
        delete probe.delayFor[operation];
        return new Promise((resolve) => setTimeout(resolve, ms));
      }
      return undefined;
    },
    after(operation, args, result) {
      if (operation === 'reviewCard') probe.reviewResults.push(result);
      if (operation === 'workspace' && typeof args[0] === 'string') {
        try {
          if (result && Array.isArray(result.cards)) {
            for (const [cardId, annotationId] of Object.entries(probe.staleLinks)) {
              const card = result.cards.find((item) => item.id === cardId);
              if (card) card.sourceAnnotationId = annotationId;
            }
          }
          probe.workspaces[args[0]] = JSON.parse(JSON.stringify(result));
        } catch {
          // Snapshot capture is test-only evidence, never product behavior.
        }
      }
    },
  };
  window.__zhiyuRepositoryHooks = hooks;
}

function buildPdf(pages) {
  const escape = (value) => value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pages.forEach((text, index) => {
    const contentId = 5 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const stream = `BT /F1 12 Tf 72 720 Td (${escape(text)}) Tj ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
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
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const probe = (fn, arg) => page.evaluate(fn, arg);
  const counts = () => page.evaluate(() => ({ ...window.__zhiyuProbe.counts }));

  async function ensureChrome() {
    const visible = await page
      .locator('.reading')
      .evaluate((node) => node.dataset.chrome === 'visible')
      .catch(() => false);
    if (visible) return;
    await page.mouse.move(6, 6);
    await page.waitForFunction(() => document.querySelector('.reading')?.dataset.chrome === 'visible');
  }

  async function selectPdfText(text) {
    const target = page.locator('.reading .textLayer').getByText(text, { exact: true }).first();
    await target.waitFor();
    await target.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.querySelector('.reader-pdf-pages')?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.getByRole('toolbar', { name: '选中文字操作' }).waitFor();
  }

  async function closeReader(trigger = '退出阅读') {
    const reading = page.locator('.reading');
    if ((await reading.count()) === 0) return;
    await ensureChrome();
    await page.getByRole('button', { name: trigger, exact: true }).click();
    await reading.waitFor({ state: 'detached', timeout: 25000 });
  }

  const progress = (value, total = 3) =>
    page.waitForFunction(
      ({ value, total }) => {
        const text = document.querySelector('.reader-progress-meta output')?.textContent || '';
        return new RegExp(`(^|\\D)${value}\\s*\\/\\s*${total}(\\D|$)`).test(text);
      },
      { value, total },
    );

  async function createProject(title) {
    await page.goto(origin);
    await page.getByRole('button', { name: '新建项目', exact: true }).first().waitFor();
    await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: '新建项目' });
    await dialog.getByLabel('项目名称').fill(title);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await heading(title).waitFor();
    await button(title).click();
    await page.waitForURL(/\/project\/[^/]+$/);
    return decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
  }

  async function seedProject({
    title,
    pages,
    anchor,
    note,
    front,
    back,
    ordinary,
  }) {
    const projectId = await createProject(title);
    const chapterTitle = `${title}的章节`;
    const deckTitle = `${title}的牌组`;
    await tab('目录').click();
    await button('新建章节').click();
    let dialog = page.getByRole('dialog', { name: '新建章节' });
    await dialog.getByLabel('章节名称').fill(chapterTitle);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('添加任务点').click();
    dialog = page.getByRole('dialog', { name: '新建任务点' });
    await dialog.getByRole('radio', { name: /牌组任务点/ }).check();
    await dialog.getByLabel('牌组名称').fill(deckTitle);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await heading(deckTitle).waitFor();

    let ordinaryCardId = null;
    if (ordinary) {
      await tab('更多').click();
      await page.locator('[data-entry="cards"]').click();
      await page.waitForURL(/\/cards$/);
      await button('新增卡片').click();
      dialog = page.getByRole('dialog', { name: '新增卡片' });
      await dialog.getByLabel('正面', { exact: true }).fill(ordinary.front);
      await dialog.getByLabel('背面', { exact: true }).fill(ordinary.back);
      await dialog.getByRole('button', { name: '新增', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      const ordinaryRow = page.locator('.cards-row').filter({ has: page.getByText(ordinary.front, { exact: true }) });
      await ordinaryRow.waitFor();
      ordinaryCardId = await ordinaryRow.getAttribute('data-card-id');
      assert.ok(ordinaryCardId);
      assert.equal(await ordinaryRow.locator('[data-provenance-action]').count(), 0, 'ordinary card has no provenance action');
    }

    await page.goto(`${origin}/project/${projectId}/sources`);
    await heading('资料清单').waitFor();
    await page.locator('#source-import-input').setInputFiles({
      name: PDF,
      mimeType: 'application/pdf',
      buffer: buildPdf(pages),
    });
    const sourceRow = page.locator('.source-row').filter({ has: page.getByText(PDF, { exact: true }) });
    await sourceRow.waitFor({ timeout: 30000 });
    await sourceRow.getByRole('button', { name: `阅读《${PDF}》`, exact: true }).click();
    await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
    await page.locator('.reading .textLayer').getByText(pages[0], { exact: true }).waitFor();
    await ensureChrome();
    await button('下一页').click();
    await progress(2);
    await page.locator('.reading .textLayer').getByText(anchor, { exact: true }).waitFor();
    await selectPdfText(anchor);
    const selectionMenu = page.getByRole('toolbar', { name: '选中文字操作' });
    if (note) {
      await selectionMenu.getByRole('button', { name: '添加笔记', exact: true }).click();
      const noteDialog = page.getByRole('dialog', { name: '编辑笔记', exact: true });
      await noteDialog.getByLabel('笔记内容', { exact: true }).fill(note);
      await noteDialog.getByRole('button', { name: '保存', exact: true }).click();
      await noteDialog.waitFor({ state: 'hidden' });
      await page.getByRole('status').filter({ hasText: '已保存笔记' }).first().waitFor();
    } else {
      await selectionMenu.getByRole('button', { name: '高亮黄色', exact: true }).click();
      await page.getByRole('status').filter({ hasText: '已添加高亮' }).first().waitFor();
      await selectionMenu.waitFor({ state: 'hidden' });
    }
    // Save progress on page 1 so opening from a card must really jump to the annotation on page 2.
    await ensureChrome();
    await button('上一页').click();
    await progress(1);
    await closeReader();

    await tab('更多').click();
    await page.locator('[data-entry="excerpts"]').click();
    await page.waitForURL(/\/excerpts$/);
    await page.locator('#excerpts-page-title').waitFor();
    const rows = page.locator('li[data-excerpt-id]');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 1);
    const row = page.locator(`li[data-excerpt-id][data-kind="${note ? 'note' : 'highlight'}"]`);
    const annotationId = await row.getAttribute('data-excerpt-id');
    assert.ok(annotationId);
    await row.getByRole('button', { name: '转为卡片', exact: true }).click();
    dialog = page.getByRole('dialog', { name: '转为抽认卡', exact: true });
    await dialog.waitFor();
    await dialog.getByLabel('正面', { exact: true }).fill(front);
    await dialog.getByLabel('背面', { exact: true }).fill(back);
    await dialog.getByRole('button', { name: '加入牌组', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('li[data-excerpt-id][data-linked="true"]').waitFor();

    await page.goto(`${origin}/project/${projectId}/cards`);
    const linkedRow = page.locator('.cards-row').filter({ has: page.getByText(front, { exact: true }) });
    await linkedRow.waitFor();
    const cardId = await linkedRow.getAttribute('data-card-id');
    assert.ok(cardId);
    assert.equal(await linkedRow.locator('[data-provenance-action]').count(), 1, 'real linked card gets one provenance action');
    return {
      title,
      projectId,
      chapterTitle,
      deckTitle,
      front,
      back,
      note,
      annotationId,
      cardId,
      ordinaryCardId,
      anchor,
    };
  }

  // -------------------------------------------------------------------
  // 1. Seed two same-named PDFs in different projects + a third review project,
  //    all through real PDF selection -> annotation -> excerpt -> card UI.
  // -------------------------------------------------------------------
  const A = await seedProject({
    title: '项目甲',
    pages: ['Alpha Page One', 'AlphaProjectAAnchor', 'Alpha Page Three'],
    anchor: 'AlphaProjectAAnchor',
    front: '项目甲摘录卡：原文的锚点是什么？',
    back: 'AlphaProjectAAnchor，位于同名资料第 2 页。',
    ordinary: {
      front: '普通手写卡：没有真实出处',
      back: '依据文本不能伪装成出处链接。',
    },
  });
  const B = await seedProject({
    title: '项目乙',
    pages: ['Beta Page One', 'BetaProjectBAnchor', 'Beta Page Three'],
    anchor: 'BetaProjectBAnchor',
    note: '项目乙的长笔记：这一段用于验证不同项目的同名资料不会串页，并且删除标注后卡片仍然可以评分。'.repeat(2),
    front: '项目乙笔记卡：同名资料的另一个锚点？',
    back: 'BetaProjectBAnchor，位于同名资料第 2 页。',
  });
  const C = await seedProject({
    title: '项目丙',
    pages: ['Gamma Page One', 'GammaProjectCAnchor', 'Gamma Page Three'],
    anchor: 'GammaProjectCAnchor',
    front: '项目丙摘录卡：专注复习的原文锚点？',
    back: 'GammaProjectCAnchor，位于同名资料第 2 页。',
  });
  assert.equal(await probe(() => Object.keys(window.__zhiyuProbe.workspaces).length > 0), true);

  // -------------------------------------------------------------------
  // 2. Card list: only the true link renders the action. Read failure keeps
  //    the entry and retries; available opens the real PDF at the highlight.
  // -------------------------------------------------------------------
  await page.goto(`${origin}/project/${A.projectId}/cards`);
  await heading(A.deckTitle).waitFor();
  const rowA = page.locator(`.cards-row[data-card-id="${A.cardId}"]`);
  const ordinaryRowA = page.locator(`.cards-row[data-card-id="${A.ordinaryCardId}"]`);
  await rowA.waitFor();
  await ordinaryRowA.waitFor();
  assert.equal(await rowA.locator('[data-provenance-action]').count(), 1);
  assert.equal(await rowA.locator('[data-provenance-root]').count(), 1);
  assert.equal(await ordinaryRowA.locator('[data-provenance-root]').count(), 0, 'ordinary card renders no placeholder');
  assert.equal(await ordinaryRowA.getByText('查看原文', { exact: true }).count(), 0);
  assert.equal(await page.locator('[data-provenance-action]').count(), 1, 'one linked card yields exactly one action');
  const apiBefore = (await counts()).getCardProvenance || 0;
  assert.equal(apiBefore, 0, 'card list render never queries provenance in the background');

  await probe(() => {
    window.__zhiyuProbe.failOnce = 'getCardProvenance';
    window.__zhiyuProbe.failMessage = 'SQLITE_INTERNAL_SECRET_DO_NOT_LEAK';
  });
  await rowA.locator('[data-provenance-action]').click();
  const readError = rowA.locator('[data-provenance-error]');
  await readError.waitFor();
  assert.equal(await readError.innerText(), '暂时无法读取原文出处，请重试。');
  assert.equal((await rowA.innerText()).includes('SQLITE_INTERNAL_SECRET'), false, 'raw SQL failure is not shown');
  assert.equal(await page.locator('.reading').count(), 0, 'read failure does not open a reader');
  assert.equal(await rowA.locator('[data-provenance-action]').isEnabled(), true, 'read failure keeps the entry retryable');

  await rowA.locator('[data-provenance-action]').click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText(A.anchor, { exact: true }).waitFor();
  await page.locator('.reader-status-toast').filter({ hasText: '已定位到摘录' }).waitFor();
  await progress(2);
  assert.equal(await page.locator('.pdf-page[data-page="2"].is-search-hit').count(), 1);
  assert.match(await page.locator('.reading .reader-title').innerText(), new RegExp(PDF));
  assert.equal(await page.locator('.reading').getByRole('button', { name: /AI 学习|用 AI 学习/ }).count(), 0, 'no fake AI action without callback');
  await page.screenshot({ path: join(artifactsDir, 'provenance-smoke-reader-1280.png') });
  await closeReader();
  await page.waitForFunction((id) => {
    const active = document.activeElement;
    return active?.getAttribute('data-provenance-action') === 'true' && active?.getAttribute('data-card-id') === id;
  }, A.cardId);
  assert.equal(await rowA.locator('[data-provenance-action]').count(), 1);
  assert.equal((await counts()).reviewCard || 0, 0, 'viewing from the card list never rates');
  await page.screenshot({ path: join(artifactsDir, 'provenance-smoke-cards-1280.png') });

  // -------------------------------------------------------------------
  // 3. Project focused review (project C, one linked card): no action before
  //    reveal, remains same snapshot while reader overlay is open, Escape/exit
  //    keeps answer/progress, rating busy disables provenance, one FSRS write.
  // -------------------------------------------------------------------
  await page.goto(`${origin}/project/${C.projectId}/cards`);
  await heading(C.deckTitle).waitFor();
  await page.locator('.cards-panel .ui-button-primary').click();
  await page.locator('.review-focus').waitFor();
  await page.locator('#review-current-question').waitFor();
  assert.equal(await page.locator('#review-current-question').innerText(), C.front);
  assert.equal(await page.locator('[data-provenance-action]').count(), 0, 'hidden answer exposes no provenance entry');
  await button('显示答案').click();
  const reviewAnswer = page.locator('.review-card-answer[data-provenance-fallback="true"]');
  await reviewAnswer.waitFor();
  assert.equal(await reviewAnswer.locator('[data-provenance-action]').count(), 1);
  const reviewAction = reviewAnswer.locator('[data-provenance-action]');
  assert.equal(await reviewAction.getAttribute('data-card-id'), C.cardId);
  const reviewQuestion = await page.locator('#review-current-question').innerText();
  const reviewProgressBefore = await page.locator('.review-focus .review-progress').getAttribute('aria-valuenow');
  assert.equal(reviewProgressBefore, '0');
  const reviewWritesBefore = (await counts()).reviewCard || 0;
  await reviewAction.click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText(C.anchor, { exact: true }).waitFor();
  await page.locator('.reader-status-toast').filter({ hasText: '已定位到摘录' }).waitFor();
  await progress(2);
  assert.equal(await page.locator('.pdf-page[data-page="2"].is-search-hit').count(), 1);
  assert.equal(await page.locator('.review-focus').count(), 1, 'review remains mounted under the reader overlay');
  assert.equal(await page.locator('#review-current-question').innerText(), reviewQuestion);
  assert.equal((await counts()).reviewCard || 0, reviewWritesBefore, 'opening or locating writes no review log');
  await ensureChrome();
  await closeReader();
  await page.waitForFunction((id) => {
    const active = document.activeElement;
    return active?.getAttribute('data-provenance-action') === 'true' && active?.getAttribute('data-card-id') === id;
  }, C.cardId);
  assert.equal(await page.locator('#review-current-question').innerText(), reviewQuestion, 'same card after closing overlay');
  assert.equal(await page.locator('.review-card-answer').isVisible(), true, 'answer stays revealed');
  assert.ok((await page.locator('.review-card-answer').innerText()).includes(C.back));
  assert.equal(await page.locator('.review-focus .review-progress').getAttribute('aria-valuenow'), '0');
  assert.equal((await counts()).reviewCard || 0, reviewWritesBefore);

  await probe(() => { window.__zhiyuProbe.delayOnce = { operation: 'reviewCard', ms: 900 }; });
  const provCountBeforeBusy = (await counts()).getCardProvenance || 0;
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-provenance-action]')?.disabled === true);
  assert.equal(await page.locator('[data-provenance-action]').isDisabled(), true, 'scoring busy disables provenance');
  await page.locator('[data-provenance-action]').evaluate((node) => node.click());
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.reading').count(), 0, 'busy provenance click does not open the reader');
  assert.equal((await counts()).getCardProvenance || 0, provCountBeforeBusy);
  await page.locator('.review-complete').waitFor({ timeout: 20000 });
  assert.match(await page.locator('.review-complete').innerText(), /本轮复习完成/);
  await page.waitForFunction(({ projectId, cardId }) =>
    window.__zhiyuProbe.workspaces[projectId]?.cards?.find((card) => card.id === cardId)?.reviews?.length === 1,
  { projectId: C.projectId, cardId: C.cardId });
  await page.waitForFunction((projectId) =>
    window.__zhiyuProbe.workspaces[projectId]?.tasks?.find((task) => task.task_type === 'deck')?.completed === 1,
  C.projectId);
  assert.equal((await counts()).reviewCard || 0, 1, 'rating writes exactly once');
  await page.screenshot({ path: join(artifactsDir, 'provenance-smoke-review-complete.png') });

  // -------------------------------------------------------------------
  // 4. Cross-project Today: ordinary card is first; second is linked project A;
  //    third is project B with the same source title but a different annotation.
  //    Viewing never advances cursor; invalidating B while reading removes only
  //    that entry, focuses the answer region and still allows rating to finish.
  // -------------------------------------------------------------------
  await probe(() => { window.__zhiyuProbe.workspaces = window.__zhiyuProbe.workspaces || {}; });
  await page.goto(`${origin}/today`);
  await page.locator('[data-today-state="active"]').waitFor();
  await page.locator('[data-today-card-id]').waitFor();
  const todayQueueCalls = (await counts()).getTodayReviewQueue || 0;
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-card-id'), A.ordinaryCardId);
  assert.equal(await page.locator('[data-provenance-action]').count(), 0);
  await button('显示答案').click();
  await page.locator('.review-card-answer').waitFor();
  assert.equal(await page.locator('[data-provenance-action]').count(), 0, 'ordinary Today card stays without provenance');
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.waitForFunction((id) => document.querySelector('[data-today-card-id]')?.getAttribute('data-today-card-id') !== id, A.ordinaryCardId);
  await page.waitForFunction((id) => document.querySelector('[data-today-card-id]')?.getAttribute('data-today-card-id') === id, A.cardId);
  await page.waitForFunction(() => document.querySelector('.review-card-stage')?.getAttribute('data-swapping') === 'false');
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-project'), A.projectId);
  assert.equal(await page.locator('[data-provenance-action]').count(), 0, 'Today hides provenance before reveal');
  assert.equal(await page.locator('.review-card-answer').count(), 0);
  await button('显示答案').click();
  await page.locator('.review-card-answer [data-provenance-action]').waitFor();
  const todayActionA = page.locator('.review-card-answer [data-provenance-action]');
  assert.equal(await todayActionA.getAttribute('data-card-id'), A.cardId);
  const todayQuestionA = await page.locator('#review-current-question').innerText();
  const todayProgressBefore = await page.locator('.today-review-focus .review-progress').getAttribute('aria-valuenow');
  assert.equal(todayProgressBefore, '1');
  const todayReviewCountBefore = (await counts()).reviewCard || 0;
  await todayActionA.click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText(A.anchor, { exact: true }).waitFor();
  assert.equal(await page.locator('.reading .textLayer').getByText(B.anchor, { exact: true }).count(), 0, 'project A source never opens project B anchor');
  await page.locator('.reader-status-toast').filter({ hasText: '已定位到摘录' }).waitFor();
  await progress(2);
  assert.equal(await page.locator('.pdf-page[data-page="2"].is-search-hit').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('.reading').waitFor({ state: 'detached', timeout: 25000 });
  await page.waitForFunction((id) => {
    const active = document.activeElement;
    return active?.getAttribute('data-provenance-action') === 'true' && active?.getAttribute('data-card-id') === id;
  }, A.cardId);
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-card-id'), A.cardId, 'Today cursor did not advance on view');
  assert.equal(await page.locator('#review-current-question').innerText(), todayQuestionA);
  assert.equal(await page.locator('.review-card-answer').isVisible(), true, 'Today answer remains revealed');
  assert.equal(await page.locator('.today-review-focus .review-progress').getAttribute('aria-valuenow'), todayProgressBefore);
  assert.equal((await counts()).getTodayReviewQueue || 0, todayQueueCalls, 'viewing does not reload Today queue');
  assert.equal((await counts()).reviewCard || 0, todayReviewCountBefore, 'viewing writes no Today review');
  assert.equal(await page.locator('.today-review-focus [data-provenance-action]').count(), 1);
  await page.screenshot({ path: join(artifactsDir, 'provenance-smoke-today-1280.png') });
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.waitForFunction((id) => document.querySelector('[data-today-card-id]')?.getAttribute('data-today-card-id') === id, B.cardId);
  await page.waitForFunction(() => document.querySelector('.review-card-stage')?.getAttribute('data-swapping') === 'false');
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-project'), B.projectId);
  assert.equal(await page.locator('[data-provenance-action]').count(), 0, 'third card also hides provenance before reveal');
  await button('显示答案').click();
  const todayActionB = page.locator('.review-card-answer [data-provenance-action]');
  await todayActionB.waitFor();
  assert.equal(await todayActionB.getAttribute('data-card-id'), B.cardId);
  const todayQuestionB = await page.locator('#review-current-question').innerText();
  const todayProgressB = await page.locator('.today-review-focus .review-progress').getAttribute('aria-valuenow');
  const todayReviewCountB = (await counts()).reviewCard || 0;
  await todayActionB.click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText(B.anchor, { exact: true }).waitFor();
  assert.equal(await page.locator('.reading .textLayer').getByText(A.anchor, { exact: true }).count(), 0, 'same source title resolves to project B own annotation');
  await page.locator('.reader-status-toast').filter({ hasText: '已定位到摘录' }).waitFor();
  await progress(2);
  const pageTwoMarks = page.locator('.pdf-page[data-page="2"] .pdf-annotation-layer > *');
  await page.waitForFunction(() => document.querySelectorAll('.pdf-page[data-page="2"] .pdf-annotation-layer > *').length > 0);
  const marksBeforeDelete = await pageTwoMarks.count();
  assert.ok(marksBeforeDelete > 0, 'the linked PDF note is visibly drawn before deletion');

  // Delete B's real annotation while its reader overlay is open; exit then re-resolve.
  await ensureChrome();
  await page.locator('.reading button[aria-label="阅读导航"]').click();
  const navPanel = page.locator('.reading .reader-panel[data-reader-panel="nav"]');
  await navPanel.waitFor({ state: 'visible' });
  await navPanel.getByRole('tab', { name: B.note ? /^笔记/ : /^高亮/ }).click();
  await navPanel.getByRole('button', { name: /^删除标注/ }).first().click();
  await page.waitForFunction(() => window.__zhiyuProbe.counts.deleteAnnotation === 1);
  await page.locator('.reader-status-toast').filter({ hasText: '已删除标注' }).waitFor();
  await page.waitForFunction(() => {
    const toast = document.querySelector('.reading .reader-status-toast');
    return Boolean(toast && !toast.classList.contains('is-error') && toast.textContent.includes('已删除标注'));
  });
  const deleteToast = await page.locator('.reading .reader-status-toast').innerText();
  assert.doesNotMatch(deleteToast, /not a function|TypeError|删除失败|删除标注失败|!/i, 'successful delete must not expose engine errors');
  await page.waitForFunction(() => document.querySelectorAll('.pdf-page[data-page="2"] .pdf-annotation-layer > *').length === 0);
  assert.equal(await pageTwoMarks.count(), 0, 'successful deletion redraws the PDF without the removed note layer');
  assert.equal((await counts()).deleteAnnotation || 0, 1, 'deletion happened through the real repository method');
  const closePanel = navPanel.getByRole('button', { name: '关闭阅读导航', exact: true });
  if (await closePanel.isVisible().catch(() => false)) await closePanel.click();
  await page.locator('.reading .reader-panel[data-reader-panel="nav"]').waitFor({ state: 'hidden' }).catch(() => undefined);
  await ensureChrome();
  await closeReader();
  const unavailableB = page.locator('[data-today-card-id="' + B.cardId + '"] [data-provenance-unavailable]');
  await unavailableB.waitFor({ timeout: 15000 });
  assert.equal(await unavailableB.innerText(), '原文摘录或资料已移除，卡片仍保留');
  assert.equal(await unavailableB.getAttribute('role'), 'status');
  assert.equal(await page.locator('[data-today-card-id="' + B.cardId + '"] [data-provenance-action]').count(), 0, 'invalidated entry is removed');
  await page.waitForFunction(() =>
    document.activeElement?.classList.contains('review-card-answer')
    && document.activeElement?.getAttribute('data-provenance-fallback') === 'true');
  assert.equal(await page.locator('[data-today-card-id]').getAttribute('data-today-card-id'), B.cardId, 'invalidated view stays on same Today card');
  assert.equal(await page.locator('#review-current-question').innerText(), todayQuestionB);
  assert.equal(await page.locator('.review-card-answer').isVisible(), true);
  assert.equal(await page.locator('.today-review-focus .review-progress').getAttribute('aria-valuenow'), todayProgressB);
  assert.equal((await counts()).getTodayReviewQueue || 0, todayQueueCalls, 'invalidating does not reload Today queue');
  assert.equal((await counts()).reviewCard || 0, todayReviewCountB, 'invalidating does not write a rating');
  assert.equal(await page.getByRole('button', { name: /^良好/ }).isEnabled(), true, 'invalidated card stays ratable');
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.locator('[data-today-state="complete"]').waitFor({ timeout: 20000 });
  const completeText = await page.locator('[data-today-state="complete"]').innerText();
  assert.match(completeText, /本轮完成 3 张卡片/);
  assert.match(completeText, /来自 2 个项目/);
  assert.equal((await counts()).getTodayReviewQueue || 0, todayQueueCalls, 'completion summary did not reload queue');
  assert.equal((await counts()).reviewCard || 0, todayReviewCountB + 1, 'only the real rating advanced completion');
  assert.equal(await probe(() => window.__zhiyuProbe.reviewResults.length), 3, 'Today records exactly three real rating results');
  await page.screenshot({ path: join(artifactsDir, 'provenance-smoke-today-complete.png') });

  // -------------------------------------------------------------------
  // 5. Stale snapshot click after real deletion: inject the old annotation id
  //    into the next Workspace result as a test-only stale UI; resolver returns
  //    unavailable, no reader opens, entry removed, row fallback focused.
  // -------------------------------------------------------------------
  await probe(({ cardId, annotationId }) => {
    const map = { [cardId]: annotationId };
    window.__zhiyuProbe.staleLinks = map;
    sessionStorage.setItem('zhiyu:provenance-stale-links', JSON.stringify(map));
  }, { cardId: B.cardId, annotationId: B.annotationId });
  await page.goto(`${origin}/project/${B.projectId}/cards`);
  await heading(B.deckTitle).waitFor();
  const staleRowB = page.locator(`.cards-row[data-card-id="${B.cardId}"]`);
  await staleRowB.locator('[data-provenance-action]').waitFor({ timeout: 15000 });
  await staleRowB.locator('[data-provenance-action]').click();
  await staleRowB.locator('[data-provenance-unavailable]').waitFor();
  assert.equal(await staleRowB.locator('[data-provenance-unavailable]').innerText(), '原文摘录或资料已移除，卡片仍保留');
  assert.equal(await page.locator('.reading').count(), 0, 'unavailable relation never opens an unrelated source');
  assert.equal(await staleRowB.locator('[data-provenance-action]').count(), 0);
  await page.waitForFunction((id) => document.activeElement?.getAttribute('data-card-id') === id, B.cardId);
  await probe(() => {
    window.__zhiyuProbe.staleLinks = {};
    sessionStorage.removeItem('zhiyu:provenance-stale-links');
  });
  assert.equal(await page.getByRole('button', { name: /编辑卡片/ }).count() > 0, true, 'card remains in the list and editable');

  // -------------------------------------------------------------------
  // 6. 390/1440 x md3/winui x light/dark x standard/reduced matrix plus
  //    390 at 200% text: action visibility, >=44px target, no overflow/clip,
  //    no nested button, focus reachable, no running animation on the surface.
  // -------------------------------------------------------------------
  const matrix = [];
  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        const appearance = JSON.stringify({ version: 2, style, theme, motion });
        await page.setViewportSize({ width: 1440, height: 900 });
        await probe((value) => localStorage.setItem('zhiyu:appearance', value), appearance);
        await page.goto(`${origin}/project/${A.projectId}/cards`);
        await page.locator('[data-provenance-action]').waitFor();
        await page.waitForFunction(({ style: s, theme: t, motion: m }) => {
          const root = document.documentElement;
          return root.dataset.style === s && root.dataset.theme === t && root.dataset.motion === m;
        }, { style, theme, motion });
        for (const [width, height] of [[1440, 900], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(60);
          const label = `${style}/${theme}/${motion}@${width}`;
          const state = await page.evaluate(() => {
            const action = document.querySelector('[data-provenance-action]');
            const provenance = document.querySelector('[data-provenance-root]');
            const ordinary = [...document.querySelectorAll('.cards-row')]
              .find((row) => row.querySelector('.cards-front')?.textContent === '普通手写卡：没有真实出处');
            const rect = action?.getBoundingClientRect();
            return {
              overflow: document.documentElement.scrollWidth - window.innerWidth,
              actionRect: rect ? { width: rect.width, height: rect.height, left: rect.left, right: rect.right } : null,
              provenanceOverflow: provenance ? provenance.scrollWidth - provenance.clientWidth : null,
              clipped: action ? action.scrollWidth > action.clientWidth + 1 || action.scrollHeight > action.clientHeight + 1 : true,
              nestedButtons: document.querySelectorAll('button button').length,
              primaryCount: document.querySelectorAll('[data-provenance-root] .ui-button-primary').length,
              running: provenance?.getAnimations({ subtree: true }).filter((animation) => animation.playState === 'running').length ?? 0,
              hasOrdinaryControl: Boolean(ordinary?.querySelector('[data-provenance-action], [data-provenance-root]')),
              actionCount: document.querySelectorAll('[data-provenance-action]').length,
            };
          });
          assert.ok(state.overflow <= 1, `${label}: page overflow ${state.overflow}`);
          assert.ok(state.actionRect && state.actionRect.width >= 44 && state.actionRect.height >= 44, `${label}: provenance hit target ${JSON.stringify(state.actionRect)}`);
          assert.ok(state.actionRect.left >= 0 && state.actionRect.right <= width + 1, `${label}: action horizontal bounds`);
          assert.ok(state.provenanceOverflow <= 1, `${label}: provenance overflow`);
          assert.equal(state.clipped, false, `${label}: action text clipped`);
          assert.equal(state.nestedButtons, 0, `${label}: no nested buttons`);
          assert.equal(state.primaryCount, 0, `${label}: provenance does not compete as primary`);
          assert.equal(state.hasOrdinaryControl, false, `${label}: ordinary card stays clean`);
          assert.equal(state.actionCount, 1, `${label}: one action for one real link`);
          if (motion === 'reduced') assert.equal(state.running, 0, `${label}: no running provenance animation`);
          await page.locator('[data-provenance-action]').focus();
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-provenance-action')), 'true');
          matrix.push(label);
          if (style === 'md3' && theme === 'light' && motion === 'standard' && width === 1440) {
            await page.screenshot({ path: join(artifactsDir, 'provenance-smoke-cards-1440.png'), fullPage: true });
          }
          if (style === 'winui' && theme === 'dark' && motion === 'reduced' && width === 390) {
            await page.screenshot({ path: join(artifactsDir, 'provenance-smoke-cards-390.png'), fullPage: true });
          }
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate((css) => {
          const styleNode = document.createElement('style');
          styleNode.setAttribute('data-provenance-zoom', 'true');
          styleNode.textContent = css;
          document.head.append(styleNode);
        }, TEXT_ZOOM_CSS);
        await page.waitForTimeout(50);
        const zoom = await page.evaluate(() => {
          const action = document.querySelector('[data-provenance-action]');
          const provenance = document.querySelector('[data-provenance-root]');
          const rect = action?.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            rect: rect ? { width: rect.width, height: rect.height, left: rect.left, right: rect.right } : null,
            clipped: action ? action.scrollWidth > action.clientWidth + 1 || action.scrollHeight > action.clientHeight + 1 : true,
            provenanceOverflow: provenance ? provenance.scrollWidth - provenance.clientWidth : null,
          };
        });
        const zoomLabel = `${style}/${theme}/${motion}/200%@390`;
        assert.ok(zoom.overflow <= 1, `${zoomLabel}: page overflow ${zoom.overflow}`);
        assert.ok(zoom.rect && zoom.rect.width >= 44 && zoom.rect.height >= 44 && zoom.rect.left >= 0 && zoom.rect.right <= 391, `${zoomLabel}: zooms hit target ${JSON.stringify(zoom.rect)}`);
        assert.equal(zoom.clipped, false, `${zoomLabel}: action clipped`);
        assert.ok(zoom.provenanceOverflow <= 1, `${zoomLabel}: provenance overflow`);
        await page.evaluate(() => document.querySelectorAll('style[data-provenance-zoom]').forEach((node) => node.remove()));
      }
    }
  }

  assert.deepEqual(errors, [], `uncaught page errors: ${errors.join(' | ')}`);
  console.log('provenance-smoke passed', JSON.stringify({
    origin,
    projects: [A.title, B.title, C.title],
    linkedCards: 3,
    ordinaryCards: 1,
    matrixCells: matrix.length,
    zoomCells: matrix.length / 2,
    screenshots: [
      'provenance-smoke-reader-1280.png',
      'provenance-smoke-cards-1280.png',
      'provenance-smoke-review-complete.png',
      'provenance-smoke-today-1280.png',
      'provenance-smoke-today-complete.png',
      'provenance-smoke-cards-1440.png',
      'provenance-smoke-cards-390.png',
    ],
  }));
} catch (error) {
  failure = error;
  console.error('provenance-smoke failed', error);
  try {
    const pages = browser.contexts()[0]?.pages();
    if (pages?.[0]) await pages[0].screenshot({ path: join(artifactsDir, 'provenance-smoke-failure.png'), fullPage: true });
  } catch {
    // Best-effort failure artifact only.
  }
} finally {
  await browser.close();
}
if (failure) throw failure;
