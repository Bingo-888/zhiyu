import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET


APP = 'org.zhiyu.study'


def adb(*args):
    return subprocess.check_output(['adb', *args], text=True, encoding='utf-8', timeout=40)


def find(label, checked=False, control=False):
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline:
        adb('shell', 'uiautomator', 'dump', '/sdcard/zhiyu-smoke.xml')
        xml = ET.fromstring(adb('exec-out', 'cat', '/sdcard/zhiyu-smoke.xml'))
        for node in xml.iter('node'):
            attrs = node.attrib
            if attrs.get('package') != APP or label not in (attrs.get('text'), attrs.get('content-desc')):
                continue
            if (control and attrs.get('clickable') != 'true') or (checked and attrs.get('checked') != 'true'):
                continue
            return attrs
        time.sleep(0.3)
    raise AssertionError(f'找不到控件 {label}（要求选中：{checked}）')


def tap(label):
    bounds = find(label, control=True)['bounds']
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', bounds))
    adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))


def start():
    adb('shell', 'am', 'start', '-W', '-n', f'{APP}/.MainActivity')
    find('暂无项目')
    tap('设置')
    find('外观')


try:
    adb('install', '-r', sys.argv[1])
    start()
    for option in ('WinUI', '深色', '减弱动效'):
        tap(option)
        find(option, checked=True)
    adb('shell', 'am', 'force-stop', APP)
    start()
    for option in ('WinUI', '深色', '减弱动效'):
        find(option, checked=True)
except Exception:
    print(adb('logcat', '-d', '-t', '250'), file=sys.stderr)
    raise
finally:
    adb('shell', 'am', 'force-stop', APP)
