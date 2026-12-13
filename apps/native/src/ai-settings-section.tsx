import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import {
  AI_PROVIDER_KINDS,
  AI_PROVIDER_KIND_LABELS,
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH,
  MAX_AI_MODEL_LENGTH,
  MAX_AI_PROVIDERS,
  MAX_AI_PROVIDER_NAME_LENGTH,
  normalizeAiEndpoint,
  normalizeAiSettings,
  type AiProvider,
  type AiProviderKind,
  type AiSettings,
  type ProjectRepository,
} from '@zhiyu/storage';
import { testAiProvider } from './ai-client';
import { nativeStyles as styles, type ThemeColors } from './theme';

interface DraftProvider {
  name: string;
  kind: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
}

function blankDraft(kind: AiProviderKind = 'openai'): DraftProvider {
  return {
    name: '',
    kind,
    baseUrl: AI_PROVIDER_PRESETS[kind].baseUrl,
    model: '',
    apiKey: '',
  };
}

function draftFrom(provider: AiProvider): DraftProvider {
  return {
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    model: provider.model,
    apiKey: provider.apiKey,
  };
}

export function AiSettingsSection({
  settings,
  repo,
  colors,
  surface,
  controlRadius,
  onSaved,
}: {
  settings: AiSettings | null;
  repo: ProjectRepository | null;
  colors: ThemeColors;
  surface: { backgroundColor: string; borderColor: string; borderRadius: number };
  controlRadius: { borderRadius: number };
  onSaved: (settings: AiSettings) => void;
}) {
  const value = settings ?? DEFAULT_AI_SETTINGS;
  const [draft, setDraft] = useState<DraftProvider>(() => blankDraft());
  const [editingId, setEditingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [testingId, setTestingId] = useState('');
  const [deletingId, setDeletingId] = useState('');

  const ink = { color: colors.ink };
  const muted = { color: colors.muted };

  function btn(text: string, onPress: () => void, label: string, danger = false, disabled = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onAccessibilityTap={onPress}
        disabled={disabled || busy}
        onPress={onPress}
        style={[styles.control, styles.option, controlRadius, {
          borderColor: danger ? colors.danger : colors.line,
          opacity: disabled || busy ? 0.5 : 1,
        }]}
      >
        <Text style={[styles.controlText, { color: danger ? colors.danger : colors.accent }]}>{text}</Text>
      </Pressable>
    );
  }

  function field(
    hint: string,
    text: string,
    change: (next: string) => void,
    secure = false,
    maxLength = 0,
  ) {
    return (
      <TextInput
        accessibilityLabel={hint}
        placeholder={hint}
        placeholderTextColor={colors.muted}
        secureTextEntry={secure}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={maxLength || undefined}
        style={[styles.input, controlRadius, ink, { borderColor: colors.line, backgroundColor: colors.surface }]}
        value={text}
        onChangeText={change}
      />
    );
  }

  async function persist(next: AiSettings, success: string) {
    if (!repo || busy) return false;
    if (!settings) {
      setError('正在读取模型接口，请稍后重试');
      return false;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await repo.saveAiSettings({ ...normalizeAiSettings(next), mode: 'direct' });
      onSaved(saved);
      setMessage(success);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存模型接口失败');
      return false;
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
    setDeletingId('');
  }

  async function saveDraft() {
    if (!repo || busy) return;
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
      id: editingId || 'provider-' + Date.now().toString(36),
      name,
      kind: draft.kind,
      baseUrl: endpoint.url,
      model,
      apiKey: draft.apiKey.trim(),
    };
    const providers = editingId
      ? value.providers.map((item) => (item.id === editingId ? provider : item))
      : [...value.providers, provider];
    if (!editingId && providers.length > MAX_AI_PROVIDERS) {
      setError(`最多配置 ${MAX_AI_PROVIDERS} 个模型接口`);
      return;
    }
    const saved = await persist(
      { ...value, providers, activeProviderId: value.activeProviderId || provider.id },
      editingId ? '模型接口已更新' : '模型接口已添加',
    );
    if (saved) beginAdd();
  }

  async function removeProvider(provider: AiProvider) {
    const providers = value.providers.filter((item) => item.id !== provider.id);
    setDeletingId('');
    await persist(
      {
        ...value,
        providers,
        activeProviderId: value.activeProviderId === provider.id
          ? providers[0]?.id ?? ''
          : value.activeProviderId,
      },
      '模型接口已删除',
    );
    if (editingId === provider.id) beginAdd();
  }

  async function test(provider: AiProvider) {
    setTestingId(provider.id);
    setError('');
    setMessage('');
    try {
      const reply = await testAiProvider(provider);
      setMessage(`连接成功：「${provider.name}」返回 ${reply.slice(0, 40)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '连接模型接口失败');
    } finally {
      setTestingId('');
    }
  }

  return (
    <View style={[styles.surface, styles.settings, surface]}>
      <Text accessibilityRole="header" style={[styles.heading, ink]}>AI 模型</Text>
      <Text style={muted}>
        原生端始终由这台设备直连模型服务，不经过同源代理；接口地址只接受 HTTPS 或本机 HTTP 回环地址，
        API 密钥保存在本机数据库。
      </Text>

      {Boolean(message) && (
        <View style={[styles.banner, controlRadius, { backgroundColor: colors.selected, borderColor: colors.line }]}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>{message}</Text>
        </View>
      )}
      {Boolean(error) && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text>
      )}

      <View style={styles.field}>
        <Text style={muted}>模型接口列表</Text>
        {!settings && <Text style={muted}>正在读取模型接口…</Text>}
        {settings && value.providers.length === 0 && (
          <Text style={muted}>尚未配置模型接口。添加后即可在项目 AI 助手里使用。</Text>
        )}
        {value.providers.map((provider) => {
          const active = value.activeProviderId === provider.id;
          return (
            <View
              key={provider.id}
              accessibilityLabel={`模型接口「${provider.name}」`}
              style={[styles.residueBox, controlRadius, { borderColor: colors.line, backgroundColor: colors.surface }]}
            >
              <Text style={[ink, { fontWeight: '600' }]}>
                {provider.name}{active ? '（当前）' : ''}
              </Text>
              <Text style={muted}>
                {AI_PROVIDER_KIND_LABELS[provider.kind]} · {provider.model} · {provider.baseUrl}
                {' · '}{provider.apiKey ? '已配置密钥' : '未配置密钥'}
              </Text>
              <View style={styles.choices}>
                {btn('编辑', () => beginEdit(provider), `编辑接口「${provider.name}」`)}
                {btn(
                  testingId === provider.id ? '测试中…' : '测试',
                  () => void test(provider),
                  `测试接口「${provider.name}」`,
                  false,
                  testingId !== '',
                )}
                {btn(
                  active ? '当前接口' : '设为当前',
                  () => void persist({ ...value, activeProviderId: provider.id }, `已切换到「${provider.name}」`),
                  `设为当前接口「${provider.name}」`,
                  false,
                  active,
                )}
                {btn('删除', () => setDeletingId(provider.id), `删除接口「${provider.name}」`, true)}
              </View>
              {deletingId === provider.id && (
                <View style={styles.choices}>
                  <Text style={[ink, { flexBasis: '100%' }]}>删除模型接口「{provider.name}」？</Text>
                  {btn('确认删除', () => void removeProvider(provider), `确认删除接口「${provider.name}」`, true)}
                  {btn('取消', () => setDeletingId(''), '取消删除')}
                </View>
              )}
            </View>
          );
        })}
      </View>

      <View style={styles.field}>
        <Text accessibilityRole="header" style={[styles.heading, ink]}>
          {editingId ? '编辑模型接口' : '添加模型接口'}
        </Text>
        <Text style={muted}>接口名称</Text>
        {field('接口名称', draft.name, (name) => setDraft({ ...draft, name }), false, MAX_AI_PROVIDER_NAME_LENGTH)}
        <Text style={muted}>厂商类型</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="厂商类型" style={styles.choices}>
          {AI_PROVIDER_KINDS.map((kind) => {
            const checked = draft.kind === kind;
            return (
              <Pressable
                key={kind}
                accessibilityRole="radio"
                accessibilityLabel={AI_PROVIDER_KIND_LABELS[kind]}
                accessibilityState={{ checked }}
                onPress={() => setDraft({
                  ...draft,
                  kind,
                  baseUrl: draft.baseUrl === AI_PROVIDER_PRESETS[draft.kind].baseUrl
                    ? AI_PROVIDER_PRESETS[kind].baseUrl
                    : draft.baseUrl,
                })}
                onAccessibilityTap={() => setDraft({
                  ...draft,
                  kind,
                  baseUrl: draft.baseUrl === AI_PROVIDER_PRESETS[draft.kind].baseUrl
                    ? AI_PROVIDER_PRESETS[kind].baseUrl
                    : draft.baseUrl,
                })}
                style={[
                  styles.control,
                  styles.option,
                  controlRadius,
                  { borderColor: checked ? colors.accent : colors.line },
                  checked && { backgroundColor: colors.selected },
                ]}
              >
                <Text style={[styles.controlText, checked ? { color: colors.accent } : ink]}>
                  {AI_PROVIDER_KIND_LABELS[kind]}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={muted}>基础地址</Text>
        {field('基础地址', draft.baseUrl, (baseUrl) => setDraft({ ...draft, baseUrl }), false, MAX_AI_BASE_URL_LENGTH)}
        <Text style={muted}>模型名称</Text>
        {field('模型名称', draft.model, (model) => setDraft({ ...draft, model }), false, MAX_AI_MODEL_LENGTH)}
        <Text style={muted}>API 密钥</Text>
        {field('API 密钥', draft.apiKey, (apiKey) => setDraft({ ...draft, apiKey }), true, MAX_AI_API_KEY_LENGTH)}
        <Text style={muted}>可留空用于本机服务；密钥只保存在本机数据库。</Text>
        <View style={styles.choices}>
          {btn(editingId ? '保存接口' : '添加接口', () => void saveDraft(), editingId ? '保存接口' : '添加接口')}
          {editingId !== '' && btn('取消编辑', beginAdd, '取消编辑')}
        </View>
      </View>
    </View>
  );
}
