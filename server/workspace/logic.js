// Pure, local rules. Never send the listing, target, answers or budget to a service.
export function won(raw) {
  const text = String(raw ?? '').replace(/\s/g, '').replace(/원$/, '');
  if (!text) return null;
  const match = /^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,4})?)(만|천)?$/.exec(text);
  if (!match) throw new Error('금액을 350000, 350,000원 또는 35만 원처럼 입력해 주세요.');
  const [whole, part = ''] = match[1].replaceAll(',', '').split('.');
  const scale = match[2] === '만' ? 4 : match[2] === '천' ? 3 : 0;
  const amount = Number(whole + part.padEnd(scale, '0'));
  if (part.length > scale || !Number.isSafeInteger(amount) || amount > 100000000) throw new Error('금액은 0원부터 1억 원까지 원 단위로 입력해 주세요.');
  return amount;
}
const fmt = n => n.toLocaleString('ko-KR') + '원';
export const refused = text => /(?:네고|에누리|흥정|절충|가격\s*(?:인하|조정)?|할인|깎[기아]?)(?:는|은|이|가|해|주기|기|\s)*(?:불가|금지|어려|안\s*돼|안\s*되|안\s*됩|없|사절|거절|고정|안\s*해|안\s*하|안\s*합|안\s*받|[xX×❌])|정가만|가격\s*고정|더\s*못\s*깎/.test(text);
const unknown = v => v == null || !String(v).trim() || /미확인|모름|모르겠|확인\s*필요|알\s*수\s*없|아마|같아|같습|기억이?\s*안|정도일|불확실|미정|\?/.test(v);
const labels = {
  model: /^(?:모델(?:명)?|규격|제품명)/, condition: /^(?:상태|하자|수리(?: 이력)?)/,
  operation: /^작동(?: 상태)?/, parts: /^(?:교체 부품|부품 교체|교체 이력)/,
  accessories: /^(?:구성품|포함(?:품)?|구성)/, method: /^(?:거래(?: 방법| 방식)?|지역|장소)/,
  battery: /^배터리(?: 상태| 성능)?/, purchase: /^(?:구입일|구매일|구매 시기|구매 날짜)/, storage: /^(?:용량|저장장치)/
};

