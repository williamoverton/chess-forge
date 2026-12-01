import { parentPort, workerData } from 'node:worker_threads';
import { DefaultIntrinsics, getQuickJS } from 'quickjs-emscripten';
import type { QuickJSContext, QuickJSHandle, QuickJSWASMModule } from 'quickjs-emscripten';
import type { BoardView as View, Move } from '../../shared/protocol.ts';
import { art } from '../art.ts';
import { gameKitSource } from './game-kit.ts';
import { MAX_DIMENSION, MAX_OUTPUT_BYTES, MAX_SEATS } from './runtime.ts';
import type { PluginJob, PluginMethod, PluginReply } from './runtime.ts';

// Capture serialization primitives before running the guest. Only checked JSON
// crosses the boundary; never dump a guest object, call its toJSON, or coerce it.
const bootstrap = gameKitSource + String.raw`
(() => {
  'use strict';
  const root = globalThis;
  for (const name of ['Intl', 'Temporal', 'performance', 'Atomics', 'SharedArrayBuffer', 'WeakRef', 'FinalizationRegistry']) {
    Reflect.deleteProperty(root, name);
  }
  Reflect.deleteProperty(Math, 'random');
  const { getOwnPropertyDescriptor: descriptor, getPrototypeOf, hasOwn } = Object;
  const objectPrototype = Object.prototype;
  const arrayPrototype = Array.prototype;
  const { parse, stringify } = JSON;
  const { isArray } = Array;
  const { isFinite } = Number;
  const { apply, ownKeys } = Reflect;
  const { Error: GuestError } = root;
  const FunctionPrototype = Function.prototype;
  const slice = FunctionPrototype.call.bind(String.prototype.slice);
  // QuickJS needs its Eval intrinsic even for host evalCode(). Remove the
  // guest's compiler entry points before running any plug-in source.
  // Promise:false also omits the async and async-generator constructor prototypes.
  if (!Reflect.deleteProperty(root, 'eval') ||
      !Reflect.deleteProperty(root, 'Function') ||
      !Reflect.deleteProperty(FunctionPrototype, 'constructor') ||
      !Reflect.deleteProperty(getPrototypeOf(function* () {}), 'constructor')) {
    throw new GuestError('Could not disable dynamic code compilation');
  }
  const maxOutput = ${MAX_OUTPUT_BYTES};

  function data(obj, key, enumerable = true) {
    const prop = descriptor(obj, key);
    if (!prop || !hasOwn(prop, 'value') || (enumerable && !prop.enumerable)) {
      throw new GuestError('Expected an own data property: ' + key);
    }
    return prop.value;
  }

  function encode(result) {
    let output = '';
    function append(text) {
      if (output.length + text.length > maxOutput) throw new GuestError('Output exceeds 256 KiB');
      output += text;
    }
    function visit(value, depth) {
      if (depth > 64) throw new GuestError('Output exceeds 64 levels or contains a cycle');
      if (value === null || typeof value === 'boolean' || (typeof value === 'number' && isFinite(value))) {
        append(stringify(value));
      } else if (typeof value === 'string') {
        if (value.length > maxOutput - output.length) throw new GuestError('Output exceeds 256 KiB');
        append(stringify(value));
      } else if (typeof value === 'object') {
        const proto = getPrototypeOf(value);
        if (isArray(value) && proto === arrayPrototype) {
          const length = data(value, 'length', false);
          if (length > maxOutput || ownKeys(value).length !== length + 1) {
            throw new GuestError('Expected a dense JSON array without extra properties');
          }
          append('[');
          for (let i = 0; i < length; i++) {
            if (i) append(',');
            visit(data(value, i), depth + 1);
          }
          append(']');
        } else if (!isArray(value) && (proto === objectPrototype || proto === null)) {
          const keys = ownKeys(value);
          append('{');
          for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            if (typeof key !== 'string') throw new GuestError('JSON object keys must be strings');
            if (i) append(',');
            visit(key, depth + 1);
            append(':');
            visit(data(value, key), depth + 1);
          }
          append('}');
        } else {
          throw new GuestError('Expected a plain JSON object or array');
        }
      } else {
        throw new GuestError('Expected a JSON value, not ' + typeof value);
      }
    }
    visit(result, 0);
    return output;
  }

  return {
    run(method, argsJson) {
      const game = data(root, 'game', false);
      if (!game || typeof game !== 'object') throw new GuestError('Assign the plug-in object to globalThis.game');
      const createState = data(game, 'createState', false);
      const legalMoves = data(game, 'legalMoves', false);
      const applyMove = data(game, 'applyMove', false);
      const view = data(game, 'view', false);
      if (typeof createState !== 'function' || typeof legalMoves !== 'function' ||
          typeof applyMove !== 'function' || typeof view !== 'function') {
        throw new GuestError('game must define createState, legalMoves, applyMove and view functions');
      }
      const fn = method === 'createState' ? createState : method === 'legalMoves' ? legalMoves :
        method === 'applyMove' ? applyMove : view;
      return encode(apply(fn, game, parse(argsJson)));
    },
    describe(error) {
      if (typeof error === 'string') return slice(error, 0, 240);
      if (error === null || typeof error !== 'object') return '';
      const message = descriptor(error, 'message');
      return message && hasOwn(message, 'value') && typeof message.value === 'string' ? slice(message.value, 0, 240) : '';
    },
  };
})();
`;

