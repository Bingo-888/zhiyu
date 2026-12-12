import {
  action, empty, html, icon, iconButton, link, modal, notice, progressBar, report,
} from './ui.js';
import { kindLabel } from './resource-state.js';
import {
  MAX_BOOK_CHAPTER_LENGTH,
  MAX_CHAPTER_DEPTH,
  MAX_CHAPTER_TITLE_LENGTH,
  MAX_TASK_POINT_TITLE_LENGTH,
  buildOutline,
  chapterDepth,
  chapterDescendantIds,
  chapterSubtreeHeight,
  flatChapters,
  formatMaterialGoal,
  formatSeconds,
  outlineStats,
  parseTimeInput,
  sortOrdered,
  taskPointTypeLabel,
} from './outline.js';
import { executeProjectOperation } from './project-store.js';
import { createMotionScope } from './motion.js';
import { chapterProgress, materialProgress } from './project-progress.js';
import { deckOfTaskPoint, deckProgress, linkedDeckRecords } from './decks.js';
import { dueCards } from './cards.js';
import {
  formatQuizScore,
  quizLatestSubmission,
  quizOfTaskPoint,
  quizQuestionCounts,
} from './quizzes.js';

const collapsedChapters = new Map();
const pendingMoves = new WeakSet();

function collapseLabel(title, expanded) {
  return (expanded ? '折叠' : '展开') + '「' + title + '」';
}

function sourcesOf(state, projectId) {
  return (Array.isArray(state?.sources) ? state.sources : [])
    .filter(source => source?.projectId === projectId)
    .sort((a, b) => String(a?.title || '').localeCompare(String(b?.title || ''), 'zh-CN'));
}

function chapterOf(state, chapterId) {
  return (Array.isArray(state?.chapters) ? state.chapters : [])
    .find(chapter => chapter?.id === chapterId) || null;
}

function taskPointOf(state, taskPointId) {
  return (Array.isArray(state?.taskPoints) ? state.taskPoints : [])
    .find(taskPoint => taskPoint?.id === taskPointId) || null;
}

function indentedTitle(depth, title) {
  return '　'.repeat(Math.max(0, depth - 1)) + title;
}

function chapterOptionsMarkup(rows, selectedId, { includeRoot = false } = {}) {
  const root = includeRoot
    ? '<option value=""' + (selectedId ? '' : ' selected') + '>顶级目录</option>'
    : '';
  return root + rows.map(({ chapter, depth }) => '<option value="' + html(chapter.id) + '"'
    + (chapter.id === selectedId ? ' selected' : '') + '>'
    + html(indentedTitle(depth, chapter.title)) + '</option>').join('');
}

function sourceOptionsMarkup(sources, selectedId, placeholder = '') {
  const placeholderOption = placeholder
    ? '<option value=""' + (selectedId ? '' : ' selected') + '>' + html(placeholder) + '</option>'
    : '';
  return placeholderOption + sources.map(source => '<option value="' + html(source.id) + '"'
    + (source.id === selectedId ? ' selected' : '') + '>'
    + html(source.title + '（' + kindLabel(source.kind) + '）') + '</option>').join('');
}

function defaultMaterial(source) {
  if (source.kind === 'video') {
    const duration = Number(source.duration) > 0 ? Number(source.duration) : 300;
    return {
      sourceId: source.id,
      locator: { kind: 'time', start: 0, end: Math.min(300, duration) },
      target: { percent: 90 },
    };
  }
  if (source.kind === 'pdf') {
    const pageCount = Number(source.pageCount) > 0 ? Number(source.pageCount) : 20;
    return {
      sourceId: source.id,
      locator: { kind: 'pages', start: 1, end: Math.min(20, pageCount) },
      target: { percent: 100 },
    };
  }
  return {
    sourceId: source.id,
    locator: { kind: 'chapter', chapter: '' },
    target: { percent: 100 },
  };
}

