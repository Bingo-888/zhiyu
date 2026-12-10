import {
  MAX_CHAPTER_DEPTH,
  MAX_BOOK_CHAPTER_LENGTH,
  chapterDepth,
  chapterDescendantIds,
  chapterSiblings,
  chapterSubtreeHeight,
  chapterTaskPoints,
  normalizeMaterial,
  validateChapterTitle,
  validateTaskPointTitle,
} from './outline.js';
import { materialProgress, MAX_BOOK_OUTLINE_DEPTH } from './project-progress.js';
import {
  deckComplete,
  deckOfTaskPoint,
  deckTaskPoint,
  emptyCardSchedule,
  linkedDeckRecords,
  normalizeCardSchedule,
  normalizeReviewLogs,
  validateCardBasis,
  validateCardText,
  validateDeckTitle,
} from './decks.js';
import { grades, reviewCard } from './cards.js';
import {
  MAX_QUIZ_QUESTIONS,
  appendQuizSubmission,
  gradeQuiz,
  linkedQuizRecords,
  normalizeSelection,
  quizOfTaskPoint,
  quizQuestionSignature,
  quizScoreSummary,
  quizSubmissions,
  quizTaskPoint,
  validateQuizQuestion,
  wrongAnswerCards,
} from './quizzes.js';
import { projectCardSignature } from './project-anki.js';

export const MAX_PROJECT_TITLE_LENGTH = 120;
export const MAX_SOURCE_TITLE_LENGTH = 240;
export const MAX_BOOK_OUTLINE_LENGTH = 500;
export const SOURCE_KINDS = Object.freeze(['video', 'pdf', 'book']);
export const TASK_POINT_TYPES = Object.freeze(['material', 'deck', 'quiz']);

// 项目级 AI 权限：逐次确认（默认）、自动审核、完全信任。
export const PERMISSION_MODES = Object.freeze(['confirm', 'review', 'trust']);
export const DEFAULT_PERMISSION_MODE = 'confirm';
export const PERMISSION_MODE_LABELS = Object.freeze({
  confirm: '逐次确认',
  review: '自动审核',
  trust: '完全信任',
});
export const PERMISSION_MODE_HINTS = Object.freeze({
  confirm: '普通操作直接执行；删除、跨章节移动等危险操作先出确认卡。',
  review: '每批操作先由一次独立的模型调用审核，通过后才执行，被拒绝时显示原因。',
  trust: '所有操作直接执行，不再确认或审核。',
});
// 一步撤销覆盖 AI 项目操作会写到的结构记录；文件与标注不进入逆操作。
// 牌组、卡片与测验也要可撤销：删除卡组/测验任务点会级联它们，撤销必须一起恢复。
export const UNDOABLE_COLLECTIONS = Object.freeze(['projects', 'chapters', 'taskPoints', 'decks', 'cards', 'quizzes']);
export const MAX_UNDO_STEPS = 32;
// Anki 导入一次最多写入的卡片数；更大的文件请拆分成多个牌组导入。
export const MAX_IMPORTED_CARDS = 2000;
// AI 一次最多生成的卡片数；更多内容请拆成多批，方便用户逐批核对。
export const MAX_GENERATED_CARDS = 50;
// AI 一次最多生成的测验题目数；题目更长，批次比卡片更小。
export const MAX_GENERATED_QUESTIONS = 20;
const MAX_CARD_TAGS = 20;
const MAX_ANKI_KEY_LENGTH = 300;

export const PROJECT_COLLECTIONS = [
  'projects',
  'chapters',
  'taskPoints',
  'sources',
  'decks',
  'cards',
  'quizzes',
  'conversations',
  'messages',
];

export const OPERATION_SPECS = {
  'project.create': { danger: false, label: '创建项目' },
  'project.rename': { danger: false, label: '重命名项目' },
  // 权限模式只能由项目设置修改，不暴露给 AI 操作目录。
  'project.permission': { danger: false, label: '修改权限模式' },
  // 撤销只覆盖最近一批操作；撤销本身也是项目操作，结果会照常记录。
  'project.undo': { danger: false, label: '撤销操作' },
  'project.delete': { danger: true, label: '删除项目' },
  'source.create': { danger: false, label: '导入资料' },
  'source.progress': { danger: false, label: '更新资料进度' },
  'source.read': { danger: false, label: '读取资料' },
  'source.remove': { danger: true, label: '移除资料' },
  'chapter.create': { danger: false, label: '创建章节' },
  // 跨父章节移动会改变学习顺序，按危险操作处理；同级上移/下移不是。
  'chapter.update': { danger: op => Boolean(op) && Object.hasOwn(op, 'parentId'), label: '编辑章节' },
  'chapter.move': { danger: false, label: '调整章节顺序' },
  'chapter.delete': { danger: true, label: '删除章节' },
  'taskPoint.create': { danger: false, label: '创建任务点' },
  'taskPoint.update': { danger: op => Boolean(op) && Object.hasOwn(op, 'chapterId'), label: '编辑任务点' },
  'taskPoint.move': { danger: false, label: '调整任务点顺序' },
  'taskPoint.delete': { danger: true, label: '删除任务点' },
  'deck.rename': { danger: false, label: '重命名牌组' },
  // 删除牌组会带走卡片和对应的 deck 任务点，按危险操作处理。
  'deck.delete': { danger: true, label: '删除牌组' },
  'card.create': { danger: false, label: '新增卡片' },
  'card.createMany': { danger: false, label: '生成卡片' },
  'card.import': { danger: false, label: '导入卡片' },
  'card.update': { danger: false, label: '编辑卡片' },
  'card.suspend': { danger: false, label: '暂停或恢复卡片' },
  // 复习只推进 FSRS 调度并可能完成任务点，不修改卡片内容。
  'card.review': { danger: false, label: '复习卡片' },
  'card.delete': { danger: true, label: '删除卡片' },
  'quiz.question.create': { danger: false, label: '新增题目' },
  'quiz.question.update': { danger: false, label: '编辑题目' },
  // AI 为测验任务点批量生成题目；题目本身仍按单题校验，答案或解析缺失会整批拒绝。
  'quiz.createMany': { danger: false, label: '生成测验题目' },
  // 删除题目会丢掉题干、答案与解析，按危险操作处理。
  'quiz.question.delete': { danger: true, label: '删除题目' },
  // 提交测验会判分并完成任务点，不修改题目内容。
  'quiz.submit': { danger: false, label: '提交测验' },
  // 错题转卡只新增抽认卡，不改动测验与题目。
  'quiz.wrongToDeck': { danger: false, label: '错题加入牌组' },
};

function generateId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'proj-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function validateProjectTitle(rawTitle) {
  if (typeof rawTitle !== 'string') {
    return { ok: false, code: 'INVALID_TITLE', error: '请输入项目名称' };
  }
  const title = rawTitle.trim();
  if (!title) {
    return { ok: false, code: 'INVALID_TITLE', error: '请输入项目名称' };
  }
  if (title.length > MAX_PROJECT_TITLE_LENGTH) {
    return { ok: false, code: 'INVALID_TITLE', error: '项目名称不能超过 ' + MAX_PROJECT_TITLE_LENGTH + ' 个字' };
  }
  return { ok: true, title };
}

export function normalizePermissionMode(raw) {
  return PERMISSION_MODES.includes(raw) ? raw : DEFAULT_PERMISSION_MODE;
}

/** 读取项目当前的权限模式；项目不存在或字段缺失时回落到逐次确认。 */
export function projectPermissionMode(state, projectId) {
  const project = asArray(state?.projects).find(item => item?.id === projectId);
  return normalizePermissionMode(project?.permissionMode);
}

export function normalizeProject(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) return null;
  const id = raw.id.trim();
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '未命名项目';
  const createdAt = Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0
    ? Number(raw.createdAt) : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) >= createdAt
    ? Number(raw.updatedAt) : createdAt;
  return {
    id,
    title,
    permissionMode: normalizePermissionMode(raw.permissionMode),
    createdAt,
    updatedAt,
  };
}

function validateSourceTitle(rawTitle) {
  if (typeof rawTitle !== 'string' || !rawTitle.trim()) {
    return { ok: false, code: 'INVALID_TITLE', error: '请输入资料标题' };
  }
  const title = rawTitle.trim();
  if (title.length > MAX_SOURCE_TITLE_LENGTH) {
    return { ok: false, code: 'INVALID_TITLE', error: '资料标题不能超过 ' + MAX_SOURCE_TITLE_LENGTH + ' 个字' };
  }
  return { ok: true, title };
}

function titleFromFilename(filename) {
  const trimmed = String(filename || '').trim();
  const base = trimmed.replace(/\.[^.]+$/, '').trim();
  return base || trimmed;
}

export function isDangerousOperation(op) {
  if (!op || typeof op !== 'object') return false;
  const spec = OPERATION_SPECS[op.type];
  if (!spec) return false;
  return typeof spec.danger === 'function' ? Boolean(spec.danger(op)) : Boolean(spec.danger);
}

/**
 * 计算一个操作结果的逆变更：put 里每条记录在执行前的版本、remove 里每个 id
 * 在执行前的记录。撤销时按操作的逆序应用这些步骤，就能回到批次开始前。
 * 只处理记录集合；文件与标注不进入逆操作（AI 操作不写这两类数据）。
 */
export function inverseProjectChanges(state, changes) {
  const put = {};
  const remove = {};
  for (const [name, records] of Object.entries(changes?.put || {})) {
    for (const record of asArray(records)) {
      if (!record || typeof record.id !== 'string' || !record.id) continue;
      const previous = asArray(state?.[name]).find(item => item?.id === record.id);
      if (previous) (put[name] ||= []).push(previous);
      else (remove[name] ||= []).push(record.id);
    }
  }
  for (const [name, ids] of Object.entries(changes?.remove || {})) {
    for (const id of asArray(ids)) {
      const previous = asArray(state?.[name]).find(item => item?.id === id);
      if (previous) (put[name] ||= []).push(previous);
    }
  }
  return { put, remove };
}

function emptyChanges() {
  return { put: {}, remove: {}, files: { put: [] }, removeAnnotationsFor: [] };
}

function collectionSnapshot(state) {
  const next = {};
  for (const name of PROJECT_COLLECTIONS) {
    next[name] = Array.isArray(state?.[name]) ? [...state[name]] : [];
  }
  return next;
}

