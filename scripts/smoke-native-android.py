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


def reveal_visible_control(label, max_swipes=16):
    """滚动到目标可点击控件真实露出在滚动视口内。

    放大字号后目标可能已出现在无障碍树但 bounds 仍在底栏之下；直接按该坐标
    注入会命中底栏导航。此 helper 不把“节点存在”当作“可点”。
    """
    scroll_to_top()
    for _ in range(max_swipes + 1):
        xml = dump_tree()
        root = xml.find('node')
        bottom = 1600
        if root is not None:
            match = re.findall(r'\d+', root.attrib.get('bounds', ''))
            if len(match) == 4:
                bottom = int(match[3])
        for node in xml.iter('node'):
            attrs = node.attrib
            if attrs.get('package') != APP or attrs.get('clickable') != 'true':
                continue
            if label not in (attrs.get('text'), attrs.get('content-desc')):
                continue
            match = re.findall(r'\d+', attrs.get('bounds', ''))
            if len(match) == 4:
                _, top, _, end = map(int, match)
                if end > top and top >= 84 and end <= bottom - 150:
                    return attrs
        if not scroll_screen('down', xml):
            break
    raise AssertionError(f'控件 {label} 未能滚动到安全可点击区域')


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


def assert_absent(label, timeout=2.0, detail=''):
    """真实负例：若目标控件出现则失败，用于验证未自动打开编辑/复习等会话。"""
    try:
        find(label, timeout=timeout)
    except AssertionError:
        return
    raise AssertionError(detail or f'不应出现控件：{label}')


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


def modal_visible_bottom():
    ime = 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method')
    # 实测软键盘顶边约在 y=1000；底部操作完整露出到 977 仍可直接点击。
    return 990 if ime else 1585


def visible_modal_field(label, attempts=10):
    """在 AppModal 自己的滚动区露出真实 EditText，避免命中被输入法遮住的无效 bounds。"""
    for _ in range(attempts):
        limit = modal_visible_bottom()
        for node in app_nodes():
            if node.get('content-desc') != label or node.get('class') != 'android.widget.EditText':
                continue
            match = re.findall(r'\d+', node.get('bounds', ''))
            if len(match) == 4:
                _, top, _, bottom = map(int, match)
                if bottom > top and top >= 80 and bottom <= limit:
                    return node
        adb('shell', 'input', 'swipe', '360', '840', '360', '380', '320')
        time.sleep(0.4)
    raise AssertionError(f'弹窗字段 {label} 未能滚动到输入法上方')


def visible_modal_control(label, attempts=12):
    """不收起输入法，直接把弹窗底部操作滚到键盘上方真实可点位置。"""
    for _ in range(attempts):
        limit = modal_visible_bottom()
        for node in app_nodes():
            if node.get('clickable') != 'true' or label not in node_texts(node):
                continue
            match = re.findall(r'\d+', node.get('bounds', ''))
            if len(match) == 4:
                _, top, _, bottom = map(int, match)
                if bottom > top and top >= 80 and bottom <= limit:
                    return node
        adb('shell', 'input', 'swipe', '360', '840', '360', '380', '320')
        time.sleep(0.4)
    raise AssertionError(f'弹窗操作 {label} 未能滚动到输入法上方')


def fill_excerpt_modal_field(label, value):
    # 全程不发送 BACK：在部分模拟器上 IME 未消费返回会直接关掉 AppModal。
    # 保持键盘打开，只把目标输入/提交滚到键盘上方。
    attrs = visible_modal_field(label)
    tap_bounds(attrs['bounds'])
    time.sleep(0.6)
    adb('shell', 'input', 'text', value)
    time.sleep(0.5)
    actual = next(
        (
            node.get('text')
            for node in app_nodes()
            if node.get('content-desc') == label and node.get('class') == 'android.widget.EditText'
        ),
        None,
    )
    if actual != value:
        raise AssertionError(f'弹窗字段 {label} 实际写入 {actual!r}，预期 {value!r}')


def press_visible_modal_control(label, attempts=5):
    """输入法自动收起会改变弹窗底部操作的位置；每次点击前重测并确认操作已消失。"""
    for _ in range(attempts):
        attrs = visible_modal_control(label)
        time.sleep(0.25)
        stable = visible_modal_control(label)
        tap_bounds(stable['bounds'])
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            still_there = any(
                node.get('clickable') == 'true' and label in node_texts(node)
                for node in app_nodes()
            )
            if not still_there:
                return
            time.sleep(0.2)
        time.sleep(0.25)
    raise AssertionError(f'弹窗操作「{label}」点击后仍未完成')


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


UNDO_FOCUS_PROJECT = 'UndoFocus'
UNDO_FOCUS_CHAPTER = 'UndoChapter'
UNDO_FOCUS_DECK = 'UndoDeck'
UNDO_FOCUS_CARDS = [
    ('UndoFocus-FrontA', 'UndoFocus-BackA'),
    ('UndoFocus-FrontB', 'UndoFocus-BackB'),
    ('UndoFocus-FrontC', 'UndoFocus-BackC'),
]
UNDO_TODAY_PROJECTS = [
    {
        'project': 'UndoTodayA',
        'chapter': 'TodayChapterA',
        'deck': 'DeckTodayA',
        'front': 'TodayA-Front',
        'back': 'TodayA-Back',
    },
    {
        'project': 'UndoTodayB',
        'chapter': 'TodayChapterB',
        'deck': 'DeckTodayB',
        'front': 'TodayB-Front',
        'back': 'TodayB-Back',
    },
]
REVIEW_UNDO_LABEL = '撤回上一张评分'


def app_nodes(xml=None):
    current = xml if xml is not None else dump_tree()
    return [node.attrib for node in current.iter('node') if node.attrib.get('package') == APP]


def node_texts(attrs):
    return tuple(value for value in (attrs.get('text'), attrs.get('content-desc')) if value)


def text_present(fragment, exact=False, xml=None):
    for attrs in app_nodes(xml):
        for value in node_texts(attrs):
            if (value == fragment) if exact else (fragment in value):
                return True
    return False


def text_occurrences(fragment, exact=True):
    return sum(
        1
        for attrs in app_nodes()
        for value in node_texts(attrs)
        if ((value == fragment) if exact else (fragment in value))
    )


def completed_decks_line():
    attrs = find_contains('已完成牌组任务点：')
    value = attrs.get('text') or attrs.get('content-desc') or ''
    return re.sub(r'\s+', '', value)


def wait_text_gone(fragment, timeout=15, exact=False, label=None):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not text_present(fragment, exact=exact):
            return
        time.sleep(0.25)
    raise AssertionError(
        f'界面仍包含文本 {label or fragment}；当前界面文本：{sorted({v for n in app_nodes() for v in node_texts(n)})[:30]}'
    )


