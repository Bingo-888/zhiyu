import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCEPTANCE_GRID,
  ACCEPTANCE_WIDTHS,
  NATIVE_ACCEPTANCE_MATRIX,
  TEXT_ZOOM_CSS,
  buildAcceptanceCells,
  describeAcceptanceFailure,
  expectedAssistantSurface,
  expectedDialogPlacement,
  expectedNavigationSkeleton,
} from '../apps/web/scripts/lib/acceptance-plan.mjs';

test('Web 验收矩阵覆盖规格规定的全部宽度、外观与 200% 文本组合', () => {
  assert.deepEqual(ACCEPTANCE_WIDTHS, [390, 412, 600, 601, 720, 820, 900, 1008, 1200, 1280, 1440]);
  assert.deepEqual(ACCEPTANCE_GRID.styles, ['md3', 'winui']);
  assert.deepEqual(ACCEPTANCE_GRID.themes, ['light', 'dark']);
  assert.deepEqual(ACCEPTANCE_GRID.motions, ['standard', 'reduced']);
  assert.deepEqual(ACCEPTANCE_GRID.zooms, ['normal', '200']);

  const cells = buildAcceptanceCells();
  assert.equal(cells.length, 11 * 2 * 2 * 2 * 2);
  assert.equal(new Set(cells.map((cell) => cell.id)).size, cells.length);
  for (const width of ACCEPTANCE_WIDTHS) {
    assert.equal(cells.filter((cell) => cell.width === width).length, 16);
  }
  for (const style of ACCEPTANCE_GRID.styles) {
    for (const theme of ACCEPTANCE_GRID.themes) {
      for (const motion of ACCEPTANCE_GRID.motions) {
        for (const zoom of ACCEPTANCE_GRID.zooms) {
          assert.equal(
            cells.filter(
              (cell) =>
                cell.style === style &&
                cell.theme === theme &&
                cell.motion === motion &&
                cell.zoom === zoom,
            ).length,
            ACCEPTANCE_WIDTHS.length,
          );
        }
      }
    }
  }
});

test('200% 文本放大覆盖全部共享字号角色而不是只放大正文', () => {
  for (const role of [
    'display',
    'display-small',
    'page-title',
    'section',
    'card-title',
    'body',
    'label',
    'meta',
  ]) {
    assert.match(TEXT_ZOOM_CSS, new RegExp(`--font-size-${role}:`));
    assert.match(TEXT_ZOOM_CSS, new RegExp(`--line-height-${role}:`));
  }
  assert.match(TEXT_ZOOM_CSS, /--font-size-body:30px/);
  assert.match(TEXT_ZOOM_CSS, /--line-height-body:48px/);
});

test('壳层、AI 空间态与弹窗位置沿用共享断点真值表', () => {
  assert.equal(expectedNavigationSkeleton(390), 'bottom');
  assert.equal(expectedNavigationSkeleton(600), 'rail');
  assert.equal(expectedNavigationSkeleton(1007), 'rail');
  assert.equal(expectedNavigationSkeleton(1008), 'expanded');
  assert.equal(expectedNavigationSkeleton(1440), 'expanded');

  assert.equal(expectedAssistantSurface(390, 'md3'), 'fullscreen');
  assert.equal(expectedAssistantSurface(720, 'md3'), 'modal');
  assert.equal(expectedAssistantSurface(1280, 'winui'), 'modal');
  assert.equal(expectedAssistantSurface(1440, 'md3'), 'docked');
  assert.equal(expectedAssistantSurface(1440, 'winui'), 'docked');

  assert.equal(expectedDialogPlacement(390, 'md3'), 'sheet');
  assert.equal(expectedDialogPlacement(600, 'md3'), 'centered');
  assert.equal(expectedDialogPlacement(390, 'winui'), 'centered');
});

test('失败上下文同时标注屏幕、状态、宽度、风格、主题、动效、放大与失败类型', () => {
  const cell = buildAcceptanceCells().find(
    (item) =>
      item.width === 601 &&
      item.style === 'winui' &&
      item.theme === 'dark' &&
      item.motion === 'reduced' &&
      item.zoom === '200',
  );
  assert.ok(cell);
  const message = describeAcceptanceFailure({
    screen: '测验',
    state: '漏答错误',
    cell,
    type: '关键文字截断',
    detail: '题号按钮 scrollWidth 大于 clientWidth',
  });
  for (const part of [
    '测验',
    '漏答错误',
    '601',
    'winui',
    'dark',
    'reduced',
    '200%',
    '关键文字截断',
    '题号按钮',
  ]) {
    assert.ok(message.includes(part), `失败信息缺少 ${part}: ${message}`);
  }
});

test('原生验收计划覆盖 Android 手机/平板与 Windows 图标轨/展开侧栏', () => {
  assert.deepEqual(
    NATIVE_ACCEPTANCE_MATRIX.android.map((item) => item.id),
    ['android-phone-bottom', 'android-tablet-rail', 'android-font-scale-150'],
  );
  assert.deepEqual(
    NATIVE_ACCEPTANCE_MATRIX.windows.map((item) => item.id),
    ['windows-compact-rail', 'windows-expanded-sidebar', 'windows-font-scale-150'],
  );
  for (const item of [...NATIVE_ACCEPTANCE_MATRIX.android, ...NATIVE_ACCEPTANCE_MATRIX.windows]) {
    assert.ok(item.theme === 'light' || item.theme === 'dark');
    assert.ok(item.motion === 'standard' || item.motion === 'reduced');
    assert.ok(item.fontScale >= 1);
  }
  assert.ok(
    [...NATIVE_ACCEPTANCE_MATRIX.android, ...NATIVE_ACCEPTANCE_MATRIX.windows].some(
      (item) => item.fontScale > 1,
    ),
  );
  assert.equal(NATIVE_ACCEPTANCE_MATRIX.android[0].widthDp, 411);
  assert.equal(NATIVE_ACCEPTANCE_MATRIX.android[1].widthDp, 640);
  assert.equal(NATIVE_ACCEPTANCE_MATRIX.windows[0].width, 800);
  assert.equal(NATIVE_ACCEPTANCE_MATRIX.windows[1].width, 1400);
});
