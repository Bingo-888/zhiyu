import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SETTINGS_CATEGORIES, normalizeSettingsCategory } from '@zhiyu/storage';
import rootPackage from '../../../../../package.json';
import { SettingsCenter } from '../settings-center';

type SettingsCategoryPageProps = {
  params: Promise<{ category: string }>;
};

export async function generateMetadata({ params }: SettingsCategoryPageProps): Promise<Metadata> {
  const { category } = await params;
  const normalized = normalizeSettingsCategory(category);
  const title = SETTINGS_CATEGORIES.find((item) => item.id === normalized)?.title;
  return { title: title ? `${title} · 设置` : '设置' };
}

export default async function SettingsCategoryPage({ params }: SettingsCategoryPageProps) {
  const { category } = await params;
  const normalized = normalizeSettingsCategory(category);
  if (!normalized) redirect('/settings');
  return <SettingsCenter initialCategory={normalized} version={rootPackage.version} />;
}
