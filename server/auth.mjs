import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { createKakaoProvider, KAKAO_CALLBACK } from './kakao.mjs';
import { createLineProvider, LINE_CALLBACK } from './line.mjs';

// OAuth client IDs are public identifiers. No client secret is used by this flow.
export const CLIENT_ID = '617699315025-c8i3s8vmltg1n86u88ifeq7ndv3c6vi5.apps.googleusercontent.com';
const googleClient = new OAuth2Client();
const productionOrigin = 'https://thedealmate.com';
// Keep the previous production origin available during the domain transition.
const defaultOrigins = [productionOrigin, 'https://dealmate-blush.vercel.app'];
if (!process.env.VERCEL) defaultOrigins.push('http://localhost:4174', 'http://127.0.0.1:4174');

async function verifyGoogleToken(idToken) {
  const ticket = await googleClient.verifyIdToken({ idToken, audience: CLIENT_ID });
  return ticket.getPayload();
}

function cookies(request) {
  return Object.fromEntries((request.headers.get('cookie') || '').split(';').map(part => {
    const separator = part.indexOf('=');
    return separator < 0 ? ['', ''] : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
  }));
}

function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createAuthHandler({
  verify = verifyGoogleToken, origins = defaultOrigins, now = () => Date.now(),
  kakao = createKakaoProvider(), line = createLineProvider(),
  productionOwnerHash = process.env.DEALMATE_OWNER_SHA256, localOwnerHash = ''
} = {}) {
  return async function handle(request) {
    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    const prefix = secure ? '__Host-dealmate_' : 'dealmate_';
    const sessionName = `${prefix}session`;
    const nonceName = `${prefix}nonce`;
    const kakaoName = `${prefix}kakao_oauth`;
    const lineName = `${prefix}line_oauth`;
    const jar = cookies(request);
    const cookie = (name, value, age) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
    const reply = (status, data, setCookies = []) => {
      const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie' });
      for (const value of setCookies) headers.append('Set-Cookie', value);
      return new Response(JSON.stringify(data), { status, headers });
    };
    const clearSession = () => cookie(sessionName, '', 0);
    const validate = async token => {
      if (typeof token !== 'string' || token.length > 3800 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new Error('Invalid credential');
      const payload = await verify(token);
      if (!payload || !payload.sub || payload.aud !== CLIENT_ID ||
          !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss) ||
          !Number.isFinite(payload.exp) || payload.exp <= Math.floor(now() / 1000) ||
          payload.email_verified !== true || typeof payload.email !== 'string') throw new Error('Invalid identity');
      return payload;
    };
    const publicUser = payload => ({ name: typeof payload.name === 'string' ? payload.name : '', email: payload.email });
    // Only called after Google signature, issuer, audience and verified email checks.
    // Authorize one Gmail identity. Never accept caller-supplied roles, names or aliases.
    function googleSession(payload) {
      const session = { user: publicUser(payload), expiresAt: payload.exp * 1000 };
      const email = payload.email.toLowerCase();
      // Keep the personal account identifier out of the public repository.
      const local = ['http://localhost:4174', 'http://127.0.0.1:4174'].includes(url.origin);
      const expected = url.origin === productionOrigin ? productionOwnerHash : local ? localOwnerHash : '';
      const issued = payload.iat * 1000;
      if (typeof expected === 'string' && /^[a-f0-9]{64}$/.test(expected.trim()) &&
          /^[a-z0-9.]+@gmail\.com$/.test(email) &&
          equal(createHash('sha256').update(email).digest('hex'), expected.trim()) &&
          Number.isSafeInteger(payload.iat) && issued <= now() + 60000 && issued + 3600000 > now()) {
        session.workspace = true;
        session.expiresAt = Math.min(session.expiresAt, issued + 3600000);
      }
      return session;
    }

    if (!origins.includes(url.origin)) return reply(403, { error: 'origin_not_allowed' });
    if ([KAKAO_CALLBACK, LINE_CALLBACK].includes(url.pathname)) {
      const provider = url.pathname === LINE_CALLBACK ? line : kakao;
      const providerName = url.pathname === LINE_CALLBACK ? 'line' : 'kakao';
      const transactionName = providerName === 'line' ? lineName : kakaoName;
      if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' });
      const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie' });
      headers.append('Set-Cookie', cookie(transactionName, '', 0));
      let result = `${providerName}-error`;
      try {
        // Provider callbacks must use the canonical site or a registered local preview.
        if (url.origin === 'https://dealmate-blush.vercel.app') throw new Error('origin_not_allowed');
        const session = await provider.finish(url, jar[transactionName]);
        const age = Math.min(3600, Math.floor((session.expiresAt - now()) / 1000));
        if (age <= 0) throw new Error('invalid_credential');
        headers.append('Set-Cookie', cookie(sessionName, `${providerName}.${session.token}`, age));
        headers.append('Set-Cookie', cookie(nonceName, '', 0));
        result = `${providerName}-success`;
      } catch (error) {
        if (error.message === 'login_cancelled') result = `${providerName}-cancelled`;
      }
      // Fixed destination; never echo authorization codes or provider error text.
      headers.set('Location', `/#auth=${result}`);
      return new Response(null, { status: 303, headers });
    }
    if (request.method === 'GET') {
      if (url.searchParams.get('action') === 'providers') return reply(200, { google: true, kakao: kakao.enabled, line: line.enabled });
      if (url.searchParams.get('action') === 'challenge') {
        if (request.headers.get('sec-fetch-site') === 'cross-site') return reply(403, { error: 'origin_not_allowed' });
        const nonce = randomBytes(32).toString('base64url');
        return reply(200, { clientId: CLIENT_ID, nonce }, [cookie(nonceName, nonce, 600)]);
      }
      if (!jar[sessionName]) return reply(200, { user: null });
      try {
        if (jar[sessionName].startsWith('line.')) {
          const payload = await line.verify(jar[sessionName].slice(5));
          return reply(200, { user: line.publicUser(payload), provider: 'line',
            expiresAt: Math.min(payload.exp, payload.iat + 3600) * 1000 });
        }
        if (jar[sessionName].startsWith('kakao.')) {
          const payload = await kakao.verify(jar[sessionName].slice(6));
          return reply(200, { user: { name: '', email: '' }, provider: 'kakao',
            expiresAt: Math.min(payload.exp, payload.iat + 3600) * 1000 });
        }
        const payload = await validate(jar[sessionName]);
        return reply(200, googleSession(payload));
      } catch {
        return reply(200, { user: null }, [clearSession()]);
      }
    }

    if (!['POST', 'DELETE'].includes(request.method)) {
      const response = reply(405, { error: 'method_not_allowed' });
      response.headers.set('Allow', 'GET, POST, DELETE');
      return response;
    }
    // Require the same origin plus a custom header; cross-site forms cannot supply these.
    if (request.headers.get('origin') !== url.origin || request.headers.get('x-dealmate-auth') !== '1') {
      return reply(403, { error: 'origin_not_allowed' });
    }
    if (request.method === 'DELETE') {
      return reply(200, { user: null }, [clearSession(), cookie(nonceName, '', 0), cookie(kakaoName, '', 0), cookie(lineName, '', 0)]);
    }
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      return reply(415, { error: 'json_required' });
    }
    if (Number(request.headers.get('content-length') || 0) > 8192) return reply(413, { error: 'request_too_large' });
    let body;
    try {
      // Bound the stream too: Content-Length may be absent or untrusted.
      const reader = request.body?.getReader();
      if (!reader) return reply(400, { error: 'invalid_request' });
      let size = 0;
      const chunks = [];
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) { await reader.cancel(); return reply(413, { error: 'request_too_large' }); }
        chunks.push(Buffer.from(value));
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return reply(400, { error: 'invalid_request' });
    }
    if (['kakao-start', 'line-start'].includes(url.searchParams.get('action'))) {
      const isLine = url.searchParams.get('action') === 'line-start';
      const provider = isLine ? line : kakao;
      if (!provider.enabled) return reply(503, { error: isLine ? 'line_not_configured' : 'kakao_not_configured' });
      // The legacy domain is read-only; use the canonical site or registered local preview.
      if (url.origin === 'https://dealmate-blush.vercel.app') return reply(403, { error: 'origin_not_allowed' });
      const start = provider.start(url.origin);
      return reply(200, { redirect: start.url }, [cookie(isLine ? lineName : kakaoName, start.transaction, 600)]);
    }
    if (!body || !/^[A-Za-z0-9_-]{43}$/.test(jar[nonceName] || '')) return reply(401, { error: 'login_expired' });
    try {
      const payload = await validate(body.credential);
      if (!equal(payload.nonce, jar[nonceName])) return reply(401, { error: 'login_expired' });
      const maxAge = Math.min(3600, payload.exp - Math.floor(now() / 1000));
      // A short-lived Google-signed token is the session credential. Never store it in JS storage or logs.
      return reply(200, googleSession(payload), [
        cookie(sessionName, body.credential, maxAge), cookie(nonceName, '', 0)
      ]);
    } catch {
      // Do not echo Google's errors: they may contain credentials or personal data.
      return reply(401, { error: 'invalid_credential' });
    }
  };
}

export const handleAuth = createAuthHandler();
