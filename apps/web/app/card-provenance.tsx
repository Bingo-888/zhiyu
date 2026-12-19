'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Workspace } from '@zhiyu/storage';
import { getWebRepository } from './lib/storage';
import { SourceReaderHost } from './source-reader-host';
import { Button } from './ui/button';

type Source = Workspace['sources'][number];

type ProvenanceResult =
  | {
      status: 'available';
      projectId: string;
      cardId: string;
      annotationId: string;
      source: Source;
    }
  | {
      status: 'unavailable';
      projectId: string;
      cardId: string;
      reason: 'not-linked' | 'removed';
    };

type ProvenanceRepository = {
  getCardProvenance(projectId: string, cardId: string): Promise<ProvenanceResult>;
};

type ReaderOverlay = {
  source: Source;
  annotationId: string;
  attempt: number;
};

const UNAVAILABLE_MESSAGE = '原文摘录或资料已移除，卡片仍保留';
const READ_FAILURE_MESSAGE = '暂时无法读取原文出处，请重试。';

async function resolveProvenance(projectId: string, cardId: string): Promise<ProvenanceResult> {
  const repo = await getWebRepository() as unknown as ProvenanceRepository;
  if (typeof repo.getCardProvenance !== 'function') {
    throw new Error('getCardProvenance unavailable');
  }
  const result = await repo.getCardProvenance(projectId, cardId);
  if (!result || (result.status !== 'available' && result.status !== 'unavailable')) {
    throw new Error('invalid provenance result');
  }
  return result;
}

/**
 * Low-weight provenance control for cards that carry a real source_annotation_id.
 * Ordinary cards never render this component; no background per-card lookups are issued.
 */
export function CardProvenance({
  projectId,
  cardId,
  annotationId,
  disabled = false,
  fallbackElement,
}: {
  projectId: string;
  cardId: string;
  annotationId?: string | null;
  disabled?: boolean;
  fallbackElement?: () => HTMLElement | null;
}) {
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [overlay, setOverlay] = useState<ReaderOverlay | null>(null);
  const [readerAnnouncement, setReaderAnnouncement] = useState('');
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fallbackRef = useRef(fallbackElement);
  fallbackRef.current = fallbackElement;
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      busyRef.current = false;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, []);

  const focusLater = useCallback((target: 'trigger' | 'fallback') => {
    if (!mountedRef.current) return;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      if (!mountedRef.current) return;
      const element = target === 'trigger' ? buttonRef.current : fallbackRef.current?.();
      if (element && element.isConnected) element.focus({ preventScroll: true });
    });
  }, []);

  const handleOpen = useCallback(async () => {
    if (!annotationId || busyRef.current || disabled || unavailable) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setReaderAnnouncement('');
    const request = ++requestRef.current;
    try {
      const result = await resolveProvenance(projectId, cardId);
      if (!mountedRef.current || request !== requestRef.current) return;
      if (result.projectId !== projectId || result.cardId !== cardId) {
        setError(READ_FAILURE_MESSAGE);
        return;
      }
      if (result.status === 'unavailable') {
        setUnavailable(true);
        focusLater('fallback');
        return;
      }
      if (!result.annotationId || !result.source) {
        setError(READ_FAILURE_MESSAGE);
        return;
      }
      setOverlay({
        source: result.source,
        annotationId: result.annotationId,
        attempt: 1,
      });
    } catch {
      if (mountedRef.current && request === requestRef.current) setError(READ_FAILURE_MESSAGE);
    } finally {
      if (mountedRef.current && request === requestRef.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, [annotationId, busyRef, cardId, disabled, focusLater, projectId, unavailable]);

  const handleReaderClose = useCallback(async () => {
    setOverlay(null);
    setReaderAnnouncement('');
    busyRef.current = true;
    setBusy(true);
    setError('');
    const request = ++requestRef.current;
    try {
      const result = await resolveProvenance(projectId, cardId);
      if (!mountedRef.current || request !== requestRef.current) return;
      if (result.projectId !== projectId || result.cardId !== cardId) {
        setError(READ_FAILURE_MESSAGE);
        focusLater('trigger');
        return;
      }
      if (result.status === 'unavailable') {
        setUnavailable(true);
        focusLater('fallback');
        return;
      }
      focusLater('trigger');
    } catch {
      if (mountedRef.current && request === requestRef.current) {
        setError(READ_FAILURE_MESSAGE);
        focusLater('trigger');
      }
    } finally {
      if (mountedRef.current && request === requestRef.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, [cardId, focusLater, projectId]);

  const handleReaderRetry = useCallback(() => {
    setOverlay((current) => (current ? { ...current, attempt: current.attempt + 1 } : current));
  }, []);
  const closeReader = useCallback(() => {
    void handleReaderClose();
  }, [handleReaderClose]);

  if (!annotationId) return null;

  return (
    <>
      <div
        className="card-provenance"
        data-provenance-root="true"
        data-provenance-state={unavailable ? 'unavailable' : busy ? 'busy' : 'idle'}
      >
        {unavailable ? (
          <p
            className="card-provenance-message"
            role="status"
            aria-live="polite"
            data-provenance-unavailable="true"
          >
            {UNAVAILABLE_MESSAGE}
          </p>
        ) : (
          <>
            <Button
              ref={buttonRef}
              variant="text"
              className="card-provenance-action"
              data-provenance-action="true"
              data-card-id={cardId}
              busy={busy}
              busyLabel="正在核对原文…"
              disabled={disabled || Boolean(overlay)}
              onClick={() => void handleOpen()}
            >
              查看原文
            </Button>
            {error && (
              <span className="card-provenance-error" role="alert" data-provenance-error="true">
                {error}
              </span>
            )}
          </>
        )}
        {readerAnnouncement && (
          <span className="sr-only" role="status" aria-live="polite">
            {readerAnnouncement}
          </span>
        )}
      </div>
      {overlay && (
        <SourceReaderHost
          key={`${projectId}:${overlay.source.id}:${overlay.annotationId}:${overlay.attempt}`}
          source={overlay.source}
          project={projectId}
          attempt={overlay.attempt}
          openAnnotationId={overlay.annotationId}
          returnLabel="关闭原文"
          onClose={closeReader}
          onRetry={handleReaderRetry}
          onAnnounce={setReaderAnnouncement}
        />
      )}
    </>
  );
}
