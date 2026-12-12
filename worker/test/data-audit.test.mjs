import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {runAudit} from '../src/scheduled-audit.mjs';
import {handleRequest} from '../src/index.mjs';
import {finalizedVolumeSession,inspectData,makeReport} from '../../scripts/lib/data-consistency.mjs';
import {auditNeedsRecovery,readJson,collectData} from '../../scripts/run-data-audit.mjs';
const S=globalThis.UsMarketSessions;
const now=Date.parse('2026-11-13T02:00:00Z');
const scope={quotes:[{symbol:'ORCL',region:'US'}],indexes:[]};
function fixture(at=now) {
  const regularTime=S.at('2026-11-12',964)+3000;
  const quote={symbol:'ORCL',region:'US',source:'Yahoo Finance',price:127.11,prevClose:128.38,
    change:-1.27,changePct:(127.11/128.38-1)*100,asOf:regularTime};
  const annual={year:2026,source:'https://www.twse.com.tw/holidaySchedule/holidaySchedule?response=json',
    closed:['2026-01-01','2026-02-16','2026-02-17','2026-02-18','2026-12-25'],checkedAt:at};
  return {scope,market:{schemaVersion:1,generatedAt:new Date(at).toISOString(),quotes:[quote],indexes:[]},
    calendar:{calendar:{schemaVersion:1,date:'2026-11-13',attemptedAt:at,annual,closures:[],
      checks:Object.fromEntries(['annual','notices','futures'].map(k=>[k,{ok:true,checkedAt:at}]))}},
    sessions:{ORCL:{schemaVersion:1,symbol:'ORCL',sessionDay:'2026-11-12',source:'Yahoo Finance',interval:'5m',generatedAt:new Date(at).toISOString(),
      sessions:{pre:{price:122.39,asOf:S.at('2026-11-12',560),kind:'5m-close',reference:128.38},
        regular:{price:127.11,asOf:regularTime,kind:'regular-quote',reference:128.38},
        post:{price:128.2141,asOf:S.at('2026-11-12',1199),kind:'5m-close',reference:127.11}}}}};
}
const issues=data=>inspectData(data,now).filter(c=>c.status==='issue');

