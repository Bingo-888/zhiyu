import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_VERSION,
  DEFAULT_SETTINGS_CATEGORY,
  SETTINGS_CATEGORIES,
  getSettingsCategory,
  normalizeSettingsCategory,
  resolveSettingsRoute,
  settingsCategoryHref,
  settingsCategorySummaries,
  storageBreakdown,
} from '../src/settings-model.js';

test('定义五大设置一级分类且默认分类为外观', () => {
  assert.equal(DEFAULT_SETTINGS_CATEGORY, 'appearance');
  assert.deepEqual(
    SETTINGS_CATEGORIES.map(item => [item.id, item.title]),
    [
      ['appearance', '外观'],
      ['reading', '阅读偏好'],
      ['models', '模型接口'],
      ['storage', '本地存储'],
      ['about', '关于与许可'],
    ],
  );
  for (const category of SETTINGS_CATEGORIES) {
    assert.ok(category.description.length > 0);
    assert.ok(category.glyph.length > 0);
    assert.equal(getSettingsCategory(category.id), category);
    assert.equal(settingsCategoryHref(category.id), '#settings/' + category.id);
  }
  assert.equal(getSettingsCategory('unknown'), null);
});

test('子路由规范化与响应式 Master-Detail / Hub-and-Spoke 路由解析', () => {
  assert.equal(normalizeSettingsCategory('reading'), 'reading');
  assert.equal(normalizeSettingsCategory('  models '), 'models');
  assert.equal(normalizeSettingsCategory('invalid'), '');
  assert.equal(normalizeSettingsCategory(''), '');
  assert.equal(normalizeSettingsCategory(null), '');

  // 窄屏（< 720px）：无子路由或无效子路由回到一级列表（hub）
  assert.deepEqual(resolveSettingsRoute('', { wide: false }), {
    mode: 'hub',
    category: '',
    isDefault: true,
  });
  assert.deepEqual(resolveSettingsRoute('unknown', { wide: false }), {
    mode: 'hub',
    category: '',
    isDefault: true,
  });
  assert.deepEqual(resolveSettingsRoute('storage', { wide: false }), {
    mode: 'detail',
    category: 'storage',
    isDefault: false,
  });

  // 宽屏（>= 720px）：Master-Detail 双栏，无子路由或无效子路由默认激活外观
  assert.deepEqual(resolveSettingsRoute('', { wide: true }), {
    mode: 'master-detail',
    category: 'appearance',
    isDefault: true,
  });
  assert.deepEqual(resolveSettingsRoute('unknown', { wide: true }), {
    mode: 'master-detail',
    category: 'appearance',
    isDefault: true,
  });
  assert.deepEqual(resolveSettingsRoute('reading', { wide: true }), {
    mode: 'master-detail',
    category: 'reading',
    isDefault: false,
  });
});

test('默认应用版本为 0.5.2 且摘要缺省使用当前版本', () => {
  assert.equal(APP_VERSION, '0.5.2');
  const defaults = settingsCategorySummaries();
  assert.equal(defaults.about, 'v0.5.2 · 开源许可证');
});

