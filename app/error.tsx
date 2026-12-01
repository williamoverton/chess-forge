'use client';

import Link from 'next/link';

export default function ErrorBoundary({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <section className="mx-auto max-w-3xl px-6 py-24"><p className="eyebrow">Chess Forge</p><h1 className="my-4 text-4xl font-semibold">Couldn’t load this page</h1><div className="mt-8 flex items-center gap-6"><button className="button" onClick={reset}>Try again</button><Link href="/">Back to library</Link></div></section>;
}
