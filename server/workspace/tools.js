// Dependencies are passed in so the same code runs in the private browser and in Node tests.
export function createTools(model, rules) {
  const { won, negotiate, collectQuestions, statusLabels, refused, isDevice } = rules;
  const { createListing, questions, totalCost, money, budgetStatus } = model;
  const labels = {
    status:'판매 여부', price:'판매가', shipping:'배송·이동비', fee:'구매 수수료', model:'모델·규격',
    storage:'저장 용량', ram:'메모리(GB)', purchase:'최초 구매일', parts:'교체 부품',
    battery:'배터리 수명', operation:'작동 상태', condition:'하자·수리 이력', accessories:'구성품',
    method:'거래 방법', area:'거래 지역', schedule:'거래 일정', match:'내 조건', specific:'이 매물의 확인점'
  };
  const special = ['parts','operation','purchase','match','area','schedule','specific'];
  const prices = ['price','shipping','fee'];
  const field = (item,k) => item.facts[k]?.value ?? item[k] ?? '';
  const bounded = (v,max=500) => {
    if (v == null) return '';
    if (typeof v !== 'string' || v.length > max) throw new Error('입력 항목의 형식이나 길이를 확인해 주세요.');
    return v.trim();
  };
  function plan(input={}) {
    const out = { item:bounded(input.item,100), budget:won(input.budget), goal:won(input.goal),
      area:bounded(input.area,60), method:input.method ?? 'any', when:bounded(input.when,100), must:bounded(input.must,300) };
    if (!['any','direct','delivery'].includes(out.method)) throw new Error('거래 방식을 확인해 주세요.');
    if (out.budget !== null && out.goal > out.budget) throw new Error('희망 상품가가 총예산을 넘어요.');
    return out;
  }
  function listing(input, prev) {
    const core = { ...input, kind: prev?.kind ?? (/노트북|맥북|laptop/i.test(input.title) ? 'notebook':'general'), sample:!!input.sample };
    for (const k of prices) core[k] = won(input[k]);
    const item = createListing(core, prev?.id);
    if (prev) for (const k of Object.keys(item.facts)) {
      if (prev.facts[k].value === item.facts[k].value) item.facts[k] = prev.facts[k];
    }
    const extra = Object.fromEntries(special.map(k=>[k,bounded(input[k] ?? prev?.[k])]));
    return { ...item, ...extra, answers:prev?.answers ?? [], status:prev?.status ?? 'open',
      device:Boolean(input.device), declined:Boolean(input.declined) || refused([input.condition,input.method,input.title].join(' ')),
      draft:prev?.draft ?? null, offer:prev?.offer ?? null, offerDraft:null, topics:null,
      tip:bounded(input.tip ?? prev?.tip), ask:bounded(input.ask ?? prev?.ask), found:bounded(input.found ?? prev?.found,20) };
  }
  function details(item, prefs) {
    const total = totalCost(item);
    const cost = total.complete ? money(total.known) : total.missing.length===3 ? '총액 미확인' : money(total.known) + ' + ?';
    const qs = collectQuestions(item,prefs,questions(item));
    const pending = item.topics === null ? qs.slice(0,item.ask && !item.specific?4:3) : qs.filter(q=>item.topics.includes(q[0]));
    const question = item.draft ?? rules.inquiry(pending, item.answers.length > 0);
    const deal = negotiate(item,prefs,total);
    const mismatch = (prefs.method==='direct' && /택배만|직거래 불가/.test(field(item,'method'))) ||
      (prefs.method==='delivery' && /직거래만|택배 불가/.test(field(item,'method')));
    return {item,total,qs,cost,pending,question,deal,mismatch,budget:budgetStatus(item,prefs.budget)};
  }
  function record(item, data) {
    if (!Object.hasOwn(labels, data.field) || item.answers.length >= 50) throw new Error('항목을 선택해 주세요. 매물별로 답변 50개까지 기록할 수 있어요.');
    const text = bounded(data.text,2000);
    if (!text) throw new Error('답변 내용을 입력해 주세요.');
    const k = data.field;
    let next = structuredClone(item);
    let applied = null;
    if (data.apply) {
      if (k === 'status') {
          if (!['available','reserved','sold','held'].includes(data.availability)) throw new Error('판매 여부를 선택해 주세요.');
        next.status = data.availability;
        next.checkedAt = new Date().toISOString();
        next.evidence = 'seller';
        applied = statusLabels[next.status];
      } else {
        const value = prices.includes(k) ? won(data.value) : bounded(data.value);
        if (value == null || value === '') throw new Error('비교표에 반영할 값을 입력해 주세요.');
        if (special.includes(k)) next[k] = value;
        else {
          const updated = model.addAnswer(next, {field:k,text,value,apply:true});
          next.facts = updated.facts;
        }
        applied = String(value);
      }
      next.topics = null;
      next.offerDraft = null;
    }
    const blocked=rules.saleWarning(text);
    if (blocked) {
      next.status=blocked;
      next.checkedAt=new Date().toISOString();
      next.evidence='seller';
      next.offerDraft=null;
      if (k==='status' && data.apply) applied=statusLabels[blocked];
    }
    if (data.declined || refused(text)) { next.declined = true; next.offerDraft = null; }
    next.answers.push({field:k,text,applied,at:new Date().toISOString()});
    return next;
  }
  function report(rows, prefs) {
    return rows.filter(r=>rules.comparable(r.item)).map(({item,total,qs,cost,budget,deal,mismatch})=>{
      const missing = qs.map(q=>q[1]);
      if (item.facts.fee.value===null) missing.push('결제 수수료(직접 확인)');
      const facts = Object.entries(labels).filter(([k])=>k!=='status' && field(item,k)!=='')
        .map(([k,l])=>l+' '+(prices.includes(k)?money(field(item,k)):field(item,k)));
      const blocked = ['held','sold'].includes(item.status);
      const action = blocked ? '추가 연락 중단' : mismatch ? '선호 거래 방식과 달라요.' :
        budget.type==='warn' ? '예산 초과 · 거래 조건 재검토' :
        missing.length ? '확인 필요 · '+missing.join(', ') : '원문과 실물을 대조하고 직접 결정하세요.';
      return [(item.sample?'[가상 예시] ':'')+item.title+' · '+(rules.saleProof(item)?'구매 가능 표시':statusLabels[item.status]),
        '총액 '+cost+' / '+budget.text, facts.join(' · '),
        total.complete ? '' : '빠진 비용 · '+total.missing.join(', '),
        deal.target ? '제안 예정 '+money(deal.target)+' / '+deal.note : item.declined?'가격 조정 중단':'',
        action, item.found ? '웹 검색 후보 · '+item.found+' 기준, 최신 정보 확인 필요':'', item.reference].filter(Boolean).join('\n');
    }).join('\n\n');
  }
  // Explicit, versioned export. Never restore markup, code or arbitrary properties.
  function restore(raw) {
    if (!raw || raw.version!==3 || !Array.isArray(raw.listings) || raw.listings.length>model.MAX_LISTINGS) throw new Error('이 작업실에서 저장한 파일을 선택해 주세요.');
    const prefs = plan(raw.plan);
    const items = raw.listings.map(x=>{
      if (!x || !Object.hasOwn(statusLabels,x.status) || !Array.isArray(x.answers) || x.answers.length>50) throw new Error('매물 정보가 올바르지 않아요.');
      const facts = Object.fromEntries(Object.keys(labels).filter(k=>x.facts && Object.hasOwn(x.facts,k)).map(k=>[k,x.facts[k].value]));
      const item = listing({ ...facts, ...Object.fromEntries(special.map(k=>[k,x[k]])), title:bounded(x.title,100), reference:x.reference, device:x.device, declined:x.declined, sample:x.sample, found:x.found,tip:x.tip,ask:x.ask });
      item.answers = x.answers.map(a=>{
        if (!Object.hasOwn(labels,a.field) || !Number.isFinite(Date.parse(a.at))) throw new Error('답변 기록을 확인해 주세요.');
        return {field:a.field,text:bounded(a.text,2000),applied:a.applied==null?null:bounded(a.applied),at:new Date(a.at).toISOString()};
      });
      // A saved file cannot attest that the seller still has the item today.
      item.status=rules.stopped(x) ? x.status : 'open';
      item.offer=won(x.offer);
      item.topics=Array.isArray(x.topics)?Object.keys(labels).filter(k=>x.topics.includes(k)):null;
      item.draft=x.draft==null?null:bounded(x.draft,5000);
      item.offerDraft=item.declined || x.offerDraft==null?null:bounded(x.offerDraft,2000);
      return item;
    });
    return { version:3, plan:prefs, listings:items };
  }
  function finds(input) {
    if (!Array.isArray(input.entries) || input.entries.length>40) throw new Error('검색 결과를 확인할 수 없어요.');
    const date = bounded(input.date,10);
    if (input.entries.length && !/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('검색일을 확인해 주세요.');
    const blocked=new Set();
    const entries = [];
    for (const row of input.entries) {
      if (!row) continue;
      const ref=model.safeReference(row.reference).replace(/\/$/,'');
      if (rules.stopped(row) || ['soldout','removed','unavailable','outofstock'].includes(row.status?.toLowerCase?.()) ||
        [row.status,row.condition,row.model,row.tip,row.evidence].some(v=>rules.saleWarning(String(v??'').trim()))) blocked.add(ref);
    }
    const seen=new Set();
    for (const row of input.entries) {
      if (!row) continue;
      const ref=model.safeReference(row.reference).replace(/\/$/,'');
      if (blocked.has(ref)) continue;
      if (!ref || seen.has(ref)) continue;
      const url=new URL(ref);
      if (url.search || url.hash || url.port) continue;
      const market = ({'web.joongna.com':'중고나라','m.bunjang.co.kr':'번개장터','www.daangn.com':'당근'})[url.hostname];
      if (!market || !/^\/(?:products?\/\d+|kr\/buy-sell\/[^/]+)\/?$/.test(url.pathname)) continue;
      const name=bounded(row.model,65);
      if (!name) continue;
      seen.add(ref);
      const hit={model:name,storage:bounded(row.storage,25),price:won(row.price),shipping:won(row.shipping),
        reference:ref, tip:bounded(row.tip), ask:bounded(row.ask), market, found:date, device:isDevice(name)};
      const time=rules.saleTime(row.checkedAt);
      hit.checkedAt=time!==null && time<=Date.now()?row.checkedAt:null;
      const offered=hit.checkedAt && ['available','판매중','판매 중'].includes(row.status) &&
        rules.saleProof(row) && hit.price>0;
      hit.evidence=offered?row.evidence:'';
      hit.reason=['price','model','unreadable'].includes(row.reason)?row.reason:'';
      hit.status=offered?'available':'open';
      entries.push(hit);
    }
    return {date, query:bounded(input.query,100), entries};
  }
  return { plan, listing, details, record, report, restore, finds, labels, field, prices, special };
}
