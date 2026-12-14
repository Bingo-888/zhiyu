module.exports = {
  project: { android: { packageName: 'org.zhiyu.study' } },
  dependencies: {
    // Windows has its own window chrome. The inset provider is used on Android.
    'react-native-safe-area-context': { platforms: { windows: null } },
    // Windows Turso native module is implemented separately in #44.
    '@tursodatabase/sync-react-native': { platforms: { windows: null } },
  },
};