function rangeFieldsMarkup(source, material) {
  const locator = material?.locator || {};
  const target = Number(material?.target?.percent) || (source.kind === 'video' ? 90 : 100);
  if (source.kind === 'video') {
    const percent = locator.kind === 'percent';
    const start = percent ? Number(locator.start ?? 0) : formatSeconds(locator.start ?? 0);
    const end = percent
      ? Number(locator.end ?? 50)
      : formatSeconds(locator.end ?? Math.min(300, Number(source.duration) || 300));
    const numberAttributes = ' min="0" max="100" step="1"';
    return '<div class="form-three">'
      + '<label>范围类型<select name="rangeKind">'
      + '<option value="time"' + (percent ? '' : ' selected') + '>时间</option>'
      + '<option value="percent"' + (percent ? ' selected' : '') + '>百分比</option>'
      + '</select></label>'
      + '<label>' + (percent ? '开始百分比' : '开始时间')
      + '<input name="start" type="' + (percent ? 'number' : 'text') + '"'
      + (percent ? numberAttributes : ' placeholder="00:00"')
      + ' value="' + html(start) + '"></label>'
      + '<label>' + (percent ? '结束百分比' : '结束时间')
      + '<input name="end" type="' + (percent ? 'number' : 'text') + '"'
      + (percent ? numberAttributes : ' placeholder="05:00"')
      + ' value="' + html(end) + '"></label>'
      + '</div>'
      + '<label>完成标准（%）<input name="target" type="number" min="1" max="100" step="1" value="'
      + html(target) + '"></label>';
  }
  if (source.kind === 'pdf') {
    const pageCount = Number(source.pageCount) > 0 ? Number(source.pageCount) : 20;
    const start = Number(locator.start) > 0 ? Number(locator.start) : 1;
    const end = Number(locator.end) > 0 ? Number(locator.end) : Math.min(20, pageCount);
    return '<div class="form-two">'
      + '<label>起始页<input name="start" type="number" min="1" step="1" value="' + html(start) + '"></label>'
      + '<label>结束页<input name="end" type="number" min="1" step="1" value="' + html(end) + '"></label>'
      + '</div>';
  }
  return '<label>电子书章节<input name="chapter" type="text" maxlength="' + MAX_BOOK_CHAPTER_LENGTH
    + '" placeholder="例如：第二章" value="' + html(locator.chapter || '') + '"></label>';
}

function wireRangeFields(container, source) {
  const modeSelect = container.querySelector('[name="rangeKind"]');
  if (!modeSelect) return;
  modeSelect.onchange = () => {
    const percent = modeSelect.value === 'percent';
    const duration = Number(source.duration) > 0 ? Number(source.duration) : 300;
    const target = Number(container.querySelector('[name="target"]')?.value) || 90;
    container.innerHTML = rangeFieldsMarkup(source, {
      locator: percent
        ? { kind: 'percent', start: 0, end: 50 }
        : { kind: 'time', start: 0, end: Math.min(300, duration) },
      target: { percent: target },
    });
    wireRangeFields(container, source);
    const next = container.querySelector('[name="rangeKind"]');
    if (next) next.value = percent ? 'percent' : 'time';
  };
}

function materialFromForm(data, source) {
  if (source.kind === 'video') {
    const percent = data.get('rangeKind') === 'percent';
    const target = Number(data.get('target') || 90);
    if (percent) {
      return {
        sourceId: source.id,
        locator: { kind: 'percent', start: Number(data.get('start')), end: Number(data.get('end')) },
        target: { percent: target },
      };
    }
    const start = parseTimeInput(data.get('start'));
    const end = parseTimeInput(data.get('end'));
    if (Number.isNaN(start) || Number.isNaN(end)) {
      throw new Error('请输入有效的时间，例如 01:30');
    }
    return {
      sourceId: source.id,
      locator: { kind: 'time', start, end },
      target: { percent: target },
    };
  }
  if (source.kind === 'pdf') {
    return {
      sourceId: source.id,
      locator: { kind: 'pages', start: Number(data.get('start')), end: Number(data.get('end')) },
      target: { percent: 100 },
    };
  }
  return {
    sourceId: source.id,
    locator: { kind: 'chapter', chapter: String(data.get('chapter') || '') },
    target: { percent: 100 },
  };
}

function chapterActions(chapter) {
  const title = chapter.title;
  return iconButton('在「' + title + '」下新建子章节', 'plus',
    'data-create-subchapter="' + html(chapter.id) + '"')
    + iconButton('在「' + title + '」下新建任务点', 'check',
      'data-create-task-point="' + html(chapter.id) + '"')
    + iconButton('上移「' + title + '」', 'arrowUp',
      'data-move-chapter="' + html(chapter.id) + '" data-direction="up"')
    + iconButton('下移「' + title + '」', 'arrowDown',
      'data-move-chapter="' + html(chapter.id) + '" data-direction="down"')
    + iconButton('编辑「' + title + '」', 'edit',
      'data-edit-chapter="' + html(chapter.id) + '"')
    + iconButton('删除「' + title + '」', 'trash',
      'data-delete-chapter="' + html(chapter.id) + '"', 'danger-icon');
}

