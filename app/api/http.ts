import { isIP } from 'node:net';
import { problem } from '../../src/problem.ts';

const MAX_JSON_BYTES = 65_536;
const JSON_TYPE = 'application/json; charset=utf-8';

export function json(body: unknown, status = 200, cache = 'no-store') {
  return Response.json(body, { status, headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': cache } });
}

export function errorResponse(error: unknown, head: boolean) {
  const code = error instanceof Error && 'status' in error ? Number(error.status) : 500;
  const status = Number.isInteger(code) && code >= 400 && code < 600 ? code : 500;
  const message = status !== 500 && error instanceof Error ? error.message : 'Server could not complete the request.';
  const response = head
    ? new Response(null, { status, headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store' } })
    : json({ error: message }, status);
  const retryAfter = status === 429 && error instanceof Error && 'retryAfter' in error ? error.retryAfter : undefined;
  if (typeof retryAfter === 'number' && Number.isSafeInteger(retryAfter) && retryAfter > 0) {
    response.headers.set('Retry-After', String(retryAfter));
  }
  return response;
}

function loopbackListener() {
  const bind = process.env.CHESS_FORGE_BIND_HOST;
  return bind === '127.0.0.1' || bind === '::1' || bind === '::ffff:127.0.0.1';
}

export function generationClientIp(request: Request) {
  const unknown = 'unknown';
  if (!loopbackListener()) return unknown;

  // Directly facing Caddy replaces X-Forwarded-For with its connection peer.
  // Next can synthesize a loopback value from its socket if the header is absent.
  const raw = request.headers.get('x-forwarded-for') ?? '';
  const family = isIP(raw);
  let ip = raw;
  if (family === 6) {
    const zone = raw.indexOf('%');
    const address = zone < 0 ? raw : raw.slice(0, zone);
    ip = new URL(`http://[${address}]/`).hostname.slice(1, -1);
    const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(ip);
    if (mapped) {
      const high = Number.parseInt(mapped[1]!, 16);
      const low = Number.parseInt(mapped[2]!, 16);
      ip = `${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`;
    }
  }
  return family === 0 || ip === '::1' || ip.startsWith('127.') ? unknown : ip;
}

export function requireSameOrigin(request: Request) {
  const { headers } = request;
  const site = headers.get('sec-fetch-site');
  if (site === 'same-site' || site === 'cross-site') throw problem(403, 'Cross-site request denied.');
  const origin = headers.get('origin');
  const referrer = headers.get('referer');
  if (origin === null && referrer === null) return;

  // Next may construct request.url from forwarded headers. Use the actual Host
  // and trust a forwarded scheme only on the loopback listener behind Caddy.
  const forwarded = headers.get('x-forwarded-proto');
  const protocol = loopbackListener() && forwarded === 'https' ? 'https:' : 'http:';
  const host = headers.get('host');
  if (host !== null) {
    try {
      const expected = new URL(`${protocol}//${host}`).origin;
      if (origin !== null ? origin === expected : referrer !== null && new URL(referrer).origin === expected) return;
    } catch { /* Invalid origin/referrer or Host. */ }
  }
  throw problem(403, 'Cross-site request denied.');
}

export function bearerToken(request: Request) {
  return /^Bearer ([^\s]{1,256})$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
}

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    throw problem(415, 'Use application/json.');
  }
  if (Number(request.headers.get('content-length')) > MAX_JSON_BYTES) {
    throw problem(413, 'Request too large.');
  }
  if (!request.body) throw problem(400, 'Invalid JSON.');

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let length = 0;
  let body: unknown;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      // Canceling the wrapped Node request can tear down the socket before 413 is sent.
      if (length > MAX_JSON_BYTES) break;
      text += decoder.decode(value, { stream: true });
    }
    if (length <= MAX_JSON_BYTES) body = JSON.parse(text + decoder.decode());
  } catch {
    throw problem(400, 'Invalid JSON.');
  } finally {
    reader.releaseLock();
  }
  if (length > MAX_JSON_BYTES) throw problem(413, 'Request too large.');
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw problem(400, 'Expected a JSON object.');
  return body as Record<string, unknown>;
}
