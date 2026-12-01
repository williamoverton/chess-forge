import type { BoardView, Cell, GenerationView, Move, RoomSnapshot, VariantView } from '../shared/protocol.ts';

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const home = el('home');
const roomPanel = el('room');
const variants = el<HTMLUListElement>('variants');
const reloadGallery = el<HTMLButtonElement>('reload-gallery');
const generationForm = el<HTMLFormElement>('generation-form');
const generationFields = el<HTMLFieldSetElement>('generation-fields');
const joinButton = el<HTMLButtonElement>('join-room');
const shareButton = el<HTMLButtonElement>('share-room');
const board = el('board');
const boardStage = el('board-stage');
const cancelButton = el<HTMLButtonElement>('cancel-move');
const choices = el('move-choices');

class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function api<T>(url: string, options: { body?: object; token?: string; signal?: AbortSignal } = {}): Promise<T> {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, {
    headers, signal: options.signal,
    method: options.body ? 'POST' : 'GET', body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(typeof data?.error === 'string' ? data.error : 'The server did not return a usable response.', response.status);
  }
  return data as T;
}

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Could not reach the server. Check your connection.';
}

function message(node: HTMLElement, text: string, error = false) {
  if (node.textContent !== text) node.textContent = text;
  node.classList.toggle('error', error);
  node.hidden = !text;
}

function button(text: string, primary = false) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = primary ? 'btn primary' : 'btn';
  node.textContent = text;
  return node;
}

function wait(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

function tokenKey(id: string) { return `variant-forge:room:${id}`; }
const tabTokens = new Map<string, string>();
function rememberToken(id: string, token: string) {
  tabTokens.set(id, token);
  try { localStorage.setItem(tokenKey(id), token); } catch { /* The current tab still has the token. */ }
}
function roomToken(id: string) {
  try { return localStorage.getItem(tokenKey(id)) ?? tabTokens.get(id); } catch { return tabTokens.get(id); }
}

interface RoomSession {
  id: string;
  token?: string;
  controller: AbortController;
  snapshot: RoomSnapshot | null;
  busy: boolean;
  mutation: number;
  actionError: string;
  refreshError: string;
  timer?: number;
}

let room: RoomSession | null = null;
let creatingRoom = false;
let galleryRequest = 0;

async function loadGallery(reveal?: string) {
  const request = ++galleryRequest;
  const status = el('gallery-status');
  message(status, 'Loading variants…');
  reloadGallery.hidden = true;
  try {
    const list = await api<VariantView[]>('/api/variants');
    if (request !== galleryRequest) return;
    const rows = document.createDocumentFragment();
    let newTitle: HTMLElement | undefined;
    for (const variant of list) {
      const row = document.createElement('li');
      row.className = 'variant';
      const title = document.createElement('h3');
      title.textContent = variant.title;
      if (variant.id === reveal) {
        title.tabIndex = -1;
        newTitle = title;
      }
      const rules = document.createElement('p');
      rules.className = 'rules';
      rules.textContent = variant.rules;
      const controls = document.createElement('div');
      controls.className = 'variant-controls';
      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = 'Players';
      const counts = document.createElement('select');
      for (const count of variant.counts) counts.add(new Option(String(count), String(count)));
      label.append(counts);
      const create = button('Create room');
      create.setAttribute('aria-label', `Create room for ${variant.title}`);
      const status = document.createElement('p');
      status.className = 'message variant-error';
      status.setAttribute('role', 'status');
      status.hidden = true;
      create.addEventListener('click', async () => {
        if (creatingRoom) return;
        creatingRoom = true;
        create.disabled = true;
        message(status, 'Creating room…');
        try {
          const response = await api<{ id: string; token: string }>('/api/rooms', {
            body: { variantId: variant.id, players: Number(counts.value) },
          });
          rememberToken(response.id, response.token);
          message(status, '');
          navigate(response.id);
        } catch (error) {
          message(status, errorText(error), true);
        } finally {
          creatingRoom = false;
          create.disabled = false;
        }
      });
      controls.append(label, create);
      row.append(title, rules, controls, status);
      rows.append(row);
    }
    variants.replaceChildren(rows);
    message(status, list.length ? '' : 'No variants yet. Generate one to start a room.');
    if (!room && reveal && generationForm.contains(document.activeElement)) newTitle?.focus();
  } catch (error) {
    if (request !== galleryRequest) return;
    message(status, errorText(error), true);
    reloadGallery.hidden = false;
  }
}
reloadGallery.addEventListener('click', () => void loadGallery());

generationForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (generationFields.disabled) return;
  const form = new FormData(generationForm);
  const status = el('generation-status');
  const title = String(form.get('title') ?? '').trim();
  const prompt = String(form.get('prompt') ?? '').trim();
  const counts = form.getAll('counts').map(Number);
  if (!prompt || !counts.length) {
    message(status, 'Describe the rules and select at least one player count.', true);
    return;
  }
  generationFields.disabled = true;
  message(status, 'Generating and validating your variant…');
  try {
    const { id } = await api<{ id: string }>('/api/generations', { body: { title, prompt, counts } });
    let state: GenerationView;
    for (;;) {
      await wait(1_500);
      try {
        state = await api<GenerationView>(`/api/generations/${encodeURIComponent(id)}`);
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) throw error;
        message(status, 'Could not check generation progress. Reconnecting…');
        continue;
      }
      if (state.status !== 'running') break;
      message(status, 'Generating and validating your variant…');
    }
    if (state.status === 'failed') {
      message(status, state.error || 'The variant could not be generated.', true);
    } else {
      generationForm.reset();
      message(status, 'Variant added to the library.');
      await loadGallery(state.variantId);
    }
  } catch (error) {
    message(status, errorText(error), true);
  } finally {
    generationFields.disabled = false;
  }
});

