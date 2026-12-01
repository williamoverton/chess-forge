import 'server-only';
import type { NextRequest } from 'next/server';
import { art } from '../../../src/art.ts';
import { editGeneration, forkVariant, generationEvents, generationStatus, publishGeneration, startGeneration } from '../../../src/generations.ts';
import { gallery, publishedRulebook } from '../../../src/library.ts';
import { playtest } from '../../../src/playtest.ts';
import { publishedPreview } from '../../../src/preview.ts';
import { problem } from '../../../src/problem.ts';
import { roomRequest } from '../../../src/rooms.ts';
import { bearerToken, errorResponse, generationClientIp, json, jsonBody, requireSameOrigin } from '../http.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const catalog = JSON.stringify(art);

async function get(request: NextRequest, segments: string[]) {
  const [resource, id, action] = segments;
  switch (resource) {
    case 'art':
      if (segments.length === 1) return new Response(catalog, {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
      });
      break;
    case 'variants':
      if (segments.length === 1) return json(gallery());
      if (id && segments.length === 3) {
        if (action === 'preview') {
          const players = request.nextUrl.searchParams.getAll('players');
          return json(await publishedPreview(id, players));
        }
        if (action === 'RULES.md') return new Response(publishedRulebook(id), {
          headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': 'attachment; filename="RULES.md"',
            'Cache-Control': 'no-store',
          },
        });
      }
      break;
    case 'generations':
      if (id && segments.length === 2) return json(generationStatus(id, bearerToken(request)));
      if (id && segments.length === 3 && action === 'events') {
        const stream = generationEvents(id, bearerToken(request), request.headers.get('last-event-id') ?? undefined);
        return new Response(stream, { headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
        } });
      }
      break;
    case 'rooms': {
      const after = segments.length === 3 && action === 'history' ? request.nextUrl.searchParams.getAll('after') : [];
      return json(await roomRequest('GET', segments.slice(1), {}, bearerToken(request), after.length ? after : undefined));
    }
  }
  throw problem(404, 'Endpoint not found.');
}

async function post(request: Request, segments: string[]) {
  const [resource, id, action] = segments;
  switch (resource) {
    case 'variants':
      if (id && segments.length === 3 && action === 'fork') return json(forkVariant(id, await jsonBody(request)), 201);
      break;
    case 'generations':
      if (segments.length === 1) return json(startGeneration(await jsonBody(request), generationClientIp(request)), 202);
      if (id && segments.length === 3) {
        const token = bearerToken(request);
        if (action === 'edit') return json(editGeneration(id, token, await jsonBody(request), generationClientIp(request)), 202);
        if (action === 'publish') return json(publishGeneration(id, token, await jsonBody(request)));
        if (action === 'test') return json(await playtest(id, token, await jsonBody(request)));
      }
      break;
    case 'rooms':
      if (segments.length === 1 || (id && segments.length === 3 && (action === 'join' || action === 'move' || action === 'nickname'))) {
        return json(await roomRequest('POST', segments.slice(1), await jsonBody(request), bearerToken(request)));
      }
      throw problem(404, 'Room route not found.');
  }
  throw problem(404, 'Endpoint not found.');
}

type Context = { params: Promise<{ segments?: string[] }> };

async function handle(request: NextRequest, { params }: Context) {
  const { method } = request;
  try {
    const { segments = [] } = await params;
    const { pathname } = request.nextUrl;
    if (pathname === '/api') {
      if (method === 'GET' || method === 'HEAD') throw problem(404, 'Not found.');
      throw problem(405, 'Method not allowed.');
    }
    if (method === 'POST') requireSameOrigin(request);
    if (pathname.endsWith('/')) {
      const room = pathname.startsWith('/api/rooms/') && (method === 'GET' || method === 'POST');
      throw problem(404, room ? 'Room route not found.' : 'Endpoint not found.');
    }
    if (method === 'POST') return await post(request, segments);
    if (method === 'GET') return await get(request, segments);
    throw problem(404, 'Endpoint not found.');
  } catch (error) {
    return errorResponse(error, method === 'HEAD');
  }
}

export { handle as GET, handle as POST, handle as HEAD, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
