import type {
  BoardView, Cell, GenerationView, Move, RoomHistory, RoomHistoryEntry, RoomHistoryPosition, RoomSnapshot, VariantView,
} from '../shared/protocol.ts';
import { downloadRules, renderRules } from './rules.ts';
import { openDraftFeed, type DraftFeed } from './feed.ts';
import { clearEnding, showEnding } from './endgame.ts';

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const home = el('home');
const variantPanel = el('variant');
const variantHeading = el('variant-heading');
const variantDetails = el('variant-details');
const variantStatus = el('variant-status');
const variantRoomStatus = el('variant-room-status');
const variantPlayers = el<HTMLSelectElement>('variant-players');
const variantPreviewBoard = el('variant-preview-board');
const variantPreviewStatus = el('variant-preview-status');
const createVariantRoom = el<HTMLButtonElement>('create-variant-room-button');
const reviseVariant = el<HTMLButtonElement>('revise-variant');
const forkVariantForm = el<HTMLFormElement>('fork-variant-form');
const forkVariantFields = el<HTMLFieldSetElement>('fork-variant-fields');
const forkVariantTitle = el<HTMLInputElement>('fork-variant-title');
const forkVariantStatus = el('fork-variant-status');
const reloadVariant = el<HTMLButtonElement>('reload-variant');
const roomPanel = el('room');
const draftPanel = el('draft');
const boardArea = el('board-area');
const resumeDraft = el<HTMLAnchorElement>('resume-draft');
const refreshDraftButton = el<HTMLButtonElement>('refresh-draft');
const editDraftForm = el<HTMLFormElement>('edit-draft-form');
const editDraftFields = el<HTMLFieldSetElement>('edit-draft-fields');
const editDraftPrompt = el<HTMLTextAreaElement>('edit-draft-prompt');
const publishDraft = el<HTMLButtonElement>('publish-draft');
const testCount = el<HTMLSelectElement>('test-count');
const resetTest = el<HTMLButtonElement>('reset-test');
const endingRestartTest = el<HTMLButtonElement>('ending-restart-test');
const variants = el<HTMLUListElement>('variants');
const reloadGallery = el<HTMLButtonElement>('reload-gallery');
const generationForm = el<HTMLFormElement>('generation-form');
const generationFields = el<HTMLFieldSetElement>('generation-fields');
const joinButton = el<HTMLButtonElement>('join-room');
const nicknameForm = el<HTMLFormElement>('nickname-form');
const nicknameInput = el<HTMLInputElement>('nickname');
const saveNickname = el<HTMLButtonElement>('save-nickname');
const nicknameStatus = el('nickname-status');
const shareButton = el<HTMLButtonElement>('share-room');
const board = el('board');
const boardStage = el('board-stage');
const cancelButton = el<HTMLButtonElement>('cancel-move');
const choices = el('move-choices');
const historyPanel = el('room-history');
const historySlider = el<HTMLInputElement>('history-slider');
const historyFeed = el<HTMLOListElement>('history-feed');
const returnLive = el<HTMLButtonElement>('return-live');
const retryHistoryPosition = el<HTMLButtonElement>('retry-history-position');

class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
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
    throw new ApiError(typeof data?.error === 'string' ? data.error : "The server didn't send a usable response.", response.status);
  }
  return data as T;
}

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : "Couldn't reach the server. Check your connection.";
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
  history: RoomTimeline;
  busy: boolean;
  mutation: number;
  actionError: string;
  refreshError: string;
  timer?: number;
}

interface HistorySelection {
  index: number;
  request?: AbortController;
  position?: RoomHistoryPosition;
  error?: string;
}

interface RoomTimeline {
  entries: RoomHistoryEntry[];
  syncedThrough: number;
  loading: boolean;
  error: string;
  selection?: HistorySelection;
}

function newTimeline(): RoomTimeline {
  return { entries: [], syncedThrough: -1, loading: false, error: '' };
}

interface DraftSession {
  id: string;
  token?: string;
  controller: AbortController;
  feed?: DraftFeed;
  state: GenerationView | null;
  snapshot: RoomSnapshot | null;
  busy: boolean;
  retry: boolean;
  autoTest: boolean;
  pendingEditRevision?: number;
  syncError: string;
  actionError: string;
  testError: string;
  timer?: number;
}

const draftTokenKey = (id: string) => `variant-forge:draft:${id}`;
const recentDraftKey = 'variant-forge:recent-draft';
const draftTokens = new Map<string, string>();
let recentDraft: string | null = null;
try { recentDraft = localStorage.getItem(recentDraftKey); } catch { /* Optional persistence. */ }

function draftToken(id: string) {
  try { return localStorage.getItem(draftTokenKey(id)) ?? draftTokens.get(id); } catch { return draftTokens.get(id); }
}

function rememberDraft(id: string, token: string) {
  draftTokens.set(id, token);
  recentDraft = id;
  try {
    localStorage.setItem(draftTokenKey(id), token);
    localStorage.setItem(recentDraftKey, id);
  } catch { /* The current tab still has the token. */ }
  updateResumeDraft();
}

function updateResumeDraft() {
  const id = recentDraft;
  if (id && draftToken(id)) {
    resumeDraft.href = routePath('drafts', id);
    resumeDraft.hidden = false;
  } else {
    resumeDraft.hidden = true;
    resumeDraft.removeAttribute('href');
  }
}

let room: RoomSession | null = null;
let draft: DraftSession | null = null;
let selectedVariant: { id: string } | null = null;
let variantPreviewRequest: AbortController | null = null;
let variantPreviewView: BoardView | null = null;
let creatingRoom = false;
const pendingForks = new Set<string>();
let galleryRequest = 0;
let gallery = new Map<string, VariantView>();
let galleryLoading = true;
let galleryError: string | null = null;

function clearVariantPreview() {
  variantPreviewRequest?.abort();
  variantPreviewRequest = null;
  variantPreviewView = null;
  variantPreviewBoard.hidden = true;
  variantPreviewBoard.replaceChildren();
  variantPreviewStatus.textContent = '';
  variantPreviewStatus.classList.remove('error');
}

