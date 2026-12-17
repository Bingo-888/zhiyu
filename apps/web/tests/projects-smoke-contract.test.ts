import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const smoke = readFileSync(
  new URL('../scripts/projects-smoke.mjs', import.meta.url),
  'utf8',
);

test('项目冒烟在空标题校验后等待下一帧焦点恢复再断言', () => {
  const validation = smoke.slice(
    smoke.indexOf("await fieldError.waitFor()"),
    smoke.indexOf("await titleInput.fill('线性代数')"),
  );
  assert.match(
    validation,
    /await page\.waitForFunction\([\s\S]*?document\.activeElement\?\.id === 'project-title'[\s\S]*?timeout: 2000[\s\S]*?\);/,
  );
  assert.match(
    validation,
    /assert\.equal\(await titleInput\.evaluate\(\(node\) => node === document\.activeElement\), true\)/,
  );
});
