'use client';

import {
  applyReaderPrefPatch as applySharedPatch,
  normalizeReaderStore,
  resolveReaderStateForSource,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
} from '@zhiyu/storage';

const CHANNEL_NAME = 'zhiyu-reader-settings';
let cachedChannel: BroadcastChannel | null | undefined;

function getChannel(): BroadcastChannel | null {
  if (cachedChannel !== undefined) return cachedChannel;
  cachedChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
  return cachedChannel;
}

export function publishReaderPreferences(store: ReaderPreferencesStore): void {
  try {
    getChannel()?.postMessage(normalizeReaderStore(store));
  } catch {
    // ignore broadcast failures
  }
}

export function subscribeReaderPreferences(listener: (store: ReaderPreferencesStore) => void): () => void {
  const ch = getChannel();
  if (!ch) return () => {};
  const handler = (event: MessageEvent) => {
    listener(normalizeReaderStore(event.data));
  };
  ch.addEventListener('message', handler);
  return () => ch.removeEventListener('message', handler);
}

export type { ReaderPrefPatch };
export { resolveReaderStateForSource };

export async function applyReaderPrefPatch(repo: ProjectRepository, patch: ReaderPrefPatch) {
  const saved = await applySharedPatch(repo, patch);
  publishReaderPreferences(saved);
  return saved;
}

export function resolveWebAppearance() {
  if (typeof document === 'undefined') {
    return { style: 'winui' as const, theme: 'light' as const, reducedMotion: false };
  }
  const { style, theme, motion } = document.documentElement.dataset;
  // `data-theme` / `data-motion` hold the effective values resolved by the
  // shared appearance truth table. Only fall back to the media queries when
  // the inline bootstrap has not run at all.
  const darkMedia = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const motionMedia = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const effectiveTheme = theme === 'dark' || theme === 'light' ? theme : darkMedia ? 'dark' : 'light';
  const effectiveMotion = motion === 'reduced' || motion === 'standard' ? motion : motionMedia ? 'reduced' : 'standard';
  return {
    style: style === 'md3' ? ('md3' as const) : ('winui' as const),
    theme: effectiveTheme as 'light' | 'dark',
    reducedMotion: effectiveMotion === 'reduced',
  };
}
