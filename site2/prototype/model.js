export const MAX_LISTINGS = 3;
export const FIELDS = [
  { key: 'model', label: '모델·CPU', question: '정확한 모델명과 CPU를 알려주실 수 있을까요?' },
  { key: 'ram', label: '메모리', question: '메모리는 몇 GB인가요?' },
  { key: 'storage', label: '저장장치', question: '저장장치의 종류와 용량은 어떻게 되나요?' },
  { key: 'battery', label: '배터리', question: '배터리 상태나 완충 후 사용 시간을 확인할 수 있을까요?' },
  { key: 'condition', label: '하자·수리 이력', question: '기능 이상, 외관 하자, 수리 이력이 있는지 알려주실 수 있을까요?' },
  { key: 'accessories', label: '구성품', question: '충전기를 포함해 어떤 구성품이 제공되나요?' },
  { key: 'method', label: '거래 방법', question: '가능한 거래 방법과 수령 조건을 알려주실 수 있을까요?' }
];
const KEYS = new Set([...FIELDS.map(f => f.key), 'price', 'shipping', 'fee']);
const MONEY = new Set(['price', 'shipping', 'fee']);
export const GENERAL_FIELDS = [
  { key: 'model', label: '모델·크기·규격', question: '정확한 모델명이나 크기·규격을 알려주실 수 있을까요?' },
  FIELDS.find(f => f.key === 'condition'),
  { key: 'accessories', label: '구성품', question: '포함된 구성품과 빠진 부품이 있는지 알려주실 수 있을까요?' },
  FIELDS.find(f => f.key === 'method')
];
export const fieldsFor = listing => listing.kind === 'general' ? GENERAL_FIELDS : FIELDS;
export const blankState = () => ({ version: 2, criteria: { budget: null, ram: null, purpose: '', must: '' }, listings: [] });
export const money = value => value === null ? '미확인' : `${value.toLocaleString('ko-KR')}원`;
export const needsCheck = value => value === null || (typeof value === 'string' && /미확인|모름|모르겠|확인 필요|알 수 없/.test(value));

export function parseMoney(value) {
  if (value === '' || value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) throw new Error('금액과 용량은 0 이상의 정수로 입력해 주세요.');
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n > 100000000) throw new Error('입력값이 너무 큽니다.');
  return n;
}

export function safeReference(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.length > 2000) throw new Error('참고 링크가 너무 깁니다.');
  let url;
  try { url = new URL(raw); } catch { throw new Error('참고 링크는 https://로 시작하는 주소를 입력해 주세요.'); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) {
    throw new Error('참고 링크는 계정 정보가 없는 HTTPS 주소만 사용할 수 있습니다.');
  }
  return url.href;
}

export function createListing(input, id = crypto.randomUUID()) {
  const title = String(input.title || '').trim();
  if (!title || title.length > 100) throw new Error('후보 이름을 1~100자로 입력해 주세요.');
  const kind = input.kind ?? 'notebook';
  if (!['general', 'notebook'].includes(kind)) throw new Error('비교할 물품 유형을 선택해 주세요.');
  const listing = { id, title, kind, reference: safeReference(input.reference), facts: {}, answers: [], draft: null, sample: Boolean(input.sample) };
  for (const key of KEYS) {
    let value = MONEY.has(key) || key === 'ram' ? parseMoney(input[key]) : String(input[key] || '').trim();
    if (key === 'ram' && value !== null && (value < 1 || value > 1024)) throw new Error('메모리는 1~1024 GB로 입력해 주세요.');
    if (typeof value === 'string' && value.length > 500) throw new Error('항목별 내용은 500자 이내로 입력해 주세요.');
    listing.facts[key] = { value: value === '' ? null : value, source: input.sample ? '가상 예시' : '직접 입력' };
  }
  return listing;
}

export function totalCost(listing) {
  const values = ['price', 'shipping', 'fee'].map(k => listing.facts[k].value);
  return { known: values.reduce((sum, v) => sum + (v ?? 0), 0), complete: values.every(v => v !== null), missing: ['판매가', '배송·이동비', '추가 수수료'].filter((_, i) => values[i] === null) };
}

