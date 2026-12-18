import { normalizeAnnotation } from './annotations.js';
import { excerptLocationLabel } from './excerpts.js';
import type { UnifiedSearchFacts } from './search.js';
import { sourceKindLabel } from './sources.js';
import type { SqlDatabase } from './types.js';

function parseJsonSafe(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function stringsFromJson(raw: unknown): string[] {
  const parsed = parseJsonSafe(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function timestampOf(raw: unknown): number {
  const number = Number(raw);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * 统一找回的只读语料：白名单读取现有结构化字段，供纯模型在内存即时过滤。
 * 不读 AI 对话/设置/作答提交/FSRS 日志/资料正文或文件，也不写任何表或缓存。
 */
export async function readSearchCorpus(db: SqlDatabase): Promise<UnifiedSearchFacts> {
  const [
    projectRows,
    chapterRows,
    taskRows,
    deckRows,
    quizRows,
    sourceRows,
    cardRows,
    questionRows,
    annotationRows,
  ] = await Promise.all([
    db.all<Record<string, unknown>>('SELECT id, title, updated_at FROM projects ORDER BY updated_at DESC, id ASC'),
    db.all<Record<string, unknown>>(
      'SELECT id, project_id, parent_id, title, updated_at FROM chapters ORDER BY created_at ASC, id ASC',
    ),
    db.all<Record<string, unknown>>(
      'SELECT id, project_id, chapter_id, title, task_type, updated_at FROM task_points ORDER BY created_at ASC, id ASC',
    ),
    db.all<Record<string, unknown>>(
      'SELECT id, project_id, task_point_id, title, updated_at FROM decks ORDER BY created_at ASC, id ASC',
    ),
    db.all<Record<string, unknown>>(
      'SELECT id, project_id, task_point_id, title FROM quizzes ORDER BY created_at ASC, id ASC',
    ),
    db.all<Record<string, unknown>>(
      'SELECT id, project_id, title, filename, kind, updated_at FROM sources ORDER BY updated_at DESC, id ASC',
    ),
    db.all<Record<string, unknown>>(
      `SELECT c.id, c.project_id, c.deck_id, c.front, c.back, c.basis, c.tags_json, c.updated_at
         FROM cards c
         JOIN projects p ON p.id = c.project_id
         JOIN decks d ON d.id = c.deck_id AND d.project_id = c.project_id
        ORDER BY c.updated_at DESC, c.id ASC`,
    ),
    db.all<Record<string, unknown>>(
      `SELECT qq.id, qq.project_id, qq.quiz_id, qq.question_type, qq.prompt, qq.options_json,
              qq.explanation, qq.updated_at
         FROM quiz_questions qq
         JOIN quizzes q ON q.id = qq.quiz_id AND q.project_id = qq.project_id
         JOIN projects p ON p.id = qq.project_id
        ORDER BY qq.updated_at DESC, qq.id ASC`,
    ),
    db.all<Record<string, unknown>>(
      `SELECT a.id, a.project_id, a.source_id, a.kind, a.locator, a.quote, a.note, a.color,
              a.created_at, a.updated_at,
              s.title AS source_title, s.filename AS source_filename, s.kind AS source_kind
         FROM annotations a
         JOIN sources s ON s.id = a.source_id AND s.project_id = a.project_id
         JOIN projects p ON p.id = a.project_id
        WHERE a.kind IN ('highlight', 'note')
        ORDER BY a.updated_at DESC, a.id ASC`,
    ),
  ]);

  const sources = sourceRows.map((row) => ({
    id: String(row.id),
    projectId: String(row.project_id),
    title: String(row.title ?? ''),
    filename: String(row.filename ?? ''),
    kind: String(row.kind ?? ''),
    updatedAt: timestampOf(row.updated_at),
  }));

  return {
    projects: projectRows.map((row) => ({
      id: String(row.id),
      title: String(row.title ?? ''),
      updatedAt: timestampOf(row.updated_at),
    })),
    chapters: chapterRows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      parentId: typeof row.parent_id === 'string' && row.parent_id ? row.parent_id : null,
      title: String(row.title ?? ''),
      updatedAt: timestampOf(row.updated_at),
    })),
    tasks: taskRows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      chapterId: String(row.chapter_id),
      title: String(row.title ?? ''),
      taskType: String(row.task_type) as 'material' | 'deck' | 'quiz',
      updatedAt: timestampOf(row.updated_at),
    })),
    decks: deckRows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      taskPointId: String(row.task_point_id),
      title: String(row.title ?? ''),
      updatedAt: timestampOf(row.updated_at),
    })),
    quizzes: quizRows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      taskPointId: String(row.task_point_id),
      title: String(row.title ?? ''),
    })),
    sources,
    cards: cardRows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      deckId: String(row.deck_id),
      front: String(row.front ?? ''),
      back: String(row.back ?? ''),
      basis: typeof row.basis === 'string' ? row.basis : null,
      tags: stringsFromJson(row.tags_json),
      updatedAt: timestampOf(row.updated_at),
    })),
    questions: questionRows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      quizId: String(row.quiz_id),
      questionType: String(row.question_type) as 'single' | 'multiple' | 'boolean',
      prompt: String(row.prompt ?? ''),
      options: stringsFromJson(row.options_json),
      explanation: String(row.explanation ?? ''),
      updatedAt: timestampOf(row.updated_at),
    })),
    excerpts: annotationRows.flatMap((row) => {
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
      if (!annotation || (annotation.kind !== 'highlight' && annotation.kind !== 'note')) return [];
      const sourceKind = String(row.source_kind ?? '');
      const sourceTitle = String(row.source_title ?? '').trim() || String(row.source_filename ?? '').trim() || '未命名资料';
      return [
        {
          id: annotation.id,
          projectId: annotation.projectId,
          sourceId: annotation.sourceId,
          sourceTitle,
          sourceKindLabel: sourceKindLabel(sourceKind),
          kind: annotation.kind,
          quote: annotation.quote,
          note: annotation.note,
          chapter: annotation.chapter,
          locationLabel: excerptLocationLabel(annotation, sourceKind),
          updatedAt: annotation.updatedAt,
        },
      ];
    }),
  };
}
