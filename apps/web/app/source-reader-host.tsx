'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  sourceKindLabel,
  type Annotation,
  type AnnotationInput,
  type ProjectRepository,
  type ReaderPreferencesStore,
  type SubtitleCue,
  type VideoPlaylistItem,
  type Workspace,
} from '@zhiyu/storage';
import type { ReaderPrefPatch } from './lib/reader-preferences';
import {
  applyReaderPrefPatch,
  resolveReaderStateForSource,
  resolveWebAppearance,
  subscribeReaderPreferences,
} from './lib/reader-preferences';
import { original } from './lib/materials';
import { getWebRepository } from './lib/storage';
import { Button } from './ui/button';
import { RefreshIcon } from './ui/icons';
import { usePresence } from './ui/use-presence';

type Source = Workspace['sources'][number];
type ReaderExcerpt = { text: string; locator: string };
type ReaderModule = typeof import('../../../reader/core.js');

type ReaderPayload = {
  reader: ReaderModule;
  file: File;
  repo: ProjectRepository;
  annotations: Annotation[];
  preferences: ReaderPreferencesStore;
};

function focusReaderSurface(root: HTMLElement, kind: string) {
  // reader/core adopts the host mount node itself as the .reading root.
  const reading = root.matches('.reading') ? root : root.querySelector<HTMLElement>('.reading');
  if (!reading) return;
  const current = document.activeElement;
  // Core panels, dialogs or the user may already have moved focus inside the reader.
  if (current instanceof Element && reading.contains(current)) return;
  if (kind === 'video') {
    const video = reading.querySelector<HTMLVideoElement>('video.reader-video');
    if (video) {
      try {
        video.focus({ preventScroll: true });
      } catch {
        // Fall through to the host-owned reading surface below.
      }
      if (document.activeElement === video) return;
    }
    const stage = reading.querySelector<HTMLElement>('.reader-stage');
    if (!stage) return;
    if (!stage.hasAttribute('tabindex')) stage.tabIndex = -1;
    try {
      stage.focus({ preventScroll: true });
    } catch {
      // Focus is best-effort when embedded views reject programmatic focus.
    }
    return;
  }
  reading.querySelector<HTMLElement>('.reader-stage')?.focus({ preventScroll: true });
}

const STEPS = ['准备阅读器', '读取本地资料', '读取阅读记录', '打开资料'] as const;
const STEP_LABELS: Record<(typeof STEPS)[number], string> = {
  准备阅读器: '正在准备阅读器组件',
  读取本地资料: '正在读取本地资料文件',
  读取阅读记录: '正在恢复标注与阅读偏好',
  打开资料: '正在打开资料内容',
};

function failureReason(cause: unknown, step: (typeof STEPS)[number]) {
  const name = cause instanceof DOMException ? cause.name : '';
  const message = cause instanceof Error ? cause.message.trim() : '';
  if (name === 'NotFoundError' || /not\s*found|不存在/i.test(message)) {
    return '找不到本地资料文件，可能已被移除或尚未完成导入。';
  }
  if (step === '读取本地资料') {
    return `无法读取本地文件${message ? `：${message}` : '，文件可能已损坏或暂时无法访问'}。`;
  }
  if (step === '读取阅读记录') {
    return `无法读取阅读记录${message ? `：${message}` : '，请稍后重试'}。`;
  }
  if (step === '准备阅读器') {
    return `阅读器组件未能载入${message ? `：${message}` : ''}。请检查连接后重试。`;
  }
  return `资料未能打开${message ? `：${message}` : ''}。`;
}

