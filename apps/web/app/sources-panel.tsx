'use client';

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  buildProjectSources,
  sourceCoverImageError,
  sourceDeletionSummary,
  type SourceCoverImageError,
  type ProjectSourceItem,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import { generate, save, thumbnail } from './lib/materials';
import { getWebRepository } from './lib/storage';
import { useSearchArrivalFocus, type SearchArrivalOutcome } from './lib/use-search-arrival-focus';
import { Badge } from './ui/primitives';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { RefreshIcon } from './ui/icons';
import { EmptyState } from './ui/states';

const ACCEPT = '.pdf,.epub,.azw,.azw3,.mobi,.mp4,.webm,.mov,.mkv,.avi,.m4v';

type Source = Workspace['sources'][number];
type ImportFailure = { file: File; message: string };
type ImportProgress = { total: number; completed: number; current: string };
type ImagePhase = 'loading' | 'ready' | SourceCoverImageError;

function failureMessage(cause: unknown) {
  return cause instanceof Error && cause.message.trim()
    ? cause.message.trim()
    : '导入失败，请检查文件后重试';
}

function CoverSkeleton({ item }: { item: ProjectSourceItem }) {
  return (
    <div className="source-cover-slot">
      <div
        className="source-cover source-cover-skeleton"
        data-kind={item.kind}
        role="img"
        aria-label={`${item.title}的${item.kindLabel}封面正在生成`}
      >
        <span className="ui-skeleton" aria-hidden="true" />
      </div>
    </div>
  );
}

