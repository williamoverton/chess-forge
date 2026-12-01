'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { BoardView } from '../../../shared/protocol';
import { Board } from '../../components/Board';
import { api, errorText, rememberDraft, rememberToken } from '../../lib/browser';

export type Preview = { view: BoardView } | { error: string };
type Credential = { id: string; token: string };
type Action = 'room' | 'fork';

export function VariantActions({ id, title, counts, initialPreview, children }: {
  id: string;
  title: string;
  counts: number[];
  initialPreview: Preview;
  children: ReactNode;
}) {
  const router = useRouter();
  const [players, setPlayers] = useState(counts[0]);
  const [preview, setPreview] = useState<Preview | null>(initialPreview);
  const [forkOpen, setForkOpen] = useState(false);
  const [pending, setPending] = useState<Action | null>(null);
  const [roomError, setRoomError] = useState('');
  const [forkError, setForkError] = useState('');
  const previewRequest = useRef<AbortController | null>(null);
  const forkInput = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const apiPath = `/api/variants/${encodeURIComponent(id)}`;

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      previewRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (forkOpen) forkInput.current?.focus();
  }, [forkOpen]);

  async function loadPreview(count: number) {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setPlayers(count);
    if (count === counts[0] && 'view' in initialPreview) {
      setPreview(initialPreview);
      return;
    }
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreview(null);
    try {
      const view = await api<BoardView>(`${apiPath}/preview?players=${count}`, { signal: controller.signal });
      if (!controller.signal.aborted) setPreview({ view });
    } catch (error) {
      if (!controller.signal.aborted) setPreview({ error: errorText(error) });
    } finally {
      if (previewRequest.current === controller) previewRequest.current = null;
    }
  }

  async function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setRoomError('');
    setPending('room');
    try {
      const room = await api<Credential>('/api/rooms', { body: { variantId: id, players } });
      rememberToken(room.id, room.token);
      if (active.current) router.push(`/rooms/${encodeURIComponent(room.id)}`);
    } catch (error) {
      if (active.current) {
        setRoomError(errorText(error));
        setPending(null);
      }
    }
  }

  async function forkVariant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const nextTitle = String(new FormData(event.currentTarget).get('title') ?? '').trim();
    if (!nextTitle || nextTitle.length > 120 || nextTitle.toLowerCase() === title.trim().toLowerCase()) {
      setForkError('Enter a different name, up to 120 characters.');
      forkInput.current?.focus();
      return;
    }
    setForkError('');
    setPending('fork');
    try {
      const draft = await api<Credential>(`${apiPath}/fork`, { body: { title: nextTitle } });
      rememberDraft(draft.id, draft.token);
      if (active.current) router.push(`/drafts/${encodeURIComponent(draft.id)}`);
    } catch (error) {
      if (active.current) {
        setForkError(errorText(error));
        setPending(null);
      }
    }
  }

  return <div className="mt-7 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.06fr)] lg:gap-8">
    <section className="panel min-w-0 lg:col-start-2 lg:row-start-1" aria-labelledby="variant-opening">
      <div className="panel-heading flex items-center justify-between gap-4 px-4 py-3 sm:px-5">
        <h2 id="variant-opening" className="text-sm">Opening board</h2>
        <span className="eyebrow">{players} players</span>
      </div>
      <div className="min-h-44 p-3 sm:p-4">
        {preview === null ? <p role="status" className="p-2 text-sm text-muted">Loading the opening board…</p>
          : 'view' in preview ? <Board view={preview.view} label={`Opening board for ${players} players`} />
          : <div className="space-y-3 p-2">
            <p role="alert" className="text-sm text-danger">{preview.error}</p>
            <button type="button" className="button" onClick={() => void loadPreview(players)}>Retry preview</button>
          </div>}
      </div>
    </section>
    <div className="min-w-0 space-y-5 lg:col-start-1 lg:row-start-1">
      <section className="panel" aria-labelledby="variant-actions">
        <div className="panel-heading px-4 py-3 sm:px-5"><h2 id="variant-actions" className="text-sm">Play with friends</h2></div>
        <div className="space-y-4 px-4 py-4 sm:px-5">
          <form onSubmit={createRoom}>
            <fieldset disabled={pending !== null} className="flex flex-wrap items-end gap-3">
              <label className="flex min-w-24 flex-col gap-1.5 text-sm text-muted">
                Players
                <select className="field" value={players} onChange={event => void loadPreview(Number(event.currentTarget.value))}>
                  {counts.map(count => <option key={count} value={count}>{count}</option>)}
                </select>
              </label>
              <button type="submit" className="button button-primary">{pending === 'room' ? 'Creating room…' : 'Create room'}</button>
            </fieldset>
            {roomError && <p role="alert" className="mt-2 text-sm text-danger">{roomError}</p>}
          </form>
          <div className="space-y-3 border-t border-line pt-4">
            <button type="button" className="button" aria-expanded={forkOpen} aria-controls="variant-fork" disabled={pending !== null}
              onClick={() => setForkOpen(open => !open)}>Revise variant</button>
            <form id="variant-fork" hidden={!forkOpen} onSubmit={forkVariant}>
              <fieldset disabled={pending !== null} className="flex flex-wrap items-end gap-3">
                <label className="flex min-w-44 flex-1 flex-col gap-1.5 text-sm text-muted">
                  Private draft name
                  <input className="field" name="title" ref={forkInput} required maxLength={120} />
                </label>
                <button type="submit" className="button button-primary">{pending === 'fork' ? 'Creating draft…' : 'Create private draft'}</button>
              </fieldset>
              {forkError && <p role="alert" className="mt-2 text-sm text-danger">{forkError}</p>}
            </form>
          </div>
        </div>
      </section>
      {children}
    </div>
  </div>;
}
