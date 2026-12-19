'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  emptyProjectOverview,
  formatUpcomingDue,
  formatProjectDeletionLines,
  formatRelativeTime,
  MAX_PROJECT_TITLE_LENGTH,
  validateProjectTitle,
  type Project,
  type ProjectDeletionSummary,
  type ProjectOverview,
  type TodayReviewQueue,
} from '@zhiyu/storage';
import { BACKUP_RECOVERY_BLOCKED_MESSAGE, getWebRepository } from './lib/storage';
import { waitForPendingReviewWrites } from './lib/pending-reviews';
import { projectPath } from './lib/project-route';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { TextField } from './ui/field';
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CardsIcon,
  CheckCircleIcon,
  PlusIcon,
} from './ui/icons';
import { Badge, Card, TideProgress } from './ui/primitives';
import { EmptyState, ErrorState, LoadingState } from './ui/states';
import { ToastRegion, useToast } from './ui/toast';

type DialogState =
  | { kind: 'closed' }
  | { kind: 'create'; title: string; error: string }
  | { kind: 'rename'; project: Project; title: string; error: string }
  | { kind: 'delete'; summary: ProjectDeletionSummary; acknowledged: boolean; error: string };

type LoadMode = 'initial' | 'refresh';

const SEARCH_RETURN_FOCUS_KEY = 'zhiyu:search-return-focus';

function ProjectCard({
  overview,
  onOpen,
  onRename,
  onDelete,
}: {
  overview: ProjectOverview;
  onOpen: (project: Project, trigger: HTMLElement | null) => void;
  onRename: (project: Project, trigger: HTMLElement | null) => void;
  onDelete: (project: Project, trigger: HTMLElement | null) => void;
}) {
  const {
    project,
    totalTasks,
    completedTasks,
    sourceCount,
    chapterCount,
    dueCardCount,
    recentActivityAt,
  } = overview;
  const titleId = `project-title-${project.id}`;
  const relative = formatRelativeTime(recentActivityAt, Date.now()) || '—';
  return (
    <Card className="project-card" labelledBy={titleId} role="listitem">
      <div className="project-card-main">
        <h2 id={titleId} className="project-card-title">
          <button
            type="button"
            className="project-card-link"
            data-project-entry={project.id}
            data-no-ripple
            onClick={(event) => onOpen(project, event.currentTarget)}
          >
            {project.title}
          </button>
        </h2>
        <TideProgress done={completedTasks} total={totalTasks} />
        <ul className="project-facts" aria-label="项目概况">
          <li>
            <Badge>
              资料 <strong className="tabular">{sourceCount}</strong>
            </Badge>
          </li>
          <li>
            <Badge>
              章节 <strong className="tabular">{chapterCount}</strong>
            </Badge>
          </li>
          <li>
            <Badge tone={dueCardCount > 0 ? 'accent' : 'neutral'}>
              到期卡片 <strong className="tabular">{dueCardCount}</strong>
            </Badge>
          </li>
        </ul>
      </div>
      <div className="project-card-actions">
        <Button
          variant="text"
          className="project-manage"
          aria-label={`重命名 ${project.title}`}
          onClick={(event) => onRename(project, event.currentTarget)}
        >
          重命名
        </Button>
        <Button
          variant="dangerText"
          className="project-manage"
          aria-label={`删除 ${project.title}`}
          onClick={(event) => onDelete(project, event.currentTarget)}
        >
          删除
        </Button>
      </div>
      <p className="project-activity">
        <span className="project-activity-label">最近活动</span>{' '}
        <time
          dateTime={new Date(recentActivityAt).toISOString()}
          title={new Date(recentActivityAt).toLocaleString('zh-CN')}
        >
          {relative}
        </time>
      </p>
    </Card>
  );
}

