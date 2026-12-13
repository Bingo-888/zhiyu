'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  buildCardUpdatePatch,
  cardDueLabel,
  cardDueState,
  deckCards,
  deckProgress,
  dueCards,
  exportableProjectCards,
  importedProjectCards,
  MAX_CARD_BASIS_LENGTH,
  MAX_CARD_TEXT_LENGTH,
  MAX_DECK_TITLE_LENGTH,
  sortDecks,
  validateCardText,
  validateDeckTitle,
  type Card,
  type Deck,
  type Project,
  type ProjectRepository,
  type Workspace,
} from '@zhiyu/storage';
import {
  ankiExportFilename,
  exportWebAnkiBlob,
  readWebAnkiFile,
  triggerWebDownload,
} from './lib/anki';

function shortText(text: string, limit = 24): string {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

type ModalState =
  | { kind: 'closed' }
  | { kind: 'createCard'; deckId: string; front: string; back: string; error: string }
  | { kind: 'editCard'; card: Card; front: string; back: string; basis: string; hasBasisField: boolean; error: string }
  | { kind: 'renameDeck'; deck: Deck; title: string; error: string }
  | { kind: 'deleteDeck'; deck: Deck; cardCount: number; error: string }
  | { kind: 'deleteCard'; card: Card; error: string }
  | { kind: 'importAnki'; destination: string; title: string; chapterId: string; file: File | null; error: string }
  | { kind: 'exportAnki'; scope: string; format: 'apkg' | 'tsv'; error: string };

export function CardsSection({
  project,
  data,
  run,
  onGoOutline,
  onStartReview,
}: {
  project: Project;
  data: Workspace;
  run: (action?: (repo: ProjectRepository) => Promise<unknown>) => Promise<void>;
  onGoOutline: () => void;
  onStartReview: (deckId?: string) => void;
}) {
  const [modal, setModal] = useState<ModalState>({ kind: 'closed' });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const decks = sortDecks(data.decks);
  const cards = data.cards;
  const totalDue = dueCards(cards).length;

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (modal.kind === 'closed') {
      if (node.open) node.close();
    } else if (!node.open) {
      node.showModal();
    }
  }, [modal.kind]);

  function closeModal() {
    if (busy) return;
    setModal({ kind: 'closed' });
  }

  function openCreateCard(deckId?: string) {
    if (!decks.length) return;
    setStatus('');
    setModal({
      kind: 'createCard',
      deckId: deckId || decks[0].id,
      front: '',
      back: '',
      error: '',
    });
  }

  function openEditCard(card: Card) {
    setStatus('');
    setModal({
      kind: 'editCard',
      card,
      front: card.front,
      back: card.back,
      basis: card.basis ?? '',
      hasBasisField: Boolean(card.basis),
      error: '',
    });
  }

  function openImportAnki() {
    setStatus('');
    setModal({
      kind: 'importAnki',
      destination: decks[0]?.id || 'new',
      title: '导入牌组',
      chapterId: data.chapters[0]?.id || '',
      file: null,
      error: '',
    });
  }

  function openExportAnki() {
    setStatus('');
    setModal({
      kind: 'exportAnki',
      scope: 'project',
      format: 'apkg',
      error: '',
    });
  }

  async function handleToggleSuspend(card: Card) {
    setStatus('');
    await run((repo) => repo.suspendCard(project.id, card.id, !card.suspended));
    setStatus(card.suspended ? '已恢复卡片' : '已暂停卡片');
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (modal.kind === 'closed' || busy) return;

    if (modal.kind === 'createCard') {
      const f = validateCardText(modal.front, '正面');
      if (!f.ok) {
        setModal({ ...modal, error: f.error });
        return;
      }
      const b = validateCardText(modal.back, '背面');
      if (!b.ok) {
        setModal({ ...modal, error: b.error });
        return;
      }
      setBusy(true);
      try {
        await run((repo) => repo.createCard(project.id, { deckId: modal.deckId, front: f.text, back: b.text }));
        setStatus('已添加卡片');
        setModal({ kind: 'closed' });
      } catch (e) {
        setModal({ ...modal, error: e instanceof Error ? e.message : '新增卡片失败' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (modal.kind === 'editCard') {
      const built = buildCardUpdatePatch(modal.card, {
        front: modal.front,
        back: modal.back,
        basis: modal.basis,
        hasBasisField: modal.hasBasisField,
      });
      if (!built.ok) {
        setModal({ ...modal, error: built.error });
        return;
      }
      if (Object.keys(built.patch).length === 0) {
        setModal({ kind: 'closed' });
        return;
      }
      setBusy(true);
      try {
        await run((repo) => repo.updateCard(project.id, modal.card.id, built.patch));
        setStatus('已保存卡片');
        setModal({ kind: 'closed' });
      } catch (e) {
        setModal({ ...modal, error: e instanceof Error ? e.message : '保存卡片失败' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (modal.kind === 'renameDeck') {
      const checked = validateDeckTitle(modal.title);
      if (!checked.ok) {
        setModal({ ...modal, error: checked.error });
        return;
      }
      setBusy(true);
      try {
        await run((repo) => repo.renameDeck(project.id, modal.deck.id, checked.title));
        setStatus('已重命名牌组');
        setModal({ kind: 'closed' });
      } catch (e) {
        setModal({ ...modal, error: e instanceof Error ? e.message : '重命名牌组失败' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (modal.kind === 'deleteDeck') {
      setBusy(true);
      try {
        await run((repo) => repo.deleteDeck(project.id, modal.deck.id));
        setStatus(modal.cardCount ? '已删除牌组、任务点和卡片' : '已删除牌组和任务点');
        setModal({ kind: 'closed' });
      } catch (e) {
        setModal({ ...modal, error: e instanceof Error ? e.message : '删除牌组失败' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (modal.kind === 'deleteCard') {
      setBusy(true);
      try {
        await run((repo) => repo.deleteCard(project.id, modal.card.id));
        setStatus('已删除卡片');
        setModal({ kind: 'closed' });
      } catch (e) {
        setModal({ ...modal, error: e instanceof Error ? e.message : '删除卡片失败' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (modal.kind === 'importAnki') {
      if (!modal.file || !modal.file.size) {
        setModal({ ...modal, error: '请选择要导入的 Anki 文件' });
        return;
      }
      const isNew = modal.destination === 'new';
      const isByDeck = modal.destination === 'byDeck';
      if (isNew) {
        const checked = validateDeckTitle(modal.title);
        if (!checked.ok) {
          setModal({ ...modal, error: checked.error });
          return;
        }
      }
      if ((isNew || isByDeck) && !modal.chapterId) {
        setModal({ ...modal, error: '请选择牌组所属章节' });
        return;
      }
      setBusy(true);
      try {
        const parsed = await readWebAnkiFile(modal.file);
        if (!parsed.length) {
          setModal({ ...modal, error: '没有找到可导入的问答卡' });
          return;
        }
        if (isByDeck) {
          let outcome = { imported: 0, duplicates: 0, decksCreated: 0 };
          await run(async (repo) => {
            outcome = await repo.importAnkiByDecks(project.id, modal.chapterId, parsed);
          });
          setStatus(
            outcome.imported === 0
              ? `没有新的卡片可导入，已跳过 ${outcome.duplicates} 张重复卡片`
              : `已导入 ${outcome.imported} 张卡片`
                  + (outcome.decksCreated ? `（新建 ${outcome.decksCreated} 个牌组）` : '')
                  + (outcome.duplicates ? `，跳过 ${outcome.duplicates} 张重复卡片` : ''),
          );
          setModal({ kind: 'closed' });
          return;
        }
        const existingCards = isNew ? [] : deckCards(cards, modal.destination);
        const mapped = importedProjectCards(parsed, existingCards);
        if (!mapped.cards.length) {
          setStatus(`没有新的卡片可导入，已跳过 ${mapped.duplicates} 张重复卡片`);
          setModal({ kind: 'closed' });
          return;
        }
        let importedCount = 0;
        await run(async (repo) => {
          let targetDeckId = modal.destination;
          if (isNew) {
            const created = await repo.saveDeckTask(project.id, {
              chapter: modal.chapterId,
              title: modal.title.trim(),
            });
            targetDeckId = created.deckId;
          }
          const result = await repo.importCards(project.id, targetDeckId, mapped.cards);
          importedCount = result.cards.length;
        });
        setStatus(
          `已导入 ${importedCount} 张卡片`
            + (mapped.duplicates ? `，跳过 ${mapped.duplicates} 张重复卡片` : ''),
        );
        setModal({ kind: 'closed' });
      } catch (e) {
        setModal({ ...modal, error: e instanceof Error ? e.message : '导入 Anki 卡片失败' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (modal.kind === 'exportAnki') {
      const targetCards = modal.scope === 'project' ? cards : deckCards(cards, modal.scope);
      const exportable = exportableProjectCards(targetCards, decks);
      if (!exportable.length) {
        setModal({ ...modal, error: '当前范围没有可导出的卡片' });
        return;
      }
      setBusy(true);
      try {
        const scopeTitle =
          modal.scope === 'project'
            ? project.title
            : decks.find((d) => d.id === modal.scope)?.title || '牌组';
        const filename = ankiExportFilename(scopeTitle, modal.format);
        const blob = await exportWebAnkiBlob(exportable, modal.format);
        triggerWebDownload(filename, blob);
        setStatus(`已导出 ${filename}`);
        setModal({ kind: 'closed' });
      } catch (e) {
        setModal({ ...modal, error: e instanceof Error ? e.message : '导出 Anki 卡片失败' });
      } finally {
        setBusy(false);
      }
    }
  }

  return (
    <section className="cards-section">
      {status && (
        <p role="status" className="status-banner">
          {status}
        </p>
      )}

      {decks.length === 0 ? (
        <article className="surface">
          <h2>项目内还没有牌组</h2>
          <p className="muted smaller">
            在「目录」里给章节添加牌组任务点，会自动生成同名牌组；也可以直接从 Anki 导入一个牌组。
          </p>
          <div className="bar">
            <button type="button" className="button primary" onClick={onGoOutline}>
              前往目录创建牌组任务点
            </button>
            {data.chapters.length > 0 && (
              <button type="button" className="button soft" onClick={openImportAnki}>
                从 Anki 导入
              </button>
            )}
          </div>
        </article>
      ) : (
        <>
          <article className="surface">
            <div className="bar">
              <div>
                <h2>项目牌组</h2>
                <p className="muted smaller">
                  共 {decks.length} 个牌组 · {cards.length} 张卡片 · 待复习 {totalDue} 张
                </p>
              </div>
              <div className="card-actions">
                {totalDue > 0 && (
                  <button type="button" className="button primary" onClick={() => onStartReview()}>
                    开始复习
                  </button>
                )}
                <button type="button" className="button" onClick={() => openCreateCard()}>
                  新增卡片
                </button>
                <button type="button" className="button" onClick={openImportAnki}>
                  导入 Anki
                </button>
                <button type="button" className="button" onClick={openExportAnki}>
                  导出
                </button>
              </div>
            </div>
          </article>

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
              <article className="surface deck-group" key={deck.id}>
                <div className="bar">
                  <div>
                    <h3>{deck.title}</h3>
                    <p className="muted smaller">{meta}</p>
                  </div>
                  <div className="card-actions">
                    {due > 0 && (
                      <button
                        type="button"
                        className="button soft"
                        onClick={() => onStartReview(deck.id)}
                      >
                        复习 {due} 张
                      </button>
                    )}
                    <button
                      type="button"
                      className="button"
                      aria-label={`在「${deck.title}」中新增卡片`}
                      onClick={() => openCreateCard(deck.id)}
                    >
                      新增卡片
                    </button>
                    <button
                      type="button"
                      className="button"
                      aria-label={`重命名牌组「${deck.title}」`}
                      onClick={() => {
                        setStatus('');
                        setModal({ kind: 'renameDeck', deck, title: deck.title, error: '' });
                      }}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      className="button danger"
                      aria-label={`删除牌组「${deck.title}」`}
                      onClick={() => {
                        setStatus('');
                        setModal({ kind: 'deleteDeck', deck, cardCount: list.length, error: '' });
                      }}
                    >
                      删除
                    </button>
                  </div>
                </div>

                {list.length === 0 ? (
                  <p className="muted smaller">
                    这个牌组还没有卡片，点击「新增卡片」填写正面与背面，或导入 Anki 卡片。
                  </p>
                ) : (
                  <div className="card-list">
                    {list.map((card) => {
                      const label = shortText(card.front);
                      const dueState = cardDueState(card);
                      return (
                        <div className="card-row" key={card.id}>
                          <div className="card-pair">
                            <strong>{card.front}</strong>
                            <small className="muted">{card.back}</small>
                            {card.basis && <small className="card-basis">依据：{card.basis}</small>}
                          </div>
                          <span className="card-state" data-due={dueState}>
                            {cardDueLabel(card)}
                          </span>
                          <div className="card-actions">
                            <button
                              type="button"
                              className="button"
                              aria-label={`编辑卡片「${label}」`}
                              onClick={() => openEditCard(card)}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="button"
                              aria-label={`${card.suspended ? '恢复' : '暂停'}卡片「${label}」`}
                              onClick={() => void handleToggleSuspend(card)}
                            >
                              {card.suspended ? '恢复' : '暂停'}
                            </button>
                            <button
                              type="button"
                              className="button danger"
                              aria-label={`删除卡片「${label}」`}
                              onClick={() => {
                                setStatus('');
                                setModal({ kind: 'deleteCard', card, error: '' });
                              }}
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
        </>
      )}

      <dialog
        ref={dialogRef}
        className="surface modal"
        aria-labelledby="cards-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          closeModal();
        }}
      >
        {modal.kind !== 'closed' && (
          <form className="modal-form" onSubmit={(event) => void handleSubmit(event)}>
            <h2 id="cards-dialog-title">
              {modal.kind === 'createCard'
                ? '新增卡片'
                : modal.kind === 'editCard'
                  ? '编辑卡片'
                  : modal.kind === 'renameDeck'
                    ? '重命名牌组'
                    : modal.kind === 'deleteDeck'
                      ? '删除牌组'
                      : modal.kind === 'deleteCard'
                        ? '删除卡片'
                        : modal.kind === 'importAnki'
                          ? '导入 Anki 卡片'
                          : '导出 Anki 卡片'}
            </h2>

            {modal.kind === 'createCard' && (
              <>
                <label className="field">
                  <span>所属牌组</span>
                  <select
                    aria-label="所属牌组"
                    value={modal.deckId}
                    onChange={(e) => setModal({ ...modal, deckId: e.target.value, error: '' })}
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>正面</span>
                  <textarea
                    aria-label="正面"
                    rows={3}
                    maxLength={MAX_CARD_TEXT_LENGTH}
                    required
                    placeholder="问题或提示"
                    value={modal.front}
                    onChange={(e) => setModal({ ...modal, front: e.target.value, error: '' })}
                  />
                </label>
                <label className="field">
                  <span>背面</span>
                  <textarea
                    aria-label="背面"
                    rows={3}
                    maxLength={MAX_CARD_TEXT_LENGTH}
                    required
                    placeholder="答案或解释"
                    value={modal.back}
                    onChange={(e) => setModal({ ...modal, back: e.target.value, error: '' })}
                  />
                </label>
              </>
            )}

            {modal.kind === 'editCard' && (
              <>
                <p className="muted smaller">
                  所属牌组：{decks.find((d) => d.id === modal.card.deckId)?.title || '牌组'}
                </p>
                <label className="field">
                  <span>正面</span>
                  <textarea
                    aria-label="正面"
                    rows={3}
                    maxLength={MAX_CARD_TEXT_LENGTH}
                    required
                    value={modal.front}
                    onChange={(e) => setModal({ ...modal, front: e.target.value, error: '' })}
                  />
                </label>
                <label className="field">
                  <span>背面</span>
                  <textarea
                    aria-label="背面"
                    rows={3}
                    maxLength={MAX_CARD_TEXT_LENGTH}
                    required
                    value={modal.back}
                    onChange={(e) => setModal({ ...modal, back: e.target.value, error: '' })}
                  />
                </label>
                {modal.hasBasisField && (
                  <>
                    <label className="field">
                      <span>依据</span>
                      <input
                        aria-label="依据"
                        type="text"
                        maxLength={MAX_CARD_BASIS_LENGTH}
                        value={modal.basis}
                        onChange={(e) => setModal({ ...modal, basis: e.target.value, error: '' })}
                      />
                    </label>
                    <p className="muted smaller">
                      AI 生成卡片时引用的资料位置，可修改或清空后隐藏依据。
                    </p>
                  </>
                )}
              </>
            )}

            {modal.kind === 'renameDeck' && (
              <>
                <label className="field">
                  <span>牌组名称</span>
                  <input
                    aria-label="牌组名称"
                    type="text"
                    maxLength={MAX_DECK_TITLE_LENGTH}
                    required
                    value={modal.title}
                    onChange={(e) => setModal({ ...modal, title: e.target.value, error: '' })}
                  />
                </label>
                <p className="muted smaller">目录里的牌组任务点会同步改名。</p>
              </>
            )}

            {modal.kind === 'deleteDeck' && (
              <div className="delete-confirm-body">
                <p>
                  确定删除牌组 <strong>{modal.deck.title}</strong> 吗？
                </p>
                <p className="danger-text">
                  将同时删除目录中的牌组任务点{modal.cardCount ? `和 ${modal.cardCount} 张卡片` : ''}，且无法恢复。
                </p>
              </div>
            )}

            {modal.kind === 'deleteCard' && (
              <div className="delete-confirm-body">
                <p>
                  确定删除卡片 <strong>{shortText(modal.card.front, 40)}</strong> 吗？
                </p>
                <p className="muted smaller">删除后无法恢复，牌组和其他卡片不受影响。</p>
              </div>
            )}

            {modal.kind === 'importAnki' && (
              <>
                <label className="field">
                  <span>Anki 文件</span>
                  <input
                    aria-label="Anki 文件"
                    type="file"
                    accept=".apkg,.txt,.tsv,.csv"
                    required
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      const base = file?.name.replace(/\.[^.]+$/, '') || '';
                      const nextTitle =
                        base && (!modal.title.trim() || modal.title === '导入牌组')
                          ? base.slice(0, MAX_DECK_TITLE_LENGTH)
                          : modal.title;
                      setModal({ ...modal, file, title: nextTitle, error: '' });
                    }}
                  />
                </label>
                <label className="field">
                  <span>导入到</span>
                  <select
                    aria-label="导入到"
                    value={modal.destination}
                    onChange={(e) => setModal({ ...modal, destination: e.target.value, error: '' })}
                  >
                    <option value="new" disabled={data.chapters.length === 0}>
                      新建牌组…
                    </option>
                    <option value="byDeck" disabled={data.chapters.length === 0}>
                      按文件牌组自动导入（保留多牌组）
                    </option>
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}（{deckCards(cards, d.id).length} 张）
                      </option>
                    ))}
                  </select>
                </label>
                {modal.destination === 'new' && (
                  <label className="field">
                    <span>牌组名称</span>
                    <input
                      aria-label="牌组名称"
                      type="text"
                      maxLength={MAX_DECK_TITLE_LENGTH}
                      value={modal.title}
                      onChange={(e) => setModal({ ...modal, title: e.target.value, error: '' })}
                    />
                  </label>
                )}
                {(modal.destination === 'new' || modal.destination === 'byDeck') && (
                  <label className="field">
                    <span>所属章节</span>
                    <select
                      aria-label="所属章节"
                      value={modal.chapterId}
                      onChange={(e) => setModal({ ...modal, chapterId: e.target.value, error: '' })}
                    >
                      {data.chapters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {'　'.repeat(Math.max(0, c.depth - 1))}
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <p className="muted smaller">
                  支持 .apkg 牌组包或制表符文本；按 Anki 标识或正反面自动去重，不会自动完成牌组任务点。
                </p>
              </>
            )}

            {modal.kind === 'exportAnki' && (
              <>
                <label className="field">
                  <span>导出范围</span>
                  <select
                    aria-label="导出范围"
                    value={modal.scope}
                    onChange={(e) => setModal({ ...modal, scope: e.target.value, error: '' })}
                  >
                    <option value="project">整个项目（{cards.length} 张卡片）</option>
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        牌组：{d.title}（{deckCards(cards, d.id).length} 张卡片）
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>文件格式</span>
                  <select
                    aria-label="文件格式"
                    value={modal.format}
                    onChange={(e) =>
                      setModal({ ...modal, format: e.target.value as 'apkg' | 'tsv', error: '' })
                    }
                  >
                    <option value="apkg">Anki 牌组包 (.apkg)</option>
                    <option value="tsv">Anki 制表符文本 (.tsv)</option>
                  </select>
                </label>
                <p className="muted smaller">
                  .apkg 保留牌组名称、暂停状态与复习历史；.tsv 包含正反面、牌组与标签。
                </p>
              </>
            )}

            {modal.error && (
              <p role="alert" className="danger-text">
                {modal.error}
              </p>
            )}

            <div className="modal-actions">
              <button type="button" className="button" onClick={closeModal} disabled={busy}>
                取消
              </button>
              <button
                type="submit"
                className={
                  modal.kind === 'deleteDeck' || modal.kind === 'deleteCard'
                    ? 'button danger'
                    : 'button primary'
                }
                disabled={busy}
              >
                {modal.kind === 'createCard'
                  ? '新增'
                  : modal.kind === 'deleteDeck' || modal.kind === 'deleteCard'
                    ? '确认删除'
                    : modal.kind === 'importAnki'
                      ? '导入'
                      : modal.kind === 'exportAnki'
                        ? '确认导出'
                        : '保存'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}
