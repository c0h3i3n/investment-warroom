import fs from 'node:fs/promises';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import {finalizedVolumeSession,inspectData,makeReport} from './lib/data-consistency.mjs';
import {parseTwseMonth} from '../worker/src/history-repair.mjs';

const reportFile=new URL('../data/audit.json',import.meta.url);
const volumeSymbols=['0050.TW','2330.TW'];

export async function readJson(url,fetcher=fetch,pause=ms=>new Promise(r=>setTimeout(r,ms))) {
  for(let attempt=0;attempt<2;attempt++) {
    try {
      const r=await fetcher(url,{headers:{Accept:'application/json','User-Agent':'warroom-data-audit/1.0'},
        cache:'no-store',signal:AbortSignal.timeout(15000)});
      if(!r.ok) {
        const error=new Error(`HTTP ${r.status}`);
        error.retryable=r.status===429||r.status>=500;
        throw error;
      }
      return await r.json();
    } catch(e) {
      if(attempt===1||e.retryable===false) throw e;
      await pause(1500);
    }
  }
}

export async function collectData(base,scope,fetcher=fetch,clock=Date.now) {
  const data={scope,sessions:{},errors:{}};
  const tasks=[['market','/api/market'],['calendar','/api/market-calendar'],
    ...scope.quotes.filter(q=>q.region==='US').map(q=>[q.symbol,`/api/us-sessions?symbol=${encodeURIComponent(q.symbol)}&persist=0`])];
  // Keep at most three requests in flight.
  let cursor=0;
  await Promise.all(Array.from({length:3},async()=>{
    while(cursor<tasks.length) {
      const [key,path]=tasks[cursor++];
      try {
        const value=await readJson(base+path,fetcher);
        if(key==='market'||key==='calendar') data[key]=value;
        else data.sessions[key]=value;
      } catch {data.errors[key]=`${key} 資料取得失敗，重試後仍無法驗證`;}
    }
  }));
  data.volumeSession=finalizedVolumeSession(data.calendar,clock());
  data.volumes={};
  if (!data.volumeSession) return data;

  const month=data.volumeSession.slice(0,7);
  // Two symbols, with official and public history requests sequential per symbol.
  await Promise.all((scope.volumes??[]).map(async symbol=>{
    const code=symbol.replace('.TW','');
    const result=data.volumes[symbol]={};
    try {
      const url=`https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=${month.replace('-','')}01&stockNo=${code}`;
      const payload=await readJson(url,fetcher);
      const rows=parseTwseMonth(payload,code,month,clock());
      const date=Date.parse(data.volumeSession+'T09:00:00+08:00');
      const matched=rows.filter(row=>row.time===date);
      if (matched.length!==1) throw new Error('Missing or duplicate TWSE session');
      result.official=matched[0].volume;
    } catch {
      result.error='證交所日報無法確認該交易日成交量';
      return;
    }
    try {
      result.history=await readJson(`${base}/api/history?symbol=${encodeURIComponent(symbol)}&range=6mo&interval=1d`,fetcher);
    } catch {
      result.error='網站日線重試後仍無法取得';
    }
  }));
  return data;
}

export function auditNeedsRecovery(report,now=Date.now()) {
  const checkedAt=Date.parse(report?.checkedAt);
  const expiresAt=Date.parse(report?.expiresAt);
  return report?.schemaVersion!==1||!Number.isFinite(checkedAt)||checkedAt>now
    ||now-checkedAt>=30*60000||!(expiresAt>now)
    ||!Array.isArray(report.checks)
    ||!volumeSymbols.every(symbol=>report.checks.some(check=>check?.id===`volume:${symbol}`));
}

async function main() {
  const previous=await fs.readFile(reportFile,'utf8').then(JSON.parse).catch(()=>null);
  if (process.argv.includes('--recover-if-stale')&&!auditNeedsRecovery(previous)) {
    console.log(`Recent report already published at ${previous.checkedAt}; skipping recovery.`);
    return;
  }
  const context=vm.createContext({});
  vm.runInContext(await fs.readFile(new URL('../js/config.js',import.meta.url),'utf8'),context);
  const config=vm.runInContext('CONFIG',context);
  const scope={quotes:config.DEFAULT_WATCHLIST.map(({symbol,region})=>({symbol,region})),
    indexes:config.INDEXES.map(({symbol,region})=>({symbol,region})),volumes:volumeSymbols};
  const data=await collectData(config.MARKET_API.replace(/\/$/,''),scope);
  const now=Date.now(),report=makeReport(inspectData(data,now),scope,previous,now);
  await fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({status:report.status,checkedAt:report.checkedAt,counts:report.counts}));
  for(const c of report.checks.filter(c=>['pending','warning'].includes(c.status))) console.log(`${c.status}: ${c.id}: ${c.message}`);
  if(process.env.GITHUB_STEP_SUMMARY) {
    const summary=`資料一致性巡檢：${report.status}\n\n查核時間：${report.checkedAt}\n\n通過 ${report.counts.pass}／未比對 ${report.counts.skip}／待確認 ${report.counts.pending}／持續異常 ${report.counts.warning}\n`;
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,summary);
  }
  // Publish every result, including failures. The workflow flags confirmed issues AFTER publishing.
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) await main();
