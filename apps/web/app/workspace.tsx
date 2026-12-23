'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  buildProjectHome,
  formatProjectDeletionLines,
  PERMISSION_MODE_LABELS,
  PERMISSION_MODES,
  searchArrivalMissingAnnouncement,
  searchArrivalSuccessMessage,
  validateProjectTitle,
  type PermissionMode,
  type Project,
  type ProjectDeletionSummary,
  type ProjectHomeTask,
  type ProjectOutlineAction,
  type ProjectRepository,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import { AssistantPanel } from './assistant-panel';
import { CardsSection } from './cards-section';
import { ExcerptsSection } from './excerpts-panel';
import { OutlinePanel } from './outline-panel';
import { ProjectHomeView } from './project-home';
import { ProjectMore } from './project-more';
import { QuizSession, QuizzesSection } from './quizzes-section';
import { ReviewSection } from './review-section';
import { SourceReaderHost } from './source-reader-host';
import { SourcesPanel } from './sources-panel';
import { getWebRepository } from './lib/storage';
import { useAppearanceSnapshot } from './lib/appearance-store';
import { useWebAssistantLayout } from './lib/assistant-layout';
import { generate } from './lib/materials';
import {
  parseProjectPath,
  projectPath,
  type ProjectDestination,
  type ProjectRoute,
  type ProjectTab,
} from './lib/project-route';
import {
  arrivalFromSearchString,
  searchArrivalFitsDestination,
} from './lib/search-arrival';
import type { SearchArrivalOutcome } from './lib/use-search-arrival-focus';
import {
  parseStoredReturnEdge,
  pendingReturnStorageKey,
  pendingReturnTargetForPath,
  projectReturnEdgePrefix,
  resolveBackNavigation,
  resolvePopReturnSnapshot,
  returnEdgeStorageKey,
  serializePendingReturn,
  serializeStoredReturnEdge,
  type PendingBackTarget,
  type ReturnSnapshot,
  type StoredReturnEdge,
} from './lib/workspace-return';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { TextField } from './ui/field';
import {
  ArrowLeftIcon,
  ChapterIcon,
  HomeIcon,
  MoreIcon,
} from './ui/icons';
import { ToastRegion, useToast } from './ui/toast';

type Source = Workspace['sources'][number];
type FocusSnapshot = { selector?: string; text?: string; tag?: string };
type ReaderOrigin = 'excerpts' | 'sources';
type ReaderReturnState = {
  sourceId: string;
  title: string;
  focusKey?: string;
  scrollY: number;
  origin: ReaderOrigin;
};

const PERMISSION_MODE_HELP: Record<PermissionMode, string> = {
  confirm: '删除或跨父章节移动需要确认；其他操作直接执行。',
  review: '由模型独立审核，未通过时不执行。',
  trust: '通过校验的操作直接执行，不再确认或审核。',
};

const ARRIVAL_HEADING_IDS: Record<SearchArrival['kind'], string> = {
  chapter: 'outline-page-title',
  task: 'outline-page-title',
  deck: 'cards-page-title',
  card: 'cards-page-title',
  quiz: 'quizzes-title',
  question: 'quizzes-title',
  source: 'sources-page-title',
  excerpt: 'excerpts-page-title',
};

function routePathFor(route: ProjectRoute): string {
  return projectPath(
    route.projectId,
    route.destination,
    route.destination === 'quiz' || route.destination === 'review'
      ? route.targetId
      : undefined,
  );
}

function readStoredReturnEdge(projectId: string, path: string): StoredReturnEdge | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseStoredReturnEdge(
      window.sessionStorage.getItem(returnEdgeStorageKey(projectId, path)),
    );
  } catch {
    return null;
  }
}

function writeStoredReturnEdge(edge: StoredReturnEdge) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      returnEdgeStorageKey(edge.projectId, edge.path),
      serializeStoredReturnEdge(edge),
    );
  } catch {
    // Storage can be unavailable in private mode; history.state still covers
    // same-document navigation in that case.
  }
}

function removeStoredReturnEdge(projectId: string, path: string) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(returnEdgeStorageKey(projectId, path));
  } catch {
    // ignore unavailable sessionStorage
  }
}

function clearProjectReturnEdges(projectId: string) {
  if (typeof window === 'undefined') return;
  try {
    const prefix = projectReturnEdgePrefix(projectId);
    const keys: string[] = [];
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) window.sessionStorage.removeItem(key);
  } catch {
    // ignore unavailable sessionStorage
  }
}

function readStoredPendingReturn(
  projectId: string,
  currentPath: string,
): PendingBackTarget | null {
  if (typeof window === 'undefined') return null;
  try {
    return pendingReturnTargetForPath(
      window.sessionStorage.getItem(pendingReturnStorageKey(projectId)),
      { projectId, currentPath },
    );
  } catch {
    return null;
  }
}

function writeStoredPendingReturn(pending: PendingBackTarget) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      pendingReturnStorageKey(pending.projectId),
      serializePendingReturn({ ...pending, createdAt: Date.now() }),
    );
  } catch {
    // history.state/edge fallback still works when storage is unavailable.
  }
}

function removeStoredPendingReturn(projectId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(pendingReturnStorageKey(projectId));
  } catch {
    // ignore unavailable sessionStorage
  }
}

function clearProjectReturnState(projectId: string) {
  clearProjectReturnEdges(projectId);
  removeStoredPendingReturn(projectId);
}

