import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { createAuthHandler, CLIENT_ID } from '../server/auth.mjs';
import { createWorkspaceHandler, readProductionFinds } from '../server/workspace.mjs';
import { createTools } from '../server/workspace/tools.js';
import * as model from '../site2/prototype/model.js';
import * as rules from '../server/workspace/logic.js';

const base='https://thedealmate.com';
const owner='one.person.test@gmail.com';
const seconds=()=>Math.floor(Date.now()/1000);
const { privateKey, publicKey }=generateKeyPairSync('rsa',{modulusLength:2048});
const cert={fixture:publicKey.export({type:'spki',format:'pem'})};
const google=new OAuth2Client();
const verify=async token=>(await google.verifySignedJwtWithCertsAsync(token,cert,CLIENT_ID,['https://accounts.google.com'])).getPayload();
const productionOwnerHash=createHash('sha256').update(owner).digest('hex');
const makeAuth=(options={})=>createAuthHandler({productionOwnerHash,verify,...options});
const auth=makeAuth();
function token(changes={}) {
  const b64=object=>Buffer.from(JSON.stringify(object)).toString('base64url');
  const header=b64({alg:'RS256',kid:'fixture'});
  const payload=b64({iss:'https://accounts.google.com',aud:CLIENT_ID,sub:'test',iat:seconds(),exp:seconds()+3600,email:owner,email_verified:true,...changes});
  const input=header+'.'+payload;
  return input+'.'+sign('RSA-SHA256',Buffer.from(input),privateKey).toString('base64url');
}
let reads=0;
const loader=async()=>{reads++; return {entries:[]};};
const run=createWorkspaceHandler(auth,loader);
const request=(asset,credential='',origin=base)=>new Request(origin+'/api/workspace'+(asset?'?asset='+asset:''),{headers:{Cookie:credential?'__Host-dealmate_session='+credential:'', 'X-Owner':'true'}});
const assets=['','app','tools','style','logic','finds','search','compare'];
test('the production fingerprint grants access on the canonical domain only', async()=>{
  const t=token();
  const local=new Request('http://localhost:4174/api/workspace',{headers:{cookie:'dealmate_session='+t}});
  assert.equal((await run(local)).status,403);
  assert.equal((await run(request('',t,'https://dealmate-blush.vercel.app'))).status,403);
  assert.equal((await run(request('',t))).status,200);
});
test('only the owner can read the validated production snapshot, even when it is malformed',async()=>{
  const item={model:'중고 카메라',price:99000,reference:'https://web.joongna.com/product/12345',ask:'구매일이 언제인가요?',unrelated:'omit'};
  const snapshot={date:'2026-12-01',entries:[item,{...item,reference:'https://unknown.example/product/98765'}]};
  const encoded=Buffer.from(JSON.stringify(snapshot)).toString('base64');
  const fromEnv=createWorkspaceHandler(auth,()=>readProductionFinds(encoded+'\r\n'));
  const result=await (await fromEnv(request('finds',token()))).json();
  assert.equal(result.entries.length,1);
  assert.equal(result.entries[0].ask,item.ask);
  assert.equal(result.entries[0].unrelated,undefined);
  const invalid=createWorkspaceHandler(auth,()=>readProductionFinds('broken'));
  assert.equal((await invalid(request('finds'))).status,401);
  assert.equal((await invalid(request('finds',token({email:'another.test@gmail.com'})))).status,403);
  const failure=await invalid(request('finds',token()));
  assert.equal(failure.status,503);
  assert.deepEqual(await failure.json(),{error:'results_unavailable'});
});
test('the personal preview binds one identity on localhost only, including on restart',async()=>{
  const localOwnerHash=createHash('sha256').update(owner).digest('hex');
  const check=createWorkspaceHandler(makeAuth({productionOwnerHash:'',localOwnerHash}));
  const local=t=>new Request('http://localhost:4174/api/workspace',{headers:{Cookie:'dealmate_session='+t}});
  assert.equal((await check(local(token()))).status,200);
  assert.equal((await check(local(token({email:'different@gmail.com'})))).status,403);
  assert.equal((await check(local(token({email_verified:false})))).status,401);
  assert.equal((await check(request('',token()))).status,403);
});
test('same signed owner is recognized at Google login and session refresh',async()=>{
  const challenge=await auth(new Request(base+'/api/auth?action=challenge'));
  const {nonce}=await challenge.json();
  const cookie=challenge.headers.getSetCookie()[0].split(';')[0];
  const credential=token({nonce});
  const reply=await auth(new Request(base+'/api/auth',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-Dealmate-Auth':'1',Origin:base},body:JSON.stringify({credential})}));
  assert.equal((await reply.json()).workspace,true);
  assert.equal((await (await auth(request('',credential))).json()).workspace,true);
});
test('every asset and the results feed are protected, private and not cacheable',async()=>{
  const good=token();
  const other=token({email:'two.person.test@gmail.com'});
  const before=reads;
  for (const k of assets) {
    for (const [cookie,expected] of [['',401],[other,403]]) {
      const r=await run(request(k,cookie));
      assert.equal(r.status,expected);
      assert.match(r.headers.get('cache-control'),/private, no-store/);
      assert.doesNotMatch(await r.text(),/내 구매 작업실|@gmail|entries|export function/);
    }
  }
  assert.equal(reads,before);
  for (const k of assets) {
    const r=await run(request(k,good));
    assert.equal(r.status,200,k);
    assert.equal(r.headers.get('vary'),'Cookie');
    assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    assert.ok((await r.text()).length>5);
  }
  assert.equal(reads,before+1);
});
test('bad, expired, omitted and lookalike identities never unlock the workspace',async()=>{
  for (const credential of [token({email_verified:false}),token({email:'one.person.test+alias@gmail.com'}),token({email:'one.person.test@gmail.com.evil.invalid'}),token({iat:seconds()-4000}),token({exp:seconds()-10}),token({aud:'other'}),'invalid.user.cookie']) {
    assert.notEqual((await run(request('finds',credential))).status,200);
  }
  assert.equal((await run(request('app',token(),'https://dealmate-blush.vercel.app'))).status,403);
  assert.equal((await run(request('app',token(),'https://untrusted.invalid'))).status,403);
  for (const invalid of [undefined,'',owner,productionOwnerHash+',other','*']) assert.equal((await createWorkspaceHandler(makeAuth({productionOwnerHash:invalid ?? null}))(request('',token()))).status,403);
  assert.equal((await run(request('../auth.mjs',token()))).status,404);
  assert.equal((await run(new Request(base+'/api/workspace',{method:'POST'}))).status,405);
});
test('neither Kakao nor LINE gets in, even with a matching display email',async()=>{
  const provider={verify:async()=>({exp:seconds()+3600,iat:seconds()}),publicUser:()=>({name:owner,email:owner})};
  const handle=createWorkspaceHandler(makeAuth({kakao:provider,line:provider}));
  for (const p of ['kakao','line']) assert.equal((await handle(request('app',p+'.fixture'))).status,403);
});
const tools=createTools(model,rules);
const phone=()=>tools.listing({title:'갤럭시 S24 울트라',price:'55만 원'});
const plan=tools.plan({item:'갤럭시 S24 울트라',budget:'62만원',goal:'51만원',when:'토요일 오후 2시',method:'direct',area:'광주',must:'액정에 잔상이 없나요?'});
test('only confirmed listings participate in comparison, recommendations and offers',()=>{
  for (const status of ['open','reserved','held','sold','waiting','chosen']) {
    const item={...phone(),status};
    const r=tools.details(item,plan);
    assert.equal(rules.comparable(item),false);
    assert.equal(rules.nextCheck([r]),'');
    assert.equal(tools.report([r],plan),'');
    assert.equal(r.deal.text,undefined);
  }
  const confirmed=tools.record(phone(),{field:'status',text:'지금 구매 가능합니다.',availability:'available',apply:true});
  assert.equal(rules.comparable(confirmed),true);
  assert.equal(tools.restore({version:3,plan,listings:[confirmed]}).listings[0].status,'open');
  for(const [text,expected] of [['예약 중이에요','reserved'],['판매완료입니다','sold'],['이미 팔렸어요','sold']]) {
    const updated=tools.record(confirmed,{field:'status',text,apply:false});
    assert.equal(updated.status,expected);
    assert.equal(rules.comparable(updated),false);
  }
});
test('Korean price units and ambiguous or missing amounts',()=>{
  assert.equal(rules.won('52.5만 원'),525000);
  assert.equal(rules.won('35,000원'),35000);
  assert.equal(rules.won('0'),0);
  assert.equal(rules.won(''),null);
  for (const input of ['1,3원','-50','1e4','3.1','99999만']) assert.throws(()=>rules.won(input));
  assert.throws(()=>tools.plan({budget:5,goal:8}));
  assert.equal(rules.extract('기기\n정가 80만원\n판매가 53만원\n배송비 3500원').price,530000);
  for (const txt of ['구매가 55만 원','50만원~55만원','50만 원\n55만 원','수리비 6만 원','수수료 3천원']) assert.equal(rules.extract(txt).price,undefined);
  assert.equal(rules.extract('배송비 무료 아님').shipping,undefined);
});
test('memo extraction keeps purchase date and replaced parts distinct',()=>{
  const r=rules.extract('갤럭시 S25 울트라\n판매가 82만원\n구매일 2025.07\n교체 부품 액정\n배터리 상태 확인 필요\n네고 불가\nhttps://example.org/1');
  assert.equal(r.title,'갤럭시 S25 울트라');assert.equal(r.price,820000);
  assert.equal(r.parts,'액정');assert.equal(r.purchase,'2025.07');assert.ok(r.declined);
  assert.equal(rules.extract('최초통화일 2025.02').purchase,undefined);
  assert.equal(rules.extract('https://example.org/79').price,undefined);
});
test('a phone starts with purchase date and parts questions, no buyer-only fee or budget disclosed',()=>{
  const r=tools.details(phone(),plan);
  assert.deepEqual(r.pending.map(q=>q[0]),['status','purchase','parts']);
  assert.match(r.question,/교체/);
  assert.doesNotMatch(r.question,/수수료|620|510/);
  assert.match(r.cost,/\?/);assert.equal(r.budget.type,'neutral');
  assert.equal(r.deal.text,undefined);
  const deal=tools.details({...phone(),status:'available'},plan).deal;
  assert.match(deal.text,/510,000원/);
  assert.doesNotMatch(deal.text,/620,000원/);
  assert.match(deal.note,/최소/);
});
test('confirming a reply changes only the requested field, and uncertain answers stay pending',()=>{
  const noted=tools.record(phone(),{field:'purchase',text:'2025년 봄',apply:false});
  assert.equal(noted.purchase,'');
  const unsure=tools.record(noted,{field:'purchase',text:'아마 3월',apply:true,value:'아마 3월'});
  assert.ok(tools.details(unsure,plan).qs.some(q=>q[0]==='purchase'));
  const applied=tools.record(unsure,{field:'purchase',text:'영수증으로 확인',apply:true,value:'2025-03-01'});
  assert.equal(applied.purchase,'2025-03-01');
  assert.ok(!tools.details(applied,plan).qs.some(q=>q[0]==='purchase'));
  assert.match(tools.details(applied,plan).question,/답변 감사/);
  assert.throws(()=>tools.record(applied,{field:'price',text:'모름',apply:true,value:''}));
});
test('negotiation stops on rejection, unavailable listing or exceeding total budget',()=>{
  let item=phone();
  item.offerDraft='임시 문구';
  item=tools.record(item,{field:'price',text:'네고는 안 됩니다.'});
  assert.ok(item.declined); assert.equal(item.offerDraft,null);
  assert.equal(tools.details(item,plan).deal.text,undefined);
  for (const status of ['sold','held']) assert.equal(tools.details({...phone(),status},plan).deal.text,undefined);
  const pricey=tools.record(phone(),{field:'shipping',text:'운송비',apply:true,value:'12만원'});
  assert.equal(tools.details(pricey,plan).deal.text,undefined);
  assert.equal(tools.details(pricey,plan).budget.type,'warn');
});
test('only complete costs are used to compare totals, including confirmed zeroes',()=>{
  const a=tools.details(phone(),plan);
  const b=tools.details({...tools.listing({title:'후보 B',price:'60만',shipping:0,fee:0}),status:'available'},plan);
  assert.equal(b.total.complete,true);
  assert.match(rules.overview([a,b],plan),/후보 B 600,000원/);
  assert.doesNotMatch(tools.report([a,b],plan),/갤럭시 S24/);
});
test('private import validates files and external links and preserves edits',()=>{
  const item=tools.record(phone(),{field:'parts',text:'없음',apply:true,value:'없음'});
  item.draft='수정한 문구';item.offer=490000;
  const saved={version:3,plan,listings:[item]};
  const read=tools.restore(JSON.parse(JSON.stringify(saved)));
  assert.equal(read.listings[0].parts,'없음');
  assert.equal(read.listings[0].draft,item.draft);
  assert.equal(read.listings[0].answers.length,1);
  assert.equal(read.listings[0].offer,490000);
  assert.throws(()=>tools.restore({...saved,listings:Array(4).fill(item)}));
  assert.throws(()=>tools.restore({...saved,listings:[{...item,reference:'javascript:alert(1)'}]}));
});
test('search results are deduplicated, limited to marketplace URLs, missing fees stay unknown',()=>{
  const a={model:'S24',reference:'https://m.bunjang.co.kr/products/1234',price:500000};
  const found=tools.finds({date:'2026-12-16',query:'S24',entries:[a,a,{...a,reference:'https://m.bunjang.co.kr.fake.invalid/products/12'}]});
  assert.equal(found.entries.length,1);
  assert.equal(found.entries[0].shipping,null);
  assert.equal(found.entries[0].price,500000);
});
test('specific questions survive export, disappear after confirmation and do not override sale status',()=>{
  const row=tools.listing({title:'갤럭시 S25 울트라',price:'55만',ask:'잔상을 볼 수 있나요?'});
  const saved=tools.restore({version:3,plan,listings:[row]});
  const first=tools.details(saved.listings[0],plan);
  assert.match(first.question,/잔상을/);
  assert.equal(rules.nextCheck([first]),'');
  assert.match(rules.nextCheck([tools.details({...row,status:'available'},plan)]),/550,000원 이상/);
  const updated=tools.record(saved.listings[0],{field:'specific',text:'확인',apply:true,value:'사진 확인'});
  assert.doesNotMatch(tools.details(updated,plan).question,/잔상을/);
  assert.equal(rules.nextCheck([tools.details({...row,status:'sold'},plan)]),'');
});
