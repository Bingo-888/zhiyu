import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildAiTestRequest,
  chatMessagesRequest,
  conversationTitleFromText,
  conversationsOf,
  createProjectRepository,
  DEFAULT_AI_SETTINGS,
  DEFAULT_CONVERSATION_TITLE,
  MAX_AI_PROVIDERS,
  normalizeAiEndpoint,
  normalizeAiProxyRequest,
  normalizeAiSettings,
  readAiHttpResponse,
  removeAiProvider,
  responseText,
  saveAiProviderDraft,
  validateAiProxyTarget,
} from '../dist/index.js';

async function memoryRepo() {
  const db = adaptTursoDatabase(await connect(':memory:'));
  const repo = createProjectRepository(db);
  await repo.migrate();
  return { db, repo };
}

test('AI 端点默认只接受 HTTPS，本机回环地址可使用 HTTP', () => {
  assert.deepEqual(normalizeAiEndpoint('https://api.openai.com/v1/'), {
    ok: true,
    url: 'https://api.openai.com/v1',
  });
  assert.equal(normalizeAiEndpoint('http://127.0.0.1:8080/v1').ok, true);
  assert.equal(normalizeAiEndpoint('http://localhost:11434/v1').ok, true);
  assert.equal(normalizeAiEndpoint('http://[::1]:8080/v1').ok, true);

  const insecure = normalizeAiEndpoint('http://api.example.com/v1');
  assert.equal(insecure.ok, false);
  assert.equal(normalizeAiEndpoint('ftp://api.example.com/v1').ok, false);
  assert.equal(normalizeAiEndpoint('https://user:pass@api.example.com/v1').ok, false);
  assert.equal(normalizeAiEndpoint('https://api.example.com/v1?token=1').ok, false);
  assert.equal(normalizeAiEndpoint('https://api.example.com/v1#frag').ok, false);
  assert.equal(normalizeAiEndpoint('  ').ok, false);
});

test('代理目标校验拒绝公网 HTTP 与 URL 凭据，放行 HTTPS 与 loopback', () => {
  assert.equal(validateAiProxyTarget('https://api.anthropic.com/v1/messages').ok, true);
  assert.equal(validateAiProxyTarget('http://127.0.0.1:5555/v1/chat/completions').ok, true);

  const publicHttp = validateAiProxyTarget('http://169.254.169.254/latest/meta-data');
  assert.equal(publicHttp.ok, false);
  assert.equal(publicHttp.ok ? '' : publicHttp.code, 'INSECURE_TARGET');

  const credentials = validateAiProxyTarget('https://user:secret@api.example.com/v1');
  assert.equal(credentials.ok ? '' : credentials.code, 'CREDENTIALS');

  const scheme = validateAiProxyTarget('file:///etc/passwd');
  assert.equal(scheme.ok ? '' : scheme.code, 'UNSUPPORTED_PROTOCOL');

  const privateHttps = validateAiProxyTarget('https://10.0.0.8/v1');
  assert.equal(privateHttps.ok ? '' : privateHttps.code, 'PRIVATE_TARGET');
  assert.equal(validateAiProxyTarget('https://169.254.169.254/').ok, false);
  assert.equal(validateAiProxyTarget('https://3232235777/v1').ok, false);
  assert.equal(validateAiProxyTarget('https://127.1/v1').ok, false);
  assert.equal(validateAiProxyTarget('https://0177.0.0.1/v1').ok, false);
});

test('AI 设置规范化为可持久化结构并回退无效条目', () => {
  assert.deepEqual(normalizeAiSettings(null), DEFAULT_AI_SETTINGS);
  const normalized = normalizeAiSettings({
    mode: 'direct',
    activeProviderId: 'missing',
    providers: [
      {
        id: 'p1',
        name: '本地模型',
        kind: 'openai',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen',
        apiKey: '',
      },
      { id: 'p2', kind: 'openai', baseUrl: 'http://example.com/v1', model: 'bad' },
      { id: 'p3', kind: 'unknown', baseUrl: 'https://example.com', model: 'x' },
    ],
  });
  assert.equal(normalized.mode, 'direct');
  assert.equal(normalized.providers.length, 1);
  assert.equal(normalized.providers[0].name, '本地模型');
  assert.equal(normalized.activeProviderId, 'p1');
  assert.equal(normalizeAiSettings({ providers: [] }).activeProviderId, '');
  assert.equal(normalizeAiSettings({ mode: 'sideways' }).mode, 'proxy');
  assert.equal(
    normalizeAiSettings({
      providers: Array.from({ length: 9 }, (_, index) => ({
        id: 'provider-' + index,
        kind: 'openai',
        baseUrl: 'https://api.example.com/v1',
        model: 'model-' + index,
      })),
    }).providers.length,
    9,
  );
});

