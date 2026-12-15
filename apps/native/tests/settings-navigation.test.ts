import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  normalizeSettingsCategory,
  resolveSettingsView,
  settingsBackAction,
  settingsTransitionDirection,
} from '@zhiyu/storage';

test('原生设置窄屏二级分类返回 Hub，分类状态跨断点保留', () => {
  const selected = normalizeSettingsCategory('reading');
  assert.equal(selected, 'reading');
  assert.equal(resolveSettingsView(390, selected).layout, 'spoke');
  assert.equal(resolveSettingsView(960, selected).layout, 'master-detail');
  assert.equal(resolveSettingsView(960, selected).activeCategory, 'reading');
  assert.equal(settingsBackAction(390, selected), 'hub');
  assert.equal(settingsBackAction(960, selected), 'exit');
  assert.equal(settingsTransitionDirection('', selected), 'forward');
  assert.equal(settingsTransitionDirection(selected, ''), 'back');
});

test('原生关于页读取的发布版本与仓库发布元数据一致', () => {
  const readVersion = (path: URL) =>
    JSON.parse(readFileSync(path, 'utf8')).version as string;
  assert.equal(
    readVersion(new URL('../package.json', import.meta.url)),
    readVersion(new URL('../../../package.json', import.meta.url)),
  );
});
