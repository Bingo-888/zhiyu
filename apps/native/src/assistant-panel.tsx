import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import {
  activeAiProvider,
  buildAiProjectState,
  createAiOperationExecutor,
  operationLabel,
  outlineGenerationPrompt,
  PERMISSION_MODE_LABELS,
  readSourceText,
  resumeAssistantBatch,
  runAssistantTurn,
  validateConversationTitle,
  type AiMessage,
  type AiSettings,
  type Conversation,
  type Project,
  type ProjectRepository,
  type ReadRequest,
  type ReadResult,
  type ReadableKind,
  type SourceReadOperation,
  type SubtitleCue,
  type Workspace,
} from '@zhiyu/storage';
import { createDirectTransport } from './ai-client';
import { SourceExtractor } from './extract-bridge';
import { nativeStyles as styles, type ThemeColors } from './theme';

type Source = Workspace['sources'][number];

function parseObject(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function videoCues(source: Source): SubtitleCue[] {
  if (!source.subtitles_json) return [];
  try {
    const parsed = JSON.parse(source.subtitles_json);
    return Array.isArray(parsed) ? (parsed as SubtitleCue[]) : [];
  } catch {
    return [];
  }
}

const OUTLINE_PROMPT_PREFIX = '请根据下面的资料';

export function AssistantPanel({
  project,
  repo,
  colors,
  variant,
  input,
  updateInput,
  close,
  onChanged,
}: {
  project: Project;
  repo: ProjectRepository;
  colors: ThemeColors;
  variant: 'sidebar' | 'modal';
  input: string;
  updateInput: (update: (current: string) => string) => void;
  close: () => void;
  onChanged: () => void;
}) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [loadedConversation, setLoadedConversation] = useState('');
  const [latestUndoId, setLatestUndoId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manager, setManager] = useState<{ kind: 'none' | 'rename' | 'delete' | 'outline' }>({ kind: 'none' });
  const [renameTitle, setRenameTitle] = useState('');
  const [outlineIds, setOutlineIds] = useState<string[]>([]);
  const [instruction, setInstruction] = useState('');
  const [extraction, setExtraction] = useState<{ token: number; source: Source; request: ReadRequest } | null>(null);
  const pendingRead = useRef<{ settle: (result: ReadResult) => void } | null>(null);
  const alive = useRef(true);
  const sendingRef = useRef(false);
  const { height } = useWindowDimensions();

  const ink = { color: colors.ink };
  const muted = { color: colors.muted };
  const panelStyle = {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    padding: 12,
    borderRadius: 12,
    gap: 8,
  } as const;
  const rowStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: 6 } as const;

  function btn(text: string, onPress: () => void, label: string, disabled = false, danger = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onAccessibilityTap={disabled ? undefined : onPress}
        disabled={disabled}
        onPress={onPress}
        style={[styles.control, styles.option, { borderRadius: 10, borderColor: danger ? colors.danger : colors.line, opacity: disabled ? 0.5 : 1 }]}
      >
        <Text style={[styles.controlText, { color: danger ? colors.danger : colors.accent }]}>{text}</Text>
      </Pressable>
    );
  }

  const activeSettings = settings;
  const provider = activeSettings ? activeAiProvider(activeSettings) : null;
  const sources = workspace?.sources ?? [];
  const loadingMessages = loadedConversation !== conversationId;
  const hasPending = !loadingMessages && messages.some((message) => message.status === 'pending');
  const canSend = Boolean(workspace && !busy && !hasPending && !loadingMessages);

  async function refreshConversations(): Promise<Conversation[]> {
    const list = await repo.listConversations(project.id);
    if (alive.current) setConversations(list);
    return list;
  }

  async function refreshWorkspace(): Promise<Workspace | null> {
    try {
      const next = await repo.workspace(project.id);
      if (alive.current) setWorkspace(next);
      return next;
    } catch {
      return null;
    }
  }

  async function refreshMessages(conversation: string) {
    try {
      const [list, undoId] = await Promise.all([
        repo.listMessages(project.id, conversation),
        repo.latestAiUndoMessageId(project.id),
      ]);
      if (alive.current) {
        setMessages(list);
        setLoadedConversation(conversation);
        setLatestUndoId(undoId);
      }
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : '读取对话消息失败');
    }
  }

  useEffect(() => {
    alive.current = true;
    let active = true;
    void (async () => {
      try {
        const [list, nextWorkspace, nextSettings] = await Promise.all([
          repo.listConversations(project.id),
          repo.workspace(project.id),
          repo.getAiSettings(),
        ]);
        if (!active) return;
        setConversations(list);
        setWorkspace(nextWorkspace);
        setSettings(nextSettings);
        if (list[0]) setConversationId(list[0].id);
        else setConversationId('');
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : '无法读取 AI 助手数据');
      }
    })();
    return () => {
      active = false;
      alive.current = false;
      pendingRead.current?.settle({ ok: false, code: 'READ_FAILED', error: '读取已取消' });
      pendingRead.current = null;
    };
  }, [repo, project.id]);

  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setLoadedConversation('');
      setLatestUndoId(null);
      return;
    }
    let active = true;
    Promise.all([repo.listMessages(project.id, conversationId), repo.latestAiUndoMessageId(project.id)])
      .then(([list, undoId]) => {
        if (active) {
          setMessages(list);
          setLoadedConversation(conversationId);
          setLatestUndoId(undoId);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '读取对话消息失败');
      });
    return () => {
      active = false;
    };
  }, [repo, project.id, conversationId]);

  const settleExtraction = useCallback((result: ReadResult) => {
    const pending = pendingRead.current;
    pendingRead.current = null;
    if (!alive.current) return;
    setExtraction(null);
    pending?.settle(result);
  }, []);

  const readSource = useCallback(async (operation: SourceReadOperation, snapshot?: readonly Source[]): Promise<ReadResult> => {
    if (!alive.current) return { ok: false, code: 'READ_FAILED', error: '读取已取消' };
    try {
      const available = snapshot ?? (await repo.workspace(project.id)).sources;
      const source = available.find((item) => item.id === operation.sourceId);
      if (!source) return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到要读取的资料' };
      const kind: ReadableKind | null = source.kind === 'pdf' || source.kind === 'book' || source.kind === 'video'
        ? (source.kind as ReadableKind)
        : null;
      if (!kind) return { ok: false, code: 'UNSUPPORTED_SOURCE_KIND', error: '不支持的资料类型' };
      const meta = parseObject(source.meta_json);
      const request: ReadRequest = {
        sourceId: source.id,
        locator: operation.locator,
        offset: operation.offset,
      };
      const readable = {
        id: source.id,
        title: source.title,
        kind,
        pages: Number(meta.pages) > 0 ? Number(meta.pages) : undefined,
        duration: Number(meta.duration) > 0 ? Number(meta.duration) : undefined,
      };
      if (kind === 'video') {
        return readSourceText(readable, {
          cues: videoCues(source),
          transcript: typeof meta.transcript === 'string' ? meta.transcript : '',
        }, request);
      }
      return await new Promise<ReadResult>((resolve) => {
        if (pendingRead.current) {
          resolve({ ok: false, code: 'READ_FAILED', error: '上一份资料还在读取中，请稍后重试' });
          return;
        }
        pendingRead.current = { settle: resolve };
        setExtraction({ token: Date.now() + Math.random(), source, request });
      });
    } catch (err) {
      return { ok: false, code: 'READ_FAILED', error: err instanceof Error ? err.message : '读取资料失败' };
    }
  }, [project.id, repo]);

  async function getState(onSources?: (sources: Source[]) => void) {
    const [currentProject, currentWorkspace] = await Promise.all([
      repo.getProject(project.id),
      repo.workspace(project.id),
    ]);
    if (!currentProject) throw new Error('此项目已不存在');
    onSources?.(currentWorkspace.sources);
    return buildAiProjectState(currentProject, currentWorkspace);
  }

  async function refreshAfterAction(conversation: string) {
    await refreshMessages(conversation);
    await refreshConversations();
    await refreshWorkspace();
    onChanged();
  }

  async function sendText(text: string, scopeSourceIds: string[] | null = null) {
    const trimmed = text.trim();
    if (!trimmed || !canSend || sendingRef.current) return;
    sendingRef.current = true;
    let currentId = conversationId;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const currentSettings = await repo.getAiSettings();
      setSettings(currentSettings);
      const activeProvider = activeAiProvider(currentSettings);
      if (!activeProvider) {
        setError('尚未配置可用的 AI 模型接口，请先到「设置 → AI 模型」添加并设为当前。');
        return;
      }
      let target = conversations.find((item) => item.id === conversationId) ?? null;
      if (!target) {
        target = await repo.createConversation(project.id);
        await refreshConversations();
        setConversationId(target.id);
        currentId = target.id;
      }
      const conversation = target;
      await repo.appendMessage(project.id, conversation.id, { role: 'user', text: trimmed });
      if (scopeSourceIds === null) updateInput((current) => current === text ? '' : current);
      await refreshMessages(conversation.id);
      const history = await repo.listMessages(project.id, conversation.id);
      let sources: Source[] = [];
      const getBatchState = () => getState((current) => { sources = current; });
      const result = await runAssistantTurn({
        provider: activeProvider,
        transport: createDirectTransport(),
        state: await getBatchState(),
        getState: getBatchState,
        projectId: project.id,
        conversationId: conversation.id,
        history,
        execute: createAiOperationExecutor(repo, project.id),
        read: (operation) => readSource(operation, sources),
        record: (message) => repo.appendMessage(project.id, conversation.id, message),
        recordBatch: (mode, plan) => repo.recordAiBatch(project.id, conversation.id, mode, plan),
        sourceIds: scopeSourceIds,
      });
      await refreshAfterAction(conversation.id);
      setSettings(await repo.getAiSettings());
      if (result.status === 'failed') setError(result.error || 'AI 回复无法执行');
      if (result.status === 'limit') setNotice('本轮操作轮次已达上限，可以继续发送消息让 AI 接着处理');
    } catch (err) {
      setError(err instanceof Error ? err.message : '发送消息失败');
      if (currentId) await refreshMessages(currentId);
    } finally {
      sendingRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function submit() {
    await sendText(input);
  }

  async function runMessageAction(message: AiMessage, action: 'confirm' | 'cancel' | 'undo') {
    if (!conversationId || loadingMessages || sendingRef.current) return;
    if (action === 'undo' ? message.id !== latestUndoId : message.status !== 'pending') return;
    sendingRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action === 'undo') {
        const updated = await repo.undoAiMessage(project.id, conversationId, message.id);
        setNotice(`已撤销 AI 操作，恢复 ${updated.undoRestored ?? 0} 项变更`);
      } else {
        // Confirmation runs inside a DB transaction. Source reads must not queue
        // another repository read behind that transaction (Windows uses one connection).
        const currentSources = action === 'confirm' ? (await repo.workspace(project.id)).sources : [];
        const updated = await resumeAssistantBatch({
          state: await getState(),
          getState,
          projectId: project.id,
          execute: createAiOperationExecutor(repo, project.id),
          read: (operation) => readSource(operation, currentSources),
          resolvePending: (id, resolve) => repo.resolvePendingAiMessage(project.id, conversationId, id, resolve),
        }, message.id, action === 'confirm');
        if (action === 'cancel') setNotice('已取消剩余操作，之前执行的安全操作不会自动撤销');
        else if (updated.error) setError(updated.error);
        else setNotice('已处理待确认的操作');
      }
      await refreshAfterAction(conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法处理 AI 项目操作');
      await refreshMessages(conversationId);
    } finally {
      sendingRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function newConversation() {
    if (busy) return;
    try {
      const conversation = await repo.createConversation(project.id);
      await refreshConversations();
      setConversationId(conversation.id);
      setMessages([]);
      setManager({ kind: 'none' });
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '新建对话失败');
    }
  }

  async function openOutline() {
    const next = await refreshWorkspace();
    setManager({ kind: 'outline' });
    setOutlineIds((next?.sources ?? sources).map((item) => item.id));
    setError('');
  }

  async function renameConversation() {
    const target = conversations.find((item) => item.id === conversationId);
    if (!target) return;
    try {
      const title = validateConversationTitle(renameTitle);
      await repo.renameConversation(project.id, target.id, title);
      await refreshConversations();
      setManager({ kind: 'none' });
      setNotice('已重命名对话');
    } catch (err) {
      setError(err instanceof Error ? err.message : '重命名对话失败');
    }
  }

  async function deleteConversation() {
    const target = conversations.find((item) => item.id === conversationId);
    if (!target) return;
    try {
      await repo.deleteConversation(project.id, target.id);
      const list = await refreshConversations();
      setConversationId(list[0]?.id ?? '');
      setMessages([]);
      setManager({ kind: 'none' });
      setNotice('已删除对话');
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除对话失败');
    }
  }

  async function generateOutline() {
    if (!workspace) return;
    const state = buildAiProjectState(project, workspace);
    const chosen = state.sources.filter((source) => outlineIds.includes(source.id));
    if (!chosen.length) {
      setError('请至少选择一份资料');
      return;
    }
    const prompt = outlineGenerationPrompt(chosen, {
      instruction,
      regenerate: state.chapters.length > 0,
    });
    setManager({ kind: 'none' });
    setError('');
    await sendText(prompt, chosen.map((source) => source.id));
  }

  function conversationLabel(item: Conversation): string {
    return '对话「' + item.title + '」';
  }

  function messageView(message: AiMessage) {
    const outline = message.role === 'user' && message.text.startsWith(OUTLINE_PROMPT_PREFIX);
    const results = new Map(message.results.map((result) => [result.index, result]));
    return (
      <View
        key={message.id}
        accessibilityLabel={message.role === 'user' ? '你发送的消息' : 'AI 助手的回复'}
        style={[
          panelStyle,
          message.role === 'user' ? { backgroundColor: colors.selected } : null,
        ]}
      >
        <Text style={muted}>{message.role === 'user' ? '你' : 'AI 助手'}</Text>
        {outline
          ? <Text style={ink}>{message.text.startsWith(OUTLINE_PROMPT_PREFIX + '重新') ? '按资料重新生成学习目录' : '按资料生成学习目录'}</Text>
          : message.text
            ? <Text style={ink}>{message.text}</Text>
            : null}
        {message.operations.length > 0 && (
          <View style={{ gap: 4 }}>
            <Text style={muted}>项目操作</Text>
            {message.operations.map((operation, index) => {
              const result = results.get(index);
              const pending = message.status === 'pending' && message.pending && index >= message.pending.index;
              const name = typeof operation.type === 'string' ? operationLabel(operation.type) : '项目操作';
              const label = result?.message
                || `${name}（${pending ? '待确认' : '未执行'}）`;
              const target = [operation.title, operation.chapterId, operation.parentId]
                .filter((value): value is string => typeof value === 'string' && Boolean(value))
                .join(' · ');
              return (
                <Text
                  key={index}
                  style={{ color: result?.ok ? colors.accent : !result || result.code === 'CANCELLED' || result.code === 'SKIPPED' ? colors.muted : colors.danger }}
                >
                  {label}{pending && target ? `：${target}` : ''}
                </Text>
              );
            })}
          </View>
        )}
        {message.status === 'failed' && Boolean(message.error) && (
          <Text style={{ color: colors.danger }}>{message.error}</Text>
        )}
        {message.review && (
          <Text style={{ color: message.review.approved ? colors.accent : colors.danger }}>
            自动审核：{message.review.approved ? '通过' : '拒绝'}{message.review.reason ? ` · ${message.review.reason}` : ''}
          </Text>
        )}
        {message.status === 'pending' && (
          <View style={{ gap: 6 }}>
            <Text style={[ink, { fontWeight: '600' }]}>危险操作待确认</Text>
            <Text style={muted}>已执行前置安全操作（如有）。确认后继续，取消则跳过剩余操作。</Text>
            <View style={rowStyle}>
              {btn('确认执行', () => void runMessageAction(message, 'confirm'), '确认执行剩余 AI 操作', busy, true)}
              {btn('取消剩余操作', () => void runMessageAction(message, 'cancel'), '取消剩余 AI 操作', busy)}
            </View>
          </View>
        )}
        {message.undoneAt != null && (
          <Text style={muted}>已撤销 · {new Date(message.undoneAt).toLocaleString()} · 恢复 {message.undoRestored ?? 0} 项变更</Text>
        )}
      </View>
    );
  }

  const managerView = manager.kind === 'rename' ? (
    <View style={panelStyle}>
      <Text style={[ink, { fontWeight: '600' }]}>重命名对话</Text>
      <TextInput
        accessibilityLabel="对话名称"
        placeholder="对话名称"
        placeholderTextColor={colors.muted}
        value={renameTitle}
        onChangeText={setRenameTitle}
        style={[styles.input, { borderRadius: 10, borderColor: colors.line, backgroundColor: colors.surface }, ink]}
      />
      <View style={rowStyle}>
        {btn('保存', () => void renameConversation(), '保存对话名称')}
        {btn('取消', () => setManager({ kind: 'none' }), '取消重命名对话')}
      </View>
    </View>
  ) : manager.kind === 'delete' ? (
    <View style={panelStyle}>
      <Text style={ink}>
        删除对话「{conversations.find((item) => item.id === conversationId)?.title ?? ''}」及其消息？项目结构不会改变。
      </Text>
      <View style={rowStyle}>
        {btn('删除', () => void deleteConversation(), '确认删除对话', false, true)}
        {btn('取消', () => setManager({ kind: 'none' }), '取消删除对话')}
      </View>
    </View>
  ) : manager.kind === 'outline' ? (
    <View style={panelStyle}>
      <Text style={[ink, { fontWeight: '600' }]}>按资料生成学习目录</Text>
      <Text style={muted}>
        AI 会先按范围读取选中的资料，再创建最多三级的章节和带资料范围的任务点；
        没有可读文本的资料会被跳过，并在对话里说明。
      </Text>
      <View style={styles.choices}>
        {btn('全选资料', () => setOutlineIds(sources.map((item) => item.id)), '全选资料', busy)}
        {btn('清空选择', () => setOutlineIds([]), '清空资料选择', busy)}
      </View>
      {sources.length === 0 && <Text style={muted}>项目里还没有资料，请先在「资料」页导入。</Text>}
      {sources.map((source) => {
        const checked = outlineIds.includes(source.id);
        return (
          <Pressable
            key={source.id}
            accessibilityRole="checkbox"
            accessibilityLabel={`资料「${source.title}」`}
            accessibilityState={{ checked }}
            onPress={() => setOutlineIds((current) => checked
              ? current.filter((id) => id !== source.id)
              : [...current, source.id])}
            onAccessibilityTap={() => setOutlineIds((current) => checked
              ? current.filter((id) => id !== source.id)
              : [...current, source.id])}
            style={[styles.checkRow, styles.control, { borderRadius: 10, borderWidth: 1, borderColor: checked ? colors.accent : colors.line }]}
          >
            <View style={[styles.checkboxBox, { borderColor: colors.line, backgroundColor: checked ? colors.accent : colors.surface }]}>
              {checked && <Text style={{ color: colors.surface, fontSize: 14 }}>✓</Text>}
            </View>
            <Text style={ink}>{source.title}</Text>
          </Pressable>
        );
      })}
      <Text style={muted}>补充要求（可选）</Text>
      <TextInput
        accessibilityLabel="目录补充要求"
        placeholder="例如：按周划分，每章一个任务点"
        placeholderTextColor={colors.muted}
        value={instruction}
        onChangeText={setInstruction}
        multiline
        style={[styles.input, { minHeight: 72, textAlignVertical: 'top', borderRadius: 10, borderColor: colors.line, backgroundColor: colors.surface }, ink]}
      />
      <View style={rowStyle}>
        {btn(workspace && workspace.chapters.length > 0 ? '重新生成目录' : '生成目录', () => void generateOutline(), '生成学习目录', busy)}
        {btn('取消', () => setManager({ kind: 'none' }), '取消生成目录')}
      </View>
    </View>
  ) : null;

  const undoable = !loadingMessages ? messages.find((message) => message.id === latestUndoId && message.status !== 'pending' && message.undoneAt == null) : undefined;
  const body = (
    <View style={[styles.fill, { gap: 10, padding: 12 }]}>
      <View style={[styles.pageHeader, { flexWrap: 'nowrap' }]}>
        <View>
          <Text accessibilityRole="header" style={[styles.heading, ink]}>AI 助手</Text>
          <Text style={muted}>项目权限：{PERMISSION_MODE_LABELS[project.permissionMode]}</Text>
        </View>
        {btn('关闭', close, '关闭 AI 助手', busy)}
      </View>
      <Text style={muted}>
        {provider
          ? `当前模型：${provider.name}（${provider.model}）`
          : '尚未配置模型接口，请到「设置 → AI 模型」添加。'}
      </Text>

      {Boolean(notice) && (
        <View style={[styles.banner, { borderRadius: 10, backgroundColor: colors.selected, borderColor: colors.line }]}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>{notice}</Text>
        </View>
      )}
      {Boolean(error) && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text>
      )}

      <View style={rowStyle}>
        {btn('新建对话', () => void newConversation(), '新建对话', busy)}
        {btn('重命名', () => {
          const target = conversations.find((item) => item.id === conversationId);
          setRenameTitle(target?.title ?? '');
          setManager({ kind: 'rename' });
          setError('');
        }, '重命名对话', !conversationId || busy)}
        {btn('删除', () => setManager({ kind: 'delete' }), '删除对话', !conversationId || busy, true)}
        {undoable && btn('一步撤销', () => void runMessageAction(undoable, 'undo'), '一步撤销最近一批 AI 操作', busy)}
      </View>

      {conversations.length > 0 && (
        <View style={rowStyle}>
          {conversations.map((item) => (
            <Pressable
              key={item.id}
               accessibilityRole="radio"
               accessibilityLabel={conversationLabel(item)}
               accessibilityState={{ checked: item.id === conversationId, disabled: busy }}
               disabled={busy}
              onPress={() => {
                setConversationId(item.id);
                setManager({ kind: 'none' });
                setError('');
              }}
               onAccessibilityTap={() => {
                 if (busy) return;
                setConversationId(item.id);
                setManager({ kind: 'none' });
                setError('');
              }}
              style={[styles.control, styles.option, {
                borderRadius: 10,
                borderColor: item.id === conversationId ? colors.accent : colors.line,
                backgroundColor: item.id === conversationId ? colors.selected : colors.surface,
              }]}
            >
              <Text style={[styles.controlText, item.id === conversationId ? { color: colors.accent } : ink]}>
                {item.title}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {managerView}

      <ScrollView style={styles.fill} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
        {loadingMessages ? <Text style={muted}>正在读取对话消息…</Text> : messages.length === 0 ? (
          <View style={panelStyle}>
            <Text style={[ink, { fontWeight: '600' }]}>
              {workspace ? '对话还没有消息' : '正在加载项目…'}
            </Text>
            <Text style={muted}>
              {sources.length
                ? '先按资料生成目录，AI 会读取选中的资料再创建章节和任务点；也可以直接在下方描述需求。'
                : '项目内还没有可读取的资料。先导入资料，再让 AI 按资料生成目录。'}
            </Text>
          </View>
        ) : messages.map(messageView)}
      </ScrollView>

      {btn('按资料生成目录', () => void openOutline(), '按资料生成目录', !canSend)}
      {hasPending && <Text style={muted}>请先确认或取消待执行的操作，再发送新消息。</Text>}

      <TextInput
        accessibilityLabel="给 AI 助手发消息"
        placeholder="给 AI 助手发消息"
        placeholderTextColor={colors.muted}
        value={input}
        onChangeText={(value) => updateInput(() => value)}
        multiline
        style={[styles.input, { minHeight: 60, textAlignVertical: 'top', borderRadius: 10, borderColor: colors.line, backgroundColor: colors.surface }, ink]}
      />
      <View style={rowStyle}>
        {btn(busy ? '正在处理…' : '发送', () => void submit(), '发送', !canSend || !input.trim())}
        <Text style={[muted, { alignSelf: 'center' }]}>{busy ? 'AI 正在处理，请稍候' : ''}</Text>
      </View>

      {extraction && (
        <SourceExtractor
          key={extraction.token}
          source={extraction.source}
          request={extraction.request}
          onResult={settleExtraction}
        />
      )}
    </View>
  );

  if (variant === 'modal') {
    return (
      <Modal visible animationType="slide" onRequestClose={() => { if (!busy) close(); }}>
        <View accessibilityLabel="AI 助手面板" style={[styles.fill, { backgroundColor: colors.canvas }]}>{body}</View>
      </Modal>
    );
  }

  return (
    <View
      accessibilityLabel="AI 助手面板"
      style={{
        width: 340,
        height: Math.max(420, Math.min(height - 160, 900)),
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: 12,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      {body}
    </View>
  );
}
