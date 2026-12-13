import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  assistantSystemPrompt,
  buildAiProjectState,
  buildChatMessages,
  createAiOperationExecutor,
  createProjectRepository,
  goalText,
  materialRange,
  normalizeMaterial,
  outlineGenerationPrompt,
  parseAssistantReply,
  PROJECT_ASSISTANT_OPERATION_TYPES,
  projectContext,
  runAssistantTurn,
  SAFE_ASSISTANT_OPERATION_TYPES,
  validateAssistantOperations,
  type AiMessage,
  type AiOperation,
  type AiProjectSource,
  type AiProjectState,
} from '../dist/index.js';

function pdfSource(overrides: Partial<AiProjectSource> = {}): AiProjectSource {
  return {
    id: 's-pdf',
    title: '教材.pdf',
    kind: 'pdf',
    pages: 5,
    outline: [],
    chapters: 0,
    subtitleCues: 0,
    transcript: '',
    ...overrides,
  };
}

function fixtureState(): AiProjectState {
  return {
    project: { id: 'p1', title: '代数' },
    chapters: [
      { id: 'c1', title: '第一章', parentId: null },
      { id: 'c2', title: '1.1', parentId: 'c1' },
    ],
    taskPoints: [],
    sources: [
      pdfSource(),
      {
        id: 's-book',
        title: '读本.epub',
        kind: 'book',
        outline: [{ chapter: '第一章' }, { chapter: '第二章' }, { chapter: '第三章' }],
        chapters: 3,
        subtitleCues: 0,
        transcript: '',
      },
      {
        id: 's-video',
        title: '课程.mp4',
        kind: 'video',
        duration: 60,
        outline: [],
        chapters: 0,
        subtitleCues: 2,
        transcript: '',
      },
    ],
  };
}

function openaiReply(content: string) {
  return { choices: [{ message: { content } }] };
}

function recordedMessage(
  seed: number,
  input: { role: 'user' | 'assistant'; text: string; operations?: unknown[]; results?: unknown[]; error?: string | null },
): AiMessage {
  const now = Date.now();
  return {
    id: 'm' + seed,
    projectId: 'p1',
    conversationId: 'conv',
    seq: seed,
    role: input.role,
    text: input.text,
    status: 'done',
    operations: (input.operations ?? []) as Record<string, unknown>[],
    results: (input.results ?? []) as AiMessage['results'],
    sourceIds: [],
    error: input.error ?? null,
    createdAt: now,
  };
}

test('解析模型 JSON 回复时兼容代码块与说明文字，非法输出给出可读错误', () => {
  assert.deepEqual(parseAssistantReply('{"reply":"好的","operations":[]}'), {
    reply: '好的',
    operations: [],
  });
  assert.deepEqual(parseAssistantReply('说明：\n```json\n{"reply":"甲","operations":[{"type":"x"}]}\n```'), {
    reply: '甲',
    operations: [{ type: 'x' }],
  });
  assert.deepEqual(parseAssistantReply('{"operations":[]}'), { reply: '', operations: [] });
  assert.throws(() => parseAssistantReply('不是 JSON'), /不是合法 JSON/);
  assert.throws(() => parseAssistantReply('[]'), /不是对象/);
  assert.throws(() => parseAssistantReply('{"reply":1,"operations":[]}'), /reply/);
  assert.throws(() => parseAssistantReply('{"reply":"x","operations":{}}'), /operations/);
  assert.throws(() => parseAssistantReply('{"other":1}'), /既没有回复也没有操作/);
});

test('校验同批章节深度与临时 id 引用，拒绝未知操作与未选中资料', () => {
  const state = fixtureState();
  const operations = validateAssistantOperations(
    [
      { type: 'chapter.create', id: 'ch-1', title: '第二章' },
      { type: 'chapter.create', id: 'ch-2', title: '2.1', parentId: 'ch-1' },
      {
        type: 'taskPoint.create',
        id: 'tp-1',
        chapterId: 'ch-2',
        title: '阅读第 1–2 页',
        taskType: 'material',
        material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } },
      },
    ],
    { state, projectId: 'p1' },
  );
  assert.equal(operations.length, 3);
  assert.equal((operations[0] as { projectId: string }).projectId, 'p1');
  assert.deepEqual((operations[2] as { material: unknown }).material, {
    sourceId: 's-pdf',
    locator: { kind: 'pages', start: 1, end: 2 },
  });

  assert.throws(
    () =>
      validateAssistantOperations(
        [
          { type: 'chapter.create', id: 'ch-1', title: '第二章' },
          { type: 'chapter.create', id: 'ch-2', title: '2.1', parentId: 'ch-1' },
          { type: 'chapter.create', id: 'ch-3', title: '2.1.1', parentId: 'ch-2' },
          { type: 'chapter.create', id: 'ch-4', title: '四级', parentId: 'ch-3' },
        ],
        { state, projectId: 'p1' },
      ),
    /最多三级/,
  );

  assert.throws(
    () => validateAssistantOperations([{ type: 'chapter.create', title: 'x', parentId: 'missing' }], { state, projectId: 'p1' }),
    /找不到父章节/,
  );
  assert.throws(
    () => validateAssistantOperations([{ type: 'chapter.create', title: 'x', extra: 1 }], { state, projectId: 'p1' }),
    /不支持的字段/,
  );
  assert.throws(
    () =>
      validateAssistantOperations(
        [
          {
            type: 'taskPoint.create',
            chapterId: 'c1',
            title: 'x',
            material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } },
          },
        ],
        { state, projectId: 'p1', sourceIds: ['s-book'] },
      ),
    /未选中的资料/,
  );
  assert.throws(
    () =>
      validateAssistantOperations(
        [
          {
            type: 'taskPoint.create',
            chapterId: 'c1',
            title: 'x',
            material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } },
          },
        ],
        { state, projectId: 'p1', blockedSourceIds: ['s-pdf'] },
      ),
    /没有可读文本/,
  );

  const nine = Array.from({ length: 9 }, (_, index) => ({ type: 'chapter.create', title: 'c' + index }));
  assert.throws(() => validateAssistantOperations(nine, { state, projectId: 'p1' }), /分批/);
});

