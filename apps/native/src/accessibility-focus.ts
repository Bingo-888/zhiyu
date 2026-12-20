import {
  AccessibilityInfo,
  findNodeHandle,
  type View,
} from 'react-native';

/** Best-effort native accessibility focus for a mounted view. */
export function focusNativeView(target: View | null | undefined) {
  if (!target) return false;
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