test('healthy delivered data passes, including ORCL closing reports four minutes late',()=>{
  const checks=inspectData(fixture(),now);
  assert.deepEqual(checks.filter(c=>c.status!=='pass'),[]);
  assert.equal(makeReport(checks,scope,null,now).status,'ok');
});
test('same-time price mismatch, missing post baseline and incorrect change math are detected',()=>{
  const f=fixture();f.sessions.ORCL.sessions.regular.price=127.15;
  f.sessions.ORCL.sessions.post.reference=null;f.market.quotes[0].changePct=5;
  const ids=issues(f).map(c=>c.id);
  for(const key of ['sessions:ORCL:compare','sessions:ORCL:baseline','quote:ORCL:change']) assert.ok(ids.includes(key),key);
});
test('different source times are not falsely treated as contradictory prices',()=>{
  const f=fixture();f.market.quotes[0].asOf-=1000;
  const result=inspectData(f,now).find(c=>c.id==='sessions:ORCL:compare');
  assert.equal(result.status,'skip');
  assert.equal(makeReport(inspectData(f,now),scope,null,now).status,'partial');
});
test('incorrect premarket or regular previous-close references are detected independently',()=>{
  for(const key of ['pre','regular']) {
    const f=fixture();f.sessions.ORCL.sessions[key].reference=99;
    assert.ok(issues(f).some(c=>c.id==='sessions:ORCL:previous-close'));
  }
});
test('wrong calendar year and individually expired notices cannot pass',()=>{
  const f=fixture();f.calendar.calendar.annual.year=2027;
  f.calendar.calendar.checks.notices.checkedAt=now-11*60000;
  const ids=issues(f).map(c=>c.id);
  assert.ok(ids.includes('calendar:annual'));assert.ok(ids.includes('calendar:notices'));
  assert.ok(!ids.includes('calendar:futures'));
});
test('future, cross-day and after-hours candles masquerading as normal quotes fail',()=>{
  for(const mutate of [
    f=>{f.sessions.ORCL.sessions.regular.asOf=now+1000;},
    f=>{f.sessions.ORCL.sessionDay='2026-11-11';},
    f=>{f.sessions.ORCL.sessions.regular.kind='5m-close';},
    f=>{f.market.quotes[0].asOf=now+2*60000;},
  ]) {const f=fixture();mutate(f);assert.ok(issues(f).length>0);}
});
test('normal weekend closing data is valid; prior-day data at the next regular open is stale',()=>{
  const friday=fixture();const fridayAt=S.at('2026-11-13',960);
  friday.market.quotes[0].asOf=fridayAt;
  const saturday=Date.parse('2026-11-14T18:00Z');
  assert.equal(inspectData(friday,saturday).find(c=>c.id==='quote:ORCL:time').status,'pass');
  const monday=S.at('2026-11-16',600);
  assert.equal(inspectData(friday,monday).find(c=>c.id==='quote:ORCL:time').status,'issue');
});
test('Taiwan open quotes expire while a valid latest close remains usable after hours',()=>{
  const f=fixture();f.scope={quotes:[{symbol:'2330.TW',region:'TW'}],indexes:[]};
  f.market.quotes=[{...f.market.quotes[0],symbol:'2330.TW',region:'TW',source:'TWSE MIS',asOf:now-2*60000}];
  const result=at=>inspectData(f,at).find(c=>c.id==='quote:2330.TW:time').status;
  assert.equal(result(now),'pass');
  f.market.quotes[0].asOf=now-15*60000;assert.equal(result(now),'issue');
  const after=Date.parse('2026-11-13T06:00Z');f.calendar.calendar.attemptedAt=after;
  f.market.quotes[0].asOf=Date.parse('2026-11-13T05:30Z');assert.equal(result(after),'pass');
  f.market.quotes[0].asOf=Date.parse('2026-11-12T05:30Z');assert.equal(result(after),'issue');
});
test('US early closing time is respected by quote freshness checks',()=>{
  const f=fixture(),at=S.at('2026-11-27',840);
  f.market.quotes[0].asOf=S.at('2026-11-27',784);
  assert.equal(inspectData(f,at).find(c=>c.id==='quote:ORCL:time').status,'pass');
});
test('premarket empty upcoming slots and missing extended data are not fabricated passes',()=>{
  const f=fixture(),at=S.at('2026-11-13',500);
  Object.assign(f.sessions.ORCL,{sessionDay:'2026-11-13',generatedAt:new Date(at).toISOString(),sessions:{pre:null,regular:null,post:null}});
  const checks=inspectData(f,at).filter(c=>c.id.startsWith('sessions:'));
  assert.ok(!checks.some(c=>c.status==='issue'));
  assert.equal(checks.find(c=>c.id==='sessions:ORCL:pre').status,'skip');
  assert.equal(checks.find(c=>c.id==='sessions:ORCL:post'),undefined);
});
test('network failures are explicit and unrelated checks continue',()=>{
  const f=fixture();delete f.sessions.ORCL;f.errors={ORCL:'ORCL 連線失敗'};
  const checks=inspectData(f,now);
  assert.equal(checks.find(c=>c.id==='sessions:ORCL').status,'issue');
  assert.equal(checks.find(c=>c.id==='calendar:annual').status,'pass');
  assert.equal(checks.find(c=>c.id==='sessions:ORCL').message,'ORCL 連線失敗');
});
test('only repeated recent issues escalate; recovered and expired streaks reset',()=>{
  const bad=[{id:'same',status:'issue',message:'報價矛盾'}];
  const a=makeReport(bad,scope,null,now);assert.equal(a.status,'pending');
  const immediate=makeReport(bad,scope,a,now+1000);assert.equal(immediate.status,'pending');
  const b=makeReport(bad,scope,a,now+15*60000);assert.equal(b.status,'warning');
  const recovered=makeReport([{...bad[0],status:'pass'}],scope,b,now+30*60000);assert.equal(recovered.status,'ok');
  assert.equal(makeReport(bad,scope,recovered,now+40*60000).status,'pending');
  assert.equal(makeReport(bad,scope,b,now+70*60000).status,'pending');
});
test('request retries transient failures but not permanent rejection, and caps concurrency',async()=>{
  let calls=0;
  const result=await readJson('https://example.test',async()=>++calls===1?new Response('',{status:503}):Response.json({ok:true}),async()=>{});
  assert.deepEqual(result,{ok:true});assert.equal(calls,2);
  calls=0;await assert.rejects(readJson('https://example.test',async()=>{calls++;return new Response('',{status:403});},async()=>{}));
  assert.equal(calls,1);
  let active=0,peak=0;
  const large={quotes:['A','B','C','D','E','F'].map(symbol=>({symbol,region:'US'})),indexes:[]};
  const data=await collectData('https://example.test',large,async()=>{
    peak=Math.max(peak,++active);await new Promise(setImmediate);active--;return Response.json({ok:true});
  });
  assert.ok(peak<=3);assert.equal(Object.keys(data.sessions).length,6);
});
test('browser turns a stale report into unknown instead of showing an old pass, and rejects malformed counts',()=>{
  const ctx=vm.createContext({Date,Intl,document:{addEventListener(){}}});
  vm.runInContext(fs.readFileSync(new URL('../../js/data-audit.js',import.meta.url),'utf8'),ctx);
  ctx.now=now;ctx.report=makeReport(inspectData(fixture(),now),scope,null,now);
  assert.equal(vm.runInContext('DataAudit.view(report,now).state',ctx),'ok');
  assert.equal(vm.runInContext('DataAudit.view(report,now+46*60000).state',ctx),'stale');
  assert.equal(vm.runInContext('DataAudit.view({...report,counts:{pass:999}},now).state',ctx),'unavailable');
  assert.equal(vm.runInContext('DataAudit.view({...report,checkedAt:new Date(now+120000).toISOString()},now).state',ctx),'unavailable');
});

