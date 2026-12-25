import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  formatUpcomingDue,
  type TodayReviewItem,
  type TodayReviewQueue,
} from '@zhiyu/storage';
import {
  todayCueCopy,
  todayEmptyCopy,
  todayReviewSummary,
} from '../src/today-cue.ts';

const now = new Date(2026, 11, 18, 9, 0, 0).getTime();

function makeQueue(overrides: Partial<TodayReviewQueue> = {}): TodayReviewQueue {
  return {
    now,
    items: [],
    totalDue: 0,
    reviewCount: 0,
    newCount: 0,
    projectCount: 0,
    projects: [],
    nextDue: null,
    upcomingCount: 0,
    pausedCount: 0,
    cardCount: 0,
    ...overrides,
  };
}

function makeItem(
  id: string,
  projectId: string,
  projectTitle: string,
  bucket: 'review' | 'new',
  extra: Partial<TodayReviewItem> = {},
): TodayReviewItem {
  const bucketLabel: TodayReviewItem['bucketLabel'] = bucket === 'new' ? '新卡片' : '待复习';
  return {
    id,
    projectId,
    projectTitle,
    deckId: `${projectId}-deck`,
    deckTitle: '牌组',
    front: `正面 ${id}`,
    back: `背面 ${id}`,
    schedule: {} as TodayReviewItem['schedule'],
    bucket,
    bucketLabel,
    dueAt: now - 60_000,
    createdAt: now - 120_000,
    ...extra,
  };
}

test('有到期卡片时今日提示给出总量、复习构成、项目数和按项目分布', () => {
  const queue = makeQueue({
    totalDue: 5,
    reviewCount: 3,
    newCount: 2,
    projectCount: 2,
    projects: [
      { projectId: 'a', projectTitle: '线性代数', dueCount: 3, reviewCount: 2, newCount: 1 },
      { projectId: 'b', projectTitle: '英语精读', dueCount: 2, reviewCount: 1, newCount: 1 },
    ],
  });
  assert.deepEqual(todayCueCopy(queue), {
    due: true,
    eyebrow: '今日复习',
    title: '有 5 张卡片等你复习',
    detail: '待复习 3 张 · 新卡片 2 张 · 来自 2 个项目',
  });

  assert.equal(
    todayCueCopy(
      makeQueue({ totalDue: 2, reviewCount: 0, newCount: 2, projectCount: 1 }),
    ).detail,
    '新卡片 2 张 · 来自 1 个项目',
  );
  assert.equal(
    todayCueCopy(
      makeQueue({ totalDue: 2, reviewCount: 2, newCount: 0, projectCount: 1 }),
    ).detail,
    '待复习 2 张 · 来自 1 个项目',
  );
});

test('零到期提示分别解释没有卡片、下一次到期、全部暂停与已排好', () => {
  const empty = todayCueCopy(makeQueue());
  assert.equal(empty.due, false);
  assert.equal(empty.title, '今天没有到期卡片');
  assert.match(empty.detail, /还没有抽认卡/);

  const nextAt = new Date(2026, 11, 19, 9, 0, 0).getTime();
  assert.equal(formatUpcomingDue(nextAt, now), '明天 09:00');
  const upcoming = todayCueCopy(
    makeQueue({
      cardCount: 4,
      upcomingCount: 3,
      pausedCount: 1,
      nextDue: { at: nextAt, projectId: 'a', projectTitle: '线性代数' },
    }),
  );
  assert.equal(upcoming.title, '今天没有到期卡片');
  assert.equal(
    upcoming.detail,
    '下一次到期：线性代数 · 明天 09:00；另有 1 张卡片已暂停。',
  );

  const paused = todayCueCopy(makeQueue({ cardCount: 3, pausedCount: 3 }));
  assert.equal(
    paused.detail,
    '当前 3 张卡片都处于暂停状态；恢复后会重新进入今日复习。',
  );

  const scheduled = todayCueCopy(
    makeQueue({ cardCount: 2, upcomingCount: 2 }),
  );
  assert.equal(
    scheduled.detail,
    '所有卡片都已安排下次复习，到期的卡片会出现在这里。',
  );
});

