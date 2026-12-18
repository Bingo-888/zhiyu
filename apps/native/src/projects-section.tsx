import { useRef, type RefObject } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  formatProjectDeletionLines,
  formatRelativeTime,
  MAX_PROJECT_TITLE_LENGTH,
  type Project,
  type ProjectDeletionSummary,
  type ProjectOverview,
  type ProjectRepository,
  type LearningInsights,
  type TodayReviewQueue,
} from '@zhiyu/storage';
import { shape, space, styleTokens, typography, type DesignMotion, type DesignStyle } from '@zhiyu/design';
import { FeedbackPressable } from './feedback';
import { insightsEntryCopy } from './insights-copy';
import type { ThemeColors } from './theme';
import { todayCueCopy } from './today-cue';
import {
  AppButton,
  AppModal,
  AppTextField,
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  SurfaceCard,
  TideProgress,
} from './ui';

export type ProjectDialogState =
  | { kind: 'closed' }
  | { kind: 'create'; title: string; error: string }
  | { kind: 'rename'; project: Project; title: string; error: string }
  | { kind: 'delete'; summary: ProjectDeletionSummary; acknowledged: boolean; error: string };

interface ProjectCardProps {
  overview: ProjectOverview;
  columns: number;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  onOpen: (project: Project) => void;
  onRename: (project: Project, trigger: View | null) => void;
  onDelete: (project: Project, trigger: View | null) => void;
}

function ProjectCard({
  overview,
  columns,
  appearanceStyle,
  motion,
  theme,
  colors,
  onOpen,
  onRename,
  onDelete,
}: ProjectCardProps) {
  const renameRef = useRef<View>(null);
  const deleteRef = useRef<View>(null);
  const tokens = styleTokens[appearanceStyle];
  const { project } = overview;
  const relative = formatRelativeTime(overview.recentActivityAt, Date.now()) || '—';
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={[
        projectStyles.card,
        { flexGrow: 1, flexBasis: columns === 1 ? '100%' : columns === 2 ? '46%' : '30%' },
      ]}
    >
      <FeedbackPressable
        feedbackStyle={appearanceStyle}
        motion={motion}
        rippleColor={colors.ripple}
        accessibilityRole="button"
        accessibilityLabel={project.title}
        accessibilityHint="打开项目"
        onPress={() => onOpen(project)}
        onAccessibilityTap={() => onOpen(project)}
        style={{
          alignSelf: 'flex-start',
          minWidth: tokens.density.minTarget,
          minHeight: tokens.density.minTarget,
          justifyContent: 'center',
          borderRadius: tokens.radii.inset,
        }}
        contentStyle={{ alignSelf: 'flex-start' }}
      >
        <Text style={[projectStyles.cardTitle, { color: colors.ink }]}>{project.title}</Text>
      </FeedbackPressable>

      <TideProgress
        done={overview.completedTasks}
        total={overview.totalTasks}
        appearanceStyle={appearanceStyle}
        colors={colors}
      />

      <View style={projectStyles.badgeRow}>
        <Badge
          label={`资料 ${overview.sourceCount}`}
          appearanceStyle={appearanceStyle}
          colors={colors}
        />
        <Badge
          label={`章节 ${overview.chapterCount}`}
          appearanceStyle={appearanceStyle}
          colors={colors}
        />
        <Badge
          label={`到期卡片 ${overview.dueCardCount}`}
          tone={overview.dueCardCount > 0 ? 'accent' : 'neutral'}
          appearanceStyle={appearanceStyle}
          colors={colors}
        />
      </View>

      <Text style={[projectStyles.activity, { color: colors.inkSecondary }]}>
        最近活动 {relative}
      </Text>

      <View style={projectStyles.cardActions}>
        <AppButton
          ref={renameRef}
          label="重命名"
          accessibilityLabel={`重命名 ${project.title}`}
          variant="text"
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          onPress={() => onRename(project, renameRef.current)}
          style={projectStyles.manageButton}
        />
        <AppButton
          ref={deleteRef}
          label="删除"
          accessibilityLabel={`删除 ${project.title}`}
          variant="dangerText"
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          onPress={() => onDelete(project, deleteRef.current)}
          style={projectStyles.manageButton}
        />
      </View>
    </SurfaceCard>
  );
}