function taskPointActions(taskPoint) {
  const title = taskPoint.title;
  return iconButton('编辑任务点「' + title + '」', 'edit',
    'data-edit-task-point="' + html(taskPoint.id) + '"')
    + iconButton('上移任务点「' + title + '」', 'arrowUp',
      'data-move-task-point="' + html(taskPoint.id) + '" data-direction="up"')
    + iconButton('下移任务点「' + title + '」', 'arrowDown',
      'data-move-task-point="' + html(taskPoint.id) + '" data-direction="down"')
    + iconButton('删除任务点「' + title + '」', 'trash',
      'data-delete-task-point="' + html(taskPoint.id) + '"', 'danger-icon');
}

function taskPointMarkup(taskPoint, context) {
  if (taskPoint.type === 'quiz') {
    const quiz = quizOfTaskPoint(context.quizzes, taskPoint);
    const counts = quizQuestionCounts(quiz);
    const latest = quizLatestSubmission(quiz);
    const goal = '共 ' + counts.total + ' 道题'
      + (latest ? ' · 最近成绩 ' + formatQuizScore(latest) : '');
    const stateText = taskPoint.completedAt
      ? '已完成'
      : counts.total ? '待作答' : '待添加题目';
    return '<li class="outline-task-point' + (taskPoint.completedAt ? ' is-complete' : '')
      + '" data-task-point="' + html(taskPoint.id) + '">'
      + '<div class="outline-row">'
      + '<span class="outline-type">' + html(taskPointTypeLabel(taskPoint.type)) + '</span>'
      + '<div class="outline-main">'
      + '<strong class="outline-title">' + html(taskPoint.title) + '</strong>'
      + '<span class="outline-goal">' + html(goal) + '</span>'
      + '</div>'
      + '<span class="outline-state' + (taskPoint.completedAt ? ' is-done' : '') + '">'
      + (taskPoint.completedAt ? icon('check') : '')
      + '<span>' + html(stateText) + '</span></span>'
      + '<div class="outline-actions">' + taskPointActions(taskPoint) + '</div>'
      + '</div></li>';
  }
  if (taskPoint.type === 'deck') {
    const deck = context.deckById.get(taskPoint.deckId) || null;
    const progress = deckProgress(deck, context.cards);
    const due = dueCards(context.cards.filter(card => card?.deckId === deck?.id)).length;
    const goal = '共 ' + progress.total + ' 张卡片'
      + (due ? ' · 待复习 ' + due + ' 张' : '')
      + (progress.reviewed ? ' · 已复习 ' + progress.reviewed + ' 张' : '');
    const stateText = taskPoint.completedAt
      ? '已完成'
      : !progress.total ? '待添加卡片'
        : due ? '待复习 ' + due : '已复习 ' + progress.reviewed + ' / ' + progress.total;
    return '<li class="outline-task-point' + (taskPoint.completedAt ? ' is-complete' : '')
      + '" data-task-point="' + html(taskPoint.id) + '">'
      + '<div class="outline-row">'
      + '<span class="outline-type">' + html(taskPointTypeLabel(taskPoint.type)) + '</span>'
      + '<div class="outline-main">'
      + '<strong class="outline-title">' + html(taskPoint.title) + '</strong>'
      + '<span class="outline-goal">' + html(goal) + '</span>'
      + '</div>'
      + '<span class="outline-state' + (taskPoint.completedAt ? ' is-done' : '') + '">'
      + (taskPoint.completedAt ? icon('check') : '')
      + '<span>' + html(stateText) + '</span></span>'
      + '<div class="outline-actions">' + taskPointActions(taskPoint) + '</div>'
      + '</div></li>';
  }
  const source = context.sourceById.get(taskPoint?.material?.sourceId) || null;
  const sourceTitle = source?.title || '资料已移除';
  const goal = formatMaterialGoal(source, taskPoint.material);
  const progress = materialProgress(taskPoint, source);
  const stateText = taskPoint.completedAt
    ? '已完成'
    : progress.percent > 0 ? '进度 ' + Math.round(progress.percent) + '%' : '';
  return '<li class="outline-task-point' + (taskPoint.completedAt ? ' is-complete' : '')
    + '" data-task-point="' + html(taskPoint.id) + '">'
    + '<div class="outline-row">'
    + '<span class="outline-type">' + html(taskPointTypeLabel(taskPoint.type)) + '</span>'
    + '<div class="outline-main">'
    + '<strong class="outline-title">' + html(taskPoint.title) + '</strong>'
    + '<span class="outline-goal">' + html(sourceTitle + ' · ' + goal) + '</span>'
    + '</div>'
    + (stateText
      ? '<span class="outline-state' + (taskPoint.completedAt ? ' is-done' : '') + '">'
        + (taskPoint.completedAt ? icon('check') : '')
        + '<span>' + html(stateText) + '</span></span>'
      : '')
    + '<div class="outline-actions">' + taskPointActions(taskPoint) + '</div>'
    + '</div></li>';
}

