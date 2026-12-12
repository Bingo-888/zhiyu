'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const pages = [{ href: '/', label: '项目' }, { href: '/settings', label: '设置' }];

export function Navigation() {
  const pathname = usePathname();

  return (
    <aside className="rail">
      <span className="brand">知屿</span>
      <nav aria-label="主导航">
        {pages.map(({ href, label }) => (
          <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>{label}</Link>
        ))}
      </nav>
    </aside>
  );
}
