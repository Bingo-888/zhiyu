import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  formatProjectDeletionLines,
  MAX_PROJECT_TITLE_LENGTH,
  PERMISSION_MODE_LABELS,
  type Project,
  type ProjectDeletionSummary,
  type ProjectRepository,
} from '@zhiyu/storage';
import { nativeStyles as styles, type ThemeColors } from './theme';

export type ProjectDialogState =
  | { kind: 'closed' }
  | { kind: 'create'; title: string; error: string }
  | { kind: 'rename'; project: Project; title: string; error: string }
  | { kind: 'delete'; summary: ProjectDeletionSummary; acknowledged: boolean; error: string };

interface ProjectsSectionProps {
  ready: boolean;
  repo: ProjectRepository | null;
  unavailableReason: string;
  projects: Project[];
  dialog: ProjectDialogState;
  busy: boolean;
  duration: number;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  surface: { backgroundColor: string; borderColor: string; borderRadius: number };
  controlRadius: { borderRadius: number };
  onOpen: (project: Project) => void;
  onRename: (project: Project) => void;
  onDelete: (project: Project) => void;
  onDialogChange: (next: ProjectDialogState) => void;
  onSubmitDialog: () => void;
}

export function ProjectsSection({
  ready,
  repo,
  unavailableReason,
  projects,
  dialog,
  busy,
  duration,
  theme,
  colors,
  surface,
  controlRadius,
  onOpen,
  onRename,
  onDelete,
  onDialogChange,
  onSubmitDialog,
}: ProjectsSectionProps) {
  const ink = { color: colors.ink };
  const muted = { color: colors.muted };
  const deletionLines = dialog.kind === 'delete' ? formatProjectDeletionLines(dialog.summary) : [];

  return (
    <>
      {!ready ? (
        <View style={[styles.surface, styles.empty, surface]}>
          <Text style={muted}>正在打开本地数据库…</Text>
        </View>
      ) : !repo ? (
        <View style={[styles.surface, styles.empty, surface]}>
          <Text style={muted}>暂无项目</Text>
          {Boolean(unavailableReason) && <Text style={[muted, styles.hint]}>{unavailableReason}</Text>}
        </View>
      ) : projects.length === 0 ? (
        <View style={[styles.surface, styles.empty, surface]}>
          <Text style={muted}>暂无项目</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {projects.map((project) => (
            <View key={project.id} style={[styles.surface, styles.projectCard, surface]}>
              <View style={styles.projectInfo}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={project.title}
                  onPress={() => onOpen(project)}
                  onAccessibilityTap={() => onOpen(project)}
                >
                  <Text style={[styles.heading, ink]}>{project.title}</Text>
                </Pressable>
                <Text style={muted}>AI 权限模式：{PERMISSION_MODE_LABELS[project.permissionMode]}</Text>
              </View>
              <View style={styles.choices}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`重命名 ${project.title}`}
                  onPress={() => onRename(project)}
                  onAccessibilityTap={() => onRename(project)}
                  style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
                >
                  <Text style={[styles.controlText, ink]}>重命名</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`删除 ${project.title}`}
                  onPress={() => onDelete(project)}
                  onAccessibilityTap={() => onDelete(project)}
                  style={[styles.control, styles.option, controlRadius, { borderColor: colors.danger }]}
                >
                  <Text style={[styles.controlText, { color: colors.danger }]}>删除</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      )}

      <Modal
        visible={dialog.kind !== 'closed'}
        transparent
        animationType={duration ? 'fade' : 'none'}
        onRequestClose={() => { if (!busy) onDialogChange({ kind: 'closed' }); }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
          style={styles.modalBackdrop}
        >
          <ScrollView
            style={styles.fill}
            contentContainerStyle={styles.modalScroll}
            keyboardShouldPersistTaps="handled"
          >
            <View style={[styles.surface, styles.modalCard, surface]}>
            {dialog.kind !== 'closed' && (
              <>
                <Text accessibilityRole="header" style={[styles.heading, ink]}>
                  {dialog.kind === 'create' ? '新建项目' : dialog.kind === 'rename' ? '重命名项目' : '删除项目'}
                </Text>

                {dialog.kind === 'create' || dialog.kind === 'rename' ? (
                  <View style={styles.field}>
                    <Text style={muted}>项目名称</Text>
                    <TextInput
                      accessibilityLabel="项目名称"
                      placeholder="例如：线性代数、英语精读"
                      placeholderTextColor={colors.muted}
                      maxLength={MAX_PROJECT_TITLE_LENGTH}
                      returnKeyType="done"
                      value={dialog.title}
                      onChangeText={(text) => onDialogChange({ ...dialog, title: text, error: '' })}
                      onSubmitEditing={onSubmitDialog}
                      style={[styles.input, controlRadius, { borderColor: colors.line, color: colors.ink, backgroundColor: colors.canvas }]}
                    />
                  </View>
                ) : (
                  <View style={styles.field}>
                    <Text style={ink}>
                      确定删除项目「{dialog.summary.project.title}」吗？该项目下的全部数据会一起从本机删除，且无法恢复。
                    </Text>
                    {deletionLines.length > 0 ? (
                      deletionLines.map((line) => (
                        <Text key={line} style={muted}>{line}</Text>
                      ))
                    ) : (
                      <Text style={muted}>该项目暂无关联学习记录。</Text>
                    )}
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityLabel="我已知晓，删除后无法恢复"
                      accessibilityState={{ checked: dialog.acknowledged }}
                      onPress={() => onDialogChange({ ...dialog, acknowledged: !dialog.acknowledged, error: '' })}
                      onAccessibilityTap={() => onDialogChange({ ...dialog, acknowledged: !dialog.acknowledged, error: '' })}
                      style={[styles.control, styles.checkRow]}
                    >
                      <View style={[styles.checkboxBox, { borderColor: dialog.acknowledged ? colors.accent : colors.line, backgroundColor: dialog.acknowledged ? colors.accent : 'transparent' }]}>
                        {dialog.acknowledged && <Text style={{ color: theme === 'dark' ? '#101510' : '#ffffff', fontSize: 12, fontWeight: '700' }}>✓</Text>}
                      </View>
                      <Text style={ink}>我已知晓，删除后无法恢复</Text>
                    </Pressable>
                  </View>
                )}

                {Boolean(dialog.error) && <Text style={{ color: colors.danger }}>{dialog.error}</Text>}

                <View style={styles.modalActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="取消"
                    disabled={busy}
                    onPress={() => onDialogChange({ kind: 'closed' })}
                    onAccessibilityTap={() => onDialogChange({ kind: 'closed' })}
                    style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
                  >
                    <Text style={[styles.controlText, ink]}>取消</Text>
                  </Pressable>
                  {dialog.kind === 'delete' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="确认删除"
                      accessibilityState={{ disabled: !dialog.acknowledged || busy }}
                      disabled={!dialog.acknowledged || busy}
                      onPress={onSubmitDialog}
                      onAccessibilityTap={onSubmitDialog}
                      style={[
                        styles.control,
                        styles.option,
                        controlRadius,
                        { borderColor: colors.danger, opacity: !dialog.acknowledged || busy ? 0.5 : 1 },
                      ]}
                    >
                      <Text style={[styles.controlText, { color: colors.danger, fontWeight: '600' }]}>确认删除</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={dialog.kind === 'create' ? '创建' : '保存'}
                      disabled={busy}
                      onPress={onSubmitDialog}
                      onAccessibilityTap={onSubmitDialog}
                      style={[styles.control, controlRadius, { backgroundColor: colors.accent }]}
                    >
                      <Text style={[styles.controlText, { color: theme === 'dark' ? '#101510' : '#ffffff', fontWeight: '600' }]}>
                        {dialog.kind === 'create' ? '创建' : '保存'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </>
            )}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}
