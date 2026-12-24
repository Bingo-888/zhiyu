import {
  AccessibilityInfo,
  findNodeHandle,
  Platform,
  type View,
} from 'react-native';


const WINDOWS_FOCUS_RETRY_FRAMES = 4;
let windowsFocusDispatch = 0;


export function focusNativeView(target: View | null | undefined) {
  if (!target) return false;
  if (Platform.OS === 'windows') {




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

    return false;
  }
}