async function loadVariantPreview() {
  if (!selectedVariant || variantDetails.hidden) return;
  const { id } = selectedVariant;
  const players = variantPlayers.value;
  clearVariantPreview();
  const request = new AbortController();
  variantPreviewRequest = request;
  variantPreviewStatus.textContent = `Loading the starting board for ${players} players…`;
  try {
    const view = await api<BoardView>(`/api/variants/${encodeURIComponent(id)}/preview?players=${encodeURIComponent(players)}`, {
      signal: request.signal,
    });
    if (request.signal.aborted) return;
    renderVariantPreview(view, players);
    variantPreviewView = view;
    variantPreviewBoard.hidden = false;
    variantPreviewStatus.textContent = `Starting position for ${players} players.`;
  } catch (error) {
    if (request.signal.aborted) return;
    variantPreviewStatus.textContent = `Couldn't load the starting board. ${errorText(error)}`;
    variantPreviewStatus.classList.add('error');
  } finally {
    if (variantPreviewRequest === request) variantPreviewRequest = null;
  }
}

function renderVariant() {
  if (!selectedVariant) return;
  const variant = gallery.get(selectedVariant.id);
  if (!variant) {
    if (!variantDetails.hidden) clearVariantPreview();
    variantHeading.textContent = 'Variant details';
    variantDetails.hidden = true;
    reloadVariant.hidden = galleryError === null;
    const text = galleryLoading ? 'Loading this variant…' : galleryError ?? "We couldn't find that variant.";
    message(variantStatus, text, !galleryLoading);
    return;
  }
  if (!variantDetails.hidden) return;
  variantHeading.textContent = variant.title;
  variantPlayers.replaceChildren(...variant.counts.map(count => new Option(String(count), String(count))));
  renderRules(el('variant-rulebook'), variant.rules);
  el<HTMLAnchorElement>('download-variant-rules').href = `/api/variants/${encodeURIComponent(variant.id)}/RULES.md`;
  createVariantRoom.disabled = creatingRoom;
  reloadVariant.hidden = true;
  message(variantStatus, '');
  variantDetails.hidden = false;
  void loadVariantPreview();
}

async function loadGallery() {
  const request = ++galleryRequest;
  const status = el('gallery-status');
  message(status, 'Loading the library…');
  reloadGallery.hidden = true;
  galleryLoading = true;
  galleryError = null;
  renderVariant();
  try {
    const list = await api<VariantView[]>('/api/variants');
    if (request !== galleryRequest) return;
    galleryLoading = false;
    gallery = new Map(list.map(variant => [variant.id, variant]));
    const rows = document.createDocumentFragment();
    for (const variant of list) {
      const row = document.createElement('li');
      row.className = 'variant';
      const title = document.createElement('a');
      title.className = 'text-link';
      title.href = routePath('variants', variant.id);
      title.setAttribute('data-route', '');
      const playerCount = document.createElement('span');
      playerCount.className = 'variant-count';
      playerCount.textContent = `${variant.counts.slice().sort().join(' / ')} players`;
      title.append(variant.title, playerCount);
      row.append(title);
      rows.append(row);
    }
    variants.replaceChildren(rows);
    message(status, list.length ? '' : 'The library is empty. Publish a draft to add a variant.');
    renderVariant();
  } catch (error) {
    if (request !== galleryRequest) return;
    galleryLoading = false;
    galleryError = errorText(error);
    message(status, galleryError, true);
    reloadGallery.hidden = false;
    renderVariant();
  }
}
reloadGallery.addEventListener('click', () => void loadGallery());
variantPlayers.addEventListener('change', () => void loadVariantPreview());
reloadVariant.addEventListener('click', () => {
  variantHeading.focus();
  void loadGallery();
});
el('create-variant-room').addEventListener('submit', async event => {
  event.preventDefault();
  const selection = selectedVariant;
  if (!selection || variantDetails.hidden || creatingRoom) return;
  creatingRoom = true;
  createVariantRoom.disabled = true;
  message(variantRoomStatus, 'Setting up the room…');
  try {
    const response = await api<{ id: string; token: string }>('/api/rooms', {
      body: { variantId: selection.id, players: Number(variantPlayers.value) },
    });
    rememberToken(response.id, response.token);
    if (selectedVariant === selection) navigate(routePath('rooms', response.id));
  } catch (error) {
    if (selectedVariant === selection) message(variantRoomStatus, errorText(error), true);
  } finally {
    creatingRoom = false;
    createVariantRoom.disabled = false;
  }
});

reviseVariant.addEventListener('click', () => {
  if (!selectedVariant || variantDetails.hidden) return;
  const open = forkVariantForm.hidden;
  forkVariantForm.hidden = !open;
  reviseVariant.setAttribute('aria-expanded', String(open));
  if (open) {
    if (forkVariantFields.disabled) message(forkVariantStatus, 'Creating your private draft…');
    else forkVariantTitle.focus();
  }
});

forkVariantForm.addEventListener('submit', async event => {
  event.preventDefault();
  const selection = selectedVariant;
  if (!selection || variantDetails.hidden || forkVariantForm.hidden || pendingForks.has(selection.id)) return;
  const variant = gallery.get(selection.id);
  if (!variant) return;
  const title = forkVariantTitle.value.trim();
  if (!title || title.length > 120 || title.toLowerCase() === variant.title.trim().toLowerCase()) {
    message(forkVariantStatus, 'Enter a different name, up to 120 characters.', true);
    forkVariantTitle.focus();
    return;
  }
  pendingForks.add(variant.id);
  forkVariantFields.disabled = true;
  message(forkVariantStatus, 'Creating your private draft…');
  try {
    const { id, token } = await api<{ id: string; token: string }>(`/api/variants/${encodeURIComponent(variant.id)}/fork`, {
      body: { title },
    });
    rememberDraft(id, token);
    if (selectedVariant === selection) navigate(routePath('drafts', id));
    else if (selectedVariant?.id === variant.id) message(forkVariantStatus, '');
  } catch (error) {
    if (selectedVariant?.id === variant.id) message(forkVariantStatus, errorText(error), true);
  } finally {
    pendingForks.delete(variant.id);
    if (selectedVariant?.id === variant.id) forkVariantFields.disabled = false;
  }
});

generationForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (generationFields.disabled) return;
  const form = new FormData(generationForm);
  const status = el('generation-status');
  const title = String(form.get('title') ?? '').trim();
  const prompt = String(form.get('prompt') ?? '').trim();
  const counts = form.getAll('counts').map(Number);
  if (!prompt || !counts.length) {
    message(status, 'Add some rules and choose at least one player count.', true);
    return;
  }
  generationFields.disabled = true;
  message(status, 'Starting your draft…');
  try {
    const { id, token } = await api<{ id: string; token: string }>('/api/generations', { body: { title, prompt, counts } });
    rememberDraft(id, token);
    message(status, '');
    if (!home.hidden) navigate(routePath('drafts', id));
  } catch (error) {
    message(status, errorText(error), true);
  } finally {
    generationFields.disabled = false;
  }
});