function chapterMarkup(node, path, context, state) {
  const { chapter, children, taskPoints } = node;
  const hasChildren = children.length > 0 || taskPoints.length > 0;
  const expanded = !context.collapsed?.has(chapter.id);
  const branchId = 'outline-branch-' + chapter.id;
  const progress = chapterProgress(state, chapter.id);
  const meta = progress.total
    ? '已完成 ' + progress.completed + ' / ' + progress.total + ' 个任务点（' + progress.percent + '%）'
    : '暂无任务点';
  return '<li class="outline-chapter" data-chapter="' + html(chapter.id) + '" data-level="' + path.length + '">'
    + '<div class="outline-row">'
    + '<div class="outline-chapter-marker">'
    + (hasChildren ? iconButton(collapseLabel(chapter.title, expanded), 'chevronDown',
      'data-outline-toggle aria-expanded="' + expanded + '" aria-controls="' + html(branchId) + '"',
      'outline-toggle') : '')
    + '<span class="outline-index" aria-hidden="true">' + html(path.join('.')) + '</span>'
    + '</div>'
    + '<div class="outline-main">'
    + '<strong class="outline-title">' + html(chapter.title) + '</strong>'
    + '<span class="outline-meta">' + html(meta) + '</span>'
    + (progress.total ? progressBar(progress.percent, chapter.title + ' 章节进度', 'chapter:' + chapter.id) : '')
    + '</div>'
    + '<div class="outline-actions">' + chapterActions(chapter) + '</div>'
    + '</div>'
    + (hasChildren ? '<div class="outline-branch" id="' + html(branchId)
      + '"' + (expanded ? '' : ' data-collapsed inert') + '><div>' : '')
    + (taskPoints.length
      ? '<ul class="outline-task-points" aria-label="「' + html(chapter.title) + '」的任务点">'
        + taskPoints.map(taskPoint => taskPointMarkup(taskPoint, context)).join('')
        + '</ul>'
      : '')
    + (children.length
      ? '<ol class="outline-children" aria-label="「' + html(chapter.title) + '」的子章节">'
        + children.map((child, index) => chapterMarkup(child, [...path, index + 1], context, state)).join('')
        + '</ol>'
      : '')
    + (hasChildren ? '</div></div>' : '')
    + '</li>';
}

export function projectOutlineSection(project, state) {
  const tree = buildOutline(state, project.id);
  const stats = outlineStats(state, project.id);
  const encodedId = encodeURIComponent(project.id);
  if (!tree.length) {
    return '<section class="section project-outline">'
      + empty(
        '学习目录为空',
        '创建最多三级的章节，在章节下添加引用资料的任务点；也可以等待 AI 学习助手按对话生成目录。',
        'toc',
        '<div class="actions">'
        + action('创建第一个章节', 'create-chapter', 'soft', 'plus')
        + link('先导入资料', 'project/' + encodedId + '/sources', 'soft', 'library')
        + '</div>',
      )
      + '</section>';
  }
  const sourceById = new Map(sourcesOf(state, project.id).map(source => [source.id, source]));
  const deckById = new Map((Array.isArray(state?.decks) ? state.decks : [])
    .filter(deck => deck?.projectId === project.id)
    .map(deck => [deck.id, deck]));
  const cards = (Array.isArray(state?.cards) ? state.cards : [])
    .filter(card => card?.projectId === project.id);
  const quizzes = (Array.isArray(state?.quizzes) ? state.quizzes : [])
    .filter(quiz => quiz?.projectId === project.id);
  const context = { sourceById, deckById, cards, quizzes, collapsed: collapsedChapters.get(project.id) };
  return '<section class="section project-outline">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('toc') + '</span>'
    + '<div><h2>学习目录</h2><p>共 ' + stats.chapterCount + ' 个章节 · '
    + stats.taskPointCount + ' 个任务点，按学习顺序排列。</p></div>'
    + '</div></div>'
    + '<div class="outline-board surface"><ol class="outline-tree">'
    + tree.map((node, index) => chapterMarkup(node, [index + 1], context, state)).join('')
    + '</ol></div>'
    + '</section>';
}

