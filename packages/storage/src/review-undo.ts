import { rowToCard, rowToDeck, type Card, type Deck } from './decks.js';
import { StorageError } from './project.js';
import type { SqlDatabase, SqlQueryExecutor, SqlValue } from './types.js';

declare const reviewUndoHandleBrand: unique symbol;

/** 不透明的内存能力，不携带旧值或后态。 */
export interface ReviewUndoHandle {
  readonly [reviewUndoHandleBrand]: 'review-undo-handle';
}

export interface ReviewCardResult {
  card: Card;
  deck: Deck | null;
  taskPointCompleted: { id: string; completedAt: number } | null;
  undo: ReviewUndoHandle;
}

export interface ReviewUndoResult {
  card: Card;
  deck: Deck | null;
  taskPointRestored: {
    id: string;
    completedAt: number | null;
    updatedAt: number;
  } | null;
  undoneAt: number;
}

type RawRow = Record<string, unknown>;

export interface ReviewBeforeSnapshot {
  card: RawRow;
  taskPoint: RawRow | null;
  taskPointId: string | null;
}

export interface ReviewAfterSnapshot {
  card: RawRow;
  deck: RawRow | null;
  taskPoint: RawRow | null;
  deckCards: RawRow[];
}

type PendingReviewUndo = {
  handle: ReviewUndoHandle;
  projectId: string;
  cardId: string;
  deckId: string;
  taskPointId: string | null;
  beforeCard: RawRow;
  beforeTaskPoint: RawRow | null;
  after: ReviewAfterSnapshot;
  ownedTaskCompletion: boolean;
  state: 'active' | 'inFlight' | 'consumed' | 'burned';
};

function copyRow(row: RawRow): RawRow {
  return { ...row };
}

function sqlId(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  return null;
}

async function selectRawCard(
  tx: SqlQueryExecutor,
  projectId: string,
  cardId: string,
): Promise<RawRow | null> {
  const row = await tx.get<RawRow>('SELECT * FROM cards WHERE project_id=? AND id=?', [projectId, cardId]);
  return row ? copyRow(row) : null;
}

async function selectRawDeck(
  tx: SqlQueryExecutor,
  projectId: string,
  deckId: string,
): Promise<RawRow | null> {
  const row = await tx.get<RawRow>('SELECT * FROM decks WHERE project_id=? AND id=?', [projectId, deckId]);
  return row ? copyRow(row) : null;
}

async function selectRawTaskPoint(
  tx: SqlQueryExecutor,
  projectId: string,
  taskPointId: string,
): Promise<RawRow | null> {
  const row = await tx.get<RawRow>('SELECT * FROM task_points WHERE project_id=? AND id=?', [
    projectId,
    taskPointId,
  ]);
  return row ? copyRow(row) : null;
}

async function selectDeckCards(
  tx: SqlQueryExecutor,
  projectId: string,
  deckId: string,
): Promise<RawRow[]> {
  const rows = await tx.all<RawRow>(
    'SELECT * FROM cards WHERE project_id=? AND deck_id=? ORDER BY id ASC',
    [projectId, deckId],
  );
  return rows.map(copyRow);
}

export async function captureReviewBefore(
  tx: SqlQueryExecutor,
  projectId: string,
  cardId: string,
  deckId: string,
): Promise<ReviewBeforeSnapshot> {
  const card = await selectRawCard(tx, projectId, cardId);
  if (!card) throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
  const deck = await selectRawDeck(tx, projectId, deckId);
  const taskPointId = deck ? sqlId(deck.task_point_id) : null;
  const taskPoint = taskPointId === null
    ? null
    : await selectRawTaskPoint(tx, projectId, taskPointId);
  return { card, taskPoint, taskPointId };
}

export async function captureReviewAfter(
  tx: SqlQueryExecutor,
  projectId: string,
  cardId: string,
  deckId: string,
): Promise<ReviewAfterSnapshot> {
  const card = await selectRawCard(tx, projectId, cardId);
  if (!card) throw new Error('评分后的卡片状态无法读取');
  const deck = await selectRawDeck(tx, projectId, deckId);
  const taskPointId = deck ? sqlId(deck.task_point_id) : null;
  const taskPoint = taskPointId === null
    ? null
    : await selectRawTaskPoint(tx, projectId, taskPointId);
  const deckCards = await selectDeckCards(tx, projectId, deckId);
  return { card, deck, taskPoint, deckCards };
}

function bytesEqual(a: ArrayBufferView, b: ArrayBufferView): boolean {
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b) || a.byteLength !== b.byteLength) {
    return false;
  }
  const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function arrayBuffersEqual(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b) || a.byteLength !== b.byteLength) {
    return false;
  }
  return bytesEqual(new Uint8Array(a), new Uint8Array(b));
}

/**
 * 原始数据库值严格比较：不做字符串/数字归一、不丢 bigint 精度，
 * undefined 值与缺失键也不相等；BLOB 按类型与逐字节比较。
 */
export function rawValueEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    return ArrayBuffer.isView(a) && ArrayBuffer.isView(b) && bytesEqual(a, b);
  }
  if (a instanceof ArrayBuffer || b instanceof ArrayBuffer) {
    return a instanceof ArrayBuffer && b instanceof ArrayBuffer && arrayBuffersEqual(a, b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => rawValueEqual(value, b[index]));
  }
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
  }
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!rawValueEqual(left[key], right[key])) {
      return false;
    }
  }
  return true;
}

