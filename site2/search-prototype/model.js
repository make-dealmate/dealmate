export const CATEGORIES = [
  { id: 'auto', label: '검색어로 가이드 선택' },
  { id: 'electronics', label: '전자기기·가전' },
  { id: 'fashion', label: '의류·패션잡화' },
  { id: 'home', label: '가구·생활용품' },
  { id: 'sports', label: '스포츠·레저' },
  { id: 'hobby', label: '취미·도서·수집품' },
  { id: 'baby', label: '유아·아동용품' },
  { id: 'general', label: '기타·공통 가이드' }
];

const GUIDES = {
  electronics: ['정확한 모델명·연식과 필요한 기능이 맞는지 확인하기', '전원·핵심 기능의 작동 상태와 수리 이력 확인하기', '구성품, 계정 잠금·초기화 여부, 남은 보증 확인하기'],
  fashion: ['표기 사이즈와 실측 치수를 함께 확인하기', '오염·보풀·변색·수선한 부분 확인하기', '브랜드·소재·구성품과 필요한 구매 증빙 확인하기'],
  home: ['가로·세로·높이와 설치할 공간의 치수 비교하기', '흔들림·파손·냄새 등 실제 상태 확인하기', '분해·포장·운반 방법과 추가 운반비 확인하기'],
  sports: ['몸에 맞는 사이즈와 사용 목적에 맞는 규격 확인하기', '마모·파손·수리 이력과 주요 부품 상태 확인하기', '점검·부품 교체에 추가 비용이 드는지 확인하기'],
  hobby: ['정확한 판본·모델·버전이 찾는 것과 같은지 확인하기', '빠진 페이지·부품·구성품과 작동 상태 확인하기', '복제품 여부와 필요한 구매 증빙 확인하기'],
  baby: ['제품의 사용 대상·규격과 제조 시기 확인하기', '위생 상태·파손·수리 이력과 빠진 부품 확인하기', '제조사 안내와 리콜 여부를 별도로 확인하기'],
  general: ['상품명·모델·크기 등 원하는 조건과 맞는지 확인하기', '하자·사용 흔적·수리 이력과 빠진 구성품 확인하기', '직접 확인할 방법과 인수 조건 정하기']
};
const RULES = [
  ['baby', /유모차|아기|유아|아동|카시트|분유|젖병/iu],
  ['sports', /자전거|캠핑|텐트|골프|낚시|헬스|러닝|스키|보드|라켓/iu],
  ['electronics', /노트북|맥북|컴퓨터|아이폰|갤럭시|스마트폰|태블릿|아이패드|카메라|모니터|냉장고|세탁기|청소기|에어컨|전자레인지|스피커|이어폰|헤드폰|에어팟|닌텐도|플스/iu],
  ['fashion', /옷|코트|패딩|자켓|재킷|셔츠|바지|치마|원피스|가방|운동화|구두|신발|지갑|목걸이|시계/iu],
  ['home', /책상|의자|식탁|소파|침대|서랍|선반|가구|수납|그릇|냄비|커튼|조명/iu],
  ['hobby', /도서|전집|소설|만화|레고|피규어|포토카드|보드게임|기타|피아노|악기|음반/iu]
];

function clean(value, max, label) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/gu, ' ').trim();
  if (text.length > max) throw new Error(`${label}은 ${max}자 이내로 입력해 주세요.`);
  return text;
}

export function parseBudget(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (!/^\d+$/.test(text)) throw new Error('예산은 0 이상의 정수로 입력해 주세요.');
  const budget = Number(text);
  if (!Number.isSafeInteger(budget) || budget > 1000000000000) throw new Error('예산은 1조 원 이하로 입력해 주세요.');
  return budget;
}

export function detectCategory(query) {
  return RULES.find(([, pattern]) => pattern.test(query))?.[0] || 'general';
}

