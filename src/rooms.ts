import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { BoardView, LastMove, Move, RoomHistory, RoomHistoryEntry, RoomHistoryPosition, RoomSnapshot } from '../shared/protocol.ts';
import { db } from './db.ts';
import { runPlugin } from './engine/runtime.ts';

transaction(() => {
  db.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY NOT NULL,
    variant_id TEXT NOT NULL REFERENCES variants(id),
    players INTEGER NOT NULL CHECK (players BETWEEN 2 AND 4),
    state TEXT NOT NULL,
    turn INTEGER NOT NULL DEFAULT 0 CHECK (turn >= 0 AND turn < players),
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    result TEXT
  );
  CREATE TABLE IF NOT EXISTS room_seats (
    room_id TEXT NOT NULL REFERENCES rooms(id),
    seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 3),
    token_hash TEXT NOT NULL,
    nickname TEXT,
    PRIMARY KEY (room_id, seat),
    UNIQUE (room_id, token_hash)
  );
  CREATE TABLE IF NOT EXISTS room_history (
    room_id TEXT NOT NULL REFERENCES rooms(id),
    revision INTEGER NOT NULL CHECK (revision >= 0),
    state TEXT NOT NULL,
    turn INTEGER NOT NULL CHECK (turn BETWEEN 0 AND 3),
    result TEXT,
    actor INTEGER CHECK (actor BETWEEN 0 AND 3),
    move TEXT,
    CHECK ((actor IS NULL) = (move IS NULL)),
    PRIMARY KEY (room_id, revision)
  );
  -- Older servers did not retain moves. Record only the current position of
  -- rooms that already started, at their actual room revision.
  INSERT INTO room_history (room_id, revision, state, turn, result)
  SELECT r.id, r.revision, r.state, r.turn, r.result
  FROM rooms AS r
  WHERE NOT EXISTS (SELECT 1 FROM room_history WHERE room_id = r.id)
    AND (r.result IS NOT NULL OR (SELECT COUNT(*) FROM room_seats WHERE room_id = r.id) = r.players);
  `);
  if (!db.prepare('PRAGMA table_info(room_seats)').all().some(column => column.name === 'nickname')) {
    db.exec('ALTER TABLE room_seats ADD COLUMN nickname TEXT');
  }
});

const variantById = db.prepare('SELECT counts, source FROM variants WHERE id = ?');
const insertRoom = db.prepare('INSERT INTO rooms (id, variant_id, players, state) VALUES (?, ?, ?, ?)');
const insertSeat = db.prepare('INSERT INTO room_seats (room_id, seat, token_hash) VALUES (?, ?, ?)');
const renameSeat = db.prepare('UPDATE room_seats SET nickname = ? WHERE room_id = ? AND seat = ?');
const namedSeats = db.prepare('SELECT seat, nickname FROM room_seats WHERE room_id = ? AND nickname IS NOT NULL');
const bumpRevision = db.prepare('UPDATE rooms SET revision = revision + 1 WHERE id = ?');
const roomById = db.prepare(`
  SELECT r.id, v.title, v.rules, r.players, r.turn, r.revision, r.result, caller.seat,
    (SELECT SUM(1 << seat) FROM room_seats WHERE room_id = r.id) AS occupied_mask
  FROM rooms AS r JOIN variants AS v ON v.id = r.variant_id
  LEFT JOIN room_seats AS caller ON caller.room_id = r.id AND caller.token_hash = ?
  WHERE r.id = ?
`);
const versionById = db.prepare(`
  SELECT r.state, v.source FROM rooms AS r JOIN variants AS v ON v.id = r.variant_id
  WHERE r.id = ? AND r.revision = ?
`);
const applyVersion = db.prepare(`
  UPDATE rooms SET state = ?, turn = ?, result = ?, revision = revision + 1
  WHERE id = ? AND revision = ? AND result IS NULL
`);
const savePosition = db.prepare(`
  INSERT INTO room_history (room_id, revision, state, turn, result, actor, move)
  SELECT id, revision, state, turn, result, ?, ? FROM rooms WHERE id = ?
`);
const historyAfter = db.prepare(`
  SELECT revision, actor, result, CASE WHEN actor = ? THEN move END AS move
  FROM room_history WHERE room_id = ? AND revision > ? ORDER BY revision
`);
const historyPosition = db.prepare(`
  SELECT h.state, h.turn, h.result, v.source
  FROM room_history AS h
  JOIN rooms AS r ON r.id = h.room_id
  JOIN variants AS v ON v.id = r.variant_id
  WHERE h.room_id = ? AND h.revision = ?
`);
const historyTransition = db.prepare(`
  SELECT h.actor, h.move, previous.state
  FROM room_history AS h
  JOIN room_history AS previous ON previous.room_id = h.room_id AND previous.revision = h.revision - 1
  WHERE h.room_id = ? AND h.revision = ? AND h.actor IS NOT NULL
