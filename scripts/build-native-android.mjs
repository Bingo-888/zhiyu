import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../apps/native/android/', import.meta.url));
const args = ['assembleRelease', '--no-daemon'];

if (process.env.ZHIYU_ANDROID_ARCHITECTURES) {
  const architectures = process.env.ZHIYU_ANDROID_ARCHITECTURES;
  if (!/^(armeabi-v7a|arm64-v8a|x86|x86_64)(,(armeabi-v7a|arm64-v8a|x86|x86_64))*$/.test(architectures)) {
    throw new Error('Invalid ZHIYU_ANDROID_ARCHITECTURES');
  }
  args.push(`-PreactNativeArchitectures=${architectures}`);
}

const result = process.platform === 'win32'
  ? spawnSync('cmd.exe', ['/d', '/c', 'gradlew.bat', ...args], { cwd, stdio: 'inherit' })
  : spawnSync('./gradlew', args, { cwd, stdio: 'inherit' });

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
