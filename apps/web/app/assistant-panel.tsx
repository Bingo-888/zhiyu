'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import {
  activeAiProvider,
  buildAiProjectState,
  createAiOperationExecutor,
  operationLabel,
  outlineGenerationPrompt,
  PERMISSION_MODE_LABELS,
  resumeAssistantBatch,
  runAssistantTurn,
  type AiMessage,
  type AiSettings,
  type Conversation,
  type Project,
  type ProjectRepository,
  type RunAssistantTurnOptions,
  type Workspace,
} from '@zhiyu/storage';
import { sendAiChatRequest } from './lib/ai-transport';
import { readProjectSource } from './lib/source-text';
import { getWebRepository } from './lib/storage';

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export function AssistantPanel({
  project,
  workspace,
  draft,
  onDraftChange,
  onClose,
  onChanged,
}: {
  project: Project;
  workspace: Workspace;
  draft: string;
  onDraftChange: Dispatch<SetStateAction<string>>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const projectId = project.id;
  const [repo, setRepo] = useState<ProjectRepository>();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [loadedConversationId, setLoadedConversationId] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [hasProvider, setHasProvider] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [latestUndoId, setLatestUndoId] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const loadToken = useRef(0);

  const activeConversation = conversations.find((item) => item.id === conversationId) ?? null;
  const outlineSources = buildAiProjectState(project, workspace).sources;
  const chosenSources = outlineSources.filter((item) => selection === null || selection.includes(item.id));
  const messagesReady = !conversationId || loadedConversationId === conversationId;
  const hasPending = messagesReady && messages.some((message) => message.status === 'pending');

  const loadMessages = useCallback(async (repository: ProjectRepository, conversation: string) => {
    const token = ++loadToken.current;
    const [list, undoId] = await Promise.all([
      repository.listMessages(projectId, conversation),
      repository.latestAiUndoMessageId(projectId),
    ]);
    if (token === loadToken.current) {
      setMessages(list);
      setLatestUndoId(undoId);
      setLoadedConversationId(conversation);
    }
    return list;
  }, [projectId]);

  const refreshConversations = useCallback(async (repository: ProjectRepository, preferred?: string) => {
    const list = await repository.listConversations(projectId).catch(() => [] as Conversation[]);
    setConversations(list);
    setConversationId((current) => {
      const wanted = preferred ?? current;
      return list.some((item) => item.id === wanted) ? wanted : list[0]?.id ?? '';
    });
    return list;
  }, [projectId]);

  useEffect(() => {
    let active = true;
    void getWebRepository()
      .then(async (repository) => {
        const list = await repository.listConversations(projectId);
        if (!active) return;
        setRepo(repository);
        setConversations(list);
        setConversationId((current) => current || list[0]?.id || '');
      })
      .catch((cause) => {
        if (active) setError(errorText(cause, '无法读取本地对话'));
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    if (!repo) return;
    let active = true;
    void repo.getAiSettings()
      .then((settings: AiSettings) => {
        if (active) setHasProvider(Boolean(activeAiProvider(settings)));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [repo]);

  useEffect(() => {
    if (!repo || !conversationId) {
      loadToken.current += 1;
      setMessages([]);
      setLatestUndoId(null);
      setLoadedConversationId('');
      return;
    }
    setMessages([]);
    setLatestUndoId(null);
    void loadMessages(repo, conversationId).catch((cause) => setError(errorText(cause, '无法读取对话消息')));
  }, [repo, conversationId, loadMessages]);

  async function executionOptions(repository: ProjectRepository, target: string) {
    let sources: Workspace['sources'] = [];
    const getState = async () => {
      const current = await repository.getProject(projectId);
      if (!current) throw new Error('项目已不存在');
      const currentWorkspace = await repository.workspace(projectId);
      sources = currentWorkspace.sources;
      return buildAiProjectState(current, currentWorkspace);
    };
    return {
      state: await getState(),
      getState,
      projectId,
      execute: createAiOperationExecutor(repository, projectId),
      read: (operation) => readProjectSource(
        sources.find((item) => item.id === operation.sourceId),
        { locator: operation.locator, offset: operation.offset },
      ),
      resolvePending: (messageId, resolve) => repository.resolvePendingAiMessage(projectId, target, messageId, resolve),
    } satisfies Pick<RunAssistantTurnOptions, 'state' | 'getState' | 'projectId' | 'execute' | 'read' | 'resolvePending'>;
  }

  async function finishAction(repository: ProjectRepository, target: string) {
    try {
      await refreshConversations(repository, target);
      if (target) await loadMessages(repository, target);
    } catch (cause) {
      setError(errorText(cause, '无法刷新对话消息'));
    } finally {
      sendingRef.current = false;
      setSending(false);
      onChanged();
    }
  }

  async function send(text: string, sourceIds: readonly string[] | null): Promise<boolean> {
    if (!repo || sendingRef.current || !messagesReady || hasPending) return false;
    const repository = repo;
    const content = text.trim();
    if (!content) return false;
    sendingRef.current = true;
    setSending(true);
    setError('');
    setStatus(sourceIds ? '正在读取资料并生成目录…' : '正在思考…');
    let note = '';
    let target = conversationId;
    let sent = false;
    try {
      const settings = await repository.getAiSettings();
      const provider = activeAiProvider(settings);
      setHasProvider(Boolean(provider));
      if (!provider) {
        setError('尚未配置模型接口，请先到「设置」页添加模型。');
        return false;
      }
      if (!target) {
        const created = await repository.createConversation(projectId);
        target = created.id;
        setConversations((current) => [created, ...current]);
        setConversationId(created.id);
      }
      await repository.appendMessage(projectId, target, { role: 'user', text: content });
      sent = true;
      const history = await loadMessages(repository, target);
      const result = await runAssistantTurn({
        ...await executionOptions(repository, target),
        provider,
        transport: (request) => sendAiChatRequest(settings, request),
        conversationId: target,
        history,
        record: (input) => repository.appendMessage(projectId, target, input),
        recordBatch: (mode, plan) => repository.recordAiBatch(projectId, target, mode, plan),
        sourceIds,
      });
      if (result.status === 'limit') note = '本轮操作轮次已达上限，可以继续发送消息让 AI 接着处理。';
      if (result.error) setError(result.error);
    } catch (cause) {
      setError(errorText(cause, 'AI 请求失败'));
    } finally {
      setStatus(note);
      await finishAction(repository, target);
    }
    return sent;
  }

  async function changeBatch(message: AiMessage, action: 'confirm' | 'cancel' | 'undo') {
    if (!repo || sendingRef.current || message.conversationId !== conversationId) return;
    sendingRef.current = true;
    setSending(true);
    setError('');
    setStatus('');
    try {
      if (action === 'undo') {
        await repo.undoAiMessage(projectId, conversationId, message.id);
      } else {
        const result = await resumeAssistantBatch(await executionOptions(repo, conversationId), message.id, action === 'confirm');
        if (result.error) setError(result.error);
      }
    } catch (cause) {
      setError(errorText(cause, action === 'undo' ? '无法撤销这批操作' : '无法处理待确认操作'));
    } finally {
      await finishAction(repo, conversationId);
    }
  }

  function pendingOperationText(operation: Record<string, unknown>) {
    const label = typeof operation.type === 'string' ? operationLabel(operation.type) : '项目操作';
    const chapter = workspace.chapters.find((item) => item.id === operation.chapterId);
    const parent = workspace.chapters.find((item) => item.id === operation.parentId);
    const title = typeof operation.title === 'string' ? operation.title : '';
    const target = chapter?.title || (typeof operation.chapterId === 'string' ? operation.chapterId : '');
    const detail = [target, title && title !== target ? title : ''].filter(Boolean).map((item) => `「${item}」`).join(' → ');
    const destination = parent?.title ?? (operation.parentId === null ? '顶级章节' : operation.parentId);
    return `${label}${detail ? `：${detail}` : ''}${typeof destination === 'string' && destination ? `（父章节：${destination}）` : ''}`;
  }

  async function createConversation() {
    if (!repo || sending) return;
    try {
      const created = await repo.createConversation(projectId);
      setConversations((current) => [created, ...current]);
      setConversationId(created.id);
      setRenaming(false);
      setError('');
    } catch (cause) {
      setError(errorText(cause, '无法新建对话'));
    }
  }

  function startRename() {
    if (!activeConversation) return;
    setRenameDraft(activeConversation.title);
    setRenaming(true);
    setError('');
  }

  async function saveTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!repo || !conversationId) return;
    const title = renameDraft.trim();
    if (!title) {
      setError('请输入对话名称');
      return;
    }
    try {
      await repo.renameConversation(projectId, conversationId, title);
      await refreshConversations(repo);
      setRenaming(false);
      setError('');
    } catch (cause) {
      setError(errorText(cause, '无法重命名对话'));
    }
  }

  async function deleteConversation() {
    if (!repo || !activeConversation) return;
    if (!window.confirm(`删除对话「${activeConversation.title}」及其全部消息？`)) return;
    try {
      await repo.deleteConversation(projectId, activeConversation.id);
      await refreshConversations(repo);
      setRenaming(false);
      setError('');
    } catch (cause) {
      setError(errorText(cause, '无法删除对话'));
    }
  }

  function toggleSource(id: string) {
    const current = selection ?? outlineSources.map((item) => item.id);
    setSelection(current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function generateOutline() {
    if (!chosenSources.length) {
      setError('请至少选择一份资料');
      return;
    }
    void send(outlineGenerationPrompt(chosenSources), chosenSources.map((item) => item.id));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const submitted = draft;
    if (!submitted.trim()) return;
    void send(submitted, null).then((started) => {
      if (started) onDraftChange((current) => current === submitted ? '' : current);
    });
  }

  const undoable = messagesReady ? messages.find((message) => message.id === latestUndoId && message.status !== 'pending' && !message.undoneAt) : undefined;
  return (
    <aside id="project-assistant" className="assistant-panel overlay" aria-label="AI 助手面板">
      <header>
        <h2>AI 助手</h2>
        <span className="muted smaller">{PERMISSION_MODE_LABELS[project.permissionMode]}</span>
        <button type="button" aria-label="关闭 AI 助手" onClick={onClose}>关闭</button>
      </header>
      <div className="assistant-conversations">
        <select
          aria-label="当前对话"
          value={activeConversation?.id ?? ''}
          disabled={sending || !conversations.length}
          onChange={(event) => setConversationId(event.target.value)}
        >
          {!conversations.length && <option value="">还没有对话</option>}
          {conversations.map((item) => (
            <option key={item.id} value={item.id}>{item.title}</option>
          ))}
        </select>
        <button type="button" onClick={() => void createConversation()} disabled={!repo || sending}>新建对话</button>
        <button type="button" onClick={startRename} disabled={!activeConversation || sending}>重命名对话</button>
        <button type="button" onClick={() => void deleteConversation()} disabled={!activeConversation || sending}>删除对话</button>
        {undoable && <button type="button" disabled={sending} onClick={() => void changeBatch(undoable, 'undo')}>一步撤销</button>}
      </div>
      {renaming && (
        <form className="assistant-conversations" onSubmit={(event) => void saveTitle(event)}>
          <input
            aria-label="对话名称"
            value={renameDraft}
            maxLength={60}
            required
            onChange={(event) => setRenameDraft(event.target.value)}
          />
          <button>保存</button>
          <button type="button" onClick={() => setRenaming(false)}>取消</button>
        </form>
      )}
      {hasProvider === false && (
        <p className="danger-text">
          尚未配置模型接口，请先到<Link href="/settings">设置</Link>页添加模型。
        </p>
      )}
      <section className="assistant-outline" aria-label="按资料生成目录">
        <h3>按资料生成目录</h3>
        {!outlineSources.length && <p className="muted smaller">项目内还没有资料，请先在「资料」页导入。</p>}
        {outlineSources.length > 0 && (
          <>
            <div className="assistant-source-list">
              {outlineSources.map((item) => (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    aria-label={item.title}
                    checked={selection === null || selection.includes(item.id)}
                    disabled={sending}
                    onChange={() => toggleSource(item.id)}
                  />
                  <span>{item.title}</span>
                </label>
              ))}
            </div>
            <button type="button" onClick={generateOutline} disabled={sending || !messagesReady || hasPending}>按资料生成目录</button>
          </>
        )}
      </section>
      {error && <p role="alert" className="danger-text">{error}</p>}
      {status && <p role="status" className="muted smaller">{status}</p>}
      <div className="assistant-messages" aria-label="对话消息">
        {!messagesReady && <p className="muted smaller">正在读取对话消息…</p>}
        {messagesReady && !messages.length && (
          <p className="muted smaller">
            {conversationId ? '描述你想调整的章节或任务点，例如「把第一章拆成两节」。' : '新建对话或直接发送消息开始。'}
          </p>
        )}
        {messagesReady && messages.map((message) => (
          <article className="assistant-message" data-role={message.role} key={message.id}>
            <small>{message.role === 'user' ? '你' : 'AI 助手'}</small>
            {message.text && <p>{message.text}</p>}
            {message.error && <p className="danger-text">{message.error}</p>}
            {message.review && (
              <p className={message.review.approved ? 'muted smaller' : 'danger-text'}>
                自动审核{message.review.approved ? '通过' : '拒绝'}：{message.review.reason}
              </p>
            )}
            {message.results.length > 0 && (
              <ul className="assistant-op-list" aria-label="执行结果">
                {message.results.map((result, index) => (
                  <li key={result.index ?? index} data-result={result.ok ? 'success' : result.code === 'CANCELLED' || result.code === 'SKIPPED' ? 'skipped' : 'failure'}>{result.message}</li>
                ))}
              </ul>
            )}
            {message.status === 'pending' && message.pending && (
              <section className="assistant-pending" role="group" aria-label="待确认的项目操作">
                <h3>待确认的项目操作</h3>
                <p>以下操作尚未执行。取消不会撤回已执行的操作。</p>
                <ol className="assistant-op-list">
                  {message.operations.slice(message.pending.index).map((operation, index) => (
                    <li key={index}>{pendingOperationText(operation)}</li>
                  ))}
                </ol>
                <div className="bar">
                  <button type="button" className="button danger" disabled={sending} onClick={() => void changeBatch(message, 'confirm')}>确认并继续</button>
                  <button type="button" disabled={sending} onClick={() => void changeBatch(message, 'cancel')}>取消剩余操作</button>
                </div>
              </section>
            )}
            {message.undoneAt && (
              <p className="muted smaller">
                已撤销 · 恢复 {message.undoRestored ?? 0} 项 · {new Date(message.undoneAt).toLocaleString()}
              </p>
            )}
          </article>
        ))}
      </div>
      <form className="assistant-composer" onSubmit={submit}>
        <textarea
          aria-label="给 AI 助手发消息"
          value={draft}
          disabled={sending}
          placeholder="描述你想调整的章节或任务点"
          onChange={(event) => onDraftChange(event.target.value)}
        />
         <button disabled={sending || !messagesReady || hasPending || !repo || hasProvider === false || !draft.trim()}>发送</button>
      </form>
    </aside>
  );
}
