export const CBC_URL='https://www.cbc.gov.tw/tw/lp-645-1-1-60.html';

// The date and rate must come from the same NTD/USD row.
export function parseCbcRate(html, now=Date.now()) {
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  const rows=String(html).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  for(const [,row] of rows) {
    const day=row.match(/<span>\s*(\d{4}\/\d{2}\/\d{2})\s*<\/span>/)?.[1]?.replaceAll('/','-');
    const rate=Number(row.match(/data-th="NTD\/USD">\s*<span>\s*(\d+\.\d+)\s*<\/span>/)?.[1]);
    if(!day||!rate) continue;
    if(day>today||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day
      ||rate<10||rate>100) return null;
    return {day,rate,source:'CBC',pair:'USD/TWD'};
  }
  return null;
}

let cachedRate;
async function cbcRate(now) {
  if (cachedRate && now>=cachedRate.time && now-cachedRate.time<300000) return cachedRate.fx;
  const response=await fetch(CBC_URL,{signal:AbortSignal.timeout(5000),headers:{Accept:'text/html'}});
  if (!response.ok) return null;
  const fx=parseCbcRate(await response.text(),now);
  if (fx) cachedRate={fx,time:now};
  return fx;
}

// Keep supplemental data off the critical path of the main quote request.
export async function overviewSnapshot(fetchQuote,now=Date.now()) {
  const [dow,fx]=await Promise.allSettled([fetchQuote('^DJI'),cbcRate(now)]);
  return {schemaVersion:1,dow:dow.value??null,fx:fx.value??null};
}
