import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  motionTokens,
  shape,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  activeAiProvider,
  buildAiProjectState,
  createAiOperationExecutor,
  operationLabel,
  outlineGenerationPrompt,
  parseJsonObject,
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
import type { AssistantSurface } from '@zhiyu/design';
import { focusNativeView } from './accessibility-focus';
import { createDirectTransport } from './ai-client';
import { SourceExtractor } from './extract-bridge';
import { animationFallbackDelayMs } from './motion-fallback';
import { SheetSafeArea } from './sheet-safe-area';
import { nativeStyles as styles, type ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  AppTextField,
  Badge,
  CloseGlyph,
  IconButton,
  useNativePresence,
} from './ui';

type Source = Workspace['sources'][number];
type ManagerState =
  | { kind: 'none' }
  | { kind: 'rename' }
  | { kind: 'delete' }
  | { kind: 'outline' };

type LoadMessagesOptions = {
  animateNew?: boolean;
  instant?: boolean;
  resetFresh?: boolean;
  freshIds?: readonly string[];
};

type SendOutcome = {
  started: boolean;
  clean: boolean;
  failed: boolean;
  error?: string;
};

function videoCues(source: Source): SubtitleCue[] {
  if (!source.subtitles_json) return [];
  try {
    const parsed = JSON.parse(source.subtitles_json);
    return Array.isArray(parsed) ? (parsed as SubtitleCue[]) : [];
  } catch {
    return [];
  }
}

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

const OUTLINE_PROMPT_PREFIX = '请根据下面的资料';