def find_button_prefix(prefix, timeout=25):
    """查找可点击且可用的按钮：兼容带动态间隔的评分按钮「良好（…）」。"""
    deadline = time.monotonic() + timeout
    seen = []
    while time.monotonic() < deadline:
        nodes = app_nodes()
        seen = [
            value
            for attrs in nodes
            if attrs.get('clickable') == 'true' and attrs.get('enabled') != 'false'
            for value in node_texts(attrs)
        ]
        for attrs in nodes:
            if attrs.get('clickable') != 'true' or attrs.get('enabled') == 'false':
                continue
            if any(value.startswith(prefix) for value in node_texts(attrs)):
                return attrs
        time.sleep(0.3)
    raise AssertionError(f'找不到可用且以「{prefix}」开头的按钮；当前可点击控件：{seen[:25]}')


def wait_button_prefix_gone(prefix, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not any(
            attrs.get('clickable') == 'true'
            and any(value.startswith(prefix) for value in node_texts(attrs))
            for attrs in app_nodes()
        ):
            return
        time.sleep(0.25)
    raise AssertionError(f'按钮「{prefix}…」仍然存在')


def reveal_prefix_button(prefix, max_swipes=10):
    """滚动到以 prefix 开头的可用按钮；返回其当前 bounds。"""
    scroll_to_top()
    last_seen = None
    unchanged = 0
    for _ in range(max_swipes + 1):
        xml = dump_tree()
        for attrs in app_nodes(xml):
            if attrs.get('clickable') == 'true' and attrs.get('enabled') != 'false':
                if any(value.startswith(prefix) for value in node_texts(attrs)):
                    return attrs
        seen = [(n.get('text'), n.get('content-desc'), n.get('bounds')) for n in app_nodes(xml)]
        if seen == last_seen:
            unchanged += 1
            if unchanged >= 2:
                break
        else:
            unchanged = 0
            last_seen = seen
        if not scroll_screen('down', xml):
            break
    raise AssertionError(f'滚动后仍找不到以「{prefix}」开头的可用按钮')


def wait_enabled_exact(label, timeout=25):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        for attrs in app_nodes():
            if attrs.get('clickable') == 'true' and label in node_texts(attrs):
                last = attrs
                if attrs.get('enabled') != 'false':
                    return attrs
        time.sleep(0.3)
    raise AssertionError(f'找不到可用按钮 {label}；最后状态：{last}')


def submit_modal(action, field_label, expected, attempts=3):
    """在 AppModal 内滚动到可用的主操作并提交；以字段卸载作为弹窗关闭证据。"""
    time.sleep(0.4)
    last_error = None
    for _ in range(attempts):
        try:
            attrs = find_with_scroll(action, max_swipes=8, exact=True, control=True)
        except AssertionError as error:
            last_error = error
            continue
        bounds = attrs.get('bounds')
        for _ in range(6):
            time.sleep(0.25)
            current = next(
                (
                    node
                    for node in app_nodes()
                    if node.get('clickable') == 'true' and action in node_texts(node)
                ),
                None,
            )
            if current and current.get('bounds') == bounds:
                break
            if current:
                bounds = current.get('bounds')
        tap_bounds(bounds)
        try:
            wait_gone(field_label, timeout=4)
        except AssertionError as error:
            last_error = error
            continue
        if expected is None:
            return
        try:
            find(expected, timeout=12)
            return
        except AssertionError as error:
            last_error = error
    raise AssertionError(f'弹窗操作「{action}」未完成：{last_error}')


def create_deck_task_android(deck, chapter):
    find_with_scroll('新建章节', exact=True, control=True)
    tap_stable('新建章节')
    find('章节名称')
    type_into('章节名称', chapter)
    submit_modal('创建', '章节名称', chapter)
    wait_gone('章节名称', timeout=10)
    time.sleep(0.4)
    attrs = find_with_scroll('添加任务点', max_swipes=10, exact=True, control=True)
    tap_bounds(attrs['bounds'])
    find('牌组名称')
    type_into('牌组名称', deck)
    submit_modal('创建', '牌组名称', deck)
    wait_gone('牌组名称', timeout=10)
    find_with_scroll(deck, max_swipes=10, exact=True)


def add_card_android(deck, front, back, first):
    if first:
        attrs = reveal_control('新增卡片')
    else:
        attrs = reveal_control(f'在牌组「{deck}」中新增卡片')
    tap_bounds(attrs['bounds'])
    find('正面')
    find('背面')
    time.sleep(0.4)
    type_into('正面', front)
    time.sleep(0.4)
    back_input = find_with_scroll('背面', max_swipes=8, exact=True, control=True)
    tap_bounds(back_input['bounds'])
    time.sleep(0.4)
    adb('shell', 'input', 'text', back)
    time.sleep(0.4)
    # 卡片列表可能已滚过首屏：新增成功的判据先只等弹窗字段卸载，
    # 随后用 find_with_scroll 定位真实新卡，不要求它恰好在当前视口。
    submit_modal('新增', '背面', None)
    wait_gone('背面', timeout=10)
    find_with_scroll(front, max_swipes=12, exact=True)


def open_cards_page_android():
    tap_expect('更多', MORE_PAGE_DESCRIPTION)
    try:
        attrs = find('查看牌组', control=True, timeout=5)
    except AssertionError:
        attrs = find('查看卡片', control=True, timeout=10)
    tap_bounds(attrs['bounds'])
    find('按牌组整理，再专注复习')


def create_undo_project_android(project, chapter, deck, cards):
    # 调用前位于项目列表；用独立项目避免影响既有项目断言。
    scroll_to_top()
    close_dialog_if_open()
    created = False
    for _ in range(3):
        tap_expect('新建项目', '项目名称')
        type_into('项目名称', project)
        try:
            submit_modal('创建', '项目名称', None)
            created = True
            break
        except AssertionError:
            close_dialog_if_open()
    if not created:
        raise AssertionError(f'无法创建项目 {project}')
    time.sleep(0.6)
    scroll_to_top()
    attrs = reveal_control(project)
    tap_bounds(attrs['bounds'])
    find('目录', control=True)
    tap('目录')
    find('新建章节', control=True)
    create_deck_task_android(deck, chapter)
    open_cards_page_android()
    for index, (front, back) in enumerate(cards):
        add_card_android(deck, front, back, first=index == 0)


def return_to_projects_android():
    adb('shell', 'am', 'force-stop', APP)
    # 进程重启后可能恢复先前的列表滚动位置；先确认应用已绘制，再显式回到顶部并
    # 重试到「新建项目」真实可见，避免在挂载/惯性滚动间隙漏掉 Today 入口断言。
    adb('shell', 'am', 'start', '-W', '-n', f'{APP}/.MainActivity')
    find('知屿', timeout=20)
    for _ in range(5):
        scroll_to_top()
        try:
            find('新建项目', control=True, timeout=3)
            return
        except AssertionError:
            time.sleep(0.5)
    raise AssertionError('重启后未回到项目列表顶部：找不到新建项目')


def show_and_rate_good_android(front, back, rating_prefix='良好（'):
    find(front)
    tap_stable('显示答案')
    find(f'答案：{back}')
    attrs = reveal_prefix_button(rating_prefix)
    tap_bounds(attrs['bounds'])


def check_review_undo_android():
    """真实 UI 播种 + 项目专注/Today 的评分、单步撤回、重评与重进清理。"""
    configure_display(720, 1600, 280)
    set_font_scale(1.0)
    start('ProjectA-v2')
    # 不沿用前面矩阵留下的外观，重置到圆润/浅色/减弱，确保按钮完整可见且终态确定。
    tap_expect('设置', '外观')
    open_appearance_panel()
    choose_appearance('圆润', '浅色', '减弱动效', '圆润 · 浅色 · 减弱动效')
    remember_mode('android-review-undo-reset', 720, 1600, 280, 'md3', 'light', 'reduced', 1.0)
    return_to_projects_android()

    # ---------- A. 项目专注：两张到期卡 ----------
    create_undo_project_android(UNDO_FOCUS_PROJECT, UNDO_FOCUS_CHAPTER, UNDO_FOCUS_DECK, UNDO_FOCUS_CARDS[:2])
    front_a, back_a = UNDO_FOCUS_CARDS[0]
    front_b, back_b = UNDO_FOCUS_CARDS[1]
    attrs = reveal_control(f'开始复习牌组「{UNDO_FOCUS_DECK}」，2 张')
    assert_hit_target(f'开始复习牌组「{UNDO_FOCUS_DECK}」，2 张')
    tap_bounds(attrs['bounds'])
    find(front_a)
    find('显示答案', control=True)
    find('已完成 0 / 2')
    wait_gone(REVIEW_UNDO_LABEL, timeout=2)
    if text_present(f'答案：{back_a}'):
        raise AssertionError('首张卡尚未揭晓却出现了答案区')
    record('android-review-undo-initial-no-undo', True, '首张未揭晓：显示答案、已完成 0 / 2、无撤回按钮')

    show_and_rate_good_android(front_a, back_a)
    find('已完成 1 / 2')
    find(front_b)
    wait_text_gone(front_a, timeout=12)
    undo_attrs = find(REVIEW_UNDO_LABEL, control=True)
    assert_hit_target(REVIEW_UNDO_LABEL)
    assert_clickables_in_bounds('android-review-undo-clickables-in-bounds')
    screenshot('android-review-undo-second-card-before-undo')
    record('android-review-undo-appears-on-second-card', True, '评分第一张后第二张正面出现，撤回按钮可点击且≥44dp')

    tap_stable(REVIEW_UNDO_LABEL)
    wait_gone(REVIEW_UNDO_LABEL, timeout=15)
    find('已完成 0 / 2')
    find(front_a)
    find('显示答案', control=True)
    wait_text_gone(f'答案：{back_a}', timeout=12)
    wait_text_gone(front_b, timeout=12)
    wait_button_prefix_gone('良好（', timeout=8)
    screenshot('android-review-undo-restored-first-card')
    record(
        'android-review-undo-restores-unrevealed-card',
        True,
        '第二张撤回后回到第一张正面未揭晓：答案与评分按钮消失、显示答案回来、进度回到已完成 0 / 2、撤回按钮消失',
    )

    show_and_rate_good_android(front_a, back_a)
    find('已完成 1 / 2')
    find(front_b)
    wait_text_gone(front_a, timeout=12)
    find(REVIEW_UNDO_LABEL, control=True)
    show_and_rate_good_android(front_b, back_b)
    find('本轮复习完成')
    find('2 / 2')
    notice = f'「{UNDO_FOCUS_DECK}」牌组任务点已完成'
    find(notice)
    find(REVIEW_UNDO_LABEL, control=True)
    find('返回卡片页', control=True)
    if text_occurrences(notice) != 1:
        raise AssertionError(f'项目完成页任务点提示应恰好出现一次：{text_occurrences(notice)}')
    assert_hit_target(REVIEW_UNDO_LABEL)
    screenshot('android-review-undo-project-completed')
    record('android-review-undo-rerate-completes-deck', True, '撤回后重评第一张并评完第二张：完成页、任务点提示恰好一次、完成页可撤回')

    tap_stable(REVIEW_UNDO_LABEL)
    wait_gone(REVIEW_UNDO_LABEL, timeout=15)
    find('已完成 1 / 2')
    find(front_b)
    find('显示答案', control=True)
    wait_gone('本轮复习完成', timeout=12)
    wait_text_gone(notice, timeout=12)
    wait_text_gone(f'答案：{back_b}', timeout=12)
    wait_button_prefix_gone('良好（', timeout=8)
    screenshot('android-review-undo-completion-restored')
    record(
        'android-review-undo-completion-restores-task',
        True,
        '完成页撤回最后一张：回到第二张正面未揭晓，完成标题与任务点完成提示消失，进度回到已完成 1 / 2',
    )

    show_and_rate_good_android(front_b, back_b)
    find('本轮复习完成')
    find(notice)
    find(REVIEW_UNDO_LABEL, control=True)
    if text_occurrences(notice) != 1:
        raise AssertionError(f'重评完成后任务点提示重复或缺失：{text_occurrences(notice)}')
    screenshot('android-review-undo-recompleted')
    record('android-review-undo-recomplete-single-notice', True, '完成页撤回后重评第二张：完成页恢复且任务点完成提示只出现一次')

    tap_stable('返回卡片页')
    find('按牌组整理，再专注复习')
    find_contains('当前没有到期卡片')
    wait_text_gone('本轮复习完成', timeout=12)
    screenshot('android-review-undo-persisted-cards')
    record('android-review-undo-persisted-cards-state', True, '返回卡片页显示当前没有到期卡片，撤回/重评已真实落盘')

    # 追加一张新到期卡，强杀重启后重新进入专注复习：上一轮内存里的撤回句柄不得复活。
    front_c, back_c = UNDO_FOCUS_CARDS[2]
    add_card_android(UNDO_FOCUS_DECK, front_c, back_c, first=False)
    find_contains('待复习 1')
    adb('shell', 'am', 'force-stop', APP)
    start(UNDO_FOCUS_PROJECT)
    find_with_scroll('已完成 1 / 1 个任务点', max_swipes=12, exact=True)
    scroll_to_top()
    tap_bounds(find(UNDO_FOCUS_PROJECT, control=True)['bounds'])
    find('目录', control=True)
    open_cards_page_android()
    find_contains('待复习 1')
    attrs = reveal_control(f'开始复习牌组「{UNDO_FOCUS_DECK}」，1 张')
    tap_bounds(attrs['bounds'])
    find('已完成 0 / 1')
    find(front_c)
    find('显示答案', control=True)
    wait_gone(REVIEW_UNDO_LABEL, timeout=2)
    wait_text_gone(front_b, timeout=8)
    screenshot('android-review-undo-cleared-after-relaunch')
    record('android-review-undo-cleared-after-relaunch', True, '上轮评分后退出并强杀重启：新会话仅含新到期卡，未恢复旧撤回按钮')
    # UndoFocus 后续还要与 Today 跨项目队列共存：新卡按「良好」会进入 10 分钟
    # 学习步骤，慢的模拟器上在创建 Today 项目期间会重新到期而多出第 3 张卡。
    # 这里用「简单」让这张独立收尾卡立即进入数天后的复习态，保持测试隔离，
    # 不改变前面的良好/撤回/重评流程与真实 FSRS 调度。
    show_and_rate_good_android(front_c, back_c, '简单（')
    find('本轮复习完成')
    find(REVIEW_UNDO_LABEL, control=True)
    tap_stable('返回卡片页')
    find('按牌组整理，再专注复习')
    find_contains('当前没有到期卡片')
    record('android-review-undo-followup-card-completed', True, '重启后的新到期卡独立完成，当前牌组无到期卡片')

    # A 段其余卡片按「良好」评分后处于约 10 分钟的学习步骤，慢模拟器上会在
    # 下面创建 Today 项目时真实再次到期，混入 B 段「仅 2 张」的队列快照。
    # A 段历史/撤回/重启持久性均已验收，清空模拟器应用数据后重新播种 Today
    # 两项做跨项目测试，保持测试隔离；这是设备端清数据，不写库或改发布逻辑。
    adb('shell', 'pm', 'clear', APP)

    # ---------- B. Today：跨项目评分、撤回与完成页撤回 ----------
    return_to_projects_android()
    for spec in UNDO_TODAY_PROJECTS:
        create_undo_project_android(
            spec['project'],
            spec['chapter'],
            spec['deck'],
            [(spec['front'], spec['back'])],
        )
        return_to_projects_android()

    # 根页可能在重启/数据刷新后恢复旧滚动偏移或仍有惯性；多次显式回到顶部，
    # 直到 Today 提示真实可见，再直接从当前可点击控件取 bounds。
    cue = None
    for attempt in range(6):
        scroll_to_top()
        time.sleep(0.6 if attempt else 0.3)
        try:
            cue = find('有 2 张卡片等你复习', timeout=4)
            break
        except AssertionError:
            continue
    if cue is None:
        find_with_scroll('有 2 张卡片等你复习', max_swipes=12)
    attrs = find('开始今日复习', control=True, timeout=8)
    assert_hit_target('开始今日复习')
    tap_bounds(attrs['bounds'])
    find('今日复习')
    find('显示答案', control=True)
    find('已完成 0 / 2')
    wait_gone(REVIEW_UNDO_LABEL, timeout=2)
    # 新卡按真实队列排序；按屏幕实际首张映射，避免把创建顺序当作业务契约。
    first = next((spec for spec in UNDO_TODAY_PROJECTS if text_present(spec['front'])), None)
    if first is None:
        raise AssertionError('今日复习首屏既不是 UndoTodayA 也不是 UndoTodayB 的卡片')
    second = UNDO_TODAY_PROJECTS[1] if first is UNDO_TODAY_PROJECTS[0] else UNDO_TODAY_PROJECTS[0]
    find(f'来自项目「{first["project"]}」· 牌组「{first["deck"]}」')
    if text_present(f'答案：{first["back"]}'):
        raise AssertionError('Today 首张卡尚未揭晓却出现了答案区')
    record('android-today-undo-initial', True, f'Today 跨项目队列首张来自 {first["project"]}，已完成 0 / 2，无撤回按钮')

    show_and_rate_good_android(first['front'], first['back'])
    find('已完成 1 / 2')
    find(second['front'])
    find(f'来自项目「{second["project"]}」· 牌组「{second["deck"]}」')
    wait_text_gone(first['front'], timeout=12)
    find(REVIEW_UNDO_LABEL, control=True)
    assert_hit_target(REVIEW_UNDO_LABEL)
    screenshot('android-today-undo-second-card-before-undo')
    record('android-today-undo-cross-project-next-card', True, f'评分 {first["project"]} 后进入 {second["project"]} 的下一张，撤回按钮出现')

    tap_stable(REVIEW_UNDO_LABEL)
    wait_gone(REVIEW_UNDO_LABEL, timeout=15)
    find('已完成 0 / 2')
    find(first['front'])
    find(f'来自项目「{first["project"]}」· 牌组「{first["deck"]}」')
    find('显示答案', control=True)
    wait_text_gone(f'答案：{first["back"]}', timeout=12)
    wait_text_gone(second['front'], timeout=12)
    wait_button_prefix_gone('良好（', timeout=8)
    screenshot('android-today-undo-restored-first-card')
    record('android-today-undo-returns-correct-card', True, f'Today 撤回上一张后回到 {first["project"]} 的正确卡片正面未揭晓，进度 0 / 2，撤回消失')

    show_and_rate_good_android(first['front'], first['back'])
    find('已完成 1 / 2')
    find(second['front'])
    wait_text_gone(first['front'], timeout=12)
    find(REVIEW_UNDO_LABEL, control=True)
    show_and_rate_good_android(second['front'], second['back'])
    find('本轮今日复习完成')
    find('已完成 2 / 2')
    find_contains('本轮完成 2 张卡片')
    find_contains('来自 2 个项目')
    both_decks = f'已完成牌组任务点：「{first["deck"]}」、「{second["deck"]}」'
    line = completed_decks_line()
    if line != both_decks:
        raise AssertionError(f'Today 完成页任务点提示不正确：{line}')
    find(REVIEW_UNDO_LABEL, control=True)
    screenshot('android-today-undo-completed')
    record('android-today-undo-recompleted-completion', True, 'Today 撤回后重评并完成两张：完成页汇总 2 张、2 个项目，两个牌组任务点按顺序各一次')

    tap_stable(REVIEW_UNDO_LABEL)
    wait_gone(REVIEW_UNDO_LABEL, timeout=15)
    find('已完成 1 / 2')
    find(second['front'])
    find(f'来自项目「{second["project"]}」· 牌组「{second["deck"]}」')
    find('显示答案', control=True)
    wait_gone('本轮今日复习完成', timeout=12)
    wait_text_gone('本轮完成 2 张卡片', timeout=12)
    wait_text_gone(f'答案：{second["back"]}', timeout=12)
    # 完成页的牌组提示不属于活动题面；撤回后回到未揭晓卡，提示随完成页消失。
    # 随后重评再次完成的去重由下方 both_decks 精确相等断言验证。
    wait_text_gone('已完成牌组任务点', timeout=12)
    screenshot('android-today-undo-completion-restored')
    record('android-today-undo-completion-restores-last-only', True, 'Today 完成页撤回最后一张：回到第二张正面未揭晓、完成汇总与牌组提示消失，重评后两牌组仍各一次')

    show_and_rate_good_android(second['front'], second['back'])
    find('本轮今日复习完成')
    find('已完成 2 / 2')
    find_contains('本轮完成 2 张卡片')
    line = completed_decks_line()
    if line != both_decks:
        raise AssertionError(f'Today 重评完成后牌组任务点提示缺失或重复：{line}')
    find(REVIEW_UNDO_LABEL, control=True)
    screenshot('android-today-undo-recompleted')
    record('android-today-undo-rerate-deduplicates', True, 'Today 完成页撤回后重评第二张：完成页恢复，两个牌组任务点各出现一次')

    tap_stable('返回项目')
    find('新建项目', control=True)
    wait_gone(REVIEW_UNDO_LABEL, timeout=3)
    wait_text_gone('本轮今日复习完成', timeout=12)
    # 新卡在真实时钟下可能已再次到期（并非上一轮撤回残留）；若入口可点，
    # 重新进入必须是全新的 0 起点会话，不能恢复旧撤回能力。无到期卡则验证零到期文案。
    scroll_to_top()
    reopen = None
    for _ in range(18):
        try:
            reopen = find('开始今日复习', control=True, timeout=1)
            break
        except AssertionError:
            if scroll_screen('down'):
                continue
            break
    if reopen is not None:
        tap_bounds(reopen['bounds'])
        find_contains('已完成 0 /')
        wait_gone(REVIEW_UNDO_LABEL, timeout=3)
        screenshot('android-today-undo-fresh-reentry')
        tap_stable('返回项目')
        scroll_to_top()
        find('新建项目', control=True)
        detail = '返回项目列表后 Today 重新进入为全新 0 起点会话，无旧撤回按钮'
    else:
        find('今天没有到期卡片')
        wait_gone('开始今日复习', timeout=15)
        detail = '返回项目列表后 Today 今天没有到期卡片且不再提供开始按钮'
    record('android-today-undo-exit-clears-queue', True, detail)

    return_to_projects_android()
    scroll_to_top()
    find('新建项目', control=True)
    wait_gone(REVIEW_UNDO_LABEL, timeout=3)
    wait_text_gone('本轮今日复习完成', timeout=12)
    scroll_to_top()
    find_with_scroll('已完成 1 / 1 个任务点', max_swipes=15)
    screenshot('android-today-undo-persisted-clear')
    record('android-today-undo-persisted-clear-after-restart', True, '强杀重启后根页无旧撤回/完成会话残留，项目概览保留已完成任务点')


# ---------------------------------------------------------------------------
# 0.12 原生卡片出处回查：全部经真实 UI 导入 PDF、长按选词高亮、摘录本转卡，
# 再验证卡片列表 / 项目专注 / 跨项目 Today 的「查看原文」。
# 不写数据库、不改 Release 逻辑；定位依赖稳定的可访问名称与文字。
# 0.12 UI 合同：testID card-provenance-root / card-provenance-action /
# card-provenance-unavailable / card-provenance-error，按钮可访问名「查看原文」。
# ---------------------------------------------------------------------------
PROVENANCE_ACTION = '查看原文'
PROVENANCE_FOCUS = {
    'project': 'ProvFocus',
    'chapter': 'ProvFocusChapter',
    'deck': 'ProvFocusDeck',
    'file': 'ProvenanceFocus.pdf',
    'anchor': 'ProvFocusAnchor',
    'second': 'Second Focus Page',
    # 纯小写 ASCII 字母数字，避免部分模拟器 Gboard 把带连字符的驼峰词自动改写。
    'ord_front': 'qvpf7a2x',
    'ord_back': 'qvpf8b4m',
    'front': 'qvpl9c3k',
    'back': 'qvpl6d8n',
}
PROVENANCE_TODAY = [
    {
        'project': 'ProvTodayA',
        'chapter': 'ProvTodayChapterA',
        'deck': 'ProvTodayDeckA',
        'file': 'SharedBook.pdf',
        'anchor': 'ProvAlphaAnchor',
        'second': 'Second Alpha Page',
        'front': 'qvta2e5r',
        'back': 'qvta7f9t',
    },
    {
        'project': 'ProvTodayB',
        'chapter': 'ProvTodayChapterB',
        'deck': 'ProvTodayDeckB',
        'file': 'SharedBook.pdf',
        'anchor': 'ProvBetaAnchor',
        'second': 'Second Beta Page',
        'front': 'qvtb4g6u',
        'back': 'qvtb8h2v',
    },
]


def clickable_occurrences(label):
    return sum(
        1
        for attrs in app_nodes()
        if attrs.get('clickable') == 'true' and label in node_texts(attrs)
    )


def write_provenance_pdf(path, anchor, second):
    """两页 PDF：第一页首行锚点在固定坐标，第二页用于保存阅读位置。"""
    objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] '
        '/Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] '
        '/Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]
    for line in (anchor, second):
        stream = f'BT /F1 14 Tf 24 300 Td ({line}) Tj ET'
        objects.append(f'<< /Length {len(stream)} >>\nstream\n{stream}\nendstream')
    pdf = '%PDF-1.4\n'
    offsets = []
    for index, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f'{index} 0 obj\n{body}\nendobj\n'
    xref = len(pdf)
    pdf += f'xref\n0 {len(objects) + 1}\n0000000000 65535 f \n'
    pdf += ''.join(f'{offset:010d} 00000 n \n' for offset in offsets)
    pdf += f'trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'
    path.write_bytes(pdf.encode('ascii'))


