import http from 'node:http';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { createAuthHandler } from '../../server/auth.mjs';
import { handleContact } from '../../server/contact.mjs';
import { createWorkspaceHandler } from '../../server/workspace.mjs';
import { buildSite } from './build.mjs';

await buildSite();
const publicDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
const port = Number(process.argv[2] || 4174);
const ownerFile = new URL('../../output/buyer-search/owner.sha256', import.meta.url);
const identifier = await readFile(ownerFile, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '';
  throw error;
});
const handleAuth = createAuthHandler({ localOwnerHash: identifier.trim() });
// Personal research is kept outside the public build. The handler checks the session first.
const handleWorkspace = createWorkspaceHandler(handleAuth, async () => {
  try {
    const file = new URL('../../output/buyer-search/current.json', import.meta.url);
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { entries: [] };
    throw error;
  }
});
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.vtt': 'text/vtt; charset=utf-8',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

// Let the browser seek through the video before the full file has downloaded.
async function serveVideo(file, request, response) {
  const { size } = await stat(file);
  const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' };
  let start = 0;
  let end = size - 1;
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
    } else {
      start = size;
    }
    if (start > end) {
      response.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  response.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': end - start + 1 });
  if (request.method === 'HEAD') return response.end();
  const stream = createReadStream(file, { start, end });
  response.on('close', () => stream.destroy());
  stream.on('error', error => response.destroy(error)).pipe(response);
}

http.createServer(async (request, response) => {
  const route = request.url.split('?')[0];
  if (['/api/auth', '/api/kakao-callback', '/api/line-callback', '/api/contact', '/api/workspace'].includes(route)) {
    response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    try {
      const init = { method: request.method, headers: request.headers };
      if (!['GET', 'HEAD'].includes(request.method)) {
        init.body = Readable.toWeb(request);
        init.duplex = 'half';
      }
      const incoming = new Request(`http://${request.headers.host}${request.url}`, init);
      const result = route === '/api/contact' ? await handleContact(incoming, { preview: true })
        : route === '/api/workspace' ? await handleWorkspace(incoming) : await handleAuth(incoming);
      result.headers.forEach((value, key) => { if (key !== 'set-cookie') response.setHeader(key, value); });
      if (result.headers.getSetCookie().length) response.setHeader('Set-Cookie', result.headers.getSetCookie());
      response.writeHead(result.status);
      response.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      response.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"error":"server_error"}');
    }
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = resolve(publicDirectory, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(publicDirectory + sep)) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    if (extname(file) === '.mp4') {
      await serveVideo(file, request, response);
      return;
    }
    const contents = await readFile(file);
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups'
    });
    response.end(request.method === 'HEAD' ? undefined : contents);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('페이지를 찾을 수 없습니다.');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Dealmate preview: http://localhost:${port}/`);
  if (process.platform === 'win32' && port === 4174 && process.argv.includes('--open-workspace')) {
    execFile('explorer.exe', ['http://localhost:4174/#workspace'], { windowsHide: true });
  }
});
