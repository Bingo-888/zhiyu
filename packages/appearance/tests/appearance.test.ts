import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appearanceBootstrapScript,
  appearanceEffectiveOutcome,
  appearanceMotionSummary,
  appearanceOptions,
  appearanceStorageKey,
  appearanceThemeSummary,
  appearanceValue,
  appearanceVersion,
  defaultAppearance,
  readAppearance,
  resolveAppearance,
  resolveMotion,
  resolveTheme,
  serializeAppearance,
  withAppearanceValue,
  type Appearance,
  type EffectiveAppearance,
} from '../dist/index.js';

const webDefaults = defaultAppearance('winui');

test('动效三档选项与默认跟随系统', () => {
  assert.deepEqual(appearanceOptions.motion.values, {
    auto: '跟随系统',
    standard: '标准动效',
    reduced: '减弱动效',
  });
  assert.deepEqual(appearanceOptions.style.values, { md3: '圆润', winui: '紧凑' });
  assert.deepEqual(Object.keys(appearanceOptions.theme.values), ['system', 'light', 'dark']);
  assert.deepEqual(webDefaults, { style: 'winui', theme: 'system', motion: 'auto' });
  assert.deepEqual(defaultAppearance('md3'), { style: 'md3', theme: 'system', motion: 'auto' });
  assert.equal(appearanceValue('motion', 'auto'), true);
  assert.equal(appearanceValue('motion', 'standard'), true);
  assert.equal(appearanceValue('motion', 'reduced'), true);
  assert.equal(appearanceValue('motion', 'reduce'), false);
  assert.equal(appearanceValue('style', 'winui'), true);
  assert.equal(appearanceValue('style', 'compact'), false);
});

test('有效动效真值表', () => {
  const table: Array<[Appearance['motion'], boolean, 'standard' | 'reduced']> = [
    ['reduced', false, 'reduced'],
    ['reduced', true, 'reduced'],
    ['standard', false, 'standard'],
    ['standard', true, 'standard'],
    ['auto', false, 'standard'],
    ['auto', true, 'reduced'],
  ];
  for (const [choice, systemReduced, expected] of table) {
    assert.equal(resolveMotion(choice, systemReduced), expected, `${choice}/${systemReduced}`);
  }
});

test('有效主题：显式覆盖与跟随系统', () => {
  assert.equal(resolveTheme('system', 'dark'), 'dark');
  assert.equal(resolveTheme('system', 'light'), 'light');
  assert.equal(resolveTheme('light', 'dark'), 'light');
  assert.equal(resolveTheme('dark', 'light'), 'dark');
});

test('外观选择摘要明确区分当前选择与真实生效结果', () => {
  assert.equal(appearanceThemeSummary('system', 'dark'), '跟随系统 · 当前深色');
  assert.equal(appearanceThemeSummary('light', 'light'), '浅色');
  assert.equal(appearanceThemeSummary('dark', 'dark'), '深色');
  assert.equal(appearanceMotionSummary('auto', 'reduced'), '跟随系统 · 当前减弱动效');
  assert.equal(appearanceMotionSummary('auto', 'standard'), '跟随系统 · 当前标准动效');
  assert.equal(appearanceMotionSummary('standard', 'standard'), '标准动效');
  assert.equal(appearanceMotionSummary('reduced', 'reduced'), '减弱动效');
  const effective = resolveAppearance(
    { style: 'md3', theme: 'system', motion: 'auto' },
    { colorScheme: 'dark', reducedMotion: true },
  );
  assert.equal(appearanceEffectiveOutcome(effective), '圆润 · 深色 · 减弱动效');
});

test('resolveAppearance 输出风格、有效主题、有效动效与原始选择', () => {
  const system = { colorScheme: 'dark' as const, reducedMotion: true };
  const auto = resolveAppearance({ style: 'md3', theme: 'system', motion: 'auto' }, system);
  assert.deepEqual(auto, {
    style: 'md3',
    theme: 'dark',
    motion: 'reduced',
    reducedMotion: true,
    themePreference: 'system',
    motionPreference: 'auto',
  });
  const explicitStandard = resolveAppearance({ style: 'winui', theme: 'light', motion: 'standard' }, system);
  assert.equal(explicitStandard.motion, 'standard');
  assert.equal(explicitStandard.reducedMotion, false);
  assert.equal(explicitStandard.theme, 'light');
  assert.equal(resolveAppearance({ style: 'winui', theme: 'dark', motion: 'auto' }, { colorScheme: 'light', reducedMotion: false }).theme, 'dark');
});

