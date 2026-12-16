import { motionTokens, type DesignMotion, type DesignStyle } from './tokens.js';

export type PresenceRole = 'modal' | 'nonModal' | 'toast';
export type PresencePhase = 'closed' | 'open' | 'exiting';

export type PresencePolicy = {
  readonly role: PresenceRole;
  /** Adds a blocking scrim and marks the layer modal for assistive technology. */
  readonly modal: boolean;
  /** Moves focus into the layer, keeps Tab inside it and makes the background inert. */
  readonly trapsFocus: boolean;
  readonly hidesBackground: boolean;
  readonly dismissOnEscape: boolean;
  readonly dismissOnBackdrop: boolean;
  /** modal restores focus to the trigger; nonModal only if focus was inside; toast never takes focus. */
  readonly restoresFocus: 'always' | 'if-contained' | 'never';
  readonly interactive: boolean;
  readonly ariaModal: boolean;
  readonly liveRegion: 'off' | 'polite';
};

export const presencePolicies: Record<PresenceRole, PresencePolicy> = {
  modal: {
    role: 'modal',
    modal: true,
    trapsFocus: true,
    hidesBackground: true,
    dismissOnEscape: true,
    dismissOnBackdrop: true,
    restoresFocus: 'always',
    interactive: true,
    ariaModal: true,
    liveRegion: 'off',
  },
  nonModal: {
    role: 'nonModal',
    modal: false,
    trapsFocus: false,
    hidesBackground: false,
    dismissOnEscape: true,
    dismissOnBackdrop: false,
    restoresFocus: 'if-contained',
    interactive: true,
    ariaModal: false,
    liveRegion: 'off',
  },
  toast: {
    role: 'toast',
    modal: false,
    trapsFocus: false,
    hidesBackground: false,
    dismissOnEscape: false,
    dismissOnBackdrop: false,
    restoresFocus: 'never',
    interactive: false,
    ariaModal: false,
    liveRegion: 'polite',
  },
};

/** Decides where focus goes after presenting a layer of this role. */
export function focusReturnTarget(role: PresenceRole, focusWasInside: boolean): 'trigger' | 'none' {
  const policy = presencePolicies[role];
  if (policy.restoresFocus === 'always') return 'trigger';
  if (policy.restoresFocus === 'if-contained') return focusWasInside ? 'trigger' : 'none';
  return 'none';
}

export type PresenceState = {
  readonly phase: PresencePhase;
  /** Incremented on every transition; stale async completions carry an old epoch and are ignored. */
  readonly epoch: number;
  readonly role: PresenceRole;
  readonly policy: PresencePolicy;
};

export type MotionScheduler = {
  readonly setTimeout: (callback: () => void, milliseconds: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
};

type TimerHost = {
  setTimeout: (callback: () => void, milliseconds: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const timerHost = globalThis as unknown as TimerHost;

const defaultScheduler: MotionScheduler = {
  setTimeout: (callback, milliseconds) => {
    const handle = timerHost.setTimeout(callback, milliseconds);
    // Do not keep Node/CLI probes alive just because a presence exit is pending.
    const maybeUnref = handle as { unref?: () => void } | null | undefined;
    maybeUnref?.unref?.();
    return handle;
  },
  clearTimeout: (handle) => timerHost.clearTimeout(handle),
};

export type PresenceOptions = {
  readonly role: PresenceRole;
  readonly style: DesignStyle;
  /** Returns the effective motion; used so switching to reduced ends an in-flight exit immediately. */
  readonly getMotion?: () => DesignMotion;
  readonly scheduler?: MotionScheduler;
  readonly onStateChange?: (state: PresenceState) => void;
};

export type PresenceController = {
  readonly role: PresenceRole;
  readonly getPhase: () => PresencePhase;
  /** True while the layer should stay mounted (open or exiting). */
  readonly isMounted: () => boolean;
  readonly getSnapshot: () => PresenceState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Opens the layer. Reopening while exiting interrupts the exit and invalidates its completion token. */
  readonly open: () => number;
  /**
   * Enters the exiting phase. In reduced motion (or a zero-duration exit) it
   * closes synchronously; otherwise the animation owner calls `beginExit`
   * once the animated property is actually running.
   */
  readonly close: () => void;
  /**
   * Arms the completion timer from the moment an exit animation starts.
   * Repeated calls for the same epoch are idempotent; stale epochs are ignored.
   */
  readonly beginExit: (epoch?: number) => boolean;
  readonly toggle: () => void;
  /** Completes an exit; a token from an interrupted exit is ignored so a new instance is never closed. */
  readonly finishExit: (epoch?: number) => boolean;
  /** Notifies the controller when effective motion changes; reduced finishes an in-flight exit now. */
  readonly setMotion: (motion: DesignMotion) => void;
  /** Releases pending timers; safe to call on unmount and does not wait for animationend. */
  readonly dispose: () => void;
};

export function createPresence(options: PresenceOptions): PresenceController {
  const scheduler = options.scheduler ?? defaultScheduler;
  const policy = presencePolicies[options.role];
  let motion: DesignMotion = options.getMotion?.() ?? 'standard';
  let disposed = false;
  let timer: unknown;
  let timerArmed = false;
  const listeners = new Set<() => void>();
  let state: PresenceState = { phase: 'closed', epoch: 0, role: options.role, policy };

  function emit() {
    options.onStateChange?.(state);
    for (const listener of [...listeners]) listener();
  }

  function clearTimer() {
    if (!timerArmed) return;
    timerArmed = false;
    scheduler.clearTimeout(timer);
    timer = undefined;
  }

  function transition(phase: PresencePhase) {
    state = { phase, epoch: state.epoch + 1, role: options.role, policy };
    emit();
  }

  function exitDuration() {
    if (motion === 'reduced') return 0;
    return motionTokens(options.style, motion).durations.exit;
  }

  function open(): number {
    if (disposed) return state.epoch;
    clearTimer();
    if (state.phase === 'closed' || state.phase === 'exiting') transition('open');
    return state.epoch;
  }

  function close(): void {
    if (disposed) return;
    if (state.phase !== 'open') return;
    const duration = exitDuration();
    if (duration <= 0) {
      clearTimer();
      transition('closed');
      return;
    }
    transition('exiting');
  }

  function beginExit(epoch?: number): boolean {
    if (disposed || state.phase !== 'exiting') return false;
    if (epoch !== undefined && epoch !== state.epoch) return false;
    if (timerArmed) return true;
    const duration = exitDuration();
    if (duration <= 0) {
      finishExit(state.epoch);
      return true;
    }
    const token = state.epoch;
    timerArmed = true;
    timer = scheduler.setTimeout(() => {
      timerArmed = false;
      timer = undefined;
      // A newer open/close changed the epoch, so an old timer can never close it.
      finishExit(token);
    }, duration);
    return true;
  }

  function finishExit(epoch?: number): boolean {
    if (disposed) return false;
    if (state.phase !== 'exiting') return false;
    if (epoch !== undefined && epoch !== state.epoch) return false;
    clearTimer();
    transition('closed');
    return true;
  }

  function toggle(): void {
    if (state.phase === 'open') close();
    else open();
  }

  function setMotion(next: DesignMotion): void {
    if (disposed) return;
    motion = next;
    if (motion === 'reduced' && state.phase === 'exiting') {
      clearTimer();
      transition('closed');
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearTimer();
    listeners.clear();
  }

  return {
    role: options.role,
    getPhase: () => state.phase,
    isMounted: () => state.phase !== 'closed',
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open,
    close,
    beginExit,
    toggle,
    finishExit,
    setMotion,
    dispose,
  };
}
