/**
 * IndexedDB 存储用量与残留数据（DOM-free，可在 Node 里单测）。
 *
 * 项目删除由项目操作层一次事务级联完成；这里提供设置页需要的第二道保险：
 * 只找出项目记录已不存在的数据，以及没有归属记录的文件与标注。项目内
 * 仍在使用的记录（即使父级缺失）不在这里清理，避免误删用户可见的内容。
 * 这里只描述“哪些数据可以清理”，真正写入仍走 `store.js` 的 `commitChanges`。
 */

import { quizScoreSummary } from './quizzes.js';

const ORPHAN_COLLECTIONS = [
  'sources', 'chapters', 'taskPoints', 'decks', 'cards', 'quizzes',
  'conversations', 'messages', 'annotations', 'files',
];
const THUMB_PREFIX = 'thumb:';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function recordId(record) {
  return typeof record?.id === 'string' && record.id ? record.id : '';
}

function idList(records) {
  return asArray(records).map(recordId).filter(Boolean);
}

function byteSize(file) {
  const size = Number(file?.size);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

function addBucket(bucket, bytes) {
  bucket.count += 1;
  bucket.bytes += bytes;
}

function emptyBuckets() {
  return {
    sources: { count: 0, bytes: 0 },
    covers: { count: 0, bytes: 0 },
    library: { count: 0, bytes: 0 },
    orphans: { count: 0, bytes: 0 },
  };
}

function fileOwner(key, sourceIds, resourceIds) {
  if (key.startsWith(THUMB_PREFIX)) {
    const owner = key.slice(THUMB_PREFIX.length);
    return sourceIds.has(owner) || resourceIds.has(owner) ? owner : '';
  }
  return sourceIds.has(key) || resourceIds.has(key) ? key : '';
}

function recordsOfDeletedProjects(snapshot, name, projectIds) {
  return asArray(snapshot[name])
    .filter(record => !projectIds.has(record?.projectId))
    .map(recordId).filter(Boolean);
}

/**
 * 找出可以清理的残留数据：只处理项目已不存在的记录，以及失去归属的文件和
 * 标注。返回按存储集合分组的 id 列表，以及清理后会释放的文件字节数
 * （只统计能读出大小的文件记录）。
 */
export function storageOrphans(snapshot = {}) {
  const projectIds = new Set(idList(snapshot.projects));
  const sourceList = asArray(snapshot.sources);
  const sources = recordsOfDeletedProjects(snapshot, 'sources', projectIds);
  const orphanSourceIds = new Set(sources);
  const sourceIds = new Set(idList(sourceList));
  const resourceIds = new Set(idList(snapshot.resources));

  const chapters = recordsOfDeletedProjects(snapshot, 'chapters', projectIds);
  const taskPoints = recordsOfDeletedProjects(snapshot, 'taskPoints', projectIds);
  const decks = recordsOfDeletedProjects(snapshot, 'decks', projectIds);
  const cards = recordsOfDeletedProjects(snapshot, 'cards', projectIds);
  const quizzes = recordsOfDeletedProjects(snapshot, 'quizzes', projectIds);
  const conversations = recordsOfDeletedProjects(snapshot, 'conversations', projectIds);
  const messages = recordsOfDeletedProjects(snapshot, 'messages', projectIds);

  const annotations = asArray(snapshot.annotations).filter(annotation => {
    const owner = typeof annotation?.resourceId === 'string' ? annotation.resourceId : '';
    if (!owner) return true;
    if (resourceIds.has(owner)) return false;
    return !sourceIds.has(owner) || orphanSourceIds.has(owner);
  }).map(recordId).filter(Boolean);

  const files = [];
  let bytes = 0;
  for (const file of asArray(snapshot.files)) {
    const key = typeof file?.key === 'string' ? file.key : '';
    if (!key) continue;
    const owner = fileOwner(key, sourceIds, resourceIds);
    // 没有归属记录，或归属的资料属于已删除项目：文件一并清理。
    if (!owner || orphanSourceIds.has(owner)) {
      files.push(key);
      bytes += byteSize(file);
    }
  }

  const counts = {
    sources: sources.length,
    chapters: chapters.length,
    taskPoints: taskPoints.length,
    decks: decks.length,
    cards: cards.length,
    quizzes: quizzes.length,
    conversations: conversations.length,
    messages: messages.length,
    annotations: annotations.length,
    files: files.length,
  };
  return {
    sources,
    chapters,
    taskPoints,
    decks,
    cards,
    quizzes,
    conversations,
    messages,
    annotations,
    files,
    counts,
    total: Object.values(counts).reduce((sum, value) => sum + value, 0),
    bytes,
  };
}

/**
 * 设置页展示的存储用量：估算用量/配额、文件分类和各类记录数量。
 * 记录与文件只统计仍属于现存项目的部分；残留数据单独报告，避免“已用空间”
 * 与可清理数量互相矛盾。没有 `navigator.storage.estimate()` 时回退到已测量字节。
 */
export function storageSummary(snapshot = {}) {
  const orphans = storageOrphans(snapshot);
  const projectIds = new Set(idList(snapshot.projects));
  const liveSources = asArray(snapshot.sources)
    .filter(source => projectIds.has(source?.projectId));
  const liveSourceIds = new Set(idList(liveSources));
  const resourceIds = new Set(idList(snapshot.resources));
  const files = emptyBuckets();
  let measuredBytes = 0;
  for (const file of asArray(snapshot.files)) {
    const key = typeof file?.key === 'string' ? file.key : '';
    if (!key) continue;
    const size = byteSize(file);
    measuredBytes += size;
    const owner = fileOwner(key, liveSourceIds, resourceIds);
    if (!owner) addBucket(files.orphans, size);
    else if (key.startsWith(THUMB_PREFIX)) addBucket(files.covers, size);
    else if (liveSourceIds.has(key)) addBucket(files.sources, size);
    else addBucket(files.library, size);
  }

  const live = name => asArray(snapshot[name])
    .filter(record => projectIds.has(record?.projectId));
  const quizzes = live('quizzes');
  const counts = {
    projects: asArray(snapshot.projects).length,
    chapters: live('chapters').length,
    taskPoints: live('taskPoints').length,
    sources: liveSources.length,
    decks: live('decks').length,
    cards: live('cards').length,
    quizzes: quizzes.length,
    questions: quizzes.reduce((sum, quiz) => sum + asArray(quiz?.questions).length, 0),
    attempts: quizzes.reduce((sum, quiz) => sum + quizScoreSummary(quiz).attemptCount, 0),
    conversations: live('conversations').length,
    messages: live('messages').length,
    annotations: asArray(snapshot.annotations).length - orphans.annotations.length,
    resources: asArray(snapshot.resources).length,
  };

  const usage = Number(snapshot.estimate?.usage);
  const quota = Number(snapshot.estimate?.quota);
  return {
    usageBytes: Number.isFinite(usage) ? usage : measuredBytes,
    quotaBytes: Number.isFinite(quota) ? quota : 0,
    measuredBytes,
    counts,
    files,
    orphans,
  };
}

/** 把残留报告转换成 `commitChanges` 能直接执行的删除清单。 */
export function cleanupChanges(orphans) {
  const remove = {};
  for (const name of ORPHAN_COLLECTIONS) {
    const ids = asArray(orphans?.[name]).filter(id => typeof id === 'string' && id);
    if (ids.length) remove[name] = ids;
  }
  const sources = asArray(orphans?.sources).filter(id => typeof id === 'string' && id);
  return { remove, removeAnnotationsFor: sources };
}
