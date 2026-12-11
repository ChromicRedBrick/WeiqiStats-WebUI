/* 年度对局独立页（annual.html）：默认定位最新年份，按需服务端分页查询，
   不提供“全部年份”查询以控制大表开销；双模式（local-lazy / public）统一经由 GoStatsDataClient 访问。 */
(function () {
  'use strict';

  const M = window.GoViewerModel;
  const client = window.GoStatsDataClient;
  const flags = window.GoViewerFlags || {html: () => ''};
  if (!M || !client) return;

  const E = M.escape;
  const $ = id => document.getElementById(id);
  const DEFAULT_PAGE_SIZE = 50;
  const VALID_PAGE_SIZES = new Set([25, 50, 100]);
  const QUICK_YEAR_LIMIT = 10;
  const VALID_STATUSES = new Set(['decided', 'no_result', 'scheduled', 'pending']);
  const VALID_SORTS = new Set(['date_desc', 'date_asc']);
  const VALID_STAGES = new Set(['all', 'main', 'prelim', 'final', 'exhibition']);
  const COUNTRY_LABELS = {CHN: '中国', KOR: '韩国', JPN: '日本', TPE: '中国台北', USA: '美国', EUR: '欧洲'};
  const STAGE_LABELS = {main: '本赛', prelim: '预选', final: '决赛', exhibition: '热身／表演'};

  const state = {
    yearsData: null,
    yearsError: '',
    tournaments: [],
    catalogReady: false,
    year: '',
    category: '',
    tournament: '',
    stage: 'all',
    month: '',
    dateFrom: '',
    dateTo: '',
    country: '',
    q: '',
    status: '',
    showScheduled: false,
    sgf: false,
    sort: 'date_desc',
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
  };

  let requestToken = 0;
  let metadataToken = 0;
  let activeController = null;
  let queryTimer = 0;
  let dateTimer = 0;

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('zh-CN');
  }

  function setStatus(message, tone = '') {
    const el = $('annualStatus');
    const retry = $('annualRetry');
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      el.removeAttribute('data-tone');
      if (retry) retry.hidden = true;
      return;
    }
    el.hidden = false;
    el.textContent = message;
    if (tone) el.dataset.tone = tone;
    else el.removeAttribute('data-tone');
    if (retry) retry.hidden = tone !== 'error';
  }

  function validYearKeys() {
    const data = state.yearsData;
    const keys = new Set();
    if (!data) return keys;
    for (const item of data.years || []) {
      if (item && item.year != null) keys.add(String(item.year));
    }
    if ((data.unknown?.with_scheduled || data.unknown)?.match_count > 0) {
      keys.add('unknown');
    }
    return keys;
  }

  function defaultYearKey() {
    const data = state.yearsData;
    if (!data) return '';
    if (data.default_year != null) return String(data.default_year);
    if (data.years && data.years.length) return String(data.years[0].year);
    if ((data.unknown?.with_scheduled || data.unknown)?.match_count > 0) return 'unknown';
    return '';
  }

  function monthBounds(yearStr, monthStr) {
    const m = parseInt(monthStr, 10);
    if (!/^\d{4}$/.test(yearStr) || !Number.isFinite(m) || m < 1 || m > 12) return null;
    const mm = String(m).padStart(2, '0');
    const lastDay = new Date(Number(yearStr), m, 0).getDate();
    return {from: `${yearStr}-${mm}-01`, to: `${yearStr}-${mm}-${String(lastDay).padStart(2, '0')}`};
  }

  function readUrlState() {
    const params = new URLSearchParams(window.location.search);
    const validYears = validYearKeys();
    const rawYear = (params.get('year') || '').trim().toLowerCase();
    // An explicit year is enough to start the list; validate it once the menu arrives.
    // Without a year in the URL, wait for the archive's own default year.
    const queryable = rawYear === 'unknown' || (/^\d{4}$/.test(rawYear) && +rawYear >= 1900 && +rawYear <= 2100);
    const provisional = !state.yearsData && queryable;
    const year = provisional || validYears.has(rawYear) ? rawYear : defaultYearKey();
    const category = (params.get('category') || '').trim();
    const tournament = (params.get('tournament') || '').trim();
    const rawStage = (params.get('stage') || 'all').trim();
    const stage = VALID_STAGES.has(rawStage) ? rawStage : 'all';
    const rawMonth = (params.get('month') || '').trim();
    const parsedMonth = parseInt(rawMonth, 10);
    const month = (/^\d{4}$/.test(year) && Number.isFinite(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12)
      ? String(parsedMonth) : '';
    const bounds = month ? monthBounds(year, month) : null;
    const dateFrom = bounds ? bounds.from : (params.get('from') || '').trim();
    const dateTo = bounds ? bounds.to : (params.get('to') || '').trim();
    const country = (params.get('country') || '').trim().toUpperCase();
    const q = (params.get('q') || '').trim();
    const rawStatus = (params.get('status') || '').trim();
    const showScheduled = params.get('show_scheduled') === '1';
    const status = VALID_STATUSES.has(rawStatus) &&
      (rawStatus !== 'scheduled' || showScheduled) &&
      (rawStatus !== 'pending' || !client.isPublic) ? rawStatus : '';
    const sgf = params.get('sgf') === '1';
    const rawSort = (params.get('sort') || '').trim();
    const sort = VALID_SORTS.has(rawSort) ? rawSort : 'date_desc';
    const parsedPage = parseInt(params.get('page') || '1', 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const parsedSize = parseInt(params.get('page_size') || String(DEFAULT_PAGE_SIZE), 10);
    const pageSize = VALID_PAGE_SIZES.has(parsedSize) ? parsedSize : DEFAULT_PAGE_SIZE;
    return {year, category, tournament, stage, month, dateFrom, dateTo, country, q, status, showScheduled, sgf, sort, page, pageSize};
  }

  function syncUrl(push = false) {
    const url = new URL(window.location.href);
    const entries = {
      year: state.year || '',
      category: state.category || '',
      tournament: state.tournament || '',
      stage: state.stage !== 'all' ? state.stage : '',
      month: state.month || '',
      from: state.month ? '' : (state.dateFrom || ''),
      to: state.month ? '' : (state.dateTo || ''),
      country: state.country || '',
      q: state.q || '',
      status: state.status || '',
      show_scheduled: state.showScheduled ? '1' : '',
      sgf: state.sgf ? '1' : '',
      sort: state.sort !== 'date_desc' ? state.sort : '',
      page: state.page > 1 ? String(state.page) : '',
      page_size: state.pageSize !== DEFAULT_PAGE_SIZE ? String(state.pageSize) : '',
    };
    for (const [k, v] of Object.entries(entries)) {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    }
    if (url.search === window.location.search) return;
    try {
      if (push) history.pushState(null, '', url);
      else history.replaceState(null, '', url);
    } catch (_) {}
  }

  function populateCategoryOptions() {
    const select = $('annualCategory');
    if (!select) return;
    const seen = new Set();
    const categories = [];
    for (const t of state.tournaments) {
      if (t && t.category && !seen.has(t.category)) {
        seen.add(t.category);
        categories.push(t.category);
      }
    }
    const order = ['world', 'women_world', 'international', 'domestic'];
    categories.sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    if (state.category && !categories.includes(state.category)) categories.push(state.category);
    const html = ['<option value="">全部大类</option>'];
    for (const cat of categories) {
      const label = typeof M.categoryLabel === 'function' ? M.categoryLabel(cat) : cat;
      html.push(`<option value="${E(cat)}">${E(label)}</option>`);
    }
    select.innerHTML = html.join('');
    select.value = state.category;
  }

  function populateTournamentOptions() {
    const select = $('annualTournament');
    if (!select) return;
    const cat = state.category;
    const filtered = cat
      ? state.tournaments.filter(t => t && t.category === cat)
      : state.tournaments;
    const html = ['<option value="">全部赛事</option>'];
    for (const t of filtered) {
      if (!t || !t.id) continue;
      const label = t.short_name || t.name_zh || t.id;
      html.push(`<option value="${E(t.id)}">${E(label)}</option>`);
    }
    if (state.tournament && !filtered.some(t => t && t.id === state.tournament)) {
      if (state.catalogReady) state.tournament = '';
      else html.push('<option value="' + E(state.tournament) + '">' + E(state.tournament) + '</option>');
    }
    select.innerHTML = html.join('');
    select.value = state.tournament;
  }

  function visibleYearStats(info) {
    return (state.showScheduled && info?.with_scheduled) || info;
  }

  function renderYearControls() {
    const data = state.yearsData;
    const select = $('annualYearSelect');
    const chips = $('annualYearChips');
    if (!select || !chips) return;
    if (!data) {
      const key = state.year;
      const label = key === 'unknown' ? '年份未知' : key ? key + ' 年' : '正在加载年份…';
      select.innerHTML = '<option value="' + E(key) + '">' + E(label) + '</option>';
      select.disabled = true;
      return;
    }

    const years = data.years || [];
    const options = years.map(item => {
      const key = String(item.year);
      return `<option value="${E(key)}">${E(key)} 年（${formatNumber(visibleYearStats(item).match_count)} 局）</option>`;
    });
    if (validYearKeys().has('unknown')) {
      options.push(`<option value="unknown">年份未知（${formatNumber(visibleYearStats(data.unknown).match_count)} 局）</option>`);
    }
    select.innerHTML = options.join('') || '<option value="">暂无年份记录</option>';
    select.value = state.year;
    select.disabled = options.length === 0;

    const quickItems = years.slice(0, QUICK_YEAR_LIMIT);
    chips.innerHTML = quickItems.map(item => {
      const key = String(item.year);
      const active = key === state.year;
      return `<button type="button" class="annual-year-chip${active ? ' is-active' : ''}" data-annual-year="${E(key)}" aria-pressed="${active ? 'true' : 'false'}">${E(key)}<span class="annual-year-chip-count">${formatNumber(visibleYearStats(item).match_count)}</span></button>`;
    }).join('');
  }

  function renderYearHeading() {
    const data = state.yearsData;
    const heading = $('annualHeading');
    const statsEl = $('annualYearStats');
    if (!heading || !statsEl) return;

    if (!state.year) {
      heading.textContent = '年度对局';
      statsEl.innerHTML = '';
      document.title = '年度对局 · 经纬·WeiqiStats';
      return;
    }

    const isUnknown = state.year === 'unknown';
    const label = isUnknown ? '年份未知对局' : `${state.year} 年对局`;
    heading.textContent = label;
    document.title = `${label} · 经纬·WeiqiStats`;

    const info = visibleYearStats(isUnknown
      ? data?.unknown
      : (data?.years || []).find(item => String(item.year) === state.year));
    if (!info) {
      statsEl.innerHTML = state.yearsError
        ? '<span class="annual-year-stat">年度目录未加载</span><button type="button" class="btn btn-sm">重试目录</button>'
        : '';
      statsEl.querySelector('button')?.addEventListener('click', () => bootstrap());
      return;
    }
    statsEl.innerHTML = [
      `<span class="annual-year-stat">共 <strong>${formatNumber(info.match_count)}</strong> 局</span>`,
      `<span class="annual-year-stat">涉及 <strong>${formatNumber(info.tournament_count)}</strong> 项赛事</span>`,
      `<span class="annual-year-stat">含棋谱 <strong>${formatNumber(info.sgf_count)}</strong> 局</span>`,
    ].join('');
  }

  function syncControlsFromState() {
    if ($('annualYearSelect')) $('annualYearSelect').value = state.year;
    if ($('annualCategory')) $('annualCategory').value = state.category;
    populateTournamentOptions();
    if ($('annualQuery')) $('annualQuery').value = state.q;
    if ($('annualStage')) $('annualStage').value = state.stage;
    const monthEl = $('annualMonth');
    if (monthEl) {
      const canMonth = /^\d{4}$/.test(state.year);
      monthEl.disabled = !canMonth;
      monthEl.value = canMonth ? state.month : '';
    }
    if ($('annualFrom')) $('annualFrom').value = state.dateFrom;
    if ($('annualTo')) $('annualTo').value = state.dateTo;
    if ($('annualCountry')) $('annualCountry').value = state.country;
    const status = $('annualStatusFilter');
    if (status) {
      const scheduledOption = status.querySelector('[value="scheduled"]');
      if (scheduledOption) {
        scheduledOption.disabled = !state.showScheduled;
        scheduledOption.hidden = !state.showScheduled;
      }
      status.value = state.status;
    }
    if ($('annualShowScheduled')) $('annualShowScheduled').checked = state.showScheduled;
    if ($('annualSort')) $('annualSort').value = state.sort;
    if ($('annualPageSize')) $('annualPageSize').value = String(state.pageSize);
    if ($('annualSgfOnly')) $('annualSgfOnly').checked = state.sgf;
    document.querySelectorAll('#annualYearChips .annual-year-chip').forEach(btn => {
      const active = btn.dataset.annualYear === state.year;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const isAll = !state.category && !state.tournament && state.stage === 'all' && !state.month
      && !state.dateFrom && !state.dateTo && !state.country && !state.q && !state.status
      && !state.showScheduled && !state.sgf && state.sort === 'date_desc';
    document.querySelectorAll('#annualQuickPresets [data-annual-preset]').forEach(btn => {
      const key = btn.dataset.annualPreset;
      const active = key === 'all' ? isAll
        : key === 'world' ? state.category === 'world'
        : key === 'main' ? state.stage === 'main'
        : key === 'sgf' ? state.sgf : false;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    syncAnnualFilterPills();
    renderYearHeading();
  }

  function syncAnnualFilterPills() {
    const pills = [];
    if (state.stage !== 'all') pills.push({key: 'stage', label: `赛段：${STAGE_LABELS[state.stage] || state.stage}`});
    if (state.month) pills.push({key: 'dates', label: `月份：${state.month} 月`});
    else if (state.dateFrom || state.dateTo) pills.push({key: 'dates', label: `日期：${state.dateFrom || '…'} ~ ${state.dateTo || '…'}`});
    if (state.country) pills.push({key: 'country', label: `地区：${COUNTRY_LABELS[state.country] || state.country}`});
    if (state.status) {
      const statusMap = {decided: '已分胜负', no_result: '无胜负', scheduled: '未开赛', pending: '待补录'};
      pills.push({key: 'status', label: `赛果：${statusMap[state.status] || state.status}`});
    }
    if (state.showScheduled) pills.push({key: 'scheduled', label: '含待赛'});
    if (state.sgf) pills.push({key: 'sgf', label: '仅看有棋谱'});
    if (state.sort !== 'date_desc') pills.push({key: 'sort', label: '最早优先'});
    if (state.pageSize !== DEFAULT_PAGE_SIZE) pills.push({key: 'pageSize', label: `每页 ${state.pageSize} 局`});

    const toggle = $('annualFilterToggle');
    const body = $('annualFilterBody');
    if (toggle && body) {
      const open = body.classList.contains('is-open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? '收起筛选' : (pills.length ? `更多筛选 (${pills.length})` : '更多筛选');
    }
    const container = $('annualActivePills');
    if (!container) return;
    if (!pills.length) {
      container.hidden = true;
      container.innerHTML = '';
      return;
    }
    container.hidden = false;
    container.innerHTML = pills.map(p =>
      `<button type="button" class="annual-active-pill" data-annual-clear="${E(p.key)}" title="点击清除此筛选">${E(p.label)} <span aria-hidden="true">×</span></button>`
    ).join('');
  }

  function playerCellHtml(player, match, isWinner = false, isLoser = false) {
    if (!player || !player.id) return '<span class="table-muted">—</span>';
    const flagHtml = flags.html(player, match, {hydratedList: true});
    const href = `player.html?id=${encodeURIComponent(player.id)}`;
    const cls = isWinner ? 'annual-player-link is-winner' : (isLoser ? 'annual-player-link is-loser' : 'annual-player-link');
    return `<a class="${cls}" href="${href}">${flagHtml}<span>${E(player.name_zh || player.id)}${M.matchRankHtml(match, player, 'games')}</span></a>`;
  }

  function annualPlayers(item) {
    const candidates = [item.black_player, item.white_player, item.participant_1, item.participant_2];
    const players = [];
    for (const player of candidates) {
      if (player?.id && !players.some(other => other.id === player.id)) players.push(player);
    }
    return [players[0], players[1]];
  }

  function annualResult(item, players, winnerId, detail) {
    if (!winnerId) return detail;
    const winner = players.find(player => player?.id === winnerId);
    const blackId = item.black_player_id || item.black_player?.id;
    const whiteId = item.white_player_id || item.white_player?.id;
    const prefix = winnerId === blackId ? '黑' : winnerId === whiteId ? '白' : (winner?.name_zh || '');
    if (!prefix) return detail;
    if (!detail || detail === '—' || detail === '胜' || detail === '获胜' || detail === '胜法未载') return `${prefix}胜`;
    // Already qualified results are source text; keep them intact, including conflicts.
    if (/^(?:执)?[黑白](?:棋方|棋|方)?/.test(detail) || (winner?.name_zh && detail.includes(winner.name_zh))) return detail;
    if (/^(?:中盘|半目|[\d.]+(?:目|子))胜$/.test(detail)) return `${prefix}${detail}`;
    if (/^\d+\s*[-：:]\s*\d+\s*胜出$/.test(detail) || !detail.endsWith('胜')) return detail;
    return `${prefix}胜（${detail.slice(0, -1)}）`;
  }

  function editionCellHtml(item) {
    const meta = {
      id: item.edition_id,
      tournament_id: item.tournament_id,
      tournament_short: item.tournament_short || item.tournament_name || '',
      tournament_name: item.tournament_name || item.tournament_short || '',
      edition_number: item.edition_number ?? null,
      year: item.year ?? null,
    };
    const labels = M.matchListLabels(meta, item.round_name);
    const edLabel = labels.smallCompilation ? '' : M.editionLabel(meta);
    const title = labels.smallCompilation ? (labels.tournament || '—')
      : ([meta.tournament_short, edLabel].filter(Boolean).join(' ') || item.edition_id || '—');
    const href = `tournaments.html?ed=${encodeURIComponent(item.edition_id || '')}`;
    return `<a class="annual-edition-link" href="${href}">${E(title)}</a>`;
  }

  function renderRows(payload) {
    const body = $('annualTableBody');
    const countEl = $('annualCount');
    const pageInfo = $('annualPageInfo');
    const prevBtn = $('annualPrev');
    const nextBtn = $('annualNext');
    if (!body) return;

    const items = (payload && payload.items) || [];
    const pageMeta = (payload && payload.page) || {index: state.page, size: state.pageSize, total: items.length, pages: 1};
    const total = Number(pageMeta.total || 0);
    const pages = Math.max(1, Number(pageMeta.pages || Math.ceil(total / state.pageSize) || 1));
    const currentPage = Math.min(Math.max(1, Number(pageMeta.index || state.page)), pages);
    state.page = currentPage;

    if (!items.length) {
      body.innerHTML = '<tr role="row"><td role="cell" colspan="7" class="table-empty">当前年份下没有符合筛选条件的对局。</td></tr>';
    } else {
      body.innerHTML = items.map(item => {
        const players = annualPlayers(item);
        const status = M.matchStatus(item);
        const resultText = M.matchResult(item) || '—';
        const dateText = M.dateLabel(item.date) || '—';
        const roundText = M.hideRoundParticipantCount(M.matchListLabels(item, item.round_name).round) || '—';
        const hasSgf = Boolean(item.has_sgf || (item.sgf && item.sgf.present));
        const locateHref = `tournaments.html?ed=${encodeURIComponent(item.edition_id || '')}&match=${encodeURIComponent(item.id || '')}`;
        const sgfHref = `${locateHref}&tab=sgf`;
        const p1 = players[0];
        const p2 = players[1];
        const winnerId = M.winnerId(item);
        const p1Win = Boolean(winnerId && p1?.id && p1.id === winnerId);
        const p2Win = Boolean(winnerId && p2?.id && p2.id === winnerId);
        const hasWinner = Boolean(winnerId && (p1Win || p2Win));
        const p1Lose = Boolean(hasWinner && !p1Win && p1?.id);
        const p2Lose = Boolean(hasWinner && !p2Win && p2?.id);
        let resultHtml;
        if (status === 'no_result') {
          const titleAttr = resultText && resultText !== '无胜负' && resultText !== '—'
            ? ` title="${E(resultText)}"`
            : '';
          resultHtml = `<span class="table-status table-status-no_result"${titleAttr}>无胜负</span>`;
        } else if (status === 'scheduled') {
          resultHtml = '<span class="table-status table-status-scheduled">未开赛</span>';
        } else if (status === 'pending') {
          resultHtml = '<span class="table-status table-status-pending">赛果待补</span>';
        } else {
          resultHtml = E(annualResult(item, players, winnerId, resultText));
        }
        const blackId = item.black_player_id || item.black_player?.id;
        const whiteId = item.white_player_id || item.white_player?.id;
        const colorNote = !blackId && !whiteId ? '黑白未知' : (!blackId || !whiteId ? '执色未全' : '');
        const playerColor = player => player?.id && player.id === blackId ? '黑'
          : player?.id && player.id === whiteId ? '白' : '';
        const playerCell = (player, win, lose) => {
          const color = playerColor(player);
          return `${playerCellHtml(player, item, win, lose)}${color ? `<span class="table-flag">${color}</span>` : ''}`;
        };
        return `<tr role="row" data-annual-match="${E(item.id)}" data-annual-edition="${E(item.edition_id)}" data-match-status="${E(status)}">
          <td role="cell" class="annual-date-cell" data-label="日期">${E(dateText)}</td>
          <td role="cell" data-label="赛事／届次">${editionCellHtml(item)}</td>
          <td role="cell" data-label="轮次">${E(roundText)}</td>
          <td role="cell" data-label="棋手一">${playerCell(p1, p1Win, p1Lose)}</td>
          <td role="cell" data-label="棋手二">${playerCell(p2, p2Win, p2Lose)}</td>
          <td role="cell" class="annual-result-cell" data-label="赛果">${resultHtml}${colorNote ? `<small class="annual-color-note">${colorNote}</small>` : ''}</td>
          <td role="cell" class="table-actions" data-label="操作">
            <a class="btn btn-sm" href="${locateHref}">定位</a>
            ${hasSgf ? `<a class="btn btn-sm" href="${sgfHref}" data-sgf-link="1">棋谱</a>` : ''}
          </td>
        </tr>`;
      }).join('');
    }

    if (countEl) countEl.textContent = `共 ${formatNumber(total)} 局`;
    window.GoViewerUI.pager.update({prev: prevBtn, next: nextBtn, info: pageInfo}, {
      page: currentPage, pages, total,
      onPageChange(page) {
        state.page = page;
        syncUrl(true);
        loadMatches();
        window.scrollTo({top: 0, behavior: 'smooth'});
      },
    });
  }

  async function loadMatches() {
    if (!state.showScheduled) {
      $('annualTableBody')?.querySelectorAll('.table-status-scheduled').forEach(cell => cell.closest('tr').remove());
    }
    if (activeController) {
      try { activeController.abort(); } catch (_) {}
    }
    const token = ++requestToken;
    if (!state.year) {
      activeController = null;
      if (state.yearsData) setStatus('当前暂无已收录的对局记录。', 'empty');
      else if (state.yearsError) setStatus(state.yearsError, 'error');
      else setStatus('正在加载年度目录…', 'loading');
      renderRows({items: [], page: {index: 1, size: state.pageSize, total: 0, pages: 1}});
      return;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    activeController = controller;

    const hasDateRange = Boolean(state.dateFrom || state.dateTo);
    const params = client.isPublic ? {
      year: state.year,
      category: state.category || undefined,
      tournament: state.tournament || undefined,
      stage: state.stage !== 'all' ? state.stage : undefined,
      country: state.country || undefined,
      date_from: state.dateFrom || undefined,
      date_to: state.dateTo || undefined,
      include_unknown_date: hasDateRange ? '0' : undefined,
      q: state.q || undefined,
      result: state.status || undefined,
      include_scheduled: state.showScheduled ? '1' : '0',
      sgf_only: state.sgf ? '1' : undefined,
      sort: state.sort || 'date_desc',
      page: state.page,
      page_size: state.pageSize,
    } : {
      year: state.year,
      category: state.category || undefined,
      tournament: state.tournament || undefined,
      stage: state.stage !== 'all' ? state.stage : undefined,
      country: state.country || undefined,
      date_from: state.dateFrom || undefined,
      date_to: state.dateTo || undefined,
      include_unknown_date: hasDateRange ? '0' : undefined,
      q: state.q || undefined,
      status: state.status || undefined,
      include_scheduled: state.showScheduled ? '1' : '0',
      only_with_sgf: state.sgf ? '1' : undefined,
      sort: state.sort || 'date_desc',
      page: state.page,
      page_size: state.pageSize,
    };

    setStatus('正在加载对局列表…', 'loading');
    try {
      const payload = await client.search(params, controller ? {controller} : undefined);
      if (token !== requestToken) return;
      const before = state.page;
      setStatus('');
      renderRows(payload);
      if (state.page !== before) syncUrl(false);
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      if (token !== requestToken) return;
      setStatus(client.isPublic ? '加载年度对局失败，请稍后重试。' : (error && error.message ? error.message : '加载年度对局失败，请稍后重试。'), 'error');
    }
  }

  function applyFilterChange({push = true, resetPage = true} = {}) {
    if (resetPage) state.page = 1;
    syncControlsFromState();
    syncUrl(push);
    loadMatches();
  }

  function syncMonthBoundsForYear() {
    if (!state.month) return;
    const bounds = monthBounds(state.year, state.month);
    if (bounds) {
      state.dateFrom = bounds.from;
      state.dateTo = bounds.to;
    } else {
      state.month = '';
      state.dateFrom = '';
      state.dateTo = '';
    }
  }

  function bindEvents() {
    $('annualYearSelect')?.addEventListener('change', event => {
      state.year = event.target.value;
      syncMonthBoundsForYear();
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualYearChips')?.addEventListener('click', event => {
      const btn = event.target instanceof Element ? event.target.closest('[data-annual-year]') : null;
      if (!btn) return;
      const nextYear = btn.dataset.annualYear || '';
      if (!nextYear || nextYear === state.year) return;
      state.year = nextYear;
      syncMonthBoundsForYear();
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualQuickPresets')?.addEventListener('click', event => {
      const btn = event.target instanceof Element ? event.target.closest('[data-annual-preset]') : null;
      if (!btn) return;
      const key = btn.dataset.annualPreset;
      if (key === 'all') {
        Object.assign(state, {
          category: '', tournament: '', stage: 'all', month: '', dateFrom: '', dateTo: '',
          country: '', q: '', status: '', showScheduled: false, sgf: false, sort: 'date_desc',
        });
        renderYearControls();
      } else if (key === 'world') {
        state.category = state.category === 'world' ? '' : 'world';
        populateTournamentOptions();
      } else if (key === 'main') {
        state.stage = state.stage === 'main' ? 'all' : 'main';
      } else if (key === 'sgf') {
        state.sgf = !state.sgf;
      }
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualFilterToggle')?.addEventListener('click', () => {
      $('annualFilterBody')?.classList.toggle('is-open');
      syncAnnualFilterPills();
    });

    $('annualActivePills')?.addEventListener('click', event => {
      const btn = event.target instanceof Element ? event.target.closest('[data-annual-clear]') : null;
      if (!btn) return;
      const key = btn.dataset.annualClear;
      if (key === 'stage') state.stage = 'all';
      else if (key === 'dates') { state.month = ''; state.dateFrom = ''; state.dateTo = ''; }
      else if (key === 'country') state.country = '';
      else if (key === 'status') state.status = '';
      else if (key === 'scheduled') { state.showScheduled = false; if (state.status === 'scheduled') state.status = ''; renderYearControls(); }
      else if (key === 'sgf') state.sgf = false;
      else if (key === 'sort') state.sort = 'date_desc';
      else if (key === 'pageSize') state.pageSize = DEFAULT_PAGE_SIZE;
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualCategory')?.addEventListener('change', event => {
      state.category = event.target.value;
      populateTournamentOptions();
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualTournament')?.addEventListener('change', event => {
      state.tournament = event.target.value;
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualStage')?.addEventListener('change', event => {
      const val = event.target.value;
      state.stage = VALID_STAGES.has(val) ? val : 'all';
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualMonth')?.addEventListener('change', event => {
      const val = event.target.value;
      state.month = val;
      if (val) {
        syncMonthBoundsForYear();
      } else {
        state.dateFrom = '';
        state.dateTo = '';
      }
      applyFilterChange({push: true, resetPage: true});
    });

    const onDateInput = () => {
      clearTimeout(dateTimer);
      dateTimer = setTimeout(() => {
        const nextFrom = $('annualFrom')?.value.trim() || '';
        const nextTo = $('annualTo')?.value.trim() || '';
        if (nextFrom === state.dateFrom && nextTo === state.dateTo) return;
        state.month = '';
        state.dateFrom = nextFrom;
        state.dateTo = nextTo;
        applyFilterChange({push: false, resetPage: true});
      }, 260);
    };
    $('annualFrom')?.addEventListener('input', onDateInput);
    $('annualTo')?.addEventListener('input', onDateInput);

    $('annualCountry')?.addEventListener('change', event => {
      state.country = event.target.value;
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualQuery')?.addEventListener('input', event => {
      const nextQ = event.target.value.trim();
      clearTimeout(queryTimer);
      queryTimer = setTimeout(() => {
        if (nextQ === state.q) return;
        state.q = nextQ;
        applyFilterChange({push: false, resetPage: true});
      }, 240);
    });

    $('annualStatusFilter')?.addEventListener('change', event => {
      state.status = event.target.value;
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualSort')?.addEventListener('change', event => {
      state.sort = VALID_SORTS.has(event.target.value) ? event.target.value : 'date_desc';
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualPageSize')?.addEventListener('change', event => {
      const n = parseInt(event.target.value, 10);
      state.pageSize = VALID_PAGE_SIZES.has(n) ? n : DEFAULT_PAGE_SIZE;
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualSgfOnly')?.addEventListener('change', event => {
      state.sgf = Boolean(event.target.checked);
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualShowScheduled')?.addEventListener('change', event => {
      state.showScheduled = event.target.checked;
      if (!state.showScheduled && state.status === 'scheduled') state.status = '';
      renderYearControls();
      applyFilterChange();
    });

    $('annualReset')?.addEventListener('click', () => {
      Object.assign(state, {
        category: '', tournament: '', stage: 'all', month: '', dateFrom: '', dateTo: '',
        country: '', q: '', status: '', showScheduled: false, sgf: false, sort: 'date_desc',
        pageSize: DEFAULT_PAGE_SIZE,
      });
      renderYearControls();
      applyFilterChange({push: true, resetPage: true});
    });

    $('annualRetry')?.addEventListener('click', () => {
      if (!state.yearsData) bootstrap();
      else loadMatches();
    });

    window.addEventListener('popstate', () => {
      clearTimeout(queryTimer);
      clearTimeout(dateTimer);
      Object.assign(state, readUrlState());
      renderYearControls();
      syncControlsFromState();
      loadMatches();
    });

    window.addEventListener('go-stats:version-changed', () => {
      bootstrap(true);
    });
  }

  function bootstrap(fresh = false) {
    const token = ++metadataToken;
    state.yearsError = '';
    Object.assign(state, readUrlState());
    populateCategoryOptions();
    renderYearControls();
    syncControlsFromState();
    if (state.year) loadMatches();
    else setStatus('正在加载年度目录…', 'loading');

    client.annualYears(fresh ? {fresh: true} : undefined).then(yearsPayload => {
      if (token !== metadataToken) return;
      state.yearsData = yearsPayload || {default_year: null, years: [], unknown: {match_count: 0}};
      const current = state.year;
      if (!validYearKeys().has(current)) Object.assign(state, readUrlState());
      renderYearControls();
      syncControlsFromState();
      syncUrl(false);
      if (!current || state.year !== current) loadMatches();
    }).catch(error => {
      if (token !== metadataToken) return;
      state.yearsError = client.isPublic ? '加载年度目录失败，请稍后重试。' :
        (error?.message || '加载年度目录失败，请稍后重试。');
      // A directory failure must not replace the requested year's game list.
      if (!state.year) setStatus(state.yearsError, 'error');
      else renderYearHeading();
    });

    client.catalogOptions().then(optionsPayload => {
      if (token !== metadataToken) return;
      state.tournaments = (optionsPayload?.tournaments || []).filter(item => item.category !== 'archive_only');
      state.catalogReady = true;
      const current = state.tournament;
      populateCategoryOptions();
      populateTournamentOptions();
      if (current !== state.tournament) {
        state.page = 1;
        syncUrl(false);
        if (state.year) loadMatches();
      }
    }).catch(() => {}); // The tournament menu is not required to query games.
  }

  function init() {
    if (client.isPublic) $('annualStatusFilter')?.querySelector('[value="pending"]')?.remove();
    bindEvents();
    bootstrap();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