const roomUrl = (session: RoomSession) => `/api/rooms/${encodeURIComponent(session.id)}`;

function showRoomMessage(session: RoomSession) {
  message(el('room-message'), session.actionError || session.refreshError, true);
}

function acceptSnapshot(session: RoomSession, snapshot: RoomSnapshot) {
  if (room !== session || snapshot.id !== session.id) return;
  const before = session.snapshot;
  if (before && (before.revision > snapshot.revision ||
    (before.revision === snapshot.revision && before.seat === snapshot.seat))) return;
  session.snapshot = snapshot;
  renderRoom(session);
}

async function refreshRoom(session: RoomSession): Promise<boolean> {
  const mutation = session.mutation;
  const token = session.token;
  try {
    const snapshot = await api<RoomSnapshot>(roomUrl(session), { token, signal: session.controller.signal });
    if (room === session && session.mutation === mutation && session.token === token) {
      session.refreshError = '';
      showRoomMessage(session);
      acceptSnapshot(session, snapshot);
    }
    return true;
  } catch (error) {
    const missing = error instanceof ApiError && error.status === 404;
    if (room === session && session.mutation === mutation && session.token === token) {
      session.refreshError = errorText(error);
      showRoomMessage(session);
      if (!session.snapshot) {
        message(el('room-phase'), missing ? 'Room not found' : 'Waiting to reconnect…');
        el('board-placeholder').textContent = 'Room unavailable';
      }
    }
    return !missing;
  }
}

async function pollRoom(session: RoomSession) {
  const keepPolling = session.busy || await refreshRoom(session);
  if (room === session && keepPolling) session.timer = window.setTimeout(() => void pollRoom(session), 1_500);
}

async function roomAction(action: (session: RoomSession) => Promise<void>) {
  const session = room;
  if (!session || session.busy) return;
  session.busy = true;
  session.mutation++;
  session.actionError = '';
  showRoomMessage(session);
  joinButton.disabled = true;
  paintSelection();
  try {
    await action(session);
  } catch (error) {
    if (room === session) session.actionError = errorText(error);
  } finally {
    if (room === session) {
      session.busy = false;
      joinButton.disabled = false;
      showRoomMessage(session);
      paintSelection();
    }
  }
}

joinButton.addEventListener('click', () => void roomAction(async session => {
  const { token } = await api<{ token: string }>(`${roomUrl(session)}/join`, {
    body: {}, token: session.token,
  });
  rememberToken(session.id, token);
  if (room !== session) return;
  session.token = token;
  await refreshRoom(session);
}));

