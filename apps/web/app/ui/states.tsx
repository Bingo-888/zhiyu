'use client';

import type { ReactNode } from 'react';
import { Button } from './button';
import { AlertCircleIcon, ProjectsIcon, RefreshIcon } from './icons';

/** 加载状态：具名文字 + 低对比骨架，Shimmer 在减弱动效下由全局规则停止。 */
export function LoadingState({ label, cards = 3 }: { label: string; cards?: number }) {
  return (
    <div className="ui-state-loading" role="status" aria-live="polite" aria-busy="true">
      <p className="ui-state-loading-label">{label}</p>
      <div className="projects-grid" aria-hidden="true">
        {Array.from({ length: cards }, (_, index) => (
          <div key={index} className="ui-card ui-skeleton-card">
            <span className="ui-skeleton ui-skeleton-title" />
            <span className="ui-skeleton ui-skeleton-line" />
            <span className="ui-skeleton ui-skeleton-track" />
            <span className="ui-skeleton ui-skeleton-line short" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <section className="ui-card ui-state ui-empty-state" aria-label={title}>
      <span className="ui-empty-mark" aria-hidden="true">
        <ProjectsIcon width={32} height={32} />
      </span>
      <h2 className="ui-state-title">{title}</h2>
      <p className="ui-state-description">{description}</p>
      {action && <div className="ui-state-action">{action}</div>}
    </section>
  );
}

export function ErrorState({
  title,
  message,
  onRetry,
  retryLabel = '重试',
}: {
  title: string;
  message: string;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <section className="ui-card ui-state ui-error-state" role="alert">
      <span className="ui-error-mark" aria-hidden="true">
        <AlertCircleIcon width={28} height={28} />
      </span>
      <h2 className="ui-state-title">{title}</h2>
      {message && <p className="ui-state-description">{message}</p>}
      <div className="ui-state-action">
        <Button variant="secondary" icon={<RefreshIcon width={18} height={18} />} onClick={onRetry}>
          {retryLabel}
        </Button>
      </div>
    </section>
  );
}
