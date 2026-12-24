import { View, type ViewProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { SheetSafeAreaEdge } from './sheet-safe-area';


export function SheetSafeArea({
  enabled,
  edges = ['bottom'],
  style,
  children,
  ...rest
}: ViewProps & { enabled?: boolean; edges?: readonly SheetSafeAreaEdge[] }) {
  if (!enabled) {
    return (
      <View {...rest} style={style}>
        {children}
      </View>
    );
  }
  return (
    <SafeAreaView {...rest} edges={edges} style={style}>
      {children}
    </SafeAreaView>
  );
}
