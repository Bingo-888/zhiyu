'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { notices } from '@zhiyu/design';
import { CheckCircleIcon } from './icons';

export type ToastMessage = { id: number; message: string };

/**
 * Single-instance status toast. A new result replaces the old content; the
 * region never takes focus or intercepts pointer input (CSS pointer-events:
 * none) and is a polite live region for assistive tech.
 */
export function useToast(durationMs = notices.toastVisibleMs) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const sequence = useRef(0);

  const dismiss = useCallback(() => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
    setToast(null);
  }, []);

  const show = useCallback(
    (message: string) => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      const id = ++sequence.current;
      setToast({ id, message });
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        setToast((current) => (current?.id === id ? null : current));
      }, durationMs);
    },
    [durationMs],
  );

  useEffect(
    () => () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
    },
    [],
  );

  return { toast, show, dismiss };
}

export function ToastRegion({ toast }: { toast: ToastMessage | null }) {
  return (
    <div className="ui-toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toast && (
        <div key={toast.id} className="ui-toast" data-toast-id={toast.id}>
          <span className="ui-toast-icon" aria-hidden="true">
            <CheckCircleIcon width={18} height={18} />
          </span>
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
