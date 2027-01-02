/* A narrow-screen disclosure hides only layout, never moves or duplicates controls. */
(() => {
  'use strict';
  const narrow = window.matchMedia('screen and (max-width: 760px)');
  const publicMode = window.GO_STATS_DATA_MODE === 'public';
  const groups = [
    // Use a stable child as the anchor on pages with several similar toolbars.
    ['opponent-filters', '.opponents-controls', '#opponentsSort, .opponents-all', '排序与显示'],
    ['compare-scope', '.compare-controls', '.compare-filter-controls', '筛选条件'],
    ['compare-exports', '#compareExportActions', 'button:not(.mobile-disclosure)', '复制与导出'],
    ['career-options', '.player-career-actions', '.player-career-actions', '矩阵筛选与导出', '.player-career-heading'],
    ['player-opponent-sorts', '.player-h2h-head-actions', '.player-h2h-sorts, .player-h2h-min-wrap', '对手排序'],
    ['ranking-options', '#selRankingSystem', '#selRankingRegion, #chkValidOnly, .ratings-inactive-filter, #btnExportCurrentMonthCsv', publicMode ? '榜单筛选' : '榜单筛选与导出', '.ratings-toolbar'],
    ['rating-compare-options', '#selCompareSystem', '#selCompareCategory, .ratings-inactive-filter, #btnExportCompareCsv', publicMode ? '分类' : '分类与导出', '.ratings-toolbar'],
    ['trend-tools', '#chartControlsBar', '.ratings-chart-controls-right, #selChartStartMonth, #selChartEndMonth, #goratingsDiffAlignWrap', '图区范围、设置与导出'],
  ];
  const state = new Map();
  let pending = 0;
  // 只列出会改变结果的条件。排序、导出和外面仍能看到的标签不计入。
  function hiddenCount(key) {
    const el = id => document.getElementById(id);
    const value = id => el(id)?.value || '';
    const visible = node => !!node?.getClientRects().length;
    const inactiveBox = el('chkIncludeInactive');
    const inactive = inactiveBox?.checked && !inactiveBox.closest('[hidden]');
    switch (key) {
      case 'ranking-options':
        return [value('selRankingRegion'), el('chkValidOnly')?.checked === false, inactive].filter(Boolean).length;
      case 'rating-compare-options': {
        const category = value('selCompareCategory');
        const card = document.querySelector('#compareSummaryCards [aria-pressed="true"]');
        return [category && category !== 'all' && !(visible(card) && card.dataset.cat === category), inactive].filter(Boolean).length;
      }
      case 'compare-scope':
        if (visible(el('compareSummaryStrip'))) return 0;
        return [value('compareYearSelect'), value('compareFrom') || value('compareTo'),
          document.querySelector('#compareScopeGroup [aria-pressed="true"]:not([data-scope="all"])'),
          el('compareStrictToggle')?.checked].filter(Boolean).length;
      case 'career-options':
        return Number(!!value('careerCategory') && value('careerCategory') !== 'world');
      case 'player-opponent-sorts':
        return Number(!el('h2hMinGamesWrap')?.hidden && !!value('h2hMinGames') && value('h2hMinGames') !== '5');
      case 'trend-tools': {
        const customRange = value('selChartStartMonth') && !document.querySelector('#trendTimePresetsBar .active')
          && !visible(document.querySelector('#trendActiveChipsList .trend-extremes'));
        const sampling = el('goratingsDiffAlignWrap');
        return [customRange, sampling?.style.display !== 'none' && sampling?.querySelector('[data-align="union"].active')]
          .filter(Boolean).length;
      }
      default: return 0;
    }
  }
  function apply(button, targets) {
    const expanded = state.get(button.dataset.mobileDisclosure) === true;
    button.setAttribute('aria-expanded', String(expanded));
    for (const target of targets) target.toggleAttribute('data-mobile-collapsed', !expanded);
    const count = expanded ? 0 : hiddenCount(button.dataset.mobileDisclosure);
    const label = button.dataset.label + (count ? ' · ' + count : '');
    if (button.textContent !== label) button.textContent = label;
  }
  function enhance() {
    pending = 0;
    if (!narrow.matches) return;
    const settings = document.getElementById('compareOptions');
    if (settings) {
      // 分类卡片异步到达后，已选分类可以直接看到，折叠按钮不再计数。
      const cards = document.getElementById('compareSummaryCards');
      if (cards) observer?.observe(cards, {childList:true});
      const summary = settings.querySelector('summary');
      const scope = document.getElementById('compareScope')?.value;
      const label = !settings.open && scope && scope !== 'all' ? '更多设置 · 1' : '更多设置';
      if (summary.textContent !== label) summary.textContent = label;
    }
    for (const [key, selector, targetSelector, label, container] of groups) {
      const anchor = document.querySelector(selector);
      const root = container ? anchor?.closest(container) : anchor;
      if (!root) continue;
      const targets = [...new Set([...root.querySelectorAll(targetSelector)].map(el =>
        el.matches('select, input') ? el.closest('label') || el : el))];
      if (!targets.length) continue;
      let button = root.querySelector('button[data-mobile-disclosure="' + key + '"]');
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm mobile-disclosure';
        button.dataset.mobileDisclosure = key;
        button.dataset.label = label;
        targets[0].before(button);
      }
      targets.forEach((target, index) => {
        if (!target.id) target.id = 'mobile-' + key + '-' + index;
        target.dataset.mobileArea = key;
      });
      button.setAttribute('aria-controls', targets.map(t => t.id).join(' '));
      apply(button, targets);
    }
  }
  function schedule() {
    if (narrow.matches && !pending) pending = requestAnimationFrame(enhance);
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('button.mobile-disclosure[data-mobile-disclosure]');
    if (!button || !narrow.matches) return;
    state.set(button.dataset.mobileDisclosure, button.getAttribute('aria-expanded') !== 'true');
    const targets = button.getAttribute('aria-controls').split(' ').map(id => document.getElementById(id)).filter(Boolean);
    apply(button, targets);
  });
  document.addEventListener('toggle', e => { if (e.target.id === 'compareOptions') schedule(); }, true);
  document.addEventListener('change', event => {
    if (event.target.closest('[data-mobile-area], #compareOptions')) schedule();
  });
  document.addEventListener('input', event => {
    if (event.target.matches('#compareFrom, #compareTo')) schedule();
  });
  document.addEventListener('click', event => {
    if (event.target.closest('.compare-controls, #compareSummaryCards, #chartControlsBar, .player-h2h-sorts')) schedule();
  });
  // Only these pages replace their controls after startup. Ignore table rows,
  // chart updates and changes to the disclosure buttons themselves.
  const root = document.querySelector('#ratingsContent, #playerProfile, #compareBody');
  const observer = root && new MutationObserver(schedule);
  function resize() {
    observer?.disconnect();
    const summary = document.querySelector('#compareOptions summary');
    if (!narrow.matches && summary) summary.textContent = '更多设置';
    if (narrow.matches) {
      observer?.observe(root, {childList: true});
      const comparison = document.querySelector('#compareBody');
      if (comparison) observer?.observe(comparison, {attributes: true, attributeFilter: ['hidden']});
      enhance();
    }
  }
  if (narrow.addEventListener) narrow.addEventListener('change', resize);
  else narrow.addListener(resize);
  resize();
})();
