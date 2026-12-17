'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { focusReturnTarget } from '@zhiyu/design';
import {
  activeAiProvider,
  buildAiProjectState,
  createAiOperationExecutor,
  operationLabel,
  outlineGenerationPrompt,
  PERMISSION_MODE_LABELS,
  resumeAssistantBatch,
  runAssistantTurn,
  validateConversationTitle,
  type AiMessage,
  type AiSettings,
  type RunAssistantTurnOptions,
  type Conversation,
  type Project,
  type ProjectRepository,
  type Workspace,
} from '@zhiyu/storage';
import { sendAiChatRequest } from './lib/ai-transport';
import { currentEffectiveMotion } from './lib/appearance-store';
import { readProjectSource } from './lib/source-text';
import { getWebRepository } from './lib/storage';
import { Badge } from './ui/primitives';
import { Button, IconButton } from './ui/button';
import { Dialog } from './ui/dialog';
import { TextAreaField, TextField } from './ui/field';
import {
  AlertCircleIcon,
  AssistantIcon,
  CheckCircleIcon,
  CloseIcon,
} from './ui/icons';
import { usePresence } from './ui/use-presence';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type AssistantSurface = 'docked' | 'modal' | 'fullscreen';

type AssistantDialog = null | { kind: 'outline' } | { kind: 'rename' } | { kind: 'delete' };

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

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function eventInside(node: HTMLElement | null, target: EventTarget | null): boolean {
  if (!node) return false;
  if (target instanceof Node && node.contains(target)) return true;
  return Boolean(document.activeElement && node.contains(document.activeElement));
}

