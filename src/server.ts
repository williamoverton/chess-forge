import { serve, type Http2Bindings, type HttpBindings } from '@hono/node-server';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { art } from './art.ts';
import { roomRequest } from './rooms.ts';
import { gallery, generationEvents, generationStatus, problem, startGeneration, forkVariant, editGeneration, publishGeneration, publishedRulebook } from './generations.ts';
import { playtest } from './playtest.ts';
import { publishedPreview } from './preview.ts';

type AppEnv = { Bindings: HttpBindings | Http2Bindings };

const app = new Hono<AppEnv>({ getPath: req => new URL(req.url).pathname });
const root = await realpath(new URL('../public/', import.meta.url));
const catalog = JSON.stringify(art);
const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8' };
const pageCsp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const svgCsp = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'";
const publicFiles: Record<string, true> = {
  '/index.html': true, '/main.js': true, '/style.css': true, '/endgame.css': true,
  '/art/CREDITS.md': true, '/art/gallery-index.json': true,
};
const artFiles = /^\/art\/(?:sets\/[a-z0-9_-]+\/(?:LICENSE|manifest\.json|[A-Za-z0-9_+.-]+\.svg)|licenses\/[A-Za-z0-9_.-]+\.(?:txt|html))$/;
const mime: Record<string, string> = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.json': 'application/json',
};

function isSameOrigin(c: Context<AppEnv>) {
  const site = c.req.header('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') return false;
  const origin = c.req.header('origin');
  const referrer = c.req.header('referer');
  if (origin === undefined && referrer === undefined) return true;

  const { incoming } = c.env;
  const remote = incoming.socket.remoteAddress;
  const forwardedProto = c.req.header('x-forwarded-proto');
  const url = new URL(c.req.url);
  // The documented Caddy deployment is on loopback and preserves Host.
  const localProxy = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  const protocol = localProxy && (forwardedProto === 'http' || forwardedProto === 'https')
    ? `${forwardedProto}:` : url.protocol;
  const expected = new URL(`${protocol}//${c.req.header('host') ?? url.host}`).origin;
  if (origin !== undefined) return origin === expected;
  try { return new URL(referrer!).origin === expected; } catch { return false; }
}

app.use('*', async (c, next) => {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Content-Security-Policy', pageCsp);
  if (c.req.path.startsWith('/api/')) {
    c.header('Cache-Control', 'no-store');
    if (c.req.method === 'POST' && !isSameOrigin(c)) throw problem(403, 'Cross-site request denied.');
    // Hono routes HEAD through GET, but API resources were GET/POST only.
    if (c.req.method === 'HEAD') return c.notFound();
  }
  await next();
});

app.onError((error, c) => {
  const code = 'status' in error ? Number(error.status) : 500;
  const status = (Number.isInteger(code) && code >= 400 && code < 600 ? code : 500) as ContentfulStatusCode;
  return c.json({ error: status === 500 ? 'Server could not complete the request.' : error.message }, status, jsonHeaders);
});

app.notFound(c => {
  const path = c.req.path;
  const isRoomRoute = (c.req.method === 'GET' || c.req.method === 'POST') &&
    (path === '/api/rooms' || path.startsWith('/api/rooms/'));
  const error = isRoomRoute ? 'Room route not found.' : path.startsWith('/api/') ? 'Endpoint not found.' : 'Not found.';
  return c.json({ error }, 404, jsonHeaders);
});

const requireJson: MiddlewareHandler<AppEnv> = (c, next) => {
  if (c.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    throw problem(415, 'Use application/json.');
  }
  return next();
};
const jsonRequest = [requireJson, bodyLimit({
  maxSize: 65_536,
  onError: c => c.json({ error: 'Request too large.' }, 413, jsonHeaders),
})] as const;

async function jsonBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  let body: unknown;
  try { body = await c.req.json(); } catch { throw problem(400, 'Invalid JSON.'); }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw problem(400, 'Expected a JSON object.');
  return body as Record<string, unknown>;
}

function bearerToken(c: Context<AppEnv>) {
  return /^Bearer ([^\s]{1,256})$/i.exec(c.req.header('authorization') ?? '')?.[1] ?? '';
}

app.get('/api/art', c => {
  c.header('Cache-Control', 'public, max-age=3600');
  return c.body(catalog, 200, jsonHeaders);
});
app.get('/api/variants', c => c.json(gallery(), 200, jsonHeaders));
app.get('/api/variants/:id/preview', async c =>
  c.json(await publishedPreview(c.req.param('id'), c.req.queries('players')), 200, jsonHeaders));
