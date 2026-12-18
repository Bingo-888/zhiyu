import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import { State } from 'ts-fsrs';
import {
  adaptTursoDatabase,
  buildLearningInsights,
  createProjectRepository,
  emptyCardSchedule,
  formatInsightDateLabel,
  formatInsightRange,
  FSRS_GRADES,
  INSIGHT_RATING_DEFS,
  insightShare,
  resolveInsightRange,
  type CardReviewLog,
  type InsightAttemptResult,
  type LearningInsightFacts,
} from '../dist/index.js';

const local = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0, ms = 0) =>
  new Date(year, month - 1, day, hour, minute, second, ms).getTime();

function log(
  rating: 1 | 2 | 3 | 4,
  at: number,
  imported = false,
  state: State = State.Review,
): CardReviewLog {
  return {
    rating,
    state,
    due: new Date(at),
    stability: 1,
    difficulty: 5,
    elapsed_days: 0,
    last_elapsed_days: 0,
    scheduled_days: 1,
    learning_steps: 0,
    review: new Date(at),
    ...(imported ? { imported: true as const } : {}),
  };
}

function schedule(due: number, state: State = State.Review) {
  return { ...emptyCardSchedule(due), due: new Date(due), state };
}

test('复盘范围使用设备本地自然周至今与半开终点，文案和比例在零样本时不撒谎', () => {
  const wednesday = local(2026, 12, 16, 18, 25, 30, 250);
  const range = resolveInsightRange(wednesday);
  assert.equal(range.preset, 'thisWeek');
  assert.equal(range.label, '本周至今');
  assert.equal(range.timeBasis, 'device-local');
  assert.equal(range.startMs, local(2026, 12, 14));
  assert.equal(range.nowMs, wednesday);
  assert.equal(range.endExclusiveMs, wednesday + 1);
  assert.equal(formatInsightRange(range), '12月14日（周一）00:00 至 12月16日（周三）18:25');
  assert.equal(resolveInsightRange(local(2026, 12, 20, 23, 59)).startMs, local(2026, 12, 14), '周日仍属本周');
  assert.equal(resolveInsightRange(local(2026, 12, 21, 0, 1)).startMs, local(2026, 12, 21), '周一零点进入新周');
  const newYear = resolveInsightRange(local(2027, 1, 1, 9, 5));
  assert.equal(newYear.startMs, local(2026, 12, 28));
  assert.equal(formatInsightRange(newYear), '2026年12月28日（周一）00:00 至 2027年1月1日（周五）09:05');
  assert.equal(formatInsightDateLabel(local(2026, 12, 17, 12), wednesday), '12月17日');
  assert.equal(formatInsightDateLabel(local(2026, 12, 17, 12), newYear.nowMs), '2026年12月17日');
  assert.deepEqual(insightShare(0, 0), { numerator: 0, denominator: 0, percent: null });
  assert.deepEqual(insightShare(0, 5), { numerator: 0, denominator: 5, percent: 0 });
  assert.equal(insightShare(2, 3).percent, 67);
  assert.deepEqual(INSIGHT_RATING_DEFS.map((item) => [item.rating, item.label]), FSRS_GRADES);
});

