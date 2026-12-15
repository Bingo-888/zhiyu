'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  appearanceMotionSummary,
  appearanceThemeSummary,
} from '@zhiyu/appearance';
import {
  DEFAULT_SETTINGS_CATEGORY,
  SETTINGS_WIDE_BREAKPOINT,
  SETTINGS_CATEGORIES,
  describeAboutSettings,
  describeAiSettings,
  describeReaderSettings,
  describeStorageUsage,
  normalizeSettingsCategory,
  settingsCategoryFromPath,
  settingsPathForCategory,
  settingsTransitionDirection,
  type AiSettings,
  type ReaderPreferencesStore,
  type SettingsCategoryGlyph,
  type SettingsCategoryId,
  type SettingsLoadState,
  type SettingsTransitionDirection,
  type StorageSummary,
} from '@zhiyu/storage';
import { useAppearanceSnapshot } from '../lib/appearance-store';
import { getWebRepository } from '../lib/storage';
import { Button } from '../ui/button';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  AssistantIcon,
  BookIcon,
  InfoIcon,
  PaletteIcon,
  StorageIcon,
} from '../ui/icons';
import { AiSettingsSection } from './ai-settings';
import { AppearanceSettings } from './appearance-settings';
import { AboutSettings } from './about-settings';
import { ReaderSettings } from './reader-settings';
import { StorageSettings } from './storage-settings';

type SettingsHistoryState = {
  zhiyuSettings?: boolean;
  zhiyuFromHub?: boolean;
  hubScrollY?: number;
};

function historyState(): SettingsHistoryState {
  if (typeof window === 'undefined') return {};
  const state = window.history.state;
  return state && typeof state === 'object' ? state as SettingsHistoryState : {};
}

function isNarrowSettingsViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < SETTINGS_WIDE_BREAKPOINT;
}

function CategoryGlyph({ glyph }: { glyph: SettingsCategoryGlyph }) {
  switch (glyph) {
    case 'appearance':
      return <PaletteIcon width={22} height={22} />;
    case 'reading':
      return <BookIcon width={22} height={22} />;
    case 'models':
      return <AssistantIcon width={22} height={22} />;
    case 'storage':
      return <StorageIcon width={22} height={22} />;
    case 'about':
      return <InfoIcon width={22} height={22} />;
  }
}

