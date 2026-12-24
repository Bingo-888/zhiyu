import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, StyleSheet, Text, View } from 'react-native';
import type { TextInput } from 'react-native';
import {
  layout,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  buildUnifiedSearch,
  buildUnifiedSearchScopeOptions,
  clipUnifiedSearchQuery,
  formatRelativeTime,
  type UnifiedSearchFacts,
  type UnifiedSearchResult,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { FeedbackPressable } from './feedback';
import {
  scheduleSearchArrivalFocus,
  type ArrivalFocusScheduler,
} from './search-arrival-native';
import { restoredSearchResultKey } from './search-session';
import {
  SEARCH_ALL_PROJECTS_LABEL,
  SEARCH_ANNOUNCEMENT_DELAY_MS,
  SEARCH_BACK_LABEL,
  SEARCH_CLEAR_LABEL,
  SEARCH_EMPTY_QUERY_DESCRIPTION,
  SEARCH_EMPTY_QUERY_TITLE,
  SEARCH_ERROR_TITLE,
  SEARCH_FIELD_SCOPE_NOTE,
  SEARCH_INPUT_HINT,
  SEARCH_INPUT_LABEL,
  SEARCH_INPUT_PLACEHOLDER,
  SEARCH_LOADING_LABEL,
  SEARCH_NO_PROJECTS_DESCRIPTION,
  SEARCH_NO_PROJECTS_TITLE,
  SEARCH_NO_RESULTS_TITLE,
  SEARCH_PAGE_DESCRIPTION,
  SEARCH_PAGE_EYEBROW,
  SEARCH_PAGE_TITLE,
  SEARCH_RETRY_LABEL,
  SEARCH_RESTORE_MISSING_MESSAGE,
  SEARCH_SCOPE_FALLBACK_MESSAGE,
  SEARCH_SCOPE_LABEL,
  SEARCH_SWITCH_ALL_LABEL,
  searchGroupCountLabel,
  searchGroupHiddenCopy,
  searchNoResultsDescription,
  searchOpenActionAccessibilityLabel,
  searchOpenActionLabel,
  searchResultAnnouncement,
  searchResultContext,
  searchScopeChipText,
  searchSnippetText,
  searchSummaryText,
} from './search-copy';
import type { ThemeColors } from './theme';
import {
  AppButton,
  AppTextField,
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  SurfaceCard,
} from './ui';

export type NativeSearchProps = {
  corpus: UnifiedSearchFacts | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onExit: () => void;
  onOpenResult: (result: UnifiedSearchResult) => void;
  /** 查询与项目范围由 App 持有：进入项目再回来时保留，根页主动打开时归零。 */
  query: string;
  scopeProjectId: string | null;
  onQueryChange: (query: string) => void;
  onScopeChange: (scopeProjectId: string | null) => void;
  /** 从项目顶层返回搜索时的一次性恢复：滚动位置与仍要聚焦的原结果键。 */
  restore?: { resultKey: string; scrollY: number } | null;
  onRestoreScroll?: (scrollY: number) => void;
  onRestoreSettled?: (found: boolean) => void;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
};

/** 原生下一帧调度；纯重试逻辑在 search-arrival-native.ts 中可单测。 */
const frameArrivalScheduler: ArrivalFocusScheduler = (run) => {
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
};

function SearchScopeChip({
  label,
  selected,
  onPress,
  appearanceStyle,
  motion,
  colors,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
}) {
  const tokens = styleTokens[appearanceStyle];
  return (
    <FeedbackPressable
      feedbackStyle={appearanceStyle}
      motion={motion}
      rippleColor={colors.ripple}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      onAccessibilityTap={onPress}
      style={[
        styles.chip,
        {
          minHeight: tokens.density.minTarget,
          minWidth: tokens.density.minTarget,
          borderColor: selected ? colors.accent : colors.controlBorder,
          borderRadius: tokens.radii.pill,
          backgroundColor: selected ? colors.accentSoft : colors.surface,
        },
      ]}
      contentStyle={styles.center}
    >
      <Text
        style={[
          styles.chipText,
          { color: selected ? colors.accent : colors.ink },
        ]}
      >
        {searchScopeChipText(label, selected)}
      </Text>
    </FeedbackPressable>
  );
}

/**
 * 跨项目统一检索的只读全屏页：只消费 App 持有的一次性语料快照，
 * 不接收仓储，也不调用任何读取或写入方法；输入变化只在内存中同步派生。
 */
export function NativeSearch({
  corpus,
  loading,
  error,
  onRetry,
  onExit,
  onOpenResult,
  query,
  scopeProjectId,
  onQueryChange,
  onScopeChange,
  restore,
  onRestoreScroll,
  onRestoreSettled,
  colors,
  appearanceStyle,
  motion,
  theme,
  windowWidth,
}: NativeSearchProps) {
  const headingRef = useRef<View>(null);
  const inputRef = useRef<TextInput>(null);
  const resultRefs = useRef<Record<string, View | null>>({});
  const retryFocusPendingRef = useRef(false);
  const [announcement, setAnnouncement] = useState('');
  const [restoreNotice, setRestoreNotice] = useState('');
  // Windows 只在真正需要落标题时临时授权聚焦；返回搜索恢复原结果时，
  // 标题不得先进入焦点顺序抢走原结果按钮的焦点。
  const [headingFocusable, setHeadingFocusable] = useState(false);
  const compact = windowWidth < 600;

  function focusSearchHeading() {
    setHeadingFocusable(true);
    requestAnimationFrame(() => focusNativeView(headingRef.current));
  }

  const readyCorpus =
    !loading && !error && corpus && corpus.projects.length > 0 ? corpus : null;
  const outcome = useMemo(
    () =>
      readyCorpus
        ? buildUnifiedSearch(readyCorpus, {
            query,
            projectId: scopeProjectId,
          })
        : null,
    [readyCorpus, query, scopeProjectId],
  );

  useEffect(() => {
    if (restore) return undefined;
    setHeadingFocusable(true);
    const frame = requestAnimationFrame(() => {
      focusNativeView(headingRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onExit();
      return true;
    });
    return () => subscription.remove();
  }, [onExit]);

  useEffect(() => {
    if (loading || !retryFocusPendingRef.current || (!corpus && !error)) {
      return undefined;
    }
    retryFocusPendingRef.current = false;
    setHeadingFocusable(true);
    const frame = requestAnimationFrame(() => {
      focusNativeView(headingRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, corpus, error]);

  useEffect(() => {
    if (!outcome || !outcome.query) {
      setAnnouncement('');
      return undefined;
    }
    const timer = setTimeout(() => {
      setAnnouncement(searchResultAnnouncement(outcome));
    }, SEARCH_ANNOUNCEMENT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [outcome]);

  // 查询或范围被用户改变后，旧的“原结果已消失”提示不再适用。
  useEffect(() => {
    setRestoreNotice('');
  }, [query, scopeProjectId]);

  // 从项目顶层返回搜索：等本次重新读取的语料派生结果后，滚回原位置并聚焦原结果。
  // 原结果消失（或聚焦持续失败）则明确播报，焦点留在搜索标题上。
  useEffect(() => {
    if (!restore || loading || error) return undefined;
    const settleMissing = () => {
      // 先真正回到搜索标题所在的顶部，再聚焦；不能保留旧结果的滚动偏移，
      // 否则焦点在屏外标题、画面停在已不存在的结果位置。
      onRestoreScroll?.(0);
      setRestoreNotice(SEARCH_RESTORE_MISSING_MESSAGE);
      focusSearchHeading();
      onRestoreSettled?.(false);
    };
    if (!outcome) {
      // 重新读取成功但已经没有任何可查内容：原结果自然不再存在，落标题并提示。
      settleMissing();
      return undefined;
    }
    const presentKey = restoredSearchResultKey(outcome.items, restore.resultKey);
    if (presentKey === null) {
      settleMissing();
      return undefined;
    }
    onRestoreScroll?.(restore.scrollY);
    const cancel = scheduleSearchArrivalFocus(
      () => focusNativeView(resultRefs.current[presentKey] ?? null),
      (found) => {
        if (found) onRestoreSettled?.(true);
        else settleMissing();
      },
      { scheduler: frameArrivalScheduler },
    );
    return () => {
      cancel();
      // onRestoreSettled(false) 会让父级移除 restore；该清理不能同时取消
      // 刚刚排入的标题聚焦帧，否则缺失回退的焦点会永远不落地。
    };
  }, [restore, loading, error, outcome]);

  function clearQuery() {
    onQueryChange('');
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  function switchToAllProjects() {
    onScopeChange(null);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  let content;
  if (loading) {
    content = (
      <LoadingState
        label={SEARCH_LOADING_LABEL}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
    );
  } else if (error) {
    content = (
      <ErrorState
        title={SEARCH_ERROR_TITLE}
        message={error}
        retryLabel={SEARCH_RETRY_LABEL}
        onRetry={() => {
          retryFocusPendingRef.current = true;
          onRetry();
        }}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
      />
    );
  } else if (!corpus || corpus.projects.length === 0) {
    content = (
      <EmptyState
        title={SEARCH_NO_PROJECTS_TITLE}
        description={SEARCH_NO_PROJECTS_DESCRIPTION}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
    );
  } else if (outcome) {
    const selectedScope = outcome.scopeProjectId;
    const scopeOptions = buildUnifiedSearchScopeOptions(
      corpus.projects,
      Date.now(),
    );
    content = (
      <View style={styles.ready}>
        <View style={styles.controls}>
          <View style={styles.inputRow}>
            <View style={styles.inputGrow}>
              <AppTextField
                ref={inputRef}
                label={SEARCH_INPUT_LABEL}
                placeholder={SEARCH_INPUT_PLACEHOLDER}
                accessibilityHint={SEARCH_INPUT_HINT}
                value={query}
                onChangeText={(value) => onQueryChange(clipUnifiedSearchQuery(value))}
                multiline={false}
                returnKeyType="search"
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect={false}
                appearanceStyle={appearanceStyle}
                colors={colors}
              />
            </View>
            {query.length > 0 ? (
              <AppButton
                label={SEARCH_CLEAR_LABEL}
                variant="text"
                onPress={clearQuery}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            ) : null}
          </View>
          <Text style={[styles.scopeNote, { color: colors.inkSecondary }]}>
            {SEARCH_INPUT_HINT}
          </Text>
          <Text style={[styles.scopeNote, { color: colors.inkSecondary }]}>
            {SEARCH_FIELD_SCOPE_NOTE}
          </Text>
          <View style={styles.scopeBlock}>
            <Text style={[styles.scopeLabel, { color: colors.inkSecondary }]}>
              {SEARCH_SCOPE_LABEL}
            </Text>
            <View style={styles.chipRow}>
              <SearchScopeChip
                label={SEARCH_ALL_PROJECTS_LABEL}
                selected={selectedScope === null}
                onPress={() => onScopeChange(null)}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              {scopeOptions.map((project) => (
                <SearchScopeChip
                  key={project.id}
                  label={project.label}
                  selected={selectedScope === project.id}
                  onPress={() => onScopeChange(project.id)}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              ))}
            </View>
            {outcome.scopeFallback ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.scopeFallback, { color: colors.inkSecondary }]}
              >
                {SEARCH_SCOPE_FALLBACK_MESSAGE}
              </Text>
            ) : null}
          </View>
        </View>

        {!outcome.query ? (
          <EmptyState
            title={SEARCH_EMPTY_QUERY_TITLE}
            description={SEARCH_EMPTY_QUERY_DESCRIPTION}
            appearanceStyle={appearanceStyle}
            theme={theme}
            colors={colors}
          />
        ) : outcome.total === 0 ? (
          <EmptyState
            title={SEARCH_NO_RESULTS_TITLE}
            description={searchNoResultsDescription(selectedScope !== null)}
            action={
              <View style={styles.emptyActions}>
                <AppButton
                  label={SEARCH_CLEAR_LABEL}
                  variant="secondary"
                  onPress={clearQuery}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
                {selectedScope !== null ? (
                  <AppButton
                    label={SEARCH_SWITCH_ALL_LABEL}
                    variant="secondary"
                    onPress={switchToAllProjects}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                ) : null}
              </View>
            }
            appearanceStyle={appearanceStyle}
            theme={theme}
            colors={colors}
          />
        ) : (
          <View style={styles.results}>
            <Text style={[styles.summary, { color: colors.ink }]}>
              {searchSummaryText(outcome)}
            </Text>
            {outcome.groups.map((group) =>
              group.items.length > 0 ? (
                <SurfaceCard
                  key={group.id}
                  appearanceStyle={appearanceStyle}
                  theme={theme}
                  colors={colors}
                  style={styles.groupCard}
                >
                  <View style={styles.groupHeader}>
                    <Text
                      accessibilityRole="header"
                      style={[styles.groupTitle, { color: colors.ink }]}
                    >
                      {group.label}
                    </Text>
                    <Text style={[styles.groupCount, { color: colors.inkSecondary }]}>
                      {searchGroupCountLabel(group.count)}
                    </Text>
                  </View>
                  {group.items.map((result, index) => (
                    <View
                      key={result.key}
                      style={[
                        styles.resultRow,
                        index > 0
                          ? {
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: colors.line,
                            }
                          : null,
                      ]}
                    >
                      <View style={styles.resultMetaRow}>
                        <Badge
                          label={result.kindLabel}
                          appearanceStyle={appearanceStyle}
                          colors={colors}
                        />
                        {result.updatedAt !== null ? (
                          <Text
                            style={[styles.resultTime, { color: colors.inkSecondary }]}
                          >
                            {formatRelativeTime(result.updatedAt, Date.now())}
                          </Text>
                        ) : null}
                      </View>
                      <Text style={[styles.resultTitle, { color: colors.ink }]}>
                        {result.title}
                      </Text>
                      {result.kind !== 'project' ? (
                        <Text
                          style={[styles.resultContext, { color: colors.inkSecondary }]}
                        >
                          {searchResultContext(result)}
                        </Text>
                      ) : null}
                      {result.snippet ? (
                        <Text
                          style={[styles.resultSnippet, { color: colors.inkSecondary }]}
                        >
                          {searchSnippetText(result.snippet)}
                        </Text>
                      ) : null}
                      <AppButton
                        ref={(node) => {
                          resultRefs.current[result.key] = node;
                        }}
                        label={searchOpenActionLabel(result)}
                        accessibilityLabel={searchOpenActionAccessibilityLabel(result)}
                        variant="secondary"
                        onPress={() => onOpenResult(result)}
                        appearanceStyle={appearanceStyle}
                        motion={motion}
                        colors={colors}
                        style={styles.resultAction}
                      />
                    </View>
                  ))}
                  {group.hiddenCount > 0 ? (
                    <Text style={[styles.groupHidden, { color: colors.inkSecondary }]}>
                      {searchGroupHiddenCopy(group.hiddenCount)}
                    </Text>
                  ) : null}
                </SurfaceCard>
              ) : null,
            )}
          </View>
        )}
      </View>
    );
  } else {
    content = (
      <LoadingState
        label={SEARCH_LOADING_LABEL}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
    );
  }

  return (
    <View style={[styles.root, { gap: compact ? space.lg : space.xl }]}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View
            ref={headingRef}
            {...(Platform.OS === 'windows' && headingFocusable ? { focusable: true } : null)}
            accessible
            accessibilityRole="header"
            accessibilityLabel={`${SEARCH_PAGE_EYEBROW}，${SEARCH_PAGE_TITLE}`}
            style={styles.titleBlock}
          >
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[styles.eyebrow, { color: colors.inkSecondary }]}
            >
              {SEARCH_PAGE_EYEBROW}
            </Text>
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[styles.heading, { color: colors.ink }]}
            >
              {SEARCH_PAGE_TITLE}
            </Text>
          </View>
          <AppButton
            label={SEARCH_BACK_LABEL}
            variant="text"
            onPress={onExit}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
        <Text style={[styles.description, { color: colors.inkSecondary }]}>
          {SEARCH_PAGE_DESCRIPTION}
        </Text>
      </View>
      {content}
      <Text accessible accessibilityLiveRegion="polite" style={styles.srOnly}>
        {restoreNotice || announcement}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    maxWidth: layout.readingMaxWidth,
    alignSelf: 'center',
    minWidth: 0,
  },
  header: { gap: space.xs, minWidth: 0 },
  headerTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  titleBlock: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 180,
    gap: space.xxs,
  },
  eyebrow: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  heading: {
    fontSize: typography.pageTitle.size,
    lineHeight: typography.pageTitle.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  description: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  ready: { gap: space.lg, minWidth: 0 },
  controls: { gap: space.sm, minWidth: 0 },
  inputRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: space.xs,
    minWidth: 0,
  },
  inputGrow: { flexGrow: 1, flexBasis: 220, minWidth: 0 },
  scopeNote: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  scopeBlock: { gap: space.xs, minWidth: 0 },
  scopeLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  scopeFallback: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
    minWidth: 0,
  },
  chip: {
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: 1,
  },
  chipText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.xs,
  },
  results: { gap: space.md, minWidth: 0 },
  summary: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  groupCard: { gap: space.md, minWidth: 0 },
  groupHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: space.xs,
    minWidth: 0,
  },
  groupTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  groupCount: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  resultRow: {
    gap: space.xs,
    paddingTop: space.md,
    minWidth: 0,
  },
  resultMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
    minWidth: 0,
  },
  resultTime: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  resultTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  resultContext: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  resultSnippet: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  resultAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  groupHidden: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
  },
});