function sendMove(move: Move) {
  const snapshot = room?.snapshot;
  if (!snapshot) return;
  resetSelection();
  void roomAction(async session => {
    const token = session.token;
    const next = await api<RoomSnapshot>(`${roomUrl(session)}/move`, {
      body: { revision: snapshot.revision, id: move.id }, token,
    });
    if (session.token === token) acceptSnapshot(session, next);
  });
}

function applyRoute(focus = false) {
  const id = new URLSearchParams(location.hash.slice(1)).get('room');
  if ((room?.id ?? null) === id) return;
  if (room) {
    clearTimeout(room.timer);
    room.controller.abort();
  }
  resetSelection();
  keyboardCell = 0;
  room = null;
  home.hidden = id !== null;
  roomPanel.hidden = id === null;
  if (id === null) {
    if (focus) el('home-title').focus();
    return;
  }
  const session: RoomSession = {
    id, token: roomToken(id), controller: new AbortController(), snapshot: null,
    busy: false, mutation: 0, actionError: '', refreshError: '',
  };
  room = session;
  el('room-title').textContent = 'Game room';
  el('room-phase').textContent = 'Connecting to the room…';
  el('room-identity').hidden = true;
  el('board-placeholder').textContent = 'Opening room…';
  el('board-empty').hidden = false;
  boardStage.hidden = true;
  el('room-details').hidden = true;
  el('room-link-field').hidden = true;
  const link = new URL('/', location.origin);
  link.hash = new URLSearchParams({ room: id }).toString();
  el<HTMLInputElement>('room-link').value = link.href;
  joinButton.disabled = false;
  message(el('room-message'), '');
  message(el('share-status'), '');
  if (focus) el('room-title').focus();
  void pollRoom(session);
}

function navigate(id: string | null) {
  const url = new URL(location.href);
  url.hash = id === null ? '' : new URLSearchParams({ room: id }).toString();
  history.pushState(null, '', url);
  applyRoute(true);
}

window.addEventListener('popstate', () => applyRoute(true));
window.addEventListener('hashchange', () => applyRoute(true));
window.addEventListener('storage', event => {
  const session = room;
  if (!session || event.key !== tokenKey(session.id) || !event.newValue || event.newValue === session.token) return;
  session.token = event.newValue;
  resetSelection();
  paintSelection();
  void refreshRoom(session);
});
for (const link of document.querySelectorAll<HTMLAnchorElement>('.brand, .room-nav a')) {
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !room) return;
    event.preventDefault();
    navigate(null);
  });
}
document.querySelector('.skip-link')?.addEventListener('click', event => {
  event.preventDefault();
  el('content').focus();
});
shareButton.addEventListener('click', async () => {
  const session = room;
  if (!session) return;
  const input = el<HTMLInputElement>('room-link');
  try {
    await navigator.clipboard.writeText(input.value);
    if (room === session) message(el('share-status'), 'Room link copied.');
  } catch {
    if (room !== session) return;
    el('room-link-field').hidden = false;
    input.focus();
    input.select();
    message(el('share-status'), 'Copy the selected link to share this room.');
  }
});

function renderRoom(session: RoomSession) {
  const snapshot = session.snapshot!;
  const { seat, turn, occupied, phase, view } = snapshot;
  el('room-title').textContent = snapshot.title;
  const count = occupied.filter(Boolean).length;
  const remaining = snapshot.players - count;
  message(el('room-phase'), phase === 'lobby'
    ? `Waiting for ${remaining} more ${remaining === 1 ? 'player' : 'players'}`
    : phase === 'finished' ? snapshot.result ?? 'Game finished'
      : seat === turn ? 'Your turn' : `Player ${turn + 1} to move`);
  message(el('room-identity'), seat === null ? 'Spectating' : `You are Player ${seat + 1}`);
  el('room-details').hidden = false;
  el('room-rules').textContent = snapshot.rules;
  const rows = occupied.map((filled, index) => {
    const row = document.createElement('li');
    row.className = 'seat';
    row.dataset.seat = String(index);
    row.classList.toggle('is-occupied', filled);
    row.classList.toggle('is-turn', phase === 'playing' && index === turn);
    const player = document.createElement('span');
    player.textContent = `Player ${index + 1}`;
    const note = document.createElement('span');
    note.className = 'seat-note';
    const labels = filled ? [] : ['Open seat'];
    if (index === seat) labels.push('You');
    if (phase === 'playing' && turn === index) labels.push('Turn');
    note.textContent = labels.join(' · ') || 'Joined';
    row.append(player, note);
    return row;
  });
  const joining = document.activeElement === joinButton;
  const lostBoardFocus = choices.contains(document.activeElement) || document.activeElement === cancelButton;
  el('seats').replaceChildren(...rows);
  joinButton.hidden = seat !== null || phase !== 'lobby' || count >= snapshot.players;
  if (joining && joinButton.hidden) el('room-title').focus();
  resetSelection();
  boardStage.hidden = !view;
  el('board-empty').hidden = !!view;
  if (view) {
    renderBoard(view);
    if (lostBoardFocus) squares[keyboardCell].focus();
  } else el('board-placeholder').textContent = 'The board opens when all seats are filled.';
}

