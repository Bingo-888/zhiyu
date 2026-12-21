import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  formatInsightDateLabel,
  formatInsightRange,
  INSIGHT_ATTENTION_MIN_REVIEWS,
  INSIGHT_ATTENTION_MIN_STRUGGLES,
  INSIGHT_RATING_DEFS,
  insightShare,
  MAX_QUIZ_ATTEMPTS,
  resolveInsightRange,
  type InsightAttentionCard,
  type InsightDueSnapshot,
  type InsightErrorFocus,
  type InsightQuizRecord,
  type InsightQuizSummary,
  type InsightReviewActivity,
  type LearningInsights,
} from '@zhiyu/storage';
import {
  INSIGHT_ATTENTION_EMPTY_COPY,
  INSIGHT_ATTENTION_NOTE,
  INSIGHT_DUE_DISCLAIMER,
  INSIGHT_ERROR_FOCUS_EMPTY_COPY,
  INSIGHT_QUIZ_ZERO_COPY,
  INSIGHT_RATING_NOTE,
  INSIGHTS_ENTRY_LABEL,
  INSIGHTS_ENTRY_RETRY_LABEL,
  INSIGHTS_ERROR_FALLBACK,
  INSIGHTS_LOADING_COPY,
  INSIGHTS_NO_PROJECTS_COPY,
  INSIGHTS_REPORT_ERROR_TITLE,
  INSIGHTS_REPORT_RETRY_LABEL,
  INSIGHTS_SECTION_TITLES,
  INSIGHTS_ZERO_ACTIVITY_COPY,
  insightAttentionOverflowCopy,
  insightAttentionRows,
  insightBasisNotes,
  insightErrorFocusOverflowCopy,
  insightErrorFocusRows,
  insightQuizRows,
  insightQuizSummaryText,
  insightRatingRows,
  insightRatingText,
  insightsDueCopy,
  insightsEntryCopy,
  insightsRecordCopy,
} from '../src/insights-copy.ts';

const readSource = (name: string) =>
  readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const appSource = readSource('app.tsx');
const insightsUi = readSource('insights.tsx');
const projectsSource = readSource('projects-section.tsx');
const copySource = readSource('insights-copy.ts');

const nowMs = new Date(2026, 11, 18, 18, 25, 0).getTime();
const range = resolveInsightRange(nowMs);
const day = (date: number, hour: number) => new Date(2026, 11, date, hour, 0, 0).getTime();

const BANNED_TREND =
  /本周平均|本周最高|本周共提交|较上次提高|周均|周最高|学习时长|连续打卡|易忘|薄弱|掌握度(?:指标|评分|分数|率)/;

function attentionCard(overrides: Partial<InsightAttentionCard> = {}): InsightAttentionCard {
  return {
    cardId: 'card-1',
    front: '什么条件下实对称矩阵一定可以对角化？',
    projectId: 'p-a',
    projectTitle: '线性代数',
    deckId: 'd-a',
    deckTitle: '特征值',
    totalReviews: 4,
    againCount: 2,
    hardCount: 1,
    lastStruggleAt: day(18, 10),
    ...overrides,
  };
}

const richReview: InsightReviewActivity = {
  totalReviews: 6,
  distinctCards: 3,
  ratings: { again: 2, hard: 1, good: 2, easy: 1 },
  byProject: [
    {
      projectId: 'p-a',
      projectTitle: '线性代数',
      totalReviews: 4,
      distinctCards: 2,
      ratings: { again: 2, hard: 1, good: 1, easy: 0 },
    },
  ],
  attentionCards: [
    attentionCard(),
    attentionCard({
      cardId: 'card-2',
      front: '解释句子中虚拟语气的时态回退。',
      projectId: 'p-b',
      projectTitle: '英语精读',
      deckId: 'd-b',
      deckTitle: '长难句',
      totalReviews: 3,
      againCount: 0,
      hardCount: 2,
    }),
  ],
  attentionTotal: 7,
};

const richDue: InsightDueSnapshot = {
  cardCount: 12,
  suspendedCount: 2,
  neverReviewedInAppCount: 3,
  currentDue: 4,
  reviewDue: 3,
  newDue: 1,
  laterToday: 2,
  upcomingDays: [
    {
      key: '2026-12-19',
      label: '12月19日（周六）',
      isTomorrow: true,
      startMs: day(19, 0),
      endExclusiveMs: day(20, 0),
      count: 3,
    },
    {
      key: '2026-12-20',
      label: '12月20日（周日）',
      isTomorrow: false,
      startMs: day(20, 0),
      endExclusiveMs: day(21, 0),
      count: 0,
    },
    {
      key: '2026-12-21',
      label: '12月21日（周一）',
      isTomorrow: false,
      startMs: day(21, 0),
      endExclusiveMs: day(22, 0),
      count: 5,
    },
  ],
  upcomingTotal: 8,
};

const richQuizzes: InsightQuizRecord[] = [
  {
    quizId: 'quiz-a',
    projectId: 'p-a',
    projectTitle: '线性代数',
    quizTitle: '特征值与特征向量',
    attemptCount: 24,
    retainedCount: 20,
    historyIncomplete: true,
    latest: {
      attemptId: 'att-24',
      number: 24,
      submittedAt: day(18, 9),
      score: 8,
      total: 10,
      percent: 80,
    },
    best: {
      attemptId: 'att-21',
      number: 21,
      submittedAt: day(16, 9),
      score: 10,
      total: 10,
      percent: 100,
    },
    retainedAttemptsInRange: 2,
  },
  {
    quizId: 'quiz-b',
    projectId: 'p-b',
    projectTitle: '英语精读',
    quizTitle: '长难句小测',
    attemptCount: 3,
    retainedCount: 3,
    historyIncomplete: false,
    latest: {
      attemptId: 'att-3',
      number: 3,
      submittedAt: day(17, 9),
      score: 5,
      total: 6,
      percent: 83,
    },
    best: {
      attemptId: 'att-3',
      number: 3,
      submittedAt: day(17, 9),
      score: 5,
      total: 6,
      percent: 83,
    },
    retainedAttemptsInRange: 1,
  },
];

