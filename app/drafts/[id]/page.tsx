import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DraftWorkspace } from './DraftWorkspace';

export const metadata: Metadata = {
  title: 'Variant draft',
  robots: { index: false, follow: false },
};

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]+$/.test(id)) notFound();
  return <DraftWorkspace key={id} id={id} />;
}
