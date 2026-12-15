import re
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import xml.etree.ElementTree as ET


APP = 'org.zhiyu.study'


def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, encoding='utf-8', timeout=40)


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


def find_with_scroll(label, max_swipes=20):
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
            if attrs.get('package') == APP and label in (attrs.get('text'), attrs.get('content-desc')):
                return attrs
        if seen == last_seen:
            unchanged += 1
            if unchanged >= 2:
                break
        else:
            unchanged = 0
            last_seen = seen
        scrolling = next((n.attrib for n in xml.iter('node') if n.get('package') == APP and n.get('scrollable') == 'true'), None)
        if not scrolling:
            break
        x1, y1, x2, y2 = map(int, re.findall(r'\d+', scrolling['bounds']))
        x = str((x1 + x2) // 2)
        adb('shell', 'input', 'swipe', x, str(y1 + (y2-y1)*4//5), x, str(y1 + (y2-y1)//5), '350')
        time.sleep(0.4)
    raise AssertionError(f'滚动后仍找不到控件 {label}；当前界面文本：{seen[:25]}')


def screen_metrics():
    sizes = re.findall(r'(\d+)x(\d+)', adb('shell', 'wm', 'size'))
    width, height = map(int, sizes[-1])
    density = re.findall(r'(\d+)', adb('shell', 'wm', 'density'))
    return width, height, int(density[-1]) / 160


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
        tap(label)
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
    tap('更多')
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
    bounds = find(label, control=True, timeout=timeout)['bounds']
    for _ in range(6):
        time.sleep(0.25)
        current = find(label, control=True, timeout=2)['bounds']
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
    find(expected)


try:
    adb('install', '-r', sys.argv[1])
    start('暂无项目')
    assert_hit_target('新建项目')

    # 1. 新建项目与改名
    # 圆润风格窄屏：新建表单是底部表单（输入框靠近屏幕下部），取消后表单关闭。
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
    find('ProjectB')
    assert_hit_target('新建项目')
    assert_hit_target('ProjectA-v2')
    assert_hit_target('重命名 ProjectA-v2')
    assert_hit_target('删除 ProjectB')

    # 3. 二次确认删除项目并校验重启后仍已级联清理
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

    # 4. 设置页：外观持久化与本地存储统计
    tap_expect('设置', '外观')
    find('外观')
    tap('外观')
    find('界面风格')
    for option in ('紧凑', '深色', '减弱动效'):
        tap(option)
        find(option, checked=True)

    tap('返回设置分类')
    tap('本地存储')
    find_with_scroll('空间分解')
    find_with_scroll('1 个项目 · 0 个章节 · 0 个任务点')
    find_with_scroll('没有发现已删除项目遗留的数据。')

    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    tap_expect('设置', '外观')
    tap('外观')
    for option in ('紧凑', '深色', '减弱动效'):
        find(option, checked=True)
    # 紧凑风格下同一表单改为居中对话框（输入框回到屏幕中部上方）。
    tap_expect('项目', 'ProjectA-v2')
    tap_expect('重命名 ProjectA-v2', '项目名称')
    _, height, _ = screen_metrics()
    _, input_top, _, _ = map(int, re.findall(r'\d+', find_edit('项目名称')['bounds']))
    if input_top > height * 0.55:
        raise AssertionError(f'紧凑风格的重命名表单应居中：input top={input_top}, screen={height}')
    tap('取消')
    wait_gone('项目名称')
    if '--reader-excerpt' in sys.argv[2:]:
        check_reader_excerpt()
except Exception:
    print(adb('logcat', '-d', '-t', '250'), file=sys.stderr)
    raise
finally:
    adb('shell', 'am', 'force-stop', APP)