const richErrorFocus: InsightErrorFocus[] = [
  {
    key: 'err-a',
    projectId: 'p-a',
    projectTitle: '线性代数',
    quizId: 'quiz-a',
    quizTitle: '特征值与特征向量',
    questionId: 'q-1',
    prompt: '下列矩阵中，哪些一定可以对角化？',
    type: 'multiple',
    typeLabel: '多选',
    wrongCount: 2,
    seenCount: 3,
    lastWrongAt: day(18, 9),
    wrongSelections: [
      { label: 'B. 所有方阵', count: 2 },
      { label: 'C. 只有零矩阵', count: 1 },
    ],
    correctAnswerLabel: 'A. 实对称矩阵、D. 有 n 个线性无关特征向量',
  },
  {
    key: 'err-b',
    projectId: 'p-b',
    projectTitle: '英语精读',
    quizId: 'quiz-b',
    quizTitle: '长难句小测',
    questionId: 'q-2',
    prompt: '主句谓语是否使用了过去完成时？',
    type: 'boolean',
    typeLabel: '判断',
    wrongCount: 1,
    seenCount: 2,
    lastWrongAt: day(17, 9),
    wrongSelections: [],
    correctAnswerLabel: '正确',
  },
];

const richQuiz: InsightQuizSummary = {
  retainedAttemptsInRange: 3,
  quizCount: 2,
  correctAnswers: 7,
  answeredQuestions: 10,
  accuracy: insightShare(7, 10),
  historyTruncated: true,
  quizzes: richQuizzes,
  errorFocus: richErrorFocus,
  errorFocusTotal: 9,
};

const richInsights: LearningInsights = {
  range,
  projectCount: 3,
  hasAnyActivity: true,
  review: richReview,
  due: richDue,
  quiz: richQuiz,
};

const emptyReview: InsightReviewActivity = {
  totalReviews: 0,
  distinctCards: 0,
  ratings: { again: 0, hard: 0, good: 0, easy: 0 },
  byProject: [],
  attentionCards: [],
  attentionTotal: 0,
};

const emptyDue: InsightDueSnapshot = {
  cardCount: 0,
  suspendedCount: 0,
  neverReviewedInAppCount: 0,
  currentDue: 0,
  reviewDue: 0,
  newDue: 0,
  laterToday: 0,
  upcomingDays: [],
  upcomingTotal: 0,
};

const emptyQuiz: InsightQuizSummary = {
  retainedAttemptsInRange: 0,
  quizCount: 0,
  correctAnswers: 0,
  answeredQuestions: 0,
  accuracy: { numerator: 0, denominator: 0, percent: null },
  historyTruncated: false,
  quizzes: [],
  errorFocus: [],
  errorFocusTotal: 0,
};

const noActivity: LearningInsights = {
  range,
  projectCount: 2,
  hasAnyActivity: false,
  review: emptyReview,
  due: emptyDue,
  quiz: emptyQuiz,
};

test('入口四态文案：加载不带旧数字、失败只给具名原因、空态与真实摘要分明', () => {
  assert.equal(INSIGHTS_ENTRY_LABEL, '学习复盘 · 本周至今');
  assert.equal(INSIGHTS_ENTRY_RETRY_LABEL, '重试本周复盘');
  assert.equal(INSIGHTS_LOADING_COPY, '正在整理本周复盘…');
  assert.equal(INSIGHTS_REPORT_RETRY_LABEL, '重试读取');
  assert.equal(INSIGHTS_ERROR_FALLBACK, '无法读取学习复盘');

  const loading = insightsEntryCopy(richInsights, true, '旧错误');
  assert.deepEqual(loading, {
    state: 'loading',
    label: '学习复盘 · 本周至今',
    message: '正在整理本周复盘…',
    errorMessage: '',
  });
  assert.doesNotMatch(loading.message, /\d/);

  const failure = insightsEntryCopy(null, false, '  本地数据库暂时不可读  ');
  assert.deepEqual(failure, {
    state: 'error',
    label: '学习复盘 · 本周至今',
    message: '',
    errorMessage: '本周复盘读取失败：本地数据库暂时不可读',
  });
  assert.equal(insightsEntryCopy(null, false, '').state, 'loading');

  const empty = insightsEntryCopy(noActivity, false, '');
  assert.deepEqual(empty, {
    state: 'empty',
    label: '学习复盘 · 本周至今',
    message: '本周至今还没有可回看的应用内记录。',
    errorMessage: '',
  });
  assert.equal(INSIGHTS_ZERO_ACTIVITY_COPY, empty.message);

  const data = insightsEntryCopy(richInsights, false, '');
  assert.deepEqual(data, {
    state: 'data',
    label: '学习复盘 · 本周至今',
    message: '本周至今已记录 6 次应用内复习、3 条仍保存的测验作答。',
    errorMessage: '',
  });
  assert.doesNotMatch(data.message, /掌握度|排程|最高|平均/);
});

