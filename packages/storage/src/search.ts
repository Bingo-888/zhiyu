import { formatRelativeTime } from './format.js';
import type { SearchArrival } from './search-arrival.js';
import { sourceKindLabel } from './sources.js';

/** 展示配额：每个固定分组最多四条，五组共最多二十条；计数始终是截断前的真实总数。 */
export const UNIFIED_SEARCH_GROUP_LIMIT = 4;
/** 查询展示上限，按 Unicode 码点而非 UTF-16 单元截取，避免拆开代理对。 */
export const MAX_UNIFIED_SEARCH_QUERY_LENGTH = 120;
/** 单行预览/片段码点上限。这里是纯文本展示窗口，不是原始字段长度限制。 */
export const UNIFIED_SEARCH_PREVIEW_LENGTH = 120;
/**
 * 查询框旁的口径说明：上下文只补全已出现命中的查询，
 * 避免用户把“只搜项目名却带出全部记录”或“只搜项目名为何没有卡片”理解错。
 */
export const UNIFIED_SEARCH_QUERY_RULE =
  '多个词需同时出现；项目名、牌组名等上下文只在至少一个词已命中内容时补全，单独搜索上下文不会列出其下全部内容。';

export type UnifiedSearchScopeOption = {
  id: string;
  label: string;
  duplicateTitle: boolean;
};

/**
 * 范围选择器的纯展示模型。只有同名项目才附带真实更新时间与短编号；
 * 不与检索排序混用，省略号/编号只用于让人和读屏区分两个同名范围。
 */
