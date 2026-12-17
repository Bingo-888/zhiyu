import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  buildProjectActivity,
  type ProjectHome,
  type ProjectHomeTask,
  type Workspace,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import type { ThemeColors } from './theme';
import { AppButton, Badge, SurfaceCard, TideProgress } from './ui';

const styles = StyleSheet.create({
  root: { gap: space.lg },
  card: { gap: space.md },
  heading: { gap: space.xxs },
  eyebrow: { fontSize: typography.meta.size, lineHeight: typography.meta.lineHeight, fontWeight: '600' },
  title: { fontSize: typography.section.size, lineHeight: typography.section.lineHeight, fontWeight: '600' },
  nextTitle: { fontSize: typography.pageTitle.size, lineHeight: typography.pageTitle.lineHeight, fontWeight: '600' },
  body: { fontSize: typography.body.size, lineHeight: typography.body.lineHeight },
  label: { fontSize: typography.label.size, lineHeight: typography.label.lineHeight, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  stat: {
    minWidth: 92,
    flexGrow: 1,
    gap: space.xxs,
    padding: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statValue: { fontSize: typography.section.size, lineHeight: typography.section.lineHeight, fontWeight: '600' },
  activityList: { gap: space.xs },
  activity: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    padding: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  activityCopy: { flex: 1, minWidth: 0, gap: space.xxs },
});

export function NativeProjectHome({
  workspace,
  home,
  appearanceStyle,
  theme,
  motion,
  colors,
  onTask,
  onNewChapter,
  onImportSource,
  onAskAi,
  onReview,
  onOutline,
  onNavigateTrigger,
  restoreFocusKey,
  onFocusUnavailable,
}: {
  workspace: Workspace;
  home: ProjectHome;
  appearanceStyle: DesignStyle;
  theme: 'light' | 'dark';
  motion: DesignMotion;
  colors: ThemeColors;
  onTask: (task: ProjectHomeTask) => void;
  onNewChapter: () => void;
  onImportSource: () => void;
  onAskAi: () => void;
  onReview: () => void;
  onOutline: () => void;
  onNavigateTrigger?: (key: string) => void;
  restoreFocusKey?: string | null;
  onFocusUnavailable?: () => void;
}) {
  const due = home.dueCardCount;
  const activity = buildProjectActivity(workspace, Date.now());
  const next = home.next;
  const focusTargets = useRef<Record<string, View | null>>({});
  useEffect(() => {
    if (!restoreFocusKey?.startsWith('home:')) return;
    if (!focusNativeView(focusTargets.current[restoreFocusKey])) {
      onFocusUnavailable?.();
    }
  }, [restoreFocusKey]);
  return (
    <View style={styles.root}>
      <SurfaceCard appearanceStyle={appearanceStyle} theme={theme} colors={colors}>
        <View style={styles.card}>
          <View style={styles.heading}>
            <Text style={[styles.eyebrow, { color: colors.inkSecondary }]}>学习进度</Text>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
              项目进度
            </Text>
          </View>
          <TideProgress
            done={home.progress.done}
            total={home.progress.total}
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
          <View style={styles.stats} accessibilityLabel="项目学习摘要">
            {[
              ['章节', workspace.chapters.length],
              ['资料', workspace.sources.length],
              ['到期抽认卡', due],
            ].map(([label, value]) => (
              <View
                key={label}
                style={[
                  styles.stat,
                  {
                    backgroundColor: colors.inset,
                    borderColor: colors.line,
                    borderRadius: styleTokens[appearanceStyle].radii.inset,
                  },
                ]}
              >
                <Text style={[styles.eyebrow, { color: colors.inkSecondary }]}>{label}</Text>
                <Text style={[styles.statValue, { color: colors.ink }]}>{value}</Text>
              </View>
            ))}
          </View>
        </View>
      </SurfaceCard>

      {next && (
        <SurfaceCard
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          style={{ borderColor: colors.buoy, borderWidth: 2 }}
        >
          <View style={styles.card}>
            <View style={styles.row}>
              <Text style={[styles.label, { color: colors.buoy }]}>下一项任务</Text>
              <Badge
                label={next.kindLabel}
                tone="buoy"
                appearanceStyle={appearanceStyle}
                colors={colors}
              />
            </View>
            <Text style={[styles.label, { color: colors.inkSecondary }]}>
              {next.chapterPath.join(' / ') || '未归入章节'}
            </Text>
            <Text accessibilityRole="header" style={[styles.nextTitle, { color: colors.ink }]}>
              {next.title}
            </Text>
            <Text style={[styles.body, { color: colors.inkSecondary }]}>{next.detail}</Text>
            <View style={styles.actions}>
              <AppButton
                ref={(node) => {
                  focusTargets.current['home:next'] = node;
                }}
                label={next.action.label}
                variant="primary"
                onPress={() => {
                  onNavigateTrigger?.('home:next');
                  onTask(next);
                }}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </View>
          </View>
        </SurfaceCard>
      )}

      {home.state === 'empty' && (
        <SurfaceCard appearanceStyle={appearanceStyle} theme={theme} colors={colors}>
          <View style={styles.card}>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
                从第一步开始搭建学习路径
              </Text>
              <Text style={[styles.body, { color: colors.inkSecondary }]}>
                先建立章节，再导入资料并添加任务点；也可以让 AI 根据资料提议目录。
              </Text>
            </View>
            <View style={styles.actions}>
              <AppButton
                label="新建章节"
                variant="primary"
                onPress={onNewChapter}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                ref={(node) => {
                  focusTargets.current['home:import'] = node;
                }}
                label="导入资料"
                onPress={() => {
                  onNavigateTrigger?.('home:import');
                  onImportSource();
                }}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                label="请 AI 按资料生成目录"
                onPress={onAskAi}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </View>
          </View>
        </SurfaceCard>
      )}

      {home.state === 'complete' && (
        <SurfaceCard appearanceStyle={appearanceStyle} theme={theme} colors={colors}>
          <View style={styles.card}>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
                本项目的任务点已全部完成
              </Text>
              <Text style={[styles.body, { color: colors.inkSecondary }]}>
                {due > 0
                  ? `还有 ${due} 张抽认卡到期，可以现在巩固，也可以回到目录安排新内容。`
                  : '当前没有到期抽认卡。可以回到目录复习学习结构或添加新的任务点。'}
              </Text>
            </View>
            <View style={styles.actions}>
              {due > 0 && (
                <AppButton
                  ref={(node) => {
                    focusTargets.current['home:review'] = node;
                  }}
                  label="复习到期卡片"
                  variant="primary"
                  onPress={() => {
                    onNavigateTrigger?.('home:review');
                    onReview();
                  }}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              )}
              <AppButton
                label="返回目录"
                variant={due > 0 ? 'secondary' : 'primary'}
                onPress={onOutline}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </View>
          </View>
        </SurfaceCard>
      )}

      <View style={styles.card} accessibilityRole="list" accessibilityLabel="最近活动">
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          最近活动
        </Text>
        {activity.length ? (
          <View style={styles.activityList}>
            {activity.map((item) => (
              <View
                key={item.id}
                accessible
                accessibilityLabel={`${item.typeLabel}，${item.title}，${item.timeLabel}`}
                style={[
                  styles.activity,
                  {
                    borderColor: colors.line,
                    borderRadius: styleTokens[appearanceStyle].radii.inset,
                    backgroundColor: colors.surface,
                  },
                ]}
              >
                <Badge
                  label={item.typeLabel}
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                  tone={item.kind === 'deck' || item.kind === 'quiz' ? 'buoy' : 'accent'}
                />
                <View style={styles.activityCopy}>
                  <Text style={[styles.label, { color: colors.ink }]}>{item.title}</Text>
                  <Text style={[styles.eyebrow, { color: colors.inkSecondary }]}>{item.timeLabel}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : (
          <Text style={[styles.body, { color: colors.inkSecondary }]}>
            这个项目还没有活动记录。完成的第一步会显示在这里。
          </Text>
        )}
      </View>
    </View>
  );
}