test('chapter.update 校验同批成环与移动后超深，默认安全操作集合不开放', () => {
  const state: AiProjectState = {
    project: { id: 'p1', title: '代数' },
    chapters: [
      { id: 'c1', title: '一', parentId: null },
      { id: 'c2', title: '1.1', parentId: 'c1' },
      { id: 'c3', title: '1.1.1', parentId: 'c2' },
      { id: 'c4', title: '二', parentId: null },
    ],
    taskPoints: [],
    sources: [],
  };
  assert.throws(
    () => validateAssistantOperations([{ type: 'chapter.update', chapterId: 'c1', parentId: 'c2' }], { state, projectId: 'p1' }),
    /这个对话不允许/,
  );
  const allowed = [...SAFE_ASSISTANT_OPERATION_TYPES, 'chapter.update'] as const;
  assert.throws(
    () =>
      validateAssistantOperations([{ type: 'chapter.update', chapterId: 'c1', parentId: 'c2' }], {
        state,
        projectId: 'p1',
        allowedTypes: allowed,
      }),
    /自己的子章节/,
  );
  assert.throws(
    () =>
      validateAssistantOperations([{ type: 'chapter.update', chapterId: 'c1', parentId: 'c4' }], {
        state,
        projectId: 'p1',
        allowedTypes: allowed,
      }),
    /超过三级/,
  );
  const renamed = validateAssistantOperations([{ type: 'chapter.update', chapterId: 'c2', title: '新名字' }], {
    state,
    projectId: 'p1',
    allowedTypes: allowed,
  });
  assert.equal((renamed[0] as { title: string }).title, '新名字');
});

test('任务点资料范围按资料类型校验并可转换成仓储范围字符串', () => {
  const state = fixtureState();
  const pdf = state.sources[0];
  const book = state.sources[1];
  const video = state.sources[2];

  assert.deepEqual(normalizeMaterial(pdf, { sourceId: 's-pdf', locator: { kind: 'pages', start: 2, end: 4 } }), {
    ok: true,
    material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 2, end: 4 } },
  });
  assert.equal(normalizeMaterial(pdf, { sourceId: 's-pdf', locator: { kind: 'pages', start: 4, end: 6 } }).ok, false);
  assert.equal(normalizeMaterial(book, { sourceId: 's-book', locator: { kind: 'chapter', chapter: 2 } }).ok, true);
  assert.equal(normalizeMaterial(book, { sourceId: 's-book', locator: { kind: 'chapter', chapter: 4 } }).ok, false);
  assert.equal(normalizeMaterial(video, { sourceId: 's-video', locator: { kind: 'time', start: 10, end: 20 } }).ok, true);
  assert.equal(normalizeMaterial(video, { sourceId: 's-video', locator: { kind: 'time', start: 10, end: 70 } }).ok, false);
  assert.equal(normalizeMaterial(video, { sourceId: 's-video', locator: { kind: 'percent', percent: 90 } }).ok, true);
  assert.equal(normalizeMaterial(video, { sourceId: 's-video', locator: { kind: 'percent', percent: 120 } }).ok, false);

  assert.equal(materialRange({ sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 3 } }), '1-3');
  assert.equal(materialRange({ sourceId: 's-book', locator: { kind: 'chapter', chapter: 2 } }), '2');
  assert.equal(materialRange({ sourceId: 's-video', locator: { kind: 'time', start: 0, end: 30 } }), '0-30');
  assert.equal(materialRange({ sourceId: 's-video', locator: { kind: 'percent', percent: 90 } }), '90%');
});

test('系统提示只列出安全操作，生成目录提示包含资料、读取规则与跳过规则', () => {
  const state = fixtureState();
  const context = projectContext(state);
  assert.match(context, /代数/);
  assert.match(context, /教材\.pdf/);
  assert.match(context, /第一章/);

  const outline = outlineGenerationPrompt([state.sources[0], state.sources[2]], { instruction: '面向考试' });
  assert.match(outline, /source\.read/);
  assert.match(outline, /最多三级/);
  assert.match(outline, /跳过/);
  assert.match(outline, /面向考试/);
  assert.match(outline, /s-pdf/);
  assert.match(outline, /s-video/);
  assert.doesNotMatch(outline, /s-book/);

  const prompt = assistantSystemPrompt(context);
  assert.match(prompt, /chapter\.create/);
  assert.match(prompt, /taskPoint\.create/);
  assert.match(prompt, /source\.read/);
  assert.doesNotMatch(prompt, /chapter\.update/);

  const restricted = assistantSystemPrompt(context, { operations: ['chapter.create'] });
  assert.match(restricted, /chapter\.create/);
  assert.doesNotMatch(restricted, /taskPoint\.create/);
});

