import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';

async function boot(db){
  const env={...process.env,PORT:'0',HOST:'127.0.0.1',DB_PATH:db,SECURE_COOKIES:'0'};delete env.ORIGIN;
  const p=spawn(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),env,stdio:['ignore','pipe','pipe']});
  const lines=createInterface({input:p.stdout});let log='';p.stderr.on('data',d=>log+=d);
  const stop=async()=>{if(p.exitCode===null&&p.signalCode===null){const exited=once(p,'exit');p.kill();await exited}};
  const timeout=setTimeout(()=>p.kill(),10000);
  try {
    for await(const line of lines){
      const match=/Sideby listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(line);
      if(match) return {url:match[1],stop};
    }
    throw new Error('Server startup failed: '+log);
  } finally {clearTimeout(timeout);lines.close()}
}
const state=(url,cookie='')=>fetch(url+'/api/state',{headers:{cookie}});
async function identity(url){const r=await state(url);assert.equal(r.status,200);const cookie=r.headers.get('set-cookie');assert.match(cookie,/HttpOnly/i);return {cookie:cookie.split(';')[0],...(await r.json())}}
function send(url,path,cookie,body={},method='POST',headers={}){return fetch(url+'/api/events'+path,{method,headers:{cookie,'content-type':'application/json',...headers},body:JSON.stringify(body)})}
test('Two-browser activity lifecycle, race for last seat, authority and durability',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sideby-test-'));const db=join(dir,'test.sqlite');let server=await boot(db);t.after(async()=>{await server.stop();await rm(dir,{recursive:true,force:true})});
  const {url}=server;const [host,guest,other]=await Promise.all(Array.from({length:3},()=>identity(url)));
  assert.notEqual(host.me.id,guest.me.id);assert.ok(new Set(host.events.map(e=>e.area)).size>=2);assert.ok(new Set(host.events.map(e=>e.category)).size>=2);
  const entry={title:'公開公園散步團',area:'大安區',category:'散步',place:'大安森林公園',start:new Date(Date.now()+4*864e5).toISOString(),capacity:2,description:'在公共場所集合，輕鬆散步一小時。'};
  assert.ok((await send(url,'',host.cookie,{...entry,capacity:0})).status>=400);
  assert.ok((await send(url,'',host.cookie,entry,'POST',{origin:'https://unrelated.invalid'})).status>=400);
  const created=await send(url,'',host.cookie,entry);assert.ok(created.ok,await created.clone().text());const {id}=await created.json();assert.ok(id);const path='/'+encodeURIComponent(id);
  assert.ok((await send(url,path,guest.cookie,{...entry,title:'他人修改'},'PATCH')).status>=400);
  assert.ok((await send(url,path+'/cancel',guest.cookie)).status>=400);
  const responses=await Promise.all([guest,other].map(a=>send(url,path+'/join',a.cookie)));assert.equal(responses.filter(r=>r.ok).length,1);
  const winner=responses[0].ok?guest:other;assert.ok((await send(url,path+'/join',winner.cookie)).ok);
  const current=async(base,who)=>(await (await state(base,who.cookie)).json()).events.find(e=>e.id===id);
  assert.equal((await current(url,winner)).count,2);assert.equal((await current(url,winner)).joined,true);
  assert.ok((await send(url,path+'/withdraw',winner.cookie)).ok);assert.ok((await send(url,path+'/withdraw',winner.cookie)).ok);assert.equal((await current(url,host)).count,1);
  assert.ok((await send(url,path,host.cookie,{...entry,title:'午後散步團'},'PATCH')).ok);
  await server.stop();server=await boot(db);const after=await current(server.url,host);assert.equal(after.title,'午後散步團');assert.equal(after.hostId,host.me.id);assert.equal((await (await state(server.url,host.cookie)).json()).me.id,host.me.id);
  assert.ok((await send(server.url,path+'/cancel',host.cookie)).ok);assert.equal((await current(server.url,host)).cancelled,true);
  assert.ok(!(await send(server.url,path+'/join',guest.cookie)).ok);
});