test('official volume targets the latest completed day after the block trade cutoff',()=>{
  const before=Date.parse('2026-11-13T09:14:59Z'),after=before+1000;
  assert.equal(finalizedVolumeSession(fixture(before).calendar,before),'2026-11-12');
  const {calendar}=fixture(after);
  assert.equal(finalizedVolumeSession(calendar,after),'2026-11-13');
  calendar.calendar.closures.push({scope:'TW',date:'2026-11-13'});
  assert.equal(finalizedVolumeSession(calendar,after),'2026-11-12');
  calendar.calendar.checks.notices.ok=false;
  assert.equal(finalizedVolumeSession(calendar,after),'2026-11-12');
  calendar.calendar.checks.annual.ok=false;
  assert.equal(finalizedVolumeSession(calendar,after),null);
});

test('volume collection compares official shares against the matching chart day and reports differences',async()=>{
  const after=Date.parse('2026-11-13T09:20:00Z');
  const f=fixture(after);
  const symbol='2330.TW';
  f.scope={quotes:[],indexes:[],volumes:[symbol]};
  const volume=40000000;
  const data=await collectData('https://example.test',f.scope,async url=>{
    if(url.endsWith('/api/market-calendar')) return Response.json(f.calendar);
    if(url.endsWith('/api/market')) return Response.json(f.market);
    if(url.startsWith('https://www.twse.com.tw/')) {
      assert.equal(new URL(url).searchParams.get('date'),'20261101');
      assert.equal(new URL(url).searchParams.get('stockNo'),'2330');
      return Response.json({stat:'OK',title:'115年11月 2330 台積電',
        fields:['日期','成交股數','開盤價','最高價','最低價','收盤價','漲跌價差','註記'],
        data:[['115/11/13','40,000,000','2200','2220','2190','2210','+10','']]});
    }
    if(url.startsWith('https://example.test/api/history?')) {
      assert.equal(new URL(url).searchParams.get('range'),'6mo');
      return Response.json({symbol,range:'6mo',interval:'1d',volumeSource:'TWSE 全市場成交股數',
        volumeStatus:'verified',data:[{time:Date.parse('2026-11-13T01:00:00Z'),volume},
          {time:Date.parse('2026-11-16T01:00:00Z'),volume:1}]});
    }
    assert.fail(url);
  },()=>after);
  const volumeCheck=()=>inspectData(data,after).find(check=>check.id===`volume:${symbol}`);
  assert.equal(volumeCheck().status,'pass');
  data.volumes[symbol].history.data[0].volume=39000000;
  assert.equal(volumeCheck().status,'issue');
  assert.match(volumeCheck().message,/39,000,000 股／證交所 40,000,000 股/);
  data.volumes[symbol].history.volumeStatus='unavailable';
  assert.match(volumeCheck().message,/網站日線缺少可比對/);
  const previous=makeReport([{...volumeCheck(),session:'2026-11-12'}],f.scope,null,after-60000);
  assert.equal(makeReport([volumeCheck()],f.scope,previous,after).counts.pending,1);
});

