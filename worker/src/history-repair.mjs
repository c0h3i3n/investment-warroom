import '../../js/market-calendar.js';
import '../../js/history-validation.js';
const DAY=86400000;
const dayOf=time=>new Date(Number(time)+8*3600000).toISOString().slice(0,10);
const dayTime=date=>Date.parse(`${date}T09:00:00+08:00`);
const closeEnough=(a,b)=>Math.abs(a-b)<=Math.max(.011,Math.abs(b)*.00001);
export const OFFICIAL_VOLUME_SOURCE='TWSE 全市場成交股數';

// TWSE block trading ends at 17:00. Price candles are usable earlier.
const {volumeCutoff}=HistoryValidation;

export function applyOfficialVolumes(history, official, now=Date.now(), warning=null) {
  const expected=completedTwSession(now);
  const map=new Map(official.map(row=>[dayOf(row.time),row]));
  const completed=history.data.filter(row=>dayOf(row.time)<=expected);
  const baseline=completed.slice(-21);
  const complete=baseline.length===21 && baseline.every(row=>Number.isFinite(map.get(dayOf(row.time))?.volume));
  const provisional=complete && dayOf(baseline.at(-1).time)===expected && now<volumeCutoff(expected);
  const volumeStatus=!complete?'unavailable':provisional?'provisional':'verified';
  const volumeWarning=provisional ? '盤後成交量待確認，17:15 後重新核對證交所日報。'
    : warning || (complete?null:'官方成交量尚未齊全，量能指標暫停；價格指標仍可查看。');
  return {...history,volumeSource:OFFICIAL_VOLUME_SOURCE,volumeSession:expected,volumeStatus,volumeWarning,
    data:history.data.map(row=>{
      const day=dayOf(row.time);
      const volume=complete && day<=expected && now>=volumeCutoff(day) ? map.get(day)?.volume ?? null : null;
      return {...row,volume};
    })};
}

// Old deployments marked afternoon snapshots verified. Apply the cutoff even to
// legacy records and outage fallbacks, without changing the price acquisition time.
export function checkCachedVolume(history, now=Date.now()) {
  if (!Array.isArray(history?.data) || !history.data.length || history.volumeStatus==='unavailable') return history;
  const expected=completedTwSession(now);
  const cutoff=volumeCutoff(expected);
  const checkedAt=Date.parse(history.generatedAt);
  if (checkedAt>=cutoff && history.volumeStatus==='verified') return history;
  const start=Date.parse(expected+'T00:00:00+08:00');
  const sameSession=row=>row?.time>=start && row.time<start+DAY;
  if (!history.data.some(sameSession)) return history;
  const pending=now<cutoff;
  return {...history,volumeStatus:pending?'provisional':'unavailable',volumeSession:expected,
    volumeWarning:pending?'盤後成交量待確認，17:15 後重新核對證交所日報。':'盤後成交量尚未重新確認，量能指標暫停。',
    data:history.data.map(row=>sameSession(row)?{...row,volume:null}:row)};
}

export function completedTwSession(now = Date.now()) {
  const local=new Date(now+8*3600000);
  let day=Date.parse(local.toISOString().slice(0,10));
  if (local.getUTCHours()*60+local.getUTCMinutes()<825) day-=DAY;
  while (!MarketCalendar.tradingDay('TW',day)) day-=DAY;
  return new Date(day).toISOString().slice(0,10);
}

export function parseTwseMonth(payload,code,month,now=Date.now(),onlyDate=null) {
  if (payload?.stat!=='OK' || !String(payload.title).includes(` ${code} `)
    || !Array.isArray(payload.fields) || !Array.isArray(payload.data)) throw new Error('Invalid TWSE daily response');
  const fields=['日期','成交股數','開盤價','最高價','最低價','收盤價','漲跌價差','註記'];
  const indexes=Object.fromEntries(fields.map(field=>[field,payload.fields.indexOf(field)]));
  if (fields.some(field=>indexes[field]<0)) throw new Error('TWSE daily fields changed');
  const number=value=>/^[+-]?\d[\d,]*(?:\.\d+)?$/.test(String(value))?Number(String(value).replaceAll(',','')):null;
  const expected=completedTwSession(now);
  return payload.data.flatMap(row=>{
    const match=String(row[indexes['日期']]).match(/^(\d{3})\/(\d{2})\/(\d{2})$/);
    if (!match) return [];
    const date=`${Number(match[1])+1911}-${match[2]}-${match[3]}`;
    if (onlyDate && date!==onlyDate) return [];
    if (!date.startsWith(month) || date>expected || new Date(Date.parse(date)).toISOString().slice(0,10)!==date) return [];
    const data={time:dayTime(date),open:number(row[indexes['開盤價']]),high:number(row[indexes['最高價']]),
      low:number(row[indexes['最低價']]),close:number(row[indexes['收盤價']]),volume:number(row[indexes['成交股數']])};
    if (!HistoryValidation.normalize([data],`${code}.TW`,'1d',now).length || !(data.volume>0)) return [];
    return [{...data,change:number(row[indexes['漲跌價差']]),note:String(row[indexes['註記']] || '')}];
  });
}

