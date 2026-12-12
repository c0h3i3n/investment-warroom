import '../../js/market-calendar.js';
import '../../js/history-validation.js';
import { CALENDAR_KEY, refreshOfficialCalendar } from './official-calendar.mjs';
import { getNewsSnapshot } from './news.mjs';
import { createUsSessionService } from './us-sessions.mjs';
import {overviewSnapshot} from './overview.mjs';
const getUsSessions = createUsSessionService();
import { repairTwseHistory, checkCachedVolume, applyOfficialVolumes, OFFICIAL_VOLUME_SOURCE, completedTwSession } from './history-repair.mjs';
const SNAPSHOT_KEY = 'market:snapshot:v1';
const NIGHT_MARKET_KEY = 'market:night:v2';
const SNAPSHOT_MAX_AGE_MS = 7 * 60 * 1000;
const HISTORY_FALLBACK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const HISTORY_HEALTH_SYMBOLS = ['0050.TW', '2330.TW'];
const CLOSED_MARKET_MAX_AGE_MS = 4 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const NIGHT_DELAYED_AFTER_MS = 3 * 60 * 1000;
const NIGHT_OPEN_MAX_AGE_MS = 5 * 60 * 1000;
const NIGHT_CACHE_WRITE_INTERVAL_MS = 5 * 60 * 1000;
const MIS_RECENT_TRADE_MAX_AGE_MS = 5 * 60 * 1000;
const TW_QUOTE_REFRESH_AGE_MS = 60 * 1000;
const TW_OPEN_QUOTE_MAX_AGE_MS = 8 * 60 * 1000;
const TAIFEX_NIGHT_URLS = [
  'https://mis.bq888.taifex.com.tw/futures/api/getQuoteList',
  'https://mis.taifex.com.tw/futures/api/getQuoteList',
];

export const INDEXES = [
  { id: 'tai', symbol: '^TWII', misKey: 'tse_t00.tw', name: '加權指數 TAIEX', region: 'TW', currency: 'NT$', unit: 'PTS' },
  { id: 'otc', symbol: '^TWOII', misKey: 'otc_o00.tw', name: 'OTC 櫃買指數', region: 'TW', currency: 'NT$', unit: 'PTS' },
  { id: 'spx', symbol: '^GSPC', misKey: null, name: 'S&P 500', region: 'US', currency: '$', unit: 'PTS' },
  { id: 'ndx', symbol: '^IXIC', misKey: null, name: 'NASDAQ', region: 'US', currency: '$', unit: 'PTS' },
  { id: 'sox', symbol: '^SOX', misKey: null, name: '費城半導體 SOX', region: 'US', currency: '$', unit: 'PTS' },
];

export const QUOTE_SYMBOLS = [
  '0050.TW', '2330.TW', '00679B.TW', '00878.TW', '00929.TW',
  '00933B.TW', '00937B.TW', '009800.TW', 'SPCX', 'NVDA', 'TSM', 'TSLA',
  'MSFT', 'GOOGL', 'AMZN', 'AAPL', 'AMD',
  'AVGO', 'META', 'MU', 'ANET', 'VRT', 'ASML', 'ORCL', 'PLTR',
];

const MARKET_SESSIONS = {
  TW: { timeZone: 'Asia/Taipei', open: 540, close: 810 },
  US: { timeZone: 'America/New_York', open: 570, close: 960 },
};
const OTC_YAHOO_MAP = {
  '00679B.TW': '00679B.TWO',
  '00933B.TW': '00933B.TWO',
  '00937B.TW': '00937B.TWO',
};
const OTC_YAHOO_REVERSE = Object.fromEntries(
  Object.entries(OTC_YAHOO_MAP).map(([original, yahoo]) => [yahoo, original]),
);
const OTC_CODES = new Set([
  '00679B', '00687B', '00712', '00713', '00751B', '00864B', '00933B',
  '00937B', '00942B', '00945B', '00948B', '00950B', '00951B', '00952B',
  '00953B', '00956B', '00957B', '00958B', '00959B', '00960B', '00961B',
  '00962B', '00963B', '00964B', '00965B',
]);
const ALLOWED_HISTORY_QUERIES = new Set([
  '6mo:1d',
  '3mo:1d',
  '1d:5m',
  '5d:60m',
]);

function validMarketSymbol(symbol) {
  return typeof symbol === 'string'
    && symbol.length <= 20
    && /^\^?[A-Z0-9][A-Z0-9.^=-]*$/.test(symbol);
}

function historyCacheMaxAge(symbol, range, interval, nowMs = Date.now()) {
  if (range === '1d' && interval === '5m') return 5 * 60 * 1000;
  if (range === '5d' && interval === '60m') return 15 * 60 * 1000;
  return marketOpen(yahooRegion(symbol), nowMs) ? 60 * 60 * 1000 : 6 * 60 * 60 * 1000;
}

function dailyHistoryNeedsCloseRefresh(symbol, interval, cachedAt, nowMs = Date.now()) {
  if (interval !== '1d' || !Number.isFinite(cachedAt)) return false;
  const region = yahooRegion(symbol);
  const fetched = marketParts(region, cachedAt);
  const now = marketParts(region, nowMs);
  if (fetched.dayNumber !== now.dayNumber || !MarketCalendar.tradingDay(region, now.dayNumber)) {
    return false;
  }
  const finalizedAfter = MarketCalendar.closeMinutes(region, now.dayNumber) + 15;
  return fetched.minutes < finalizedAfter && now.minutes >= finalizedAfter;
}

export function historyNeedsRepair(cached, symbol, interval, nowMs = Date.now()) {
  if (interval !== '1d') return false;
  const rows = cached?.data || [];
  if (rows.length < 2 || HistoryValidation.missingSessions(rows.slice(-60),symbol).length) return true;
  const region = yahooRegion(symbol);
  const now = marketParts(region,nowMs);
  let expected = now.dayNumber;
  if (now.minutes < MarketCalendar.closeMinutes(region,expected) + 15) expected -= 86400000;
  while (!MarketCalendar.tradingDay(region,expected)) expected -= 86400000;
  const latest = marketParts(region,Number(rows.at(-1).time));
  if (latest.dayNumber < expected) return true;
  // Fetch time alone does not prove that the provider has finalized its candle.
  if (latest.dayNumber === expected) {
    const source = Number(cached.sourceAsOf);
    if (!(source > 0)) return true;
    const sourceTime = marketParts(region,source);
    return sourceTime.dayNumber < expected || (sourceTime.dayNumber === expected
      && sourceTime.minutes < MarketCalendar.closeMinutes(region,expected) - 1);
  }
  return false;
}