export function openChapterModal(project, state, refresh, { parent = null, chapter = null } = {}) {
  const editing = Boolean(chapter);
  if (!editing && parent && chapterDepth(state.chapters, parent.id) >= MAX_CHAPTER_DEPTH) {
    notice('学习目录最多三级章节，不能在第三级章节下继续添加子章节');
    return;
  }

  let content = '<label>章节名称<input name="title" type="text" maxlength="' + MAX_CHAPTER_TITLE_LENGTH
    + '" required autocomplete="off" value="' + html(chapter?.title || '') + '"></label>';
  if (editing) {
    const excluded = new Set([chapter.id, ...chapterDescendantIds(state.chapters, chapter.id)]);
    const height = chapterSubtreeHeight(state.chapters, chapter.id);
    const rows = flatChapters(state, project.id).filter(({ chapter: item, depth }) =>
      !excluded.has(item.id) && depth + height <= MAX_CHAPTER_DEPTH);
    content += '<label>父章节<select name="parentId">'
      + chapterOptionsMarkup(rows, chapter.parentId ?? '', { includeRoot: true })
      + '</select></label>'
      + '<p class="muted smaller">移动章节会调整学习顺序；最多支持三级章节。</p>';
  } else if (parent) {
    content += '<p class="muted smaller">将创建在「' + html(parent.title) + '」下。</p>';
  }

  modal(editing ? '编辑章节' : (parent ? '新建子章节' : '新建章节'), content,
    editing ? '保存' : '创建',
    async data => {
      const title = String(data.get('title') || '').trim();
      if (editing) {
        const parentId = String(data.get('parentId') || '') || null;
        const op = { type: 'chapter.update', chapterId: chapter.id };
        if (title !== chapter.title) op.title = title;
        if (parentId !== (chapter.parentId ?? null)) op.parentId = parentId;
        if (!Object.hasOwn(op, 'title') && !Object.hasOwn(op, 'parentId')) return;
        const outcome = await executeProjectOperation(state, op);
        notice(outcome.warnings[0] || '已保存章节');
      } else {
        await executeProjectOperation(state, {
          type: 'chapter.create',
          projectId: project.id,
          parentId: parent?.id ?? null,
          title,
        });
        notice(parent ? '已新建子章节' : '已创建章节');
      }
      refresh();
    });
}

export function openDeleteChapterModal(chapter, state, refresh) {
  const descendants = chapterDescendantIds(state.chapters, chapter.id);
  const subtree = new Set([chapter.id, ...descendants]);
  const removedTaskPoints = (state.taskPoints || []).filter(item => subtree.has(item.chapterId));
  const linked = linkedDeckRecords(state, removedTaskPoints);
  const consequenceParts = [];
  if (descendants.length) consequenceParts.push(descendants.length + ' 个子章节');
  if (removedTaskPoints.length) consequenceParts.push(removedTaskPoints.length + ' 个任务点');
  if (linked.decks.length) consequenceParts.push(linked.decks.length + ' 个牌组');
  if (linked.cards.length) consequenceParts.push(linked.cards.length + ' 张卡片');
  const consequence = consequenceParts.length
    ? '<p class="error-text">将同时删除 ' + consequenceParts.join('、') + '，且无法恢复。</p>'
    : '<p class="muted">删除后无法恢复。</p>';
  modal(
    '删除章节',
    '<p>确定删除章节 <strong>' + html(chapter.title) + '</strong> 吗？</p>' + consequence,
    '删除',
    async () => {
      const outcome = await executeProjectOperation(state, {
        type: 'chapter.delete',
        chapterId: chapter.id,
      });
      const removedParts = [];
      if (outcome.removedChapters > 1) removedParts.push('子章节');
      if (outcome.removedTaskPoints) removedParts.push('任务点');
      if (outcome.removedCards) removedParts.push('卡片');
      notice(removedParts.length
        ? '已删除章节及其' + removedParts.join('、')
        : '已删除章节');
      refresh();
    },
    { danger: true },
  );
}

