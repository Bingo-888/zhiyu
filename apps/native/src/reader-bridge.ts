import {
  applyReaderPrefPatch,
  resolveReaderStateForSource,
  type AnnotationInput,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
  type VideoPlaylistItem,
  type Workspace,
} from '@zhiyu/storage';

export type NativeReaderAppearance = {
  style: 'md3' | 'winui';
  theme: 'light' | 'dark';
  reducedMotion: boolean;
};

type Source = Workspace['sources'][number];

export function buildReaderHashPayload(
  source: Source,
  store: ReaderPreferencesStore,
  appearance: NativeReaderAppearance,
  playlist?: VideoPlaylistItem[],
  focusAnnotationId?: string,
) {
  const resume = source.kind === 'book' && source.position
    ? JSON.stringify({ cfi: JSON.parse(source.position).cfi })
    : source.position;
  const resolved = resolveReaderStateForSource(store, source.id);
  const payload: Record<string, unknown> = {
    id: source.id,
    title: source.title,
    filename: source.filename,
    kind: source.kind,
    position: resume,
    size: Number(source.size_bytes),
    preferences: resolved.preferences,
    customized: resolved.customized,
    pdfSettings: resolved.pdfSettings,
    ui: resolved.ui,
    appearance,
    playlist: playlist ?? [],
  };
  // 一次性「回到原文」目标：仅本次打开传给阅读器，不写回 source.position。
  const openAnnotationId = typeof focusAnnotationId === 'string' ? focusAnnotationId.trim() : '';
  if (openAnnotationId) payload.openAnnotationId = openAnnotationId;
  return JSON.stringify(payload);
}

export function createReaderMessageHandler(options: {
  source: Source;
  project: string;
  repo: ProjectRepository;
  appearance: NativeReaderAppearance | (() => NativeReaderAppearance);
  sendToReader: (payload: Record<string, unknown>) => void;
  onSync?: () => void;
  onPreferencesSynced?: (store: ReaderPreferencesStore) => void;
  onOpenSource?: (id: string) => void;
  onAssistantExcerpt?: (draft: string) => void;
  excerptSession?: string;
  onExit: () => void;
  onError: (message: string) => void;
}) {
  const { source, project, repo, appearance, sendToReader, onSync, onPreferencesSynced, onOpenSource, onAssistantExcerpt, excerptSession, onExit, onError } = options;
  let writes = Promise.resolve();
  let excerptAccepted = false;
  const currentAppearance = () => (typeof appearance === 'function' ? appearance() : appearance);

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const task = writes.then(work);
    writes = task.then(() => undefined, () => undefined);
    return task;
  }

  async function handleMessage(raw: string) {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      onError('阅读位置无效');
      return;
    }

    if (!message || typeof message !== 'object') return;

    const type = message.type;
    if (type === 'assistantExcerpt') {
      if (!onAssistantExcerpt || excerptAccepted || message.session !== excerptSession || typeof message.text !== 'string') return;
      const text = message.text.trim();
      if (!text) return;
      const locator = typeof message.locator === 'string' ? message.locator.trim().slice(0, 160) : '';
      const origin = `${source.title || source.filename}${locator ? ` · ${locator}` : ''}`;
      excerptAccepted = true;
      onAssistantExcerpt(`请根据以下摘录帮我学习。\n\n资料：${origin}\n\n${text.slice(0, 6000)}`);
      return;
    }
    if (type === 'exit' || message.exit) {
      await writes;
      onExit();
      return;
    }

    if (type === 'ready') {
      try {
        const [annotations, store] = await Promise.all([
          repo.listAnnotations(project, source.id),
          repo.getReaderPreferences(),
        ]);
        sendToReader({ type: 'annotations', annotations });
        sendToReader({ type: 'appearance', appearance: currentAppearance() });
        sendToReader({ type: 'preferences', ...resolveReaderStateForSource(store, source.id) });
      } catch (err) {
        onError(err instanceof Error ? err.message : '读取标注失败');
      }
      return;
    }

    if (type === 'loadError' && typeof message.message === 'string') {
      onError(message.message.slice(0, 240));
      return;
    }

    if (type === 'progress' || typeof message.page === 'number') {
      const page = Number(message.page);
      const percent = Number(message.percent ?? 0);
      const location = message.location as { cfi: string; starts: number[]; titles?: string[] } | undefined;
      void enqueue(async () => {
        await repo.progress(project, source.id, page, percent, location);
        onSync?.();
      }).catch(() => onError('阅读进度保存失败'));
      return;
    }

    if (type === 'openSource') {
      const id = String(message.id || '');
      if (id && id !== source.id) onOpenSource?.(id);
      return;
    }

    const requestId = typeof message.requestId === 'string' ? message.requestId : '';
    if (!requestId) return;

    if (type === 'saveAnnotation') {
      const input = message.input as AnnotationInput;
      void enqueue(() => repo.saveAnnotation(project, { ...input, sourceId: source.id }))
        .then((result) => sendToReader({ type: 'response', requestId, ok: true, result }))
        .catch((err) => sendToReader({
          type: 'response',
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : '保存标注失败',
        }));
      return;
    }

    if (type === 'deleteAnnotation') {
      const id = String(message.id || '');
      void enqueue(() => repo.deleteAnnotation(project, id))
        .then(() => sendToReader({ type: 'response', requestId, ok: true }))
        .catch((err) => sendToReader({
          type: 'response',
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : '删除标注失败',
        }));
      return;
    }

    if (type === 'savePreferences') {
      const patch = message.patch as ReaderPrefPatch;
      void enqueue(async () => {
        const saved = await applyReaderPrefPatch(repo, patch);
        onPreferencesSynced?.(saved);
        onSync?.();
        return resolveReaderStateForSource(saved, source.id);
      })
        .then((result) => sendToReader({ type: 'response', requestId, ok: true, result }))
        .catch((err) => sendToReader({
          type: 'response',
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : '保存阅读偏好失败',
        }));
      return;
    }

    if (type === 'saveSubtitles') {
      void enqueue(() => repo.saveSourceSubtitles(project, source.id, message.cues))
        .then(() => sendToReader({ type: 'response', requestId, ok: true }))
        .catch((err) => sendToReader({
          type: 'response',
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : '保存字幕失败',
        }));
    }
  }

  return {
    handleMessage: (raw: string) => { void handleMessage(raw); },
    flush: () => writes,
  };
}