const draftUrl = (session: DraftSession) => `/api/generations/${encodeURIComponent(session.id)}`;
const activeSnapshot = () => room?.snapshot ?? draft?.snapshot;
const displayedBoard = () => {
  const selection = room?.history.selection;
  return selection ? selection.position?.view : activeSnapshot()?.view;
};

function followDraftActivity(session: DraftSession, runId: string | null) {
  if (!runId || !session.token) return;
  el('draft-activity').hidden = false;
  session.feed ??= openDraftFeed({
    url: draftUrl(session), token: session.token, signal: session.controller.signal,
    status: el('activity-status'), console: el('activity-console'),
    log: el<HTMLOListElement>('activity-log'), empty: el('activity-empty'),
  });
  session.feed.follow(runId);
}

function renderDraft(session: DraftSession) {
  const state = session.state;
  const info = state?.draft;
  const blocked = session.busy || !!session.syncError || state?.status === 'running';
  const title = el('draft-title');
  const name = info?.title ?? 'Variant draft';
  if (title.textContent !== name) title.textContent = name;
  message(el('draft-phase'), session.syncError ? "Couldn't refresh the draft"
    : state?.status === 'running' ? (info ? 'The AI is revising the draft and running checks…' : 'The AI is building the draft and running checks…')
      : state?.status === 'failed' ? (info ? "That revision didn't go through. You can still play the last working version." : "The AI couldn't finish the draft")
        : info?.publishedId ? 'This version is public.'
          : info ? 'Try a few moves and read through the rules before you publish.' : 'Opening your draft…');
  message(el('draft-identity'), info ? `${info.publishedId ? 'Published' : 'Private'} · v${info.revision}` : '');
  message(el('draft-message'), session.syncError || session.actionError ||
    (state?.status === 'failed' ? state.error || "The variant didn't pass validation." : ''), true);
  refreshDraftButton.hidden = !session.syncError || !session.token;
  refreshDraftButton.disabled = session.busy;
  el('draft-layout').hidden = !info;
  if (!info) return;
  renderRules(el('draft-rules'), info.rules);
  editDraftFields.disabled = blocked;
  publishDraft.hidden = !!info.publishedId;
  publishDraft.disabled = blocked;
  el('published-library').hidden = !info.publishedId;
  el('publish-note').textContent = info.publishedId ? 'This version is in the public library. New edits go into a separate draft version.'
    : 'Publish this version to the public library so anyone can start a room with it.';
  testCount.disabled = blocked;
  resetTest.disabled = blocked;
  endingRestartTest.disabled = blocked;
  resetTest.textContent = session.snapshot ? 'Restart playtest' : 'Start playtest';
  const snapshot = session.snapshot;
  message(el('test-phase'), snapshot?.phase === 'playing' ? `Player ${snapshot.turn + 1} to move. You play all seats.`
    : snapshot?.phase === 'finished' ? '' : 'You play all seats on this device.');
  message(el('test-message'), session.testError, true);
  boardStage.hidden = !snapshot?.view;
  el('board-empty').hidden = !!snapshot?.view;
  if (snapshot?.view) paintSelection();
  else el('board-placeholder').textContent = snapshot?.phase === 'finished' ? 'The final board is unavailable.'
    : session.busy ? 'Setting up the playtest board…' : 'Start a playtest to see the board.';
}

function clearDraftTest(session: DraftSession) {
  session.snapshot = null;
  clearEnding();
  resetSelection();
  keyboardCell = 0;
  boardStage.hidden = true;
}

async function readDraft(session: DraftSession) {
  const { token, controller } = session;
  if (!token) {
    session.syncError = "This browser doesn't have access to the private draft. Try opening it where you started it.";
    return;
  }
  try {
    const state = await api<GenerationView>(draftUrl(session), { token, signal: controller.signal });
    if (draft !== session) return;
    const before = session.state?.draft;
    if (state.draft && state.draft.revision !== before?.revision) {
      const selected = Number(testCount.value);
      testCount.replaceChildren(...state.draft.counts.map(count => new Option(String(count), String(count))));
      if (state.draft.counts.includes(selected)) testCount.value = String(selected);
      clearDraftTest(session);
      session.testError = '';
      session.autoTest = true;
    } else if (!state.draft) {
      clearDraftTest(session);
      session.autoTest = false;
    }
    if (session.pendingEditRevision !== undefined && state.status !== 'running') {
      if (state.status === 'done' && state.draft && state.draft.revision !== session.pendingEditRevision) {
        editDraftPrompt.value = '';
      }
      session.pendingEditRevision = undefined;
    }
    session.state = state;
    followDraftActivity(session, state.runId);
    session.syncError = '';
    session.retry = false;
  } catch (error) {
    if (draft !== session) return;
    session.syncError = errorText(error);
    session.retry = !(error instanceof ApiError) || error.status >= 500;
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
      session.state = null;
      clearDraftTest(session);
    }
  }
}

function settleDraft(session: DraftSession) {
  session.busy = false;
  renderDraft(session);
  if (session.retry || (!session.syncError && session.state?.status === 'running')) {
    session.timer = window.setTimeout(() => void refreshDraft(session), 1_500);
  } else if (!session.syncError && session.autoTest) {
    session.autoTest = false;
    startDraftTest(session);
  }
}

async function refreshDraft(session: DraftSession) {
  if (draft !== session || session.busy) return;
  clearTimeout(session.timer);
  session.busy = true;
  renderDraft(session);
  await readDraft(session);
  if (draft === session) settleDraft(session);
}

async function draftAction(session: DraftSession, channel: 'actionError' | 'testError', action: () => Promise<void>) {
  if (draft !== session || session.busy || session.syncError || session.state?.status === 'running') return;
  clearTimeout(session.timer);
  session.busy = true;
  session[channel] = '';
  resetSelection();
  renderDraft(session);
  try {
    await action();
  } catch (error) {
    if (draft !== session) return;
    const conflict = error instanceof ApiError && error.status === 409;
    const ambiguous = !(error instanceof ApiError) || error.status >= 500;
    session[channel] = errorText(error);
    if (channel === 'testError' && (conflict || ambiguous)) {
      clearDraftTest(session);
      session.testError = `${session.testError} Start a new playtest to continue.`;
    }
    if (conflict || (ambiguous && channel === 'actionError')) await readDraft(session);
    if (draft === session && conflict && channel === 'actionError' && !session.syncError) {
      session.actionError = `${session.actionError} Check the updated draft and try again.`;
    }
  } finally {
    if (draft === session) settleDraft(session);
  }
}

