'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function SiteHeader() {
  const pathname = usePathname();
  const inLibrary = pathname === '/' || pathname.startsWith('/variants/');
  const inDesigner = pathname === '/designer' || pathname.startsWith('/drafts/');
  const inArena = pathname.startsWith('/rooms/');

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <a className="skip-link" href="#content">Skip to content</a>
        <Link className="site-brand" href="/">
          <svg aria-hidden="true" viewBox="0 0 32 32" fill="none">
            <path fill="var(--color-accent)" d="M3 3h6v5h4V3h6v5h4V3h6v10l-5 4 1.5 8h-19L8 17l-5-4zM5 27h22v3H5z" />
            <path fill="var(--color-bg)" d="M13 15h6l-1 7h-4z" />
          </svg>
          Chess Forge
        </Link>
        <nav className="site-nav" aria-label="Main navigation">
          <Link href="/" aria-current={pathname === '/' ? 'page' : inLibrary ? 'location' : undefined}>
            Play
          </Link>
          <Link href="/designer" aria-current={pathname === '/designer' ? 'page' : inDesigner ? 'location' : undefined}>
            Create
          </Link>
          {inArena && <Link href={pathname} aria-current="page" prefetch={false}>Arena</Link>}
        </nav>
      </div>
    </header>
  );
}
