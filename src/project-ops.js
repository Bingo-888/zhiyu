export const MAX_PROJECT_TITLE_LENGTH = 120;

export const PROJECT_COLLECTIONS = [
  'projects',
  'chapters',
  'taskPoints',
  'sources',
  'decks',
  'cards',
  'quizzes',
];

export const OPERATION_SPECS = {
  'project.create': { danger: false, label: '创建项目' },
  'project.rename': { danger: false, label: '重命名项目' },
  'project.delete': { danger: true, label: '删除项目' },
};

function generateId(prefix = 'proj') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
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
  return {
    id,
    title,
    createdAt,
    updatedAt,
  };
}

export function isDangerousOperation(op) {
  if (!op || typeof op !== 'object') return false;
  return Boolean(OPERATION_SPECS[op.type]?.danger);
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
    code,
    error,
  };
}

function succeed(op, { danger = false, project, result, nextState, changes }) {
  return {
    ok: true,
    op,
    danger,
    project,
    result: { ok: true, type: op.type, ...result },
    nextState,
    changes,
    error: null,
    code: null,
  };
}

function findProject(state, rawProjectId) {
  const projectId = typeof rawProjectId === 'string' ? rawProjectId.trim() : '';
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
    createdAt: now,
    updatedAt: now,
  };
  const nextState = collectionSnapshot(state);
  nextState.projects = [...nextState.projects, project];
  const changes = emptyChanges();
  changes.put.projects = [project];
  return succeed(op, {
    project,
    result: { projectId: project.id, title: project.title },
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
    result: { projectId: updated.id, title: updated.title, previousTitle: found.project.title },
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
    result: { projectId: found.project.id, title: found.project.title },
    nextState,
    changes,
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
    case 'project.delete':
      return handleDeleteProject(state, op);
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
    if (typeof commit === 'function') await commit(outcome.changes);
    for (const name of PROJECT_COLLECTIONS) {
      state[name] = outcome.nextState[name];
    }
    return outcome;
  };
}
