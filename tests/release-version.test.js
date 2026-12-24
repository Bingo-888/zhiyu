import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(process.cwd());
const text = (relativePath) =>
  readFileSync(join(root, relativePath), 'utf8');
const json = (relativePath) => JSON.parse(text(relativePath));

test('0.13.0 发布版本在 workspace 包与原生发布元数据中保持一致', () => {
  const version = json('package.json').version;
  assert.equal(version, '0.13.0');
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
  assert.equal(versionCode, 22, `Android versionCode 未随 0.13.0 递增：${versionCode}`);
});

test('发布说明、README、ADR 与 CI 都指向 0.7.0 验收入口', () => {
  const readme = text('README.md');
  assert.match(readme, /0\.6\.2/);
  assert.match(readme, /0\.7\.0/);
  assert.doesNotMatch(readme, /^## 0\.6\.1/m, 'README 当前开发入口仍停留在 0.6.1');
  assert.match(readme, /pnpm acceptance:web/);
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.6\.2/m);
  assert.match(changelog, /^## 0\.6\.1/m, '0.6.1 应作为历史版本保留');
  const ui = text('docs/agents/ui.md');
  assert.match(ui, /知屿 0\.7\.0/);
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
  const releaseNotes = text('docs/agents/release-0.6.2.md');
  assert.match(releaseNotes, /验收记录/);
  assert.match(releaseNotes, /发布流程/);
  assert.match(releaseNotes, /v0\.6\.2/);
  const currentReleaseNotes = text('docs/agents/release-0.7.0.md');
  assert.match(currentReleaseNotes, /0\.7\.0/);
  assert.match(currentReleaseNotes, /验收记录/);
  assert.match(currentReleaseNotes, /切片 4/);
  assert.doesNotMatch(readme, /^## 0\.7\.0 开发中/m, 'README 当前发布入口不应仍标为开发中');
  assert.match(changelog, /^## 0\.7\.0$/m);
  assert.match(text('docs/agents/release-0.6.1.md'), /0\.6\.1 发布前验收结论/);
});

test('0.8.0 文档、备份专项冒烟与 CI 入口保持一致', () => {
  const readme = text('README.md');
  assert.match(readme, /^## 0\.8\.0：本地整库备份与向前恢复/m);
  assert.match(readme, /ADR 0018/);
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.8\.0/m);
  const notes = text('docs/agents/release-0.8.0.md');
  assert.match(notes, /0\.8\.0/);
  assert.match(notes, /backup-smoke/);
  assert.match(notes, /原生.*后续切片/);
  assert.match(text('apps/web/scripts/acceptance.mjs'), /backup-smoke/);
  assert.match(text('package.json'), /test:web:backup/);
  assert.match(text('.github/workflows/build.yml'), /pnpm acceptance:web/);
  assert.match(text('.github/workflows/release.yml'), /pnpm acceptance:web/);
});

test('0.8.1 加固记录保留 0.8.0 边界并锁定对抗回归', () => {
  const notes = text('docs/agents/release-0.8.1.md');
  assert.match(notes, /BWA-01/);
  assert.match(notes, /BWA-02/);
  assert.match(notes, /零字节/);
  assert.match(notes, /SPA/);
  assert.match(text('docs/CHANGELOG.md'), /^## 0\.8\.1/m);
  assert.match(text('README.md'), /^## 0\.8\.1：/m);
  assert.match(text('packages/storage/tests/backup-empty-managed-file.test.ts'), /BACKUP_EMPTY_MANAGED_FILE/);
  assert.match(text('apps/web/scripts/backup-smoke.mjs'), /zero-source\.zybk/);
});

test('0.9.0 出处回查文档、专项冒烟与 CI 入口保持一致', () => {
  const readme = text('README.md');
  assert.match(readme, /^## 0\.9\.0：从复习卡片回到原文/m);
  assert.match(readme, /ADR 0019/);
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.9\.0/m);
  const notes = text('docs/agents/release-0.9.0.md');
  assert.match(notes, /0\.9\.0/);
  assert.match(notes, /provenance-smoke/);
  assert.match(notes, /原生.*后续切片/);
  const adr = text('docs/agents/adr/0019-review-card-provenance-lookup.md');
  assert.match(adr, /只读/);
  assert.match(adr, /sourceAnnotationId/);
  assert.match(text('apps/web/scripts/acceptance.mjs'), /provenance-smoke/);
  assert.match(text('package.json'), /test:web:provenance/);
  assert.match(text('apps/web/scripts/provenance-smoke.mjs'), /data-provenance-action/);
  assert.equal(
    (text('apps/web/scripts/provenance-smoke.mjs').match(/from '\.artifacts|from "\.artifacts|readFileSync\([^)]*\.artifacts/g) ?? []).length,
    0,
    'provenance smoke must be self-contained',
  );
});

test('0.10.0 单步撤回文档、专项冒烟与 CI 入口保持一致', () => {
  const readme = text('README.md');
  assert.match(readme, /^## 0\.10\.0：只撤回刚提交的那一次评分/m);
  assert.match(readme, /ADR 0020/);
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.10\.0/m);
  const notes = text('docs/agents/release-0.10.0.md');
  assert.match(notes, /0\.10\.0/);
  assert.match(notes, /review-undo-smoke/);
  assert.match(notes, /原生.*后续切片/);
  const adr = text('docs/agents/adr/0020-single-step-review-undo.md');
  assert.match(adr, /不可逆推|不调用反向算法|不逆推 FSRS/);
  assert.match(adr, /ReviewUndoHandle|undoLastReview/);
  assert.match(text('apps/web/scripts/acceptance.mjs'), /review-undo-smoke/);
  assert.match(text('package.json'), /test:web:review-undo/);
  assert.match(text('apps/web/scripts/review-undo-smoke.mjs'), /data-review-undo-action/);
});

test('0.10.1 阅读器焦点补丁的验证记录进入发布门禁', () => {
  const notes = text('docs/agents/release-0.10.1.md');
  assert.match(notes, /0\.10\.1/);
  assert.match(notes, /reader-shell-smoke/);
  assert.match(notes, /activeElement|焦点/);
  assert.match(text('docs/CHANGELOG.md'), /^## 0\.10\.1/m);
  assert.match(text('README.md'), /^## 0\.10\.1：/m);
  assert.match(text('apps/web/app/source-reader-host.tsx'), /reader-stage/);
  assert.match(text('apps/web/scripts/reader-shell-smoke.mjs'), /activeElement/);
});

test('0.11.0 原生单步撤回文档、设备冒烟与发布门禁一致', () => {
  const readme = text('README.md');
  assert.match(readme, /^## 0\.11\.0：/m);
  assert.match(readme, /ADR 0021/);
  const notes = text('docs/agents/release-0.11.0.md');
  assert.match(notes, /0\.11\.0/);
  assert.match(notes, /smoke-native-android\.py/);
  assert.match(notes, /smoke-native-windows\.ps1/);
  assert.match(text('docs/CHANGELOG.md'), /^## 0\.11\.0/m);
  const adr = text('docs/agents/adr/0021-native-review-undo-parity.md');
  assert.match(adr, /undoLastReview/);
  assert.match(adr, /Android Back|BackHandler/);
  assert.match(text('apps/native/src/review-section.tsx'), /onReviewPersisted/);
  assert.match(text('apps/native/src/today-review.tsx'), /undoLastReview|undoReviewWith|undoLastReview/);
  for (const script of ['scripts/smoke-native-android.py', 'scripts/smoke-native-windows.ps1']) {
    const source = text(script);
    assert.match(source, /review-undo/);
    assert.match(source, /today-undo/);
    assert.match(source, /撤回上一张评分/);
  }
});

test('0.12.0 原生出处回查文档、设备冒烟与发布门禁一致', () => {
  const readme = text('README.md');
  assert.match(readme, /^## 0\.12\.0：/m);
  assert.match(readme, /ADR 0022/);
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.12\.0/m);
  const notes = text('docs/agents/release-0.12.0.md');
  assert.match(notes, /0\.12\.0/);
  assert.match(notes, /smoke-native-android\.py/);
  assert.match(notes, /smoke-native-windows\.ps1/);
  const adr = text('docs/agents/adr/0022-native-card-provenance-parity.md');
  assert.match(adr, /getCardProvenance/);
  assert.match(adr, /provenanceLocked|provenanceReading/);
  assert.match(text('apps/native/src/provenance-native.ts'), /resolveProvenanceOutcome/);
  assert.match(text('apps/native/src/card-provenance.tsx'), /getCardProvenance/);
  assert.match(text('apps/native/tests/provenance-native.test.ts'), /答案标签是独立可访问节点/);
  for (const script of ['scripts/smoke-native-android.py', 'scripts/smoke-native-windows.ps1']) {
    const source = text(script);
    assert.match(source, /查看原文/);
    assert.match(source, /ProvFocus/);
    assert.match(source, /SharedBook\.pdf/);
    assert.match(source, /转为卡片/);
    assert.doesNotMatch(source, /sqlite3|INSERT INTO cards|source_annotation_id\s*=/, '设备冒烟不得直写数据库播种');
  }
  const build = text('.github/workflows/build.yml');
  const release = text('.github/workflows/release.yml');
  assert.match(build, /name: Android · React Native[\s\S]*?timeout-minutes: 90/);
  assert.match(release, /name: Android APK[\s\S]*?timeout-minutes: 90/);
});

test('0.13.0 检索抵达、原生回查与手机提交条修复的文档、测试和发布门禁一致', () => {
  const readme = text('README.md');
  assert.match(readme, /^## 0\.13\.0：/m);
  assert.match(readme, /ADR 0023/);
  assert.match(readme, /390×844/);
  const changelog = text('docs/CHANGELOG.md');
  assert.match(changelog, /^## 0\.13\.0/m);
  const notes = text('docs/agents/release-0.13.0.md');
  assert.match(notes, /0\.13\.0/);
  assert.match(notes, /search-smoke/);
  assert.match(notes, /quizzes-smoke/);
  assert.match(notes, /565\/565/);
  const adr = text('docs/agents/adr/0023-search-result-arrival-and-native-search-return.md');
  assert.match(adr, /SearchArrival/);
  assert.match(adr, /重新读取语料/);
  assert.match(adr, /不自动打开/);
  assert.match(text('packages/storage/src/search-arrival.ts'), /serializeSearchArrival/);
  assert.match(text('packages/storage/tests/search-arrival.test.ts'), /buildUnifiedSearch/);
  assert.match(text('apps/web/tests/search-arrival.test.ts'), /arrivalOutlineChapterIds/);
  assert.match(text('apps/web/scripts/search-smoke.mjs'), /expectArrival/);
  assert.match(text('apps/web/scripts/search-smoke.mjs'), /data-quiz-manage/);
  assert.match(text('apps/web/scripts/quizzes-smoke.mjs'), /390×844/);
  assert.match(text('apps/web/scripts/quizzes-smoke.mjs'), /hitIsSubmit/);
  assert.match(text('apps/native/tests/search-arrival-native.test.ts'), /outlineArrivalExpansion/);
  for (const script of ['scripts/smoke-native-android.py', 'scripts/smoke-native-windows.ps1']) {
    const source = text(script);
    assert.match(source, /查找学习内容/);
    assert.match(source, /SearchTargetCard/);
    assert.doesNotMatch(source, /sqlite3|INSERT INTO cards|source_annotation_id\s*=/, '设备冒烟不得直写数据库播种');
  }
  assert.match(text('scripts/smoke-native-windows.ps1'), /Wait-Control \$app '已定位到卡片' \$null 20/);
  // Android 抵达滚到真实目标行后页头与隐藏 live region 不在可见语义树；
  // 等真实目标行并校验 bounds，返回后先核原结果再回顶核受控查询。
  assert.doesNotMatch(text('scripts/smoke-native-android.py'), /find\('已定位到卡片'/);
  assert.match(text('scripts/smoke-native-android.py'), /card_attrs = find\(result_front, timeout=30\)/);
  assert.match(text('scripts/smoke-native-android.py'), /restored = find\(result_label, timeout=30\)/);
  assert.match(text('scripts/smoke-native-android.py'), /scroll_to_top\(\)/);
  assert.match(text('apps/native/android/app/build.gradle'), /versionCode 22/);
  assert.match(text('apps/native/src/accessibility-focus.ts'), /WINDOWS_FOCUS_RETRY_FRAMES/);
  assert.match(text('scripts/smoke-native-windows.ps1'), /Wait-ElementFocused \$targetCard 8/);
  assert.match(text('apps/web/app/lib/use-search-arrival-focus.ts'), /dialog:modal/);
  assert.match(text('apps/web/tests/search-arrival.test.ts'), /searchArrivalScrollBlock/);
  assert.match(text('apps/web/scripts/search-smoke.mjs'), /长牌组抵达时牌组名称应完整位于视口内/);
});