def push_provenance_pdf(spec):
    with TemporaryDirectory() as folder:
        file = Path(folder) / spec['file']
        write_provenance_pdf(file, spec['anchor'], spec['second'])
        adb('push', str(file), f'/sdcard/Download/{spec["file"]}')


def pick_provenance_pdf(filename, timeout=25):
    """在系统 DocumentsUI 选择 Downloads 中的测试 PDF。

    API 36 的 Recent 名称节点直接点会进入 Drive 的 PDF 预览（只有 Back/更多菜单），
    不会把 URI 交回应用；必须先打开 Show roots → Downloads，再点 Downloads 列表项。
    """
    def on_downloads(xml):
        return any(
            node.attrib.get('text') == 'Files in Downloads'
            or (
                node.attrib.get('resource-id', '').endswith(':id/breadcrumb_text')
                and node.attrib.get('text') == 'Downloads'
            )
            for node in xml.iter('node')
        )

    reached = False
    for _ in range(3):
        xml = dump_tree()
        if not on_downloads(xml):
            roots = find('Show roots', timeout=8, package=None)
            tap_bounds(roots['bounds'])
            time.sleep(0.9)
            downloads = find('Downloads', timeout=6, package=None)
            for _ in range(6):
                time.sleep(0.25)
                current = find('Downloads', timeout=2, package=None)['bounds']
                if current == downloads['bounds']:
                    break
                downloads['bounds'] = current
            tap_bounds(downloads['bounds'])
        for _ in range(12):
            time.sleep(0.3)
            if on_downloads(dump_tree()):
                reached = True
                break
        if reached:
            break
    if not reached:
        raise AssertionError('未能切换到系统文件选择器的 Downloads 根')
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        xml = dump_tree()
        fallback = None
        for node in xml.iter('node'):
            attrs = node.attrib
            # DocumentsUI 的预览图标 content-desc 也包含文件名（Preview the file …），
            # 点它会在 Drive 预览而不是选择文件；只点文件列表项自己的标题文本。
            if filename in attrs.get('text', ''):
                if attrs.get('clickable') == 'true':
                    return attrs
                fallback = fallback if fallback is not None else attrs
        if fallback is not None:
            return fallback
        time.sleep(0.3)
    raise AssertionError(f'系统文件选择器找不到 {filename}')