test('应用内复习按真实事件与去重卡片统计，排除导入和区间外日志，并按阈值稳定列出困难线索', () => {
  const now = local(2026, 12, 16, 18, 25);
  const range = resolveInsightRange(now);
  const start = range.startMs;
  const card = (
    id: string,
    projectId: string,
    deckId: string,
    front: string,
    reviews: CardReviewLog[],
  ) => ({ id, projectId, deckId, front, suspended: false, schedule: schedule(now + 86_400_000), reviews });
  const facts: LearningInsightFacts = {
    projects: [
      { id: 'p1', title: '同名项目' },
      { id: 'p2', title: '同名项目' },
    ],
    decks: [
      { id: 'd1', projectId: 'p1', title: '基础牌组' },
      { id: 'd2', projectId: 'p2', title: '提高牌组' },
    ],
    cards: [
      card('c1', 'p1', 'd1', '导数的定义', [
        log(1, start - 1), // 开始前 1ms，排除
        log(1, start), // 开始点，纳入
        log(2, start + 3_600_000),
        log(3, start + 5_400_000),
        log(1, start + 7_200_000, true), // 导入，排除
      ]),
      card('c2', 'p2', 'd2', '中值定理的条件', [
        log(1, start + 100),
        log(1, start + 200),
        log(2, start + 300),
        log(3, start + 400),
        log(4, now + 1), // 终点右开，排除
      ]),
      card('c3', 'p1', 'd1', '只复习两次', [
        log(1, start + 500),
        log(3, start + 600),
      ]),
      card('c4', 'p2', 'd2', '连续与可导', [
        log(2, start + 700),
        log(2, start + 800),
        log(3, start + 900),
      ]),
    ],
    submissions: [],
  };
  const insights = buildLearningInsights(facts, range);
  assert.equal(insights.projectCount, 2);
  assert.equal(insights.hasAnyActivity, true);
  assert.equal(insights.review.totalReviews, 12);
  assert.equal(insights.review.distinctCards, 4);
  assert.deepEqual(insights.review.ratings, { again: 4, hard: 4, good: 4, easy: 0 });
  assert.equal(Object.values(insights.review.ratings).reduce((a, b) => a + b, 0), 12);
  assert.equal(insights.review.byProject.length, 2, '同名项目按 id 分开，不按标题合并');
  assert.deepEqual(insights.review.byProject.map((row) => [row.projectId, row.totalReviews, row.distinctCards]), [
    ['p2', 7, 2],
    ['p1', 5, 2],
  ]);
  assert.equal(insights.review.attentionTotal, 3);
  assert.deepEqual(insights.review.attentionCards.map((row) => row.cardId), ['c2', 'c1', 'c4']);
  assert.deepEqual(insights.review.attentionCards.map((row) => [row.againCount, row.hardCount, row.totalReviews]), [
    [2, 1, 4],
    [1, 1, 3],
    [0, 2, 3],
  ]);
  const first = insights.review.attentionCards[1];
  assert.equal(first.front, '导数的定义');
  assert.equal(first.projectTitle, '同名项目');
  assert.equal(first.deckTitle, '基础牌组');
  assert.equal(first.lastStruggleAt, start + 3_600_000);
  assert.equal(insights.review.attentionCards.some((row) => row.cardId === 'c3'), false, '两次评分不足阈值');
  assert.equal(insights.review.attentionCards.some((row) => row.cardId === 'c2' && row.lastStruggleAt >= now), false);
});

