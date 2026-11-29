import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createLineProvider } from '../server/line.mjs';
import { createAuthHandler } from '../server/auth.mjs';

const origin = 'https://thedealmate.com';
const clientId = 'test-only-line-channel';
const clientSecret = 'fixture-only-not-a-real-channel-secret';
const epoch = 1800000000000;
function signedToken(nonce, changes = {}, headerChanges = {}, key = clientSecret) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', ...headerChanges })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iss: 'https://access.line.me', aud: clientId,
    sub: 'test-only-member', iat: epoch / 1000, exp: epoch / 1000 + 7200, nonce,
    name: 'Fixture member', picture: 'https://profile.example/avatar.png', ...changes })).toString('base64url');
  const input = `${header}.${payload}`;
  return `${input}.${createHmac('sha256', key).update(input).digest('base64url')}`;
}

function setup({ claims = {}, headers = {}, tokenError = false, overrideToken } = {}) {
  let time = epoch;
  let nonce;
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    assert.equal(url, 'https://api.line.me/oauth2/v2.1/token');
    if (tokenError) return Response.json({ error_description: 'do-not-leak-provider-detail' }, { status: 400 });
    return Response.json({ id_token: overrideToken ?? signedToken(nonce, claims, headers),
      access_token: 'discard-access-token', refresh_token: 'discard-refresh-token' });
  };
  const provider = createLineProvider({ clientId, clientSecret, fetcher, now: () => time });
  const handler = createAuthHandler({ line: provider, now: () => time });
  async function start() {
    const response = await handler(new Request(`${origin}/api/auth?action=line-start`, { method: 'POST',
      headers: { Origin: origin, 'X-Dealmate-Auth': '1', 'Content-Type': 'application/json' }, body: '{}' }));
    const body = await response.json();
    const url = new URL(body.redirect);
    nonce = url.searchParams.get('nonce');
    return { response, body, url, cookie: response.headers.getSetCookie()[0].split(';')[0] };
  }
  const callback = (start, query = `code=fixture-code&state=${start.url.searchParams.get('state')}`, cookie = start.cookie) =>
    handler(new Request(`${origin}/api/line-callback?${query}`, { headers: { Cookie: cookie } }));
  return { provider, handler, calls, start, callback, setTime(value) { time = value; } };
}

test('LINE is disabled until both channel settings exist', async () => {
  for (const options of [{ clientId: '', clientSecret: '' }, { clientId, clientSecret: '' }, { clientId: '', clientSecret }]) {
    const line = createLineProvider(options);
    const handler = createAuthHandler({ line });
    assert.equal((await (await handler(new Request(`${origin}/api/auth?action=providers`))).json()).line, false);
    const result = await handler(new Request(`${origin}/api/auth?action=line-start`, { method: 'POST',
      headers: { Origin: origin, 'X-Dealmate-Auth': '1', 'Content-Type': 'application/json' }, body: '{}' }));
    assert.equal(result.status, 503);
    assert.equal(result.headers.get('set-cookie'), null);
  }
});

