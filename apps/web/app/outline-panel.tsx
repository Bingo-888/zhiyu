'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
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
import { arrivalOutlineChapterIds } from './lib/search-arrival';
import {
  useSearchArrivalFocus,
  type SearchArrivalOutcome,
} from './lib/use-search-arrival-focus';
import { Badge } from './ui/primitives';
import { Button, IconButton } from './ui/button';
import { Dialog } from './ui/dialog';
import { TextField } from './ui/field';
import {
  BookIcon,
  CardsIcon,
  ChapterIcon,
  ChevronIcon,
  EditIcon,
  MoveDownIcon,
  MoveUpIcon,
  MoreIcon,
  PlusIcon,
  QuizIcon,
  TrashIcon,
} from './ui/icons';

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

type DeleteTarget = {
  id: string;
  label: string;
  message: string;
};

const taskKindLabel: Record<ProjectOutlineTaskKind, string> = {
  material: '资料',
  deck: '牌组',
  quiz: '测验',
};

const taskKindIcon: Record<ProjectOutlineTaskKind, typeof BookIcon> = {
  material: BookIcon,
  deck: CardsIcon,
  quiz: QuizIcon,
};

function childrenOf(root: ProjectOutlineChapter) {
  const result: ProjectOutlineChapter[] = [];
  const visit = (node: ProjectOutlineChapter) => {
    result.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  return result;
}

function statusTone(status: ProjectOutlineTask['status']) {
  if (status === 'completed') return 'accent' as const;
  if (status === 'error') return 'danger' as const;
  if (status === 'due' || status === 'suspended') return 'buoy' as const;
  return 'neutral' as const;
}

function SelectField({
  id,
  label,
  value,
  error,
  hint,
  disabled,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  hint?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="ui-field" data-invalid={error ? 'true' : undefined}>
      <label className="ui-field-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="ui-input outline-select"
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
      {hint && (
        <p id={hintId} className="ui-field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="ui-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function OutlinePanel({
  projectId,
  workspace,
  collapsed,
  onToggleCollapsed,
  onMutate,
  onOpenAction,
  onNewChapter,
  onImportSource,
  onAskAi,
  startIntent,
  onStartIntentHandled,
  arrival = null,
  arrivalHit = null,
  onArrivalHandled,
}: {
  projectId: string;
  workspace: Workspace;
  collapsed: ReadonlySet<string>;
  onToggleCollapsed: (id: string) => void;
  onMutate: (
    action: (repo: ProjectRepository) => Promise<unknown>,
    message: string,
  ) => Promise<unknown>;
  onOpenAction: (action: ProjectOutlineAction) => void;
  onNewChapter: () => void;
  onImportSource: () => void;
  onAskAi: () => void;
  startIntent?: 'chapter' | 'deck' | 'quiz' | null;
  onStartIntentHandled?: () => void;
  arrival?: SearchArrival | null;
  arrivalHit?: SearchArrival | null;
  onArrivalHandled?: (arrival: SearchArrival, outcome: SearchArrivalOutcome) => void;
}) {
  const outline = useMemo(
    () => buildProjectOutline(workspace, Date.now()),
    [workspace],
  );
  const [editor, setEditor] = useState<Editor>();
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletion, setDeletion] = useState<DeleteTarget>();
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [menu, setMenu] = useState<string>();
  const [actionError, setActionError] = useState('');
  const [moveStatus, setMoveStatus] = useState('');
  const [flashKey, setFlashKey] = useState<string>();
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const moveQueue = useRef(Promise.resolve());
  const flashTimer = useRef<number | undefined>(undefined);
  const busyRef = useRef(false);
  const idPrefix = useId();
  const allChapters = useMemo(
    () => outline.chapters.flatMap(childrenOf),
    [outline],
  );
  const arrivalScope =
    arrival && (arrival.kind === 'chapter' || arrival.kind === 'task') ? arrival : null;
  useSearchArrivalFocus({
    arrival: arrivalScope,
    ready: true,
    missing: Boolean(
      arrivalScope &&
        (arrivalScope.kind === 'chapter'
          ? !workspace.chapters.some((chapter) => chapter.id === arrivalScope.id)
          : !workspace.tasks.some((task) => task.id === arrivalScope.id)),
    ),
    prepare: (target) => {
      const ids = arrivalOutlineChapterIds(workspace.chapters, workspace.tasks, target);
      for (const chapterId of ids) {
        if (collapsed.has(chapterId)) onToggleCollapsed(chapterId);
      }
    },
    selector: (target) =>
      target.kind === 'chapter'
        ? `li[data-chapter-id="${CSS.escape(target.id)}"]`
        : `li[data-task-id="${CSS.escape(target.id)}"]`,
    onHandled: (target, outcome) => onArrivalHandled?.(target, outcome),
  });

  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !target.closest(`[data-outline-menu="${CSS.escape(menu)}"]`)
      ) {
        setMenu(undefined);
      }
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!startIntent) return;
    if (startIntent === 'chapter') {
      createChapter();
      onStartIntentHandled?.();
      return;
    }
    const first = outline.chapters[0];
    if (first) {
      createTask(first.id, startIntent);
      onStartIntentHandled?.();
    }
  }, [startIntent, outline.chapters.length]);

  function closeEditor() {
    if (busyRef.current) return;
    setEditor(undefined);
    setFormErrors({});
    setFormError('');
  }

  function editChapter(chapter: ProjectOutlineChapter) {
    setFormError('');
    setFormErrors({});
    setEditor({
      mode: 'chapter',
      id: chapter.id,
      title: chapter.title,
      parentId: chapter.parentId ?? '',
    });
  }

  function createChapter(parentId = '') {
    setFormError('');
    setFormErrors({});
    setEditor({ mode: 'chapter', title: '', parentId });
  }

  function taskDefaults(kind: ProjectOutlineTaskKind) {
    const firstSource = workspace.sources[0];
    return {
      kind,
      sourceId: firstSource?.id ?? '',
      range: '',
    };
  }

  function createTask(parentId: string, kind: ProjectOutlineTaskKind) {
    setFormError('');
    setFormErrors({});
    setEditor({
      mode: 'task',
      title: '',
      parentId,
      ...taskDefaults(kind),
    });
  }

  function editTask(task: ProjectOutlineTask) {
    const sourceTask = workspace.tasks.find((item) => item.id === task.id);
    if (!sourceTask) return;
    setFormError('');
    setFormErrors({});
    setEditor({
      mode: 'task',
      id: task.id,
      kind: task.kind,
      title: task.title,
      parentId: sourceTask.chapter_id,
      sourceId: sourceTask.source_id,
      range: task.kind === 'material' ? goalText(sourceTask) : '',
    });
  }

  function changeTaskKind(kind: ProjectOutlineTaskKind) {
    setEditor((current) =>
      current?.mode === 'task' && !current.id
        ? { ...current, ...taskDefaults(kind) }
        : current,
    );
    setFormErrors((current) => ({
      ...current,
      title: '',
      parentId: '',
      sourceId: '',
      range: '',
    }));
  }

  function chapterHeight(node: ProjectOutlineChapter): number {
    return 1 + Math.max(0, ...node.children.map(chapterHeight));
  }

  function parentOptions(current: Editor | undefined) {
    let blocked = new Set<string>();
    let height = 1;
    if (current?.mode === 'chapter' && current.id) {
      const node = allChapters.find((chapter) => chapter.id === current.id);
      if (node) {
        blocked = new Set(childrenOf(node).map((chapter) => chapter.id));
        height = chapterHeight(node);
      }
    }
    return [
      { id: '', label: '顶级章节（不放入其他章节）', disabled: false },
      ...allChapters.map((chapter) => {
        const disabled =
          blocked.has(chapter.id) || chapter.depth + height > 3;
        return {
          id: chapter.id,
          label: `${'　'.repeat(chapter.depth - 1)}${chapter.number} ${chapter.title}${disabled ? '（不能移入）' : ''}`,
          disabled,
        };
      }),
    ];
  }

  function validate(current: Editor) {
    const errors: Record<string, string> = {};
    if (!current.title.trim()) {
      errors.title =
        current.mode === 'chapter'
          ? '请填写章节名称'
          : current.kind === 'material'
            ? '请填写资料任务名称'
            : current.kind === 'deck'
              ? '请填写牌组名称'
              : '请填写测验名称';
    }
    if (current.mode === 'task' && !current.parentId) {
      errors.parentId = '请选择所属章节';
    }
    if (current.mode === 'task' && current.kind === 'material') {
      const source = workspace.sources.find(
        (item) => item.id === current.sourceId,
      );
      if (!source) errors.sourceId = '请选择一份项目资料';
      if (source?.kind !== 'video' && !current.range.trim()) {
        errors.range =
          source?.kind === 'book'
            ? '请填写章节序号'
            : '请填写页码范围，例如 1-5';
      }
    }
    return errors;
  }

  async function saveEditor() {
    if (!editor || busyRef.current) return;
    const errors = validate(editor);
    setFormErrors(errors);
    setFormError('');
    if (Object.keys(errors).length) return;
    busyRef.current = true;
    setSaving(true);
    const title = editor.title.trim();
    try {
      if (editor.mode === 'chapter') {
        const message = editor.id ? '章节已保存' : '章节已创建';
        await onMutate(
          (repo) =>
            repo.chapter(
              projectId,
              title,
              editor.parentId || null,
              editor.id,
            ),
          message,
        );
      } else {
        const message = editor.id
          ? `${taskKindLabel[editor.kind]}任务已保存`
          : `${taskKindLabel[editor.kind]}任务已创建`;
        await onMutate(
          (repo) => {
            if (editor.kind === 'quiz') {
              if (editor.id) {
                const quiz = workspace.quizzes.find(
                  (item) => item.taskPointId === editor.id,
                );
                if (!quiz) throw new Error('找不到此任务点关联的测验');
                return repo.updateQuizTask(
                  projectId,
                  quiz.id,
                  title,
                  editor.parentId,
                );
              }
              return repo.createQuizTask(projectId, editor.parentId, title);
            }
            if (editor.kind === 'deck') {
              return repo.saveDeckTask(projectId, {
                chapter: editor.parentId,
                title,
                id: editor.id,
              });
            }
            return repo.saveTask(projectId, {
              chapter: editor.parentId,
              title,
              source: editor.sourceId,
              range: editor.range.trim(),
              id: editor.id,
            });
          },
          message,
        );
      }
      setEditor(undefined);
      setFormErrors({});
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : '保存失败，请稍后重试',
      );
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }

  function requestDelete(target: DeleteTarget) {
    setMenu(undefined);
    setDeleteError('');
    setDeletion(target);
  }

  async function confirmDelete() {
    if (!deletion || busyRef.current) return;
    busyRef.current = true;
    setDeleting(true);
    setDeleteError('');
    try {
      await onMutate(
        (repo) => repo.removeNode(projectId, deletion.id),
        `已删除${deletion.label}`,
      );
      setDeletion(undefined);
    } catch (cause) {
      setDeleteError(
        cause instanceof Error ? cause.message : '删除失败，请稍后重试',
      );
    } finally {
      busyRef.current = false;
      setDeleting(false);
    }
  }

  function queueMove(
    key: string,
    title: string,
    delta: -1 | 1,
  ) {
    setActionError('');
    moveQueue.current = moveQueue.current
      .catch(() => undefined)
      .then(async () => {
        const before =
          rowRefs.current.get(key)?.getBoundingClientRect().top ?? 0;
        try {
          await onMutate(
            (repo) => repo.shift(projectId, key, delta),
            delta < 0 ? '已上移' : '已下移',
          );
          await new Promise<void>((resolve) => {
            window.setTimeout(() => {
              const node = rowRefs.current.get(key);
              if (node) {
                const after = node.getBoundingClientRect().top;
                const distance = before - after;
                const reduced =
                  document.documentElement.dataset.motion === 'reduced';
                if (
                  !reduced &&
                  Math.abs(distance) > 0.5 &&
                  typeof node.animate === 'function'
                ) {
                  const styles = getComputedStyle(document.documentElement);
                  node.animate(
                    [
                      { transform: `translateY(${distance}px)` },
                      { transform: 'translateY(0)' },
                    ],
                    {
                      duration:
                        parseFloat(
                          styles.getPropertyValue(
                            '--motion-duration-spatial',
                          ),
                        ) || 220,
                      easing:
                        styles
                          .getPropertyValue('--motion-ease-emphasized')
                          .trim() || 'ease',
                    },
                  );
                }
                const direction = delta < 0 ? 'up' : 'down';
                const focusTarget =
                  node.querySelector<HTMLElement>(
                    `[data-outline-move="${direction}"]:not([disabled])`,
                  ) ??
                  node.querySelector<HTMLElement>(
                    '[data-outline-move]:not([disabled])',
                  ) ??
                  node;
                focusTarget.focus({ preventScroll: true });
              }
              setFlashKey(key);
              if (flashTimer.current) window.clearTimeout(flashTimer.current);
              flashTimer.current = window.setTimeout(
                () => setFlashKey(undefined),
                1100,
              );
              resolve();
            }, 0);
          });
          setMoveStatus(`${title}${delta < 0 ? '已上移' : '已下移'}`);
        } catch (cause) {
          setActionError(
            cause instanceof Error ? cause.message : '无法调整顺序，请重试',
          );
        }
      });
  }

  const parentChoices = parentOptions(editor);
  const source = editor?.mode === 'task'
    ? workspace.sources.find((item) => item.id === editor.sourceId)
    : undefined;
  function renderMore(chapter: ProjectOutlineChapter | ProjectOutlineTask) {
    const isChapter = 'number' in chapter;
    const label = `${isChapter ? '章节' : '任务'}「${chapter.title}」`;
    return (
      <div
        className="outline-more"
        data-outline-menu={chapter.id}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setMenu(undefined);
            const trigger = event.currentTarget.querySelector<HTMLButtonElement>(
              '[aria-haspopup="menu"]',
            );
            trigger?.focus();
          }
        }}
      >
        <IconButton
          label={`${label}的更多操作`}
          aria-haspopup="menu"
          aria-expanded={menu === chapter.id}
          onClick={() =>
            setMenu((open) => (open === chapter.id ? undefined : chapter.id))
          }
        >
          <MoreIcon width={20} height={20} />
        </IconButton>
        {menu === chapter.id && (
          <div className="outline-menu" role="menu" aria-label={`${label}的更多操作`}>
            <Button
              role="menuitem"
              variant="dangerText"
              icon={<TrashIcon width={18} height={18} />}
              onClick={() =>
                requestDelete({
                  id: chapter.id,
                  label,
                  message: outlineDeletionMessage(workspace, chapter.id),
                })
              }
            >
              删除{isChapter ? '章节' : '任务点'}…
            </Button>
          </div>
        )}
      </div>
    );
  }

  function renderTask(
    task: ProjectOutlineTask,
    index: number,
    siblings: readonly ProjectOutlineTask[],
  ) {
    const KindIcon = taskKindIcon[task.kind];
    return (
      <li
        className="outline-task"
        data-outline-kind={task.kind}
        data-outline-status={task.status}
        data-task-id={task.id}
        data-search-arrival={
          arrivalHit?.kind === 'task' && arrivalHit.id === task.id ? 'true' : undefined
        }
        data-flash={flashKey === task.id ? 'true' : undefined}
        data-completed={task.completed ? 'true' : undefined}
        tabIndex={-1}
        key={task.id}
        ref={(node) => {
          if (node) rowRefs.current.set(task.id, node);
          else rowRefs.current.delete(task.id);
        }}
      >
        <div className="outline-task-mark" aria-hidden="true">
          <KindIcon width={20} height={20} />
        </div>
        <div className="outline-task-main">
          <div className="outline-task-heading">
            <Badge tone="neutral">{task.kindLabel}</Badge>
            <h4 className="outline-task-title">{task.title}</h4>
            <Badge tone={statusTone(task.status)}>
              {task.completed ? '✓ ' : ''}
              {task.statusLabel}
            </Badge>
          </div>
          <p className="outline-task-summary">{task.summary}</p>
          <div className="outline-task-actions">
            {task.action && (
              <Button
                variant="secondary"
                onClick={() => onOpenAction(task.action!)}
              >
                {task.action.label}
              </Button>
            )}
            <Button
              variant="text"
              icon={<EditIcon width={18} height={18} />}
              onClick={() => editTask(task)}
            >
              编辑
            </Button>
            <IconButton
              label={`上移任务「${task.title}」`}
              data-outline-move="up"
              disabled={index === 0}
              onClick={() => queueMove(task.id, `任务「${task.title}」`, -1)}
            >
              <MoveUpIcon width={20} height={20} />
            </IconButton>
            <IconButton
              label={`下移任务「${task.title}」`}
              data-outline-move="down"
              disabled={index === siblings.length - 1}
              onClick={() => queueMove(task.id, `任务「${task.title}」`, 1)}
            >
              <MoveDownIcon width={20} height={20} />
            </IconButton>
            {renderMore(task)}
          </div>
        </div>
      </li>
    );
  }

  function renderChapter(
    chapter: ProjectOutlineChapter,
    index: number,
    siblings: readonly ProjectOutlineChapter[],
  ) {
    const isCollapsed = collapsed.has(chapter.id);
    const branchId = `${idPrefix}-${chapter.number.replaceAll('.', '-')}`;
    const hasBranch =
      chapter.tasks.length > 0 || chapter.children.length > 0;
    return (
      <li
        className="outline-node"
        data-depth={chapter.depth}
        data-chapter-id={chapter.id}
        data-search-arrival={
          arrivalHit?.kind === 'chapter' && arrivalHit.id === chapter.id ? 'true' : undefined
        }
        data-flash={flashKey === chapter.id ? 'true' : undefined}
        tabIndex={-1}
        key={chapter.id}
        ref={(node) => {
          if (node) rowRefs.current.set(chapter.id, node);
          else rowRefs.current.delete(chapter.id);
        }}
      >
        <div className="outline-chapter-row">
          {hasBranch ? (
            <IconButton
              label={`${isCollapsed ? '展开' : '收起'}章节「${chapter.title}」`}
              aria-expanded={!isCollapsed}
              aria-controls={branchId}
              onClick={() => onToggleCollapsed(chapter.id)}
            >
              <ChevronIcon
                width={20}
                height={20}
                className="outline-chevron"
                data-collapsed={isCollapsed ? 'true' : undefined}
              />
            </IconButton>
          ) : (
            <span className="outline-fold-spacer" aria-hidden="true" />
          )}
          <div className="outline-chapter-main">
            <div className="outline-chapter-heading">
              <span className="outline-number" aria-hidden="true">
                {chapter.number}
              </span>
              <h3 className="outline-chapter-title">{chapter.title}</h3>
            </div>
            <div
              className="outline-chapter-progress"
              aria-label={`${chapter.number} ${chapter.title}，已完成 ${chapter.done} / ${chapter.total} 个任务点`}
            >
              <span>
                已完成 {chapter.done} / {chapter.total}
              </span>
              <span aria-hidden="true" className="outline-progress-track">
                <span
                  style={{
                    width: `${chapter.total ? Math.round((chapter.done / chapter.total) * 100) : 0}%`,
                  }}
                />
              </span>
            </div>
          </div>
          <div className="outline-chapter-actions">
            {chapter.depth < 3 && (
              <Button
                variant="text"
                icon={<PlusIcon width={17} height={17} />}
                onClick={() => createChapter(chapter.id)}
              >
                添加子章节
              </Button>
            )}
            <Button
              variant="text"
              icon={<PlusIcon width={17} height={17} />}
              onClick={() =>
                createTask(
                  chapter.id,
                  workspace.sources.length ? 'material' : 'deck',
                )
              }
            >
              添加任务点
            </Button>
            <Button
              variant="text"
              icon={<EditIcon width={18} height={18} />}
              onClick={() => editChapter(chapter)}
            >
              编辑
            </Button>
            <IconButton
              label={`上移章节「${chapter.title}」`}
              data-outline-move="up"
              disabled={index === 0}
              onClick={() =>
                queueMove(chapter.id, `章节「${chapter.title}」`, -1)
              }
            >
              <MoveUpIcon width={20} height={20} />
            </IconButton>
            <IconButton
              label={`下移章节「${chapter.title}」`}
              data-outline-move="down"
              disabled={index === siblings.length - 1}
              onClick={() =>
                queueMove(chapter.id, `章节「${chapter.title}」`, 1)
              }
            >
              <MoveDownIcon width={20} height={20} />
            </IconButton>
            {renderMore(chapter)}
          </div>
        </div>
        {hasBranch && (
          <div
            className="outline-branch"
            id={branchId}
            data-collapsed={isCollapsed ? 'true' : undefined}
            inert={isCollapsed}
          >
            <div className="outline-branch-inner">
              {chapter.tasks.length > 0 && (
                <ul className="outline-task-list" aria-label={`${chapter.number} ${chapter.title}的任务点`}>
                  {chapter.tasks.map((task, taskIndex) =>
                    renderTask(task, taskIndex, chapter.tasks),
                  )}
                </ul>
              )}
              {chapter.children.length > 0 && (
                <ol className="outline-tree outline-tree-nested">
                  {chapter.children.map((child, childIndex) =>
                    renderChapter(child, childIndex, chapter.children),
                  )}
                </ol>
              )}
            </div>
          </div>
        )}
      </li>
    );
  }

  return (
    <section className="outline-panel" aria-labelledby="outline-page-title">
      <header className="outline-page-header">
        <div className="workspace-page-heading">
          <p className="outline-kicker">学习目录</p>
          <h2 id="outline-page-title" tabIndex={-1}>按章节组织学习路径</h2>
          <p>
            每一级章节和任务点都在同一棵树里。折叠状态只保留到本次打开期间。
          </p>
        </div>
        <Button
          variant="primary"
          icon={<PlusIcon width={18} height={18} />}
          onClick={onNewChapter}
        >
          新建章节
        </Button>
      </header>

      {actionError && (
        <p className="outline-action-error" role="alert">
          {actionError}
        </p>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {moveStatus}
      </p>

      {outline.chapters.length === 0 ? (
        <section className="outline-empty" aria-labelledby="outline-empty-title">
          <span className="outline-empty-mark" aria-hidden="true">
            <ChapterIcon width={32} height={32} />
          </span>
          <div className="outline-empty-copy">
            <h2 id="outline-empty-title">学习目录还是空的</h2>
            <p>可以从第一个章节开始，也可以先导入资料，再让 AI 按资料提议目录。</p>
          </div>
          <div className="outline-empty-paths">
            <div className="outline-empty-path">
              <strong>从零开始</strong>
              <p>先写下一个清晰、可学习的目标。</p>
              <Button variant="secondary" onClick={() => createChapter()}>
                创建第一个章节
              </Button>
            </div>
            <div className="outline-empty-path">
              <strong>先导入资料</strong>
              <p>
                {workspace.sources.length
                  ? `已导入 ${workspace.sources.length} 份资料，可以继续补充。`
                  : 'PDF、电子书和视频都可以作为目录依据。'}
              </p>
              <Button variant="secondary" onClick={onImportSource}>
                {workspace.sources.length ? '继续导入资料' : '先导入资料'}
              </Button>
            </div>
            <div className="outline-empty-path">
              <strong>让 AI 生成初稿</strong>
              <p>
                {workspace.sources.length
                  ? 'AI 会按资料结构生成，之后仍可在此整理。'
                  : '导入至少一份资料后才能按资料生成目录。'}
              </p>
              <Button
                variant="secondary"
                disabled={workspace.sources.length === 0}
                onClick={onAskAi}
              >
                请 AI 按资料生成目录
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <ol className="outline-tree" aria-label="学习目录树">
          {outline.chapters.map((chapter, index) =>
            renderChapter(chapter, index, outline.chapters),
          )}
        </ol>
      )}

      <Dialog
        open={Boolean(editor)}
        title={
          editor?.mode === 'chapter'
            ? editor.id
              ? '编辑章节'
              : editor.parentId
                ? '新建子章节'
                : '新建章节'
            : editor?.id
              ? `编辑${taskKindLabel[editor.kind]}任务`
              : '新建任务点'
        }
        busy={saving}
        onRequestClose={closeEditor}
        onSubmit={() => void saveEditor()}
        actions={
          <>
            <Button variant="secondary" disabled={saving} onClick={closeEditor}>
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              busy={saving}
              busyLabel="正在保存…"
            >
              {editor?.id ? '保存' : '创建'}
            </Button>
          </>
        }
      >
        {editor && (
          <div className="outline-form">
            {formError && (
              <p className="outline-form-error" role="alert">
                {formError}
              </p>
            )}
            {editor.mode === 'task' && !editor.id && (
              <fieldset className="outline-kind-fieldset">
                <legend>任务点类型</legend>
                <div className="outline-kind-options">
                  {(
                    [
                      ['material', '资料', '关联一段资料与目标范围'],
                      ['deck', '牌组', '用抽认卡复习'],
                      ['quiz', '测验', '用题目检查掌握程度'],
                    ] as const
                  ).map(([kind, label, hint]) => (
                    <label
                      className="outline-kind-option"
                      data-disabled={
                        kind === 'material' && workspace.sources.length === 0
                          ? 'true'
                          : undefined
                      }
                      key={kind}
                    >
                      <input
                        type="radio"
                        name="outline-task-kind"
                        value={kind}
                        checked={editor.kind === kind}
                        disabled={
                          kind === 'material' &&
                          workspace.sources.length === 0
                        }
                        onChange={() => changeTaskKind(kind)}
                      />
                      <span>
                        <strong>{label}任务点</strong>
                        <small>
                          {kind === 'material' && workspace.sources.length === 0
                            ? '请先导入资料'
                            : hint}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {editor.mode === 'task' && editor.id && (
              <p className="outline-form-note">
                当前类型：<Badge>{taskKindLabel[editor.kind]}</Badge>
              </p>
            )}
            <TextField
              id={`${idPrefix}-title`}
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
              error={formErrors.title}
              required
              onChange={(event) =>
                setEditor({ ...editor, title: event.target.value })
              }
            />
            {editor.mode === 'chapter' ? (
              <SelectField
                id={`${idPrefix}-parent`}
                label="父章节"
                value={editor.parentId}
                onChange={(parentId) =>
                  setEditor({ ...editor, parentId })
                }
              >
                {parentChoices.map((choice) => (
                  <option
                    key={choice.id || 'root'}
                    value={choice.id}
                    disabled={choice.disabled}
                  >
                    {choice.label}
                  </option>
                ))}
              </SelectField>
            ) : (
              <SelectField
                id={`${idPrefix}-task-parent`}
                label="所属章节（必填）"
                value={editor.parentId}
                error={formErrors.parentId}
                onChange={(parentId) =>
                  setEditor({ ...editor, parentId })
                }
              >
                <option value="">请选择章节</option>
                {allChapters.map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>
                    {'　'.repeat(chapter.depth - 1)}
                    {chapter.number} {chapter.title}
                  </option>
                ))}
              </SelectField>
            )}
            {editor.mode === 'task' && editor.kind === 'material' && (
              <>
                <SelectField
                  id={`${idPrefix}-source`}
                  label="引用资料（必填）"
                  value={editor.sourceId}
                  error={formErrors.sourceId}
                  onChange={(sourceId) =>
                    setEditor({ ...editor, sourceId })
                  }
                >
                  <option value="">请选择资料</option>
                  {workspace.sources.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  id={`${idPrefix}-range`}
                  label="学习范围"
                  value={editor.range}
                  error={formErrors.range}
                  required={source?.kind !== 'video'}
                  hint={
                    source?.kind === 'video'
                      ? '填写秒数范围（如 0-90）或完成百分比（如 90%）；留空表示 90%。'
                      : source?.kind === 'book'
                        ? '填写章节序号，例如 2。'
                        : '填写页码范围，例如 1-5。'
                  }
                  placeholder={
                    source?.kind === 'video'
                      ? '0-90 或 90%（留空为 90%）'
                      : source?.kind === 'book'
                        ? '章节序号，例如 2'
                        : '页码范围，例如 1-5'
                  }
                  onChange={(event) =>
                    setEditor({ ...editor, range: event.target.value })
                  }
                />
              </>
            )}
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(deletion)}
        title={`删除${deletion?.label ?? '内容'}？`}
        busy={deleting}
        onRequestClose={() => {
          if (!deleting) setDeletion(undefined);
        }}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={deleting}
              onClick={() => setDeletion(undefined)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              busy={deleting}
              busyLabel="正在删除…"
              onClick={() => void confirmDelete()}
            >
              确认删除
            </Button>
          </>
        }
      >
        <div className="outline-delete-copy">
          {deleteError && (
            <p className="outline-form-error" role="alert">
              {deleteError}
            </p>
          )}
          <p style={{ whiteSpace: 'pre-line' }}>{deletion?.message}</p>
          <p>删除后不能撤销，请确认已了解会同时移除的全部内容。</p>
        </div>
      </Dialog>
    </section>
  );
}
