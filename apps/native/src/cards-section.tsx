import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import {
  buildCardUpdatePatch,
  cardDueLabel,
  deckCards,
  deckProgress,
  dueCards,
  exportableProjectCards,
  importedProjectCards,
  sortDecks,
  validateCardText,
  validateDeckTitle,
  type Card,
  type Deck,
  type GenericFlashcard,
  type Project,
  type ProjectRepository,
  type Workspace,
} from '@zhiyu/storage';
import { ankiExportFilename, exportNativeAnkiFile, pickNativeAnkiFile } from './anki';
import type { ThemeColors } from './theme';

function shortText(text: string, limit = 24): string {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

type PanelState =
  | { kind: 'none' }
  | { kind: 'createCard'; deckId: string; front: string; back: string }
  | { kind: 'editCard'; card: Card; front: string; back: string; basis: string; hasBasisField: boolean }
  | { kind: 'renameDeck'; deck: Deck; title: string }
  | { kind: 'deleteDeck'; deck: Deck; cardCount: number }
  | { kind: 'deleteCard'; card: Card }
  | {
      kind: 'importAnki';
      filename: string;
      parsed: GenericFlashcard[];
      destination: string;
      title: string;
      chapterId: string;
    }
  | { kind: 'exportAnki'; scope: string; format: 'apkg' | 'tsv' };

export function NativeCardsSection({
  project,
  data,
  colors,
  repo,
  run,
  onGoOutline,
  onStartReview,
}: {
  project: Project;
  data: Workspace;
  colors: ThemeColors;
  repo: ProjectRepository;
  run: (action?: () => Promise<unknown>) => Promise<void>;
  onGoOutline: () => void;
  onStartReview: (deckId?: string) => void;
}) {
  const [panelState, setPanelState] = useState<PanelState>({ kind: 'none' });
  const [status, setStatus] = useState('');
  const [localError, setLocalError] = useState('');
  const [busy, setBusy] = useState(false);

  const decks = sortDecks(data.decks);
  const cards = data.cards;
  const totalDue = dueCards(cards).length;

  const ink = { color: colors.ink };
  const panelStyle = {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    padding: 12,
    borderRadius: 12,
    gap: 10,
  };
  const rowStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: 6 } as const;

  function btn(text: string, onPress: () => void, active = false, danger = false, label?: string) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label ?? text}
        onAccessibilityTap={onPress}
        accessibilityState={{ selected: active }}
        disabled={busy}
        onPress={onPress}
        style={{
          padding: 11,
          minHeight: 44,
          borderRadius: 10,
          backgroundColor: active ? colors.selected : colors.surface,
          borderColor: danger ? colors.danger : colors.line,
          borderWidth: 1,
        }}
      >
        <Text style={{ color: danger ? colors.danger : colors.accent }}>{text}</Text>
      </Pressable>
    );
  }

  function inputField(hint: string, value: string, onChangeText: (text: string) => void, multiline = false) {
    return (
      <TextInput
        accessibilityLabel={hint}
        placeholder={hint}
        placeholderTextColor={colors.muted}
        multiline={multiline}
        style={[panelStyle, ink, multiline ? { minHeight: 72, textAlignVertical: 'top' } : undefined]}
        value={value}
        onChangeText={onChangeText}
      />
    );
  }

  function openImportPanel() {
    setStatus('');
    setLocalError('');
    setPanelState({
      kind: 'importAnki',
      filename: '',
      parsed: [],
      destination: decks[0]?.id || 'new',
      title: '导入牌组',
      chapterId: data.chapters[0]?.id || '',
    });
  }

  async function handlePickAnki() {
    if (busy || panelState.kind !== 'importAnki') return;
    setBusy(true);
    setLocalError('');
    try {
      const picked = await pickNativeAnkiFile();
      if (!picked) return;
      if (!picked.cards.length) {
        setLocalError('没有找到可导入的问答卡');
        return;
      }
      const base = picked.filename.replace(/\.[^.]+$/, '');
      const nextTitle =
        base && (!panelState.title.trim() || panelState.title === '导入牌组')
          ? base.slice(0, 120)
          : panelState.title;
      setPanelState({ ...panelState, filename: picked.filename, parsed: picked.cards, title: nextTitle });
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : '读取 Anki 文件失败');
    } finally {
      setBusy(false);
    }
  }

  async function submitPanel() {
    if (busy || panelState.kind === 'none') return;
    setLocalError('');

    if (panelState.kind === 'createCard') {
      const f = validateCardText(panelState.front, '正面');
      if (!f.ok) return setLocalError(f.error);
      const b = validateCardText(panelState.back, '背面');
      if (!b.ok) return setLocalError(b.error);
      setBusy(true);
      try {
        await run(() => repo.createCard(project.id, { deckId: panelState.deckId, front: f.text, back: b.text }));
        setStatus('已添加卡片');
        setPanelState({ kind: 'none' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (panelState.kind === 'editCard') {
      const built = buildCardUpdatePatch(panelState.card, {
        front: panelState.front,
        back: panelState.back,
        basis: panelState.basis,
        hasBasisField: panelState.hasBasisField,
      });
      if (!built.ok) return setLocalError(built.error);
      if (Object.keys(built.patch).length === 0) {
        setPanelState({ kind: 'none' });
        return;
      }
      setBusy(true);
      try {
        await run(() => repo.updateCard(project.id, panelState.card.id, built.patch));
        setStatus('已保存卡片');
        setPanelState({ kind: 'none' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (panelState.kind === 'renameDeck') {
      const checked = validateDeckTitle(panelState.title);
      if (!checked.ok) return setLocalError(checked.error);
      setBusy(true);
      try {
        await run(() => repo.renameDeck(project.id, panelState.deck.id, checked.title));
        setStatus('已重命名牌组');
        setPanelState({ kind: 'none' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (panelState.kind === 'deleteDeck') {
      setBusy(true);
      try {
        await run(() => repo.deleteDeck(project.id, panelState.deck.id));
        setStatus(panelState.cardCount ? '已删除牌组、任务点和卡片' : '已删除牌组和任务点');
        setPanelState({ kind: 'none' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (panelState.kind === 'deleteCard') {
      setBusy(true);
      try {
        await run(() => repo.deleteCard(project.id, panelState.card.id));
        setStatus('已删除卡片');
        setPanelState({ kind: 'none' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (panelState.kind === 'importAnki') {
      if (!panelState.parsed.length) return setLocalError('请先选择有效的 Anki 文件');
      const isNew = panelState.destination === 'new';
      const isByDeck = panelState.destination === 'byDeck';
      if (isNew) {
        const checked = validateDeckTitle(panelState.title);
        if (!checked.ok) return setLocalError(checked.error);
      }
      if ((isNew || isByDeck) && !panelState.chapterId) {
        return setLocalError('请选择牌组所属章节');
      }
      if (isByDeck) {
        setBusy(true);
        try {
          let outcome = { imported: 0, duplicates: 0, decksCreated: 0 };
          await run(async () => {
            outcome = await repo.importAnkiByDecks(project.id, panelState.chapterId, panelState.parsed);
          });
          setStatus(
            outcome.imported === 0
              ? `没有新的卡片可导入，已跳过 ${outcome.duplicates} 张重复卡片`
              : `已导入 ${outcome.imported} 张卡片`
                  + (outcome.decksCreated ? `（新建 ${outcome.decksCreated} 个牌组）` : '')
                  + (outcome.duplicates ? `，跳过 ${outcome.duplicates} 张重复卡片` : ''),
          );
          setPanelState({ kind: 'none' });
        } catch (e) {
          setLocalError(e instanceof Error ? e.message : '导入失败');
        } finally {
          setBusy(false);
        }
        return;
      }
      const existing = isNew ? [] : deckCards(cards, panelState.destination);
      const mapped = importedProjectCards(panelState.parsed, existing);
      if (!mapped.cards.length) {
        setStatus(`没有新的卡片可导入，已跳过 ${mapped.duplicates} 张重复卡片`);
        setPanelState({ kind: 'none' });
        return;
      }
      setBusy(true);
      try {
        let importedCount = 0;
        await run(async () => {
          let targetDeckId = panelState.destination;
          if (isNew) {
            const created = await repo.saveDeckTask(project.id, {
              chapter: panelState.chapterId,
              title: panelState.title.trim(),
            });
            targetDeckId = created.deckId;
          }
          const res = await repo.importCards(project.id, targetDeckId, mapped.cards);
          importedCount = res.cards.length;
        });
        setStatus(
          `已导入 ${importedCount} 张卡片`
            + (mapped.duplicates ? `，跳过 ${mapped.duplicates} 张重复卡片` : ''),
        );
        setPanelState({ kind: 'none' });
      } catch (e) {
        setLocalError(e instanceof Error ? e.message : '导入失败');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (panelState.kind === 'exportAnki') {
      const targetCards = panelState.scope === 'project' ? cards : deckCards(cards, panelState.scope);
      const exportable = exportableProjectCards(targetCards, decks);
      if (!exportable.length) return setLocalError('当前范围没有可导出的卡片');
      setBusy(true);
      try {
        const scopeTitle =
          panelState.scope === 'project'
            ? project.title
            : decks.find((d) => d.id === panelState.scope)?.title || '牌组';
        const filename = ankiExportFilename(scopeTitle, panelState.format);
        const saved = await exportNativeAnkiFile(filename, exportable, panelState.format);
        if (saved) setStatus(`已导出 ${filename}`);
        setPanelState({ kind: 'none' });
      } catch (e) {
        setLocalError(e instanceof Error ? e.message : '导出失败');
      } finally {
        setBusy(false);
      }
    }
  }

  return (
    <View style={{ gap: 12 }}>
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>
          {status}
        </Text>
      )}
      {!!localError && <Text style={{ color: colors.danger }}>{localError}</Text>}

      {panelState.kind !== 'none' && (
        <View style={panelStyle}>
          {panelState.kind === 'createCard' && (
            <>
              <Text style={[ink, { fontWeight: '600' }]}>新增卡片</Text>
              <Text style={{ color: colors.muted }}>所属牌组</Text>
              <View style={rowStyle}>
                {decks.map((d) => (
                  <View key={d.id}>
                    {btn(d.title, () => setPanelState({ ...panelState, deckId: d.id }), panelState.deckId === d.id)}
                  </View>
                ))}
              </View>
              {inputField('正面', panelState.front, (front) => setPanelState({ ...panelState, front }), true)}
              {inputField('背面', panelState.back, (back) => setPanelState({ ...panelState, back }), true)}
              <View style={rowStyle}>
                {btn('新增', () => void submitPanel())}
                {btn('取消', () => setPanelState({ kind: 'none' }))}
              </View>
            </>
          )}

          {panelState.kind === 'editCard' && (
            <>
              <Text style={[ink, { fontWeight: '600' }]}>编辑卡片</Text>
              {inputField('正面', panelState.front, (front) => setPanelState({ ...panelState, front }), true)}
              {inputField('背面', panelState.back, (back) => setPanelState({ ...panelState, back }), true)}
              {panelState.hasBasisField &&
                inputField('依据（清空可隐藏）', panelState.basis, (basis) =>
                  setPanelState({ ...panelState, basis }),
                )}
              <View style={rowStyle}>
                {btn('保存', () => void submitPanel())}
                {btn('取消', () => setPanelState({ kind: 'none' }))}
              </View>
            </>
          )}

          {panelState.kind === 'renameDeck' && (
            <>
              <Text style={[ink, { fontWeight: '600' }]}>重命名牌组</Text>
              {inputField('牌组名称', panelState.title, (title) => setPanelState({ ...panelState, title }))}
              <Text style={{ color: colors.muted }}>目录里的牌组任务点会同步改名。</Text>
              <View style={rowStyle}>
                {btn('保存', () => void submitPanel())}
                {btn('取消', () => setPanelState({ kind: 'none' }))}
              </View>
            </>
          )}

          {panelState.kind === 'deleteDeck' && (
            <>
              <Text style={ink}>
                确定删除牌组「{panelState.deck.title}」吗？将同时删除目录中的牌组任务点
                {panelState.cardCount ? `和 ${panelState.cardCount} 张卡片` : ''}，且无法恢复。
              </Text>
              <View style={rowStyle}>
                {btn('确认删除', () => void submitPanel(), false, true)}
                {btn('取消', () => setPanelState({ kind: 'none' }))}
              </View>
            </>
          )}

          {panelState.kind === 'deleteCard' && (
            <>
              <Text style={ink}>确定删除卡片「{shortText(panelState.card.front, 40)}」吗？</Text>
              <View style={rowStyle}>
                {btn('确认删除', () => void submitPanel(), false, true)}
                {btn('取消', () => setPanelState({ kind: 'none' }))}
              </View>
            </>
          )}

          {panelState.kind === 'importAnki' && (
            <>
              <Text style={[ink, { fontWeight: '600' }]}>导入 Anki 卡片</Text>
              {btn('选择 Anki 文件 (.apkg/.tsv)', () => void handlePickAnki())}
              {!!panelState.filename && (
                <Text style={ink}>
                  已选择：{panelState.filename}（共解析 {panelState.parsed.length} 张卡片）
                </Text>
              )}
              <Text style={{ color: colors.muted }}>导入到</Text>
              <View style={rowStyle}>
                {data.chapters.length > 0 &&
                  btn(
                    '新建牌组…',
                    () => setPanelState({ ...panelState, destination: 'new' }),
                    panelState.destination === 'new',
                  )}
                {data.chapters.length > 0 &&
                  btn(
                    '按文件牌组自动导入',
                    () => setPanelState({ ...panelState, destination: 'byDeck' }),
                    panelState.destination === 'byDeck',
                  )}
                {decks.map((d) => (
                  <View key={d.id}>
                    {btn(
                      `${d.title}（${deckCards(cards, d.id).length} 张）`,
                      () => setPanelState({ ...panelState, destination: d.id }),
                      panelState.destination === d.id,
                    )}
                  </View>
                ))}
              </View>
              {panelState.destination === 'new' &&
                inputField('牌组名称', panelState.title, (title) =>
                  setPanelState({ ...panelState, title }),
                )}
              {(panelState.destination === 'new' || panelState.destination === 'byDeck') && (
                <>
                  <Text style={{ color: colors.muted }}>所属章节</Text>
                  <View style={rowStyle}>
                    {data.chapters.map((c) => (
                      <View key={c.id}>
                        {btn(
                          '　'.repeat(Math.max(0, c.depth - 1)) + c.title,
                          () => setPanelState({ ...panelState, chapterId: c.id }),
                          panelState.chapterId === c.id,
                        )}
                      </View>
                    ))}
                  </View>
                </>
              )}
              <View style={rowStyle}>
                {btn('导入', () => void submitPanel())}
                {btn('取消', () => setPanelState({ kind: 'none' }))}
              </View>
            </>
          )}

          {panelState.kind === 'exportAnki' && (
            <>
              <Text style={[ink, { fontWeight: '600' }]}>导出 Anki 卡片</Text>
              <Text style={{ color: colors.muted }}>导出范围</Text>
              <View style={rowStyle}>
                {btn(
                  `整个项目（${cards.length} 张）`,
                  () => setPanelState({ ...panelState, scope: 'project' }),
                  panelState.scope === 'project',
                )}
                {decks.map((d) => (
                  <View key={d.id}>
                    {btn(
                      `${d.title}（${deckCards(cards, d.id).length} 张）`,
                      () => setPanelState({ ...panelState, scope: d.id }),
                      panelState.scope === d.id,
                    )}
                  </View>
                ))}
              </View>
              <Text style={{ color: colors.muted }}>文件格式</Text>
              <View style={rowStyle}>
                {btn(
                  'Anki 牌组包 (.apkg)',
                  () => setPanelState({ ...panelState, format: 'apkg' }),
                  panelState.format === 'apkg',
                )}
                {btn(
                  'Anki 制表符文本 (.tsv)',
                  () => setPanelState({ ...panelState, format: 'tsv' }),
                  panelState.format === 'tsv',
                )}
              </View>
              <View style={rowStyle}>
                {btn('确认导出', () => void submitPanel())}
                {btn('取消', () => setPanelState({ kind: 'none' }))}
              </View>
            </>
          )}
        </View>
      )}

      {decks.length === 0 ? (
        <View style={panelStyle}>
          <Text style={[ink, { fontWeight: '600' }]}>项目内还没有牌组</Text>
          <Text style={{ color: colors.muted }}>
            在「目录」里给章节添加牌组任务点，会自动生成同名牌组；也可以直接从 Anki 导入一个牌组。
          </Text>
          <View style={rowStyle}>
            {btn('前往目录创建牌组任务点', onGoOutline)}
            {data.chapters.length > 0 && btn('从 Anki 导入', openImportPanel)}
          </View>
        </View>
      ) : (
        <>
          <View style={panelStyle}>
            <Text style={[ink, { fontWeight: '600' }]}>
              共 {decks.length} 个牌组 · {cards.length} 张卡片 · 待复习 {totalDue} 张
            </Text>
            <View style={rowStyle}>
              {totalDue > 0 && btn('开始复习', () => onStartReview())}
              {btn('新增卡片', () => {
                setLocalError('');
                setPanelState({ kind: 'createCard', deckId: decks[0].id, front: '', back: '' });
              })}
              {btn('导入 Anki', openImportPanel)}
              {btn('导出', () => {
                setLocalError('');
                setPanelState({ kind: 'exportAnki', scope: 'project', format: 'apkg' });
              })}
            </View>
          </View>

          {decks.map((deck) => {
            const list = deckCards(cards, deck.id);
            const progress = deckProgress(deck, list);
            const due = dueCards(list).length;
            const suspendedCount = list.filter((c) => c.suspended).length;
            const meta =
              `共 ${progress.total} 张卡片`
              + (due ? ` · 待复习 ${due} 张` : '')
              + (progress.reviewed ? ` · 已复习 ${progress.reviewed} 张` : '')
              + (suspendedCount ? ` · 已暂停 ${suspendedCount} 张` : '');

            return (
              <View key={deck.id} style={panelStyle}>
                <Text style={[ink, { fontSize: 17, fontWeight: '600' }]}>{deck.title}</Text>
                <Text style={{ color: colors.muted }}>{meta}</Text>
                <View style={rowStyle}>
                  {due > 0 && btn(`复习 ${due} 张`, () => onStartReview(deck.id))}
                  {btn(
                    '新增卡片',
                    () => {
                      setLocalError('');
                      setPanelState({ kind: 'createCard', deckId: deck.id, front: '', back: '' });
                    },
                    false,
                    false,
                    `在「${deck.title}」中新增卡片`,
                  )}
                  {btn(
                    '重命名',
                    () => {
                      setLocalError('');
                      setPanelState({ kind: 'renameDeck', deck, title: deck.title });
                    },
                    false,
                    false,
                    `重命名牌组「${deck.title}」`,
                  )}
                  {btn(
                    '删除',
                    () => {
                      setLocalError('');
                      setPanelState({ kind: 'deleteDeck', deck, cardCount: list.length });
                    },
                    false,
                    true,
                    `删除牌组「${deck.title}」`,
                  )}
                </View>

                {list.length === 0 ? (
                  <Text style={{ color: colors.muted }}>这个牌组还没有卡片。</Text>
                ) : (
                  list.map((card) => {
                    const label = shortText(card.front);
                    return (
                      <View
                        key={card.id}
                        style={{
                          borderTopWidth: 1,
                          borderTopColor: colors.line,
                          paddingTop: 8,
                          gap: 6,
                        }}
                      >
                        <Text style={[ink, { fontWeight: '600' }]}>{card.front}</Text>
                        <Text style={{ color: colors.muted }}>{card.back}</Text>
                        {!!card.basis && <Text style={{ color: colors.accent }}>依据：{card.basis}</Text>}
                        <Text style={{ color: colors.muted }}>{cardDueLabel(card)}</Text>
                        <View style={rowStyle}>
                          {btn(
                            '编辑',
                            () => {
                              setLocalError('');
                              setPanelState({
                                kind: 'editCard',
                                card,
                                front: card.front,
                                back: card.back,
                                basis: card.basis ?? '',
                                hasBasisField: Boolean(card.basis),
                              });
                            },
                            false,
                            false,
                            `编辑卡片「${label}」`,
                          )}
                          {btn(
                            card.suspended ? '恢复' : '暂停',
                            () =>
                              void run(async () => {
                                await repo.suspendCard(project.id, card.id, !card.suspended);
                                setStatus(card.suspended ? '已恢复卡片' : '已暂停卡片');
                              }),
                            false,
                            false,
                            `${card.suspended ? '恢复' : '暂停'}卡片「${label}」`,
                          )}
                          {btn(
                            '删除',
                            () => {
                              setLocalError('');
                              setPanelState({ kind: 'deleteCard', card });
                            },
                            false,
                            true,
                            `删除卡片「${label}」`,
                          )}
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}
