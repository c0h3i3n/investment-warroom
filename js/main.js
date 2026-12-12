// ═══════════════════════════════════════
// J.A.R.V.I.S · MAIN APPLICATION v3.9
// Orchestrates all modules
// ═══════════════════════════════════════

const App = (() => {

  // ── State ──
  let watchlistQuotes = [];
  window._watchlistQuotes = watchlistQuotes;
  let indexData = [];
  let nightMarketData = null;
  let usingFallback = false;
  let refreshInFlight = false;
  let refreshGeneration = 0;
  let pendingForceRefresh = false;
  let newsGeneration = 0;
  let indicatorInFlight = null;
  let indicatorGeneration = 0;
  let indicatorAutoAttempted = false;
  let indicatorLastAttempt = 0;
  const DEFAULT_INDICATOR_SYMBOL = '0050.TW';
  const FEATURED_SYMBOLS = ['0050.TW', '2330.TW'];
  let activeIndicatorSymbol = DEFAULT_INDICATOR_SYMBOL;

  // ═══════════════════════════════════════
  // CLOCK & STATUS
  // ═══════════════════════════════════════
  function updateClock() {
    const now = new Date();
    document.getElementById('clock').textContent = new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    }).format(now);
    document.getElementById('dateStr').textContent = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Taipei',
      year: 'numeric', month: 'short', day: '2-digit',
    }).format(now).toUpperCase();
    document.getElementById('fdate').textContent = now.toISOString().slice(0, 10);
  }

  function updateMarketStatus() {
    const now = new Date();
    const zoned = timeZone => Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, year:'numeric', month:'2-digit', day:'2-digit', weekday:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
    }).formatToParts(now).map(part => [part.type, part.value]));
    const twTime = zoned('Asia/Taipei');
    const usTime = zoned('America/New_York');
    const dayNumber = parts => Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    const isWeekday = parts => MarketCalendar.tradingDay(parts === twTime ? 'TW' : 'US', dayNumber(parts));
    const twMinutes = Number(twTime.hour) * 60 + Number(twTime.minute);
    const usMinutes = Number(usTime.hour) * 60 + Number(usTime.minute);

    const twOrb = document.getElementById('twOrb');
    const twLabel = document.getElementById('twLabel');
    const usOrb = document.getElementById('usOrb');
    const usLabel = document.getElementById('usLabel');
    const verification = MarketCalendar.verification(now.getTime());
    const calendarNote = document.getElementById('calendar-verification');
    if (calendarNote) {
      const time = verification.checkedAt ? new Intl.DateTimeFormat('zh-TW', {
        timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
      }).format(new Date(verification.checkedAt)) : '尚未完成';
      const description = verification.status === 'closed-announcement' ? `台股臨時休市：${verification.reason}`
        : verification.status === 'closed-calendar' ? '台股依日曆休市'
        : verification.status === 'scheduled' ? '台股依年度日曆預定交易；截至查核未發現明確休市公告'
        : '台股開休市官方查核尚未確認；交易時段僅供參考';
      calendarNote.textContent = `${description} · 年度日曆${verification.annualChecked ? '已確認' : '待確認'} · 公告查核 ${time}${verification.noticesChecked ? '' : '（本次查核未完成或已逾時）'}`;
      calendarNote.href = verification.source;
      calendarNote.dataset.state = verification.status;
      if (verification.futuresClosure) calendarNote.textContent += ' · 期交所已公告當日日盤及夜盤休市';
      else if (!verification.futuresChecked) calendarNote.textContent += ' · 期交所公告待確認';
    }
    const calendarAlert = document.getElementById('market-calendar-alert');
    if (calendarAlert) {
      const warnings = [];
      if (verification.status === 'closed-announcement') warnings.push(`台股臨時休市：${verification.reason}`);
      else if (verification.status === 'unverified') warnings.push('台股開休市待官方確認');
      else if (!verification.checked) warnings.push('台股官方查核待確認');
      if (verification.futuresClosure) warnings.push('期交所已公告日盤及夜盤休市');
      else if (!verification.futuresChecked) warnings.push('期交所公告待確認');
      const message = warnings.join(' · ');
      calendarAlert.hidden = !message;
      if (calendarAlert.textContent !== message) calendarAlert.textContent = message;
    }

    if (verification.status === 'unverified') {
      if (twOrb) twOrb.className = 'status-orb pre';
      if (twLabel) twLabel.textContent = 'TW CHECK';
    } else if (isWeekday(twTime) && twMinutes >= 540 && twMinutes < 810) {
      if (twOrb) twOrb.className = 'status-orb live';
      if (twLabel) twLabel.textContent = 'TW OPEN';
    } else {
      if (twOrb) twOrb.className = 'status-orb off';
      if (twLabel) twLabel.textContent = 'TW CLOSED';
    }

    const isPreMarket = isWeekday(usTime) && usMinutes >= 240 && usMinutes < 570;
    const isMarketOpen = isWeekday(usTime) && usMinutes >= 570
      && usMinutes < MarketCalendar.closeMinutes('US', dayNumber(usTime));
    const usClose = MarketCalendar.closeMinutes('US', dayNumber(usTime));
    const isPostMarket = isWeekday(usTime) && usMinutes >= usClose && usMinutes < (usClose < 960 ? 1020 : 1200);

    const twOpen = verification.checked && isWeekday(twTime) && twMinutes>=540 && twMinutes<810;
    const nightOpen = nightMarketData?.status==='open' && !nightMarketData.calendarUnverified
      && !nightMarketData.stale && verification.futuresChecked && Date.now()-nightMarketData.asOf<=300000;
    document.documentElement.dataset.session = twOpen ? 'tw' : isMarketOpen ? 'us' : nightOpen ? 'night' : 'rest';
    if (usOrb && usLabel) {
      if (isMarketOpen) {
        usOrb.className = 'status-orb live';
        usLabel.textContent = 'US OPEN';
      } else if (isPreMarket) {
        usOrb.className = 'status-orb pre';
        usLabel.textContent = 'US PRE-MKT';
      } else if (isPostMarket) {
        usOrb.className = 'status-orb pre';
        usLabel.textContent = 'US POST-MKT';
      } else {
        usOrb.className = 'status-orb off';
        usLabel.textContent = 'US CLOSED';
      }
    }
  }

  function sourceTimesByRegion(items) {
    const result = { TW: [], US: [] };
    items.forEach(item => {
      const region = item.region || (/\.TW$/i.test(item.symbol || '') ? 'TW' : 'US');
      const time = typeof item.asOf === 'string' ? Date.parse(item.asOf) : Number(item.asOf);
      if (Number.isFinite(time) && result[region]) result[region].push(time);
    });
    return {
      twAsOf: result.TW.length ? Math.min(...result.TW) : null,
      usAsOf: result.US.length ? Math.min(...result.US) : null,
      twCached: items.some(item => (item.region === 'TW' || /\.TW$/i.test(item.symbol || '')) && item.deliveryMode === 'cache'),
      usCached: items.some(item => item.region === 'US' && item.deliveryMode === 'cache'),
    };
  }

  function isFreshEnvelope(envelope, maxAgeMs = 60 * 60 * 1000) {
    const timestamp = Date.parse(envelope?.generatedAt || envelope?.timestamp || '');
    const age = Date.now() - timestamp;
    return Number.isFinite(timestamp) && age >= -5 * 60 * 1000 && age <= maxAgeMs;
  }

  // ═══════════════════════════════════════
  // DATA FETCHING
  // ═══════════════════════════════════════
  async function fetchAllData(forceRefresh = false) {
    if (refreshInFlight) {
      if (forceRefresh) {
        pendingForceRefresh = true;
        refreshGeneration += 1;
        newsGeneration += 1;
      }
      return false;
    }
    if (forceRefresh) {
      newsGeneration += 1;
    }
    refreshInFlight = true;
    // Sessions have their own timer. Only manual refresh should trigger both.
    if (forceRefresh) window.UsSessionsUI?.refresh();
    window.MarketOverview?.refresh();
    const generation = ++refreshGeneration;
    if (forceRefresh) DataService.clearCache();
    UI.setRefreshing(true, forceRefresh);
    UI.renderFeatured({loading:true});
    usingFallback = false;
    const watchlist = loadWatchlist();
    const wSymbols = watchlist.map(w => w.symbol);
    const allQuoteSymbols = [...new Set([...wSymbols, ...FEATURED_SYMBOLS])];
    const expectedQuotes = CONFIG.INDEXES.length + allQuoteSymbols.length;
    let indexFreshness = indexData.filter(x => DataService.isFreshRecord(x, x.region));
    let quoteFreshness = watchlistQuotes.filter(x => DataService.isFreshRecord(x));
    const currentFreshness = () => [...indexFreshness, ...quoteFreshness];
    const before = new Map(currentFreshness().map(item => [item.symbol,`${item.asOf}:${item.price}`]));
    let failedTasks = 0;
    if (forceRefresh) {
      const output = document.getElementById('refresh-result');
      if (output) output.textContent = '正在重新取得行情…';
    }
    const publishStatus = () => {
      if (generation !== refreshGeneration) return;
      window.MarketOverview?.render(watchlistQuotes,indexData);
      const freshness = currentFreshness();
      const sourceTimes = freshness
        .map(x => typeof x.asOf === 'string' ? Date.parse(x.asOf) : Number(x.asOf))
        .filter(Number.isFinite);
      const regionalTimes = sourceTimesByRegion(freshness);
      UI.setDataStatus({
        fresh: freshness.length,
        total: expectedQuotes,
        oldestAsOf: sourceTimes.length ? Math.min(...sourceTimes) : null,
        ...regionalTimes,
        mode: freshness.some(x => x.deliveryMode === 'cache') ? 'cache' : 'live',
        indicative: freshness.filter(x => x.priceType === 'indicative').length,
      });
    };
    const statusDeadline = setTimeout(() => {
      if (generation === refreshGeneration) publishStatus();
    }, 12000);

    try {
      try {
        let backend = await DataService.fetchMarketSnapshot().catch(error => {
          if (CONFIG.MARKET_API) console.warn('Market backend failed, using browser fallback:', error.message);
          return null;
        });
        updateMarketStatus();

        if (!backend || backend.indexes.length < CONFIG.INDEXES.length
          || allQuoteSymbols.some(symbol => !backend.quotes.some(q => q.symbol === symbol))) {
          const snapshot = await DataService.fetchStaticMarketSnapshot();
          const merge = (live, saved, previous) => {
            const result = new Map();
            // Prefer current backend responses; retain only source-valid older
            // records if the backend or a public proxy is temporarily offline.
            [...previous.map(item => ({ ...item, deliveryMode:'cache' })), ...saved, ...live].forEach(item => {
              if (!DataService.isFreshRecord(item, item.region)) return;
              const prior = result.get(item.symbol);
              const timestamp = value => typeof value === 'string' ? Date.parse(value) : Number(value);
              if (!prior || timestamp(item.asOf) >= timestamp(prior.asOf)) result.set(item.symbol, item);
            });
            return [...result.values()];
          };
          backend = {
            indexes:merge(backend?.indexes || [], snapshot.indexes, indexData),
            quotes:merge(backend?.quotes || [], snapshot.quotes, [...watchlistQuotes, ...(window._featuredQuotes || [])]),
          };
          DataService.rememberRecords([...backend.indexes, ...backend.quotes]);
        }

        // Indexes and quotes are independent. Run both paths together so a slow
        // proxy cannot block the rest of the dashboard from updating.
        const indexTask = (async () => {
          let indexes = backend?.indexes || [];
          if (indexes.length > 0 && generation === refreshGeneration) {
            indexData = CONFIG.INDEXES.map(config => (
              indexes.find(item => item.symbol === config.symbol) || { ...config, unavailable: true }
            ));
            UI.renderIndexCards(indexData);
            indexFreshness = indexes.filter(x => DataService.isFreshRecord(x, x.region));
            publishStatus();
          }

          if (indexes.length < CONFIG.INDEXES.length) {
            const fallbackIndexes = await DataService.fetchIndexes() || [];
            const fallbackMap = new Map(fallbackIndexes
              .filter(item => DataService.isFreshRecord(item, item.region))
              .map(item => [item.symbol, item]));
            indexes = CONFIG.INDEXES.map(config => (
              indexes.find(item => item.symbol === config.symbol)
              || fallbackMap.get(config.symbol)
              || { ...config, unavailable: true }
            ));
          } else {
            indexes = CONFIG.INDEXES.map(config => (
              indexes.find(item => item.symbol === config.symbol) || { ...config, unavailable: true }
            ));
          }
          if (generation !== refreshGeneration) return;
          indexData = indexes;
          UI.renderIndexCards(indexes);
          indexFreshness = indexes.filter(x => DataService.isFreshRecord(x, x.region));
          publishStatus();

          // Index charts are best-effort and never block quote freshness.
          DataService.fetchIndexSeries(CONFIG.INDEXES).then(series => {
            if (generation === refreshGeneration) UI.renderIndexSparklines(series);
          });
        })();

        const quoteTask = (async () => {
          let quotes = (backend?.quotes || []).filter(item => allQuoteSymbols.includes(item.symbol));
          const renderQuotes = currentQuotes => {
            if (generation !== refreshGeneration) return;
            quoteFreshness = currentQuotes.filter(q => allQuoteSymbols.includes(q.symbol) && DataService.isFreshRecord(q));
            const watchData = watchlist.map(w => {
              const q = currentQuotes.find(item => item.symbol === w.symbol);
              return {
                ...w,
                price: q?.price,
                change: q?.change,
                changePct: q?.changePct,
                currency: q?.currency,
                asOf: q?.asOf,
                source: q?.source,
                priceType: q?.priceType,
                deliveryMode: q?.deliveryMode,
                region: w.region || (w.symbol.endsWith('.TW') ? 'TW' : 'US'),
              };
            });
            watchlistQuotes = watchData;
            window._watchlistQuotes = watchData;
            if (window.UsSessionsUI?.syncSymbols()) window.UsSessionsUI.refresh();
            window._featuredQuotes = FEATURED_SYMBOLS.map(symbol => currentQuotes.find(item => item.symbol === symbol)).filter(Boolean);
            UI.renderWatchlist(watchData);
            UI.renderFeatured();
            UI.renderTicker(watchData);
            publishStatus();
            return watchData;
          };

          if (quotes.length > 0) renderQuotes(quotes);
          const received = new Set(quotes.map(item => item.symbol));
          const missingSymbols = allQuoteSymbols.filter(symbol => !received.has(symbol));
          if (missingSymbols.length > 0) {
            const fallbackQuotes = await DataService.fetchAllQuotes(missingSymbols) || [];
            const merged = new Map(quotes.map(item => [item.symbol, item]));
            fallbackQuotes.forEach(item => merged.set(item.symbol, item));
            quotes = [...merged.values()];
          }
          if (generation !== refreshGeneration) return;
          const watchData = renderQuotes(quotes) || watchlist.map(w => {
            const q = quotes.find(item => item.symbol === w.symbol);
            return {
              ...w,
              price: q?.price,
              change: q?.change,
              changePct: q?.changePct,
              currency: q?.currency,
              asOf: q?.asOf,
              source: q?.source,
              priceType: q?.priceType,
              deliveryMode: q?.deliveryMode,
              region: w.region || (w.symbol.endsWith('.TW') ? 'TW' : 'US'),
            };
          });

          if (quotes.length > 0) {
            DataService.fetchSparklines(wSymbols).then(sparkData => {
              if (generation === refreshGeneration) {
                UI.renderWatchlist(watchData, sparkData);
                UI.renderFeatured();
              }
            });
          }
        })();

        const nightTask = DataService.fetchNightMarket().then(data => {
          if (generation !== refreshGeneration) return;
          nightMarketData = data;
          if (!data || data.stale || data.warning) failedTasks++;
        }).catch(error => {
          failedTasks++;
          console.warn('Night market data failed:', error.message);
          if (generation === refreshGeneration) nightMarketData = null;
        });

        updateNews(forceRefresh, generation);
        const outcomes = await Promise.allSettled([indexTask, quoteTask, nightTask]);
        outcomes.filter(outcome => outcome.status === 'rejected').forEach(outcome => {
          failedTasks++;
          console.error('Market data task failed:', outcome.reason);
        });
        if (generation !== refreshGeneration) return false;
        UI.renderNightMarket(nightMarketData, indexData);
        updateMarketStatus();

        // Technical indicators refresh in the background every 15 minutes.
        // They never delay quotes or the data-status badge.
        const now = Date.now();
        const todayTW = new Date(now + 8 * 3600000).toISOString().slice(0,10);
        const cutoff = HistoryValidation.volumeCutoff(todayTW);
        const volumeDue = ['0050.TW','2330.TW'].includes(activeIndicatorSymbol)
          && indicatorLastAttempt < cutoff && now >= cutoff;
        if (!indicatorAutoAttempted || volumeDue || now - indicatorLastAttempt >= 15 * 60 * 1000) {
          indicatorAutoAttempted = true;
          queueMicrotask(() => updateIndicators(activeIndicatorSymbol, { automatic: true }));
        }
      } catch (e) {
        failedTasks++;
        console.error('Data fetch error:', e);
        UI.showToast('資料擷取異常，顯示備用數據', 'warn');
      }

      if (generation !== refreshGeneration) return false;
      publishStatus();
      if (forceRefresh) {
        const records = currentFreshness();
        UI.refreshResult({fresh:records.length,total:expectedQuotes,
          cached:records.some(item=>item.deliveryMode === 'cache'),failed:failedTasks > 0,
          changed:records.some(item=>before.get(item.symbol) !== `${item.asOf}:${item.price}`),
          closed:!DataService.isMarketOpen('TW') && !DataService.isMarketOpen('US')});
      }
      return currentFreshness().length > 0;
    } finally {
      clearTimeout(statusDeadline);
      if (generation === refreshGeneration) UI.renderFeatured();
      UI.setRefreshing(false);
      refreshInFlight = false;
      if (pendingForceRefresh) {
        pendingForceRefresh = false;
        queueMicrotask(() => fetchAllData(true));
      }
    }
  }


  // ═══════════════════════════════════════
  // STATIC FALLBACK — loads data/*.json if live APIs fail
  // ═══════════════════════════════════════
  async function loadStaticFallback(expectedGeneration = refreshGeneration) {
    try {
      const requestId = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const [snapshot, nResp] = await Promise.all([
        DataService.fetchStaticMarketSnapshot(),
        fetch(`data/news.json?_wr=${requestId}`, { cache:'no-store', signal: requestTimeoutSignal(3000) }).catch(() => null),
      ]);
      let rawNewsEnvelope = null;
      if (nResp?.ok) {
        try { rawNewsEnvelope = await nResp.json(); } catch(e) {}
      }
      const newsEnvelope = isFreshEnvelope(rawNewsEnvelope) ? rawNewsEnvelope : null;
      const rawIndexes = snapshot.indexes;
      const rawQuotes = snapshot.quotes;
      const indexes = CONFIG.INDEXES.map(cfg => {
        const item = rawIndexes.find(x => x.id === cfg.id);
        return item && DataService.isFreshRecord(item, cfg.region)
          ? { ...cfg, ...item, deliveryMode:'cache' }
          : { ...cfg, unavailable:true };
      });
      const quotes = rawQuotes
        .filter(q => DataService.isFreshRecord(q))
        .map(q => ({ ...q, deliveryMode:'cache' }));
      if (expectedGeneration !== refreshGeneration || refreshInFlight) return false;
      DataService.rememberRecords([
        ...indexes.filter(x => DataService.isFreshRecord(x, x.region)),
        ...quotes,
      ]);
      const news = Array.isArray(newsEnvelope?.data) ? newsEnvelope.data : null;
      if (news) news.meta={generatedAt:newsEnvelope.generatedAt || newsEnvelope.timestamp,delivery:'static'};
      
      if (indexes.length > 0) {
        indexData = indexes;
        UI.renderIndexCards(indexes);
      }
      {
        const watchlist = loadWatchlist();
        const watchData = watchlist.map(w => {
          const q = quotes.find(q => q.symbol === w.symbol);
          return { ...w, price: q?.price, change: q?.change, changePct: q?.changePct, asOf:q?.asOf, source:q?.source, priceType:q?.priceType, deliveryMode:q?.deliveryMode, currency: w.symbol.endsWith('.TW') ? 'TWD' : 'USD', region: w.region || (w.symbol.endsWith('.TW') ? 'TW' : 'US') };
        });
        watchlistQuotes = watchData;
        window._watchlistQuotes = watchData;
        window._featuredQuotes = FEATURED_SYMBOLS.map(symbol => quotes.find(item => item.symbol === symbol)).filter(Boolean);
        UI.renderWatchlist(watchData);
        UI.renderFeatured();
        UI.renderTicker(watchData);
        window.MarketOverview?.render(watchData,indexData);
      }
      if (expectedGeneration !== refreshGeneration || refreshInFlight) return false;
      UI.renderNews(news || []);
      
      const watchlist = loadWatchlist();
      const watchlistSymbols = new Set([...watchlist.map(w => w.symbol), ...FEATURED_SYMBOLS]);
      const freshItems = [
        ...indexes.filter(x => DataService.isFreshRecord(x, x.region)),
        ...quotes.filter(q => watchlistSymbols.has(q.symbol)),
      ];
      const sourceTimes = freshItems.map(x => typeof x.asOf === 'string' ? Date.parse(x.asOf) : Number(x.asOf)).filter(Number.isFinite);
      const regionalTimes = sourceTimesByRegion(freshItems);
      UI.setDataStatus({
        fresh: freshItems.length,
        total: CONFIG.INDEXES.length + watchlistSymbols.size,
        oldestAsOf: sourceTimes.length ? Math.min(...sourceTimes) : null,
        ...regionalTimes,
        mode: 'cache',
        twCached: true,
        usCached: true,
        indicative: freshItems.filter(x => x.priceType === 'indicative').length,
      });
      return freshItems.length > 0;
    } catch(e) { return false; }
  }

  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // INDICATORS
  // ═══════════════════════════════════════
  function updateIndicators(symbol = DEFAULT_INDICATOR_SYMBOL, { automatic = false } = {}) {
    activeIndicatorSymbol = symbol;
    UI.setWatchlistActiveSymbol(symbol);
    const generation = ++indicatorGeneration;
    indicatorLastAttempt = Date.now();
    UI.showIndicatorLoading(symbol, automatic);
    const task = (async () => {
      const result = await IndicatorsService.calculateFor(symbol);
      if (generation !== indicatorGeneration) return false;
      if (result && !result.error) {
        UI.renderIndicators(result);
        return true;
      }
      UI.showIndicatorPrompt(symbol, result?.error || '未知錯誤');
      return false;
    })().catch(error => {
      if (generation !== indicatorGeneration) return false;
      console.warn('Indicator load failed:', error);
      UI.showIndicatorPrompt(symbol, '歷史資料服務暫時無法連線');
      return false;
    }).finally(() => {
      if (indicatorInFlight === task) indicatorInFlight = null;
    });
    indicatorInFlight = task;
    return task;
  }

  // ═══════════════════════════════════════
  // NEWS
  // ═══════════════════════════════════════
  async function updateNews(forceRefresh = false, expectedRefreshGeneration = refreshGeneration) {
    const requestGeneration = ++newsGeneration;
    const news = await NewsService.getNews(forceRefresh);
    if (requestGeneration !== newsGeneration || expectedRefreshGeneration !== refreshGeneration) return false;
    UI.renderNews(news);
    return true;
  }

  // ═══════════════════════════════════════
  // WATCHLIST MANAGEMENT
  // ═══════════════════════════════════════
  const WATCHLIST_KEY = 'warroom_watchlist';
  const WATCHLIST_VERSION = 7;
  let removedWatchItem = null;
  let pendingWatchImport = null;

  function loadWatchlist() {
    try {
      const verKey = WATCHLIST_KEY + '_ver';
      const savedVer = parseInt(localStorage.getItem(verKey)) || 0;
      const raw = localStorage.getItem(WATCHLIST_KEY);
      
      if (raw) {
        const data = JSON.parse(raw);
        if (Array.isArray(data)) {
          let normalized = data.filter(item => item && typeof item.symbol === 'string').map(item => ({
            symbol: item.symbol.toUpperCase(),
            name: String(item.name || item.symbol.replace(/\.TW$/i, '')).slice(0, 30),
            region: item.region === 'TW' || item.symbol.toUpperCase().endsWith('.TW') ? 'TW' : 'US',
          }));
          normalized = WatchlistTools.addTechDefaults(normalized, CONFIG.DEFAULT_WATCHLIST, savedVer);
          if (savedVer !== WATCHLIST_VERSION) {
            saveWatchlist(normalized);
            localStorage.setItem(verKey, WATCHLIST_VERSION);
          }
          return normalized;
        }
      }
    } catch (e) { /* use defaults */ }
    // Fresh load from defaults
    const defaults = JSON.parse(JSON.stringify(CONFIG.DEFAULT_WATCHLIST));
    saveWatchlist(defaults);
    localStorage.setItem(WATCHLIST_KEY + '_ver', WATCHLIST_VERSION);
    return defaults;
  }

  function saveWatchlist(watchlist) {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(watchlist));
    localStorage.setItem(WATCHLIST_KEY + '_ver', WATCHLIST_VERSION);
  }

  function normalizeWatchSymbol(value) {
    const symbol = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
    if (/^\d{4,6}[A-Z]?$/.test(symbol)) return `${symbol}.TW`;
    if (/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) return symbol;
    return null;
  }

  function addWatchItem(value, displayName = '') {
    const symbol = normalizeWatchSymbol(value);
    if (!symbol) {
      UI.showToast('股票代號格式不正確', 'warn');
      return false;
    }
    const watchlist = loadWatchlist();
    if (watchlist.some(item => item.symbol === symbol)) {
      UI.showToast(`${symbol.replace('.TW', '')} 已在自選股`, 'warn');
      return false;
    }
    if (watchlist.length >= 25) {
      UI.showToast('自選股最多 25 檔', 'warn');
      return false;
    }
    watchlist.push({
      symbol,
      name: String(displayName || symbol.replace('.TW', '')).trim().slice(0, 30),
      region: symbol.endsWith('.TW') ? 'TW' : 'US',
    });
    saveWatchlist(watchlist);
    UI.showToast(`已加入 ${symbol.replace('.TW', '')}`);
    fetchAllData(true);
    return true;
  }

  function removeWatchItem(symbol) {
    const watchlist = loadWatchlist();
    const next = watchlist.filter(item => item.symbol !== symbol);
    if (next.length === watchlist.length) return false;
    saveWatchlist(next);
    removedWatchItem = { item:watchlist.find(item => item.symbol === symbol), index:watchlist.findIndex(item => item.symbol === symbol) };
    const undo = document.getElementById('watch-undo');
    if (undo) { undo.hidden = false; undo.textContent = `復原移除 ${symbol.replace('.TW', '')}`; }
    watchlistQuotes = watchlistQuotes.filter(item => item.symbol !== symbol);
    window._watchlistQuotes = watchlistQuotes;
    UI.renderWatchlist(watchlistQuotes);
    UI.renderTicker(watchlistQuotes);
    if (activeIndicatorSymbol === symbol) {
      updateIndicators(next[0]?.symbol || DEFAULT_INDICATOR_SYMBOL, { automatic: true });
    }
    UI.showToast(`已移除 ${symbol.replace('.TW', '')}`);
    fetchAllData(true);
    return true;
  }

  function bindWatchlistEditor() {
    const dialog = document.getElementById('watch-dialog');
    const form = document.getElementById('watch-form');
    const symbolInput = document.getElementById('watch-symbol');
    document.getElementById('watch-add')?.addEventListener('click', () => {
      form?.reset();
      dialog?.showModal();
      symbolInput?.focus();
    });
    document.getElementById('watch-cancel')?.addEventListener('click', () => dialog?.close());
    form?.addEventListener('submit', event => {
      event.preventDefault();
      if (addWatchItem(symbolInput?.value, document.getElementById('watch-name')?.value)) dialog?.close();
    });
    document.getElementById('watch-export')?.addEventListener('click', () => {
      const data = { type:'warroom-watchlist', version:1, exportedAt:new Date().toISOString(), items:loadWatchlist() };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type:'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'warroom-watchlist.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      UI.showToast('已匯出自選股備份');
    });
    const fileInput = document.getElementById('watch-import-file');
    const importDialog = document.getElementById('watch-import-dialog');
    document.getElementById('watch-import')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        if (file.size > 65536) throw new Error('備份檔案過大（上限 64 KB）');
        pendingWatchImport = WatchlistTools.validateBackup(JSON.parse(await file.text()));
        document.getElementById('watch-import-preview').textContent = `${pendingWatchImport.length} 檔：${pendingWatchImport.map(item => item.symbol.replace('.TW', '')).join('、') || '空清單'}`;
        document.getElementById('watch-import-mode').value = 'merge';
        importDialog.showModal();
      } catch (error) { pendingWatchImport = null; UI.showToast(error.message, 'warn'); }
    });
    importDialog?.addEventListener('close', () => { pendingWatchImport = null; });
    document.getElementById('watch-import-cancel')?.addEventListener('click', () => importDialog.close());
    document.getElementById('watch-import-confirm')?.addEventListener('click', () => {
      if (!pendingWatchImport) return;
      try {
        const items = WatchlistTools.combine(loadWatchlist(), pendingWatchImport, document.getElementById('watch-import-mode').value === 'replace');
        saveWatchlist(items);
        removedWatchItem = null;
        document.getElementById('watch-undo').hidden = true;
        importDialog.close();
        UI.showToast(`已匯入，自選股共 ${items.length} 檔`);
        fetchAllData(true);
        if (!items.some(item => item.symbol === activeIndicatorSymbol)) updateIndicators(items[0]?.symbol || DEFAULT_INDICATOR_SYMBOL, { automatic:true });
      } catch (error) { UI.showToast(error.message, 'warn'); }
    });
    document.getElementById('watch-undo')?.addEventListener('click', () => {
      try {
        saveWatchlist(WatchlistTools.restoreRemoved(loadWatchlist(), removedWatchItem));
        removedWatchItem = null;
        document.getElementById('watch-undo').hidden = true;
        UI.showToast('已復原移除的自選股');
        fetchAllData(true);
      } catch (error) { UI.showToast(error.message, 'warn'); }
    });
  }

  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // AUTO REFRESH
  // ═══════════════════════════════════════
  function startAutoRefresh() {
    let lastCheck = 0;
    const resume = () => {
      if (document.hidden || Date.now()-lastCheck < 1500) return;
      lastCheck=Date.now();
      updateMarketStatus();
      window.MarketOverview?.render(watchlistQuotes,indexData);
      fetchAllData(false);
    };
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('pageshow',e=>{ if (e.persisted) resume(); });
    setInterval(resume, CONFIG.REFRESH_QUOTES);
    setInterval(()=>{if (!document.hidden) updateMarketStatus();},30000);
  }

  // ═══════════════════════════════════════
  // INIT
  // ═══════════════════════════════════════
  function renderStartupShell() {
    const watchlist = loadWatchlist();
    const watchData = watchlist.map(w => ({
      ...w,
      price: undefined,
      change: undefined,
      changePct: undefined,
      region: w.region || (w.symbol.endsWith('.TW') ? 'TW' : 'US'),
    }));

    indexData = CONFIG.INDEXES.map(index => ({ ...index, unavailable: true }));
    watchlistQuotes = watchData;
    window._watchlistQuotes = watchData;
    window._featuredQuotes = FEATURED_SYMBOLS.map(symbol => watchData.find(item => item.symbol === symbol)).filter(Boolean);
    UI.renderIndexCards(indexData);
    UI.renderIndexSparklines({});
    UI.renderWatchlist(watchData);
    UI.renderFeatured({loading:true});
    UI.renderTicker(watchData);
    window.MarketOverview?.render(watchData,indexData);
    UI.renderNews([]);
    const newsStatus = document.getElementById('news-status');
    if (newsStatus) newsStatus.textContent = '正在取得有發布時間的新聞…';
    // Only the initial shell is pending; real responses retain unavailable labels.
    const pendingLabels = new Map([
      ['⚠ DATA UNAVAILABLE', '載入中…'], ['UNAVAILABLE', '載入中…'],
      ['⚠ UNAVAILABLE', '載入中…'], ['NO CHART', '載入走勢…'],
      ['⚠ CURRENT NEWS UNAVAILABLE · 未顯示舊新聞', '正在載入市場情報…'],
    ]);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const replacement = pendingLabels.get(walker.currentNode.textContent.trim());
      if (replacement) walker.currentNode.textContent = replacement;
    }
    UI.setConnecting();
  }

  async function init() {
    updateClock();
    updateMarketStatus();
    renderStartupShell();
    bindWatchlistEditor();

    // Snapshot records must belong to the current/latest market session.
    // Closed-market snapshots may survive a weekend without a new envelope.
    const startupGeneration = refreshGeneration;
    const staticOk = await loadStaticFallback(startupGeneration);
    setTimeout(() => {
      if (refreshGeneration === startupGeneration && !refreshInFlight) {
        fetchAllData(!staticOk);
      }
    }, staticOk ? 500 : 0);

    // Start periodic refresh
    startAutoRefresh();

    // Clock tick
    setInterval(updateClock, 1000);



    console.log('J.A.R.V.I.S WARROOM v3.29.0 · SYSTEM ONLINE');
  }

  // ═══════════════════════════════════════
  // PUBLIC API
  // ═══════════════════════════════════════
  return {
    init,
    refresh: () => fetchAllData(true),
    updateIndicators,
    addWatchItem,
    removeWatchItem,
  };
})();

// ── Expose to window for onclick handlers ──
window.App = App;

// ── Auto-start when DOM is ready ──
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
