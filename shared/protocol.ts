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
) & { draft?: DraftView; runId: string | null };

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

export interface RoomSnapshot {
  id: string;
  title: string;
  rules: string;
  players: number;
  occupied: boolean[];
  seat: number | null;
  phase: 'lobby' | 'playing' | 'finished';
  turn: number;
  revision: number;
  view: BoardView | null;
  moves: Move[];
  result: string | null;
}
