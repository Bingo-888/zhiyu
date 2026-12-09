import { projectProgress } from './project-progress.js';

function filterByProject(list, projectId) {
  return Array.isArray(list) ? list.filter(item => item?.projectId === projectId) : [];
}

function timestampOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function formatActivityTime(timestamp, now = Date.now()) {
  const ts = Number(timestamp) || 0;
  if (ts <= 0) return '刚刚';
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前';
  const days = Math.floor(diff / 86_400_000);
  if (days === 1) return '昨天';
  if (days < 7) return days + ' 天前';
  const date = new Date(ts);
  const currentYear = new Date(now).getFullYear();
  if (date.getFullYear() === currentYear) {
    return (date.getMonth() + 1) + '月' + date.getDate() + '日';
  }
  return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日';
}

export function formatTaskProgress(summary) {
  return summary?.totalTasks
    ? '已完成 ' + summary.completedTasks + ' / ' + summary.totalTasks + ' 个任务点'
    : '暂无任务点';
}

export function projectSummary(project, state = {}, now = Date.now()) {
  const projectId = project?.id;
  const chapters = filterByProject(state.chapters, projectId);
  const taskPoints = filterByProject(state.taskPoints, projectId);
  const sources = filterByProject(state.sources, projectId);
  const decks = filterByProject(state.decks, projectId);
  const cards = filterByProject(state.cards, projectId);
  const quizzes = filterByProject(state.quizzes, projectId);

  const progress = projectProgress(state, projectId);
  const totalTasks = progress.total;
  const completedTasks = progress.completed;
  const percent = progress.percent;

  let lastActivityAt = Math.max(timestampOf(project?.updatedAt), timestampOf(project?.createdAt));
  for (const list of [chapters, taskPoints, sources, decks, cards, quizzes]) {
    for (const item of list) {
      lastActivityAt = Math.max(
        lastActivityAt,
        timestampOf(item?.updatedAt),
        timestampOf(item?.completedAt),
        timestampOf(item?.submittedAt),
        timestampOf(item?.createdAt),
        timestampOf(item?.schedule?.last_review),
      );
    }
  }

  return {
    totalTasks,
    completedTasks,
    percent,
    chapterCount: chapters.length,
    sourceCount: sources.length,
    deckCount: decks.length,
    cardCount: cards.length,
    quizCount: quizzes.length,
    lastActivityAt,
    lastActivityLabel: formatActivityTime(lastActivityAt, now),
  };
}

export function sortProjects(projects, state = {}, now = Date.now()) {
  return [...(Array.isArray(projects) ? projects : [])].sort((a, b) => {
    const sa = projectSummary(a, state, now);
    const sb = projectSummary(b, state, now);
    if (sb.lastActivityAt !== sa.lastActivityAt) return sb.lastActivityAt - sa.lastActivityAt;
    if ((Number(b.createdAt) || 0) !== (Number(a.createdAt) || 0)) {
      return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
    }
    return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN');
  });
}
