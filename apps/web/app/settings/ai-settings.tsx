'use client';

import { useEffect, useState } from 'react';
import {
  AI_PROVIDER_KINDS,
  AI_PROVIDER_KIND_LABELS,
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  normalizeAiEndpoint,
  normalizeAiSettings,
  type AiProvider,
  type AiProviderKind,
  type AiSettings,
} from '@zhiyu/storage';
import { getWebRepository } from '../lib/storage';
import { sendAiChat } from '../lib/ai-transport';

interface DraftProvider {
  id: string;
  name: string;
  kind: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
}

function blankDraft(kind: AiProviderKind = 'openai'): DraftProvider {
  return {
    id: '',
    name: '',
    kind,
    baseUrl: AI_PROVIDER_PRESETS[kind].baseUrl,
    model: '',
    apiKey: '',
  };
}

function draftFrom(provider: AiProvider): DraftProvider {
  return { ...provider };
}

export function AiSettingsSection() {
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState<DraftProvider>(blankDraft());
  const [editingId, setEditingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [testingId, setTestingId] = useState('');

  useEffect(() => {
    let active = true;
    getWebRepository()
      .then((repo) => repo.getAiSettings())
      .then((value) => {
        if (!active) return;
        setSettings(value);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '无法读取模型接口设置');
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  async function persist(next: AiSettings, successMessage: string) {
    setBusy(true);
    setError('');
    try {
      const repo = await getWebRepository();
      const saved = await repo.saveAiSettings(normalizeAiSettings(next));
      setSettings(saved);
      setMessage(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存模型接口失败');
    } finally {
      setBusy(false);
    }
  }

  function beginAdd() {
    setEditingId('');
    setDraft(blankDraft());
    setMessage('');
    setError('');
  }

  function beginEdit(provider: AiProvider) {
    setEditingId(provider.id);
    setDraft(draftFrom(provider));
    setMessage('');
    setError('');
  }

  async function saveDraft() {
    const endpoint = normalizeAiEndpoint(draft.baseUrl);
    if (!endpoint.ok) {
      setError(endpoint.error);
      return;
    }
    const name = draft.name.trim();
    if (!name) {
      setError('请输入接口名称');
      return;
    }
    const model = draft.model.trim();
    if (!model) {
      setError('请输入模型名称');
      return;
    }
    const provider: AiProvider = {
      id: editingId || (globalThis.crypto?.randomUUID?.() ?? `provider-${Date.now()}`),
      name,
      kind: draft.kind,
      baseUrl: endpoint.url,
      model,
      apiKey: draft.apiKey.trim(),
    };
    const providers = editingId
      ? settings.providers.map((item) => (item.id === editingId ? provider : item))
      : [...settings.providers, provider];
    await persist(
      { ...settings, providers, activeProviderId: settings.activeProviderId || provider.id },
      editingId ? '模型接口已更新' : '模型接口已添加',
    );
    setEditingId('');
    setDraft(blankDraft());
  }

  async function removeProvider(provider: AiProvider) {
    if (!window.confirm(`删除模型接口「${provider.name}」？`)) return;
    const providers = settings.providers.filter((item) => item.id !== provider.id);
    await persist(
      {
        ...settings,
        providers,
        activeProviderId: settings.activeProviderId === provider.id ? providers[0]?.id ?? '' : settings.activeProviderId,
      },
      '模型接口已删除',
    );
    if (editingId === provider.id) beginAdd();
  }

  async function activate(provider: AiProvider) {
    await persist({ ...settings, activeProviderId: provider.id }, `已切换到「${provider.name}」`);
  }

  async function testProvider(provider: AiProvider) {
    setTestingId(provider.id);
    setError('');
    setMessage('');
    try {
      const reply = await sendAiChat(settings, provider, '你是 API 连通性测试助手。', [
        { role: 'user', content: '只回复 OK。' },
      ]);
      setMessage(`连接成功：「${provider.name}」返回 ${reply.slice(0, 40)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '连接模型接口失败');
    } finally {
      setTestingId('');
    }
  }

  function updateMode(mode: AiSettings['mode']) {
    if (mode === settings.mode) return;
    void persist({ ...settings, mode }, mode === 'proxy' ? '已切换为同源代理模式' : '已切换为浏览器直连模式');
  }

  const kindSelect = (value: AiProviderKind) => (
    <select
      aria-label="厂商类型"
      value={value}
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
      }}
    >
      {AI_PROVIDER_KINDS.map((kind) => (
        <option key={kind} value={kind}>
          {AI_PROVIDER_KIND_LABELS[kind]}
        </option>
      ))}
    </select>
  );

  return (
    <div className="ai-settings">
      <fieldset disabled={!ready}>
        <legend>请求方式</legend>
        <div className="choices">
          <label className="choice">
            <input
              type="radio"
              name="ai-mode"
              value="proxy"
              checked={settings.mode === 'proxy'}
              onChange={() => updateMode('proxy')}
            />
            <span>同源代理</span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="ai-mode"
              value="direct"
              checked={settings.mode === 'direct'}
              onChange={() => updateMode('direct')}
            />
            <span>浏览器直连</span>
          </label>
        </div>
        <p className="muted smaller">
          同源代理只允许 HTTPS 或本机回环地址；浏览器直连需要模型接口允许跨域。Android 与 Windows
          原生端始终直接请求。
        </p>
      </fieldset>

      {message && (
        <p role="status" className="status-banner">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="danger-text">
          {error}
        </p>
      )}

      <div className="ai-provider-list" role="list" aria-label="模型接口列表">
        {settings.providers.length === 0 && (
          <p className="muted smaller">尚未配置模型接口。添加后即可在项目 AI 助手里使用。</p>
        )}
        {settings.providers.map((provider) => (
          <div className="ai-provider-row" role="listitem" key={provider.id}>
            <div className="ai-provider-copy">
              <strong>
                {provider.name}
                {settings.activeProviderId === provider.id && <span className="ai-provider-active">当前</span>}
              </strong>
              <small className="muted">
                {AI_PROVIDER_KIND_LABELS[provider.kind]} · {provider.model} · {provider.baseUrl}
                {provider.apiKey ? ' · 已配置密钥' : ' · 未配置密钥'}
              </small>
            </div>
            <div className="card-actions">
              <button
                type="button"
                className="button soft"
                aria-label={`编辑 接口「${provider.name}」`}
                onClick={() => beginEdit(provider)}
                disabled={busy}
              >
                编辑
              </button>
              <button
                type="button"
                className="button"
                aria-label={`测试 接口「${provider.name}」`}
                onClick={() => void testProvider(provider)}
                disabled={busy || testingId !== ''}
              >
                {testingId === provider.id ? '测试中…' : '测试'}
              </button>
              <button
                type="button"
                className="button"
                aria-label={`设为当前接口「${provider.name}」`}
                onClick={() => void activate(provider)}
                disabled={busy || settings.activeProviderId === provider.id}
              >
                设为当前
              </button>
              <button
                type="button"
                className="button danger"
                aria-label={`删除 接口「${provider.name}」`}
                onClick={() => void removeProvider(provider)}
                disabled={busy}
              >
                删除
              </button>
            </div>
          </div>
        ))}
      </div>

      <form
        className="ai-provider-form"
        onSubmit={(event) => {
          event.preventDefault();
          void saveDraft();
        }}
      >
        <h3>{editingId ? '编辑模型接口' : '添加模型接口'}</h3>
        <label className="field">
          接口名称
          <input
            aria-label="接口名称"
            value={draft.name}
            maxLength={40}
            placeholder="例如：我的 OpenAI 网关"
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <label className="field">
          厂商类型
          {kindSelect(draft.kind)}
        </label>
        <label className="field">
          基础地址
          <input
            aria-label="基础地址"
            value={draft.baseUrl}
            maxLength={300}
            placeholder="https://api.openai.com/v1"
            onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
          />
        </label>
        <label className="field">
          模型名称
          <input
            aria-label="模型名称"
            value={draft.model}
            maxLength={120}
            placeholder="gpt-4o-mini"
            onChange={(event) => setDraft({ ...draft, model: event.target.value })}
          />
        </label>
        <label className="field">
          API 密钥
          <input
            aria-label="API 密钥"
            type="password"
            value={draft.apiKey}
            maxLength={500}
            autoComplete="off"
            placeholder="保存在本机；可留空用于本机服务"
            onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
          />
        </label>
        <div className="modal-actions">
          {editingId && (
            <button type="button" className="button" onClick={beginAdd} disabled={busy}>
              取消编辑
            </button>
          )}
          <button type="submit" className="button primary" disabled={busy || !ready}>
            {editingId ? '保存接口' : '添加接口'}
          </button>
        </div>
      </form>
    </div>
  );
}
