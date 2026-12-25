import { cloneElement, isValidElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  AccessibilityInfo,
  Platform,
  ScrollView,
  StatusBar,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import {
  defaultAppearance,
  readAppearance,
  resolveAppearance,
  serializeAppearance,
  withAppearanceValue,
  type Appearance,
} from '@zhiyu/appearance';
import {
  assistantLayout,
  navigationLayout,
  type NavigationPlatform,
} from '@zhiyu/design';
import {
  applyReaderPrefPatch,
  emptyProjectOverview,
  validateProjectTitle,
  type AiSettings,
  type InsightEntryTarget,
  type LearningInsights,
  type Project,
  type ProjectOverview,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
  type StorageSummary,
  type TodayReviewQueue,
  type UnifiedSearchFacts,
  type UnifiedSearchResult,
} from '@zhiyu/storage';
import NativeAppearance from '../specs/NativeZhiyuAppearance';
import NativeZhiyuReader from '../specs/NativeZhiyuReader';
import nativePackage from '../package.json';
import { focusNativeView } from './accessibility-focus';
import { Insets } from './insets';
import { AssistantPanel } from './assistant-panel';
import { Center } from './workspace';
import { NativeInsights } from './insights';
import {
  createInsightsOrigin,
  createInsightsSession,
  insightsBackTarget,
  insightsReturnState,
  type NativeInsightsOrigin,
  type NativeInsightsRestore,
} from './insights-session';
import { ProjectsSection, type ProjectDialogState } from './projects-section';
import type { ProvenanceOpenRequest, ProvenanceOpenResult } from './provenance-native';
import { Reader } from './reader';
import { NativeSearch } from './search';
import { arrivalScrollTarget } from './search-arrival-native';
import {
  createSearchOrigin,
  createSearchSession,
  searchReturnState,
  workspaceBackTarget,
  type NativeSearchOrigin,
  type NativeSearchRestore,
} from './search-session';
import { SettingsSection } from './settings-section';
import { getNativeStorage } from './storage';
import { useSystemTheme } from './system-theme';
import { NativeBrand, NativeNavigation } from './navigation';
import { NativeTodayReview } from './today-review';
import {
  createProjectReviewRefreshGate,
  requestProjectReviewRefresh,
  settleProjectReviewWrite,
  type ProjectReviewRefreshGate,
} from './review-undo';
import { nativeDesign, nativeStyles as styles, palettes } from './theme';
import type { NativeReaderAppearance } from './reader-bridge';
import { AppButton, Toast, useToast } from './ui';
import type { NativeWorkspaceLanding } from './workspace-navigation';
import {
  nextMeasuredViewport,
  resolveAppViewport,
  type ViewportSize,
} from './viewport';

const defaults = defaultAppearance(Platform.OS === 'android' ? 'md3' : 'winui');
const pages = ['项目', '设置'] as const;

export function App() {
  const [appearance, setAppearance] = useState(() => readAppearance(NativeAppearance.getAppearance(), defaults));
  const [page, setPage] = useState<(typeof pages)[number]>('项目');


  const [systemReduced, setSystemReduced] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const [repo, setRepo] = useState<ProjectRepository | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [storageUnavailableReason, setStorageUnavailableReason] = useState('');
  const [active,open]=useState<Project>();
  const workspaceScrollRef = useRef<ScrollView>(null);
  const workspaceScrollY = useRef(0);
  const [reader, showReader] = useState<React.ReactElement>();
  const readerOpenSequence = useRef(0);
  const [provenanceReading, setProvenanceReading] = useState(false);
  const provenanceReadingRef = useRef(false);
  const [overviews, setOverviews] = useState<ProjectOverview[]>([]);
  const [projectsStatus, setProjectsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [projectsError, setProjectsError] = useState('');
  const [todayQueue, setTodayQueue] = useState<TodayReviewQueue | null>(null);
  const [todayLoading, setTodayLoading] = useState(true);
  const [todayError, setTodayError] = useState('');
  const [todaySession, setTodaySession] = useState<TodayReviewQueue | null>(null);
  const [insightsData, setInsightsData] = useState<LearningInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(true);
  const [insightsError, setInsightsError] = useState('');
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [insightsOrigin, setInsightsOrigin] = useState<NativeInsightsOrigin | null>(null);
  const [insightsRestore, setInsightsRestore] = useState<NativeInsightsRestore | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchCorpus, setSearchCorpus] = useState<UnifiedSearchFacts | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchLanding, setSearchLanding] = useState<NativeWorkspaceLanding | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchScopeProjectId, setSearchScopeProjectId] = useState<string | null>(null);

  const [searchOrigin, setSearchOrigin] = useState<NativeSearchOrigin | null>(null);
  const [searchRestore, setSearchRestore] = useState<NativeSearchRestore | null>(null);
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null);
  const [readerPreferences, setReaderPreferences] = useState<ReaderPreferencesStore | null>(null);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [storageMessage, setStorageMessage] = useState('');
  const [storageError, setStorageError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<ProjectDialogState>({ kind: 'closed' });
  const [dialogOpen, setDialogOpen] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const auxRequestRef = useRef(0);
  const overviewRequestRef = useRef(0);
  const todayRequestRef = useRef(0);
  const insightsRequestRef = useRef(0);
  const searchRequestRef = useRef(0);
  const todaySessionRef = useRef<TodayReviewQueue | null>(null);
  const reviewPendingRef = useRef(false);
  const projectReviewUndoRef = useRef(false);
  const projectRefreshGateRef = useRef<ProjectReviewRefreshGate>(createProjectReviewRefreshGate());
  const dialogReturnFocusRef = useRef<View | null>(null);
  const dialogOpenRef = useRef(false);
  const createButtonRef = useRef<View | null>(null);
  const pageHeadingRef = useRef<View>(null);
  const { toast, show: showToast } = useToast();
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDrafts, setAssistantDrafts] = useState<Record<string, string>>({});
  const assistantReturnRef = useRef<View>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const scrollContentRef = useRef<View | null>(null);
  const viewportHeightRef = useRef(600);
  const restoreWorkspaceScroll = useCallback((offset: number) => {
    requestAnimationFrame(() => {
      workspaceScrollRef.current?.scrollTo({
        y: Math.max(0, offset),
        animated: false,
      });
    });
  }, []);
  const revealGenerationRef = useRef(0);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelWorkspaceReveal = useCallback(() => {
    revealGenerationRef.current += 1;
    if (revealTimerRef.current !== null) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);





  const revealWorkspaceRow = useCallback((row: View | null | undefined) => {
    if (!row) return false;
    const scroller = workspaceScrollRef.current;
    const content = scrollContentRef.current;
    if (!scroller || !content) return false;

    cancelWorkspaceReveal();
    const generation = revealGenerationRef.current;
    let attempts = 0;
    const measure = () => {
      revealTimerRef.current = null;
      if (generation !== revealGenerationRef.current) return;
      attempts += 1;
      try {
        row.measureLayout(
          content,
          (_x, y, _width, rowHeight) => {
            if (generation !== revealGenerationRef.current) return;
            const target = arrivalScrollTarget({
              rowTop: y,
              rowHeight,
              viewportHeight: viewportHeightRef.current,
              currentOffset: workspaceScrollY.current,
            });
            scroller.scrollTo({ y: target, animated: false });
          },
          () => {
            if (generation !== revealGenerationRef.current) return;
            if (attempts < 6) {
              revealTimerRef.current = setTimeout(measure, 48);
            }
          },
        );
      } catch {
        if (attempts < 6 && generation === revealGenerationRef.current) {
          revealTimerRef.current = setTimeout(measure, 48);
        }
      }
    };
    measure();
    return true;
  }, [cancelWorkspaceReveal]);

  const systemTheme = useSystemTheme();
  const windowViewport = useWindowDimensions();
  const platform: NavigationPlatform = Platform.OS === 'android' ? 'android' : Platform.OS === 'windows' ? 'windows' : 'web';
  const [measuredViewport, setMeasuredViewport] = useState<ViewportSize | null>(null);
  const viewport = resolveAppViewport(platform, windowViewport, measuredViewport);
  const { width, height } = viewport;
  viewportHeightRef.current = height;
  const wide = width >= 600;
  const navLayout = navigationLayout(platform, width);
  const resolved = resolveAppearance(appearance, { colorScheme: systemTheme, reducedMotion: systemReduced });
  const style = resolved.style;
  const theme = resolved.theme;
  const motion = resolved.motion;
  const reducedMotion = resolved.reducedMotion;
  const assistantViewport = assistantLayout(platform, width, style, navLayout.width);
  const assistantDocked = assistantViewport.surface === 'docked';
  const colors = palettes[style][theme];
  const tokens = nativeDesign(style, theme, motion);
  const duration = tokens.motion.durations.state;
  const readerAppearance = useMemo<NativeReaderAppearance>(
    () => ({ style, theme, reducedMotion }),
    [style, theme, reducedMotion],
  );
  const handleRootLayout = useCallback((event: LayoutChangeEvent) => {
    if (Platform.OS !== 'windows') return;
    const { width: measuredWidth, height: measuredHeight } = event.nativeEvent.layout;
    setMeasuredViewport((current) =>
      nextMeasuredViewport(current, {
        width: measuredWidth,
        height: measuredHeight,
      }),
    );
  }, []);

  useEffect(() => {
    try {
      const raw = NativeAppearance.getAppearance();
      const parsed = readAppearance(raw, defaults);
      const serialized = serializeAppearance(parsed);
      if (raw && raw !== serialized) NativeAppearance.setAppearance(serialized);
    } catch {

    }
  }, []);

  useEffect(() => {
    let active = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setSystemReduced);
    AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (active) setSystemReduced(reduced);
    }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const refreshAux = useCallback(async (targetRepo: ProjectRepository) => {
    const request = ++auxRequestRef.current;
    const [nextSummary, nextPrefs, nextAi] = await Promise.all([
      targetRepo.getStorageSummary(),
      targetRepo.getReaderPreferences(),
      targetRepo.getAiSettings(),
    ]);
    if (!mountedRef.current || request !== auxRequestRef.current) return;
    setStorageSummary(nextSummary);
    setReaderPreferences(nextPrefs);
    setAiSettings(nextAi);
    setStorageError('');
  }, []);

  const loadProjectOverviews = useCallback(
    async (targetRepo: ProjectRepository, mode: 'initial' | 'refresh') => {
      const request = ++overviewRequestRef.current;
      if (mode === 'initial') {
        setProjectsStatus('loading');
        setProjectsError('');
      }
      try {
        const list = await targetRepo.listProjectOverviews();
        if (!mountedRef.current || request !== overviewRequestRef.current) return;
        setOverviews(list);
        setProjectsError('');
        setProjectsStatus('ready');
      } catch (error) {
        if (!mountedRef.current || request !== overviewRequestRef.current) return;
        setProjectsError(error instanceof Error ? error.message : '无法加载本地项目');
        setProjectsStatus((status) =>
          mode === 'initial' || status === 'loading' ? 'error' : status,
        );
      }
    },
    [],
  );

  const loadTodayQueue = useCallback(
    async (targetRepo: ProjectRepository, mode: 'initial' | 'refresh') => {
      const request = ++todayRequestRef.current;
      setTodayLoading(true);

      setTodayQueue(null);
      setTodayError('');
      try {
        const queue = await targetRepo.getTodayReviewQueue();
        if (!mountedRef.current || request !== todayRequestRef.current) return;
        setTodayQueue(queue);
        setTodayError('');
      } catch (error) {
        if (!mountedRef.current || request !== todayRequestRef.current) return;
        setTodayQueue(null);
        setTodayError(
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : '无法汇总今日复习',
        );
      } finally {
        if (mountedRef.current && request === todayRequestRef.current) setTodayLoading(false);
      }
    },
    [],
  );

  const loadInsights = useCallback(
    async (targetRepo: ProjectRepository, mode: 'initial' | 'refresh') => {
      const request = ++insightsRequestRef.current;
      void mode;

      setInsightsLoading(true);
      setInsightsData(null);
      setInsightsError('');
      try {
        const insights = await targetRepo.getLearningInsights('thisWeek');
        if (!mountedRef.current || request !== insightsRequestRef.current) return;
        setInsightsData(insights);
        setInsightsError('');
      } catch (cause) {
        if (!mountedRef.current || request !== insightsRequestRef.current) return;
        setInsightsData(null);
        setInsightsError(
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : '无法读取学习复盘',
        );
      } finally {
        if (mountedRef.current && request === insightsRequestRef.current) {
          setInsightsLoading(false);
        }
      }
    },
    [],
  );

  const refreshProjectData = useCallback(
    (targetRepo: ProjectRepository) => {

      if (!requestProjectReviewRefresh(projectRefreshGateRef.current)) {

        overviewRequestRef.current += 1;
        setOverviews([]);
        setProjectsStatus('loading');
        return;
      }
      void loadProjectOverviews(targetRepo, 'refresh');
      void loadTodayQueue(targetRepo, 'refresh');
      void loadInsights(targetRepo, 'refresh');
    },
    [loadProjectOverviews, loadTodayQueue, loadInsights],
  );

  const exitTodayReview = useCallback(() => {
    if (provenanceReadingRef.current) return;
    if (reviewPendingRef.current) return;
    setSearchOrigin(null);
    setSearchRestore(null);
    todaySessionRef.current = null;
    setTodaySession(null);

    setTodayQueue(null);
    setOverviews([]);
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
    if (repo) {
      void loadProjectOverviews(repo, 'initial');
      void loadTodayQueue(repo, 'refresh');
      void loadInsights(repo, 'refresh');
    }
    requestAnimationFrame(() => focusNativeView(pageHeadingRef.current));
  }, [repo, loadProjectOverviews, loadTodayQueue, loadInsights]);

  const clearInsightsOrigin = useCallback(() => {
    setInsightsOrigin(null);
    setInsightsRestore(null);
  }, []);

  const exitInsights = useCallback(() => {
    setInsightsOpen(false);
    clearInsightsOrigin();
    setSearchOrigin(null);
    setSearchRestore(null);
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
    requestAnimationFrame(() => focusNativeView(pageHeadingRef.current));
  }, [clearInsightsOrigin]);





  const clearSearchOrigin = useCallback(() => {
    setSearchOrigin(null);
    setSearchRestore(null);
  }, []);

  const exitSearch = useCallback(() => {
    searchRequestRef.current += 1;
    setSearchOpen(false);
    setSearchLoading(false);
    setSearchCorpus(null);
    setSearchError('');
    setSearchLanding(null);
    setSearchQuery('');
    setSearchScopeProjectId(null);
    setSearchRestore(null);
    setSearchOrigin(null);
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
    requestAnimationFrame(() => focusNativeView(pageHeadingRef.current));
  }, []);

  const handleReviewPending = useCallback((pending: boolean) => {
    reviewPendingRef.current = pending;
  }, []);

  const handleReviewPersisted = useCallback(() => {

    if (!todaySessionRef.current && repo) refreshProjectData(repo);
  }, [repo, refreshProjectData]);

  const handleProjectReviewPending = useCallback(
    (pending: boolean, kind: 'rate' | 'undo') => {

      if (kind === 'undo') {
        projectReviewUndoRef.current = pending;
        return;
      }

      if (settleProjectReviewWrite(projectRefreshGateRef.current, pending, kind) && repo) {
        refreshProjectData(repo);
      }
    },
    [repo, refreshProjectData],
  );

  const handleProjectReviewPersisted = useCallback(() => {

    if (repo) refreshProjectData(repo);
  }, [repo, refreshProjectData]);

  const loadSearchCorpus = useCallback(async (targetRepo: ProjectRepository) => {
    const request = ++searchRequestRef.current;
    setSearchLoading(true);
    setSearchCorpus(null);
    setSearchError('');
    try {
      const corpus = await targetRepo.getSearchCorpus();
      if (!mountedRef.current || request !== searchRequestRef.current) return;
      setSearchCorpus(corpus);
      setSearchError('');
    } catch {
      if (!mountedRef.current || request !== searchRequestRef.current) return;

      setSearchError('搜索暂时不可用，请重试');
    } finally {
      if (mountedRef.current && request === searchRequestRef.current) {
        setSearchLoading(false);
      }
    }
  }, []);

  const bootStorage = useCallback(async () => {
    setProjectsStatus('loading');
    setProjectsError('');
    try {
      const handle = await getNativeStorage();
      if (!mountedRef.current) return;
      if (!handle.available) {
        setStorageUnavailableReason(handle.reason);
        setRepo(null);
        setStorageReady(true);
        setProjectsStatus('ready');
        setTodayQueue(null);
        setTodayError('');
        setTodayLoading(false);
        insightsRequestRef.current += 1;
        setInsightsData(null);
        setInsightsError('');
        setInsightsLoading(false);
        return;
      }
      setRepo(handle.repo);

      void loadTodayQueue(handle.repo, 'initial');
      void loadInsights(handle.repo, 'initial');
      const [auxResult] = await Promise.allSettled([
        refreshAux(handle.repo),
        loadProjectOverviews(handle.repo, 'initial'),
      ]);
      if (auxResult.status === 'rejected' && mountedRef.current) {
        setStorageError(
          auxResult.reason instanceof Error ? auxResult.reason.message : '无法读取本地设置',
        );
      }
      if (mountedRef.current) setStorageReady(true);
    } catch (error) {
      if (!mountedRef.current) return;
      const message = error instanceof Error ? error.message : '无法打开本地数据库';
      setStorageError(message);
      setProjectsError(message);
      setProjectsStatus('error');
      setTodayQueue(null);
      setTodayError('');
      setTodayLoading(false);
      insightsRequestRef.current += 1;
      setInsightsData(null);
      setInsightsError('');
      setInsightsLoading(false);
      setStorageReady(true);
    }
  }, [loadProjectOverviews, loadTodayQueue, loadInsights, refreshAux]);

  useEffect(() => {
    mountedRef.current = true;
    void bootStorage();
    return () => {
      mountedRef.current = false;
    };
  }, [bootStorage]);

  async function openAssistantExcerpt(projectId: string, draft: string) {
    showReader(undefined);
    todaySessionRef.current = null;
    setTodaySession(null);
    if (!repo) return;
    try {
      const owner = await repo.getProject(projectId);
      if (!owner) throw new Error('这份资料所属的项目已不存在');
      setAssistantDrafts((current) => ({
        ...current,
        [projectId]: current[projectId]?.trim() ? `${current[projectId]}\n\n${draft}` : draft,
      }));
      setStorageError('');
      setSearchLanding(null);
      open(owner);
      setPage('项目');
      setAssistantOpen(true);
      setRefreshToken((current) => current + 1);
    } catch (error) {
      setPage('项目');
      setStorageError(error instanceof Error ? error.message : '无法打开资料所属的项目');
    }
  }

  function openTodayProvenance(request: ProvenanceOpenRequest): Promise<ProvenanceOpenResult> {
    if (!repo || provenanceReadingRef.current) return Promise.resolve('busy');
    provenanceReadingRef.current = true;
    setProvenanceReading(true);
    return new Promise<ProvenanceOpenResult>((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        provenanceReadingRef.current = false;
        setProvenanceReading(false);
        showReader(undefined);
        resolve('opened');
      };
      const key = `today-provenance:${++readerOpenSequence.current}`;
      showReader(
        <Reader
          key={key}
          source={request.source}
          project={request.projectId}
          repo={repo}
          appearance={readerAppearance}
          preferencesStore={readerPreferences}
          focusAnnotationId={request.annotationId}
          windowWidth={width}
          windowHeight={height}
          onPreferencesSynced={setReaderPreferences}
          onAssistantExcerpt={(draft) => {
            finish();
            void openAssistantExcerpt(request.projectId, draft);
          }}
          close={finish}
        />,
      );
    });
  }

  function changeAssistantInput(projectId: string, update: (current: string) => string) {
    setAssistantDrafts((current) => ({ ...current, [projectId]: update(current[projectId] ?? '') }));
  }

  const setRootProvenanceReading = useCallback((active: boolean) => {
    provenanceReadingRef.current = active;
    setProvenanceReading(active);
  }, []);

  function navigate(next: typeof page) {

    if (provenanceReadingRef.current) return;

    if (reviewPendingRef.current) return;

    if (projectReviewUndoRef.current) return;
    if (next === page) {
      if (next !== '项目') return;
      if (searchOpen) {
        setAssistantOpen(false);
        exitSearch();
        return;
      }
      if (insightsOpen) {
        setInsightsOpen(false);
        setAssistantOpen(false);
        clearInsightsOrigin();
        setSearchOrigin(null);
        setSearchRestore(null);
        workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
        workspaceScrollY.current = 0;
        requestAnimationFrame(() => focusNativeView(pageHeadingRef.current));
        return;
      }

      if (todaySession) {
        setAssistantOpen(false);
        open(undefined);
        exitTodayReview();
        return;
      }
      if (active) {
        setAssistantOpen(false);
        setSearchOrigin(null);
        setSearchRestore(null);
        clearInsightsOrigin();
        open(undefined);
        if (repo) refreshProjectData(repo);
      }
      return;
    }

    if (searchOpen) {
      searchRequestRef.current += 1;
      setSearchOpen(false);
      setSearchLoading(false);
      setSearchCorpus(null);
      setSearchError('');
      setSearchLanding(null);
    }

    setSearchOrigin(null);
    setSearchRestore(null);
    clearInsightsOrigin();
    if (insightsOpen) setInsightsOpen(false);
    if (todaySession) exitTodayReview();
    setPage(next);
    if (next === '设置' && repo) {
      setStorageMessage('');
      void Promise.all([repo.getStorageSummary(), repo.getReaderPreferences(), repo.getAiSettings()])
        .then(([summary, prefs, ai]) => {
          setStorageSummary(summary);
          setReaderPreferences(prefs);
          setAiSettings(ai);
        })
        .catch(() => {});
    }
    if (next === '项目' && repo) {
      refreshProjectData(repo);
    }
  }

  function update(key: keyof Appearance, value: string) {
    const next = withAppearanceValue(appearance, key, value);
    if (next === appearance) return;
    setAppearance(next);
    try {
      setSaveError(!NativeAppearance.setAppearance(serializeAppearance(next)));
    } catch {
      setSaveError(true);
    }
  }



  useEffect(() => {
    if (Platform.OS !== 'windows' || !NativeZhiyuReader || !reader) return;
    NativeZhiyuReader.postMessage(JSON.stringify({
      type: 'appearance',
      appearance: readerAppearance,
    }));
  }, [reader, readerAppearance]);

  async function updateReaderPreferences(patch: ReaderPrefPatch) {
    if (!repo) throw new Error('本地存储尚未就绪');
    const saved = await applyReaderPrefPatch(repo, patch);
    if (mountedRef.current) setReaderPreferences(saved);
    return saved;
  }

  function openCreateDialog(trigger: View | null) {
    dialogReturnFocusRef.current = trigger;
    dialogOpenRef.current = true;
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'create', title: '', error: '' });
    setDialogOpen(true);
  }

  function openRenameDialog(project: Project, trigger: View | null) {
    dialogReturnFocusRef.current = trigger;
    dialogOpenRef.current = true;
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'rename', project, title: project.title, error: '' });
    setDialogOpen(true);
  }

  async function openDeleteDialog(project: Project, trigger: View | null) {
    if (!repo) return;
    dialogReturnFocusRef.current = trigger;
    try {
      const summary = await repo.getProjectDeletionSummary(project.id);
      dialogOpenRef.current = true;
      busyRef.current = false;
      setBusy(false);
      setDialog({ kind: 'delete', summary, acknowledged: false, error: '' });
      setDialogOpen(true);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : '无法读取项目关联数据');
    }
  }

  function closeDialog() {
    if (busyRef.current) return;
    dialogOpenRef.current = false;
    setDialogOpen(false);
  }

  function handleDialogClosed() {
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'closed' });
    dialogReturnFocusRef.current = null;
    dialogOpenRef.current = false;
  }

  function retryProjects() {
    if (repo) {
      void loadProjectOverviews(repo, 'initial');
      void loadTodayQueue(repo, 'initial');
      void loadInsights(repo, 'initial');
    } else {
      void bootStorage();
    }
  }

  function retryToday() {
    if (repo) void loadTodayQueue(repo, 'refresh');
    else void bootStorage();
  }

  function retryInsights() {
    if (repo) void loadInsights(repo, 'refresh');
  }

  function openInsights() {
    setAssistantOpen(false);
    clearInsightsOrigin();
    setSearchOrigin(null);
    setSearchRestore(null);
    setInsightsOpen(true);
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
  }

  function openInsightsEntry(target: InsightEntryTarget) {
    if (!repo) return;
    const project = overviews.find((row) => row.project.id === target.projectId)?.project;
    if (!project) {
      setPage('项目');
      setStorageError('这条复盘记录所属的项目已不存在，已返回项目列表。');
      exitInsights();
      return;
    }
    const session = createInsightsSession({
      entryKey: target.key,
      scrollY: workspaceScrollY.current,
    });
    setInsightsOrigin(createInsightsOrigin(project.id, session));
    setInsightsRestore(null);
    clearSearchOrigin();
    setSearchLanding({
      projectId: project.id,
      destination: target.destination,
      arrival: target.arrival,
    });
    setAssistantOpen(false);
    setInsightsOpen(false);
    open(project);
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
  }

  function startTodayReview() {
    if (reviewPendingRef.current || todayLoading || !todayQueue || todayQueue.totalDue === 0) return;
    setAssistantOpen(false);
    clearInsightsOrigin();
    setSearchOrigin(null);
    setSearchRestore(null);
    open(undefined);
    todaySessionRef.current = todayQueue;
    setTodaySession(todayQueue);
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
  }

  function openSearch() {
    if (!repo) return;
    setAssistantOpen(false);
    setSearchLanding(null);

    setSearchQuery('');
    setSearchScopeProjectId(null);
    setSearchOrigin(null);
    setSearchRestore(null);
    setSearchOpen(true);
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
    void loadSearchCorpus(repo);
    clearInsightsOrigin();
  }

  function retrySearch() {
    if (repo) void loadSearchCorpus(repo);
  }

  function openProject(project: Project) {
    setSearchLanding(null);
    clearInsightsOrigin();
    setSearchOrigin(null);
    setSearchRestore(null);
    open(project);
  }

  function openSearchResult(result: UnifiedSearchResult) {
    if (!repo) return;
    const { projectId, destination } = result.target;
    const project = overviews.find((row) => row.project.id === projectId)?.project;
    if (!project) {
      setPage('项目');
      setStorageError('这条结果所属的项目已不存在，已返回项目列表。');
      exitSearch();
      return;
    }
    const session = createSearchSession({
      query: searchQuery,
      scopeProjectId: searchScopeProjectId,
      resultKey: result.key,
      scrollY: workspaceScrollY.current,
    });
    setSearchOrigin(createSearchOrigin(project.id, session));
    setSearchRestore(null);
    setSearchLanding({ projectId: project.id, destination, arrival: result.arrival });
    clearInsightsOrigin();
    setAssistantOpen(false);
    open(project);
    searchRequestRef.current += 1;
    setSearchOpen(false);
    setSearchLoading(false);
    setSearchCorpus(null);
    setSearchError('');
    workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    workspaceScrollY.current = 0;
  }






  function workspaceTopBack() {
    if (!repo) return;
    setAssistantOpen(false);
    setSearchLanding(null);
    const savedInsights = insightsOrigin;
    if (savedInsights && insightsBackTarget(savedInsights, active?.id) === 'insights') {
      const returned = insightsReturnState(savedInsights);
      clearInsightsOrigin();
      clearSearchOrigin();
      setInsightsRestore(returned);
      open(undefined);
      setInsightsOpen(true);
      workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
      workspaceScrollY.current = 0;
      void loadInsights(repo, 'refresh');
      return;
    }
    const origin = searchOrigin;
    if (origin && workspaceBackTarget(origin, active?.id) === 'search') {
      const returned = searchReturnState(origin);
      clearInsightsOrigin();
      clearSearchOrigin();
      setSearchQuery(returned.query);
      setSearchScopeProjectId(returned.scopeProjectId);
      setSearchRestore(returned.restore);
      open(undefined);
      setSearchOpen(true);
      setSearchLoading(true);
      setSearchCorpus(null);
      setSearchError('');
      workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
      workspaceScrollY.current = 0;
      void loadSearchCorpus(repo);
      return;
    }
    clearInsightsOrigin();
    clearSearchOrigin();
    open(undefined);
    refreshProjectData(repo);
  }

  function exitAfterProjectDeleted(projectId: string) {
    setAssistantOpen(false);
    setSearchLanding(null);
    clearInsightsOrigin();
    clearSearchOrigin();
    setSearchQuery('');
    setSearchScopeProjectId(null);
    setOverviews((list) => list.filter((row) => row.project.id !== projectId));
    open(undefined);
    if (repo) refreshProjectData(repo);
  }

  async function submitDialog() {
    if (!repo || dialog.kind === 'closed' || busyRef.current || !dialogOpenRef.current) return;

    if (dialog.kind === 'create' || dialog.kind === 'rename') {
      const checked = validateProjectTitle(dialog.title);
      if (!checked.ok) {
        setDialog({ ...dialog, error: checked.error });
        return;
      }
      const current = dialog;
      setDialog({ ...current, error: '' });
      busyRef.current = true;
      setBusy(true);
      let succeeded = false;
      try {
        if (current.kind === 'create') {
          const saved = await repo.createProject({ title: checked.title });
          setOverviews((list) => [emptyProjectOverview(saved), ...list]);
          showToast('已创建项目');
        } else {
          const saved = await repo.renameProject(current.project.id, checked.title);
          setOverviews((list) =>
            list.map((row) => (row.project.id === saved.id ? { ...row, project: saved } : row)),
          );
          showToast('已重命名项目');
        }
        setDialogOpen(false);
        dialogOpenRef.current = false;
        succeeded = true;
        refreshProjectData(repo);
      } catch (error) {
        setDialog({ ...current, error: error instanceof Error ? error.message : '保存项目失败' });
      } finally {
        if (!succeeded) {
          busyRef.current = false;
          setBusy(false);
        }
      }
      return;
    }

    if (dialog.kind === 'delete') {
      if (!dialog.acknowledged) {
        setDialog({ ...dialog, error: '请先勾选「我已知晓，删除后无法恢复」' });
        return;
      }
      const current = dialog;
      setDialog({ ...current, error: '' });
      busyRef.current = true;
      setBusy(true);
      let succeeded = false;
      try {
        await repo.deleteProject(current.summary.project.id);
        setOverviews((list) => list.filter((row) => row.project.id !== current.summary.project.id));
        if (dialogReturnFocusRef.current) dialogReturnFocusRef.current = pageHeadingRef.current;
        setDialogOpen(false);
        dialogOpenRef.current = false;
        succeeded = true;
        showToast('已删除项目');
        refreshProjectData(repo);
      } catch (error) {
        setDialog({ ...current, error: error instanceof Error ? error.message : '删除项目失败' });
      } finally {
        if (!succeeded) {
          busyRef.current = false;
          setBusy(false);
        }
      }
    }
  }

  async function handleCleanupOrphans(): Promise<{ ok: boolean; error?: string }> {
    if (!repo) return { ok: false, error: '本地存储尚未就绪' };
    if (busy) return { ok: false, error: '正在处理其他操作' };
    setBusy(true);
    setStorageError('');
    setStorageMessage('');
    try {
      const result = await repo.cleanupOrphans();
      setCleanupDialogOpen(false);
      setStorageMessage(`已清理 ${result.orphans.total} 项残留数据`);
      try {
        await refreshAux(repo);
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : '清理后刷新统计失败');
      }
      refreshProjectData(repo);
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : '清理残留数据失败';
      setStorageError(message);
      return { ok: false, error: message };
    } finally {
      setBusy(false);
    }
  }

  const surface = { backgroundColor: colors.surface, borderColor: colors.line, borderRadius: tokens.radii.card, padding: tokens.density.cardPadding };
  const controlRadius = { borderRadius: tokens.radii.control };
  const ink = { color: colors.ink };
  const activeReader = reader && isValidElement(reader)
    ? cloneElement(reader as ReactElement<{ appearance?: NativeReaderAppearance }>, { appearance: readerAppearance })
    : reader;
  const isBottom = navLayout.skeleton === 'bottom';
  const hasTodayDue = Boolean(todayQueue && todayQueue.totalDue > 0);

  return (
    <View
      style={[styles.fill, { backgroundColor: colors.canvas }]}
      onLayout={handleRootLayout}
    >
      {Platform.OS === 'android' && <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} backgroundColor={colors.canvas} />}
      <Insets>
        <View style={[styles.fill, { flexDirection: 'column' }]}>
          {isBottom && (
            <NativeBrand
              appearanceStyle={style}
              motion={motion}
              colors={colors}
              variant="bar"
              onPress={() => navigate('项目')}
            />
          )}
          <View style={[styles.fill, !isBottom && styles.horizontal]}>
            {!isBottom && (
              <NativeNavigation
                page={page}
                onNavigate={navigate}
                appearanceStyle={style}
                motion={motion}
                colors={colors}
                width={width}
                platform={platform}
              />
            )}
          <View style={styles.fill}>
            <View
              style={[
                styles.fill,
                assistantDocked && { flexDirection: 'row', alignItems: 'stretch' },
              ]}
            >
              <View style={styles.assistantMain}>
                <ScrollView
                  ref={workspaceScrollRef}
                  style={styles.fill}
                  contentContainerStyle={[
                    styles.page,
                    wide && styles.widePage,
                    assistantDocked && {
                      paddingHorizontal: assistantViewport.pageInset,
                      paddingVertical: tokens.space.xl,
                    },
                  ]}
                  scrollEventThrottle={16}
                  onScroll={(event) => {
                    workspaceScrollY.current = event.nativeEvent.contentOffset.y;
                  }}
                >
            <View ref={scrollContentRef} style={[
              styles.content,
            ]}>
              {!(page === '项目' && (active || todaySession || insightsOpen || searchOpen)) && (
                <View style={styles.pageHeader}>
                  <View ref={pageHeadingRef} accessible accessibilityRole="header" accessibilityLabel={page}>
                    <Text accessible={false} importantForAccessibility="no" style={[styles.title, ink]}>
                      {page}
                    </Text>
                  </View>
                  {page === '项目' &&
                    repo &&
                    projectsStatus === 'ready' &&
                    overviews.length > 0 && (
                      <AppButton
                        ref={createButtonRef}
                        label="新建项目"
                        variant={hasTodayDue ? 'secondary' : 'primary'}
                        appearanceStyle={style}
                        motion={motion}
                        colors={colors}
                        onPress={() => openCreateDialog(createButtonRef.current)}
                      />
                  )}
                </View>
              )}

              {page === '项目' && Boolean(storageError) && (
                <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{storageError}</Text>
              )}

              {page === '项目' ? (
                todaySession && repo ? (
                  <NativeTodayReview
                    queue={todaySession}
                    repo={repo}
                    colors={colors}
                    appearanceStyle={style}
                    motion={motion}
                    theme={theme}
                    onExit={exitTodayReview}
                    onReviewPersisted={handleReviewPersisted}
                    onPendingChange={handleReviewPending}
                    onOpenProvenance={openTodayProvenance}
                    provenanceLocked={provenanceReading}
                  />
                ) : active && repo ? (
                  <Center
                    key={active.id}
                    project={active}
                    repo={repo}
                    colors={colors}
                    appearance={readerAppearance}
                    readerPreferences={readerPreferences}
                    onPreferencesSynced={setReaderPreferences}
                    showReader={showReader}
                    back={workspaceTopBack}
                    revealWorkspaceRow={revealWorkspaceRow}
                    onCancelReveal={cancelWorkspaceReveal}
                    assistantOpen={assistantOpen}
                    assistantReturnRef={assistantReturnRef}
                    onToggleAssistant={() => setAssistantOpen((current) => !current)}
                    onAssistantExcerpt={(projectId, draft) => void openAssistantExcerpt(projectId, draft)}
                    onNotify={showToast}
                    windowWidth={width}
                    windowHeight={height}
                    readWorkspaceScroll={() => workspaceScrollY.current}
                    restoreWorkspaceScroll={restoreWorkspaceScroll}
                    onProjectChanged={(saved) => {
                      open((current) => current?.id === saved.id ? saved : current);
                      setOverviews((current) =>
                        current.map((row) =>
                          row.project.id === saved.id ? { ...row, project: saved } : row,
                        ),
                      );
                    }}
                    onProjectDeleted={exitAfterProjectDeleted}
                    refreshToken={refreshToken}
                    onReviewPendingChange={handleProjectReviewPending}
                    onReviewPersisted={handleProjectReviewPersisted}
                    onProvenanceReadingChange={setRootProvenanceReading}
                    initialLanding={
                      searchLanding?.projectId === active.id ? searchLanding : null
                    }
                    onInitialLandingConsumed={() => setSearchLanding(null)}
                  />
                ) : insightsOpen ? (
                  <NativeInsights
                    data={insightsData}
                    loading={insightsLoading}
                    error={insightsError}
                    onRetry={retryInsights}
                    onExit={exitInsights}
                    onOpenEntry={openInsightsEntry}
                    restore={insightsRestore}
                    onRestoreScroll={restoreWorkspaceScroll}
                    onRestoreSettled={() => setInsightsRestore(null)}
                    colors={colors}
                    appearanceStyle={style}
                    motion={motion}
                    theme={theme}
                    windowWidth={width}
                  />
                ) : searchOpen ? (
                  <NativeSearch
                    corpus={searchCorpus}
                    loading={searchLoading}
                    error={searchError}
                    onRetry={retrySearch}
                    onExit={exitSearch}
                    onOpenResult={openSearchResult}
                    query={searchQuery}
                    scopeProjectId={searchScopeProjectId}
                    onQueryChange={setSearchQuery}
                    onScopeChange={setSearchScopeProjectId}
                    restore={searchRestore}
                    onRestoreScroll={restoreWorkspaceScroll}
                    onRestoreSettled={() => setSearchRestore(null)}
                    colors={colors}
                    appearanceStyle={style}
                    motion={motion}
                    theme={theme}
                    windowWidth={width}
                  />
                ) : <ProjectsSection
                  repo={repo}
                  unavailableReason={storageUnavailableReason}
                  status={storageReady ? projectsStatus : 'loading'}
                  overviews={overviews}
                  loadError={projectsError}
                  onRetryLoad={retryProjects}
                  todayQueue={todayQueue}
                  todayLoading={todayLoading}
                  todayError={todayError}
                  onRetryToday={retryToday}
                  onStartToday={startTodayReview}
                  insightsData={insightsData}
                  insightsLoading={insightsLoading}
                  insightsError={insightsError}
                  onOpenInsights={openInsights}
                  onRetryInsights={retryInsights}
                  onOpenSearch={openSearch}
                  dialog={dialog}
                  dialogOpen={dialogOpen}
                  busy={busy}
                  appearanceStyle={style}
                  motion={motion}
                  theme={theme}
                  colors={colors}
                  windowWidth={width}
                  windowHeight={height}
                  returnFocusRef={dialogReturnFocusRef}
                  onOpen={openProject}
                  onCreate={openCreateDialog}
                  onRename={openRenameDialog}
                  onDelete={(project, trigger) => void openDeleteDialog(project, trigger)}
                  onCloseDialog={closeDialog}
                  onDialogClosed={handleDialogClosed}
                  onDialogChange={setDialog}
                  onSubmitDialog={() => void submitDialog()}
                />
              ) : (
                <SettingsSection
                  appearance={appearance}
                  saveError={saveError}
                  repo={repo}
                  windowWidth={width}
                  windowHeight={height}
                  version={nativePackage.version}
                  aiSettings={aiSettings}
                  readerPreferences={readerPreferences}
                  effectiveTheme={theme}
                  effectiveMotion={motion}
                  storageSummary={storageSummary}
                  storageMessage={storageMessage}
                  storageError={storageError}
                  cleanupDialogOpen={cleanupDialogOpen}
                  busy={busy}
                  colors={colors}
                  surface={surface}
                  controlRadius={controlRadius}
                  onUpdateAppearance={update}
                  onUpdateReaderPreferences={updateReaderPreferences}
                  onReaderPreferencesLoaded={setReaderPreferences}
                  onAiSettingsSaved={setAiSettings}
                  onRefreshStorage={async () => {
                    if (repo) await refreshAux(repo);
                  }}
                  onSetCleanupDialogOpen={setCleanupDialogOpen}
                  onConfirmCleanup={handleCleanupOrphans}
                  readScrollY={() => workspaceScrollY.current}
                  restoreScrollY={restoreWorkspaceScroll}
                />
              )}
            </View>
          </ScrollView>
              </View>
              {page === '项目' && active && repo && (
                <AssistantPanel
                  key={`assistant-${active.id}`}
                  open={assistantOpen}
                  surface={assistantViewport.surface}
                  project={active}
                  repo={repo}
                  colors={colors}
                  appearanceStyle={style}
                  motion={motion}
                  theme={theme}
                  windowWidth={width}
                  windowHeight={height}
                  returnFocusRef={assistantReturnRef}
                  input={assistantDrafts[active.id] ?? ''}
                  updateInput={(update) => changeAssistantInput(active.id, update)}
                  close={() => setAssistantOpen(false)}
                  onChanged={() => setRefreshToken((current) => current + 1)}
                />
              )}
            </View>
            {isBottom && (
              <NativeNavigation
                page={page}
                onNavigate={navigate}
                appearanceStyle={style}
                motion={motion}
                colors={colors}
                width={width}
                platform={platform}
              />
            )}
          </View>
        </View>
        </View>
      </Insets>
      {activeReader}
      <Toast
        toast={toast}
        appearanceStyle={style}
        motion={motion}
        theme={theme}
        colors={colors}
        bottom={isBottom ? 80 : 24}
      />
    </View>
  );
}
