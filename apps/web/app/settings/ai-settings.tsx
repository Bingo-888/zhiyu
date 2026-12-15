'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AI_PROVIDER_KINDS,
  AI_PROVIDER_KIND_LABELS,
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH,
  MAX_AI_MODEL_LENGTH,
  MAX_AI_PROVIDER_NAME_LENGTH,
  describeAiProvider,
  normalizeAiSettings,
  removeAiProvider,
  saveAiProviderDraft,
  type AiProvider,
  type AiProviderDraft,
  type AiProviderKind,
  type AiSettings,
} from '@zhiyu/storage';
import { testWebAiProvider } from '../lib/ai-transport';
import { getWebRepository } from '../lib/storage';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { SelectField, TextField } from '../ui/field';
import { AlertCircleIcon, PlusIcon } from '../ui/icons';
import { Badge } from '../ui/primitives';
import { ErrorState, LoadingState } from '../ui/states';

type DialogIssue = {
  message: string;
  field?: 'name' | 'baseUrl' | 'model' | 'general';
};

function blankDraft(kind: AiProviderKind = 'openai'): AiProviderDraft {
  return {
    name: '',
    kind,
    baseUrl: AI_PROVIDER_PRESETS[kind].baseUrl,
    model: '',
    apiKey: '',
  };
}

function draftForForm(provider: AiProvider): AiProviderDraft {
  return {
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    model: provider.model,
    apiKey: '',
  };
}

function validationIssue(message: string): DialogIssue {
  if (message === '请输入接口名称') return { message, field: 'name' };
  if (message === '请输入模型名称') return { message, field: 'model' };
  if (/地址|HTTPS|回环|内网|凭据|协议/.test(message)) {
    return { message, field: 'baseUrl' };
  }
  return { message, field: 'general' };
}

