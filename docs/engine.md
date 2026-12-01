# Authoring a Chess Forge game plug-in

Write one synchronous JavaScript script. No imports, exports, build step, or
host APIs. Assign this object at top level:

```js
globalThis.game = { createState, legalMoves, applyMove, view };
```

The server is authoritative: it runs `legalMoves` for the room's active seat,
matches the submitted move ID to that list, and passes the matched move object
to `applyMove`. The client displays the board and available moves but does not
implement rules. The plug-in owns movement, blocking, captures, special
effects, pass/skip-turn rules, and victory conditions.

Write `RULES.md` alongside `game.js` for the people playing. Start with the game's premise and objective, then explain the setup for each supported player count, the pieces and their movement, a turn (including any secondary choices), and how the game ends. Use headings and short lists. Keep implementation details out. For a revision, read both files first and update the rulebook to match the changed behavior before submitting the pair.

## Required functions

| Function | Parameters | Return |
|---|---|---|
| `createState({ players, seed })` | Supported player count (`2`–`4`); deterministic seed (integer or short string) | Initial JSON state; seat `0` starts |
| `legalMoves(state, seat)` | Current state and zero-based player seat | Array of move objects for that seat |
| `applyMove(state, move)` | Current state and a move from its legal list | `{ state, nextTurn, result? }`, where `nextTurn` is a valid zero-based seat and `result` is final display text |
| `view(state, seat)` | Current state and seat (`null` for a spectator) | Board view for that audience |

`nextTurn` may be the same seat (e.g. another jump in a capture chain). A
returned `result` ends the game; omit it on nonterminal moves. On an active
turn the selected seat must have at least one move: skip immobile/eliminated
seats or return a result when applying the move that ends play. Never rely on
the server to infer a loss or implement passes. When writing hidden information
games, do not reveal private data in the spectator view, status text, piece
labels, or move labels. `view` must also render final positions.

All persistent data belongs in `state`. The script is loaded into a fresh QuickJS
context for every call, so globals and GameKit registrations never survive a call.
Arguments are fresh JSON copies; `applyMove` may mutate a copy and return it.
State can be any plain JSON value: finite numbers, booleans, strings, `null`,
dense arrays, plain objects (including objects with no prototype), nested to at
most 64 levels. No `undefined`, functions, symbols, classes, getters, custom
serialization, or cycles. Omit optional fields rather than returning them as
`undefined` or `null`. Use stable ordering and IDs. For random setup, use
`GameKit.rng(seed)`; for random effects after setup, store enough information
in state to derive each draw deterministically.

## Cells, views, and moves

A cell is a number: `row * width + col`. Row and column start at `0`; rows
increase downward. Width and height are each `1`–`16`.

```js
// BoardView
const boardView = {
  width: 8,
  height: 8,
  pieces: [{ cell: 60, seat: 0, art: 'mce-chess/wK', label: 'White king' }],
  blocked: [0, 7],             // optional: non-playable cells
  markers: [{ cell: 52, color: 'red', label: 'Mine: blasts adjacent pieces' }],
  status: 'Capture the crown', // optional display text
};

// Two examples of Move
const step = { id: '60:52', from: 60, to: 52, label: 'King steps forward' };
const shove = { id: '17:18:19', from: 17, to: 18, target: 19, label: 'Shove' };
```

Every `pieces` entry must have a different in-bounds cell, a valid player
seat, a known case-sensitive art ID, and a readable label. No piece may be
on a blocked cell, and blocked cells must be unique. For art, use only
`set/key` IDs from the supplied catalogue (`GET /api/art` maps IDs to local
SVG URLs); never return a URL or markup. `seat`, not art color, establishes
ownership.

`markers` is optional. Return at most one marker per in-bounds cell. Choose
`red`, `amber`, `blue`, or `green` and describe the effect in its plain-text
`label`. Markers can share a cell with a piece. Unlike `blocked`, they do not
affect movement: for a mine, offer the landing in `legalMoves`, then resolve
the explosion in `applyMove`. Derive the markers from current state in `view`
so a spent mine disappears and hidden hazards aren't revealed to other seats.

