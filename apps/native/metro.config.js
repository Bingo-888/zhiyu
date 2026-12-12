const fs = require('node:fs');
const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const rootDir = path.resolve(__dirname, '../..');
const packagesDir = path.resolve(rootDir, 'packages');
const watchFolders = [path.resolve(rootDir, 'node_modules'), packagesDir];

const workspacePackages = Object.fromEntries(
  fs.readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const pkgDir = path.join(packagesDir, entry.name);
      const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
      return [pkgJson.name, pkgDir];
    }),
);

module.exports = mergeConfig(getDefaultConfig(__dirname), {
  watchFolders,
  resolver: {
    extraNodeModules: workspacePackages,
    blockList: [/[\\/]apps[\\/]native[\\/](android|windows)[\\/]/, /[\\/]react-native-windows[\\/](build|target)[\\/]/],
  },
});