test('三种厂商的对话请求构造与回复解析保持一致的外部行为', () => {
  const openai = chatMessagesRequest(
    {
      id: '1',
      name: 'OA',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      apiKey: 'sk-test',
    },
    '系统提示',
    [{ role: 'user', content: '你好' }],
  );
  assert.equal(openai.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(openai.headers.Authorization, 'Bearer sk-test');
  assert.deepEqual((openai.body as { messages: unknown }).messages, [
    { role: 'system', content: '系统提示' },
    { role: 'user', content: '你好' },
  ]);

  const anthropic = chatMessagesRequest(
    {
      id: '2',
      name: 'A',
      kind: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-test',
      apiKey: 'ak-test',
    },
    '系统提示',
    [{ role: 'user', content: '你好' }],
  );
  assert.equal(anthropic.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(anthropic.headers['x-api-key'], 'ak-test');
  assert.equal((anthropic.body as { system: string }).system, '系统提示');

  const google = chatMessagesRequest(
    {
      id: '3',
      name: 'G',
      kind: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'models/gemini-test',
      apiKey: 'gk-test',
    },
    '系统提示',
    [{ role: 'assistant', content: '上一条' }, { role: 'user', content: '你好' }],
  );
  assert.equal(
    google.url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
  );
  assert.equal(google.headers['x-goog-api-key'], 'gk-test');
  assert.deepEqual((google.body as { contents: unknown }).contents, [
    { role: 'model', parts: [{ text: '上一条' }] },
    { role: 'user', parts: [{ text: '你好' }] },
  ]);

  assert.equal(responseText('openai', { choices: [{ message: { content: ' 回答 ' } }] }), '回答');
  assert.equal(responseText('anthropic', { content: [{ text: '甲' }, { text: '乙' }] }), '甲乙');
  assert.equal(
    responseText('google', { candidates: [{ content: { parts: [{ text: '丙' }] } }] }),
    '丙',
  );
  assert.throws(() => responseText('openai', { choices: [{ message: {} }] }), /没有返回正文/);
});

test('代理请求只接受受控字段与长度，非法 JSON 结构被拒绝', () => {
  const checked = normalizeAiProxyRequest({
    url: 'https://api.openai.com/v1/chat/completions',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer secret',
      Cookie: 'nope',
    },
    body: { model: 'x', messages: [] },
  });
  assert.equal(checked.ok, true);
  if (checked.ok) {
    assert.deepEqual(Object.keys(checked.request.headers).sort(), ['Authorization', 'Content-Type']);
    assert.equal(checked.request.url, 'https://api.openai.com/v1/chat/completions');
  }

  assert.equal(normalizeAiProxyRequest({}).ok, false);
  assert.equal(
    normalizeAiProxyRequest({ url: 'http://169.254.169.254/', body: {} }).ok,
    false,
  );
  const huge = normalizeAiProxyRequest({
    url: 'https://api.example.com/v1',
    body: { text: 'x'.repeat(1_100_000) },
  });
  assert.equal(huge.ok, false);
  assert.match(huge.ok ? '' : huge.error, /过大/);
});

test('真实 Turso 上持久化 AI 设置并隔离项目对话与消息', async () => {
  const { db, repo } = await memoryRepo();
  try {
    const empty = await repo.getAiSettings();
    assert.deepEqual(empty, DEFAULT_AI_SETTINGS);

    const saved = await repo.saveAiSettings({
      mode: 'direct',
      providers: [
        {
          id: 'p1',
          name: '主力模型',
          kind: 'anthropic',
          baseUrl: 'https://api.anthropic.com/v1',
          model: 'claude-test',
          apiKey: 'secret',
        },
      ],
      activeProviderId: 'p1',
    });
    assert.equal(saved.providers.length, 1);
    assert.deepEqual(await repo.getAiSettings(), saved);
    await assert.rejects(
      repo.saveAiSettings({ providers: Array.from({ length: 9 }, (_, index) => ({ id: 'p' + index })) }),
      /最多配置/,
    );

    const a = (await repo.createProject({ title: '代数' })).id;
    const b = (await repo.createProject({ title: '几何' })).id;
    const conversation = await repo.createConversation(a);
    assert.equal(conversation.title, DEFAULT_CONVERSATION_TITLE);
    assert.deepEqual(await repo.listConversations(b), []);

    const user = await repo.appendMessage(a, conversation.id, {
      role: 'user',
      text: '帮我根据资料生成目录',
    });
    assert.equal(user.seq, 1);
    const renamed = await repo.listConversations(a);
    assert.equal(renamed[0].title, conversationTitleFromText('帮我根据资料生成目录'));
    assert.ok(renamed[0].updatedAt >= conversation.updatedAt);

    const assistant = await repo.appendMessage(a, conversation.id, {
      role: 'assistant',
      text: '已完成',
      results: [{ index: 0, type: 'chapter.create', label: '创建章节', ok: true, code: null, message: '成功' }],
    });
    assert.equal(assistant.seq, 2);
    const messages = await repo.listMessages(a, conversation.id);
    assert.deepEqual(messages.map((m) => [m.role, m.seq]), [['user', 1], ['assistant', 2]]);
    assert.equal(messages[1].results.length, 1);
    assert.equal(conversationsOf([{ ...conversation, projectId: a }], a).length, 1);

    await assert.rejects(
      repo.appendMessage(b, conversation.id, { role: 'user', text: '跨项目' }),
      /对话/,
    );

    await repo.renameConversation(a, conversation.id, '代数学目录');
    assert.equal((await repo.listConversations(a))[0].title, '代数学目录');
    await repo.deleteConversation(a, conversation.id);
    assert.deepEqual(await repo.listConversations(a), []);
    assert.deepEqual(await repo.listMessages(a, conversation.id), []);
    assert.equal((await repo.listMessages(b, conversation.id)).length, 0);
  } finally {
    await db.close?.();
  }
});

test('模型接口草稿校验、上限约束、移除回退与响应解析保持一致', async () => {
  let settings = DEFAULT_AI_SETTINGS;
  for (let i = 0; i < MAX_AI_PROVIDERS; i += 1) {
    const saved = saveAiProviderDraft(
      settings,
      {
        name: `接口 ${i}`,
        kind: 'openai',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-test',
        apiKey: '',
      },
      '',
      () => `p-${i}`,
    );
    assert.equal(saved.ok, true);
    if (saved.ok) settings = saved.settings;
  }
  assert.equal(settings.activeProviderId, 'p-0');

  const overflow = saveAiProviderDraft(settings, {
    name: '超出上限',
    kind: 'openai',
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-test',
    apiKey: '',
  });
  assert.equal(overflow.ok, false);
  if (!overflow.ok) assert.match(overflow.error, /最多配置/);

  const updated = saveAiProviderDraft(
    settings,
    {
      name: '主接口',
      kind: 'openai',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-test-2',
      apiKey: 'secret',
    },
    'p-0',
  );
  assert.equal(updated.ok, true);
  if (updated.ok) settings = updated.settings;

  const afterRemove = removeAiProvider(settings, 'p-0');
  assert.equal(afterRemove.providers.length, MAX_AI_PROVIDERS - 1);
  assert.equal(afterRemove.activeProviderId, 'p-1');

  const testReq = buildAiTestRequest(afterRemove.providers[0]);
  assert.match(testReq.url, /chat\/completions$/);

  const okJson = await readAiHttpResponse({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
  });
  assert.equal(responseText('openai', okJson), 'OK');

  await assert.rejects(
    readAiHttpResponse({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: 'bad key' }),
    }),
    /HTTP 401.*bad key/,
  );
});