test('recovery skips a recent complete report and runs before the browser expiry cutoff',()=>{
  const report=makeReport(['0050.TW','2330.TW'].map(symbol=>({
    id:`volume:${symbol}`,status:'pass',message:'成交股數一致',
  })),scope,null,now);
  assert.equal(auditNeedsRecovery(report,now+29*60000),false);
  assert.equal(auditNeedsRecovery(report,now+30*60000),true);
  assert.equal(auditNeedsRecovery({...report,checks:[]},now),true);
  assert.equal(auditNeedsRecovery({...report,expiresAt:report.checkedAt},now),true);
  assert.equal(auditNeedsRecovery(null,now),true);
});

test('independent schedule records missing data honestly and publishes through a read-only endpoint',async()=>{
  const cache=new Map();
  const env={MARKET_CACHE:{get:async key=>cache.get(key),put:async(key,value)=>cache.set(key,JSON.parse(value))},
    MARKET:{fetch:async()=>Response.json({})}};
  const request=()=>handleRequest(new Request('https://worker.example/api/audit'),env,{});
  assert.equal((await request()).status,503);
  const result=await runAudit(env);
  assert.ok(result.counts.pending>0);
  assert.deepEqual(await (await request()).json(),result);
});

test('dashboard displays the newest valid report across sources and survives partial outages',async()=>{
  const nodes={};
  const element=()=>({dataset:{},children:[],replaceChildren(){this.children=[];},appendChild(n){this.children.push(n);}});
  const document={addEventListener(){},getElementById:id=>nodes[id]??=element(),createElement:element};
  const report=age=>makeReport(inspectData(fixture(),now),scope,null,Date.now()-age*60000);
  let cloud=report(3),github=report(50);
  const ctx=vm.createContext({Date,Intl,document,CONFIG:{MARKET_API:'https://worker.example'},
    requestTimeoutSignal:()=>undefined,fetch:async url=>{
      const value=url.startsWith('https:')?cloud:github;
      return value?Response.json(value):new Response('',{status:503});
    }});
  vm.runInContext(fs.readFileSync(new URL('../../js/data-audit.js',import.meta.url),'utf8'),ctx);
  const source=async()=>{
    await ctx.DataAudit.refresh();
    return nodes['data-audit-detail'].children.map(c=>c.textContent).join(' ');
  };
  assert.match(await source(),/Cloudflare/);
  assert.equal(nodes['data-audit'].dataset.state,'ok');
  cloud=null;
  assert.match(await source(),/Cloudflare/);
  github=report(1);
  assert.match(await source(),/GitHub Actions/);
  cloud={...report(0),checks:[null]};github=null;
  assert.match(await source(),/暫時無法讀取/);
});
