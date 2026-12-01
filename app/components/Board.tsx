'use client';

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { BoardView, Cell, LastMove, Move } from '../../shared/protocol';
import { api } from '../lib/browser';
import styles from './Board.module.css';

interface BoardProps {
  view: BoardView;
  moves?: readonly Move[];
  onMove?: (move: Move) => void;
  lastMove?: LastMove;
  label?: string;
  className?: string;
  disabled?: boolean;
  seatNames?: readonly (string | null)[];
  /** Reset move selection when this position changes, without discarding keyboard focus. */
  positionKey?: string | number;
  /** Reserve the board area during history requests without displaying the wrong position. */
  unavailable?: string;
}

type Selection = { source: Cell; destination?: Cell; target?: Cell };
type Drag = {
  pointer: number;
  cell: Cell;
  button: HTMLButtonElement;
  x: number;
  y: number;
  active: boolean;
  ghost?: HTMLElement;
  over?: HTMLButtonElement;
};

const noMoves: readonly Move[] = [];
let artRequest: Promise<Map<string, string>> | undefined;

function loadArtwork() {
  artRequest ??= api<Record<string, string>>('/api/art').then(entries => {
    const art = new Map<string, string>();
    for (const [id, value] of Object.entries(entries)) {
      if (typeof value !== 'string' || !value.startsWith('/art/')) continue;
      const url = new URL(value, window.location.origin);
      if (url.origin === window.location.origin && url.pathname.startsWith('/art/')) art.set(id, url.pathname);
    }
    return art;
  }).catch(error => {
    artRequest = undefined;
    throw error;
  });
  return artRequest;
}

function Piece({ piece, url }: { piece: BoardView['pieces'][number]; url?: string }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const first = piece.label.trim().codePointAt(0);
  return (
    <span className={styles.piece} aria-hidden="true" data-piece="" data-seat={piece.seat}>
      {url && failedUrl !== url ? (
        // Local SVGs are served from the art manifest and need no Next image optimization.
        <img src={url} alt="" draggable={false} onError={() => setFailedUrl(url)} />
      ) : (
        <span className={styles.fallback}>{first === undefined ? '•' : String.fromCodePoint(first).toLocaleUpperCase()}</span>
      )}
    </span>
  );
}

function LastMoveArrow({ view, move }: { view: BoardView; move: LastMove }) {
  const { width, height } = view;
  const { from, to } = move;
  if (from === to || from < 0 || to < 0 || from >= width * height || to >= width * height) return null;
  const x = from % width + 0.5;
  const y = Math.floor(from / width) + 0.5;
  const dx = to % width + 0.5 - x;
  const dy = Math.floor(to / width) + 0.5 - y;
  const tip = Math.hypot(dx, dy) - 0.48;
  const neck = tip - 0.25;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  return (
    <svg className={styles.arrow} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      <path d={`M0 -.07 H${neck} V-.18 L${tip} 0 L${neck} .18 V.07 H0 Z`}
        transform={`translate(${x} ${y}) rotate(${angle})`} />
    </svg>
  );
}

function stopDrag(active: Drag) {
  active.ghost?.remove();
  delete active.button.dataset.dragging;
  if (active.over) delete active.over.dataset.over;
  if (active.button.hasPointerCapture(active.pointer)) active.button.releasePointerCapture(active.pointer);
}

