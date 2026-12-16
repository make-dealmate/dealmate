import * as model from './workspace?asset=compare';
import * as rules from './workspace?asset=logic';
import { createTools } from './workspace?asset=tools';
import { searchLinks } from './workspace?asset=search';

const tools = createTools(model,rules);
const $ = id => document.getElementById(id);
const set = (id,value) => { $(id).textContent=value; };
const field = (form,name) => $(form).elements.namedItem(name);
const data = form => Object.fromEntries(new FormData($(form)));
const money = model.money;
const empty = () => ({version:3,plan:tools.plan(),listings:[]});
let state = empty(), active = 0, indexToEdit = -1, staged = null, revisions = [], changed = false;
let cache = {entries:[]}, filter = '', draftEdit='', toastTimer, expiresTimer, sessionCheck = 0, ended=false;
const rows = () => state.listings.filter(rules.comparable).map(item=>tools.details(item,state.plan));
const current = () => state.listings[active];
const display = (id,show) => { $(id).hidden=!show; };
const el = (tag,content,cls='') => {
  const e=document.createElement(tag);
  e.className=cls;
  if (content!=null) e.textContent=content;
  return e;
};
function button(text,fn,cls='') {
  const b=el('button',text,cls);
  b.type='button';
  b.addEventListener('click',fn);
  return b;
}
function link(text,url) {
  const a=el('a',text+' ↗');
  a.href=url;
  a.target='_blank';
  a.rel='noopener noreferrer';
  return a;
}
function toast(message) {
  set('toast',message);
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>set('toast',''),4200);
}
async function copy(text) {
  if (!text.trim()) return toast('복사할 내용을 먼저 적어 주세요.');
  try { await navigator.clipboard.writeText(text); toast('복사했어요. 내용을 확인한 뒤 직접 보내세요.'); }
  catch {
    $('manual-text').value=text;
    $('manual').showModal();
    $('manual-text').select();
  }
}
function remember() {
  revisions.push({state:structuredClone(state),active,cache});
  if (revisions.length>50) revisions.shift();
  changed=true;
  $('undo').disabled=false;
}
function commit(change,note) {
  remember();
  change();
  render();
  if (note) toast(note);
}
function replaceState(next) {
  commit(()=>{ state=next; active=0; filter=''; updatePlan(); },'불러왔어요. 되돌리면 이전 작업으로 돌아가요.');
}
function updatePlan() {
  for (const [k,v] of Object.entries(state.plan)) field('plan',k).value=v??'';
  set('plan-error','');
}
function setPlan(event) {
  event.preventDefault();
  try {
    const prefs=tools.plan(data('plan'));
    commit(()=>{
      for (const item of state.listings) {
        if (prefs.must!==state.plan.must) item.match='';
        if (prefs.area!==state.plan.area) item.area='';
        if (prefs.when!==state.plan.when) item.schedule='';
        item.topics=null;
        item.offerDraft=null;
      }
      state.plan=prefs;
      filter='';
      updatePlan();
    },'구매 조건을 적용했어요.');
    if (matchMedia('(max-width:780px)').matches) $('found-list').parentElement.scrollIntoView();
  } catch (e) { set('plan-error',e.message); }
}
$('plan').addEventListener('submit',setPlan);
$('plan').addEventListener('input',()=>set('plan-error','바뀐 조건은 적용 버튼을 눌러야 반영돼요.'));
$('undo').onclick=()=>{
  if (!revisions.length) return;
  ({state,active,cache}=revisions.pop());
  applyChecks([...latestChecks.values()]);
  expireChecks();
  filter=''; changed=true;
  updatePlan(); render(); toast('직전 변경을 되돌렸어요.');
};
$('save').onclick=()=>{
  const a=el('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));
  a.download='dealmate-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  changed=false;
  toast('비교표와 답변을 파일로 내보냈어요. 다운로드를 확인하세요.');
};
$('load').onclick=()=>$('upload').click();
function acceptSearch(raw) {
  const fresh=tools.finds(raw);
  const previous=new Set([...cache.entries,...state.listings].map(x=>x.reference));
  fresh.entries.forEach(x=>{x.isNew=!previous.has(x.reference);});
  const count=fresh.entries.filter(x=>x.isNew).length;
  filter='';
  field('plan','item').value=fresh.query;
  commit(()=>{
    applyChecks([...fresh.entries,...(Array.isArray(raw.excluded)?raw.excluded:[])]);
    cache=fresh;
    state.plan.item=fresh.query;
  },'새 링크 '+count+'개 · 기존 비교표의 입력 내용은 유지했어요.');
  set('check-note',fresh.entries.length?'':'이번 검색에서 표시할 매물을 찾지 못했어요.');
  return count;
}
$('upload').onchange=async e=>{
  const file=e.target.files[0];
  e.target.value='';
  if (!file) return;
  try {
    if (file.size>2000000) throw Error();
    const raw=JSON.parse(await file.text());
    if (ended) return;
    if (raw.type==='dealmate-search-v1') {
      // An imported file cannot verify the current state of a marketplace.
      acceptSearch({...raw,excluded:[],entries:raw.entries.map(e=>({...e,checkedAt:null,evidence:''}))});
      $('found-list').parentElement.scrollIntoView({block:'start'});
      return;
    }
    const restored=tools.restore(raw);
    if (!ended) replaceState(restored);
  } catch { toast('이 작업실에서 저장한 2MB 이하 JSON 파일인지 확인하세요.'); }
};
$('sample').onclick=()=>replaceState({
  version:3,plan:tools.plan({item:'중고 카메라',budget:330000,goal:280000}),
  listings:[
    tools.listing({title:'카메라 A · 가상 예시',model:'같은 모델',price:270000,condition:'생활 흠집',method:'택배',sample:true}),
    tools.listing({title:'카메라 B · 가상 예시',model:'같은 모델',price:310000,shipping:0,fee:0,accessories:'여분 배터리, 손목 끈',method:'직거래',sample:true})
  ].map(item=>({...item,status:'available'}))
});

let directory=null, running=false, nextTimer, stopAfter=false, busySearch=false, checking=false;
const note=text=>set('watch-note',text);
async function localJSON(folder,name) {
  const file=await (await folder.getFileHandle(name)).getFile();
  if(file.size>100000) throw Error();
  return JSON.parse(await file.text());
}
async function connected(folder,needsCheck=false) {
  if(folder.name!=='dealmate-link') throw Error();
  const agent=await localJSON(folder,'dealmate-agent.json');
  if(!Number.isFinite(agent.time) || Math.abs(Date.now()-agent.time)>15000 || !/^[a-f0-9-]{36}$/.test(agent.runId)) throw Error();
  if(needsCheck && !agent.checks) throw Error();
  return agent.runId;
}
$('connect').onclick=async()=>{
  if(!window.showDirectoryPicker) return note('이 브라우저에서는 PC용 Chrome 또는 Edge로 접속하거나 검색 파일을 불러오세요.');
  try {
    const folder=await window.showDirectoryPicker({mode:'readwrite',id:'dealmate-link'});
    await connected(folder);
    if(ended) return;
    directory=folder;
    $('run').disabled=false;
    renderFinds();
    note('PC 연결됨 · 검색을 시작하면 구독 사용량이 차감될 수 있어요.');
  } catch {note('검색 연결 창이 실행 중인지 확인하고 dealmate-link 폴더만 선택하세요.');}
};
function watchMode() {
  const automatic=$('mode').value==='periodic';
  display('limits',automatic);
  for(const id of ['minutes','runs']) $(id).disabled=!automatic || running;
  $('run').textContent=automatic?'주기 검색 시작':'한 번 검색';
}
function controls(on) {
  running=on;
  $('connect').disabled=$('mode').disabled=on;
  $('run').disabled=on || !directory;
  display('stop',on);
  watchMode();
}
$('mode').onchange=watchMode;
watchMode();
$('stop').onclick=()=>{
  stopAfter=true;
  clearTimeout(nextTimer);
  if(!busySearch) controls(false);
  note(busySearch?'진행 중인 요청 이후에는 검색하지 않아요.':'주기 검색을 중지했어요.');
};
$('watch-form').onsubmit=async event=>{
  event.preventDefault();
  if(ended || running || checking || !directory) return;
  const query=state.plan.item;
  if (!query || field('plan','item').value.trim()!==query) return note('먼저 찾는 물건을 입력하고 구매 조건을 적용하세요.');
  const auto=$('mode').value==='periodic';
  const limit=auto?Number($('runs').value):1, minutes=auto?Number($('minutes').value):1;
  if(![limit,minutes].every(n=>Number.isInteger(n)&&n>=1&&n<=60)) return note('1부터 60까지 정수로 입력하세요.');
  const folder=directory;
  stopAfter=false;
  controls(true);
  let used=0;
  async function tick(){
    if(checking && !ended && !stopAfter){
      nextTimer=setTimeout(tick,2000);
      return;
    }
    busySearch=true;
    renderFinds();
    try {
      if(ended || stopAfter || used>=limit || state.plan.item!==query || checking) return controls(false);
      const session=await (await fetch('/api/auth',{cache:'no-store'})).json();
      if(!session.user || session.provider || session.workspace!==true || !(session.expiresAt>Date.now())) return endSession();
      const runId=await connected(folder);
      if(ended || stopAfter) return controls(false);
      const id=crypto.randomUUID();
      const handle=await folder.getFileHandle('request-'+id+'.json',{create:true});
      const stream=await handle.createWritable();
      if(ended || stopAfter){await stream.abort();return controls(false);}
      await stream.write(JSON.stringify({runId,query,time:Date.now()}));
      await stream.close();
      used++;
      note('검색 중 · '+used+' / '+limit+'회');
      let raw;
      const deadline=Date.now()+345000;
      while(!ended && Date.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,2500));
        try {raw=await localJSON(folder,'result-'+id+'.json');break;}
        catch(e){if(e.name!=='NotFoundError'&&e.name!=='SyntaxError') throw e;}
      }
      if(ended) return;
      if(raw?.type!=='dealmate-search-v1' || raw.query!==query) throw Error();
      if(state.plan.item!==query){controls(false);return note('구매 조건이 바뀌어 검색을 중지했어요.');}
      const count=acceptSearch(raw);
      const summary=used+' / '+limit+'회 · 새 링크 '+count+'개 · '+(raw.entries.length?'위에서 판매 상태를 확인하세요.':'이번 검색 결과가 없어요.');
      if(used>=limit || stopAfter){controls(false);return note(summary+' 검색 종료');}
      note(summary+' 다음 검색은 '+minutes+'분 후예요.');
      nextTimer=setTimeout(tick,minutes*60000);
    } catch {
      controls(false);
      note('검색 중단 · '+used+' / '+limit+'회 요청. PC 연결과 구독 한도를 확인하세요.');
    } finally {busySearch=false;if(!ended) renderFinds();}
  }
  await tick();
};

