export const MAX_PROJECT_TITLE_LENGTH = 120;
export const MAX_SOURCE_TITLE_LENGTH = 240;
export const SOURCE_KINDS = Object.freeze(['video', 'pdf', 'book']);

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
  'source.create': { danger: false, label: '导入资料' },
  'source.progress': { danger: false, label: '更新资料进度' },
  'source.remove': { danger: true, label: '移除资料' },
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
  return Boolean(OPERATION_SPECS[op.type]?.danger);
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

function findSource(state, rawSourceId, rawProjectId) {
  const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : '';
  if (!sourceId) return { ok: false, code: 'INVALID_SOURCE_ID', error: '缺少资料标识' };
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  const index = sources.findIndex(item => item?.id === sourceId);
  if (index === -1) return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到指定的资料' };
  const projectId = typeof rawProjectId === 'string' ? rawProjectId.trim() : '';
  if (projectId && sources[index].projectId !== projectId) {
    return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到指定的资料' };
  }
  return { ok: true, sourceId, index, source: sources[index] };
}

export function sourceReferences(state, rawSourceId) {
  const sourceId = typeof rawSourceId === 'string' ? rawSourceId.trim() : '';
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
  if ('lastOpened' in input) {
    const lastOpened = Number(input.lastOpened);
    if (!Number.isFinite(lastOpened)) return fail(op, 'INVALID_CHANGES', '阅读时间无效');
    updated.lastOpened = lastOpened;
    touched = true;
  }
  if (!touched) return fail(op, 'INVALID_CHANGES', '没有可更新的资料进度');

  if (!('lastOpened' in input)) updated.lastOpened = now;
  updated.updatedAt = now;

  const nextState = collectionSnapshot(state);
  nextState.sources[found.index] = updated;
  const changes = emptyChanges();
  changes.put.sources = [updated];
  return succeed(op, { nextState, changes, result: { source: updated } });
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
    case 'source.create':
      return handleCreateSource(state, op, now, options);
    case 'source.progress':
      return handleProgressSource(state, op, now);
    case 'source.remove':
      return handleRemoveSource(state, op);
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
