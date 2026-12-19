'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  BACKUP_FILE_EXTENSION,
  ORPHAN_CATEGORY_LABELS,
  formatStorageBytes,
  storageBreakdown,
  type BackupManifest,
  type SettingsLoadState,
  type StagedBackupArchive,
  type StorageSummary,
} from '@zhiyu/storage';
import { createOpfsBackupExportSink, type OpfsBackupExportSink } from '../lib/backup-files';
import {
  BACKUP_RECOVERY_BLOCKED_MESSAGE,
  getWebBackupService,
  getWebRepository,
  isBackupForwardRecoveryError,
} from '../lib/storage';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import {
  AlertCircleIcon,
  CheckCircleIcon,
  RefreshIcon,
} from '../ui/icons';
import { Badge } from '../ui/primitives';
import { ErrorState, LoadingState } from '../ui/states';

const RESTORE_SUCCESS_KEY = 'zhiyu:backup-restore-complete';
const GENERIC_EXPORT_ERROR = '无法生成整库备份。请确认本地存储可用后重试；当前数据未改动。';
const GENERIC_STAGE_ERROR =
  '无法读取这个备份文件。请确认它是完整、未损坏的 .zybk 整库备份后重试；当前数据未改动。';
const GENERIC_RESTORE_ERROR =
  '恢复未完成，当前数据未被替换。请重试或取消；如果问题持续出现，请重新选择备份文件。';

type BackupBusyKind = 'export' | 'stage' | 'restore' | 'discard';
type RowCountKey = keyof BackupManifest['database']['rowCounts'];

const BACKUP_COUNT_FIELDS: readonly (readonly [RowCountKey, string])[] = [
  ['projects', '项目'],
  ['chapters', '章节'],
  ['task_points', '任务点'],
  ['sources', '资料'],
  ['decks', '牌组'],
  ['cards', '卡片'],
  ['annotations', '摘录与标注'],
  ['quizzes', '测验'],
  ['quiz_questions', '题目'],
  ['quiz_submissions', '作答记录'],
  ['conversations', 'AI 对话'],
  ['messages', 'AI 消息'],
  ['settings', '设置项'],
];

function backupErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return '';
}

