import type { Metadata } from 'next';
import { AppearanceSettings } from './appearance-settings';
import { StorageSettings } from './storage-settings';

export const metadata: Metadata = { title: '设置' };

export default function Settings() {
  return (
    <>
      <h1>设置</h1>
      <section className="surface settings" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">外观</h2>
        <AppearanceSettings />
      </section>
      <section className="surface settings" aria-labelledby="storage-heading">
        <h2 id="storage-heading">本地存储</h2>
        <StorageSettings />
      </section>
    </>
  );
}
