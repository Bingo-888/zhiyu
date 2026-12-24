import {
  AccessibilityInfo,
  findNodeHandle,
  Platform,
  type View,
} from 'react-native';

/** RNW 的 focus 命令与 focusable 原生属性跨线程提交，需在随后几帧重申。 */
const WINDOWS_FOCUS_RETRY_FRAMES = 4;
let windowsFocusDispatch = 0;

/** Best-effort native accessibility focus for a mounted view. */
export function focusNativeView(target: View | null | undefined) {
  if (!target) return false;
  if (Platform.OS === 'windows') {
    // RNW 新架构的 AccessibilityInfo.setAccessibilityFocus 走
    // FabricUIManager.schedulerDidSendAccessibilityEvent；该版本实现为
    // assert(false)/空操作，不能把“调过”当成功。对标记 focusable 的宿主
    // 节点调用 React Native Windows 的 focus 命令，才能真正移动键盘/UIA 焦点。
    const host = target as unknown as { focus?: () => void };
    if (typeof host.focus !== 'function') return false;
    const focus = host.focus.bind(host);
    const token = ++windowsFocusDispatch;
    let remaining = WINDOWS_FOCUS_RETRY_FRAMES;
    const dispatch = () => {
      if (token !== windowsFocusDispatch) return;
      try {
        focus();
      } catch {
        return;
      }
      remaining -= 1;
      if (remaining > 0) requestAnimationFrame(dispatch);
    };
    dispatch();
    return true;
  }
  try {
    const handle = findNodeHandle(target);
    if (!handle) return false;
    AccessibilityInfo.setAccessibilityFocus(handle);
    return true;
  } catch {
    // 辅助技术焦点是尽力而为；平台调用失败不能中断业务或后续自动聚焦。
    return false;
  }
}