function TodayCue({
  queue,
  appearanceStyle,
  motion,
  theme,
  colors,
  onStart,
}: {
  queue: TodayReviewQueue;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  onStart: () => void;
}) {
  const copy = todayCueCopy(queue);
  if (copy.due) {
    return (
      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={[
          projectStyles.todayCue,
          { backgroundColor: colors.accentSoft, borderColor: colors.accent },
        ]}
      >
        <Text style={[projectStyles.todayEyebrow, { color: colors.accent }]}>
          {copy.eyebrow}
        </Text>
        <Text
          accessibilityRole="header"
          style={[projectStyles.todayTitle, { color: colors.ink }]}
        >
          {copy.title}
        </Text>
        <Text style={[projectStyles.todayDetail, { color: colors.inkSecondary }]}>
          {copy.detail}
        </Text>
        <View style={projectStyles.todayProjects}>
          {queue.projects.map((row) => (
            <Badge
              key={row.projectId}
              label={`${row.projectTitle} ${row.dueCount} 张`}
              appearanceStyle={appearanceStyle}
              colors={colors}
            />
          ))}
        </View>
        <View style={projectStyles.todayAction}>
          <AppButton
            label="开始今日复习"
            variant="primary"
            onPress={onStart}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
      </SurfaceCard>
    );
  }
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={projectStyles.todayCue}
    >
      <Text style={[projectStyles.todayEyebrow, { color: colors.inkSecondary }]}>
        {copy.eyebrow}
      </Text>
      <Text
        accessibilityRole="header"
        style={[projectStyles.todayClearTitle, { color: colors.ink }]}
      >
        {copy.title}
      </Text>
      <Text style={[projectStyles.todayDetail, { color: colors.inkSecondary }]}>
        {copy.detail}
      </Text>
    </SurfaceCard>
  );
}

function InsightsCue({
  data,
  loading,
  error,
  onOpen,
  onRetry,
  appearanceStyle,
  motion,
  colors,
}: {
  data: LearningInsights | null;
  loading: boolean;
  error: string;
  onOpen: () => void;
  onRetry: () => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
}) {
  const copy = insightsEntryCopy(data, loading, error);
  return (
    <View style={projectStyles.insightsCue}>
      <AppButton
        label={copy.label}
        variant="text"
        onPress={onOpen}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
        style={projectStyles.insightsEntryButton}
      />
      {copy.state === 'loading' ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[projectStyles.insightsMeta, { color: colors.inkSecondary }]}
        >
          {copy.message}
        </Text>
      ) : copy.state === 'error' ? (
        <View style={projectStyles.insightsErrorRow}>
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={[projectStyles.insightsErrorText, { color: colors.ink }]}
          >
            {copy.errorMessage}
          </Text>
          <AppButton
            label="重试本周复盘"
            onPress={onRetry}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
      ) : (
        <Text
          accessibilityLiveRegion="polite"
          style={[projectStyles.insightsMeta, { color: colors.inkSecondary }]}
        >
          {copy.message}
        </Text>
      )}
    </View>
  );
}