test('专注今日复习的空态文案与下一次到期格式一致', () => {
  assert.deepEqual(todayEmptyCopy(makeQueue()), {
    title: '还没有可复习的卡片',
    description: '在项目中创建牌组任务点并添加抽认卡后，到期的卡片会汇总到这里。',
  });

  const nextAt = new Date(2026, 11, 20, 8, 30, 0).getTime();
  assert.equal(formatUpcomingDue(nextAt, now), '12月20日 08:30');
  assert.deepEqual(
    todayEmptyCopy(
      makeQueue({
        cardCount: 3,
        pausedCount: 1,
        nextDue: { at: nextAt, projectId: 'a', projectTitle: '概率论' },
      }),
    ),
    {
      title: '下一次复习已排好',
      description: '《概率论》将在12月20日 08:30到期。另有 1 张卡片处于暂停状态。',
    },
  );

  assert.deepEqual(
    todayEmptyCopy(makeQueue({ cardCount: 2, pausedCount: 2 })),
    {
      title: '卡片都已暂停',
      description: '共有 2 张卡片处于暂停状态，恢复后会重新进入复习队列。',
    },
  );

  assert.deepEqual(
    todayEmptyCopy(makeQueue({ cardCount: 2, upcomingCount: 2 })),
    {
      title: '今天没有到期卡片',
      description: '所有卡片都已安排下次复习，到期的卡片会出现在这里。',
    },
  );
});

test('完成摘要按实际完成的卡片统计复习与新卡数量并汇总项目分布', () => {
  const items = [
    makeItem('c1', 'a', '线性代数', 'review'),
    makeItem('c2', 'b', '英语精读', 'new'),
    makeItem('c3', 'a', '线性代数', 'review'),
    makeItem('c4', 'c', '概率论', 'new'),
    makeItem('c5', 'b', '英语精读', 'review'),
  ];
  const summary = todayReviewSummary(items);
  assert.equal(summary.total, 5);
  assert.equal(summary.reviewCount, 3);
  assert.equal(summary.newCount, 2);
  assert.deepEqual(summary.origins, [
    { projectId: 'a', projectTitle: '线性代数', count: 2 },
    { projectId: 'b', projectTitle: '英语精读', count: 2 },
    { projectId: 'c', projectTitle: '概率论', count: 1 },
  ]);
  assert.deepEqual(todayReviewSummary([]), {
    total: 0,
    reviewCount: 0,
    newCount: 0,
    origins: [],
  });
});

