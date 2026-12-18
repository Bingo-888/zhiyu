import type { Migration, SqlDatabase } from './types.js';

export const DEFAULT_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial_project_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        permission_mode TEXT NOT NULL DEFAULT 'confirm',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS chapters (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parent_id TEXT,
        title TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_chapters_project_id ON chapters(project_id)`,
      `CREATE TABLE IF NOT EXISTS task_points (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        title TEXT NOT NULL,
        task_type TEXT NOT NULL,
        source_id TEXT,
        material_json TEXT,
        completed INTEGER NOT NULL DEFAULT 0,
        completed_at INTEGER,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_task_points_project_id ON task_points(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_task_points_chapter_id ON task_points(chapter_id)`,
      `CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        filename TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        thumb_state TEXT,
        thumb_bytes INTEGER NOT NULL DEFAULT 0,
        position TEXT,
        percent REAL NOT NULL DEFAULT 0,
        meta_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sources_project_id ON sources(project_id)`,
      `CREATE TABLE IF NOT EXISTS decks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        task_point_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_decks_project_id ON decks(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_decks_task_point_id ON decks(task_point_id)`,
      `CREATE TABLE IF NOT EXISTS cards (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        deck_id TEXT NOT NULL,
        front TEXT NOT NULL,
        back TEXT NOT NULL,
        basis TEXT,
        suspended INTEGER NOT NULL DEFAULT 0,
        due_at INTEGER NOT NULL DEFAULT 0,
        reps INTEGER NOT NULL DEFAULT 0,
        lapses INTEGER NOT NULL DEFAULT 0,
        state_json TEXT,
        logs_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_cards_project_id ON cards(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_cards_deck_id ON cards(deck_id)`,
      `CREATE TABLE IF NOT EXISTS quizzes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        task_point_id TEXT NOT NULL,
        title TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_quizzes_project_id ON quizzes(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_quizzes_task_point_id ON quizzes(task_point_id)`,
      `CREATE TABLE IF NOT EXISTS quiz_questions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        quiz_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        question_type TEXT NOT NULL,
        prompt TEXT NOT NULL,
        options_json TEXT NOT NULL DEFAULT '[]',
        answer_json TEXT NOT NULL,
        explanation TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_quiz_questions_project_id ON quiz_questions(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz_id ON quiz_questions(quiz_id)`,
      `CREATE TABLE IF NOT EXISTS quiz_submissions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        quiz_id TEXT NOT NULL,
        submitted_at INTEGER NOT NULL,
        score INTEGER NOT NULL,
        total_questions INTEGER NOT NULL,
        answers_json TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_quiz_submissions_project_id ON quiz_submissions(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_quiz_submissions_quiz_id ON quiz_submissions(quiz_id)`,
      `CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_conversations_project_id ON conversations(project_id)`,
      `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        meta_json TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_messages_project_id ON messages(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON messages(conversation_id)`,
      `CREATE TABLE IF NOT EXISTS annotations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        locator TEXT NOT NULL,
        quote TEXT,
        note TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_annotations_project_id ON annotations(project_id)`,
      `CREATE INDEX IF NOT EXISTS idx_annotations_source_id ON annotations(source_id)`,
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    ],
  },
  {
    version: 2,
    name: 'add_card_anki_fields',
    statements: [
      'ALTER TABLE cards ADD COLUMN anki_key TEXT',
      'ALTER TABLE cards ADD COLUMN tags_json TEXT',
    ],
  },
  {
    version: 3,
    name: 'add_source_subtitles',
    statements: ['ALTER TABLE sources ADD COLUMN subtitles_json TEXT'],
  },
  {
    version: 4,
    name: 'add_latest_ai_undo_message',
    statements: ['ALTER TABLE projects ADD COLUMN ai_undo_message_id TEXT'],
  },
  {
    version: 5,
    name: 'link_cards_to_source_annotations',
    statements: [
      'ALTER TABLE cards ADD COLUMN source_annotation_id TEXT',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_cards_source_annotation ON cards(project_id, source_annotation_id)',
    ],
  },
];

/**
 * 按版本号顺序执行未应用的 SQL 迁移；每个迁移版本在独立事务内原子执行。
 */
export async function runMigrations(
  db: SqlDatabase,
  migrations: readonly Migration[] = DEFAULT_MIGRATIONS,
  now: () => number = () => Date.now(),
): Promise<number[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`);

  const appliedRows = await db.all<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version');
  const applied = new Set(appliedRows.map((row) => Number(row.version)));
  const pending = [...migrations]
    .filter((migration) => !applied.has(migration.version))
    .sort((a, b) => a.version - b.version);

  const newlyApplied: number[] = [];
  for (const migration of pending) {
    await db.transaction(async (tx) => {
      for (const statement of migration.statements) {
        await tx.exec(statement);
      }
      await tx.run(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [migration.version, migration.name, now()],
      );
    });
    newlyApplied.push(migration.version);
  }
  return newlyApplied;
}
