/* 等级分工作区与治理系统（P1/P2/P4 前端接入）：
 * 提供按体系与月份查榜单、月度对比、单人走势历史、
 * 候选治理（审核绑定/忽略/重置）及批次管理。
 */
(function () {
'use strict';

const esc = (text) => {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const chartIcon = (name, size = 14) => {
  return window.GoViewerRatingsChart?.iconSvg ? window.GoViewerRatingsChart.iconSvg(name, size) : '';
};

const presetFlag = (nat) => {
  return window.GoViewerFlags?.html ? window.GoViewerFlags.html(nat, { size: 15 }) : '';
};

const trendPresets = [
  ['all', '全部'], ['year', '今年'], ['1y', '近1年'], ['2y', '近2年'],
  ['3y', '近3年'], ['5y', '近5年'], ['10y', '近10年']
];

let currentTab = 'ranking';
let currentSystem = 'china';
let currentMonth = null;
let includeInactive = false;
let systemsList = [];
let rankingPage = 1;
let rankingLimit = 50;
const rankingState = {system: '', month: null, search: '', validOnly: true, region: '', sort: {key: 'rank', direction: 1}};
const rankingRegions = [['CHN', '中国'], ['KOR', '韩国'], ['JPN', '日本'], ['TPE', '中国台北']];
let rankingData = null;
let rankingViewEvents = null;
let candidatePage = 1;
let candidateLimit = 30;
let pendingCompareState = null;
const compareTableState = {page: 1, limit: 50, search: '', sort: {key: '', direction: 1}};
const comparisonCategories = ['up', 'down', 'new', 'dropped', 'equal', 'excluded'];
let activeComparison = null;
let comparisonCache = null;
let viewVersion = 0;
let rankingRequest = 0;
let comparisonRequest = 0;
let trendRequest = 0;
let trendViewEvents = null;
let rankingComparePlayers = [];

function isStandalonePage() {
  return Boolean(document.body?.classList.contains('ratings-page') && !document.getElementById('ratingsDialog'));
}

function splitTrendPlayerNames(raw) {
  return String(raw || '').split(/[,，]+/).map(s => s.trim()).filter(Boolean);
}

function readRatingsUrlState() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab') || 'ranking';
  const system = params.get('system') || 'china';
  const monthRaw = params.get('month');
  const month = monthRaw && /^\d+$/.test(monthRaw) ? Number(monthRaw) : null;
  const baseRaw = params.get('base');
  const targetRaw = params.get('target');
  const base = baseRaw && /^\d+$/.test(baseRaw) ? Number(baseRaw) : null;
  const target = targetRaw && /^\d+$/.test(targetRaw) ? Number(targetRaw) : null;
  const cat = params.get('cat') || 'all';
  const cview = params.get('cview') === 'table' ? 'table' : 'charts';
  const playersRaw = params.get('players') || '';
  const players = splitTrendPlayerNames(playersRaw);
  const mode = params.get('mode') || '';
  const align = params.get('align') === 'union' ? 'union' : 'weekly';
  const view = params.get('view') === 'table' ? 'table' : 'chart';
  const edit = params.get('edit') === '1';
  const bounds = ['from', 'to'].map(key => params.get(key) || '');
  const timePreset = trendPresets.some(([key]) => key === params.get('range')) ? params.get('range') : 'all';
  return { tab, system, month, base, target, cat, cview, players, mode, align, view, edit,
    timePreset, bounds: bounds.every(key => /^\d{6}(\d{2})?$/.test(key)) ? bounds : null,
    includeInactive: params.get('include_inactive') === '1' };
}

function buildStandaloneUrl() {
  const url = new URL('ratings.html', window.location.href);
  url.searchParams.set('tab', currentTab || 'ranking');
  if (currentSystem) url.searchParams.set('system', currentSystem);
  if (currentSystem === 'china' && includeInactive) url.searchParams.set('include_inactive', '1');
  if (currentTab === 'ranking' && currentMonth) {
    url.searchParams.set('month', String(currentMonth));
  }
  if (currentTab === 'compare') {
    const baseEl = document.getElementById('selCompareBase');
    const targetEl = document.getElementById('selCompareTarget');
    const catEl = document.getElementById('selCompareCategory');
    if (baseEl?.value) url.searchParams.set('base', baseEl.value);
    if (targetEl?.value) url.searchParams.set('target', targetEl.value);
    if (catEl?.value && catEl.value !== 'all') url.searchParams.set('cat', catEl.value);
    if (compareViewMode === 'table') url.searchParams.set('cview', 'table');
  }
  if (currentTab === 'trend') {
    const players = currentTrendPlayers;
    if (players && players.length > 0) {
      url.searchParams.set('players', players.join(','));
    }
    if (currentChartMode) url.searchParams.set('mode', currentChartMode);
    if (currentSystem === 'goratings' && goratingsDiffAlign === 'union') {
      url.searchParams.set('align', 'union');
    }
    if (currentViewType === 'table') url.searchParams.set('view', 'table');
    if (currentTimePreset === 'custom') {
      const [from, to] = trendBounds();
      if (from && to) {
        url.searchParams.set('from', String(from));
        url.searchParams.set('to', String(to));
      }
    } else if (currentTimePreset !== 'all') {
      url.searchParams.set('range', currentTimePreset);
    }
  }
  if (document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.()) {
    url.searchParams.set('edit', '1');
  }
  const themePref = document.body.dataset.themePref || window.GoViewerTheme?.getPreference?.();
  if (themePref) url.searchParams.set('theme', themePref);
  const style = document.body.dataset.uiStyle;
  if (style === 'traditional' || (style && new URLSearchParams(window.location.search).has('style'))) {
    url.searchParams.set('style', style);
  }
  return url;
}

function syncWorkspaceUrlState() {
  const openPageLink = document.getElementById('btnRatingsOpenPage');
  if (openPageLink) {
    openPageLink.href = buildStandaloneUrl().toString();
  }
  if (isStandalonePage()) {
    try {
      const nextUrl = buildStandaloneUrl();
      if (nextUrl.search !== window.location.search) {
        history.replaceState(null, '', nextUrl);
      }
    } catch (_) {}
  }
}

function sortableHeading(label, key, sort, className = '') {
  const active = key === sort.key;
  const order = active ? ` aria-sort="${sort.direction === 1 ? 'ascending' : 'descending'}"` : '';
  return `<th scope="col" class="${className}"${order}><button type="button" class="ratings-sort" data-sort="${key}">${label}<span aria-hidden="true">${active ? (sort.direction === 1 ? '▲' : '▼') : ''}</span></button></th>`;
}

function sortedByNumber(rows, {key, direction}) {
  if (!key) return rows;
  return rows.slice().sort((a, b) => {
    const left = a[key];
    const right = b[key];
    const leftValid = Number.isFinite(left);
    const rightValid = Number.isFinite(right);
    if (leftValid && rightValid) return (left - right) * direction;
    return Number(rightValid) - Number(leftValid);
  });
}

function bindTableSort(table, sort, render) {
  table.querySelectorAll('[data-sort]').forEach(button => {
    button.onclick = () => {
      const key = button.dataset.sort;
      sort.direction = sort.key === key ? -sort.direction : 1;
      sort.key = key;
      render();
      table.querySelector(`[data-sort="${key}"]`)?.focus();
    };
  });
}

function renderRatingsPager(pager, {page, limit, total}, update) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const previousId = pager.id === 'rankingPager' ? 'btnRankPrev' : 'btnComparePrev';
  const nextId = pager.id === 'rankingPager' ? 'btnRankNext' : 'btnCompareNext';
  pager.innerHTML = `
    <label>每页 <select aria-label="每页条数"><option value="50">50</option><option value="100">100</option></select></label>
    <button class="btn btn-sm" id="${previousId}" type="button" ${page <= 1 ? 'disabled' : ''}>上一页</button>
    <form><label>第 <input aria-label="跳转页码" type="number" min="1" max="${pages}" value="${page}"> / ${pages} 页</label></form>
    <button class="btn btn-sm" id="${nextId}" type="button" ${page >= pages ? 'disabled' : ''}>下一页</button>
    <span class="pager-info">共 ${total} 条</span>`;
  const select = pager.querySelector('select');
  const input = pager.querySelector('input');
  const setPage = (target, size, focus) => {
    update(target, size);
    (pager.querySelector(focus + ':not(:disabled)') || pager.querySelector('input'))?.focus();
  };
  select.value = String(limit);
  select.onchange = () => setPage(1, Number(select.value), 'select');
  pager.querySelector('form').onsubmit = event => {
    event.preventDefault();
    if (Number.isInteger(input.valueAsNumber)) setPage(input.valueAsNumber, limit, 'input');
  };
  pager.querySelector(`#${previousId}`).onclick = () => setPage(page - 1, limit, `#${previousId}`);
  pager.querySelector(`#${nextId}`).onclick = () => setPage(page + 1, limit, `#${nextId}`);
}

/* 棋手档案跳转：独立工作区把当前视图写入 back，资料页可原样返回。 */
function workspaceBackHref() {
  if (!isStandalonePage()) return '';
  try {
    const url = buildStandaloneUrl();
    return 'ratings.html' + url.search;
  } catch (_) {
    return '';
  }
}

function buildPlayerProfileHref(playerId) {
  const id = String(playerId || '').trim();
  if (!id) return '';
  const params = new URLSearchParams();
  params.set('id', id);
  if (currentSystem === 'china' && includeInactive) params.set('rating_inactive', '1');
  const back = workspaceBackHref();
  if (back) params.set('back', back);
  return `player.html?${params.toString()}`;
}

function playerProfileLinkHtml(playerId, playerName) {
  const href = buildPlayerProfileHref(playerId);
  if (!href) return '';
  const name = String(playerName || '').trim();
  const label = name ? `查看${name}的棋手档案` : '查看棋手档案';
  return ` <a class="player-profile-link" href="${esc(href)}" title="查看棋手档案" aria-label="${esc(label)}">档案</a>`;
}

function battleComparisonHref(players) {
  if (players.some(player => !player?.player_id)) return '';
  const ids = [...new Set(players.map(player => player.player_id))];
  return ids.length >= 2 && ids.length <= 12 ? `compare.html?${new URLSearchParams({players: ids.join(',')})}` : '';
}

function confirmRatingsAction(message, confirmLabel = '确定', danger = false) {
  const editor = window.GoViewerEditor;
  if (editor?.askConfirm) {
    return editor.askConfirm({title: '确认操作', message, confirmLabel, danger});
  }
  const dialog = document.getElementById('ratingsConfirmDialog');
  dialog.querySelector('.ratings-confirm-message').textContent = message;
  const confirmButton = dialog.querySelector('[value="confirm"]');
  confirmButton.textContent = confirmLabel;
  confirmButton.classList.toggle('btn-danger', danger);
  confirmButton.classList.toggle('btn-gold', !danger);
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once: true});
    dialog.showModal();
  });
}

function setRatingsStatus(message, isError = false) {
  const el = document.getElementById('ratingsActionStatus');
  const text = String(message || '').trim();
  if (el) {
    el.textContent = text;
    el.classList.toggle('is-error', Boolean(text && isError));
    el.hidden = !text;
  } else if (text) {
    const notice = document.getElementById('viewerNotice');
    if (notice) notice.textContent = text;
  }
  if (text) window.GoViewerEditor?.notify?.(text);
}

function formatDiff(diff, isRank) {
  if (diff === null || diff === undefined || diff === '') return '<span class="diff-none">—</span>';
  const val = Number(diff);
  if (Math.abs(val) < 1e-6) return '<span class="diff-equal">0</span>';
  if (val > 0) {
    return `<span class="diff-up">↑ ${isRank ? val : val.toFixed(1)}</span>`;
  }
  return `<span class="diff-down">↓ ${isRank ? Math.abs(val) : Math.abs(val).toFixed(1)}</span>`;
}

function inactiveFilterHtml() {
  return `<label class="ratings-checkbox-label" ${currentSystem !== 'china' ? 'hidden' : ''}>
    <input type="checkbox" id="chkIncludeInactive" ${includeInactive ? 'checked' : ''}> 显示不活跃棋手
  </label>`;
}

function bindInactiveFilter(refresh) {
  document.getElementById('chkIncludeInactive').onchange = event => {
    includeInactive = event.target.checked;
    syncWorkspaceUrlState();
    refresh();
  };
}

function inactiveFilterParam() {
  return currentSystem === 'china' && includeInactive ? '&include_inactive=1' : '';
}

async function apiGet(path) {
  const resp = await fetch(path, { headers: { 'Accept': 'application/json' } });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `请求失败 (${resp.status})`);
  }
  return resp.json();
}

async function apiPost(path, payload) {
  const meta = window.GoViewerEditor?.metadata() || {};
  const resp = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Editor-Token': meta.token || ''
    },
    body: JSON.stringify(payload)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `操作失败 (${resp.status})`);
  }
  if (path !== '/api/ratings/import/preview') comparisonCache = null;
  return data;
}

async function loadSystems() {
  if (systemsList.length > 0) return systemsList;
  try {
    const res = await apiGet('/api/ratings/systems');
    systemsList = res.systems || [];
    return systemsList;
  } catch (err) {
    console.error('加载等级分体系失败:', err);
    return [];
  }
}

async function loadMonths(systemId) {
  try {
    const res = await apiGet(`/api/ratings/months?system=${encodeURIComponent(systemId)}`);
    return res.months || [];
  } catch (err) {
    console.error('加载月份列表失败:', err);
    return [];
  }
}

function renderTabs() {
  const isEdit = Boolean(document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.());
  const tabsContainer = document.getElementById('ratingsTabs');
  if (!tabsContainer) return;

  const tabs = [
    { id: 'ranking', label: '月度榜单' },
    { id: 'compare', label: '月度对比' },
    { id: 'trend', label: '棋手走势' },
  ];
  if (isEdit) {
    tabs.push({ id: 'import', label: '等级分导入' });
    tabs.push({ id: 'candidates', label: '候选治理与绑定' });
    tabs.push({ id: 'batches', label: '批次管理' });
  }

  tabsContainer.innerHTML = tabs.map(t => `
    <button class="ratings-tab-btn ${currentTab === t.id ? 'active' : ''}" data-tab="${t.id}" type="button">
      ${esc(t.label)}
    </button>
  `).join('');

  tabsContainer.querySelectorAll('.ratings-tab-btn').forEach(btn => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });
}

async function switchTab(tabId, targetPlayer = '') {
  if (tabId !== 'ranking' && currentTab === 'ranking' && document.getElementById('rankingTableWrap')) {
    rankingState.scroll = {
      window: window.scrollY,
      content: document.getElementById('ratingsContent').scrollTop,
      table: document.getElementById('rankingTableWrap').scrollLeft
    };
  }
  if (tabId !== 'compare' && currentTab === 'compare' && document.getElementById('selCompareBase')) {
    pendingCompareState = {
      system: currentSystem,
      base: Number(document.getElementById('selCompareBase').value),
      target: Number(document.getElementById('selCompareTarget').value),
      cat: document.getElementById('selCompareCategory').value
    };
  }
  if (tabId === 'compare' && pendingCompareState?.system) currentSystem = pendingCompareState.system;
  rankingViewEvents?.abort();
  rankingViewEvents = null;
  rankingData = null;
  if (tabId === 'ranking' && rankingState.system) {
    currentSystem = rankingState.system;
    currentMonth = rankingState.month;
  }
  const version = ++viewVersion;
  trendViewEvents?.abort();
  trendViewEvents = null;
  currentChartRenderer?.destroy();
  currentChartRenderer = null;
  currentChartData = null;
  currentComparisonRenderer = null;
  activeComparison = null;
  currentTab = tabId;
  setRatingsStatus('');
  renderTabs();
  syncWorkspaceUrlState();
  const content = document.getElementById('ratingsContent');
  if (!content) return;
  content.innerHTML = '<div class="ratings-loading">正在读取数据…</div>';

  if (tabId === 'ranking') {
    await renderRankingView();
  } else if (tabId === 'compare') {
    await renderCompareView();
  } else if (tabId === 'trend') {
    await renderTrendView(targetPlayer);
  } else if (tabId === 'import') {
    await renderImportView();
  } else if (tabId === 'candidates') {
    await renderCandidatesView();
  } else if (tabId === 'batches') {
    await renderBatchesView();
  }
  if (version === viewVersion) syncWorkspaceUrlState();
}

