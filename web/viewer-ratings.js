/* 等级分视图（P1/P2/P4 前端接入）：
 * 提供按体系与月份查榜单、月度对比、单人走势历史。
 */
(function () {
'use strict';

const { escape: esc } = typeof module !== 'undefined' && module.exports
  ? require('./viewer-model-core.js') : window.GoViewerModel;

const chartIcon = (name, size = 14) => {
  return window.GoViewerRatingsChart?.iconSvg ? window.GoViewerRatingsChart.iconSvg(name, size) : '';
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
const ratingPageSizes = [50, 100];
let rankingLimit = ratingPageSizes[0];
const rankingState = {system: '', month: null, search: '', validOnly: true, region: '', sort: {key: 'rank', direction: 1}};
const rankingRegions = [['CHN', '中国'], ['KOR', '韩国'], ['JPN', '日本'], ['TPE', '中国台湾']];
let rankingData = null;
let rankingComplete = false;
let rankingViewEvents = null;
let candidatePage = 1;
let candidateLimit = 30;
let pendingCompareState = null;
const compareTableState = {page: 1, limit: 50, search: '', sort: {key: '', direction: 1}};
const compareOptions = {scope: 'all', names: '', columns: new Set(['rank','rating','rating_diff','rank_diff'])};
const comparisonCategories = ['up', 'down', 'new', 'dropped', 'equal', 'excluded'];
let activeComparison = null;
let comparisonCache = null;
let viewVersion = 0;
let rankingRequest = 0;
let comparisonRequest = 0;
let trendRequest = 0;
let trendViewEvents = null;
let rankingSelecting = false;
let rankingComparePlayers = [];
const pickedTrendLabels = new Map();

function isStandalonePage() {
  return Boolean(document.body?.classList.contains('ratings-page'));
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
    if (trendPin !== null) url.searchParams.set('pin', String(trendPin));
    if (showComparisonRows) url.searchParams.set('details', '1');
    if (trendIndex?.hidden.size && players.length === trendIndex.columns.length) {
      url.searchParams.set('hide', [...trendIndex.hidden].join(','));
    }
    if (players.length>1) url.searchParams.set('solo',soloMode);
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
  const density = document.body.dataset.density;
  if (density && new URLSearchParams(window.location.search).has('density')) {
    url.searchParams.set('density', density);
  }
  return url;
}

function syncWorkspaceUrlState() {
  if (!isStandalonePage()) return;
  try {
    const nextUrl = buildStandaloneUrl();
    if (nextUrl.search !== window.location.search) {
      history.replaceState(null, '', nextUrl);
    }
  } catch (_) {}
}

function sortableHeading(label, key, sort, className = '') {
  const active = key === sort.key;
  const order = active ? ` aria-sort="${sort.direction === 1 ? 'ascending' : 'descending'}"` : '';
  return `<th scope="col" class="${className}"${order}><button type="button" class="ratings-sort" data-sort="${key}">${label}<span aria-hidden="true">${active ? (sort.direction === 1 ? '▲' : '▼') : ''}</span></button></th>`;
}

function sortedByNumber(rows, {key, direction}) {
  if (!key) return rows;
  return rows.slice().sort((a, b) => {
    const left = parseDiffNumber(a[key]);
    const right = parseDiffNumber(b[key]);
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

function renderRatingsPager(pager, {page, limit, total, filtered = false}, update) {
  const ranking = pager.id === 'rankingPager';
  window.GoViewerUI.pager.render(pager, {
    page, pageSize: limit, total, pageSizes: ratingPageSizes, mode: 'jump',
    ids: {prev: ranking ? 'btnRankPrev' : 'btnComparePrev', next: ranking ? 'btnRankNext' : 'btnCompareNext'},
    classes: {button: 'btn btn-sm', info: 'pager-info'},
    labels: {jump: '跳转页码', info: (_page, _pages, total) => (filtered ? '筛选结果 ' : '共 ') + total + ' 条'},
    onPageChange(target) { update(target, limit); },
    onPageSizeChange(size) { update(1, size); },
  });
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

/** 解析等级分或名次变动值（兼容 ↑/↓ 前缀、带符号字符串与纯数字）。 */
function parseDiffNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string') return NaN;
  const text = value.trim();
  if (!text) return NaN;
  const match = text.match(/^([↑▲↓▼])?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/);
  if (!match) return NaN;
  const num = Number(match[2]);
  if (!Number.isFinite(num)) return NaN;
  if (num === 0) return 0;
  if (match[1] === '↓' || match[1] === '▼') return -Math.abs(num);
  if (match[1] === '↑' || match[1] === '▲') return Math.abs(num);
  return num;
}

function formatDiff(diff, isRank) {
  if (diff === null || diff === undefined) return '<span class="diff-none">—</span>';
  const text = String(diff).trim();
  if (!text || text === '-' || text === '—') return '<span class="diff-none">—</span>';
  const val = parseDiffNumber(diff);
  if (!Number.isFinite(val)) {
    return `<span class="diff-none">${esc(text)}</span>`;
  }
  if (Math.abs(val) < 1e-6) return '<span class="diff-equal">0</span>';
  if (val > 0) {
    return `<span class="diff-up">↑ ${isRank ? val : val.toFixed(1)}</span>`;
  }
  return `<span class="diff-down">↓ ${isRank ? Math.abs(val) : Math.abs(val).toFixed(1)}</span>`;
}

function inactiveFilterHtml() {
  return `<label class="ratings-inactive-filter ratings-checkbox-label" ${currentSystem !== 'china' ? 'hidden' : ''}>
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

async function apiGet(path, signal) {
  const resp = await fetch(path, { headers: { 'Accept': 'application/json' }, signal });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `请求失败 (${resp.status})`);
  }
  return resp.json();
}

function isPublicRatings() {
  return window.GO_STATS_DATA_MODE === 'public';
}

function ratingsErrorText(err, fallback) {
  if (isPublicRatings()) return fallback;
  return (err && err.message) ? `${fallback}：${err.message}` : fallback;
}

function ratingReadPath(path) {
  return (isPublicRatings() ? '/api/v1/ratings/' : '/api/ratings/') + path;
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
  const res = await apiGet(ratingReadPath('systems'));
  systemsList = res.systems || [];
  return systemsList;
}

async function loadMonths(systemId) {
  const res = await apiGet(ratingReadPath(`months?system=${encodeURIComponent(systemId)}`));
  return res.months || [];
}

let ratingsAdmin = null;
function getRatingsAdmin() {
  if (isPublicRatings() || !window.GoViewerRatingsAdmin) return null;
  if (!ratingsAdmin) {
    ratingsAdmin = window.GoViewerRatingsAdmin.create({
      esc, chartIcon, apiGet, apiPost, loadSystems, loadMonths,
      switchTab, setRatingsStatus, confirmRatingsAction,
      searchPlayerDirectory, bindPlayerSuggestions,
      buildPlayerProfileHref, playerProfileLinkHtml,
      getCurrentSystem: () => currentSystem,
      getViewVersion: () => viewVersion,
      getCandidatePage: () => candidatePage,
      setCandidatePage: p => { candidatePage = p; },
      getCandidateLimit: () => candidateLimit,
      syncWorkspaceUrlState,
      renderTabs,
    });
  }
  return ratingsAdmin;
}

let workspaceTabs;
function renderTabs() {
  const isEdit = !isPublicRatings() && Boolean(document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.());
  const tabsContainer = document.getElementById('ratingsTabs');
  if (!tabsContainer) return;

  const tabs = [
    { id: 'ranking', label: '月度榜单' },
    { id: 'compare', label: '月度对比' },
    { id: 'trend', label: '棋手走势' },
  ];
  if (isEdit && getRatingsAdmin()) {
    tabs.push({ id: 'import', label: '等级分导入' });
    tabs.push({ id: 'candidates', label: '候选治理与绑定' });
    tabs.push({ id: 'batches', label: '批次管理' });
  }

  const restoreFocus = tabsContainer.contains(document.activeElement);
  tabsContainer.innerHTML = tabs.map(t => `
    <button class="ratings-tab-btn ${currentTab === t.id ? 'active' : ''}" id="ratingsTab-${t.id}" data-tab="${t.id}" type="button" role="tab" aria-controls="ratingsContent">
      ${esc(t.label)}
    </button>
  `).join('');

  workspaceTabs ||= window.GoViewerUI.tabs(tabsContainer, {onActivate: tab => switchTab(tab.dataset.tab)});
  const selected = tabsContainer.querySelector('.active');
  workspaceTabs.set(selected, {focus: restoreFocus});
  if (selected) {
    const panel = document.getElementById('ratingsContent');
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', selected.id);
  }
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
  trendIndex = null;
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
  content.innerHTML = '<div class="ratings-loading">加载中…</div>';

  try {
    if (tabId === 'ranking') {
      await renderRankingView();
    } else if (tabId === 'compare') {
      await renderCompareView();
    } else if (tabId === 'trend') {
      await renderTrendView(targetPlayer);
    } else if (tabId === 'import' && getRatingsAdmin()) {
      await getRatingsAdmin().renderImportView();
    } else if (tabId === 'candidates' && getRatingsAdmin()) {
      await getRatingsAdmin().renderCandidatesView();
    } else if (tabId === 'batches' && getRatingsAdmin()) {
      await getRatingsAdmin().renderBatchesView();
    }
  } catch (err) {
    if (version === viewVersion) {
      content.innerHTML = `<div class="ratings-error" role="status">${esc(ratingsErrorText(err, '等级分加载失败，请稍后重试。'))}</div>`;
    }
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
              ${months.slice().reverse().map(m => {
                const count = m.summary?.valid_entries ?? m.summary?.total_entries;
                return `<option value="${esc(m.month_key)}" ${m.month_key === currentMonth ? 'selected' : ''}>${esc(m.month_str)}${count == null ? '' : ` (${esc(count)}人)`}</option>`;
              }).join('')}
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
        ${isPublicRatings() ? '' : `<label class="ratings-checkbox-label">
          <input type="checkbox" id="chkValidOnly" ${rankingState.validOnly ? 'checked' : ''}> 仅看有效分
        </label>`}
        ${inactiveFilterHtml()}
        ${isPublicRatings() ? '' : `<button class="btn btn-sm" id="btnExportCurrentMonthCsv" type="button" title="导出当前体系该期次等级分 CSV 表">${chartIcon('download')} 导出 CSV</button>`}
      </div>
      <div class="ratings-ranking-actions">
        <button class="btn btn-sm" type="button" id="rankSelectMode" aria-controls="rankingCompareTray"></button>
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
    rankingSelecting = false;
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

  document.getElementById('rankSelectMode').onclick = () => {
    rankingSelecting = !rankingSelecting;
    if (!rankingSelecting) rankingComparePlayers = [];
    syncRankingComparison();
    displayRanking();
  };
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

  const csvButton = document.getElementById('btnExportCurrentMonthCsv');
  if (csvButton) csvButton.onclick = () => {
    if (!currentMonth) return;
    window.open(`/api/ratings/export/month?system=${encodeURIComponent(currentSystem)}&month=${encodeURIComponent(currentMonth)}`, '_blank', 'noopener,noreferrer');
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
  const chkValidOnly = document.getElementById('chkValidOnly');
  if (chkValidOnly) {
    chkValidOnly.onchange = (event) => {
      rankingState.validOnly = event.target.checked;
      rankingPage = 1;
      displayRanking();
    };
  }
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
  const toggle = document.getElementById('rankSelectMode');
  toggle.textContent = rankingSelecting ? '退出选取' : '选择对比';
  toggle.setAttribute('aria-expanded', String(rankingSelecting));
  document.getElementById('rankingCompareTray').hidden = !rankingSelecting;
  openButton.disabled = rankingComparePlayers.length < 2;
  openButton.textContent = `查看走势对比（${rankingComparePlayers.length} 人）`;
  const chips = document.getElementById('rankingCompareChips');
  chips.innerHTML = rankingComparePlayers.map(({displayName: name}, index) =>
    `<button type="button" class="trend-active-chip" data-remove="${index}" aria-label="移除 ${esc(name)}">${esc(name)} ${window.GoViewerIcons.svg('x', {className: 'chip-close-icon'})}</button>`).join('');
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
    button.textContent = selected ? '已选' : '选择';
    button.closest('tr').querySelector('.rank-pick').setAttribute('aria-pressed', String(selected));
  });
}

async function fetchAndDisplayRanking() {
  const tableWrap = document.getElementById('rankingTableWrap');
  const summaryBadge = document.getElementById('rankingSnapshotSummary');
  if (!tableWrap) return;
  rankingData = null;
  rankingComplete = false;
  if (summaryBadge) summaryBadge.textContent = '';
  if (!currentMonth) {
    tableWrap.innerHTML = '<div class="ratings-empty">暂无榜单。</div>';
    return;
  }
  const request = ++rankingRequest;
  const version = viewVersion;
  const isCurrent = () => version === viewVersion && request === rankingRequest;

  tableWrap.innerHTML = '<div class="ratings-loading">加载中…</div>';
  document.getElementById('rankingPager').replaceChildren();

  try {
    const limit = 100;
    const pagination = isPublicRatings() ? 'monthly?page_size' : 'snapshot?limit';
    const url = ratingReadPath(`${pagination}=${limit}&system=${encodeURIComponent(currentSystem)}&month=${encodeURIComponent(currentMonth)}&valid_only=0${inactiveFilterParam()}`);
    const data = await apiGet(`${url}&page=1`);
    if (!isCurrent()) return;
    const entries = [...(data.entries || [])];
    const pageSize = data.page_size || limit;
    const pages = Math.ceil(data.total_entries / pageSize);
    const snap = data.snapshot;

    const renderSummary = () => {
      if (!summaryBadge || !snap) return;
      const notes = (!isPublicRatings() && getRatingsAdmin()?.snapshotNoteHtml) ? getRatingsAdmin().snapshotNoteHtml(snap) : '';
      const hidden = data.inactive_hidden ? `，另有 <strong>${data.inactive_hidden}</strong> 位不活跃棋手已隐藏` : '';
      const validCount = snap.summary?.valid_entries ?? entries.filter(entry => Number.isFinite(entry.public_rating) && entry.public_rating > 0).length;
      const totalEntries = snap.summary?.total_entries ?? data.total_entries;
      summaryBadge.innerHTML = isPublicRatings()
        ? `显示 <strong>${totalEntries}</strong> 人${hidden}`
        : `显示 <strong>${totalEntries}</strong> 人（有效 <strong>${validCount}</strong> 人）${hidden}${notes}`;
    };

    if (pages > 1) {
      if (isPublicRatings() || snap?.summary?.valid_entries != null) renderSummary();
      rankingData = entries;
      displayRanking();
      for (let page = 2; page <= pages; page += 4) {
        const rest = await Promise.all(Array.from({length: Math.min(4, pages - page + 1)}, (_, i) =>
          apiGet(`${url}&page=${page + i}`)));
        if (!isCurrent()) return;
        for (const next of rest) entries.push(...next.entries);
      }
    }
    rankingData = entries;
    rankingComplete = true;
    renderSummary();
    displayRanking();
  } catch (err) {
    if (isCurrent()) {
      const errorText = ratingsErrorText(err, '榜单加载失败，请稍后重试。');
      if (rankingData?.length) {
        document.getElementById('rankingPager').textContent = errorText;
      } else {
        tableWrap.innerHTML = `<div class="ratings-error">${esc(errorText)}</div>`;
      }
    }
  }
}

function displayRanking() {
  if (!rankingData) return;
  const tableWrap = document.getElementById('rankingTableWrap');
  const pager = document.getElementById('rankingPager');
  const isGoRatings = currentSystem === 'goratings';
  const {validOnly, region, sort} = rankingState;
  const search = rankingState.search.trim().toLowerCase();
  const pendingCriteria = !rankingComplete && Boolean(search || (isGoRatings && region) || sort.key !== 'rank' || sort.direction !== 1);
  const rows = pendingCriteria ? [] : sortedByNumber(rankingData.filter(row => {
    if (validOnly && !(Number.isFinite(row.public_rating) && row.public_rating > 0)) return false;
    if (isGoRatings && region) {
      const code = window.GoViewerFlags?.normalize(row.country) || row.country;
      if (region === 'OTHER' ? rankingRegions.some(([key]) => key === code) : code !== region) return false;
    }
    return !search || [row.display_name_zh, row.player_clean, row.player_orig, row.name_en].some(name =>
      String(name || '').toLowerCase().includes(search));
  }), sort);
  if (rankingComplete) rankingPage = Math.max(1, Math.min(rankingPage, Math.ceil(rows.length / rankingLimit)));
  const offset = (rankingPage - 1) * rankingLimit;
  const pendingPage = !rankingComplete && (pendingCriteria || offset >= rows.length);
  const rowsHtml = (pendingPage ? [] : rows.slice(offset, offset + rankingLimit)).map(e => {
    const romanized = isGoRatings && !window.GoViewerModel.playerRomanizationSearchOnly(e)
      ? window.GoViewerModel.romanizedDisplayName(e.name_en) : '';
    const displayName = isGoRatings ? window.GoViewerModel.romanizedDisplayName(e.display_name_zh || e.player_clean) : e.player_clean;
    const flagHtml = (isGoRatings && e.country && window.GoViewerFlags?.html)
      ? window.GoViewerFlags.html({nationality: e.country}) + ' '
      : (isGoRatings && e.country ? `<span class="player-orig-sub">[${esc(e.country)}]</span> ` : '');
    const subName = isGoRatings
      ? (romanized && romanized !== displayName ? `<span class="player-orig-sub" title="英文名">${esc(romanized)}</span>` : '')
      : (e.player_orig && e.player_orig !== e.player_clean ? `<span class="player-orig-sub" title="榜单原文">${esc(e.player_orig)}</span>` : '');
    const rankNum = Number(e.rank);
    const rankHtml = Number.isInteger(rankNum) && rankNum >= 1 && rankNum <= 3
      ? `<span class="rank-pill rank-pill--${rankNum}">${rankNum}</span>`
      : esc(e.rank ?? '—');
    return `
    <tr role="row">
      <td role="cell" class="cell-rank">${rankHtml}</td>
      <td role="cell" class="cell-player">${flagHtml} ${rankingSelecting
        ? `<button type="button" class="player-link rank-pick" data-player="${esc(e.player_clean)}">${esc(displayName)}</button>`
        : e.player_id ? `<a class="player-link player-profile-link" href="${esc(buildPlayerProfileHref(e.player_id))}">${esc(displayName)}</a>`
        : `<span class="player-link">${esc(displayName)}</span>`}${subName}</td>
      ${isGoRatings ? '' : `<td role="cell" class="cell-dan">${esc(window.GoViewerModel.formatRank(e.dan, true) || '-')}</td>`}
      <td role="cell" class="cell-age col-age" data-mobile-label="年龄">${esc(e.age !== null && e.age !== undefined ? e.age : '-')}</td>
      <td role="cell" class="cell-rating" data-label="等级分"><strong>${e.public_rating !== null && e.public_rating !== undefined ? e.public_rating.toFixed(1) : '-'}</strong></td>
      <td role="cell" class="cell-diff cell-rating-change" data-mobile-label="分值">${formatDiff(e.rating_change, false)}</td>
      <td role="cell" class="cell-diff cell-rank-change" data-mobile-label="名次">${formatDiff(e.rank_change, true)}</td>
      <td role="cell" class="cell-rank-actions">${rankingSelecting
        ? `<button type="button" class="btn btn-sm btn-rank-add-compare" data-player="${esc(e.player_clean)}" data-player-id="${esc(e.player_id || '')}" aria-label="选择 ${esc(displayName)}">选择</button>`
        : `<button type="button" class="btn btn-sm rank-trend" data-player="${esc(e.player_clean)}" title="查看${esc(displayName)}等级分走势" aria-label="查看${esc(displayName)}走势">↗</button>`}</td>
    </tr>
  `;
  }).join('');

  tableWrap.innerHTML = `
    <table role="table" class="ratings-data-table data-table">
      <thead role="rowgroup">
        <tr role="row">
          ${sortableHeading('名次', 'rank', sort)}
          <th>棋手</th>
          ${isGoRatings ? '' : '<th>段位</th>'}
          ${sortableHeading('年龄', 'age', sort, 'col-num col-age')}
          ${sortableHeading('等级分', 'public_rating', sort, 'col-num')}
          ${sortableHeading('分值变动', 'rating_change', sort, 'col-num')}
          ${sortableHeading('名次变动', 'rank_change', sort, 'col-num')}
          <th>${rankingSelecting ? '选择' : '走势'}</th>
        </tr>
      </thead>
      <tbody role="rowgroup">${rowsHtml || `<tr role="row"><td colspan="${isGoRatings ? 7 : 8}" class="ratings-empty-cell">${pendingPage ? '加载中…' : '未找到匹配的棋手或记录。'}</td></tr>`}</tbody>
    </table>
  `;

  tableWrap.querySelectorAll('.rank-pick').forEach(button => {
    button.onclick = () => button.closest('tr').querySelector('.btn-rank-add-compare').click();
  });
  tableWrap.querySelectorAll('.rank-trend').forEach(link => {
    link.onclick = () => openPlayerTrend(link.dataset.player);
  });
  tableWrap.querySelectorAll('.btn-rank-add-compare').forEach(button => {
    button.onclick = () => {
      const name = button.dataset.player;
      const index = rankingComparePlayers.findIndex(player => player.player_clean === name);
      if (index >= 0) rankingComparePlayers.splice(index, 1);
      else rankingComparePlayers.push({
        player_clean: name, player_id: button.dataset.playerId, displayName: button.closest('tr').querySelector('.rank-pick').textContent,
      });
      syncRankingComparison();
    };
  });
  syncRankingComparison();

  bindTableSort(tableWrap, sort, () => {
    rankingPage = 1;
    displayRanking();
  });
  if (!rankingComplete) {
    pager.textContent = '加载中…';
    return;
  }
  if (rows.length <= ratingPageSizes[0]) {
    pager.textContent = '共 ' + rows.length + ' 条';
    return;
  }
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
            ${months.slice().reverse().map(m => `<option value="${esc(m.month_key)}" ${m.month_key === defaultBase ? 'selected' : ''}>${esc(m.month_str)}</option>`).join('')}
          </select>
        </label>
        <button class="btn btn-sm" id="btnSwapCompareMonths" type="button" title="互换基准期与目标期" aria-label="互换基准期与目标期">⇄</button>
        <label>${currentSystem === 'goratings' ? '目标期' : '目标月'}
          <select id="selCompareTarget">
            ${months.slice().reverse().map(m => `<option value="${esc(m.month_key)}" ${m.month_key === defaultTarget ? 'selected' : ''}>${esc(m.month_str)}</option>`).join('')}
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
            ${isPublicRatings() ? '' : `<option value="excluded" ${urlCat === 'excluded' ? 'selected' : ''}>排除记录</option>`}
          </select>
        </label>
        ${inactiveFilterHtml()}
        ${isPublicRatings() ? '' : `<button class="btn btn-sm" id="btnExportCompareCsv" type="button" disabled>${chartIcon('download')} 导出对比 CSV</button>`}
      </div>
      <div class="view-toggle-group ratings-view-toggle-auto">
        <button class="view-toggle-btn ${compareViewMode === 'charts' ? 'active' : ''}" id="btnCompareToggleCharts" type="button">${chartIcon('chart')} 对比图表</button>
        <button class="view-toggle-btn ${compareViewMode === 'table' ? 'active' : ''}" id="btnCompareToggleTable" type="button">${chartIcon('table')} 明细数据</button>
      </div>
    </div>
    <details id="compareOptions">
      <summary>更多设置</summary>
      <div class="ratings-filter-group">
        <label>棋手范围 <select id="compareScope">
          <option value="all">全部</option><option value="50">目标期前 50</option><option value="100">目标期前 100</option>
          <option value="favorites">收藏棋手</option><option value="custom">自选棋手</option>
        </select></label>
        <input id="compareNames" aria-label="自选棋手" placeholder="输入榜单全名，用顿号分隔" hidden>
        <label>明细排序 <select id="compareSort">
          <option value="">默认</option>
          ${[['target_rank','目标名次'],['base_rank','基准名次'],['target_rating','目标分值'],['rating_diff','分值变化'],['rank_diff','名次变化']].map(([key,label]) =>
            `<option value="${key}:1">${label}升序</option><option value="${key}:-1">${label}降序</option>`).join('')}
        </select></label>
        <span>明细与 CSV</span>
        ${[['rank','名次'],['rating','分值'],['rating_diff','分值变化'],['rank_diff','名次变化']].map(([key,label]) =>
          `<label><input type="checkbox" data-metric="${key}" ${compareOptions.columns.has(key) ? 'checked' : ''}> ${label}</label>`).join('')}
      </div>
    </details>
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

  const scope = document.getElementById('compareScope');
  const names = document.getElementById('compareNames');
  scope.value = compareOptions.scope;
  names.value = compareOptions.names;
  names.hidden = scope.value !== 'custom';
  scope.onchange = names.oninput = () => {
    compareOptions.scope = scope.value;
    compareOptions.names = names.value;
    names.hidden = scope.value !== 'custom';
    compareTableState.page = 1;
    if (activeComparison) runComparison();
  };
  document.getElementById('compareSort').onchange = event => {
    const [key, direction] = event.target.value.split(':');
    compareTableState.sort = {key, direction: Number(direction || 1)};
    compareTableState.page = 1;
    setComparisonView('table');
    renderComparisonTable();
  };
  content.querySelectorAll('[data-metric]').forEach(input => {
    input.onchange = () => {
      const columns = compareOptions.columns;
      if (input.checked) columns.add(input.dataset.metric);
      else if (columns.size > 1) columns.delete(input.dataset.metric);
      else input.checked = true;
      setComparisonView('table');
      renderComparisonTable();
    };
  });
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
  const csvButton = document.getElementById('btnExportCompareCsv');
  if (csvButton) csvButton.onclick = exportComparisonCsv;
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

function scopedComparison(source) {
  const {scope, names} = compareOptions;
  if (scope === 'all') return source;
  const selected = new Set(names.split(/[,，、;；]+/).map(s => s.trim()).filter(Boolean));
  const favorites = new Set(window.GoFavorites.list('player').map(item => item.id));
  const include = row => {
    if (scope === 'custom') return selected.has(row.player_clean);
    if (scope === 'favorites') return favorites.has(playerFavorite(row).id);
    return row.target_rank > 0 && row.target_rank <= Number(scope);
  };
  const categories = {};
  const summary = {...source.summary, total_players_compared: 0};
  for (const category of comparisonCategories) {
    const rows = (source.categories[category] || []).filter(include);
    categories[category] = rows;
    summary[category + '_count'] = rows.length;
    summary.total_players_compared += rows.length;
  }
  return {...source, categories, summary};
}

async function runComparison() {
  const tableWrap = document.getElementById('compareTableWrap');
  const cardsWrap = document.getElementById('compareSummaryCards');
  const chartsContainer = document.getElementById('compareChartsContainer');
  const baseVal = Number(document.getElementById('selCompareBase').value);
  const targetVal = Number(document.getElementById('selCompareTarget').value);
  const exportButton = document.getElementById('btnExportCompareCsv');
  const cacheKey = `${currentSystem}:${baseVal}:${targetVal}:${inactiveFilterParam()}`;
  const url = ratingReadPath(`compare?system=${encodeURIComponent(currentSystem)}&base=${baseVal}&target=${targetVal}${inactiveFilterParam()}`);
  activeComparison = null;
  if (exportButton) exportButton.disabled = true;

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
    const source = cached || await apiGet(url);
    if (!isCurrent()) return;
    comparisonCache = {key: cacheKey, data: source};
    const data = scopedComparison(source);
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
        ${isPublicRatings() ? '' : `<button type="button" class="stat-card stat-card--excluded ${s.excluded_count === 0 ? 'is-zero' : ''}" data-cat="excluded">
          <span class="stat-number">${s.excluded_count}</span>
          <span class="stat-title">排除记录</span>
        </button>`}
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
    if (isCurrent()) setPanelStatus(status, ratingsErrorText(err, '对比加载失败，请稍后重试。'), true);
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

const comparisonMetrics = ['rank','rating','rank','rating','rating_diff','rank_diff'];
function showComparisonColumn(index) {
  return index < 0 || compareOptions.columns.has(comparisonMetrics[index]);
}

function renderComparisonTable() {
  if (!activeComparison) return;
  const tableWrap = document.getElementById('compareTableWrap');
  const {limit, sort} = compareTableState;
  document.getElementById('compareSort').value = sort.key ? sort.key + ':' + sort.direction : '';
  const rows = comparisonRows();
  const search = document.getElementById('txtCompareSearch');
  const hasSearch = !!compareTableState.search.trim();
  const hasCategory = document.getElementById('selCompareCategory').value !== 'all';
  const page = compareTableState.page = Math.max(1, Math.min(compareTableState.page, Math.ceil(rows.length / limit)));
  const offset = (page - 1) * limit;
  const exportButton = document.getElementById('btnExportCompareCsv');
  if (exportButton) exportButton.disabled = rows.length === 0;
  const score = value => Number.isFinite(value) ? value.toFixed(1) : '—';
  const rowsHtml = rows.slice(offset, offset + limit).map(r => `
    <tr>
      <td class="cell-player"><button type="button" class="player-link" data-player="${esc(r.player_clean)}">${esc(r.player_clean)}</button>${playerProfileLinkHtml(r.player_id, r.player_clean)}</td>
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
    <table class="ratings-data-table data-table">
      <thead>
        <tr>
          <th>棋手</th>
          <th>状态</th>
          ${sortableHeading('基准名次', 'base_rank', sort, 'cell-rank')}
          <th class="col-num">基准分值</th>
          ${sortableHeading('目标名次', 'target_rank', sort, 'cell-rank')}
          ${sortableHeading('目标分值', 'target_rating', sort, 'col-num')}
          ${sortableHeading('等级分变化', 'rating_diff', sort, 'col-num')}
          ${sortableHeading('名次变动', 'rank_diff', sort, 'col-num')}
        </tr>
      </thead>
      <tbody>${rowsHtml || '<tr><td colspan="8" class="ratings-empty-cell">未找到匹配的对比记录。</td></tr>'}</tbody>
    </table>
  `;

  const empty = tableWrap.querySelector('.ratings-empty-cell');
  if (empty) {
    const addClear = (label, action) => {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'btn btn-sm';
      clear.textContent = label;
      clear.onclick = action;
      empty.append(' ', clear);
    };
    if (hasSearch) addClear('清除搜索', () => {
      search.value = '';
      search.dispatchEvent(new Event('input', {bubbles:true}));
      search.focus();
    });
    if (hasCategory) addClear('清除分类', () => {
      selectComparisonCategory('all');
      search.focus();
    });
  }
  for (const row of tableWrap.querySelectorAll('tr')) {
    if (row.cells.length === 1) row.cells[0].colSpan = 2 + comparisonMetrics.filter((_, i) => showComparisonColumn(i)).length;
    else [...row.cells].forEach((cell, index) => {
      if (!showComparisonColumn(index - 2)) cell.remove();
    });
  }
  tableWrap.querySelectorAll('.player-link').forEach(link => {
    link.onclick = () => openPlayerTrend(link.dataset.player);
  });
  bindTableSort(tableWrap, sort, () => {
    compareTableState.page = 1;
    renderComparisonTable();
  });
  renderRatingsPager(document.getElementById('comparePager'), {page, limit, total: rows.length, filtered: hasSearch || hasCategory}, (page, limit) => {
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
  const visible = row => row.filter((_, index) => showComparisonColumn(index - 5));
  downloadRatingsCsv(`等级分对比_${data.system_id}_${data.base_month_key}_${data.target_month_key}.csv`, visible(header), rows.map(visible));
}

function downloadRatingsCsv(filename, header, rows) {
  const csvField = value => {
    let field = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+@-]/.test(field)) field = "'" + field;
    return `"${field.replaceAll('"', '""')}"`;
  };
  const text = [header, ...rows].map(row => row.map(csvField).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getSystemDisplayName(sid) {
  const s = systemsList.find(x => x.id === sid);
  if (s) return s.display_name;
  if (sid === 'china') return '中国围棋协会等级分';
  if (sid === 'korea') return '韩国棋院等级分';
  if (sid === 'goratings') return 'GoRatings';
  return sid;
}

// 3. 棋手历史走势视图（继承自原始 Go Ranking Tools，支持走势图与明细）
let currentChartRenderer = null;
let currentChartData = null;
let currentViewType = 'chart'; // 'chart' | 'table'
let currentChartMode = 'single-dual';
let goratingsDiffAlign = 'weekly'; // 'weekly' | 'union' (GoRatings two-diff sampling mode)
let chartSparseX = false;
let chartLabelMode = 'none';
let chartShowPoints = 'auto';
let chartSampling = 'auto'; // 'auto' | 'all'
let chartSmooth = false;
let chartShowGrid = true;
let chartPtSize = 'auto';
let currentTimePreset = 'all';
let pendingTrendRange = null;
let currentTrendPlayers = [];
let compareViewMode = 'charts'; // 'charts' | 'table'
let currentComparisonRenderer = null;

// 走势视图共用的日期索引。GoRatings 的对局日、排名快照和双人采样日各自独立。
let trendPin = null;
let trendFocus = null;
let trendIndex = null;
let soloMode = 'single-dual';
let showComparisonRows = false;
let pendingHiddenSeries = [];
const trendEl = id => document.getElementById(id);
const trendScore = value => Number.isFinite(value) ? value.toFixed(1) : '—';
const trendRank = value => value > 0 ? `第 ${value} 名` : '—';
const trendSigned = value => Number.isFinite(value) ? (value > 0 ? '+' : '') + value.toFixed(1) : '—';
const trendDate = key => key ? String(key).replace(/^(\d{4})(\d{2})(\d{2})?$/, (_, y, m, d) => y+'-'+m+(d?'-'+d:'')) : '—';
const trendKey = row => window.GoViewerRatingsChart.plotTimeKey(row, currentChartData.time_scale === 'date');

function makeTrendIndex(data) {
  const dates = data.time_scale === 'date';
  const columns = data.players.map(player => {
    const scores = new Map(), ranks = new Map(), changes = new Map();
    for (const h of player.history || []) {
      if (h.public_rating > 0) scores.set(trendKey(h), h);
    }
    const rankRows = dates && player.annual_snapshots?.length ? player.annual_snapshots : player.history;
    for (const h of rankRows || []) {
      if (h.rank > 0) ranks.set(trendKey(h), h);
    }
    let previous;
    for (const [key,h] of scores) {
      let delta = parseDiffNumber(h.rating_change);
      // 只在相邻日历月或相邻对局日间计算，缺月不跨期比较。
      if (!Number.isFinite(delta) && previous) {
        const prevKey = trendKey(previous);
        if (dates || key === prevKey + (prevKey % 100 === 12 ? 89 : 1)) {
          delta = Math.round((h.public_rating - previous.public_rating) * 10) / 10;
        }
      }
      changes.set(key,delta);
      previous=h;
    }
    return {player, scores, ranks, changes};
  });
  const diffs = new Map((data.diff_series || []).map(row => [trendKey(row), row]));
  // URL 中的序号仅对应首次进入时的阵容，换人后重新显示全部曲线。
  const hidden = new Set(pendingHiddenSeries.filter(i => columns[i]));
  pendingHiddenSeries = [];
  if (!columns.some((c,i) => !hidden.has(i) && c.player.history?.length)) hidden.clear();
  return {dates, columns, diffs, hidden, keys: []};
}

function trendCard(player) {
  const column = trendIndex?.columns.find(c => c.player === player);
  if (!column) return '';
  const rows = [...column.scores.values()];
  const latest = rows.at(-1);
  const key = latest && trendKey(latest);
  const ranked = [...column.ranks.values()].at(-1);
  const rankKey = ranked && trendKey(ranked);
  const delta = column.changes.get(key);
  const rank = ranked ? trendRank(ranked.rank) : '—';
  const rankDate = ranked && rankKey !== key ? ' (' + trendDate(rankKey) + ')' : '';
  return `<span class="trend-latest"><b>${trendScore(latest?.public_rating)}</b>
    ${Number.isFinite(delta) ? '<small>'+(trendIndex.dates?'较上次':'环比')+' '+trendSigned(delta)+'</small>' : ''}</span>
    <small>${trendDate(key)} · ${rank}${rankDate} ${parseDiffNumber(ranked?.rank_change) ? formatDiff(ranked.rank_change,true) : ''}</small>`;
}

function trendSummary() {
  const {columns, dates, diffs} = trendIndex;
  const [start,end] = trendBounds();
  const inside = key => key>=start && key<=end;
  const diff = currentChartMode === 'two-diff';
  const rank = currentChartMode.endsWith('-rank');
  const solo = columns.length === 1;
  const active = solo || diff ? columns : columns.filter((c,i) => !trendIndex.hidden.has(i));
  trendIndex.visible = active;
  const keys = new Set();
  if (diff) {
    for (const key of diffs.keys()) if (inside(key)) keys.add(key);
  } else {
    for (const c of active) {
      if (!rank) for (const key of c.scores.keys()) if (inside(key)) keys.add(key);
      if (rank || currentChartMode === 'single-dual') for (const key of c.ranks.keys()) if (inside(key)) keys.add(key);
    }
  }
  trendIndex.keys = [...keys].sort((a,b) => a-b);
  if (!keys.has(trendPin) && trendPin !== 0) {
    trendPin = trendIndex.keys.filter(k=>k<=trendPin).at(-1) || (trendPin ? trendIndex.keys[0] : trendIndex.keys.at(-1)) || null;
    trendFocus = null;
  }
  const roster = trendEl('trendActiveChipsList');
  roster.dataset.layout = solo ? 'solo' : columns.length === 2 ? 'pair' : columns.length === 3 ? 'trio' : 'many';
  roster.querySelector('.trend-extra')?.remove();
  if (solo) {
    const stats = [['最高分','scores',Math.max],['最低分','scores',Math.min],['最佳排名','ranks',Math.min],['最低排名','ranks',Math.max]];
    const presets = trendPresets.find(([key]) => key===currentTimePreset);
    const buttons = stats.map(([label,field,fn]) => {
      const score = field==='scores';
      const values = [...columns[0][field]].filter(([key])=>inside(key))
        .map(([key,h])=>[key,score?h.public_rating:h.rank]);
      const best = fn(...values.map(([,v])=>v));
      const hits = values.filter(([,v])=>v===best).map(([k])=>k);
      const selected = trendFocus===label && hits.includes(trendPin);
      const stamp = trendDate(selected?trendPin:hits[0]);
      const text = !hits.length ? '—' : score?trendScore(best):trendRank(best);
      return `<button type="button" class="trend-extreme" data-field="${field}" data-hits="${hits.join(',')}"
        data-label="${label}" ${hits.length?'':'disabled'} aria-pressed="${selected}">
        <small>${label}</small><em>${selected && hits.length>1?'下一个':'定位'}</em>
        <b>${text}</b><small>${stamp}${hits.length>1?' · 并列 '+hits.length+' 次':''}</small></button>`;
    }).join('');
    roster.insertAdjacentHTML('beforeend',`<div class="trend-extra trend-extremes">
      <small>区间统计 · ${presets?.[1]||'自选'} · ${trendDate(start)} 至 ${trendDate(end)}</small>
      <div>${buttons}</div></div>`);
  } else if (columns.length===2) {
    const latest = [...diffs.values()].filter(h=>inside(trendKey(h))).at(-1);
    const lead = latest?.diff ? columns[latest.diff>0?0:1].player.player_clean+' 领先' : '持平';
    const [a,b]=columns.map(c=>c.player.player_id);
    const link = a && b && a!==b ? `<a class="stat-h2h-link" href="head-to-head.html?a=${encodeURIComponent(a)}&amp;b=${encodeURIComponent(b)}" target="_blank" rel="noopener noreferrer">查看历史交锋 →</a>` : '';
    roster.firstElementChild?.insertAdjacentHTML('afterend',`<div class="trend-extra trend-gap">
      <small>${dates?'采样分差':'同期分差'}</small>
      <span class="trend-gap-value"><b>${latest ? trendScore(Math.abs(latest.diff)):'—'}</b>${latest ? `<time>${trendDate(trendKey(latest))}</time>` : ''}</span>
      <small>${latest?esc(lead):'区间内无共同记录'}</small>${link}</div>`);
  }
  const plot = currentViewType==='chart';
  trendEl('trendWorkspace').classList.toggle('is-single',solo && plot);
  trendEl('trendModeButtons').innerHTML = [...trendEl('selChartMode').options].map(o=>
    `<button type="button" data-mode="${esc(o.value)}" aria-pressed="${o.selected}">${esc(o.textContent.trim())}</button>`).join('');
  const toggle = trendEl('trendExpandRows');
  toggle.hidden = solo || !plot;
  toggle.textContent = showComparisonRows?'收起明细':dates?'日期明细':'逐月明细';
  toggle.setAttribute('aria-expanded', String(showComparisonRows));
  trendEl('trendReading').hidden = !plot || (!keys.size && (solo || diff));
  trendEl('trendDetailPanel').hidden = !plot || (!solo && !showComparisonRows);
  trendEl('trendStatistics').hidden = false;
  trendRows();
  syncTrendPin();
}

function trendRows() {
  const panel = trendEl('trendDetailPanel');
  const box = trendEl('trendRows');
  if (panel.hidden) {box.replaceChildren();return;}
  const {keys,visible,dates,diffs,columns} = trendIndex;
  const single = columns.length===1, diff = currentChartMode==='two-diff';
  const rank = currentChartMode==='multi-rank';
  const colors = window.GoViewerRatingsChart.getPlayerColors(columns.map(c=>c.player));
  const dashes = window.GoViewerRatingsChart.getPlayerDashes(colors, currentChartMode);
  const labels = single ? ['等级分','增减','排名'] : visible.map(c=>
    `<i style="--line:${colors.get(c.player)}" class="${dashes.get(c.player)?'dashed':''}"></i>${esc(c.player.player_clean)}`);
  if (visible.length>1) labels.push(visible.length>2?'极差':rank?'名次差':'分差');
  trendEl('trendDetailHeading').textContent = dates?'日期明细':'逐月明细';
  trendEl('trendDetailCount').textContent = keys.length+(dates?' 个日期':' 个月');
  const rows = keys.slice().reverse().map(key=>{
    const row = visible[0]?.scores.get(key);
    let values;
    if (single) {
      const delta = visible[0].changes.get(key);
      const result = Number.isFinite(delta) ? `<span class="${delta>0?'diff-up':delta<0?'diff-down':''}">${trendSigned(delta)}</span>` : formatDiff(row?.rating_change,false);
      values = [trendScore(row?.public_rating), result, visible[0].ranks.get(key)?.rank??'—'];
    } else if (diff) {
      const d=diffs.get(key);
      values=[trendScore(d.p1_rating),trendScore(d.p2_rating),trendSigned(d.diff)];
    } else {
      const nums=visible.map(c=>rank?c.ranks.get(key)?.rank:c.scores.get(key)?.public_rating);
      if(nums.length>1)nums.push(nums.every(Number.isFinite)?Math.max(...nums)-Math.min(...nums):null);
      values=nums.map(v=>rank?v??'—':trendScore(v));
    }
    return `<tr data-key="${key}"><td><button type="button">${trendDate(key)}</button></td>${values.map(v=>'<td>'+v+'</td>').join('')}</tr>`;
  }).join('');
  box.innerHTML=`<table><thead><tr><th>${dates?'日期':'月份'}</th>${labels.map(s=>'<th>'+s+'</th>').join('')}</tr></thead><tbody>${rows}</tbody></table>`;
}

function syncTrendPin() {
  const {keys,columns,diffs}=trendIndex;
  const pos=keys.indexOf(trendPin);
  const current=trendEl('trendCurrent');
  current.textContent=pos<0?'未固定':trendDate(trendPin);
  trendEl('trendPrev').disabled=!keys.length || pos===0;
  trendEl('trendNext').disabled=pos===keys.length-1;
  const players=columns.map(c=>c.player);
  const colors=window.GoViewerRatingsChart.getPlayerColors(players);
  const values=columns.map(c=>{
    const score=c.scores.get(trendPin)?.public_rating;
    const rank=c.ranks.get(trendPin)?.rank;
    return {score,rank};
  });
  const sample=(color,dashed=false)=>`<i style="--line:${color}" class="${dashed?'dashed':''}"></i>`;
  const legend=trendEl('trendLegend');
  if (columns.length===1) {
    const {score,rank}=values[0], color=colors.get(players[0]);
    legend.innerHTML=(currentChartMode!=='single-rank'?`<span>${sample(color)}等级分 <b>${trendScore(score)}</b></span>`:'')+
      (currentChartMode!=='single-rating'?`<span>${sample(color,true)}排名 <b>${trendRank(rank)}</b></span>`:'');
  } else if(currentChartMode==='two-diff') {
    const d=diffs.get(trendPin);
    legend.innerHTML=players.map((p,i)=>`<span>${sample(colors.get(p))}${esc(p.player_clean)} <b>${trendScore(i?d?.p2_rating:d?.p1_rating)}</b></span>`).join('')+
      '<span>分差 '+trendSigned(d?.diff)+'</span>';
  } else {
    const isRank=currentChartMode==='multi-rank';
    const dashes=window.GoViewerRatingsChart.getPlayerDashes(colors, currentChartMode);
    legend.innerHTML=players.map((p,i)=>`<button type="button" data-series="${i}" aria-pressed="${trendIndex.visible.includes(columns[i])}"
      title="点击切换显示，按住 Alt 点击仅显示此人">${sample(colors.get(p),!!dashes.get(p))}${esc(p.player_clean)}
      <b>${isRank?trendRank(values[i].rank):trendScore(values[i].score)}</b></button>`).join('');
    if (columns.length===2 && trendIndex.visible.length===2) {
      const nums=values.map(v=>isRank?v.rank:v.score);
      if (nums.every(Number.isFinite)) {
        const delta=Math.abs(nums[0]-nums[1]);
        legend.insertAdjacentHTML('beforeend','<small>相差 '+(isRank?delta+' 名':trendScore(delta)+' 分')+'</small>');
      }
    }
  }
  const box=trendEl('trendRows');
  box.querySelector('.selected')?.classList.remove('selected');
  const row=box.querySelector(`[data-key="${trendPin}"]`);
  if (row) {
    row.classList.add('selected');
    const head=box.querySelector('thead').offsetHeight;
    const y=row.getBoundingClientRect().top-box.getBoundingClientRect().top;
    if(y<head || y+row.offsetHeight>box.clientHeight) box.scrollTop+=y-(box.clientHeight+head-row.offsetHeight)/2;
  }
}

function selectTrendKey(key, label=null) {
  if (!trendIndex) return;
  const previous=trendFocus;
  trendPin=key;
  trendFocus=label;
  if (previous || label) trendSummary();
  else syncTrendPin();
  currentChartRenderer?.pinTime(key,label);
  syncWorkspaceUrlState();
}

function navigateTrend(key) {
  const keys=trendIndex.keys;
  if(!keys.length)return;
  const at=keys.indexOf(trendPin);
  const next={Home:0,End:keys.length-1,ArrowLeft:at<0?keys.length-1:Math.max(0,at-1),ArrowRight:Math.min(keys.length-1,at+1)};
  selectTrendKey(key==='Escape'?0:keys[next[key]]);
}

function bindTrendWorkspace() {
  trendEl('trendPrev').onclick=()=>navigateTrend('ArrowLeft');
  trendEl('trendNext').onclick=()=>navigateTrend('ArrowRight');
  trendEl('trendLatest').onclick=()=>{
    const end = trendEl('selChartEndMonth');
    if (end.value !== end.lastElementChild?.value) applyTimePreset('all');
    navigateTrend('End');
  };
  const selectMode=mode=>{
    const select=trendEl('selChartMode');
    select.value=mode;
    select.dispatchEvent(new Event('change'));
  };
  trendEl('trendModeButtons').onclick=e=>{
    const mode=e.target.closest('button')?.dataset.mode;
    if(mode)selectMode(mode);
  };
  trendEl('trendActiveChipsList').onclick=e=>{
    const button=e.target.closest('[data-hits]');
    if(!button)return;
    const {field,hits,label}=button.dataset;
    const list=hits.split(',').map(Number);
    const key=list[trendFocus===label?(list.indexOf(trendPin)+1)%list.length:0];
    if(currentChartMode!=='single-dual')selectMode(field==='scores'?'single-rating':'single-rank');
    selectTrendKey(key,label);
  };
  const rows=trendEl('trendRows');
  rows.onclick=e=>{
    const tr=e.target.closest('[data-key]');
    if (tr)selectTrendKey(+tr.dataset.key);
  };
  rows.onpointerover=e=>{
    const tr=e.target.closest('[data-key]');
    if(tr)currentChartRenderer?.highlightMonth(trendDate(+tr.dataset.key));
  };
  rows.onpointerleave=()=>currentChartRenderer?.clearHighlight();
  const legend=trendEl('trendLegend');
  const playerFor=e=>currentChartData?.players[e.target.closest('button')?.dataset.series];
  legend.onpointerover=e=>currentChartRenderer?.focusPlayer(playerFor(e));
  legend.onpointerleave=()=>currentChartRenderer?.focusPlayer(null);
  legend.onclick=e=>{
    const player=playerFor(e);
    if (!player) return;
    const index = e.target.closest('button').dataset.series;
    currentChartRenderer?.togglePlayer(player,e.altKey||e.ctrlKey||e.metaKey);
    legend.querySelector(`[data-series="${index}"]`)?.focus({preventScroll:true});
  };
  trendEl('trendExpandRows').onclick=()=>{
    showComparisonRows=!showComparisonRows;
    trendSummary();
    syncWorkspaceUrlState();
  };
}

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
  content.innerHTML = `
    <div id="trendStudio">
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
          <button class="btn btn-sm" type="button" id="trendCancelReplace" hidden>取消</button>
        </form>
        <details id="trendPresets" class="ratings-style-popover">
          <summary class="btn btn-sm">预设 ▾</summary>
          <div class="trend-quick-presets-bar">
            <span id="trendCustomPresets" class="trend-custom-presets"></span>
            <button type="button" class="btn btn-sm btn-save-preset" id="btnSaveCustomPreset">保存当前预设</button>
          </div>
        </details>
        <button type="button" class="btn btn-sm" id="btnClearTrendPlayers">清空</button>
        <a id="trendBattleComparison" class="btn btn-sm" hidden>实战战绩对比 →</a>
      </div>

      <div id="trendSystemPills" class="trend-system-pills"></div>
    </div>

    <div id="trendFavorites"><span>收藏棋手</span><div class="trend-candidate-chips-list" id="trendCandidateChipsList"></div></div>
    <div id="trendNotice" class="ratings-notice-wrap"></div>
    <p id="trendStatus" class="ratings-load-status" role="status" hidden></p>
    <div id="trendActivePlayersBar"><div id="trendActiveChipsList" class="trend-active-chips-list"></div></div>
    <div id="trendWorkspace">
    <div class="ratings-chart-container" id="ratingsChartContainer">
      <div class="ratings-chart-controls" id="chartControlsBar">
        <div class="ratings-chart-controls-left">
          <div class="context-switch" id="trendModeButtons" aria-label="指标"></div>
          <select id="selChartMode" aria-label="走势图模式" hidden></select>
          <div class="trend-time-presets-bar" id="goratingsDiffAlignWrap" style="display: none;">
            <span class="trend-time-label">采样</span>
            <button type="button" class="btn btn-sm btn-time-pill btn-align-pill ${goratingsDiffAlign !== 'union' ? 'active' : ''}" data-align="weekly" title="每周日取值，另含双方记录重叠期的首尾两天">自然周</button>
            <button type="button" class="btn btn-sm btn-time-pill btn-align-pill ${goratingsDiffAlign === 'union' ? 'active' : ''}" data-align="union" title="取两位棋手所有对局日并集并前值延续">对局日并集</button>
          </div>
          <div class="trend-dates">
          <div class="context-switch" id="trendTimePresetsBar" aria-label="时间范围">
            ${trendPresets.map(([id, label]) => `<button type="button" class="btn-time-pill" data-range="${id}">${label}</button>`).join('')}
          </div>
          <label>从
            <select id="selChartStartMonth"></select>
          </label>
          <label>至
            <select id="selChartEndMonth"></select>
          </label>
          </div>
        </div>
        <div class="ratings-chart-controls-right">
          <div class="view-toggle-group">
            <button class="view-toggle-btn ${currentViewType === 'chart' ? 'active' : ''}" id="btnToggleChart" type="button">${chartIcon('chart')} 走势</button>
            <button class="view-toggle-btn ${currentViewType === 'table' ? 'active' : ''}" id="btnToggleTable" type="button">${chartIcon('table')} 完整表格</button>
          </div>
          <button class="btn btn-sm chart-only-ctrl" type="button" id="trendExpandRows" hidden>逐月明细</button>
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
                  <input type="checkbox" id="chkChartSparse" ${chartSparseX ? 'checked' : ''}> 隔期标注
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
      <div id="trendReading" hidden>
        <div class="trend-step"><button type="button" class="btn" id="trendPrev" aria-label="上一期">‹</button>
          <strong id="trendCurrent" aria-live="polite"></strong>
          <button type="button" class="btn" id="trendNext" aria-label="下一期">›</button></div>
        <div id="trendLegend"></div>
      </div>
      <div class="ratings-trend-plot">
        <button class="btn btn-sm ratings-reset-zoom" id="btnResetTrendZoom" type="button" hidden>重置缩放</button>
        <div id="trendChartWrap" class="ratings-chart-svg-wrap" style="display: ${currentViewType === 'chart' ? 'block' : 'none'};"></div>
      </div>
      <p id="trendInteractionHint" class="ratings-chart-note chart-only-ctrl"></p>
    </div>
    <aside id="trendDetailPanel" hidden>
      <div><h2 id="trendDetailHeading"></h2><small id="trendDetailCount"></small>
        <button class="btn btn-sm" type="button" id="trendLatest">回到最新</button></div>
      <div id="trendRows"></div>
    </aside>
    </div>
    <div class="ratings-table-container" id="trendTableWrap" style="display: ${currentViewType === 'table' ? 'block' : 'none'};"></div>
    <details id="trendStatistics" hidden><summary>更多统计</summary>
      <div id="trendCardsWrap" class="ratings-summary-cards"></div>
    </details>
    </div>
  `;
  bindTrendWorkspace();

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
  let replaceTarget = null;
  const prepareReplace = chip => {
    replaceTarget = chip?.dataset.player ?? null;
    searchInput.value = '';
    searchInput.placeholder = chip ? '替换 '+chip.querySelector('.chip-name').textContent : '姓名或英文名';
    trendEl('btnAddTrendPlayer').textContent = chip ? '替换' : '添加';
    trendEl('trendCancelReplace').hidden = !chip;
    suggestions.hide();
    searchInput.focus();
  };
  trendEl('trendCancelReplace').onclick = () => prepareReplace(null);
  trendEl('trendActiveChipsList').addEventListener('click',event=>{
    if (event.target.closest('.chip-name')) prepareReplace(event.target.closest('.trend-active-chip'));
    else if (event.target.closest('.chip-remove-btn') && replaceTarget) prepareReplace(null);
  });
  searchInput.addEventListener('keydown', e=>{
    if (e.key==='Escape' && replaceTarget) prepareReplace(null);
  });
  const addPlayers = picked => {
    const raw = searchInput.value;
    const names = splitTrendPlayerNames(picked ? raw.slice(0, Math.max(raw.lastIndexOf(','), raw.lastIndexOf('，')) + 1) : raw);
    if (picked) {
      const key = picked.id || picked.value;
      pickedTrendLabels.set(key, picked.label);
      names.push(key);
    }
    if (!names.length) return;
    if (replaceTarget && currentTrendPlayers.includes(replaceTarget)) {
      currentTrendPlayers = [...new Set(currentTrendPlayers.flatMap(q=>q===replaceTarget?names:[q]))];
      prepareReplace(null);
    } else {
      currentTrendPlayers = [...new Set([...currentTrendPlayers, ...names])];
    }
    searchInput.value = '';
    suggestions.hide();
    refreshPlayers();
    searchInput.focus();
  };
  const suggestions = bindPlayerSuggestions(
    searchInput, document.getElementById('trendPlayerOptions'),
    () => searchInput.value.split(/[,，]/).at(-1).trim(),
    async (query, requestSignal) => {
      if (systemSelect.value !== 'goratings') return searchPlayerDirectory(query, requestSignal);
      const result = await apiGet(ratingReadPath(`goratings/players?q=${encodeURIComponent(query)}&limit=12`), requestSignal);
      return (result.players || []).map(player => ({
        id: player.goratings_id ? String(player.goratings_id) : null,
        value: player.name_zh || player.name_en,
        label: player.name_zh || window.GoViewerModel.romanizedDisplayName(player.name_en),
        detail: [...window.GoViewerModel.supplementaryPlayerNames({...player, romanized: player.name_en}), player.country].filter(Boolean).join(' · ')
      }));
    },
    addPlayers, signal
  );
  document.getElementById('trendPlayerForm').onsubmit = event => {
    event.preventDefault();
    addPlayers();
  };
  document.getElementById('btnClearTrendPlayers').onclick = () => {
    currentTrendPlayers = [];
    prepareReplace(null);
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
    if (replaceTarget) prepareReplace(null);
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
    renderChartPlot();
    syncControlVisibility();
    syncWorkspaceUrlState();
  };

  document.getElementById('btnToggleTable').onclick = () => {
    currentViewType = 'table';
    document.getElementById('btnToggleTable').classList.add('active');
    document.getElementById('btnToggleChart').classList.remove('active');
    document.getElementById('trendChartWrap').style.display = 'none';
    document.getElementById('trendTableWrap').style.display = 'block';
    if (currentChartData) trendSummary();
    renderTrendTable(document.getElementById('trendTableWrap'), currentChartData);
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
    if (!currentChartData) return;
    if (currentChartData.players.length === 1) soloMode = currentChartMode;
    trendFocus = null;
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

async function searchPlayerDirectory(query, signal) {
  const result = await window.GoStatsDataClient.searchPlayers(query, 12, {signal});
  return (result.items || []).map(player => ({
    value: player.name_zh || player.name_native || player.romanized,
    label: player.name_zh || player.name_native || player.romanized,
    id: player.id,
    detail: [
      ...window.GoViewerModel.supplementaryPlayerNames(player),
      player.nationality && (window.GoViewerFlags?.info(player.nationality)?.name || player.nationality),
      window.GoViewerModel.currentRankLabel(player),
      player.birth_date
    ].filter(Boolean).join(' · ')
  }));
}

function bindPlayerSuggestions(input, list, query, search, pick, signal) {
  return window.GoViewerUI.combobox(input, list, {
    extractQuery: query,
    fetchItems: async (term, signal) => {
      const items = (await search(term, signal)).filter(item => item.value);
      const counts = new Map();
      for (const item of items) counts.set(item.label, (counts.get(item.label) || 0) + 1);
      return items.map(item => counts.get(item.label) > 1 && item.id
        ? {...item, detail: [item.detail, item.id].filter(Boolean).join(' · ')} : item);
    },
    renderOption: (item, {index}) => '<div data-index="' + index + '"><span>' + esc(item.label) + '</span>'
      + (item.detail ? '<small>' + esc(item.detail) + '</small>' : '') + '</div>',
    onSelect: pick,
    signal,
  });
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
        <button type="button" class="custom-preset-del" data-index="${index}" aria-label="删除预设 ${esc(item.label)}">${window.GoViewerIcons.svg('x', {className: 'chip-close-icon'})}</button>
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
  const chart = window.GoViewerRatingsChart;
  const colors = chart.getPlayerColors(players);
  const findPlayer = name => players.find(player => player.searched_name === name || player.player_clean === name);
  const battleLink = document.getElementById('trendBattleComparison');
  const battleHref = battleComparisonHref(currentTrendPlayers.map(findPlayer));
  battleLink.hidden = !battleHref;
  if (battleHref) battleLink.href = battleHref;
  else battleLink.removeAttribute('href');
  const canColor = player => Boolean(player && colors.get(player));

  listWrap.innerHTML = currentTrendPlayers.map(name => {
    const player = findPlayer(name);
    const label = player?.player_clean || pickedTrendLabels.get(name) || name;
    const color = colors.get(player);
    const favorite = isFavorite(player);
    return `
      <span class="trend-active-chip"${color ? ` style="--chip-color: ${color};"` : ''} data-player="${esc(name)}">
        <span class="trend-identity">
        ${canColor(player) ? `<button type="button" class="chip-color-dot" aria-label="切换 ${esc(label)} 曲线颜色" title="切换曲线颜色"></button>` : ''}
        <button type="button" class="chip-name" title="更换棋手" aria-label="更换${esc(label)}">${esc(label)}</button>
        ${player?.history?.length && currentChartData.system_id === currentSystem ? `<button type="button" class="chip-favorite" data-favorite-action aria-pressed="${favorite}" aria-label="${favorite ? '取消收藏' : '收藏'} ${esc(label)}" title="${favorite ? '取消收藏' : '收藏'}">${favorite ? '★' : '☆'}</button>` : ''}
        ${playerProfileLinkHtml(player?.player_id, label)}
        <button type="button" class="chip-remove-btn" aria-label="移除 ${esc(label)}" title="移出对比">${window.GoViewerIcons.svg('x', {className: 'chip-close-icon'})}</button>
        </span>
        ${trendCard(player)}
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
    const star = chip.querySelector('.chip-favorite');
    if (star) star.onclick = () => {
      missingFavorites.delete(currentSystem + ':' + playerFavorite(player).id);
      if (!window.GoFavorites.toggle(playerFavorite(player))) setRatingsStatus('无法保存收藏');
    };
    chip.querySelector('.chip-remove-btn').onclick = () => {
      currentTrendPlayers = currentTrendPlayers.filter(item => item !== name);
      renderActivePlayerChips();
      renderCandidateChips();
      document.getElementById('txtTrendPlayer').focus();
      runPlayerTrend();
    };
  });
}

function playerFavorite(player) {
  return window.GoFavorites.player(player.player_clean, player.player_id, currentSystem, player.available_systems);
}
function isFavorite(player) {
  return !!player && window.GoFavorites.has(playerFavorite(player));
}

const missingFavorites = new Set();
function renderCandidateChips() {
  const listWrap = document.getElementById('trendCandidateChipsList');
  if (!listWrap) return;
  const saved = window.GoFavorites.list('player');
  trendEl('trendFavorites').hidden = !saved.length;
  if (!saved.length) {
    listWrap.textContent = '暂无收藏棋手';
    return;
  }

  listWrap.innerHTML = saved.map(({id, name, playerId, systems, system}) => {
    const key = playerId || name;
    const unavailable = missingFavorites.has(currentSystem + ':' + id) || (!playerId && system !== currentSystem) ||
      (systems?.length && !systems.includes(currentSystem));
    const selected = currentTrendPlayers.find(q => q === key || (q === name && !unavailable) ||
      currentChartData?.players?.some(p => p.searched_name === q && p.player_id === key));
    const isAct = Boolean(selected);
    pickedTrendLabels.set(key, name);
    return `
      <button type="button" class="btn btn-sm btn-quick-player ${isAct ? 'active' : ''}" ${unavailable && !isAct ? "disabled" : ""} data-player="${esc(selected || key)}" aria-pressed="${isAct}">
        ${isAct ? '✓ ' : '+ '}${esc(name)}${unavailable ? ' · 暂无数据' : ''}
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
  renderCandidateChips();
  const inactiveFilter = document.getElementById('chkIncludeInactive').parentElement;
  inactiveFilter.hidden = currentSystem !== 'china';
  const playerList = [...currentTrendPlayers];
  syncWorkspaceUrlState();
  if (!playerList.length) {
    currentChartRenderer?.destroy();
    currentChartRenderer = null;
    currentChartData = null;
    trendIndex = null;
    trendPin = trendFocus = null;
    for (const id of ['trendReading','trendDetailPanel','trendStatistics']) trendEl(id).hidden = true;
    trendEl('trendWorkspace').classList.remove('is-single');
    trendEl('trendModeButtons').replaceChildren();
    trendEl('trendExpandRows').hidden = true;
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
      const data = await apiGet(ratingReadPath(`multi-history?system=${encodeURIComponent(currentSystem)}&players=${encodeURIComponent(playerList.join(','))}${alignParam}${inactiveFilterParam()}`));
      if (!isCurrent()) return;
      chartData = data;
      pillsWrap.replaceChildren();
      if (noticeWrap) {
        if (currentSystem === 'goratings' || chartData.time_scale === 'date') {
          noticeWrap.innerHTML = `
            <div class="ratings-info-banner">
              <span class="info-icon">${chartIcon('info')}</span>
              <span>${esc(chartData.methodology_note || 'GoRatings 使用 WHR 全历史模型按全部已收录对局估计棋手各时期实力；双人分差图默认按自然周采样，可切换全部对局日。')}</span>
            </div>
          `;
        } else {
          noticeWrap.innerHTML = '';
        }
      }
    } else {
      // 单人查询模式
      const data = await apiGet(ratingReadPath(`history?system=${encodeURIComponent(currentSystem)}&player=${encodeURIComponent(playerList[0])}${inactiveFilterParam()}`));
      if (!isCurrent()) return;
      const savedPlayer = window.GoFavorites.list('player').find(item =>
        item.playerId ? item.playerId === playerList[0] || item.playerId === data.player_id
          : item.system === currentSystem && item.name === playerList[0]);
      if (savedPlayer && (data.auto_switched || !data.history?.length)) {
        missingFavorites.add(currentSystem + ':' + savedPlayer.id);
        currentTrendPlayers = [];
        await runPlayerTrend();
        setPanelStatus(status, savedPlayer.name + ' · 当前体系暂无数据');
        return;
      }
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

    // 只使用同一期的完整分差记录。保留真实的零分差。
    if (Array.isArray(chartData.diff_series)) {
      chartData = {...chartData, diff_series: chartData.diff_series.filter(d =>
        Number.isFinite(d.diff) && Number.isFinite(d.p1_rating) && Number.isFinite(d.p2_rating))};
    }
    const sameSystem = currentChartData?.system_id === chartData.system_id;
    if (chartData.time_scale === 'date') {
      chartData.months = dateTimeline(chartData.players.flatMap(player => player.history || []));
    }
    if (currentChartData && !sameSystem) trendPin = null;
    // 切换阵容后不能继承已移除曲线的隐藏状态。
    if (currentChartRenderer?.data !== chartData) {
      currentChartRenderer?.destroy();
      currentChartRenderer = null;
    }
    trendFocus = null;
    currentChartData = chartData;
    trendIndex = makeTrendIndex(chartData);
    if (!sameSystem) currentTimePreset = pendingTrendRange?.preset || 'all';
    updateChartControls(chartData);
    pendingTrendRange = null;
    renderActivePlayerChips();
    renderCandidateChips();
    syncGoRatingsAlignVisibility();

    // 绘制等级分矢量图表
    renderChartPlot();

    // 渲染数据表格
    renderTrendTable(tableWrap, chartData);
    syncWorkspaceUrlState();
    setPanelStatus(status);
    loaded = true;
  } catch (err) {
    if (isCurrent()) setPanelStatus(status, ratingsErrorText(err, '走势加载失败，请稍后重试。'), true);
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
      { id: 'single-rating', label: '等级分' }, { id: 'single-rank', label: '排名' },
      { id: 'single-dual', label: '双线叠加' }, { id: 'single-circle', label: '点圈' }
    ];
    if (!modeOptions.some(m=>m.id===currentChartMode)) currentChartMode=soloMode;
    soloMode=currentChartMode;
  } else if (pCount === 2) {
    modeOptions = [
      { id: 'multi-rating', label: '等级分' }, { id: 'multi-rank', label: '排名' },
      { id: 'two-diff', label: '分差' }
    ];
    if (!modeOptions.some(m=>m.id===currentChartMode)) {
      currentChartMode = currentChartMode==='single-rank' ? 'multi-rank' : 'multi-rating';
    }
  } else if (pCount > 2) {
    modeOptions = [
      { id: 'multi-rating', label: '等级分' }, { id: 'multi-rank', label: '排名' }
    ];
    if (!modeOptions.some(m=>m.id===currentChartMode)) currentChartMode=currentChartMode==='single-rank'?'multi-rank':'multi-rating';
  }

  modeSelect.innerHTML = modeOptions.map(m => `
    <option value="${esc(m.id)}" ${m.id === currentChartMode ? 'selected' : ''}>${esc(m.label)}</option>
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
      <option value="${esc(m.month_key)}" ${idx === 0 ? 'selected' : ''}>${esc(m.month_str)}</option>
    `).join('');
    endSelect.innerHTML = months.map((m, idx) => `
      <option value="${esc(m.month_key)}" ${idx === months.length - 1 ? 'selected' : ''}>${esc(m.month_str)}</option>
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
  trendSummary();
  renderTrendStatsCards(document.getElementById('trendCardsWrap'), currentChartData, [startKey, endKey]);
  const hint = trendEl('trendInteractionHint');
  hint.textContent = `${trendDate(startKey)} 至 ${trendDate(endKey)} · 单击固定 · 拖动框选 · 双击还原`;
  syncTrendZoom();
  syncWorkspaceUrlState();
  if (currentViewType !== 'chart') return;
  const sparseX = Boolean(document.getElementById('chkChartSparse')?.checked);
  const smooth = Boolean(document.getElementById('chkChartSmooth')?.checked ?? true);
  const showGrid = Boolean(document.getElementById('chkChartGrid')?.checked ?? true);

  const options = {
    mode: ['single-rating','single-rank'].includes(currentChartMode) ? 'single-metric' : currentChartMode,
    metric: currentChartMode === 'single-rank' ? 'rank' : 'rating',
    workspace: true,
    pinKey: trendPin,
    pinLabel: trendFocus,
    onPointClick: row => selectTrendKey(trendKey(row)),
    onNavigate: navigateTrend,
    onVisibilityChange: () => {
      trendIndex.hidden = currentChartRenderer.hiddenIndexes();
      trendSummary();
      currentChartRenderer.pinTime(trendPin, trendFocus);
      syncWorkspaceUrlState();
    },
    onHover: row => {
      const box=trendEl('trendRows');
      box?.querySelector('.hovered')?.classList.remove('hovered');
      if (row) box?.querySelector(`[data-key="${trendKey(row)}"]`)?.classList.add('hovered');
    },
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
    currentChartRenderer.setData(currentChartData, trendIndex.hidden);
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
        <div class="stat-title">${scoped ? '区间内最高分' : '历史最高分'}</div>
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
      ? (chartData.align === 'union' ? '对局日数（双方合计去重）' : '采样点数（按周）')
      : '共同在榜月数';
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
        <div class="stat-title">${isDate ? '统计对局日' : '统计月数'}</div>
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
  if (!tableWrap || !chartData || currentViewType !== 'table') return;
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
    const admin = !isPublicRatings() ? getRatingsAdmin() : null;
    const rowsHtml = history.slice().reverse().map(h => `
      <tr>
        <td class="cell-month"><strong>${esc(h.date || h.month_str)}</strong></td>
        <td class="cell-rank">${h.rank !== null && h.rank !== undefined ? h.rank : '-'}</td>
        <td class="cell-dan">${esc(window.GoViewerModel.formatRank(h.dan, true) || '-')}</td>
        <td class="cell-age">${esc(h.age !== null && h.age !== undefined ? h.age : '-')}</td>
        <td class="cell-rating"><strong>${h.public_rating !== null && h.public_rating !== undefined ? h.public_rating.toFixed(1) : '-'}</strong></td>
        <td class="cell-diff">${formatDiff(h.rating_change, false)}</td>
        <td class="cell-diff">${formatDiff(h.rank_change, true)}</td>
        ${admin?.trendSourceCellHtml ? admin.trendSourceCellHtml(h) : ''}
      </tr>
    `).join('');

    tableWrap.innerHTML = `
      <table class="ratings-data-table data-table">
        <thead>
          <tr>
            <th>${isDate ? '日期' : '月份'}</th>
            <th>排名</th>
            <th>段位</th>
            <th>年龄</th>
            <th>等级分</th>
            <th>分值变动</th>
            <th>名次变动</th>
            ${admin?.trendSourceHeaderHtml ? admin.trendSourceHeaderHtml() : ''}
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
      <table class="ratings-data-table data-table">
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
    <table class="ratings-data-table data-table">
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

// 打开等级分页面（独立全屏页；非独立页则跳转到 ratings.html）
async function open({ view = 'ranking', system = 'china', player = null } = {}) {
  if (!isStandalonePage()) {
    const url = new URL('ratings.html', window.location.href);
    if (view) url.searchParams.set('tab', view);
    if (system) url.searchParams.set('system', system);
    if (player) url.searchParams.set('players', player);
    window.location.href = url.toString();
    return;
  }

  currentSystem = system;
  currentTab = view;
  setRatingsStatus('');

  renderTabs();
  await switchTab(view, player || '');
}

function close() {}

if (typeof window !== 'undefined') {
  window.addEventListener('go:favorites', () => {
    if (document.getElementById('compareScope')?.value === 'favorites' && activeComparison) runComparison();
    renderActivePlayerChips();
    renderCandidateChips();
    if (trendIndex && currentTab === 'trend') trendSummary();
  });
window.GoViewerRatings = {
  open,
  close,
  openPlayer: (playerName, system = 'china') => {
    currentTrendPlayers = [playerName];
    open({ view: 'trend', system, player: playerName });
  }
};

window.addEventListener('DOMContentLoaded', async () => {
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
  window.addEventListener('go:prefs-changed', redrawRatings);

  if (isStandalonePage()) {
    const state = readRatingsUrlState();
    const params = new URLSearchParams(location.search);
    if (/^(0|\d{6}|\d{8})$/.test(params.get('pin'))) trendPin = Number(params.get('pin'));
    if (['single-dual','single-rating','single-rank','single-circle'].includes(params.get('solo'))) soloMode = params.get('solo');
    showComparisonRows = params.get('details') === '1';
    if (state.tab === 'trend' && state.players.length > 1) {
      pendingHiddenSeries = (params.get('hide') || '').split(',').filter(v => /^\d+$/.test(v)).map(Number);
    }
    if (!isPublicRatings()) {
      const initEdit = getRatingsAdmin()?.initStandaloneEditSupport(state.edit, () => currentTab);
      if (state.edit) await initEdit;
    }

    if (state.month) currentMonth = state.month;
    if (state.base || state.target || (state.cat && state.cat !== 'all')) {
      pendingCompareState = { base: state.base, target: state.target, cat: state.cat || 'all' };
    }
    if (state.players.length > 0) {
      currentTrendPlayers = state.players;
      const label = new URLSearchParams(location.search).get('label');
      if (label && state.players.length === 1) pickedTrendLabels.set(state.players[0], label);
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

    const hasAdmin = !isPublicRatings() && Boolean(getRatingsAdmin());
    const validTabs = hasAdmin
      ? ['ranking', 'compare', 'trend', 'import', 'candidates', 'batches']
      : ['ranking', 'compare', 'trend'];
    const isEdit = Boolean(hasAdmin && (document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.()));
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
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseDiffNumber, formatDiff, sortedByNumber, renderTrendStatsCards };
}

})();