interface ProjectsSectionProps {
  repo: ProjectRepository | null;
  unavailableReason: string;
  status: 'loading' | 'ready' | 'error';
  overviews: ProjectOverview[];
  loadError: string;
  onRetryLoad: () => void;
  todayQueue: TodayReviewQueue | null;
  todayLoading: boolean;
  todayError: string;
  onRetryToday: () => void;
  onStartToday: () => void;
  insightsData: LearningInsights | null;
  insightsLoading: boolean;
  insightsError: string;
  onOpenInsights: () => void;
  onRetryInsights: () => void;
  onOpenSearch: () => void;
  dialog: ProjectDialogState;
  dialogOpen: boolean;
  busy: boolean;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  windowWidth: number;
  windowHeight: number;
  returnFocusRef: RefObject<View | null>;
  onOpen: (project: Project) => void;
  onCreate: (trigger: View | null) => void;
  onRename: (project: Project, trigger: View | null) => void;
  onDelete: (project: Project, trigger: View | null) => void;
  onCloseDialog: () => void;
  onDialogClosed: () => void;
  onDialogChange: (next: ProjectDialogState) => void;
  onSubmitDialog: () => void;
}

export function ProjectsSection({
  repo,
  unavailableReason,
  status,
  overviews,
  loadError,
  onRetryLoad,
  todayQueue,
  todayLoading,
  todayError,
  onRetryToday,
  onStartToday,
  insightsData,
  insightsLoading,
  insightsError,
  onOpenInsights,
  onRetryInsights,
  onOpenSearch,
  dialog,
  dialogOpen,
  busy,
  appearanceStyle,
  motion,
  theme,
  colors,
  windowWidth,
  windowHeight,
  returnFocusRef,
  onOpen,
  onCreate,
  onRename,
  onDelete,
  onCloseDialog,
  onDialogClosed,
  onDialogChange,
  onSubmitDialog,
}: ProjectsSectionProps) {
  const inputRef = useRef<TextInput>(null);
  const checkboxRef = useRef<View>(null);
  const emptyCreateRef = useRef<View>(null);
  const columns = windowWidth >= 1008 ? 3 : windowWidth >= 600 ? 2 : 1;
  const deletionLines = dialog.kind === 'delete' ? formatProjectDeletionLines(dialog.summary) : [];
  const dialogTitle =
    dialog.kind === 'create'
      ? '新建项目'
      : dialog.kind === 'rename'
        ? '重命名项目'
        : dialog.kind === 'delete'
          ? '删除项目'
          : '';

  let content;
  if (status === 'loading') {
    content = (
      <LoadingState
        label="正在加载项目列表…"
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
      />
    );
  } else if (status === 'error') {
    content = (
      <ErrorState
        title="无法加载项目列表"
        message={loadError || '读取本地项目时出现问题。'}
        onRetry={onRetryLoad}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
      />
    );
  } else if (!repo) {
    content = (
      <EmptyState
        title="暂无项目"
        description={unavailableReason || '当前环境无法打开本地数据库。'}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        action={
          <AppButton
            label="重试"
            onPress={onRetryLoad}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        }
      />
    );
  } else if (overviews.length === 0) {
    content = (
      <EmptyState
        title="暂无项目"
        description="从一个学习目标开始：新建项目后，你可以把资料、章节、抽认卡和测验放在一起。"
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        action={
          <AppButton
            ref={emptyCreateRef}
            label="新建项目"
            variant="primary"
            onPress={() => onCreate(emptyCreateRef.current)}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        }
      />
    );
  } else {
    content = (
      <View style={projectStyles.grid}>
        {overviews.map((overview) => (
          <ProjectCard
            key={overview.project.id}
            overview={overview}
            columns={columns}
            appearanceStyle={appearanceStyle}
            motion={motion}
            theme={theme}
            colors={colors}
            onOpen={onOpen}
            onRename={onRename}
            onDelete={onDelete}
          />
        ))}
      </View>
    );
  }

  const errorBanner =
    status === 'ready' && Boolean(loadError) ? (
      <View
        accessibilityLiveRegion="polite"
        style={[
          projectStyles.inlineError,
          {
            borderColor: colors.danger,
            backgroundColor: colors.dangerSoft,
            borderRadius: styleTokens[appearanceStyle].radii.inset,
          },
        ]}
      >
        <Text style={[projectStyles.inlineErrorText, { color: colors.ink }]}>{loadError}</Text>
        <AppButton
          label="重试"
          onPress={onRetryLoad}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
      </View>
    ) : null;

  const showToday = status === 'ready' && overviews.length > 0;
  const todayRegion = showToday ? (
    todayError ? (
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          projectStyles.inlineError,
          {
            borderColor: colors.danger,
            backgroundColor: colors.dangerSoft,
            borderRadius: styleTokens[appearanceStyle].radii.inset,
          },
        ]}
      >
        <Text style={[projectStyles.inlineErrorText, { color: colors.ink }]}>
          无法读取今日复习：{todayError}
        </Text>
        <AppButton
          label="重试今日复习"
          onPress={onRetryToday}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
      </View>
    ) : todayQueue ? (
      <TodayCue
        queue={todayQueue}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        onStart={onStartToday}
      />
    ) : todayLoading ? (
      <Text
        accessibilityLiveRegion="polite"
        style={[projectStyles.todayLoading, { color: colors.inkSecondary }]}
      >
        正在汇总今日复习…
      </Text>
    ) : null
  ) : null;

  const showInsights = status === 'ready' && overviews.length > 0;
  const insightsRegion = showInsights ? (
    <InsightsCue
      data={insightsData}
      loading={insightsLoading}
      error={insightsError}
      onOpen={onOpenInsights}
      onRetry={onRetryInsights}
      appearanceStyle={appearanceStyle}
      motion={motion}
      colors={colors}
    />
  ) : null;

  const showSearch = status === 'ready' && overviews.length > 0;
  const searchRegion = showSearch ? (
    <View style={projectStyles.searchCue}>
      <AppButton
        label="查找学习内容"
        accessibilityHint="搜索项目、卡片、测验、资料和摘录"
        variant="text"
        onPress={onOpenSearch}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
        style={projectStyles.searchEntryButton}
      />
    </View>
  ) : null;

  return (
    <>
      {errorBanner}
      {todayRegion}
      {insightsRegion}
      {searchRegion}
      {content}
      <AppModal
        visible={dialogOpen}
        title={dialogTitle}
        onRequestClose={onCloseDialog}
        onClosed={onDialogClosed}
        busy={busy}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        initialFocusRef={dialog.kind === 'delete' ? checkboxRef : inputRef}
        returnFocusRef={returnFocusRef}
        actions={
          dialog.kind !== 'closed' ? (
            <>
              <AppButton
                label="取消"
                onPress={onCloseDialog}
                disabled={busy}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              {dialog.kind === 'delete' ? (
                <AppButton
                  label="确认删除"
                  variant="danger"
                  busy={busy}
                  busyLabel="正在删除…"
                  disabled={!dialog.acknowledged || busy}
                  onPress={onSubmitDialog}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              ) : (
                <AppButton
                  label={dialog.kind === 'create' ? '创建' : '保存'}
                  variant="primary"
                  busy={busy}
                  busyLabel={dialog.kind === 'create' ? '正在创建…' : '正在保存…'}
                  onPress={onSubmitDialog}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              )}
            </>
          ) : undefined
        }
      >
        {dialog.kind === 'create' || dialog.kind === 'rename' ? (
          <AppTextField
            ref={inputRef}
            label="项目名称"
            placeholder="例如：线性代数、英语精读"
            maxLength={MAX_PROJECT_TITLE_LENGTH}
            value={dialog.title}
            error={dialog.error || undefined}
            editable={!busy}
            onChangeText={(text) => onDialogChange({ ...dialog, title: text, error: '' })}
            returnKeyType="done"
            onSubmitEditing={onSubmitDialog}
            autoCorrect={false}
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
        ) : dialog.kind === 'delete' ? (
          <View style={projectStyles.deleteBody}>
            <Text style={[projectStyles.deleteText, { color: colors.ink }]}>
              删除项目「{dialog.summary.project.title}」后，以下内容会从本机永久移除，且无法恢复。
            </Text>
            {deletionLines.length > 0 ? (
              <View style={projectStyles.deleteList}>
                <Text style={[projectStyles.deleteText, { color: colors.ink, fontWeight: '600' }]}>
                  将同时删除：
                </Text>
                {deletionLines.map((line) => (
                  <View key={line} style={projectStyles.deleteRow}>
                    <View style={[projectStyles.deleteBullet, { backgroundColor: colors.inkSecondary }]} />
                    <Text style={[projectStyles.deleteLine, { color: colors.inkSecondary }]}>
                      {line}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={[projectStyles.deleteLine, { color: colors.inkSecondary }]}>
                该项目暂无关联学习记录。
              </Text>
            )}
            <FeedbackPressable
              ref={checkboxRef}
              feedbackStyle={appearanceStyle}
              motion={motion}
              rippleColor={colors.ripple}
              accessibilityRole="checkbox"
              accessibilityLabel="我已知晓，删除后无法恢复"
              accessibilityState={{ checked: dialog.acknowledged, disabled: busy }}
              disabled={busy}
              onPress={() =>
                onDialogChange({ ...dialog, acknowledged: !dialog.acknowledged, error: '' })
              }
              onAccessibilityTap={busy ? undefined : () =>
                onDialogChange({ ...dialog, acknowledged: !dialog.acknowledged, error: '' })
              }
              style={projectStyles.checkRow}
              contentStyle={projectStyles.checkContent}
            >
              <View
                style={[
                  projectStyles.checkbox,
                  {
                    borderColor: dialog.acknowledged ? colors.accent : colors.controlBorder,
                    backgroundColor: dialog.acknowledged ? colors.accent : 'transparent',
                  },
                ]}
              >
                {dialog.acknowledged ? (
                  <Text accessible={false} style={[projectStyles.checkGlyph, { color: colors.onAccent }]}>
                    ✓
                  </Text>
                ) : null}
              </View>
              <Text style={[projectStyles.checkLabel, { color: colors.ink }]}>
                我已知晓，删除后无法恢复
              </Text>
            </FeedbackPressable>
            {Boolean(dialog.error) && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[projectStyles.dialogError, { color: colors.danger }]}
              >
                {dialog.error}
              </Text>
            )}
          </View>
        ) : null}
      </AppModal>
    </>
  );
}

