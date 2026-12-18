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
    failMessage: '模拟保存失败',
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage);
      }
      return undefined;
    },
  };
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

const NOTE_TEXT =
  '连续描述的是趋近过程：函数在该点可以没有定义，但只要趋近方式确定，函数值就会稳定地靠近同一个数。' +
  '读笔记时要区分趋近与到达，极限关心的是邻近点的变化趋势。'.repeat(8);
const FIRST_FRONT = '函数极限的直观含义是什么？';
const FIRST_BACK = '对任意 ε>0，存在 δ>0，使得当 0<|x−a|<δ 时，|f(x)−L|<ε。';
const DECK = '核心牌组';
const PDF = '高等数学.pdf';

let failure;
try {
  const viewportWidth = Number(process.env.ZHIYU_SMOKE_WIDTH) || 1280;
  const viewportHeight =
    Number(process.env.ZHIYU_SMOKE_HEIGHT) || (viewportWidth <= 480 ? 844 : 900);
  const context = await browser.newContext({
    viewport: { width: viewportWidth, height: viewportHeight },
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
  const rows = () => page.locator('li[data-excerpt-id]');
  const progress = (value, total = 3) =>
    page.waitForFunction(
      ({ value, total }) => {
        const text = document.querySelector('.reader-progress-meta output')?.textContent || '';
        return new RegExp(`(^|\\D)${value}\\s*\\/\\s*${total}(\\D|$)`).test(text);
      },
      { value, total },
    );
  const excerptRow = (id) => page.locator(`li[data-excerpt-id="${id}"]`);
  const linked = (id, expected = true) =>
    page.waitForFunction(
      ({ id, expected }) =>
        document.querySelector(`li[data-excerpt-id="${id}"]`)?.getAttribute('data-linked') ===
        String(expected),
      { id, expected },
    );

  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await button('新建项目').first().click();
  const projectDialog = page.getByRole('dialog', { name: '新建项目' });
  await projectDialog.getByLabel('项目名称').fill('摘录本验收');
  await projectDialog.getByRole('button', { name: '创建', exact: true }).click();
  await projectDialog.waitFor({ state: 'hidden' });
  await button('摘录本验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);

  // One real deck, then a real PDF imported through the source picker.
  await tab('目录').click();
  await button('新建章节').click();
  const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
  await chapterDialog.getByLabel('章节名称').fill('第一章 极限');
  await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
  await chapterDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('dialog[open]') === null);
  await page.getByRole('heading', { name: '第一章 极限', exact: true }).waitFor();
  const chapterNode = page
    .locator('.outline-node[data-depth="1"]')
    .filter({ has: page.getByRole('heading', { name: '第一章 极限', exact: true }) })
    .first();
  await chapterNode
    .locator(':scope > .outline-chapter-row')
    .getByRole('button', { name: '添加任务点', exact: true })
    .click();
  const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
  await taskDialog.getByRole('radio', { name: /牌组任务点/ }).check();
  await taskDialog.getByLabel('牌组名称').fill(DECK);
  await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
  await taskDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('dialog[open]') === null);
  await page.getByRole('heading', { name: DECK, exact: true }).waitFor();

  // Empty notebook -> More shows the fourth real entry with 0 -> guide to sources.
  await tab('更多').click();
  const excerptEntry = page.locator('[data-entry="excerpts"]');
  await excerptEntry.waitFor();
  const moreExcerptsCard = page
    .locator('.more-entry-card')
    .filter({ has: page.locator('#more-excerpts-title') });
  assert.match(await moreExcerptsCard.innerText(), /摘录本[\s\S]*0 条/);
  assert.equal(await excerptEntry.innerText(), '去收集摘录');
  await excerptEntry.click();
  await page.waitForURL(new RegExp(`/project/${projectId}/excerpts$`));
  await page.locator('#excerpts-page-title').waitFor();
  await page.getByRole('heading', { name: '摘录本还是空的', exact: true }).waitFor();
  await button('去资料页阅读或导入').click();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  assert.match(page.url(), /\/sources$/);

  await page.locator('#source-import-input').setInputFiles([
    {
      name: PDF,
      mimeType: 'application/pdf',
      buffer: buildPdf([
        'Alpha Limit Page One',
        'Beta Continuous Page Two',
        'Gamma Final Page Three',
      ]),
    },
  ]);
  const sourceRow = page.locator('.source-row').filter({ has: page.getByText(PDF, { exact: true }) });
  await sourceRow.waitFor({ timeout: 30000 });

  // Produce both kinds of real annotations through the reader selection UI.
  // Highlight on page 1, note on page 2, then return to page 1 before closing.
  await sourceRow.getByRole('button', { name: `阅读《${PDF}》`, exact: true }).click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText('Alpha Limit Page One', { exact: true }).waitFor();
  await selectPdfText(page, 'Alpha Limit Page One');
  const selectionMenu = page.getByRole('toolbar', { name: '选中文字操作' });
  await selectionMenu.getByRole('button', { name: '高亮黄色', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '已添加高亮' }).first().waitFor();
  // Desktop closes the selection menu after save; the narrow sheet can stay open to allow another color.
  if (viewportWidth <= 480) {
    // The shared narrow reader intentionally keeps its color sheet open for
    // quick recoloring; drive page turn through the button's DOM action.
    await button('下一页').evaluate((node) => node.click());
  } else {
    await selectionMenu.waitFor({ state: 'hidden' });
    await ensureChrome(page);
    await button('下一页').click();
  }
  await progress(2);
  await selectPdfText(page, 'Beta Continuous Page Two');
  await selectionMenu.getByRole('button', { name: '添加笔记', exact: true }).click();
  const noteDialog = page.getByRole('dialog', { name: '编辑笔记', exact: true });
  await noteDialog.waitFor();
  await noteDialog.getByLabel('笔记内容', { exact: true }).fill(NOTE_TEXT);
  await noteDialog.getByRole('button', { name: '保存', exact: true }).click();
  await noteDialog.waitFor({ state: 'hidden' });
  await page.getByRole('status').filter({ hasText: '已保存笔记' }).first().waitFor();
  if (viewportWidth <= 480) {
    await button('上一页').evaluate((node) => node.click());
  } else {
    await selectionMenu.waitFor({ state: 'hidden' });
    await ensureChrome(page);
    await button('上一页').click();
  }
  await progress(1);
  await closeReader(page);

  // More summary reflects the real count; the notebook lists both records, newest first.
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await tab('更多').click();
  await moreExcerptsCard.waitFor();
  assert.match(await moreExcerptsCard.innerText(), /2 条/);
  assert.equal(await excerptEntry.innerText(), '查看摘录');
  await excerptEntry.click();
  await page.waitForURL(new RegExp(`/project/${projectId}/excerpts$`));
  await page.locator('#excerpts-page-title').waitFor();
  await rows().first().waitFor();
  assert.equal(await rows().count(), 2);
  const noteRow = page.locator('li[data-excerpt-id][data-kind="note"]');
  const highlightRow = page.locator('li[data-excerpt-id][data-kind="highlight"]');
  assert.equal(await noteRow.count(), 1);
  assert.equal(await highlightRow.count(), 1);
  const noteId = await noteRow.getAttribute('data-excerpt-id');
  const highlightId = await highlightRow.getAttribute('data-excerpt-id');
  assert.ok(noteId && highlightId && noteId !== highlightId);
  assert.equal(await rows().first().getAttribute('data-excerpt-id'), noteId, '后保存的笔记排在最前');
  assert.match(await noteRow.innerText(), /Beta Continuous Page Two/);
  assert.match(await noteRow.innerText(), /第 2 页/);
  assert.match(await highlightRow.innerText(), /Alpha Limit Page One/);
  assert.match(await highlightRow.innerText(), /第 1 页/);
  assert.equal(await page.locator('.excerpts-summary').innerText().then((text) => /摘录总数\s*2\s*条/.test(text)), true);
  assert.equal(await page.getByRole('tab', { name: '摘录', exact: true }).count(), 0, '摘录不是第四顶层页签');
  assert.equal(await page.getByRole('tab', { name: '更多', exact: true }).getAttribute('aria-selected'), 'true');

  // Long notes fold without losing data; expansion is real and reversible.
  const toggle = noteRow.getByRole('button', { name: '展开笔记', exact: true });
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.ok((await noteRow.locator('.excerpts-note-text').innerText()).length < NOTE_TEXT.length);
  await toggle.click();
  assert.equal(await noteRow.locator('.excerpts-note-text').innerText(), NOTE_TEXT);
  assert.equal(await noteRow.getByRole('button', { name: '收起笔记', exact: true }).getAttribute('aria-expanded'), 'true');
  await noteRow.getByRole('button', { name: '收起笔记', exact: true }).click();

  // Search looks across quote/note/chapter/source, keeps state through filters and clears back to focus.
  const search = page.getByLabel('搜索摘录', { exact: true });
  await search.fill('趋近过程');
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 1);
  assert.equal(await rows().first().getAttribute('data-excerpt-id'), noteId);
  assert.match(await page.locator('.excerpts-result-count').innerText(), /找到 1 条摘录（共 2 条）/);
  await button('清除搜索和筛选').first().click();
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 2);
  assert.equal(await search.inputValue(), '');
  await page.waitForFunction(() => document.activeElement?.id === 'excerpts-search');

  const kindFilter = (kind) => page.locator(`[data-kind-filter="${kind}"]`);
  await kindFilter('highlight').click();
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 1);
  assert.equal(await rows().first().getAttribute('data-kind'), 'highlight');
  assert.equal(await kindFilter('highlight').getAttribute('aria-pressed'), 'true');
  await kindFilter('note').click();
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 1);
  assert.equal(await rows().first().getAttribute('data-kind'), 'note');
  await search.fill('不存在的关键词');
  await page.getByRole('heading', { name: '没有符合条件的摘录', exact: true }).waitFor();
  await button('清除搜索和筛选').first().click();
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 2);
  assert.equal(await kindFilter('all').getAttribute('aria-pressed'), 'true');

  const sourceSelect = page.locator('#excerpts-source-filter');
  const sourceLabels = await sourceSelect.locator('option').allInnerTexts();
  assert.equal(sourceLabels.length, 2);
  assert.match(sourceLabels[1], /高等数学\.pdf（2 条）/);
  await sourceSelect.selectOption({ index: 1 });
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 2);
  await sourceSelect.selectOption('all');

  // Conversion dialog: prefilled note as back, empty front, default editable basis, single deck preselected.
  await noteRow.getByRole('button', { name: '转为卡片', exact: true }).click();
  const convert = page.getByRole('dialog', { name: '转为抽认卡', exact: true });
  await convert.waitFor();
  // 长笔记预填背面时，标题与主操作仍须在桌面首屏可见，只有中间内容滚动。
  const dialogFrame = await convert.evaluate((node) => {
    const title = node.querySelector('.ui-dialog-title')?.getBoundingClientRect();
    const submit = [...node.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === '加入牌组')
      ?.getBoundingClientRect();
    const body = node.querySelector('.ui-dialog-body');
    return {
      titleVisible: Boolean(title && title.top >= 0 && title.bottom <= window.innerHeight),
      submitVisible: Boolean(submit && submit.top >= 0 && submit.bottom <= window.innerHeight),
      bodyScrollable: Boolean(body && body.scrollHeight > body.clientHeight),
    };
  });
  assert.equal(dialogFrame.titleVisible, true, '长笔记制卡时标题仍可见');
  assert.equal(dialogFrame.submitVisible, true, '长笔记制卡时主操作仍在视口内');
  assert.equal(dialogFrame.bodyScrollable, true, '长笔记制卡中间内容独立滚动而非把操作栏推出视口');
  const front = convert.getByLabel('正面', { exact: true });
  const back = convert.getByLabel('背面', { exact: true });
  const basis = convert.getByLabel('依据', { exact: true });
  const deckSelect = convert.getByLabel('目标牌组', { exact: true });
  assert.equal(await front.inputValue(), '');
  assert.equal(await back.inputValue(), NOTE_TEXT);
  assert.equal(await basis.inputValue(), `《${PDF}》 · 第 2 页`);
  assert.equal(await deckSelect.inputValue().then((value) => value.length > 0), true);
  assert.equal(await deckSelect.locator('option:checked').innerText(), DECK);
  await convert.getByRole('button', { name: '加入牌组', exact: true }).click();
  await convert.getByText('请把正面改写成问题或提示', { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'excerpts-convert-front');
  assert.equal(await convert.isVisible(), true);

  await front.fill('Beta Continuous Page Two');
  await convert.getByRole('button', { name: '加入牌组', exact: true }).click();
  await convert.getByText('请把正面改写成问题或提示，不要直接使用原文', { exact: true }).waitFor();
  assert.equal(await back.inputValue(), NOTE_TEXT);
  assert.equal(await deckSelect.locator('option:checked').innerText(), DECK);

  await front.fill(FIRST_FRONT);
  await page.evaluate(() => {
    window.__zhiyuRepositoryHooks.failOnce = 'createCardFromAnnotation';
    window.__zhiyuRepositoryHooks.failMessage = '模拟制卡写入失败';
  });
  await convert.getByRole('button', { name: '加入牌组', exact: true }).click();
  await convert.getByRole('alert').filter({ hasText: '模拟制卡写入失败' }).waitFor();
  assert.equal(await convert.isVisible(), true);
  assert.equal(await front.inputValue(), FIRST_FRONT);
  assert.equal(await back.inputValue(), NOTE_TEXT);
  assert.equal(await basis.inputValue(), `《${PDF}》 · 第 2 页`);
  assert.equal(await deckSelect.locator('option:checked').innerText(), DECK);
  assert.equal(await noteRow.getAttribute('data-linked'), 'false', '失败不伪造已转卡');

  await convert.getByRole('button', { name: '加入牌组', exact: true }).click();
  await convert.waitFor({ state: 'hidden' });
  await linked(noteId);
  await noteRow.getByText('已转为卡片', { exact: true }).waitFor();
  assert.match(await noteRow.innerText(), new RegExp(`目标牌组：${DECK}`));
  assert.equal(await noteRow.getByRole('button', { name: '转为卡片', exact: true }).count(), 0);
  await noteRow.getByRole('button', { name: '查看卡片', exact: true }).waitFor();
  await page.waitForFunction(
    (id) => document.activeElement?.getAttribute('data-focus-key') === `excerpt:view:${id}`,
    noteId,
  );
  assert.match(await page.locator('.excerpts-status').innerText(), new RegExp(`已加入牌组「${DECK}」`));
  assert.match(await page.locator('.excerpts-summary').innerText(), /已转为卡片\s*1\s*条/);

  // View the linked card: real card row receives focus, basis visible, no duplicate created.
  await noteRow.getByRole('button', { name: '查看卡片', exact: true }).click();
  await page.waitForURL(new RegExp(`/project/${projectId}/cards$`));
  const cardRow = page.locator('.cards-row').filter({ hasText: FIRST_FRONT });
  await cardRow.waitFor();
  const cardId = await cardRow.getAttribute('data-card-id');
  assert.ok(cardId);
  await page.waitForFunction((id) => document.activeElement?.getAttribute('data-card-id') === id, cardId);
  assert.match(await cardRow.innerText(), new RegExp(`《${PDF}》 · 第 2 页`));
  assert.equal(await page.locator('.cards-row').count(), 1);
  assert.match(await page.locator('.workspace .sr-only[role="status"]').innerText(), /已定位到卡片/);

  // Seed one ordinary card with the same Q/A as the coming draft to exercise duplicate protection.
  await page.getByRole('button', { name: `在牌组「${DECK}」中新增卡片`, exact: true }).click();
  const newCard = page.getByRole('dialog', { name: '新增卡片' });
  await newCard.getByLabel('正面', { exact: true }).fill('极限的 ε–δ 定义是什么？');
  await newCard.getByLabel('背面', { exact: true }).fill(FIRST_BACK);
  const optionalBasis = newCard.getByLabel('依据', { exact: true });
  if ((await optionalBasis.count()) > 0) await optionalBasis.fill('课堂笔记');
  await newCard.getByRole('button', { name: '新增', exact: true }).click();
  await newCard.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelectorAll('.cards-row').length === 2);

  // Return via More; the persisted link is visible again.
  await tab('更多').click();
  await excerptEntry.click();
  await page.locator('#excerpts-page-title').waitFor();
  await rows().first().waitFor();
  await linked(noteId);
  assert.equal(await rows().count(), 2);

  await excerptRow(highlightId).getByRole('button', { name: '转为卡片', exact: true }).click();
  await convert.waitFor();
  assert.equal(await front.inputValue(), '');
  assert.equal(await back.inputValue(), '');
  assert.equal(await basis.inputValue(), `《${PDF}》 · 第 1 页`);
  assert.equal(await deckSelect.locator('option:checked').innerText(), DECK);

  await front.fill('极限的 ε–δ 定义是什么？');
  await back.fill(FIRST_BACK);
  await convert.getByRole('button', { name: '加入牌组', exact: true }).click();
  await convert.getByText('该牌组已有相同正反面，请修改题面或换牌组。', { exact: true }).waitFor();
  assert.equal(await convert.isVisible(), true);
  assert.equal(await front.inputValue(), '极限的 ε–δ 定义是什么？');
  assert.equal(await back.inputValue(), FIRST_BACK);
  assert.equal(await deckSelect.locator('option:checked').innerText(), DECK);
  assert.equal(await excerptRow(highlightId).getAttribute('data-linked'), 'false');

  await front.fill('怎样用 ε–δ 语言描述当 x 趋近 a 时 f(x) 的极限为 L？');
  await convert.getByRole('button', { name: '加入牌组', exact: true }).click();
  await convert.waitFor({ state: 'hidden' });
  await linked(highlightId);
  await excerptRow(highlightId).getByText('已转为卡片', { exact: true }).waitFor();
  await page.waitForFunction(
    (id) => document.activeElement?.getAttribute('data-focus-key') === `excerpt:view:${id}`,
    highlightId,
  );
  assert.match(await page.locator('.excerpts-summary').innerText(), /已转为卡片\s*2\s*条/);

  // Direct refresh keeps both real links, and the notebook stays at its own address.
  await page.reload();
  await page.locator('#excerpts-page-title').waitFor();
  await rows().first().waitFor();
  assert.equal(await rows().count(), 2);
  await linked(noteId);
  await linked(highlightId);
  assert.equal(await page.locator('li[data-excerpt-id] [data-focus-key^="excerpt:view:"]').count(), 2);

  // "Back to original" reopens the PDF at the annotation's page even though saved progress is page 1.
  await excerptRow(noteId).getByRole('button', { name: '回到原文', exact: true }).click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  const locatedToast = page.locator('.reader-status-toast').filter({ hasText: '已定位到摘录' });
  await locatedToast.waitFor();
  assert.equal(
    await page.evaluate(() => {
      const toast = document.querySelector('.reader-status-toast')?.getBoundingClientRect();
      const bar = document.querySelector('.reading .reader-bottombar')?.getBoundingClientRect();
      if (!toast || !bar) return false;
      return toast.bottom <= bar.top || toast.top >= bar.bottom;
    }),
    true,
    '定位提示不得压住阅读器底部工具栏',
  );
  await progress(2);
  assert.equal(await page.locator('.pdf-page[data-page="2"].is-search-hit').count(), 1);
  await closeReader(page);
  await page.locator('#excerpts-page-title').waitFor();
  await page.waitForFunction(
    (id) => document.activeElement?.getAttribute('data-focus-key') === `excerpt:source:${id}`,
    noteId,
  );
  await page.locator('.workspace .sr-only[role="status"]').filter({ hasText: '已返回摘录本' }).waitFor();
  assert.match(page.url(), /\/excerpts$/);
  assert.equal(await rows().count(), 2);

  await mkdir('.artifacts', { recursive: true });
  await page.screenshot({
    path: `.artifacts/excerpts-smoke-${viewportWidth}.png`,
    fullPage: true,
  });

  // Adversarial return: annotation disappears while reading AND Workspace refresh fails.
  // The close tick must still reload the list, then land on the heading instead of focusing
  // a stale「回到原文」button; the Workspace failure must be visible, not silently swallowed.
  await excerptRow(noteId).getByRole('button', { name: '回到原文', exact: true }).click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.evaluate((removedId) => {
    const hooks = window.__zhiyuRepositoryHooks;
    hooks.failOnce = 'workspace';
    hooks.failMessage = '模拟工作区刷新失败';
    hooks.dropTargetOnce = removedId;
    hooks.after = (operation, _args, result) => {
      if (operation !== 'listProjectAnnotations' || !hooks.dropTargetOnce || !Array.isArray(result)) return;
      const removed = hooks.dropTargetOnce;
      hooks.dropTargetOnce = null;
      const index = result.findIndex((record) => record?.annotation?.id === removed);
      if (index >= 0) result.splice(index, 1);
    };
  }, noteId);
  await closeReader(page);
  await page.waitForFunction(() => document.activeElement?.id === 'excerpts-page-title');
  await page.locator('.workspace .sr-only[role="status"]').filter({ hasText: '原来的摘录已不存在，已返回摘录本' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('li[data-excerpt-id]').length === 1);
  assert.equal(await rows().first().getAttribute('data-excerpt-id'), highlightId);
  assert.equal(await excerptRow(noteId).count(), 0);
  await page.getByRole('alert').filter({ hasText: '返回项目后刷新内容失败：模拟工作区刷新失败' }).first().waitFor();
  assert.match(page.url(), /\/excerpts$/);

  assert.deepEqual(errors, [], `页面不应抛出未捕获异常：${errors.join(' | ')}`);
  await context.close();
  console.log('excerpts-smoke: 通过（真实 PDF 高亮/笔记 → 摘录本筛选与长笔记 → 改写制卡失败/重复/重试 → 真实关联与卡片定位 → 回原文定位与焦点恢复 → 标注消失且 Workspace 刷新失败时重读后落标题并报错）');
} catch (error) {
  failure = error;
  console.error(error);
} finally {
  await browser.close();
}
if (failure) process.exitCode = 1;
