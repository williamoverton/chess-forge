import type { Metadata } from 'next';
import { VariantBrief } from './VariantBrief';

export const metadata: Metadata = { title: 'Variant designer' };

export default function DesignerPage() {
  return (
    <section aria-labelledby="designer-title" className="space-y-7 sm:space-y-9">
      <header className="page-heading">
        <h1 id="designer-title">Variant designer</h1>
        <p className="mt-3">Write your own chess rules, then playtest them for 2, 3, or 4 players.</p>
      </header>
      <VariantBrief />
    </section>
  );
}
