const DATABASE_NAME = 'zhiyu';
const DATABASE_VERSION = 4;
const STORE_SCHEMA = {
  projects: {},
  chapters: { indexes: [['projectId', 'projectId', { unique: false }]] },
  taskPoints: { indexes: [['projectId', 'projectId', { unique: false }], ['chapterId', 'chapterId', { unique: false }]] },
  sources: { indexes: [['projectId', 'projectId', { unique: false }]] },
  decks: { indexes: [['projectId', 'projectId', { unique: false }], ['taskPointId', 'taskPointId', { unique: false }]] },
  cards: { indexes: [['projectId', 'projectId', { unique: false }], ['deckId', 'deckId', { unique: false }]] },
  quizzes: { indexes: [['projectId', 'projectId', { unique: false }], ['taskPointId', 'taskPointId', { unique: false }]] },
  conversations: { indexes: [['projectId', 'projectId', { unique: false }]] },
  messages: {
    indexes: [
      ['projectId', 'projectId', { unique: false }],
      ['conversationId', 'conversationId', { unique: false }],
    ],
  },
  resources: {},
  files: {},
  settings: {},
  annotations: { indexes: [['resourceId', 'resourceId', { unique: false }]] },
};

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
  request.onupgradeneeded = () => {
    const db = request.result;
    for (const [name, config] of Object.entries(STORE_SCHEMA)) {
      const store = db.objectStoreNames.contains(name)
        ? request.transaction.objectStore(name)
        : db.createObjectStore(name);
      for (const [indexName, keyPath, options] of config.indexes || []) {
        if (!store.indexNames.contains(indexName)) {
          store.createIndex(indexName, keyPath, options);
        }
      }
    }
  };
  request.onblocked = () => reject(new Error('请关闭其他知屿窗口后重试'));
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export async function transact(names, mode, operation) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(names, mode);
    const result = operation(Object.fromEntries(names.map(name => [name, transaction.objectStore(name)])));
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('本地保存已中止'));
    transaction.onerror = () => reject(transaction.error ?? new Error('无法读取或保存本地数据'));
  });
}

export const list = name => transact([name], 'readonly', stores => stores[name].getAll());
export const get = (name, id) => transact([name], 'readonly', stores => stores[name].get(id));
export const put = (name, id, value) => transact([name], 'readwrite', stores => stores[name].put(value, id));
export const remove = (name, id) => transact([name], 'readwrite', stores => stores[name].delete(id));

export function putCards(cards) {
  return transact(['cards'], 'readwrite', stores => {
    for (const card of cards) stores.cards.put(card, card.id);
  });
}

export function storeResource(resource, file) {
  return transact(['files', 'resources'], 'readwrite', stores => {
    stores.files.put(file, resource.id);
    stores.resources.put(resource, resource.id);
  });
}

export function storeCover(record, blob, storeName = 'resources') {
  const name = storeName === 'sources' ? 'sources' : 'resources';
  return transact(['files', name], 'readwrite', stores => {
    stores.files.put(blob, 'thumb:' + record.id);
    // Covers are generated asynchronously; merge into the latest stored record so
    // a slow cover job cannot roll back reading progress written in the meantime.
    // A record removed mid-generation must stay removed (and drop the orphan thumb).
    const request = stores[name].get(record.id);
    request.onsuccess = () => {
      const current = request.result;
      if (!current || typeof current !== 'object') {
        stores.files.delete('thumb:' + record.id);
        return;
      }
      current.thumb = record.thumb ?? true;
      current.thumbState = record.thumbState ?? 'ready';
      if (record.meta) current.meta = { ...(current.meta || {}), ...record.meta };
      stores[name].put(current, record.id);
    };
  });
}

export function patchRecord(record, patch, storeName = 'resources') {
  if (!record || typeof record.id !== 'string' || !record.id) {
    return Promise.reject(new Error('资料缺少 id'));
  }
  const name = storeName === 'sources' ? 'sources' : 'resources';
  return transact([name], 'readwrite', stores => {
    const request = stores[name].get(record.id);
    request.onsuccess = () => {
      const current = request.result;
      if (!current || typeof current !== 'object') return;
      stores[name].put({ ...current, ...patch }, record.id);
    };
  });
}

