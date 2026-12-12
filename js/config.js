// ═══════════════════════════════════════
// J.A.R.V.I.S · WARROOM CONFIGURATION v3.1
// ═══════════════════════════════════════

const CONFIG = {
  // Cloudflare Worker market aggregator.
  MARKET_API: 'https://investment-warroom-market.investment-warroom.workers.dev',

  // ── CORS Proxies (tried in order) ──
  CORS_PROXIES: [
    'https://api.allorigins.win/get?url=',
    'https://corsproxy.io/?',
    'https://cors-anywhere.herokuapp.com/',
  ],

  // ── Yahoo Finance API Endpoints ──
  YAHOO_CHART: 'https://query1.finance.yahoo.com/v8/finance/chart/',
  YAHOO_QUOTE: 'https://query1.finance.yahoo.com/v7/finance/quote?symbols=',

  // ── TWSE MIS API (real-time Taiwan stocks) ──
  MIS_BASE: 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp',

  // ── RSS Feeds ──
  RSS_FEEDS: [
    { name: '鉅亨',   url: 'https://news.cnyes.com/rss/v1/news/category/headline', region: 'TW' },
    { name: '台股',   url: 'https://news.cnyes.com/rss/v1/news/category/tw_stock', region: 'TW' },
    { name: '美股',   url: 'https://news.cnyes.com/rss/v1/news/category/wd_stock', region: 'US' },
  ],

  // ── Market Hours (Taipei time, minutes from midnight) ──
  TW_OPEN:  540,
  TW_CLOSE: 810,
  US_PRE:   960,
  US_OPEN:  1290,
  US_CLOSE: 1440,

  // ── Major Indexes ──
  INDEXES: [
    { id: 'tai', symbol: '^TWII',   misKey: 'tse_t00.tw', name: '加權指數 TAIEX',    region: 'TW', currency: 'NT$', unit: 'PTS' },
    { id: 'otc', symbol: '^TWOII',  misKey: 'otc_o00.tw', name: 'OTC 櫃買指數',      region: 'TW', currency: 'NT$', unit: 'PTS' },
    { id: 'spx', symbol: '^GSPC',   misKey: null,         name: 'S&P 500',           region: 'US', currency: '$',   unit: 'PTS' },
    { id: 'ndx', symbol: '^IXIC',   misKey: null,         name: 'NASDAQ',            region: 'US', currency: '$',   unit: 'PTS' },
    { id: 'sox', symbol: '^SOX',    misKey: null,         name: '費城半導體 SOX',    region: 'US', currency: '$',   unit: 'PTS' },
  ],

  // ── Default Watchlist ──
  DEFAULT_WATCHLIST: [
    { symbol: '0050.TW',   name: '元大台灣50',          region: 'TW' },
    { symbol: '2330.TW',   name: '台積電',              region: 'TW' },
    { symbol: '00679B.TW', name: '元大美債20年',        region: 'TW' },
    { symbol: '00878.TW',  name: '國泰永續高股息',      region: 'TW' },
    { symbol: '00929.TW',  name: '復華台灣科技優息',    region: 'TW' },
    { symbol: '00933B.TW', name: '國泰10Y+金融債',      region: 'TW' },
    { symbol: '00937B.TW', name: '群益ESG投等債20+',    region: 'TW' },
    { symbol: '009800.TW', name: '中信NASDAQ',          region: 'TW' },
    { symbol: 'SPCX',      name: 'SpaceX',              region: 'US' },
    { symbol: 'NVDA',      name: '輝達',                region: 'US' },
    { symbol: 'TSM',       name: '台積電 ADR',          region: 'US' },
    { symbol: 'TSLA',      name: '特斯拉',              region: 'US' },
    { symbol: 'MSFT',      name: 'Microsoft 微軟',      region: 'US' },
    { symbol: 'GOOGL',     name: 'Google（Alphabet A）', region: 'US' },
    { symbol: 'AMZN',      name: 'Amazon 亞馬遜',       region: 'US' },
    { symbol: 'AAPL',      name: 'Apple 蘋果',          region: 'US' },
    { symbol: 'AMD',       name: 'AMD 超微',            region: 'US' },
    { symbol: 'AVGO', name: 'Broadcom 博通', region: 'US' },
    { symbol: 'META', name: 'Meta Platforms', region: 'US' },
    { symbol: 'MU', name: 'Micron 美光', region: 'US' },
    { symbol: 'ANET', name: 'Arista Networks', region: 'US' },
    { symbol: 'VRT', name: 'Vertiv', region: 'US' },
    { symbol: 'ASML', name: 'ASML 艾司摩爾', region: 'US' },
    { symbol: 'ORCL', name: 'Oracle 甲骨文', region: 'US' },
    { symbol: 'PLTR', name: 'Palantir', region: 'US' },
  ],

  // ── Default Portfolio Holdings ──
  DEFAULT_HOLDINGS: [
    { symbol: '0050.TW',   name: '元大台灣50',          shares: 0, cost: 0, region: 'TW' },
    { symbol: '2330.TW',   name: '台積電',              shares: 0, cost: 0, region: 'TW' },
    { symbol: '00679B.TW', name: '元大美債20年',        shares: 0, cost: 0, region: 'TW' },
    { symbol: '00878.TW',  name: '國泰永續高股息',      shares: 0, cost: 0, region: 'TW' },
    { symbol: '00929.TW',  name: '復華台灣科技優息',    shares: 0, cost: 0, region: 'TW' },
    { symbol: '00933B.TW', name: '國泰10Y+金融債',      shares: 0, cost: 0, region: 'TW' },
    { symbol: '00937B.TW', name: '群益ESG投等債20+',    shares: 0, cost: 0, region: 'TW' },
    { symbol: '009800.TW', name: '中信NASDAQ',          shares: 0, cost: 0, region: 'TW' },
  ],

  // ── Refresh intervals (ms) ──
  REFRESH_QUOTES:      60000,
  REFRESH_INDEXES:     60000,
  REFRESH_NEWS:       300000,
  REFRESH_INDICATORS: 300000,
};

// The scheduled audit reads the same default scope as the dashboard.
globalThis.WarroomConfig = CONFIG;

// Safari versions without AbortSignal.timeout still need bounded requests.
function requestTimeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  if (typeof AbortController === 'undefined') return undefined;
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs);
  return controller.signal;
}
