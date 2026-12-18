import type { Metadata } from 'next';
import { InsightsPage } from '../insights-view';

export const metadata: Metadata = { title: '学习复盘' };

export default function InsightsRoute() {
  return <InsightsPage />;
}