const art = new Map<string, string>();
let squares: HTMLButtonElement[] = [];
let keyboardCell = 0;
let source: Cell | null = null;
let destination: Cell | null = null;
let offered: Move[] = [];

function coord(view: BoardView, cell: Cell) {
  return `${String.fromCharCode(97 + cell % view.width)}${view.height - Math.floor(cell / view.width)}`;
}

function pieceNode(piece: BoardView['pieces'][number]) {
  const node = document.createElement('span');
  node.className = 'piece';
  node.dataset.seat = String(piece.seat);
  node.setAttribute('aria-hidden', 'true');
  const fallback = document.createElement('span');
  fallback.className = 'piece-fallback';
  const first = piece.label.trim().codePointAt(0);
  fallback.textContent = first === undefined ? '•' : String.fromCodePoint(first).toLocaleUpperCase();
  const url = art.get(piece.art);
  if (url) {
    const img = document.createElement('img');
    img.className = 'piece-art';
    img.alt = '';
    img.draggable = false;
    img.addEventListener('error', () => img.replaceWith(fallback), { once: true });
    img.src = url;
    node.append(img);
  } else node.append(fallback);
  return node;
}

function renderBoard(view: BoardView) {
  const focused = document.activeElement instanceof HTMLElement && board.contains(document.activeElement);
  const pieces = new Map(view.pieces.map(piece => [piece.cell, piece]));
  const blocked = new Set(view.blocked);
  boardStage.style.setProperty('--columns', String(view.width));
  boardStage.style.setProperty('--rows', String(view.height));
  board.setAttribute('aria-label', `Game board, ${view.width} columns by ${view.height} rows`);
  keyboardCell = Math.min(keyboardCell, view.width * view.height - 1);
  const cells = document.createDocumentFragment();
  squares = [];
  for (let cell = 0; cell < view.width * view.height; cell++) {
    const square = document.createElement('button');
    square.type = 'button';
    square.className = 'square';
    square.dataset.cell = String(cell);
    square.tabIndex = cell === keyboardCell ? 0 : -1;
    const x = cell % view.width;
    const y = Math.floor(cell / view.width);
    square.classList.toggle('dark', (x + y) % 2 === 1);
    square.classList.toggle('blocked', blocked.has(cell));
    const piece = pieces.get(cell);
    const name = coord(view, cell);
    const label = piece ? `Player ${piece.seat + 1} ${piece.label}` : blocked.has(cell) ? 'blocked' : 'empty';
    square.dataset.label = `${name}, ${label}`;
    if (piece) square.append(pieceNode(piece));
    if (x === 0) square.append(coordinateMark('rank', String(view.height - y)));
    if (y === view.height - 1) square.append(coordinateMark('file', name[0]));
    cells.append(square);
    squares.push(square);
  }
  board.replaceChildren(cells);
  paintSelection();
  if (focused) squares[keyboardCell].focus({ preventScroll: true });
}

function coordinateMark(kind: 'file' | 'rank', text: string) {
  const mark = document.createElement('span');
  mark.className = kind;
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = text;
  return mark;
}

function legalMoves() {
  const snapshot = room?.snapshot;
  return room && !room.busy && snapshot?.phase === 'playing' && snapshot.seat === snapshot.turn ? snapshot.moves : [];
}

function resetSelection() {
  stopDrag();
  source = null;
  destination = null;
  offered = [];
  choices.replaceChildren();
  choices.hidden = true;
}

