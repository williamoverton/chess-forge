import type { GenerationView, Move, RoomSnapshot } from '../../../shared/protocol';
import { api, ApiError, draftToken, errorText } from '../../lib/browser';

export interface DraftSessionView {
  token?: string;
  generation: GenerationView | null;
  snapshot: RoomSnapshot | null;
  players: number;
  busy: boolean;
  syncError: string;
  actionError: string;
  testError: string;
  prompt: string;
}

export interface DraftSession {
  refresh(): Promise<void>;
  startTest(players: number): Promise<void>;
  move(move: Move): Promise<void>;
  revise(): Promise<void>;
  publish(): Promise<void>;
  setPrompt(prompt: string): void;
  close(): void;
}

export const initialDraftView: DraftSessionView = {
  generation: null, snapshot: null, players: 2, busy: false,
  syncError: '', actionError: '', testError: '', prompt: '',
};

const inaccessible = (error: unknown) => error instanceof ApiError && [401, 403, 404].includes(error.status);
const ambiguous = (error: unknown) => !(error instanceof ApiError) || error.status >= 500;

export function openDraftSession(id: string, render: (view: DraftSessionView) => void): DraftSession {
  const url = `/api/generations/${encodeURIComponent(id)}`;
  const controller = new AbortController();
  const { signal } = controller;
  const view = { ...initialDraftView, token: draftToken(id) };
  let timer: number | undefined;
  let retry = false;
  let autoTest = false;
  let pendingRevision: number | undefined;

  function update() {
    if (!signal.aborted) render({ ...view });
  }

  function request<T>(suffix: string, body?: object) {
    return api<T>(`${url}${suffix}`, { body, token: view.token, signal });
  }

  async function read() {
    if (!view.token) {
      view.syncError = 'This browser does not have access to the private draft. Open it in the browser where you started it.';
      return;
    }
    try {
      const next = await request<GenerationView>('');
      if (signal.aborted) return;
      const previous = view.generation?.draft;
      if (next.draft && next.draft.revision !== previous?.revision) {
        if (!previous || !next.draft.counts.includes(view.players)) view.players = next.draft.counts[0]!;
        view.snapshot = null;
        view.testError = '';
        autoTest = true;
      } else if (!next.draft) {
        view.snapshot = null;
        autoTest = false;
      }
      if (pendingRevision !== undefined && next.status !== 'running') {
        if (next.status === 'done' && next.draft && next.draft.revision !== pendingRevision) view.prompt = '';
        pendingRevision = undefined;
      }
      view.generation = next;
      view.syncError = '';
      retry = false;
    } catch (error) {
      if (signal.aborted) return;
      view.syncError = errorText(error);
      retry = ambiguous(error);
      if (inaccessible(error)) {
        view.generation = null;
        view.snapshot = null;
      }
    }
  }

  function settle() {
    if (signal.aborted) return;
    view.busy = false;
    if (retry || (!view.syncError && view.generation?.status === 'running')) {
      timer = window.setTimeout(() => void refresh(), 1500);
    } else if (!view.syncError && autoTest) {
      autoTest = false;
      void startTest(view.players);
      return;
    }
    update();
  }

  async function refresh() {
    if (signal.aborted || view.busy) return;
    window.clearTimeout(timer);
    view.busy = true;
    update();
    await read();
    settle();
  }

  async function act(channel: 'actionError' | 'testError', action: () => Promise<void>) {
    if (signal.aborted || view.busy || view.syncError || view.generation?.status === 'running') return;
    window.clearTimeout(timer);
    view.busy = true;
    view[channel] = '';
    update();
    try {
      await action();
    } catch (error) {
      if (signal.aborted) return;
      const conflict = error instanceof ApiError && error.status === 409;
      view[channel] = errorText(error);
      if (channel === 'testError' && (conflict || ambiguous(error))) {
        view.snapshot = null;
        view.testError += ' Start a new playtest to continue.';
      }
      if (conflict || inaccessible(error) || (channel === 'actionError' && ambiguous(error))) await read();
      if (conflict && channel === 'actionError' && !view.syncError) {
        view.actionError += ' Check the updated draft and try again.';
      }
    } finally {
      settle();
    }
  }

  async function startTest(players: number) {
    const revision = view.generation?.draft?.revision;
    if (revision === undefined) return;
    await act('testError', async () => {
      view.players = players;
      view.snapshot = null;
      update();
      view.snapshot = await request<RoomSnapshot>('/test', { revision, players, action: 'start' });
    });
  }

  async function move(move: Move) {
    const revision = view.generation?.draft?.revision;
    const snapshot = view.snapshot;
    if (revision === undefined || snapshot?.phase !== 'playing') return;
    await act('testError', async () => {
      view.snapshot = await request<RoomSnapshot>('/test', {
        revision, players: snapshot.players, action: 'move', id: move.id, testRevision: snapshot.revision,
      });
    });
  }

  async function revise() {
    const info = view.generation?.draft;
    if (!info) return;
    const prompt = view.prompt.trim();
    if (!prompt) {
      view.actionError = 'Tell the AI what you want to change.';
      update();
      return;
    }
    await act('actionError', async () => {
      const { runId } = await request<{ runId: string }>('/edit', { revision: info.revision, prompt });
      pendingRevision = info.revision;
      view.generation = { status: 'running', draft: info, runId, prompt };
    });
  }

  async function publish() {
    const generation = view.generation;
    const info = generation?.draft;
    if (!generation || !info || info.publishedId) return;
    await act('actionError', async () => {
      const { variantId } = await request<{ variantId: string }>('/publish', { revision: info.revision });
      view.generation = { ...generation, draft: { ...info, publishedId: variantId } };
    });
  }

  void refresh();
  return {
    refresh, startTest, move, revise, publish,
    setPrompt(prompt: string) {
      view.prompt = prompt;
      update();
    },
    close() {
      controller.abort();
      window.clearTimeout(timer);
    },
  };
}
