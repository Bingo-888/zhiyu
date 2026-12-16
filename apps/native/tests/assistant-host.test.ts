import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const appSource = readFileSync(new URL('../src/app.tsx', import.meta.url), 'utf8');

test('原生 AI 助手只有一个稳定宿主，响应式表面变化不改变组件身份', () => {
  const sites = [...appSource.matchAll(/<\s*AssistantPanel\b/g)];
  assert.equal(sites.length, 1, 'docked 与 modal 不能各挂载一个 AssistantPanel');
  const start = sites[0]!.index!;
  const condition = appSource.slice(Math.max(0, start - 140), start);
  const element = appSource.slice(start, appSource.indexOf('/>', start) + 2);
  assert.match(condition, /page === '项目' && active && repo && \(/);
  assert.doesNotMatch(condition, /assistantDocked/);
  assert.match(element, /key=\{`assistant-\$\{active\.id\}`\}/);
  assert.match(element, /surface=\{assistantViewport\.surface\}/);
  assert.doesNotMatch(element, /key=\{`(?:docked|modal)-/);
  assert.doesNotMatch(element, /assistantDocked\s*&&/);
});