def import_and_annotate_pdf_android(spec):
    """从当前项目的卡片页/工作区进入资料导入，真实长按选词并高亮。"""
    push_provenance_pdf(spec)
    tap_stable('更多')
    attrs = find_with_scroll('导入资料', max_swipes=15, exact=True, control=True)
    tap_bounds(attrs['bounds'])
    find_contains('阅读、播放和管理这个项目中的全部学习资料', timeout=15)
    picker_ready = False
    for _ in range(4):
        attrs = find_with_scroll('导入资料', max_swipes=8, exact=True, control=True)
        tap_bounds(attrs['bounds'])
        time.sleep(1.0)
        try:
            find('Show roots', timeout=4, package=None)
            picker_ready = True
            break
        except AssertionError:
            continue
    if not picker_ready:
        raise AssertionError('未能打开系统文件选择器')
    tap_bounds(pick_provenance_pdf(spec['file'])['bounds'])
    find(spec['file'], timeout=30)
    open_label = f'阅读《{spec["file"]}》'
    attrs = find_with_scroll(open_label, max_swipes=15, exact=True, control=True)
    tap_bounds(attrs['bounds'])

    # 默认连续布局、720x1600@280、圆润浅色减弱：PDF 第一页首行在屏幕约 y350。
    # 先等正文绘制，再轻点正文唤出可能已自动隐藏的工具栏，验证资料名与真实第 1 页。
    page = find(spec['anchor'], timeout=30)
    tap_bounds(page['bounds'])
    find('退出阅读', control=True, timeout=15)
    find(spec['file'], timeout=15)
    find('第 1 / 2 页', timeout=15)
    time.sleep(0.5)
    adb('shell', 'input', 'touchscreen', 'swipe', '150', '366', '150', '366', '1000')
    highlight = find('高亮黄色', control=True, timeout=12)
    tap_bounds(highlight['bounds'])
    find('已添加高亮', timeout=15)
    wait_gone('高亮黄色', timeout=10)
    # 连续布局里直接向上滑动到第 2 页并留下保存的阅读位置；稍后从卡片查看原文
    # 必须重新定位到第 1 页摘录。下一页箭头的 WebView 命中在无头模拟器上不稳定。
    adb('shell', 'input', 'swipe', '360', '1250', '360', '300', '500')
    time.sleep(0.8)
    second_page = find(spec['second'], timeout=15)
    tap_bounds(second_page['bounds'])
    find('第 2 / 2 页', timeout=15)
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    wait_gone('退出阅读', timeout=20)
    find(open_label, control=True, timeout=15)
    screenshot(f'android-provenance-{spec["project"]}-annotated-reader-closed')