Each move needs a stable unique ID within its legal list, a `from` cell and a
`to` cell. An optional `target` describes a secondary cell such as a removed
piece, a dropped piece, or the landing cell of a shoved piece. The origin,
destination, and target must fit the acting seat's view. Use distinct IDs
and meaningful labels to distinguish moves with identical origins and
destinations (for example alternative promotion choices). Do not add fields
to move objects; encode any extra choice in `id` instead. A legal list may
contain at most 4,096 moves and is also subject to the 256 KiB output limit.

IDs, labels, status, and results are nonempty plain text without control
characters. Limits are 96 characters for move IDs, 160 for move labels and
art IDs, 80 for piece labels, and 240 for board status and game results.

## Optional `GameKit` helpers

`GameKit` is available as a global. These helpers do not impose any rule or state
schema on your game. Movement helpers expect a position like
`{ width, height, blocked?, board }`, where `board[cell]` is `null` or a piece
with a zero-based `seat`. You can give pieces and state other fields as needed.

| Helper | Behavior |
|---|---|
| `index(pos, row, col)` | Cell index, or `-1` outside the board; does not check `blocked` |
| `row(pos, cell)`, `col(pos, cell)` | Coordinates of a valid cell |
| `offset(pos, from, dr, dc, options?)` | Translates from `from`, applying direction and wrapping options; returns `-1` for invalid, off-board or blocked cells |
| `leap(pos, from, offsets?, options?)` | Jumps to each offset once; intermediate cells do not matter |
| `ride(pos, from, offsets?, options?)` | Repeats each offset until the edge, a blocked cell, the origin, the range limit, or the first piece |
| `hop(pos, from, offsets?, options?)` | Walks a ray over a specified number of pieces and may land only on the next cell after the last screen |
| `move(from, to, { id?, target?, label? } = {})` | Builds a move with default ID `from:to`; supply distinct IDs when needed |
| `rng(seed)` | Returns a function that produces repeatable numbers in `[0, 1)` |

Offsets are arrays of `[dr, dc]`. The default set for movement is
`GameKit.directions.king`; other sets are `orthogonal`, `diagonal`, `knight`,
`forward` and `forwardDiagonal`. Using these helpers does not make a piece
royal or enforce check. Built-in movement returns distinct destination cells
for an occupied origin: empty destinations and enemy captures by default,
never a friendly piece. Options:

- `facing`: `'up'` (default), `'down'`, `'left'`, or `'right'`. Offsets are
  authored relative to `'up'` and rotated for that facing.
- `wrapX` / `wrapY`: wrap columns / rows, off by default. Rays stop when they
  return to their starting cell.
- `range`: maximum ray steps (ride or hop), capped at the number of cells.
- `screens`: number of pieces to pass before landing (hop, default `1`).
  Both friendly and enemy pieces count; blocked cells stop the ray.
- `moves: false` excludes empty destinations; `captures: false` excludes enemy
  destinations.

Define reusable custom patterns at top level:

```js
GameKit.register('long-step', (pos, from, options) =>
  GameKit.leap(pos, from, [[-2, 0]], options));
const cells = GameKit.destinations('long-step', position, cell, { facing: 'down' });
```

`register(name, fn)` rejects duplicate names. `destinations(name, pos, from,
options?)` invokes a pattern with those inputs and returns whatever the pattern
returns. It supports the built-in names `leap`, `ride`, and `hop` too; for those
use `options.directions` to override the default offsets. A custom pattern may
return full move objects, as in Shove.

## Sandbox and submission

Plug-in source is limited to 96 KiB of UTF-8. Each call runs in QuickJS/Wasm
with bounded memory, stack, execution, and 256 KiB of JSON output. There is
no Node or browser environment, filesystem, network, timers, module loader,
clock, `Math.random`, or async plug-in API. Keep legal move generation finite
and avoid exhaustive search. Throw concise `Error` messages for unsupported
player counts or invalid input.

Submit the script with the list of player counts it supports. For each of
those counts, validation builds the initial state twice with the same seed,
checks spectator and player views, and deterministically plays up to 12
moves while checking turn flow and output shape. This samples one line of
play, not every possible move. Exercise your own terminal states and special
rules too.

## Complete reference scripts

- [`examples/courtyard.js`](../examples/courtyard.js): two-player mini chess
  with rider and leaper movement and capture-the-crown rules.
- [`examples/crossroads.js`](../examples/crossroads.js): two to four players,
  board holes, facing, and elimination.
- [`examples/shove.js`](../examples/shove.js): two players, a custom pattern,
  and moves with a secondary target cell.