test('当前到期与今日口径一致，当天稍后与明天起七个本地日历日分桶且暂停不计', () => {
  const now = local(2026, 12, 16, 12, 0);
  const range = resolveInsightRange(now);
  const dayStart = (offset: number, hour = 0) => local(2026, 12, 16 + offset, hour);
  const appLog = log(3, range.startMs - 86_400_000);
  const importedLog = log(4, now - 2 * 86_400_000, true);
  const make = (
    id: string,
    due: number,
    options: { state?: State; reviews?: CardReviewLog[]; suspended?: boolean } = {},
  ) => ({
    id,
    projectId: 'p1',
    deckId: 'd1',
    front: id,
    suspended: options.suspended ?? false,
    schedule: schedule(due, options.state ?? State.Review),
    reviews: options.reviews ?? [appLog],
  });
  const facts: LearningInsightFacts = {
    projects: [{ id: 'p1', title: '项目' }],
    decks: [{ id: 'd1', projectId: 'p1', title: '牌组' }],
    cards: [
      make('new-due', now - 1000, { state: State.New, reviews: [] }),
      make('review-due', now - 1000),
      make('overdue', now - 300_000),
      make('imported-overdue', now - 5000, { reviews: [importedLog] }),
      make('suspended-due', now - 1000, { suspended: true }),
      make('later-today', now + 3_600_000),
      make('tomorrow-start', dayStart(1)),
      make('tomorrow-noon', dayStart(1, 12)),
      make('day3', dayStart(3, 9)),
      make('day7', dayStart(7, 23)),
      make('day8-outside', dayStart(8)),
      make('suspended-tomorrow', dayStart(1, 6), { suspended: true }),
      make('future-new', dayStart(2, 8), { state: State.New, reviews: [] }),
      make('residual-other-project', now - 1000, { reviews: [] }),
    ],
    submissions: [],
  };
  facts.cards[facts.cards.length - 1].projectId = 'deleted-project';
  const insights = buildLearningInsights(facts, range);
  assert.equal(insights.projectCount, 1);
  assert.deepEqual(
    {
      cardCount: insights.due.cardCount,
      suspendedCount: insights.due.suspendedCount,
      neverReviewedInAppCount: insights.due.neverReviewedInAppCount,
      currentDue: insights.due.currentDue,
      reviewDue: insights.due.reviewDue,
      newDue: insights.due.newDue,
      laterToday: insights.due.laterToday,
      upcomingTotal: insights.due.upcomingTotal,
    },
    {
      cardCount: 13,
      suspendedCount: 2,
      neverReviewedInAppCount: 3,
      currentDue: 4,
      reviewDue: 3,
      newDue: 1,
      laterToday: 1,
      upcomingTotal: 5,
    },
  );
  assert.equal(insights.due.upcomingDays.length, 7);
  assert.deepEqual(insights.due.upcomingDays.map((day) => day.count), [2, 1, 1, 0, 0, 0, 1]);
  assert.equal(insights.due.upcomingDays[0].startMs, dayStart(1));
  assert.equal(insights.due.upcomingDays[0].isTomorrow, true);
  assert.equal(insights.due.upcomingDays[0].key, '2026-12-17');
  assert.match(insights.due.upcomingDays[0].label, /^12月17日（周/);
  assert.equal(insights.due.upcomingDays[6].endExclusiveMs, dayStart(8));
  assert.equal(insights.due.upcomingDays.some((day) => day.key === '2026-12-24'), false, '明天起只有七日，不含第八天');
  assert.equal(insights.review.totalReviews, 0, '到期排程不冒充学习活动');
  assert.equal(insights.hasAnyActivity, false);
});