export function Board({ view, moves = noMoves, onMove, lastMove, label = 'Chessboard', className,
  disabled = false, seatNames, positionKey, unavailable }: BoardProps) {
  const [art, setArt] = useState<Map<string, string>>();
  const [keyboardCell, setKeyboardCell] = useState(0);
  const [selected, setSelected] = useState<{ position: BoardView | string | number; value: Selection }>();
  const grid = useRef<HTMLDivElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag>(null);
  const suppressClick = useRef(false);
  const position = positionKey ?? view;
  const playable = !!onMove && !disabled && !unavailable;
  const legal = playable ? moves : noMoves;
  const storedSelection = selected?.position === position ? selected.value : undefined;
  const sources = new Set(legal.map(move => move.from));
  const selection = storedSelection && sources.has(storedSelection.source) ? storedSelection : undefined;
  const sourceMoves = selection ? legal.filter(move => move.from === selection.source) : noMoves;
  const destMoves = selection?.destination !== undefined ? sourceMoves.filter(move => move.to === selection.destination) : noMoves;
  const targets = new Set<Cell>();
  for (const move of destMoves) if (move.target !== undefined) targets.add(move.target);
  const targetChosen = selection?.target !== undefined;
  const pendingTarget = targets.size > 0 && !targetChosen;
  const options = selection?.destination === undefined ? noMoves : targetChosen
    ? destMoves.filter(move => move.target === selection.target)
    : pendingTarget ? destMoves.filter(move => move.target === undefined) : destMoves;
  const destinations = selection?.destination === undefined ? new Set(sourceMoves.map(move => move.to)) : undefined;
  const { width, height } = view;
  const activeCell = Math.min(keyboardCell, width * height - 1);
  const pieces = new Map(view.pieces.map(piece => [piece.cell, piece]));
  const blocked = new Set(view.blocked);
  const markers = new Map(view.markers?.map(marker => [marker.cell, marker]));

  useEffect(() => {
    let active = true;
    void loadArtwork().then(entries => { if (active) setArt(entries); }, () => { /* Labels remain usable. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    const active = drag.current;
    drag.current = null;
    if (active) stopDrag(active);
  }, [position, playable]);

  useEffect(() => {
    if (!pendingTarget && options.length > 1) firstChoice.current?.focus({ preventScroll: true });
  }, [pendingTarget, options.length, selection?.destination, selection?.target]);

  function buttonAt(cell: Cell) {
    return grid.current?.querySelector<HTMLButtonElement>(`[data-cell="${cell}"]`);
  }

  function pointAt(event: PointerEvent) {
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('button[data-cell]');
    return hit && grid.current?.contains(hit) ? hit : undefined;
  }

  function choose(value: Selection) {
    setSelected({ position, value });
  }

  function clear(focus?: Cell) {
    const active = drag.current;
    drag.current = null;
    if (active) stopDrag(active);
    setSelected(undefined);
    if (focus !== undefined) buttonAt(focus)?.focus({ preventScroll: true });
  }

  function send(move: Move) {
    if (!onMove || !legal.includes(move)) return;
    clear(move.target ?? move.to);
    onMove(move);
  }

  function finish(value: Selection, matches: readonly Move[]) {
    if (matches.length === 1) send(matches[0]);
    else if (matches.length) choose(value);
  }

  function chooseDestination(source: Cell, destination: Cell) {
    const matches = legal.filter(move => move.from === source && move.to === destination);
    if (matches.some(move => move.target !== undefined)) {
      choose({ source, destination });
      buttonAt(destination)?.focus({ preventScroll: true });
    } else {
      finish({ source, destination }, matches);
    }
  }

  function activate(cell: Cell) {
    if (selection?.destination !== undefined) {
      if (pendingTarget) finish({ ...selection, target: cell }, destMoves.filter(move => move.target === cell));
      return;
    }
    if (selection && destinations?.has(cell)) chooseDestination(selection.source, cell);
    else if (cell === selection?.source) clear();
    else if (sources.has(cell)) choose({ source: cell });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, cell: Cell) {
    let next;
    switch (event.key) {
      case 'ArrowLeft': next = cell % width ? cell - 1 : cell; break;
      case 'ArrowRight': next = cell % width < width - 1 ? cell + 1 : cell; break;
      case 'ArrowUp': next = cell >= width ? cell - width : cell; break;
      case 'ArrowDown': next = cell + width < width * height ? cell + width : cell; break;
      default: return;
    }
    event.preventDefault();
    buttonAt(next)?.focus({ preventScroll: true });
  }

  function start(event: PointerEvent<HTMLButtonElement>, cell: Cell) {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    if (selection?.destination !== undefined || !sources.has(cell)) return;
    const button = event.currentTarget;
    drag.current = { pointer: event.pointerId, cell, button, x: event.clientX, y: event.clientY, active: false };
    button.setPointerCapture(event.pointerId);
  }

  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || event.pointerId !== active.pointer || !sources.has(active.cell)) return;
    if (!active.active) {
      if (Math.hypot(event.clientX - active.x, event.clientY - active.y) < 6) return;
      active.active = true;
      choose({ source: active.cell });
      const piece = active.button.querySelector<HTMLElement>('[data-piece]');
      if (piece) {
        const { width, height } = piece.getBoundingClientRect();
        const ghost = piece.cloneNode(true) as HTMLElement;
        ghost.classList.add(styles.ghost);
        ghost.style.width = `${width}px`;
        ghost.style.height = `${height}px`;
        document.body.append(ghost);
        active.ghost = ghost;
      }
      active.button.dataset.dragging = '';
    }
    if (active.ghost) active.ghost.style.transform = `translate(${event.clientX}px,${event.clientY}px) translate(-50%,-50%)`;
    const over = pointAt(event);
    const legalOver = over && legal.some(move => move.from === active.cell && move.to === Number(over.dataset.cell)) ? over : undefined;
    if (active.over !== legalOver) {
      if (active.over) delete active.over.dataset.over;
      if (legalOver) legalOver.dataset.over = '';
      active.over = legalOver;
    }
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || event.pointerId !== active.pointer) return;
    drag.current = null;
    stopDrag(active);
    if (!active.active) return;
    suppressClick.current = true;
    const drop = pointAt(event);
    if (drop) chooseDestination(active.cell, Number(drop.dataset.cell));
  }

  function cancel(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    drag.current = null;
    stopDrag(active);
    if (active.active) clear(active.cell);
  }

  const instruction = options.length && !pendingTarget ? 'Choose a move.'
    : pendingTarget ? 'Choose a highlighted target to finish the move.'
      : selection ? 'Choose a highlighted destination.'
        : legal.length ? 'Select a piece or drag it to a square.'
          : playable ? 'No legal moves.' : '';
  const frameStyle = { maxWidth: `calc(70svh * ${width / height} + 22px)` };

  if (unavailable) {
    return (
      <div className={className}>
        <div className={styles.frame} style={frameStyle}>
          <div className={styles.unavailable} style={{ aspectRatio: `${width} / ${height}` }}>
            <span className="sr-only" role="status">{unavailable}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={className} onKeyDown={event => {
      if (event.key === 'Escape' && selection) {
        event.preventDefault();
        clear(selection.source);
      }
    }}>
      <div className={styles.frame} style={frameStyle}>
        <div ref={grid} className={styles.grid} role="group" aria-label={`${label}, ${width} columns by ${height} rows`}
          aria-description={playable ? 'Use arrow keys to navigate, Enter to select a square, and Escape to cancel a move.'
            : 'Use arrow keys to explore the position.'}
          style={{ aspectRatio: `${width} / ${height}`, gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${height}, minmax(0, 1fr))` }}
          onPointerMove={movePointer} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={cancel}>
          {Array.from({ length: width * height }, (_, cell) => {
            const x = cell % width;
            const y = Math.floor(cell / width);
            const file = String.fromCharCode(97 + x);
            const rank = height - y;
            const piece = pieces.get(cell);
            const marker = markers.get(cell);
            const isBlocked = blocked.has(cell);
            const canDrag = selection?.destination === undefined && sources.has(cell);
            const isSource = selection?.source === cell;
            const isChosen = selection?.destination === cell;
            const isDestination = destinations?.has(cell);
            const isTarget = pendingTarget && targets.has(cell);
            const hint = isTarget ? 'legal target' : isDestination ? 'legal destination'
              : isChosen ? 'chosen destination' : isSource ? 'selected source' : canDrag ? 'can move' : '';
            const content = piece ? `${seatNames?.[piece.seat] ?? `Player ${piece.seat + 1}`} ${piece.label}`
              : isBlocked ? 'blocked' : 'empty';
            return (
              <button key={cell} type="button" className={styles.square} data-cell={cell} tabIndex={cell === activeCell ? 0 : -1}
                data-dark={(x + y) % 2 === 1 || undefined} data-blocked={isBlocked || undefined}
                data-source={canDrag || undefined} data-selected={isSource || isChosen || undefined}
                data-destination={isDestination || undefined} data-target={isTarget || undefined}
                data-last={(lastMove?.from === cell || lastMove?.to === cell) || undefined}
                aria-label={`${file}${rank}, ${content}${marker ? `, marker: ${marker.label}` : ''}${hint ? `, ${hint}` : ''}`}
                aria-disabled={(!canDrag && !isDestination && !isTarget && !isSource) || undefined}
                title={marker?.label}
                onFocus={() => setKeyboardCell(cell)} onKeyDown={event => navigate(event, cell)}
                onPointerDown={event => start(event, cell)} onClick={event => {
                  if (suppressClick.current && event.detail !== 0) {
                    suppressClick.current = false;
                    return;
                  }
                  activate(cell);
                }}>
                {piece && <Piece piece={piece} url={art?.get(piece.art)} />}
                {x === 0 && <span aria-hidden="true" className={styles.rank}>{rank}</span>}
                {y === height - 1 && <span aria-hidden="true" className={styles.file}>{file}</span>}
                {marker && <span aria-hidden="true" className={styles.marker} data-color={marker.color} />}
              </button>
            );
          })}
          {lastMove && <LastMoveArrow view={view} move={lastMove} />}
        </div>
      </div>
      {(instruction || view.status || selection) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm">
          <p className="text-muted" role="status">{[instruction, view.status].filter(Boolean).join(' ')}</p>
          {selection && <button type="button" className="button" onClick={() => clear(selection.source)}>Cancel move</button>}
          {!!options.length && (
            <div className="flex w-full flex-wrap gap-2" role="group" aria-label="Move options">
              {options.map((option, index) => <button key={option.id} type="button" className="button"
                ref={index === 0 ? firstChoice : undefined} onClick={() => send(option)}>
                {option.label || (pendingTarget && options.length === 1 ? 'Move without a target' : `Option ${index + 1}`)}
              </button>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