test('生成各分类状态摘要（外观模式、阅读偏好、接口数量、存储总量与版本）', () => {
  const initial = settingsCategorySummaries({
    appearancePreference: 'auto',
    resolvedMode: 'dark',
    reader: undefined,
    profiles: [],
    storage: null,
    version: '0.5.2',
  });
  assert.deepEqual(initial, {
    appearance: '跟随系统（当前深色）',
    reading: '宋体 · 18 px · 跟随外观',
    models: '尚未配置模型接口',
    storage: '正在统计…',
    about: 'v0.5.2 · 开源许可证',
  });

  const configured = settingsCategorySummaries({
    appearancePreference: 'light',
    resolvedMode: 'light',
    reader: { global: { fontFamily: 'kai', fontSize: 22, theme: 'sepia' } },
    profiles: [{ id: '1' }, { id: '2' }],
    storage: { usageBytes: 2048, orphans: { total: 4 } },
    version: '0.5.2',
  });
  assert.deepEqual(configured, {
    appearance: '始终浅色',
    reading: '楷体 · 22 px · 米黄',
    models: '已配置 2 个接口',
    storage: '2 KB · 发现 4 项残留',
    about: 'v0.5.2 · 开源许可证',
  });

  const cleanStorage = settingsCategorySummaries({
    appearancePreference: 'dark',
    resolvedMode: 'dark',
    profiles: [{ id: '1' }],
    storage: { usageBytes: 0, orphans: { total: 0 } },
    version: '0.5.2',
  });
  assert.equal(cleanStorage.appearance, '始终深色');
  assert.equal(cleanStorage.models, '已配置 1 个接口');
  assert.equal(cleanStorage.storage, '0 B');

  const failedStorage = settingsCategorySummaries({
    storage: { error: true },
  });
  assert.equal(failedStorage.storage, '无法读取用量');

  const reducedMotion = settingsCategorySummaries({
    appearancePreference: 'auto',
    resolvedMode: 'light',
    motionPreference: 'auto',
    resolvedMotion: 'reduce',
  });
  assert.equal(reducedMotion.appearance, '跟随系统（当前浅色） · 减弱动效');
});

test('storageBreakdown 计算资料、封面与其他数据的占比及边界值', () => {
  // 正常分布
  const normal = storageBreakdown({
    usageBytes: 10000,
    quotaBytes: 100000,
    files: {
      sources: { count: 2, bytes: 6000 },
      covers: { count: 2, bytes: 1500 },
    },
  });
  assert.equal(normal.totalBytes, 10000);
  assert.equal(normal.quotaBytes, 100000);
  assert.equal(normal.quotaPercent, 10);
  assert.equal(normal.overQuota, false);
  assert.equal(normal.empty, false);
  assert.deepEqual(
    normal.segments.map(seg => [seg.id, seg.label, seg.bytes, seg.percent]),
    [
      ['sources', '项目资料', 6000, 60],
      ['covers', '封面缩略图', 1500, 15],
      ['other', '其他数据', 2500, 25],
    ],
  );

  // 零字节边界
  const zero = storageBreakdown({
    usageBytes: 0,
    quotaBytes: 0,
    files: {
      sources: { count: 0, bytes: 0 },
      covers: { count: 0, bytes: 0 },
    },
  });
  assert.equal(zero.totalBytes, 0);
  assert.equal(zero.quotaPercent, 0);
  assert.equal(zero.overQuota, false);
  assert.equal(zero.empty, true);
  assert.deepEqual(zero.segments.map(seg => seg.percent), [0, 0, 0]);

  // 超出配额边界：quotaPercent 封顶 100，标记 overQuota
  const over = storageBreakdown({
    usageBytes: 15000,
    quotaBytes: 10000,
    files: {
      sources: { count: 1, bytes: 12000 },
      covers: { count: 1, bytes: 3000 },
    },
  });
  assert.equal(over.quotaPercent, 100);
  assert.equal(over.overQuota, true);
  assert.deepEqual(over.segments.map(seg => [seg.id, seg.bytes, seg.percent]), [
    ['sources', 12000, 80],
    ['covers', 3000, 20],
    ['other', 0, 0],
  ]);

  // 估算用量小于实测文件字节时按实测之和兜底，不出现负数「其他数据」
  const underestimated = storageBreakdown({
    usageBytes: 500,
    quotaBytes: -10,
    files: {
      sources: { count: 1, bytes: 800 },
      covers: { count: 1, bytes: 200 },
    },
  });
  assert.equal(underestimated.totalBytes, 1000);
  assert.equal(underestimated.quotaBytes, 0);
  assert.equal(underestimated.quotaPercent, 0);
  assert.deepEqual(underestimated.segments.map(seg => [seg.id, seg.bytes, seg.percent]), [
    ['sources', 800, 80],
    ['covers', 200, 20],
    ['other', 0, 0],
  ]);
});
