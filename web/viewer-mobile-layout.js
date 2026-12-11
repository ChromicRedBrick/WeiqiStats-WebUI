/* A narrow-screen disclosure hides only layout, never moves or duplicates controls. */
(() => {
  'use strict';
  const narrow = window.matchMedia('screen and (max-width: 760px)');
  const groups = [
    ['home-links', '.home-page .app-header', '.global-nav', '站点导航'],
    ['players-filters', '.players-toolbar-card', '.players-toolbar-controls, .players-filter-selects', '筛选与排序'],
    ['opponent-filters', '.opponents-controls', 'label:has(#opponentsSort), .opponents-all', '排序与显示'],
    ['compare-scope', '.compare-controls', '.compare-filter-controls', '口径与日期'],
    ['compare-exports', '#compareExportActions', 'button:not(.mobile-disclosure)', '复制与导出'],
    ['career-options', '.player-career-heading:has(.player-career-actions)', '.player-career-actions', '矩阵筛选与导出'],
    ['player-opponent-sorts', '.player-h2h-head-actions', '.player-h2h-sorts, .player-h2h-min-wrap', '对手排序'],
    ['ranking-options', '.ratings-toolbar:has(#selRankingSystem)', 'label:has(#selRankingRegion, #chkValidOnly), .ratings-inactive-filter, #btnExportCurrentMonthCsv', '榜单筛选与导出'],
    ['rating-compare-options', '.ratings-toolbar:has(#selCompareSystem)', 'label:has(#selCompareCategory), .ratings-inactive-filter, #btnExportCompareCsv', '分类与导出'],
    ['trend-tools', '#chartControlsBar', '.ratings-chart-controls-right, label:has(#selChartStartMonth, #selChartEndMonth), #goratingsDiffAlignWrap', '图区范围、设置与导出'],
  ];
  const state = new Map();
  let pending = 0;
  function apply(button, targets) {
    const expanded = state.get(button.dataset.mobileDisclosure) === true;
    button.setAttribute('aria-expanded', String(expanded));
    for (const target of targets) target.toggleAttribute('data-mobile-collapsed', !expanded);
  }
  function enhance() {
    pending = 0;
    if (!narrow.matches) return;
    for (const [key, rootSelector, targetSelector, label] of groups) {
      const root = document.querySelector(rootSelector);
      if (!root) continue;
      const targets = [...root.querySelectorAll(targetSelector)];
      if (!targets.length) continue;
      let button = root.querySelector('button[data-mobile-disclosure="' + key + '"]');
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm mobile-disclosure';
        button.dataset.mobileDisclosure = key;
        button.textContent = label;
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
    const button = event.target.closest('button[data-mobile-disclosure]');
    if (!button || !narrow.matches) return;
    state.set(button.dataset.mobileDisclosure, button.getAttribute('aria-expanded') !== 'true');
    const targets = button.getAttribute('aria-controls').split(' ').map(id => document.getElementById(id)).filter(Boolean);
    apply(button, targets);
  });
  narrow.addEventListener('change', schedule);
  const root = document.querySelector('main');
  if (root) new MutationObserver(schedule).observe(root, {subtree: true, childList: true});
  enhance();
})();
