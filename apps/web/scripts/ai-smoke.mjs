import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { epubFixture } from '../../../scripts/epub-fixture.mjs';

const origin = process.env.ZHIYU_URL ?? 'http://127.0.0.1:3000';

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
  for (const [index, page] of pages.entries()) {
    const contentId = 5 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const lines = Array.isArray(page) ? page : [page];
    const run = lines
      .map((line, lineIndex) => `1 0 0 1 20 ${740 - lineIndex * 12} Tm (${escapePdfText(line)}) Tj`)
      .join(' ');
    const stream = `BT /F1 10 Tf ${run} ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(pdf);
}

function createMockAi() {
  const queue = [];
  const requests = [];
  const server = createServer((request, response) => {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers':
        'content-type, authorization, x-api-key, x-goog-api-key, anthropic-version, anthropic-dangerous-direct-browser-access',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Content-Type': 'application/json',
    };
    if (request.method === 'OPTIONS') {
      response.writeHead(204, headers);
      response.end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = {};
      }
      requests.push(body);
      const next = queue.shift();
      let content;
      try {
        content = typeof next === 'function' ? next(body, requests) : next;
      } catch (error) {
        response.writeHead(500, headers);
        response.end(JSON.stringify({ error: { message: error instanceof Error ? error.message : 'mock failed' } }));
        return;
      }
      if (typeof content !== 'string') {
        response.writeHead(500, headers);
        response.end(JSON.stringify({ error: { message: 'mock reply queue is empty' } }));
        return;
      }
      response.writeHead(200, headers);
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  return {
    requests,
    push: (...items) => queue.push(...items),
    start: () =>
      new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
      }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function systemOf(request) {
  return request?.messages?.find((message) => message.role === 'system')?.content ?? '';
}

function feedbackOf(request) {
  const users = (request?.messages ?? []).filter((message) => message.role === 'user');
  return users.length ? String(users.at(-1).content ?? '') : '';
}

function allUserText(request) {
  return (request?.messages ?? [])
    .filter((message) => message.role === 'user')
    .map((message) => String(message.content ?? ''))
    .join('\n');
}

function sourceIdFrom(request, title) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`「${escaped}」（[^）]*id: ([A-Za-z0-9-]+)）`).exec(systemOf(request));
  assert.ok(match, `系统提示里没有资料「${title}」`);
  return match[1];
}

function chapterIdFrom(request, title) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}［章节 id: ([A-Za-z0-9-]+)］`).exec(systemOf(request));
  assert.ok(match, `系统提示里没有章节「${title}」`);
  return match[1];
}

