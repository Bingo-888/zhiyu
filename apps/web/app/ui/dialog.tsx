'use client';

import {
  useEffect,
  useId,
  useRef,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { usePresence } from './use-presence';
import { IconButton } from './button';
import { CloseIcon } from './icons';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type DialogProps = {
  /** Requested open state; content stays rendered during the exit phase. */
  open: boolean;
  title: string;
  onRequestClose: () => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  busy?: boolean;
  children: ReactNode;
  actions?: ReactNode;
  describedBy?: string;
  /** Trigger captured by the caller (for example a card action); otherwise the active element is remembered. */
  returnFocusTo?: HTMLElement | null;
  /** Called once the exit finished and the dialog is fully closed. */
  onClosed?: () => void;
};

/**
 * Shared product dialog. Built on the native modal `<dialog>` so the rest of
 * the page is inert, Tab stays inside and Escape is delivered as `cancel`;
 * open/exit run through the shared interruptible presence controller.
 * Rounded style on narrow screens becomes a bottom sheet with a handle and
 * safe-area padding; everything else is a centered dialog.
 */
export function Dialog({
  open,
  title,
  onRequestClose,
  onSubmit,
  busy = false,
  children,
  actions,
  describedBy,
  returnFocusTo,
  onClosed,
}: DialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const previousPhaseRef = useRef<'closed' | 'open' | 'exiting'>('closed');
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const returnFocusRef = useRef(returnFocusTo);
  returnFocusRef.current = returnFocusTo;
  const { phase } = usePresence('modal', open);

  // Remember where focus came from before the top layer took it. If the
  // dialog reopens during its exit, keep the original trigger.
  useEffect(() => {
    if (open && triggerRef.current === null) {
      triggerRef.current =
        returnFocusRef.current ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
  }, [open]);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = phase;
    if (phase === 'closed') {
      if (previous === 'closed') return;
      if (node.open) node.close();
      const trigger = triggerRef.current;
      triggerRef.current = null;
      queueMicrotask(() => {
        if (trigger && trigger.isConnected) trigger.focus();
        else {
          const fallback =
            document.querySelector<HTMLElement>('#main-content h1') ??
            document.getElementById('main-content');
          if (fallback) {
            if (!fallback.hasAttribute('tabindex')) fallback.setAttribute('tabindex', '-1');
            fallback.focus();
          }
        }
      });
      onClosedRef.current?.();
      return;
    }
    if (!node.open) node.showModal();
    node.dataset.phase = phase;
    if (phase === 'open') {
      const target =
        node.querySelector<HTMLElement>('input, select, textarea, [data-autofocus]') ??
        Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).find(
          (element) => element.getClientRects().length > 0,
        );
      target?.focus();
      if (target instanceof HTMLInputElement && target.type !== 'checkbox') target.select?.();
    }
  }, [phase]);

  function handleCancel(event: React.SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
    if (!busy) onRequestClose();
  }

  function handleBackdropClick(event: ReactMouseEvent<HTMLDialogElement>) {
    if (event.target === dialogRef.current && !busy) onRequestClose();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return;
    const node = dialogRef.current;
    if (!node) return;
    const focusable = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (element) => element.getClientRects().length > 0,
    );
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !node.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !node.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="ui-dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      data-phase={phase}
      onCancel={handleCancel}
      onClick={handleBackdropClick}
      onKeyDown={handleKeyDown}
    >
      {phase !== 'closed' && (
        <form
          className="ui-dialog-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit?.(event);
          }}
        >
          <span className="ui-dialog-handle" aria-hidden="true" />
          <header className="ui-dialog-header">
            <h2 id={titleId} className="ui-dialog-title">
              {title}
            </h2>
            <IconButton
              label={`关闭${title}`}
              className="ui-dialog-close"
              onClick={() => {
                if (!busy) onRequestClose();
              }}
              disabled={busy}
            >
              <CloseIcon width={20} height={20} />
            </IconButton>
          </header>
          <div className="ui-dialog-body">{children}</div>
          {actions && <footer className="ui-dialog-actions">{actions}</footer>}
        </form>
      )}
    </dialog>
  );
}
