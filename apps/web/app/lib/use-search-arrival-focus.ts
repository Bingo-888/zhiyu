'use client';

import { useEffect, useRef } from 'react';
import type { SearchArrival } from '@zhiyu/storage';

export type SearchArrivalOutcome = 'found' | 'missing';





export function searchArrivalScrollBlock(
  targetHeight: number,
  viewportHeight: number,
): 'start' | 'center' {
  const height = Number.isFinite(targetHeight) ? Math.max(0, targetHeight) : 0;
  const viewport = Number.isFinite(viewportHeight) ? Math.max(1, viewportHeight) : 1;
  return height > viewport * 0.72 ? 'start' : 'center';
}

function modalIsOpen(): boolean {
  try {
    return Boolean(
      document.querySelector('dialog:modal, dialog[open][aria-modal="true"]'),
    );
  } catch {
    return false;
  }
}






export function useSearchArrivalFocus({
  arrival,
  ready,
  missing,
  prepare,
  selector,
  onHandled,
}: {
  arrival: SearchArrival | null;
  ready: boolean;
  missing: boolean;
  prepare?: (arrival: SearchArrival) => void;
  selector: (arrival: SearchArrival) => string;
  onHandled: (arrival: SearchArrival, outcome: SearchArrivalOutcome) => void;
}) {
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const onHandledRef = useRef(onHandled);
  onHandledRef.current = onHandled;

  useEffect(() => {
    if (!arrival || !ready) return undefined;
    let cancelled = false;
    let frame = 0;
    let attempts = 0;
    let prepared = false;

    const report = (outcome: SearchArrivalOutcome) => {
      if (cancelled) return;
      cancelled = true;
      onHandledRef.current(arrival, outcome);
    };

    const attempt = () => {
      if (cancelled) return;


      if (modalIsOpen()) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      if (missing) {
        report('missing');
        return;
      }
      if (!prepared) {
        prepared = true;
        prepareRef.current?.(arrival);
      }
      let target: HTMLElement | null = null;
      try {
        target = document.querySelector<HTMLElement>(selectorRef.current(arrival));
      } catch {
        target = null;
      }
      const usable =
        target &&
        target.getClientRects().length > 0 &&
        !target.closest('[inert]');
      if (target && usable) {
        const height = target.getBoundingClientRect().height;
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        target.scrollIntoView({
          block: searchArrivalScrollBlock(height, viewportHeight),
          inline: 'nearest',
        });
        target.focus({ preventScroll: true });
        if (document.activeElement === target) {
          report('found');
          return;
        }
      }
      attempts += 1;

      if (attempts < 24) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      report('missing');
    };

    frame = requestAnimationFrame(attempt);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [arrival, ready, missing]);
}
