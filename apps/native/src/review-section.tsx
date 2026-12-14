import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  deckCards,
  dueCards,
  FSRS_GRADES,
  intervalLabel,
  nextDueCard,
  reviewChoices,
  reviewDoneSummary,
  reviewEmptySummary,
  sortDecks,
  type Card,
  type Project,
  type ProjectRepository,
  type Workspace,
} from '@zhiyu/storage';
import type { ThemeColors } from './theme';

export function NativeReviewSection({
  project,
  data,
  deckId,
  colors,
  repo,
  run,
  onBackToCards,
}: {
  project: Project;
  data: Workspace;
  deckId?: string;
  colors: ThemeColors;
  repo: ProjectRepository;
  run: (action?: () => Promise<unknown>) => Promise<void>;
  onBackToCards: () => void;
}) {
  const decks = sortDecks(data.decks);
  const deck = deckId ? decks.find((d) => d.id === deckId) ?? null : null;
  const deckTitleById = useMemo(() => new Map(decks.map((d) => [d.id, d.title])), [decks]);

  const [snapshot] = useState<Card[]>(() => {
    const scope = deck ? deckCards(data.cards, deck.id) : data.cards;
    return dueCards(scope);
  });
  const [cursor, setCursor] = useState(0);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const ink = { color: colors.ink };
  const panelStyle = {
    backgroundColor: colors.surface,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    padding: 12,
    borderRadius: 12,
    gap: 10,
  };
  const rowStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: 6 } as const;

  function btn(text: string, onPress: () => void, active = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        onAccessibilityTap={onPress}
        disabled={busy}
        onPress={onPress}
        style={{
          padding: 11,
          minHeight: 44,
          borderRadius: 10,
          backgroundColor: active ? colors.selected : colors.surface,
          borderColor: colors.controlBorder,
          borderWidth: 1,
        }}
      >
        <Text style={{ color: colors.accent }}>{text}</Text>
      </Pressable>
    );
  }

  if (deckId && !deck) {
    return (
      <View style={panelStyle}>
        <Text style={[ink, { fontWeight: '600' }]}>找不到牌组</Text>
        <Text style={{ color: colors.muted }}>该牌组可能已被删除或链接无效。</Text>
        {btn('返回卡片', onBackToCards)}
      </View>
    );
  }

  const total = snapshot.length;
  const title = deck ? deck.title : '复习到期卡片';
  const taskPoint = deck ? data.tasks.find((t) => t.id === deck.taskPointId) : null;

  if (total === 0) {
    const scoped = deck ? deckCards(data.cards, deck.id) : data.cards;
    const next = nextDueCard(data.cards, deck?.id);
    const { title: emptyTitle, description } = reviewEmptySummary(scoped, deck, next);
    return (
      <View style={panelStyle}>
        <Text style={[ink, { fontSize: 18, fontWeight: '600' }]}>{title}</Text>
        <Text style={ink}>{emptyTitle}</Text>
        <Text style={{ color: colors.muted }}>{description}</Text>
        {btn('返回卡片', onBackToCards)}
      </View>
    );
  }

  const current = snapshot[cursor];
  const doneCount = Math.min(cursor, total);

  async function handleRate(rating: number) {
    if (!current || busy) return;
    setBusy(true);
    try {
      let completedTitle = '';
      await run(async () => {
        const res = await repo.reviewCard(project.id, current.id, rating);
        if (res.taskPointCompleted) {
          completedTitle = res.deck?.title || deck?.title || '牌组';
        }
      });
      if (completedTitle) {
        setNotice(`「${completedTitle}」牌组任务点已完成`);
      }
      setCursor((c) => c + 1);
      setShown(false);
    } finally {
      setBusy(false);
    }
  }

  if (!current) {
    const next = nextDueCard(data.cards, deck?.id);
    const doneText = reviewDoneSummary(total, deck, Boolean(taskPoint?.completed), next);

    return (
      <View style={panelStyle}>
        <Text style={[ink, { fontSize: 18, fontWeight: '600' }]}>{title}</Text>
        {!!notice && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>
            {notice}
          </Text>
        )}
        <Text style={[ink, { fontWeight: '600' }]}>本轮复习完成</Text>
        <Text style={{ color: colors.muted }}>{doneText}</Text>
        {btn('返回卡片', onBackToCards, true)}
      </View>
    );
  }

  const now = new Date();
  const choices = shown ? reviewChoices(current, now) : null;

  return (
    <View style={{ gap: 12 }}>
      <View style={panelStyle}>
        <View style={[rowStyle, { justifyContent: 'space-between', alignItems: 'center' }]}>
          <Text style={[ink, { fontSize: 18, fontWeight: '600' }]}>{title}</Text>
          {btn('返回卡片', onBackToCards)}
        </View>
        <Text style={{ color: colors.muted }}>已完成 {doneCount} / {total}</Text>
        {!!notice && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>
            {notice}
          </Text>
        )}
      </View>

      <View style={panelStyle}>
        <Text style={{ color: colors.muted }}>{deckTitleById.get(current.deckId) || '牌组'}</Text>
        <Text style={[ink, { fontSize: 18, fontWeight: '600' }]}>{current.front}</Text>
        {shown && (
          <View style={{ borderTopWidth: 1, borderTopColor: colors.controlBorder, paddingTop: 10, gap: 6 }}>
            <Text style={ink}>{current.back}</Text>
            {!!current.basis && <Text style={{ color: colors.accent }}>依据：{current.basis}</Text>}
          </View>
        )}
        <View style={rowStyle}>
          {!shown
            ? btn('显示答案', () => setShown(true), true)
            : FSRS_GRADES.map(([grade, label]) => (
                <View key={grade}>
                  {btn(
                    `${label}（${choices ? intervalLabel(choices[grade].card.due, now) : ''}）`,
                    () => void handleRate(grade),
                    grade === 3,
                  )}
                </View>
              ))}
        </View>
      </View>
    </View>
  );
}
