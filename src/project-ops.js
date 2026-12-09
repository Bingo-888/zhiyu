export const PERMISSION_MODES = ['confirm', 'review', 'trust'];
export const MAX_PROJECT_TITLE_LENGTH = 120;
export const PROJECT_TABS = ['home', 'outline', 'more'];
export const PROJECT_MORE_SECTIONS = ['sources', 'cards', 'quizzes'];

export const PROJECT_COLLECTIONS = [
  'projects',
  'chapters',
  'taskPoints',
  'sources',
  'decks',
  'cards',
  'quizzes',
  'questions',
  'attempts',
  'conversations',
  'messages',
  'operationLogs',
];

export const OPERATION_SPECS = {
  'project.create': { danger: false, label: '创建项目' },
  'project.rename': { danger: false, label: '重命名项目' },
  'project.delete': { danger: true, label: '删除项目' },
  'project.restore': { danger: false, label: '恢复项目' },
};

function generateId(prefix = 'proj') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function idArray(value) {
  return Array.isArray(value)
    ? value.filter(item => typeof item === 'string' && item)
    : [];
}

export function isValidPermissionMode(mode) {
  return PERMISSION_MODES.includes(mode);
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

export function normalizeProject(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId();
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '未命名项目';
  const createdAt = Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0
    ? Number(raw.createdAt) : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) >= createdAt
    ? Number(raw.updatedAt) : createdAt;
  const permissionMode = isValidPermissionMode(raw.permissionMode) ? raw.permissionMode : 'confirm';
  return {
    id,
    title,
    createdAt,
    updatedAt,
    permissionMode,
    chapterIds: idArray(raw.chapterIds),
    sourceIds: idArray(raw.sourceIds),
    conversationIds: idArray(raw.conversationIds),
  };
}

export function operationSpec(type) {
  return OPERATION_SPECS[type] || null;
}

export function isDangerousOperation(op) {
  if (!op || typeof op !== 'object') return false;
  return Boolean(OPERATION_SPECS[op.type]?.danger);
}

export function formatActivityTime(timestamp, now = Date.now()) {
  const ts = Number(timestamp) || 0;
  if (ts <= 0) return '刚刚';
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前';
  const days = Math.floor(diff / 86_400_000);
  if (days === 1) return '昨天';
  if (days < 7) return days + ' 天前';
  const date = new Date(ts);
  const currentYear = new Date(now).getFullYear();
  if (date.getFullYear() === currentYear) {
    return (date.getMonth() + 1) + '月' + date.getDate() + '日';
  }
  return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日';
}

export function projectSummary(project, state = {}, now = Date.now()) {
  const projectId = project?.id;
  const chapters = (Array.isArray(state.chapters) ? state.chapters : []).filter(item => item?.projectId === projectId);
  const taskPoints = (Array.isArray(state.taskPoints) ? state.taskPoints : []).filter(item => item?.projectId === projectId);
  const sources = (Array.isArray(state.sources) ? state.sources : []).filter(item => item?.projectId === projectId);
  const decks = (Array.isArray(state.decks) ? state.decks : []).filter(item => item?.projectId === projectId);
  const cards = (Array.isArray(state.cards) ? state.cards : []).filter(item => item?.projectId === projectId);
  const quizzes = (Array.isArray(state.quizzes) ? state.quizzes : []).filter(item => item?.projectId === projectId);
  const conversations = (Array.isArray(state.conversations) ? state.conversations : []).filter(item => item?.projectId === projectId);

  const totalTasks = taskPoints.length;
  const completedTasks = taskPoints.filter(item => Boolean(item?.completedAt)).length;
  const percent = totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0;

  let lastActivityAt = Math.max(Number(project?.updatedAt) || 0, Number(project?.createdAt) || 0);
  for (const list of [chapters, taskPoints, sources, decks, quizzes, conversations]) {
    for (const item of list) {
      lastActivityAt = Math.max(
        lastActivityAt,
        Number(item?.updatedAt) || 0,
        Number(item?.completedAt) || 0,
        Number(item?.createdAt) || 0,
      );
    }
  }

  return {
    totalTasks,
    completedTasks,
    percent,
    chapterCount: chapters.length || idArray(project?.chapterIds).length,
    sourceCount: sources.length || idArray(project?.sourceIds).length,
    deckCount: decks.length,
    cardCount: cards.length,
    quizCount: quizzes.length,
    conversationCount: conversations.length || idArray(project?.conversationIds).length,
    lastActivityAt,
    lastActivityLabel: formatActivityTime(lastActivityAt, now),
  };
}