function CoverPlaceholder({
  item,
  message,
  actionLabel,
  onRetry,
}: {
  item: ProjectSourceItem;
  message: string;
  actionLabel?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="source-cover-slot">
      <div className="source-cover source-cover-placeholder" data-kind={item.kind}>
        <span className="source-cover-initial" aria-hidden="true">
          {item.initial}
        </span>
        <span className="source-cover-kind" aria-hidden="true">
          {item.kindLabel}
        </span>
      </div>
      {message && (
        <div className="source-cover-feedback">
          <span role="status">{message}</span>
          {onRetry && actionLabel && (
            <Button
              variant="text"
              className="source-cover-retry"
              aria-label={`${actionLabel}《${item.title}》`}
              onClick={onRetry}
            >
              {actionLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ReadyCover({
  id,
  item,
  onRegenerate,
}: {
  id: string;
  item: ProjectSourceItem;
  onRegenerate: () => Promise<void>;
}) {
  const [phase, setPhase] = useState<ImagePhase>('loading');
  const [url, setUrl] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    setPhase('loading');
    setUrl('');
    void thumbnail(id)
      .then((value) => {
        if (!active) {
          URL.revokeObjectURL(value);
          return;
        }
        objectUrl = value;
        setUrl(value);
      })
      .catch(() => {
        if (active) setPhase('load-error');
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, attempt]);

  async function recoverCover() {
    if (recovering) return;
    setRecovering(true);
    setRecoveryError('');
    let regenerated = false;
    try {
      await onRegenerate();
      regenerated = true;
    } catch (cause) {
      if (mountedRef.current) {
        setRecoveryError(`重新生成封面失败：${failureMessage(cause)}`);
      }
    } finally {
      if (mountedRef.current) {
        setRecovering(false);
        if (regenerated) {
          setPhase('loading');
          setUrl('');
          setAttempt((value) => value + 1);
        }
      }
    }
  }

  if (recovering) {
    return <CoverSkeleton item={item} />;
  }
  if (phase === 'load-error' || phase === 'decode-error') {
    const recovery = sourceCoverImageError(phase);
    return (
      <CoverPlaceholder
        item={item}
        message={recoveryError || recovery.message}
        actionLabel={recovery.actionLabel}
        onRetry={() => void recoverCover()}
      />
    );
  }
  return (
    <div className="source-cover-slot">
      <div
        className="source-cover source-cover-ready"
        data-kind={item.kind}
        data-state={phase}
      >
        {phase === 'loading' && (
          <>
            <span className="ui-skeleton source-cover-image-skeleton" aria-hidden="true" />
            <span className="sr-only">正在载入《{item.title}》的封面</span>
          </>
        )}
        {url && (
          <img
            src={url}
            alt=""
            className="source-cover-image"
            onLoad={() => setPhase('ready')}
            onError={() => setPhase('decode-error')}
          />
        )}
      </div>
    </div>
  );
}

function SourceCover({
  source,
  item,
  onRetryGenerate,
  onRegenerate,
  retrying,
}: {
  source: Source;
  item: ProjectSourceItem;
  onRetryGenerate: () => void;
  onRegenerate: () => Promise<void>;
  retrying: boolean;
}) {
  if (retrying || item.coverState === 'pending') {
    return <CoverSkeleton item={item} />;
  }
  if (item.coverState === 'failed') {
    return (
      <CoverPlaceholder
        item={item}
        message="封面生成失败"
        actionLabel="重试生成"
        onRetry={onRetryGenerate}
      />
    );
  }
  if (item.coverState === 'ready') {
    return (
      <ReadyCover
        id={source.id}
        item={item}
        onRegenerate={onRegenerate}
      />
    );
  }
  return <CoverPlaceholder item={item} message="" />;
}

export function SourcesPanel({
  projectId,
  workspace,
  onWorkspaceChange,
  onRefresh,
  onOpenSource,
  onAnnounce,
  onToast,
  arrival = null,
  arrivalHit = null,
  onArrivalHandled,
}: {
  projectId: string;
  workspace: Workspace;
  onWorkspaceChange: (workspace: Workspace) => void;
  onRefresh: () => Promise<Workspace>;
  onOpenSource: (source: Source, trigger: HTMLElement) => void;
  onAnnounce: (message: string) => void;
  onToast: (message: string) => void;
  arrival?: SearchArrival | null;
  arrivalHit?: SearchArrival | null;
  onArrivalHandled?: (arrival: SearchArrival, outcome: SearchArrivalOutcome) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [importFailures, setImportFailures] = useState<ImportFailure[]>([]);
  const [refreshError, setRefreshError] = useState('');
  const [retryingCoverId, setRetryingCoverId] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteAcknowledged, setDeleteAcknowledged] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteSucceeded, setDeleteSucceeded] = useState(false);
  const deleteBusyRef = useRef(false);
  const model = buildProjectSources(workspace);
  const sources = new Map(workspace.sources.map((source) => [source.id, source]));
  const arrivalScope = arrival?.kind === 'source' ? arrival : null;
  useSearchArrivalFocus({
    arrival: arrivalScope,
    ready: true,
    missing: Boolean(
      arrivalScope && !workspace.sources.some((source) => source.id === arrivalScope.id),
    ),
    selector: (target) => `article[data-source-id="${CSS.escape(target.id)}"]`,
    onHandled: (target, outcome) => onArrivalHandled?.(target, outcome),
  });
  const deleteSummary = deleteTargetId
    ? sourceDeletionSummary(workspace, deleteTargetId)
    : null;

  function chooseFiles() {
    if (busyRef.current) return;
    inputRef.current?.click();
  }

  async function runImport(files: File[]) {
    if (busyRef.current || files.length === 0) return;
    busyRef.current = true;
    setBusy(true);
    setImportFailures([]);
    setRefreshError('');
    setProgress({ total: files.length, completed: 0, current: files[0].name });
    const failures: ImportFailure[] = [];
    let imported = 0;
    try {
      const repo = await getWebRepository();
      for (const [index, file] of files.entries()) {
        setProgress({ total: files.length, completed: index, current: file.name });
        try {
          await repo.importSource(projectId, (key) => save(key, file));
          imported += 1;
        } catch (cause) {
          failures.push({ file, message: failureMessage(cause) });
        }
        setProgress({
          total: files.length,
          completed: index + 1,
          current: files[index + 1]?.name ?? file.name,
        });
      }
      setImportFailures(failures);
      if (imported > 0) {
        try {
          await onRefresh();
          const message = `已导入 ${imported} 份资料`;
          onToast(message);
          onAnnounce(message);
        } catch (cause) {
          setRefreshError(
            `已写入 ${imported} 份资料，但刷新资料列表失败：${failureMessage(cause)}。请重试刷新。`,
          );
        }
      }
    } catch (cause) {
      const message = failureMessage(cause);
      setImportFailures(files.map((file) => ({ file, message })));
    } finally {
      setProgress(null);
      busyRef.current = false;
      setBusy(false);
    }
  }

  function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    void runImport(files);
  }

  async function retryRefresh() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setRefreshError('');
    try {
      await onRefresh();
      onToast('资料列表已刷新');
    } catch (cause) {
      setRefreshError(`刷新资料列表失败：${failureMessage(cause)}`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function retryCover(source: Source) {
    if (retryingCoverId) return;
    setRetryingCoverId(source.id);
    setRefreshError('');
    try {
      await regenerateCover(source);
    } catch (cause) {
      setRefreshError(`封面重试失败：${failureMessage(cause)}`);
      setRetryingCoverId('');
      return;
    }
    setRetryingCoverId('');
  }

  async function regenerateCover(source: Source) {
    const repo = await getWebRepository();
    await generate(repo, projectId, source);
    try {
      await onRefresh();
    } catch (cause) {
      throw new Error(`封面已重新生成，但刷新资料列表失败：${failureMessage(cause)}`);
    }
  }

  function openDelete(source: Source) {
    setDeleteTargetId(source.id);
    setDeleteAcknowledged(false);
    setDeleteError('');
    setDeleteSucceeded(false);
    setDeleteOpen(true);
  }

  function closeDelete() {
    if (deleteBusyRef.current) return;
    setDeleteOpen(false);
  }

  async function confirmDelete() {
    if (deleteBusyRef.current || !deleteAcknowledged || !deleteSummary) return;
    deleteBusyRef.current = true;
    setDeleteBusy(true);
    setDeleteError('');
    const targetId = deleteSummary.id;
    const targetTitle = deleteSummary.title;
    try {
      const repo = await getWebRepository();
      await repo.removeSource(projectId, targetId);
      const remaining = {
        ...workspace,
        sources: workspace.sources.filter((source) => source.id !== targetId),
        tasks: workspace.tasks.filter((task) => task.source_id !== targetId),
      };
      onWorkspaceChange(remaining);
      setDeleteSucceeded(true);
      onToast(`已移除《${targetTitle}》`);
      onAnnounce(`已移除资料《${targetTitle}》，资料列表已更新`);
      setDeleteOpen(false);
      try {
        await onRefresh();
      } catch (cause) {
        setRefreshError(
          `资料已移除，但刷新资料列表失败：${failureMessage(cause)}。列表已先移除该资料，请重试刷新。`,
        );
      }
    } catch (cause) {
      setDeleteError(failureMessage(cause));
      onAnnounce(`移除《${targetTitle}》失败：${failureMessage(cause)}`);
    } finally {
      deleteBusyRef.current = false;
      setDeleteBusy(false);
    }
  }

  return (
    <section className="sources-panel" aria-labelledby="sources-page-title">
      <header className="sources-heading">
        <div>
          <p className="sources-eyebrow">项目资料</p>
          <h2 id="sources-page-title" tabIndex={-1}>
            资料清单
          </h2>
          <p>阅读、播放和管理这个项目中的全部学习资料。</p>
        </div>
        <Button
          variant="primary"
          busy={busy}
          busyLabel="正在处理资料…"
          onClick={chooseFiles}
        >
          导入资料
        </Button>
        <input
          ref={inputRef}
          id="source-import-input"
          className="sr-only"
          type="file"
          multiple
          accept={ACCEPT}
          aria-label="选择要导入的资料"
          tabIndex={-1}
          disabled={busy}
          onChange={handleFiles}
        />
      </header>

      {progress && (
        <div className="source-import-progress" role="status" aria-live="polite" aria-busy="true">
          <div>
            <strong>
              {progress.completed >= progress.total
                ? '导入完成，正在更新资料列表'
                : `正在导入 ${progress.completed + 1} / ${progress.total}`}
            </strong>
            <span>{progress.current}</span>
          </div>
          <div
            className="source-import-track"
            role="progressbar"
            aria-label="资料导入进度"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.completed}
            aria-valuetext={`已处理 ${progress.completed} / ${progress.total} 份资料`}
          >
            <span style={{ width: `${(progress.completed / progress.total) * 100}%` }} />
          </div>
        </div>
      )}

      {importFailures.length > 0 && (
        <div className="source-import-error ui-inline-error" role="alert">
          <div>
            <strong>
              {importFailures.length} 份资料未导入，已有资料保持不变。
            </strong>
            <ul>
              {importFailures.map((failure, index) => (
                <li key={`${failure.file.name}-${failure.file.size}-${failure.file.lastModified}-${index}`}>
                  {failure.file.name}：{failure.message}
                </li>
              ))}
            </ul>
          </div>
          <Button
            variant="secondary"
            disabled={busy}
            icon={<RefreshIcon width={18} height={18} aria-hidden="true" />}
            onClick={() => void runImport(importFailures.map((failure) => failure.file))}
          >
            重试失败项
          </Button>
        </div>
      )}

      {refreshError && (
        <div className="ui-inline-error" role="alert">
          <span>{refreshError}</span>
          <Button variant="secondary" disabled={busy} onClick={() => void retryRefresh()}>
            重试刷新
          </Button>
        </div>
      )}

      {model.empty ? (
        <EmptyState
          title="还没有学习资料"
          description="导入第一份资料，开始阅读、播放并建立学习目录。支持 PDF、EPUB、MOBI、AZW/AZW3 和常见视频。"
          action={
            <Button variant="secondary" disabled={busy} onClick={chooseFiles}>
              导入第一份资料
            </Button>
          }
        />
      ) : (
        <div className="sources-list" aria-label="项目资料">
          {model.items.map((item) => {
            const source = sources.get(item.id);
            if (!source) return null;
            return (
              <article
                className="source-row"
                key={item.id}
                data-source-id={item.id}
                data-search-arrival={
                  arrivalHit?.kind === 'source' && arrivalHit.id === item.id ? 'true' : undefined
                }
                tabIndex={-1}
              >
                <SourceCover
                  source={source}
                  item={item}
                  retrying={retryingCoverId === item.id}
                  onRetryGenerate={() => void retryCover(source)}
                  onRegenerate={() => regenerateCover(source)}
                />
                <div className="source-copy">
                  <div className="source-title-line">
                    <h3>
                      <button
                        type="button"
                        className="source-title-button"
                        data-focus-key={`source-title-${item.id}`}
                        aria-label={`打开《${item.title}》`}
                        onClick={(event) => onOpenSource(source, event.currentTarget)}
                      >
                        {item.title}
                      </button>
                    </h3>
                    <Badge>{item.kindLabel}</Badge>
                  </div>
                  <p className="source-meta">{item.metaLabel}</p>
                  <div
                    className="source-progress"
                    role="progressbar"
                    aria-label={`《${item.title}》学习进度`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={item.progressPercent}
                    aria-valuetext={item.progressLabel}
                  >
                    <span className="source-progress-track" aria-hidden="true">
                      <span style={{ width: `${item.progressPercent}%` }} />
                    </span>
                    <span className="source-progress-label">{item.progressLabel}</span>
                  </div>
                  {item.taskPointTitles.length > 0 && (
                    <p className="source-refs">
                      关联 {item.taskPointTitles.length} 个任务点
                    </p>
                  )}
                  {item.coverState === 'deleting' && (
                    <p className="source-delete-warning" role="status">
                      上次移除未完成，本地文件可能仍占用，请重试移除。
                    </p>
                  )}
                </div>
                <div className="source-actions">
                  <Button
                    variant="secondary"
                    data-focus-key={`source-open-${item.id}`}
                    aria-label={`${item.openLabel}《${item.title}》`}
                    onClick={(event) => onOpenSource(source, event.currentTarget)}
                  >
                    {item.openLabel}
                  </Button>
                  <Button
                    variant={item.coverState === 'deleting' ? 'dangerText' : 'text'}
                    aria-label={`${item.coverState === 'deleting' ? '重试移除' : '移除'}《${item.title}》`}
                    onClick={() => openDelete(source)}
                  >
                    {item.coverState === 'deleting' ? '重试移除' : '移除'}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog
        open={deleteOpen}
        title="移除资料"
        busy={deleteBusy}
        onRequestClose={closeDelete}
        onClosed={() => {
          if (deleteSucceeded) {
            requestAnimationFrame(() => {
              const heading = document.getElementById('sources-page-title');
              heading?.focus();
            });
          }
          setDeleteTargetId('');
          setDeleteAcknowledged(false);
          setDeleteError('');
          setDeleteSucceeded(false);
        }}
        describedBy="source-remove-description"
        onSubmit={(event) => {
          event.preventDefault();
          void confirmDelete();
        }}
        actions={
          <>
            <Button variant="secondary" disabled={deleteBusy} onClick={closeDelete}>
              取消
            </Button>
            <Button
              type="submit"
              variant="danger"
              busy={deleteBusy}
              busyLabel="正在移除…"
              disabled={!deleteAcknowledged}
            >
              确认移除
            </Button>
          </>
        }
      >
        {deleteSummary && (
          <div className="source-delete-confirm">
            <p id="source-remove-description">
              移除《{deleteSummary.title}》后，将执行以下操作：
            </p>
            <p>{deleteSummary.lines[0]}</p>
            {deleteSummary.taskPointTitles.length > 0 ? (
              <>
                <p>以下 {deleteSummary.taskPointTitles.length} 个任务点会一并移除：</p>
                <ul aria-label="受影响的任务点">
                  {deleteSummary.taskPointTitles.map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p>没有关联任务点会被移除。</p>
            )}
            <p>{deleteSummary.lines[2]}</p>
            <label className="check ui-check">
              <input
                type="checkbox"
                disabled={deleteBusy}
                checked={deleteAcknowledged}
                onChange={(event) => {
                  setDeleteAcknowledged(event.target.checked);
                  setDeleteError('');
                }}
              />
              <span>我已了解，移除后无法恢复</span>
            </label>
            {deleteError && (
              <p className="ui-field-error" role="alert">
                移除失败：{deleteError}。资料仍然保留，可以直接重试。
              </p>
            )}
          </div>
        )}
      </Dialog>
    </section>
  );
}