test('原生 App 并发读取今日队列并独立保留错误重试与刷新路径', () => {
  const appSource = readFileSync(new URL('../src/app.tsx', import.meta.url), 'utf8');
  assert.match(appSource, /targetRepo\.getTodayReviewQueue\(\)/);
  assert.match(
    appSource,
    /void loadTodayQueue\(handle\.repo, 'initial'\);\s*void loadInsights\(handle\.repo, 'initial'\);\s*const \[auxResult\] = await Promise\.allSettled\(\[\s*refreshAux\(handle\.repo\),\s*loadProjectOverviews\(handle\.repo, 'initial'\),\s*\]\)/,
  );
  assert.match(
    appSource,
    /const refreshProjectData = useCallback\([\s\S]*?void loadProjectOverviews\(targetRepo, 'refresh'\);\s*void loadTodayQueue\(targetRepo, 'refresh'\);/,
  );

  assert.doesNotMatch(appSource, /void loadProjectOverviews\(repo, 'refresh'\)/);
  assert.ok(
    [...appSource.matchAll(/refreshProjectData\(repo\);/g)].length >= 5,
    '写入成功与返回项目列表后应同时刷新 overviews 与 todayQueue',
  );
  assert.match(
    appSource,
    /const exitTodayReview = useCallback\(\(\) => \{[\s\S]*?if \(reviewPendingRef\.current\) return;[\s\S]*?setOverviews\(\[\]\);[\s\S]*?void loadProjectOverviews\(repo, 'initial'\);[\s\S]*?void loadTodayQueue\(repo, 'refresh'\);/,
  );
  assert.match(
    appSource,
    /const handleReviewPending = useCallback\(\(pending: boolean\) => \{\s*reviewPendingRef\.current = pending;/,
  );
  assert.match(
    appSource,
    /function navigate\(next: typeof page\) \{[\s\S]*?if \(provenanceReadingRef\.current\) return;[\s\S]*?if \(reviewPendingRef\.current\) return;/,
  );
  assert.match(appSource, /if \(next === page\) \{\s*if \(next !== '项目'\) return;[\s\S]*?if \(todaySession\) \{[\s\S]*?exitTodayReview\(\);\s*return;/);
  assert.match(appSource, /if \(todaySession\) exitTodayReview\(\);\s*setPage\(next\);/);
  assert.match(appSource, /variant=\{hasTodayDue \? 'secondary' : 'primary'\}/);
  assert.match(
    appSource,
    /!\(page === '项目' && \(active \|\| todaySession \|\| insightsOpen \|\| searchOpen\)\)/,
  );
  assert.match(appSource, /todaySession && repo \? \(\s*<NativeTodayReview/);
  assert.match(appSource, /onRetryToday=\{retryToday\}/);
  assert.match(appSource, /onStartToday=\{startTodayReview\}/);
  assert.match(appSource, /onPendingChange=\{handleReviewPending\}/);
});

test('项目列表今日提示在已有项目时展示唯一主操作与独立行内错误', () => {
  const source = readFileSync(
    new URL('../src/projects-section.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /const showToday = status === 'ready' && overviews\.length > 0;/);
  assert.match(source, /无法读取今日复习：\{todayError\}/);
  assert.match(source, /label="重试今日复习"/);
  assert.match(source, /label="开始今日复习"[\s\S]*?variant="primary"/);
  assert.match(source, /todayCueCopy\(queue\)/);
  assert.match(source, /queue\.projects\.map\(\(row\) => \(\s*<Badge/);
  assert.match(
    source,
    /\{errorBanner\}\s*\{todayRegion\}\s*\{insightsRegion\}\s*\{searchRegion\}\s*\{content\}/,
  );
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test('原生今日复习专注会话使用快照、FSRS 评分与四档防重，并保留返回和清理', () => {
  const source = readFileSync(
    new URL('../src/today-review.tsx', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(source, /getTodayReviewQueue/);
  assert.match(source, /useState\(\(\) => buildTodayReviewRound\(queue\.items\)\)/);
  assert.match(source, /const total = snapshot\.length/);
  assert.match(source, /另有 \$\{deferredCount\} 张到期卡片未纳入/);
  assert.match(source, /function notifyPending\(pending: boolean\) \{\s*try \{\s*onPendingChange\?\.\(pending\);\s*\} catch \{/);
  assert.match(source, /notifyPending\(true\)/);
  assert.match(source, /notifyPending\(false\)/);
  assert.match(source, /repo\.reviewCard\(current\.projectId, current\.id, rating\)/);
  assert.match(source, /if \(!current \|\| busyRef\.current \|\| provenanceLockRef\.current\) return;/);
  assert.match(source, /STORED_FSRS_GRADES/);
  assert.match(source, /storedReviewChoices\(current, now\)/);
  assert.match(source, /storedIntervalLabel\(choices\[grade\]\.card\.due, now\)/);
  assert.match(source, /label=\{current\.bucketLabel\}/);
  assert.match(
    source,
    /来自项目「\{current\.projectTitle\}」· 牌组「\{current\.deckTitle\}」/,
  );
  assert.match(source, /本轮今日复习完成/);
  assert.match(source, /评分已保存，下次复习已排好。/);
  assert.match(source, /依据：\{current\.basis\}/);
  assert.match(source, /当前卡片和答案已保留，请重试。/);
  assert.match(source, /label: '重试保存'|'重试保存'/);
  assert.match(source, /label="返回项目"|'返回项目'/);
  assert.match(source, /accessibilityRole="progressbar"/);
  assert.match(source, /accessibilityLiveRegion="polite"/);
  assert.match(source, /focusNativeView\(showAnswerButtonRef\.current\)/);
  assert.match(source, /focusNativeView\(goodButtonRef\.current\)/);
  assert.match(source, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(source, /onExit\(\);\s*return true;/);
  assert.match(source, /return \(\) => subscription\.remove\(\);/);
  assert.match(source, /if \(effective\.reduced \|\| effective\.durations\.enter <= 0/);
  assert.match(source, /animationRef\.current\?\.stop\(\)/);
  assert.match(source, /clearSwapFallback\(\)/);
  assert.match(source, /已完成牌组任务点/);
  assert.match(source, /todayReviewSummary\(snapshot\.slice\(0, progressDone\)\)/);
  assert.match(source, /repo\.undoLastReview\(/);
  assert.match(source, /pendingUndo\.submittedCursor === cursor - 1/);
  assert.match(source, /list\.filter\(\(item\) => item\.id !== restoredId\)/);
  assert.match(source, /explicitFocusRef\.current/);
  assert.match(source, /todayEmptyCopy\(queue\)/);
  assert.doesNotMatch(source, /ErrorState|loadError|onRetryLoad/);
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});
