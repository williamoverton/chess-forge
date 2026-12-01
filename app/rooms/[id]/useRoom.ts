'use client';

import { useEffect, useRef, useState } from 'react';
import type { Move, RoomHistory, RoomHistoryEntry, RoomSnapshot } from '../../../shared/protocol';
import { api, ApiError, errorText, rememberToken, roomToken } from '../../lib/browser';

interface RoomState {
  snapshot: RoomSnapshot | null;
  entries: RoomHistoryEntry[];
  token?: string;
  busy: boolean;
  missing: boolean;
  connecting: boolean;
  refreshError: string;
  actionError: string;
  historyLoading: boolean;
  historyError: string;
  celebrate: boolean;
}

interface Actions {
  join(): void;
  move(move: Move, revision: number): void;
  rename(name: string): Promise<boolean>;
  reconnect(): void;
}

const initial: RoomState = {
  snapshot: null, entries: [], busy: false, missing: false, connecting: true,
  refreshError: '', actionError: '', historyLoading: false, historyError: '', celebrate: false,
};

export function seatName(snapshot: RoomSnapshot, seat: number) {
  return snapshot.nicknames?.[seat] ?? `Player ${seat + 1}`;
}

function openRoom(id: string, base: string, token: string | undefined, setState: (state: RoomState) => void) {
  let state = { ...initial, token };
  let controller = new AbortController();
  let timer: number | undefined;
  let mutation = 0;
  let syncedThrough = -1;
  let polling = false;

  function update(patch: Partial<RoomState>) {
    state = { ...state, ...patch };
    setState(state);
  }

  async function syncHistory() {
    const current = state.snapshot;
    if (!current?.view || state.historyLoading || syncedThrough >= current.revision) return;
    const signal = controller.signal;
    update({ historyLoading: true });
    try {
      const after = state.entries.at(-1)?.revision ?? -1;
      const { entries } = await api<RoomHistory>(`${base}/history?after=${after}`, { token: state.token, signal });
      if (signal.aborted) return;
      syncedThrough = Math.max(current.revision, entries.at(-1)?.revision ?? -1);
      update({ entries: entries.length ? [...state.entries, ...entries] : state.entries, historyLoading: false, historyError: '' });
      void syncHistory();
    } catch (error) {
      if (!signal.aborted) update({ historyLoading: false, historyError: errorText(error) });
    }
  }

  function accept(snapshot: RoomSnapshot) {
    if (snapshot.id !== id) return;
    const before = state.snapshot;
    if (before && before.revision > snapshot.revision) return;
    if (!before || before.revision !== snapshot.revision || before.seat !== snapshot.seat) {
      update({ snapshot, celebrate: !!before && before.phase !== 'finished' && snapshot.phase === 'finished' });
    } else if (snapshot.occupied.some((_, seat) => (before.nicknames?.[seat] ?? null) !== (snapshot.nicknames?.[seat] ?? null))) {
      update({ snapshot: { ...before, nicknames: snapshot.nicknames } });
    }
    void syncHistory();
  }

  async function poll() {
    if (polling) return;
    polling = true;
    const signal = controller.signal;
    const version = mutation;
    try {
      if (!state.busy) {
        const snapshot = await api<RoomSnapshot>(base, { token: state.token, signal });
        if (signal.aborted || version !== mutation) return;
        if (state.connecting || state.refreshError || state.missing) {
          update({ connecting: false, missing: false, refreshError: '' });
        }
        accept(snapshot);
      }
    } catch (error) {
      if (!signal.aborted && version === mutation && !state.busy) {
        update({ connecting: false, refreshError: errorText(error), missing: error instanceof ApiError && error.status === 404 });
      }
    } finally {
      if (!signal.aborted) {
        polling = false;
        if (!state.missing) timer = window.setTimeout(() => void poll(), 1_500);
      }
    }
  }

  function switchToken(next: string) {
    if (next === state.token) return;
    controller.abort();
    controller = new AbortController();
    clearTimeout(timer);
    polling = false;
    syncedThrough = -1;
    update({ ...initial, token: next });
    void poll();
  }

  async function act(action: (options: { token?: string; signal: AbortSignal }) => Promise<void>) {
    if (state.busy) return false;
    ++mutation;
    update({ busy: true, actionError: '' });
    const signal = controller.signal;
    try {
      await action({ token: state.token, signal });
      return true;
    } catch (error) {
      if (!signal.aborted) update({ actionError: errorText(error) });
      return false;
    } finally {
      if (!signal.aborted) update({ busy: false });
    }
  }

  const actions: Actions = {
    join() {
      if (state.snapshot?.phase !== 'lobby' || state.snapshot.seat !== null) return;
      void act(async options => {
        // Once reserved, the seat credential must be saved even if this screen was closed.
        const { token } = await api<{ token: string }>(`${base}/join`, { token: options.token, body: {} });
        rememberToken(id, token);
        if (!options.signal.aborted) switchToken(token);
      });
    },
    move(move, revision) {
      const snapshot = state.snapshot;
      if (!snapshot || snapshot.phase !== 'playing' || snapshot.seat !== snapshot.turn || revision !== snapshot.revision) return;
      void act(async options => {
        const next = await api<RoomSnapshot>(`${base}/move`, { ...options, body: { revision, id: move.id } });
        if (!options.signal.aborted) accept(next);
      });
    },
    rename(name) {
      const seat = state.snapshot?.seat;
      if (seat == null || !state.token) return Promise.resolve(false);
      return act(async options => {
        const { nickname } = await api<{ nickname: string }>(`${base}/nickname`, { ...options, body: { nickname: name } });
        const current = state.snapshot;
        if (options.signal.aborted || current?.seat !== seat) return;
        const nicknames = current.occupied.map((_, index) => index === seat ? nickname : current.nicknames?.[index] ?? null);
        accept({ ...current, nicknames });
      });
    },
    reconnect() {
      clearTimeout(timer);
      if (state.missing) update({ connecting: true, missing: false, refreshError: '' });
      void poll();
    },
  };

  function restore(event: StorageEvent) {
    if (event.key === `variant-forge:room:${id}` && event.newValue) switchToken(event.newValue);
  }

  update({});
  window.addEventListener('storage', restore);
  void poll();
  return {
    actions,
    close() {
      window.removeEventListener('storage', restore);
      controller.abort();
      clearTimeout(timer);
    },
  };
}

export function useRoom(id: string) {
  const base = `/api/rooms/${encodeURIComponent(id)}`;
  const [state, setState] = useState(initial);
  const actions = useRef<Actions>(null);
  useEffect(() => {
    const session = openRoom(id, base, roomToken(id), setState);
    actions.current = session.actions;
    return () => {
      actions.current = null;
      session.close();
    };
  }, [id, base]);
  return { state, actions, base };
}