test('历史消息转换保留操作与执行结果，只回放最近一次读取正文', () => {
  const history: AiMessage[] = [
    recordedMessage(1, { role: 'user', text: '读资料' }),
    recordedMessage(2, {
      role: 'assistant',
      text: '正在读取',
      operations: [{ type: 'source.read', sourceId: 's-pdf' }],
      results: [
        { index: 0, type: 'source.read', label: '读取资料', ok: true, code: null, message: '读取资料成功：第 1 页', text: '旧的正文' },
      ],
    }),
    recordedMessage(3, {
      role: 'user',
      text: '继续',
    }),
    recordedMessage(4, {
      role: 'assistant',
      text: '第二次读取',
      results: [
        { index: 0, type: 'source.read', label: '读取资料', ok: true, code: null, message: '读取资料成功：第 2 页', text: '新的正文' },
      ],
    }),
    recordedMessage(5, { role: 'assistant', text: '', error: '失败消息' }),
  ];
  const messages = buildChatMessages(history);
  const flattened = JSON.stringify(messages);
  assert.match(flattened, /项目操作执行结果/);
  assert.match(flattened, /新的正文/);
  assert.doesNotMatch(flattened, /旧的正文/);
  assert.doesNotMatch(flattened, /失败消息/);
  // 两条用户消息 + 两次执行结果回填。
  assert.equal(messages.filter((message) => message.role === 'user').length, 4);
});

test('多轮循环：非法 JSON 修复一次、执行结果回填并在无操作时结束', async () => {
  const state = fixtureState();
  const replies = [
    openaiReply('这不是 JSON'),
    openaiReply(
      JSON.stringify({
        reply: '先建目录',
        operations: [
          { type: 'chapter.create', id: 'ch-1', title: '第二章' },
          {
            type: 'taskPoint.create',
            id: 'tp-1',
            chapterId: 'ch-1',
            title: '阅读第 1–2 页',
            material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } },
          },
        ],
      }),
    ),
    openaiReply(JSON.stringify({ reply: '目录已生成', operations: [] })),
  ];
  const requests: { messages: unknown }[] = [];
  const executed: AiOperation[] = [];
  const recorded: AiMessage[] = [];
  const result = await runAssistantTurn({
    provider: { id: 'p', name: 'p', kind: 'openai', baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
    transport: async (request) => {
      requests.push(request.body as { messages: unknown });
      return replies.shift();
    },
    state,
    projectId: 'p1',
    conversationId: 'conv',
    history: [recordedMessage(1, { role: 'user', text: '按资料生成目录' })],
    execute: async (operation, refs) => {
      executed.push(operation);
      if (operation.type === 'chapter.create') {
        if (operation.id) refs.set(operation.id, 'real-c1');
        return { ok: true, result: { chapter: { id: 'real-c1', title: operation.title } } };
      }
      if (operation.type === 'taskPoint.create') {
        assert.equal(operation.chapterId, 'ch-1');
        assert.equal(refs.get('ch-1'), 'real-c1');
        return { ok: true, result: { taskPoint: { id: 'real-tp1', title: operation.title } } };
      }
      return { ok: false, error: 'unexpected' };
    },
    read: async () => ({ ok: true, text: '', locator: { kind: 'pages', start: 1, end: 1 }, label: '', chapter: null, chars: 0, totalChars: 0, truncated: false, nextOffset: null, notice: '' }),
    record: async (input) => {
      const message = recordedMessage(recorded.length + 2, {
        role: input.role,
        text: input.text ?? '',
        operations: input.operations,
        results: input.results,
        error: input.error,
      });
      recorded.push(message);
      return message;
    },
  });

  assert.equal(result.status, 'done');
  assert.equal(requests.length, 3);
  assert.equal(executed.length, 2);
  assert.match(JSON.stringify(requests[1].messages), /上一条回复无法解析/);
  assert.match(JSON.stringify(requests[2].messages), /创建章节成功/);
  assert.match(JSON.stringify(requests[2].messages), /创建任务点成功/);
  assert.equal(recorded.length, 2);
  assert.equal(recorded[0].results?.[0].ok, true);
  assert.equal(result.messages.length, 2);
});