export function openTaskPointModal(project, chapter, state, refresh, existing = null) {
  const sources = sourcesOf(state, project.id);
  const editing = Boolean(existing);
  const editingType = editing
    ? (existing.type === 'deck' || existing.type === 'quiz' ? existing.type : 'material')
    : 'material';
  const currentSourceId = existing?.material?.sourceId;
  const referencedSource = sources.find(source => source.id === currentSourceId) || null;
  const missingSource = editingType === 'material' && Boolean(currentSourceId) && !referencedSource;
  if (missingSource) notice('该任务点引用的资料已被移除，可重新选择资料或只修改任务点信息');
  const initialSource = editingType === 'material'
    ? (editing ? referencedSource : sources[0])
    : null;
  const initialMaterial = initialSource
    ? (editing ? existing.material : defaultMaterial(initialSource))
    : null;
  const chapters = flatChapters(state, project.id);
  const selectedChapterId = editing ? existing.chapterId : chapter.id;
  const chapterField = '<label>所属章节<select name="chapterId">'
    + chapterOptionsMarkup(chapters, selectedChapterId) + '</select></label>';
  const typeField = editing
    ? ''
    : '<label>任务点类型<select name="taskType">'
      + '<option value="material" selected>资料</option>'
      + '<option value="deck">牌组</option>'
      + '<option value="quiz">测验</option>'
      + '</select></label>';
  const placeholder = editing && !initialSource
    ? (missingSource ? '资料已移除，请重新选择' : '请选择资料')
    : '';
  const sourceField = sources.length
    ? '<label>引用资料<select name="sourceId">'
      + sourceOptionsMarkup(sources, initialSource?.id || '', placeholder) + '</select></label>'
    : '';
  const sourceHint = !sources.length
    ? '<p class="muted smaller">请先在「更多 → 资料」中导入资料，再创建资料任务点；也可以改为牌组或测验任务点。</p>'
    : '';
  const missingHint = editing && editingType === 'material' && !initialSource
    ? '<p class="muted smaller">引用的资料已被移除；可先修改名称或移动到其他章节，或前往资料页重新导入资料。</p>'
    : '';
  const rangeBlock = initialSource
    ? rangeFieldsMarkup(initialSource, initialMaterial)
    : '<p class="muted smaller" data-range-empty>选择资料后可设置学习范围。</p>';
  const materialFields = editingType === 'material'
    ? '<div data-material-fields>'
      + sourceField + sourceHint + missingHint
      + '<div data-range-fields>' + rangeBlock + '</div>'
      + '</div>'
    : editingType === 'quiz'
      ? '<p class="muted smaller">测验任务点由题目组成，不引用资料；到「更多 → 测验」添加或编辑单选题、多选题和判断题。</p>'
      : '';

  const content = '<label>任务点名称<input name="title" type="text" maxlength="' + MAX_TASK_POINT_TITLE_LENGTH
    + '" required autocomplete="off" value="' + html(existing?.title || '') + '"></label>'
    + typeField
    + chapterField
    + materialFields;

  modal(editing ? '编辑任务点' : '新建任务点', content, editing ? '保存' : '创建',
    async data => {
      const title = String(data.get('title') || '').trim();
      const chapterId = String(data.get('chapterId') || '');
      if (!chapterOf(state, chapterId)) throw new Error('请选择任务点所属章节');
      const taskType = editing ? editingType : String(data.get('taskType') || 'material');
      if (editing) {
        const op = { type: 'taskPoint.update', taskPointId: existing.id };
        if (title !== existing.title) op.title = title;
        if (chapterId !== existing.chapterId) op.chapterId = chapterId;
        if (taskType === 'material') {
          const source = sources.find(item => item.id === String(data.get('sourceId') || '')) || null;
          const material = source ? materialFromForm(data, source) : null;
          if (material && (source.id !== currentSourceId
            || JSON.stringify(material) !== JSON.stringify(existing.material))) {
            op.material = material;
          }
        }
        if (!Object.hasOwn(op, 'title') && !Object.hasOwn(op, 'chapterId')
          && !Object.hasOwn(op, 'material')) return;
        const outcome = await executeProjectOperation(state, op);
        notice(outcome.warnings[0] || '已保存任务点');
      } else if (taskType === 'deck') {
        await executeProjectOperation(state, {
          type: 'taskPoint.create',
          projectId: project.id,
          chapterId,
          title,
          taskType: 'deck',
        });
        notice('已创建牌组任务点，可在「更多 → 卡片」中添加卡片');
      } else if (taskType === 'quiz') {
        await executeProjectOperation(state, {
          type: 'taskPoint.create',
          projectId: project.id,
          chapterId,
          title,
          taskType: 'quiz',
        });
        notice('已创建测验任务点，可在「更多 → 测验」中添加题目');
      } else {
        const source = sources.find(item => item.id === String(data.get('sourceId') || '')) || null;
        if (!source) throw new Error('请选择任务点引用的资料');
        await executeProjectOperation(state, {
          type: 'taskPoint.create',
          projectId: project.id,
          chapterId,
          title,
          material: materialFromForm(data, source),
        });
        notice('已创建任务点');
      }
      refresh();
    });

  const dialog = document.getElementById('dialog');
  const typeSelect = dialog.querySelector('[name="taskType"]');
  const materialBlock = dialog.querySelector('[data-material-fields]');
  if (typeSelect && materialBlock) {
    typeSelect.onchange = () => {
      materialBlock.hidden = typeSelect.value !== 'material';
    };
  }
  const sourceSelect = dialog.querySelector('[name="sourceId"]');
  const rangeContainer = dialog.querySelector('[data-range-fields]');
  if (sourceSelect && rangeContainer) {
    sourceSelect.onchange = () => {
      const source = sources.find(item => item.id === sourceSelect.value) || null;
      if (!source) {
        rangeContainer.innerHTML = '<p class="muted smaller">选择资料后可设置学习范围。</p>';
        return;
      }
      rangeContainer.innerHTML = rangeFieldsMarkup(source, defaultMaterial(source));
      wireRangeFields(rangeContainer, source);
    };
    wireRangeFields(rangeContainer, initialSource);
  }
}

