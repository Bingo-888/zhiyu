import { useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { Workspace, ProjectRepository } from '@zhiyu/storage';

type Source = Workspace['sources'][number];

export function Reader({ source, repo, project, close }: {
  source: Source;
  repo: ProjectRepository;
  project: string;
  close: () => void;
}) {
  const writes = useRef(Promise.resolve());
  const [error, fail] = useState('');
  const exit = () => { void writes.current.then(close); };
  const { id, filename, kind, position } = source;
  const resume = kind === 'book' && position ? JSON.stringify({ cfi: JSON.parse(position).cfi }) : position;
  const uri = 'https://reader.invalid/index.html#' + encodeURIComponent(JSON.stringify({
    id, filename, kind, position: resume, size: Number(source.size_bytes),
  }));
  const content = (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: 'white' }]}>
      {error ? <Pressable onPress={exit}><Text>{error}，返回项目</Text></Pressable> :
        <WebView source={{ uri }} allowFileAccess={false}
          originWhitelist={['https://reader.invalid', 'blob:https:']}
          onShouldStartLoadWithRequest={({ url }) =>
            url === 'about:blank' || url.startsWith('https://reader.invalid/') ||
            url.startsWith('blob:https://reader.invalid/')}
          onError={() => fail('无法打开阅读器')}
          onMessage={({ nativeEvent }) => {
            try {
              const message = JSON.parse(nativeEvent.data);
              if (message.exit) return exit();
              const { page, percent, location } = message;
              writes.current = writes.current.then(() => repo.progress(project, id, page, percent, location))
                .catch(() => fail('阅读进度保存失败'));
            } catch { fail('阅读位置无效'); }
          }}
        />}
    </View>
  );
  // WebView2 needs the main window's ContentIsland to attach its XAML child.
  return Platform.OS === 'windows' ? content : <Modal visible onRequestClose={exit}>{content}</Modal>;
}