function startDraftTest(session: DraftSession) {
  void draftAction(session, 'testError', async () => {
    clearDraftTest(session);
    renderDraft(session);
    await submitDraftTest(session, Number(testCount.value));
  });
}

async function submitDraftTest(session: DraftSession, players: number, move?: Move) {
  const revision = session.state?.draft?.revision;
  if (revision === undefined) return;
  const body = move
    ? { revision, players, action: 'move', id: move.id, testRevision: session.snapshot!.revision }
    : { revision, players, action: 'start' };
  const snapshot = await api<RoomSnapshot>(`${draftUrl(session)}/test`, {
    body, token: session.token, signal: session.controller.signal,
  });
  if (draft !== session) return;
  session.snapshot = snapshot;
  renderDraft(session);
  if (snapshot.view) renderBoard(snapshot.view, snapshot.phase === 'finished' ? 'final' : 'live');
  if (snapshot.phase === 'finished') showEnding('test', snapshot.result);
}

refreshDraftButton.addEventListener('click', () => { if (draft) void refreshDraft(draft); });
const restartTest = () => { if (draft) startDraftTest(draft); };
resetTest.addEventListener('click', restartTest);
endingRestartTest.addEventListener('click', () => {
  el('test-title').focus();
  restartTest();
});
testCount.addEventListener('change', restartTest);
el('download-draft-rules').addEventListener('click', () => {
  const info = draft?.state?.draft;
  if (info) downloadRules(info.rules);
});
el('download-room-rules').addEventListener('click', () => {
  if (room?.snapshot) downloadRules(room.snapshot.rules);
});

editDraftForm.addEventListener('submit', event => {
  event.preventDefault();
  const session = draft;
  const info = session?.state?.draft;
  const prompt = editDraftPrompt.value.trim();
  if (!session || !info) return;
  if (!prompt) {
    session.actionError = 'Tell the AI what you want to change.';
    renderDraft(session);
    editDraftPrompt.focus();
    return;
  }
  void draftAction(session, 'actionError', async () => {
    const { runId } = await api<{ runId: string }>(`${draftUrl(session)}/edit`, {
      body: { revision: info.revision, prompt }, token: session.token, signal: session.controller.signal,
    });
    session.pendingEditRevision = info.revision;
    session.state = { status: 'running', draft: info, runId };
    if (draft === session) followDraftActivity(session, runId);
  });
});

publishDraft.addEventListener('click', () => {
  const session = draft;
  const state = session?.state;
  const info = state?.draft;
  if (!session || !state || !info || info.publishedId) return;
  void draftAction(session, 'actionError', async () => {
    const { variantId } = await api<{ variantId: string }>(`${draftUrl(session)}/publish`, {
      body: { revision: info.revision }, token: session.token, signal: session.controller.signal,
    });
    if (draft === session) {
      session.state = { ...state, draft: { ...info, publishedId: variantId } };
      el('published-library').hidden = false;
      el('published-library').focus();
    }
    void loadGallery();
  });
});

const roomUrl = (session: RoomSession) => `/api/rooms/${encodeURIComponent(session.id)}`;

function seatName(snapshot: RoomSnapshot | null | undefined, seat: number) {
  return snapshot?.nicknames?.[seat] ?? `Player ${seat + 1}`;
}

function positionLabel(snapshot: RoomSnapshot, entry: RoomHistoryEntry, index: number) {
  if (entry.actor === null) {
    return entry.revision === snapshot.players - 1 ? 'Starting position' : 'First recorded position';
  }
  return `Position ${index + 1} · after ${seatName(snapshot, entry.actor)} moved`;
}

function renderHistoryControls(session: RoomSession) {
  const { entries, selection, loading, error } = session.history;
  const snapshot = session.snapshot!;
  historyPanel.hidden = !snapshot.view;
  const live = snapshot.phase === 'finished' ? 'Live position · game over' : 'Live position';
  const label = selection ? positionLabel(snapshot, entries[selection.index], selection.index) : live;
  const end = String(entries.length);
  if (historySlider.max !== end) historySlider.max = end;
  const index = selection?.index ?? entries.length;
  if (historySlider.valueAsNumber !== index) historySlider.valueAsNumber = index;
  historySlider.setAttribute('aria-valuetext', label);
  historySlider.disabled = !entries.length;
  returnLive.disabled = !selection;
  retryHistoryPosition.hidden = !selection?.error;
  message(el('history-position'), selection
    ? (selection.error ? `${label} · position unavailable` : selection.position ? `Reviewing: ${label}` : `Loading: ${label}`)
    : entries.length ? live : loading ? 'Loading game history…' : error ? '' : 'No recorded positions.');
  message(el('history-message'),
    selection?.error || (error ? 'Could not load game history. Retrying automatically…' : ''), true);
}

function historyEventLabel(snapshot: RoomSnapshot, entry: RoomHistoryEntry, index: number) {
  if (entry.actor === null) {
    return entry.revision === snapshot.players - 1 ? 'Game started' : 'First recorded position';
  }
  const player = entry.actor === snapshot.seat && !snapshot.nicknames?.[entry.actor]
    ? 'You' : seatName(snapshot, entry.actor);
  return `Position ${index + 1} · ${player} moved`;
}

function updateHistoryEventNames(session: RoomSession) {
  const snapshot = session.snapshot!;
  session.history.entries.forEach((entry, index) => {
    if (entry.actor === null) return;
    const label = historyFeed.children[index]?.firstElementChild?.firstChild;
    if (!(label instanceof Text)) return;
    const next = historyEventLabel(snapshot, entry, index);
    if (label.data !== next) label.data = next;
  });
}