function paintSelection() {
  const snapshot = room?.snapshot;
  if (!snapshot?.view) return;
  const moves = legalMoves();
  const sources = new Set(moves.map(move => move.from));
  const destinations = new Set<Cell>();
  const targets = new Set<Cell>();
  if (source !== null) {
    for (const move of moves) {
      if (move.from !== source) continue;
      if (destination === null) destinations.add(move.to);
      else if (move.to === destination && move.target !== undefined && !offered.length) targets.add(move.target);
    }
  }
  for (let cell = 0; cell < squares.length; cell++) {
    const square = squares[cell];
    const canDrag = destination === null && !offered.length && sources.has(cell);
    square.classList.toggle('source', canDrag);
    square.classList.toggle('selected', cell === source);
    square.classList.toggle('chosen', cell === destination);
    square.classList.toggle('destination', destinations.has(cell));
    square.classList.toggle('target', targets.has(cell));
    const hint = targets.has(cell) ? 'legal target' : destinations.has(cell) ? 'legal destination'
      : cell === destination ? 'chosen destination' : cell === source ? 'selected piece' : canDrag ? 'can move' : '';
    square.setAttribute('aria-label', hint ? `${square.dataset.label}, ${hint}` : square.dataset.label!);
  }
  cancelButton.hidden = source === null;
  const instruction = room?.busy ? 'Updating the room…'
    : offered.length ? 'Choose how to complete the move.'
      : destination !== null ? 'Choose a target to complete the move.'
        : source !== null ? 'Choose a highlighted destination.'
          : moves.length ? 'Select or drag a piece to move.'
            : snapshot.phase === 'playing' && snapshot.seat === snapshot.turn ? 'No legal moves.' : '';
  message(el('board-instruction'), [instruction, snapshot.view.status].filter(Boolean).join(' '));
}

function showChoices(moves: Move[], includeNoTarget: boolean) {
  const buttons = moves.map((move, index) => {
    const choice = button(move.label || (includeNoTarget && moves.length === 1 ? 'Move without a target' : `Option ${index + 1}`));
    choice.addEventListener('click', () => {
      if (legalMoves().includes(move)) {
        if (destination !== null) squares[destination]?.focus();
        sendMove(move);
      }
    });
    return choice;
  });
  choices.replaceChildren(...buttons);
  choices.hidden = !buttons.length;
  return buttons[0];
}

function finishChoices(moves: Move[]) {
  if (moves.length === 1) {
    sendMove(moves[0]);
    return;
  }
  offered = moves;
  paintSelection();
  showChoices(moves, false)?.focus();
}

function chooseDestination(cell: Cell, candidates: Move[]) {
  destination = cell;
  if (candidates.some(move => move.target !== undefined)) {
    const simpleMoves = candidates.filter(move => move.target === undefined);
    paintSelection();
    showChoices(simpleMoves, true);
  } else finishChoices(candidates);
}

function clickCell(cell: Cell) {
  const moves = legalMoves();
  if (!moves.length || offered.length) return;
  if (source !== null) {
    if (destination !== null) {
      const matches = moves.filter(move => move.from === source && move.to === destination && move.target === cell);
      if (matches.length) finishChoices(matches);
      return;
    }
    const matches = moves.filter(move => move.from === source && move.to === cell);
    if (matches.length) {
      chooseDestination(cell, matches);
      return;
    }
  }
  if (cell === source) resetSelection();
  else if (moves.some(move => move.from === cell)) source = cell;
  paintSelection();
}

function cancelSelection() {
  if (source === null) return;
  const cell = source;
  resetSelection();
  paintSelection();
  squares[cell]?.focus();
}
cancelButton.addEventListener('click', cancelSelection);
boardStage.addEventListener('keydown', event => {
  if (event.key === 'Escape' && source !== null) {
    event.preventDefault();
    cancelSelection();
  }
});

function boardCell(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const square = target.closest<HTMLButtonElement>('.square');
  return square && board.contains(square) ? square : null;
}