export function reconcileDailyHistory(history, official, now = Date.now()) {
  const expected=completedTwSession(now);
  const rows=history.data.filter(row=>dayOf(row.time)<=expected);
  const source=Number(history.sourceAsOf);
  // A partial latest candle cannot serve as a price-basis anchor.
  if (rows.length && dayOf(rows.at(-1).time)===expected
    && (!(source>0) || source<Date.parse(`${expected}T13:29:00+08:00`))) rows.pop();
  if (rows.length<3) throw new Error('Insufficient history to verify price basis');
  const map=new Map(official.map(row=>[dayOf(row.time),row]));
  const latestDay=dayOf(rows.at(-1).time);
  if (latestDay>=expected) return history;
  const additions=[];
  for(let day=Date.parse(latestDay)+DAY;day<=Date.parse(expected);day+=DAY){
    if (!MarketCalendar.tradingDay('TW',day)) continue;
    const row=map.get(new Date(day).toISOString().slice(0,10));
    if (!row || additions.length>=5) throw new Error('Official daily series still has missing sessions');
    additions.push(row);
  }
  // Confirm three preceding candles use the same current price basis. This
  // intentionally refuses a splice across an unverified dividend/split.
  for (const anchor of rows.slice(-3)) {
    const reference=map.get(dayOf(anchor.time));
    if (!reference || !['open','high','low','close'].every(key=>closeEnough(anchor[key],reference[key]))) {
      throw new Error('Adjusted and official price bases do not match');
    }
  }
  let previous=rows.at(-1).close;
  for (const row of additions) {
    if (row.note.includes('**') || !Number.isFinite(row.change) || !closeEnough(row.close-row.change,previous)) {
      throw new Error('Corporate action or price-reference discontinuity requires validation');
    }
    previous=row.close;
  }
  // Use ONE volume source for both the comparison day and all 20 baseline days.
  const joined=[...rows,...additions];
  if (joined.slice(-21).some(row=>!map.has(dayOf(row.time)))) throw new Error('Official 21-session volume baseline incomplete');
  const data=joined.map(row=>({time:row.time,open:row.open,high:row.high,low:row.low,close:row.close,
    volume:map.get(dayOf(row.time))?.volume ?? null}));
  return {...history,data,source:'Yahoo Finance＋TWSE 官方補值',priceBasis:'adjusted-verified',
    volumeSource:OFFICIAL_VOLUME_SOURCE, repairedDates:additions.map(row=>dayOf(row.time)),
    sourceAsOf:Date.parse(`${expected}T13:30:00+08:00`),generatedAt:new Date(now).toISOString()};
}

export async function repairTwseHistory(history, env, now=Date.now()) {
  if (!['0050.TW','2330.TW'].includes(history.symbol) || history.interval!=='1d') return history;
  const latest=history.data.at(-1);
  const expected=completedTwSession(now);
  if (!latest) return history;
  const code=history.symbol.replace('.TW','');
  const date=new Date(expected);
  const months=[0,1].map(offset=>new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-offset,1)).toISOString().slice(0,7));
  const results=await Promise.allSettled(months.map(async month=>{
    const key=`market:twse-month:v1:${code}:${month}`;
    const cached=await env?.MARKET_CACHE?.get(key,{type:'json'}).catch(()=>null);
    // The daily cache and the monthly source cache must cross the cutoff together.
    const usable=cached?.code===code && cached.month===month && now>=cached.fetchedAt
      && (!expected.startsWith(month) || now<volumeCutoff(expected) || cached.fetchedAt>=volumeCutoff(expected));
    const cachedRows=()=>parseTwseMonth(cached.payload,code,month,now)
      .filter(row=>cached.fetchedAt>=volumeCutoff(dayOf(row.time)) || now<volumeCutoff(dayOf(row.time)));
    if (usable && now-cached.fetchedAt<300000) return cachedRows();
    try {
    const response=await fetch(`https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=${month.replace('-','')}01&stockNo=${code}`,
      {signal:AbortSignal.timeout(5000),cache:'no-store',headers:{Accept:'application/json'}});
    if (!response.ok) throw new Error(`TWSE daily HTTP ${response.status}`);
    const payload=await response.json();
    const rows=parseTwseMonth(payload,code,month,now);
    await env?.MARKET_CACHE?.put(key,JSON.stringify({code,month,fetchedAt:now,payload}),{expirationTtl:86400}).catch(()=>{});
    return rows;
    } catch (error) {
      // Historical rows keep their exchange dates. Reusing them does not
      // advance a candle or substitute another provider's volume definition.
      if (usable && now-cached.fetchedAt<=30*DAY) return cachedRows();
      throw error;
    }
  }));
  const official=results.flatMap(result=>result.status==='fulfilled'?result.value:[]);
  let repaired=history;
  try { repaired=reconcileDailyHistory(history,official,now); }
  catch(error) { repaired={...history,repairWarning:error.message}; }
  return applyOfficialVolumes(repaired,official,now);
}
