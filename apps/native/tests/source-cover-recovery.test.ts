import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const nativeSource = readFileSync(
  new URL('../src/sources-section.tsx', import.meta.url),
  'utf8',
);
const readyCover = nativeSource.slice(
  nativeSource.indexOf('function ReadyCover'),
  nativeSource.indexOf('function SourceCover'),
);

test('原生 ready 封面的读取或解码失败走重新生成，再重新读取新封面', () => {
  assert.match(readyCover, /sourceCoverImageError\(state\)/);
  assert.match(readyCover, /await onRegenerate\(\)/);
  assert.match(readyCover, /setAttempt\(\(value\) => value \+ 1\)/);
  assert.match(nativeSource, /await generate\(repo, projectId, source\);\s*await refreshWorkspace\(\)/);
  assert.doesNotMatch(readyCover, /actionLabel=\{state === 'load-error' \? '重试加载'/);
});
