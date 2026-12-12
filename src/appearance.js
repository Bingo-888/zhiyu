import { android } from './platform.js';
import { get, put } from './store.js';
import {
  DEFAULT_MOTION_MODE,
  MOTION_MODES,
  MOTION_STORAGE_KEY,
  parseStoredMotionMode,
  resolveMotionMode,
} from './motion-state.js';

export { MOTION_MODES };
export const APPEARANCE_MODES = [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']];

const STORAGE_KEY = 'zhiyu:appearance-mode';
const THEME_COLORS = {
  md3: { light: '#F7F2FA', dark: '#141218' },
  winui: { light: '#F3F3F3', dark: '#202020' },
};
const query = new URLSearchParams(location.search);
const queryUi = query.get('ui');
const queryMode = query.get('mode');
const queryMotion = query.get('motion');
const sessionMode = APPEARANCE_MODES.some(([id]) => id === queryMode) ? queryMode : null;
const sessionMotion = parseStoredMotionMode(queryMotion);

const listeners = new Set();
let preference = sessionMode || 'auto';
let motionPreference = sessionMotion || DEFAULT_MOTION_MODE;
let media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
let motionMedia = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
let warnedAboutIdb = false;

function currentUi() {
  if (queryUi === 'md3' || queryUi === 'winui') return queryUi;
  return android ? 'md3' : 'winui';
}

function systemMode() {
  return media?.matches ? 'dark' : 'light';
}

function systemReducedMotion() {
  return Boolean(motionMedia?.matches);
}

function currentResolvedMotion() {
  return resolveMotionMode(motionPreference, { systemReduced: systemReducedMotion() });
}

function notify() {
  if (!listeners.size) return;
  const snapshot = {
    ui: currentUi(),
    mode: preference === 'auto' ? systemMode() : preference,
    preference,
    motion: currentResolvedMotion(),
    motionPreference,
    systemReduced: systemReducedMotion(),
  };
  for (const listener of [...listeners]) {
    try { listener(snapshot); } catch { /* a subscriber must not break appearance */ }
  }
}

function apply() {
  const ui = currentUi();
  const mode = preference === 'auto' ? systemMode() : preference;
  const motion = currentResolvedMotion();
  const root = document.documentElement;
  root.dataset.ui = ui;
  root.dataset.mode = mode;
  root.dataset.motion = motion;
  root.style.colorScheme = mode;
  const meta = document.getElementById('theme-color');
  if (meta) meta.content = THEME_COLORS[ui][mode];
  notify();
  return { ui, mode, motion };
}

function readLocal(key, parser) {
  try { return parser(localStorage.getItem(key)); } catch { return null; }
}

function storeLocal(key, value) {
  try { localStorage.setItem(key, value); } catch { /* best effort */ }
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
  return {
    ui: currentUi(),
    mode: preference === 'auto' ? systemMode() : preference,
    motion: currentResolvedMotion(),
  };
}

export function currentMotionMode() {
  return motionPreference;
}

export function resolvedMotion() {
  return {
    motion: currentResolvedMotion(),
    preference: motionPreference,
    systemReduced: systemReducedMotion(),
  };
}

export function isReducedMotion() {
  return currentResolvedMotion() === 'reduce';
}

export function onAppearanceChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export const onMotionChange = onAppearanceChange;

async function savePreference({ mode, parser, storageKey, dbKey, setValue }) {
  const normalized = parser(mode);
  if (!normalized) return false;
  setValue(normalized);
  apply();
  storeLocal(storageKey, normalized);
  try { await put('settings', dbKey, { mode: normalized }); } catch (error) { warnAboutIdb(error); }
  return true;
}

function storedMode(value) {
  const mode = value && typeof value === 'object' ? value.mode : value;
  return APPEARANCE_MODES.some(([id]) => id === mode) ? mode : null;
}

export async function setAppearanceMode(mode) {
  return savePreference({
    mode,
    parser: storedMode,
    storageKey: STORAGE_KEY,
    dbKey: 'appearance',
    setValue: value => { preference = value; },
  });
}

export async function setMotionMode(mode) {
  return savePreference({
    mode,
    parser: parseStoredMotionMode,
    storageKey: MOTION_STORAGE_KEY,
    dbKey: 'motion',
    setValue: value => { motionPreference = value; },
  });
}

function syncPreferenceFromStorage({ value, sessionValue, parser, currentValue, setValue }) {
  if (sessionValue) return;
  const next = parser(value);
  if (!next || next === currentValue()) return;
  setValue(next);
  apply();
}

async function hydratePreference({ sessionValue, storageKey, dbKey, parser, currentValue, setValue }) {
  if (sessionValue) return;
  let stored = readLocal(storageKey, parser);
  if (!stored) {
    try { stored = parser(await get('settings', dbKey)); } catch { /* fall through */ }
  }
  const next = stored || currentValue();
  setValue(next);
  storeLocal(storageKey, next);
}

export async function initAppearance() {
  try {
    // Hydrate synchronously from localStorage before first apply() so an awaiting
    // IndexedDB fallback cannot briefly reset data-mode or data-motion.
    if (!sessionMode) {
      const localMode = readLocal(STORAGE_KEY, storedMode);
      if (localMode) preference = localMode;
    }
    if (!sessionMotion) {
      const localMotion = readLocal(MOTION_STORAGE_KEY, parseStoredMotionMode);
      if (localMotion) motionPreference = localMotion;
    }
    apply();
    await Promise.all([
      hydratePreference({
        sessionValue: sessionMode,
        storageKey: STORAGE_KEY,
        dbKey: 'appearance',
        parser: storedMode,
        currentValue: () => preference,
        setValue: value => { preference = value; },
      }),
      hydratePreference({
        sessionValue: sessionMotion,
        storageKey: MOTION_STORAGE_KEY,
        dbKey: 'motion',
        parser: parseStoredMotionMode,
        currentValue: () => motionPreference,
        setValue: value => { motionPreference = value; },
      }),
    ]);
    apply();
    try {
      media?.addEventListener('change', () => {
        if (preference === 'auto') apply();
      });
    } catch { /* ignore unsupported listeners */ }
    try {
      motionMedia?.addEventListener('change', () => {
        if (motionPreference === 'auto') apply();
      });
    } catch { /* ignore unsupported listeners */ }
    try {
      window.addEventListener('storage', event => {
        if (event.key === STORAGE_KEY) {
          syncPreferenceFromStorage({
            value: event.newValue,
            sessionValue: sessionMode,
            parser: storedMode,
            currentValue: () => preference,
            setValue: value => { preference = value; },
          });
        } else if (event.key === MOTION_STORAGE_KEY) {
          syncPreferenceFromStorage({
            value: event.newValue,
            sessionValue: sessionMotion,
            parser: parseStoredMotionMode,
            currentValue: () => motionPreference,
            setValue: value => { motionPreference = value; },
          });
        }
      });
    } catch { /* ignore unsupported listeners */ }
  } catch { /* appearance must never block the app */ }
}