test('测验只消费提交快照：全量保留的最近/最佳与本周作答分开，错题按版本聚合且有界', () => {
  const now = local(2026, 12, 16, 12, 0);
  const range = resolveInsightRange(now);
  const snap = (id: string, type: 'single' | 'multiple' | 'boolean', prompt: string, options: string[], answer: number[]) => ({
    id, type, prompt, options, answer,
  });
  const qA = snap('qA', 'single', '哪个是极限的 ε–δ 定义？', ['ε–δ 定义', '连续性定义', '导数定义'], [0]);
  const qB = snap('qB', 'multiple', '哪些是函数在一点连续的必要条件？', ['极限存在', '有定义', '可导'], [0, 1]);
  const qC = snap('qC', 'boolean', '连续一定可导。', ['正确', '错误'], [1]);
  const result = (question: InsightAttemptResult['question'], selected: number[], correct: boolean): InsightAttemptResult => ({
    question,
    selected,
    correct,
  });
  const okAll = [result(qA, [0], true), result(qB, [0, 1], true), result(qC, [1], true)];
  const middleWeek = [result(qA, [1], false), result(qB, [0, 1], true), result(qC, [0], false)];
  const latestWeek = [result(qA, [1], false), result(qB, [0, 1], true), result(qC, [1], true)];
  const unrelated = [result(qB, [0], false)];
  const facts: LearningInsightFacts = {
    projects: [{ id: 'p1', title: '高等数学' }, { id: 'p2', title: '线性代数' }],
    decks: [],
    cards: [],
    submissions: [
      {
        id: 'old-best', projectId: 'p1', quizId: 'q1', quizTitle: '极限小测', attemptCount: 22, number: 2,
        submittedAt: local(2026, 12, 10, 9), score: 3, total: 3, results: okAll,
      },
      {
        id: 'middle', projectId: 'p1', quizId: 'q1', quizTitle: '极限小测', attemptCount: 22, number: 21,
        submittedAt: local(2026, 12, 15, 10), score: 1, total: 3, results: middleWeek,
      },
      {
        id: 'latest', projectId: 'p1', quizId: 'q1', quizTitle: '极限小测', attemptCount: 22, number: 22,
        submittedAt: local(2026, 12, 16, 11), score: 2, total: 3, results: latestWeek,
      },
      {
        id: 'outside', projectId: 'p2', quizId: 'q2', quizTitle: '上周测验', attemptCount: 1, number: 1,
        submittedAt: local(2026, 12, 13, 20), score: 0, total: 1, results: unrelated,
      },
      {
        id: 'new-one', projectId: 'p2', quizId: 'q3', quizTitle: '本周新测验', attemptCount: 1, number: 1,
        submittedAt: local(2026, 12, 16, 10), score: 1, total: 1, results: [result(qB, [0, 1], true)],
      },
    ],
  };
  const insights = buildLearningInsights(facts, range);
  assert.equal(insights.quiz.retainedAttemptsInRange, 3);
  assert.equal(insights.quiz.quizCount, 2);
  assert.equal(insights.quiz.correctAnswers, 4);
  assert.equal(insights.quiz.answeredQuestions, 7);
  assert.deepEqual(insights.quiz.accuracy, { numerator: 4, denominator: 7, percent: 57 });
  assert.equal(insights.quiz.historyTruncated, true);
  assert.deepEqual(insights.quiz.quizzes.map((quiz) => quiz.quizId), ['q1', 'q3']);
  const first = insights.quiz.quizzes[0];
  assert.equal(first.attemptCount, 22);
  assert.equal(first.retainedCount, 3);
  assert.equal(first.historyIncomplete, true);
  assert.equal(first.retainedAttemptsInRange, 2);
  assert.equal(first.latest.attemptId, 'latest');
  assert.deepEqual(first.latest, { attemptId: 'latest', number: 22, submittedAt: local(2026, 12, 16, 11), score: 2, total: 3, percent: 67 });
  assert.equal(first.best.attemptId, 'old-best');
  assert.equal(first.best.score, 3);
  assert.equal(first.best.number, 2);
  assert.equal(first.best.percent, 100);
  const second = insights.quiz.quizzes[1];
  assert.equal(second.historyIncomplete, false);
  assert.equal(second.latest.attemptId, second.best.attemptId);
  assert.equal(second.retainedAttemptsInRange, 1);
  assert.equal(insights.quiz.errorFocusTotal, 2);
  const [focusA, focusC] = insights.quiz.errorFocus;
  assert.equal(focusA.questionId, 'qA');
  assert.equal(focusA.prompt, '哪个是极限的 ε–δ 定义？');
  assert.equal(focusA.typeLabel, '单选');
  assert.equal(focusA.wrongCount, 2);
  assert.equal(focusA.seenCount, 2, '只计本周期仍保存的两次作答，不计周期外最佳');
  assert.equal(focusA.lastWrongAt, local(2026, 12, 16, 11));
  assert.deepEqual(focusA.wrongSelections, [{ label: 'B. 连续性定义', count: 2 }]);
  assert.equal(focusA.correctAnswerLabel, 'A. ε–δ 定义');
  assert.equal(focusC.questionId, 'qC');
  assert.equal(focusC.typeLabel, '判断');
  assert.equal(focusC.wrongCount, 1);
  assert.equal(focusC.seenCount, 2);
  assert.deepEqual(focusC.wrongSelections, [{ label: '正确', count: 1 }]);
  assert.equal(focusC.correctAnswerLabel, '错误');
  assert.equal(insights.quiz.errorFocus.some((row) => row.questionId === 'qB'), false, '多选题本周期没有错答');
  assert.equal(insights.quiz.errorFocus.some((row) => row.quizId === 'q2'), false, '周期外错题不计');
  assert.deepEqual(insights.quiz.quizzes[0].latest, { ...first.latest });
});

