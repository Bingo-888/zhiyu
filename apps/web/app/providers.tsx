'use client';

import { useEffect, type ReactNode } from 'react';
import { initializeAppearance } from './lib/appearance-store';
import { installControlFeedback } from './ui/feedback';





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
