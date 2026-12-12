// Progressive enhancement; stored display preferences never affect market data.
(() => {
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
