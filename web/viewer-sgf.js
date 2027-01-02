/* 棋谱（SGF）面板：统一全视口看谱外壳、按需加载、试下研究、按落点查找与防剧透控制。 */
(function () {
  const M = window.GoViewerModel, E = M.escape;
  const engine = window.GoSgfEngine;
  const downloads = new WeakMap();
  function downloadButton(sgf) {
    if (!sgf) return '';
    if (!downloads.has(sgf)) downloads.set(sgf, engine.exportMainline(sgf));
    return '<button class="btn" type="button" data-save-game>' +
      svgIcon('favorite') + '<span data-favorite-label>收藏棋谱</span></button>' +
      (downloads.get(sgf) ? '<button class="btn" type="button" data-sgf-download>' +
      svgIcon('download') + '<span>下载棋谱（SGF）</span></button>' : '');
  }
  // 暂不默认展示变化分支；原谱、版本与下载保持不变。
  const SHOW_SGF_VARIATIONS = false;
  const dialog = document.getElementById('matchDialog');
  const body = document.getElementById('matchDialogBody');
  const panel = document.getElementById('sgfPanel');
  const tabInfo = document.getElementById('matchTabInfo');
  const tabSgf = document.getElementById('matchTabSgf');
  const hostCloseBtn = dialog?.querySelector(':scope > .modal-header .close-btn') || null;
  if (hostCloseBtn) hostCloseBtn.dataset.sgfHostClose = '1';

  const editor = () => window.GoViewerEditor;
  const isPublicMode = () => window.GO_STATS_DATA_MODE === 'public';
  const local = () => ['http:', 'https:'].includes(location.protocol);
  const hideSpoilers = () => document.body.dataset.spoiler === 'hidden';
  const find = window.GoViewerSgfFind;

  let games = [], matchId = null, data = null, navigator = null, nodeId = null, seq = 0;
  // loadedFor 记录当前面板内容对应的对局；同一对局、同一棋盘版本内切换页签不再重新载入。
  let loadedFor = null;
  let message = '', messageKind = '', versionId = null, staleNotice = '';
  let sgfEditorInstance = null;
  let numberMode = 'none'; // 'none' | 'last1' | 'last5' | 'last10' | 'all'
  let showLastMarker = true;
  let isPlaying = false, playTimer = null, playSpeed = 1000;
  let mainlineFollowConfirmed = false;
  let trialSession = null, trialHoverPoint = null;
  const trialModifier = /Mac|iPhone|iPad|iPod/.test(window.navigator.platform || '') ? '⌘' : 'Ctrl';
  let pendingStudy = false;

  // 统一外壳状态：桌面可收起侧栏、单层浮层/抽屉、手机紧凑解说
  let desktopSidebarOpen = true;
  let sidebarUserPinned = null; // null | boolean
  let sidebarTab = 'comment'; // 'comment' | 'info'
  let mobileCommentMode = 'closed'; // 'closed' | 'compact'
  let activeOverlay = null; // null | 'comment-drawer' | 'info-drawer' | 'settings' | 'more' | 'jump'
  let lastOverlayTrigger = null;
  let lastCommentNodeId = null;

  const BOARD_THEME_KEY = 'go_sgf_board_theme_v1';
  const BOARD_COORDS_KEY = 'go_sgf_board_coords_v1';
  let showCoordinates = true;
  try { showCoordinates = localStorage.getItem(BOARD_COORDS_KEY) !== 'false'; } catch (_) {}
  const boardThemes = new Set(['auto', 'kaya', 'minimal', 'slate']);
  const boardGridCache = new Map();
  let boardTheme = 'auto';
  try { boardTheme = localStorage.getItem(BOARD_THEME_KEY) || 'auto'; } catch (_) {}
  if (!boardThemes.has(boardTheme)) boardTheme = 'auto';

  const svgIcon = name => {
    const names = {"trial": "flask-conical", "find": "zoom-in", "download": "download", "favorite": "star", "back": "arrow-left", "start": "skip-back", "end": "skip-forward", "prev": "chevron-left", "next": "chevron-right", "play": "play", "pause": "pause", "undo": "undo-2", "redo": "redo-2", "reset": "rotate-ccw", "pass": "circle-minus", "info": "info", "comment": "message-square", "settings": "settings", "more": "ellipsis", "sidebar": "panel-right", "branch": "git-branch"};
    return window.GoViewerIcons.svg(names[name], {className: 'sgf-icon'});
  };

  function backToMatchButton(mobileOnly = false) {
    return '<button class="btn' + (mobileOnly ? ' sgf-mobile-only' : '') +
      '" type="button" data-sgf-back-info>' + svgIcon('back') + '<span>返回对局资料</span></button>';
  }

  function isShortLandscape() {
    return window.innerWidth > window.innerHeight && window.innerHeight <= 500;
  }

  function isDesktopTwoCol() {
    return !isShortLandscape() && window.innerWidth >= 900 && window.innerHeight > 500;
  }

  function shouldCollapseSidebarForWidth() {
    if (!isDesktopTwoCol() || window.innerWidth <= window.innerHeight) return false;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const sidebarPx = Math.min(22.5 * rem, Math.max(20 * rem, window.innerWidth * 0.24));
    return (window.innerWidth - sidebarPx - 36) < 480;
  }

  function treeHasComments(tree) {
    const nodes = tree?.nodes;
    if (!nodes) return false;
    for (const id of Object.keys(nodes)) {
      if (nodes[id]?.comment && String(nodes[id].comment).trim()) return true;
    }
    return false;
  }

  function effectiveDesktopSidebarOpen() {
    if (!isDesktopTwoCol()) return false;
    if (sidebarUserPinned !== null) return sidebarUserPinned;
    return !shouldCollapseSidebarForWidth();
  }

  function resolvedBoardTheme() {
    if (boardTheme !== 'auto') return boardTheme;
    const prefBoard = document.body?.dataset?.board;
    if (prefBoard === 'plain') return 'minimal';
    if (prefBoard === 'contrast') return 'contrast';
    return document.body?.dataset?.theme === 'dark' ? 'slate' : 'kaya';
  }

  function applyBoardTheme() {
    const board = panel.querySelector('#sgfBoard');
    if (board) board.dataset.boardTheme = resolvedBoardTheme();
  }
  new MutationObserver(applyBoardTheme).observe(document.body, {attributes: true, attributeFilter: ['data-theme', 'data-board']});

  function token() { return editor()?.metadata()?.token || ''; }
  function canEdit() { return !isPublicMode() && !!editor()?.enabled(); }
  function statusLabel(status) {
    return status === 'match' ? '一致' : status === 'mismatch' ? '不一致' : '—';
  }

  function sgfEditor() {
    if (isPublicMode() || !window.GoViewerSgfEditor) return null;
    if (!sgfEditorInstance) {
      sgfEditorInstance = window.GoViewerSgfEditor.create({
        M, E, panel, api, token, canEdit, setMessage, load, updateTabLabel,
        getMatchId: () => matchId,
        getData: () => data,
        getGames: () => games,
        renderShell,
        statusLabel,
      });
    }
    return sgfEditorInstance;
  }

  async function api(path, bodyPayload) {
    const options = bodyPayload === undefined ? {cache: 'no-store'} : {
      method: 'POST', cache: 'no-store',
      headers: {'Content-Type': 'application/json', 'X-Editor-Token': token()},
      body: JSON.stringify(bodyPayload),
    };
    options.headers = {...(options.headers || {}), 'X-Viewer-Compact': 'players-v1'};
    let response;
    try { response = await fetch(path, options); }
    catch (_) { throw new Error('无法连接棋谱服务，请稍后重试。'); }
    let payload = null;
    try { payload = await response.json(); } catch (_) { throw new Error('棋谱服务返回了无法识别的结果。'); }
    if (!response.ok) {
      const error = new Error(payload.error || '棋谱操作失败。');
      error.status = response.status;
      error.data = payload;
      throw error;
    }
    return payload;
  }

  function setMessage(text, kind = '') {
    message = text;
    messageKind = kind;
    const element = panel.querySelector('#sgfMessage');
    if (element) {
      element.textContent = text;
      element.className = 'sgf-message' + (kind ? ' ' + kind : '');
    }
  }

  function matchPlayerDisplay(g, currentData) {
    const meta = currentData?.sgf?.meta || {};
    const match = currentData?.match || {};
    const dbColorKnown = !!(match.color_known || g?.black_player_id);
    const dbBlack = match.black || g?.black_player?.name_zh || (g?.black_player_id ? g.black_player_id : null);
    const dbWhite = match.white || g?.white_player?.name_zh || (g?.white_player_id ? g.white_player_id : null);
    const sgfBlack = meta.black_name || '';
    const sgfWhite = meta.white_name || '';

    if (dbColorKnown && dbBlack && dbWhite) {
      return {
        mode: 'known',
        black: {name: dbBlack, source: 'db'},
        white: {name: dbWhite, source: 'db'},
      };
    }
    if (sgfBlack && sgfWhite) {
      return {
        mode: 'sgf_color',
        black: {name: sgfBlack, source: 'sgf'},
        white: {name: sgfWhite, source: 'sgf'},
      };
    }
    const [p1, p2] = g ? M.participants(g) : [{name_zh: match.black || '待定'}, {name_zh: match.white || '待定'}];
    return {
      mode: 'unknown',
      p1: p1?.name_zh || '待定',
      p2: p2?.name_zh || '待定',
    };
  }

  function gameLabel(g, index) {
    const [a, b] = M.participants(g);
    return `${g.sourceGameLabel || '第' + (index + 1) + '局'} · ${M.dateLabel(g.date)} · ${a?.name_zh || '待定'} / ${b?.name_zh || '待定'}`;
  }

  function activeGame() { return games.find(g => g.id === matchId) || null; }

  function firstGameId() {
    return games.find(M.hasSgf)?.id || (canEdit() ? games[0]?.id : null);
  }

  function hasInfoTab() {
    return !dialog.classList.contains('match-dialog--sgf-only') && !!tabInfo && !tabInfo.hidden;
  }

  function archiveOpenHref() {
    const hostLink = document.getElementById('sgfOpenInArchive');
    if (!hostLink || hostLink.hidden) return '';
    return hostLink.getAttribute('href') || '';
  }

  const tabBar = document.getElementById('matchTabs');
  const matchTabs = window.GoViewerSgf?.matchTabs || (tabBar && window.GoViewerUI.tabs(tabBar, {
    manual: true,
    onActivate: tab => selectTab(tab === tabSgf ? 'sgf' : 'info'),
  }));
  matchTabs?.set(tabInfo);

  function syncTabClass(active) {
    dialog.classList.toggle('sgf-tab-active', !!active);
    panel.querySelector('.sgf-close-btn')?.classList.toggle('close-btn', !!active);
    if (hostCloseBtn) {
      if (active) {
        hostCloseBtn.classList.remove('close-btn');
        hostCloseBtn.tabIndex = -1;
        hostCloseBtn.setAttribute('aria-hidden', 'true');
      } else {
        hostCloseBtn.classList.add('close-btn');
        hostCloseBtn.removeAttribute('tabindex');
        hostCloseBtn.removeAttribute('aria-hidden');
      }
    }
  }

  function reset() {
    stopAutoplay();
    if (navigator) navigator.clearBranchSelections();
    activeOverlay = null;
    lastOverlayTrigger = null;
    mobileCommentMode = 'closed';
    sidebarTab = 'comment';
    sidebarUserPinned = null;
    desktopSidebarOpen = !shouldCollapseSidebarForWidth();
    lastCommentNodeId = null;
    dialog.classList.remove('sgf-sidebar-collapsed');
    seq++; games = []; matchId = null; data = null; navigator = null; nodeId = null; loadedFor = null;
    GoViewerSgfFind.reset();
    sgfEditorInstance?.resetState();
    message = ''; messageKind = ''; mainlineFollowConfirmed = false; versionId = null; staleNotice = '';
    pendingStudy = false;
    trialSession = null; trialHoverPoint = null;
    panel.replaceChildren(); panel.hidden = true; body.hidden = false;
    tabInfo?.classList.add('active'); tabSgf?.classList.remove('active');
    if (tabSgf) tabSgf.hidden = false;
    matchTabs?.set(tabInfo);
    syncTabClass(false);
  }

  function updateMatchDialog(nextGames) {
    stopAutoplay();
    if (navigator) navigator.clearBranchSelections();
    activeOverlay = null;
    lastOverlayTrigger = null;
    mobileCommentMode = 'closed';
    sidebarTab = 'comment';
    sidebarUserPinned = null;
    desktopSidebarOpen = !shouldCollapseSidebarForWidth();
    lastCommentNodeId = null;
    dialog.classList.remove('sgf-sidebar-collapsed');
    seq++;
    games = Array.isArray(nextGames) ? nextGames : [];
    matchId = firstGameId();
    data = null; navigator = null; nodeId = null; loadedFor = null;
    GoViewerSgfFind.reset();
    sgfEditorInstance?.resetState();
    message = ''; messageKind = ''; versionId = null; staleNotice = '';
    pendingStudy = false;
    trialSession = null; trialHoverPoint = null;
    panel.replaceChildren(); panel.hidden = true; body.hidden = false;
    tabInfo?.classList.add('active'); tabSgf?.classList.remove('active');
    matchTabs?.set(tabInfo);
    syncTabClass(false);
    updateTabLabel();
  }

  function selectTab(name, requestedId = matchId) {
    const sgf = name === 'sgf' && !tabSgf?.hidden;
    const leavingPanel = !sgf && panel.contains(document.activeElement);
    if (!sgf) {
      // 缓存面板前同步移除浮层和遮罩，保留当前节点和试下会话。
      stopAutoplay();
      closeOverlay({restoreFocus: false});
      seq++;
    }
    tabInfo?.classList.toggle('active', !sgf);
    tabSgf?.classList.toggle('active', sgf);
    matchTabs?.set(sgf ? tabSgf : tabInfo);
    syncTabClass(sgf);
    body.hidden = sgf;
    panel.hidden = !sgf;
    dialog.dispatchEvent(new CustomEvent('go:match-tab', {detail: sgf ? 'sgf' : null}));
    if (!sgf) {
      if (hasInfoTab() && !canEdit() && !M.hasSgf(activeGame())) matchId = firstGameId();
      if (leavingPanel) tabInfo?.focus({preventScroll: true});
      return;
    }

    const id = requestedId || firstGameId();
    if (!id) {
      renderMessageFrame(`<div class="sgf-empty"><p>请选择一盘对局。</p></div>`);
      return;
    }

    const summary = games.find(g => g.id === id);
    const summaryVersion = summary?.sgf?.present ? summary.sgf.id : null;
    const knownVersion = data?.current_version_id || null;
    const versionChanged = !!(data && loadedFor === id && summaryVersion && knownVersion &&
      String(summaryVersion) !== String(knownVersion));
    const sgfRemoved = !!(data && loadedFor === id && summary && !M.hasSgf(summary) && data.sgf);
    const needsLoad = !data || loadedFor !== id || versionChanged || sgfRemoved;

    if (needsLoad) {
      load(id, null, versionChanged ? '棋谱版本已变化，已重新载入当前版本。' : staleNotice);
      return;
    }
    if (data.sgf && (dialog.dataset.sgfTwoCol === '1') !== isDesktopTwoCol()) renderShell();
    setMessage('');
    focusBoard();
    maybeEnterPendingStudy();
  }

  function maybeEnterPendingStudy() {
    if (!pendingStudy) return;
    if (!data || loadedFor !== matchId) return;
    pendingStudy = false;
    if (data.sgf) enterTrialMode();
    else setMessage('这盘对局没有可研究的棋谱。', 'error');
  }

  function openStudy(id) {
    if (!id) return;
    if (trialSession) {
      setMessage('正在试下中，请先退出试下再切换棋谱。', 'info');
      return;
    }
    pendingStudy = true;
    selectTab('sgf', id);
  }

  function updateTabLabel() {
    if (!tabSgf) return;
    const has = games.some(M.hasSgf);
    const importOnly = !has && games.length && canEdit();
    tabSgf.hidden = !has && !importOnly;
    tabSgf.textContent = importOnly ? '导入 SGF' : has && !hideSpoilers() ? '棋谱 · 已关联' : '棋谱';
  }

  /*
   * 保存后刷新页面数据时，用最新的对局摘要更新本地列表，但保留已载入的棋谱面板。
   * 只有棋盘版本真的变化（或关联被解除）时才作废缓存，并在下次进入页签时重新载入。
   */
  function syncGames(nextGames) {
    games = Array.isArray(nextGames) ? nextGames : [];
    updateTabLabel();
    const summary = activeGame();
    if (!summary || (!M.hasSgf(summary) && !canEdit())) {
      if (!panel.hidden) selectTab('info');
      matchId = firstGameId();
      loadedFor = null;
      return;
    }
    if (!data) return;
    const summaryVersion = summary?.sgf?.present ? summary.sgf.id : null;
    const knownVersion = data.current_version_id || null;
    const changed = (summaryVersion && knownVersion && String(summaryVersion) !== String(knownVersion)) ||
      (!M.hasSgf(summary) && !!data.sgf);
    if (!changed) return;
    loadedFor = null;
    staleNotice = '棋谱版本已变化，已重新载入当前版本。';
    if (!panel.hidden) load(matchId, null, staleNotice);
  }

  function focusBoard() {
    (panel.querySelector('#sgfBoard') || panel.querySelector('.sgf-close-btn'))?.focus({preventScroll: true});
  }

  function renderMessageFrame(innerHtml, {bindClose = true} = {}) {
    panel.innerHTML = `${header({compactOnly: true})}
      <div class="sgf-state-body">${innerHtml}</div>
      <div id="sgfImportArea"></div>
      <p id="sgfMessage" class="sgf-message${messageKind ? ' ' + messageKind : ''}" role="status" aria-live="polite">${E(message)}</p>`;
    if (bindClose) {
      panel.querySelectorAll('[data-sgf-retry]').forEach(btn => btn.addEventListener('click', () => load(matchId, versionId)));
      panel.querySelectorAll('[data-sgf-back-info]').forEach(btn => btn.addEventListener('click', () => selectTab('info')));
    }
    focusBoard();
  }

  function skeleton() {
    renderMessageFrame(`<div class="sgf-empty" role="status" aria-busy="true">
      <div class="ui-skeleton ui-skeleton-board"></div>
      <div class="ui-skeleton-stack">
        <span class="ui-skeleton ui-skeleton-line is-wide"></span>
        <span class="ui-skeleton ui-skeleton-line is-short"></span>
      </div>
      <p class="sgf-loading-label">加载中…</p>
    </div>`);
  }

  async function load(id, version = null, notice = '') {
    if (!id) { renderMessageFrame(`<div class="sgf-empty"><p>请选择一盘对局。</p></div>`); return; }
    const studyAfterLoad = pendingStudy;
    pendingStudy = false;
    if (trialSession && trialSession.hasTrialMoves()) {
      if (!confirm('当前试下尚未保存，切换棋谱将清空，是否继续？')) {
        // 原生 select 在 change 之前已经改值。取消时让所有入口回到实际载入的局和版本。
        panel.querySelectorAll('[data-sgf-game-select], #sgfVersionSelect').forEach(select => {
          select.selectedIndex = Array.from(select.options).findIndex(option => option.defaultSelected);
        });
        return;
      }
    }
    stopAutoplay();
    const existingInfo = panel.querySelector('#sgfInfoPanel');
    if (existingInfo) window.GoViewerSpoiler?.resetSection?.(existingInfo);

    trialSession = null;
    trialHoverPoint = null;
    activeOverlay = null;
    lastOverlayTrigger = null;
    mobileCommentMode = 'closed';
    lastCommentNodeId = null;
    matchId = id;
    versionId = version || null;
    loadedFor = null;
    data = null;
    navigator = null;
    nodeId = null;
    GoViewerSgfFind.reset();
    staleNotice = '';
    sgfEditorInstance?.resetState();
    message = notice;
    messageKind = '';
    if (!local()) {
      renderMessageFrame(`<div class="sgf-empty"><strong>无法加载棋谱</strong>
        <p>请通过网站或应用服务打开页面后再浏览棋谱。</p></div>`);
      return;
    }
    const request = ++seq;
    skeleton();
    try {
      const result = await api(version
        ? `/api/sgf/version/${encodeURIComponent(id)}/${encodeURIComponent(version)}`
        : `/api/sgf/match/${encodeURIComponent(id)}`);
      if (request !== seq) return;
      const sgf = result.sgf;
      // 届次摘要可能已过期。只在接口明确返回无谱时撤下入口，加载失败仍可重试。
      if (!version && sgf === null && !result.error && M.hasSgf(activeGame())) {
        const unlinked = {...activeGame(), sgf: null, has_sgf: false};
        games = games.map(game => game.id === id ? unlinked : game);
        updateTabLabel();
        dialog.dispatchEvent(new CustomEvent('go:sgf-link-changed', {detail: unlinked}));
      }
      const tree = sgf?.tree && (SHOW_SGF_VARIATIONS ? sgf.tree : engine.mainlineOnlyTree(sgf.tree));
      data = tree && tree !== sgf.tree ? {...result, sgf: {...sgf, tree}} : result;
      nodeId = tree?.root || null;
      navigator = tree ? new engine.Navigator(sgf.board_size, tree, sgf.meta?.handicap) : null;
      sidebarTab = treeHasComments(tree) ? 'comment' : 'info';
      loadedFor = id;
      renderShell();
      focusBoard();
      if (studyAfterLoad) {
        if (data?.sgf) enterTrialMode();
        else setMessage('这盘对局没有可研究的棋谱。', 'error');
      }
    } catch (error) {
      if (request !== seq) return;
      const errText = isPublicMode() ? '暂时无法读取棋谱，请稍后重试。' : error.message;
      renderMessageFrame(`<div class="sgf-empty sgf-error"><strong>棋谱加载失败</strong><p>${E(errText)}</p>
        <div class="sgf-error-actions">
          <button class="btn btn-primary" type="button" data-sgf-retry>重试</button>
          ${hasInfoTab() ? backToMatchButton() : ''}
        </div></div>`);
    }
  }

  function gameSelector(id = 'sgfGameSelect') {
    // 先按完整番棋确定局序，浏览时只允许切到有谱的对局。
    const options = games.map((g, index) => {
      const has = M.hasSgf(g);
      if (!has && !canEdit()) return '';
      return `<option value="${E(g.id)}" ${g.id === matchId ? 'selected' : ''}>${E(gameLabel(g, index))}${has ? ' · 有棋谱' : ''}</option>`;
    }).filter(Boolean);
    if (options.length <= 1) return '';
    return `<label class="sgf-game-select"><span>本场对局</span><select id="${id}" data-sgf-game-select>${options.join('')}</select></label>`;
  }

  function versionSelector() {
    const versions = data?.versions || [];
    if (versions.length <= 1) return '';
    return `<label class="sgf-version-select"><span>浏览版本</span><select id="sgfVersionSelect">${versions.map((item, index) =>
      `<option value="${E(item.id)}" ${item.id === (versionId || data.browsing_version_id || data.current_version_id) ? 'selected' : ''}>${E(`版本${index + 1} · ${item.filename} · ${item.main_line_moves}手${item.is_current ? ' · 当前' : ''}`)}</option>`).join('')}</select></label>`;
  }

  function replayPlayers(game) {
    const players = matchPlayerDisplay(game, data);
    if (hideSpoilers() && players.mode === 'unknown') {
      [players.p1, players.p2] = [players.p1, players.p2].sort((a, b) => String(a).localeCompare(String(b), 'zh-Hans-CN'));
    }
    return players;
  }

  function matchContextInfo() {
    const sgf = data?.sgf;
    const match = data?.match || {};
    const g = activeGame();
    const tournamentName = match.tournament || g?.tournament_name || '';
    const edNum = match.edition_number ?? g?.edition_number;
    const edYear = match.year ?? g?.year;
    const roundName = match.round_name || g?.round_name || '';
    const matchNum = match.match_number || g?.match_number;

    const stageParts = [];
    if (edNum) stageParts.push(`第${edNum}届`);
    else if (edYear) stageParts.push(`${edYear}年`);
    if (roundName) stageParts.push(roundName);
    if (games.length > 1 && (g?.sourceGameLabel || matchNum)) stageParts.push(g?.sourceGameLabel || `第${matchNum}局`);

    const fullEyebrow = [tournamentName, ...stageParts].filter(Boolean).join(' · ') || match.label || '围棋对局';
    const players = replayPlayers(g);

    const dateVal = g?.date || match.date || sgf?.meta?.date || '';
    const dateStr = dateVal ? M.dateLabel(dateVal) : '';
    let resultStr = '';
    if (match.cn_summary) {
      resultStr = M.matchResult(match);
    } else if (g && M.hasResult(g)) {
      resultStr = M.matchResult(g);
    } else if (match.id && match.match_status) {
      resultStr = M.matchResult(match);
    } else {
      resultStr = M.winText(match) || M.formatAdjudicatedResult(sgf?.meta?.result);
    }

    return {tournamentName, stageText: stageParts.join(' · '), fullEyebrow, players, dateStr, resultStr, g, match, sgf};
  }

  function header(options = {}) {
    const compactOnly = !!options.compactOnly;
    const sgf = data?.sgf;
    const current = (data?.versions || []).find(item => item.id === data?.current_version_id);
    const historical = !!(sgf && data?.current_version_id && !sgf.is_current);
    const editable = canEdit() && data?.can_write && !historical;
    const filename = sgf?.filename || (data?.protected?.locked ? '受保护棋局' : (editable ? '可导入 SGF' : '未导入棋谱'));
    const ctx = matchContextInfo();

    const resultColor = /^B\+/.test(sgf?.meta?.result || '') ? 'B' : /^W\+/.test(sgf?.meta?.result || '') ? 'W' : '';
    const official = ctx.match.cn_summary ? ctx.match : ctx.g || (ctx.match.id ? ctx.match : null);
    const winner = official?.winner_id && M.winnerId(official);
    const winnerColor = hideSpoilers() ? '' : !official ? resultColor
      : winner && winner === official.black_player_id ? 'B'
      : winner && winner === official.white_player_id ? 'W' : '';

    let titleHtml = '';
    if (ctx.players.mode === 'known' || ctx.players.mode === 'sgf_color') {
      const bCls = winnerColor === 'B' ? ' winner' : (winnerColor === 'W' ? ' loser' : '');
      const wCls = winnerColor === 'W' ? ' winner' : (winnerColor === 'B' ? ' loser' : '');
      titleHtml = `<span class="sgf-player${bCls}"><span class="sgf-stone-dot black" aria-hidden="true"></span><span class="sr-only">黑：</span><span class="sgf-player-name">${E(ctx.players.black.name)}</span>${winnerColor === 'B' ? '<small class="sgf-winner-mark">胜</small>' : ''}</span>
        <span class="sgf-vs" aria-hidden="true">对</span>
        <span class="sgf-player${wCls}"><span class="sgf-stone-dot white" aria-hidden="true"></span><span class="sr-only">白：</span><span class="sgf-player-name">${E(ctx.players.white.name)}</span>${winnerColor === 'W' ? '<small class="sgf-winner-mark">胜</small>' : ''}</span>`;
    } else {
      titleHtml = `<span class="sgf-player"><span class="sgf-player-name">${E(ctx.players.p1)}</span></span>
        <span class="sgf-vs" aria-hidden="true">对</span>
        <span class="sgf-player"><span class="sgf-player-name">${E(ctx.players.p2)}</span></span>`;
    }

    const hostTitleFallback = document.getElementById('matchDialogTitle')?.textContent?.trim() || '棋谱浏览';
    const eyebrowHtml = compactOnly && !data
      ? `<span class="sgf-event-name">${E(hostTitleFallback)}</span>`
      : `${ctx.tournamentName ? `<span class="sgf-event-name" title="${E(ctx.tournamentName)}">${E(ctx.tournamentName)}</span>` : ''}${ctx.stageText ? `<span class="sgf-event-stage">${E(ctx.stageText)}</span>` : (!ctx.tournamentName ? `<span class="sgf-event-name">${E(ctx.fullEyebrow)}</span>` : '')}`;

    const sidebarOpenNow = effectiveDesktopSidebarOpen();
    const archiveHref = archiveOpenHref();
    const backBtnHtml = hasInfoTab()
      ? `<button class="btn sgf-desktop-only" type="button" data-sgf-back-info title="返回对局资料">对局资料</button>`
      : (archiveHref ? `<a class="btn sgf-desktop-only sgf-archive-link" href="${E(archiveHref)}">在赛事页打开</a>` : '');

    return `<header class="sgf-head">
      <div class="sgf-head-main" data-filename="${E(filename)}"${sgf && !compactOnly ? ' data-sgf-head-trigger' : ''}>
        <div class="sgf-event-eyebrow">${eyebrowHtml}</div>
        ${!compactOnly || data ? `<div class="sgf-match-row">
          <strong class="sgf-match-title" role="heading" aria-level="2">${titleHtml}</strong>
          ${!hideSpoilers() && ctx.resultStr ? `<span class="sgf-head-result"><strong class="sgf-result-value">${E(ctx.resultStr)}</strong></span>` : ''}
        </div>` : ''}
      </div>
      <div class="sgf-head-actions">
        ${!compactOnly && sgf ? `<span class="sgf-desktop-only">${gameSelector('sgfGameSelectHead')}</span>` : ''}
        ${backBtnHtml}
        ${!compactOnly && sgf && !trialSession ? `<button id="sgfBtnTrial" class="btn btn-trial sgf-desktop-only" type="button" data-sgf-trial title="从当前局面试下">${svgIcon('trial')}<span>试下</span></button>` : ''}
        ${!compactOnly && sgf && trialSession ? `<button id="sgfBtnExitTrialHead" class="btn sgf-trial-btn-exit sgf-desktop-only" type="button" data-sgf-trial-exit title="退出试下并返回原谱">返回原谱</button>` : ''}
        ${!compactOnly && sgf ? `<button id="sgfBtnToggleSidebar" class="btn sgf-desktop-only${sidebarOpenNow ? ' active' : ''}" type="button" data-sgf-toggle-sidebar aria-expanded="${sidebarOpenNow}" aria-controls="sgfInfoPanel" title="展开或收起棋谱信息">${svgIcon('sidebar')}<span>${sidebarOpenNow ? '收起信息' : '展开信息'}</span></button>` : ''}
        ${!compactOnly && sgf ? `<button id="sgfBtnMoreHead" class="btn sgf-desktop-only${activeOverlay === 'more' ? ' active' : ''}" type="button" data-sgf-open-layer="more" aria-expanded="${activeOverlay === 'more'}" title="更多操作">${svgIcon('more')}<span>更多</span></button>` : ''}
        ${!compactOnly && sgf ? `<button id="sgfBtnInfoMobile" class="btn sgf-icon-btn sgf-mobile-only${activeOverlay === 'info-drawer' ? ' active' : ''}" type="button" data-sgf-open-layer="info-drawer" aria-label="棋谱资料" aria-expanded="${activeOverlay === 'info-drawer'}" title="棋谱资料">${svgIcon('info')}</button>` : ''}
        ${!isPublicMode() && !compactOnly && !sgf && editable ? `<button class="btn btn-gold" type="button" data-sgf-import>导入 SGF</button>` : ''}
        ${!isPublicMode() ? '<input id="sgfFileInput" type="file" accept=".sgf,application/x-go-sgf" hidden>' : ''}
        <button class="close-btn sgf-close-btn" type="button" data-ui-dialog-close aria-label="关闭棋谱" title="关闭棋谱（Esc）">${window.GoViewerIcons.svg('x')}</button>
      </div>
    </header>${!compactOnly && !isPublicMode() && historical ? `<p class="sgf-version-note">正在浏览历史来源版本；本局当前关联为“${E(current?.filename || '未知版本')}”。</p>` : ''}`;
  }

  function techDetailsHtml() {
    const sgf = data?.sgf;
    if (!sgf) return '';
    const meta = sgf.meta || {};
    const ctx = matchContextInfo();
    const colorOrigin = ctx.players.mode === 'known' ? '对局记录'
      : ctx.players.mode === 'sgf_color' ? '棋谱元数据（对局记录未分黑白）' : '未记录';
    const extraHtml = !isPublicMode() ? (sgfEditor()?.extraTechDetailsHtml?.(data) || '') : '';
    const mismatches = isPublicMode() ? [] :
      [...(data?.comparison?.mismatches || []), ...(data?.comparison?.review || [])];
    const diffHtml = mismatches.length ? `<div class="sgf-diff-alert" role="alert">
      <span${mismatches.some(m => m.field === 'result') ? ' class="sgf-result-value"' : ''}>元数据差异：${E(mismatches.map(m => m.message).join('；'))}</span>
    </div>` : '';

    const moves = sgf.stats?.main_line_moves ?? sgf.tree?.mainline?.filter(id => sgf.tree.nodes?.[id]?.move).length;
    const brief = [sgf.board_size && `${sgf.board_size} 路`, moves != null && `${moves} 手`].filter(Boolean).join(' · ');
    return `${diffHtml}<details class="sgf-tech-details" id="sgfTechDetails">
      <summary><span>棋谱详情</span><span>${E(brief)}</span></summary>
      <div class="sgf-tech-body">
        <div class="sgf-tech-group">
          <h5>对局与规则</h5>
          <dl class="sgf-meta-grid">
            <div><dt>赛事</dt><dd>${E(ctx.fullEyebrow)}</dd></div>
            <div><dt>比赛日期</dt><dd>${E(ctx.dateStr || '—')}</dd></div>
            <div><dt>赛果</dt><dd class="sgf-meta-result">${E(ctx.resultStr || '—')}</dd></div>
            <div><dt>执色来源</dt><dd>${E(colorOrigin)}</dd></div>
            <div><dt>棋盘路数</dt><dd>${E(sgf.board_size)} 路</dd></div>
            <div><dt>主线手数</dt><dd>${moves == null ? '—' : `${E(moves)} 手`}</dd></div>
            <div><dt>比赛规则</dt><dd>${E(meta.rules || '—')}</dd></div>
            <div><dt>贴目</dt><dd>${E(meta.komi ?? '—')}</dd></div>
            <div><dt>让子</dt><dd>${E(meta.handicap ?? '—')}</dd></div>
            <div><dt>棋谱日期</dt><dd>${E(meta.date || '—')}</dd></div>
            <div><dt>棋谱赛果</dt><dd class="sgf-meta-result">${E(meta.result || '—')}</dd></div>
          </dl>
        </div>
        ${extraHtml}
      </div>
    </details>`;
  }

  function emptyHtml() {
    const href = archiveOpenHref();
    const back = hasInfoTab()
      ? backToMatchButton(true)
      : href ? `<a class="btn sgf-mobile-only" href="${E(href)}">在赛事页打开</a>` : '';
    if (isPublicMode()) {
      return `<div class="sgf-empty"><strong>暂无棋谱</strong><p>本局暂未收录棋谱。</p>${back}</div>`;
    }
    const blocked = data?.protected?.locked;
    const editable = canEdit() && data?.can_write;
    return `<div class="sgf-empty">
      <strong>暂无棋谱</strong>
      ${canEdit() ? gameSelector() : ''}
      ${blocked ? `<p class="sgf-protected">本局受保护，仅支持只读查看。</p>` : editable
        ? `<p>选择 SGF 文件后可预览并导入。</p><button class="btn btn-gold" type="button" data-sgf-import>选择本地 SGF 文件</button>`
        : `<p>开启编辑模式后可导入 SGF。</p>`}
      ${data?.previous ? `<p class="sgf-footnote">上一份“${E(data.previous.filename || '')}”仍保留，可在修改历史中撤销。</p>` : ''}
      ${back}
    </div>`;
  }

  function isNumberVisible(num, currentMove, mode) {
    if (!num || num <= 0) return false;
    if (num > currentMove) return false;
    if (mode === 'none') return false;
    if (mode === 'last1') return num === currentMove;
    if (mode === 'last5') return num >= currentMove - 4 && num <= currentMove;
    if (mode === 'last10') return num >= currentMove - 9 && num <= currentMove;
    if (mode === 'all') return true;
    return false;
  }

  function numberGroupHtml(idPrefix = 'sgfNumberMode') {
    const opts = [['none', '无'], ['last1', '近1'], ['last5', '近5'], ['last10', '近10'], ['all', '全部']];
    return `<div class="sgf-number-group" role="group" aria-label="落子编号">
      <span class="sgf-control-label">编号</span>
      <div class="sgf-segmented" role="radiogroup" aria-label="落子编号模式">
        ${opts.map(([val, label]) => `<label class="sgf-segmented-btn${numberMode === val ? ' active' : ''}" data-sgf-number="${val}">
          <input type="radio" name="${idPrefix}" value="${val}" ${numberMode === val ? 'checked' : ''}>${label}
        </label>`).join('')}
      </div>
    </div>`;
  }

  function overlayMarkup() {
    if (!data?.sgf || !activeOverlay || activeOverlay === 'comment-drawer' || activeOverlay === 'info-drawer') return '';
    const sgf = data.sgf;
    const current = (data.versions || []).find(item => item.id === data.current_version_id);
    const historical = !!(sgf && data.current_version_id && !sgf.is_current);
    const editable = canEdit() && data.can_write && !historical;
    const archiveHref = archiveOpenHref();

    if (activeOverlay === 'settings') {
      return `<div class="sgf-layer sgf-layer-settings" id="sgfLayerOverlay" role="dialog" aria-label="看谱设置">
        <div class="sgf-layer-head">
          <strong>显示与播放设置</strong>
          <button class="btn btn-sm" type="button" data-sgf-close-layer>收起</button>
        </div>
        <div class="sgf-layer-body">
          <div class="sgf-setting-row">
            <span class="sgf-control-label">棋盘材质</span>
            <div class="sgf-board-theme-group" id="sgfBoardThemeGroup" role="group" aria-label="棋盘材质">
              ${[['auto', '自动'], ['kaya', '榧木'], ['minimal', '暖灰'], ['slate', '石板']].map(([key, label]) =>
                `<button class="sgf-board-theme-btn${boardTheme === key ? ' active' : ''}" type="button" data-sgf-board-theme="${key}" aria-pressed="${boardTheme === key}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="sgf-setting-row">
            <label class="sgf-toggle">
              <input id="sgfShowCoordinates" type="checkbox" ${showCoordinates ? 'checked' : ''}>
              <span>显示棋盘坐标</span>
            </label>
          </div>
          ${!trialSession ? `<div class="sgf-setting-row">
            <label class="sgf-speed-select"><span>自动播放间隔</span>
              <select id="sgfPlaySpeed">
                ${[500, 1000, 2000, 3000].map(ms => `<option value="${ms}" ${ms === playSpeed ? 'selected' : ''}>${ms / 1000} 秒</option>`).join('')}
              </select>
            </label>
          </div>` : ''}
          <div class="sgf-setting-row">${numberGroupHtml('sgfNumberModeOverlay')}</div>
          <div class="sgf-setting-row">
            <label class="sgf-toggle sgf-last-marker-toggle">
              <input id="sgfShowLastMarker" type="checkbox" ${showLastMarker ? 'checked' : ''}>
              <span>显示最后一手标记</span>
            </label>
          </div>
        </div>
      </div>`;
    }

    if (activeOverlay === 'jump') {
      const state = navigator.stateAt(nodeId);
      const bounds = navigator.currentPathBounds(nodeId);
      return `<div class="sgf-layer sgf-layer-jump" id="sgfLayerOverlay" role="dialog" aria-label="跳转到指定手数">
        <div class="sgf-layer-head">
          <strong>跳转到手数</strong>
          <button class="btn btn-sm" type="button" data-sgf-close-layer>收起</button>
        </div>
        <div class="sgf-layer-body">
          <div class="sgf-jump-quick">
            <button class="btn" type="button" data-sgf-nav="start" ${nodeId === bounds.openingNodeId ? 'disabled' : ''}>开局（0）</button>
            <button class="btn" type="button" data-sgf-nav="end" ${!navigator.next(nodeId) || !!state.error ? 'disabled' : ''}>末手（${bounds.maxMove}）</button>
          </div>
          <div class="sgf-jump-form">
            <label class="sgf-jump"><span>手数</span><input id="sgfMoveInput" type="number" min="0" max="${bounds.maxMove}" step="1" value="${state.moveNumber}" inputmode="numeric"></label>
            <button class="btn btn-primary" type="button" data-sgf-nav="jump">跳转</button>
          </div>
        </div>
      </div>`;
    }

    if (activeOverlay === 'more') {
      const spoiler = hideSpoilers();
      return `<div class="sgf-layer sgf-layer-more" id="sgfLayerOverlay" role="dialog" aria-label="更多棋谱操作">
        <div class="sgf-layer-head">
          <strong>更多操作</strong>
          <button class="btn btn-sm" type="button" data-sgf-close-layer>收起</button>
        </div>
        <div class="sgf-layer-body">
          <div class="sgf-more-actions">
            ${!spoiler ? `<button id="sgfBtnFind" class="btn${GoViewerSgfFind.isActive() ? ' active' : ''}" type="button" data-sgf-find aria-pressed="${GoViewerSgfFind.isActive()}">${svgIcon('find')}<span>查找着手</span></button>` : ''}
            ${!trialSession ? `<button class="btn" type="button" data-sgf-nav="start">${svgIcon('start')}<span>回到开局</span></button>` : ''}
            ${!trialSession && !spoiler ? `<button class="btn" type="button" data-sgf-nav="end">${svgIcon('end')}<span>跳到末手</span></button>` : ''}
            <button class="btn" type="button" data-sgf-open-info>${svgIcon('info')}<span>棋谱资料</span></button>
            ${hasInfoTab() ? backToMatchButton() : ''}
            ${!hasInfoTab() && archiveHref ? `<a class="btn" href="${E(archiveHref)}">在赛事页打开</a>` : ''}
            ${downloadButton(sgf)}
            ${!isPublicMode() && !trialSession && editable ? `<button class="btn" type="button" data-sgf-replace>替换棋谱</button><button class="btn btn-danger" type="button" data-sgf-unlink>解除关联</button>` : ''}
          </div>
          <details class="sgf-shortcuts-box">
            <summary>键盘快捷键</summary>
            <dl class="sgf-shortcuts-list">
              <div><dt>← / →</dt><dd>上一手 / 下一手</dd></div>
              <div><dt>Shift + ← / →</dt><dd>退 10 手 / 进 10 手</dd></div>
              <div><dt>PageUp / PageDown</dt><dd>退 5 手 / 进 5 手</dd></div>
              <div><dt>Home / End</dt><dd>开局 / 末手</dd></div>
              <div><dt>空格</dt><dd>播放 / 暂停</dd></div>
              <div><dt>T</dt><dd>棋盘获焦时进入试下</dd></div>
              <div><dt>Esc</dt><dd>逐层收起或关闭</dd></div>
            </dl>
          </details>
        </div>
      </div>`;
    }
    return '';
  }

  function controlHtml() {
    const compactOpen = !isDesktopTwoCol() && mobileCommentMode === 'compact' && !hideSpoilers() && !GoViewerSgfFind.isActive();
    const drawerCommentOpen = activeOverlay === 'comment-drawer';
    const commentExpanded = compactOpen || drawerCommentOpen;
    return `<section class="sgf-board-column">
      <div class="sgf-board-wrap">
        <div id="sgfBoard" class="sgf-board" tabindex="0" role="region" aria-label="棋谱棋盘"></div>
      </div>
      ${compactOpen ? `<section class="sgf-comment-compact" id="sgfCommentCompact" aria-label="本手解说"${panel.querySelector('#sgfInfoPanel')?.hasAttribute('data-spoiler-unlocked') ? ' data-spoiler-unlocked' : ''}>
        <div class="sgf-comment-compact-head">
          <span class="sgf-comment-compact-title" id="sgfCompactTitle"></span>
          <div class="sgf-comment-compact-actions">
            <button class="btn btn-sm" type="button" data-sgf-expand-comment>展开全文</button>
            <button class="btn btn-sm" type="button" data-sgf-close-compact>收起</button>
          </div>
        </div>
        <div class="sgf-comment-compact-body" id="sgfCompactBody"></div>
      </section>` : ''}
      ${GoViewerSgfFind.isActive() ? GoViewerSgfFind.panelHtml() : `<div class="sgf-player-deck">
        <div class="sgf-progress-wrap" role="group" aria-label="手数进度">
          <div class="sgf-progress-meta">
            <button type="button" class="sgf-move-counter" id="sgfMoveCounterBtn" data-sgf-open-layer="jump" title="输入手数或跳转到开局末手" aria-label="当前手数，点击跳转">
              <span class="sgf-spoiler-move-prefix">第 </span><strong id="sgfProgressCurrent">0</strong><span class="sgf-spoiler-move-suffix"> 手</span><span id="sgfProgressTotalWrap"> / <span id="sgfProgressTotal">0</span></span>
            </button>
            <span class="sgf-move-brief" id="sgfMoveBrief">开局</span>
            <span class="sgf-captures" id="sgfCaptures" aria-label="双方提子数">提子 黑 0 / 白 0</span>
          </div>
          <div class="sgf-progress-track">
            <input type="range" id="sgfProgressBar" class="sgf-progress-slider" min="0" max="0" value="0" step="1" aria-label="棋谱手数进度条">
            <output class="sgf-progress-preview" id="sgfProgressPreview" for="sgfProgressBar" hidden></output>
          </div>
        </div>
        <div class="sgf-controls" role="group" aria-label="棋谱逐手导航">
          <div class="sgf-control-group sgf-control-group--nav">
            <button class="btn sgf-nav-edge" type="button" data-sgf-nav="start" title="回到开局（Home）" aria-label="回到开局">${svgIcon('start')}</button>
            <button class="btn sgf-nav-step" type="button" data-sgf-nav="prev10" title="退十手（Shift+←）" aria-label="退十手">−10</button>
            <button class="btn sgf-nav-step" type="button" data-sgf-nav="prev" title="上一手（←）" aria-label="上一手">${svgIcon('prev')}</button>
            <button class="btn btn-autoplay" type="button" id="sgfBtnAutoplay" data-sgf-autoplay title="播放/暂停（空格）">${svgIcon('play')}<span>播放</span></button>
            <button class="btn sgf-nav-step" type="button" data-sgf-nav="next" title="下一手（→）" aria-label="下一手">${svgIcon('next')}</button>
            <button class="btn sgf-nav-step" type="button" data-sgf-nav="next10" title="进十手（Shift+→）" aria-label="进十手">+10</button>
            <button class="btn sgf-nav-edge" type="button" data-sgf-nav="end" title="跳到末手（End）" aria-label="末手">${svgIcon('end')}</button>
          </div>
          <div class="sgf-desktop-deck-tools">
            ${numberGroupHtml('sgfNumberModeDeck')}
            <button class="btn${activeOverlay === 'settings' ? ' active' : ''}" type="button" data-sgf-open-layer="settings" aria-expanded="${activeOverlay === 'settings'}" title="棋盘与播放设置">${svgIcon('settings')}<span>设置</span></button>
          </div>
        </div>
        <div class="sgf-tool-row" role="group" aria-label="看谱工具">
          <button id="sgfBtnTrialTool" class="btn btn-tool" type="button" data-sgf-trial title="从当前局面试下">${svgIcon('trial')}<span>试下</span></button>
          <button id="sgfBtnCommentTool" class="btn btn-tool${commentExpanded ? ' active' : ''}" type="button" data-sgf-toggle-comments aria-expanded="${commentExpanded}" aria-label="解说">${svgIcon('comment')}<span>解说</span><span class="sgf-comment-dot" id="sgfCommentDot" hidden aria-hidden="true"></span></button>
          <button id="sgfBtnSettingsTool" class="btn btn-tool${activeOverlay === 'settings' ? ' active' : ''}" type="button" data-sgf-open-layer="settings" aria-expanded="${activeOverlay === 'settings'}">${svgIcon('settings')}<span>设置</span></button>
          <button id="sgfBtnMoreTool" class="btn btn-tool${activeOverlay === 'more' ? ' active' : ''}" type="button" data-sgf-open-layer="more" aria-expanded="${activeOverlay === 'more'}">${svgIcon('more')}<span>更多</span></button>
        </div>
      </div>`}
      <div class="sgf-path-status" id="sgfPathStatus" aria-live="polite"></div>
    </section>`;
  }

  function trialBannerHtml() {
    if (!trialSession) return '';
    const st = trialSession.currentState;
    const originDesc = trialSession.originPathDesc;
    const moveCount = trialSession.trialMoveCount;
    const toMoveName = st.toMove === 'B' ? '黑先' : '白先';
    const caps = `提子 黑 ${st.captures.B} / 白 ${st.captures.W}`;

    return `<div class="sgf-trial-banner" role="region" aria-label="试下状态">
      <div class="sgf-trial-title-wrap">
        <span class="sgf-trial-badge">${svgIcon('trial')}试下</span>
        <span class="sgf-trial-meta">起点：${E(originDesc)} · 第 <strong>${moveCount}</strong> 手 · ${toMoveName} · ${E(caps)}</span>
      </div>
      <button class="btn sgf-trial-btn-exit" id="sgfBtnExitTrial" type="button" data-sgf-trial-exit title="退出试下并返回原谱">返回原谱</button>
    </div>`;
  }

  function trialControlHtml() {
    if (!trialSession) return '';
    const canUndo = trialSession.canUndo();
    const canRedo = trialSession.canRedo();
    const hasMoves = trialSession.hasTrialMoves();

    return `<section class="sgf-board-column">
      <div class="sgf-board-wrap">
        <div id="sgfBoard" class="sgf-board" tabindex="0" role="region" aria-label="研究模式棋盘，可通过鼠标点击或方向键移动落子"></div>
      </div>
      <div class="sgf-player-deck sgf-player-deck--trial">
        <div class="sgf-trial-status">
          ${trialBannerHtml()}
          <div class="sgf-mobile-confirm-bar" id="sgfMobileConfirmBar" aria-hidden="true">
            <span role="status">待落子：<strong id="sgfPendingMove"></strong></span>
            <div class="sgf-mobile-confirm-actions">
              <button class="btn btn-primary" type="button" id="sgfBtnMobileConfirm">确认落子</button>
              <button class="btn" type="button" id="sgfBtnMobileCancel">取消</button>
            </div>
          </div>
        </div>
        <div class="sgf-controls sgf-trial-controls" role="group" aria-label="试下操作">
          <div class="sgf-control-group sgf-control-group--history">
            <button class="btn" type="button" data-sgf-trial-action="undo" ${canUndo ? '' : 'disabled'} title="悔棋一步（${trialModifier}+Z）">${svgIcon('undo')}<span>悔棋</span></button>
            <button class="btn" type="button" data-sgf-trial-action="redo" ${canRedo ? '' : 'disabled'} title="重做一步（${trialModifier}+Shift+Z）">${svgIcon('redo')}<span>重做</span></button>
            <button class="btn" type="button" data-sgf-trial-action="pass" title="当前行棋方停一手">${svgIcon('pass')}<span>停一手</span></button>
            <button class="btn" type="button" data-sgf-trial-action="reset" ${hasMoves ? '' : 'disabled'} title="清空试下，重置回研究起点">${svgIcon('reset')}<span>重置</span></button>
            <button class="btn${activeOverlay === 'settings' ? ' active' : ''}" type="button" data-sgf-open-layer="settings" aria-expanded="${activeOverlay === 'settings'}">${svgIcon('settings')}<span>设置</span></button>
            <button class="btn sgf-trial-btn-exit" type="button" data-sgf-trial-exit title="退出试下并返回原谱">返回原谱</button>
          </div>
        </div>
      </div>
      <div class="sgf-path-status" id="sgfPathStatus" aria-live="polite"></div>
    </section>`;
  }

  function sideSlotHtml() {
    const isDrawer = activeOverlay === 'comment-drawer' || activeOverlay === 'info-drawer';
    const activeSide = activeOverlay === 'info-drawer' ? 'info' : activeOverlay === 'comment-drawer' ? 'comment' : sidebarTab;
    const archiveHref = archiveOpenHref();

    return `<aside class="sgf-side-slot${isDrawer ? ' is-drawer-open' : ''}" id="sgfSideSlot" aria-label="解说与棋谱资料">
      <div class="sgf-side-head">
        <div class="sgf-side-tabs" role="tablist" aria-label="侧栏内容">
          <button type="button" class="sgf-side-tab${activeSide === 'comment' ? ' active' : ''}" role="tab" aria-selected="${activeSide === 'comment'}" data-sgf-side-tab="comment">解说</button>
          <button type="button" class="sgf-side-tab${activeSide === 'info' ? ' active' : ''}" role="tab" aria-selected="${activeSide === 'info'}" data-sgf-side-tab="info">棋谱资料</button>
        </div>
        ${isDrawer ? '<button class="btn btn-sm sgf-drawer-close" type="button" data-sgf-close-layer>收起</button>' : ''}
      </div>
      <section class="sgf-info" id="sgfInfoPanel" aria-label="棋谱资料与解说">
        <div class="sgf-side-pane${activeSide === 'comment' ? ' is-active' : ''}" data-sgf-pane="comment">
          <div class="sgf-status-card">
            <div class="sgf-status-head">
              <h4 id="sgfCurrentHeading" class="sgf-status-heading">当前手</h4>
              <span class="sgf-status-next" id="sgfNextLabel"></span>
            </div>
            <div class="sgf-status-detail" id="sgfMoveDetail"></div>
            <div class="sgf-status-error" id="sgfErrorBanner" hidden></div>
          </div>
          ${SHOW_SGF_VARIATIONS ? `<div class="sgf-branches" id="sgfBranches" hidden></div>` : ''}
          <div class="sgf-comment-section">
            <h4>解说与评论</h4>
            <p id="sgfNodeComment" class="sgf-comment"></p>
          </div>
          ${SHOW_SGF_VARIATIONS ? `<details class="sgf-tree-card" id="sgfTreeCard">
            <summary class="sgf-tree-summary"><span>变化路径结构</span><span class="sgf-tree-pill" id="sgfTreePill">实战主线</span></summary>
            <div class="sgf-tree-body" id="sgfTreeBody"></div>
          </details>` : ''}
        </div>
        <div class="sgf-side-pane${activeSide === 'info' ? ' is-active' : ''}" data-sgf-pane="info">
          <div class="sgf-info-actions">
            ${hasInfoTab() ? backToMatchButton() : ''}
            ${!hasInfoTab() && archiveHref ? `<a class="btn" href="${E(archiveHref)}">在赛事页打开</a>` : ''}
            ${downloadButton(data?.sgf)}
          </div>
          ${gameSelector()}
          ${!isPublicMode() ? versionSelector() : ''}
          ${techDetailsHtml()}
        </div>
      </section>
    </aside>`;
  }

  function syncResponsiveLayout() {
    const twoCol = isDesktopTwoCol();
    const sidebarOpen = effectiveDesktopSidebarOpen();
    desktopSidebarOpen = sidebarOpen;
    dialog.classList.toggle('sgf-sidebar-collapsed', twoCol && !sidebarOpen);
    const toggleBtn = panel.querySelector('#sgfBtnToggleSidebar');
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', sidebarOpen);
      toggleBtn.setAttribute('aria-expanded', String(sidebarOpen));
      const span = toggleBtn.querySelector('span');
      if (span) span.textContent = sidebarOpen ? '收起信息' : '展开信息';
    }
  }

  function renderShell() {
    if (!data) return;
    if (data.error) {
      renderMessageFrame(`<div class="sgf-empty sgf-error"><strong>棋谱读取异常</strong><p>${E(data.error)}</p>
        <button class="btn btn-primary" type="button" data-sgf-retry>重新读取</button></div>`);
      return;
    }
    // 宽屏直接显示侧栏。生成抽屉、遮罩和按钮前先统一状态。
    if (isDesktopTwoCol() && (activeOverlay === 'comment-drawer' || activeOverlay === 'info-drawer')) {
      activeOverlay = null;
      lastOverlayTrigger = null;
    }
    const hasLayer = !!activeOverlay;
    panel.innerHTML = `${header()}
      ${data.sgf ? `<div class="sgf-layout">${trialSession ? trialControlHtml() : controlHtml()}${sideSlotHtml()}</div>` : emptyHtml()}
      <div class="sgf-layer-backdrop" id="sgfLayerBackdrop" ${hasLayer ? '' : 'hidden'}></div>
      ${overlayMarkup()}
      <div id="sgfImportArea"></div>
      <p id="sgfMessage" class="sgf-message${messageKind ? ' ' + messageKind : ''}" role="status" aria-live="polite">${E(message)}</p>`;
    syncResponsiveLayout();
    bindShell();
    if (data.sgf) renderPosition();
  }

  window.addEventListener('go:spoiler-changed', () => {
    if (data && dialog.open && !panel.hidden) {
      if (hideSpoilers() && GoViewerSgfFind.isActive()) GoViewerSgfFind.reset();
      if (hideSpoilers() && activeOverlay === 'jump') activeOverlay = null;
      if (hideSpoilers()) mobileCommentMode = 'closed';
      renderShell();
    }
  });

  window.addEventListener('resize', () => {
    if (!dialog.open || panel.hidden || !data?.sgf) return;
    const prevTwoCol = dialog.dataset.sgfTwoCol === '1';
    const nextTwoCol = isDesktopTwoCol();
    if (prevTwoCol !== nextTwoCol) {
      const focused = panel.contains(document.activeElement);
      renderShell();
      if (focused) {
        if (activeOverlay) focusOverlay();
        else focusBoard();
      }
    } else {
      syncResponsiveLayout();
    }
  });

  function openLayer(name, trigger = null) {
    if (!data?.sgf) return;
    if (name === 'jump' && (hideSpoilers() || trialSession)) return;
    if (name === 'comment-drawer' || name === 'info-drawer') {
      stopAutoplay();
      if (isDesktopTwoCol()) {
        sidebarUserPinned = true;
        desktopSidebarOpen = true;
        sidebarTab = name === 'info-drawer' ? 'info' : 'comment';
        activeOverlay = null;
        lastOverlayTrigger = null;
        renderShell();
        panel.querySelector('.sgf-side-tab.active')?.focus({preventScroll: true});
        return;
      }
      mobileCommentMode = 'closed';
      sidebarTab = name === 'info-drawer' ? 'info' : 'comment';
    }
    if (activeOverlay === name) {
      closeOverlay();
      return;
    }
    // renderShell 会替换整个面板，只记录能在新 DOM 中找到入口的标识。
    lastOverlayTrigger = trigger?.id || null;
    activeOverlay = name;
    renderShell();
    focusOverlay();
  }

  function focusOverlay() {
    if (activeOverlay === 'jump') {
      const inp = panel.querySelector('#sgfMoveInput');
      if (inp) { inp.focus({preventScroll: true}); inp.select(); }
    } else {
      panel.querySelector('[data-sgf-close-layer]')?.focus({preventScroll: true});
    }
  }

  function closeOverlay({restoreFocus = true} = {}) {
    if (!activeOverlay) return false;
    const triggerId = lastOverlayTrigger;
    const layer = activeOverlay;
    activeOverlay = null;
    lastOverlayTrigger = null;
    renderShell();
    if (restoreFocus) {
      const trigger = triggerId && document.getElementById(triggerId);
      const target = trigger && trigger.getClientRects().length ? trigger
        : [...panel.querySelectorAll(`[data-sgf-open-layer="${layer}"]`)].find(button => button.getClientRects().length);
      if (target) target.focus({preventScroll: true});
      else focusBoard();
    }
    return true;
  }

  function toggleSidebarOrComments() {
    if (isDesktopTwoCol()) {
      sidebarUserPinned = !effectiveDesktopSidebarOpen();
      desktopSidebarOpen = sidebarUserPinned;
      syncResponsiveLayout();
      renderPosition();
      return;
    }
    if (hideSpoilers()) {
      openLayer('comment-drawer', panel.querySelector('#sgfBtnCommentTool'));
      return;
    }
    if (activeOverlay === 'comment-drawer') {
      closeOverlay();
      return;
    }
    stopAutoplay();
    const shortViewport = window.innerHeight < 680 || isShortLandscape();
    if (shortViewport) {
      openLayer('comment-drawer', panel.querySelector('#sgfBtnCommentTool'));
      return;
    }
    mobileCommentMode = mobileCommentMode === 'compact' ? 'closed' : 'compact';
    renderShell();
    panel.querySelector('#sgfBtnCommentTool')?.focus({preventScroll: true});
  }

  function updateAutoplayUi() {
    const btn = panel.querySelector('#sgfBtnAutoplay');
    if (btn) {
      btn.innerHTML = `${svgIcon(isPlaying ? 'pause' : 'play')}<span>${isPlaying ? '暂停' : '播放'}</span>`;
      btn.classList.toggle('btn-pause', isPlaying);
      btn.setAttribute('aria-label', isPlaying ? '暂停自动播放' : '开始自动播放');
    }
  }

  function startAutoplay() {
    if (!navigator || !data?.sgf || isPlaying) return;
    const nextId = navigator.next(nodeId);
    if (!nextId) {
      setMessage('已在当前路径末手。');
      return;
    }
    isPlaying = true;
    updateAutoplayUi();
    scheduleNextStep();
  }

  function stopAutoplay(reason) {
    if (playTimer) {
      clearTimeout(playTimer);
      playTimer = null;
    }
    if (isPlaying) {
      isPlaying = false;
      updateAutoplayUi();
    }
    if (reason) setMessage(reason);
  }

  function toggleAutoplay() {
    if (isPlaying) stopAutoplay();
    else startAutoplay();
  }

  function scheduleNextStep() {
    if (!isPlaying) return;
    if (playTimer) clearTimeout(playTimer);
    playTimer = setTimeout(stepAutoplay, playSpeed);
  }

  function stepAutoplay() {
    if (!isPlaying || !navigator || !data?.sgf) return;
    playTimer = null;

    const choices = navigator.branchChoices(nodeId);
    const isMainlineNode = Boolean(data.sgf.tree.nodes[nodeId]?.mainline);
    const isFork = choices.length > 1;
    const isUnchosenFork = isFork && !navigator.hasSelectedBranch(nodeId) && !(isMainlineNode && mainlineFollowConfirmed);
    if (isUnchosenFork) {
      stopAutoplay('遇到分支，请选择变化后继续播放。');
      return;
    }

    const nextId = navigator.next(nodeId);
    if (!nextId) {
      stopAutoplay(SHOW_SGF_VARIATIONS ? '已播放到当前变化末尾。' : '已播放到主谱末尾。');
      return;
    }

    const nextNode = data.sgf.tree.nodes[nextId];
    if (!nextNode || nextNode.position_error || nextNode.blocked) {
      stopAutoplay(`停止在无法重建的节点：${nextNode?.position_error || '节点受阻'}`);
      return;
    }

    const candidateState = navigator.stateAt(nextId);
    if (candidateState.error) {
      stopAutoplay(`停止在错误前缀：${candidateState.error}`);
      return;
    }

    nodeId = nextId;
    renderPosition({isAutoplay: true});

    if (!navigator.next(nodeId)) {
      stopAutoplay(SHOW_SGF_VARIATIONS ? '已播放到当前变化末尾。' : '已播放到主谱末尾。');
      return;
    }
    scheduleNextStep();
  }

  function selectBranchAndAdvance(childId) {
    if (!navigator || !data?.sgf) return;
    stopAutoplay();
    navigator.selectBranch(nodeId, childId);
    nodeId = childId;
    mainlineFollowConfirmed = Boolean(data?.sgf?.tree?.nodes[childId]?.mainline);
    setMessage('');
    renderPosition();
  }

  function safeNodeForTargetMove(targetMove) {
    const bounds = navigator.currentPathBounds(nodeId);
    const currentState = navigator.stateAt(nodeId);
    if (targetMove <= 0) return {id: bounds.openingNodeId, blockedError: null};
    if (currentState.error && targetMove > currentState.moveNumber) {
      return {id: nodeId, blockedError: currentState.error};
    }
    if (targetMove <= currentState.moveNumber) {
      return {id: navigator.nodeForMove(nodeId, targetMove), blockedError: null};
    }
    let cursorId = nodeId;
    let guard = 0;
    while (guard++ < 100000) {
      const nextId = navigator.next(cursorId);
      if (!nextId) break;
      const nextNode = data.sgf.tree.nodes[nextId];
      if (!nextNode || nextNode.position_error || nextNode.blocked) {
        return {id: cursorId, blockedError: nextNode?.position_error || '节点受阻'};
      }
      const candidate = navigator.stateAt(nextId);
      if (candidate.error) {
        return {id: cursorId, blockedError: candidate.error};
      }
      cursorId = nextId;
      if (candidate.moveNumber >= targetMove) break;
    }
    if (targetMove >= bounds.maxMove) {
      const afterId = navigator.next(cursorId);
      const afterNode = afterId ? data.sgf.tree.nodes[afterId] : null;
      if (afterNode && (afterNode.position_error || afterNode.blocked)) {
        return {id: cursorId, blockedError: afterNode.position_error || '节点受阻'};
      }
    }
    return {id: cursorId, blockedError: null};
  }

  function navigate(action) {
    if (!navigator || !data?.sgf || trialSession) return;
    const SPOILER_BLOCKED_NAV = new Set(['end', 'jump', 'fast-next', 'next10']);
    if (hideSpoilers() && SPOILER_BLOCKED_NAV.has(action)) return;
    stopAutoplay();
    const bounds = navigator.currentPathBounds(nodeId);
    const currentMove = navigator.stateAt(nodeId).moveNumber;

    if (action === 'start') {
      nodeId = bounds.openingNodeId;
      mainlineFollowConfirmed = false;
      setMessage('');
    } else if (action === 'prev') {
      nodeId = navigator.previous(nodeId) || nodeId;
      setMessage('');
    } else if (action === 'fast-prev' || action === 'prev10' || action === 'fast-next' || action === 'next10') {
      const delta = action === 'prev10' ? -10 : action === 'fast-prev' ? -5 : action === 'next10' ? 10 : 5;
      const target = Math.max(0, Math.min(bounds.maxMove, currentMove + delta));
      const res = safeNodeForTargetMove(target);
      nodeId = res.id;
      if (target === 0) mainlineFollowConfirmed = false;
      if (res.blockedError) setMessage(`已停在可靠局面（前方节点受阻：${res.blockedError}）。`, 'error');
      else setMessage('');
    } else if (action === 'next') {
      const state = navigator.stateAt(nodeId);
      if (state.error) return;
      nodeId = navigator.next(nodeId) || nodeId;
      setMessage('');
    } else if (action === 'end') {
      const res = safeNodeForTargetMove(bounds.maxMove);
      nodeId = res.id;
      if (res.blockedError) setMessage(`已停在可靠局面（前方节点受阻：${res.blockedError}）。`, 'error');
      else setMessage('');
    } else if (action === 'jump') {
      const input = panel.querySelector('#sgfMoveInput');
      const rawVal = input?.value?.trim();
      const value = Number(rawVal);
      if (!rawVal || !Number.isInteger(value)) {
        setMessage('请输入有效的整数手数。', 'error');
        return;
      }
      if (value < 0 || value > bounds.maxMove) {
        setMessage(`请输入 0 到 ${bounds.maxMove} 之间的整数手数。`, 'error');
        return;
      }
      const res = safeNodeForTargetMove(value);
      nodeId = res.id;
      if (value <= 0) mainlineFollowConfirmed = false;
      if (res.blockedError) setMessage(`已停在可靠局面（前方节点受阻：${res.blockedError}）。`, 'error');
      else setMessage('');
    } else if (action === 'fork') {
      const forkId = navigator.nearestFork(nodeId);
      if (forkId) {
        nodeId = forkId;
        setMessage('');
      } else {
        setMessage('当前分支上方无其他分叉点。', 'info');
      }
    } else if (action === 'mainline') {
      navigator.clearBranchSelections();
      mainlineFollowConfirmed = true;
      const targetMove = navigator.stateAt(nodeId).moveNumber;
      nodeId = navigator.mainlineNodeForMove(targetMove);
      const mainlineMoves = data.sgf.stats?.main_line_moves || 0;
      if (targetMove > mainlineMoves) {
        setMessage(`已定位至主线末手（主线共 ${mainlineMoves} 手）。`);
      } else {
        setMessage('');
      }
    }

    if (activeOverlay === 'jump' || activeOverlay === 'more') return closeOverlay();
    renderPosition();
  }

  function enterTrialMode() {
    if (!navigator || !data?.sgf) return;
    GoViewerSgfFind.exitIfActive();
    activeOverlay = null;
    lastOverlayTrigger = null;
    mobileCommentMode = 'closed';
    const state = navigator.stateAt(nodeId);
    if (state.error) {
      setMessage('当前局面异常，无法从此处开始试下。', 'error');
      return;
    }
    stopAutoplay();

    const originInfo = navigator.branchOriginInfo(nodeId);
    const trialEngineModule = window.GoSgfTrialEngine || globalThis.GoSgfTrialEngine;
    const initialKo = trialEngineModule?.detectOriginKo(data.sgf.tree, navigator, nodeId, data.sgf.board_size);

    trialSession = new trialEngineModule.TrialSession({
      boardSize: data.sgf.board_size,
      matchId,
      nodeId,
      moveNumber: state.moveNumber,
      pathDesc: originInfo.isMainline
        ? `第 ${state.moveNumber} 手`
        : `分支（第 ${originInfo.branchedAtMove} 手起）第 ${state.moveNumber} 手`,
      comment: data.sgf.tree.nodes[nodeId]?.comment || '',
      branchSelections: Object.fromEntries(navigator.branchSelections.entries()),
      initialState: state,
      initialKoPoint: initialKo,
    });

    setMessage('退出试下后不保存。');
    renderShell();
    focusBoard();
  }

  function exitTrialMode(force = false) {
    if (!trialSession) return false;
    if (!force && trialSession.hasTrialMoves()) {
      if (!confirm('当前有未保存的试下落子，返回原谱将丢弃本次试下。是否确认返回？')) {
        return false;
      }
    }
    nodeId = trialSession.originNodeId;
    trialSession = null;
    trialHoverPoint = null;
    activeOverlay = null;
    lastOverlayTrigger = null;
    setMessage('已返回原谱浏览。');
    renderShell();
    focusBoard();
    return true;
  }

  function trialUndo() {
    if (!trialSession || !trialSession.canUndo()) return;
    trialSession.undo();
    setMessage('');
    renderPosition();
  }

  function trialRedo() {
    if (!trialSession || !trialSession.canRedo()) return;
    trialSession.redo();
    setMessage('');
    renderPosition();
  }

  function trialPass() {
    if (!trialSession) return;
    const res = trialSession.playPass();
    if (res.consecutivePass) {
      setMessage('双方连续停一手。可继续试下或返回原谱。', 'info');
    } else {
      setMessage(res.replaced ? '已停一手（并替换原有后续试下）。' : '已停一手。');
    }
    renderPosition();
  }

  function trialReset() {
    if (!trialSession) return;
    if (trialSession.hasTrialMoves()) {
      if (!confirm('是否确认清空当前试下，重置回研究起点？')) {
        return;
      }
    }
    trialSession.reset();
    setMessage('已重置回研究起点。');
    renderPosition();
  }

  function boardGeometry(size) {
    // 两侧各留半颗棋子，再为坐标或棋子阴影留出空间。
    const gutter = showCoordinates ? 4.6 : 1.1;
    const diameter = 0.92;
    const step = (100 - 2 * gutter) / (size - 1 + diameter);
    const radius = step * diameter / 2;
    const start = gutter + radius;
    return {start, end: 100 - start, step, radius};
  }

  function boardPointFromEvent(event) {
    if (!data?.sgf) return null;
    const boardEl = panel.querySelector('#sgfBoard svg');
    if (!boardEl) return null;
    const rect = boardEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    let clientX, clientY;
    if (event.touches && event.touches.length) {
      clientX = event.touches[0].clientX;
      clientY = event.touches[0].clientY;
    } else if (event.changedTouches && event.changedTouches.length) {
      clientX = event.changedTouches[0].clientX;
      clientY = event.changedTouches[0].clientY;
    } else {
      clientX = event.clientX;
      clientY = event.clientY;
    }

    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return null;
    }

    const vx = ((clientX - rect.left) / rect.width) * 100;
    const vy = ((clientY - rect.top) / rect.height) * 100;
    const size = data.sgf.board_size;
    const {start, step} = boardGeometry(size);
    const bx = Math.round((vx - start) / step);
    const by = Math.round((vy - start) / step);

    if (bx >= 0 && bx < size && by >= 0 && by < size) {
      const exactX = start + bx * step;
      const exactY = start + by * step;
      const dist = Math.hypot(vx - exactX, vy - exactY);
      if (dist <= step * 0.55) {
        return {x: bx, y: by};
      }
    }
    return null;
  }

  function bindShell() {
    sgfEditor()?.bindPanelActions();
    dialog.dataset.sgfTwoCol = isDesktopTwoCol() ? '1' : '0';
    const dismissLayerForImport = () => {
      if (!activeOverlay) return;
      activeOverlay = null;
      lastOverlayTrigger = null;
      panel.querySelector('#sgfLayerOverlay')?.remove();
      panel.querySelector('#sgfLayerBackdrop')?.setAttribute('hidden', '');
    };
    panel.querySelector('[data-sgf-unlink]')?.addEventListener('click', dismissLayerForImport);
    panel.querySelector('#sgfFileInput')?.addEventListener('change', dismissLayerForImport);

    panel.querySelectorAll('[data-sgf-nav]').forEach(button => {
      button.addEventListener('click', () => navigate(button.dataset.sgfNav));
    });

    panel.querySelectorAll('[data-sgf-open-layer]').forEach(button => {
      button.addEventListener('click', () => openLayer(button.dataset.sgfOpenLayer, button));
    });

    panel.querySelectorAll('[data-sgf-close-layer]').forEach(button => {
      button.addEventListener('click', () => closeOverlay());
    });

    panel.querySelector('#sgfLayerBackdrop')?.addEventListener('click', () => closeOverlay());

    panel.querySelector('[data-sgf-head-trigger]')?.addEventListener('click', event => {
      if (isDesktopTwoCol()) return;
      if (event.target.closest('button, a, .sgf-result-value')) return;
      if (hideSpoilers() && event.target.closest('.sgf-head-main')) return;
      openLayer('info-drawer', panel.querySelector('#sgfBtnInfoMobile'));
    });

    panel.querySelectorAll('[data-sgf-back-info]').forEach(button => {
      button.addEventListener('click', () => selectTab('info'));
    });

    panel.querySelector('[data-sgf-open-info]')?.addEventListener('click', () => {
      openLayer('info-drawer', panel.querySelector('#sgfBtnInfoMobile'));
    });

    const sideTabs = panel.querySelector('.sgf-side-tabs');
    if (sideTabs) {
      const tabs = window.GoViewerUI.tabs(sideTabs, {
        onActivate(button) {
          sidebarTab = button.dataset.sgfSideTab;
          tabs.set(button);
          sideTabs.querySelectorAll('[data-sgf-side-tab]').forEach(tab => tab.classList.toggle('active', tab === button));
          panel.querySelectorAll('[data-sgf-pane]').forEach(pane => {
            pane.classList.toggle('is-active', pane.dataset.sgfPane === sidebarTab);
          });
          panel.querySelector('#sgfInfoPanel').scrollTop = 0;
          if (activeOverlay === 'comment-drawer' || activeOverlay === 'info-drawer') {
            activeOverlay = sidebarTab === 'info' ? 'info-drawer' : 'comment-drawer';
            const infoButton = panel.querySelector('#sgfBtnInfoMobile');
            infoButton.classList.toggle('active', sidebarTab === 'info');
            infoButton.setAttribute('aria-expanded', String(sidebarTab === 'info'));
            renderPosition();
          }
        },
      });
      tabs.set(sideTabs.querySelector('.active'));
    }

    panel.querySelector('[data-sgf-expand-comment]')?.addEventListener('click', () => {
      mobileCommentMode = 'closed';
      openLayer('comment-drawer', panel.querySelector('#sgfBtnCommentTool'));
    });

    panel.querySelector('[data-sgf-close-compact]')?.addEventListener('click', () => {
      mobileCommentMode = 'closed';
      renderShell();
      panel.querySelector('#sgfBtnCommentTool')?.focus({preventScroll: true});
    });

    panel.querySelector('#sgfInfoPanel')?.addEventListener('go:sgf-spoiler-toggle', () => {
      renderPosition();
    });

    panel.querySelectorAll('[data-sgf-board-theme]').forEach(button => {
      button.addEventListener('click', () => {
        boardTheme = button.dataset.sgfBoardTheme;
        try { localStorage.setItem(BOARD_THEME_KEY, boardTheme); } catch (_) {}
        panel.querySelectorAll('[data-sgf-board-theme]').forEach(item => {
          const active = item.dataset.sgfBoardTheme === boardTheme;
          item.classList.toggle('active', active);
          item.setAttribute('aria-pressed', String(active));
        });
        applyBoardTheme();
      });
    });

    panel.querySelector('#sgfMoveInput')?.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); navigate('jump'); }
    });

    const progressBar = panel.querySelector('#sgfProgressBar');
    if (progressBar) {
      const preview = panel.querySelector('#sgfProgressPreview');
      const handleProgress = event => {
        if (hideSpoilers()) return;
        stopAutoplay();
        const val = Number(event.target.value);
        if (Number.isInteger(val)) {
          const res = safeNodeForTargetMove(val);
          nodeId = res.id;
          if (val <= 0) mainlineFollowConfirmed = false;
          if (res.blockedError) setMessage(`已停在可靠局面（前方节点受阻：${res.blockedError}）。`, 'error');
          else setMessage('');
          renderPosition();
        }
      };
      progressBar.addEventListener('input', handleProgress);
      progressBar.addEventListener('change', event => {
        if (preview) preview.hidden = true;
        handleProgress(event);
      });
      const updatePreview = event => {
        if (!preview || hideSpoilers()) return;
        const rect = progressBar.getBoundingClientRect();
        if (!rect.width) return;
        const clientX = event.touches?.length ? event.touches[0].clientX : event.clientX;
        const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const move = Math.round(pct * Number(progressBar.max || 0));
        preview.textContent = `第 ${move} 手`;
        preview.style.left = `${pct * 100}%`;
        preview.hidden = false;
      };
      progressBar.addEventListener('pointermove', updatePreview);
      progressBar.addEventListener('pointerdown', updatePreview);
      progressBar.addEventListener('pointerup', () => { if (preview) preview.hidden = true; });
      progressBar.addEventListener('pointerleave', () => { if (preview) preview.hidden = true; });
      progressBar.addEventListener('pointercancel', () => { if (preview) preview.hidden = true; });
    }

    panel.querySelector('#sgfBtnAutoplay')?.addEventListener('click', toggleAutoplay);
    panel.querySelector('#sgfPlaySpeed')?.addEventListener('change', event => {
      playSpeed = Number(event.target.value) || 1000;
      if (isPlaying) {
        clearTimeout(playTimer);
        scheduleNextStep();
      }
    });

    panel.querySelectorAll('[data-sgf-find]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (hideSpoilers()) return;
        closeOverlay({restoreFocus: false});
        mobileCommentMode = 'closed';
        GoViewerSgfFind.toggle();
      });
    });
    panel.querySelector('#sgfFindExit')?.addEventListener('click', () => GoViewerSgfFind.exit());
    const runFind = () => GoViewerSgfFind.submitCoordText(panel.querySelector('#sgfFindCoord')?.value);
    panel.querySelector('#sgfFindGo')?.addEventListener('click', runFind);
    panel.querySelector('#sgfFindCoord')?.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); runFind(); }
    });
    panel.querySelector('#sgfFindPanel')?.addEventListener('click', event => {
      const button = event.target.closest('[data-find-node]');
      if (button) { event.preventDefault(); GoViewerSgfFind.jump(button.dataset.findNode); }
    });

    const boardEl = panel.querySelector('#sgfBoard');
    if (boardEl) {
      boardEl.addEventListener('click', event => {
        if (activeOverlay) return;
        if (GoViewerSgfFind.isActive()) {
          const pt = boardPointFromEvent(event);
          if (!pt) return;
          event.preventDefault();
          GoViewerSgfFind.search(pt.x, pt.y);
          return;
        }
        if (trialSession) {
          const pt = boardPointFromEvent(event);
          if (!pt) return;
          const isTouch = window.matchMedia('(pointer: coarse)').matches || (window.innerWidth <= 640 && event.pointerType === 'touch');
          if (isTouch) {
            const check = trialSession.validateMove(pt.x, pt.y);
            if (!check.legal) {
              setMessage(check.reason, 'error');
              trialSession.pendingMobilePoint = null;
              renderPosition();
              return;
            }
            trialSession.pendingMobilePoint = pt;
            trialHoverPoint = null;
            setMessage('');
            renderPosition();
            return;
          }
          const res = trialSession.playMove(pt.x, pt.y);
          if (res.success) {
            trialHoverPoint = null;
            setMessage(res.replaced ? '落子成功（已替换原有后续试下）。' : '');
          } else {
            setMessage(res.reason, 'error');
          }
          renderPosition();
          return;
        }

        const cand = event.target.closest('.sgf-cand-marker');
        if (cand && cand.dataset.candId) {
          event.stopPropagation();
          selectBranchAndAdvance(cand.dataset.candId);
        }
      });

      boardEl.addEventListener('keydown', event => {
        const cand = event.target.closest('.sgf-cand-marker');
        if (cand && cand.dataset.candId && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          event.stopPropagation();
          selectBranchAndAdvance(cand.dataset.candId);
        }
      });

      boardEl.addEventListener('mousemove', event => {
        if (!trialSession || activeOverlay) return;
        if (window.matchMedia('(pointer: coarse)').matches) return;
        const pt = boardPointFromEvent(event);
        if (!pt) {
          if (trialHoverPoint) {
            trialHoverPoint = null;
            renderPosition();
          }
          return;
        }
        if (!trialHoverPoint || trialHoverPoint.x !== pt.x || trialHoverPoint.y !== pt.y) {
          const check = trialSession.validateMove(pt.x, pt.y);
          trialHoverPoint = check.legal ? pt : null;
          renderPosition();
        }
      });

      boardEl.addEventListener('mouseleave', () => {
        if (trialSession && trialHoverPoint) {
          trialHoverPoint = null;
          renderPosition();
        }
      });
    }

    panel.querySelectorAll('.sgf-segmented-btn input[type="radio"]').forEach(radio => {
      radio.addEventListener('change', event => {
        if (!event.target.checked) return;
        numberMode = event.target.value;
        panel.querySelectorAll('.sgf-segmented-btn').forEach(btn => {
          const inp = btn.querySelector('input');
          if (inp) inp.checked = inp.value === numberMode;
          btn.classList.toggle('active', inp && inp.value === numberMode);
        });
        renderPosition();
      });
    });

    panel.querySelector('#sgfShowCoordinates')?.addEventListener('change', event => {
      showCoordinates = event.target.checked;
      try { localStorage.setItem(BOARD_COORDS_KEY, String(showCoordinates)); } catch (_) {}
      renderPosition();
    });

    panel.querySelector('#sgfShowLastMarker')?.addEventListener('change', event => {
      showLastMarker = event.target.checked;
      renderPosition();
    });

    panel.querySelector('#sgfBtnMobileConfirm')?.addEventListener('click', () => {
      const pt = trialSession?.pendingMobilePoint;
      if (!pt) return;
      const res = trialSession.playMove(pt.x, pt.y);
      if (res.success) setMessage(res.replaced ? '落子成功（已替换原有后续试下）。' : '');
      else setMessage(res.reason, 'error');
      renderPosition();
    });
    panel.querySelector('#sgfBtnMobileCancel')?.addEventListener('click', () => {
      trialSession.pendingMobilePoint = null;
      setMessage('');
      renderPosition();
    });

    panel.querySelectorAll('[data-sgf-trial]').forEach(btn => btn.addEventListener('click', enterTrialMode));
    panel.querySelectorAll('[data-sgf-trial-exit]').forEach(btn => btn.addEventListener('click', () => exitTrialMode()));
    panel.querySelector('[data-sgf-trial-action="undo"]')?.addEventListener('click', trialUndo);
    panel.querySelector('[data-sgf-trial-action="redo"]')?.addEventListener('click', trialRedo);
    panel.querySelector('[data-sgf-trial-action="pass"]')?.addEventListener('click', trialPass);
    panel.querySelector('[data-sgf-trial-action="reset"]')?.addEventListener('click', trialReset);

    panel.querySelectorAll('[data-sgf-toggle-sidebar],[data-sgf-toggle-comments]').forEach(btn => {
      btn.addEventListener('click', toggleSidebarOrComments);
    });

    panel.querySelectorAll('[data-sgf-game-select]').forEach(select => {
      select.addEventListener('change', event => {
        const id = event.target.value;
        if (id) load(id);
      });
    });
    panel.querySelectorAll('#sgfVersionSelect').forEach(select => {
      select.addEventListener('change', event => {
        if (event.target.value) load(matchId, event.target.value);
      });
    });
    panel.querySelectorAll('[data-save-game]').forEach(btn => {
      const {tournamentName, match, players, dateStr, g} = matchContextInfo();
      const archive = document.getElementById('sgfOpenInArchive')?.href || location.href;
      const edition = match.edition_id || g?.edition_id || new URL(archive).searchParams.get('ed');
      const safeName = [tournamentName, dateStr].filter(Boolean).join(' · ') || '棋谱';
      const pair = [players.black?.name || players.p1, players.white?.name || players.p2].filter(Boolean).join(' 对 ');
      window.GoFavorites.bind(btn, {type: 'game', id: matchId, edition, safeName,
        name: [safeName, pair].filter(Boolean).join(' · ')});
    });
    panel.querySelectorAll('[data-sgf-download]').forEach(btn => btn.addEventListener('click', () => {
      const content = downloads.get(data?.sgf);
      if (!content) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([content], {type: 'application/x-go-sgf;charset=utf-8'}));
      link.download = '棋谱.sgf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }));
    panel.querySelectorAll('[data-sgf-retry]').forEach(btn => btn.addEventListener('click', () => load(matchId)));
  }

  function boardSvg(state) {
    const size = data.sgf.board_size;
    const {start, end, step, radius} = boardGeometry(size);
    const xy = (x, y) => [start + x * step, start + y * step];
    const gridKey = `${size}:${showCoordinates}`;
    let grid = boardGridCache.get(gridKey);
    const stones = [], markers = [];
    if (!grid) {
      grid = [];
      for (let i = 0; i < size; i++) {
        const p = start + i * step;
        grid.push(`<line x1="${start}" y1="${p}" x2="${end}" y2="${p}" class="sgf-grid-line"/>`);
        grid.push(`<line x1="${p}" y1="${start}" x2="${p}" y2="${end}" class="sgf-grid-line"/>`);
      }
      grid.push(`<rect x="${start}" y="${start}" width="${end - start}" height="${end - start}" class="sgf-grid-border"/>`);
      for (const star of engine.starPoints(size)) {
        const [x, y] = xy(star.x, star.y);
        grid.push(`<circle cx="${x}" cy="${y}" r="${Math.max(.6, radius * .2)}" class="sgf-star"/>`);
      }
      if (showCoordinates) {
        for (let i = 0; i < size; i++) {
          const p = start + i * step;
          for (const y of [2.3, 97.7]) grid.push(`<text x="${p}" y="${y}" class="sgf-coord">${E(engine.COLUMNS[i])}</text>`);
          for (const x of [2.3, 97.7]) grid.push(`<text x="${x}" y="${p}" class="sgf-coord">${size - i}</text>`);
        }
      }
      boardGridCache.set(gridKey, grid);
    }

    let hasLastStone = false, lastX = -1, lastY = -1;
    if (showLastMarker && state.moveNumber > 0 && state.lastMove && !state.lastMove.pass) {
      lastX = state.lastMove.x;
      lastY = state.lastMove.y;
      if (lastX >= 0 && lastX < size && lastY >= 0 && lastY < size) {
        const lastIdx = lastY * size + lastX;
        const expectedColour = state.lastMove.colour === 'B' ? 1 : 2;
        if (state.cells[lastIdx] === expectedColour) hasLastStone = true;
      }
    }

    const stoneList = trialSession ? trialSession.stones() : navigator.stones(state);
    for (const stone of stoneList) {
      const [x, y] = xy(stone.x, stone.y);
      stones.push(`<g class="sgf-stone-group" data-pt="${stone.x},${stone.y}" data-color="${stone.colour}"><circle cx="${x}" cy="${y}" r="${radius}" class="sgf-stone ${stone.colour === 'B' ? 'black' : 'white'}"/>`);

      if (hasLastStone && stone.x === lastX && stone.y === lastY) {
        const ringRadius = radius * (isNumberVisible(stone.number, state.moveNumber, numberMode) ? 0.87 : 0.57);
        const ringStroke = radius * 0.14;
        markers.push(`<circle cx="${x}" cy="${y}" r="${ringRadius.toFixed(2)}" class="sgf-last-ring ${stone.colour === 'B' ? 'on-black' : 'on-white'}" fill="none" stroke-width="${ringStroke.toFixed(2)}"/>`);
      }

      if (isNumberVisible(stone.number, state.moveNumber, numberMode)) {
        const numStr = String(stone.number);
        const numLen = numStr.length;
        const fontScale = numLen >= 3 ? 0.66 : numLen === 2 ? 0.82 : 0.94;
        const fontSize = Math.max(1.2, radius * fontScale);
        const yOffset = radius * (numLen >= 3 ? 0.24 : 0.32);
        stones.push(`<text x="${x}" y="${y + yOffset}" text-anchor="middle" class="sgf-move-number ${stone.colour === 'B' ? 'on-black' : 'on-white'}" style="font-size:${fontSize.toFixed(2)}px" data-move-num="${stone.number}">${stone.number}</text>`);
      }
      stones.push('</g>');
    }

    if (state.lastMove?.pass) {
      markers.push(`<text x="${end + 2}" y="${start + 3}" text-anchor="start" class="sgf-pass-mark">停</text>`);
    }

    if (trialSession) {
      if (trialHoverPoint && !trialSession.pendingMobilePoint) {
        const [hx, hy] = xy(trialHoverPoint.x, trialHoverPoint.y);
        const toMoveColor = state.toMove === 'B' ? 'black' : 'white';
        markers.push(`<circle cx="${hx}" cy="${hy}" r="${radius}" class="sgf-stone-preview ${toMoveColor}"/>`);
      }
      if (trialSession.keyboardCursor) {
        const [kx, ky] = xy(trialSession.keyboardCursor.x, trialSession.keyboardCursor.y);
        const kSize = radius * 1.8;
        markers.push(`<rect x="${(kx - kSize / 2).toFixed(2)}" y="${(ky - kSize / 2).toFixed(2)}" width="${kSize.toFixed(2)}" height="${kSize.toFixed(2)}" class="sgf-keyboard-cursor" rx="${(radius * 0.25).toFixed(2)}"/>`);
      }
      if (trialSession.pendingMobilePoint) {
        const [tx, ty] = xy(trialSession.pendingMobilePoint.x, trialSession.pendingMobilePoint.y);
        const toMoveColor = state.toMove === 'B' ? 'black' : 'white';
        markers.push(`<circle cx="${tx}" cy="${ty}" r="${radius}" class="sgf-stone-preview ${toMoveColor}"/>`);
        markers.push(`<circle cx="${tx}" cy="${ty}" r="${(radius * 1.3).toFixed(2)}" class="sgf-touch-point"/>`);
      }
    }

    const candidates = !trialSession ? navigator.candidateMoves(nodeId) : [];
    if (candidates.length > 1) {
      const pointMap = new Map();
      for (const cand of candidates) {
        if (cand.hasCoord) {
          const key = `${cand.x},${cand.y}`;
          if (!pointMap.has(key)) pointMap.set(key, []);
          pointMap.get(key).push(cand);
        }
      }
      for (const [key, cList] of pointMap.entries()) {
        const [px, py] = key.split(',').map(Number);
        const [cx, cy] = xy(px, py);
        const isCombo = cList.length > 1;
        const firstCand = cList[0];
        const comboLetters = isCombo ? cList.map(c => c.letter).join('/') : firstCand.letter;
        const isMainline = cList.some(c => c.isMainline);
        const isChosen = cList.some(c => c.isChosen);
        const candColor = firstCand.color === 'B' ? 'cand-on-black' : 'cand-on-white';
        const boxW = radius * (isCombo ? 2.3 : 1.7);
        const boxH = radius * 1.6;
        const fontSz = radius * (isCombo ? 0.62 : 0.82);
        const titleText = cList.map(c => `[${c.letter}] ${c.label}${c.comment ? ' (' + c.comment.slice(0, 50) + ')' : ''}`).join('\n');

        markers.push(`<g class="sgf-cand-marker ${isMainline ? 'cand-mainline' : 'cand-branch'} ${isChosen ? 'cand-chosen' : ''} ${candColor}" data-cand-id="${firstCand.childId}" tabindex="0" role="button" aria-label="候选着手 ${comboLetters}：${E(titleText)}">`);
        markers.push(`<rect x="${(cx - boxW / 2).toFixed(2)}" y="${(cy - boxH / 2).toFixed(2)}" width="${boxW.toFixed(2)}" height="${boxH.toFixed(2)}" rx="${(radius * 0.35).toFixed(2)}" class="sgf-cand-box"/>`);
        markers.push(`<text x="${cx.toFixed(2)}" y="${(cy + fontSz * 0.35).toFixed(2)}" text-anchor="middle" class="sgf-cand-text" style="font-size:${fontSz.toFixed(2)}px">${comboLetters}</text>`);
        markers.push(`<title>${E(titleText)}</title>`);
        markers.push(`</g>`);
      }
    }
    const current = data.sgf.tree.nodes[nodeId];
    const move = current?.move;
    const aria = `${data.sgf.board_size}路棋盘，第${state.moveNumber}手${state.lastMove?.pass ? '停一手' : move ? `，${move.color === 'B' ? '黑' : '白'}${engine.coordinate(size, move.x, move.y)}` : ''}`;
    return `<svg viewBox="0 0 100 100" role="img" aria-label="${E(aria)}" data-board-size="${size}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sgfBoardSheen" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" class="sgf-board-grad-start"/><stop offset="100%" class="sgf-board-grad-end"/></linearGradient>
        <pattern id="sgfBoardGrain" patternUnits="userSpaceOnUse" width="100" height="7"><path d="M0 2 Q25 1 50 2 T100 2 M0 5 Q28 6 55 5 T100 5" class="sgf-board-grain-line"/></pattern>
        <radialGradient id="sgfBlackStoneGrad" cx="32%" cy="28%" r="68%"><stop offset="0%" class="sgf-black-highlight"/><stop offset="45%" class="sgf-black-mid"/><stop offset="100%" class="sgf-black-edge"/></radialGradient>
        <radialGradient id="sgfWhiteStoneGrad" cx="30%" cy="26%" r="72%"><stop offset="0%" class="sgf-white-highlight"/><stop offset="65%" class="sgf-white-mid"/><stop offset="100%" class="sgf-white-edge"/></radialGradient>
        <filter id="sgfStoneShadow" x="-30%" y="-30%" width="170%" height="170%"><feDropShadow dx="0.18" dy="0.32" stdDeviation="0.28" class="sgf-stone-shadow"/></filter>
      </defs>
      <rect width="100" height="100" class="sgf-board-surface"/>
      <rect width="100" height="100" class="sgf-board-grain"/>
      <g class="sgf-layer-grid">${grid.join('')}</g>
      <g class="sgf-layer-captures"></g>
      <g class="sgf-layer-stones">${stones.join('')}</g>
      <g class="sgf-layer-markers">${markers.join('')}</g>
    </svg>`;
  }

  function renderBoard(state) {
    const board = panel.querySelector('#sgfBoard');
    if (!board) return;
    applyBoardTheme();
    const markup = boardSvg(state);
    const current = board.querySelector('svg');
    const matchKey = `${matchId}:${trialSession ? 'trial' : 'record'}`;
    if (!current || Number(current.dataset.boardSize) !== data.sgf.board_size ||
        board.dataset.showCoordinates !== String(showCoordinates)) {
      board.innerHTML = markup;
      board.dataset.showCoordinates = String(showCoordinates);
      board.dataset.renderMatch = matchKey;
      board.dataset.renderMove = state.moveNumber;
      return;
    }
    const next = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
    const stoneLayer = current.querySelector('.sgf-layer-stones');
    const captureLayer = current.querySelector('.sgf-layer-captures');
    const markerLayer = current.querySelector('.sgf-layer-markers');
    const nextStones = [...next.querySelectorAll('.sgf-layer-stones > .sgf-stone-group')];
    const nextByPoint = new Map(nextStones.map(group => [group.dataset.pt, group]));
    const previous = new Map([...stoneLayer.children].map(group => [group.dataset.pt, group]));
    const singleStep = board.dataset.renderMatch === matchKey &&
      Math.abs(Number(board.dataset.renderMove) - state.moveNumber) === 1 &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!singleStep) captureLayer.replaceChildren();
    for (const [point, group] of previous) {
      const nextGroup = nextByPoint.get(point);
      if (!nextGroup || nextGroup.dataset.color !== group.dataset.color) {
        if (singleStep) {
          const ghost = group.cloneNode(true);
          ghost.classList.add('is-captured-stone');
          captureLayer.append(ghost);
          setTimeout(() => ghost.remove(), 190);
        }
        group.remove();
        previous.delete(point);
      }
    }
    for (const nextGroup of nextStones) {
      const old = previous.get(nextGroup.dataset.pt);
      if (old) {
        const oldNumber = old.querySelector('.sgf-move-number');
        const newNumber = nextGroup.querySelector('.sgf-move-number');
        if ((oldNumber?.outerHTML || '') !== (newNumber?.outerHTML || '')) {
          oldNumber?.remove();
          if (newNumber) old.append(document.importNode(newNumber, true));
        }
      } else {
        const group = document.importNode(nextGroup, true);
        if (singleStep) {
          group.classList.add('is-new-stone');
          group.addEventListener('animationend', () => group.classList.remove('is-new-stone'), {once: true});
        }
        stoneLayer.append(group);
      }
    }
    const markerNodes = [...next.querySelector('.sgf-layer-markers').children].map(item => document.importNode(item, true));
    if (singleStep) markerNodes.find(item => item.classList?.contains('sgf-last-ring'))?.classList.add('is-new-ring');
    markerLayer.replaceChildren(...markerNodes);
    current.setAttribute('aria-label', next.getAttribute('aria-label'));
    board.dataset.renderMatch = matchKey;
    board.dataset.renderMove = state.moveNumber;
  }

  function renderTrialPosition() {
    if (!trialSession) return;
    const state = trialSession.currentState;
    const size = trialSession.boardSize;

    renderBoard(state);

    const path = panel.querySelector('#sgfPathStatus');
    if (path) {
      const moveCount = trialSession.trialMoveCount;
      const lastMove = state.lastMove;
      let text = `试下 · 起点 ${trialSession.originPathDesc} · 第 ${moveCount} 手`;
      if (lastMove?.pass) text += '（停一手）';
      else if (lastMove) text += `（${lastMove.colour === 'B' ? '黑' : '白'} ${engine.coordinate(size, lastMove.x, lastMove.y)}）`;
      text += ` · 下一手 ${state.toMove === 'B' ? '黑' : '白'}`;
      if (trialSession.lastNotice) text += ` · ${trialSession.lastNotice}`;
      path.textContent = text;
      path.classList.remove('error');
    }

    const comment = panel.querySelector('#sgfNodeComment');
    if (comment) {
      comment.textContent = trialSession.originComment || '本手暂无解说。';
      comment.classList.toggle('empty', !trialSession.originComment);
    }

    const banner = panel.querySelector('.sgf-trial-banner .sgf-trial-meta');
    if (banner) {
      const moveCount = trialSession.trialMoveCount;
      const toMoveName = state.toMove === 'B' ? '黑先' : '白先';
      const caps = `提子 黑 ${state.captures.B} / 白 ${state.captures.W}`;
      banner.innerHTML = `起点：${E(trialSession.originPathDesc)} · 第 <strong>${moveCount}</strong> 手 · ${toMoveName} · ${E(caps)}`;
    }

    const btnUndo = panel.querySelector('[data-sgf-trial-action="undo"]');
    if (btnUndo) btnUndo.disabled = !trialSession.canUndo();
    const btnRedo = panel.querySelector('[data-sgf-trial-action="redo"]');
    if (btnRedo) btnRedo.disabled = !trialSession.canRedo();
    const btnReset = panel.querySelector('[data-sgf-trial-action="reset"]');
    if (btnReset) btnReset.disabled = !trialSession.hasTrialMoves();

    const pt = trialSession.pendingMobilePoint;
    panel.querySelector('.sgf-trial-banner').setAttribute('aria-hidden', String(!!pt));
    panel.querySelector('#sgfMobileConfirmBar').setAttribute('aria-hidden', String(!pt));
    panel.querySelector('#sgfPendingMove').textContent = pt
      ? `${state.toMove === 'B' ? '黑' : '白'} ${engine.coordinate(size, pt.x, pt.y)}` : '';
  }

  function renderPosition() {
    if (trialSession) {
      renderTrialPosition();
      return;
    }
    const state = navigator.stateAt(nodeId);
    const node = data.sgf.tree.nodes[nodeId];
    const bounds = navigator.currentPathBounds(nodeId);
    const originInfo = navigator.branchOriginInfo(nodeId);
    const spoiler = hideSpoilers();
    const moveChanged = lastCommentNodeId !== nodeId;
    lastCommentNodeId = nodeId;

    renderBoard(state);

    const input = panel.querySelector('#sgfMoveInput');
    if (input && document.activeElement !== input) {
      input.value = state.moveNumber;
      input.max = bounds.maxMove;
    }

    const progressBar = panel.querySelector('#sgfProgressBar');
    if (progressBar && document.activeElement !== progressBar) {
      progressBar.max = bounds.maxMove;
      progressBar.value = state.moveNumber;
    }
    if (progressBar) {
      progressBar.style.setProperty('--progress-pct', `${bounds.maxMove ? state.moveNumber / bounds.maxMove * 100 : 0}%`);
    }

    const counterBtn = panel.querySelector('#sgfMoveCounterBtn');
    if (counterBtn) {
      counterBtn.disabled = spoiler;
      counterBtn.setAttribute('aria-label', spoiler ? `第 ${state.moveNumber} 手` : `第 ${state.moveNumber} 手，共 ${bounds.maxMove} 手，点击跳转到指定手数`);
    }
    const progressCurrent = panel.querySelector('#sgfProgressCurrent');
    if (progressCurrent) progressCurrent.textContent = state.moveNumber;
    const progressTotal = panel.querySelector('#sgfProgressTotal');
    if (progressTotal) progressTotal.textContent = bounds.maxMove;

    const moveCoordText = state.moveNumber === 0
      ? (navigator.handicap >= 2 ? `开局（让 ${navigator.handicap} 子）` : '开局')
      : state.lastMove?.pass
        ? `${state.lastMove.colour === 'B' ? '黑' : '白'} · 停一手`
        : state.lastMove
          ? `${state.lastMove.colour === 'B' ? '黑' : '白'} · ${engine.coordinate(data.sgf.board_size, state.lastMove.x, state.lastMove.y)}`
          : (node?.name || '开局');

    const moveBrief = panel.querySelector('#sgfMoveBrief');
    if (moveBrief) {
      moveBrief.textContent = !bounds.isMainline ? `${moveCoordText} · 分支` : moveCoordText;
    }
    const capturesEl = panel.querySelector('#sgfCaptures');
    if (capturesEl) {
      const bCap = state.captures?.B || 0;
      const wCap = state.captures?.W || 0;
      capturesEl.textContent = `提子 黑 ${bCap} / 白 ${wCap}`;
    }

    const heading = panel.querySelector('#sgfCurrentHeading');
    if (heading) heading.textContent = `第 ${state.moveNumber} 手`;
    const nextLabel = panel.querySelector('#sgfNextLabel');
    if (nextLabel) nextLabel.textContent = `下一手：${state.toMove === 'B' ? '黑' : '白'}`;

    const moveDetail = panel.querySelector('#sgfMoveDetail');
    if (moveDetail) {
      moveDetail.textContent = moveCoordText + (node?.name && state.moveNumber > 0 ? ` · ${node.name}` : '');
    }

    const errorBanner = panel.querySelector('#sgfErrorBanner');
    if (errorBanner) {
      if (state.error) {
        errorBanner.hidden = false;
        errorBanner.textContent = `棋谱解析受阻（节点 ${state.errorNode || nodeId}）：${state.error}`;
      } else {
        errorBanner.hidden = true;
      }
    }

    const rawComment = node?.comment || '';
    const hasComment = Boolean(rawComment.trim());
    const comment = panel.querySelector('#sgfNodeComment');
    if (comment) {
      comment.textContent = hasComment ? rawComment : '本手暂无解说。';
      comment.classList.toggle('empty', !hasComment);
    }

    const compactTitle = panel.querySelector('#sgfCompactTitle');
    const compactBody = panel.querySelector('#sgfCompactBody');
    if (compactTitle) compactTitle.textContent = `第 ${state.moveNumber} 手 · ${moveCoordText}`;
    if (compactBody) {
      compactBody.textContent = hasComment ? rawComment : '本手暂无解说。';
      compactBody.classList.toggle('empty', !hasComment);
      if (moveChanged) compactBody.scrollTop = 0;
    }
    if (moveChanged) {
      const infoEl = panel.querySelector('#sgfInfoPanel');
      if (infoEl) infoEl.scrollTop = 0;
    }

    const commentBtn = panel.querySelector('#sgfBtnCommentTool');
    const commentDot = panel.querySelector('#sgfCommentDot');
    const compactVisible = !isDesktopTwoCol() && mobileCommentMode === 'compact' && !spoiler && !GoViewerSgfFind.isActive();
    const commentOpen = compactVisible || activeOverlay === 'comment-drawer';
    if (commentBtn) {
      commentBtn.classList.toggle('active', commentOpen);
      commentBtn.setAttribute('aria-expanded', String(commentOpen));
      commentBtn.setAttribute('aria-label', !commentOpen && hasComment && !spoiler ? '解说（本手有解说）' : '解说');
      commentBtn.title = !commentOpen && hasComment && !spoiler ? '查看本手解说（本手有解说）' : '打开或收起解说';
    }
    if (commentDot) {
      commentDot.hidden = commentOpen || !hasComment || spoiler;
    }

    const path = panel.querySelector('#sgfPathStatus');
    if (path) {
      const statusText = state.error
        ? `停止（节点 ${state.errorNode || '未知'}）：${state.error} 当前只显示错误前的可靠局面。`
        : `${moveCoordText}；下一手 ${state.toMove === 'B' ? '黑' : '白'}`;
      path.textContent = statusText;
      path.classList.toggle('error', !!state.error);
    }

    const atStart = nodeId === bounds.openingNodeId || !navigator.previous(nodeId);
    const atEnd = !navigator.next(nodeId) || !!state.error;
    const controls = {
      start: atStart,
      prev10: atStart,
      'fast-prev': atStart,
      prev: atStart,
      next: atEnd,
      'fast-next': atEnd,
      next10: atEnd,
      end: atEnd,
      jump: !!state.error,
      fork: !navigator.nearestFork(nodeId) || !!state.error,
      mainline: bounds.isMainline || !!state.error,
    };
    for (const button of panel.querySelectorAll('[data-sgf-nav]')) {
      if (button.dataset.sgfNav in controls) button.disabled = controls[button.dataset.sgfNav];
    }
    updateAutoplayUi();
  }

  function consumeTopLayerOnEscape() {
    if (!dialog.open || panel.hidden) return false;
    if (activeOverlay) {
      closeOverlay();
      return true;
    }
    if (trialSession && trialSession.pendingMobilePoint) {
      trialSession.pendingMobilePoint = null;
      setMessage('');
      renderPosition();
      return true;
    }
    if (GoViewerSgfFind.isActive()) {
      GoViewerSgfFind.exit();
      return true;
    }
    if (trialSession) {
      exitTrialMode();
      return true;
    }
    return false;
  }

  dialog.addEventListener('click', event => {
    const button = event.target.closest('[data-sgf-open]');
    if (button) selectTab('sgf', button.dataset.sgfOpen);
  });

  dialog.addEventListener('cancel', event => {
    if (panel.hidden) return;
    if (consumeTopLayerOnEscape()) {
      event.preventDefault();
    }
  });

  const matchModal = window.GoViewerUI.dialog(dialog, {
    beforeClose() {
      if (!trialSession?.hasTrialMoves()) return true;
      if (!confirm('当前有未保存的试下落子，关闭将丢弃试下。是否确认离开？')) return false;
      trialSession = null;
      return true;
    },
  });

  window.addEventListener('beforeunload', event => {
    if (trialSession && trialSession.hasTrialMoves()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && isPlaying) stopAutoplay();
  });
  window.addEventListener('blur', () => {
    if (isPlaying) stopAutoplay();
  });

  document.addEventListener('keydown', event => {
    if (!dialog.open || panel.hidden) return;
    const openDialogs = Array.from(document.querySelectorAll('dialog[open]'));
    if (openDialogs[openDialogs.length - 1] !== dialog) return;

    if (event.key === 'Escape') {
      if (consumeTopLayerOnEscape()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    const target = event.target;
    if (activeOverlay || event.defaultPrevented || target.closest('[role="tab"]')) return;
    const isInteractive = !!target.closest('button, summary, a[href], input, select, textarea, [contenteditable="true"], [role="button"], [role="tab"], [role="radio"]');

    if (event.key === ' ' || event.code === 'Space') {
      if (!isInteractive && data?.sgf && !trialSession && !activeOverlay) {
        event.preventDefault();
        toggleAutoplay();
      }
      return;
    }

    if (!navigator || !data?.sgf) return;

    if (trialSession) {
      if (event.ctrlKey || event.metaKey) {
        if (event.altKey || event.isComposing || target.isContentEditable ||
            target.closest('input, textarea, select, [role="textbox"]')) return;
        const key = event.key.toLowerCase();
        if (key !== 'z' && key !== 'y') return;
        event.preventDefault();
        if (key === 'y' || event.shiftKey) trialRedo();
        else trialUndo();
        return;
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        if (!target.closest('input,textarea,select,[contenteditable="true"]')) {
          event.preventDefault();
          const cur = trialSession.keyboardCursor || {x: 0, y: 0};
          const sz = trialSession.boardSize;
          let nx = cur.x, ny = cur.y;
          if (event.key === 'ArrowUp') ny = Math.max(0, ny - 1);
          if (event.key === 'ArrowDown') ny = Math.min(sz - 1, ny + 1);
          if (event.key === 'ArrowLeft') nx = Math.max(0, nx - 1);
          if (event.key === 'ArrowRight') nx = Math.min(sz - 1, nx + 1);
          trialSession.keyboardCursor = {x: nx, y: ny};
          renderPosition();
          return;
        }
      }
      if (event.key === 'Enter') {
        if (!target.closest('input,textarea,select,button,[contenteditable="true"]')) {
          event.preventDefault();
          const pt = trialSession.pendingMobilePoint || trialSession.keyboardCursor;
          if (pt) {
            const res = trialSession.playMove(pt.x, pt.y);
            if (res.success) setMessage(res.replaced ? '落子成功（已替换原有后续试下）。' : '');
            else setMessage(res.reason, 'error');
            renderPosition();
          }
          return;
        }
      }
      return;
    }

    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (target.closest('[role="tab"],input,textarea,select,[contenteditable="true"]')) return;

    if ((event.key === 't' || event.key === 'T') && !event.shiftKey) {
      const boardEl = panel.querySelector('#sgfBoard');
      if (boardEl && document.activeElement === boardEl && !activeOverlay) {
        event.preventDefault();
        enterTrialMode();
      }
      return;
    }

    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      navigate(event.key === 'PageUp' ? 'fast-prev' : 'fast-next');
      return;
    }

    if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      navigate(event.key === 'ArrowLeft' ? 'prev10' : 'next10');
      return;
    }

    const actions = {ArrowLeft: 'prev', ArrowRight: 'next', Home: 'start', End: 'end'};
    if (!(event.key in actions)) return;
    event.preventDefault();
    navigate(actions[event.key]);
  });

  find.init({
    engine, escape: E,
    panel: () => panel,
    getNavigator: () => navigator,
    getData: () => data,
    getNodeId: () => nodeId,
    setNodeId: id => { nodeId = id; },
    setMessage,
    stopAutoplay,
    hasTrialMoves: () => !!(trialSession && trialSession.hasTrialMoves()),
    exitTrial: force => exitTrialMode(force),
    confirmExitTrial: msg => confirm(msg),
    clearMainlineFollow: () => { mainlineFollowConfirmed = false; },
    renderShell,
    renderPosition,
  });

  window.GoViewerSgf = {
    updateMatchDialog,
    syncGames,
    selectTab,
    load,
    reset,
    openStudy,
    openDialog: matchModal.open,
    context: () => ({matchId, loadedFor, hasData: !!data, tabActive: !panel.hidden}),
    openMatch: id => selectTab('sgf', id),
  };
})();
