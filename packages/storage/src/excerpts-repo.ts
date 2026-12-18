import { normalizeAnnotation } from './annotations.js';
import { emptyCardSchedule, rowToCard, type Card } from './decks.js';
import { insertCardRow } from './decks-repo.js';
import {
  validateExcerptCardDraft,
  type ExcerptLinkReason,
  type ProjectAnnotationRecord,
} from './excerpts.js';
import { qaSignature } from './project-anki.js';
import { generateId, StorageError } from './project.js';
import type { SqlDatabase, SqlQueryExecutor } from './types.js';

export type CreateCardFromAnnotationInput = {
  annotationId: string;
  deckId: string;
  front: string;
  back: string;
  basis: string;
};

export type CreateCardFromAnnotationResult =
  | { card: Card; created: true; reason: null }
  | { card: Card; created: false; reason: ExcerptLinkReason };

function trimmed(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

async function requireExistingProject(db: SqlQueryExecutor, rawId: string) {
  const projectId = trimmed(rawId);
  if (!projectId) throw new StorageError('INVALID_PROJECT_ID', '缺少项目标识');
  const row = await db.get<{ id: string }>('SELECT id FROM projects WHERE id = ?', [projectId]);
  if (!row) throw new StorageError('PROJECT_NOT_FOUND', '找不到指定的项目');
  return projectId;
}

export function excerptOperations(db: SqlDatabase, now: () => number) {
  return {
    /**
     * 项目级摘录读取：一次查询联结来源与真实关联卡。已失去来源的标注不会出现；
     * 书签由纯模型过滤，避免各端重复实现联结与关联口径。
     */
    async listProjectAnnotations(rawProjectId: string): Promise<ProjectAnnotationRecord[]> {
      const projectId = await requireExistingProject(db, rawProjectId);
      const rows = await db.all<Record<string, unknown>>(
        `SELECT a.id, a.project_id, a.source_id, a.kind, a.locator, a.quote, a.note, a.color,
                a.created_at, a.updated_at,
                s.title AS source_title, s.filename AS source_filename, s.kind AS source_kind,
                c.id AS linked_card_id, c.deck_id AS linked_deck_id, c.front AS linked_front,
                d.title AS linked_deck_title
           FROM annotations a
           JOIN sources s ON s.id = a.source_id AND s.project_id = a.project_id
           LEFT JOIN cards c ON c.project_id = a.project_id AND c.source_annotation_id = a.id
           LEFT JOIN decks d ON d.project_id = c.project_id AND d.id = c.deck_id
          WHERE a.project_id = ?
          ORDER BY a.updated_at DESC, a.id ASC`,
        [projectId],
      );
      const records: ProjectAnnotationRecord[] = [];
      for (const row of rows) {
        const annotation = normalizeAnnotation({
          id: row.id,
          projectId: row.project_id,
          sourceId: row.source_id,
          kind: row.kind,
          locator: row.locator,
          quote: row.quote,
          note: row.note,
          color: row.color,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
        if (!annotation) continue;
        const linkedId = trimmed(row.linked_card_id);
        records.push({
          annotation,
          sourceTitle:
            trimmed(row.source_title) || trimmed(row.source_filename) || '未命名资料',
          sourceKind: trimmed(row.source_kind),
          linkedCard: linkedId
            ? {
                id: linkedId,
                deckId: trimmed(row.linked_deck_id),
                deckTitle: trimmed(row.linked_deck_title) || '未命名牌组',
                front: typeof row.linked_front === 'string' ? row.linked_front : '',
              }
            : null,
        });
      }
      return records;
    },

    /**
     * 将一条高亮/笔记转成所属项目内某牌组的一张抽认卡。关系只认 annotation id；
     * 一摘录一卡由唯一索引与事务内查询共同保证；目标牌组同正反面去重返回既有卡。
     */
    async createCardFromAnnotation(
      rawProjectId: string,
      input: CreateCardFromAnnotationInput,
    ): Promise<CreateCardFromAnnotationResult> {
      return db.transaction(async (tx) => {
        const projectId = await requireExistingProject(tx, rawProjectId);
        const annotationId = trimmed(input?.annotationId);
        if (!annotationId) throw new StorageError('ANNOTATION_NOT_FOUND', '找不到这条摘录，可能已被删除');
        const annotationRow = await tx.get<Record<string, unknown>>(
          `SELECT a.id, a.project_id, a.source_id, a.kind, a.locator, a.quote, a.note, a.color,
                  a.created_at, a.updated_at
             FROM annotations a
             JOIN sources s ON s.id = a.source_id AND s.project_id = a.project_id
            WHERE a.id = ? AND a.project_id = ?`,
          [annotationId, projectId],
        );
        const annotation = annotationRow
          ? normalizeAnnotation({
              id: annotationRow.id,
              projectId: annotationRow.project_id,
              sourceId: annotationRow.source_id,
              kind: annotationRow.kind,
              locator: annotationRow.locator,
              quote: annotationRow.quote,
              note: annotationRow.note,
              color: annotationRow.color,
              createdAt: annotationRow.created_at,
              updatedAt: annotationRow.updated_at,
            })
          : null;
        if (!annotation || (annotation.kind !== 'highlight' && annotation.kind !== 'note')) {
          throw new StorageError('ANNOTATION_NOT_FOUND', '找不到这条摘录，可能已被删除');
        }

        const existingLinked = await tx.get<Record<string, unknown>>(
          'SELECT * FROM cards WHERE project_id = ? AND source_annotation_id = ? ORDER BY created_at ASC, id ASC LIMIT 1',
          [projectId, annotation.id],
        );
        if (existingLinked) {
          return { card: rowToCard(existingLinked), created: false, reason: 'already-converted' as const };
        }

        const deckId = trimmed(input?.deckId);
        if (!deckId) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        const deck = await tx.get<{ id: string; title: string }>(
          'SELECT id, title FROM decks WHERE id = ? AND project_id = ?',
          [deckId, projectId],
        );
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');

        const checked = validateExcerptCardDraft(input, annotation.quote);
        if (!checked.ok) throw new StorageError(checked.code, checked.error);

        const targetRows = await tx.all<Record<string, unknown>>(
          'SELECT * FROM cards WHERE project_id = ? AND deck_id = ? ORDER BY created_at ASC, id ASC',
          [projectId, deck.id],
        );
        const signature = qaSignature({ front: checked.values.front, back: checked.values.back });
        const duplicate = targetRows
          .map(rowToCard)
          .find((card) => qaSignature(card) === signature);
        if (duplicate) {
          return { card: duplicate, created: false, reason: 'duplicate' as const };
        }

        const time = now();
        const card: Card = {
          id: generateId(),
          projectId,
          deckId: deck.id,
          front: checked.values.front,
          back: checked.values.back,
          basis: checked.values.basis,
          sourceAnnotationId: annotation.id,
          suspended: false,
          schedule: emptyCardSchedule(time),
          reviews: [],
          createdAt: time,
          updatedAt: time,
        };
        await insertCardRow(tx, card);
        await tx.run('UPDATE decks SET updated_at = ? WHERE project_id = ? AND id = ?', [
          time,
          projectId,
          deck.id,
        ]);
        return { card, created: true, reason: null };
      });
    },
  };
}
