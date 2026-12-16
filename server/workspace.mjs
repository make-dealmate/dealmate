import { readFile } from 'node:fs/promises';
import { handleAuth } from './auth.mjs';
import * as model from '../site2/prototype/model.js';
import * as rules from './workspace/logic.js';
import { createTools } from './workspace/tools.js';

const { finds } = createTools(model, rules);

// Read the production-only snapshot after authentication. No files in the public build.
export function readProductionFinds(value = process.env.DEALMATE_WORKSPACE_FINDS) {
  if (!value) return { entries: [] };
  if (value.length > 60000) throw new Error('Invalid workspace data');
  const source = JSON.parse(Buffer.from(value.trim(), 'base64').toString('utf8'));
  return finds(source);
}

// Keep all workspace assets out of the static output, including the two existing models.
const files = new Map([
  ['', ['workspace/index.html', 'text/html']],
  ['style', ['workspace/style.css', 'text/css']],
  ['app', ['workspace/app.js', 'text/javascript']],
  ['logic', ['workspace/logic.js', 'text/javascript']],
  ['tools', ['workspace/tools.js', 'text/javascript']],
  ['compare', ['../site2/prototype/model.js', 'text/javascript']],
  ['search', ['../site2/search-prototype/model.js', 'text/javascript']]
]);

export function createWorkspaceHandler(auth = handleAuth, readFinds) {
  return async request => {
    const headers = {
      'Cache-Control': 'private, no-store, max-age=0',
      'Vary': 'Cookie', 'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
    };
    const respond = (status, body = '', type = 'text/plain') => new Response(body, {
      status, headers: { ...headers, 'Content-Type': type + '; charset=utf-8' }
    });
    if (request.method !== 'GET') return respond(405);
    // Recheck the signed cookie for every file. Discard query, caller-supplied headers and body.
    const result = await auth(new Request(new URL('/api/auth', request.url), {
      headers: { cookie: request.headers.get('cookie') || '' }
    }));
    if (!result.ok) return respond(403);
    const session = await result.json();
    if (!session.user || session.workspace !== true || session.provider) {
      return respond(session.user ? 403 : 401, '접근할 수 없습니다. 홈페이지에서 허용된 Google 계정으로 로그인해 주세요.');
    }
    const asset = new URL(request.url).searchParams.get('asset') ?? '';
    if (asset === 'finds') {
      try {
        const data = readFinds ? await readFinds() : { entries: [] };
        return respond(200, JSON.stringify(data), 'application/json');
      } catch {
        return respond(503, '{"error":"results_unavailable"}', 'application/json');
      }
    }
    const file = files.get(asset);
    if (!file) return respond(404);
    const body = await readFile(new URL(file[0], import.meta.url));
    return respond(200, body, file[1]);
  };
}
export const handleWorkspace = createWorkspaceHandler(handleAuth, readProductionFinds);
