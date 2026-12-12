// All percentages are regular-session changes. The watchlist is the universe.
globalThis.MarketOverview = (() => {
  const sectors = [
    ['AI 應用與基建',['MSFT','GOOGL','AMZN','META','ORCL','PLTR','ANET','VRT']],
    ['半導體',['NVDA','TSM','AMD','AVGO','MU','ASML']],
  ];
  const benchmarks = [['^DJI','道瓊'],['^GSPC','S&P 500'],['^IXIC','NASDAQ'],['^SOX','費半']];
  const sign = n => n>0 ? 'up' : n<0 ? 'dn' : 'flat';
  const pct = n => Number.isFinite(n) ? (n>0?'+':'')+n.toFixed(2)+'%' : '待確認';
  const symbol = q => q.symbol.replace(/\.TW$/,'');
  const time = q => new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(q.asOf));
  const value = n => '<b class="'+sign(n)+'">'+pct(n)+'</b>';
  const positive = n => Number.isFinite(n) && n>0;
  const usable = q => q && /^[A-Z0-9.^-]{1,20}$/.test(q.symbol) && positive(q.price)
    && positive(q.asOf) && q.priceType!=='indicative' && DataService.isFreshRecord(q,q.region);
  const valid = q => usable(q) && Number.isFinite(q.changePct)
    && (!positive(q.prevClose) || Math.abs((q.price/q.prevClose-1)*100-q.changePct)<.011);
  function breadth(rows) {
    const sorted=rows.filter(valid).sort((a,b)=>b.changePct-a.changePct);
    const up=sorted.filter(q=>q.changePct>0).length;
    const down=sorted.filter(q=>q.changePct<0).length;
    const count=sorted.length;
    const extreme=q=>sorted.filter(r=>r.changePct===q.changePct).map(symbol).join('、');
    const ranked=count>1 && count===rows.length && sorted[0].changePct!==sorted.at(-1).changePct;
    return {count,total:rows.length,up,down,flat:count-up-down,
      strongest:ranked?extreme(sorted[0]):null,weakest:ranked?extreme(sorted.at(-1)):null,
      first:sorted[0]?.changePct,last:sorted.at(-1)?.changePct};
  }
  function adr(tw,us,fx,now=Date.now()) {
    if(!usable(tw)||!usable(us)||tw.symbol!=='2330.TW'||us.symbol!=='TSM'
      ||tw.priceType!=='trade'||us.priceType!=='trade'||tw.currency!=='TWD'||us.currency!=='USD'
      ||!/^\d{4}-\d{2}-\d{2}$/.test(fx?.day)||fx?.pair!=='USD/TWD'||fx.source!=='CBC'||!positive(fx.rate)||fx.rate<10||fx.rate>100) return null;
    const local=new Date(now+8*3600000);
    const today=Date.parse(local.toISOString().slice(0,10));
    // CBC publishes between 16:00 and 17:00. Before then allow the preceding business day.
    const expected=MarketCalendar.latestSession('TW',today,local.getUTCHours()>=17?540:0);
    const day=Date.parse(fx.day);
    if(!Number.isFinite(expected)||!Number.isFinite(day)||day<expected||day>today||
      (day!==expected && (day!==today||local.getUTCHours()<16||!MarketCalendar.tradingDay('TW',day)))) return null;
    const price=us.price*fx.rate/5;
    return {price,premium:(price/tw.price-1)*100};
  }
  function market(label,rows) {
    const b=breadth(rows);
    const counts=b.count?`<span class="up">漲 ${b.up}</span> <span>平 ${b.flat}</span> <span class="dn">跌 ${b.down}</span>`:'待確認';
    const bar=b.count?`<div class="breadth-track" aria-hidden="true"><i style="width:${100*b.up/b.count}%"></i><i style="width:${100*b.down/b.count}%"></i></div>`:'';
    const ranks=b.strongest?`<div class="ov-line">最強 <strong>${b.strongest}</strong>${value(b.first)}</div>
      <div class="ov-line">最弱 <strong>${b.weakest}</strong>${value(b.last)}</div>`
      :b.count===b.total&&b.count>1?'全部同幅，無強弱之分':'排名待確認';
    return `<article><h3>${label}自選 <small>${b.count} / ${b.total} 檔</small></h3>
      <div class="ov-counts">${counts}</div>${bar}${ranks}</article>`;
  }
  function build(watch,indexes,extra) {
    const us=watch.filter(q=>q.region==='US'),tw=watch.filter(q=>q.region==='TW');
    const sectorsView=sectors.map(([label,codes])=>{
      const members=us.filter(q=>codes.includes(q.symbol)),included=members.filter(valid);
      const avg=included.length && included.length===members.length ?
        included.reduce((sum,q)=>sum+q.changePct,0)/included.length:null;
      return {line:`<div class="ov-line">${label} <small>${included.length}/${members.length}</small>${value(avg)}</div>`,
        note:label+' · '+(members.map(symbol).join('、')||'自選內無成分股')};
    });
    const readings=benchmarks.map(([code,name])=>{
      const q=code==='^DJI'?extra?.dow:indexes.find(x=>x.symbol===code);
      return [name,q?.symbol===code && q.region==='US' && valid(q)?q.changePct:null];
    });
    const directions=new Set(readings.map(([,n])=>sign(n)));
    const verdict=readings.some(([,n])=>n===null)?'待確認':directions.size>1?'方向分歧':
      ({up:'同步上漲',dn:'同步下跌',flat:'全數持平'})[sign(readings[0][1])];
    const tai=tw.find(q=>q.symbol==='2330.TW'),tsm=us.find(q=>q.symbol==='TSM'),fx=extra?.fx;
    const cross=adr(tai,tsm,fx);
    const snapshot=[...tw,...us,...indexes,extra?.dow].some(q=>q?.deliveryMode==='cache');
    return {
      cards:market('台股',tw)+market('美股',us)+
        `<article><h3>美股主題 <small>等權平均</small></h3>${sectorsView.map(s=>s.line).join('')}<small>依自選成分計算</small></article>
        <article><h3>美股四指數 <em>${verdict}</em></h3><div class="ov-indices">${readings.map(([name,n])=>`<span>${name}${value(n)}</span>`).join('')}</div></article>
        <article class="ov-adr"><h3>台積電 ADR <small>非同步</small></h3>${cross?
          `<div class="ov-premium">${cross.premium>0?'溢價':cross.premium<0?'折價':'平價'} ${value(cross.premium)}</div>折合 NT$ ${cross.price.toFixed(2)}／股<br><small>央行 ${fx.day.slice(5)} · ${fx.rate.toFixed(3)}</small>`:
          '<strong>價差待確認</strong><br><small>需兩地成交價與有效匯率</small>'}</article>`,
      note:sectorsView.map(s=>s.note).join(' ｜ '),
      basis:cross?`台積電 ADR 美金 ${tsm.price.toFixed(2)}（${time(tsm)}）× 匯率 ${fx.rate.toFixed(3)} ÷ 5，相對台股 ${tai.price.toFixed(2)} 元（${time(tai)}）。時間均為台北時間。`:
        '需在自選中保留 TSM 與 2330，兩地報價或匯率缺失、過期時不換算。',
      state:(snapshot?'含快取 · ':'')+'自選範圍 · '+(DataService.isMarketOpen('TW')?'台股盤中':'台股最近收盤')+' / '+(DataService.isMarketOpen('US')?'美股延遲':'美股最近收盤'),
    };
  }

  let current,extra,request;
  function render(watch,indexes) {
    const root=document.getElementById('overview-cards');
    if (!root) return;
    current={watch,indexes,cards:current?.cards};
    const view=build(watch,indexes,extra);
    if(current.cards!==view.cards) root.innerHTML=view.cards;
    current.cards=view.cards;
    for(const key of ['state','note','basis']) document.getElementById('overview-'+key).textContent=view[key];
  }
  function refresh() {
    if (request) return request;
    request=fetch(CONFIG.MARKET_API+'/api/overview',{cache:'no-store',signal:requestTimeoutSignal(10000)})
      .then(r=>r.ok?r.json():null).then(data=>{extra=data?.schemaVersion===1?data:null;})
      .catch(()=>{extra=null;}).finally(()=>{
        request=null;
        if(current) render(current.watch,current.indexes);
      });
    return request;
  }
  return {refresh,render,build,breadth,adr};
})();
