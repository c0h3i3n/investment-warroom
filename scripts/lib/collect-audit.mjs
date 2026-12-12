import {finalizedVolumeSession} from './data-consistency.mjs';
import {parseTwseMonth} from '../../worker/src/history-repair.mjs';

export const volumeSymbols=['0050.TW','2330.TW'];

export function auditScope(config) {
  const instrument=({symbol,region})=>({symbol,region});
  return {expanded:true,quotes:config.DEFAULT_WATCHLIST.map(instrument),indexes:config.INDEXES.map(instrument),volumes:volumeSymbols};
}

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
  if(scope.expanded) tasks.push(['night','/api/night-market'],['news','/api/news']);
  // Keep at most three requests in flight.
  let cursor=0;
  await Promise.all(Array.from({length:3},async()=>{
    while(cursor<tasks.length) {
      const [key,path]=tasks[cursor++];
      try {
        const value=await readJson(base+path,fetcher);
        if(['market','calendar','night','news'].includes(key)) data[key]=value;
        else data.sessions[key]=value;
      } catch {data.errors[key]=`${key} 資料取得失敗，重試後仍無法驗證`;}
    }
  }));
  MarketCalendar.applyOfficial(data.calendar?.calendar);
  data.volumeSession=finalizedVolumeSession(data.calendar,clock());
  data.volumes={};
  if (!data.volumeSession && !scope.expanded) return data;

  const month=data.volumeSession?.slice(0,7);
  // Two symbols, with official and public history requests sequential per symbol.
  await Promise.all((scope.volumes??[]).map(async symbol=>{
    const code=symbol.replace('.TW','');
    const result=data.volumes[symbol]={};
    if (month) {
      try {
        const url=`https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=${month.replace('-','')}01&stockNo=${code}`;
        const payload=await readJson(url,fetcher);
        const rows=parseTwseMonth(payload,code,month,clock(),data.volumeSession);
        const date=Date.parse(data.volumeSession+'T09:00:00+08:00');
        const matched=rows.filter(row=>row.time===date);
        if (matched.length!==1) throw new Error('Missing or duplicate TWSE session');
        result.official=matched[0].volume;
      } catch {
        result.error='證交所日報無法確認該交易日成交量';
        if (!scope.expanded) return;
      }
    }
    try {
      result.history=await readJson(`${base}/api/history?symbol=${encodeURIComponent(symbol)}&range=6mo&interval=1d`,fetcher);
    } catch {
      result.error='網站日線重試後仍無法取得';
    }
  }));
  return data;
}
