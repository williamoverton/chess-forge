// Evaluated inside the guest, never in the Node runtime.
export const gameKitSource = String.raw`
(() => {
  'use strict';
  const freeze = Object.freeze;
  const directions = Object.fromEntries(Object.entries({
    orthogonal: [[-1, 0], [1, 0], [0, -1], [0, 1]],
    diagonal: [[-1, -1], [-1, 1], [1, -1], [1, 1]],
    king: [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]],
    knight: [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]],
    forward: [[-1, 0]],
    forwardDiagonal: [[-1, -1], [-1, 1]],
  }).map(([name, pairs]) => [name, freeze(pairs.map(freeze))]));
  const patterns = new Map();
  const inside = (board, cell) => Number.isInteger(cell) && cell >= 0 && cell < board.width * board.height;
  const index = (board, row, col) =>
    Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < board.height && col >= 0 && col < board.width
      ? row * board.width + col : -1;
  const row = (board, cell) => Math.floor(cell / board.width);
  const col = (board, cell) => cell % board.width;
  const mod = (n, size) => ((n % size) + size) % size;

  function offset(board, from, dr, dc, { facing = 'up', wrapX = false, wrapY = false } = {}) {
    if (!inside(board, from)) return -1;
    switch (facing) {
      case 'up': break;
      case 'down': [dr, dc] = [-dr, -dc]; break;
      case 'left': [dr, dc] = [-dc, dr]; break;
      case 'right': [dr, dc] = [dc, -dr]; break;
      default: throw new Error('Unknown GameKit facing');
    }
    let r = row(board, from) + dr;
    let c = col(board, from) + dc;
    if (wrapY) r = mod(r, board.height);
    if (wrapX) c = mod(c, board.width);
    const cell = index(board, r, c);
    return board.blocked?.includes(cell) ? -1 : cell;
  }

  function movement(kind, board, from, offsets = directions.king, options = {}) {
    if (!inside(board, from) || board.blocked?.includes(from) || board.board[from] == null) return [];
    const seat = board.board[from].seat;
    const output = new Set();
    const limit = kind === 'leap' ? 1 : Math.min(options.range ?? Infinity, board.width * board.height);
    for (const [dr, dc] of offsets) {
      let at = from;
      let screens = kind === 'hop' ? options.screens ?? 1 : 0;
      for (let step = 0; step < limit; step++) {
        at = offset(board, at, dr, dc, options);
        if (at < 0 || at === from) break;
        const piece = board.board[at];
        if (screens > 0) {
          if (piece != null) screens--;
          continue;
        }
        if (piece == null ? options.moves !== false : options.captures !== false && piece.seat !== seat) output.add(at);
        if (piece != null || kind === 'hop') break;
      }
    }
    return [...output];
  }

  const leap = (...args) => movement('leap', ...args);
  const ride = (...args) => movement('ride', ...args);
  const hop = (...args) => movement('hop', ...args);
  for (const [name, fn] of [['leap', leap], ['ride', ride], ['hop', hop]]) {
    patterns.set(name, (board, from, options) => fn(board, from, options.directions, options));
  }

  function register(name, fn) {
    if (typeof name !== 'string' || name.length === 0 || patterns.has(name) || typeof fn !== 'function') {
      throw new Error('GameKit.register needs a new nonempty pattern name and a function');
    }
    patterns.set(name, fn);
  }

  function destinations(name, board, from, options = {}) {
    const pattern = patterns.get(name);
    if (!pattern) throw new Error('Unknown GameKit movement pattern: ' + name);
    return pattern(board, from, options);
  }

  function move(from, to, { id = from + ':' + to, target, label } = {}) {
    const result = { id, from, to };
    if (target !== undefined) result.target = target;
    if (label !== undefined) result.label = label;
    return result;
  }

  function rng(seed) {
    const text = String(seed);
    let state = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 0x01000193);
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let x = Math.imul(state ^ (state >>> 15), state | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  Object.defineProperty(globalThis, 'GameKit', {
    value: freeze({ directions: freeze(directions), index, row, col, offset, leap, ride, hop, register, destinations, move, rng }),
  });
})();
`;
