'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ProjectsIcon, SettingsIcon } from './ui/icons';

const pages = [
  { href: '/', label: '项目', icon: ProjectsIcon, matches: (pathname: string) => pathname === '/' || pathname.startsWith('/project') },
  {
    href: '/settings',
    label: '设置',
    icon: SettingsIcon,
    matches: (pathname: string) => pathname === '/settings' || pathname.startsWith('/settings/'),
  },
] as const;

export function Navigation() {
  const pathname = usePathname() ?? '/';

  return (
    <div className="nav-shell">
      <Link className="brand" href="/" aria-label="知屿" title="知屿 · 回到项目">
        {/* The original bundled app icon is the brand mark; no external image or decorative rings. */}
        <img className="brand-mark" src="/branding/icon.png" width={32} height={32} alt="" />
        <span className="brand-word">知屿</span>
      </Link>
      <nav className="navigation" aria-label="主导航">
        {pages.map(({ href, label, icon: Icon, matches }) => {
          const current = matches(pathname);
          return (
            <Link
              key={href}
              href={href}
              className="nav-link"
              aria-current={current ? 'page' : undefined}
              title={label}
            >
              <Icon className="nav-icon" width="24" height="24" />
              <span className="nav-label">{label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