test('操作超限时请求分批一次，写失败中止同批后续写入', async () => {
  const state = fixtureState();
  const tooMany = Array.from({ length: 9 }, (_, index) => ({ type: 'chapter.create', title: 'c' + index }));
  const replies = [
    openaiReply(JSON.stringify({ reply: '一次给完', operations: tooMany })),
    openaiReply(
      JSON.stringify({
        reply: '建两个',
        operations: [
          { type: 'chapter.create', title: '甲' },
          { type: 'chapter.create', title: '乙' },
        ],
      }),
    ),
    openaiReply(JSON.stringify({ reply: '结束', operations: [] })),
  ];
  const requests: { messages: unknown }[] = [];
  let executions = 0;
  const result = await runAssistantTurn({
    provider: { id: 'p', name: 'p', kind: 'openai', baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
    transport: async (request) => {
      requests.push(request.body as { messages: unknown });
      return replies.shift();
    },
    state,
    projectId: 'p1',
    conversationId: 'conv',
    history: [],
    execute: async () => {
      executions += 1;
      return { ok: false, code: 'BOOM', error: '创建失败' };
    },
    read: async () => {
      throw new Error('unused');
    },
    record: async (input) => recordedMessage(executions + 2, { role: input.role, text: input.text ?? '', results: input.results }),
  });

  assert.equal(result.status, 'done');
  assert.equal(requests.length, 3);
  assert.equal(executions, 1);
  assert.match(JSON.stringify(requests[1].messages), /分批/);
  const batch = result.messages[0];
  assert.equal(batch.results.length, 2);
  assert.equal(batch.results[0].ok, false);
  assert.equal(batch.results[1].code, 'SKIPPED');
});

test('无文字资料在同轮被跳过，后续为它创建任务点会被校验拒绝', async () => {
  const state = fixtureState();
  const replies = [
    openaiReply(
      JSON.stringify({
        reply: '先读资料',
        operations: [{ type: 'source.read', sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } }],
      }),
    ),
    openaiReply(
      JSON.stringify({
        reply: '建任务点',
        operations: [
          {
            type: 'taskPoint.create',
            chapterId: 'c1',
            title: '阅读',
            material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } },
          },
        ],
      }),
    ),
    openaiReply(JSON.stringify({ reply: '明白了，跳过这份资料', operations: [] })),
  ];
  const requests: { messages: unknown }[] = [];
  const recorded: AiMessage[] = [];
  let executes = 0;
  const result = await runAssistantTurn({
    provider: { id: 'p', name: 'p', kind: 'openai', baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
    transport: async (request) => {
      requests.push(request.body as { messages: unknown });
      return replies.shift();
    },
    state,
    projectId: 'p1',
    conversationId: 'conv',
    history: [],
    execute: async () => {
      executes += 1;
      return { ok: true };
    },
    read: async () => ({ ok: false, code: 'NO_TEXT_LAYER', error: '「教材.pdf」第 1–2 页没有文字层' }),
    record: async (input) => {
      const message = recordedMessage(recorded.length + 1, {
        role: input.role,
        text: input.text ?? '',
        results: input.results,
      });
      recorded.push(message);
      return message;
    },
  });

  assert.equal(result.status, 'done');
  assert.equal(executes, 0);
  assert.equal(recorded[0].results[0].code, 'NO_TEXT_LAYER');
  assert.match(JSON.stringify(requests[2].messages), /没有可读文本/);
  assert.equal(requests.length, 3);
});

test('同批读取失败后不再为同一资料创建任务点，无字幕视频也不能建任务点', async () => {
  const state = fixtureState();
  const videoState: AiProjectState = {
    ...state,
    sources: [
      ...state.sources,
      {
        id: 's-silent',
        title: '无字幕课程.mp4',
        kind: 'video',
        duration: 60,
        outline: [],
        chapters: 0,
        subtitleCues: 0,
        transcript: '',
      },
    ],
  };
  assert.throws(
    () =>
      validateAssistantOperations(
        [
          {
            type: 'taskPoint.create',
            chapterId: 'c1',
            title: '观看课程',
            material: { sourceId: 's-silent', locator: { kind: 'time', start: 0, end: 30 } },
          },
        ],
        { state: videoState, projectId: 'p1' },
      ),
    /没有可读文本/,
  );

  const replies = [
    openaiReply(
      JSON.stringify({
        reply: '先读资料再建任务点',
        operations: [
          { type: 'source.read', sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } },
          {
            type: 'taskPoint.create',
            chapterId: 'c1',
            title: '阅读讲义的被扫描页面',
            material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } },
          },
        ],
      }),
    ),
    openaiReply(JSON.stringify({ reply: '明白了', operations: [] })),
  ];
  let executes = 0;
  const result = await runAssistantTurn({
    provider: { id: 'p', name: 'p', kind: 'openai', baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
    transport: async () => replies.shift(),
    state,
    projectId: 'p1',
    conversationId: 'conv',
    history: [recordedMessage(1, { role: 'user', text: '按资料生成目录' })],
    execute: async () => {
      executes += 1;
      return { ok: true };
    },
    read: async () => ({ ok: false, code: 'NO_TEXT_LAYER', error: '「教材.pdf」没有文字层' }),
    record: async (input) => recordedMessage(2, {
      role: input.role,
      text: input.text ?? '',
      results: input.results,
    }),
  });

  assert.equal(result.status, 'done');
  assert.equal(executes, 0);
  assert.equal(result.messages[0].results[1].code, 'UNREADABLE_SOURCE');
});

test('分块读取结果把 nextOffset 回填给模型', async () => {
  const state = fixtureState();
  const replies = [
    openaiReply(
      JSON.stringify({
        reply: '先读第一块',
        operations: [{ type: 'source.read', sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 2 } }],
      }),
    ),
    openaiReply(JSON.stringify({ reply: '继续读下一块', operations: [] })),
  ];
  const requests: { messages: unknown }[] = [];
  const recorded: AiMessage[] = [];
  const result = await runAssistantTurn({
    provider: { id: 'p', name: 'p', kind: 'openai', baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
    transport: async (request) => {
      requests.push(request.body as { messages: unknown });
      return replies.shift();
    },
    state,
    projectId: 'p1',
    conversationId: 'conv',
    history: [recordedMessage(1, { role: 'user', text: '读完整份讲义' })],
    execute: async () => ({ ok: true }),
    read: async (operation) => ({
      ok: true,
      text: '前 6000 字',
      locator: operation.locator,
      label: '第 1–2 页',
      chapter: null,
      chars: 6000,
      totalChars: 12000,
      truncated: true,
      nextOffset: 6000,
      notice: '内容较长，本次只返回 6000 字；继续读取请传 offset: 6000。',
    }),
    record: async (input) => {
      const message = recordedMessage(recorded.length + 1, {
        role: input.role,
        text: input.text ?? '',
        results: input.results,
      });
      recorded.push(message);
      return message;
    },
  });

  assert.equal(result.status, 'done');
  assert.match(recorded[0].results[0].message, /offset: 6000/);
  assert.match(JSON.stringify(requests[1].messages), /offset: 6000/);
});

