import {
  AccessibilityInfo,
  findNodeHandle,
  Platform,
  type View,
} from 'react-native';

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
    try {
      host.focus();
      return true;
    } catch {
      return false;
    }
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