function marketParts(region, timestamp = Date.now()) {
  const session = MARKET_SESSIONS[region] || MARKET_SESSIONS.US;
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: session.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
  const hour = Number(values.hour) === 24 ? 0 : Number(values.hour);
  return {
    ...values,
    minutes: hour * 60 + Number(values.minute),
    dayNumber: Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)),
  };
}

function isWeekday(parts) {
  return parts.weekday !== 'Sat' && parts.weekday !== 'Sun';
}

function marketOpen(region, nowMs) {
  const session = MARKET_SESSIONS[region] || MARKET_SESSIONS.US;
  const parts = marketParts(region, nowMs);
  return MarketCalendar.tradingDay(region, parts.dayNumber) && parts.minutes >= session.open
    && parts.minutes < MarketCalendar.closeMinutes(region, parts.dayNumber);
}

function weekdaysCrossed(sourceMs, nowMs, region) {
  const source = marketParts(region, sourceMs);
  const now = marketParts(region, nowMs);
  if (!Number.isFinite(source.dayNumber) || !Number.isFinite(now.dayNumber)
    || source.dayNumber > now.dayNumber) return Infinity;
  let weekdays = 0;
  for (let day = source.dayNumber + 86400000; day <= now.dayNumber; day += 86400000) {
    const weekday = new Date(day).getUTCDay();
    if (weekday >= 1 && weekday <= 5) weekdays += 1;
  }
  return weekdays;
}

export function isFreshTimestamp(timestamp, region, nowMs = Date.now()) {
  const sourceMs = typeof timestamp === 'string' ? Date.parse(timestamp) : Number(timestamp);
  if (!Number.isFinite(sourceMs) || sourceMs <= 0) return false;
  const age = nowMs - sourceMs;
  if (age < -5 * 60 * 1000) return false;
  if (marketOpen(region, nowMs)) {
    return age <= (region === 'TW' ? TW_OPEN_QUOTE_MAX_AGE_MS : 20 * 60 * 1000);
  }
  if (age > 30 * 86400000) return false;

  const session = MARKET_SESSIONS[region] || MARKET_SESSIONS.US;
  const sourceParts = marketParts(region, sourceMs);
  const nowParts = marketParts(region, nowMs);
  return MarketCalendar.tradingDay(region, sourceParts.dayNumber)
    && sourceParts.minutes >= MarketCalendar.closeMinutes(region, sourceParts.dayNumber) - 60
    && sourceParts.dayNumber === MarketCalendar.latestSession(region, nowParts.dayNumber, nowParts.minutes);
}

function validRecord(record, region = record?.region, nowMs = Date.now()) {
  return Number.isFinite(Number(record?.price))
    && Number(record.price) > 0
    && isFreshTimestamp(record?.asOf, region, nowMs);
}

function parseMisTimestamp(row) {
  const milliseconds = Number(row?.tlong);
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds;
  if (!/^\d{8}$/.test(row?.d || '') || !/^\d{2}:\d{2}:\d{2}$/.test(row?.t || '')) return null;
  return Date.parse(
    `${row.d.slice(0, 4)}-${row.d.slice(4, 6)}-${row.d.slice(6, 8)}T${row.t}+08:00`,
  );
}

function parseMisTradeTimestamp(row) {
  const tradeAsOf = row?.trade?.t
    ? parseMisTimestamp({ ...row, tlong: null, t: row.trade.t })
    : parseMisTimestamp(row);
  const quoteAsOf = parseMisTimestamp(row);
  return Number.isFinite(tradeAsOf) && Number.isFinite(quoteAsOf)
    && tradeAsOf <= quoteAsOf + 5 * 60 * 1000 ? tradeAsOf : null;
}

async function fetchJson(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        'User-Agent': 'investment-warroom-market/1.0',
      },
      cf: { cacheTtl: 0, cacheEverything: false },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function postJson(url, body, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        Referer: 'https://mis.taifex.com.tw/futures/AfterHoursSession/EquityIndices/FuturesDomestic',
        'User-Agent': 'investment-warroom-market/1.0',
      },
      body: JSON.stringify(body),
      cf: { cacheTtl: 0, cacheEverything: false },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function taipeiParts(timestamp = Date.now()) {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
  const hour = Number(values.hour) === 24 ? 0 : Number(values.hour);
  return {
    ...values,
    minutes: hour * 60 + Number(values.minute),
    dayNumber: Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)),
  };
}

function nextTwTradingDay(dayNumber) {
  for (let day = dayNumber + 86400000; day <= dayNumber + 31 * 86400000; day += 86400000) {
    // Session labels use the announced annual schedule, not a later emergency
    // closure; otherwise an already completed night session is relabelled.
    if (MarketCalendar.scheduledTradingDay('TW', day)) return day;
  }
  return null;
}

function latestNightSessionStart(nowMs = Date.now()) {
  const parts = taipeiParts(nowMs);
  let day = parts.dayNumber - (parts.minutes < 15 * 60 ? 86400000 : 0);
  for (let attempts = 0; attempts < 31; attempts += 1, day -= 86400000) {
    if (MarketCalendar.nightStartDay(day)) return day;
  }
  return null;
}

function dayKey(dayNumber) {
  return Number.isFinite(dayNumber) ? new Date(dayNumber).toISOString().slice(0, 10) : null;
}

export function nightTradingDayForTimestamp(timestamp) {
  const parts = taipeiParts(timestamp);
  let sessionStart = parts.dayNumber;
  if (parts.minutes <= 5 * 60) sessionStart -= 86400000;
  else if (parts.minutes < 15 * 60) return null;
  if (!MarketCalendar.nightStartDay(sessionStart)) return null;
  return nextTwTradingDay(sessionStart);
}

