import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(process.cwd());
const text = (relativePath) =>
  readFileSync(join(root, relativePath), 'utf8');
const json = (relativePath) => JSON.parse(text(relativePath));

test('0.6.1 发布版本在 workspace 包与原生发布元数据中保持一致', () => {
  const version = json('package.json').version;
  assert.equal(version, '0.6.1');
  for (const manifest of [
    'apps/web/package.json',
    'apps/native/package.json',
    'packages/design/package.json',
    'packages/appearance/package.json',
    'packages/storage/package.json',
  ]) {
    assert.equal(json(manifest).version, version, manifest);
  }
  assert.match(
    text('apps/native/windows/turso/Cargo.toml'),
    new RegExp(`version\\s*=\\s*"${version.replaceAll('.', '\\.')}"`),
  );
  assert.match(
    text('apps/native/windows/turso/Cargo.lock'),
    new RegExp(`name = "zhiyu_turso"\\r?\\nversion = "${version.replaceAll('.', '\\.')}"`),
  );
  assert.match(text('apps/native/android/app/build.gradle'), /versionName releaseVersion/);
  const versionCode = Number(
    /versionCode\s+(\d+)/.exec(text('apps/native/android/app/build.gradle'))?.[1],
  );
  assert.ok(versionCode >= 12, `Android versionCode 未递增：${versionCode}`);
});

test('发布说明、README、ADR 与 CI 都指向 0.6.1 验收入口', () => {
  const readme = text('README.md');
  assert.match(readme, /0\.6\.1/);
  assert.match(readme, /pnpm acceptance:web/);
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.6\.1/m);
  const ui = text('docs/agents/ui.md');
  assert.match(ui, /知屿 0\.6\.1/);
  assert.match(ui, /#69/);
  assert.match(ui, /acceptance:web/);
  const adrFiles = readdirSync(join(root, 'docs/agents/adr')).filter((file) =>
    file.startsWith('0013-'),
  );
  assert.equal(adrFiles.length, 1, '应存在一条 0013 ADR 记录最终动效与验收取舍');
  const adr = text(join('docs/agents/adr', adrFiles[0]));
  assert.match(adr, /共享令牌/);
  assert.match(adr, /不新增.*动画库/);
  assert.match(adr, /0007/);
  assert.match(text('.github/workflows/build.yml'), /pnpm acceptance:web/);
  assert.match(text('.github/workflows/release.yml'), /pnpm acceptance:web/);
  assert.match(text('.github/workflows/build.yml'), /zhiyu-web-acceptance/);
  assert.match(text('.github/workflows/build.yml'), /native-android/);
  assert.match(text('.github/workflows/build.yml'), /native-windows/);
  const releaseNotes = text('docs/agents/release-0.6.1.md');
  assert.match(releaseNotes, /验收结论/);
  assert.match(releaseNotes, /未解决 blocker/);
});