def convert_excerpt_to_card_android(spec):
    tap_stable('更多')
    attrs = find_with_scroll('查看摘录', max_swipes=15, exact=True, control=True)
    tap_bounds(attrs['bounds'])
    find('摘录本', timeout=15)
    find(spec['anchor'], timeout=15)
    # 摘录行位于筛选器下方，初始可能在底栏之后；滚动到真实可点击按钮。
    attrs = find_with_scroll('转为卡片', max_swipes=10, exact=True, control=True)
    tap_bounds(attrs['bounds'])
    find('正面', timeout=10)
    find('背面', timeout=10)
    # 软键盘会把背面/提交按钮压到视口下方；不发送 BACK，只在弹窗滚动区把目标带到键盘上方。
    fill_excerpt_modal_field('正面', spec['front'])
    fill_excerpt_modal_field('背面', spec['back'])
    press_visible_modal_control('加入牌组')
    wait_gone('背面', timeout=10)
    find(f'已加入牌组「{spec["deck"]}」', timeout=12)
    attrs = find('查看卡片', control=True, timeout=15)
    tap_bounds(attrs['bounds'])
    find('按牌组整理，再专注复习', timeout=15)
    find_with_scroll(spec['front'], max_swipes=12, exact=True)


def seed_linked_card_android(spec):
    import_and_annotate_pdf_android(spec)
    convert_excerpt_to_card_android(spec)


