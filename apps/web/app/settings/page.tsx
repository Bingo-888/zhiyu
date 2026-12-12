import type { Metadata } from 'next';
import { AppearanceSettings } from './appearance-settings';

export const metadata: Metadata = { title: '设置' };

export default function Settings() {
  return (
    <>
      <h1>设置</h1>
      <section className="surface settings" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">外观</h2>
        <AppearanceSettings />
      </section>
    </>
  );
}