// These are ordinary, user-opened web search pages, not data API endpoints.
// URL shapes were checked using each marketplace's search UI on 2026-10-19.
export function searchLinks(query) {
  const text = clean(query, 240, '검색어');
  if (!text) throw new Error('검색어를 입력해 주세요.');
  const daangn = new URL('https://www.daangn.com/kr/search/buy-sell/');
  daangn.searchParams.set('q', text);
  const encoded = encodeURIComponent(text);
  return [
    { id: 'daangn', name: '당근', mark: '당', url: daangn.href, home: 'https://www.daangn.com/kr/search/buy-sell/', description: '관심 지역을 선택하고 가까운 매물을 살펴보세요.', note: '지역은 당근에서 직접 선택' },
    { id: 'bunjang', name: '번개장터', mark: '번', url: `https://m.bunjang.co.kr/keywords/${encoded}`, home: 'https://m.bunjang.co.kr/', description: '카테고리·가격·상품 상태를 골라 범위를 좁혀보세요.', note: '가격·상태 필터는 번개장터에서 설정' },
    { id: 'joongna', name: '중고나라', mark: '중', url: `https://web.joongna.com/search/${encoded}`, home: 'https://web.joongna.com/', description: '검색 결과에서 가격과 거래 조건을 확인해보세요.', note: '가격·배송 조건은 중고나라에서 설정' }
  ];
}

export function createPlan(input) {
  const item = clean(input.item, 100, '찾는 물건');
  const keywords = clean(input.keywords, 100, '추가 검색어');
  const area = clean(input.area, 80, '희망 지역');
  const notes = clean(input.notes, 500, '확인할 조건');
  if (!item) throw new Error('찾는 물건을 입력해 주세요.');
  if (!CATEGORIES.some(c => c.id === input.category)) throw new Error('품목 가이드를 선택해 주세요.');
  if (!['any', 'direct', 'delivery'].includes(input.method)) throw new Error('거래 방식을 선택해 주세요.');
  const budget = parseBudget(input.budget);
  const query = [...new Set(`${item} ${keywords}`.trim().split(/\s+/u))].join(' ');
  const category = input.category === 'auto' ? detectCategory(query) : input.category;
  const categoryLabel = CATEGORIES.find(c => c.id === category).label;
  const methodLabel = { any: '거래 방식 미정', direct: '직거래 선호', delivery: '택배 선호' }[input.method];
  const criteria = [budget === null ? '예산 미정' : `총예산 ${budget.toLocaleString('ko-KR')}원`, area ? `희망 지역 ${area}` : '지역 미정', methodLabel];
  const checks = [
    '판매 중인지와 실제 구매 가능한 가격 확인하기',
    budget === null ? '상품값·배송비·수수료를 합한 총액 확인하기' : `상품값·배송비·수수료를 합쳐 ${budget.toLocaleString('ko-KR')}원 안에 드는지 확인하기`,
    ...GUIDES[category],
    input.method === 'direct' ? '방문 전 거래 장소·시간과 현물 확인 방법 정하기' : input.method === 'delivery' ? '배송 방식·포장·배송비와 플랫폼 내 결제 조건 확인하기' : '직거래 또는 택배 가능 여부와 수령 조건 확인하기'
  ];
  if (notes) checks.push(`내가 추가한 조건: ${notes}`);
  return { item, keywords, query, area, notes, budget, method: input.method, methodLabel, category, categoryLabel, automatic: input.category === 'auto', criteria, checks, links: searchLinks(query) };
}

export function planText(plan) {
  return [
    'Dealmate · 검색 준비 메모', `검색어: ${plan.query}`, ...plan.criteria,
    '', '검색어만 장터로 전달됩니다. 예산·지역·거래 방식은 각 장터에서 직접 설정하세요.',
    '', ...plan.links.map(link => `${link.name}: ${link.url}`),
    '', '구매 전 확인할 것', ...plan.checks.map((check, i) => `${i + 1}. ${check}`),
    '', '실제 매물·가격을 조회한 결과가 아닙니다.'
  ].join('\n');
}
