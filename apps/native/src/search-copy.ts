import {
  searchArrivalActionLabel,
  UNIFIED_SEARCH_QUERY_RULE,
  type UnifiedSearchDestination,
  type UnifiedSearchOutcome,
  type UnifiedSearchResult,
} from '@zhiyu/storage';

export const SEARCH_PAGE_EYEBROW = '跨项目找回';
export const SEARCH_PAGE_TITLE = '查找学习内容';
export const SEARCH_PAGE_DESCRIPTION =
  '在当前设备已保存的项目、目录、卡片、测验、资料与摘录中查找。';
export const SEARCH_FIELD_SCOPE_NOTE =
  '只查找已保存的标题与文本字段；不搜索资料正文、字幕、AI 对话或作答记录。';

export const SEARCH_INPUT_LABEL = '搜索学习内容';
export const SEARCH_INPUT_PLACEHOLDER = '输入标题、题干、牌组名、标签或摘录';
export const SEARCH_INPUT_HINT = UNIFIED_SEARCH_QUERY_RULE;
export const SEARCH_BACK_LABEL = '返回项目';
export const SEARCH_CLEAR_LABEL = '清空搜索词';
export const SEARCH_SCOPE_LABEL = '查找范围';
export const SEARCH_ALL_PROJECTS_LABEL = '全部项目';

export const SEARCH_LOADING_LABEL = '正在读取本地学习内容…';
export const SEARCH_ERROR_TITLE = '无法读取学习内容';
export const SEARCH_RETRY_LABEL = '重试读取';
export const SEARCH_NO_PROJECTS_TITLE = '还没有可查找的内容';
export const SEARCH_NO_PROJECTS_DESCRIPTION =
  '先创建项目并添加目录、卡片、测验、资料或摘录，再回来查找。';
export const SEARCH_EMPTY_QUERY_TITLE = '输入关键词开始查找';
export const SEARCH_EMPTY_QUERY_DESCRIPTION =
  '可查找项目、章节与任务点、牌组与卡片、测验与题目、资料，以及摘录；选择项目可缩小范围。';
export const SEARCH_NO_RESULTS_TITLE = '没有找到相关结果';
export const SEARCH_NO_RESULTS_ALL_DESCRIPTION =
  '可以清空关键词、缩短关键词或换一种说法；只查找已保存的标题与文本字段。';
export const SEARCH_NO_RESULTS_SCOPED_DESCRIPTION =
  '当前只在所选项目中查找；可以清空关键词、换一种说法，或改为在全部项目中查找。';
export const SEARCH_SWITCH_ALL_LABEL = '改为在全部项目中查找';
export const SEARCH_SCOPE_FALLBACK_MESSAGE =
  '原来选择的项目已不存在，已在全部项目中查找。';
/** 回到搜索后原结果已不再出现：查询保留，焦点落到搜索标题。 */
export const SEARCH_RESTORE_MISSING_MESSAGE =
  '原来的搜索结果已不在当前列表中，已回到搜索页。可以修改关键词后再试。';

/** 只用于读屏结果数量播报；输入与内存过滤本身即时执行，不经过此延迟。 */
export const SEARCH_ANNOUNCEMENT_DELAY_MS = 350;

export function searchSummaryText(
  outcome: Pick<UnifiedSearchOutcome, 'total' | 'shown' | 'truncated'>,
): string {
  if (outcome.total <= 0) return '';
  return outcome.truncated
    ? `找到 ${outcome.total} 条结果，显示前 ${outcome.shown} 条`
    : `找到 ${outcome.total} 条结果`;
}

export function searchResultAnnouncement(
  outcome: Pick<UnifiedSearchOutcome, 'query' | 'total' | 'shown' | 'truncated'>,
): string {
  if (!outcome.query) return '';
  if (outcome.total <= 0) return SEARCH_NO_RESULTS_TITLE;
  return searchSummaryText(outcome);
}

export function searchGroupCountLabel(count: number): string {
  return `${count} 条`;
}

export function searchGroupHiddenCopy(hiddenCount: number): string {
  return hiddenCount > 0
    ? `本组另有 ${hiddenCount} 条未显示；补充关键词可缩小范围。`
    : '';
}

export function searchScopeChipText(label: string, selected: boolean): string {
  return `${selected ? '✓ ' : '○ '}${label}`;
}

export function searchNoResultsDescription(scoped: boolean): string {
  return scoped
    ? SEARCH_NO_RESULTS_SCOPED_DESCRIPTION
    : SEARCH_NO_RESULTS_ALL_DESCRIPTION;
}

export function searchResultContext(
  result: Pick<UnifiedSearchResult, 'kind' | 'projectTitle' | 'context'>,
): string {
  if (result.kind === 'project') return '';
  return [`项目「${result.projectTitle}」`, ...result.context].join(' · ');
}

export function searchSnippetText(snippet: UnifiedSearchResult['snippet']): string {
  if (!snippet) return '';
  return snippet.matched ? `命中「${snippet.label}」：${snippet.text}` : `${snippet.label}：${snippet.text}`;
}

const OPEN_ACTION_LABELS: Record<UnifiedSearchDestination, string> = {
  home: '打开项目',
  outline: '打开目录',
  cards: '打开卡片页',
  quizzes: '打开测验列表',
  sources: '打开资料页',
  excerpts: '打开摘录本',
};

const LANDING_ANNOUNCEMENTS: Record<UnifiedSearchDestination, string> = {
  home: '已打开项目',
  outline: '已打开目录',
  cards: '已打开卡片页',
  quizzes: '已打开测验列表',
  sources: '已打开资料页',
  excerpts: '已打开摘录本',
};

/** 项目结果仍打开项目；其余结果只承诺定位到该条目（共享抵达协议的动作文案）。 */
export function searchOpenActionLabel(
  result: Pick<UnifiedSearchResult, 'kind' | 'target' | 'arrival'>,
): string {
  if (result.arrival) return searchArrivalActionLabel(result.arrival);
  return OPEN_ACTION_LABELS[result.target.destination] ?? '打开项目';
}

/** 可见按钮文案是条目级动作；读屏按控件浏览时补充所属项目与结果标题。 */
export function searchOpenActionAccessibilityLabel(
  result: Pick<
    UnifiedSearchResult,
    'kind' | 'projectTitle' | 'title' | 'target' | 'arrival'
  >,
): string {
  const action = searchOpenActionLabel(result);
  return result.kind === 'project'
    ? `${action}：${result.title}`
    : `${action}：项目「${result.projectTitle}」的结果「${result.title}」`;
}

export function searchLandingAnnouncement(destination: UnifiedSearchDestination): string {
  return LANDING_ANNOUNCEMENTS[destination] ?? '已打开项目';
}
