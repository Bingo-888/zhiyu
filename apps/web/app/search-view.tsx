'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  buildUnifiedSearch,
  buildUnifiedSearchScopeOptions,
  clipUnifiedSearchQuery,
  formatRelativeTime,
  type UnifiedSearchDestination,
  type UnifiedSearchFacts,
  type UnifiedSearchOutcome,
  type UnifiedSearchResult,
  UNIFIED_SEARCH_QUERY_RULE,
  searchArrivalActionLabel,
} from '@zhiyu/storage';
import { projectPath } from './lib/project-route';
import { projectArrivalPath } from './lib/search-arrival';
import { getWebRepository } from './lib/storage';
import { Button } from './ui/button';
import { SelectField, TextField } from './ui/field';
import { Badge } from './ui/primitives';
import { EmptyState, ErrorState, LoadingState } from './ui/states';

type LoadStatus = 'loading' | 'ready' | 'error';
type SearchReturnMarker = { key: string; scrollY: number };
type SearchReturnContext = { key: string; query: string; scope: string | null };

const SEARCH_RETURN_FOCUS_KEY = 'zhiyu:search-return-focus';
const SEARCH_RETURN_RESULT_KEY = 'zhiyu:search-return';
const SEARCH_RETURN_CONTEXT_KEY = 'zhiyu:search-return-context';
const SEARCH_URL_DEBOUNCE_MS = 300;
const SEARCH_ANNOUNCE_DELAY_MS = 450;
const SEARCH_RESTORE_MISSING_MESSAGE = '原来的搜索结果已不存在，请重新查找';
const SEARCH_SCOPE_HINT =
  '只查找已保存的标题与文本字段；不搜索资料正文、字幕、AI 对话或作答记录。';
const SEARCH_LOAD_ERROR_MESSAGE = '搜索暂时不可用，请重试';
const SEARCH_GUIDE_DESCRIPTION =
  '可查找项目、章节与任务点、牌组与卡片、测验与题目、资料，以及摘录。';

const DESTINATION_OPEN_LABELS: Record<UnifiedSearchDestination, string> = {
  home: '打开项目',
  outline: '打开目录',
  cards: '打开卡片页',
  quizzes: '打开测验列表',
  sources: '打开资料页',
  excerpts: '打开摘录本',
};

function buildSearchUrl(query: string, scope: string | null): string {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set('q', trimmed);
  if (scope) params.set('project', scope);
  const serialized = params.toString();
  return serialized ? `/search?${serialized}` : '/search';
}

/** 单行搜索输入会移除 CR/LF；进入状态前先折成空格，保证可见输入、URL 与查询一致。 */
function singleLineSearchInput(raw: string): string {
  return clipUnifiedSearchQuery(raw.replace(/[\r\n]+/g, ' '));
}

