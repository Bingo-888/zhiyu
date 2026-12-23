'use client';

import { useEffect, useRef, useState } from 'react';
import {
  buildCardUpdatePatch,
  buildProjectCards,
  cardDeletionSummary,
  deckCards,
  deckDeletionSummary,
  exportableProjectCards,
  importAnkiToProject,
  MAX_CARD_BASIS_LENGTH,
  MAX_CARD_TEXT_LENGTH,
  MAX_DECK_TITLE_LENGTH,
  validateCardText,
  validateDeckTitle,
  validateAnkiImportTarget,
  type Card,
  type Project,
  type ProjectDeckView,
  type ProjectRepository,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import { CardProvenance } from './card-provenance';
import { useSearchArrivalFocus, type SearchArrivalOutcome } from './lib/use-search-arrival-focus';
import {
  ankiExportFilename,
  exportWebAnkiBlob,
  readWebAnkiFile,
  triggerWebDownload,
} from './lib/anki';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';
import { Badge, Card as SurfaceCard } from './ui/primitives';
import { EmptyState } from './ui/states';

type Commit = <T>(
  action: (repo: ProjectRepository) => Promise<T>,
  refresh?: 'wait' | 'background',
) => Promise<T>;

type ModalState =
  | {
      kind: 'createCard';
      deckId: string;
      front: string;
      back: string;
      error: string;
      errorField: 'front' | 'back' | '';
    }
  | {
      kind: 'editCard';
      card: Card;
      front: string;
      back: string;
      basis: string;
      error: string;
      errorField: 'front' | 'back' | 'basis' | '';
    }
  | {
      kind: 'renameDeck';
      deck: Workspace['decks'][number];
      title: string;
      error: string;
      errorField: 'title' | '';
    }
  | {
      kind: 'deleteDeck';
      deck: Workspace['decks'][number];
      acknowledged: boolean;
      error: string;
      errorField: '';
    }
  | {
      kind: 'deleteCard';
      card: Card;
      acknowledged: boolean;
      error: string;
      errorField: '';
    }
  | {
      kind: 'importAnki';
      destination: string;
      title: string;
      chapterId: string;
      file: File | null;
      error: string;
      errorField: 'file' | 'title' | 'chapter' | '';
    }
  | {
      kind: 'exportAnki';
      scope: string;
      format: 'apkg' | 'tsv';
      error: string;
      errorField: '';
    };

const MODAL_TITLES: Record<ModalState['kind'], string> = {
  createCard: '新增卡片',
  editCard: '编辑卡片',
  renameDeck: '重命名牌组',
  deleteDeck: '删除牌组',
  deleteCard: '删除卡片',
  importAnki: '导入 Anki 卡片',
  exportAnki: '导出 Anki 卡片',
};

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message.trim() ? cause.message.trim() : fallback;
}

function cardStatusTone(status: ProjectDeckView['cards'][number]['status']) {
  if (status === 'due') return 'buoy' as const;
  if (status === 'completed') return 'accent' as const;
  return 'neutral' as const;
}

function fieldDescription(modal: ModalState, field: string) {
  return modal.error && modal.errorField === field ? 'cards-modal-error' : undefined;
}

