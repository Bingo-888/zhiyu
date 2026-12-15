'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ORPHAN_CATEGORY_LABELS,
  formatStorageBytes,
  storageBreakdown,
  type SettingsLoadState,
  type StorageSummary,
} from '@zhiyu/storage';
import { getWebRepository } from '../lib/storage';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import {
  AlertCircleIcon,
  CheckCircleIcon,
  RefreshIcon,
} from '../ui/icons';
import { Badge } from '../ui/primitives';
import { ErrorState, LoadingState } from '../ui/states';

export function StorageSettings({
  summary,
  loadState,
  loadError,
  onRefresh,
}: {
  summary: StorageSummary | null;
  loadState: SettingsLoadState;
  loadError: string;
  onRefresh: (options?: { silent?: boolean }) => Promise<StorageSummary | null>;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupError, setCleanupError] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    setStatusMessage('');
    const next = await onRefresh({ silent: Boolean(summary) });
    if (!mountedRef.current) return;
    setRefreshing(false);
    if (next) setStatusMessage('存储统计已刷新');
  }

  async function confirmCleanup() {
    if (cleanupBusy || !summary) return;
    setCleanupBusy(true);
    setCleanupError('');
    setStatusMessage('');
    try {
      const repo = await getWebRepository();
      const result = await repo.cleanupOrphans();
      if (!mountedRef.current) return;
      setCleanupOpen(false);
      setStatusMessage(`已清理 ${result.orphans.total} 项残留数据`);
      await onRefresh({ silent: true });
    } catch (cause) {
      if (!mountedRef.current) return;
      setCleanupError(cause instanceof Error ? cause.message : '清理残留数据失败');
    } finally {
      if (mountedRef.current) setCleanupBusy(false);
    }
  }

  if (!summary && loadState === 'loading') {
    return <LoadingState label="正在统计存储用量…" cards={1} />;
  }
  if (!summary && loadState === 'error') {
    return (
      <ErrorState
        title="无法读取本地存储用量"
        message={loadError}
        onRetry={() => void refresh()}
        retryLabel="重试统计"
      />
    );
  }
  if (!summary) return null;

  const breakdown = storageBreakdown(summary);
  const orphanItems = ORPHAN_CATEGORY_LABELS.filter(
    ([key]) => summary.orphans.counts[key] > 0,
  );
  const segmentLabel = breakdown.segments
    .map((segment) => `${segment.label} ${segment.percent}%`)
    .join('，');

  return (
    <div className="settings-stack storage-panel">
      <section className="settings-card" aria-labelledby="storage-overview-title">
        <div className="settings-card-head">
          <div>
            <h3 id="storage-overview-title">本地存储概览</h3>
            <p>统计来自当前浏览器或设备的真实本地用量；刷新会重新读取数据库与文件。</p>
          </div>
          <Button
            variant="secondary"
            icon={<RefreshIcon width={18} height={18} />}
            busy={refreshing}
            busyLabel="正在刷新…"
            onClick={() => void refresh()}
          >
            刷新统计
          </Button>
        </div>

        {statusMessage && (
          <p role="status" aria-live="polite" className="settings-banner settings-banner-success">
            {statusMessage}
          </p>
        )}
        {loadState === 'error' && (
          <div className="ui-inline-error" role="alert">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} />
              <span>{loadError || '无法读取本地存储用量'}</span>
            </span>
            <Button variant="secondary" onClick={() => void refresh()}>
              重试
            </Button>
          </div>
        )}

        <dl className="settings-stat-grid storage-stats">
          <div className="stat-card">
            <dt>已用空间</dt>
            <dd>{formatStorageBytes(breakdown.totalBytes)}</dd>
          </div>
          <div className="stat-card">
            <dt>配额比例</dt>
            <dd>
              {breakdown.quotaBytes > 0
                ? `${breakdown.quotaPercent}% · ${formatStorageBytes(breakdown.totalBytes)} / ${formatStorageBytes(breakdown.quotaBytes)}`
                : '配额暂不可用'}
            </dd>
          </div>
          <div className="stat-card">
            <dt>数据库</dt>
            <dd>{formatStorageBytes(summary.databaseBytes)}</dd>
          </div>
          <div className="stat-card">
            <dt>学习记录</dt>
            <dd>
              {summary.counts.projects} 个项目 · {summary.counts.chapters} 个章节 ·{' '}
              {summary.counts.taskPoints} 个任务点
            </dd>
          </div>
          <div className="stat-card">
            <dt>练习与对话</dt>
            <dd>
              {summary.counts.cards} 张卡片 · {summary.counts.quizzes} 个测验 ·{' '}
              {summary.counts.conversations} 条对话 · {summary.counts.annotations} 条标注
            </dd>
          </div>
        </dl>

        {breakdown.quotaBytes > 0 && (
          <div className="storage-quota" data-over-quota={breakdown.overQuota ? 'true' : undefined}>
            <div className="storage-quota-head">
              <span>配额使用</span>
              <span className="tabular">
                {breakdown.quotaPercent}% · 剩余 {formatStorageBytes(breakdown.remainingBytes)}
              </span>
            </div>
            <div
              className="storage-quota-track"
              role="progressbar"
              aria-label="本地存储配额使用比例"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={breakdown.quotaPercent}
              aria-valuetext={`已使用 ${breakdown.quotaPercent}%`}
            >
              <span
                className="storage-quota-fill"
                style={{ width: `${breakdown.quotaPercent}%` }}
              />
            </div>
            {breakdown.overQuota && (
              <p className="settings-danger-note">当前用量已超过浏览器报告的配额。</p>
            )}
          </div>
        )}
      </section>

      <section className="settings-card" aria-labelledby="storage-breakdown-title">
        <div className="settings-card-head">
          <div>
            <h3 id="storage-breakdown-title">空间分解</h3>
            <p>数字、图例与分段条共同说明资料、封面和其他数据的占比。</p>
          </div>
          <Badge>{breakdown.empty ? '空' : '已统计'}</Badge>
        </div>
        <div
          className="storage-segments"
          role="img"
          aria-label={`存储组成：${segmentLabel}`}
          data-empty={breakdown.empty ? 'true' : undefined}
        >
          {breakdown.segments.map((segment) => (
            <span
              key={segment.id}
              className={`storage-segment storage-segment-${segment.id}`}
              data-segment={segment.id}
              style={{ width: `${segment.percent}%` }}
            />
          ))}
        </div>
        <ul className="storage-legend" aria-label="存储分项图例">
          {breakdown.segments.map((segment) => (
            <li key={segment.id} className="storage-legend-item">
              <span
                className={`storage-swatch storage-segment-${segment.id}`}
                data-legend={segment.id}
                aria-hidden="true"
              />
              <span className="storage-legend-label">
                {segment.label}
                {segment.count !== null ? `（${segment.count} 项）` : '（数据库及运行数据）'}
              </span>
              <span className="storage-legend-value tabular">
                {formatStorageBytes(segment.bytes)} · {segment.percent}%
              </span>
            </li>
          ))}
        </ul>
        {breakdown.empty && (
          <p className="settings-empty-note">暂无可统计的本地数据。</p>
        )}
      </section>

      <section className="settings-card" aria-labelledby="storage-residue-title">
        <div className="settings-card-head">
          <div>
            <h3 id="storage-residue-title">残留数据</h3>
            <p>只检测不属于任何现存项目的旧记录、文件与失去归属的标注。</p>
          </div>
          {summary.orphans.total > 0 ? (
            <Badge tone="danger">{summary.orphans.total} 项</Badge>
          ) : (
            <Badge tone="accent">无残留</Badge>
          )}
        </div>
        {summary.orphans.total > 0 ? (
          <div className="storage-residue">
            <p className="settings-danger-note">
              发现 {summary.orphans.total} 项残留数据
              {summary.orphans.bytes > 0
                ? `，清理后可释放约 ${formatStorageBytes(summary.orphans.bytes)}`
                : ''}
              。
            </p>
            <ul className="summary-list">
              {orphanItems.map(([key, label]) => (
                <li key={key}>
                  {label} {summary.orphans.counts[key]} 项
                </li>
              ))}
            </ul>
            <div className="settings-card-actions">
              <Button
                variant="danger"
                disabled={refreshing || cleanupBusy}
                onClick={() => {
                  setCleanupError('');
                  setCleanupOpen(true);
                }}
              >
                清理残留
              </Button>
            </div>
          </div>
        ) : (
          <div className="settings-empty-note settings-clean-state">
            <CheckCircleIcon width={20} height={20} />
            <span>没有发现已删除项目遗留的数据。</span>
          </div>
        )}
      </section>

      <Dialog
        open={cleanupOpen}
        title="清理存储残留"
        busy={cleanupBusy}
        onRequestClose={() => {
          if (cleanupBusy) return;
          setCleanupOpen(false);
          setCleanupError('');
        }}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={cleanupBusy}
              onClick={() => {
                setCleanupOpen(false);
                setCleanupError('');
              }}
            >
              取消
            </Button>
            <Button
              variant="danger"
              busy={cleanupBusy}
              busyLabel="正在清理…"
              onClick={() => void confirmCleanup()}
            >
              {cleanupError ? '重试清理' : '清理'}
            </Button>
          </>
        }
      >
        <p>将删除以下不属于任何现存项目的数据：</p>
        <ul className="summary-list">
          {orphanItems.map(([key, label]) => (
            <li key={key}>
              {label} {summary.orphans.counts[key]} 项
            </li>
          ))}
        </ul>
        <p className="muted smaller">
          只清理残留记录、旧文件与失去归属的标注，现有项目的资料、卡片与对话不受影响。
        </p>
        {cleanupError && (
          <div className="ui-inline-error" role="alert">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} />
              <span>{cleanupError}</span>
            </span>
          </div>
        )}
      </Dialog>
    </div>
  );
}
