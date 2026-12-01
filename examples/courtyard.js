// Courtyard — two-player capture-the-crown chess on a 6×6 board.
// Orthogonal rooks, diagonal bishops, knights, and kings; no check or castling.
// Capture the opposing king or leave the opposing side without a move to win.
(() => {
  const { directions, leap, ride, move } = GameKit;
  const names = { K: 'King', R: 'Rook', B: 'Bishop', N: 'Knight' };

  function createState({ players }) {
    if (players !== 2) throw new Error('Courtyard needs two players');
    const board = Array(36).fill(null);
    for (const [seat, start, pieces] of [[1, 0, 'RNBKNR'], [0, 30, 'RNKBNR']]) {
      for (let col = 0; col < pieces.length; col++) board[start + col] = { seat, kind: pieces[col] };
    }
    return { width: 6, height: 6, board, ply: 0 };
  }

  function legalMoves(state, seat) {
    const output = [];
    for (let from = 0; from < state.board.length; from++) {
      const piece = state.board[from];
      if (piece?.seat !== seat) continue;
      const targets = piece.kind === 'R' ? ride(state, from, directions.orthogonal)
        : piece.kind === 'B' ? ride(state, from, directions.diagonal)
        : leap(state, from, piece.kind === 'N' ? directions.knight : directions.king);
      for (const to of targets) output.push(move(from, to));
    }
    return output;
  }

  function applyMove(state, { from, to }) {
    // Inputs are fresh JSON copies; returning the updated copy is sufficient.
    const piece = state.board[from];
    const captured = state.board[to];
    state.board[to] = piece;
    state.board[from] = null;
    state.ply++;
    const nextTurn = 1 - piece.seat;
    if (captured?.kind === 'K' || !legalMoves(state, nextTurn).length) {
      return { state, nextTurn, result: `Player ${piece.seat + 1} wins` };
    }
    if (state.ply >= 120) return { state, nextTurn, result: 'Draw by move limit' };
    return { state, nextTurn };
  }

  function view({ width, height, board, ply }, seat) {
    const pieces = [];
    for (const [cell, piece] of board.entries()) {
      if (piece) pieces.push({ cell, seat: piece.seat, art: `mce-chess/${piece.seat === 0 ? 'w' : 'b'}${piece.kind}`, label: names[piece.kind] });
    }
    return { width, height, pieces, status: `${seat === null ? 'Spectator' : `Player ${seat + 1}`} · ${ply} moves` };
  }

  globalThis.game = { createState, legalMoves, applyMove, view };
})();