// 1. 月度榜单视图
async function renderRankingView() {
  const content = document.getElementById('ratingsContent');
  const version = viewVersion;
  const [systems, months] = await Promise.all([loadSystems(), loadMonths(currentSystem)]);
  if (version !== viewVersion) return;
  if (!months.some(m => m.month_key === currentMonth)) {
    currentMonth = months.at(-1)?.month_key ?? null;
  }
  rankingState.system = currentSystem;
  rankingState.month = currentMonth;
  rankingViewEvents = new AbortController();
  const {signal} = rankingViewEvents;

  const isGoRatings = currentSystem === 'goratings';
  content.innerHTML = `
    <div class="ratings-toolbar">
      <div class="ratings-filter-group">
        <label>体系
          <select id="selRankingSystem">
            ${systems.map(s => `<option value="${esc(s.id)}" ${s.id === currentSystem ? 'selected' : ''}>${esc(s.display_name)} (${s.month_count}${s.id === 'goratings' ? '期' : '个月'})</option>`).join('')}
          </select>
        </label>
        <div class="ratings-month-filter">
          <label for="selRankingMonth">${isGoRatings ? '期次' : '月份'}</label>
          <span class="ratings-month-stepper">
            <button class="btn btn-sm ratings-step-btn" id="btnRankPrevMonth" type="button" title="上一期" aria-label="上一期">‹</button>
            <select id="selRankingMonth">
              ${months.slice().reverse().map(m => `<option value="${m.month_key}" ${m.month_key === currentMonth ? 'selected' : ''}>${esc(m.month_str)} (${m.summary?.valid_entries || m.summary?.total_entries || 0}人)</option>`).join('')}
            </select>
            <button class="btn btn-sm ratings-step-btn" id="btnRankNextMonth" type="button" title="下一期" aria-label="下一期">›</button>
          </span>
        </div>
        <label class="ratings-search-label">搜索
          <input type="search" id="txtRankingSearch" placeholder="搜索棋手姓名${isGoRatings ? ' / 英文名' : ''}" autocomplete="off">
        </label>
        ${isGoRatings ? `<label>国家/地区
          <select id="selRankingRegion">
            <option value="">全部</option>
            ${rankingRegions.map(([code, label]) => `<option value="${code}">${label}</option>`).join('')}
            <option value="OTHER">其他</option>
          </select>
        </label>` : ''}
        <label class="ratings-checkbox-label">
          <input type="checkbox" id="chkValidOnly" ${rankingState.validOnly ? 'checked' : ''}> 仅看有效分
        </label>
        ${inactiveFilterHtml()}
        <button class="btn btn-sm" id="btnExportCurrentMonthCsv" type="button" title="导出当前体系该期次等级分 CSV 表">${chartIcon('download')} 导出 CSV</button>
      </div>
      <div class="ratings-ranking-actions">
        <div class="ratings-stats-badge" id="rankingSnapshotSummary"></div>
      </div>
    </div>
    <div class="ratings-selection-tray" id="rankingCompareTray" hidden>
      <div id="rankingCompareChips" class="ratings-selection-chips" aria-label="已选对比棋手"></div>
      <button type="button" class="btn btn-sm" id="btnClearRankingCompare">清空</button>
      <button type="button" class="btn btn-sm btn-gold" id="btnOpenRankingCompare"></button>
      <a class="btn btn-sm" id="rankingBattleComparison" hidden>战绩横向对比 →</a>
    </div>
    ${isGoRatings ? `<div class="ratings-info-banner" style="margin-bottom: 0.75rem;"><span class="info-icon">${chartIcon('info')}</span><span>GoRatings 采用 WHR 全历史模型按已收录对局估计棋手实力，分值为全对局回算估值。</span></div>` : ''}
    <div class="ratings-table-container" id="rankingTableWrap">
      <div class="ratings-loading">正在加载榜单…</div>
    </div>
    <div class="ratings-pager" id="rankingPager"></div>
  `;

  document.getElementById('selRankingSystem').onchange = (event) => {
    rankingState.system = event.target.value;
    rankingState.month = null;
    rankingState.region = '';
    rankingState.scroll = null;
    rankingComparePlayers = [];
    rankingPage = 1;
    switchTab('ranking');
  };

  const monthSelect = document.getElementById('selRankingMonth');
  const prevMonth = document.getElementById('btnRankPrevMonth');
  const nextMonth = document.getElementById('btnRankNextMonth');
  const monthIndex = () => months.findIndex(m => m.month_key === currentMonth);
  const syncMonthButtons = () => {
    const index = monthIndex();
    prevMonth.disabled = index <= 0;
    nextMonth.disabled = index < 0 || index >= months.length - 1;
  };
  const selectMonth = (month) => {
    currentMonth = month;
    rankingState.month = month;
    monthSelect.value = String(month);
    rankingPage = 1;
    syncMonthButtons();
    syncWorkspaceUrlState();
    fetchAndDisplayRanking();
  };
  syncMonthButtons();
  monthSelect.onchange = () => selectMonth(Number(monthSelect.value));
  prevMonth.onclick = () => { if (!prevMonth.disabled) selectMonth(months[monthIndex() - 1].month_key); };
  nextMonth.onclick = () => { if (!nextMonth.disabled) selectMonth(months[monthIndex() + 1].month_key); };

  document.getElementById('btnOpenRankingCompare').onclick = () => {
    currentTrendPlayers = rankingComparePlayers.map(player => player.player_clean);
    currentChartMode = currentTrendPlayers.length === 2 ? 'two-diff' : 'multi-rating';
    switchTab('trend');
  };
  document.getElementById('btnClearRankingCompare').onclick = () => {
    rankingComparePlayers = [];
    syncRankingComparison();
    content.querySelector('.btn-rank-add-compare')?.focus();
  };
  syncRankingComparison();

  document.getElementById('btnExportCurrentMonthCsv').onclick = () => {
    if (!currentMonth) return;
    window.open(`/api/ratings/export/month?system=${encodeURIComponent(currentSystem)}&month=${currentMonth}`, '_blank');
  };

  const search = document.getElementById('txtRankingSearch');
  search.value = rankingState.search;
  search.oninput = () => {
    rankingState.search = search.value;
    rankingPage = 1;
    displayRanking();
  };
  const region = document.getElementById('selRankingRegion');
  if (region) {
    region.value = rankingState.region;
    region.onchange = () => {
      rankingState.region = region.value;
      rankingPage = 1;
      displayRanking();
    };
  }
  document.getElementById('chkValidOnly').onchange = (event) => {
    rankingState.validOnly = event.target.checked;
    rankingPage = 1;
    displayRanking();
  };
  bindInactiveFilter(() => {
    rankingPage = 1;
    fetchAndDisplayRanking();
  });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target === search && event.key === 'Escape' && search.value) {
      event.preventDefault();
      search.value = '';
      search.oninput();
    } else if (!event.target.closest?.('input, select, textarea, [contenteditable]')) {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const step = event.key === 'ArrowLeft' ? prevMonth : nextMonth;
      if (!step.disabled) {
        event.preventDefault();
        step.click();
      }
    }
  }, {signal});

  await fetchAndDisplayRanking();
  if (version === viewVersion && rankingState.scroll) {
    const scroll = rankingState.scroll;
    rankingState.scroll = null;
    content.scrollTop = scroll.content;
    document.getElementById('rankingTableWrap').scrollLeft = scroll.table;
    window.scrollTo(0, scroll.window);
  }
}

function syncRankingComparison() {
  const openButton = document.getElementById('btnOpenRankingCompare');
  if (!openButton) return;
  document.getElementById('rankingCompareTray').hidden = rankingComparePlayers.length === 0;
  openButton.textContent = `查看走势对比（${rankingComparePlayers.length} 人）`;
  const chips = document.getElementById('rankingCompareChips');
  chips.innerHTML = rankingComparePlayers.map(({player_clean: name}, index) =>
    `<button type="button" class="trend-active-chip" data-remove="${index}" aria-label="移除 ${esc(name)}">${esc(name)} <span aria-hidden="true">×</span></button>`).join('');
  chips.querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      const index = Number(button.dataset.remove);
      const [removed] = rankingComparePlayers.splice(index, 1);
      syncRankingComparison();
      (chips.children[index] || chips.lastElementChild ||
        [...document.querySelectorAll('.btn-rank-add-compare')].find(item => item.dataset.player === removed.player_clean) ||
        document.getElementById('txtRankingSearch'))?.focus();
    };
  });
  const battleLink = document.getElementById('rankingBattleComparison');
  const href = battleComparisonHref(rankingComparePlayers);
  battleLink.hidden = !href;
  if (href) battleLink.href = href;
  else battleLink.removeAttribute('href');
  document.querySelectorAll('.btn-rank-add-compare').forEach(button => {
    const selected = rankingComparePlayers.some(player => player.player_clean === button.dataset.player);
    button.classList.toggle('is-added', selected);
    button.setAttribute('aria-pressed', String(selected));
    button.textContent = selected ? '已选' : '+ 对比';
  });
}

async function fetchAndDisplayRanking() {
  const tableWrap = document.getElementById('rankingTableWrap');
  const summaryBadge = document.getElementById('rankingSnapshotSummary');
  if (!tableWrap) return;
  rankingData = null;
  if (!currentMonth) {
    tableWrap.innerHTML = '<div class="ratings-empty">暂无榜单。</div>';
    return;
  }
  const request = ++rankingRequest;
  const version = viewVersion;
  const isCurrent = () => version === viewVersion && request === rankingRequest;

  tableWrap.innerHTML = '<div class="ratings-loading">正在读取榜单…</div>';
  document.getElementById('rankingPager').replaceChildren();

  try {
    const limit = 100;
    const url = `/api/ratings/snapshot?system=${encodeURIComponent(currentSystem)}&month=${currentMonth}&limit=${limit}&valid_only=0${inactiveFilterParam()}`;
    const data = await apiGet(`${url}&page=1`);
    if (!isCurrent()) return;
    const entries = [...(data.entries || [])];
    const pageSize = data.page_size || limit;
    const pages = Math.ceil(data.total_entries / pageSize);
    for (let page = 2; page <= pages; page += 4) {
      const rest = await Promise.all(Array.from({length: Math.min(4, pages - page + 1)}, (_, i) =>
        apiGet(`${url}&page=${page + i}`)));
      if (!isCurrent()) return;
      for (const next of rest) entries.push(...next.entries);
    }
    const snap = data.snapshot;

    if (summaryBadge && snap) {
      const notes = snap.integrity_notes ? ` · <span class="badge-warn">${esc(snap.integrity_notes)}</span>` : '';
      const unitLabel = currentSystem === 'goratings' ? '本期收录' : '本月收录';
      const hidden = data.inactive_hidden ? ` · 已隐藏 <strong>${data.inactive_hidden}</strong> 位不活跃棋手` : '';
      summaryBadge.innerHTML = `${unitLabel} <strong>${snap.summary?.total_entries ?? data.total_entries}</strong> 人（有效 <strong>${snap.summary?.valid_entries ?? data.total_entries}</strong> 人）${hidden}${notes}`;
    }

    rankingData = entries;
    displayRanking();
  } catch (err) {
    if (isCurrent()) tableWrap.innerHTML = `<div class="ratings-error">读取失败：${esc(err.message)}</div>`;
  }
}

function displayRanking() {
  if (!rankingData) return;
  const tableWrap = document.getElementById('rankingTableWrap');
  const pager = document.getElementById('rankingPager');
  const isGoRatings = currentSystem === 'goratings';
  const {validOnly, region, sort} = rankingState;
  const search = rankingState.search.trim().toLowerCase();
  const rows = sortedByNumber(rankingData.filter(row => {
    if (validOnly && !(Number.isFinite(row.public_rating) && row.public_rating > 0)) return false;
    if (isGoRatings && region) {
      const code = window.GoViewerFlags?.normalize(row.country) || row.country;
      if (region === 'OTHER' ? rankingRegions.some(([key]) => key === code) : code !== region) return false;
    }
    return !search || [row.player_clean, row.player_orig, row.name_en].some(name =>
      String(name || '').toLowerCase().includes(search));
  }), sort);
  rankingPage = Math.max(1, Math.min(rankingPage, Math.ceil(rows.length / rankingLimit)));
  const offset = (rankingPage - 1) * rankingLimit;
  const rowsHtml = rows.slice(offset, offset + rankingLimit).map(e => {
    const flagHtml = (isGoRatings && e.country && window.GoViewerFlags?.html)
      ? window.GoViewerFlags.html(e.country) + ' '
      : (isGoRatings && e.country ? `<span class="player-orig-sub">[${esc(e.country)}]</span> ` : '');
    const subName = isGoRatings && e.name_en && e.name_en !== e.player_clean
      ? `<span class="player-orig-sub" title="英文名">${esc(e.name_en)}</span>`
      : (e.player_orig !== e.player_clean ? `<span class="player-orig-sub" title="榜单原文">${esc(e.player_orig)}</span>` : '');
    const rankNum = Number(e.rank);
    const rankHtml = Number.isInteger(rankNum) && rankNum >= 1 && rankNum <= 3
      ? `<span class="rank-pill rank-pill--${rankNum}">${rankNum}</span>`
      : esc(e.rank ?? '—');
    return `
    <tr>
      <td class="cell-rank">${rankHtml}</td>
      <td class="cell-player">${flagHtml}<a href="javascript:void(0)" class="player-link" data-player="${esc(e.player_clean)}" title="查看该棋手走势">${esc(e.player_clean)}</a>${subName}${playerProfileLinkHtml(e.player_id, e.player_clean)}</td>
      <td class="cell-dan">${esc(isGoRatings ? (e.country || '-') : (e.dan || '-'))}</td>
      <td class="cell-age col-age">${esc(e.age !== null && e.age !== undefined ? e.age : '-')}</td>
      <td class="cell-rating"><strong>${e.public_rating !== null && e.public_rating !== undefined ? e.public_rating.toFixed(1) : '-'}</strong></td>
      <td class="cell-diff">${formatDiff(e.rating_change, false)}</td>
      <td class="cell-diff">${formatDiff(e.rank_change, true)}</td>
      <td class="cell-rank-actions"><button type="button" class="btn btn-sm btn-rank-add-compare" data-player="${esc(e.player_clean)}" data-player-id="${esc(e.player_id || '')}" aria-label="选择 ${esc(e.player_clean)} 加入走势对比">+ 对比</button></td>
    </tr>
  `;
  }).join('');

  tableWrap.innerHTML = `
    <table class="ratings-data-table">
      <thead>
        <tr>
          ${sortableHeading('名次', 'rank', sort)}
          <th>棋手</th>
          <th>${isGoRatings ? '国家/地区' : '段位'}</th>
          ${sortableHeading('年龄', 'age', sort, 'col-num col-age')}
          ${sortableHeading(isGoRatings ? 'WHR 估值' : '公示分', 'public_rating', sort, 'col-num')}
          ${sortableHeading('分值变动', 'rating_change', sort, 'col-num')}
          ${sortableHeading('名次变动', 'rank_change', sort, 'col-num')}
          <th>走势对比</th>
        </tr>
      </thead>
      <tbody>${rowsHtml || '<tr><td colspan="8" class="ratings-empty-cell">未找到匹配的棋手或记录。</td></tr>'}</tbody>
    </table>
  `;

  tableWrap.querySelectorAll('.player-link').forEach(link => {
    link.onclick = () => openPlayerTrend(link.dataset.player);
  });
  tableWrap.querySelectorAll('.btn-rank-add-compare').forEach(button => {
    button.onclick = () => {
      const name = button.dataset.player;
      const index = rankingComparePlayers.findIndex(player => player.player_clean === name);
      if (index >= 0) rankingComparePlayers.splice(index, 1);
      else rankingComparePlayers.push({player_clean: name, player_id: button.dataset.playerId});
      syncRankingComparison();
    };
  });
  syncRankingComparison();

  bindTableSort(tableWrap, sort, () => {
    rankingPage = 1;
    displayRanking();
  });
  renderRatingsPager(pager, {page: rankingPage, limit: rankingLimit, total: rows.length}, (page, limit) => {
    rankingPage = page;
    rankingLimit = limit;
    displayRanking();
  });
}

// 2. 月度对比视图（支持可视化三大图表与数据明细表切换）
async function renderCompareView() {
  const content = document.getElementById('ratingsContent');
  const version = viewVersion;
  const [systems, months] = await Promise.all([loadSystems(), loadMonths(currentSystem)]);
  if (version !== viewVersion) return;

  const urlTarget = pendingCompareState?.target;
  const urlBase = pendingCompareState?.base;
  const urlCat = pendingCompareState?.cat || 'all';
  const defaultTarget = months.some(m => m.month_key === urlTarget) ? urlTarget : months.at(-1)?.month_key;
  const targetIndex = months.findIndex(m => m.month_key === defaultTarget);
  const defaultBase = urlBase !== defaultTarget && months.some(m => m.month_key === urlBase)
    ? urlBase
    : (months[targetIndex - 1] || months[targetIndex + 1])?.month_key;
  pendingCompareState = null;

  content.innerHTML = `
    <div class="ratings-toolbar">
      <div class="ratings-filter-group">
        <label>体系
          <select id="selCompareSystem">
            ${systems.map(s => `<option value="${esc(s.id)}" ${s.id === currentSystem ? 'selected' : ''}>${esc(s.display_name)}</option>`).join('')}
          </select>
        </label>
        <label>${currentSystem === 'goratings' ? '基准期' : '基准月'}
          <select id="selCompareBase">
            ${months.slice().reverse().map(m => `<option value="${m.month_key}" ${m.month_key === defaultBase ? 'selected' : ''}>${esc(m.month_str)}</option>`).join('')}
          </select>
        </label>
        <button class="btn btn-sm" id="btnSwapCompareMonths" type="button" title="互换基准期与目标期" aria-label="互换基准期与目标期">⇄</button>
        <label>${currentSystem === 'goratings' ? '目标期' : '目标月'}
          <select id="selCompareTarget">
            ${months.slice().reverse().map(m => `<option value="${m.month_key}" ${m.month_key === defaultTarget ? 'selected' : ''}>${esc(m.month_str)}</option>`).join('')}
          </select>
        </label>
        <span class="compare-quick-spans" role="group" aria-label="快捷对比跨度">
          <button class="btn btn-sm btn-compare-span" data-span="mom" type="button" title="目标期与上一期环比">环比上期</button>
          <button class="btn btn-sm btn-compare-span" data-span="yoy" type="button" title="目标期与一年前同比">同比去年</button>
        </span>
        <label>分类
          <select id="selCompareCategory">
            <option value="all" ${urlCat === 'all' ? 'selected' : ''}>全部分类</option>
            <option value="up" ${urlCat === 'up' ? 'selected' : ''}>上涨</option>
            <option value="down" ${urlCat === 'down' ? 'selected' : ''}>下跌</option>
            <option value="equal" ${urlCat === 'equal' ? 'selected' : ''}>持平</option>
            <option value="new" ${urlCat === 'new' ? 'selected' : ''}>新上榜</option>
            <option value="dropped" ${urlCat === 'dropped' ? 'selected' : ''}>退出</option>
            <option value="excluded" ${urlCat === 'excluded' ? 'selected' : ''}>排除记录</option>
          </select>
        </label>
        ${inactiveFilterHtml()}
        <button class="btn btn-sm" id="btnExportCompareCsv" type="button" disabled>${chartIcon('download')} 导出对比 CSV</button>
      </div>
      <div class="view-toggle-group ratings-view-toggle-auto">
        <button class="view-toggle-btn ${compareViewMode === 'charts' ? 'active' : ''}" id="btnCompareToggleCharts" type="button">${chartIcon('chart')} 对比图表</button>
        <button class="view-toggle-btn ${compareViewMode === 'table' ? 'active' : ''}" id="btnCompareToggleTable" type="button">${chartIcon('table')} 明细数据</button>
      </div>
    </div>
    <p id="compareStatus" class="ratings-load-status" role="status" hidden></p>
    <div id="compareSummaryCards" class="ratings-summary-cards"></div>
    <div id="compareChartsContainer" class="compare-charts-section" style="display: ${compareViewMode === 'charts' ? 'block' : 'none'};"></div>
    <div id="compareDetails" ${compareViewMode === 'table' ? '' : 'hidden'}>
      <div class="ratings-filter-group compare-details-toolbar">
        <label>搜索 <input type="search" id="txtCompareSearch" placeholder="搜索棋手姓名" autocomplete="off"></label>
      </div>
      <div class="ratings-table-container" id="compareTableWrap" style="display: ${compareViewMode === 'table' ? 'block' : 'none'};"></div>
      <div class="ratings-pager" id="comparePager"></div>
    </div>
  `;

  document.getElementById('selCompareSystem').onchange = event => {
    currentSystem = event.target.value;
    compareTableState.page = 1;
    switchTab('compare');
  };

  const baseSelect = document.getElementById('selCompareBase');
  const targetSelect = document.getElementById('selCompareTarget');
  const swap = document.getElementById('btnSwapCompareMonths');
  const category = document.getElementById('selCompareCategory');
  const search = document.getElementById('txtCompareSearch');
  search.value = compareTableState.search;
  search.oninput = () => {
    compareTableState.search = search.value;
    compareTableState.page = 1;
    renderComparisonTable();
  };
  document.getElementById('btnExportCompareCsv').onclick = exportComparisonCsv;
  const shortcuts = [...content.querySelectorAll('.btn-compare-span')];
  const updateShortcuts = () => {
    const target = Number(targetSelect.value);
    const index = months.findIndex(m => m.month_key === target);
    const previous = index > 0 ? months[index - 1].month_key : null;
    const yearAgo = previousYearSnapshot(months, target);
    for (const [button, key] of [[shortcuts[0], previous], [shortcuts[1], yearAgo]]) {
      button.disabled = !key;
      button.dataset.base = key || '';
    }
    swap.disabled = months.length < 2 || baseSelect.value === targetSelect.value;
  };
  const refresh = () => {
    compareTableState.page = 1;
    updateShortcuts();
    syncWorkspaceUrlState();
    runComparison();
  };
  bindInactiveFilter(refresh);
  category.onchange = () => selectComparisonCategory(category.value);
  baseSelect.onchange = refresh;
  targetSelect.onchange = refresh;
  swap.onclick = () => {
    [baseSelect.value, targetSelect.value] = [targetSelect.value, baseSelect.value];
    refresh();
  };
  shortcuts.forEach(button => {
    button.onclick = () => {
      baseSelect.value = button.dataset.base;
      refresh();
    };
  });
  updateShortcuts();

  document.getElementById('btnCompareToggleCharts').onclick = () => setComparisonView('charts');
  document.getElementById('btnCompareToggleTable').onclick = () => setComparisonView('table');
  if (['new', 'dropped', 'excluded'].includes(category.value)) setComparisonView('table');

  await runComparison();
  if (version === viewVersion) syncWorkspaceUrlState();
}

