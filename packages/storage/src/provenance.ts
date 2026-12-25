import type { SqlDatabase } from './types.js';
import { rowToSource, type Workspace } from './workspace.js';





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