function MountedReader({
  payload,
  source,
  project,
  playlist,
  onClose,
  onFailure,
  onStarted,
  onOpenSource,
  onAssistantExcerpt,
  openAnnotationId,
}: {
  payload: ReaderPayload;
  source: Source;
  project: string;
  playlist?: VideoPlaylistItem[];
  openAnnotationId?: string;
  onClose: () => void;
  onFailure: (message: string) => void;
  onStarted: () => void;
  onOpenSource?: (id: string) => void;
  onAssistantExcerpt?: (source: Source, excerpt: ReaderExcerpt) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = mountRef.current;
    if (!root) return;
    let active = true;
    let disposed = false;
    let controller: ReturnType<ReaderModule['mount']> | undefined;
    let writes = Promise.resolve();
    let focusFrame: number | null = null;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      try {
        controller?.();
      } catch {
        // A loader can already be disposing after the same failure.
      }
      controller = undefined;
      root.replaceChildren();
    };
    const exit = () => {
      void writes.then(() => {
        if (active) onClose();
      });
    };
    const fail = (message: string) => {
      if (!active) return;
      dispose();
      onFailure(message);
    };
    const observer = new MutationObserver(() => {
      controller?.setAppearance(resolveWebAppearance());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-style', 'data-theme', 'data-motion'],
    });
    const stopPreferences = subscribeReaderPreferences((store) => {
      controller?.setPreferences(resolveReaderStateForSource(store, source.id));
    });
    const resolved = resolveReaderStateForSource(payload.preferences, source.id);
    controller = payload.reader.mount(root, payload.file, source, {
      annotations: payload.annotations,
      initialAnnotationId: openAnnotationId,
      preferences: resolved.preferences,
      customized: resolved.customized,
      pdfSettings: resolved.pdfSettings,
      ui: resolved.ui,
      appearance: resolveWebAppearance(),
      playlist,
      onOpenSource,
      onLoadError: fail,
      onAssistantExcerpt: onAssistantExcerpt
        ? (excerpt: ReaderExcerpt) => {
            void writes.then(() => {
              if (active) onAssistantExcerpt(source, excerpt);
            });
          }
        : undefined,
      onProgress: (page: number, percent: number, location?: { cfi: string; starts: number[]; titles?: string[] }) => {
        writes = writes
          .then(() => payload.repo.progress(project, source.id, page, percent, location))
          .catch(() => fail('阅读进度保存失败，请返回项目后重试。'));
      },
      onExit: exit,
      onSaveAnnotation: (input: AnnotationInput) => {
        const pending = writes.then(() =>
          payload.repo.saveAnnotation(project, { ...input, sourceId: source.id }),
        );
        writes = pending.then(() => undefined, () => undefined);
        return pending;
      },
      onDeleteAnnotation: (id: string) => {
        const pending = writes.then(() => payload.repo.deleteAnnotation(project, id));
        writes = pending.then(() => undefined, () => undefined);
        return pending;
      },
      onSubtitles: (cues: readonly SubtitleCue[]) => {
        const pending = writes.then(() => payload.repo.saveSourceSubtitles(project, source.id, cues));
        writes = pending.then(() => undefined, () => undefined);
        return pending;
      },
      onSavePreferences: (patch: ReaderPrefPatch) => {
        const pending = writes.then(async () => {
          const saved = await applyReaderPrefPatch(payload.repo, patch);
          return resolveReaderStateForSource(saved, source.id);
        });
        writes = pending.then(() => undefined, () => undefined);
        return pending;
      },
    });
    onStarted();
    // Loading dialog focus falls back to <body> when its modal closes. Deliver
    // initial focus once, after the reader's synchronous surface exists, without
    // overriding any focus that already entered the reader (panels/notes/user).
    focusFrame = requestAnimationFrame(() => {
      focusFrame = null;
      if (!active || disposed) return;
      focusReaderSurface(root, source.kind);
    });

    return () => {
      active = false;
      if (focusFrame !== null) cancelAnimationFrame(focusFrame);
      focusFrame = null;
      observer.disconnect();
      stopPreferences();
      dispose();
    };
  }, [payload, source, project, playlist, onClose, onFailure, onStarted, onOpenSource, onAssistantExcerpt, openAnnotationId]);

  return <div ref={mountRef} className="reader-host-mount" />;
}