function appendHistoryEvents(session: RoomSession, entries: RoomHistoryEntry[]) {
  const snapshot = session.snapshot!;
  const items = document.createDocumentFragment();
  for (const entry of entries) {
    const index = session.history.entries.length;
    session.history.entries.push(entry);
    const item = document.createElement('li');
    const event = document.createElement('button');
    event.type = 'button';
    event.className = 'history-event';
    event.dataset.index = String(index);
    event.append(historyEventLabel(snapshot, entry, index));
    if (entry.actor !== null && entry.actor === snapshot.seat && entry.move) {
      const detail = document.createElement('bdi');
      detail.className = 'history-event-detail';
      // Move cell IDs refer to the preceding board, whose dimensions may differ from this position.
      detail.textContent = entry.move.label || `Cell ${entry.move.from + 1} → ${entry.move.to + 1}`;
      event.append(' · ', detail);
    }
    if (entry.result !== null) {
      const result = document.createElement('span');
      result.className = 'history-result';
      const text = document.createElement('bdi');
      text.textContent = entry.result;
      result.append('Game over: ', text);
      event.append(result);
    }
    item.append(event);
    items.append(item);
  }
  historyFeed.append(items);
}

async function syncRoomHistory(session: RoomSession) {
  const timeline = session.history;
  const snapshot = session.snapshot;
  if (!snapshot?.view || timeline.loading || timeline.syncedThrough >= snapshot.revision) return;
  timeline.loading = true;
  renderHistoryControls(session);
  const after = timeline.entries.at(-1)?.revision ?? -1;
  try {
    const { entries } = await api<RoomHistory>(`${roomUrl(session)}/history?after=${after}`, {
      token: session.token, signal: session.controller.signal,
    });
    if (room !== session || session.history !== timeline) return;
    appendHistoryEvents(session, entries);
    timeline.syncedThrough = Math.max(snapshot.revision, entries.at(-1)?.revision ?? -1);
    timeline.error = '';
  } catch (error) {
    if (room !== session || session.history !== timeline) return;
    timeline.error = errorText(error);
  } finally {
    timeline.loading = false;
  }
  renderHistoryControls(session);
  if (!timeline.error) void syncRoomHistory(session);
}

async function fetchHistoryPosition(session: RoomSession, selection: HistorySelection) {
  const request = new AbortController();
  const revision = session.history.entries[selection.index].revision;
  selection.request = request;
  selection.error = undefined;
  renderRoomPosition(session);
  renderHistoryControls(session);
  try {
    selection.position = await api<RoomHistoryPosition>(`${roomUrl(session)}/history/${revision}`, {
      token: session.token, signal: request.signal,
    });
  } catch (error) {
    selection.error = `Could not load this position. ${errorText(error)}`;
  }
  if (room !== session || session.history.selection !== selection || request.signal.aborted) return;
  selection.request = undefined;
  renderRoomPosition(session);
  renderHistoryControls(session);
}

function selectHistoryPosition(session: RoomSession, index: number) {
  const { entries, selection } = session.history;
  if (selection?.index === index || index < 0 || index > entries.length) return;
  selection?.request?.abort();
  if (selection) historyFeed.children[selection.index]?.firstElementChild?.removeAttribute('aria-current');
  resetSelection();
  if (index === entries.length) {
    session.history.selection = undefined;
    if (document.activeElement === returnLive) historySlider.focus();
    renderRoomPosition(session);
    renderHistoryControls(session);
  } else {
    const next = { index };
    session.history.selection = next;
    historyFeed.children[index]?.firstElementChild?.setAttribute('aria-current', 'true');
    void fetchHistoryPosition(session, next);
  }
}

historySlider.addEventListener('input', () => {
  if (room) selectHistoryPosition(room, historySlider.valueAsNumber);
});
historyFeed.addEventListener('click', event => {
  const entry = event.target instanceof Element && event.target.closest<HTMLButtonElement>('.history-event');
  if (room && entry) selectHistoryPosition(room, Number(entry.dataset.index));
});
returnLive.addEventListener('click', () => {
  if (room) selectHistoryPosition(room, room.history.entries.length);
});
retryHistoryPosition.addEventListener('click', () => {
  const selection = room?.history.selection;
  if (room && selection?.error && !selection.request) {
    if (document.activeElement === retryHistoryPosition) historySlider.focus();
    void fetchHistoryPosition(room, selection);
  }
});

function clearHistoryControls() {
  historyPanel.hidden = true;
  historyFeed.replaceChildren();
  board.classList.remove('is-awaiting-position');
  clearLastMoveArrow();
}

function resetNicknameForm() {
  nicknameForm.hidden = true;
  nicknameInput.defaultValue = '';
  nicknameInput.value = '';
  nicknameInput.readOnly = false;
  saveNickname.disabled = false;
  message(nicknameStatus, '');
}

function setRoomToken(session: RoomSession, token: string) {
  if (session.token === token) return;
  session.history.selection?.request?.abort();
  session.history = newTimeline();
  session.token = token;
  session.snapshot = null;
  resetNicknameForm();
  if (boardArea.contains(document.activeElement)) el('room-title').focus();
  resetSelection();
  clearHistoryControls();
  boardStage.hidden = true;
  el('board-empty').hidden = false;
  el('board-placeholder').textContent = 'Refreshing the board…';
}

function showRoomMessage(session: RoomSession) {
  message(el('room-message'), session.actionError || session.refreshError, true);
}

function acceptSnapshot(session: RoomSession, snapshot: RoomSnapshot) {
  if (room !== session || snapshot.id !== session.id) return;
  const before = session.snapshot;
  if (before && before.revision > snapshot.revision) return;
  const positionChanged = !before || before.revision !== snapshot.revision || before.seat !== snapshot.seat;
  const namesChanged = !!before && snapshot.occupied.some((_, index) =>
    (before.nicknames?.[index] ?? null) !== (snapshot.nicknames?.[index] ?? null));
  if (positionChanged || namesChanged) {
    // Keep the current legal-move objects and selection when only room metadata changed.
    session.snapshot = positionChanged ? snapshot : { ...before!, nicknames: snapshot.nicknames };
    renderRoom(session, positionChanged);
    if (namesChanged) {
      updateHistoryEventNames(session);
      if (!positionChanged || session.history.selection) updateBoardSeatNames(session.snapshot);
    }
    if (snapshot.phase === 'finished' && (before?.phase !== 'finished' || before.result !== snapshot.result)) {
      // An already-finished room opens on its final position without replaying the celebration.
      showEnding('room', snapshot.result, before !== null && before.phase !== 'finished');
    }
  }
  void syncRoomHistory(session);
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
        el('board-placeholder').textContent = 'The board is unavailable.';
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
  saveNickname.disabled = true;
  paintSelection();
  try {
    await action(session);
  } catch (error) {
    if (room === session) session.actionError = errorText(error);
  } finally {
    if (room === session) {
      session.busy = false;
      joinButton.disabled = false;
      saveNickname.disabled = false;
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
  setRoomToken(session, token);
  await refreshRoom(session);
}));

