import { applyFsrsReview, isValidGrade } from './cards.js';
import {
  deckCards,
  deckComplete,
  emptyCardSchedule,
  MAX_ANKI_KEY_LENGTH,
  MAX_CARD_TAGS,
  MAX_GENERATED_CARDS,
  MAX_IMPORTED_CARDS,
  normalizeCardSchedule,
  normalizeReviewLogs,
  validateCardBasis,
  validateCardText,
  validateDeckTitle,
  type Card,
  type Deck,
} from './decks.js';
import {
  importedProjectCards,
  qaSignature,
  type ImportedCardInput,
} from './project-anki.js';
import { generateId, StorageError } from './project.js';
import {
  captureReviewAfter,
  captureReviewBefore,
  createReviewUndoRegistry,
  type ReviewCardResult,
  type ReviewUndoHandle,
  type ReviewUndoResult,
} from './review-undo.js';
import type { SqlDatabase, SqlQueryExecutor } from './types.js';

export type WorkspaceReader = (
  tx: SqlQueryExecutor,
  project: string,
) => Promise<{
  chapters: Array<{ id: string }>;
  tasks: Array<{ id: string; task_type: string; chapter_id: string; sort_order: number; completed: number }>;
  decks: Deck[];
  cards: Card[];
}>;

export async function insertCardRow(tx: SqlQueryExecutor, card: Card): Promise<void> {
  await tx.run(
    `INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,anki_key,tags_json,created_at,updated_at,source_annotation_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      card.id,
      card.projectId,
      card.deckId,
      card.front,
      card.back,
      card.basis ?? null,
      card.suspended ? 1 : 0,
      card.schedule.due.getTime(),
      card.schedule.reps,
      card.schedule.lapses,
      JSON.stringify(card.schedule),
      JSON.stringify(card.reviews),
      card.ankiKey ?? null,
      card.tags && card.tags.length > 0 ? JSON.stringify(card.tags) : null,
      card.createdAt,
      card.updatedAt,
      card.sourceAnnotationId ?? null,
    ],
  );
}

function buildImportedCardRecord(
  raw: ImportedCardInput,
  project: string,
  deckId: string,
  time: number,
): Card {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StorageError('INVALID_IMPORT', '导入内容无效');
  }
  const front = validateCardText(raw.front, '正面');
  if (!front.ok) throw new StorageError(front.code, front.error);
  const back = validateCardText(raw.back, '背面');
  if (!back.ok) throw new StorageError(back.code, back.error);
  if (raw.suspended !== undefined && typeof raw.suspended !== 'boolean') {
    throw new StorageError('INVALID_IMPORT', '卡片暂停状态无效');
  }
  let tags: string[] | undefined;
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags) || raw.tags.some((tag: unknown) => typeof tag !== 'string')) {
      throw new StorageError('INVALID_IMPORT', '卡片标签格式无效');
    }
    tags = (raw.tags as string[]).map((tag) => tag.trim()).filter(Boolean).slice(0, MAX_CARD_TAGS);
  }
  let ankiKey: string | undefined;
  if (raw.ankiKey !== undefined) {
    if (typeof raw.ankiKey !== 'string') {
      throw new StorageError('INVALID_IMPORT', 'Anki 卡片标识格式无效');
    }
    ankiKey = raw.ankiKey.trim().slice(0, MAX_ANKI_KEY_LENGTH) || undefined;
  }
  const schedule = normalizeCardSchedule(raw.schedule, time);
  const reviews = normalizeReviewLogs(raw.reviews).map((log) => ({ ...log, imported: true as const }));
  return {
    id: generateId(),
    projectId: project,
    deckId,
    front: front.text,
    back: back.text,
    suspended: raw.suspended === true,
    schedule,
    reviews,
    ...(ankiKey ? { ankiKey } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    createdAt: time,
    updatedAt: time,
  };
}

export function deckOperations(db: SqlDatabase, now: () => number, read: WorkspaceReader) {
  const reviewUndo = createReviewUndoRegistry(now);

  async function insertDeckAndTaskPoint(
    tx: SqlQueryExecutor,
    project: string,
    chapter: string,
    title: string,
    order: number,
    time: number,
  ): Promise<{ taskPointId: string; deckId: string }> {
    const taskPointId = generateId();
    const deckId = generateId();
    await tx.run(
      "INSERT INTO task_points (id,project_id,chapter_id,title,task_type,sort_order,created_at,updated_at) VALUES (?,?,?,?,'deck',?,?,?)",
      [taskPointId, project, chapter, title, order, time, time],
    );
    await tx.run(
      'INSERT INTO decks (id,project_id,task_point_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?)',
      [deckId, project, taskPointId, title, time, time],
    );
    return { taskPointId, deckId };
  }

  return {
    saveDeckTask(
      project: string,
      input: { chapter: string; title: string; id?: string },
    ): Promise<{ taskPointId: string; deckId: string }> {
      const { chapter, title, id } = input;
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        if (!view.chapters.some((c) => c.id === chapter)) {
          throw new StorageError('CHAPTER_NOT_FOUND', '请选择章节');
        }
        const checked = validateDeckTitle(title);
        if (!checked.ok) throw new StorageError(checked.code, checked.error);
        const time = now();
        const order = Math.max(0, ...view.tasks.map((t) => Number(t.sort_order))) + 1;
        if (id) {
          const old = view.tasks.find((t) => t.id === id);
          if (!old || old.task_type !== 'deck') {
            throw new StorageError('TASK_POINT_NOT_FOUND', '牌组任务点不存在');
          }
          const deck = view.decks.find((d) => d.taskPointId === id);
          if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到对应的牌组');
          await tx.run(
            'UPDATE task_points SET chapter_id=?,title=?,sort_order=?,updated_at=? WHERE project_id=? AND id=?',
            [chapter, checked.title, old.chapter_id === chapter ? old.sort_order : order, time, project, id],
          );
          await tx.run('UPDATE decks SET title=?,updated_at=? WHERE project_id=? AND id=?', [
            checked.title,
            time,
            project,
            deck.id,
          ]);
          return { taskPointId: id, deckId: deck.id };
        }
        return insertDeckAndTaskPoint(tx, project, chapter, checked.title, order, time);
      });
    },

    renameDeck(project: string, deckId: string, rawTitle: string): Promise<Deck> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        const checked = validateDeckTitle(rawTitle);
        if (!checked.ok) throw new StorageError(checked.code, checked.error);
        const time = now();
        await tx.run('UPDATE decks SET title=?,updated_at=? WHERE project_id=? AND id=?', [
          checked.title,
          time,
          project,
          deckId,
        ]);
        await tx.run('UPDATE task_points SET title=?,updated_at=? WHERE project_id=? AND id=?', [
          checked.title,
          time,
          project,
          deck.taskPointId,
        ]);
        return { ...deck, title: checked.title, updatedAt: time };
      });
    },

    deleteDeck(project: string, deckId: string): Promise<void> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        await tx.run('DELETE FROM cards WHERE project_id=? AND deck_id=?', [project, deckId]);
        await tx.run('DELETE FROM decks WHERE project_id=? AND id=?', [project, deckId]);
        await tx.run('DELETE FROM task_points WHERE project_id=? AND id=?', [project, deck.taskPointId]);
      });
    },

    createCard(
      project: string,
      input: { deckId: string; front: string; back: string; basis?: string; id?: string },
    ): Promise<Card> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === input.deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        const front = validateCardText(input.front, '正面');
        if (!front.ok) throw new StorageError(front.code, front.error);
        const back = validateCardText(input.back, '背面');
        if (!back.ok) throw new StorageError(back.code, back.error);
        let basis: string | undefined;
        if (input.basis !== undefined && input.basis.trim()) {
          const checkedBasis = validateCardBasis(input.basis);
          if (!checkedBasis.ok) throw new StorageError(checkedBasis.code, checkedBasis.error);
          basis = checkedBasis.text;
        }
        const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : generateId();
        if (view.cards.some((c) => c.id === id)) {
          throw new StorageError('DUPLICATE_CARD_ID', '卡片标识已存在');
        }
        const time = now();
        const card: Card = {
          id,
          projectId: project,
          deckId: deck.id,
          front: front.text,
          back: back.text,
          ...(basis ? { basis } : {}),
          suspended: false,
          schedule: emptyCardSchedule(time),
          reviews: [],
          createdAt: time,
          updatedAt: time,
        };
        await insertCardRow(tx, card);
        await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, deck.id]);
        return card;
      });
    },

    createManyCards(
      project: string,
      input: { taskPointId: string; cards: ReadonlyArray<{ front: string; back: string; basis: string }> },
    ) {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const taskPoint = view.tasks.find((t) => t.id === input.taskPointId);
        if (!taskPoint) throw new StorageError('TASK_POINT_NOT_FOUND', '找不到指定的任务点');
        if (taskPoint.task_type !== 'deck') {
          throw new StorageError('INVALID_TASK_POINT_TYPE', '只有牌组任务点可以生成卡片');
        }
        const deck = view.decks.find((d) => d.taskPointId === taskPoint.id);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到任务点对应的牌组');
        if (!Array.isArray(input.cards) || input.cards.length === 0) {
          throw new StorageError('INVALID_CARDS', '没有可新增的卡片');
        }
        if (input.cards.length > MAX_GENERATED_CARDS) {
          throw new StorageError('TOO_MANY_CARDS', `一次最多生成 ${MAX_GENERATED_CARDS} 张卡片，请分批生成`);
        }

        const seen = new Set(
          view.cards.filter((c) => c.deckId === deck.id).map((c) => qaSignature(c)),
        );
        const time = now();
        const created: Card[] = [];
        let skipped = 0;

        for (const raw of input.cards) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new StorageError('INVALID_CARDS', '卡片内容无效');
          }
          const front = validateCardText(raw.front, '正面');
          if (!front.ok) throw new StorageError(front.code, front.error);
          const back = validateCardText(raw.back, '背面');
          if (!back.ok) throw new StorageError(back.code, back.error);
          const basis = validateCardBasis(raw.basis);
          if (!basis.ok) throw new StorageError(basis.code, basis.error);
          const sig = qaSignature({ front: front.text, back: back.text });
          if (seen.has(sig)) {
            skipped += 1;
            continue;
          }
          seen.add(sig);
          const card: Card = {
            id: generateId(),
            projectId: project,
            deckId: deck.id,
            front: front.text,
            back: back.text,
            basis: basis.text,
            suspended: false,
            schedule: emptyCardSchedule(time),
            reviews: [],
            createdAt: time,
            updatedAt: time,
          };
          await insertCardRow(tx, card);
          created.push(card);
        }

        if (created.length > 0) {
          await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, deck.id]);
        }
        return {
          deck: created.length > 0 ? { ...deck, updatedAt: time } : deck,
          taskPoint,
          cards: created,
          skipped,
        };
      });
    },

    updateCard(
      project: string,
      cardId: string,
      patch: { front?: string; back?: string; basis?: string | null },
    ): Promise<Card> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const existing = view.cards.find((c) => c.id === cardId);
        if (!existing) throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        let front = existing.front;
        let back = existing.back;
        let changed = false;
        if (patch.front !== undefined) {
          const checked = validateCardText(patch.front, '正面');
          if (!checked.ok) throw new StorageError(checked.code, checked.error);
          changed = changed || checked.text !== front;
          front = checked.text;
        }
        if (patch.back !== undefined) {
          const checked = validateCardText(patch.back, '背面');
          if (!checked.ok) throw new StorageError(checked.code, checked.error);
          changed = changed || checked.text !== back;
          back = checked.text;
        }
        let basis = existing.basis;
        let basisChanged = false;
        if ('basis' in patch) {
          const raw = typeof patch.basis === 'string' ? patch.basis : '';
          if (!raw.trim()) {
            basisChanged = basis !== undefined;
            basis = undefined;
          } else {
            const checked = validateCardBasis(raw);
            if (!checked.ok) throw new StorageError(checked.code, checked.error);
            basisChanged = checked.text !== basis;
            basis = checked.text;
          }
        }
        if (!changed && !basisChanged) {
          throw new StorageError('NO_CHANGE', '没有需要保存的修改');
        }
        const time = now();
        await tx.run(
          'UPDATE cards SET front=?,back=?,basis=?,updated_at=? WHERE project_id=? AND id=?',
          [front, back, basis ?? null, time, project, cardId],
        );
        const updated: Card = { ...existing, front, back, updatedAt: time };
        if (basis === undefined) delete updated.basis;
        else updated.basis = basis;
        return updated;
      });
    },

    suspendCard(project: string, cardId: string, suspended: boolean): Promise<Card> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const existing = view.cards.find((c) => c.id === cardId);
        if (!existing) throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        if (typeof suspended !== 'boolean') {
          throw new StorageError('INVALID_SUSPENDED', '卡片暂停状态无效');
        }
        const time = now();
        await tx.run('UPDATE cards SET suspended=?,updated_at=? WHERE project_id=? AND id=?', [
          suspended ? 1 : 0,
          time,
          project,
          cardId,
        ]);
        return { ...existing, suspended, updatedAt: time };
      });
    },

    deleteCard(project: string, cardId: string): Promise<void> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        if (!view.cards.some((c) => c.id === cardId)) {
          throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        }
        await tx.run('DELETE FROM cards WHERE project_id=? AND id=?', [project, cardId]);
      });
    },

    reviewCard(
      project: string,
      cardId: string,
      rating: number,
    ): Promise<ReviewCardResult> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const existing = view.cards.find((c) => c.id === cardId);
        if (!existing) throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        if (!isValidGrade(rating)) {
          throw new StorageError('INVALID_RATING', '请选择 1–4 档 FSRS 评分');
        }
        if (existing.suspended) {
          throw new StorageError('CARD_SUSPENDED', '卡片已暂停，无法复习');
        }
        const time = now();
        const before = await captureReviewBefore(tx, project, cardId, existing.deckId);
        const nextCard = { ...applyFsrsReview(existing, rating, new Date(time)), updatedAt: time };
        const cardUpdate = await tx.run(
          `UPDATE cards SET due_at=?,reps=?,lapses=?,state_json=?,logs_json=?,updated_at=?
           WHERE project_id=? AND id=?`,
          [
            nextCard.schedule.due.getTime(),
            nextCard.schedule.reps,
            nextCard.schedule.lapses,
            JSON.stringify(nextCard.schedule),
            JSON.stringify(nextCard.reviews),
            time,
            project,
            cardId,
          ],
        );
        if (cardUpdate.changes !== 1) {
          throw new StorageError('REVIEW_UPDATE_FAILED', '保存评分失败，请重试');
        }

        const deck = view.decks.find((d) => d.id === nextCard.deckId) ?? null;
        let taskPointCompleted: { id: string; completedAt: number } | null = null;
        if (deck) {
          const updatedCards = view.cards.map((c) => (c.id === cardId ? nextCard : c));
          const taskPoint = view.tasks.find((t) => t.task_type === 'deck' && t.id === deck.taskPointId);
          if (taskPoint && !Number(taskPoint.completed) && deckComplete(deck, updatedCards)) {
            const taskUpdate = await tx.run(
              'UPDATE task_points SET completed=1,completed_at=?,updated_at=? WHERE project_id=? AND id=?',
              [time, time, project, taskPoint.id],
            );
            if (taskUpdate.changes !== 1) {
              throw new StorageError('REVIEW_UPDATE_FAILED', '保存评分失败，请重试');
            }
            taskPointCompleted = { id: taskPoint.id, completedAt: time };
          }
        }
        const after = await captureReviewAfter(tx, project, cardId, existing.deckId);
        return { card: nextCard, deck, taskPointCompleted, before, after, deckId: existing.deckId };
      }).then(({ before, after, deckId, ...result }) => {
        const undo = reviewUndo.register(
          project,
          cardId,
          deckId,
          before,
          after,
          result.taskPointCompleted,
        );
        return { ...result, undo };
      });
    },

    undoLastReview(
      project: string,
      cardId: string,
      undo: ReviewUndoHandle,
    ): Promise<ReviewUndoResult> {
      return reviewUndo.undoLastReview(db, project, cardId, undo);
    },

    importCards(
      project: string,
      deckId: string,
      rawCards: readonly ImportedCardInput[],
    ): Promise<{ deck: Deck; cards: Card[] }> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        if (!Array.isArray(rawCards) || rawCards.length === 0) {
          throw new StorageError('INVALID_IMPORT', '没有可导入的卡片');
        }
        if (rawCards.length > MAX_IMPORTED_CARDS) {
          throw new StorageError('IMPORT_TOO_LARGE', `一次最多导入 ${MAX_IMPORTED_CARDS} 张卡片`);
        }

        const time = now();
        const created: Card[] = [];
        for (const raw of rawCards) {
          const card = buildImportedCardRecord(raw, project, deck.id, time);
          await insertCardRow(tx, card);
          created.push(card);
        }

        await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, deck.id]);
        return { deck: { ...deck, updatedAt: time }, cards: created };
      });
    },

    importAnkiByDecks(
      project: string,
      chapterId: string,
      parsedCards: readonly ImportedCardInput[],
    ): Promise<{ imported: number; duplicates: number; decksCreated: number }> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        if (!view.chapters.some((c) => c.id === chapterId)) {
          throw new StorageError('CHAPTER_NOT_FOUND', '请选择牌组所属章节');
        }
        if (!Array.isArray(parsedCards) || parsedCards.length === 0) {
          throw new StorageError('INVALID_IMPORT', '没有可导入的卡片');
        }
        if (parsedCards.length > MAX_IMPORTED_CARDS) {
          throw new StorageError('IMPORT_TOO_LARGE', `一次最多导入 ${MAX_IMPORTED_CARDS} 张卡片`);
        }

        const groups = new Map<string, ImportedCardInput[]>();
        for (const card of parsedCards) {
          const title = (typeof card.deck === 'string' && card.deck.trim() ? card.deck.trim() : '导入牌组').slice(0, 120);
          const list = groups.get(title) ?? [];
          list.push(card);
          groups.set(title, list);
        }

        const time = now();
        let nextOrder = Math.max(0, ...view.tasks.map((t) => Number(t.sort_order))) + 1;
        let imported = 0;
        let duplicates = 0;
        let decksCreated = 0;

        for (const [title, group] of groups) {
          const existingDeck = view.decks.find((d) => d.title === title) ?? null;
          const existingCards = existingDeck ? deckCards(view.cards, existingDeck.id) : [];
          const mapped = importedProjectCards(group, existingCards);
          duplicates += mapped.duplicates;
          if (mapped.cards.length === 0) continue;

          let targetDeckId = existingDeck?.id;
          if (!targetDeckId) {
            const createdDeck = await insertDeckAndTaskPoint(tx, project, chapterId, title, nextOrder++, time);
            targetDeckId = createdDeck.deckId;
            decksCreated += 1;
          } else {
            await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, targetDeckId]);
          }
          for (const raw of mapped.cards) {
            const card = buildImportedCardRecord(raw, project, targetDeckId, time);
            await insertCardRow(tx, card);
            imported += 1;
          }
        }
        return { imported, duplicates, decksCreated };
      });
    },
  };
}