function setComparisonView(mode) {
  compareViewMode = mode;
  const charts = mode === 'charts';
  document.getElementById('btnCompareToggleCharts').classList.toggle('active', charts);
  document.getElementById('btnCompareToggleTable').classList.toggle('active', !charts);
  document.getElementById('compareChartsContainer').style.display = charts ? 'block' : 'none';
  document.getElementById('compareDetails').hidden = charts;
  document.getElementById('compareTableWrap').style.display = charts ? 'none' : 'block';
  syncWorkspaceUrlState();
}

function highlightComparisonCategory() {
  const category = document.getElementById('selCompareCategory').value;
  document.querySelectorAll('#compareSummaryCards .stat-card').forEach(card => {
    const selected = card.dataset.cat === category;
    card.classList.toggle('is-active', selected);
    card.setAttribute('aria-pressed', String(selected));
  });
}

function selectComparisonCategory(category) {
  document.getElementById('selCompareCategory').value = category;
  compareTableState.page = 1;
  highlightComparisonCategory();
  if (category !== 'all') setComparisonView('table');
  renderComparisonTable();
  syncWorkspaceUrlState();
}

function previousYearSnapshot(months, target) {
  const key = String(target);
  if (key.length === 6) return months.find(m => m.month_key === target - 100)?.month_key;
  if (key.length !== 8) return null;
  const year = Number(key.slice(0, 4)) - 1;
  const month = Number(key.slice(4, 6));
  const day = Math.min(Number(key.slice(6)), new Date(Date.UTC(year, month, 0)).getUTCDate());
  const cutoff = Date.UTC(year, month - 1, day);
  const week = 7 * 86400000;
  let best = null;
  let distance = week + 1;
  for (const {month_key: snapshot} of months) {
    const date = String(snapshot);
    if (date.length !== 8 || snapshot >= target) continue;
    const delta = Math.abs(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6))) - cutoff);
    if (delta <= week && delta < distance) {
      best = snapshot;
      distance = delta;
    }
  }
  return best;
}

function setPanelStatus(status, message = '', error = false) {
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle('ratings-error', error);
}

async function runComparison() {
  const tableWrap = document.getElementById('compareTableWrap');
  const cardsWrap = document.getElementById('compareSummaryCards');
  const chartsContainer = document.getElementById('compareChartsContainer');
  const baseVal = Number(document.getElementById('selCompareBase').value);
  const targetVal = Number(document.getElementById('selCompareTarget').value);
  const exportButton = document.getElementById('btnExportCompareCsv');
  const cacheKey = `${currentSystem}:${baseVal}:${targetVal}:${inactiveFilterParam()}`;
  const url = `/api/ratings/compare?system=${encodeURIComponent(currentSystem)}&base=${baseVal}&target=${targetVal}${inactiveFilterParam()}`;
  activeComparison = null;
  exportButton.disabled = true;

  const request = ++comparisonRequest;
  const version = viewVersion;
  const isCurrent = () => version === viewVersion && request === comparisonRequest;
  const status = document.getElementById('compareStatus');
  const setBusy = (busy) => {
    for (const panel of [chartsContainer, tableWrap]) {
      panel.classList.toggle('is-loading', busy);
      panel.setAttribute('aria-busy', String(busy));
      panel.inert = busy;
    }
  };
  highlightComparisonCategory();
  if (!baseVal || !targetVal || baseVal === targetVal) {
    setBusy(false);
    setPanelStatus(status, baseVal === targetVal && baseVal ? '请选择不同的基准期与目标期。' : '至少需要两期榜单才能对比。', true);
    return;
  }

  const cached = comparisonCache?.key === cacheKey ? comparisonCache.data : null;
  if (!cached) {
    setBusy(true);
    setPanelStatus(status, '正在计算对比…');
  }
  try {
    const data = cached || await apiGet(url);
    if (!isCurrent()) return;
    comparisonCache = {key: cacheKey, data};
    activeComparison = data;
    setPanelStatus(status);
    const s = data.summary;

    if (cardsWrap) {
      cardsWrap.innerHTML = `
        <button type="button" class="stat-card" data-cat="all">
          <span class="stat-number">${s.total_players_compared}</span>
          <span class="stat-title">对比棋手总数</span>
        </button>
        <button type="button" class="stat-card stat-card--up ${s.up_count === 0 ? 'is-zero' : ''}" data-cat="up">
          <span class="stat-number">${s.up_count}</span>
          <span class="stat-title">分值上涨</span>
        </button>
        <button type="button" class="stat-card stat-card--down ${s.down_count === 0 ? 'is-zero' : ''}" data-cat="down">
          <span class="stat-number">${s.down_count}</span>
          <span class="stat-title">分值下跌</span>
        </button>
        <button type="button" class="stat-card ${s.equal_count === 0 ? 'is-zero' : ''}" data-cat="equal">
          <span class="stat-number">${s.equal_count}</span>
          <span class="stat-title">分值持平</span>
        </button>
        <button type="button" class="stat-card stat-card--new ${s.new_count === 0 ? 'is-zero' : ''}" data-cat="new">
          <span class="stat-number">${s.new_count}</span>
          <span class="stat-title">新上榜</span>
        </button>
        <button type="button" class="stat-card stat-card--dropped ${s.dropped_count === 0 ? 'is-zero' : ''}" data-cat="dropped">
          <span class="stat-number">${s.dropped_count}</span>
          <span class="stat-title">退出榜单</span>
        </button>
        <button type="button" class="stat-card stat-card--excluded ${s.excluded_count === 0 ? 'is-zero' : ''}" data-cat="excluded">
          <span class="stat-number">${s.excluded_count}</span>
          <span class="stat-title">排除记录</span>
        </button>
      `;

      highlightComparisonCategory();
      cardsWrap.querySelectorAll('.stat-card').forEach(card => {
        card.onclick = () => selectComparisonCategory(card.dataset.cat);
      });
    }

    // 渲染月度对比三大分析图表
    if (chartsContainer) {
      if (currentComparisonRenderer?.container !== chartsContainer) {
        currentComparisonRenderer = window.GoViewerRatingsChart?.createComparison(chartsContainer, {
          topN: 15,
          activeSubChart: 'all',
          onPlayerClick: openPlayerTrend
        });
      }
      currentComparisonRenderer?.setData(data);
    }

    renderComparisonTable();
  } catch (err) {
    if (isCurrent()) setPanelStatus(status, `对比失败：${err.message}`, true);
  } finally {
    if (isCurrent()) setBusy(false);
  }
}

function comparisonRows() {
  if (!activeComparison) return [];
  const category = document.getElementById('selCompareCategory').value;
  const categories = category === 'all' ? comparisonCategories : [category];
  const query = compareTableState.search.trim().toLowerCase();
  const rows = categories.flatMap(key => activeComparison.categories[key] || []);
  return sortedByNumber(rows.filter(row => row.player_clean.toLowerCase().includes(query)), compareTableState.sort);
}

function renderComparisonTable() {
  if (!activeComparison) return;
  const tableWrap = document.getElementById('compareTableWrap');
  const {limit, sort} = compareTableState;
  const rows = comparisonRows();
  const page = compareTableState.page = Math.max(1, Math.min(compareTableState.page, Math.ceil(rows.length / limit)));
  const offset = (page - 1) * limit;
  document.getElementById('btnExportCompareCsv').disabled = rows.length === 0;
  const score = value => Number.isFinite(value) ? value.toFixed(1) : '—';
  const rowsHtml = rows.slice(offset, offset + limit).map(r => `
    <tr>
      <td class="cell-player"><a href="javascript:void(0)" class="player-link" data-player="${esc(r.player_clean)}">${esc(r.player_clean)}</a>${playerProfileLinkHtml(r.player_id, r.player_clean)}</td>
      <td><span class="badge-cat badge-cat-${esc(r.category)}">${esc(r.category_label)}</span></td>
      <td class="cell-rank">${esc(r.base_rank ?? '—')}</td>
      <td class="cell-rating">${score(r.base_rating)}</td>
      <td class="cell-rank">${esc(r.target_rank ?? '—')}</td>
      <td class="cell-rating"><strong>${score(r.target_rating)}</strong></td>
      <td class="cell-diff">${formatDiff(r.rating_diff, false)}</td>
      <td class="cell-diff">${formatDiff(r.rank_diff, true)}</td>
    </tr>
  `).join('');

  tableWrap.innerHTML = `
    <table class="ratings-data-table">
      <thead>
        <tr>
          <th>棋手</th>
          <th>状态</th>
          ${sortableHeading('基准名次', 'base_rank', sort)}
          <th>基准分值</th>
          ${sortableHeading('目标名次', 'target_rank', sort)}
          ${sortableHeading('目标分值', 'target_rating', sort)}
          ${sortableHeading('等级分变化', 'rating_diff', sort)}
          ${sortableHeading('名次变动', 'rank_diff', sort)}
        </tr>
      </thead>
      <tbody>${rowsHtml || '<tr><td colspan="8" class="ratings-empty-cell">未找到匹配的对比记录。</td></tr>'}</tbody>
    </table>
  `;

  tableWrap.querySelectorAll('.player-link').forEach(link => {
    link.onclick = () => openPlayerTrend(link.dataset.player);
  });
  bindTableSort(tableWrap, sort, () => {
    compareTableState.page = 1;
    renderComparisonTable();
  });
  renderRatingsPager(document.getElementById('comparePager'), {page, limit, total: rows.length}, (page, limit) => {
    compareTableState.page = page;
    compareTableState.limit = limit;
    renderComparisonTable();
  });
}