const projectStyles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, alignItems: 'stretch' },
  card: { gap: space.sm, minWidth: 0 },
  cardTitle: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  activity: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
  },
  cardActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xxs, marginStart: -space.xs },
  manageButton: { paddingHorizontal: space.sm },
  inlineError: {
    borderWidth: 1,
    padding: space.sm,
    gap: space.xs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inlineErrorText: {
    flexShrink: 1,
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  todayCue: { gap: space.xs, minWidth: 0 },
  todayEyebrow: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  todayTitle: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  todayClearTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  todayDetail: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  todayProjects: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
    marginTop: space.xxs,
  },
  todayAction: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginTop: space.xs,
  },
  todayLoading: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '500',
  },
  insightsCue: { gap: space.xxs, alignItems: 'flex-start', minWidth: 0 },
  insightsEntryButton: { alignSelf: 'flex-start' },
  searchCue: { alignItems: 'flex-start', minWidth: 0 },
  searchEntryButton: { alignSelf: 'flex-start' },
  insightsMeta: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  insightsErrorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
    minWidth: 0,
  },
  insightsErrorText: {
    flexShrink: 1,
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  deleteBody: { gap: space.sm },
  deleteText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
  },
  deleteList: { gap: space.xxs },
  deleteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  deleteBullet: { width: 5, height: 5, borderRadius: shape.circle, marginTop: 7 },
  deleteLine: {
    flexShrink: 1,
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
  },
  checkRow: { justifyContent: 'center', minHeight: 48 },
  checkContent: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: shape.checkbox,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkGlyph: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '700',
  },
  checkLabel: {
    flexShrink: 1,
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  dialogError: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
});
