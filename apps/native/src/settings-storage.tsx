import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { space, styleTokens, type DesignMotion, type DesignStyle } from '@zhiyu/design';
import {
  ORPHAN_CATEGORY_LABELS,
  formatStorageBytes,
  storageBreakdown,
  type StorageSummary,
} from '@zhiyu/storage';
import { nativeStyles as styles, type ThemeColors } from './theme';
import { AppButton, AppModal, ErrorState, LoadingState, SurfaceCard } from './ui';

export function StorageSettingsPanel({
  summary,
  message,
  error,
  cleanupOpen,
  busy,
  appearanceStyle,
  motion,
  theme,
  colors,
  windowWidth,
  windowHeight,
  onRefreshStorage,
  onSetCleanupOpen,
  onConfirmCleanup,
}: {
  summary: StorageSummary | null;
  message: string;
  error: string;
  cleanupOpen: boolean;
  busy: boolean;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  windowWidth: number;
  windowHeight: number;
  onRefreshStorage: () => Promise<void>;
  onSetCleanupOpen: (open: boolean) => void;
  onConfirmCleanup: () => Promise<{ ok: boolean; error?: string }>;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [cleanupError, setCleanupError] = useState('');
  const mountedRef = useRef(true);
  const tokens = styleTokens[appearanceStyle];
  const ink = { color: colors.ink };
  const muted = { color: colors.inkSecondary };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError('');
    try {
      await onRefreshStorage();
    } catch (cause) {
      if (mountedRef.current) {
        setRefreshError(cause instanceof Error ? cause.message : '无法读取本地存储用量');
      }
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  }

  async function confirmCleanup() {
    if (busy) return;
    setCleanupError('');
    const result = await onConfirmCleanup();
    if (!result.ok && mountedRef.current) {
      setCleanupError(result.error || '清理残留数据失败');
    }
  }

  if (!summary && !error && !refreshError) {
    return <LoadingState label="正在统计存储用量…" appearanceStyle={appearanceStyle} theme={theme} colors={colors} />;
  }
  if (!summary) {
    return (
      <ErrorState
        title="无法读取本地存储用量"
        message={refreshError || error}
        retryLabel="重试统计"
        onRetry={() => void refresh()}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
      />
    );
  }

  const breakdown = storageBreakdown(summary);
  const orphanItems = ORPHAN_CATEGORY_LABELS.filter(
    ([key]) => summary.orphans.counts[key] > 0,
  );
  const segmentLabel = breakdown.segments
    .map((segment) => `${segment.label} ${segment.percent}%`)
    .join('，');

  return (
    <View style={styles.list}>
      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={styles.settings}
      >
        <View style={styles.pageHeader}>
          <View style={{ flex: 1, minWidth: 0, gap: space.xxs }}>
            <Text accessibilityRole="header" style={[styles.heading, ink]}>
              本地存储概览
            </Text>
            <Text style={muted}>统计来自当前设备的真实用量；刷新会重新读取数据库与文件。</Text>
          </View>
          <AppButton
            label="刷新统计"
            variant="secondary"
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            busy={refreshing}
            busyLabel="正在刷新…"
            onPress={() => void refresh()}
          />
        </View>
        {Boolean(message) && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontWeight: '600' }}>
            {message}
          </Text>
        )}
        {Boolean(refreshError || error) && (
          <View style={styles.choices}>
            <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger, flexBasis: '100%' }}>
              {refreshError || error}
            </Text>
            <AppButton
              label="重试统计"
              variant="secondary"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => void refresh()}
            />
          </View>
        )}
        <View style={localStyles.statGrid}>
          <View style={[localStyles.statCard, { backgroundColor: colors.inset, borderColor: colors.line, borderRadius: tokens.radii.inset }]}>
            <Text style={muted}>已用空间</Text>
            <Text style={[styles.controlText, ink, { fontWeight: '600' }]}>
              {formatStorageBytes(breakdown.totalBytes)}
            </Text>
          </View>
          <View style={[localStyles.statCard, { backgroundColor: colors.inset, borderColor: colors.line, borderRadius: tokens.radii.inset }]}>
            <Text style={muted}>配额比例</Text>
            <Text style={[styles.controlText, ink, { fontWeight: '600' }]}>
              {breakdown.quotaBytes > 0
                ? `${breakdown.quotaPercent}% · ${formatStorageBytes(breakdown.totalBytes)} / ${formatStorageBytes(breakdown.quotaBytes)}`
                : '配额暂不可用'}
            </Text>
          </View>
          <View style={[localStyles.statCard, { backgroundColor: colors.inset, borderColor: colors.line, borderRadius: tokens.radii.inset }]}>
            <Text style={muted}>数据库</Text>
            <Text style={[styles.controlText, ink, { fontWeight: '600' }]}>
              {formatStorageBytes(summary.databaseBytes)}
            </Text>
          </View>
          <View style={[localStyles.statCard, { backgroundColor: colors.inset, borderColor: colors.line, borderRadius: tokens.radii.inset }]}>
            <Text style={muted}>学习记录</Text>
            <Text style={[styles.controlText, ink, { fontWeight: '600' }]}>
              {summary.counts.projects} 个项目 · {summary.counts.chapters} 个章节 · {summary.counts.taskPoints} 个任务点
            </Text>
          </View>
        </View>
        {breakdown.quotaBytes > 0 && (
          <View style={styles.field}>
            <Text style={muted}>
              配额使用：{breakdown.quotaPercent}% · 剩余 {formatStorageBytes(breakdown.remainingBytes)}
            </Text>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="本地存储配额使用比例"
              accessibilityValue={{ min: 0, max: 100, now: breakdown.quotaPercent }}
              style={[
                localStyles.progressTrack,
                { backgroundColor: colors.inset, borderColor: colors.line, borderRadius: tokens.radii.pill },
              ]}
            >
              <View
                style={[
                  localStyles.progressFill,
                  {
                    width: `${breakdown.quotaPercent}%`,
                    backgroundColor: breakdown.overQuota ? colors.danger : colors.accent,
                    borderRadius: tokens.radii.pill,
                  },
                ]}
              />
            </View>
            {breakdown.overQuota && (
              <Text style={{ color: colors.danger }}>当前用量已超过设备报告的配额。</Text>
            )}
          </View>
        )}
      </SurfaceCard>

      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={styles.settings}
      >
        <Text accessibilityRole="header" style={[styles.heading, ink]}>
          空间分解
        </Text>
        <Text style={muted}>数字、图例与分段条共同说明资料、封面和其他数据的占比。</Text>
        <View
          accessible
          accessibilityLabel={`存储组成：${segmentLabel}`}
          style={[
            localStyles.segmentTrack,
            { backgroundColor: colors.inset, borderColor: colors.line, borderRadius: tokens.radii.pill },
          ]}
        >
          {breakdown.segments.map((segment) => (
            <View
              key={segment.id}
              style={{
                width: `${segment.percent}%`,
                height: '100%',
                backgroundColor:
                  segment.id === 'sources'
                    ? colors.accent
                    : segment.id === 'covers'
                      ? colors.buoy
                      : colors.controlBorder,
              }}
            />
          ))}
        </View>
        {breakdown.segments.map((segment) => (
          <View key={segment.id} style={localStyles.legendRow}>
            <View
              style={[
                localStyles.legendSwatch,
                {
                  borderColor: segment.id === 'sources'
                    ? colors.accent
                    : segment.id === 'covers'
                      ? colors.buoy
                      : colors.controlBorder,
                  borderStyle: segment.id === 'sources' ? 'solid' : segment.id === 'covers' ? 'dashed' : 'dotted',
                  backgroundColor: segment.id === 'sources' ? colors.accent : 'transparent',
                  borderRadius: tokens.radii.control,
                },
              ]}
            />
            <Text style={[styles.controlText, ink, { flex: 1 }]}>
              {segment.label}
              {segment.count !== null ? `（${segment.count} 项）` : '（数据库及运行数据）'}
            </Text>
            <Text style={muted}>
              {formatStorageBytes(segment.bytes)} · {segment.percent}%
            </Text>
          </View>
        ))}
      </SurfaceCard>

      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={styles.settings}
      >
        <Text accessibilityRole="header" style={[styles.heading, ink]}>
          残留数据
        </Text>
        {summary.orphans.total > 0 ? (
          <View
            style={[
              styles.residueBox,
              {
                borderColor: colors.danger,
                backgroundColor: colors.dangerBg,
                borderRadius: tokens.radii.inset,
              },
            ]}
          >
            <Text style={{ color: colors.danger, fontWeight: '600' }}>
              发现 {summary.orphans.total} 项残留数据
              {summary.orphans.bytes > 0
                ? `，清理后可释放约 ${formatStorageBytes(summary.orphans.bytes)}`
                : ''}
              。
            </Text>
            {orphanItems.map(([key, label]) => (
              <Text key={key} style={{ color: colors.ink }}>
                {label} {summary.orphans.counts[key]} 项
              </Text>
            ))}
            <AppButton
              label="清理残留"
              variant="danger"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => {
                setCleanupError('');
                onSetCleanupOpen(true);
              }}
              style={{ alignSelf: 'flex-start' }}
            />
          </View>
        ) : (
          <View style={{ gap: space.xxs }}>
            <Text style={{ color: colors.accent, fontWeight: '600' }}>无残留</Text>
            <Text style={muted}>没有发现已删除项目遗留的数据。</Text>
          </View>
        )}
      </SurfaceCard>

      <AppModal
        visible={cleanupOpen}
        title="清理存储残留"
        busy={busy}
        onRequestClose={() => {
          if (!busy) {
            onSetCleanupOpen(false);
            setCleanupError('');
          }
        }}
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
              variant="secondary"
              disabled={busy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => {
                onSetCleanupOpen(false);
                setCleanupError('');
              }}
            />
            <AppButton
              label={cleanupError ? '重试清理' : '清理'}
              variant="danger"
              busy={busy}
              busyLabel="正在清理…"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => void confirmCleanup()}
            />
          </>
        }
      >
        <ScrollView style={{ maxHeight: Math.max(180, windowHeight * 0.45) }}>
          <View style={{ gap: space.xs }}>
            <Text style={ink}>将删除以下不属于任何现存项目的数据：</Text>
            {orphanItems.map(([key, label]) => (
              <Text key={key} style={muted}>
                {label} {summary.orphans.counts[key]} 项
              </Text>
            ))}
            <Text style={muted}>
              只清理残留记录、旧文件与失去归属的标注，现有项目的资料、卡片与对话不受影响。
            </Text>
            {Boolean(cleanupError) && (
              <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger }}>
                {cleanupError}
              </Text>
            )}
          </View>
        </ScrollView>
      </AppModal>
    </View>
  );
}

const localStyles = StyleSheet.create({
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  statCard: {
    flexGrow: 1,
    flexBasis: 150,
    minWidth: 0,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.sm,
    gap: space.xxs,
  },
  progressTrack: { height: 10, borderWidth: 1, overflow: 'hidden' },
  progressFill: { height: '100%' },
  segmentTrack: { height: 16, borderWidth: 1, flexDirection: 'row', overflow: 'hidden' },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs },
  legendSwatch: { width: 18, height: 18, borderWidth: 1 },
});
