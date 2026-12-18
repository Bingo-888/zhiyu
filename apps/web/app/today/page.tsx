import type { Metadata } from 'next';
import { TodayReviewPage } from '../today-review';

export const metadata: Metadata = { title: '今日复习' };

export default function TodayReviewRoute() {
  return <TodayReviewPage />;
}