test('本周记录叙事区分无项目、零活动、仅复习、仅测验与两者都有，不堆零值', () => {
  assert.deepEqual(insightsRecordCopy({ ...richInsights, projectCount: 0 }), {
    kind: 'no-projects',
    title: INSIGHTS_NO_PROJECTS_COPY.title,
    description: INSIGHTS_NO_PROJECTS_COPY.description,
  });
  const noProjects = insightsRecordCopy({ ...richInsights, projectCount: 0 });
  assert.equal(noProjects.kind, 'no-projects');
  assert.match(noProjects.description, /仍保留的记录/);

  const empty = insightsRecordCopy(noActivity);
  assert.equal(empty.kind, 'empty');
  if (empty.kind === 'empty') {
    assert.match(empty.text, /当前 2 个项目本周至今还没有可回看的应用内复习或测验记录/);
    assert.match(empty.text, /下方仍保留当前排程快照/);
    assert.doesNotMatch(empty.text, /0 次|0 条|0 张/);
  }

  const reviewsOnly = insightsRecordCopy({
    ...richInsights,
    hasAnyActivity: true,
    quiz: emptyQuiz,
  });
  assert.deepEqual(reviewsOnly, {
    kind: 'activity',
    text: '本周至今已记录 6 次应用内复习，涉及 3 张卡片、1 个项目。',
  });

  const quizOnly = insightsRecordCopy({
    ...richInsights,
    hasAnyActivity: true,
    review: emptyReview,
  });
  assert.deepEqual(quizOnly, {
    kind: 'activity',
    text: '本周至今还没有应用内复习评分；另有 3 条仍保存的测验作答记录可回看。',
  });

  const both = insightsRecordCopy(richInsights);
  assert.deepEqual(both, {
    kind: 'activity',
    text: '本周至今已记录 6 次应用内复习，涉及 3 张卡片、1 个项目；另有 3 条仍保存的测验作答记录可回看。',
  });
  for (const copy of [noProjects.description, empty.kind === 'empty' ? empty.text : '', reviewsOnly.text, quizOnly.text, both.text]) {
    assert.doesNotMatch(copy, BANNED_TREND);
  }
});

test('复习评分四行严格按共享定义排序，空分母不伪装成 0%', () => {
  assert.deepEqual(
    INSIGHT_RATING_DEFS.map((definition) => definition.label),
    ['重来', '困难', '良好', '简单'],
  );
  assert.deepEqual(
    INSIGHT_RATING_DEFS.map((definition) => definition.key),
    ['again', 'hard', 'good', 'easy'],
  );
  const rows = insightRatingRows(richReview);
  assert.deepEqual(
    rows.map((row) => row.text),
    [
      '重来 2 次 · 33%',
      '困难 1 次 · 17%',
      '良好 2 次 · 33%',
      '简单 1 次 · 17%',
    ],
  );
  assert.deepEqual(
    rows.map((row) => row.percent),
    [33, 17, 33, 17],
  );

  assert.deepEqual(insightShare(0, 0), { numerator: 0, denominator: 0, percent: null });
  assert.equal(insightShare(4, 0).percent, null);
  const zeroRows = insightRatingRows({ ratings: emptyReview.ratings, totalReviews: 0 });
  assert.equal(zeroRows.every((row) => row.percent === null), true);
  assert.equal(zeroRows.every((row) => !row.text.includes('%')), true);
  assert.match(insightRatingText('重来', 0, 0), /暂无占比/);
  assert.doesNotMatch(insightRatingText('重来', 0, 0), /%/);

  assert.match(INSIGHT_RATING_NOTE, /应用内自评/);
  assert.match(INSIGHT_RATING_NOTE, /不是答对或答错/);
  assert.match(INSIGHT_RATING_NOTE, /不是掌握度评估/);
  assert.doesNotMatch(INSIGHT_RATING_NOTE, BANNED_TREND);
});

test('困难线索保留真实次数、阈值口径、空态与超限补充', () => {
  assert.equal(INSIGHT_ATTENTION_MIN_REVIEWS, 3);
  assert.equal(INSIGHT_ATTENTION_MIN_STRUGGLES, 2);
  const rows = insightAttentionRows(richReview.attentionCards);
  assert.deepEqual(rows[0], {
    cardId: 'card-1',
    front: '什么条件下实对称矩阵一定可以对角化？',
    context: '项目「线性代数」 · 牌组「特征值」 · 本周评分 4 次',
    counts: '重来 2 次 · 困难 1 次',
    totalReviews: 4,
  });
  assert.deepEqual(rows[1], {
    cardId: 'card-2',
    front: '解释句子中虚拟语气的时态回退。',
    context: '项目「英语精读」 · 牌组「长难句」 · 本周评分 3 次',
    counts: '重来 0 次 · 困难 2 次',
    totalReviews: 3,
  });
  assert.equal(rows.length, 2, '保持共享模型给出的候选顺序');
  assert.match(INSIGHT_ATTENTION_EMPTY_COPY, /暂未发现符合该阈值/);
  assert.match(INSIGHT_ATTENTION_NOTE, /至少 3 次/);
  assert.match(INSIGHT_ATTENTION_NOTE, /至少 2 次/);
  assert.match(INSIGHT_ATTENTION_NOTE, /仅应用内评分/);
  assert.match(INSIGHT_ATTENTION_NOTE, /不代表遗忘倾向或能力判断/);
  assert.equal(insightAttentionOverflowCopy(7, 2), '另有 5 张符合阈值的卡片未在此列出。');
  assert.equal(insightAttentionOverflowCopy(2, 2), '');
  assert.doesNotMatch(INSIGHT_ATTENTION_NOTE, BANNED_TREND);
  assert.doesNotMatch(rows.map((row) => `${row.context}${row.counts}`).join(''), BANNED_TREND);
});