test('升级迁移：旧 reduced 保留，旧 standard 归一为 auto', () => {
  // 0.6.0 记录没有 version 字段。
  assert.equal(readAppearance(JSON.stringify({ style: 'md3', theme: 'light', motion: 'reduced' }), webDefaults).motion, 'reduced');
  assert.equal(readAppearance(JSON.stringify({ style: 'md3', theme: 'light', motion: 'standard' }), webDefaults).motion, 'auto');
  assert.equal(readAppearance(JSON.stringify({ style: 'md3', theme: 'light', motion: 'reduced' }), webDefaults).style, 'md3');
  assert.equal(readAppearance(JSON.stringify({ style: 'winui', theme: 'dark', motion: 'standard' }), webDefaults).theme, 'dark');
  // 旧记录缺少 / 非法值回落到默认 auto，不会被误判成用户显式标准。
  assert.equal(readAppearance(JSON.stringify({ style: 'md3' }), webDefaults).motion, 'auto');
  assert.equal(readAppearance(JSON.stringify({ motion: 'fast' }), webDefaults).motion, 'auto');
  // 旧记录里无法区分来源的 standard 即使在系统减弱下也必须有效减弱。
  const migrated = readAppearance(JSON.stringify({ style: 'winui', theme: 'system', motion: 'standard' }), webDefaults);
  assert.equal(resolveMotion(migrated.motion, true), 'reduced');
});

test('版本 2 显式保存的 standard 被保留，不被系统减弱覆盖', () => {
  const savedStandard = serializeAppearance({ style: 'md3', theme: 'dark', motion: 'standard' });
  assert.equal(JSON.parse(savedStandard).version, appearanceVersion);
  const read = readAppearance(savedStandard, webDefaults);
  assert.deepEqual(read, { style: 'md3', theme: 'dark', motion: 'standard' });
  assert.equal(resolveMotion(read.motion, true), 'standard');

  // 即使 legacy 记录也恰好写了 version 2，只有显式 standard 才保留。
  const explicitAuto = readAppearance(JSON.stringify({ version: 2, style: 'winui', theme: 'system', motion: 'auto' }), webDefaults);
  assert.equal(explicitAuto.motion, 'auto');
  const explicitReduced = readAppearance(JSON.stringify({ version: 2, style: 'winui', theme: 'system', motion: 'reduced' }), webDefaults);
  assert.equal(explicitReduced.motion, 'reduced');
  const invalidFresh = readAppearance(JSON.stringify({ version: 2, style: 'winui', theme: 'system', motion: 'turbo' }), webDefaults);
  assert.equal(invalidFresh.motion, 'auto');
});

test('容错：损坏 JSON、空值与非对象记录回落到默认', () => {
  for (const raw of [null, '', '{', 'null', '[]', '42', '"text"']) {
    assert.deepEqual(readAppearance(raw, webDefaults), webDefaults);
  }
  const partial = readAppearance(JSON.stringify({ style: 'bogus', theme: 'bogus', motion: 'bogus' }), webDefaults);
  assert.deepEqual(partial, webDefaults);
});

test('withAppearanceValue 只接受合法值，serialize 往返保持选择', () => {
  const next = withAppearanceValue(webDefaults, 'motion', 'standard');
  assert.deepEqual(next, { style: 'winui', theme: 'system', motion: 'standard' });
  assert.equal(withAppearanceValue(webDefaults, 'motion', 'turbo'), webDefaults);
  assert.deepEqual(readAppearance(serializeAppearance(next), webDefaults), next);
  const parsed = JSON.parse(serializeAppearance(next)) as Record<string, unknown>;
  assert.deepEqual(parsed, { version: 2, style: 'winui', theme: 'system', motion: 'standard' });
});

type FakeRoot = {
  attrs: Record<string, string>;
  style: { colorScheme?: string };
  setAttribute: (name: string, value: string) => void;
};

function runBootstrap(
  initial: string | null,
  system: { dark: boolean; reduced: boolean },
  defaults: Appearance = webDefaults,
) {
  const root: FakeRoot = {
    attrs: {},
    style: {},
    setAttribute(name: string, value: string) {
      this.attrs[name] = value;
    },
  };
  let stored = initial;
  let writes = 0;
  const localStorage = {
    getItem: (key: string) => (key === appearanceStorageKey ? stored : null),
    setItem: (key: string, value: string) => {
      if (key !== appearanceStorageKey) throw new Error('unexpected key');
      writes += 1;
      stored = value;
    },
  };
  const window = {
    matchMedia: (query: string) => ({
      matches: query.includes('dark') ? system.dark : system.reduced,
    }),
  };
  const document = { documentElement: root };
  const script = appearanceBootstrapScript({ defaults });
  const run = new Function('window', 'localStorage', 'document', script);
  run(window, localStorage, document);
  const effective: EffectiveAppearance = resolveAppearance(
    readAppearance(stored ?? initial, defaults),
    { colorScheme: system.dark ? 'dark' : 'light', reducedMotion: system.reduced },
  );
  return { root, stored, writes, effective };
}