export function expectedNightTradingDay(nowMs = Date.now()) {
  const sessionStart = latestNightSessionStart(nowMs);
  return Number.isFinite(sessionStart) ? nextTwTradingDay(sessionStart) : null;
}

export function isNightSessionOpen(nowMs = Date.now()) {
  const parts = taipeiParts(nowMs);
  if (parts.minutes >= 15 * 60) return MarketCalendar.nightStartDay(parts.dayNumber);
  if (parts.minutes < 5 * 60) return MarketCalendar.nightStartDay(parts.dayNumber - 86400000);
  return false;
}

export function nightQuoteFreshness(asOf, nowMs=Date.now()) {
  const open=isNightSessionOpen(nowMs);
  const source=Number(asOf);
  const ageMs=nowMs-source;
  const sourceParts=Number.isFinite(source)&&source>0?taipeiParts(source):null;
  const start=sourceParts?sourceParts.dayNumber-(sourceParts.minutes<=300?86400000:0):null;
  const expectedStart=latestNightSessionStart(nowMs);
  const sessionTradingDay=sourceParts?nightTradingDayForTimestamp(source):null;
  const expectedTradingDay=expectedNightTradingDay(nowMs);
  const aligned=Number.isFinite(start)&&start===expectedStart&&Number.isFinite(sessionTradingDay)
    && sessionTradingDay===expectedTradingDay;
  // A closed-session reference must actually reach the last five minutes of
  // that night. Its age alone is not a fault while the exchange stays closed.
  const closeTime=Number.isFinite(start)?start+21*3600000:NaN;
  const closedFinal=source>=closeTime-NIGHT_OPEN_MAX_AGE_MS && source<=closeTime;
  const stale=!(source>0)||source>nowMs+300000||!aligned
    ||(open?ageMs>NIGHT_OPEN_MAX_AGE_MS:!closedFinal);
  const parts=taipeiParts(nowMs);
  let nextSessionAt=null;
  for(let day=parts.dayNumber;day<=parts.dayNumber+31*86400000;day+=86400000){
    const at=day+7*3600000; // 15:00 Asia/Taipei
    if(at>nowMs&&MarketCalendar.nightStartDay(day)){nextSessionAt=at;break;}
  }
  return {stale,delayed:open&&!stale&&ageMs>NIGHT_DELAYED_AFTER_MS,
    status:open?'open':'closed',sessionTradingDay:dayKey(sessionTradingDay),
    expectedTradingDay:dayKey(expectedTradingDay),nextSessionAt};
}

function taifexTimestamp(row) {
  const date = String(row?.CDate || '');
  const time = String(row?.CTime || '').padStart(6, '0');
  if (!/^\d{8}$/.test(date) || !/^\d{6}$/.test(time)) return null;
  const sessionDate = Date.parse(`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}T${time.slice(0,2)}:${time.slice(2,4)}:${time.slice(4,6)}+08:00`);
  if (!Number.isFinite(sessionDate)) return null;
  // TAIFEX CDate is the night session's start date even after midnight.
  return sessionDate + (time <= '050000' ? 86400000 : 0);
}

