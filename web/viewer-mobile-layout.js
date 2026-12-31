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
  function apply(button, targets) {
    const expanded = state.get(button.dataset.mobileDisclosure) === true;
    button.setAttribute('aria-expanded', String(expanded));
    for (const target of targets) target.toggleAttribute('data-mobile-collapsed', !expanded);
  }
  function enhance() {
    pending = 0;
    if (!narrow.matches) return;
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
    const button = event.target.closest('button.mobile-disclosure[data-mobile-disclosure]');
    if (!button || !narrow.matches) return;
    state.set(button.dataset.mobileDisclosure, button.getAttribute('aria-expanded') !== 'true');
    const targets = button.getAttribute('aria-controls').split(' ').map(id => document.getElementById(id)).filter(Boolean);
    apply(button, targets);
  });
  // Only these pages replace their controls after startup. Ignore table rows,
  // chart updates and changes to the disclosure buttons themselves.
  const root = document.querySelector('#ratingsContent, #playerProfile');
  const observer = root && new MutationObserver(schedule);
  function resize() {
    observer?.disconnect();
    if (narrow.matches) {
      observer?.observe(root, {childList: true});
      enhance();
    }
  }
  if (narrow.addEventListener) narrow.addEventListener('change', resize);
  else narrow.addListener(resize);
  resize();
})();
