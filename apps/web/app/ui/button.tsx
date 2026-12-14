'use client';

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'danger' | 'dangerText';

function cx(...values: Array<string | undefined | false>): string {
  return values.filter(Boolean).join(' ');
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** While busy the button is disabled, shows a spinner and keeps its accessible name stable. */
  busy?: boolean;
  busyLabel?: string;
  block?: boolean;
  icon?: ReactNode;
};

/**
 * Shared Web button primitive: primary / secondary / text / danger / quiet-danger.
 * All variants keep the 44×44 hit area, visible focus ring and pressed feedback.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', busy = false, busyLabel, block = false, icon, className, children, disabled, type = 'button', 'aria-label': ariaLabel, ...rest },
  ref,
) {
  const stableLabel = busy
    ? (ariaLabel ?? (typeof children === 'string' ? children : undefined))
    : ariaLabel;
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={cx('ui-button', `ui-button-${variant}`, block && 'ui-button-block', busy && 'is-busy', className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      aria-label={stableLabel}
    >
      {busy ? (
        <>
          <span className="ui-spinner" aria-hidden="true" />
          <span aria-hidden="true">{busyLabel ?? children}</span>
        </>
      ) : (
        <>
          {icon}
          {children}
        </>
      )}
    </button>
  );
});

export type IconButtonProps = Omit<ButtonProps, 'children' | 'icon' | 'busy' | 'busyLabel' | 'block'> & {
  label: string;
  children: ReactNode;
};

/** Icon-only button: an accessible name is required, never inferred from the glyph. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, variant = 'text', className, children, title, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      aria-label={label}
      title={title ?? label}
      className={cx('ui-icon-button', `ui-button-${variant}`, className)}
    >
      {children}
    </button>
  );
});