test('测验摘要与逐项记录区分本周可回看、当前保留与全量累计', () => {
  assert.equal(MAX_QUIZ_ATTEMPTS, 20);
  assert.equal(insightQuizSummaryText(emptyQuiz), INSIGHT_QUIZ_ZERO_COPY);
  assert.equal(INSIGHT_QUIZ_ZERO_COPY, '本周至今没有仍可回看的测验作答。');
  assert.equal(
    insightQuizSummaryText(richQuiz),
    '本周至今仍可回看的作答：答对 7 题 / 已作答 10 题，按题正确率 70%。',
  );
  const noSample = insightQuizSummaryText({
    retainedAttemptsInRange: 1,
    correctAnswers: 0,
    answeredQuestions: 0,
    accuracy: { numerator: 0, denominator: 0, percent: null },
  });
  assert.equal(
    noSample,
    '本周至今仍可回看的作答：答对 0 题 / 已作答 0 题，暂无可计算的正确率。',
  );
  assert.doesNotMatch(noSample, /%/);

  assert.equal(formatInsightDateLabel(day(18, 9), range.nowMs), '12月18日');
  const rows = insightQuizRows(richQuizzes, range);
  assert.deepEqual(rows.map((row) => row.quizId), ['quiz-a', 'quiz-b']);
  assert.equal(rows[0].quizTitle, '特征值与特征向量');
  assert.equal(rows[0].projectTitle, '线性代数');
  assert.equal(rows[0].context, '项目「线性代数」');
  assert.equal(rows[0].latestText, '最近成绩：8 / 10（第 24 次作答，12月18日）');
  assert.equal(
    rows[0].bestText,
    '保留最高：10 / 10（保留记录中，第 21 次作答，12月16日，可能不在本周）',
  );
  assert.equal(rows[0].retainedText, '本周仍可回看 2 次 · 当前共保留 20 次作答');
  assert.equal(
    rows[0].incompleteText,
    '共提交 24 次，早期记录未保留；最多保留最近20次并另保最高分。',
  );

  assert.equal(rows[1].latestText, '最近成绩：5 / 6（第 3 次作答，12月17日）');
  assert.equal(
    rows[1].bestText,
    '保留最高：5 / 6（保留记录中，第 3 次作答，12月17日，与最近为同一次）',
  );
  assert.equal(rows[1].retainedText, '本周仍可回看 1 次 · 当前共保留 3 次作答');
  assert.equal(rows[1].incompleteText, null, '未裁剪时不显示累计保留声明');
  assert.doesNotMatch(rows.map((row) => `${row.latestText}${row.bestText}${row.retainedText}${row.incompleteText ?? ''}`).join(''), BANNED_TREND);
});

test('本周可回看的错题保留快照题干、题型、误选次数与正确选项，空态和超限清楚', () => {
  const rows = insightErrorFocusRows(richErrorFocus);
  assert.deepEqual(rows.map((row) => row.key), ['err-a', 'err-b']);
  assert.deepEqual(rows[0], {
    key: 'err-a',
    prompt: '下列矩阵中，哪些一定可以对角化？',
    typeLabel: '多选',
    context: '项目「线性代数」 · 测验「特征值与特征向量」',
    counts: '答错 2 次 / 已作答 3 次',
    wrongSelections: '常误选：B. 所有方阵 ×2、C. 只有零矩阵 ×1',
    correctAnswer: '提交时正确选项：A. 实对称矩阵、D. 有 n 个线性无关特征向量',
  });
  assert.equal(rows[1].typeLabel, '判断');
  assert.equal(rows[1].wrongSelections, '常误选：提交中未记录可识别的误选项');
  assert.equal(rows[1].correctAnswer, '提交时正确选项：正确');
  assert.equal(INSIGHT_ERROR_FOCUS_EMPTY_COPY, '本周至今仍保存的作答中没有可回看的错题。');
  assert.equal(insightErrorFocusOverflowCopy(9, 2), '共 9 个错题项，另有 7 个未在此列出。');
  assert.equal(insightErrorFocusOverflowCopy(2, 2), '');
  assert.doesNotMatch(
    rows.map((row) => `${row.prompt}${row.counts}${row.wrongSelections}${row.correctAnswer}`).join(''),
    BANNED_TREND,
  );
});

test('接下来按当前排程分到期/稍后/未来桶，零值克制，暂停卡不混入', () => {
  const due = insightsDueCopy(richDue);
  assert.deepEqual(due.lines, [
    '当前到期 4 张（待复习 3 张、新卡片 1 张）。',
    '今天稍后还有 2 张按当前排程到期。',
    '从明天起的 7 个本地日历日内，按当前排程还有 8 张到期。',
  ]);
  assert.deepEqual(
    due.days.map((row) => row.text),
    ['12月19日（周六） 3 张', '12月21日（周一） 5 张'],
  );
  assert.equal(due.days.some((row) => row.count === 0), false, '仅列 count>0 的未来日桶');
  assert.match(due.suspendedNote, /另有 2 张卡片已暂停，不计入当前与未来到期数/);
  assert.equal(due.disclaimer, INSIGHT_DUE_DISCLAIMER);
  assert.match(due.disclaimer, /不是预测/);
  assert.match(due.disclaimer, /评分后到期时间会重新安排/);

  const noCards = insightsDueCopy(emptyDue);
  assert.deepEqual(noCards.lines, ['项目里还没有抽认卡，当前没有可统计的排程。']);
  assert.deepEqual(noCards.days, []);
  assert.equal(noCards.suspendedNote, '');

  const paused = insightsDueCopy({
    ...emptyDue,
    cardCount: 3,
    suspendedCount: 3,
    neverReviewedInAppCount: 3,
  });
  assert.deepEqual(paused.lines, [
    '当前没有到期卡片。',
    '从明天起的 7 个本地日历日内，当前排程没有其他到期卡片。',
  ]);
  assert.match(paused.suspendedNote, /另有 3 张卡片已暂停，不计入当前与未来到期数/);
  assert.doesNotMatch(paused.lines.join(''), /0 张|0 天/);
  const allDueCopy = [
    ...due.lines,
    ...due.days.map((row) => row.text),
    due.suspendedNote,
    due.disclaimer,
  ].join('\n');
  assert.doesNotMatch(allDueCopy, BANNED_TREND);
});

