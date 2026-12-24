import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const android = readFileSync(
  new URL('../../../scripts/smoke-native-android.py', import.meta.url),
  'utf8',
);
const windows = readFileSync(
  new URL('../../../scripts/smoke-native-windows.ps1', import.meta.url),
  'utf8',
);
const buildWorkflow = readFileSync(
  new URL('../../../.github/workflows/build.yml', import.meta.url),
  'utf8',
);
const releaseWorkflow = readFileSync(
  new URL('../../../.github/workflows/release.yml', import.meta.url),
  'utf8',
);

test('Android 冒烟按 dp 密度换算、稳定提交并可靠滚动定位长页面', () => {
  assert.match(android, /def dpi_to_scale\(density_dpi\):/);
  assert.match(android, /def px_to_dp\(pixels, density_scale\):/);
  assert.match(android, /width_dp = px_to_dp\(width, dpi_to_scale\(density\)\)/);
  assert.doesNotMatch(android, /round\(width \/ density\)/);
  assert.match(android, /tap_expect\('创建', '请输入项目名称'\)/);
  const tapExpect = android.slice(
    android.indexOf('def tap_expect('),
    android.indexOf('def write_pdf('),
  );
  assert.match(tapExpect, /tap_stable\(label\)/);
  assert.match(android, /find_with_scroll\('进入测验'\)/);
  assert.doesNotMatch(android, /\n\s*find\('进入测验'\)/);
  assert.match(android, /def scroll_screen\(direction, xml=None\):/);
  assert.match(android, /def scroll_to_top\(max_swipes=20, no_scroll_retries=6\):/);
  const scrollToTop = android.slice(
    android.indexOf('def scroll_to_top('),
    android.indexOf('def find_with_scroll('),
  );
  assert.match(scrollToTop, /if scrollable_bounds\(xml\) is None:/);
  assert.match(scrollToTop, /missing_scroll >= no_scroll_retries/);
  assert.match(scrollToTop, /time\.sleep\(0\.25\)/);
  assert.doesNotMatch(android, /\n\s*find\('界面风格'\)/);
  const appearance = android.slice(
    android.indexOf('def wait_for_appearance_ready('),
    android.indexOf('original_size ='),
  );
  assert.match(android, /APPEARANCE_READY = '主题'/);
  assert.match(appearance, /def wait_for_appearance_ready\(timeout=15\):/);
  assert.match(appearance, /find\(APPEARANCE_READY, timeout=timeout\)/);
  assert.match(appearance, /tap_expect\('外观', APPEARANCE_READY\)/);
  assert.match(appearance, /def choose_appearance[\s\S]*?wait_for_appearance_ready\(\)/);
  assert.match(appearance, /def assert_appearance_persisted[\s\S]*?wait_for_appearance_ready\(\)/);
  assert.match(appearance, /scroll_to_top\(\)/);
  assert.match(appearance, /for option in \(theme, style, motion\):/);
  assert.match(
    appearance,
    /def choose_appearance[\s\S]*?reveal_visible_control\(option\)/,
    '外观选项必须滚到可点击视口内，放大字号时不能把底栏下方节点当作可点击',
  );
  assert.match(android, /def reveal_visible_control\(label, max_swipes=16\):/);
  assert.match(android, /if end > top and top >= 84 and end <= bottom - 150:/);
  assert.match(android, /def visible_modal_field\(label, attempts=10\):/);
  assert.match(android, /def modal_visible_bottom\(\):/);
  const modalFill = android.slice(android.indexOf('def fill_excerpt_modal_field('), android.indexOf('def tap_stable('));
  assert.doesNotMatch(modalFill, /KEYCODE_BACK/, '摘录输入流程不得用 BACK 收起键盘以免关掉弹窗');
  assert.match(
    appearance,
    /def assert_appearance_persisted[\s\S]*?find_with_scroll\(option, exact=True, checked=True\)/,
  );
  assert.doesNotMatch(appearance, /\n\s*tap\('外观'\)/);
  assert.equal(
    [...android.matchAll(/^\s+open_appearance_panel\(\)$/gm)].length,
    8,
  );
  assert.match(android, /MORE_PAGE_DESCRIPTION = '资料、抽认卡和测验/);
  assert.doesNotMatch(android, /\n\s*tap\('更多'\)/);
  assert.equal(
    [...android.matchAll(/tap_expect\('更多', MORE_PAGE_DESCRIPTION\)/g)].length,
    3,
  );
  assert.match(android, /'settings_wide': \[\]/);
  assert.match(android, /def capture_settings_wide\(/);
  assert.match(android, /configure_display\(1600, 1200, 240\)/);
  assert.match(android, /assert_selected_settings_category\('模型接口'\)/);
  assert.match(android, /android-settings-wide-\{style_key\}-\{theme_key\}-models/);
  assert.match(android, /android-settings-wide-\{style_key\}-light-font150-appearance/);
});

test('Windows 冒烟安全序列化 UIA 边界并用真实窗口可见性判断控件消失', () => {
  assert.match(windows, /function Format-UiCoordinate/);
  assert.match(windows, /\[double\]::IsPositiveInfinity/);
  assert.match(windows, /function Test-UiRectFinite/);
  const tree = windows.slice(
    windows.indexOf('function Save-WindowTree'),
    windows.indexOf('function Save-WindowScreenshot'),
  );
  assert.match(tree, /\(Format-UiRect \$rect\)/);
  assert.doesNotMatch(tree, /\[int\]\$rect/);
  assert.doesNotMatch(tree, /\{3\},\{4\},\{5\},\{6\}/);
  assert.match(windows, /public static extern bool IsWindowVisible\(IntPtr hWnd\)/);
  assert.match(windows, /function Get-UiOwnerWindow/);
  assert.match(windows, /RawViewWalker\.GetParent/);
  assert.match(windows, /function Test-UiElementVisible/);
  assert.match(windows, /\[Win32Click\]::IsWindowVisible\(\$handle\)/);
  assert.match(windows, /public const int SW_MAXIMIZE = 3/);
  assert.match(windows, /public const int SW_RESTORE = 9/);
  assert.match(windows, /ShowWindow\(IntPtr hWnd, int nCmdShow\)/);
  assert.match(windows, /IsZoomed\(IntPtr hWnd\)/);
  const waitHelpers = windows.slice(
    windows.indexOf('function Wait-Control('),
    windows.indexOf('function Wait-ProcessWindow('),
  );
  assert.match(waitHelpers, /try \{ \$element = \$window\.FindFirst[\s\S]*?\} catch \{ \$element = \$null \}/);
  assert.match(waitHelpers, /try \{[\s\S]*?\$controls = \$window\.FindAll[\s\S]*?\} catch \{ \$match = \$null \}/);
  const sendKeys = windows.slice(
    windows.indexOf('function Send-AppKeys'),
    windows.indexOf('function Wait-ElementFocused'),
  );
  assert.match(sendKeys, /\$Target = \$null/);
  assert.match(sendKeys, /Get-UiOwnerWindow \$Target/);
  assert.match(sendKeys, /\$Target\.SetFocus\(\)/);
  assert.match(sendKeys, /SetForegroundWindow/);
  const resize = windows.slice(
    windows.indexOf('function Resize-AppWindow'),
    windows.indexOf('function Assert-NavigationMode'),
  );
  assert.match(resize, /\[int\]\$MinAcceptedWidth = 0/);
  assert.match(resize, /\$MinAcceptedWidth -gt 0/);
  assert.match(resize, /\$rounded -ge \$MinAcceptedWidth/);
  assert.match(resize, /\$rounded -lt \(\$Width - 20\)/);
  assert.match(resize, /return \$rounded/);
  assert.match(resize, /if \(\[Win32Click\]::IsZoomed\(\$hwnd\)\)/);
  assert.match(resize, /ShowWindow\(\$hwnd, \[Win32Click\]::SW_RESTORE\)/);
  assert.match(resize, /无法在调整窗口前恢复普通状态/);
  const maximize = windows.slice(
    windows.indexOf('function Maximize-AppWindow'),
    windows.indexOf('function Assert-NavigationMode'),
  );
  assert.match(maximize, /\[int\]\$MinAcceptedWidth = 1008/);
  assert.match(maximize, /\[Win32Click\]::SW_MAXIMIZE/);
  assert.match(maximize, /\[Win32Click\]::IsZoomed\(\$currentHwnd\)/);
  assert.match(maximize, /\$rounded -ge \$MinAcceptedWidth/);
  assert.match(maximize, /\$stableWidth/);
  assert.match(maximize, /return \$rounded/);
  assert.match(maximize, /throw "最大化后窗口宽度不足 \$\{MinAcceptedWidth\}px/);
  assert.match(windows, /\$expandedWidth = Maximize-AppWindow \$app 1008/);
  assert.match(windows, /Record-Mode \$app 'windows-expanded-sidebar' \$expandedWidth/);
  assert.match(windows, /\$restartedExpandedWidth = Maximize-AppWindow \$app 1008/);
  assert.match(windows, /\$restartedExpandedWidth -ge 1008/);
  assert.match(windows, /\$ok = \$rect\.Width -ge 150/);
  assert.doesNotMatch(windows, /Record-Mode \$app 'windows-expanded-sidebar' 1400/);
  assert.doesNotMatch(windows, /Resize-AppWindow \$app 1400 820/);
  const compact = windows.slice(
    windows.indexOf('function Set-CompactAppWindow'),
    windows.indexOf('function Assert-ClickablesInBounds'),
  );
  assert.match(compact, /Resize-AppWindow \$Process 800 820/);
  assert.match(compact, /Assert-NavigationMode \$Process 'compactRail'/);
  assert.doesNotMatch(windows, /Resize-AppWindow \$app 800 820/);
  assert.equal(
    [...windows.matchAll(/^\s+Set-CompactAppWindow \$app$/gm)].length,
    6,
  );
  assert.match(windows, /function Capture-SettingsCategorySurface\(/);
  assert.match(windows, /\$prefix = "windows-settings-wide-\$StyleKey-\$ThemeKey\$Suffix"/);
  assert.match(windows, /Capture-SettingsCategorySurface \$app \$combo\.StyleKey \$combo\.ThemeKey/);
  assert.match(windows, /Capture-SettingsCategorySurface \$app 'md3' 'light' '-font150'/);
  assert.match(windows, /Capture-SettingsCategorySurface \$app 'winui' 'light' '-font150'/);
  const wideCapture = windows.slice(
    windows.indexOf("Write-Host '[smoke] capturing wide settings categories'"),
    windows.indexOf("Write-Host '[smoke] opening project'"),
  );
  assert.match(
    wideCapture,
    /Capture-SettingsCategorySurface \$app 'winui' 'light' '-font150'[\s\S]*?Select-Appearance \$app @\('圆润', '深色', '减弱动效'\)[\s\S]*?Set-SystemTextScale \$previousTextScale/,
    '宽布局取证后必须恢复既有后续断言所依赖的初始外观',
  );
  const fontScale = windows.slice(
    windows.indexOf("Assert-Check 'windows-appearance-persist-dark'"),
    windows.indexOf('Set-SystemTextScale $previousTextScale'),
  );
  const baselineMeasure = fontScale.indexOf('$baselineButtonRect');
  const scaledMeasure = fontScale.indexOf('$scaledButtonRect');
  assert.ok(fontScale.indexOf('Set-CompactAppWindow $app') >= 0);
  assert.ok(
    fontScale.indexOf('Set-CompactAppWindow $app') < baselineMeasure,
    'baseline 测量前必须等待 compactRail',
  );
  assert.ok(
    fontScale.lastIndexOf('Set-CompactAppWindow $app', scaledMeasure) > baselineMeasure,
    'scaled 测量前必须等待 compactRail',
  );
  const navigation = windows.slice(
    windows.indexOf('function Assert-NavigationMode'),
    windows.indexOf('function Assert-ClickablesInBounds'),
  );
  assert.match(navigation, /\[int\]\$TimeoutSeconds = 10/);
  assert.match(navigation, /\$rect\.Width -le 100/);
  assert.match(navigation, /\(\$rect\.Left - \$windowRect\.Left\) -le 48/);
  assert.match(navigation, /\$rect\.Width -ge 150/);
  assert.match(navigation, /Start-Sleep -Milliseconds 250/);
  assert.match(navigation, /while \(-not \$ok -and \[DateTime\]::UtcNow -lt \$deadline\)/);
  assert.match(navigation, /Assert-Check "windows-\$Expected-layout" \$ok \$detail/);
  const gone = windows.slice(
    windows.indexOf('function Wait-ControlGone'),
    windows.indexOf('function Restart-SmokeApp'),
  );
  assert.match(gone, /Test-UiElementVisible \$el/);
  assert.doesNotMatch(gone, /\$el\.Current\.IsOffscreen/);
  const escapeFlow = windows.slice(
    windows.indexOf("Send-AppKeys $app '{ESC}'"),
    windows.indexOf("Set-ProjectName $app '代数'"),
  );
  assert.match(escapeFlow, /Wait-ControlGone \$app '项目名称'/);
  assert.match(escapeFlow, /Assert-Check 'windows-escape-closes-dialog'/);
  assert.match(escapeFlow, /Wait-Control \$app '新建项目'/);
  assert.match(escapeFlow, /Send-AppKeys \$app '\{ESC\}' \$dialogInput/);
});

test('Windows CI 在原生冒烟前设置可验证展开侧栏的 1920×1080 显示分辨率', () => {
  for (const workflow of [buildWorkflow, releaseWorkflow]) {
    const step = workflow.indexOf('name: 设置宽窗口验收显示分辨率');
    const resolution = workflow.indexOf(
      'Set-DisplayResolution -Width 1920 -Height 1080 -Force',
    );
    const smoke = workflow.indexOf('./scripts/smoke-native-windows.ps1');
    assert.ok(step >= 0, '缺少设置显示分辨率步骤');
    assert.ok(resolution > step, '显示分辨率步骤必须使用 Set-DisplayResolution 1920×1080');
    assert.ok(smoke > resolution, '显示分辨率必须在 Windows 冒烟前设置');
    assert.match(
      workflow.slice(step, smoke),
      /shell: pwsh[\s\S]*Set-DisplayResolution -Width 1920 -Height 1080 -Force/,
    );
  }
});

test('原生冒烟在既有流程之后追加真实检索抵达与回查会话检查，不删除旧项', () => {
  assert.match(android, /def check_search_arrival_android\(\):/);
  const androidFlow = android.slice(
    android.indexOf("if '--review-undo-only' in sys.argv[2:]"),
  );
  const provenanceAt = androidFlow.indexOf('check_card_provenance_android()');
  const searchAt = androidFlow.indexOf('check_search_arrival_android()');
  const passedAt = androidFlow.indexOf("MATRIX['status'] = 'passed'", Math.max(searchAt, 0));
  assert.ok(provenanceAt >= 0, '既有出处回查流程必须保留');
  assert.ok(searchAt > provenanceAt, '检索抵达检查应追加在既有流程之后');
  assert.ok(passedAt > searchAt, '检索抵达检查必须在最终 passed 之前执行');
  for (const marker of [
    "record(\n        'android-search-arrival-card',",
    "record(\n        'android-search-return-restores-session',",
    "record(\n        'android-search-explicit-leave-clears-origin',",
    "card_attrs = find(result_front, timeout=30)",
    "scroll_to_top()",
    "find_edit('搜索学习内容')",
    "assert_absent('显示答案'",
    "assert_absent('正面'",
    "visible_modal_control(result_label, attempts=16)",
  ]) {
    assert.ok(android.replace(/\r\n/g, '\n').includes(marker), `Android 检索冒烟缺少 ${marker}`);
  }
  assert.match(android, /def assert_absent\(label, timeout=2\.0, detail=''\):/);
  assert.match(
    android,
    /record\('android-review-undo-followup-card-completed'[\s\S]*?adb\('shell', 'pm', 'clear', APP\)\s*return_to_projects_android\(\)\s*for spec in UNDO_TODAY_PROJECTS:/,
    '撤回 A 段结束后须清空模拟器应用数据隔离开约 10 分钟学习步骤后再断言 Today 恰为两项',
  );

  const windowsFlow = windows.slice(windows.indexOf("Write-Host '[smoke] search arrival"));
  assert.ok(windowsFlow.length > 0);
  for (const marker of [
    "'windows-search-arrival-card-in-view'",
    "'windows-search-arrival-card'",
    "'windows-search-return-restores-session'",
    "'windows-search-explicit-leave-clears-origin'",
    "Wait-Control $app '已定位到卡片' $null 20",
    "'windows-search-return-restored-result-visible'",
    "Wait-Control $app '搜索学习内容' ([System.Windows.Automation.ControlType]::Edit) 30",
    "Wait-ControlGone $app '显示答案'",
    "Wait-ControlGone $app '正面'",
  ]) {
    assert.ok(windowsFlow.includes(marker), `Windows 检索冒烟缺少 ${marker}`);
  }
  const backUpAt = windowsFlow.indexOf("Invoke-Control (Wait-Control $app '返回上一级'");
  const restoredInputAt = windowsFlow.indexOf(
    "$restoredInput = Wait-Control $app '搜索学习内容'",
  );
  assert.ok(
    backUpAt >= 0 && restoredInputAt > backUpAt,
    'Windows 回查流程应先从卡片返回上一级到更多，再通过顶层返回触发 Workspace.back 回到搜索',
  );
  assert.ok(
    windows.indexOf("Write-Host '[smoke] search arrival") >
      windows.indexOf("'windows-provenance-today-scores-normally-after-return'"),
    'Windows 检索检查追加在既有出处回查流程之后',
  );
});
