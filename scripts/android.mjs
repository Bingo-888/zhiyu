import { spawnSync } from 'node:child_process';

const windows = process.platform === 'win32';
const result = spawnSync(windows ? 'cmd.exe' : 'sh',
  windows ? ['/d', '/c', 'gradlew.bat', 'assembleDebug'] : ['./gradlew', 'assembleDebug'],
  { cwd: 'android', stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
