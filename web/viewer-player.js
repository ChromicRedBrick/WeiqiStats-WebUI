(function () {
  'use strict';
  const M = window.GoViewerModel, E = M.escape;
  const root = document.getElementById('playerProfile');
  if (location.protocol === 'file:') {
    root.innerHTML = '<h1>无法读取页面资料</h1><p>请通过服务器访问。</p>';
    return;
  }

  const index = window.TOURNAMENTS_INDEX ||= [];
  const allData = window.ALL_TOURNAMENTS_DATA ||= {};
  const query = new URLSearchParams(location.search).get('id') || '';
  const dataClient = window.GoStatsDataClient;
  const publicMode = dataClient.isPublic;
  const career = window.GoViewerCareer;
  let recordMode = window.GoViewerPrefs.get().playerRecordMode;
  const defaultGamesScope = () => recordMode === 'formal' ? 'formal' : 'all';

  if (!query) {
    root.innerHTML = '<h1>未找到棋手档案</h1><p>请返回赛事档案选择棋手。</p><a class="btn" href="tournaments.html">返回赛事档案</a>';
    return;
  }

  const isCwaPlayer = player => ['中国围棋协会', '中国棋院'].includes(player?.default_kiin);
  const RATING_LABELS = {rated: '等级分对局', unrated: '非等级分对局', unknown: '等级分未标注'};
  const GAMES_URL_KEYS = {
    q: 'games_q',
    category: 'games_cat',
    stage: 'games_stage',
    strict: 'games_strict',
    color: 'games_color',
    outcome: 'games_outcome',
    match_scope: 'games_match_scope',
    cwa_rating: 'games_cwa_rating',
    sgf_only: 'games_sgf',
    sort: 'games_sort',
    year: 'games_year',
    month: 'games_month',
    date_from: 'games_from',
    date_to: 'games_to',
    compare_players: 'games_compare',
    compare_scope: 'games_scope',
    exclude_tournaments: 'games_exclude',
    exclude_prelim: 'games_exclude_prelim',
    opp_country: 'games_opp',
    page: 'games_page',
    pageSize: 'games_size'
  };
  const VALID_GAMES_SIZES = [25, 50, 100];
  const EMPTY_GAMES_PERIOD = {month: null, date_from: '', date_to: '', compare_players: '', compare_scope: 'all',
    exclude_tournaments: '', exclude_prelim: ''};

  function readGamesUrlState() {
    const p = new URLSearchParams(location.search);
    const rawYear = parseInt(p.get(GAMES_URL_KEYS.year) || '', 10);
    const rawMonth = Number(p.get(GAMES_URL_KEYS.month));
    const rawPage = parseInt(p.get(GAMES_URL_KEYS.page) || '1', 10);
    const rawSize = parseInt(p.get(GAMES_URL_KEYS.pageSize) || '50', 10);
    const rawStage = p.get(GAMES_URL_KEYS.stage) || 'all';
    const rawRating = p.get(GAMES_URL_KEYS.cwa_rating);
    const rawMatchScope = p.get(GAMES_URL_KEYS.match_scope);
    const scope = p.get(GAMES_URL_KEYS.compare_scope);
    return {
      q: (p.get(GAMES_URL_KEYS.q) || '').slice(0, 120),
      category: p.get(GAMES_URL_KEYS.category) || 'all',
      stage: ['all', 'main', 'prelim', 'exhibition', 'unclassified'].includes(rawStage) ? rawStage : 'all',
      strict: ['1', 'true'].includes(String(p.get(GAMES_URL_KEYS.strict) || '').toLowerCase()),
      color: p.get(GAMES_URL_KEYS.color) || 'all',
      outcome: p.get(GAMES_URL_KEYS.outcome) || 'all',
      cwa_rating: Object.hasOwn(RATING_LABELS, rawRating) ? rawRating : 'all',
      match_scope: ['all', 'formal', 'unofficial'].includes(rawMatchScope) ? rawMatchScope : defaultGamesScope(),
      sgf_only: ['1', 'true'].includes(String(p.get(GAMES_URL_KEYS.sgf_only) || '').toLowerCase()),
      sort: p.get(GAMES_URL_KEYS.sort) === 'asc' ? 'asc' : 'desc',
      year: Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 2100 ? rawYear : null,
      month: Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12 ? rawMonth : null,
      date_from: (p.get(GAMES_URL_KEYS.date_from) || '').slice(0, 10),
      date_to: (p.get(GAMES_URL_KEYS.date_to) || '').slice(0, 10),
      compare_players: (p.get(GAMES_URL_KEYS.compare_players) || '').slice(0, 960),
      compare_scope: ['internal', 'external'].includes(scope) ? scope : 'all',
      exclude_tournaments: (p.get(GAMES_URL_KEYS.exclude_tournaments) || '').slice(0, 6000),
      exclude_prelim: p.get(GAMES_URL_KEYS.exclude_prelim) === '1' ? '1' : '',
      opp_country: (p.get(GAMES_URL_KEYS.opp_country) || '').slice(0, 16),
      page: Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1,
      pageSize: VALID_GAMES_SIZES.includes(rawSize) ? rawSize : 50
    };
  }

  const {page: initialGamesPage, pageSize: initialGamesPageSize, ...gamesFilterState} = readGamesUrlState();
  let gamesPageSize = initialGamesPageSize;
  let gamesPage = initialGamesPage;
  let gamesToken = 0;
  let gamesController = null;
  let gamesStarted = false;
  let lastGamesSlice = [];
  let careerDomesticStrict = false;
  let careerWomenStrict = true;

  function careerCategoryIsPersonalOnly(category) {
    return (category === 'domestic' && careerDomesticStrict)
      || (category === 'women_world' && careerWomenStrict);
  }

  function careerPersonalOnlyLabels() {
    return [
      ...(careerDomesticStrict ? ['国内比赛仅个人赛'] : []),
      ...(careerWomenStrict && career.canShowWomen(activePlayer) ? ['女子世赛仅个人赛'] : []),
    ];
  }
  let selectedAnalyticsYear = null;
  const yearDetailCache = new Map();
  let yearDetailToken = 0;
  let refreshYearDetailView = null;

  function writeGamesUrl(mode) {
    let url;
    try { url = new URL(location.href); } catch (_) { return; }
    const setOrDel = (k, v) => {
      if (v === null || v === undefined || v === '' || v === false) url.searchParams.delete(k);
      else url.searchParams.set(k, String(v));
    };
    setOrDel(GAMES_URL_KEYS.q, gamesFilterState.q);
    setOrDel(GAMES_URL_KEYS.category, gamesFilterState.category !== 'all' ? gamesFilterState.category : '');
    setOrDel(GAMES_URL_KEYS.stage, gamesFilterState.stage !== 'all' ? gamesFilterState.stage : '');
    setOrDel(GAMES_URL_KEYS.strict, gamesFilterState.category !== 'world' && gamesFilterState.strict ? '1' : '');
    setOrDel(GAMES_URL_KEYS.color, gamesFilterState.color !== 'all' ? gamesFilterState.color : '');
    setOrDel(GAMES_URL_KEYS.outcome, gamesFilterState.outcome !== 'all' ? gamesFilterState.outcome : '');
    setOrDel(GAMES_URL_KEYS.cwa_rating, gamesFilterState.cwa_rating !== 'all' ? gamesFilterState.cwa_rating : '');
    setOrDel(GAMES_URL_KEYS.match_scope, gamesFilterState.match_scope !== defaultGamesScope() ? gamesFilterState.match_scope : '');
    setOrDel(GAMES_URL_KEYS.sgf_only, gamesFilterState.sgf_only ? '1' : '');
    setOrDel(GAMES_URL_KEYS.sort, gamesFilterState.sort !== 'desc' ? gamesFilterState.sort : '');
    setOrDel(GAMES_URL_KEYS.year, gamesFilterState.year);
    for (const [key, fallback] of Object.entries(EMPTY_GAMES_PERIOD)) {
      setOrDel(GAMES_URL_KEYS[key], gamesFilterState[key] !== fallback ? gamesFilterState[key] : '');
    }
    setOrDel(GAMES_URL_KEYS.opp_country, gamesFilterState.opp_country);
    setOrDel(GAMES_URL_KEYS.page, gamesPage > 1 ? gamesPage : '');
    setOrDel(GAMES_URL_KEYS.pageSize, gamesPageSize !== 50 ? gamesPageSize : '');
    try {
      if (mode === 'push') history.pushState({playerGames: true}, '', url.href);
      else history.replaceState({playerGames: true}, '', url.href);
    } catch (_) {}
  }

  // 立即渲染带定高占位的骨架，避免首屏等待与大幅布局偏移（CLS）。
  root.innerHTML = `
    <span id="overview" class="player-ratings-anchor" aria-hidden="true"></span>
    <section id="playerOverviewSection" class="player-page-identity player-hero">
      <div class="player-hero-main">
        <div id="playerIdentityHead" class="player-identity-head" aria-busy="true">
          <div class="skeleton-title"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
        </div>
        <div class="player-page-stats" id="playerCareerStats">
          <div data-kpi="titles"><strong>—</strong><span>世界冠军</span></div>
          <div data-kpi="runners"><strong>—</strong><span>世界亚军</span></div>
          <div data-kpi="record"><strong>—</strong><span>生涯战绩</span></div>
          <div data-kpi="this-year"><strong>—</strong><span>本年度战绩</span></div>
          <div data-kpi="rating"><strong>—</strong><span>当前等级分</span></div>
        </div>
      </div>
      <div class="player-hero-aside">
        <a class="player-hero-sparkline" id="playerHeroSparkline" hidden aria-label="查看等级分走势"></a>
        <div class="player-recent-form" id="playerRecentForm" aria-busy="true">
          <span class="recent-form-label">近 10 局</span>
          <span class="skeleton-dots" aria-hidden="true"></span>
        </div>
      </div>
    </section>
    <div id="playerCwaGames" hidden></div>
    <section id="career" class="player-career-section player-career-auto" aria-labelledby="careerTitle">
      <div id="playerCareerTitles"></div>
      <div id="playerCareerAnalytics" class="player-career-analytics" hidden></div>
      <span id="career-matrix" class="player-ratings-anchor" aria-hidden="true"></span>
      <details class="career-matrix-details" id="careerMatrixDetails">
        <summary class="career-matrix-summary">
          <span class="career-matrix-summary-title" id="careerTitle">历年战绩矩阵</span>
          <span class="career-matrix-summary-meta" id="careerMatrixSummaryMeta">世界大赛 · 国际 · 国内赛事成绩表</span>
        </summary>
        <div class="career-matrix-body">
          <p id="careerLoadStatus" role="status" hidden></p>
          <div id="playerCareerSection" hidden>
            <div class="player-career-heading">
              <div class="player-career-actions">
                <label>赛事范围 <select id="careerCategory"><option value="all">全部国际赛事</option><option value="world" selected>世界大赛</option><option value="women_world">女子世界大赛</option><option value="international">其他国际比赛</option><option value="domestic">国内赛事</option></select></label>
                <label>年份顺序 <select id="careerYearOrder"><option value="asc">旧→新</option><option value="desc">新→旧</option></select></label>
                <button type="button" class="btn career-export-btn" id="btnExportCareer">导出图片</button>
              </div>
            </div>
            <div id="careerMatrix" class="career-matrix-wrap"></div>
            <div class="career-legend" aria-label="战绩图例">
              <span class="career-champion">冠军</span>
              <span class="career-runner">亚军</span>
              <span class="career-third">季军</span>
              <span class="career-fourth">殿军／4强</span>
              <span class="career-ongoing" title="当届尚未产生最终名次">进行中</span>
              <span title="本赛阶段未能取得胜局即止步"><em>斜体 = 未胜一局</em></span>
              <span title="团体赛格子显示个人胜负（胜:负）">胜:负 = 团体赛</span>
              <span class="career-relay-finisher" title="赢下擂台赛夺冠一局">终结</span>
              <span class="career-nongshim-streak">农心杯单届 ≥5 连胜</span>
              <span title="“—”表示当届暂无对应届次，“?”表示暂无参赛记录，“预选”表示仅见预选赛">? / — / 预选</span>
            </div>
          </div>
        </div>
      </details>
    </section>
    <span id="games" class="player-ratings-anchor" aria-hidden="true"></span>
    <section class="player-career-section player-games-section" id="playerGamesSection" aria-labelledby="playerGamesTitle">
      <div class="player-career-heading">
        <div><h2 id="playerGamesTitle">历史对局</h2></div>
        <p class="player-games-summary" id="playerGamesSummary" role="status" aria-busy="true"></p>
      </div>
      <div class="player-games-toolbar" id="playerGamesToolbar">
        <div class="player-games-toolbar-row">
          <label class="player-games-search"><span class="sr-only">搜索对局</span><input type="search" id="gamesQueryInput" placeholder="搜索对局" autocomplete="off" spellcheck="false" value="${E(gamesFilterState.q)}"></label>
          <div class="player-games-chips" role="group" aria-label="快捷筛选">
            <button type="button" class="player-chip" data-games-chip="all">全部</button>
            <button type="button" class="player-chip" data-games-chip="win">胜</button>
            <button type="button" class="player-chip" data-games-chip="loss">负</button>
            <button type="button" class="player-chip" data-games-chip="sgf">有棋谱</button>
            <button type="button" class="player-chip" data-games-chip="world">世界大赛</button>
          </div>
          <details class="player-games-more" id="gamesMoreFilters">
            <summary>更多筛选</summary>
            <div class="player-games-more-body">
              <label><span>类别</span><select id="gamesCategoryFilter"><option value="all">全部类别</option><option value="world">世界大赛</option><option value="women_world">女子世界大赛</option><option value="international">其他国际比赛</option><option value="domestic">国内比赛</option></select></label>
              <label><span>赛段</span><select id="gamesStageFilter"><option value="all">全部赛段</option><option value="main">本赛</option><option value="prelim">预选</option><option value="exhibition">热身／表演</option><option value="unclassified">待归类赛段</option></select></label>
              <label><span>年份</span><input type="number" id="gamesYearFilter" min="1900" max="2100" inputmode="numeric" placeholder="如 2024"></label>
              <label><span>对手地区</span><select id="gamesOppCountryFilter"><option value="">全部地区</option><option value="CHN">中国</option><option value="KOR">韩国</option><option value="JPN">日本</option><option value="TPE">中国台湾</option><option value="USA">美国</option><option value="EUR">欧洲</option><option value="AI">AI</option></select></label>
              <label><span>棋色</span><select id="gamesColorFilter"><option value="all">全部</option><option value="black">黑棋</option><option value="white">白棋</option><option value="unknown">未知</option></select></label>
              <label><span>赛果</span><select id="gamesResultFilter"><option value="all">全部</option><option value="win">胜</option><option value="loss">负</option><option value="no_result">无胜负</option><option value="draw">和棋</option><option value="forfeit">弃权／不战</option><option value="review">统计待核</option><option value="scheduled">未开赛</option>${publicMode ? '' : '<option value="pending">赛果待补</option>'}</select></label>
              <label id="gamesCwaLabel" hidden><span>中国等级分</span><select id="gamesCwaFilter"><option value="all">全部</option><option value="rated">等级分对局</option><option value="unrated">非等级分对局</option><option value="unknown">未标注</option></select></label>
              <label><span>对局性质</span><select id="gamesScopeFilter"><option value="all">全部</option><option value="formal">仅正式对局</option><option value="unofficial">仅非正式对局</option></select></label>
              <label class="player-games-check" title="筛除团体赛"><input type="checkbox" id="gamesStrictOnly"><span>仅个人赛</span></label>
              <label class="player-games-check"><input type="checkbox" id="gamesSgfOnly"><span>仅看有棋谱</span></label>
              <label><span>排序</span><select id="gamesSortOrder"><option value="desc">最新优先</option><option value="asc">最早优先</option></select></label>
              <label><span>每页</span><select id="gamesPageSize"><option value="25">25 局</option><option value="50">50 局</option><option value="100">100 局</option></select></label>
            </div>
          </details>
          <button type="button" class="btn btn-small" id="gamesResetFilters" hidden>重置</button>
          ${publicMode ? '' : '<button type="button" class="btn btn-small" id="btnExportGamesCsv" title="导出当前页筛选结果为 CSV" disabled>导出本页 CSV</button>'}
        </div>
        <div class="player-games-active-pills" id="gamesActivePills" hidden></div>
      </div>
      <div id="playerGamesBody" aria-busy="true">
        <div class="player-games-skeleton" aria-hidden="true"></div>
      </div>
    </section>
    <span id="h2h" class="player-ratings-anchor" aria-hidden="true"></span>
    <section id="playerH2hSection" class="player-career-section player-h2h-section" aria-labelledby="h2hTitle">
      <div class="player-career-heading">
        <div><h2 id="h2hTitle">对手交锋</h2></div>
        <div class="player-h2h-head-actions">
          <div class="player-h2h-sorts" role="group" aria-label="对手排序">
            <button type="button" class="player-chip" data-h2h-sort="decided" aria-pressed="true">交手最多</button>
            <button type="button" class="player-chip" data-h2h-sort="winrate" aria-pressed="false">高胜率</button>
            <button type="button" class="player-chip" data-h2h-sort="nemesis" aria-pressed="false">克星</button>
            <button type="button" class="player-chip" data-h2h-sort="recent" aria-pressed="false">最近</button>
          </div>
          <label class="player-h2h-min-wrap" id="h2hMinGamesWrap" hidden><span>最少</span>
            <select id="h2hMinGames" aria-label="胜率排序最少交手局数">
              <option value="1">不限</option>
              <option value="3">≥3局</option>
              <option value="5" selected>≥5局</option>
              <option value="10">≥10局</option>
            </select>
          </label>
          <label class="player-h2h-min-wrap"><input type="checkbox" id="h2hIncludeUnofficial" checked>包含非正式对局</label>
          <a class="btn" id="h2hPickOpponent" href="player-opponents.html?id=${encodeURIComponent(query)}">查看全部交锋</a>
        </div>
      </div>
      <label class="player-h2h-search"><span class="sr-only">搜索对手</span>
        <input type="search" id="h2hOpponentSearch" placeholder="搜索对手" autocomplete="off" spellcheck="false"
               role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="h2hOpponentResults">
      </label>
      <div id="h2hOpponentResults" class="player-h2h-results" role="listbox" aria-label="对手搜索候选" hidden></div>
      <ul class="player-h2h-opponents" id="h2hOpponentList" aria-busy="true">
        <li class="player-h2h-skeleton" aria-hidden="true"></li>
        <li class="player-h2h-skeleton" aria-hidden="true"></li>
        <li class="player-h2h-skeleton" aria-hidden="true"></li>
      </ul>
    </section>`;

  let activePlayer = {id: query, name_zh: ''};
  let latestRatingSummary = null;
  let latestSummaryData = null;
  let aborted = false;

  // 悬停对手链接 150ms 预取对方档案与摘要，提升跳转速度。
  const prefetchedIds = new Set();
  let prefetchTimer = 0;
  root.addEventListener('pointerenter', event => {
    const link = event.target instanceof Element ? event.target.closest('a[href^="player.html?id="]') : null;
    if (!link) return;
    clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(() => {
      try {
        const u = new URL(link.getAttribute('href'), location.href);
        const targetId = u.searchParams.get('id');
        if (targetId && targetId !== activePlayer.id && !prefetchedIds.has(targetId)) {
          prefetchedIds.add(targetId);
          dataClient.prefetchPlayer?.(targetId);
        }
      } catch (_) {}
    }, 150);
  }, true);
  root.addEventListener('pointerleave', event => {
    if (event.target instanceof Element && event.target.closest('a[href^="player.html?id="]')) {
      clearTimeout(prefetchTimer);
    }
  }, true);

  let pastHero = false;
  function syncNavIdentity(scrolledPastHero = pastHero) {
    pastHero = scrolledPastHero;
    const label = document.getElementById('playerNavIdentity');
    if (!label) return;
    if (!scrolledPastHero || !activePlayer.name_zh) {
      label.textContent = '棋手资料';
      return;
    }
    const flag = activePlayer.nationality || activePlayer.profile_type === 'pair' ? window.GoViewerFlags.html(activePlayer) : '';
    const ratingBit = latestRatingSummary && Number.isFinite(Number(latestRatingSummary.rating))
      ? ` <small class="player-nav-rating" title="${E(latestRatingSummary.system || '等级分')}">${E(navRatingText(latestRatingSummary))}</small>`
      : '';
    label.innerHTML = `${flag}<span>${E(activePlayer.name_zh)}</span>${ratingBit}`;
  }

  function navRatingText({rating, system}) {
    if (!window.GoViewerUI.mobile.matches) return rating.toFixed(1);
    const label = /韩国/.test(system) ? '韩' : /中国/.test(system) ? '中' : /日本/.test(system) ? '日' : '等级分';
    return `${label} ${Number(rating.toFixed(1))}`;
  }

  function renderHeroSparkline(payload) {
    const el = document.getElementById('playerHeroSparkline');
    if (!el) return;
    if (!payload || payload.status !== 'ok') {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    const pts = (payload.series || []).filter(item => item.has_rating && Number.isFinite(Number(item.rating)));
    const system = payload.selected_system?.id;
    if (!system || !pts.length) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    const params = new URLSearchParams({tab: 'trend', system, players: query});
    const label = payload.player?.name_zh;
    if (label) params.set('label', label);
    el.href = 'ratings.html?' + params;
    const sampled = pts.length > 60
      ? pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % Math.ceil(pts.length / 60) === 0)
      : pts;
    const vals = sampled.map(p => Number(p.rating));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const spanV = Math.max(1, maxV - minV);
    const w = 260, h = 54, padX = 4, padY = 6;
    const coords = sampled.map((p, idx) => {
      const x = padX + (idx / Math.max(1, sampled.length - 1)) * (w - padX * 2);
      const y = padY + (1 - (Number(p.rating) - minV) / spanV) * (h - padY * 2 - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const firstX = coords[0].split(',')[0];
    const lastX = coords[coords.length - 1].split(',')[0];
    const areaPath = `M${firstX},${h - 2} L${coords.join(' L')} L${lastX},${h - 2} Z`;
    const sysName = payload.selected_system?.name || '';
    const lastVal = Number(vals[vals.length - 1]).toFixed(1);
    el.innerHTML = `
      <div class="player-hero-sparkline-head">
        <span>等级分走势${sysName ? `（${E(sysName)}）` : ''}</span>
        <strong>${E(lastVal)}</strong>
      </div>
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="playerHeroSparkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.24"/>
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        <path fill="url(#playerHeroSparkGrad)" d="${areaPath}"/>
        <polyline fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${coords.join(' ')}"/>
      </svg>`;
    el.hidden = false;
  }

  function renderCwaGames(payload) {
    const host = document.getElementById('playerCwaGames');
    if (!host) return;
    const months = payload?.selected_system?.id === 'china'
      ? [...(payload.items || []), ...(payload.cwa_game_only || [])]
        .filter(item => item.cwa_games?.games?.length).sort((a, b) => b.month_key - a.month_key) : [];
    host.hidden = !months.length;
    if (!months.length) {
      host.replaceChildren();
      return;
    }
    const monthLabel = item => Math.floor(item.month_key / 100) + ' 年 ' + (item.month_key % 100) + ' 月';
    host.innerHTML = `<details class="cwa-month" data-expand-entry>
      <summary><strong>中国等级分对局</strong><span></span></summary>
      ${months.length > 1 ? `<label class="cwa-month-picker">计分月份
        <select aria-label="计分月份">${months.map(item =>
          `<option value="${item.month_key}">${monthLabel(item)} · ${item.cwa_games.games.length} 局</option>`
        ).join('')}</select></label>` : ''}
      <div class="cwa-month-body" aria-live="polite"></div>
    </details>`;
    const signed = value => value == null ? '—' : (value > 0 ? '+' : '') + value.toFixed(1);
    const renderMonth = item => {
      const {games, wins, losses, net, monthly_change: monthly} = item.cwa_games;
      const month = monthLabel(item);
      host.querySelector('summary span').textContent = `${month} · ${games.length} 局`;
      const diff = monthly == null || net == null ? 0 : Math.round(monthly * 10) - Math.round(net * 10);
      const source = item.cwa_games.unscored === 'bingoweiqi' ? '纵横网 · 逐局分值待核'
        : item.cwa_games.unscored === 'disputed' ? '纵横网、中国围棋协会 · 争议局分值待核'
        : games.some(g => g.calculated) ? '纵横网、中国围棋协会 · 本站复算'
        : '中国围棋协会';
      const rows = games.map(game => `<tr>
        <td><time datetime="${E(game.date)}">${E(game.date.slice(5))}</time></td>
        <td>${E(game.event)}</td><td>${E(game.opponent)}</td>
        <td class="${game.won ? 'is-won' : 'is-lost'}">${game.won ? '胜' : '负'}</td>
        <td class="${game.won ? 'is-won' : 'is-lost'}">${signed(game.change)}${game.alternative_change != null
          ? ` <small>暂估</small><br><small>另解 ${signed(game.alternative_change)}</small>`
          : game.calculated ? ' <small>复算</small>' : ''}${game.published_change == null ? ''
          : `<br><small>原表 ${signed(game.published_change)}</small>`}</td>
      </tr>`).join('');
      host.querySelector('.cwa-month-body').innerHTML = `
        <div class="cwa-month-stats">
          <span><b>${wins}</b> 胜 <b>${losses}</b> 负</span>
          <span>胜率 <b>${(100 * wins / games.length).toFixed(1)}%</b></span>
          <span>逐局合计 <b>${signed(net)}</b></span>
          <span>月榜变动 <b>${signed(monthly)}</b></span>
          ${diff ? `<span class="cwa-difference">月榜比逐局合计${diff > 0 ? '高' : '低'} ${(Math.abs(diff) / 10).toFixed(1)} 分</span>` : ''}
        </div>
        <table aria-label="${month}中国等级分对局">
          <thead><tr><th scope="col">日期</th><th scope="col">赛事</th>
            <th scope="col">对手</th><th scope="col">胜负</th><th scope="col">分值</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <p>${source}${games.some(g => g.group) ? ' · 部分对手按协会分组显示' : ''}${games.some(g => g.published_change != null)
          ? ' · 标有原表的分值按月榜复算' : ''}</p>`;
    };
    const picker = host.querySelector('select');
    picker?.addEventListener('change', () => renderMonth(months[picker.selectedIndex]));
    renderMonth(months[0]);
  }

  function syncHeroRatings(payload) {
    renderCwaGames(payload);
    const ratingCell = document.querySelector('#playerCareerStats [data-kpi="rating"]');
    if (!payload || payload.status !== 'ok') {
      latestRatingSummary = null;
      syncNavIdentity();
      if (ratingCell) ratingCell.innerHTML = '<strong>—</strong><span>当前等级分</span>';
      renderHeroSparkline(null);
      return;
    }
    const latest = payload.all_time_summary?.latest_valid;
    const ratingVal = latest && Number.isFinite(Number(latest.rating ?? latest.public_rating))
      ? Number(latest.rating ?? latest.public_rating) : null;
    const rankVal = latest && Number.isFinite(Number(latest.rank)) && Number(latest.rank) > 0
      ? Number(latest.rank) : null;
    const sysName = payload.selected_system?.name || '';
    latestRatingSummary = ratingVal !== null ? {rating: ratingVal, rank: rankVal, system: sysName} : null;
    syncNavIdentity();
    if (ratingCell) {
      const mainText = ratingVal !== null ? ratingVal.toFixed(1) : '—';
      const subText = [sysName, rankVal !== null ? `第 ${rankVal} 名` : ''].filter(Boolean).join(' · ') || '当前等级分';
      ratingCell.innerHTML = `<strong>${E(mainText)}</strong><span>${E(subText)}</span>`;
    }
    renderHeroSparkline(payload);
  }

  let recentFormWindow = 10;
  let cachedRecentList = [];
  let cachedRecentStreak = null;

  function renderRecentFormFromSummary(recentList, streak) {
    cachedRecentList = Array.isArray(recentList) ? recentList : [];
    cachedRecentStreak = streak || null;
    const formEl = document.getElementById('playerRecentForm');
    if (!formEl) return;
    formEl.removeAttribute('aria-busy');
    if (!cachedRecentList.length) {
      formEl.hidden = true;
      return;
    }
    const totalAvail = cachedRecentList.length;
    if (recentFormWindow > totalAvail && totalAvail <= 10) recentFormWindow = 10;
    const shown = cachedRecentList.slice(-Math.min(recentFormWindow, totalAvail));
    const winN = shown.filter(r => r.outcome === 'win').length;
    const lossN = shown.length - winN;
    const winPct = shown.length ? Math.round((winN / shown.length) * 100) : 0;
    const isCompact = shown.length > 10;

    const dots = shown.map(r => {
      const isWin = r.outcome === 'win';
      const dateStr = M.dateKey(r.date) || r.date || '日期未知';
      const tip = `${dateStr} · ${r.tournament || ''} · 对 ${r.opponent_name || '—'}（${r.outcome_label || (isWin ? '胜' : '负')}）`;
      if (!r.id || !r.editionId) {
        return `<span class="recent-form-dot recent-form-dot--${isWin ? 'win' : 'loss'}" title="${E(tip)}">${isWin ? '胜' : '负'}</span>`;
      }
      const href = r.hasSgf
        ? `tournaments.html?ed=${encodeURIComponent(r.editionId)}&amp;match=${encodeURIComponent(r.id)}&amp;tab=sgf`
        : `tournaments.html?ed=${encodeURIComponent(r.editionId)}&amp;match=${encodeURIComponent(r.id)}`;
      const sgfAttr = r.hasSgf ? ' data-sgf-link="1"' : '';
      const action = r.hasSgf ? '查看棋谱' : '查看对局';
      return `<a href="${href}"${sgfAttr} class="recent-form-dot recent-form-dot--${isWin ? 'win' : 'loss'}" title="${E(action + ' · ' + tip)}" aria-label="${E(action + ' · ' + tip)}">${isWin ? '胜' : '负'}</a>`;
    }).join('');

    const switchBtns = [10, 20, 30].map(n => {
      const disabled = n > 10 && totalAvail <= (n - 10);
      const active = recentFormWindow === n;
      return `<button type="button" class="recent-form-win-btn${active ? ' is-active' : ''}" data-recent-window="${n}" aria-pressed="${active ? 'true' : 'false'}"${disabled ? ' disabled' : ''}>${n}</button>`;
    }).join('');
    const showSwitch = totalAvail > 10;
    const streakHtml = cachedRecentStreak && cachedRecentStreak.count >= 2
      ? `<span class="recent-form-streak recent-form-streak--${cachedRecentStreak.type === 'win' ? 'win' : 'loss'}">${cachedRecentStreak.count} 连${cachedRecentStreak.type === 'win' ? '胜' : '负'}</span>`
      : '';
    formEl.innerHTML = `
      <div class="recent-form-head">
        <span class="recent-form-label">近 ${shown.length} 局</span>
        ${showSwitch ? `<span class="recent-form-switch" role="group" aria-label="切换近况局数">${switchBtns}</span>` : ''}
        <span class="recent-form-summary">${winN}胜 ${lossN}负 · ${winPct}%</span>
        ${streakHtml}
      </div>
      <span class="recent-form-dots${isCompact ? ' is-compact' : ''}">${dots}</span>`;
    formEl.querySelectorAll('[data-recent-window]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.recentWindow);
        if (!Number.isFinite(next) || next === recentFormWindow) return;
        recentFormWindow = next;
        renderRecentFormFromSummary(cachedRecentList, cachedRecentStreak);
      });
    });
    formEl.hidden = false;
  }

  function formatRatePct(rate) {
    return rate != null ? `${(rate * 100).toFixed(1)}%` : '—';
  }

  function hasRichYearDetail(item) {
    return Boolean(
      item && item.by_color && Array.isArray(item.by_month)
      && Array.isArray(item.top_tournaments) && typeof item.max_loss_streak === 'number'
    );
  }

  function computeYearDetailFromGames(rows) {
    const mkBucket = extra => ({wins: 0, losses: 0, no_result: 0, draws: 0, total: 0, win_rate: null, ...extra});
    const addOutcome = (b, k) => {
      b.total += 1;
      if (k === 'win') b.wins += 1;
      else if (k === 'loss') b.losses += 1;
      else if (k === 'draw') b.draws += 1;
      else b.no_result += 1;
    };
    const finalize = b => {
      const decided = b.wins + b.losses;
      b.win_rate = decided ? Math.round((b.wins / decided) * 10000) / 10000 : null;
      return b;
    };

    const colors = {black: mkBucket(), white: mkBucket(), unknown: mkBucket()};
    const catKeys = ['world', 'world_all', 'women_world', 'international', 'domestic'];
    const cats = Object.fromEntries(catKeys.map(k => [k, mkBucket()]));
    const catsStrict = Object.fromEntries(catKeys.map(k => [k, mkBucket()]));
    const countries = new Map();
    const associationCountries = new Map();
    const months = new Map();
    const tournaments = new Map();
    let curWinStreak = 0;
    let maxWinStreak = 0;
    let curLossStreak = 0;
    let maxLossStreak = 0;

    for (const r of rows || []) {
      const k = r?.outcome?.key;
      if (!['win', 'loss', 'no_result', 'draw'].includes(k)) continue;

      if (k === 'win') {
        curWinStreak += 1;
        curLossStreak = 0;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
      } else if (k === 'loss') {
        curLossStreak += 1;
        curWinStreak = 0;
        if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
      }

      const colKey = r.color === 'black' || r.color === 'white' ? r.color : 'unknown';
      addOutcome(colors[colKey], k);

      const catKey = ['world', 'women_world', 'international', 'domestic'].includes(r.category)
        ? r.category : 'international';
      const strictOk = typeof M.isStrictEvent === 'function'
        ? M.isStrictEvent({
          category: catKey,
          tournament_id: r.tournamentId || '',
          competition_type: r.isTeam ? 'team' : ''
        })
        : true;
      const addCat = (bucketMap, cKey, stage) => {
        if (cKey === 'world') {
          addOutcome(bucketMap.world_all, k);
          if (stage === 'main') addOutcome(bucketMap.world, k);
        } else {
          addOutcome(bucketMap[cKey], k);
        }
      };
      addCat(cats, catKey, r.stage);
      if (strictOk) addCat(catsStrict, catKey, r.stage);

      const natRaw = r.opponent?.nationality;
      const nat = natRaw && window.GoViewerFlags?.normalize ? window.GoViewerFlags.normalize(natRaw) : '';
      const region = r.opponentAssociationCountry || nat;
      for (const [buckets, code] of [[countries, nat], [associationCountries, region]]) {
        if (code && code !== 'UNK') {
          if (!buckets.has(code)) buckets.set(code, mkBucket({code}));
          addOutcome(buckets.get(code), k);
        }
      }

      const mMatch = /^(\d{4})-(\d{1,2})/.exec(String(r.date || '').trim());
      if (mMatch) {
        const mNum = Number(mMatch[2]);
        if (mNum >= 1 && mNum <= 12) {
          if (!months.has(mNum)) months.set(mNum, mkBucket({month: mNum}));
          addOutcome(months.get(mNum), k);
        }
      }

      const tName = String(r.tournament || '').trim();
      const tId = String(r.tournamentId || tName).trim();
      const isCompilation = typeof M.isCompilationTournament === 'function'
        ? M.isCompilationTournament(r)
        : Boolean(r.isCompilation || /汇编/.test(tName) || tId === 'cwql_related');
      if (tName && !isCompilation) {
        const tStage = ['prelim', 'main', 'exhibition'].includes(r.stage) ? r.stage : 'unclassified';
        const tKey = `${tId}::${tStage}`;
        if (!tournaments.has(tKey)) {
          tournaments.set(tKey, mkBucket({id: r.tournamentId || '', name: tName, category: catKey, stage: tStage}));
        }
        addOutcome(tournaments.get(tKey), k);
      }
    }

    const pickNonEmpty = obj => Object.fromEntries(
      Object.entries(obj).filter(([, b]) => b.total > 0).map(([k, b]) => [k, finalize(b)])
    );

    const countryBreakdown = buckets => [...buckets.values()].map(finalize)
      .sort((a, b) => (b.total - a.total) || (b.wins - a.wins) || a.code.localeCompare(b.code))
      .slice(0, 5);

    return {
      by_color: pickNonEmpty(colors),
      by_category: pickNonEmpty(cats),
      by_category_strict: pickNonEmpty(catsStrict),
      by_opponent_country: countryBreakdown(countries),
      by_opponent_association_country: countryBreakdown(associationCountries),
      by_month: [...months.values()].map(finalize).sort((a, b) => a.month - b.month),
      top_tournaments: [...tournaments.values()].map(finalize)
        .sort((a, b) => (b.total - a.total) || (b.wins - a.wins) || a.name.localeCompare(b.name, 'zh-CN')
          || ((a.stage === 'prelim' ? 1 : 0) - (b.stage === 'prelim' ? 1 : 0)))
        .slice(0, 6),
      max_win_streak: maxWinStreak,
      max_loss_streak: maxLossStreak
    };
  }

  async function loadYearDetailFallback(year, scope) {
    const token = ++yearDetailToken;
    const pid = activePlayer.id || query;
    const allRows = [];
    try {
      for (let page = 1; page <= 5; page += 1) {
        const payload = await dataClient.playerGames(pid, {year, match_scope: scope, page, page_size: 100, sort: 'asc'});
        if (aborted || token !== yearDetailToken) return;
        allRows.push(...(payload?.items || []).filter(M.countsForRecord));
        if (!payload?.page?.has_more) break;
      }
      yearDetailCache.set(`${scope}:${year}`, computeYearDetailFromGames(allRows));
      if (!aborted && selectedAnalyticsYear === year && typeof refreshYearDetailView === 'function') {
        refreshYearDetailView();
      }
    } catch (_) {
      if (aborted || token !== yearDetailToken) return;
      yearDetailCache.set(`${scope}:${year}`, {error: true});
      if (selectedAnalyticsYear === year && typeof refreshYearDetailView === 'function') {
        refreshYearDetailView();
      }
    }
  }

  function zeroRecordBucket() {
    return {wins: 0, losses: 0, no_result: 0, draws: 0, total: 0, win_rate: null};
  }

  function recordBucketsDiffer(a, b) {
    if (!a || !b) return false;
    return (a.wins || 0) !== (b.wins || 0)
      || (a.losses || 0) !== (b.losses || 0)
      || (a.total || 0) !== (b.total || 0);
  }

  function buildBreakdownData(source, altSource = null) {
    const colorMap = source.by_color || {};
    const altColorMap = altSource ? (altSource.by_color || {}) : null;
    const pickAlt = (data, candidate) => {
      if (!altSource) return null;
      const alt = candidate || zeroRecordBucket();
      return recordBucketsDiffer(data, alt) ? alt : null;
    };
    const colorRows = [
      ['black', '执黑'],
      ['white', '执白']
    ].map(([key, label]) => {
      const data = colorMap[key];
      return {key, label, data, alt: data ? pickAlt(data, altColorMap?.[key]) : null};
    }).filter(r => r.data && r.data.total > 0);
    const unknownColor = colorMap.unknown && colorMap.unknown.total > 0 ? colorMap.unknown : null;
    const blackRate = colorMap.black?.win_rate;
    const whiteRate = colorMap.white?.win_rate;
    const colorDiffPp = (blackRate != null && whiteRate != null) ? (whiteRate - blackRate) * 100 : null;

    const resolveCats = src => {
      if (!src) return {};
      const strictCats = src.by_category_strict || {};
      return {
        ...src.by_category,
        domestic: careerDomesticStrict ? (strictCats.domestic ?? src.by_category?.domestic) : src.by_category?.domestic,
        women_world: careerWomenStrict ? (strictCats.women_world ?? src.by_category?.women_world) : src.by_category?.women_world,
        world: strictCats.world,
        world_all: strictCats.world_all,
        international: src.by_category?.international ?? strictCats.international,
      };
    };
    const catSource = resolveCats(source);
    const altCatSource = altSource ? resolveCats(altSource) : null;
    const worldMainTotal = catSource.world?.total || 0;
    const worldAllTotal = catSource.world_all?.total || 0;
    const catDefs = [
      ['world', '世界大赛', 'world', 'main'],
      ...(worldAllTotal > worldMainTotal ? [['world_all', '世界大赛（含预选）', 'world', 'all']] : []),
      ['women_world', '女子世界大赛', 'women_world', 'all'],
      ['international', '其他国际比赛', 'international', 'all'],
      ['domestic', '国内比赛', 'domestic', 'all']
    ];
    const catRows = catDefs.map(([key, label, filterCat, filterStage]) => {
      const data = catSource[key];
      return {key, label, filterCat, filterStage, data, alt: data ? pickAlt(data, altCatSource?.[key]) : null};
    }).filter(r => r.data && r.data.total > 0 && (r.key !== 'women_world' || career.canShowWomen(activePlayer)));

    const byRegion = window.GoViewerFlags.opponentRegions(
      source.by_opponent_country, source.by_opponent_association_country);
    const altByRegion = altSource
      ? new Map((window.GoViewerFlags.opponentRegions(
          altSource.by_opponent_country, altSource.by_opponent_association_country) || []).map(c => [c.code, c]))
      : null;
    const allCountries = (byRegion || []).map(c => ({
      key: c.code,
      label: window.GoViewerFlags.info(c.code).name,
      flag: window.GoViewerFlags.html(c.code),
      data: c,
      alt: pickAlt(c, altByRegion?.get(c.code))
    }));
    const majorCountries = allCountries.filter(c => (c.data.total || 0) >= 5);
    const minorCountries = allCountries.filter(c => (c.data.total || 0) < 5);
    const countryRows = (majorCountries.length ? majorCountries : allCountries).slice(0, 6);
    const smallCountryRows = majorCountries.length ? minorCountries : [];

    return {colorRows, unknownColor, colorDiffPp, catRows, countryRows, smallCountryRows};
  }

  function breakdownListHtml(items, filterType, filterYear = null, altLabel = '') {
    if (!items.length) return '<p class="career-breakdown-empty">当前口径下暂无对局记录。</p>';
    return `<ul>${items.map(it => {
      const d = it.data;
      const pct = d.win_rate != null ? Math.round(d.win_rate * 100) : 0;
      const rateLabel = d.win_rate != null ? formatRatePct(d.win_rate) : '—';
      const stageAttr = it.filterStage ? ` data-filter-stage="${E(it.filterStage)}"` : '';
      const yearAttr = filterYear ? ` data-filter-year="${E(filterYear)}"` : '';
      const valAttr = it.filterCat || it.key;
      const numsHtml = it.alt && altLabel
        ? `<span class="career-breakdown-nums-wrap"><span class="career-breakdown-nums">${d.wins}胜 ${d.losses}负 · ${rateLabel}</span><span class="career-breakdown-alt">${E(altLabel)} ${it.alt.wins}胜 ${it.alt.losses}负 · ${formatRatePct(it.alt.win_rate)}</span></span>`
        : `<span class="career-breakdown-nums">${d.wins}胜 ${d.losses}负 · ${rateLabel}</span>`;
      return `<li>
        <button type="button" class="career-breakdown-row" data-filter-type="${E(filterType)}" data-filter-value="${E(valAttr)}"${stageAttr}${yearAttr}>
          <span class="career-breakdown-name">${it.flag || ''}${E(it.label)}</span>
          ${numsHtml}
          <span class="career-winbar" aria-hidden="true"><span style="width:${pct}%"></span></span>
        </button>
      </li>`;
    }).join('')}</ul>`;
  }

  let analyticsYearRange = 'all';
  let analyticsCustomYears = null;
  let analyticsCustomOpen = false;
  let analyticsMatchScope = defaultGamesScope();
  let openIntervalKey = '';
  let intervalController = null;
  const intervalCache = new Map();

  async function collectIntervalGames(playerId, period, signal) {
    const opts = {signal};
    const load = page => dataClient.playerGames(playerId, {...period, sort: 'asc', page_size: 100, page}, opts);
    const first = await load(1);
    if (!Array.isArray(first?.items) || !Number.isInteger(first?.page?.pages)) {
      throw new Error('区间对局未返回有效分页');
    }
    const count = first.page.pages;
    const rows = [...first.items];
    for (let page = 2; page <= count; page += 4) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const pages = Array.from({length: Math.min(4, count - page + 1)}, (_, i) => load(page + i));
      for (const result of await Promise.all(pages)) {
        if (!Array.isArray(result?.items) || result.page?.pages !== count) {
          throw new Error('区间对局分页不一致');
        }
        rows.push(...result.items);
      }
    }
    if (rows.length !== first.page.total || new Set(rows.map(row => row.id)).size !== rows.length) {
      throw new Error('区间对局数量校验失败');
    }
    return rows.filter(M.countsForRecord);
  }

  function attachIntervalStats(container, years, {compare = false, isFormalMode = false, exportOnly = false} = {}) {
    const panel = container.querySelector('#careerIntervalStats');
    const toggle = container.querySelector('#careerIntervalToggle');
    const body = panel?.querySelector('.career-interval-body');
    if (!panel || !toggle || !body) return;
    const pid = activePlayer.id || query;
    const from = years[0].year, to = years.at(-1).year;
    const span = from === to ? `${from}年` : `${from}—${to}年`;
    const altLabel = isFormalMode ? '全部' : '正式';
    const key = `${pid}:${from}:${to}`;
    const period = {date_from: `${from}-01-01`, date_to: `${to}-12-31`, ...(isFormalMode ? {match_scope: 'formal'} : {})};
    const setOpen = open => {
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    };
    const metric = (label, value, css = '', sub = '') => `<div class="career-year-kpi"><span>${E(label)}</span><strong class="${css}">${E(value)}</strong>${sub ? `<small class="career-year-kpi-alt">${E(sub)}</small>` : ''}</div>`;
    const draw = ({all, formal}) => {
      const data = isFormalMode ? formal : all;
      const alternate = compare ? (isFormalMode ? all : formal) : null;
      const [wins, losses, draws, unresolved] = data.totals;
      const total = wins + losses + draws + unresolved;
      const rate = wins + losses ? wins / (wins + losses) : null;
      const stats = data.detail;
      const altTotals = alternate?.totals;
      const altDetail = alternate?.detail;
      const [aWins, aLosses, aDraws, aUnresolved] = altTotals || [0, 0, 0, 0];
      const aTotal = aWins + aLosses + aDraws + aUnresolved;
      const aRate = aWins + aLosses ? aWins / (aWins + aLosses) : null;
      const hasAltDiff = Boolean(altTotals && (aWins !== wins || aLosses !== losses || aTotal !== total));
      const extra = (draws || unresolved) ? `<p class="career-interval-note">${draws ? `和棋 ${draws} 局` : ''}${draws && unresolved ? ' · ' : ''}${unresolved ? `无胜负 ${unresolved} 局` : ''}</p>` : '';
      const datedMismatch = years.reduce((sum, year) => sum + year.total, 0) !== total;
      const discrepancy = datedMismatch ? '<p class="career-interval-note">区间明细按可归入日期范围的对局统计，不含只有届次年份而无对局日期的记录。</p>' : '';
      const breakdown = buildBreakdownData(stats, hasAltDiff ? (altDetail || {}) : null);
      const cols = [
        ['通算胜率', breakdown.colorRows, 'color'],
        ['赛事类别', breakdown.catRows, 'category'],
        ['对手国家／地区', [...breakdown.countryRows, ...breakdown.smallCountryRows], 'opp_country'],
      ].map(([label, items, kind]) => items.length
        ? `<div class="career-year-split-col"><h5 class="career-year-section-title">${label}</h5>${breakdownListHtml(items, kind, null, hasAltDiff ? altLabel : '')}</div>` : '').join('');
      const events = stats.top_tournaments.map(event => {
        const name = event.stage === 'prelim' && !/[（(]预选[）)]$/.test(event.name) ? `${event.name}（预选）` : event.name;
        return `<div class="career-breakdown-row"><span class="career-breakdown-name" title="${E(name)}">${E(name)}</span>
          <span class="career-breakdown-nums">${event.wins}胜 ${event.losses}负 · ${formatRatePct(event.win_rate)}</span>
          <span class="career-winbar" aria-hidden="true"><span style="width:${(event.win_rate ?? 0) * 100}%"></span></span></div>`;
      }).join('');
      const months = new Map(stats.by_month.map(item => [item.month, item]));
      const max = Math.max(1, ...stats.by_month.map(item => item.total));
      const monthCols = Array.from({length: 12}, (_, i) => {
        const month = i + 1, item = months.get(month);
        const h = count => count ? Math.max(2, Math.round(44 * count / max)) : 0;
        return `<div class="career-month-col${item ? '' : ' is-empty'}">
          <span class="career-month-nums">${item ? `${item.wins}-${item.losses}` : ''}</span>
          <span class="career-month-track">${item?.losses ? `<span class="career-month-loss" style="height:${h(item.losses)}px"></span>` : ''}${item?.wins ? `<span class="career-month-win" style="height:${h(item.wins)}px"></span>` : ''}</span>
          <span class="career-month-label">${month}月</span></div>`;
      }).join('');
      body.innerHTML = `<div class="career-year-kpis">${[
        ['总对局', `${total} 局`, '', hasAltDiff ? `${altLabel} ${aTotal} 局` : ''],
        ['胜负战绩', `${wins}胜 ${losses}负`, '', hasAltDiff ? `${altLabel} ${aWins}胜 ${aLosses}负` : ''],
        ['区间胜率', formatRatePct(rate), 'is-accent', hasAltDiff ? `${altLabel} ${formatRatePct(aRate)}` : ''],
        ['最长连胜', stats.max_win_streak ? `${stats.max_win_streak} 连胜` : '—', '', hasAltDiff && altDetail && altDetail.max_win_streak !== stats.max_win_streak ? `${altLabel} ${altDetail.max_win_streak ? `${altDetail.max_win_streak} 连胜` : '—'}` : ''],
        ['最长连败', stats.max_loss_streak ? `${stats.max_loss_streak} 连败` : '—', 'is-loss', hasAltDiff && altDetail && altDetail.max_loss_streak !== stats.max_loss_streak ? `${altLabel} ${altDetail.max_loss_streak ? `${altDetail.max_loss_streak} 连败` : '—'}` : ''],
      ].map(args => metric(...args)).join('')}</div>${extra}${discrepancy}
      ${months.size || events ? `<div class="career-year-main-grid${months.size && events ? '' : ' is-single'}">
        ${months.size ? `<div class="career-year-months"><h5 class="career-year-section-title">月度分布${from !== to ? '（同月合计）' : ''}</h5><div class="career-year-months-grid">${monthCols}</div></div>` : ''}
        ${events ? `<div class="career-year-events"><h5 class="career-year-section-title">主要赛事</h5><div class="career-year-events-grid">${events}</div></div>` : ''}
      </div>` : ''}
      ${cols ? `<div class="career-year-splits">${cols}</div>` : ''}`;
      panel.querySelector('[data-interval-export]').hidden = false;
    };
    if (exportOnly) {
      const data = key === openIntervalKey && intervalCache.get(key);
      if (data) {
        setOpen(true);
        draw(data);
      }
      return;
    }
    if (openIntervalKey !== key) openIntervalKey = '';
    intervalController?.abort();
    intervalController = null;
    const countTotals = list => {
      const totals = [0, 0, 0, 0];
      for (const row of list) {
        const idx = ['win', 'loss', 'draw', 'no_result'].indexOf(row.outcome?.key);
        if (idx >= 0) totals[idx]++;
      }
      return totals;
    };
    const show = async () => {
      if (intervalCache.has(key)) {
        draw(intervalCache.get(key));
        return;
      }
      const controller = new AbortController();
      intervalController?.abort();
      intervalController = controller;
      panel.querySelector('[data-interval-export]').hidden = true;
      body.innerHTML = '<p class="career-year-detail-loading" role="status">正在计算区间统计…</p>';
      try {
        const rows = await collectIntervalGames(pid, {date_from: `${from}-01-01`, date_to: `${to}-12-31`}, controller.signal);
        if (controller.signal.aborted || openIntervalKey !== key || !panel.isConnected) return;
        const formalRows = rows.filter(r => !r.statistics_scope && r.category !== 'archive_only');
        const aggregate = list => ({totals: countTotals(list), detail: computeYearDetailFromGames(list)});
        const all = aggregate(rows);
        const data = {all, formal: formalRows.length === rows.length ? all : aggregate(formalRows)};
        if (intervalCache.size >= 4) intervalCache.delete(intervalCache.keys().next().value);
        intervalCache.set(key, data);
        draw(data);
      } catch (_) {
        if (!controller.signal.aborted && panel.isConnected && openIntervalKey === key) {
          body.innerHTML = '<p class="career-year-detail-loading" role="status">区间统计加载失败。<button type="button" class="btn btn-small" data-interval-retry>重试</button></p>';
        }
      } finally {
        if (intervalController === controller) intervalController = null;
      }
    };
    const close = () => {
      openIntervalKey = '';
      intervalController?.abort();
      intervalController = null;
      setOpen(false);
      toggle.focus({preventScroll: true});
    };
    toggle.addEventListener('click', () => {
      if (openIntervalKey === key) return close();
      openIntervalKey = key;
      setOpen(true);
      show();
    });
    panel.addEventListener('click', ev => {
      const b = ev.target instanceof Element ? ev.target.closest('button') : null;
      if (!b) return;
      if (b.hasAttribute('data-interval-close')) return close();
      if (b.hasAttribute('data-interval-retry')) return show();
      if (b.hasAttribute('data-interval-games')) return applyExternalGamesFilter(period);
      if (b.hasAttribute('data-interval-export')) {
        return openStatsExport(b, '导出区间统计', (includeCaption, includeChart) => {
          const leadingChart = includeChart ? container.querySelector('.career-annual-chart-wrap') : null;
          return exportCardToPng({
            sourceEl: panel, filename: `${activePlayer.name_zh || pid}_${span}_区间统计`,
            headerTitle: '区间统计', headerSub: span,
            targetWidth: analyticsExportWidth(panel, leadingChart?.querySelector('.career-annual-svg')),
            includeCaption, leadingChart, buttonEl: b, idleLabel: '导出图片',
            prepareClone: copy => copy.querySelector('.career-year-detail-actions')?.remove(),
          });
        }, {allowChart: true});
      }
      const {filterType: kind, filterValue: value, filterStage: stage} = b.dataset;
      if (kind === 'color') applyExternalGamesFilter({...period, color: value});
      if (kind === 'category') applyExternalGamesFilter({...period, category: value, stage: stage || 'all', strict: careerCategoryIsPersonalOnly(value)});
      if (kind === 'opp_country') applyExternalGamesFilter({...period, opp_country: value});
    });
    setOpen(openIntervalKey === key);
    if (openIntervalKey === key) show();
  }

  function visibleAnalyticsYears(allYears) {
    if (analyticsYearRange === '5') return allYears.slice(-5);
    if (analyticsYearRange === '10') return allYears.slice(-10);
    if (analyticsYearRange === 'custom' && analyticsCustomYears) {
      const [start, end] = analyticsCustomYears;
      const years = allYears.filter(item => item.year >= start && item.year <= end);
      if (years.length) return years;
    }
    return allYears;
  }
  let analyticsAdaptiveAxis = false;

  function renderCareerAnalytics(summary, exportScope = null) {
    const live = document.getElementById('playerCareerAnalytics');
    if (!live || !summary) return;
    const container = exportScope ? live.cloneNode(false) : live;
    const hasFormal = Boolean(summary.formal);
    const compare = !exportScope && recordMode === 'compare' && hasFormal;
    const scope = exportScope || analyticsMatchScope;
    const isFormalMode = scope === 'formal';
    const activeSource = isFormalMode && hasFormal ? summary.formal : summary;
    const altSource = compare ? (isFormalMode ? summary : summary.formal) : null;
    const altLabel = isFormalMode ? '全部' : '正式';
    // Keep the same year axis and selections when switching scopes. An empty
    // formal year must not trigger the fallback request for all games.
    const formalYears = new Map((summary.formal?.by_year || []).map(item => [item.year, item]));
    const allYears = (summary.by_year || []).map(item => isFormalMode && hasFormal
      ? formalYears.get(item.year) || {
          year: item.year, ...zeroRecordBucket(), by_color: {}, by_month: [],
          top_tournaments: [], max_win_streak: 0, max_loss_streak: 0,
        }
      : item);
    if (!allYears.length) {
      selectedAnalyticsYear = null;
      container.hidden = true;
      return;
    }
    const years = visibleAnalyticsYears(allYears);
    const yearMap = new Map(years.map(item => [item.year, item]));
    const altYearMap = new Map(((altSource?.by_year) || []).map(item => [item.year, item]));
    if (selectedAnalyticsYear !== null && !yearMap.has(selectedAnalyticsYear)) {
      selectedAnalyticsYear = null;
    }

    const maxTotal = Math.max(1, ...years.map(y => y.wins + y.losses + (y.no_result || 0)));
    const w = Math.max(640, years.length * 54 + 108);
    const h = 284;
    const padL = 48, padR = 60, padT = 32, padB = 54;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const barStep = plotW / years.length;
    const barW = Math.max(10, Math.min(46, barStep * 0.58));
    const isFluid = years.length <= 24;

    const validRates = years.filter(y => y.win_rate != null).map(y => y.win_rate * 100);
    let rateMin = 0;
    let rateMax = 100;
    if (analyticsAdaptiveAxis && validRates.length) {
      rateMin = Math.max(0, Math.floor((Math.min(...validRates) - 8) / 10) * 10);
      rateMax = Math.min(100, Math.ceil((Math.max(...validRates) + 8) / 10) * 10);
      if (rateMax - rateMin < 20) {
        rateMin = Math.max(0, rateMin - 10);
        rateMax = Math.min(100, rateMax + 10);
      }
    }
    const rateMid = Math.round((rateMin + rateMax) / 2);
    const rateSpan = Math.max(1, rateMax - rateMin);
    const rateToY = rateFrac => {
      const pct = Math.max(rateMin, Math.min(rateMax, rateFrac * 100));
      return padT + (1 - (pct - rateMin) / rateSpan) * plotH;
    };

    const gridLines = [0.25, 0.5, 0.75, 1].map(frac => {
      const gy = (padT + plotH * (1 - frac)).toFixed(1);
      return `<line class="career-grid-line" x1="${padL}" y1="${gy}" x2="${w - padR}" y2="${gy}"/>`;
    }).join('');
    const ref50Line = (rateMin < 50 && rateMax > 50)
      ? `<line class="career-rate-ref50" x1="${padL}" y1="${rateToY(0.5).toFixed(1)}" x2="${w - padR}" y2="${rateToY(0.5).toFixed(1)}"/>`
      : '';

    const bars = years.map((item, i) => {
      const cx = padL + (i + 0.5) * barStep;
      const x = cx - barW / 2;
      const winH = (item.wins / maxTotal) * plotH;
      const lossH = (item.losses / maxTotal) * plotH;
      const gap = item.wins > 0 && item.losses > 0 ? 1.2 : 0;
      const drawWinH = item.wins ? Math.max(2, winH - gap / 2) : 0;
      const drawWinY = padT + plotH - drawWinH;
      const drawLossH = item.losses ? Math.max(2, lossH - gap / 2) : 0;
      const drawLossY = drawWinY - gap - drawLossH;
      const ratePct = formatRatePct(item.win_rate);
      const tip = `${item.year}年：${item.wins} 胜 ${item.losses} 负${item.no_result ? ` · 无胜负 ${item.no_result}` : ''}（胜率 ${ratePct}）`;
      const showTick = barStep >= 52 || i === 0 || i === years.length - 1 || item.year % 5 === 0;
      const cap = (top, height) => {
        const r = Math.min(5, height / 2);
        return `M${x} ${top + height}V${top + r}q0 -${r} ${r} -${r}h${barW - 2*r}q${r} 0 ${r} ${r}V${top + height}Z`;
      };
      const isSelected = item.year === selectedAnalyticsYear;
      return `
        <g class="career-year-bar${isSelected ? ' is-selected' : ''}" data-year="${item.year}" tabindex="0" role="button" aria-expanded="${isSelected ? 'true' : 'false'}" aria-label="${E(tip)}">
          <rect class="career-bar-bg" x="${(cx - barStep / 2).toFixed(1)}" y="${padT}" width="${barStep.toFixed(1)}" height="${plotH}" rx="3"/>
          <line class="career-bar-guide" x1="${cx.toFixed(1)}" y1="${padT}" x2="${cx.toFixed(1)}" y2="${padT + plotH}"/>
          <rect class="career-bar-hit" x="${(cx - barStep / 2).toFixed(1)}" y="${padT}" width="${barStep.toFixed(1)}" height="${h - padT}" fill="transparent"/>
          ${item.losses ? `<path class="career-bar-loss" d="${cap(drawLossY, drawLossH)}"/>` : ''}
          ${item.wins ? `<path class="career-bar-win" d="${item.losses ? `M${x} ${drawWinY}h${barW}v${drawWinH}h-${barW}Z` : cap(drawWinY, drawWinH)}"/>` : ''}
          ${showTick ? `<text class="career-bar-xlabel" x="${cx.toFixed(1)}" y="${h - 29}" text-anchor="middle">${item.year}</text>
          <text class="career-bar-rate-label" x="${cx.toFixed(1)}" y="${h - 10}" text-anchor="middle">${ratePct}</text>` : ''}
        </g>`;
    }).join('');

    const rateCoords = years
      .map((item, i) => {
        if (item.win_rate == null) return null;
        const cx = padL + (i + 0.5) * barStep;
        const cy = rateToY(item.win_rate);
        return {year: item.year, x: cx.toFixed(1), y: cy.toFixed(1), lowSample: (item.total || 0) < 5};
      })
      .filter(Boolean);
    const ratePts = rateCoords.map(pt => `${pt.x},${pt.y}`).join(' ');
    const rateDots = rateCoords.map(pt => {
      const isSelected = pt.year === selectedAnalyticsYear;
      const cls = `career-rate-dot${isSelected ? ' is-selected' : ''}${pt.lowSample ? ' is-low-sample' : ''}`;
      return `<circle class="${cls}" data-rate-year="${pt.year}" cx="${pt.x}" cy="${pt.y}" r="${isSelected ? '4.5' : '2.8'}"/>`;
    }).join('');

    const {colorRows, unknownColor, colorDiffPp, catRows, countryRows, smallCountryRows} = buildBreakdownData(activeSource, altSource);

    const breakdownCard = (title, items, filterType, headAction = '', footHtml = '') => {
      if (!items.length && !headAction && !footHtml) return '';
      return `
        <div class="career-breakdown-card">
          <div class="career-breakdown-head"><h3>${E(title)}</h3>${headAction}</div>
          ${breakdownListHtml(items, filterType, null, altSource ? altLabel : '')}
          ${footHtml}
        </div>`;
    };

    const colorFootParts = [];
    if (colorDiffPp != null) {
      const sign = colorDiffPp >= 0 ? '+' : '';
      colorFootParts.push(`<span class="career-color-diff">白−黑 <strong>${sign}${colorDiffPp.toFixed(1)}pp</strong></span>`);
    }
    if (unknownColor) {
      const uRate = unknownColor.win_rate != null ? `${Math.round(unknownColor.win_rate * 100)}%` : '—';
      colorFootParts.push(`<button type="button" class="career-breakdown-foot-btn" data-filter-type="color" data-filter-value="unknown">黑白未知 ${unknownColor.wins}胜${unknownColor.losses}负（${uRate}）</button>`);
    }
    const colorFootHtml = colorFootParts.length
      ? `<div class="career-breakdown-foot">${colorFootParts.join('')}</div>`
      : '';

    const smallCountriesHtml = smallCountryRows.length
      ? `<div class="career-breakdown-foot career-small-sample-wrap"><span class="career-small-sample-label">小样本（&lt;5局）：</span>${smallCountryRows.map(c =>
          `<button type="button" class="career-small-sample-chip" data-filter-type="opp_country" data-filter-value="${E(c.key)}">${c.flag || ''}${E(c.label)} ${c.data.wins}胜${c.data.losses}负</button>`
        ).join('')}</div>`
      : '';

    const personalOnlyToggle = (id, label, checked) => `<label class="player-strict-toggle"><input type="checkbox" id="${id}"${checked ? ' checked' : ''}><span>${label}</span></label>`;
    const strictToggleHtml = `<div class="career-personal-only-controls">
      ${personalOnlyToggle('analyticsStrictToggle', '仅个人赛', careerDomesticStrict)}
      ${career.canShowWomen(activePlayer) ? personalOnlyToggle('analyticsWomenStrictToggle', '女子世赛仅个人赛', careerWomenStrict) : ''}
    </div>`;
    const spanText = years.length > 1
      ? `${years[0].year}—${years[years.length - 1].year} · ${years.length} 年`
      : `${years[0].year}年`;
    const peakGamesYear = years.reduce((best, y) => (!best || y.total > best.total ? y : best), null);
    const ratePool = years.filter(y => y.win_rate != null && y.total >= 5);
    const peakRateYear = (ratePool.length ? ratePool : years.filter(y => y.win_rate != null))
      .reduce((best, y) => (!best || y.win_rate > best.win_rate ? y : best), null);
    const peakParts = [];
    if (peakGamesYear) peakParts.push(`最多对局 ${peakGamesYear.year}年(${peakGamesYear.total}局)`);
    if (peakRateYear) peakParts.push(`最高胜率 ${peakRateYear.year}年(${formatRatePct(peakRateYear.win_rate)})`);
    const emptyFormal = isFormalMode && !years.some(y => y.total > 0);
    const peakSummary = emptyFormal ? ' · 暂无正式对局'
      : peakParts.length ? ` · ${peakParts.join(' · ')}` : '';
    const midTick = maxTotal >= 2 ? Math.round(maxTotal / 2) : null;

    const scopeBtns = compare
      ? `<span class="career-annual-range career-scope-toggle" role="group" aria-label="统计口径">${[
          ['all', '全部'],
          ['formal', '仅正式'],
        ].map(([k, label]) =>
          `<button type="button" class="career-range-btn${analyticsMatchScope === k ? ' is-active' : ''}" data-analytics-scope="${k}" aria-pressed="${analyticsMatchScope === k ? 'true' : 'false'}">${label}</button>`
        ).join('')}</span>`
      : '';

    const rangeBtns = allYears.length > 1
      ? `<span class="career-annual-range" role="group" aria-label="年份范围">${[
          ['all', '全部'],
          ...(allYears.length > 10 ? [['10', '近10年']] : []),
          ...(allYears.length > 5 ? [['5', '近5年']] : []),
        ].map(([k, label]) =>
          `<button type="button" class="career-range-btn${analyticsYearRange === k ? ' is-active' : ''}" data-annual-range="${k}" aria-pressed="${analyticsYearRange === k ? 'true' : 'false'}">${label}</button>`
        ).join('')}<button type="button" class="career-range-btn${analyticsYearRange === 'custom' ? ' is-active' : ''}" id="analyticsCustomRange" aria-expanded="${analyticsCustomOpen}" aria-controls="analyticsCustomYears">自定义</button></span>`
      : '';

    const availableYears = allYears.map(item => Number(item.year));
    const defaultBounds = [Number(years[0].year), Number(years.at(-1).year)];
    const bounds = analyticsCustomYears?.every(year => availableYears.includes(year))
      ? analyticsCustomYears : defaultBounds;
    const yearOptionHtml = selected => availableYears.map(year =>
      `<option value="${year}"${year === selected ? ' selected' : ''}>${year}</option>`).join('');
    const customForm = rangeBtns ? `
      <form id="analyticsCustomYears" class="career-custom-years"${analyticsCustomOpen ? '' : ' hidden'}>
        <label>起始年份<select name="start">${yearOptionHtml(bounds[0])}</select></label>
        <label>结束年份<select name="end">${yearOptionHtml(bounds[1])}</select></label>
        <button type="submit" class="btn btn-small">应用</button>
        <span class="career-custom-years-error" role="status"></span>
      </form>` : '';

    const scopeMetaPrefix = isFormalMode ? '仅正式对局 · ' : '';
    container.innerHTML = `
      <div class="career-annual-chart-wrap">
        <div class="career-annual-head">
          <div class="career-annual-title">
            <h3>年度胜负与胜率</h3>
            <span class="career-annual-meta">${E(`${scopeMetaPrefix}${spanText}${peakSummary}`)}</span>
          </div>
          <div class="career-annual-controls">
            ${scopeBtns}
            ${rangeBtns}
            <label class="career-axis-toggle" title="按当前区间胜率范围自动缩放右侧纵轴"><input type="checkbox" id="analyticsAdaptiveAxis"${analyticsAdaptiveAxis ? ' checked' : ''}><span>自适应胜率轴</span></label>
            <span class="career-annual-legend">
              <span><i class="swatch-win"></i>胜</span>
              <span><i class="swatch-loss"></i>负</span>
              <span><i class="swatch-rate"></i>胜率</span>
            </span>
            <button type="button" class="btn btn-small career-analytics-export-btn" id="btnExportAnalytics">导出图片</button>
          </div>
        </div>
        ${customForm}
        <div class="career-annual-scroll">
          <svg class="career-annual-svg${isFluid ? ' is-fluid' : ''}" style="--annual-min-width:${Math.round(w * .8)}px" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="年度胜负与胜率柱状图">
            <text class="career-bar-ylabel" x="${padL}" y="15">局数</text>
            <text class="career-bar-ylabel career-bar-ylabel-rate" x="${w - padR}" y="15" text-anchor="end">胜率</text>
            ${gridLines}
            ${ref50Line}
            <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="var(--border-color)"/>
            <text class="career-bar-ylabel" x="${padL - 8}" y="${padT + 4}" text-anchor="end">${maxTotal}</text>
            ${midTick !== null ? `<text class="career-bar-ylabel" x="${padL - 8}" y="${(padT + plotH / 2 + 3).toFixed(1)}" text-anchor="end">${midTick}</text>` : ''}
            <text class="career-bar-ylabel" x="${padL - 8}" y="${padT + plotH}" text-anchor="end">0</text>
            <text class="career-bar-ylabel career-bar-ylabel-rate" x="${w - padR + 8}" y="${padT + 4}" text-anchor="start">${rateMax}%</text>
            <text class="career-bar-ylabel career-bar-ylabel-rate" x="${w - padR + 8}" y="${(padT + plotH / 2 + 3).toFixed(1)}" text-anchor="start">${rateMid}%</text>
            <text class="career-bar-ylabel career-bar-ylabel-rate" x="${w - padR + 8}" y="${padT + plotH}" text-anchor="start">${rateMin}%</text>
            ${bars}
            ${ratePts ? `<polyline class="career-rate-halo" fill="none" points="${ratePts}"/><polyline class="career-rate-line" fill="none" points="${ratePts}"/>` : ''}
            ${rateDots}
          </svg>
        </div>
        <div id="careerAnnualTooltip" class="career-annual-tooltip" role="tooltip" hidden></div>
        <div class="career-interval-trigger"><button type="button" class="btn btn-small" id="careerIntervalToggle" aria-controls="careerIntervalStats" aria-expanded="false">查看区间统计</button></div>
        <section id="careerIntervalStats" class="career-year-detail career-interval-stats" aria-labelledby="careerIntervalHeading" hidden>
          <div class="career-year-detail-head">
            <div class="career-year-detail-title">
              <span class="career-year-badge">${E(years.length === 1 ? `${years[0].year}年` : `${years[0].year}—${years.at(-1).year}年`)}</span>
              <span id="careerIntervalHeading" class="career-year-detail-label">区间统计${isFormalMode ? '（仅正式）' : ''}</span>
            </div>
            <div class="career-year-detail-actions">
              <button class="btn btn-small" type="button" data-interval-export hidden>导出图片</button>
              <button class="btn btn-small" type="button" data-interval-games>查看区间对局</button>
              <button class="btn btn-small" type="button" data-interval-close>收起</button>
            </div>
          </div>
          <div class="career-interval-body"></div>
        </section>
        <div id="careerYearDetail" class="career-year-detail" hidden></div>
      </div>
      <div class="career-breakdown-grid">
        ${breakdownCard('通算胜率', colorRows, 'color', '', colorFootHtml)}
        ${breakdownCard('赛事类别', catRows, 'category', strictToggleHtml)}
        ${breakdownCard('对手国家／地区', countryRows, 'opp_country', '', smallCountriesHtml)}
      </div>`;
    container.hidden = false;

    const chartWrap = container.querySelector('.career-annual-chart-wrap');
    const detailEl = container.querySelector('#careerYearDetail');
    if (exportScope) {
      attachIntervalStats(container, years, {isFormalMode, exportOnly: true});
      renderYearDetail();
      return container;
    }

    for (const [id, assign] of [
      ['analyticsStrictToggle', checked => { careerDomesticStrict = checked; }],
      ['analyticsWomenStrictToggle', checked => { careerWomenStrict = checked; }],
    ]) {
      container.querySelector('#' + id)?.addEventListener('change', event => {
        assign(event.target.checked);
        renderCareerAnalytics(summary);
        container.querySelector('#' + id)?.focus({preventScroll: true});
      });
    }
    container.querySelectorAll('[data-analytics-scope]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.analyticsScope || 'all';
        if (next === analyticsMatchScope) return;
        analyticsMatchScope = next;
        renderCareerAnalytics(summary);
        container.querySelector(`[data-analytics-scope="${next}"]`)?.focus({preventScroll: true});
      });
    });
    container.querySelectorAll('[data-annual-range]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.annualRange || 'all';
        if (next === analyticsYearRange && !analyticsCustomOpen) return;
        analyticsYearRange = next;
        analyticsCustomOpen = false;
        renderCareerAnalytics(summary);
        container.querySelector(`[data-annual-range="${next}"]`)?.focus({preventScroll: true});
      });
    });
    const customButton = container.querySelector('#analyticsCustomRange');
    const customEl = container.querySelector('#analyticsCustomYears');
    customButton?.addEventListener('click', () => {
      analyticsCustomOpen = !analyticsCustomOpen;
      customEl.hidden = !analyticsCustomOpen;
      customButton.setAttribute('aria-expanded', String(analyticsCustomOpen));
      if (analyticsCustomOpen) customEl.elements.start.focus({preventScroll: true});
    });
    customEl?.addEventListener('submit', event => {
      event.preventDefault();
      const start = Number(customEl.elements.start.value);
      const end = Number(customEl.elements.end.value);
      if (start > end) {
        customEl.querySelector('.career-custom-years-error').textContent = '结束年份不能早于起始年份。';
        customEl.elements.end.focus();
        return;
      }
      analyticsYearRange = 'custom';
      analyticsCustomYears = [start, end];
      renderCareerAnalytics(summary);
      container.querySelector('#analyticsCustomYears button[type="submit"]')?.focus({preventScroll: true});
    });
    const adaptiveEl = document.getElementById('analyticsAdaptiveAxis');
    if (adaptiveEl) {
      adaptiveEl.addEventListener('change', () => {
        analyticsAdaptiveAxis = adaptiveEl.checked;
        renderCareerAnalytics(summary);
      });
    }
    const exportAnalyticsBtn = document.getElementById('btnExportAnalytics');
    if (exportAnalyticsBtn) {
      exportAnalyticsBtn.addEventListener('click', () => {
        openAnnualExport(exportAnalyticsBtn, '导出年度胜负统计', summary, exportAnalyticsSnapshot);
      });
    }

    attachIntervalStats(container, years, {compare, isFormalMode});
    const scrollEl = container.querySelector('.career-annual-scroll');
    if (scrollEl && scrollEl.scrollWidth > scrollEl.clientWidth) {
      scrollEl.scrollLeft = scrollEl.scrollWidth;
    }
    const tipEl = document.getElementById('careerAnnualTooltip');

    const clearHoveredYear = () => {
      chartWrap?.querySelectorAll('.is-hovered').forEach(el => {
        el.classList.remove('is-hovered');
        if (el.classList.contains('career-rate-dot')) {
          el.setAttribute('r', el.classList.contains('is-selected') ? '4.5' : '2.8');
        }
      });
    };

    const hideAnnualTip = () => {
      clearHoveredYear();
      if (tipEl) tipEl.hidden = true;
    };

    const showAnnualTip = barEl => {
      if (!tipEl || !chartWrap || !scrollEl || !barEl) return;
      const yr = Number(barEl.dataset.year);
      const item = yearMap.get(yr);
      if (!item) {
        hideAnnualTip();
        return;
      }
      clearHoveredYear();
      barEl.classList.add('is-hovered');
      const dotEl = chartWrap.querySelector(`.career-rate-dot[data-rate-year="${yr}"]`);
      if (dotEl) {
        dotEl.classList.add('is-hovered');
        dotEl.setAttribute('r', '4.5');
      }
      const noResRow = item.no_result
        ? `<div class="career-annual-tooltip-row"><span>无胜负</span><strong>${item.no_result}</strong></div>`
        : '';
      const altItem = altSource ? (altYearMap.get(item.year) || zeroRecordBucket()) : null;
      const dualRow = altItem && recordBucketsDiffer(item, altItem)
        ? `<div class="career-annual-tooltip-formal"><span>${E(altLabel)}</span><strong>${altItem.wins}胜 ${altItem.losses}负 · ${formatRatePct(altItem.win_rate)}</strong></div>`
        : '';
      tipEl.innerHTML = `
        <div class="career-annual-tooltip-head"><strong>${item.year}年</strong><span>共 ${item.total} 局</span></div>
        <div class="career-annual-tooltip-row"><span class="career-annual-tooltip-label"><i class="swatch-win"></i>胜场</span><strong>${item.wins}</strong></div>
        <div class="career-annual-tooltip-row"><span class="career-annual-tooltip-label"><i class="swatch-loss"></i>负场</span><strong>${item.losses}</strong></div>
        ${noResRow}
        <div class="career-annual-tooltip-row"><span class="career-annual-tooltip-label"><i class="swatch-rate"></i>胜率</span><strong>${formatRatePct(item.win_rate)}</strong></div>
        ${dualRow}`;
      tipEl.hidden = false;
      const wrapRect = chartWrap.getBoundingClientRect();
      const barRect = barEl.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      const tipW = tipEl.offsetWidth || 140;
      const rightSpace = wrapRect.right - barRect.right - 8;
      const rawLeft = rightSpace >= tipW
        ? barRect.right - wrapRect.left + 8
        : barRect.left - wrapRect.left - tipW - 8;
      const left = Math.max(8, Math.min(wrapRect.width - tipW - 8, rawLeft));
      const top = Math.max(8, scrollRect.top - wrapRect.top + 8);
      tipEl.style.left = `${left}px`;
      tipEl.style.top = `${top}px`;
    };

    const handleBreakdownClick = btn => {
      const fType = btn.dataset.filterType;
      const fVal = btn.dataset.filterValue;
      const fYear = btn.dataset.filterYear ? Number(btn.dataset.filterYear) : null;
      if (!fType || !fVal) return;
      const patch = isFormalMode ? {match_scope: 'formal'} : {};
      if (Number.isFinite(fYear) && fYear > 0) patch.year = fYear;
      if (fType === 'color') patch.color = fVal;
      else if (fType === 'category') {
        patch.category = fVal;
        patch.stage = btn.dataset.filterStage || 'all';
        patch.strict = careerCategoryIsPersonalOnly(fVal);
      } else if (fType === 'opp_country') {
        patch.opp_country = fVal;
      }
      applyExternalGamesFilter(patch);
    };

    function renderYearDetail() {
      chartWrap?.querySelectorAll('.career-year-bar').forEach(el => {
        const active = Number(el.dataset.year) === selectedAnalyticsYear;
        el.classList.toggle('is-selected', active);
        el.setAttribute('aria-expanded', String(active));
      });
      chartWrap?.querySelectorAll('.career-rate-dot[data-rate-year]').forEach(el => {
        const active = Number(el.dataset.rateYear) === selectedAnalyticsYear;
        el.classList.toggle('is-selected', active);
        el.setAttribute('r', active ? '4.5' : '2.8');
      });
      if (!detailEl) return;
      const item = selectedAnalyticsYear !== null ? yearMap.get(selectedAnalyticsYear) : null;
      if (!item) {
        detailEl.hidden = true;
        detailEl.innerHTML = '';
        return;
      }

      const detailSource = hasRichYearDetail(item) ? item : yearDetailCache.get(`${scope}:${item.year}`);

      const readyForExport = Boolean(detailSource && !detailSource.error);
      const winStreakValue = readyForExport && detailSource.max_win_streak > 0
        ? `${detailSource.max_win_streak} 连胜` : '—';
      const lossStreakCount = readyForExport ? (detailSource.max_loss_streak || 0) : 0;
      const lossStreakValue = lossStreakCount > 0 ? `${lossStreakCount} 连败` : '—';
      const altYearItem = altSource ? (altYearMap.get(item.year) || zeroRecordBucket()) : null;
      const hasYearDiff = Boolean(altYearItem && recordBucketsDiffer(item, altYearItem));
      const altWinStreak = hasYearDiff && altYearItem && typeof altYearItem.max_win_streak === 'number'
        && altYearItem.max_win_streak !== (detailSource?.max_win_streak || 0)
        ? `${altLabel} ${altYearItem.max_win_streak > 0 ? `${altYearItem.max_win_streak} 连胜` : '—'}` : '';
      const altLossStreak = hasYearDiff && altYearItem && typeof altYearItem.max_loss_streak === 'number'
        && altYearItem.max_loss_streak !== lossStreakCount
        ? `${altLabel} ${altYearItem.max_loss_streak > 0 ? `${altYearItem.max_loss_streak} 连败` : '—'}` : '';
      const institute = !exportScope && recordMode === 'compare' && summary.nihonkiin?.find(record => record.year === item.year);
      const headHtml = `
        <div class="career-year-detail-head">
          <div class="career-year-detail-title">
            <span class="career-year-badge">${item.year}年</span>
            <span class="career-year-detail-label">年度统计${isFormalMode ? '（仅正式）' : ''}</span>
            ${institute ? `<span class="career-year-detail-label" title="按日本棋院年度口径单独核算，部分赛事及跨年归属为推定">日本棋院正式战绩（核算） ${institute.wins}胜 ${institute.losses}负</span>` : ''}
          </div>
          <div class="career-year-detail-actions">
            ${readyForExport ? `<button type="button" class="btn btn-small" data-year-export="${item.year}">导出图片</button>` : ''}
            ${!isFormalMode && hasYearDiff ? `<button type="button" class="btn btn-small" data-year-formal-games="${item.year}">查看当年正式对局</button>` : ''}
            <button type="button" class="btn btn-small" data-year-games="${item.year}">查看当年${isFormalMode ? '正式' : ''}对局</button>
            <button type="button" class="btn btn-small" data-year-close="1">收起</button>
          </div>
        </div>`;

      const kpiHtml = `
        <div class="career-year-kpis">
          <div class="career-year-kpi">
            <span>总对局</span>
            <strong>${item.total} 局</strong>
            ${item.no_result ? `<small>无胜负 ${item.no_result}</small>` : ''}
            ${hasYearDiff ? `<small class="career-year-kpi-alt">${E(altLabel)} ${altYearItem.total} 局</small>` : ''}
          </div>
          <div class="career-year-kpi">
            <span>胜负战绩</span>
            <strong>${item.wins}胜 ${item.losses}负</strong>
            ${hasYearDiff ? `<small class="career-year-kpi-alt">${E(altLabel)} ${altYearItem.wins}胜 ${altYearItem.losses}负</small>` : ''}
          </div>
          <div class="career-year-kpi">
            <span>年度胜率</span>
            <strong class="is-accent">${formatRatePct(item.win_rate)}</strong>
            ${hasYearDiff ? `<small class="career-year-kpi-alt">${E(altLabel)} ${formatRatePct(altYearItem.win_rate)}</small>` : ''}
          </div>
          <div class="career-year-kpi">
            <span>最长连胜</span>
            <strong>${E(winStreakValue)}</strong>
            ${altWinStreak ? `<small class="career-year-kpi-alt">${E(altWinStreak)}</small>` : ''}
          </div>
          <div class="career-year-kpi">
            <span>最长连败</span>
            <strong${lossStreakCount > 0 ? ' class="is-loss"' : ''}>${E(lossStreakValue)}</strong>
            ${altLossStreak ? `<small class="career-year-kpi-alt">${E(altLossStreak)}</small>` : ''}
          </div>
        </div>`;

      if (!detailSource) {
        detailEl.innerHTML = `${headHtml}${kpiHtml}<p class="career-year-detail-loading">正在加载当年统计…</p>`;
        detailEl.hidden = false;
        if (!exportScope) loadYearDetailFallback(item.year, scope);
        return;
      }
      if (detailSource.error) {
        detailEl.innerHTML = `${headHtml}${kpiHtml}<p class="career-year-detail-loading">当年统计加载失败，可点击「查看当年对局」查看明细。</p>`;
        detailEl.hidden = false;
        return;
      }

      const months = detailSource.by_month || [];
      let monthsHtml = '';
      if (months.length) {
        const monthMap = new Map(months.map(m => [m.month, m]));
        const maxM = Math.max(1, ...months.map(m => m.total));
        const trackMax = 46;
        const cols = Array.from({length: 12}, (_, idx) => {
          const mNum = idx + 1;
          const m = monthMap.get(mNum);
          if (!m || !m.total) {
            return `<div class="career-month-col is-empty" title="${item.year}年${mNum}月：无对局"><span class="career-month-nums"></span><span class="career-month-track"></span><span class="career-month-label">${mNum}月</span></div>`;
          }
          let winH = m.wins ? Math.max(2, Math.round((m.wins / maxM) * trackMax)) : 0;
          let lossH = m.losses ? Math.max(2, Math.round((m.losses / maxM) * trackMax)) : 0;
          if (winH + lossH > trackMax) {
            const scale = trackMax / (winH + lossH);
            winH = Math.floor(winH * scale);
            lossH = Math.floor(lossH * scale);
          }
          const tip = `${item.year}年${mNum}月：${m.wins}胜 ${m.losses}负${m.no_result ? ` · 无胜负 ${m.no_result}` : ''}（胜率 ${formatRatePct(m.win_rate)}）`;
          return `<div class="career-month-col" title="${E(tip)}">
            <span class="career-month-nums">${m.wins}-${m.losses}</span>
            <span class="career-month-track">${lossH ? `<span class="career-month-loss" style="height:${lossH}px"></span>` : ''}${winH ? `<span class="career-month-win" style="height:${winH}px"></span>` : ''}</span>
            <span class="career-month-label">${mNum}月</span>
          </div>`;
        }).join('');
        monthsHtml = `<div class="career-year-months"><h5 class="career-year-section-title">月度分布</h5><div class="career-year-months-grid">${cols}</div></div>`;
      }

      const isCompilationEvent = item => (typeof M.isCompilationTournament === 'function'
        ? M.isCompilationTournament(item)
        : Boolean(item?.isCompilation || /汇编/.test(String(item?.name || '')) || item?.id === 'cwql_related'));
      const topEvents = (detailSource.top_tournaments || []).filter(t => !isCompilationEvent(t));
      let eventsHtml = '';
      if (topEvents.length) {
        eventsHtml = `<div class="career-year-events"><h5 class="career-year-section-title">主要赛事</h5><div class="career-year-events-grid">${topEvents.map(t => {
          const pct = t.win_rate != null ? Math.round(t.win_rate * 100) : 0;
          const rateText = t.win_rate != null ? `${pct}%` : '—';
          const stage = ['prelim', 'main', 'exhibition', 'unclassified'].includes(t.stage) ? t.stage : '';
          const displayName = stage === 'prelim' && !/[（(]预选[）)]$/.test(t.name) ? `${t.name}（预选）` : stage === 'unclassified' ? `${t.name}（待归类）` : stage === 'exhibition' && !/[热熱]身|表演/.test(t.name) ? `${t.name}（热身／表演）` : t.name;
          const stageAttr = stage ? ` data-filter-stage="${E(stage)}"` : '';
          return `<button type="button" class="career-breakdown-row" data-year-tournament="${E(t.name)}" data-filter-year="${item.year}"${stageAttr}>
            <span class="career-breakdown-name" title="${E(displayName)}">${E(displayName)}</span>
            <span class="career-breakdown-nums">${t.wins}胜 ${t.losses}负 · ${rateText}</span>
            <span class="career-winbar" aria-hidden="true"><span style="width:${pct}%"></span></span>
          </button>`;
        }).join('')}</div></div>`;
      }

      const mainGridHtml = (monthsHtml || eventsHtml)
        ? `<div class="career-year-main-grid${monthsHtml && eventsHtml ? '' : ' is-single'}">${monthsHtml}${eventsHtml}</div>`
        : '';

      const altDetailSource = hasYearDiff
        ? (hasRichYearDetail(altYearItem) ? altYearItem : (altYearItem.total === 0 ? {} : null))
        : null;
      const yearAltLabel = altDetailSource ? altLabel : '';
      const {
        colorRows: yColors,
        unknownColor: yUnknownColor,
        colorDiffPp: yColorDiffPp,
        catRows: yCats,
        countryRows: yCountries,
        smallCountryRows: ySmallCountries,
      } = buildBreakdownData(detailSource, altDetailSource);
      const splitCols = [];
      if (yColors.length || yUnknownColor) {
        const yColorFootParts = [];
        if (yColorDiffPp != null) {
          const sign = yColorDiffPp >= 0 ? '+' : '';
          yColorFootParts.push(`<span class="career-color-diff">白−黑 <strong>${sign}${yColorDiffPp.toFixed(1)}pp</strong></span>`);
        }
        if (yUnknownColor) {
          const uRate = yUnknownColor.win_rate != null ? `${Math.round(yUnknownColor.win_rate * 100)}%` : '—';
          yColorFootParts.push(`<button type="button" class="career-breakdown-foot-btn" data-filter-type="color" data-filter-value="unknown" data-filter-year="${item.year}">黑白未知 ${yUnknownColor.wins}胜${yUnknownColor.losses}负（${uRate}）</button>`);
        }
        const yColorFootHtml = yColorFootParts.length
          ? `<div class="career-breakdown-foot">${yColorFootParts.join('')}</div>`
          : '';
        splitCols.push(`<div class="career-year-split-col"><h5 class="career-year-section-title">通算胜率</h5>${breakdownListHtml(yColors, 'color', item.year, yearAltLabel)}${yColorFootHtml}</div>`);
      }
      splitCols.push(`<div class="career-year-split-col"><h5 class="career-year-section-title">赛事类别</h5>${yCats.length ? breakdownListHtml(yCats, 'category', item.year, yearAltLabel) : '<p class="career-breakdown-empty">暂无相应记录</p>'}</div>`);
      if (yCountries.length || ySmallCountries.length) {
        const ySmallHtml = ySmallCountries.length
          ? `<div class="career-breakdown-foot career-small-sample-wrap"><span class="career-small-sample-label">小样本（&lt;5局）：</span>${ySmallCountries.map(c =>
              `<button type="button" class="career-small-sample-chip" data-filter-type="opp_country" data-filter-value="${E(c.key)}" data-filter-year="${item.year}">${c.flag || ''}${E(c.label)} ${c.data.wins}胜${c.data.losses}负</button>`
            ).join('')}</div>`
          : '';
        splitCols.push(`<div class="career-year-split-col"><h5 class="career-year-section-title">对手国家／地区</h5>${yCountries.length ? breakdownListHtml(yCountries, 'opp_country', item.year, yearAltLabel) : ''}${ySmallHtml}</div>`);
      }

      detailEl.innerHTML = `${headHtml}${kpiHtml}${mainGridHtml}<div class="career-year-splits">${splitCols.join('')}</div>`;
      detailEl.hidden = false;
    }
    refreshYearDetailView = renderYearDetail;

    if (scrollEl) {
      scrollEl.addEventListener('mouseover', ev => {
        const barEl = ev.target instanceof Element ? ev.target.closest('.career-year-bar') : null;
        if (barEl) showAnnualTip(barEl);
        else hideAnnualTip();
      });
      scrollEl.addEventListener('mouseleave', hideAnnualTip);
      scrollEl.addEventListener('scroll', hideAnnualTip, {passive: true});
      scrollEl.addEventListener('focusin', ev => {
        const barEl = ev.target instanceof Element ? ev.target.closest('.career-year-bar') : null;
        if (barEl) showAnnualTip(barEl);
      });
      scrollEl.addEventListener('focusout', ev => {
        const rel = ev.relatedTarget instanceof Element ? ev.relatedTarget : null;
        if (!rel || !scrollEl.contains(rel) || !rel.closest('.career-year-bar')) hideAnnualTip();
      });
      scrollEl.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') {
          hideAnnualTip();
          return;
        }
        if (ev.key === 'Enter' || ev.key === ' ') {
          const barEl = ev.target instanceof Element ? ev.target.closest('.career-year-bar') : null;
          if (!barEl) return;
          ev.preventDefault();
          const y = Number(barEl.dataset.year);
          if (!Number.isFinite(y)) return;
          selectedAnalyticsYear = selectedAnalyticsYear === y ? null : y;
          renderYearDetail();
        }
      });
      scrollEl.addEventListener('click', ev => {
        const barEl = ev.target instanceof Element ? ev.target.closest('.career-year-bar') : null;
        if (!barEl) return;
        const y = Number(barEl.dataset.year);
        if (!Number.isFinite(y)) return;
        selectedAnalyticsYear = selectedAnalyticsYear === y ? null : y;
        renderYearDetail();
      });
    }

    if (detailEl) {
      detailEl.addEventListener('click', ev => {
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target) return;
        const exportYearBtn = target.closest('[data-year-export]');
        if (exportYearBtn) {
          const y = Number(exportYearBtn.dataset.yearExport);
          if (Number.isFinite(y)) {
            openAnnualExport(exportYearBtn, y + ' 年战绩截图', summary, (container, caption, scope) =>
              exportYearDetailSnapshot(container, caption, scope, y, exportYearBtn));
          }
          return;
        }
        const formalGamesBtn = target.closest('[data-year-formal-games]');
        if (formalGamesBtn) {
          const y = Number(formalGamesBtn.dataset.yearFormalGames);
          if (Number.isFinite(y)) applyExternalGamesFilter({year: y, match_scope: 'formal'});
          return;
        }
        const gamesBtn = target.closest('[data-year-games]');
        if (gamesBtn) {
          const y = Number(gamesBtn.dataset.yearGames);
          if (Number.isFinite(y)) applyExternalGamesFilter({year: y, ...(isFormalMode ? {match_scope: 'formal'} : {})});
          return;
        }
        if (target.closest('[data-year-close]')) {
          selectedAnalyticsYear = null;
          renderYearDetail();
          return;
        }
        const tournBtn = target.closest('[data-year-tournament]');
        if (tournBtn) {
          const y = Number(tournBtn.dataset.filterYear);
          const qName = tournBtn.dataset.yearTournament || '';
          const stageVal = tournBtn.dataset.filterStage || '';
          if (Number.isFinite(y) && qName) {
            const patch = {year: y, q: qName, ...(isFormalMode ? {match_scope: 'formal'} : {})};
            if (stageVal === 'main' || stageVal === 'prelim') patch.stage = stageVal;
            applyExternalGamesFilter(patch);
          }
          return;
        }
        const rowBtn = target.closest('.career-breakdown-row, .career-breakdown-foot-btn, .career-small-sample-chip');
        if (rowBtn) handleBreakdownClick(rowBtn);
      });
    }

    container.querySelectorAll('.career-breakdown-grid .career-breakdown-row, .career-breakdown-grid .career-breakdown-foot-btn, .career-breakdown-grid .career-small-sample-chip').forEach(btn => {
      btn.addEventListener('click', () => handleBreakdownClick(btn));
    });

    renderYearDetail();
  }

  function renderRecordStats(summary) {
    const formalOnly = recordMode === 'formal';
    // When the counts are identical the API omits the second aggregate.
    const active = formalOnly && summary.formal ? summary.formal : summary;
    const yearsArr = active.by_year || [];
    const span = yearsArr.length ? careerYearSpan([yearsArr[0].year, yearsArr.at(-1).year]) : '';
    const stats = document.getElementById('playerCareerStats');
    if (stats) {
      const titlesN = summary.world_titles_count ?? 0;
      const runnersN = summary.world_runners_count ?? 0;
      const ov = active.overall || {};
      const wins = ov.wins ?? 0;
      const losses = ov.losses ?? 0;
      const rateStr = ov.win_rate != null ? `${(ov.win_rate * 100).toFixed(1)}%` : '—';
      const titleCell = stats.querySelector('[data-kpi="titles"]');
      const runnerCell = stats.querySelector('[data-kpi="runners"]');
      const recordCell = stats.querySelector('[data-kpi="record"]');
      const yearCell = stats.querySelector('[data-kpi="this-year"]');
      if (titleCell) {
        titleCell.innerHTML = titlesN > 0
          ? `<a href="#playerCareerTitles"><strong>${titlesN}</strong><span>世界冠军</span></a>`
          : `<strong>${titlesN}</strong><span>世界冠军</span>`;
      }
      if (runnerCell) runnerCell.innerHTML = `<strong>${runnersN}</strong><span>世界亚军</span>`;
      const formalSummary = recordMode === 'compare' ? summary.formal : null;
      const formalOv = formalSummary?.overall || null;
      if (recordCell) {
        const yearsSpan = (span ? span + ' · ' : '') + (formalOnly ? '正式' : '');
        const hasFormalDiff = Boolean(formalOv && recordBucketsDiffer(ov, formalOv));
        const formalRate = hasFormalDiff && formalOv.win_rate != null
          ? `${(formalOv.win_rate * 100).toFixed(1)}%` : '—';
        const formalHtml = hasFormalDiff
          ? `<button type="button" class="kpi-dual-sub-btn" data-kpi-formal-record="1" title="查看全部正式对局"><span class="kpi-dual-sub-label">正式</span><span class="kpi-dual-sub-val">${formalOv.wins}胜 ${formalOv.losses}负</span><span>· ${E(formalRate)}</span></button>`
          : '';
        recordCell.innerHTML = `<strong>${wins}胜 ${losses}负</strong><span>${E(`${yearsSpan}胜率 ${rateStr}`)}</span>${formalHtml}`;
        recordCell.querySelector('[data-kpi-formal-record]')?.addEventListener('click', () => {
          applyExternalGamesFilter({match_scope: 'formal'});
        });
      }
      if (yearCell) {
        const curYear = new Date().getFullYear();
        const yearRow = yearsArr.find(y => y.year === curYear) || yearsArr[yearsArr.length - 1] || null;
        if (yearRow) {
          const yRate = yearRow.win_rate != null ? `${(yearRow.win_rate * 100).toFixed(1)}%` : '—';
          const yLabel = `${yearRow.year} 年${formalOnly ? '正式战绩' : ''}${yearRow.year === curYear ? '' : '（最近）'}`;
          const fYearRow = formalSummary
            ? ((formalSummary.by_year || []).find(y => y.year === yearRow.year) || zeroRecordBucket())
            : null;
          const hasYearFormalDiff = Boolean(fYearRow && recordBucketsDiffer(yearRow, fYearRow));
          const fyRate = hasYearFormalDiff && fYearRow.win_rate != null
            ? `${(fYearRow.win_rate * 100).toFixed(1)}%` : '—';
          const yearFormalHtml = hasYearFormalDiff
            ? `<button type="button" class="kpi-dual-sub-btn" data-kpi-year-formal="${yearRow.year}" title="查看 ${yearRow.year} 年正式对局"><span class="kpi-dual-sub-label">正式</span><span class="kpi-dual-sub-val">${fYearRow.wins}胜 ${fYearRow.losses}负</span><span>· ${E(fyRate)}</span></button>`
            : '';
          yearCell.innerHTML = `<button type="button" class="player-kpi-btn" data-kpi-year="${yearRow.year}" title="查看 ${yearRow.year} 年对局"><strong>${yearRow.wins}胜 ${yearRow.losses}负</strong><span>${E(`${yLabel} · 胜率 ${yRate}`)}</span></button>${yearFormalHtml}`;
          yearCell.querySelector('[data-kpi-year]')?.addEventListener('click', () => {
            applyExternalGamesFilter({year: yearRow.year});
          });
          yearCell.querySelector('[data-kpi-year-formal]')?.addEventListener('click', () => {
            applyExternalGamesFilter({year: yearRow.year, match_scope: 'formal'});
          });
        } else {
          yearCell.innerHTML = `<strong>—</strong><span>${curYear} 年${formalOnly ? '正式' : ''}战绩</span>`;
        }
      }
      stats.hidden = false;
    }

    renderRecentFormFromSummary(active.recent_form, active.streak);
    renderCareerAnalytics(summary);
  }

  function applySummary(summary) {
    if (!summary || aborted) return;
    latestSummaryData = summary;
    renderRecordStats(summary);
    const titles = summary.titles || [];
    const allTitles = Array.isArray(summary.all_titles)
      ? summary.all_titles
      : titles.map(t => ({...t, category: 'world', region: 'INTL', is_world_major: true}));
    const honorRows = window.GoViewerCareer.groupCareerHonors([
      ...(summary.selection_titles || []).map(t => ({...t, honor_kind: '选拔第一'})),
      ...(summary.other_honors || []),
    ]);
    const honorEditionLabel = it => {
      const year = it.year_label || it.year;
      return it.edition_number && (it.tournament_id === 'fox_popularity_open' || it.tournament_id === 'nongshim')
        ? `${year}·第${it.edition_number}届` : year;
    };
    const otherHonorsHtml = honorRows.length ? `<section class="player-page-titles">
      <div class="titles-ledger-head"><h2>其他优胜</h2><small class="titles-ledger-sub">不计入个人冠军总数</small></div>
      <div class="titles-ledger-scroll"><table class="titles-ledger-table data-table"><tbody>
      ${honorRows.map(({honor: t, editions}) => `<tr><td class="titles-ledger-name">${E(t.tournament_short)}${t.team_name ? `（${E(M.regionDisplayText(t.team_name))}）` : ''}</td>
        <td class="titles-ledger-tag"><span class="titles-region-badge">${E(t.honor_kind)}</span></td>
        <td class="titles-ledger-years">${editions.map(it =>
          `<a class="title-year-link" href="tournaments.html?ed=${encodeURIComponent(it.edition_id)}"${it.team_name ? ` title="${E(M.regionDisplayText(it.team_name))}" aria-label="${E(honorEditionLabel(it))}，${E(M.regionDisplayText(it.team_name))}"` : ''}>${E(honorEditionLabel(it))}</a>`
        ).join('')}</td></tr>`).join('')}
      </tbody></table></div></section>` : '';
    const titlesEl = document.getElementById('playerCareerTitles');
    if (titlesEl) {
      if (!allTitles.length) {
        titlesEl.innerHTML = otherHonorsHtml;
      } else {
        const titleCategoryTag = g => {
          if (g.isMajor) return {label: '世赛', title: '世界大赛'};
          const code = String(g.region || '').toUpperCase();
          if (g.category === 'domestic') {
            const domesticMap = {CHN: '中国', JPN: '日本', KOR: '韩国', TPE: '中国台湾', TWN: '中国台湾'};
            if (domesticMap[code]) return {label: domesticMap[code], title: domesticMap[code]};
            const region = window.GoViewerFlags?.info(code);
            const detail = code === 'CROSS' ? '跨地区'
              : (region && region.name && region.name !== '—' && region.name !== code ? region.name : '');
            return {label: '其他', title: detail || '其他'};
          }
          if (['world', 'intl', 'international'].includes(g.category) || code === 'INTL' || code === 'CROSS') {
            return {label: '国际', title: code === 'CROSS' ? '跨地区国际赛事' : '其他国际赛事'};
          }
          return {label: '其他', title: '其他'};
        };
        const bucketOf = t => t.is_world_major ? 'world' : (t.category === 'domestic' ? 'domestic' : 'intl');
        const counts = {all: allTitles.length, world: 0, intl: 0, domestic: 0};
        for (const t of allTitles) counts[bucketOf(t)] += 1;

        let activeScope = 'all';
        let titlesExpanded = false;
        const TITLES_DEFAULT_LIMIT = 8;
        const renderTitlesLedger = () => {
          const filtered = activeScope === 'all' ? allTitles : allTitles.filter(t => bucketOf(t) === activeScope);
          const grouped = new Map();
          for (const t of filtered) {
            const key = JSON.stringify([t.tournament_id || t.tournament_short || 'other',
              t.podium_group || '', t.podium_group_label || '']);
            if (!grouped.has(key)) {
              grouped.set(key, {
                name: t.tournament_short || t.tournament_name || '其他',
                fullName: t.tournament_name || t.tournament_short || '其他',
                region: t.region || 'INTL',
                isMajor: Boolean(t.is_world_major),
                category: t.category || 'world',
                items: [],
              });
            }
            grouped.get(key).items.push(t);
          }
          const sortedGroups = [...grouped.values()]
            .sort((a, b) => (b.isMajor - a.isMajor) || (b.items.length - a.items.length) || ((a.items[0]?.year || 0) - (b.items[0]?.year || 0)));
          const visibleGroups = titlesExpanded || sortedGroups.length <= TITLES_DEFAULT_LIMIT
            ? sortedGroups
            : sortedGroups.slice(0, TITLES_DEFAULT_LIMIT);
          const rowsHtml = visibleGroups
            .map(g => {
              const tag = titleCategoryTag(g);
              const tagCls = g.isMajor ? ' is-major' : (g.category === 'domestic' ? ' is-dom' : ' is-intl');
              const yearsHtml = g.items.map(it =>
                `<a class="title-year-link" href="tournaments.html?ed=${encodeURIComponent(it.edition_id)}" title="${E(`${g.fullName} ${it.edition_label}${M.displayFinalsScore(it) ? `（${it.finals_score}）` : ''}`)}">${E(it.year_label || it.year)}</a>`
              ).join('');
              return `<tr class="${g.isMajor ? 'is-major-row' : ''}">
                <td class="titles-ledger-name" title="${E(g.fullName)}">${E(g.name)}</td>
                <td class="titles-ledger-tag"><span class="titles-region-badge${tagCls}" title="${E(tag.title)}">${E(tag.label)}</span></td>
                <td class="titles-ledger-count">${g.items.length}次</td>
                <td class="titles-ledger-years">${yearsHtml}</td>
              </tr>`;
            }).join('');

          const filterDefs = [
            ['all', `全部 ${counts.all}`],
            ['world', `世界大赛 ${counts.world}`],
            ['intl', `其他国际 ${counts.intl}`],
            ['domestic', `国内 ${counts.domestic}`],
          ].filter(([k]) => k === 'all' || counts[k] > 0);
          const tabsHtml = filterDefs.length > 2
            ? `<div class="titles-ledger-tabs" role="group" aria-label="按类别筛选冠军头衔">${filterDefs.map(([k, label]) =>
                `<button type="button" class="player-chip" data-title-scope="${k}" aria-pressed="${activeScope === k ? 'true' : 'false'}">${E(label)}</button>`
              ).join('')}</div>`
            : '';

          const summaryParts = [];
          if (counts.world) summaryParts.push(`世界大赛 ${counts.world}`);
          if (counts.intl) summaryParts.push(`其他国际 ${counts.intl}`);
          if (counts.domestic) summaryParts.push(`国内 ${counts.domestic}`);
          const subText = summaryParts.length ? `（${summaryParts.join(' · ')}）` : '';
          const moreBtnHtml = sortedGroups.length > TITLES_DEFAULT_LIMIT
            ? `<div class="titles-ledger-more"><button type="button" class="btn btn-sm" id="btnToggleAllTitles">${titlesExpanded ? '收起列表' : `展开全部 ${sortedGroups.length} 项`}</button></div>`
            : '';

          titlesEl.innerHTML = `<section class="player-page-titles">
            <div class="titles-ledger-head">
              <h2>冠军头衔：<strong>${counts.all} 次</strong><small class="titles-ledger-sub">${E(subText)}</small></h2>
              ${tabsHtml}
            </div>
            <div class="titles-ledger-scroll">
              <table class="titles-ledger-table data-table">
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
            ${moreBtnHtml}
          </section>${otherHonorsHtml}`;
          titlesEl.querySelectorAll('[data-title-scope]').forEach(btn => {
            btn.addEventListener('click', () => {
              activeScope = btn.dataset.titleScope || 'all';
              titlesExpanded = false;
              renderTitlesLedger();
            });
          });
          titlesEl.querySelector('#btnToggleAllTitles')?.addEventListener('click', () => {
            titlesExpanded = !titlesExpanded;
            renderTitlesLedger();
          });
        };
        renderTitlesLedger();
      }
    }

    const matrixMetaEl = document.getElementById('careerMatrixSummaryMeta');
    if (matrixMetaEl) {
      const span = careerYearSpan(summary.career_years);
      const evN = summary.international_events_count ? `${summary.international_events_count} 项国际赛事` : '';
      const parts = [span, evN].filter(Boolean);
      matrixMetaEl.textContent = parts.length ? `${parts.join(' · ')} · 国际 / 国内赛事成绩表` : '世界大赛 · 国际 · 国内赛事成绩表';
    }
  }

  // ---------------------------------------------------------------------------
  // 概览共用一次档案请求取得走势和当期计分对局。
  const ratingsController = new AbortController();
  const ratingParams = {player_id: query};
  const requestedSystem = new URLSearchParams(location.search).get('rating_system');
  if (requestedSystem) ratingParams.system = requestedSystem;
  dataClient.ratingArchive(ratingParams, {controller: ratingsController})
    .then(payload => { if (!aborted) syncHeroRatings(payload); })
    .catch(() => { if (!aborted) syncHeroRatings(null); });

  // ---------------------------------------------------------------------------
  // 历史对局：URL 同步、快捷芯片、局部 tbody 刷新与 AbortController
  // ---------------------------------------------------------------------------
  function syncGamesFilterControls() {
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === 'checkbox') el.checked = Boolean(val);
      else el.value = String(val);
    };
    setVal('gamesQueryInput', gamesFilterState.q);
    setVal('gamesCategoryFilter', gamesFilterState.category);
    setVal('gamesStageFilter', gamesFilterState.stage);
    setVal('gamesStrictOnly', gamesFilterState.strict);
    const strictLabel = document.getElementById('gamesStrictOnly')?.closest('label');
    if (strictLabel) strictLabel.style.display = gamesFilterState.category === 'world' ? 'none' : '';
    setVal('gamesColorFilter', gamesFilterState.color);
    setVal('gamesResultFilter', gamesFilterState.outcome);
    setVal('gamesCwaFilter', gamesFilterState.cwa_rating);
    setVal('gamesScopeFilter', gamesFilterState.match_scope);
    document.querySelector('[data-games-chip="all"]').textContent = recordMode === 'formal' ? '全部正式' : '全部';
    setVal('gamesSgfOnly', gamesFilterState.sgf_only);
    setVal('gamesYearFilter', gamesFilterState.year || '');
    setVal('gamesOppCountryFilter', gamesFilterState.opp_country || '');
    setVal('gamesSortOrder', gamesFilterState.sort);
    setVal('gamesPageSize', gamesPageSize);

    document.querySelectorAll('[data-games-chip]').forEach(btn => {
      const chip = btn.dataset.gamesChip;
      let active = false;
      if (chip === 'all') {
        active = !gamesFilterState.q && gamesFilterState.category === 'all' && gamesFilterState.stage === 'all'
          && !gamesFilterState.strict && gamesFilterState.color === 'all'
          && gamesFilterState.cwa_rating === 'all' && gamesFilterState.outcome === 'all' && gamesFilterState.match_scope === defaultGamesScope()
          && !gamesFilterState.sgf_only && !gamesFilterState.year && !gamesFilterState.opp_country && !hasGamesPeriod();
      } else if (chip === 'win') active = gamesFilterState.outcome === 'win';
      else if (chip === 'loss') active = gamesFilterState.outcome === 'loss';
      else if (chip === 'sgf') active = Boolean(gamesFilterState.sgf_only);
      else if (chip === 'world') active = gamesFilterState.category === 'world';
      btn.setAttribute('aria-pressed', String(active));
    });

    const pills = document.getElementById('gamesActivePills');
    if (pills) {
      const items = [];
      const addPill = (key, label) => {
        items.push(`<button type="button" class="player-filter-pill" data-clear-pill="${key}" aria-label="清除筛选 ${E(label)}">${E(label)} ${window.GoViewerIcons.svg('x', {className: 'chip-close-icon'})}</button>`);
      };
      if (gamesFilterState.stage !== 'all') {
        const stageLabel = {main: '本赛', prelim: '预选', side: '附设／排位', exhibition: '热身／表演', unclassified: '待归类赛段'}[gamesFilterState.stage] || gamesFilterState.stage;
        addPill('stage', `赛段：${stageLabel}`);
      }
      if (gamesFilterState.cwa_rating !== 'all') addPill('cwa_rating', RATING_LABELS[gamesFilterState.cwa_rating]);
      if (gamesFilterState.match_scope !== defaultGamesScope()) {
        addPill('match_scope', {all: '全部对局', formal: '仅正式对局', unofficial: '仅非正式对局'}[gamesFilterState.match_scope]);
      }
      if (gamesFilterState.category !== 'world' && gamesFilterState.strict) {
        addPill('strict', '仅个人赛');
      }
      if (gamesFilterState.year) {
        addPill('year', `${gamesFilterState.year} 年`);
      }
      if (hasGamesPeriod()) {
        const {month, date_from: from, date_to: to, compare_scope: scope} = gamesFilterState;
        const dates = from && to ? (from === to ? from : `${from} 至 ${to}`) : from ? `自 ${from}` : to ? `截至 ${to}` : '';
        const scopeLabel = {internal: '所选棋手互战', external: '对阵其他棋手'}[scope];
        const label = [dates, month ? `${month} 月` : '', scopeLabel,
          gamesFilterState.exclude_tournaments ? '临时排除赛事' : '',
          gamesFilterState.exclude_prelim ? '排除预选赛' : ''].filter(Boolean).join(' · ');
        addPill('period', label || '对比范围');
      }
      if (gamesFilterState.opp_country) {
        const label = window.GoViewerFlags.info(gamesFilterState.opp_country).name;
        addPill('opp_country', `对手：${label}`);
      }
      pills.innerHTML = items.join('');
      pills.hidden = items.length === 0;
      refreshGamesDisclosure();
    }
  }

  function hasGamesPeriod() {
    return Object.entries(EMPTY_GAMES_PERIOD).some(([key, fallback]) => gamesFilterState[key] !== fallback);
  }

  function resetGamesFilters(patch = {}) {
    Object.assign(gamesFilterState, {
      q: '',
      category: 'all',
      stage: 'all',
      strict: false,
      color: 'all',
      outcome: 'all',
      cwa_rating: 'all',
      match_scope: defaultGamesScope(),
      sgf_only: false,
      year: null,
      opp_country: '',
      ...EMPTY_GAMES_PERIOD
    }, patch);
  }

  function applyExternalGamesFilter(patch) {
    resetGamesFilters(patch);
    gamesPage = 1;
    syncGamesFilterControls();
    writeGamesUrl('push');
    renderGames();
    document.getElementById('playerGamesSection')?.scrollIntoView({behavior: 'smooth', block: 'start'});
  }

  function careerYearSpan(years = []) {
    return years.length < 2 ? '' : years[0] === years[1] ? String(years[0]) : years.join('—');
  }

  function mobileGamesResult(outcome, detail) {
    const {key, label} = outcome;
    if (!detail || detail === label) return label;
    if (key === 'win' || key === 'loss') {
      if (detail.endsWith(label)) return detail;
      if (/^(?:中盘|超时|不战|弃权|[0-9]+(?:\.[0-9]+)?[目子])$/.test(detail)) return detail + label;
    }
    return [label, detail].filter(Boolean).join(' ');
  }

  function gamesRowHtml(row) {
    const labels = M.matchListLabels(row, row.roundName);
    const editionMeta = labels.smallCompilation ? String(row.editionMeta || '').replace(/^第[^ ·]+届\s*(?:·\s*)?/, '') : row.editionMeta;
    const flag = row.opponent.id ? window.GoViewerFlags.html(row.opponent, row) : '';
    const name = E(row.opponent.name_zh || '—');
    const opponent = row.opponent.id && !row.opponent.event_only
      ? `<a class="player-games-opponent" href="player.html?id=${encodeURIComponent(row.opponent.id)}">${flag}<span>${name}</span></a>`
      : `<span class="player-games-opponent">${flag}<span>${name}</span></span>`;
    const stone = row.color === 'black' ? 'player-games-stone-black'
      : row.color === 'white' ? 'player-games-stone-white' : 'player-games-stone-none';
    const stoneText = row.color === 'black' ? '黑' : row.color === 'white' ? '白' : '—';
    const rank = M.formatRank(row.opponentRank?.label);
    const opponentRank = row.opponentRank
      ? rank ? ` <span class="historical-rank-label" data-rank-scope="games">${E(rank)}</span>` : ''
      : M.currentRankHtml(row.opponent, 'games');
    const tone = row.outcome.key === 'loss' ? 'player-games-loss'
      : row.outcome.key === 'win' ? '' : `table-status-${row.outcome.key}`;
    const resultDetail = M.playerResultDetail(row.outcome);
    const mobileResult = mobileGamesResult(row.outcome, resultDetail);
    const detail = resultDetail && resultDetail !== row.outcome.label
      ? `<small class="player-games-detail">${E(resultDetail)}</small>` : '';
    const link = window.GoViewerUI.match.href(row.editionId, row.id);
    const sgfBtn = row.hasSgf
      ? `<a class="btn btn-small player-games-sgf-btn" href="${link}&amp;tab=sgf" data-sgf-link="1" aria-label="查看棋谱" title="查看棋谱">棋谱</a>`
      : '';
    return `<tr role="row" data-player-game="${E(row.id)}" data-edition-id="${E(row.editionId)}">
      <td role="cell" data-label="日期" class="player-games-date"><a class="player-games-match-link" href="${link}">${E(M.dateKey(row.date) || row.date || '—')}</a></td>
      <td role="cell" data-label="赛事／届次" class="player-games-edition match-event"><a href="tournaments.html?ed=${encodeURIComponent(row.editionId)}">${E(labels.tournament || '—')}</a>${M.unofficialBadge(row.category, row.statistics_scope, row.id)}${M.cwaRatingBadge(row.cwa_rated)}<small>${E(editionMeta || '—')}</small></td>
      <td role="cell" class="match-round" data-label="轮次">${E(M.hideRoundParticipantCount(labels.round) || '—')}</td>
      <td role="cell" class="match-opponent" data-label="对手">${opponent}${opponentRank}</td>
      <td role="cell" data-label="黑白" class="player-games-color"><span class="player-games-stone ${stone}">${stoneText}</span></td>
      <td role="cell" data-label="赛果" class="player-games-result"><span class="mobile-outcome">${stoneText === '—' ? '' : `<span data-stone="${row.color}">执${stoneText}</span> `}<span class="table-status ${tone}">${E(mobileResult)}</span></span><div class="player-games-result-cell"><div class="player-games-result-wrap"><span class="table-status ${tone}">${E(row.outcome.label)}</span></div>${detail}</div></td>
      <td role="cell" data-label="棋谱" class="player-games-sgf-col">${sgfBtn || '<span class="player-games-sgf-none">—</span>'}</td>
    </tr>`;
  }

  async function renderGames() {
    if (aborted) return;
    const body = document.getElementById('playerGamesBody');
    const summaryEl = document.getElementById('playerGamesSummary');
    if (!body || !summaryEl) return;
    gamesStarted = true;
    const token = ++gamesToken;
    if (gamesController) gamesController.abort();
    gamesController = new AbortController();

    const {q, category, stage, strict, color, outcome, match_scope, cwa_rating, sgf_only, sort, year, opp_country} = gamesFilterState;
    const isFiltered = Boolean(q || category !== 'all' || stage !== 'all' || strict
      || color !== 'all' || outcome !== 'all' || match_scope !== defaultGamesScope() || cwa_rating !== 'all'
      || sgf_only || year || opp_country || hasGamesPeriod());
    document.getElementById('gamesResetFilters').hidden = !isFiltered;
    lastGamesSlice = [];
    if (btnExportGamesCsv) btnExportGamesCsv.disabled = true;
    body.setAttribute('aria-busy', 'true');

    let payload;
    try {
      const params = {
        q, category, stage,
        strict: category !== 'world' && strict ? '1' : undefined,
        color, outcome,
        cwa_rating: cwa_rating !== 'all' ? cwa_rating : undefined,
        match_scope: match_scope !== 'all' ? match_scope : undefined,
        sgf_only: sgf_only ? '1' : undefined,
        sort,
        year: year || undefined,
        opp_country: opp_country || undefined,
        opp_country_basis: opp_country ? opponentRegionBasis() : undefined,
        page: gamesPage,
        page_size: gamesPageSize
      };
      for (const [key, fallback] of Object.entries(EMPTY_GAMES_PERIOD)) {
        if (gamesFilterState[key] !== fallback) params[key] = gamesFilterState[key];
      }
      payload = await dataClient.playerGames(activePlayer.id || query, params, {controller: gamesController});
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (token !== gamesToken || aborted) return;
      body.removeAttribute('aria-busy');
      summaryEl.innerHTML = '<span>对局加载失败</span> <button type="button" class="btn btn-small">重试</button>';
      summaryEl.querySelector('button').onclick = renderGames;
      return;
    }
    if (token !== gamesToken || aborted) return;
    body.removeAttribute('aria-busy');
    summaryEl.removeAttribute('aria-busy');

    const {items: slice, counts, total, page: pagination} = payload;
    const {total: filteredCount, pages: totalPages} = pagination;
    gamesPage = pagination.page;
    const formalOnly = recordMode === 'formal' && match_scope === 'formal';
    const summary = [
      formalOnly ? `正式对局 ${filteredCount} 局` : isFiltered ? `筛选 ${filteredCount} / ${total} 局` : `共 ${total} 局`,
      `${counts.win || 0} 胜 ${counts.loss || 0} 负`,
    ];
    for (const [key, label] of [['no_result', '无胜负'], ['draw', '和棋'], ['forfeit', '含弃权／不战'], ['review', '统计待核'], ['scheduled', '未开赛'], ...(publicMode ? [] : [['pending', '待定']])]) {
      if (counts[key]) summary.push(`${label} ${counts[key]}`);
    }
    const unoffTotal = counts.unofficial || 0;
    const unoffCounted = counts.unofficial_counted || 0;
    const unoffUncounted = counts.unofficial_uncounted ?? Math.max(0, unoffTotal - unoffCounted);
    if (unoffTotal) {
      summary[1] = '战绩 ' + summary[1];
      if (unoffCounted && unoffUncounted) {
        summary.push(`非正式 ${unoffTotal} 局（${unoffCounted} 局计入战绩，${unoffUncounted} 局不计战绩）`);
      } else if (unoffCounted) {
        summary.push(`含计入战绩的非正式对局 ${unoffCounted} 局`);
      } else {
        summary.push(`另含不计战绩的非正式对局 ${unoffUncounted} 局`);
      }
    }
    summaryEl.textContent = summary.join(' · ');

    const navEl = document.getElementById('playerGamesNav');
    if (navEl && formalOnly && isFiltered) {
      navEl.textContent = '历史对局';
      navEl.removeAttribute('aria-label');
    } else if (navEl && total >= 0) {
      const navTotal = formalOnly ? filteredCount : total;
      const count = document.createElement('small');
      count.className = 'player-nav-count';
      count.textContent = ' ' + navTotal;
      navEl.replaceChildren('历史对局', count);
      navEl.setAttribute('aria-label', '历史对局，共 ' + navTotal + ' 局');
    }

    if (!latestSummaryData && !isFiltered && sort === 'desc' && gamesPage === 1) {
      const recent = slice.filter(r => M.countsForRecord(r) && r.outcome && (r.outcome.key === 'win' || r.outcome.key === 'loss')).slice(0, 10).reverse().map(r => ({
        id: r.id, editionId: r.editionId, date: r.date, tournament: r.tournament,
        opponent_name: r.opponent?.name_zh || '—', outcome: r.outcome.key,
        outcome_label: r.outcome.label, hasSgf: r.hasSgf
      }));
      renderRecentFormFromSummary(recent, null);
    }

    if (!slice.length) {
      body.innerHTML = `<p class="player-games-empty">${isFiltered ? '没有符合筛选条件的对局。' : '暂无对局记录。'}</p>`;
      return;
    }

    lastGamesSlice = slice;
    if (btnExportGamesCsv) btnExportGamesCsv.disabled = false;
    const rowsHtml = slice.map(gamesRowHtml).join('');
    const existingTbody = body.querySelector('.player-games-table tbody');
    const orderLabel = gamesFilterState.sort === 'asc' ? '按日期升序' : '按日期倒序';
    const tableLabel = `${activePlayer.name_zh || ''}历史对局，${orderLabel}，共 ${filteredCount} 局`;
    if (existingTbody) {
      existingTbody.innerHTML = rowsHtml;
      existingTbody.closest('table').setAttribute('aria-label', tableLabel);
    } else {
      body.innerHTML = `<div class="player-games-scroll" tabindex="0" role="region" aria-label="${E(activePlayer.name_zh || '')}历史对局，可滚动查看">
        <table role="table" class="mobile-game-table matches-table player-games-table data-table" aria-label="${E(tableLabel)}">
          <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">日期</th><th role="columnheader" scope="col">赛事／届次</th><th role="columnheader" scope="col">轮次</th><th role="columnheader" scope="col">对手</th><th role="columnheader" scope="col">黑白</th><th role="columnheader" scope="col">赛果</th><th role="columnheader" scope="col">棋谱</th></tr></thead>
          <tbody role="rowgroup">${rowsHtml}</tbody>
        </table></div><div class="table-pager player-games-pager"></div>`;
    }

    window.GoViewerUI.pager.render(body.querySelector('.player-games-pager'), {
      page: gamesPage, pages: totalPages, hideSingle: true,
      ids: {prev: 'playerGamesPrev', next: 'playerGamesNext', info: 'playerGamesPageInfo'},
      labels: {info: (page, pages) => page + ' / ' + pages},
      onPageChange(page) {
        gamesPage = page;
        writeGamesUrl('replace');
        renderGames();
      },
    });
  }

  const gamesMore = document.getElementById('gamesMoreFilters');
  function refreshGamesDisclosure() {
    const f = gamesFilterState;
    // 姓名搜索、胜负/有谱/世界大赛快捷键及已选标签已经可见。
    const count = [!['all', 'world'].includes(f.category), f.color !== 'all',
      !['all', 'win', 'loss'].includes(f.outcome)].filter(Boolean).length;
    gamesMore.querySelector('summary').textContent = !window.GoViewerUI.mobile.matches ? '更多筛选'
      : gamesMore.open ? '收起筛选' : count ? `更多筛选 · ${count}` : '更多筛选';
  }
  gamesMore.addEventListener('toggle', refreshGamesDisclosure);
  window.GoViewerUI.mobile.addEventListener('change', refreshGamesDisclosure);

  const btnExportGamesCsv = document.getElementById('btnExportGamesCsv');
  if (btnExportGamesCsv) {
    const exportHome = btnExportGamesCsv.parentElement;
    const placeExport = () => (window.GoViewerUI.mobile.matches ? gamesMore : exportHome).append(btnExportGamesCsv);
    window.GoViewerUI.mobile.addEventListener('change', placeExport);
    placeExport();
    btnExportGamesCsv.onclick = () => {
      if (document.body.dataset.spoiler === 'hidden') return;
      if (!lastGamesSlice.length) return;
      const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['日期', '赛事', '届次', '轮次', '对手', '黑白', '赛果', '赛果详情', '棋谱'];
      const lines = [header.map(csvCell).join(',')];
      for (const r of lastGamesSlice) {
        const labels = M.matchListLabels(r, r.roundName);
        lines.push([
          M.dateKey(r.date) || r.date || '',
          labels.tournament || '',
          labels.smallCompilation ? String(r.editionMeta || '').replace(/^第[^ ·]+届\s*(?:·\s*)?/, '') : (r.editionMeta || ''),
          labels.round || '',
          r.opponent?.name_zh || '',
          r.color === 'black' ? '黑' : r.color === 'white' ? '白' : '',
          r.outcome?.label || '',
          M.playerResultDetail(r.outcome),
          r.hasSgf ? '有' : '无'
        ].map(csvCell).join(','));
      }
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {type: 'text/csv;charset=utf-8'});
      const safeName = (activePlayer.name_zh || query || 'player').replace(/[<>:"/\\|?*]/g, '_');
      downloadBlob(blob, `${safeName}_历史对局.csv`);
    };
  }

  const gamesToolbar = document.getElementById('playerGamesToolbar');
  const gamesControls = {
    gamesQueryInput: 'q', gamesCategoryFilter: 'category', gamesStageFilter: 'stage',
    gamesYearFilter: 'year', gamesOppCountryFilter: 'opp_country',
    gamesStrictOnly: 'strict', gamesColorFilter: 'color',
    gamesResultFilter: 'outcome', gamesScopeFilter: 'match_scope', gamesCwaFilter: 'cwa_rating', gamesSgfOnly: 'sgf_only', gamesSortOrder: 'sort'
  };
  let gamesSearchTimer;
  function refreshGames(push = false) {
    clearTimeout(gamesSearchTimer);
    gamesPage = 1;
    syncGamesFilterControls();
    writeGamesUrl(push ? 'push' : 'replace');
    renderGames();
  }
  syncGamesFilterControls();

  gamesToolbar.addEventListener('input', event => {
    if (event.target.id !== 'gamesQueryInput') return;
    gamesFilterState.q = event.target.value.trim().slice(0, 120);
    ++gamesToken;
    clearTimeout(gamesSearchTimer);
    gamesSearchTimer = setTimeout(() => refreshGames(false), 180);
  });
  gamesToolbar.addEventListener('change', event => {
    const control = event.target;
    if (control.id === 'gamesQueryInput') return;
    if (control.id === 'gamesPageSize') {
      gamesPageSize = Number(control.value);
    } else {
      const key = gamesControls[control.id];
      if (!key) return;
      if (key === 'year') {
        const n = parseInt(control.value, 10);
        gamesFilterState.year = Number.isFinite(n) && n >= 1900 && n <= 2100 ? n : null;
      } else {
        gamesFilterState[key] = control.type === 'checkbox' ? control.checked : control.value;
      }
    }
    refreshGames(false);
  });
  gamesToolbar.addEventListener('click', event => {
    const chipBtn = event.target instanceof Element ? event.target.closest('[data-games-chip]') : null;
    if (chipBtn) {
      const chip = chipBtn.dataset.gamesChip;
      if (chip === 'all') {
        resetGamesFilters();
      } else if (chip === 'win' || chip === 'loss') {
        gamesFilterState.outcome = gamesFilterState.outcome === chip ? 'all' : chip;
      } else if (chip === 'sgf') {
        gamesFilterState.sgf_only = !gamesFilterState.sgf_only;
      } else if (chip === 'world') {
        if (gamesFilterState.category === 'world') {
          gamesFilterState.category = 'all';
          if (gamesFilterState.stage === 'main') gamesFilterState.stage = 'all';
        } else {
          gamesFilterState.category = 'world';
          gamesFilterState.stage = 'main';
        }
      }
      refreshGames(true);
      return;
    }
    const pillBtn = event.target instanceof Element ? event.target.closest('[data-clear-pill]') : null;
    if (pillBtn) {
      const key = pillBtn.dataset.clearPill;
      if (key === 'stage') gamesFilterState.stage = 'all';
      else if (key === 'cwa_rating') gamesFilterState.cwa_rating = 'all';
      else if (key === 'match_scope') gamesFilterState.match_scope = defaultGamesScope();
      else if (key === 'strict') gamesFilterState.strict = false;
      else if (key === 'year') gamesFilterState.year = null;
      else if (key === 'period') Object.assign(gamesFilterState, EMPTY_GAMES_PERIOD);
      else if (key === 'opp_country') gamesFilterState.opp_country = '';
      refreshGames(true);
    }
  });
  document.getElementById('gamesResetFilters').onclick = () => {
    resetGamesFilters();
    refreshGames(true);
  };

  window.addEventListener('popstate', () => {
    if (careerReady) {
      requestedCareerScope = new URLSearchParams(location.search).get('career_scope') || 'world';
      render();
    }
    const {page, pageSize, ...next} = readGamesUrlState();
    if (!isCwaPlayer(activePlayer)) next.cwa_rating = 'all';
    if (next.category === 'women_world' && !career.canShowWomen(activePlayer)) {
      Object.assign(next, {category: 'all', stage: 'all', strict: false});
    }
    const changed = Object.keys(next).some(key => next[key] !== gamesFilterState[key])
      || page !== gamesPage || pageSize !== gamesPageSize;
    if (!changed) return;
    Object.assign(gamesFilterState, next);
    gamesPage = page;
    gamesPageSize = pageSize;
    syncGamesFilterControls();
    renderGames();
  });

  // ---------------------------------------------------------------------------
  // 生涯战绩矩阵：自动懒加载 + O(1) 索引 + 列高亮与悬停卡 + 白名单截图导出
  // ---------------------------------------------------------------------------
  let hasCareerRows = false;
  let exportingCareer = false;
  let exportingAnalytics = false;
  let careerLoading = false;
  let careerReady = false;
  let indexById = new Map();

  async function publicCareerMatches(playerId, signal) {
    const load = page => dataClient.search({player: playerId, page, page_size: 100, sort: 'date_asc',
      matrix_entries: '1', matrix_compact: '1'}, {signal});
    const first = await load(1);
    const matches = [];
    const count = first.page?.pages;
    if (!Number.isInteger(count)) throw new Error('生涯对局分页无效');
    function append(result, page) {
      if (!Array.isArray(result.items) || result.page?.index !== page || result.page.pages !== count
          || result.page.total !== first.page.total || result.data_version !== first.data_version) {
        throw new Error('生涯对局分页不一致');
      }
      matches.push(...result.items);
    }
    append(first, 1);
    for (let page = 2; page <= count; page += 3) {
      const batch = await Promise.all(Array.from({length: Math.min(3, count - page + 1)},
        (_, offset) => load(page + offset)));
      batch.forEach((result, offset) => append(result, page + offset));
    }
    if (matches.length !== first.page.total || new Set(matches.map(item => item.id)).size !== matches.length) {
      throw new Error('生涯对局数量不一致');
    }
    return {matches, version: first.data_version};
  }

  async function hydratePublicCareer(player) {
    const directory = [];
    const controller = new AbortController();
    const cancel = () => controller.abort();
    window.addEventListener('pagehide', cancel);
    let matches;
    try {
      const [catalog, games] = await Promise.all([
        dataClient.catalogAllPages(100, items => directory.push(...items), true, {signal: controller.signal}),
        publicCareerMatches(player.id, controller.signal),
      ]);
      if (controller.signal.aborted || catalog.data_version !== games.version ||
          (games.version && dataClient.currentVersion !== games.version)) {
        throw new Error('资料版本已更新');
      }
      matches = games.matches;
    } finally {
      window.removeEventListener('pagehide', cancel);
      cancel();
    }
    index.splice(0, index.length, ...directory);
    indexById = new Map(index.map(item => [item.id, item]));
    const byEdition = new Map();
    for (const match of matches) {
      if (!indexById.has(match.edition_id)) continue;
      if (!byEdition.has(match.edition_id)) byEdition.set(match.edition_id, []);
      byEdition.get(match.edition_id).push(match);
    }
    for (const [editionId, editionMatches] of byEdition) {
      const meta = indexById.get(editionId) || {};
      const sample = editionMatches[0] || {};
      const rounds = new Map();
      for (const match of editionMatches) {
        const key = match.round_id || 'round';
        if (!rounds.has(key)) {
          rounds.set(key, {id: key, edition_id: editionId, round_name: match.round_name || '',
            round_order: match.round_order || 0, matches: []});
        }
        rounds.get(key).matches.push(match);
      }
      allData[editionId] = {
        tournament: {id: meta.tournament_id || sample.tournament_id,
          short_name: meta.tournament_short || sample.tournament_short,
          name_zh: meta.tournament_name || sample.tournament_name,
          category: meta.category || sample.category,
          domestic_country: meta.domestic_country || null},
        edition: {id: editionId, year: meta.year ?? sample.year, edition_number: meta.edition_number ?? sample.edition_number,
          champion_id: meta.champion_id, runner_up_id: meta.runner_up_id,
          third_place_id: meta.third_place_id, fourth_place_id: meta.fourth_place_id,
          finals_score: meta.finals_score, start_date: meta.start_date,
          end_date: meta.end_date, status: meta.status},
        champion: {id: meta.champion_id}, runner_up: {id: meta.runner_up_id},
        third_place: {id: meta.third_place_id}, fourth_place: {id: meta.fourth_place_id},
        rounds: [...rounds.values()], roster: [], podium_groups: meta.matrix_podium_groups || []
      };
    }
  }

  async function loadCareer(player) {
    if (publicMode) return hydratePublicCareer(player);
    const payload = await dataClient.playerCareer(player.id, true);
    index.splice(0, index.length, ...payload.catalog);
    indexById = new Map(index.map(item => [item.id, item]));
    Object.assign(allData, payload.editions || {});
  }

  let requestedCareerScope = new URLSearchParams(location.search).get('career_scope') || 'world';

  function refreshDomesticOptions() {
    const info = career.resolveDomestic(index, allData, activePlayer);
    const select = document.getElementById('careerCategory');
    if (!select) return info;
    if (!career.canShowWomen(activePlayer)) select.querySelector('option[value="women_world"]')?.remove();
    select.querySelectorAll('option[value="domestic"], option[value^="domestic:"]').forEach(opt => opt.remove());
    for (const c of info.countries) {
      const opt = document.createElement('option');
      opt.value = c.code === info.primaryCountry ? 'domestic' : 'domestic:' + c.code;
      opt.textContent = '国内赛事（' + c.label + '）';
      select.appendChild(opt);
    }
    const explicitPrimary = 'domestic:' + info.primaryCountry;
    const intended = requestedCareerScope === explicitPrimary ? 'domestic' : requestedCareerScope;
    select.value = [...select.options].some(o => o.value === intended) ? intended : 'world';
    requestedCareerScope = select.value;
    const url = new URL(location.href);
    if (requestedCareerScope === 'world') url.searchParams.delete('career_scope');
    else if (requestedCareerScope === 'domestic') url.searchParams.set('career_scope', explicitPrimary);
    else url.searchParams.set('career_scope', requestedCareerScope);
    if (url.href !== location.href) history.replaceState(history.state, '', url);
    return info;
  }

  function render() {
    const resolvedDomestic = refreshDomesticOptions();
    const categorySelect = document.getElementById('careerCategory');
    const selected = categorySelect.value;
    const isDomestic = selected === 'domestic' || selected.startsWith('domestic:');
    const domesticCode = selected.startsWith('domestic:')
      ? selected.slice('domestic:'.length)
      : resolvedDomestic.primaryCountry;
    const domesticLabel = domesticCode ? career.countryLabel(domesticCode) : '';
    const matrix = isDomestic
      ? career.build(index, allData, activePlayer, {category: 'domestic', country: domesticCode})
      : career.build(index, allData, activePlayer, {category: selected});
    const titleEl = document.getElementById('careerTitle');
    if (titleEl) titleEl.textContent = isDomestic ? '国内战绩' : '国际战绩';
    hasCareerRows = matrix.rows.length > 0;
    const exportBtn = document.getElementById('btnExportCareer');
    if (exportBtn && !exportingCareer) exportBtn.disabled = !hasCareerRows;
    const target = document.getElementById('careerMatrix');
    if (!matrix.rows.length) {
      const emptyLabels = {
        world: '暂未收录世界大赛战绩。',
        women_world: '暂未收录女子世界大赛战绩。',
        international: '暂未收录其他国际比赛战绩。'
      };
      target.innerHTML = isDomestic
        ? `<p class="career-empty">暂未收录${E(domesticLabel)}国内赛事战绩。</p>`
        : `<p class="career-empty">${emptyLabels[selected] || '暂未收录国际赛事战绩。'}</p>`;
      return;
    }
    const cell = ({meta, result}, colIdx) => {
      const prefix = `${meta.tournament_short} ${M.editionLabel(meta)} · ${M.editionYearLabel(meta)}年`;
      if (!result) {
        return `<a class="career-result career-unknown" href="tournaments.html?ed=${encodeURIComponent(meta.id)}" data-col-idx="${colIdx}" title="${E(prefix)}：暂无该棋手参赛记录" aria-label="${E(prefix)}：暂无该棋手参赛记录">?</a>`;
      }
      const title = `${prefix}：${result.label}；${result.detail}`;
      return `<a class="career-result ${result.tone ? `career-${result.tone}` : ''} ${result.ongoing ? 'career-ongoing' : ''} ${result.zeroWins ? 'career-zero-wins' : ''} ${result.nongshimStreak >= 5 ? 'career-nongshim-streak' : ''}" href="tournaments.html?ed=${encodeURIComponent(meta.id)}" title="${E(title)}" aria-label="${E(title)}" data-career-edition="${E(meta.id)}" data-col-idx="${colIdx}" data-hover-head="${E(prefix)}" data-hover-stage="${E(result.label)}" data-hover-detail="${E(result.detail)}">${E(result.label)}${result.relayFinisher ? '<small class="career-relay-finisher">终结</small>' : ''}${result.ongoing ? '<small>进行中</small>' : ''}</a>`;
    };
    const tableTitle = isDomestic
      ? `${activePlayer.name_zh}${domesticLabel}国内赛事年度战绩`
      : `${activePlayer.name_zh}国际赛事年度战绩`;
    const regionLabel = isDomestic
      ? `${activePlayer.name_zh}${domesticLabel}国内战绩表，可横向滚动`
      : `${activePlayer.name_zh}国际战绩表，可横向滚动`;
    const yearOrder = document.getElementById('careerYearOrder')?.value || 'asc';
    const orderIndices = matrix.years.map((_, i) => i);
    if (yearOrder === 'desc') orderIndices.reverse();
    const rowSummary = row => {
      if (row.medalEvent) {
        const medals = row.cells.flatMap(cell => cell.editions.map(ed => ed.result?.medalRank));
        const parts = [[1, 'gold', '金'], [2, 'silver', '银'], [3, 'top4', '铜']]
          .map(([rank, style, label]) => {
            const count = medals.filter(value => value === rank).length;
            return count ? '<span class="career-sum-' + style + '">' + label + count + '</span>' : '';
          }).filter(Boolean);
        return parts.length ? parts.join(' ') : '<span class="career-no-edition">—</span>';
      }
      let c1 = 0, c2 = 0, c4 = 0;
      for (const c of row.cells) {
        for (const ed of c.editions) {
          const tone = ed.result?.tone;
          if (tone === 'champion') c1 += 1;
          else if (tone === 'runner') c2 += 1;
          else if (tone === 'third' || tone === 'fourth') c4 += 1;
        }
      }
      const parts = [];
      if (c1) parts.push(`<span class="career-sum-gold">冠${c1}</span>`);
      if (c2) parts.push(`<span class="career-sum-silver">亚${c2}</span>`);
      if (c4) parts.push(`<span class="career-sum-top4">四强${c4}</span>`);
      return parts.length ? parts.join(' ') : '<span class="career-no-edition">—</span>';
    };
    const sectionLabel = label => `<tr class="career-group-heading"><th scope="rowgroup" colspan="${matrix.years.length + 2}" style="text-align:left">${label}</th></tr>`;
    const rowsHtml = (rows, groupLabel = '') => rows.length ? `<tbody>${groupLabel ? sectionLabel(groupLabel) : ''}${rows.map(row => `<tr><th scope="row">${E(row.name)}</th>${orderIndices.map((origIdx, dispIdx) => {
      const c = row.cells[origIdx];
      return `<td data-col-idx="${dispIdx}">${c.editions.length ? c.editions.map(ed => cell(ed, dispIdx)).join('') : '<span class="career-no-edition" title="该年暂无对应届次">—</span>'}</td>`;
    }).join('')}<td class="career-sum-col">${rowSummary(row)}</td></tr>`).join('')}</tbody>` : '';
    target.innerHTML = `<div class="career-scroll" tabindex="0" role="region" aria-label="${E(regionLabel)}"><table class="career-matrix"><caption>${E(tableTitle)}</caption><thead><tr><th scope="col">赛事</th>${orderIndices.map((origIdx, dispIdx) => `<th scope="col" data-col-idx="${dispIdx}">${matrix.years[origIdx]}</th>`).join('')}<th scope="col" class="career-sum-col">合计</th></tr></thead>${rowsHtml(matrix.rows.filter(row => !row.team))}${rowsHtml(matrix.rows.filter(row => row.team), '团体与联赛')}</table></div><div id="careerMatrixTooltip" class="career-matrix-tooltip" role="tooltip" hidden></div>`;
  }

  // 战绩矩阵列高亮与悬停卡片（事件委托，无需每次渲染重绑）。
  const matrixWrap = document.getElementById('careerMatrix');
  if (matrixWrap) {
    document.getElementById('careerYearOrder')?.addEventListener('change', () => {
      if (careerReady) render();
    });
    let activeColIdx = null;
    let activeRowEl = null;
    const setRowHighlight = tr => {
      if (activeRowEl === tr) return;
      if (activeRowEl) activeRowEl.classList.remove('is-row-hover');
      activeRowEl = tr;
      if (activeRowEl) activeRowEl.classList.add('is-row-hover');
    };
    const setColHighlight = idx => {
      if (activeColIdx === idx) return;
      if (activeColIdx !== null) {
        matrixWrap.querySelectorAll(`[data-col-idx="${activeColIdx}"].is-col-hover`).forEach(el => el.classList.remove('is-col-hover'));
      }
      activeColIdx = idx;
      if (idx !== null) {
        matrixWrap.querySelectorAll(`[data-col-idx="${idx}"]`).forEach(el => el.classList.add('is-col-hover'));
      }
    };
    const showMatrixTip = el => {
      const tip = document.getElementById('careerMatrixTooltip');
      if (!tip || !el.dataset.hoverHead) return;
      if (window.GoViewerSpoiler?.isHidden?.() && !el.closest('td')?.classList.contains('spoiler-revealed')) {
        hideMatrixTip();
        return;
      }
      tip.innerHTML = `<strong>${E(el.dataset.hoverHead)}</strong><span>${E(el.dataset.hoverStage || '')}</span>${el.dataset.hoverDetail ? `<small>${E(el.dataset.hoverDetail)}</small>` : ''}`;
      tip.hidden = false;
      const wrapRect = matrixWrap.getBoundingClientRect();
      const cellRect = el.getBoundingClientRect();
      const left = Math.max(8, Math.min(wrapRect.width - 230, cellRect.left - wrapRect.left));
      const top = Math.max(8, cellRect.bottom - wrapRect.top + 6);
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };
    const hideMatrixTip = () => {
      const tip = document.getElementById('careerMatrixTooltip');
      if (tip) tip.hidden = true;
    };
    matrixWrap.addEventListener('mouseover', event => {
      const target = event.target instanceof Element ? event.target : null;
      const cellEl = target?.closest('[data-col-idx]');
      setColHighlight(cellEl ? cellEl.dataset.colIdx : null);
      setRowHighlight(target?.closest('tbody tr') || null);
      const resEl = target?.closest('a.career-result[data-hover-head]');
      if (resEl) showMatrixTip(resEl);
      else hideMatrixTip();
    });
    matrixWrap.addEventListener('mouseout', event => {
      const rel = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (!rel || !matrixWrap.contains(rel)) {
        setColHighlight(null);
        setRowHighlight(null);
        hideMatrixTip();
      }
    });
    matrixWrap.addEventListener('focusin', event => {
      const resEl = event.target instanceof Element ? event.target.closest('a.career-result[data-hover-head]') : null;
      if (resEl) {
        setColHighlight(resEl.dataset.colIdx);
        showMatrixTip(resEl);
      }
    });
    matrixWrap.addEventListener('focusout', () => {
      setColHighlight(null);
      hideMatrixTip();
    });
  }

  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const EXPORT_STYLE_WHITELIST = [
    'box-sizing', 'display', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content', 'gap',
    'width', 'min-width', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'background-color', 'color', 'border-top-width', 'border-top-style', 'border-top-color',
    'border-right-width', 'border-right-style', 'border-right-color',
    'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
    'border-left-width', 'border-left-style', 'border-left-color', 'border-radius',
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
    'text-align', 'text-decoration', 'white-space', 'vertical-align',
    'border-collapse', 'border-spacing', 'opacity'
  ];
  const EXPORT_RICH_WHITELIST = [
    'grid-template-columns', 'grid-column', 'row-gap', 'column-gap', 'flex', 'flex-grow', 'flex-shrink',
    'height', 'min-height', 'max-width', 'overflow', 'text-overflow', 'box-shadow', 'font-variant-numeric',
    'object-fit', 'list-style-type', 'list-style-position'
  ];
  const EXPORT_SVG_WHITELIST = [
    'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin', 'stroke-linecap', 'text-anchor'
  ];
  const exportFlagCache = new Map();

  function copyStyled(source, copy, includeRich = false) {
    const style = getComputedStyle(source);
    const props = includeRich ? [...EXPORT_STYLE_WHITELIST, ...EXPORT_RICH_WHITELIST] : EXPORT_STYLE_WHITELIST;
    for (const key of props) {
      const val = style.getPropertyValue(key);
      if (val) copy.style.setProperty(key, val);
    }
    if (includeRich && source instanceof SVGElement) {
      for (const key of EXPORT_SVG_WHITELIST) {
        const val = style.getPropertyValue(key);
        if (val) copy.style.setProperty(key, val);
      }
      if (source.tagName.toLowerCase() === 'svg') {
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const vb = source.viewBox?.baseVal;
        const rect = source.getBoundingClientRect();
        if (vb && vb.width > 0 && vb.height > 0) {
          const svgW = rect.width > vb.width ? Math.ceil(rect.width) : Math.ceil(vb.width);
          const svgH = rect.width > vb.width ? Math.ceil(rect.height) : Math.ceil(vb.height);
          copy.setAttribute('width', String(svgW));
          copy.setAttribute('height', String(svgH));
          Object.assign(copy.style, {
            width: svgW + 'px',
            height: svgH + 'px',
            minWidth: '0',
            maxWidth: 'none'
          });
        }
      }
    }
    if (includeRich && source.matches('.career-winbar > span') && source.style.width) {
      copy.style.width = source.style.width;
    }
    copy.style.transition = 'none';
    copy.style.animation = 'none';
    copy.style.caretColor = 'transparent';
    for (const attr of [...copy.attributes]) {
      if (/^on/i.test(attr.name) || attr.name === 'id' || attr.name.startsWith('data-')) copy.removeAttribute(attr.name);
    }
    if (style.position === 'sticky') copy.style.position = 'static';
    if (copy.tagName === 'A') copy.removeAttribute('href');
    if (source.tagName === 'TABLE') copy.style.removeProperty('height');
    [...source.children].forEach((child, i) => {
      if (copy.children[i]) copyStyled(child, copy.children[i], includeRich);
    });
  }

  async function inlineExportImages(rootEl) {
    const imgs = [...rootEl.querySelectorAll('img')];
    await Promise.all(imgs.map(async img => {
      const src = img.getAttribute('src');
      if (!src || src.startsWith('data:')) return;
      const embedded = window.GO_EXPORT_FLAGS?.[src] || exportFlagCache.get(src);
      if (embedded) {
        img.setAttribute('src', embedded);
        img.removeAttribute('srcset');
        return;
      }
      try {
        const resp = await fetch(src);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const ct = resp.headers.get('content-type') || '';
        let dataUri;
        if (ct.includes('svg') || src.toLowerCase().endsWith('.svg')) {
          const text = await resp.text();
          dataUri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
        } else {
          const blob = await resp.blob();
          dataUri = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('read failed'));
            reader.readAsDataURL(blob);
          });
        }
        exportFlagCache.set(src, dataUri);
        img.setAttribute('src', dataUri);
        img.removeAttribute('srcset');
      } catch (_) {
        img.remove();
      }
    }));
  }

  async function rasterizeSvg(svgText, width, height) {
    svgText = await window.GoViewerExportStyle.embedSvgFonts(svgText);
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('截图生成失败，请稍后重试。'));
    });
    const scale = Math.min(2, 16384 / Math.max(width, height), Math.sqrt(24000000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器无法生成 PNG 截图。');
    ctx.scale(scale, scale);
    ctx.drawImage(image, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('PNG 生成失败，请稍后重试。')),
      'image/png'
    ));
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    if (document.body.dataset.spoiler !== 'hidden') link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function exportCareerSnapshot() {
    if (document.body.dataset.spoiler === 'hidden') return;
    const section = document.getElementById('playerCareerSection');
    const liveTable = section?.querySelector('.career-matrix');
    const liveSelect = document.getElementById('careerCategory');
    if (!section || !liveTable || !liveSelect || exportingCareer) return;
    const exportBtn = document.getElementById('btnExportCareer');
    exportingCareer = true;
    if (exportBtn) {
      exportBtn.disabled = true;
      exportBtn.textContent = '导出中…';
    }
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      await nextFrame();
      const sectionStyle = getComputedStyle(section);
      const padX = (parseFloat(sectionStyle.paddingLeft) || 0)
        + (parseFloat(sectionStyle.paddingRight) || 0)
        + (parseFloat(sectionStyle.borderLeftWidth) || 0)
        + (parseFloat(sectionStyle.borderRightWidth) || 0);
      const tableWidth = Math.ceil(Math.max(liveTable.scrollWidth, liveTable.offsetWidth));
      const minSectionWidth = Math.ceil(section.getBoundingClientRect().width);
      const targetWidth = Math.max(minSectionWidth, tableWidth + Math.ceil(padX) + 2);

      const copy = section.cloneNode(true);
      copyStyled(section, copy);
      copy.querySelector('.career-export-btn')?.remove();
      copy.querySelector('.career-matrix-tooltip')?.remove();
      copy.querySelector('#careerYearOrder')?.closest('label')?.remove();
      const copySelect = copy.querySelector('select');
      const scopeLabel = liveSelect.options[liveSelect.selectedIndex]?.textContent?.trim() || '战绩';
      if (copySelect) {
        const selStyle = getComputedStyle(liveSelect);
        const badge = document.createElement('span');
        badge.textContent = scopeLabel;
        Object.assign(badge.style, {
          display: 'inline-block',
          padding: selStyle.padding,
          backgroundColor: selStyle.backgroundColor,
          color: selStyle.color,
          border: selStyle.border,
          borderRadius: selStyle.borderRadius,
          font: selStyle.font,
          lineHeight: selStyle.lineHeight,
          whiteSpace: 'nowrap'
        });
        copySelect.replaceWith(badge);
      }

      for (const el of copy.querySelectorAll('.player-career-heading, .player-career-heading > div, .player-career-actions, .player-career-actions label, .career-legend')) {
        Object.assign(el.style, {width: 'auto', maxWidth: 'none', height: 'auto'});
      }
      const copyScroll = copy.querySelector('.career-scroll');
      if (copyScroll) {
        if (copyScroll.parentElement && copyScroll.parentElement !== copy) {
          Object.assign(copyScroll.parentElement.style, {
            width: 'auto', minWidth: '0', maxWidth: 'none', height: 'auto', minHeight: '0', maxHeight: 'none', overflow: 'visible'
          });
        }
        Object.assign(copyScroll.style, {
          width: 'auto', minWidth: '0', maxWidth: 'none', height: 'auto', minHeight: '0', maxHeight: 'none',
          overflow: 'visible', overflowX: 'visible', overflowY: 'visible'
        });
      }
      const copyTable = copy.querySelector('.career-matrix');
      if (copyTable) {
        Object.assign(copyTable.style, {
          width: '100%', minWidth: tableWidth + 'px', maxWidth: 'none', height: 'auto'
        });
        copyTable.querySelectorAll('caption, thead, tbody, tr, th, td, .career-result').forEach(el => {
          el.style.removeProperty('width');
          el.style.removeProperty('height');
        });
        copyTable.querySelectorAll('th, td').forEach(cell => {
          cell.style.position = 'static';
          cell.style.zIndex = 'auto';
        });
      }
      Object.assign(copy.style, {
        boxSizing: 'border-box', width: targetWidth + 'px', minWidth: '0', maxWidth: 'none',
        height: 'auto', minHeight: '0', maxHeight: 'none', margin: '0', overflow: 'visible', position: 'static'
      });

      const bodyStyle = getComputedStyle(document.body);
      const pageBg = bodyStyle.getPropertyValue('--bg-primary').trim() || bodyStyle.backgroundColor || '#f6f5f2';
      const textColor = bodyStyle.getPropertyValue('--text-main').trim() || bodyStyle.color || '#202124';
      const wrapper = document.createElement('div');
      wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      Object.assign(wrapper.style, {
        boxSizing: 'border-box', width: (targetWidth + 32) + 'px', padding: '16px', margin: '0',
        background: pageBg, color: textColor, fontFamily: bodyStyle.fontFamily,
        position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden'
      });
      wrapper.appendChild(copy);
      const careerWatermark = window.GoViewerExportWatermark?.createHtmlFooter?.({
        width: targetWidth,
        paddingX: 4,
        hasUpperNote: false,
      });
      if (careerWatermark) wrapper.appendChild(careerWatermark);
      document.body.appendChild(wrapper);
      if (copyTable && copyScroll && copyTable.scrollWidth > copyScroll.clientWidth) {
        const extra = Math.ceil(copyTable.scrollWidth - copyScroll.clientWidth) + 2;
        copy.style.width = (targetWidth + extra) + 'px';
        wrapper.style.width = (targetWidth + extra + 32) + 'px';
      }
      const rect = wrapper.getBoundingClientRect();
      const exportWidth = Math.ceil(rect.width);
      const exportHeight = Math.ceil(rect.height);
      wrapper.remove();
      Object.assign(wrapper.style, {position: 'static', left: 'auto', top: 'auto', visibility: 'visible'});

      const titleText = document.getElementById('careerTitle')?.textContent || '生涯战绩';
      const serialized = new XMLSerializer().serializeToString(wrapper);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${exportWidth}" height="${exportHeight}" viewBox="0 0 ${exportWidth} ${exportHeight}">
        <title>${E(`${activePlayer.name_zh} ${titleText}`)}</title><rect width="100%" height="100%" fill="${pageBg}"/>
        <foreignObject x="0" y="0" width="${exportWidth}" height="${exportHeight}">${serialized}</foreignObject></svg>`;
      const pngBlob = await rasterizeSvg(svg, exportWidth, exportHeight);
      const filename = `${activePlayer.name_zh}_${scopeLabel}_年度战绩`.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') + '.png';
      downloadBlob(pngBlob, filename);
    } finally {
      exportingCareer = false;
      if (exportBtn) {
        exportBtn.textContent = '导出图片';
        exportBtn.disabled = !hasCareerRows;
      }
    }
  }

  function normalizeAnalyticsCloneLayout(copy) {
    // 清除手机视口留下的文字宽度，让说明和指标随导出画布重排。
    for (const el of copy.querySelectorAll('.career-interval-note, .career-year-kpi > *')) {
      Object.assign(el.style, {width: 'auto', height: 'auto', minWidth: '0', maxWidth: 'none'});
    }
    for (const svg of copy.querySelectorAll('.career-annual-svg')) {
      Object.assign(svg.style, {width: '100%', height: 'auto', maxHeight: '360px', marginInline: 'auto'});
    }
    // Interval content reflows at the export width. If its live dimensions are kept,
    // the expanded country rows can extend below the section border in the PNG.
    for (const el of copy.querySelectorAll('.career-annual-chart-wrap, .career-annual-scroll, .career-breakdown-grid, .career-breakdown-card, .career-year-detail, .career-interval-body, .career-year-kpis, .career-year-kpi, .career-year-main-grid, .career-year-months, .career-year-events, .career-year-months-grid, .career-year-events-grid, .career-year-splits, .career-year-split-col, ul, li')) {
      el.style.removeProperty('width');
      el.style.removeProperty('min-width');
      el.style.removeProperty('height');
      el.style.maxWidth = 'none';
    }
    // 复制的计算尺寸来自页面原宽度；导出时文字和页脚必须按新宽度重新排版。
    for (const el of copy.querySelectorAll('.career-annual-head, .career-annual-title, .career-annual-title h3, .career-annual-meta, .career-annual-controls, .career-annual-legend, .career-month-col, .career-month-label, .career-month-nums, .career-breakdown-head, .career-breakdown-head h3, .career-breakdown-foot, .career-breakdown-foot-btn, .career-small-sample-label, .career-small-sample-chip, .career-color-diff, .career-year-section-title')) {
      el.style.removeProperty('width');
      el.style.removeProperty('min-width');
      el.style.removeProperty('max-width');
      el.style.removeProperty('height');
      el.style.removeProperty('min-height');
      el.style.removeProperty('max-height');
    }
    for (const el of copy.querySelectorAll('.career-annual-title h3, .career-annual-legend, .career-month-label, .career-small-sample-label, .career-small-sample-chip')) {
      el.style.whiteSpace = 'nowrap';
      el.style.flexShrink = '0';
    }
    for (const el of copy.querySelectorAll('.career-breakdown-foot')) {
      Object.assign(el.style, {height: 'auto', minHeight: '0', flexWrap: 'wrap', alignItems: 'center'});
    }
    for (const el of copy.querySelectorAll('.career-breakdown-foot-btn, .career-small-sample-chip')) {
      Object.assign(el.style, {height: 'auto', minHeight: '0', maxWidth: '100%', lineHeight: '1.5'});
    }
    // Export a full-width header, not the measured width beside mobile controls.
    for (const el of copy.querySelectorAll('.career-year-detail-head, .career-year-detail-title')) {
      Object.assign(el.style, {
        display: 'flex', width: 'auto', minWidth: '0', maxWidth: 'none',
        height: 'auto', minHeight: '0', maxHeight: 'none',
        alignItems: 'center', justifyContent: 'flex-start', flexWrap: 'nowrap'
      });
    }
    for (const el of copy.querySelectorAll('.career-year-badge, .career-year-detail-label')) {
      Object.assign(el.style, {
        width: 'auto', minWidth: 'max-content', maxWidth: 'none', height: 'auto',
        whiteSpace: 'nowrap', flexShrink: '0', wordBreak: 'keep-all',
        overflowWrap: 'normal'
      });
    }
    // 选中年份的背景不应遮弱深色图表中的网格与参照线。
    for (const el of copy.querySelectorAll('.career-year-bar.is-selected .career-bar-bg')) {
      el.style.opacity = '0.35';
    }
    for (const el of copy.querySelectorAll('.career-winbar')) {
      el.style.width = '100%';
      el.style.maxWidth = 'none';
    }
    for (const el of copy.querySelectorAll('.career-breakdown-row')) {
      el.style.width = '100%';
      el.style.maxWidth = 'none';
      el.style.height = 'auto';
      el.style.minHeight = '0';
      el.style.gridTemplateColumns = 'minmax(0, 1fr) auto';
      el.style.alignItems = 'center';
    }
    for (const el of copy.querySelectorAll('.career-breakdown-name')) {
      el.style.removeProperty('width');
      el.style.removeProperty('height');
      el.style.minWidth = '0';
      el.style.whiteSpace = 'normal';
      el.style.overflow = 'visible';
      el.style.textOverflow = 'clip';
    }
    for (const el of copy.querySelectorAll('.career-breakdown-nums')) {
      el.style.removeProperty('width');
      el.style.removeProperty('height');
      el.style.whiteSpace = 'nowrap';
      el.style.textAlign = 'right';
    }
    for (const el of copy.querySelectorAll('.career-annual-scroll')) {
      Object.assign(el.style, {overflow: 'visible', overflowX: 'visible', overflowY: 'visible', height: 'auto'});
    }
    for (const el of copy.querySelectorAll('.career-breakdown-grid')) {
      el.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';
    }
    for (const el of copy.querySelectorAll('.career-year-kpis')) {
      el.style.gridTemplateColumns = 'repeat(5, minmax(0, 1fr))';
    }
    for (const el of copy.querySelectorAll('.career-year-main-grid')) {
      el.style.gridTemplateColumns = el.classList.contains('is-single')
        ? 'minmax(0, 1fr)'
        : 'minmax(0, 1.35fr) minmax(0, 1fr)';
    }
    for (const el of copy.querySelectorAll('.career-year-months-grid')) {
      el.style.gridTemplateColumns = 'repeat(12, minmax(0, 1fr))';
    }
    for (const el of copy.querySelectorAll('.career-year-events-grid')) {
      el.style.gridTemplateColumns = 'repeat(auto-fit, minmax(11.5rem, 1fr))';
    }
    for (const el of copy.querySelectorAll('.career-year-splits')) {
      el.style.gridTemplateColumns = 'repeat(auto-fit, minmax(12.5rem, 1fr))';
    }
  }

  function opponentRegionBasis() {
    return window.GoViewerFlags.getOpponentRegionBasis?.() || 'association';
  }

  const statsExportDialog = document.getElementById('playerStatsExportDialog');
  let statsExportControl;
  let onStatsExport;
  function openAnnualExport(trigger, title, summary, runExport) {
    openStatsExport(trigger, title, async (caption, _chart, scope) => {
      const live = document.getElementById('playerCareerAnalytics');
      if (!live || live.hidden) return;
      if (scope === 'compare') return runExport(live, caption, analyticsMatchScope === 'formal' ? '仅正式对局' : '');

      // Mount separately for computed styles without changing the live filters or selection.
      const card = renderCareerAnalytics(summary, scope);
      const host = document.createElement('div');
      host.inert = true;
      Object.assign(host.style, {position: 'fixed', left: '-100000px', top: '0', width: live.offsetWidth + 'px'});
      card.removeAttribute('id');
      card.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      host.append(card);
      live.after(host);
      try {
        await runExport(card, caption, scope === 'formal' ? '仅正式对局' : '全部对局');
      } finally {
        host.remove();
      }
    }, {allowScope: recordMode === 'compare'});
  }

  function openStatsExport(trigger, title, runExport, {allowChart = false, allowScope = false} = {}) {
    if (document.body.dataset.spoiler === 'hidden') return;
    if (!statsExportDialog || exportingAnalytics || statsExportDialog.open) return;
    if (!statsExportControl) {
      statsExportControl = window.GoViewerUI.dialog(statsExportDialog, {backdrop: true, onClose: () => { onStatsExport = null; }});
      statsExportDialog.querySelector('[data-player-stats-export-confirm]').addEventListener('click', async () => {
        const action = onStatsExport;
        if (!action) return;
        onStatsExport = null;
        const checkbox = statsExportDialog.querySelector('[data-opp-region-caption]');
        if (!checkbox.disabled) window.GoViewerFlags.setOpponentRegionCaption?.(checkbox.checked);
        const includeCaption = !checkbox.disabled && checkbox.checked;
        const chartCheckbox = statsExportDialog.querySelector('[data-interval-export-chart]');
        const includeChart = !chartCheckbox.disabled && chartCheckbox.checked;
        const scope = statsExportDialog.querySelector('#playerStatsScope').value;
        await statsExportControl.requestClose();
        try { await action(includeCaption, includeChart, scope); }
        catch (err) { console.error('Stats export failed:', err); }
      });
    }
    const checkbox = statsExportDialog.querySelector('[data-opp-region-caption]');
    const byAssociation = opponentRegionBasis() === 'association';
    checkbox.disabled = !byAssociation;
    checkbox.checked = byAssociation && Boolean(window.GoViewerFlags.getOpponentRegionCaption?.());
    const chartCheckbox = statsExportDialog.querySelector('[data-interval-export-chart]');
    statsExportDialog.querySelector('#playerStatsChartOptions').hidden = !allowChart;
    chartCheckbox.disabled = !allowChart;
    chartCheckbox.checked = false;
    statsExportDialog.querySelector('#playerStatsScopeOptions').hidden = !allowScope;
    statsExportDialog.querySelector('#playerStatsScope').value = recordMode;
    statsExportDialog.querySelector('h3').textContent = title;
    statsExportDialog.querySelector('#playerStatsExportHint').textContent = byAssociation
      ? '说明对手地区按对局时所属棋院统计，无法确认时使用原籍。'
      : '当前按原籍统计，不附棋院图注。';
    onStatsExport = runExport;
    statsExportControl.open(trigger);
  }

  const OPPONENT_REGION_CAPTION = '对手地区按棋院计算（例如：中国-中国围棋协会，韩国-韩国棋院，日本-日本棋院/关西棋院，中国台湾：海峰棋院/台湾棋院），若不确定所属棋院，则采用原籍。';

  function analyticsExportWidth(source, svg) {
    // 月度分布与主要赛事并排，给 12 个月的胜负数字留足列宽。
    const minimum = 1040;
    const viewBoxWidth = Math.ceil(svg?.viewBox?.baseVal?.width || 0);
    const chartWidth = Math.ceil(svg?.getBoundingClientRect().width || 0);
    return Math.max(minimum, Math.ceil(source.getBoundingClientRect().width),
      viewBoxWidth ? Math.max(viewBoxWidth, chartWidth) + 32 : 0);
  }

  function stripAnnualChartControls(copy) {
    copy.querySelectorAll('.career-annual-tooltip, .career-analytics-export-btn, .career-interval-trigger, .career-annual-range, .career-scope-toggle, .career-custom-years, .career-axis-toggle')
      .forEach(el => el.remove());
  }

  async function exportCardToPng({sourceEl, filename, headerTitle, headerSub, targetWidth, prepareClone, buttonEl, idleLabel, includeCaption, leadingChart}) {
    if (document.body.dataset.spoiler === 'hidden') return;
    if (!sourceEl || exportingAnalytics) return;
    exportingAnalytics = true;
    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = '导出中…';
    }
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      await nextFrame();
      const copy = sourceEl.cloneNode(true);
      copyStyled(sourceEl, copy, true);
      normalizeAnalyticsCloneLayout(copy);
      if (typeof prepareClone === 'function') prepareClone(copy);
      Object.assign(copy.style, {
        boxSizing: 'border-box',
        width: targetWidth + 'px',
        minWidth: '0',
        maxWidth: 'none',
        height: 'auto',
        minHeight: '0',
        maxHeight: 'none',
        margin: '0',
        overflow: 'visible',
        position: 'static'
      });

      const bodyStyle = getComputedStyle(document.body);
      const pageBg = bodyStyle.getPropertyValue('--bg-primary').trim() || bodyStyle.backgroundColor || '#f6f5f2';
      const textColor = bodyStyle.getPropertyValue('--text-main').trim() || bodyStyle.color || '#202124';
      const mutedColor = bodyStyle.getPropertyValue('--text-muted').trim() || '#5d6066';
      const borderColor = bodyStyle.getPropertyValue('--border-color').trim() || '#e3e2de';

      const header = document.createElement('div');
      Object.assign(header.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        paddingBottom: '12px',
        marginBottom: '14px',
        borderBottom: `1px solid ${borderColor}`
      });
      const leftHead = document.createElement('div');
      Object.assign(leftHead.style, {display: 'flex', alignItems: 'center', gap: '8px', minWidth: '0', overflowWrap: 'anywhere'});
      const playerFlag = activePlayer.nationality || activePlayer.profile_type === 'pair' ? window.GoViewerFlags.html(activePlayer) : '';
      const nameText = activePlayer.name_zh || '';
      leftHead.innerHTML = `${playerFlag}<strong style="font-size:16px;font-weight:700;color:${E(textColor)}">${E(nameText)}</strong><span style="font-size:13px;color:${E(mutedColor)}">${E(headerTitle)}</span>`;
      const flagEl = leftHead.querySelector('.country-flag');
      if (flagEl) {
        Object.assign(flagEl.style, {
          width: '20px', height: '14px', objectFit: 'contain',
          border: '1px solid rgba(90,95,105,0.32)', borderRadius: '1px', background: '#ffffff', flexShrink: '0'
        });
      }
      header.appendChild(leftHead);
      if (headerSub) {
        const rightHead = document.createElement('span');
        rightHead.textContent = headerSub;
        Object.assign(rightHead.style, {fontSize: '12px', color: mutedColor, whiteSpace: 'nowrap'});
        header.appendChild(rightHead);
      }

      const wrapper = document.createElement('div');
      wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      Object.assign(wrapper.style, {
        boxSizing: 'border-box',
        width: (targetWidth + 40) + 'px',
        padding: '20px',
        margin: '0',
        background: pageBg,
        color: textColor,
        fontFamily: bodyStyle.fontFamily,
        position: 'fixed',
        left: '-100000px',
        top: '0',
        visibility: 'hidden'
      });
      wrapper.appendChild(header);
      if (leadingChart) {
        const chartCopy = leadingChart.cloneNode(true);
        copyStyled(leadingChart, chartCopy, true);
        stripAnnualChartControls(chartCopy);
        chartCopy.querySelector('.career-interval-stats')?.remove();
        normalizeAnalyticsCloneLayout(chartCopy);
        Object.assign(chartCopy.style, {width: 'auto', minWidth: '0', height: 'auto', marginBottom: '14px'});
        wrapper.appendChild(chartCopy);
      }
      wrapper.appendChild(copy);
      if (includeCaption) {
        const caption = document.createElement('p');
        caption.className = 'opponent-region-export-caption';
        caption.textContent = OPPONENT_REGION_CAPTION;
        Object.assign(caption.style, {
          margin: '12px 0 0', fontSize: '13px', lineHeight: '1.6', color: mutedColor,
          whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'normal',
        });
        wrapper.appendChild(caption);
      }
      const cardWatermark = window.GoViewerExportWatermark?.createHtmlFooter?.({
        width: targetWidth,
        paddingX: 4,
        hasUpperNote: Boolean(includeCaption),
        color: mutedColor,
        borderColor,
      });
      if (cardWatermark) wrapper.appendChild(cardWatermark);
      await inlineExportImages(wrapper);
      document.body.appendChild(wrapper);
      await nextFrame();
      for (const grid of wrapper.querySelectorAll('.career-year-months-grid')) {
        const labels = grid.querySelectorAll('.career-month-nums');
        if ([...labels].some(label => label.scrollWidth + 6 > label.parentElement.clientWidth)) {
          grid.style.gridTemplateColumns = 'repeat(6, minmax(0, 1fr))';
        }
      }
      const rect = wrapper.getBoundingClientRect();
      const exportWidth = Math.ceil(Math.max(rect.width, wrapper.scrollWidth));
      const exportHeight = Math.ceil(Math.max(rect.height, wrapper.scrollHeight));
      wrapper.remove();
      Object.assign(wrapper.style, {position: 'static', left: 'auto', top: 'auto', visibility: 'visible'});

      const serialized = new XMLSerializer().serializeToString(wrapper);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${exportWidth}" height="${exportHeight}" viewBox="0 0 ${exportWidth} ${exportHeight}">
        <title>${E(`${nameText} ${headerTitle}`)}</title><rect width="100%" height="100%" fill="${pageBg}"/>
        <foreignObject x="0" y="0" width="${exportWidth}" height="${exportHeight}">${serialized}</foreignObject></svg>`;
      const pngBlob = await rasterizeSvg(svg, exportWidth, exportHeight);
      downloadBlob(pngBlob, filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') + '.png');
    } finally {
      exportingAnalytics = false;
      if (buttonEl) {
        buttonEl.textContent = idleLabel || '导出图片';
        buttonEl.disabled = false;
      }
    }
  }

  async function exportAnalyticsSnapshot(container, includeCaption, scopeLabel) {
    const svgEl = container.querySelector('.career-annual-svg');
    const targetWidth = analyticsExportWidth(container, svgEl);
    const allYears = latestSummaryData?.by_year || [];
    const years = visibleAnalyticsYears(allYears);
    const span = years.length > 1
      ? `${years[0].year}—${years[years.length - 1].year}`
      : (years[0]?.year ? `${years[0].year}年` : '');
    const headerSub = [scopeLabel, span].filter(Boolean).join(' · ');
    const name = activePlayer.name_zh || activePlayer.id || '棋手';
    const yearSuffix = selectedAnalyticsYear ? `_${selectedAnalyticsYear}` : '';
    await exportCardToPng({
      sourceEl: container,
      filename: `${name}_年度胜负统计${yearSuffix}`,
      headerTitle: '年度胜负统计',
      headerSub,
      targetWidth,
      includeCaption,
      buttonEl: document.getElementById('btnExportAnalytics'),
      idleLabel: '导出图片',
      prepareClone: copy => {
        stripAnnualChartControls(copy);
        copy.querySelector('.career-interval-stats[hidden]')?.remove();
        copy.querySelector('.career-interval-stats .career-year-detail-actions')?.remove();
        copy.querySelector('.career-year-detail-actions')?.remove();
        const strictLabel = copy.querySelector('.career-personal-only-controls');
        if (strictLabel) {
          const labels = careerPersonalOnlyLabels();
          if (labels.length) {
            const badge = document.createElement('span');
            badge.textContent = labels.join(' · ');
            const bodyStyle = getComputedStyle(document.body);
            Object.assign(badge.style, {
              display: 'inline-block',
              padding: '2px 8px',
              borderRadius: '999px',
              fontSize: '11px',
              fontWeight: '600',
              background: bodyStyle.getPropertyValue('--accent-soft').trim() || '#eeedfd',
              color: bodyStyle.getPropertyValue('--accent').trim() || '#4f46e5',
              whiteSpace: 'nowrap'
            });
            strictLabel.replaceWith(badge);
          } else {
            strictLabel.remove();
          }
        }
      }
    });
  }

  async function exportYearDetailSnapshot(container, includeCaption, scopeLabel, year, btnEl) {
    const detailEl = container.querySelector('.career-year-detail:not(.career-interval-stats)');
    if (!detailEl || detailEl.hidden) return;
    const targetWidth = analyticsExportWidth(detailEl);
    const name = activePlayer.name_zh || activePlayer.id || '棋手';
    await exportCardToPng({
      sourceEl: detailEl,
      filename: `${name}_${year}年战绩统计`,
      headerTitle: `${year}年战绩统计`,
      headerSub: [scopeLabel, ...careerPersonalOnlyLabels()].filter(Boolean).join(' · '),
      targetWidth,
      includeCaption,
      buttonEl: btnEl,
      idleLabel: '导出图片',
      prepareClone: copy => {
        copy.querySelector('.career-year-detail-actions')?.remove();
      }
    });
  }

  document.getElementById('careerCategory').onchange = event => {
    requestedCareerScope = event.target.value;
    render();
  };
  document.getElementById('btnExportCareer').onclick = () => {
    exportCareerSnapshot().catch(error => console.error('Career snapshot export failed:', error));
  };

  async function openCareer() {
    if (aborted || careerLoading || careerReady || !activePlayer.name_zh) return;
    const careerStatus = document.getElementById('careerLoadStatus');
    careerLoading = true;
    careerStatus.hidden = false;
    careerStatus.innerHTML = '<div class="player-skeleton-block" aria-busy="true"><div class="skeleton-line"></div><div class="skeleton-chart"></div></div>';
    try {
      await loadCareer(activePlayer);
      if (aborted) return;
      if (!latestSummaryData) {
        const overview = career.build(index, allData, activePlayer);
        const isCore = meta => (typeof M.isCoreWorld === 'function' ? M.isCoreWorld(meta) : M.isWorld(meta));
        const worldResults = overview.results.filter(r => !r.team && isCore(indexById.get(r.editionId) || {}));
        const titles = worldResults.filter(r => r.tone === 'champion');
        const runners = worldResults.filter(r => r.tone === 'runner');
        const stats = document.getElementById('playerCareerStats');
        if (stats) {
          const tCell = stats.querySelector('[data-kpi="titles"]');
          const rCell = stats.querySelector('[data-kpi="runners"]');
          if (tCell) tCell.innerHTML = `<strong>${titles.length}</strong><span>世界冠军</span>`;
          if (rCell) rCell.innerHTML = `<strong>${runners.length}</strong><span>世界亚军</span>`;
        }
        const titleLinks = titles.map(r => {
          const meta = indexById.get(r.editionId);
          return `<a href="tournaments.html?ed=${encodeURIComponent(meta.id)}"><strong>${E(meta.tournament_short)}</strong><span>${E(M.editionLabel(meta))} · ${E(M.editionYearLabel(meta))}年</span><small>${E(M.displayFinalsScore(meta))}</small></a>`;
        }).join('');
        const titlesEl = document.getElementById('playerCareerTitles');
        if (titlesEl && titleLinks) {
          titlesEl.innerHTML = `<section class="player-page-titles"><h2>世界大赛夺冠记录</h2><div class="player-title-list">${titleLinks}</div></section>`;
        }
      }
      document.getElementById('playerCareerSection').hidden = false;
      render();
      careerReady = true;
      careerStatus.hidden = true;
    } catch (_) {
      if (aborted) return;
      careerStatus.innerHTML = '生涯战绩加载失败 <button type="button" class="btn btn-small">重试</button>';
      careerStatus.querySelector('button').onclick = openCareer;
    } finally {
      careerLoading = false;
    }
  }

  let careerRequested = false;
  function triggerCareerLoad() {
    careerRequested = true;
    if (activePlayer.name_zh) openCareer();
  }
  const careerDetailsEl = document.getElementById('careerMatrixDetails');
  const openAndLoadCareer = () => {
    if (careerDetailsEl) careerDetailsEl.open = true;
    triggerCareerLoad();
  };
  if (careerDetailsEl) {
    careerDetailsEl.addEventListener('toggle', () => {
      if (careerDetailsEl.open) triggerCareerLoad();
    });
  }
  if (location.hash === '#career-matrix') {
    openAndLoadCareer();
  }
  window.addEventListener('hashchange', () => {
    if (location.hash === '#career-matrix') openAndLoadCareer();
  });

  // ---------------------------------------------------------------------------
  // 吸顶栏导航高亮与滚动头像/姓名联动
  // ---------------------------------------------------------------------------
  if (typeof IntersectionObserver === 'function') {
    const navLinks = Array.from(document.querySelectorAll('.player-page-nav a[data-section-link]'));
    const visibleSections = new Set();
    const nav = document.querySelector('.player-page-nav');
    const io = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) visibleSections.add(entry.target);
        else visibleSections.delete(entry.target);
      });
      const top = nav.getBoundingClientRect().bottom;
      const activeId = [...visibleSections]
        .filter(section => section.getBoundingClientRect().bottom > top + 12)
        .sort((a, b) => a.offsetTop - b.offsetTop)[0]?.id;
      navLinks.forEach(link => {
        const active = link.dataset.sectionLink === activeId;
        link.classList.toggle('is-current', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }, {rootMargin: `-${Math.ceil(nav.offsetHeight) + 12}px 0px -${Math.round(window.innerHeight / 2)}px 0px`});
    navLinks.forEach(link => {
      const target = document.getElementById(link.dataset.sectionLink);
      if (target) io.observe(target);
    });

    const heroEl = document.getElementById('playerOverviewSection');
    if (heroEl) {
      const heroIo = new IntersectionObserver(entries => {
        const entry = entries[0];
        if (!entry) return;
        syncNavIdentity(!entry.isIntersecting && entry.boundingClientRect.bottom < 70);
      }, {threshold: 0, rootMargin: '-64px 0px 0px 0px'});
      heroIo.observe(heroEl);
    }
  }

  // ---------------------------------------------------------------------------
  // 对手交锋入口：胜率条形图、排序切换与搜索
  // ---------------------------------------------------------------------------
  const opponentList = document.getElementById('h2hOpponentList');
  const searchInput = document.getElementById('h2hOpponentSearch');
  const searchResults = document.getElementById('h2hOpponentResults');
  let loadedOpponents = [];
  let opponentSort = 'decided';
  let opponentMinGames = 5;

  const includeUnofficial = document.getElementById('h2hIncludeUnofficial');
  const opponentScope = () => includeUnofficial.checked ? '' : '&include_unofficial=0';
  const h2hLink = opponentId =>
    `head-to-head.html?a=${encodeURIComponent(activePlayer.id || query)}&b=${encodeURIComponent(opponentId)}${opponentScope()}`;

  function syncOpponentScope() {
    const compare = recordMode === 'compare';
    includeUnofficial.closest('label').hidden = !compare;
    includeUnofficial.checked = compare
      ? new URLSearchParams(location.search).get('include_unofficial') !== '0'
      : recordMode === 'all';
    document.getElementById('h2hTitle').textContent = recordMode === 'formal' ? '对手交锋（仅正式）' : '对手交锋';
    document.getElementById('h2hPickOpponent').href =
      `player-opponents.html?id=${encodeURIComponent(activePlayer.id || query)}${opponentScope()}`;
    searchResults.querySelectorAll('[data-search-opponent]').forEach(link => {
      link.href = h2hLink(link.dataset.searchOpponent);
    });
  }
  syncOpponentScope();

  function opponentRow(item) {
    const wins = item.a_wins || 0;
    const losses = item.b_wins || 0;
    const unoffUncounted = item.unofficial_uncounted || 0;
    const decided = Math.max(1, wins + losses);
    const winPct = Math.round((wins / decided) * 100);
    const diff = wins - losses;
    const diffCls = diff > 0 ? 'player-h2h-diff--pos' : diff < 0 ? 'player-h2h-diff--neg' : 'player-h2h-diff--even';
    const diffText = diff > 0 ? `+${diff}` : diff < 0 ? `${diff}` : '平';
    const record = `${wins} 胜 ${losses} 负`;
    const ratingSys = activePlayer.nationality === 'CHN' && item.nationality === 'CHN' ? 'china' : 'goratings';
    const ratingsPairHref = activePlayer.name_zh && item.name_zh
      ? `ratings.html?tab=trend&system=${ratingSys}&players=${encodeURIComponent(`${activePlayer.name_zh},${item.name_zh}`)}`
      : '';
    const footHtml = (item.last_date || ratingsPairHref)
      ? `<div class="player-h2h-foot">
          ${item.last_date ? `<small class="player-h2h-date">${E(item.last_date)}</small>` : '<span></span>'}
          ${ratingsPairHref ? `<a class="player-h2h-ratings-btn" href="${ratingsPairHref}" target="_blank" rel="noopener noreferrer" title="在等级分页对比两人走势">走势 ↗</a>` : ''}
        </div>`
      : '';
    return `<li class="player-h2h-item"><a class="player-h2h-row-link" href="${h2hLink(item.id)}" data-opponent="${E(item.id)}">
      ${window.GoViewerFlags.html(item)}
      <span class="player-h2h-name">${E(item.name_zh)}</span>
      <span class="player-h2h-record">${record}</span>
      <span class="player-h2h-diff ${diffCls}" title="净胜差">${diffText}</span>
      ${item.no_result ? `<span class="player-h2h-nr">无胜负 ${item.no_result}</span>` : ''}
      ${unoffUncounted ? `<span class="player-h2h-nr">非正式（不计生涯） ${unoffUncounted} 局</span>` : ''}
      <span class="player-h2h-bar" aria-hidden="true"><span style="width:${winPct}%"></span></span>
    </a>${footHtml}</li>`;
  }

  function renderOpponentsList() {
    if (!opponentList) return;
    const minWrap = document.getElementById('h2hMinGamesWrap');
    const useRateFilter = opponentSort === 'winrate' || opponentSort === 'nemesis';
    if (minWrap) minWrap.hidden = !useRateFilter;
    if (!loadedOpponents.length) {
      opponentList.innerHTML = '<li class="player-h2h-pending">暂无交锋记录。</li>';
      return;
    }
    let items = loadedOpponents.slice();
    if (useRateFilter && opponentMinGames > 1) {
      const qualified = items.filter(it => ((it.a_wins || 0) + (it.b_wins || 0)) >= opponentMinGames);
      if (qualified.length > 0) items = qualified;
    }
    if (opponentSort === 'winrate') {
      items.sort((a, b) => {
        const ra = a.decided ? a.a_wins / a.decided : -1;
        const rb = b.decided ? b.a_wins / b.decided : -1;
        return rb - ra || (b.decided - a.decided) || ((b.unofficial_uncounted || 0) - (a.unofficial_uncounted || 0));
      });
    } else if (opponentSort === 'nemesis') {
      items.sort((a, b) => {
        const ra = a.decided ? a.a_wins / a.decided : 2;
        const rb = b.decided ? b.a_wins / b.decided : 2;
        return ra - rb || (b.decided - a.decided) || ((b.unofficial_uncounted || 0) - (a.unofficial_uncounted || 0));
      });
    } else if (opponentSort === 'recent') {
      items.sort((a, b) => String(b.last_date || '').localeCompare(String(a.last_date || '')) || (b.decided - a.decided) || ((b.unofficial_uncounted || 0) - (a.unofficial_uncounted || 0)));
    } else {
      items.sort((a, b) => (b.decided - a.decided) || (b.a_wins - a.a_wins) || ((b.unofficial_uncounted || 0) - (a.unofficial_uncounted || 0)));
    }
    opponentList.innerHTML = items.slice(0, 12).map(opponentRow).join('');
  }

  document.querySelectorAll('[data-h2h-sort]').forEach(btn => {
    btn.addEventListener('click', () => {
      opponentSort = btn.dataset.h2hSort || 'decided';
      document.querySelectorAll('[data-h2h-sort]').forEach(b => {
        b.setAttribute('aria-pressed', String(b.dataset.h2hSort === opponentSort));
      });
      renderOpponentsList();
    });
  });
  document.getElementById('h2hMinGames')?.addEventListener('change', event => {
    opponentMinGames = Math.max(1, parseInt(event.target.value, 10) || 1);
    renderOpponentsList();
  });

  let opponentRequest = 0;
  includeUnofficial.addEventListener('change', () => {
    const url = new URL(location.href);
    if (includeUnofficial.checked) url.searchParams.delete('include_unofficial');
    else url.searchParams.set('include_unofficial', '0');
    history.replaceState(history.state, '', url);
    syncOpponentScope();
    loadOpponents();
  });

  async function loadOpponents() {
    const request = ++opponentRequest;
    if (request > 1) {
      loadedOpponents = [];
      opponentList.setAttribute('aria-busy', 'true');
      opponentList.replaceChildren();
    }
    try {
      const payload = await dataClient.opponents({player_id: activePlayer.id || query, limit: 20,
        include_unofficial: includeUnofficial.checked ? undefined : 0});
      if (aborted || request !== opponentRequest) return;
      opponentList.removeAttribute('aria-busy');
      loadedOpponents = payload.items || [];
      renderOpponentsList();
    } catch (_) {
      if (aborted || request !== opponentRequest) return;
      opponentList.removeAttribute('aria-busy');
      opponentList.innerHTML = '<li class="player-h2h-pending">常见对手加载失败，请稍后重试。</li>';
    }
  }

  if (searchInput) {
    window.GoViewerUI.combobox(searchInput, searchResults, {
      delay: 220, initialActive: true, activeClass: 'active', messageClass: 'player-h2h-pending',
      fetchItems: async (term, signal) => ((await dataClient.searchPlayers(term, 10, {signal})).items || [])
        .filter(item => item.id !== activePlayer.id),
      renderOption(item) {
        const meta = [window.GoViewerFlags.info(item.nationality).name, item.default_kiin || '—',
          item.birth_date && '生日 ' + item.birth_date].filter(Boolean).join(' · ');
        return '<a href="' + h2hLink(item.id) + '" data-search-opponent="' + E(item.id) + '" class="player-h2h-result">'
          + window.GoViewerFlags.html(item) + '<span><strong>' + E(item.name_zh) + '</strong><small>' + E(meta) + '</small></span></a>';
      },
      onSelect(item) { location.href = h2hLink(item.id); },
    });
  }

  // 概览需要档案、战绩摘要与等级分；下方列表独立按需加载。
  const profileTask = dataClient.player(query, {profile_only: 1}).then(payload => {
    const player = payload?.player;
    if (!player) {
      aborted = true;
      ratingsController.abort();
      if (gamesController) gamesController.abort();
      root.innerHTML = '<h1>未找到棋手档案</h1><p>请返回赛事档案选择棋手。</p><a class="btn" href="tournaments.html">返回赛事档案</a>';
      return null;
    }
    if (activePlayer?.id !== player.id) {
      analyticsYearRange = 'all';
      analyticsCustomYears = null;
      analyticsCustomOpen = false;
      openIntervalKey = '';
      intervalController?.abort();
      intervalController = null;
      intervalCache.clear();
    }
    activePlayer = player;
    const showRatingFilter = isCwaPlayer(player);
    document.getElementById('gamesCwaLabel').hidden = !showRatingFilter;
    if (!showRatingFilter && gamesFilterState.cwa_rating !== 'all') {
      gamesFilterState.cwa_rating = 'all';
      gamesPage = 1;
      syncGamesFilterControls();
      writeGamesUrl('replace');
    }
    syncNavIdentity();
    if (!career.canShowWomen(activePlayer)) {
      document.querySelector('#gamesCategoryFilter option[value="women_world"]')?.remove();
      if (gamesFilterState.category === 'women_world') {
        gamesFilterState.category = 'all';
        gamesFilterState.stage = 'all';
        gamesFilterState.strict = false;
        gamesPage = 1;
        writeGamesUrl('replace');
      }
      if (latestSummaryData) renderCareerAnalytics(latestSummaryData);
    }
    const isPair = player.profile_type === 'pair';
    document.title = `${player.name_zh} · ${isPair ? '组合资料' : '棋手资料'} · 经纬·WeiqiStats`;
    syncOpponentScope();
    const headEl = document.getElementById('playerIdentityHead');
    if (headEl) {
      headEl.removeAttribute('aria-busy');
      const metaLine = isPair ? '混双组合 · ' + player.members.map(member =>
        `<a href="player.html?id=${encodeURIComponent(member.id)}">${E(member.name_zh)}</a>`).join('、')
        : [window.GoViewerFlags.info(player.nationality).name, player.default_kiin,
        window.GoViewerDeceased.lifeDates(player)].filter(Boolean).map(E).join(' · ');
      const affiliationLine = window.GoViewerFlags.affiliationLabels(player.affiliations).map(E).join(' · ');
      const rankHistory = M.rankHistoryHtml(player);
      headEl.innerHTML = `
        <h1>${window.GoViewerFlags.html(player)}${E(player.name_zh)}${M.currentRankHtml(player, 'profiles')}${window.GoViewerDeceased.badge(player)}</h1>
        ${M.nativeNameHtml(player)}
        <p class="player-page-meta">${metaLine}</p>
        ${affiliationLine ? `<p class="player-page-note">棋院沿革　${affiliationLine}</p>` : ''}
        ${!publicMode && player.profile_note ? `<p class="player-page-note player-page-profile-note">${E(player.profile_note)}</p>` : ''}
        <div class="player-identity-actions" id="playerIdentityActions">
          ${rankHistory ? `<details class="player-page-note"><summary>段位履历</summary><ul>${rankHistory}</ul></details>` : ''}
        </div>`;
      if (player.id && !isPair) {
        const favorite = document.createElement('button');
        favorite.className = 'btn btn-small';
        window.GoFavorites.bind(favorite, window.GoFavorites.player(player.name_zh, player.id));
        (headEl.querySelector('#playerIdentityActions') || headEl).prepend(favorite);
      }
    }
    if (loadedOpponents.length) renderOpponentsList();
    if (careerRequested) openCareer();
    return player;
  }).catch(error => {
    if (error && error.status === 404) {
      aborted = true;
      ratingsController.abort();
      if (gamesController) gamesController.abort();
      root.innerHTML = '<h1>未找到棋手档案</h1><p>请返回赛事档案选择棋手。</p><a class="btn" href="tournaments.html">返回赛事档案</a>';
      return null;
    }
    throw error;
  });

  async function loadPlayerSummary() {
    const retry = document.querySelector('#playerCareerAnalytics [data-retry-summary]');
    if (retry) retry.disabled = true;
    try {
      const summary = await dataClient.playerSummary(query, {fresh: Boolean(retry)});
      if (summary) applySummary(summary);
    } catch (error) {
      if (aborted) return;
      console.error('Player career summary unavailable:', error);
      const container = document.getElementById('playerCareerAnalytics');
      if (!container) return;
      container.innerHTML = '<div class="player-ratings-notice" role="status"><p>战绩统计加载失败。历史对局仍可查看。</p><button type="button" class="btn btn-small" data-retry-summary>重试</button></div>';
      container.hidden = false;
      container.querySelector('[data-retry-summary]').addEventListener('click', loadPlayerSummary);
    }
  }
  const summaryTask = loadPlayerSummary();
  const overviewReady = Promise.all([profileTask, summaryTask]);

  window.addEventListener('go:prefs-changed', event => {
    const next = event.detail.prefs.playerRecordMode;
    if (aborted || next === recordMode) return;
    const previousOpponents = includeUnofficial.checked;
    recordMode = next;
    analyticsMatchScope = defaultGamesScope();
    if (statsExportDialog?.open) statsExportControl.requestClose();
    if (latestSummaryData) renderRecordStats(latestSummaryData);
    else renderRecentFormFromSummary([], null);

    syncOpponentScope();
    if (opponentRequest && previousOpponents !== includeUnofficial.checked) loadOpponents();
    const changed = gamesFilterState.match_scope !== defaultGamesScope();
    gamesFilterState.match_scope = defaultGamesScope();
    if (changed) gamesPage = 1;
    syncGamesFilterControls();
    writeGamesUrl('replace');
    if (gamesStarted) renderGames();
  });

  window.addEventListener('go:opponent-region-basis-changed', () => {
    if (aborted) return;
    if (latestSummaryData) renderCareerAnalytics(latestSummaryData);
    if (gamesFilterState.opp_country) {
      gamesPage = 1;
      renderGames();
    }
  });

  // Activate a list only once when its section enters view, is reached by
  // keyboard, or is explicitly selected via navigation or a URL fragment.
  function loadOnSectionVisit(sectionId, hash, load, linked = false) {
    const section = document.getElementById(sectionId);
    if (!section) return;
    const link = document.querySelector(`[data-section-link="${sectionId}"]`);
    let started = false;
    let observer;
    const activate = () => {
      if (started || aborted) return;
      started = true;
      observer?.disconnect();
      section.removeEventListener('focusin', activate);
      link?.removeEventListener('click', activate);
      window.removeEventListener('hashchange', fromHash);
      load();
    };
    const fromHash = () => { if (location.hash === hash) activate(); };
    if (linked || location.hash === hash || typeof IntersectionObserver !== 'function') {
      activate();
      return;
    }
    // The empty overview briefly places both lists above the fold. Explicit
    // navigation stays immediate even while the overview is loading.
    overviewReady.then(() => {
      if (started || aborted) return;
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) activate();
      });
      observer.observe(section);
    }).catch(() => {});
    section.addEventListener('focusin', activate);
    link?.addEventListener('click', activate);
    window.addEventListener('hashchange', fromHash);
  }

  function startGames() {
    if (gamesStarted) return;
    // Validate profile-specific links before querying games.
    if ((gamesFilterState.category === 'women_world' || gamesFilterState.cwa_rating !== 'all') && !activePlayer.name_zh) {
      profileTask.then(() => { if (!gamesStarted) renderGames(); }).catch(() => {});
    } else {
      renderGames();
    }
  }
  const urlParams = new URLSearchParams(location.search);
  loadOnSectionVisit('playerGamesSection', '#games', startGames,
    Object.values(GAMES_URL_KEYS).some(key => urlParams.has(key)));
  loadOnSectionVisit('playerH2hSection', '#h2h', loadOpponents);

  // The summary above the games can expand after native fragment navigation.
  const gamesLink = location.hash === '#games' ? new AbortController() : null;
  if (gamesLink) {
    const cancel = () => gamesLink.abort();
    for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart']) {
      window.addEventListener(type, cancel, {passive: true, signal: gamesLink.signal});
    }
  }
  overviewReady.then(() => {
    if (!aborted && gamesLink && !gamesLink.signal.aborted && location.hash === '#games') {
      document.getElementById('games')?.scrollIntoView({behavior: 'instant', block: 'start'});
    }
  }).catch(() => {
    if (!aborted) {
      root.innerHTML = '<h1>棋手档案加载失败</h1><p>请刷新页面后重试。</p><a class="btn" href="tournaments.html">返回赛事档案</a>';
    }
  }).finally(() => gamesLink?.abort());

  // 顶栏快速切换棋手搜索（按 / 聚焦，避免与全局 Ctrl/Cmd+K 命令菜单冲突）
  const quickInput = document.getElementById('playerNavQuickSearch');
  const quickResults = document.getElementById('playerNavQuickResults');
  if (quickInput && quickResults) {
    const switcher = quickInput.parentElement;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn player-switch-toggle';
    toggle.setAttribute('aria-controls', quickInput.id);
    toggle.setAttribute('aria-label', '切换棋手');
    toggle.innerHTML = window.GoViewerIcons.svg('search') + '切换';
    switcher.prepend(toggle);
    function setSearching(open) {
      switcher.classList.toggle('is-searching', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) quickInput.focus();
    }
    toggle.onclick = () => setSearching(!switcher.classList.contains('is-searching'));
    switcher.addEventListener('focusout', () => requestAnimationFrame(() => {
      if (!switcher.contains(document.activeElement)) setSearching(false);
    }));
    const updateQuickPlaceholder = () => {
      setSearching(false);
      const rating = document.querySelector('#playerNavIdentity .player-nav-rating');
      if (rating && latestRatingSummary) rating.textContent = navRatingText(latestRatingSummary);
      quickInput.placeholder = '切换棋手';
    };
    window.GoViewerUI.mobile.addEventListener('change', updateQuickPlaceholder);
    updateQuickPlaceholder();
    const href = player => 'player.html?id=' + encodeURIComponent(player.id);
    window.GoViewerUI.combobox(quickInput, quickResults, {
      messageClass: 'player-nav-quick-empty',
      exactPlayerLimit: 8,
      fetchItems: async (term, signal) => ((await dataClient.searchComparePlayers(term, 8, {signal})).items || []).filter(player => player?.id),
      renderOption: player => '<a class="player-nav-quick-item" href="' + href(player) + '">'
        + window.GoViewerFlags.html(player) + '<span>' + E(player.name_zh || player.id) + '</span>'
        + (player.name_native && player.name_native !== player.name_zh ? '<small>' + E(player.name_native) + '</small>' : '') + '</a>',
      onSelect(player) { location.href = href(player); },
      onEscape() {
        if (window.GoViewerUI.mobile.matches) { setSearching(false); toggle.focus(); }
        else quickInput.blur();
      },
    });
    document.addEventListener('keydown', ev => {
      if (window.GoViewerUI.isSearchShortcut(ev) && switcher.getClientRects().length) {
        if (window.GoViewerUI.mobile.matches) setSearching(true);
        ev.preventDefault();
        quickInput.focus();
        quickInput.select();
      }
    });
  }
})();
