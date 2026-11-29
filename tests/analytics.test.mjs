import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../site2/public/analytics.js', import.meta.url), 'utf8');

function openPage({ saved = null, host = 'https://thedealmate.com' } = {}) {
  const scripts = [];
  const elements = new Map();
  const window = new EventTarget();
  let reloads = 0;
  const document = {
    head: { append: script => scripts.push(script.src) },
    referrer: 'https://example.com/private',
    createElement: () => ({}),
    querySelector(selector) {
      if (!elements.has(selector)) {
        const element = Object.assign(new EventTarget(), { hidden: true, setAttribute() {}, focus() {} });
        elements.set(selector, element);
      }
      return elements.get(selector);
    }
  };
  const location = { origin: host, href: host + '/?utm_source=demo&email=private#contact', reload() { reloads++; } };
  const localStorage = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
  runInNewContext(source, { document, window, location, localStorage, URL });
  const click = id => elements.get('#analytics-' + id).dispatchEvent(new Event('click'));
  return { scripts, click, window, panel: elements.get('#analytics-consent'), reloads: () => reloads };
}

test('no analytics requests before consent, after denial, or on preview origins', () => {
  const page = openPage();
  assert.equal(page.panel.hidden, false);
  page.click('deny');
  assert.equal(page.panel.hidden, true);
  assert.deepEqual(page.scripts, []);
  assert.deepEqual(openPage({ saved: 'denied' }).scripts, []);
  assert.deepEqual(openPage({ saved: 'granted', host: 'http://localhost:4174' }).scripts, []);
});

test('consent loads both tools once, filters URLs, and withdrawal disables collection', () => {
  const page = openPage();
  page.click('allow');
  page.click('allow');
  assert.equal(page.scripts.length, 2);
  const config = page.window.dataLayer.filter(call => call[0] === 'config');
  assert.equal(config.length, 1);
  assert.equal(config[0][2].page_location, 'https://thedealmate.com/?utm_source=demo');
  assert.equal(config[0][2].page_referrer, 'https://example.com');
  assert.equal(page.window.clarity.q[0][1].ad_Storage, 'denied');
  page.click('settings');
  assert.equal(page.panel.hidden, false);
  page.click('deny');
  assert.equal(page.window['ga-disable-' + config[0][1]], true);
  assert.equal(page.window.clarity.q.at(-1)[1].analytics_Storage, 'denied');
  assert.equal(page.reloads(), 1);
  assert.equal(openPage({ saved: 'granted' }).scripts.length, 2);
});
