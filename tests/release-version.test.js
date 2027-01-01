import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from '@babel/parser';
import postcss from 'postcss';

const root = process.cwd();
const text = (relativePath) => readFileSync(join(root, relativePath), 'utf8');
const json = (relativePath) => JSON.parse(text(relativePath));

test('0.16.2 发布版本在 workspace 包与原生发布元数据中保持一致', () => {
  const version = json('package.json').version;
  assert.equal(version, '0.16.2');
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
  assert.equal(versionCode, 27, `Android versionCode 未随 0.16.2 递增：${versionCode}`);
});

test('0.16.2 发布文档、验收门禁与 CI 入口一致', () => {
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.16\.2$/m);
  assert.match(changelog, /^## 0\.16\.1$/m);
  assert.match(changelog, /^## 0\.16\.0$/m);
  assert.match(changelog, /^## 0\.15\.0$/m);
  assert.match(changelog, /^## 0\.14\.0$/m);
  assert.match(changelog, /^## 0\.13\.0$/m);
  const plan = text('docs/agents/plan-0.16.2.md');
  assert.match(plan, /0\.16\.2/);
  const release = text('docs/agents/release-0.16.2.md');
  assert.match(release, /0\.16\.2/);
  assert.match(release, /验收/);
  const pkg = json('package.json');
  for (const script of [
    'test:web:search',
    'test:web:review-undo',
    'test:web:backup',
    'test:web:provenance',
    'acceptance:web',
    'audit:ui',
  ]) {
    assert.ok(pkg.scripts[script], `根脚本缺少 ${script}`);
  }
  const acceptance = text('apps/web/scripts/acceptance.mjs');
  for (const smoke of [
    'smoke',
    'foundation-smoke',
    'projects-smoke',
    'workspace-smoke',
    'outline-smoke',
    'sources-smoke',
    'cards-smoke',
    'quizzes-smoke',
    'assistant-smoke',
    'settings-smoke',
    'reader-shell-smoke',
    'ai-smoke',
    'today-review-smoke',
    'excerpts-smoke',
    'insights-smoke',
    'search-smoke',
    'backup-smoke',
    'provenance-smoke',
    'review-undo-smoke',
  ]) {
    assert.match(acceptance, new RegExp(smoke.replaceAll('-', '\\-')), `验收入口缺少 ${smoke}`);
  }
  for (const workflow of ['.github/workflows/build.yml', '.github/workflows/release.yml']) {
    assert.match(text(workflow), /pnpm acceptance:web/);
  }
  assert.match(text('.github/workflows/build.yml'), /zhiyu-web-acceptance/);
  assert.match(text('.github/workflows/build.yml'), /native-android/);
  assert.match(text('.github/workflows/build.yml'), /native-windows/);
  assert.match(text('.github/workflows/release.yml'), /release-web-acceptance/);
  const adrFiles = readdirSync(join(root, 'docs/agents/adr')).filter((file) =>
    file.startsWith('0024-'),
  );
  assert.equal(adrFiles.length, 1, '应存在一条 0024 ADR 记录 0.14.0 清理取舍');
  assert.match(text('docs/agents/adr/0025-today-review-rounds.md'), /buildTodayReviewRound/);
  assert.match(text('docs/agents/adr/0026-insights-entry-arrival-and-return.md'), /insightAttentionTarget/);
});

test('旧技术栈冗余代码已移除且仍在使用的模块留有唯一实现', () => {
  for (const legacy of [
    'src',
    'desktop',
    'android',
    'public',
    'branding',
    'dist-debug',
    'index.html',
    'vite.config.js',
    'capacitor.config.json',
    'package-lock.json',
    'scripts/android.mjs',
    'scripts/smoke.mjs',
    'scripts/ui-audit.mjs',
    'scripts/workspace-smoke.mjs',
    'docs/agents/implementation.md',
  ]) {
    assert.equal(existsSync(join(root, legacy)), false, `遗留路径仍存在：${legacy}`);
  }
  const pkg = json('package.json');
  for (const script of [
    'dev',
    'build',
    'desktop',
    'package:windows',
    'android:sync',
    'package:android',
    'test:ui',
    'test:ui:electron',
    'audit:ui:legacy',
  ]) {
    assert.equal(pkg.scripts[script], undefined, `旧脚本仍存在：${script}`);
  }
  assert.ok(existsSync(join(root, 'apps/web/app/lib/cover-engine.js')));
  assert.ok(existsSync(join(root, 'reader/toc.js')));
  assert.match(text('apps/web/app/lib/materials.ts'), /\.\/cover-engine\.js/);
  assert.match(text('reader/text-extract.js'), /\.\/toc\.js/);
  assert.equal(text('THIRD-PARTY.md').includes('Electron'), false);
  assert.equal(text('THIRD-PARTY.md').includes('Capacitor'), false);
  assert.match(text('pnpm-workspace.yaml'), /sharp: true/);
});

const sourceRoots = [
  'apps/web/app',
  'apps/web/scripts',
  'apps/web/tests',
  'apps/native/src',
  'apps/native/tests',
  'packages/design/src',
  'packages/design/tests',
  'packages/appearance/src',
  'packages/appearance/tests',
  'packages/storage/src',
  'packages/storage/tests',
  'reader',
  'scripts',
  'tests',
];
const skipDirs = new Set([
  'node_modules',
  '.next',
  '.turbo',
  'build',
  '__pycache__',
  'reader-dist',
  'fixtures',
]);
const scriptExtensions = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx']);

function collectSources(dir, files = []) {
  const absolute = join(root, dir);
  if (!existsSync(absolute)) return files;
  const stats = statSync(absolute);
  if (stats.isDirectory()) {
    for (const entry of readdirSync(absolute)) {
      if (skipDirs.has(entry)) continue;
      collectSources(join(dir, entry), files);
    }
  } else {
    files.push(dir);
  }
  return files;
}

test('活跃源码、测试与验收脚本保持零注释', () => {
  const files = sourceRoots.flatMap((dir) => collectSources(dir));
  let codeFiles = 0;
  let styleFiles = 0;
  for (const file of files) {
    const extension = file.slice(file.lastIndexOf('.'));
    if (scriptExtensions.has(extension)) {
      codeFiles += 1;
      const source = readFileSync(join(root, file), 'utf8');
      const plugins = ['.ts', '.tsx'].includes(extension)
        ? ['typescript', 'jsx', 'importAttributes']
        : ['jsx', 'importAttributes'];
      const ast = parse(source, {
        sourceType: 'unambiguous',
        errorRecovery: false,
        plugins,
      });
      const comments = (ast.comments ?? [])
        .map((comment) => comment.value.trim())
        .filter((value) => !/^turbopackIgnore\s*:\s*true$/.test(value));
      assert.deepEqual(comments, [], `${file} 含注释：${comments.map((value) => value.slice(0, 60)).join(' | ')}`);
    } else if (extension === '.css') {
      styleFiles += 1;
      const rootNode = postcss.parse(readFileSync(join(root, file), 'utf8'));
      let comments = 0;
      rootNode.walkComments(() => {
        comments += 1;
      });
      assert.equal(comments, 0, `${file} 含 ${comments} 处 CSS 注释`);
    }
  }
  assert.ok(codeFiles > 100, `应扫描到活跃代码文件，实际 ${codeFiles}`);
  assert.ok(styleFiles >= 6, `应扫描到样式文件，实际 ${styleFiles}`);
});