function contractMonth(row, nowMs) {
  const match = String(row?.SymbolID || '').match(/^TXF([A-L])(\d)-M$/);
  if (!match) return null;
  const month = match[1].charCodeAt(0) - 64;
  const currentYear = Number(taipeiParts(nowMs).year);
  let year = Math.floor(currentYear / 10) * 10 + Number(match[2]);
  if (year < currentYear - 1) year += 10;
  return year * 100 + month;
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function parseTaifexNightQuotes(payload, nowMs = Date.now()) {
  const rows = Array.isArray(payload?.RtData?.QuoteList) ? payload.RtData.QuoteList : [];
  const current = taipeiParts(nowMs);
  const currentMonth = Number(current.year) * 100 + Number(current.month);
  const contracts = rows
    .map(row => ({ row, contract: contractMonth(row, nowMs), asOf: taifexTimestamp(row) }))
    .filter(item => item.contract && item.contract >= currentMonth && finiteNumber(item.row.CLastPrice) > 0)
    .sort((a, b) => a.contract - b.contract);
  const open = isNightSessionOpen(nowMs);
  let selected = contracts[0];
  if (open && selected?.asOf) {
    const selectedTime = taipeiParts(selected.asOf).minutes;
    if (selectedTime < 15 * 60) {
      selected = contracts.find(item => item.asOf && nowMs - item.asOf <= NIGHT_OPEN_MAX_AGE_MS) || selected;
    }
  }
  if (!selected) throw new Error('No active TX night contract');

  const row = selected.row;
  const spot = rows.find(item => item.SymbolID === 'TXF-P');
  const price = finiteNumber(row.CLastPrice);
  const referencePrice = finiteNumber(row.CRefPrice);
  const spotReference = finiteNumber(spot?.CRefPrice);
  const asOf = taifexTimestamp(row);
  if (!price || !referencePrice || !asOf) throw new Error('Invalid TX night quote');

  const freshness=nightQuoteFreshness(asOf,nowMs);
  return {
    schemaVersion: 1,
    session: 'after-hours',
    status: open ? 'open' : 'closed',
    ...freshness,
    contract: String(selected.contract),
    symbol: row.SymbolID,
    name: '臺股期貨近月',
    price,
    change: finiteNumber(row.CDiff) ?? price - referencePrice,
    changePct: finiteNumber(row.CDiffRate) ?? ((price - referencePrice) / referencePrice) * 100,
    referencePrice,
    open: finiteNumber(row.COpenPrice),
    high: finiteNumber(row.CHighPrice),
    low: finiteNumber(row.CLowPrice),
    volume: finiteNumber(row.CTotalVolume),
    bid: finiteNumber(row.CBidPrice1),
    ask: finiteNumber(row.CAskPrice1),
    spotReference,
    basis: spotReference ? price - spotReference : null,
    asOf,
    source: 'TAIFEX MIS',
    priceType: 'trade',
  };
}

export async function fetchTaifexNightMarket(nowMs = Date.now()) {
  let lastError = null;
  for (const url of TAIFEX_NIGHT_URLS) {
    try {
      const payload = await postJson(url, {
        MarketType: '1', SymbolType: 'F', KindID: '1', CID: '', ExpireMonth: '',
      });
      if (payload?.RtCode !== '0') throw new Error(payload?.RtMsg || 'TAIFEX MIS rejected request');
      return { ...parseTaifexNightQuotes(payload, nowMs), generatedAt: new Date(nowMs).toISOString() };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('TAIFEX MIS unavailable');
}

function yahooRegion(symbol) {
  return symbol === '^TWII' || symbol === '^TWOII' || /\.TW$/i.test(symbol) ? 'TW' : 'US';
}

export async function fetchYahooQuote(symbol) {
  const yahooSymbol = OTC_YAHOO_MAP[symbol] || symbol;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=1d&interval=1d`;
  const json = await fetchJson(url);
  const meta = json?.chart?.result?.[0]?.meta;
  if (!meta || (symbol==='^DJI' && meta.symbol!==symbol)) return null;

  const originalSymbol = OTC_YAHOO_REVERSE[meta.symbol] || symbol;
  const price = Number(meta.regularMarketPrice);
  const previousClose = Number(meta.previousClose ?? meta.chartPreviousClose);
  const asOf = Number(meta.regularMarketTime) * 1000;
  const region = yahooRegion(originalSymbol);
  const record = {
    symbol: originalSymbol,
    name: meta.shortName || meta.longName || meta.symbol || originalSymbol,
    price,
    change: Number.isFinite(previousClose) ? price - previousClose : null,
    changePct: Number.isFinite(previousClose) && previousClose > 0
      ? ((price - previousClose) / previousClose) * 100
      : null,
    prevClose: Number.isFinite(previousClose) ? previousClose : null,
    currency: meta.currency || (region === 'TW' ? 'TWD' : 'USD'),
    source: 'Yahoo Finance',
    asOf,
    priceType: 'trade',
    region,
  };
  return validRecord(record, region) ? record : null;
}

export async function fetchYahooHistory(symbol, range, interval) {
  if (!validMarketSymbol(symbol)
    || !ALLOWED_HISTORY_QUERIES.has(`${range}:${interval}`)) {
    throw new Error('Unsupported history query');
  }
  const yahooSymbol = OTC_YAHOO_MAP[symbol] || symbol;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
  const json = await fetchJson(url);
  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) throw new Error('No history data');
  const data = HistoryValidation.fromYahoo(result, symbol, interval);
  if (data.length < 2) throw new Error('Insufficient history data');
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sourceAsOf: Number.isFinite(Number(result.meta?.regularMarketTime))
      ? Number(result.meta.regularMarketTime) * 1000 : null,
    symbol,
    range,
    interval,
    data,
    source: 'Yahoo Finance',
    rejectedRows: timestamps.length - data.length,
  };
}

function misKey(symbol) {
  const code = symbol.replace(/\.TW$/i, '');
  return `${OTC_CODES.has(code) ? 'otc' : 'tse'}_${code}.tw`;
}

function parseMisQuote(row) {
  if (!row?.c) return null;
  const previousClose = Number(row.y);
  const quoteAsOf = parseMisTimestamp(row);
  const tradeAsOf = parseMisTradeTimestamp(row);
  const lastTrade = finiteNumber(row.z) > 0 ? finiteNumber(row.z) : finiteNumber(row.trade?.z);
  const recentTrade = lastTrade > 0 && isFreshTimestamp(tradeAsOf, 'TW')
    && (!marketOpen('TW', Date.now()) || Date.now() - tradeAsOf <= MIS_RECENT_TRADE_MAX_AGE_MS);
  const bid = String(row.b || '').split('_').map(Number).find(value => value > 0);
  const ask = String(row.a || '').split('_').map(Number).find(value => value > 0);
  if (!recentTrade && (!bid || !ask)) return null;
  const price = recentTrade ? lastTrade : (bid + ask) / 2;
  const priceType = recentTrade ? 'trade' : 'indicative';
  const record = {
    symbol: `${row.c}.TW`,
    name: row.n || row.nf || row.c,
    price,
    change: Number.isFinite(previousClose) ? price - previousClose : null,
    changePct: Number.isFinite(previousClose) && previousClose > 0
      ? ((price - previousClose) / previousClose) * 100
      : null,
    prevClose: Number.isFinite(previousClose) ? previousClose : null,
    currency: 'TWD',
    source: 'TWSE MIS',
    asOf: recentTrade ? tradeAsOf : quoteAsOf,
    priceType,
    region: 'TW',
  };
  return validRecord(record, 'TW') ? record : null;
}

function parseMisIndex(row, config) {
  let price = Number(row?.z);
  if (!Number.isFinite(price) || price <= 0) return null;
  const previousClose = Number(row.y);
  const record = {
    ...config,
    price,
    change: Number.isFinite(previousClose) ? price - previousClose : null,
    changePct: Number.isFinite(previousClose) && previousClose > 0
      ? ((price - previousClose) / previousClose) * 100
      : null,
    prevClose: Number.isFinite(previousClose) ? previousClose : null,
    source: 'TWSE MIS',
    asOf: parseMisTimestamp(row),
    priceType: 'trade',
  };
  return validRecord(record, 'TW') ? record : null;
}

export async function fetchMisBatch(quoteSymbols) {
  const keys = [
    ...INDEXES.filter(index => index.misKey).map(index => index.misKey),
    ...quoteSymbols.filter(symbol => /\.TW$/i.test(symbol)).map(misKey),
  ];
  const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(keys.join('|'))}&json=1&delay=0&_=${Date.now()}`;
  const json = await fetchJson(url);
  const rows = Array.isArray(json?.msgArray) ? json.msgArray : [];
  const indexes = INDEXES.filter(index => index.misKey).map(config => {
    const code = config.misKey.replace(/^.*_/, '').replace(/\.tw$/i, '');
    const row = rows.find(item => item.c === code || item.ch === config.misKey.replace(/^.*_/, ''));
    return row ? parseMisIndex(row, config) : null;
  }).filter(Boolean);
  const quotes = rows.map(parseMisQuote).filter(record => (
    record && quoteSymbols.includes(record.symbol)
  ));
  return { indexes, quotes };
}

function withIndexConfig(record) {
  const config = INDEXES.find(index => index.symbol === record?.symbol);
  return config ? { ...config, ...record } : null;
}

export async function buildSnapshot() {
  const yahooSymbols = [...INDEXES.map(index => index.symbol), ...QUOTE_SYMBOLS];
  const [misResult, yahooSettled] = await Promise.all([
    fetchMisBatch(QUOTE_SYMBOLS).catch(() => ({ indexes: [], quotes: [] })),
    Promise.allSettled(yahooSymbols.map(fetchYahooQuote)),
  ]);
  const yahoo = yahooSettled
    .filter(result => result.status === 'fulfilled' && result.value)
    .map(result => result.value);
  const yahooMap = new Map(yahoo.map(record => [record.symbol, record]));
  const misIndexMap = new Map(misResult.indexes.map(record => [record.symbol, record]));
  const misQuoteMap = new Map(misResult.quotes.map(record => [record.symbol, record]));

  const indexes = INDEXES.map(config => {
    const preferred = misIndexMap.get(config.symbol) || yahooMap.get(config.symbol);
    return preferred ? withIndexConfig(preferred) : null;
  }).filter(Boolean);
  const quotes = QUOTE_SYMBOLS.map(symbol => (
    misQuoteMap.get(symbol) || yahooMap.get(symbol) || null
  )).filter(Boolean);

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    indexes,
    quotes,
    valid: {
      indexes: indexes.length,
      quotes: quotes.length,
      totalIndexes: INDEXES.length,
      totalQuotes: QUOTE_SYMBOLS.length,
    },
    source: 'warroom-market-worker',
  };
}

function acceptableSnapshot(snapshot) {
  return (snapshot?.valid?.indexes || 0) + (snapshot?.valid?.quotes || 0) > 0;
}

function newestFreshRecord(current, cached, region, nowMs, preferRecentTrade = false) {
  const candidates = [current, cached]
    .filter(record => validRecord(record, region || record?.region, nowMs));
  // MIS is the official source for Taiwan records. Yahoo can timestamp the
  // same closing level a few seconds later while carrying a wrong prevClose.
  const official = region === 'TW'
    ? candidates.filter(record => record.source === 'TWSE MIS')
    : [];
  const preferredSource = official.length ? official : candidates;
  const recentTrades = preferRecentTrade && official.length
    ? official.filter(record => record.priceType === 'trade'
      && (!marketOpen('TW', nowMs) || nowMs - Number(record.asOf) <= MIS_RECENT_TRADE_MAX_AGE_MS))
    : [];
  return (recentTrades.length ? recentTrades : preferredSource).reduce((newest, record) => {
    if (!newest) return record;
    const newestTime = typeof newest.asOf === 'string' ? Date.parse(newest.asOf) : Number(newest.asOf);
    const recordTime = typeof record.asOf === 'string' ? Date.parse(record.asOf) : Number(record.asOf);
    return recordTime > newestTime ? record : newest;
  }, null);
}

export function mergeSnapshotWithCache(snapshot, cached, nowMs = Date.now()) {
  cached ||= {};
  const currentIndexes = new Map((snapshot?.indexes || []).map(record => [record.symbol, record]));
  const cachedIndexes = new Map((cached?.indexes || []).map(record => [record.symbol, record]));
  const currentQuotes = new Map((snapshot?.quotes || []).map(record => [record.symbol, record]));
  const cachedQuotes = new Map((cached?.quotes || []).map(record => [record.symbol, record]));

  const indexes = INDEXES.map(config => newestFreshRecord(
    currentIndexes.get(config.symbol),
    cachedIndexes.get(config.symbol),
    config.region,
    nowMs,
  )).filter(Boolean);
  const quotes = QUOTE_SYMBOLS.map(symbol => newestFreshRecord(
    currentQuotes.get(symbol),
    cachedQuotes.get(symbol),
    yahooRegion(symbol),
    nowMs,
    symbol.endsWith('.TW'),
  )).filter(Boolean);

  return {
    ...snapshot,
    indexes,
    quotes,
    valid: {
      indexes: indexes.length,
      quotes: quotes.length,
      totalIndexes: INDEXES.length,
      totalQuotes: QUOTE_SYMBOLS.length,
    },
  };
}

async function readCached(env) {
  if (!env?.MARKET_CACHE) return null;
  return env.MARKET_CACHE.get(SNAPSHOT_KEY, { type: 'json' });
}

async function safeCachePut(env, key, value, options) {
  if (!env?.MARKET_CACHE) return false;
  try {
    await env.MARKET_CACHE.put(key, value, options);
    return true;
  } catch (error) {
    console.warn(`Cache write skipped for ${key}`, error);
    return false;
  }
}

async function refreshAndStore(env) {
  const [snapshot, cached] = await Promise.all([
    buildSnapshot(),
    readCached(env).catch(() => null),
  ]);
  const merged = mergeSnapshotWithCache(snapshot, cached);
  if (acceptableSnapshot(merged) && env?.MARKET_CACHE) {
    await safeCachePut(env, SNAPSHOT_KEY, JSON.stringify(merged));
  }
  return merged;
}

const calendarRefreshes=new WeakMap();
async function loadOfficialCalendar(env, refresh = false, ctx = null) {
  if (!env?.MARKET_CACHE) return;
  let state = await env.MARKET_CACHE.get(CALENDAR_KEY, { type: 'json' }).catch(() => null);
  if (state?.schemaVersion !== 1 || !Array.isArray(state.closures)) state = null;
  // The scheduled job does the external checks. Requests normally only read KV.
  const failed=state && ['annual','notices','futures'].some(name=>!state.checks?.[name]?.ok);
  const nextYear=new Date(Date.now()+8*3600000).getUTCFullYear()+1;
  const needsPreload=ctx?.waitUntil&&state&&(!state.annuals||state.preload?.year!==nextYear);
  if (refresh || needsPreload || !state || Date.now() - state.attemptedAt > (failed?60000:10*60000)) {
    let work=calendarRefreshes.get(env);
    if(!work) {
      work=refreshOfficialCalendar(state).then(async updated=>{
        await safeCachePut(env,CALENDAR_KEY,JSON.stringify(updated));
        MarketCalendar.applyOfficial(updated);
        return updated;
      }).finally(()=>calendarRefreshes.delete(env));
      calendarRefreshes.set(env,work);
    }
    if(state&&ctx?.waitUntil) ctx.waitUntil(work.catch(error=>console.warn('Background calendar refresh failed',error)));
    else state=await work;
  }
  MarketCalendar.applyOfficial(state);
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  const allowed = origin === 'https://c0h3i3n.github.io'
    || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
    ? origin
    : '*';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
}

function jsonResponse(data, status, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(request) },
  });
}