test('真实 Turso 上执行 AI 生成目录批次，章节层级与资料范围写回仓储', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db);
    await repo.migrate();
    const project = await repo.createProject({ title: '代数' });
    const sourceId = await repo.importSource(project.id, async (id) => ({ filename: `${id}.pdf`, size: 10 }));
    await repo.cover(project.id, sourceId, { pages: 5 }, 0);

    const workspace = await repo.workspace(project.id);
    const state = buildAiProjectState(project, workspace);
    const operations = validateAssistantOperations(
      [
        { type: 'chapter.create', id: 'ch-1', title: '第一章 行列式' },
        { type: 'chapter.create', id: 'ch-2', title: '1.1 定义', parentId: 'ch-1' },
        {
          type: 'taskPoint.create',
          id: 'tp-1',
          chapterId: 'ch-2',
          title: '阅读第 1–2 页',
          material: { sourceId, locator: { kind: 'pages', start: 1, end: 2 } },
        },
      ],
      { state, projectId: project.id },
    );

    const execute = createAiOperationExecutor(repo, project.id);
    const refs = new Map<string, string>();
    for (const operation of operations) {
      const outcome = await execute(operation, refs);
      assert.equal(outcome.ok, true, outcome.error);
    }
    assert.equal(refs.get('ch-1')?.length, 36);

    const view = await repo.workspace(project.id);
    assert.deepEqual(view.chapters.map((chapter) => [chapter.title, chapter.depth]), [
      ['第一章 行列式', 1],
      ['1.1 定义', 2],
    ]);
    assert.equal(view.tasks.length, 1);
    assert.equal(view.tasks[0].source_id, sourceId);
    assert.equal(goalText(view.tasks[0]), '1-2');

    // 编辑章节（安全集合之外的操作由调用方显式决定是否开放）。
    const update = await execute(
      { type: 'chapter.update', projectId: project.id, chapterId: refs.get('ch-2') as string, title: '1.1 行列式的定义' },
      refs,
    );
    assert.equal(update.ok, true);
    assert.equal((await repo.workspace(project.id)).chapters[1].title, '1.1 行列式的定义');
  } finally {
    await db.close?.();
  }
});

test('真实 Turso 上多轮循环：修复 JSON、读取资料、写入目录并持久化消息', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db);
    await repo.migrate();
    const project = await repo.createProject({ title: '代数' });
    const sourceId = await repo.importSource(project.id, async (id) => ({ filename: `${id}.pdf`, size: 10 }));
    await repo.cover(project.id, sourceId, { pages: 2 }, 0);
    const conversation = await repo.createConversation(project.id);
    await repo.appendMessage(project.id, conversation.id, { role: 'user', text: '按资料生成目录' });
    const history = await repo.listMessages(project.id, conversation.id);

    const replies = [
      openaiReply('这不是 JSON'),
      openaiReply(
        JSON.stringify({
          reply: '先读资料',
          operations: [{ type: 'source.read', sourceId, locator: { kind: 'pages', start: 1, end: 2 } }],
        }),
      ),
      openaiReply(
        JSON.stringify({
          reply: '写入目录',
          operations: [
            { type: 'chapter.create', id: 'ch-1', title: '第一章' },
            {
              type: 'taskPoint.create',
              id: 'tp-1',
              chapterId: 'ch-1',
              title: '阅读第 1–2 页',
              material: { sourceId, locator: { kind: 'pages', start: 1, end: 2 } },
            },
          ],
        }),
      ),
      openaiReply(JSON.stringify({ reply: '目录已生成', operations: [] })),
    ];
    const requests: { messages: unknown }[] = [];
    let reads = 0;
    const result = await runAssistantTurn({
      provider: { id: 'p', name: 'p', kind: 'openai', baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
      transport: async (request) => {
        requests.push(request.body as { messages: unknown });
        return replies.shift();
      },
      state: buildAiProjectState(project, await repo.workspace(project.id)),
      getState: async () => buildAiProjectState(
        (await repo.getProject(project.id)) ?? project,
        await repo.workspace(project.id),
      ),
      projectId: project.id,
      conversationId: conversation.id,
      history,
      execute: createAiOperationExecutor(repo, project.id),
      read: async (operation) => {
        reads += 1;
        return {
          ok: true,
          text: '[第 1 页]\nEigenvalue Linear Algebra',
          locator: operation.locator,
          label: '第 1–2 页',
          chapter: null,
          chars: 36,
          totalChars: 36,
          truncated: false,
          nextOffset: null,
          notice: '',
        };
      },
      record: (input) => repo.appendMessage(project.id, conversation.id, input),
    });

    assert.equal(result.status, 'done');
    assert.equal(reads, 1);
    assert.equal(requests.length, 4);
    assert.match(JSON.stringify(requests[1].messages), /无法解析/);
    assert.match(JSON.stringify(requests[2].messages), /Eigenvalue Linear Algebra/);
    const view = await repo.workspace(project.id);
    assert.equal(view.chapters.length, 1);
    assert.equal(view.tasks.length, 1);
    assert.equal(goalText(view.tasks[0]), '1-2');
    const messages = await repo.listMessages(project.id, conversation.id);
    assert.equal(messages.length, 4);
    assert.equal(messages[1].operations.length, 1);
    assert.equal(messages[2].operations.length, 2);
    assert.equal(messages[3].text, '目录已生成');
  } finally {
    await db.close?.();
  }
});

