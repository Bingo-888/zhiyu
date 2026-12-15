import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PDF_SETTINGS,
  DEFAULT_READER_PREFERENCES,
  SETTINGS_CATEGORIES,
  SETTINGS_WIDE_BREAKPOINT,
  DEFAULT_SETTINGS_CATEGORY,
  applyReaderPrefPatch,
  applyReaderPreferenceEdits,
  describeAboutSettings,
  describeAiProvider,
  describeAiSettings,
  describeReaderSettings,
  describeStorageUsage,
  normalizeAppVersion,
  normalizeReaderStore,
  normalizeSettingsCategory,
  mergeReaderPreferenceEdits,
  resolveSettingsView,
  settingsBackAction,
  settingsCategoryFromPath,
  settingsPathForCategory,
  settingsTransitionDirection,
  storageBreakdown,
  type ReaderPreferenceStorage,
  type ReaderPreferencesStore,
  type StorageSummary,
} from '../dist/index.js';

function storageSummary(overrides: Partial<StorageSummary> = {}): StorageSummary {
  return {
    usageBytes: 10000,
    quotaBytes: 100000,
    measuredBytes: 9500,
    databaseBytes: 2000,
    counts: {
      projects: 1,
      sources: 2,
      chapters: 3,
      taskPoints: 4,
      decks: 1,
      cards: 8,
      quizzes: 1,
      questions: 5,
      attempts: 2,
      conversations: 1,
      messages: 4,
      annotations: 3,
    },
    files: {
      sources: { count: 2, bytes: 6000 },
      covers: { count: 2, bytes: 1500 },
      orphans: { count: 0, bytes: 0 },
    },
    orphans: {
      chapters: [],
      taskPoints: [],
      sources: [],
      decks: [],
      cards: [],
      quizzes: [],
      quizQuestions: [],
      quizSubmissions: [],
      conversations: [],
      messages: [],
      annotations: [],
      files: [],
      counts: {
        sources: 0,
        chapters: 0,
        taskPoints: 0,
        decks: 0,
        cards: 0,
        quizzes: 0,
        quizQuestions: 0,
        quizSubmissions: 0,
        conversations: 0,
        messages: 0,
        annotations: 0,
        files: 0,
      },
      total: 0,
      bytes: 0,
    },
    ...overrides,
  };
}

test('设置恰有五个一级分类并支持规范地址往返', () => {
  assert.equal(DEFAULT_SETTINGS_CATEGORY, 'appearance');
  assert.equal(SETTINGS_WIDE_BREAKPOINT, 960);
  assert.deepEqual(
    SETTINGS_CATEGORIES.map((category) => [category.id, category.title]),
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
    assert.equal(normalizeSettingsCategory(category.id), category.id);
    assert.equal(settingsPathForCategory(category.id), `/settings/${category.id}`);
    assert.equal(settingsCategoryFromPath(`/settings/${category.id}`), category.id);
    assert.equal(settingsCategoryFromPath(`/settings/${category.id}/`), category.id);
    assert.equal(settingsCategoryFromPath(`/settings/${category.id}?tab=1#x`), category.id);
  }
  assert.equal(normalizeSettingsCategory('unknown'), '');
  assert.equal(settingsPathForCategory('unknown'), '/settings');
  assert.equal(settingsCategoryFromPath('/settings'), '');
  assert.equal(settingsCategoryFromPath('/settings/'), '');
  assert.equal(settingsCategoryFromPath('/settings/unknown'), '');
  assert.equal(settingsCategoryFromPath('/project/abc'), '');
});

test('设置布局在 960px 两侧切换，跨断点保留当前分类', () => {
  assert.deepEqual(resolveSettingsView(390, ''), {
    layout: 'hub',
    selectedCategory: '',
    activeCategory: '',
    isWide: false,
  });
  assert.deepEqual(resolveSettingsView(959, 'reading'), {
    layout: 'spoke',
    selectedCategory: 'reading',
    activeCategory: 'reading',
    isWide: false,
  });
  assert.deepEqual(resolveSettingsView(960, ''), {
    layout: 'master-detail',
    selectedCategory: '',
    activeCategory: 'appearance',
    isWide: true,
  });
  assert.deepEqual(resolveSettingsView(1440, 'storage'), {
    layout: 'master-detail',
    selectedCategory: 'storage',
    activeCategory: 'storage',
    isWide: true,
  });
  assert.equal(resolveSettingsView(959, 'storage').activeCategory, 'storage');
  assert.equal(resolveSettingsView(960, 'storage').activeCategory, 'storage');
});

