import {
  formatInsightDateLabel,
  formatInsightRange,
  INSIGHT_ATTENTION_MIN_REVIEWS,
  INSIGHT_ATTENTION_MIN_STRUGGLES,
  INSIGHT_RATING_DEFS,
  insightShare,
  MAX_QUIZ_ATTEMPTS,
  type InsightAttentionCard,
  type InsightDueSnapshot,
  type InsightErrorFocus,
  type InsightQuizRecord,
  type InsightQuizSummary,
  type InsightRange,
  type InsightReviewActivity,
  type LearningInsights,
} from '@zhiyu/storage';

export const INSIGHTS_ENTRY_LABEL = '学习复盘 · 本周至今';
export const INSIGHTS_ENTRY_RETRY_LABEL = '重试本周复盘';
export const INSIGHTS_LOADING_COPY = '正在整理本周复盘…';
export const INSIGHTS_ZERO_ACTIVITY_COPY = '本周至今还没有可回看的应用内记录。';
export const INSIGHTS_ERROR_FALLBACK = '无法读取学习复盘';
export const INSIGHTS_REPORT_ERROR_TITLE = '学习复盘读取失败';
export const INSIGHTS_REPORT_RETRY_LABEL = '重试读取';
export const INSIGHTS_PAGE_EYEBROW = '跨项目学习记录';
export const INSIGHTS_PAGE_TITLE = '学习复盘';
export const INSIGHTS_RESTORE_MISSING_MESSAGE = '原来的复盘条目已不在当前列表中';

export function insightEntryAccessibilityLabel(
  actionLabel: string,
  subject: string,
  limit = 28,
): string {
  const normalized = subject.replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  const clipped = chars.length > limit ? `${chars.slice(0, limit).join('')}…` : normalized;
  return clipped ? `${actionLabel}「${clipped}」` : actionLabel;
}

export const INSIGHTS_NO_PROJECTS_COPY = {
  title: '还没有可复盘的项目',
  description: '创建项目并开始应用内复习或测验后，这里会按本周至今汇总仍保留的记录。',
} as const;

export const INSIGHTS_SECTION_TITLES = {
  record: '本周记录',
  ratings: '复习评分',
  attention: '重来或困难次数较多的卡片',
  quiz: '测验记录',
  errorFocus: '本周可回看的错题',
  due: '接下来',
  basis: '统计口径与限制',
} as const;

export const INSIGHT_RATING_NOTE =
  '四档评分都是应用内自评，不是答对或答错，也不是掌握度评估。';

export const INSIGHT_ATTENTION_EMPTY_COPY = '本周至今暂未发现符合该阈值的评分记录。';

export const INSIGHT_ATTENTION_NOTE =
  `这里只列本周至今应用内评分至少 ${INSIGHT_ATTENTION_MIN_REVIEWS} 次、且重来与困难合计至少 `
  + `${INSIGHT_ATTENTION_MIN_STRUGGLES} 次的卡片；仅应用内评分会进入统计，不代表遗忘倾向或能力判断。`;

export const INSIGHT_QUIZ_ZERO_COPY = '本周至今没有仍可回看的测验作答。';

export const INSIGHT_ERROR_FOCUS_EMPTY_COPY = '本周至今仍保存的作答中没有可回看的错题。';

export const INSIGHT_DUE_DISCLAIMER =
  '以上只是按当前排程的静态快照，不是预测；评分后到期时间会重新安排。';

export type InsightsEntryState = 'loading' | 'error' | 'empty' | 'data';

export type InsightsEntryCopy = {
  state: InsightsEntryState;
  label: string;
  message: string;
  errorMessage: string;
};





export function insightsEntryCopy(
  data: LearningInsights | null,
  loading: boolean,
  error: string,
): InsightsEntryCopy {
  const label = INSIGHTS_ENTRY_LABEL;
  if (loading) {
    return { state: 'loading', label, message: INSIGHTS_LOADING_COPY, errorMessage: '' };
  }
  const reason = error.trim();
  if (reason) {
    return {
      state: 'error',
      label,
      message: '',
      errorMessage: `本周复盘读取失败：${reason}`,
    };
  }
  if (!data) {
    return { state: 'loading', label, message: INSIGHTS_LOADING_COPY, errorMessage: '' };
  }
  const hasActivity = data.review.totalReviews > 0 || data.quiz.retainedAttemptsInRange > 0;
  if (!hasActivity) {
    return { state: 'empty', label, message: INSIGHTS_ZERO_ACTIVITY_COPY, errorMessage: '' };
  }
  return {
    state: 'data',
    label,
    message:
      `本周至今已记录 ${data.review.totalReviews} 次应用内复习、`
      + `${data.quiz.retainedAttemptsInRange} 条仍保存的测验作答。`,
    errorMessage: '',
  };
}

export type InsightsRecordCopy =
  | { kind: 'no-projects'; title: string; description: string }
  | { kind: 'empty'; text: string }
  | { kind: 'activity'; text: string };