def assert_provenance_entry_android():
    # 真实出处按钮可能在卡片/答案卡片底部被底栏部分裁切；先滚动到完整可见再测命中区。
    attrs = reveal_visible_control(PROVENANCE_ACTION)
    assert_hit_target(PROVENANCE_ACTION)
    count = clickable_occurrences(PROVENANCE_ACTION)
    if count != 1:
        raise AssertionError(f'真实关联卡应只有一个「查看原文」入口：{count}')
    return attrs


def open_provenance_reader_android(spec, other=None):
    attrs = assert_provenance_entry_android()
    tap_bounds(attrs['bounds'])
    page = find(spec['anchor'], timeout=30)
    # 工具栏自动隐藏时页码不在无障碍树里；轻点正文唤出后再核对当前页与命名资料。
    tap_bounds(page['bounds'])
    find('退出阅读', control=True, timeout=15)
    find(spec['file'], timeout=15)
    find('第 1 / 2 页', timeout=15)
    if other is not None and text_present(other['anchor']):
        raise AssertionError(
            f'打开 {spec["project"]} 的出处时出现了另一项目的原文锚点 {other["anchor"]}'
        )


def close_provenance_reader_android():
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    wait_gone('退出阅读', timeout=20)


def check_card_provenance_android():
    # 前面的撤回流程会留下数分钟内重新到期的卡片；本段用真实清空应用数据隔离，
    # 防止旧项目混入 Today 的 2 张快照断言（设备端清理，不是写库或改 Release）。
    adb('shell', 'pm', 'clear', APP)
    return_to_projects_android()
    focus = PROVENANCE_FOCUS
    create_undo_project_android(focus['project'], focus['chapter'], focus['deck'], [])
    add_card_android(focus['deck'], focus['ord_front'], focus['ord_back'], first=True)
    find_contains('待复习 1')
    wait_gone(PROVENANCE_ACTION, timeout=3)
    record('android-provenance-ordinary-card-no-entry', True, '普通手写卡片在卡片列表中不显示查看原文')

    seed_linked_card_android(focus)
    if clickable_occurrences(PROVENANCE_ACTION) != 1:
        raise AssertionError('转卡后卡片列表应有且仅有一个已链接卡片的查看原文入口')
    find_contains('待复习 2')
    screenshot('android-provenance-cards-linked-row')
    record('android-provenance-cards-one-linked-entry', True, '同一牌组普通卡+真实摘录关联卡：仅关联卡出现一个「查看原文」')

    open_provenance_reader_android(focus)
    screenshot('android-provenance-cards-reader-open')
    close_provenance_reader_android()
    assert_provenance_entry_android()
    find_contains('待复习 2')
    screenshot('android-provenance-cards-reader-return')
    record('android-provenance-cards-open-jumps-and-preserves-state', True, '卡片列表查看原文打开正确资料并定位第 1 页摘录（保存位置原为第 2 页），关闭后卡片仍待复习 2')

    # 项目专注：先普通卡，后关联卡；未揭晓不显示入口，揭晓后打开/关闭不丢答案与进度。
    attrs = reveal_control(f'开始复习牌组「{focus["deck"]}」，2 张')
    tap_bounds(attrs['bounds'])
    find(focus['ord_front'])
    find('已完成 0 / 2')
    wait_gone(PROVENANCE_ACTION, timeout=3)
    tap_stable('显示答案')
    find(f'答案：{focus["ord_back"]}')
    wait_gone(PROVENANCE_ACTION, timeout=3)
    record('android-provenance-focus-ordinary-never-entry', True, '项目专注的普通卡无论未揭晓还是揭晓后都不显示查看原文')

    attrs = reveal_prefix_button('良好（')
    tap_bounds(attrs['bounds'])
    find('已完成 1 / 2')
    find(focus['front'])
    wait_text_gone(focus['ord_front'], timeout=12)
    find('显示答案', control=True)
    wait_gone(PROVENANCE_ACTION, timeout=3)
    screenshot('android-provenance-focus-linked-unrevealed')
    record('android-provenance-focus-hidden-before-reveal', True, '项目专注关联卡答案揭晓前不渲染查看原文，避免提示答案')

    tap_stable('显示答案')
    find_contains(f'答案：{focus["back"]}')
    screenshot('android-provenance-focus-linked-revealed')
    open_provenance_reader_android(focus)
    screenshot('android-provenance-focus-reader-open')
    close_provenance_reader_android()
    find(focus['front'])
    find_contains(f'答案：{focus["back"]}')
    find('已完成 1 / 2')
    find('撤回上一张评分', control=True)
    wait_gone('显示答案', timeout=3)
    wait_text_gone('本轮复习完成', timeout=3)
    wait_text_gone('答案：' + focus['ord_back'], timeout=3)
    record('android-provenance-focus-open-close-keeps-answer-progress', True, '项目专注揭晓后查看原文定位正确摘录；关闭后同卡正面、答案、已完成 1 / 2 与上一张撤回入口保留，未提前完成评分')

    # 只有真正点评分才推进到完成页，证明查看/关闭没有替代评分写入。
    attrs = reveal_prefix_button('良好（')
    tap_bounds(attrs['bounds'])
    find('本轮复习完成')
    find('2 / 2')
    find(f'「{focus["deck"]}」牌组任务点已完成')
    screenshot('android-provenance-focus-completed-after-real-score')
    record('android-provenance-focus-scores-normally-after-return', True, '关闭出处阅读器后点击良好才进入本轮复习完成 2 / 2 并完成任务点')
    tap_stable('返回卡片页')
    find('按牌组整理，再专注复习')
    find_contains('待复习 0 · 已复习 2')
    # Focus 的两张卡约 10 分钟后会真实再次到期；Project 段已验收完毕，
    # 清空本轮数据后另建 Today 两项，保证最终队列确为 2 张预期关联卡。
    adb('shell', 'pm', 'clear', APP)

    # 跨项目 Today：两个项目导入同名 SharedBook.pdf，各自第 1 页锚点内容不同。
    for spec in PROVENANCE_TODAY:
        return_to_projects_android()
        create_undo_project_android(spec['project'], spec['chapter'], spec['deck'], [])
        seed_linked_card_android(spec)
        assert_provenance_entry_android()
        screenshot(f'android-provenance-{spec["project"]}-cards-linked')
        record(f'android-provenance-{spec["project"]}-linked-card', True, f'{spec["project"]} 通过真实 PDF 摘录转为关联卡，卡片列表出现查看原文')

    return_to_projects_android()
    cue = None
    for attempt in range(6):
        scroll_to_top()
        time.sleep(0.5 if attempt else 0.2)
        try:
            cue = find('有 2 张卡片等你复习', timeout=4)
            break
        except AssertionError:
            continue
    if cue is None:
        find_with_scroll('有 2 张卡片等你复习', max_swipes=15)
    attrs = find('开始今日复习', control=True, timeout=10)
    assert_hit_target('开始今日复习')
    tap_bounds(attrs['bounds'])
    find('今日复习')
    find('显示答案', control=True)
    find('已完成 0 / 2')
    first = next((spec for spec in PROVENANCE_TODAY if text_present(spec['front'])), None)
    if first is None:
        raise AssertionError('Today 首张不是任何一个出处测试项目的关联卡')
    second = PROVENANCE_TODAY[1] if first is PROVENANCE_TODAY[0] else PROVENANCE_TODAY[0]
    find(f'来自项目「{first["project"]}」· 牌组「{first["deck"]}」')
    wait_gone(PROVENANCE_ACTION, timeout=3)
    record('android-provenance-today-hidden-before-reveal', True, f'Today 首张 {first["project"]} 关联卡揭晓前无查看原文')

    tap_stable('显示答案')
    find_contains(f'答案：{first["back"]}')
    open_provenance_reader_android(first, second)
    screenshot('android-provenance-today-first-reader-open')
    close_provenance_reader_android()
    find(first['front'])
    find_contains(f'答案：{first["back"]}')
    find('已完成 0 / 2')
    wait_text_gone(second['front'], timeout=3)
    wait_gone('撤回上一张评分', timeout=3)
    wait_text_gone('本轮今日复习完成', timeout=3)
    assert_provenance_entry_android()
    record('android-provenance-today-first-project-reader', True, f'Today 按真实 projectId 打开 {first["project"]} 同名资料并定位其自身锚点；未揭晓负例与关闭后原答案/进度保留')

    attrs = reveal_prefix_button('良好（')
    tap_bounds(attrs['bounds'])
    find('已完成 1 / 2')
    find(second['front'])
    find(f'来自项目「{second["project"]}」· 牌组「{second["deck"]}」')
    wait_text_gone(first['front'], timeout=12)
    wait_gone(PROVENANCE_ACTION, timeout=3)
    tap_stable('显示答案')
    find_contains(f'答案：{second["back"]}')
    open_provenance_reader_android(second, first)
    screenshot('android-provenance-today-second-reader-open')
    close_provenance_reader_android()
    find(second['front'])
    find_contains(f'答案：{second["back"]}')
    find('已完成 1 / 2')
    find('撤回上一张评分', control=True)
    wait_text_gone('本轮今日复习完成', timeout=3)
    record('android-provenance-today-second-project-reader', True, f'Today 第二张按真实 projectId 打开 {second["project"]} 同名资料且不串第一项目内容；关闭后答案、已完成 1 / 2 与撤回入口保留')

    attrs = reveal_prefix_button('良好（')
    tap_bounds(attrs['bounds'])
    find('本轮今日复习完成')
    find('已完成 2 / 2')
    find_contains('本轮完成 2 张卡片')
    find(REVIEW_UNDO_LABEL, control=True)
    screenshot('android-provenance-today-completed-after-real-score')
    record('android-provenance-today-scores-normally-after-return', True, 'Today 关闭两处出处阅读器后逐张真实评分，最终才进入本轮今日复习完成 2 / 2')


