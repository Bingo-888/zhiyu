'use client';

import { useSyncExternalStore } from 'react';
import {
  appearanceStorageKey,
  defaultAppearance,
  readAppearance,
  resolveAppearance,
  serializeAppearance,
  withAppearanceValue,
  type Appearance,
  type EffectiveAppearance,
  type SystemPreferences,
} from '@zhiyu/appearance';
import type { DesignMotion, DesignStyle } from '@zhiyu/design';

export const webDefaultAppearance = defaultAppearance('winui');

export type AppearanceSnapshot = {
  readonly appearance: Appearance;
  readonly effective: EffectiveAppearance;
  readonly ready: boolean;
  readonly saveError: boolean;
};

const serverSystem: SystemPreferences = { colorScheme: 'light', reducedMotion: false };
const serverSnapshot: AppearanceSnapshot = {
  appearance: webDefaultAppearance,
  effective: resolveAppearance(webDefaultAppearance, serverSystem),
  ready: false,
  saveError: false,
};

let snapshot: AppearanceSnapshot = serverSnapshot;
const listeners = new Set<() => void>();
const motionListeners = new Set<(motion: DesignMotion) => void>();
let stopRuntime: (() => void) | null = null;

function emit() {
  for (const listener of [...listeners]) listener();
}

function systemPreferences(): SystemPreferences {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return serverSystem;
  return {
    colorScheme: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}

function notifyMotion(motion: DesignMotion) {
  for (const listener of [...motionListeners]) listener(motion);
}

/** Ends in-flight CSS transitions/animations and removes ripple remnants when reduced motion takes effect. */
export function cancelRunningMotion(): void {
  if (typeof document === 'undefined') return;
  const animations = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
  for (const animation of animations) {
    try {
      if (animation.playState === 'running') {
        const timing = animation.effect && 'getTiming' in animation.effect ? animation.effect.getTiming() : null;
        if (timing && timing.iterations === Infinity) animation.cancel();
        else animation.finish();
      }
    } catch {
      try {
        animation.cancel();
      } catch {
        // ignore animation implementations that reject cancellation after finishing
      }
    }
  }
  document.querySelectorAll('.ripple').forEach((node) => node.remove());
}

function applyToDocument(effective: EffectiveAppearance) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.style = effective.style;
  root.dataset.theme = effective.theme;
  root.dataset.themePreference = effective.themePreference;
  root.dataset.motion = effective.motion;
  root.dataset.motionPreference = effective.motionPreference;
  root.style.colorScheme = effective.theme;
}

function commit(appearance: Appearance, system: SystemPreferences, saveError = snapshot.saveError) {
  const previous = snapshot;
  const effective = resolveAppearance(appearance, system);
  if (effective.motion === 'reduced' && previous.effective.motion !== 'reduced') cancelRunningMotion();
  applyToDocument(effective);
  snapshot = { appearance, effective, ready: true, saveError };
  if (effective.motion !== previous.effective.motion) notifyMotion(effective.motion);
  emit();
}

function recomputeFromSystem() {
  commit(snapshot.appearance, systemPreferences(), snapshot.saveError);
}

function readStored(): { raw: string | null; appearance: Appearance } {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(appearanceStorageKey);
  } catch {
    raw = null;
  }
  return { raw, appearance: readAppearance(raw, webDefaultAppearance) };
}

function syncFromStorage() {
  const { raw, appearance } = readStored();
  // Reading storage in response to a storage event must not write back and loop.
  if (raw !== null) {
    const serialized = serializeAppearance(appearance);
    try {
      if (raw !== serialized) window.localStorage.setItem(appearanceStorageKey, serialized);
    } catch {
      // private mode / quota: the migrated value still applies for this session
    }
  }
  commit(appearance, systemPreferences(), false);
}

function watchMedia(query: string, listener: () => void): () => void {
  const media = window.matchMedia(query);
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }
  // Older Chromium based Android WebViews only expose the deprecated methods.
  const legacy = media as MediaQueryList & {
    addListener?: (callback: () => void) => void;
    removeListener?: (callback: () => void) => void;
  };
  legacy.addListener?.(listener);
  return () => legacy.removeListener?.(listener);
}

/**
 * Starts the single browser runtime: reads and migrates storage, applies the
 * effective theme/motion before React paints controls, and keeps following
 * system changes and other windows/tabs.
 */
export function initializeAppearance(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (stopRuntime) return stopRuntime;

  const { raw, appearance } = readStored();
  if (raw !== null) {
    const serialized = serializeAppearance(appearance);
    if (raw !== serialized) {
      try {
        window.localStorage.setItem(appearanceStorageKey, serialized);
      } catch {
        // keep the in-memory preference when persistence is unavailable
      }
    }
  }
  const system = systemPreferences();
  const effective = resolveAppearance(appearance, system);
  applyToDocument(effective);
  const previous = snapshot;
  snapshot = { appearance, effective, ready: true, saveError: false };
  if (effective.motion !== previous.effective.motion) notifyMotion(effective.motion);
  emit();

  const stopDark = watchMedia('(prefers-color-scheme: dark)', recomputeFromSystem);
  const stopReduced = watchMedia('(prefers-reduced-motion: reduce)', recomputeFromSystem);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== appearanceStorageKey && event.key !== null) return;
    syncFromStorage();
  };
  window.addEventListener('storage', onStorage);

  const stop = () => {
    stopDark();
    stopReduced();
    window.removeEventListener('storage', onStorage);
    if (stopRuntime === stop) stopRuntime = null;
  };
  stopRuntime = stop;
  return stop;
}

export function subscribeAppearance(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAppearanceSnapshot(): AppearanceSnapshot {
  return snapshot;
}

export function getServerAppearanceSnapshot(): AppearanceSnapshot {
  return serverSnapshot;
}

export function useAppearanceSnapshot(): AppearanceSnapshot {
  return useSyncExternalStore(subscribeAppearance, getAppearanceSnapshot, getServerAppearanceSnapshot);
}

export function setAppearancePreference(key: keyof Appearance, value: unknown): void {
  const next = withAppearanceValue(snapshot.appearance, key, value);
  if (next === snapshot.appearance) return;
  let saveError = false;
  try {
    window.localStorage.setItem(appearanceStorageKey, serializeAppearance(next));
  } catch {
    saveError = true;
  }
  commit(next, systemPreferences(), saveError);
}

export function subscribeEffectiveMotion(listener: (motion: DesignMotion) => void): () => void {
  motionListeners.add(listener);
  return () => {
    motionListeners.delete(listener);
  };
}

export function currentDesignStyle(): DesignStyle {
  if (typeof document === 'undefined') return 'winui';
  return document.documentElement.dataset.style === 'md3' ? 'md3' : 'winui';
}

export function currentEffectiveMotion(): DesignMotion {
  if (typeof document === 'undefined') return 'standard';
  const value = document.documentElement.dataset.motion;
  if (value === 'reduced' || value === 'standard') return value;
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'reduced'
    : 'standard';
}
