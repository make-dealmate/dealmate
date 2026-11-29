const sources = new Set(['', '네이버 검색', '구글 검색', 'AI', '지인 소개', 'SNS·유튜브', '기타']);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const json = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

async function readPayload(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 16384) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function sendContact({ id, body }) {
  const endpoint = process.env.CONTACT_SCRIPT_URL;
  const token = process.env.CONTACT_SCRIPT_TOKEN;
  if (!token || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint || '')) {
    throw new Error('Contact delivery unavailable');
  }
  const signal = AbortSignal.timeout(20000);
  let response = await fetch(endpoint, {
    method: 'POST', redirect: 'manual', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, id, body })
  });
  // ContentService serves its result from a one-time URL on Google's content host.
  if ([302, 303].includes(response.status)) {
    const location = new URL(response.headers.get('location'), endpoint);
    if (location.origin !== 'https://script.googleusercontent.com') throw new Error('Unexpected redirect');
    response = await fetch(location, { redirect: 'error', signal });
  }
  if (!response.ok || (await response.json()).sent !== true) throw new Error('Delivery unconfirmed');
}

export async function handleContact(request, { preview = false, deliver = sendContact } = {}) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (request.headers.get('origin') !== new URL(request.url).origin) return json(403, { error: 'origin' });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return json(415, { error: 'type' });
  }
  let data;
  try { data = await readPayload(request); } catch { return json(400, { error: 'invalid_input' }); }
  const { id, message, source = '', replyEmail = '' } = data || {};
  if (typeof id !== 'string' || !uuid.test(id) || typeof message !== 'string' ||
      !message.trim() || message.length > 2000 || !sources.has(source) ||
      typeof replyEmail !== 'string' || replyEmail.length > 254 ||
      (replyEmail && !/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/u.test(replyEmail))) {
    return json(400, { error: 'invalid_input' });
  }
  const body = ['유입 경로: ' + (source || '선택 안 함'), '답장받을 이메일: ' + (replyEmail || '미입력'),
    '', '문의 내용', message.trim()].join('\n');
  if (preview) return json(200, { status: 'preview', body });
  try {
    await deliver({ id, body });
    return json(200, { status: 'sent' });
  } catch {
    return json(503, { error: 'delivery_unconfirmed' });
  }
}
