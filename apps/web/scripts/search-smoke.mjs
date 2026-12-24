import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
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
    failMessage: '模拟读取失败',
    async before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage);
      }
    },
    async after(operation, _args, result) {
      if (operation !== 'getSearchCorpus' || !result) return;
      const delay = Number(window.__zhiyuSearchDelayMs) || 0;
      if (delay > 0) {
        delete window.__zhiyuSearchDelayMs;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      try {
        if (sessionStorage.getItem('zhiyu:search-smoke-inject') !== '1') return;
        const projectId = sessionStorage.getItem('zhiyu:search-smoke-project');
        if (!projectId) return;
        const now = Date.now();
        if (!result.sources.some((item) => item.id === 'search-smoke-source')) {
          result.sources.push({
            id: 'search-smoke-source',
            projectId,
            title: '矩阵分析讲义',
            filename: 'matrix_notes.pdf',
            kind: 'pdf',
            updatedAt: now - 3_600_000,
          });
        }
        if (!result.tasks.some((item) => item.id === 'search-smoke-task')) {
          const chapter = result.chapters.find((item) => item.projectId === projectId);
          if (chapter) {
            result.tasks.push({
              id: 'search-smoke-task',
              projectId,
              chapterId: chapter.id,
              title: '矩阵练习计划',
              taskType: 'material',
              updatedAt: now - 5_400_000,
            });
          }
        }
        if (!result.excerpts.some((item) => item.id === 'search-smoke-excerpt')) {
          result.excerpts.push({
            id: 'search-smoke-excerpt',
            projectId,
            sourceId: 'search-smoke-source',
            sourceTitle: '矩阵分析讲义',
            sourceKindLabel: 'PDF',
            kind: 'highlight',
            quote: '矩阵是线性映射的语言',
            note: '',
            chapter: '第一章 矩阵',
            locationLabel: '第 12 页',
            updatedAt: now - 1_800_000,
          });
        }
      } catch {
        // 注入只服务本冒烟的资料/摘录渲染分支；真实数据库路径由 storage 测试覆盖。
      }
    },
  };
  try {
    const pending = sessionStorage.getItem('zhiyu:search-smoke-fail-once');
    if (pending) {
      hooks.failOnce = pending;
      hooks.failMessage = sessionStorage.getItem('zhiyu:search-smoke-fail-message') || '模拟读取失败';
      sessionStorage.removeItem('zhiyu:search-smoke-fail-once');
      sessionStorage.removeItem('zhiyu:search-smoke-fail-message');
    }
  } catch {
    // 初始失败注入仅用于直接进入搜索页的加载错误回归。
  }
  window.__zhiyuRepositoryHooks = hooks;
}

