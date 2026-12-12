import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { appearanceKeys, appearanceOptions, appearanceValue, defaultAppearance, readAppearance, type Appearance } from '@zhiyu/appearance';
import NativeAppearance from '../specs/NativeZhiyuAppearance';
import { Insets } from './insets';
import { useSystemTheme } from './system-theme';

const defaults = defaultAppearance(Platform.OS === 'android' ? 'md3' : 'winui');
const pages = ['项目', '设置'] as const;

const palettes = {
  md3: {
    light: { canvas: '#f5fbf5', nav: '#e9f1e8', surface: '#ffffff', ink: '#1b271e', muted: '#47584b', line: '#d6e2d7', selected: '#c8ead0', accent: '#285e39' },
    dark: { canvas: '#101510', nav: '#1e2920', surface: '#1c231d', ink: '#e0eadf', muted: '#b7cbbb', line: '#405044', selected: '#284a32', accent: '#9ad5aa' },
  },
  winui: {
    light: { canvas: '#f3f3f3', nav: '#ededed', surface: '#ffffff', ink: '#202020', muted: '#575757', line: '#dddddd', selected: '#e3effb', accent: '#005fb8' },
    dark: { canvas: '#202020', nav: '#292929', surface: '#2d2d2d', ink: '#fafafa', muted: '#c9c9c9', line: '#494949', selected: '#203e4c', accent: '#60cdff' },
  },
};

export function App() {
  const [appearance, setAppearance] = useState(() => readAppearance(NativeAppearance.getAppearance(), defaults));
  const [page, setPage] = useState<(typeof pages)[number]>('项目');
  const [systemReduced, setSystemReduced] = useState(true);
  const [saveError, setSaveError] = useState(false);
  const opacity = useRef(new Animated.Value(1)).current;
  const systemTheme = useSystemTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
  const theme = appearance.theme === 'system' ? systemTheme : appearance.theme;
  const colors = palettes[appearance.style][theme];
  const md3 = appearance.style === 'md3';
  const duration = appearance.motion === 'reduced' || systemReduced ? 0 : 140;

  useEffect(() => {
    let active = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setSystemReduced);
    AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (active) setSystemReduced(reduced);
    }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!duration) opacity.setValue(1);
  }, [duration, opacity]);

  function navigate(next: typeof page) {
    if (next === page) return;
    setPage(next);
    if (duration) {
      opacity.setValue(0.65);
      Animated.timing(opacity, { toValue: 1, duration, useNativeDriver: true }).start();
    }
  }

  function update(key: keyof Appearance, value: string) {
    if (!appearanceValue(key, value)) return;
    const next: Appearance = { ...appearance, [key]: value };
    setAppearance(next);
    setSaveError(!NativeAppearance.setAppearance(JSON.stringify(next)));
  }

  const surface = { backgroundColor: colors.surface, borderColor: colors.line, borderRadius: md3 ? 24 : 8 };
  const controlRadius = { borderRadius: md3 ? 24 : 6 };
  const ink = { color: colors.ink };
  const muted = { color: colors.muted };

  const navigation = (
    <View style={[
      styles.navigation,
      wide ? styles.rail : styles.bar,
      { backgroundColor: colors.nav, borderColor: colors.line },
    ]}>
      {wide && <Text style={[styles.brand, ink]}>知屿</Text>}
      {pages.map((name) => (
        <Pressable
          key={name}
          accessibilityRole="tab"
          accessibilityLabel={name}
          accessibilityState={{ selected: name === page }}
          onPress={() => navigate(name)}
          onAccessibilityTap={() => navigate(name)}
          style={[styles.control, controlRadius, !wide && styles.barItem, name === page && { backgroundColor: colors.selected }]}
        >
          <Text style={[styles.controlText, name === page ? { color: colors.accent, fontWeight: '600' } : ink]}>{name}</Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      {Platform.OS === 'android' && <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />}
      <Insets>
        <View style={[styles.fill, wide && styles.horizontal]}>
          {wide && navigation}
          <ScrollView style={styles.fill} contentContainerStyle={[styles.page, wide && styles.widePage]}>
            <Animated.View style={[styles.content, { opacity }]}>
              <Text accessibilityRole="header" style={[styles.title, ink]}>{page}</Text>
              {page === '项目' ? (
                <View style={[styles.surface, styles.empty, surface]}>
                  <Text style={muted}>暂无项目</Text>
                </View>
              ) : (
                <View style={[styles.surface, styles.settings, surface]}>
                  <Text accessibilityRole="header" style={[styles.heading, ink]}>外观</Text>
                  {appearanceKeys.map((key) => (
                    <View key={key} style={styles.field}>
                      <Text style={muted}>{appearanceOptions[key].label}</Text>
                      <View accessibilityRole="radiogroup" accessibilityLabel={appearanceOptions[key].label} style={styles.choices}>
                        {Object.entries(appearanceOptions[key].values).map(([value, label]) => {
                          const checked = appearance[key] === value;
                          return (
                            <Pressable
                              key={value}
                              accessibilityRole="radio"
                              accessibilityLabel={label}
                              accessibilityState={{ checked }}
                              onPress={() => update(key, value)}
                              onAccessibilityTap={() => update(key, value)}
                              style={[styles.control, styles.option, controlRadius, { borderColor: checked ? colors.accent : colors.line }, checked && { backgroundColor: colors.selected }]}
                            >
                              <Text style={[styles.controlText, checked ? { color: colors.accent } : ink]}>{label}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ))}
                  {saveError && <Text accessibilityLiveRegion="polite" style={muted}>外观设置无法保存，将在本次使用期间生效。</Text>}
                </View>
              )}
            </Animated.View>
          </ScrollView>
          {!wide && navigation}
        </View>
      </Insets>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  horizontal: { flexDirection: 'row' },
  navigation: { padding: 12, gap: 4 },
  rail: { width: 184, borderRightWidth: StyleSheet.hairlineWidth },
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  barItem: { flex: 1, alignItems: 'center' },
  brand: { fontSize: 18, fontWeight: '600', margin: 12, marginBottom: 24 },
  page: { padding: 20 },
  widePage: { padding: 44 },
  content: { width: '100%', maxWidth: 800, alignSelf: 'center', gap: 24 },
  title: { fontSize: 32, fontWeight: '600' },
  heading: { fontSize: 20, fontWeight: '600' },
  surface: { borderWidth: StyleSheet.hairlineWidth, padding: 20 },
  empty: { minHeight: 200, alignItems: 'center', justifyContent: 'center' },
  settings: { gap: 24 },
  field: { gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  control: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  controlText: { fontSize: 15 },
  option: { borderWidth: 1 },
});