export function insightsRecordCopy(data: LearningInsights): InsightsRecordCopy {
  if (data.projectCount === 0) {
    return {
      kind: 'no-projects',
      title: INSIGHTS_NO_PROJECTS_COPY.title,
      description: INSIGHTS_NO_PROJECTS_COPY.description,
    };
  }
  const reviews = Math.max(0, data.review.totalReviews);
  const attempts = Math.max(0, data.quiz.retainedAttemptsInRange);
  const cards = Math.max(0, data.review.distinctCards);
  const activeProjects = data.review.byProject.length;
  if (reviews === 0 && attempts === 0) {
    return {
      kind: 'empty',
      text:
        `当前 ${data.projectCount} 个项目本周至今还没有可回看的应用内复习或测验记录；`
        + '下方仍保留当前排程快照。',
    };
  }
  if (reviews > 0 && attempts > 0) {
    return {
      kind: 'activity',
      text:
        `本周至今已记录 ${reviews} 次应用内复习，涉及 ${cards} 张卡片、${activeProjects} 个项目；`
        + `另有 ${attempts} 条仍保存的测验作答记录可回看。`,
    };
  }
  if (reviews > 0) {
    return {
      kind: 'activity',
      text:
        `本周至今已记录 ${reviews} 次应用内复习，涉及 ${cards} 张卡片、${activeProjects} 个项目。`,
    };
  }
  return {
    kind: 'activity',
    text:
      `本周至今还没有应用内复习评分；另有 ${attempts} 条仍保存的测验作答记录可回看。`,
  };
}

export type InsightRatingKey = (typeof INSIGHT_RATING_DEFS)[number]['key'];

export type InsightRatingRow = {
  key: InsightRatingKey;
  label: string;
  count: number;
  percent: number | null;
  text: string;
};

export function insightRatingText(label: string, count: number, total: number): string {
  const share = insightShare(count, total);
  if (share.percent === null) return `${label} ${share.numerator} 次 · 暂无占比`;
  return `${label} ${share.numerator} 次 · ${share.percent}%`;
}


export function insightRatingRows(
  review: Pick<InsightReviewActivity, 'ratings' | 'totalReviews'>,
): InsightRatingRow[] {
  return INSIGHT_RATING_DEFS.map((definition) => {
    const share = insightShare(review.ratings[definition.key], review.totalReviews);
    return {
      key: definition.key,
      label: definition.label,
      count: share.numerator,
      percent: share.percent,
      text: insightRatingText(definition.label, share.numerator, share.denominator),
    };
  });
}

export type InsightAttentionRow = {
  cardId: string;
  front: string;
  context: string;
  counts: string;
  totalReviews: number;
};

export function insightAttentionRows(
  cards: readonly InsightAttentionCard[],
): InsightAttentionRow[] {
  return cards.map((card) => ({
    cardId: card.cardId,
    front: card.front.trim() || '未命名卡片',
    context:
      `项目「${card.projectTitle}」 · 牌组「${card.deckTitle}」 · 本周评分 ${card.totalReviews} 次`,
    counts: `重来 ${card.againCount} 次 · 困难 ${card.hardCount} 次`,
    totalReviews: card.totalReviews,
  }));
}

export function insightAttentionOverflowCopy(total: number, shown: number): string {
  const hidden = Math.max(0, Math.trunc(total) - Math.trunc(shown));
  return hidden > 0 ? `另有 ${hidden} 张符合阈值的卡片未在此列出。` : '';
}

export function insightQuizSummaryText(
  quiz: Pick<
    InsightQuizSummary,
    'retainedAttemptsInRange' | 'correctAnswers' | 'answeredQuestions' | 'accuracy'
  >,
): string {
  if (quiz.retainedAttemptsInRange <= 0) return INSIGHT_QUIZ_ZERO_COPY;
  const percent = quiz.accuracy.percent;
  const accuracy =
    percent === null
      ? '暂无可计算的正确率'
      : `按题正确率 ${percent}%`;
  return (
    `本周至今仍可回看的作答：答对 ${Math.max(0, quiz.correctAnswers)} 题 / `
    + `已作答 ${Math.max(0, quiz.answeredQuestions)} 题，${accuracy}。`
  );
}

export type InsightQuizRow = {
  quizId: string;
  quizTitle: string;
  projectTitle: string;
  context: string;
  latestText: string;
  bestText: string;
  retainedText: string;
  incompleteText: string | null;
};

function attemptDateLabel(timestamp: number, nowMs: number): string {
  return formatInsightDateLabel(timestamp, nowMs) || '日期未记录';
}