// Only pre-fill unambiguous suggestions. The form remains editable until explicitly saved.
export function extract(text) {
  const pick = { declined: refused(text) };
  const url = text.match(/https:\/\/[^\s<>"']+/)?.[0];
  if (url) pick.reference = url;
  const lines = text.replace(/https?:\/\/\S+/g, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const amounts = [];
  const shipping = [];
  for (const line of lines) {
    const ship = /(?:배송비|택배비|운송비)/.test(line);
    if (/무료\s*배송|배송비\s*무료|배송비\s*포함/.test(line) && !/아님|불가|아니|제외|미포함|별도|조건|이상/.test(line)) shipping.push(0);
    const amountsInLine = [...line.matchAll(/(?<![\d.,~-])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:[만천]\s*원?|원)(?!\d)/g)];
    const costLabel = /^(?:판매가|판매 가격|가격|판매금액|배송비|택배비)\s*[:：]?\s*/;
    if (amountsInLine.length <= 1 && !/[~∼～]|구매가|정가|구입가|원가|신품가|할인|가격대|부터|희망가|추가금|보증금|선금|수리비|수수료|구매일|이상|이하|교체비|구입일/.test(line)) {
      const token = amountsInLine[0]?.[0] ?? (costLabel.test(line) && line.replace(costLabel, ''));
      if (token) {
        try {
          const n = won(token);
          if (n !== null) (ship && !/무료|포함/.test(line) ? shipping : amounts).push(n);
        } catch { /* Leave uncertain amounts for manual entry. */ }
      }
    }
    let matched = false;
    for (const [key, label] of Object.entries(labels)) {
      if (!label.test(line)) continue;
      const tail = line.replace(label, '');
      if (!/^[\s:：]/.test(tail)) continue;
      const v = tail.replace(/^[\s:：]+/, '');
      if (v && v.length <= 500) pick[key] = v;
      matched = true;
    }
    if (!matched && !pick.title && !ship && !costLabel.test(line) && !refused(line) && line === lines[0]) {
      const title = line.replace(amountsInLine[0]?.[0] ?? '', '').replace(/^제목\s*[:：]\s*/, '').trim();
      if (title && title.length <= 100) pick.title = title;
    }
    if (!pick.method && /직거래|택배/.test(line) && !ship && !/불가|안\s*됨|안\s*해|안\s*됩|안\s*돼|안\s*되|어려|사절|[xX]/.test(line)) {
      pick.method = ['직거래','택배'].filter(s=>line.includes(s)).join(' · ');
    }
  }
  if (new Set(amounts).size === 1) pick.price = amounts[0];
  if (new Set(shipping).size === 1) pick.shipping = shipping[0];
  return pick;
}

export const isDevice = title => /갤럭시|아이폰|카메라|디카|노트북|맥북|스마트폰|휴대폰|태블릿|아이패드|이어폰|에어팟|배터리|헤드폰|워치|스위치|폰\b|laptop|iphone|ipad|camera|galaxy/i.test(title);
export const statusLabels = { open:'미확인', available:'판매 중 확인', reserved:'예약 중', sold:'판매 완료', hidden:'숨김', deleted:'삭제', waiting:'답변 대기', held:'보류', chosen:'최종 후보' };
export const saleLifetime = 60 * 60 * 1000;
export function saleTime(value) {
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return null;
  const t=Date.parse(value);
  return Number.isFinite(t) && new Date(t).toISOString()===value ? t : null;
}
export function freshSale(value, now=Date.now()) {
  const t=saleTime(value);
  return t!==null && t<=now && now-t<saleLifetime;
}
export const checkable = url => typeof url==='string' && /^https:\/\/(?:m\.bunjang\.co\.kr\/products|web\.joongna\.com\/product)\/[0-9]{1,16}\/?$/.test(url);
export function saleProof(row) {
  return checkable(row.reference) && (row.evidence==='buy-button' ||
    (row.evidence==='offer' && row.reference.startsWith('https://web.joongna.com/')));
}
export function purchaseShown(row, now=Date.now()) {
  return row.status==='available' && saleProof(row) &&
    Number.isSafeInteger(row.price) && row.price>0 && freshSale(row.checkedAt,now);
}
export function comparable(item) {
  return item.status === 'available' && (!item.checkedAt || freshSale(item.checkedAt));
}
export const stopped = item => ['reserved','sold','held','hidden','deleted'].includes(item.status);
export function saleWarning(text) {
  if (/숨겨진\s*상품|숨김|비공개\s*상품/.test(text)) return 'hidden';
  if (/삭제된\s*상품|상품이?\s*삭제|게시글이?\s*삭제|^삭제$/.test(text)) return 'deleted';
  if (/판매\s*완료|거래\s*(?:완료|종료)|이미\s*팔렸|판매\s*종료|품절|판매\s*중지|구매\s*불가|SOLD\s*OUT/i.test(text)) return 'sold';
  if (/예약\s*(?:중|완료|됐|되었|잡혔)|거래\s*예약|거래\s*중|^예약$/.test(text)) return 'reserved';
  return '';
}
export function collectQuestions(item, plan, base) {
  const qs = [];
  const key = item.title + ' ' + plan.item;
  if (['open','waiting'].includes(item.status)) qs.push(['status', '판매 여부', '아직 구매할 수 있을까요?']);
  if (item.ask && unknown(item.specific)) qs.push(['specific','이 매물의 확인점',item.ask]);
  if (isDevice(key) || item.kind === 'notebook' || item.device) {
    if (unknown(item.purchase)) qs.push(['purchase','최초 구매일','처음 구입하신 날짜를 알려주실 수 있을까요?']);
    if (unknown(item.parts)) qs.push(['parts','교체 부품','교체한 부품이 있다면 어떤 부품을 언제 교체하셨나요?']);
    if (unknown(item.facts.battery.value) && !qs.some(q=>q[0]==='battery')) qs.push(['battery','배터리 수명',/카메라|디카|camera/i.test(key) ? '완전히 충전하면 보통 사진을 몇 장 정도 찍을 수 있나요?' : '배터리 성능이나 한 번 충전했을 때의 사용 시간을 알 수 있을까요?']);
    if (unknown(item.operation)) qs.push(['operation','작동 상태', /카메라|디카|camera/i.test(key) ? '전원을 켜고 줌과 플래시를 사용하는 모습을 짧은 영상으로 볼 수 있을까요?' : '주요 기능이 작동하는지 사진이나 짧은 영상으로 확인할 수 있을까요?']);
  }
  for (const q of base) if (!q.buyerOnly && !qs.some(t=>t[0]===q.key)) qs.push([q.key, q.label, q.question]);
  if (plan.must && unknown(item.match)) qs.push(['match', '내 조건', '추가로 확인하고 싶은 부분이 있어요. ' + plan.must]);
  if (plan.area && !item.facts.method.value?.includes(plan.area) && plan.method !== 'delivery' && unknown(item.area)) qs.push(['area','거래 지역',plan.area + '에서 직거래할 수 있을까요?']);
  if (plan.when && unknown(item.schedule)) qs.push(['schedule','희망 일정',plan.when + '에 거래 가능하실까요?']);
  return qs;
}

// Sort the next checks, not the quality of goods. Incomplete amounts are lower bounds.
export function nextCheck(rows) {
  const active=rows.filter(r=>comparable(r.item));
  const eligible=active.filter(r=>r.budget.type!=='warn' && !r.mismatch && r.item.facts.price.value!==null);
  if (!eligible.length) return active.length ? '판매가가 확인되고 예산과 거래 방식이 맞는 후보를 더 찾아보세요.' : '';
  const complete=eligible.filter(r=>r.total.complete);
  const pool=complete.length?complete:eligible;
  const min=Math.min(...pool.map(r=>r.total.known));
  const best=pool.filter(r=>r.total.known===min);
  const names=best.map(r=>String.fromCharCode(65+rows.indexOf(r))).join(' · ');
  const first=best[0];
  const basis=complete.length ? '총액 '+fmt(min) : '현재 확인된 금액 '+fmt(min)+' 이상';
  const question=first.qs.find(q=>q[0]==='specific')?.[2] || first.qs[0]?.[2];
  const reason=first.total.complete ? '상태와 필수 조건을 대조하세요.' : first.total.missing.join('·')+' 확인 전에는 최종 가격을 알 수 없어요.';
  const ask=question && best.length===1 ? ' 먼저 물어보세요. “'+question+'”':'';
  return names+' 후보부터 확인해 보세요. '+basis+' · '+reason+ask;
}

export function inquiry(qs, followUp) {
  if (!qs.length) return '';
  const intro = followUp ? '답변 감사합니다! 조금 더 확인하고 싶어요.' : '안녕하세요! 올려주신 상품을 보고 연락드려요.';
  return [intro, ...qs.map(q=>q[2])].join('\n');
}
export function negotiate(item, plan, total) {
  if (item.declined) return {error:'판매자가 가격 조정을 거절해 제안을 중단했어요.'};
  if (!comparable(item)) return {error:'판매 중임을 확인한 매물만 가격을 제안할 수 있어요.'};
  const ask = item.facts.price.value;
  const target = item.offer ?? plan.goal;
  if (!target) return {error:'희망 상품가를 입력하면 제안 문장을 만들어요.'};
  if (ask === null) return {error:'먼저 판매가를 확인해 주세요.'};
  if (target >= ask) return {error:'판매가가 이미 희망 상품가 이하예요.'};
  const min = total.known - ask + target;
  if (plan.budget !== null && min > plan.budget) return {error:'제안해도 확인된 비용이 총예산을 넘어요. 희망가를 조정해 주세요.'};
  const delivery = plan.method === 'direct' ? '직거래로 ' : plan.method === 'delivery' ? '택배 거래로 ' : '';
  const when = plan.when ? ' ' + plan.when + '에 거래할 수 있을까요?' : '';
  return {text:'안녕하세요! 혹시 ' + delivery + '상품 가격을 ' + fmt(target) + '에 맞춰 주실 수 있을까요?' + when + ' 어려우시면 편하게 말씀해 주세요.', target, min,
    note: total.complete ? '제안이 수락되면 예상 총액 ' + fmt(min) : '확인된 비용 기준 최소 ' + fmt(min) + ' · ' + total.missing.join(', ') + ' 미확인'};
}

export function overview(rows, plan) {
  const active = rows.filter(r => comparable(r.item));
  if (!active.length) return '판매 중으로 확인된 매물이 없어요.';
  const inBudget = active.filter(r => r.total.complete && (plan.budget === null || r.total.known <= plan.budget));
  const missing = active.filter(r=>!r.total.complete).length;
  if (!inBudget.length) return missing ? '아직 예산 안에서 확정된 총액이 없어요. 물음표가 있는 비용부터 확인하세요.' : '확인한 총액이 모두 예산을 넘어요.';
  const min = Math.min(...inBudget.map(r=>r.total.known));
  const names = inBudget.filter(r=>r.total.known===min).map(r=>r.item.title).join(' · ');
  const prefix = inBudget.length === 1 ? '확인된 총액' : '총액이 확인된 후보 중 최저가';
  return prefix + ' · ' + names + ' ' + fmt(min) + (missing ? ' (총액 미확인 ' + missing + '개 제외)' : '') + '. 상태와 필수 조건도 비교하세요.';
}
