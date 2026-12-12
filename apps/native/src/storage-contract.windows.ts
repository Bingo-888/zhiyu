import type { SqlDatabase } from '@zhiyu/storage';
import { storageContract } from '../../../packages/storage/tests/contract';

function equal(actual: unknown, expected: unknown, message?: string) {
  if (actual !== expected) throw new Error(message ?? `预期 ${expected}，实际 ${actual}`);
}

function canonical(value: unknown) {
  return JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
}

export async function runStorageContract(open: (id: number) => Promise<SqlDatabase>) {
  const cases: Array<() => Promise<void>> = [];
  let id = 0;
  storageContract((_, run) => cases.push(run), {
    equal,
    ok: (value, message) => equal(Boolean(value), true, message),
    deepEqual: (actual, expected) => equal(canonical(actual), canonical(expected)),
    async rejects(action, pattern) {
      try {
        await action();
      } catch (error) {
        if (pattern && !pattern.test(String(error))) throw error;
        return;
      }
      throw new Error('预期操作失败');
    },
  }, async () => {
    const current = ++id;
    const reopen = () => open(current);
    const db = await reopen();
    return { db, reopen, cleanup: async () => { await db.close?.(); } };
  });
  for (const run of cases) await run();
}
