import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {parseCbcRate} from '../src/overview.mjs';
import {expandedChecks,verifyTechnicals} from '../../scripts/lib/expanded-checks.mjs';
import {nightQuoteFreshness} from '../src/index.mjs';
const now=Date.parse('2026-12-12T01:00:00Z');
class Clock extends Date { static now(){return now;} }
const context=vm.createContext({Date:Clock,Intl,console});
const script=file=>fs.readFileSync(new URL('../../js/'+file+'.js',import.meta.url),'utf8');
for(const file of ['config','market-calendar','data','overview']) vm.runInContext(script(file),context);
const {adr,breadth,build}=context.MarketOverview;
const tw={symbol:'2330.TW',region:'TW',priceType:'trade',price:2000,changePct:-1,currency:'TWD',asOf:Date.parse('2026-12-11T05:30:00Z')};
const us={symbol:'TSM',region:'US',priceType:'trade',price:330,changePct:2,currency:'USD',asOf:Date.parse('2026-12-11T21:00:00Z')};
const fx={source:'CBC',pair:'USD/TWD',rate:33.096,day:'2026-12-11'};

test('CBC requires matching currency, rate, business date and share ratio',()=>{
  const html='<tr><td><span>2026/12/11</span></td><td data-th="NTD/USD"><span>33.096</span></td></tr>';
  assert.deepEqual(parseCbcRate(html,now),fx);
  assert.equal(parseCbcRate(html.replace('USD','EUR'),now),null);
  assert.equal(parseCbcRate(html.replace('12/11','12/15'),now),null);
  assert.ok(Math.abs(adr(tw,us,fx,now).price-2184.336)<1e-7);
  assert.ok(Math.abs(adr(tw,us,fx,now).premium-9.2168)<1e-7);
  for(const data of [null,{...fx,day:'2026-12-10'},{...fx,rate:0},{...fx,day:'2026-12-13'}])
    assert.equal(adr(tw,us,data,now),null);
  assert.equal(adr({...tw,priceType:'indicative'},us,fx,now),null);
  assert.equal(adr(tw,{...us,currency:'TWD'},fx,now),null);
});
test('watchlist breadth excludes outdated, indicative and absent quotes and handles ties',()=>{
  const rows=[us,{...us,symbol:'META'},{...us,symbol:'AMD',changePct:0},{...us,symbol:'NVDA',changePct:-2}];
  assert.equal(breadth(rows).strongest,'TSM、META');
  assert.equal(breadth(rows).weakest,'NVDA');
  assert.equal(breadth(rows).flat,1);
  for(const change of [{asOf:1},{priceType:'indicative'},{price:null},{changePct:NaN},{symbol:'<i>'}]) {
    const b=breadth([...rows,{...us,...change}]);
    assert.equal(b.count,4);
    assert.equal(b.strongest,null);
  }
});
test('an absent Dow cannot imply index agreement; missing sector quotes withhold the mean',()=>{
  const indexes=['^GSPC','^IXIC','^SOX'].map(symbol=>({...us,symbol}));
  const dow={...us,symbol:'^DJI'};
  const watch=[tw,us,{...us,symbol:'NVDA',changePct:4}];
  assert.match(build(watch,indexes,{dow,fx}).cards,/同步上漲/);
  assert.match(build(watch,indexes,{dow,fx}).cards,/半導體.*?\+3.00%/);
  assert.match(build(watch,indexes,{dow:{...dow,changePct:-1}}).cards,/方向分歧/);
  assert.match(build(watch,indexes).cards,/四指數 <em>待確認/);
  assert.doesNotMatch(build([...watch,{symbol:'AMD',region:'US'}],indexes).cards,/半導體.*?\+3.00%/);
});
test('RSI processes losses after fourteen initial gains and handles a flat range',()=>{
  const calc=globalThis.WarroomIndicators;
  const rising=Array.from({length:15},(_,i)=>100+i);
  assert.equal(calc.calcRSI(rising),100);
  assert.equal(calc.calcRSI(Array(15).fill(123)),50);
  assert.equal(calc.calcRSI([...rising,101]),50);
});
test('daily audit rejects gaps, stale histories and detects a broken indicator',t=>{
  const data=[];
  for(let day=Date.parse('2026-07-01');day<=Date.parse('2026-12-11');day+=86400000) {
    if(MarketCalendar.tradingDay('TW',day))data.push({time:day+3600000,open:100,high:120,low:90,close:100+data.length%13});
  }
  const h={data,range:'6mo',sourceAsOf:tw.asOf,generatedAt:new Date(now).toISOString(),interval:'1d',symbol:tw.symbol,schemaVersion:1};
  assert.equal(verifyTechnicals(h,tw.symbol,now),true);
  assert.equal(verifyTechnicals({...h,data:data.slice(0,-1)},tw.symbol,now),false);
  assert.equal(verifyTechnicals({...h,delivery:'stale-kv'},tw.symbol,now),false);
  t.mock.method(globalThis.WarroomIndicators,'calcRSI',()=>1);
  assert.equal(verifyTechnicals(h,tw.symbol,now),false);
});
test('night and news reject bad arithmetic and partial source failures',()=>{
  const asOf=Date.parse('2026-12-11T20:59:55Z'),generatedAt=new Date(now).toISOString();
  const night={schemaVersion:1,generatedAt,session:'after-hours',source:'TAIFEX MIS',asOf,price:101,referencePrice:100,
    change:1,changePct:1,...nightQuoteFreshness(asOf,now)};
  const news={generatedAt,schemaVersion:1,failedSources:[],delivery:'live',
    data:[{headline:'Market update',publishedAt:now-1000,link:'https://news.cnyes.com/news/id/123'}]};
  const statuses=()=>{const results=[];expandedChecks({night,news,scope:{volumes:[]}},now,(_,state)=>results.push(state));return results;};
  assert.deepEqual(statuses(),['pass','pass']);
  news.failedSources=['台股'];night.change=3;
  assert.deepEqual(statuses(),['issue','issue']);
  news.failedSources=[];news.generatedAt=new Date(now-3600000).toISOString();night.change=1;night.asOf-=3600000;
  assert.deepEqual(statuses(),['issue','issue']);
});

