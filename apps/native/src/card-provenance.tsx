import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  space,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import type { ProjectRepository } from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import {
  PROVENANCE_ACTION_LABEL,
  PROVENANCE_BUSY_LABEL,
  PROVENANCE_READ_FAILURE_MESSAGE,
  PROVENANCE_UNAVAILABLE_MESSAGE,
  provenanceFocusTarget,
  resolveProvenanceOutcome,
  type ProvenanceOpenResult,
  type ProvenanceOpenRequest,
} from './provenance-native';
import type { ThemeColors } from './theme';
import { AppButton } from './ui';

export type NativeCardProvenanceProps = {
  projectId: string;
  cardId: string;
  annotationId?: string | null;
  disabled?: boolean;
  repo: ProjectRepository;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  /** 打开该摘录所在资料的根层 Reader；返回的 Promise 在阅读器关闭后结束。 */
  openSource: (request: ProvenanceOpenRequest) => Promise<ProvenanceOpenResult>;
  /** 原文/摘录已失效时落到的卡面答案或卡片标题。 */
  fallbackTarget: () => View | null;
};

/**
 * 原生卡片出处低权重入口，供卡片列表、项目专注复习和今日复习共用。
 * 只在用户点击后读取真实关系；打开阅读器不卸载调用它的会话组件。
 */
export function NativeCardProvenance({
  projectId,
  cardId,
  annotationId,
  disabled = false,
  repo,
  colors,
  appearanceStyle,
  motion,
  openSource,
  fallbackTarget,
}: NativeCardProvenanceProps) {
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const buttonRef = useRef<View>(null);
  const frameRef = useRef<number | null>(null);
  const fallbackRef = useRef(fallbackTarget);
  fallbackRef.current = fallbackTarget;
  const openRef = useRef(openSource);
  openRef.current = openSource;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      busyRef.current = false;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, []);

  const focusLater = useCallback((target: 'trigger' | 'fallback') => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      if (!mountedRef.current) return;
      focusNativeView(target === 'trigger' ? buttonRef.current : fallbackRef.current());
    });
  }, []);

  const handleOpen = useCallback(async () => {
    if (!annotationId || busyRef.current || disabled || unavailable) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    const request = ++requestRef.current;
    try {
      if (typeof repo.getCardProvenance !== 'function') {
        throw new Error('getCardProvenance unavailable');
      }
      const result = await repo.getCardProvenance(projectId, cardId);
      if (!mountedRef.current || request !== requestRef.current) return;
      const outcome = resolveProvenanceOutcome(result, { projectId, cardId });
      if (outcome.status === 'unavailable') {
        setUnavailable(true);
        focusLater(provenanceFocusTarget('unavailable'));
        return;
      }
      if (outcome.status === 'error') {
        setError(PROVENANCE_READ_FAILURE_MESSAGE);
        return;
      }
      const opened = await openRef.current({
        projectId,
        cardId,
        annotationId: outcome.annotationId,
        source: outcome.source,
      });
      if (!mountedRef.current || request !== requestRef.current) return;
      // 另一张卡已真正打开根级 Reader：本次只解除自身忙碌，不参与关闭后的复核与归焦。
      if (opened === 'busy') return;
      // 阅读器关闭后重新核对真实关系：摘录被删则撤下入口，仍存活才归还触发焦点。
      const after = await repo.getCardProvenance(projectId, cardId);
      if (!mountedRef.current || request !== requestRef.current) return;
      const afterOutcome = resolveProvenanceOutcome(after, { projectId, cardId });
      if (afterOutcome.status === 'unavailable') {
        setUnavailable(true);
        focusLater(provenanceFocusTarget('unavailable'));
        return;
      }
      if (afterOutcome.status === 'error') {
        setError(PROVENANCE_READ_FAILURE_MESSAGE);
        focusLater(provenanceFocusTarget('error'));
        return;
      }
      setError('');
      focusLater(provenanceFocusTarget('available'));
    } catch {
      if (mountedRef.current && request === requestRef.current) {
        setError(PROVENANCE_READ_FAILURE_MESSAGE);
        focusLater(provenanceFocusTarget('error'));
      }
    } finally {
      if (mountedRef.current && request === requestRef.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, [annotationId, cardId, disabled, focusLater, projectId, repo, unavailable]);

  if (!annotationId) return null;

  return (
    <View testID="card-provenance-root" style={styles.root}>
      {unavailable ? (
        <Text
          testID="card-provenance-unavailable"
          accessibilityLiveRegion="polite"
          style={[styles.message, { color: colors.inkSecondary }]}
        >
          {PROVENANCE_UNAVAILABLE_MESSAGE}
        </Text>
      ) : (
        <>
          <AppButton
            ref={buttonRef}
            testID="card-provenance-action"
            label={PROVENANCE_ACTION_LABEL}
            accessibilityLabel={PROVENANCE_ACTION_LABEL}
            accessibilityHint="打开这条卡片引用的原文摘录"
            variant="text"
            busy={busy}
            busyLabel={PROVENANCE_BUSY_LABEL}
            disabled={disabled}
            onPress={() => void handleOpen()}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            style={styles.action}
          />
          {!!error && (
            <Text
              testID="card-provenance-error"
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={[styles.message, { color: colors.danger }]}
            >
              {error}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: space.xs,
  },
  action: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  message: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
});