function escapePdfText(value) {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdf(pages) {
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
    const stream = `BT /F1 12 Tf 72 720 Td (${escapePdfText(text)}) Tj ET`;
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

async function ensureChrome(page) {
  const visible = await page
    .locator('.reading')
    .evaluate((node) => node.dataset.chrome === 'visible')
    .catch(() => false);
  if (visible) return;
  await page.mouse.move(6, 6);
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.chrome === 'visible');
}

async function selectPdfText(page, text) {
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

async function closeReader(page) {
  const reading = page.locator('.reading');
  if ((await reading.count()) === 0) return;
  await ensureChrome(page);
  await page.getByRole('button', { name: '退出阅读', exact: true }).click();
  await reading.waitFor({ state: 'detached', timeout: 20000 });
}

const appearance = (style, theme, motion) =>
  JSON.stringify({ version: 2, style, theme, motion });

let failure;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const ready = () => page.locator('.search-page[data-search-state="ready"]').waitFor();
  const input = () => page.getByLabel('搜索关键词', { exact: true });
  const scopeSelect = () => page.getByLabel('查找范围', { exact: true });
  const summary = () => page.locator('[data-search-summary]');
  const group = (id) => page.locator(`[data-search-group="${id}"]`);
  const resultLinks = () => page.locator('a.search-result-link');
  const focusOf = (link) =>
    link.getAttribute('href').then((href) => (href ? new URL(href, origin).searchParams.get('focus') : null));
  const liveMessage = (text) =>
    page.waitForFunction(
      (expected) =>
        [...document.querySelectorAll('[role="status"], [aria-live]')].some(
          (node) => node.textContent?.trim() === expected,
        ),
      text,
      { timeout: 10000 },
    );
  const activeRow = () =>
    page.evaluate(() => {
      const node = document.activeElement;
      if (!(node instanceof HTMLElement)) return null;
      const rect = node.getBoundingClientRect();
      const identity =
        node.querySelector(
          ':scope > .outline-chapter-row, :scope > .cards-deck-header, :scope > .quiz-card-header, :scope > .excerpts-card',
        ) ?? node;
      const identityRect = identity.getBoundingClientRect();
      return {
        tag: node.tagName,
        id: node.id,
        cardId: node.getAttribute('data-card-id'),
        deckId: node.getAttribute('data-deck-id'),
        quizId: node.getAttribute('data-quiz-id'),
        questionId: node.getAttribute('data-question-id'),
        chapterId: node.getAttribute('data-chapter-id'),
        taskId: node.getAttribute('data-task-id'),
        sourceId: node.getAttribute('data-source-id'),
        excerptId: node.getAttribute('data-excerpt-id'),
        arrival: node.getAttribute('data-search-arrival'),
        inViewport:
          rect.width > 0 &&
          rect.height > 0 &&
          rect.top < window.innerHeight + 1 &&
          rect.bottom > -1 &&
          rect.left < window.innerWidth + 1 &&
          rect.right > -1,
        identityVisible:
          identityRect.width > 0 &&
          identityRect.height > 0 &&
          identityRect.top >= -1 &&
          identityRect.top < window.innerHeight &&
          identityRect.bottom > 0,
        identityTop: identityRect.top,
      };
    });
  const highlightState = () =>
    page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[data-search-arrival="true"]')];
      const node = nodes[0];
      if (!node) return { count: 0 };
      // 容器型目标（章节节点、长牌组/测验卡、摘录行）只强调可识别行/对象头；
      // 读取真实呈现强调的子元素，避免对整棵子树或外层空容器误测。
      const visual =
        node.querySelector(
          ':scope > .outline-chapter-row, :scope > .cards-deck-header, :scope > .quiz-card-header, :scope > .excerpts-card',
        ) ?? node;
      const css = getComputedStyle(visual);
      const probe = document.createElement('span');
      probe.style.cssText =
        'position:absolute;visibility:hidden;color:var(--color-accent);background-color:var(--color-accent-soft);';
      document.body.appendChild(probe);
      const probeCss = getComputedStyle(probe);
      const expectedAccent = probeCss.color;
      const expectedSoft = probeCss.backgroundColor;
      probe.remove();
      return {
        count: nodes.length,
        outlineWidth: css.outlineWidth,
        outlineStyle: css.outlineStyle,
        outlineColor: css.outlineColor,
        background: css.backgroundColor,
        shadow: css.boxShadow,
        expectedAccent,
        expectedSoft,
      };
    });
  const expectArrival = async ({ text, field, id }) => {
    await liveMessage(text);
    await page.waitForFunction(
      ({ field, id }) => {
        const node = document.activeElement;
        return (
          node instanceof HTMLElement &&
          node.getAttribute(field) === id &&
          node.getAttribute('data-search-arrival') === 'true'
        );
      },
      { field, id },
    );
    const active = await activeRow();
    assert.ok(active?.inViewport, `抵达目标应在视口内：${field}=${id}`);
    assert.ok(
      active?.identityVisible,
      `抵达目标的可识别标题/首行应可见，而非只露出大容器中部：${field}=${id} top=${active?.identityTop}`,
    );
    const highlight = await highlightState();
    assert.equal(highlight.count, 1, '仅一个真实目标带静态抵达高亮');
    assert.equal(highlight.outlineStyle, 'solid', '抵达目标应有静态实线描边');
    assert.equal(highlight.outlineWidth, '2px', '抵达描边为共享 2px');
    assert.equal(highlight.outlineColor, highlight.expectedAccent, '描边读取真实行动色令牌');
    assert.equal(highlight.background, highlight.expectedSoft, '浅底读取真实行动浅底令牌');
    return active;
  };
  const captureArrival = (name) =>
    page.screenshot({ path: `.artifacts/search-smoke-arrival-${name}.png` });
  const setHooks = (patch) =>
    page.evaluate((value) => Object.assign(window.__zhiyuRepositoryHooks, value), patch);
  const corpusLoads = () =>
    page.evaluate(() => window.__zhiyuRepositoryHooks.counts.getSearchCorpus || 0);

  // ---------------------------------------------------------------------
  // 1. Empty database: named loading failure -> retry -> no-project state.
  //    Header h1 is programmatically focused and uses a text-width underline.
  // ---------------------------------------------------------------------
  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-search-entry]').count(), 0, '没有项目时不显示空的检索入口');
  await page.evaluate(() => {
    sessionStorage.setItem('zhiyu:search-smoke-fail-once', 'getSearchCorpus');
    sessionStorage.setItem('zhiyu:search-smoke-fail-message', '搜索资料暂时不可读');
  });
  await page.goto(`${origin}/search`);
  await heading('查找学习内容').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'search-page-title');
  await heading('无法读取学习内容').waitFor();
  await page.getByText('搜索暂时不可用，请重试', { exact: true }).waitFor();
  assert.equal(await page.getByText('搜索资料暂时不可读', { exact: true }).count(), 0, '读取边界只显示通用文案，不透传底层细节');
  assert.equal(await page.locator('[data-search-page]').getAttribute('data-search-state'), 'error');
  assert.equal(await page.locator('.search-form').count(), 0, '错误时不显示搜索控件或旧结果');
  assert.equal(await page.locator('a.search-result-link').count(), 0);
  assert.equal(await page.locator('.search-page button:visible').count(), 2, '错误态只有返回与重试');
  await button('重试读取').click();
  await ready();
  await page.locator('[data-search-empty="no-projects"]').waitFor();
  await page.getByText('还没有可查找的内容', { exact: true }).waitFor();
  assert.equal(await page.locator('.search-form').count(), 0);
  assert.equal(await page.locator('.search-page button:visible').count(), 1, '空库仅页首返回');
  assert.equal(await page.locator('.search-page .ui-button-primary:visible').count(), 0);
  await page.waitForFunction(() => document.activeElement?.id === 'search-page-title');
  const titleFocus = await page.evaluate(() => {
    const css = getComputedStyle(document.querySelector('#search-page-title'));
    return { outline: css.outlineStyle, decoration: css.textDecorationLine, thickness: css.textDecorationThickness };
  });
  assert.equal(titleFocus.outline, 'none');
  assert.ok(titleFocus.decoration.includes('underline'));
  assert.equal(titleFocus.thickness, '2px');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), '返回项目', 'h1 后正向 Tab 首站返回');
  await button('返回项目').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1' && document.activeElement.textContent?.includes('项目'));
  assert.equal(await page.evaluate(() => sessionStorage.getItem('zhiyu:search-return-focus')), null);

  // ---------------------------------------------------------------------
  // 2. Seed two real projects via UI. First project has all seven real
  //    searchable shapes (project/chapter/material task/deck/cards/quiz/questions).
  // ---------------------------------------------------------------------
  await button('新建项目').click();
  let dialog = page.getByRole('dialog', { name: '新建项目' });
  await dialog.getByLabel('项目名称').fill('线性代数复习');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await heading('线性代数复习').waitFor();
  await page.locator('[data-today-cue="clear"]').waitFor();
  await page.locator('[data-search-entry]').waitFor();
  assert.equal(await page.locator('[data-search-entry]').count(), 1);
  assert.equal(await page.locator('[data-insights-entry]').count(), 1, '搜索与复盘作为两条独立低权重入口共存');
  assert.equal(await page.locator('[data-today-cue] [data-search-entry]').count(), 0, '搜索入口在 Today cue 之外');
  assert.equal(await page.locator('[data-search-entry]').evaluate((node) => node.tagName), 'A');
  assert.equal(await page.locator('[data-search-entry]').getAttribute('href'), '/search');
  assert.match(await page.locator('[data-search-entry]').innerText(), /查找学习内容/);
  const entryBox = await page.locator('[data-search-entry]').boundingBox();
  assert.ok(entryBox && entryBox.height >= 44, '根页搜索入口命中高至少 44px');
  assert.match(await page.locator('button.ui-button-primary:visible').innerText(), /新建项目/);

  await button('线性代数复习').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
  await page.evaluate((id) => {
    sessionStorage.setItem('zhiyu:search-smoke-project', id);
    sessionStorage.setItem('zhiyu:search-smoke-inject', '1');
  }, projectId);
  const projectUrl = `/project/${encodeURIComponent(projectId)}`;
  await tab('目录').click();
  await button('新建章节').click();
  dialog = page.getByRole('dialog', { name: '新建章节' });
  await dialog.getByLabel('章节名称').fill('第一章 矩阵');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  async function addTask(kind, title) {
    await button('添加任务点').click();
    const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
    if (kind !== 'material') {
      await taskDialog.getByRole('radio', { name: kind === 'deck' ? /牌组任务点/ : /测验任务点/ }).check();
    }
    await taskDialog.getByLabel(kind === 'material' ? '资料任务名称' : kind === 'deck' ? '牌组名称' : '测验名称').fill(title);
    if (kind === 'material') await taskDialog.getByLabel('学习范围').fill('从第 1 页开始');
    await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
    await taskDialog.waitFor({ state: 'hidden' });
    await heading(title).waitFor();
  }
  await addTask('deck', '矩阵牌组');
  await addTask('quiz', '矩阵期中自测');
  await tab('更多').click();
  await page.locator('[data-entry="cards"]').click();
  await page.waitForURL(/\/cards$/);
  const deckAdd = page.getByRole('button', { name: '在牌组「矩阵牌组」中新增卡片', exact: true });
  const cards = [
    ['矩阵的秩是什么？', '行阶梯形的非零行数。'],
    ['可逆矩阵的定义是什么？', '存在逆矩阵的方阵。'],
    ['矩阵乘法满足交换律吗？', '一般不满足。'],
    ['单位矩阵有什么特点？', '主对角线上的元素都是一。'],
    ['矩阵转置满足什么运算律？', '(AB)^T=B^T A^T。'],
    ['正交矩阵的定义是什么？', '满足 Q^T Q=I 的实方阵。'],
  ];
  for (let index = 0; index < cards.length; index += 1) {
    if (index === 0) await button('新增卡片').click();
    else await deckAdd.click();
    const cardDialog = page.getByRole('dialog', { name: '新增卡片' });
    await cardDialog.getByLabel('正面', { exact: true }).fill(cards[index][0]);
    await cardDialog.getByLabel('背面', { exact: true }).fill(cards[index][1]);
    await cardDialog.getByRole('button', { name: '新增', exact: true }).click();
    await cardDialog.waitFor({ state: 'hidden' });
  }
  await tab('更多').click();
  await page.locator('[data-entry="quizzes"]').click();
  await page.waitForURL(/\/quizzes$/);
  const quizCard = page.locator('.quiz-card').filter({ has: heading('矩阵期中自测') });
  await quizCard.waitFor();
  async function addQuestion({ prompt, options, correct, explanation }) {
    await quizCard.getByRole('button', { name: '添加题目', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '新增题目' });
    await editor.getByLabel('题型', { exact: true }).selectOption('single');
    await editor.getByLabel('题干', { exact: true }).fill(prompt);
    await editor.getByLabel('选项 A', { exact: true }).fill(options[0]);
    await editor.getByLabel('选项 B', { exact: true }).fill(options[1]);
    await editor.getByRole('radio', { name: `正确答案 ${correct}`, exact: true }).check();
    await editor.getByLabel('解析', { exact: true }).fill(explanation);
    await editor.getByRole('button', { name: '保存题目', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
  }
  await addQuestion({
    prompt: '矩阵乘法满足交换律吗？',
    options: ['总是满足', '一般不满足'],
    correct: 'B',
    explanation: '矩阵乘法通常不满足交换律。',
  });
  await addQuestion({
    prompt: '方阵可逆的充分条件是什么？',
    options: ['满秩', '零矩阵'],
    correct: 'A',
    explanation: '满秩方阵存在逆矩阵。',
  });
  await quizCard.getByText('2 道题 · 单选 2', { exact: true }).waitFor();

  // Second real project, used for scope filtering; no content there.
  await page.goto(origin);
  await page.locator('[data-today-cue="due"]').waitFor();
  await button('新建项目').click();
  dialog = page.getByRole('dialog', { name: '新建项目' });
  await dialog.getByLabel('项目名称').fill('力学复习');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await heading('力学复习').waitFor();
  const secondProjectId = await page.evaluate(async () => {
    // Project IDs are opaque; read the second option only after opening /search.
    return null;
  });
  void secondProjectId;
  await page.locator('[data-today-cue="due"]').waitFor();
  assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1, '有到期时唯一 primary 仍是开始今日复习');
  assert.match(await page.locator('button.ui-button-primary:visible').innerText(), /开始今日复习/);
  assert.equal(await page.locator('[data-search-entry]').count(), 1);
  assert.equal(await page.locator('[data-insights-entry]').count(), 1);
  assert.equal(await page.locator('[data-today-cue] [data-search-entry]').count(), 0);

  // ---------------------------------------------------------------------
  // 3. Enter from the real root link. Loading hides old controls; then the
  //    in-memory snapshot filters on each keystroke without new corpus reads.
  // ---------------------------------------------------------------------
  await page.evaluate(() => {
    window.__zhiyuSearchDelayMs = 550;
  });
  await page.locator('[data-search-entry]').click();
  await page.waitForURL(/\/search$/);
  await page.getByText('正在读取本地学习内容…', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-search-state="loading"]').count(), 1);
  assert.equal(await page.locator('.search-form').count(), 0, '初始读取期间无输入控件或旧结果');
  await ready();
  await heading('查找学习内容').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'search-page-title');
  assert.equal(await input().count(), 1);
  const loadsAtReady = await corpusLoads();
  assert.ok(loadsAtReady >= 1);
  await page.locator('[data-search-empty="guide"]').waitFor();
  await page.getByText('输入关键词开始查找', { exact: true }).waitFor();
  assert.equal(await summary().count(), 0, '空查询不显示 0 条');
  assert.match(await page.locator('.search-form').innerText(), /只查找已保存的标题与文本字段；不搜索资料正文、字幕、AI 对话或作答记录。/);
  assert.match(await page.locator('.search-form').innerText(), /项目名、牌组名等上下文只在至少一个词已命中内容时补全，单独搜索上下文不会列出其下全部内容。/);
  assert.equal(await page.locator('.search-page .ui-button-primary:visible').count(), 0);

  // IME: composing draft stays in the input but results wait for compositionend.
  await input().evaluate((node) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    node.focus();
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    setter?.call(node, '矩');
    node.dispatchEvent(new InputEvent('input', { bubbles: true, data: '矩', inputType: 'insertCompositionText', isComposing: true }));
  });
  assert.equal(await input().inputValue(), '矩');
  assert.equal(await page.locator('[data-search-empty="guide"]').count(), 1, '组合输入中不重算/不展示半成品结果');
  await input().evaluate((node) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(node, '矩阵');
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '矩阵' }));
  });
  await page.waitForFunction(() => document.querySelector('[data-search-summary]')?.textContent?.includes('找到 14 条结果'));
  assert.equal(await corpusLoads(), loadsAtReady, '输入和 IME 组合不逐键调用仓储');

  assert.equal(
    await summary().innerText(),
    '找到 14 条结果，显示前 11 条',
  );
  assert.deepEqual(
    await page.locator('[data-search-group]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-search-group'))),
    ['catalog', 'cards', 'quizzes', 'sources', 'excerpts'],
    '五组固定顺序，空组不渲染',
  );
  assert.match(await group('catalog').innerText(), /项目与目录\s*2 条/);
  assert.deepEqual(await group('catalog').locator('a.search-result-link').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-result-kind'))), ['task', 'chapter']);
  const catalogText = await group('catalog').innerText();
  assert.match(catalogText, /任务点 · 资料/);
  assert.match(catalogText, /矩阵练习计划/);
  assert.match(catalogText, /项目「线性代数复习」\s*·\s*章节「第一章 矩阵」/);
  assert.match(catalogText, /章节/);
  assert.equal(await focusOf(group('catalog').locator('a.search-result-link').nth(0)), 'task:search-smoke-task');

  assert.match(await group('cards').innerText(), /卡片与牌组\s*7 条/);
  assert.equal(await group('cards').locator('a.search-result-link').count(), 4, '每组只展示前四条');
  assert.match(await group('cards').innerText(), /本组另有 3 条未显示；补充关键词可缩小范围。/);
  const cardKinds = await group('cards').locator('a.search-result-link').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-result-kind')));
  assert.deepEqual(cardKinds, ['deck', 'card', 'card', 'card'], '同层级先手牌组再卡片，卡片按真实更新时间倒序');
  const cardsText = await group('cards').innerText();
  assert.match(cardsText, /牌组/);
  assert.match(cardsText, /矩阵牌组/);
  assert.match(cardsText, /章节「第一章 矩阵」/);
  assert.match(cardsText, /矩阵转置满足什么运算律？/);
  assert.match(await group('cards').locator('a.search-result-link').first().getAttribute('href'), new RegExp(`^${projectUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/cards\\?focus=`));
  assert.match(await focusOf(group('cards').locator('a.search-result-link').first()), /^deck:/);
  assert.equal(await group('cards').locator('a.search-result-link').first().getAttribute('data-result-destination'), 'cards');

  assert.match(await group('quizzes').innerText(), /测验与题目\s*3 条/);
  assert.equal(await group('quizzes').locator('a.search-result-link').count(), 3);
  const quizItems = group('quizzes').locator('a.search-result-link');
  assert.equal(await quizItems.nth(0).getAttribute('data-result-kind'), 'quiz');
  assert.equal(await quizItems.nth(0).locator('time').count(), 0, '测验不显示被作答污染的更新时间');
  assert.equal(await focusOf(quizItems.nth(0)), `quiz:${await quizItems.nth(0).getAttribute('data-result-key').then((key) => key.slice('quiz:'.length))}`);
  assert.equal(await quizItems.nth(1).getAttribute('data-result-kind'), 'question');
  assert.ok((await quizItems.nth(1).locator('time').count()) === 1, '题目显示自己的真实更新时间');
  assert.equal(await quizItems.nth(1).getAttribute('data-result-destination'), 'quizzes', '题目进测验列表，不进作答会话');
  assert.match(await focusOf(quizItems.nth(1)), /^question:/);
  const secondQuestion = quizItems.nth(2);
  assert.match(await secondQuestion.innerText(), /方阵可逆的充分条件是什么？/);
  assert.match(await secondQuestion.innerText(), /项目「线性代数复习」\s*·\s*测验「矩阵期中自测」/);
  assert.match(await secondQuestion.innerText(), /命中「选项」：零矩阵/, '只在选项与解析命中时给次字段片段和字段名');
  assert.equal(await secondQuestion.locator('mark').count(), 0, '不做关键词 mark 高亮');
  assert.equal(await secondQuestion.locator('[data-snippet-matched="true"]').count(), 1);

  assert.match(await group('sources').innerText(), /资料 · PDF/);
  assert.match(await group('sources').innerText(), /矩阵分析讲义/);
  assert.match(await group('sources').innerText(), /文件名：matrix_notes\.pdf/, '主字段命中后以文件名作不标命中的识别摘要');
  assert.equal(await group('sources').locator('[data-snippet-matched="false"]').count(), 1);
  assert.equal(await focusOf(group('sources').locator('a.search-result-link')), 'source:search-smoke-source');
  assert.match(await group('excerpts').innerText(), /摘录 · 高亮/);
  assert.match(await group('excerpts').innerText(), /矩阵是线性映射的语言/);
  assert.match(await group('excerpts').innerText(), /《矩阵分析讲义》/);
  assert.match(await group('excerpts').innerText(), /第 12 页/);
  assert.equal(await focusOf(group('excerpts').locator('a.search-result-link')), 'excerpt:search-smoke-excerpt');
  assert.equal(await page.locator('mark').count(), 0);
  for (const kind of ['task', 'card', 'question', 'source', 'excerpt']) {
    assert.ok(await page.locator(`[data-result-kind="${kind}"]`).count() >= 1, `应有真实 ${kind} 渲染`);
  }
  // 每条非项目结果都是带 focus 的整行链接（单一链接），可见低权重动作提示与 sr-only
  // 动作文案一致，不再承诺「打开所属页面」；项目结果没有 arrival，不走这一步。
  assert.equal(await resultLinks().count(), 11);
  assert.equal(await page.locator('.search-result-arrival').count(), 11);
  for (const link of await resultLinks().all()) {
    const kind = await link.getAttribute('data-result-kind');
    assert.notEqual(kind, 'project');
    assert.ok(await focusOf(link), `${kind} 结果必须带 focus`);
    assert.match(await link.locator('.search-result-arrival').innerText(), /^定位到/);
    assert.match(await link.locator('.sr-only').innerText(), /^定位到/);
    assert.equal(await link.locator('a, button').count(), 0, '整行只保留一个链接，不嵌套交互控件');
  }

  // Live region announces final count only after the stable delay.
  await page.waitForFunction(() => document.querySelector('[data-search-announcement]')?.textContent?.trim() === '找到 14 条结果，显示前 11 条', null, { timeout: 2500 });
  assert.equal(await summary().getAttribute('aria-live'), null, '可见摘要不重复 live');

  // Browser URL persists raw trimmed query via replaceState debounce.
  await page.waitForFunction(() => new URL(location.href).searchParams.get('q') === '矩阵');
  assert.equal(new URL(page.url()).searchParams.get('project'), null);

  // Multi-word AND across fields plus fullwidth whitespace.
  await input().fill('矩阵　乘法');
  await page.waitForFunction(() => document.querySelectorAll('a.search-result-link').length === 2);
  assert.equal(await summary().innerText(), '找到 2 条结果');
  assert.deepEqual(await page.locator('a.search-result-link').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-result-key'))).then((keys) => keys.map((key) => key.split(':')[0])), ['card', 'question']);
  assert.match(await group('cards').innerText(), /矩阵乘法满足交换律吗？/);
  assert.match(await group('quizzes').innerText(), /矩阵乘法满足交换律吗？/);

  // Fullwidth Latin normalized in matching, display remains original.
  await input().fill('ＡＢＣ');
  await page.locator('[data-search-empty="no-results"]').waitFor();
  await page.getByText('没有找到相关结果', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-search-action="all-projects"]').count(), 0);

  // Keyboard: Enter/ArrowDown to first result, arrows across all groups, Escape back/clear.
  await input().fill('矩阵');
  await page.waitForFunction(() => document.querySelectorAll('a.search-result-link').length === 11);
  await input().focus();
  await page.keyboard.press('ArrowDown');
  let activeKey = await page.evaluate(() => document.activeElement?.getAttribute('data-result-key'));
  assert.equal(activeKey, 'task:' + (await page.locator('[data-result-kind="task"] a, a[data-result-kind="task"]').getAttribute('data-result-key')).split(':')[1]);
  const firstKey = activeKey;
  await page.keyboard.press('ArrowDown');
  const secondKey = await page.evaluate(() => document.activeElement?.getAttribute('data-result-key'));
  assert.notEqual(secondKey, firstKey);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-result-key')), firstKey);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'search-query');
  await input().press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-result-key')), firstKey, '非组合 Enter 聚焦首条');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'search-query');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('[data-search-empty="guide"]')?.textContent?.includes('输入关键词开始查找'));
  assert.equal(await input().inputValue(), '');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'search-query', '输入框 Escape 清空但保留焦点');
  assert.equal(new URL(page.url()).searchParams.get('q'), null);

  // Shared external URL may carry line breaks; a single-line search input must show exactly
  // the normalized spaces that the model searches, both for hits and for the no-result explanation.
  await page.goto(`${origin}/search?q=${encodeURIComponent('矩阵\n乘法')}`);
  await ready();
  assert.equal(await input().inputValue(), '矩阵 乘法');
  assert.equal(await summary().innerText(), '找到 2 条结果');
  await page.waitForFunction(() => new URL(location.href).searchParams.get('q') === '矩阵 乘法');
  await page.goto(`${origin}/search?q=${encodeURIComponent('qq\nww')}`);
  await ready();
  assert.equal(await input().inputValue(), 'qq ww');
  assert.match(await page.locator('[data-search-empty="no-results"]').innerText(), /没有匹配「qq ww」的内容/);

  // ---------------------------------------------------------------------
  // 4. Scope select, no-result actions, URL refresh and deleted-scope fallback.
  // ---------------------------------------------------------------------
  const options = await scopeSelect().locator('option').evaluateAll((nodes) => nodes.map((node) => ({ value: node.value, text: node.textContent })));
  assert.equal(options.length, 3, '全部项目 + 两个现存项目');
  const secondScopeId = options.find((option) => option.text === '力学复习')?.value;
  assert.ok(secondScopeId && secondScopeId !== projectId);
  await input().fill('矩阵');
  await page.waitForFunction(() => document.querySelector('[data-search-summary]')?.textContent?.includes('14 条'));
  await scopeSelect().selectOption(secondScopeId);
  await page.locator('[data-search-empty="no-results"]').waitFor();
  await page.getByText('没有找到相关结果', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-search-action="all-projects"]').count(), 1);
  assert.match(await page.locator('[data-search-empty="no-results"]').innerText(), /没有匹配「矩阵」的内容。.+检查查找范围/);
  assert.match(await page.locator('[data-search-empty="no-results"]').innerText(), /改为在全部项目中查找/);
  await page.waitForFunction((id) => new URL(location.href).searchParams.get('project') === id, secondScopeId);
  assert.equal(new URL(page.url()).searchParams.get('q'), '矩阵');
  await page.locator('[data-search-action="all-projects"]').click();
  await page.waitForFunction(() => document.querySelector('[data-search-summary]')?.textContent?.includes('14 条'));
  assert.equal(await scopeSelect().inputValue(), '');
  await page.waitForFunction(() => document.activeElement?.id === 'search-query', null, { timeout: 2500 });
  await page.waitForFunction(() => new URL(location.href).searchParams.get('project') === null);

  // Scope to real project, wait URL, then hard-refresh: query/scope/results restored with fresh corpus read.
  await scopeSelect().selectOption(projectId);
  await page.waitForFunction((id) => new URL(location.href).searchParams.get('project') === id && new URL(location.href).searchParams.get('q') === '矩阵', projectId);
  await page.reload();
  await ready();
  assert.equal(await input().inputValue(), '矩阵');
  assert.equal(await scopeSelect().inputValue(), projectId);
  assert.equal(await summary().innerText(), '找到 14 条结果，显示前 11 条');
  assert.equal(await corpusLoads(), 1, '硬刷新只重新读取一次新语料');
  await page.waitForFunction(() => document.activeElement?.id === 'search-page-title');

  // Deleted/unknown scope id at entry: all-project results + explicit notice + canonical URL.
  await page.goto(`${origin}/search?q=${encodeURIComponent('矩阵')}&project=deleted-scope-id`);
  await ready();
  await page.waitForFunction(() => document.querySelector('[data-search-summary]')?.textContent?.includes('14 条'));
  await page.locator('[data-search-scope-notice]').waitFor();
  assert.match(await page.locator('[data-search-scope-notice]').innerText(), /原来选择的项目已不存在，已在全部项目中查找。/);
  assert.equal(await scopeSelect().inputValue(), '');
  await page.waitForFunction(() => new URL(location.href).searchParams.get('project') === null && new URL(location.href).searchParams.get('q') === '矩阵');
  assert.equal(await summary().innerText(), '找到 14 条结果，显示前 11 条');

  // ---------------------------------------------------------------------
  // 5. Real card result opens the real cards page; browser back re-reads the
  //    corpus, restores query/scope/scroll and focuses the clicked result link.
  // ---------------------------------------------------------------------
  await scopeSelect().selectOption(projectId);
  await page.waitForFunction((id) => new URL(location.href).searchParams.get('project') === id, projectId);
  const chosen = group('cards').locator('a[data-result-kind="card"]').first();
  const chosenKey = await chosen.getAttribute('data-result-key');
  assert.ok(chosenKey);
  await chosen.scrollIntoViewIfNeeded();
  const savedScrollY = await page.evaluate(() => window.scrollY);
  assert.ok(savedScrollY > 0);
  await chosen.click();
  await page.waitForURL((url) => url.pathname === `${projectUrl}/cards`);
  await page.getByRole('heading', { name: '矩阵牌组', exact: true }).waitFor();
  const loadsBeforeBack = await corpusLoads();
  await page.goBack();
  await page.waitForURL((url) => url.pathname === '/search');
  await ready();
  await page.waitForFunction((key) => document.activeElement?.getAttribute('data-result-key') === key, chosenKey);
  assert.equal(await input().inputValue(), '矩阵');
  assert.equal(await scopeSelect().inputValue(), projectId);
  const restoredScrollY = await page.evaluate(() => window.scrollY);
  assert.ok(Math.abs(restoredScrollY - savedScrollY) < 4, `返回应恢复滚动：${savedScrollY} -> ${restoredScrollY}`);
  assert.ok((await corpusLoads()) > loadsBeforeBack, '返回搜索重新读取语料，不复用上次 HTML 状态');
  await page.waitForFunction((id) => new URL(location.href).searchParams.get('project') === id, projectId);

  // ---------------------------------------------------------------------
  // 6. Header return restores root search entry; stale marker is removed on
  //    settings navigation; populated failure/retry shows no old rows.
  // ---------------------------------------------------------------------
  await button('返回项目').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-search-entry'));
  assert.match(await page.locator('button.ui-button-primary:visible').innerText(), /开始今日复习/);
  await page.locator('[data-search-entry]').click();
  await page.waitForURL(/\/search$/);
  await ready();
  // Navigate to settings while search is mounted, then use the main nav to projects.
  await page.locator('a.nav-link[href="/settings"]').click();
  await page.waitForURL((url) => url.pathname === '/settings');
  await page.waitForFunction(() => sessionStorage.getItem('zhiyu:search-return-focus') === null, null, { timeout: 4000 });
  await page.locator('a.nav-link[href="/"]').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.locator('[data-search-entry]').waitFor();
  await page.waitForTimeout(180);
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-search-entry')), false, '经设置到项目不应被陈旧搜索返回标记抢焦点');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('zhiyu:search-return-focus')), null);

  // Populated load failure clears controls/results; delayed retry is a named loading state without old data.
  await setHooks({ failOnce: 'getSearchCorpus', failMessage: '索引快照暂时不可读' });
  await page.locator('[data-search-entry]').click();
  await page.waitForURL(/\/search$/);
  await heading('无法读取学习内容').waitFor();
  await page.getByText('搜索暂时不可用，请重试', { exact: true }).waitFor();
  assert.equal(await page.getByText('索引快照暂时不可读', { exact: true }).count(), 0, '即使测试缝隙抛出含底层细节的错误也只显示通用文案');
  assert.equal(await page.locator('.search-form').count(), 0);
  assert.equal(await page.locator('a.search-result-link').count(), 0);
  await page.evaluate(() => { window.__zhiyuSearchDelayMs = 450; });
  await button('重试读取').click();
  await page.getByText('正在读取本地学习内容…', { exact: true }).waitFor();
  assert.equal(await page.locator('.search-form').count(), 0, '重试中不泄露旧控件/旧结果');
  await ready();
  await page.waitForFunction(() => document.activeElement?.id === 'search-page-title');
  await input().fill('矩阵');
  await page.waitForFunction(() => document.querySelector('[data-search-summary]')?.textContent?.includes('14 条'));
  await page.waitForFunction(() => new URL(location.href).searchParams.get('q') === '矩阵');

  // ---------------------------------------------------------------------
  // 7. Responsive / themes / styles / motion matrix and 200% text, all with
  //    real populated results, then canonical screenshots.
  // ---------------------------------------------------------------------
  const combos = [];
  for (const [width, height] of [[390, 844], [1280, 900]]) {
    for (const style of ['md3', 'winui']) {
      for (const theme of ['light', 'dark']) {
        for (const motion of ['standard', 'reduced']) combos.push({ width, height, style, theme, motion });
      }
    }
  }
  combos.push({ width: 390, height: 844, style: 'md3', theme: 'light', motion: 'reduced', zoom: true });
  for (const combo of combos) {
    await page.setViewportSize({ width: combo.width, height: combo.height });
    await page.evaluate(({ value }) => localStorage.setItem('zhiyu:appearance', value), { value: appearance(combo.style, combo.theme, combo.motion) });
    await page.reload();
    await ready();
    if (combo.zoom) {
      await page.evaluate(() => {
        const style = document.createElement('style');
        style.textContent = ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
        document.head.append(style);
      });
      await page.waitForTimeout(30);
    }
    const state = await page.evaluate(() => {
      const html = document.documentElement;
      const root = document.querySelector('.search-page');
      const visible = (node) => node instanceof HTMLElement && node.getClientRects().length > 0;
      const nodes = [...root.querySelectorAll('*')].filter(visible);
      const outside = nodes.filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.right > window.innerWidth + 1 || rect.left < -1;
      }).map((node) => `${node.tagName}.${node.className || ''}`);
      const textNodes = [...root.querySelectorAll('h1,h2,h3,p,button,input,select,time,li,.search-result-title,.search-result-context,.search-result-snippet')].filter((node) => visible(node) && node.clientWidth > 0);
      const clipped = textNodes.filter((node) => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== 'visible').map((node) => `${node.tagName}.${node.className || ''}`);
      const controls = [...root.querySelectorAll('button, a.search-result-link, input, select')].filter(visible).map((node) => {
        const rect = node.getBoundingClientRect();
        return { tag: node.tagName, class: node.className, w: rect.width, h: rect.height, text: node.textContent?.trim().slice(0, 40) };
      });
      const animated = [...root.querySelectorAll('.search-header *, .search-form *, .search-ledger *, .search-summary')].filter((node) => {
        const css = getComputedStyle(node);
        return css.animationName !== 'none' || css.transitionDuration.split(',').some((part) => Number.parseFloat(part) !== 0);
      }).map((node) => `${node.tagName}.${node.className || ''}`);
      return {
        width: window.innerWidth, style: html.dataset.style, theme: html.dataset.theme, motion: html.dataset.motion,
        overflow: html.scrollWidth - window.innerWidth, outside, clipped, controls, animated,
        primary: [...root.querySelectorAll('.ui-button-primary')].filter(visible).length,
        summary: document.querySelector('[data-search-summary]')?.textContent?.trim(),
        resultCount: root.querySelectorAll('a.search-result-link').length,
        arrivalHints: root.querySelectorAll('.search-result-arrival').length,
        marks: root.querySelectorAll('mark').length,
      };
    });
    const label = `${combo.width}-${combo.style}-${combo.theme}-${combo.motion}${combo.zoom ? '-200%' : ''}`;
    assert.ok(state.overflow <= 1, `${label} 横向溢出 ${state.overflow}`);
    assert.deepEqual(state.outside, [], `${label} 元素越出视口：${state.outside.join(', ')}`);
    assert.deepEqual(state.clipped, [], `${label} 关键文字裁切：${state.clipped.join(', ')}`);
    assert.equal(state.style, combo.style, `${label} 风格令牌未生效`);
    assert.equal(state.theme, combo.theme, `${label} 主题令牌未生效`);
    assert.equal(state.motion, combo.motion, `${label} 动效令牌未生效`);
    assert.equal(state.summary, '找到 14 条结果，显示前 11 条');
    assert.equal(state.resultCount, 11);
    assert.equal(state.arrivalHints, 11, `${label} 每条非项目结果都有低权重定位提示`);
    assert.equal(state.marks, 0);
    assert.equal(state.primary, 0, `${label} 不应出现 primary`);
    assert.ok(state.controls.length >= 14);
    for (const control of state.controls) {
      assert.ok(control.w >= 43.5 && control.h >= 43.5, `${label} 命中区不足 44：${control.tag}.${control.class} ${control.w}x${control.h} ${control.text}`);
    }
    assert.deepEqual(state.animated, [], `${label} 不应有自动动画/过渡：${state.animated.join(', ')}`);
  }

  await mkdir('.artifacts', { recursive: true });
  for (const [width, height, name] of [[1280, 1000, 'desktop'], [390, 844, 'mobile']]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(({ value }) => localStorage.setItem('zhiyu:appearance', value), { value: appearance('md3', 'light', 'standard') });
    await page.reload();
    await ready();
    await page.screenshot({ path: `.artifacts/search-smoke-${name}.png`, fullPage: true });
  }

  // ---------------------------------------------------------------------
  // 8. 条目抵达：真实 UI 播种 PDF 资料与高亮摘录，再验证八类目标、折叠祖先、
  //    刷新/新标签/复制地址、失败重试、缺失回退与浏览器后退/前进。
  // ---------------------------------------------------------------------
  await page.setViewportSize({ width: 1280, height: 900 });
  const arrivalPdf = '矩阵联动资料.pdf';
  await page.goto(`${origin}${projectUrl}/sources`);
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await page.locator('#source-import-input').setInputFiles([
    {
      name: arrivalPdf,
      mimeType: 'application/pdf',
      buffer: buildPdf(['Arrival Marker']),
    },
  ]);
  const arrivalSourceRow = page
    .locator('.source-row')
    .filter({ has: page.getByText(arrivalPdf, { exact: true }) });
  await arrivalSourceRow.waitFor({ timeout: 30000 });
  await arrivalSourceRow.getByRole('button', { name: `阅读《${arrivalPdf}》`, exact: true }).click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText('Arrival Marker', { exact: true }).waitFor();
  await selectPdfText(page, 'Arrival Marker');
  await page
    .getByRole('toolbar', { name: '选中文字操作' })
    .getByRole('button', { name: '高亮黄色', exact: true })
    .click();
  await page.getByRole('status').filter({ hasText: '已添加高亮' }).first().waitFor();
  await closeReader(page);
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  const arrivalSourceId = await arrivalSourceRow.getAttribute('data-source-id');
  assert.ok(arrivalSourceId);

  // 真实三级章节：折叠祖先的展开逻辑必须直接读懂 workspace 行的 snake_case 字段。
  await page.goto(`${origin}${projectUrl}/outline`);
  await page.locator('#outline-page-title').waitFor();
  const arrivalChapterNode = (name) =>
    page
      .locator('.outline-node')
      // 只用节点自己的章节行匹配，避免祖先节点因包含后代标题也被选中。
      .filter({
        has: page
          .locator(':scope > .outline-chapter-row')
          .getByRole('heading', { name, exact: true }),
      })
      .first();
  const arrivalRoot = arrivalChapterNode('第一章 矩阵');
  await arrivalRoot
    .locator(':scope > .outline-chapter-row')
    .getByRole('button', { name: '添加子章节', exact: true })
    .click();
  let arrivalDialog = page.getByRole('dialog', { name: '新建子章节' });
  await arrivalDialog.getByLabel('章节名称').fill('向量空间');
  await arrivalDialog.getByRole('button', { name: '创建', exact: true }).click();
  await arrivalDialog.waitFor({ state: 'hidden' });
  const arrivalMid = arrivalChapterNode('向量空间');
  await arrivalMid.waitFor();
  await arrivalMid
    .locator(':scope > .outline-chapter-row')
    .getByRole('button', { name: '添加子章节', exact: true })
    .click();
  arrivalDialog = page.getByRole('dialog', { name: '新建子章节' });
  await arrivalDialog.getByLabel('章节名称').fill('基与维数');
  await arrivalDialog.getByRole('button', { name: '创建', exact: true }).click();
  await arrivalDialog.waitFor({ state: 'hidden' });
  const arrivalLeaf = arrivalChapterNode('基与维数');
  await arrivalLeaf.waitFor();
  const leafChapterId = await arrivalLeaf.getAttribute('data-chapter-id');
  assert.ok(leafChapterId);

  const searchFor = async (query) => {
    await page.goto(
      `${origin}/search?q=${encodeURIComponent(query)}&project=${encodeURIComponent(projectId)}`,
    );
    await ready();
    await page.waitForFunction(
      (expected) => new URL(location.href).searchParams.get('q') === expected,
      query,
    );
  };
  const backToSearch = async (query, key) => {
    await page.goBack();
    await page.waitForURL(
      (url) => url.pathname === '/search' && url.searchParams.get('q') === query,
    );
    await ready();
    await page.waitForFunction(
      (expected) => document.activeElement?.getAttribute('data-result-key') === expected,
      key,
    );
    assert.equal(await input().inputValue(), query, '浏览器后退恢复搜索词');
    assert.equal(await scopeSelect().inputValue(), projectId, '浏览器后退恢复搜索范围');
  };

  // 8.1 资料与摘录（真实播种）：资料只聚焦行、不打开阅读器；摘录等真实列表。
  await searchFor('矩阵联动');
  await page.waitForFunction(() => document.querySelectorAll('a.search-result-link').length === 2);
  const sourceLink = page.locator('a[data-result-kind="source"]').first();
  const excerptLink = page.locator('a[data-result-kind="excerpt"]').first();
  const sourceFocus = await focusOf(sourceLink);
  const excerptFocus = await focusOf(excerptLink);
  const excerptKey = await excerptLink.getAttribute('data-result-key');
  assert.equal(sourceFocus, `source:${encodeURIComponent(arrivalSourceId)}`);
  assert.match(excerptFocus ?? '', /^excerpt:/);
  const excerptId = decodeURIComponent((excerptFocus ?? '').slice('excerpt:'.length));
  assert.ok(excerptId && excerptKey);

  await excerptLink.click();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/excerpts` &&
      url.searchParams.get('focus') === excerptFocus,
  );
  await expectArrival({ text: '已定位到摘录', field: 'data-excerpt-id', id: excerptId });
  assert.equal(await page.locator('dialog[open]').count(), 0);
  const excerptFocusUrl = page.url();
  await backToSearch('矩阵联动', excerptKey);

  await sourceLink.click();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/sources` &&
      url.searchParams.get('focus') === sourceFocus,
  );
  await expectArrival({ text: '已定位到资料', field: 'data-source-id', id: arrivalSourceId });
  assert.equal(await page.locator('.reading').count(), 0, '定位资料不得自动打开阅读器');
  assert.equal(await page.locator('dialog[open]').count(), 0);

  // 8.2 摘录初始读取失败保留既有错误/重试；成功后继续定位；筛选隐藏后
  //     浏览器后退到带 focus 记录仍清除筛选并定位；刷新/新标签直达同样成立。
  await page.evaluate(() => {
    sessionStorage.setItem('zhiyu:search-smoke-fail-once', 'listProjectAnnotations');
    sessionStorage.setItem('zhiyu:search-smoke-fail-message', '模拟摘录初始读取失败');
  });
  await page.goto(excerptFocusUrl);
  await page.getByRole('heading', { name: '无法读取摘录', exact: true }).waitFor();
  assert.equal(await page.locator('[data-search-arrival="true"]').count(), 0, '读取失败不得假高亮');
  const retryExcerpt = page
    .locator('.excerpts-panel')
    .getByRole('button', { name: '重试', exact: true });
  await retryExcerpt.click();
  await expectArrival({ text: '已定位到摘录', field: 'data-excerpt-id', id: excerptId });

  await page.locator('#excerpts-search').fill('绝不匹配的筛选词');
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 0);
  await page.evaluate(() =>
    window.history.pushState(
      { ...window.history.state, smokeDuplicate: true },
      '',
      window.location.href,
    ),
  );
  await page.goBack();
  await expectArrival({ text: '已定位到摘录', field: 'data-excerpt-id', id: excerptId });
  assert.equal(await page.locator('#excerpts-search').inputValue(), '', '抵达摘录会清除隐藏目标的筛选');

  await page.reload();
  await expectArrival({ text: '已定位到摘录', field: 'data-excerpt-id', id: excerptId });
  // 同一浏览器上下文同时打开两个项目标签会撞上既有 OPFS 单写句柄限制；这里模拟
  // 用户复制地址后在新标签打开：当前标签先离开项目释放句柄，新标签用原地址直达。
  const excerptHandoffUrl = page.url();
  await page.goto('about:blank');
  await page.waitForTimeout(150);
  const excerptTab = await context.newPage();
  excerptTab.on('pageerror', (error) => errors.push(error.message));
  excerptTab.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await excerptTab.goto(excerptHandoffUrl);
  await excerptTab.waitForFunction(
    (id) => {
      const node = document.activeElement;
      return node instanceof HTMLElement &&
        node.getAttribute('data-excerpt-id') === id &&
        node.getAttribute('data-search-arrival') === 'true';
    },
    excerptId,
  );
  await excerptTab.close();

  // 8.3 卡片：真实行焦点/静态高亮/在视口内，不打开编辑弹窗；刷新、新标签、
  //     复制地址直达均成立；后退回搜索恢复 query/scope/结果焦点，再前进仍定位。
  await searchFor('正交矩阵');
  await page.waitForFunction(() => document.querySelectorAll('a.search-result-link').length === 1);
  const cardLink = page.locator('a[data-result-kind="card"]').first();
  const cardKey = await cardLink.getAttribute('data-result-key');
  const cardFocus = await focusOf(cardLink);
  assert.ok(cardKey && cardFocus);
  const cardId = decodeURIComponent(cardFocus.slice('card:'.length));
  await cardLink.click();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/cards` && url.searchParams.get('focus') === cardFocus,
  );
  await expectArrival({ text: '已定位到卡片', field: 'data-card-id', id: cardId });
  await captureArrival('card-desktop');
  assert.equal(await page.locator('dialog[open]').count(), 0, '定位卡片不得打开编辑弹窗');
  assert.equal(
    await page.locator('dialog').filter({ hasText: '编辑卡片' }).count(),
    0,
  );
  const cardFocusUrl = page.url();
  assert.equal(new URL(cardFocusUrl).searchParams.get('focus'), cardFocus);

  await page.reload();
  await expectArrival({ text: '已定位到卡片', field: 'data-card-id', id: cardId });
  const cardHandoffUrl = page.url();
  await page.goto('about:blank');
  await page.waitForTimeout(150);
  const cardTab = await context.newPage();
  cardTab.on('pageerror', (error) => errors.push(error.message));
  cardTab.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await cardTab.goto(cardHandoffUrl);
  await cardTab.waitForFunction(
    (id) => {
      const node = document.activeElement;
      return node instanceof HTMLElement &&
        node.getAttribute('data-card-id') === id &&
        node.getAttribute('data-search-arrival') === 'true';
    },
    cardId,
  );
  assert.equal(new URL(cardTab.url()).searchParams.get('focus'), cardFocus);
  assert.equal(await cardTab.locator('dialog[open]').count(), 0);
  await cardTab.close();

  await page.goBack();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/cards` && url.searchParams.get('focus') === cardFocus,
  );
  await expectArrival({ text: '已定位到卡片', field: 'data-card-id', id: cardId });
  await page.goBack();
  await page.waitForURL(
    (url) => url.pathname === '/search' && url.searchParams.get('q') === '正交矩阵',
  );
  await ready();
  await page.waitForFunction(
    (expected) => document.activeElement?.getAttribute('data-result-key') === expected,
    cardKey,
  );
  assert.equal(await input().inputValue(), '正交矩阵', '后退回搜索恢复原查询');
  assert.equal(await scopeSelect().inputValue(), projectId, '后退回搜索恢复项目范围');
  await page.goForward();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/cards` && url.searchParams.get('focus') === cardFocus,
  );
  await expectArrival({ text: '已定位到卡片', field: 'data-card-id', id: cardId });

  // 8.4 牌组、测验：只聚焦对象卡/文章，不进入作答或弹窗。
  await searchFor('矩阵牌组');
  const deckLink = page.locator('a[data-result-kind="deck"]').first();
  const deckKey = await deckLink.getAttribute('data-result-key');
  const deckFocus = await focusOf(deckLink);
  assert.ok(deckKey && deckFocus);
  const deckId = decodeURIComponent(deckFocus.slice('deck:'.length));
  await deckLink.click();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/cards` && url.searchParams.get('focus') === deckFocus,
  );
  await expectArrival({ text: '已定位到牌组', field: 'data-deck-id', id: deckId });
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await backToSearch('矩阵牌组', deckKey);

  await searchFor('矩阵期中自测');
  const quizLink = page.locator('a[data-result-kind="quiz"]').first();
  const quizKey = await quizLink.getAttribute('data-result-key');
  const quizFocus = await focusOf(quizLink);
  assert.ok(quizKey && quizFocus);
  const quizId = decodeURIComponent(quizFocus.slice('quiz:'.length));
  await quizLink.click();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/quizzes` && url.searchParams.get('focus') === quizFocus,
  );
  await expectArrival({ text: '已定位到测验', field: 'data-quiz-id', id: quizId });
  assert.equal(await page.locator('.quiz-focus-shell').count(), 0, '定位测验不得进入作答会话');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await backToSearch('矩阵期中自测', quizKey);

  // 8.5 题目：自动展开所属测验的「管理题目」，聚焦真实题目行，不进入作答/编辑删除。
  await searchFor('方阵可逆的充分条件');
  const questionLink = page.locator('a[data-result-kind="question"]').first();
  const questionKey = await questionLink.getAttribute('data-result-key');
  const questionFocus = await focusOf(questionLink);
  assert.ok(questionKey && questionFocus && questionFocus.startsWith('question:'));
  const questionParts = questionFocus.split(':');
  assert.equal(questionParts.length, 3);
  const questionQuizId = decodeURIComponent(questionParts[1]);
  const questionId = decodeURIComponent(questionParts[2]);
  await questionLink.click();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/quizzes` && url.searchParams.get('focus') === questionFocus,
  );
  await expectArrival({ text: '已定位到题目', field: 'data-question-id', id: questionId });
  assert.equal(
    await page.evaluate(
      (id) => document.querySelector(`details[data-quiz-manage="${CSS.escape(id)}"]`)?.open,
      questionQuizId,
    ),
    true,
    '所属测验的「管理题目」details 必须自动展开',
  );
  assert.equal(await page.locator('.quiz-focus-shell').count(), 0, '定位题目不得进入作答会话');
  assert.equal(await page.locator('#quiz-focus-title').count(), 0);
  assert.equal(await page.locator('dialog[open]').count(), 0, '不得自动进入题目编辑/删除弹窗');

  // 与 quiz:start 返回焦点兼容：从抵达后的列表开始作答，再返回时恢复「开始作答」按钮，
  // 不让旧 focus 地址重新把焦点抢回题目行。
  const startQuizButton = page.locator(
    `article[data-quiz-id="${questionQuizId}"] [data-focus-key="quiz:start:${questionQuizId}"]`,
  );
  await startQuizButton.waitFor();
  await startQuizButton.click();
  await page.waitForURL(
    (url) => url.pathname === `${projectUrl}/quizzes/${encodeURIComponent(questionQuizId)}`,
  );
  await page.locator('.quiz-focus-shell').waitFor();
  await page.getByRole('button', { name: '返回测验', exact: true }).click();
  await page.waitForURL((url) => url.pathname === `${projectUrl}/quizzes`);
  await page.waitForFunction(
    (expected) => document.activeElement?.getAttribute('data-focus-key') === expected,
    `quiz:start:${questionQuizId}`,
  );
  assert.equal(await page.locator('li[data-question-id]:focus').count(), 0);
  assert.equal(
    await page.locator('[data-search-arrival="true"]').count(),
    0,
    '返回入口恢复后不残留抵达高亮',
  );
  await backToSearch('方阵可逆的充分条件', questionKey);

  // 8.6 折叠的祖先章节：先折叠并确认目标不可见，再回到/前进到带 focus 的访问记录，
  //     必须真的展开祖先、聚焦真实行且静态高亮。随后验证折叠章节下的任务点。
  await searchFor('基与维数');
  const chapterLink = page.locator('a[data-result-kind="chapter"]').first();
  const chapterKey = await chapterLink.getAttribute('data-result-key');
  const chapterFocus = await focusOf(chapterLink);
  assert.ok(chapterKey && chapterFocus);
  await chapterLink.click();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/outline` &&
      url.searchParams.get('focus') === chapterFocus,
  );
  await expectArrival({ text: '已定位到章节', field: 'data-chapter-id', id: leafChapterId });
  await captureArrival('chapter-expanded-desktop');
  const chapterFocusUrl = page.url();

  await page.getByRole('button', { name: '收起章节「向量空间」', exact: true }).click();
  await page.getByRole('button', { name: '展开章节「向量空间」', exact: true }).waitFor();
  await page.getByRole('button', { name: '收起章节「第一章 矩阵」', exact: true }).click();
  await page.getByRole('button', { name: '展开章节「第一章 矩阵」', exact: true }).waitFor();
  assert.equal(
    await arrivalLeaf.evaluate(
      (node) => node.getClientRects().length === 0 || node.closest('[inert]') !== null,
    ),
    true,
    '折叠后目标章节应不在可见区域',
  );
  await page.evaluate(() =>
    window.history.pushState(
      { ...window.history.state, smokeDuplicate: true },
      '',
      window.location.href,
    ),
  );
  await page.goBack();
  await expectArrival({ text: '已定位到章节', field: 'data-chapter-id', id: leafChapterId });
  for (const name of ['第一章 矩阵', '向量空间']) {
    assert.equal(
      await page.getByRole('button', { name: `收起章节「${name}」`, exact: true }).count(),
      1,
      `抵达章节后应自动展开折叠祖先「${name}」`,
    );
  }

  const taskRow = page
    .locator('.outline-task')
    .filter({ has: page.getByRole('heading', { name: '矩阵牌组', exact: true }) })
    .first();
  const taskId = await taskRow.getAttribute('data-task-id');
  assert.ok(taskId);
  const taskFocus = `task:${encodeURIComponent(taskId)}`;
  const taskFocusUrl = `${origin}${projectUrl}/outline?focus=${encodeURIComponent(taskFocus)}`;
  await page.evaluate(
    (url) => window.history.pushState({ ...window.history.state }, '', url),
    taskFocusUrl,
  );
  await page.goBack();
  await expectArrival({ text: '已定位到章节', field: 'data-chapter-id', id: leafChapterId });
  await page.getByRole('button', { name: '收起章节「第一章 矩阵」', exact: true }).click();
  await page.getByRole('button', { name: '展开章节「第一章 矩阵」', exact: true }).waitFor();
  assert.equal(
    await taskRow.evaluate(
      (node) => node.closest('[inert]') !== null || node.getClientRects().length === 0,
    ),
    true,
    '折叠后任务行应不可见',
  );
  await page.goForward();
  await page.waitForURL(
    (url) =>
      url.pathname === `${projectUrl}/outline` && url.searchParams.get('focus') === taskFocus,
  );
  await expectArrival({ text: '已定位到任务点', field: 'data-task-id', id: taskId });
  assert.equal(
    await page.getByRole('button', { name: '收起章节「第一章 矩阵」', exact: true }).count(),
    1,
    '前进到带 focus 的任务地址应展开其所属章节',
  );

  // 8.7 目标不存在/已删除：不出现假高亮，焦点落对应页面标题并播报缺失。
  await page.goto(
    `${origin}${projectUrl}/cards?focus=${encodeURIComponent('card:missing-card-id')}`,
  );
  await liveMessage('未找到这条卡片，可能已被删除或修改，已回到页面标题。');
  await page.waitForFunction(() => document.activeElement?.id === 'cards-page-title');
  assert.equal(await page.locator('[data-search-arrival="true"]').count(), 0);
  assert.equal(await page.locator('dialog[open]').count(), 0);

  await page.goto(
    `${origin}${projectUrl}/excerpts?focus=${encodeURIComponent('excerpt:missing-excerpt-id')}`,
  );
  await liveMessage('未找到这条摘录，可能已被删除或修改，已回到页面标题。');
  await page.waitForFunction(() => document.activeElement?.id === 'excerpts-page-title');
  assert.equal(await page.locator('[data-search-arrival="true"]').count(), 0);

  // 8.8 非法/不匹配 focus 视作无抵达，普通页面照常打开且不抢标题焦点；项目结果仍走普通路径。
  await page.goto(
    `${origin}${projectUrl}/cards?focus=${encodeURIComponent('source:' + arrivalSourceId)}`,
  );
  await page.getByRole('heading', { name: '按牌组整理，再专注复习', exact: true }).waitFor();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('[data-search-arrival="true"]').count(), 0);
  assert.equal(
    await page.evaluate(() =>
      [...document.querySelectorAll('[role="status"], [aria-live]')].some((node) =>
        /已定位到|未找到这条/.test(node.textContent ?? ''),
      ),
    ),
    false,
  );
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'cards-page-title');

  await searchFor('线性代数复习');
  const projectLink = page.locator('a[data-result-kind="project"]').first();
  await projectLink.waitFor();
  assert.equal(await projectLink.getAttribute('href'), projectUrl);
  assert.equal(await projectLink.locator('.search-result-arrival').count(), 0);
  assert.equal(await projectLink.locator('.sr-only').innerText(), '打开项目');

  // 8.9 抵达后的静态高亮矩阵：390/1440 × 两风格 × 明暗 × 标准/减弱均可见、
  //     不依赖动效、无横向溢出、无弹窗；390 的 200% 文本保持无横向溢出。
  const arrivalCombos = [];
  for (const width of [390, 1440]) {
    for (const style of ['md3', 'winui']) {
      for (const theme of ['light', 'dark']) {
        for (const motion of ['standard', 'reduced']) {
          arrivalCombos.push({ width, height: width === 390 ? 844 : 900, style, theme, motion });
        }
      }
    }
  }
  for (const combo of arrivalCombos) {
    await page.setViewportSize({ width: combo.width, height: combo.height });
    await page.evaluate(
      ({ value }) => localStorage.setItem('zhiyu:appearance', value),
      { value: appearance(combo.style, combo.theme, combo.motion) },
    );
    await page.goto(cardFocusUrl);
    await page.waitForFunction(
      (id) => {
        const node = document.activeElement;
        return node instanceof HTMLElement &&
          node.getAttribute('data-card-id') === id &&
          node.getAttribute('data-search-arrival') === 'true';
      },
      cardId,
    );
    const state = await page.evaluate(() => {
      const html = document.documentElement;
      const target = document.querySelector('[data-search-arrival="true"]');
      const rect = target?.getBoundingClientRect();
      const visual =
        target?.querySelector(
          ':scope > .outline-chapter-row, :scope > .cards-deck-header, :scope > .quiz-card-header, :scope > .excerpts-card',
        ) ?? target;
      const identityRect = visual?.getBoundingClientRect();
      const css = visual ? getComputedStyle(visual) : null;
      const probe = document.createElement('span');
      probe.style.cssText =
        'position:absolute;visibility:hidden;color:var(--color-accent);background-color:var(--color-accent-soft);';
      document.body.appendChild(probe);
      const probeCss = getComputedStyle(probe);
      const expectedAccent = probeCss.color;
      const expectedSoft = probeCss.backgroundColor;
      probe.remove();
      return {
        motion: html.dataset.motion,
        style: html.dataset.style,
        theme: html.dataset.theme,
        overflow: html.scrollWidth - window.innerWidth,
        focused: document.activeElement === target,
        highlightCount: document.querySelectorAll('[data-search-arrival="true"]').length,
        inViewport: Boolean(
          rect &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.top < window.innerHeight + 1 &&
            rect.bottom > -1 &&
            rect.left < window.innerWidth + 1 &&
            rect.right > -1,
        ),
        identityVisible: Boolean(
          identityRect &&
            identityRect.width > 0 &&
            identityRect.height > 0 &&
            identityRect.top >= -1 &&
            identityRect.top < window.innerHeight &&
            identityRect.bottom > 0,
        ),
        outline: css?.outlineStyle,
        outlineWidth: css?.outlineWidth,
        outlineColor: css?.outlineColor,
        bg: css?.backgroundColor,
        expectedAccent,
        expectedSoft,
        dialogCount: document.querySelectorAll('dialog[open]').length,
      };
    });
    const label = `arrival-${combo.width}-${combo.style}-${combo.theme}-${combo.motion}`;
    assert.equal(state.motion, combo.motion, `${label} 动效令牌`);
    assert.equal(state.style, combo.style, `${label} 风格令牌`);
    assert.equal(state.theme, combo.theme, `${label} 主题令牌`);
    assert.ok(state.overflow <= 1, `${label} 横向溢出 ${state.overflow}`);
    assert.equal(state.focused, true, `${label} 焦点必须在目标行`);
    assert.equal(state.highlightCount, 1, `${label} 仅一个目标高亮`);
    assert.equal(state.inViewport, true, `${label} 目标应在视口内`);
    assert.equal(state.identityVisible, true, `${label} 目标的标题/首行应可见`);
    assert.equal(state.outline, 'solid', `${label} 静态描边应可见`);
    assert.equal(state.outlineWidth, '2px', `${label} 描边宽度`);
    assert.equal(state.outlineColor, state.expectedAccent, `${label} 描边行动色令牌`);
    assert.equal(state.bg, state.expectedSoft, `${label} 浅底令牌`);
    assert.equal(state.dialogCount, 0, `${label} 不得打开编辑弹窗`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    ({ value }) => localStorage.setItem('zhiyu:appearance', value),
    { value: appearance('md3', 'light', 'reduced') },
  );
  // 真实地在 200% 文本环境下加载并抵达：放大令牌须在条目定位前就生效，
  // 而不是定位完成后再改字号（后者只会让旧滚动位置过期）。
  const zoomFlag = 'zhiyu:search-smoke-zoom';
  await page.evaluate((flag) => sessionStorage.setItem(flag, '1'), zoomFlag);
  await page.addInitScript((flag) => {
    const install = () => {
      if (sessionStorage.getItem(flag) !== '1') return;
      const style = document.createElement('style');
      style.dataset.smokeZoom = '1';
      style.textContent =
        ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
      document.head.appendChild(style);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', install, { once: true });
    } else {
      install();
    }
  }, zoomFlag);
  await page.goto(cardFocusUrl);
  await page.waitForFunction(
    (id) => {
      const node = document.activeElement;
      return (
        node instanceof HTMLElement &&
        node.getAttribute('data-card-id') === id &&
        node.getAttribute('data-search-arrival') === 'true' &&
        Boolean(document.querySelector('style[data-smoke-zoom="1"]'))
      );
    },
    cardId,
  );
  await page.waitForTimeout(80);
  const arrivalZoom = await page.evaluate(() => {
    const target = document.querySelector('[data-search-arrival="true"]');
    const rect = target?.getBoundingClientRect();
    const widthFits = Boolean(
      rect && rect.width > 0 && rect.left >= -1 && rect.right <= window.innerWidth + 1,
    );
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      focused: document.activeElement === target,
      highlightCount: document.querySelectorAll('[data-search-arrival="true"]').length,
      geometry: rect
        ? {
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            height: Math.round(rect.height),
            viewportHeight: window.innerHeight,
          }
        : null,
      fullyInViewport: Boolean(
        rect &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.top >= -1 &&
          rect.bottom <= window.innerHeight + 1 &&
          widthFits,
      ),
      // 200% 文本下行本身可能高于视口；此时仍须从目标起始边可见、横向
      // 不溢出，并且不为“居中”把开头滚出屏幕。
      leadingAligned: Boolean(
        rect && rect.height > 0 && widthFits && rect.top >= -1 && rect.top < window.innerHeight * 0.5,
      ),
    };
  });
  assert.ok(arrivalZoom.overflow <= 1, `抵达页 200% 文本横向溢出 ${arrivalZoom.overflow}`);
  assert.equal(arrivalZoom.focused, true, '200% 文本下抵达目标仍保持焦点');
  assert.equal(arrivalZoom.highlightCount, 1);
  assert.ok(
    arrivalZoom.fullyInViewport || arrivalZoom.leadingAligned,
    `200% 文本下抵达目标应完整可见，或高行从起始边对齐可见：${JSON.stringify(arrivalZoom.geometry)}`,
  );
  await page.evaluate((flag) => sessionStorage.setItem(flag, '0'), zoomFlag);

  // 容器型目标：短视口里牌组卡必然高于 72% 视口。定位必须对齐牌组头部，
  // 不能把整卡居中导致标题、徽标与顶部强调滚到屏幕外。
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto(`${origin}${projectUrl}/cards?focus=${encodeURIComponent(deckFocus)}`);
  const tallDeckArrival = await expectArrival({
    text: '已定位到牌组',
    field: 'data-deck-id',
    id: deckId,
  });
  const deckHeadingVisible = await page.evaluate((id) => {
    const heading = document.querySelector(`#cards-deck-${CSS.escape(id)}`);
    const deck = document.querySelector(`[data-deck-id="${CSS.escape(id)}"]`);
    if (!(heading instanceof HTMLElement) || !(deck instanceof HTMLElement)) {
      return { visible: false, tall: false };
    }
    const rect = heading.getBoundingClientRect();
    return {
      visible: rect.height > 0 && rect.top >= -1 && rect.bottom <= window.innerHeight + 1,
      tall: deck.getBoundingClientRect().height > window.innerHeight * 0.72,
    };
  }, deckId);
  assert.equal(deckHeadingVisible.tall, true, '几何前置：短视口下牌组容器须高于 72% 视口');
  assert.equal(deckHeadingVisible.visible, true, '长牌组抵达时牌组名称应完整位于视口内');
  assert.ok(tallDeckArrival.deckId === deckId);
  await captureArrival('tall-deck-390x420');

  assert.deepEqual(errors, [], `页面不应抛出未捕获异常：${errors.join(' | ')}`);
  assert.deepEqual(consoleErrors, [], `页面不应输出控制台错误：${consoleErrors.join(' | ')}`);
  await context.close();
  console.log('search-smoke: 通过（空库失败重试与错误脱敏、根低权重入口、真实项目/章节/牌组/卡片/测验/题目与三类 test-seam 渲染、即时内存过滤与 IME、换行 URL 一致、分组上限真实计数、键盘/范围/刷新、结果页与返回恢复；八类目标抵达、卡内目录折叠展开、题目 details 展开、真实 PDF 摘录/失败重试/清筛选、缺失回退、刷新/新标签/复制地址、后退/前进、390/1440 全外观矩阵与 200% 文本静态高亮）');
} catch (error) {
  failure = error;
  console.error(error);
} finally {
  await browser.close();
}
if (failure) process.exitCode = 1;
