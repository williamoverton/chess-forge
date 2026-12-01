import Link from 'next/link';
import { Suspense } from 'react';
import { publishedTitles } from '../src/library';
import { FeaturedOpening } from './components/FeaturedOpening';
import styles from './home.module.css';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default function LibraryPage() {
  const variants = publishedTitles();

  return <section aria-labelledby="home-title" className={styles.home}>
    <div className={styles.intro}>
      <h1 id="home-title" className={styles.title}>
        Custom chess <span>with friends.</span>
      </h1>
      <p className="mt-4 max-w-[36ch] text-base leading-relaxed text-muted sm:mt-5 sm:text-lg">
        Pick a variant to play together, or describe your own rules and turn them into a game.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3 sm:mt-7">
        <Link href="/designer" className="button button-primary">Design a variant <span aria-hidden="true">↗</span></Link>
        <Link href="#library-title" className={styles.browseLink}>Browse variants <span aria-hidden="true">↓</span></Link>
      </div>
    </div>

    <section aria-label="Opening board" className={styles.opening}>
      <p className={`font-mono text-sm text-accent ${styles.openingLabel}`}>Featured Game Variant</p>
      <Suspense fallback={<p role="status" className={styles.openingMessage}>Loading the opening board…</p>}>
        <FeaturedOpening variants={variants} />
      </Suspense>
    </section>

    <section aria-labelledby="library-title" className={styles.library}>
      <h2 id="library-title" className={styles.libraryTitle} tabIndex={-1}>New Variants</h2>
      {variants.length ? <ul className="divide-y divide-line border-y border-line">
        {variants.map(({ id, title }) => <li key={id}>
          <Link href={`/variants/${encodeURIComponent(id)}`} className={styles.variantLink}>
            <span className="wrap-anywhere">{title}</span><span className={styles.variantArrow} aria-hidden="true">↗</span>
          </Link>
        </li>)}
      </ul> : <p className="border-t border-line py-4 text-base text-muted">The library is empty. Publish a draft to add a variant.</p>}
    </section>
  </section>;
}