test('AI 可创建牌组/测验任务点并在同批批量写入卡片与三类题目', () => {
  const state: AiProjectState = {
    ...fixtureState(),
    taskPoints: [
      { id: 'tp-deck', chapterId: 'c1', title: '核心词牌组', taskType: 'deck', sourceId: null, completed: false },
      { id: 'tp-quiz', chapterId: 'c1', title: '章节测验', taskType: 'quiz', sourceId: null, completed: false },
      { id: 'tp-mat', chapterId: 'c1', title: '阅读任务', taskType: 'material', sourceId: 's-pdf', completed: false },
    ],
  };
  const validQuestion = {
    type: 'single',
    prompt: '行列式是什么？',
    options: ['按一定顺序排列的数表', '一组方程'],
    answer: [0],
    explanation: '行列式的定义。',
  };
  const operations = validateAssistantOperations(
    [
      { type: 'taskPoint.create', id: 'tp-new-deck', chapterId: 'c1', title: '新牌组', taskType: 'deck' },
      {
        type: 'card.createMany',
        taskPointId: 'tp-new-deck',
        cards: [
          { front: '什么是行列式？', back: '按一定顺序排列的数表', basis: '第 2 页' },
          { front: ' 互换两行呢？ ', back: '变号', basis: ' 第 3 页 ' },
        ],
      },
      { type: 'taskPoint.create', id: 'tp-new-quiz', chapterId: 'c1', title: '新测验', taskType: 'quiz' },
      {
        type: 'quiz.createMany',
        taskPointId: 'tp-new-quiz',
        questions: [
          validQuestion,
          {
            type: 'multiple',
            prompt: '哪些是行列式性质？',
            options: ['互换两行变号', '转置不变', '每行同乘常数行列式不变'],
            answer: [1, 0],
            explanation: '前两项正确。',
          },
          { type: 'boolean', prompt: '行列式互换两行会变号。', answer: true, explanation: '互换两行时行列式变号。' },
        ],
      },
      {
        type: 'card.createMany',
        taskPointId: 'tp-deck',
        cards: [{ front: '已有牌组卡', back: '答案', basis: '第一章' }],
      },
    ],
    { state, projectId: 'p1', allowedTypes: PROJECT_ASSISTANT_OPERATION_TYPES },
  );
  assert.equal(operations.length, 5);
  const createdDeck = operations[0] as { taskType: string; material?: unknown };
  assert.equal(createdDeck.taskType, 'deck');
  assert.equal('material' in createdDeck, false);
  const cardsOp = operations[1] as { cards: Array<{ front: string; basis: string }> };
  assert.deepEqual(cardsOp.cards[1], { front: '互换两行呢？', back: '变号', basis: '第 3 页' });
  const questionsOp = operations[3] as {
    questions: Array<{ type: string; options: string[]; answer: number[] }>;
  };
  assert.deepEqual(questionsOp.questions[1].answer, [0, 1]);
  assert.deepEqual(questionsOp.questions[2], {
    type: 'boolean',
    prompt: '行列式互换两行会变号。',
    options: ['正确', '错误'],
    answer: [0],
    explanation: '互换两行时行列式变号。',
  });

  // 牌组/测验任务点不能带资料范围，资料任务点必须给 material。
  assert.throws(
    () => validateAssistantOperations(
      [{
        type: 'taskPoint.create', chapterId: 'c1', title: 'x', taskType: 'deck',
        material: { sourceId: 's-pdf', locator: { kind: 'pages', start: 1, end: 1 } },
      }],
      { state, projectId: 'p1' },
    ),
    /牌组任务点不需要资料范围/,
  );
  assert.throws(
    () => validateAssistantOperations(
      [{ type: 'taskPoint.create', chapterId: 'c1', title: 'x' }],
      { state, projectId: 'p1' },
    ),
    /资料任务点需要 material/,
  );
  assert.throws(
    () => validateAssistantOperations(
      [{ type: 'taskPoint.create', chapterId: 'c1', title: 'x', taskType: 'essay' }],
      { state, projectId: 'p1' },
    ),
    /taskType 只能是/,
  );
});