test('空库事实返回可解释零值、七天零桶与 null 比例，不产生虚假活动', () => {
  const range = resolveInsightRange(local(2026, 12, 18, 9));
  const insights = buildLearningInsights({ projects: [], decks: [], cards: [], submissions: [] }, range);
  assert.equal(insights.projectCount, 0);
  assert.equal(insights.hasAnyActivity, false);
  assert.equal(insights.review.totalReviews, 0);
  assert.equal(insights.review.distinctCards, 0);
  assert.deepEqual(insights.review.ratings, { again: 0, hard: 0, good: 0, easy: 0 });
  assert.deepEqual(insights.review.attentionCards, []);
  assert.equal(insights.review.attentionTotal, 0);
  assert.equal(insights.due.cardCount, 0);
  assert.equal(insights.due.upcomingDays.length, 7);
  assert.equal(insights.due.upcomingDays.every((day) => day.count === 0), true);
  assert.equal(insights.due.upcomingTotal, 0);
  assert.equal(insights.quiz.retainedAttemptsInRange, 0);
  assert.deepEqual(insights.quiz.accuracy, { numerator: 0, denominator: 0, percent: null });
  assert.equal(insights.quiz.historyTruncated, false);
  assert.deepEqual(insights.quiz.quizzes, []);
  assert.deepEqual(insights.quiz.errorFocus, []);
});

test('真实 Turso 只读查询排除 Anki 导入历史和上周应用日志，混合卡只计事后应用内评分', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let clock = local(2026, 12, 13, 23, 0); // 上周日
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const projectA = await repo.createProject({ title: '同名项目' });
    const projectB = await repo.createProject({ title: '同名项目' });
    const chapterA = await repo.chapter(projectA.id, '第一章');
    const chapterB = await repo.chapter(projectB.id, '第一章');
    const deckA = await repo.saveDeckTask(projectA.id, { chapter: chapterA, title: '牌组 A' });
    const deckB = await repo.saveDeckTask(projectB.id, { chapter: chapterB, title: '牌组 B' });
    const cardA = await repo.createCard(projectA.id, { deckId: deckA.deckId, front: '上周已复习', back: '答案' });
    const cardB = await repo.createCard(projectB.id, { deckId: deckB.deckId, front: '本周一次', back: '答案' });
    await repo.reviewCard(projectA.id, cardA.id, 4); // 上周评分，只作排程基线，不计本周

    clock = local(2026, 12, 14, 0, 0, 0, 0); // 本周一 00:00 整
    await repo.reviewCard(projectA.id, cardA.id, 1);
    clock += 3_600_000;
    await repo.reviewCard(projectA.id, cardA.id, 2);
    clock += 1_800_000;
    await repo.reviewCard(projectB.id, cardB.id, 3);
    clock += 1_800_000;
    await repo.reviewCard(projectA.id, cardA.id, 3);

    clock = local(2026, 12, 15, 10, 0); // 周二导入一份带“本周内”历史时间的 Anki 卡
    const importedSchedule = {
      due: new Date(clock + 86_400_000),
      stability: 5,
      difficulty: 5,
      elapsed_days: 0,
      scheduled_days: 1,
      reps: 2,
      lapses: 1,
      learning_steps: 0,
      state: 2,
      last_review: new Date(clock - 3_600_000),
    };
    const imported = await repo.importCards(projectA.id, deckA.deckId, [
      {
        front: '来自 Anki 的旧历史',
        back: '本周没有应用内评分前不应计数',
        schedule: importedSchedule,
        reviews: [
          { ...log(4, local(2026, 12, 14, 2, 0)), review: new Date(local(2026, 12, 14, 2, 0)), due: new Date(local(2026, 12, 14, 2, 0)) },
          { ...log(1, local(2026, 12, 15, 9, 0)), review: new Date(local(2026, 12, 15, 9, 0)), due: new Date(local(2026, 12, 15, 9, 0)) },
        ],
      },
    ]);
    const importedCard = imported.cards[0];
    assert.equal(importedCard.reviews.every((entry) => entry.imported === true), true);
    let insights = await repo.getLearningInsights();
    assert.equal(insights.range.startMs, local(2026, 12, 14));
    assert.equal(insights.range.nowMs, clock);
    assert.equal(insights.projectCount, 2);
    assert.equal(insights.review.totalReviews, 4, '上周 Easy 与导入的 Easy/Again 都不计入');
    assert.equal(insights.review.distinctCards, 2);
    assert.deepEqual(insights.review.ratings, { again: 1, hard: 1, good: 2, easy: 0 });
    assert.deepEqual(insights.review.byProject.map((row) => [row.projectId, row.totalReviews, row.distinctCards]), [
      [projectA.id, 3, 1],
      [projectB.id, 1, 1],
    ]);
    assert.deepEqual(insights.review.attentionCards.map((row) => row.cardId), [cardA.id]);
    assert.equal(insights.review.attentionCards[0].againCount, 1);
    assert.equal(insights.review.attentionCards[0].hardCount, 1);
    assert.equal(insights.due.cardCount, 3);

    // 同一张导入卡之后在应用内评分，只追加并统计这一条无标记日志。
    await repo.reviewCard(projectA.id, importedCard.id, 1);
    insights = await repo.getLearningInsights();
    assert.equal(insights.review.totalReviews, 5);
    assert.equal(insights.review.distinctCards, 3);
    assert.deepEqual(insights.review.ratings, { again: 2, hard: 1, good: 2, easy: 0 });
    const mixed = insights.review.byProject.find((row) => row.projectId === projectA.id);
    assert.equal(mixed?.distinctCards, 2);
    assert.equal(insights.review.attentionCards.some((row) => row.cardId === importedCard.id), false, '只计应用内1次，不叠加导入历史');
    assert.equal((await repo.workspace(projectA.id)).cards.length, 2, '读取复盘不写入或删除卡片');
  } finally {
    await db.close?.();
  }
});

