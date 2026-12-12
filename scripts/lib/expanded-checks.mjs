import '../../js/indicators.js';
import {completedTwSession} from '../../worker/src/history-repair.mjs';
import {nightQuoteFreshness} from '../../worker/src/index.mjs';
import {validNews} from '../../worker/src/news.mjs';

const day=86400000;
const localDay=t=>new Date(t+8*3600000).toISOString().slice(0,10);
const recent=(iso,now,age)=>Date.parse(iso)<=now+60000 && now-Date.parse(iso)<=age;
const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<1e-7;
const mean=values=>values.reduce((sum,v)=>sum+v,0)/values.length;

// Separate reference implementation. The normal UI functions are run on the
// same completed series, including the EMA seed before the last 60 days.
export function verifyTechnicals(history,symbol,now) {
  const expected=completedTwSession(now);
  if(history?.symbol!==symbol || history.interval!=='1d' || history.range!=='6mo'
    || history.schemaVersion!==1 || !Array.isArray(history.data) || history.delivery==='stale-kv'
    || !recent(history.generatedAt,now,day) || !(history.sourceAsOf>=Date.parse(expected+'T13:29:00+08:00'))
    || history.sourceAsOf>now+60000) return false;
  const rows=history.data.filter(r=>Number.isFinite(r?.time)&&localDay(r.time)<=expected);
  if(rows.length<60||localDay(rows.at(-1).time)!==expected) return false;
  let previous=0;
  for(const r of rows) {
    const stamp=Date.parse(localDay(r.time));
    if(![r.open,r.high,r.low,r.close].every(v=>Number.isFinite(v)&&v>0)
      ||r.high<Math.max(r.open,r.close)||r.low>Math.min(r.open,r.close)
      ||stamp<=previous||!MarketCalendar.tradingDay('TW',stamp)) return false;
    previous=stamp;
  }
  let cursor=Date.parse(expected);
  for(const r of rows.slice(-60).reverse()) {
    while(!MarketCalendar.tradingDay('TW',cursor)) cursor-=day;
    if(Date.parse(localDay(r.time))!==cursor) return false;
    cursor-=day;
  }
  const closes=rows.map(r=>r.close);
  const delta=closes.slice(1).map((v,i)=>v-closes[i]);
  const smooth=series=>series.slice(14).reduce((v,n)=>v+(n-v)/14,mean(series.slice(0,14)));
  const gain=smooth(delta.map(x=>Math.max(x,0))),loss=smooth(delta.map(x=>Math.max(-x,0)));
  const rsi=gain+loss===0?50:100*gain/(gain+loss);
  let fast=mean(closes.slice(0,12)),slow=mean(closes.slice(0,26)),signal=0;
  for(let i=12;i<closes.length;i++) {
    fast+=(closes[i]-fast)*2/13;
    if(i<25) continue;
    if(i>25) slow+=(closes[i]-slow)*2/27;
    if(i<34) signal+=(fast-slow)/9;
    else signal+=(fast-slow-signal)/5;
  }
  const k=[2,1,0].map(offset=>{
    const end=rows.length-offset,window=rows.slice(end-9,end);
    const lo=Math.min(...window.map(r=>r.low)),hi=Math.max(...window.map(r=>r.high));
    return hi===lo?50:100*(closes[end-1]-lo)/(hi-lo);
  });
  const calc=globalThis.WarroomIndicators;
  const macd=calc.calcMACD(closes);
  const kd=calc.calcStochastic(rows.map(r=>r.high),rows.map(r=>r.low),closes);
  return [20,60].every(n=>near(calc.calcSMA(closes,n),mean(closes.slice(-n))))
    && near(calc.calcRSI(closes),rsi) && near(macd?.macd,fast-slow)
    && near(macd?.signal,signal) && near(macd?.histogram,fast-slow-signal)
    && near(kd?.k,k[2]) && near(kd?.d,mean(k));
}

export function expandedChecks({night,news,volumes,scope},now,add) {
  const expected=nightQuoteFreshness(night?.asOf,now);
  const nightOK=night?.schemaVersion===1 && night.session==='after-hours'
    && night.source==='TAIFEX MIS' && !night.stale && !night.calendarUnverified
    && !night.warning && night.delivery!=='stale-kv' && !expected.stale
    && night.status===expected.status && night.sessionTradingDay===expected.expectedTradingDay
    && recent(night.generatedAt,now,10*60000) && night.price>0 && night.referencePrice>0
    && near(night.change,night.price-night.referencePrice)
    && Math.abs(night.changePct-(night.price/night.referencePrice-1)*100)<.011
    && (night.basis==null || (night.spotReference>0 && Math.abs(night.basis-(night.price-night.spotReference))<.011));
  add('night:tx',nightOK?'pass':'issue',nightOK?'夜盤交易日、報價時間與漲跌驗算相符':'夜盤交易日、報價時間或漲跌待確認',expected.expectedTradingDay);
  const newsOK=news?.schemaVersion===1&&recent(news.generatedAt,now,20*60000)
    && ['kv','live'].includes(news.delivery) && Array.isArray(news.failedSources) && news.failedSources.length===0
    && news.data?.length>0 && validNews(news.data,now).length===news.data.length;
  add('news:feeds',newsOK?'pass':'issue',newsOK?'新聞來源更新正常，發布時間有效':'新聞來源部分失敗、更新逾時或發布資料無效');
  for(const symbol of scope.volumes) {
    const ok=verifyTechnicals(volumes?.[symbol]?.history,symbol,now);
    add('technical:'+symbol,ok?'pass':'issue',symbol+' 日線 MA20／60、RSI、MACD、KD '+(ok?'驗算相符':'資料或計算待確認'),completedTwSession(now));
  }
}