function fail(op, code, error) {
  return {
    ok: false,
    op,
    danger: isDangerousOperation(op),
    project: null,
    source: null,
    nextState: null,
    changes: emptyChanges(),
    warnings: [],
    code,
    error,
  };
}

function succeed(op, { danger = false, project = null, nextState, changes, warnings = [], result = {} }) {
  return {
    ok: true,
    op,
    danger,
    project,
    nextState,
    changes,
    warnings,
    error: null,
    code: null,
    ...result,
  };
}

function textId(raw) {
  return typeof raw === 'string' ? raw.trim() : '';
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function findProject(state, rawProjectId) {
  const projectId = textId(rawProjectId);
  if (!projectId) return { ok: false, code: 'INVALID_PROJECT_ID', error: '缺少项目标识' };
  const projects = Array.isArray(state?.projects) ? state.projects : [];
  const index = projects.findIndex(item => item?.id === projectId);
  if (index === -1) return { ok: false, code: 'PROJECT_NOT_FOUND', error: '找不到指定的项目' };
  return { ok: true, projectId, index, project: projects[index] };
}

function handleCreateProject(state, op, now) {
  const checked = validateProjectTitle(op.title);
  if (!checked.ok) return fail(op, checked.code, checked.error);
  const id = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : generateId();
  const projects = Array.isArray(state?.projects) ? state.projects : [];
  if (projects.some(item => item?.id === id)) {
    return fail(op, 'DUPLICATE_PROJECT_ID', '项目标识已存在');
  }
  const project = {
    id,
    title: checked.title,
    permissionMode: normalizePermissionMode(op.permissionMode),
    createdAt: now,
    updatedAt: now,
  };
  const nextState = collectionSnapshot(state);
  nextState.projects = [...nextState.projects, project];
  const changes = emptyChanges();
  changes.put.projects = [project];
  return succeed(op, {
    project,
    nextState,
    changes,
  });
}

function handleRenameProject(state, op, now) {
  const found = findProject(state, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const checked = validateProjectTitle(op.title);
  if (!checked.ok) return fail(op, checked.code, checked.error);

  const updated = {
    ...found.project,
    title: checked.title,
    updatedAt: Math.max(now, Number(found.project.updatedAt) || 0),
  };
  const nextState = collectionSnapshot(state);
  nextState.projects[found.index] = updated;
  const changes = emptyChanges();
  changes.put.projects = [updated];
  return succeed(op, {
    project: updated,
    nextState,
    changes,
  });
}

function handlePermissionProject(state, op, now) {
  const found = findProject(state, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  if (!PERMISSION_MODES.includes(op.permissionMode)) {
    return fail(op, 'INVALID_PERMISSION_MODE', '权限模式只能是逐次确认、自动审核或完全信任');
  }
  const updated = {
    ...found.project,
    permissionMode: op.permissionMode,
    updatedAt: Math.max(now, Number(found.project.updatedAt) || 0),
  };
  const nextState = collectionSnapshot(state);
  nextState.projects[found.index] = updated;
  const changes = emptyChanges();
  changes.put.projects = [updated];
  return succeed(op, {
    project: updated,
    nextState,
    changes,
  });
}

function handleDeleteProject(state, op) {
  const found = findProject(state, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();

  nextState.projects = nextState.projects.filter(item => item?.id !== found.projectId);
  changes.remove.projects = [found.projectId];

  let deletedSources = [];
  for (const name of PROJECT_COLLECTIONS) {
    if (name === 'projects') continue;
    const removed = nextState[name].filter(item => item?.projectId === found.projectId);
    if (!removed.length) continue;
    if (name === 'sources') deletedSources = removed;
    changes.remove[name] = removed.map(item => item.id).filter(Boolean);
    nextState[name] = nextState[name].filter(item => item?.projectId !== found.projectId);
  }

  if (deletedSources.length) {
    const fileKeys = [];
    const sourceIds = [];
    for (const source of deletedSources) {
      if (!source?.id) continue;
      sourceIds.push(source.id);
      fileKeys.push(source.id, 'thumb:' + source.id);
    }
    if (fileKeys.length) changes.remove.files = fileKeys;
    if (sourceIds.length) changes.removeAnnotationsFor = sourceIds;
  }

  return succeed(op, {
    danger: true,
    project: found.project,
    nextState,
    changes,
  });
}

function undoOwnsProjectRecord(name, record, projectId) {
  return name === 'projects' ? record?.id === projectId : record?.projectId === projectId;
}

/** 项目内指向不存在章节的记录（正常情况下应为空）。 */
function orphanRecords(state, projectId) {
  const chapters = new Set(asArray(state?.chapters).map(chapter => chapter?.id));
  const orphans = new Set();
  for (const chapter of asArray(state?.chapters)) {
    if (chapter?.projectId !== projectId) continue;
    const parentId = chapter?.parentId ?? null;
    if (parentId && !chapters.has(parentId)) orphans.add('chapter:' + chapter.id);
  }
  for (const taskPoint of asArray(state?.taskPoints)) {
    if (taskPoint?.projectId !== projectId) continue;
    if (!chapters.has(taskPoint?.chapterId)) orphans.add('taskPoint:' + taskPoint.id);
  }
  return orphans;
}

function upsertRecord(list, record) {
  const index = list.findIndex(item => item?.id === record.id);
  if (index === -1) return [...list, record];
  const next = [...list];
  next[index] = record;
  return next;
}

function handleUndoProject(state, op, now) {
  const found = findProject(state, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const steps = Array.isArray(op.steps) ? op.steps : [];
  if (!steps.length) return fail(op, 'NOTHING_TO_UNDO', '没有可以撤销的操作');
  if (steps.length > MAX_UNDO_STEPS) {
    return fail(op, 'UNDO_TOO_LARGE', '这次操作改动太多，无法一步撤销');
  }
  for (const step of steps) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      return fail(op, 'INVALID_UNDO', '撤销记录无效');
    }
  }

  const nextState = collectionSnapshot(state);
  const beforeOrphans = orphanRecords(state, found.projectId);
  // 按操作逆序还原：每一步先删除它新建的记录，再写回它改动或删除前的版本。
  for (const step of [...steps].reverse()) {
    for (const [name, ids] of Object.entries(step.remove || {})) {
      if (!UNDOABLE_COLLECTIONS.includes(name)) {
        return fail(op, 'INVALID_UNDO', '撤销记录包含不支持的集合');
      }
      for (const id of asArray(ids)) {
        const record = nextState[name].find(item => item?.id === id);
        if (!record || !undoOwnsProjectRecord(name, record, found.projectId)) {
          return fail(op, 'UNDO_CONFLICT', '项目已经发生变化，无法撤销这次操作');
        }
      }
      const targets = new Set(asArray(ids));
      nextState[name] = nextState[name].filter(item => !targets.has(item?.id));
    }
    for (const [name, records] of Object.entries(step.put || {})) {
      if (!UNDOABLE_COLLECTIONS.includes(name)) {
        return fail(op, 'INVALID_UNDO', '撤销记录包含不支持的集合');
      }
      for (const record of asArray(records)) {
        if (!record || typeof record !== 'object' || Array.isArray(record)
          || typeof record.id !== 'string' || !record.id) {
          return fail(op, 'INVALID_UNDO', '撤销记录里的记录无效');
        }
        if (!undoOwnsProjectRecord(name, record, found.projectId)) {
          return fail(op, 'UNDO_CONFLICT', '项目已经发生变化，无法撤销这次操作');
        }
      }
      for (const record of asArray(records)) {
        // 撤销改名等操作时保留当前权限模式，不把用户刚改过的设置一起回退。
        const restored = name === 'projects'
          ? {
            ...record,
            permissionMode: found.project.permissionMode,
            updatedAt: Math.max(now, Number(found.project.updatedAt) || 0),
          }
          : record;
        nextState[name] = upsertRecord(nextState[name], restored);
      }
    }
  }

  // 撤销可能删除随即被手动挂上子章节或任务点的记录：宁可拒绝，也不留下孤儿。
  for (const orphan of orphanRecords(nextState, found.projectId)) {
    if (beforeOrphans.has(orphan)) continue;
    return fail(op, 'UNDO_CONFLICT', '项目在撤销前已有新的改动，无法撤销这次操作');
  }

  const changes = emptyChanges();
  let restored = 0;
  for (const name of UNDOABLE_COLLECTIONS) {
    const before = new Map(asArray(state?.[name]).map(record => [record?.id, record]));
    const after = new Map(asArray(nextState[name]).map(record => [record?.id, record]));
    const put = [...after.values()].filter(record => record && before.get(record.id) !== record);
    const remove = [...before.keys()].filter(id => id && !after.has(id));
    if (put.length) {
      changes.put[name] = put;
      restored += put.length;
    }
    if (remove.length) {
      changes.remove[name] = remove;
      restored += remove.length;
    }
  }
  if (!restored) return fail(op, 'NOTHING_TO_UNDO', '项目已经处于这次操作之前的状态');

  const project = nextState.projects.find(item => item?.id === found.projectId) || found.project;
  return succeed(op, {
    project,
    nextState,
    changes,
    result: { restored },
  });
}

function findSource(state, rawSourceId, rawProjectId) {
  const sourceId = textId(rawSourceId);
  if (!sourceId) return { ok: false, code: 'INVALID_SOURCE_ID', error: '缺少资料标识' };
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  const index = sources.findIndex(item => item?.id === sourceId);
  if (index === -1) return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到指定的资料' };
  const projectId = textId(rawProjectId);
  if (projectId && sources[index].projectId !== projectId) {
    return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到指定的资料' };
  }
  return { ok: true, sourceId, index, source: sources[index] };
}

export function sourceReferences(state, rawSourceId) {
  const sourceId = textId(rawSourceId);
  if (!sourceId) return [];
  return (Array.isArray(state?.taskPoints) ? state.taskPoints : [])
    .filter(item => item?.material?.sourceId === sourceId);
}

function handleCreateSource(state, op, now, options) {
  const found = findProject(state, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const kind = typeof op.kind === 'string' ? op.kind : '';
  if (!SOURCE_KINDS.includes(kind)) return fail(op, 'INVALID_KIND', '不支持的资料类型');

  const filename = typeof op.filename === 'string' ? op.filename.trim() : '';
  if (!filename) return fail(op, 'INVALID_FILENAME', '缺少资料文件名');

  const size = Number(op.size);
  if (!Number.isFinite(size) || size <= 0) return fail(op, 'INVALID_SIZE', '资料大小无效');

  const providedTitle = typeof op.title === 'string' && op.title.trim() ? op.title : '';
  const checked = validateSourceTitle(
    providedTitle || titleFromFilename(filename).slice(0, MAX_SOURCE_TITLE_LENGTH));
  if (!checked.ok) return fail(op, checked.code, checked.error);

  const id = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : generateId();
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  if (sources.some(item => item?.id === id)) {
    return fail(op, 'DUPLICATE_SOURCE_ID', '资料标识已存在');
  }

  const file = options.file;
  if (typeof Blob !== 'function' || !(file instanceof Blob)) {
    return fail(op, 'INVALID_FILE', '缺少资料文件');
  }

  const source = {
    id,
    projectId: found.projectId,
    title: checked.title,
    kind,
    filename,
    size,
    modified: Number.isFinite(Number(op.modified)) ? Number(op.modified) : 0,
    created: now,
    updatedAt: now,
  };
  const nextState = collectionSnapshot(state);
  nextState.sources = [...nextState.sources, source];
  const changes = emptyChanges();
  changes.put.sources = [source];
  changes.files.put = [{ key: id, value: file }];
  return succeed(op, {
    project: found.project,
    nextState,
    changes,
    result: { source },
  });
}

function handleProgressSource(state, op, now) {
  const found = findSource(state, op.sourceId, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const input = op.changes;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail(op, 'INVALID_CHANGES', '没有可更新的资料进度');
  }

  const updated = { ...found.source };
  let touched = false;
  if ('position' in input) {
    // 电子书用 CFI 字符串定位，视频/PDF 用数值位置。
    if (typeof input.position === 'string') {
      const position = input.position.trim();
      if (!position) return fail(op, 'INVALID_CHANGES', '资料位置无效');
      updated.position = position.slice(0, 500);
      touched = true;
    } else {
      const position = Number(input.position);
      if (!Number.isFinite(position)) return fail(op, 'INVALID_CHANGES', '资料进度数值无效');
      updated.position = Math.max(0, position);
      touched = true;
    }
  }
  const applyNumber = (key, { max = Infinity, round = false } = {}) => {
    if (!(key in input)) return true;
    const value = Number(input[key]);
    if (!Number.isFinite(value)) return false;
    let next = Math.min(max, Math.max(0, value));
    if (round) next = Math.round(next);
    updated[key] = next;
    touched = true;
    return true;
  };
  const numbersValid = applyNumber('percent', { max: 100 })
    && applyNumber('pageCount', { round: true })
    && applyNumber('duration');
  if (!numbersValid) return fail(op, 'INVALID_CHANGES', '资料进度数值无效');

  if ('rate' in input) {
    const rate = Number(input.rate);
    if (!Number.isFinite(rate) || rate <= 0) return fail(op, 'INVALID_CHANGES', '播放倍速无效');
    updated.rate = rate;
    touched = true;
  }
  if ('chapter' in input) {
    updated.chapter = String(input.chapter ?? '').trim().slice(0, 500);
    touched = true;
  }
  if ('transcript' in input) {
    if (typeof input.transcript !== 'string') return fail(op, 'INVALID_CHANGES', '逐字稿格式无效');
    updated.transcript = input.transcript;
    touched = true;
  }
  if ('cues' in input) {
    if (!Array.isArray(input.cues)) return fail(op, 'INVALID_CHANGES', '字幕格式无效');
    updated.cues = [...input.cues];
    touched = true;
  }
  if ('outline' in input) {
    // 电子书目录边界由阅读器上报，用于判断“读到章节末尾”。
    if (!Array.isArray(input.outline)) return fail(op, 'INVALID_CHANGES', '电子书目录格式无效');
    const outline = [];
    for (const row of input.outline.slice(0, MAX_BOOK_OUTLINE_LENGTH)) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const chapter = typeof row.chapter === 'string'
        ? row.chapter.trim().slice(0, MAX_BOOK_CHAPTER_LENGTH)
        : '';
      if (!chapter) continue;
      // 无法解析起始位置的目录项保留 null，不能当成 0%（否则所有章节都从开头算起）。
      const start = row.start === null || row.start === undefined || row.start === ''
        ? null
        : Number(row.start);
      const depth = Number(row.depth);
      outline.push({
        chapter,
        start: Number.isFinite(start) ? Math.min(100, Math.max(0, start)) : null,
        depth: Number.isFinite(depth) ? Math.min(MAX_BOOK_OUTLINE_DEPTH, Math.max(0, Math.round(depth))) : 0,
      });
    }
    updated.outline = outline;
    touched = true;
  }
  if ('lastOpened' in input) {
    const lastOpened = Number(input.lastOpened);
    if (!Number.isFinite(lastOpened)) return fail(op, 'INVALID_CHANGES', '阅读时间无效');
    updated.lastOpened = lastOpened;
    touched = true;
  }
  if (!touched) return fail(op, 'INVALID_CHANGES', '没有可更新的资料进度');

  if (!('lastOpened' in input)) updated.lastOpened = now;
  updated.updatedAt = now;

  // 阅读器/播放器上报进度时，同一资料被多个任务点引用也各按自己的范围判断完成。
  const completedTaskPoints = [];
  for (const taskPoint of Array.isArray(state.taskPoints) ? state.taskPoints : []) {
    if (taskPoint?.completedAt) continue;
    if (taskPoint?.material?.sourceId !== updated.id) continue;
    if (!materialProgress(taskPoint, updated).complete) continue;
    completedTaskPoints.push({ ...taskPoint, completedAt: now, updatedAt: now });
  }

  const nextState = collectionSnapshot(state);
  nextState.sources[found.index] = updated;
  const changes = emptyChanges();
  changes.put.sources = [updated];
  if (completedTaskPoints.length) {
    nextState.taskPoints = replaceRecords(nextState.taskPoints, completedTaskPoints);
    changes.put.taskPoints = completedTaskPoints;
  }
  return succeed(op, {
    nextState,
    changes,
    result: { source: updated, completedTaskPoints },
  });
}

function handleRemoveSource(state, op) {
  const found = findSource(state, op.sourceId, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const references = sourceReferences(state, found.sourceId);
  const nextState = collectionSnapshot(state);
  nextState.sources = nextState.sources.filter(item => item?.id !== found.sourceId);

  const changes = emptyChanges();
  changes.remove.sources = [found.sourceId];
  changes.remove.files = [found.sourceId, 'thumb:' + found.sourceId];
  changes.removeAnnotationsFor = [found.sourceId];

  const warnings = references.length
    ? ['该资料被 ' + references.length + ' 个任务点引用，移除后这些任务点将失去资料']
    : [];
  return succeed(op, {
    danger: true,
    nextState,
    changes,
    warnings,
    result: { source: found.source, references: references.length },
  });
}

// --- 章节与任务点 ---------------------------------------------------------

function findChapter(state, rawChapterId, rawProjectId) {
  const chapterId = textId(rawChapterId);
  if (!chapterId) return { ok: false, code: 'INVALID_CHAPTER_ID', error: '缺少章节标识' };
  const chapters = Array.isArray(state?.chapters) ? state.chapters : [];
  const index = chapters.findIndex(item => item?.id === chapterId);
  if (index === -1) return { ok: false, code: 'CHAPTER_NOT_FOUND', error: '找不到指定的章节' };
  const projectId = textId(rawProjectId);
  if (projectId && chapters[index].projectId !== projectId) {
    return { ok: false, code: 'CHAPTER_NOT_FOUND', error: '找不到指定的章节' };
  }
  return { ok: true, chapterId, index, chapter: chapters[index] };
}

function findTaskPoint(state, rawTaskPointId, rawProjectId) {
  const taskPointId = textId(rawTaskPointId);
  if (!taskPointId) return { ok: false, code: 'INVALID_TASK_POINT_ID', error: '缺少任务点标识' };
  const taskPoints = Array.isArray(state?.taskPoints) ? state.taskPoints : [];
  const index = taskPoints.findIndex(item => item?.id === taskPointId);
  if (index === -1) return { ok: false, code: 'TASK_POINT_NOT_FOUND', error: '找不到指定的任务点' };
  const projectId = textId(rawProjectId);
  if (projectId && taskPoints[index].projectId !== projectId) {
    return { ok: false, code: 'TASK_POINT_NOT_FOUND', error: '找不到指定的任务点' };
  }
  return { ok: true, taskPointId, index, taskPoint: taskPoints[index] };
}

function findDeck(state, rawDeckId, rawProjectId) {
  const deckId = textId(rawDeckId);
  if (!deckId) return { ok: false, code: 'INVALID_DECK_ID', error: '缺少牌组标识' };
  const decks = Array.isArray(state?.decks) ? state.decks : [];
  const index = decks.findIndex(item => item?.id === deckId);
  if (index === -1) return { ok: false, code: 'DECK_NOT_FOUND', error: '找不到指定的牌组' };
  const projectId = textId(rawProjectId);
  if (projectId && decks[index].projectId !== projectId) {
    return { ok: false, code: 'DECK_NOT_FOUND', error: '找不到指定的牌组' };
  }
  return { ok: true, deckId, index, deck: decks[index] };
}

function findCard(state, rawCardId, rawProjectId) {
  const cardId = textId(rawCardId);
  if (!cardId) return { ok: false, code: 'INVALID_CARD_ID', error: '缺少卡片标识' };
  const cards = Array.isArray(state?.cards) ? state.cards : [];
  const index = cards.findIndex(item => item?.id === cardId);
  if (index === -1) return { ok: false, code: 'CARD_NOT_FOUND', error: '找不到指定的卡片' };
  const projectId = textId(rawProjectId);
  if (projectId && cards[index].projectId !== projectId) {
    return { ok: false, code: 'CARD_NOT_FOUND', error: '找不到指定的卡片' };
  }
  return { ok: true, cardId, index, card: cards[index] };
}

function findQuiz(state, rawQuizId, rawProjectId) {
  const quizId = textId(rawQuizId);
  if (!quizId) return { ok: false, code: 'INVALID_QUIZ_ID', error: '缺少测验标识' };
  const quizzes = Array.isArray(state?.quizzes) ? state.quizzes : [];
  const index = quizzes.findIndex(item => item?.id === quizId);
  if (index === -1) return { ok: false, code: 'QUIZ_NOT_FOUND', error: '找不到指定的测验' };
  const projectId = textId(rawProjectId);
  if (projectId && quizzes[index].projectId !== projectId) {
    return { ok: false, code: 'QUIZ_NOT_FOUND', error: '找不到指定的测验' };
  }
  return { ok: true, quizId, index, quiz: quizzes[index] };
}

function nextOrder(records) {
  return records.reduce((max, record) => Math.max(max, Number(record?.order) || 0), -1) + 1;
}

function replaceRecords(list, records) {
  if (!records.length) return list;
  const byId = new Map(records.map(record => [record.id, record]));
  return list.map(item => byId.get(item?.id) ?? item);
}

function renumber(records, now, bumpedId = '') {
  return records.map((record, order) => {
    const bumped = record.id === bumpedId;
    if (record.order === order && !bumped) return record;
    const next = record.order === order ? record : { ...record, order };
    return bumped ? { ...next, updatedAt: now } : next;
  });
}

function changedRecords(original, updated) {
  const originalById = new Map(original.map(record => [record.id, record]));
  return updated.filter(record => {
    const before = originalById.get(record.id);
    return !before || before.order !== record.order || before.updatedAt !== record.updatedAt
      || before.title !== record.title || before.material !== record.material
      || before.parentId !== record.parentId || before.chapterId !== record.chapterId;
  });
}

/** 把级联删除的牌组与卡片从快照和变更记录里一起移除。 */
function removeLinkedDeckRecords(nextState, changes, linked) {
  if (linked.decks.length) {
    const deckIds = new Set(linked.decks.map(deck => deck.id));
    nextState.decks = nextState.decks.filter(item => !deckIds.has(item.id));
    changes.remove.decks = linked.decks.map(deck => deck.id);
  }
  if (linked.cards.length) {
    const cardIds = new Set(linked.cards.map(card => card.id));
    nextState.cards = nextState.cards.filter(item => !cardIds.has(item.id));
    changes.remove.cards = linked.cards.map(card => card.id);
  }
}

/** 把级联删除的测验从快照和变更记录里一起移除。 */
function removeLinkedQuizRecords(nextState, changes, quizzes) {
  if (!quizzes.length) return;
  const quizIds = new Set(quizzes.map(quiz => quiz.id));
  nextState.quizzes = nextState.quizzes.filter(item => !quizIds.has(item.id));
  changes.remove.quizzes = quizzes.map(quiz => quiz.id);
}

function handleCreateChapter(state, op, now) {
  const found = findProject(state, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const checked = validateChapterTitle(op.title);
  if (!checked.ok) return fail(op, checked.code, checked.error);

  let parentId = null;
  if (op.parentId !== undefined && op.parentId !== null && op.parentId !== '') {
    const parent = findChapter(state, op.parentId, found.projectId);
    if (!parent.ok) return fail(op, parent.code, parent.error);
    parentId = parent.chapterId;
    if (chapterDepth(state.chapters, parentId) + 1 > MAX_CHAPTER_DEPTH) {
      return fail(op, 'MAX_CHAPTER_DEPTH', '学习目录最多三级章节，不能在第三级章节下继续添加子章节');
    }
  }

  const id = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : generateId();
  if ((state.chapters || []).some(item => item?.id === id)) {
    return fail(op, 'DUPLICATE_CHAPTER_ID', '章节标识已存在');
  }

  const siblings = chapterSiblings(state.chapters, found.projectId, parentId);
  const chapter = {
    id,
    projectId: found.projectId,
    parentId,
    title: checked.title,
    order: nextOrder(siblings),
    createdAt: now,
    updatedAt: now,
  };
  const nextState = collectionSnapshot(state);
  nextState.chapters = [...nextState.chapters, chapter];
  const changes = emptyChanges();
  changes.put.chapters = [chapter];
  return succeed(op, { nextState, changes, result: { chapter } });
}

function handleUpdateChapter(state, op, now) {
  const found = findChapter(state, op.chapterId);
  if (!found.ok) return fail(op, found.code, found.error);

  const projectId = found.chapter.projectId;
  let title = found.chapter.title;
  let titleChanged = false;
  if (Object.hasOwn(op, 'title')) {
    const checked = validateChapterTitle(op.title);
    if (!checked.ok) return fail(op, checked.code, checked.error);
    title = checked.title;
    titleChanged = title !== found.chapter.title;
  }

  const oldParentId = found.chapter.parentId ?? null;
  let parentId = oldParentId;
  if (Object.hasOwn(op, 'parentId')) {
    let target = op.parentId ?? null;
    if (target === '') target = null;
    parentId = target;
    if (target !== null) {
      if (typeof target !== 'string' || !target.trim()) {
        return fail(op, 'INVALID_PARENT', '目标章节无效');
      }
      if (target.trim() === found.chapterId) {
        return fail(op, 'INVALID_TARGET', '不能把章节移动到自身下');
      }
      const parent = findChapter(state, target, projectId);
      if (!parent.ok) return fail(op, 'INVALID_TARGET', '找不到目标章节');
      if (chapterDescendantIds(state.chapters, found.chapterId).includes(parent.chapterId)) {
        return fail(op, 'INVALID_TARGET', '不能把章节移动到自己的子章节下');
      }
      if (chapterDepth(state.chapters, parent.chapterId)
        + chapterSubtreeHeight(state.chapters, found.chapterId) > MAX_CHAPTER_DEPTH) {
        return fail(op, 'MAX_CHAPTER_DEPTH', '移动后章节将超过三级，学习目录最多三级章节');
      }
      parentId = parent.chapterId;
    }
  }
  const parentChanged = parentId !== oldParentId;
  if (!titleChanged && !parentChanged) {
    return fail(op, 'NO_CHANGE', '没有需要保存的修改');
  }

  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();
  const updated = [];
  let chapter = { ...found.chapter, title, updatedAt: now };
  if (parentChanged) {
    const oldSiblings = chapterSiblings(state.chapters, projectId, oldParentId)
      .filter(item => item.id !== found.chapterId);
    updated.push(...renumber(oldSiblings, now));
    const newSiblings = chapterSiblings(state.chapters, projectId, parentId)
      .filter(item => item.id !== found.chapterId);
    updated.push(...renumber(newSiblings, now));
    chapter = { ...chapter, parentId, order: newSiblings.length };
  }
  updated.push(chapter);
  nextState.chapters = replaceRecords(nextState.chapters, updated);
  changes.put.chapters = changedRecords(state.chapters, updated);
  return succeed(op, {
    danger: parentChanged,
    nextState,
    changes,
    warnings: parentChanged ? ['章节已移动到新的父章节，学习顺序随之调整'] : [],
    result: { chapter },
  });
}

function handleMoveChapter(state, op, now) {
  const found = findChapter(state, op.chapterId);
  if (!found.ok) return fail(op, found.code, found.error);

  const direction = op.direction;
  if (direction !== 'up' && direction !== 'down') {
    return fail(op, 'INVALID_MOVE', '请选择上移或下移');
  }

  const parentId = found.chapter.parentId ?? null;
  const siblings = chapterSiblings(state.chapters, found.chapter.projectId, parentId);
  const index = siblings.findIndex(item => item.id === found.chapterId);
  const target = index + (direction === 'up' ? -1 : 1);
  if (target < 0) return fail(op, 'ALREADY_FIRST', '已经是第一个章节');
  if (target >= siblings.length) return fail(op, 'ALREADY_LAST', '已经是最后一个章节');

  const reordered = [...siblings];
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
  const updated = renumber(reordered, now, found.chapterId);
  const changed = changedRecords(siblings, updated);
  const nextState = collectionSnapshot(state);
  nextState.chapters = replaceRecords(nextState.chapters, updated);
  const changes = emptyChanges();
  changes.put.chapters = changed;
  return succeed(op, {
    nextState,
    changes,
    result: { chapter: updated.find(item => item.id === found.chapterId) },
  });
}

function handleDeleteChapter(state, op, now) {
  const found = findChapter(state, op.chapterId);
  if (!found.ok) return fail(op, found.code, found.error);

  const subtree = [found.chapterId, ...chapterDescendantIds(state.chapters, found.chapterId)];
  const subtreeIds = new Set(subtree);
  const removedTaskPoints = (state.taskPoints || []).filter(item => subtreeIds.has(item.chapterId));
  const linked = linkedDeckRecords(state, removedTaskPoints);
  const linkedQuizzes = linkedQuizRecords(state, removedTaskPoints);
  const parentId = found.chapter.parentId ?? null;
  const siblings = chapterSiblings(state.chapters, found.chapter.projectId, parentId)
    .filter(item => !subtreeIds.has(item.id));
  const renumbered = renumber(siblings, now);

  const nextState = collectionSnapshot(state);
  nextState.chapters = replaceRecords(
    nextState.chapters.filter(item => !subtreeIds.has(item.id)),
    renumbered,
  );
  nextState.taskPoints = nextState.taskPoints.filter(item => !subtreeIds.has(item.chapterId));

  const changes = emptyChanges();
  changes.remove.chapters = subtree;
  const reordered = changedRecords(state.chapters, renumbered);
  if (reordered.length) changes.put.chapters = reordered;
  if (removedTaskPoints.length) changes.remove.taskPoints = removedTaskPoints.map(item => item.id);
  removeLinkedDeckRecords(nextState, changes, linked);
  removeLinkedQuizRecords(nextState, changes, linkedQuizzes);
  const warnings = [];
  if (subtree.length > 1 || removedTaskPoints.length || linked.cards.length || linkedQuizzes.length) {
    const removedParts = [
      (subtree.length - 1) + ' 个子章节',
      removedTaskPoints.length + ' 个任务点',
    ];
    if (linked.decks.length) removedParts.push(linked.decks.length + ' 个牌组');
    if (linked.cards.length) removedParts.push(linked.cards.length + ' 张卡片');
    if (linkedQuizzes.length) removedParts.push(linkedQuizzes.length + ' 个测验');
    warnings.push('已同时删除 ' + removedParts.join('、'));
  }
  return succeed(op, {
    danger: true,
    nextState,
    changes,
    warnings,
    result: {
      chapter: found.chapter,
      removedChapters: subtree.length,
      removedTaskPoints: removedTaskPoints.length,
      removedCards: linked.cards.length,
      removedQuizzes: linkedQuizzes.length,
    },
  });
}

function handleCreateTaskPoint(state, op, now) {
  const found = findProject(state, op.projectId);
  if (!found.ok) return fail(op, found.code, found.error);

  const chapter = findChapter(state, op.chapterId, found.projectId);
  if (!chapter.ok) return fail(op, chapter.code, chapter.error);

  const taskType = op.taskType === undefined || op.taskType === null || op.taskType === ''
    ? 'material'
    : String(op.taskType).trim();
  if (!TASK_POINT_TYPES.includes(taskType)) {
    return fail(op, 'UNSUPPORTED_TASK_TYPE', '当前版本只支持资料、牌组和测验任务点');
  }
  const checked = validateTaskPointTitle(op.title);
  if (!checked.ok) return fail(op, checked.code, checked.error);

  const id = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : generateId();
  if ((state.taskPoints || []).some(item => item?.id === id)) {
    return fail(op, 'DUPLICATE_TASK_POINT_ID', '任务点标识已存在');
  }

  const siblings = chapterTaskPoints(state.taskPoints, chapter.chapterId);
  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();

  if (taskType === 'deck') {
    if (Object.hasOwn(op, 'material')) {
      return fail(op, 'INVALID_MATERIAL', '牌组任务点不需要资料范围');
    }
    const deck = {
      id: generateId(),
      projectId: found.projectId,
      taskPointId: id,
      title: checked.title,
      createdAt: now,
      updatedAt: now,
    };
    const taskPoint = {
      id,
      projectId: found.projectId,
      chapterId: chapter.chapterId,
      title: checked.title,
      order: nextOrder(siblings),
      type: 'deck',
      deckId: deck.id,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    nextState.taskPoints = [...nextState.taskPoints, taskPoint];
    nextState.decks = [...nextState.decks, deck];
    changes.put.taskPoints = [taskPoint];
    changes.put.decks = [deck];
    return succeed(op, { nextState, changes, result: { taskPoint, deck } });
  }

  if (taskType === 'quiz') {
    if (Object.hasOwn(op, 'material')) {
      return fail(op, 'INVALID_MATERIAL', '测验任务点不需要资料范围');
    }
    const quiz = {
      id: generateId(),
      projectId: found.projectId,
      taskPointId: id,
      title: checked.title,
      questions: [],
      submissions: [],
      createdAt: now,
      updatedAt: now,
    };
    const taskPoint = {
      id,
      projectId: found.projectId,
      chapterId: chapter.chapterId,
      title: checked.title,
      order: nextOrder(siblings),
      type: 'quiz',
      quizId: quiz.id,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    nextState.taskPoints = [...nextState.taskPoints, taskPoint];
    nextState.quizzes = [...nextState.quizzes, quiz];
    changes.put.taskPoints = [taskPoint];
    changes.put.quizzes = [quiz];
    return succeed(op, { nextState, changes, result: { taskPoint, quiz } });
  }

  if (!op.material || typeof op.material !== 'object' || Array.isArray(op.material)) {
    return fail(op, 'INVALID_MATERIAL', '请选择任务点引用的资料范围');
  }
  const source = findSource(state, op.material.sourceId, found.projectId);
  if (!source.ok) return fail(op, 'SOURCE_NOT_FOUND', '找不到任务点引用的资料');
  const normalized = normalizeMaterial(source.source, op.material);
  if (!normalized.ok) return fail(op, normalized.code, normalized.error);

  const taskPoint = {
    id,
    projectId: found.projectId,
    chapterId: chapter.chapterId,
    title: checked.title,
    order: nextOrder(siblings),
    type: 'material',
    material: normalized.material,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  nextState.taskPoints = [...nextState.taskPoints, taskPoint];
  changes.put.taskPoints = [taskPoint];
  return succeed(op, { nextState, changes, result: { taskPoint } });
}

function handleUpdateTaskPoint(state, op, now) {
  const found = findTaskPoint(state, op.taskPointId);
  if (!found.ok) return fail(op, found.code, found.error);
  const projectId = found.taskPoint.projectId;

  let title = found.taskPoint.title;
  let titleChanged = false;
  if (Object.hasOwn(op, 'title')) {
    const checked = validateTaskPointTitle(op.title);
    if (!checked.ok) return fail(op, checked.code, checked.error);
    title = checked.title;
    titleChanged = title !== found.taskPoint.title;
  }

  let material = found.taskPoint.material;
  let materialChanged = false;
  if (Object.hasOwn(op, 'material')) {
    if (found.taskPoint.type !== 'material') {
      return fail(op, 'INVALID_MATERIAL', '只有资料任务点可以设置资料范围');
    }
    if (!op.material || typeof op.material !== 'object' || Array.isArray(op.material)) {
      return fail(op, 'INVALID_MATERIAL', '请选择任务点引用的资料范围');
    }
    const sourceId = textId(op.material.sourceId) || textId(found.taskPoint.material?.sourceId);
    if (!sourceId) return fail(op, 'INVALID_MATERIAL', '请选择任务点引用的资料');
    const source = findSource(state, sourceId, projectId);
    if (!source.ok) return fail(op, 'SOURCE_NOT_FOUND', '找不到任务点引用的资料');
    const normalized = normalizeMaterial(source.source, { ...op.material, sourceId });
    if (!normalized.ok) return fail(op, normalized.code, normalized.error);
    material = normalized.material;
    materialChanged = true;
  }

  let chapterId = found.taskPoint.chapterId;
  let chapterChanged = false;
  if (Object.hasOwn(op, 'chapterId')) {
    const chapter = findChapter(state, op.chapterId, projectId);
    if (!chapter.ok) return fail(op, 'CHAPTER_NOT_FOUND', '找不到目标章节');
    chapterChanged = chapter.chapterId !== found.taskPoint.chapterId;
    chapterId = chapter.chapterId;
  }
  if (!titleChanged && !materialChanged && !chapterChanged) {
    return fail(op, 'NO_CHANGE', '没有需要保存的修改');
  }

  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();
  const updated = [];
  let taskPoint = { ...found.taskPoint, title, material, updatedAt: now };
  if (chapterChanged) {
    const oldSiblings = chapterTaskPoints(state.taskPoints, found.taskPoint.chapterId)
      .filter(item => item.id !== found.taskPointId);
    updated.push(...renumber(oldSiblings, now));
    const newSiblings = chapterTaskPoints(state.taskPoints, chapterId)
      .filter(item => item.id !== found.taskPointId);
    updated.push(...renumber(newSiblings, now));
    taskPoint = { ...taskPoint, chapterId, order: newSiblings.length };
  }
  updated.push(taskPoint);
  nextState.taskPoints = replaceRecords(nextState.taskPoints, updated);
  changes.put.taskPoints = changedRecords(state.taskPoints, updated);
  // 牌组、测验任务点与对应记录共用名称：改名时同步，避免目录与内容页显示不一致。
  let deck = null;
  if (titleChanged && found.taskPoint.type === 'deck') {
    const linked = deckOfTaskPoint(state.decks, found.taskPoint);
    if (linked) {
      deck = { ...linked, title, updatedAt: now };
      nextState.decks = replaceRecords(nextState.decks, [deck]);
      changes.put.decks = [deck];
    }
  }
  let quiz = null;
  if (titleChanged && found.taskPoint.type === 'quiz') {
    const linked = quizOfTaskPoint(state.quizzes, found.taskPoint);
    if (linked) {
      quiz = { ...linked, title, updatedAt: now };
      nextState.quizzes = replaceRecords(nextState.quizzes, [quiz]);
      changes.put.quizzes = [quiz];
    }
  }
  return succeed(op, {
    danger: chapterChanged,
    nextState,
    changes,
    warnings: chapterChanged ? ['任务点已移动到其他章节，排序随之调整'] : [],
    result: { taskPoint, deck, quiz },
  });
}

function handleMoveTaskPoint(state, op, now) {
  const found = findTaskPoint(state, op.taskPointId);
  if (!found.ok) return fail(op, found.code, found.error);

  const direction = op.direction;
  if (direction !== 'up' && direction !== 'down') {
    return fail(op, 'INVALID_MOVE', '请选择上移或下移');
  }

  const siblings = chapterTaskPoints(state.taskPoints, found.taskPoint.chapterId);
  const index = siblings.findIndex(item => item.id === found.taskPointId);
  const target = index + (direction === 'up' ? -1 : 1);
  if (target < 0) return fail(op, 'ALREADY_FIRST', '已经是第一个任务点');
  if (target >= siblings.length) return fail(op, 'ALREADY_LAST', '已经是最后一个任务点');

  const reordered = [...siblings];
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
  const updated = renumber(reordered, now, found.taskPointId);
  const changed = changedRecords(siblings, updated);
  const nextState = collectionSnapshot(state);
  nextState.taskPoints = replaceRecords(nextState.taskPoints, updated);
  const changes = emptyChanges();
  changes.put.taskPoints = changed;
  return succeed(op, {
    nextState,
    changes,
    result: { taskPoint: updated.find(item => item.id === found.taskPointId) },
  });
}

function handleDeleteTaskPoint(state, op, now) {
  const found = findTaskPoint(state, op.taskPointId);
  if (!found.ok) return fail(op, found.code, found.error);

  const linked = linkedDeckRecords(state, [found.taskPoint]);
  const linkedQuizzes = linkedQuizRecords(state, [found.taskPoint]);
  const removedQuestions = linkedQuizzes.reduce((total, quiz) =>
    total + (Array.isArray(quiz.questions) ? quiz.questions.length : 0), 0);
  const siblings = chapterTaskPoints(state.taskPoints, found.taskPoint.chapterId)
    .filter(item => item.id !== found.taskPointId);
  const renumbered = renumber(siblings, now);
  const nextState = collectionSnapshot(state);
  nextState.taskPoints = replaceRecords(
    nextState.taskPoints.filter(item => item.id !== found.taskPointId),
    renumbered,
  );
  const changes = emptyChanges();
  changes.remove.taskPoints = [found.taskPointId];
  removeLinkedDeckRecords(nextState, changes, linked);
  removeLinkedQuizRecords(nextState, changes, linkedQuizzes);
  const reordered = changedRecords(state.taskPoints, renumbered);
  if (reordered.length) changes.put.taskPoints = reordered;
  const removedParts = [];
  if (linked.cards.length) removedParts.push(linked.cards.length + ' 张卡片');
  if (linkedQuizzes.length) removedParts.push(linkedQuizzes.length + ' 个测验');
  return succeed(op, {
    danger: true,
    nextState,
    changes,
    warnings: removedParts.length
      ? ['已同时删除 ' + removedParts.join('、') + '，且无法恢复']
      : [],
    result: {
      taskPoint: found.taskPoint,
      removedCards: linked.cards.length,
      removedQuizzes: linkedQuizzes.length,
      removedQuestions,
    },
  });
}

// --- 牌组与卡片 -----------------------------------------------------------

function handleRenameDeck(state, op, now) {
  const found = findDeck(state, op.deckId);
  if (!found.ok) return fail(op, found.code, found.error);

  const checked = validateDeckTitle(op.title);
  if (!checked.ok) return fail(op, checked.code, checked.error);

  const deck = { ...found.deck, title: checked.title, updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.decks = replaceRecords(nextState.decks, [deck]);
  const changes = emptyChanges();
  changes.put.decks = [deck];

  // 牌组任务点与牌组共用名称，改名时一起更新。
  const taskPoints = Array.isArray(state?.taskPoints) ? state.taskPoints : [];
  const taskPoint = taskPoints.find(item =>
    item?.type === 'deck' && (item.id === found.deck.taskPointId || item.deckId === found.deckId));
  let updatedTaskPoint = null;
  if (taskPoint) {
    updatedTaskPoint = { ...taskPoint, title: checked.title, updatedAt: now };
    nextState.taskPoints = replaceRecords(nextState.taskPoints, [updatedTaskPoint]);
    changes.put.taskPoints = [updatedTaskPoint];
  }
  return succeed(op, {
    nextState,
    changes,
    result: { deck, taskPoint: updatedTaskPoint },
  });
}

function handleDeleteDeck(state, op, now) {
  const found = findDeck(state, op.deckId);
  if (!found.ok) return fail(op, found.code, found.error);

  const taskPoints = Array.isArray(state?.taskPoints) ? state.taskPoints : [];
  const taskPoint = taskPoints.find(item =>
    item?.type === 'deck' && (item.id === found.deck.taskPointId || item.deckId === found.deckId)) || null;
  const cards = asArray(state?.cards).filter(card => card?.deckId === found.deckId);

  const nextState = collectionSnapshot(state);
  nextState.decks = nextState.decks.filter(item => item?.id !== found.deckId);
  const changes = emptyChanges();
  changes.remove.decks = [found.deckId];
  if (cards.length) {
    const cardIds = new Set(cards.map(card => card.id));
    nextState.cards = nextState.cards.filter(item => !cardIds.has(item.id));
    changes.remove.cards = cards.map(card => card.id);
  }

  let reordered = [];
  if (taskPoint) {
    nextState.taskPoints = nextState.taskPoints.filter(item => item.id !== taskPoint.id);
    changes.remove.taskPoints = [taskPoint.id];
    const siblings = chapterTaskPoints(state.taskPoints, taskPoint.chapterId)
      .filter(item => item.id !== taskPoint.id);
    const renumbered = renumber(siblings, now);
    reordered = changedRecords(state.taskPoints, renumbered);
    if (reordered.length) {
      nextState.taskPoints = replaceRecords(nextState.taskPoints, renumbered);
      changes.put.taskPoints = reordered;
    }
  }

  const removedParts = [];
  if (taskPoint && cards.length) {
    removedParts.push('目录中的牌组任务点和 ' + cards.length + ' 张卡片');
  } else if (taskPoint) {
    removedParts.push('目录中的牌组任务点');
  } else if (cards.length) {
    removedParts.push(cards.length + ' 张卡片');
  }
  return succeed(op, {
    danger: true,
    nextState,
    changes,
    warnings: removedParts.length ? ['已同时删除 ' + removedParts.join('、') + '，且无法恢复'] : [],
    result: { deck: found.deck, taskPoint, removedCards: cards.length },
  });
}

function newCardRecord({ id, projectId, deckId, front, back, basis = '', now }) {
  return {
    id,
    projectId,
    deckId,
    front,
    back,
    ...(basis ? { basis } : {}),
    suspended: false,
    schedule: emptyCardSchedule(now),
    reviews: [],
    createdAt: now,
    updatedAt: now,
  };
}

function handleCreateCard(state, op, now) {
  const found = findDeck(state, op.deckId);
  if (!found.ok) return fail(op, found.code, found.error);

  const front = validateCardText(op.front, '正面');
  if (!front.ok) return fail(op, front.code, front.error);
  const back = validateCardText(op.back, '背面');
  if (!back.ok) return fail(op, back.code, back.error);

  const id = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : generateId();
  if (asArray(state?.cards).some(item => item?.id === id)) {
    return fail(op, 'DUPLICATE_CARD_ID', '卡片标识已存在');
  }

  const card = newCardRecord({
    id,
    projectId: found.deck.projectId,
    deckId: found.deckId,
    front: front.text,
    back: back.text,
    now,
  });
  const deck = { ...found.deck, updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.cards = [...nextState.cards, card];
  nextState.decks = replaceRecords(nextState.decks, [deck]);
  const changes = emptyChanges();
  changes.put.cards = [card];
  changes.put.decks = [deck];
  return succeed(op, { nextState, changes, result: { card, deck } });
}

function handleUpdateCard(state, op, now) {
  const found = findCard(state, op.cardId);
  if (!found.ok) return fail(op, found.code, found.error);

  let front = found.card.front;
  let back = found.card.back;
  let changed = false;
  if (Object.hasOwn(op, 'front')) {
    const checked = validateCardText(op.front, '正面');
    if (!checked.ok) return fail(op, checked.code, checked.error);
    changed = changed || checked.text !== front;
    front = checked.text;
  }
  if (Object.hasOwn(op, 'back')) {
    const checked = validateCardText(op.back, '背面');
    if (!checked.ok) return fail(op, checked.code, checked.error);
    changed = changed || checked.text !== back;
    back = checked.text;
  }
  // AI 生成卡片的依据可以修正或清空；清空后不再显示依据行。
  let basis = typeof found.card.basis === 'string' ? found.card.basis : undefined;
  let basisChanged = false;
  if (Object.hasOwn(op, 'basis')) {
    if (op.basis !== null && op.basis !== undefined && typeof op.basis !== 'string') {
      return fail(op, 'INVALID_CARD_BASIS', '卡片依据格式无效');
    }
    const raw = typeof op.basis === 'string' ? op.basis : '';
    if (!raw.trim()) {
      basisChanged = basis !== undefined;
      basis = undefined;
    } else {
      const checked = validateCardBasis(raw);
      if (!checked.ok) return fail(op, checked.code, checked.error);
      basisChanged = checked.text !== basis;
      basis = checked.text;
    }
  }
  if (!changed && !basisChanged) return fail(op, 'NO_CHANGE', '没有需要保存的修改');

  const card = { ...found.card, front, back, updatedAt: now };
  if (basis === undefined) delete card.basis;
  else card.basis = basis;
  const nextState = collectionSnapshot(state);
  nextState.cards = replaceRecords(nextState.cards, [card]);
  const changes = emptyChanges();
  changes.put.cards = [card];
  return succeed(op, { nextState, changes, result: { card } });
}

function handleSuspendCard(state, op, now) {
  const found = findCard(state, op.cardId);
  if (!found.ok) return fail(op, found.code, found.error);

  if (typeof op.suspended !== 'boolean') {
    return fail(op, 'INVALID_SUSPENDED', '卡片暂停状态无效');
  }
  if (Boolean(found.card.suspended) === op.suspended) {
    return fail(op, 'NO_CHANGE', '卡片已经处于这个状态');
  }
  const card = { ...found.card, suspended: op.suspended, updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.cards = replaceRecords(nextState.cards, [card]);
  const changes = emptyChanges();
  changes.put.cards = [card];
  return succeed(op, { nextState, changes, result: { card } });
}

/**
 * 牌组内所有（未暂停）卡片至少复习一次后完成对应 deck 任务点。
 * 完成发生在 `card.review` 时，和其他任务点一样是单向的：已完成的任务点不会
 * 因为之后再添加卡片而回退；不复习就不会完成任务点。
 */
function completeDeckTaskPoint(state, deck, nextState, changes, now) {
  if (!deck) return null;
  const taskPoint = deckTaskPoint(state, deck);
  if (!taskPoint || taskPoint.completedAt || !deckComplete(deck, nextState.cards)) return null;
  const completed = { ...taskPoint, completedAt: now, updatedAt: now };
  nextState.taskPoints = replaceRecords(nextState.taskPoints, [completed]);
  changes.put.taskPoints = [completed];
  return completed;
}

function handleReviewCard(state, op, now) {
  const found = findCard(state, op.cardId);
  if (!found.ok) return fail(op, found.code, found.error);

  const rating = Number(op.rating);
  if (!grades.some(([grade]) => grade === rating)) {
    return fail(op, 'INVALID_RATING', '请选择 1–4 档 FSRS 评分');
  }
  if (found.card.suspended) {
    return fail(op, 'CARD_SUSPENDED', '卡片已暂停，无法复习');
  }

  // FSRS 日志一起写回卡片：复习历史是牌组完成判定和 Anki 往返的依据。
  const card = { ...reviewCard(found.card, rating, new Date(now)), updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.cards = replaceRecords(nextState.cards, [card]);
  const changes = emptyChanges();
  changes.put.cards = [card];

  const deck = asArray(state?.decks).find(item => item?.id === card.deckId) || null;
  const taskPoint = completeDeckTaskPoint(state, deck, nextState, changes, now);
  return succeed(op, {
    nextState,
    changes,
    result: { card, deck, taskPoint },
  });
}

/** 把导入载荷变成一条项目卡片记录；外部字段全部归一化，避免写入非法调度。 */
function importedCardRecord(raw, { projectId, deckId, now }) {
  const front = validateCardText(raw.front, '正面');
  if (!front.ok) return front;
  const back = validateCardText(raw.back, '背面');
  if (!back.ok) return back;
  if (raw.suspended !== undefined && typeof raw.suspended !== 'boolean') {
    return { ok: false, code: 'INVALID_IMPORT', error: '卡片暂停状态无效' };
  }
  let tags;
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags) || raw.tags.some(tag => typeof tag !== 'string')) {
      return { ok: false, code: 'INVALID_IMPORT', error: '卡片标签格式无效' };
    }
    tags = raw.tags.map(tag => tag.trim()).filter(Boolean).slice(0, MAX_CARD_TAGS);
  }
  let ankiKey;
  if (raw.ankiKey !== undefined) {
    if (typeof raw.ankiKey !== 'string') {
      return { ok: false, code: 'INVALID_IMPORT', error: 'Anki 卡片标识格式无效' };
    }
    ankiKey = raw.ankiKey.trim().slice(0, MAX_ANKI_KEY_LENGTH);
  }
  return {
    ok: true,
    card: {
      id: generateId(),
      projectId,
      deckId,
      front: front.text,
      back: back.text,
      suspended: raw.suspended === true,
      schedule: normalizeCardSchedule(raw.schedule, now),
      reviews: normalizeReviewLogs(raw.reviews),
      ...(ankiKey ? { ankiKey } : {}),
      ...(tags && tags.length ? { tags } : {}),
      createdAt: now,
      updatedAt: now,
    },
  };
}

/**
 * 为牌组任务点批量写入 AI 生成的卡片：每张卡片都必须写明依据，正反面与目标
 * 牌组里已有卡片重复时跳过，不会生成重复内容。
 */
function handleCreateManyCards(state, op, now) {
  const found = findTaskPoint(state, op.taskPointId);
  if (!found.ok) return fail(op, found.code, found.error);
  if (found.taskPoint.type !== 'deck') {
    return fail(op, 'INVALID_TASK_POINT_TYPE', '只有牌组任务点可以生成卡片');
  }
  const deck = deckOfTaskPoint(state.decks, found.taskPoint);
  if (!deck) return fail(op, 'DECK_NOT_FOUND', '找不到任务点对应的牌组');
  if (!Array.isArray(op.cards) || !op.cards.length) {
    return fail(op, 'INVALID_CARDS', '没有可新增的卡片');
  }
  if (op.cards.length > MAX_GENERATED_CARDS) {
    return fail(op, 'TOO_MANY_CARDS', '一次最多生成 ' + MAX_GENERATED_CARDS + ' 张卡片，请分批生成');
  }

  const signatures = new Set(asArray(state.cards)
    .filter(card => card?.deckId === deck.id)
    .map(projectCardSignature));
  const cards = [];
  let skipped = 0;
  for (const raw of op.cards) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return fail(op, 'INVALID_CARDS', '卡片内容无效');
    }
    const front = validateCardText(raw.front, '正面');
    if (!front.ok) return fail(op, front.code, front.error);
    const back = validateCardText(raw.back, '背面');
    if (!back.ok) return fail(op, back.code, back.error);
    const basis = validateCardBasis(raw.basis);
    if (!basis.ok) return fail(op, basis.code, basis.error);
    const signature = projectCardSignature({ front: front.text, back: back.text });
    if (signatures.has(signature)) {
      skipped += 1;
      continue;
    }
    signatures.add(signature);
    cards.push(newCardRecord({
      id: generateId(),
      projectId: found.taskPoint.projectId,
      deckId: deck.id,
      front: front.text,
      back: back.text,
      basis: basis.text,
      now,
    }));
  }

  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();
  // 全部重复时仍然成功：模型能从中看出这次没有新增卡片，界面也不会报错。
  if (!cards.length) {
    return succeed(op, {
      nextState,
      changes,
      result: { deck, taskPoint: found.taskPoint, cards, skipped },
    });
  }
  const updatedDeck = { ...deck, updatedAt: now };
  nextState.cards = [...nextState.cards, ...cards];
  nextState.decks = replaceRecords(nextState.decks, [updatedDeck]);
  changes.put.cards = cards;
  changes.put.decks = [updatedDeck];
  return succeed(op, {
    nextState,
    changes,
    result: { deck: updatedDeck, taskPoint: found.taskPoint, cards, skipped },
  });
}

function handleImportCards(state, op, now) {
  const found = findDeck(state, op.deckId);
  if (!found.ok) return fail(op, found.code, found.error);
  if (!Array.isArray(op.cards) || !op.cards.length) {
    return fail(op, 'INVALID_IMPORT', '没有可导入的卡片');
  }
  if (op.cards.length > MAX_IMPORTED_CARDS) {
    return fail(op, 'IMPORT_TOO_LARGE', '一次最多导入 ' + MAX_IMPORTED_CARDS + ' 张卡片');
  }

  const created = [];
  for (const raw of op.cards) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return fail(op, 'INVALID_IMPORT', '导入内容无效');
    }
    const record = importedCardRecord(raw, {
      projectId: found.deck.projectId,
      deckId: found.deckId,
      now,
    });
    if (!record.ok) return fail(op, record.code, record.error);
    created.push(record.card);
  }

  const deck = { ...found.deck, updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.cards = [...nextState.cards, ...created];
  nextState.decks = replaceRecords(nextState.decks, [deck]);
  const changes = emptyChanges();
  changes.put.cards = created;
  changes.put.decks = [deck];
  return succeed(op, {
    nextState,
    changes,
    result: { deck, cards: created },
  });
}

function handleDeleteCard(state, op) {
  const found = findCard(state, op.cardId);
  if (!found.ok) return fail(op, found.code, found.error);

  const nextState = collectionSnapshot(state);
  nextState.cards = nextState.cards.filter(item => item?.id !== found.cardId);
  const changes = emptyChanges();
  changes.remove.cards = [found.cardId];
  return succeed(op, {
    danger: true,
    nextState,
    changes,
    result: { card: found.card },
  });
}

// --- 测验 -----------------------------------------------------------------

function findQuizQuestion(quiz, rawQuestionId) {
  const questionId = textId(rawQuestionId);
  if (!questionId) return { ok: false, code: 'INVALID_QUESTION_ID', error: '缺少题目标识' };
  const questions = asArray(quiz?.questions);
  const index = questions.findIndex(item => item?.id === questionId);
  if (index === -1) return { ok: false, code: 'QUESTION_NOT_FOUND', error: '找不到指定的题目' };
  return { ok: true, questionId, index, question: questions[index] };
}

function handleCreateQuizQuestion(state, op, now) {
  const found = findQuiz(state, op.quizId);
  if (!found.ok) return fail(op, found.code, found.error);

  const checked = validateQuizQuestion(op.question);
  if (!checked.ok) return fail(op, checked.code, checked.error);

  const questions = asArray(found.quiz.questions);
  if (questions.length >= MAX_QUIZ_QUESTIONS) {
    return fail(op, 'QUIZ_FULL', '每个测验最多 ' + MAX_QUIZ_QUESTIONS + ' 道题');
  }
  const id = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : generateId();
  if (questions.some(item => item?.id === id)) {
    return fail(op, 'DUPLICATE_QUESTION_ID', '题目标识已存在');
  }

  const question = { id, ...checked.question, createdAt: now, updatedAt: now };
  const quiz = { ...found.quiz, questions: [...questions, question], updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.quizzes = replaceRecords(nextState.quizzes, [quiz]);
  const changes = emptyChanges();
  changes.put.quizzes = [quiz];
  return succeed(op, { nextState, changes, result: { quiz, question } });
}

/**
 * 为测验任务点批量写入 AI 生成的题目：每题都必须通过单题校验（题干、选项、
 * 正确答案与解析齐全），题干相同的题目会被跳过，测验总题目数不超过上限。
 */
function handleCreateManyQuizQuestions(state, op, now) {
  const found = findTaskPoint(state, op.taskPointId);
  if (!found.ok) return fail(op, found.code, found.error);
  if (found.taskPoint.type !== 'quiz') {
    return fail(op, 'INVALID_TASK_POINT_TYPE', '只有测验任务点可以生成题目');
  }
  const quiz = quizOfTaskPoint(state.quizzes, found.taskPoint);
  if (!quiz) return fail(op, 'QUIZ_NOT_FOUND', '找不到任务点对应的测验');
  if (!Array.isArray(op.questions) || !op.questions.length) {
    return fail(op, 'INVALID_QUESTIONS', '没有可新增的题目');
  }
  if (op.questions.length > MAX_GENERATED_QUESTIONS) {
    return fail(op, 'TOO_MANY_QUESTIONS', '一次最多生成 ' + MAX_GENERATED_QUESTIONS + ' 道题，请分批生成');
  }

  const questions = asArray(quiz.questions);
  const signatures = new Set(questions.map(quizQuestionSignature));
  const created = [];
  let skipped = 0;
  for (const raw of op.questions) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return fail(op, 'INVALID_QUESTIONS', '题目内容无效');
    }
    const checked = validateQuizQuestion(raw);
    if (!checked.ok) return fail(op, checked.code, checked.error);
    const signature = quizQuestionSignature(checked.question);
    if (signatures.has(signature)) {
      skipped += 1;
      continue;
    }
    signatures.add(signature);
    created.push({ id: generateId(), ...checked.question, createdAt: now, updatedAt: now });
  }
  if (questions.length + created.length > MAX_QUIZ_QUESTIONS) {
    return fail(op, 'QUIZ_FULL',
      '每个测验最多 ' + MAX_QUIZ_QUESTIONS + ' 道题，还能添加 '
        + Math.max(0, MAX_QUIZ_QUESTIONS - questions.length) + ' 道');
  }

  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();
  // 全部重复时仍然成功：模型能看出这次没有新增题目，界面也不会报错。
  if (!created.length) {
    return succeed(op, {
      nextState,
      changes,
      result: { quiz, taskPoint: found.taskPoint, questions: created, skipped },
    });
  }
  const updated = { ...quiz, questions: [...questions, ...created], updatedAt: now };
  nextState.quizzes = replaceRecords(nextState.quizzes, [updated]);
  changes.put.quizzes = [updated];
  return succeed(op, {
    nextState,
    changes,
    result: { quiz: updated, taskPoint: found.taskPoint, questions: created, skipped },
  });
}

function handleUpdateQuizQuestion(state, op, now) {
  const found = findQuiz(state, op.quizId);
  if (!found.ok) return fail(op, found.code, found.error);

  const target = findQuizQuestion(found.quiz, op.questionId);
  if (!target.ok) return fail(op, target.code, target.error);

  const checked = validateQuizQuestion(op.question);
  if (!checked.ok) return fail(op, checked.code, checked.error);

  // 按完整题目重建，避免改动题型后残留旧题型的 options。
  const question = {
    id: target.question.id,
    ...checked.question,
    createdAt: Number.isFinite(Number(target.question.createdAt)) ? Number(target.question.createdAt) : now,
    updatedAt: now,
  };
  const questions = asArray(found.quiz.questions)
    .map(item => (item?.id === target.questionId ? question : item));
  const quiz = { ...found.quiz, questions, updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.quizzes = replaceRecords(nextState.quizzes, [quiz]);
  const changes = emptyChanges();
  changes.put.quizzes = [quiz];
  return succeed(op, { nextState, changes, result: { quiz, question } });
}

function handleDeleteQuizQuestion(state, op, now) {
  const found = findQuiz(state, op.quizId);
  if (!found.ok) return fail(op, found.code, found.error);

  const target = findQuizQuestion(found.quiz, op.questionId);
  if (!target.ok) return fail(op, target.code, target.error);

  const questions = asArray(found.quiz.questions).filter(item => item?.id !== target.questionId);
  const quiz = { ...found.quiz, questions, updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.quizzes = replaceRecords(nextState.quizzes, [quiz]);
  const changes = emptyChanges();
  changes.put.quizzes = [quiz];
  return succeed(op, {
    danger: true,
    nextState,
    changes,
    result: { quiz, question: target.question },
  });
}

/**
 * 提交测验：每题必须已作答，判分后把成绩追加到测验记录。
 * 和牌组任务点一样，任务点在第一次提交后完成且不会回退。
 */
function handleSubmitQuiz(state, op, now) {
  const found = findQuiz(state, op.quizId);
  if (!found.ok) return fail(op, found.code, found.error);

  const questions = asArray(found.quiz.questions).filter(question =>
    question && typeof question === 'object' && typeof question.id === 'string');
  if (!questions.length) return fail(op, 'EMPTY_QUIZ', '测验还没有题目，先添加题目再提交');

  const answers = op.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return fail(op, 'INVALID_ANSWERS', '请提交每道题的答案');
  }
  const normalized = {};
  let unanswered = 0;
  for (const question of questions) {
    const selection = normalizeSelection(question, answers[question.id]);
    normalized[question.id] = selection;
    if (!selection.length) unanswered += 1;
  }
  if (unanswered) {
    return fail(op, 'INCOMPLETE_ANSWERS', '还有 ' + unanswered + ' 道题未作答');
  }

  const graded = gradeQuiz(found.quiz, normalized);
  const attemptCount = quizScoreSummary(found.quiz).attemptCount + 1;
  const submission = {
    id: generateId(),
    submittedAt: now,
    score: graded.score,
    total: graded.total,
    percent: graded.percent,
    answers: normalized,
  };
  const submissions = appendQuizSubmission(found.quiz.submissions, submission);
  const quiz = { ...found.quiz, submissions, attemptCount, updatedAt: now };
  const nextState = collectionSnapshot(state);
  nextState.quizzes = replaceRecords(nextState.quizzes, [quiz]);
  const changes = emptyChanges();
  changes.put.quizzes = [quiz];

  const taskPoint = quizTaskPoint(state, found.quiz);
  let completed = null;
  if (taskPoint && !taskPoint.completedAt) {
    completed = { ...taskPoint, completedAt: now, updatedAt: now };
    nextState.taskPoints = replaceRecords(nextState.taskPoints, [completed]);
    changes.put.taskPoints = [completed];
  }
  return succeed(op, {
    nextState,
    changes,
    result: { quiz, submission, grade: graded, taskPoint: completed || taskPoint },
  });
}

function findQuizSubmission(quiz, rawSubmissionId) {
  const submissions = quizSubmissions(quiz);
  if (rawSubmissionId === undefined || rawSubmissionId === null || rawSubmissionId === '') {
    return { ok: true, submission: submissions.length ? submissions[submissions.length - 1] : null };
  }
  const submissionId = textId(rawSubmissionId);
  if (!submissionId) return { ok: false, code: 'INVALID_SUBMISSION_ID', error: '缺少作答记录标识' };
  const submission = submissions.find(item => item?.id === submissionId) || null;
  if (!submission) return { ok: false, code: 'SUBMISSION_NOT_FOUND', error: '找不到指定的作答记录' };
  return { ok: true, submission };
}

/**
 * 把一次作答里的错题加入指定牌组：正面是题干，背面是正确答案与解析。
 * 同一批错题重复加入时按正反面去重，不会生成重复卡片。
 */
function handleQuizWrongToDeck(state, op, now) {
  const found = findQuiz(state, op.quizId);
  if (!found.ok) return fail(op, found.code, found.error);

  const deck = findDeck(state, op.deckId, found.quiz.projectId);
  if (!deck.ok) return fail(op, deck.code, deck.error);

  const foundSubmission = findQuizSubmission(found.quiz, op.submissionId);
  if (!foundSubmission.ok) return fail(op, foundSubmission.code, foundSubmission.error);
  const submission = foundSubmission.submission;
  if (!submission) return fail(op, 'NO_SUBMISSIONS', '这个测验还没有作答记录');

  const wrongCards = wrongAnswerCards(found.quiz, submission);
  if (!wrongCards.length) return fail(op, 'NO_WRONG_QUESTIONS', '这次作答没有错题');

  const signatures = new Set(asArray(state.cards)
    .filter(card => card?.deckId === deck.deckId)
    .map(projectCardSignature));
  const cards = [];
  let skipped = 0;
  for (const wrong of wrongCards) {
    const signature = projectCardSignature(wrong);
    if (signatures.has(signature)) {
      skipped += 1;
      continue;
    }
    const front = validateCardText(wrong.front, '正面');
    if (!front.ok) return fail(op, front.code, front.error);
    const back = validateCardText(wrong.back, '背面');
    if (!back.ok) return fail(op, back.code, back.error);
    signatures.add(signature);
    cards.push(newCardRecord({
      id: generateId(),
      projectId: found.quiz.projectId,
      deckId: deck.deckId,
      front: front.text,
      back: back.text,
      now,
    }));
  }

  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();
  if (!cards.length) {
    return succeed(op, {
      nextState,
      changes,
      result: { cards, skipped, deck: deck.deck, submission },
    });
  }
  const updatedDeck = { ...deck.deck, updatedAt: now };
  nextState.cards = [...nextState.cards, ...cards];
  nextState.decks = replaceRecords(nextState.decks, [updatedDeck]);
  changes.put.cards = cards;
  changes.put.decks = [updatedDeck];
  return succeed(op, {
    nextState,
    changes,
    result: { cards, skipped, deck: updatedDeck, submission },
  });
}

export function applyProjectOperation(state, op, options = {}) {
  if (!op || typeof op !== 'object' || typeof op.type !== 'string' || !op.type) {
    return fail(op, 'INVALID_OPERATION', '无效的项目操作');
  }
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  switch (op.type) {
    case 'project.create':
      return handleCreateProject(state, op, now);
    case 'project.rename':
      return handleRenameProject(state, op, now);
    case 'project.permission':
      return handlePermissionProject(state, op, now);
    case 'project.undo':
      return handleUndoProject(state, op, now);
    case 'project.delete':
      return handleDeleteProject(state, op);
    case 'source.create':
      return handleCreateSource(state, op, now, options);
    case 'source.progress':
      return handleProgressSource(state, op, now);
    case 'source.remove':
      return handleRemoveSource(state, op);
    case 'chapter.create':
      return handleCreateChapter(state, op, now);
    case 'chapter.update':
      return handleUpdateChapter(state, op, now);
    case 'chapter.move':
      return handleMoveChapter(state, op, now);
    case 'chapter.delete':
      return handleDeleteChapter(state, op, now);
    case 'taskPoint.create':
      return handleCreateTaskPoint(state, op, now);
    case 'taskPoint.update':
      return handleUpdateTaskPoint(state, op, now);
    case 'taskPoint.move':
      return handleMoveTaskPoint(state, op, now);
    case 'taskPoint.delete':
      return handleDeleteTaskPoint(state, op, now);
    case 'deck.rename':
      return handleRenameDeck(state, op, now);
    case 'deck.delete':
      return handleDeleteDeck(state, op, now);
    case 'card.create':
      return handleCreateCard(state, op, now);
    case 'card.createMany':
      return handleCreateManyCards(state, op, now);
    case 'card.import':
      return handleImportCards(state, op, now);
    case 'card.update':
      return handleUpdateCard(state, op, now);
    case 'card.suspend':
      return handleSuspendCard(state, op, now);
    case 'card.review':
      return handleReviewCard(state, op, now);
    case 'card.delete':
      return handleDeleteCard(state, op);
    case 'quiz.question.create':
      return handleCreateQuizQuestion(state, op, now);
    case 'quiz.createMany':
      return handleCreateManyQuizQuestions(state, op, now);
    case 'quiz.question.update':
      return handleUpdateQuizQuestion(state, op, now);
    case 'quiz.question.delete':
      return handleDeleteQuizQuestion(state, op, now);
    case 'quiz.submit':
      return handleSubmitQuiz(state, op, now);
    case 'quiz.wrongToDeck':
      return handleQuizWrongToDeck(state, op, now);
    default:
      return fail(op, 'UNKNOWN_OPERATION', '不支持的项目操作：' + op.type);
  }
}

export function createProjectExecutor(commit) {
  return async function run(state, op, options = {}) {
    const outcome = applyProjectOperation(state, op, options);
    if (!outcome.ok) {
      if (options.throwOnError !== false) throw new Error(outcome.error);
      return outcome;
    }
    // 逆操作必须在把 nextState 写回 state 之前计算：它需要每条记录执行前的版本。
    const undo = inverseProjectChanges(state, outcome.changes);
    if (typeof commit === 'function') await commit(outcome.changes);
    for (const name of PROJECT_COLLECTIONS) {
      state[name] = outcome.nextState[name];
    }
    return { ...outcome, undo };
  };
}
