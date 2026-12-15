'use client';

import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

export type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  id: string;
  label: string;
  error?: string;
  hint?: string;
};

/** Shared text field: label, optional hint and an inline error linked for assistive tech. */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { id, label, error, hint, ...rest },
  ref,
) {
  const describedBy =
    [hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <FieldFrame id={id} label={label} error={error} hint={hint}>
      <input
        {...rest}
        ref={ref}
        id={id}
        className="ui-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
    </FieldFrame>
  );
});

function FieldFrame({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="ui-field" data-invalid={error ? 'true' : undefined}>
      <label className="ui-field-label" htmlFor={id}>
        {label}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="ui-field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="ui-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export type TextAreaFieldProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> & {
  id: string;
  label: string;
  error?: string;
  hint?: string;
};

export const TextAreaField = forwardRef<HTMLTextAreaElement, TextAreaFieldProps>(
  function TextAreaField({ id, label, error, hint, ...rest }, ref) {
    const describedBy =
      [hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined]
        .filter(Boolean)
        .join(' ') || undefined;
    return (
      <FieldFrame id={id} label={label} error={error} hint={hint}>
        <textarea
          {...rest}
          ref={ref}
          id={id}
          className="ui-input ui-textarea"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
      </FieldFrame>
    );
  },
);

export type SelectFieldProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> & {
  id: string;
  label: string;
  error?: string;
  hint?: string;
};

export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(
  function SelectField({ id, label, error, hint, ...rest }, ref) {
    const describedBy =
      [hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined]
        .filter(Boolean)
        .join(' ') || undefined;
    return (
      <FieldFrame id={id} label={label} error={error} hint={hint}>
        <select
          {...rest}
          ref={ref}
          id={id}
          className="ui-input ui-select"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
      </FieldFrame>
    );
  },
);
