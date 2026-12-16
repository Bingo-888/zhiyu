import {
  mergeReaderPreferenceEdits,
  type ReaderPreferenceEditPatch,
  type ReaderPreferencesStore,
} from '@zhiyu/storage';

export type ReaderSettingsSaveResult =
  | { ok: true; store: ReaderPreferencesStore | null; error: '' }
  | { ok: false; store: null; error: string };

export type ReaderSettingsSaveSnapshot = {
  status: 'idle' | 'pending' | 'saving' | 'saved' | 'error';
  pendingCount: number;
  error: string;
};

type SaveBatch = (
  edits: readonly ReaderPreferenceEditPatch[],
) => Promise<ReaderPreferencesStore | null>;

function messageOf(cause: unknown): string {
  return cause instanceof Error && cause.message.trim()
    ? cause.message.trim()
    : '保存阅读偏好失败';
}

/**
 * Serializes reading-preference writes outside a React component. An unmounted
 * settings page can therefore finish a debounced edit, retain a failed batch,
 * and hand that exact failure back when the page is opened again.
 */
export function createReaderSettingsSaveQueue(saveBatch: SaveBatch) {
  let pending: ReaderPreferenceEditPatch[] = [];
  let active: Promise<ReaderSettingsSaveResult> | null = null;
  let waiters: Array<(result: ReaderSettingsSaveResult) => void> = [];
  let lastStore: ReaderPreferencesStore | null = null;
  let status: ReaderSettingsSaveSnapshot['status'] = 'idle';
  let error = '';

  function resultOf(ok: boolean, message = ''): ReaderSettingsSaveResult {
    return ok
      ? { ok: true, store: lastStore, error: '' }
      : { ok: false, store: null, error: message };
  }

  function finish(result: ReaderSettingsSaveResult) {
    active = null;
    const current = waiters.splice(0);
    for (const resolve of current) resolve(result);
  }

  function start() {
    if (active || pending.length === 0) return;
    const run = (async (): Promise<ReaderSettingsSaveResult> => {
      let result = resultOf(true);
      while (pending.length > 0) {
        const batch = pending;
        pending = [];
        status = 'saving';
        error = '';
        try {
          const saved = await saveBatch(batch);
          if (saved) lastStore = saved;
          status = pending.length > 0 ? 'pending' : 'saved';
          result = resultOf(true);
        } catch (cause) {
          pending = mergeReaderPreferenceEdits(batch, pending);
          error = messageOf(cause);
          status = 'error';
          result = resultOf(false, error);
          break;
        }
      }
      return result;
    })();
    active = run.then(
      (result) => {
        finish(result);
        return result;
      },
      (cause) => {
        // saveBatch should reject rather than throw outside the awaited call,
        // but keep an unexpected implementation failure recoverable too.
        error = messageOf(cause);
        status = 'error';
        const result = resultOf(false, error);
        finish(result);
        return result;
      },
    );
  }

  const queue = {
    enqueue(edits: readonly ReaderPreferenceEditPatch[]): Promise<ReaderSettingsSaveResult> {
      if (edits.length === 0 && pending.length === 0 && !active) {
        return Promise.resolve(resultOf(true));
      }
      pending = mergeReaderPreferenceEdits(pending, edits);
      if (!active) {
        status = 'pending';
        error = '';
      }
      const completed = new Promise<ReaderSettingsSaveResult>((resolve) => {
        waiters.push(resolve);
      });
      start();
      return completed;
    },
    retry(): Promise<ReaderSettingsSaveResult> {
      return queue.enqueue([]);
    },
    settled(): Promise<void> {
      return active ? active.then(() => undefined) : Promise.resolve();
    },
    snapshot(): ReaderSettingsSaveSnapshot {
      return { status, pendingCount: pending.length, error };
    },
    discardPending(): boolean {
      if (active) return false;
      pending = [];
      error = '';
      status = 'idle';
      return true;
    },
  };
  return queue;
}
