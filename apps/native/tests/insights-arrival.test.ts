import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createInsightsOrigin,
  createInsightsSession,
  insightsBackTarget,
  insightsReturnState,
  restoredInsightsEntryKey,
} from '../src/insights-session.ts';
import {
  INSIGHTS_RESTORE_MISSING_MESSAGE,
  insightEntryAccessibilityLabel,
} from '../src/insights-copy.ts';

const read = (name: string) =>
  readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('原生复盘会话：保存合法条目键与非负滚动，仅同项目顶层返回复盘', () => {
  assert.equal(createInsightsSession({ entryKey: '', scrollY: 120 }), null);
  const session = createInsightsSession({ entryKey: 'card:c-1', scrollY: 235.6 });
  assert.deepEqual(session, { entryKey: 'card:c-1', scrollY: 236 });
  assert.deepEqual(createInsightsSession({ entryKey: 'quiz:q-1', scrollY: -20 }), {
    entryKey: 'quiz:q-1',
    scrollY: 0,
  });
  assert.deepEqual(createInsightsSession({ entryKey: 'error:e-1', scrollY: Number.NaN }), {
    entryKey: 'error:e-1',
    scrollY: 0,
  });

  assert.equal(createInsightsOrigin('', session), null);
  assert.equal(createInsightsOrigin('p-1', null), null);
  const origin = createInsightsOrigin('p-1', session);
  assert.ok(origin);
  assert.equal(insightsBackTarget(origin, 'p-1'), 'insights');
  assert.equal(insightsBackTarget(origin, 'p-2'), 'list');
  assert.equal(insightsBackTarget(origin, null), 'list');
  assert.equal(insightsBackTarget(null, 'p-1'), 'list');
  assert.deepEqual(insightsReturnState(origin), { entryKey: 'card:c-1', scrollY: 236 });

  assert.equal(restoredInsightsEntryKey(['card:c-1', 'quiz:q-1'], 'card:c-1'), 'card:c-1');
  assert.equal(restoredInsightsEntryKey(['quiz:q-1'], 'card:c-1'), null);
  assert.equal(restoredInsightsEntryKey(['card:c-1'], ''), null);
});

test('原生复盘条目无障碍标签与缺失提示文案准确且克制', () => {
  assert.equal(INSIGHTS_RESTORE_MISSING_MESSAGE, '原来的复盘条目已不在当前列表中');
  assert.equal(
    insightEntryAccessibilityLabel('定位到卡片', '条件概率的定义'),
    '定位到卡片「条件概率的定义」',
  );
  assert.equal(insightEntryAccessibilityLabel('定位到测验', '   '), '定位到测验');
  const longText = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十';
  assert.equal(
    insightEntryAccessibilityLabel('定位到题目', longText),
    `定位到题目「${Array.from(longText).slice(0, 28).join('')}…」`,
  );
});

test('App 与 NativeInsights 接线保持只读、复用 searchLanding 并清理复盘返回来源', () => {
  const app = read('app.tsx');
  const insights = read('insights.tsx');

  assert.match(app, /function openInsightsEntry\(target: InsightEntryTarget\)/);
  assert.match(app, /setInsightsOrigin\(createInsightsOrigin\(project\.id, session\)\);/);
  assert.match(app, /setSearchLanding\(\{\s*projectId: project\.id,\s*destination: target\.destination,\s*arrival: target\.arrival,\s*\}\);/);
  assert.match(app, /if \(savedInsights && insightsBackTarget\(savedInsights, active\?\.id\) === 'insights'\)/);
  assert.match(app, /setInsightsRestore\(returned\);\s*open\(undefined\);\s*setInsightsOpen\(true\);[\s\S]*?void loadInsights\(repo, 'refresh'\);/);
  assert.match(app, /onOpenEntry=\{openInsightsEntry\}/);
  assert.match(app, /restore=\{insightsRestore\}/);
  assert.match(app, /onRestoreScroll=\{restoreWorkspaceScroll\}/);
  assert.match(app, /onRestoreSettled=\{\(\) => setInsightsRestore\(null\)\}/);

  assert.match(insights, /insightAttentionTarget/);
  assert.match(insights, /insightQuizTarget/);
  assert.match(insights, /insightErrorFocusTarget/);
  assert.match(insights, /variant="text"/);
  assert.match(insights, /restoredInsightsEntryKey\(availableEntryKeys, restore\.entryKey\)/);
  assert.match(insights, /INSIGHTS_RESTORE_MISSING_MESSAGE/);
  assert.match(insights, /focusable=\{headingFocusable\}/);
});
