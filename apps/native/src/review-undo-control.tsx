import type { Ref } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import type { ThemeColors } from './theme';
import { AppButton } from './ui';

export type ReviewUndoControlProps = {
  visible: boolean;

  busy: boolean;

  undoing: boolean;

  disabled?: boolean;
  error: string;
  notice: string;
  onUndo: () => void;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  actionRef?: Ref<View>;
  testID?: string;
};





export function ReviewUndoControl({
  visible,
  busy,
  undoing,
  disabled = false,
  error,
  notice,
  onUndo,
  colors,
  appearanceStyle,
  motion,
  actionRef,
  testID,
}: ReviewUndoControlProps) {
  if (!visible && !error && !notice) return null;
  const tokens = styleTokens[appearanceStyle];
  return (
    <View
      testID={testID ? `${testID}-root` : undefined}
      style={undoStyles.root}
    >
      {visible && (
        <AppButton
          ref={actionRef}
          testID={testID}
          label="撤回上一张评分"
          accessibilityLabel="撤回上一张评分"
          variant="text"
          busy={undoing}
          busyLabel="正在撤回…"
          disabled={busy || disabled}
          onPress={onUndo}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          style={undoStyles.action}
        />
      )}
      {!!error && (
        <View
          testID={testID ? `${testID}-error` : undefined}
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={[
            undoStyles.message,
            {
              borderWidth: 1,
              borderRadius: tokens.radii.inset,
              borderColor: colors.danger,
              backgroundColor: colors.dangerSoft,
            },
          ]}
        >
          <Text style={[undoStyles.errorText, { color: colors.ink }]}>{error}</Text>
        </View>
      )}
      {!!notice && (
        <View
          testID={testID ? `${testID}-notice` : undefined}
          accessible
          accessibilityLiveRegion="polite"
          style={[
            undoStyles.message,
            {
              borderRadius: tokens.radii.inset,
              backgroundColor: colors.inset,
            },
          ]}
        >
          <Text style={[undoStyles.noticeText, { color: colors.inkSecondary }]}>
            {notice}
          </Text>
        </View>
      )}
    </View>
  );
}

const undoStyles = StyleSheet.create({
  root: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: space.sm,
  },
  action: { alignSelf: 'flex-start', maxWidth: '100%' },
  message: {
    maxWidth: '100%',
    padding: space.sm,
    gap: space.sm,
  },
  errorText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  noticeText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
});
