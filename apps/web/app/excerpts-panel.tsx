'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  buildProjectExcerpts,
  excerptCardDraft,
  filterProjectExcerpts,
  MAX_CARD_BASIS_LENGTH,
  MAX_CARD_TEXT_LENGTH,
  validateExcerptCardDraft,
  type ExcerptCardDraft,
  type ExcerptKindFilter,
  type ProjectAnnotationRecord,
  type ProjectExcerpt,
  type ProjectRepository,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import { getWebRepository } from './lib/storage';
import { useSearchArrivalFocus, type SearchArrivalOutcome } from './lib/use-search-arrival-focus';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { SelectField, TextAreaField, TextField } from './ui/field';
import { Badge, Card as SurfaceCard } from './ui/primitives';
import { EmptyState, ErrorState, LoadingState } from './ui/states';

type Commit = <T>(
  action: (repo: ProjectRepository) => Promise<T>,
  refresh?: 'wait' | 'background',
) => Promise<T>;

type Source = Workspace['sources'][number];
type ConvertField = 'deck' | 'front' | 'back' | 'basis';
type FieldErrors = Partial<Record<ConvertField, string>>;

const NOTE_PREVIEW_LENGTH = 240;
const KIND_FILTERS: readonly { value: ExcerptKindFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'highlight', label: '仅高亮' },
  { value: 'note', label: '带笔记' },
];

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message.trim() ? cause.message.trim() : fallback;
}

function isoTime(timestamp: number) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function noteDisplay(note: string) {
  const characters = Array.from(note);
  if (characters.length <= NOTE_PREVIEW_LENGTH) {
    return { collapsible: false, collapsed: note, full: note };
  }
  return {
    collapsible: true,
    collapsed: `${characters.slice(0, NOTE_PREVIEW_LENGTH).join('').trimEnd()}…`,
    full: note,
  };
}