function AnimatedMessage({
  fresh,
  reducedMotion,
  duration,
  offset,
  curve,
  style,
  children,
}: {
  fresh: boolean;
  reducedMotion: boolean;
  duration: number;
  offset: number;
  curve: readonly [number, number, number, number];
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const progress = useRef(new Animated.Value(fresh && !reducedMotion ? 0 : 1)).current;
  useEffect(() => {
    if (!fresh || reducedMotion) {
      progress.stopAnimation();
      progress.setValue(1);
      return undefined;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration,
      easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
      useNativeDriver: true,
    });
    animation.start();
    const settle = setTimeout(() => {
      progress.stopAnimation();
      progress.setValue(1);
    }, animationFallbackDelayMs(duration, reducedMotion));
    return () => {
      clearTimeout(settle);
      animation.stop();
      progress.setValue(1);
    };
  }, [curve, duration, fresh, progress, reducedMotion]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: [
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [offset, 0],
                extrapolate: 'clamp',
              }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

export function AssistantPanel({
  open,
  surface,
  project,
  repo,
  colors,
  appearanceStyle,
  motion,
  theme,
  windowWidth,
  windowHeight,
  returnFocusRef,
  input,
  updateInput,
  close,
  onChanged,
}: {
  open: boolean;
  surface: AssistantSurface;
  project: Project;
  repo: ProjectRepository;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
  windowHeight: number;
  returnFocusRef: RefObject<View | null>;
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
  const [sendStage, setSendStage] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manager, setManager] = useState<ManagerState>({ kind: 'none' });
  const [managerError, setManagerError] = useState('');
  const [renameTitle, setRenameTitle] = useState('');
  const [outlineIds, setOutlineIds] = useState<string[]>([]);
  const [instruction, setInstruction] = useState('');
  const [actionMessageId, setActionMessageId] = useState<string | null>(null);
  const [actionKind, setActionKind] = useState<'confirm' | 'cancel' | 'undo' | null>(null);
  const [freshIds, setFreshIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [extraction, setExtraction] = useState<{
    token: number;
    source: Source;
    request: ReadRequest;
  } | null>(null);

  const pendingRead = useRef<{ settle: (result: ReadResult) => void } | null>(null);
  const alive = useRef(true);
  const sendingRef = useRef(false);
  const explicitCloseRef = useRef(false);
  const wasOpenRef = useRef(false);
  const loadToken = useRef(0);
  const renderedConversationRef = useRef('');
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const nearBottomRef = useRef(true);
  const scrollFramesRef = useRef<number[]>([]);
  const scrollRef = useRef<ScrollView>(null);
  const composerRef = useRef<TextInput>(null);
  const renameInputRef = useRef<TextInput>(null);
  const outlineInstructionRef = useRef<TextInput>(null);

  const tokens = styleTokens[appearanceStyle];
  const effective = motionTokens(appearanceStyle, motion);
  const reducedMotion = effective.reduced;
  const role = surface === 'docked' ? 'nonModal' : 'modal';
  const phase = useNativePresence(role, appearanceStyle, motion, open);
  const mounted = phase !== 'closed';
  const progress = useRef(new Animated.Value(0)).current;

  const ink = { color: colors.ink };
  const muted = { color: colors.inkSecondary };
  const activeSettings = settings;
  const provider = activeSettings ? activeAiProvider(activeSettings) : null;
  const sources = workspace?.sources ?? [];
  const loadingMessages = loadedConversation !== conversationId;
  const hasPending = !loadingMessages && messages.some((message) => message.status === 'pending');
  const canSend = Boolean(workspace && !busy && !hasPending && !loadingMessages);
  const undoable = !loadingMessages
    ? messages.find(
        (message) =>
          message.id === latestUndoId &&
          message.status !== 'pending' &&
          message.undoneAt == null,
      )
    : undefined;
  const modelText =
    settings === null
      ? '检查模型接口…'
      : provider
        ? `模型可用 · ${provider.name}`
        : '模型未配置';

  const scrollToEnd = useCallback(
    (animated: boolean) => {
      for (const frame of scrollFramesRef.current) cancelAnimationFrame(frame);
      scrollFramesRef.current = [];
      const first = requestAnimationFrame(() => {
        const second = requestAnimationFrame(() => {
          scrollRef.current?.scrollToEnd({ animated: animated && !reducedMotion });
          scrollFramesRef.current = [];
        });
        scrollFramesRef.current = [second];
      });
      scrollFramesRef.current = [first];
    },
    [reducedMotion],
  );

  const applyMessages = useCallback(
    (
      list: AiMessage[],
      conversation: string,
      undoId: string | null,
      options: LoadMessagesOptions,
    ) => {
      const sameConversation = renderedConversationRef.current === conversation;
      const discovered = options.animateNew
        ? list
            .filter((message) => !seenMessageIdsRef.current.has(message.id))
            .map((message) => message.id)
        : [];
      const fresh = [...(options.freshIds ?? []), ...discovered];
      const near = nearBottomRef.current;
      seenMessageIdsRef.current = new Set(list.map((message) => message.id));
      renderedConversationRef.current = conversation;
      setMessages(list);
      setLoadedConversation(conversation);
      setLatestUndoId(undoId);
      setFreshIds((current) => {
        const next = new Set(options.resetFresh ? [] : current);
        for (const id of fresh) next.add(id);
        return next;
      });
      if (fresh.length) {
        const newest = list.find((message) => message.id === fresh[fresh.length - 1]);
        if (newest) {
          setAnnouncement(
            newest.role === 'user'
              ? '已发送消息'
              : newest.error
                ? 'AI 请求失败'
                : newest.status === 'pending'
                  ? 'AI 有待确认操作'
                  : 'AI 助手已回复',
          );
        }
      }
      if (options.instant) {
        nearBottomRef.current = true;
        setHasNewMessages(false);
        scrollToEnd(false);
      } else if (fresh.length) {
        if (sameConversation && !near) {
          setHasNewMessages(true);
        } else {
          setHasNewMessages(false);
          scrollToEnd(true);
        }
      }
    },
    [scrollToEnd],
  );

  const loadMessages = useCallback(
    async (
      conversation: string,
      options: LoadMessagesOptions = {},
    ): Promise<AiMessage[]> => {
      const token = ++loadToken.current;
      const [list, undoId] = await Promise.all([
        repo.listMessages(project.id, conversation),
        repo.latestAiUndoMessageId(project.id),
      ]);
      if (token === loadToken.current && alive.current) {
        applyMessages(list, conversation, undoId, options);
      }
      return list;
    },
    [applyMessages, project.id, repo],
  );

  const refreshConversations = useCallback(async (): Promise<Conversation[]> => {
    const list = await repo.listConversations(project.id);
    if (alive.current) setConversations(list);
    return list;
  }, [project.id, repo]);

  const refreshWorkspace = useCallback(async (): Promise<Workspace | null> => {
    try {
      const next = await repo.workspace(project.id);
      if (alive.current) setWorkspace(next);
      return next;
    } catch {
      return null;
    }
  }, [project.id, repo]);

  const settleExtraction = useCallback((result: ReadResult) => {
    const pending = pendingRead.current;
    pendingRead.current = null;
    if (!alive.current) return;
    setExtraction(null);
    pending?.settle(result);
  }, []);

  const readSource = useCallback(
    async (operation: SourceReadOperation, snapshot?: readonly Source[]): Promise<ReadResult> => {
      if (!alive.current) return { ok: false, code: 'READ_FAILED', error: '读取已取消' };
      try {
        const available = snapshot ?? (await repo.workspace(project.id)).sources;
        const source = available.find((item) => item.id === operation.sourceId);
        if (!source) return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到要读取的资料' };
        const kind: ReadableKind | null =
          source.kind === 'pdf' || source.kind === 'book' || source.kind === 'video'
            ? (source.kind as ReadableKind)
            : null;
        if (!kind) return { ok: false, code: 'UNSUPPORTED_SOURCE_KIND', error: '不支持的资料类型' };
        const meta = parseJsonObject(source.meta_json);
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
          return readSourceText(
            readable,
            {
              cues: videoCues(source),
              transcript: typeof meta.transcript === 'string' ? meta.transcript : '',
            },
            request,
          );
        }
        return await new Promise<ReadResult>((resolve) => {
          if (pendingRead.current) {
            resolve({ ok: false, code: 'READ_FAILED', error: '上一份资料还在读取中，请稍后重试' });
            return;
          }
          pendingRead.current = { settle: resolve };
          setExtraction({ token: Date.now() + Math.random(), source, request });
        });
      } catch (cause) {
        return { ok: false, code: 'READ_FAILED', error: errorText(cause, '读取资料失败') };
      }
    },
    [project.id, repo],
  );

  // Mount: load conversations, workspace and model settings.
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
        setConversationId(list[0]?.id ?? '');
      } catch (cause) {
        if (active) setError(errorText(cause, '无法读取 AI 助手数据'));
      }
    })();
    return () => {
      active = false;
      alive.current = false;
      for (const frame of scrollFramesRef.current) cancelAnimationFrame(frame);
      scrollFramesRef.current = [];
      pendingRead.current?.settle({ ok: false, code: 'READ_FAILED', error: '读取已取消' });
      pendingRead.current = null;
    };
  }, [project.id, repo]);

  // Re-read settings and project data whenever the panel reopens.
  useEffect(() => {
    if (!open) {
      setManager({ kind: 'none' });
      return;
    }
    let active = true;
    void Promise.all([repo.getAiSettings(), repo.workspace(project.id)])
      .then(([nextSettings, nextWorkspace]) => {
        if (!active) return;
        setSettings(nextSettings);
        setWorkspace(nextWorkspace);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, project.id, repo]);

  // Switching conversations restores history without replaying entrance animations.
  useEffect(() => {
    if (!conversationId) {
      loadToken.current += 1;
      renderedConversationRef.current = '';
      seenMessageIdsRef.current = new Set();
      setMessages([]);
      setLoadedConversation('');
      setLatestUndoId(null);
      setFreshIds(new Set());
      setHasNewMessages(false);
      return;
    }
    if (sendingRef.current) return;
    renderedConversationRef.current = '';
    seenMessageIdsRef.current = new Set();
    setMessages([]);
    setLoadedConversation('');
    setLatestUndoId(null);
    setFreshIds(new Set());
    setHasNewMessages(false);
    void loadMessages(conversationId, {
      animateNew: false,
      instant: true,
      resetFresh: true,
    }).catch((cause) => {
      if (alive.current) setError(errorText(cause, '读取对话消息失败'));
    });
  }, [conversationId, loadMessages]);

  // Right-edge slide driven by shared presence; reduced motion lands directly on the final state.
  useEffect(() => {
    if (!mounted) {
      progress.setValue(0);
      return undefined;
    }
    const animationTokens = motionTokens(appearanceStyle, motion);
    const target = phase === 'open' ? 1 : 0;
    if (reducedMotion) {
      progress.stopAnimation();
      progress.setValue(target);
      return undefined;
    }
    const curve =
      phase === 'open'
        ? animationTokens.curves.decelerate
        : animationTokens.curves.accelerate;
    const animation = Animated.timing(progress, {
      toValue: target,
      duration:
        phase === 'open'
          ? animationTokens.durations.enter
          : animationTokens.durations.exit,
      easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [appearanceStyle, motion, mounted, phase, progress, reducedMotion]);

  // Modal focus enters the composer and returns to the project header trigger on close.
  // A docked panel never traps focus; only its explicit close button returns focus.
  useEffect(() => {
    if (phase === 'open') {
      wasOpenRef.current = true;
      if (role !== 'modal') return undefined;
      composerRef.current?.focus();
      return undefined;
    }
    if (phase === 'closed' && wasOpenRef.current) {
      wasOpenRef.current = false;
      const shouldReturn = role === 'modal' || explicitCloseRef.current;
      explicitCloseRef.current = false;
      if (shouldReturn) {
        requestAnimationFrame(() => focusNativeView(returnFocusRef.current));
      }
    }
    return undefined;
  }, [phase, returnFocusRef, role]);

  function requestClose() {
    explicitCloseRef.current = true;
    close();
  }

  async function refreshAfterAction(conversation: string, animateNew: boolean) {
    await refreshConversations();
    await loadMessages(conversation, { animateNew, resetFresh: false });
    await refreshWorkspace();
    onChanged();
  }

  async function sendText(
    text: string,
    scopeSourceIds: string[] | null = null,
  ): Promise<SendOutcome> {
    const trimmed = text.trim();
    if (!trimmed || sendingRef.current || !workspace || loadingMessages || hasPending) {
      return { started: false, clean: false, failed: true, error: '当前对话正在处理，请稍候。' };
    }
    sendingRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setManagerError('');
    setSendStage(scopeSourceIds ? '正在读取资料并生成目录…' : '正在思考…');
    let currentId = conversationId;
    let started = false;
    let clean = false;
    let failed = false;
    let failure: string | undefined;
    try {
      const currentSettings = await repo.getAiSettings();
      if (alive.current) setSettings(currentSettings);
      const activeProvider = activeAiProvider(currentSettings);
      if (!activeProvider) {
        failure = '尚未配置可用的模型接口，请先到「设置 → 模型接口」添加并设为当前。';
        failed = true;
        setError(failure);
        return { started, clean, failed, error: failure };
      }
      let target = conversations.find((item) => item.id === conversationId) ?? null;
      if (!target) {
        target = await repo.createConversation(project.id);
        if (alive.current) {
          setConversations((current) => [target as Conversation, ...current]);
          setConversationId(target.id);
          renderedConversationRef.current = target.id;
          seenMessageIdsRef.current = new Set();
        }
        currentId = target.id;
      }
      const conversation = target;
      const appended = await repo.appendMessage(project.id, conversation.id, {
        role: 'user',
        text: trimmed,
      });
      started = true;
      await loadMessages(conversation.id, {
        freshIds: [appended.id],
        instant: true,
        resetFresh: false,
      });
      const history = await repo.listMessages(project.id, conversation.id);
      let snapshotSources: Source[] = [];
      const getBatchState = async () => {
        const [currentProject, currentWorkspace] = await Promise.all([
          repo.getProject(project.id),
          repo.workspace(project.id),
        ]);
        if (!currentProject) throw new Error('此项目已不存在');
        snapshotSources = currentWorkspace.sources;
        return buildAiProjectState(currentProject, currentWorkspace);
      };
      const result = await runAssistantTurn({
        provider: activeProvider,
        transport: createDirectTransport(),
        state: await getBatchState(),
        getState: getBatchState,
        projectId: project.id,
        conversationId: conversation.id,
        history,
        execute: createAiOperationExecutor(repo, project.id),
        read: (operation) => readSource(operation, snapshotSources),
        record: (message) => repo.appendMessage(project.id, conversation.id, message),
        recordBatch: (mode, plan) => repo.recordAiBatch(project.id, conversation.id, mode, plan),
        sourceIds: scopeSourceIds,
      });
      const rejected = result.messages.find(
        (message) => message.review && !message.review.approved,
      );
      if (result.status === 'failed') {
        failed = true;
        failure = result.error || 'AI 回复无法执行';
      } else if (rejected?.review) {
        failed = true;
        failure = `自动审核拒绝：${rejected.review.reason}`;
      } else if (result.status === 'limit') {
        setNotice('本轮操作轮次已达上限，可以继续发送消息让 AI 接着处理');
      } else if (result.status === 'pending') {
        setNotice('待确认：请先处理下面的项目操作，再继续发送新消息。');
      } else {
        clean = true;
      }
      await refreshAfterAction(conversation.id, true);
      if (clean && scopeSourceIds === null) {
        updateInput((current) => (current === text ? '' : current));
      }
      if (alive.current) {
        try {
          setSettings(await repo.getAiSettings());
        } catch {
          // keep the last known provider state
        }
      }
      return { started, clean, failed, error: failure };
    } catch (cause) {
      failure = errorText(cause, '发送消息失败');
      failed = true;
      if (alive.current) setError(failure);
      if (currentId) {
        try {
          await loadMessages(currentId, { animateNew: false, resetFresh: false });
        } catch {
          // preserve the original request error
        }
      }
      return { started, clean: false, failed, error: failure };
    } finally {
      sendingRef.current = false;
      if (alive.current) {
        setBusy(false);
        setSendStage('');
        setActionMessageId(null);
        setActionKind(null);
      }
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
    setActionMessageId(message.id);
    setActionKind(action);
    let succeeded = false;
    try {
      if (action === 'undo') {
        const updated = await repo.undoAiMessage(project.id, conversationId, message.id);
        if (alive.current) {
          setNotice(`已撤销 AI 操作，恢复 ${updated.undoRestored ?? 0} 项变更`);
          setAnnouncement('已撤销最近一批 AI 操作');
        }
        succeeded = true;
      } else {
        const currentSources = action === 'confirm' ? (await repo.workspace(project.id)).sources : [];
        const getState = async () => {
          const [currentProject, currentWorkspace] = await Promise.all([
            repo.getProject(project.id),
            repo.workspace(project.id),
          ]);
          if (!currentProject) throw new Error('此项目已不存在');
          return buildAiProjectState(currentProject, currentWorkspace);
        };
        const updated = await resumeAssistantBatch(
          {
            state: await getState(),
            getState,
            projectId: project.id,
            execute: createAiOperationExecutor(repo, project.id),
            read: (operation) => readSource(operation, currentSources),
            resolvePending: (id, resolve) =>
              repo.resolvePendingAiMessage(project.id, conversationId, id, resolve),
          },
          message.id,
          action === 'confirm',
        );
        if (updated.error) {
          if (alive.current) setError(updated.error);
        } else {
          succeeded = true;
          if (alive.current) {
            setNotice(
              action === 'cancel'
                ? '已取消剩余操作，之前执行的安全操作不会自动撤销'
                : '已处理待确认的操作',
            );
            setAnnouncement(
              action === 'cancel' ? '已取消剩余项目操作' : '已确认并继续执行项目操作',
            );
          }
        }
      }
      if (succeeded && alive.current) {
        await refreshAfterAction(conversationId, false);
      }
    } catch (cause) {
      if (alive.current) setError(errorText(cause, '无法处理 AI 项目操作'));
    } finally {
      sendingRef.current = false;
      if (alive.current) {
        setBusy(false);
        setActionMessageId(null);
        setActionKind(null);
      }
    }
  }

  async function newConversation() {
    if (busy || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      const conversation = await repo.createConversation(project.id);
      await refreshConversations();
      if (alive.current) {
        setConversationId(conversation.id);
        setManager({ kind: 'none' });
        setError('');
        setAnnouncement('已新建对话');
      }
    } catch (cause) {
      if (alive.current) setError(errorText(cause, '新建对话失败'));
    } finally {
      sendingRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function openOutline() {
    if (busy || sendingRef.current) return;
    const next = await refreshWorkspace();
    if (alive.current) {
      setOutlineIds((next?.sources ?? sources).map((item) => item.id));
      setInstruction('');
      setManagerError('');
      setManager({ kind: 'outline' });
      setError('');
    }
  }

  async function generateOutline() {
    if (!workspace || busy || sendingRef.current) return;
    const state = buildAiProjectState(project, workspace);
    const chosen = state.sources.filter((source) => outlineIds.includes(source.id));
    if (!chosen.length) {
      setManagerError('请至少选择一份资料');
      return;
    }
    const prompt = outlineGenerationPrompt(chosen, {
      instruction,
      regenerate: state.chapters.length > 0,
    });
    setManagerError('');
    const outcome = await sendText(prompt, chosen.map((source) => source.id));
    if (outcome.started && !outcome.failed) {
      setManager({ kind: 'none' });
      setInstruction('');
    } else {
      setManagerError(
        outcome.error ?? '无法生成目录，请检查模型接口或网络后重试。',
      );
    }
  }

  async function renameConversation() {
    const target = conversations.find((item) => item.id === conversationId);
    if (!target || busy || sendingRef.current) return;
    let title = '';
    try {
      title = validateConversationTitle(renameTitle);
    } catch (cause) {
      setManagerError(errorText(cause, '请输入对话名称'));
      return;
    }
    sendingRef.current = true;
    setBusy(true);
    setManagerError('');
    try {
      await repo.renameConversation(project.id, target.id, title);
      await refreshConversations();
      if (alive.current) {
        setManager({ kind: 'none' });
        setNotice('已重命名对话');
        setAnnouncement(`已重命名对话为「${title}」`);
      }
    } catch (cause) {
      if (alive.current) setManagerError(errorText(cause, '重命名对话失败'));
    } finally {
      sendingRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function deleteConversation() {
    const target = conversations.find((item) => item.id === conversationId);
    if (!target || busy || sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    setManagerError('');
    try {
      await repo.deleteConversation(project.id, target.id);
      const list = await refreshConversations();
      if (alive.current) {
        setConversationId(list[0]?.id ?? '');
        setMessages([]);
        setManager({ kind: 'none' });
        setNotice('已删除对话');
        setAnnouncement('已删除对话');
      }
    } catch (cause) {
      if (alive.current) setManagerError(errorText(cause, '删除对话失败'));
    } finally {
      sendingRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function conversationLabel(item: Conversation): string {
    return '对话「' + item.title + '」';
  }

  function messageView(message: AiMessage) {
    const outline = message.role === 'user' && message.text.startsWith(OUTLINE_PROMPT_PREFIX);
    const results = new Map(message.results.map((result) => [result.index, result]));
    const processing = busy && actionMessageId === message.id && actionKind !== null;
    const failed = message.status === 'failed';
    const isUser = message.role === 'user';
    const bubbleStyle: StyleProp<ViewStyle> = [
      s.message,
      {
        backgroundColor: isUser ? colors.accentSoft : colors.inset,
        borderColor: failed ? colors.danger : isUser ? 'transparent' : colors.line,
        borderRadius: tokens.radii.inset,
      },
      failed && { backgroundColor: colors.dangerSoft },
      isUser ? s.messageUser : s.messageAssistant,
    ];
    return (
      <AnimatedMessage
        key={message.id}
        fresh={freshIds.has(message.id)}
        reducedMotion={reducedMotion}
        duration={effective.durations.enter}
        offset={effective.offsets.small}
        curve={effective.curves.decelerate}
        style={bubbleStyle}
      >
        <View style={s.messageMeta}>
          <Text style={muted}>{isUser ? '你' : 'AI 助手'}</Text>
          {message.status === 'pending' && (
            <Badge
              label="待确认"
              tone="buoy"
              appearanceStyle={appearanceStyle}
              colors={colors}
            />
          )}
          {failed && (
            <Badge
              label="失败"
              tone="danger"
              appearanceStyle={appearanceStyle}
              colors={colors}
            />
          )}
          {message.undoneAt != null && (
            <Badge
              label="已撤销"
              tone="neutral"
              appearanceStyle={appearanceStyle}
              colors={colors}
            />
          )}
        </View>
        {outline ? (
          <Text style={ink}>
            {message.text.startsWith(OUTLINE_PROMPT_PREFIX + '重新')
              ? '按资料重新生成学习目录'
              : '按资料生成学习目录'}
          </Text>
        ) : message.text ? (
          <Text style={[ink, s.messageText]}>{message.text}</Text>
        ) : null}
        {message.error && (
          <View
            style={[
              s.errorInline,
              {
                borderColor: colors.danger,
                backgroundColor: colors.dangerSoft,
                borderRadius: tokens.radii.inset,
              },
            ]}
          >
            <Text style={{ color: colors.danger, fontWeight: '700' }}>!</Text>
            <View style={{ flex: 1, gap: space.xxs }}>
              <Text accessibilityRole="alert" style={ink}>
                {message.error}
              </Text>
              <Text style={muted}>项目没有写入这批操作，可调整请求后重试。</Text>
            </View>
          </View>
        )}
        {message.review && (
          <View
            style={[
              s.reviewBox,
              {
                borderColor: message.review.approved ? colors.accent : colors.danger,
                backgroundColor: message.review.approved
                  ? colors.accentSoft
                  : colors.dangerSoft,
                borderRadius: tokens.radii.inset,
              },
            ]}
          >
            <Text
              style={{
                color: message.review.approved ? colors.accent : colors.danger,
                fontWeight: '600',
              }}
            >
              {`自动审核${message.review.approved ? '通过' : '拒绝'}：${message.review.reason}`}
            </Text>
            {!message.review.approved && (
              <Text style={muted}>未写入项目。可调整请求或项目权限后重试。</Text>
            )}
          </View>
        )}
        {message.operations.length > 0 && (
          <View style={s.results}>
            <Text style={muted}>项目操作</Text>
            {message.operations.map((operation, index) => {
              const result = results.get(index);
              const pending =
                message.status === 'pending' && message.pending && index >= message.pending.index;
              const name =
                typeof operation.type === 'string' ? operationLabel(operation.type) : '项目操作';
              const label =
                result?.message || `${name}（${pending ? '待确认' : '未执行'}）`;
              const target = [operation.title, operation.chapterId, operation.parentId]
                .filter(
                  (value): value is string => typeof value === 'string' && Boolean(value),
                )
                .join(' · ');
              const skipped =
                result?.code === 'CANCELLED' || result?.code === 'SKIPPED';
              const statusText = result
                ? result.ok
                  ? '成功'
                  : result.code === 'CANCELLED'
                    ? '已取消'
                    : result.code === 'SKIPPED'
                      ? '已跳过'
                      : '失败'
                : pending
                  ? '待确认'
                  : '未执行';
              const color = result?.ok
                ? colors.accent
                : skipped
                  ? colors.inkSecondary
                  : result
                    ? colors.danger
                    : colors.inkSecondary;
              return (
                <View
                  key={index}
                  style={[
                    s.resultRow,
                    {
                      borderRadius: tokens.radii.control,
                      borderColor: result?.ok
                        ? colors.accent
                        : result && !skipped
                          ? colors.danger
                          : colors.line,
                      backgroundColor: result?.ok
                        ? colors.surface
                        : result && !skipped
                          ? colors.dangerSoft
                          : colors.surface,
                    },
                  ]}
                >
                  <Text style={[s.resultCopy, { color: result?.ok ? colors.ink : color }]}>
                    {label}
                    {pending && target ? `：${target}` : ''}
                  </Text>
                  <Text style={[s.resultStatus, { color }]}>{statusText}</Text>
                </View>
              );
            })}
          </View>
        )}
        {message.status === 'pending' && (
          <View
            style={[
              s.pendingBox,
              {
                borderColor: colors.buoy,
                backgroundColor: colors.buoySoft,
                borderRadius: tokens.radii.inset,
              },
            ]}
          >
            <View style={s.rowWrap}>
              <Text style={[ink, s.bold]}>待确认的项目操作</Text>
              <Badge
                label="待确认"
                tone="buoy"
                appearanceStyle={appearanceStyle}
                colors={colors}
              />
            </View>
            <Text style={muted}>
              以下操作尚未执行。取消不会撤回已执行的安全操作。
            </Text>
            <View style={s.rowWrap}>
              <AppButton
                label="确认执行"
                accessibilityLabel="确认执行剩余 AI 操作"
                variant="primary"
                disabled={busy}
                busy={processing && actionKind === 'confirm'}
                busyLabel="正在确认…"
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
                onPress={() => void runMessageAction(message, 'confirm')}
              />
              <AppButton
                label="取消剩余操作"
                accessibilityLabel="取消剩余 AI 操作"
                variant="secondary"
                disabled={busy}
                busy={processing && actionKind === 'cancel'}
                busyLabel="正在取消…"
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
                onPress={() => void runMessageAction(message, 'cancel')}
              />
            </View>
            {processing && (
              <Text accessibilityLiveRegion="polite" style={muted}>
                {actionKind === 'confirm' ? '正在确认并执行剩余操作…' : '正在取消剩余操作…'}
              </Text>
            )}
          </View>
        )}
        {processing && actionKind === 'undo' && (
          <Text accessibilityLiveRegion="polite" style={muted}>
            正在撤销最近一批操作…
          </Text>
        )}
        {message.undoneAt != null && (
          <Text style={{ color: colors.accent }}>
            已撤销 · 恢复 {message.undoRestored ?? 0} 项 ·{' '}
            {new Date(message.undoneAt).toLocaleString()}
          </Text>
        )}
      </AnimatedMessage>
    );
  }

  const emptyState = (
    <View
      style={[
        s.emptyBox,
        { borderColor: colors.line, backgroundColor: colors.surface },
      ]}
    >
      <Text style={[ink, s.emptyTitle]}>
        {workspace ? '开始与 AI 协作' : '正在加载项目…'}
      </Text>
      <Text style={[muted, s.centerText]}>
        {!workspace
          ? '正在读取项目资料与对话…'
          : sources.length
            ? '先按资料生成目录，AI 会读取选中的资料再创建章节和任务点；也可以直接描述你的需求。'
            : '项目内还没有可读取的资料。请先在「资料」页导入，再让 AI 按资料生成目录。'}
      </Text>
      {workspace && (
        <AppButton
          label="按资料生成目录"
          accessibilityLabel="按资料生成目录"
          variant="secondary"
          disabled={!sources.length || !canSend}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          onPress={() => void openOutline()}
        />
      )}
      {workspace && !sources.length && (
        <Text style={muted}>没有资料时无法生成目录，请先导入资料。</Text>
      )}
    </View>
  );

  const managerTitle =
    manager.kind === 'outline'
      ? '按资料生成目录'
      : manager.kind === 'rename'
        ? '重命名对话'
        : manager.kind === 'delete'
          ? '删除对话'
          : '';
  const managerModal = (
    <AppModal
      visible={manager.kind !== 'none'}
      title={managerTitle}
      busy={busy}
      onRequestClose={() => {
        if (!busy && !sendingRef.current) {
          setManager({ kind: 'none' });
          setManagerError('');
        }
      }}
      appearanceStyle={appearanceStyle}
      motion={motion}
      theme={theme}
      colors={colors}
      windowWidth={windowWidth}
      windowHeight={windowHeight}
      initialFocusRef={
        manager.kind === 'rename'
          ? renameInputRef
          : manager.kind === 'outline'
            ? outlineInstructionRef
            : undefined
      }
      actions={
        manager.kind === 'none' ? null : (
          <>
            <AppButton
              label="取消"
              variant="secondary"
              disabled={busy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => {
                setManager({ kind: 'none' });
                setManagerError('');
              }}
            />
            {manager.kind === 'outline' ? (
              <AppButton
                label={
                  workspace && workspace.chapters.length > 0 ? '重新生成目录' : '生成目录'
                }
                accessibilityLabel="生成学习目录"
                variant="primary"
                busy={busy}
                busyLabel="正在生成…"
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
                onPress={() => void generateOutline()}
              />
            ) : manager.kind === 'rename' ? (
              <AppButton
                label="保存"
                accessibilityLabel="保存对话名称"
                variant="primary"
                busy={busy}
                busyLabel="正在保存…"
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
                onPress={() => void renameConversation()}
              />
            ) : (
              <AppButton
                label="删除"
                accessibilityLabel="确认删除对话"
                variant="danger"
                busy={busy}
                busyLabel="正在删除…"
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
                onPress={() => void deleteConversation()}
              />
            )}
          </>
        )
      }
    >
      {manager.kind === 'outline' && (
        <View style={s.managerBody}>
          <Text style={muted}>
            AI 会先按范围读取选中的资料，再创建最多三级的章节和带资料范围的任务点；
            没有可读文本的资料会被跳过，并在对话里说明。
          </Text>
          {workspace && workspace.chapters.length > 0 && (
            <Text style={{ color: colors.buoy }}>
              项目中已有学习目录，本次会按选中的资料重新生成；旧内容可能需要手动清理。
            </Text>
          )}
          <View style={s.rowWrap}>
            <AppButton
              label="全选资料"
              variant="secondary"
              disabled={busy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => setOutlineIds(sources.map((item) => item.id))}
            />
            <AppButton
              label="清空选择"
              variant="secondary"
              disabled={busy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => setOutlineIds([])}
            />
          </View>
          {sources.length === 0 && (
            <Text style={muted}>项目里还没有资料，请先在「资料」页导入。</Text>
          )}
          {sources.map((source) => {
            const checked = outlineIds.includes(source.id);
            return (
              <Pressable
                key={source.id}
                accessibilityRole="checkbox"
                accessibilityLabel={`资料「${source.title}」`}
                accessibilityState={{ checked, disabled: busy }}
                disabled={busy}
                onPress={() =>
                  setOutlineIds((current) =>
                    checked
                      ? current.filter((id) => id !== source.id)
                      : [...current, source.id],
                  )
                }
                style={[
                  s.checkRow,
                  {
                      minHeight: tokens.density.minTarget,
                    borderRadius: tokens.radii.control,
                    borderColor: checked ? colors.accent : colors.controlBorder,
                  },
                ]}
              >
                <View
                  style={[
                    s.checkboxBox,
                    {
                      borderColor: colors.controlBorder,
                      backgroundColor: checked ? colors.accent : colors.surface,
                    },
                  ]}
                >
                  {checked && <Text style={{ color: colors.onAccent, fontSize: 14 }}>✓</Text>}
                </View>
                <Text style={[ink, s.flexText]}>{source.title}</Text>
              </Pressable>
            );
          })}
          <AppTextField
            ref={outlineInstructionRef}
            label="目录补充要求"
            placeholder="例如：按周划分，每章一个任务点"
            value={instruction}
            editable={!busy}
            onChangeText={setInstruction}
            multiline
            appearanceStyle={appearanceStyle}
            colors={colors}
            style={{ minHeight: 72, textAlignVertical: 'top' }}
          />
          {managerError && (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {managerError}
            </Text>
          )}
        </View>
      )}
      {manager.kind === 'rename' && (
        <View style={s.managerBody}>
          <AppTextField
            ref={renameInputRef}
            label="对话名称"
            value={renameTitle}
            editable={!busy}
            onChangeText={(value) => {
              setRenameTitle(value);
              setManagerError('');
            }}
            error={managerError || undefined}
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
        </View>
      )}
      {manager.kind === 'delete' && (
        <View style={s.managerBody}>
          <Text style={ink}>
            删除对话「{conversations.find((item) => item.id === conversationId)?.title ?? ''}」
            及其消息？项目结构不会改变。
          </Text>
          {managerError && (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {managerError}
            </Text>
          )}
        </View>
      )}
    </AppModal>
  );

  if (!mounted) return null;

  const panelWidth =
    surface === 'fullscreen'
      ? windowWidth
      : Math.min(tokens.assistant.width, windowWidth);
  const body = (
    <View style={[s.panelBody, { backgroundColor: colors.surface }]}>
      <View
        style={[
          s.header,
          {
            borderBottomColor: colors.line,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <View style={s.headerIdentity}>
          <View
            style={[
              s.headerIcon,
              {
                backgroundColor: colors.accentSoft,
                borderRadius: tokens.radii.control,
              },
            ]}
          >
            <Text accessibilityElementsHidden importantForAccessibility="no" style={{ color: colors.accent, fontWeight: '700' }}>
              ✦
            </Text>
          </View>
          <View style={s.flexText}>
            <Text accessibilityRole="header" style={[ink, s.heading]}>
              AI 助手
            </Text>
            <View style={s.rowWrap}>
              <Badge
                label={PERMISSION_MODE_LABELS[project.permissionMode]}
                tone={project.permissionMode === 'trust' ? 'accent' : 'neutral'}
                appearanceStyle={appearanceStyle}
                colors={colors}
              />
              <Text style={[muted, s.metaText]}>{modelText}</Text>
            </View>
          </View>
        </View>
        <IconButton
          label="关闭 AI 助手"
          onPress={requestClose}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        >
          <CloseGlyph color={colors.inkSecondary} />
        </IconButton>
      </View>

      <View
        style={[
          s.toolbar,
          { borderBottomColor: colors.line, backgroundColor: colors.surface },
        ]}
      >
        {conversations.length > 0 && (
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="当前对话"
            style={s.rowWrap}
          >
            {conversations.map((item) => {
              const selected = item.id === conversationId;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityLabel={conversationLabel(item)}
                  accessibilityState={{ checked: selected, disabled: busy }}
                  disabled={busy}
                  onPress={() => {
                    setConversationId(item.id);
                    setManager({ kind: 'none' });
                    setError('');
                    setNotice('');
                  }}
                  style={[
                    s.conversationChip,
                    {
                      minHeight: tokens.density.minTarget,
                      borderRadius: tokens.radii.control,
                      borderColor: selected ? colors.accent : colors.controlBorder,
                      backgroundColor: selected ? colors.accentSoft : colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[
                      s.conversationChipText,
                      { color: selected ? colors.accent : colors.ink },
                    ]}
                  >
                    {item.title}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <View style={s.rowWrap}>
          <AppButton
            label="新建对话"
            variant="text"
            disabled={busy}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            onPress={() => void newConversation()}
          />
          <AppButton
            label="重命名"
            accessibilityLabel="重命名对话"
            variant="text"
            disabled={!conversationId || busy}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            onPress={() => {
              const target = conversations.find((item) => item.id === conversationId);
              setRenameTitle(target?.title ?? '');
              setManagerError('');
              setManager({ kind: 'rename' });
            }}
          />
          <AppButton
            label="删除"
            accessibilityLabel="删除对话"
            variant="dangerText"
            disabled={!conversationId || busy}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            onPress={() => {
              setManagerError('');
              setManager({ kind: 'delete' });
            }}
          />
          {undoable && (
            <AppButton
              label="一步撤销"
              accessibilityLabel="一步撤销最近一批 AI 操作"
              variant="text"
              disabled={busy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => void runMessageAction(undoable, 'undo')}
            />
          )}
          {messages.length > 0 && (
            <AppButton
              label="按资料生成目录"
              variant="secondary"
              disabled={!sources.length || !canSend}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => void openOutline()}
            />
          )}
        </View>
        {messages.length > 0 && !sources.length && (
          <Text style={[muted, s.metaText]}>
            项目内还没有资料，请先在「资料」页导入后再生成目录。
          </Text>
        )}
        {hasPending && (
          <Text style={[muted, s.metaText]}>
            请先确认或取消待执行的操作，再发送新消息。
          </Text>
        )}
      </View>

      {Boolean(notice) && (
        <View
          style={[
            s.noticeBox,
            { borderColor: colors.line, backgroundColor: colors.accentSoft },
          ]}
        >
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>
            {notice}
          </Text>
        </View>
      )}
      {Boolean(error) && (
        <View
          style={[
            s.errorBox,
            { borderColor: colors.danger, backgroundColor: colors.dangerSoft },
          ]}
        >
          <Text accessibilityRole="alert" style={{ color: colors.danger, fontWeight: '600' }}>
            {error}
          </Text>
          <Text style={muted}>输入内容已保留，请检查模型接口、网络或代理设置后重试。</Text>
        </View>
      )}

      <View style={s.messagesWrap}>
        <ScrollView
          ref={scrollRef}
          style={s.messagesScroll}
          contentContainerStyle={s.messagesContent}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          accessibilityLabel="对话消息"
          onScroll={(event) => {
            const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
            const near =
              contentOffset.y + layoutMeasurement.height >= contentSize.height - 64;
            nearBottomRef.current = near;
            if (near) setHasNewMessages(false);
          }}
        >
          {settings !== null && !provider && (
            <View
              style={[
                s.noticeBox,
                { borderColor: colors.line, backgroundColor: colors.surface },
              ]}
            >
              <Text style={ink}>模型未配置</Text>
              <Text style={muted}>
                请先到「设置 → 模型接口」添加并设为当前接口。输入内容会保留。
              </Text>
            </View>
          )}
          {loadingMessages ? (
            <Text style={muted}>正在读取对话消息…</Text>
          ) : messages.length === 0 ? (
            emptyState
          ) : (
            messages.map(messageView)
          )}
          {busy && !actionMessageId && (
            <View style={s.processing}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text accessibilityLiveRegion="polite" style={muted}>
                {sendStage || '正在处理…'}
              </Text>
            </View>
          )}
        </ScrollView>
        {hasNewMessages && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="有新消息"
            onPress={() => {
              setHasNewMessages(false);
              nearBottomRef.current = true;
              scrollToEnd(true);
            }}
            style={[
              s.newMessagesButton,
              {
                minHeight: tokens.density.minTarget,
                borderRadius: tokens.radii.pill,
                borderColor: colors.accent,
                backgroundColor: colors.surface,
              },
            ]}
          >
            <Text style={{ color: colors.accent, fontWeight: '600' }}>有新消息</Text>
          </Pressable>
        )}
      </View>

      <View
        style={[
          s.composer,
          { borderTopColor: colors.line, backgroundColor: colors.surface },
        ]}
      >
        <TextInput
          ref={composerRef}
          accessibilityLabel="给 AI 助手发消息"
          placeholder="描述你想调整的章节或任务点"
          placeholderTextColor={colors.inkTertiary}
          value={input}
          onChangeText={(value) => updateInput(() => value)}
          multiline
          style={[
            s.composerInput,
            {
              borderColor: colors.controlBorder,
              backgroundColor: colors.surface,
              color: colors.ink,
              borderRadius: tokens.radii.control,
            },
          ]}
        />
        <View style={s.composerFooter}>
          <Text style={[muted, s.composerHint]}>
            {!provider && settings !== null
              ? '请先在设置页配置模型接口。'
              : hasPending
                ? '请先确认或取消待执行操作。'
                : busy
                  ? sendStage || '正在处理，请稍候…'
                  : '发送前会读取最新项目权限。'}
          </Text>
          <AppButton
            label="发送"
            accessibilityLabel="发送"
            variant="primary"
            busy={busy && !actionMessageId}
            busyLabel="正在处理…"
            disabled={!canSend || !input.trim() || (settings !== null && !provider)}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            onPress={() => void submit()}
          />
        </View>
        <Text style={s.srOnly} accessibilityLiveRegion="polite">
          {announcement}
        </Text>
      </View>
    </View>
  );

  const panelStyle: StyleProp<ViewStyle> = [
    s.panel,
    {
      width: panelWidth,
      height: '100%',
      backgroundColor: colors.surface,
      borderLeftColor: colors.line,
      borderLeftWidth: surface === 'fullscreen' ? 0 : StyleSheet.hairlineWidth,
      shadowColor: tokens.nativeElevation[theme].overlay.shadowColor,
      shadowOpacity: tokens.nativeElevation[theme].overlay.shadowOpacity,
      shadowRadius: tokens.nativeElevation[theme].overlay.shadowRadius,
      shadowOffset: tokens.nativeElevation[theme].overlay.shadowOffset,
      elevation: tokens.nativeElevation[theme].overlay.elevation,
    },
    surface === 'modal' && {
      borderTopLeftRadius: tokens.radii.card,
      borderBottomLeftRadius: tokens.radii.card,
    },
    {
      transform: [
        {
          translateX: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [panelWidth, 0],
            extrapolate: 'clamp',
          }),
        },
      ],
    },
  ];

  const panel = (
    <Animated.View
      accessibilityLabel="AI 助手面板"
      accessibilityViewIsModal={surface !== 'docked' || undefined}
      onAccessibilityEscape={surface === 'docked' ? undefined : requestClose}
      style={panelStyle}
    >
      <SheetSafeArea
        enabled={Platform.OS === 'android' && surface !== 'docked'}
        edges={['top', 'bottom']}
        style={s.fill}
      >
        {body}
      </SheetSafeArea>
    </Animated.View>
  );

  const extractionView = extraction ? (
    <SourceExtractor
      key={extraction.token}
      source={extraction.source}
      request={extraction.request}
      onResult={settleExtraction}
    />
  ) : null;

  if (surface === 'docked') {
    return (
      <>
        {panel}
        {managerModal}
        {extractionView}
      </>
    );
  }

  return (
    <>
      <Modal
        visible
        transparent={surface === 'modal'}
        animationType="none"
        onRequestClose={requestClose}
        statusBarTranslucent={Platform.OS === 'android'}
      >
        <View
          style={[
            s.fill,
            { backgroundColor: surface === 'fullscreen' ? colors.surface : 'transparent' },
          ]}
        >
          {surface === 'modal' && (
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: colors.scrim, opacity: progress },
              ]}
            />
          )}
          <KeyboardAvoidingView
            behavior={Platform.OS === 'android' ? 'height' : undefined}
            style={[s.fill, surface === 'modal' && s.alignEnd]}
          >
            {panel}
          </KeyboardAvoidingView>
        </View>
      </Modal>
      {managerModal}
      {extractionView}
    </>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, minHeight: 0, minWidth: 0 },
  alignEnd: { alignItems: 'flex-end' },
  flexText: { flex: 1, minWidth: 0 },
  rowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xxs,
    minWidth: 0,
  },
  bold: { fontWeight: '600' },
  centerText: { textAlign: 'center' },
  metaText: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    flexShrink: 1,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
  panel: {
    overflow: 'hidden',
  },
  panelBody: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.md,
    paddingBottom: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerIdentity: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    flex: 1,
    minWidth: 0,
  },
  headerIcon: {
    width: space.xxl,
    height: space.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heading: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
  },
  toolbar: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  conversationChip: {
    minHeight: styleTokens.winui.density.minTarget,
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderWidth: 1,
    flexShrink: 1,
  },
  conversationChipText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
  },
  noticeBox: {
    borderWidth: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    gap: space.xxs,
  },
  errorBox: {
    borderWidth: 1,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xxs,
  },
  messagesWrap: {
    flex: 1,
    minHeight: 0,
    position: 'relative',
  },
  messagesScroll: {
    flex: 1,
    minHeight: 0,
  },
  messagesContent: {
    gap: space.sm,
    padding: space.md,
    flexGrow: 1,
  },
  message: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: 1,
    minWidth: 0,
  },
  messageUser: {
    alignSelf: 'flex-end',
    maxWidth: '88%',
  },
  messageAssistant: {
    alignSelf: 'stretch',
  },
  messageMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
  },
  messageText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  errorInline: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.xs,
    borderWidth: 1,
    padding: space.sm,
  },
  reviewBox: {
    gap: space.xxs,
    borderWidth: 1,
    padding: space.sm,
  },
  results: {
    gap: space.xxs,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.xs,
    borderWidth: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  resultCopy: {
    flex: 1,
    minWidth: 0,
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
  },
  resultStatus: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '600',
  },
  pendingBox: {
    gap: space.xs,
    borderWidth: 1,
    padding: space.sm,
  },
  emptyBox: {
    alignSelf: 'center',
    alignItems: 'center',
    gap: space.sm,
    width: '100%',
    maxWidth: 360,
    marginVertical: 'auto',
    borderWidth: 1,
    borderStyle: 'dashed',
    padding: space.lg,
  },
  emptyTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
  },
  processing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    padding: space.sm,
  },
  newMessagesButton: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: space.sm,
    minHeight: styleTokens.winui.density.minTarget,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderWidth: 1,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 2,
  },
  composer: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  composerInput: {
    minHeight: 72,
    maxHeight: 180,
    borderWidth: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    textAlignVertical: 'top',
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
  },
  composerFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.xs,
  },
  composerHint: {
    flex: 1,
    minWidth: 120,
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
  },
  managerBody: {
    gap: space.sm,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: styleTokens.winui.density.minTarget,
    borderWidth: 1,
    paddingHorizontal: space.sm,
  },
  checkboxBox: {
    width: space.lg,
    height: space.lg,
    borderRadius: shape.checkbox,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
