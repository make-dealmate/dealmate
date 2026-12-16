import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';
import { bridge,comparison } from '../site2/scripts/hermes-search.mjs';

test('Hermes accepts only unique listing links and keeps unknowns in review',()=>{
  const row={model:'S24',price:520000,status:'미확인',reference:'https://m.bunjang.co.kr/products/1234'};
  const entries=[row,row,{...row,reference:'https://example.org/products/1'},
    {...row,status:'예약 중',reference:'https://m.bunjang.co.kr/products/1'},
    {...row,condition:'이미 판매 완료',reference:'https://m.bunjang.co.kr/products/2'}];
  const result=comparison('S24',{entries},'2026-12-16');
  assert.equal(result.entries.length,1);
  assert.equal(result.entries[0].status,'open');
  assert.equal(result.entries[0].shipping,null);
  assert.equal(result.type,'dealmate-search-v1');
});
test('local worker ignores old and unrelated requests, processes a fresh request once',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'dealmate-worker-'));
  const paths=['dealmate-agent.json'];
  const read=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
  const calls=[];
  const timer=bridge(q=>{calls.push(q);return {entries:[],query:q};},dir);
  try {
    const {runId}=read(paths[0]);
    for(const obj of [{runId,time:0},{runId:'other',time:Date.now()},{runId,time:Date.now()}]){
      const f='request-'+randomUUID()+'.json';
      paths.push(f);
      writeFileSync(join(dir,f),JSON.stringify({...obj,query:'S24'}));
    }
    const reply=paths.at(-1).replace('request-','result-');
    paths.push(reply);
    await delay(4250);
    assert.deepEqual(calls,['S24']);
    assert.equal(read(reply).query,'S24');
  } finally {
    clearInterval(timer);
    for(const f of paths) if(existsSync(join(dir,f)))unlinkSync(join(dir,f));
    rmdirSync(dir);
  }
});

const app=readFileSync(new URL('../server/workspace/app.js',import.meta.url),'utf8');
function fixture(){
  const ids={mode:{value:'manual'},minutes:{value:'5'},runs:{value:'3'}};
  const $=id=>ids[id]??={};
  const ticks=[], sent=[], results=[];
  const folder={name:'dealmate-link',async getFileHandle(name){
    return {async getFile(){return {size:90,async text(){return JSON.stringify(name==='dealmate-agent.json'
      ?{runId:randomUUID(),time:Date.now()}:{type:'dealmate-search-v1',query:'S24',entries:[]});}};},
      async createWritable(){return {async write(text){sent.push(JSON.parse(text));},async close(){}};}};
  }};
  const context={$,state:{plan:{item:'S24'}},ended:false,renderFinds(){},field:()=>({value:'S24'}),display:(k,on)=>{$(k).hidden=!on;},
    set:(k,s)=>{$(k).textContent=s;},window:{showDirectoryPicker:async()=>folder},crypto:{randomUUID},
    fetch:async()=>({json:async()=>({user:{},workspace:true,expiresAt:Date.now()+60000})}),
    acceptSearch:r=>{results.push(r);return 0;},
    setTimeout:(f,n)=>{if(n===2500)f();else ticks.push({f,n});},clearTimeout:()=>{ticks.length=0;}};
  vm.runInNewContext(app.slice(app.indexOf('let directory='),app.indexOf('async function readFinds')),context);
  return {$,sent,results,ticks,start:()=>$('watch-form').onsubmit({preventDefault(){}})};
}
test('manual is the default and triggers one search only',async()=>{
  const {start,$,sent,ticks,results}=fixture();
  await $('connect').onclick(); await start();
  assert.equal(sent.length,1);assert.equal(results.length,1);assert.equal(ticks.length,0);
});
test('scheduled search honors interval, cap, invalid input and manual stop',async()=>{
  const {start,$,sent,ticks}=fixture();
  await $('connect').onclick();
  $('mode').value='periodic';$('mode').onchange();
  $('runs').value='0';await start();assert.equal(sent.length,0);
  $('runs').value='3';await start();
  assert.equal(ticks[0].n,300000);
  await ticks.shift().f();await ticks.shift().f();
  assert.equal(sent.length,3);assert.equal(ticks.length,0);
  await start();$('stop').onclick();assert.equal(ticks.length,0);
});
