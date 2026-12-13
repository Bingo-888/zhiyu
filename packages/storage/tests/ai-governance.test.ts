import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase, buildAiProjectState, createAiOperationExecutor,
  createProjectRepository, resumeAssistantBatch, runAssistantTurn,
  type AiMessageInput, type AiProvider, type RunAssistantTurnOptions,
} from '../dist/index.js';

const provider: AiProvider = { id: 'p', name: 'Mock', kind: 'openai', baseUrl: 'http://127.0.0.1:8899/v1', apiKey: 'mock', model: 'mock' };
const response = (content: string) => ({ choices: [{ message: { content } }] });

test('逐次确认只执行安全前缀，重建仓储后可以确认删除并撤销', async (t) => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  t.after(() => db.close?.());
  let repo = createProjectRepository(db);
  await repo.migrate();
  const project = await repo.createProject({ title: '几何' });
  const projectId = project.id;
  const conversationId = (await repo.createConversation(projectId)).id;
  const target = await repo.chapter(projectId, '待删除');
  const state = () => repo.workspace(projectId).then((view) => buildAiProjectState(project, view));
  const options = (): Pick<RunAssistantTurnOptions, 'projectId' | 'execute' | 'read' | 'resolvePending' | 'record' | 'recordBatch'> => ({
    projectId,
    execute: createAiOperationExecutor(repo, projectId),
    read: async () => { throw new Error('不应读取'); },
    resolvePending: (id, resolve) => repo.resolvePendingAiMessage(projectId, conversationId, id, resolve),
    record: (input: AiMessageInput) => repo.appendMessage(projectId, conversationId, input),
    recordBatch: (mode, plan) => repo.recordAiBatch(projectId, conversationId, mode, plan),
  });
  const turn = await runAssistantTurn({
    ...options(), conversationId, state: await state(), history: [],
    provider,
    transport: async () => response(JSON.stringify({ reply: '调整目录', operations: [
      { type: 'chapter.create', id: 'prefix', title: '新增' },
      { type: 'chapter.delete', chapterId: target },
      { type: 'chapter.create', parentId: 'prefix', title: '后续' },
    ] })),
  });
  assert.equal(turn.status, 'pending');
  const id = turn.messages[0].id;
  assert.deepEqual((await repo.workspace(projectId)).chapters.map((row) => row.title), ['待删除', '新增']);
  repo = createProjectRepository(db);
  assert.equal((await repo.listMessages(projectId, conversationId))[0].status, 'pending');
  const resolved = await resumeAssistantBatch({ ...options(), state: await state() }, id, true);
  assert.equal(resolved.status, 'done');
  assert.deepEqual((await repo.workspace(projectId)).chapters.map((row) => row.title), ['新增', '后续']);
  assert.equal(await repo.latestAiUndoMessageId(projectId), id);
  const undone = await repo.undoAiMessage(projectId, conversationId, id);
  assert.equal(undone.undoRestored, 3);
  assert.deepEqual((await repo.workspace(projectId)).chapters.map((row) => row.title), ['待删除']);
  assert.equal((await repo.listMessages(projectId, conversationId))[0].undoneAt, undone.undoneAt);
  assert.equal(await repo.latestAiUndoMessageId(projectId), null);
});

