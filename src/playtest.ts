import { randomInt } from 'node:crypto';
import type { BoardView, Move, RoomSnapshot } from '../shared/protocol.ts';
import { MAX_SEATS, runPlugin, type PluginMethod } from './engine/runtime.ts';
import { draftForTest } from './generations.ts';
import { problem } from './problem.ts';

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 16;
const MAX_PENDING = 8;

type Session = {
  draftRevision: number;
  state: unknown;
  snapshot: RoomSnapshot;
  expiresAt: number;
};

type PlaytestState = {
  sessions: Map<string, Session>;
  pending: Set<string>;
  nextRevision: number;
};

declare global {
  var chessForgePlaytests: PlaytestState | undefined;
}

function createPlaytestState(): PlaytestState {
  const sessions = new Map<string, Session>();
  setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now) sessions.delete(id);
    }
  }, SESSION_TTL_MS).unref();
  // Avoid reusing an old test revision, even after a process restart.
  return { sessions, pending: new Set(), nextRevision: randomInt(2 ** 47) };
}

const tests = globalThis.chessForgePlaytests ??= createPlaytestState();
const { sessions, pending } = tests;

function sessionFor(id: string) {
  const session = sessions.get(id);
  if (session && session.expiresAt <= Date.now()) {
    sessions.delete(id);
    return undefined;
  }
  return session;
}

const STALE_TEST = 'This playtest has changed or expired. Start a new playtest.';

async function plugin(source: string, method: PluginMethod, args: unknown[]) {
  try {
    return await runPlugin(source, method, args);
  } catch {
    // Sandbox failures can contain generated text or private state.
    throw problem(422, 'This game could not complete the playtest operation.');
  }
}

async function project(source: string, state: unknown, players: number, turn: number, result: string | null) {
  // The sandbox checks output shape, text and bounds for the largest supported
  // game; these checks tie that output to this game's actual players and board.
  const view: BoardView = await plugin(source, 'view', [state, turn]);
  if (view.pieces.some(piece => piece.seat >= players)) {
    throw problem(422, 'This game returned a piece with an invalid seat.');
  }
  const moves: Move[] = result === null ? await plugin(source, 'legalMoves', [state, turn]) : [];
  const area = view.width * view.height;
  if (moves.some(({ from, to, target }) => from >= area || to >= area || (target !== undefined && target >= area))) {
    throw problem(422, 'This game returned a move outside the board.');
  }
  if (result === null && moves.length === 0) {
    throw problem(422, 'This game returned no legal moves without ending the game.');
  }
  return { view, moves };
}

export async function playtest(id: string, token: string, body: Record<string, unknown>): Promise<RoomSnapshot> {
  const { action, players, revision, testRevision, id: moveId } = body;
  const draft = draftForTest(id, token, revision);
  if (action !== 'start' && action !== 'move') throw problem(400, 'Choose to start a playtest or make a move.');
  if (typeof players !== 'number' || !Number.isInteger(players) || players < 2 || players > MAX_SEATS ||
      !draft.counts.includes(players)) {
    throw problem(400, 'This draft does not support that player count.');
  }
  if (pending.has(id)) throw problem(409, 'Another playtest operation is already in progress.');
  if (pending.size >= MAX_PENDING) throw problem(503, 'Playtesting is busy. Try again shortly.');

  let previous: Session | undefined;
  let move: Move | undefined;
  if (action === 'move') {
    if (typeof testRevision !== 'number' || !Number.isSafeInteger(testRevision) || testRevision < 0 ||
        typeof moveId !== 'string' || moveId.length === 0 || moveId.length > 96) {
      throw problem(400, 'Provide a playtest revision and move ID.');
    }
    previous = sessionFor(id);
    if (!previous || previous.draftRevision !== draft.revision || previous.snapshot.revision !== testRevision ||
        previous.snapshot.players !== players) {
      throw problem(409, STALE_TEST);
    }
    if (previous.snapshot.phase !== 'playing') throw problem(409, 'This playtest has already finished.');
    move = previous.snapshot.moves.find(candidate => candidate.id === moveId);
    if (!move) throw problem(400, 'Invalid move.');
  }

  pending.add(id);
  try {
    let state: unknown;
    let turn = 0;
    let result: string | null = null;
    if (previous && move) {
      const applied: { state: unknown; nextTurn: number; result?: string } =
        await plugin(draft.source, 'applyMove', [previous.state, move]);
      if (!Number.isInteger(applied.nextTurn) || applied.nextTurn < 0 || applied.nextTurn >= players) {
        throw problem(422, 'This game returned an invalid turn.');
      }
      ({ state, nextTurn: turn } = applied);
      result = applied.result ?? null;
    } else {
      state = await plugin(draft.source, 'createState', [{ players, seed: randomInt(2 ** 32) }]);
    }
    const { view, moves } = await project(draft.source, state, players, turn, result);

    // Do not commit against a superseded draft, or resurrect an expired/evicted
    // session after the sandbox yields. Failed operations leave the old test intact.
    draftForTest(id, token, draft.revision);
    if (previous && sessionFor(id) !== previous) throw problem(409, STALE_TEST);
    const snapshot: RoomSnapshot = {
      id, title: draft.title, rules: draft.rules, players,
      occupied: Array.from({ length: players }, () => true),
      seat: turn, phase: result === null ? 'playing' : 'finished', turn,
      revision: tests.nextRevision++, view, moves, result,
    };
    sessions.delete(id);
    sessions.set(id, { draftRevision: draft.revision, state, snapshot, expiresAt: Date.now() + SESSION_TTL_MS });
    if (sessions.size > MAX_SESSIONS) {
      const oldest = sessions.keys().next();
      if (!oldest.done) sessions.delete(oldest.value);
    }
    return snapshot;
  } finally {
    pending.delete(id);
  }
}