test('首屏 bootstrap 在绘制前写入有效主题/动效与原始选择', () => {
  const absent = runBootstrap(null, { dark: true, reduced: true });
  assert.equal(absent.root.attrs['data-style'], 'winui');
  assert.equal(absent.root.attrs['data-theme'], 'dark');
  assert.equal(absent.root.attrs['data-theme-preference'], 'system');
  assert.equal(absent.root.attrs['data-motion'], 'reduced');
  assert.equal(absent.root.attrs['data-motion-preference'], 'auto');
  assert.equal(absent.root.style.colorScheme, 'dark');
  assert.equal(absent.stored, null, '没有旧记录时不必写入默认值');

  const light = runBootstrap(null, { dark: false, reduced: false });
  assert.equal(light.root.attrs['data-theme'], 'light');
  assert.equal(light.root.attrs['data-motion'], 'standard');
  assert.equal(light.root.style.colorScheme, 'light');
});

test('首屏 bootstrap 执行旧 standard→auto 与 reduced 保留迁移并写回 v2', () => {
  const legacyStandard = JSON.stringify({ style: 'md3', theme: 'light', motion: 'standard' });
  const migrated = runBootstrap(legacyStandard, { dark: true, reduced: true });
  assert.equal(migrated.root.attrs['data-style'], 'md3');
  assert.equal(migrated.root.attrs['data-theme'], 'light');
  assert.equal(migrated.root.attrs['data-theme-preference'], 'light');
  assert.equal(migrated.root.attrs['data-motion'], 'reduced');
  assert.equal(migrated.root.attrs['data-motion-preference'], 'auto');
  assert.equal(migrated.root.style.colorScheme, 'light');
  assert.ok(migrated.stored);
  const stored = JSON.parse(migrated.stored) as Record<string, unknown>;
  assert.deepEqual(stored, { version: 2, style: 'md3', theme: 'light', motion: 'auto' });

  const legacyReduced = runBootstrap(JSON.stringify({ style: 'winui', theme: 'dark', motion: 'reduced' }), { dark: false, reduced: false });
  assert.equal(legacyReduced.root.attrs['data-motion'], 'reduced');
  assert.equal(legacyReduced.root.attrs['data-motion-preference'], 'reduced');
  assert.equal((JSON.parse(legacyReduced.stored ?? '{}') as Record<string, unknown>).motion, 'reduced');
  assert.equal((JSON.parse(legacyReduced.stored ?? '{}') as Record<string, unknown>).version, 2);
});

test('首屏 bootstrap 保留升级后显式选择的 standard，即使系统减弱', () => {
  const fresh = serializeAppearance({ style: 'winui', theme: 'system', motion: 'standard' });
  const result = runBootstrap(fresh, { dark: true, reduced: true });
  assert.equal(result.root.attrs['data-style'], 'winui');
  assert.equal(result.root.attrs['data-theme'], 'dark');
  assert.equal(result.root.attrs['data-theme-preference'], 'system');
  assert.equal(result.root.attrs['data-motion'], 'standard');
  assert.equal(result.root.attrs['data-motion-preference'], 'standard');
  assert.equal(result.writes, 0, '已规范的 v2 记录无需重复写入');
});

test('首屏 bootstrap 与共享解析在一组状态上逐项一致', () => {
  const records: Array<string | null> = [
    null,
    '{',
    JSON.stringify({ style: 'md3', theme: 'light', motion: 'standard' }),
    JSON.stringify({ style: 'md3', theme: 'dark', motion: 'reduced' }),
    JSON.stringify({ style: 'winui', theme: 'system', motion: 'auto' }),
    serializeAppearance({ style: 'md3', theme: 'dark', motion: 'standard' }),
    serializeAppearance({ style: 'winui', theme: 'light', motion: 'reduced' }),
    serializeAppearance({ style: 'winui', theme: 'system', motion: 'auto' }),
  ];
  for (const record of records) {
    for (const dark of [false, true]) {
      for (const reduced of [false, true]) {
        const result = runBootstrap(record, { dark, reduced });
        const effective = result.effective;
        assert.equal(result.root.attrs['data-style'], effective.style, `style for ${record}/${dark}/${reduced}`);
        assert.equal(result.root.attrs['data-theme'], effective.theme, `theme for ${record}/${dark}/${reduced}`);
        assert.equal(result.root.attrs['data-theme-preference'], effective.themePreference);
        assert.equal(result.root.attrs['data-motion'], effective.motion, `motion for ${record}/${dark}/${reduced}`);
        assert.equal(result.root.attrs['data-motion-preference'], effective.motionPreference);
        assert.equal(result.root.style.colorScheme, effective.theme);
      }
    }
  }
});
