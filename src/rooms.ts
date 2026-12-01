import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { db } from './db.ts';
import { runPlugin } from './engine/runtime.ts';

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
    PRIMARY KEY (room_id, seat),
    UNIQUE (room_id, token_hash)
  );
`);

const variantById = db.prepare('SELECT counts, source FROM variants WHERE id = ?');
const insertRoom = db.prepare('INSERT INTO rooms (id, variant_id, players, state) VALUES (?, ?, ?, ?)');
const insertSeat = db.prepare('INSERT INTO room_seats (room_id, seat, token_hash) VALUES (?, ?, ?)');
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
type BoardView = {
  width: number;
  height: number;
  pieces: { cell: number; seat: number; art: string; label: string }[];
  blocked?: number[];
  status?: string;
};
type Move = { id: string; from: number; to: number; target?: number; label?: string };
type Projection = { view: BoardView; moves: Move[] };
type Version = {
  revision: number;
  state: unknown;
  source: string;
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

function readVersion(room: Room) {
  const cached = versions.get(room.id);
  if (cached?.revision === room.revision) return cacheVersion(room.id, cached);
  const row = versionById.get(room.id, room.revision) as { state: string; source: string } | undefined;
  if (!row) return undefined;
  return cacheVersion(room.id, {
    revision: room.revision, state: JSON.parse(row.state), source: row.source, projections: new Map(),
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

function projection(room: Room, version: Version): Promise<Projection> {
  const { seat } = room;
  const cached = version.projections.get(seat);
  if (cached) return cached;
  const pending = (async () => {
    const view: BoardView = await plugin(version.source, 'view', [version.state, seat]);
    if (view.pieces.some(piece => piece.seat >= room.players)) {
      throw problem(422, 'This game returned a piece with an invalid seat.');
    }
    let moves: Move[] = [];
    if (seat !== null && seat === room.turn && room.result === null) {
      moves = await plugin(version.source, 'legalMoves', [version.state, seat]);
      const area = view.width * view.height;
      if (moves.some(({ from, to, target }) => from >= area || to >= area || (target !== undefined && target >= area))) {
        throw problem(422, 'This game returned a move outside the board.');
      }
    }
    return { view, moves };
  })().catch(error => {
    version.projections.delete(seat);
    throw error;
  });
  version.projections.set(seat, pending);
  return pending;
}

function snapshot(room: Room, projected: Projection | null) {
  const { id, title, rules, players, seat, turn, revision, result, occupied_mask } = room;
  return {
    id, title, rules, players,
    occupied: Array.from({ length: players }, (_, index) => Boolean(occupied_mask & (1 << index))),
    seat, phase: phase(room), turn, revision, view: projected?.view ?? null, moves: projected?.moves ?? [], result,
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
    return { token: credential };
  });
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
    const applied: { state: unknown; nextTurn: number; result?: string } = await plugin(version.source, 'applyMove', [version.state, move]);
    if (!Number.isInteger(applied.nextTurn) || applied.nextTurn < 0 || applied.nextTurn >= room.players) {
      throw problem(422, 'This game returned an invalid turn.');
    }
    const next: Room = {
      ...room, turn: applied.nextTurn, result: applied.result ?? null, revision: revision + 1,
    };
    const nextVersion: Version = {
      revision: next.revision, state: applied.state, source: version.source, projections: new Map(),
    };
    // Prepare the response before committing so a plugin view error cannot turn a
    // committed move into a reported failure. The write still checks the exact revision.
    const projected = await projection(next, nextVersion);
    const { changes } = applyVersion.run(JSON.stringify(nextVersion.state), next.turn, next.result, id, revision);
    if (changes !== 1) throw staleMove();
    cacheVersion(id, nextVersion);
    return snapshot(next, projected);
  } finally {
    if (applying.get(id) === revision) applying.delete(id);
  }
}

export async function roomRequest(method: string, segments: string[], body: unknown, token: string) {
  if (method === 'POST' && segments.length === 0) return createRoom(body);
  const [id, action] = segments;
  if (!id || id.length > 128) throw problem(404, 'Room route not found.');
  const hash = callerHash(token);
  if (method === 'GET' && segments.length === 1) return getRoom(id, hash);
  if (method === 'POST' && segments.length === 2) {
    if (action === 'join') return joinRoom(id, token, hash);
    if (action === 'move') return moveInRoom(id, body, hash);
  }
  throw problem(404, 'Room route not found.');
}
