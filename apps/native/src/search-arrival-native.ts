/**
 * 原生「统一检索抵达条目」的纯规则：展开哪些祖先章节、目标是否仍存在、
 * 把行滚到外层 ScrollView 的哪个偏移，以及有限重试的焦点落位。
 * 这里不引用 react-native，方便在 Node 测试里直接验证。
 */
import type {
  ProjectCardsModel,
  ProjectOutlineChapter,
  ProjectQuizzesModel,
  SearchArrival,
} from '@zhiyu/storage';

/** 目标条目的稳定描述，仅用于本地状态/测试，不写入存储或路由。 */
export function searchArrivalKey(arrival: Pick<SearchArrival, 'kind' | 'id'> & {
  parentId?: string;
}): string {
  return arrival.kind === 'question'
    ? `question:${arrival.parentId ?? ''}:${arrival.id}`
    : `${arrival.kind}:${arrival.id}`;
}

type OutlineArrival = Pick<SearchArrival, 'kind' | 'id'>;

function walkChapters(
  chapters: readonly ProjectOutlineChapter[],
  visit: (chapter: ProjectOutlineChapter, parentId: string | null) => void,
  parentId: string | null = null,
) {
  for (const chapter of chapters) {
    visit(chapter, chapter.parentId ?? parentId);
    walkChapters(chapter.children, visit, chapter.id);
  }
}

/**
 * 目录抵达时要展开的章节 id（不含目标章节本身）：
 * - 章节：只展开它的全部祖先，让章节标题真实出现；
 * - 任务点：展开所属章节及其全部祖先，任务行才会被渲染。
 */
export function outlineArrivalExpansion(
  chapters: readonly ProjectOutlineChapter[],
  arrival: OutlineArrival,
): string[] {
  if (arrival.kind !== 'chapter' && arrival.kind !== 'task') return [];
  const parents = new Map<string, string | null>();
  const chaptersById = new Map<string, ProjectOutlineChapter>();
  walkChapters(chapters, (chapter, parentId) => {
    parents.set(chapter.id, parentId);
    chaptersById.set(chapter.id, chapter);
  });
  const ancestors = (id: string): string[] => {
    const result: string[] = [];
    let parent = parents.get(id) ?? null;
    while (parent) {
      result.push(parent);
      parent = parents.get(parent) ?? null;
    }
    return result;
  };
  if (arrival.kind === 'chapter') {
    if (!chaptersById.has(arrival.id)) return [];
    return ancestors(arrival.id);
  }
  for (const chapter of chaptersById.values()) {
    if (chapter.tasks.some((task) => task.id === arrival.id)) {
      return [chapter.id, ...ancestors(chapter.id)];
    }
  }
  return [];
}

export function outlineArrivalExists(
  chapters: readonly ProjectOutlineChapter[],
  arrival: OutlineArrival,
): boolean {
  let found = false;
  walkChapters(chapters, (chapter) => {
    if (arrival.kind === 'chapter' && chapter.id === arrival.id) found = true;
    if (
      arrival.kind === 'task' &&
      chapter.tasks.some((task) => task.id === arrival.id)
    ) {
      found = true;
    }
  });
  return found;
}

export function cardsArrivalExists(
  model: Pick<ProjectCardsModel, 'decks'>,
  arrival: Pick<SearchArrival, 'kind' | 'id'>,
): boolean {
  if (arrival.kind === 'deck') {
    return model.decks.some((deck) => deck.id === arrival.id);
  }
  if (arrival.kind === 'card') {
    return model.decks.some((deck) =>
      deck.cards.some((card) => card.id === arrival.id),
    );
  }
  return false;
}

export type QuizArrivalTarget = { quizId: string; questionId: string | null };

/**
 * 题目抵达必须落到它的所属测验面板：parentId 指向真实 quiz，题目本身也在其中。
 * 测验抵达只高亮/聚焦测验标题，不展开题目管理区，更不自动进入作答。
 */