export function SourceReaderHost({
  source,
  project,
  attempt,
  playlist,
  onClose,
  onRetry,
  onOpenSource,
  onAssistantExcerpt,
  onAnnounce,
  openAnnotationId,
  returnLabel = '返回项目',
}: {
  source: Source;
  project: string;
  attempt: number;
  playlist?: VideoPlaylistItem[];
  openAnnotationId?: string;
  onClose: () => void;
  onRetry: () => void;
  onOpenSource?: (id: string) => void;
  onAssistantExcerpt?: (source: Source, excerpt: ReaderExcerpt) => void;
  onAnnounce?: (message: string) => void;
  returnLabel?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [step, setStep] = useState<(typeof STEPS)[number]>('准备阅读器');
  const [error, setError] = useState('');
  const [payload, setPayload] = useState<ReaderPayload>();
  const missingAnnotationRef = useRef(false);
  const title = source.title.trim() || source.filename.trim() || '未命名资料';
  const { phase: presencePhase } = usePresence('modal', status !== 'ready');
  const announce = useCallback((message: string) => {
    onAnnounce?.(message);
  }, [onAnnounce]);

  const showFailure = useCallback((message: string) => {
    setError(message);
    setStatus('error');
    announce(`无法打开《${title}》：${message}`);
  }, [title, announce]);
  const started = useCallback(() => {
    announce(
      missingAnnotationRef.current
        ? '未找到这条摘录，已打开资料并回到上次阅读位置'
        : `已打开《${title}》`,
    );
  }, [title, announce]);

  useEffect(() => {
    let active = true;
    let currentStep: (typeof STEPS)[number] = '准备阅读器';
    setStatus('loading');
    setStep('准备阅读器');
    setError('');
    setPayload(undefined);
    missingAnnotationRef.current = false;
    announce(`正在打开《${title}》`);
    const updateStep = (next: (typeof STEPS)[number]) => {
      currentStep = next;
      if (active) setStep(next);
    };

    async function prepare() {
      const reader = await import('../../../reader/core.js');
      if (!active) return;
      updateStep('读取本地资料');
      const file = await original(source);
      if (!active) return;
      updateStep('读取阅读记录');
      const repo = await getWebRepository();
      const [annotations, preferences] = await Promise.all([
        repo.listAnnotations(project, source.id),
        repo.getReaderPreferences(),
      ]);
      if (!active) return;
      if (openAnnotationId && !annotations.some((item) => item.id === openAnnotationId)) {
        missingAnnotationRef.current = true;
        announce('未找到这条摘录，仍将打开资料并回到上次阅读位置');
      }
      updateStep('打开资料');
      setPayload({ reader, file, repo, annotations, preferences });
      setStatus('ready');
    }

    void prepare().catch((cause) => {
      if (active) showFailure(failureReason(cause, currentStep));
    });
    return () => {
      active = false;
    };
  }, [source.id, project, attempt, title, announce, showFailure, openAnnotationId]);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    node.dataset.phase = presencePhase;
    if (!node.open) {
      try {
        node.showModal();
      } catch {
        // The component can unmount between the presence change and this effect.
      }
    }
  }, [presencePhase]);

  const readerMounted = status === 'ready' && presencePhase === 'closed' && payload;

  return (
    <>
      {presencePhase !== 'closed' && (
        <dialog
          ref={dialogRef}
          className="reader-host-dialog"
          aria-labelledby="reader-host-title"
          aria-describedby={status === 'error' ? 'reader-host-error' : 'reader-host-status'}
          data-phase={presencePhase}
          onCancel={(event) => {
            event.preventDefault();
            if (status !== 'ready') onClose();
          }}
        >
          {status === 'error' ? (
            <section className="reader-host-card reader-host-error">
              <p className="reader-host-eyebrow">{sourceKindLabel(source.kind)} · 打开失败</p>
              <h2 id="reader-host-title">无法打开《{title}》</h2>
              <p id="reader-host-error" role="alert">
                {error || '资料读取失败，请稍后重试。'}
              </p>
              <div className="reader-host-actions">
                <Button variant="secondary" onClick={onClose}>
                  {returnLabel}
                </Button>
                <Button
                  variant="primary"
                  autoFocus
                  icon={<RefreshIcon width={18} height={18} aria-hidden="true" />}
                  onClick={onRetry}
                >
                  重试
                </Button>
              </div>
            </section>
          ) : (
            <section className="reader-host-card" aria-busy="true">
              <p className="reader-host-eyebrow">{sourceKindLabel(source.kind)} · 正在打开</p>
              <h2 id="reader-host-title">《{title}》</h2>
              <p id="reader-host-status" className="reader-host-status" role="status" aria-live="polite">
                {STEP_LABELS[step]}
              </p>
              <ol className="reader-host-steps" aria-label="打开进度">
                {STEPS.map((item) => (
                  <li
                    key={item}
                    data-state={
                      STEPS.indexOf(item) < STEPS.indexOf(step)
                        ? 'done'
                        : item === step
                          ? 'current'
                          : 'waiting'
                    }
                  >
                    {item}
                  </li>
                ))}
              </ol>
              <div className="reader-host-skeleton" aria-hidden="true">
                <span className="ui-skeleton reader-host-skeleton-cover" />
                <span className="ui-skeleton reader-host-skeleton-title" />
                <span className="ui-skeleton reader-host-skeleton-line" />
                <span className="ui-skeleton reader-host-skeleton-line short" />
              </div>
              <div className="reader-host-actions">
                <Button variant="text" onClick={onClose}>
                  {returnLabel}
                </Button>
              </div>
            </section>
          )}
        </dialog>
      )}
      {readerMounted && payload && (
        <MountedReader
          payload={payload}
          source={source}
          project={project}
          playlist={playlist}
          openAnnotationId={openAnnotationId}
          onClose={onClose}
          onFailure={showFailure}
          onStarted={started}
          onOpenSource={onOpenSource}
          onAssistantExcerpt={onAssistantExcerpt}
        />
      )}
    </>
  );
}
