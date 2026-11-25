const DATABASE_NAME = 'zhiyu';
const DATABASE_VERSION = 2;
const STORE_NAMES = ['resources', 'files', 'cards', 'settings', 'annotations'];

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
  request.onupgradeneeded = () => {
    const db = request.result;
    for (const name of STORE_NAMES) {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    }
    const annotations = request.transaction.objectStore('annotations');
    if (!annotations.indexNames.contains('resourceId')) {
      annotations.createIndex('resourceId', 'resourceId', { unique: false });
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