export function sortProjects(projects, state = {}, now = Date.now()) {
  return [...(Array.isArray(projects) ? projects : [])].sort((a, b) => {
    const sa = projectSummary(a, state, now);
    const sb = projectSummary(b, state, now);
    if (sb.lastActivityAt !== sa.lastActivityAt) return sb.lastActivityAt - sa.lastActivityAt;
    if ((Number(b.createdAt) || 0) !== (Number(a.createdAt) || 0)) {
      return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
    }
    return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN');
  });
}

function emptyChanges() {
  return { put: {}, remove: {}, removeAnnotationsFor: [] };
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
    result: { ok: false, code, error },
    nextState: null,
    changes: emptyChanges(),
    inverse: null,
    code,
    error,
  };
}

function handleCreateProject(state, op, now) {
  const checked = validateProjectTitle(op.title);
  if (!checked.ok) return fail(op, checked.code, checked.error);
  const mode = op.permissionMode === undefined ? 'confirm' : op.permissionMode;
  if (!isValidPermissionMode(mode)) {
    return fail(op, 'INVALID_PERMISSION_MODE', '无效的权限模式');
  }
  const id = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : generateId();
  const projects = Array.isArray(state?.projects) ? state.projects : [];
  if (projects.some(item => item?.id === id)) {
    return fail(op, 'DUPLICATE_PROJECT_ID', '项目标识已存在');
  }
  const project = {
    id,
    title: checked.title,
    createdAt: now,
    updatedAt: now,
    permissionMode: mode,
    chapterIds: [],
    sourceIds: [],
    conversationIds: [],
  };
  const nextState = collectionSnapshot(state);
  nextState.projects = [...nextState.projects, project];
  const changes = emptyChanges();
  changes.put.projects = [project];
  return {
    ok: true,
    op,
    danger: false,
    project,
    result: { ok: true, type: op.type, projectId: project.id, title: project.title },
    nextState,
    changes,
    inverse: { type: 'project.delete', projectId: project.id },
    error: null,
    code: null,
  };
}

function handleRenameProject(state, op, now) {
  const projectId = typeof op.projectId === 'string' ? op.projectId.trim() : '';
  if (!projectId) return fail(op, 'INVALID_PROJECT_ID', '缺少项目标识');
  const projects = Array.isArray(state?.projects) ? state.projects : [];
  const index = projects.findIndex(item => item?.id === projectId);
  if (index === -1) return fail(op, 'PROJECT_NOT_FOUND', '找不到指定的项目');

  const checked = validateProjectTitle(op.title);
  if (!checked.ok) return fail(op, checked.code, checked.error);

  const current = projects[index];
  const previousTitle = current.title;
  const updated = {
    ...current,
    title: checked.title,
    updatedAt: Math.max(now, Number(current.updatedAt) || 0),
  };
  const nextState = collectionSnapshot(state);
  nextState.projects[index] = updated;
  const changes = emptyChanges();
  changes.put.projects = [updated];
  return {
    ok: true,
    op,
    danger: false,
    project: updated,
    result: { ok: true, type: op.type, projectId: updated.id, title: updated.title, previousTitle },
    nextState,
    changes,
    inverse: { type: 'project.rename', projectId: updated.id, title: previousTitle },
    error: null,
    code: null,
  };
}

function handleDeleteProject(state, op) {
  const projectId = typeof op.projectId === 'string' ? op.projectId.trim() : '';
  if (!projectId) return fail(op, 'INVALID_PROJECT_ID', '缺少项目标识');
  const projects = Array.isArray(state?.projects) ? state.projects : [];
  const target = projects.find(item => item?.id === projectId);
  if (!target) return fail(op, 'PROJECT_NOT_FOUND', '找不到指定的项目');

  const nextState = collectionSnapshot(state);
  const changes = emptyChanges();
  const snapshot = { projects: [target] };

  nextState.projects = nextState.projects.filter(item => item?.id !== projectId);
  changes.remove.projects = [projectId];

  for (const name of PROJECT_COLLECTIONS) {
    if (name === 'projects') continue;
    const removed = nextState[name].filter(item => item?.projectId === projectId);
    if (removed.length) {
      snapshot[name] = removed;
      changes.remove[name] = removed.map(item => item.id).filter(Boolean);
      nextState[name] = nextState[name].filter(item => item?.projectId !== projectId);
    }
  }

  const deletedSources = snapshot.sources || [];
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

  return {
    ok: true,
    op,
    danger: true,
    project: target,
    result: { ok: true, type: op.type, projectId: target.id, title: target.title },
    nextState,
    changes,
    inverse: { type: 'project.restore', snapshot },
    error: null,
    code: null,
  };
}

