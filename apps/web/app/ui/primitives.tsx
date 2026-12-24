'use client';

import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from './cx';

export type BadgeTone = 'neutral' | 'accent' | 'danger' | 'buoy';

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span className={cx('ui-badge', `ui-badge-${tone}`, className)} data-tone={tone}>
      {children}
    </span>
  );
}


export function Card({
  children,
  className,
  labelledBy,
  role,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  labelledBy?: string;
  role?: string;
} & Omit<
  ComponentPropsWithoutRef<'article'>,
  'children' | 'className' | 'aria-labelledby' | 'role'
>) {
  return (
    <article
      {...rest}
      className={cx('ui-card', className)}
      aria-labelledby={labelledBy}
      role={role}
    >
      {children}
    </article>
  );
}





export function TideProgress({ done, total }: { done: number; total: number }) {
  const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
  const safeDone = Math.min(Math.max(0, Math.floor(Number(done) || 0)), safeTotal);
  const percent = safeTotal > 0 ? Math.round((safeDone / safeTotal) * 100) : 0;
  const text = `已完成 ${safeDone} / ${safeTotal} 个任务点`;
  const valueText = safeTotal > 0 ? `${text}，${percent}%` : '还没有任务点（已完成 0 / 0）';
  const nodeLeft =
    safeTotal === 0 ? '7px' : percent <= 0 ? '7px' : percent >= 100 ? 'calc(100% - 7px)' : `${percent}%`;
  return (
    <div
      className="tide"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={safeTotal}
      aria-valuenow={safeDone}
      aria-valuetext={valueText}
      data-empty={safeTotal === 0 ? 'true' : undefined}
    >
      <div className="tide-track" aria-hidden="true">
        <span className="tide-fill" style={{ width: `${percent}%` }} />
        {safeTotal > 0 && <span className="tide-node" style={{ left: nodeLeft }} />}
      </div>
      <p className="tide-text">
        <span className="tide-label">{text}</span>
        {safeTotal > 0 ? (
          <span className="tide-percent tabular">{percent}%</span>
        ) : (
          <span className="tide-note">还没有任务点</span>
        )}
      </p>
    </div>
  );
}
