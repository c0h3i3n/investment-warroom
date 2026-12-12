// Progressive enhancement; stored display preferences never affect market data.
(() => {
  const toggle = document.getElementById('motion-toggle');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  let enabled = true;
  try { enabled = localStorage.getItem('warroom_motion') !== 'off'; } catch {}
  function setMotion() {
    const active = enabled && !reduced.matches;
    // Restoring effects must never replay a price change from an earlier update.
    if (active && root.dataset.motion === 'off') {
      document.querySelectorAll('.price-flash-up,.price-flash-dn').forEach(el =>
        el.classList.remove('price-flash-up','price-flash-dn'));
    }
    root.dataset.motion = active ? 'on' : 'off';
    toggle.hidden = false;
    toggle.setAttribute('aria-pressed',String(active));
    toggle.querySelector('span').textContent = active ? '動效開啟' : '動效關閉';
    toggle.title = reduced.matches ? '依系統設定減少動態效果' : active ? '關閉動效' : '開啟動效';
    toggle.disabled = reduced.matches;
    if (!active) {
      document.querySelectorAll('.motion-arrive,.spotlit').forEach(el =>
        el.classList.remove('motion-arrive','spotlit'));
    }
  }
  if (toggle) {
    setMotion();
    reduced.addEventListener?.('change',setMotion);
    toggle.addEventListener('click',()=>{
      enabled = !enabled;
      setMotion();
      try { localStorage.setItem('warroom_motion',enabled ? 'on' : 'off'); } catch {}
    });
  }

  // Run each entrance once, independent of periodic quote re-renders.
  const groupSelector = '.index-row,.featured-panel,.us-sessions-panel,#watch-section,#technical-section';
  const entrances = new WeakMap();
  function arrive(group) {
    if (!group || root.dataset.motion !== 'on') return;
    group.classList.add('motion-arrive');
    clearTimeout(entrances.get(group));
    entrances.set(group,setTimeout(()=>group.classList.remove('motion-arrive'),1000));
  }
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries=>{
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        arrive(entry.target);
        observer.unobserve(entry.target);
      }
    });
    document.querySelectorAll(groupSelector).forEach(el=>observer.observe(el));
  }
  document.getElementById('us-session-symbol')?.addEventListener('change',()=>{
    arrive(document.getElementById('us-sessions-section'));
  });
  document.querySelector('.quick-nav')?.addEventListener('click',event=>{
    const link=event.target.closest('a');
    if (link) arrive(document.getElementById(link.hash.slice(1)));
  });

  // Restrict pointer lighting to a single card. Touch taps fade on their own.
  const cards = '.idx-card,.featured-card,.us-session-card,.ind-cell,.watch-item';
  let activeCard, frame, tapTimeout;
  function clearLight() {
    cancelAnimationFrame(frame);
    activeCard?.classList.remove('spotlit');
    activeCard = null;
  }
  function light(event) {
    if (root.dataset.motion !== 'on') return;
    const next = event.target.closest(cards);
    if (activeCard !== next) clearLight();
    if (!next) return;
    activeCard = next;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(()=>{
      if (root.dataset.motion !== 'on' || !next.isConnected) return;
      const bounds = next.getBoundingClientRect();
      next.style.setProperty('--light-x',(event.clientX-bounds.left)+'px');
      next.style.setProperty('--light-y',(event.clientY-bounds.top)+'px');
      next.classList.add('spotlit');
    });
  }
  document.addEventListener('pointermove',event=>{
    if (event.pointerType === 'mouse') light(event);
  },{passive:true});
  document.addEventListener('pointerdown',event=>{
    if (event.pointerType === 'mouse') return;
    light(event);
    clearTimeout(tapTimeout);
    tapTimeout = setTimeout(clearLight,450);
  },{passive:true});
  document.documentElement.addEventListener('pointerleave',clearLight);
  window.addEventListener('blur',clearLight);

  const links=[...document.querySelectorAll('.quick-nav a')];
  const sections=links.map(link=>document.getElementById(link.hash.slice(1)));
  let queued=false;
  function locate() {
    queued=false;
    const nav=links[0]?.closest('nav');
    if (!nav?.offsetHeight) return;
    const threshold=Math.max(82,nav.offsetHeight+28); // Include the 70px anchor offset.
    let current=0;
    sections.forEach((section,i)=>{
      if (section && section.getBoundingClientRect().top<=threshold) current=i;
    });
    // A short feed can reach the bottom before its heading clears the sticky bar.
    const newsIndex=sections.findIndex(el=>el?.id==='news-section');
    if (newsIndex>=0) {
      const top=sections[newsIndex].getBoundingClientRect().top;
      const atEnd=window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-2;
      if (top<window.innerHeight && (atEnd || top<=window.innerHeight*0.4)) current=newsIndex;
    }
    // On wide screens watchlist and technicals share a row.
    if (window.innerWidth>1200 && sections[current]?.id==='technical-section'
      && location.hash!=='#technical-section') current=sections.findIndex(el=>el?.id==='watch-section');
    links.forEach((link,i)=>{
      if (i===current) link.setAttribute('aria-current','location');
      else link.removeAttribute('aria-current');
    });
  }
  function queueLocation() {
    if (!queued) {queued=true;requestAnimationFrame(locate);}
  }
  window.addEventListener('scroll',queueLocation,{passive:true});
  window.addEventListener('resize',queueLocation);
  window.addEventListener('hashchange',queueLocation);
  if ('ResizeObserver' in window) {
    const resized=new ResizeObserver(queueLocation);
    sections.filter(Boolean).forEach(el=>resized.observe(el));
  }
  queueLocation();
  if ('IntersectionObserver' in window) {
    const visibility=new IntersectionObserver(entries=>{
      for (const entry of entries) entry.target.toggleAttribute('data-outside',!entry.isIntersecting);
      queueLocation();
    });
    document.querySelectorAll('.hud-header,.data-disclosures,.hud-panel,.index-row,.ticker-bar')
      .forEach(node=>visibility.observe(node));
  }
  const newsFilter = document.getElementById('news-related-only');
  if (newsFilter) newsFilter.addEventListener('change', () => UI.setNewsRelatedOnly(newsFilter.checked));
  const button = document.getElementById('ticker-toggle');
  const content = document.getElementById('ticker-content');
  let collapsed = false;
  try { collapsed = localStorage.getItem('warroom_ticker_collapsed') === 'true'; } catch {}
  function render() {
    content.hidden = collapsed;
    content.closest('.ticker-bar').classList.toggle('is-collapsed', collapsed);
    button.setAttribute('aria-expanded', String(!collapsed));
    button.textContent = collapsed ? '展開跑馬燈' : '收合跑馬燈';
  }
  if (button && content) {
    render();
    button.addEventListener('click', () => {
      collapsed = !collapsed;
      render();
      try { localStorage.setItem('warroom_ticker_collapsed', String(collapsed)); } catch {}
    });
  }
  if ('IntersectionObserver' in window) {
    const sections = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in-view');
        sections.unobserve(entry.target);
      }
    });
    document.querySelectorAll('.hud-panel > .sec-label').forEach(label => sections.observe(label));
  }
  const chart = document.getElementById('ind-chart');
  const output = document.getElementById('chart-detail');
  if (!chart || !output) return;
  const select = event => {
    const point = event.target.closest('[data-chart-detail]');
    if (!point) return;
    chart.querySelectorAll('[data-chart-detail]').forEach(el => {
      el.classList.toggle('selected', el === point);
      el.setAttribute('tabindex', el === point ? '0' : '-1');
    });
    const cursor = chart.querySelector('.chart-cursor');
    if (cursor) {
      const {x, y} = point.dataset;
      const [vertical, horizontal] = cursor.querySelectorAll('line');
      vertical.setAttribute('transform', `translate(${x} 0)`);
      horizontal.setAttribute('transform', `translate(0 ${y})`);
      cursor.querySelectorAll('circle').forEach(dot => {
        dot.setAttribute('cx', x);
        dot.setAttribute('cy', y);
      });
      cursor.setAttribute('visibility', 'visible');
    }
    output.textContent = point.dataset.chartDetail;
  };
  ['pointerover','focusin','click'].forEach(name => chart.addEventListener(name, select));
  chart.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    const points = [...chart.querySelectorAll('[data-chart-detail]')];
    const index = points.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? points.length-1
      : Math.max(0,Math.min(points.length-1,index+(event.key === 'ArrowRight' ? 1 : -1)));
    points[next].focus();
  });
})();
