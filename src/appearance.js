import { android } from './platform.js';
import { get, put } from './store.js';

export const APPEARANCE_MODES = [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']];

const STORAGE_KEY = 'zhiyu:appearance-mode';
const THEME_COLORS = {
  md3: { light: '#FEF7FF', dark: '#141218' },
  winui: { light: '#F3F3F3', dark: '#202020' },
};
const query = new URLSearchParams(location.search);
const queryUi = query.get('ui');
const queryMode = query.get('mode');
const sessionMode = APPEARANCE_MODES.some(([id]) => id === queryMode) ? queryMode : null;

const listeners = new Set();
let preference = sessionMode || 'auto';
let media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
let warnedAboutIdb = false;

function currentUi() {
  if (queryUi === 'md3' || queryUi === 'winui') return queryUi;
  return android ? 'md3' : 'winui';
}

function systemMode() {
  return media?.matches ? 'dark' : 'light';
}

function notify() {
  if (!listeners.size) return;
  const snapshot = {
    ui: currentUi(),
    mode: preference === 'auto' ? systemMode() : preference,
    preference,
  };
  for (const listener of [...listeners]) {
    try { listener(snapshot); } catch { /* a subscriber must not break appearance */ }
  }
}

function apply() {
  const ui = currentUi();
  const mode = preference === 'auto' ? systemMode() : preference;
  const root = document.documentElement;
  root.dataset.ui = ui;
  root.dataset.mode = mode;
  root.style.colorScheme = mode;
  const meta = document.getElementById('theme-color');
  if (meta) meta.content = THEME_COLORS[ui][mode];
  notify();
  return { ui, mode };
}

function storeLocally(mode) {
  try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* best effort */ }
}

function warnAboutIdb(error) {
  if (warnedAboutIdb) return;
  warnedAboutIdb = true;
  try { console.warn('外观偏好无法写入本地数据库，已改用 localStorage 保存。', error); } catch { /* ignored */ }
}

export function currentAppearanceMode() {
  return preference;
}

export function resolvedAppearance() {
  return { ui: currentUi(), mode: preference === 'auto' ? systemMode() : preference };
}

export function onAppearanceChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export async function setAppearanceMode(mode) {
  if (!APPEARANCE_MODES.some(([id]) => id === mode)) return false;
  preference = mode;
  apply();
  storeLocally(mode);
  try { await put('settings', 'appearance', { mode }); } catch (error) { warnAboutIdb(error); }
  return true;
}

function storedMode(value) {
  const mode = value && typeof value === 'object' ? value.mode : value;
  return APPEARANCE_MODES.some(([id]) => id === mode) ? mode : null;
}

function syncFromStorage(value) {
  if (sessionMode) return;
  const next = storedMode(value);
  if (!next || next === preference) return;
  preference = next;
  apply();
}

export async function initAppearance() {
  try {
    apply();
    if (!sessionMode) {
      // localStorage is the newer source of truth; IndexedDB is only a fallback.
      let stored = null;
      try { stored = storedMode(localStorage.getItem(STORAGE_KEY)); } catch { /* fall through */ }
      if (!stored) {
        try { stored = storedMode(await get('settings', 'appearance')); } catch { /* fall through */ }
      }
      if (stored) preference = stored;
      apply();
      storeLocally(preference);
    }
    try {
      media?.addEventListener('change', () => {
        if (preference === 'auto') apply();
      });
    } catch { /* ignore unsupported listeners */ }
    try {
      window.addEventListener('storage', event => {
        if (event.key === STORAGE_KEY) syncFromStorage(event.newValue);
      });
    } catch { /* ignore unsupported listeners */ }
  } catch { /* appearance must never block the app */ }
}
