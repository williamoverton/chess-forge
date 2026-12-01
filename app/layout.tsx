import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import SiteHeader from './components/SiteHeader';
import './globals.css';

export const dynamic = 'force-dynamic';

const sora = localFont({
  src: './fonts/sora-variable.woff2',
  variable: '--forge-sans',
  weight: '400 700',
  display: 'swap',
});

const chakraPetch = localFont({
  src: './fonts/chakra-petch-latin-600-normal.woff2',
  variable: '--forge-display',
  weight: '600',
  display: 'swap',
});

const plexMono = localFont({
  src: './fonts/ibm-plex-mono-regular.woff2',
  variable: '--forge-mono',
  weight: '400',
  display: 'swap',
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: { default: 'Chess Forge', template: '%s · Chess Forge' },
  description: 'Create custom chess variants and play them online with 2–4 players.',
  other: { 'page-type': 'software', 'site-kind': 'gaming' },
};

export const viewport: Viewport = {
  colorScheme: 'dark',
  themeColor: '#0c181a',
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-type="software" className={`${sora.variable} ${plexMono.variable} ${chakraPetch.variable}`}>
      <body>
        <SiteHeader />
        <main id="content" tabIndex={-1} className="site-main">
          {children}
        </main>
      </body>
    </html>
  );
}