test('页脚口径覆盖本地周、导入隔离、自评非掌握度、记录可消失、测验保留下界与排程非预测', () => {
  const notes = insightBasisNotes(range);
  const all = notes.join('\n');
  assert.match(all, /设备本地时间按自然周计算/);
  assert.ok(all.includes(formatInsightRange(range)));
  assert.match(all, /未标为 Anki 导入的应用内评分/);
  assert.match(all, /次数指评分事件数，张数指去重卡片数/);
  assert.match(all, /导入、编辑、暂停或新建卡片本身不计次数/);
  assert.match(all, /不是答对或答错/);
  assert.match(all, /不是掌握度评估/);
  assert.match(all, /删除卡片或项目后，对应记录会从复盘中消失/);
  assert.match(all, /最多保留最近20次并另保最高分/);
  assert.match(all, /错题按提交时的题目快照回看/);
  assert.match(all, /是下界，不能当作完整长期趋势/);
  assert.match(all, /“接下来”只读取当前排程，不是预测/);
  assert.match(all, /评分后到期时间会重新安排/);
  assert.match(all, /暂停的卡片不计入到期数/);
  assert.doesNotMatch(all, BANNED_TREND);
  for (const phrase of ['学习时长', '连续打卡', '本周平均', '本周最高', '本周共提交', '较上次提高']) {
    assert.equal(all.includes(phrase), false, `不得出现口径外说法：${phrase}`);
  }
  for (const sectionTitle of Object.values(INSIGHTS_SECTION_TITLES)) {
    assert.ok(sectionTitle.length > 0);
  }
  assert.equal(insightsEntryCopy(richInsights, false, '').message.includes('本周至今'), true);
});