async function handleHistoryRequest(request, env, url, { verifiedOnly = false } = {}) {
  const symbol = String(url.searchParams.get('symbol') || '').toUpperCase();
  const range = String(url.searchParams.get('range') || '');
  const interval = String(url.searchParams.get('interval') || '');
  if (!validMarketSymbol(symbol)
    || !ALLOWED_HISTORY_QUERIES.has(`${range}:${interval}`)) {
    return jsonResponse({ error: 'Unsupported history query' }, 400, request);
  }

  const key = `market:history:v3:${symbol}:${range}:${interval}`;
  const stored = env?.MARKET_CACHE
    ? await env.MARKET_CACHE.get(key, { type: 'json' }).catch(() => null)
    : null;
  const needsOfficialVolume=interval==='1d'&&HISTORY_HEALTH_SYMBOLS.includes(symbol);
  const cached=needsOfficialVolume ? checkCachedVolume(stored) : stored;
  const cachedAt = Date.parse(cached?.generatedAt || '');
  const cacheAgeMs = Number.isFinite(cachedAt) ? Math.max(0, Date.now() - cachedAt) : Infinity;
  const needsVolumeRefresh=needsOfficialVolume && cached?.volumeStatus==='unavailable';
  if (verifiedOnly && ['ok','provisional'].includes(historyHealth(cached, symbol).status)) {
    return jsonResponse({ ...cached, delivery: 'kv' }, 200, request);
  }
  if (!verifiedOnly && cached && (interval !== '1d' || Number(cached.sourceAsOf) > 0)
    && (!needsOfficialVolume || cached.volumeSource===OFFICIAL_VOLUME_SOURCE)
    && !(needsVolumeRefresh && stored.volumeStatus!=='unavailable')
    && cacheAgeMs <= (historyNeedsRepair(cached,symbol,interval) || needsVolumeRefresh ? 60000 : historyCacheMaxAge(symbol, range, interval))
    && !dailyHistoryNeedsCloseRefresh(symbol, interval, cachedAt)) {
    return jsonResponse({ ...cached, delivery: 'kv' }, 200, request);
  }

  try {
    let fresh = await fetchYahooHistory(symbol, range, interval);
    if (interval === '1d') {
      try { fresh = await repairTwseHistory(fresh,env); }
      catch (error) {
        fresh.repairWarning = String(error.message);
        if (needsOfficialVolume) fresh=applyOfficialVolumes(fresh,[]);
      }
    }
    const usable = needsOfficialVolume && ['ok','provisional'].includes(historyHealth(fresh, symbol).status);
    if (needsOfficialVolume && !usable && ['ok','provisional'].includes(historyHealth(cached, symbol).status)) {
      return jsonResponse({ ...cached, delivery: 'kv' }, 200, request);
    }
    if (env?.MARKET_CACHE && (!verifiedOnly || usable)) {
      await safeCachePut(env, key, JSON.stringify(fresh), { expirationTtl: 86400 });
    }
    return jsonResponse({ ...fresh, delivery: 'live' }, 200, request);
  } catch (error) {
    console.error('History refresh failed', error);
    if (cached && cacheAgeMs <= HISTORY_FALLBACK_MAX_AGE_MS) {
      return jsonResponse({ ...cached, delivery: 'stale-kv', warning: 'Refresh failed' }, 200, request);
    }
    return jsonResponse({ error: 'History data unavailable' }, 503, request);
  }
}

