const DATABASE_NAME = 'zhiyu';
const DATABASE_VERSION = 3;
const STORE_SCHEMA = {
  projects: {},
  chapters: { indexes: [['projectId', 'projectId', { unique: false }]] },
  taskPoints: { indexes: [['projectId', 'projectId', { unique: false }], ['chapterId', 'chapterId', { unique: false }]] },
  sources: { indexes: [['projectId', 'projectId', { unique: false }]] },
  decks: { indexes: [['projectId', 'projectId', { unique: false }], ['taskPointId', 'taskPointId', { unique: false }]] },
  cards: { indexes: [['projectId', 'projectId', { unique: false }], ['deckId', 'deckId', { unique: false }]] },
  quizzes: { indexes: [['projectId', 'projectId', { unique: false }], ['taskPointId', 'taskPointId', { unique: false }]] },
  questions: { indexes: [['quizId', 'quizId', { unique: false }], ['projectId', 'projectId', { unique: false }]] },
  attempts: { indexes: [['quizId', 'quizId', { unique: false }], ['projectId', 'projectId', { unique: false }]] },
  conversations: { indexes: [['projectId', 'projectId', { unique: false }]] },
  messages: { indexes: [['conversationId', 'conversationId', { unique: false }], ['projectId', 'projectId', { unique: false }]] },
  operationLogs: { indexes: [['projectId', 'projectId', { unique: false }]] },
  resources: {},
  files: {},
  settings: {},
  annotations: { indexes: [['resourceId', 'resourceId', { unique: false }]] },
};

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
  request.onupgradeneeded = event => {
    const db = request.result;
    if (event.oldVersion > 0 && event.oldVersion < DATABASE_VERSION) {
      for (const name of [...db.objectStoreNames]) {
        db.deleteObjectStore(name);
      }
    }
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

export function storeCover(resource, blob) {
  return transact(['files', 'resources'], 'readwrite', stores => {
    stores.files.put(blob, 'thumb:' + resource.id);
    stores.resources.put(resource, resource.id);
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
  const annotationOwners = Array.isArray(changes?.removeAnnotationsFor)
    ? changes.removeAnnotationsFor.filter(id => typeof id === 'string' && id)
    : [];
  const storeNames = [...new Set([
    ...putEntries.map(([name]) => name),
    ...removeEntries.map(([name]) => name),
    ...(annotationOwners.length ? ['annotations'] : []),
  ])];
  if (!storeNames.length) return Promise.resolve();
  return transact(storeNames, 'readwrite', stores => {
    for (const [name, items] of putEntries) {
      for (const item of items) {
        if (item && typeof item === 'object' && 'key' in item && 'value' in item) {
          stores[name].put(item.value, item.key);
        } else {
          stores[name].put(item, item.id);
        }
      }
    }
    for (const [name, ids] of removeEntries) {
      for (const id of ids) stores[name].delete(id);
    }
    for (const ownerId of annotationOwners) {
      deleteAnnotationsIn(stores, ownerId);
    }
  });
}
