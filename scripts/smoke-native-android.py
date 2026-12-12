import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET


APP = 'org.zhiyu.study'


def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, encoding='utf-8', timeout=40)


def dump_tree():
    adb('shell', 'uiautomator', 'dump', '/sdcard/zhiyu-smoke.xml')
    return ET.fromstring(adb('exec-out', 'cat', '/sdcard/zhiyu-smoke.xml'))


def find(label, checked=False, control=False, timeout=40):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        xml = dump_tree()
        for node in xml.iter('node'):
            attrs = node.attrib
            if attrs.get('package') != APP or label not in (attrs.get('text'), attrs.get('content-desc')):
                continue
            if (control and attrs.get('clickable') != 'true') or (checked and attrs.get('checked') != 'true'):
                continue
            return attrs
        time.sleep(0.3)
    raise AssertionError(f'找不到控件 {label}（要求选中：{checked}）')


def find_with_scroll(label, max_swipes=5):
    for _ in range(max_swipes + 1):
        xml = dump_tree()
        for node in xml.iter('node'):
            attrs = node.attrib
            if attrs.get('package') == APP and label in (attrs.get('text'), attrs.get('content-desc')):
                return attrs
        adb('shell', 'input', 'swipe', '160', '460', '160', '160', '250')
        time.sleep(0.4)
    raise AssertionError(f'滚动后仍找不到控件 {label}')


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


def tap(label):
    bounds = find(label, control=True)['bounds']
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', bounds))
    adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))


def type_into(label, text, append=False):
    tap(label)
    time.sleep(0.2)
    if append:
        adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
    adb('shell', 'input', 'text', text)


def start(expected='暂无项目'):
    adb('shell', 'am', 'start', '-W', '-n', f'{APP}/.MainActivity')
    find(expected)


try:
    adb('install', '-r', sys.argv[1])
    start('暂无项目')

    # 1. 新建项目与改名
    tap('新建项目')
    type_into('项目名称', 'ProjectA')
    tap('创建')
    find('ProjectA')

    tap('新建项目')
    type_into('项目名称', 'ProjectB')
    tap('创建')
    find('ProjectB')

    tap('重命名 ProjectA')
    type_into('项目名称', '-v2', append=True)
    tap('保存')
    find('ProjectA-v2')
    wait_gone('ProjectA')

    # 2. 强杀重启校验本地 Turso JSI 持久化
    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    find('ProjectB')

    # 3. 二次确认删除项目并校验重启后仍已级联清理
    tap('删除 ProjectB')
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
    tap('设置')
    find('外观')
    for option in ('WinUI', '深色', '减弱动效'):
        tap(option)
        find(option, checked=True)

    find_with_scroll('本地存储')
    find_with_scroll('资料与封面：0 份资料 · 0 张封面 · 0 B')
    find_with_scroll('学习记录：1 个项目 · 0 个章节 · 0 个任务点')
    find_with_scroll('没有发现已删除项目遗留的数据。')

    adb('shell', 'am', 'force-stop', APP)
    start('ProjectA-v2')
    tap('设置')
    find('外观')
    for option in ('WinUI', '深色', '减弱动效'):
        find(option, checked=True)
except Exception:
    print(adb('logcat', '-d', '-t', '250'), file=sys.stderr)
    raise
finally:
    adb('shell', 'am', 'force-stop', APP)