export function ProjectsPanel() {
  const router = useRouter();
  const [overviews, setOverviews] = useState<ProjectOverview[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [todayQueue, setTodayQueue] = useState<TodayReviewQueue | null>(null);
  const [todayError, setTodayError] = useState('');
  const [pageError, setPageError] = useState('');
  const [failedDelete, setFailedDelete] = useState<Project | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ kind: 'closed' });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState('');
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const deleteRequestRef = useRef(0);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const dialogOpenRef = useRef(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchFocusPendingRef = useRef(false);
  const { toast, show: showToast } = useToast();

  const loadOverviews = useCallback(async (mode: LoadMode) => {
    const request = ++requestRef.current;
    if (mode === 'initial') {
      setStatus('loading');
      setLoadError('');
    }
    try {
      // 浏览器后退可能在评分事务落盘前挂载项目页；等同文档内的写入结束后再读取真实计数。
      await waitForPendingReviewWrites();
      if (!mountedRef.current || request !== requestRef.current) return;
      const repo = await getWebRepository();
      const current = () => mountedRef.current && request === requestRef.current;
      // 项目列表先落定就先展示项目、新建与复盘入口；Today 的读取/失败/延迟
      // 只影响它自己的 cue，不能把已成功的整页继续扣在项目 loading 里。
      let todayRequest: Promise<TodayReviewQueue>;
      try {
        todayRequest = Promise.resolve(repo.getTodayReviewQueue());
      } catch (error) {
        todayRequest = Promise.reject(error);
      }
      void todayRequest.then(
        (queue) => {
          if (!current()) return;
          setTodayQueue(queue);
          setTodayError('');
        },
        (reason) => {
          if (!current()) return;
          setTodayQueue(null);
          setTodayError(
            reason instanceof Error ? reason.message : '无法汇总今日复习',
          );
        },
      );
      const list = await repo.listProjectOverviews();
      if (!current()) return;
      setOverviews(list);
      setLoadError('');
      setStatus('ready');
    } catch (error) {
      if (!mountedRef.current || request !== requestRef.current) return;
      const message = error instanceof Error ? error.message : '无法加载本地项目';
      setLoadError(message);
      if (mode === 'initial') setStatus('error');
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadOverviews('initial');
    return () => {
      mountedRef.current = false;
    };
  }, [loadOverviews]);

  useEffect(() => {
    try {
      // 在项目页加载期间就把「从查找返回」的标记收进内存，若未就绪便离开也不会遗留陈旧标记。
      if (window.sessionStorage.getItem(SEARCH_RETURN_FOCUS_KEY) === '1') {
        window.sessionStorage.removeItem(SEARCH_RETURN_FOCUS_KEY);
        searchFocusPendingRef.current = true;
      }
    } catch {
      // 省略返回焦点增强不影响项目页。
    }
  }, []);

  useEffect(() => {
    const refreshAfterReview = () => {
      if (mountedRef.current) void loadOverviews('refresh');
    };
    window.addEventListener('zhiyu:reviews-updated', refreshAfterReview);
    return () => window.removeEventListener('zhiyu:reviews-updated', refreshAfterReview);
  }, [loadOverviews]);

  useEffect(() => {
    if (status !== 'ready') return;
    const raw = window.sessionStorage.getItem('zhiyu:project-list-return');
    if (!raw) return;
    window.sessionStorage.removeItem('zhiyu:project-list-return');
    let restore: { scrollY?: number; focusId?: string };
    try {
      restore = JSON.parse(raw) as { scrollY?: number; focusId?: string };
    } catch {
      return;
    }
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, Number(restore.scrollY) || 0);
      const target = restore.focusId
        ? document.querySelector<HTMLElement>(
            `[data-project-entry="${CSS.escape(restore.focusId)}"]`,
          )
        : null;
      if (target) {
        target.focus({ preventScroll: true });
        setRestoreNotice('');
      } else {
        headingRef.current?.focus({ preventScroll: true });
        setRestoreNotice('刚才的项目已不存在，已回到项目列表');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [status]);

  useEffect(() => {
    if (status !== 'ready') return;
    let pending = false;
    try {
      pending = window.sessionStorage.getItem('zhiyu:today-return-focus') === '1';
      if (pending) window.sessionStorage.removeItem('zhiyu:today-return-focus');
    } catch {
      pending = false;
    }
    if (!pending) return;
    const frame = requestAnimationFrame(() => {
      const todayAction = document.querySelector<HTMLElement>(
        '[data-today-cue] .ui-button-primary',
      );
      (todayAction ?? headingRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [status, todayQueue]);

  useEffect(() => {
    if (status !== 'ready') return undefined;
    let frame: number | null = null;
    const restoreInsightsFocus = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        let pending = false;
        try {
          pending =
            window.sessionStorage.getItem('zhiyu:insights-return-focus') === '1';
          if (pending) {
            window.sessionStorage.removeItem('zhiyu:insights-return-focus');
          }
        } catch {
          pending = false;
        }
        if (!pending) return;
        const entry = document.querySelector<HTMLElement>('[data-insights-entry]');
        if (entry) entry.focus();
        else headingRef.current?.focus({ preventScroll: true });
        setRestoreNotice('已返回项目列表');
      });
    };
    restoreInsightsFocus();
    window.addEventListener('pageshow', restoreInsightsFocus);
    window.addEventListener('popstate', restoreInsightsFocus);
    window.addEventListener('focus', restoreInsightsFocus);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener('pageshow', restoreInsightsFocus);
      window.removeEventListener('popstate', restoreInsightsFocus);
      window.removeEventListener('focus', restoreInsightsFocus);
    };
  }, [status]);

  useEffect(() => {
    if (status !== 'ready') return undefined;
    let frame: number | null = null;
    const restoreSearchFocus = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        if (!mountedRef.current) return;
        let pending = searchFocusPendingRef.current;
        searchFocusPendingRef.current = false;
        if (!pending) {
          try {
            pending = window.sessionStorage.getItem(SEARCH_RETURN_FOCUS_KEY) === '1';
            if (pending) window.sessionStorage.removeItem(SEARCH_RETURN_FOCUS_KEY);
          } catch {
            pending = false;
          }
        }
        if (!pending) return;
        const entry = document.querySelector<HTMLElement>('[data-search-entry]');
        if (entry) entry.focus();
        else headingRef.current?.focus();
      });
    };
    restoreSearchFocus();
    window.addEventListener('pageshow', restoreSearchFocus);
    window.addEventListener('popstate', restoreSearchFocus);
    window.addEventListener('focus', restoreSearchFocus);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener('pageshow', restoreSearchFocus);
      window.removeEventListener('popstate', restoreSearchFocus);
      window.removeEventListener('focus', restoreSearchFocus);
    };
  }, [status]);

  const closeDialog = useCallback(() => {
    if (busyRef.current) return;
    dialogOpenRef.current = false;
    setDialogOpen(false);
  }, []);

  const handleDialogClosed = useCallback(() => {
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'closed' });
    dialogTriggerRef.current = null;
    dialogOpenRef.current = false;
  }, []);

  function openCreateDialog(trigger: HTMLElement | null) {
    dialogTriggerRef.current = trigger;
    dialogOpenRef.current = true;
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'create', title: '', error: '' });
    setDialogOpen(true);
  }

  function openRenameDialog(project: Project, trigger: HTMLElement | null) {
    dialogTriggerRef.current = trigger;
    dialogOpenRef.current = true;
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'rename', project, title: project.title, error: '' });
    setDialogOpen(true);
  }

  async function openDeleteDialog(project: Project, trigger: HTMLElement | null) {
    const request = ++deleteRequestRef.current;
    dialogTriggerRef.current = trigger;
    try {
      const repo = await getWebRepository();
      const summary = await repo.getProjectDeletionSummary(project.id);
      if (!mountedRef.current || request !== deleteRequestRef.current) return;
      setPageError('');
      setFailedDelete(null);
      dialogOpenRef.current = true;
      busyRef.current = false;
      setBusy(false);
      setDialog({ kind: 'delete', summary, acknowledged: false, error: '' });
      setDialogOpen(true);
    } catch (error) {
      if (!mountedRef.current || request !== deleteRequestRef.current) return;
      setFailedDelete(project);
      setPageError(error instanceof Error ? error.message : '无法读取项目关联数据');
    }
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dialog.kind === 'closed' || busyRef.current || !dialogOpenRef.current) return;

    if (dialog.kind === 'create' || dialog.kind === 'rename') {
      const checked = validateProjectTitle(dialog.title);
      if (!checked.ok) {
        setDialog({ ...dialog, error: checked.error });
        requestAnimationFrame(() => titleInputRef.current?.focus());
        return;
      }
      const current = dialog;
      setDialog({ ...current, error: '' });
      busyRef.current = true;
      setBusy(true);
      let succeeded = false;
      try {
        const repo = await getWebRepository();
        if (current.kind === 'create') {
          const saved = await repo.createProject({ title: checked.title });
          if (!mountedRef.current) return;
          setOverviews((list) => [emptyProjectOverview(saved), ...list]);
          setDialogOpen(false);
          dialogOpenRef.current = false;
          succeeded = true;
          showToast('已创建项目');
        } else {
          const saved = await repo.renameProject(current.project.id, checked.title);
          if (!mountedRef.current) return;
          setOverviews((list) =>
            list.map((row) => (row.project.id === saved.id ? { ...row, project: saved } : row)),
          );
          setDialogOpen(false);
          dialogOpenRef.current = false;
          succeeded = true;
          showToast('已重命名项目');
        }
        void loadOverviews('refresh');
      } catch (error) {
        if (!mountedRef.current) return;
        setDialog({
          ...current,
          error: error instanceof Error ? error.message : '保存项目失败',
        });
        requestAnimationFrame(() => titleInputRef.current?.focus());
      } finally {
        if (!succeeded) {
          busyRef.current = false;
          if (mountedRef.current) setBusy(false);
        }
      }
      return;
    }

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
      const repo = await getWebRepository();
      await repo.deleteProject(current.summary.project.id);
      if (!mountedRef.current) return;
      setOverviews((list) => list.filter((row) => row.project.id !== current.summary.project.id));
      setDialogOpen(false);
      dialogOpenRef.current = false;
      succeeded = true;
      showToast('已删除项目');
      void loadOverviews('refresh');
    } catch (error) {
      if (!mountedRef.current) return;
      setDialog({
        ...current,
        error: error instanceof Error ? error.message : '删除项目失败',
      });
    } finally {
      if (!succeeded) {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    }
  }

  function openProject(project: Project, trigger: HTMLElement | null) {
    window.sessionStorage.setItem('zhiyu:project-origin', project.id);
    window.sessionStorage.setItem(
      'zhiyu:project-list-return',
      JSON.stringify({
        scrollY: window.scrollY,
        focusId:
          trigger?.dataset.projectEntry ??
          (trigger ? document.activeElement?.getAttribute('data-project-entry') : undefined) ??
          project.id,
      }),
    );
    router.push(projectPath(project.id, 'home'));
  }

  const dialogTitle =
    dialog.kind === 'create'
      ? '新建项目'
      : dialog.kind === 'rename'
        ? '重命名项目'
        : dialog.kind === 'delete'
          ? '删除项目'
          : '';
  const deletionLines = dialog.kind === 'delete' ? formatProjectDeletionLines(dialog.summary) : [];
  const description =
    status === 'ready' && overviews.length > 0
      ? `共 ${overviews.length} 个项目，全部保存在本机。`
      : '围绕一个学习目标组织资料、学习目录、抽认卡与测验。';
  const hasTodayDue = Boolean(todayQueue && todayQueue.totalDue > 0);
  const todayDetail = (() => {
    if (!todayQueue) return '';
    if (todayQueue.totalDue > 0) {
      const counts: string[] = [];
      if (todayQueue.reviewCount > 0) counts.push(`待复习 ${todayQueue.reviewCount} 张`);
      if (todayQueue.newCount > 0) counts.push(`新卡片 ${todayQueue.newCount} 张`);
      counts.push(`来自 ${todayQueue.projectCount} 个项目`);
      return counts.join(' · ');
    }
    if (todayQueue.cardCount === 0) {
      return '项目里还没有抽认卡。创建牌组任务点并添加卡片后，到期的卡片会汇总到这里。';
    }
    if (todayQueue.nextDue) {
      const paused = todayQueue.pausedCount > 0
        ? `；另有 ${todayQueue.pausedCount} 张卡片已暂停`
        : '';
      return `下一次到期：${todayQueue.nextDue.projectTitle} · ${formatUpcomingDue(todayQueue.nextDue.at, todayQueue.now)}${paused}。`;
    }
    if (todayQueue.pausedCount > 0) {
      return `当前 ${todayQueue.pausedCount} 张卡片都处于暂停状态；恢复后会重新进入今日复习。`;
    }
    return '所有卡片都已安排下次复习，到期的卡片会出现在这里。';
  })();

  return (
    <>
      <header className="page-head projects-head">
        <div className="projects-head-copy">
          <h1 ref={headingRef} tabIndex={-1}>项目</h1>
          <p className="muted smaller">{description}</p>
        </div>
        {status === 'ready' && overviews.length > 0 && (
          <Button
            variant={hasTodayDue ? 'secondary' : 'primary'}
            icon={<PlusIcon width={20} height={20} />}
            onClick={(event) => openCreateDialog(event.currentTarget)}
          >
            新建项目
          </Button>
        )}
      </header>

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {restoreNotice}
      </div>

      {pageError && (
        <div className="ui-inline-error" role="alert">
          <span className="ui-inline-error-copy">
            <AlertCircleIcon width={18} height={18} />
            {pageError}
          </span>
          {failedDelete && (
            <Button
              variant="secondary"
              onClick={() => void openDeleteDialog(failedDelete, dialogTriggerRef.current)}
            >
              重试
            </Button>
          )}
        </div>
      )}

      {status === 'loading' && <LoadingState label="正在加载项目列表…" />}

      {status === 'error' && (
        <ErrorState
          title={loadError === BACKUP_RECOVERY_BLOCKED_MESSAGE ? '恢复尚未完成' : '无法加载项目列表'}
          message={loadError || '读取本地项目时出现问题。'}
          onRetry={() => {
            if (loadError === BACKUP_RECOVERY_BLOCKED_MESSAGE) window.location.reload();
            else void loadOverviews('initial');
          }}
          retryLabel={loadError === BACKUP_RECOVERY_BLOCKED_MESSAGE ? '重新加载页面' : '重试'}
        />
      )}

      {status === 'ready' && (
        <>
          {overviews.length > 0 && todayError && (
            <div className="ui-inline-error" role="alert">
              <span className="ui-inline-error-copy">
                <AlertCircleIcon width={18} height={18} />
                无法读取今日复习：{todayError}
              </span>
              <Button variant="secondary" onClick={() => void loadOverviews('refresh')}>
                重试今日复习
              </Button>
            </div>
          )}
          {overviews.length > 0 && !todayError && todayQueue && (
            <section
              className={`today-cue${hasTodayDue ? ' today-cue-active' : ' today-cue-clear'}`}
              aria-labelledby="today-cue-title"
              data-today-cue={hasTodayDue ? 'due' : 'clear'}
            >
              <span className="today-cue-icon" aria-hidden="true">
                {hasTodayDue
                  ? <CardsIcon width={28} height={28} />
                  : <CheckCircleIcon width={28} height={28} />}
              </span>
              <div className="today-cue-copy">
                <p className="today-cue-eyebrow">今日复习</p>
                <h2 id="today-cue-title">
                  {hasTodayDue
                    ? `有 ${todayQueue.totalDue} 张卡片等你复习`
                    : '今天没有到期卡片'}
                </h2>
                <p className="today-cue-detail">{todayDetail}</p>
                {hasTodayDue && (
                  <ul className="today-cue-projects" aria-label="到期卡片所属项目">
                    {todayQueue.projects.map((row) => (
                      <li key={row.projectId}>
                        <Badge>
                          {row.projectTitle}{' '}
                          <strong className="tabular">{row.dueCount}</strong> 张
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {hasTodayDue && (
                <div className="today-cue-action">
                  <Button
                    variant="primary"
                    icon={<ArrowRightIcon width={18} height={18} aria-hidden="true" />}
                    onClick={() => router.push('/today')}
                  >
                    开始今日复习
                  </Button>
                </div>
              )}
            </section>
          )}
          {loadError && (
            <div className="ui-inline-error" role="alert">
              <span className="ui-inline-error-copy">
                <AlertCircleIcon width={18} height={18} />
                {loadError}
              </span>
              <Button variant="secondary" onClick={() => void loadOverviews('initial')}>
                重试
              </Button>
            </div>
          )}
          {overviews.length > 0 && (
            <div className="insights-entry-row">
              <Link
                href="/search"
                prefetch={false}
                className="insights-entry search-entry"
                data-search-entry
                data-no-ripple
              >
                <span>查找学习内容</span>
                <ArrowRightIcon width={18} height={18} aria-hidden="true" />
              </Link>
              <Link
                href="/insights"
                prefetch={false}
                className="insights-entry"
                data-insights-entry
                data-no-ripple
              >
                <span>学习复盘 · 本周至今</span>
                <ArrowRightIcon width={18} height={18} aria-hidden="true" />
              </Link>
            </div>
          )}
          {overviews.length === 0 ? (
            <EmptyState
              title="暂无项目"
              description="从一个学习目标开始：新建项目后，你可以把资料、章节、抽认卡和测验放在一起。"
              action={
                <Button
                  variant="primary"
                  icon={<PlusIcon width={20} height={20} />}
                  onClick={(event) => openCreateDialog(event.currentTarget)}
                >
                  新建项目
                </Button>
              }
            />
          ) : (
            <div className="projects-grid" role="list" aria-label="项目列表">
              {overviews.map((overview) => (
                <ProjectCard
                  key={overview.project.id}
                  overview={overview}
                  onOpen={openProject}
                  onRename={openRenameDialog}
                  onDelete={(project, trigger) => void openDeleteDialog(project, trigger)}
                />
              ))}
            </div>
          )}
        </>
      )}

      <Dialog
        open={dialogOpen}
        title={dialogTitle}
        busy={busy}
        onRequestClose={closeDialog}
        onClosed={handleDialogClosed}
        returnFocusTo={dialogTriggerRef.current}
        onSubmit={(event) => void handleFormSubmit(event)}
        actions={
          dialog.kind !== 'closed' && (
            <>
              <Button variant="secondary" onClick={closeDialog} disabled={busy}>
                取消
              </Button>
              {dialog.kind === 'delete' ? (
                <Button
                  type="submit"
                  variant="danger"
                  busy={busy}
                  busyLabel="正在删除…"
                  disabled={!dialog.acknowledged || busy}
                >
                  确认删除
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  busy={busy}
                  busyLabel={dialog.kind === 'create' ? '正在创建…' : '正在保存…'}
                >
                  {dialog.kind === 'create' ? '创建' : '保存'}
                </Button>
              )}
            </>
          )
        }
      >
        {dialog.kind === 'create' || dialog.kind === 'rename' ? (
          <TextField
            ref={titleInputRef}
            id="project-title"
            name="title"
            label="项目名称"
            placeholder="例如：线性代数、英语精读"
            maxLength={MAX_PROJECT_TITLE_LENGTH}
            autoComplete="off"
            disabled={busy}
            value={dialog.title}
            error={dialog.error || undefined}
            onChange={(event) => {
              if (dialog.kind === 'create' || dialog.kind === 'rename') {
                setDialog({ ...dialog, title: event.target.value, error: '' });
              }
            }}
          />
        ) : dialog.kind === 'delete' ? (
          <div className="delete-confirm-body">
            <p>
              删除项目 <strong>{dialog.summary.project.title}</strong>{' '}
              后，以下内容会从本机永久移除，且无法恢复。
            </p>
            {deletionLines.length > 0 ? (
              <>
                <p className="delete-confirm-label">将同时删除：</p>
                <ul className="summary-list" aria-label="级联删除清单">
                  {deletionLines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted smaller">该项目暂无关联学习记录。</p>
            )}
            <label className="check ui-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={dialog.acknowledged}
                onChange={(event) =>
                  setDialog({ ...dialog, acknowledged: event.target.checked, error: '' })
                }
              />
              <span>我已知晓，删除后无法恢复</span>
            </label>
            {dialog.error && (
              <p className="ui-field-error" role="alert">
                {dialog.error}
              </p>
            )}
          </div>
        ) : null}
      </Dialog>

      <ToastRegion toast={toast} />
    </>
  );
}
