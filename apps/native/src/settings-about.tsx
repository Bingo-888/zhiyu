import { Image, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useState } from 'react';
import { strToU8 } from 'fflate';
import { space, styleTokens, type DesignMotion, type DesignStyle } from '@zhiyu/design';
import { normalizeAppVersion } from '@zhiyu/storage';
import brandIcon from '../assets/icons/brand.png';
import { exportNativeFile, writeNativeTempBytes } from './native-files';
import { nativeStyles as styles, type ThemeColors } from './theme';
import { AppButton, AppModal, SurfaceCard } from './ui';

type LicenseId = 'license' | 'third-party' | 'bundle';

const LICENSE_FILES: ReadonlyArray<{
  id: LicenseId;
  title: string;
  description: string;
  filename: string;
}> = [
  { id: 'license', title: '知屿 MIT 许可证', description: '应用源代码的 MIT 许可正文。', filename: 'zhiyu-LICENSE.txt' },
  { id: 'third-party', title: '第三方组件声明', description: '随应用分发的主要开源组件与许可证说明。', filename: 'zhiyu-THIRD-PARTY.txt' },
  { id: 'bundle', title: '依赖许可证汇编', description: '按需加载应用与主要依赖的许可证汇编。', filename: 'zhiyu-OPEN-SOURCE-LICENSES.txt' },
];

type LoadedLicense = { id: LicenseId; title: string; text: string };

async function loadLicense(id: LicenseId): Promise<string> {
  const module = await import('./license-text');
  if (id === 'license') return module.APP_LICENSE_TEXT;
  if (id === 'third-party') return module.THIRD_PARTY_LICENSE_TEXT;
  return module.DEPENDENCY_LICENSE_BUNDLE;
}

export function AboutSettingsPanel({
  version,
  appearanceStyle,
  motion,
  theme,
  colors,
  surface,
  windowWidth,
  windowHeight,
}: {
  version: string;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  surface: ViewStyle;
  windowWidth: number;
  windowHeight: number;
}) {
  const tokens = styleTokens[appearanceStyle];
  const [viewer, setViewer] = useState<LoadedLicense | null>(null);
  const [loadingId, setLoadingId] = useState<LicenseId | ''>('');
  const [failure, setFailure] = useState<{ file: (typeof LICENSE_FILES)[number]; message: string } | null>(null);
  const [status, setStatus] = useState('');
  const ink = { color: colors.ink };
  const muted = { color: colors.inkSecondary };
  const normalizedVersion = normalizeAppVersion(version);

  async function viewLicense(file: (typeof LICENSE_FILES)[number]) {
    setLoadingId(file.id);
    setFailure(null);
    try {
      const text = await loadLicense(file.id);
      if (!text.trim()) throw new Error('许可证正文为空');
      setViewer({ id: file.id, title: file.title, text });
    } catch (error) {
      setFailure({
        file,
        message: error instanceof Error ? error.message : '无法加载许可证正文',
      });
    } finally {
      setLoadingId('');
    }
  }

  async function exportLicense(file: (typeof LICENSE_FILES)[number]) {
    setLoadingId(file.id);
    setFailure(null);
    setStatus('');
    try {
      const text = await loadLicense(file.id);
      const tempId = `license-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      await writeNativeTempBytes(tempId, strToU8(text));
      const saved = await exportNativeFile(tempId, file.filename);
      setStatus(saved ? `已下载 ${file.filename}` : '已取消下载');
    } catch (error) {
      setFailure({
        file,
        message: error instanceof Error ? error.message : '无法导出许可证',
      });
    } finally {
      setLoadingId('');
    }
  }

  return (
    <View style={styles.list}>
      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={styles.settings}
      >
        <View style={aboutStyles.identity}>
          <Image
            source={brandIcon}
            style={[aboutStyles.mark, { borderColor: colors.line, backgroundColor: colors.inset, borderRadius: tokens.radii.card }]}
            accessibilityIgnoresInvertColors
          />
          <View style={{ flex: 1, minWidth: 0, gap: space.xxs }}>
            <Text accessibilityRole="header" style={[styles.heading, ink]}>
              知屿 · v{normalizedVersion}
            </Text>
            <Text style={muted}>
              本地离线定位：项目、资料、学习目录、卡片、测验与设置保存在当前设备。只有你主动发送 AI
              请求时，才访问已配置的模型接口。
            </Text>
          </View>
        </View>
        <Text style={muted}>版本号直接读取发布包元数据，随发布自动更新。</Text>
        <Text style={muted}>不包含在线账户、更新检查或自动联网入口。</Text>
        <Text style={muted}>许可证正文只在点击查看或导出时读取，不阻塞设置页打开。</Text>
      </SurfaceCard>

      <View style={[styles.surface, styles.settings, surface]}>
        <Text accessibilityRole="header" style={[styles.heading, ink]}>
          开源许可证
        </Text>
        <Text style={muted}>应用自身与随包分发的第三方组件均保留其许可证和版权声明。</Text>
        {Boolean(status) && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontWeight: '600' }}>
            {status}
          </Text>
        )}
        {LICENSE_FILES.map((file) => {
          const loading = loadingId === file.id;
          const fileFailure = failure?.file.id === file.id ? failure : null;
          return (
            <View
              key={file.id}
              style={[
                aboutStyles.licenseCard,
                {
                  borderColor: colors.line,
                  backgroundColor: colors.inset,
                  borderRadius: tokens.radii.inset,
                },
              ]}
            >
              <Text style={[styles.controlText, ink, { fontWeight: '600' }]}>{file.title}</Text>
              <Text style={muted}>{file.description}</Text>
              <View style={styles.choices}>
                <AppButton
                  label="查看正文"
                  accessibilityLabel={`查看 ${file.title}`}
                  variant="secondary"
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                  busy={loading}
                  busyLabel="正在加载…"
                  onPress={() => void viewLicense(file)}
                />
                <AppButton
                  label="下载"
                  accessibilityLabel={`下载 ${file.title}`}
                  variant="secondary"
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                  disabled={loading}
                  onPress={() => void exportLicense(file)}
                />
              </View>
              {fileFailure && (
                <View style={styles.choices}>
                  <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger, flexBasis: '100%' }}>
                    {fileFailure.message}
                  </Text>
                  <AppButton
                    label="重试"
                    variant="secondary"
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                    onPress={() => void viewLicense(file)}
                  />
                </View>
              )}
            </View>
          );
        })}
      </View>

      <AppModal
        visible={Boolean(viewer)}
        title={viewer?.title ?? '开源许可证'}
        onRequestClose={() => setViewer(null)}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        actions={
          <AppButton
            label="关闭"
            variant="secondary"
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            onPress={() => setViewer(null)}
          />
        }
      >
        <ScrollView style={{ maxHeight: Math.max(220, windowHeight * 0.5) }}>
          <Text selectable style={[styles.controlText, { color: colors.ink }]}>
            {viewer?.text ?? ''}
          </Text>
        </ScrollView>
      </AppModal>
    </View>
  );
}

const aboutStyles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  mark: { width: 64, height: 64, borderWidth: StyleSheet.hairlineWidth },
  licenseCard: { borderWidth: 1, padding: space.sm, gap: space.xs },
});