export function insightQuizRows(
  quizzes: readonly InsightQuizRecord[],
  range: Pick<InsightRange, 'nowMs'>,
): InsightQuizRow[] {
  return quizzes.map((record) => {
    const latestDate = attemptDateLabel(record.latest.submittedAt, range.nowMs);
    const bestDate = attemptDateLabel(record.best.submittedAt, range.nowMs);
    const latestScore = `${record.latest.score} / ${record.latest.total}`;
    const bestScore = `${record.best.score} / ${record.best.total}`;
    const sameAttempt = record.best.attemptId === record.latest.attemptId;
    return {
      quizId: record.quizId,
      quizTitle: record.quizTitle,
      projectTitle: record.projectTitle,
      context: `项目「${record.projectTitle}」`,
      latestText:
        `最近成绩：${latestScore}（第 ${record.latest.number} 次作答，${latestDate}）`,
      bestText:
        `保留最高：${bestScore}（保留记录中，第 ${record.best.number} 次作答，${bestDate}，`
        + `${sameAttempt ? '与最近为同一次' : '可能不在本周'}）`,
      retainedText:
        `本周仍可回看 ${record.retainedAttemptsInRange} 次 · `
        + `当前共保留 ${record.retainedCount} 次作答`,
      incompleteText: record.historyIncomplete
        ? `共提交 ${record.attemptCount} 次，早期记录未保留；最多保留最近${MAX_QUIZ_ATTEMPTS}次并另保最高分。`
        : null,
    };
  });
}

export type InsightErrorFocusRow = {
  key: string;
  prompt: string;
  typeLabel: string;
  context: string;
  counts: string;
  wrongSelections: string;
  correctAnswer: string;
};

export function insightErrorFocusRows(
  items: readonly InsightErrorFocus[],
): InsightErrorFocusRow[] {
  return items.map((item) => ({
    key: item.key,
    prompt: item.prompt.trim() || '（提交快照中没有题干）',
    typeLabel: item.typeLabel,
    context: `项目「${item.projectTitle}」 · 测验「${item.quizTitle}」`,
    counts: `答错 ${item.wrongCount} 次 / 已作答 ${item.seenCount} 次`,
    wrongSelections:
      item.wrongSelections.length > 0
        ? `常误选：${item.wrongSelections.map((selection) => `${selection.label} ×${selection.count}`).join('、')}`
        : '常误选：提交中未记录可识别的误选项',
    correctAnswer: `提交时正确选项：${item.correctAnswerLabel.trim() || '未记录'}`,
  }));
}

export function insightErrorFocusOverflowCopy(total: number, shown: number): string {
  const safeTotal = Math.max(0, Math.trunc(total));
  const hidden = Math.max(0, safeTotal - Math.trunc(shown));
  return hidden > 0 ? `共 ${safeTotal} 个错题项，另有 ${hidden} 个未在此列出。` : '';
}

export type InsightDueDayRow = {
  key: string;
  label: string;
  count: number;
  text: string;
};

export type InsightsDueCopy = {
  lines: string[];
  days: InsightDueDayRow[];
  suspendedNote: string;
  disclaimer: string;
};


export function insightsDueCopy(due: InsightDueSnapshot): InsightsDueCopy {
  const lines: string[] = [];
  if (due.cardCount === 0) {
    lines.push('项目里还没有抽认卡，当前没有可统计的排程。');
  } else {
    if (due.currentDue > 0) {
      lines.push(
        `当前到期 ${due.currentDue} 张（待复习 ${due.reviewDue} 张、新卡片 ${due.newDue} 张）。`,
      );
    } else {
      lines.push('当前没有到期卡片。');
    }
    if (due.laterToday > 0) {
      lines.push(`今天稍后还有 ${due.laterToday} 张按当前排程到期。`);
    }
    if (due.upcomingTotal > 0) {
      lines.push(`从明天起的 7 个本地日历日内，按当前排程还有 ${due.upcomingTotal} 张到期。`);
    } else {
      lines.push('从明天起的 7 个本地日历日内，当前排程没有其他到期卡片。');
    }
  }
  const days = due.upcomingDays
    .filter((day) => day.count > 0)
    .map((day) => ({
      key: day.key,
      label: day.label,
      count: day.count,
      text: `${day.label} ${day.count} 张`,
    }));
  const suspendedNote =
    due.suspendedCount > 0
      ? `另有 ${due.suspendedCount} 张卡片已暂停，不计入当前与未来到期数。`
      : '';
  return {
    lines,
    days,
    suspendedNote,
    disclaimer: INSIGHT_DUE_DISCLAIMER,
  };
}


export function insightBasisNotes(range: InsightRange): string[] {
  const rangeText = formatInsightRange(range);
  const rangeSentence = rangeText
    ? `设备本地时间按自然周计算，范围为本周至今（${rangeText}）；同一日志在设备时区改变后可能归入不同周。`
    : '设备本地时间按自然周计算，范围为本周至今；同一日志在设备时区改变后可能归入不同周。';
  return [
    rangeSentence,
    '复习只统计当前仍保留数据中未标为 Anki 导入的应用内评分；次数指评分事件数，张数指去重卡片数。导入、编辑、暂停或新建卡片本身不计次数。',
    '四档评分是应用内自评，不是答对或答错，也不是掌握度评估。',
    '删除卡片或项目后，对应记录会从复盘中消失。',
    `每份测验最多保留最近${MAX_QUIZ_ATTEMPTS}次并另保最高分；错题按提交时的题目快照回看；保留记录只反映当前仍能回看的范围，是下界，不能当作完整长期趋势。`,
    '“接下来”只读取当前排程，不是预测；评分后到期时间会重新安排，暂停的卡片不计入到期数。',
  ];
}