test('真实 Turso 测验22次保留20并另保最佳：排除被裁剪记录，改删当前题目后历史仍按提交快照统计', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let clock = local(2026, 12, 13, 15, 0); // 上周日，先做一份周期外测验
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const project = await repo.createProject({ title: '测验复盘' });
    const chapter = await repo.chapter(project.id, '第一章');
    const oldQuiz = await repo.createQuizTask(project.id, chapter, '上周测验');
    const oldQ = await repo.saveQuizQuestion(project.id, oldQuiz.quizId, {
      type: 'single', prompt: '上周答错但不在本期', options: ['对', '错'], answer: [0], explanation: '解析',
    });
    await repo.submitQuiz(project.id, oldQuiz.quizId, { [oldQ.id]: [1] });

    clock = local(2026, 12, 14, 8, 0); // 本周一
    const created = await repo.createQuizTask(project.id, chapter, '极限小测');
    const single = await repo.saveQuizQuestion(project.id, created.quizId, {
      type: 'single', prompt: '原始单选：哪个是 ε–δ 定义？', options: ['ε–δ 定义', '连续性定义'], answer: [0], explanation: '解析',
    });
    const multiple = await repo.saveQuizQuestion(project.id, created.quizId, {
      type: 'multiple', prompt: '原始多选：哪些是必要条件？', options: ['极限存在', '有定义', '可导'], answer: [0, 1], explanation: '解析',
    });
    const boolean = await repo.saveQuizQuestion(project.id, created.quizId, {
      type: 'boolean', prompt: '连续一定可导。', options: ['正确', '错误'], answer: [1], explanation: '解析',
    });
    let bestAttempt;
    let latestAttempt;
    for (let number = 1; number <= 22; number += 1) {
      clock += 60_000;
      const answers =
        number === 1
          ? { [single.id]: [0], [multiple.id]: [0, 1], [boolean.id]: [1] }
          : number <= 21
            ? { [single.id]: [1], [multiple.id]: [0, 1], [boolean.id]: [1] }
            : { [single.id]: [1], [multiple.id]: [0], [boolean.id]: [1] };
      const attempt = await repo.submitQuiz(project.id, created.quizId, answers);
      if (number === 1) bestAttempt = attempt;
      if (number === 22) latestAttempt = attempt;
    }
    assert.ok(bestAttempt && latestAttempt);
    assert.equal(bestAttempt.score, 3);
    assert.equal(latestAttempt.score, 1);
    // 直接读原始保留行核对裁剪事实
    const rows = await db.all<{ id: string }>(
      'SELECT id FROM quiz_submissions WHERE project_id=? AND quiz_id=?',
      [project.id, created.quizId],
    );
    assert.equal(rows.length, 20, '22 次提交只保留 20 行');
    assert.equal(rows.some((row) => row.id === bestAttempt.id), true, '早期最佳被保留');
    assert.equal(rows.some((row) => row.id === latestAttempt.id), true);

    // 提交后改题干与删除多选题：本周错题仍须来自提交时快照。
    await repo.saveQuizQuestion(project.id, created.quizId, {
      id: single.id,
      type: 'single', prompt: '修改后的当前题干，不应出现在历史错题里', options: ['新对', '新错'], answer: [0], explanation: '新解析',
    });
    await repo.deleteQuizQuestion(project.id, created.quizId, multiple.id);
    clock = local(2026, 12, 16, 18, 25);
    const insights = await repo.getLearningInsights();
    assert.equal(insights.quiz.retainedAttemptsInRange, 20);
    assert.equal(insights.quiz.quizCount, 1, '上周测验没有本周期作答，不列入');
    assert.equal(insights.quiz.historyTruncated, true);
    assert.equal(insights.quiz.answeredQuestions, 60);
    assert.equal(insights.quiz.correctAnswers, 40);
    assert.deepEqual(insights.quiz.accuracy, { numerator: 40, denominator: 60, percent: 67 });
    assert.equal(insights.quiz.quizzes.length, 1);
    const quiz = insights.quiz.quizzes[0];
    assert.equal(quiz.quizId, created.quizId);
    assert.equal(quiz.attemptCount, 22);
    assert.equal(quiz.retainedCount, 20);
    assert.equal(quiz.historyIncomplete, true);
    assert.equal(quiz.retainedAttemptsInRange, 20);
    assert.equal(quiz.latest.number, 22);
    assert.equal(quiz.latest.score, 1);
    assert.equal(quiz.latest.total, 3);
    assert.equal(quiz.latest.percent, 33);
    assert.equal(quiz.best.number, 1);
    assert.equal(quiz.best.score, 3);
    assert.equal(quiz.best.percent, 100);
    assert.equal(insights.quiz.errorFocusTotal, 2);
    const [singleFocus, multiFocus] = insights.quiz.errorFocus;
    assert.equal(singleFocus.questionId, single.id);
    assert.equal(singleFocus.prompt, '原始单选：哪个是 ε–δ 定义？', '不改读当前已编辑题干');
    assert.equal(singleFocus.wrongCount, 19);
    assert.equal(singleFocus.seenCount, 20);
    assert.deepEqual(singleFocus.wrongSelections, [{ label: 'B. 连续性定义', count: 19 }]);
    assert.equal(singleFocus.typeLabel, '单选');
    assert.equal(multiFocus.questionId, multiple.id);
    assert.equal(multiFocus.prompt, '原始多选：哪些是必要条件？', '当前题目已删除，快照仍在');
    assert.equal(multiFocus.wrongCount, 1);
    assert.deepEqual(multiFocus.wrongSelections, [{ label: 'A. 极限存在', count: 1 }]);
    assert.equal(multiFocus.correctAnswerLabel, 'A. 极限存在、B. 有定义');
    assert.equal(multiFocus.typeLabel, '多选');
  } finally {
    await db.close?.();
  }
});
