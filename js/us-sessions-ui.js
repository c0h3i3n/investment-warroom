// An independent request path: extended-hours data never blocks the main dashboard.
const UsSessionsUI = (() => {
  const S=UsMarketSessions;
  let snapshot=null,selected='',generation=0,loading=false,failed=false,started=false;
  let inFlight = null;
  const expandedSessions = new Set();
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=time=>new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(time));
  const et=time=>new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(time));
  function syncSymbols() {
    const select=document.getElementById('us-session-symbol');
    if(!select) return false;
    const watch=Array.isArray(window._watchlistQuotes)?window._watchlistQuotes:CONFIG.DEFAULT_WATCHLIST;
    const items=watch.filter(item=>item.region==='US'&&S.validSymbol(item.symbol));
    const signature=items.map(item=>item.symbol+':'+item.name).join('|');
    if(select.dataset.options!==signature) {
      select.replaceChildren(...items.map(item=>{const option=document.createElement('option');option.value=item.symbol;option.textContent=`${item.symbol} · ${item.name||item.symbol}`;return option;}));
      select.dataset.options=signature;
    }
    const previous=selected;
    if(!items.some(item=>item.symbol===selected)) selected=items.find(item=>item.symbol==='NVDA')?.symbol||items[0]?.symbol||'';
    select.value=selected;
    select.disabled=!selected;
    if(previous!==selected) {snapshot=null;generation++;}
    return previous!==selected;
  }
  const phaseArt={
    pre:'<g class="dawn"><path d="M6 15a6 6 0 0 1 12 0M12 3v3M3 7l2 2m16-2-2 2"/></g><path d="M2 16h20M6 20h12"/>',
    regular:'<circle cx="12" cy="12" r="5"/><path class="sun-rays" d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>',
    post:'<path d="M10 3a9 9 0 1 0 11 11A8 8 0 0 1 10 3Z"/><path class="evening-star" d="M18 2v6m-3-3h6"/>',
  };
  function render() {
    const container=document.getElementById('us-session-cards');
    if(!container) return;
    const now=Date.now(),clock=S.context(now);
    const age=now-Date.parse(snapshot?.generatedAt||'');
    // Match the acquisition-time tolerance used when accepting a response; quote times remain strict.
    const usable=snapshot?.symbol===selected&&age>=-60000&&age<=(clock.phase==='closed'?4*86400000:15*60000);
    const data=S.view(usable?snapshot:null,now);
    document.getElementById('us-session-phase').textContent=`目前美東時段：${S.names[data.phase]}`;
    document.getElementById('us-session-date').textContent=`美東交易日 ${data.sessionDay}${data.phase==='closed'?' · 最近交易日':''}${data.earlyClose?' · 提早收盤日':''} · 下列時間為台北時間`;
    const labels={upcoming:'尚未開始',unavailable:'尚無有效資料',ended:'時段已結束',delayed:'資料延遲',active:'延遲資料'};
    const focusedSession = document.activeElement?.dataset?.sessionToggle;
    container.innerHTML=['pre','regular','post'].map(key=>{
      const slot=data.slots[key],quote=slot.quote;
      const pct=slot.changePct,cls=pct>0?'up':pct<0?'down':'flat';
      const change=pct===null?'基準暫缺':`${pct>0?'▲':pct<0?'▼':'—'} ${Math.abs(pct).toFixed(2)}%`;
      const detail=quote?`${quote.kind==='regular-quote'?'正常盤報價時間':'分時資料時間'} ${fmt(quote.asOf)}`:loading?'正在取得此時段資料…':slot.state==='upcoming'?'此交易日時段尚未開始':'來源尚未提供此交易日的有效報價';
      const expanded = expandedSessions.has(key);
      return `<article class="us-session-card${data.phase===key?' current':''}" data-expanded="${expanded}">
        <div class="us-session-main">
          <div class="us-session-card-head"><h3><svg aria-hidden="true" class="phase-art ${key}" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round">${phaseArt[key]}</svg>${S.names[key]}</h3><span>${labels[slot.state]}</span><time class="slot-time">${quote?fmt(quote.asOf):"—"}</time></div>
          <div class="us-session-price">${quote?'$'+quote.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'--'}</div>
          <div class="us-session-change ${cls}${pct===null?' no-baseline':''}">
            ${quote?change:'—'}${pct===null?'':`<small class="us-session-brief-reference">${key==='post'?'較當日收盤':'較前收'}</small>`}
          </div>
          <button class="us-session-toggle" type="button" data-session-toggle="${key}" aria-expanded="${expanded}"
            aria-controls="us-session-detail-${key}" aria-label="美股${S.names[key]}報價詳情"></button>
        </div>
        <div class="us-session-detail" id="us-session-detail-${key}">
          <div class="us-session-reference">${key==='post'?'較當日正常盤收盤':'較前一交易日收盤'}</div>
          <div class="us-session-hours">美東 ${et(slot.start)}–${et(slot.end)}<br>台北 ${fmt(slot.start)}–${fmt(slot.end)}</div>
          <div class="us-session-source">${esc(detail)}</div>
          <div class="us-session-kind">${quote?.kind==='5m-close'?'5分鐘分時參考價，非逐筆成交價':key==='regular'?'正常交易時段報價':'延長交易時段'}</div>
        </div>
      </article>`;
    }).join('');
    if (['pre','regular','post'].includes(focusedSession)) {
      container.querySelector(`[data-session-toggle="${focusedSession}"]`)?.focus({preventScroll:true});
    }
    const output=document.getElementById('us-session-status');
    const warning=failed||snapshot?.warning;
    output.textContent=!selected?'自選股目前沒有美股，新增美股後即可查看。':loading?`正在取得 ${selected} 的美股時段資料…`
      :warning?'美股時段資料更新失敗；僅保留仍有效且已標示時間的資料，可重新整理此區。'
      :snapshot?`${selected} · Yahoo Finance · 資料取得 ${fmt(Date.parse(snapshot.generatedAt))}（台北時間）${snapshot.delivery==='cache'?' · 快取':''}`:'尚無可用的美股時段資料。';
    output.dataset.state=warning?'warning':loading?'loading':'ready';
    const button=document.getElementById('us-session-refresh');
    button.disabled=loading||!selected;button.textContent=loading?'更新中…':'更新美股';
  }
  async function refresh() {
    if(!started) return;
    syncSymbols();
    if(inFlight?.symbol===selected && inFlight.ticket===generation) return;
    const ticket=++generation,symbol=selected;
    inFlight={symbol,ticket};
    if(!symbol) {inFlight=null;loading=false;render();return;}
    loading=true;failed=false;render();
    try {
      const response=await fetch(`${CONFIG.MARKET_API.replace(/\/$/,'')}/api/us-sessions?symbol=${encodeURIComponent(symbol)}`,{
        cache:'no-store',headers:{Accept:'application/json'},signal:requestTimeoutSignal(12000)});
      if(!response.ok) throw new Error('US session service unavailable');
      const result=await response.json();
      if(result?.schemaVersion!==1||result.symbol!==symbol||!Number.isFinite(Date.parse(result.generatedAt))
        ||Date.parse(result.generatedAt)>Date.now()+60000||!result.sessions) throw new Error('Invalid US session data');
      if(ticket!==generation) return;
      snapshot=result;
    } catch {
      if(ticket!==generation) return;
      failed=true;
    } finally {
      if(inFlight?.ticket===ticket) inFlight=null;
      if(ticket===generation) {loading=false;render();}
    }
  }
  function selectSymbol(symbol) {
    syncSymbols();
    const select=document.getElementById('us-session-symbol');
    if(!S.validSymbol(symbol)||!Array.from(select.options).some(option=>option.value===symbol)) return false;
    selected=symbol;snapshot=null;
    refresh();
    return true;
  }
  function init() {
    const cards = document.getElementById('us-session-cards');
    if(!cards) return;
    started=true;
    cards.addEventListener('click',event=>{
      const toggle = event.target.closest('[data-session-toggle]');
      if (!toggle) return;
      const key = toggle.dataset.sessionToggle;
      const expanded = !expandedSessions.has(key);
      if (expanded) expandedSessions.add(key);
      else expandedSessions.delete(key);
      toggle.setAttribute('aria-expanded', String(expanded));
      const card = toggle.closest('.us-session-card');
      card.dataset.expanded = String(expanded);
      card.classList.toggle('opening', expanded);
    });
    document.getElementById('us-session-symbol').addEventListener('change',event=>selectSymbol(event.target.value));
    document.getElementById('watch-us-sessions-link')?.addEventListener('click',event=>{
      if(!selectSymbol(event.currentTarget.dataset.symbol)) event.preventDefault();
    });
    document.getElementById('us-session-refresh').addEventListener('click',refresh);
    refresh();
    setInterval(()=>{if(!document.hidden) refresh();},60000);
    setInterval(()=>{if(!document.hidden) render();},30000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden) refresh();});
  }
  document.addEventListener('DOMContentLoaded',init);
  return {refresh,syncSymbols};
})();
window.UsSessionsUI=UsSessionsUI;