export function buildUnifiedSearchScopeOptions(
  projects: readonly { id: unknown; title: unknown; updatedAt: unknown }[],
  nowMs: number,
): UnifiedSearchScopeOption[] {
  const rows: { id: string; title: string; updatedAt: number | null }[] = [];
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  for (const project of projects ?? []) {
    if (!project || typeof project.id !== 'string' || !project.id || ids.has(project.id)) continue;
    ids.add(project.id);
    const title = cleanDisplay(project.title) || '未命名项目';
    const updatedAt = timeOf(project.updatedAt);
    rows.push({ id: project.id, title, updatedAt });
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  const now = Number.isFinite(nowMs) ? nowMs : 0;
  return rows.map((row) => {
    const duplicateTitle = (counts.get(row.title) ?? 0) > 1;
    if (!duplicateTitle) return { id: row.id, label: row.title, duplicateTitle };
    const suffix = Array.from(row.id).slice(-8).join('');
    const when = row.updatedAt !== null ? `更新于${formatRelativeTime(row.updatedAt, now)} · ` : '';
    return {
      id: row.id,
      label: `${row.title}（${when}编号 ${suffix}）`,
      duplicateTitle,
    };
  });
}

export type UnifiedSearchKind =
  | 'project'
  | 'chapter'
  | 'task'
  | 'deck'
  | 'card'
  | 'quiz'
  | 'question'
  | 'source'
  | 'excerpt';

export type UnifiedSearchGroupId = 'catalog' | 'cards' | 'quizzes' | 'sources' | 'excerpts';
export type UnifiedSearchDestination = 'home' | 'outline' | 'cards' | 'quizzes' | 'sources' | 'excerpts';

export const UNIFIED_SEARCH_KIND_ORDER: readonly UnifiedSearchKind[] = [
  'project',
  'chapter',
  'task',
  'deck',
  'card',
  'quiz',
  'question',
  'source',
  'excerpt',
];

export const UNIFIED_SEARCH_GROUPS: readonly {
  id: UnifiedSearchGroupId;
  label: string;
  kinds: readonly UnifiedSearchKind[];
}[] = [
  { id: 'catalog', label: '项目与目录', kinds: ['project', 'chapter', 'task'] },
  { id: 'cards', label: '卡片与牌组', kinds: ['deck', 'card'] },
  { id: 'quizzes', label: '测验与题目', kinds: ['quiz', 'question'] },
  { id: 'sources', label: '资料', kinds: ['source'] },
  { id: 'excerpts', label: '摘录', kinds: ['excerpt'] },
];

export type UnifiedSearchFacts = {
  projects: readonly { id: string; title: string; updatedAt: number }[];
  chapters: readonly {
    id: string;
    projectId: string;
    parentId: string | null;
    title: string;
    updatedAt: number;
  }[];
  tasks: readonly {
    id: string;
    projectId: string;
    chapterId: string;
    title: string;
    taskType: 'material' | 'deck' | 'quiz';
    updatedAt: number;
  }[];
  decks: readonly { id: string; projectId: string; taskPointId: string; title: string; updatedAt: number }[];
  quizzes: readonly { id: string; projectId: string; taskPointId: string; title: string }[];
  sources: readonly {
    id: string;
    projectId: string;
    title: string;
    filename: string;
    kind: string;
    updatedAt: number;
  }[];
  cards: readonly {
    id: string;
    projectId: string;
    deckId: string;
    front: string;
    back: string;
    basis?: string | null;
    tags: readonly string[];
    updatedAt: number;
  }[];
  questions: readonly {
    id: string;
    projectId: string;
    quizId: string;
    questionType: 'single' | 'multiple' | 'boolean';
    prompt: string;
    options: readonly string[];
    explanation: string;
    updatedAt: number;
  }[];
  excerpts: readonly {
    id: string;
    projectId: string;
    sourceId: string;
    sourceTitle: string;
    sourceKindLabel: string;
    kind: 'highlight' | 'note';
    quote: string;
    note: string;
    chapter: string;
    locationLabel: string;
    updatedAt: number;
  }[];
};

export type UnifiedSearchSnippet = {
  label: string;
  text: string;
  /** true 表示这个次字段自身含命中词；false 仅为主字段命中时的识别摘要。 */
  matched: boolean;
};

export type UnifiedSearchResult = {
  key: string;
  kind: UnifiedSearchKind;
  kindLabel: string;
  id: string;
  projectId: string;
  projectTitle: string;
  /** 主字段的纯文本单行预览，最多约 120 个码点；长文本在命中附近截窗。 */
  title: string;
  /** 命中的自身字段中文名，去重并按字段优先顺序。 */
  matchedFields: string[];
  /** 首个命中的非主字段片段，或首个非空次字段的非命中识别摘要。 */
  snippet: UnifiedSearchSnippet | null;
  /** 仅展示：牌组/测验/章节路径、资料名与位置等，不含项目名。 */
  context: string[];
  target: { projectId: string; destination: UnifiedSearchDestination };
  /**
   * 可定位条目的最小身份；项目结果直接到首页，因此没有 arrival。
   * 页面只把它当作一次抵达意图，不据此跳过真实数据校验。
   */
  arrival?: SearchArrival;
  /** 真实更新时间；quiz 的更新时间被作答污染，因此为 null，不显示也不参与排序。 */
  updatedAt: number | null;
};

export type UnifiedSearchGroup = {
  id: UnifiedSearchGroupId;
  label: string;
  count: number;
  items: UnifiedSearchResult[];
  hiddenCount: number;
};

export type UnifiedSearchOutcome = {
  /** trim、NFKC、小写、空白折叠并裁到 120 码点后的查询。 */
  query: string;
  tokens: string[];
  /** 实际生效的有效范围；未知/已删项目回退为 null（全部项目）。 */
  scopeProjectId: string | null;
  scopeFallback: boolean;
  groups: UnifiedSearchGroup[];
  items: UnifiedSearchResult[];
  countsByKind: Record<UnifiedSearchKind, number>;
  total: number;
  shown: number;
  truncated: boolean;
};

type NormalizedField = { label: string; text: string; normalized: string };

type Candidate = {
  kind: UnifiedSearchKind;
  id: string;
  projectId: string;
  projectTitle: string;
  kindLabel: string;
  primaryLabel: string;
  primaryText: string;
  primaryDisplay: string;
  secondary: NormalizedField[];
  context: NormalizedField[];
  displayContext: string[];
  updatedAt: number | null;
  target: UnifiedSearchDestination;
  arrival?: SearchArrival;
};

function textOrder(left: string, right: string) {
  const a = Array.from(left);
  const b = Array.from(right);
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index += 1) {
    const difference = (a[index].codePointAt(0) ?? 0) - (b[index].codePointAt(0) ?? 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return 0;
}

export function normalizeUnifiedSearchText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** 受控搜索框用：保留用户原始输入，只按码点限制长度，不在此处 trim/替换全角。 */
export function clipUnifiedSearchQuery(raw: unknown): string {
  return Array.from(String(raw ?? '')).slice(0, MAX_UNIFIED_SEARCH_QUERY_LENGTH).join('');
}

function field(label: string, value: unknown): NormalizedField | null {
  if (typeof value !== 'string') return null;
  const normalized = normalizeUnifiedSearchText(value);
  return normalized ? { label, text: value, normalized } : null;
}

function cleanDisplay(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** 常规文本的线性快速路径；跨码点组合、上下文小写等会由整串规范化校验后走精确映射。 */
function approximateNormalizedWithStarts(value: string): { text: string; starts: number[] } {
  let text = '';
  const starts: number[] = [];
  let offset = 0;
  let lastSpace = true;
  for (const original of Array.from(value)) {
    const originalStart = offset;
    offset += original.length;
    const normalized = original.normalize('NFKC').toLowerCase();
    for (const unit of Array.from(normalized)) {
      if (/\s/u.test(unit)) {
        if (!lastSpace) {
          text += ' ';
          starts.push(originalStart);
          lastSpace = true;
        }
      } else {
        for (let index = 0; index < unit.length; index += 1) starts.push(originalStart);
        text += unit;
        lastSpace = false;
      }
    }
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    starts.pop();
  }
  return { text, starts };
}

/**
 * 计算整串真实规范化文本（与实际 includes 匹配完全相同），并把每个规范化
 * UTF-16 单元映射回原始码点起点。常规文本用线性近似快路径；只有逐码点 NFKC
 * 与小写结果不同于整串规范化（如 NFD 组合字符、韩文分解、希腊词尾 sigma）时，
 * 才以各个原始前缀的整串规范化长度建立映射，避免“标记命中却截不到词”或把
 * 未命中的主字段居中到假命中。这里只决定预览窗口，不参与命中、层级或计数。
 */
function normalizedWithStarts(value: string): { text: string; starts: number[] } {
  const actual = normalizeUnifiedSearchText(value);
  const approximate = approximateNormalizedWithStarts(value);
  if (approximate.text === actual && approximate.starts.length === actual.length) {
    return approximate;
  }
  const codePoints = Array.from(value);
  const starts: number[] = [];
  for (let index = 0; index < codePoints.length; index += 1) {
    const prefix = normalizeUnifiedSearchText(codePoints.slice(0, index + 1).join(''));
    while (starts.length < prefix.length) starts.push(index);
  }
  if (starts.length !== actual.length) return { text: actual, starts: [] };
  return { text: actual, starts };
}

function previewAround(raw: unknown, tokens: readonly string[], maxCodePoints: number): string {
  const cleaned = cleanDisplay(raw);
  if (!cleaned) return '';
  const codePoints = Array.from(cleaned);
  if (codePoints.length <= maxCodePoints) return cleaned;
  let firstCodePoint = -1;
  if (tokens.length > 0) {
    const { text, starts } = normalizedWithStarts(cleaned);
    let normalizedIndex = -1;
    for (const token of tokens) {
      const found = text.indexOf(token);
      if (found >= 0 && (normalizedIndex < 0 || found < normalizedIndex)) normalizedIndex = found;
    }
    if (normalizedIndex >= 0 && starts.length > normalizedIndex) {
      const utf16Start = starts[normalizedIndex];
      let offset = 0;
      for (let index = 0; index < codePoints.length; index += 1) {
        if (offset + codePoints[index].length > utf16Start) {
          firstCodePoint = index;
          break;
        }
        offset += codePoints[index].length;
      }
    }
  }
  const contentLength = Math.max(1, maxCodePoints - 2);
  let start = 0;
  if (firstCodePoint > 32) start = firstCodePoint - 32;
  start = Math.min(start, Math.max(0, codePoints.length - contentLength));
  const end = Math.min(codePoints.length, start + contentLength);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < codePoints.length ? '…' : '';
  return `${prefix}${codePoints.slice(start, end).join('')}${suffix}`;
}

function hasAnyToken(normalized: string, tokens: readonly string[]): boolean {
  return tokens.some((token) => normalized.includes(token));
}

function timeOf(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

const QUESTION_TYPE_LABELS = { single: '单选', multiple: '多选', boolean: '判断' } as const;

function emptyCounts(): Record<UnifiedSearchKind, number> {
  return {
    project: 0,
    chapter: 0,
    task: 0,
    deck: 0,
    card: 0,
    quiz: 0,
    question: 0,
    source: 0,
    excerpt: 0,
  };
}

function collectCandidates(facts: UnifiedSearchFacts): Candidate[] {
  const candidates: Candidate[] = [];
  const projects = new Map<string, { id: string; title: string; updatedAt: number | null }>();
  for (const project of facts.projects ?? []) {
    if (!project || typeof project.id !== 'string' || projects.has(project.id)) continue;
    projects.set(project.id, {
      id: project.id,
      title: typeof project.title === 'string' ? project.title : '',
      updatedAt: timeOf(project.updatedAt),
    });
  }
  const sourceProjects = new Map<string, string>();
  for (const source of facts.sources ?? []) {
    if (source && typeof source.id === 'string' && !sourceProjects.has(source.id) && projects.has(source.projectId)) {
      sourceProjects.set(source.id, source.projectId);
    }
  }

  // 目录只认可从根章节沿同项目父子链到达的节点；自环/失联章节及其任务不进入结果。
  const chapterRows = new Map<
    string,
    { id: string; projectId: string; parentId: string | null; title: string; updatedAt: number | null }
  >();
  for (const chapter of facts.chapters ?? []) {
    if (
      !chapter ||
      typeof chapter.id !== 'string' ||
      chapterRows.has(chapter.id) ||
      !projects.has(chapter.projectId)
    ) {
      continue;
    }
    chapterRows.set(chapter.id, {
      id: chapter.id,
      projectId: chapter.projectId,
      parentId: typeof chapter.parentId === 'string' && chapter.parentId ? chapter.parentId : null,
      title: typeof chapter.title === 'string' ? chapter.title : '',
      updatedAt: timeOf(chapter.updatedAt),
    });
  }
  const reachable = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const chapter of chapterRows.values()) {
      if (reachable.has(chapter.id)) continue;
      const isReachable =
        chapter.parentId === null ||
        (reachable.has(chapter.parentId) &&
          chapterRows.get(chapter.parentId)?.projectId === chapter.projectId);
      if (isReachable) {
        reachable.add(chapter.id);
        changed = true;
      }
    }
  }
  const chapterPath = (id: string): string[] => {
    const titles: string[] = [];
    const seen = new Set<string>();
    let current: string | null = id;
    while (current && !seen.has(current)) {
      seen.add(current);
      const chapter = chapterRows.get(current);
      if (!chapter) break;
      if (chapter.title.trim()) titles.unshift(cleanDisplay(chapter.title));
      current = chapter.parentId;
    }
    return titles;
  };

  for (const project of projects.values()) {
    candidates.push({
      kind: 'project',
      id: project.id,
      projectId: project.id,
      projectTitle: project.title.trim() ? cleanDisplay(project.title) : '未命名项目',
      kindLabel: '项目',
      primaryLabel: '项目标题',
      primaryText: project.title,
      primaryDisplay: cleanDisplay(project.title) || '未命名项目',
      secondary: [],
      context: [],
      displayContext: [],
      updatedAt: project.updatedAt,
      target: 'home',
    });
  }
  for (const chapter of chapterRows.values()) {
    if (!reachable.has(chapter.id)) continue;
    const project = projects.get(chapter.projectId)!;
    candidates.push({
      kind: 'chapter',
      id: chapter.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: '章节',
      primaryLabel: '章节标题',
      primaryText: chapter.title,
      primaryDisplay: cleanDisplay(chapter.title) || '未命名章节',
      secondary: [],
      context: [field('项目名', project.title)].filter((item): item is NormalizedField => Boolean(item)),
      displayContext: [],
      updatedAt: chapter.updatedAt,
      target: 'outline',
      arrival: { kind: 'chapter', id: chapter.id },
    });
  }

  const tasks = new Map<
    string,
    { id: string; projectId: string; chapterId: string; title: string; taskType: 'material' | 'deck' | 'quiz'; updatedAt: number | null }
  >();
  for (const task of facts.tasks ?? []) {
    if (!task || typeof task.id !== 'string' || tasks.has(task.id)) continue;
    const chapter = chapterRows.get(task.chapterId);
    if (
      !reachable.has(task.chapterId) ||
      !chapter ||
      chapter.projectId !== task.projectId ||
      !projects.has(task.projectId) ||
      !['material', 'deck', 'quiz'].includes(task.taskType)
    ) {
      continue;
    }
    tasks.set(task.id, {
      id: task.id,
      projectId: task.projectId,
      chapterId: task.chapterId,
      title: typeof task.title === 'string' ? task.title : '',
      taskType: task.taskType,
      updatedAt: timeOf(task.updatedAt),
    });
  }

  const contextForChapterTask = (projectTitle: string, chapterId: string) => {
    const path = chapterPath(chapterId);
    const context = [field('项目名', projectTitle), ...path.map((title) => field('章节名', title))].filter(
      (item): item is NormalizedField => Boolean(item),
    );
    return {
      context,
      displayContext: path.length > 0 ? [`章节「${path.join(' / ')}」`] : [],
    };
  };

  for (const task of tasks.values()) {
    if (task.taskType !== 'material') continue;
    const project = projects.get(task.projectId)!;
    const chapterTaskContext = contextForChapterTask(project.title, task.chapterId);
    candidates.push({
      kind: 'task',
      id: task.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: '任务点 · 资料',
      primaryLabel: '任务点标题',
      primaryText: task.title,
      primaryDisplay: cleanDisplay(task.title) || '未命名任务点',
      secondary: [],
      ...chapterTaskContext,
      updatedAt: task.updatedAt,
      target: 'outline',
      arrival: { kind: 'task', id: task.id },
    });
  }

  const decks = new Map<
    string,
    { id: string; projectId: string; taskPointId: string; title: string; updatedAt: number | null }
  >();
  for (const deck of facts.decks ?? []) {
    if (!deck || typeof deck.id !== 'string' || decks.has(deck.id)) continue;
    const task = tasks.get(deck.taskPointId);
    if (!task || task.taskType !== 'deck' || task.projectId !== deck.projectId || !projects.has(deck.projectId)) continue;
    decks.set(deck.id, {
      id: deck.id,
      projectId: deck.projectId,
      taskPointId: deck.taskPointId,
      title: typeof deck.title === 'string' ? deck.title : '',
      updatedAt: timeOf(deck.updatedAt),
    });
  }
  for (const deck of decks.values()) {
    const project = projects.get(deck.projectId)!;
    const task = tasks.get(deck.taskPointId)!;
    const deckContext = contextForChapterTask(project.title, task.chapterId);
    candidates.push({
      kind: 'deck',
      id: deck.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: '牌组',
      primaryLabel: '牌组名称',
      primaryText: deck.title,
      primaryDisplay: cleanDisplay(deck.title) || '未命名牌组',
      secondary: [],
      ...deckContext,
      updatedAt: deck.updatedAt,
      target: 'cards',
      arrival: { kind: 'deck', id: deck.id },
    });
  }

  const quizzes = new Map<string, { id: string; projectId: string; taskPointId: string; title: string }>();
  for (const quiz of facts.quizzes ?? []) {
    if (!quiz || typeof quiz.id !== 'string' || quizzes.has(quiz.id)) continue;
    const task = tasks.get(quiz.taskPointId);
    if (!task || task.taskType !== 'quiz' || task.projectId !== quiz.projectId || !projects.has(quiz.projectId)) continue;
    quizzes.set(quiz.id, {
      id: quiz.id,
      projectId: quiz.projectId,
      taskPointId: quiz.taskPointId,
      title: typeof quiz.title === 'string' ? quiz.title : '',
    });
  }
  for (const quiz of quizzes.values()) {
    const project = projects.get(quiz.projectId)!;
    const task = tasks.get(quiz.taskPointId)!;
    const quizContext = contextForChapterTask(project.title, task.chapterId);
    candidates.push({
      kind: 'quiz',
      id: quiz.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: '测验',
      primaryLabel: '测验名称',
      primaryText: quiz.title,
      primaryDisplay: cleanDisplay(quiz.title) || '未命名测验',
      secondary: [],
      ...quizContext,
      // quizzes.updated_at 随作答增长；不能用它显示“最近编辑”或排序。
      updatedAt: null,
      target: 'quizzes',
      arrival: { kind: 'quiz', id: quiz.id },
    });
  }

  const quizRows = new Map<
    string,
    { id: string; projectId: string; quizId: string; questionType: keyof typeof QUESTION_TYPE_LABELS; prompt: string; options: readonly string[]; explanation: string; updatedAt: number | null }
  >();
  for (const question of facts.questions ?? []) {
    if (!question || typeof question.id !== 'string' || quizRows.has(question.id)) continue;
    const quiz = quizzes.get(question.quizId);
    if (!quiz || quiz.projectId !== question.projectId || !projects.has(question.projectId)) continue;
    if (!Object.prototype.hasOwnProperty.call(QUESTION_TYPE_LABELS, question.questionType)) continue;
    quizRows.set(question.id, {
      id: question.id,
      projectId: question.projectId,
      quizId: question.quizId,
      questionType: question.questionType,
      prompt: typeof question.prompt === 'string' ? question.prompt : '',
      options: Array.isArray(question.options) ? question.options.filter((item): item is string => typeof item === 'string') : [],
      explanation: typeof question.explanation === 'string' ? question.explanation : '',
      updatedAt: timeOf(question.updatedAt),
    });
  }
  for (const question of quizRows.values()) {
    const project = projects.get(question.projectId)!;
    const quiz = quizzes.get(question.quizId)!;
    const secondary = [
      ...question.options.map((option) => field('选项', option)),
      field('解析', question.explanation),
    ].filter((item): item is NormalizedField => Boolean(item));
    candidates.push({
      kind: 'question',
      id: question.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: `题目 · ${QUESTION_TYPE_LABELS[question.questionType]}`,
      primaryLabel: '题干',
      primaryText: question.prompt,
      primaryDisplay: cleanDisplay(question.prompt) || '未命名题目',
      secondary,
      context: [field('项目名', project.title), field('测验名', quiz.title)].filter(
        (item): item is NormalizedField => Boolean(item),
      ),
      displayContext: [`测验「${cleanDisplay(quiz.title) || '未命名测验'}」`],
      updatedAt: question.updatedAt,
      target: 'quizzes',
      arrival: { kind: 'question', id: question.id, parentId: question.quizId },
    });
  }

  const seenSources = new Set<string>();
  for (const source of facts.sources ?? []) {
    if (
      !source ||
      typeof source.id !== 'string' ||
      seenSources.has(source.id) ||
      !projects.has(source.projectId)
    ) {
      continue;
    }
    seenSources.add(source.id);
    const project = projects.get(source.projectId)!;
    const rawTitle = typeof source.title === 'string' ? source.title : '';
    const filename = typeof source.filename === 'string' ? source.filename : '';
    const kind = typeof source.kind === 'string' ? source.kind : '';
    const kindText = sourceKindLabel(kind);
    const primaryText = rawTitle.trim() ? rawTitle : filename;
    const primaryNormalized = normalizeUnifiedSearchText(primaryText);
    const secondary = [
      filename && normalizeUnifiedSearchText(filename) !== primaryNormalized ? field('文件名', filename) : null,
      field('资料类型', kindText),
    ].filter((item): item is NormalizedField => Boolean(item));
    candidates.push({
      kind: 'source',
      id: source.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: `资料 · ${kindText}`,
      primaryLabel: '资料标题',
      primaryText,
      primaryDisplay: cleanDisplay(primaryText) || '未命名资料',
      secondary,
      context: [field('项目名', project.title)].filter((item): item is NormalizedField => Boolean(item)),
      displayContext: [],
      updatedAt: timeOf(source.updatedAt),
      target: 'sources',
      arrival: { kind: 'source', id: source.id },
    });
  }

  const cards = new Map<
    string,
    { id: string; projectId: string; deckId: string; front: string; back: string; basis: string; tags: string[]; updatedAt: number | null }
  >();
  for (const card of facts.cards ?? []) {
    if (!card || typeof card.id !== 'string' || cards.has(card.id)) continue;
    const deck = decks.get(card.deckId);
    if (!deck || deck.projectId !== card.projectId || !projects.has(card.projectId)) continue;
    cards.set(card.id, {
      id: card.id,
      projectId: card.projectId,
      deckId: card.deckId,
      front: typeof card.front === 'string' ? card.front : '',
      back: typeof card.back === 'string' ? card.back : '',
      basis: typeof card.basis === 'string' ? card.basis : '',
      tags: Array.isArray(card.tags)
        ? card.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
        : [],
      updatedAt: timeOf(card.updatedAt),
    });
  }
  for (const card of cards.values()) {
    const project = projects.get(card.projectId)!;
    const deck = decks.get(card.deckId)!;
    const secondary = [
      field('背面', card.back),
      field('依据', card.basis),
      ...card.tags.map((tag) => field('标签', tag)),
    ].filter((item): item is NormalizedField => Boolean(item));
    candidates.push({
      kind: 'card',
      id: card.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: '卡片',
      primaryLabel: '正面',
      primaryText: card.front,
      primaryDisplay: cleanDisplay(card.front) || '未命名卡片',
      secondary,
      context: [field('项目名', project.title), field('牌组名', deck.title)].filter(
        (item): item is NormalizedField => Boolean(item),
      ),
      displayContext: [`牌组「${cleanDisplay(deck.title) || '未命名牌组'}」`],
      updatedAt: card.updatedAt,
      target: 'cards',
      arrival: { kind: 'card', id: card.id },
    });
  }

  const seenExcerpts = new Set<string>();
  for (const excerpt of facts.excerpts ?? []) {
    if (
      !excerpt ||
      typeof excerpt.id !== 'string' ||
      seenExcerpts.has(excerpt.id) ||
      !projects.has(excerpt.projectId) ||
      sourceProjects.get(excerpt.sourceId) !== excerpt.projectId ||
      (excerpt.kind !== 'highlight' && excerpt.kind !== 'note')
    ) {
      continue;
    }
    seenExcerpts.add(excerpt.id);
    const project = projects.get(excerpt.projectId)!;
    const quote = typeof excerpt.quote === 'string' ? excerpt.quote : '';
    const note = typeof excerpt.note === 'string' ? excerpt.note : '';
    const sourceTitle = typeof excerpt.sourceTitle === 'string' ? excerpt.sourceTitle : '';
    const locationLabel = typeof excerpt.locationLabel === 'string' ? excerpt.locationLabel : '';
    const chapter = typeof excerpt.chapter === 'string' ? excerpt.chapter : '';
    const sourceKindLabelText = typeof excerpt.sourceKindLabel === 'string' ? excerpt.sourceKindLabel : '';
    const primaryText = normalizeUnifiedSearchText(quote) ? quote : note;
    const primaryNormalized = normalizeUnifiedSearchText(primaryText);
    const secondary = [
      normalizeUnifiedSearchText(quote) && normalizeUnifiedSearchText(primaryText) !== normalizeUnifiedSearchText(quote)
        ? field('引文', quote)
        : null,
      normalizeUnifiedSearchText(note) && normalizeUnifiedSearchText(primaryText) !== normalizeUnifiedSearchText(note)
        ? field('笔记', note)
        : null,
      field('资料名', sourceTitle),
      field('位置', locationLabel),
      normalizeUnifiedSearchText(chapter) !== normalizeUnifiedSearchText(locationLabel)
        ? field('章节', chapter)
        : null,
      field('资料类型', sourceKindLabelText),
    ].filter((item): item is NormalizedField => Boolean(item));
    if (!primaryNormalized && secondary.length === 0) continue;
    const displaySource = cleanDisplay(sourceTitle) || '未命名资料';
    const displayLocation = cleanDisplay(locationLabel);
    candidates.push({
      kind: 'excerpt',
      id: excerpt.id,
      projectId: project.id,
      projectTitle: cleanDisplay(project.title) || '未命名项目',
      kindLabel: `摘录 · ${excerpt.kind === 'note' ? '笔记' : '高亮'}`,
      primaryLabel: normalizeUnifiedSearchText(quote) ? '引文' : '笔记',
      primaryText,
      primaryDisplay: cleanDisplay(primaryText) || '未命名摘录',
      secondary,
      context: [field('项目名', project.title)].filter((item): item is NormalizedField => Boolean(item)),
      displayContext: [`《${displaySource}》`, ...(displayLocation ? [displayLocation] : [])],
      updatedAt: timeOf(excerpt.updatedAt),
      target: 'excerpts',
      arrival: { kind: 'excerpt', id: excerpt.id },
    });
  }
  return candidates;
}

function evaluateCandidate(
  candidate: Candidate,
  tokens: readonly string[],
  normalizedQuery: string,
): { result: UnifiedSearchResult; tier: number } | null {
  const primary = field(candidate.primaryLabel, candidate.primaryText);
  const fields = [...(primary ? [primary] : []), ...candidate.secondary];
  if (fields.length === 0) return null;
  const ownHit = (token: string) => fields.some((item) => item.normalized.includes(token));
  const contextHit = (token: string) => candidate.context.some((item) => item.normalized.includes(token));
  const ownAll = tokens.every(ownHit);
  if (!ownAll) {
    const atLeastOneOwn = tokens.some(ownHit);
    if (!atLeastOneOwn || !tokens.every((token) => ownHit(token) || contextHit(token))) return null;
  }
  const primaryNormalized = primary?.normalized ?? '';
  const primaryHits = tokens.map((token) => primaryNormalized.includes(token));
  let tier: number;
  if (ownAll && primary && primaryNormalized === normalizedQuery) tier = 0;
  else if (ownAll && primary && primaryNormalized.startsWith(normalizedQuery)) tier = 1;
  else if (ownAll && primary && primaryHits.every(Boolean)) tier = 2;
  else if (ownAll && primaryHits.some(Boolean)) tier = 3;
  else if (ownAll) tier = 4;
  else tier = 5;

  const matchedLabels: string[] = [];
  const addMatched = (label: string) => {
    if (!matchedLabels.includes(label)) matchedLabels.push(label);
  };
  if (primary && hasAnyToken(primary.normalized, tokens)) addMatched(primary.label);
  const matchedSecondary = candidate.secondary.find((item) => hasAnyToken(item.normalized, tokens));
  for (const item of candidate.secondary) if (hasAnyToken(item.normalized, tokens)) addMatched(item.label);
  const fallbackSecondary = candidate.secondary.find((item) => cleanDisplay(item.text).length > 0) ?? null;
  let snippet: UnifiedSearchSnippet | null = null;
  if (matchedSecondary) {
    snippet = {
      label: matchedSecondary.label,
      text: previewAround(matchedSecondary.text, tokens, UNIFIED_SEARCH_PREVIEW_LENGTH),
      matched: true,
    };
  } else if (fallbackSecondary) {
    snippet = {
      label: fallbackSecondary.label,
      text: previewAround(fallbackSecondary.text, [], UNIFIED_SEARCH_PREVIEW_LENGTH),
      matched: false,
    };
  }
  return {
    tier,
    result: {
      key: `${candidate.kind}:${candidate.id}`,
      kind: candidate.kind,
      kindLabel: candidate.kindLabel,
      id: candidate.id,
      projectId: candidate.projectId,
      projectTitle: candidate.projectTitle,
      title: previewAround(candidate.primaryText || candidate.primaryDisplay, tokens, UNIFIED_SEARCH_PREVIEW_LENGTH),
      matchedFields: matchedLabels,
      snippet,
      context: candidate.displayContext,
      target: { projectId: candidate.projectId, destination: candidate.target },
      ...(candidate.arrival ? { arrival: candidate.arrival } : {}),
      updatedAt: candidate.updatedAt,
    },
  };
}

function compareWithinGroup(
  left: { result: UnifiedSearchResult; tier: number },
  right: { result: UnifiedSearchResult; tier: number },
): number {
  return (
    left.tier - right.tier ||
    UNIFIED_SEARCH_KIND_ORDER.indexOf(left.result.kind) - UNIFIED_SEARCH_KIND_ORDER.indexOf(right.result.kind) ||
    (right.result.updatedAt ?? 0) - (left.result.updatedAt ?? 0) ||
    textOrder(left.result.id, right.result.id)
  );
}

/**
 * 只读快照上的同步结构化检索：无 IO、无时钟、不改输入、不返回 HTML/浮点分数。
 * 空查询立即返回零结果；查询超过上限按码点裁剪；未知范围项目回退全部并标记。
 */
export function buildUnifiedSearch(
  facts: UnifiedSearchFacts,
  input: { query: string; projectId?: string | null },
): UnifiedSearchOutcome {
  const projects = new Map<string, string>();
  for (const project of facts.projects ?? []) {
    if (project && typeof project.id === 'string' && !projects.has(project.id)) {
      projects.set(project.id, typeof project.title === 'string' ? project.title : '');
    }
  }
  const requested =
    typeof input?.projectId === 'string' && input.projectId.length > 0 ? input.projectId : null;
  const scopeFallback = requested !== null && !projects.has(requested);
  const scopeProjectId = requested !== null && !scopeFallback ? requested : null;
  const clipped = clipUnifiedSearchQuery(input?.query);
  const normalizedQuery = normalizeUnifiedSearchText(clipped);
  const tokens = normalizedQuery.split(' ').filter(Boolean);
  const countsByKind = emptyCounts();
  if (tokens.length === 0) {
    return {
      query: normalizedQuery,
      tokens,
      scopeProjectId,
      scopeFallback,
      groups: [],
      items: [],
      countsByKind,
      total: 0,
      shown: 0,
      truncated: false,
    };
  }

  const candidates = collectCandidates(facts).filter(
    (candidate) => scopeProjectId === null || candidate.projectId === scopeProjectId,
  );
  const evaluated: { result: UnifiedSearchResult; tier: number }[] = [];
  for (const candidate of candidates) {
    const match = evaluateCandidate(candidate, tokens, normalizedQuery);
    if (!match) continue;
    evaluated.push(match);
    countsByKind[match.result.kind] += 1;
  }
  const total = evaluated.length;
  const groups: UnifiedSearchGroup[] = [];
  for (const definition of UNIFIED_SEARCH_GROUPS) {
    const groupMatches = evaluated
      .filter((item) => definition.kinds.includes(item.result.kind))
      .sort(compareWithinGroup);
    if (groupMatches.length === 0) continue;
    const items = groupMatches.slice(0, UNIFIED_SEARCH_GROUP_LIMIT).map((item) => item.result);
    groups.push({
      id: definition.id,
      label: definition.label,
      count: groupMatches.length,
      items,
      hiddenCount: groupMatches.length - items.length,
    });
  }
  const items = groups.flatMap((group) => group.items);
  return {
    query: normalizedQuery,
    tokens,
    scopeProjectId,
    scopeFallback,
    groups,
    items,
    countsByKind,
    total,
    shown: items.length,
    truncated: total > items.length,
  };
}