function dateTimeAttribute(timestamp: number): string | undefined {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function SearchResultLink({
  result,
  nowMs,
  onResultClick,
  onResultKeyDown,
}: {
  result: UnifiedSearchResult;
  nowMs: number;
  onResultClick: (
    event: ReactMouseEvent<HTMLAnchorElement>,
    result: UnifiedSearchResult,
  ) => void;
  onResultKeyDown: (event: ReactKeyboardEvent<HTMLAnchorElement>) => void;
}) {
  const relativeTime =
    result.updatedAt !== null ? formatRelativeTime(result.updatedAt, nowMs) : '';
  const snippetText =
    result.snippet === null
      ? null
      : result.snippet.matched
        ? `命中「${result.snippet.label}」：${result.snippet.text}`
        : `${result.snippet.label}：${result.snippet.text}`;
  const contextText =
    result.kind === 'project'
      ? ''
      : [`项目「${result.projectTitle}」`, ...result.context].filter(Boolean).join(' · ');
  const href = result.arrival
    ? projectArrivalPath(result.target.projectId, result.target.destination, result.arrival)
    : projectPath(result.target.projectId, result.target.destination);
  const openLabel = result.arrival
    ? searchArrivalActionLabel(result.arrival)
    : DESTINATION_OPEN_LABELS[result.target.destination];

  return (
    <li className="search-result-item">
      <Link
        href={href}
        prefetch={false}
        className="search-result-link"
        data-result-key={result.key}
        data-result-kind={result.kind}
        data-result-destination={result.target.destination}
        data-no-ripple
        onClick={(event) => onResultClick(event, result)}
        onKeyDown={onResultKeyDown}
      >
        <span className="search-result-head">
          <Badge className="search-result-kind">{result.kindLabel}</Badge>{' '}
          <span className="search-result-title">{result.title}</span>
          {result.updatedAt !== null && (
            <>
              {' '}
              <time
                className="search-result-time"
                dateTime={dateTimeAttribute(result.updatedAt)}
              >
                {relativeTime}
              </time>
            </>
          )}
        </span>
        {result.kind !== 'project' && (
          <span className="search-result-context">{contextText}</span>
        )}{' '}
        {result.snippet !== null && snippetText !== null && (
          <span
            className="search-result-snippet"
            data-snippet-matched={result.snippet.matched ? 'true' : 'false'}
          >
            {snippetText}
          </span>
        )}{' '}
        {result.arrival && (
          <span
            className="search-result-arrival"
            data-search-arrival-action
            aria-hidden="true"
          >
            {searchArrivalActionLabel(result.arrival)}
          </span>
        )}
        <span className="sr-only">{openLabel}</span>
      </Link>
    </li>
  );
}

export function SearchPage() {
  const router = useRouter();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [corpus, setCorpus] = useState<UnifiedSearchFacts | null>(null);
  const [loadError, setLoadError] = useState('');
  const [snapshotNow, setSnapshotNow] = useState(0);
  const [draft, setDraft] = useState('');
  const [committed, setCommitted] = useState('');
  const [scope, setScope] = useState<string | null>(null);
  const [scopeNotice, setScopeNotice] = useState(false);
  const [urlReady, setUrlReady] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const inFlightRef = useRef(false);
  const composingRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const queryInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const urlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoreMissingRef = useRef(false);
  const restoreDoneRef = useRef(false);

  const outcome = useMemo<UnifiedSearchOutcome | null>(() => {
    if (!corpus) return null;
    return buildUnifiedSearch(corpus, { query: committed, projectId: scope });
  }, [corpus, committed, scope]);
  const effectiveScope = outcome ? outcome.scopeProjectId : scope;

  const clearUrlTimer = useCallback(() => {
    if (urlTimerRef.current !== null) {
      clearTimeout(urlTimerRef.current);
      urlTimerRef.current = null;
    }
  }, []);

  const replaceUrlNow = useCallback((nextQuery: string, nextScope: string | null) => {
    try {
      const next = buildSearchUrl(nextQuery, nextScope);
      const current = `${window.location.pathname}${window.location.search}`;
      if (next !== current) window.history.replaceState(window.history.state, '', next);
    } catch {
      // 地址栏规范化失败不影响当前内存检索。
    }
  }, []);

  const loadCorpus = useCallback(async () => {
    if (inFlightRef.current) return;
    const request = ++requestRef.current;
    inFlightRef.current = true;
    setStatus('loading');
    setCorpus(null);
    setLoadError('');
    setScopeNotice(false);
    try {
      const repo = await getWebRepository();
      const next = await repo.getSearchCorpus();
      if (!mountedRef.current || request !== requestRef.current) return;
      inFlightRef.current = false;
      setSnapshotNow(Date.now());
      setCorpus(next);
      setStatus('ready');
    } catch {
      if (!mountedRef.current || request !== requestRef.current) return;
      inFlightRef.current = false;
      setCorpus(null);
      // 读取边界只给可操作通用文案，不把底层 SQL、路径或测试注入的细节放进界面。
      setLoadError(SEARCH_LOAD_ERROR_MESSAGE);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    try {
      const params = new URLSearchParams(window.location.search);
      const initialQuery = singleLineSearchInput(params.get('q') ?? '').trim();
      const requestedProject = params.get('project');
      setDraft(initialQuery);
      setCommitted(initialQuery);
      setScope(requestedProject ? requestedProject : null);
    } catch {
      // URL 不可解析时按空查询、全部项目进入。
    }
    setUrlReady(true);
    try {
      // 挂载即武装一次性返回焦点；若随后离开搜索去了设置等项目外页面，清理器会撤销它。
      window.sessionStorage.setItem(SEARCH_RETURN_FOCUS_KEY, '1');
    } catch {
      // 返回焦点增强不可用时，返回仍会正常回到项目页。
    }
    void loadCorpus();
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      inFlightRef.current = false;
      let attempts = 0;
      const checkReturnMarker = () => {
        try {
          const path = window.location.pathname;
          if (path === '/') return;
          if (path !== '/search') {
            window.sessionStorage.removeItem(SEARCH_RETURN_FOCUS_KEY);
            return;
          }
        } catch {
          return;
        }
        attempts += 1;
        if (attempts < 16) {
          window.setTimeout(checkReturnMarker, attempts === 1 ? 80 : 200);
        }
      };
      // 显式返回/浏览器后退到根时 location 会是 /，标记保留给 ProjectsPanel；
      // 去设置/项目等其它页面时等 Next 提交落点后撤销，避免以后点「项目」被旧标记抢焦点。
      window.setTimeout(checkReturnMarker, 0);
    };
  }, [loadCorpus]);

  useEffect(() => {
    if (!urlReady) return undefined;
    clearUrlTimer();
    const timer = setTimeout(() => {
      urlTimerRef.current = null;
      replaceUrlNow(committed, scope);
    }, SEARCH_URL_DEBOUNCE_MS);
    urlTimerRef.current = timer;
    return () => {
      if (urlTimerRef.current === timer) {
        clearTimeout(timer);
        urlTimerRef.current = null;
      }
    };
  }, [urlReady, committed, scope, clearUrlTimer, replaceUrlNow]);

  useEffect(() => {
    if (status !== 'ready' || !corpus) return;
    if (corpus.projects.length === 0) {
      if (scope !== null || scopeNotice) {
        setScope(null);
        setScopeNotice(false);
        clearUrlTimer();
        replaceUrlNow(committed, null);
      }
      return;
    }
    if (!outcome || !outcome.scopeFallback) return;
    setScope(null);
    setScopeNotice(true);
    clearUrlTimer();
    replaceUrlNow(committed, null);
  }, [
    status,
    corpus,
    outcome,
    scope,
    scopeNotice,
    committed,
    clearUrlTimer,
    replaceUrlNow,
  ]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // 「重试读取」按钮在状态切换时会卸载；只有焦点确实落回 body 才补焦标题，不抢用户主动移走的焦点。
  useEffect(() => {
    if (status === 'loading') return undefined;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) {
        headingRef.current?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [status]);

  useEffect(() => {
    restoreMissingRef.current = false;
    if (announceTimerRef.current !== null) {
      clearTimeout(announceTimerRef.current);
      announceTimerRef.current = null;
    }
    setAnnouncement('');
    if (
      status !== 'ready' ||
      !corpus ||
      corpus.projects.length === 0 ||
      !outcome ||
      !outcome.query
    ) {
      return undefined;
    }
    const message =
      outcome.total > 0
        ? `找到 ${outcome.total} 条结果，显示前 ${outcome.shown} 条`
        : '没有找到相关结果';
    const timer = setTimeout(() => {
      announceTimerRef.current = null;
      if (!mountedRef.current || restoreMissingRef.current) return;
      setAnnouncement(message);
    }, SEARCH_ANNOUNCE_DELAY_MS);
    announceTimerRef.current = timer;
    return () => {
      if (announceTimerRef.current === timer) {
        clearTimeout(timer);
        announceTimerRef.current = null;
      }
    };
  }, [status, corpus, outcome]);

  useEffect(() => {
    if (status !== 'ready' || !corpus || !outcome || restoreDoneRef.current) return undefined;
    let rawMarker: string | null = null;
    try {
      rawMarker = window.sessionStorage.getItem(SEARCH_RETURN_RESULT_KEY);
    } catch {
      rawMarker = null;
    }
    if (!rawMarker) {
      restoreDoneRef.current = true;
      try {
        window.sessionStorage.removeItem(SEARCH_RETURN_CONTEXT_KEY);
      } catch {
        // 没有待恢复结果时清理孤立上下文即可。
      }
      return undefined;
    }

    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (cancelled || !mountedRef.current) return;
      restoreDoneRef.current = true;
      let storedMarker: string | null = null;
      let storedContext: string | null = null;
      try {
        storedMarker = window.sessionStorage.getItem(SEARCH_RETURN_RESULT_KEY);
        storedContext = window.sessionStorage.getItem(SEARCH_RETURN_CONTEXT_KEY);
        window.sessionStorage.removeItem(SEARCH_RETURN_RESULT_KEY);
        window.sessionStorage.removeItem(SEARCH_RETURN_CONTEXT_KEY);
      } catch {
        // 存储不可用时仍尝试按内存中的上下文恢复。
      }
      if (!storedMarker) return;

      let marker: SearchReturnMarker | null = null;
      try {
        const parsed = JSON.parse(storedMarker) as Partial<SearchReturnMarker> | null;
        if (
          parsed &&
          typeof parsed.key === 'string' &&
          parsed.key.length > 0 &&
          typeof parsed.scrollY === 'number' &&
          Number.isFinite(parsed.scrollY)
        ) {
          marker = { key: parsed.key, scrollY: parsed.scrollY };
        }
      } catch {
        marker = null;
      }

      let context: SearchReturnContext | null = null;
      if (storedContext) {
        try {
          const parsed = JSON.parse(storedContext) as Partial<SearchReturnContext> | null;
          if (
            parsed &&
            typeof parsed.key === 'string' &&
            typeof parsed.query === 'string' &&
            (parsed.scope === null || typeof parsed.scope === 'string')
          ) {
            context = { key: parsed.key, query: parsed.query, scope: parsed.scope };
          }
        } catch {
          context = null;
        }
      }
      if (context && marker && context.key !== marker.key) context = null;
      const sameSearch =
        !context ||
        (context.query === committed.trim() &&
          context.scope === (outcome.scopeProjectId ?? null));
      const announceMissing = () => {
        restoreMissingRef.current = true;
        setAnnouncement(SEARCH_RESTORE_MISSING_MESSAGE);
        headingRef.current?.focus();
      };
      if (!marker || !sameSearch) {
        announceMissing();
        return;
      }
      const target = document.querySelector<HTMLElement>(
        `[data-result-key="${CSS.escape(marker.key)}"]`,
      );
      if (!target) {
        announceMissing();
        return;
      }
      window.scrollTo(0, Math.max(0, marker.scrollY));
      target.focus({ preventScroll: true });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [status, corpus, outcome, committed]);

  function isImeKey(event: ReactKeyboardEvent<HTMLElement>) {
    return composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229;
  }

  function handleQueryChange(event: ChangeEvent<HTMLInputElement>) {
    const next = clipUnifiedSearchQuery(event.target.value);
    setDraft(next);
    if (composingRef.current || (event.nativeEvent as InputEvent).isComposing) return;
    setCommitted(next);
    setScopeNotice(false);
  }

  function handleCompositionStart() {
    composingRef.current = true;
  }

  function handleCompositionEnd(event: CompositionEvent<HTMLInputElement>) {
    composingRef.current = false;
    const next = clipUnifiedSearchQuery(event.currentTarget.value);
    setDraft(next);
    setCommitted(next);
    setScopeNotice(false);
  }

  function handleScopeChange(event: ChangeEvent<HTMLSelectElement>) {
    setScope(event.target.value || null);
    setScopeNotice(false);
  }

  const clearQuery = useCallback(
    (focusInput: boolean) => {
      clearUrlTimer();
      setDraft('');
      setCommitted('');
      setScopeNotice(false);
      replaceUrlNow('', effectiveScope);
      if (focusInput) {
        window.requestAnimationFrame(() => queryInputRef.current?.focus());
      }
    },
    [clearUrlTimer, effectiveScope, replaceUrlNow],
  );

  function searchAllProjects() {
    setScope(null);
    setScopeNotice(false);
    window.requestAnimationFrame(() => queryInputRef.current?.focus());
  }

  function focusFirstResult() {
    const first =
      resultsRef.current?.querySelector<HTMLElement>('.search-results [data-result-key]') ?? null;
    if (!first) return;
    first.focus({ preventScroll: true });
    first.scrollIntoView({ block: 'nearest' });
  }

  function focusResultAt(links: HTMLElement[], index: number) {
    const link = links[index];
    if (!link) return;
    link.focus({ preventScroll: true });
    link.scrollIntoView({ block: 'nearest' });
  }

  function handleQueryKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (isImeKey(event)) return;
    if (event.key === 'Enter') {
      if (outcome && outcome.items.length > 0) {
        event.preventDefault();
        focusFirstResult();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      if (outcome && outcome.items.length > 0) {
        event.preventDefault();
        focusFirstResult();
      }
      return;
    }
    if (event.key === 'Escape') {
      if (!draft && !committed) return;
      event.preventDefault();
      clearQuery(false);
    }
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composingRef.current) return;
    if (outcome && outcome.items.length > 0) focusFirstResult();
  }

  function handleResultKeyDown(event: ReactKeyboardEvent<HTMLAnchorElement>) {
    if (isImeKey(event)) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Escape') return;
    const links = Array.from(
      resultsRef.current?.querySelectorAll<HTMLElement>('.search-results [data-result-key]') ??
        [],
    );
    const index = links.indexOf(event.currentTarget);
    if (index < 0) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      queryInputRef.current?.focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (index < links.length - 1) focusResultAt(links, index + 1);
      return;
    }
    event.preventDefault();
    if (index > 0) focusResultAt(links, index - 1);
    else queryInputRef.current?.focus();
  }

  function handleResultClick(
    event: ReactMouseEvent<HTMLAnchorElement>,
    result: UnifiedSearchResult,
  ) {
    if (event.defaultPrevented) return;
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    clearUrlTimer();
    replaceUrlNow(committed, effectiveScope);
    try {
      window.sessionStorage.removeItem(SEARCH_RETURN_FOCUS_KEY);
      window.sessionStorage.setItem(
        SEARCH_RETURN_RESULT_KEY,
        JSON.stringify({ key: result.key, scrollY: window.scrollY }),
      );
      window.sessionStorage.setItem(
        SEARCH_RETURN_CONTEXT_KEY,
        JSON.stringify({
          key: result.key,
          query: committed.trim(),
          scope: effectiveScope,
        }),
      );
    } catch {
      // 返回定位是增强能力；存储不可用时结果链接仍正常打开所属页面。
    }
  }

  function returnToProjects() {
    try {
      window.sessionStorage.setItem(SEARCH_RETURN_FOCUS_KEY, '1');
      window.sessionStorage.removeItem(SEARCH_RETURN_RESULT_KEY);
      window.sessionStorage.removeItem(SEARCH_RETURN_CONTEXT_KEY);
    } catch {
      // 省略焦点增强不影响返回项目页。
    }
    clearUrlTimer();
    replaceUrlNow(committed, effectiveScope);
    router.push('/');
  }

  function retryLoad() {
    if (status === 'loading' || inFlightRef.current) return;
    void loadCorpus();
  }

  const hasQueryText = draft.length > 0 || committed.length > 0;
  const displayQuery = committed.trim();
  const noResultDescription = `没有匹配「${displayQuery}」的内容。可以缩短关键词、换一个说法，或检查查找范围；资料正文、字幕、AI 对话与作答记录不在查找范围内。`;
  const emptyActions = (
    <div className="search-empty-actions">
      <Button
        variant="secondary"
        data-no-ripple
        data-search-clear="empty"
        onClick={() => clearQuery(true)}
      >
        清空关键词
      </Button>
      {effectiveScope !== null && (
        <Button
          variant="secondary"
          data-no-ripple
          data-search-action="all-projects"
          onClick={searchAllProjects}
        >
          改为在全部项目中查找
        </Button>
      )}
    </div>
  );
  const readyCorpus = status === 'ready' && corpus ? corpus : null;
  const scopeOptions = readyCorpus
    ? buildUnifiedSearchScopeOptions(readyCorpus.projects, snapshotNow)
    : [];

  return (
    <div className="search-page" data-search-page data-search-state={status}>
      <header className="search-header">
        <p className="search-eyebrow">跨项目统一检索</p>
        <h1 id="search-page-title" ref={headingRef} tabIndex={-1}>
          查找学习内容
        </h1>
        <Button
          variant="text"
          className="search-back"
          data-no-ripple
          onClick={returnToProjects}
        >
          返回项目
        </Button>
      </header>

      <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-search-announcement
      >
        {announcement}
      </div>

      {status === 'loading' && (
        <div className="search-loading-wrap" data-search-loading>
          <LoadingState label="正在读取本地学习内容…" cards={1} />
        </div>
      )}

      {status === 'error' && (
        <div className="search-error-wrap" data-search-error>
          <ErrorState
            title="无法读取学习内容"
            message={loadError || '读取本地学习内容时出现问题。'}
            retryLabel="重试读取"
            onRetry={retryLoad}
          />
        </div>
      )}

      {readyCorpus && readyCorpus.projects.length === 0 && (
        <div className="search-empty-wrap" data-search-empty="no-projects">
          <EmptyState
            title="还没有可查找的内容"
            description="先创建项目并添加目录、卡片、测验、资料或摘录，再回来查找。"
          />
        </div>
      )}

      {readyCorpus && readyCorpus.projects.length > 0 && (
        <>
          <form
            className="search-form"
            role="search"
            aria-label="搜索学习内容"
            onSubmit={handleSearchSubmit}
          >
            <div className="search-controls">
              <div className="search-query-group">
                <TextField
                  ref={queryInputRef}
                  id="search-query"
                  name="q"
                  type="search"
                  label="搜索关键词"
                  value={draft}
                  placeholder="输入标题、题干、牌组名、标签或摘录"
                  hint={SEARCH_SCOPE_HINT}
                  autoComplete="off"
                  enterKeyHint="search"
                  spellCheck={false}
                  onChange={handleQueryChange}
                  onCompositionStart={handleCompositionStart}
                  onCompositionEnd={handleCompositionEnd}
                  onKeyDown={handleQueryKeyDown}
                />
                {hasQueryText && (
                  <Button
                    variant="text"
                    className="search-clear-toolbar"
                    data-no-ripple
                    data-search-clear="toolbar"
                    onClick={() => clearQuery(true)}
                  >
                    清空关键词
                  </Button>
                )}
              </div>
              <div className="search-scope-field">
                <SelectField
                  id="search-scope"
                  name="project"
                  label="查找范围"
                  value={effectiveScope ?? ''}
                  onChange={handleScopeChange}
                >
                  <option value="">全部项目</option>
                  {scopeOptions.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.label}
                    </option>
                  ))}
                </SelectField>
              </div>
            </div>
            <p className="search-form-tip">{UNIFIED_SEARCH_QUERY_RULE}</p>
          </form>

          {scopeNotice && (
            <p
              className="search-scope-notice"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              data-search-scope-notice
            >
              原来选择的项目已不存在，已在全部项目中查找。
            </p>
          )}

          <div
            className="search-results-area"
            ref={resultsRef}
            data-search-results
            data-search-has-query={outcome && outcome.query ? 'true' : 'false'}
          >
            {!outcome || outcome.query.length === 0 ? (
              <div className="search-empty-wrap" data-search-empty="guide">
                <EmptyState
                  title="输入关键词开始查找"
                  description={SEARCH_GUIDE_DESCRIPTION}
                />
              </div>
            ) : outcome.total === 0 ? (
              <div className="search-empty-wrap" data-search-empty="no-results">
                <EmptyState
                  title="没有找到相关结果"
                  description={noResultDescription}
                  action={emptyActions}
                />
              </div>
            ) : (
              <>
                <p className="search-summary" data-search-summary>
                  {outcome.truncated
                    ? `找到 ${outcome.total} 条结果，显示前 ${outcome.shown} 条`
                    : `找到 ${outcome.total} 条结果`}
                </p>
                <div className="search-ledger">
                  {outcome.groups
                    .filter((group) => group.items.length > 0)
                    .map((group) => (
                      <section
                        key={group.id}
                        className="search-group"
                        data-search-group={group.id}
                        aria-labelledby={`search-group-${group.id}`}
                      >
                        <header className="search-group-head">
                          <h2 id={`search-group-${group.id}`}>{group.label}</h2>
                          <p className="search-group-count">{group.count} 条</p>
                        </header>
                        <ol className="search-results">
                          {group.items.map((result) => (
                            <SearchResultLink
                              key={result.key}
                              result={result}
                              nowMs={snapshotNow}
                              onResultClick={handleResultClick}
                              onResultKeyDown={handleResultKeyDown}
                            />
                          ))}
                        </ol>
                        {group.hiddenCount > 0 && (
                          <p className="search-group-more">
                            本组另有 {group.hiddenCount} 条未显示；补充关键词可缩小范围。
                          </p>
                        )}
                      </section>
                    ))}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