`);

type Room = {
  id: string;
  title: string;
  rules: string;
  players: number;
  turn: number;
  revision: number;
  result: string | null;
  seat: number | null;
  occupied_mask: number;
};
type Position = { state: unknown; views: Map<number | null, Promise<BoardView>> };
type Transition = { actor: number; move: LastMove; before: Position };
type Projection = { view: BoardView; moves: Move[]; lastMove?: LastMove };
type Version = {
  revision: number;
  position: Position;
  source: string;
  transition: Transition | null;
  projections: Map<number | null, Promise<Projection>>;
};

// Repeated polls share one projection per seat (including spectators) per revision.
// This cache is only an optimization; the database determines the current revision.
const versions = new Map<string, Version>();
const maxCachedRooms = 64;
const applying = new Map<string, number>();

function problem(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

function staleMove() {
  return problem(409, 'The room has changed. Refresh and try again.');
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function callerHash(token: string) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? digest(token) : null;
}

function reserveSeat(id: string, seat: number) {
  const token = randomBytes(32).toString('base64url');
  insertSeat.run(id, seat, digest(token));
  return token;
}

function transaction<T>(work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function readRoom(id: string, hash: string | null) {
  const room = roomById.get(hash, id) as Room | undefined;
  if (!room) throw problem(404, 'Room not found.');
  return room;
}

function phase(room: Room) {
  if (room.result !== null) return 'finished';
  return room.occupied_mask === (1 << room.players) - 1 ? 'playing' : 'lobby';
}

function cacheVersion(id: string, version: Version) {
  versions.delete(id);
  versions.set(id, version);
  if (versions.size > maxCachedRooms) {
    const oldest = versions.keys().next();
    if (!oldest.done) versions.delete(oldest.value);
  }
  return version;
}

function position(state: unknown): Position {
  return { state, views: new Map() };
}

function readTransition(id: string, revision: number): Transition | null {
  const row = historyTransition.get(id, revision) as { actor: number; move: string; state: string } | undefined;
  if (!row) return null;
  const { from, to } = JSON.parse(row.move) as LastMove;
  return { actor: row.actor, move: { from, to }, before: position(JSON.parse(row.state)) };
}

function readVersion(room: Room) {
  const cached = versions.get(room.id);
  if (cached?.revision === room.revision) return cacheVersion(room.id, cached);
  const row = versionById.get(room.id, room.revision) as { state: string; source: string } | undefined;
  if (!row) return undefined;
  return cacheVersion(room.id, {
    revision: room.revision, position: position(JSON.parse(row.state)), source: row.source,
    transition: readTransition(room.id, room.revision), projections: new Map(),
  });
}

async function plugin(source: string, method: Parameters<typeof runPlugin>[1], args: unknown[]) {
  try {
    return await runPlugin(source, method, args);
  } catch {
    // Plugin errors can contain arbitrary generated text or private state.
    throw problem(422, 'This game could not complete the requested operation.');
  }
}

async function projectView(source: string, state: unknown, seat: number | null, players: number): Promise<BoardView> {
  const view: BoardView = await plugin(source, 'view', [state, seat]);
  if (view.pieces.some(piece => piece.seat >= players)) {
    throw problem(422, 'This game returned a piece with an invalid seat.');
  }
  return view;
}

function cachedView(source: string, frame: Position, seat: number | null, players: number) {
  const cached = frame.views.get(seat);
  if (cached) return cached;
  const pending = projectView(source, frame.state, seat, players).catch(error => {
    frame.views.delete(seat);
    throw error;
  });
  frame.views.set(seat, pending);
  return pending;
}

async function visibleLastMove(
  source: string, transition: Transition | null, seat: number | null, players: number, after: BoardView,
): Promise<LastMove | undefined> {
  if (!transition) return undefined;
  const { actor, move, before: frame } = transition;
  if (seat === actor) return move;
  const { from, to } = move;
  if (from === to) return undefined;

  const destination = after.pieces.find(piece => piece.cell === to);
  if (destination?.seat !== actor || after.pieces.some(piece => piece.cell === from && piece.seat === actor)) {
    return undefined;
  }
  // An inaccessible old projection must not break the current board response.
  const before = await cachedView(source, frame, seat, players).catch(() => undefined);
  if (!before || before.width !== after.width || before.height !== after.height) return undefined;
  const origin = before.pieces.find(piece => piece.cell === from);
  const { art, label } = destination;
  const sameKind = (piece: BoardView['pieces'][number]) =>
    piece.seat === actor && piece.art === art && piece.label === label;
  if (!origin || !sameKind(origin) || before.pieces.some(piece => piece.cell === to && piece.seat === actor)) {
    return undefined;
  }
  // Without piece IDs, multiple appearances/disappearances of the same kind
  // are ambiguous (for example when fog lifts while the actor moves).
  const stationary = new Set<number>();
  for (const piece of before.pieces) {
    if (piece.cell !== from && sameKind(piece)) stationary.add(piece.cell);
  }
  for (const piece of after.pieces) {
    if (piece.cell !== to && sameKind(piece) && !stationary.delete(piece.cell)) return undefined;
  }
  if (stationary.size) return undefined;
  return move;
}

function projection(room: Room, version: Version): Promise<Projection> {
  const { seat } = room;
  const cached = version.projections.get(seat);
  if (cached) return cached;
  const pending = (async () => {
    const view = await cachedView(version.source, version.position, seat, room.players);
    let moves: Move[] = [];
    if (seat !== null && seat === room.turn && room.result === null) {
      moves = await plugin(version.source, 'legalMoves', [version.position.state, seat]);
      const area = view.width * view.height;
      if (moves.some(({ from, to, target }) => from >= area || to >= area || (target !== undefined && target >= area))) {
        throw problem(422, 'This game returned a move outside the board.');
      }
    }
    const lastMove = await visibleLastMove(version.source, version.transition, seat, room.players, view);
    return { view, moves, ...(lastMove && { lastMove }) };
  })().catch(error => {
    version.projections.delete(seat);
    throw error;
  });
  version.projections.set(seat, pending);
  return pending;
}

function snapshot(room: Room, projected: Projection | null): RoomSnapshot {
  const { id, title, rules, players, seat, turn, revision, result, occupied_mask } = room;
  // Names can change without invalidating a gameplay projection.
  const nicknames = new Array<string | null>(players).fill(null);
  for (const { seat, nickname } of namedSeats.all(id) as { seat: number; nickname: string }[]) {
    nicknames[seat] = nickname;
  }
  return {
    id, title, rules, players,
    occupied: Array.from({ length: players }, (_, index) => Boolean(occupied_mask & (1 << index))),
    nicknames,
    seat, phase: phase(room), turn, revision, view: projected?.view ?? null, moves: projected?.moves ?? [], result,
    ...(projected?.lastMove && { lastMove: projected.lastMove }),
  };
}

async function getRoom(id: string, hash: string | null) {
  while (true) {
    const room = readRoom(id, hash);
    if (phase(room) === 'lobby') return snapshot(room, null);
    const version = readVersion(room);
    if (version) return snapshot(room, await projection(room, version));
    // Another process advanced the room between the two synchronous SELECTs.
  }
}

function parseHistoryRevision(value: string | undefined, minimum: number) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < minimum || String(revision) !== value) {
    throw problem(400, 'Invalid room history revision.');
  }
  return revision;
}

function getHistory(id: string, hash: string | null, after?: string[]): RoomHistory {
  const revision = after === undefined ? -1 : parseHistoryRevision(after.length === 1 ? after[0] : undefined, -1);
  const { seat } = readRoom(id, hash);
  const rows = historyAfter.all(seat, id, revision) as (Omit<RoomHistoryEntry, 'move'> & { move: string | null })[];
  return {
    entries: rows.map(({ revision, actor, result, move }) =>
      move === null ? { revision, actor, result } : { revision, actor, result, move: JSON.parse(move) }),
  };
}

async function getHistoryPosition(id: string, hash: string | null, value: string): Promise<RoomHistoryPosition> {
  const revision = parseHistoryRevision(value, 0);
  const { seat, players } = readRoom(id, hash);
  const row = historyPosition.get(id, revision) as {
    state: string; turn: number; result: string | null; source: string;
  } | undefined;
  if (!row) throw problem(404, 'Room position not found.');
  const cached = versions.get(id);
  const current = cached?.revision === revision ? cached : undefined;
  const frame = current?.position ?? position(JSON.parse(row.state));
  const view = await cachedView(row.source, frame, seat, players);
  const transition = current ? current.transition : readTransition(id, revision);
  const lastMove = await visibleLastMove(row.source, transition, seat, players, view);
  return { view, turn: row.turn, result: row.result, ...(lastMove && { lastMove }) };
}

function record(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw problem(400, 'Expected a JSON object.');
  }
  return body as Record<string, unknown>;
}

async function createRoom(body: unknown) {
  const { variantId, players } = record(body);
  if (typeof variantId !== 'string' || !variantId.trim() || variantId.length > 128 ||
      typeof players !== 'number' || !Number.isInteger(players) || players < 2 || players > 4) {
    throw problem(400, 'Choose a variant and a player count between 2 and 4.');
  }
  const variant = variantById.get(variantId) as { counts: string; source: string } | undefined;
  if (!variant) throw problem(404, 'Variant not found.');
  if (!(JSON.parse(variant.counts) as number[]).includes(players)) {
    throw problem(400, 'This variant does not support that player count.');
  }
  const id = randomUUID();
  const state = await plugin(variant.source, 'createState', [{ players, seed: randomInt(0x1_0000_0000) }]);
  const token = transaction(() => {
    insertRoom.run(id, variantId, players, JSON.stringify(state));
    return reserveSeat(id, 0);
  });
  return { id, token };
}

function joinRoom(id: string, token: string, hash: string | null) {
  return transaction(() => {
    const room = readRoom(id, hash);
    if (room.seat !== null) return { token };
    if (phase(room) !== 'lobby') throw problem(409, 'This room is full.');
    let seat = 0;
    while (room.occupied_mask & (1 << seat)) seat++;
    const credential = reserveSeat(id, seat);
    bumpRevision.run(id);
    if ((room.occupied_mask | (1 << seat)) === (1 << room.players) - 1) {
      savePosition.run(null, null, id);
    }
    return { token: credential };
  });
}

function setNickname(id: string, body: unknown, hash: string | null) {
  const { seat } = readRoom(id, hash);
  if (seat === null) throw problem(403, 'You are not seated in this room.');
  const { nickname: raw } = record(body);
  if (typeof raw !== 'string' || /[^A-Za-z ]/.test(raw)) {
    throw problem(400, 'Nicknames must use only ASCII letters and spaces.');
  }
  const nickname = raw.trim();
  if (!nickname.length || nickname.length > 32) {
    throw problem(400, 'Enter a nickname between 1 and 32 characters.');
  }
  renameSeat.run(nickname, id, seat);
  return { nickname };
}

async function moveInRoom(id: string, body: unknown, hash: string | null) {
  const { revision, id: moveId } = record(body);
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
      typeof moveId !== 'string' || !moveId.length) {
    throw problem(400, 'Provide a room revision and move ID.');
  }
  const room = readRoom(id, hash);
  if (room.seat === null) throw problem(403, 'You are not seated in this room.');
  if (room.revision !== revision) throw staleMove();
  if (phase(room) !== 'playing') throw problem(409, 'This room is not playing.');
  if (room.seat !== room.turn) throw problem(409, 'It is not your turn.');
  const version = readVersion(room);
  if (!version) throw staleMove();
  const { moves } = await projection(room, version);
  if (applying.get(id) === revision || readRoom(id, hash).revision !== revision) throw staleMove();
  const move = moves.find(candidate => candidate.id === moveId);
  if (!move) throw problem(400, 'Invalid move.');

  applying.set(id, revision);
  try {
    const applied: { state: unknown; nextTurn: number; result?: string } = await plugin(version.source, 'applyMove', [version.position.state, move]);
    if (!Number.isInteger(applied.nextTurn) || applied.nextTurn < 0 || applied.nextTurn >= room.players) {
      throw problem(422, 'This game returned an invalid turn.');
    }
    const next: Room = {
      ...room, turn: applied.nextTurn, result: applied.result ?? null, revision: revision + 1,
    };
    const { from, to, label } = move;
    const nextVersion: Version = {
      revision: next.revision, position: position(applied.state), source: version.source,
      transition: { actor: room.seat, move: { from, to }, before: version.position }, projections: new Map(),
    };
    // Prepare the response before committing so a plugin view error cannot turn a
    // committed move into a reported failure. The write still checks the exact revision.
    const projected = await projection(next, nextVersion);
    const state = JSON.stringify(nextVersion.position.state);
    const details = JSON.stringify({ from, to, label });
    transaction(() => {
      const { changes } = applyVersion.run(state, next.turn, next.result, id, revision);
      if (changes !== 1) throw staleMove();
      savePosition.run(room.seat, details, id);
    });
    cacheVersion(id, nextVersion);
    return snapshot(next, projected);
  } finally {
    if (applying.get(id) === revision) applying.delete(id);
  }
}

export async function roomRequest(method: string, segments: string[], body: unknown, token: string, after?: string[]) {
  if (method === 'POST' && segments.length === 0) return createRoom(body);
  const [id, action, revision] = segments;
  if (!id || id.length > 128) throw problem(404, 'Room route not found.');
  const hash = callerHash(token);
  if (method === 'GET' && segments.length === 1) return getRoom(id, hash);
  if (method === 'GET' && action === 'history') {
    if (segments.length === 2) return getHistory(id, hash, after);
    if (segments.length === 3 && revision !== undefined) return getHistoryPosition(id, hash, revision);
  }
  if (method === 'POST' && segments.length === 2) {
    if (action === 'join') return joinRoom(id, token, hash);
    if (action === 'move') return moveInRoom(id, body, hash);
    if (action === 'nickname') return setNickname(id, body, hash);
  }
  throw problem(404, 'Room route not found.');
}
