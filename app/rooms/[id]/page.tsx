import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Room } from './Room';

export const metadata: Metadata = {
  title: 'Game room',
  robots: { index: false, follow: false },
};

export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) notFound();
  // The browser must restore its seat token before requesting a view of the game.
  return <Room key={id} id={id} />;
}
