import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  findNodeHandle,
} from 'react-native';
import {
  motionTokens,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  buildProjectSources,
  sourceCoverImageError,
  sourceDeletionSummary,
  type SearchArrival,
  type SourceCoverImageError,
  type ProjectRepository,
  type ProjectSourceItem,
  type Workspace,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { FeedbackPressable } from './feedback';
import { generate } from './materials';
import {
  scheduleSearchArrivalFocus,
  searchArrivalHighlight,
  sourceArrivalExists,
  type ArrivalFocusScheduler,
} from './search-arrival-native';
import { material } from './storage';
import type { ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  Badge,
  EmptyState,
  SurfaceCard,
} from './ui';

const arrivalFrameScheduler: ArrivalFocusScheduler = (run) => {
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
};

type Source = Workspace['sources'][number];
type StagedSource = { filename: string; size: number; stage: string };
type ImportProgress = { total: number; completed: number; current: string };

function CoverSkeleton({
  item,
  appearanceStyle,
  motion,
  colors,
}: {
  item: ProjectSourceItem;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
}) {
  const tokens = styleTokens[appearanceStyle];
  const opacity = useRef(new Animated.Value(0.62)).current;
  useEffect(() => {
    const effective = motionTokens(appearanceStyle, motion);
    if (effective.reduced) {
      opacity.stopAnimation();
      opacity.setValue(0.62);
      return undefined;
    }
    const duration = Math.max(1, Math.round(effective.durations.spatial));
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 1,
          duration,
          easing: Easing.bezier(
            effective.curves.decelerate[0],
            effective.curves.decelerate[1],
            effective.curves.decelerate[2],
            effective.curves.decelerate[3],
          ),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.62,
          duration,
          easing: Easing.bezier(
            effective.curves.accelerate[0],
            effective.curves.accelerate[1],
            effective.curves.accelerate[2],
            effective.curves.accelerate[3],
          ),
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [appearanceStyle, motion, opacity]);
  return (
    <Animated.View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${item.title}的${item.kindLabel}封面正在生成`}
      style={[
        styles.cover,
        item.kind === 'video' && styles.videoCover,
        {
          opacity,
          backgroundColor: colors.inset,
          borderColor: colors.controlBorder,
          borderRadius: tokens.radii.inset,
        },
      ]}
    />
  );
}

function CoverPlaceholder({
  item,
  message,
  actionLabel,
  onRetry,
  appearanceStyle,
  motion,
  colors,
}: {
  item: ProjectSourceItem;
  message: string;
  actionLabel?: string;
  onRetry?: () => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
}) {
  const tokens = styleTokens[appearanceStyle];
  return (
    <View style={styles.coverSlot}>
      <View
        accessible={!message}
        accessibilityLabel={!message ? `${item.title}的${item.kindLabel}占位封面` : undefined}
        style={[
          styles.cover,
          item.kind === 'video' && styles.videoCover,
          {
            backgroundColor: colors.accentSoft,
            borderColor: colors.controlBorder,
            borderRadius: tokens.radii.inset,
          },
        ]}
      >
        <Text style={[styles.coverInitial, { color: colors.ink }]}>{item.initial}</Text>
        <Text style={[styles.meta, { color: colors.inkSecondary }]}>{item.kindLabel}</Text>
      </View>
      {!!message && (
        <View style={styles.coverFeedback}>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.meta, { color: colors.inkSecondary, textAlign: 'center' }]}
          >
            {message}
          </Text>
          {onRetry && actionLabel && (
            <AppButton
              label={actionLabel}
              accessibilityLabel={`${actionLabel}《${item.title}》`}
              onPress={onRetry}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              textStyle={styles.coverRetryText}
            />
          )}
        </View>
      )}
    </View>
  );
}

function ReadyCover({
  source,
  item,
  appearanceStyle,
  motion,
  colors,
  onRegenerate,
}: {
  source: Source;
  item: ProjectSourceItem;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
  onRegenerate: () => Promise<void>;
}) {
  const tokens = styleTokens[appearanceStyle];
  const [uri, setUri] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | SourceCoverImageError>('loading');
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
    setState('loading');
    setUri('');
    void material('thumbnail', source.id)
      .then((value) => {
        if (!active) return;
        setUri(value);
      })
      .catch(() => {
        if (active) setState('load-error');
      });
    return () => {
      active = false;
    };
  }, [source.id, attempt]);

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
        setRecoveryError(`重新生成封面失败：${cause instanceof Error && cause.message ? cause.message : '操作失败'}`);
      }
    } finally {
      if (mountedRef.current) {
        setRecovering(false);
        if (regenerated) {
          setState('loading');
          setUri('');
          setAttempt((value) => value + 1);
        }
      }
    }
  }

  if (recovering) {
    return (
      <View style={styles.coverSlot}>
        <CoverSkeleton
          item={item}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
      </View>
    );
  }
  if (state === 'load-error' || state === 'decode-error') {
    const recovery = sourceCoverImageError(state);
    return (
      <CoverPlaceholder
        item={item}
        message={recoveryError || recovery.message}
        actionLabel={recovery.actionLabel}
        onRetry={() => void recoverCover()}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
      />
    );
  }
  return (
    <View style={styles.coverSlot}>
      <View
        style={[
          styles.cover,
          item.kind === 'video' && styles.videoCover,
          {
            backgroundColor: colors.inset,
            borderColor: colors.controlBorder,
            borderRadius: tokens.radii.inset,
          },
        ]}
      >
        {state === 'loading' && (
          <CoverSkeleton
            item={item}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        )}
        {!!uri && (
          <Image
            key={attempt}
            source={{ uri }}
            style={[StyleSheet.absoluteFill, { opacity: state === 'ready' ? 1 : 0 }]}
            resizeMode="cover"
            accessible={false}
            onLoad={() => setState('ready')}
            onError={() => setState('decode-error')}
          />
        )}
      </View>
    </View>
  );
}

function SourceCover({
  source,
  item,
  retrying,
  onRetryGenerate,
  onRegenerate,
  appearanceStyle,
  motion,
  colors,
}: {
  source: Source;
  item: ProjectSourceItem;
  retrying: boolean;
  onRetryGenerate: () => void;
  onRegenerate: () => Promise<void>;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
}) {
  if (retrying || item.coverState === 'pending') {
    return (
      <View style={styles.coverSlot}>
        <CoverSkeleton
          item={item}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
      </View>
    );
  }
  if (item.coverState === 'failed') {
    return (
      <CoverPlaceholder
        item={item}
        message="封面生成失败"
        actionLabel="重试生成"
        onRetry={onRetryGenerate}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
      />
    );
  }
  if (item.coverState === 'ready') {
    return (
      <ReadyCover
        source={source}
        item={item}
        onRegenerate={onRegenerate}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
      />
    );
  }
  return (
    <CoverPlaceholder
      item={item}
      message=""
      appearanceStyle={appearanceStyle}
      motion={motion}
      colors={colors}
    />
  );
}

export function NativeSourcesSection({
  projectId,
  workspace,
  repo,
  colors,
  appearanceStyle,
  motion,
  theme,
  windowWidth,
  windowHeight,
  onWorkspaceChange,
  onOpenSource,
  onNotify,
  onError,
  arrival,
  onArrivalResult,
  onHeadingNode,
  revealRow,
}: {
  projectId: string;
  workspace: Workspace;
  repo: ProjectRepository;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
  windowHeight: number;
  onWorkspaceChange: (workspace: Workspace) => void;
  onOpenSource: (source: Source) => void;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
  arrival?: SearchArrival | null;
  onArrivalResult?: (found: boolean) => void;
  onHeadingNode?: (node: View | null) => void;
  revealRow?: (row: View | null | undefined) => void;
}) {
  const tokens = styleTokens[appearanceStyle];
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const pickSequence = useRef(0);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [failures, setFailures] = useState<{ staged: StagedSource; message: string }[]>([]);
  const [retryingCoverId, setRetryingCoverId] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteAcknowledged, setDeleteAcknowledged] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteSucceeded, setDeleteSucceeded] = useState(false);
  const deleteBusyRef = useRef(false);
  const headingRef = useRef<View>(null);
  const [arrivalTarget, setArrivalTarget] = useState<SearchArrival | null>(null);
  const arrivalHandledRef = useRef<SearchArrival | null>(null);
  const sourceTitleRefs = useRef<Record<string, View | null>>({});
  const revealRowRef = useRef(revealRow);
  revealRowRef.current = revealRow;
  const onArrivalResultRef = useRef(onArrivalResult);
  onArrivalResultRef.current = onArrivalResult;
  const deleteReturnFocusRef = useRef<View | null>(null);
  const removeTriggerRefs = useRef(new Map<string, View>());
  const model = buildProjectSources(workspace);
  const sourceById = new Map(workspace.sources.map((source) => [source.id, source]));
  const deleteSummary = deleteTargetId
    ? sourceDeletionSummary(workspace, deleteTargetId)
    : null;
  const wide = windowWidth >= 760;
  const messageOf = (cause: unknown) =>
    cause instanceof Error && cause.message ? cause.message : '操作失败';

  // 资料清单来自真实的 workspace；就绪后高亮资料行、滚入视野并聚焦资料标题（不打开阅读器）。
  useEffect(() => {
    if (!arrival || arrival.kind !== 'source') return undefined;
    if (arrivalHandledRef.current === arrival) return undefined;
    arrivalHandledRef.current = arrival;
    if (!sourceArrivalExists(workspace.sources, arrival)) {
      onArrivalResultRef.current?.(false);
      return undefined;
    }
    setArrivalTarget(arrival);
    const readNode = () => sourceTitleRefs.current[arrival.id] ?? null;
    revealRowRef.current?.(readNode());
    return scheduleSearchArrivalFocus(
      () => focusNativeView(readNode()),
      (found) => {
        if (!found) setArrivalTarget(null);
        onArrivalResultRef.current?.(found);
      },
      { scheduler: arrivalFrameScheduler },
    );
  }, [arrival]);

  async function refreshWorkspace() {
    const next = await repo.workspace(projectId);
    onWorkspaceChange(next);
    repo.scheduleCovers(projectId, next.sources, (source) => generate(repo, projectId, source), {
      refresh: () => {
        void repo.workspace(projectId).then(onWorkspaceChange).catch((cause) => onError(messageOf(cause)));
      },
      fail: (cause) => onError(cause.message),
    });
    return next;
  }

  async function importStaged(staged: StagedSource[]) {
    if (busyRef.current || staged.length === 0) return;
    busyRef.current = true;
    setBusy(true);
    setFailures([]);
    setProgress({ total: staged.length, completed: 0, current: staged[0].filename });
    const failed: { staged: StagedSource; message: string }[] = [];
    let imported = 0;
    try {
      for (const [index, item] of staged.entries()) {
        setProgress({ total: staged.length, completed: index, current: item.filename });
        try {
          await repo.importSource(projectId, async (key) => {
            const copied = JSON.parse(await material('copyPicked', key, item.stage)) as {
              filename: string;
              size: number;
            };
            return copied;
          });
          void material('deleteTemp', item.stage).catch(() => {});
          imported += 1;
        } catch (cause) {
          failed.push({ staged: item, message: messageOf(cause) });
        }
        setProgress({
          total: staged.length,
          completed: index + 1,
          current: staged[index + 1]?.filename ?? item.filename,
        });
      }
      setFailures(failed);
      if (imported > 0) {
        await refreshWorkspace();
        onNotify(`已导入 ${imported} 份资料`);
      }
    } catch (cause) {
      onError(`资料导入失败：${messageOf(cause)}`);
    } finally {
      setProgress(null);
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function chooseSources() {
    if (busyRef.current) return;
    const stageBase = `pick_${Date.now()}_${++pickSequence.current}`;
    setFailures([]);
    try {
      const raw = await material('pick', stageBase, 'multiple');
      if (!raw) return;
      const parsed = JSON.parse(raw) as StagedSource | StagedSource[];
      await importStaged(Array.isArray(parsed) ? parsed : [parsed]);
    } catch (cause) {
      onError(`无法选择导入资料：${messageOf(cause)}`);
    }
  }

  async function retryCover(source: Source) {
    if (retryingCoverId) return;
    setRetryingCoverId(source.id);
    try {
      await regenerateCover(source);
    } catch (cause) {
      onError(`封面重试失败：${messageOf(cause)}`);
    } finally {
      setRetryingCoverId('');
    }
  }

  async function regenerateCover(source: Source) {
    await generate(repo, projectId, source);
    await refreshWorkspace();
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
    try {
      await repo.removeSource(projectId, deleteSummary.id);
      const remaining = {
        ...workspace,
        sources: workspace.sources.filter((source) => source.id !== deleteSummary.id),
        tasks: workspace.tasks.filter((task) => task.source_id !== deleteSummary.id),
      };
      onWorkspaceChange(remaining);
      setDeleteSucceeded(true);
      onNotify(`已移除《${deleteSummary.title}》`);
      setDeleteOpen(false);
      try {
        await refreshWorkspace();
      } catch (cause) {
        onError(`资料已移除，但刷新资料列表失败：${messageOf(cause)}`);
      }
    } catch (cause) {
      setDeleteError(messageOf(cause));
    } finally {
      deleteBusyRef.current = false;
      setDeleteBusy(false);
    }
  }

  return (
    <View style={{ gap: tokens.density.pageGap }}>
        <View
          ref={(node) => {
            headingRef.current = node;
            onHeadingNode?.(node);
          }}
          {...(Platform.OS === 'windows' ? { focusable: true } : null)}
          accessible
        accessibilityRole="header"
        accessibilityLabel="资料清单"
        style={styles.heading}
      >
        <Text style={[styles.eyebrow, { color: colors.inkSecondary }]}>项目资料</Text>
        <Text style={[styles.title, { color: colors.ink }]}>资料清单</Text>
        <Text style={[styles.description, { color: colors.inkSecondary }]}>
          阅读、播放和管理这个项目中的全部学习资料。
        </Text>
      </View>
      <View style={[styles.importRow, { flexDirection: wide ? 'row' : 'column' }]}>
        <AppButton
          label="导入资料"
          variant="primary"
          busy={busy}
          busyLabel="正在处理资料…"
          onPress={() => void chooseSources()}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
        {progress && (
          <View style={styles.progressCopy} accessibilityLiveRegion="polite">
            <Text style={[styles.body, { color: colors.ink }]}>
              {progress.completed >= progress.total
                ? '导入完成，正在更新资料列表'
                : `正在导入 ${progress.completed + 1} / ${progress.total}`}
            </Text>
            <Text style={[styles.meta, { color: colors.inkSecondary }]}>{progress.current}</Text>
          </View>
        )}
      </View>
      {failures.length > 0 && (
        <SurfaceCard
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          style={{ borderColor: colors.danger, backgroundColor: colors.dangerSoft }}
        >
          <View style={{ gap: space.sm }}>
            <Text accessibilityLiveRegion="assertive" style={[styles.body, { color: colors.ink }]}>
              {failures.length} 份资料未导入，已有资料保持不变。
            </Text>
            {failures.map((failure) => (
              <Text
                key={failure.staged.stage}
                style={[styles.meta, { color: colors.ink }]}
              >
                {failure.staged.filename}：{failure.message}
              </Text>
            ))}
            <AppButton
              label="重试失败项"
              onPress={() => void importStaged(failures.map((failure) => failure.staged))}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          </View>
        </SurfaceCard>
      )}

      {model.empty ? (
        <EmptyState
          title="还没有学习资料"
          description="导入第一份资料，开始阅读、播放并建立学习目录。支持 PDF、EPUB、MOBI、AZW3 和常见视频。"
          action={
            <AppButton
              label="导入第一份资料"
              onPress={() => void chooseSources()}
              disabled={busy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          }
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
        />
      ) : (
        model.items.map((item) => {
          const source = sourceById.get(item.id);
          if (!source) return null;
          return (
            <SurfaceCard
              key={item.id}
              appearanceStyle={appearanceStyle}
              theme={theme}
              colors={colors}
              style={
                arrivalTarget?.kind === 'source' && arrivalTarget.id === item.id
                  ? searchArrivalHighlight(colors)
                  : undefined
              }
            >
              <View style={[styles.sourceRow, { flexDirection: wide ? 'row' : 'column' }]}>
                <View style={[styles.sourceMain, wide && { flex: 1 }]}>
                  <SourceCover
                    source={source}
                    item={item}
                    retrying={retryingCoverId === item.id}
                    onRetryGenerate={() => void retryCover(source)}
                    onRegenerate={() => regenerateCover(source)}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                  <View style={styles.sourceCopy}>
                    {/* 标题是真实行的可访问标题；打开阅读交给下方明确的「阅读/打开」按钮。 */}
                    <View style={styles.titleButton}>
                      <Text
                        ref={(node) => {
                          sourceTitleRefs.current[item.id] = node;
                        }}
                        {...(Platform.OS === 'windows' &&
                        ((arrival?.kind === 'source' && arrival.id === item.id) ||
                          (arrivalTarget?.kind === 'source' && arrivalTarget.id === item.id))
                          ? { focusable: true }
                          : null)}
                        accessible
                        accessibilityRole="header"
                        style={[styles.cardTitle, { color: colors.ink }]}
                      >
                        {item.title}
                      </Text>
                    </View>
                    <View style={styles.badgeRow}>
                      <Badge
                        label={item.kindLabel}
                        appearanceStyle={appearanceStyle}
                        colors={colors}
                      />
                      <Text style={[styles.meta, { color: colors.inkSecondary }]}>
                        {item.metaLabel}
                      </Text>
                    </View>
                    <View style={styles.progressRow}>
                      <View
                        accessible
                        accessibilityRole="progressbar"
                        accessibilityLabel={`《${item.title}》学习进度`}
                        accessibilityValue={{ min: 0, max: 100, now: item.progressPercent, text: item.progressLabel }}
                        style={[
                          styles.progressTrack,
                          { backgroundColor: colors.inset, borderRadius: tokens.radii.pill },
                        ]}
                      >
                        <View
                          style={{
                            width: `${item.progressPercent}%`,
                            height: '100%',
                            backgroundColor: colors.accent,
                            borderRadius: tokens.radii.pill,
                          }}
                        />
                      </View>
                      <Text style={[styles.meta, { color: colors.inkSecondary }]}>
                        {item.progressLabel}
                      </Text>
                    </View>
                    {item.taskPointTitles.length > 0 && (
                      <Text style={[styles.meta, { color: colors.inkSecondary }]}>
                        关联 {item.taskPointTitles.length} 个任务点
                      </Text>
                    )}
                    {item.coverState === 'deleting' && (
                      <Text
                        accessibilityLiveRegion="polite"
                        style={[styles.meta, { color: colors.danger }]}
                      >
                        上次移除未完成，请重试移除。
                      </Text>
                    )}
                  </View>
                </View>
                <View style={[styles.actions, !wide && { justifyContent: 'flex-start' }]}>
                  <AppButton
                    label={item.openLabel}
                    accessibilityLabel={`${item.openLabel}《${item.title}》`}
                    onPress={() => onOpenSource(source)}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                  <AppButton
                    ref={(node) => {
                      if (node) removeTriggerRefs.current.set(item.id, node);
                      else removeTriggerRefs.current.delete(item.id);
                    }}
                    label={item.coverState === 'deleting' ? '重试移除' : '移除'}
                    accessibilityLabel={`${item.coverState === 'deleting' ? '重试移除' : '移除'}《${item.title}》`}
                    variant={item.coverState === 'deleting' ? 'dangerText' : 'text'}
                    onPress={() => {
                      deleteReturnFocusRef.current = removeTriggerRefs.current.get(source.id) ?? null;
                      openDelete(source);
                    }}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                </View>
              </View>
            </SurfaceCard>
          );
        })
      )}

      <AppModal
        visible={deleteOpen}
        title="移除资料"
        busy={deleteBusy}
        onRequestClose={closeDelete}
        onClosed={() => {
          const shouldFocusHeading = deleteSucceeded;
          setDeleteTargetId('');
          setDeleteAcknowledged(false);
          setDeleteError('');
          setDeleteSucceeded(false);
          if (shouldFocusHeading) {
            const handle = findNodeHandle(headingRef.current);
            if (handle) {
              setTimeout(() => AccessibilityInfo.setAccessibilityFocus(handle), 0);
            }
          }
        }}
        returnFocusRef={deleteReturnFocusRef}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        actions={
          <>
            <AppButton
              label="取消"
              disabled={deleteBusy}
              onPress={closeDelete}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            <AppButton
              label="确认移除"
              variant="danger"
              busy={deleteBusy}
              busyLabel="正在移除…"
              disabled={!deleteAcknowledged}
              onPress={() => void confirmDelete()}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          </>
        }
      >
        {deleteSummary && (
          <View style={{ gap: space.sm }}>
            <Text style={[styles.body, { color: colors.ink }]}>
              {deleteSummary.lines[0]}
            </Text>
            {deleteSummary.taskPointTitles.length > 0 ? (
              <>
                <Text style={[styles.body, { color: colors.ink }]}>
                  以下 {deleteSummary.taskPointTitles.length} 个任务点会一并移除：
                </Text>
                {deleteSummary.taskPointTitles.map((title) => (
                  <Text key={title} style={[styles.body, { color: colors.ink }]}>• {title}</Text>
                ))}
              </>
            ) : (
              <Text style={[styles.body, { color: colors.ink }]}>没有关联任务点会被移除。</Text>
            )}
            <Text style={[styles.body, { color: colors.ink }]}>{deleteSummary.lines[2]}</Text>
            <FeedbackPressable
              feedbackStyle={appearanceStyle}
              motion={motion}
              rippleColor={colors.ripple}
              accessibilityRole="checkbox"
              accessibilityLabel="我已了解，移除后无法恢复"
              accessibilityState={{ checked: deleteAcknowledged, disabled: deleteBusy }}
              disabled={deleteBusy}
              onPress={() => {
                setDeleteAcknowledged((value) => !value);
                setDeleteError('');
              }}
              style={styles.checkboxRow}
            >
              <View
                style={[
                  styles.checkbox,
                  {
                    borderColor: deleteAcknowledged ? colors.accent : colors.controlBorder,
                    backgroundColor: deleteAcknowledged ? colors.accentSoft : colors.surface,
                    borderRadius: tokens.radii.control,
                  },
                ]}
              >
                {deleteAcknowledged && (
                  <Text style={{ color: colors.accent, fontWeight: '700' }}>✓</Text>
                )}
              </View>
              <Text style={[styles.body, { color: colors.ink, flex: 1 }]}>
                我已了解，移除后无法恢复
              </Text>
            </FeedbackPressable>
            {!!deleteError && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={[styles.body, { color: colors.danger }]}
              >
                移除失败：{deleteError}。资料仍然保留，可以直接重试。
              </Text>
            )}
          </View>
        )}
      </AppModal>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { gap: space.xxs },
  eyebrow: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    letterSpacing: 0.6,
  },
  title: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
  },
  description: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
  },
  importRow: { alignItems: 'flex-start', gap: space.sm },
  progressCopy: { flex: 1, minWidth: 0, gap: space.xxs },
  sourceRow: { gap: space.md },
  sourceMain: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, minWidth: 0 },
  sourceCopy: { flex: 1, minWidth: 0, gap: space.xs },
  titleButton: { minHeight: 44, justifyContent: 'center' },
  cardTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
  },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs },
  progressRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs },
  progressTrack: { flex: 1, minWidth: 96, maxWidth: 220, height: 8, overflow: 'hidden' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.xxs },
  coverSlot: { width: 92, alignItems: 'center', gap: space.xs },
  cover: {
    width: 52,
    height: 68,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  videoCover: { width: 92, height: 52 },
  coverInitial: { fontSize: typography.section.size, lineHeight: typography.section.lineHeight, fontWeight: '600' },
  coverFeedback: { width: 92, alignItems: 'stretch', gap: space.xxs },
  coverRetryText: { fontSize: typography.meta.size, lineHeight: typography.meta.lineHeight },
  meta: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
  },
  body: { fontSize: typography.body.size, lineHeight: typography.body.lineHeight },
  checkboxRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  checkbox: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});
