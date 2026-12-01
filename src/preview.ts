import 'server-only';
import type { BoardView } from '../shared/protocol.ts';
import { database } from './db.ts';
import { MAX_SEATS, runPlugin } from './engine/runtime.ts';
import { problem } from './problem.ts';

const MAX_CACHED_PREVIEWS = 64;
const MAX_PENDING_PREVIEWS = 4;

declare global {
  var chessForgePreviews: {
    previews: Map<string, BoardView>;
    pending: Map<string, Promise<BoardView>>;
  } | undefined;
}

const { previews, pending } = globalThis.chessForgePreviews ??= {
  previews: new Map<string, BoardView>(),
  pending: new Map<string, Promise<BoardView>>(),
};

async function openingView(source: string, players: number): Promise<BoardView> {
  try {
    // Use the stable numeric seed exercised by publication validation.
    const state = await runPlugin(source, 'createState', [{ players, seed: 1 }]);
    const view: BoardView = await runPlugin(source, 'view', [state, null]);
    if (view.pieces.some(piece => piece.seat >= players)) throw new Error('Invalid piece seat');
    return view;
  } catch {
    throw problem(422, 'This game could not show its opening board.');
  }
}

export async function publishedPreview(id: string, counts: string[] | undefined): Promise<BoardView> {
  const count = counts?.length === 1 ? counts[0] : undefined;
  const players = Number(count);
  if (!id.trim() || id.length > 128 || String(players) !== count ||
      !Number.isInteger(players) || players < 2 || players > MAX_SEATS) {
    throw problem(400, 'Choose a variant and a player count between 2 and 4.');
  }

  const key = `${players}:${id}`;
  const cached = previews.get(key);
  if (cached) {
    previews.delete(key);
    previews.set(key, cached);
    return cached;
  }
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  const variant = database().prepare('SELECT counts, source FROM variants WHERE id = ?')
    .get(id) as { counts: string; source: string } | undefined;
  if (!variant) throw problem(404, 'Variant not found.');
  if (!(JSON.parse(variant.counts) as number[]).includes(players)) {
    throw problem(400, 'This variant does not support that player count.');
  }
  if (pending.size >= MAX_PENDING_PREVIEWS) {
    throw problem(503, 'Board previews are busy. Try again shortly.');
  }

  const preview = openingView(variant.source, players).then(view => {
    // Published variants are immutable. Only successful spectator views are cached.
    if (previews.size >= MAX_CACHED_PREVIEWS) {
      const oldest = previews.keys().next();
      if (!oldest.done) previews.delete(oldest.value);
    }
    previews.set(key, view);
    return view;
  }).finally(() => pending.delete(key));
  pending.set(key, preview);
  return preview;
}