nicknameInput.addEventListener('input', () => message(nicknameStatus, ''));
nicknameForm.addEventListener('submit', event => {
  event.preventDefault();
  const session = room;
  const seat = session?.snapshot?.seat;
  const token = session?.token;
  if (!session || session.busy || seat == null || !token) return;
  const rawName = nicknameInput.value;
  const name = rawName.trim();
  if (/[^A-Za-z ]/.test(rawName) || !name || name.length > 32) {
    message(nicknameStatus, 'Use 1–32 characters: letters A–Z or a–z, and spaces.', true);
    nicknameInput.focus();
    return;
  }
  void roomAction(async () => {
    nicknameInput.readOnly = true;
    message(nicknameStatus, 'Saving nickname…');
    try {
      const { nickname } = await api<{ nickname: string }>(`${roomUrl(session)}/nickname`, {
        body: { nickname: rawName }, token, signal: session.controller.signal,
      });
      const current = session.snapshot;
      if (room !== session || session.token !== token || current?.seat !== seat) return;
      const nicknames = current.occupied.map((_, index) =>
        index === seat ? nickname : current.nicknames?.[index] ?? null);
      nicknameInput.value = nickname;
      acceptSnapshot(session, { ...current, nicknames });
      message(nicknameStatus, 'Nickname saved.');
    } catch (error) {
      if (room === session && session.token === token) message(nicknameStatus, errorText(error), true);
    } finally {
      if (room === session && session.token === token) nicknameInput.readOnly = false;
    }
  });
});

function sendMove(move: Move) {
  const session = draft;
  if (session?.snapshot) {
    const { players } = session.snapshot;
    void draftAction(session, 'testError', () => submitDraftTest(session, players, move));
    return;
  }
  const snapshot = room?.snapshot;
  if (!snapshot || room?.history.selection) return;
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
  const route = currentRoute();
  const id = route?.kind === 'rooms' ? route.id : null;
  const draftId = route?.kind === 'drafts' ? route.id : null;
  const variantId = route?.kind === 'variants' ? route.id : null;
  const previousVariant = selectedVariant?.id ?? null;
  if ((room?.id ?? null) === id && (draft?.id ?? null) === draftId && previousVariant === variantId) return;
  if (room) {
    clearTimeout(room.timer);
    room.controller.abort();
    room.history.selection?.request?.abort();
  }
  if (draft) {
    clearTimeout(draft.timer);
    draft.controller.abort();
  }
  resetSelection();
  clearHistoryControls();
  resetNicknameForm();
  clearEnding();
  el('ending-share-status').textContent = '';
  keyboardCell = 0;
  room = null;
  draft = null;
  selectedVariant = variantId === null ? null : { id: variantId };
  home.hidden = id !== null || draftId !== null || variantId !== null;
  roomPanel.hidden = id === null;
  draftPanel.hidden = draftId === null;
  variantPanel.hidden = variantId === null;
  clearVariantPreview();
  variantDetails.hidden = true;
  message(variantRoomStatus, '');
  forkVariantForm.reset();
  forkVariantForm.hidden = true;
  forkVariantFields.disabled = variantId !== null && pendingForks.has(variantId);
  reviseVariant.setAttribute('aria-expanded', 'false');
  message(forkVariantStatus, '');
  if (selectedVariant) {
    renderVariant();
    if (focus) variantHeading.focus();
    return;
  }
  if (draftId !== null) {
    const session: DraftSession = {
      id: draftId, token: draftToken(draftId), controller: new AbortController(), state: null,
      snapshot: null, busy: false, retry: false, autoTest: false, syncError: '', actionError: '', testError: '',
    };
    draft = session;
    el('draft-activity').hidden = true;
    el('draft-game').append(boardArea);
    editDraftPrompt.value = '';
    testCount.replaceChildren();
    void refreshDraft(session);
    if (focus) el('draft-title').focus();
    return;
  }
  if (id === null) {
    if (focus) {
      if (previousVariant === null) {
        el('home-title').focus();
      } else {
        const path = routePath('variants', previousVariant);
        const title = Array.from(variants.querySelectorAll('a')).find(link => link.pathname === path);
        (title ?? el('library-title')).focus();
      }
    }
    return;
  }
  const session: RoomSession = {
    id, token: roomToken(id), controller: new AbortController(), snapshot: null, history: newTimeline(),
    busy: false, mutation: 0, actionError: '', refreshError: '',
  };
  room = session;
  el('room-layout').prepend(boardArea);
  el('room-title').textContent = 'Game room';
  el('room-phase').textContent = 'Connecting to the room…';
  el('room-identity').hidden = true;
  el('board-placeholder').textContent = 'Opening the room…';
  el('board-empty').hidden = false;
  boardStage.hidden = true;
  el('room-details').hidden = true;
  el('room-link-field').hidden = true;
  el<HTMLInputElement>('room-link').value = new URL(routePath('rooms', id), location.origin).href;
  joinButton.disabled = false;
  message(el('room-message'), '');
  message(el('share-status'), '');
  if (focus) el('room-title').focus();
  void pollRoom(session);
}

type RouteKind = 'rooms' | 'drafts' | 'variants';

function routePath(kind: RouteKind, id: string) {
  return `/${kind}/${encodeURIComponent(id)}`;
}

function currentRoute(): { kind: RouteKind; id: string } | null {
  let path: string;
  try { path = decodeURIComponent(location.pathname); } catch { return null; }
  const match = /^\/(variants|rooms|drafts)\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  return match ? { kind: match[1] as RouteKind, id: match[2] } : null;
}

function navigate(path: string, focusTarget?: HTMLElement) {
  if (location.pathname === path) return;
  history.pushState(null, '', path);
  applyRoute(!focusTarget);
  focusTarget?.focus();
}

