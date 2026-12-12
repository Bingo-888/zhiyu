'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatStorageBytes,
  ORPHAN_CATEGORY_LABELS,
  type StorageSummary,
} from '@zhiyu/storage';
import { getWebRepository } from '../lib/storage';

export function StorageSettings() {
  const [summary, setSummary] = useState<StorageSummary | null>(null);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mountedRef = useRef(true);

  const refreshSummary = useCallback(async (isActive: () => boolean = () => mountedRef.current) => {
    try {
      const repo = await getWebRepository();
      const nextSummary = await repo.getStorageSummary();
      if (!isActive()) return;
      setSummary(nextSummary);
      setError('');
    } catch (err) {
      if (!isActive()) return;
      setError(err instanceof Error ? err.message : '无法读取本地存储用量');
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void refreshSummary(() => active);
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [refreshSummary]);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (confirmOpen) {
      if (!node.open) node.showModal();
    } else if (node.open) {
      node.close();
    }
  }, [confirmOpen]);

  async function handleCleanup() {
    if (busy) return;
    setBusy(true);
    try {
      const repo = await getWebRepository();
      const result = await repo.cleanupOrphans();
      const nextSummary = await repo.getStorageSummary();
      if (!mountedRef.current) return;
      setSummary(nextSummary);
      setConfirmOpen(false);
      setStatusMessage(`已清理 ${result.orphans.total} 项残留数据`);
      setError('');
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : '清理残留数据失败');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  const orphanItems = summary
    ? ORPHAN_CATEGORY_LABELS.filter(([key]) => summary.orphans.counts[key] > 0)
    : [];

  return (
    <div className="storage-panel">
      <div className="storage-header-actions">
        <button
          type="button"
          className="button"
          onClick={() => void refreshSummary()}
          disabled={busy}
        >
          刷新统计
        </button>
      </div>

      {statusMessage && <p role="status" className="status-banner">{statusMessage}</p>}
      {error && <p role="alert" className="danger-text">{error}</p>}

      {!summary ? (
        <p className="muted smaller">正在统计存储用量…</p>
      ) : (
        <>
          <dl className="stat-grid">
            <div className="stat">
              <dt>已用空间</dt>
              <dd>{formatStorageBytes(summary.usageBytes)}</dd>
            </div>
            <div className="stat">
              <dt>数据库</dt>
              <dd>{formatStorageBytes(summary.databaseBytes)}</dd>
            </div>
            <div className="stat">
              <dt>资料与封面</dt>
              <dd>
                {summary.files.sources.count} 份资料 · {summary.files.covers.count} 张封面 ·{' '}
                {formatStorageBytes(summary.files.sources.bytes + summary.files.covers.bytes)}
              </dd>
            </div>
            <div className="stat">
              <dt>学习记录</dt>
              <dd>
                {summary.counts.projects} 个项目 · {summary.counts.chapters} 个章节 ·{' '}
                {summary.counts.taskPoints} 个任务点
              </dd>
            </div>
            <div className="stat">
              <dt>练习与对话</dt>
              <dd>
                {summary.counts.cards} 张卡片 · {summary.counts.quizzes} 个测验 ·{' '}
                {summary.counts.conversations} 条对话 · {summary.counts.annotations} 条标注
              </dd>
            </div>
          </dl>

          {summary.orphans.total > 0 ? (
            <div className="storage-residue">
              <p className="danger-text">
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
              <button
                type="button"
                className="button danger"
                onClick={() => setConfirmOpen(true)}
                disabled={busy}
              >
                清理残留
              </button>
            </div>
          ) : (
            <p className="muted smaller">没有发现已删除项目遗留的数据。</p>
          )}
        </>
      )}

      <dialog
        ref={dialogRef}
        className="surface modal"
        aria-labelledby="cleanup-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!busy) setConfirmOpen(false);
        }}
      >
        {confirmOpen && summary && (
          <div className="modal-form">
            <h2 id="cleanup-dialog-title">清理存储残留</h2>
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
            <div className="modal-actions">
              <button
                type="button"
                className="button"
                onClick={() => setConfirmOpen(false)}
                disabled={busy}
              >
                取消
              </button>
              <button
                type="button"
                className="button danger"
                onClick={() => void handleCleanup()}
                disabled={busy}
              >
                清理
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