export function openDeleteTaskPointModal(taskPoint, state, refresh) {
  const deck = taskPoint.type === 'deck' ? deckOfTaskPoint(state.decks, taskPoint) : null;
  const quiz = taskPoint.type === 'quiz' ? quizOfTaskPoint(state.quizzes, taskPoint) : null;
  const cardCount = deck
    ? (Array.isArray(state?.cards) ? state.cards : []).filter(card => card?.deckId === deck.id).length
    : 0;
  const questionCount = quiz && Array.isArray(quiz.questions) ? quiz.questions.length : 0;
  const consequence = deck
    ? '<p class="error-text">将同时删除牌组'
      + (cardCount ? '和 ' + cardCount + ' 张卡片' : '') + '，且无法恢复。</p>'
    : quiz
      ? '<p class="error-text">将同时删除测验'
        + (questionCount ? '和 ' + questionCount + ' 道题目' : '') + '，且无法恢复。</p>'
      : '<p class="muted">只删除任务点本身，引用的资料会保留。</p>';
  modal(
    '删除任务点',
    '<p>确定删除任务点 <strong>' + html(taskPoint.title) + '</strong> 吗？</p>' + consequence,
    '删除',
    async () => {
      await executeProjectOperation(state, {
        type: 'taskPoint.delete',
        taskPointId: taskPoint.id,
      });
      notice(deck ? '已删除牌组任务点和对应的牌组'
        : quiz ? '已删除测验任务点和对应的测验' : '已删除任务点');
      refresh();
    },
    { danger: true },
  );
}

function chapterNumberLabel(item) {
  return item.querySelector(':scope > .outline-row .outline-index');
}

function renumberChapter(item, path) {
  chapterNumberLabel(item).textContent = path.join('.');
  const children = item.querySelectorAll(':scope > .outline-branch > div > .outline-children > li');
  children.forEach((child, index) => renumberChapter(child, [...path, index + 1]));
}

async function moveOutlineItem(state, button, scope, rowAnimations, findMountedItem) {
  if (pendingMoves.has(state)) return;
  const { moveChapter: chapterId, moveTaskPoint: taskPointId, direction } = button.dataset;
  const key = chapterId ? 'data-chapter' : 'data-task-point';
  pendingMoves.add(state);
  try {
    await executeProjectOperation(state, chapterId
      ? { type: 'chapter.move', chapterId, direction }
      : { type: 'taskPoint.move', taskPointId, direction });
    const item = findMountedItem(key, chapterId ?? taskPointId);
    if (!item) return;

    const list = item.parentElement;
    const rows = [...list.children];
    const byId = new Map(rows.map(row => [row.getAttribute(key), row]));
    const records = chapterId ? state.chapters : state.taskPoints;
    // 资料残留的无父章节也会显示在目录根层，按提交后的顺序同步整个同级列表。
    const ordered = sortOrdered(records.filter(record => byId.has(record.id))).map(record => byId.get(record.id));
    if (!ordered.some((row, index) => row !== rows[index])) return;
    const animate = !scope.reduced();
    const first = animate ? rows.map(row => row.getBoundingClientRect().top) : [];
    for (const row of rows) rowAnimations.get(row)?.cancel();
    const focused = document.activeElement;
    const parentPath = chapterId ? chapterNumberLabel(item).textContent.split('.').slice(0, -1) : [];
    ordered.forEach((row, index) => {
      if (row !== list.children[index]) list.insertBefore(row, list.children[index]);
      if (chapterId && row !== rows[index]) renumberChapter(row, [...parentPath, index + 1]);
    });
    if (list.contains(focused) && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }

    if (!animate) return;
    const { durSpatial, easeStandard } = scope.tokens();
    const offsets = rows.map((row, index) => first[index] - row.getBoundingClientRect().top);
    rows.forEach((row, index) => {
      const offset = offsets[index];
      if (offset) rowAnimations.set(row, scope.animate(row,
        [{ transform: 'translateY(' + offset + 'px)' }, { transform: 'none' }],
        { duration: durSpatial, easing: easeStandard }));
    });
    rowAnimations.get(item.firstElementChild)?.cancel();
    rowAnimations.set(item.firstElementChild, scope.animate(item.firstElementChild, [
      { backgroundColor: 'transparent' },
      { backgroundColor: 'var(--accent-soft)', offset: 0.5 },
      { backgroundColor: 'transparent' },
    ], { duration: durSpatial * 2, easing: easeStandard }));
  } catch (error) {
    report(error);
  } finally {
    pendingMoves.delete(state);
  }
}

