'use client';

import { useEffect, useRef, useState } from 'react';
import {
  createPresence,
  presencePolicies,
  type PresenceController,
  type PresenceOptions,
  type PresencePhase,
  type PresenceRole,
} from '@zhiyu/design';
import { useAppearanceSnapshot } from '../lib/appearance-store';

type MutableOptions = { -readonly [K in keyof PresenceOptions]: PresenceOptions[K] };

/**
 * React binding for the shared presence lifecycle. `open` is the requested
 * state; the returned phase also covers the interruptible exit. Motion/style
 * stay live so switching to reduced motion finishes an in-flight exit at once.
 */
export function usePresence(role: PresenceRole, open: boolean): {
  phase: PresencePhase;
  controller: PresenceController;
  policy: (typeof presencePolicies)[PresenceRole];
} {
  const { effective } = useAppearanceSnapshot();
  const motionRef = useRef(effective.motion);
  motionRef.current = effective.motion;
  const styleRef = useRef(effective.style);
  styleRef.current = effective.style;
  const [phase, setPhase] = useState<PresencePhase>('closed');
  const optionsRef = useRef<MutableOptions | null>(null);
  if (!optionsRef.current) {
    optionsRef.current = {
      role,
      style: styleRef.current,
      getMotion: () => motionRef.current,
      onStateChange: (state) => setPhase(state.phase),
    };
  }
  const controllerRef = useRef<PresenceController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createPresence(optionsRef.current);
  }
  const controller = controllerRef.current;
  const options = optionsRef.current;

  useEffect(() => {
    options.style = effective.style;
  }, [options, effective.style]);

  useEffect(() => {
    controller.setMotion(effective.motion);
  }, [controller, effective.motion]);

  useEffect(() => {
    if (open) controller.open();
    else controller.close();
  }, [controller, open]);

  useEffect(
    () => () => {
      controller.dispose();
    },
    [controller],
  );

  return { phase, controller, policy: presencePolicies[role] };
}