function handleRestoreProject(state, op) {
  const snapshot = op.snapshot;
  const project = snapshot?.projects?.[0];
  if (!project?.id) return fail(op, 'INVALID_SNAPSHOT', '缺少可恢复的项目快照');
  const nextState = collectionSnapshot(state);
  if (nextState.projects.some(item => item?.id === project.id)) {
    return fail(op, 'DUPLICATE_PROJECT_ID', '项目已存在，无法恢复');
  }
  const changes = emptyChanges();
  for (const name of PROJECT_COLLECTIONS) {
    const records = Array.isArray(snapshot[name]) ? snapshot[name] : [];
    if (!records.length) continue;
    nextState[name] = [...nextState[name], ...records];
    changes.put[name] = [...records];
  }
  return {
    ok: true,
    op,
    danger: false,
    project,
    result: { ok: true, type: op.type, projectId: project.id, title: project.title },
    nextState,
    changes,
    inverse: { type: 'project.delete', projectId: project.id },
    error: null,
    code: null,
  };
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
    case 'project.delete':
      return handleDeleteProject(state, op);
    case 'project.restore':
      return handleRestoreProject(state, op);
    default:
      return fail(op, 'UNKNOWN_OPERATION', '不支持的项目操作：' + op.type);
  }
}

function mergeChanges(target, addition) {
  for (const [storeName, items] of Object.entries(addition.put || {})) {
    if (!items?.length) continue;
    const map = new Map((target.put[storeName] || []).map(item => [item.id ?? item.key, item]));
    const removeSet = new Set(target.remove[storeName] || []);
    for (const item of items) {
      const id = item.id ?? item.key;
      removeSet.delete(id);
      map.set(id, item);
    }
    target.put[storeName] = [...map.values()];
    if (removeSet.size) target.remove[storeName] = [...removeSet];
    else delete target.remove[storeName];
  }
  for (const [storeName, ids] of Object.entries(addition.remove || {})) {
    if (!ids?.length) continue;
    const putMap = new Map((target.put[storeName] || []).map(item => [item.id ?? item.key, item]));
    const removeSet = new Set(target.remove[storeName] || []);
    for (const id of ids) {
      putMap.delete(id);
      removeSet.add(id);
    }
    if (putMap.size) target.put[storeName] = [...putMap.values()];
    else delete target.put[storeName];
    target.remove[storeName] = [...removeSet];
  }
  if (addition.removeAnnotationsFor?.length) {
    target.removeAnnotationsFor = [...new Set([...target.removeAnnotationsFor, ...addition.removeAnnotationsFor])];
  }
}

export function applyProjectOperations(state, ops, options = {}) {
  const list = Array.isArray(ops) ? ops : [];
  let current = collectionSnapshot(state);
  const results = [];
  const inverse = [];
  const changes = emptyChanges();
  for (const op of list) {
    const outcome = applyProjectOperation(current, op, options);
    results.push(outcome.result);
    if (!outcome.ok) {
      return {
        ok: false,
        results,
        nextState: null,
        changes: emptyChanges(),
        inverse: [],
        error: outcome.error,
        code: outcome.code,
      };
    }
    current = outcome.nextState;
    mergeChanges(changes, outcome.changes);
    if (outcome.inverse) inverse.unshift(outcome.inverse);
  }
  return {
    ok: true,
    results,
    nextState: current,
    changes,
    inverse,
    error: null,
    code: null,
  };
}

export function createProjectExecutor(commit) {
  async function runOne(state, op, options = {}) {
    const outcome = applyProjectOperation(state, op, options);
    if (!outcome.ok) {
      if (options.throwOnError !== false) throw new Error(outcome.error);
      return outcome;
    }
    if (typeof commit === 'function') await commit(outcome.changes);
    for (const name of PROJECT_COLLECTIONS) {
      state[name] = outcome.nextState[name];
    }
    return outcome;
  }

  async function runBatch(state, ops, options = {}) {
    const outcome = applyProjectOperations(state, ops, options);
    if (!outcome.ok) {
      if (options.throwOnError !== false) throw new Error(outcome.error);
      return outcome;
    }
    if (typeof commit === 'function') await commit(outcome.changes);
    for (const name of PROJECT_COLLECTIONS) {
      state[name] = outcome.nextState[name];
    }
    return outcome;
  }

  return { runOne, runBatch };
}
