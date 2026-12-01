import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { art } from './art.ts';
import { roomRequest } from './rooms.ts';
import { gallery, generationStatus, problem, startGeneration } from './generations.ts';

const root = fileURLToPath(new URL('../public/',import.meta.url));
const catalog = JSON.stringify(art);
const mime: Record<string,string> = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.txt':'text/plain', '.json':'application/json' };
async function bodyOf(req:IncomingMessage):Promise<Record<string,unknown>> {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') throw problem(415,'Use application/json.');
  const chunks:Buffer[] = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) throw problem(413,'Request too large.');
    chunks.push(chunk);
  }
  let body; try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw problem(400,'Invalid JSON.'); }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw problem(400,'Expected a JSON object.');
  return body;
}
async function serve(req:IncomingMessage,res:ServerResponse) {
  const method = req.method;
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const path = new URL(req.url || '/', 'http://localhost').pathname;
  if (path.startsWith('/api/')) {
    res.setHeader('Cache-Control','no-store'); res.setHeader('Content-Type','application/json; charset=utf-8');
    const parts = path.slice(5).split('/');
    if (method === 'POST' && req.headers['sec-fetch-site'] === 'cross-site') throw problem(403,'Cross-site request denied.');
    if (path === '/api/art' && method === 'GET') { res.setHeader('Cache-Control','public, max-age=3600'); res.end(catalog); return; }
    let data:unknown;
    if (path === '/api/variants' && method === 'GET') data = gallery();
    else if (path === '/api/generations' && method === 'POST') { data = startGeneration(await bodyOf(req)); res.statusCode = 202; }
    else if (parts[0] === 'generations' && parts.length === 2 && method === 'GET') data = generationStatus(parts[1]!);
    else if (parts[0] === 'rooms' && (method === 'POST' || method === 'GET')) {
      const token = /^Bearer ([^\s]{1,256})$/i.exec(req.headers.authorization || '')?.[1] || '';
      data = await roomRequest(method,parts.slice(1),method === 'POST' ? await bodyOf(req) : {},token);
    } else throw problem(404,'Endpoint not found.');
    res.end(JSON.stringify(data)); return;
  }
  if (method !== 'GET' && method !== 'HEAD') throw problem(405,'Method not allowed.');
  let decoded:string; try { decoded = decodeURIComponent(path); } catch { throw problem(400,'Invalid path.'); }
  if (decoded.includes('\0') || decoded.split('/').some(s=>s.startsWith('.'))) throw problem(404,'Not found.');
  const file = resolve(root,'.' + (decoded === '/' ? '/index.html' : decoded));
  if (!file.startsWith(resolve(root)+sep)) throw problem(404,'Not found.');
  const info = await stat(file).catch(()=>null);
  if (!info?.isFile()) throw problem(404,'Not found.');
  res.setHeader('Content-Type',mime[extname(file)] || 'text/plain');
  if (extname(file) === '.svg') res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
  res.setHeader('Content-Length',info.size);
  res.setHeader('Cache-Control',path.startsWith('/art/') ? 'public, max-age=86400' : 'no-cache');
  if (method === 'HEAD') res.end(); else await pipeline(createReadStream(file),res);
}
const server = createServer((req,res)=>{ void serve(req,res).catch((err:unknown)=>{
  if (res.headersSent || res.destroyed) { res.destroy(); return; }
  const status = err && typeof err === 'object' && 'status' in err ? Number(err.status) : 500;
  res.statusCode = Number.isInteger(status) && status >= 400 && status < 600 ? status : 500;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.end(JSON.stringify({error: res.statusCode !== 500 && err instanceof Error ? err.message : 'Server could not complete the request.'}));
}); });
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
const port = Number(process.env.PORT || 8787), host = process.env.HOST || '127.0.0.1';
server.listen(port,host,()=>console.log(`Variant Forge listening on http://${host}:${port}`));