function describeStageFailure(error: unknown): string {
  const code = backupErrorCode(error);
  if (code === 'BACKUP_TOO_LARGE') {
    return '这个备份文件超过 1 GiB 上限，无法导入；当前数据未改动。';
  }
  if (code === 'BACKUP_EMPTY_MANAGED_FILE') {
    return '这个备份包含 0 字节的受管文件，当前版本不支持恢复；当前数据未改动。';
  }
  if (
    code === 'BACKUP_UNSUPPORTED_VERSION'
    || code === 'BACKUP_UNSUPPORTED_SCHEMA'
    || code === 'BACKUP_SCHEMA_MISMATCH'
  ) {
    return '这个备份来自不兼容的版本，当前版本无法恢复；当前数据未改动。';
  }
  return GENERIC_STAGE_ERROR;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

function backupTimestamp(date: Date): string {
  return [
    date.getFullYear(),
    twoDigits(date.getMonth() + 1),
    twoDigits(date.getDate()),
  ].join('') + '-' + [
    twoDigits(date.getHours()),
    twoDigits(date.getMinutes()),
    twoDigits(date.getSeconds()),
  ].join('');
}

function localBackupTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '时间未知';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function BackupPreviewDetails({
  manifest,
  fileName,
  fileSize,
  variant,
}: {
  manifest: BackupManifest;
  fileName: string;
  fileSize: number;
  variant: 'card' | 'dialog';
}) {
  return (
    <div className="backup-preview" data-backup-preview={variant}>
      <div className="backup-preview-head">
        <strong>已校验的备份预览</strong>
        <span>尚未改动当前数据</span>
      </div>
      <dl className="backup-preview-grid">
        <div className="backup-fact backup-fact-wide">
          <dt>归档文件</dt>
          <dd data-backup-preview-filename="true">{fileName}</dd>
        </div>
        <div className="backup-fact">
          <dt>归档创建时间</dt>
          <dd data-backup-preview-created="true">{localBackupTime(manifest.createdAt)}</dd>
        </div>
        <div className="backup-fact">
          <dt>应用 / 数据库</dt>
          <dd data-backup-preview-version="true">
            知屿 {manifest.appVersion} · schema v{manifest.schemaVersion}
          </dd>
        </div>
        <div className="backup-fact">
          <dt>归档大小</dt>
          <dd>{formatStorageBytes(fileSize)}</dd>
        </div>
        <div className="backup-fact">
          <dt>受管文件</dt>
          <dd>
            <span data-backup-preview-file-count="true">{manifest.files.length}</span> 个 ·{' '}
            <span data-backup-preview-file-bytes="true">{formatStorageBytes(manifest.fileBytes)}</span>
          </dd>
        </div>
      </dl>
      <dl className="backup-count-grid" aria-label="备份中的真实数据行数">
        {BACKUP_COUNT_FIELDS.map(([key, label]) => (
          <div key={key} className="backup-count">
            <dt>{label}</dt>
            <dd data-backup-row-count={key}>{manifest.database.rowCounts[key]}</dd>
          </div>
        ))}
      </dl>
      <p className="backup-note">
        归档是未加密、未压缩的明文文件，包含学习资料、摘录与 AI 对话文本；校验只能发现损坏，不能证明来源可信。
        恢复会覆盖当前全部数据且不会合并；模型接口、密钥和本机外观保留在此设备。
      </p>
    </div>
  );
}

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
  const [backupBusyKind, setBackupBusyKind] = useState<BackupBusyKind | null>(null);
  const [exportStatus, setExportStatus] = useState('');
  const [exportError, setExportError] = useState('');
  const [stageError, setStageError] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [staged, setStaged] = useState<StagedBackupArchive | null>(null);
  const [stagedInfo, setStagedInfo] = useState<{
    fileName: string;
    fileSize: number;
    manifest: BackupManifest;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [recoveryBlocked, setRecoveryBlocked] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState(false);
  const mountedRef = useRef(true);
  const backupBusyRef = useRef(false);
  const stagedRef = useRef<StagedBackupArchive | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const restoredNoticeRef = useRef<HTMLParagraphElement>(null);
  const backupBusy = backupBusyKind !== null;
  const restoreBusy = backupBusyKind === 'restore';

  useEffect(() => {
    mountedRef.current = true;
    try {
      if (sessionStorage.getItem(RESTORE_SUCCESS_KEY) === '1') {
        sessionStorage.removeItem(RESTORE_SUCCESS_KEY);
        setRestoreNotice(true);
      }
    } catch {
      // The restored data is already safe; the notice is a progressive enhancement.
    }
    return () => {
      mountedRef.current = false;
      if (!backupBusyRef.current && stagedRef.current) {
        const abandoned = stagedRef.current;
        stagedRef.current = null;
        void abandoned.staging.discard().catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    if (!restoreNotice || !summary) return;
    const node = restoredNoticeRef.current;
    if (!node) return;
    const bringIntoView = () => {
      node.scrollIntoView({ block: 'center', inline: 'nearest' });
      node.focus({ preventScroll: true });
    };
    bringIntoView();
    const frame = requestAnimationFrame(bringIntoView);
    return () => cancelAnimationFrame(frame);
  }, [restoreNotice, summary]);

  function endBackup() {
    backupBusyRef.current = false;
    if (mountedRef.current) setBackupBusyKind(null);
  }

  function beginBackup(kind: Exclude<BackupBusyKind, 'discard'>): boolean {
    if (backupBusyRef.current || refreshing || cleanupBusy || recoveryBlocked) return false;
    backupBusyRef.current = true;
    setBackupBusyKind(kind);
    return true;
  }

  async function refresh() {
    if (refreshing || cleanupBusy || backupBusyRef.current || recoveryBlocked) return;
    setRefreshing(true);
    setStatusMessage('');
    const next = await onRefresh({ silent: Boolean(summary) });
    if (!mountedRef.current) return;
    setRefreshing(false);
    if (next) setStatusMessage('存储统计已刷新');
  }

  async function confirmCleanup() {
    if (cleanupBusy || backupBusyRef.current || recoveryBlocked || !summary) return;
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

  async function discardStagedState() {
    if (backupBusyRef.current) return;
    const current = stagedRef.current;
    stagedRef.current = null;
    if (mountedRef.current) {
      setStaged(null);
      setConfirmOpen(false);
      setConfirmChecked(false);
      setRestoreError('');
    }
    if (!current) return;
    backupBusyRef.current = true;
    if (mountedRef.current) setBackupBusyKind('discard');
    try {
      await current.staging.discard();
    } catch {
      if (mountedRef.current) setStageError('临时恢复文件未能清理，请重新加载页面。');
    } finally {
      backupBusyRef.current = false;
      if (mountedRef.current) setBackupBusyKind(null);
    }
  }

  async function exportBackup() {
    if (!beginBackup('export')) return;
    setExportError('');
    setExportStatus('');
    let exportSink: OpfsBackupExportSink | null = null;
    try {
      const service = await getWebBackupService();
      if (!mountedRef.current) return;
      exportSink = createOpfsBackupExportSink();
      const result = await service.exportBackup(exportSink.sink);
      if (!mountedRef.current) return;
      const file = await exportSink.toFile();
      if (!mountedRef.current) return;
      const filename = `zhiyu-backup-${backupTimestamp(new Date())}${BACKUP_FILE_EXTENSION}`;
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      const cleanupSink = exportSink;
      exportSink = null;
      const testDelay = typeof window !== 'undefined'
        ? window.__zhiyuBackupTestHooks?.exportCleanupDelayMs
        : undefined;
      const cleanupDelay = typeof testDelay === 'number' && Number.isFinite(testDelay) && testDelay >= 500
        ? Math.min(testDelay, 60_000)
        : 60_000;
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
        void cleanupSink.discard().catch(() => undefined);
      }, cleanupDelay);
      setExportStatus(
        `已发起下载：${filename}（${formatStorageBytes(result.bytesWritten)}，`
        + `${result.manifest.files.length} 个受管文件）。请在浏览器下载中确认；应用不知道最终保存位置。`,
      );
    } catch {
      if (mountedRef.current) setExportError(GENERIC_EXPORT_ERROR);
    } finally {
      if (exportSink) {
        const abandoned = exportSink;
        exportSink = null;
        try {
          await abandoned.discard();
        } catch {
          // The temp archive lives only in isolated work storage and can be swept on a later startup.
        }
      }
      endBackup();
    }
  }

  async function handleBackupFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    if (refreshing || cleanupBusy || recoveryBlocked || backupBusyRef.current) return;
    if (stagedRef.current) await discardStagedState();
    if (!mountedRef.current) return;
    if (!beginBackup('stage')) return;
    setStageError('');
    setExportError('');
    setRestoreError('');
    try {
      const service = await getWebBackupService();
      const source = {
        size: file.size,
        read: async (offset: number, length: number): Promise<Uint8Array> => {
          const buffer = await file.slice(offset, offset + length).arrayBuffer();
          return new Uint8Array(buffer);
        },
      };
      const result = await service.stageBackupArchive(source);
      if (!mountedRef.current) {
        await result.staging.discard().catch(() => undefined);
        return;
      }
      stagedRef.current = result;
      setStaged(result);
      setStagedInfo({
        fileName: file.name || `backup${BACKUP_FILE_EXTENSION}`,
        fileSize: file.size,
        manifest: result.manifest,
      });
      setConfirmChecked(false);
      setConfirmOpen(false);
      setRestoreError('');
    } catch (cause) {
      if (mountedRef.current) setStageError(describeStageFailure(cause));
    } finally {
      endBackup();
    }
  }

  function openRestoreDialog() {
    if (!stagedRef.current || backupBusyRef.current || refreshing || cleanupBusy || recoveryBlocked) return;
    setRestoreError('');
    setConfirmChecked(false);
    setConfirmOpen(true);
  }

  async function settleForwardRecovery() {
    stagedRef.current = null;
    if (mountedRef.current) {
      setStaged(null);
      setConfirmOpen(false);
      setConfirmChecked(false);
      setRestoreError('');
      setRecoveryBlocked(true);
    }
    endBackup();
  }

  async function confirmRestore() {
    if (
      !confirmChecked
      || !stagedRef.current
      || backupBusyRef.current
      || refreshing
      || cleanupBusy
      || recoveryBlocked
    ) return;
    const current = stagedRef.current;
    backupBusyRef.current = true;
    setBackupBusyKind('restore');
    setRestoreError('');
    try {
      const service = await getWebBackupService();
      await service.restoreBackup(current);
    } catch (cause) {
      if (isBackupForwardRecoveryError(cause)) {
        // The database transaction may already be committed. Staging is the durable journal;
        // never treat cancel/discard as rollback in this branch.
        await settleForwardRecovery();
        return;
      }
      if (mountedRef.current) {
        setRestoreError(GENERIC_RESTORE_ERROR);
      } else {
        stagedRef.current = null;
        void current.staging.discard().catch(() => undefined);
      }
      endBackup();
      return;
    }
    try {
      sessionStorage.setItem(RESTORE_SUCCESS_KEY, '1');
    } catch {
      // Reload still refreshes all in-memory data; the banner is optional.
    }
    if (mountedRef.current) setRestoreError('');
    try {
      window.location.reload();
    } catch {
      if (mountedRef.current) {
        setRestoreError('备份已恢复。请重新加载页面以载入恢复后的数据。');
      }
      endBackup();
    }
  }

  if (!summary && loadState === 'loading') {
    return <LoadingState label="正在统计存储用量…" cards={1} />;
  }
  if (!summary && loadState === 'error') {
    const recoveryBlockedOnLoad = loadError === BACKUP_RECOVERY_BLOCKED_MESSAGE;
    return (
      <ErrorState
        title={recoveryBlockedOnLoad ? '恢复尚未完成' : '无法读取本地存储用量'}
        message={loadError}
        onRetry={() => {
          if (recoveryBlockedOnLoad) window.location.reload();
          else void refresh();
        }}
        retryLabel={recoveryBlockedOnLoad ? '重新加载页面' : '重试统计'}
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
      {restoreNotice && (
        <p
          ref={restoredNoticeRef}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          tabIndex={-1}
          className="settings-banner settings-banner-success backup-restored-banner"
          data-backup-restored-notice="true"
        >
          已从备份恢复，当前页面已重新加载。
        </p>
      )}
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
            disabled={cleanupBusy || backupBusy || recoveryBlocked}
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

      <section
        className="settings-card backup-card"
        aria-labelledby="storage-backup-title"
        data-backup-card="true"
      >
        <div className="settings-card-head">
          <div>
            <h3 id="storage-backup-title">整库备份与恢复</h3>
            <p>把学习记录与受管文件打包成可在本机导入校验的归档；恢复前先预览，不会合并两套数据。</p>
          </div>
          <Badge tone={recoveryBlocked ? 'danger' : 'neutral'}>
            {recoveryBlocked ? '需要继续恢复' : '仅本机操作'}
          </Badge>
        </div>

        <ul className="backup-scope-list">
          <li>备份包含已保存的学习数据、受管资料与封面、摘录，以及 AI 对话文本。</li>
          <li>归档未加密、未压缩，下载后请妥善保管。</li>
          <li>不包含模型接口或密钥与本机外观；不备份来源之外顶层 extra 文件。</li>
        </ul>

        {recoveryBlocked && (
          <div className="backup-blocked" data-backup-recovery-blocked="true">
            <div role="alert" className="backup-blocked-copy">
              <p>
                <AlertCircleIcon width={20} height={20} aria-hidden="true" />
                <strong>本地文件尚未安装完成</strong>
              </p>
              <p>{BACKUP_RECOVERY_BLOCKED_MESSAGE}</p>
            </div>
            <div className="backup-actions">
              <Button variant="danger" onClick={() => window.location.reload()}>
                重新加载页面并继续恢复
              </Button>
            </div>
          </div>
        )}

        {!recoveryBlocked && (
          <>
            <div className="backup-actions" role="group" aria-label="备份与恢复操作">
              <Button
                variant="secondary"
                busy={backupBusyKind === 'export'}
                busyLabel="正在生成备份…"
                disabled={refreshing || cleanupBusy || (backupBusy && backupBusyKind !== 'export')}
                onClick={() => void exportBackup()}
              >
                导出整库备份
              </Button>
              <Button
                variant="secondary"
                busy={backupBusyKind === 'stage'}
                busyLabel="正在校验备份…"
                disabled={refreshing || cleanupBusy || (backupBusy && backupBusyKind !== 'stage')}
                onClick={() => backupFileInputRef.current?.click()}
              >
                选择备份文件
              </Button>
              <input
                ref={backupFileInputRef}
                id="storage-backup-import-input"
                className="backup-file-input"
                type="file"
                accept=".zybk,application/octet-stream"
                hidden
                disabled={refreshing || cleanupBusy || backupBusy}
                aria-label="选择备份归档文件"
                onChange={(event) => void handleBackupFileChange(event)}
              />
            </div>
            <p className="backup-note">
              导出只会发起浏览器下载，应用不知道最终保存位置。导入时会先完整校验并暂存，失败或取消都不改动当前数据；
              无待恢复标记的孤立暂存超过 24 小时会在启动时清理。
            </p>
          </>
        )}

        {exportError && (
          <div className="ui-inline-error" role="alert">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} aria-hidden="true" />
              <span>{exportError}</span>
            </span>
          </div>
        )}
        {exportStatus && (
          <p
            role="status"
            aria-live="polite"
            className="settings-banner settings-banner-success"
            data-backup-export-status="true"
          >
            {exportStatus}
          </p>
        )}
        {stageError && (
          <div className="ui-inline-error" role="alert" data-backup-stage-error="true">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} aria-hidden="true" />
              <span>{stageError}</span>
            </span>
          </div>
        )}

        {staged && stagedInfo && !recoveryBlocked && (
          <div className="backup-staged" data-backup-staged="true">
            <BackupPreviewDetails
              manifest={staged.manifest}
              fileName={stagedInfo.fileName}
              fileSize={stagedInfo.fileSize}
              variant="card"
            />
            <div className="backup-actions">
              <Button
                variant="danger"
                disabled={refreshing || cleanupBusy || backupBusy}
                onClick={openRestoreDialog}
              >
                恢复此备份…
              </Button>
              <Button
                variant="text"
                disabled={refreshing || cleanupBusy || backupBusy}
                onClick={() => void discardStagedState()}
              >
                取消预览
              </Button>
            </div>
          </div>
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
                disabled={refreshing || cleanupBusy || backupBusy || recoveryBlocked}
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

      <Dialog
        open={confirmOpen}
        title="从备份恢复"
        busy={restoreBusy}
        describedBy="backup-restore-dialog-description"
        onRequestClose={() => {
          if (restoreBusy) return;
          void discardStagedState();
        }}
        onSubmit={() => {
          void confirmRestore();
        }}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={restoreBusy}
              onClick={() => void discardStagedState()}
            >
              取消
            </Button>
            <Button
              variant="danger"
              disabled={!confirmChecked || restoreBusy}
              busy={restoreBusy}
              busyLabel="正在恢复…"
              onClick={() => void confirmRestore()}
            >
              覆盖并恢复
            </Button>
          </>
        }
      >
        <div id="backup-restore-dialog-description" className="backup-restore-dialog">
          <p className="backup-dialog-lead" tabIndex={-1} data-autofocus="true">
            恢复前请确认
          </p>
          <p>
            将覆盖当前全部数据且不合并：包括项目、目录、卡片、测验、摘录、对话与阅读偏好，以及受管的资料原件与封面。
          </p>
          <p>当前设备的模型接口、密钥与外观会保留在本机，不会从归档导入；归档不备份来源之外顶层 extra 文件。</p>
          <p>
            归档可能来自不受信任的来源，校验只防损坏，不证明内容可信或安全。归档未加密、未压缩，含有明文资料与 AI
            对话文本。
          </p>
        </div>

        {stagedInfo && (
          <BackupPreviewDetails
            manifest={stagedInfo.manifest}
            fileName={stagedInfo.fileName}
            fileSize={stagedInfo.fileSize}
            variant="dialog"
          />
        )}

        {restoreError && (
          <div className="ui-inline-error" role="alert" data-backup-restore-error="true">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} aria-hidden="true" />
              <span>{restoreError}</span>
            </span>
          </div>
        )}

        <label className="backup-confirm-check" data-backup-confirm-check="true">
          <span className="backup-confirm-control">
            <input
              type="checkbox"
              checked={confirmChecked}
              disabled={restoreBusy}
              aria-describedby="backup-restore-dialog-description"
              onChange={(event) => setConfirmChecked(event.currentTarget.checked)}
            />
            <span className="backup-confirm-box" aria-hidden="true">
              <CheckCircleIcon width={24} height={24} />
            </span>
          </span>
          <span className="backup-confirm-copy">我已知晓，将用此备份覆盖当前数据</span>
        </label>
      </Dialog>
    </div>
  );
}
