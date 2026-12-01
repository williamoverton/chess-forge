export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function api<T>(url: string, { body, token, signal }: {
  body?: object;
  token?: string;
  signal?: AbortSignal;
} = {}): Promise<T> {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, {
    headers,
    signal,
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(typeof data?.error === 'string' ? data.error : "The server didn't send a usable response.", response.status);
  }
  return data as T;
}

export function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : "Couldn't reach the server. Check your connection.";
}

const credentials = new Map<string, string>();

function readCredential(key: string): string | undefined {
  try { return window.localStorage.getItem(key) ?? credentials.get(key); }
  catch { return credentials.get(key); }
}

function saveCredential(key: string, token: string) {
  credentials.set(key, token);
  try { window.localStorage.setItem(key, token); }
  catch { /* Keep credentials available to client-side navigation. */ }
}

export function roomToken(id: string): string | undefined {
  return readCredential(`variant-forge:room:${id}`);
}

export function rememberToken(id: string, token: string) {
  saveCredential(`variant-forge:room:${id}`, token);
}

export function draftToken(id: string): string | undefined {
  return readCredential(`variant-forge:draft:${id}`);
}

export function rememberDraft(id: string, token: string) {
  saveCredential(`variant-forge:draft:${id}`, token);
}

export function downloadRules(markdown: string) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'RULES.md';
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
