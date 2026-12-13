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

async function main() {
  const mock = createMockAi();
  const mockUrl = await mock.start();
  const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'msedge' });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (error) => console.error('pageerror:', error));
    const button = (name) => page.getByRole('button', { name, exact: true });
    const heading = (name) => page.getByRole('heading', { name, exact: true });
    const assistantVisible = () => heading('AI 助手').isVisible().catch(() => false);
    async function openAssistant() {
      if (!(await assistantVisible())) await button('AI 助手').click();
      await heading('AI 助手').waitFor();
    }

    await page.goto(origin);
    await heading('项目').waitFor();

    // 1. 设置页：多厂商入口、连通性测试、代理/直连切换与代理 SSRF 拒绝
    await page.getByRole('link', { name: '设置', exact: true }).click();
    await heading('AI 模型').waitFor();
    await page.getByLabel('接口名称').fill('Mock 模型');
    await page.getByLabel('厂商类型').selectOption('openai');
    await page.getByLabel('基础地址').fill(`${mockUrl}/v1`);
    await page.getByLabel('模型名称').fill('mock-model');
    await page.getByLabel('API 密钥').fill('test-key');
    await button('添加接口').click();
    await page.getByText('模型接口已添加', { exact: true }).waitFor();

    mock.push('OK');
    await page.getByRole('button', { name: '测试 接口「Mock 模型」', exact: true }).click();
    await page.getByText(/连接成功/, { exact: false }).waitFor();

    await page.getByRole('radio', { name: '浏览器直连', exact: true }).check();
    await page.getByText('已切换为浏览器直连模式', { exact: true }).waitFor();
    mock.push('OK');
    await page.getByRole('button', { name: '测试 接口「Mock 模型」', exact: true }).click();
    await page.getByText(/连接成功/, { exact: false }).waitFor();
    await page.getByRole('radio', { name: '同源代理', exact: true }).check();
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
    await heading('AI 模型').waitFor();
    await page.getByText('Mock 模型', { exact: false }).waitFor();
    await page.getByRole('link', { name: '项目', exact: true }).click();

    // 2. 项目与资料：普通 PDF、超长 PDF、电子书
    await button('新建项目').first().click();
    await page.getByRole('textbox').fill('线性代数');
    await button('创建').click();
    await button('线性代数').click();
    await button('更多').click();
    await button('资料').click();
    const fileInput = page.locator('input[type=file]');
    await fileInput.setInputFiles({
      name: '讲义.pdf',
      mimeType: 'application/pdf',
      buffer: buildPdf(['Eigenvalue Linear Algebra', 'Vector Basis Orthogonal']),
    });
    await page.getByText('2 页', { exact: true }).waitFor();
    await fileInput.setInputFiles({
      name: '长讲义.pdf',
      mimeType: 'application/pdf',
      buffer: buildPdf(
        Array.from({ length: 3 }, () => Array.from({ length: 30 }, () => 'A'.repeat(100))),
      ),
    });
    await page.getByText('3 页', { exact: true }).waitFor();
    await fileInput.setInputFiles({
      name: '读本.epub',
      mimeType: 'application/epub+zip',
      buffer: epubFixture(),
    });
    await page.getByText('测试作者', { exact: true }).waitFor();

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
    await page.getByRole('checkbox', { name: '长讲义.pdf', exact: true }).uncheck();
    await page.getByRole('checkbox', { name: '读本.epub', exact: true }).uncheck();
    await button('按资料生成目录').click();
    await page.getByText('目录已生成', { exact: true }).first().waitFor();
    assert.ok(
      mock.requests.some((request) => allUserText(request).includes('创建章节成功')),
      '执行结果应回填给模型',
    );
    await button('目录').click();
    await page.locator('.workspace article .bar strong').filter({ hasText: '第一章 特征值' }).waitFor();
    await page.locator('.workspace article .bar span').filter({ hasText: '阅读第 1–2 页' }).waitFor();
    await button('首页').click();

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
    await page.getByLabel('对话名称').fill('讲义目录');
    await button('保存').click();
    await page.waitForFunction(() => {
      const select = document.querySelector('select[aria-label="当前对话"]');
      return select?.selectedOptions?.[0]?.textContent === '讲义目录';
    });
    await page.reload();
    await button('线性代数').click();
    await openAssistant();
    await page.getByText('长讲义已读完', { exact: true }).waitFor();
    page.once('dialog', (dialog) => dialog.accept());
    await button('删除对话').click();
    await page.waitForFunction(() => {
      const options = [...document.querySelectorAll('select[aria-label="当前对话"] option')];
      return !options.some((option) => option.textContent === '讲义目录');
    });

    console.log('AI 设置、受控代理、对话持久化、资料分块读取、非法 JSON 修复与按资料生成目录冒烟全部通过');
  } catch (error) {
    console.error('mock requests:', mock.requests.length);
    for (const request of mock.requests.slice(-3)) console.error(JSON.stringify(request).slice(0, 3000));
    throw error;
  } finally {
    await browser.close();
    await mock.close();
  }
}

await main();