export function AssistantPanel({
  open,
  surface,
  returnFocusRef,
  project,
  workspace,
  draft,
  onDraftChange,
  onClose,
  onChanged,
}: {
  open: boolean;
  surface: AssistantSurface;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  project: Project;
  workspace: Workspace;
  draft: string;
  onDraftChange: Dispatch<SetStateAction<string>>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const projectId = project.id;
  const role = surface === 'docked' ? 'nonModal' : 'modal';
  const { phase, policy } = usePresence(role, open);
  const panelRef = useRef<HTMLDialogElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const triggerCapturedRef = useRef<HTMLElement | null>(null);
  const focusInsideAtExitRef = useRef(false);
  const previousPhaseRef = useRef<'closed' | 'open' | 'exiting'>('closed');
  const previousSurfaceRef = useRef<AssistantSurface>(surface);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [repo, setRepo] = useState<ProjectRepository>();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [loadedConversationId, setLoadedConversationId] = useState('');
  const [latestUndoId, setLatestUndoId] = useState<string | null>(null);
  const [hasProvider, setHasProvider] = useState<boolean | null>(null);
  const [providerName, setProviderName] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [actionMessageId, setActionMessageId] = useState<string | null>(null);
  const [actionKind, setActionKind] = useState<'confirm' | 'cancel' | 'undo' | null>(null);
  const [freshIds, setFreshIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const [dialog, setDialog] = useState<AssistantDialog>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [outlineSelection, setOutlineSelection] = useState<string[]>([]);
  const [outlineInstruction, setOutlineInstruction] = useState('');
  const [outlineError, setOutlineError] = useState('');
  const sendingRef = useRef(false);
  const dialogBusyRef = useRef(false);
  const loadToken = useRef(0);
  const renderedConversationRef = useRef('');
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const pendingScrollRef = useRef<'instant' | 'smooth' | null>(null);
  const followBottomRef = useRef(true);
  const programmaticSmoothRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const renameInputId = useId();
  const outlineInstructionId = useId();
  const assistantTitleId = useId();

  const activeConversation = conversations.find((item) => item.id === conversationId) ?? null;
  const outlineSources = buildAiProjectState(project, workspace).sources;
  const chosenOutlineSources = outlineSources.filter((item) =>
    outlineSelection.includes(item.id),
  );
  const messagesReady = !conversationId || loadedConversationId === conversationId;
  const hasPending = messagesReady && messages.some((message) => message.status === 'pending');
  const undoable = messagesReady
    ? messages.find(
        (message) =>
          message.id === latestUndoId &&
          message.status !== 'pending' &&
          message.undoneAt == null,
      )
    : undefined;
  const canGenerateOutline = Boolean(
    repo &&
      messagesReady &&
      !sending &&
      !hasPending &&
      !dialogBusy &&
      outlineSources.length > 0,
  );

  const rememberSettings = useCallback((settings: AiSettings) => {
    const provider = activeAiProvider(settings);
    setHasProvider(Boolean(provider));
    setProviderName(provider?.name ?? '');
    return provider;
  }, []);

  const isNearBottom = useCallback((log: HTMLElement) => {
    return log.scrollHeight - log.scrollTop - log.clientHeight <= 64;
  }, []);

  const scrollToBottom = useCallback((kind: 'instant' | 'smooth') => {
    const log = logRef.current;
    if (!log) return;
    followBottomRef.current = true;
    const target = Math.max(0, log.scrollHeight - log.clientHeight);
    if (kind === 'instant' || currentEffectiveMotion() === 'reduced') {
      programmaticSmoothRef.current = false;
      log.scrollTop = target;
      lastScrollTopRef.current = log.scrollTop;
      lastScrollHeightRef.current = log.scrollHeight;
      return;
    }
    lastScrollTopRef.current = log.scrollTop;
    lastScrollHeightRef.current = log.scrollHeight;
    programmaticSmoothRef.current = true;
    log.scrollTo({ top: target, behavior: 'smooth' });
  }, []);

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
      const shouldFollow = followBottomRef.current;
      seenMessageIdsRef.current = new Set(list.map((message) => message.id));
      renderedConversationRef.current = conversation;
      setMessages(list);
      setLatestUndoId(undoId);
      setLoadedConversationId(conversation);
      setFreshIds((current) => {
        const next = new Set(options.resetFresh ? [] : current);
        for (const id of fresh) next.add(id);
        return next;
      });
      if (options.instant) {
        followBottomRef.current = true;
        pendingScrollRef.current = 'instant';
        setHasNewMessages(false);
      } else if (fresh.length > 0) {
        if (sameConversation && !shouldFollow) {
          pendingScrollRef.current = null;
          setHasNewMessages(true);
        } else {
          // A quick reply can arrive before the user's own message has painted.
          // Preserve the pending instant scroll instead of downgrading to smooth.
          if (pendingScrollRef.current !== 'instant') {
            pendingScrollRef.current = 'smooth';
          }
          setHasNewMessages(false);
        }
      }
    },
    [],
  );

  const loadMessages = useCallback(
    async (
      repository: ProjectRepository,
      conversation: string,
      options: LoadMessagesOptions = {},
    ) => {
      const token = ++loadToken.current;
      const [list, undoId] = await Promise.all([
        repository.listMessages(projectId, conversation),
        repository.latestAiUndoMessageId(projectId),
      ]);
      if (token === loadToken.current) {
        applyMessages(list, conversation, undoId, options);
      }
      return list;
    },
    [applyMessages, projectId],
  );

  const refreshConversations = useCallback(
    async (repository: ProjectRepository, preferred?: string) => {
      const list = await repository.listConversations(projectId).catch(() => [] as Conversation[]);
      setConversations(list);
      setConversationId((current) => {
        const wanted = preferred ?? current;
        return list.some((item) => item.id === wanted) ? wanted : list[0]?.id ?? '';
      });
      return list;
    },
    [projectId],
  );

  // Repository + conversation list.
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

  // Re-read provider availability whenever the panel opens (settings may have changed).
  useEffect(() => {
    if (!repo || !open) return;
    let active = true;
    void repo
      .getAiSettings()
      .then((settings) => {
        if (active) rememberSettings(settings);
      })
      .catch(() => {
        if (active) {
          setHasProvider(false);
          setProviderName('');
        }
      });
    return () => {
      active = false;
    };
  }, [open, rememberSettings, repo]);

  // Switching conversations restores history without replaying bubble entrances.
  useEffect(() => {
    if (!repo || !conversationId) {
      loadToken.current += 1;
      renderedConversationRef.current = '';
      seenMessageIdsRef.current = new Set();
      setMessages([]);
      setLatestUndoId(null);
      setLoadedConversationId('');
      setFreshIds(new Set());
      setHasNewMessages(false);
      pendingScrollRef.current = null;
      followBottomRef.current = true;
      programmaticSmoothRef.current = false;
      lastScrollTopRef.current = 0;
      lastScrollHeightRef.current = 0;
      return;
    }
    if (sendingRef.current) return;
    renderedConversationRef.current = '';
    seenMessageIdsRef.current = new Set();
    pendingScrollRef.current = null;
    followBottomRef.current = true;
    programmaticSmoothRef.current = false;
    lastScrollTopRef.current = 0;
    lastScrollHeightRef.current = 0;
    setMessages([]);
    setLatestUndoId(null);
    setLoadedConversationId('');
    setFreshIds(new Set());
    setHasNewMessages(false);
    setOutlineError('');
    void loadMessages(repo, conversationId, {
      animateNew: false,
      instant: true,
      resetFresh: true,
    }).catch((cause) => setError(errorText(cause, '无法读取对话消息')));
  }, [conversationId, loadMessages, repo]);

  useEffect(() => {
    const scroll = pendingScrollRef.current;
    if (!scroll || !messagesReady || !open) return;
    pendingScrollRef.current = null;
    // Effects run after the message DOM has committed, so the target scroll
    // height already includes the new bubble. No stale rAF can later pull a
    // user back down after they scroll up.
    scrollToBottom(scroll);
  }, [freshIds, messages, messagesReady, open, scrollToBottom]);

  // Native <dialog> lifecycle: non-modal dock uses show(), modal uses showModal().
  useEffect(() => {
    const node = panelRef.current;
    if (!node) return;
    const previous = previousPhaseRef.current;
    const previousSurface = previousSurfaceRef.current;
    previousPhaseRef.current = phase;
    previousSurfaceRef.current = surface;
    if (phase === 'closed') {
      if (node.open) node.close();
      delete node.dataset.phase;
      if (previous !== 'closed') {
        const target = focusReturnTarget(role, focusInsideAtExitRef.current);
        focusInsideAtExitRef.current = false;
        const trigger = triggerCapturedRef.current;
        triggerCapturedRef.current = null;
        if (target === 'trigger') {
          queueMicrotask(() => {
            if (trigger && trigger.isConnected) {
              trigger.focus({ preventScroll: true });
            } else {
              const fallback =
                document.getElementById('workspace-page-title') ??
                document.getElementById('main-content');
              fallback?.focus({ preventScroll: true });
            }
          });
        }
      }
      return;
    }
    if (phase === 'exiting' && previous === 'open') {
      focusInsideAtExitRef.current = Boolean(
        document.activeElement && node.contains(document.activeElement),
      );
    }
    const wantsModal = surface !== 'docked';
    const currentlyModal = node.matches(':modal');
    if (node.open && currentlyModal !== wantsModal) node.close();
    if (!node.open) {
      if (wantsModal) node.showModal();
      else node.show();
    }
    node.dataset.phase = phase;
    if (
      phase === 'open' &&
      wantsModal &&
      (previous !== 'open' || previousSurface !== surface)
    ) {
      const frame = requestAnimationFrame(() => {
        const target =
          node.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ??
          Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).find(
            (element) => element.getClientRects().length > 0,
          );
        target?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [phase, role, surface]);

  useEffect(() => {
    if (open) {
      if (!triggerCapturedRef.current) {
        triggerCapturedRef.current =
          returnFocusRef.current ??
          (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      }
    }
  }, [open, returnFocusRef]);

  useEffect(() => {
    if (!open) setDialog(null);
  }, [open]);

  // Non-modal Escape only closes when focus/event is inside the docked panel.
  useEffect(() => {
    if (!open || surface !== 'docked') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const node = panelRef.current;
      if (!eventInside(node, event.target)) return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, surface]);

  async function executionOptions(repository: ProjectRepository, target: string) {
    let sources: Workspace['sources'] = [];
    const getState = async () => {
      const current = await repository.getProject(projectId);
      if (!current) throw new Error('项目已不存在');
      const currentWorkspace = await repository.workspace(projectId);
      sources = currentWorkspace.sources;
      return buildAiProjectState(current, currentWorkspace);
    };
    const read: RunAssistantTurnOptions['read'] = (operation) =>
      readProjectSource(
        sources.find((item) => item.id === operation.sourceId),
        { locator: operation.locator, offset: operation.offset },
      );
    const resolvePending: RunAssistantTurnOptions['resolvePending'] = (messageId, resolve) =>
      repository.resolvePendingAiMessage(projectId, target, messageId, resolve);
    return {
      state: await getState(),
      getState,
      projectId,
      execute: createAiOperationExecutor(repository, projectId),
      read,
      resolvePending,
    } satisfies Pick<
      RunAssistantTurnOptions,
      'state' | 'getState' | 'projectId' | 'execute' | 'read' | 'resolvePending'
    >;
  }

  async function refreshAfterAction(
    repository: ProjectRepository,
    target: string,
    animateNew: boolean,
  ) {
    try {
      await refreshConversations(repository, target);
      if (target) {
        await loadMessages(repository, target, {
          animateNew,
          resetFresh: false,
        });
      }
    } catch (cause) {
      setError(errorText(cause, '无法刷新对话消息'));
    } finally {
      onChanged();
    }
  }

  async function send(
    text: string,
    sourceIds: readonly string[] | null,
  ): Promise<SendOutcome> {
    if (!repo || sendingRef.current || !messagesReady || hasPending) {
      return { started: false, clean: false, failed: true, error: '当前对话正在处理，请稍候。' };
    }
    const repository = repo;
    const content = text.trim();
    if (!content) return { started: false, clean: false, failed: true, error: '请输入内容。' };
    sendingRef.current = true;
    setSending(true);
    setError('');
    setStatus(sourceIds ? '正在读取资料并生成目录…' : '正在思考…');
    let started = false;
    let clean = false;
    let failed = false;
    let failure: string | undefined;
    let target = conversationId;
    try {
      const settings = await repository.getAiSettings();
      const provider = rememberSettings(settings);
      if (!provider) {
        failure = '尚未配置模型接口，请先到「设置 → 模型接口」添加并设为当前接口。';
        failed = true;
        setError(failure);
        return { started, clean, failed, error: failure };
      }
      if (!target) {
        const created = await repository.createConversation(projectId);
        target = created.id;
        setConversations((current) => [created, ...current]);
        renderedConversationRef.current = target;
        seenMessageIdsRef.current = new Set();
        setConversationId(created.id);
      }
      const appended = await repository.appendMessage(projectId, target, {
        role: 'user',
        text: content,
      });
      started = true;
      await loadMessages(repository, target, {
        freshIds: [appended.id],
        instant: true,
        resetFresh: false,
      });
      const history = await repository.listMessages(projectId, target);
      const result = await runAssistantTurn({
        ...(await executionOptions(repository, target)),
        provider,
        transport: (request) => sendAiChatRequest(settings, request),
        conversationId: target,
        history,
        record: (input) => repository.appendMessage(projectId, target, input),
        recordBatch: (mode, plan) => repository.recordAiBatch(projectId, target, mode, plan),
        sourceIds,
      });
      const rejected = result.messages.find((message) => message.review && !message.review.approved);
      if (result.status === 'failed') {
        failed = true;
        failure = result.error ?? 'AI 请求失败';
      } else if (rejected?.review) {
        failed = true;
        failure = `自动审核拒绝：${rejected.review.reason}`;
      } else if (result.status === 'limit') {
        setStatus('本轮操作轮次已达上限，可以继续发送消息让 AI 接着处理。');
      } else if (result.status === 'pending') {
        setStatus('待确认：请先处理下面的项目操作，再继续发送。');
      } else {
        clean = true;
      }
      await refreshAfterAction(repository, target, true);
      return { started, clean, failed, error: failure };
    } catch (cause) {
      failure = errorText(cause, 'AI 请求失败');
      failed = true;
      setError(failure);
      if (target) await refreshAfterAction(repository, target, true);
      return { started, clean: false, failed, error: failure };
    } finally {
      sendingRef.current = false;
      setSending(false);
      setActionMessageId(null);
      setActionKind(null);
    }
  }

  async function changeBatch(
    message: AiMessage,
    action: 'confirm' | 'cancel' | 'undo',
  ) {
    if (!repo || sendingRef.current || message.conversationId !== conversationId) return;
    sendingRef.current = true;
    setSending(true);
    setActionMessageId(message.id);
    setActionKind(action);
    setError('');
    setStatus(
      action === 'confirm'
        ? '正在确认并执行剩余操作…'
        : action === 'cancel'
          ? '正在取消剩余操作…'
          : '正在撤销最近一批操作…',
    );
    let succeeded = false;
    try {
      if (action === 'undo') {
        await repo.undoAiMessage(projectId, conversationId, message.id);
        setAnnouncement('已撤销最近一批 AI 操作');
      } else {
        const result = await resumeAssistantBatch(
          await executionOptions(repo, conversationId),
          message.id,
          action === 'confirm',
        );
        if (result.error) {
          setError(result.error);
        } else {
          setAnnouncement(
            action === 'confirm' ? '已确认并继续执行项目操作' : '已取消剩余项目操作',
          );
          succeeded = true;
        }
      }
      if (action === 'undo') succeeded = true;
      if (succeeded) await refreshAfterAction(repo, conversationId, false);
    } catch (cause) {
      setError(
        errorText(
          cause,
          action === 'undo' ? '无法撤销这批操作' : '无法处理待确认操作',
        ),
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
      setActionMessageId(null);
      setActionKind(null);
      setStatus('');
    }
  }

  function pendingOperationText(operation: Record<string, unknown>) {
    const label = typeof operation.type === 'string' ? operationLabel(operation.type) : '项目操作';
    const chapter = workspace.chapters.find((item) => item.id === operation.chapterId);
    const parent = workspace.chapters.find((item) => item.id === operation.parentId);
    const title = typeof operation.title === 'string' ? operation.title : '';
    const target =
      chapter?.title || (typeof operation.chapterId === 'string' ? operation.chapterId : '');
    const detail = [target, title && title !== target ? title : '']
      .filter(Boolean)
      .map((item) => `「${item}」`)
      .join(' → ');
    const destination =
      parent?.title ?? (operation.parentId === null ? '顶级章节' : operation.parentId);
    return `${label}${detail ? `：${detail}` : ''}${
      typeof destination === 'string' && destination ? `（父章节：${destination}）` : ''
    }`;
  }

  async function createConversation() {
    if (!repo || sending || dialogBusyRef.current) return;
    dialogBusyRef.current = true;
    setDialogBusy(true);
    try {
      const created = await repo.createConversation(projectId);
      setConversations((current) => [created, ...current]);
      setConversationId(created.id);
      setDialog(null);
      setError('');
      setAnnouncement('已新建对话');
    } catch (cause) {
      setError(errorText(cause, '无法新建对话'));
    } finally {
      dialogBusyRef.current = false;
      setDialogBusy(false);
    }
  }

  function openRenameDialog() {
    if (!activeConversation || sending || dialogBusyRef.current) return;
    setRenameDraft(activeConversation.title);
    setRenameError('');
    setDialog({ kind: 'rename' });
  }

  async function saveRename(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!repo || !conversationId || dialogBusyRef.current) return;
    let title = '';
    try {
      title = validateConversationTitle(renameDraft);
    } catch (cause) {
      setRenameError(errorText(cause, '请输入对话名称'));
      return;
    }
    dialogBusyRef.current = true;
    setDialogBusy(true);
    setRenameError('');
    try {
      await repo.renameConversation(projectId, conversationId, title);
      await refreshConversations(repo, conversationId);
      setDialog(null);
      setAnnouncement(`已重命名对话为「${title}」`);
    } catch (cause) {
      setRenameError(errorText(cause, '无法重命名对话'));
    } finally {
      dialogBusyRef.current = false;
      setDialogBusy(false);
    }
  }

  function openDeleteDialog() {
    if (!activeConversation || sending || dialogBusyRef.current) return;
    setDeleteError('');
    setDialog({ kind: 'delete' });
  }

  async function deleteConversation() {
    if (!repo || !activeConversation || dialogBusyRef.current) return;
    dialogBusyRef.current = true;
    setDialogBusy(true);
    setDeleteError('');
    try {
      await repo.deleteConversation(projectId, activeConversation.id);
      await refreshConversations(repo);
      setDialog(null);
      setError('');
      setAnnouncement('已删除对话');
    } catch (cause) {
      setDeleteError(errorText(cause, '无法删除对话'));
    } finally {
      dialogBusyRef.current = false;
      setDialogBusy(false);
    }
  }

  function openOutlineDialog() {
    if (!canGenerateOutline) return;
    setOutlineSelection(outlineSources.map((item) => item.id));
    setOutlineInstruction('');
    setOutlineError('');
    setDialog({ kind: 'outline' });
  }

  function toggleOutlineSource(id: string) {
    setOutlineSelection((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
    setOutlineError('');
  }

  async function generateOutline(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (sendingRef.current) return;
    if (!chosenOutlineSources.length) {
      setOutlineError('请至少选择一份资料');
      return;
    }
    setOutlineError('');
    const prompt = outlineGenerationPrompt(chosenOutlineSources, {
      instruction: outlineInstruction,
      regenerate: workspace.chapters.length > 0,
    });
    const outcome = await send(
      prompt,
      chosenOutlineSources.map((item) => item.id),
    );
    if (outcome.started && !outcome.failed) {
      setDialog(null);
      setOutlineInstruction('');
    } else {
      setOutlineError(outcome.error ?? '无法生成目录，请检查模型接口或网络后重试。');
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sendingRef.current || hasPending) return;
    const submitted = draft;
    if (!submitted.trim()) return;
    void send(submitted, null).then((outcome) => {
      if (outcome.clean) {
        onDraftChange((current) => (current === submitted ? '' : current));
      }
    });
  }

  function handleLogScroll() {
    const log = logRef.current;
    if (!log) return;
    const top = log.scrollTop;
    const height = log.scrollHeight;
    const previousTop = lastScrollTopRef.current;
    const previousHeight = lastScrollHeightRef.current;
    const shrank = height < previousHeight - 2;
    const movedUp = top < previousTop - 1 && !shrank;
    lastScrollTopRef.current = top;
    lastScrollHeightRef.current = height;
    if (movedUp) {
      // Only an actual upward movement from the user abandons bottom-follow.
      // Content growth or a shrinking pending card must not be mistaken for it.
      followBottomRef.current = false;
      pendingScrollRef.current = null;
      if (programmaticSmoothRef.current) {
        programmaticSmoothRef.current = false;
        log.scrollTo({ top, behavior: 'auto' });
      }
      return;
    }
    if (isNearBottom(log)) {
      followBottomRef.current = true;
      programmaticSmoothRef.current = false;
      setHasNewMessages((current) => (current ? false : current));
    }
  }

  function jumpToLatest() {
    setHasNewMessages(false);
    scrollToBottom('smooth');
  }

  function handleCancel(event: React.SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
    onClose();
  }

  function handleBackdropClick(event: ReactMouseEvent<HTMLDialogElement>) {
    if (surface === 'modal' && event.target === panelRef.current) onClose();
  }

  function handlePanelKeyDown(event: ReactKeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape' && dialog) {
      event.preventDefault();
      event.stopPropagation();
      if (!dialogBusyRef.current && !sendingRef.current) setDialog(null);
      return;
    }
    if (!policy.trapsFocus || event.key !== 'Tab') return;
    const node = panelRef.current;
    if (!node) return;
    const focusable = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (element) => element.getClientRects().length > 0,
    );
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !node.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !node.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  const showEmptyState =
    messagesReady &&
    messages.length === 0 &&
    !sending &&
    !error;
  const modelStateText =
    hasProvider === null
      ? '检查模型接口…'
      : hasProvider
        ? `模型可用${providerName ? ` · ${providerName}` : ''}`
        : '模型未配置';
  const regenerate = workspace.chapters.length > 0;

  return (
    <>
      <dialog
        ref={panelRef}
        id="project-assistant"
        className="assistant-panel"
        data-surface={surface}
        data-phase={phase}
        data-assistant-panel=""
        aria-label="AI 助手面板"
        aria-hidden={phase === 'closed' ? 'true' : undefined}
        aria-modal={policy.ariaModal && phase !== 'closed' ? 'true' : undefined}
        onCancel={handleCancel}
        onClick={handleBackdropClick}
        onKeyDown={handlePanelKeyDown}
      >
        {phase !== 'closed' && (
          <div className="assistant-panel-shell">
            <header className="assistant-header">
              <div className="assistant-identity">
                <span className="assistant-header-icon" aria-hidden="true">
                  <AssistantIcon width={20} height={20} />
                </span>
                <div className="assistant-heading">
                  <h2 id={assistantTitleId}>AI 助手</h2>
                  <div className="assistant-header-meta">
                    <Badge tone={project.permissionMode === 'trust' ? 'accent' : 'neutral'}>
                      {PERMISSION_MODE_LABELS[project.permissionMode]}
                    </Badge>
                    <span
                      className="assistant-model-state"
                      data-ready={hasProvider === true ? 'true' : 'false'}
                    >
                      {modelStateText}
                    </span>
                  </div>
                </div>
              </div>
              <IconButton
                label="关闭 AI 助手"
                className="assistant-close"
                data-assistant-close=""
                onClick={onClose}
              >
                <CloseIcon width={20} height={20} />
              </IconButton>
            </header>

            <div className="assistant-toolbar" role="toolbar" aria-label="对话管理">
              <div className="assistant-conversation-switch">
                <label className="sr-only" htmlFor="assistant-conversation-select">
                  当前对话
                </label>
                <select
                  id="assistant-conversation-select"
                  aria-label="当前对话"
                  value={activeConversation?.id ?? ''}
                  disabled={sending || dialogBusy || !conversations.length}
                  onChange={(event) => {
                    setConversationId(event.target.value);
                    setError('');
                    setStatus('');
                  }}
                >
                  {!conversations.length && <option value="">还没有对话</option>}
                  {conversations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="assistant-toolbar-actions">
                <Button
                  variant="text"
                  disabled={!repo || sending || dialogBusy}
                  onClick={() => void createConversation()}
                >
                  新建对话
                </Button>
                <Button
                  variant="text"
                  disabled={!activeConversation || sending || dialogBusy}
                  onClick={openRenameDialog}
                >
                  重命名对话
                </Button>
                <Button
                  variant="dangerText"
                  disabled={!activeConversation || sending || dialogBusy}
                  onClick={openDeleteDialog}
                >
                  删除对话
                </Button>
                {undoable && (
                  <Button
                    variant="text"
                    disabled={sending || !messagesReady}
                    onClick={() => void changeBatch(undoable, 'undo')}
                  >
                    一步撤销
                  </Button>
                )}
                {messages.length > 0 && (
                  <Button
                    variant="secondary"
                    disabled={!canGenerateOutline}
                    aria-describedby={
                      outlineSources.length === 0 ? 'assistant-outline-unavailable' : undefined
                    }
                    onClick={openOutlineDialog}
                  >
                    按资料生成目录
                  </Button>
                )}
              </div>
              {messages.length > 0 && outlineSources.length === 0 && (
                <p id="assistant-outline-unavailable" className="assistant-toolbar-note">
                  项目内还没有资料，请先在「资料」页导入后再生成目录。
                </p>
              )}
            </div>

            <div className="assistant-messages-wrap">
              <div
                ref={logRef}
                className="assistant-messages"
                role="log"
                aria-label="对话消息"
                aria-live="polite"
                aria-relevant="additions"
                aria-busy={sending || undefined}
                onScroll={handleLogScroll}
              >
                {!messagesReady && (
                  <p className="assistant-loading" role="status">
                    正在读取对话消息…
                  </p>
                )}
                {hasProvider === false && (
                  <section className="assistant-error-card" aria-label="模型尚未配置">
                    <AlertCircleIcon width={18} height={18} aria-hidden="true" />
                    <div>
                      <p className="assistant-error-title">模型未配置</p>
                      <p>
                        尚未配置模型接口，请先到
                        <Link href="/settings/models">「设置 → 模型接口」</Link>
                        添加并设为当前接口。输入内容会保留。
                      </p>
                    </div>
                  </section>
                )}
                {showEmptyState && (
                  <section className="assistant-empty" aria-label="开始新的对话">
                    <span className="assistant-empty-mark" aria-hidden="true">
                      <AssistantIcon width={28} height={28} />
                    </span>
                    <h3>开始与 AI 协作</h3>
                    <p>
                      {conversationId
                        ? '描述你想调整的章节或任务点，或先按资料生成目录。'
                        : '直接在下方描述需求，或先按资料生成目录。'}
                    </p>
                    <Button
                      variant="secondary"
                      disabled={!canGenerateOutline}
                      aria-describedby={
                        outlineSources.length === 0 ? 'assistant-empty-no-sources' : undefined
                      }
                      onClick={openOutlineDialog}
                    >
                      按资料生成目录
                    </Button>
                    {outlineSources.length === 0 && (
                      <p id="assistant-empty-no-sources" className="assistant-empty-note">
                        项目内还没有资料，请先在「资料」页导入后再生成目录。
                      </p>
                    )}
                  </section>
                )}
                {messages.map((message) => {
                  const processing =
                    sending &&
                    actionMessageId === message.id &&
                    actionKind !== null;
                  const failedMessage = message.status === 'failed';
                  const results = Array.isArray(message.results) ? message.results : [];
                  return (
                    <article
                      key={message.id}
                      className="assistant-message"
                      data-message-id={message.id}
                      data-role={message.role}
                      data-status={message.status}
                      data-fresh={freshIds.has(message.id) ? 'true' : undefined}
                    >
                      <header className="assistant-message-meta">
                        <span>{message.role === 'user' ? '你' : 'AI 助手'}</span>
                        {message.status === 'pending' && <Badge tone="buoy">待确认</Badge>}
                        {failedMessage && <Badge tone="danger">失败</Badge>}
                        {message.undoneAt != null && <Badge tone="neutral">已撤销</Badge>}
                      </header>
                      {message.text && <p className="assistant-message-text">{message.text}</p>}
                      {message.error && (
                        <div className="assistant-error-inline" role="alert">
                          <AlertCircleIcon width={18} height={18} aria-hidden="true" />
                          <div>
                            <p>{message.error}</p>
                            <p className="assistant-next-step">
                              项目没有写入这批操作。可调整请求或检查模型接口后重试。
                            </p>
                          </div>
                        </div>
                      )}
                      {message.review && (
                        <div
                          className={`assistant-review ${
                            message.review.approved ? 'is-approved' : 'is-rejected'
                          }`}
                          data-approved={message.review.approved ? 'true' : 'false'}
                        >
                          {message.review.approved ? (
                            <CheckCircleIcon width={18} height={18} aria-hidden="true" />
                          ) : (
                            <AlertCircleIcon width={18} height={18} aria-hidden="true" />
                          )}
                          <div>
                            <p>
                              {`自动审核${message.review.approved ? '通过' : '拒绝'}：${message.review.reason}`}
                            </p>
                            {!message.review.approved && (
                              <p className="assistant-next-step">
                                未写入项目。可调整请求或项目权限后重试。
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                      {results.length > 0 && (
                        <ul className="assistant-op-list" aria-label="执行结果">
                          {results.map((result, index) => {
                            const cancelled =
                              result.code === 'CANCELLED' || result.code === 'SKIPPED';
                            const outcome = result.ok
                              ? '成功'
                              : result.code === 'CANCELLED'
                                ? '已取消'
                                : result.code === 'SKIPPED'
                                  ? '已跳过'
                                  : '失败';
                            const tone = result.ok
                              ? 'success'
                              : cancelled
                                ? 'skipped'
                                : 'failure';
                            return (
                              <li key={result.index ?? index} data-result={tone}>
                                <span className="assistant-result-mark" aria-hidden="true">
                                  {result.ok ? '✓' : cancelled ? '–' : '!'}
                                </span>
                                <span className="assistant-result-copy">{result.message}</span>
                                <span className="assistant-result-status">{outcome}</span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {message.status === 'pending' && message.pending && (
                        <section
                          className="assistant-pending"
                          role="group"
                          aria-label="待确认的项目操作"
                        >
                          <header className="assistant-pending-header">
                            <AlertCircleIcon width={18} height={18} aria-hidden="true" />
                            <h3>待确认的项目操作</h3>
                            <Badge tone="buoy">待确认</Badge>
                          </header>
                          <p>以下操作尚未执行。取消不会撤回已执行的安全操作。</p>
                          <ol className="assistant-op-list assistant-pending-list">
                            {message.operations
                              .slice(message.pending.index)
                              .map((operation, index) => (
                                <li key={index}>{pendingOperationText(operation)}</li>
                              ))}
                          </ol>
                          <div className="assistant-pending-actions">
                            <Button
                              variant="primary"
                              disabled={sending}
                              busy={processing && actionKind === 'confirm'}
                              busyLabel="正在确认…"
                              onClick={() => void changeBatch(message, 'confirm')}
                            >
                              确认并继续
                            </Button>
                            <Button
                              variant="secondary"
                              disabled={sending}
                              busy={processing && actionKind === 'cancel'}
                              busyLabel="正在取消…"
                              onClick={() => void changeBatch(message, 'cancel')}
                            >
                              取消剩余操作
                            </Button>
                          </div>
                          {processing && (
                            <p className="assistant-inline-processing" role="status">
                              {actionKind === 'confirm'
                                ? '正在确认并执行剩余操作…'
                                : '正在取消剩余操作…'}
                            </p>
                          )}
                        </section>
                      )}
                      {processing && actionKind === 'undo' && (
                        <p className="assistant-inline-processing" role="status">
                          正在撤销最近一批操作…
                        </p>
                      )}
                      {message.undoneAt != null && (
                        <div className="assistant-outcome">
                          <CheckCircleIcon width={18} height={18} aria-hidden="true" />
                          <span>
                            已撤销 · 恢复 {message.undoRestored ?? 0} 项 ·{' '}
                            {new Date(message.undoneAt).toLocaleString()}
                          </span>
                        </div>
                      )}
                    </article>
                  );
                })}
                {sending && !actionMessageId && (
                  <div className="assistant-processing" role="status" aria-live="polite">
                    <span className="ui-spinner" aria-hidden="true" />
                    <span>{status || '正在处理…'}</span>
                  </div>
                )}
                {!sending && status && (
                  <p className="assistant-status" role="status">
                    {status}
                  </p>
                )}
                {error && (
                  <section className="assistant-error-card" role="alert">
                    <AlertCircleIcon width={18} height={18} aria-hidden="true" />
                    <div>
                      <p className="assistant-error-title">请求未完成</p>
                      <p>{error}</p>
                      <p className="assistant-next-step">
                        输入内容已保留。请检查模型接口、网络或代理设置后重试。
                      </p>
                    </div>
                  </section>
                )}
                <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
                  {announcement}
                </div>
              </div>
              {hasNewMessages && (
                <button
                  type="button"
                  className="assistant-new-messages"
                  onClick={jumpToLatest}
                >
                  有新消息
                </button>
              )}
            </div>

            <form className="assistant-composer" onSubmit={submit}>
              <label className="sr-only" htmlFor="assistant-message-input">
                给 AI 助手发消息
              </label>
              <textarea
                id="assistant-message-input"
                data-autofocus=""
                aria-label="给 AI 助手发消息"
                aria-describedby={
                  hasProvider === false
                    ? 'assistant-composer-model-note'
                    : hasPending
                      ? 'assistant-composer-pending-note'
                      : undefined
                }
                value={draft}
                disabled={sending}
                placeholder="描述你想调整的章节或任务点"
                onChange={(event) => onDraftChange(event.target.value)}
              />
              <div className="assistant-composer-footer">
                <p
                  id={
                    hasProvider === false
                      ? 'assistant-composer-model-note'
                      : hasPending
                        ? 'assistant-composer-pending-note'
                        : undefined
                  }
                  className="assistant-composer-hint"
                >
                  {hasProvider === false
                    ? '请先在设置页配置模型接口。'
                    : hasPending
                      ? '请先确认或取消待执行操作，再发送新消息。'
                      : sending
                        ? status || '正在处理，请稍候…'
                        : '发送前会再次读取最新项目权限。'}
                </p>
                <Button
                  type="submit"
                  variant="primary"
                  aria-label="发送"
                  disabled={
                    sending ||
                    !messagesReady ||
                    hasPending ||
                    !repo ||
                    hasProvider === false ||
                    !draft.trim()
                  }
                  busy={sending && !actionMessageId}
                  busyLabel="正在处理…"
                >
                  发送
                </Button>
              </div>
            </form>
          </div>
        )}
      </dialog>

      <Dialog
        open={dialog?.kind === 'outline'}
        title="按资料生成目录"
        busy={sending}
        onRequestClose={() => {
          if (!sendingRef.current) setDialog(null);
        }}
        onSubmit={(event) => void generateOutline(event)}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={sending}
              onClick={() => setDialog(null)}
            >
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!chosenOutlineSources.length}
              busy={sending}
              busyLabel="正在生成…"
            >
              {regenerate ? '重新生成目录' : '生成目录'}
            </Button>
          </>
        }
      >
        <div className="assistant-outline-dialog">
          {regenerate && (
            <p className="assistant-dialog-note">
              项目中已有学习目录，本次会按选中的资料重新生成；旧内容可能需要手动清理。
            </p>
          )}
          {!outlineSources.length ? (
            <p className="assistant-dialog-note">
              项目内还没有资料，请先在「资料」页导入后再生成目录。
            </p>
          ) : (
            <fieldset className="assistant-source-fieldset">
              <legend>选择资料</legend>
              <div className="assistant-source-list">
                {outlineSources.map((item) => (
                  <label key={item.id} className="ui-check assistant-source-option">
                    <input
                      type="checkbox"
                      aria-label={item.title}
                      checked={outlineSelection.includes(item.id)}
                      disabled={sending}
                      onChange={() => toggleOutlineSource(item.id)}
                    />
                    <span>{item.title}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <TextAreaField
            id={outlineInstructionId}
            label="补充要求（可选）"
            placeholder="例如：按周划分，每章一个任务点"
            value={outlineInstruction}
            disabled={sending}
            onChange={(event) => setOutlineInstruction(event.target.value)}
          />
          {outlineError && (
            <p className="ui-field-error" role="alert">
              {outlineError}
            </p>
          )}
        </div>
      </Dialog>

      <Dialog
        open={dialog?.kind === 'rename'}
        title="重命名对话"
        busy={dialogBusy}
        onRequestClose={() => {
          if (!dialogBusyRef.current) setDialog(null);
        }}
        onSubmit={(event) => void saveRename(event)}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={dialogBusy}
              onClick={() => setDialog(null)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" busy={dialogBusy} busyLabel="正在保存…">
              保存
            </Button>
          </>
        }
      >
        <TextField
          id={renameInputId}
          label="对话名称"
          aria-label="对话名称"
          value={renameDraft}
          maxLength={60}
          required
          disabled={dialogBusy}
          error={renameError}
          onChange={(event) => {
            setRenameDraft(event.target.value);
            setRenameError('');
          }}
        />
      </Dialog>

      <Dialog
        open={dialog?.kind === 'delete'}
        title="删除对话"
        busy={dialogBusy}
        onRequestClose={() => {
          if (!dialogBusyRef.current) setDialog(null);
        }}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={dialogBusy}
              onClick={() => setDialog(null)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              busy={dialogBusy}
              busyLabel="正在删除…"
              onClick={() => void deleteConversation()}
            >
              确认删除对话
            </Button>
          </>
        }
      >
        <div className="assistant-delete-dialog">
          <p>
            删除对话「{activeConversation?.title ?? ''}」及其全部消息？项目结构不会改变。
          </p>
          {deleteError && (
            <p className="ui-field-error" role="alert">
              {deleteError}
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
