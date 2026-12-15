import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveSettingsView,
  settingsCategoryFromPath,
  settingsPathForCategory,
  settingsTransitionDirection,
} from '@zhiyu/storage';

test('Web 设置分类地址可刷新、可后退，设置根在宽窄断点回到合理默认', () => {
  assert.equal(settingsPathForCategory('appearance'), '/settings/appearance');
  assert.equal(settingsPathForCategory('about'), '/settings/about');
  assert.equal(settingsPathForCategory(''), '/settings');
  assert.equal(settingsCategoryFromPath('/settings/models'), 'models');
  assert.equal(settingsCategoryFromPath('/settings/models?from=share#section'), 'models');
  assert.equal(settingsCategoryFromPath('/settings'), '');
  assert.equal(settingsCategoryFromPath('/settings/unknown'), '');

  assert.equal(resolveSettingsView(390, '').layout, 'hub');
  assert.equal(resolveSettingsView(390, 'reading').layout, 'spoke');
  assert.equal(resolveSettingsView(960, '').activeCategory, 'appearance');
  assert.equal(resolveSettingsView(1440, 'reading').activeCategory, 'reading');
  assert.equal(settingsTransitionDirection('appearance', 'reading'), 'forward');
  assert.equal(settingsTransitionDirection('reading', ''), 'back');
});