export function questions(listing) {
  const result = fieldsFor(listing).filter(f => needsCheck(listing.facts[f.key].value)).map(f => ({ ...f }));
  if (listing.facts.price.value === null) result.unshift({ key: 'price', label: '판매가', question: '현재 판매 가격을 알려주실 수 있을까요?' });
  if (listing.facts.shipping.value === null) result.push({ key: 'shipping', label: '배송·이동비', question: '배송비나 수령에 추가로 드는 비용이 있나요?' });
  if (listing.facts.fee.value === null) result.push({ key: 'fee', label: '추가 수수료', question: '결제 화면에서 구매자가 부담하는 추가 수수료를 확인해 주세요.', buyerOnly: true });
  return result;
}

export function draftQuestions(listing) {
  const items = questions(listing).filter(q => !q.buyerOnly);
  return items.length ? `안녕하세요. 상품 구매를 검토하고 있어 몇 가지 확인 부탁드립니다.\n\n${items.map((q, i) => `${i + 1}. ${q.question}`).join('\n')}\n\n감사합니다.` : '기본 확인 항목이 모두 입력되어 있습니다. 원문과 실제 상태를 다시 확인해 주세요.';
}

export function setDraft(listing, text) {
  if (text !== null && (typeof text !== 'string' || text.length > 5000)) throw new Error('질문 초안은 5000자 이내로 입력해 주세요.');
  return { ...listing, draft: text };
}

export function budgetStatus(listing, budget) {
  if (budget === null) return { text: '예산 미설정', type: 'neutral' };
  const total = totalCost(listing);
  if (total.known > budget) return { text: `예산 ${money(total.known - budget)} 초과`, type: 'warn' };
  return total.complete ? { text: `예산 안 · ${money(budget - total.known)} 여유`, type: 'good' } : { text: '총액 확인 후 예산 판단', type: 'neutral' };
}

// A saved reply is evidence to review, not an automatically verified fact.
export function addAnswer(listing, input, id = crypto.randomUUID()) {
  if (listing.answers.length >= 50) throw new Error('이 시제품에서는 후보당 답변을 50개까지 기록할 수 있습니다.');
  if (!KEYS.has(input.field)) throw new Error('확인할 항목을 선택해 주세요.');
  const text = String(input.text || '').trim();
  if (!text || text.length > 2000) throw new Error('답변 내용을 1~2000자로 입력해 주세요.');
  const next = structuredClone(listing);
  const previous = structuredClone(next.facts[input.field]);
  let applied = null;
  if (input.apply) {
    applied = MONEY.has(input.field) || input.field === 'ram' ? parseMoney(input.value) : String(input.value || '').trim();
    if (applied === null || applied === '') throw new Error('비교표에 반영할 값을 입력해 주세요.');
    if (typeof applied === 'string' && applied.length > 500) throw new Error('반영할 값은 500자 이내로 입력해 주세요.');
    if (input.field === 'ram' && (applied < 1 || applied > 1024)) throw new Error('메모리는 1~1024 GB로 입력해 주세요.');
    next.facts[input.field] = { value: applied, source: '답변을 보고 직접 반영', answerId: id };
  }
  next.answers.push({ id, field: input.field, text, applied, previous, at: new Date().toISOString() });
  return next;
}

