import Link from 'next/link';

export default function NotFound() {
  return <section className="mx-auto max-w-3xl px-6 py-24"><p className="eyebrow">Chess Forge / 404</p><h1 className="my-4 text-4xl font-semibold">Page not found</h1><p className="mb-8">Check the shared link or choose a variant from the library.</p><Link className="button" href="/">Open library</Link></section>;
}
