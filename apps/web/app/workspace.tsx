'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  buildProjectHome,
  deckCards,
  dueCards,
  formatProjectDeletionLines,
  goalText,
  outlineDeletionMessage,
  PERMISSION_MODE_LABELS,
  PERMISSION_MODES,
  quizTaskSummary,
  validateProjectTitle,
  type AnnotationInput,
  type PermissionMode,
  type Project,
  type ProjectDeletionSummary,
  type ProjectHomeTask,
  type ProjectRepository,
  type SubtitleCue,
  type VideoPlaylistItem,
  type Workspace,
} from '@zhiyu/storage';
import { AssistantPanel } from './assistant-panel';
import { CardsSection } from './cards-section';
import { ProjectHomeView } from './project-home';
import { ProjectMore } from './project-more';
import { QuizSession, QuizzesSection } from './quizzes-section';
import { ReviewSection } from './review-section';
import { getWebRepository } from './lib/storage';
import { generate, save, thumbnail, original } from './lib/materials';
import {
  parseProjectPath,
  projectPath,
  type ProjectDestination,
  type ProjectRoute,
  type ProjectTab,
} from './lib/project-route';
import {
  applyReaderPrefPatch,
  resolveReaderStateForSource,
  resolveWebAppearance,
  subscribeReaderPreferences,
  type ReaderPrefPatch,
} from './lib/reader-preferences';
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
type TaskKind = 'material' | 'deck' | 'quiz';
type ReaderExcerpt = { text: string; locator: string };
type FocusSnapshot = { selector?: string; text?: string; tag?: string };