app.get('/api/variants/:id/RULES.md', c => c.body(publishedRulebook(c.req.param('id')), 200, {
  'Content-Type': 'text/markdown; charset=utf-8',
  'Content-Disposition': 'attachment; filename="RULES.md"',
}));
app.post('/api/variants/:id/fork', ...jsonRequest, async c =>
  c.json(forkVariant(c.req.param('id'), await jsonBody(c)), 201, jsonHeaders));
app.post('/api/generations', ...jsonRequest, async c => c.json(startGeneration(await jsonBody(c)), 202, jsonHeaders));
app.get('/api/generations/:id', c => c.json(generationStatus(c.req.param('id'), bearerToken(c)), 200, jsonHeaders));
app.get('/api/generations/:id/events', c => {
  const stream = generationEvents(c.req.param('id'), bearerToken(c), c.req.header('last-event-id'));
  return c.body(stream, 200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
});
app.post('/api/generations/:id/edit', ...jsonRequest, async c =>
  c.json(editGeneration(c.req.param('id'), bearerToken(c), await jsonBody(c)), 202, jsonHeaders));
app.post('/api/generations/:id/publish', ...jsonRequest, async c =>
  c.json(publishGeneration(c.req.param('id'), bearerToken(c), await jsonBody(c)), 200, jsonHeaders));
app.post('/api/generations/:id/test', ...jsonRequest, async c =>
  c.json(await playtest(c.req.param('id'), bearerToken(c), await jsonBody(c)), 200, jsonHeaders));
app.post('/api/rooms', ...jsonRequest, async c =>
  c.json(await roomRequest('POST', [], await jsonBody(c), bearerToken(c)), 200, jsonHeaders));
app.get('/api/rooms/:id', async c =>
  c.json(await roomRequest('GET', [c.req.param('id')], {}, bearerToken(c)), 200, jsonHeaders));
app.get('/api/rooms/:id/history', async c =>
  c.json(await roomRequest('GET', [c.req.param('id'), 'history'], {}, bearerToken(c), c.req.queries('after')), 200, jsonHeaders));
app.get('/api/rooms/:id/history/:revision', async c =>
  c.json(await roomRequest('GET', [c.req.param('id'), 'history', c.req.param('revision')], {}, bearerToken(c)), 200, jsonHeaders));
app.post('/api/rooms/:id/join', ...jsonRequest, async c =>
  c.json(await roomRequest('POST', [c.req.param('id'), 'join'], await jsonBody(c), bearerToken(c)), 200, jsonHeaders));
app.post('/api/rooms/:id/move', ...jsonRequest, async c =>
  c.json(await roomRequest('POST', [c.req.param('id'), 'move'], await jsonBody(c), bearerToken(c)), 200, jsonHeaders));
app.post('/api/rooms/:id/nickname', ...jsonRequest, async c =>
  c.json(await roomRequest('POST', [c.req.param('id'), 'nickname'], await jsonBody(c), bearerToken(c)), 200, jsonHeaders));

app.get('*', async c => {
  if (c.req.path.startsWith('/api/')) return c.notFound();
  let path: string;
  try { path = decodeURIComponent(c.req.path); } catch { throw problem(400, 'Invalid path.'); }
  if (path === '/' || /^\/(?:variants|rooms|drafts)\/[A-Za-z0-9_-]+\/?$/.test(path)) path = '/index.html';
  if (path.includes('\0') || /\/\./.test(path) ||
      (!Object.hasOwn(publicFiles, path) && !artFiles.test(path))) return c.notFound();

  const candidate = resolve(root, `.${path}`);
  if (!candidate.startsWith(root + sep)) return c.notFound();
  const file = await realpath(candidate).catch(() => null);
  // Neither out-of-root links nor aliases for non-public files are served.
  if (file !== candidate) return c.notFound();
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return c.notFound();
  const extension = extname(file);
  c.header('Content-Type', mime[extension] ?? 'text/plain');
  if (extension === '.svg') c.header('Content-Security-Policy', svgCsp);
  c.header('Content-Length', String(info.size));
  c.header('Cache-Control', path.startsWith('/art/') ? 'public, max-age=86400' : 'no-cache');
  if (c.req.method === 'HEAD') return c.body(null);
  return c.body(Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>);
});

app.all('*', c => {
  if (c.req.path.startsWith('/api/')) return c.notFound();
  return c.json({ error: 'Method not allowed.' }, 405, jsonHeaders);
});

const port = Number(process.env.PORT || 8787), host = process.env.HOST || '127.0.0.1';
const server = serve({
  fetch: app.fetch,
  hostname: host,
  port,
  serverOptions: { requestTimeout: 30_000, headersTimeout: 15_000 },
}, address => console.log(`Variant Forge listening on http://${host.includes(':') ? `[${host}]` : host}:${address.port}`));
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
function stop() {
  server.close(error => {
    if (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
