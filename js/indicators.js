// ═══════════════════════════════════════
// J.A.R.V.I.S · TECHNICAL INDICATORS
// Self-contained (no CDN dependency)
// ═══════════════════════════════════════

const IndicatorsService = (() => {

  // ── Extract arrays from OHLCV data ──
  function getCloses(data) { return data.map(d => d.close).filter(v => v != null); }
  function getHighs(data)  { return data.map(d => d.high).filter(v => v != null); }
  function getLows(data)   { return data.map(d => d.low).filter(v => v != null); }

  // ═══════════════════════════════════════
  // RSI (Relative Strength Index)
  // ═══════════════════════════════════════
  function calcRSI(closes, period = 14) {
    if (closes.length < period + 1) return null;
    const gains = [], losses = [];
    for (let i = 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      gains.push(diff > 0 ? diff : 0);
      losses.push(diff < 0 ? -diff : 0);
    }
    let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
    let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
    // Keep smoothing even when the seed period has no losses.
    let rsi = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - (100 / (1 + avgGain / avgLoss));
    for (let i = period; i < gains.length; i++) {
      avgGain = (avgGain * (period - 1) + gains[i]) / period;
      avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
      if (avgLoss === 0) { rsi = avgGain === 0 ? 50 : 100; continue; }
      rsi = 100 - (100 / (1 + avgGain / avgLoss));
    }
    return isNaN(rsi) ? null : rsi;
  }

  // ═══════════════════════════════════════
  // EMA (Exponential Moving Average)
  // ═══════════════════════════════════════
  function calcEMA(data, period) {
    if (data.length < period) return null;
    const k = 2 / (period + 1);
    let ema = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < data.length; i++) {
      ema = data[i] * k + ema * (1 - k);
    }
    return ema;
  }

  // ═══════════════════════════════════════
  // MACD
  // ═══════════════════════════════════════
  function calcMACD(closes) {
    if (closes.length < 35) return null;
    const ema12 = calcEMASeries(closes, 12);
    const ema26 = calcEMASeries(closes, 26);
    // Align: ema12 has 14 more elements than ema26 — slice to match
    const offset = ema12.length - ema26.length;
    const macdLine = ema12.slice(offset).map((v, i) => v - ema26[i]);
    if (macdLine.length < 9) return null;
    const signal = calcEMASeries(macdLine, 9);
    const lastMacd = macdLine[macdLine.length - 1];
    const lastSignal = signal[signal.length - 1];
    const histogram = lastMacd - lastSignal;
    const previousHistogram = macdLine.length > 9
      ? macdLine.at(-2) - signal.at(-2) : null;
    if (isNaN(lastMacd) || isNaN(lastSignal)) return null;
    return {
      macd: lastMacd,
      signal: lastSignal,
      histogram: histogram,
      cross: previousHistogram !== null && previousHistogram <= 0 && histogram > 0 ? 'bullish'
        : previousHistogram !== null && previousHistogram >= 0 && histogram < 0 ? 'bearish' : null,
    };
  }

  function calcEMASeries(data, period) {
    const k = 2 / (period + 1);
    const result = [];
    let ema = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
    result.push(ema);
    for (let i = period; i < data.length; i++) {
      ema = data[i] * k + ema * (1 - k);
      result.push(ema);
    }
    return result;
  }

  // ═══════════════════════════════════════
  // Stochastic (KD)
  // ═══════════════════════════════════════
  function calcStochastic(highs, lows, closes, period = 9, kPeriod = 3) {
    if (closes.length < period) return null;
    const kValues = [];
    for (let i = period - 1; i < closes.length; i++) {
      const sliceHigh = highs.slice(i - period + 1, i + 1);
      const sliceLow = lows.slice(i - period + 1, i + 1);
      const maxH = Math.max(...sliceHigh);
      const minL = Math.min(...sliceLow);
      const range = maxH - minL;
      kValues.push(range === 0 ? 50 : ((closes[i] - minL) / range) * 100);
    }
    const dValues = [];
    for (let i = kPeriod - 1; i < kValues.length; i++) {
      dValues.push(kValues.slice(i - kPeriod + 1, i + 1).reduce((a, b) => a + b, 0) / kPeriod);
    }
    const k = kValues[kValues.length - 1];
    const d = dValues[dValues.length - 1];
    if (isNaN(k) || isNaN(d)) return null;
    return { k, d };
  }

  // ═══════════════════════════════════════
  // SMA (Simple Moving Average)
  // ═══════════════════════════════════════
  function calcSMA(closes, period) {
    if (closes.length < period) return null;
    return closes.slice(-period).reduce((a, b) => a + b, 0) / period;
  }

  // ═══════════════════════════════════════
  // Volume pace (compare an intraday candle with the expected volume so far)
  // ═══════════════════════════════════════
  const MARKET_SESSIONS = {
    TW: { timeZone: 'Asia/Taipei', open: 9 * 60, close: 13 * 60 + 30 },
    US: { timeZone: 'America/New_York', open: 9 * 60 + 30, close: 16 * 60 },
  };
  const VOLUME_WARMUP_MINUTES = 30;

  function zonedTimeParts(timestamp, timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      weekday: 'short', hour: '2-digit', minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const hour = Number(values.hour) === 24 ? 0 : Number(values.hour);
    return {
      dateKey: `${values.year}-${values.month}-${values.day}`,
      weekday: values.weekday,
      minutes: hour * 60 + Number(values.minute),
    };
  }

  function classifyVolumeRatio(ratio, allowDryUp = true, reference = 'PACE') {
    if (ratio >= 1.5) return { label: 'SURGE ↑↑', color: 'up' };
    if (ratio >= 1.1) return { label: `ABOVE ${reference} ↑`, color: 'up' };
    if (ratio >= 0.8) return { label: `ON ${reference} —`, color: 'arc' };
    if (ratio >= 0.5 || !allowDryUp) return { label: `BELOW ${reference} ↓`, color: 'warn' };
    return { label: 'DRY UP ↓↓', color: 'warn' };
  }

  function analyzeVolume(data, symbol, nowMs = Date.now()) {
    if (!Array.isArray(data)) return null;

    // Preserve candle timestamps: filtering a standalone volume array can make
    // a previous day's volume look like today's when the latest value is null.
    const rows = data.map(row => ({
      time: row?.time == null ? NaN : (typeof row.time === 'string' ? Date.parse(row.time) : Number(row.time)),
      volume: row?.volume == null || row.volume === '' ? NaN : Number(row.volume),
    })).filter(row => Number.isFinite(row.time) && Number.isFinite(row.volume) && row.volume >= 0)
      .sort((a, b) => a.time - b.time);

    // The latest row is the comparison day, so its (possibly partial) volume
    // must never be included in the 20 completed-session baseline.
    if (rows.length < 21) return null;
    const latest = rows[rows.length - 1];
    const baseline = rows.slice(0, -1).slice(-20);
    const avgVolume = baseline.reduce((sum, row) => sum + row.volume, 0) / baseline.length;
    if (!Number.isFinite(avgVolume) || avgVolume <= 0) return null;

    const market = /\.TW$/i.test(symbol || '') || /^\^TW/i.test(symbol || '') ? 'TW' : 'US';
    const session = MARKET_SESSIONS[market];
    const parsedNow = nowMs instanceof Date ? nowMs.getTime() : Number(nowMs);
    const effectiveNow = Number.isFinite(parsedNow) ? parsedNow : Date.now();
    const now = zonedTimeParts(effectiveNow, session.timeZone);
    const candle = zonedTimeParts(latest.time, session.timeZone);
    const weekday = !['Sat', 'Sun'].includes(now.weekday);
    const latestIsToday = candle.dateKey === now.dateKey;
    const marketOpen = weekday && now.minutes >= session.open && now.minutes < session.close;
    const intraday = marketOpen && latestIsToday;

    let mode;
    let progress = 1;
    let ratio = latest.volume / avgVolume;
    let name;
    let signal;
    let color;

    if (intraday) {
      const elapsedMinutes = now.minutes - session.open;
      progress = Math.min(1, Math.max(0, elapsedMinutes / (session.close - session.open)));
      name = `VOL · ${Math.round(progress * 100)}% DAY`;

      if (elapsedMinutes < VOLUME_WARMUP_MINUTES) {
        mode = 'building';
        ratio = null;
        signal = 'BUILDING DATA';
        color = 'arc';
      } else {
        mode = 'pace';
        ratio = latest.volume / (avgVolume * progress);
        const classification = classifyVolumeRatio(ratio, progress >= 0.5);
        signal = `PACE ${Math.round(ratio * 100)}% · ${classification.label}`;
        color = classification.color;
      }
    } else {
      const closedToday = weekday && latestIsToday && now.minutes >= session.close;
      mode = closedToday ? 'close' : 'last';
      name = closedToday ? 'VOL · CLOSE' : 'VOL · LAST';
      const classification = classifyVolumeRatio(ratio, true, 'AVG');
      signal = `20D ${Math.round(ratio * 100)}% · ${classification.label}`;
      color = classification.color;
    }

    return {
      name,
      value: formatVolume(latest.volume),
      signal,
      color,
      mode,
      progress,
      ratio,
      latestVolume: latest.volume,
      avgVolume,
    };
  }

  // ═══════════════════════════════════════
  // Interpret indicators
  // ═══════════════════════════════════════
  function interpret(rsi, macd, stoch, ma20, ma60, currentPrice, volumeIndicator) {
    const results = [];

    if (rsi !== null) {
      let signal, color;
      if (rsi > 70) { signal = '超買區 ⚠'; color = 'warn'; }
      else if (rsi < 30) { signal = '超賣區'; color = 'warn'; }
      else if (rsi > 50) { signal = '動能偏強 ▲'; color = 'up'; }
      else if (rsi < 50) { signal = '動能偏弱 ▼'; color = 'dn'; }
      else { signal = '動能中性'; color = 'arc'; }
      results.push({ name: 'RSI · 14', value: rsi.toFixed(1), signal, color });
    }

    if (stoch) {
      let signal, color;
      if (stoch.k > 80) { signal = 'K > 80 · 超買區'; color = 'warn'; }
      else if (stoch.k < 20) { signal = 'K < 20 · 超賣區'; color = 'warn'; }
      else if (stoch.k > stoch.d) { signal = 'K 高於 D'; color = 'up'; }
      else if (stoch.k < stoch.d) { signal = 'K 低於 D'; color = 'dn'; }
      else { signal = 'K 等於 D'; color = 'arc'; }
      results.push({ name: '快速隨機 · %K (9,3)', value: stoch.k.toFixed(1), signal, color });
    }

    if (macd) {
      let signal, color;
      if (macd.cross === 'bullish') { signal = '新向上交叉 ↑'; color = 'up'; }
      else if (macd.cross === 'bearish') { signal = '新向下交叉 ↓'; color = 'dn'; }
      else if (macd.histogram > 0) { signal = '維持訊號線上方'; color = 'up'; }
      else if (macd.histogram < 0) { signal = '維持訊號線下方'; color = 'dn'; }
      else { signal = '位於訊號線'; color = 'arc'; }
      results.push({ name: 'MACD', value: macd.macd.toFixed(2), signal, color });
    }

    if (ma20 !== null && currentPrice) {
      const above = currentPrice > ma20;
      results.push({ name: 'MA · 20', value: ma20.toFixed(1), signal: currentPrice === ma20 ? '收盤等於均線' : above ? '收盤高於均線' : '收盤低於均線', color: currentPrice === ma20 ? 'arc' : above ? 'up' : 'dn' });
    }

    if (ma60 !== null && currentPrice) {
      const above = currentPrice > ma60;
      results.push({ name: 'MA · 60', value: ma60.toFixed(1), signal: currentPrice === ma60 ? '收盤等於均線' : above ? '收盤高於均線' : '收盤低於均線', color: currentPrice === ma60 ? 'arc' : above ? 'up' : 'dn' });
    }

    if (volumeIndicator) results.push({ ...volumeIndicator,
      name:'日線成交量 · Yahoo（股）',
      signal:volumeIndicator.ratio == null ? '累積資料中' : `同口徑${volumeIndicator.mode === 'pace' ? '時段預估量' : '20日均量'} ${Math.round(volumeIndicator.ratio * 100)}%`,
    });

    return results;
  }

  function formatVolume(vol) {
    if (vol >= 1e6) return (vol / 1e6).toFixed(1) + 'M';
    if (vol >= 1e3) return (vol / 1e3).toFixed(0) + 'K';
    return String(vol);
  }

  // ═══════════════════════════════════════
  // Calculate all indicators
  // ═══════════════════════════════════════
  function marketDateParts(timestamp, zone) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
    const hour = Number(parts.hour) === 24 ? 0 : Number(parts.hour);
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: hour * 60 + Number(parts.minute),
      dayNumber: Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)),
    };
  }

  // Yahoo's daily candle may be a partial trading day. Its timestamp marks
  // the session date, not the time the candle was last updated.
  function completedDailyData(data, symbol) {
    const region = /\.TW$/i.test(symbol) ? 'TW' : 'US';
    const zone = region === 'TW' ? 'Asia/Taipei' : 'America/New_York';
    const latest = data.at(-1);
    if (!latest) return { rows: data, excludedIncomplete: false };
    const candle = marketDateParts(latest.time, zone);
    const fetchedAt = Date.parse(data.meta?.generatedAt || '');
    const fetched = Number.isFinite(fetchedAt) ? marketDateParts(fetchedAt, zone) : null;
    const marketClose = MarketCalendar.closeMinutes(region, candle.dayNumber);
    const sourceAsOf = Number(data.meta?.sourceAsOf);
    const source = Number.isFinite(sourceAsOf) && sourceAsOf > 0
      ? marketDateParts(sourceAsOf, zone) : null;
    const sourceStillTrading = source?.date === candle.date && source.minutes < marketClose - 1;
    const incomplete = !fetched || fetched.date < candle.date
      || sourceStillTrading
      || (fetched.date === candle.date && (fetched.minutes < marketClose + 15
        || !source || source.date !== candle.date || source.minutes < marketClose - 1));
    return {
      rows: incomplete ? data.slice(0, -1) : data,
      excludedIncomplete: incomplete,
    };
  }

  function historyFreshness(asOf, symbol, now = Date.now()) {
    const region = /\.TW$/i.test(symbol) ? 'TW' : 'US';
    const zone = region === 'TW' ? 'Asia/Taipei' : 'America/New_York';
    const current = marketDateParts(now, zone);
    const source = marketDateParts(asOf, zone);
    let expected = current.dayNumber;
    // Allow the daily source 15 minutes to finalize after the exchange closes.
    if (current.minutes < MarketCalendar.closeMinutes(region, expected) + 15) expected -= 86400000;
    while (!MarketCalendar.tradingDay(region, expected)) expected -= 86400000;
    let lagSessions = 0;
    for (let day = source.dayNumber + 86400000; day <= expected; day += 86400000) {
      if (MarketCalendar.tradingDay(region, day)) lagSessions++;
    }
    return { lagSessions, expectedSession: new Date(expected).toISOString().slice(0, 10) };
  }

  const lastValid = new Map();
  // Describe independent observations; do not turn correlated indicators into
  // a buy/sell score or a prediction of the next session.
  function summarizeDaily({price,ma20,ma60,rsi,macd,stoch,volume}) {
    if (![price,ma20,ma60,rsi,macd?.histogram,stoch?.k,stoch?.d]
      .every(value=>typeof value==='number' && Number.isFinite(value))) return null;
    const trend=price===ma20&&price===ma60?'收盤位於兩條均線':price>ma20&&price>ma60?'趨勢偏強':price<ma20&&price<ma60?'趨勢偏弱':'均線位置分歧';
    const signs=[Math.sign(rsi-50),Math.sign(macd.histogram),Math.sign(stoch.k-stoch.d)];
    const positive=signs.some(value=>value>0),negative=signs.some(value=>value<0);
    const momentum=positive&&negative?'動能訊號分歧':positive?'動能偏強':negative?'動能偏弱':'動能中性';
    const ratio=volume?.ratio;
    return {headline:`${trend}；${momentum}`,
      volume:typeof ratio==='number'&&Number.isFinite(ratio)
        ? `成交量為同口徑20日均量 ${Math.round(ratio*100)}%（非方向訊號）`:'量能資料不足，不納入摘要',
      explanation:'趨勢比較收盤價與 MA20／MA60；動能比較 RSI 與 50、MACD 柱值與 0、K 與 D。動能方向不一致即標示分歧，不加權評分。'};
  }
  function previousResult(symbol, reason) {
    const previous = lastValid.get(symbol);
    return previous ? { ...previous, historyMeta:{ ...previous.historyMeta,
      ...historyFreshness(previous.asOf,symbol), historicalReason:reason, historical:true } }
      : { error:reason };
  }

  async function calculateFor(symbol) {
    console.log('[Indicators] Fetching historical data for', symbol);
    const data = await DataService.fetchHistorical(symbol, '6mo', '1d').catch(() => null);
    if (!data) {
      console.warn('[Indicators] fetchHistorical returned null');
      return previousResult(symbol,'日線暫時無法取得，請稍後重試。');
    }
    let { rows, excludedIncomplete } = completedDailyData(data, symbol);
    const missing = HistoryValidation.missingSessions(rows.slice(-60),symbol);
    const reason = missing.length ? `日線缺漏 ${missing.slice(0,3).join('、')}，方向訊號暫停；自動重試中。` : '';
    const zone = /\.TW$/i.test(symbol) ? 'Asia/Taipei' : 'America/New_York';
    let gaps = missing;
    while (gaps.length) {
      rows = rows.filter(row => marketDateParts(row.time,zone).date < gaps[0]);
      gaps = HistoryValidation.missingSessions(rows.slice(-60),symbol);
    }
    if (rows.length < 60) {
      console.warn('[Indicators] Not enough completed daily data:', rows.length);
      return previousResult(symbol,reason || `已完成日線不足 (${rows.length}筆，需60筆)`);
    }
    console.log('[Indicators] Got', rows.length, 'completed points, calculating...');

    const closes = getCloses(rows);
    const highs = getHighs(rows);
    const lows = getLows(rows);
    const rsi = calcRSI(closes);
    const macd = calcMACD(closes);
    const stoch = calcStochastic(highs, lows, closes);
    const ma20 = calcSMA(closes, 20);
    const ma60 = calcSMA(closes, 60);
    const officialVolume = data.meta?.volumeSource === 'TWSE 全市場成交股數';
    // An offline browser may still have a pre-cutoff 'verified' snapshot.
    const volumePending = officialVolume && (data.meta.volumeStatus !== 'verified'
      || !(Date.parse(data.meta.generatedAt) >= HistoryValidation.volumeCutoff(marketDateParts(rows.at(-1).time,zone).date)));
    const volumeIndicator = volumePending ? null : analyzeVolume(rows, symbol);
    const interpreted = interpret(rsi, macd, stoch, ma20, ma60, rows.at(-1).close, volumeIndicator);
    if (officialVolume) interpreted.filter(ind => ind.name.startsWith('日線成交量')).forEach(ind => {
      ind.name='日線成交量 · TWSE（股）';
    });
    if (volumePending) {
      interpreted.push({name:'日線成交量 · TWSE（股）',value:'--',signal:data.meta.volumeStatus==='provisional'?'盤後待確認 · 17:15 後核對':'官方成交量待更新',color:'arc'});
    }

    const result = {
      symbol,
      asOf: rows.at(-1).time,
      calculatedAt: Date.now(),
      summary:summarizeDaily({price:rows.at(-1).close,ma20,ma60,rsi,macd,stoch,volume:volumeIndicator}),
      historyMeta: { ...data.meta, excludedIncomplete, ...historyFreshness(rows.at(-1).time, symbol),
        historical:Boolean(reason || data.meta?.historical),
        historicalReason:reason || data.meta?.historicalReason || '' },
      indicators: interpreted,
      chartData: rows.slice(-60),
    };
    lastValid.set(symbol,result);
    return result;
  }

  // ═══════════════════════════════════════
  // Public API
  // ═══════════════════════════════════════
  return { calculateFor, calcSMA, calcRSI, calcStochastic, calcMACD, analyzeVolume, historyFreshness, summarizeDaily };
})();

// The scheduled audit verifies the exact functions used by the dashboard.
globalThis.WarroomIndicators = IndicatorsService;
