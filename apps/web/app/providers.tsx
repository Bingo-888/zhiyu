'use client';

import { useEffect, type ReactNode } from 'react';
import { initializeAppearance } from './lib/appearance-store';
import { installControlFeedback } from './ui/feedback';

/**
 * Client runtime shared by every page: applies the effective appearance before
 * controls are enabled and installs the shared control-feedback layer.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  useEffect(() => {
    const stopAppearance = initializeAppearance();
    const stopFeedback = installControlFeedback();
    return () => {
      stopFeedback();
      stopAppearance();
    };
  }, []);
  return <>{children}</>;
}
