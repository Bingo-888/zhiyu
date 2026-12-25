import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, StyleSheet, Text, View } from 'react-native';
import {
  layout,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  formatInsightRange,
  insightAttentionTarget,
  insightErrorFocusTarget,
  insightQuizTarget,
  type InsightEntryTarget,
  type LearningInsights,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import {
  INSIGHT_ATTENTION_EMPTY_COPY,
  INSIGHT_ATTENTION_NOTE,
  INSIGHT_ERROR_FOCUS_EMPTY_COPY,
  INSIGHT_RATING_NOTE,
  INSIGHTS_PAGE_EYEBROW,
  INSIGHTS_PAGE_TITLE,
  INSIGHTS_REPORT_ERROR_TITLE,
  INSIGHTS_RESTORE_MISSING_MESSAGE,
  INSIGHTS_SECTION_TITLES,
  insightAttentionOverflowCopy,
  insightAttentionRows,
  insightBasisNotes,
  insightEntryAccessibilityLabel,
  insightErrorFocusOverflowCopy,
  insightErrorFocusRows,
  insightQuizRows,
  insightQuizSummaryText,
  insightRatingRows,
  insightsDueCopy,
  insightsRecordCopy,
} from './insights-copy';
import {
  restoredInsightsEntryKey,
  type NativeInsightsRestore,
} from './insights-session';
import {
  scheduleSearchArrivalFocus,
  type ArrivalFocusScheduler,
} from './search-arrival-native';
import type { ThemeColors } from './theme';
import {
  AppButton,
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  SurfaceCard,
} from './ui';

const frameArrivalScheduler: ArrivalFocusScheduler = (run) => {
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
};

type ReportProps = {
  data: LearningInsights;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  onOpenEntry?: (target: InsightEntryTarget) => void;
  entryRefs: { current: Record<string, View | null> };
};

function SectionTitle({ title, colors }: { title: string; colors: ThemeColors }) {
  return (
    <Text
      accessibilityRole="header"
      style={[insightsStyles.sectionTitle, { color: colors.ink }]}
    >
      {title}
    </Text>
  );
}

function RecordSection({
  data,
  appearanceStyle,
  theme,
  colors,
}: Pick<ReportProps, 'data' | 'appearanceStyle' | 'theme' | 'colors'>) {
  const copy = insightsRecordCopy(data);
  if (copy.kind === 'no-projects') {
    return (
      <View style={insightsStyles.sectionStack}>
        <SectionTitle title={INSIGHTS_SECTION_TITLES.record} colors={colors} />
        <EmptyState
          title={copy.title}
          description={copy.description}
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
        />
      </View>
    );
  }
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={insightsStyles.card}
    >
      <SectionTitle title={INSIGHTS_SECTION_TITLES.record} colors={colors} />
      <Text style={[insightsStyles.body, { color: colors.ink }]}>{copy.text}</Text>
    </SurfaceCard>
  );
}

function RatingSection({
  data,
  appearanceStyle,
  theme,
  colors,
}: Pick<ReportProps, 'data' | 'appearanceStyle' | 'theme' | 'colors'>) {
  const tokens = styleTokens[appearanceStyle];
  const rows = insightRatingRows(data.review);
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={insightsStyles.card}
    >
      <SectionTitle title={INSIGHTS_SECTION_TITLES.ratings} colors={colors} />
      <View style={insightsStyles.rows}>
        {rows.map((row) => (
          <View
            key={row.key}
            style={[
              insightsStyles.ratingRow,
              { backgroundColor: colors.inset, borderRadius: tokens.radii.inset },
            ]}
          >
            <Text style={[insightsStyles.ratingText, { color: colors.ink }]}>{row.text}</Text>
          </View>
        ))}
      </View>
      <Text style={[insightsStyles.note, { color: colors.inkSecondary }]}>
        {INSIGHT_RATING_NOTE}
      </Text>
    </SurfaceCard>
  );
}

