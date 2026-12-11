import { spawnSync } from 'node:child_process';

const windows = process.platform === 'win32';
const task = process.argv.includes('--release') ? 'assembleRelease' : 'assembleDebug';
const result = spawnSync(windows ? 'cmd.exe' : 'sh',
  windows ? ['/d', '/c', 'gradlew.bat', task] : ['./gradlew', task],
  { cwd: 'android', stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