test('one US request per foreground tick, no polling when hidden, and immediate market refresh on return',async()=>{
  let marketCalls=0,requests=0;
  const timers=[],events={},pages={},nodes=new Map();
  const node=id=>{
    if(!nodes.has(id)) nodes.set(id,{id,dataset:{},innerHTML:'',textContent:'',value:'',
      addEventListener(){},replaceChildren(...items){this.options=items;}});
    return nodes.get(id);
  };
  const window={addEventListener:(name,fn)=>{pages[name]=fn;}};
  const document={documentElement:{dataset:{}},hidden:false,getElementById:node,createElement:()=>({}),
    addEventListener:(name,fn)=>(events[name]??=[]).push(fn)};
  const ctx=vm.createContext({document,window,Intl,Date,console,AbortSignal,localStorage:{getItem(){return null},setItem(){}},
    setInterval:(fn,ms)=>timers.push({fn,ms}),setTimeout(){},clearTimeout(){},
    UI:{setRefreshing(){},renderFeatured(){}},
    DataService:{fetchMarketSnapshot(){marketCalls++;return new Promise(()=>{});}},
    fetch:async url=>{requests++;assert.match(url,/symbol=NVDA/);return Response.json({schemaVersion:1,symbol:'NVDA',
      generatedAt:new Date().toISOString(),sessions:{}});}
  });
  for(const file of ['config','market-calendar','us-market-sessions','main','us-sessions-ui']){
    const source=script(file);
    vm.runInContext(file==='main'?source.replace('    init,','    startAutoRefresh,init,'):source,ctx);
  }
  window._watchlistQuotes=vm.runInContext('CONFIG.DEFAULT_WATCHLIST',ctx);
  events.DOMContentLoaded.at(-1)();
  window.App.startAutoRefresh();
  await new Promise(setImmediate);
  requests=0;
  const tick=()=>timers.filter(t=>t.ms===60000).forEach(t=>t.fn());
  document.hidden=true;
  tick();
  assert.equal(marketCalls+requests,0);
  document.hidden=false;
  events.visibilitychange.forEach(fn=>fn());
  pages.pageshow({persisted:true});
  assert.equal(marketCalls,1);
  assert.equal(requests,1);
  await new Promise(setImmediate);
  tick();
  window.UsSessionsUI.refresh();
  assert.equal(requests,2);
});
