// Crossroads — a 2–4-player capture-the-crown game on a plus-shaped board.
// A captured king eliminates its army. Skip immobile seats; a full pass is a draw.
(() => {
  const { directions, index, leap, offset, ride, move } = GameKit;
  const colours = ['w', 'b', 'w', 'b'];
  const facings = ['up', 'down', 'right', 'left'];
  const centre = [[7, 4], [1, 4], [4, 1], [4, 7]];
  const names = { K: 'King', R: 'Rook', P: 'Scout' };

  function createState({ players }) {
    if (![2, 3, 4].includes(players)) throw new Error('Crossroads needs two, three or four players');
    const state = { width: 9, height: 9, board: Array(81).fill(null), blocked: [], players, ply: 0 };
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if ((r < 3 || r > 5) && (c < 3 || c > 5)) state.blocked.push(index(state, r, c));
      }
    }
    for (let seat = 0; seat < players; seat++) {
      const from = index(state, ...centre[seat]);
      const opts = { facing: facings[seat] };
      state.board[from] = { seat, kind: 'K' };
      state.board[offset(state, from, 0, -1, opts)] = { seat, kind: 'R' };
      state.board[offset(state, from, -1, 0, opts)] = { seat, kind: 'P' };
    }
    return state;
  }

  function legalMoves(state, seat) {
    const output = [];
    for (const [from, piece] of state.board.entries()) {
      if (piece?.seat !== seat) continue;
      const targets = piece.kind === 'R' ? ride(state, from, directions.orthogonal)
        : piece.kind === 'K' ? leap(state, from, directions.king)
        : leap(state, from, [[-1, 0], [-1, -1], [-1, 1]], { facing: facings[seat] });
      for (const to of targets) output.push(move(from, to));
    }
    return output;
  }

  function applyMove(state, { from, to }) {
    const captured = state.board[to];
    const mover = state.board[from];
    state.board[to] = mover;
    state.board[from] = null;
    state.ply++;
    if (captured?.kind === 'K') {
      for (const [cell, piece] of state.board.entries()) {
        if (piece?.seat === captured.seat) state.board[cell] = null;
      }
    }
    const survivors = state.board.filter(piece => piece?.kind === 'K');
    if (survivors.length === 1) return { state, nextTurn: mover.seat, result: `Player ${mover.seat + 1} wins` };
    if (state.ply >= 180) return { state, nextTurn: mover.seat, result: 'Draw by move limit' };
    for (let step = 1; step <= state.players; step++) {
      const nextTurn = (mover.seat + step) % state.players;
      if (legalMoves(state, nextTurn).length) return { state, nextTurn };
    }
    return { state, nextTurn: mover.seat, result: 'Draw: no player has a move' };
  }

  function view({ width, height, blocked, board, ply }) {
    const pieces = [];
    for (const [cell, piece] of board.entries()) {
      if (!piece) continue;
      const { seat, kind } = piece;
      // Artwork can repeat between seats. Ownership comes from seat, not art.
      pieces.push({ cell, seat, art: `mce-chess/${colours[seat]}${kind}`, label: `${names[kind]} (player ${seat + 1})` });
    }
    return { width, height, blocked, pieces, status: `${ply} moves` };
  }

  globalThis.game = { createState, legalMoves, applyMove, view };
})();