def check_search_arrival_android():
    """统一检索原生抵达：卡片结果定位并静态高亮，顶层返回恢复搜索会话，显式离开清来源。"""
    adb('shell', 'pm', 'clear', APP)
    return_to_projects_android()
    project = 'SearchProject'
    chapter = 'SearchChapter'
    deck = 'SearchDeck'
    result_front = 'SearchTargetCard'
    fillers = [f'SearchFiller{index}' for index in range(1, 6)]
    create_undo_project_android(
        project,
        chapter,
        deck,
        [(front, f'FillerBack{index}') for index, front in enumerate(fillers, 1)]
        + [(result_front, 'TargetBack')],
    )

    # 底栏「项目」是显式离开：回到根项目页，而不是进入任何检索来源。
    tap_bounds(' '.join(str(value) for value in nav_nodes()['项目']))
    find('新建项目', control=True, timeout=20)
    tap_bounds(reveal_control('查找学习内容')['bounds'])
    find('输入关键词开始查找')
    type_into('搜索学习内容', result_front)
    result_label = f'定位到卡片：项目「{project}」的结果「{result_front}」'
    # 输入法占用下半屏：像既有弹窗流程一样把真实结果按钮滚到键盘上方再点击。
    attrs = visible_modal_control(result_label, attempts=16)
    tap_bounds(attrs['bounds'])

    # 抵达会滚到目标卡片：页头/隐藏的 live region 不在 uiautomator 的
    # 可见树里（真机日志仅见它们被跳过），因此等真实目标行出现并校验
    # 可视 bounds；静态高亮由紧随其后的真实截图留证。
    card_attrs = find(result_front, timeout=30)
    _, height, density = screen_metrics()
    deadline = time.monotonic() + 12
    while True:
        _, card_top, _, card_bottom = map(int, re.findall(r'\d+', card_attrs['bounds']))
        if card_top >= 0 and card_bottom <= height - int(72 * density):
            break
        if time.monotonic() >= deadline:
            raise AssertionError(f'检索抵达后目标卡片未滚入可视区：{card_attrs["bounds"]} / screen {height}')
        time.sleep(0.25)
        card_attrs = find(result_front, timeout=3)
    assert_absent('显示答案', timeout=2.0, detail='检索抵达卡片不应自动开始复习')
    assert_absent('正面', timeout=2.0, detail='检索抵达卡片不应自动打开编辑弹窗')
    screenshot('android-search-arrival-card')
    record(
        'android-search-arrival-card',
        True,
        '搜索卡片结果进入卡片页：目标卡片滚入底栏上方可视区并呈静态高亮（真实截图），不自动打开编辑或复习',
    )

    # 到达页顶层「返回」：卡片 → 更多 → 首页 → Workspace.back → 回到搜索页。
    for _ in range(3):
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
        time.sleep(0.7)
    restored = find(result_label, timeout=30)
    _, restored_top, _, restored_bottom = map(int, re.findall(r'\d+', restored['bounds']))
    if not (restored_top >= 0 and restored_bottom <= height - int(72 * density)):
        raise AssertionError(f'返回搜索后原结果未回到可视区：{restored["bounds"]} / screen {height}')
    screenshot('android-search-return-restored')
    # 恢复滚动后输入框可能在视口上方（uiautomator 不返回屏外节点）；
    # 先校验原结果可见并截图，再通过真实上滑回顶读取受控查询值。
    scroll_to_top()
    restored_input = find_edit('搜索学习内容')
    if restored_input.get('text') != result_front:
        raise AssertionError(f'返回搜索后查询未保留：{restored_input.get("text")!r}')
    assert_absent('输入关键词开始查找', timeout=1.5, detail='恢复会话时不应重置为空查询')
    record(
        'android-search-return-restores-session',
        True,
        '顶层返回搜索：原结果按钮回到滚动恢复后的可视区，上滑回顶可见原查询保留',
    )

    # 搜索页自己的返回按钮回项目列表并清来源；普通项目顶层返回也不得误返搜索。
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    find('新建项目', control=True, timeout=20)
    assert_absent('搜索学习内容', timeout=2.0, detail='退出搜索后不应残留搜索页')
    tap_bounds(reveal_control(project)['bounds'])
    find('最近活动', timeout=20)
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    find('新建项目', control=True, timeout=20)
    assert_absent('搜索学习内容', timeout=2.0, detail='普通项目顶层返回不应误返搜索')
    record(
        'android-search-explicit-leave-clears-origin',
        True,
        '搜索页返回与普通项目顶层返回都回项目列表，不误返搜索',
    )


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
        attrs = reveal_visible_control(option)
        # 直接点击精确可点击控件的当前 bounds；通用 tap() 会重新按文案查找，
        # 在 150% 字号/跨主题布局下可能命中同名摘要文本，导致切页或漏选。
        tap_bounds(attrs['bounds'])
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