function exportComparisonCsv() {
  if (!activeComparison) return;
  const data = activeComparison;
  const header = ['体系', '基准期', '目标期', '棋手', '状态', '基准名次', '基准分值', '目标名次', '目标分值', '等级分变化', '名次变动'];
  const rows = comparisonRows().map(row => [
    getSystemDisplayName(data.system_id), data.base_month_str, data.target_month_str,
    row.player_clean, row.category_label, row.base_rank, row.base_rating, row.target_rank,
    row.target_rating, row.rating_diff, row.rank_diff
  ]);
  const csvField = value => {
    let field = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+@-]/.test(field)) field = "'" + field;
    return `"${field.replaceAll('"', '""')}"`;
  };
  const text = [header, ...rows].map(row => row.map(csvField).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `等级分对比_${data.system_id}_${data.base_month_key}_${data.target_month_key}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getSystemDisplayName(sid) {
  const s = systemsList.find(x => x.id === sid);
  if (s) return s.display_name;
  if (sid === 'china') return '中国围棋协会等级分';
  if (sid === 'korea') return '韩国棋院等级分';
  if (sid === 'goratings') return 'GoRatings (WHR)';
  return sid;
}

// 3. 棋手历史走势视图（继承自原始 Go Ranking Tools，支持走势图与明细）
let currentChartRenderer = null;
let currentChartData = null;
let currentViewType = 'chart'; // 'chart' | 'table'
let currentChartMode = 'single-dual';
let goratingsDiffAlign = 'weekly'; // 'weekly' | 'union' (GoRatings two-diff sampling mode)
let chartSparseX = false;
let chartLabelMode = 'auto'; // 'auto' | 'none' | 'endpoint' | 'extreme' | 'all'
let chartShowPoints = 'auto';
let chartSampling = 'auto'; // 'auto' | 'all'
let chartSmooth = true;
let chartShowGrid = true;
let chartPtSize = 'auto';
let currentTimePreset = 'all';
let pendingTrendRange = null;
let currentTrendPlayers = ['柯洁'];
let compareViewMode = 'charts'; // 'charts' | 'table'
let currentComparisonRenderer = null;

async function renderTrendView(targetPlayer = '') {
  const content = document.getElementById('ratingsContent');
  const version = viewVersion;
  const systems = await loadSystems();
  if (version !== viewVersion) return;
  trendViewEvents = new AbortController();
  const {signal} = trendViewEvents;

  if (targetPlayer) {
    currentTrendPlayers = splitTrendPlayerNames(targetPlayer);
  }
  if (!currentTrendPlayers || currentTrendPlayers.length === 0) {
    currentTrendPlayers = ['柯洁'];
  }

  content.innerHTML = `
    <!-- 工具栏与经典预设集成行 -->
    <div class="ratings-toolbar trend-compact-toolbar">
      <div class="ratings-filter-group">
        <label>体系
          <select id="selTrendSystem">
            ${systems.map(s => `<option value="${esc(s.id)}" ${s.id === currentSystem ? 'selected' : ''}>${esc(s.display_name)}</option>`).join('')}
          </select>
        </label>
        ${inactiveFilterHtml()}
        <form id="trendPlayerForm" class="ratings-player-search">
          <label class="ratings-search-label" for="txtTrendPlayer">添加棋手</label>
          <input type="search" id="txtTrendPlayer" class="ratings-input" placeholder="姓名或英文名" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="trendPlayerOptions" aria-expanded="false">
          <div id="trendPlayerOptions" class="ratings-player-options" role="listbox" aria-label="棋手搜索结果" hidden></div>
          <button class="btn btn-sm" id="btnAddTrendPlayer" type="submit">添加</button>
        </form>
        <details id="trendPresets" class="ratings-style-popover">
          <summary class="btn btn-sm">预设 ▾</summary>
          <div class="trend-quick-presets-bar">
            <button type="button" class="btn btn-sm btn-preset-pill" data-players="柯洁, 申真谞" data-mode="two-diff">${chartIcon('trend', 13)} 柯申对决</button>
            <button type="button" class="btn btn-sm btn-preset-pill" data-players="柯洁, 丁浩" data-mode="two-diff">${presetFlag('CHN')} 柯丁双雄</button>
            <button type="button" class="btn btn-sm btn-preset-pill" data-players="柯洁, 李轩豪, 丁浩" data-mode="multi-rating">${presetFlag('CHN')} 中国三甲</button>
            <button type="button" class="btn btn-sm btn-preset-pill" data-sys="korea" data-players="申真谞, 朴廷桓, 卞相壹" data-mode="multi-rating">${presetFlag('KOR')} 韩国三甲</button>
            <button type="button" class="btn btn-sm btn-preset-pill" data-players="柯洁, 申真谞, 丁浩, 李轩豪, 朴廷桓" data-mode="multi-rating">${chartIcon('users', 13)} 中韩五强</button>
            <button type="button" class="btn btn-sm btn-preset-pill" data-sys="goratings" data-players="李昌镐, 李世石, 柯洁, 申真谞" data-mode="multi-rating">${chartIcon('trend', 13)} GoRatings 跨时代</button>
            <button type="button" class="btn btn-sm btn-preset-pill" data-sys="goratings" data-players="柯洁, 申真谞" data-mode="two-diff">${chartIcon('trend', 13)} WHR 柯申分差</button>
            <span id="trendCustomPresets" class="trend-custom-presets"></span>
            <button type="button" class="btn btn-sm btn-save-preset" id="btnSaveCustomPreset">保存当前预设</button>
          </div>
        </details>
      </div>

      <div id="trendSystemPills" class="trend-system-pills"></div>
    </div>

    <!-- 活跃棋手与热门点选融合栏 -->
    <div class="trend-players-unified-bar" id="trendActivePlayersBar">
      <span class="trend-section-label">对比棋手</span>
      <div class="trend-active-chips-list" id="trendActiveChipsList"></div>
      <button type="button" class="btn btn-sm" id="btnClearTrendPlayers">清空</button>
      <a id="trendBattleComparison" class="btn btn-sm" hidden>实战战绩对比 →</a>
      <span class="trend-bar-divider"></span>
      <span class="trend-section-label">热门棋手</span>
      <div class="trend-candidate-chips-list" id="trendCandidateChipsList"></div>
    </div>
    <div id="trendNotice" class="ratings-notice-wrap"></div>
    <p id="trendStatus" class="ratings-load-status" role="status" hidden></p>
    <div id="trendCardsWrap" class="ratings-summary-cards"></div>

    <!-- 图表容器与操作控制条 -->
    <div class="ratings-chart-container" id="ratingsChartContainer">
      <div class="ratings-chart-controls" id="chartControlsBar">
        <div class="ratings-chart-controls-left">
          <div class="view-toggle-group">
            <button class="view-toggle-btn ${currentViewType === 'chart' ? 'active' : ''}" id="btnToggleChart" type="button">${chartIcon('chart')} 走势图表</button>
            <button class="view-toggle-btn ${currentViewType === 'table' ? 'active' : ''}" id="btnToggleTable" type="button">${chartIcon('table')} 明细表格</button>
          </div>
          <label>模式
            <select id="selChartMode"></select>
          </label>
          <div class="trend-time-presets-bar" id="goratingsDiffAlignWrap" style="display: none;">
            <span class="trend-time-label">采样</span>
            <button type="button" class="btn btn-sm btn-time-pill btn-align-pill ${goratingsDiffAlign !== 'union' ? 'active' : ''}" data-align="weekly" title="按自然周（周五）均匀采样">自然周</button>
            <button type="button" class="btn btn-sm btn-time-pill btn-align-pill ${goratingsDiffAlign === 'union' ? 'active' : ''}" data-align="union" title="取两位棋手所有对局日并集并前值延续">对局日并集</button>
          </div>
          <div class="trend-time-presets-bar" id="trendTimePresetsBar">
            <span class="trend-time-label">区间</span>
            ${trendPresets.map(([id, label]) => `<button type="button" class="btn btn-sm btn-time-pill" data-range="${id}">${label}</button>`).join('')}
          </div>
          <label>从
            <select id="selChartStartMonth"></select>
          </label>
          <label>至
            <select id="selChartEndMonth"></select>
          </label>
        </div>
        <div class="ratings-chart-controls-right">
          <details class="ratings-style-popover chart-only-ctrl" id="ratingsStylePopover">
            <summary class="btn btn-sm">显示设置 ▾</summary>
            <div class="ratings-style-menu">
              <label class="chart-only-ctrl">点大小
                <select id="selChartPointSize" class="ratings-select">
                  <option value="auto" ${chartPtSize === 'auto' ? 'selected' : ''}>自动</option>
                  <option value="3" ${chartPtSize === '3' ? 'selected' : ''}>极小 (3px)</option>
                  <option value="5" ${chartPtSize === '5' ? 'selected' : ''}>小 (5px)</option>
                  <option value="7" ${chartPtSize === '7' ? 'selected' : ''}>中 (7px)</option>
                  <option value="9" ${chartPtSize === '9' ? 'selected' : ''}>大 (9px)</option>
                </select>
              </label>
              <label class="chart-only-ctrl">标注
                <select id="selChartLabelMode" class="ratings-select">
                  <option value="auto" ${chartLabelMode === 'auto' ? 'selected' : ''}>自动</option>
                  <option value="endpoint" ${chartLabelMode === 'endpoint' ? 'selected' : ''}>仅端点</option>
                  <option value="extreme" ${chartLabelMode === 'extreme' ? 'selected' : ''}>端点与极值</option>
                  <option value="all" ${chartLabelMode === 'all' ? 'selected' : ''}>全部</option>
                  <option value="none" ${chartLabelMode === 'none' ? 'selected' : ''}>不显示</option>
                </select>
              </label>
              <label class="chart-only-ctrl">密度
                <select id="selChartDensity" class="ratings-select" title="长跨度日期轴可只看概览点或全部原始点">
                  <option value="auto" ${chartSampling === 'auto' ? 'selected' : ''}>自动</option>
                  <option value="all" ${chartSampling === 'all' ? 'selected' : ''}>全部</option>
                </select>
              </label>
              <label class="chart-only-ctrl">数据点
                <select id="selChartPoints" class="ratings-select">
                  ${[['auto', '自动'], ['on', '显示全部'], ['off', '隐藏']].map(([value, label]) => `<option value="${value}" ${chartShowPoints === value ? 'selected' : ''}>${label}</option>`).join('')}
                </select>
              </label>
              <div class="ratings-style-checks">
                <label class="ratings-checkbox-label chart-only-ctrl">
                  <input type="checkbox" id="chkChartSmooth" ${chartSmooth ? 'checked' : ''}> 平滑曲线
                </label>
                <label class="ratings-checkbox-label chart-only-ctrl">
                  <input type="checkbox" id="chkChartGrid" ${chartShowGrid ? 'checked' : ''}> 网格
                </label>
                <label class="ratings-checkbox-label chart-only-ctrl">
                  <input type="checkbox" id="chkChartSparse" ${chartSparseX ? 'checked' : ''}> 精简横轴
                </label>
              </div>
            </div>
          </details>
          <button class="btn btn-sm chart-only-ctrl" id="btnFullscreenChart" type="button" title="全屏查看大图">${chartIcon('expand')} 全屏</button>
          <details class="ratings-style-popover ratings-export-popover" id="ratingsExportPopover">
            <summary class="btn btn-sm">导出 ▾</summary>
            <div class="ratings-style-menu">
              <button class="btn btn-sm" id="btnCopyChartData" type="button">${chartIcon('copy')} 复制数据</button>
              <button class="btn btn-sm chart-only-ctrl" id="btnExportChartPng" type="button">${chartIcon('download')} 导出 PNG</button>
              <button class="btn btn-sm chart-only-ctrl" id="btnExportChartSvg" type="button">${chartIcon('download')} 导出 SVG</button>
            </div>
          </details>
        </div>
      </div>
      <div class="ratings-trend-plot">
        <button class="btn btn-sm ratings-reset-zoom" id="btnResetTrendZoom" type="button" hidden>重置缩放</button>
        <div id="trendChartWrap" class="ratings-chart-svg-wrap" style="display: ${currentViewType === 'chart' ? 'block' : 'none'};"></div>
      </div>
      <p id="trendInteractionHint" class="ratings-chart-note chart-only-ctrl"></p>
    </div>

    <div class="ratings-table-container" id="trendTableWrap" style="display: ${currentViewType === 'table' ? 'block' : 'none'};"></div>
  `;

  const searchInput = document.getElementById('txtTrendPlayer');
  const systemSelect = document.getElementById('selTrendSystem');
  const presets = document.getElementById('trendPresets');
  for (const panel of [presets, document.getElementById('ratingsStylePopover'), document.getElementById('ratingsExportPopover')]) {
    document.addEventListener('pointerdown', event => {
      if (panel.open && !panel.contains(event.target)) panel.open = false;
    }, {signal});
    panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !panel.open) return;
      event.preventDefault();
      event.stopPropagation();
      panel.open = false;
      panel.querySelector('summary').focus();
    });
  }

  const refreshPlayers = () => {
    renderActivePlayerChips();
    renderCandidateChips();
    syncWorkspaceUrlState();
    runPlayerTrend();
  };
  bindInactiveFilter(runPlayerTrend);
  const addPlayers = (pickedName) => {
    const names = splitTrendPlayerNames(searchInput.value);
    if (pickedName) names[names.length ? names.length - 1 : 0] = pickedName;
    if (!names.length) return;
    currentTrendPlayers = [...new Set([...currentTrendPlayers, ...names])];
    searchInput.value = '';
    suggestions.hide();
    refreshPlayers();
    searchInput.focus();
  };
  const suggestions = bindPlayerSuggestions(
    searchInput, document.getElementById('trendPlayerOptions'),
    () => searchInput.value.split(/[,，]/).at(-1).trim(),
    async query => {
      if (systemSelect.value !== 'goratings') return searchPlayerDirectory(query);
      const result = await apiGet(`/api/ratings/goratings/players?q=${encodeURIComponent(query)}&limit=12`);
      return (result.players || []).map(player => ({
        value: player.name_zh || player.name_en,
        label: player.name_zh || player.name_en,
        detail: [player.name_zh ? player.name_en : '', player.country].filter(Boolean).join(' · ')
      }));
    },
    item => addPlayers(item.value), signal
  );
  document.getElementById('trendPlayerForm').onsubmit = event => {
    event.preventDefault();
    addPlayers();
  };
  document.getElementById('btnClearTrendPlayers').onclick = () => {
    currentTrendPlayers = [];
    searchInput.value = '';
    suggestions.hide();
    refreshPlayers();
    searchInput.focus();
  };
  systemSelect.onchange = () => {
    currentSystem = systemSelect.value;
    suggestions.hide();
    refreshPlayers();
  };

  bindTrendPresets(presets, systems, (players, system, mode) => {
    if (system) systemSelect.value = system;
    currentSystem = systemSelect.value;
    currentTrendPlayers = players;
    currentChartMode = mode;
    searchInput.value = '';
    suggestions.hide();
    presets.open = false;
    presets.querySelector('summary').focus();
    refreshPlayers();
  });
  renderActivePlayerChips();
  renderCandidateChips();

  // GoRatings 双人分差采样模式切换（自然周默认 vs LOCF 并集）
  document.querySelectorAll('.btn-align-pill').forEach(btn => {
    btn.onclick = () => {
      const nextAlign = btn.dataset.align === 'union' ? 'union' : 'weekly';
      if (goratingsDiffAlign === nextAlign) return;
      goratingsDiffAlign = nextAlign;
      document.querySelectorAll('.btn-align-pill').forEach(b => {
        b.classList.toggle('active', b.dataset.align === goratingsDiffAlign);
      });
      syncWorkspaceUrlState();
      runPlayerTrend();
    };
  });

  // 时间跨度预设点击
  document.querySelectorAll('.btn-time-pill[data-range]').forEach(btn => {
    btn.onclick = () => {
      applyTimePreset(btn.dataset.range);
    };
  });
  document.getElementById('btnResetTrendZoom').onclick = () => {
    applyTimePreset('all');
    document.querySelector('[data-range="all"]').focus();
  };

  const syncControlVisibility = () => {
    const isChart = currentViewType === 'chart';
    if (!isChart) document.getElementById('ratingsStylePopover').open = false;
    document.querySelectorAll('.chart-only-ctrl').forEach(el => {
      el.style.display = isChart ? '' : 'none';
    });
    syncTrendZoom();
  };

  document.getElementById('btnToggleChart').onclick = () => {
    currentViewType = 'chart';
    document.getElementById('btnToggleChart').classList.add('active');
    document.getElementById('btnToggleTable').classList.remove('active');
    document.getElementById('trendChartWrap').style.display = 'block';
    document.getElementById('trendTableWrap').style.display = 'none';
    syncControlVisibility();
    syncWorkspaceUrlState();
  };

  document.getElementById('btnToggleTable').onclick = () => {
    currentViewType = 'table';
    document.getElementById('btnToggleTable').classList.add('active');
    document.getElementById('btnToggleChart').classList.remove('active');
    document.getElementById('trendChartWrap').style.display = 'none';
    document.getElementById('trendTableWrap').style.display = 'block';
    syncControlVisibility();
    syncWorkspaceUrlState();
  };

  document.getElementById('selChartPointSize').onchange = (e) => {
    chartPtSize = e.target.value;
    renderChartPlot();
  };

  syncControlVisibility();

  const initialSizeSelect = document.getElementById('selChartPointSize');
  if (initialSizeSelect) initialSizeSelect.disabled = chartShowPoints === 'off';

  document.getElementById('selChartMode').onchange = (e) => {
    currentChartMode = e.target.value;
    syncGoRatingsAlignVisibility();
    renderActivePlayerChips();
    renderChartPlot();
    renderTrendTable(document.getElementById('trendTableWrap'), currentChartData);
    syncWorkspaceUrlState();
  };

  document.getElementById('selChartStartMonth').onchange = () => {
    currentTimePreset = 'custom';
    updateTimePillActive();
    renderChartPlot();
    renderTrendTable(document.getElementById('trendTableWrap'), currentChartData);
  };

  document.getElementById('selChartEndMonth').onchange = () => {
    currentTimePreset = 'custom';
    updateTimePillActive();
    renderChartPlot();
    renderTrendTable(document.getElementById('trendTableWrap'), currentChartData);
  };

  document.getElementById('chkChartSmooth').onchange = (e) => {
    chartSmooth = e.target.checked;
    renderChartPlot();
  };

  document.getElementById('chkChartGrid').onchange = (e) => {
    chartShowGrid = e.target.checked;
    renderChartPlot();
  };

  document.getElementById('chkChartSparse').onchange = (e) => {
    chartSparseX = e.target.checked;
    renderChartPlot();
  };

  document.getElementById('selChartPoints').onchange = (e) => {
    chartShowPoints = e.target.value;
    const sizeSelect = document.getElementById('selChartPointSize');
    if (sizeSelect) sizeSelect.disabled = chartShowPoints === 'off';
    renderChartPlot();
  };

  document.getElementById('selChartLabelMode').onchange = (e) => {
    chartLabelMode = e.target.value;
    renderChartPlot();
  };

  document.getElementById('selChartDensity').onchange = (e) => {
    chartSampling = e.target.value;
    renderChartPlot();
  };

  document.getElementById('btnFullscreenChart').onclick = () => {
    if (currentChartRenderer) {
      currentChartRenderer.openFullscreen(getSystemDisplayName(currentSystem));
    }
  };

  document.getElementById('btnCopyChartData').onclick = () => {
    if (currentChartRenderer) {
      const ok = currentChartRenderer.copyDataTsv();
      if (ok) {
        setRatingsStatus('走势数据已复制至剪贴板（TSV 格式），可直接在 Excel 中粘贴！', false);
      }
    }
  };

  document.getElementById('btnExportChartPng').onclick = () => {
    if (currentChartRenderer) {
      const modeLabel = window.GoViewerRatingsChart?.MODES[currentChartMode] || currentChartMode;
      const pName = (currentChartData?.players || []).map(p => p.player_clean).join('_');
      const filename = `${getSystemDisplayName(currentSystem)}_${modeLabel}_${pName}`;
      currentChartRenderer.exportPng(filename);
    }
  };

  document.getElementById('btnExportChartSvg').onclick = () => {
    if (currentChartRenderer) {
      const modeLabel = window.GoViewerRatingsChart?.MODES[currentChartMode] || currentChartMode;
      const pName = (currentChartData?.players || []).map(p => p.player_clean).join('_');
      const filename = `${getSystemDisplayName(currentSystem)}_${modeLabel}_${pName}`;
      currentChartRenderer.exportSvg(filename);
    }
  };

  await runPlayerTrend();
}

async function searchPlayerDirectory(query) {
  const result = await window.GoStatsDataClient.searchPlayers(query, 12);
  return (result.items || []).map(player => ({
    value: player.name_zh || player.name_native || player.romanized,
    label: player.name_zh || player.name_native || player.romanized,
    id: player.id,
    detail: [
      player.romanized || player.name_native,
      player.nationality && (window.GoViewerFlags?.info(player.nationality)?.name || player.nationality),
      player.default_rank,
      player.birth_date
    ].filter(Boolean).join(' · ')
  }));
}

function bindPlayerSuggestions(input, list, query, search, pick, signal) {
  let items = [];
  let index = -1;
  let generation = 0;
  let timer;
  const hide = () => {
    clearTimeout(timer);
    generation++;
    items = [];
    index = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const focusItem = (next) => {
    index = next;
    const option = list.children[index];
    input.setAttribute('aria-activedescendant', option.id);
    for (const item of list.children) item.setAttribute('aria-selected', String(item === option));
    option.scrollIntoView({block: 'nearest'});
  };
  input.addEventListener('input', () => {
    hide();
    const term = query();
    if (!term) return;
    const request = generation;
    timer = setTimeout(async () => {
      try {
        const found = await search(term);
        if (request !== generation || signal.aborted || term !== query() || document.activeElement !== input) return;
        items = found.filter(item => item.value);
        if (!items.length) return;
        list.innerHTML = items.map((item, i) => `
          <div id="${list.id}-${i}" role="option" aria-selected="false" data-index="${i}">
            <span>${esc(item.label)}</span>
            ${item.detail ? `<small>${esc(item.detail)}</small>` : ''}
          </div>
        `).join('');
        list.hidden = false;
        input.setAttribute('aria-expanded', 'true');
      } catch (_) {}
    }, 180);
  }, {signal});
  input.addEventListener('blur', hide, {signal});
  input.addEventListener('keydown', event => {
    if (event.isComposing || list.hidden) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? (index + 1) % items.length
        : (index <= 0 ? items.length - 1 : index - 1);
      focusItem(next);
    } else if (event.key === 'Enter' && index >= 0) {
      event.preventDefault();
      pick(items[index]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
  }, {signal});
  list.addEventListener('mousedown', event => event.preventDefault(), {signal});
  list.addEventListener('click', event => {
    const option = event.target.closest('[data-index]');
    if (option) pick(items[Number(option.dataset.index)]);
  }, {signal});
  signal.addEventListener('abort', hide, {once: true});
  return {hide};
}

function bindTrendPresets(presets, systems, apply) {
  const storageKey = 'go_viewer_rating_custom_presets_v1';
  const wrap = document.getElementById('trendCustomPresets');
  const modes = window.GoViewerRatingsChart.MODES;
  const knownSystems = new Set(systems.map(system => system.id));
  const read = () => {
    try {
      const list = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return Array.isArray(list) ? list.filter(item =>
        typeof item?.label === 'string' && typeof item.players === 'string' &&
        splitTrendPlayerNames(item.players).length && knownSystems.has(item.sys) &&
        Object.hasOwn(modes, item.mode)
      ) : [];
    } catch (_) {
      return [];
    }
  };
  const write = (list) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(list));
      render();
      return true;
    } catch (_) {
      setRatingsStatus('无法保存本地预设。', true);
      return false;
    }
  };
  const render = () => {
    wrap.innerHTML = read().map((item, index) => `
      <span class="custom-preset-item">
        <button type="button" class="btn btn-sm btn-preset-pill" data-sys="${esc(item.sys)}" data-players="${esc(item.players)}" data-mode="${esc(item.mode)}" title="${esc(getSystemDisplayName(item.sys))} · ${esc(modes[item.mode])}">${esc(item.label)}</button>
        <button type="button" class="custom-preset-del" data-index="${index}" aria-label="删除预设 ${esc(item.label)}">×</button>
      </span>
    `).join('');
  };
  presets.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.matches('.btn-preset-pill')) {
      apply(splitTrendPlayerNames(button.dataset.players), button.dataset.sys, button.dataset.mode);
    } else if (button.matches('.custom-preset-del')) {
      if (write(read().filter((_, index) => index !== Number(button.dataset.index)))) {
        document.getElementById('btnSaveCustomPreset').focus();
      }
    }
  });
  document.getElementById('btnSaveCustomPreset').onclick = () => {
    if (!currentTrendPlayers.length || !currentChartData) return;
    const list = read();
    const players = currentTrendPlayers.join(', ');
    if (list.some(item => item.players === players && item.sys === currentSystem && item.mode === currentChartMode)) {
      setRatingsStatus('当前组合与图表模式已保存。');
      return;
    }
    if (list.length >= 12) {
      setRatingsStatus('已保存 12 个预设，请先删除一个。', true);
      return;
    }
    const names = currentTrendPlayers.slice(0, 3).join('·');
    const label = currentTrendPlayers.length > 3 ? `${names}等${currentTrendPlayers.length}人` : names;
    if (write([...list, {label, sys: currentSystem, players, mode: currentChartMode}])) {
      setRatingsStatus(`已保存预设「${label}」。`);
    }
  };
  render();
}

function renderActivePlayerChips() {
  const listWrap = document.getElementById('trendActiveChipsList');
  if (!listWrap) return;
  const players = currentChartData?.players || [];
  const hasIndividualLines = currentChartMode === 'multi-rating' || currentChartMode === 'multi-rank';
  const chart = window.GoViewerRatingsChart;
  const colors = hasIndividualLines ? chart.getPlayerColors(players) : new Map();
  const findPlayer = name => players.find(player => player.searched_name === name || player.player_clean === name);
  const battleLink = document.getElementById('trendBattleComparison');
  const battleHref = battleComparisonHref(currentTrendPlayers.map(findPlayer));
  battleLink.hidden = !battleHref;
  if (battleHref) battleLink.href = battleHref;
  else battleLink.removeAttribute('href');
  const canColor = player => Boolean(player && colors.get(player));

  listWrap.innerHTML = currentTrendPlayers.map(name => {
    const player = findPlayer(name);
    const color = colors.get(player);
    return `
      <span class="trend-active-chip"${color ? ` style="--chip-color: ${color};"` : ''} data-player="${esc(name)}">
        ${canColor(player) ? `<button type="button" class="chip-color-dot" aria-label="切换 ${esc(name)} 曲线颜色" title="切换曲线颜色"></button>` : ''}
        <span class="chip-name">${esc(name)}</span>
        ${playerProfileLinkHtml(player?.player_id, name)}
        <button type="button" class="chip-remove-btn" aria-label="移除 ${esc(name)}" title="移出对比">✕</button>
      </span>
    `;
  }).join('');

  listWrap.querySelectorAll('.trend-active-chip').forEach(chip => {
    const name = chip.dataset.player;
    const player = findPlayer(name);
    const dot = chip.querySelector('.chip-color-dot');
    if (dot) {
      const updateFocus = () => currentChartRenderer?.focusPlayer(chip.matches(':hover, :focus-within') ? player : null);
      for (const event of ['pointerenter', 'pointerleave', 'focusin', 'focusout']) {
        chip.addEventListener(event, () => queueMicrotask(updateFocus));
      }
      dot.onclick = () => {
        if (!chart.cyclePlayerColor(player, players)) {
          setRatingsStatus('同图配色已用完。');
          return;
        }
        renderActivePlayerChips();
        renderChartPlot();
        [...listWrap.children].find(item => item.dataset.player === name)?.querySelector('.chip-color-dot')?.focus();
      };
    }
    chip.querySelector('.chip-remove-btn').onclick = () => {
      currentTrendPlayers = currentTrendPlayers.filter(item => item !== name);
      renderActivePlayerChips();
      renderCandidateChips();
      document.getElementById('txtTrendPlayer').focus();
      runPlayerTrend();
    };
  });
}

// 辅助：渲染热门棋手快捷点选条
function renderCandidateChips() {
  const listWrap = document.getElementById('trendCandidateChipsList');
  if (!listWrap) return;
  const popular = ['柯洁', '申真谞', '丁浩', '李轩豪', '王星昊', '朴廷桓', '卞相壹', '杨鼎新', '党毅飞', '连笑', '崔精', '一力辽'];

  listWrap.innerHTML = popular.map(name => {
    const isAct = currentTrendPlayers.includes(name);
    return `
      <button type="button" class="btn btn-sm btn-quick-player ${isAct ? 'active' : ''}" data-player="${esc(name)}" aria-pressed="${isAct}">
        ${isAct ? '✓ ' : '+ '}${esc(name)}
      </button>
    `;
  }).join('');

  listWrap.querySelectorAll('.btn-quick-player').forEach(btn => {
    btn.onclick = () => {
      const name = btn.dataset.player;
      if (currentTrendPlayers.includes(name)) {
        currentTrendPlayers = currentTrendPlayers.filter(x => x !== name);
      } else {
        currentTrendPlayers.push(name);
      }
      renderActivePlayerChips();
      renderCandidateChips();
      runPlayerTrend();
    };
  });
}

// 辅助：快速应用时间区间预设
function applyTimePreset(range) {
  const startSel = document.getElementById('selChartStartMonth');
  const endSel = document.getElementById('selChartEndMonth');
  if (!startSel || !endSel || !currentChartData || !currentChartData.months) return;

  const months = trendTimeOptions(currentChartData);
  if (!months.length) return;
  currentTimePreset = range;
  [startSel.value, endSel.value] = timePresetBounds(range, months);
  updateTimePillActive();
  renderChartPlot();
  renderTrendTable(document.getElementById('trendTableWrap'), currentChartData);
}

function dateTimeline(rows) {
  const keys = new Map();
  for (const row of rows) {
    const date = row.date || row.month_str;
    const key = window.GoViewerRatingsChart.plotTimeKey(row, true);
    if (key >= 1000000) keys.set(key, {month_key: key, date, month_str: date});
  }
  return [...keys.values()].sort((a, b) => a.month_key - b.month_key);
}

function trendTimeOptions(data) {
  if (data.time_scale !== 'date') return data.months || [];
  return dateTimeline([
    ...data.months,
    ...data.players.flatMap(player => player.annual_snapshots || []),
    ...(data.diff_series || [])
  ]);
}

function timePresetBounds(range, months) {
  const end = months.at(-1).month_key;
  return [months.find(month => month.month_key >= timePresetCutoff(range, end))?.month_key ?? months[0].month_key, end];
}

function timePresetCutoff(range, end) {
  const isDate = String(end).length === 8;
  if (range === 'all' || range === 'custom') return 0;
  if (range === 'year') return new Date().getFullYear() * (isDate ? 10000 : 100) + (isDate ? 101 : 1);
  const years = Number.parseInt(range, 10);
  if (isDate) {
    const year = Math.floor(end / 10000) - years;
    const month = Math.floor(end / 100) % 100;
    const day = Math.min(end % 100, new Date(Date.UTC(year, month, 0)).getUTCDate());
    return year * 10000 + month * 100 + day;
  }
  const year = Math.floor(end / 100) - years;
  const month = end % 100;
  return month === 12 ? (year + 1) * 100 + 1 : year * 100 + month + 1;
}

function trendBounds() {
  if (pendingTrendRange?.bounds && !currentChartData) return pendingTrendRange.bounds.map(Number).sort((a, b) => a - b);
  return ['selChartStartMonth', 'selChartEndMonth'].map(id => Number(document.getElementById(id)?.value)).sort((a, b) => a - b);
}

function trendRangeFilter(chartData, bounds) {
  const isDate = chartData.time_scale === 'date';
  const [start, end] = bounds;
  return row => {
    if (!start || !end) return true;
    const key = window.GoViewerRatingsChart.plotTimeKey(row, isDate);
    return key >= start && key <= end;
  };
}

function syncTrendZoom() {
  const reset = document.getElementById('btnResetTrendZoom');
  if (reset) reset.hidden = currentViewType !== 'chart' || currentTimePreset !== 'custom' || !currentChartData;
}

function updateTimePillActive() {
  document.querySelectorAll('.btn-time-pill[data-range]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.range === currentTimePreset);
  });
  syncTrendZoom();
}

function syncGoRatingsAlignVisibility() {
  const wrap = document.getElementById('goratingsDiffAlignWrap');
  if (!wrap) return;
  const isGoTwoDiff = (currentChartData?.system_id === 'goratings' || currentSystem === 'goratings')
    && (currentChartData?.players?.length === 2)
    && currentChartMode === 'two-diff';
  wrap.style.display = isGoTwoDiff ? '' : 'none';
  wrap.querySelectorAll('.btn-align-pill').forEach(b => {
    b.classList.toggle('active', b.dataset.align === goratingsDiffAlign);
  });
}

async function runPlayerTrend() {
  const tableWrap = document.getElementById('trendTableWrap');
  const cardsWrap = document.getElementById('trendCardsWrap');
  const chartWrap = document.getElementById('trendChartWrap');
  const noticeWrap = document.getElementById('trendNotice');
  const pillsWrap = document.getElementById('trendSystemPills');
  const sysSelect = document.getElementById('selTrendSystem');
  const savePreset = document.getElementById('btnSaveCustomPreset');
  const status = document.getElementById('trendStatus');
  if (!chartWrap) return;

  const request = ++trendRequest;
  const version = viewVersion;
  const isCurrent = () => version === viewVersion && request === trendRequest;
  const setBusy = busy => {
    for (const panel of [chartWrap, tableWrap]) {
      panel.classList.toggle('is-loading', busy);
      panel.setAttribute('aria-busy', String(busy));
      panel.inert = busy;
    }
    savePreset.disabled = busy || !currentChartData || currentChartData.system_id !== currentSystem;
  };
  currentSystem = sysSelect.value;
  const inactiveFilter = document.getElementById('chkIncludeInactive').parentElement;
  inactiveFilter.hidden = currentSystem !== 'china';
  const playerList = [...currentTrendPlayers];
  syncWorkspaceUrlState();
  if (!playerList.length) {
    currentChartRenderer?.destroy();
    currentChartRenderer = null;
    currentChartData = null;
    renderActivePlayerChips();
    noticeWrap.replaceChildren();
    cardsWrap.replaceChildren();
    pillsWrap.replaceChildren();
    chartWrap.innerHTML = '<div class="ratings-chart-empty">添加棋手以查看走势。</div>';
    tableWrap.replaceChildren();
    updateChartControls(null);
    syncGoRatingsAlignVisibility();
    setPanelStatus(status);
    setBusy(false);
    return;
  }

  setPanelStatus(status, '正在加载走势…');
  setBusy(true);
  let loaded = false;
  try {
    let chartData = null;
    if (playerList.length > 1) {
      // 多人查询模式
      const alignParam = currentSystem === 'goratings' ? `&align=${encodeURIComponent(goratingsDiffAlign)}` : '';
      const data = await apiGet(`/api/ratings/multi-history?system=${encodeURIComponent(currentSystem)}&players=${encodeURIComponent(playerList.join(','))}${alignParam}${inactiveFilterParam()}`);
      if (!isCurrent()) return;
      chartData = data;
      pillsWrap.replaceChildren();
      if (noticeWrap) {
        if (currentSystem === 'goratings' || chartData.time_scale === 'date') {
          noticeWrap.innerHTML = `
            <div class="ratings-info-banner">
              <span class="info-icon">${chartIcon('info')}</span>
              <span>${esc(chartData.methodology_note || 'GoRatings 使用 WHR 全历史模型按全部已收录对局估计棋手各时期实力；双人分差图默认按自然周采样，可切换对局日并集 LOCF。')}</span>
            </div>
          `;
        } else {
          noticeWrap.innerHTML = '';
        }
      }
    } else {
      // 单人查询模式
      const data = await apiGet(`/api/ratings/history?system=${encodeURIComponent(currentSystem)}&player=${encodeURIComponent(playerList[0])}${inactiveFilterParam()}`);
      if (!isCurrent()) return;
      if (data.auto_switched && data.system_id && data.system_id !== currentSystem) {
        currentSystem = data.system_id;
        if (sysSelect) sysSelect.value = data.system_id;
        inactiveFilter.hidden = currentSystem !== 'china';
        const unit = data.system_id === 'goratings' ? '个对局日' : '个月';
        if (noticeWrap) {
          noticeWrap.innerHTML = `
            <div class="ratings-info-banner">
              <span class="info-icon">${chartIcon('info')}</span>
              <span>棋手 ${esc(data.player_clean)} 在原体系未收录，已自动切换至 ${esc(getSystemDisplayName(data.system_id))}（共 ${data.total_records} ${unit}记录）。</span>
            </div>
          `;
        }
      } else if (noticeWrap) {
        if (data.system_id === 'goratings' || data.time_scale === 'date') {
          noticeWrap.innerHTML = `
            <div class="ratings-info-banner">
              <span class="info-icon">${chartIcon('info')}</span>
              <span>${esc(data.methodology_note || 'GoRatings 采用 WHR 全历史模型回算分值，年度与实时排名来自官网快照。')}</span>
            </div>
          `;
        } else {
          noticeWrap.innerHTML = '';
        }
      }

      // 快捷体系药丸
      if (pillsWrap && data.available_systems) {
        const otherSys = Object.keys(data.available_systems).filter(k => k !== currentSystem);
        if (otherSys.length > 0) {
          pillsWrap.innerHTML = `
            <span class="pills-label">其他收录体系：</span>
            ${otherSys.map(k => `
              <button class="btn btn-sm btn-sys-pill" type="button" data-sys="${esc(k)}">
                ${esc(getSystemDisplayName(k))} (${data.available_systems[k]}${k === 'goratings' ? '个对局日' : '个月'})
              </button>
            `).join('')}
          `;
          pillsWrap.querySelectorAll('.btn-sys-pill').forEach(pill => {
            pill.onclick = () => {
              currentSystem = pill.dataset.sys;
              if (sysSelect) sysSelect.value = pill.dataset.sys;
              runPlayerTrend();
            };
          });
        } else {
          pillsWrap.innerHTML = '';
        }
      } else if (pillsWrap) {
        pillsWrap.innerHTML = '';
      }

      chartData = {
        system_id: data.system_id,
        time_scale: data.time_scale || (data.system_id === 'goratings' ? 'date' : 'month'),
        methodology_note: data.methodology_note || null,
        players: [{
          searched_name: data.searched_player,
          player_clean: data.player_clean,
          player_id: data.player_id || null,
          country: data.country || null,
          name_en: data.name_en || null,
          total_records: data.total_records,
          history: data.history,
          annual_snapshots: data.annual_snapshots || [],
          available_systems: data.available_systems
        }],
        months: data.months || (data.history || []).map(h => ({
          month_key: h.month_key,
          month_str: h.date || h.month_str,
          date: h.date || null
        })),
        diff_series: []
      };
    }

    const sameSystem = currentChartData?.system_id === chartData.system_id;
    if (chartData.time_scale === 'date') {
      chartData.months = dateTimeline(chartData.players.flatMap(player => player.history || []));
    }
    currentChartData = chartData;
    if (!sameSystem) currentTimePreset = pendingTrendRange?.preset || 'all';
    updateChartControls(chartData);
    pendingTrendRange = null;
    renderActivePlayerChips();
    syncGoRatingsAlignVisibility();

    // 绘制等级分矢量图表
    renderChartPlot();

    // 渲染数据表格
    renderTrendTable(tableWrap, chartData);
    syncWorkspaceUrlState();
    setPanelStatus(status);
    loaded = true;
  } catch (err) {
    if (isCurrent()) setPanelStatus(status, `走势加载失败：${err.message}`, true);
  } finally {
    if (isCurrent()) {
      setBusy(false);
      savePreset.disabled = !loaded;
    }
  }
}

function updateChartControls(chartData) {
  const modeSelect = document.getElementById('selChartMode');
  const startSelect = document.getElementById('selChartStartMonth');
  const endSelect = document.getElementById('selChartEndMonth');
  if (!modeSelect || !startSelect || !endSelect) return;

  const pCount = chartData?.players.length || 0;
  const previousBounds = pendingTrendRange?.bounds || [startSelect.value, endSelect.value];
  modeSelect.disabled = startSelect.disabled = endSelect.disabled = !pCount;
  let modeOptions = [];
  if (pCount === 1) {
    modeOptions = [
      { id: 'single-dual', label: '单人-独立双线' },
      { id: 'single-circle', label: '单人-点圈标注' }
    ];
    if (currentChartMode !== 'single-dual' && currentChartMode !== 'single-circle') {
      currentChartMode = 'single-dual';
    }
  } else if (pCount === 2) {
    modeOptions = [
      { id: 'two-diff', label: '双人-分差图' },
      { id: 'multi-rating', label: '多人-对比等级分' },
      { id: 'multi-rank', label: '多人-对比排名' }
    ];
    if (!['two-diff', 'multi-rating', 'multi-rank'].includes(currentChartMode)) {
      currentChartMode = 'two-diff';
    }
  } else if (pCount > 2) {
    modeOptions = [
      { id: 'multi-rating', label: '多人-对比等级分' },
      { id: 'multi-rank', label: '多人-对比排名' }
    ];
    if (!['multi-rating', 'multi-rank'].includes(currentChartMode)) {
      currentChartMode = 'multi-rating';
    }
  }

  modeSelect.innerHTML = modeOptions.map(m => `
    <option value="${m.id}" ${m.id === currentChartMode ? 'selected' : ''}>${esc(m.label)}</option>
  `).join('');

  // 填充起止月份下拉
  const months = chartData ? trendTimeOptions(chartData) : [];
  const first = months[0]?.month_key;
  const last = months.at(-1)?.month_key;
  for (const button of document.querySelectorAll('#trendTimePresetsBar [data-range]')) {
    const range = button.dataset.range;
    const cutoff = timePresetCutoff(range, last);
    button.disabled = !months.length || (range === 'year' ? cutoff > last :
      range !== 'all' && (cutoff <= first || cutoff > last));
  }
  if (months.length > 0) {
    startSelect.innerHTML = months.map((m, idx) => `
      <option value="${m.month_key}" ${idx === 0 ? 'selected' : ''}>${esc(m.month_str)}</option>
    `).join('');
    endSelect.innerHTML = months.map((m, idx) => `
      <option value="${m.month_key}" ${idx === months.length - 1 ? 'selected' : ''}>${esc(m.month_str)}</option>
    `).join('');
    if (currentTimePreset === 'custom') {
      const keys = months.map(month => String(month.month_key));
      if (keys.includes(previousBounds[0]) && keys.includes(previousBounds[1])) {
        [startSelect.value, endSelect.value] = previousBounds;
      } else {
        currentTimePreset = 'all';
      }
    } else {
      if (timePresetCutoff(currentTimePreset, last) > last) currentTimePreset = 'all';
      [startSelect.value, endSelect.value] = timePresetBounds(currentTimePreset, months);
    }
  } else {
    startSelect.innerHTML = '';
    endSelect.innerHTML = '';
  }
  updateTimePillActive();
}

function renderChartPlot() {
  const chartWrap = document.getElementById('trendChartWrap');
  if (!chartWrap || !currentChartData) return;

  const [startKey, endKey] = trendBounds();
  renderTrendStatsCards(document.getElementById('trendCardsWrap'), currentChartData, [startKey, endKey]);
  const hint = document.getElementById('trendInteractionHint');
  hint.textContent = ['multi-rating', 'multi-rank'].includes(currentChartMode)
    ? '拖拽画布框选放大 · 点击图例隐藏单条曲线 · 点击棋手色点换色'
    : '拖拽画布框选放大';
  syncTrendZoom();
  syncWorkspaceUrlState();
  const sparseX = Boolean(document.getElementById('chkChartSparse')?.checked);
  const smooth = Boolean(document.getElementById('chkChartSmooth')?.checked ?? true);
  const showGrid = Boolean(document.getElementById('chkChartGrid')?.checked ?? true);

  const options = {
    mode: currentChartMode,
    timeScale: currentChartData.time_scale || (currentChartData.system_id === 'goratings' ? 'date' : 'month'),
    systemName: getSystemDisplayName(currentChartData.system_id),
    theme: document.body.dataset.theme,
    sparseX: sparseX,
    showLabels: true,
    labelMode: chartLabelMode,
    showPoints: chartShowPoints === 'auto' ? 'auto' : chartShowPoints === 'on',
    sampling: chartShowPoints === 'on' ? 'all' : chartSampling,
    smooth: smooth,
    showGrid: showGrid,
    ptSize: chartPtSize,
    startKey: startKey || null,
    endKey: endKey || null,
    exportSubtitle: ['selChartStartMonth', 'selChartEndMonth'].map(id =>
      document.getElementById(id)?.selectedOptions[0]?.textContent.trim()).filter(Boolean).join(' → '),
    onBrushRange: ({startKey, endKey}) => {
      const startSel = document.getElementById('selChartStartMonth');
      const endSel = document.getElementById('selChartEndMonth');
      if (!startSel || !endSel) return;
      const previousBounds = [startSel.value, endSel.value];
      startSel.value = String(startKey);
      endSel.value = String(endKey);
      if (!startSel.value || !endSel.value) {
        [startSel.value, endSel.value] = previousBounds;
        return;
      }
      currentTimePreset = 'custom';
      updateTimePillActive();
      renderChartPlot();
      renderTrendTable(document.getElementById('trendTableWrap'), currentChartData);
      setRatingsStatus('已放大所选时间区间（双击画布可恢复全部区间）。', false);
    },
    onResetZoom: () => {
      applyTimePreset('all');
      setRatingsStatus('已恢复全部时间区间。', false);
    }
  };
  if (currentChartRenderer?.data === currentChartData) {
    currentChartRenderer.setOptions(options);
  } else {
    currentChartRenderer?.destroy();
    currentChartRenderer = window.GoViewerRatingsChart.create(chartWrap, options);
    currentChartRenderer.setData(currentChartData);
  }
}

function renderTrendStatsCards(cardsWrap, chartData, bounds) {
  if (!cardsWrap) return;
  const players = chartData.players || [];
  const isDate = chartData.time_scale === 'date' || chartData.system_id === 'goratings';
  const scoped = currentTimePreset !== 'all';
  const inRange = trendRangeFilter(chartData, bounds);
  const renderRating = value => Number.isFinite(value) && value > 0 ? value.toFixed(1) : '—';
  const net = values => {
    if (values.length < 2) return '—';
    const change = Math.round((values.at(-1) - values[0]) * 10) / 10;
    const tone = change > 0 ? 'diff-up' : change < 0 ? 'diff-down' : '';
    return `<span class="${tone}">${change > 0 ? '+' : ''}${change.toFixed(1)}</span>`;
  };
  const validScores = player => (player.history || []).filter(h => inRange(h) && h.public_rating > 0);
  const validRanks = player => {
    const source = isDate && player.annual_snapshots?.length ? player.annual_snapshots : player.history || [];
    return source.filter(h => inRange(h) && Number.isFinite(h.rank) && h.rank > 0);
  };

  if (players.length === 1) {
    const p = players[0];
    const history = (p.history || []).filter(inRange);
    const scores = validScores(p);
    const rankRows = validRanks(p);
    const bestRank = rankRows.length ? Math.min(...rankRows.map(h => h.rank)) : '—';
    const peakRating = renderRating(Math.max(...scores.map(h => h.public_rating)));
    const latest = scoped ? scores.at(-1) : history.at(-1);
    const period = latest ? ` (${esc(latest.date || latest.month_str)})` : '';
    const prefix = scoped ? '区间内' : '';

    cardsWrap.innerHTML = `
      <div class="stat-card">
        <div class="stat-number">${history.length}</div>
        <div class="stat-title">${prefix}${isDate ? '已收录对局日' : '已收录月数'}</div>
      </div>
      <div class="stat-card stat-card--gold">
        <div class="stat-number">${bestRank}</div>
        <div class="stat-title">${scoped ? '区间内最高名次' : isDate ? '年度/实时最高名次' : '历史最高名次'}</div>
      </div>
      <div class="stat-card stat-card--up">
        <div class="stat-number">${peakRating}</div>
        <div class="stat-title">${scoped ? '区间内最高分' : isDate ? 'WHR 历史最高分' : '历史最高等级分'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-number">${renderRating(latest?.public_rating)}</div>
        <div class="stat-title">${scoped ? '区间内期末分值' : '最新分值'}${period}</div>
        ${scoped ? `<div class="stat-title">净涨跌 ${net(scores.map(h => h.public_rating))}</div>` : ''}
      </div>
    `;
  } else if (players.length === 2) {
    const p1 = players[0];
    const p2 = players[1];
    const diffs = (chartData.diff_series || []).filter(inRange);
    const latestDiff = diffs.length > 0 ? diffs[diffs.length - 1] : null;

    let leadText = latestDiff ? '持平' : '—';
    let leadCardClass = 'stat-card--lead-tie';
    if (latestDiff) {
      if (latestDiff.diff > 0) {
        leadText = `${p1.player_clean} +${latestDiff.diff}`;
        leadCardClass = 'stat-card--lead-p1';
      } else if (latestDiff.diff < 0) {
        leadText = `${p2.player_clean} +${Math.abs(latestDiff.diff)}`;
        leadCardClass = 'stat-card--lead-p2';
      }
    }

    const sampleTitle = isDate
      ? `对比采样点数 (${chartData.align === 'union' ? '对局日并集' : '自然周'})`
      : '共同对局月数';
    const playerCards = players.map((player, index) => {
      const field = index === 0 ? 'p1_rating' : 'p2_rating';
      const scores = scoped ? validScores(player).map(row => row.public_rating) : [];
      const ranks = scoped ? validRanks(player).map(row => row.rank) : [];
      const last = scoped ? scores.at(-1) : latestDiff?.[field];
      return `
        <div class="stat-card stat-card--lead-p${index + 1}">
          <div class="stat-number">${renderRating(last)}</div>
          <div class="stat-title">${esc(player.player_clean)} ${scoped ? '区间内期末分' : '最新分'}</div>
          ${scoped ? `<div class="stat-title">净涨跌 ${net(scores)}</div>
            <div class="stat-title">最高分 ${renderRating(Math.max(...scores))} · 最高名次 ${ranks.length ? Math.min(...ranks) : '—'}</div>` : ''}
        </div>`;
    });

    cardsWrap.innerHTML = `
      <div class="stat-card">
        <div class="stat-number">${diffs.length}</div>
        <div class="stat-title">${scoped ? '区间内' : ''}${sampleTitle}</div>
      </div>
      ${playerCards.join('')}
      <div class="stat-card ${leadCardClass}">
        <div class="stat-number stat-number--compact">${esc(leadText)}</div>
        <div class="stat-title">${scoped ? '区间内期末分差' : '最新分差'}${latestDiff ? ` (${esc(latestDiff.date || latestDiff.month_str)})` : ''}</div>
        ${(p1.player_id && p2.player_id && p1.player_id !== p2.player_id) ? `<a class="stat-h2h-link" href="head-to-head.html?a=${encodeURIComponent(p1.player_id)}&amp;b=${encodeURIComponent(p2.player_id)}" target="_blank" rel="noopener noreferrer">查看历史交锋 →</a>` : ''}
      </div>
    `;
  } else if (scoped) {
    const timeline = (chartData.months || []).filter(inRange);
    const tops = players.map(player => ({
      name: player.player_clean,
      scores: validScores(player).map(row => row.public_rating),
      rank: Math.min(...validRanks(player).map(row => row.rank))
    }));
    const bestRank = Math.min(...tops.map(player => player.rank));
    const peak = Math.max(...tops.flatMap(player => player.scores));
    cardsWrap.innerHTML = `
      <div class="stat-card"><div class="stat-number">${timeline.length}</div><div class="stat-title">区间内${isDate ? '对局日数' : '收录月数'}</div></div>
      <div class="stat-card stat-card--gold"><div class="stat-number">${Number.isFinite(bestRank) ? bestRank : '—'}</div><div class="stat-title">区间内最高名次</div></div>
      <div class="stat-card stat-card--up"><div class="stat-number">${renderRating(peak)}</div><div class="stat-title">区间内最高分</div></div>
      <div class="stat-card"><div class="stat-title">区间内期末分值 · 净涨跌</div>
        ${tops.map(({name, scores}) => `<div class="stat-title">${esc(name)} ${renderRating(scores.at(-1))} · ${net(scores)}</div>`).join('')}
      </div>`;
  } else {
    const nodeCount = isDate
      ? new Set(players.flatMap(p => (p.history || [])
        .map(h => h.date || h.month_key || h.month_str)
        .filter(Boolean))).size
      : (chartData.months?.length || new Set(players.flatMap(p => (p.history || [])
        .map(h => h.month_key).filter(Boolean))).size);
    cardsWrap.innerHTML = `
      <div class="stat-card">
        <div class="stat-number">${players.length}</div>
        <div class="stat-title">对比棋手人数</div>
      </div>
      <div class="stat-card stat-card--gold">
        <div class="stat-number">${nodeCount}</div>
        <div class="stat-title">${isDate ? '时间节点数' : '总收录月份数'}</div>
      </div>
      <div class="stat-card">
        <div class="stat-number stat-number--roster">${players.map(p => esc(p.player_clean)).join('、')}</div>
        <div class="stat-title">对比棋手阵容</div>
      </div>
      <div class="stat-card">
        <div class="stat-number">${esc(getSystemDisplayName(chartData.system_id))}</div>
        <div class="stat-title">等级分体系</div>
      </div>
    `;
  }
}

function renderTrendTable(tableWrap, chartData) {
  if (!tableWrap || !chartData) return;
  const players = chartData.players || [];
  const isDate = chartData.time_scale === 'date' || chartData.system_id === 'goratings';
  const inRange = trendRangeFilter(chartData, trendBounds());
  if (players.length === 0) {
    tableWrap.innerHTML = '<div class="ratings-empty">未找到数据。</div>';
    return;
  }

  // 1 人：个人全量走势表格
  if (players.length === 1) {
    const history = (players[0].history || []).filter(inRange);
    const rowsHtml = history.slice().reverse().map(h => `
      <tr>
        <td class="cell-month"><strong>${esc(h.date || h.month_str)}</strong></td>
        <td class="cell-rank">${h.rank !== null && h.rank !== undefined ? h.rank : '-'}</td>
        <td class="cell-dan">${esc(h.dan || '-')}</td>
        <td class="cell-age">${esc(h.age !== null && h.age !== undefined ? h.age : '-')}</td>
        <td class="cell-rating"><strong>${h.public_rating !== null && h.public_rating !== undefined ? h.public_rating.toFixed(1) : '-'}</strong></td>
        <td class="cell-diff">${formatDiff(h.rating_change, false)}</td>
        <td class="cell-diff">${formatDiff(h.rank_change, true)}</td>
        <td class="cell-source">${esc(h.source_locator || '-')}</td>
      </tr>
    `).join('');

    tableWrap.innerHTML = `
      <table class="ratings-data-table">
        <thead>
          <tr>
            <th>${isDate ? '日期' : '月份'}</th>
            <th>排名</th>
            <th>段位</th>
            <th>年龄</th>
            <th>${isDate ? 'WHR 估值' : '公示分'}</th>
            <th>分值变动</th>
            <th>名次变动</th>
            <th>来源定位</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
    return;
  }

  // 2 人双人分差表
  if (players.length === 2 && currentChartMode === 'two-diff') {
    const p1 = players[0];
    const p2 = players[1];
    const diffs = (chartData.diff_series || []).filter(inRange).reverse();

    const rowsHtml = diffs.map(d => {
      const leader = d.diff > 0 ? `${p1.player_clean} 领先` : d.diff < 0 ? `${p2.player_clean} 领先` : '持平';
      const leadClass = d.diff > 0 ? 'ratings-lead--p1' : d.diff < 0 ? 'ratings-lead--p2' : 'ratings-muted';
      const r1Rank = d.p1_rank ? ` <small>(第${d.p1_rank}名)</small>` : '';
      const r2Rank = d.p2_rank ? ` <small>(第${d.p2_rank}名)</small>` : '';
      return `
        <tr>
          <td class="cell-month"><strong>${esc(d.date || d.month_str)}</strong></td>
          <td class="cell-rating">${d.p1_rating.toFixed(1)}${r1Rank}</td>
          <td class="cell-rating">${d.p2_rating.toFixed(1)}${r2Rank}</td>
          <td class="cell-diff"><strong>${d.diff > 0 ? '+' + d.diff : d.diff}</strong></td>
          <td><span class="${leadClass}">${esc(leader)}</span></td>
        </tr>
      `;
    }).join('');

    tableWrap.innerHTML = `
      <table class="ratings-data-table">
        <thead>
          <tr>
            <th>${isDate ? '日期' : '月份'}</th>
            <th>${esc(p1.player_clean)} 等级分</th>
            <th>${esc(p2.player_clean)} 等级分</th>
            <th>分差 (${esc(p1.player_clean)} - ${esc(p2.player_clean)})</th>
            <th>当期领先方</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
    return;
  }

  // 多人对比表格
  const months = (chartData.months || []).filter(inRange).reverse();
  const keyOf = item => isDate ? (item.date || item.month_str || String(item.month_key)) : item.month_key;
  const playerHistMaps = players.map(p => new Map((p.history || []).map(h => [keyOf(h), h])));

  const rowsHtml = months.map(m => {
    const mKey = keyOf(m);
    return `
    <tr>
      <td class="cell-month"><strong>${esc(m.date || m.month_str)}</strong></td>
      ${players.map((p, pIdx) => {
        const item = playerHistMaps[pIdx].get(mKey);
        if (!item || item.public_rating === null || item.public_rating === undefined) return '<td>-</td>';
        return `
          <td><strong>${item.public_rating.toFixed(1)}</strong>${item.rank ? ` <small>(第${item.rank}名)</small>` : ''}</td>
        `;
      }).join('')}
    </tr>
  `;
  }).join('');

  tableWrap.innerHTML = `
    <table class="ratings-data-table">
      <thead>
        <tr>
          <th>${isDate ? '日期' : '月份'}</th>
          ${players.map(p => `<th>${esc(p.player_clean)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

function openPlayerTrend(playerName) {
  switchTab('trend', playerName);
}

// 4. 等级分导入

async function renderImportView() {
  const content = document.getElementById('ratingsContent');
  const version = viewVersion;
  const systems = await loadSystems();

  if (version !== viewVersion) return;
  content.innerHTML = `
    <div class="ratings-import-container">
      <div class="ratings-import-header">
        <h3>${chartIcon('download', 18)} 等级分数据文件导入与月度导出</h3>
        <p class="ratings-import-desc">支持导入 Excel 文件（.xlsx, .xls）与标准 CSV 文件，自动识别月份并生成可撤销批次。</p>
      </div>

      <div class="ratings-import-cards-grid">
        <!-- 卡片 1：文件导入与预检 -->
        <div class="ratings-card ratings-import-card">
          <div class="ratings-card-header">
            <h4>1. 数据文件导入 (Excel / CSV)</h4>
          </div>
          <div class="ratings-card-body">
            <div class="ratings-form-row">
              <label>目标等级分体系
                <select id="selImportSystem" class="ratings-select">
                  ${systems.map(s => `<option value="${esc(s.id)}" ${s.id === currentSystem ? 'selected' : ''}>${esc(s.display_name)}</option>`).join('')}
                </select>
              </label>
            </div>

            <div class="ratings-form-row">
              <label for="fileRatingImport">导入文件</label>
              <div class="ratings-file-dropzone" id="importDropzone">
                <input type="file" id="fileRatingImport" class="ratings-file-input" accept=".xlsx,.xls,.csv">
                <button type="button" class="btn" id="btnChooseImportFile">${chartIcon('folder')} 选择本地文件</button>
                <span id="txtChosenFileName" class="chosen-filename">可拖入 Excel 或 CSV</span>
              </div>
            </div>

            <details class="ratings-advanced-path">
              <summary>服务器文件路径</summary>
              <div class="ratings-form-row">
                <label>文件路径
                  <input type="text" id="txtServerImportPath" class="ratings-input">
                </label>
              </div>
            </details>

            <div class="ratings-import-actions">
              <button type="button" class="btn btn-gold" id="btnPreviewImport">${chartIcon('search')} 预检解析文件</button>
              <button type="button" class="btn btn-gold" id="btnCommitImport" disabled>${chartIcon('zap')} 确认并导入入库</button>
            </div>

            <div id="importStatusNotice" class="ratings-notice-wrap"></div>
          </div>
        </div>

        <!-- 卡片 2：月度 CSV 导出 -->
        <div class="ratings-card ratings-import-card">
          <div class="ratings-card-header">
            <h4>2. 月度等级分 CSV 导出</h4>
          </div>
          <div class="ratings-card-body">
            <p class="ratings-import-desc">选择体系与月份，导出 UTF-8 BOM CSV 明细表。</p>
            <div class="ratings-form-row">
              <label>体系
                <select id="selExportSystem" class="ratings-select">
                  ${systems.map(s => `<option value="${esc(s.id)}" ${s.id === currentSystem ? 'selected' : ''}>${esc(s.display_name)}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="ratings-form-row">
              <label>月份
                <select id="selExportMonth" class="ratings-select"></select>
              </label>
            </div>
            <div class="ratings-import-actions">
              <button type="button" class="btn" id="btnRunMonthExport">${chartIcon('download')} 下载月度 CSV</button>
            </div>
          </div>
        </div>
      </div>

      <!-- 预检详情与样本预览展示区 -->
      <div id="importPreviewSection" class="ratings-card ratings-preview-card" style="display:none;">
        <div class="ratings-card-header ratings-card-header--split">
          <h4>文件预检结果预览</h4>
          <span id="previewMetaBadge" class="badge ratings-preview-badge"></span>
        </div>
        <div class="ratings-card-body">
          <div id="previewMonthsWrap" class="import-months-wrap"></div>
          <div id="previewSamplesWrap" class="import-samples-wrap"></div>
        </div>
      </div>

      <!-- 导入完成结果面板 -->
      <div id="importResultSection" class="ratings-card ratings-result-card" style="display:none;"></div>
    </div>
  `;

  let chosenFile = null;
  let preview = null;
  let sourceVersion = 0;
  let importing = false;

  const fileInput = document.getElementById('fileRatingImport');
  const txtFileName = document.getElementById('txtChosenFileName');
  const txtServerPath = document.getElementById('txtServerImportPath');
  const noticeWrap = document.getElementById('importStatusNotice');
  const previewSection = document.getElementById('importPreviewSection');
  const previewMeta = document.getElementById('previewMetaBadge');
  const monthsWrap = document.getElementById('previewMonthsWrap');
  const samplesWrap = document.getElementById('previewSamplesWrap');
  const resultSection = document.getElementById('importResultSection');
  const btnPreview = document.getElementById('btnPreviewImport');
  const btnCommit = document.getElementById('btnCommitImport');
  const systemSelect = document.getElementById('selImportSystem');
  const isActive = () => version === viewVersion;
  const invalidatePreview = () => {
    sourceVersion++;
    preview = null;
    btnCommit.disabled = true;
    btnPreview.disabled = false;
    btnPreview.innerHTML = `${chartIcon('search')} 预检解析文件`;
    previewSection.style.display = 'none';
    resultSection.style.display = 'none';
    noticeWrap.replaceChildren();
  };

  const acceptFiles = files => {
    if (!files.length || importing) return;
    invalidatePreview();
    chosenFile = null;
    txtServerPath.value = '';
    const file = files[0];
    if (files.length !== 1 || !/\.(xlsx|xls|csv)$/i.test(file.name)) {
      fileInput.value = '';
      txtFileName.textContent = '未选择文件';
      noticeWrap.innerHTML = '<div class="ratings-error">请选择一个 .xlsx、.xls 或 .csv 文件。</div>';
      return;
    }
    chosenFile = file;
    txtFileName.textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
  };
  document.getElementById('btnChooseImportFile').onclick = () => fileInput.click();
  fileInput.onchange = () => acceptFiles(fileInput.files);
  const dropzone = document.getElementById('importDropzone');
  const enableDrop = event => {
    if (importing || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    dropzone.classList.add('is-dragover');
  };
  dropzone.addEventListener('dragenter', enableDrop);
  dropzone.addEventListener('dragover', enableDrop);
  dropzone.addEventListener('dragleave', event => {
    if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove('is-dragover');
  });
  dropzone.addEventListener('drop', event => {
    event.preventDefault();
    dropzone.classList.remove('is-dragover');
    fileInput.value = '';
    acceptFiles(event.dataTransfer?.files || []);
  });

  systemSelect.onchange = invalidatePreview;
  txtServerPath.oninput = () => {
    invalidatePreview();
    if (txtServerPath.value.trim()) {
      chosenFile = null;
      fileInput.value = '';
    }
    if (!chosenFile) txtFileName.textContent = txtServerPath.value.trim() ? '使用服务器端路径' : '未选择文件';
  };

  // 读取文件内容为 Base64
  function readFileBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result;
        const b64 = dataUrl.split(',')[1];
        resolve(b64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  const importSource = async (file, serverPath) => file
    ? {file_base64: await readFileBase64(file), file_name: file.name}
    : {source_path: serverPath};

  // 1. 预检解析
  btnPreview.onclick = async () => {
    invalidatePreview();
    const request = sourceVersion;
    const isCurrent = () => isActive() && request === sourceVersion;
    const system = systemSelect.value;
    const file = chosenFile;
    const serverPath = txtServerPath.value.trim();

    if (!file && !serverPath) {
      noticeWrap.innerHTML = '<div class="ratings-error">请选择文件或输入服务器路径。</div>';
      return;
    }
    btnPreview.disabled = true;
    btnPreview.textContent = '解析中…';

    try {
      const source = await importSource(file, serverPath);
      if (!isCurrent()) return;
      const res = await apiPost('/api/ratings/import/preview', {system, ...source});
      if (!isCurrent()) return;
      if (!res.ok) {
        noticeWrap.innerHTML = `<div class="ratings-error">预检解析失败：${esc((res.errors || []).join('; ') || '未能识别等级分内容')}</div>`;
        return;
      }

      preview = {system, file, serverPath, total: res.total_records};
      previewSection.style.display = 'block';
      previewMeta.textContent = `共识别 ${(res.months || []).length} 个月份，${res.total_records} 条记录`;

      // 渲染月份勾选列表
      monthsWrap.innerHTML = `
        <div class="ratings-preview-subtitle">包含的月份与记录数（勾选需导入的月份）：</div>
        <div class="import-months-list">
          ${(res.months || []).map(m => `
            <label class="import-month-item">
              <input type="checkbox" class="chk-import-month" value="${m.month_key}" checked>
              <span><strong>${esc(m.month_str)}</strong> (${m.record_count}条)</span>
              ${m.has_existing_snapshot ? `<span class="ratings-tag-override">[覆盖修订]</span>` : `<span class="ratings-tag-new">[新增]</span>`}
            </label>
          `).join('')}
        </div>
      `;

      // 渲染样本数据预览表格
      const samples = res.sample_entries || [];
      samplesWrap.innerHTML = `
        <div class="ratings-preview-subtitle ratings-preview-subtitle--spaced">数据样本预览（前 ${samples.length} 条）：</div>
        <table class="import-sample-table">
          <thead>
            <tr>
              <th>名次</th>
              <th>棋手姓名</th>
              <th>段位</th>
              <th>年龄</th>
              <th>等级分 / 公示分</th>
              <th>名次变动</th>
              <th>分值变动</th>
            </tr>
          </thead>
          <tbody>
            ${samples.map(s => `
              <tr>
                <td><strong>${s.rank}</strong></td>
                <td>${esc(s.player_clean)}</td>
                <td>${esc(s.dan || '-')}</td>
                <td>${s.age || '-'}</td>
                <td class="ratings-cell-accent">${s.public_rating !== null ? s.public_rating.toFixed(1) : (s.rating || '-')}</td>
                <td>${esc(s.rank_change || '-')}</td>
                <td>${esc(s.rating_change || '-')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;

      btnCommit.disabled = false;
      noticeWrap.innerHTML = `<div class="ratings-info-banner"><span class="info-icon">${chartIcon('check')}</span><span>文件预检解析完成，请核对上方月份与样本无误后，点击“确认并导入入库”。</span></div>`;

    } catch (err) {
      if (isCurrent()) noticeWrap.innerHTML = `<div class="ratings-error">解析失败：${esc(err.message)}</div>`;
    } finally {
      if (isCurrent()) {
        btnPreview.disabled = false;
        btnPreview.innerHTML = `${chartIcon('search')} 预检解析文件`;
      }
    }
  };

  // 2. 确认提交导入
  btnCommit.onclick = async () => {
    if (!preview || importing) return;
    const selectedPreview = preview;

    const checkedBoxes = [...previewSection.querySelectorAll('.chk-import-month:checked')];
    if (checkedBoxes.length === 0) {
      const msg = '请至少勾选一个要导入的月份！';
      noticeWrap.innerHTML = `<div class="ratings-error">${msg}</div>`;
      setRatingsStatus(msg, true);
      return;
    }
    const selectedMonths = checkedBoxes.map(cb => parseInt(cb.value, 10));

    const accepted = await confirmRatingsAction(
      `将所选 ${selectedMonths.length} 期等级分写入数据库？预检共识别 ${selectedPreview.total} 条记录。`,
      '确认导入'
    );
    if (!accepted || !isActive() || preview !== selectedPreview || importing) return;

    importing = true;
    const sourceControls = [fileInput, txtServerPath, systemSelect, document.getElementById('btnChooseImportFile'), btnPreview];
    sourceControls.forEach(control => { control.disabled = true; });
    btnCommit.disabled = true;
    btnCommit.textContent = '正在导入…';
    noticeWrap.innerHTML = '<div class="ratings-loading">正在写入等级分快照…</div>';

    try {
      const {system, file, serverPath} = selectedPreview;
      const payload = {
        system,
        ...await importSource(file, serverPath),
        selected_months: selectedMonths,
        dry_run: false
      };

      const res = await apiPost('/api/ratings/import/commit', payload);
      if (!isActive()) return;

      resultSection.style.display = 'block';
      resultSection.innerHTML = `
        <div class="ratings-card-header ratings-card-header--success">
          ${chartIcon('check', 16)} 等级分数据导入成功！
        </div>
        <div class="ratings-card-body">
          <div class="ratings-result-summary">
            <div><strong>批次编号：</strong><code>${esc(res.batch_id)}</code></div>
            <div><strong>成功入库：</strong>${res.entries_inserted} 条等级分记录，创建/更新 ${res.snapshots_created} 个月度快照。</div>
            <div><strong>候选棋手扫描：</strong>发现并录入 ${res.candidate_summary?.new_candidates || 0} 个新候选棋手，冲突 ${res.candidate_summary?.conflicts || 0} 个。</div>
            <div class="ratings-result-backup">已自动创建一致性备份快照：<code>${esc(res.backup_path)}</code></div>
          </div>
          <div class="ratings-result-actions">
            <button class="btn btn-sm btn-gold" id="btnGoToRankingAfterImport">${chartIcon('table')} 前往月度榜单查看</button>
            <button class="btn btn-sm" id="btnGoToCandidatesAfterImport">${chartIcon('users')} 前往候选治理</button>
            <button class="btn btn-sm" id="btnUndoCurrentImportBatch" data-batch="${esc(res.batch_id)}">${chartIcon('undo')} 撤销此批次</button>
          </div>
        </div>
      `;

      noticeWrap.innerHTML = '';
      previewSection.style.display = 'none';

      document.getElementById('btnGoToRankingAfterImport').onclick = () => switchTab('ranking');
      document.getElementById('btnGoToCandidatesAfterImport').onclick = () => switchTab('candidates');
      document.getElementById('btnUndoCurrentImportBatch').onclick = async (e) => {
        const bId = e.currentTarget.dataset.batch;
        if (!(await confirmRatingsAction(`撤销刚刚导入的批次「${bId}」？`, '撤销批次', true))) return;
        try {
          await apiPost('/api/ratings/undo', { batch_id: bId });
          await renderImportView();
          setRatingsStatus('撤销成功！已恢复导入前的状态。', false);
        } catch (err) {
          setRatingsStatus('撤销失败: ' + err.message, true);
        }
      };

    } catch (err) {
      noticeWrap.innerHTML = `<div class="ratings-error">导入失败：${esc(err.message)}</div>`;
      btnCommit.disabled = false;
      btnCommit.innerHTML = `${chartIcon('zap')} 确认并导入入库`;
    } finally {
      importing = false;
      sourceControls.forEach(control => { control.disabled = false; });
    }
  };

  // 3. 月度 CSV 导出联动
  const refreshExportMonths = async () => {
    const system = document.getElementById('selExportSystem');
    const sys = system.value;
    const ms = await loadMonths(sys);
    if (!isActive() || sys !== system.value) return;
    const sel = document.getElementById('selExportMonth');
    if (ms.length > 0) {
      sel.innerHTML = ms.slice().reverse().map(m => `
        <option value="${m.month_key}">${esc(m.month_str)} (${m.summary?.valid_entries || m.summary?.total_entries || 0}人)</option>
      `).join('');
    } else {
      sel.innerHTML = '<option value="">无月份记录</option>';
    }
  };

  document.getElementById('selExportSystem').onchange = refreshExportMonths;
  await refreshExportMonths();
  if (!isActive()) return;

  document.getElementById('btnRunMonthExport').onclick = () => {
    const sys = document.getElementById('selExportSystem').value;
    const m = document.getElementById('selExportMonth').value;
    if (sys && m) {
      window.open(`/api/ratings/export/month?system=${encodeURIComponent(sys)}&month=${encodeURIComponent(m)}`, '_blank');
    }
  };
}


// 4. 候选治理视图（编辑模式可用）
async function renderCandidatesView() {
  const version = viewVersion;
  const content = document.getElementById('ratingsContent');

  content.innerHTML = `
    <div class="ratings-toolbar">
      <div class="ratings-filter-group">
        <label>状态
          <select id="selCandidateStatus">
            <option value="">全部状态</option>
            <option value="pending" selected>待审核</option>
            <option value="conflict">有冲突</option>
            <option value="approved">已绑定</option>
            <option value="ignored">已忽略</option>
          </select>
        </label>
        <label class="ratings-search-label">搜索
          <input type="search" id="txtCandidateSearch" placeholder="搜索姓名或棋手 ID" autocomplete="off">
        </label>
        <button class="btn btn-sm btn-gold" id="btnAutoBindCandidates" type="button" title="一键将可信度较高的候选全部完成绑定">
          ${chartIcon('zap')} 一键绑定高可信度
        </button>
      </div>
      <div class="ratings-stats-badge" id="candidatesSummary"></div>
    </div>
    <div class="ratings-table-container" id="candidatesTableWrap">
      <div class="ratings-loading">正在读取候选队列…</div>
    </div>
    <div class="ratings-pager" id="candidatesPager"></div>
    <dialog class="confirm-dialog ratings-candidate-picker" id="ratingsCandidatePicker" aria-labelledby="ratingsCandidateTitle">
      <form method="dialog">
        <div class="modal-header"><h3 id="ratingsCandidateTitle"></h3></div>
        <div class="modal-body">
          <div class="ratings-player-search">
            <label for="ratingsCandidateSearch">搜索棋手</label>
            <input type="search" class="ratings-input" id="ratingsCandidateSearch" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="ratingsCandidateOptions" aria-expanded="false" autofocus>
            <div id="ratingsCandidateOptions" class="ratings-player-options" role="listbox" aria-label="棋手搜索结果" hidden></div>
          </div>
          <p id="ratingsCandidateSelection" role="status"></p>
        </div>
        <div class="editor-footer">
          <button class="btn" value="cancel" type="submit">取消</button>
          <button class="btn btn-gold" value="confirm" type="submit" disabled>确认绑定</button>
        </div>
      </form>
    </dialog>
  `;

  const btnAutoBind = document.getElementById('btnAutoBindCandidates');
  if (btnAutoBind) {
    btnAutoBind.onclick = async () => {
      if (!(await confirmRatingsAction('确定要一键绑定全部高可信度的候选棋手吗？（将自动绑定唯一确定匹配档案，排除冲突与有歧义异人）'))) {
        return;
      }
      btnAutoBind.disabled = true;
      btnAutoBind.textContent = '正在自动绑定…';
      try {
        const res = await apiPost('/api/ratings/candidates/auto-bind', {});
        setRatingsStatus(`绑定完成：成功绑定 ${res.approved_count} 项，冲突标记 ${res.conflict_updated_count} 项，未匹配跳过 ${res.skipped_unmatched_count} 项。`, false);
        await fetchAndDisplayCandidates();
      } catch (err) {
        setRatingsStatus('自动绑定失败: ' + err.message, true);
      } finally {
        btnAutoBind.disabled = false;
        btnAutoBind.innerHTML = `${chartIcon('zap')} 一键绑定高可信度`;
      }
    };
  }

  document.getElementById('selCandidateStatus').onchange = () => {
    candidatePage = 1;
    fetchAndDisplayCandidates();
  };

  let searchTimeout = null;
  document.getElementById('txtCandidateSearch').oninput = () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      if (version !== viewVersion) return;
      candidatePage = 1;
      fetchAndDisplayCandidates();
    }, 300);
  };

  await fetchAndDisplayCandidates();
}

async function fetchAndDisplayCandidates() {
  const tableWrap = document.getElementById('candidatesTableWrap');
  const summaryBadge = document.getElementById('candidatesSummary');
  const pager = document.getElementById('candidatesPager');
  if (!tableWrap) return;

  const statusVal = document.getElementById('selCandidateStatus')?.value || '';
  const searchVal = document.getElementById('txtCandidateSearch')?.value.trim() || '';

  tableWrap.innerHTML = '<div class="ratings-loading">正在读取候选列表…</div>';

  try {
    let url = `/api/ratings/candidates?limit=${candidateLimit}&offset=${(candidatePage - 1) * candidateLimit}`;
    if (statusVal) url += `&status=${encodeURIComponent(statusVal)}`;
    if (searchVal) url += `&search=${encodeURIComponent(searchVal)}`;

    const data = await apiGet(url);
    if (!tableWrap.isConnected) return;

    if (summaryBadge) {
      summaryBadge.innerHTML = `候选总数：<strong>${data.total}</strong> 项`;
    }

    if (!data.candidates || data.candidates.length === 0) {
      tableWrap.innerHTML = '<div class="ratings-empty">未找到匹配的候选记录。</div>';
      pager.innerHTML = '';
      return;
    }

    const rowsHtml = data.candidates.map(c => {
      const systemsStr = (c.systems || []).map(s => {
        if (s === 'china') return '中国';
        if (s === 'korea') return '韩国';
        if (s === 'goratings') return 'GoRatings';
        return s;
      }).join(' / ');

      let actionHtml = '';
      if (c.status === 'pending' && c.suggested_player_id) {
        actionHtml = `
          <button class="btn btn-sm btn-gold btn-approve-candidate" data-name="${esc(c.player_clean)}" data-target="${esc(c.suggested_player_id)}">
            确认绑定为 [${esc(c.suggested_player_id)}]
          </button>
          <button class="btn btn-sm btn-ignore-candidate" data-name="${esc(c.player_clean)}">忽略</button>
        `;
      } else if (c.status === 'approved') {
        actionHtml = `
          <span class="badge-approved">已绑定: ${esc(c.linked_player_id || c.suggested_player_id)}</span>
          <button class="btn btn-sm btn-reset-candidate" data-name="${esc(c.player_clean)}">解除绑定</button>
        `;
      } else if (c.status === 'conflict') {
        const ids = c.conflict_ids || [];
        actionHtml = `
          <div class="candidate-conflict-group">
            ${ids.length ? `<details class="candidate-conflict-details" data-expand-entry>
              <summary>查看 ${ids.length} 个冲突档案</summary>
              ${c.notes ? `<p>${esc(c.notes)}</p>` : ''}
              <ul>${ids.map(id => `<li data-profile-id="${esc(id)}"><a href="${esc(buildPlayerProfileHref(id))}" target="_blank" rel="noopener">${esc(id)}</a><small></small></li>`).join('')}</ul>
            </details>` : ''}
            <button class="btn btn-sm btn-specify-candidate" data-name="${esc(c.player_clean)}">搜索档案</button>
          </div>
        `;
      } else if (c.status === 'ignored') {
        actionHtml = `
          <span class="badge-ignored">已忽略</span>
          <button class="btn btn-sm btn-reset-candidate" data-name="${esc(c.player_clean)}">恢复待审核</button>
        `;
      } else {
        actionHtml = `
          <button class="btn btn-sm btn-specify-candidate" data-name="${esc(c.player_clean)}">搜索档案</button>
          <button class="btn btn-sm btn-ignore-candidate" data-name="${esc(c.player_clean)}">忽略</button>
        `;
      }

      return `
        <tr>
          <td class="cell-player">
            <strong>${esc(c.player_clean)}</strong>${playerProfileLinkHtml(c.linked_player_id, c.player_clean)}
          </td>
          <td>${esc(systemsStr)}</td>
          <td>${c.record_count} 条</td>
          <td>${c.first_month_key} ~ ${c.last_month_key}</td>
          <td><span class="badge-status badge-status-${esc(c.status)}">${esc(({pending: '待审核', conflict: '有冲突', approved: '已绑定', ignored: '已忽略'})[c.status] || c.status)}</span></td>
          <td class="cell-candidate-actions">${actionHtml}</td>
        </tr>
      `;
    }).join('');

    tableWrap.innerHTML = `
      <table class="ratings-data-table">
        <thead>
          <tr>
            <th>榜单姓名</th>
            <th>涵盖体系</th>
            <th>收录条数</th>
            <th>首末月份</th>
            <th>状态</th>
            <th>治理操作</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;

    tableWrap.querySelectorAll('.candidate-conflict-details').forEach(details => {
      details.addEventListener('toggle', async () => {
        if (!details.open || details.dataset.loaded) return;
        details.dataset.loaded = 'true';
        const items = [...details.querySelectorAll('[data-profile-id]')];
        await Promise.all(items.map(async item => {
          const id = item.dataset.profileId;
          const [profile, summary] = await Promise.allSettled([
            apiGet(`/api/page-data/player-profile?id=${encodeURIComponent(id)}`),
            window.GoStatsDataClient.playerSummary(id)
          ]);
          if (!item.isConnected) return;
          const player = profile.value?.player;
          if (player?.name_zh) item.querySelector('a').textContent = player.name_zh;
          const nationality = player?.nationality;
          const count = summary.value?.overall?.total;
          item.querySelector('small').textContent = [
            nationality && (window.GoViewerFlags.info(nationality).name || nationality),
            Number.isInteger(count) ? `${count} 局` : '',
            player?.name_zh ? id : ''
          ].filter(Boolean).join(' · ');
        }));
      });
    });

    // 绑定事件
    tableWrap.querySelectorAll('.btn-approve-candidate').forEach(btn => {
      btn.onclick = async () => {
        try {
          await apiPost('/api/ratings/candidate/review', {
            player_clean: btn.dataset.name,
            action: 'approve',
            target_player_id: btn.dataset.target
          });
          await fetchAndDisplayCandidates();
        } catch (err) {
          setRatingsStatus('操作失败: ' + err.message, true);
        }
      };
    });

    tableWrap.querySelectorAll('.btn-ignore-candidate').forEach(btn => {
      btn.onclick = async () => {
        try {
          await apiPost('/api/ratings/candidate/review', {
            player_clean: btn.dataset.name,
            action: 'ignore'
          });
          await fetchAndDisplayCandidates();
        } catch (err) {
          setRatingsStatus('操作失败: ' + err.message, true);
        }
      };
    });

    tableWrap.querySelectorAll('.btn-reset-candidate').forEach(btn => {
      btn.onclick = async () => {
        try {
          await apiPost('/api/ratings/candidate/review', {
            player_clean: btn.dataset.name,
            action: 'reset'
          });
          await fetchAndDisplayCandidates();
        } catch (err) {
          setRatingsStatus('操作失败: ' + err.message, true);
        }
      };
    });

    tableWrap.querySelectorAll('.btn-specify-candidate').forEach(btn => {
      btn.onclick = async () => {
        const target = await selectCandidatePlayer(btn.dataset.name);
        if (!target || !tableWrap.isConnected) return;
        btn.disabled = true;
        try {
          await apiPost('/api/ratings/candidate/review', {
            player_clean: btn.dataset.name,
            action: 'approve',
            target_player_id: target.id
          });
          await fetchAndDisplayCandidates();
        } catch (err) {
          setRatingsStatus('绑定失败：' + err.message, true);
        } finally {
          btn.disabled = false;
        }
      };
    });

    // Pager
    const totalPages = Math.ceil(data.total / candidateLimit) || 1;
    pager.innerHTML = `
      <button class="btn btn-sm" id="btnCandPrev" ${candidatePage <= 1 ? 'disabled' : ''}>上一页</button>
      <span class="pager-info">第 ${candidatePage} / ${totalPages} 页 (共 ${data.total} 项)</span>
      <button class="btn btn-sm" id="btnCandNext" ${candidatePage >= totalPages ? 'disabled' : ''}>下一页</button>
    `;
    document.getElementById('btnCandPrev').onclick = () => {
      if (candidatePage > 1) { candidatePage--; fetchAndDisplayCandidates(); }
    };
    document.getElementById('btnCandNext').onclick = () => {
      if (candidatePage < totalPages) { candidatePage++; fetchAndDisplayCandidates(); }
    };
  } catch (err) {
    tableWrap.innerHTML = `<div class="ratings-error">读取失败：${esc(err.message)}</div>`;
  }
}

// 5. 批次管理视图（编辑模式可用）
function selectCandidatePlayer(name) {
  const dialog = document.getElementById('ratingsCandidatePicker');
  const input = document.getElementById('ratingsCandidateSearch');
  const list = document.getElementById('ratingsCandidateOptions');
  const selection = document.getElementById('ratingsCandidateSelection');
  const confirmButton = dialog.querySelector('[value="confirm"]');
  const controller = new AbortController();
  let selected = null;
  document.getElementById('ratingsCandidateTitle').textContent = `为「${name}」绑定棋手档案`;
  input.value = '';
  selection.textContent = '';
  confirmButton.disabled = true;
  dialog.returnValue = '';

  const suggestions = bindPlayerSuggestions(input, list, () => input.value.trim(), searchPlayerDirectory, item => {
    selected = item;
    selection.textContent = [item.label, item.detail, item.id].filter(Boolean).join(' · ');
    confirmButton.disabled = false;
    suggestions.hide();
    confirmButton.focus();
  }, controller.signal);
  input.addEventListener('input', () => {
    selected = null;
    selection.textContent = '';
    confirmButton.disabled = true;
  }, {signal: controller.signal});
  dialog.querySelector('form').addEventListener('submit', event => {
    if (event.submitter?.value !== 'cancel' && (event.submitter !== confirmButton || !selected)) event.preventDefault();
  }, {signal: controller.signal});
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      controller.abort();
      resolve(dialog.returnValue === 'confirm' ? selected : null);
    }, {once: true});
    dialog.showModal();
  });
}

async function renderBatchesView() {
  const content = document.getElementById('ratingsContent');
  const version = viewVersion;
  content.innerHTML = '<div class="ratings-loading">正在读取导入批次…</div>';

  try {
    const data = await apiGet('/api/ratings/batches');
    if (version !== viewVersion) return;
    const batches = data.batches || [];

    if (batches.length === 0) {
      content.innerHTML = '<div class="ratings-empty">暂无导入批次记录。</div>';
      return;
    }

    const rowsHtml = batches.map(b => `
      <tr>
        <td><code>${esc(b.id)}</code></td>
        <td>${esc(b.source_file_name)}</td>
        <td>${b.entries_count} 条</td>
        <td>${b.snapshots_count} 个</td>
        <td>${esc(b.created_at ? b.created_at.slice(0, 19).replace('T', ' ') : '-')}</td>
        <td><span class="badge-undo-${esc(b.undo_status)}">${b.undo_status === 'undone' ? '已撤销' : '有效'}</span></td>
        <td>
          ${b.undo_status !== 'undone' ? `
            <button class="btn btn-sm btn-undo-batch" data-batch="${esc(b.id)}">撤销此批次</button>
          ` : `<span class="ratings-muted">-</span>`}
        </td>
      </tr>
    `).join('');

    content.innerHTML = `
      <div class="ratings-table-container">
        <table class="ratings-data-table">
          <thead>
            <tr>
              <th>批次 ID</th>
              <th>来源文件</th>
              <th>条目数</th>
              <th>快照数</th>
              <th>导入时间</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    content.querySelectorAll('.btn-undo-batch').forEach(btn => {
      btn.onclick = async () => {
        if (!(await confirmRatingsAction(`撤销批次「${btn.dataset.batch}」并停用该批次的等级分快照？`, '撤销批次', true))) return;
        try {
          await apiPost('/api/ratings/undo', { batch_id: btn.dataset.batch });
          await renderBatchesView();
          setRatingsStatus('撤销批次成功！', false);
        } catch (err) {
          setRatingsStatus('撤销失败: ' + err.message, true);
        }
      };
    });
  } catch (err) {
    content.innerHTML = `<div class="ratings-error">读取批次失败：${esc(err.message)}</div>`;
  }
}

// 打开等级分工作区（弹窗或独立全屏页）
async function open({ view = 'ranking', system = 'china', player = null } = {}) {
  const standalone = isStandalonePage();
  const dialog = document.getElementById('ratingsDialog');
  if (!standalone && !dialog) return;

  currentSystem = system;
  currentTab = view;
  setRatingsStatus('');

  renderTabs();
  if (dialog && !dialog.open) {
    dialog.showModal();
  }

  await switchTab(view, player || '');
}

function close() {
  const dialog = document.getElementById('ratingsDialog');
  if (dialog && dialog.open) {
    dialog.close();
  }
}

async function initStandaloneEditSupport(wantEdit = false) {
  if (!isStandalonePage() || window.GO_STATS_DATA_MODE === 'public') return;
  const toggleBtn = document.getElementById('ratingsEditToggle');
  if (!toggleBtn) return;

  let editToken = '';
  try {
    const resp = await fetch('/api/editor?lightweight=1', { headers: { 'Accept': 'application/json' } });
    if (!resp.ok) return;
    const meta = await resp.json();
    if (!meta || !meta.token) return;
    editToken = String(meta.token);
  } catch (_) {
    return;
  }

  if (!window.GoViewerEditor) {
    window.GoViewerEditor = {
      enabled: () => document.body.classList.contains('edit-mode'),
      metadata: () => ({ token: editToken }),
      notify: () => {}
    };
  }

  const syncEditUi = (active) => {
    document.body.classList.toggle('edit-mode', active);
    toggleBtn.classList.toggle('is-active', active);
    toggleBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    toggleBtn.textContent = active ? '退出编辑' : '编辑模式';
  };

  toggleBtn.hidden = false;
  syncEditUi(Boolean(wantEdit));

  toggleBtn.addEventListener('click', async () => {
    const nextActive = !document.body.classList.contains('edit-mode');
    syncEditUi(nextActive);
    if (!nextActive && ['import', 'candidates', 'batches'].includes(currentTab)) {
      await switchTab('ranking');
    } else {
      renderTabs();
      syncWorkspaceUrlState();
    }
  });
}

window.GoViewerRatings = {
  open,
  close,
  openPlayer: (playerName, system = 'china') => {
    currentTrendPlayers = [playerName];
    open({ view: 'trend', system, player: playerName });
  }
};

window.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('btnRatings')?.addEventListener('click', () => {
    open({ view: 'ranking' });
  });
  document.getElementById('ratingsClose')?.addEventListener('click', close);
  document.getElementById('ratingsFooterClose')?.addEventListener('click', close);
  document.getElementById('ratingsDialog')?.addEventListener('close', () => {
    if (document.getElementById('ratingsDialog').open) return;
    viewVersion++;
    rankingViewEvents?.abort();
    trendViewEvents?.abort();
    currentChartRenderer?.destroy();
    currentChartRenderer = null;
    currentChartData = null;
    currentComparisonRenderer = null;
  });

  const openPageLink = document.getElementById('btnRatingsOpenPage');
  if (openPageLink) {
    const refreshHref = () => syncWorkspaceUrlState();
    openPageLink.addEventListener('pointerenter', refreshHref);
    openPageLink.addEventListener('focus', refreshHref);
    openPageLink.addEventListener('click', refreshHref);
  }

  const redrawRatings = () => {
    if (currentTab === 'trend' && currentChartData) {
      renderActivePlayerChips();
      renderChartPlot();
    } else if (currentTab === 'compare' && currentComparisonRenderer) {
      currentComparisonRenderer.render?.();
      syncWorkspaceUrlState();
    }
  };
  window.addEventListener('go:theme-changed', redrawRatings);
  window.addEventListener('go:ui-style-changed', redrawRatings);

  if (isStandalonePage()) {
    const state = readRatingsUrlState();
    await initStandaloneEditSupport(state.edit);

    if (state.month) currentMonth = state.month;
    if (state.base || state.target || (state.cat && state.cat !== 'all')) {
      pendingCompareState = { base: state.base, target: state.target, cat: state.cat || 'all' };
    }
    if (state.players.length > 0) {
      currentTrendPlayers = state.players;
    }
    if (state.mode) {
      currentChartMode = state.mode;
    }
    if (state.align) {
      goratingsDiffAlign = state.align;
    }
    currentViewType = state.view;
    if (state.tab === 'trend' && (state.bounds || state.timePreset !== 'all')) {
      pendingTrendRange = {bounds: state.bounds, preset: state.bounds ? 'custom' : state.timePreset};
      currentTimePreset = pendingTrendRange.preset;
    }
    compareViewMode = state.cview;
    includeInactive = state.includeInactive;

    const validTabs = ['ranking', 'compare', 'trend', 'import', 'candidates', 'batches'];
    const isEdit = Boolean(document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.());
    let initialTab = validTabs.includes(state.tab) ? state.tab : 'ranking';
    if (!isEdit && ['import', 'candidates', 'batches'].includes(initialTab)) {
      initialTab = 'ranking';
    }

    await open({
      view: initialTab,
      system: state.system || 'china'
    });
  }
});

})();