const MAX_CELLS = MAX_DIMENSION * MAX_DIMENSION;
const MAX_MOVES = 4096;
const intrinsics = { ...DefaultIntrinsics, Date: false, Proxy: false, Promise: false };

type Data = Record<string, unknown>;
type Applied = { state: unknown; nextTurn: number; result?: string };
const MOVE_FIELDS = ['id', 'from', 'to', 'target', 'label'];
const VIEW_FIELDS = ['width', 'height', 'pieces', 'blocked', 'markers', 'status'];
const PIECE_FIELDS = ['cell', 'seat', 'art', 'label'];
const MARKER_FIELDS = ['cell', 'color', 'label'];
const APPLIED_FIELDS = ['state', 'nextTurn', 'result'];
const SETUP_FIELDS = ['players', 'seed'];

function record(value: unknown, fields: string[]): Data {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || Object.keys(value).some(key => !fields.includes(key))) {
    throw new Error(`Expected an object with fields: ${fields.join(' ')}`);
  }
  return value as Data;
}

function integer(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${field} must be an integer from ${min} to ${max}`);
  }
  return value;
}

function text(value: unknown, max: number, field: string): string {
  if (typeof value !== 'string' || value.length > max || !value.trim() || /[\x00-\x1f\x7f]/u.test(value)) {
    throw new Error(`${field} must be nonempty text of at most ${max} characters without control characters`);
  }
  return value;
}

function checkMove(value: unknown): Move {
  const move = record(value, MOVE_FIELDS);
  text(move.id, 96, 'Move id');
  integer(move.from, 0, MAX_CELLS - 1, 'Move from');
  integer(move.to, 0, MAX_CELLS - 1, 'Move to');
  if (move.target !== undefined) integer(move.target, 0, MAX_CELLS - 1, 'Move target');
  if (move.label !== undefined) text(move.label, 160, 'Move label');
  return value as Move;
}

function checkView(value: unknown): View {
  const board = record(value, VIEW_FIELDS);
  const width = integer(board.width, 1, MAX_DIMENSION, 'Board width');
  const height = integer(board.height, 1, MAX_DIMENSION, 'Board height');
  const count = width * height;
  if (!Array.isArray(board.pieces) || board.pieces.length > count) throw new Error('Invalid board pieces array');
  const used = new Set<number>();
  if (board.blocked !== undefined) {
    if (!Array.isArray(board.blocked) || board.blocked.length > count) throw new Error('Invalid board blocked array');
    for (const value of board.blocked) {
      const cell = integer(value, 0, count - 1, 'Blocked cell');
      if (used.has(cell)) throw new Error('Duplicate blocked cell');
      used.add(cell);
    }
  }
  for (const value of board.pieces) {
    const piece = record(value, PIECE_FIELDS);
    const cell = integer(piece.cell, 0, count - 1, 'Piece cell');
    if (used.has(cell)) throw new Error('Pieces cannot overlap each other or blocked cells');
    used.add(cell);
    integer(piece.seat, 0, MAX_SEATS - 1, 'Piece seat');
    const id = text(piece.art, 160, 'Piece art');
    if (!Object.hasOwn(art, id)) throw new Error(`Unknown art ID: ${id}`);
    text(piece.label, 80, 'Piece label');
  }
  if (board.markers !== undefined) {
    if (!Array.isArray(board.markers) || board.markers.length > count) throw new Error('Invalid board markers array');
    const marked = new Set<number>();
    for (const value of board.markers) {
      const marker = record(value, MARKER_FIELDS);
      const cell = integer(marker.cell, 0, count - 1, 'Marker cell');
      if (marked.has(cell)) throw new Error('Duplicate marker cell');
      marked.add(cell);
      const { color } = marker;
      if (color !== 'red' && color !== 'amber' && color !== 'blue' && color !== 'green') {
        throw new Error('Marker color must be red, amber, blue, or green');
      }
      text(marker.label, 80, 'Marker label');
    }
  }
  if (board.status !== undefined) text(board.status, 240, 'Board status');
  return value as View;
}

function checkReply(method: PluginMethod, value: unknown): unknown {
  switch (method) {
    case 'createState': return value;
    case 'view': return checkView(value);
    case 'legalMoves': {
      if (!Array.isArray(value) || value.length > MAX_MOVES) throw new Error(`Expected an array of up to ${MAX_MOVES} moves`);
      const ids = new Set<string>();
      for (const entry of value) {
        const { id } = checkMove(entry);
        if (ids.has(id)) throw new Error(`Duplicate move ID: ${id}`);
        ids.add(id);
      }
      return value;
    }
    case 'applyMove': {
      const applied = record(value, APPLIED_FIELDS);
      if (!Object.hasOwn(applied, 'state')) throw new Error('applyMove must return a state');
      integer(applied.nextTurn, 0, MAX_SEATS - 1, 'Next turn');
      if (applied.result !== undefined) text(applied.result, 240, 'Game result');
      return applied;
    }
  }
}

function checkArgs(method: PluginMethod, args: unknown[]) {
  switch (method) {
    case 'createState': {
      const { players, seed } = record(args[0], SETUP_FIELDS);
      integer(players, 2, MAX_SEATS, 'Player count');
      if (!(typeof seed === 'number' && Number.isSafeInteger(seed)) && !(typeof seed === 'string' && seed.length <= 160)) {
        throw new Error('Seed must be an integer or a short string');
      }
      break;
    }
    case 'view':
      if (args[1] === null) break;
      integer(args[1], 0, MAX_SEATS - 1, 'Seat');
      break;
    case 'legalMoves':
      integer(args[1], 0, MAX_SEATS - 1, 'Seat');
      break;
    case 'applyMove':
      checkMove(args[1]);
      break;
  }
}

function guestError(vm: QuickJSContext, describe: QuickJSHandle, error: QuickJSHandle, message: string): Error {
  const info = vm.callFunction(describe, vm.undefined, error);
  if (info.error) {
    info.error.dispose();
    return new Error(message);
  }
  const detail = vm.getString(info.value).replace(/[\x00-\x1f\x7f]/gu, ' ').trim();
  info.value.dispose();
  return new Error(detail ? `${message}: ${detail}` : message);
}

function evaluate(wasm: QuickJSWASMModule, source: string, method: PluginMethod, argsJson: string): unknown {
  checkArgs(method, JSON.parse(argsJson) as unknown[]);
  const runtime = wasm.newRuntime();
  try {
    runtime.setMemoryLimit(16 * 1024 * 1024);
    runtime.setMaxStackSize(512 * 1024);
    let ticks = 0;
    runtime.setInterruptHandler(() => ++ticks > 256);
    const vm = runtime.newContext({ intrinsics });
    try {
      const setup = vm.evalCode(bootstrap, 'sandbox.js', { type: 'global' });
      if (setup.error) {
        setup.error.dispose();
        throw new Error('Could not initialize the plug-in sandbox');
      }
      using bridge = setup.value;
      using run = vm.getProp(bridge, 'run');
      using describe = vm.getProp(bridge, 'describe');
      const loaded = vm.evalCode(`"use strict";\n${source}`, 'plugin.js', { type: 'global' });
      if (loaded.error) {
        using error = loaded.error;
        if (ticks > 256) throw new Error('Plug-in initialization exceeded its instruction limit');
        throw guestError(vm, describe, error, 'Could not load plug-in');
      }
      loaded.value.dispose();
      using operation = vm.newString(method);
      using input = vm.newString(argsJson);
      const result = vm.callFunction(run, vm.undefined, operation, input);
      if (result.error) {
        using error = result.error;
        if (ticks > 256) throw new Error(`${method} exceeded its instruction limit`);
        throw guestError(vm, describe, error, `${method} failed`);
      }
      using output = result.value;
      const json = vm.getString(output);
      if (Buffer.byteLength(json) > MAX_OUTPUT_BYTES) throw new Error('Plug-in output exceeds 256 KiB');
      return checkReply(method, JSON.parse(json) as unknown);
    } finally {
      vm.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

function validate(wasm: QuickJSWASMModule, source: string, counts: number[]) {
  function call(method: PluginMethod, ...args: unknown[]) {
    return evaluate(wasm, source, method, JSON.stringify(args));
  }

  for (const players of counts) {
    function viewFor(state: unknown, seat: number | null): View {
      const view = call('view', state, seat) as View;
      if (view.pieces.some(piece => piece.seat >= players)) throw new Error('Board uses a nonexistent seat');
      return view;
    }

    function movesFor(state: unknown, turn: number, view: View): Move[] {
      const moves = call('legalMoves', state, turn) as Move[];
      const cells = view.width * view.height;
      for (const { id, from, to, target } of moves) {
        if (from >= cells || to >= cells || (target !== undefined && target >= cells)) {
          throw new Error(`Move ${id} is outside the board`);
        }
      }
      return moves;
    }

    try {
      let state = call('createState', { players, seed: 1 });
      if (JSON.stringify(state) !== JSON.stringify(call('createState', { players, seed: 1 }))) {
        throw new Error('createState returned different states for the same seed');
      }
      let turn = 0;
      for (let ply = 0; ply <= 12; ply++) {
        viewFor(state, null);
        const views = Array.from({ length: players }, (_, seat) => viewFor(state, seat));
        if (ply === 12) break;
        const moves = movesFor(state, turn, views[turn]);
        if (moves.length === 0) throw new Error(`Seat ${turn} has no moves on its turn; return a result when play ends`);
        const next = call('applyMove', state, moves[(ply * 11) % moves.length]) as Applied;
        if (next.nextTurn >= players) throw new Error('Next turn refers to a nonexistent seat');
        state = next.state;
        turn = next.nextTurn;
        if (next.result !== undefined) {
          viewFor(state, null);
          for (let seat = 0; seat < players; seat++) viewFor(state, seat);
          break;
        }
      }
    } catch (error) {
      throw new Error(`${players} players: ${error instanceof Error ? error.message : 'Validation failed'}`);
    }
  }
}

const job = workerData as PluginJob;
const reply: PluginReply = await (async () => {
  try {
    const wasm = await getQuickJS();
    if ('method' in job) return { ok: true, value: evaluate(wasm, job.source, job.method, job.argsJson) };
    validate(wasm, job.source, job.counts);
    return { ok: true, value: undefined };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 400) : 'Plug-in evaluation failed' };
  }
})();
parentPort!.postMessage(reply);