board.addEventListener('focusin', event => {
  const square = boardCell(event.target);
  if (!square) return;
  squares[keyboardCell].tabIndex = -1;
  keyboardCell = Number(square.dataset.cell);
  square.tabIndex = 0;
});
board.addEventListener('keydown', event => {
  const view = room?.snapshot?.view;
  const square = boardCell(event.target);
  if (!view || !square) return;
  const cell = Number(square.dataset.cell);
  let next: Cell;
  switch (event.key) {
    case 'ArrowLeft': next = cell % view.width ? cell - 1 : cell; break;
    case 'ArrowRight': next = cell % view.width < view.width - 1 ? cell + 1 : cell; break;
    case 'ArrowUp': next = cell - view.width; break;
    case 'ArrowDown': next = cell + view.width; break;
    default: return;
  }
  event.preventDefault();
  squares[next]?.focus();
});

interface Drag {
  pointer: number;
  from: Cell;
  x: number;
  y: number;
  square: HTMLButtonElement;
  active: boolean;
  ghost?: HTMLElement;
  over?: HTMLButtonElement;
}
let drag: Drag | null = null;
let suppressClick = false;

function stopDrag() {
  if (!drag) return;
  const { pointer, square, ghost, over } = drag;
  drag = null;
  if (square.hasPointerCapture(pointer)) square.releasePointerCapture(pointer);
  square.classList.remove('is-dragging');
  ghost?.remove();
  over?.classList.remove('over');
}

board.addEventListener('click', event => {
  if (suppressClick && event.detail !== 0) {
    suppressClick = false;
    event.preventDefault();
    return;
  }
  const square = boardCell(event.target);
  if (square) clickCell(Number(square.dataset.cell));
});
board.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  suppressClick = false;
  const square = boardCell(event.target);
  if (!square || destination !== null || offered.length || !legalMoves().some(move => move.from === Number(square.dataset.cell))) return;
  const from = Number(square.dataset.cell);
  drag = { pointer: event.pointerId, from, square, x: event.clientX, y: event.clientY, active: false };
  square.setPointerCapture(event.pointerId);
});
board.addEventListener('pointermove', event => {
  if (!drag || drag.pointer !== event.pointerId) return;
  if (!drag.active) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.active = true;
    source = drag.from;
    paintSelection();
    drag.square.classList.add('is-dragging');
    const piece = drag.square.querySelector('.piece');
    if (piece) {
      const rect = piece.getBoundingClientRect();
      drag.ghost = piece.cloneNode(true) as HTMLElement;
      drag.ghost.classList.add('drag-piece');
      drag.ghost.style.width = `${rect.width}px`;
      drag.ghost.style.height = `${rect.height}px`;
      document.body.append(drag.ghost);
    }
  }
  if (drag.ghost) drag.ghost.style.transform = `translate(${event.clientX}px, ${event.clientY}px) translate(-50%, -50%)`;
  const over = boardCell(document.elementFromPoint(event.clientX, event.clientY));
  const legal = over?.classList.contains('destination') ? over : undefined;
  if (drag.over !== legal) {
    drag.over?.classList.remove('over');
    legal?.classList.add('over');
    drag.over = legal;
  }
});
board.addEventListener('pointerup', event => {
  if (!drag || event.pointerId !== drag.pointer) return;
  const active = drag.active;
  const drop = boardCell(document.elementFromPoint(event.clientX, event.clientY));
  stopDrag();
  if (active) {
    suppressClick = true;
    if (drop?.classList.contains('destination')) clickCell(Number(drop.dataset.cell));
  }
});
function cancelDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const active = drag.active;
  stopDrag();
  if (active) cancelSelection();
}
board.addEventListener('pointercancel', cancelDrag);
board.addEventListener('lostpointercapture', cancelDrag);

async function loadArt() {
  try {
    const entries = await api<Record<string, string>>('/api/art');
    for (const [id, value] of Object.entries(entries)) {
      if (typeof value !== 'string' || !value.startsWith('/art/')) continue;
      const url = new URL(value, location.origin);
      if (url.origin === location.origin && url.pathname.startsWith('/art/')) art.set(id, url.pathname);
    }
    const view = room?.snapshot?.view;
    if (view) {
      for (const piece of view.pieces) {
        if (art.has(piece.art)) squares[piece.cell]?.querySelector('.piece')?.replaceWith(pieceNode(piece));
      }
    }
  } catch { /* The board remains playable with text pieces. */ }
}

applyRoute();
void loadGallery();
void loadArt();
