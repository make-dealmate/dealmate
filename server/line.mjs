import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const issuer = 'https://access.line.me';
const random = () => randomBytes(32).toString('base64url');
const validRandom = value => typeof value === 'string' && /^[\w-]{43}$/.test(value);
const same = (left, right) => typeof left === 'string' && typeof right === 'string' &&
  Buffer.byteLength(left) === Buffer.byteLength(right) && timingSafeEqual(Buffer.from(left), Buffer.from(right));
export const LINE_CALLBACK = '/api/line-callback';

// Web login uses HS256 with the channel secret. Native/LIFF ES256 tokens are not accepted.
// https://developers.line.biz/en/docs/line-login/verify-id-token/
export function createLineProvider({ clientId = process.env.LINE_CHANNEL_ID,
  clientSecret = process.env.LINE_CHANNEL_SECRET, fetcher = fetch, now = () => Date.now() } = {}) {
  const enabled = Boolean(clientId && clientSecret);

  async function verify(token) {
    if (!enabled || typeof token !== 'string' || token.length > 3700 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
      throw new Error('invalid_credential');
    }
    const [headerText, payloadText, signature] = token.split('.');
    const header = JSON.parse(Buffer.from(headerText, 'base64url').toString('utf8'));
    if (header?.alg !== 'HS256' || header.crit || header.b64 === false) throw new Error('invalid_credential');
    const expected = createHmac('sha256', clientSecret).update(`${headerText}.${payloadText}`).digest('base64url');
    if (!same(expected, signature)) throw new Error('invalid_credential');
    const payload = JSON.parse(Buffer.from(payloadText, 'base64url').toString('utf8'));
    const seconds = Math.floor(now() / 1000);
    if (payload?.iss !== issuer || payload.aud !== clientId || typeof payload.sub !== 'string' || !payload.sub ||
        payload.sub.length > 255 || !Number.isSafeInteger(payload.exp) || !Number.isSafeInteger(payload.iat) ||
        payload.iat > seconds + 60 || payload.exp <= seconds || payload.exp <= payload.iat ||
        payload.iat + 3600 <= seconds ||
        (payload.nbf !== undefined && (!Number.isSafeInteger(payload.nbf) || payload.nbf > seconds))) {
      throw new Error('invalid_credential');
    }
    return payload;
  }

  function start(origin) {
    if (!enabled) throw new Error('line_not_configured');
    const transaction = { state: random(), nonce: random(), verifier: random(), created: now() };
    const url = new URL(`${issuer}/oauth2/v2.1/authorize`);
    url.search = new URLSearchParams({ response_type: 'code', client_id: clientId,
      redirect_uri: `${origin}${LINE_CALLBACK}`, scope: 'profile openid', state: transaction.state,
      nonce: transaction.nonce, code_challenge: createHash('sha256').update(transaction.verifier).digest('base64url'),
      code_challenge_method: 'S256' }).toString();
    return { url: url.href, transaction: Buffer.from(JSON.stringify(transaction)).toString('base64url') };
  }

  async function finish(url, transactionCookie) {
    if (!enabled || typeof transactionCookie !== 'string' || transactionCookie.length > 1024) throw new Error('login_expired');
    let transaction;
    try { transaction = JSON.parse(Buffer.from(transactionCookie, 'base64url').toString('utf8')); }
    catch { throw new Error('login_expired'); }
    if (!transaction || !validRandom(transaction.state) || !validRandom(transaction.nonce) || !validRandom(transaction.verifier) ||
        !Number.isFinite(transaction.created) || transaction.created > now() || now() - transaction.created >= 600000 ||
        url.searchParams.getAll('state').length !== 1 || !same(transaction.state, url.searchParams.get('state'))) {
      throw new Error('login_expired');
    }
    if (url.searchParams.getAll('error').length === 1 && url.searchParams.get('error') === 'access_denied') {
      throw new Error('login_cancelled');
    }
    const code = url.searchParams.get('code');
    if (url.searchParams.has('error') || url.searchParams.getAll('code').length !== 1 || !code || code.length > 2048) {
      throw new Error('invalid_credential');
    }
    const response = await fetcher('https://api.line.me/oauth2/v2.1/token', { method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret,
        redirect_uri: `${url.origin}${LINE_CALLBACK}`, code, code_verifier: transaction.verifier }),
      signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('line_unavailable');
    const tokens = await response.json();
    const payload = await verify(tokens.id_token);
    if (!same(payload.nonce, transaction.nonce)) throw new Error('invalid_credential');
    // Access/refresh tokens stay out of cookies, browser JS, persistent storage and logs.
    return { token: tokens.id_token, expiresAt: Math.min(payload.exp, payload.iat + 3600) * 1000 };
  }

  function publicUser(payload) {
    let picture = '';
    try {
      const url = new URL(payload.picture);
      if (url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2048) picture = url.href;
    } catch { /* A profile image is optional. */ }
    return { name: typeof payload.name === 'string' ? payload.name.slice(0, 256) : '', picture, email: '' };
  }
  return { enabled, start, finish, verify, publicUser };
}
