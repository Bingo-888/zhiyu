import type { SqlDatabase } from './types.js';
import { rowToSource, type Workspace } from './workspace.js';

/**
 * 卡片出处回查只返回打开阅读器所需的资料 DTO 与真实摘录 id，
 * 不携带标注正文，也不把依据文案或旧卡快照当作链接。
 */
export type CardProvenanceSource = Workspace['sources'][number];

export type CardProvenanceUnavailableReason = 'not-linked' | 'removed';

export type CardProvenance =
  | {
      status: 'available';
      projectId: string;
      cardId: string;
      annotationId: string;
      source: CardProvenanceSource;
    }
  | {
      status: 'unavailable';
      projectId: string;
      cardId: string;
      reason: CardProvenanceUnavailableReason;
    };

function idOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function unavailable(
  projectId: string,
  cardId: string,
  reason: CardProvenanceUnavailableReason,
): CardProvenance {
  return { status: 'unavailable', projectId, cardId, reason };
}

/**
 * 单条只读查询严格按「同项目」联结当前卡片、摘录与资料：
 * cards.project_id = annotations.project_id = sources.project_id，
 * 且 cards.source_annotation_id = annotations.id、annotations.source_id = sources.id。
 * 左联结用于区分「没有关联」与「卡仍指向失联/跨项目的摘录或资料」。
 */
const CARD_PROVENANCE_SQL = `
  SELECT s.id, s.project_id, s.title, s.updated_at, s.created_at, s.position, s.percent,
         s.size_bytes, s.filename, s.kind, s.thumb_state, s.thumb_bytes, s.meta_json,
         s.subtitles_json,
         c.id AS provenance_card_id,
         c.project_id AS provenance_card_project_id,
         c.source_annotation_id AS provenance_source_annotation_id,
         a.id AS provenance_annotation_id,
         a.project_id AS provenance_annotation_project_id,
         a.source_id AS provenance_annotation_source_id,
         a.kind AS provenance_annotation_kind
    FROM cards c
    LEFT JOIN annotations a
      ON a.id = c.source_annotation_id
     AND a.project_id = c.project_id
    LEFT JOIN sources s
      ON s.id = a.source_id
     AND s.project_id = c.project_id
   WHERE c.id = ? AND c.project_id = ?
`;

/**
 * 今日队列只需知道哪些卡真的还具有可回查的同项目摘录关系。
 * 复用与单卡解析相同的严格联结；不读取正文，也不把卡上的原始指针直接当作证明。
 */
export const LIVE_CARD_PROVENANCE_LINKS_SQL = `
  SELECT c.id AS card_id, c.project_id AS project_id,
         c.source_annotation_id AS annotation_id
    FROM cards c
    JOIN annotations a
      ON a.id = c.source_annotation_id
     AND a.project_id = c.project_id
    JOIN sources s
      ON s.id = a.source_id
     AND s.project_id = c.project_id
   WHERE a.kind IN ('highlight', 'note')
     AND c.source_annotation_id IS NOT NULL
     AND c.source_annotation_id <> ''
`;

/**
 * 所有失效关系都返回 unavailable；只有真实数据库读取失败才向上抛错。
 * - not-linked：卡不存在、不属于请求项目、没有关联，或关联对象不是可回查的摘录。
 * - removed：卡仍保留非空关联指针，但同项目的摘录或资料已缺失/失联。
 */
export async function readCardProvenance(
  db: SqlDatabase,
  rawProjectId: unknown,
  rawCardId: unknown,
): Promise<CardProvenance> {
  const projectId = idOf(rawProjectId);
  const cardId = idOf(rawCardId);
  if (!projectId || !cardId) {
    return unavailable(projectId, cardId, 'not-linked');
  }

  const row = await db.get<Record<string, unknown>>(CARD_PROVENANCE_SQL, [cardId, projectId]);
  if (!row) return unavailable(projectId, cardId, 'not-linked');

  const actualProjectId = idOf(row.provenance_card_project_id);
  const actualCardId = idOf(row.provenance_card_id);
  if (actualProjectId !== projectId || actualCardId !== cardId) {
    return unavailable(projectId, cardId, 'not-linked');
  }

  const linkedAnnotationId = idOf(row.provenance_source_annotation_id);
  if (!linkedAnnotationId) {
    return unavailable(actualProjectId, actualCardId, 'not-linked');
  }

  const annotationId = idOf(row.provenance_annotation_id);
  const annotationProjectId = idOf(row.provenance_annotation_project_id);
  const annotationSourceId = idOf(row.provenance_annotation_source_id);
  const annotationKind = idOf(row.provenance_annotation_kind);
  const sourceId = idOf(row.id);
  if (
    !annotationId ||
    annotationId !== linkedAnnotationId ||
    annotationProjectId !== actualProjectId ||
    !annotationSourceId ||
    !sourceId ||
    annotationSourceId !== sourceId
  ) {
    return unavailable(actualProjectId, actualCardId, 'removed');
  }
  if (annotationKind !== 'highlight' && annotationKind !== 'note') {
    return unavailable(actualProjectId, actualCardId, 'not-linked');
  }

  return {
    status: 'available',
    projectId: actualProjectId,
    cardId: actualCardId,
    annotationId,
    source: rowToSource(row),
  };
}