window.addEventListener('popstate', () => applyRoute(!location.hash));
window.addEventListener('storage', event => {
  if (event.key === recentDraftKey) {
    recentDraft = event.newValue;
    updateResumeDraft();
  }
  const session = room;
  if (!session || event.key !== tokenKey(session.id) || !event.newValue || event.newValue === session.token) return;
  setRoomToken(session, event.newValue);
  void refreshRoom(session);
});
document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-route]') : null;
  if (!link?.hasAttribute('href')) return;
  event.preventDefault();
  const focusTarget = link.id === 'published-library' || link.id === 'ending-library' ? el('library-title') : undefined;
  navigate(link.pathname, focusTarget);
});
async function copyRoomLink(status: HTMLElement) {
  const session = room;
  if (!session) return;
  const input = el<HTMLInputElement>('room-link');
  try {
    await navigator.clipboard.writeText(input.value);
    if (room === session) message(status, 'Room link copied.');
  } catch {
    if (room !== session) return;
    status.textContent = '';
    el('room-link-field').hidden = false;
    input.focus();
    input.select();
    message(el('share-status'), 'Copy the selected room link to share it.');
  }
}
shareButton.addEventListener('click', () => void copyRoomLink(el('share-status')));
el('copy-finished-room').addEventListener('click', () => void copyRoomLink(el('ending-share-status')));

function renderRoom(session: RoomSession, positionChanged: boolean) {
  const snapshot = session.snapshot!;
  const { seat, turn, occupied, phase } = snapshot;
  el('room-title').textContent = snapshot.title;
  const count = occupied.filter(Boolean).length;
  const remaining = snapshot.players - count;
  message(el('room-phase'), phase === 'lobby'
    ? `Waiting for ${remaining} more ${remaining === 1 ? 'player' : 'players'}`
    : phase === 'finished' ? ''
      : seat === turn ? 'Your turn' : `${seatName(snapshot, turn)} to move`);
  message(el('room-identity'), seat === null ? 'Watching' : `You're ${seatName(snapshot, seat)}`);
  nicknameForm.hidden = seat === null;
  if (seat !== null) {
    const nickname = snapshot.nicknames?.[seat] ?? '';
    if (nicknameInput.defaultValue !== nickname) {
      const pristine = nicknameInput.value === nicknameInput.defaultValue;
      nicknameInput.defaultValue = nickname;
      if (pristine) nicknameInput.value = nickname;
    }
  }
  el('room-details').hidden = false;
  renderRules(el('room-rules'), snapshot.rules);
  const rows = occupied.map((filled, index) => {
    const row = document.createElement('li');
    row.className = 'seat';
    row.dataset.seat = String(index);
    row.classList.toggle('is-occupied', filled);
    row.classList.toggle('is-turn', phase === 'playing' && index === turn);
    const player = document.createElement('span');
    player.className = 'seat-name';
    player.textContent = seatName(snapshot, index);
    const note = document.createElement('span');
    note.className = 'seat-note';
    const labels = filled ? [] : ['Open seat'];
    if (index === seat) labels.push('You');
    if (phase === 'playing' && turn === index) labels.push('To move');
    note.textContent = labels.join(' · ') || 'Joined';
    row.append(player, note);
    return row;
  });
  const joining = document.activeElement === joinButton;
  const lostBoardFocus = choices.contains(document.activeElement) || document.activeElement === cancelButton;
  el('seats').replaceChildren(...rows);
  joinButton.hidden = seat !== null || phase !== 'lobby' || count >= snapshot.players;
  if (joining && joinButton.hidden) el('room-title').focus();
  if (positionChanged && !session.history.selection) {
    renderRoomPosition(session);
    if (lostBoardFocus && !boardStage.hidden) squares[keyboardCell]?.focus();
  }
  renderHistoryControls(session);
}

