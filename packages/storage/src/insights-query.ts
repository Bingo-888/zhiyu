import { rowToCard } from './decks.js';
import {
  buildLearningInsights,
  type InsightAttemptResult,
  type InsightRange,
  type LearningInsightFacts,
  type LearningInsights,
} from './insights.js';
import type { QuizQuestionType } from './quizzes.js';
import type { SqlDatabase } from './types.js';

function parseJsonSafe(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function resultsFromSnapshot(raw: unknown): InsightAttemptResult[] {
  const parsed = parseJsonSafe(raw) as { results?: unknown } | null;
  if (!parsed || !Array.isArray(parsed.results)) return [];
  const results: InsightAttemptResult[] = [];
  for (const entry of parsed.results) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Record<string, unknown>;
    const question = candidate.question as Record<string, unknown> | null | undefined;
    if (!question || typeof question !== 'object') continue;
    const type = question.type;
    if (type !== 'single' && type !== 'multiple' && type !== 'boolean') continue;
    if (typeof question.prompt !== 'string') continue;
    if (!Array.isArray(question.options) || question.options.some((option) => typeof option !== 'string')) continue;
    if (!Array.isArray(question.answer) || question.answer.some((index) => !Number.isInteger(index))) continue;
    if (typeof candidate.correct !== 'boolean') continue;
    const selected = Array.isArray(candidate.selected)
      ? candidate.selected.filter((index): index is number => Number.isInteger(index))
      : [];
    results.push({
      question: {
        id: typeof question.id === 'string' ? question.id : '',
        type: type as QuizQuestionType,
        prompt: question.prompt,
        options: [...(question.options as string[])],
        answer: [...(question.answer as number[])],
      },
      selected,
      correct: candidate.correct,
    });
  }
  return results;
}

/**
 * 四组批量只读事实：活跃项目、牌组、卡片（含应用内/导入标记的日志）与
 * 仍保留的测验提交（含提交时题目快照）。不读资料、章节、AI、设置，也不写入。
 */
export async function readLearningInsights(db: SqlDatabase, range: InsightRange): Promise<LearningInsights> {
  const [projectRows, deckRows, cardRows, submissionRows] = await Promise.all([
    db.all<Record<string, unknown>>('SELECT id, title FROM projects ORDER BY updated_at DESC, created_at DESC, id ASC'),
    db.all<Record<string, unknown>>('SELECT id, project_id, title FROM decks ORDER BY created_at ASC, id ASC'),
    db.all<Record<string, unknown>>(
      `SELECT c.* FROM cards c
         JOIN projects p ON p.id = c.project_id
         JOIN decks d ON d.id = c.deck_id AND d.project_id = c.project_id
        ORDER BY c.created_at ASC, c.id ASC`,
    ),
    db.all<Record<string, unknown>>(
      `SELECT s.id, s.project_id, s.quiz_id, s.submitted_at, s.score, s.total_questions, s.answers_json,
              q.title AS quiz_title, q.attempt_count
         FROM quiz_submissions s
         JOIN quizzes q ON q.id = s.quiz_id AND q.project_id = s.project_id
         JOIN projects p ON p.id = s.project_id
        ORDER BY s.submitted_at ASC, s.id ASC`,
    ),
  ]);

  const facts: LearningInsightFacts = {
    projects: projectRows.map((row) => ({ id: String(row.id), title: String(row.title ?? '') })),
    decks: deckRows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title ?? ''),
    })),
    cards: cardRows.map((row) => {
      const card = rowToCard(row);
      return {
        id: card.id,
        projectId: card.projectId,
        deckId: card.deckId,
        front: card.front,
        suspended: card.suspended,
        schedule: card.schedule,
        reviews: card.reviews,
      };
    }),
    submissions: submissionRows.map((row) => {
      const parsed = parseJsonSafe(row.answers_json) as { number?: unknown } | null;
      const number = Number(parsed?.number);
      return {
        id: String(row.id),
        projectId: String(row.project_id),
        quizId: String(row.quiz_id),
        quizTitle: String(row.quiz_title ?? ''),
        attemptCount: Math.max(0, Number(row.attempt_count) || 0),
        number: Number.isFinite(number) && number > 0 ? number : 0,
        submittedAt: Number(row.submitted_at) || 0,
        score: Math.max(0, Number(row.score) || 0),
        total: Math.max(0, Number(row.total_questions) || 0),
        results: resultsFromSnapshot(row.answers_json),
      };
    }),
  };
  return buildLearningInsights(facts, range);
}
