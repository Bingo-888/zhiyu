'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  activeAiProvider,
  buildAiProjectState,
  createAiOperationExecutor,
  outlineGenerationPrompt,
  runAssistantTurn,
  type AiMessage,
  type AiSettings,
  type Conversation,
  type Project,
  type ProjectRepository,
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
  onClose,
  onChanged,
}: {
  project: Project;
  workspace: Workspace;
  onClose: () => void;
  onChanged: () => void;
}) {
  const projectId = project.id;
  const [repo, setRepo] = useState<ProjectRepository>();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [hasProvider, setHasProvider] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const sendingRef = useRef(false);
  const loadToken = useRef(0);

  const activeConversation = conversations.find((item) => item.id === conversationId) ?? null;
  const outlineSources = buildAiProjectState(project, workspace).sources;
  const chosenSources = outlineSources.filter((item) => selection === null || selection.includes(item.id));

  const loadMessages = useCallback(async (repository: ProjectRepository, conversation: string) => {
    const token = ++loadToken.current;
    const list = await repository.listMessages(projectId, conversation).catch(() => [] as AiMessage[]);
    if (token === loadToken.current) setMessages(list);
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
      return;
    }
    void loadMessages(repo, conversationId);
  }, [repo, conversationId, loadMessages]);

  async function send(text: string, sourceIds: readonly string[] | null): Promise<boolean> {
    if (!repo || sendingRef.current) return false;
    const repository = repo;
    const content = text.trim();
    if (!content) return false;
    setError('');
    let settings: AiSettings;
    try {
      settings = await repository.getAiSettings();
    } catch (cause) {
      setError(errorText(cause, '无法读取模型设置'));
      return false;
    }
    const provider = activeAiProvider(settings);
    if (!provider) {
      setHasProvider(false);
      setError('尚未配置模型接口，请先到「设置」页添加模型。');
      return false;
    }
    setHasProvider(true);
    sendingRef.current = true;
    setSending(true);
    setStatus(sourceIds ? '正在读取资料并生成目录…' : '正在思考…');
    let note = '';
    let target = conversationId;
    try {
      if (!target) {
        const created = await repository.createConversation(projectId);
        target = created.id;
        setConversations((current) => [created, ...current]);
        setConversationId(created.id);
      }
      await repository.appendMessage(projectId, target, { role: 'user', text: content });
      const history = await loadMessages(repository, target);
      const state = buildAiProjectState(project, await repository.workspace(projectId));
      const result = await runAssistantTurn({
        provider,
        transport: (request) => sendAiChatRequest(settings, request),
        state,
        getState: async () => buildAiProjectState(
          (await repository.getProject(projectId)) ?? project,
          await repository.workspace(projectId),
        ),
        projectId,
        conversationId: target,
        history,
        execute: createAiOperationExecutor(repository, projectId),
        read: (operation) => readProjectSource(
          repository,
          projectId,
          workspace.sources.find((item) => item.id === operation.sourceId) ?? null,
          { locator: operation.locator, offset: operation.offset },
        ),
        record: (input) => repository.appendMessage(projectId, target, input),
        sourceIds,
      });
      if (result.status === 'limit') note = '本轮操作轮次已达上限，可以继续发送消息让 AI 接着处理。';
      if (result.error) setError(result.error);
    } catch (cause) {
      setError(errorText(cause, 'AI 请求失败'));
    } finally {
      sendingRef.current = false;
      setSending(false);
      setStatus(note);
      await refreshConversations(repository);
      if (target) await loadMessages(repository, target);
      onChanged();
    }
    return true;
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
    const text = draft.trim();
    if (!text) return;
    void send(text, null).then((started) => {
      if (started) setDraft('');
    });
  }

  return (
    <aside id="project-assistant" className="assistant-panel overlay" aria-label="AI 助手面板">
      <header>
        <h2>AI 助手</h2>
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
            <button type="button" onClick={generateOutline} disabled={sending}>按资料生成目录</button>
          </>
        )}
      </section>
      {error && <p role="alert" className="danger-text">{error}</p>}
      {status && <p role="status" className="muted smaller">{status}</p>}
      <div className="assistant-messages" aria-label="对话消息">
        {!messages.length && (
          <p className="muted smaller">
            {conversationId ? '描述你想调整的章节或任务点，例如「把第一章拆成两节」。' : '新建对话或直接发送消息开始。'}
          </p>
        )}
        {messages.map((message) => (
          <article className="assistant-message" data-role={message.role} key={message.id}>
            <small>{message.role === 'user' ? '你' : 'AI 助手'}</small>
            {message.text && <p>{message.text}</p>}
            {message.error && <p className="danger-text">{message.error}</p>}
            {message.results.length > 0 && (
              <ul className="assistant-op-list" aria-label="执行结果">
                {message.results.map((result, index) => (
                  <li key={result.index ?? index}>{result.message}</li>
                ))}
              </ul>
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
          onChange={(event) => setDraft(event.target.value)}
        />
        <button disabled={sending || !repo || !draft.trim()}>发送</button>
      </form>
    </aside>
  );
}