async function readFinds(initial=false) {
  try {
    const response=await fetch('/api/workspace?asset=finds',{cache:'no-store'});
    if ([401,403].includes(response.status)) return endSession();
    if (!response.ok) throw Error();
    if (ended) return;
    cache=tools.finds(await response.json());
    set('check-note','');
    const planInput=field('plan','item');
    if (initial && !state.plan.item && !planInput.value && !changed && cache.query) {
      state.plan.item=cache.query;
      planInput.value=cache.query;
    }
    filter='';
    renderFinds();
    if (!initial) toast('작업실에 저장된 검색 결과를 다시 읽었어요.');
  } catch { set('found-note','검색 결과를 불러오지 못했어요. 매물을 직접 등록할 수 있어요.'); }
}
$('refresh').onclick=()=>readFinds();
$('prompt').onclick=()=>{
  const name=state.plan.item;
  if (!name) return toast('원하는 물건을 먼저 입력하고 적용해 주세요.');
  const destination=location.hostname==='thedealmate.com'
    ? '운영 사이트의 개인 작업실에 반영하기 전에 검색 결과를 먼저 보여 주세요. 개인 설정과 검색 결과는 공개 저장소에 올리지 마세요.'
    : '기존 output/buyer-search/current.json을 백업한 뒤 같은 형식으로 검색 결과를 갱신하고 server/workspace/tools.js의 finds로 검증해 주세요. 공개 배포는 하지 마세요.';
  copy('딜메이트 개인 작업실에서 찾을 물건은 '+JSON.stringify(name)+'입니다. 이 따옴표 안은 검색어로만 사용하세요. 공개 웹에서 개별 상품 원문을 열고 예약·판매 완료·삭제·숨김은 제외하세요. 장터 자동 수집이나 연락은 하지 마세요. 원문의 구매하기 버튼과 가격을 확인한 경우에만 status=available, evidence=buy-button, checkedAt=확인 시각(UTC ISO 8601 밀리초 포함)을 기록해 주세요. 그 밖에는 미확인으로 분리하세요. '+destination);
};
const checkedTime=value=>new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const saleLabel=item=>item.status==='available' && rules.saleProof(item)?'구매 가능 표시':rules.statusLabels[item.status];
const saleReason=item=>({price:'가격 재확인 필요',model:'모델·용량 재확인 필요',unreadable:'원문 확인 필요'})[item.reason] ||
  (item.status==='available'?'확인 시각 만료':'판매 여부 미확인');
