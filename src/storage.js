/**
 * IndexedDB 存储用量与残留数据（DOM-free，可在 Node 里单测）。
 *
 * 项目删除由项目操作层一次事务级联完成；这里提供设置页需要的第二道保险：
 * 找出不属于任何现存项目、或父级已消失的记录，以及没有归属记录的文件。
 * 这里只描述“哪些数据可以清理”，真正写入仍走 `store.js` 的 `commitChanges`。
 */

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

/**
 * 找出可以清理的残留数据。返回按存储集合分组的 id 列表，以及清理后会释放的
 * 文件字节数（只统计能读出大小的文件记录）。
 */
export function storageOrphans(snapshot = {}) {
  const projectIds = new Set(idList(snapshot.projects));
  const chapterList = asArray(snapshot.chapters);
  const chapterById = new Map();
  for (const chapter of chapterList) {
    const id = recordId(chapter);
    if (id && !chapterById.has(id)) chapterById.set(id, chapter);
  }

  const chapterStatus = new Map();
  function isOrphanChapter(id, trail = new Set()) {
    if (!id) return true;
    if (chapterStatus.has(id)) return chapterStatus.get(id);
    const chapter = chapterById.get(id);
    if (!chapter || !projectIds.has(chapter.projectId)) {
      chapterStatus.set(id, true);
      return true;
    }
    const parentId = chapter.parentId ?? null;
    if (!parentId) {
      chapterStatus.set(id, false);
      return false;
    }
    if (trail.has(parentId)) {
      chapterStatus.set(id, true);
      return true;
    }
    const parentOrphan = isOrphanChapter(parentId, new Set(trail).add(id));
    chapterStatus.set(id, parentOrphan);
    return parentOrphan;
  }

  const chapters = chapterList.filter(chapter => isOrphanChapter(recordId(chapter)))
    .map(recordId).filter(Boolean);
  const orphanChapterIds = new Set(chapters);

  const taskPointList = asArray(snapshot.taskPoints);
  const taskPoints = taskPointList.filter(taskPoint => !projectIds.has(taskPoint?.projectId)
    || !chapterById.has(taskPoint?.chapterId)
    || orphanChapterIds.has(taskPoint?.chapterId))
    .map(recordId).filter(Boolean);
  const orphanTaskPointIds = new Set(taskPoints);
  const taskPointIds = new Set(idList(taskPointList));

  const deckList = asArray(snapshot.decks);
  const deckById = new Map();
  for (const deck of deckList) {
    const id = recordId(deck);
    if (id && !deckById.has(id)) deckById.set(id, deck);
  }
  const decks = deckList.filter(deck => !projectIds.has(deck?.projectId)
    || (deck?.taskPointId && (!taskPointIds.has(deck.taskPointId)
      || orphanTaskPointIds.has(deck.taskPointId))))
    .map(recordId).filter(Boolean);
  const orphanDeckIds = new Set(decks);

  const quizList = asArray(snapshot.quizzes);
  const quizzes = quizList.filter(quiz => !projectIds.has(quiz?.projectId)
    || (quiz?.taskPointId && (!taskPointIds.has(quiz.taskPointId)
      || orphanTaskPointIds.has(quiz.taskPointId))))
    .map(recordId).filter(Boolean);

  const cards = asArray(snapshot.cards).filter(card => !projectIds.has(card?.projectId)
    || !deckById.has(card?.deckId)
    || orphanDeckIds.has(card?.deckId))
    .map(recordId).filter(Boolean);

  const conversationList = asArray(snapshot.conversations);
  const conversationById = new Map();
  for (const conversation of conversationList) {
    const id = recordId(conversation);
    if (id && !conversationById.has(id)) conversationById.set(id, conversation);
  }
  const conversations = conversationList.filter(conversation => !projectIds.has(conversation?.projectId))
    .map(recordId).filter(Boolean);
  const orphanConversationIds = new Set(conversations);

  const messages = asArray(snapshot.messages).filter(message => !projectIds.has(message?.projectId)
    || !conversationById.has(message?.conversationId)
    || orphanConversationIds.has(message?.conversationId))
    .map(recordId).filter(Boolean);

  const sourceList = asArray(snapshot.sources);
  const sources = sourceList.filter(source => !projectIds.has(source?.projectId))
    .map(recordId).filter(Boolean);
  const orphanSourceIds = new Set(sources);
  const sourceIds = new Set(idList(sourceList));
  const resourceIds = new Set(idList(snapshot.resources));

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
    if (!owner) {
      files.push(key);
      bytes += byteSize(file);
      continue;
    }
    // 记录还在、但它所属的项目已删除：文件也一并清理。
    if (orphanSourceIds.has(owner)) {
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
 * 没有 `navigator.storage.estimate()` 结果时回退到已测量到的文件字节。
 */
export function storageSummary(snapshot = {}) {
  const orphans = storageOrphans(snapshot);
  const sourceIds = new Set(idList(snapshot.sources));
  const resourceIds = new Set(idList(snapshot.resources));
  const files = emptyBuckets();
  let measuredBytes = 0;
  for (const file of asArray(snapshot.files)) {
    const key = typeof file?.key === 'string' ? file.key : '';
    if (!key) continue;
    const size = byteSize(file);
    measuredBytes += size;
    const owner = fileOwner(key, sourceIds, resourceIds);
    if (!owner) addBucket(files.orphans, size);
    else if (key.startsWith(THUMB_PREFIX)) addBucket(files.covers, size);
    else if (sourceIds.has(key)) addBucket(files.sources, size);
    else addBucket(files.library, size);
  }

  const quizzes = asArray(snapshot.quizzes);
  const counts = {
    projects: asArray(snapshot.projects).length,
    chapters: asArray(snapshot.chapters).length,
    taskPoints: asArray(snapshot.taskPoints).length,
    sources: asArray(snapshot.sources).length,
    decks: asArray(snapshot.decks).length,
    cards: asArray(snapshot.cards).length,
    quizzes: quizzes.length,
    questions: quizzes.reduce((sum, quiz) => sum + asArray(quiz?.questions).length, 0),
    attempts: quizzes.reduce((sum, quiz) => sum + asArray(quiz?.submissions).length, 0),
    conversations: asArray(snapshot.conversations).length,
    messages: asArray(snapshot.messages).length,
    annotations: asArray(snapshot.annotations).length,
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