export function AiSettingsSection({
  onSettingsChange,
}: {
  onSettingsChange?: (settings: AiSettings) => void;
} = {}) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AiProvider | null>(null);
  const [draft, setDraft] = useState<AiProviderDraft>(() => blankDraft());
  const [clearSavedKey, setClearSavedKey] = useState(false);
  const [dialogIssue, setDialogIssue] = useState<DialogIssue | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AiProvider | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [retryAction, setRetryAction] = useState<(() => void) | null>(null);
  const [testingId, setTestingId] = useState('');
  const [busyAction, setBusyAction] = useState<'' | 'write' | 'test'>('');
  const busyActionRef = useRef<'' | 'write' | 'test'>('');
  const mountedRef = useRef(true);
  const onSettingsChangeRef = useRef(onSettingsChange);
  onSettingsChangeRef.current = onSettingsChange;

  useEffect(() => {
    let active = true;
    mountedRef.current = true;
    setLoadState('loading');
    setLoadError('');
    getWebRepository()
      .then((repo) => repo.getAiSettings())
      .then((value) => {
        if (!active) return;
        setSettings(value);
        setLoadState('ready');
        onSettingsChangeRef.current?.(value);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setLoadError(cause instanceof Error ? cause.message : '无法读取模型接口设置');
        setLoadState('error');
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [loadAttempt]);

  async function persistSettings(
    next: AiSettings,
    successMessage: string,
    sink: 'global' | 'dialog' | 'delete',
  ): Promise<boolean> {
    if (busyActionRef.current) return false;
    busyActionRef.current = 'write';
    setBusyAction('write');
    if (sink === 'global') {
      setError('');
      setStatus('');
      setRetryAction(null);
    } else if (sink === 'dialog') {
      setDialogIssue(null);
    } else {
      setDeleteError('');
    }
    try {
      const repo = await getWebRepository();
      const saved = await repo.saveAiSettings(normalizeAiSettings(next));
      if (!mountedRef.current) return false;
      setSettings(saved);
      onSettingsChangeRef.current?.(saved);
      if (sink === 'global') {
        setStatus(successMessage);
      } else if (sink === 'dialog') {
        setStatus(successMessage);
        setDialogOpen(false);
        setEditing(null);
        setDialogIssue(null);
      } else {
        setDeleteTarget(null);
        setDeleteError('');
        setStatus(successMessage);
      }
      return true;
    } catch (cause) {
      if (!mountedRef.current) return false;
      const message = cause instanceof Error ? cause.message : '保存模型接口失败';
      if (sink === 'global') {
        setError(message);
        setRetryAction(() => () => {
          void persistSettings(next, successMessage, 'global');
        });
      } else if (sink === 'dialog') {
        setDialogIssue({ message, field: 'general' });
      } else {
        setDeleteError(message);
      }
      return false;
    } finally {
      busyActionRef.current = '';
      if (mountedRef.current) setBusyAction('');
    }
  }

  function openAdd() {
    setEditing(null);
    setDraft(blankDraft());
    setClearSavedKey(false);
    setDialogIssue(null);
    setStatus('');
    setError('');
    setDialogOpen(true);
  }

  function openEdit(provider: AiProvider) {
    setEditing(provider);
    setDraft(draftForForm(provider));
    setClearSavedKey(false);
    setDialogIssue(null);
    setStatus('');
    setError('');
    setDialogOpen(true);
  }

  function updateDraft(patch: Partial<AiProviderDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setDialogIssue(null);
  }

  async function saveDraft() {
    if (!settings || busyActionRef.current) return;
    const hadSavedKey = Boolean(editing?.apiKey);
    const resolvedDraft: AiProviderDraft = editing
      ? {
          ...draft,
          apiKey: clearSavedKey
            ? ''
            : draft.apiKey.trim()
              ? draft.apiKey
              : editing.apiKey,
        }
      : { ...draft, apiKey: draft.apiKey.trim() };
    const checked = saveAiProviderDraft(settings, resolvedDraft, editing?.id ?? '');
    if (!checked.ok) {
      setDialogIssue(validationIssue(checked.error));
      return;
    }
    const saved = await persistSettings(checked.settings, checked.message, 'dialog');
    if (saved && hadSavedKey) setClearSavedKey(false);
  }

  async function deleteProvider() {
    if (!settings || !deleteTarget || busyActionRef.current) return;
    await persistSettings(
      removeAiProvider(settings, deleteTarget.id),
      '模型接口已删除',
      'delete',
    );
  }

  function updateMode(mode: AiSettings['mode']) {
    if (!settings || settings.mode === mode || busyActionRef.current) return;
    const next = { ...settings, mode };
    const message = mode === 'proxy' ? '已切换为同源代理模式' : '已切换为浏览器直连模式';
    void persistSettings(next, message, 'global');
  }

  function activate(provider: AiProvider) {
    if (!settings || busyActionRef.current) return;
    void persistSettings(
      { ...settings, activeProviderId: provider.id },
      `已切换到「${provider.name}」`,
      'global',
    );
  }

  async function testProvider(provider: AiProvider) {
    if (!settings || busyActionRef.current || testingId) return;
    busyActionRef.current = 'test';
    setBusyAction('test');
    setTestingId(provider.id);
    setError('');
    setStatus('');
    setRetryAction(null);
    try {
      const reply = await testWebAiProvider(settings, provider);
      if (!mountedRef.current) return;
      setStatus(`连接成功：「${provider.name}」返回 ${reply.slice(0, 40)}`);
    } catch (cause) {
      if (!mountedRef.current) return;
      setError(cause instanceof Error ? cause.message : '连接模型接口失败');
    } finally {
      busyActionRef.current = '';
      if (mountedRef.current) {
        setBusyAction('');
        setTestingId('');
      }
    }
  }

  if (loadState === 'loading') {
    return <LoadingState label="正在读取模型接口…" cards={1} />;
  }
  if (loadState === 'error') {
    return (
      <ErrorState
        title="无法读取模型接口"
        message={loadError}
        onRetry={() => setLoadAttempt((current) => current + 1)}
      />
    );
  }

  const value = settings ?? DEFAULT_AI_SETTINGS;
  const writeBusy = busyAction === 'write';
  const interactionDisabled = busyAction !== '' || testingId !== '';
  const nameError = dialogIssue?.field === 'name' ? dialogIssue.message : undefined;
  const baseUrlError = dialogIssue?.field === 'baseUrl' ? dialogIssue.message : undefined;
  const modelError = dialogIssue?.field === 'model' ? dialogIssue.message : undefined;
  const generalError = dialogIssue?.field === 'general' ? dialogIssue.message : undefined;
  const editingHasSavedKey = Boolean(editing?.apiKey);

  return (
    <div className="settings-stack ai-settings">
      <section className="settings-card" aria-labelledby="ai-transport-title">
        <div className="settings-card-head">
          <div>
            <h3 id="ai-transport-title">请求方式</h3>
            <p>选择模型请求的传输路径；Android 与 Windows 原生端始终直连。</p>
          </div>
        </div>
        <fieldset disabled={!settings || interactionDisabled}>
          <legend className="sr-only">请求方式</legend>
          <div className="settings-segmented" role="radiogroup" aria-label="请求方式">
            <label className="settings-segment">
              <input
                type="radio"
                name="ai-mode"
                value="proxy"
                checked={value.mode === 'proxy'}
                aria-label="同源代理"
                onChange={() => updateMode('proxy')}
              />
              <span>同源代理</span>
            </label>
            <label className="settings-segment">
              <input
                type="radio"
                name="ai-mode"
                value="direct"
                checked={value.mode === 'direct'}
                aria-label="浏览器直连"
                onChange={() => updateMode('direct')}
              />
              <span>浏览器直连</span>
            </label>
          </div>
        </fieldset>
        <ul className="settings-limit-list">
          <li>
            <strong>Web 同源代理</strong>：经 <code>/api/ai-proxy</code> 转发，只允许 HTTPS
            或本机回环 HTTP，不跟随重定向。
          </li>
          <li>
            <strong>Web 浏览器直连</strong>：浏览器直接请求模型服务，需要模型接口允许跨域。
          </li>
          <li>
            <strong>原生直连</strong>：Android 与 Windows 由设备直接请求 HTTPS 或本机回环地址。
          </li>
        </ul>
      </section>

      {status && (
        <p role="status" aria-live="polite" className="settings-banner settings-banner-success">
          {status}
        </p>
      )}
      {error && (
        <div className="ui-inline-error" role="alert">
          <span className="ui-inline-error-copy">
            <AlertCircleIcon width={18} height={18} />
            <span>{error}</span>
          </span>
          {retryAction && (
            <Button variant="secondary" onClick={retryAction}>
              重试
            </Button>
          )}
        </div>
      )}

      <section className="settings-card" aria-labelledby="ai-provider-list-title">
        <div className="settings-card-head">
          <div>
            <h3 id="ai-provider-list-title">模型接口列表</h3>
            <p>集中管理多厂商模型；列表只显示密钥是否已保存，不展示密钥明文。</p>
          </div>
          <Button
            variant="primary"
            icon={<PlusIcon width={18} height={18} />}
            disabled={interactionDisabled}
            onClick={openAdd}
          >
            添加接口
          </Button>
        </div>

        {value.providers.length === 0 ? (
          <p className="settings-empty-note">
            尚未配置模型接口。添加后即可在项目 AI 助手里使用。
          </p>
        ) : (
          <div className="ai-provider-list" role="list" aria-label="模型接口列表">
            {value.providers.map((provider) => {
              const display = describeAiProvider(provider);
              const active = value.activeProviderId === provider.id;
              const testing = testingId === provider.id;
              return (
                <article
                  key={provider.id}
                  className="ai-provider-row"
                  role="listitem"
                  aria-label={`模型接口「${provider.name}」`}
                >
                  <div className="ai-provider-copy">
                    <div className="ai-provider-title">
                      <strong>{provider.name}</strong>
                      {active && <Badge tone="accent">当前</Badge>}
                    </div>
                    <div className="ai-provider-meta">
                      <Badge>{display.protocolLabel}</Badge>
                      <span>{display.modelLabel}</span>
                      <span>{display.keyLabel}</span>
                      <span>{display.videoTranscriptionLabel}</span>
                    </div>
                    <p className="ai-provider-url">{provider.baseUrl}</p>
                  </div>
                  <div className="ai-provider-actions">
                    <Button
                      variant="text"
                      aria-label={`编辑 接口「${provider.name}」`}
                      disabled={interactionDisabled}
                      onClick={() => openEdit(provider)}
                    >
                      编辑
                    </Button>
                    <Button
                      variant="secondary"
                      aria-label={`测试 接口「${provider.name}」`}
                      busy={testing}
                      busyLabel="测试中…"
                      disabled={!testing && interactionDisabled}
                      onClick={() => void testProvider(provider)}
                    >
                      测试
                    </Button>
                    <Button
                      variant="secondary"
                      aria-label={`设为当前接口「${provider.name}」`}
                      disabled={interactionDisabled || active}
                      onClick={() => activate(provider)}
                    >
                      {active ? '当前接口' : '设为当前'}
                    </Button>
                    <Button
                      variant="dangerText"
                      aria-label={`删除 接口「${provider.name}」`}
                      disabled={interactionDisabled}
                      onClick={() => {
                        setDeleteTarget(provider);
                        setDeleteError('');
                        setStatus('');
                        setError('');
                      }}
                    >
                      删除
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <Dialog
        open={dialogOpen}
        title={editing ? '编辑模型接口' : '添加模型接口'}
        busy={writeBusy}
        onRequestClose={() => {
          if (writeBusy) return;
          setDialogOpen(false);
          setEditing(null);
          setDialogIssue(null);
        }}
        onSubmit={() => void saveDraft()}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={writeBusy}
              onClick={() => {
                setDialogOpen(false);
                setEditing(null);
                setDialogIssue(null);
              }}
            >
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              busy={writeBusy}
              busyLabel="正在保存…"
              disabled={!settings}
            >
              {editing ? '保存接口' : '添加接口'}
            </Button>
          </>
        }
      >
        <TextField
          id="ai-provider-name"
          label="接口名称"
          value={draft.name}
          maxLength={MAX_AI_PROVIDER_NAME_LENGTH}
          placeholder="例如：我的 OpenAI 网关"
          error={nameError}
          disabled={writeBusy}
          onChange={(event) => updateDraft({ name: event.target.value })}
        />
        <SelectField
          id="ai-provider-kind"
          label="厂商类型"
          value={draft.kind}
          disabled={writeBusy}
          onChange={(event) => {
            const kind = event.target.value as AiProviderKind;
            setDraft((current) => ({
              ...current,
              kind,
              baseUrl:
                current.baseUrl === AI_PROVIDER_PRESETS[current.kind].baseUrl
                  ? AI_PROVIDER_PRESETS[kind].baseUrl
                  : current.baseUrl,
            }));
            setDialogIssue(null);
          }}
        >
          {AI_PROVIDER_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {AI_PROVIDER_KIND_LABELS[kind]}
            </option>
          ))}
        </SelectField>
        <TextField
          id="ai-provider-base-url"
          label="基础地址"
          value={draft.baseUrl}
          maxLength={MAX_AI_BASE_URL_LENGTH}
          placeholder="https://api.openai.com/v1"
          error={baseUrlError}
          hint="只接受 HTTPS 或本机回环 HTTP 地址，不包含查询串或片段。"
          disabled={writeBusy}
          onChange={(event) => updateDraft({ baseUrl: event.target.value })}
        />
        <TextField
          id="ai-provider-model"
          label="模型名称"
          value={draft.model}
          maxLength={MAX_AI_MODEL_LENGTH}
          placeholder="gpt-4o-mini"
          error={modelError}
          disabled={writeBusy}
          onChange={(event) => updateDraft({ model: event.target.value })}
        />
        <TextField
          id="ai-provider-key"
          label="API 密钥"
          type="password"
          value={draft.apiKey}
          maxLength={MAX_AI_API_KEY_LENGTH}
          autoComplete="off"
          placeholder={editingHasSavedKey ? '已保存密钥；留空保持不变' : '保存在本机；可留空用于本机服务'}
          hint={
            editingHasSavedKey
              ? '已保存的密钥不会显示在界面或页面源代码中。'
              : '密钥只保存在本机数据库，不会展示明文。'
          }
          disabled={writeBusy || clearSavedKey}
          onChange={(event) => updateDraft({ apiKey: event.target.value })}
        />
        {editingHasSavedKey && (
          <label className="ui-check settings-check">
            <input
              type="checkbox"
              checked={clearSavedKey}
              disabled={writeBusy}
              onChange={(event) => {
                setClearSavedKey(event.target.checked);
                setDialogIssue(null);
              }}
            />
            <span>清除已保存的密钥</span>
          </label>
        )}
        {generalError && (
          <div className="ui-inline-error" role="alert">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} />
              <span>{generalError}</span>
            </span>
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        title="删除模型接口"
        busy={writeBusy}
        onRequestClose={() => {
          if (writeBusy) return;
          setDeleteTarget(null);
          setDeleteError('');
        }}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={writeBusy}
              onClick={() => {
                setDeleteTarget(null);
                setDeleteError('');
              }}
            >
              取消
            </Button>
            <Button
              variant="danger"
              busy={writeBusy}
              busyLabel="正在删除…"
              onClick={() => void deleteProvider()}
            >
              {deleteError ? '重试删除' : '删除'}
            </Button>
          </>
        }
      >
        <p>
          确定删除模型接口「{deleteTarget?.name ?? ''}」？该接口保存的密钥与配置会一并移除。
        </p>
        <p className="muted smaller">
          已有对话与学习记录不会删除；之后可重新添加接口，或把其他接口设为当前。
        </p>
        {deleteError && (
          <div className="ui-inline-error" role="alert">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} />
              <span>{deleteError}</span>
            </span>
          </div>
        )}
      </Dialog>
    </div>
  );
}