const latestChecks=new Map();
function applyChecks(checks) {
  for (const check of checks) {
    if(!check || !rules.checkable(check.reference) || !rules.freshSale(check.checkedAt)) continue;
    const prior=latestChecks.get(check.reference);
    if(prior && prior.checkedAt>check.checkedAt) continue;
    latestChecks.set(check.reference,check);
    for (const item of state.listings) {
      if(item.reference!==check.reference || rules.stopped(item) || item.checkedAt>check.checkedAt) continue;
      if(rules.stopped(check)) item.status=check.status;
      else if (item.status==='available' && (!rules.purchaseShown(check) || item.facts.price.value!==check.price)) item.status='open';
      else if (item.status==='open' && item.evidence==='expired' && rules.purchaseShown(check) && item.facts.price.value===check.price) item.status='available';
      else if(item.status!=='available') continue;
      item.evidence=check.evidence;
      item.checkedAt=check.checkedAt;
      if(!rules.comparable(item)) item.offerDraft=null;
    }
  }
}
function expireChecks() {
  let expired=false;
  for (const item of state.listings) {
    if(item.status==='available' && !rules.comparable(item)) {
      item.status='open'; item.evidence='expired'; item.offerDraft=null; expired=true;
    }
  }
  return expired;
}
function currentHit(hit) {
  const last=latestChecks.get(hit.reference);
  if(!last || last.checkedAt<hit.checkedAt) return hit;
  if(rules.stopped(last)) return {...hit,status:last.status};
  if(last.price!==hit.price) return {...hit,status:'open',evidence:'',reason:'price',checkedAt:last.checkedAt};
  return {...hit,status:last.status,checkedAt:last.checkedAt,evidence:last.evidence,reason:last.reason};
}
function autoCandidate(hit) {
  const item=tools.listing({...hit,title:[hit.model,hit.storage,hit.market].filter(Boolean).join(' · ')});
  return {...item,status:'available',checkedAt:hit.checkedAt,evidence:hit.evidence};
}
let visibleHits=[];
async function recheck(hits,compare=false) {
  if (ended || checking || busySearch || !hits.length) return;
  if (!directory) {
    await $('connect').onclick();
    if(ended) return;
    if(!directory) return set('check-note','PC를 연결하거나 각 매물의 원문에서 직접 확인하세요.');
  }
  const selected=hits.filter(h=>rules.checkable(h.reference) && h.price>0).slice(0,3);
  if(!selected.length) return set('check-note','이 매물은 원문에서 직접 확인하세요.');
  const startCache=cache, folder=directory;
  checking=true;
  $('run').disabled=$('connect').disabled=$('refresh').disabled=true;
  set('check-note','장터 원문 '+selected.length+'건 확인 중…');
  renderFinds();
  try {
    const session=await (await fetch('/api/auth',{cache:'no-store'})).json();
    if(!session.user || session.provider || session.workspace!==true || !(session.expiresAt>Date.now())) return endSession();
    const runId=await connected(folder,true);
    const id=crypto.randomUUID(), time=Date.now();
    const items=selected.map(({reference,price,model,storage})=>({reference,price,model,storage}));
    const handle=await folder.getFileHandle('check-'+id+'.json',{create:true});
    const stream=await handle.createWritable();
    if(ended){await stream.abort();return;}
    await stream.write(JSON.stringify({runId,time,items}));
    await stream.close();
    let raw;
    while(!ended && Date.now()-time<95000) {
      await new Promise(resolve=>setTimeout(resolve,1000));
      try {raw=await localJSON(folder,'result-'+id+'.json');break;}
      catch(e){if(e.name!=='NotFoundError' && e.name!=='SyntaxError') throw e;}
    }
    if(ended) return;
    if(cache!==startCache) return set('check-note','목록이 바뀌어 다시 확인해야 해요.');
    if(raw?.type!=='dealmate-check-v1' || !Array.isArray(raw.checks) || raw.checks.length!==items.length) throw Error();
    const checks=selected.map((hit,i)=>{
      const c=raw.checks[i];
      if(c.reference!==hit.reference || !rules.freshSale(c.checkedAt) || Date.parse(c.checkedAt)<time ||
        !['available','open','reserved','sold','deleted','hidden'].includes(c.status)) throw Error();
      return {...hit,status:c.status,checkedAt:c.checkedAt,evidence:c.evidence,reason:c.reason};
    });
    const ready=checks.filter(c=>rules.purchaseShown(c)), removed=checks.filter(rules.stopped);
    const candidate=compare && ready.length===1 && state.listings.length<model.MAX_LISTINGS &&
      !state.listings.some(i=>i.reference===ready[0].reference) && !document.querySelector('dialog[open]') ? autoCandidate(ready[0]):null;
    const change=()=>{
      applyChecks(checks);
      if(candidate) {active=state.listings.length;state.listings.push(candidate);}
    };
    if(candidate || checks.some(c=>state.listings.some(i=>i.reference===c.reference))) commit(change);
    else change();
    const summary='구매 가능 표시 '+ready.length+'건 · 제외 '+removed.length+'건 · 확인 필요 '+(checks.length-ready.length-removed.length)+'건';
    set('check-note',summary+(removed.length?' ('+removed.map(c=>rules.statusLabels[c.status]).join(', ')+')':''));
    if(candidate) {
      toast('방금 원문을 확인하고 비교표에 담았어요.');
      $('filled').parentElement.scrollIntoView({block:'start'});
    }
  } catch {
    if(!ended) {
      set('check-note','PC에서 다시 확인하지 못했어요. 비교에 추가하지 않았어요. 연결 상태를 확인하거나 원문을 직접 열어 보세요.');
      applyChecks(selected.map(hit=>({...hit,status:'open',evidence:'',reason:'unreadable',checkedAt:new Date().toISOString()})));
      render();
    }
  } finally {
    checking=false;
    if(!ended){
      $('run').disabled=running || !directory;
      $('connect').disabled=running;
      $('refresh').disabled=false;
      renderFinds();
    }
  }
}
$('recheck').onclick=()=>recheck(visibleHits);
const simple = t=>t.toLowerCase().replaceAll('갤럭시','').replaceAll('삼성','').replaceAll('울트라','ultra').replaceAll('기가','gb').replace(/\s/g,'');
function renderFinds() {
  const name=state.plan.item;
  const list=$('found-list'), filters=$('filters'), pending=$('unverified-list');
  list.replaceChildren(); pending.replaceChildren(); filters.replaceChildren();
  const queries=name.split(/또는|,|\/|\sor\s/i).map(s=>s.trim()).filter(Boolean);
  const results=cache.entries.map(currentHit).filter(e=>!rules.stopped(e) &&
    !state.listings.some(item=>item.reference===e.reference && rules.stopped(item)) &&
    (name===cache.query || !queries.length || queries.some(t=>simple(e.model+e.storage).includes(simple(t)))));
  const models=[...new Set(results.map(e=>e.model))];
  if (filter && !models.includes(filter)) filter='';
  const links=$('links');
  links.replaceChildren();
  for (const part of (queries.length?queries:['']).slice(0,3)) {
    if (queries.length>1) links.append(el('p',part,'hint'));
    const bar=el('div');
    bar.append(...searchLinks(part || '중고').map(e=>link(e.name,part?e.url:e.home)));
    links.append(bar);
  }
  if (models.length>1) {
    for (const key of ['',...models]) {
      const b=button(key.replace('갤럭시 ','') || '전체',()=>{filter=key;renderFinds();});
      b.setAttribute('aria-pressed',String(key===filter)); filters.append(b);
    }
  }
  const hits=results.filter(r=>!filter||r.model===filter).sort((a,b)=>(a.price??Infinity)-(b.price??Infinity));
  visibleHits=hits;
  const ready=hits.filter(e=>rules.purchaseShown(e)).length;
  set('result-count',ready+'개');
  $('recheck').disabled=checking || busySearch || !hits.length;
  $('recheck').textContent=checking?'확인 중…':hits.length>3?'앞 3건 다시 확인':'원문 다시 확인';
  set('found-note',hits.length ? '한국 시간 기준 · 확인 후 1시간이 지나면 ‘확인 필요’로 옮겨요.' : '현재 조건에 맞는 후보가 없어요. 새 매물을 검색하거나 직접 추가하세요.');
  set('unverified-count','확인 필요 '+(hits.length-ready)+'개 · 비교에서 제외');
  display('unverified',ready<hits.length);
  if (!ready && hits.length) $('unverified').open=true;
  $('research').open=!hits.length;
  for (const e of hits) {
    const shown=rules.purchaseShown(e);
    const card=el('article',null,'hit');
    const top=el('div',null,'hit-top');
    const icon=el('span',null,'item-icon');
    icon.setAttribute('aria-hidden','true');
    if (/울트라|폰|갤럭시/.test(e.model)) icon.classList.add('handset');
    const title=el('div');
    title.append(el('small',[e.market,e.storage].filter(Boolean).join(' · ')),el('h3',e.model));
    top.append(icon,title);
    const over=state.plan.budget!==null && e.price!==null && e.price+(e.shipping??0)>state.plan.budget;
    const amount=el('strong',money(e.price));
    const bottom=el('div',null,'row');
    const pos=state.listings.findIndex(l=>l.reference===e.reference);
    const canCheck=window.showDirectoryPicker && rules.checkable(e.reference) && e.price>0 && !e.reason;
    const add=button(pos<0?(canCheck?'재확인 후 비교':'직접 확인') : saleLabel(state.listings[pos]),()=>{
      if (pos>=0) return editItem(pos);
      if (canCheck) return recheck([e],true);
      editItem(-1,e);
    },shown?'primary':'sub');
    add.disabled=checking || (pos<0 && (state.listings.length>=model.MAX_LISTINGS || (canCheck && busySearch)));
    bottom.append(link('원문 확인',e.reference),add);
    if (canCheck && pos<0) {
      const manual=button('상태 직접 입력',()=>editItem(-1,e),'enter-sale');
      manual.disabled=add.disabled;
      bottom.append(manual);
    }
    const stamp=el('div',null,'stamp');
    stamp.append(el('small',(e.isNew?'새로 발견 · ':'')+(shown?(e.evidence==='offer'?'구매·재고 표시':'구매하기 표시'):saleReason(e)),shown?'badge':'warn'));
    if(e.checkedAt) {
      const at=el('time',checkedTime(e.checkedAt));
      at.dateTime=e.checkedAt; stamp.append(at);
    }
    card.append(stamp);
    card.append(top,amount,el('small',over?'확인된 금액이 예산 초과':e.shipping===null?'배송비 미확인':e.shipping===0?'무료배송 표기':'배송비 '+money(e.shipping),over?'warn':''),el('p',e.tip,'hint'),bottom);
    (shown?list:pending).append(card);
  }
}