function renderRoomPosition(session: RoomSession) {
  const snapshot = session.snapshot!;
  const selection = session.history.selection;
  const position = selection ? selection.position : snapshot;
  const view = position?.view;
  // Keep the slider in place while its request is pending. Never show an unrelated board as the chosen position.
  board.classList.toggle('is-awaiting-position', !!selection && !view);
  if (!view) clearLastMoveArrow();
  if (selection && !view) {
    paintSelection();
    return;
  }
  resetSelection();
  boardStage.hidden = !view;
  el('board-empty').hidden = !!view;
  if (view) renderBoard(view, selection ? 'historical' : snapshot.phase === 'finished' ? 'final' : 'live', position?.lastMove);
  else el('board-placeholder').textContent = snapshot.phase === 'finished' ? 'The final board is unavailable.'
    : 'The game starts when all seats are filled.';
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

type BoardMarker = NonNullable<BoardView['markers']>[number];

function squareLabel(
  name: string, piece: BoardView['pieces'][number] | undefined, blocked: boolean,
  marker: BoardMarker | undefined, snapshot?: RoomSnapshot | null,
) {
  const label = piece ? `${seatName(snapshot, piece.seat)} ${piece.label}` : blocked ? 'blocked' : 'empty';
  return marker ? `${name}, ${label}, marker: ${marker.label}` : `${name}, ${label}`;
}

function fillSquare(
  square: HTMLElement, view: BoardView, cell: Cell, piece: BoardView['pieces'][number] | undefined,
  blocked: boolean, marker: BoardMarker | undefined,
  snapshot?: RoomSnapshot | null,
) {
  const x = cell % view.width;
  const y = Math.floor(cell / view.width);
  const name = coord(view, cell);
  square.className = 'square';
  square.dataset.cell = String(cell);
  square.classList.toggle('dark', (x + y) % 2 === 1);
  square.classList.toggle('blocked', blocked);
  if (piece) square.append(pieceNode(piece));
  if (x === 0) square.append(coordinateMark('rank', String(view.height - y)));
  if (y === view.height - 1) square.append(coordinateMark('file', name[0]));
  if (marker) {
    const badge = document.createElement('span');
    badge.className = 'board-marker';
    badge.dataset.color = marker.color;
    badge.setAttribute('aria-hidden', 'true');
    square.append(badge);
    square.title = marker.label;
  }
  return squareLabel(name, piece, blocked, marker, snapshot);
}

function renderVariantPreview(view: BoardView, players: string) {
  const pieces = new Map(view.pieces.map(piece => [piece.cell, piece]));
  const blocked = new Set(view.blocked);
  const markers = new Map(view.markers?.map(marker => [marker.cell, marker]));
  variantPreviewBoard.style.setProperty('--columns', String(view.width));
  variantPreviewBoard.style.setProperty('--rows', String(view.height));
  variantPreviewBoard.setAttribute('aria-label', `Starting board for ${players} players, ${view.width} columns by ${view.height} rows`);
  const rows = document.createDocumentFragment();
  for (let y = 0; y < view.height; y++) {
    const row = document.createElement('div');
    row.className = 'board-grid';
    row.setAttribute('role', 'row');
    for (let x = 0; x < view.width; x++) {
      const cell = y * view.width + x;
      const square = document.createElement('div');
      square.setAttribute('role', 'cell');
      const label = document.createElement('span');
      label.className = 'square-label';
      label.textContent = fillSquare(square, view, cell, pieces.get(cell), blocked.has(cell), markers.get(cell));
      square.append(label);
      row.append(square);
    }
    rows.append(row);
  }
  variantPreviewBoard.replaceChildren(rows);
}

function clearLastMoveArrow() {
  board.querySelector('.last-move-arrow')?.remove();
}

function lastMoveArrow(view: BoardView, { from, to }: NonNullable<RoomSnapshot['lastMove']>) {
  if (from === to) return;
  const x = from % view.width + 0.5;
  const y = Math.floor(from / view.width) + 0.5;
  const dx = to % view.width + 0.5 - x;
  const dy = Math.floor(to / view.width) + 0.5 - y;
  // Stop short of the destination center so the arriving piece doesn't cover the arrowhead.
  const tip = Math.hypot(dx, dy) - 0.48;
  const neck = tip - 0.25;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.classList.add('last-move-arrow');
  svg.setAttribute('viewBox', `0 0 ${view.width} ${view.height}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('d', `M0 -.07 H${neck} V-.18 L${tip} 0 L${neck} .18 V.07 H0 Z`);
  path.setAttribute('transform', `translate(${x} ${y}) rotate(${angle})`);
  svg.append(path);
  return svg;
}

function renderBoard(view: BoardView, kind: 'historical' | 'final' | 'live', lastMove?: RoomSnapshot['lastMove']) {
  const snapshot = room?.snapshot;
  const focused = document.activeElement instanceof HTMLElement && board.contains(document.activeElement);
  const pieces = new Map(view.pieces.map(piece => [piece.cell, piece]));
  const blocked = new Set(view.blocked);
  const markers = new Map(view.markers?.map(marker => [marker.cell, marker]));
  boardStage.style.setProperty('--columns', String(view.width));
  boardStage.style.setProperty('--rows', String(view.height));
  const title = kind === 'final' ? 'Final' : kind === 'historical' ? 'Historical' : 'Game';
  board.setAttribute('aria-label', `${title} board, ${view.width} columns by ${view.height} rows`);
  board.setAttribute('aria-description', kind === 'live'
    ? 'Use the arrow keys to navigate, Enter to select a square, and Escape to cancel a move.'
    : 'Use the arrow keys to explore this position.');
  keyboardCell = Math.min(keyboardCell, view.width * view.height - 1);
  const cells = document.createDocumentFragment();
  squares = [];
  for (let cell = 0; cell < view.width * view.height; cell++) {
    const square = document.createElement('button');
    square.type = 'button';
    square.tabIndex = cell === keyboardCell ? 0 : -1;
    if (kind !== 'live') square.setAttribute('aria-disabled', 'true');
    square.dataset.label = fillSquare(square, view, cell, pieces.get(cell), blocked.has(cell), markers.get(cell), snapshot);
    if (kind === 'historical') square.setAttribute('aria-label', square.dataset.label);
    cells.append(square);
    squares.push(square);
  }
  const arrow = lastMove && lastMoveArrow(view, lastMove);
  if (arrow) cells.append(arrow);
  board.replaceChildren(cells);
  paintSelection();
  if (focused) squares[keyboardCell].focus({ preventScroll: true });
}

function updateBoardSeatNames(snapshot: RoomSnapshot) {
  const view = displayedBoard();
  if (!view) return;
  const markers = new Map(view.markers?.map(marker => [marker.cell, marker]));
  for (const piece of view.pieces) {
    const square = squares[piece.cell];
    const label = squareLabel(coord(view, piece.cell), piece, false, markers.get(piece.cell), snapshot);
    square.dataset.label = label;
    if (room?.history.selection) square.setAttribute('aria-label', label);
  }
  paintSelection();
}

function coordinateMark(kind: 'file' | 'rank', text: string) {
  const mark = document.createElement('span');
  mark.className = kind;
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = text;
  return mark;
}

function boardBusy() {
  return room?.busy || draft?.busy || !!draft?.syncError || draft?.state?.status === 'running';
}

function legalMoves() {
  const snapshot = activeSnapshot();
  return !room?.history.selection && !boardBusy() && snapshot?.phase === 'playing' && snapshot.seat === snapshot.turn
    ? snapshot.moves : [];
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
  const snapshot = activeSnapshot();
  if (!snapshot?.view) return;
  const selected = room?.history.selection;
  const finalLabel = el('final-board-label');
  const instructionLabel = el('board-instruction');
  cancelButton.hidden = source === null;
  if (selected) {
    finalLabel.hidden = true;
    const position = selected.position;
    const summary = position
      ? [position.result !== null ? `Game over: ${position.result}` : `${seatName(snapshot, position.turn)} to move.`,
          position.view.status === position.result ? '' : position.view.status].filter(Boolean).join(' ')
      : selected.error ? 'Historical board unavailable.' : 'Loading historical board…';
    message(instructionLabel, summary);
    return;
  }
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
  if (snapshot.phase === 'finished') {
    const status = snapshot.view.status;
    message(instructionLabel, '');
    message(finalLabel, status && status !== snapshot.result ? `Final board · ${status}` : 'Final board');
    return;
  }
  finalLabel.hidden = true;
  const instruction = boardBusy() ? (draft ? 'Playtest paused…' : 'Updating the room…')
    : offered.length ? 'Choose a move from the options.'
      : destination !== null ? 'Choose a highlighted target to finish the move.'
        : source !== null ? 'Pick a highlighted square.'
          : moves.length ? 'Select a piece or drag it to a square.'
            : snapshot.phase === 'playing' && snapshot.seat === snapshot.turn ? 'No legal moves.' : '';
  message(instructionLabel, [instruction, snapshot.view.status].filter(Boolean).join(' '));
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
  const view = displayedBoard();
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
    const view = displayedBoard();
    if (view) {
      for (const piece of view.pieces) {
        if (art.has(piece.art)) squares[piece.cell]?.querySelector('.piece')?.replaceWith(pieceNode(piece));
      }
    }
    if (variantPreviewView) {
      for (const piece of variantPreviewView.pieces) {
        if (art.has(piece.art)) {
          variantPreviewBoard.querySelector(`[data-cell="${piece.cell}"] .piece`)?.replaceWith(pieceNode(piece));
        }
      }
    }
  } catch { /* The board remains playable with text pieces. */ }
}

updateResumeDraft();
applyRoute();
void loadGallery();
void loadArt();