test('批量卡片与题目逐项校验，任一项非法整批拒绝', () => {
  const state: AiProjectState = {
    ...fixtureState(),
    taskPoints: [
      { id: 'tp-deck', chapterId: 'c1', title: '核心词牌组', taskType: 'deck', sourceId: null, completed: false },
      { id: 'tp-quiz', chapterId: 'c1', title: '章节测验', taskType: 'quiz', sourceId: null, completed: false },
      { id: 'tp-mat', chapterId: 'c1', title: '阅读任务', taskType: 'material', sourceId: 's-pdf', completed: false },
    ],
  };
  const allowed = { state, projectId: 'p1', allowedTypes: PROJECT_ASSISTANT_OPERATION_TYPES };
  const card = { front: '一', back: '二', basis: '第 1 页' };
  assert.throws(() => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'tp-deck' }], allowed), /缺少字段|cards/);
  assert.throws(() => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [] }], allowed), /卡片/);
  assert.throws(() => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'tp-mat', cards: [card] }], allowed), /牌组/);
  assert.throws(() => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'missing', cards: [card] }], allowed), /找不到/);
  assert.throws(() => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [{ front: '一', back: '二' }] }], allowed), /依据/);
  assert.throws(() => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [{ ...card, front: ' ' }] }], allowed), /正面/);
  assert.throws(() => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [{ ...card, hint: '多余' }] }], allowed), /不支持的字段/);
  assert.throws(
    () => validateAssistantOperations(
      [{ type: 'card.createMany', taskPointId: 'tp-deck', cards: Array.from({ length: 51 }, () => card) }],
      allowed,
    ),
    /最多/,
  );

  const question = {
    type: 'single',
    prompt: '题干？',
    options: ['甲', '乙'],
    answer: [0],
    explanation: '解析。',
  };
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz' }], allowed), /缺少字段|questions/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [] }], allowed), /题目/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-mat', questions: [question] }], allowed), /测验/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'missing', questions: [question] }], allowed), /找不到/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, prompt: '' }] }], allowed), /题干/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, options: ['甲'] }] }], allowed), /选项/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, answer: [] }] }], allowed), /答案|正确/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, answer: [0, 1] }] }], allowed), /单选|唯一/);
  assert.throws(
    () => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, type: 'multiple' }] }], allowed),
    /至少两个|多选/,
  );
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, explanation: ' ' }] }], allowed), /解析/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, type: 'essay' }] }], allowed), /题型/);
  assert.throws(() => validateAssistantOperations([{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: [{ ...question, hint: '多余' }] }], allowed), /不支持的字段/);
  assert.throws(
    () => validateAssistantOperations(
      [{ type: 'quiz.createMany', taskPointId: 'tp-quiz', questions: Array.from({ length: 21 }, () => question) }],
      allowed,
    ),
    /最多/,
  );

  // 默认安全操作集合不开放批量生成，项目助手集合开放且提示词列出。
  assert.throws(
    () => validateAssistantOperations([{ type: 'card.createMany', taskPointId: 'tp-deck', cards: [card] }], { state, projectId: 'p1' }),
    /这个对话不允许/,
  );
  const prompt = assistantSystemPrompt(projectContext(state), { operations: PROJECT_ASSISTANT_OPERATION_TYPES });
  assert.match(prompt, /card\.createMany/);
  assert.match(prompt, /quiz\.createMany/);
  assert.match(prompt, /basis/);
});

test('真实 Turso：AI 批量生成卡片去重、写入三类题目，生成内容可复习与作答', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db);
    await repo.migrate();
    const project = await repo.createProject({ title: '代数' });
    const chapterId = await repo.chapter(project.id, '第一章');
    const state = buildAiProjectState(project, await repo.workspace(project.id));
    const operations = validateAssistantOperations(
      [
        { type: 'taskPoint.create', id: 'tp-d', chapterId, title: '行列式牌组', taskType: 'deck' },
        {
          type: 'card.createMany',
          taskPointId: 'tp-d',
          cards: [
            { front: '什么是行列式？', back: '按一定顺序排列的数表', basis: '第 2 页' },
            { front: '什么是行列式？', back: '按一定顺序排列的数表', basis: '第 2 页' },
            { front: '互换两行会怎样？', back: '符号变为相反数', basis: '第 3 页' },
          ],
        },
        { type: 'taskPoint.create', id: 'tp-q', chapterId, title: '行列式测验', taskType: 'quiz' },
        {
          type: 'quiz.createMany',
          taskPointId: 'tp-q',
          questions: [
            { type: 'single', prompt: '行列式是什么？', options: ['数表', '方程'], answer: [0], explanation: '定义。' },
            { type: 'multiple', prompt: '哪些正确？', options: ['互换变号', '转置不变', '同乘常数不变'], answer: [1, 0], explanation: '前两项。' },
            { type: 'boolean', prompt: '互换两行会变号。', answer: true, explanation: '会变号。' },
          ],
        },
      ],
      { state, projectId: project.id, allowedTypes: PROJECT_ASSISTANT_OPERATION_TYPES },
    );
    const execute = createAiOperationExecutor(repo, project.id);
    const refs = new Map<string, string>();
    const outcomes = [];
    for (const operation of operations) {
      const outcome = await execute(operation, refs);
      assert.equal(outcome.ok, true, outcome.error);
      outcomes.push(outcome);
    }
    assert.equal(outcomes[1].result?.deck?.title, '行列式牌组');
    assert.equal(outcomes[1].result?.cards?.length, 2);
    assert.equal(outcomes[1].result?.skipped, 1);
    assert.equal(outcomes[3].result?.questions?.length, 3);

    const view = await repo.workspace(project.id);
    assert.equal(view.decks.length, 1);
    assert.equal(view.cards.length, 2);
    assert.ok(view.cards.every((card) => card.basis));
    assert.equal(view.quizzes.length, 1);
    assert.deepEqual(view.quizzes[0].questions.map((q) => q.type), ['single', 'multiple', 'boolean']);
    assert.deepEqual(view.quizzes[0].questions[1].answer, [0, 1]);
    assert.deepEqual(view.quizzes[0].questions[2].options, ['正确', '错误']);
    assert.deepEqual(view.quizzes[0].questions[2].answer, [0]);

    // 生成的卡片可修正依据并正常复习，全部复习后牌组任务点自动完成。
    const firstCard = view.cards[0];
    const edited = await repo.updateCard(project.id, firstCard.id, { basis: '第 2 页（已核对）' });
    assert.equal(edited.basis, '第 2 页（已核对）');
    await repo.reviewCard(project.id, firstCard.id, 3);
    const second = await repo.reviewCard(project.id, view.cards[1].id, 3);
    assert.ok(second.taskPointCompleted);

    // 生成的题目可正常作答判分。
    const quiz = view.quizzes[0];
    const attempt = await repo.submitQuiz(project.id, quiz.id, Object.fromEntries(
      quiz.questions.map((question) => [question.id, question.answer]),
    ));
    assert.equal(attempt.score, 3);

    // 执行层再校验：绕过协议层传入残缺批次时整批拒绝，不留半批内容。
    const rejectedQuiz = await execute(
      {
        type: 'quiz.createMany', projectId: project.id, taskPointId: refs.get('tp-q') as string,
        questions: [
          { type: 'single', prompt: '好题？', options: ['甲', '乙'], answer: [0], explanation: '解析。' },
          { type: 'single', prompt: '坏题？', options: ['甲', '乙'], answer: [0], explanation: '' },
        ],
      } as AiOperation,
      refs,
    );
    assert.equal(rejectedQuiz.ok, false);
    assert.equal((await repo.workspace(project.id)).quizzes[0].questions.length, 3);
    const rejectedCards = await execute(
      {
        type: 'card.createMany', projectId: project.id, taskPointId: refs.get('tp-d') as string,
        cards: [{ front: '新卡', back: '答案', basis: ' ' }],
      } as AiOperation,
      refs,
    );
    assert.equal(rejectedCards.ok, false);
    assert.equal((await repo.workspace(project.id)).cards.length, 2);
  } finally {
    await db.close?.();
  }
});