test('LINE start requests profile/openid without email, binds state/nonce/PKCE, and hides secret and verifier', async () => {
  const env = setup();
  const start = await env.start();
  assert.equal(start.response.status, 200);
  assert.equal(start.url.origin, 'https://access.line.me');
  assert.equal(start.url.pathname, '/oauth2/v2.1/authorize');
  assert.equal(start.url.searchParams.get('scope'), 'profile openid');
  assert.equal(start.url.searchParams.get('redirect_uri'), `${origin}/api/line-callback`);
  assert.equal(start.url.searchParams.get('client_secret'), null);
  assert.equal(start.url.searchParams.get('code_verifier'), null);
  const cookie = start.response.headers.getSetCookie()[0];
  for (const flag of ['__Host-dealmate_line_oauth=', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=600']) assert.ok(cookie.includes(flag));
  assert.ok(!cookie.includes('Domain='));
  const transaction = JSON.parse(Buffer.from(start.cookie.split('=')[1], 'base64url'));
  assert.equal(transaction.state, start.url.searchParams.get('state'));
  assert.equal(transaction.nonce, start.url.searchParams.get('nonce'));
  assert.equal(createHash('sha256').update(transaction.verifier).digest('base64url'), start.url.searchParams.get('code_challenge'));
  assert.equal(start.url.searchParams.get('code_challenge_method'), 'S256');
  assert.notEqual(transaction.state, (await env.start()).url.searchParams.get('state'));
});

test('signed LINE callback creates a short session and exposes only the permitted profile fields', async () => {
  const env = setup({ claims: { email: 'must-not-return@example.test', other: 'private-field' } });
  const start = await env.start();
  const result = await env.callback(start);
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('location'), '/#auth=line-success');
  assert.equal(result.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(await result.text(), '');
  const cookies = result.headers.getSetCookie();
  assert.ok(cookies.some(value => value.startsWith('__Host-dealmate_line_oauth=;') && value.includes('Max-Age=0')));
  const session = cookies.find(value => value.startsWith('__Host-dealmate_session='));
  assert.match(session, /Max-Age=3600/);
  assert.ok(!session.includes('discard-access-token') && !session.includes('discard-refresh-token'));
  const read = await env.handler(new Request(`${origin}/api/auth`, { headers: { Cookie: session.split(';')[0] } }));
  assert.deepEqual(await read.json(), { user: { name: 'Fixture member', picture: 'https://profile.example/avatar.png', email: '' },
    provider: 'line', expiresAt: epoch + 3600000 });
  const sent = env.calls[0].init;
  assert.equal(sent.method, 'POST');
  assert.equal(sent.redirect, 'error');
  assert.equal(sent.body.get('client_secret'), clientSecret);
  assert.equal(sent.body.get('redirect_uri'), `${origin}/api/line-callback`);
  assert.equal(sent.body.get('code_verifier'), JSON.parse(Buffer.from(start.cookie.split('=')[1], 'base64url')).verifier);
  env.setTime(epoch + 3600000);
  const expired = await env.handler(new Request(`${origin}/api/auth`, { headers: { Cookie: session.split(';')[0] } }));
  assert.deepEqual(await expired.json(), { user: null });
  assert.match(expired.headers.get('set-cookie'), /Max-Age=0/);
});

test('bad, missing, duplicated, expired and cross-provider state cannot exchange a LINE code', async () => {
  for (const kind of ['missing', 'wrong', 'duplicate', 'bad-cookie', 'expired', 'future', 'kakao-cookie', 'no-cookie']) {
    const env = setup();
    const start = await env.start();
    const state = start.url.searchParams.get('state');
    if (kind === 'expired') env.setTime(epoch + 600000);
    if (kind === 'future') env.setTime(epoch - 1);
    const query = kind === 'missing' ? 'code=fixture-code' : kind === 'wrong' ? 'code=fixture-code&state=wrong' :
      `code=fixture-code&state=${state}${kind === 'duplicate' ? `&state=${state}` : ''}`;
    const cookie = kind === 'bad-cookie' ? '__Host-dealmate_line_oauth=broken' : kind === 'no-cookie' ? '' :
      kind === 'kakao-cookie' ? start.cookie.replace('line_oauth', 'kakao_oauth') : start.cookie;
    const result = await env.callback(start, query, cookie);
    assert.equal(result.headers.get('location'), '/#auth=line-error', kind);
    assert.equal(env.calls.length, 0, kind);
    assert.ok(!result.headers.getSetCookie().some(value => value.startsWith('__Host-dealmate_session=')));
  }
});

test('cancelled and malformed LINE callbacks never exchange codes', async () => {
  for (const query of ['error=access_denied', 'error=other', 'code=a&code=b', 'code=', 'error=access_denied&error=other']) {
    const env = setup();
    const start = await env.start();
    const result = await env.callback(start, `${query}&state=${start.url.searchParams.get('state')}`);
    assert.equal(result.headers.get('location'), query === 'error=access_denied' ? '/#auth=line-cancelled' : '/#auth=line-error');
    assert.equal(env.calls.length, 0);
  }
});

test('LINE rejects wrong issuer/audience, absent subject, invalid times, nonce and signing algorithm', async () => {
  const badClaims = [{ iss: 'https://attacker.example' }, { aud: 'another-channel' }, { sub: '' },
    { exp: epoch / 1000 }, { exp: 'later' }, { iat: epoch / 1000 + 61 }, { iat: epoch / 1000 - 3600 },
    { nbf: epoch / 1000 + 1 }, { nbf: 'now' }, { nonce: 'wrong' }];
  for (const claims of badClaims) {
    const env = setup({ claims });
    const result = await env.callback(await env.start());
    assert.equal(result.headers.get('location'), '/#auth=line-error');
  }
  for (const headers of [{ alg: 'none' }, { alg: 'RS256' }, { alg: 'ES256' }, { crit: ['exp'] }, { b64: false }]) {
    const env = setup({ headers });
    assert.equal((await env.callback(await env.start())).headers.get('location'), '/#auth=line-error');
  }
  const env = setup();
  for (const token of ['broken', 'a.b.c', signedToken('n', {}, {}, 'different-fixture-key'), 'a'.repeat(4000)]) {
    await assert.rejects(env.provider.verify(token));
  }
});

test('LINE profile cannot expose email or unsafe avatar URLs', () => {
  const { provider } = setup();
  for (const picture of ['javascript:alert(1)', 'http://example.test/x', 'https://user:pass@example.test/x', 'invalid']) {
    assert.deepEqual(provider.publicUser({ name: 'x'.repeat(300), picture, email: 'hidden' }), { name: 'x'.repeat(256), picture: '', email: '' });
  }
});

test('LINE transport errors do not leak provider text, credentials or codes', async () => {
  const env = setup({ tokenError: true });
  const result = await env.callback(await env.start());
  assert.equal(result.headers.get('location'), '/#auth=line-error');
  assert.equal(await result.text(), '');
  assert.ok(!JSON.stringify([...result.headers]).includes('do-not-leak-provider-detail'));
});

test('LINE enforces same-origin POST and rejects unregistered domains and POST callbacks', async () => {
  const { handler } = setup();
  for (const [host, requestOrigin, customHeader] of [[origin, 'https://attacker.example', '1'],
    [origin, origin, ''], ['https://dealmate-blush.vercel.app', 'https://dealmate-blush.vercel.app', '1'],
    ['https://thedealmate.com.attacker.example', 'https://thedealmate.com.attacker.example', '1']]) {
    const result = await handler(new Request(`${host}/api/auth?action=line-start`, { method: 'POST',
      headers: { Origin: requestOrigin, 'X-Dealmate-Auth': customHeader, 'Content-Type': 'application/json' }, body: '{}' }));
    assert.equal(result.status, 403);
  }
  assert.equal((await handler(new Request(`${origin}/api/line-callback`, { method: 'POST' }))).status, 405);
  const legacy = await handler(new Request('https://dealmate-blush.vercel.app/api/line-callback'));
  assert.equal(legacy.headers.get('location'), '/#auth=line-error');
});
