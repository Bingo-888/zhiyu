'use client';

import { useEffect, useState } from 'react';
import {
  assistantLayout,
  type AssistantLayout,
  type DesignStyle,
} from '@zhiyu/design';







export function measuredWebNavigationWidth(): number {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 0;
  const nav = document.querySelector<HTMLElement>('.nav-shell');
  if (!nav) return 0;
  const style = window.getComputedStyle(nav);
  const rect = nav.getBoundingClientRect();
  if (
    style.display === 'contents' ||
    rect.width <= 0 ||
    rect.height < Math.max(240, window.innerHeight * 0.5)
  ) {
    return 0;
  }
  return rect.width;
}

export function measureWebAssistantLayout(style: DesignStyle): AssistantLayout {
  if (typeof window === 'undefined') return assistantLayout('web', 1440, style);
  return assistantLayout(
    'web',
    window.innerWidth,
    style,
    measuredWebNavigationWidth(),
  );
}

export function useWebAssistantLayout(style: DesignStyle): AssistantLayout {
  const [layout, setLayout] = useState<AssistantLayout>(() => measureWebAssistantLayout(style));

  useEffect(() => {
    const update = () => setLayout(measureWebAssistantLayout(style));
    update();
    window.addEventListener('resize', update);
    const shell = document.querySelector<HTMLElement>('.shell');
    const nav = document.querySelector<HTMLElement>('.nav-shell');
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => update());
    if (shell) observer?.observe(shell);
    if (nav) observer?.observe(nav);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [style]);

  return layout;
}