test('真实 Turso 多轮循环：AI 一批建牌组/测验并写入，回报计数且可一步撤销', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db);
    await repo.migrate();
    const project = await repo.createProject({ title: '代数', permissionMode: 'trust' });
    const conversationId = (await repo.createConversation(project.id)).id;
    await repo.appendMessage(project.id, conversationId, { role: 'user', text: '根据第一章生成牌组和测验' });
    const getState = async () => buildAiProjectState(
      (await repo.getProject(project.id)) ?? project,
      await repo.workspace(project.id),
    );
    const replies = [
      openaiReply(JSON.stringify({
        reply: '生成牌组和测验',
        operations: [
          { type: 'chapter.create', id: 'ch-1', title: '第一章' },
          { type: 'taskPoint.create', id: 'tp-d', chapterId: 'ch-1', title: '行列式牌组', taskType: 'deck' },
          {
            type: 'card.createMany',
            taskPointId: 'tp-d',
            cards: [{ front: '什么是行列式？', back: '按一定顺序排列的数表', basis: '第 2 页' }],
          },
          { type: 'taskPoint.create', id: 'tp-q', chapterId: 'ch-1', title: '行列式测验', taskType: 'quiz' },
          {
            type: 'quiz.createMany',
            taskPointId: 'tp-q',
            questions: [{ type: 'single', prompt: '行列式是什么？', options: ['数表', '方程'], answer: [0], explanation: '定义。' }],
          },
        ],
      })),
      openaiReply(JSON.stringify({ reply: '已生成', operations: [] })),
    ];
    const requests: { messages: unknown }[] = [];
    const result = await runAssistantTurn({
      provider: { id: 'p', name: 'p', kind: 'openai', baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' },
      transport: async (request) => {
        requests.push(request.body as { messages: unknown });
        return replies.shift();
      },
      state: await getState(),
      getState,
      projectId: project.id,
      conversationId,
      history: await repo.listMessages(project.id, conversationId),
      execute: createAiOperationExecutor(repo, project.id),
      read: async () => { throw new Error('不应读取'); },
      record: (input) => repo.appendMessage(project.id, conversationId, input),
      recordBatch: (mode, plan) => repo.recordAiBatch(project.id, conversationId, mode, plan),
    });
    assert.equal(result.status, 'done', result.error);
    const batch = result.messages[0];
    assert.match(batch.results[2].message, /新增 1 张卡片/);
    assert.match(batch.results[4].message, /新增 1 道题（单选 1 道）/);
    assert.match(JSON.stringify(requests[1].messages), /新增 1 张卡片/);

    const view = await repo.workspace(project.id);
    assert.equal(view.chapters.length, 1);
    assert.equal(view.decks.length, 1);
    assert.equal(view.cards.length, 1);
    assert.equal(view.quizzes.length, 1);
    assert.equal(view.quizzes[0].questions.length, 1);

    const undone = await repo.undoAiMessage(project.id, conversationId, batch.id);
    assert.ok((undone.undoRestored ?? 0) > 0);
    const cleared = await repo.workspace(project.id);
    assert.equal(cleared.chapters.length, 0);
    assert.equal(cleared.tasks.length, 0);
    assert.equal(cleared.decks.length, 0);
    assert.equal(cleared.cards.length, 0);
    assert.equal(cleared.quizzes.length, 0);
  } finally {
    await db.close?.();
  }
});