async function handleQuoteRequest(request, url) {
  const symbol = String(url.searchParams.get('symbol') || '').toUpperCase();
  if (!validMarketSymbol(symbol) || symbol.startsWith('^')) {
    return jsonResponse({ error: 'Unsupported quote symbol' }, 400, request);
  }
  try {
    let quote = null;
    if (/\.TW$/i.test(symbol)) {
      const mis = await fetchMisBatch([symbol]).catch(() => ({ quotes: [] }));
      quote = mis.quotes.find(item => item.symbol === symbol) || null;
    }
    quote ||= await fetchYahooQuote(symbol);
    if (!quote) throw new Error('No fresh quote');
    return jsonResponse({ schemaVersion: 1, generatedAt: new Date().toISOString(), quote }, 200, request);
  } catch (error) {
    console.error('Quote fetch failed', error);
    return jsonResponse({ error: 'Quote data unavailable' }, 503, request);
  }
}

async function handleNightMarketRequest(request, env) {
  const cached = env?.MARKET_CACHE
    ? await env.MARKET_CACHE.get(NIGHT_MARKET_KEY, { type: 'json' }).catch(() => null)
    : null;
  try {
    const fresh = await fetchTaifexNightMarket();
    if (fresh.stale) throw new Error('TAIFEX night quote is stale or belongs to an earlier session');
    const cachedAsOf = Number(cached?.asOf);
    if (Number.isFinite(cachedAsOf) && cachedAsOf > fresh.asOf) {
      throw new Error('TAIFEX response is older than the saved quote');
    }
    if (!fresh.stale && env?.MARKET_CACHE
      && (!Number.isFinite(cachedAsOf) || fresh.asOf - cachedAsOf >= NIGHT_CACHE_WRITE_INTERVAL_MS
        || (fresh.status === 'closed' && fresh.asOf > cachedAsOf))) {
      await safeCachePut(env, NIGHT_MARKET_KEY, JSON.stringify(fresh), { expirationTtl: 45*86400 });
    }
    return jsonResponse({ ...fresh, delivery: 'live' }, 200, request);
  } catch (error) {
    console.error('Night market refresh failed', error);
    if (cached) {
      const asOf = Number(cached.asOf);
      const freshness=nightQuoteFreshness(asOf);
      return jsonResponse({
        ...cached,
        ...freshness,
        delivery: freshness.stale ? 'stale-kv' : 'kv',
        warning: 'Live refresh failed',
      }, 200, request);
    }
    return jsonResponse({ error: 'Night market data unavailable' }, 503, request);
  }
}

