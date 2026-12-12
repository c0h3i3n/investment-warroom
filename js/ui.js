// ═══════════════════════════════════════
// J.A.R.V.I.S · UI RENDERING ENGINE
// DOM manipulation and visual updates
// ═══════════════════════════════════════

const UI = (() => {

  // ── Color / class helpers ──
  function chgClass(val) {
    if (!isFiniteValue(val)) return '';
    if (Math.abs(Number(val)) < 0.005) return 'flat';
    return Number(val) > 0 ? 'up' : 'dn';
  }
  function chgArrow(val) { return chgClass(val) === 'flat' ? '—' : Number(val) >= 0 ? '▲' : '▼'; }
  function pctStr(val) { return (val >= 0 ? '+' : '') + val.toFixed(2) + '%'; }
  function isFiniteValue(value) {
    return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  }
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  })[char]);

  function quoteMeta(record) {
    if (!isFiniteValue(record?.asOf)) return '';
    const time = new Intl.DateTimeFormat('zh-TW', { timeZone:'Asia/Taipei',
      month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false
    }).format(new Date(Number(record.asOf)));
    const type = record.priceType === 'indicative' ? '中間報價' : '成交價';
    return [type, record.source, time].filter(Boolean).join(' · ');
  }

  // ── Price Flash Animation ──
  const _prevPrices = {};

  function flashPrice(el, symbol, newPrice) {
    if (!el || newPrice == null) return;
    const old = _prevPrices[symbol];
    _prevPrices[symbol] = newPrice;
    if (old != null && old !== newPrice) {
      el.classList.remove('price-flash-up', 'price-flash-dn');
      void el.offsetWidth; // reflow
      el.classList.add(newPrice > old ? 'price-flash-up' : 'price-flash-dn');
    }
  }



  // ── Regional formatting ──
  function fmtPrice(price, region) {
    if (price == null) return '--';
    return Number(price).toFixed(2);
  }

  function fmtCurrency(price, region) {
    if (price == null) return '--';
    const prefix = region === 'TW' ? 'NT$' : '$';
    return prefix + fmtPrice(price, region);
  }

  function fmtIndexLevel(price) {
    return Number(price).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  // ═══════════════════════════════════════
  // INDEX CARDS
  // ═══════════════════════════════════════
  let indexQuoteMap = {};
  const drawnIndexes = new Set();
  function traceVisiblePlot(element) {
    const plot = element.querySelector?.('.market-plot');
    if (!plot) return;
    plot.classList.add('trace-in');
    if (element.dataset.index) drawnIndexes.add(element.dataset.index);
  }

  // A phone shows one index at a time. Let each chart draw on its first view.
  const plotObserver = typeof IntersectionObserver === 'undefined' ? null :
    new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.35) continue;
        traceVisiblePlot(entry.target);
        plotObserver.unobserve(entry.target);
      }
    }, {threshold:0.35});

  function queueTrace(element) {
    if (plotObserver) plotObserver.observe(element);
    else traceVisiblePlot(element);
  }

  function renderIndexCards(indexes) {
    const container = document.getElementById('index-cards');
    if (!container) return;
    // Repeated refreshes of identical quotes should leave the chart in place.
    if (indexes.length && indexes.length === Object.keys(indexQuoteMap).length && indexes.every(item => {
      const prior = indexQuoteMap[item.id];
      return prior && ['price','changePct','prevClose','priceType','asOf','unavailable'].every(key => prior[key] === item[key]);
    })) return;
    indexQuoteMap = Object.fromEntries(indexes.map(item => [item.id, item]));
    if (plotObserver) {
      container.querySelectorAll('.idx-spark-wrap').forEach(wrap => plotObserver.unobserve(wrap));
    }

    container.innerHTML = indexes.map(idx => {
      const price = idx.price;
      const changePct = idx.changePct;
      const hasData = isFiniteValue(price) && isFiniteValue(changePct);
      const cls = chgClass(changePct);

      return `
      <div class="idx-card">
        <div class="idx-region">${idx.region} · ${idx.region === 'TW' ? '台灣' : '美國'}</div>
        <div class="idx-name">${CONFIG.INDEXES.find(item => item.id === idx.id)?.name || idx.name}</div>
        <div class="idx-price ${hasData ? cls : ''}" data-id="${idx.id}" title="指數點位，不是貨幣金額">${hasData ? (idx.priceType === 'indicative' ? '≈' : '') + fmtIndexLevel(price) + '<span class="idx-unit"> ' + (idx.unit || 'PTS') + '</span>' : '--'}</div>
        <div class="idx-change">
          <span class="idx-pct ${hasData ? cls : ''}">${hasData ? chgArrow(changePct) + ' ' + Math.abs(changePct).toFixed(2) + '%' : '⚠ DATA UNAVAILABLE'}</span>
          <div class="progress-track"><div class="progress-fill ${cls}" style="width:${Math.min(100, Math.abs(changePct || 0) * 15)}%"></div></div>
        </div>
        <div class="idx-spark-wrap" data-index="${idx.id}" title="等待真實市場走勢資料">
          <svg class="mini-spark" viewBox="0 0 100 30" preserveAspectRatio="none">
            <line x1="0" y1="15" x2="100" y2="15" stroke="rgba(255,255,255,.12)" stroke-dasharray="3 4"/>
          </svg>
          <div class="idx-spark-meta">CHART PENDING</div>
        </div>
      </div>`;
    }).join('');

    // Flash prices after render
    setTimeout(() => {
      indexes.forEach(idx => {
        const el = document.querySelector(`.idx-card .idx-price[data-id="${idx.id}"]`);
        flashPrice(el, 'idx_'+idx.id, idx.price);
      });
    }, 50);
  }

  function renderIndexSparklines(seriesMap = {}) {
    document.querySelectorAll('.idx-spark-wrap[data-index]').forEach(wrap => {
      const id = wrap.dataset.index;
      const series = seriesMap[id];
      const quote = indexQuoteMap[id];
      const baseline = isFiniteValue(quote?.prevClose) ? Number(quote.prevClose) : null;
      const geometry = normalizeSparkGeometry(series?.closes, 100, 30, baseline);
      if (!geometry) {
        wrap.title = '真實走勢資料暫時不可用';
        wrap.innerHTML = `
          <svg class="mini-spark" viewBox="0 0 100 30" preserveAspectRatio="none">
            <line x1="0" y1="15" x2="100" y2="15" stroke="rgba(255,255,255,.12)" stroke-dasharray="3 4"/>
          </svg>
          <div class="idx-spark-meta unavailable">NO CHART</div>`;
        return;
      }

      const rising = Number(quote?.changePct) >= 0;
      const color = !isFiniteValue(quote?.changePct) ? '#adb5c1' : rising ? '#ff7744' : '#ed527b';
      const gradId = `idx-sg-${id}`;
      const asOf = Number(series.asOf);
      const asOfText = Number.isFinite(asOf)
        ? new Intl.DateTimeFormat('zh-TW', { timeZone:'Asia/Taipei', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false }).format(new Date(asOf))
        : '--';
      wrap.title = `${series.source || 'MARKET DATA'} · ${asOfText} · 線色依較昨收漲跌；線形為盤中走勢`;
      wrap.innerHTML = `
        <svg class="mini-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-label="真實市場走勢">
          ${geometry.baselineY !== null ? `<line x1="0" x2="100" y1="${geometry.baselineY}" y2="${geometry.baselineY}" stroke="#adb5c1" stroke-width=".5" stroke-dasharray="2 2"><title>昨收 ${baseline}</title></line>` : ''}
          <defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity=".35"/>
            <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
          </linearGradient></defs>
          <g class="market-plot">
          <path fill="url(#${gradId})" d="M0,30 ${geometry.area} 100,30 Z"/>
          <polyline fill="none" stroke="${color}" stroke-width="1.5" opacity=".9" points="${geometry.line}"/>
          <circle cx="100" cy="${geometry.lastY}" r="2" fill="${color}" filter="drop-shadow(0 0 3px ${color})"/>
          </g>
        </svg>
        <div class="idx-spark-meta">${series.period} · ${series.interval} · 較昨收</div>`;
      if (!drawnIndexes.has(id)) queueTrace(wrap);
    });
  }

  function renderNightMarket(data, indexes = []) {
    const container = document.getElementById('night-market-content');
    if (!container) return;
    if (!data) {
      setNightStatus(null);
      container.innerHTML = '<div class="night-unavailable">⚠ 夜盤資料暫時無法取得；不使用舊資料產生方向判斷。</div>';
      return;
    }

    setNightStatus(data);

    const state = data.calendarUnverified ? '夜盤開休市待確認' : data.status === 'open' ? '夜盤交易中' : '夜盤已收盤';
    const stateClass = data.status === 'open' ? 'live' : 'closed';
    const asOf = isFiniteValue(data.asOf) ? new Intl.DateTimeFormat('zh-TW', {
      timeZone:'Asia/Taipei', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false,
    }).format(new Date(Number(data.asOf))) : '--';
    const level = value => isFiniteValue(value) ? Number(value).toLocaleString('en-US', {maximumFractionDigits:2}) : '--';
    const signedPoints = value => isFiniteValue(value)
      ? `${Number(value) >= 0 ? '+' : ''}${Number(value).toFixed(2)} 點` : '--';
    const contract = /^\d{6}$/.test(String(data.contract || ''))
      ? `${String(data.contract).slice(0,4)}/${String(data.contract).slice(4)}` : '--';
    if (data.stale) {
      container.innerHTML = `
        <div class="night-headline">
          <div>
            <span class="night-session ${stateClass}">${state}</span>
            <span class="night-contract">TX ${contract} · ${escapeHtml(data.source || 'TAIFEX')}</span>
          </div>
          <div class="night-asof">最後取得 ${asOf}</div>
        </div>
        <div class="night-unavailable">⚠ 夜盤資料已逾時，舊點位與基差不顯示；方向判斷已停用，等待有效行情。</div>`;
      return;
    }

    const analysis = NightAnalysis.evaluate(data, indexes);
    const spot = indexes.find(item => item.symbol === '^TWII' && isFiniteValue(item.price)
      && isFiniteValue(data.spotReference) && Math.abs(Number(item.price)-Number(data.spotReference)) < 0.01);
    const spotTime = spot && Number(spot.asOf) > 0 ? new Intl.DateTimeFormat('zh-TW', {
      timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,
    }).format(new Date(Number(spot.asOf))) : '收盤時間未確認';
    const scope = analysis.drivers.length > 1 ? '台指期＋同時段美股交叉確認' : '僅依台指期；美股尚無同時段有效資料';
    const cls = chgClass(data.changePct);
    const arrow = chgArrow(data.changePct);
    const drivers = analysis.drivers.map(driver =>
      `<span class="night-driver"><b>${escapeHtml(driver.label)}</b> ${escapeHtml(driver.value)}</span>`).join('');
    const refreshFailed = Boolean(data.warning);
    const nextSession = Number.isFinite(data.nextSessionAt) ? new Intl.DateTimeFormat('zh-TW',{
      timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,
    }).format(new Date(data.nextSessionAt)) : null;
    const warning = data.calendarUnverified
        ? '<div class="night-warning">⚠ 期交所官方開休市查核未完成或已逾時，方向判斷暫停；下列僅為最後取得行情。</div>'
      : data.delayed
        ? '<div class="night-warning">⚠ 行情延遲 3–5 分鐘，方向僅供參考</div>'
      : refreshFailed || data.delivery === 'stale-kv'
        ? '<div class="night-warning">⚠ 即時更新失敗，顯示最近有效夜盤資料</div>' : '';

    const previousDetails = container.querySelector?.('.night-details');
    const sameState = container.dataset?.sessionState === data.status;
    const detailsOpen = sameState && previousDetails ? previousDetails.open : data.status === 'open';
    if (container.dataset) container.dataset.sessionState = data.status;
    container.innerHTML = `
      <div class="night-headline">
        <div>
          <span class="night-session ${stateClass}">${state}</span>
          <span class="night-contract">TX ${contract} · ${escapeHtml(data.source || 'TAIFEX')}</span>
        </div>
        <div class="night-asof">行情時間（台北） ${asOf}</div>
      </div>
      ${warning}
      <div class="night-context">${data.calendarUnverified ? '官方開休市待確認，非已確認交易中訊號' : data.status === 'open' ? '夜盤交易中' : '最近夜盤收盤，非目前即時方向'} · ${escapeHtml(scope)}。</div>
      <div class="session-timeline"><b>歸屬交易日</b> ${escapeHtml(data.sessionTradingDay||'待確認')}（期交所）${nextSession ? ' · <b>下次預定夜盤</b> '+escapeHtml(nextSession) : ''}<br>現貨參考 ${escapeHtml(spotTime)}；下方日線另以完整收盤資料計算，不含夜盤，亦非隔日開盤預測。</div>
      <details class="night-details" ${detailsOpen ? 'open' : ''}>
      <summary>${data.status === 'open' ? '夜盤行情' : '最近夜盤收盤'} · ${level(data.price)} 點 · ${arrow} ${Math.abs(Number(data.changePct)).toFixed(2)}% <small class="night-base">較日盤結算價 ${level(data.referencePrice)}</small> <span>展開／收合明細</span></summary>
      <div class="night-layout">
        <div class="night-primary">
          <div class="night-price ${cls}">${level(data.price)} <small>PTS</small></div>
          <div class="night-change ${cls}">${arrow} ${Math.abs(Number(data.change || 0)).toFixed(2)} (${Math.abs(Number(data.changePct || 0)).toFixed(2)}%)</div>
          <div class="night-reference">相對日盤結算價 ${level(data.referencePrice)}</div>
        </div>
        <div class="night-metrics">
          <div><span>最高／最低</span><b>${level(data.high)}／${level(data.low)}</b></div>
          <div><span>MIS 行情成交量</span><b>${isFiniteValue(data.volume) ? Math.round(Number(data.volume)).toLocaleString() + ' 口' : '--'}</b></div>
          <div><span>相對現貨收盤價差</span><b class="${Number(data.basis) >= 0 ? 'up' : 'dn'}">${signedPoints(data.basis)}</b><small>現貨 ${level(data.spotReference)} · ${escapeHtml(spotTime)}</small></div>
        </div>
        <div class="night-risk ${analysis.tone}">
          <span>${data.status === 'open' ? '即時風險方向' : '最近夜盤方向'}</span>
          <strong>${escapeHtml(analysis.label)}</strong>
          <small>${analysis.usable ? `${analysis.drivers.length > 1 ? '同時段分數' : '台指期單一訊號'} ${analysis.score >= 0 ? '+' : ''}${analysis.score}` : '等待有效即時資料'}</small>
        </div>
      </div>
      <div class="night-drivers">${drivers || '<span>美股交叉訊號暫不可用</span>'}</div>
      ${analysis.excluded?.length ? `<div class="night-warning">${escapeHtml(analysis.excluded.join('、'))} 與夜盤非同時段或時間未確認，未納入評分。</div>` : ''}
      <div class="night-disclaimer">成交量為 TAIFEX MIS 行情值，非官方日報總量；日報含價差及鉅額交易，兩者不可直接混用。現貨價差採最近現貨收盤 ${level(data.spotReference)} 點，並非同步可交易基差。此區僅反映風險方向，不代表隔日開盤預測。</div></details>`;
  }

  // ═══════════════════════════════════════
  // TICKER BAR
  // ═══════════════════════════════════════
  function renderTicker(quotes) {
    const container = document.getElementById('ticker-inner');
    if (!container || !quotes || quotes.length === 0) return;

    // Duplicate for seamless scroll
    const items = [...quotes, ...quotes].map(q => {
      const hasData = isFiniteValue(q.price) && isFiniteValue(q.changePct);
      const tone = chgClass(q.changePct);
      const cls = hasData ? `t-${tone}` : '';
      const arrow = chgArrow(q.changePct);
      const sym = q.symbol.replace('.TW', '');
      return `<span class="t-item"><span class="t-sym">${sym}</span><span class="t-price" title="${q.priceType === 'indicative' ? '買一／賣一中間報價' : ''}">${hasData ? (q.priceType === 'indicative' ? '≈' : '') + fmtCurrency(q.price, q.symbol.endsWith('.TW') ? 'TW' : 'US') : '--'}</span><span class="${cls}">${hasData ? arrow + ' ' + Math.abs(q.changePct).toFixed(2) + '%' : 'UNAVAILABLE'}</span></span>`;
    }).join('');

    container.innerHTML = items;
  }

  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // SPARKLINE HELPER — normalize real data to SVG points
  // ═══════════════════════════════════════
  function normalizeSparkline(closes, w, h) {
    const values = (closes || []).map(Number).filter(Number.isFinite);
    if (values.length < 2) return null;
    const maxPoints = 120;
    const sampled = values.length <= maxPoints
      ? values
      : Array.from({ length:maxPoints }, (_, i) => values[Math.round(i * (values.length - 1) / (maxPoints - 1))]);
    const min = Math.min(...sampled);
    const max = Math.max(...sampled);
    const range = max - min;
    const step = w / (sampled.length - 1);
    return sampled.map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (range === 0 ? h / 2 : h - ((v - min) / range) * (h - 4) - 2).toFixed(1);
      return x + ',' + y;
    }).join(' ');
  }

  function normalizeSparkGeometry(closes, w, h, baseline = null) {
    const values = (closes || []).map(Number).filter(Number.isFinite);
    const min = Math.min(...values, ...(baseline === null ? [] : [baseline]));
    const max = Math.max(...values, ...(baseline === null ? [] : [baseline]));
    const y = value => max === min ? h / 2 : h - ((value - min) / (max - min)) * (h - 4) - 2;
    const line = values.length < 2 ? null : values.map((value,i) => `${(i*w/(values.length-1)).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
    if (!line) return null;
    const lastPoint = line.split(' ').pop();
    return {
      line,
      area: `0,${h} ${line} ${w},${h}`,
      lastY: lastPoint.split(',')[1],
      firstValue: values[0],
      lastValue: values[values.length - 1],
      baselineY: baseline === null ? null : y(baseline).toFixed(1),
    };
  }

  // ═══════════════════════════════════════
  // WATCHLIST
  // ═══════════════════════════════════════
  function renderWatchlist(watchData, sparkData) {
    const container = document.getElementById('watchlist');
    if (!container) return;

    renderWatchlist.latestData = watchData;
    renderWatchlist.latestSparks = sparkData;
    if (!renderWatchlist.controlsBound) {
      ['watch-search','watch-region','watch-sort'].forEach(id => {
        document.getElementById(id)?.addEventListener(id === 'watch-search' ? 'input' : 'change', () =>
          renderWatchlist(renderWatchlist.latestData || [], renderWatchlist.latestSparks));
      });
      container.addEventListener('click', event => {
        const remove = event.target.closest('[data-remove-symbol]');
        if (remove) {
          event.stopPropagation();
          App.removeWatchItem(remove.dataset.removeSymbol);
          return;
        }
        const item = event.target.closest('[data-watch-symbol]');
        if (item) App.updateIndicators(item.dataset.watchSymbol);
      });
      container.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key) || event.target.closest('button')) return;
        const item = event.target.closest('[data-watch-symbol]');
        if (item) {
          event.preventDefault();
          App.updateIndicators(item.dataset.watchSymbol);
        }
      });
      renderWatchlist.controlsBound = true;
    }
    const query = (document.getElementById('watch-search')?.value || '').trim().toLowerCase();
    const region = document.getElementById('watch-region')?.value || 'ALL';
    const sort = document.getElementById('watch-sort')?.value || 'default';
    watchData = watchData.filter(item => (!query || `${item.symbol} ${item.name}`.toLowerCase().includes(query))
      && (region === 'ALL' || item.region === region));
    if (sort === 'gainers') watchData.sort((a,b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity));
    if (sort === 'losers') watchData.sort((a,b) => (a.changePct ?? Infinity) - (b.changePct ?? Infinity));
    if (sort === 'symbol') watchData.sort((a,b) => a.symbol.localeCompare(b.symbol));

    if (!watchData.length) {
      container.innerHTML = '<div class="empty-state">沒有符合條件的自選股。</div>';
      return;
    }

    container.innerHTML = watchData.map(w => {
      const hasData = isFiniteValue(w.price) && isFiniteValue(w.changePct);
      const cls = chgClass(w.changePct);
      const arrow = chgArrow(w.changePct);
      const sym = w.symbol.replace('.TW', '');
      const color = cls === 'up' ? '#ff7744' : '#cc1133';
      const realCloses = sparkData ? sparkData[w.symbol] : null;
      const pts = normalizeSparkline(realCloses, 55, 22);

      return `
      <div class="watch-item${renderWatchlist.activeSymbol === w.symbol ? ' selected' : ''}" data-watch-symbol="${escapeHtml(w.symbol)}" role="button" tabindex="0" aria-label="顯示 ${escapeHtml(sym)} 技術指標">
        <span class="w-ticker">${escapeHtml(sym)}</span><span class="w-name">${escapeHtml(w.name)}<small class="quote-meta">${escapeHtml(quoteMeta(w))}</small></span>
        <svg class="w-spark" viewBox="0 0 55 22" preserveAspectRatio="none" aria-label="${pts ? '真實近三月日線走勢' : '走勢資料暫時不可用'}">
          ${pts
            ? `<polyline fill="none" stroke="${color}" stroke-width="1.5" points="${pts}"/>`
            : '<text x="27.5" y="13" text-anchor="middle" fill="rgba(255,255,255,.25)" font-size="5">N/A</text>'}
        </svg>
        <span class="w-price" data-sym="${w.symbol}" title="${w.priceType === 'indicative' ? '≈ 代表買一／賣一中間報價，非最後成交價' : ''}">${hasData ? (w.priceType === 'indicative' ? '≈' : '') + fmtCurrency(w.price, w.region) : '--'}</span>
        <span class="w-chg ${hasData ? cls : ''}">${hasData ? arrow + ' ' + Math.abs(w.changePct).toFixed(2) + '%' : 'UNAVAILABLE'}</span>
        <button class="watch-remove" type="button" data-remove-symbol="${escapeHtml(w.symbol)}" title="從自選股移除 ${escapeHtml(sym)}" aria-label="從自選股移除 ${escapeHtml(sym)}">×</button>
      </div>`;
    }).join('');
    // Flash prices after render
    setTimeout(() => {
      watchData.forEach((w, i) => {
        setTimeout(() => {
          const el = container.querySelector(`.w-price[data-sym="${w.symbol}"]`);
          flashPrice(el, w.symbol, w.price);
        }, i * 30);
      });
    }, 80);
  }

  function setWatchlistActiveSymbol(symbol) {
    renderWatchlist.activeSymbol = symbol;
    const link = document.getElementById('watch-indicator-link');
    if (link) link.textContent = `查看 ${symbol.replace('.TW', '')} 技術指標 ↓`;
    const sessionsLink = document.getElementById('watch-us-sessions-link');
    if (sessionsLink) {
      const isUS = (window._watchlistQuotes || []).some(item => item.symbol === symbol && item.region === 'US');
      sessionsLink.hidden = !isUS;
      sessionsLink.dataset.symbol = isUS ? symbol : '';
      sessionsLink.textContent = isUS ? `查看 ${symbol} 三時段 ↑` : '查看此股三時段 ↑';
    }
    document.querySelectorAll('[data-watch-symbol]').forEach(item => {
      item.classList.toggle('selected', item.dataset.watchSymbol === symbol);
    });
  }


  // ═══════════════════════════════════════
  // FEATURED · 重點關注
  // ═══════════════════════════════════════
  function renderFeatured({ loading = false } = {}) {
    const container = document.getElementById('featured-row');
    if (!container) return;
    const featured = ['0050.TW', '2330.TW'];
    const quotes = window._featuredQuotes || window._watchlistQuotes || [];
    const data = featured.map(symbol => quotes.find(q => q.symbol === symbol)
      || {symbol,name:symbol === '0050.TW' ? '元大台灣50' : '台積電'});

    container.innerHTML = data.map(q => {
      const hasData = isFiniteValue(q.price) && isFiniteValue(q.changePct)
        && (typeof DataService === 'undefined' || DataService.isFreshRecord(q,'TW'));
      const closed = hasData && typeof DataService !== 'undefined' && !DataService.isMarketOpen('TW');
      const cls = chgClass(q.changePct);
      const arrow = chgArrow(q.changePct);
      const sym = q.symbol.replace('.TW', '');
      return `
      <div class="featured-card" data-state="${hasData ? 'available' : loading ? 'loading' : 'unavailable'}" aria-busy="${!hasData && loading}">
        <div class="featured-sym">${sym}</div>
        <div class="featured-name">${escapeHtml(q.name || '')}</div>
        <div class="featured-price ${hasData ? cls : ''}" data-sym="${q.symbol}" title="${q.priceType === 'indicative' ? '≈ 代表買一／賣一中間報價，非最後成交價' : ''}">${hasData ? (q.priceType === 'indicative' ? '≈' : '') + Number(q.price).toFixed(2) : '--'}</div>
        <div class="featured-chg ${hasData ? cls : ''}">${hasData ? arrow + ' ' + Math.abs(q.change || 0).toFixed(2) + ' (' + Math.abs(q.changePct).toFixed(2) + '%)' : loading ? '載入中…' : '暫時無法取得'}</div>
        <div class="featured-meta">${hasData ? escapeHtml((closed ? '最近收盤 · ' : '') + quoteMeta(q)) : loading ? '正在取得有效行情' : '本次請求已完成，尚無有效行情；可按更新行情重試'}</div>
      </div>`;
    }).join('');

    setTimeout(() => {
      data.forEach(q => {
        const el = container.querySelector('.featured-price[data-sym="' + q.symbol + '"]');
        flashPrice(el, 'feat_'+q.symbol, q.price);
      });
    }, 50);
  }


  // ═══════════════════════════════════════
  // TECHNICAL INDICATORS
  // ═══════════════════════════════════════
  let indicatorChartData = null;
  let indicatorChartZone = 'Asia/Taipei';
  let indicatorChartObserver = null;
  let indicatorChartSymbol = null;

  function drawIndicatorChart() {
    const chart = document.getElementById('ind-chart');
    if (!chart || !indicatorChartData) return;
    const width = Math.max(1, Math.round(chart.getBoundingClientRect().width));
    chart.setAttribute('viewBox', `0 0 ${width} 150`);
    chart.innerHTML = renderSVGChart(indicatorChartData, width, 150, indicatorChartZone);
  }

  function renderIndicators(indData) {
    const grid = document.getElementById('ind-grid');
    const chart = document.getElementById('ind-chart');
    const label = document.getElementById('ind-label');

    if (indData && label) {
      label.textContent = `TECHNICAL · 技術指標 · ${indData.symbol.replace('.TW', '')}`;
    }

    if (grid && indData?.indicators) {
      const priorDetails=grid.querySelector?.('.indicator-details');
      const keepDetailsOpen=priorDetails?.dataset?.symbol===indData.symbol && priorDetails.open;
      const lag = Number(indData.historyMeta?.lagSessions) || 0;
      const historical = lag > 0 || Boolean(indData.historyMeta?.historical);
      const historicalDate = new Intl.DateTimeFormat('zh-TW',{timeZone:/\.TW$/i.test(indData.symbol)?'Asia/Taipei':'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(indData.asOf));
      const reason = indData.historyMeta?.historicalReason || `日線落後 ${lag} 個交易日，方向訊號暫停。`;
      const overview = historical
        ? `<div class="indicator-warning" role="status"><strong>歷史數值 · 截至 ${escapeHtml(historicalDate)}</strong><span>${escapeHtml(reason)} 摘要判斷暫停。</span></div>`
        : `<div class="daily-overview"><span class="session-timeline">日線觀察｜截至 ${escapeHtml(historicalDate)} 完整收盤 · 不含夜盤行情</span><strong>${escapeHtml(indData.summary?.headline || '摘要資料不足，請查看各項指標')}</strong><span>${escapeHtml(indData.summary?.volume || '量能未納入摘要')}</span><small>描述已完成日線，不構成買賣建議或開盤預測。</small></div>`;
      grid.innerHTML = overview + indData.indicators.map(ind => `
        <div class="ind-cell">
          <div class="ind-name">${ind.name}</div>
          <div class="ind-val ${historical ? 'historical' : ind.color}">${ind.value}</div>
          <div class="ind-sig ${historical ? 'historical' : ind.color}">${historical ? '歷史數值 · 訊號暫停' : ind.signal}</div>
        </div>
      `).join('');
      const status = document.createElement('div');
      status.className = 'indicator-source';
      const zone = String(indData.symbol || '').endsWith('.TW') ? 'Asia/Taipei' : 'America/New_York';
      const asDate = time => new Intl.DateTimeFormat('zh-TW', {
        timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit',
      }).format(new Date(time));
      const asTime = time => new Intl.DateTimeFormat('zh-TW', {
        timeZone:'Asia/Taipei', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false,
      }).format(new Date(time));
      const generatedAt = Date.parse(indData.historyMeta?.generatedAt || '');
      const visible = '技術指標截至 ' + asDate(indData.asOf) + ' 完整日線'
        + (Number.isFinite(generatedAt) ? ' · 資料取得 ' + asTime(generatedAt) + '（台北時間）' : ' · 資料取得時間不明')
        + (indData.historyMeta?.excludedIncomplete ? ' · 盤中日線未納入' : '')
        + (indData.historyMeta?.delivery === 'stale-kv' ? ' · 更新失敗，使用快取' : '')
        + (indData.historyMeta?.volumeWarning ? ' · '+indData.historyMeta.volumeWarning : '');
      const details=[
        indData.summary?.explanation,
        '日線日期依'+(zone === 'Asia/Taipei' ? '台灣' : '美東')+'交易日；資料取得時間統一使用台北時間',
        '價格來源：'+(indData.historyMeta?.source || '來源未確認'),
        indData.historyMeta?.volumeSource === 'TWSE 全市場成交股數'
          ? '成交量與20日均量均採 TWSE 全市場成交股數（含零股、盤後與鉅額）'
          : '成交量及均量採同一 Yahoo 日線口徑，不等同交易所全市場日報總量',
        indData.historyMeta?.rejectedRows ? '已排除異常日線 '+indData.historyMeta.rejectedRows+' 筆' : null,
        indData.historyMeta?.repairedDates?.length ? '官方補齊 '+indData.historyMeta.repairedDates.join('、')+'，已核對價格基準' : null,
      ].filter(Boolean);
      status.innerHTML=`<div class="indicator-summary" role="status">${escapeHtml(visible)}</div>
        <details class="indicator-details" data-symbol="${escapeHtml(indData.symbol)}" ${keepDetailsOpen?'open':''}>
          <summary>資料來源與計算說明</summary>
          <div class="indicator-detail-body">${details.map(line=>`<p>${escapeHtml(line)}</p>`).join('')}</div>
        </details>`;
      grid.appendChild(status);
    }

    if (chart && indData?.chartData) {
      indicatorChartData = indData.chartData;
      indicatorChartZone = String(indData.symbol).endsWith('.TW') ? 'Asia/Taipei' : 'America/New_York';
      const changed = indicatorChartSymbol !== indData.symbol;
      indicatorChartSymbol = indData.symbol;
      drawIndicatorChart();
      if (changed) queueTrace(chart);
      if (!indicatorChartObserver && typeof ResizeObserver !== 'undefined') {
        indicatorChartObserver = new ResizeObserver(() => {
          if (Math.round(chart.getBoundingClientRect().width) !== chart.viewBox.baseVal.width) drawIndicatorChart();
        });
        indicatorChartObserver.observe(chart);
      }
      const detail = document.getElementById('chart-detail');
      if (detail) detail.textContent = '指向或點選走勢查看還原價格；鍵盤可用左右方向鍵。';
    }
  }

  function renderSVGChart(data, w, h, timeZone = 'Asia/Taipei') {
    if (!data || data.length < 2) return '';

    const closes = data.map(d => d.close);
    const min = Math.min(...closes) * 0.995;
    const max = Math.max(...closes) * 1.005;
    const range = max - min || 1;
    const plotWidth = Math.max(1, w - 54);
    const bottom = h - 22;
    const stepX = plotWidth / (closes.length - 1);

    const coordinates = closes.map((c, i) => {
      const x = (i * stepX).toFixed(1);
      const y = (bottom - ((c - min) / range) * (bottom - 20)).toFixed(1);
      return {x, y};
    });
    const points = coordinates.map(({x, y}) => `${x},${y}`).join(' ');
    const areaPts = `0,${bottom} ${points} ${plotWidth},${bottom}`;

    const color = closes[closes.length - 1] >= closes[0] ? '#ff3d1a' : '#cc1133';
    const targets = data.map((row, i) => {
      const date = new Date(row.time).toLocaleDateString('zh-TW', {timeZone});
      const value = key => Number(row[key]).toFixed(2);
      const label = `${date} · 還原價格 開 ${value('open')} 高 ${value('high')} 低 ${value('low')} 收 ${value('close')}`;
      const left = Math.max(0, (i-.5)*stepX);
      const right = Math.min(plotWidth, (i+.5)*stepX);
      const {x, y} = coordinates[i];
      return `<rect class="chart-hit" data-x="${x}" data-y="${y}" data-chart-detail="${label}" role="button" aria-label="${label}" tabindex="${i === data.length-1 ? 0 : -1}" x="${left}" y="15" width="${right-left}" height="${bottom-15}"><title>${label}</title></rect>`;
    }).join('');
    const ticks = [0,.5,1].map(f => {
      const y = bottom - f*(bottom-20);
      return `<line x1="0" x2="${plotWidth}" y1="${y}" y2="${y}" stroke="#343b45" stroke-dasharray="3 4"/><text x="${plotWidth+5}" y="${y+4}" fill="#adb5c1" font-size="11">${(min+f*range).toFixed(2)}</text>`;
    }).join('');
    const dateLabel = row => new Intl.DateTimeFormat('zh-TW',{timeZone,month:'2-digit',day:'2-digit'}).format(new Date(row.time));

    return `
    <defs>
      <linearGradient id="icg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity=".3"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient>
    </defs>
    ${ticks}
    <g class="market-plot">
    <path fill="url(#icg)" d="M${areaPts}"/>
    <polyline fill="none" stroke="${color}" stroke-width="2" points="${points}"/>
    <circle cx="${plotWidth}" cy="${coordinates.at(-1).y}" r="3" fill="${color}"/>
    </g>
    <g class="chart-cursor" aria-hidden="true" visibility="hidden" pointer-events="none">
      <line y1="15" y2="${bottom}"/>
      <line x1="0" x2="${plotWidth}"/>
      <circle class="cursor-halo" r="8"/>
      <circle r="3.5" fill="var(--gold)" stroke="var(--panel)" stroke-width="1.5"/>
    </g>
    <text x="0" y="11" fill="#adb5c1" font-size="10">還原日線 · 價格刻度</text>
    <text x="0" y="${h-4}" fill="#adb5c1" font-size="11">${dateLabel(data[0])}</text>
    <text x="${plotWidth}" y="${h-4}" text-anchor="end" fill="#adb5c1" font-size="11">${dateLabel(data.at(-1))}</text>${targets}`;
  }

  // ═══════════════════════════════════════
  // NEWS FEED
  // ═══════════════════════════════════════
  let lastNewsItems = [];
  let relatedNewsOnly = false;
  function setNewsRelatedOnly(value) {
    relatedNewsOnly = Boolean(value);
    renderNews(lastNewsItems);
  }
  function renderNews(newsItems) {
    if (Array.isArray(newsItems)) lastNewsItems = newsItems;
    const container = document.getElementById('news-feed');
    if (!container) return;
    const newsStatus = document.getElementById('news-status');
    if (newsStatus) {
      const meta = newsItems?.meta || {};
      const acquired = Date.parse(meta.generatedAt || '');
      const time = Number.isFinite(acquired) ? new Intl.DateTimeFormat('zh-TW', {timeZone:'Asia/Taipei',
        month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(acquired)) : '時間未確認';
      const backup = ['static','memory','stale-kv'].includes(meta.delivery);
      newsStatus.textContent = newsItems?.length ? `${backup ? '備援新聞' : '來源新聞'} · 取得 ${time}${meta.failedSources?.length ? ' · 部分來源暫時無法更新' : ''} · 各則標示原始發布時間`
        : '新聞目前無法取得；不顯示超過 72 小時或發布時間不明的資料。';
    }
    if (!Array.isArray(newsItems) || newsItems.length === 0) {
      container.innerHTML = '<div class="loading-indicator" style="grid-column:1/-1">⚠ CURRENT NEWS UNAVAILABLE · 未顯示舊新聞</div>';
      return;
    }

    const safeHttpUrl = value => {
      try {
        const url = new URL(String(value || ''));
        return ['http:', 'https:'].includes(url.protocol) ? escapeHtml(url.href) : '';
      } catch(e) { return ''; }
    };

    newsItems = typeof NewsService !== 'undefined'
      ? NewsService.prepareNews(newsItems, typeof window !== 'undefined' ? window._watchlistQuotes || [] : [])
      : [...newsItems].sort((a, b) => Number(b.publishedAt || 0) - Number(a.publishedAt || 0));
    if (relatedNewsOnly) newsItems = newsItems.filter(item => item.related);
    if (!newsItems.length) {
      container.innerHTML = '<div class="news-empty" role="status">目前沒有符合自選股的新聞，可關閉篩選查看市場情報。</div>';
      return;
    }
    const renderItems = (items) => items.map(n => {
      const link = safeHttpUrl(n.link);
      const headline = escapeHtml(n.headline);
      const region = ['TW', 'US', 'INTL', 'CRYPTO'].includes(n.region) ? n.region : 'INTL';
      const regionLabel = { TW:'台股', US:'美股', INTL:'綜合', CRYPTO:'加密' }[region];
      const publishedAt = Number(n.publishedAt);
      const publishedText = Number.isFinite(publishedAt) && publishedAt > 0
        ? new Intl.DateTimeFormat('zh-TW', { timeZone:'Asia/Taipei', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false }).format(new Date(publishedAt))
        : n.time || '--';
      const headlineHtml = link
        ? `<a class="n-headline" href="${link}" target="_blank" rel="noopener noreferrer">${headline}<span class="news-out" aria-hidden="true">↗</span></a>`
        : `<span class="n-headline">${headline}</span>`;
      return `
      <div class="news-item">
        <div class="n-tag ${region === 'TW' ? 'tw' : region === 'US' ? 'us' : 'macro'}" title="依標題與專屬新聞來源分類">${regionLabel}</div>
        <div>
          ${headlineHtml}
          <div class="n-meta">
            <span>${escapeHtml(n.source)}</span><span>${escapeHtml(publishedText)}</span>
          </div>
        </div>
      </div>`;
    }).join('');

    const group = (title, rows) => {
      if (!rows.length) return '';
      rows.sort((a,b)=>Number(b.publishedAt||0)-Number(a.publishedAt||0));
      return `<section class="news-group"><h3>${title}<small>${rows.length} 則</small></h3>
        <div class="news-list">${renderItems(rows)}</div></section>`;
    };
    container.innerHTML = group('自選相關', newsItems.filter(n=>n.related))
      + group('其他市場動態', newsItems.filter(n=>!n.related));
  }


  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // ═══════════════════════════════════════
  // TOAST
  // ═══════════════════════════════════════
  function showToast(msg, type = 'info') {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = msg;
    toast.setAttribute('role','status');
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity .3s';
      setTimeout(() => toast.remove(), 300);
    }, 2500);
  }

  // ═══════════════════════════════════════
  // LOADING & ERROR STATES
  // ═══════════════════════════════════════
  function setLoading(elementId, isLoading) {
    const el = document.getElementById(elementId);
    if (!el) return;
    if (isLoading) {
      el.classList.add('data-stale');
    } else {
      el.classList.remove('data-stale');
    }
  }

  function showError(elementId, msg) {
    const el = document.getElementById(elementId);
    if (!el) return;
    el.innerHTML = `<div class="error-badge">⚠ ${msg}</div>`;
  }

  // ═══════════════════════════════════════
  // REFRESH BUTTON
  // ═══════════════════════════════════════
  function setRefreshing(isRefreshing, manual = true) {
    const btn = document.getElementById('refresh-btn');
    const lbl = document.getElementById('last-updated');
    const output = document.getElementById('refresh-result');
    if (isRefreshing && manual && output) {
      output.textContent='正在檢查行情來源…';
      if (output.dataset) output.dataset.state='loading';
    }
    if (btn) {
      if (isRefreshing) btn.classList.add('spinning');
      else btn.classList.remove('spinning');
      btn.disabled = isRefreshing;
      btn.setAttribute('aria-busy', String(isRefreshing));
      btn.innerHTML = isRefreshing ? '<span aria-hidden="true">⟳</span> 更新中…' : '<span aria-hidden="true">⟳</span> 更新行情';
    }
    if (lbl && isRefreshing && /--:--|^UPDATED|^(DATA|QUOTES) UNAVAILABLE|^CONNECTING/.test(lbl.textContent)) {
      lbl.textContent = 'REFRESHING...';
    }
  }

  function refreshResult({fresh,total,cached,changed,failed,closed}) {
    const warning = fresh < total || cached || failed;
    const message = fresh === 0 ? '更新失敗，暫無有效行情，請稍後重試。'
      : warning ? `部分更新完成：${fresh}/${total} 筆有效行情${cached ? '，含備援資料' : ''}。`
      : changed ? `更新完成：已取得新的報價資料（${fresh}/${total} 筆有效行情）。`
      : closed ? '目前非台美股正常交易時段，正常盤報價保留最近收盤；美股盤前／盤後另見美股區。'
      : '已檢查：來源暫無新的報價。';
    const output = document.getElementById('refresh-result');
    if (output) {
      const checkedAt=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date());
      output.textContent=`檢查時間 ${checkedAt}（台北）｜${fresh}/${total} 筆有效行情 · ${message} 此時間不是報價成交時間；新聞與技術指標另行更新。`;
      if (output.dataset) output.dataset.state=fresh===0?'error':warning?'warning':'success';
    }
    showToast(message,warning || fresh === 0 ? 'warn' : 'info');
    return message;
  }

  function setConnecting() {
    const lbl = document.getElementById('last-updated');
    const sysOrb = document.getElementById('sysOrb');
    const sysLabel = document.getElementById('sysLabel');
    const tickerMode = document.getElementById('ticker-mode-label');
    const nightOrb = document.getElementById('nightOrb');
    const nightLabel = document.getElementById('nightLabel');
    if (lbl) {
      lbl.textContent = 'CONNECTING MARKET DATA...';
      lbl.title = '正在連線至行情服務';
    }
    if (sysOrb) sysOrb.className = 'status-orb pre';
    if (sysLabel) sysLabel.textContent = 'QUOTES CONNECTING';
    if (nightOrb) nightOrb.className = 'status-orb pre';
    if (nightLabel) nightLabel.textContent = 'NIGHT CHECK';
    if (tickerMode) tickerMode.textContent = '◌ CONNECTING';
  }

  function setDataStatus({ fresh, total, oldestAsOf, twAsOf, usAsOf, mode = 'live', indicative = 0, twCached = mode === 'cache', usCached = mode === 'cache' }) {
    const lbl = document.getElementById('last-updated');
    const sysOrb = document.getElementById('sysOrb');
    const sysLabel = document.getElementById('sysLabel');
    const tickerMode = document.getElementById('ticker-mode-label');
    const asOf = isFiniteValue(oldestAsOf) ? Number(oldestAsOf) : null;
    const formatTime = value => isFiniteValue(value)
      ? new Intl.DateTimeFormat('zh-TW', { timeZone:'Asia/Taipei', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false }).format(new Date(Number(value)))
      : null;
    const regionalState = (region, time) => {
      if (!isFiniteValue(time)) return '無資料';
      const cached = region === 'TW' ? twCached : usCached;
      if (typeof DataService !== 'undefined' && !DataService.isMarketOpen(region)) return cached ? '最近收盤・快取' : '最近收盤';
      if (cached) return '快取';
      return region === 'US' ? '延遲行情' : Date.now() - Number(time) > 120000 ? '行情延遲' : '盤中行情';
    };
    const regionalText = [
      formatTime(twAsOf) ? `台股 ${regionalState('TW',twAsOf)} ${formatTime(twAsOf)}` : null,
      formatTime(usAsOf) ? `美股 ${regionalState('US',usAsOf)} ${formatTime(usAsOf)}` : null,
    ].filter(Boolean).join(' · ') || formatTime(asOf) || '--:--:--';
    const complete = fresh === total && total > 0;

    if (lbl) {
      const prefix = mode === 'cache' ? 'CACHED QUOTES' : 'QUOTES';
      lbl.textContent = fresh > 0 ? `${prefix} ${regionalText} · ${fresh}/${total}${indicative ? ` · ≈${indicative}` : ''}` : 'QUOTES UNAVAILABLE';
      lbl.title = '這是行情來源時間，不是頁面重新整理時間';
    }
    if (sysOrb) sysOrb.className = `status-orb ${complete && mode === 'live' ? 'live' : fresh > 0 ? 'pre' : 'off'}`;
    if (sysLabel) {
      sysLabel.textContent = mode === 'cache' && fresh > 0
        ? 'QUOTES CACHED'
        : complete ? '行情齊全' : fresh > 0 ? '部分行情缺漏' : '行情無法取得';
    }
    if (tickerMode) {
      tickerMode.textContent = mode === 'cache' && fresh > 0
        ? '◈ CACHED'
        : !fresh ? '⚠ OFFLINE' : fresh < total ? '⚠ PARTIAL' : indicative ? '≈ QUOTE' : '⬡ QUOTES';
    }
  }

  function setNightStatus(data) {
    const orb = document.getElementById('nightOrb');
    const label = document.getElementById('nightLabel');
    if (!orb || !label) return;
    if (!data) {
      orb.className = 'status-orb off';
      label.textContent = 'NIGHT OFFLINE';
    } else if (data.calendarUnverified) {
      orb.className = 'status-orb pre';
      label.textContent = 'NIGHT CHECK';
    } else if (data.stale) {
      orb.className = 'status-orb off';
      label.textContent = 'NIGHT STALE';
    } else if (data.delayed || data.warning || data.delivery === 'stale-kv') {
      orb.className = 'status-orb pre';
      label.textContent = data.delayed ? 'NIGHT DELAYED' : 'NIGHT CACHED';
    } else if (data.status === 'open') {
      orb.className = 'status-orb live';
      label.textContent = 'NIGHT LIVE';
    } else {
      orb.className = 'status-orb off';
      label.textContent = 'NIGHT CLOSED';
    }
  }

  // ═══════════════════════════════════════
  // INDICATOR LOAD PROMPT
  // ═══════════════════════════════════════
  function showIndicatorLoading(symbol, automatic = false) {
    const grid = document.getElementById('ind-grid');
    if (!grid) return;
    const symName = symbol.replace('.TW', '');
    grid.innerHTML = `
      <div class="ind-cell" style="grid-column:1/-1;text-align:center;padding:20px">
        <div style="color:var(--gold);font-size:13px;margin-bottom:8px">📊 技術指標 · ${symName}</div>
        <div class="loading-indicator">${automatic ? 'AUTO LOADING' : 'LOADING'} INDICATORS...</div>
        <div style="color:var(--dim);font-size:10px;margin-top:6px">行情顯示不受影響</div>
      </div>`;
  }

  function showIndicatorPrompt(symbol, message = '自動載入失敗') {
    const grid = document.getElementById('ind-grid');
    if (!grid) return;
    const symName = symbol.replace('.TW', '');
    indicatorChartSymbol = null;
    indicatorChartData = null;
    const chart = document.getElementById('ind-chart');
    if (chart) {
      plotObserver?.unobserve(chart);
      chart.innerHTML = '';
    }
    const detail = document.getElementById('chart-detail');
    if (detail) detail.textContent = '資料完整後將自動恢復圖表與指標。';
    const label = document.getElementById('ind-label');
    if (label) label.textContent = `TECHNICAL · 技術指標 · ${symName}`;
    grid.innerHTML = `
      <div class="ind-cell" style="grid-column:1/-1;text-align:center;padding:20px">
        <div style="color:var(--warn);font-size:13px;margin-bottom:8px">⚠ 技術指標 · ${symName}</div>
        <div role="status" style="color:var(--text-mid);font-size:13px;line-height:1.7;margin-bottom:12px">${escapeHtml(message)}</div>
        <button onclick="App.updateIndicators('${symbol}')" 
          style="background:rgba(255,119,68,0.12);border:1px solid var(--arc);color:var(--arc);
          padding:6px 20px;font-family:inherit;font-size:12px;cursor:pointer;letter-spacing:1px">
          🔄 重新載入
        </button>
      </div>`;
  }

  // ═══════════════════════════════════════
  // Public API
  // ═══════════════════════════════════════
  return {
    // Rendering
    renderIndexCards,
    renderIndexSparklines,
    renderNightMarket,
    renderTicker,
    renderWatchlist,
    setWatchlistActiveSymbol,
    renderFeatured,
    renderIndicators,
    renderNews,
    setNewsRelatedOnly,
    refreshResult,
    renderSVGChart,

    showIndicatorLoading,
    showIndicatorPrompt,

    // Utilities
    showToast,
    setLoading,
    showError,
    setRefreshing,
    setConnecting,
    setDataStatus,

    // Helpers
    chgClass,
    chgArrow,
    pctStr,
    fmtPrice,
    fmtCurrency,
  };
})();