function editItem(index=-1, hit=null) {
  if (index<0 && state.listings.length>=model.MAX_LISTINGS) return toast('한 번에 3개까지 비교할 수 있어요.');
  indexToEdit=index;
  const item=state.listings[index];
  staged=hit??item;
  $('listing-form').reset();
  field('listing-form','sale').value=item && !rules.saleProof(item) && ['available','reserved','sold'].includes(item.status)?item.status:'open';
  field('listing-form','reference').oninput=()=>{field('listing-form','sale').value='open';};
  set('listing-title',item?'매물 수정':hit?'검색 정보 확인':'매물 추가');
  set('item-error','');
  set('explain',hit ? hit.tip+' 원문에서 현재 가격과 판매 상태를 확인하고 선택하세요.' : '개인정보는 빼 주세요. 링크만 넣으면 주소만 보관해요.');
  if (staged?.reference) $('explain').append(' ',link('원문 열기',staged.reference));
  const initial=item ? {...item,...Object.fromEntries(Object.entries(item.facts).map(([k,f])=>[k,f.value]))} :
    hit ? {...hit,title:[hit.model,hit.storage,hit.market].filter(Boolean).join(' · ')} : {};
  for (const input of $('listing-form').elements) {
    if (!input.name || !Object.hasOwn(initial,input.name)) continue;
    if (input.type==='checkbox') input.checked=!!initial[input.name];
    else input.value=initial[input.name]??'';
  }
  $('additional').open=!!staged && (staged.device || rules.isDevice(staged.title||staged.model));
  $('listing').showModal();
  $('listing').scrollTop=0;
}
$('first').onclick=$('add').onclick=()=>editItem();
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('extract').onclick=()=>{
  const pick=rules.extract(field('listing-form','text').value);
  let n=0;
  for (const [k,v] of Object.entries(pick)) {
    const input=field('listing-form',k);
    if (input.type==='checkbox') { if (v) input.checked=true; }
    else if (!input.value) {input.value=v;n++;}
  }
  if (pick.purchase || pick.battery || pick.parts || pick.storage || pick.operation) $('additional').open=true;
  set('explain',n ? n+'개를 채웠어요. 금액과 내용을 확인하고 저장하세요.' : '채울 빈칸이 없거나 정보가 불분명해요. 항목별로 적어 주세요.');
};
$('listing-form').onsubmit=event=>{
  event.preventDefault();
  try {
    const entry=data('listing-form');
    const old=state.listings[indexToEdit];
    const same=entry.reference===staged?.reference;
    if (entry.reference && state.listings.some((it,i)=>i!==indexToEdit && it.reference===entry.reference)) throw new Error('이미 담은 링크예요.');
    const item=tools.listing({...entry, sample:!!old?.sample,tip:same?staged.tip:'',ask:same?staged.ask:'',found:same?staged.found:''},old);
    item.status=rules.saleWarning([entry.title,entry.text,entry.condition].join(' ')) || entry.sale || 'open';
    if(item.status!=='open') {item.checkedAt=new Date().toISOString();item.evidence='manual';}
    if (!old && state.listings.length>=model.MAX_LISTINGS) throw new Error('비교는 3개까지 가능해요.');
    $('listing').close();
    commit(()=>{
      active=old?indexToEdit:state.listings.length;
      state.listings[active]=item;
    },rules.comparable(item)?'판매 중인 매물로 비교해요.':rules.statusLabels[item.status]+' · 비교에서 제외했어요.');
    $('filled').parentElement.scrollIntoView({block:'start'});
  } catch (e) { set('item-error',e.message); }
};
function focusItem(i) {
  active=i; renderChat();
  $('conversation').scrollIntoView({block:'start'});
}
function renderTable(all) {
  const queue=$('review');
  queue.replaceChildren();
  for (const [i,item] of state.listings.entries()) {
    if (rules.comparable(item)) continue;
    const box=el('div',null,'review-row');
    box.append(el('strong',rules.statusLabels[item.status]+' · '+item.title));
    if (item.reference) box.append(link('원문',item.reference));
    box.append(button('상태 확인',()=>editItem(i),'sub'),button('목록에서 빼기',()=>removeAt(i)));
    queue.append(box);
  }
  display('empty',!all.length);
  display('filled',all.length);
  set('count',all.length+' / '+model.MAX_LISTINGS);
  $('add').disabled=$('first').disabled=state.listings.length>=model.MAX_LISTINGS;
  if (!all.length) return;
  set('overview',rules.overview(all,state.plan));
  const table=el('table');
  const row=el('tr'); row.append(el('th','비교 항목'));
  all.forEach(({item},i)=>{
    const head=el('th');
    head.scope='col';
    head.append(el('small',String.fromCharCode(65+i)+' · '+saleLabel(item)),el('h3',item.title));
    if(item.checkedAt) head.append(el('small',checkedTime(item.checkedAt)+' 확인'));
    const actions=el('div',null,'mini');
    if (item.reference) actions.append(link('원문',item.reference));
    const index=state.listings.indexOf(item);
    actions.append(button('질문',()=>focusItem(index)),button('수정',()=>editItem(index)),button('삭제',()=>removeAt(index)));
    head.append(actions); row.append(head);
  });
  table.createTHead().append(row);
  const body=table.createTBody();
  function line(name,fn,cls='') {
    const tr=el('tr',null,cls),th=el('th',name); th.scope='row';tr.append(th);
    for (const r of all) {
      const val=fn(r);
      tr.append(el('td',val===''?'미확인':val,val===''?'uncertain':''));
    }
    body.append(tr);
  }
  line('총비용',r=>r.cost,'total');
  line('예산',r=>r.budget.text);
  for (const [k,label] of Object.entries(tools.labels)) {
    if (k==='status') continue;
    if (!['price','shipping','fee','condition','accessories','method','model'].includes(k) && !all.some(r=>tools.field(r.item,k)!=='' || r.qs.some(q=>q[0]===k))) continue;
    line(label,r=>{
      const value=tools.field(r.item,k);
      return value!=='' && tools.prices.includes(k)?money(value):value;
    });
  }
  line('확인할 질문',r=>r.qs.length+'개');
  $('compare').replaceChildren(table);
  set('caption',(all.some(r=>r.item.sample)?'가상 예시 포함 · ':'')+(all.some(r=>r.item.found)?'검색 가격은 변동될 수 있어요. ':'')+'?는 확인하지 못한 비용이에요. 표는 좌우로 넘길 수 있어요.');
}
function removeAt(i) {
  commit(()=>{
    const last=current();
    state.listings.splice(i,1);active=Math.max(0,state.listings.indexOf(last));
  },'목록에서 뺐어요. 되돌리기로 복구할 수 있어요.');
}
function renderReport() {
  const all=rows();
  display('result',all.length);
  const output=reportText(all);
  $('report').replaceChildren(...output.split('\n\n').filter(Boolean).map(t=>el('p',t)));
}
function reportText(all) {
  return [rules.nextCheck(all),tools.report(all,state.plan)].filter(Boolean).join('\n\n');
}
function renderOffer() {
  const r=tools.details(current(),state.plan);
  const offer = r.deal;
  set('offer-info',offer.error || offer.note);
  display('offer-box',!!offer.text);
  $('offer-text').value=offer.text ? r.item.offerDraft??offer.text : '';
  $('offer').disabled=r.item.declined || !rules.comparable(r.item);
  $('declined').checked=r.item.declined;
}
function renderChat() {
  const item=current();
  display('no-chat',!item);display('chat',!!item);
  $('candidates').replaceChildren(...state.listings.map((it,i)=>{
    const rank=state.listings.filter(rules.comparable).indexOf(it);
    const b=button((rank>=0?String.fromCharCode(65+rank):rules.statusLabels[it.status])+' · '+it.title,()=>{active=i;renderChat();});
    b.setAttribute('aria-pressed',String(active===i));return b;
  }));
  if (!item) return;
  const r=tools.details(item,state.plan);
  const blocked=rules.stopped(item);
  $('status').value=item.status;
  $('topics').replaceChildren(...r.qs.map(([k,label,question])=>{
    const b=button(label,()=>{
      const selected=new Set(r.pending.map(q=>q[0]));
      if (selected.has(k)) selected.delete(k); else selected.add(k);
      commit(()=>{item.draft=null;item.topics=[...selected];});
    });
    b.title=question;
    b.disabled=blocked;
    b.setAttribute('aria-pressed',String(r.pending.some(q=>q[0]===k)));
    return b;
  }));
  set('pending',blocked?'예약·판매 완료·숨김·삭제·보류 매물은 문의와 협상을 중단해요.':[
    item.tip, r.mismatch?'거래 방법이 조건과 달라요.':'',
    item.draft!==null?'직접 수정한 문구예요. 항목을 바꾸면 문구를 다시 만들어요.':
      r.qs.length ? '궁금한 항목을 골라 보세요. '+r.pending.length+'개 선택 / '+r.qs.length+'개 미확인' : '기본 항목을 모두 확인했어요. 원문과 실물을 대조해 주세요.',
    item.facts.fee.value===null?'수수료는 결제 화면에서 직접 확인하세요.':''
  ].filter(Boolean).join(' '));
  $('draft').value=blocked?'':r.question;
  $('draft').disabled=$('rebuild').disabled=$('copy').disabled=blocked;
  $('offer').value=item.offer??'';
  $('offer').placeholder=state.plan.goal!==null?money(state.plan.goal):'희망가 입력';
  renderOffer();
  $('history').replaceChildren(...item.answers.slice().reverse().map(a=>{
    const box=el('div');
    box.append(el('strong',tools.labels[a.field]),el('p',a.text),el('small',a.applied===null?'메모만 저장':'비교표 반영 · '+a.applied));
    return box;
  }));
  draftEdit='';
}
$('status').replaceChildren(...Object.entries(rules.statusLabels).map(([k,v])=>new Option(v,k)));
$('status').onchange=()=>commit(()=>{
  current().status=$('status').value;
  current().checkedAt=new Date().toISOString();
  current().evidence='manual';
  current().offerDraft=null;
});
$('copy').onclick=()=>copy($('draft').value);
$('copy-report').onclick=()=>copy(reportText(rows()));
$('copy-offer').onclick=()=>{
  if (!tools.details(current(),state.plan).deal.text || $('offer-box').hidden) return;
  copy($('offer-text').value);
};
$('rebuild').onclick=()=>commit(()=>{current().draft=null;current().topics=null;},'현재 정보로 질문을 다시 만들었어요.');
function draftChange(key) {
  if (draftEdit!==key) {remember();draftEdit=key;}
  changed=true;
}
$('draft').oninput=e=>{
  draftChange('draft');current().draft=e.target.value;
  set('pending','수정한 초안은 이 매물에 보관돼요. 항목을 바꾸면 문구를 다시 만들어요.');
};
$('offer-text').oninput=e=>{ draftChange('offerDraft');current().offerDraft=e.target.value; };
$('offer').oninput=e=>{
  draftChange('offer');
  current().offerDraft=null;
  current().offer=null;
  try {
    current().offer=rules.won(e.target.value); renderOffer();
  } catch (err) {
    set('offer-info',err.message);
    display('offer-box',false); $('offer-text').value='';
  }
  renderReport();
};
$('declined').onchange=()=>commit(()=>{current().declined=$('declined').checked;current().offerDraft=null;});
function updateReply() {
  const applied=field('reply-form','apply').checked;
  const key=field('reply-form','field').value;
  display('apply-box',applied && key!=='status');
  display('status-box',applied && key==='status');
  const target=field('reply-form','value');
  target.placeholder=tools.prices.includes(key)?'예) 3,500원':key==='ram'?'GB 단위 숫자':'확인된 내용만 짧게 입력';
}
field('reply-form','apply').onchange=updateReply;
field('reply-form','field').onchange=()=>{ field('reply-form','value').value='';updateReply(); };
$('answer').onclick=()=>{
  $('reply-form').reset();
  const r=tools.details(current(),state.plan);
  const keys=new Set([...r.qs.map(q=>q[0]),...Object.keys(tools.labels)]);
  field('reply-form','field').replaceChildren(...[...keys].map(k=>new Option(tools.labels[k],k)));
  updateReply(); set('reply-error',''); $('reply').showModal();
};
$('reply-form').onsubmit=e=>{
  e.preventDefault();
  try {
    const next=tools.record(current(),data('reply-form'));
    const stop=next.declined && !current().declined;
    $('reply').close();
    commit(()=>{state.listings[active]=next;},rules.stopped(next)?rules.statusLabels[next.status]+' · 비교와 협상에서 제외했어요.':stop?'가격 조정 거절을 확인해 협상 초안을 중단했어요.':'답변을 저장했어요.');
  } catch (err) { set('reply-error',err.message); }
};
function render() {
  $('undo').disabled=!revisions.length;
  renderFinds();renderTable(rows());renderChat();renderReport();
}