function AttentionSection({
  data,
  appearanceStyle,
  motion,
  theme,
  colors,
  onOpenEntry,
  entryRefs,
}: ReportProps) {
  const tokens = styleTokens[appearanceStyle];
  const rows = insightAttentionRows(data.review.attentionCards);
  const overflow = insightAttentionOverflowCopy(
    data.review.attentionTotal,
    rows.length,
  );
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={insightsStyles.card}
    >
      <SectionTitle title={INSIGHTS_SECTION_TITLES.attention} colors={colors} />
      {rows.length === 0 ? (
        <Text style={[insightsStyles.body, { color: colors.ink }]}>
          {INSIGHT_ATTENTION_EMPTY_COPY}
        </Text>
      ) : (
        <View style={insightsStyles.rows}>
          {rows.map((row, index) => {
            const sourceCard = data.review.attentionCards[index];
            const target = sourceCard ? insightAttentionTarget(sourceCard) : null;
            return (
              <View
                key={row.cardId}
                style={[
                  insightsStyles.itemBox,
                  { backgroundColor: colors.inset, borderRadius: tokens.radii.inset },
                ]}
              >
                <Text style={[insightsStyles.itemTitle, { color: colors.ink }]}>
                  {row.front}
                </Text>
                <Text style={[insightsStyles.meta, { color: colors.inkSecondary }]}>
                  {row.context}
                </Text>
                <Text style={[insightsStyles.counts, { color: colors.ink }]}>
                  {row.counts}
                </Text>
                {onOpenEntry && target ? (
                  <AppButton
                    ref={(node) => {
                      entryRefs.current[target.key] = node;
                    }}
                    label={target.actionLabel}
                    accessibilityLabel={insightEntryAccessibilityLabel(target.actionLabel, row.front)}
                    variant="text"
                    onPress={() => onOpenEntry(target)}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                    style={insightsStyles.entryAction}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      )}
      {!!overflow && (
        <Text style={[insightsStyles.meta, { color: colors.inkSecondary }]}>{overflow}</Text>
      )}
      <Text style={[insightsStyles.note, { color: colors.inkSecondary }]}>
        {INSIGHT_ATTENTION_NOTE}
      </Text>
    </SurfaceCard>
  );
}

function QuizSection({
  data,
  appearanceStyle,
  motion,
  theme,
  colors,
  onOpenEntry,
  entryRefs,
}: ReportProps) {
  const tokens = styleTokens[appearanceStyle];
  const summary = insightQuizSummaryText(data.quiz);
  const rows = insightQuizRows(data.quiz.quizzes, data.range);
  const hasRetainedInRange = data.quiz.retainedAttemptsInRange > 0;
  const errorRows = insightErrorFocusRows(data.quiz.errorFocus);
  const errorOverflow = insightErrorFocusOverflowCopy(
    data.quiz.errorFocusTotal,
    errorRows.length,
  );
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={insightsStyles.card}
    >
      <SectionTitle title={INSIGHTS_SECTION_TITLES.quiz} colors={colors} />
      <Text style={[insightsStyles.body, { color: colors.ink }]}>{summary}</Text>
      {rows.map((row, index) => {
        const sourceQuiz = data.quiz.quizzes[index];
        const target = sourceQuiz ? insightQuizTarget(sourceQuiz) : null;
        return (
          <View
            key={row.quizId}
            style={[
              insightsStyles.itemBox,
              { backgroundColor: colors.inset, borderRadius: tokens.radii.inset },
            ]}
          >
            <Text style={[insightsStyles.itemTitle, { color: colors.ink }]}>
              {row.quizTitle}
            </Text>
            <Text style={[insightsStyles.meta, { color: colors.inkSecondary }]}>
              {row.context}
            </Text>
            <Text style={[insightsStyles.body, { color: colors.ink }]}>{row.latestText}</Text>
            <Text style={[insightsStyles.body, { color: colors.ink }]}>{row.bestText}</Text>
            <Text style={[insightsStyles.meta, { color: colors.inkSecondary }]}>
              {row.retainedText}
            </Text>
            {row.incompleteText ? (
              <Text style={[insightsStyles.meta, { color: colors.inkSecondary }]}>
                {row.incompleteText}
              </Text>
            ) : null}
            {onOpenEntry && target ? (
              <AppButton
                ref={(node) => {
                  entryRefs.current[target.key] = node;
                }}
                label={target.actionLabel}
                accessibilityLabel={insightEntryAccessibilityLabel(target.actionLabel, row.quizTitle)}
                variant="text"
                onPress={() => onOpenEntry(target)}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
                style={insightsStyles.entryAction}
              />
            ) : null}
          </View>
        );
      })}
      {hasRetainedInRange && (
        <View
          style={[
            insightsStyles.subSection,
            { borderTopColor: colors.line },
          ]}
        >
          <Text
            accessibilityRole="header"
            style={[insightsStyles.subTitle, { color: colors.ink }]}
          >
            {INSIGHTS_SECTION_TITLES.errorFocus}
          </Text>
          {errorRows.length === 0 ? (
            <Text style={[insightsStyles.body, { color: colors.ink }]}>
              {INSIGHT_ERROR_FOCUS_EMPTY_COPY}
            </Text>
          ) : (
            <View style={insightsStyles.rows}>
              {errorRows.map((row, index) => {
                const sourceError = data.quiz.errorFocus[index];
                const target = sourceError ? insightErrorFocusTarget(sourceError) : null;
                return (
                  <View
                    key={row.key}
                    style={[
                      insightsStyles.itemBox,
                      { backgroundColor: colors.inset, borderRadius: tokens.radii.inset },
                    ]}
                  >
                    <Text style={[insightsStyles.itemTitle, { color: colors.ink }]}>
                      {row.prompt}
                    </Text>
                    <View style={insightsStyles.metaRow}>
                      <Badge
                        label={row.typeLabel}
                        appearanceStyle={appearanceStyle}
                        colors={colors}
                      />
                      <Text
                        style={[
                          insightsStyles.meta,
                          insightsStyles.metaGrow,
                          { color: colors.inkSecondary },
                        ]}
                      >
                        {row.context}
                      </Text>
                    </View>
                    <Text style={[insightsStyles.body, { color: colors.ink }]}>
                      {row.counts}
                    </Text>
                    <Text style={[insightsStyles.body, { color: colors.ink }]}>
                      {row.wrongSelections}
                    </Text>
                    <Text style={[insightsStyles.meta, { color: colors.inkSecondary }]}>
                      {row.correctAnswer}
                    </Text>
                    {onOpenEntry && target ? (
                      <AppButton
                        ref={(node) => {
                          entryRefs.current[target.key] = node;
                        }}
                        label={target.actionLabel}
                        accessibilityLabel={insightEntryAccessibilityLabel(target.actionLabel, row.prompt)}
                        variant="text"
                        onPress={() => onOpenEntry(target)}
                        appearanceStyle={appearanceStyle}
                        motion={motion}
                        colors={colors}
                        style={insightsStyles.entryAction}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
          {!!errorOverflow && (
            <Text style={[insightsStyles.meta, { color: colors.inkSecondary }]}>
              {errorOverflow}
            </Text>
          )}
        </View>
      )}
    </SurfaceCard>
  );
}

function DueSection({
  data,
  appearanceStyle,
  theme,
  colors,
}: Pick<ReportProps, 'data' | 'appearanceStyle' | 'theme' | 'colors'>) {
  const copy = insightsDueCopy(data.due);
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={insightsStyles.card}
    >
      <SectionTitle title={INSIGHTS_SECTION_TITLES.due} colors={colors} />
      {copy.lines.map((line, index) => (
        <Text key={`${index}-${line}`} style={[insightsStyles.body, { color: colors.ink }]}>
          {line}
        </Text>
      ))}
      {copy.days.length > 0 && (
        <View style={insightsStyles.days}>
          {copy.days.map((day) => (
            <Text
              key={day.key}
              style={[insightsStyles.dayText, { color: colors.ink }]}
            >
              {day.text}
            </Text>
          ))}
        </View>
      )}
      {!!copy.suspendedNote && (
        <Text style={[insightsStyles.note, { color: colors.inkSecondary }]}>
          {copy.suspendedNote}
        </Text>
      )}
      <Text style={[insightsStyles.note, { color: colors.inkSecondary }]}>
        {copy.disclaimer}
      </Text>
    </SurfaceCard>
  );
}

function BasisSection({
  data,
  appearanceStyle,
  theme,
  colors,
}: Pick<ReportProps, 'data' | 'appearanceStyle' | 'theme' | 'colors'>) {
  const notes = insightBasisNotes(data.range);
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={insightsStyles.card}
    >
      <SectionTitle title={INSIGHTS_SECTION_TITLES.basis} colors={colors} />
      {notes.map((note) => (
        <Text
          key={note}
          style={[insightsStyles.note, { color: colors.inkSecondary }]}
        >
          {note}
        </Text>
      ))}
    </SurfaceCard>
  );
}

function InsightsReport({
  data,
  appearanceStyle,
  motion,
  theme,
  colors,
  onOpenEntry,
  entryRefs,
}: ReportProps) {
  return (
    <View style={insightsStyles.report}>
      <RecordSection
        data={data}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
      {data.review.totalReviews > 0 && (
        <RatingSection
          data={data}
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
        />
      )}
      {data.review.totalReviews > 0 && (
        <AttentionSection
          data={data}
          appearanceStyle={appearanceStyle}
          motion={motion}
          theme={theme}
          colors={colors}
          onOpenEntry={onOpenEntry}
          entryRefs={entryRefs}
        />
      )}
      <QuizSection
        data={data}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        onOpenEntry={onOpenEntry}
        entryRefs={entryRefs}
      />
      <DueSection
        data={data}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
      <BasisSection
        data={data}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
    </View>
  );
}

export type NativeInsightsProps = {
  data: LearningInsights | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onExit: () => void;
  onOpenEntry?: (target: InsightEntryTarget) => void;
  restore?: NativeInsightsRestore | null;
  onRestoreScroll?: (offset: number) => void;
  onRestoreSettled?: (found: boolean) => void;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
};





export function NativeInsights({
  data,
  loading,
  error,
  onRetry,
  onExit,
  onOpenEntry,
  restore,
  onRestoreScroll,
  onRestoreSettled,
  colors,
  appearanceStyle,
  motion,
  theme,
  windowWidth,
}: NativeInsightsProps) {
  const headingRef = useRef<View>(null);
  const entryRefs = useRef<Record<string, View | null>>({});
  const retryFocusPendingRef = useRef(false);
  const [restoreNotice, setRestoreNotice] = useState('');
  const [headingFocusable, setHeadingFocusable] = useState(false);
  const compact = windowWidth < 600;

  const availableEntryKeys = useMemo(() => {
    if (!data) return [];
    const keys: string[] = [];
    for (const card of data.review.attentionCards) {
      const target = insightAttentionTarget(card);
      if (target) keys.push(target.key);
    }
    for (const quiz of data.quiz.quizzes) {
      const target = insightQuizTarget(quiz);
      if (target) keys.push(target.key);
    }
    for (const entry of data.quiz.errorFocus) {
      const target = insightErrorFocusTarget(entry);
      if (target) keys.push(target.key);
    }
    return keys;
  }, [data]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      focusNativeView(headingRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, []);




  useEffect(() => {
    if (loading || !retryFocusPendingRef.current || (!data && !error)) return undefined;
    retryFocusPendingRef.current = false;
    const frame = requestAnimationFrame(() => {
      focusNativeView(headingRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, data, error]);

  useEffect(() => {
    if (!restore || loading || error) return undefined;
    const settleMissing = () => {
      onRestoreScroll?.(0);
      setRestoreNotice(INSIGHTS_RESTORE_MISSING_MESSAGE);
      setHeadingFocusable(true);
      requestAnimationFrame(() => focusNativeView(headingRef.current));
      onRestoreSettled?.(false);
    };
    if (!data) {
      settleMissing();
      return undefined;
    }
    const presentKey = restoredInsightsEntryKey(availableEntryKeys, restore.entryKey);
    if (presentKey === null) {
      settleMissing();
      return undefined;
    }
    onRestoreScroll?.(restore.scrollY);
    const cancel = scheduleSearchArrivalFocus(
      () => focusNativeView(entryRefs.current[presentKey] ?? null),
      (found) => {
        if (found) onRestoreSettled?.(true);
        else settleMissing();
      },
      { scheduler: frameArrivalScheduler },
    );
    return () => {
      cancel();
    };
  }, [restore, loading, error, data, availableEntryKeys]);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onExit();
      return true;
    });
    return () => subscription.remove();
  }, [onExit]);

  const rangeLine = data
    ? `本周至今 · ${formatInsightRange(data.range)}`
    : '本周至今 · 按设备本地时间统计';

  let content;
  if (loading) {
    content = (
      <LoadingState
        label="正在整理本周复盘…"
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
    );
  } else if (error) {
    content = (
      <ErrorState
        title={INSIGHTS_REPORT_ERROR_TITLE}
        message={error}
        retryLabel="重试读取"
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
  } else if (data) {
    content = (
      <InsightsReport
        data={data}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        onOpenEntry={onOpenEntry}
        entryRefs={entryRefs}
      />
    );
  } else {
    content = (
      <LoadingState
        label="正在整理本周复盘…"
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
    );
  }

  return (
    <View
      style={[
        insightsStyles.root,
        { gap: compact ? space.lg : space.xl },
      ]}
    >
      <View style={insightsStyles.header}>
        <View style={insightsStyles.headerTop}>
          <View
            ref={headingRef}
            accessible
            focusable={headingFocusable}
            accessibilityRole="header"
            accessibilityLabel={`${INSIGHTS_PAGE_EYEBROW}，${INSIGHTS_PAGE_TITLE}`}
            style={insightsStyles.titleBlock}
          >
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[insightsStyles.eyebrow, { color: colors.inkSecondary }]}
            >
              {INSIGHTS_PAGE_EYEBROW}
            </Text>
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[insightsStyles.heading, { color: colors.ink }]}
            >
              {INSIGHTS_PAGE_TITLE}
            </Text>
          </View>
          <AppButton
            label="返回项目"
            variant="text"
            onPress={onExit}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
        <Text style={[insightsStyles.range, { color: colors.inkSecondary }]}>
          {rangeLine}
        </Text>
        {Boolean(restoreNotice) && (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={[insightsStyles.meta, { color: colors.inkSecondary }]}
          >
            {restoreNotice}
          </Text>
        )}
      </View>
      {content}
    </View>
  );
}

const insightsStyles = StyleSheet.create({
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
  range: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  report: { gap: space.lg, minWidth: 0 },
  sectionStack: { gap: space.sm, minWidth: 0 },
  card: { gap: space.md, minWidth: 0 },
  sectionTitle: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  subSection: {
    gap: space.sm,
    minWidth: 0,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  subTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  body: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  meta: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  note: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  rows: { gap: space.sm, minWidth: 0 },
  ratingRow: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    minWidth: 0,
  },
  ratingText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  itemBox: {
    padding: space.sm,
    gap: space.xs,
    minWidth: 0,
  },
  itemTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  counts: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
    minWidth: 0,
  },
  metaGrow: { flexGrow: 1, flexShrink: 1, minWidth: 140 },
  entryAction: { alignSelf: 'flex-start' },
  days: { gap: space.xxs, minWidth: 0 },
  dayText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
});
