import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  LayoutAnimation,
  Platform,
  StyleSheet,
  Text,
  UIManager,
  View,
  findNodeHandle,
} from 'react-native';
import {
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  buildProjectOutline,
  goalText,
  outlineDeletionMessage,
  type ProjectOutlineAction,
  type ProjectOutlineChapter,
  type ProjectOutlineTask,
  type ProjectOutlineTaskKind,
  type ProjectRepository,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { FeedbackPressable } from './feedback';
import {
  outlineArrivalExists,
  scheduleSearchArrivalFocus,
  searchArrivalHighlight,
  type ArrivalFocusScheduler,
} from './search-arrival-native';
import type { ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  AppTextField,
  Badge,
  SurfaceCard,
  TideProgress,
} from './ui';

const arrivalFrameScheduler: ArrivalFocusScheduler = (run) => {
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
};

type Editor =
  | {
      mode: 'chapter';
      id?: string;
      title: string;
      parentId: string;
    }
  | {
      mode: 'task';
      id?: string;
      kind: ProjectOutlineTaskKind;
      title: string;
      parentId: string;
      sourceId: string;
      range: string;
    };

type DeleteTarget = { id: string; label: string; message: string };

const kindLabel: Record<ProjectOutlineTaskKind, string> = {
  material: '资料',
  deck: '牌组',
  quiz: '测验',
};

function flattenChapters(chapters: readonly ProjectOutlineChapter[]) {
  const result: ProjectOutlineChapter[] = [];
  const visit = (node: ProjectOutlineChapter) => {
    result.push(node);
    node.children.forEach(visit);
  };
  chapters.forEach(visit);
  return result;
}

function subtree(node: ProjectOutlineChapter) {
  return flattenChapters([node]);
}

function heightOf(node: ProjectOutlineChapter): number {
  return 1 + Math.max(0, ...node.children.map(heightOf));
}

function moveWithLayout(motion: DesignMotion) {
  if (motion !== 'reduced') {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  }
}

function canMoveFurther(
  workspace: Workspace,
  id: string,
  delta: -1 | 1,
) {
  const chapter = workspace.chapters.find((item) => item.id === id);
  if (chapter) {
    const siblings = workspace.chapters.filter(
      (item) => item.parent_id === chapter.parent_id,
    );
    const index = siblings.findIndex((item) => item.id === id);
    return index >= 0 && Boolean(siblings[index + delta]);
  }
  const task = workspace.tasks.find((item) => item.id === id);
  if (!task) return false;
  const siblings = workspace.tasks.filter(
    (item) => item.chapter_id === task.chapter_id,
  );
  const index = siblings.findIndex((item) => item.id === id);
  return index >= 0 && Boolean(siblings[index + delta]);
}

function Choice({
  label,
  hint,
  selected,
  disabled,
  onPress,
  appearanceStyle,
  motion,
  colors,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
}) {
  const tokens = styleTokens[appearanceStyle];
  return (
    <FeedbackPressable
      feedbackStyle={appearanceStyle}
      motion={motion}
      rippleColor={colors.ripple}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={{
        minHeight: tokens.density.minTarget,
        flexGrow: 1,
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.line,
        borderRadius: tokens.radii.control,
        backgroundColor: selected ? colors.accentSoft : colors.inset,
        opacity: disabled ? 0.55 : 1,
      }}
      contentStyle={{ gap: space.xxs, alignItems: 'flex-start' }}
    >
      <Text style={{ color: selected ? colors.accent : colors.ink }}>
        {label}
      </Text>
      {hint ? (
        <Text style={{ color: colors.inkSecondary }}>{hint}</Text>
      ) : null}
    </FeedbackPressable>
  );
}

export function NativeOutlineSection({
  projectId,
  workspace,
  repo,
  colors,
  appearanceStyle,
  motion,
  theme,
  windowWidth,
  windowHeight,
  collapsed,
  onToggleCollapsed,
  onMutate,
  onOpenAction,
  onImportSources,
  onAskAi,
  startIntent,
  onStartIntentHandled,
  arrival,
  onArrivalResult,
  onHeadingNode,
  revealRow,
}: {
  projectId: string;
  workspace: Workspace;
  repo: ProjectRepository;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
  windowHeight: number;
  collapsed: ReadonlySet<string>;
  onToggleCollapsed: (id: string) => void;
  onMutate: (
    action: (repo: ProjectRepository) => Promise<unknown>,
    message: string,
  ) => Promise<Workspace | null>;
  onOpenAction: (action: ProjectOutlineAction) => void;
  onImportSources: () => void;
  onAskAi: () => void;
  startIntent?: 'chapter' | 'deck' | 'quiz' | null;
  onStartIntentHandled?: () => void;
  arrival?: SearchArrival | null;
  onArrivalResult?: (found: boolean) => void;
  onHeadingNode?: (node: View | null) => void;
  revealRow?: (row: View | null | undefined) => void;
}) {
  const tokens = styleTokens[appearanceStyle];
  const outline = useMemo(
    () => buildProjectOutline(workspace, Date.now()),
    [workspace],
  );
  const chapters = useMemo(() => flattenChapters(outline.chapters), [outline]);
  const [editor, setEditor] = useState<Editor>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletion, setDeletion] = useState<DeleteTarget>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [menu, setMenu] = useState<string>();
  const [actionError, setActionError] = useState('');
  const [liveMessage, setLiveMessage] = useState('');
  const [flashKey, setFlashKey] = useState<string>();
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moveQueue = useRef(Promise.resolve());
  const busy = useRef(false);
  const focusTargets = useRef(new Map<string, View | null>());
  const [arrivalTarget, setArrivalTarget] = useState<SearchArrival | null>(null);
  const arrivalHandledRef = useRef<SearchArrival | null>(null);
  const chapterHeadingRefs = useRef(new Map<string, View | null>());
  const taskHeadingRefs = useRef(new Map<string, View | null>());
  const revealRowRef = useRef(revealRow);
  revealRowRef.current = revealRow;
  const onArrivalResultRef = useRef(onArrivalResult);
  onArrivalResultRef.current = onArrivalResult;

  // 宿主已先把目标章节/任务点的祖先分支展开；这里等真实标题节点挂载后聚焦并高亮。
  useEffect(() => {
    if (!arrival || (arrival.kind !== 'chapter' && arrival.kind !== 'task')) {
      return undefined;
    }
    if (arrivalHandledRef.current === arrival) return undefined;
    arrivalHandledRef.current = arrival;
    if (!outlineArrivalExists(outline.chapters, arrival)) {
      onArrivalResultRef.current?.(false);
      return undefined;
    }
    setArrivalTarget(arrival);
    const readNode = () =>
      arrival.kind === 'chapter'
        ? chapterHeadingRefs.current.get(arrival.id) ?? null
        : taskHeadingRefs.current.get(arrival.id) ?? null;
    revealRowRef.current?.(readNode());
    return scheduleSearchArrivalFocus(
      () => focusNativeView(readNode()),
      (found) => {
        if (!found) setArrivalTarget(null);
        onArrivalResultRef.current?.(found);
      },
      { scheduler: arrivalFrameScheduler },
    );
  }, [arrival]);

  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const manager = UIManager as typeof UIManager & {
      setLayoutAnimationEnabledExperimental?: (enabled: boolean) => void;
    };
    manager.setLayoutAnimationEnabledExperimental?.(true);
  }, []);

  function openEditor(next: Editor) {
    setEditor(next);
    setErrors({});
    setFormError('');
  }

  function startChapter(parentId = '') {
    openEditor({ mode: 'chapter', title: '', parentId });
  }

  function startTask(parentId: string, kind: ProjectOutlineTaskKind) {
    openEditor({
      mode: 'task',
      kind,
      title: '',
      parentId,
      sourceId: workspace.sources[0]?.id ?? '',
      range: '',
    });
  }

  function editChapter(chapter: ProjectOutlineChapter) {
    openEditor({
      mode: 'chapter',
      id: chapter.id,
      title: chapter.title,
      parentId: chapter.parentId ?? '',
    });
  }

  function editTask(task: ProjectOutlineTask) {
    const source = workspace.tasks.find((item) => item.id === task.id);
    if (!source) return;
    openEditor({
      mode: 'task',
      id: task.id,
      kind: task.kind,
      title: task.title,
      parentId: source.chapter_id,
      sourceId: source.source_id,
      range: task.kind === 'material' ? goalText(source) : '',
    });
  }

  useEffect(() => {
    if (!startIntent) return;
    if (startIntent === 'chapter') {
      startChapter();
      onStartIntentHandled?.();
      return;
    }
    const first = outline.chapters[0];
    if (first) {
      startTask(first.id, startIntent);
      onStartIntentHandled?.();
    }
  }, [startIntent, outline.chapters.length]);

  function parentCandidates(current: Editor | undefined) {
    let blocked = new Set<string>();
    let height = 1;
    if (current?.mode === 'chapter' && current.id) {
      const node = chapters.find((chapter) => chapter.id === current.id);
      if (node) {
        blocked = new Set(subtree(node).map((chapter) => chapter.id));
        height = heightOf(node);
      }
    }
    return [
      { id: '', label: '顶级章节', disabled: false },
      ...chapters.map((chapter) => ({
        id: chapter.id,
        label: `${'　'.repeat(chapter.depth - 1)}${chapter.number} ${chapter.title}`,
        disabled: blocked.has(chapter.id) || chapter.depth + height > 3,
      })),
    ];
  }

  function validate(current: Editor) {
    const result: Record<string, string> = {};
    if (!current.title.trim()) {
      result.title =
        current.mode === 'chapter'
          ? '请填写章节名称'
          : current.kind === 'material'
            ? '请填写资料任务名称'
            : current.kind === 'deck'
              ? '请填写牌组名称'
              : '请填写测验名称';
    }
    if (current.mode === 'task' && !current.parentId) {
      result.parent = '请选择所属章节';
    }
    if (current.mode === 'task' && current.kind === 'material') {
      const selected = workspace.sources.find(
        (item) => item.id === current.sourceId,
      );
      if (!selected) result.source = '请选择一份项目资料';
      if (selected?.kind !== 'video' && !current.range.trim()) {
        result.range =
          selected?.kind === 'book'
            ? '请填写章节序号'
            : '请填写页码范围，例如 1-5';
      }
    }
    return result;
  }

  async function save() {
    if (!editor || busy.current) return;
    const checked = validate(editor);
    setErrors(checked);
    setFormError('');
    if (Object.keys(checked).length) return;
    busy.current = true;
    setSaving(true);
    const title = editor.title.trim();
    try {
      if (editor.mode === 'chapter') {
        await onMutate(
          (repository) =>
            repository.chapter(
              projectId,
              title,
              editor.parentId || null,
              editor.id,
            ),
          editor.id ? '章节已保存' : '章节已创建',
        );
      } else {
        await onMutate(
          (repository) => {
            if (editor.kind === 'quiz') {
              if (editor.id) {
                const quiz = workspace.quizzes.find(
                  (item) => item.taskPointId === editor.id,
                );
                if (!quiz) throw new Error('找不到此任务点关联的测验');
                return repository.updateQuizTask(
                  projectId,
                  quiz.id,
                  title,
                  editor.parentId,
                );
              }
              return repository.createQuizTask(
                projectId,
                editor.parentId,
                title,
              );
            }
            if (editor.kind === 'deck') {
              return repository.saveDeckTask(projectId, {
                chapter: editor.parentId,
                title,
                id: editor.id,
              });
            }
            return repository.saveTask(projectId, {
              chapter: editor.parentId,
              title,
              source: editor.sourceId,
              range: editor.range.trim(),
              id: editor.id,
            });
          },
          editor.id
            ? `${kindLabel[editor.kind]}任务已保存`
            : `${kindLabel[editor.kind]}任务已创建`,
        );
      }
      setEditor(undefined);
      setErrors({});
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : '保存失败，请稍后重试',
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function remove() {
    if (!deletion || busy.current) return;
    busy.current = true;
    setDeleting(true);
    setDeleteError('');
    try {
      await onMutate(
        (repository) => repository.removeNode(projectId, deletion.id),
        `已删除${deletion.label}`,
      );
      setDeletion(undefined);
    } catch (cause) {
      setDeleteError(
        cause instanceof Error ? cause.message : '删除失败，请稍后重试',
      );
    } finally {
      busy.current = false;
      setDeleting(false);
    }
  }

  function queueMove(key: string, title: string, delta: -1 | 1) {
    setActionError('');
    moveQueue.current = moveQueue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          if (motion !== 'reduced') {
            LayoutAnimation.configureNext(
              LayoutAnimation.Presets.easeInEaseOut,
            );
          }
          const next = await onMutate(
            (repository) => repository.shift(projectId, key, delta),
            delta < 0 ? '已上移' : '已下移',
          );
          const focusDelta: -1 | 1 =
            next && !canMoveFurther(next, key, delta)
              ? delta < 0
                ? 1
                : -1
              : delta;
          const message = `${title}${delta < 0 ? '已上移' : '已下移'}`;
          setLiveMessage(message);
          setFlashKey(key);
          if (flashTimer.current) clearTimeout(flashTimer.current);
          flashTimer.current = setTimeout(() => setFlashKey(undefined), 1100);
          requestAnimationFrame(() => {
            const focusKey = `${key}:${focusDelta < 0 ? 'up' : 'down'}`;
            const handle = findNodeHandle(focusTargets.current.get(focusKey) ?? null);
            if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
          });
        } catch (cause) {
          setActionError(
            cause instanceof Error ? cause.message : '无法调整顺序，请重试',
          );
        }
      });
  }

  function toggleChapter(id: string) {
    moveWithLayout(motion);
    onToggleCollapsed(id);
  }

  const rowStyle = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexWrap: 'wrap' as const,
    gap: space.xxs,
  };
  const section = {
    gap: space.md,
    minWidth: 0,
  };
  const paper = {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: tokens.radii.card,
    padding: space.md,
    gap: space.xs,
  };

  function menuFor(id: string, label: string) {
    return (
      <View style={{ gap: space.xxs }}>
        <AppButton
          label="更多"
          accessibilityLabel={`${label}的更多操作`}
          variant="text"
          onPress={() => setMenu((open) => (open === id ? undefined : id))}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
        {menu === id && (
          <AppButton
            label="删除…"
            accessibilityLabel={`删除${label}`}
            variant="dangerText"
            onPress={() => {
              setMenu(undefined);
              setDeleteError('');
              setDeletion({
                id,
                label,
                message: outlineDeletionMessage(workspace, id),
              });
            }}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        )}
      </View>
    );
  }

  function renderTask(
    task: ProjectOutlineTask,
    index: number,
    siblings: readonly ProjectOutlineTask[],
  ) {
    const flash = flashKey === task.id;
    const arrivalHere = arrivalTarget?.kind === 'task' && arrivalTarget.id === task.id;
    return (
      <View
        key={task.id}
        style={[
          paper,
          {
            padding: space.sm,
            backgroundColor: flash ? colors.accentSoft : colors.inset,
            borderColor: flash ? colors.accent : colors.line,
          },
          arrivalHere ? searchArrivalHighlight(colors) : null,
        ]}
      >
        <View style={rowStyle}>
          <Badge
            label={task.kindLabel}
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
          <Text
            ref={(node) => {
              taskHeadingRefs.current.set(task.id, node);
            }}
            {...(Platform.OS === 'windows' &&
            ((arrival?.kind === 'task' && arrival.id === task.id) ||
              (arrivalTarget?.kind === 'task' && arrivalTarget.id === task.id))
              ? { focusable: true }
              : null)}
            accessibilityRole="header"
            style={{
              flexShrink: 1,
              minWidth: 120,
              color: task.completed ? colors.inkSecondary : colors.ink,
              fontSize: typography.cardTitle.size,
              lineHeight: typography.cardTitle.lineHeight,
              fontWeight: task.completed ? '400' : '600',
              textDecorationLine: task.completed ? 'line-through' : 'none',
            }}
          >
            {task.title}
          </Text>
          <Badge
            label={`${task.completed ? '✓ ' : ''}${task.statusLabel}`}
            tone={
              task.status === 'error'
                ? 'danger'
                : task.status === 'completed'
                  ? 'accent'
                  : task.status === 'due' || task.status === 'suspended'
                    ? 'buoy'
                    : 'neutral'
            }
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
        </View>
        <Text style={{ color: colors.inkSecondary }}>{task.summary}</Text>
        <View style={rowStyle}>
          {task.action && (
            <AppButton
              label={task.action.label}
              onPress={() => onOpenAction(task.action!)}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          )}
          <AppButton
            label="编辑"
            variant="text"
            onPress={() => editTask(task)}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <AppButton
            ref={(node) => {
              focusTargets.current.set(`${task.id}:up`, node);
            }}
            label={index === 0 ? '上移（已到顶）' : '上移'}
            disabled={index === 0}
            variant="text"
            onPress={() => queueMove(task.id, `任务「${task.title}」`, -1)}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <AppButton
            ref={(node) => {
              focusTargets.current.set(`${task.id}:down`, node);
            }}
            label={index === siblings.length - 1 ? '下移（已到底）' : '下移'}
            disabled={index === siblings.length - 1}
            variant="text"
            onPress={() => queueMove(task.id, `任务「${task.title}」`, 1)}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          {menuFor(task.id, `任务「${task.title}」`)}
        </View>
      </View>
    );
  }

  function renderChapter(
    chapter: ProjectOutlineChapter,
    index: number,
    siblings: readonly ProjectOutlineChapter[],
  ) {
    const isCollapsed = collapsed.has(chapter.id);
    const hasBranch =
      chapter.tasks.length > 0 || chapter.children.length > 0;
    const flash = flashKey === chapter.id;
    const arrivalHere =
      arrivalTarget?.kind === 'chapter' && arrivalTarget.id === chapter.id;
    return (
      <View key={chapter.id} style={section}>
        <View
          style={[
            paper,
            {
              backgroundColor: flash ? colors.accentSoft : colors.surface,
              borderColor: flash ? colors.accent : colors.line,
            },
            arrivalHere ? searchArrivalHighlight(colors) : null,
          ]}
        >
          <View style={rowStyle}>
            <Text
              style={{
                color: colors.accent,
                fontSize: typography.label.size,
                lineHeight: typography.label.lineHeight,
                fontWeight: '600',
              }}
            >
              {chapter.number}
            </Text>
            <Text
              ref={(node) => {
                chapterHeadingRefs.current.set(chapter.id, node);
              }}
              {...(Platform.OS === 'windows' &&
              ((arrival?.kind === 'chapter' && arrival.id === chapter.id) ||
                (arrivalTarget?.kind === 'chapter' && arrivalTarget.id === chapter.id))
                ? { focusable: true }
                : null)}
              accessibilityRole="header"
              style={{
                flex: 1,
                minWidth: 120,
                color: colors.ink,
                fontSize: typography.section.size,
                lineHeight: typography.section.lineHeight,
                fontWeight: '600',
              }}
            >
              {chapter.title}
            </Text>
          </View>
          <TideProgress
            done={chapter.done}
            total={chapter.total}
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
          <View style={rowStyle}>
            {hasBranch && (
              <AppButton
                label={isCollapsed ? '展开分支' : '收起分支'}
                accessibilityLabel={`${isCollapsed ? '展开' : '收起'}章节「${chapter.title}」`}
                variant="text"
                onPress={() => toggleChapter(chapter.id)}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            )}
            {chapter.depth < 3 && (
              <AppButton
                label="添加子章节"
                variant="text"
                onPress={() => startChapter(chapter.id)}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            )}
            <AppButton
              label="添加任务点"
              variant="text"
              onPress={() =>
                startTask(
                  chapter.id,
                  workspace.sources.length ? 'material' : 'deck',
                )
              }
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            <AppButton
              label="编辑"
              variant="text"
              onPress={() => editChapter(chapter)}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            <AppButton
              ref={(node) => {
                focusTargets.current.set(`${chapter.id}:up`, node);
              }}
              label={index === 0 ? '上移（已到顶）' : '上移'}
              disabled={index === 0}
              variant="text"
              onPress={() =>
                queueMove(chapter.id, `章节「${chapter.title}」`, -1)
              }
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            <AppButton
              ref={(node) => {
                focusTargets.current.set(`${chapter.id}:down`, node);
              }}
              label={index === siblings.length - 1 ? '下移（已到底）' : '下移'}
              disabled={index === siblings.length - 1}
              variant="text"
              onPress={() =>
                queueMove(chapter.id, `章节「${chapter.title}」`, 1)
              }
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            {menuFor(chapter.id, `章节「${chapter.title}」`)}
          </View>
        </View>
        {hasBranch && !isCollapsed && (
          <View
            style={{
              gap: space.xs,
              marginLeft: space.xs,
              paddingLeft: space.sm,
              borderLeftWidth: 2,
              borderLeftColor: colors.line,
            }}
          >
            {chapter.tasks.map((task, taskIndex) =>
              renderTask(task, taskIndex, chapter.tasks),
            )}
            {chapter.children.map((child, childIndex) =>
              renderChapter(child, childIndex, chapter.children),
            )}
          </View>
        )}
      </View>
    );
  }

  const parentChoices = parentCandidates(editor);
  const selectedSource =
    editor?.mode === 'task'
      ? workspace.sources.find((item) => item.id === editor.sourceId)
      : undefined;

  return (
    <View style={section}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: space.sm,
        }}
      >
        <View style={{ flex: 1, minWidth: 180, gap: space.xxs }}>
          <Text
            ref={onHeadingNode}
            {...(Platform.OS === 'windows' ? { focusable: true } : null)}
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontSize: typography.section.size,
              lineHeight: typography.section.lineHeight,
              fontWeight: '600',
            }}
          >
            按章节组织学习路径
          </Text>
          <Text style={{ color: colors.inkSecondary }}>
            折叠状态只保留到本次打开期间，刷新和返回不会恢复。
          </Text>
        </View>
        <AppButton
          label="新建章节"
          variant="primary"
          onPress={() => startChapter()}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
      </View>

      <Text
        accessibilityLiveRegion="polite"
        style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
      >
        {liveMessage}
      </Text>
      {actionError ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {actionError}
        </Text>
      ) : null}

      {outline.chapters.length === 0 ? (
        <SurfaceCard
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          style={section}
        >
          <Text
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontSize: typography.section.size,
              lineHeight: typography.section.lineHeight,
              fontWeight: '600',
            }}
          >
            学习目录还是空的
          </Text>
          <Text style={{ color: colors.inkSecondary }}>
            可以从第一个章节开始，也可以先导入资料，再让 AI 按资料提议目录。
          </Text>
          <View style={{ gap: space.xs }}>
            <Text style={{ color: colors.ink }}>从零开始</Text>
            <AppButton
              label="创建第一个章节"
              onPress={() => startChapter()}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          </View>
          <View style={{ gap: space.xs }}>
            <Text style={{ color: colors.ink }}>先导入资料</Text>
            <Text style={{ color: colors.inkSecondary }}>
              {workspace.sources.length
                ? `已导入 ${workspace.sources.length} 份资料，可以继续补充。`
                : 'PDF、电子书和视频都可以作为目录依据。'}
            </Text>
            <AppButton
              label={
                workspace.sources.length ? '继续导入资料' : '先导入资料'
              }
              onPress={onImportSources}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          </View>
          <View style={{ gap: space.xs }}>
            <Text style={{ color: colors.ink }}>让 AI 生成初稿</Text>
            <Text style={{ color: colors.inkSecondary }}>
              {workspace.sources.length
                ? 'AI 会按资料结构生成，之后仍可在此整理。'
                : '导入至少一份资料后才能按资料生成目录。'}
            </Text>
            <AppButton
              label="请 AI 按资料生成目录"
              disabled={workspace.sources.length === 0}
              onPress={onAskAi}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          </View>
        </SurfaceCard>
      ) : (
        <View
          accessibilityLabel="学习目录树"
          style={{ gap: space.sm }}
        >
          {outline.chapters.map((chapter, index) =>
            renderChapter(chapter, index, outline.chapters),
          )}
        </View>
      )}

      <AppModal
        visible={Boolean(editor)}
        title={
          editor?.mode === 'chapter'
            ? editor.id
              ? '编辑章节'
              : editor.parentId
                ? '新建子章节'
                : '新建章节'
            : editor?.id
              ? `编辑${kindLabel[editor.kind]}任务`
              : '新建任务点'
        }
        busy={saving}
        onRequestClose={() => {
          if (!busy.current) setEditor(undefined);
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
              disabled={saving}
              onPress={() => setEditor(undefined)}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            <AppButton
              label={editor?.id ? '保存' : '创建'}
              variant="primary"
              busy={saving}
              busyLabel="正在保存…"
              onPress={() => void save()}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          </>
        }
      >
        {editor ? (
          <View style={{ gap: space.md }}>
            {formError ? (
              <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                {formError}
              </Text>
            ) : null}
            {editor.mode === 'task' && !editor.id ? (
              <View style={{ gap: space.xs }}>
                <Text style={{ color: colors.ink, fontWeight: '600' }}>
                  任务点类型
                </Text>
                <View style={rowStyle}>
                  {(['material', 'deck', 'quiz'] as const).map((kind) => (
                    <View
                      key={kind}
                      style={{ flexGrow: 1, minWidth: 140 }}
                    >
                      <Choice
                        label={`${kindLabel[kind]}任务点`}
                        hint={
                          kind === 'material' && !workspace.sources.length
                            ? '请先导入资料'
                            : kind === 'material'
                              ? '关联资料与目标范围'
                              : kind === 'deck'
                                ? '用抽认卡复习'
                                : '用题目检查掌握'
                        }
                        selected={editor.kind === kind}
                        disabled={
                          kind === 'material' && !workspace.sources.length
                        }
                        onPress={() =>
                          setEditor({
                            ...editor,
                            kind,
                            sourceId:
                              kind === 'material'
                                ? editor.sourceId || workspace.sources[0]?.id || ''
                                : editor.sourceId,
                            range: kind === 'material' ? editor.range : '',
                          })
                        }
                        appearanceStyle={appearanceStyle}
                        motion={motion}
                        colors={colors}
                      />
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
            {editor.mode === 'task' && editor.id ? (
              <Text style={{ color: colors.inkSecondary }}>
                当前类型：{kindLabel[editor.kind]}
              </Text>
            ) : null}
            <AppTextField
              label={
                editor.mode === 'chapter'
                  ? '章节名称'
                  : editor.kind === 'material'
                    ? '资料任务名称'
                    : editor.kind === 'deck'
                      ? '牌组名称'
                      : '测验名称'
              }
              value={editor.title}
              editable={!saving}
              error={errors.title}
              onChangeText={(value) =>
                setEditor({ ...editor, title: value })
              }
              appearanceStyle={appearanceStyle}
              colors={colors}
            />
            <Text style={{ color: colors.ink, fontWeight: '600' }}>
              {editor.mode === 'chapter' ? '父章节' : '所属章节（必填）'}
            </Text>
            <View style={rowStyle}>
              {(editor.mode === 'chapter'
                ? parentChoices
                : [
                    {
                      id: '',
                      label: '请选择章节',
                      disabled: false,
                    },
                    ...chapters.map((chapter) => ({
                      id: chapter.id,
                      label: `${'　'.repeat(chapter.depth - 1)}${chapter.number} ${chapter.title}`,
                      disabled: false,
                    })),
                  ]
              ).map((choice) => (
                <View key={choice.id || 'root'} style={{ minWidth: 140, flexGrow: 1 }}>
                  <Choice
                    label={choice.label}
                    selected={editor.parentId === choice.id}
                    disabled={choice.disabled || saving}
                    onPress={() =>
                      setEditor({ ...editor, parentId: choice.id })
                    }
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                </View>
              ))}
            </View>
            {errors.parent ? (
              <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                {errors.parent}
              </Text>
            ) : null}
            {editor.mode === 'task' && editor.kind === 'material' ? (
              <>
                <Text style={{ color: colors.ink, fontWeight: '600' }}>
                  引用资料（必填）
                </Text>
                <View style={rowStyle}>
                  {workspace.sources.map((item) => (
                    <View
                      key={item.id}
                      style={{ minWidth: 140, flexGrow: 1 }}
                    >
                      <Choice
                        label={item.title}
                        selected={editor.sourceId === item.id}
                        disabled={saving}
                        onPress={() =>
                          setEditor({ ...editor, sourceId: item.id })
                        }
                        appearanceStyle={appearanceStyle}
                        motion={motion}
                        colors={colors}
                      />
                    </View>
                  ))}
                </View>
                {errors.source ? (
                  <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                    {errors.source}
                  </Text>
                ) : null}
                <Text style={{ color: colors.inkSecondary }}>
                  {selectedSource?.kind === 'video'
                    ? '可填写秒数范围（如 0-90）或百分比（如 90%），留空表示 90%。'
                    : selectedSource?.kind === 'book'
                      ? '填写章节序号，例如 2。'
                      : '填写页码范围，例如 1-5。'}
                </Text>
                <AppTextField
                  label="学习范围"
                  value={editor.range}
                  editable={!saving}
                  error={errors.range}
                  placeholder={
                    selectedSource?.kind === 'video'
                      ? '0-90 或 90%（留空为 90%）'
                      : selectedSource?.kind === 'book'
                        ? '章节序号，例如 2'
                        : '页码范围，例如 1-5'
                  }
                  onChangeText={(value) =>
                    setEditor({ ...editor, range: value })
                  }
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
              </>
            ) : null}
          </View>
        ) : null}
      </AppModal>

      <AppModal
        visible={Boolean(deletion)}
        title={`删除${deletion?.label ?? '内容'}？`}
        busy={deleting}
        onRequestClose={() => {
          if (!deleting) setDeletion(undefined);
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
              disabled={deleting}
              onPress={() => setDeletion(undefined)}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            <AppButton
              label="确认删除"
              variant="danger"
              busy={deleting}
              busyLabel="正在删除…"
              onPress={() => void remove()}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
          </>
        }
      >
        <View style={{ gap: space.sm }}>
          {deleteError ? (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {deleteError}
            </Text>
          ) : null}
          <Text style={{ color: colors.ink }}>{deletion?.message}</Text>
          <Text style={{ color: colors.inkSecondary }}>
            删除后不能撤销，请确认已了解会同时移除的全部内容。
          </Text>
        </View>
      </AppModal>
    </View>
  );
}