async function handleMarketRequest(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== 'GET') return jsonResponse({ error: 'Method not allowed' }, 405, request);

  const url = new URL(request.url);
  if (url.pathname === '/api/news') {
    const snapshot = await getNewsSnapshot(env);
    return jsonResponse(snapshot, snapshot.data.length ? 200 : 503, request);
  }
  if (url.pathname === '/api/night-market') {
    return handleNightMarketRequest(request, env);
  }
  if (url.pathname === '/api/quote') {
    return handleQuoteRequest(request, url);
  }
  if (url.pathname === '/api/index-series') {
    const index = INDEXES.find(x => x.region === 'TW' && x.symbol === url.searchParams.get('symbol'));
    if (!index) return jsonResponse({error:'Unsupported index'},400,request);
    const key = 'index-series:v1:' + index.symbol;
    const cached = await env.MARKET_CACHE.get(key,{type:'json'}).catch(() => null);
    const usable = payload => payload?.data?.length >= 2
      && isFreshTimestamp(payload.data.at(-1).time,'TW');
    if (usable(cached) && Date.now()-Date.parse(cached.generatedAt)<300000)
      return jsonResponse(cached,200,request);
    try {
      const [ex,ch] = index.misKey.split('_');
      const payload = await fetchJson('https://mis.twse.com.tw/stock/api/getChartOhlcStatis.jsp?ex='
        + ex + '&ch=' + ch + '&fqy=1&delay=0');
      const data = (payload.ohlcArray || []).map(r => ({time:Number(r.t) < 1e12 ? Number(r.t)*1000 : Number(r.t),close:Number(r.c)}))
        .filter(r => r.time>0 && Number.isFinite(r.close) && r.close>0).sort((a,b)=>a.time-b.time);
      const result = {data,source:ex === 'otc' ? 'TPEx MIS' : 'TWSE MIS',generatedAt:new Date().toISOString()};
      if (!usable(result)) throw new Error('Invalid index series');
      await safeCachePut(env,key,JSON.stringify(result),{expirationTtl:604800});
      return jsonResponse(result,200,request);
    } catch {
      return usable(cached) ? jsonResponse(cached,200,request)
        : jsonResponse({error:'Index series unavailable'},503,request);
    }
  }
  if (url.pathname === '/api/history') {
    return handleHistoryRequest(request, env, url);
  }
  if (!['/api/market', '/health'].includes(url.pathname)) {
    return jsonResponse({ error: 'Not found' }, 404, request);
  }

  const rawCached = await readCached(env).catch(() => null);
  const cached = rawCached ? mergeSnapshotWithCache(rawCached, {}) : null;
  const cachedAt = Date.parse(cached?.generatedAt || '');
  const cacheAgeMs = Number.isFinite(cachedAt) ? Math.max(0, Date.now() - cachedAt) : null;
  if (url.pathname === '/health') {
    const quotesOk = Boolean(cached && cacheAgeMs <= SNAPSHOT_MAX_AGE_MS
      && cached.valid.indexes === INDEXES.length && cached.valid.quotes === QUOTE_SYMBOLS.length);
    const verification = MarketCalendar.verification();
    const calendarOk = verification.checked && verification.futuresChecked;
    // Diagnostic reads only: missing history is unknown, not a fabricated pass
    // or a reason to fan out new upstream requests on every health probe.
    const indicators = Object.fromEntries(await Promise.all(HISTORY_HEALTH_SYMBOLS.map(async symbol => {
      const history = await env?.MARKET_CACHE?.get(`market:history:v3:${symbol}:6mo:1d`, {type:'json'}).catch(() => null);
      return [symbol, historyHealth(history, symbol)];
    })));
    const health = summarizeHealth(quotesOk,calendarOk,indicators);
    return jsonResponse({
      ...health,
      scope:'報價、官方公告查核與 0050/2330 快取日線；unknown 代表未檢查，不等於故障，也不代表已驗證正常',
      components:{quotes:{status:quotesOk?'ok':'unavailable'},
        calendar:{status:calendarOk?'ok':'unverified', twChecked:verification.checked,
          futuresChecked:verification.futuresChecked}, indicators},
      cacheAgeMs,
      generatedAt: cached?.generatedAt || null,
      valid: cached?.valid || null,
    }, health.available ? 200 : 503, request);
  }

  if (cached && acceptableSnapshot(cached) && cacheAgeMs <= SNAPSHOT_MAX_AGE_MS) {
    const missingTw = INDEXES.some(index => index.region === 'TW' && !cached.indexes.some(item => item.symbol === index.symbol))
      || QUOTE_SYMBOLS.some(symbol => symbol.endsWith('.TW') && !cached.quotes.some(item => item.symbol === symbol));
    if (missingTw || (marketOpen('TW', Date.now()) && cacheAgeMs > TW_QUOTE_REFRESH_AGE_MS)) {
      try {
        const mis = await fetchMisBatch(QUOTE_SYMBOLS);
        if (mis.indexes.length || mis.quotes.length) {
          const updated = mergeSnapshotWithCache({
            ...cached, indexes: mis.indexes, quotes: mis.quotes,
          }, cached);
          return jsonResponse({ ...updated, delivery: 'kv+live-mis' }, 200, request);
        }
      } catch (error) {
        console.warn('MIS quote refresh failed, using fresh snapshot:', error);
      }
    }
    return jsonResponse({ ...cached, delivery: 'kv' }, 200, request);
  }

  try {
    const fresh = await refreshAndStore(env);
    if (acceptableSnapshot(fresh) || !cached) {
      return jsonResponse({ ...fresh, delivery: 'live' }, acceptableSnapshot(fresh) ? 200 : 206, request);
    }
  } catch (error) {
    console.error('Market refresh failed', error);
  }

  if (cached && acceptableSnapshot(cached)) {
    return jsonResponse({ ...cached, delivery: 'stale-kv', warning: 'Refresh failed' }, 200, request);
  }
  return jsonResponse({ error: 'Market data unavailable' }, 503, request);
}

