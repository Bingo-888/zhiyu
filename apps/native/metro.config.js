const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

module.exports = mergeConfig(getDefaultConfig(__dirname), {
  watchFolders: [path.resolve(__dirname, '../../node_modules'), path.resolve(__dirname, '../../packages')],
  resolver: {
    blockList: [/[\\/]apps[\\/]native[\\/](android|windows)[\\/]/, /[\\/]react-native-windows[\\/](build|target)[\\/]/],
  },
});