function Reader({
  source,
  project,
  close,
  playlist,
  onOpenSource,
  onAssistantExcerpt,
}: {
  source: Source;
  project: string;
  close: () => void;
  playlist?: VideoPlaylistItem[];
  onOpenSource?: (id: string) => void;
  onAssistantExcerpt: (source: Source, excerpt: ReaderExcerpt) => void;
}) {
  const [error, fail] = useState('');
  useEffect(() => {
    const root = document.createElement('dialog');
    document.body.append(root);
    root.showModal();
    root.style.cssText = 'margin:0;border:0;padding:0;width:100%;height:100%;max-width:none;max-height:none';
    let active = true;
    let controller: ReturnType<typeof import('../../../reader/core.js').mount> | undefined;
    let writes = Promise.resolve();
    const exit = () => { void writes.then(close); };
    root.oncancel = (e) => { e.preventDefault(); exit(); };

    const observer = new MutationObserver(() => {
      controller?.setAppearance(resolveWebAppearance());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-style', 'data-theme', 'data-motion'],
    });
    const stopPrefs = subscribeReaderPreferences((store) => {
      controller?.setPreferences(resolveReaderStateForSource(store, source.id));
    });

    Promise.all([import('../../../reader/core.js'), original(source), getWebRepository()])
      .then(async ([reader, file, repo]) => {
        if (!active) return;
        const [annotations, prefsStore] = await Promise.all([
          repo.listAnnotations(project, source.id),
          repo.getReaderPreferences(),
        ]);
        if (!active) return;
        const resolved = resolveReaderStateForSource(prefsStore, source.id);
        controller = reader.mount(root, file, source, {
          annotations,
          preferences: resolved.preferences,
          customized: resolved.customized,
          pdfSettings: resolved.pdfSettings,
          ui: resolved.ui,
          appearance: resolveWebAppearance(),
          playlist,
          onOpenSource,
          onAssistantExcerpt: (excerpt: ReaderExcerpt) => {
            void writes.then(() => {
              if (active) onAssistantExcerpt(source, excerpt);
            });
          },
          onProgress: (page: number, percent: number, location?: { cfi: string; starts: number[]; titles?: string[] }) => {
            writes = writes.then(() => repo.progress(project, source.id, page, percent, location))
              .catch(() => { root.close(); fail('阅读进度保存失败'); });
          },
          onExit: exit,
          onSaveAnnotation: (input: AnnotationInput) => {
            const p = writes.then(() => repo.saveAnnotation(project, { ...input, sourceId: source.id }));
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
          onDeleteAnnotation: (id: string) => {
            const p = writes.then(() => repo.deleteAnnotation(project, id));
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
          onSubtitles: (cues: readonly SubtitleCue[]) => {
            const p = writes.then(() => repo.saveSourceSubtitles(project, source.id, cues));
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
          onSavePreferences: (patch: ReaderPrefPatch) => {
            const p = writes.then(async () => {
              const saved = await applyReaderPrefPatch(repo, patch);
              return resolveReaderStateForSource(saved, source.id);
            });
            writes = p.then(() => undefined, () => undefined);
            return p;
          },
        });
      })
      .catch(() => { root.close(); fail('无法打开资料'); });

    return () => {
      active = false;
      observer.disconnect();
      stopPrefs();
      controller?.();
      root.remove();
    };
  }, [source, project, close, onAssistantExcerpt]);
  return error ? <button onClick={close}>{error}，返回项目</button> : null;
}

function Cover({ id, video }: { id: string; video: boolean }) {
  const [url, set] = useState('');
  useEffect(() => {
    let active = true,
      src = '';
    thumbnail(id)
      .then((value) => {
        if (active) set((src = value));
        else URL.revokeObjectURL(value);
      })
      .catch(() => {});
    return () => {
      active = false;
      URL.revokeObjectURL(src);
    };
  }, [id]);
  return url ? <img width={video ? 144 : 72} src={url} alt="" /> : null;
}

const PERMISSION_MODE_HELP: Record<PermissionMode, string> = {
  confirm: '删除或跨父章节移动需要确认；其他操作直接执行。',
  review: '由模型独立审核，未通过时不执行。',
  trust: '通过校验的操作直接执行，不再确认或审核。',
};

export function Center({
  project,
  initialRoute,
  back,
}: {
  project: Project;
  initialRoute: ProjectRoute;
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
  const firstRoute = useRef(true);
  const [data, set] = useState<Workspace>();
  const [error, fail] = useState('');
  const [edit, select] = useState('');
  const [source, choose] = useState('');
  const [taskKind, setTaskKind] = useState<TaskKind>('material');
  const [outlineChapterTitle, setOutlineChapterTitle] = useState('');
  const [outlineChapterParent, setOutlineChapterParent] = useState('');
  const [outlineTaskTitle, setOutlineTaskTitle] = useState('');
  const [outlineTaskParent, setOutlineTaskParent] = useState('');
  const [outlineRange, setOutlineRange] = useState('');
  const [outlineIntent, setOutlineIntent] = useState<'chapter' | 'deck' | 'quiz' | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState('');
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
              : route.destination === 'review'
                ? '复习'
                : route.destination === 'quiz'
                  ? '作答'
                  : '更多';
  const reviewDeckId = route.destination === 'review' ? route.targetId : undefined;
  const quizId = route.destination === 'quiz' ? route.targetId ?? '' : '';

  async function run(
    action?: (repo: ProjectRepository) => Promise<unknown>,
    onError: (message: string) => void = fail,
  ) {
    try {
      fail('');
      const repo = await getWebRepository();
      await action?.(repo);
      const view = await repo.workspace(id);
      set(view);
      repo.scheduleCovers(id, view.sources, (s) => generate(repo, id, s), {
        refresh: () => void run(),
        fail: (e) => fail(e.message),
      });
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : '操作失败');
    }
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

  function rememberPosition() {
    const focus = focusSnapshot();
    window.history.replaceState(
      {
        ...(window.history.state ?? {}),
        __zhiyuReturn: {
          scrollY: window.scrollY,
          focusSelector: focus.selector,
          focusText: focus.text,
          focusTag: focus.tag,
        },
      },
      '',
      window.location.href,
    );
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
    const path = projectPath(
      id,
      destination,
      destination === 'quiz' || destination === 'review' ? targetId : undefined,
    );
    if (path === window.location.pathname) return;
    rememberPosition();
    const previousPath = window.location.pathname;
    const parsed = parseProjectPath(path);
    if (!parsed) return;
    const state = {
      ...(window.history.state ?? {}),
      __zhiyuWorkspace: true,
      __zhiyuFrom: previousPath,
    };
    if (options.replace) window.history.replaceState(state, '', path);
    else window.history.pushState(state, '', path);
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
      review: '复习',
      quiz: '测验作答',
    }[destination];
  }

  function goBack() {
    const state = window.history.state as { __zhiyuWorkspace?: boolean; __zhiyuFrom?: string } | null;
    if (route.depth === 1) {
      back();
      return;
    }
    if (route.parentPath) {
      if (state?.__zhiyuWorkspace && state.__zhiyuFrom === route.parentPath) {
        window.history.back();
        return;
      }
      const parent = parseProjectPath(route.parentPath);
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
    back();
  }

  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const handlePopState = (event: PopStateEvent) => {
      const parsed = parseProjectPath(window.location.pathname);
      if (!parsed || parsed.projectId !== id) return;
      const saved = event.state?.__zhiyuReturn as
        | {
            scrollY?: number;
            focusSelector?: string;
            focusText?: string;
            focusTag?: string;
          }
        | undefined;
      const parsedKey = projectPath(
        id,
        parsed.destination,
        parsed.destination === 'quiz' || parsed.destination === 'review'
          ? parsed.targetId
          : undefined,
      );
      setTransition(nextTransition(parsed));
      routeRef.current = parsed;
      setRoute(parsed);
      setRestore(
        saved
          ? {
              routeKey: parsedKey,
              scrollY: Number(saved.scrollY) || 0,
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

  useEffect(() => {
    let frame = 0;
    if (restore && restore.routeKey === routeKey) {
      frame = requestAnimationFrame(() => {
        window.scrollTo(0, restore.scrollY);
        let target = restore.focusSelector
          ? document.querySelector<HTMLElement>(restore.focusSelector)
          : null;
        if (!target && restore.focusText) {
          target =
            Array.from(document.querySelectorAll<HTMLElement>(restore.focusTag || 'button,a'))
              .find(
                (element) =>
                  element.textContent?.replace(/\s+/g, ' ').trim() === restore.focusText,
              ) ?? null;
        }
        if (target) target.focus({ preventScroll: true });
        else if (restore.pop) {
          const heading =
            document.getElementById('workspace-route-heading') ??
            document.getElementById('workspace-page-title');
          heading?.focus();
          setAnnouncement('原来的入口已不存在，已落到当前页面标题');
        }
        setRestore(null);
      });
    } else if (!firstRoute.current && (transition === 'forward' || transition === 'back')) {
      frame = requestAnimationFrame(() => {
        document.getElementById('workspace-page-title')?.focus({ preventScroll: true });
      });
    }
    firstRoute.current = false;
    return () => cancelAnimationFrame(frame);
  }, [routeKey, restore, transition]);

  useEffect(() => {
    if (route.destination !== 'outline' || !outlineIntent) return;
    const frame = requestAnimationFrame(() => {
      const target =
        outlineIntent === 'chapter'
          ? document.querySelector<HTMLElement>('input[aria-label="章节名称"]')
          : document.querySelector<HTMLElement>('[data-outline-kind]');
      target?.focus();
      setOutlineIntent(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [outlineIntent, route.destination]);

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
    if (kind === 'deck' || kind === 'quiz') {
      select('');
      setTaskKind(kind);
      setOutlineTaskTitle('');
      setOutlineTaskParent(data?.chapters[0]?.id ?? '');
      setOutlineRange('');
      setOutlineIntent(kind);
    } else {
      select('');
      setOutlineChapterTitle('');
      setOutlineChapterParent('');
      setOutlineIntent('chapter');
    }
    navigateTo('outline');
  }

  const [reading, open] = useState<Source>();
  const dataRef = useRef(data);
  dataRef.current = data;
  const openSourceById = useCallback((id: string) => {
    const target = dataRef.current?.sources.find((s) => s.id === id);
    if (target) open(target);
  }, []);
  const playlist = data?.sources.filter((s) => s.kind === 'video').map((s) => ({ id: s.id, title: s.title }));
  const exit = useCallback(() => {
    open(undefined);
    void getWebRepository().then(repo => repo.getProject(id)).then(p => p ? run() : back()).catch(() => void run());
  }, [id, back]);
  const useExcerpt = useCallback((source: Source, { text, locator }: ReaderExcerpt) => {
    if (!text.trim()) return;
    setAssistantDraft(`请帮我学习下面的摘录。\n\n资料：「${source.title}」${locator ? ` · ${locator}` : ''}\n\n${text}`);
    setAssistantOpen(true);
    if (routeRef.current.destination === 'review' || routeRef.current.destination === 'quiz') {
      navigateTo('home');
    }
    exit();
  }, [exit]);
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
  if (reading) return (
    <Reader
      source={reading}
      project={id}
      close={exit}
      playlist={playlist}
      onOpenSource={openSourceById}
      onAssistantExcerpt={useExcerpt}
    />
  );
  const currentQuiz = data?.quizzes.find((q) => q.id === quizId);
  const chapter = data?.chapters.find((c) => c.id === edit);
  const point = data?.tasks.find((t) => t.id === edit);
  const activeTaskKind = point?.task_type === 'deck' || point?.task_type === 'quiz'
    ? point.task_type
    : point ? 'material' : taskKind === 'material' && !data?.sources.length ? 'deck' : taskKind;
  const material = data?.sources.find((s) => s.id === source) ?? data?.sources[0];
  const assistantVisible = assistantOpen;
  const home = data ? buildProjectHome(data, Date.now()) : undefined;
  function openQuiz(id: string) {
    navigateTo('quiz', id);
  }
  function openTask(task: ProjectHomeTask) {
    if (task.action.destination === 'reader') {
      const target = data?.sources.find((item) => item.id === task.action.targetId);
      if (target) open(target);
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
  function submit(event: FormEvent<HTMLFormElement>, task: boolean) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const get = (key: string) => String(fields.get(key) || '');
    void run(async (repo) => {
      if (task) {
        if (activeTaskKind === 'quiz') {
          if (point) {
            const quiz = data?.quizzes.find((q) => q.taskPointId === point.id);
            if (!quiz) throw new Error('找不到测验');
            await repo.updateQuizTask(id, quiz.id, get('title'), get('parent'));
          } else {
            await repo.createQuizTask(id, get('parent'), get('title'));
          }
        } else if (activeTaskKind === 'deck') {
          await repo.saveDeckTask(id, {
            chapter: get('parent'),
            title: get('title'),
            id: point?.id,
          });
        } else {
          await repo.saveTask(id, {
            chapter: get('parent'),
            title: get('title'),
            source: get('source'),
            range: get('range'),
            id: point?.id,
          });
        }
      } else {
        const savedChapter = await repo.chapter(id, get('title'), get('parent') || null, chapter?.id);
        if (!chapter && !outlineTaskParent) setOutlineTaskParent(savedChapter);
      }
      if (task) {
        setOutlineTaskTitle('');
        setOutlineTaskParent(data?.chapters[0]?.id ?? '');
        setOutlineRange('');
      } else {
        setOutlineChapterTitle('');
        setOutlineChapterParent('');
      }
      select('');
    });
  }
  function actions(key: string) {
    return (
      <>
        <button
          onClick={() => {
            select(key);
            const targetPoint = data?.tasks.find((t) => t.id === key);
            const targetChapter = data?.chapters.find((item) => item.id === key);
            choose(targetPoint?.source_id || '');
            if (targetPoint) {
              setTaskKind(
                targetPoint.task_type === 'deck' || targetPoint.task_type === 'quiz'
                  ? targetPoint.task_type
                  : 'material',
              );
              setOutlineTaskTitle(targetPoint.title);
              setOutlineTaskParent(targetPoint.chapter_id);
              setOutlineRange(goalText(targetPoint));
            } else if (targetChapter) {
              setOutlineChapterTitle(targetChapter.title);
              setOutlineChapterParent(targetChapter.parent_id || '');
            }
          }}
        >
          编辑
        </button>
        <button onClick={() => run((r) => r.shift(id, key, -1))}>上移</button>
        <button onClick={() => run((r) => r.shift(id, key, 1))}>下移</button>
        <button
          onClick={() => {
            if (confirm(outlineDeletionMessage(data, key))) void run((r) => r.removeNode(id, key));
          }}
        >
          删除
        </button>
      </>
    );
  }
  const options = data?.chapters.map((c) => (
    <option value={c.id} key={c.id}>
      {'　'.repeat(c.depth - 1)}
      {c.title}
    </option>
  ));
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

  return (
    <section className="workspace">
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
            variant="text"
            aria-label="AI 助手"
            aria-pressed={assistantOpen}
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
        <div className={assistantVisible ? 'assistant-layout' : undefined}>
          <div className="assistant-main">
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
                  onAskAi={() => {
                    setAssistantDraft((current) =>
                      current.trim()
                        ? current
                        : '请根据项目资料帮我生成学习目录，并说明每一步的依据。',
                    );
                    setAssistantOpen(true);
                    setAnnouncement('已打开 AI 助手');
                  }}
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
                  onQuickCreate={(kind) => openOutlineFor(kind)}
                />
              )}
              {tab === '卡片' && (
                <CardsSection
                  project={currentProject}
                  data={data}
                  run={run}
                  onGoOutline={() => navigateTo('outline')}
                  onStartReview={(deckId) => navigateTo('review', deckId)}
                />
              )}
              {tab === '复习' && reviewDeckId && !data.decks.some((deck) => deck.id === reviewDeckId) ? (
                <section className="workspace-missing" aria-labelledby="workspace-route-heading">
                  <h2 id="workspace-route-heading" tabIndex={-1}>找不到这个牌组</h2>
                  <p>牌组可能已被删除。请返回卡片列表重新选择可复习的牌组。</p>
                  <Button variant="secondary" onClick={() => navigateTo('cards')}>
                    返回卡片列表
                  </Button>
                </section>
              ) : tab === '复习' ? (
                <ReviewSection
                  project={currentProject}
                  data={data}
                  deckId={reviewDeckId}
                  run={run}
                  onBackToCards={() => navigateTo('cards')}
                />
              ) : null}
              {tab === '测验' && (
                <QuizzesSection
                  projectId={id}
                  data={data}
                  run={run}
                  onStart={openQuiz}
                  onGoOutline={() => openOutlineFor('quiz')}
                />
              )}
              {tab === '作答' && !currentQuiz ? (
                <section className="workspace-missing" aria-labelledby="workspace-route-heading">
                  <h2 id="workspace-route-heading" tabIndex={-1}>找不到这个测验</h2>
                  <p>测验可能已被删除。请返回测验列表重新选择，或从目录创建新的测验任务点。</p>
                  <Button variant="secondary" onClick={() => navigateTo('quizzes')}>
                    返回测验列表
                  </Button>
                </section>
              ) : tab === '作答' ? (
                <QuizSession
                  key={quizId}
                  projectId={id}
                  quiz={currentQuiz}
                  decks={data.decks}
                  run={run}
                  onBack={() => navigateTo('quizzes')}
                />
              ) : null}
          {tab === '资料' && (
            <>
              <label>
                导入资料{' '}
                <input
                  type="file"
                  multiple
                  accept=".pdf,.epub,.azw,.azw3,.mobi,.mp4,.webm,.mov,.mkv,.avi,.m4v"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    for (const file of files) await run((r) => r.importSource(id, (key) => save(key, file)));
                  }}
                />
              </label>
              {!data.sources.length && <p>暂无资料</p>}
              {data.sources.map((s) => {
                const meta = JSON.parse(s.meta_json || '{}');
                const refs = data.tasks.filter((t) => t.source_id === s.id);
                return (
                  <article className="surface bar" key={s.id}>
                    {s.thumb_state === 'deleting' && <span>请重试移除</span>}
                    {s.thumb_state === 'ready' && <Cover id={s.id} video={s.kind === 'video'} />}
                    <strong>{s.title}</strong>
                    <button onClick={() => open(s)}>{s.kind === 'video' ? '播放' : '阅读'}</button>
                    <span>
                      {meta.pages
                        ? meta.pages + ' 页'
                        : meta.duration
                          ? Number(meta.duration.toFixed(2)) + ' 秒'
                          : meta.author}
                    </span>
                    {s.thumb_state === 'pending' && '正在生成封面…'}
                    {s.thumb_state === 'failed' && (
                      <button onClick={() => run((r) => generate(r, id, s))}>重试生成封面</button>
                    )}
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            '移除「' +
                              s.title +
                              '」并删除本地文件、封面、标注与以下任务点？\n' +
                              (refs.map((t) => t.title).join('、') || '无引用'),
                          )
                        )
                          void run((r) => r.removeSource(id, s.id));
                      }}
                    >
                      移除
                    </button>
                  </article>
                );
              })}
            </>
          )}
          {tab === '目录' && (
            <>
              <article className="surface" key={edit}>
                <form onSubmit={(e) => submit(e, false)}>
                  <input
                    name="title"
                    aria-label="章节名称"
                    placeholder="章节名称"
                    value={outlineChapterTitle}
                    onChange={(event) => setOutlineChapterTitle(event.target.value)}
                    required
                  />
                  <select
                    aria-label="父章节"
                    name="parent"
                    value={outlineChapterParent}
                    onChange={(event) => setOutlineChapterParent(event.target.value)}
                  >
                    <option value="">顶级章节</option>
                    {options}
                  </select>
                  <button>{chapter ? '保存章节' : '添加章节'}</button>
                </form>
                {data.chapters.length ? (
                  <form onSubmit={(e) => submit(e, true)}>
                    {!point && (
                      <select
                        aria-label="任务点类型"
                        data-outline-kind
                        value={activeTaskKind}
                        onChange={(e) => {
                          const kind = e.target.value;
                          if (kind === 'material' || kind === 'deck' || kind === 'quiz') setTaskKind(kind);
                        }}
                      >
                        <option value="material" disabled={!material}>
                          资料任务点
                        </option>
                        <option value="deck">牌组任务点</option>
                        <option value="quiz">测验任务点</option>
                      </select>
                    )}
                    <input
                      name="title"
                      aria-label="任务名称"
                      placeholder={activeTaskKind === 'deck' ? '牌组名称' : activeTaskKind === 'quiz' ? '测验名称' : '任务名称'}
                      value={outlineTaskTitle}
                      onChange={(event) => setOutlineTaskTitle(event.target.value)}
                      required
                    />
                    <select
                      name="parent"
                      aria-label="所属章节"
                      value={outlineTaskParent}
                      onChange={(event) => setOutlineTaskParent(event.target.value)}
                    >
                      {options}
                    </select>
                    {activeTaskKind === 'material' && material && (
                      <>
                        <select
                          name="source"
                          aria-label="引用资料"
                          value={material.id}
                          onChange={(e) => choose(e.target.value)}
                        >
                          {data.sources.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title}
                            </option>
                          ))}
                        </select>
                        <input
                          name="range"
                          aria-label="学习范围"
                          value={outlineRange}
                          onChange={(event) => setOutlineRange(event.target.value)}
                          placeholder={
                            material.kind === 'video'
                              ? '秒数 0-60 或 90%'
                              : material.kind === 'book'
                                ? '章节序号，例如 2'
                                : '页码，例如 1-5'
                          }
                        />
                      </>
                    )}
                    <button>{point ? '保存任务' : '添加任务'}</button>
                  </form>
                ) : (
                  <p>请先添加章节，再创建任务点。</p>
                )}
                {edit && <button onClick={() => select('')}>取消编辑</button>}
              </article>
              {data.chapters.map((c) => (
                <article className="surface" style={{ marginInlineStart: (c.depth - 1) * 16 }} key={c.id}>
                  <div className="bar">
                    <strong>{c.title}</strong><small>已完成 {c.done} / {c.total}</small>
                    {actions(c.id)}
                  </div>
                  {data.tasks
                    .filter((t) => t.chapter_id === c.id)
                    .map((t) => {
                      const linkedDeck =
                        t.task_type === 'deck' ? data.decks.find((d) => d.taskPointId === t.id) : undefined;
                      const linkedSource =
                        t.task_type === 'material' ? data.sources.find((s) => s.id === t.source_id) : undefined;
                      const linkedQuiz =
                        t.task_type === 'quiz' ? data.quizzes.find((q) => q.taskPointId === t.id) : undefined;
                      return (
                        <div className="bar" key={t.id}>
                          <span>{t.title}</span>
                          <small>
                            {t.task_type === 'deck'
                              ? `牌组 · ${linkedDeck ? deckCards(data.cards, linkedDeck.id).length : 0} 张卡片`
                              : t.task_type === 'quiz'
                                ? linkedQuiz ? quizTaskSummary(linkedQuiz) : '测验'
                                : `${linkedSource?.title ?? ''} · ${goalText(t)}`}
                            {Number(t.completed) ? ' · 已完成' : ''}
                          </small>
                          {linkedQuiz && (
                            <button onClick={() => linkedQuiz.questions.length ? openQuiz(linkedQuiz.id) : navigateTo('quizzes')}>
                              {linkedQuiz.questions.length ? '开始作答' : '前往测验'}
                            </button>
                          )}
                          {actions(t.id)}
                        </div>
                      );
                    })}
                </article>
              ))}
            </>
          )}
          </div>
          </div>
          {assistantVisible && (
            <AssistantPanel
              project={{ ...currentProject, permissionMode }}
              workspace={data}
              draft={assistantDraft}
              onDraftChange={setAssistantDraft}
              onClose={() => setAssistantOpen(false)}
              onChanged={() => void run()}
            />
          )}
        </div>
      )}
      <ToastRegion toast={toast} />
    </section>
  );
}
