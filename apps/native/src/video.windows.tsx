import { View } from 'react-native';
import type { VideoPlayerProps } from './video';

/**
 * Windows 端视频走 WebView2 阅读内核（见 react-native-video 无 Windows 实现），
 * 本组件仅占位以阻止 Metro 在 Windows 平台引入 Nitro 原生模块。
 */
export function VideoPlayer(_props: VideoPlayerProps) {
  return <View />;
}
