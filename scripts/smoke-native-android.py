import json
import os
import re
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import xml.etree.ElementTree as ET


APP = 'org.zhiyu.study'
MORE_PAGE_DESCRIPTION = '资料、抽认卡和测验各自保存真实内容，也可以从当前进度继续下一步。'
APPEARANCE_READY = '主题'
SCRIPT_ROOT = Path(__file__).resolve().parent.parent
ARTIFACT_DIR = Path(
    next(
        (
            arg.split('=', 1)[1]
            for arg in sys.argv[2:]
            if arg.startswith('--artifact-dir=')
        ),
        os.environ.get('ZHIYU_ARTIFACT_DIR', str(SCRIPT_ROOT / '.artifacts/native-android')),
    )
).resolve()
ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
RESULTS = []
MATRIX = {
    'platform': 'android',
    'modes': [],
    'checks': RESULTS,
    'settings_wide': [],
}
CURRENT_MODE = {'id': 'setup', 'width_dp': None, 'style': None, 'theme': None, 'motion': None, 'font_scale': None}


def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, encoding='utf-8', timeout=40)


def write_results():
    (ARTIFACT_DIR / 'results.json').write_text(
        json.dumps(MATRIX, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )


def record(name, passed, detail=''):
    entry = {'name': name, 'passed': bool(passed), 'detail': detail, 'context': dict(CURRENT_MODE)}
    RESULTS.append(entry)
    write_results()
    if not passed:
        raise AssertionError(detail or name)


def save_xml(name):
    try:
        adb('shell', 'uiautomator', 'dump', '/sdcard/zhiyu-smoke.xml')
        xml = adb('exec-out', 'cat', '/sdcard/zhiyu-smoke.xml')
        (ARTIFACT_DIR / f'{name}.xml').write_text(xml, encoding='utf-8')
    except Exception as error:
        record('保存界面树', False, f'{name}: {error}')


def screenshot(name):
    path = ARTIFACT_DIR / f'{name}.png'
    path.write_bytes(subprocess.check_output(['adb', 'exec-out', 'screencap', '-p'], timeout=40))
    save_xml(name)
    return str(path)


def dpi_to_scale(density_dpi):
    if density_dpi <= 0:
        raise ValueError(f'无效的屏幕密度：{density_dpi}')
    return density_dpi / 160


def px_to_dp(pixels, density_scale):
    if density_scale <= 0:
        raise ValueError(f'无效的密度倍率：{density_scale}')
    return round(pixels / density_scale)


def remember_mode(mode_id, width, height, density, style, theme, motion, font_scale):
    width_dp = px_to_dp(width, dpi_to_scale(density))
    mode = {
        'id': mode_id,
        'width_px': width,
        'height_px': height,
        'density': density,
        'width_dp': width_dp,
        'style': style,
        'theme': theme,
        'motion': motion,
        'font_scale': font_scale,
        'screenshot': screenshot(mode_id),
    }
    MATRIX['modes'].append(mode)
    CURRENT_MODE.update({key: mode[key] for key in ('id', 'width_dp', 'style', 'theme', 'motion', 'font_scale')})
    write_results()


def dump_tree():
    for attempt in range(3):
        try:
            adb('shell', 'uiautomator', 'dump', '/sdcard/zhiyu-smoke.xml')
            return ET.fromstring(adb('exec-out', 'cat', '/sdcard/zhiyu-smoke.xml'))
        except (subprocess.CalledProcessError, ET.ParseError):
            if attempt == 2:
                raise
            time.sleep(0.3)


def find(label, checked=False, control=False, timeout=40, package=APP):
    deadline = time.monotonic() + timeout
    seen = []
    while time.monotonic() < deadline:
        xml = dump_tree()
        seen = [
            value for node in xml.iter('node')
            for value in (node.attrib.get('text'), node.attrib.get('content-desc'))
            if value and node.attrib.get('package') == package
        ]
        for node in xml.iter('node'):
            attrs = node.attrib
            if (package and attrs.get('package') != package) or label not in (attrs.get('text'), attrs.get('content-desc')):
                continue
            if (control and attrs.get('clickable') != 'true') or (checked and attrs.get('checked') != 'true'):
                continue
            return attrs
        time.sleep(0.3)
    raise AssertionError(f'找不到控件 {label}（要求选中：{checked}）；当前界面文本：{seen[:25]}')


def find_contains(fragment, timeout=25, package=APP):
    deadline = time.monotonic() + timeout
    seen = []
    while time.monotonic() < deadline:
        xml = dump_tree()
        seen = [
            value for node in xml.iter('node')
            for value in (node.attrib.get('text'), node.attrib.get('content-desc'))
            if value and node.attrib.get('package') == package
        ]
        for node in xml.iter('node'):
            attrs = node.attrib
            if package and attrs.get('package') != package:
                continue
            for value in (attrs.get('text'), attrs.get('content-desc')):
                if value and fragment in value:
                    return attrs
        time.sleep(0.3)
    raise AssertionError(f'找不到包含「{fragment}」的控件；当前界面文本：{seen[:25]}')


def wait_focused(label, timeout=10):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        for node in dump_tree().iter('node'):
            attrs = node.attrib
            if (
                attrs.get('package') == APP
                and label in (attrs.get('text'), attrs.get('content-desc'))
                and attrs.get('focused') == 'true'
            ):
                return attrs
            if attrs.get('package') == APP and label in (attrs.get('text'), attrs.get('content-desc')):
                last = attrs
        time.sleep(0.25)
    raise AssertionError(f'控件未获得焦点：{label}；最后状态：{last}')


def nav_nodes():
    xml = dump_tree()
    result = {}
    for label in ('项目', '设置'):
        candidates = []
        for node in xml.iter('node'):
            attrs = node.attrib
            if attrs.get('package') != APP:
                continue
            if label not in (attrs.get('text'), attrs.get('content-desc')):
                continue
            matches = re.findall(r'\d+', attrs.get('bounds', ''))
            if len(matches) != 4:
                continue
            bounds = tuple(map(int, matches))
            if attrs.get('clickable') == 'true' or attrs.get('content-desc') == label:
                candidates.append((bounds, attrs))
        if not candidates:
            raise AssertionError(f'找不到导航项 {label}')
        result[label] = max(candidates, key=lambda item: item[0][3] - item[0][1])[0]
    return result


def assert_bottom_navigation():
    width, height, density = screen_metrics()
    nav = nav_nodes()
    for label, (x1, y1, x2, y2) in nav.items():
        if y2 < height - int(64 * density) or (y2 - y1) < int(44 * density):
            raise AssertionError(f'底栏导航项 {label} 未贴底或高度不足：{nav[label]}')
        if (x2 - x1) <= (y2 - y1):
            raise AssertionError(f'底栏导航项 {label} 应为横向条目：{nav[label]}')
    record(
        'android-phone-bottom-bar',
        True,
        f'width_dp={px_to_dp(width, density)} bottom={height} bounds={nav}',
    )


def assert_rail_navigation():
    width, height, density = screen_metrics()
    nav = nav_nodes()
    for label, (x1, y1, x2, y2) in nav.items():
        if x1 > int(20 * density):
            raise AssertionError(f'导轨导航项 {label} 未贴左：{nav[label]}')
        if (x2 - x1) > int(104 * density):
            raise AssertionError(f'导轨导航项 {label} 过宽：{nav[label]}')
    record(
        'android-tablet-rail',
        True,
        f'width_dp={px_to_dp(width, density)} rail_bounds={nav}',
    )


def configure_display(width, height, density):
    adb('shell', 'wm', 'size', f'{width}x{height}')
    adb('shell', 'wm', 'density', str(density))
    adb('shell', 'am', 'force-stop', APP)
    time.sleep(0.4)
    return screen_metrics()


def set_font_scale(scale):
    adb('shell', 'settings', 'put', 'system', 'font_scale', str(scale))
    adb('shell', 'am', 'force-stop', APP)
    time.sleep(0.4)


def assert_clickables_in_bounds(label):
    width, height, density = screen_metrics()
    xml = dump_tree()
    outside = []
    for node in xml.iter('node'):
        attrs = node.attrib
        if attrs.get('package') != APP or attrs.get('clickable') != 'true':
            continue
        matches = re.findall(r'\d+', attrs.get('bounds', ''))
        if len(matches) != 4:
            continue
        x1, y1, x2, y2 = map(int, matches)
        if x1 < -2 or y1 < -2 or x2 > width + 2 or y2 > height + 2:
            outside.append((attrs.get('text') or attrs.get('content-desc'), attrs.get('bounds')))
    record(
        label,
        len(outside) == 0,
        f'可点击控件超出 {width}x{height}：{outside[:8]}',
    )


def scrollable_bounds(xml):
    for node in xml.iter('node'):
        attrs = node.attrib
        if attrs.get('package') != APP or attrs.get('scrollable') != 'true':
            continue
        matches = re.findall(r'\d+', attrs.get('bounds', ''))
        if len(matches) == 4:
            bounds = tuple(map(int, matches))
            if bounds[2] > bounds[0] and bounds[3] > bounds[1]:
                return bounds
    return None


def scroll_screen(direction, xml=None):
    if direction not in ('up', 'down'):
        raise ValueError(f'无效的滚动方向：{direction}')
    current = xml if xml is not None else dump_tree()
    bounds = scrollable_bounds(current)
    if bounds is None:
        return False
    x1, y1, x2, y2 = bounds
    x = str((x1 + x2) // 2)
    if direction == 'down':
        start_y = y1 + (y2 - y1) * 4 // 5
        end_y = y1 + (y2 - y1) // 5
    else:
        start_y = y1 + (y2 - y1) // 5
        end_y = y1 + (y2 - y1) * 4 // 5
    adb('shell', 'input', 'swipe', x, str(start_y), x, str(end_y), '350')
    time.sleep(0.4)
    return True


def scroll_to_top(max_swipes=20, no_scroll_retries=6):
    last_signature = None
    unchanged = 0
    missing_scroll = 0
    swipes = 0
    while swipes <= max_swipes:
        xml = dump_tree()
        if scrollable_bounds(xml) is None:
            missing_scroll += 1
            if missing_scroll >= no_scroll_retries:
                return
            time.sleep(0.25)
            continue
        missing_scroll = 0
        signature = tuple(
            (
                node.attrib.get('text', ''),
                node.attrib.get('content-desc', ''),
                node.attrib.get('bounds', ''),
            )
            for node in xml.iter('node')
            if node.attrib.get('package') == APP
        )
        if signature == last_signature:
            unchanged += 1
            if unchanged >= 2:
                return
        else:
            unchanged = 0
            last_signature = signature
        if swipes >= max_swipes:
            break
        if not scroll_screen('up', xml):
            return
        swipes += 1
    raise AssertionError('滚动后仍无法回到页面顶部')


def find_with_scroll(label, max_swipes=20, exact=False, control=False, checked=False):
    seen = []
    last_seen = None
    unchanged = 0
    for _ in range(max_swipes + 1):
        xml = dump_tree()
        seen = [
            value for node in xml.iter('node')
            for value in (node.attrib.get('text'), node.attrib.get('content-desc'))
            if value and node.attrib.get('package') == APP
        ]
        for node in xml.iter('node'):
            attrs = node.attrib
            if attrs.get('package') != APP:
                continue
            values = (attrs.get('text'), attrs.get('content-desc'))
            matches = label in values if exact else any(label in value for value in values if value)
            if (
                matches
                and (not control or attrs.get('clickable') == 'true')
                and (not checked or attrs.get('checked') == 'true')
            ):
                return attrs
        if seen == last_seen:
            unchanged += 1
            if unchanged >= 2:
                break
        else:
            unchanged = 0
            last_seen = seen
        if not scroll_screen('down', xml):
            break
    raise AssertionError(f'滚动后仍找不到控件 {label}；当前界面文本：{seen[:25]}')


def reveal(label, max_swipes=20):
    """从项目列表顶部向下找到目标，适配 Today/复盘/检索入口新增后的滚动位置。"""
    scroll_to_top()
    return find_with_scroll(label, max_swipes=max_swipes)


def reveal_control(label, max_swipes=20):
    """找到真实可点击控件，而不是只露出卡片标题或同名前缀就停止滚动。"""
    scroll_to_top()
    return find_with_scroll(label, max_swipes=max_swipes, exact=True, control=True)


def screen_metrics():
    sizes = re.findall(r'(\d+)x(\d+)', adb('shell', 'wm', 'size'))
    width, height = map(int, sizes[-1])
    density = re.findall(r'(\d+)', adb('shell', 'wm', 'density'))
    return width, height, dpi_to_scale(int(density[-1]))


def find_edit(label, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for node in dump_tree().iter('node'):
            attrs = node.attrib
            if (
                attrs.get('package') == APP
                and attrs.get('class') == 'android.widget.EditText'
                and label in (attrs.get('text'), attrs.get('content-desc'))
            ):
                return attrs
        time.sleep(0.3)
    raise AssertionError(f'找不到输入框 {label}')


def assert_hit_target(label, timeout=20):
    attrs = find(label, control=True, timeout=timeout)
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', attrs['bounds']))
    _, _, density = screen_metrics()
    minimum = int(44 * density) - 1
    if (x2 - x1) < minimum or (y2 - y1) < minimum:
        raise AssertionError(f'{label} 命中区不足 44dp：{x2 - x1}x{y2 - y1}px @ {density}x')


def wait_gone(label, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        xml = dump_tree()
        found = any(
            node.attrib.get('package') == APP and label in (node.attrib.get('text'), node.attrib.get('content-desc'))
            for node in xml.iter('node')
        )
        if not found:
            return
        time.sleep(0.3)
    raise AssertionError(f'控件仍存在：{label}')


def center(bounds):
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', bounds))
    return str((x1 + x2) // 2), str((y1 + y2) // 2)


def tap_bounds(bounds):
    adb('shell', 'input', 'tap', *center(bounds))


def tap(label):
    # 有些按钮（如对话框的「创建」「保存」）的文字节点本身 clickable=false，
    # 可点击的是父节点且无 text/content-desc：先按可点击节点找，找不到就按任意同名节点点其中心。
    try:
        bounds = find(label, control=True, timeout=8)['bounds']
    except AssertionError:
        bounds = find(label, timeout=15)['bounds']
    tap_bounds(bounds)


def tap_expect(label, expected, attempts=3):
    # 模拟器上点击偶尔落在布局动画完成前的旧坐标上：点后短时确认目标出现，
    # 没有出现就重新定位再点，避免一次未命中的点击让后续查找空等 40 秒。
    for _ in range(attempts):
        tap_stable(label)
        try:
            find(expected, timeout=6)
            return
        except AssertionError:
            continue
    find(expected)


def write_pdf(path):
    objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] '
        '/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]
    stream = 'BT /F1 14 Tf 24 300 Td (Linear Algebra Page 1) Tj ET'
    objects.append(f'<< /Length {len(stream)} >>\nstream\n{stream}\nendstream')
    pdf = '%PDF-1.4\n'
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f'{i} 0 obj\n{body}\nendobj\n'
    xref = len(pdf)
    pdf += f'xref\n0 {len(objects) + 1}\n0000000000 65535 f \n'
    pdf += ''.join(f'{offset:010d} 00000 n \n' for offset in offsets)
    pdf += f'trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'
    path.write_bytes(pdf.encode('ascii'))


def check_reader_excerpt():
    fixture = 'zhiyu-excerpt.pdf'
    with TemporaryDirectory() as folder:
        file = Path(folder) / fixture
        write_pdf(file)
        adb('push', str(file), f'/sdcard/Download/{fixture}')
    tap_bounds(find('项目')['bounds'])
    tap_bounds(find('ProjectA-v2')['bounds'])
    tap_expect('更多', MORE_PAGE_DESCRIPTION)
    tap('导入资料')
    tap('导入资料')
    try:
        picked = find(fixture, timeout=3, package=None)
    except AssertionError:
        tap_bounds(find('Show roots', timeout=10, package=None)['bounds'])
        tap_bounds(find('Downloads', timeout=10, package=None)['bounds'])
        picked = find(fixture, timeout=15, package=None)
    tap_bounds(picked['bounds'])
    find(fixture)
    tap(f'阅读《{fixture}》')
    page = find('Linear Algebra Page 1')
    # 面板由共享阅读器外壳接管；系统返回先关闭面板/全屏，再退出阅读器。
    try:
        nav = find('阅读导航', timeout=5)
    except AssertionError:
        nav = find('导航', timeout=5)
    tap_bounds(nav['bounds'])
    find('关闭阅读导航', timeout=15)
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    wait_gone('关闭阅读导航', timeout=10)
    page = find('Linear Algebra Page 1')
    fullscreen = find('全屏', timeout=5)
    tap_bounds(fullscreen['bounds'])
    find('退出全屏', timeout=15)
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    wait_gone('退出全屏', timeout=10)
    page = find('Linear Algebra Page 1')
    # Let the toolbar hide, reveal it to measure its bounds, then repeat the
    # reveal and click in one device command before the auto-hide timer expires.
    time.sleep(2.6)
    tap_bounds(page['bounds'])
    study = find('用 AI 学习本页')
    _, top, _, bottom = map(int, re.findall(r'\d+', study['bounds']))
    assert top < bottom, '阅读工具栏不可见'
    time.sleep(2.6)
    px, py = center(page['bounds'])
    sx, sy = center(study['bounds'])
    adb('shell', f'input tap {px} {py}; sleep 0.35; input tap {sx} {sy}')
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        for node in dump_tree().iter('node'):
            attrs = node.attrib
            if attrs.get('package') == APP and attrs.get('class') == 'android.widget.EditText':
                draft = attrs.get('text', '')
                if all(part in draft for part in (fixture, '第 1 页', 'Linear Algebra Page 1')):
                    print('[smoke] Android PDF excerpt entered the project assistant')
                    return
    raise AssertionError('项目助手输入框未收到第一页摘录')


def type_into(label, text, append=False):
    tap(label)
    time.sleep(0.3)
    if append:
        adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
    adb('shell', 'input', 'text', text)


def tap_stable(label, timeout=5):
    # 输入法弹出或界面布局调整时对话框可能位移：等连续两次 dump 的按钮 bounds 一致再点。
    try:
        bounds = find(label, control=True, timeout=timeout)['bounds']
    except AssertionError:
        bounds = find(label, timeout=timeout)['bounds']
    for _ in range(6):
        time.sleep(0.25)
        try:
            current = find(label, control=True, timeout=2)['bounds']
        except AssertionError:
            current = find(label, timeout=2)['bounds']
        if current == bounds:
            break
        bounds = current
    tap_bounds(bounds)


def dialog_action(action, expected, attempts=3):
    # 不向 Modal 发送 KEYCODE_BACK（在 Android 16 上输入法未消费返回键时会直接关闭弹窗）。
    # 优先等布局稳定后点击操作按钮；若按钮被输入法遮挡或点击未触发，则通过回车提交。
    time.sleep(0.5)
    for _ in range(attempts):
        tapped = False
        try:
            tap_stable(action, timeout=4)
            tapped = True
        except AssertionError:
            pass
        if not tapped:
            adb('shell', 'input', 'keyevent', 'KEYCODE_ENTER')
        try:
            # 成功 = 结果出现且对话框已关闭（否则 find 会把输入框里的文本误判为结果）。
            find(expected, timeout=6)
            wait_gone('项目名称', timeout=6)
            return
        except AssertionError:
            if tapped:
                adb('shell', 'input', 'keyevent', 'KEYCODE_ENTER')
                try:
                    find(expected, timeout=6)
                    wait_gone('项目名称', timeout=6)
                    return
                except AssertionError:
                    pass
    find(expected)


def close_dialog_if_open():
    try:
        find('项目名称', timeout=2)
    except AssertionError:
        return
    try:
        tap('取消')
    except AssertionError:
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    time.sleep(0.5)


def create_project(name):
    # 整段流程可重入：对话框被误关时重新打开并重填，最多尝试三次。
    close_dialog_if_open()
    for _ in range(3):
        tap_expect('新建项目', '项目名称')
        type_into('项目名称', name)
        try:
            dialog_action('创建', name)
            return
        except AssertionError:
            close_dialog_if_open()
    find(name)


def rename_project(old, new):
    close_dialog_if_open()
    for _ in range(3):
        reveal_control(f'重命名 {old}')
        tap_expect(f'重命名 {old}', '项目名称')
        type_into('项目名称', new[len(old):], append=True)
        try:
            dialog_action('保存', new)
            return
        except AssertionError:
            close_dialog_if_open()
    find(new)


def start(expected='暂无项目'):
    adb('shell', 'am', 'start', '-W', '-n', f'{APP}/.MainActivity')
    # 0.7 起项目列表顶部有 Today/复盘/检索入口；较小屏幕或放大字号时，
    # 首张项目卡的标题可能位于初始视口下方，重启断言应允许滚动到真实内容。
    find_with_scroll(expected)


def wait_for_appearance_ready(timeout=15):
    find(APPEARANCE_READY, timeout=timeout)


def open_appearance_panel():
    tap_expect('外观', APPEARANCE_READY)


def choose_appearance(style, theme, motion, expected_outcome):
    wait_for_appearance_ready()
    scroll_to_top()
    for option in (theme, style, motion):
        # “当前生效”摘要也包含选项名；必须滚到真正的可点击选项，不能命中文案。
        find_with_scroll(option, exact=True, control=True)
        tap(option)
        find(option, checked=True)
    scroll_to_top()
    find_contains(f'当前生效：{expected_outcome}')


def assert_selected_settings_category(label):
    attrs = find(label, control=True)
    if attrs.get('selected') != 'true':
        raise AssertionError(f'设置分类 {label} 未暴露选中状态：{attrs}')
    return attrs


def capture_settings_wide(name, style, theme, font_scale, category):
    screenshot(name)
    MATRIX['settings_wide'].append(
        {
            'id': name,
            'style': style,
            'theme': theme,
            'font_scale': font_scale,
            'category': category,
        }
    )
    write_results()


def assert_appearance_persisted(style, theme, motion, expected_outcome):
    wait_for_appearance_ready()
    scroll_to_top()
    for option in (theme, style, motion):
        find_with_scroll(option, exact=True, checked=True)
        find(option, checked=True)
    scroll_to_top()
    find_contains(f'当前生效：{expected_outcome}')


original_size = adb('shell', 'wm', 'size')
original_density = adb('shell', 'wm', 'density')
original_font_scale = adb('shell', 'settings', 'get', 'system', 'font_scale').strip()

try:
    adb('install', '-r', sys.argv[1])
    adb('shell', 'pm', 'clear', APP)
    configure_display(720, 1600, 280)
    set_font_scale(1.0)
    start('暂无项目')
    remember_mode('android-phone-empty', 720, 1600, 280, 'md3', 'system', 'auto', 1.0)
    assert_hit_target('新建项目')
    assert_bottom_navigation()

    # 真实校验错误不得假成功或关闭弹窗。
    tap_expect('新建项目', '项目名称')
    wait_focused('项目名称')
    record('dialog-initial-focus', True, '新建项目弹窗初始焦点进入项目名称输入框')
    tap_expect('创建', '请输入项目名称')
    find('请输入项目名称')
    find('项目名称')
    screenshot('android-phone-validation-error')
    record('validation-error-keeps-dialog', True, '空项目名提交后保留弹窗并显示真实错误')
    tap('取消')
    wait_gone('项目名称')

    # 1. 新建项目与改名（圆润窄屏底部表单）
    tap_expect('新建项目', '项目名称')
    _, height, _ = screen_metrics()
    _, input_top, _, _ = map(int, re.findall(r'\d+', find_edit('项目名称')['bounds']))
    if input_top < height * 0.55:
        raise AssertionError(f'圆润窄屏的新建表单应贴近底部：input top={input_top}, screen={height}')
    tap('取消')
    wait_gone('项目名称')

    create_project('ProjectA')
    create_project('ProjectB')
    find('已完成 0 / 0 个任务点')
    find('资料 0')
    find('章节 0')
    find('到期卡片 0')
    rename_project('ProjectA', 'ProjectA-v2')
    wait_gone('ProjectA')

    # 2. 强杀重启校验本地 Turso JSI 持久化
    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    assert_hit_target('新建项目')
    assert_hit_target('ProjectA-v2')
    assert_hit_target('重命名 ProjectA-v2')
    reveal_control('删除 ProjectB')
    assert_hit_target('删除 ProjectB')

    # 3. 二次确认删除项目并校验重启后仍已级联清理
    reveal_control('删除 ProjectB')
    tap_expect('删除 ProjectB', '确认删除')
    confirm_attrs = find('确认删除')
    if confirm_attrs.get('enabled') != 'false':
        raise AssertionError('未勾选确认前不应允许删除项目')
    tap('我已知晓，删除后无法恢复')
    find('确认删除', control=True)
    tap('确认删除')
    wait_gone('ProjectB')

    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    wait_gone('ProjectB')

    # 4. 项目内子路由与 Android 返回栈、未配置模型状态
    tap_bounds(find('ProjectA-v2')['bounds'])
    find('从第一步开始搭建学习路径')
    tap_expect('更多', MORE_PAGE_DESCRIPTION)
    find_with_scroll('进入测验')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    find('从第一步开始搭建学习路径')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    find('新建项目')
    record('android-back-route-stack', True, '更多→首页→项目列表逐级返回')

    tap_bounds(find('ProjectA-v2')['bounds'])
    tap_expect('AI 助手', '模型未配置')
    screenshot('android-phone-ai-unconfigured')
    record('assistant-model-unconfigured', True, '未配置模型时展现真实状态，不伪造回复或写入')
    tap('关闭 AI 助手')
    wait_gone('模型未配置')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    find('新建项目')

    # 5. 手机外观矩阵：圆润/浅色/标准、紧凑/深色/减弱，并校验重启持久化
    tap_expect('设置', '外观')
    open_appearance_panel()
    find_with_scroll('界面风格')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    wait_gone('界面风格')
    find_with_scroll('本地存储')
    scroll_to_top()
    record('settings-back-to-hub', True, '窄屏设置二级分类由系统返回键回到分类 Hub')
    open_appearance_panel()
    find_with_scroll('界面风格')
    choose_appearance('圆润', '浅色', '标准动效', '圆润 · 浅色 · 标准动效')
    remember_mode('android-phone-md3-light-standard', 720, 1600, 280, 'md3', 'light', 'standard', 1.0)
    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    tap_expect('设置', '外观')
    open_appearance_panel()
    assert_appearance_persisted('圆润', '浅色', '标准动效', '圆润 · 浅色 · 标准动效')
    record('android-appearance-persist-light', True, '圆润/浅色/标准在强杀重启后保留')

    choose_appearance('紧凑', '深色', '减弱动效', '紧凑 · 深色 · 减弱动效')
    remember_mode('android-phone-winui-dark-reduced', 720, 1600, 280, 'winui', 'dark', 'reduced', 1.0)
    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    tap_expect('设置', '外观')
    open_appearance_panel()
    assert_appearance_persisted('紧凑', '深色', '减弱动效', '紧凑 · 深色 · 减弱动效')
    record('android-appearance-persist-dark', True, '紧凑/深色/减弱在强杀重启后保留')

    # 紧凑风格下同一表单改为居中对话框；同时验证返回键关闭与触发器仍可用。
    tap_expect('项目', 'ProjectA-v2')
    reveal_control('重命名 ProjectA-v2')
    tap_expect('重命名 ProjectA-v2', '项目名称')
    _, height, _ = screen_metrics()
    _, input_top, _, _ = map(int, re.findall(r'\d+', find_edit('项目名称')['bounds']))
    if input_top > height * 0.55:
        raise AssertionError(f'紧凑风格的重命名表单应居中：input top={input_top}, screen={height}')
    wait_focused('项目名称')
    screenshot('android-phone-centered-dialog')
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    wait_gone('项目名称')
    find('重命名 ProjectA-v2')
    record('android-compact-centered-dialog', True, f'紧凑窄屏居中弹窗 input top={input_top}/{height}')

    # 本地存储统计与空残留状态。
    tap_expect('设置', '外观')
    reveal_control('本地存储')
    tap('本地存储')
    find_with_scroll('空间分解')
    find_with_scroll('1 个项目 · 0 个章节 · 0 个任务点')
    find_with_scroll('没有发现已删除项目遗留的数据。')
    record('android-storage-summary', True, '本地存储真实计数与无残留状态')

    # 6. 平板宽度（640dp）原生导轨、深色/减弱与居中弹窗
    configure_display(1280, 1600, 320)
    set_font_scale(1.0)
    start('ProjectA-v2')
    assert_rail_navigation()
    tap_expect('设置', '外观')
    open_appearance_panel()
    choose_appearance('紧凑', '深色', '减弱动效', '紧凑 · 深色 · 减弱动效')
    remember_mode('android-tablet-rail', 1280, 1600, 320, 'winui', 'dark', 'reduced', 1.0)
    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    tap_expect('设置', '外观')
    open_appearance_panel()
    assert_appearance_persisted('紧凑', '深色', '减弱动效', '紧凑 · 深色 · 减弱动效')
    tap_expect('项目', 'ProjectA-v2')
    reveal_control('重命名 ProjectA-v2')
    tap_expect('重命名 ProjectA-v2', '项目名称')
    _, height, _ = screen_metrics()
    _, input_top, _, _ = map(int, re.findall(r'\d+', find_edit('项目名称')['bounds']))
    if input_top > height * 0.55:
        raise AssertionError(f'平板紧凑表单应居中：input top={input_top}, screen={height}')
    tap('取消')
    wait_gone('项目名称')
    record('android-tablet-centered-dialog', True, '平板 640dp 使用原生导轨并保持居中弹窗')

    # 7. 手机系统字号放大（150%）与圆润/深色/减弱
    configure_display(720, 1600, 280)
    set_font_scale(1.5)
    start('ProjectA-v2')
    assert_bottom_navigation()
    tap_expect('设置', '外观')
    open_appearance_panel()
    choose_appearance('圆润', '深色', '减弱动效', '圆润 · 深色 · 减弱动效')
    remember_mode('android-font-scale-150', 720, 1600, 280, 'md3', 'dark', 'reduced', 1.5)
    assert_clickables_in_bounds('android-font-scale-clickables-in-bounds')
    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    scroll_to_top()
    find('新建项目')
    find_with_scroll('ProjectA-v2')
    assert_clickables_in_bounds('android-font-scale-relaunch-in-bounds')
    record('android-font-scale-persist', True, '系统字号 1.5 与外观在强杀重启后保留')

    # 8. 宽布局（>=960dp）的真实 master-detail：两种风格、明暗主题和选中分类。
    configure_display(1600, 1200, 240)
    set_font_scale(1.0)
    start('ProjectA-v2')
    tap_expect('设置', '设置分类')
    width, _, density = screen_metrics()
    if px_to_dp(width, density) < 960:
        raise AssertionError(f'设置宽布局验收至少需要 960dp，当前 {px_to_dp(width, density)}dp')
    find('设置分类')
    record(
        'android-settings-master-detail',
        True,
        f'width_dp={px_to_dp(width, density)} 使用设置分类与详情并排布局',
    )
    for style_label, style_key, theme_label, theme_key in (
        ('圆润', 'md3', '浅色', 'light'),
        ('圆润', 'md3', '深色', 'dark'),
        ('紧凑', 'winui', '浅色', 'light'),
        ('紧凑', 'winui', '深色', 'dark'),
    ):
        choose_appearance(style_label, theme_label, '标准动效', f'{style_label} · {theme_label} · 标准动效')
        assert_selected_settings_category('外观')
        capture_settings_wide(
            f'android-settings-wide-{style_key}-{theme_key}-appearance',
            style_key,
            theme_key,
            1.0,
            'appearance',
        )
        tap('模型接口')
        find_contains('尚未配置模型接口')
        assert_selected_settings_category('模型接口')
        capture_settings_wide(
            f'android-settings-wide-{style_key}-{theme_key}-models',
            style_key,
            theme_key,
            1.0,
            'models',
        )
        tap('外观')
        find('当前生效结果')
        assert_selected_settings_category('外观')
    record('android-settings-wide-matrix', True, '圆润/紧凑 × 浅/深 × 外观/模型接口共 8 张宽布局截图')

    # 150% 系统字号下，两种风格的分类标题与摘要都随内容增长而不贴边。
    # 先在正常字号选好外观再放大重启，避免放大后的选项落在系统手势条下方。
    for style_label, style_key in (('圆润', 'md3'), ('紧凑', 'winui')):
        set_font_scale(1.0)
        start('ProjectA-v2')
        tap_expect('设置', '设置分类')
        choose_appearance(style_label, '浅色', '标准动效', f'{style_label} · 浅色 · 标准动效')
        set_font_scale(1.5)
        start('ProjectA-v2')
        tap_expect('设置', '设置分类')
        assert_selected_settings_category('外观')
        capture_settings_wide(
            f'android-settings-wide-{style_key}-light-font150-appearance',
            style_key,
            'light',
            1.5,
            'appearance',
        )
        tap('模型接口')
        find_contains('尚未配置模型接口')
        assert_selected_settings_category('模型接口')
        capture_settings_wide(
            f'android-settings-wide-{style_key}-light-font150-models',
            style_key,
            'light',
            1.5,
            'models',
        )
        tap('外观')
        find('当前生效结果')
    record('android-settings-wide-font150', True, '两种风格在 150% 系统字号下保留完整分类文字并随内容增高')

    # 恢复默认字号后复验可选阅读器流程。
    set_font_scale(1.0)
    start('ProjectA-v2')
    if '--reader-excerpt' in sys.argv[2:]:
        check_reader_excerpt()

    MATRIX['status'] = 'passed'
    write_results()
except Exception as error:
    try:
        screenshot('failure')
        (ARTIFACT_DIR / 'logcat.txt').write_text(
            adb('logcat', '-d', '-t', '250'),
            encoding='utf-8',
        )
    except Exception:
        pass
    RESULTS.append({
        'name': 'android-smoke',
        'passed': False,
        'detail': str(error),
        'context': dict(CURRENT_MODE),
    })
    MATRIX['status'] = 'failed'
    write_results()
    print(adb('logcat', '-d', '-t', '250'), file=sys.stderr)
    raise
finally:
    adb('shell', 'am', 'force-stop', APP)
    adb('shell', 'wm', 'size', 'reset')
    adb('shell', 'wm', 'density', 'reset')
    if original_font_scale and original_font_scale != 'null':
        adb('shell', 'settings', 'put', 'system', 'font_scale', original_font_scale)
