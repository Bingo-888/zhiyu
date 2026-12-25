import { motionTokens, type DesignMotion, type DesignStyle } from './tokens.js';

export type PresenceRole = 'modal' | 'nonModal' | 'toast';
export type PresencePhase = 'closed' | 'open' | 'exiting';

export type PresencePolicy = {
  readonly role: PresenceRole;

  readonly modal: boolean;

  readonly trapsFocus: boolean;
  readonly hidesBackground: boolean;
  readonly dismissOnEscape: boolean;
  readonly dismissOnBackdrop: boolean;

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


export function focusReturnTarget(role: PresenceRole, focusWasInside: boolean): 'trigger' | 'none' {
  const policy = presencePolicies[role];
  if (policy.restoresFocus === 'always') return 'trigger';
  if (policy.restoresFocus === 'if-contained') return focusWasInside ? 'trigger' : 'none';
  return 'none';
}

export type PresenceState = {
  readonly phase: PresencePhase;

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

    const maybeUnref = handle as { unref?: () => void } | null | undefined;
    maybeUnref?.unref?.();
    return handle;
  },
  clearTimeout: (handle) => timerHost.clearTimeout(handle),
};

export type PresenceOptions = {
  readonly role: PresenceRole;
  readonly style: DesignStyle;

  readonly getMotion?: () => DesignMotion;
  readonly scheduler?: MotionScheduler;
  readonly onStateChange?: (state: PresenceState) => void;
};

export type PresenceController = {
  readonly role: PresenceRole;
  readonly getPhase: () => PresencePhase;

  readonly isMounted: () => boolean;
  readonly getSnapshot: () => PresenceState;
  readonly subscribe: (listener: () => void) => () => void;

  readonly open: () => number;





  readonly close: () => void;




  readonly beginExit: (epoch?: number) => boolean;
  readonly toggle: () => void;

  readonly finishExit: (epoch?: number) => boolean;

  readonly setMotion: (motion: DesignMotion) => void;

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