test('真实 Turso：取消跨父移动、审核不可读时拒绝、信任直接执行，并阻止跨对话撤销旧批次和孤儿', async (t) => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  t.after(() => db.close?.());
  const repo = createProjectRepository(db);
  await repo.migrate();
  const { id: projectId } = await repo.createProject({ title: '拓扑' });
  const other = await repo.createProject({ title: '其他项目' });
  const first = (await repo.createConversation(projectId)).id;
  const second = (await repo.createConversation(projectId)).id;
  const root = await repo.chapter(projectId, '根');
  const target = await repo.chapter(projectId, '子章节');
  const state = async () => {
    const project = await repo.getProject(projectId);
    assert.ok(project);
    return buildAiProjectState(project, await repo.workspace(projectId));
  };
  const batch = async (conversationId: string, operations: Record<string, unknown>[], review?: string, onReview?: () => Promise<unknown>) => {
    const responses = [JSON.stringify({ reply: '规划', operations }), ...(review === undefined ? [] : [review]), '{"reply":"完成","operations":[]}'];
    let calls = 0;
    const options: RunAssistantTurnOptions = {
      projectId, conversationId, state: await state(), getState: state, history: [], provider,
      execute: createAiOperationExecutor(repo, projectId),
      read: async () => { throw new Error('不应读取'); },
      record: (input) => repo.appendMessage(projectId, conversationId, input),
      recordBatch: (mode, plan) => repo.recordAiBatch(projectId, conversationId, mode, plan),
      resolvePending: (id, resolve) => repo.resolvePendingAiMessage(projectId, conversationId, id, resolve),
      transport: async () => {
        if (calls === 1 && review !== undefined) await onReview?.();
        return response(responses[calls++] ?? '');
      },
    };
    const result = await runAssistantTurn(options);
    return { message: result.messages[0], calls, options };
  };
  const move = { type: 'chapter.update', chapterId: target, parentId: root };
  const pending = await batch(first, [move]);
  assert.equal(pending.message.status, 'pending');
  const cancelled = await resumeAssistantBatch(pending.options, pending.message.id, false);
  assert.equal(cancelled.results[0].code, 'CANCELLED');
  await assert.rejects(resumeAssistantBatch(pending.options, pending.message.id, true), /已经处理/);
  assert.equal((await state()).chapters.find((c) => c.id === target)?.parentId, null);

  await repo.setProjectPermissionMode(projectId, 'review');
  assert.equal((await repo.getProject(other.id))?.permissionMode, 'confirm');
  const rejected = await batch(first, [move], '这不是 JSON');
  assert.equal(rejected.calls, 2);
  assert.equal(rejected.message.review?.approved, false);
  assert.equal(rejected.message.results[0].code, 'REVIEW_REJECTED');
  assert.equal((await state()).chapters.find((c) => c.id === target)?.parentId, null);
  await assert.rejects(batch(first, [move], '{"approved":true,"reason":"与请求一致"}',
    () => repo.setProjectPermissionMode(projectId, 'confirm')), /项目权限模式已变化/);
  assert.equal((await state()).chapters.find((c) => c.id === target)?.parentId, null);
  await repo.setProjectPermissionMode(projectId, 'review');
  const approved = await batch(first, [move], '{"approved":true,"reason":"与请求一致"}');
  assert.equal(approved.calls, 3);
  assert.equal(approved.message.review?.approved, true);
  assert.equal((await state()).chapters.find((c) => c.id === target)?.parentId, root);

  await repo.setProjectPermissionMode(projectId, 'trust');
  assert.equal((await createProjectRepository(db).getProject(projectId))?.permissionMode, 'trust');
  const trusted = await batch(second, [{ ...move, parentId: null }, { type: 'chapter.create', title: 'AI 章节' }]);
  assert.equal(trusted.calls, 2);
  assert.equal((await state()).chapters.find((c) => c.id === target)?.parentId, null);
  await assert.rejects(repo.undoAiMessage(projectId, first, approved.message.id), /只能撤销最近/);
  const chapterId = trusted.message.results[1].recordId;
  assert.ok(chapterId);
  const child = await repo.chapter(projectId, '手工加入的子章节', chapterId);
  const source = await repo.importSource(projectId, async () => ({ filename: '资料.pdf', size: 1 }));
  await repo.cover(projectId, source, { pages: 1 }, 1);
  const task = await repo.saveTask(projectId, { chapter: chapterId, title: '手工加入的任务点', source, range: '1-1' });
  await assert.rejects(repo.undoAiMessage(projectId, second, trusted.message.id), /孤儿/);
  assert.equal((await repo.listMessages(projectId, second))[0].undoneAt, undefined);
  assert.equal((await state()).chapters.find((c) => c.id === child)?.parentId, chapterId);
  await repo.removeNode(projectId, child);
  await assert.rejects(repo.undoAiMessage(projectId, second, trusted.message.id), /孤儿/);
  assert.equal((await state()).taskPoints.find((p) => p.id === task)?.chapterId, chapterId);
  await repo.removeNode(projectId, task);
  await repo.undoAiMessage(projectId, second, trusted.message.id);
  assert.equal((await state()).chapters.find((c) => c.id === target)?.parentId, root);
  await assert.rejects(repo.undoAiMessage(projectId, first, approved.message.id), /只能撤销最近/);
});
