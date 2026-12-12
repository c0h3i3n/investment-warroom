// ═══════════════════════════════════════
// J.A.R.V.I.S · NEWS INTELLIGENCE FEED
// Original RSS is read by the Worker; dated snapshots provide an outage fallback.
// ═══════════════════════════════════════

const NewsService = (() => {

  const MAX_NEWS_AGE = 72 * 3600000;

  function parsePublishedAt(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const raw = value.trim();
    // rss2json's timezone-less timestamps are UTC, not the visitor's timezone.
    const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
      ? raw.replace(' ','T') + 'Z' : raw;
    const ms = Date.parse(normalized);
    return Number.isFinite(ms) ? ms : null;
  }

  function truncate(str, len) {
    return str.length > len ? str.slice(0, len) + '…' : str;
  }

  function decodeHeadline(value) {
    const named = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' ' };
    let result = String(value || '');
    for (let pass = 0; pass < 2; pass += 1) {
      const decoded = result.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity) => {
        const lower = entity.toLowerCase();
        if (lower in named) return named[lower];
        const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
        return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
      });
      if (decoded === result) break;
      result = decoded;
    }
    return result;
  }

  function prepareNews(items, watchlist = []) {
    const aliases = {
      '2330.TW':['台積電','TSMC'], 'TSM':['台積電','TSMC'], '0050.TW':['0050','台灣50'],
      NVDA:['輝達','NVIDIA'], TSLA:['特斯拉','TESLA'], SPCX:['SPACEX','太空探索'],
      MSFT:['微軟','MICROSOFT'], GOOGL:['谷歌','GOOGLE','ALPHABET'],
      AMZN:['亞馬遜','AMAZON'], AAPL:['蘋果','APPLE'], AMD:['超微','AMD'],
      AVGO:['博通','BROADCOM'], META:['META','臉書','FACEBOOK'], MU:['美光','MICRON'],
      ANET:['ARISTA'], VRT:['VERTIV','維諦'], ASML:['ASML','艾司摩爾'],
      ORCL:['甲骨文','ORACLE'], PLTR:['PALANTIR','帕蘭提爾'],
    };
    const matches = (title, term) => {
      if (/^[A-Z0-9.]+$/i.test(term)) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`, 'i').test(title);
      }
      return term.length >= 2 && title.includes(term);
    };
    const classify = title => {
      if (/加密|虛擬貨幣|比特幣|以太|區塊鏈|\b(BTC|ETH|FET|AXS|GLMR|SAND|SuperVerse|LayerZero)\b/i.test(title)) return 'CRYPTO';
      if (/台股|臺股|台積電|TSMC|0050|台灣50|鴻海|聯發科|聯電|櫃買|金管會/i.test(title)) return 'TW';
      if (/美股|華爾街|那斯達克|NASDAQ|S&P|道瓊|輝達|NVIDIA|特斯拉|TESLA|SPACEX|蘋果|APPLE/i.test(title)) return 'US';
      return 'INTL';
    };
    const sorted = (Array.isArray(items) ? items : []).filter(n => n && typeof n.headline === 'string')
      .map(n => {
        const headline = decodeHeadline(n.headline);
        const categories = Array.isArray(n.categories) ? n.categories.filter(c => typeof c === 'string').join(' ') : '';
        const sourceCategory = /加密|虛擬貨幣|區塊鏈|crypto/i.test(categories) ? 'CRYPTO'
          : /台股|臺股/.test(categories) ? 'TW' : /美股/.test(categories) ? 'US' : null;
        const knownCryptoBulletin = /盤中速報\s*[-－—]\s*(Mina|Pixels)\b/i.test(headline);
        const region = sourceCategory || (knownCryptoBulletin ? 'CRYPTO' : classify(headline));
        const related = watchlist.some(w => [w.symbol?.replace(/\.TW$/, ''), w.name, ...(aliases[w.symbol] || [])]
          .filter(Boolean).some(term => matches(headline, term)));
        const score = related ? 3 : /半導體|晶片|晶圓|央行|聯準會|利率|通膨|美債|台股|美股/i.test(headline) ? 2 : region === 'CRYPTO' ? 0 : 1;
        return { ...n, headline, region:region === 'INTL' && ['TW','US'].includes(n.feedRegion) ? n.feedRegion : region, related, score };
      }).sort((a,b) => Number(b.publishedAt || 0) - Number(a.publishedAt || 0));
    const seen = new Set();
    const ranked = sorted.filter(n => {
      const bulletin = n.headline.match(/盤中速報\s*[-－—]\s*(.+?)(?:大漲|大跌|上漲|下跌)/);
      const key = bulletin ? `bulletin:${bulletin[1].trim().toUpperCase()}` : n.headline.replace(/[\s\p{P}]/gu, '').toUpperCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a,b) => b.score - a.score || Number(b.publishedAt || 0) - Number(a.publishedAt || 0));
    // Keep self-selected matches first. Reserve one market slot for another
    // publisher when a busy feed would otherwise fill the entire shortlist.
    const shortlist = ranked.slice(0,10);
    const publisher = n => n.source==='中央通訊社' ? 'cna' : 'cnyes';
    if (ranked.length>10 && !shortlist.at(-1).related && shortlist.every(n=>publisher(n)===publisher(shortlist[0]))) {
      const alternative = ranked.find(n=>publisher(n)!==publisher(shortlist[0]) && n.score>0);
      if (alternative) shortlist[shortlist.length-1]=alternative;
    }
    return shortlist;
  }

  function currentItems(items) {
    return (Array.isArray(items) ? items : []).filter(item => {
      const time = Number(item?.publishedAt);
      return item && typeof item.headline === 'string' && Number.isFinite(time)
        && time > 0 && time <= Date.now() + 300000 && Date.now() - time <= MAX_NEWS_AGE;
    });
  }

  async function readSnapshot(url, timeout) {
    const response = await fetch(url, {cache:'no-store',signal:requestTimeoutSignal(timeout)});
    if (!response.ok) throw new Error(`News HTTP ${response.status}`);
    const payload = await response.json();
    const items = currentItems(payload.data);
    if (!items.length) throw new Error('No recent dated news');
    items.meta = {generatedAt:payload.generatedAt || payload.timestamp,
      delivery:payload.delivery || 'static', failedSources:payload.failedSources || []};
    return items;
  }

  // ── Get news (cached or fresh) ──
  let cachedNews = null;
  let lastFetch = 0;
  let requestEpoch = 0;

  async function getNews(forceRefresh = false) {
    if (!forceRefresh && cachedNews && (Date.now() - lastFetch) < CONFIG.REFRESH_NEWS) {
      const retained = currentItems(cachedNews);
      retained.meta = cachedNews.meta;
      if (retained.length) return retained;
    }
    const requestId = ++requestEpoch;
    let news = null;
    if (CONFIG.MARKET_API) {
      try {
        news = await readSnapshot(`${CONFIG.MARKET_API.replace(/\/$/, '')}/api/news?_wr=${Date.now()}`,7000);
      } catch (error) { console.warn('News backend:',error.message); }
    }
    if (!news) {
      try { news = await readSnapshot(`data/news.json?_wr=${Date.now()}`,3000); news.meta.delivery='static'; }
      catch { news = currentItems(cachedNews); news.meta={...cachedNews?.meta,delivery:'memory'}; }
    }
    if (requestId === requestEpoch) {
      cachedNews = news;
      lastFetch = Date.now();
    }
    return news;
  }

  return { getNews, prepareNews, parsePublishedAt, currentItems };
})();