export function CardsSection({
  project,
  data,
  commit,
  onGoOutline,
  onStartReview,
  arrival = null,
  arrivalHit = null,
  onArrivalHandled,
}: {
  project: Project;
  data: Workspace;
  commit: Commit;
  onGoOutline: () => void;
  onStartReview: (deckId?: string) => void;
  arrival?: SearchArrival | null;
  arrivalHit?: SearchArrival | null;
  onArrivalHandled?: (arrival: SearchArrival, outcome: SearchArrivalOutcome) => void;
}) {
  const model = buildProjectCards(data, Date.now());
  const [modal, setModal] = useState<ModalState | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const dialogOpenRef = useRef(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [pendingCards, setPendingCards] = useState<ReadonlySet<string>>(() => new Set());
  const pendingCardsRef = useRef(new Set<string>());
  const [rowError, setRowError] = useState<{ cardId: string; message: string } | null>(null);
  const mountedRef = useRef(true);

  const arrivalScope =
    arrival && (arrival.kind === 'deck' || arrival.kind === 'card') ? arrival : null;
  useSearchArrivalFocus({
    arrival: arrivalScope,
    ready: true,
    missing: Boolean(
      arrivalScope &&
        (arrivalScope.kind === 'deck'
          ? !data.decks.some((deck) => deck.id === arrivalScope.id)
          : !data.cards.some((card) => card.id === arrivalScope.id)),
    ),
    selector: (target) =>
      target.kind === 'deck'
        ? `article[data-deck-id="${CSS.escape(target.id)}"]`
        : `li[data-card-id="${CSS.escape(target.id)}"]`,
    onHandled: (target, outcome) => onArrivalHandled?.(target, outcome),
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function showModal(next: ModalState) {
    setStatus('');
    setModal(next);
    dialogOpenRef.current = true;
    setDialogOpen(true);
  }

  function requestClose() {
    if (busyRef.current) return;
    dialogOpenRef.current = false;
    setDialogOpen(false);
  }

  function finishDialog() {
    if (!dialogOpenRef.current) setModal(null);
  }

  function openCreateCard(deckId = model.decks[0]?.id) {
    if (!deckId) return;
    showModal({
      kind: 'createCard',
      deckId,
      front: '',
      back: '',
      error: '',
      errorField: '',
    });
  }

  function openEditCard(card: Card) {
    showModal({
      kind: 'editCard',
      card,
      front: card.front,
      back: card.back,
      basis: card.basis ?? '',
      error: '',
      errorField: '',
    });
  }

  function openImportAnki() {
    showModal({
      kind: 'importAnki',
      destination: model.decks[0]?.id || 'new',
      title: '导入牌组',
      chapterId: data.chapters[0]?.id || '',
      file: null,
      error: '',
      errorField: '',
    });
  }

  function openExportAnki() {
    showModal({
      kind: 'exportAnki',
      scope: 'project',
      format: 'apkg',
      error: '',
      errorField: '',
    });
  }

  async function toggleSuspend(card: Card) {
    if (pendingCardsRef.current.has(card.id)) return;
    pendingCardsRef.current.add(card.id);
    setPendingCards(new Set(pendingCardsRef.current));
    setRowError(null);
    setStatus('');
    try {
      await commit((repo) => repo.suspendCard(project.id, card.id, !card.suspended));
      if (mountedRef.current) setStatus(card.suspended ? '已恢复卡片' : '已暂停卡片');
    } catch (cause) {
      if (mountedRef.current) {
        setRowError({
          cardId: card.id,
          message: errorMessage(cause, card.suspended ? '恢复卡片失败，请重试' : '暂停卡片失败，请重试'),
        });
      }
    } finally {
      pendingCardsRef.current.delete(card.id);
      if (mountedRef.current) setPendingCards(new Set(pendingCardsRef.current));
    }
  }

  function failModal(current: ModalState, message: string, field: ModalState['errorField'] = '') {
    if (!mountedRef.current) return;
    setModal({ ...current, error: message, errorField: field } as ModalState);
  }

  async function submitModal() {
    const current = modal;
    if (!current || busyRef.current) return;
    if (
      (current.kind === 'deleteDeck' || current.kind === 'deleteCard') &&
      !current.acknowledged
    ) {
      failModal(current, '请先确认删除后无法恢复');
      return;
    }

    let action: (() => Promise<string>) | null = null;
    if (current.kind === 'createCard') {
      const front = validateCardText(current.front, '正面');
      if (!front.ok) return failModal(current, front.error, 'front');
      const back = validateCardText(current.back, '背面');
      if (!back.ok) return failModal(current, back.error, 'back');
      action = async () => {
        await commit((repo) =>
          repo.createCard(project.id, {
            deckId: current.deckId,
            front: front.text,
            back: back.text,
          }),
        );
        return '已添加卡片';
      };
    } else if (current.kind === 'editCard') {
      const built = buildCardUpdatePatch(current.card, {
        front: current.front,
        back: current.back,
        basis: current.basis,
        hasBasisField: Boolean(current.card.basis),
      });
      if (!built.ok) {
        const field = built.error.includes('正面')
          ? 'front'
          : built.error.includes('背面')
            ? 'back'
            : 'basis';
        return failModal(current, built.error, field);
      }
      if (Object.keys(built.patch).length === 0) {
        requestClose();
        return;
      }
      action = async () => {
        await commit((repo) => repo.updateCard(project.id, current.card.id, built.patch));
        return '已保存卡片';
      };
    } else if (current.kind === 'renameDeck') {
      const checked = validateDeckTitle(current.title);
      if (!checked.ok) return failModal(current, checked.error, 'title');
      action = async () => {
        await commit((repo) => repo.renameDeck(project.id, current.deck.id, checked.title));
        return '已重命名牌组';
      };
    } else if (current.kind === 'deleteDeck') {
      action = async () => {
        await commit((repo) => repo.deleteDeck(project.id, current.deck.id));
        return '已删除牌组、任务点和卡片';
      };
    } else if (current.kind === 'deleteCard') {
      action = async () => {
        await commit((repo) => repo.deleteCard(project.id, current.card.id));
        return '已删除卡片';
      };
    } else if (current.kind === 'importAnki') {
      if (!current.file || !current.file.size) {
        return failModal(current, '请选择要导入的 Anki 文件', 'file');
      }
      const checked = validateAnkiImportTarget({
        destination: current.destination,
        title: current.title,
        chapterId: current.chapterId,
      });
      if (!checked.ok) {
        const field = checked.error.includes('章节')
          ? 'chapter'
          : current.destination === 'new'
            ? 'title'
            : '';
        return failModal(current, checked.error, field);
      }
      const file = current.file;
      action = async () => {
        const parsed = await readWebAnkiFile(file);
        if (!parsed.length) throw new Error('没有找到可导入的问答卡，请检查文件后重试');
        let outcomeStatus = '';
        await commit(async (repo) => {
          const outcome = await importAnkiToProject(repo, {
            projectId: project.id,
            chapterId: current.chapterId,
            destination: current.destination,
            title: current.title,
            parsed,
            existingCards: data.cards,
          });
          outcomeStatus = outcome.status;
        });
        return outcomeStatus;
      };
    } else {
      const scoped = current.scope === 'project'
        ? data.cards
        : deckCards(data.cards, current.scope);
      const exportable = exportableProjectCards(scoped, data.decks);
      if (!exportable.length) {
        return failModal(current, '当前范围没有可导出的卡片，请换一个范围', '');
      }
      action = async () => {
        const scopeTitle =
          current.scope === 'project'
            ? project.title
            : model.decks.find((deck) => deck.id === current.scope)?.title || '牌组';
        const filename = ankiExportFilename(scopeTitle, current.format);
        const blob = await exportWebAnkiBlob(exportable, current.format);
        triggerWebDownload(filename, blob);
        return `已导出 ${filename}`;
      };
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const message = await action();
      if (!mountedRef.current) return;
      setStatus(message);
      dialogOpenRef.current = false;
      setDialogOpen(false);
    } catch (cause) {
      failModal(current, errorMessage(cause, '保存失败，请检查后重试'));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  const modalTitle = modal ? MODAL_TITLES[modal.kind] : '';
  const modalSubmitLabel =
    modal?.kind === 'createCard'
      ? '新增'
      : modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard'
        ? '确认删除'
        : modal?.kind === 'importAnki'
          ? '开始导入'
          : modal?.kind === 'exportAnki'
            ? '确认导出'
            : '保存';
  const modalBusyLabel =
    modal?.kind === 'createCard'
      ? '正在新增…'
      : modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard'
        ? '正在删除…'
        : modal?.kind === 'importAnki'
          ? '正在导入…'
          : modal?.kind === 'exportAnki'
            ? '正在导出…'
            : '正在保存…';
  const deleteDeckImpact =
    modal?.kind === 'deleteDeck' ? deckDeletionSummary(data, modal.deck.id) : null;
  const deleteCardImpact =
    modal?.kind === 'deleteCard' ? cardDeletionSummary(data, modal.card.id) : null;
  const dialogDescribedBy =
    modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard'
      ? 'cards-delete-impact'
      : undefined;

  return (
    <section className="cards-panel" aria-labelledby="cards-page-title">
      <header className="cards-heading">
        <div>
          <p className="cards-eyebrow">卡片</p>
          <h2 id="cards-page-title" tabIndex={-1}>
            按牌组整理，再专注复习
          </h2>
          <p>
            {model.deckCount
              ? `共 ${model.deckCount} 个牌组、${model.cardCount} 张卡片；${model.dueCount ? `有 ${model.dueCount} 张等待复习` : '当前没有到期卡片'}。`
              : '先在学习目录中创建牌组任务点，或从 Anki 导入已有内容。'}
          </p>
        </div>
        <div className="cards-heading-actions">
          {model.primaryAction === 'review' && (
            <Button
              variant="primary"
              data-focus-key="cards:review-all"
              onClick={() => onStartReview()}
            >
              {model.primaryLabel}
            </Button>
          )}
          {model.primaryAction === 'createCard' && (
            <Button
              variant="primary"
              data-focus-key="cards:create"
              onClick={() => openCreateCard()}
            >
              {model.primaryLabel}
            </Button>
          )}
        </div>
      </header>

      {status && (
        <p role="status" className="cards-status">
          {status}
        </p>
      )}

      {model.deckCount > 0 && (
        <>
          <div className="cards-summary" aria-label="项目卡片摘要">
            <div>
              <span>待复习</span>
              <strong className="tabular">{model.dueCount}</strong>
            </div>
            <div>
              <span>已复习</span>
              <strong className="tabular">{model.reviewedCount}</strong>
            </div>
            <div>
              <span>已暂停</span>
              <strong className="tabular">{model.suspendedCount}</strong>
            </div>
            <div className="cards-tools">
              <Button variant="text" onClick={openImportAnki}>
                导入 Anki
              </Button>
              <Button variant="text" onClick={openExportAnki}>
                导出 Anki
              </Button>
            </div>
          </div>

          <div className="cards-deck-list">
            {model.decks.map((deck) => (
              <SurfaceCard
                key={deck.id}
                className="cards-deck-card"
                labelledBy={`cards-deck-${deck.id}`}
                data-deck-id={deck.id}
                tabIndex={-1}
                data-search-arrival={
                  arrivalHit?.kind === 'deck' && arrivalHit.id === deck.id ? 'true' : undefined
                }
              >
                <header className="cards-deck-header">
                  <div className="cards-deck-identity">
                    <div className="cards-deck-title-line">
                      <h3 id={`cards-deck-${deck.id}`}>{deck.title}</h3>
                      <Badge tone={deck.dueCount ? 'buoy' : deck.completed ? 'accent' : 'neutral'}>
                        {deck.statusLabel}
                      </Badge>
                    </div>
                    <p>
                      {deck.cardCount} 张卡片 · 新卡片 {deck.newCount} · 已复习{' '}
                      {deck.reviewedCount}
                      {deck.suspendedCount ? ` · 已暂停 ${deck.suspendedCount}` : ''}
                    </p>
                  </div>
                  <div className="cards-deck-actions">
                    {deck.dueCount > 0 && (
                      <Button
                        variant="secondary"
                        data-focus-key={`cards:review:${deck.id}`}
                        aria-label={`开始复习牌组「${deck.title}」，${deck.dueCount} 张`}
                        onClick={() => onStartReview(deck.id)}
                      >
                        开始复习 {deck.dueCount} 张
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      aria-label={`在牌组「${deck.title}」中新增卡片`}
                      onClick={() => openCreateCard(deck.id)}
                    >
                      新增卡片
                    </Button>
                    <details className="cards-overflow">
                      <summary aria-label={`管理牌组「${deck.title}」`}>
                        <span aria-hidden="true">•••</span>
                        <span className="sr-only">更多操作</span>
                      </summary>
                      <div className="cards-overflow-menu">
                        <Button
                          variant="text"
                          aria-label={`重命名牌组「${deck.title}」`}
                          onClick={() => {
                            showModal({
                              kind: 'renameDeck',
                              deck: deck.deck,
                              title: deck.title,
                              error: '',
                              errorField: '',
                            });
                          }}
                        >
                          重命名牌组
                        </Button>
                        <Button
                          variant="dangerText"
                          aria-label={`删除牌组「${deck.title}」`}
                          onClick={() => {
                            showModal({
                              kind: 'deleteDeck',
                              deck: deck.deck,
                              acknowledged: false,
                              error: '',
                              errorField: '',
                            });
                          }}
                        >
                          删除牌组
                        </Button>
                      </div>
                    </details>
                  </div>
                </header>

                <div
                  className="cards-deck-progress"
                  role="progressbar"
                  aria-label={`「${deck.title}」学习进度`}
                  aria-valuemin={0}
                  aria-valuemax={deck.cardCount}
                  aria-valuenow={deck.reviewedCount}
                  aria-valuetext={deck.progressLabel}
                >
                  <div className="cards-deck-progress-track" aria-hidden="true">
                    <span style={{ width: `${deck.progressPercent}%` }} />
                  </div>
                  <p>
                    <span>{deck.progressLabel}</span>
                    <strong className="tabular">{deck.progressPercent}%</strong>
                  </p>
                </div>

                {deck.cards.length === 0 ? (
                  <div className="cards-deck-empty">
                    <p>这个牌组还没有卡片。添加第一张，或者把暂停的卡片恢复后再复习。</p>
                    <Button
                      variant="secondary"
                      aria-label={`在空牌组「${deck.title}」中新增第一张卡片`}
                      onClick={() => openCreateCard(deck.id)}
                    >
                      新增第一张卡片
                    </Button>
                  </div>
                ) : (
                  <ul className="cards-list">
                    {deck.cards.map((card) => {
                      const shortFront =
                        card.front.replace(/\s+/g, ' ').trim().slice(0, 32) ||
                        '未命名卡片';
                      const pending = pendingCards.has(card.id);
                      return (
                        <li
                          className="cards-row"
                          key={card.id}
                          data-card-id={card.id}
                          data-search-arrival={
                            arrivalHit?.kind === 'card' && arrivalHit.id === card.id
                              ? 'true'
                              : undefined
                          }
                          data-provenance-fallback="true"
                          data-status={card.status}
                          tabIndex={-1}
                        >
                          <div className="cards-row-copy">
                            <p className="cards-front">{card.front}</p>
                            <dl>
                              <div>
                                <dt>背面</dt>
                                <dd>{card.back}</dd>
                              </div>
                              {(card.basis || card.sourceAnnotationId) && (
                                <div className="cards-basis">
                                  <dt>依据</dt>
                                  <dd>
                                    {card.basis}
                                    <CardProvenance
                                      projectId={project.id}
                                      cardId={card.id}
                                      annotationId={card.sourceAnnotationId}
                                      fallbackElement={() =>
                                        document.querySelector<HTMLElement>(
                                          `[data-card-id="${CSS.escape(card.id)}"]`,
                                        )}
                                    />
                                  </dd>
                                </div>
                              )}
                            </dl>
                          </div>
                          <div className="cards-row-side">
                            <Badge tone={cardStatusTone(card.status)}>{card.statusLabel}</Badge>
                            <div className="cards-row-actions">
                              <Button
                                variant="text"
                                aria-label={`编辑卡片「${shortFront}」`}
                                onClick={() => openEditCard(card)}
                              >
                                编辑
                              </Button>
                              <Button
                                variant="text"
                                aria-label={`${card.suspended ? '恢复' : '暂停'}卡片「${shortFront}」`}
                                busy={pending}
                                busyLabel={card.suspended ? '恢复中…' : '暂停中…'}
                                onClick={() => void toggleSuspend(card)}
                              >
                                {card.suspended ? '恢复' : '暂停'}
                              </Button>
                              <details className="cards-overflow">
                                <summary aria-label={`更多操作：卡片「${shortFront}」`}>
                                  <span aria-hidden="true">•••</span>
                                  <span className="sr-only">更多操作</span>
                                </summary>
                                <div className="cards-overflow-menu">
                                  <Button
                                    variant="dangerText"
                                    aria-label={`删除卡片「${shortFront}」`}
                                    onClick={() => {
                                      showModal({
                                        kind: 'deleteCard',
                                        card,
                                        acknowledged: false,
                                        error: '',
                                        errorField: '',
                                      });
                                    }}
                                  >
                                    删除卡片
                                  </Button>
                                </div>
                              </details>
                            </div>
                            {rowError?.cardId === card.id && (
                              <p role="alert" className="cards-row-error">
                                {rowError.message}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </SurfaceCard>
            ))}
          </div>
        </>
      )}

      {model.deckCount === 0 && (
        <>
          <EmptyState
            title="项目内还没有牌组"
            description="牌组来自学习目录中的牌组任务点。创建后即可在这里添加卡片、导入 Anki，并在到期时开始专注复习。"
            action={
              <div className="cards-empty-actions">
                <Button variant="primary" onClick={onGoOutline}>
                  {model.primaryLabel}
                </Button>
                {data.chapters.length > 0 && (
                  <Button variant="text" onClick={openImportAnki}>
                    从 Anki 导入
                  </Button>
                )}
              </div>
            }
          />
          <p className="cards-empty-note">
            Anki 导入会把每张卡片的安全副本留在本项目内；其他项目不会受到影响。
          </p>
        </>
      )}

      <Dialog
        open={dialogOpen}
        title={modalTitle}
        onRequestClose={requestClose}
        onSubmit={() => void submitModal()}
        busy={busy}
        describedBy={dialogDescribedBy}
        onClosed={finishDialog}
        actions={
          <>
            <Button variant="text" disabled={busy} onClick={requestClose}>
              取消
            </Button>
            <Button
              type="submit"
              variant={
                modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard'
                  ? 'danger'
                  : 'primary'
              }
              busy={busy}
              busyLabel={modalBusyLabel}
              disabled={
                (modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard') &&
                !modal.acknowledged
              }
            >
              {modalSubmitLabel}
            </Button>
          </>
        }
      >
        {modal?.kind === 'createCard' && (
          <div className="cards-form">
            <label className="ui-field">
              <span className="ui-field-label">所属牌组</span>
              <select
                className="ui-input"
                value={modal.deckId}
                onChange={(event) => setModal({ ...modal, deckId: event.target.value, error: '' })}
              >
                {model.decks.map((deck) => (
                  <option key={deck.id} value={deck.id}>
                    {deck.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="ui-field">
              <span className="ui-field-label">正面</span>
              <textarea
                className="ui-input cards-textarea"
                rows={4}
                maxLength={MAX_CARD_TEXT_LENGTH}
                aria-label="正面"
                aria-invalid={modal.errorField === 'front' || undefined}
                aria-describedby={fieldDescription(modal, 'front')}
                placeholder="写下问题或提示"
                value={modal.front}
                onChange={(event) =>
                  setModal({ ...modal, front: event.target.value, error: '', errorField: '' })
                }
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">背面</span>
              <textarea
                className="ui-input cards-textarea"
                rows={4}
                maxLength={MAX_CARD_TEXT_LENGTH}
                aria-label="背面"
                aria-invalid={modal.errorField === 'back' || undefined}
                aria-describedby={fieldDescription(modal, 'back')}
                placeholder="写下答案或解释"
                value={modal.back}
                onChange={(event) =>
                  setModal({ ...modal, back: event.target.value, error: '', errorField: '' })
                }
              />
            </label>
          </div>
        )}

        {modal?.kind === 'editCard' && (
          <div className="cards-form">
            <p className="cards-form-note">
              所属牌组：{model.decks.find((deck) => deck.id === modal.card.deckId)?.title || '牌组'}
            </p>
            <label className="ui-field">
              <span className="ui-field-label">正面</span>
              <textarea
                className="ui-input cards-textarea"
                rows={4}
                maxLength={MAX_CARD_TEXT_LENGTH}
                aria-label="正面"
                aria-invalid={modal.errorField === 'front' || undefined}
                aria-describedby={fieldDescription(modal, 'front')}
                value={modal.front}
                onChange={(event) =>
                  setModal({ ...modal, front: event.target.value, error: '', errorField: '' })
                }
              />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">背面</span>
              <textarea
                className="ui-input cards-textarea"
                rows={4}
                maxLength={MAX_CARD_TEXT_LENGTH}
                aria-label="背面"
                aria-invalid={modal.errorField === 'back' || undefined}
                aria-describedby={fieldDescription(modal, 'back')}
                value={modal.back}
                onChange={(event) =>
                  setModal({ ...modal, back: event.target.value, error: '', errorField: '' })
                }
              />
            </label>
            {modal.card.basis && (
              <label className="ui-field">
                <span className="ui-field-label">依据</span>
                <input
                  className="ui-input"
                  type="text"
                  maxLength={MAX_CARD_BASIS_LENGTH}
                  aria-label="依据"
                  aria-invalid={modal.errorField === 'basis' || undefined}
                  aria-describedby={fieldDescription(modal, 'basis')}
                  value={modal.basis}
                  onChange={(event) =>
                    setModal({ ...modal, basis: event.target.value, error: '', errorField: '' })
                  }
                />
                <span className="ui-field-hint">写明它出自资料的页码、章节或时间点。</span>
              </label>
            )}
          </div>
        )}

        {modal?.kind === 'renameDeck' && (
          <div className="cards-form">
            <label className="ui-field">
              <span className="ui-field-label">牌组名称</span>
              <input
                className="ui-input"
                type="text"
                maxLength={MAX_DECK_TITLE_LENGTH}
                aria-label="牌组名称"
                aria-invalid={modal.errorField === 'title' || undefined}
                aria-describedby={fieldDescription(modal, 'title')}
                value={modal.title}
                onChange={(event) =>
                  setModal({ ...modal, title: event.target.value, error: '', errorField: '' })
                }
              />
              <span className="ui-field-hint">学习目录里的同名任务点会一起改名。</span>
            </label>
          </div>
        )}

        {modal?.kind === 'deleteDeck' && deleteDeckImpact && (
          <div className="cards-delete-copy" id="cards-delete-impact">
            <p>
              删除牌组 <strong>{modal.deck.title}</strong> 会一并移除：
            </p>
            <ul>
              {deleteDeckImpact.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <label className="cards-ack">
              <input
                type="checkbox"
                checked={modal.acknowledged}
                onChange={(event) =>
                  setModal({ ...modal, acknowledged: event.target.checked, error: '' })
                }
              />
              <span>我已知晓，删除牌组及其内容后无法恢复</span>
            </label>
          </div>
        )}

        {modal?.kind === 'deleteCard' && deleteCardImpact && (
          <div className="cards-delete-copy" id="cards-delete-impact">
            <p>
              从牌组 <strong>{deleteCardImpact.deckTitle}</strong> 删除这张抽认卡：
            </p>
            <ul>
              {deleteCardImpact.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <label className="cards-ack">
              <input
                type="checkbox"
                checked={modal.acknowledged}
                onChange={(event) =>
                  setModal({ ...modal, acknowledged: event.target.checked, error: '' })
                }
              />
              <span>我已知晓，这张卡片删除后无法恢复</span>
            </label>
          </div>
        )}

        {modal?.kind === 'importAnki' && (
          <div className="cards-form">
            <label className="ui-field">
              <span className="ui-field-label">Anki 文件</span>
              <input
                className="ui-input cards-file-input"
                type="file"
                accept=".apkg,.txt,.tsv,.csv"
                aria-label="Anki 文件"
                aria-invalid={modal.errorField === 'file' || undefined}
                aria-describedby={fieldDescription(modal, 'file')}
                onChange={(event) => {
                  const file = event.target.files?.[0] || null;
                  const base = file?.name.replace(/\.[^.]+$/, '') || '';
                  setModal({
                    ...modal,
                    file,
                    title: base && modal.title === '导入牌组'
                      ? base.slice(0, MAX_DECK_TITLE_LENGTH)
                      : modal.title,
                    error: '',
                    errorField: '',
                  });
                }}
              />
              <span className="ui-field-hint">
                {modal.file ? `已选择：${modal.file.name}` : '支持 .apkg 牌组包或制表符文本。'}
              </span>
            </label>
            <label className="ui-field">
              <span className="ui-field-label">导入到</span>
              <select
                className="ui-input"
                value={modal.destination}
                onChange={(event) =>
                  setModal({ ...modal, destination: event.target.value, error: '', errorField: '' })
                }
              >
                <option value="new" disabled={data.chapters.length === 0}>
                  新建牌组
                </option>
                <option value="byDeck" disabled={data.chapters.length === 0}>
                  按文件牌组自动导入
                </option>
                {model.decks.map((deck) => (
                  <option key={deck.id} value={deck.id}>
                    {deck.title}（{deck.cardCount} 张）
                  </option>
                ))}
              </select>
            </label>
            {modal.destination === 'new' && (
              <label className="ui-field">
                <span className="ui-field-label">牌组名称</span>
                <input
                  className="ui-input"
                  type="text"
                  maxLength={MAX_DECK_TITLE_LENGTH}
                  aria-label="牌组名称"
                  aria-invalid={modal.errorField === 'title' || undefined}
                  aria-describedby={fieldDescription(modal, 'title')}
                  value={modal.title}
                  onChange={(event) =>
                    setModal({ ...modal, title: event.target.value, error: '', errorField: '' })
                  }
                />
              </label>
            )}
            {(modal.destination === 'new' || modal.destination === 'byDeck') && (
              <label className="ui-field">
                <span className="ui-field-label">所属章节</span>
                <select
                  className="ui-input"
                  value={modal.chapterId}
                  aria-invalid={modal.errorField === 'chapter' || undefined}
                  aria-describedby={fieldDescription(modal, 'chapter')}
                  onChange={(event) =>
                    setModal({ ...modal, chapterId: event.target.value, error: '', errorField: '' })
                  }
                >
                  {data.chapters.map((chapter) => (
                    <option key={chapter.id} value={chapter.id}>
                      {'　'.repeat(Math.max(0, chapter.depth - 1))}
                      {chapter.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className="cards-form-note">
              按 Anki 标识或正反面自动去重；导入的复习历史不会自动完成牌组任务点。
            </p>
          </div>
        )}

        {modal?.kind === 'exportAnki' && (
          <div className="cards-form">
            <label className="ui-field">
              <span className="ui-field-label">导出范围</span>
              <select
                className="ui-input"
                value={modal.scope}
                onChange={(event) =>
                  setModal({ ...modal, scope: event.target.value, error: '' })
                }
              >
                <option value="project">整个项目（{data.cards.length} 张卡片）</option>
                {model.decks.map((deck) => (
                  <option key={deck.id} value={deck.id}>
                    牌组：{deck.title}（{deck.cardCount} 张卡片）
                  </option>
                ))}
              </select>
            </label>
            <label className="ui-field">
              <span className="ui-field-label">文件格式</span>
              <select
                className="ui-input"
                value={modal.format}
                onChange={(event) =>
                  setModal({
                    ...modal,
                    format: event.target.value as 'apkg' | 'tsv',
                    error: '',
                  })
                }
              >
                <option value="apkg">Anki 牌组包 (.apkg)</option>
                <option value="tsv">Anki 制表符文本 (.tsv)</option>
              </select>
            </label>
            <p className="cards-form-note">
              .apkg 保留牌组名称、暂停状态与复习历史；.tsv 包含正反面、牌组与标签。
            </p>
          </div>
        )}

        {modal?.error && (
          <p id="cards-modal-error" className="cards-form-error" role="alert">
            {modal.error}
          </p>
        )}
      </Dialog>
    </section>
  );
}
