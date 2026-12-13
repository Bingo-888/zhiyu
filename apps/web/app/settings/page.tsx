import type { Metadata } from 'next';
import { AppearanceSettings } from './appearance-settings';
import { AiSettingsSection } from './ai-settings';
import { ReaderSettings } from './reader-settings';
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
      <section className="surface settings" aria-labelledby="reading-heading">
        <h2 id="reading-heading">阅读偏好</h2>
        <ReaderSettings />
      </section>
      <section className="surface settings" aria-labelledby="ai-heading">
        <h2 id="ai-heading">AI 模型</h2>
        <AiSettingsSection />
      </section>
      <section className="surface settings" aria-labelledby="storage-heading">
        <h2 id="storage-heading">本地存储</h2>
        <StorageSettings />
      </section>
    </>
  );
}