export function quizzesArrivalTarget(
  model: Pick<ProjectQuizzesModel, 'quizzes'>,
  arrival: SearchArrival,
): QuizArrivalTarget | null {
  if (arrival.kind === 'quiz') {
    return model.quizzes.some((view) => view.id === arrival.id)
      ? { quizId: arrival.id, questionId: null }
      : null;
  }
  if (arrival.kind === 'question') {
    const view = model.quizzes.find((item) => item.id === arrival.parentId);
    if (!view) return null;
    return view.quiz.questions.some((question) => question.id === arrival.id)
      ? { quizId: view.id, questionId: arrival.id }
      : null;
  }
  return null;
}

export function sourceArrivalExists(
  sources: readonly { id: string }[],
  arrival: Pick<SearchArrival, 'kind' | 'id'>,
): boolean {
  return (
    arrival.kind === 'source' && sources.some((source) => source.id === arrival.id)
  );
}

export function excerptArrivalExists(
  items: readonly { id: string }[],
  arrival: Pick<SearchArrival, 'kind' | 'id'>,
): boolean {
  return (
    arrival.kind === 'excerpt' && items.some((item) => item.id === arrival.id)
  );
}

/** 静态高亮：只用共享令牌的强调底与描边，不随动效开关改变，也不播放动画。 */
export function searchArrivalHighlight(colors: {
  accent: string;
  accentSoft: string;
}): { backgroundColor: string; borderColor: string; borderWidth: 1 } {
  return {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderWidth: 1,
  };
}

/**
 * 目标行相对滚动内容顶部的 y，换算为外层 ScrollView 的 scrollTo 偏移：
 * 已经在可视区（留出上下呼吸空间）就不动；否则把行放到视口约三分之一处。
 */
export function arrivalScrollTarget(input: {
  rowTop: number;
  rowHeight: number;
  viewportHeight: number;
  currentOffset: number;
}): number {
  const viewportHeight = Number.isFinite(input.viewportHeight)
    ? Math.max(1, input.viewportHeight)
    : 1;
  const currentOffset = Number.isFinite(input.currentOffset)
    ? Math.max(0, input.currentOffset)
    : 0;
  const rowTop = Number.isFinite(input.rowTop) ? Math.max(0, input.rowTop) : 0;
  const rowHeight = Number.isFinite(input.rowHeight)
    ? Math.max(0, input.rowHeight)
    : 0;
  const padding = Math.min(96, Math.max(24, Math.round(viewportHeight * 0.15)));
  if (
    rowTop >= currentOffset + padding &&
    rowTop + rowHeight <= currentOffset + viewportHeight - padding
  ) {
    return Math.round(currentOffset);
  }
  const placed = rowTop - Math.round(viewportHeight * 0.3);
  return Math.max(0, Math.round(placed));
}

export type ArrivalFocusScheduler = (run: () => void) => () => void;

const defaultArrivalScheduler: ArrivalFocusScheduler = (run) => {
  const timer = setTimeout(run, 0);
  return () => clearTimeout(timer);
};

export const SEARCH_ARRIVAL_FOCUS_RETRIES = 5;

/**
 * 数据就绪后把无障碍焦点移到真实目标行：下一帧才尝试，失败有限重试，
 * 全部失败才报告 found=false（宿主落到页面标题并播报缺失）。返回取消函数。
 */
export function scheduleSearchArrivalFocus(
  attempt: () => boolean,
  settle: (found: boolean) => void,
  options: {
    retries?: number;
    scheduler?: ArrivalFocusScheduler;
  } = {},
): () => void {
  const retries = Math.max(0, options.retries ?? SEARCH_ARRIVAL_FOCUS_RETRIES);
  const scheduler = options.scheduler ?? defaultArrivalScheduler;
  let cancelled = false;
  let cancelPending: (() => void) | null = null;
  let remaining = retries;
  const step = () => {
    cancelPending = null;
    if (cancelled) return;
    if (attempt()) {
      settle(true);
      return;
    }
    if (remaining <= 0) {
      settle(false);
      return;
    }
    remaining -= 1;
    cancelPending = scheduler(step);
  };
  cancelPending = scheduler(step);
  return () => {
    cancelled = true;
    cancelPending?.();
    cancelPending = null;
  };
}
