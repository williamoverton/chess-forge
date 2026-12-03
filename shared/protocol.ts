export interface VariantView {
  id: string;
  title: string;
  rules: string;
  counts: number[];
}

export type DraftView = Omit<VariantView, 'id'> & { revision: number; publishedId: string | null };

export type GenerationView = (
  | { status: 'running' }
  | { status: 'done'; variantId: string | null }
  | { status: 'failed'; error?: string | null }
) & { draft?: DraftView; runId: string | null; prompt?: string };

export type Cell = number;

export interface BoardView {
  width: number;
  height: number;
  pieces: { cell: Cell; seat: number; art: string; label: string }[];
  blocked?: Cell[];
  markers?: { cell: Cell; color: 'red' | 'amber' | 'blue' | 'green'; label: string }[];
  status?: string;
}

export interface Move {
  id: string;
  from: Cell;
  to: Cell;
  target?: Cell;
  label?: string;
}

export type LastMove = Pick<Move, 'from' | 'to'>;

export interface RoomSnapshot {
  id: string;
  title: string;
  rules: string;
  players: number;
  occupied: boolean[];
  /** Public names in seat order; absent in playtests. */
  nicknames?: (string | null)[];
  seat: number | null;
  phase: 'lobby' | 'playing' | 'finished';
  turn: number;
  revision: number;
  view: BoardView | null;
  /** Arrow endpoints when the last move can be shown to this viewer. */
  lastMove?: LastMove;
  moves: Move[];
  result: string | null;
}

export interface RoomHistoryEntry {
  revision: number;
  actor: number | null;
  result: string | null;
  /** Present only for the authenticated seat that made this move. */
  move?: Pick<Move, 'from' | 'to' | 'label'>;
}

export interface RoomHistory {
  entries: RoomHistoryEntry[];
}

export interface RoomHistoryPosition {
  view: BoardView;
  lastMove?: LastMove;
  turn: number;
  result: string | null;
}