if '--review-undo-only' in sys.argv[2:]:
    # 本机定向排查入口：在同一模拟器上只跑新增真实复习/撤回流程，CI 默认仍跑全部旧流程。
    try:
        adb('install', '-r', sys.argv[1])
        adb('shell', 'pm', 'clear', APP)
        configure_display(720, 1600, 280)
        set_font_scale(1.0)
        start('暂无项目')
        create_project('ProjectA-v2')
        check_review_undo_android()
        MATRIX['status'] = 'passed'
        write_results()
        print('[smoke] Android review-undo-only passed')
    except Exception as error:
        try:
            screenshot('failure')
            (ARTIFACT_DIR / 'logcat.txt').write_text(adb('logcat', '-d', '-t', '250'), encoding='utf-8')
        except Exception:
            pass
        RESULTS.append({'name': 'android-review-undo-only', 'passed': False, 'detail': str(error), 'context': dict(CURRENT_MODE)})
        MATRIX['status'] = 'failed'
        write_results()
        print(adb('logcat', '-d', '-t', '120'), file=sys.stderr)
        raise
    finally:
        adb('shell', 'am', 'force-stop', APP)
        adb('shell', 'wm', 'size', 'reset')
        adb('shell', 'wm', 'density', 'reset')
        if original_font_scale and original_font_scale != 'null':
            adb('shell', 'settings', 'put', 'system', 'font_scale', original_font_scale)
    sys.exit(0)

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

    # 9. 原生单步评分撤回：独立项目真实 UI 播种，覆盖项目专注与跨项目 Today。
    check_review_undo_android()

    # 10. 原生卡片出处回查：真实 PDF 高亮→摘录本→关联卡，三入口回看原文。
    check_card_provenance_android()

    # 11. 原生统一检索抵达：卡片结果定位/静态高亮，顶层返回恢复搜索会话，显式离开清来源。
    check_search_arrival_android()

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