async function main() {
  const mock = createMockAi();
  const mockUrl = await mock.start();
  const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'msedge' });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (error) => console.error('pageerror:', error));
    const button = (name) => page.getByRole('button', { name, exact: true });
    const tab = (name) => page.getByRole('tab', { name, exact: true });
    const heading = (name) => page.getByRole('heading', { name, exact: true });
    const assistantVisible = () => heading('AI 助手').isVisible().catch(() => false);
    const assistantPanel = page.locator('#project-assistant');
    async function openAssistant() {
      if (!(await assistantVisible())) await button('AI 助手').click();
      await heading('AI 助手').waitFor();
    }
    async function closeAssistantIfOpen() {
      const open = await assistantPanel.evaluate((node) => node.open).catch(() => false);
      if (!open) return;
      await button('关闭 AI 助手').click();
      await page.waitForFunction(() => !document.getElementById('project-assistant')?.open);
    }

    await page.goto(origin);
    await heading('项目').waitFor();

    // 1. 设置页：多厂商入口、连通性测试、代理/直连切换与代理 SSRF 拒绝
    await page.getByRole('link', { name: '设置', exact: true }).click();
    await page.getByRole('navigation', { name: '设置分类' })
      .getByRole('button', { name: '模型接口', exact: true }).click();
    await page.waitForURL(/\/settings\/models$/);
    await heading('模型接口').waitFor();
    await button('添加接口').click();
    const addProviderDialog = page.getByRole('dialog', { name: '添加模型接口' });
    await addProviderDialog.waitFor();
    await addProviderDialog.getByLabel('接口名称').fill('Mock 模型');
    await addProviderDialog.getByLabel('厂商类型').selectOption('openai');
    await addProviderDialog.getByLabel('基础地址').fill(`${mockUrl}/v1`);
    await addProviderDialog.getByLabel('模型名称').fill('mock-model');
    await addProviderDialog.getByLabel('API 密钥').fill('test-key');
    await addProviderDialog.getByRole('button', { name: '添加接口', exact: true }).click();
    await addProviderDialog.waitFor({ state: 'hidden' });
    await page.getByText('模型接口已添加', { exact: true }).waitFor();

    mock.push('OK');
    await page.getByRole('button', { name: '测试 接口「Mock 模型」', exact: true }).click();
    await page.getByText(/连接成功/, { exact: false }).waitFor();

    // 受控单选的选中态由异步保存驱动：点选后以切换成功文案为准，不强断言瞬时状态。
    await page.getByRole('radio', { name: '浏览器直连', exact: true }).click();
    await page.getByText('已切换为浏览器直连模式', { exact: true }).waitFor();
    mock.push('OK');
    await page.getByRole('button', { name: '测试 接口「Mock 模型」', exact: true }).click();
    await page.getByText(/连接成功/, { exact: false }).waitFor();
    await page.getByRole('radio', { name: '同源代理', exact: true }).click();
    await page.getByText('已切换为同源代理模式', { exact: true }).waitFor();

    const ssrf = await page.evaluate(async () => {
      const response = await fetch('/api/ai-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data', body: {} }),
      });
      return { status: response.status, body: await response.json() };
    });
    assert.equal(ssrf.status, 400);
    assert.equal(ssrf.body.code, 'INSECURE_TARGET');

    await page.reload();
    await heading('模型接口').waitFor();
    await page.getByRole('listitem', { name: '模型接口「Mock 模型」' }).waitFor();
    await page.getByRole('link', { name: '项目', exact: true }).click();

    // 2. 项目与资料：普通 PDF、超长 PDF、电子书
    await button('新建项目').first().click();
    await page.getByRole('textbox').fill('线性代数');
    await button('创建').click();
    await button('线性代数').click();
    await tab('更多').click();
    await button('导入资料').click();
    const fileInput = page.locator('input[type=file]');
    await fileInput.setInputFiles({
      name: '讲义.pdf',
      mimeType: 'application/pdf',
      buffer: buildPdf(['Eigenvalue Linear Algebra', 'Vector Basis Orthogonal']),
    });
    await page.getByText(/2 页/).waitFor();
    await fileInput.setInputFiles({
      name: '长讲义.pdf',
      mimeType: 'application/pdf',
      buffer: buildPdf(
        Array.from({ length: 3 }, () => Array.from({ length: 30 }, () => 'A'.repeat(100))),
      ),
    });
    await page.getByText(/3 页/).waitFor();
    await fileInput.setInputFiles({
      name: '读本.epub',
      mimeType: 'application/epub+zip',
      buffer: epubFixture(),
    });
    await page.getByText(/测试作者/).waitFor();

    // 3. 对话、非法 JSON 修复与目录生成闭环
    await openAssistant();
    if (await button('新建对话').count()) await button('新建对话').click();
    await page.getByLabel('给 AI 助手发消息').fill('你好');
    mock.push('这不是 JSON');
    mock.push(JSON.stringify({ reply: '你好，我是助手', operations: [] }));
    await button('发送').click();
    await page.getByText('你好，我是助手', { exact: false }).waitFor();
    assert.ok(
      mock.requests.some((request) => allUserText(request).includes('无法解析')),
      '修复请求应把解析错误交给模型',
    );

    mock.push((request) => {
      const id = sourceIdFrom(request, '讲义.pdf');
      return JSON.stringify({
        reply: '先读取讲义',
        operations: [
          { type: 'source.read', sourceId: id, locator: { kind: 'pages', start: 1, end: 2 } },
        ],
      });
    });
    mock.push((request) => {
      assert.match(feedbackOf(request), /Eigenvalue/);
      const id = sourceIdFrom(request, '讲义.pdf');
      return JSON.stringify({
        reply: '目录已生成',
        operations: [
          { type: 'chapter.create', id: 'ch-1', title: '第一章 特征值' },
          { type: 'chapter.create', id: 'ch-2', title: '1.1 定义', parentId: 'ch-1' },
          {
            type: 'taskPoint.create',
            id: 'tp-1',
            chapterId: 'ch-2',
            title: '阅读第 1–2 页',
            material: { sourceId: id, locator: { kind: 'pages', start: 1, end: 2 } },
          },
        ],
      });
    });
    mock.push(JSON.stringify({ reply: '目录已生成', operations: [] }));
    await button('按资料生成目录').click();
    const outlineDialog = page.getByRole('dialog', { name: '按资料生成目录' });
    await outlineDialog.waitFor();
    await outlineDialog.getByRole('checkbox', { name: '长讲义.pdf', exact: true }).uncheck();
    await outlineDialog.getByRole('checkbox', { name: '读本.epub', exact: true }).uncheck();
    await outlineDialog.getByRole('button', { name: '生成目录', exact: true }).click();
    await outlineDialog.waitFor({ state: 'hidden' });
    await page.getByText('目录已生成', { exact: true }).first().waitFor();
    assert.ok(
      mock.requests.some((request) => allUserText(request).includes('创建章节成功')),
      '执行结果应回填给模型',
    );
    await tab('目录').click();
    await heading('第一章 特征值').waitFor();
    const generatedTask = page
      .locator('.outline-task')
      .filter({ has: heading('阅读第 1–2 页') });
    await generatedTask.getByText('资料', { exact: true }).waitFor();
    await generatedTask.getByText('阅读《讲义.pdf》第 1–2 页', { exact: true }).waitFor();
    await generatedTask.getByText('待学习', { exact: true }).waitFor();
    await tab('首页').click();

    // 4. 分块读取：超长 PDF 第一次截断并回填 nextOffset，第二次续读
    await openAssistant();
    if (await button('新建对话').count()) await button('新建对话').click();
    mock.push((request) => {
      const id = sourceIdFrom(request, '长讲义.pdf');
      return JSON.stringify({
        reply: '先读第一块',
        operations: [{ type: 'source.read', sourceId: id, locator: { kind: 'pages', start: 1, end: 3 } }],
      });
    });
    mock.push((request) => {
      const feedback = feedbackOf(request);
      const offset = /offset: (\d+)/.exec(feedback);
      assert.ok(offset, '分块读取结果应包含 nextOffset');
      const id = sourceIdFrom(request, '长讲义.pdf');
      return JSON.stringify({
        reply: '继续读下一块',
        operations: [
          {
            type: 'source.read',
            sourceId: id,
            locator: { kind: 'pages', start: 1, end: 3 },
            offset: Number(offset[1]),
          },
        ],
      });
    });
    mock.push(JSON.stringify({ reply: '长讲义已读完', operations: [] }));
    await page.getByLabel('给 AI 助手发消息').fill('读完整份长讲义');
    await button('发送').click();
    await page.getByText('长讲义已读完', { exact: true }).waitFor();

    // 5. 对话改名与删除、刷新后持久化
    await button('重命名对话').click();
    const renameDialog = page.getByRole('dialog', { name: '重命名对话' });
    await renameDialog.waitFor();
    await renameDialog.getByLabel('对话名称').fill('讲义目录');
    await renameDialog.getByRole('button', { name: '保存', exact: true }).click();
    await renameDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => {
      const select = document.querySelector('select[aria-label="当前对话"]');
      return select?.selectedOptions?.[0]?.textContent === '讲义目录';
    });
    await page.reload();
    await heading('线性代数').waitFor();
    await openAssistant();
    await page.getByText('长讲义已读完', { exact: true }).waitFor();
    await button('删除对话').click();
    const deleteDialog = page.getByRole('dialog', { name: '删除对话' });
    await deleteDialog.waitFor();
    await deleteDialog.getByRole('button', { name: '确认删除对话', exact: true }).click();
    await deleteDialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => {
      const options = [...document.querySelectorAll('select[aria-label="当前对话"] option')];
      return !options.some((option) => option.textContent === '讲义目录');
    });

    // 项目权限的默认值与变更都通过正式项目设置界面读取。
    const projectSettings = page.getByRole('dialog', { name: '项目设置' });
    const permission = (name) => projectSettings.getByRole('radio', { name, exact: true });
    // 权限模式由异步加载/保存驱动：轮询等待选中态，给慢速 CI 留足加载时间。
    async function waitPermissionChecked(name) {
      await page.waitForFunction((label) => [...document.querySelectorAll('dialog[open] input[type="radio"]')]
        .some((radio) => radio.checked && (radio.closest('label')?.textContent || '').includes(label)), name, { timeout: 60000 });
    }
    async function setPermission(name) {
      if (!(await projectSettings.isVisible())) await button('项目设置').click();
      await permission(name).click();
      await projectSettings.getByText('AI 权限模式已保存', { exact: true }).waitFor();
      await waitPermissionChecked(name);
      await projectSettings.getByRole('button', { name: '完成' }).click();
      await projectSettings.waitFor({ state: 'hidden' });
    }
    await button('项目设置').click();
    await waitPermissionChecked('逐次确认');
    await setPermission('完全信任');
    await page.reload();
    await heading('线性代数').waitFor();
    await button('项目设置').click();
    await waitPermissionChecked('完全信任');

    // 逐次确认：先执行安全前缀，刷新后确认卡仍在；取消保留此前的安全操作。
    await setPermission('逐次确认');
    await openAssistant();
    await page.getByLabel('AI 助手面板').getByText('逐次确认', { exact: true }).waitFor();
    const composer = page.getByLabel('给 AI 助手发消息');
    const chapter = (title) => heading(title);
    const pending = page.getByRole('group', { name: '待确认的项目操作' });
    mock.push((request) => JSON.stringify({
      reply: '提议删除定义章节',
      operations: [
        { type: 'chapter.create', title: '安全前缀章节' },
        { type: 'chapter.delete', chapterId: chapterIdFrom(request, '1.1 定义') },
        { type: 'chapter.create', title: '待确认后缀章节' },
      ],
    }));
    await composer.fill('提议调整目录，稍后取消');
    await button('发送').click();
    await pending.waitFor();
    await pending.getByText(/删除章节.*1\.1 定义/).waitFor();
    await tab('目录').click();
    await chapter('安全前缀章节').waitFor();
    await chapter('1.1 定义').waitFor();
    assert.equal(await chapter('待确认后缀章节').count(), 0);
    await page.reload();
    await heading('线性代数').waitFor();
    await openAssistant();
    await pending.getByRole('button', { name: '取消剩余操作' }).click();
    await pending.waitFor({ state: 'hidden' });
    await tab('目录').click();
    await chapter('安全前缀章节').waitFor();
    await chapter('1.1 定义').waitFor();
    assert.equal(await chapter('待确认后缀章节').count(), 0);

    mock.push((request) => JSON.stringify({
      reply: '提议移动定义章节',
      operations: [
        {
          type: 'chapter.update',
          chapterId: chapterIdFrom(request, '1.1 定义'),
          parentId: chapterIdFrom(request, '安全前缀章节'),
          title: '定义章节已移动',
        },
        { type: 'chapter.create', title: '确认后追加章节' },
      ],
    }));
    await composer.fill('提议移到其他父章节');
    await button('发送').click();
    await pending.waitFor();
    await chapter('1.1 定义').waitFor();
    assert.equal(await chapter('确认后追加章节').count(), 0);
    await pending.getByRole('button', { name: '确认并继续' }).click();
    await pending.waitFor({ state: 'hidden' });
    await chapter('定义章节已移动').waitFor();
    await chapter('确认后追加章节').waitFor();
    assert.equal(await chapter('1.1 定义').count(), 0);

    // 自动审核：独立审核返回不可读文本时拒绝写入；合法批准后允许执行。
    await setPermission('自动审核');
    const review = (reply) => (request) => {
      assert.match(systemOf(request), /独立审核/);
      return reply;
    };
    mock.push(JSON.stringify({ reply: '提议新建被拒章节', operations: [{ type: 'chapter.create', title: '被拒章节' }] }));
    mock.push(review('无法解析的审核结果'));
    await composer.fill('请求审核无效的修改');
    try {
      await page.waitForFunction(
        () => [...document.querySelectorAll('button')].some(
          (button) => button.textContent?.trim() === '发送' && !button.disabled,
        ),
        null,
        { timeout: 5000 },
      );
    } catch (error) {
      const state = await page.evaluate(() => {
        const send = [...document.querySelectorAll('button')]
          .find((button) => button.textContent?.trim() === '发送');
        const input = document.querySelector('textarea[aria-label="给 AI 助手发消息"]');
        return {
          buttonDisabled: send?.disabled,
          inputDisabled: input?.disabled,
          draft: input?.value,
          panel: Boolean(document.querySelector('[aria-label="AI 助手面板"]')),
          dialogOpen: Boolean(document.querySelector('dialog[open]')),
        };
      });
      throw new Error(`自动审核发送按钮未恢复可用：${JSON.stringify(state)}`, { cause: error });
    }
    await button('发送').click();
    await page.getByText(/自动审核拒绝/).first().waitFor();
    await tab('目录').click();
    assert.equal(await chapter('被拒章节').count(), 0);

    mock.push(JSON.stringify({ reply: '提议新建审核通过章节', operations: [{ type: 'chapter.create', title: '审核通过章节' }] }));
    mock.push(review(JSON.stringify({ approved: true, reason: '新增章节不涉及删除' })));
    mock.push(JSON.stringify({ reply: '审核通过章节已创建', operations: [] }));
    await composer.fill('请求审核合法修改');
    await button('发送').click();
    await page.getByText('自动审核通过：新增章节不涉及删除', { exact: true }).waitFor();
    await chapter('审核通过章节').waitFor();

    // 完全信任：危险操作无需确认或审核；只能撤销最近一批且状态持久化。
    await setPermission('完全信任');
    mock.push((request) => JSON.stringify({
      reply: '直接删除审核通过章节',
      operations: [{ type: 'chapter.delete', chapterId: chapterIdFrom(request, '审核通过章节') }],
    }));
    mock.push((request) => {
      assert.doesNotMatch(systemOf(request), /独立审核/);
      return JSON.stringify({ reply: '已直接删除章节', operations: [] });
    });
    await composer.fill('无需确认，删除刚才的章节');
    await button('发送').click();
    await page.getByText('已直接删除章节', { exact: true }).waitFor();
    assert.equal(await pending.count(), 0);
    await tab('目录').click();
    await chapter('审核通过章节').waitFor({ state: 'hidden' });
    const undo = button('一步撤销');
    assert.equal(await undo.count(), 1);
    await undo.click();
    await page.getByText(/已撤销 · 恢复 1 项/).waitFor();
    await chapter('审核通过章节').waitFor();
    assert.equal(await undo.count(), 0);
    await page.reload();
    await heading('线性代数').waitFor();
    await openAssistant();
    await page.getByText(/已撤销 · 恢复 1 项/).waitFor();
    assert.equal(await undo.count(), 0);

    // 撤销不能移除其后已经手动增添子章节/任务点的父章节。
    mock.push(JSON.stringify({ reply: '生成父章节', operations: [{ type: 'chapter.create', title: '撤销保护父章节' }] }));
    mock.push(JSON.stringify({ reply: '父章节已添加', operations: [] }));
    await composer.fill('新建用于撤销测试的父章节');
    await button('发送').click();
    await page.getByText('父章节已添加', { exact: true }).waitFor();
    await tab('目录').click();
    await chapter('撤销保护父章节').waitFor();
    await button('新建章节').click();
    const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
    await chapterDialog.getByLabel('章节名称').fill('手动子章节');
    const parentSelect = chapterDialog.getByLabel('父章节');
    const parentId = await parentSelect
      .locator('option')
      .filter({ hasText: '撤销保护父章节' })
      .getAttribute('value');
    assert.ok(parentId, '应能在父章节选项中找到撤销保护父章节');
    await parentSelect.selectOption(parentId);
    const subchapterDialog = page.getByRole('dialog', { name: '新建子章节' });
    await subchapterDialog.getByRole('button', { name: '创建', exact: true }).click();
    await subchapterDialog.waitFor({ state: 'hidden' });
    await chapter('手动子章节').waitFor();
    await undo.click();
    await page.getByRole('alert').filter({ hasText: /孤儿/ }).waitFor();
    await chapter('撤销保护父章节').waitFor();
    await chapter('手动子章节').waitFor();

    // AI 批量生成：同批建牌组/测验任务点并写入带依据卡片与题目，生成内容在界面内可编辑、复习与作答。
    mock.push((request) => JSON.stringify({
      reply: '生成牌组和测验',
      operations: [
        {
          type: 'taskPoint.create', id: 'tp-ai-deck',
          chapterId: chapterIdFrom(request, '第一章 特征值'), title: 'AI 特征值牌组', taskType: 'deck',
        },
        {
          type: 'card.createMany',
          taskPointId: 'tp-ai-deck',
          cards: [
            { front: 'AI 生成：什么是特征值？', back: '满足 Ax = λx 的标量 λ', basis: '第 1 页' },
            { front: 'AI 生成：什么是特征值？', back: '满足 Ax = λx 的标量 λ', basis: '第 1 页' },
            { front: 'AI 生成：特征向量呢？', back: '非零向量 x', basis: '第 1 页' },
          ],
        },
        {
          type: 'taskPoint.create', id: 'tp-ai-quiz',
          chapterId: chapterIdFrom(request, '第一章 特征值'), title: 'AI 特征值测验', taskType: 'quiz',
        },
        {
          type: 'quiz.createMany',
          taskPointId: 'tp-ai-quiz',
          questions: [
            { type: 'single', prompt: 'λ 是什么？', options: ['特征值', '行列式'], answer: [0], explanation: 'λ 是特征值。' },
            { type: 'multiple', prompt: '哪些关于特征值的说法正确？', options: ['互换两行变号', '转置后不变', '同乘零常数不变'], answer: [0, 1], explanation: '前两项正确。' },
            { type: 'boolean', prompt: '特征向量可以为零向量。', answer: false, explanation: '特征向量必须非零。' },
          ],
        },
      ],
    }));
    mock.push(JSON.stringify({ reply: '牌组与测验已生成', operations: [] }));
    await composer.fill('生成特征值牌组和测验');
    await button('发送').click();
    await page.getByText('牌组与测验已生成', { exact: true }).waitFor();
    await page.getByText(/新增 2 张卡片，跳过 1 张重复卡片/).waitFor();
    await page.getByText(/新增 3 道题（单选 1 道、多选 1 道、判断 1 道）/).waitFor();

    await tab('更多').click();
    await button('查看卡片').click();
    await page.getByRole('heading', { name: 'AI 特征值牌组', exact: true }).waitFor();
    await page.getByText('AI 生成：什么是特征值？', { exact: true }).waitFor();
    await page.locator('.cards-basis').getByText('第 1 页', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: '编辑卡片「AI 生成：什么是特征值？」', exact: true }).click();
    await page.getByLabel('依据', { exact: true }).fill('第 1 页（已核对）');
    await button('保存').click();
    await page.locator('.cards-basis').getByText('第 1 页（已核对）', { exact: true }).waitFor();
    await page.getByRole('button', { name: /开始复习牌组「AI 特征值牌组」，2 张/ }).click();
    await button('显示答案').click();
    await page.getByRole('button', { name: /^良好/ }).click();
    await button('显示答案').click();
    await page.getByRole('button', { name: /^简单/ }).click();
    await page.getByText('本轮复习完成', { exact: true }).waitFor();
    await button('返回卡片页').click();

    await tab('更多').click();
    await button('查看测验').click();
    await heading('项目测验').waitFor();
    await page.getByText('AI 特征值测验', { exact: true }).waitFor();
    // 生成的题目可在界面内编辑：修改题干并保存。
    await page.getByText('管理题目（3）', { exact: true }).click();
    await page.getByRole('button', { name: '编辑第 1 题', exact: true }).click();
    const quizEditor = page.getByRole('dialog', { name: '编辑题目' });
    await quizEditor.getByLabel('题干').fill('λ 是什么？（已核对）');
    await quizEditor.getByRole('button', { name: '保存题目', exact: true }).click();
    await quizEditor.waitFor({ state: 'hidden' });
    await page.getByText('λ 是什么？（已核对）', { exact: true }).waitFor();
    await button('开始作答').click();
    await page.getByRole('radio', { name: /：特征值$/ }).check();
    await page.getByRole('checkbox', { name: /：互换两行变号$/ }).check();
    await page.getByRole('checkbox', { name: /：转置后不变$/ }).check();
    await page.getByRole('radio', { name: /：错误$/ }).check();
    await button('提交答案').click();
    await page
      .locator('.quiz-result-score')
      .getByText('3 / 3', { exact: false })
      .waitFor();
    await button('返回测验').click();
    await heading('项目测验').waitFor();

    // 阅读器将原文置入所属项目的草稿，用户发送之前不发起模型请求。
    // 专注作答会按设计关闭项目助手，因此只在它仍打开时才显式关闭。
    await closeAssistantIfOpen();
    await tab('更多').click();
    await button('查看资料').click();
    const material = (name) =>
      page.locator('.source-row').filter({ has: page.getByText(name, { exact: true }) });
    const beforeExcerpt = mock.requests.length;
    await material('讲义.pdf').getByRole('button', { name: '阅读' }).click();
    const pdfText = page.getByText('Eigenvalue Linear Algebra', { exact: true });
    await pdfText.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.getByRole('toolbar', { name: '选中文字操作' }).getByRole('button', { name: 'AI 学习', exact: true }).click();
    await heading('线性代数').waitFor();
    await heading('AI 助手').waitFor();
    assert.match(await composer.inputValue(), /讲义\.pdf[\s\S]*第 1 页[\s\S]*Eigenvalue Linear Algebra/);
    assert.equal(mock.requests.length, beforeExcerpt);

    await material('讲义.pdf').getByRole('button', { name: '阅读' }).click();
    await pdfText.waitFor();
    await button('用 AI 学习本页').click();
    await heading('AI 助手').waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('textarea')].some((input) =>
        /讲义\.pdf[\s\S]*第 1 页[\s\S]*Eigenvalue Linear Algebra/.test(input.value),
      ),
    );
    assert.match(await composer.inputValue(), /讲义\.pdf[\s\S]*第 1 页[\s\S]*Eigenvalue Linear Algebra/);

    await material('读本.epub').getByRole('button', { name: '阅读' }).click();
    await button('用 AI 学习本章').click();
    await heading('AI 助手').waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('textarea')].some((input) =>
        /读本\.epub[\s\S]*第一章正文[\s\S]*间隔复习可以帮助记忆/.test(input.value),
      ),
    );
    assert.match(await composer.inputValue(), /读本\.epub[\s\S]*第一章正文[\s\S]*间隔复习可以帮助记忆/);

    assert.equal(mock.requests.length, beforeExcerpt);
    await button('返回上一级').click();
    await page.waitForURL(/\/more$/);
    await button('返回项目').click();
    await button('新建项目').click();
    await page.getByRole('textbox', { name: '项目名称' }).fill('摘录对照项目');
    await button('创建').click();
    await button('摘录对照项目').click();
    await openAssistant();
    assert.equal(await composer.inputValue(), '', '其他项目不应收到此摘录');

    console.log('AI 设置、受控代理、对话、资料读取、三档权限、一步撤销、孤儿保护与阅读器摘录冒烟全部通过');
  } catch (error) {
    console.error('mock requests:', mock.requests.length);
    for (const request of mock.requests.slice(-3)) console.error(JSON.stringify(request).slice(0, 3000));
    throw error;
  } finally {
    void browser.close().catch(() => {});
    await mock.close();
  }
}

try {
  await main();
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
