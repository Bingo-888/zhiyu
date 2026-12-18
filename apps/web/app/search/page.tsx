import type { Metadata } from 'next';
import { SearchPage } from '../search-view';

export const metadata: Metadata = { title: '查找学习内容' };

export default function SearchRoute() {
  return <SearchPage />;
}