export function summarizeHealth(quotesOk,calendarOk,indicators) {
  const states = Object.values(indicators);
  const unknown = states.filter(item => item.status === 'unknown').length;
  const failures = states.filter(item => !['ok','unknown','provisional'].includes(item.status)).length;
  const pending = states.some(item => item.status === 'provisional');
  const available = quotesOk && calendarOk && !failures;
  return {ok:available && !unknown && !pending,available,
    status:!quotesOk?'unhealthy':!calendarOk||failures?'degraded':unknown?'unverified':pending?'provisional':'ok',
    coverage:{checked:states.length-unknown,total:states.length,unknown,failed:failures}};
}

export function historyHealth(history, symbol, now = Date.now()) {
  if (!history) return {status:'unknown', reason:'尚無快取日線，未驗證'};
  if (history.schemaVersion !== 1 || history.symbol !== symbol || history.interval !== '1d'
    || !Array.isArray(history.data)) return {status:'unavailable', reason:'日線格式無效'};
  history = checkCachedVolume(history,now);
  const expectedSession = completedTwSession(now);
  const rows = HistoryValidation.normalize(history.data, symbol, '1d', now)
    .filter(row => new Date(row.time + 8 * 3600000).toISOString().slice(0,10) <= expectedSession);
  const generatedAt = Date.parse(history.generatedAt || '');
  const valid = rows.length >= 60 && Number.isFinite(generatedAt) && generatedAt <= now
    && now - generatedAt <= HISTORY_FALLBACK_MAX_AGE_MS
    && !historyNeedsRepair({...history, data:rows}, symbol, '1d', now)
    && !dailyHistoryNeedsCloseRefresh(symbol, '1d', generatedAt, now);
  const volumeOk = history.volumeSource === OFFICIAL_VOLUME_SOURCE && history.volumeStatus === 'verified'
    && rows.length >= 21 && rows.slice(-21).every(row => Number.isFinite(row.volume) && row.volume >= 0);
  const pending=history.volumeSource===OFFICIAL_VOLUME_SOURCE && history.volumeStatus==='provisional'
    && history.volumeSession===expectedSession && rows.length>=21
    && rows.slice(-21,-1).every(row=>Number.isFinite(row.volume) && row.volume>=0);
  const volume=volumeOk?'verified':pending?'provisional':'unavailable';
  return {status:!valid?'degraded':volumeOk?'ok':pending?'provisional':'degraded', expectedSession,
    asOf:rows.at(-1)?.time || null, generatedAt:history.generatedAt || null,
    priceHistory:valid?'ok':'incomplete-or-stale', volume};
}

export async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === '/api/audit' && request.method === 'GET') {
    const report=await env?.MARKET_CACHE?.get('market:audit:v1',{type:'json'}).catch(()=>null);
    return jsonResponse(report || {error:'Audit unavailable'},report?200:503,request);
  }
  if (path === '/api/us-sessions' && request.method === 'GET') {
    const symbol=String(url.searchParams.get('symbol')||'').toUpperCase();
    if (!UsMarketSessions.validSymbol(symbol)) return jsonResponse({error:'Unsupported US symbol'},400,request);
    try { return jsonResponse(await getUsSessions(symbol,env,Date.now(),{persist:url.searchParams.get('persist')!=='0'}),200,request); }
    catch { return jsonResponse({error:'US session data unavailable'},503,request); }
  }
  if (request.method === 'GET' && path !== '/api/news' && (path.startsWith('/api/') || path === '/health')) {
    await loadOfficialCalendar(env,false,ctx).catch(error => console.warn('Official calendar check failed', error));
  }
  if (path === '/api/overview' && request.method === 'GET') {
    return jsonResponse(await overviewSnapshot(fetchYahooQuote),200,request);
  }
  if (path === '/api/market-calendar' && request.method === 'GET') {
    return jsonResponse({ calendar: MarketCalendar.officialState(), verification: MarketCalendar.verification() }, 200, request);
  }
  const response = await handleMarketRequest(request, env);
  if (request.method === 'GET' && ['/api/market', '/api/night-market', '/health'].includes(path)) {
    const payload = await response.json();
    if (path === '/api/night-market' && payload.status === 'open'
      && !MarketCalendar.verification().futuresChecked) payload.calendarUnverified = true;
    return jsonResponse({ ...payload, calendar: MarketCalendar.officialState() }, response.status, request);
  }
  return response;
}

export function warmIndicatorHistory(env, scheduledTime = Date.now()) {
  if (!env?.MARKET_CACHE) return;
  // Refresh one instrument per existing five-minute tick. Verified history is reused.
  const slot = Math.floor(scheduledTime / 300000) % HISTORY_HEALTH_SYMBOLS.length;
  const symbol = HISTORY_HEALTH_SYMBOLS[slot];
  const url = new URL(`https://worker.internal/api/history?symbol=${symbol}&range=6mo&interval=1d`);
  return handleHistoryRequest(new Request(url), env, url, { verifiedOnly: true });
}

export default {
  fetch: handleRequest,
  async scheduled(controller, env, ctx) {
    const calendar = loadOfficialCalendar(env, true);
    ctx.waitUntil(Promise.allSettled([
      calendar.then(() => refreshAndStore(env)),
      calendar.then(() => warmIndicatorHistory(env, controller.scheduledTime)),
      getNewsSnapshot(env, true),
    ])
      .catch(error => console.error('Scheduled refresh failed', error)));
  },
};
