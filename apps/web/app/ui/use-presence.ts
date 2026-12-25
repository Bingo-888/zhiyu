'use client';

import { useEffect, useRef, useState } from 'react';
import {
  createPresence,
  presencePolicies,
  type PresenceOptions,
  type PresencePhase,
  type PresenceRole,
} from '@zhiyu/design';
import { useAppearanceSnapshot } from '../lib/appearance-store';

type MutableOptions = { -readonly [K in keyof PresenceOptions]: PresenceOptions[K] };










export function usePresence(role: PresenceRole, open: boolean): {
  phase: PresencePhase;
  policy: (typeof presencePolicies)[PresenceRole];
} {
  const { effective } = useAppearanceSnapshot();
  const motionRef = useRef(effective.motion);
  motionRef.current = effective.motion;
  const styleRef = useRef(effective.style);
  styleRef.current = effective.style;
  const openRef = useRef(open);
  openRef.current = open;
  const [phase, setPhase] = useState<PresencePhase>('closed');
  const optionsRef = useRef<MutableOptions | null>(null);
  const controllerRef = useRef<ReturnType<typeof createPresence> | null>(null);

  useEffect(() => {
    const options: MutableOptions = {
      role,
      style: styleRef.current,
      getMotion: () => motionRef.current,
      onStateChange: (state) => setPhase(state.phase),
    };
    const controller = createPresence(options);
    optionsRef.current = options;
    controllerRef.current = controller;
    controller.setMotion(motionRef.current);
    if (openRef.current) controller.open();
    else controller.close();


    setPhase(controller.getPhase());
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
      if (optionsRef.current === options) optionsRef.current = null;
    };
  }, [role]);

  useEffect(() => {
    if (optionsRef.current) optionsRef.current.style = effective.style;
  }, [effective.style]);

  useEffect(() => {
    controllerRef.current?.setMotion(effective.motion);
  }, [effective.motion]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (open) controller.open();
    else controller.close();
  }, [open]);

  useEffect(() => {
    if (phase !== 'exiting') return undefined;
    const controller = controllerRef.current;
    if (!controller) return undefined;
    const epoch = controller.getSnapshot().epoch;



    const frame = requestAnimationFrame(() => {
      controller.beginExit(epoch);
    });
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  return { phase, policy: presencePolicies[role] };
}