export function Center({
  project,
  initialRoute,
  initialArrival = null,
  back,
}: {
  project: Project;
  initialRoute: ProjectRoute;
  initialArrival?: SearchArrival | null;
  back: () => void;
}) {
  const router = useRouter();
  const [currentProject, setCurrentProject] = useState(project);
  const [route, setRoute] = useState(initialRoute);
  const routeRef = useRef(initialRoute);
  const [transition, setTransition] = useState<'initial' | 'tab' | 'forward' | 'back'>('initial');
  const [restore, setRestore] = useState<{
    routeKey: string;
    scrollY: number;
    focusSelector?: string;
    focusText?: string;
    focusTag?: string;
    pop: boolean;
  } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // 待定位的抵达意图与「已定位」静态高亮分开：前者在面板成功/缺失后消费，
  // 后者保留到下一次内部导航或新的前进/后退，不会因数据刷新再次抢焦点。
  const initialPendingArrival =
    initialArrival && searchArrivalFitsDestination(initialArrival, initialRoute.destination)
      ? initialArrival
      : null;
  const [arrival, setArrival] = useState<SearchArrival | null>(initialPendingArrival);
  const arrivalRef = useRef<SearchArrival | null>(initialPendingArrival);
  const [arrivalHit, setArrivalHit] = useState<SearchArrival | null>(null);
  const arrivalHitRef = useRef<SearchArrival | null>(null);
  const firstRoute = useRef(true);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const [data, set] = useState<Workspace>();
  const [error, fail] = useState('');
  const [readerLaunch, setReaderLaunch] = useState<{
    source: Source;
    attempt: number;
    annotationId?: string;
  }>();
  const [readerCloseTick, setReaderCloseTick] = useState(0);
  const readerLaunchRef = useRef(readerLaunch);
  readerLaunchRef.current = readerLaunch;
  const readerReturnRef = useRef<ReaderReturnState | undefined>(undefined);
  const [readerReturn, setReaderReturn] = useState<ReaderReturnState | undefined>(undefined);
  const playlist = useMemo(
    () => data?.sources.filter((source) => source.kind === 'video').map((source) => ({
      id: source.id,
      title: source.title,
    })),
    [data],
  );
  const [outlineIntent, setOutlineIntent] = useState<'chapter' | 'deck' | 'quiz' | null>(null);
  const [cardFocusIntent, setCardFocusIntent] = useState<string | null>(null);
  const cardFocusIntentRef = useRef<string | null>(null);
  const [collapsedOutline, setCollapsedOutline] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState('');
  const assistantTriggerRef = useRef<HTMLButtonElement>(null);
  const assistantGuardRef = useRef(false);
  const assistantSuppressPopRef = useRef(false);
  const pendingBackRef = useRef<PendingBackTarget | null>(null);
  const pendingClearTimerRef = useRef<number | null>(null);
  const { effective: effectiveAppearance } = useAppearanceSnapshot();
  const assistantLayout = useWebAssistantLayout(effectiveAppearance.style);
  const assistantSurface = assistantLayout.surface;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMode, setSettingsMode] = useState<'settings' | 'delete'>('settings');
  const [settingsName, setSettingsName] = useState(project.title);
  const [settingsError, setSettingsError] = useState('');
  const [settingsErrorScope, setSettingsErrorScope] = useState<'name' | 'action'>('name');
  const [settingsMessage, setSettingsMessage] = useState('');
  const [permissionMode, setPermissionMode] = useState(project.permissionMode);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [deleteSummary, setDeleteSummary] = useState<ProjectDeletionSummary>();
  const [deleteAcknowledged, setDeleteAcknowledged] = useState(false);
  const settingsBusyRef = useRef(false);
  const settingsTriggerRef = useRef<HTMLButtonElement>(null);
  const settingsNameRef = useRef<HTMLInputElement>(null);
  const deleteConfirmRef = useRef<HTMLInputElement>(null);
  const deleteNavigationRef = useRef(false);
  const backgroundRefreshRef = useRef(Promise.resolve());
  const { toast, show: showToast } = useToast();
  const id = currentProject.id;
  const routeKey = projectPath(
    id,
    route.destination,
    route.destination === 'quiz' || route.destination === 'review' ? route.targetId : undefined,
  );
  const tab: string =
    route.destination === 'home'
      ? '首页'
      : route.destination === 'outline'
        ? '目录'
        : route.destination === 'sources'
          ? '资料'
          : route.destination === 'cards'
            ? '卡片'
            : route.destination === 'quizzes'
              ? '测验'
              : route.destination === 'excerpts'
                ? '摘录'
                : route.destination === 'review'
                  ? '复习'
                  : route.destination === 'quiz'
                    ? '作答'
                    : '更多';
  const reviewDeckId = route.destination === 'review' ? route.targetId : undefined;
  const quizId = route.destination === 'quiz' ? route.targetId ?? '' : '';

  function setPendingArrival(next: SearchArrival | null) {
    arrivalRef.current = next;
    setArrival(next);
  }

  function setArrivalHighlight(next: SearchArrival | null) {
    arrivalHitRef.current = next;
    setArrivalHit(next);
  }

  function clearSearchArrival() {
    setPendingArrival(null);
    setArrivalHighlight(null);
  }

  const handleArrivalHandled = useCallback(
    (handled: SearchArrival, outcome: SearchArrivalOutcome) => {
      // 过期面板 / 旧地址的迟到回报不能覆盖当前导航或错误目的地。
      if (arrivalRef.current !== handled) return;
      arrivalRef.current = null;
      setArrival(null);
      if (outcome === 'found') {
        arrivalHitRef.current = handled;
        setArrivalHit(handled);
        setAnnouncement(searchArrivalSuccessMessage(handled));
        return;
      }
      arrivalHitRef.current = null;
      setArrivalHit(null);
      const heading =
        document.getElementById(ARRIVAL_HEADING_IDS[handled.kind]) ??
        document.getElementById('workspace-page-title');
      heading?.scrollIntoView({ block: 'center', inline: 'nearest' });
      heading?.focus({ preventScroll: true });
      setAnnouncement(searchArrivalMissingAnnouncement(handled));
    },
    [],
  );

  // Pending restore records are removed shortly after a stable restore. If
  // Next remounts this shell during its own popstate navigation, cancelling
  // the old instance's timer keeps the record available for the new instance.
  useEffect(() => {
    return () => {
      if (pendingClearTimerRef.current !== null) {
        window.clearTimeout(pendingClearTimerRef.current);
        pendingClearTimerRef.current = null;
      }
    };
  }, []);

  function cancelPendingReturnClear() {
    if (pendingClearTimerRef.current === null) return;
    window.clearTimeout(pendingClearTimerRef.current);
    pendingClearTimerRef.current = null;
  }

  function schedulePendingReturnClear() {
    cancelPendingReturnClear();
    const timer = window.setTimeout(() => {
      if (pendingClearTimerRef.current !== timer) return;
      pendingClearTimerRef.current = null;
      removeStoredPendingReturn(id);
    }, 2000);
    pendingClearTimerRef.current = timer;
  }

  const refreshWorkspace = useCallback(async (): Promise<Workspace> => {
    const repo = await getWebRepository();
    const view = await repo.workspace(id);
    set(view);
    repo.scheduleCovers(id, view.sources, (source) => generate(repo, id, source), {
      refresh: () => {
        void refreshWorkspace().catch((cause) => {
          fail(cause instanceof Error ? cause.message : '无法刷新资料封面');
        });
      },
      fail: (cause) => fail(cause.message),
    });
    return view;
  }, [id]);

  async function run(
    action?: (repo: ProjectRepository) => Promise<unknown>,
    onError: (message: string) => void = fail,
  ) {
    try {
      fail('');
      const repo = await getWebRepository();
      await action?.(repo);
      await refreshWorkspace();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : '操作失败');
    }
  }

  async function commit<T>(
    action: (repo: ProjectRepository) => Promise<T>,
    refresh: 'wait' | 'background' = 'wait',
  ): Promise<T> {
    fail('');
    const repo = await getWebRepository();
    const result = await action(repo);
    if (refresh === 'background') {
      backgroundRefreshRef.current = backgroundRefreshRef.current
        .then(async () => {
          const latestRepo = await getWebRepository();
          set(await latestRepo.workspace(id));
        })
        .catch((cause) => {
          fail(`操作已保存，但刷新项目内容失败：${cause instanceof Error ? cause.message : '请稍后重试'}`);
        });
      return result;
    }
    try {
      await refreshWorkspace();
    } catch (cause) {
      fail(`操作已保存，但刷新项目内容失败：${cause instanceof Error ? cause.message : '请稍后重试'}`);
    }
    return result;
  }

  useEffect(() => {
    void run();
  }, [id]);

  function focusSnapshot(): FocusSnapshot {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || focused === document.body) return {};
    if (focused.dataset.focusKey) {
      return { selector: `[data-focus-key="${CSS.escape(focused.dataset.focusKey)}"]` };
    }
    const label = focused.getAttribute('aria-label');
    if (label) return { selector: `[aria-label="${CSS.escape(label)}"]` };
    if (focused.id) return { selector: `#${CSS.escape(focused.id)}` };
    const text = focused.textContent?.replace(/\s+/g, ' ').trim();
    return text ? { text, tag: focused.tagName } : {};
  }

  function rememberPosition(): ReturnSnapshot {
    const focus = focusSnapshot();
    const snapshot: ReturnSnapshot = {
      scrollY: window.scrollY,
      ...(focus.selector ? { focusSelector: focus.selector } : {}),
      ...(focus.text ? { focusText: focus.text } : {}),
      ...(focus.tag ? { focusTag: focus.tag } : {}),
    };
    window.history.replaceState(
      {
        ...(window.history.state ?? {}),
        __zhiyuReturn: snapshot,
      },
      '',
      window.location.href,
    );
    return snapshot;
  }

  function nextTransition(next: ProjectRoute): 'tab' | 'forward' | 'back' {
    if (next.destination === 'home' || next.destination === 'outline' || next.destination === 'more') {
      return 'tab';
    }
    return next.depth < routeRef.current.depth ? 'back' : 'forward';
  }

  function navigateTo(
    destination: ProjectDestination,
    targetId?: string,
    options: { replace?: boolean } = {},
  ) {
    if (destination !== 'cards') {
      cardFocusIntentRef.current = null;
      setCardFocusIntent(null);
    }
    if (destination === 'review' || destination === 'quiz') {
      setAssistantOpen(false);
    }
    const path = projectPath(
      id,
      destination,
      destination === 'quiz' || destination === 'review' ? targetId : undefined,
    );
    const hasFocusQuery = new URLSearchParams(window.location.search).has('focus');
    // 同一页签上仅有 `?focus=` 时仍需清理：去掉抵达查询、清空待定位/高亮并留下干净历史。
    if (path === window.location.pathname && !hasFocusQuery) return;
    clearSearchArrival();
    cancelPendingReturnClear();
    removeStoredPendingReturn(id);
    const previousPath = window.location.pathname;
    const parsed = parseProjectPath(path);
    if (!parsed) return;
    const returnSnapshot = rememberPosition();
    const nextState = { ...(window.history.state ?? {}) } as Record<string, unknown>;
    delete nextState.__zhiyuReturn;
    const state = {
      ...nextState,
      __zhiyuWorkspace: true,
      __zhiyuFrom: previousPath,
    };
    if (options.replace) {
      window.history.replaceState(state, '', path);
      removeStoredReturnEdge(id, previousPath);
      removeStoredReturnEdge(id, path);
    } else {
      window.history.pushState(state, '', path);
      writeStoredReturnEdge({
        projectId: id,
        path,
        fromPath: previousPath,
        parentPath: parsed.parentPath,
        snapshot: returnSnapshot,
      });
    }
    routeRef.current = parsed;
    setRoute(parsed);
    setTransition(nextTransition(parsed));
    setRestore(null);
    setAnnouncement(`已打开${destinationLabel(destination)}`);
  }

  function destinationLabel(destination: ProjectDestination) {
    return {
      home: '首页',
      outline: '目录',
      more: '更多',
      sources: '资料',
      cards: '卡片',
      quizzes: '测验',
      excerpts: '摘录本',
      review: '复习',
      quiz: '测验作答',
    }[destination];
  }

  function goBack() {
    const current = routeRef.current;
    const currentPath = routePathFor(current);
    if (current.depth === 1) {
      pendingBackRef.current = null;
      cancelPendingReturnClear();
      clearProjectReturnState(id);
      back();
      return;
    }
    if (current.parentPath) {
      const decision = resolveBackNavigation({
        projectId: id,
        currentPath,
        parentPath: current.parentPath,
        historyState: window.history.state,
        edge: readStoredReturnEdge(id, currentPath),
      });
      if (decision.mode === 'pop') {
        const pending = decision.snapshot
          ? {
              projectId: id,
              fromPath: currentPath,
              toPath: current.parentPath,
              snapshot: decision.snapshot,
            }
          : null;
        pendingBackRef.current = pending;
        cancelPendingReturnClear();
        if (pending) {
          // Persist before history.back(): Next's popstate navigation can
          // remount this shell before the old instance's restore commits.
          writeStoredPendingReturn(pending);
        } else {
          removeStoredPendingReturn(id);
        }
        window.history.back();
        return;
      }
      pendingBackRef.current = null;
      removeStoredPendingReturn(id);
      const parent = parseProjectPath(current.parentPath);
      if (parent) {
        navigateTo(
          parent.destination,
          parent.destination === 'quiz' || parent.destination === 'review'
            ? parent.targetId
            : undefined,
          { replace: true },
        );
        return;
      }
    }
    pendingBackRef.current = null;
    cancelPendingReturnClear();
    clearProjectReturnState(id);
    back();
  }

  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const handlePopState = (event: PopStateEvent) => {
      if (assistantSuppressPopRef.current) {
        assistantSuppressPopRef.current = false;
        return;
      }
      if (
        assistantGuardRef.current &&
        !(event.state as { __zhiyuAssistantGuard?: boolean } | null)?.__zhiyuAssistantGuard
      ) {
        assistantGuardRef.current = false;
        setAssistantOpen(false);
        setAnnouncement('已关闭 AI 助手');
        return;
      }
      const parsed = parseProjectPath(window.location.pathname);
      if (!parsed || parsed.projectId !== id) {
        clearSearchArrival();
        pendingBackRef.current = null;
        cancelPendingReturnClear();
        clearProjectReturnState(id);
        return;
      }
      const leavingPath = routePathFor(routeRef.current);
      const parsedKey = projectPath(
        id,
        parsed.destination,
        parsed.destination === 'quiz' || parsed.destination === 'review'
          ? parsed.targetId
          : undefined,
      );
      const nextArrival = arrivalFromSearchString(
        window.location.search,
        parsed.destination,
      );
      arrivalRef.current = null;
      setArrival(null);
      arrivalHitRef.current = null;
      setArrivalHit(null);
      const pending = pendingBackRef.current ?? readStoredPendingReturn(id, parsedKey);
      pendingBackRef.current = null;
      const saved = resolvePopReturnSnapshot({
        projectId: id,
        leavingPath,
        destinationPath: parsedKey,
        eventState: event.state,
        edge: readStoredReturnEdge(id, leavingPath),
        pending,
      });
      if (nextArrival && !saved) {
        // 没有返回入口快照的带 focus 历史记录由条目定位接管；
        // 持久化的待恢复记录也要清掉，避免随后挂载效应把它重新施加到本页。
        cardFocusIntentRef.current = null;
        setCardFocusIntent(null);
        removeStoredPendingReturn(id);
        arrivalRef.current = nextArrival;
        setArrival(nextArrival);
        setTransition(nextTransition(parsed));
        routeRef.current = parsed;
        setRoute(parsed);
        setRestore(null);
        setAnnouncement('');
        return;
      }
      // 有旧 return snapshot（例如从作答返回 quiz:start 按钮）时恢复原入口，
      // 即使该历史地址带 focus 也不让抵达重新抢焦点；前进到没有快照的新记录仍会定位。
      if (saved && leavingPath !== parsedKey) {
        writeStoredPendingReturn({
          projectId: id,
          fromPath: leavingPath,
          toPath: parsedKey,
          snapshot: saved,
        });
      } else if (!saved) {
        removeStoredPendingReturn(id);
      }
      setTransition(nextTransition(parsed));
      routeRef.current = parsed;
      setRoute(parsed);
      setRestore(
        saved
          ? {
              routeKey: parsedKey,
              scrollY: saved.scrollY,
              focusSelector: saved.focusSelector,
              focusText: saved.focusText,
              focusTag: saved.focusTag,
              pop: true,
            }
          : { routeKey: parsedKey, scrollY: 0, pop: true },
      );
      setAnnouncement(`已返回${destinationLabel(parsed.destination)}`);
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.history.scrollRestoration = previous;
    };
  }, [id]);

  // Consume a persisted back target on mount and after route updates. This
  // covers Next.js remounting the project shell while handling popstate; the
  // record survives in sessionStorage until the restore has been stable.
  useEffect(() => {
    if (!data) return;
    if (arrivalRef.current) {
      // 条目抵达优先于上一页保存的返回焦点；消费掉陈旧记录，防止挂载效应再抢焦点。
      removeStoredPendingReturn(id);
      return;
    }
    const current = routeRef.current;
    const currentPath = routePathFor(current);
    if (window.location.pathname !== currentPath) return;
    const pending = readStoredPendingReturn(id, currentPath);
    if (!pending) return;
    setRestore((existing) =>
      existing?.routeKey === currentPath
        ? existing
        : {
            routeKey: currentPath,
            scrollY: pending.snapshot.scrollY,
            focusSelector: pending.snapshot.focusSelector,
            focusText: pending.snapshot.focusText,
            focusTag: pending.snapshot.focusTag,
            pop: true,
          },
    );
    setAnnouncement(`已返回${destinationLabel(current.destination)}`);
  }, [data, id, routeKey]);

  // Modal / fullscreen assistants add one same-URL guard entry so browser and
  // hardware back close the panel before leaving the project. The docked
  // non-modal assistant leaves page history untouched.
  useEffect(() => {
    const needsGuard = assistantOpen && assistantSurface !== 'docked';
    if (needsGuard && !assistantGuardRef.current) {
      window.history.pushState(
        { ...(window.history.state ?? {}), __zhiyuAssistantGuard: true },
        '',
        window.location.href,
      );
      assistantGuardRef.current = true;
    } else if (!needsGuard && assistantGuardRef.current) {
      assistantGuardRef.current = false;
      assistantSuppressPopRef.current = true;
      window.history.back();
    }
  }, [assistantOpen, assistantSurface]);

  useEffect(() => {
    if (!restore || restore.routeKey !== routeKey) return;
    // 带 focus 的历史记录由条目定位接管，旧滚动/返回入口快照不能覆盖。
    if (arrivalRef.current) return;
    const snapshot = restore;
    const requestedFocus = Boolean(snapshot.focusSelector || snapshot.focusText);
    let cancelled = false;
    let frame = 0;
    let attempts = 0;

    function findTarget() {
      let target = snapshot.focusSelector
        ? Array.from(
            document.querySelectorAll<HTMLElement>(snapshot.focusSelector),
          ).find((element) => element.getClientRects().length > 0) ?? null
        : null;
      if (!target && snapshot.focusText) {
        target =
          Array.from(
            document.querySelectorAll<HTMLElement>(snapshot.focusTag || 'button,a'),
          ).find((element) => {
            if (!element.getClientRects().length) return false;
            return (
              element.textContent?.replace(/\s+/g, ' ').trim() === snapshot.focusText
            );
          }) ?? null;
      }
      return target;
    }

    function applyRestore() {
      if (cancelled) return;
      const target = findTarget();
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const canReachSavedScroll =
        snapshot.scrollY <= 0 || maxScroll + 1 >= snapshot.scrollY;
      // Wait for the target route to commit and lay out before treating a
      // missing trigger or a temporarily short page as a final fallback.
      if ((requestedFocus && !target) || !canReachSavedScroll) {
        if (attempts < 12) {
          attempts += 1;
          frame = requestAnimationFrame(applyRestore);
          return;
        }
      }

      const desiredScroll = Math.min(snapshot.scrollY, maxScroll);
      window.scrollTo(0, desiredScroll);
      if (Math.abs(window.scrollY - desiredScroll) > 1 && attempts < 12) {
        attempts += 1;
        frame = requestAnimationFrame(applyRestore);
        return;
      }

      if (target) {
        target.focus({ preventScroll: true });
        const rect = target.getBoundingClientRect();
        if (rect.top < 0 || rect.bottom > window.innerHeight) {
          target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      } else if (snapshot.pop) {
        const heading =
          document.getElementById('workspace-route-heading') ??
          document.getElementById('workspace-page-title');
        heading?.focus({ preventScroll: true });
        if (requestedFocus) {
          setAnnouncement('原来的入口已不存在，已落到当前页面标题');
        }
      }
      // Keep the record briefly so a Next router remount triggered by the same
      // popstate can re-consume it; unmount cleanup cancels this timer.
      schedulePendingReturnClear();
      setRestore(null);
    }

    // The second frame lets route panels, token styles and their scroll height
    // settle without tying completion to an animation event.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(applyRestore);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [routeKey, restore]);

  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    if (transition !== 'forward' && transition !== 'back') return;
    if (restoreRef.current?.routeKey === routeKey) return;
    if (cardFocusIntentRef.current) return;
    if (arrivalRef.current) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById('workspace-page-title')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [routeKey, transition]);

  // One-shot intent from an excerpt's「查看卡片」: wait for the cards route
  // and workspace data to commit, then center the real card row. If that card
  // has since disappeared, land on the cards page heading with a clear status.
  useEffect(() => {
    const intent = cardFocusIntent;
    if (!intent) return;
    // 检索抵达与摘录「查看卡片」都是单次意图；到达时只允许一个焦点来源。
    if (arrivalRef.current) return;
    if (!data || route.destination !== 'cards') {
      cardFocusIntentRef.current = null;
      setCardFocusIntent(null);
      return;
    }
    let cancelled = false;
    let frame = 0;
    frame = requestAnimationFrame(() => {
      if (cancelled) return;
      const target = document.querySelector<HTMLElement>(
        `[data-card-id="${CSS.escape(intent)}"]`,
      );
      if (target) {
        target.scrollIntoView({ block: 'center', inline: 'nearest' });
        target.focus({ preventScroll: true });
        setAnnouncement('已定位到卡片');
      } else {
        const fallback =
          document.getElementById('cards-page-title') ??
          document.getElementById('workspace-route-heading') ??
          document.getElementById('workspace-page-title');
        fallback?.focus({ preventScroll: true });
        setAnnouncement('这张卡片已不存在，可能已被删除');
      }
      cardFocusIntentRef.current = null;
      setCardFocusIntent(null);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [cardFocusIntent, data, route.destination, routeKey]);

  function openSettings() {
    settingsBusyRef.current = false;
    setSettingsBusy(false);
    setSettingsMode('settings');
    setSettingsName(currentProject.title);
    setSettingsError('');
    setSettingsErrorScope('name');
    setSettingsMessage('');
    setDeleteSummary(undefined);
    setDeleteAcknowledged(false);
    setPermissionMode(currentProject.permissionMode);
    setSettingsOpen(true);
  }

  function closeSettings() {
    if (settingsBusyRef.current) return;
    setSettingsOpen(false);
  }

  async function saveSettingsName() {
    if (settingsBusyRef.current) return;
    const checked = validateProjectTitle(settingsName);
    if (!checked.ok) {
      setSettingsError(checked.error);
      setSettingsErrorScope('name');
      setSettingsMessage('');
      return;
    }
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsErrorScope('name');
    setSettingsMessage('');
    try {
      const repo = await getWebRepository();
      const saved = await repo.renameProject(id, checked.title);
      setCurrentProject(saved);
      setSettingsName(saved.title);
      setSettingsMessage('项目名称已保存');
      showToast('项目名称已保存');
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : '保存项目名称失败');
      setSettingsErrorScope('name');
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }

  async function changePermission(mode: PermissionMode) {
    if (settingsBusyRef.current || mode === permissionMode) return;
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsErrorScope('action');
    setSettingsMessage('');
    try {
      const repo = await getWebRepository();
      const saved = await repo.setProjectPermissionMode(id, mode);
      setCurrentProject(saved);
      setPermissionMode(saved.permissionMode);
      setSettingsMessage('AI 权限模式已保存');
      showToast('AI 权限模式已保存');
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : '无法保存 AI 权限模式');
      setSettingsErrorScope('action');
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }

  async function switchToDelete() {
    if (settingsBusyRef.current) return;
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsErrorScope('action');
    setSettingsMessage('');
    try {
      const repo = await getWebRepository();
      const summary = await repo.getProjectDeletionSummary(id);
      setDeleteSummary(summary);
      setDeleteAcknowledged(false);
      setSettingsMode('delete');
      requestAnimationFrame(() => deleteConfirmRef.current?.focus());
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : '无法读取删除范围');
      setSettingsErrorScope('action');
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }

  async function deleteProject() {
    if (settingsBusyRef.current || !deleteAcknowledged) return;
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsErrorScope('action');
    try {
      const repo = await getWebRepository();
      await repo.deleteProject(id);
      cancelPendingReturnClear();
      clearProjectReturnState(id);
      pendingBackRef.current = null;
      deleteNavigationRef.current = true;
      setSettingsOpen(false);
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : '删除项目失败');
      setSettingsErrorScope('action');
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }

  function openOutlineFor(kind: 'chapter' | 'deck' | 'quiz') {
    setOutlineIntent(kind);
    navigateTo('outline');
  }

  const dataRef = useRef(data);
  dataRef.current = data;
  const openSource = useCallback(
    (source: Source, trigger?: HTMLElement, annotationId?: string) => {
      if (!readerLaunchRef.current) {
        const focused =
          trigger ??
          (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
        readerReturnRef.current = {
          sourceId: source.id,
          title: source.title,
          focusKey: focused?.dataset.focusKey,
          scrollY: window.scrollY,
          origin: routeRef.current.destination === 'excerpts' ? 'excerpts' : 'sources',
        };
      }
      setReaderLaunch((current) => ({
        source,
        attempt: (current?.attempt ?? 0) + 1,
        annotationId,
      }));
      setAnnouncement(`正在打开《${source.title}》`);
    },
    [],
  );
  const openSourceById = useCallback((id: string) => {
    const target = dataRef.current?.sources.find((s) => s.id === id);
    if (target) openSource(target);
  }, [openSource]);
  const finishReading = useCallback(() => {
    const saved = readerReturnRef.current;
    readerReturnRef.current = undefined;
    setReaderLaunch(undefined);
    // 阅读器里的标注增删不保证会走到 Workspace 刷新成功；关闭即通知摘录本重新读取。
    setReaderCloseTick((tick) => tick + 1);
    void (async () => {
      try {
        const repo = await getWebRepository();
        const existing = await repo.getProject(id);
        if (!existing) {
          cancelPendingReturnClear();
          clearProjectReturnState(id);
          pendingBackRef.current = null;
          back();
          return;
        }
        await refreshWorkspace();
      } catch (cause) {
        fail(
          `返回项目后刷新内容失败：${cause instanceof Error ? cause.message : '请稍后重试'}`,
        );
      }
      if (saved) setReaderReturn(saved);
    })();
  }, [id, back, refreshWorkspace]);
  const useExcerpt = useCallback((source: Source, { text, locator }: { text: string; locator: string }) => {
    if (!text.trim()) return;
    setAssistantDraft(`请帮我学习下面的摘录。\n\n资料：「${source.title}」${locator ? ` · ${locator}` : ''}\n\n${text}`);
    setAssistantOpen(true);
    if (routeRef.current.destination === 'review' || routeRef.current.destination === 'quiz') {
      navigateTo('home');
    }
    finishReading();
  }, [finishReading]);
  useEffect(() => {
    if (!readerReturn || readerLaunch || !data) return;
    // 从摘录本回到原文时，由摘录列表等最近一次重读落定后再恢复焦点或落标题；
    // 否则会在异步列表返回前聚焦一条即将被移除的旧摘录，或静默聚焦陈旧入口。
    if (readerReturn.origin === 'excerpts') {
      if (route.destination !== 'excerpts') setReaderReturn(undefined);
      return;
    }
    const frame = requestAnimationFrame(() => {
      const origin = readerReturn.origin;
      const originLabel = origin === 'excerpts' ? '已返回摘录本' : '已返回资料列表';
      const originTitleId = origin === 'excerpts' ? 'excerpts-page-title' : 'sources-page-title';
      const sourceStillExists = data.sources.some((source) => source.id === readerReturn.sourceId);
      window.scrollTo(0, sourceStillExists ? readerReturn.scrollY : 0);
      const target =
        sourceStillExists && readerReturn.focusKey
          ? document.querySelector<HTMLElement>(
              `[data-focus-key="${CSS.escape(readerReturn.focusKey)}"]`,
            )
          : null;
      if (target) {
        target.focus({ preventScroll: true });
        setAnnouncement(originLabel);
      } else {
        const fallback =
          document.getElementById(originTitleId) ??
          document.getElementById('workspace-route-heading') ??
          document.getElementById('workspace-page-title');
        fallback?.focus({ preventScroll: true });
        setAnnouncement(
          sourceStillExists
            ? originLabel
            : `资料《${readerReturn.title}》已不存在，${originLabel}`,
        );
      }
      setReaderReturn(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [readerReturn, readerLaunch, data, routeKey]);
  const missingTarget =
    data &&
    route.destination === 'quiz' &&
    quizId &&
    !data.quizzes.some((quiz) => quiz.id === quizId)
      ? '测验'
      : data &&
          route.destination === 'review' &&
          reviewDeckId &&
          !data.decks.some((deck) => deck.id === reviewDeckId)
        ? '牌组'
        : null;
  useEffect(() => {
    if (!missingTarget) return;
    const message = `找不到这个${missingTarget}，可能已被删除`;
    setAnnouncement(message);
    const frame = requestAnimationFrame(() => {
      document.getElementById('workspace-route-heading')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [missingTarget, routeKey]);
  const currentQuiz = data?.quizzes.find((q) => q.id === quizId);
  const home = data ? buildProjectHome(data, Date.now()) : undefined;
  function openQuiz(id: string) {
    navigateTo('quiz', id);
  }
  function viewCard(cardId: string) {
    cardFocusIntentRef.current = cardId;
    setCardFocusIntent(cardId);
    navigateTo('cards');
  }
  function openTask(task: ProjectHomeTask) {
    if (task.action.destination === 'reader') {
      const target = data?.sources.find((item) => item.id === task.action.targetId);
      if (target) openSource(target);
      else {
        fail('这项任务引用的资料已不存在，请到目录更新任务点');
        navigateTo('outline');
      }
      return;
    }
    navigateTo(
      task.action.destination,
      task.action.destination === 'quiz' || task.action.destination === 'review'
        ? task.action.targetId
        : undefined,
    );
  }
  async function commitOutline(
    action: (repo: ProjectRepository) => Promise<unknown>,
    message: string,
  ) {
    const repo = await getWebRepository();
    await action(repo);
    showToast(message);
    try {
      const view = await repo.workspace(id);
      set(view);
      return view;
    } catch {
      fail(`${message}，但刷新目录失败；请重新打开目录确认结果`);
      return null;
    }
  }
  function openOutlineAction(action: ProjectOutlineAction) {
    if (action.destination === 'reader') {
      const target = data?.sources.find((item) => item.id === action.targetId);
      if (target) openSource(target);
      else {
        fail('这项任务引用的资料已不存在，请到目录更新任务点');
        navigateTo('outline');
      }
      return;
    }
    if (action.destination === 'review' || action.destination === 'quiz') {
      navigateTo(action.destination, action.targetId);
      return;
    }
    navigateTo(action.destination);
  }
  function askAiForOutline() {
    setAssistantDraft((current) =>
      current.trim()
        ? current
        : '请根据项目资料帮我生成学习目录，并说明每一步的依据。',
    );
    setAssistantOpen(true);
    setAnnouncement('已打开 AI 助手');
  }
  function toggleOutlineChapter(chapterId: string) {
    setCollapsedOutline((current) => {
      const next = new Set(current);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  }
  const workspaceTabs = [
    { destination: 'home' as const, label: '首页', icon: HomeIcon },
    { destination: 'outline' as const, label: '目录', icon: ChapterIcon },
    { destination: 'more' as const, label: '更多', icon: MoreIcon },
  ];
  const activeTabIndex = Math.max(
    0,
    workspaceTabs.findIndex((item) => item.destination === route.tab),
  );

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const currentIndex = Math.max(
      0,
      workspaceTabs.findIndex(
        (item) => `workspace-tab-${item.destination}` === event.currentTarget.id,
      ),
    );
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % workspaceTabs.length;
    else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + workspaceTabs.length) % workspaceTabs.length;
    } else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = workspaceTabs.length - 1;
    else return;
    event.preventDefault();
    const target = workspaceTabs[nextIndex];
    navigateTo(target.destination);
    requestAnimationFrame(() => {
      document.getElementById(`workspace-tab-${target.destination}`)?.focus();
    });
  }

  if (data && route.destination === 'review') {
    return (
      <section className="workspace workspace-review-focus">
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
        {error && (
          <p className="ui-inline-error" role="alert">
            {error}
          </p>
        )}
        <ReviewSection
          project={currentProject}
          data={data}
          deckId={reviewDeckId}
          commit={commit}
          onBackToCards={goBack}
        />
      </section>
    );
  }

  if (data && route.destination === 'quiz') {
    return (
      <section className="workspace quiz-focus-shell">
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
        {error && (
          <p className="ui-inline-error" role="alert">
            {error}
          </p>
        )}
        {currentQuiz ? (
          <QuizSession
            key={quizId}
            projectId={id}
            quiz={currentQuiz}
            decks={data.decks}
            commit={commit}
            onBack={goBack}
            onCreateDeck={() => openOutlineFor('deck')}
          />
        ) : (
          <section className="quiz-focus quiz-focus-empty" aria-labelledby="workspace-route-heading">
            <div className="quiz-focus-empty-body">
              <h2 id="workspace-route-heading" tabIndex={-1}>
                找不到这个测验
              </h2>
              <p>测验可能已被删除。请返回测验列表重新选择，或从目录创建新的测验任务点。</p>
              <Button variant="primary" onClick={goBack}>
                返回测验列表
              </Button>
            </div>
          </section>
        )}
      </section>
    );
  }

  return (
    <section
      className="workspace"
      data-assistant-surface={assistantOpen ? assistantSurface : undefined}
    >
      <div className="workspace-primary">
      <header className="workspace-header">
        <div className="workspace-identity">
          <Button
            variant="text"
            className="workspace-back"
            aria-label={route.depth === 1 ? '返回项目' : '返回上一级'}
            icon={<ArrowLeftIcon width={18} height={18} />}
            onClick={goBack}
          >
            返回
          </Button>
          <div className="workspace-project-name">
            <p className="workspace-eyebrow">项目</p>
            <h1 id="workspace-page-title" tabIndex={-1}>
              {currentProject.title}
            </h1>
          </div>
        </div>
        <div className="workspace-header-actions">
          <Button
            ref={assistantTriggerRef}
            variant="text"
            aria-label="AI 助手"
            aria-expanded={assistantOpen}
            aria-controls="project-assistant"
            onClick={() => setAssistantOpen((open) => !open)}
          >
            AI 助手
          </Button>
          <Button
            ref={settingsTriggerRef}
            variant="text"
            onClick={openSettings}
          >
            项目设置
          </Button>
        </div>
      </header>

      <div className="workspace-tabs" role="tablist" aria-label="项目页面">
        <span
          className="workspace-tab-indicator"
          style={{ '--workspace-tab-index': activeTabIndex } as CSSProperties}
          aria-hidden="true"
        />
        {workspaceTabs.map(({ destination, label, icon: Icon }) => {
          const selected = route.tab === destination;
          return (
            <button
              key={destination}
              id={`workspace-tab-${destination}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="workspace-panel"
              tabIndex={selected ? 0 : -1}
              className="workspace-tab"
              onClick={() => navigateTo(destination)}
              onKeyDown={handleTabKeyDown}
            >
              <Icon width={18} height={18} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {error && (
        <div className="ui-inline-error" role="alert">
          <span className="ui-inline-error-copy">{error}</span>
          {!data && (
            <Button variant="secondary" onClick={() => void run()}>
              重试
            </Button>
          )}
        </div>
      )}

      <Dialog
        open={settingsOpen}
        title={settingsMode === 'settings' ? '项目设置' : '删除项目'}
        busy={settingsBusy}
        onRequestClose={closeSettings}
        onClosed={() => {
          setSettingsError('');
          setSettingsMessage('');
          setDeleteSummary(undefined);
          setSettingsMode('settings');
          settingsBusyRef.current = false;
          setSettingsBusy(false);
          if (deleteNavigationRef.current) {
            deleteNavigationRef.current = false;
            router.replace('/');
          }
        }}
        returnFocusTo={settingsTriggerRef.current}
        onSubmit={(event) => {
          event.preventDefault();
          if (settingsMode === 'settings') void saveSettingsName();
          else void deleteProject();
        }}
        actions={
          settingsMode === 'settings' ? (
            <>
              <Button
                variant="dangerText"
                className="ui-dialog-danger-action"
                disabled={settingsBusy}
                onClick={() => void switchToDelete()}
              >
                删除项目…
              </Button>
              <Button variant="secondary" onClick={closeSettings} disabled={settingsBusy}>
                完成
              </Button>
              <Button
                type="submit"
                variant="primary"
                busy={settingsBusy}
                busyLabel="正在保存…"
              >
                保存名称
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                disabled={settingsBusy}
                onClick={() => {
                  setSettingsMode('settings');
                  setSettingsError('');
                  setDeleteAcknowledged(false);
                  requestAnimationFrame(() => settingsNameRef.current?.focus());
                }}
              >
                返回设置
              </Button>
              <Button
                type="submit"
                variant="danger"
                busy={settingsBusy}
                busyLabel="正在删除…"
                disabled={!deleteAcknowledged}
              >
                确认删除
              </Button>
            </>
          )
        }
      >
        {settingsMode === 'settings' ? (
          <div className="project-settings-layout">
            <TextField
              ref={settingsNameRef}
              id="project-settings-name"
              label="项目名称"
              value={settingsName}
              disabled={settingsBusy}
              error={settingsErrorScope === 'name' ? settingsError || undefined : undefined}
              onChange={(event) => {
                setSettingsName(event.target.value);
                setSettingsError('');
                setSettingsMessage('');
              }}
            />
            {data && (
              <dl className="settings-project-stats" aria-label="项目统计">
                <div><dt>资料</dt><dd>{data.sources.length}</dd></div>
                <div><dt>章节</dt><dd>{data.chapters.length}</dd></div>
                <div><dt>任务点</dt><dd>{data.tasks.length}</dd></div>
                <div><dt>牌组</dt><dd>{data.decks.length}</dd></div>
                <div><dt>抽认卡</dt><dd>{data.cards.length}</dd></div>
              </dl>
            )}
            <fieldset
              className="permission-options"
              disabled={settingsBusy}
              aria-busy={settingsBusy || undefined}
            >
              <legend>AI 权限模式</legend>
              {PERMISSION_MODES.map((mode) => (
                <label className="permission-option" key={mode}>
                  <input
                    type="radio"
                    name="project-permission"
                    value={mode}
                    aria-label={PERMISSION_MODE_LABELS[mode]}
                    checked={permissionMode === mode}
                    aria-describedby={`project-permission-${mode}`}
                    onChange={() => void changePermission(mode)}
                  />
                  <span>
                    <strong>{PERMISSION_MODE_LABELS[mode]}</strong>
                    <small id={`project-permission-${mode}`}>{PERMISSION_MODE_HELP[mode]}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {settingsMessage && (
              <p className="settings-save-message" role="status" aria-live="polite">
                {settingsMessage}
              </p>
            )}
            {settingsError && settingsErrorScope === 'action' && (
              <p className="ui-field-error" role="alert">
                {settingsError}
              </p>
            )}
          </div>
        ) : (
          <div className="delete-confirm-body">
            <p>
              删除项目 <strong>{currentProject.title}</strong>{' '}
              后，以下内容会从本机永久移除，且无法恢复。
            </p>
            {deleteSummary && formatProjectDeletionLines(deleteSummary).length > 0 ? (
              <>
                <p className="delete-confirm-label">将同时删除：</p>
                <ul className="summary-list" aria-label="级联删除清单">
                  {formatProjectDeletionLines(deleteSummary).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted smaller">该项目暂无关联学习记录。</p>
            )}
            <label className="check ui-check">
              <input
                ref={deleteConfirmRef}
                type="checkbox"
                disabled={settingsBusy}
                checked={deleteAcknowledged}
                onChange={(event) => {
                  setDeleteAcknowledged(event.target.checked);
                  setSettingsError('');
                }}
              />
              <span>我已知晓，删除后无法恢复</span>
            </label>
            {settingsError && (
              <p className="ui-field-error" role="alert">
                {settingsError}
              </p>
            )}
          </div>
        )}
      </Dialog>

      {!data && !error && (
        <p className="workspace-loading" role="status" aria-live="polite">
          正在加载项目内容…
        </p>
      )}

      {data && (
        <div
          id="workspace-panel"
          role="tabpanel"
          aria-labelledby={`workspace-tab-${route.tab}`}
          className="workspace-route-panel"
          data-transition={transition}
          key={routeKey}
        >
              {route.destination === 'home' && home && (
                <ProjectHomeView
                  workspace={data}
                  home={home}
                  onTaskAction={openTask}
                  onNewChapter={() => openOutlineFor('chapter')}
                  onImportSource={() => navigateTo('sources')}
                  onAskAi={askAiForOutline}
                  onReviewCards={() => navigateTo('review')}
                  onOutline={() => navigateTo('outline')}
                />
              )}
              {route.destination === 'more' && (
                <ProjectMore
                  workspace={data}
                  onSources={() => navigateTo('sources')}
                  onCards={() => navigateTo('cards')}
                  onQuizzes={() => navigateTo('quizzes')}
                  onExcerpts={() => navigateTo('excerpts')}
                  onQuickCreate={(kind) => openOutlineFor(kind)}
                />
              )}
              {tab === '卡片' && (
                <CardsSection
                  project={currentProject}
                  data={data}
                  commit={commit}
                  onGoOutline={() => navigateTo('outline')}
                  onStartReview={(deckId) => navigateTo('review', deckId)}
                  arrival={arrival}
                  arrivalHit={arrivalHit}
                  onArrivalHandled={handleArrivalHandled}
                />
              )}
              {tab === '测验' && (
                <QuizzesSection
                  projectId={id}
                  data={data}
                  commit={commit}
                  onStart={openQuiz}
                  onGoOutline={() => openOutlineFor('quiz')}
                  onCreateDeck={() => openOutlineFor('deck')}
                  arrival={arrival}
                  arrivalHit={arrivalHit}
                  onArrivalHandled={handleArrivalHandled}
                />
              )}
              {route.destination === 'excerpts' && (
                <ExcerptsSection
                  projectId={id}
                  data={data}
                  commit={commit}
                  onOpenSources={() => navigateTo('sources')}
                  onOpenSource={openSource}
                  onViewCards={viewCard}
                  onCreateDeck={() => openOutlineFor('deck')}
                  onToast={showToast}
                  onAnnounce={setAnnouncement}
                  reloadTick={readerCloseTick}
                  readerReturn={readerReturn?.origin === 'excerpts' ? readerReturn : null}
                  onReaderReturnHandled={() => setReaderReturn(undefined)}
                  arrival={arrival}
                  arrivalHit={arrivalHit}
                  onArrivalHandled={handleArrivalHandled}
                />
              )}
          {tab === '资料' && (
            <SourcesPanel
              projectId={id}
              workspace={data}
              onWorkspaceChange={set}
              onRefresh={refreshWorkspace}
              onOpenSource={openSource}
              onAnnounce={setAnnouncement}
              onToast={showToast}
              arrival={arrival}
              arrivalHit={arrivalHit}
              onArrivalHandled={handleArrivalHandled}
            />
          )}
          {tab === '目录' && (
            <OutlinePanel
              projectId={id}
              workspace={data}
              collapsed={collapsedOutline}
              onToggleCollapsed={toggleOutlineChapter}
              onMutate={commitOutline}
              onOpenAction={openOutlineAction}
              onNewChapter={() => openOutlineFor('chapter')}
              onImportSource={() => navigateTo('sources')}
              onAskAi={askAiForOutline}
              startIntent={outlineIntent}
              onStartIntentHandled={() => setOutlineIntent(null)}
              arrival={arrival}
              arrivalHit={arrivalHit}
              onArrivalHandled={handleArrivalHandled}
            />
          )}
        </div>
      )}
      </div>
      {data && (
        <AssistantPanel
          key={currentProject.id}
          open={assistantOpen}
          surface={assistantSurface}
          returnFocusRef={assistantTriggerRef}
          project={{ ...currentProject, permissionMode }}
          workspace={data}
          draft={assistantDraft}
          onDraftChange={setAssistantDraft}
          onClose={() => setAssistantOpen(false)}
          onChanged={() => void run()}
        />
      )}
      {readerLaunch && (
        <SourceReaderHost
          key={`${readerLaunch.source.id}:${readerLaunch.attempt}`}
          source={readerLaunch.source}
          project={id}
          attempt={readerLaunch.attempt}
          playlist={playlist}
          openAnnotationId={readerLaunch.annotationId}
          onClose={finishReading}
          onRetry={() =>
            setReaderLaunch((current) =>
              current ? { ...current, attempt: current.attempt + 1 } : current,
            )
          }
          onOpenSource={openSourceById}
          onAssistantExcerpt={useExcerpt}
          onAnnounce={setAnnouncement}
        />
      )}
      <ToastRegion toast={toast} />
    </section>
  );
}
