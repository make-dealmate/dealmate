import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../site2/public/auth.js', import.meta.url), 'utf8');
async function page({ line = true, session = { user: null }, hash = '', redirect = 'https://access.line.me/oauth2/v2.1/authorize?state=fixture' } = {}) {
  const elements = new Map();
  const requests = [];
  const destinations = [];
  function element() {
    return { hidden: false, disabled: false, open: false, textContent: '', dataset: {}, clientWidth: 352, events: {}, children: [],
      addEventListener(type, listener) { this.events[type] = listener; },
      replaceChildren(...children) { this.children = children; children.forEach(child => { child.parentNode = this; }); },
      before(child) { elements.set('#' + child.id, child); }, remove() { elements.delete('#' + this.id); },
      setAttribute() {}, focus() { this.focused = true; }, showModal() { this.open = true; }, close() { this.open = false; },
      classList: { remove() {} }
    };
  }
  const get = selector => { if (!elements.has(selector)) elements.set(selector, element()); return elements.get(selector); };
  const location = { hash, pathname: '/', search: '', assign(url) { destinations.push(url); }, reload() {} };
  const context = vm.createContext({
    document: { querySelector: selector => selector === '#open-workspace' ? elements.get(selector) : get(selector), createElement: element },
    window: { location, addEventListener() {}, scrollTo() {}, google: { accounts: { id: { initialize() {}, renderButton() {} } } } },
    history: { replaceState() { location.hash = ''; } },
    ResizeObserver: class { observe() {} },
    URL, URLSearchParams, AbortSignal, setTimeout() { return 0; }, clearTimeout() {},
    fetch: async (url, options) => {
      requests.push({ url, options });
      const data = url.includes('action=providers') ? { google: true, kakao: true, line }
        : url.includes('action=challenge') ? { clientId: 'fixture', nonce: 'fixture' }
          : url.includes('-start') ? { redirect } : session;
      return { ok: true, json: async () => data };
    }
  });
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  return { get, requests, destinations, location, workspace: () => elements.get('#open-workspace') };
}

test('only the approved Google session gets a workspace link in the account dialog', async () => {
  const user = { name: 'test', email: 'fixture@example.invalid' };
  for (const session of [{user}, { user, provider: 'line', workspace: true }, {user:null}]) {
    const p = await page({session});
    assert.equal(p.workspace(), undefined);
  }
  const p = await page({session:{user,workspace:true}});
  assert.equal(p.workspace().href, '/api/workspace');
  assert.equal(p.get('#auth-continue').className, 'auth-logout');
});

test('the local shortcut opens the account dialog, never signs the visitor in', async () => {
  const p = await page({hash:'#workspace'});
  assert.ok(p.get('#auth-dialog').open);
  assert.equal(p.workspace(),undefined);
  assert.ok(!p.requests.some(r=>r.options.method!=='GET'));
});

test('LINE is hidden and cannot start when the server has not enabled it', async () => {
  const p = await page({ line: false });
  assert.equal(p.get('#line-signin').hidden, true);
  await p.get('#line-signin').events.click();
  assert.equal(p.requests.some(r => r.url.includes('line-start')), false);
});

test('LINE callback restores the provider, name and image without displaying email', async () => {
  const p = await page({ hash: '#auth=line-success', session: { provider: 'line', user: { name: '검증 메이트', email: '', picture: 'https://example.invalid/avatar.png' } } });
  assert.equal(p.get('#auth-dialog').open, true);
  assert.equal(p.get('#auth-description').textContent, 'LINE 계정으로 로그인되었습니다.');
  assert.equal(p.get('#auth-name').textContent, '검증 메이트');
  assert.equal(p.get('#auth-email').hidden, true);
  assert.equal(p.get('.auth-avatar').children[0].referrerPolicy, 'no-referrer');
  assert.equal(p.get('#auth-continue').focused, true);
  assert.equal(p.location.hash, '');
});

test('OAuth starts only with the expected provider URL and rejects credential-bearing or foreign URLs', async () => {
  const good = await page();
  await good.get('#line-signin').events.click();
  assert.equal(good.requests.at(-1).url, '/api/auth?action=line-start');
  assert.equal(good.requests.at(-1).options.headers['X-Dealmate-Auth'], '1');
  assert.equal(good.destinations.length, 1);
  for (const redirect of ['https://example.invalid/oauth2/v2.1/authorize', 'https://access.line.me/wrong', 'https://name@access.line.me/oauth2/v2.1/authorize']) {
    const p = await page({ redirect });
    await p.get('#line-signin').events.click();
    assert.equal(p.destinations.length, 0);
    assert.equal(p.get('#line-signin').disabled, false);
    assert.equal(p.get('#auth-message').dataset.error, 'true');
  }
});

test('a stale success hash cannot claim another provider login succeeded', async () => {
  const p = await page({ hash: '#auth=line-success', session: { provider: 'kakao', user: { name: '', email: '' } } });
  assert.equal(p.get('#auth-message').dataset.error, 'true');
  assert.match(p.get('#auth-message').textContent, /LINE 로그인을 확인하지 못/);
});

test('unsafe profile URLs never become image elements', async () => {
  for (const picture of ['javascript:alert(1)', 'http://example.invalid/p.png', 'https://secret@example.invalid/p.png']) {
    const p = await page({ session: { provider: 'line', user: { name: '메이트', picture } } });
    assert.equal(p.get('.auth-avatar').children.length, 0);
    assert.equal(p.get('.auth-avatar').textContent, '메');
  }
});