export function SettingsCenter({
  initialCategory,
  version,
}: {
  initialCategory: SettingsCategoryId | '';
  version: string;
}) {
  const normalizedInitial = normalizeSettingsCategory(initialCategory);
  const [category, setCategory] = useState<SettingsCategoryId | ''>(normalizedInitial);
  const [direction, setDirection] = useState<SettingsTransitionDirection>('none');
  const categoryRef = useRef<SettingsCategoryId | ''>(normalizedInitial);
  const previousCategoryRef = useRef<SettingsCategoryId | ''>(normalizedInitial);
  const hubScrollRef = useRef(0);
  const pendingHubRestoreRef = useRef<{ scrollY: number; category: SettingsCategoryId } | null>(null);
  const mountedRef = useRef(true);
  const storageRequestRef = useRef(0);
  const auxiliaryGenerationRef = useRef(0);
  const navRef = useRef<HTMLDivElement>(null);
  const navItemRefs = useRef<Partial<Record<SettingsCategoryId, HTMLButtonElement | null>>>({});
  const hubItemRefs = useRef<Partial<Record<SettingsCategoryId, HTMLButtonElement | null>>>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [marker, setMarker] = useState({ top: 0, height: 0, ready: false });

  const { appearance, effective, ready: appearanceReady, saveError: appearanceSaveError } = useAppearanceSnapshot();
  const [readerSummary, setReaderSummary] = useState<ReaderPreferencesStore | null>(null);
  const [readerLoadState, setReaderLoadState] = useState<SettingsLoadState>('loading');
  const [aiSummary, setAiSummary] = useState<AiSettings | null>(null);
  const [aiLoadState, setAiLoadState] = useState<SettingsLoadState>('loading');
  const storageSummaryRef = useRef<StorageSummary | null>(null);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [storageLoadState, setStorageLoadState] = useState<SettingsLoadState>('loading');
  const [storageError, setStorageError] = useState('');

  const refreshStorageSummary = useCallback(async (options: { silent?: boolean } = {}) => {
    const request = ++storageRequestRef.current;
    if (!options.silent && !storageSummaryRef.current) setStorageLoadState('loading');
    setStorageError('');
    try {
      const repo = await getWebRepository();
      const value = await repo.getStorageSummary();
      if (!mountedRef.current || request !== storageRequestRef.current) return null;
      storageSummaryRef.current = value;
      setStorageSummary(value);
      setStorageLoadState('ready');
      return value;
    } catch (error) {
      if (!mountedRef.current || request !== storageRequestRef.current) return null;
      setStorageError(error instanceof Error ? error.message : '无法读取本地存储用量');
      setStorageLoadState('error');
      return null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const generation = ++auxiliaryGenerationRef.current;
    try {
      const state = historyState();
      window.history.replaceState({ ...state, zhiyuSettings: true }, '');
    } catch {
      // History state is only a progressive enhancement for back/restore.
    }
    void refreshStorageSummary();
    void (async () => {
      try {
        const repo = await getWebRepository();
        const [readerResult, aiResult] = await Promise.allSettled([
          repo.getReaderPreferences(),
          repo.getAiSettings(),
        ]);
        if (!mountedRef.current || generation !== auxiliaryGenerationRef.current) return;
        if (readerResult.status === 'fulfilled') {
          setReaderSummary(readerResult.value);
          setReaderLoadState('ready');
        } else {
          setReaderLoadState('error');
        }
        if (aiResult.status === 'fulfilled') {
          setAiSummary(aiResult.value);
          setAiLoadState('ready');
        } else {
          setAiLoadState('error');
        }
      } catch {
        if (!mountedRef.current || generation !== auxiliaryGenerationRef.current) return;
        setReaderLoadState('error');
        setAiLoadState('error');
      }
    })();
    return () => {
      mountedRef.current = false;
      auxiliaryGenerationRef.current += 1;
      storageRequestRef.current += 1;
    };
  }, [refreshStorageSummary]);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const previous = previousCategoryRef.current;
      const next = settingsCategoryFromPath(window.location.pathname);
      const nextDirection = settingsTransitionDirection(previous, next);
      if (!next && previous && isNarrowSettingsViewport()) {
        const state = event.state && typeof event.state === 'object'
          ? event.state as SettingsHistoryState
          : {};
        const persistedScroll = Number(state.hubScrollY);
        pendingHubRestoreRef.current = {
          scrollY: Number.isFinite(persistedScroll)
            ? Math.max(persistedScroll, hubScrollRef.current)
            : hubScrollRef.current,
          category: previous,
        };
      }
      categoryRef.current = next;
      previousCategoryRef.current = next;
      setDirection(nextDirection);
      setCategory(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!category || direction === 'none' || !isNarrowSettingsViewport()) return;
    window.scrollTo(0, 0);
    const frame = requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [category, direction]);

  useEffect(() => {
    if (category !== '' || !pendingHubRestoreRef.current) return;
    const pending = pendingHubRestoreRef.current;
    pendingHubRestoreRef.current = null;
    let outer = 0;
    let inner = 0;
    outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        if (isNarrowSettingsViewport()) {
          window.scrollTo(0, pending.scrollY);
          hubItemRefs.current[pending.category]?.focus({ preventScroll: true });
        } else {
          navItemRefs.current[DEFAULT_SETTINGS_CATEGORY]?.focus({ preventScroll: true });
        }
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [category]);

  useLayoutEffect(() => {
    const measure = () => {
      const active = category || DEFAULT_SETTINGS_CATEGORY;
      const button = navItemRefs.current[active];
      if (!button) {
        setMarker((current) => ({ ...current, ready: false }));
        return;
      }
      setMarker({ top: button.offsetTop, height: button.offsetHeight, ready: true });
    };
    measure();
    const list = navRef.current;
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (list && observer) observer.observe(list);
    for (const button of Object.values(navItemRefs.current)) {
      if (button && observer) observer.observe(button);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [category]);

  function selectCategory(nextValue: SettingsCategoryId) {
    const next = normalizeSettingsCategory(nextValue);
    if (!next) return;
    const previous = categoryRef.current;
    if (previous === next) return;
    const narrow = isNarrowSettingsViewport();
    if (!previous && narrow) {
      hubScrollRef.current = window.scrollY;
      try {
        window.history.replaceState(
          { ...historyState(), zhiyuSettings: true, hubScrollY: hubScrollRef.current },
          '',
        );
      } catch {
        // The in-memory snapshot still restores the hub scroll position.
      }
    }
    const nextDirection = settingsTransitionDirection(previous, next);
    categoryRef.current = next;
    previousCategoryRef.current = next;
    setDirection(nextDirection);
    setCategory(next);
    try {
      window.history.pushState(
        {
          ...historyState(),
          zhiyuSettings: true,
          zhiyuFromHub: !previous && narrow,
          hubScrollY: hubScrollRef.current,
        },
        '',
        settingsPathForCategory(next),
      );
    } catch {
      // The in-memory category still updates even when History API is unavailable.
    }
  }

  function handleBack() {
    const previous = categoryRef.current;
    if (!previous || !isNarrowSettingsViewport()) return;
    const state = historyState();
    if (state.zhiyuFromHub) {
      window.history.back();
      return;
    }
    pendingHubRestoreRef.current = {
      scrollY: hubScrollRef.current,
      category: previous,
    };
    categoryRef.current = '';
    previousCategoryRef.current = '';
    setDirection('back');
    setCategory('');
    try {
      window.history.pushState(
        { ...state, zhiyuSettings: true, zhiyuFromHub: false, hubScrollY: hubScrollRef.current },
        '',
        settingsPathForCategory(''),
      );
    } catch {
      // State already returned to the hub.
    }
  }

  const activeDetail = category || DEFAULT_SETTINGS_CATEGORY;
  const activeMeta = SETTINGS_CATEGORIES.find((item) => item.id === activeDetail) ?? SETTINGS_CATEGORIES[0];
  const activeNavId = category || DEFAULT_SETTINGS_CATEGORY;
  const categorySummaries = useMemo<Record<SettingsCategoryId, string>>(() => ({
    appearance: appearanceReady
      ? [
          appearanceThemeSummary(appearance.theme, effective.theme),
          appearanceMotionSummary(appearance.motion, effective.motion),
          appearanceSaveError ? '仅本次生效' : '',
        ].filter(Boolean).join(' · ')
      : '正在读取外观…',
    reading: readerLoadState === 'error'
      ? '无法读取阅读偏好'
      : describeReaderSettings(readerSummary),
    models: describeAiSettings(aiSummary, aiLoadState),
    storage: describeStorageUsage(storageSummary, storageLoadState),
    about: describeAboutSettings(version),
  }), [
    aiLoadState,
    aiSummary,
    appearance,
    appearanceReady,
    appearanceSaveError,
    effective,
    readerLoadState,
    readerSummary,
    storageLoadState,
    storageSummary,
    version,
  ]);

  function renderPanel(id: SettingsCategoryId) {
    switch (id) {
      case 'appearance':
        return <AppearanceSettings />;
      case 'reading':
        return (
          <ReaderSettings
            onStoreChange={(store) => {
              setReaderSummary(store);
              setReaderLoadState('ready');
            }}
          />
        );
      case 'models':
        return (
          <AiSettingsSection
            onSettingsChange={(settings) => {
              setAiSummary(settings);
              setAiLoadState('ready');
            }}
          />
        );
      case 'storage':
        return (
          <StorageSettings
            summary={storageSummary}
            loadState={storageLoadState}
            loadError={storageError}
            onRefresh={refreshStorageSummary}
          />
        );
      case 'about':
        return <AboutSettings version={version} />;
    }
  }

  return (
    <div
      className="settings-center"
      data-has-category={category ? 'true' : 'false'}
      data-direction={direction}
    >
      <header className="settings-center-head">
        <p className="settings-eyebrow">知屿 · 设置中心</p>
        <h1>设置</h1>
        <p className="settings-subtitle">
          五类设置集中在一处；宽屏左右分栏，窄屏按分类进入后返回，所有修改都显示真实保存结果。
        </p>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          <div className="settings-nav-list" ref={navRef}>
            {marker.ready && (
              <span
                className="settings-nav-marker"
                aria-hidden="true"
                style={{ transform: `translateY(${marker.top}px)`, height: `${marker.height}px` }}
              />
            )}
            {SETTINGS_CATEGORIES.map((item) => {
              const current = item.id === activeNavId;
              return (
                <button
                  key={item.id}
                  ref={(node) => {
                    navItemRefs.current[item.id] = node;
                  }}
                  type="button"
                  className="settings-nav-item"
                  data-settings-category={item.id}
                  aria-label={item.title}
                  aria-describedby={`settings-nav-summary-${item.id}`}
                  aria-current={current ? 'page' : undefined}
                  onClick={() => selectCategory(item.id)}
                >
                  <span className="settings-category-glyph" aria-hidden="true">
                    <CategoryGlyph glyph={item.glyph} />
                  </span>
                  <span className="settings-category-copy">
                    <strong>{item.title}</strong>
                    <span id={`settings-nav-summary-${item.id}`}>{categorySummaries[item.id]}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="settings-stage">
          <nav
            className="settings-hub"
            aria-label="设置分类入口"
            data-settings-hub="true"
          >
            <p className="settings-hub-lead">选择一个分类调整设置</p>
            <ul className="settings-hub-list">
              {SETTINGS_CATEGORIES.map((item) => (
                <li key={item.id}>
                  <button
                    ref={(node) => {
                      hubItemRefs.current[item.id] = node;
                    }}
                    type="button"
                    className="settings-hub-item"
                    data-settings-category={item.id}
                    data-settings-summary={item.id}
                    aria-label={item.title}
                    aria-describedby={`settings-hub-description-${item.id} settings-hub-summary-${item.id}`}
                    onClick={() => selectCategory(item.id)}
                  >
                    <span className="settings-category-glyph" aria-hidden="true">
                      <CategoryGlyph glyph={item.glyph} />
                    </span>
                    <span className="settings-hub-copy">
                      <strong>{item.title}</strong>
                      <span id={`settings-hub-description-${item.id}`} className="settings-hub-description">
                        {item.description}
                      </span>
                      <span id={`settings-hub-summary-${item.id}`} className="settings-hub-summary">
                        {categorySummaries[item.id]}
                      </span>
                    </span>
                    <span className="settings-hub-arrow" aria-hidden="true">
                      <ArrowRightIcon width={20} height={20} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <section
            className="settings-detail"
            aria-labelledby={`settings-${activeDetail}-title`}
          >
            <div className="settings-detail-head">
              <Button
                variant="text"
                className="settings-back"
                icon={<ArrowLeftIcon width={18} height={18} />}
                onClick={handleBack}
              >
                返回设置分类
              </Button>
              <div className="settings-detail-copy">
                <span className="settings-category-glyph settings-detail-glyph" aria-hidden="true">
                  <CategoryGlyph glyph={activeMeta.glyph} />
                </span>
                <div>
                  <h2
                    id={`settings-${activeDetail}-title`}
                    ref={headingRef}
                    tabIndex={-1}
                  >
                    {activeMeta.title}
                  </h2>
                  <p>{activeMeta.description}</p>
                </div>
              </div>
            </div>
            <p className="sr-only" role="status" aria-live="polite">
              {category ? `当前分类：${activeMeta.title}` : ''}
            </p>
            <div key={activeDetail} className="settings-panel" data-settings-panel={activeDetail}>
              {renderPanel(activeDetail)}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
