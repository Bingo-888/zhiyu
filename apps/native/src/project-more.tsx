import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  space,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import { buildProjectMoreSummary, type Workspace } from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import type { ThemeColors } from './theme';
import { AppButton, Badge, SurfaceCard } from './ui';

const styles = StyleSheet.create({
  root: { gap: space.lg },
  heading: { gap: space.xs },
  title: { fontSize: typography.pageTitle.size, lineHeight: typography.pageTitle.lineHeight, fontWeight: '600' },
  body: { fontSize: typography.body.size, lineHeight: typography.body.lineHeight },
  grid: { gap: space.md },
  card: { gap: space.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.xs },
  cardTitle: { fontSize: typography.section.size, lineHeight: typography.section.lineHeight, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
});

export function NativeProjectMore({
  workspace,
  appearanceStyle,
  theme,
  motion,
  colors,
  onSources,
  onCards,
  onQuizzes,
  onExcerpts,
  onQuickCreate,
  onNavigateTrigger,
  restoreFocusKey,
  onFocusUnavailable,
}: {
  workspace: Workspace;
  appearanceStyle: DesignStyle;
  theme: 'light' | 'dark';
  motion: DesignMotion;
  colors: ThemeColors;
  onSources: () => void;
  onCards: () => void;
  onQuizzes: () => void;
  onExcerpts: () => void;
  onQuickCreate: (kind: 'deck' | 'quiz') => void;
  onNavigateTrigger?: (key: string) => void;
  restoreFocusKey?: string | null;
  onFocusUnavailable?: () => void;
}) {
  const summary = buildProjectMoreSummary(workspace);
  const focusTargets = useRef<Record<string, View | null>>({});
  useEffect(() => {
    if (!restoreFocusKey?.startsWith('more:')) return;
    if (!focusNativeView(focusTargets.current[restoreFocusKey])) {
      onFocusUnavailable?.();
    }
  }, [restoreFocusKey]);
  const entries = [
    {
      key: 'sources',
      title: '资料',
      badge: `${summary.sourceCount} 份`,
      detail: summary.sourceCount
        ? '阅读 PDF、电子书，或播放视频，并从资料位置继续学习。'
        : '导入 PDF、电子书或视频，之后可提取内容并关联到任务点。',
      action: summary.sourceCount ? '查看资料' : '导入资料',
      onPress: onSources,
    },
    {
      key: 'cards',
      title: '卡片',
      badge: `${summary.dueCardCount} 张到期`,
      detail: summary.cardCount
        ? `共 ${summary.cardCount} 张抽认卡，其中 ${summary.dueCardCount} 张到期，可按牌组复习或编辑。`
        : '抽认卡属于任务点的牌组。创建牌组任务点后，可以添加卡片并开始复习。',
      action: summary.cardCount ? '查看卡片' : '查看牌组',
      onPress: onCards,
    },
    {
      key: 'quizzes',
      title: '测验',
      badge: `${summary.pendingQuizCount} 个待完成`,
      detail: summary.quizCount
        ? `共 ${summary.quizCount} 个测验、${summary.questionCount} 道题，可作答并回看成绩与作答记录。`
        : '为章节创建测验任务点，再添加题目、作答并查看解析。',
      action: summary.quizCount ? '查看测验' : '进入测验',
      onPress: onQuizzes,
    },
    {
      key: 'excerpts',
      title: '摘录本',
      badge: `${summary.excerptCount} 条`,
      detail: summary.excerptCount
        ? `共 ${summary.excerptCount} 条摘录，可搜索回看、回到原文并转为卡片。`
        : '阅读时留下的高亮与笔记会汇总到这里，可搜索回看、回到原文并转为卡片。',
      action: summary.excerptCount ? '查看摘录' : '去收集摘录',
      onPress: onExcerpts,
    },
  ] as const;

  return (
    <View style={styles.root}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>更多</Text>
        <Text style={[styles.body, { color: colors.inkSecondary }]}>
          资料、抽认卡和测验各自保存真实内容，也可以从当前进度继续下一步。
        </Text>
      </View>
      <View style={styles.grid}>
        {entries.map((entry) => (
          <SurfaceCard
            key={entry.key}
            appearanceStyle={appearanceStyle}
            theme={theme}
            colors={colors}
          >
            <View style={styles.card}>
              <View style={styles.titleRow}>
                <Text accessibilityRole="header" style={[styles.cardTitle, { color: colors.ink }]}>
                  {entry.title}
                </Text>
                <Badge
                  label={entry.badge}
                  tone={entry.key === 'cards' && summary.dueCardCount > 0 ? 'buoy' : 'neutral'}
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
              </View>
              <Text style={[styles.body, { color: colors.inkSecondary }]}>{entry.detail}</Text>
              <View style={styles.actions}>
                <AppButton
                  ref={(node) => {
                    focusTargets.current[`more:${entry.key}`] = node;
                  }}
                  label={entry.action}
                  onPress={() => {
                    onNavigateTrigger?.(`more:${entry.key}`);
                    entry.onPress();
                  }}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
                {entry.key === 'cards' && !summary.cardCount && (
                  <AppButton
                    label="创建牌组任务点"
                    variant="text"
                    onPress={() => onQuickCreate('deck')}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                )}
                {entry.key === 'quizzes' && !summary.quizCount && (
                  <AppButton
                    label="创建测验任务点"
                    variant="text"
                    onPress={() => onQuickCreate('quiz')}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                )}
              </View>
            </View>
          </SurfaceCard>
        ))}
      </View>
    </View>
  );
}