function deleteAnnotationsIn(stores, resourceId) {
  const request = stores.annotations.index('resourceId').openCursor(IDBKeyRange.only(resourceId));
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
}

export function removeResource(id) {
  return transact(['files', 'resources', 'annotations'], 'readwrite', stores => {
    stores.files.delete(id);
    stores.files.delete('thumb:' + id);
    stores.resources.delete(id);
    deleteAnnotationsIn(stores, id);
  });
}

// `transact` only exposes object stores. The index-based helpers below keep the
// index request (and cursor iteration) inside the same transaction.
export function listAnnotations(resourceId) {
  return transact(['annotations'], 'readonly', stores =>
    stores.annotations.index('resourceId').getAll(resourceId));
}

export function putAnnotation(record) {
  if (!record || typeof record.id !== 'string' || !record.id) {
    return Promise.reject(new Error('标注缺少 id'));
  }
  return put('annotations', record.id, record);
}

export function removeAnnotation(id) {
  return remove('annotations', id);
}

export function removeAnnotationsFor(resourceId) {
  if (typeof resourceId !== 'string' || !resourceId) return Promise.resolve();
  return transact(['annotations'], 'readwrite', stores => {
    deleteAnnotationsIn(stores, resourceId);
  });
}

export function commitChanges(changes) {
  const putEntries = Object.entries(changes?.put || {}).filter(([, items]) => Array.isArray(items) && items.length);
  const removeEntries = Object.entries(changes?.remove || {}).filter(([, ids]) => Array.isArray(ids) && ids.length);
  const fileEntries = (Array.isArray(changes?.files?.put) ? changes.files.put : [])
    .filter(entry => entry && typeof entry.key === 'string' && entry.key);
  const annotationOwners = Array.isArray(changes?.removeAnnotationsFor)
    ? changes.removeAnnotationsFor.filter(id => typeof id === 'string' && id)
    : [];
  const storeNames = [...new Set([
    ...putEntries.map(([name]) => name),
    ...removeEntries.map(([name]) => name),
    ...(annotationOwners.length ? ['annotations'] : []),
    ...(fileEntries.length ? ['files'] : []),
  ])];
  if (!storeNames.length) return Promise.resolve();
  return transact(storeNames, 'readwrite', stores => {
    for (const [name, items] of putEntries) {
      for (const item of items) {
        stores[name].put(item, item.id);
      }
    }
    for (const entry of fileEntries) {
      stores.files.put(entry.value, entry.key);
    }
    for (const [name, ids] of removeEntries) {
      for (const id of ids) stores[name].delete(id);
    }
    for (const ownerId of annotationOwners) {
      deleteAnnotationsIn(stores, ownerId);
    }
  });
}

// 设置页统计用：一次只读事务读出项目集合与文件大小，避免逐个 store 往返。
const STORAGE_STORES = [
  'projects', 'chapters', 'taskPoints', 'sources', 'decks', 'cards', 'quizzes',
  'conversations', 'messages', 'resources', 'annotations', 'files',
];

export function readStorageUsage() {
  return transact(STORAGE_STORES, 'readonly', stores => {
    const records = {};
    for (const name of STORAGE_STORES) {
      if (name === 'files') continue;
      const request = stores[name].getAll();
      // transact 在事务完成后才读取 result，这里先占位即可。
      request.onsuccess = () => { records[name] = Array.isArray(request.result) ? request.result : []; };
    }
    const files = [];
    const cursorRequest = stores.files.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      files.push({ key: String(cursor.key), size: Number(cursor.value?.size) || 0 });
      cursor.continue();
    };
    // records 与 files 在事务进行中被填入，事务完成后 transact 才读取这个对象。
    return { result: { records, files } };
  }).then(async ({ records, files }) => ({
    ...records,
    files,
    // 浏览器/Electron/Android WebView 可能没有 estimate，交给 storage.js 回退。
    estimate: await storageEstimate(),
  }));
}

async function storageEstimate() {
  try {
    return await navigator.storage?.estimate?.() || null;
  } catch {
    return null;
  }
}
