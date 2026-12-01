// Shove — two teams of three stones on a 5×5 board.
// A stone steps orthogonally into an empty cell, or shoves one enemy stone.
// Shove off the board to remove a stone; eliminate or immobilize the other team.
(() => {
  const { directions, destinations, index, col, row, move, offset, register } = GameKit;

  // Register at load time: the registry is new on every plug-in call.
  // GameKit does not constrain a custom pattern's return type. This one returns
  // fully decorated moves rather than bare destination cells.
  register('shove', (state, from) => {
    const output = [];
    const mover = state.board[from];
    for (const [dr, dc] of directions.orthogonal) {
      const to = offset(state, from, dr, dc);
      if (to < 0) continue;
      const victim = state.board[to];
      if (!victim) {
        output.push(move(from, to));
      } else if (victim.seat !== mover.seat) {
        const target = offset(state, to, dr, dc);
        if (target < 0) output.push(move(from, to, { label: 'Shove off board' }));
        else if (!state.board[target]) output.push(move(from, to, { target, label: 'Shove' }));
      }
    }
    return output;
  });

  function createState({ players }) {
    if (players !== 2) throw new Error('Shove needs two players');
    const state = { width: 5, height: 5, board: Array(25).fill(null), ply: 0 };
    for (let c = 1; c < 4; c++) {
      state.board[index(state, 1, c)] = { seat: 1 };
      state.board[index(state, 3, c)] = { seat: 0 };
    }
    return state;
  }

  function legalMoves(state, seat) {
    const output = [];
    for (const [from, piece] of state.board.entries()) {
      if (piece?.seat === seat) output.push(...destinations('shove', state, from));
    }
    return output;
  }

  function applyMove(state, { from, to, target }) {
    const mover = state.board[from];
    const victim = state.board[to];
    state.board[from] = null;
    state.board[to] = mover;
    if (victim && target !== undefined) state.board[target] = victim;
    state.ply++;
    const nextTurn = 1 - mover.seat;
    if (!legalMoves(state, nextTurn).length) return { state, nextTurn, result: `Player ${mover.seat + 1} wins` };
    if (state.ply >= 100) return { state, nextTurn, result: 'Draw by move limit' };
    return { state, nextTurn };
  }

  function view(state) {
    const { width, height, board, ply } = state;
    const pieces = [];
    for (const [cell, piece] of board.entries()) {
      if (piece) pieces.push({
        cell, seat: piece.seat,
        art: `playstrategy-go-classic/${piece.seat === 0 ? 'wS' : 'bS'}`,
        label: `Stone (${row(state, cell) + 1}, ${col(state, cell) + 1})`,
      });
    }
    return { width, height, pieces, status: `${ply} moves` };
  }

  globalThis.game = { createState, legalMoves, applyMove, view };
})();