// The API authenticates every response. Mask a suspended tab until the cookie is rechecked.
function lock() {
  document.documentElement.classList.add('locked');
  display('room',false);display('lock',true);
}
function endSession() {
  if (ended) return;
  ended=true; sessionCheck++; stopAfter=true;clearTimeout(nextTimer);directory=null;
  lock(); clearTimeout(expiresTimer);
  document.querySelectorAll('dialog[open]').forEach(d=>d.close());
  changed=false; state=empty();revisions=[];cache={entries:[]};staged=null;latestChecks.clear();visibleHits=[];
  $('room').replaceChildren();
  display('retry',false);
  set('notice','사용할 수 있는 로그인이 없어요. 홈페이지에서 허용된 Google 계정으로 다시 로그인해 주세요.');
}
let loaded=false;
async function checkSession() {
  if (ended || document.hidden) return;
  const serial=++sessionCheck;
  try {
    const res=await fetch('/api/auth',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if (!res.ok) throw Error();
    const session=await res.json();
    if (ended || document.hidden || serial!==sessionCheck) return;
    if (session.workspace!==true || !session.user || session.provider || !Number.isFinite(session.expiresAt) || session.expiresAt<=Date.now()) return endSession();
    clearTimeout(expiresTimer);
    expiresTimer=setTimeout(endSession,session.expiresAt-Date.now());
    set('expiry','로그인 만료 '+new Date(session.expiresAt).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})+' · 종료 전 파일로 저장하세요.');
    display('room',true);display('lock',false);display('retry',false);
    document.documentElement.classList.remove('locked');
    if (!loaded) {loaded=true;updatePlan();render();await readFinds(true);}
    else if(expireChecks()) render();
    else if(visibleHits.filter(h=>rules.purchaseShown(h)).length!==$('found-list').childElementCount) renderFinds();
  } catch {
    if (serial!==sessionCheck || ended) return;
    lock();set('notice','연결을 확인한 뒤 다시 시도해 주세요.'); display('retry',true);
  }
}
$('retry').onclick=checkSession;
if (typeof BroadcastChannel!=='undefined') {
  const channel=new BroadcastChannel('dealmate-session');
  channel.onmessage=e=>{ if (e.data==='logout') endSession(); };
}
window.addEventListener('beforeunload',e=>{if(changed && !ended){e.preventDefault();e.returnValue='';}});
window.addEventListener('pagehide',()=>{sessionCheck++;lock();});
window.addEventListener('pageshow',e=>{if(e.persisted)checkSession();});
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) {sessionCheck++;lock();}
  else checkSession();
});
setInterval(checkSession,60000);
checkSession();
