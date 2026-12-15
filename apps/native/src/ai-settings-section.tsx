import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { shape, space, styleTokens, type DesignMotion, type DesignStyle } from '@zhiyu/design';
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
  type ProjectRepository,
} from '@zhiyu/storage';
import { testAiProvider } from './ai-client';
import { FeedbackPressable } from './feedback';
import { nativeStyles as styles, type ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  AppTextField,
  Badge,
  ErrorState,
  LoadingState,
  SurfaceCard,
} from './ui';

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

function formDraft(provider: AiProvider): AiProviderDraft {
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
  settings,
  repo,
  appearanceStyle,
  motion,
  theme,
  colors,
  surface,
  windowWidth,
  windowHeight,
  onSaved,
}: {
  settings: AiSettings | null;
  repo: ProjectRepository | null;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  surface: ViewStyle;
  windowWidth: number;
  windowHeight: number;
  onSaved: (settings: AiSettings) => void;
}) {
  const tokens = styleTokens[appearanceStyle];
  const ink = { color: colors.ink };
  const muted = { color: colors.inkSecondary };
  const [current, setCurrent] = useState<AiSettings | null>(settings);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(settings ? 'ready' : 'loading');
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
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    if (settings) {
      setCurrent(settings);
      setLoadState('ready');
    }
  }, [settings]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (settings || !repo) return;
    let active = true;
    setLoadState('loading');
    setLoadError('');
    repo.getAiSettings()
      .then((value) => {
        if (!active) return;
        setCurrent(value);
        setLoadState('ready');
        onSavedRef.current(value);
      })
      .catch((cause) => {
        if (!active) return;
        setLoadError(cause instanceof Error ? cause.message : '无法读取模型接口设置');
        setLoadState('error');
      });
    return () => {
      active = false;
    };
  }, [loadAttempt, repo, settings]);

  async function persistSettings(
    next: AiSettings,
    successMessage: string,
    sink: 'global' | 'dialog' | 'delete',
  ): Promise<boolean> {
    if (!repo || busyActionRef.current) return false;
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
      const saved = await repo.saveAiSettings({ ...normalizeAiSettings(next), mode: 'direct' });
      if (!mountedRef.current) return false;
      setCurrent(saved);
      onSavedRef.current(saved);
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
    setDraft(formDraft(provider));
    setClearSavedKey(false);
    setDialogIssue(null);
    setStatus('');
    setError('');
    setDialogOpen(true);
  }

  function updateDraft(patch: Partial<AiProviderDraft>) {
    setDraft((value) => ({ ...value, ...patch }));
    setDialogIssue(null);
  }

  async function saveDraft() {
    if (!current || busyActionRef.current) return;
    const resolved: AiProviderDraft = editing
      ? {
          ...draft,
          apiKey: clearSavedKey
            ? ''
            : draft.apiKey.trim()
              ? draft.apiKey
              : editing.apiKey,
        }
      : { ...draft, apiKey: draft.apiKey.trim() };
    const checked = saveAiProviderDraft(current, resolved, editing?.id ?? '', () => 'provider-' + Date.now().toString(36));
    if (!checked.ok) {
      setDialogIssue(validationIssue(checked.error));
      return;
    }
    const saved = await persistSettings(checked.settings, checked.message, 'dialog');
    if (saved && editing?.apiKey) setClearSavedKey(false);
  }

  async function confirmDelete() {
    if (!current || !deleteTarget || busyActionRef.current) return;
    await persistSettings(
      removeAiProvider(current, deleteTarget.id),
      '模型接口已删除',
      'delete',
    );
  }

  function activate(provider: AiProvider) {
    if (!current || busyActionRef.current) return;
    void persistSettings(
      { ...current, activeProviderId: provider.id },
      `已切换到「${provider.name}」`,
      'global',
    );
  }

  async function testProvider(provider: AiProvider) {
    if (busyActionRef.current || testingId) return;
    busyActionRef.current = 'test';
    setBusyAction('test');
    setTestingId(provider.id);
    setError('');
    setStatus('');
    setRetryAction(null);
    try {
      const reply = await testAiProvider(provider);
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
    return <LoadingState label="正在读取模型接口…" appearanceStyle={appearanceStyle} theme={theme} colors={colors} />;
  }
  if (loadState === 'error') {
    return (
      <ErrorState
        title="无法读取模型接口"
        message={loadError}
        onRetry={() => setLoadAttempt((value) => value + 1)}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
      />
    );
  }

  const value = current ?? DEFAULT_AI_SETTINGS;
  const writeBusy = busyAction === 'write';
  const interactionDisabled = busyAction !== '' || testingId !== '';
  const editingHasSavedKey = Boolean(editing?.apiKey);
  const nameError = dialogIssue?.field === 'name' ? dialogIssue.message : undefined;
  const baseUrlError = dialogIssue?.field === 'baseUrl' ? dialogIssue.message : undefined;
  const modelError = dialogIssue?.field === 'model' ? dialogIssue.message : undefined;
  const generalError = dialogIssue?.field === 'general' ? dialogIssue.message : undefined;

  return (
    <View style={styles.list}>
      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={styles.settings}
      >
        <Text accessibilityRole="header" style={[styles.heading, ink]}>
          原生直连
        </Text>
        <Text style={muted}>
          Android 与 Windows 原生端始终由这台设备直接请求模型接口，不经过同源代理；接口地址只接受 HTTPS
          或本机 HTTP 回环地址，API 密钥只保存在本机数据库。
        </Text>
      </SurfaceCard>

      {Boolean(status) && (
        <View
          style={[
            styles.banner,
            {
              backgroundColor: colors.selected,
              borderColor: colors.accent,
              borderRadius: tokens.radii.inset,
            },
          ]}
        >
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontWeight: '600' }}>
            {status}
          </Text>
        </View>
      )}
      {Boolean(error) && (
        <View style={styles.choices}>
          <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger, flexBasis: '100%' }}>
            {error}
          </Text>
          {retryAction && (
            <AppButton
              label="重试"
              variant="secondary"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={retryAction}
            />
          )}
        </View>
      )}

      <View style={[styles.surface, styles.settings, surface]}>
        <View style={styles.pageHeader}>
          <View style={{ flex: 1, minWidth: 0, gap: space.xxs }}>
            <Text accessibilityRole="header" style={[styles.heading, ink]}>
              模型接口
            </Text>
            <Text style={muted}>列表显示协议、模型、密钥是否已保存与视频转写状态，不展示密钥明文。</Text>
          </View>
          <AppButton
            label="添加接口"
            variant="primary"
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            disabled={interactionDisabled}
            onPress={openAdd}
          />
        </View>
        {value.providers.length === 0 ? (
          <Text style={muted}>尚未配置模型接口。添加后即可在项目 AI 助手里使用。</Text>
        ) : (
          value.providers.map((provider) => {
            const display = describeAiProvider(provider);
            const active = value.activeProviderId === provider.id;
            const testing = testingId === provider.id;
            return (
              <View
                key={provider.id}
                accessibilityLabel={`模型接口「${provider.name}」`}
                style={[
                  styles.residueBox,
                  {
                    borderColor: colors.line,
                    backgroundColor: colors.inset,
                    borderRadius: tokens.radii.inset,
                  },
                ]}
              >
                <View style={localStyles.titleRow}>
                  <Text style={[styles.controlText, ink, { fontWeight: '600', flexShrink: 1 }]}>
                    {provider.name}
                  </Text>
                  {active && (
                    <Badge
                      label="当前"
                      tone="accent"
                      appearanceStyle={appearanceStyle}
                      colors={colors}
                    />
                  )}
                </View>
                <View style={styles.choices}>
                  <Badge
                    label={display.protocolLabel}
                    appearanceStyle={appearanceStyle}
                    colors={colors}
                  />
                  <Text style={muted}>{display.modelLabel}</Text>
                  <Text style={muted}>{display.keyLabel}</Text>
                  <Text style={muted}>{display.videoTranscriptionLabel}</Text>
                </View>
                <Text style={muted}>{provider.baseUrl}</Text>
                <View style={styles.choices}>
                  <AppButton
                    label="编辑"
                    accessibilityLabel={`编辑 接口「${provider.name}」`}
                    variant="text"
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                    disabled={interactionDisabled}
                    onPress={() => openEdit(provider)}
                  />
                  <AppButton
                    label="测试"
                    accessibilityLabel={`测试 接口「${provider.name}」`}
                    variant="secondary"
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                    busy={testing}
                    busyLabel="测试中…"
                    disabled={!testing && interactionDisabled}
                    onPress={() => void testProvider(provider)}
                  />
                  <AppButton
                    label={active ? '当前接口' : '设为当前'}
                    accessibilityLabel={`设为当前接口「${provider.name}」`}
                    variant="secondary"
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                    disabled={interactionDisabled || active}
                    onPress={() => activate(provider)}
                  />
                  <AppButton
                    label="删除"
                    accessibilityLabel={`删除 接口「${provider.name}」`}
                    variant="dangerText"
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                    disabled={interactionDisabled}
                    onPress={() => {
                      setDeleteTarget(provider);
                      setDeleteError('');
                      setStatus('');
                      setError('');
                    }}
                  />
                </View>
              </View>
            );
          })
        )}
      </View>

      <AppModal
        visible={dialogOpen}
        title={editing ? '编辑模型接口' : '添加模型接口'}
        busy={writeBusy}
        onRequestClose={() => {
          if (!writeBusy) {
            setDialogOpen(false);
            setEditing(null);
            setDialogIssue(null);
          }
        }}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        actions={
          <>
            <AppButton
              label="取消"
              variant="secondary"
              disabled={writeBusy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => {
                setDialogOpen(false);
                setEditing(null);
                setDialogIssue(null);
              }}
            />
            <AppButton
              label={editing ? '保存接口' : '添加接口'}
              variant="primary"
              busy={writeBusy}
              busyLabel="正在保存…"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => void saveDraft()}
            />
          </>
        }
      >
        <ScrollView style={{ maxHeight: Math.max(240, windowHeight * 0.56) }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: space.sm }}>
            <AppTextField
              label="接口名称"
              value={draft.name}
              maxLength={MAX_AI_PROVIDER_NAME_LENGTH}
              error={nameError}
              editable={!writeBusy}
              appearanceStyle={appearanceStyle}
              colors={colors}
              onChangeText={(name) => updateDraft({ name })}
            />
            <View style={styles.field}>
              <Text style={muted}>厂商类型</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel="厂商类型" style={styles.choices}>
                {AI_PROVIDER_KINDS.map((kind) => {
                  const checked = draft.kind === kind;
                  return (
                    <FeedbackPressable
                      key={kind}
                      feedbackStyle={appearanceStyle}
                      motion={motion}
                      rippleColor={colors.ripple}
                      accessibilityRole="radio"
                      accessibilityLabel={AI_PROVIDER_KIND_LABELS[kind]}
                      accessibilityState={{ checked, disabled: writeBusy }}
                      disabled={writeBusy}
                      onPress={() => {
                        setDraft((currentDraft) => ({
                          ...currentDraft,
                          kind,
                          baseUrl:
                            currentDraft.baseUrl === AI_PROVIDER_PRESETS[currentDraft.kind].baseUrl
                              ? AI_PROVIDER_PRESETS[kind].baseUrl
                              : currentDraft.baseUrl,
                        }));
                        setDialogIssue(null);
                      }}
                      onAccessibilityTap={() => {
                        setDraft((currentDraft) => ({
                          ...currentDraft,
                          kind,
                          baseUrl:
                            currentDraft.baseUrl === AI_PROVIDER_PRESETS[currentDraft.kind].baseUrl
                              ? AI_PROVIDER_PRESETS[kind].baseUrl
                              : currentDraft.baseUrl,
                        }));
                        setDialogIssue(null);
                      }}
                      style={[
                        styles.control,
                        styles.option,
                        { borderRadius: tokens.radii.control },
                        {
                          borderColor: checked ? colors.accent : colors.controlBorder,
                          backgroundColor: checked ? colors.selected : colors.surface,
                        },
                      ]}
                      contentStyle={{ alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Text style={[styles.controlText, checked ? { color: colors.accent, fontWeight: '600' } : ink]}>
                        {AI_PROVIDER_KIND_LABELS[kind]}
                      </Text>
                    </FeedbackPressable>
                  );
                })}
              </View>
            </View>
            <AppTextField
              label="基础地址"
              value={draft.baseUrl}
              maxLength={MAX_AI_BASE_URL_LENGTH}
              error={baseUrlError}
              editable={!writeBusy}
              appearanceStyle={appearanceStyle}
              colors={colors}
              onChangeText={(baseUrl) => updateDraft({ baseUrl })}
            />
            <Text style={muted}>只接受 HTTPS 或本机回环 HTTP 地址，不包含查询串或片段。</Text>
            <AppTextField
              label="模型名称"
              value={draft.model}
              maxLength={MAX_AI_MODEL_LENGTH}
              error={modelError}
              editable={!writeBusy}
              appearanceStyle={appearanceStyle}
              colors={colors}
              onChangeText={(model) => updateDraft({ model })}
            />
            <AppTextField
              label="API 密钥"
              value={draft.apiKey}
              maxLength={MAX_AI_API_KEY_LENGTH}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              editable={!writeBusy && !clearSavedKey}
              placeholder={editingHasSavedKey ? '已保存密钥；留空保持不变' : '保存在本机；可留空用于本机服务'}
              appearanceStyle={appearanceStyle}
              colors={colors}
              onChangeText={(apiKey) => updateDraft({ apiKey })}
            />
            {editingHasSavedKey && (
              <FeedbackPressable
                feedbackStyle={appearanceStyle}
                motion={motion}
                rippleColor={colors.ripple}
                accessibilityRole="checkbox"
                accessibilityLabel="清除已保存的密钥"
                accessibilityState={{ checked: clearSavedKey, disabled: writeBusy }}
                disabled={writeBusy}
                onPress={() => {
                  setClearSavedKey((value) => !value);
                  setDialogIssue(null);
                }}
                onAccessibilityTap={() => {
                  setClearSavedKey((value) => !value);
                  setDialogIssue(null);
                }}
                style={styles.checkRow}
              >
                <View
                  style={[
                    styles.checkboxBox,
                    {
                      borderColor: clearSavedKey ? colors.accent : colors.controlBorder,
                      backgroundColor: clearSavedKey ? colors.accent : colors.surface,
                      borderRadius: shape.checkbox,
                    },
                  ]}
                >
                  {clearSavedKey && <Text style={{ color: colors.onAccent, fontWeight: '700' }}>✓</Text>}
                </View>
                <Text style={[styles.controlText, ink]}>清除已保存的密钥</Text>
              </FeedbackPressable>
            )}
            <Text style={muted}>已保存的密钥不会显示；留空表示保持不变。密钥只保存在本机数据库。</Text>
            {Boolean(generalError) && (
              <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger }}>
                {generalError}
              </Text>
            )}
          </View>
        </ScrollView>
      </AppModal>

      <AppModal
        visible={Boolean(deleteTarget)}
        title="删除模型接口"
        busy={writeBusy}
        onRequestClose={() => {
          if (!writeBusy) {
            setDeleteTarget(null);
            setDeleteError('');
          }
        }}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        actions={
          <>
            <AppButton
              label="取消"
              variant="secondary"
              disabled={writeBusy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => {
                setDeleteTarget(null);
                setDeleteError('');
              }}
            />
            <AppButton
              label={deleteError ? '重试删除' : '删除'}
              variant="danger"
              busy={writeBusy}
              busyLabel="正在删除…"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => void confirmDelete()}
            />
          </>
        }
      >
        <View style={{ gap: space.xs }}>
          <Text style={ink}>
            确定删除模型接口「{deleteTarget?.name ?? ''}」？该接口保存的密钥与配置会一并移除。
          </Text>
          <Text style={muted}>
            已有对话与学习记录不会删除；之后可重新添加接口，或把其他接口设为当前。
          </Text>
          {Boolean(deleteError) && (
            <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger }}>
              {deleteError}
            </Text>
          )}
        </View>
      </AppModal>
    </View>
  );
}

const localStyles = StyleSheet.create({
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs },
});
