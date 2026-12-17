import {
  AccessibilityInfo,
  findNodeHandle,
  type View,
} from 'react-native';

/** Best-effort native accessibility focus for a mounted view. */
export function focusNativeView(target: View | null | undefined) {
  if (!target) return false;
  const handle = findNodeHandle(target);
  if (!handle) return false;
  AccessibilityInfo.setAccessibilityFocus(handle);
  return true;
}