export function rawRowsEqual(a: RawRow, b: RawRow): boolean {
  return rawValueEqual(a, b);
}

function optionalRawRowsEqual(a: RawRow | null, b: RawRow | null): boolean {
  if (a === null || b === null) return a === b;
  return rawRowsEqual(a, b);
}

function rawRowsListEqual(a: readonly RawRow[], b: readonly RawRow[]): boolean {
  return a.length === b.length && a.every((row, index) => rawRowsEqual(row, b[index]));
}

function unavailable(): never {
  throw new StorageError('REVIEW_UNDO_UNAVAILABLE', '这次评分当前无法撤回');
}

function conflict(): never {
  throw new StorageError('REVIEW_UNDO_CONFLICT', '评分后的学习状态已发生变化，无法撤回这次评分');
}

function restoredNumberOrNull(value: unknown): number | null {
  if (value === null) return null;
  return typeof value === 'number' ? value : Number(value);
}

export function createReviewUndoRegistry(now: () => number) {
  let current: PendingReviewUndo | null = null;

  function register(
    projectId: string,
    cardId: string,
    deckId: string,
    before: ReviewBeforeSnapshot,
    after: ReviewAfterSnapshot,
    taskPointCompleted: { id: string; completedAt: number } | null,
  ): ReviewUndoHandle {
    const handle = Object.freeze({}) as ReviewUndoHandle;
    current = {
      handle,
      projectId,
      cardId,
      deckId,
      taskPointId: before.taskPointId ?? sqlId(after.deck?.task_point_id),
      beforeCard: before.card,
      beforeTaskPoint: before.taskPoint,
      after,
      ownedTaskCompletion: taskPointCompleted !== null,
      state: 'active',
    };
    return handle;
  }

  function retire(record: PendingReviewUndo, state: 'consumed' | 'burned') {
    record.state = state;
    if (current === record) current = null;
  }

  async function undoLastReview(
    db: SqlDatabase,
    projectId: string,
    cardId: string,
    handle: ReviewUndoHandle,
  ): Promise<ReviewUndoResult> {
    const candidate = current;
    if (!candidate || candidate.handle !== handle) unavailable();
    if (candidate.state !== 'active') unavailable();
    if (candidate.projectId !== projectId || candidate.cardId !== cardId) {
      retire(candidate, 'burned');
      unavailable();
    }

    candidate.state = 'inFlight';
    const record = candidate;
    try {
      const result = await db.transaction(async (tx) => {
        const project = await tx.get<{ id: string }>('SELECT id FROM projects WHERE id=?', [projectId]);
        if (!project) conflict();

        const card = await selectRawCard(tx, projectId, record.cardId);
        if (!card || !rawRowsEqual(card, record.after.card)) conflict();

        const deck = await selectRawDeck(tx, projectId, record.deckId);
        if (!optionalRawRowsEqual(deck, record.after.deck)) conflict();

        const taskPoint = record.taskPointId === null
          ? null
          : await selectRawTaskPoint(tx, projectId, record.taskPointId);
        if (!optionalRawRowsEqual(taskPoint, record.after.taskPoint)) conflict();

        const deckCards = await selectDeckCards(tx, projectId, record.deckId);
        if (!rawRowsListEqual(deckCards, record.after.deckCards)) conflict();

        const undoTime = now();
        const cardUpdate = await tx.run(
          `UPDATE cards SET due_at=?,reps=?,lapses=?,state_json=?,logs_json=?,updated_at=?
           WHERE project_id=? AND id=?`,
          [
            record.beforeCard.due_at as SqlValue,
            record.beforeCard.reps as SqlValue,
            record.beforeCard.lapses as SqlValue,
            record.beforeCard.state_json as SqlValue,
            record.beforeCard.logs_json as SqlValue,
            undoTime,
            projectId,
            record.cardId,
          ],
        );
        if (cardUpdate.changes !== 1) conflict();

        let taskPointRestored: ReviewUndoResult['taskPointRestored'] = null;
        if (record.ownedTaskCompletion) {
          const oldTaskPoint = record.beforeTaskPoint;
          if (!oldTaskPoint || record.taskPointId === null) conflict();
          const taskUpdate = await tx.run(
            'UPDATE task_points SET completed=?,completed_at=?,updated_at=? WHERE project_id=? AND id=?',
            [
              oldTaskPoint.completed as SqlValue,
              oldTaskPoint.completed_at as SqlValue,
              undoTime,
              projectId,
              record.taskPointId,
            ],
          );
          if (taskUpdate.changes !== 1) conflict();
          taskPointRestored = {
            id: record.taskPointId,
            completedAt: restoredNumberOrNull(oldTaskPoint.completed_at),
            updatedAt: undoTime,
          };
        }

        const restoredCard = await selectRawCard(tx, projectId, record.cardId);
        if (!restoredCard) conflict();
        return {
          card: rowToCard(restoredCard),
          deck: deck ? rowToDeck(deck) : null,
          taskPointRestored,
          undoneAt: undoTime,
        };
      });
      retire(record, 'consumed');
      return result;
    } catch (error) {
      if (error instanceof StorageError && error.code === 'REVIEW_UNDO_CONFLICT') {
        retire(record, 'burned');
        throw error;
      }
      if (current === record && record.state === 'inFlight') record.state = 'active';
      throw error;
    }
  }

  return { register, undoLastReview };
}