test('设置进入/返回方向与原生返回目标保持窄屏 Hub 语义', () => {
  assert.equal(settingsTransitionDirection('', 'reading'), 'forward');
  assert.equal(settingsTransitionDirection('appearance', 'storage'), 'forward');
  assert.equal(settingsTransitionDirection('storage', 'appearance'), 'back');
  assert.equal(settingsTransitionDirection('reading', ''), 'back');
  assert.equal(settingsTransitionDirection('reading', 'reading'), 'none');
  assert.equal(settingsBackAction(390, 'reading'), 'hub');
  assert.equal(settingsBackAction(600, 'storage'), 'hub');
  assert.equal(settingsBackAction(390, ''), 'exit');
  assert.equal(settingsBackAction(960, 'reading'), 'exit');
});

test('分类摘要由真实设置、用量与发布版本派生', () => {
  const reader = normalizeReaderStore({
    global: { fontFamily: 'kai', fontSize: 22, theme: 'sepia' },
  });
  assert.equal(describeReaderSettings(reader), '楷体 · 22 px · 米黄');
  assert.equal(describeReaderSettings(normalizeReaderStore(null)), '宋体 · 18 px · 跟随外观');
  assert.equal(describeAiSettings(null), '正在读取模型接口…');
  assert.equal(describeAiSettings({ providers: [], activeProviderId: '', mode: 'proxy' }), '尚未配置模型接口');
  assert.equal(
    describeAiSettings({
      providers: [{
        id: 'p1',
        name: '主力模型',
        kind: 'openai',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-test',
        apiKey: '',
      }],
      activeProviderId: 'p1',
      mode: 'proxy',
    }),
    '已配置 1 个接口 · 当前 主力模型',
  );
  assert.equal(describeStorageUsage(null), '正在统计…');
  assert.equal(describeStorageUsage(storageSummary()), '9.8 KB · 无残留');
  const withOrphans = storageSummary();
  withOrphans.orphans.total = 4;
  assert.equal(describeStorageUsage(withOrphans), '9.8 KB · 发现 4 项残留');
  assert.equal(describeStorageUsage(storageSummary(), 'error'), '无法读取用量');
  assert.equal(describeAboutSettings('9.8.7'), 'v9.8.7 · 本地离线');
  assert.equal(normalizeAppVersion('v1.2.3-beta.1'), '1.2.3-beta.1');
  assert.equal(normalizeAppVersion(''), '0.0.0');
});

test('模型条目展示协议、模型、密钥是否保存与真实视频转写状态，不泄露密钥', () => {
  const saved = describeAiProvider({
    id: 'p1',
    name: '主力',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-test',
    apiKey: 'secret-value',
  });
  assert.equal(saved.protocolLabel, 'Anthropic');
  assert.equal(saved.modelLabel, '模型：claude-test');
  assert.equal(saved.keySaved, true);
  assert.equal(saved.keyLabel, '密钥已保存');
  assert.match(saved.videoTranscriptionLabel, /视频转写/);
  assert.match(saved.videoTranscriptionLabel, /已导入字幕/);
  assert.equal(JSON.stringify(saved).includes('secret-value'), false);

  const missing = describeAiProvider({
    id: 'p2',
    name: '本地',
    kind: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen',
    apiKey: '',
  });
  assert.equal(missing.protocolLabel, 'OpenAI 兼容');
  assert.equal(missing.keySaved, false);
  assert.equal(missing.keyLabel, '未保存密钥');
});