test('App 持有 insights 数据与请求代次：boot/刷新/退出 Today/重试都独立读取且失败隔离', () => {
  assert.match(appSource, /import \{ NativeInsights \} from '\.\/insights';/);
  assert.match(appSource, /const \[insightsData, setInsightsData\] = useState<LearningInsights \| null>\(null\);/);
  assert.match(appSource, /const \[insightsLoading, setInsightsLoading\] = useState\(true\);/);
  assert.match(appSource, /const \[insightsError, setInsightsError\] = useState\(''\);/);
  assert.match(appSource, /const \[insightsOpen, setInsightsOpen\] = useState\(false\);/);
  assert.match(appSource, /const insightsRequestRef = useRef\(0\);/);
  assert.match(appSource, /const pages = \['项目', '设置'\] as const;/);

  const loadStart = appSource.indexOf('const loadInsights = useCallback');
  const loadEnd = appSource.indexOf('const refreshProjectData = useCallback', loadStart);
  assert.ok(loadStart >= 0 && loadEnd > loadStart);
  const loadSlice = appSource.slice(loadStart, loadEnd);
  assert.match(loadSlice, /const request = \+\+insightsRequestRef\.current;/);
  assert.match(loadSlice, /setInsightsLoading\(true\);\s*setInsightsData\(null\);\s*setInsightsError\(''\);/);
  assert.match(loadSlice, /await targetRepo\.getLearningInsights\('thisWeek'\)/);
  assert.equal(
    (loadSlice.match(/if \(!mountedRef\.current \|\| request !== insightsRequestRef\.current\) return;/g) ?? []).length,
    2,
    '成功与失败都要校验挂载和最新请求代次',
  );
  assert.match(loadSlice, /setInsightsData\(insights\);/);
  assert.match(loadSlice, /catch \(cause\) \{[\s\S]*?setInsightsData\(null\);[\s\S]*?setInsightsError\(/);
  assert.match(loadSlice, /finally \{\s*if \(mountedRef\.current && request === insightsRequestRef\.current\) \{\s*setInsightsLoading\(false\);/);
  assert.doesNotMatch(loadSlice, /setProjectsError|setTodayError|setProjectsStatus|setTodayQueue|setTodayLoading/);
  assert.match(loadSlice, /'无法读取学习复盘'/);
  assert.equal(
    (appSource.match(/\.getLearningInsights\(/g) ?? []).length,
    1,
    'App 只在统一 loadInsights 内读取复盘数据',
  );

  const refreshStart = appSource.indexOf('const refreshProjectData = useCallback');
  const refreshEnd = appSource.indexOf('const exitTodayReview = useCallback', refreshStart);
  assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
  assert.match(
    appSource.slice(refreshStart, refreshEnd),
    /void loadProjectOverviews\(targetRepo, 'refresh'\);\s*void loadTodayQueue\(targetRepo, 'refresh'\);\s*void loadInsights\(targetRepo, 'refresh'\);/,
  );

  const bootStart = appSource.indexOf('const bootStorage = useCallback');
  const bootEnd = appSource.indexOf('useEffect(() => {', bootStart);
  assert.ok(bootStart >= 0 && bootEnd > bootStart);
  const bootSlice = appSource.slice(bootStart, bootEnd);
  assert.match(
    bootSlice,
    /void loadTodayQueue\(handle\.repo, 'initial'\);\s*void loadInsights\(handle\.repo, 'initial'\);\s*const \[auxResult\] = await Promise\.allSettled\(\[\s*refreshAux\(handle\.repo\),\s*loadProjectOverviews\(handle\.repo, 'initial'\),\s*\]\);/,
  );
  assert.equal(
    (bootSlice.match(/insightsRequestRef\.current \+= 1;/g) ?? []).length,
    2,
    'storage unavailable 与 boot catch 都要使旧 insights 请求失效',
  );
  assert.ok((bootSlice.match(/setInsightsData\(null\);/g) ?? []).length >= 2);
  assert.ok((bootSlice.match(/setInsightsError\(''\);/g) ?? []).length >= 2);
  assert.ok((bootSlice.match(/setInsightsLoading\(false\);/g) ?? []).length >= 2);

  const exitTodayStart = appSource.indexOf('const exitTodayReview = useCallback');
  const exitTodayEnd = appSource.indexOf('const exitInsights = useCallback', exitTodayStart);
  assert.ok(exitTodayStart >= 0 && exitTodayEnd > exitTodayStart);
  const exitTodaySlice = appSource.slice(exitTodayStart, exitTodayEnd);
  assert.match(exitTodaySlice, /if \(reviewPendingRef\.current\) return;/);
  assert.match(
    exitTodaySlice,
    /void loadProjectOverviews\(repo, 'initial'\);\s*void loadTodayQueue\(repo, 'refresh'\);\s*void loadInsights\(repo, 'refresh'\);/,
  );

  const persistedStart = appSource.indexOf('const handleReviewPersisted = useCallback');
  const persistedEnd = appSource.indexOf('const bootStorage = useCallback', persistedStart);
  const persistedSlice = appSource.slice(persistedStart, persistedEnd);
  assert.match(persistedSlice, /if \(!todaySessionRef\.current && repo\) refreshProjectData\(repo\);/);
  assert.doesNotMatch(persistedSlice, /loadInsights|getLearningInsights/, 'Today 会话内不逐卡刷新 insights');

  const retryStart = appSource.indexOf('function retryProjects()');
  const retryEnd = appSource.indexOf('function retryToday()', retryStart);
  assert.match(
    appSource.slice(retryStart, retryEnd),
    /void loadProjectOverviews\(repo, 'initial'\);\s*void loadTodayQueue\(repo, 'initial'\);\s*void loadInsights\(repo, 'initial'\);/,
  );

  const retryInsightsStart = appSource.indexOf('function retryInsights()');
  const retryInsightsEnd = appSource.indexOf('function openInsights()', retryInsightsStart);
  assert.ok(retryInsightsStart >= 0 && retryInsightsEnd > retryInsightsStart);
  const retryInsightsSlice = appSource.slice(retryInsightsStart, retryInsightsEnd);
  assert.match(retryInsightsSlice, /if \(repo\) void loadInsights\(repo, 'refresh'\);/);
  assert.doesNotMatch(retryInsightsSlice, /setInsightsOpen|setInsightsData|setInsightsError|setInsightsLoading/);
});

test('导航与页头：打开/退出/同页品牌与设置切换按顺序处理 insights 且不碰评分在途锁', () => {
  const openStart = appSource.indexOf('function openInsights()');
  const openEnd = appSource.indexOf('function startTodayReview()', openStart);
  const openSlice = appSource.slice(openStart, openEnd);
  assert.match(openSlice, /setInsightsOpen\(true\);/);
  assert.match(openSlice, /scrollTo\(\{ y: 0, animated: false \}\)/);
  assert.doesNotMatch(openSlice, /reviewPendingRef|loadInsights|setTodaySession/);

  const exitStart = appSource.indexOf('const exitInsights = useCallback');
  const exitEnd = appSource.indexOf('const handleReviewPending', exitStart);
  const exitSlice = appSource.slice(exitStart, exitEnd);
  assert.match(exitSlice, /setInsightsOpen\(false\);/);
  assert.match(exitSlice, /scrollTo\(\{ y: 0, animated: false \}\)/);
  assert.match(exitSlice, /requestAnimationFrame\(\(\) => focusNativeView\(pageHeadingRef\.current\)\);/);

  const navStart = appSource.indexOf('function navigate(next: typeof page)');
  const navEnd = appSource.indexOf('function update(key:', navStart);
  assert.ok(navStart >= 0 && navEnd > navStart);
  const nav = appSource.slice(navStart, navEnd);
  assert.match(
    nav,
    /function navigate\(next: typeof page\) \{[\s\S]*?if \(provenanceReadingRef\.current\) return;[\s\S]*?if \(reviewPendingRef\.current\) return;/,
  );

  const sameStart = nav.indexOf('if (next === page) {');
  const insightBranchAt = nav.indexOf('if (insightsOpen) {', sameStart);
  const todayBranchAt = nav.indexOf('if (todaySession) {', sameStart);
  const activeBranchAt = nav.indexOf('if (active) {', sameStart);
  assert.ok(sameStart >= 0 && insightBranchAt > sameStart);
  assert.ok(todayBranchAt > insightBranchAt, 'insights 同页分支应先于 todaySession');
  assert.ok(activeBranchAt > todayBranchAt, '保留现有 todaySession → active 顺序');
  const sameBranch = nav.slice(insightBranchAt, todayBranchAt);
  assert.match(sameBranch, /setInsightsOpen\(false\);/);
  assert.match(sameBranch, /scrollTo\(\{ y: 0, animated: false \}\)/);
  assert.match(sameBranch, /requestAnimationFrame\(\(\) => focusNativeView\(pageHeadingRef\.current\)\);/);
  assert.match(sameBranch, /return;/);
  assert.doesNotMatch(sameBranch, /reviewPendingRef|loadInsights/);

  const closeOtherAt = nav.indexOf('if (insightsOpen) setInsightsOpen(false);');
  const setPageAt = nav.indexOf('setPage(next);', closeOtherAt);
  assert.ok(closeOtherAt > sameStart && setPageAt > closeOtherAt);
  const otherSlice = nav.slice(closeOtherAt, setPageAt);
  assert.match(otherSlice, /if \(todaySession\) exitTodayReview\(\);/);
  assert.doesNotMatch(otherSlice, /focusNativeView|scrollTo|setInsightsLoading|loadInsights/);

  assert.match(
    appSource,
    /!\(page === '项目' && \(active \|\| todaySession \|\| insightsOpen \|\| searchOpen\)\)/,
  );

  const projectBranch = appSource.indexOf("{page === '项目' ? (");
  const todayRender = appSource.indexOf('todaySession && repo ? (', projectBranch);
  const activeRender = appSource.indexOf('active && repo ? (', todayRender);
  const insightsRender = appSource.indexOf('insightsOpen ? (', activeRender);
  const searchRender = appSource.indexOf('searchOpen ? (', insightsRender);
  const projectsRender = appSource.indexOf('<ProjectsSection', searchRender);
  assert.ok(projectBranch >= 0 && todayRender > projectBranch);
  assert.ok(activeRender > todayRender, '保留 Today → Center 顺序');
  assert.ok(insightsRender > activeRender, 'Center → NativeInsights 顺序');
  assert.ok(searchRender > insightsRender, 'NativeInsights → NativeSearch 顺序');
  assert.ok(projectsRender > searchRender, 'NativeSearch → ProjectsSection 顺序');
  const nativeSlice = appSource.slice(insightsRender, searchRender);
  assert.match(nativeSlice, /<NativeInsights/);
  assert.match(nativeSlice, /data=\{insightsData\}/);
  assert.match(nativeSlice, /loading=\{insightsLoading\}/);
  assert.match(nativeSlice, /error=\{insightsError\}/);
  assert.match(nativeSlice, /onRetry=\{retryInsights\}/);
  assert.match(nativeSlice, /onExit=\{exitInsights\}/);
  assert.doesNotMatch(nativeSlice, /repo=\{repo\}/, 'NativeInsights 不接收仓储');
  const searchSlice = appSource.slice(searchRender, projectsRender);
  assert.match(searchSlice, /<NativeSearch/);
  assert.doesNotMatch(searchSlice, /repo=\{repo\}/, 'NativeSearch 不接收仓储');
  assert.match(appSource, /onOpenInsights=\{openInsights\}/);
  assert.match(appSource, /onRetryInsights=\{retryInsights\}/);
  assert.match(appSource, /insightsData=\{insightsData\}/);
  assert.match(appSource, /insightsLoading=\{insightsLoading\}/);
  assert.match(appSource, /insightsError=\{insightsError\}/);
});

test('项目页 InsightsCue 独立于 Today 状态：低权重文字入口、状态提示与重试不抢唯一主操作', () => {
  assert.match(
    projectsSource,
    /const showToday = status === 'ready' && overviews\.length > 0;/,
  );
  assert.match(
    projectsSource,
    /const showInsights = status === 'ready' && overviews\.length > 0;/,
  );
  assert.doesNotMatch(projectsSource, /getLearningInsights|loadInsights/);

  const showStart = projectsSource.indexOf('const showInsights');
  const renderStart = projectsSource.indexOf('return (', showStart);
  const insightsRegion = projectsSource.slice(showStart, renderStart);
  assert.match(
    insightsRegion,
    /<InsightsCue\s+data=\{insightsData\}\s+loading=\{insightsLoading\}\s+error=\{insightsError\}\s+onOpen=\{onOpenInsights\}\s+onRetry=\{onRetryInsights\}/,
  );
  assert.doesNotMatch(insightsRegion, /showToday|todayError|todayLoading|todayQueue|todaySession/);

  const cueStart = projectsSource.indexOf('function InsightsCue(');
  const cueEnd = projectsSource.indexOf('interface ProjectsSectionProps', cueStart);
  assert.ok(cueStart >= 0 && cueEnd > cueStart);
  const cue = projectsSource.slice(cueStart, cueEnd);
  assert.match(cue, /const copy = insightsEntryCopy\(data, loading, error\);/);
  assert.match(cue, /label=\{copy\.label\}[\s\S]*?variant="text"[\s\S]*?onPress=\{onOpen\}/);
  assert.doesNotMatch(cue, /variant="primary"|SurfaceCard/);
  assert.match(cue, /accessibilityRole="alert"\s+accessibilityLiveRegion="polite"/);
  assert.match(cue, /label="重试本周复盘"[\s\S]*?onPress=\{onRetry\}/);

  const todayStart = projectsSource.indexOf('function TodayCue(');
  const todayEnd = cueStart;
  const todayCue = projectsSource.slice(todayStart, todayEnd);
  assert.match(todayCue, /label="开始今日复习"[\s\S]*?variant="primary"/);
  assert.equal((todayCue.match(/variant="primary"/g) ?? []).length, 1, 'TodayCue 保留唯一 primary');

  const errorAt = projectsSource.indexOf('{errorBanner}');
  const todayAt = projectsSource.indexOf('{todayRegion}', errorAt);
  const insightsAt = projectsSource.indexOf('{insightsRegion}', todayAt);
  const contentAt = projectsSource.indexOf('{content}', insightsAt);
  assert.ok(errorAt >= 0 && todayAt > errorAt && insightsAt > todayAt && contentAt > insightsAt);
  const returnSlice = projectsSource.slice(errorAt, contentAt);
  assert.equal((returnSlice.match(/\{todayRegion\}/g) ?? []).length, 1);
  assert.equal((returnSlice.match(/\{insightsRegion\}/g) ?? []).length, 1);
});

test('NativeInsights 只读完整文字报告：无 Modal/写操作/固定裁切，标题、返回、错误重试与可访问分区齐备', () => {
  assert.doesNotMatch(copySource, /react-native|from 'react'|@zhiyu\/design/);
  assert.doesNotMatch(insightsUi, /\brepo\b|reviewCard|getLearningInsights|createCard|deleteProject|saveAnnotation|updateReaderPreferences/);
  assert.doesNotMatch(insightsUi, /\bAppModal\b|\bModal\b|\bPressable\b|\bAnimated\b|\bAlert\b|numberOfLines/);
  assert.doesNotMatch(insightsUi, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  assert.doesNotMatch(insightsUi, /borderRadius:\s*(?:['"\d])/);
  assert.doesNotMatch(insightsUi, /\bbuoy\b|\bdanger\b/);
  assert.doesNotMatch(insightsUi, /\bheight:\s*\d/);
  for (const component of ['SurfaceCard', 'Badge', 'AppButton', 'LoadingState', 'ErrorState', 'EmptyState']) {
    assert.match(insightsUi, new RegExp(`\\b${component}\\b`), `缺少共享组件 ${component}`);
  }
  assert.match(insightsUi, /layout\.readingMaxWidth/);
  assert.match(insightsUi, /windowWidth: number;/);
  assert.match(insightsUi, /const compact = windowWidth < 600;/);

  assert.match(
    insightsUi,
    /useEffect\(\(\) => \{\s*const frame = requestAnimationFrame\(\(\) => \{\s*focusNativeView\(headingRef\.current\);\s*\}\);\s*return \(\) => cancelAnimationFrame\(frame\);\s*\}, \[\]\);/,
  );
  assert.match(
    insightsUi,
    /if \(Platform\.OS !== 'android'\) return undefined;\s*const subscription = BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{\s*onExit\(\);\s*return true;\s*\}\);\s*return \(\) => subscription\.remove\(\);/,
  );
  assert.match(insightsUi, /<AppButton\s+label="返回项目"\s+variant="text"/);
  assert.match(insightsUi, /accessibilityRole="header"/);
  assert.match(insightsUi, /formatInsightRange\(data\.range\)/);
  assert.match(insightsUi, /retryLabel="重试读取"/);
  assert.match(
    insightsUi,
    /onRetry=\{\(\) => \{\s*retryFocusPendingRef\.current = true;\s*onRetry\(\);\s*\}\}/,
    '错误态重试标记一次性标题焦点恢复',
  );
  assert.match(
    insightsUi,
    /if \(loading \|\| !retryFocusPendingRef\.current \|\| \(!data && !error\)\) return undefined;[\s\S]*?focusNativeView\(headingRef\.current\);/,
    '重试读取落定后仅由 Retry 的 pending 标记恢复标题焦点',
  );

  assert.match(
    insightsUi,
    /if \(loading\) \{[\s\S]*?<LoadingState[\s\S]*?\} else if \(error\) \{[\s\S]*?<ErrorState[\s\S]*?\} else if \(data\) \{[\s\S]*?<InsightsReport/,
    '加载优先于旧数据，错误只显示 ErrorState，成功才显示报告',
  );

  for (const key of ['record', 'ratings', 'attention', 'quiz', 'errorFocus', 'due', 'basis']) {
    assert.ok(
      insightsUi.includes(`INSIGHTS_SECTION_TITLES.${key}`),
      `报告缺少分区 ${key}`,
    );
  }
  for (const helper of [
    'insightsRecordCopy',
    'insightRatingRows',
    'insightAttentionRows',
    'insightQuizSummaryText',
    'insightQuizRows',
    'insightErrorFocusRows',
    'insightsDueCopy',
    'insightBasisNotes',
  ]) {
    assert.match(insightsUi, new RegExp(`\\b${helper}\\(`), `报告未复用共享文案 ${helper}`);
  }
  assert.ok(
    insightsUi.indexOf('data.review.totalReviews > 0 && (\n        <RatingSection') >= 0
      || /data\.review\.totalReviews > 0 && \(\s*<RatingSection/.test(insightsUi),
  );
  assert.match(insightsUi, /data\.review\.totalReviews > 0 && \(\s*<AttentionSection/);
  assert.match(insightsUi, /<SectionTitle title=\{INSIGHTS_SECTION_TITLES\.record\}/);

  const reportStart = insightsUi.indexOf('function InsightsReport');
  const reportEnd = insightsUi.indexOf('export type NativeInsightsProps', reportStart);
  const report = insightsUi.slice(reportStart, reportEnd);
  const order = [
    '<RecordSection',
    '<RatingSection',
    '<AttentionSection',
    '<QuizSection',
    '<DueSection',
    '<BasisSection',
  ].map((tag) => report.indexOf(tag));
  assert.ok(order.every((index) => index >= 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order, '分区顺序与口径固定');
});
