import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { handleContact } from '../server/contact.mjs';

const origin = 'https://thedealmate.com';
const base = { id: randomUUID(), message: '매물 비교 문의', source: 'AI' };
const request = (data, from = origin) => new Request(origin + '/api/contact', {
  method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
});

test('preview returns the formatted note without delivering anything', async () => {
  let calls = 0;
  const res = await handleContact(request(base), { preview: true, deliver: () => calls++ });
  assert.deepEqual(await res.json(), { status: 'preview', body: '유입 경로: AI\n답장받을 이메일: 미입력\n\n문의 내용\n매물 비교 문의' });
  assert.equal(calls, 0);
});

test('delivery includes optional fields, and success requires provider acceptance', async () => {
  let outgoing;
  const res = await handleContact(request({ ...base, source: '', replyEmail: 'test@example.com' }), {
    deliver: async value => { outgoing = value; }
  });
  assert.equal(outgoing.id, base.id);
  assert.match(outgoing.body, /유입 경로: 선택 안 함\n답장받을 이메일: test@example.com/);
  assert.equal((await res.json()).status, 'sent');
  const unavailable = await handleContact(request(base), { deliver: async () => { throw Error(); } });
  assert.equal(unavailable.status, 503);
});

test('invalid or cross-site submissions never reach the delivery function', async () => {
  let calls = 0;
  for (const bad of [{ message: ' ' }, { message: '가'.repeat(2001) }, { source: 'invalid' },
    { replyEmail: 'invalid' }, { id: '' }, { message: 'a'.repeat(17000) }]) {
    const res = await handleContact(request({ ...base, ...bad }), { deliver: () => calls++ });
    assert.equal(res.status, 400);
  }
  assert.equal((await handleContact(request(base, 'https://example.com'), { deliver: () => calls++ })).status, 403);
  assert.equal(calls, 0);
});

test('Apps Script sends only once on repeated requests and preserves uncertain delivery', async () => {
  const script = await readFile(new URL('../server/apps-script/contact.gs', import.meta.url), 'utf8');
  const token = randomUUID();
  const props = new Map([['CONTACT_SCRIPT_TOKEN', token]]);
  const sends = [];
  let fail = false;
  const context = vm.createContext({
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: value => ({ setMimeType: () => JSON.parse(value) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k),
      getProperties: () => Object.fromEntries(props), setProperty: (k, v) => props.set(k, v), deleteProperty: k => props.delete(k) }) },
    MailApp: { getRemainingDailyQuota: () => 30, sendEmail(...args) { sends.push(args); if (fail) throw Error('timeout'); } }
  });
  vm.runInContext(script, context);
  const post = (id, secret = token) => {
    const contents = JSON.stringify({ token: secret, id, body: '문의 원문' });
    return context.doPost({ postData: { length: Buffer.byteLength(contents), contents } });
  };
  assert.equal(post(base.id, '').sent, false);
  assert.equal(post(base.id).sent, true);
  assert.equal(post(base.id).sent, true);
  assert.deepEqual(sends, [['makedealmate@gmail.com', '[Dealmate] 홈페이지 문의', '문의 원문']]);
  fail = true;
  const uncertain = randomUUID();
  assert.throws(() => post(uncertain), /timeout/);
  assert.equal(post(uncertain).sent, false);
  assert.equal(sends.length, 2);
});
