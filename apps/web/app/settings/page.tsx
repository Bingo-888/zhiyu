import type { Metadata } from 'next';
import rootPackage from '../../../../package.json';
import { SettingsCenter } from './settings-center';

export const metadata: Metadata = { title: '设置' };

export default function Settings() {
  return <SettingsCenter initialCategory="" version={rootPackage.version} />;
}
