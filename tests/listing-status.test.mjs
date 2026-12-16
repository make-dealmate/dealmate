import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import vm from 'node:vm';
import * as rules from '../server/workspace/logic.js';
import * as model from '../site2/prototype/model.js';
import {createTools} from '../server/workspace/tools.js';
import {readProductionFinds} from '../server/workspace.mjs';
import {classifyPage,offerCheck,inspectListings} from '../site2/scripts/listing-status.mjs';
import {bridge,comparison,verifyCandidates} from '../site2/scripts/hermes-search.mjs';
const tools=createTools(model,rules);
const row={reference:'https://m.bunjang.co.kr/products/100',price:500000,model:'갤럭시 S24 울트라',storage:'256GB'};
const page={url:row.reference,text:'S24 울트라 256GB\n500,000원\n구매하기',buy:true};
const current=()=>({...row,...classifyPage(row,page)});
const feed=entries=>({date:'2026-12-16',entries,query:'S24'});

test('a matching price, model and buy control on the correct detail page are required',()=>{
  assert.ok(rules.purchaseShown(current()));
  for(const change of [{buy:false},{url:row.reference+'0'},{text:'추천 상품\n'+page.text},
    {text:page.text.replace('500','510')},{text:page.text.replace('256','512')},{text:page.text.replace('S24','S25')}]){
    assert.equal(classifyPage(row,{...page,...change}).status,'open');
  }
});
test('hidden, deleted, reserved and sold products cannot inherit suggested items',()=>{
  for(const [label,status] of [['숨겨진 상품입니다.','hidden'],['삭제된 상품입니다.','deleted'],['판매 완료','sold'],['품절','sold'],['예약 중','reserved']]) {
    const output=classifyPage(row,{...page,text:label+'\n이 상품을 추천해요\n'+page.text});
    assert.equal(output.status,status);
    assert.equal(tools.finds(feed([current(),{...row,...output}])).entries.length,0);
    assert.equal(tools.finds(feed([{...row,tip:label}])).entries.length,0);
  }
});
test('Joongna offer must match this exact listing and enabled payment wording',()=>{
  const item={...row,reference:'https://web.joongna.com/product/101'};
  const product={'@type':'Product',name:'S24 울트라 256GB',offers:{url:item.reference,price:500000,priceCurrency:'KRW',availability:'https://schema.org/InStock'}};
  const html='<script type="application/ld+json">'+JSON.stringify({'@graph':[product]})+'</script>"payment":{"text":"구매하기"}';
  assert.equal(offerCheck(item,html).evidence,'offer');
  for(const changed of [html.replace('InStock','OutOfStock'),html.replace('101','102'),html.replace('구매하기','예약 중'),html.replace('500000','510000')]){
    assert.notEqual(offerCheck(item,changed).status,'available');
  }
});
test('verification is preserved across production and browser normalization, but expires',()=>{
  const e=current(), now=Date.parse(e.checkedAt);
  const raw=Buffer.from(JSON.stringify(feed([e]))).toString('base64');
  const [result]=tools.finds(readProductionFinds(raw)).entries;
  assert.equal(result.checkedAt,e.checkedAt);
  assert.equal(result.evidence,'buy-button');
  assert.ok(rules.purchaseShown(result,now));
  assert.equal(rules.purchaseShown(result,now+rules.saleLifetime),false);
  assert.equal(rules.comparable({...result,checkedAt:new Date(now-rules.saleLifetime).toISOString()}),false);
  for(const change of [{checkedAt:null},{checkedAt:'today'},{checkedAt:new Date(now+86400000).toISOString()},{evidence:''},{price:null}]) {
    assert.equal(tools.finds(feed([{...e,...change}])).entries[0].status,'open');
  }
});
test('Hermes reports do not promote candidates until checked, unavailable items are removed',async()=>{
  const candidates=['100','101','102'].map(n=>({...row,reference:row.reference.replace('100',n),status:'판매중'}));
  const result=comparison('S24',{entries:candidates},'2026-12-16');
  assert.equal(result.entries[0].status,'open');
  const checked=await verifyCandidates(result,async items=>items.map((e,i)=>classifyPage(e,{...page,url:e.reference,buy:i===0,text:i===1?'판매 완료':page.text})));
  assert.deepEqual(checked.entries.map(e=>e.status),['available','open']);
  assert.equal(checked.excluded[0].status,'sold');
});
test('only three numeric public product URLs can enter a local check',async()=>{
  for (const url of ['http://localhost:8000','https://m.bunjang.co.kr/products/1?to=x',row.reference+'/../test','https://web.joongna.com.evil.invalid/product/100']){
    await assert.rejects(inspectListings([{...row,reference:url}]));
  }
  await assert.rejects(inspectListings([row,row,row,row]));
});
test('status-only bridge never consumes a Hermes search',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'dealmate-check-'));
  const id=randomUUID(), file=name=>join(dir,name+'.json');
  let count=0;
  const timer=bridge(()=>count++,dir,async items=>items.map(i=>classifyPage(i,page)));
  try {
    const {runId,checks}=JSON.parse(readFileSync(file('dealmate-agent')));
    assert.ok(checks);
    writeFileSync(file('check-'+id),JSON.stringify({time:Date.now(),runId,items:[row]}));
    await delay(2600);
    const result=JSON.parse(readFileSync(file('result-'+id)));
    assert.equal(result.type,'dealmate-check-v1');
    assert.equal(result.checks[0].status,'available');
    assert.equal(count,0);
  } finally {
    clearInterval(timer);
    for (const f of readdirSync(dir)) unlinkSync(join(dir,f));
    rmdirSync(dir);
  }
});
const app=readFileSync(new URL('../server/workspace/app.js',import.meta.url),'utf8');
function fixture(outcome) {
  const ids={}, $=key=>ids[key]??={parentElement:{scrollIntoView(){}}};
  const state={listings:[]}, hit=current(), cache=feed([hit]);
  const context={state,cache,$,tools,rules,model,active:0,ended:false,checking:false,busySearch:false,running:false,
    visibleHits:[],directory:{async getFileHandle(){return {async createWritable(){return {async write(){},async close(){}};}};}},
    fetch:async()=>({json:async()=>({user:{},workspace:true,expiresAt:Date.now()+60000})}),
    connected:async()=>randomUUID(),crypto:{randomUUID},document:{querySelector:()=>null},setTimeout:f=>f(),
    localJSON:async()=>({type:'dealmate-check-v1',checks:[{...classifyPage(row,page),status:outcome}]}),
    renderFinds(){},render(){},toast(){},set(k,v){$(k).textContent=v;},commit(fn){fn();}};
  vm.runInNewContext(app.slice(app.indexOf('const checkedTime='),app.indexOf('const simple =')),context);
  return {state,hit,context,run:()=>context.recheck([hit],true)};
}
test('only a fresh matching recheck can auto-add to comparison',async()=>{
  for(const status of ['available','reserved','sold','hidden','deleted','open']){
    const f=fixture(status);
    await f.run();
    assert.equal(f.state.listings.length,status==='available'?1:0,status);
    if(status==='available') assert.ok(rules.comparable(f.state.listings[0]));
    assert.equal(f.context.currentHit(f.hit).status,status);
  }
});
test('a changed sale deactivates comparison without losing existing notes',async()=>{
  const f=fixture('reserved');
  const item=f.context.autoCandidate(f.hit);
  item.draft='보관할 메모';
  f.state.listings.push(item);
  await f.run();
  assert.equal(item.status,'reserved');
  assert.equal(item.draft,'보관할 메모');
  assert.equal(rules.comparable(item),false);
  assert.equal(tools.details(item,tools.plan()).deal.text,undefined);
});
