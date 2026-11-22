const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('zhiyu', 1);
  request.onupgradeneeded = () => {
    for (const name of ['resources', 'files', 'cards', 'settings']) {
      request.result.createObjectStore(name);
    }
  };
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

export function removeResource(id) {
  return transact(['files', 'resources'], 'readwrite', stores => {
    stores.files.delete(id);
    stores.resources.delete(id);
  });
}