export function bindProjectOutline(root, project, state, refresh, { signal, onMove } = {}) {
  if (!root) return;
  const scope = createMotionScope(signal);
  const rowAnimations = new WeakMap();
  const findMountedItem = (key, id) => {
    const shell = root.querySelector('[data-project-shell]');
    if (shell?.dataset.projectShell !== project.id) return null;
    onMove?.(shell);
    return root.querySelector('[data-project-tab="outline"] [' + key + '="' + CSS.escape(id) + '"]');
  };
  for (const button of root.querySelectorAll('[data-outline-toggle]')) {
    button.onclick = () => {
      const row = button.closest('.outline-chapter');
      const title = row.querySelector(':scope > .outline-row .outline-title').textContent;
      const branch = row.querySelector(':scope > .outline-branch');
      const willExpand = branch.inert;
      const { chapter: chapterId } = row.dataset;
      let collapsed = collapsedChapters.get(project.id);
      if (willExpand) {
        collapsed?.delete(chapterId);
        if (!collapsed?.size) collapsedChapters.delete(project.id);
      } else {
        if (!collapsed) collapsedChapters.set(project.id, collapsed = new Set());
        collapsed.add(chapterId);
        if (branch.contains(document.activeElement)) button.focus({ preventScroll: true });
      }
      branch.inert = !willExpand;
      branch.toggleAttribute('data-collapsed', !willExpand);
      const label = collapseLabel(title, willExpand);
      button.setAttribute('aria-expanded', String(willExpand));
      button.setAttribute('aria-label', label);
      button.title = label;
    };
  }
  for (const button of root.querySelectorAll('[data-command="create-chapter"]')) {
    button.onclick = () => openChapterModal(project, state, refresh);
  }
  for (const button of root.querySelectorAll('[data-create-subchapter]')) {
    button.onclick = () => {
      const parent = chapterOf(state, button.dataset.createSubchapter);
      if (parent) openChapterModal(project, state, refresh, { parent });
    };
  }
  for (const button of root.querySelectorAll('[data-create-task-point]')) {
    button.onclick = () => {
      const chapter = chapterOf(state, button.dataset.createTaskPoint);
      if (chapter) openTaskPointModal(project, chapter, state, refresh);
    };
  }
  for (const button of root.querySelectorAll('[data-edit-chapter]')) {
    button.onclick = () => {
      const chapter = chapterOf(state, button.dataset.editChapter);
      if (chapter) openChapterModal(project, state, refresh, { chapter });
    };
  }
  for (const button of root.querySelectorAll('[data-move-chapter], [data-move-task-point]')) {
    button.onclick = () => moveOutlineItem(state, button, scope, rowAnimations, findMountedItem);
  }
  for (const button of root.querySelectorAll('[data-delete-chapter]')) {
    button.onclick = () => {
      const chapter = chapterOf(state, button.dataset.deleteChapter);
      if (chapter) openDeleteChapterModal(chapter, state, refresh);
    };
  }
  for (const button of root.querySelectorAll('[data-edit-task-point]')) {
    button.onclick = () => {
      const taskPoint = taskPointOf(state, button.dataset.editTaskPoint);
      if (!taskPoint) return;
      const chapter = chapterOf(state, taskPoint.chapterId);
      if (chapter) openTaskPointModal(project, chapter, state, refresh, taskPoint);
    };
  }
  for (const button of root.querySelectorAll('[data-delete-task-point]')) {
    button.onclick = () => {
      const taskPoint = taskPointOf(state, button.dataset.deleteTaskPoint);
      if (taskPoint) openDeleteTaskPointModal(taskPoint, state, refresh);
    };
  }
}