test('存储分段占比覆盖正常、零值、超额和估算兜底边界', () => {
  const normal = storageBreakdown(storageSummary());
  assert.equal(normal.totalBytes, 10000);
  assert.equal(normal.quotaBytes, 100000);
  assert.equal(normal.quotaPercent, 10);
  assert.equal(normal.overQuota, false);
  assert.equal(normal.empty, false);
  assert.deepEqual(
    normal.segments.map((segment) => [segment.id, segment.label, segment.bytes, segment.percent]),
    [
      ['sources', '资料', 6000, 60],
      ['covers', '封面', 1500, 15],
      ['other', '其他数据', 2500, 25],
    ],
  );

  const zero = storageBreakdown(storageSummary({
    usageBytes: 0,
    measuredBytes: 0,
    quotaBytes: 0,
    databaseBytes: 0,
    files: {
      sources: { count: 0, bytes: 0 },
      covers: { count: 0, bytes: 0 },
      orphans: { count: 0, bytes: 0 },
    },
  }));
  assert.equal(zero.totalBytes, 0);
  assert.equal(zero.quotaPercent, 0);
  assert.equal(zero.empty, true);
  assert.deepEqual(zero.segments.map((segment) => segment.percent), [0, 0, 0]);

  const over = storageBreakdown(storageSummary({
    usageBytes: 15000,
    measuredBytes: 15000,
    quotaBytes: 10000,
    files: {
      sources: { count: 1, bytes: 12000 },
      covers: { count: 1, bytes: 3000 },
      orphans: { count: 0, bytes: 0 },
    },
  }));
  assert.equal(over.quotaPercent, 100);
  assert.equal(over.overQuota, true);
  assert.deepEqual(over.segments.map((segment) => [segment.id, segment.bytes, segment.percent]), [
    ['sources', 12000, 80],
    ['covers', 3000, 20],
    ['other', 0, 0],
  ]);

  const underestimated = storageBreakdown(storageSummary({
    usageBytes: 500,
    measuredBytes: 3000,
    databaseBytes: 2000,
    quotaBytes: -10,
    files: {
      sources: { count: 1, bytes: 800 },
      covers: { count: 1, bytes: 200 },
      orphans: { count: 0, bytes: 0 },
    },
  }));
  assert.equal(underestimated.totalBytes, 3000);
  assert.equal(underestimated.quotaBytes, 0);
  assert.equal(underestimated.segments.find((segment) => segment.id === 'other')?.bytes, 2000);
});

test('恢复默认偏好只重置全局与 PDF 默认值，保留单本资料独立设置', async () => {
  let current: ReaderPreferencesStore = normalizeReaderStore({
    global: { fontFamily: 'kai', fontSize: 24, theme: 'sepia' },
    pdf: { mode: 'single', fit: 'page' },
    perResource: {
      'book-1': { fontFamily: 'sans', fontSize: 28, theme: 'dark' },
    },
    perResourcePdf: {
      'pdf-1': { mode: 'single', fit: 'page' },
    },
  });
  const repo: ReaderPreferenceStorage = {
    async getReaderPreferences() {
      return normalizeReaderStore(current);
    },
    async saveReaderPreferences(input: unknown) {
      current = normalizeReaderStore(input);
      return normalizeReaderStore(current);
    },
  };

  const saved = await applyReaderPrefPatch(repo, { scope: 'resetGlobalDefaults' });
  assert.deepEqual(saved.global, DEFAULT_READER_PREFERENCES);
  assert.deepEqual(saved.pdf, DEFAULT_PDF_SETTINGS);
  assert.equal(saved.perResource['book-1'].fontSize, 28);
  assert.equal(saved.perResource['book-1'].fontFamily, 'sans');
  assert.deepEqual(saved.perResourcePdf['pdf-1'], { mode: 'single', fit: 'page' });
});

test('相邻阅读偏好编辑合并后可按顺序即时应用到乐观预览', () => {
  const merged = mergeReaderPreferenceEdits([], [
    { scope: 'global', preferences: { fontSize: 20 } },
    { scope: 'global', preferences: { lineHeight: 2 } },
    { scope: 'pdf', pdfSettings: { mode: 'single' } },
    { scope: 'pdf', pdfSettings: { fit: 'page' } },
  ]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0], {
    scope: 'global',
    preferences: { fontSize: 20, lineHeight: 2 },
  });
  assert.deepEqual(merged[1], {
    scope: 'pdf',
    pdfSettings: { mode: 'single', fit: 'page' },
  });
  const applied = applyReaderPreferenceEdits(normalizeReaderStore(null), merged);
  assert.equal(applied.global.fontSize, 20);
  assert.equal(applied.global.lineHeight, 2);
  assert.deepEqual(applied.pdf, { mode: 'single', fit: 'page' });
});
