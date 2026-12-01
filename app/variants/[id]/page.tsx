import Link from 'next/link';
import { notFound } from 'next/navigation';
import { publishedVariant } from '../../../src/library';
import { publishedPreview } from '../../../src/preview';
import { Rules } from '../../components/Rules';
import { VariantActions, type Preview } from './VariantActions';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Props = { params: Promise<{ id: string }> };

export default async function VariantPage({ params }: Props) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) notFound();
  const variant = publishedVariant(id);
  if (!variant) notFound();

  const initialPlayers = variant.counts[0];
  let initialPreview: Preview;
  try {
    initialPreview = { view: await publishedPreview(id, [String(initialPlayers)]) };
  } catch (error) {
    initialPreview = { error: error instanceof Error && 'status' in error
      ? error.message : "Couldn't load the starting board." };
  }

  return <section aria-labelledby="variant-title">
    <div className="eyebrow flex justify-between gap-3 border-b border-line pb-3">
      <Link href="/#library-title" className="hover:text-accent">← Library</Link>
      <span>Published variant</span>
    </div>
    <h1 id="variant-title" className="page-heading mt-7 wrap-anywhere">{variant.title}</h1>
    <VariantActions key={id} id={id} title={variant.title} counts={variant.counts} initialPreview={initialPreview}>
      <section className="panel" aria-labelledby="variant-rules">
        <div className="panel-heading flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
          <h2 id="variant-rules" className="text-sm">Rules</h2>
          <a className="text-sm text-accent hover:underline" href={`/api/variants/${encodeURIComponent(id)}/RULES.md`} download="RULES.md">Download RULES.md</a>
        </div>
        <div className="px-4 py-4 sm:px-5"><Rules markdown={variant.rules} /></div>
      </section>
    </VariantActions>
  </section>;
}
