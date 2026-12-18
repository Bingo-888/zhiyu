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
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const ready = () => page.locator('.search-page[data-search-state="ready"]').waitFor();
  const input = () => page.getByLabel('搜索关键词', { exact: true });
  const scopeSelect = () => page.getByLabel('查找范围', { exact: true });
  const summary = () => page.locator('[data-search-summary]');
  const group = (id) => page.locator(`[data-search-group="${id}"]`);
  const resultLinks = () => page.locator('a.search-result-link');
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
  assert.equal((await group('catalog').locator('a.search-result-link').nth(0).getAttribute('href')), `${projectUrl}/outline`);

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
  assert.equal((await group('cards').locator('a.search-result-link').first().getAttribute('href')), `${projectUrl}/cards`);
  assert.equal(await group('cards').locator('a.search-result-link').first().getAttribute('data-result-destination'), 'cards');

  assert.match(await group('quizzes').innerText(), /测验与题目\s*3 条/);
  assert.equal(await group('quizzes').locator('a.search-result-link').count(), 3);
  const quizItems = group('quizzes').locator('a.search-result-link');
  assert.equal(await quizItems.nth(0).getAttribute('data-result-kind'), 'quiz');
  assert.equal(await quizItems.nth(0).locator('time').count(), 0, '测验不显示被作答污染的更新时间');
  assert.equal(await quizItems.nth(0).getAttribute('href'), `${projectUrl}/quizzes`);
  assert.equal(await quizItems.nth(1).getAttribute('data-result-kind'), 'question');
  assert.ok((await quizItems.nth(1).locator('time').count()) === 1, '题目显示自己的真实更新时间');
  assert.equal(await quizItems.nth(1).getAttribute('data-result-destination'), 'quizzes', '题目进测验列表，不进作答会话');
  assert.equal(await quizItems.nth(1).getAttribute('href'), `${projectUrl}/quizzes`);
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
  assert.equal(await group('sources').locator('a.search-result-link').getAttribute('href'), `${projectUrl}/sources`);
  assert.match(await group('excerpts').innerText(), /摘录 · 高亮/);
  assert.match(await group('excerpts').innerText(), /矩阵是线性映射的语言/);
  assert.match(await group('excerpts').innerText(), /《矩阵分析讲义》/);
  assert.match(await group('excerpts').innerText(), /第 12 页/);
  assert.equal(await group('excerpts').locator('a.search-result-link').getAttribute('href'), `${projectUrl}/excerpts`);
  assert.equal(await page.locator('mark').count(), 0);
  for (const kind of ['task', 'card', 'question', 'source', 'excerpt']) {
    assert.ok(await page.locator(`[data-result-kind="${kind}"]`).count() >= 1, `应有真实 ${kind} 渲染`);
  }
  for (const linkText of await resultLinks().allInnerTexts()) {
    assert.equal(/已定位到.+(卡|题|摘录)/.test(linkText), false, '只承诺打开所属页面，不假称条目级定位');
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

  assert.deepEqual(errors, [], `页面不应抛出未捕获异常：${errors.join(' | ')}`);
  await context.close();
  console.log('search-smoke: 通过（空库失败重试与错误脱敏、根低权重入口、真实项目/章节/牌组/卡片/测验/题目与三类 test-seam 渲染、即时内存过滤与 IME、换行 URL 一致、分组上限真实计数、键盘/范围/刷新、结果页与返回恢复、390/1280 全外观与 200% 文本静态排版）');
} catch (error) {
  failure = error;
  console.error(error);
} finally {
  await browser.close();
}
if (failure) process.exitCode = 1;