export function validateState(raw) {
  if (!raw || ![1, 2].includes(raw.version) || !Array.isArray(raw.listings) || raw.listings.length > MAX_LISTINGS) throw new Error('Dealmate 시제품에서 내보낸 파일을 선택해 주세요.');
  const next = blankState();
  next.criteria = { budget: parseMoney(raw.criteria?.budget), ram: parseMoney(raw.criteria?.ram), purpose: String(raw.criteria?.purpose || '').slice(0, 200), must: String(raw.criteria?.must || '').slice(0, 500) };
  if (next.criteria.ram !== null && (next.criteria.ram < 1 || next.criteria.ram > 1024)) throw new Error('메모리 기준이 올바르지 않습니다.');
  const seen = new Set();
  next.listings = raw.listings.map(item => {
    if (!item || typeof item !== 'object') throw new Error('후보 정보가 올바르지 않습니다.');
    if (typeof item.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(item.id) || seen.has(item.id)) throw new Error('후보 식별자가 올바르지 않습니다.');
    seen.add(item.id);
    const values = Object.fromEntries([...KEYS].map(key => [key, item.facts?.[key]?.value]));
    const listing = createListing({ ...values, title: item.title, kind: raw.version === 1 ? 'notebook' : item.kind, reference: item.reference, sample: item.sample }, item.id);
    listing.draft = setDraft(listing, item.draft ?? null).draft;
    if (!Array.isArray(item.answers) || item.answers.length > 50) throw new Error('답변 기록이 올바르지 않습니다.');
    listing.answers = item.answers.map(a => {
      if (!KEYS.has(a.field) || typeof a.text !== 'string' || a.text.length > 2000 || !a.text.trim() || typeof a.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(a.id) || !Number.isFinite(Date.parse(a.at))) throw new Error('답변 기록이 올바르지 않습니다.');
      return { id: a.id, field: a.field, text: a.text, at: new Date(a.at).toISOString(), applied: a.applied == null ? null : String(a.applied).slice(0,500) };
    });
    for (const key of KEYS) {
      const fact = item.facts?.[key];
      if (fact?.source === '답변을 보고 직접 반영' && listing.answers.some(a => a.id === fact.answerId && a.field === key)) listing.facts[key] = { ...listing.facts[key], source: fact.source, answerId: fact.answerId };
    }
    return listing;
  });
  return next;
}

export function sampleState(kind = 'notebook') {
  const state = blankState();
  if (kind === 'general') {
    state.criteria = { budget: 200000, ram: null, purpose: '가까운 거리 이동용 접이식 자전거', must: '접힘 기능, 브레이크 상태 확인' };
    state.listings = [
      createListing({ kind, title: '접이식 자전거 A', price: 150000, model: '20인치 · 가상 모델 A', condition: '사용 흔적 있음 · 수리 이력 미확인', method: '직접 수령', sample: true }, 'sample-a'),
      createListing({ kind, title: '접이식 자전거 B', price: 180000, shipping: 10000, fee: 0, model: '20인치 · 가상 모델 B', condition: '생활 흠집 · 수리 없음 (가상 설명)', accessories: '자물쇠 포함', method: '직접 수령', sample: true }, 'sample-b'),
      createListing({ kind, title: '접이식 자전거 C', price: 120000, shipping: 0, model: '크기 미확인', accessories: '구성품 미확인', sample: true }, 'sample-c')
    ];
    return state;
  }
  state.criteria = { budget: 700000, ram: 16, purpose: '문서 작업·온라인 수업', must: '충전기 포함, 배터리 상태 확인' };
  state.listings = [
    createListing({ title: '가벼운 노트북 A', model: '가상 모델 A · CPU 미확인', price: 580000, ram: 16, storage: 'SSD 512GB', condition: '모서리 생활 흠집 · 수리 이력 미확인', accessories: '충전기 포함', method: '택배', sample: true }, 'sample-a'),
    createListing({ title: '여유 있는 노트북 B', model: '가상 모델 B · CPU 미확인', price: 650000, shipping: 0, fee: 0, ram: 16, storage: 'SSD 1TB', battery: '완충 후 약 4시간 (가상 답변)', accessories: '충전기 포함', method: '직접 수령', sample: true }, 'sample-b'),
    createListing({ title: '실속형 노트북 C', model: '가상 모델 C · CPU 미확인', price: 420000, shipping: 4000, ram: 8, storage: 'SSD 256GB', method: '택배', sample: true }, 'sample-c')
  ];
  return state;
}