export function ExcerptsSection({
  projectId,
  data,
  commit,
  onOpenSources,
  onOpenSource,
  onViewCards,
  onCreateDeck,
  onToast,
  onAnnounce,
  reloadTick = 0,
  readerReturn = null,
  onReaderReturnHandled,
  arrival = null,
  arrivalHit = null,
  onArrivalHandled,
}: {
  projectId: string;
  data: Workspace;
  commit: Commit;
  onOpenSources: () => void;
  onOpenSource: (source: Source, trigger: HTMLElement, annotationId: string) => void;
  onViewCards: (cardId: string) => void;
  onCreateDeck: () => void;
  onToast: (message: string) => void;
  onAnnounce: (message: string) => void;
  /** Reader 关闭即递增，即使 Workspace 刷新失败也必须重读本页摘录。 */
  reloadTick?: number;
  /** 回到摘录本后的行内焦点目标；列表层等本次重读落定再恢复，避免聚焦即将被移除的旧行。 */
  readerReturn?: { focusKey?: string; scrollY: number } | null;
  onReaderReturnHandled?: () => void;
  arrival?: SearchArrival | null;
  arrivalHit?: SearchArrival | null;
  onArrivalHandled?: (arrival: SearchArrival, outcome: SearchArrivalOutcome) => void;
}) {
  const idPrefix = useId();
  const [records, setRecords] = useState<ProjectAnnotationRecord[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const mountedRef = useRef(false);
  const requestRef = useRef(0);
  const inFlightRef = useRef(0);
  const lastLoadFailedRef = useRef(false);
  const handledReaderReturnRef = useRef<{ focusKey?: string; scrollY: number } | null>(null);
  const onReaderReturnHandledRef = useRef(onReaderReturnHandled);
  onReaderReturnHandledRef.current = onReaderReturnHandled;
  const previousDataRef = useRef<Workspace>(data);
  const previousReloadTickRef = useRef(reloadTick);

  const [query, setQuery] = useState('');
  const [sourceId, setSourceId] = useState('all');
  const [kind, setKind] = useState<ExcerptKindFilter>('all');
  const [expandedNotes, setExpandedNotes] = useState<ReadonlySet<string>>(() => new Set());
  const [status, setStatus] = useState('');
  const [notice, setNotice] = useState('');
  const [linkedFocusId, setLinkedFocusId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [convertTarget, setConvertTarget] = useState<ProjectExcerpt | null>(null);
  const [convertOpen, setConvertOpen] = useState(false);
  const convertOpenRef = useRef(false);
  const [deckId, setDeckId] = useState('');
  const [draft, setDraft] = useState<ExcerptCardDraft>({ front: '', back: '', basis: '' });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [converting, setConverting] = useState(false);
  const convertingRef = useRef(false);
  const successFocusRef = useRef<string | null>(null);
  const createDeckAfterCloseRef = useRef(false);
  const deckRef = useRef<HTMLSelectElement>(null);
  const frontRef = useRef<HTMLTextAreaElement>(null);
  const backRef = useRef<HTMLTextAreaElement>(null);
  const basisRef = useRef<HTMLInputElement>(null);

  const loadAnnotations = useCallback(
    async (initial: boolean) => {
      const request = ++requestRef.current;
      inFlightRef.current = request;
      if (initial) {
        setLoading(true);
        setRecords(null);
      } else {
        setRefreshing(true);
      }
      setLoadError('');
      try {
        const repo = await getWebRepository();
        const next = await repo.listProjectAnnotations(projectId);
        if (!mountedRef.current || request !== requestRef.current) return;
        inFlightRef.current = 0;
        lastLoadFailedRef.current = false;
        setRecords(next);
        setLoading(false);
        setRefreshing(false);
        setLoadError('');
      } catch (cause) {
        if (!mountedRef.current || request !== requestRef.current) return;
        inFlightRef.current = 0;
        lastLoadFailedRef.current = true;
        setLoadError(errorMessage(cause, '读取摘录时出现问题'));
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    void loadAnnotations(true);
  }, [loadAnnotations]);

  // Reader closes and successful writes produce a new workspace object. Reload
  // the project annotation view on every such refresh, retaining the old list
  // until the new response wins.
  useEffect(() => {
    const dataChanged = previousDataRef.current !== data;
    const reloadRequested = previousReloadTickRef.current !== reloadTick;
    if (!dataChanged && !reloadRequested) return;
    previousDataRef.current = data;
    previousReloadTickRef.current = reloadTick;
    void loadAnnotations(false);
  }, [data, reloadTick, loadAnnotations]);

  // 「回到原文」关闭后由列表层等待最近一次重读落定，再决定聚焦原「回到原文」还是落标题。
  // 不能只看 Workspace data：刷新失败时 data 可能保持旧引用，但摘录仍必须重读并显示错误。
  useEffect(() => {
    const request = readerReturn;
    if (!request || handledReaderReturnRef.current === request) return;
    let cancelled = false;
    let frame = 0;
    const attempt = () => {
      if (cancelled) return;
      if (inFlightRef.current !== 0) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      // 让最新 records/loadError 先提交到 DOM，再验证目标是否仍然存在。
      frame = requestAnimationFrame(() => {
        if (cancelled) return;
        if (inFlightRef.current !== 0) {
          frame = requestAnimationFrame(attempt);
          return;
        }
        handledReaderReturnRef.current = request;
        if (lastLoadFailedRef.current) {
          setLoadError((current) => current || '刷新摘录失败');
          const fallback =
            document.getElementById('excerpts-page-title') ??
            document.getElementById('workspace-page-title');
          fallback?.focus({ preventScroll: true });
          onAnnounce('已返回摘录本，但刷新摘录失败，请重试读取摘录');
          onReaderReturnHandledRef.current?.();
          return;
        }
        window.scrollTo(0, Math.max(0, request.scrollY));
        const target = request.focusKey
          ? Array.from(
              document.querySelectorAll<HTMLElement>(
                `[data-focus-key="${CSS.escape(request.focusKey)}"]`,
              ),
            ).find((element) => element.getClientRects().length > 0)
          : null;
        if (target) {
          target.focus({ preventScroll: true });
          onAnnounce('已返回摘录本');
        } else {
          const fallback =
            document.getElementById('excerpts-page-title') ??
            document.getElementById('workspace-page-title');
          fallback?.focus({ preventScroll: true });
          onAnnounce('原来的摘录已不存在，已返回摘录本');
        }
        onReaderReturnHandledRef.current?.();
      });
    };
    frame = requestAnimationFrame(attempt);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [readerReturn, onAnnounce]);

  const model = useMemo(
    () => (records ? buildProjectExcerpts(records, Date.now()) : null),
    [records],
  );
  const effectiveSourceId =
    model && sourceId !== 'all' && !model.sources.some((source) => source.sourceId === sourceId)
      ? 'all'
      : sourceId;

  useEffect(() => {
    if (!model || sourceId === 'all') return;
    if (!model.sources.some((source) => source.sourceId === sourceId)) setSourceId('all');
  }, [model, sourceId]);

  const filteredItems = useMemo(
    () =>
      model
        ? filterProjectExcerpts(model.items, {
            query,
            sourceId: effectiveSourceId,
            kind,
          })
        : [],
    [effectiveSourceId, kind, model, query],
  );
  const hasFilters =
    query.length > 0 || kind !== 'all' || effectiveSourceId !== 'all';
  const arrivalScope = arrival?.kind === 'excerpt' ? arrival : null;
  const arrivalReady =
    Boolean(model) && !loading && !refreshing && !loadError;
  useSearchArrivalFocus({
    arrival: arrivalScope,
    ready: arrivalReady,
    missing: Boolean(
      arrivalReady &&
        arrivalScope &&
        model &&
        !model.items.some((item) => item.id === arrivalScope.id),
    ),
    prepare: () => {
      // 目标可能被当前搜索/来源/类型筛选隐藏；抵达是显式意图，清掉筛选但不再抢搜索框焦点。
      setQuery('');
      setSourceId('all');
      setKind('all');
      setNotice('');
    },
    selector: (target) => `li[data-excerpt-id="${CSS.escape(target.id)}"]`,
    onHandled: (target, outcome) => onArrivalHandled?.(target, outcome),
  });

  function clearFilters() {
    setQuery('');
    setSourceId('all');
    setKind('all');
    setNotice('');
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  function toggleNote(annotationId: string) {
    setExpandedNotes((current) => {
      const next = new Set(current);
      if (next.has(annotationId)) next.delete(annotationId);
      else next.add(annotationId);
      return next;
    });
  }

  function openSource(item: ProjectExcerpt, trigger: HTMLElement) {
    const source = data.sources.find((candidate) => candidate.id === item.sourceId);
    if (!source) {
      const message = `找不到资料《${item.sourceTitle}》，无法回到原文。`;
      setNotice(message);
      onAnnounce(message);
      return;
    }
    setNotice('');
    onOpenSource(source, trigger, item.id);
  }

  function openConvert(item: ProjectExcerpt) {
    setConvertTarget(item);
    setDraft(excerptCardDraft(item));
    setDeckId(data.decks.length === 1 ? data.decks[0].id : '');
    setFieldErrors({});
    setSubmitError('');
    setStatus('');
    setNotice('');
    successFocusRef.current = null;
    createDeckAfterCloseRef.current = false;
    convertOpenRef.current = true;
    setConvertOpen(true);
  }

  function closeConvert() {
    if (convertingRef.current) return;
    convertOpenRef.current = false;
    setConvertOpen(false);
  }

  function requestCreateDeck() {
    if (convertingRef.current) return;
    createDeckAfterCloseRef.current = true;
    convertOpenRef.current = false;
    setConvertOpen(false);
  }

  function finishConvertDialog() {
    if (convertOpenRef.current) return;
    const shouldFocusLinked = successFocusRef.current;
    const shouldCreateDeck = createDeckAfterCloseRef.current;
    successFocusRef.current = null;
    createDeckAfterCloseRef.current = false;
    setConvertTarget(null);
    setDeckId('');
    setDraft({ front: '', back: '', basis: '' });
    setFieldErrors({});
    setSubmitError('');
    if (shouldFocusLinked) setLinkedFocusId(shouldFocusLinked);
    if (shouldCreateDeck) onCreateDeck();
  }

  function clearFieldError(field: ConvertField) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setSubmitError('');
  }

  async function submitConvert(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const target = convertTarget;
    if (!target || convertingRef.current) return;
    if (data.decks.length === 0) return;

    const nextErrors: FieldErrors = {};
    if (!deckId || !data.decks.some((deck) => deck.id === deckId)) {
      nextErrors.deck = '请选择目标牌组';
    }
    const checked = validateExcerptCardDraft(draft, target.quote);
    if (!checked.ok) nextErrors[checked.field] = checked.error;
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setSubmitError('');
      requestAnimationFrame(() => {
        if (nextErrors.deck) deckRef.current?.focus();
        else if (nextErrors.front) frontRef.current?.focus();
        else if (nextErrors.back) backRef.current?.focus();
        else if (nextErrors.basis) basisRef.current?.focus();
      });
      return;
    }
    if (!checked.ok) return;

    const chosenDeckId = deckId;
    const values = checked.values;
    convertingRef.current = true;
    setConverting(true);
    setSubmitError('');
    try {
      const result = await commit(
        (repo) =>
          repo.createCardFromAnnotation(projectId, {
            annotationId: target.id,
            deckId: chosenDeckId,
            front: values.front,
            back: values.back,
            basis: values.basis,
          }),
        'wait',
      );
      if (!mountedRef.current) return;
      if (result.created) {
        const deckTitle =
          data.decks.find((deck) => deck.id === result.card.deckId)?.title ??
          data.decks.find((deck) => deck.id === chosenDeckId)?.title ??
          '牌组';
        const message = `已加入牌组「${deckTitle}」`;
        setStatus(message);
        setNotice('');
        onToast(message);
        successFocusRef.current = target.id;
        convertOpenRef.current = false;
        setConvertOpen(false);
        void loadAnnotations(false);
        return;
      }
      setSubmitError(
        result.reason === 'already-converted'
          ? '这条摘录已转为卡片，无需重复创建；请关闭后查看关联卡片。'
          : '该牌组已有相同正反面，请修改题面或换牌组。',
      );
      requestAnimationFrame(() => frontRef.current?.focus());
    } catch (cause) {
      if (!mountedRef.current) return;
      setSubmitError(errorMessage(cause, '加入卡片失败，请稍后重试'));
    } finally {
      convertingRef.current = false;
      if (mountedRef.current) setConverting(false);
    }
  }

  // A successful conversion closes the dialog and then prefers the row's new
  //「查看卡片」button. Wait for a pending refresh if the list has not caught
  // up yet; if it cannot, fall back to the page heading without blocking.
  useEffect(() => {
    if (!linkedFocusId) return;
    let cancelled = false;
    let frame = 0;
    let attempts = 0;
    const tryFocus = () => {
      if (cancelled) return;
      const target = Array.from(
        document.querySelectorAll<HTMLElement>(
          `[data-focus-key="excerpt:view:${CSS.escape(linkedFocusId)}"]`,
        ),
      ).find((element) => element.getClientRects().length > 0);
      if (target) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        target.focus({ preventScroll: true });
        setLinkedFocusId(null);
        return;
      }
      if (loading || refreshing) return;
      if (attempts < 2) {
        attempts += 1;
        frame = requestAnimationFrame(tryFocus);
        return;
      }
      const fallback =
        document.getElementById('excerpts-page-title') ??
        document.getElementById('workspace-route-heading') ??
        document.getElementById('workspace-page-title');
      fallback?.focus({ preventScroll: true });
      onAnnounce('卡片已加入，但列表尚未刷新，请重试读取摘录');
      setLinkedFocusId(null);
    };
    frame = requestAnimationFrame(tryFocus);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [linkedFocusId, loading, refreshing, loadError, model, onAnnounce]);

  const noDecks = data.decks.length === 0;
  const convertNote = convertTarget?.note.trim() ?? '';

  return (
    <section className="excerpts-panel" aria-labelledby="excerpts-page-title">
      <header className="workspace-page-heading excerpts-heading">
        <p className="excerpts-eyebrow">摘录本</p>
        <h2 id="excerpts-page-title" tabIndex={-1}>
          回看读过的重点，把理解留下来
        </h2>
        <p>
          {model
            ? `共 ${model.total} 条摘录，来自 ${model.sourceCount} 份资料；${model.linkedCount} 条已转为卡片，${model.unlinkedCount} 条待整理。`
            : '阅读时留下的高亮与笔记按最近修改汇集在这里。可以回到原文，也可以把值得记住的内容改写成抽认卡。'}
        </p>
      </header>

      {!model && loading && <LoadingState label="正在读取摘录…" cards={2} />}

      {!model && !loading && loadError && (
        <ErrorState
          title="无法读取摘录"
          message={`${loadError}。请检查本地存储后重试。`}
          onRetry={() => void loadAnnotations(true)}
        />
      )}

      {model && (
        <>
          <dl className="excerpts-summary" aria-label="摘录摘要">
            <div>
              <dt>摘录总数</dt>
              <dd>
                <strong className="tabular">{model.total}</strong> 条
              </dd>
            </div>
            <div>
              <dt>来源资料</dt>
              <dd>
                <strong className="tabular">{model.sourceCount}</strong> 份
              </dd>
            </div>
            <div>
              <dt>已转为卡片</dt>
              <dd>
                <strong className="tabular">{model.linkedCount}</strong> 条
                <span className="excerpts-summary-note">待转 {model.unlinkedCount} 条</span>
              </dd>
            </div>
            <div>
              <dt>类型分布</dt>
              <dd>
                高亮 {model.highlightCount} · 笔记 {model.noteCount}
              </dd>
            </div>
          </dl>

          {model && loadError && (
            <div className="excerpts-refresh-error">
              <p role="alert">
                刷新摘录失败：{loadError}。已保留上次读取的内容。
              </p>
              <Button
                variant="secondary"
                busy={refreshing}
                busyLabel="正在重试…"
                onClick={() => void loadAnnotations(false)}
              >
                重试
              </Button>
            </div>
          )}

          {notice && (
            <p className="excerpts-notice" role="alert">
              {notice}
            </p>
          )}
          {status && (
            <p className="excerpts-status">
              {status}
            </p>
          )}

          {model.total === 0 ? (
            <EmptyState
              title="摘录本还是空的"
              description="打开或导入 PDF、电子书，在阅读时添加高亮或笔记。它们会按最近修改汇集在这里，之后可以回看原文并转成抽认卡。"
              action={
                <Button variant="primary" onClick={onOpenSources}>
                  去资料页阅读或导入
                </Button>
              }
            />
          ) : (
            <>
              <div className="excerpts-toolbar">
                <div className="excerpts-toolbar-fields">
                  <TextField
                    ref={searchRef}
                    id="excerpts-search"
                    label="搜索摘录"
                    placeholder="搜索引文、笔记、章节或资料名"
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setNotice('');
                    }}
                  />
                  <SelectField
                    id="excerpts-source-filter"
                    label="来源资料"
                    value={effectiveSourceId}
                    onChange={(event) => {
                      setSourceId(event.target.value || 'all');
                      setNotice('');
                    }}
                  >
                    <option value="all">全部资料</option>
                    {model.sources.map((source) => (
                      <option key={source.sourceId} value={source.sourceId}>
                        {source.title}（{source.count} 条）
                      </option>
                    ))}
                  </SelectField>
                </div>
                <div className="excerpts-filter-row">
                  <div className="excerpts-kinds" role="group" aria-label="按摘录类型筛选">
                    {KIND_FILTERS.map((option) => (
                      <Button
                        key={option.value}
                        variant="secondary"
                        className="excerpts-chip"
                        aria-pressed={kind === option.value}
                        data-kind-filter={option.value}
                        onClick={() => {
                          setKind(option.value);
                          setNotice('');
                        }}
                      >
                        {option.label}
                      </Button>
                    ))}
                  </div>
                  {hasFilters && filteredItems.length > 0 && (
                    <Button variant="text" onClick={clearFilters}>
                      清除搜索和筛选
                    </Button>
                  )}
                </div>
                <p
                  className="excerpts-result-count"
                  role="status"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {hasFilters
                    ? `找到 ${filteredItems.length} 条摘录（共 ${model.total} 条）`
                    : `按最近修改显示全部 ${model.total} 条摘录`}
                </p>
              </div>

              {filteredItems.length === 0 ? (
                <EmptyState
                  title="没有符合条件的摘录"
                  description="换一个关键词、来源或类型，或者清除当前的搜索和筛选条件。"
                  action={
                    <Button variant="secondary" onClick={clearFilters}>
                      清除搜索和筛选
                    </Button>
                  }
                />
              ) : (
                <ul className="excerpts-list" aria-label="项目摘录列表">
                  {filteredItems.map((item, index) => {
                    const note = item.note.trim();
                    const display = noteDisplay(note);
                    const expanded = expandedNotes.has(item.id);
                    const titleId = `${idPrefix}-excerpt-${index}`;
                    const noteId = `${titleId}-note`;
                    const noteLabelId = `${titleId}-note-label`;
                    const timestamp = isoTime(item.updatedAt);
                    return (
                      <li
                        key={item.id}
                        className="excerpts-item"
                        data-excerpt-id={item.id}
                        data-search-arrival={
                          arrivalHit?.kind === 'excerpt' && arrivalHit.id === item.id
                            ? 'true'
                            : undefined
                        }
                        data-kind={item.kind}
                        data-linked={item.linkedCard ? 'true' : 'false'}
                        tabIndex={-1}
                      >
                        <SurfaceCard className="excerpts-card" labelledBy={titleId}>
                          <header className="excerpts-card-header">
                            <div className="excerpts-badges">
                              <Badge tone={item.kind === 'note' ? 'accent' : 'neutral'}>
                                {item.kindLabel}
                              </Badge>
                              {item.linkedCard && <Badge tone="accent">已转为卡片</Badge>}
                            </div>
                            <div className="excerpts-meta-copy">
                              <h3 id={titleId} className="excerpts-source-line">
                                <span className="excerpts-source-title">{item.sourceTitle}</span>
                                <span aria-hidden="true">·</span>
                                <span>{item.locationLabel}</span>
                              </h3>
                              <time className="excerpts-time" dateTime={timestamp}>
                                {item.timeLabel}
                              </time>
                            </div>
                          </header>

                          <p
                            className={`excerpts-quote${item.quote.trim() ? '' : ' excerpts-quote-empty'}`}
                          >
                            {item.quote.trim() ? item.quote : '这条笔记没有附带的原文引文。'}
                          </p>

                          {note && (
                            <section
                              className="excerpts-note"
                              aria-labelledby={noteLabelId}
                            >
                              <h4 id={noteLabelId} className="excerpts-note-label">
                                笔记
                              </h4>
                              <p id={noteId} className="excerpts-note-text">
                                {display.collapsible && !expanded
                                  ? display.collapsed
                                  : display.full}
                              </p>
                              {display.collapsible && (
                                <Button
                                  variant="text"
                                  className="excerpts-note-toggle"
                                  aria-expanded={expanded}
                                  aria-controls={noteId}
                                  data-note-toggle={item.id}
                                  onClick={() => toggleNote(item.id)}
                                >
                                  {expanded ? '收起笔记' : '展开笔记'}
                                </Button>
                              )}
                            </section>
                          )}

                          <footer className="excerpts-card-footer">
                            {item.linkedCard && (
                              <p className="excerpts-linked-copy">
                                目标牌组：<strong>{item.linkedCard.deckTitle}</strong>
                              </p>
                            )}
                            <div className="excerpts-actions">
                              {item.linkedCard ? (
                                <Button
                                  variant="secondary"
                                  data-focus-key={`excerpt:view:${item.id}`}
                                  onClick={() => onViewCards(item.linkedCard!.id)}
                                >
                                  查看卡片
                                </Button>
                              ) : (
                                <Button
                                  variant="secondary"
                                  data-focus-key={`excerpt:convert:${item.id}`}
                                  onClick={() => openConvert(item)}
                                >
                                  转为卡片
                                </Button>
                              )}
                              <Button
                                variant="text"
                                data-focus-key={`excerpt:source:${item.id}`}
                                onClick={(event) => openSource(item, event.currentTarget)}
                              >
                                回到原文
                              </Button>
                            </div>
                          </footer>
                        </SurfaceCard>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </>
      )}

      <Dialog
        open={convertOpen}
        title="转为抽认卡"
        onRequestClose={closeConvert}
        onSubmit={(event) => void submitConvert(event)}
        busy={converting}
        describedBy={submitError ? 'excerpts-convert-error' : undefined}
        onClosed={finishConvertDialog}
        actions={
          noDecks ? (
            <>
              <Button variant="secondary" disabled={converting} onClick={closeConvert}>
                取消
              </Button>
              <Button variant="primary" data-autofocus onClick={requestCreateDeck}>
                去目录创建牌组
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" disabled={converting} onClick={closeConvert}>
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                busy={converting}
                busyLabel="正在加入…"
              >
                加入牌组
              </Button>
            </>
          )
        }
      >
        {convertTarget && (
          <div className="excerpts-convert">
            <section className="excerpts-convert-context" aria-label="摘录上下文">
              <p className="excerpts-convert-meta">
                来源：{convertTarget.sourceTitle} · {convertTarget.locationLabel}
              </p>
              <div className="excerpts-convert-block">
                <p className="excerpts-convert-label">引文</p>
                <blockquote className="excerpts-convert-quote">
                  <p>
                    {convertTarget.quote.trim()
                      ? convertTarget.quote
                      : '（这条笔记没有附带的原文引文）'}
                  </p>
                </blockquote>
              </div>
              <div className="excerpts-convert-block">
                <p className="excerpts-convert-label">笔记</p>
                <p className="excerpts-convert-note">
                  {convertNote || '这条摘录没有附加笔记。'}
                </p>
              </div>
            </section>

            {noDecks ? (
              <p className="excerpts-convert-empty">
                当前项目还没有牌组。请先在学习目录创建牌组任务点，再回来把这条摘录转为抽认卡。
              </p>
            ) : (
              <div className="excerpts-convert-form">
                <SelectField
                  ref={deckRef}
                  id="excerpts-convert-deck"
                  label="目标牌组"
                  value={deckId}
                  error={fieldErrors.deck}
                  disabled={converting}
                  onChange={(event) => {
                    setDeckId(event.target.value);
                    clearFieldError('deck');
                  }}
                >
                  <option value="">请选择牌组</option>
                  {data.decks.map((deck) => (
                    <option key={deck.id} value={deck.id}>
                      {deck.title}
                    </option>
                  ))}
                </SelectField>
                {data.decks.length > 1 && (
                  <p className="excerpts-field-note">
                    项目里有多个牌组，请选择这次要加入的牌组。
                  </p>
                )}
                <TextAreaField
                  ref={frontRef}
                  id="excerpts-convert-front"
                  label="正面"
                  rows={3}
                  maxLength={MAX_CARD_TEXT_LENGTH}
                  hint="把引文改写成问题或提示，不要直接照抄原文。"
                  placeholder="例如：这个概念的关键前提是什么？"
                  value={draft.front}
                  error={fieldErrors.front}
                  disabled={converting}
                  required
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, front: event.target.value }));
                    clearFieldError('front');
                  }}
                />
                <TextAreaField
                  ref={backRef}
                  id="excerpts-convert-back"
                  label="背面"
                  rows={4}
                  maxLength={MAX_CARD_TEXT_LENGTH}
                  placeholder="写下答案、解释或要点"
                  value={draft.back}
                  error={fieldErrors.back}
                  disabled={converting}
                  required
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, back: event.target.value }));
                    clearFieldError('back');
                  }}
                />
                <TextField
                  ref={basisRef}
                  id="excerpts-convert-basis"
                  label="依据"
                  maxLength={MAX_CARD_BASIS_LENGTH}
                  hint="写明资料名与位置，之后复习时可以追溯出处。"
                  value={draft.basis}
                  error={fieldErrors.basis}
                  disabled={converting}
                  required
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, basis: event.target.value }));
                    clearFieldError('basis');
                  }}
                />
              </div>
            )}

            {submitError && (
              <p id="excerpts-convert-error" className="excerpts-convert-error" role="alert">
                {submitError}
              </p>
            )}
          </div>
        )}
      </Dialog>
    </section>
  );
}
