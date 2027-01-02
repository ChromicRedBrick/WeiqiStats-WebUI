    (function() {
      // 1. Data Store
      const indexList = window.TOURNAMENTS_INDEX || [];
      const rankingList = window.CHAMPIONS_RANKING || [];
      const allData = window.ALL_TOURNAMENTS_DATA || {};
      const boot = window.GoStatsBoot || null;
      const dataClient = window.GoStatsDataClient || null;
      const publicMode = !!(dataClient && dataClient.isPublic);
      const lazyMode = !!(dataClient && (dataClient.isLazy || dataClient.isPublic));
      let editionRequestToken = 0;

      const M = window.GoViewerModel;
      const esc = M.escape;
      const playerList = M.collectPlayers(allData, window.PLAYERS_DATA || []);
      let playerAliases = {ids: window.PLAYER_ID_ALIASES || {}, names: window.PLAYER_NAME_ALIASES || {}};
      const editButton = (...args) => publicMode ? '' : (window.GoViewerEditor?.button?.(...args) || '');
      const quickEditButton = m => publicMode ? '' : (window.GoViewerEditor?.quick?.(m) || '');
      let currentEdges = [];
      // Retain the visible round scope for off-screen exports, including redraws.
      let exportTree = null;
      const expandedSeries = new Set();
      let drawFrame = 0;
      const LEGACY_MODE_KEY = 'go_bracket_view_mode_v2';
      const PRESENTATION_KEY = 'go_bracket_presentation_v1';
      const ORIENTATION_KEY = 'go_bracket_orientation_v1';
      const CHAMPION_PATH_KEY = 'go_bracket_champion_path_v1';
      const DOUBLE_LOSER_LINES_KEY = 'go_double_loser_lines_v1';
      const SERIES_MARK_STYLE_KEY = 'go_series_mark_style_v1';
      const SHOW_FINALS_BADGES_KEY = 'go_show_finals_badges_v1';
      const THEME_KEY = 'go_viewer_theme_v1';
      let legacyMode = '';
      let storedPresentation = 'wiki';
      let storedOrientation = 'horizontal';
      let championPathEnabled = true;
      let showLoserLines = true;
      let currentSeriesMarkStyle = 'check';
      let showFinalsBadges = true;
      let storedTheme = '';
      try {
        legacyMode = localStorage.getItem(LEGACY_MODE_KEY) || '';
        storedPresentation = localStorage.getItem(PRESENTATION_KEY) || (legacyMode === 'modern' ? 'modern' : 'wiki');
        storedOrientation = localStorage.getItem(ORIENTATION_KEY) || 'horizontal';
        if (localStorage.getItem(CHAMPION_PATH_KEY) === 'off') championPathEnabled = false;
        if (localStorage.getItem(DOUBLE_LOSER_LINES_KEY) === 'hover') showLoserLines = false;
        const storedMarkStyle = localStorage.getItem(SERIES_MARK_STYLE_KEY);
        if (storedMarkStyle === 'check' || storedMarkStyle === 'text') currentSeriesMarkStyle = storedMarkStyle;
        if (localStorage.getItem(SHOW_FINALS_BADGES_KEY) === '0') showFinalsBadges = false;
        storedTheme = localStorage.getItem(THEME_KEY) || '';
      } catch (_) {}
      document.body.dataset.championPath = championPathEnabled ? 'on' : 'off';
      document.body.dataset.seriesMarkStyle = currentSeriesMarkStyle;
      document.body.dataset.finalsBadges = showFinalsBadges ? 'on' : 'off';
      const router = window.GoViewerRouter || null;
      const themeManager = window.GoViewerTheme || null;
      const initialRoute = router ? router.read() : null;
      const urlParams = new URLSearchParams(window.location.search);
      let currentEditionId = (initialRoute ? initialRoute.ed : urlParams.get("ed")) || "";
      const editorDrawer = publicMode ? null : window.GoViewerDrawer;
      let currentTournamentId = '';
      let currentTournamentEditions = [];
      let catalog = null;
      let zoomLevel = 1.0;
      let pinnedTrack = null, showGameDates = false;
      try { showGameDates = localStorage.getItem('go.bracket.dates') === 'on'; } catch {}
      let activeGroupDouble = null;
      const initialRouteMode = initialRoute ? initialRoute.mode : urlParams.get("mode");
      let lastStandardViewMode = ["modern", "wiki"].includes(initialRouteMode || storedPresentation) ? (initialRouteMode || storedPresentation) : "wiki";
      let currentViewMode = ["modern", "wiki", "draw"].includes(initialRouteMode || storedPresentation) ? (initialRouteMode || storedPresentation) : "wiki";
      const initialRouteOrient = initialRoute ? initialRoute.orient : urlParams.get("orient");
      let currentOrientation = ["horizontal", "vertical"].includes(initialRouteOrient || storedOrientation) ? (initialRouteOrient || storedOrientation) : "horizontal";
      // 赛段范围：正赛（默认） / 预选赛，按资料中的阶段和地区分组展示。
      let currentScope = initialRoute ? initialRoute.scope : (['prelim','side_event','unclassified'].includes(urlParams.get('scope')) ? urlParams.get('scope') : 'main');
      let prelimViewMode = 'tree';
      let activePrelimGroupKey = '';
      let activePrelimSummaryKey = '';
      let activePrelimListGroupKey = '';
      let twoPrelimColumns = false;
      const PRELIM_MIN_ZOOM = .73;
      let routeView = initialRoute ? initialRoute.view : (urlParams.get('view') === 'table' ? 'table' : 'chart');
      // Plain edition links favor the round list on narrow screens. Explicit chart,
      // presentation and match links keep their original navigation semantics.
      let mobileDefaultPending = routeView === 'chart' &&
        !['view', 'mode', 'orient', 'match', 'player'].some(key => urlParams.has(key));
      // 外观主题与对阵呈现相互独立；旧“维基版/现代版”按原实际效果映射：维基=紧凑表格+浅色，现代=卡片+深色。
      const legacyThemeFallback = legacyMode === 'modern' || currentViewMode === 'modern' ? 'dark' : 'light';
      let themePreference = themeManager
        ? themeManager.getPreference({fallback: legacyThemeFallback})
        : (['light', 'dark', 'auto'].includes(urlParams.get('theme')) ? urlParams.get('theme')
          : (['light', 'dark', 'auto'].includes(storedTheme) ? storedTheme : legacyThemeFallback));
      let currentTheme = themeManager ? themeManager.resolve(themePreference) : '';
      let restoringRoute = false;
      let routeSequence = 0;
      let retryEdition = null;
      const collapsedGroupEditions = new Set();
      let applyingDeepLink = false;
      let popStateBound = false;
      // 当前打开的对局详情（用于保存后原地更新，而不是关闭弹窗重建页面）。
      let openMatchContext = null;
      let renderMatchBody = null;
      let dialogOpenedMatchUrl = false;

      // Pan & Zoom state
      let isPanning = false;
      let startX, startY, scrollLeft, scrollTop;
      const viewport = document.getElementById("viewport");
      const canvas = document.getElementById("canvas");
      const svg = document.getElementById("svgConnectors");

      // Use the same verified local flag on both view modes and all profile surfaces.
      function getFlagSvg(value, match, options) { return window.GoViewerFlags.html(value, match, options); }
      function eventRank(player, match, options) {
        return M.matchRankHtml(match, player, 'events', options);
      }
      function eventPlayerName(player, fallback, match, options) {
        return esc(M.participantDisplayName(player) || fallback) + eventRank(player, match, options);
      }
      function stoneBox(m,p,tag='span') {
        const color=!(m.isSeries || m.series_score) && p.id && (m.black_player_id===p.id?'black':m.white_player_id===p.id?'white':'');
        return color ? `<${tag} class="player-stone${tag==='td'?' wiki-stone-cell':''}" title="执${color==='black'?'黑':'白'}" aria-label="执${color==='black'?'黑':'白'}"><i class="stone-icon stone-${color}"></i></${tag}>` : '';
      }
      let rosterScope = 'main';
      let rosterTabs;
      let rosterModal;
      function renderRoster() {
        const data=allData[currentEditionId];
        if(!data) return;
        const mainPlayers=M.mainStagePlayers(data);
        const allPlayers=M.editionPlayers(data).filter(p=>!M.isGroupedPlayerLabel(p));
        const query=document.getElementById('rosterSearch').value;
        const mainTab=document.getElementById('rosterTabMain');
        const allTab=document.getElementById('rosterTabAll');
        if(mainTab){
          mainTab.textContent=`本赛（${mainPlayers.length}）`;
          mainTab.classList.toggle('is-active', rosterScope==='main');
        }
        if(allTab){
          allTab.textContent=`全部（含预选）（${allPlayers.length}）`;
          allTab.classList.toggle('is-active', rosterScope==='all');
        }
        const selectedTab = rosterScope === 'main' ? mainTab : allTab;
        rosterTabs?.set(selectedTab);
        if (selectedTab) document.getElementById('rosterScopePanel').setAttribute('aria-labelledby', selectedTab.id);
        document.getElementById('rosterTitle').textContent=`${data.tournament.short_name} ${M.editionLabel(data.edition)} · 参赛名单`;
        if(rosterScope==='all'){
          document.getElementById('rosterSummary').textContent=`全部（含预选）共 ${allPlayers.length} 人${mainPlayers.length?` · 其中本赛 ${mainPlayers.length} 人`:''}`;
        }else if(M.isTeamCompetition(data)){
          const teams=data.team_competition?.teams||[];
          document.getElementById('rosterSummary').textContent=`本赛 ${mainPlayers.length} 人${teams.length?`（${teams.length} 队）`:''}${allPlayers.length>mainPlayers.length?` · 含预选共 ${allPlayers.length} 人`:''}`;
        }else{
          const size=data.edition?.bracket_size;
          document.getElementById('rosterSummary').textContent=`本赛 ${mainPlayers.length} 人${size?` · 本赛规模 ${size} 人${mainPlayers.length===size?' · 名单齐全':''}`:''}${allPlayers.length>mainPlayers.length?` · 含预选共 ${allPlayers.length} 人`:''}`;
        }
        const teamByPlayer=new Map();
        for(const t of data.team_competition?.teams||[]){
          for(const p of t.players||[]) if(p?.id && !teamByPlayer.has(p.id)) teamByPlayer.set(p.id, M.regionDisplayText(t.name_zh));
        }
        const activePlayers=rosterScope==='all'?allPlayers:mainPlayers;
        const shown=activePlayers.filter(p=>M.matchesPlayerQuery(p,query,playerAliases));
        const firstGame = new Map();
        const eventGames = M.eventMatchIndex((data.rounds || []).flatMap(round => round.matches || []));
        for (const round of data.rounds || []) {
          for (const match of round.matches || []) {
            for (const player of M.participants(match)) {
              if (player?.id && !firstGame.has(player.id)) firstGame.set(player.id, match);
            }
          }
        }
        document.getElementById('rosterPlayers').innerHTML=shown.map(p=>{
          const sub=teamByPlayer.get(p.id) || (p.name_native && p.name_native!==p.name_zh ? p.name_native : '');
          const game = firstGame.get(p.id);
          return `<button type="button" class="roster-player" data-roster-player="${esc(p.id)}">${getFlagSvg(p, game || {})}<span>${esc(p.name_zh)}${M.eventRankHtml(eventGames, p, 'events')}${sub?`<small>${esc(sub)}</small>`:''}</span></button>`;
        }).join('') || '<p>没有找到匹配的参赛棋手。</p>';
        document.querySelectorAll('[data-roster-player]').forEach(el=>el.onclick=()=>{document.getElementById('rosterDialog').close();window.showPlayer(el.dataset.rosterPlayer);});
      }

      function formatWikiDate(dateStr) {
        return esc(M.dateLabel(dateStr));
      }

      // 2. Initialize
      function hasLg29FinalLock(data) {
        const exclusions = data && Array.isArray(data.review_exclusions) ? data.review_exclusions : null;
        if (exclusions && exclusions.some(item => item && (item.id === 'lg_29_final_user_preserved' || item.edition_id === 'lg_29'))) {
          return true;
        }
        return ((data && data.edition && data.edition.id) || currentEditionId) === 'lg_29';
      }
      function refreshPlayerDirectory() {
        const directory = window.PLAYERS_DATA || [];
        playerList.splice(0, playerList.length, ...M.collectPlayers(allData, directory));
      }
      function ensureIndexItem(data) {
        const id = data && data.edition && data.edition.id;
        if (!id || indexList.some(item => item.id === id)) return;
        const item = boot && boot.indexItemFromEdition
          ? boot.indexItemFromEdition(data) : {id, tournament_id: data.tournament && data.tournament.id};
        if (boot && boot.mergeIndex) boot.mergeIndex([item]);
        else indexList.push(item);
      }
      async function ensureEditionData(edId) {
        if (allData[edId]) return true;
        if (!lazyMode || !dataClient) return false;
        const data = await dataClient.ensureEdition(edId);
        if (!data) return false;
        allData[edId] = data;
        ensureIndexItem(data);
        refreshPlayerDirectory();
        return true;
      }
      async function init() {
        if (!Array.isArray(window.TOURNAMENTS_INDEX)) {
          window.TOURNAMENTS_INDEX = indexList;
        }
        if (boot && boot.ready) {
          try {
            if (!await boot.editionReady) await boot.ready;
          } catch (error) {
            const notice = document.getElementById('viewerNotice');
            const summary = document.getElementById('dataSummary');
            if (notice) notice.textContent = publicMode ? '公开资料服务暂时不可用，请稍后重试。' : '读取数据失败，请确认查看器服务仍在运行后刷新。';
            return;
          }
        }
        playerAliases = {
          ids: window.PLAYER_ID_ALIASES || playerAliases.ids || {},
          names: window.PLAYER_NAME_ALIASES || playerAliases.names || {},
        };
        refreshPlayerDirectory();
        const requestedEdition = (initialRoute ? initialRoute.ed : urlParams.get('ed')) || '';
        let targetId = requestedEdition;
        if (!targetId) clearEditionView();
        if (lazyMode && dataClient && targetId) {
          try {
            if (!await ensureEditionData(targetId)) throw new Error('edition not found');
            const canonicalId = allData[targetId]?.edition?.id;
            if (canonicalId && canonicalId !== targetId) {
              const canonicalUrl = new URL(window.location.href);
              canonicalUrl.searchParams.set('ed', canonicalId);
              window.location.replace(canonicalUrl.href);
              return;
            }
          } catch (_) {
            clearEditionView();
            targetId = '';
            deepLinkNotice('无法读取指定届次，请从赛事目录选择，或稍后重试。');
          }
        }
        const bootStats = lazyMode && boot ? boot.stats : null;
        const isEmptyLibrary = bootStats
          ? Number(bootStats.editions || 0) === 0
          : (!targetId && indexList.length === 0);

        catalog = window.GoViewerCatalog.create({
          dataClient,
          boot,
          getCurrentEditionId: () => currentEditionId,
          getFlagSvg,
          onSelectEdition: async (edId, selOpts = {}) => {
            const ok = await loadEdition(edId, {push: true, clearMatch: true, fromCatalog: selOpts.fromCatalog});
            if (ok && selOpts.closeMobile) setMobileCatalog(false);
            return ok;
          },
          onTournamentEditions: (tid, items) => {
            currentTournamentId = tid || '';
            currentTournamentEditions = items || [];
            updateNavigation();
          },
        });

        if (isEmptyLibrary) {
          // 全新空库是合法状态：给出可执行的下一步，而不是误报“数据文件缺失”。
          document.getElementById('sidebarCount').textContent = '0 项赛事';
          document.getElementById('bannerTitle').textContent = '暂无赛事资料';
          document.getElementById('viewerNotice').textContent = publicMode ? '暂无赛事资料。' : '当前数据工作区为空，请先导入数据。';
          document.getElementById('boardRoundSummary').textContent = '';
          await catalog.initView({mode: 'home'});
          setupEventListeners();
          bindRouterPopState();
          if (routeView === 'table') window.GoViewerTable?.show({fromRoute: true, route: initialRoute, search: location.search});
          for (const id of ['btnEditionRoster', 'btnExportBracket', 'btnPrevEd', 'btnNextEd']) {
            const control = document.getElementById(id);
            if (control) control.disabled = true;
          }
          return;
        }

        currentEditionId = targetId;
        // A selected edition sets up its controls when rendered.
        if (!currentEditionId) syncViewModeButtons(null);
        // 旧偏好迁移：首次加载时把旧“维基/现代”同时写入新的呈现与主题键。
        try {
          if (!localStorage.getItem(PRESENTATION_KEY)) localStorage.setItem(PRESENTATION_KEY, lastStandardViewMode);
          if (!localStorage.getItem(THEME_KEY)) localStorage.setItem(THEME_KEY, themePreference);
        } catch (_) {}

        const initialTournamentId = (allData[currentEditionId] && allData[currentEditionId].tournament && allData[currentEditionId].tournament.id)
          || '';
        const catalogReady = catalog.initView({
          mode: initialTournamentId ? 'tournament' : 'home',
          tournamentId: initialTournamentId,
          editionId: currentEditionId,
        });
        // A failed first renderer can be retried. Apply the route only after
        // the selected edition actually rendered, never to a later selection.
        const openInitialRoute = () => {
          applyingDeepLink = true;
          try {
            if (routeView === 'table' && !window.GoViewerTable?.isActive?.()) {
              window.GoViewerTable?.show?.({fromRoute: true, route: initialRoute, search: location.search});
            }
            applyDeepLink();
          } finally {
            applyingDeepLink = false;
          }
        };
        if (currentEditionId) {
          await loadEdition(currentEditionId, {push: false, skipCatalogSwitch: true, onReady: openInitialRoute});
        } else {
          await catalogReady;
          openInitialRoute();
        }
        setupEventListeners();
        if (!currentEditionId && routeView !== 'table') {
          window.GoViewerSidebar?.setCollapsed?.(false, {persist: false});
        }
        setupPanZoom();
        setupSegmentedControls();
        bindRouterPopState();
        await catalogReady;
      }

      // 深链接：tournaments.html?ed=<届次>&match=<对局>，查看棋谱附加 tab=sgf。
      // 只有确认该记录属于当前届次才继续；先在签表中定位，无法定位时回退到原始
      // 单局详情，再不行退到对局表格。绝不默认打开整个系列的第一局。
      function deepLinkNotice(message) {
        const notice = document.getElementById('viewerNotice');
        if (notice) notice.textContent = message;
      }
      function applyDeepLink() {
        const playerId = urlParams.get('player');
        if (playerId && window.showPlayer(playerId)) return;
        const matchId = urlParams.get('match');
        if (!matchId) return;
        const wantSgf = urlParams.get('tab') === 'sgf';
        const data = allData[currentEditionId];
        const round = data && (data.rounds || []).find(
          item => (item.matches || []).some(match => match.id === matchId));
        const match = round && round.matches.find(item => item.id === matchId);
        if (!match) {
          window.GoViewerTable?.focusMatch?.(matchId, undefined, {
            silentRoute: true,
            onSettled: () => deepLinkNotice('该对局不属于当前届次，已在对局表格中定位。'),
          });
          // 表格显示后重新写入提示，避免被届次说明覆盖。
          deepLinkNotice('该对局不属于当前届次，已在对局表格中定位。');
          return;
        }
        if (M.isFoxArchiveSummary(data, match)) {
          focusMatchInBracket(matchId);
          showMatchDetails(mForDetails(matchId, data), {fromRoute: true});
          return;
        }
        if (routeView === 'table') {
          showMatchDetails(M.singleGamePresentation(match), {singleGame: true, fromRoute: true, tab: wantSgf ? 'sgf' : ''});
          return;
        }
        const placed = focusMatchInBracket(matchId);
        if (!placed && !wantSgf) {
          showMatchDetails(M.singleGamePresentation(match), {singleGame: true});
          deepLinkNotice('该对局未在签表中展示，已打开单局详情。');
          return;
        }
        if (wantSgf) {
          showMatchDetails(M.singleGamePresentation(match), {singleGame: true});
          if (M.hasSgf(match)) window.GoViewerSgf?.selectTab?.('sgf');
          else deepLinkNotice('该对局暂无棋谱，已打开对局资料。');
        }
      }

      // Edition Navigation (always along the current tournament's editions)
      function orderedTournamentEditionsAsc() {
        return window.GoViewerCatalog.sortSingleTournamentEditions(currentTournamentEditions || [], 'asc');
      }
      function updateNavigation() {
        const list = orderedTournamentEditionsAsc();
        const i = list.findIndex(e => e.id === currentEditionId);
        document.getElementById('btnPrevEd').disabled = i <= 0;
        document.getElementById('btnNextEd').disabled = i < 0 || i >= list.length - 1;
      }
      function syncUrl(options) {
        if (restoringRoute) return;
        const opts = options || {};
        const state = {
          ed: currentEditionId,
          mode: currentEditionId ? currentViewMode : null,
          orient: currentEditionId && (currentViewMode === 'draw' ? 'horizontal' : currentOrientation),
          scope: currentEditionId ? currentScope : null,
          view: routeView === 'table' || currentEditionId ? routeView : null,
          tableScope: routeView === 'table' ? window.GoViewerTable?.queryScope() : null,
        };
        if (opts.match !== undefined) state.match = opts.match;
        if (opts.tab !== undefined) state.tab = opts.tab;
        if (opts.player !== undefined) state.player = opts.player;
        if (routeView === 'table' && window.GoViewerTable?.isActive()) state.table = window.GoViewerTable.routeFilters();
        else if (routeView !== 'table') state.table = null;
        if (router) {
          router.sync(state, {push: Boolean(opts.push && !window.__goViewerRefreshing)});
          return;
        }
        const url = new URL(window.location.href);
        url.searchParams.set('ed', currentEditionId);
        url.searchParams.set('mode', currentViewMode);
        if (currentScope !== 'main') url.searchParams.set('scope', currentScope);
        else url.searchParams.delete('scope');
        if (routeView === 'table') url.searchParams.set('view', 'table');
        else url.searchParams.delete('view');
        try { history[opts.push ? 'pushState' : 'replaceState'](null, '', url); } catch (_) {}
      }

      function clearEditionView() {
        clearHighlight();
        currentEditionId = '';
        currentTournamentId = '';
        currentTournamentEditions = [];
        currentScope = 'main';
        activePrelimGroupKey = '';
        activePrelimSummaryKey = '';
        activePrelimListGroupKey = '';
        prelimViewMode = 'tree';
        retryEdition = null;
        const notice = document.getElementById('viewerNotice');
        delete notice.dataset.editionLoad;
        notice.replaceChildren();
        document.getElementById('boardRoundSummary').textContent = '';
        document.body.dataset.editionState = 'directory';
        catalog?.renderPromptRecent?.();
        const opening = document.getElementById('spoilerOpening');
        if (opening) {
          opening.hidden = true;
          opening.replaceChildren();
        }
        document.getElementById('bannerTitle').textContent = '赛事资料';
        const buttons = ['btnEditionRoster', 'btnExportBracket', 'btnPrevEd', 'btnNextEd'];
        for (const id of buttons) document.getElementById(id).disabled = true;
        // Preserve the SVG node held by the pan/zoom renderer, but discard hidden stale controls.
        Array.from(canvas.children).forEach(node => { if (node !== svg) node.remove(); });
        svg.replaceChildren();
      }

      function closeWorkspaceMenus(trigger) {
        const focus = document.activeElement;
        if (focus?.closest('.board-strip, .workspace-edition-tools, #editionBanner, #viewport, #tableView')) trigger?.focus();
        document.getElementById('workspaceMoreToggle').setAttribute('aria-expanded', 'false');
        document.getElementById('displaySettingsMenu').open = false;
        const prelimPicker = document.getElementById('prelimPickerMenu');
        if (prelimPicker) prelimPicker.open = false;
        document.body.classList.remove('mobile-edition-info-open');
        document.getElementById('toggleEditionInfo').setAttribute('aria-expanded', 'false');
      }
      async function returnToDirectory({fromRoute = false} = {}) {
        if (!fromRoute && await window.GoViewerEditor?.leave?.() === false) return;
        if (!fromRoute) {
          ++routeSequence;
          ++editionRequestToken;
          restoringRoute = false;
          window.GoViewerTable?.rememberPosition();
        }
        const token = editionRequestToken;
        const home = document.getElementById('crumbHome');
        const localMenu = document.getElementById('workspaceLocalMenu');
        if (localMenu) localMenu.open = false;
        closeWorkspaceMenus(home);
        if (window.GoViewerTable?.isActive()) window.GoViewerTable.hide({silentRoute: true, reset: true});
        dialogOpenedMatchUrl = false;
        document.getElementById('matchDialog').close();
        document.getElementById('rosterDialog').close();
        document.getElementById('exportDialog')?.close();
        closePlayerDrawer({restoreFocus: false, silentRoute: true});
        setMobileCatalog(false);
        clearEditionView();
        if (!mobileMedia.matches && window.GoViewerSidebar?.isCollapsed?.()) {
          window.GoViewerSidebar.setCollapsed(false);
        }
        const opened = catalog?.openHome?.();
        if (!fromRoute) syncUrl({push: true, match: null, tab: null, player: null});
        await opened;
        if (token !== editionRequestToken || fromRoute) return;
        document.getElementById('editionList').scrollTop = 0;
        document.getElementById(mobileMedia.matches ? 'openEditionCatalog' : 'sidebarTitle').focus();
      }

      function toggleGroupStage(editionId, collapsed) {
        if (collapsed) collapsedGroupEditions.add(editionId);
        else collapsedGroupEditions.delete(editionId);
        requestDraw();
      }

      // Load a Specific Tournament Edition
      function editionScripts(data) {
        if (!publicMode) return [];
        const scripts = [];
        const id = data.edition?.id;
        const raw = data.rounds || [];
        const multi = M.isAsianGamesMultiEvent(data) || M.isBeijingMindSportsGames(data)
          || M.isChineseMultiSportEdition(data);
        if (!window.GoViewerTeam && (multi || data.team_competition || M.isRelayCompetition(data)
            || M.isTeamCompetition(data, indexList.find(row => row.id === id)) || M.groupLadderRule(data)
            || M.isHistoricalStreakQualifier(data) || raw.some(r => r.round_name === '本赛｜胜拔进程'))) {
          scripts.push('viewer-team.js');
        }
        if (!window.GoViewerLeague || !window.GoViewerGroupDouble) {
          const main = M.roundsForView(data).mainRounds;
          if (!window.GoViewerLeague && (multi || id === 'kr_future_01' || data.league_rankings?.length
              || raw.some(M.leagueRules.isLeagueRound) || main.some(M.leagueRules.isLeagueRound))) {
            scripts.push('viewer-league.js');
          }
          // The China qualifier in this edition has its own derived group tree.
          if (!window.GoViewerGroupDouble && ((id === 'lg_29' && raw.some(M.isPrelimRound))
              || M.extractGroupDoubleElimination(main, data))) {
            scripts.push('viewer-group-double.js');
          }
        }
        return scripts;
      }

      function loadEdition(edId, options) {
        const opts = options || {};
        if (!opts.fromRoute && restoringRoute) {
          ++routeSequence;
          restoringRoute = false;
        }
        const token = ++editionRequestToken;
        if (opts.push) window.GoViewerTable?.rememberPosition();
        retryEdition = null;
        const notice = document.getElementById('viewerNotice');
        delete notice.dataset.editionLoad;
        notice.replaceChildren();
        const failed = message => {
          notice.dataset.editionLoad = 'error';
          retryEdition = () => loadEdition(edId, opts);
          const retry = document.createElement('button');
          retry.className = 'btn btn-sm';
          retry.type = 'button';
          retry.textContent = '重试';
          retry.onclick = () => retryEdition?.();
          notice.replaceChildren(message, ' ', retry);
          return false;
        };
        const present = data => {
          const scripts = editionScripts(data);
          const render = () => {
            if (token !== editionRequestToken) return false;
            delete notice.dataset.editionLoad;
            notice.replaceChildren();
            renderEdition(edId, opts);
            opts.onReady?.();
            return true;
          };
          if (!scripts.length) return Promise.resolve(render());
          notice.dataset.editionLoad = 'loading';
          return window.GoViewerUI.loadScripts(scripts).then(render, () =>
            token === editionRequestToken && failed('赛制组件加载失败。'));
        };
        if (!allData[edId]) {
          if (!lazyMode || !dataClient) return Promise.resolve(failed('未找到该届次资料。'));
          notice.dataset.editionLoad = 'loading';
          deepLinkNotice('正在读取届次资料…');
          return dataClient.ensureEdition(edId).then(data => {
            if (token !== editionRequestToken) return false;   // 旧响应不得覆盖新选择
            if (!data) return failed('未找到该届次资料。');
            allData[edId] = data;
            ensureIndexItem(data);
            refreshPlayerDirectory();
            return present(data);
          }).catch(() => {
            if (token !== editionRequestToken) return false;
            return failed('读取届次资料失败。');
          });
        }
        ensureIndexItem(allData[edId]);
        return present(allData[edId]);
      }
      // Limit reuse to one synchronous render. Edits may mutate the same edition
      // object in place, so nothing should survive the next redraw.
      let activeRender = null;
      function withBracketRender(data, render) {
        if (!data || activeRender?.data === data) return render();
        const previous = activeRender;
        activeRender = {data};
        try { return render(); }
        finally { activeRender = previous; }
      }
      function renderEdition(edId, options) {
        const opts = options || {};
        if (!allData[edId]) return;
        if (edId !== currentEditionId) {
          activePrelimGroupKey = '';
          activePrelimSummaryKey = '';
          activePrelimListGroupKey = '';
          prelimViewMode = 'tree';
        }
        currentEditionId = edId;
        document.body.dataset.editionState = 'selected';
        for (const id of ['btnEditionRoster', 'btnExportBracket']) document.getElementById(id).disabled = false;
        clearHighlight();
        // 预选赛视图只在含预选轮次的届次生效；其余届次自动回到正赛
        if (currentScope === 'prelim' && !M.prelimGroups(allData[edId]).length) currentScope = 'main';
        if (currentScope === 'side_event' && !(M.sourceRoundsForView(allData[edId]).sideEventRounds || []).length) currentScope = 'main';
        if (currentScope === 'unclassified' && !effectiveUnclassifiedRounds(allData[edId]).length) currentScope = 'main';
        const data = allData[edId];
        if (currentScope === 'main' && onlyPrelimScope(data)) currentScope = 'prelim';
        const meta = indexList.find(x => x.id === edId)
          || (boot && boot.indexItemFromEdition ? boot.indexItemFromEdition(data) : {id: edId, tournament_id: data.tournament?.id});

        withBracketRender(data, () => {
          syncViewModeButtons(data);
          renderBanner(meta, data);
          renderCurrentBracket(data);
        });
        frameCurrentView();
        if (!opts.skipCatalogSwitch) {
          catalog?.syncActiveEdition?.(meta, {
            openTournament: opts.openTournament === true,
            skipRecent: opts.skipRecent === true,
          });
        } else if (!opts.skipRecent) {
          catalog?.recordRecent?.(meta, data);
        }
        updateNavigation();
        if (M.isAsianGamesMultiEvent(data) || M.isNationalGames(data)) mobileDefaultPending = false;
        const useMobileDefault = mobileDefaultPending && !opts.fromRoute &&
          window.GoViewerUI.mobile.matches && window.GoViewerTable;
        if (useMobileDefault) {
          mobileDefaultPending = false;
          routeView = 'table';
          window.GoViewerTable.show({editionId: edId, silentRoute: true});
        }
        if (!opts.fromRoute && !opts.skipUrlSync) syncUrl({
          push: Boolean(opts.push),
          match: opts.clearMatch ? null : undefined,
          tab: opts.clearMatch ? null : undefined,
        });
        requestDraw();
        window.dispatchEvent(new CustomEvent('go:edition-changed', {detail: {id: edId, keepTable: opts.keepTable || opts.fromRoute || useMobileDefault}}));
      }

      function syncViewModeButtons(data) {
        const meta = indexList.find(x => x.id === (data?.edition?.id || currentEditionId)) || {};
        const eligibility = data ? mainBracketState(data) : null;
        const isMainListOnly = Boolean(data && currentScope === 'main' && eligibility?.mode === 'list' && !activeMultiSportBracket && !activeMultiSportTeam);
        const isRedrawSchedule = Boolean(currentScope === 'main' && eligibility?.redraw);
        const isDrawOnly = Boolean(!isRedrawSchedule && data && currentScope === 'main' && eligibility?.mode === 'draw' && !eligibility?.plan);
        const isSideEventScope = currentScope === 'side_event';
        const isUnclassifiedScope = currentScope === 'unclassified';
        const canDraw = Boolean(data && currentScope === 'main' && canDrawStages(data));
        const btnDraw = document.getElementById('btnViewDraw');
        const btnModern = document.getElementById("btnViewModern");
        const btnWiki = document.getElementById("btnViewWiki");
        const presentationGroup = btnWiki?.closest('.view-toggle-group');
        if (btnDraw) btnDraw.hidden = !canDraw || isMainListOnly || isSideEventScope;
        if (isDrawOnly) {
          currentViewMode = 'draw';
        } else if (!canDraw && currentViewMode === 'draw') {
          currentViewMode = lastStandardViewMode;
        }
        if (btnModern && btnWiki) {
          btnModern.hidden = isDrawOnly;
          btnWiki.hidden = isDrawOnly;
          for (const button of [btnModern, btnWiki]) {
            const selected = button.dataset.mode === currentViewMode;
            button.classList.toggle('active', selected);
            button.setAttribute('aria-pressed', String(selected));
          }
        }
        if (btnDraw) {
          btnDraw.classList.toggle('active', currentViewMode === 'draw');
          btnDraw.setAttribute('aria-pressed', String(currentViewMode === 'draw'));
        }
        const isTeam = Boolean(activeMultiSportTeam || (data && M.isTeamCompetition(data, meta)));
        const isNongshim = Boolean(data && window.GoViewerTeam?.hasNongshimTies?.(data));
        let isPureLeague = false;
        if (data && !isTeam && window.GoViewerLeague) {
          const leagues = mainLeagues(data);
          isPureLeague = leagues.groups.length > 0 && leagues.rest.length === 0;
        }
        const prelimChart = currentScope === 'prelim' && canvas.dataset.prelimTree === 'true' && !canvas.dataset.prelimSummary;
        if (presentationGroup) {
          presentationGroup.hidden = Boolean(activeMultiSportTeam) || isMainListOnly || isSideEventScope || isUnclassifiedScope ||
            (currentScope === 'main' && isPureLeague) || (currentScope === 'prelim' && !prelimChart);
        }
        const isOverviewChart = (isTeam && !isNongshim) || isPureLeague;
        const btnViewChart = document.getElementById('btnViewChart');
        if (btnViewChart) btnViewChart.textContent = isOverviewChart ? '赛事概览' : '对阵图';
        const btnDisplaySettings = document.getElementById('btnDisplaySettings');
        if (btnDisplaySettings) btnDisplaySettings.textContent = isOverviewChart ? '显示设置' : '对阵图设置';
        const btnExport = document.getElementById('btnExportBracket');
        if (btnExport) {
          btnExport.hidden = isMainListOnly || isSideEventScope || isUnclassifiedScope;
        }
        const mainEl = document.getElementById("mainView");
        if (mainEl) {
          mainEl.dataset.viewMode = currentViewMode;
          mainEl.dataset.bracketOrientation = currentOrientation;
        }
        document.body.dataset.viewMode = currentViewMode;
        document.body.dataset.bracketOrientation = currentOrientation;

        const orientGroup = document.getElementById('orientationToggleGroup');
        const champBtn = document.getElementById('btnChampionPath');
        const btnHoriz = document.getElementById('btnOrientHorizontal');
        const btnVert = document.getElementById('btnOrientVertical');
        if (btnHoriz && btnVert) {
          btnHoriz.classList.toggle('active', currentOrientation === 'horizontal');
          btnVert.classList.toggle('active', currentOrientation === 'vertical');
          btnHoriz.setAttribute('aria-pressed', String(currentOrientation === 'horizontal'));
          btnVert.setAttribute('aria-pressed', String(currentOrientation === 'vertical'));
        }
        if (orientGroup || champBtn) {
          const hasTrackingBracket = Boolean(data) && (prelimChart || (currentScope === 'main' && !isTeam && !isPureLeague));
          const hideTreeTools = isRedrawSchedule || !hasTrackingBracket || currentViewMode === 'draw' || isMainListOnly || isSideEventScope || isDrawOnly;
          if (orientGroup) orientGroup.hidden = hideTreeTools;
          if (champBtn) champBtn.hidden = hideTreeTools || prelimChart;
        }
      }

      function applyChampionPath(enabled, {persist = true} = {}) {
        championPathEnabled = Boolean(enabled);
        document.body.dataset.championPath = championPathEnabled ? 'on' : 'off';
        const btn = document.getElementById('btnChampionPath');
        if (btn) {
          btn.checked = championPathEnabled;
        }
        if (persist) {
          try { localStorage.setItem(CHAMPION_PATH_KEY, championPathEnabled ? 'on' : 'off'); } catch (_) {}
        }
      }

      function applyViewMode(mode, options) {
        const data = allData[currentEditionId];
        withBracketRender(data, () => renderViewMode(data, mode, options || {}));
      }
      function renderViewMode(data, mode, opts) {
        const eligibility = data && currentScope === 'main' ? mainBracketState(data) : null;
        if (eligibility?.mode === 'draw' && !eligibility.plan && !eligibility.redraw) {
          mode = 'draw';
        } else if (mode === 'draw' && (!data || currentScope !== 'main' || !canDrawStages(data))) {
          mode = lastStandardViewMode;
        }
        currentViewMode = mode;
        if (mode === 'modern' || mode === 'wiki') {
          lastStandardViewMode = mode;
          if (opts.persist !== false) {
            try {
              localStorage.setItem(PRESENTATION_KEY, mode);
              localStorage.setItem(LEGACY_MODE_KEY, mode);
            } catch (_) {}
          }
        }
        document.getElementById('btnHighlightClear').disabled = true;
        const statusBar = document.getElementById('highlightStatusBar');
        if (statusBar) statusBar.hidden = true;
        const statusText = document.getElementById('highlightStatusText');
        if (statusText) statusText.textContent = '';
        syncViewModeButtons(data);
        if (!opts.fromRoute && !opts.skipUrlSync) syncUrl({push: opts.push !== false});

        if (data) {
          renderCurrentBracket(data);
          frameCurrentView();
          requestDraw();
        }
      }

      function applyOrientation(orient, options) {
        const opts = options || {};
        currentOrientation = orient === 'vertical' ? 'vertical' : 'horizontal';
        if (opts.persist !== false) {
          try {
            localStorage.setItem(ORIENTATION_KEY, currentOrientation);
          } catch (_) {}
        }
        const data = allData[currentEditionId];
        withBracketRender(data, () => {
          syncViewModeButtons(data);
          if (!opts.fromRoute && !opts.skipUrlSync) syncUrl({push: opts.push !== false});
          if (data && currentViewMode !== 'draw') {
            renderCurrentBracket(data);
            if (!opts.skipFrame) frameCurrentView();
            requestDraw();
          }
        });
      }
      function bindRouterPopState() {
        if (popStateBound) return;
        popStateBound = true;
        window.addEventListener('go:content-view-changed', event => {
          const nextView = event.detail?.view === 'table' ? 'table' : 'chart';
          const changed = nextView !== routeView;
          if (!event.detail?.silentRoute) mobileDefaultPending = false;
          if (changed) {
            closeWorkspaceMenus(document.getElementById(nextView === 'table' ? 'btnViewTable' : 'btnViewChart'));
          }
          routeView = nextView;
          if (!restoringRoute && !applyingDeepLink && !event.detail?.fromRoute && !event.detail?.silentRoute && (changed || event.detail?.push)) {
            syncUrl({push: true});
          }
        });
        window.addEventListener('go:table-filters-changed', () => {
          if (routeView === 'table' && !applyingDeepLink) syncUrl();
        });
        document.getElementById('matchDialog').addEventListener('go:match-tab', event => {
          if (!applyingDeepLink && router?.read().match && event.target.open) syncUrl({tab: event.detail});
        });
        if (!router) return;
        router.onPopState(async route => {
          const sequence = ++routeSequence;
          ++editionRequestToken;
          const search = location.search;
          restoringRoute = true;
          try {
            const nextMode = route.mode && ['modern', 'wiki', 'draw'].includes(route.mode) ? route.mode : storedPresentation;
            const nextOrient = route.orient && ['horizontal', 'vertical'].includes(route.orient) ? route.orient : storedOrientation;
            currentOrientation = nextOrient;
            currentScope = route.scope || 'main';
            const targetEd = route.ed;
            if (!targetEd) await returnToDirectory({fromRoute: true});
            if (targetEd && targetEd !== currentEditionId) {
              currentViewMode = nextMode;
              const loaded = await loadEdition(targetEd, {push: false, fromRoute: true});
              if (!loaded || sequence !== routeSequence) return;
            } else {
              if (nextMode !== currentViewMode) applyViewMode(nextMode, {persist: false, push: false, fromRoute: true});
              else if (allData[currentEditionId]) renderEdition(currentEditionId, {push: false, fromRoute: true});
            }
            if (sequence !== routeSequence || location.search !== search) return;
            const nextView = route.view === 'table' ? 'table' : 'chart';
            routeView = nextView;
            if (nextView === 'table') {
              window.GoViewerTable?.show?.({fromRoute: true, route, search});
            } else if (window.GoViewerTable?.isActive?.()) {
              window.GoViewerTable.hide({fromRoute: true});
            }
            const dialog = document.getElementById('matchDialog');
            if (route.match) {
              const data = allData[currentEditionId];
              const round = data && (data.rounds || []).find(r => (r.matches || []).some(m => m.id === route.match));
              const match = round && round.matches.find(m => m.id === route.match);
              if (M.isFoxArchiveSummary(data, match)) {
                showMatchDetails(mForDetails(route.match, data), {fromRoute: true});
              } else if (match) showMatchDetails(M.singleGamePresentation(match), {singleGame: true, fromRoute: true, tab: route.tab});
              else if (dialog.open) { dialogOpenedMatchUrl = false; dialog.close(); }
            } else if (dialog && dialog.open) {
              dialogOpenedMatchUrl = false;
              dialog.close();
            }
            if (route.player) {
              window.showPlayer(route.player);
            } else {
              closePlayerDrawer({restoreFocus: false});
            }
          } finally {
            if (sequence === routeSequence) restoringRoute = false;
          }
        });
      }

      function frameCurrentView() {
        const data = allData[currentEditionId];
        const isStaticBoard = M.isTeamCompetition(data) || canvas.querySelector('.team-results, .league-results, .prelim-overview, .prelim-summary-grid')
          || canvas.dataset.mainList === 'true' || canvas.dataset.archiveGraph === 'true'
          || Boolean(canvas.querySelector('.prelim-view, .draw-board[data-archive-draw="true"]'));
        canvas.style.setProperty('--viewer-canvas-zoom', '1');
        if (canvas.dataset.prelimOverview) {
          zoomLevel = Math.min(1, Math.max(PRELIM_MIN_ZOOM, (viewport.clientWidth - 4) / canvas.offsetWidth));
        } else if (isStaticBoard) {
          zoomLevel = 1;
        } else if (canvas.dataset.groupDouble === 'true') {
          const naturalWidth = Math.max(1, canvas.scrollWidth);
          const fit = (viewport.clientWidth - 48) / naturalWidth;
          zoomLevel = Math.max(0.75, Math.min(1.05, fit));
        } else if (currentViewMode === 'draw') {
          const fit = (viewport.clientWidth - 40) / Math.max(1, canvas.scrollWidth);
          zoomLevel = fit < 1 ? Math.max(0.65, fit) : 1;
        } else if (currentViewMode === 'modern' && currentOrientation === 'horizontal') {
          zoomLevel = Math.max(0.85, Math.min(1, (viewport.clientWidth - 40) / canvas.offsetWidth));
        } else if (currentViewMode === 'wiki' && currentOrientation === 'horizontal') {
          const roundCols = canvas.querySelectorAll('.round-col').length;
          const fitW = (viewport.clientWidth - 48) / Math.max(1, canvas.scrollWidth);
          const fitH = (viewport.clientHeight - 48) / Math.max(1, canvas.scrollHeight);
          if (roundCols >= 4) {
            zoomLevel = Math.max(0.85, Math.min(1.25, fitW, Math.max(1, fitH)));
          } else if (roundCols >= 1 && viewport.clientWidth >= 1400) {
            zoomLevel = Math.max(1, Math.min(1.25, fitW, fitH));
          } else {
            zoomLevel = 1;
          }
        } else {
          zoomLevel = 1;
        }
        canvas.style.setProperty('--viewer-canvas-zoom', String(zoomLevel));
        document.getElementById('btnResetZoom').textContent = Math.round(zoomLevel * 100) + '%';
        viewport.scrollLeft = currentViewMode === 'draw'
          ? Math.max(0, (canvas.scrollWidth * zoomLevel - viewport.clientWidth) / 2)
          : 0;
        viewport.scrollTop = currentViewMode === 'modern' && currentOrientation === 'horizontal' && !isStaticBoard && !canvas.dataset.groupDouble
          ? Math.max(0, (canvas.scrollHeight * zoomLevel - viewport.clientHeight) / 2) : 0;
      }

      function renderGroupDoubleWithKnockout(data, groupDouble, bridgeLabel = null) {
        const columns = [...canvas.querySelectorAll('.round-col')];
        let bridge = null;
        let knockout = null;
        if (columns.length) {
          knockout = document.createElement('section');
          knockout.className = 'stage-knockout';
          knockout.setAttribute('aria-label', '单败淘汰赛');
          knockout.append(...columns);
          canvas.appendChild(knockout);
          const firstKoName = M.roundDisplayName(groupDouble.knockoutRounds[0]) || '淘汰赛';
          bridge = document.createElement('div');
          bridge.className = 'stage-bridge';
          bridge.innerHTML = `<span class="stage-bridge-label">${esc(bridgeLabel || (firstKoName + " · " + groupDouble.groups.length + " 组前两名晋级"))}</span>`;
        }
        window.GoViewerGroupDouble?.render({
          stage: groupDouble,
          canvas,
          flag: getFlagSvg,
          showMatch: game => showMatchDetails(M.singleGamePresentation(game), {singleGame: true}),
          showPlayer: id => window.showPlayer(id),
          collapsed: collapsedGroupEditions.has(data.edition.id),
          onToggleCollapse: collapsed => toggleGroupStage(data.edition.id, collapsed),
        });
        if (bridge && knockout) canvas.insertBefore(bridge, knockout);
      }

      function prelimGroupTitle(group) {
        return group.title || group.label || group.region;
      }
      function prelimListGroups(data, ps) {
        const original = M.prelimGroups(data, {includeAdvancement:true});
        if (!ps.groups.some(g => g.byRoute)) return original;
        if (!ps.leagues.leagueRounds.length) return ps.groups;
        // 保留联赛分区。只有分出的全部路线恰好覆盖原组时才替换该组。
        return original.flatMap(g => {
          const key = g.key || [g.region,g.label || ''].join('::');
          const paths = ps.groups.filter(x => x.byRoute && x.key.slice(0, x.key.lastIndexOf('::')) === key);
          const ids = new Set(g.rounds.flatMap(r => r.matches.map(m => m.id)));
          return paths.length && paths.every(x => x.rounds.every(r => r.matches.every(m => ids.delete(m.id))))
            && !ids.size ? paths : [g];
        });
      }
      function buildPrelimTrees(data) {
        const leagues = window.GoViewerLeague
          ? window.GoViewerLeague.partition(data, M.visibleRounds(data).filter(M.isPrelimRound))
          : {groups: [], leagueRounds: []};
        const leagueIds = new Set(leagues.leagueRounds.map(r => r.id));
        const nonLeagueData = leagueIds.size ? {...data, rounds: (data.rounds || []).filter(r => !leagueIds.has(r.id))} : data;
        return {...M.prelimTreeGroups(nonLeagueData), leagues, nonLeagueData,
          selection: leagues.groups.some(g => g.selection)};
      }
      function resolvePrelimTreeState(data) {
        if (!data) return {groups: [], hasTrees: false, activeGroup: null, leagues: {groups: [], leagueRounds: []}, nonLeagueData: data};
        const treeState = renderFacts(data).prelim ??= buildPrelimTrees(data);
        const single = treeState.groups.find(g => g.key === activePrelimGroupKey && g.tree);
        const first = treeState.groups.find(g => g.tree);
        const overview = !single && (treeState.overviews.find(b => b.key === activePrelimGroupKey)
          || treeState.overviews.find(b => b.items[0].group === first));
        const activeGroup = single || overview?.items[0].group || first || null;
        if (activeGroup) activePrelimGroupKey = overview?.key || activeGroup.key;
        return {...treeState, activeGroup, overview};
      }

      function renderFacts(data) {
        return activeRender && activeRender.data === data ? activeRender : {};
      }
      function extractRoundsData(data) {
        return renderFacts(data).view ??= M.roundsForView(data);
      }
      function mainLeagues(data) {
        const rounds = extractRoundsData(data).mainRounds;
        return renderFacts(data).leagues ??= window.GoViewerLeague?.partition(data, rounds)
          ?? {groups: [], rest: rounds, leagueRounds: []};
      }
      function canDrawStages(data) {
        return renderFacts(data).canDraw ??= M.supportsStageDrawView(data, undefined, renderFacts(data).view);
      }
      function mainBracketState(data) {
        return renderFacts(data).eligibility ??= M.evaluateMainBracket(data, {
          layout: window.GoViewerLayout, league: window.GoViewerLeague,
          meta: indexList.find(x => x.id === (data?.edition?.id || currentEditionId)) || null,
          get view() { return extractRoundsData(data); },
        });
      }
      function effectiveMainView(data) {
        return M.foxArchiveDrawView(data) || (mainBracketState(data).useSourceRounds ? M.sourceRoundsForView(data) : extractRoundsData(data));
      }
      function effectiveUnclassifiedRounds(data) {
        return effectiveMainView(data).unclassifiedRounds || [];
      }

      function scopeRounds(data) {
        if (currentScope === 'prelim') {
          return M.visibleRounds(data).filter(M.isPrelimRound);
        }
        if (currentScope === 'side_event') return M.sourceRoundsForView(data).sideEventRounds || [];
        if (currentScope === 'unclassified') return effectiveUnclassifiedRounds(data);
        const archiveView = M.foxArchiveDrawView(data);
        if (archiveView) return archiveView.mainRounds;
        const teamPrelim = M.isTeamCompetition(data) ? window.GoViewerTeam.verifiedPrelimOnlyRounds(data) : [];
        if (teamPrelim.length) return teamPrelim;
        // Some source rounds split across scopes. Count the original games
        // once, even when the main draw shows a single summary for a series.
        const sideIds = new Set(M.sourceRoundsForView(data).sideEventRounds.flatMap(r =>
          r.matches.map(m => m.id)).filter(Boolean));
        const main = M.visibleRounds(data).filter(r => !M.isPrelimRound(r) && !M.isSideEventRound(r) && !M.isUnclassifiedRound(r));
        if (!sideIds.size) return main;
        return main.flatMap(r => {
          const matches = r.matches.filter(m => !sideIds.has(m.id));
          return matches.length === r.matches.length ? [r] : matches.length ? [{...r, matches}] : [];
        });
      }
      function scopeSummary(data) {
        const rounds = scopeRounds(data);
        const decided = rounds.flatMap(r => r.matches).filter(M.hasResult).length;
        if (currentScope === 'prelim') {
          const ps = resolvePrelimTreeState(data);
          if (ps.selection && prelimViewMode === 'selection') {
            return ps.leagues.groups.map(g => g.label + ' ' + g.entries.length + ' 局').join(' · ');
          }
          if (ps.hasTrees && prelimViewMode === 'tree' && ps.activeGroup?.tree) {
            if (activePrelimSummaryKey) {
              const summarySec = buildPrelimDirectory(ps).sections.find(s => s.key === activePrelimSummaryKey && s.hasSummary);
              if (summarySec) {
                const totalGames = summarySec.groups.reduce((n, x) => n + x.group.games, 0);
                return `${summarySec.title} · ${summarySec.summaryLabel} · ${summarySec.groups.length} 组 · ${totalGames} 局`;
              }
            }
            if (ps.overview) {
              const {title, items, minDepth, maxDepth, depth} = ps.overview;
              const roundsLabel = minDepth && minDepth !== maxDepth ? `${minDepth}–${maxDepth}` : `${maxDepth || depth}`;
              const advanceOnly = items.flatMap(x => x.group.rounds.flatMap(r => r.matches || [])).filter(M.isAdvancementOnly).length;
              const count = prelimPartialLabel(ps.overview) || `${items.length} 组`;
              return `${title} · ${count} · 每组 ${roundsLabel} 轮 · ${items.reduce((n, x) => n + x.group.games, 0)} 局${advanceOnly ? ' · ' + advanceOnly + ' 场仅确认晋级' : ''}`;
            }
            const entries = ps.activeGroup.rounds.flatMap(r => r.matches || []);
            const grpDecided = entries.filter(m => M.listedMatch(m) && M.hasResult(m)).length;
            const advanceOnly = entries.filter(M.isAdvancementOnly).length;
            return `预选赛 ${ps.groups.length} 组 · ${prelimGroupTitle(ps.activeGroup)} · ${ps.activeGroup.rounds.length} 轮 · ${grpDecided} 局已录赛果${advanceOnly ? ' · ' + advanceOnly + ' 场仅确认晋级' : ''}`;
          }
          const groups = prelimListGroups(data, ps);
          return `预选赛 ${groups.length} 组 · ${rounds.length} 轮 · ${decided} 局已录赛果`;
        }
        if (currentScope === 'side_event') return `${sideScopeLabel(data,rounds)} ${rounds.length} 轮 · ${decided} 局已录赛果`;
        if (currentScope === 'unclassified') return `待归类赛段 · ${decided} 局已录赛果`;
        const projects=M.multiSportProjects(data);
        if (projects.length && M.isRegionalCompetitionCollection(data)) return `${projects.length} 项 · ${decided} 局已录赛果`;
        const pairCount=projects.flatMap(p=>p.pair?.data.team_competition.ties || []).filter(t=>t.winner_team_id).length;
        if (pairCount) return `${projects.length} 项 · ${decided} 局已录赛果 · ${pairCount} 盘混双`;
        if (M.foxArchiveDrawView(data)) {
          const nodes = rounds.flatMap(r => r.matches);
          const known = nodes.filter(m => M.participants(m).filter(p => p?.id).length === 2).length;
          const unchosen = nodes.filter(m => M.participants(m).filter(p => p?.id).length === 1).length;
          return `${rounds.length} 轮 · ${known} 场对阵${unchosen ? ' · ' + unchosen + ' 席待选' : ''}`;
        }
        if (M.isTeamCompetition(data)) {
          const team = window.GoViewerTeam;
          if (currentScope === 'main' && team?.hasNongshimTies?.(data) && team.nongshimModel) {
            const relay = team.nongshimModel(data);
            if (relay.hasUnassigned) {
              const scored = relay.games.filter(g => g.isDecided || g.teamResultOnly).length;
              return `团体赛果 ${scored} 局 · 个人赛果 ${decided} 局`;
            }
          }
          const recorded = rounds.filter(r => r.matches.length);
          return `${recorded.length} 个已录赛段 · ${decided} 局已录赛果`;
        }
        const view = effectiveMainView(data);
        const leagues = window.GoViewerLeague?.partition?.(data, view.mainRounds);
        // 分组双败等小组赛不按“轮”称呼：组数与淘汰轮次分开报。
        if (leagues?.groups.length && leagues.groups.every(group => group.kind === 'group')) {
          return `${leagues.groups.length} 组 · ${leagues.rest.length + (view.thirdPlaceRound ? 1 : 0)} 轮 · ${decided} 局已录赛果`;
        }
        return `${view.mainRounds.length+(view.thirdPlaceRound ? 1 : 0)} 轮 · ${decided} 局已录赛果`;
      }
      function sideScopeLabel(data, rounds) {
        if (!rounds.length) return '附设赛';
        if (rounds.every(M.isPlacementRound)) return '排位赛';
        if (rounds.every(r => r.round_name === '签外对局')) return '签外对局';
        if (rounds.every(r => /^纪念对局(?:[｜|]|$)/.test(r.round_name || ''))) return '纪念对局';
        if (data.edition?.id === 'jp_k_open_001' && rounds.every(r => /^分组淘汰赛/.test(r.round_name || ''))) return 'A–D组正赛';
        if (data.tournament?.id === 'jp_kisei' && rounds.every(r => /^(?:全段争霸战|帕拉马斯战)/.test(r.round_name || ''))) return '前置赛段';
        return '附设赛';
      }
      function onlyPrelimScope(data) {
        if (M.isTeamCompetition(data) && window.GoViewerTeam.verifiedPrelimOnlyRounds(data).length) return false;
        const rounds = M.visibleRounds(data, {includeAdvancement:true});
        return rounds.some(M.isPrelimRound) && !M.sourceRoundsForView(data, {includeAdvancement:true}).mainRounds.length
          && !data.team_competition?.ties?.length && M.prelimGroups(data, {includeAdvancement:true}).length > 0;
      }
      function updateScopeButtons(data) {
        const group = document.getElementById('scopeToggleGroup');
        if (!group) return;
        const groups = M.prelimGroups(data, {includeAdvancement:true});
        const asian = M.asianGamesQualifiers(data);
        const teamPrelimOnly = M.isTeamCompetition(data) && window.GoViewerTeam.verifiedPrelimOnlyRounds(data).length > 0;
        const hasPrelim = !teamPrelimOnly && (groups.length > 0 || asian.groups.length > 0);
        const sideEvents = M.sourceRoundsForView(data).sideEventRounds || [];
        const btnSide = document.getElementById('btnScopeSideEvent');
        if (currentScope === 'side_event' && !sideEvents.length) currentScope = 'main';
        if (btnSide) {
          btnSide.hidden = !sideEvents.length;
          const label = sideScopeLabel(data, sideEvents);
          btnSide.innerHTML = `${label}<small> ${sideEvents.reduce((n, r) => n + r.matches.length, 0)}局</small>`;
          btnSide.classList.toggle('active', currentScope === 'side_event');
        }
        const unclassified = effectiveUnclassifiedRounds(data);
        const btnUnknown = document.getElementById('btnScopeUnclassified');
        if (currentScope === 'unclassified' && !unclassified.length) currentScope = 'main';
        if (btnUnknown) {
          btnUnknown.hidden = !unclassified.length;
          btnUnknown.innerHTML = `待归类赛段<small> ${unclassified.reduce((n,r)=>n+r.matches.length,0)}局</small>`;
          btnUnknown.classList.toggle('active', currentScope === 'unclassified');
        }
        if (currentScope === 'prelim' && !hasPrelim) currentScope = 'main';
        group.hidden = !hasPrelim && !sideEvents.length && !unclassified.length;
        const games = M.isAsianGamesMultiEvent(data) ? asian.groups.reduce((n,g)=>n+g.games,0) : groups.reduce((n,g)=>n+g.games,0);
        const btnPrelim = document.getElementById('btnScopePrelim');
        if (btnPrelim) btnPrelim.hidden = !hasPrelim;
        if (btnPrelim && M.isAsianGamesMultiEvent(data)) btnPrelim.textContent = '代表队选拔';
        else if (btnPrelim) btnPrelim.innerHTML = `预选赛${hasPrelim ? `<small> ${games}局</small>` : ''}`;
        const btnMain = document.getElementById('btnScopeMain');
        if (btnMain) {
          btnMain.hidden = hasPrelim && onlyPrelimScope(data);
          btnMain.textContent = teamPrelimOnly ? '预选赛' : '正赛';
          btnMain.classList.toggle('active', currentScope === 'main');
        }
        btnPrelim?.classList.toggle('active', currentScope === 'prelim');
      }

      function editionPeriodLabel(data, meta) {
        const rawStart = String(data?.edition?.start_date || '').trim();
        const rawEnd = String(data?.edition?.end_date || '').trim();
        const edStart = M.dateKey(rawStart);
        const edEnd = M.dateKey(rawEnd);
        if (window.GoViewerTeam?.hasNongshimTies?.(data) && window.GoViewerTeam?.nongshimModel) {
          const ns = window.GoViewerTeam.nongshimModel(data);
          const gameDates = (ns.games || []).map(g => M.dateKey(g.date)).filter(Boolean).sort();
          const minGame = gameDates[0] || '';
          const maxGame = gameDates.at(-1) || '';
          const start = edStart ? (minGame && minGame < edStart ? minGame : edStart) : minGame;
          const end = edEnd ? (maxGame && maxGame > edEnd ? maxGame : edEnd) : maxGame;
          if (start && end) return start === end ? start : `${start} ～ ${end}`;
          if (start || end) return start || end;
        }
        if (rawStart) return rawEnd ? `${rawStart} ～ ${rawEnd}` : rawStart;
        return String(meta?.year || '');
      }

      function podiumName(playerId, content) {
        return playerId
          ? `<button type="button" class="podium-name is-clickable" data-podium-player="${esc(playerId)}">${content}</button>`
          : `<div class="podium-name">${content}</div>`;
      }

      document.getElementById('bannerPodium')?.addEventListener('click', event => {
        const button = event.target.closest('button[data-podium-player]');
        if (button) window.showPlayer(button.dataset.podiumPlayer);
      });

      // Render Banner Header
      function renderBanner(meta, data) {
        const titleEl = document.getElementById("bannerTitle");
        const chipsEl = document.getElementById("bannerChips");
        const podiumEl = document.getElementById("bannerPodium");
        const tournamentName = data.tournament.name_zh || data.tournament.short_name;
        document.getElementById('currentTournamentLabel').textContent = tournamentName;
        const editionCrumb = document.getElementById('currentEditionLabel');
        if (editionCrumb) editionCrumb.textContent = `${M.editionLabel({...data.edition, tournament_id: data.tournament.id})}`;
        const tournamentLabel = document.getElementById('currentTournamentLabel');
        tournamentLabel.title = tournamentName;
        if (!publicMode) {
          tournamentLabel.dataset.objectTable = 'tournaments';
          tournamentLabel.dataset.objectId = data.tournament.id;
          tournamentLabel.tabIndex = 0;
          tournamentLabel.removeAttribute('aria-label');
        } else {
          delete tournamentLabel.dataset.objectTable;
          delete tournamentLabel.dataset.objectId;
          tournamentLabel.removeAttribute('tabindex');
          tournamentLabel.removeAttribute('role');
          tournamentLabel.removeAttribute('aria-label');
        }
        document.getElementById('competitionCategoryLabel').textContent = M.categoryLabel(data);
        document.getElementById('boardRoundSummary').textContent = scopeSummary(data);
        updateScopeButtons(data);
        const editControlsEl = document.getElementById('editionEditControls');
        if (editControlsEl) {
          editControlsEl.innerHTML = publicMode ? ''
            : '<span class="edit-hint">编辑模式：点击赛事名、届次标题、赛段标题或对局即可编辑；赛段排序等高级设置已折叠。</span><button class="btn btn-gold edit-only" id="btnBatchEditCurrentEdition" type="button" style="margin-left:0.75rem">批量编辑本届对局</button>';
        }

        const rounds = scopeRounds(data);
        const rawMatches = rounds.flatMap(r => r.matches);
        const hasLeagues = Boolean(window.GoViewerLeague?.partition(data, rounds).groups.length);
        const prelimRoundIds = M.prelimRoundIds(data);
        const conflicts = (currentScope === 'prelim' || currentScope === 'side_event') ? 0 : rawMatches.filter(m => M.dateConflict(m, data.edition, prelimRoundIds)).length;
        const pendingGames = rawMatches.filter(m => M.matchStatus(m) === 'pending'
          && !['draw', 'bye'].includes(M.leagueRules.outcome(m, M.participants(m)[0]).kind)).length;
        const scheduledGames = rawMatches.filter(m => M.matchStatus(m) === 'scheduled'
          && !(M.isFoxArchiveSummary(data, m) && M.participants(m).filter(p => p?.id).length < 2)).length;
        const hasTeamTies = data.team_competition?.ties?.length > 0;
        const mainState = currentScope === 'main' ? mainBracketState(data) : null;
        const isMainListOnly = mainState?.mode === 'list' && !activeMultiSportBracket;
        const isSideEventScope = currentScope === 'side_event';
        const isTeamComp = M.isTeamCompetition(data, meta);
        const teamMetaNote = isTeamComp ? (hasTeamTies ? '团体对抗赛' : '团体赛') : '';
        const messages = [isTeamComp || hasLeagues || isMainListOnly || isSideEventScope ? '' : data.edition.draw_policy==='fixed' ? '固定签位，不重新抽签。' : mainState?.redraw ? '包含重新抽签环节。' : ''];
        if (scheduledGames) messages.push(`${scheduledGames} 局未开赛。`);
        if (!publicMode && pendingGames) messages.push(`${pendingGames} 局赛果未录。`);
        if (!publicMode && conflicts) messages.push(`${conflicts} 条对局日期冲突，待核。`);
        if (data.tournament.id === 'tianfu') messages.push('小组决赛用于确定半决赛交叉对阵，负者仍可晋级。');
        if (hasLg29FinalLock(data)) {
          messages.push(publicMode
            ? '第29届决赛：首局柯洁胜，第2、3局无胜负。'
            : (window.GoViewerReview?.lg29BannerNotice || '第29届决赛：首局柯洁胜，第2、3局无胜负。'));
        }
        document.getElementById('viewerNotice').textContent = messages.filter(Boolean).join(' ');
        // Page and image exports share the same edition naming convention.
        titleEl.innerHTML = publicMode
          ? `<span>${esc(M.editionTitle(data.edition, meta))}</span>`
          : `<button type="button" class="banner-edit-title" data-object-table="editions" data-object-id="${esc(meta.id)}" aria-label="编辑本届资料">
              <span>${esc(M.editionTitle(data.edition, meta))}</span>
            </button>`;

        const favorite = document.createElement('button');
        favorite.className = 'edition-star';
        window.GoFavorites.bind(favorite, {type: 'edition', id: meta.id, name: M.editionTitle(data.edition, meta)});
        const unofficialEdition = M.isUnofficialEdition(data);
        const mobileBadge = document.getElementById('mobileEditionUnofficial');
        if (mobileBadge) mobileBadge.hidden = !unofficialEdition;
        if (unofficialEdition) {
          const badge = document.createElement('span');
          badge.className = 'unofficial-badge edition-unofficial-badge';
          badge.textContent = '非正式';
          titleEl.append(badge);
        }
        titleEl.append(favorite);
        const periodChip = editionPeriodLabel(data, meta);
        const ruleChip = [data.edition.rules, data.edition.komi].filter(Boolean).map(v => esc(v)).join(' · ');
        const mixedProjects=M.multiSportProjects(data);
        const mixedPodium=mixedProjects.filter(p=>p.team || p.pair || p.bracket).length>=2 && mixedProjects.some(p=>p.team || p.pair);
        const formatChip = mixedPodium ? mixedProjects.map(p=>p.title).join(' / ') : M.editionFormatChip(data, meta);
        const sponsorTitle = String(data.edition.sponsor_title || '').trim();
        const sponsorHistory = String(data.tournament.sponsor_history || '').trim();
        const tournName = String(data.tournament.name_zh || '').trim();
        const sponsorAlreadyInTitle = sponsorTitle && sponsorTitle === M.editionTournamentTitle(data.edition, meta);
        const sponsorLabel = sponsorTitle && !sponsorAlreadyInTitle
          ? (tournName && sponsorTitle.length > tournName.length && sponsorTitle.endsWith(tournName)
            ? `冠名：${sponsorTitle.slice(0, -tournName.length)}`
            : sponsorTitle)
          : '';
        const sponsorTooltip = [
          sponsorTitle && sponsorLabel !== sponsorTitle ? `当届题名：${sponsorTitle}` : '',
          sponsorHistory ? `赞助题名变化：${sponsorHistory}` : '',
        ].filter(Boolean).join('；');
        const joinMeta = items => items.filter(Boolean).join('<span class="banner-meta-sep" aria-hidden="true">·</span>');
        const primaryItems = [
          sponsorLabel ? `<span class="banner-meta-item banner-meta-sponsor"${sponsorTooltip ? ` title="${esc(sponsorTooltip)}"` : ''}>${esc(sponsorLabel)}</span>` : '',
          periodChip ? `<span class="banner-meta-item">${esc(periodChip)}</span>` : '',
          formatChip ? `<span class="banner-meta-item">${esc(formatChip)}</span>` : '',
          teamMetaNote ? `<span class="banner-meta-item">${esc(teamMetaNote)}</span>` : '',
        ];
        const rawRuleNotes = data.edition.rule_notes ? String(data.edition.rule_notes).trim() : '';
        const collapseRuleNotes = Boolean(rawRuleNotes) && rawRuleNotes.length > 48;
        const ruleItems = [
          ruleChip ? `<span class="banner-meta-item">${ruleChip}</span>` : '',
          data.edition.time_limit ? `<span class="banner-meta-item">${esc(data.edition.time_limit)}</span>` : '',
          rawRuleNotes && !collapseRuleNotes ? `<span class="banner-meta-item">${esc(rawRuleNotes)}</span>` : '',
        ];
        const ruleNotesToggleHtml = collapseRuleNotes
          ? `<details class="banner-note-toggle"><summary class="banner-note-summary">规则说明</summary><span class="chip chip-note" title="${esc(rawRuleNotes)}">${esc(rawRuleNotes)}</span></details>`
          : '';
        const reviewBtnHtml = (!publicMode && window.GoViewerReview)
          ? `<button class="chip chip-action" id="editionReviewBtn" type="button">${esc(window.GoViewerReview.buttonLabel || '核查')}</button>`
          : '';
        const rawNotes = !publicMode && data.edition.notes ? String(data.edition.notes).trim() : '';
        const collapseNotes = Boolean(rawNotes) && (rawNotes.length > 36 || /https?:\/\//i.test(rawNotes));
        const notesHtml = !rawNotes
          ? ''
          : collapseNotes
            ? `<details class="banner-note-toggle"><summary class="banner-note-summary">查看附注</summary><span class="chip chip-note" title="${esc(rawNotes)}">${esc(rawNotes)}</span></details>`
            : `<span class="chip chip-note" title="${esc(rawNotes)}">${esc(rawNotes)}</span>`;
        chipsEl.innerHTML = `
          <div class="banner-meta-row banner-meta-primary">
            ${M.editionOngoing(meta) ? '<span class="banner-team-round-status">进行中</span>' : ''}
            ${joinMeta(primaryItems)}
            ${reviewBtnHtml}
          </div>
          ${ruleItems.some(Boolean) ? `<div class="banner-meta-row banner-meta-rules">${joinMeta(ruleItems)}</div>` : ''}
          ${ruleNotesToggleHtml}
          ${notesHtml}
        `;
        const editionReview = document.getElementById('editionReviewBtn');
        if (editionReview) editionReview.onclick = () => window.GoViewerReview?.open('editions', data.edition.id, `本届${window.GoViewerReview?.buttonLabel || '核查'}`);

        const hasFinalsTarget = !M.isTeamCompetition(data, meta) && Boolean(
          (data.rounds || []).some(r => !M.isPrelimRound(r) && !M.isUnclassifiedRound(r) && isFinalRoundName(r))
        );
        if (mixedPodium) {
          podiumEl.innerHTML = mixedProjects.flatMap(p => {
            const scoped=p.team || p.pair?.data || p.bracket?.data;
            if (!scoped) return [];
            return ['champion','runner_up'].map((key,i) => {
              const teamProject=Boolean(p.team || p.pair);
              const entry=teamProject ? scoped.team_competition?.[key] : scoped[key];
              if (!entry?.id) return '';
              const finalMatch=p.bracket?.view.mainRounds.at(-1)?.matches?.[0] || null;
              const flag=teamProject ? window.GoViewerFlags.teamHtml(scoped,entry) : getFlagSvg(entry,finalMatch);
              const name=esc(M.regionDisplayText(entry.name_zh));
              return `<div class="podium-box"><div class="podium-icon podium-icon--rank-${i+1}">0${i+1}</div><div>
                <div class="podium-label">${esc(p.title)} · ${i===0?'冠军':'亚军'}</div>
                ${podiumName(teamProject ? null : entry.id, flag + name)}</div></div>`;
            });
          }).join('');
        } else if (window.GoViewerTeam?.hasNongshimTies?.(data) && window.GoViewerTeam?.nongshimModel) {
          const ns = window.GoViewerTeam.nongshimModel(data);
          if (!ns.completed) {
            const statusText = ns.stages.length ? `进行中 · ${ns.stages.at(-1).title}` : (M.editionOngoing(meta) ? '进行中' : '—');
            podiumEl.innerHTML = `
              <div class="podium-box podium-box--status">
                <div class="podium-icon">—</div>
                <div>
                  <div class="podium-label">赛事进度</div>
                  <div class="podium-name">${esc(statusText)}</div>
                </div>
              </div>
            `;
          } else {
            const rankTitles = ['冠军', '亚军', '季军'];
            const boxes = ns.teams.filter(t => t.team.finish_rank >= 1 && t.team.finish_rank <= 3)
              .sort((a, b) => a.team.finish_rank - b.team.finish_rank);
            podiumEl.innerHTML = boxes.map(entry => {
              const rank = entry.team.finish_rank;
              return `
                <div class="podium-box">
                  <div class="podium-icon podium-icon--rank-${rank}">0${rank}</div>
                  <div>
                    <div class="podium-label">${rankTitles[rank - 1]}（${entry.wins}胜${entry.losses}负）</div>
                    <div class="podium-name">
                      ${window.GoViewerFlags.teamHtml(data, entry.team)}
                      ${esc(M.regionDisplayText(entry.team.name_zh))}
                    </div>
                  </div>
                </div>
              `;
            }).join('');
          }
        } else if (!meta.champion && !meta.runner_up && !(data.group_podium || meta.group_podium)?.length && M.editionOngoing(meta)) {
          podiumEl.innerHTML = `
            <div class="podium-box podium-box--ongoing">
              <div class="podium-icon">—</div>
              <div>
                <div class="podium-label">赛事进度</div>
                <div class="podium-name">进行中 · 冠亚军待定</div>
              </div>
            </div>
            ${hasFinalsTarget ? '<button class="btn btn-small podium-locate-btn" id="btnLocateFinals" type="button" title="滚动定位至决赛卡片">定位决赛</button>' : ''}
          `;
        } else {
          const finalRound = (data.rounds || []).find(round => M.isFinalRound(round) && round.matches?.length);
          const finalMatch = finalRound ? (M.finalSeries(finalRound, data) || finalRound.matches[0]) : {};
          const podiumScore = M.displayFinalsScore(meta, data);
          const groupPodium = {...meta, tournament_id: data.tournament?.id || meta.tournament_id,
            group_podium: data.group_podium || meta.group_podium};
          const podiumFlag = (teamKey, player, fallbackRegion) => {
            const team = data.team_competition?.[teamKey];
            if (team || M.isTeamCompetition(data, meta)) {
              return window.GoViewerFlags.teamHtml(groupPodium, team || {region: fallbackRegion});
            }
            return getFlagSvg({...player, nationality: player?.nationality || fallbackRegion}, finalMatch);
          };
          const groupedChampion = window.GoViewerCatalog.groupPodiumHtml(groupPodium, 'champion', getFlagSvg);
          const groupedRunner = window.GoViewerCatalog.groupPodiumHtml(groupPodium, 'runner_up', getFlagSvg);
          podiumEl.innerHTML = `
            <div class="podium-box">
              <div class="podium-icon podium-icon--rank-1">01</div>
              <div>
                <div class="podium-label">冠军</div>
                ${podiumName(!groupedChampion && data.champion?.id, groupedChampion ||
                  (meta.champion ? podiumFlag('champion', data.champion, meta.champion_nat) : '') +
                  esc(meta.champion || (M.editionOngoing(meta) ? '进行中' : '—')))}
              </div>
            </div>
            <div class="podium-box">
              <div class="podium-icon podium-icon--rank-2">02</div>
              <div>
                <div class="podium-label">亚军${podiumScore ? ' (' + esc(podiumScore) + ')' : ''}</div>
                ${podiumName(!groupedRunner && data.runner_up?.id, groupedRunner ||
                  (meta.runner_up ? podiumFlag('runner_up', data.runner_up, meta.runner_up_nat) : '') +
                  esc(meta.runner_up || (M.editionOngoing(meta) ? '进行中' : '—')))}
              </div>
            </div>
            ${hasFinalsTarget ? '<button class="btn btn-small podium-locate-btn" id="btnLocateFinals" type="button" title="滚动定位至决赛卡片">定位决赛</button>' : ''}
          `;
        }
        const locateBtn = document.getElementById('btnLocateFinals');
        if (locateBtn) {
          locateBtn.onclick = () => {
            const target = canvas.querySelector('.wiki-finals-node, .finals-container, .draw-final-unit, .wiki-col-finals .wiki-match-table');
            if (!target) return;
            scrollToBracketTarget(target, true);
          };
        }
      }

      function scrollToBracketTarget(target, final = false) {
        if (mobileMedia.matches && document.body.classList.contains('mobile-edition-info-open')) {
          const info = document.getElementById('toggleEditionInfo');
          const restoreFocus = document.getElementById('editionBanner').contains(document.activeElement);
          document.body.classList.remove('mobile-edition-info-open');
          info.setAttribute('aria-expanded', 'false');
          if (restoreFocus) info.focus({preventScroll: true});
        }
        if (mobileMedia.matches) viewport.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
        const vp = viewport.getBoundingClientRect(), box = target.getBoundingClientRect();
        const inset = (size, extent) => final ? Math.max(12, (size - extent) / 2) : 12;
        viewport.scrollTo({
          left: viewport.scrollLeft + box.left - vp.left - inset(viewport.clientWidth, box.width),
          top: viewport.scrollTop + box.top - vp.top - inset(viewport.clientHeight, box.height),
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        });
        if (!final) return;
        target.classList.remove('is-finals-focus');
        void target.offsetWidth;
        target.classList.add('is-finals-focus');
        clearTimeout(target._finalsFocusTimer);
        target._finalsFocusTimer = setTimeout(() => target.classList.remove('is-finals-focus'), 1800);
      }

      // Dispatch Rendering Based on Current View Mode
      const observedLayoutSizes = new WeakMap();
      const bracketLayoutObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
        let changed = false;
        for (const entry of entries) {
          const el = entry.target;
          const prev = observedLayoutSizes.get(el);
          const next = { w: entry.contentRect.width, h: entry.contentRect.height };
          observedLayoutSizes.set(el, next);
          if (prev && (Math.abs(prev.w - next.w) > 0.25 || Math.abs(prev.h - next.h) > 0.25)) {
            changed = true;
          }
        }
        if (changed) requestDraw();
      }) : null;

      function observeBracketLayout() {
        if (!bracketLayoutObserver) return;
        bracketLayoutObserver.disconnect();
        if (canvas.dataset.prelimOverview) bracketLayoutObserver.observe(viewport);
        const league = canvas.querySelector('.league-results');
        if (league && canvas.querySelector('.league-final-games')) {
          bracketLayoutObserver.observe(league);
          bracketLayoutObserver.observe(viewport);
        }
        canvas.querySelectorAll('.wiki-round-pill, .wiki-date-label, .round-header, .wiki-match-table, .wiki-r1-block-table, .match-card, .series-node, .draw-winner-box, .draw-final-unit')
          .forEach(el => bracketLayoutObserver.observe(el));
      }

      // 按实际内容自适应拓宽超长比分/棋手名列；始终清零内联覆盖后重测，避免字号增大后被固定宽裁切
      function adaptBracketColumns(root = canvas, {force = false} = {}) {
        if (root?.dataset.prelimOverview) return;
        if (!root || root.dataset.mainList === 'true' || root.dataset.league === 'true') return;
        const rootEl = document.documentElement;
        const nodes = root.querySelectorAll('.wiki-match-table, .wiki-r1-block-table, .match-card');
        if (!nodes.length) {
          delete root.dataset.bracketAdaptKey;
          return;
        }
        const key = [
          currentEditionId,
          currentScope,
          currentViewMode,
          currentOrientation,
          rootEl.style.getPropertyValue('--ui-font-scale') || '1',
          rootEl.dataset.density || '',
          rootEl.dataset.uiFont || '',
          rootEl.hasAttribute('data-rank-events') ? '1' : '0',
          rootEl.hasAttribute('data-rank-games') ? '1' : '0',
          document.body.dataset.spoiler || '',
          nodes.length,
        ].join('|');
        if (!force && root.dataset.bracketAdaptKey === key) return;

        root.querySelectorAll('.wiki-r1-player, .wiki-name-td, .player-name, .wiki-score-td, .wiki-col-res').forEach(cell => {
          cell.style.fontSize = '';
          cell.style.whiteSpace = '';
          cell.style.overflowWrap = '';
        });

        const scale = Math.max(1, parseFloat(rootEl.style.getPropertyValue('--ui-font-scale')) || 1);
        const r1NameCap = Math.round(18 * scale);
        const stdNameCap = Math.round(24 * scale);

        root.querySelectorAll('.round-col:not(.team-results):not(.league-results)').forEach(col => {
          col.style.removeProperty('--wiki-col-w');
          col.style.removeProperty('--wiki-score-w');
          col.style.removeProperty('--wiki-r1-col-w');
          col.style.removeProperty('--wiki-r1-res-w');
          col.style.removeProperty('--modern-col-w');

          if (col.classList.contains('wiki-col-r1-compact')) {
            const resCells = [...col.querySelectorAll('.wiki-col-res')];
            const playerCells = [...col.querySelectorAll('.wiki-col-p1, .wiki-col-p2')];
            const resMax = resCells.reduce((m, c) => c.scrollWidth > c.clientWidth + 1 ? Math.max(m, c.scrollWidth) : m, 0);
            const curResW = resCells[0]?.offsetWidth || 0;
            const newResW = resMax > 0 ? Math.min(Math.ceil(resMax + 6), 150) : 0;
            const resDelta = newResW > curResW ? newResW - curResW : 0;
            const playerMaxOverflow = playerCells.reduce((m, c) => Math.max(m, c.scrollWidth - c.clientWidth), 0);
            const playerAdd = playerMaxOverflow > 1 ? Math.min(Math.ceil(playerMaxOverflow + 10), r1NameCap) : 0;
            if (resDelta > 0 || playerAdd > 0) {
              const baseW = col.querySelector('.wiki-r1-block-table')?.offsetWidth || col.offsetWidth;
              if (resDelta > 0) col.style.setProperty('--wiki-r1-res-w', `${newResW}px`);
              col.style.setProperty('--wiki-r1-col-w', `${Math.ceil(baseW + resDelta + 2 * playerAdd)}px`);
            }
            return;
          }

          const wikiTables = col.querySelectorAll('.wiki-match-table');
          if (wikiTables.length) {
            const scoreCells = [...col.querySelectorAll('.wiki-score-td')];
            const nameCells = [...col.querySelectorAll('.wiki-name-td')];
            const scoreMax = scoreCells.reduce((m, c) => c.scrollWidth > c.clientWidth + 1 ? Math.max(m, c.scrollWidth) : m, 0);
            const curScoreW = scoreCells[0]?.offsetWidth || 0;
            const newScoreW = scoreMax > 0 ? Math.min(Math.ceil(scoreMax + 8), 160) : 0;
            const scoreDelta = newScoreW > curScoreW ? newScoreW - curScoreW : 0;
            // Measure name overflow before widening score cell so colAdd never double-counts scoreDelta.
            const nameOverflow = nameCells.reduce((m, c) => Math.max(m, c.scrollWidth - c.clientWidth), 0);
            const nameAdd = nameOverflow > 1 ? Math.min(Math.ceil(nameOverflow + 10), stdNameCap) : 0;
            const colAdd = scoreDelta + nameAdd;
            if (colAdd > 0) {
              const baseW = wikiTables[0].offsetWidth || col.offsetWidth;
              if (scoreDelta > 0) col.style.setProperty('--wiki-score-w', `${newScoreW}px`);
              col.style.setProperty('--wiki-col-w', `${Math.ceil(baseW + colAdd)}px`);
            }
            return;
          }

          if (currentViewMode === 'modern' && currentOrientation !== 'vertical') {
            const cards = col.querySelectorAll('.match-card');
            if (cards.length) {
              const nameOverflow = [...col.querySelectorAll('.player-name')].reduce((m, c) => Math.max(m, c.scrollWidth - c.clientWidth), 0);
              if (nameOverflow > 1) {
                const baseW = cards[0].offsetWidth || col.offsetWidth;
                col.style.setProperty('--modern-col-w', `${Math.ceil(baseW + Math.min(Math.ceil(nameOverflow + 10), stdNameCap))}px`);
              }
            }
          }
        });
        root.dataset.bracketAdaptKey = key;
      }

      // 对局格子的棋手名必须完整显示：先按格宽逐级压缩该格字号（不低于 9px），
      // 仍放不下就让名字换行撑高格子，不用省略号截断。
      const NAME_FIT_MIN = 9;
      function fitPlayerNames(root = canvas) {
        root.querySelectorAll('.wiki-r1-player, .wiki-name-td, .player-name, .gsl-player-name, .gsl-qual-name').forEach(cell => {
          cell.style.fontSize = '';
          cell.style.whiteSpace = '';
          cell.style.overflowWrap = '';
          const base = parseFloat(getComputedStyle(cell).fontSize) || 0;
          if (!base) return;
          let size = base;
          while (size > NAME_FIT_MIN && cell.scrollWidth > cell.clientWidth + 1) {
            size = Math.max(NAME_FIT_MIN, size - 0.5);
            cell.style.fontSize = size + 'px';
          }
          if (cell.scrollWidth > cell.clientWidth + 1) {
            cell.style.whiteSpace = 'normal';
            cell.style.overflowWrap = 'anywhere';
          }
        });
        root.querySelectorAll('.wiki-score-td, .wiki-col-res').forEach(cell => {
          cell.style.fontSize = '';
          const base = parseFloat(getComputedStyle(cell).fontSize) || 0;
          if (!base) return;
          let size = base;
          while (size > 10 && cell.scrollWidth > cell.clientWidth + 1) {
            size = Math.max(10, size - 0.5);
            cell.style.fontSize = size + 'px';
          }
        });
      }
      // 轮次标题允许自然换行后，横向排布的同组列头需等高，避免分隔线、日期和下方对局框错位。
      function syncBracketHeaderHeights(root = canvas) {
        if (!root || root.dataset.mainList === 'true') return;
        const headers = [...root.querySelectorAll('.wiki-round-head, .round-header')];
        if (!headers.length) return;
        const vertical = currentOrientation === 'vertical';
        const draw = currentViewMode === 'draw';
        const groups = new Map();
        for (const head of headers) {
          if (head.style.minHeight) head.style.minHeight = '';
          if (vertical || draw) continue;
          const group = head.closest('.league-knockout, .stage-knockout, .bracket-canvas') || root;
          if (!groups.has(group)) groups.set(group, []);
          groups.get(group).push(head);
        }
        if (vertical || draw) return;
        for (const list of groups.values()) {
          if (list.length < 2) continue;
          const maxH = Math.ceil(list.reduce((m, el) => Math.max(m, el.offsetHeight), 0));
          if (!maxH) continue;
          const target = `${maxH}px`;
          for (const el of list) el.style.minHeight = target;
        }
      }

      function layoutBracketMatches() {
        if (canvas.dataset.prelimOverview) return layoutPrelimOverview();
        if (canvas.dataset.archiveGraph === 'true' || canvas.dataset.redrawTree === 'true') layoutArchiveGraph();
        else {
          if (currentViewMode === 'wiki') centerWikiMatches();
          if (currentViewMode !== 'draw') alignSingleFeederStages();
        }
      }

      function requestDraw() {
        cancelAnimationFrame(drawFrame);
        drawFrame = requestAnimationFrame(() => {
          if (canvas.dataset.mainList === 'true' || canvas.querySelector(':scope > [data-team-lineup]')) {
            if (pinnedTrack) highlightPlayer(pinnedTrack.name);
            return;
          }
          syncLeagueFinalGamesWidth();
          adaptBracketColumns();
          fitPlayerNames();
          syncBracketHeaderHeights();
          layoutBracketMatches();
          drawConnectors(); if (pinnedTrack) highlightPlayer(pinnedTrack.name);
        });
      }
      let lastBracketFontScale = document.documentElement?.style.getPropertyValue('--ui-font-scale') || '1';
      window.addEventListener('go:prefs-changed', () => {
        const nextScale = document.documentElement?.style.getPropertyValue('--ui-font-scale') || '1';
        if (nextScale !== lastBracketFontScale) {
          lastBracketFontScale = nextScale;
          const data = allData[currentEditionId];
          if (data && currentViewMode === 'modern' && !canvas.dataset.mainList && !canvas.dataset.league && document.body.dataset.competitionView !== 'team') {
            renderCurrentBracket(data);
            requestDraw();
            return;
          }
        }
        requestDraw();
      });
      function applyLoserLinesPref(show, {persist = false} = {}) {
        showLoserLines = Boolean(show);
        canvas.dataset.loserLines = showLoserLines ? 'show' : 'hover';
        const btn = document.getElementById('btnToggleLoserLines');
        if (btn) {
          btn.setAttribute('aria-pressed', String(showLoserLines));
          btn.textContent = showLoserLines ? '跌落虚线：显示' : '跌落虚线：仅选中';
        }
        if (persist) {
          try { localStorage.setItem(DOUBLE_LOSER_LINES_KEY, showLoserLines ? 'show' : 'hover'); } catch (_) {}
        }
      }

      function renderSpoilerOpening(data) {
        const host = document.getElementById('spoilerOpening');
        if (!host) return;
        host.hidden = true;
        host.replaceChildren();
        if (!window.GoViewerSpoiler?.isHidden?.()) return;
        host.dataset.scope = currentScope;
        // Only show a structurally complete, independent opening round. An
        // incomplete archive, qualifying stage or replay could imply advancement.
        const rounds = (data.rounds || []).slice().sort((a,b) => Number(a.round_order) - Number(b.round_order));
        // 对阵本身可能透露晋级时，只给出第一份可回放棋谱的入口。
        const replay = rounds.flatMap(round => round.matches || [])
          .find(M.hasSgf);
        if (replay) {
          const start = document.createElement('button');
          start.type = 'button';
          start.className = 'btn btn-sm';
          start.textContent = '从首份棋谱开始';
          start.onclick = () => showMatchDetails(M.singleGamePresentation(replay), {singleGame: true, tab: 'sgf'});
          host.append(start);
          host.hidden = false;
        }
        let games;
        if (data.tournament?.id === 'nongshim') {
          // Use the explicit first relay tie, not the edition's qualifier order
          // nor a lane or roster order computed from who won.
          const firstTies = (data.team_competition?.ties || []).filter(t => Number(t.tie_number) === 1);
          if (firstTies.length !== 1 || firstTies[0].boards?.length !== 1) return;
          const id = firstTies[0].boards[0].id;
          games = rounds.filter(r => !M.isPrelimRound(r)).flatMap(r => r.matches || []).filter(match => match.id === id);
          if (!id || games.length !== 1) return;
        } else {
          const first = rounds[0];
          if (Number(first?.round_order) !== 1 || rounds.filter(r => Number(r.round_order) === 1).length !== 1) return;
          const opening = first.matches || [];
          if (M.isTeamCompetition(data) || Number(data.edition?.bracket_size) < 4
              || rounds.some(r => M.isPrelimRound(r) || M.isUnclassifiedRound(r))
              || !/^(?:本赛[｜| ]*)?(?:第[一1]轮|首轮|半决赛|(?:4|8|16|24|32|48|64|96|128)强)/.test(first.round_name || '')
              || opening.length * 2 !== Number(data.edition?.bracket_size)) return;
          games = opening;
        }
        const entries = games.map(match => ({
          match, players: M.participants(match).slice(0,2).sort((a,b) => String(a.name_zh || a.id || '')
            .localeCompare(String(b.name_zh || b.id || ''),'zh-Hans-CN'))
        }));
        const ids = entries.flatMap(item => item.players.map(p => p.id));
        if (ids.some(id => !id) || ids.length !== entries.length * 2 || new Set(ids).size !== ids.length) return;
        entries.sort((a,b) => a.players.map(p => p.id).join('|').localeCompare(b.players.map(p => p.id).join('|')));
        const group = document.createElement('details');
        const relay = data.tournament?.id === 'nongshim';
        // 擂台首发名单可能透露选拔结果，需主动展开。
        group.open = !relay;
        const heading = document.createElement('summary');
        heading.textContent = relay ? '无剧透回放 · 擂台揭幕局' : '无剧透回放 · 首轮棋谱';
        const note = document.createElement('p');
        note.textContent = relay
          ? '揭幕名单可能透露选拔结果。回放从开局开始，不显示胜负或总手数。'
          : '选择对阵即可从开局看谱，不显示胜负、总手数或后续对阵。';
        const list = document.createElement('ul');
        for (const {match, players} of entries) {
          const item = document.createElement('li');
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn btn-sm';
          const pair = players.map(p => M.participantDisplayName(p)).join(' 对 ');
          button.textContent = pair + (M.hasSgf(match) ? ' · 看谱' : ' · 对局资料');
          button.addEventListener('click', () => {
            if (!window.GoViewerSpoiler?.isHidden?.()) return;
            showMatchDetails(M.singleGamePresentation(match), {singleGame: true, tab: 'sgf'});
          });
          const result = document.createElement('details');
          const reveal = document.createElement('summary');
          reveal.textContent = '赛果';
          result.append(reveal);
          result.ontoggle = () => {
            result.querySelector('span')?.remove();
            if (!result.open) return;
            const value = document.createElement('span');
            const winner = players.find(p => p.id === (match.winner_id || match.winner?.id));
            value.textContent = winner ? M.participantDisplayName(winner) + ' ' + M.winnerLabel(match) : M.matchResult(match);
            result.append(value);
          };
          item.append(button, result);
          list.append(item);
        }
        group.append(heading, note, list);
        host.replaceChildren(group);
        host.hidden = false;
      }

      let activeMultiSportBracket = null;
      let activeMultiSportTeam = null;
      let activeMultiSportLeague = null;
      const multiSportSelection = new Map();
      const multiSportPresentation = new Map();
      function renderMultiSportProject(data, projects) {
        const id=data.edition.id, match=new URLSearchParams(location.search).get('match');
        const selected=projects.find(x=>x.title===multiSportSelection.get(id))
          || (match && projects.find(x=>x.rounds.some(r=>(r.matches || []).some(m=>m.id===match))))
          || projects.find(x=>x.bracket) || projects[0];
        if (!selected) return false;
        const isWmsgIndividual=M.isBeijingMindSportsGames(data) && ['男子个人','女子个人','业余个人'].includes(selected.title);
        const projectRoundIds=new Set(selected.rounds.map(r=>r.id));
        const projectRanks=isWmsgIndividual ? (data.league_rankings || []).filter(r=>projectRoundIds.has(r.stage_round_id)) : [];
        const hasGroupScores=projectRanks.some(r=>r.points != null && /^[A-H]组$/.test(r.score_group || ''));
        const scoreView=hasGroupScores && multiSportPresentation.get(id)==='rankings';
        const tableOnly=!selected.bracket || multiSportPresentation.get(id)==='table';
        canvas.querySelectorAll('.round-col, .prelim-view, .main-list-view, .team-results').forEach(el=>el.remove());
        svg.replaceChildren();svg.removeAttribute('width');svg.removeAttribute('height');svg.style.width=svg.style.height='0px';
        if (selected.pair) {
          activeMultiSportTeam=selected.pair.data;
          canvas.dataset.mainList='true';
          currentEdges=[];
          renderAsianGamesPanel(selected.pair.data,{project:selected.pair});
        } else if (selected.team) {
          activeMultiSportTeam=selected.team;
          document.body.dataset.competitionView='team';
          renderTeamResults(selected.team);
        } else if (scoreView) {
          // Copy only display labels into the existing individual points-table component.
          // Real source round ids, games and stage rankings remain unchanged.
          const projectRounds=selected.rounds.map(r=>({...r,round_name:String(r.round_name||'').replace(/^本赛｜(?:男子个人|女子个人|业余个人)｜小组预赛｜/,'本赛｜积分赛｜')}));
          const playerMap=new Map(selected.rounds.flatMap(r=>r.matches || []).flatMap(m=>M.participants(m)).filter(p=>p?.id).map(p=>[p.id,p]));
          const finalPlayer=rank=>playerMap.get(projectRanks.find(r=>r.score_group==='淘汰赛' && r.rank===rank)?.player_id) || null;
          const scoped={...data,team_competition:null,rounds:projectRounds,league_rankings:projectRanks,champion:finalPlayer(1),runner_up:finalPlayer(2),third_place:finalPlayer(3),fourth_place:finalPlayer(4)};
          const groups=window.GoViewerLeague?.partition(scoped,projectRounds).groups || [];
          activeMultiSportLeague={data:scoped,groups};
          currentEdges=[];
          renderLeagues(scoped,groups);
        } else if (tableOnly) {
          currentEdges=[];canvas.dataset.mainList='true';
          renderMainMatchList(data,{mainRounds:selected.rounds},
            M.isRegionalCompetitionCollection(data) ? {collection:true} : {multiEvent:true});
        } else {
          activeMultiSportBracket=selected.bracket;
          currentEdges=selected.bracket.edges;
          canvas.dataset.bracketOrientation=currentOrientation;
          syncViewModeButtons(data);
          const {data:scoped,view}=selected.bracket;
          if (currentViewMode==='wiki') renderWikiBracket(scoped,view,false,{indexedDraw:view.mainRounds.length>=3});
          else renderModernBracket(scoped,view,false,{indexedDraw:view.mainRounds.length>=3});
        }
        canvas.dataset.multiSportProject=selected.title;
        const nav=document.getElementById('bracketRoundNav');
        nav.replaceChildren();nav.hidden=false;
        const subbar=document.getElementById('prelimSubbar');
        if (subbar) {subbar.hidden=true;subbar.replaceChildren();}
        const refresh=()=>{clearHighlight();renderCurrentBracket(data);frameCurrentView();requestDraw();};
        const button=(label,key,active,click,kind)=>{
          const btn=document.createElement('button');btn.type='button';btn.className='round-chip'+(active?' active':'');
          btn.dataset[kind]=key;btn.setAttribute('aria-pressed',String(active));btn.textContent=label;
          btn.onclick=()=>{if(!active)click();};nav.append(btn);
        };
        if (selected.bracket) for (const [mode,label] of [['chart','晋级图'],['table','逐轮赛果']]) {
          button(label,mode,(mode==='table')===tableOnly,()=>{multiSportPresentation.set(id,mode);refresh();},'multiSportMode');
        }
        if (hasGroupScores) {
          button('逐轮赛果','table',!scoreView,()=>{multiSportPresentation.set(id,'table');refresh();},'multiSportMode');
          button('官方小组积分','rankings',scoreView,()=>{multiSportPresentation.set(id,'rankings');refresh();},'multiSportMode');
        }
        for (const project of projects) button(project.title,project.title,project===selected,()=>{
          multiSportSelection.set(id,project.title);multiSportPresentation.set(id,'chart');refresh();
        },'multiSportProject');
        syncViewModeButtons(data);
        window.GoNumbering?.decorate?.(canvas);observeBracketLayout();
        return true;
      }
      function syncExportLabel() {
        const button = document.getElementById('btnExportBracket');
        if (!button) return;
        const teamView = canvas.querySelector('.team-nav [aria-current="page"]')?.textContent.trim();
        const name = teamView || (canvas.querySelector('.league-results') ? '循环赛战绩'
          : canvas.querySelector('.draw-board') ? '签位图'
          : currentScope === 'prelim' ? '预选赛对阵图' : '对阵图');
        if (button.dataset.viewName === name) return;
        button.dataset.viewName = name;
        const icon = button.querySelector('svg');
        button.replaceChildren(...(icon ? [icon] : []), '导出' + name);
      }

      function renderCurrentBracket(data) {
        withBracketRender(data, () => renderBracketContent(data));
        syncExportLabel();
        // Lists and summaries can return without scheduling another connector pass.
        if (!currentEdges.length && !activeGroupDouble) document.querySelector('.board-legend').hidden = true;
      }

      function renderBracketContent(data) {
        exportTree = null;
        if (pinnedTrack && (pinnedTrack.edition !== currentEditionId || pinnedTrack.scope !== currentScope)) clearHighlight();
        canvas.classList.toggle('show-game-dates', showGameDates);
        clearAsianGamesPanel();
        renderSpoilerOpening(data);
        canvas.querySelectorAll('.league-results, .league-knockout, .league-final-games, .draw-board, .group-double-section, .stage-bridge, .stage-knockout, .double-lane-divider, .main-list-view').forEach(el => el.remove());
        canvas.querySelectorAll('.ryusei-ladder-groups, .ryusei-playoff').forEach(el => el.remove());
        delete canvas.dataset.ryuseiLadders;
        delete canvas.dataset.league;
        delete canvas.dataset.groupDouble;
        delete canvas.dataset.binaryTree;
        delete canvas.dataset.doubleElimination;
        delete canvas.dataset.prelimTree;
        canvas.querySelector('.prelim-overview')?.remove();
        canvas.querySelector('.prelim-summary-grid')?.remove();
        delete canvas.dataset.prelimOverview;
        delete canvas.dataset.prelimSummary;
        delete canvas.dataset.prelimGroupTitle;
        delete canvas.dataset.bracketOrientation;
        delete canvas.dataset.mainList;
        delete canvas.dataset.multiSportProject;
        activeMultiSportBracket=null;
        activeMultiSportTeam=null;
        activeMultiSportLeague=null;
        delete canvas.dataset.archiveGraph;
        delete canvas.dataset.disconnectedDraw;
        delete canvas.dataset.redrawTree;
        activeGroupDouble = null;
        document.body.dataset.competitionView = M.isTeamCompetition(data, indexList.find(e => e.id === currentEditionId)) ? 'team' : 'bracket';
        const updateLoserToggle = () => {
          const btn = document.getElementById('btnToggleLoserLines');
          if (btn) {
            btn.hidden = canvas.dataset.doubleElimination !== 'true';
            if (!btn.hidden) applyLoserLinesPref(showLoserLines, {persist: false});
          }
        };
        if (currentScope==='main' && (M.isChineseMultiSportEdition(data) || M.isYouthAgeGroupEdition(data)
            || M.isRegionalCompetitionCollection(data)) && !M.isNationalGames(data) && !M.isAsianGamesMultiEvent(data)) {
          const projects=M.multiSportProjects(data);
          if (projects.some(p=>p.bracket || p.team || p.pair) && renderMultiSportProject(data,projects)) {updateLoserToggle();return;}
        }
        if ((M.isAsianGamesMultiEvent(data) || M.isNationalGames(data)) && ['main','prelim'].includes(currentScope)) {
          currentEdges = [];
          canvas.dataset.mainList = 'true';
          svg.innerHTML = '';
          svg.removeAttribute('width'); svg.removeAttribute('height');
          svg.style.width = svg.style.height = '0px';
          renderAsianGamesPanel(data);
          syncViewModeButtons(data);
          updateLoserToggle();
          const nav = document.getElementById('bracketRoundNav');
          if (nav) {nav.replaceChildren();nav.hidden=true;}
          window.GoNumbering?.decorate?.(canvas);
          return;
        }
        if (currentScope === 'prelim' && M.isBeijingMindSportsGames(data)) {
          currentEdges = [];
          canvas.dataset.mainList = 'true';
          svg.innerHTML = '';
          svg.style.width = svg.style.height = '0px';
          renderMainMatchList(data, {mainRounds: M.sourceRoundsForView(data).prelimRounds}, {multiEvent: true, scopeLabel: '中国选拔'});
          syncViewModeButtons(data);
          renderRoundNav();
          window.GoNumbering?.decorate?.(canvas);
          return;
        }
        if (currentScope === 'prelim' && M.prelimGroups(data).length) {
          updateLoserToggle();
          const ps = resolvePrelimTreeState(data);
          if (ps.selection && prelimViewMode === 'selection') {
            canvas.querySelectorAll('.prelim-view, .round-col').forEach(el => el.remove());
            currentEdges = [];
            svg.replaceChildren();
            svg.style.width = svg.style.height = '0px';
            renderLeagues(data, ps.leagues.groups);
            syncViewModeButtons(data);
            renderRoundNav();
            window.GoNumbering?.decorate?.(canvas);
            return;
          }
          if (ps.hasTrees && prelimViewMode === 'tree' && ps.activeGroup?.tree) {
            const summarySec = activePrelimSummaryKey
              ? buildPrelimDirectory(ps).sections.find(s => s.key === activePrelimSummaryKey && s.hasSummary) : null;
            if (summarySec) {
              canvas.querySelectorAll('.prelim-view, .round-col').forEach(el => el.remove());
              canvas.dataset.prelimTree = 'true';
              canvas.dataset.prelimSummary = 'true';
              canvas.dataset.prelimGroupTitle = `${summarySec.title} · ${summarySec.summaryLabel}`;
              currentEdges = [];
              svg.innerHTML = '';
              svg.removeAttribute('width'); svg.removeAttribute('height');
              svg.style.width = '0px'; svg.style.height = '0px';
              syncViewModeButtons(data);
              renderPrelimSummaryGrid(summarySec);
              renderRoundNav();
              window.GoNumbering?.decorate?.(canvas);
              return;
            }
            canvas.querySelectorAll('.prelim-view, .round-col').forEach(el => el.remove());
            canvas.dataset.prelimTree = 'true';
            canvas.dataset.prelimGroupTitle = ps.overview
              ? prelimOverviewTitle(ps.overview) : prelimGroupTitle(ps.activeGroup);
            canvas.dataset.bracketOrientation = currentOrientation;
            const tree = ps.activeGroup.tree;
            const groupDouble = tree.groupDouble && window.GoViewerGroupDouble ? tree.groupDouble : null;
            currentEdges = groupDouble ? [] : tree.edges;
            if (groupDouble) {
              activeGroupDouble = groupDouble;
              canvas.dataset.groupDouble = 'true';
            }
            svg.innerHTML = '';
            svg.removeAttribute('width'); svg.removeAttribute('height');
            svg.style.width = '0px'; svg.style.height = '0px';
            syncViewModeButtons(data);
            const prelimView = {mainRounds: groupDouble ? groupDouble.knockoutRounds : tree.rounds, thirdPlaceRound: null};
            const opts = {prelimTree: true, doublePrelim: tree.doublePrelim, originMap: groupDouble?.qualifierOriginMap};
            if (ps.overview) renderPrelimOverview(ps.overview);
            else if (currentViewMode === 'wiki') renderWikiBracket(ps.nonLeagueData, prelimView, false, opts);
            else renderModernBracket(ps.nonLeagueData, prelimView, false, opts);
            if (groupDouble) renderGroupDoubleWithKnockout(data, groupDouble, '第二阶段 · 本赛资格战 · 8 进 4');
            if (!ps.overview && ps.activeGroup.coverageNote) {
              const note = document.createElement('p');
              note.className = 'team-scope-note';
              note.textContent = ps.activeGroup.coverageNote;
              canvas.appendChild(note);
            }
            if (ps.activeGroup.tree.archiveRounds?.length) {
              const archiveWrap = document.createElement('div');
              archiveWrap.className = 'prelim-view prelim-archive-tail';
              const archiveGames = ps.activeGroup.tree.archiveRounds.reduce((n, r) => n + (r.matches?.length || 0), 0);
              archiveWrap.innerHTML = `<section class="prelim-region" data-region="${esc(ps.activeGroup.region)}" data-prelim-archive="true">
                <header class="prelim-region-head"><h3>${esc(tree.archiveLabel || '未挂线档案记录')}</h3><span>${ps.activeGroup.tree.archiveRounds.length} 轮 · ${archiveGames} 局</span></header>
                ${prelimListSections({...ps.activeGroup, rounds:ps.activeGroup.tree.archiveRounds}, data).map(prelimRoundBlock).join('')}
              </section>`;
              canvas.appendChild(archiveWrap);
              archiveWrap.querySelectorAll('[data-player-id]').forEach(el => {
                el.onclick = event => { event.stopPropagation(); if (el.dataset.playerId) window.showPlayer(el.dataset.playerId); };
              });
              archiveWrap.querySelectorAll('.prelim-match').forEach(el => {
                const open = () => {
                  const match = (data.rounds || []).flatMap(r => r.matches).find(x => x.id === el.dataset.matchId);
                  if (match) showMatchDetails(match);
                };
                el.onclick = open;
                el.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } };
              });
            }
            if (!ps.selection && ps.leagues.groups.length) {
              // A league stacks sections vertically. Keep the selected tree's
              // rounds together on their own axis above the standings.
              renderLeagues(data, ps.leagues.groups);
              wrapLeagueKnockout('预选赛晋级树');
              document.body.dataset.competitionView = 'bracket';
            }
            updateLoserToggle();
            renderRoundNav();
            window.GoNumbering?.decorate?.(canvas);
            observeBracketLayout();
            return;
          }
          currentEdges = [];
          svg.innerHTML = '';
          svg.removeAttribute('width'); svg.removeAttribute('height');
          svg.style.width = '0px'; svg.style.height = '0px';
          renderPrelimPanel(ps.selection ? data : ps.nonLeagueData);
          if (!ps.selection && ps.leagues.groups.length) renderLeagues(data, ps.leagues.groups);
          syncViewModeButtons(data);
          updateLoserToggle();
          renderRoundNav();
          return;
        }
        if (currentScope === 'side_event') {
          currentEdges = [];
          canvas.dataset.mainList = 'true';
          svg.innerHTML = '';
          svg.removeAttribute('width'); svg.removeAttribute('height');
          svg.style.width = '0px'; svg.style.height = '0px';
          const sourceSideRounds = M.sourceRoundsForView(data).sideEventRounds || [];
          const sideLabel = sideScopeLabel(data, sourceSideRounds);
          const sideRounds = sourceSideRounds.map(r => ({
            ...r,
            round_name: String(r.round_name || '').replace(/^(?:赛果记录|排位赛)[｜|]\s*/, '') || r.round_name,
          }));
          renderMainMatchList(data, {mainRounds: sideRounds, thirdPlaceRound: null}, {scopeLabel: sideLabel});
          syncViewModeButtons(data);
          updateLoserToggle();
          renderRoundNav();
          window.GoNumbering?.decorate?.(canvas);
          return;
        }
        if (currentScope === 'unclassified') {
          currentEdges = [];
          svg.innerHTML = '';
          svg.removeAttribute('width'); svg.removeAttribute('height');
          svg.style.width = '0px'; svg.style.height = '0px';
          renderPrelimPanel(data);
          syncViewModeButtons(data);
          updateLoserToggle();
          renderRoundNav();
          return;
        }
        // 预选面板与正赛对阵图互斥：切回正赛/切换届次时必须清掉旧面板，
        // 否则它会作为画布的第一个 flex 子项留在左侧，把对阵列挤到右边。
        canvas.querySelectorAll('.prelim-view').forEach(el => el.remove());
        currentEdges = M.bracketEdgesForView(data, currentViewMode, renderFacts(data).view);
        svg.innerHTML = '';
        svg.removeAttribute('width'); svg.removeAttribute('height');
        svg.style.width = '0px'; svg.style.height = '0px';
        syncViewModeButtons(data);

        const foxView = M.foxArchiveDrawView(data);
        const redraw = currentScope === 'main' && data.edition?.draw_policy === 'redraw' ? mainBracketState(data).redraw : null;
        // For completed redraw events with multi-game series, use the same
        // aggregated, validated binary-tree layout as other completed knockouts.
        // The draw-board view still retains the announced game-by-game order.
        const redrawSeriesTree = redraw && currentViewMode !== 'draw' && data.edition?.champion_id
          && redraw.mainRounds.some(round => M.isFinalRound(round) && round.matches.length > 1)
          ? extractRoundsData(data) : null;
        const confirmedRedrawSeriesTree = redrawSeriesTree
          && resolveKnockoutPlan(redrawSeriesTree, data).plan;
        if (confirmedRedrawSeriesTree) {
          canvas.dataset.bracketOrientation = currentOrientation;
          if (currentViewMode === 'wiki') renderWikiBracket(data, redrawSeriesTree, false);
          else renderModernBracket(data, redrawSeriesTree, false);
        } else if (redraw) {
          canvas.dataset.disconnectedDraw = 'true';
          // The draw board is the announced schedule. Bracket views show the
          // same matches placed by their verified advancement relationships.
          currentEdges = currentViewMode === 'draw' ? [] : M.foxArchiveEdges(redraw, {requireWinnerSlot: true});
          if (currentEdges.length) canvas.dataset.redrawTree = 'true';
          canvas.dataset.bracketOrientation = currentOrientation;
          if (currentViewMode === 'draw') renderDrawBoardBracket(data, redraw);
          else if (currentViewMode === 'wiki') renderWikiBracket(data, redraw, false, {disconnected: true});
          else renderModernBracket(data, redraw, false, {disconnected: true});
        } else if (foxView && currentScope === 'main') {
          currentEdges = M.foxArchiveEdges(foxView);
          if (currentViewMode === 'draw') {
            renderDrawBoardBracket(data, foxView);
          } else {
            canvas.dataset.archiveGraph = 'true';
            canvas.dataset.bracketOrientation = currentOrientation;
            if (currentViewMode === 'wiki') renderWikiBracket(data, foxView, false, {archiveGraph: true});
            else renderModernBracket(data, foxView, false, {archiveGraph: true});
          }
        } else if (M.isRelayCompetition(data) && !data.team_competition?.ties?.length) {
          // Archival relay data without board assignments still gets one main list.
          canvas.dataset.mainList = 'true';
          const source = M.sourceRoundsForView(data);
          const rounds = [...source.mainRounds, ...(source.thirdPlaceRound ? [source.thirdPlaceRound] : [])];
          const games = [...new Map(rounds.flatMap(r => r.matches || []).map(g => [g.id, g])).values()];
          renderMainMatchList(data, {mainRounds: [{
            id: '__relay_main_list', round_name: '本赛逐局赛果', round_order: 1,
            source_rounds: rounds, matches: games
          }]}, {scopeLabel: '本赛', continuousRelay: true});
        } else if (M.isTeamCompetition(data, indexList.find(e => e.id === currentEditionId))) {
          renderTeamResults(data);
        } else {
          const eligibility = mainBracketState(data);
          if (eligibility.mode === 'list') {
            currentEdges = [];
            canvas.dataset.mainList = 'true';
            const source = M.sourceRoundsForView(data);
            const historical = M.historicalStreakTable(data, source.mainRounds);
            const listOptions = {collection: eligibility.reason === 'regional_collection', multiEvent: ['asian_games_multi_event','youth_age_group_edition','beijing_mind_sports_games','chinese_multi_sport_edition'].includes(eligibility.reason)};
            if (historical) {
              renderMainMatchList(data, {...source, mainRounds: source.mainRounds.filter(r=>!historical.roundIds.has(r.id))}, listOptions);
              canvas.prepend(renderLadderGroupSection(historical.groups, '\u8fde\u80dc\u9636\u6bb5\u9010\u5c40\u8bb0\u5f55'));
            } else renderMainMatchList(data, source, listOptions);
          } else {
            const view = extractRoundsData(data), leagues = mainLeagues(data);
            if (eligibility.mode === 'league_plus_list') {
              canvas.dataset.mainList = 'substage';
              const leagueIds = new Set(leagues.leagueRounds.flatMap(r => r.matches.map(m => m.id)));
              currentEdges = currentEdges.filter(e => !leagueIds.has(e.sourceId) && !leagueIds.has(e.targetId));
              renderMainMatchList(data, {mainRounds: leagues.rest, thirdPlaceRound: view.thirdPlaceRound}, {substage: true});
              renderLeagues(data, leagues.groups);
            } else {
              const groupDouble = !leagues.groups.length && M.extractGroupDoubleElimination
                ? M.extractGroupDoubleElimination(leagues.rest, data)
                : null;
              if (eligibility.mode === 'group_double_plus_list' && groupDouble) {
                activeGroupDouble = groupDouble;
                canvas.dataset.groupDouble = 'true';
                canvas.dataset.mainList = 'substage';
                currentEdges = currentEdges.filter(e => !groupDouble.matchIds.has(e.sourceId) && !groupDouble.matchIds.has(e.targetId));
                renderMainMatchList(data, {mainRounds: groupDouble.knockoutRounds, thirdPlaceRound: view.thirdPlaceRound}, {substage: true});
                window.GoViewerGroupDouble?.render({
                  stage: groupDouble,
                  canvas,
                  flag: getFlagSvg,
                  showMatch: game => showMatchDetails(M.singleGamePresentation(game), {singleGame: true}),
                  showPlayer: id => window.showPlayer(id),
                  collapsed: collapsedGroupEditions.has(data.edition.id),
                  onToggleCollapse: collapsed => toggleGroupStage(data.edition.id, collapsed),
                });
                const listEl = canvas.querySelector('.main-list-view');
                const groupEl = canvas.querySelector('.group-double-section');
                if (groupEl && listEl && (groupEl.compareDocumentPosition(listEl) & Node.DOCUMENT_POSITION_PRECEDING)) {
                  canvas.appendChild(listEl);
                }
              } else {
                const knockoutView = groupDouble
                  ? {...view, mainRounds: groupDouble.knockoutRounds}
                  : {...view, mainRounds: leagues.rest};
                const leagueIds = new Set(leagues.leagueRounds.flatMap(r => r.matches.map(m => m.id)));
                if (leagues.groups.length) currentEdges = currentEdges.filter(e => !leagueIds.has(e.sourceId) && !leagueIds.has(e.targetId));
                if (groupDouble) {
                  activeGroupDouble = groupDouble;
                  canvas.dataset.groupDouble = 'true';
                  currentEdges = currentEdges.filter(e => !groupDouble.matchIds.has(e.sourceId) && !groupDouble.matchIds.has(e.targetId));
                }
                const renderOpts = groupDouble ? {originMap: groupDouble.qualifierOriginMap} : {};
                if ((currentViewMode === 'draw' || (eligibility.mode === 'draw' && !eligibility.plan)) && canDrawStages(data)) {
                  renderDrawBoardBracket(data, M.foxArchiveDrawView(data) || knockoutView);
                } else {
                  canvas.dataset.bracketOrientation = currentOrientation;
                  if (currentViewMode === 'wiki') renderWikiBracket(data, knockoutView, !groupDouble && leagues.groups.length > 0, renderOpts);
                  else renderModernBracket(data, knockoutView, !groupDouble && leagues.groups.length > 0, renderOpts);
                }
                if (groupDouble) {
                  renderGroupDoubleWithKnockout(data, groupDouble);
                } else if (leagues.groups.length) {
                  wrapLeagueKnockout('淘汰赛与名次赛');
                  renderLeagues(data, leagues.groups);
                  // Details stay outside the knockout layout: their size must not change
                  // the score card or any progression connectors into the final.
                  canvas.append(...canvas.querySelectorAll(':scope > .league-final-games'));
                  syncLeagueFinalGamesWidth();
                }
              }
            }
          }
        }
        const ryuseiRounds = currentScope === 'main' ? extractRoundsData(data).ladderRounds : null;
        if (ryuseiRounds?.length && canvas.querySelector(':scope > .round-col')) renderRyuseiLadderGroups(data, ryuseiRounds);
        updateLoserToggle();
        renderRoundNav();
        window.GoNumbering?.decorate?.(canvas);
        observeBracketLayout();
      }

      function renderRyuseiLadderGroups(data, rounds) {
        const groups = M.ryuseiLadderGroups(data, rounds);
        if (!groups.length) return;
        const columns = [...canvas.querySelectorAll(':scope > .round-col')];
        const playoff = document.createElement('section');
        playoff.className = 'league-knockout ryusei-playoff';
        playoff.setAttribute('aria-label','决胜淘汰赛');
        playoff.append(...columns);
        const heading = groups.length > 1 ? '本赛分组擂台赛' : '本赛连胜晋级';
        const section = renderLadderGroupSection(groups,heading);
        canvas.dataset.ryuseiLadders='true';
        canvas.append(section,playoff);
      }

      function renderLadderGroupSection(groups,heading) {
        const section = document.createElement('section');
        section.className = 'ryusei-ladder-groups';
        section.setAttribute('aria-label',heading);
        section.innerHTML = '<h3 class="ryusei-ladder-title">'+heading+'</h3><div class="ryusei-ladder-grid"></div>';
        const grid = section.querySelector('.ryusei-ladder-grid');
        const gameById = new Map(groups.flatMap(g=>g.games).map(g=>[g.id,g]));
        for (const group of groups) {
          const card = document.createElement('section');
          card.className = 'ryusei-ladder-panel'; card.dataset.ryuseiGroup = group.label;
          const q = group.qualifiers;
          card.innerHTML = `<header class="ryusei-ladder-head"><h4>${esc(group.label)}</h4><span>${group.games.length}局</span></header>`;
          if (!group.steps.length) {
            card.insertAdjacentHTML('beforeend', `<div class="main-list-round">${group.games.map(m=>mainListMatchRow(m)).join('')}</div>`);
          } else {
            const qualHtml = q.length ? `<div class="ryusei-qualifiers">${q.slice().reverse().map(item=>`<span class="ryusei-qualifier ${item.kind}"><small>${item.kind==='survivor'?'最终胜者':item.kind==='extra'?'递补名额':'连胜名额'}</small><strong>${esc(M.participantDisplayName(item.player))}</strong>${item.kind!=='survivor'?`<small>${item.streak}连胜</small>`:''}</span>`).join('')}</div>` : '';
            const relay=window.GoViewerTeam;
            const model=relay.relayStreakModelFromSteps(group.steps);
            const playerBtn=(player, extraClass='', match=null)=>relay.relayPlayerButton(player,extraClass,match);
            const flag=(player,match)=>getFlagSvg(player,match);
            const matchupSide=(player,team,match)=>flag(player,match)+playerBtn(player,'',match);
            const table=relay.renderRelayStreakTable({model, flag, playerBtn, matchupSide, showStage:false, showDate:false, label:group.label+'逐局连胜表'});
            card.insertAdjacentHTML('beforeend',qualHtml+table);
          }
          grid.append(card);
        }
        section.querySelectorAll('[data-player-id]').forEach(el=>el.onclick=ev=>{ev.stopPropagation();window.showPlayer(el.dataset.playerId);});
        section.querySelectorAll('[data-match-id]').forEach(el=>{
          const open=()=>{const m=gameById.get(el.dataset.matchId);if(m)showMatchDetails(m);};
          el.onclick=open;el.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();open();}};
        });
        return section;
      }

      function prelimPartialLabel({items, totalGroups}) {
        return items.length < totalGroups ? `已绘${items.length}组（共${totalGroups}组）` : '';
      }

      function prelimOverviewTitle(batch) {
        const scope = batch.title === '分组预选' ? '' : batch.title + ' · ';
        return scope + (prelimPartialLabel(batch) || `全部${batch.items.length}组`);
      }

      function prelimOverviewButtonLabel(section, batch) {
        if (section.batches.length === 1) return prelimPartialLabel(batch) || `全部${batch.items.length}组`;
        const title = prelimOverviewTitle(batch);
        const prefix = section.title + ' · ';
        return title.startsWith(prefix) ? title.slice(prefix.length) : title;
      }

      function layoutPrelimOverview() {
        const grid = canvas.querySelector('.prelim-overview');
        if (!grid) return;
        const stages = [...grid.querySelectorAll('.prelim-stages')];
        const minWidth = Math.max(...stages.map(s => s.offsetWidth)) + 18;
        const available = viewport.clientWidth - 28;
        const limit = viewport.clientWidth <= 640 ? 1 : twoPrelimColumns || stages.length <= 4 ? 2 : 4;
        const cols = Math.max(1, Math.min(limit, Math.floor(available / (minWidth * PRELIM_MIN_ZOOM))));
        grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
        grid.style.width = Math.max(cols * minWidth, Math.min(available, cols * (minWidth + 75))) + 'px';
        // Do not let the previous overlay hold the canvas at its old size on resize.
        svg.style.width = svg.style.height = '0px';
        if (grid.dataset.viewportWidth !== String(viewport.clientWidth) && !document.body.classList.contains('export-capture')) {
          grid.dataset.viewportWidth = String(viewport.clientWidth);
          frameCurrentView();
        }
      }

      function renderPrelimOverview(batch) {
        const wiki = currentViewMode === 'wiki';
        const grid = document.createElement('div');
        grid.className = 'prelim-overview';
        canvas.dataset.prelimOverview = 'true';
        canvas.dataset.binaryTree = 'true';
        currentEdges = [];
        for (const {group, slots} of batch.items) {
          const panel = document.createElement('section');
          panel.dataset.prelimSection = group.key;
          const winner = group.tree.qualifier;
          panel.innerHTML = `<div class="prelim-group-head"><button type="button">${esc(group.label)}</button>${
            winner ? `<span><strong>${esc(M.participantDisplayName(winner))}</strong> 出线</span>` : ''}</div>`;
          panel.querySelector('button').onclick = () => selectPrelimTree(group.key);
          const stages = document.createElement('div');
          stages.className = 'prelim-stages';
          currentEdges.push(...group.tree.edges);
          slots.forEach((round, i) => {
            const col = document.createElement('div');
            col.className = 'round-col';
            col.setAttribute('aria-label', group.tree.rounds[i].round_name);
            for (const {match, entrant, target, spacer, span} of round) {
              const slot = document.createElement('div');
              slot.className = 'prelim-slot' + (spacer ? ' prelim-spacer' : '') + (span > 1 ? ' prelim-slot-span' : '');
              if (spacer) {
                slot.setAttribute('aria-hidden', 'true');
              } else if (match) {
                const node = wiki ? createWikiMatchTable(match, 0)
                  : createMatchCard(match, false, false, false, null, {finalTitle: group.tree.rounds[i].round_name});
                node.dataset.nextId = group.tree.edges.find(e => e.sourceId === match.id)?.targetId || '';
                slot.append(node);
              } else {
                const id = 'prelim-entry-' + target.id + '-' + entrant.id;
                const entry = document.createElement('div');
                entry.id = (wiki ? 'wiki-match-' : 'match-') + id;
                entry.className = 'prelim-entry';
                entry.innerHTML = `<span data-player-name="${esc(entrant.name_zh)}" data-player-id="${esc(entrant.id)}">${eventPlayerName(entrant, '', target, {fallbackCurrent:false})}</span><small>轮空</small>`;
                slot.append(entry);
                currentEdges.push({sourceId:id, targetId:target.id, kind:'entry', player:entrant.name_zh});
              }
              col.append(slot);
            }
            stages.append(col);
          });
          panel.append(stages);
          grid.append(panel);
        }
        canvas.append(grid);
        layoutPrelimOverview();
      }

      function selectPrelimTree(key) {
        activePrelimSummaryKey = '';
        activePrelimGroupKey = key;
        prelimViewMode = 'tree';
        const data = allData[currentEditionId];
        renderCurrentBracket(data);
        const sum = document.getElementById('boardRoundSummary');
        if (sum) sum.textContent = scopeSummary(data);
        frameCurrentView();
        requestDraw();
      }

      function selectPrelimSummary(sectionKey) {
        activePrelimSummaryKey = sectionKey;
        prelimViewMode = 'tree';
        const data = allData[currentEditionId];
        renderCurrentBracket(data);
        const sum = document.getElementById('boardRoundSummary');
        if (sum) sum.textContent = scopeSummary(data);
        frameCurrentView();
      }

      const PRELIM_SECTION_REGION_LABELS = {
        中国: '中国选拔', 日本: '日本选拔', 韩国: '韩国选拔', 中国台湾: '中国台湾选拔',
        综合预选: '统合预选',
      };
      const PRELIM_SECTION_REGION_FLAGS = {
        中国: 'CHN', 韩国: 'KOR', 日本: 'JPN', 中国台湾: 'TPE',
        韩国业余选拔: 'KOR', 欧洲预选: 'EUR',
      };
      const PRELIM_FAMILY_RE = /^(公开|一般|男子|种子|中老年|元老|女子|U20|世界|业余)(?:组)?(?:第)?([A-Z]|\d+)组$/;

      function prelimRegionFlagHtml(region) {
        const code = PRELIM_SECTION_REGION_FLAGS[region];
        if (!code || !window.GoViewerFlags?.html) return '';
        return window.GoViewerFlags.html(code).replace(/\balt="[^"]*"/, 'alt=""');
      }

      function prelimGroupPhase(group) {
        const parts = String(group?.key || '').split('::');
        return parts.length >= 3 ? parts[1] : '';
      }

      function prelimGroupParticipants(group) {
        const names = new Set();
        for (const round of group.rounds || []) {
          for (const match of round.matches || []) {
            for (const p of M.participants(match)) {
              if (p?.name_zh) names.add(p.name_zh);
            }
          }
        }
        return [...names];
      }

      function buildPrelimDirectory(ps) {
        const familyCounts = new Map();
        const groupInfo = ps.groups.map(group => {
          const phase = prelimGroupPhase(group);
          const match = PRELIM_FAMILY_RE.exec(group.label || '');
          const rawFamily = match ? match[1] : '';
          const family = rawFamily && !(group.region === '韩国业余选拔' && rawFamily === '业余') ? rawFamily : '';
          if (family) {
            const fKey = `${group.region}||${phase}||${family}`;
            familyCounts.set(fKey, (familyCounts.get(fKey) || 0) + 1);
          }
          const batch = ps.overviews.find(b => b.items.some(item => item.group === group)) || null;
          return {group, phase, family, familyMatch: match, batch};
        });

        const sectionMap = new Map();
        for (const info of groupInfo) {
          const {group, phase, family, batch} = info;
          const fKey = `${group.region}||${phase}||${family}`;
          const splitFamily = Boolean(family && (familyCounts.get(fKey) || 0) >= 2);
          const secFamily = splitFamily ? family : '';
          const secKey = `${group.region}||${phase}||${secFamily}`;
          if (!sectionMap.has(secKey)) {
            const baseRegion = PRELIM_SECTION_REGION_LABELS[group.region] || group.region;
            const genericRegion = baseRegion === '预选/复赛';
            const famTitle = secFamily ? (/(?:组|U\d+)$/i.test(secFamily) ? secFamily : secFamily + '组') : '';
            const titleParts = [genericRegion ? '' : baseRegion, phase, famTitle].filter(Boolean);
            sectionMap.set(secKey, {
              key: secKey,
              region: group.region,
              title: titleParts.join(' · ') || '分组预选',
              splitFamily,
              family: secFamily,
              batches: [],
              groups: [],
              hasSummary: false,
            });
          }
          const sec = sectionMap.get(secKey);
          if (batch && !sec.batches.includes(batch)) sec.batches.push(batch);
          const shortLabel = splitFamily && info.familyMatch
            ? (/^\d+$/.test(info.familyMatch[2]) ? `第${info.familyMatch[2]}组` : `${info.familyMatch[2]}组`)
            : (group.label || prelimGroupTitle(group));
          const compactLabel = info.familyMatch
            ? info.familyMatch[2]
            : (/^(?:第)?([A-Z]|\d+)组$/.exec(group.label || '')?.[1] || shortLabel);
          sec.groups.push({group, shortLabel, compactLabel, batch});
        }

        const sections = [...sectionMap.values()];
        for (const sec of sections) {
          sec.hasSummary = !sec.batches.length && sec.groups.filter(x => x.group.tree).length >= 3;
          sec.summaryLabel = sec.groups.some(x => x.group.byRoute && !x.group.sourceGroup) ? '路线总览'
            : sec.groups.some(x => x.group.sourceGroup || x.group.tree?.doublePrelim) ? '分组总览' : '出线总览';
        }
        const stepEntries = [];
        for (const sec of sections) {
          for (const batch of sec.batches) {
            stepEntries.push({type: 'overview', key: batch.key, batch, label: prelimOverviewTitle(batch)});
          }
          if (sec.hasSummary) {
            stepEntries.push({type: 'summary', key: `summary:${sec.key}`, section: sec, label: `${sec.title} · ${sec.summaryLabel}`});
          }
          for (const item of sec.groups) {
            stepEntries.push({type: 'group', key: item.group.key, group: item.group, label: prelimGroupTitle(item.group)});
          }
        }
        return {sections, stepEntries};
      }

      function renderPrelimSummaryGrid(sec) {
        const wrap = document.createElement('div');
        wrap.className = 'prelim-summary-grid';
        const totalGames = sec.groups.reduce((n, x) => n + x.group.games, 0);
        const treeCount = sec.groups.filter(x => x.group.tree).length;
        const head = document.createElement('div');
        head.className = 'prelim-summary-head';
        head.innerHTML = `<h3>${prelimRegionFlagHtml(sec.region)}${esc(sec.title)} · ${sec.summaryLabel}</h3><span>共 ${sec.groups.length} 组 · ${totalGames} 局${sec.groups.some(x => x.group.byRoute && !x.group.sourceGroup) ? " · 路线序号仅供浏览" : ""}</span>`;
        wrap.append(head);

        const cards = document.createElement('div');
        cards.className = 'prelim-summary-cards';
        for (const item of sec.groups) {
          const g = item.group;
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'prelim-summary-card';
          card.dataset.prelimSummaryCard = g.key;
          const qual = document.body.dataset.spoiler === 'hidden' ? null : g.tree?.qualifier;
          const finalRound = g.tree?.rounds?.at(-1);
          const finalMatch = finalRound?.matches?.length === 1 ? finalRound.matches[0] : null;
          let finalNote = '';
          if (finalMatch && qual?.id) {
            const opp = M.participants(finalMatch).find(p => p?.id && p.id !== qual.id);
            const method = M.winnerLabel(finalMatch);
            if (opp?.name_zh) finalNote = `决胜局胜 ${M.participantDisplayName(opp)}${method ? `（${method}）` : ''}`;
          }
          const metaText = `${g.rounds.length}轮 · ${g.games}局`;
          card.innerHTML = `<div class="prelim-summary-card-head"><span class="prelim-summary-card-title">${esc(item.shortLabel)}</span><span class="prelim-summary-card-meta">${esc(metaText)}</span></div>`
            + (qual ? `<div class="prelim-summary-qual"><strong>${esc(M.participantDisplayName(qual))}</strong><span>出线</span></div>` : '')
            + (finalNote ? `<div class="prelim-summary-final">${esc(finalNote)}</div>` : '');
          card.onclick = () => {
            if (g.tree) selectPrelimTree(g.key);
            else {
              activePrelimSummaryKey = '';
              activePrelimListGroupKey = g.key;
              prelimViewMode = 'list';
              const data = allData[currentEditionId];
              renderCurrentBracket(data);
              const sum = document.getElementById('boardRoundSummary');
              if (sum) sum.textContent = scopeSummary(data);
              frameCurrentView();
              requestAnimationFrame(() => scrollToPrelimSection(g.key));
            }
          };
          cards.append(card);
        }
        if (treeCount) wrap.append(cards);
        canvas.append(wrap);
      }

      function scrollToPrelimSection(key) {
        const section = [...canvas.querySelectorAll('.prelim-region')]
          .find(el => el.dataset.prelimSection === key);
        if (!section) return;
        const origin = viewport.getBoundingClientRect(), target = section.getBoundingClientRect();
        viewport.scrollTo({
          left: viewport.scrollLeft + target.left - origin.left - 12,
          top: viewport.scrollTop + target.top - origin.top - 12,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        });
      }

      function alignPrelimPickerPanel(menu) {
        const panel = menu.querySelector('.prelim-picker-panel');
        if (!panel) return;
        panel.style.left = '';
        panel.style.right = '';
        if (window.matchMedia('(max-width: 760px)').matches) return;
        const rect = panel.getBoundingClientRect();
        const pad = 12;
        if (menu.classList.contains('is-align-right')) {
          if (rect.left < pad) {
            panel.style.right = `${Math.round(rect.left - pad)}px`;
          }
        } else if (rect.right > window.innerWidth - pad) {
          const shift = rect.right - (window.innerWidth - pad);
          const menuLeft = menu.getBoundingClientRect().left;
          const clampedShift = Math.min(shift, Math.max(0, menuLeft - pad));
          panel.style.left = `${-Math.round(clampedShift)}px`;
        }
      }

      function createPrelimPickerMenu({ps, sections, inTreeMode, activeListGroup, alignRight, triggerHtml, triggerTitle, useDirAttrs, onPickOverview, onPickSummary, onPickGroup}) {
        const menu = document.createElement('details');
        menu.className = 'prelim-picker-menu' + (alignRight ? ' is-align-right' : '');
        menu.id = 'prelimPickerMenu';

        const summary = document.createElement('summary');
        summary.className = 'btn view-tool-btn prelim-picker-trigger';
        summary.setAttribute('aria-haspopup', 'true');
        summary.innerHTML = triggerHtml;
        summary.title = triggerTitle;
        menu.append(summary);

        const panel = document.createElement('div');
        panel.className = 'prelim-picker-panel';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', '预选赛分组目录');

        const searchable = ps.groups.length >= 5;
        const head = document.createElement('div');
        head.className = 'prelim-picker-head';
        let searchInput = null;
        let clearSearchBtn = null;
        if (searchable) {
          const searchBox = document.createElement('div');
          searchBox.className = 'prelim-picker-search';
          searchBox.innerHTML = window.GoViewerIcons?.svg('search', {size: 14, className: 'prelim-picker-search-icon'}) || '';
          searchInput = document.createElement('input');
          searchInput.type = 'search';
          searchInput.className = 'prelim-picker-input';
          searchInput.autocomplete = 'off';
          searchInput.setAttribute('aria-label', '筛选预选赛分组或棋手');
          searchInput.placeholder = document.body.dataset.spoiler === 'hidden'
            ? '筛选赛区或组别'
            : '筛选赛区、组别或棋手';
          clearSearchBtn = document.createElement('button');
          clearSearchBtn.type = 'button';
          clearSearchBtn.className = 'prelim-picker-clear';
          clearSearchBtn.setAttribute('aria-label', '清空筛选');
          clearSearchBtn.hidden = true;
          clearSearchBtn.innerHTML = window.GoViewerIcons?.svg('x', {size: 13}) || '×';
          searchBox.append(searchInput, clearSearchBtn);
          head.append(searchBox);
        } else {
          const heading = document.createElement('span');
          heading.className = 'prelim-picker-head-title';
          heading.textContent = '预选赛分组';
          head.append(heading);
        }
        const metaCount = document.createElement('span');
        metaCount.className = 'prelim-picker-count';
        metaCount.textContent = `${ps.groups.length} 组`;
        head.append(metaCount);
        panel.append(head);

        const body = document.createElement('div');
        body.className = 'prelim-picker-body';
        panel.append(body);

        const participantIndex = new Map();
        const getParticipants = group => {
          if (!participantIndex.has(group.key)) participantIndex.set(group.key, prelimGroupParticipants(group));
          return participantIndex.get(group.key);
        };

        const renderDirectoryBody = queryText => {
          const q = String(queryText || '').trim().toLowerCase();
          const spoilerHidden = document.body.dataset.spoiler === 'hidden';
          body.replaceChildren();
          let renderedCount = 0;

          for (const sec of sections) {
            const matched = [];
            for (const item of sec.groups) {
              const g = item.group;
              if (!q) {
                matched.push({item, matchedPlayer: ''});
                continue;
              }
              const titleHay = `${sec.title} ${prelimGroupTitle(g)} ${item.shortLabel}`.toLowerCase();
              if (titleHay.includes(q)) {
                matched.push({item, matchedPlayer: ''});
                continue;
              }
              const roundHit = g.rounds.find(r => String(r.round_name || '').toLowerCase().includes(q));
              if (roundHit) {
                matched.push({item, matchedRound: roundHit.round_name});
                continue;
              }
              if (!spoilerHidden) {
                const qual = g.tree?.qualifier?.name_zh || '';
                if (qual && qual.toLowerCase().includes(q)) {
                  matched.push({item, matchedPlayer: ''});
                  continue;
                }
                const hitPlayer = getParticipants(g).find(name => name.toLowerCase().includes(q));
                if (hitPlayer) {
                  matched.push({item, matchedPlayer: hitPlayer});
                }
              }
            }
            if (!matched.length) continue;

            const isSingleRegion = !q && sec.groups.length === 1 && !sec.batches.length && !sec.groups[0].group.label;
            const secEl = document.createElement('section');
            secEl.className = 'prelim-picker-section' + (isSingleRegion ? ' is-single-region' : '');

            if (!isSingleRegion) {
              const secHead = document.createElement('div');
              secHead.className = 'prelim-picker-section-head';
              const secTitle = document.createElement('div');
              secTitle.className = 'prelim-picker-section-title';
              secTitle.innerHTML = `${prelimRegionFlagHtml(sec.region)}<span>${esc(sec.title)}</span>${sec.groups.length > 1 ? `<span class="prelim-picker-section-count">${sec.groups.length}组</span>` : ''}`;
              secHead.append(secTitle);

              if (!q && ps.hasTrees && (sec.batches.length || sec.hasSummary)) {
                const batchBar = document.createElement('div');
                batchBar.className = 'prelim-picker-overviews';
                for (const batch of sec.batches) {
                  const ovBtn = document.createElement('button');
                  ovBtn.type = 'button';
                  const isOvActive = inTreeMode && !activePrelimSummaryKey && ps.overview?.key === batch.key;
                  ovBtn.className = 'prelim-picker-overview' + (isOvActive ? ' active' : '');
                  if (useDirAttrs) ovBtn.dataset.prelimDirOverview = batch.key;
                  else ovBtn.dataset.prelimOverview = batch.key;
                  ovBtn.setAttribute('aria-pressed', String(isOvActive));
                  ovBtn.title = prelimOverviewTitle(batch);
                  ovBtn.setAttribute('aria-label', prelimOverviewTitle(batch));
                  ovBtn.textContent = prelimOverviewButtonLabel(sec, batch);
                  ovBtn.onclick = () => {
                    menu.open = false;
                    onPickOverview(batch.key);
                  };
                  batchBar.append(ovBtn);
                }
                if (sec.hasSummary) {
                  const sumBtn = document.createElement('button');
                  sumBtn.type = 'button';
                  const isSumActive = inTreeMode && activePrelimSummaryKey === sec.key;
                  sumBtn.className = 'prelim-picker-overview' + (isSumActive ? ' active' : '');
                  if (useDirAttrs) sumBtn.dataset.prelimDirSummary = sec.key;
                  else sumBtn.dataset.prelimSummary = sec.key;
                  sumBtn.setAttribute('aria-pressed', String(isSumActive));
                  sumBtn.textContent = sec.summaryLabel;
                  sumBtn.onclick = () => {
                    menu.open = false;
                    onPickSummary(sec.key);
                  };
                  batchBar.append(sumBtn);
                }
                secHead.append(batchBar);
              }
              secEl.append(secHead);
            }

            const grid = document.createElement('div');
            grid.className = 'prelim-picker-grid' + (isSingleRegion ? ' is-single' : '');
            for (const {item, matchedPlayer, matchedRound} of matched) {
              const g = item.group;
              const btn = document.createElement('button');
              btn.type = 'button';
              const isActive = inTreeMode
                ? (!activePrelimSummaryKey && !ps.overview && g.key === ps.activeGroup?.key)
                : g === activeListGroup;
              btn.className = 'prelim-picker-item' + (isSingleRegion ? ' is-single' : '') + (!g.tree && ps.hasTrees ? ' is-list-only' : '') + (isActive ? ' active' : '');
              if (useDirAttrs) btn.dataset.prelimDirGroup = g.key;
              else btn.dataset.prelimGroup = g.key;
              btn.setAttribute('aria-pressed', String(isActive));
              btn.setAttribute('aria-label', prelimGroupTitle(g));

              const advanceOnlyCount = g.rounds.flatMap(r => r.matches || []).filter(M.isAdvancementOnly).length;
              const countText = !g.tree && ps.hasTrees ? `列表 · ${g.games}局` : `${g.games}局`;
              const qualText = !spoilerHidden && !g.namedByWinner && g.tree?.qualifier?.name_zh ? `${g.tree.qualifier.name_zh} 出线` : '';
              const subNote = matchedRound || (matchedPlayer ? `含 ${matchedPlayer}` : qualText)
                || (advanceOnlyCount ? `${advanceOnlyCount}场仅确认晋级` : '');

              if (isSingleRegion) {
                btn.innerHTML = `<span class="prelim-picker-item-title">${prelimRegionFlagHtml(sec.region)}<span>${esc(prelimGroupTitle(g))}</span></span><span class="prelim-picker-item-tail">${subNote ? `<span class="prelim-picker-sub">${esc(subNote)}</span>` : ''}<span class="prelim-picker-item-meta">${esc(countText)}</span></span>`;
              } else {
                btn.innerHTML = `<span class="prelim-picker-item-head"><span class="prelim-picker-item-title">${esc(item.shortLabel)}</span><span class="prelim-picker-item-meta">${esc(countText)}</span></span>${subNote ? `<span class="prelim-picker-sub">${esc(subNote)}</span>` : ''}`;
              }
              btn.onclick = () => {
                menu.open = false;
                onPickGroup(g);
              };
              grid.append(btn);
              renderedCount++;
            }
            secEl.append(grid);
            body.append(secEl);
          }

          if (!renderedCount) {
            const empty = document.createElement('div');
            empty.className = 'prelim-picker-empty';
            empty.textContent = '未找到匹配的预选赛分组';
            body.append(empty);
          }
        };

        renderDirectoryBody('');

        if (searchInput) {
          searchInput.addEventListener('input', () => {
            if (clearSearchBtn) clearSearchBtn.hidden = !searchInput.value;
            renderDirectoryBody(searchInput.value);
          });
          searchInput.addEventListener('keydown', event => {
            // Let the IME commit/cancel without triggering menu or document shortcuts.
            if (event.isComposing || event.keyCode === 229) {
              event.stopPropagation();
              return;
            }
            if (event.key === 'Escape') {
              event.stopPropagation();
              if (searchInput.value) {
                searchInput.value = '';
                if (clearSearchBtn) clearSearchBtn.hidden = true;
                renderDirectoryBody('');
              } else {
                menu.open = false;
                summary.focus();
              }
            } else if (event.key === 'Enter') {
              event.preventDefault();
              const first = body.querySelector('.prelim-picker-item, .prelim-picker-overview');
              if (first) first.click();
            }
          });
          if (clearSearchBtn) {
            clearSearchBtn.onclick = () => {
              searchInput.value = '';
              clearSearchBtn.hidden = true;
              renderDirectoryBody('');
              searchInput.focus();
            };
          }
        }

        menu.addEventListener('toggle', () => {
          if (!menu.open) return;
          const settingsMenu = document.getElementById('displaySettingsMenu');
          if (settingsMenu?.open) settingsMenu.open = false;
          const localMenuEl = document.getElementById('workspaceLocalMenu');
          if (localMenuEl?.open) localMenuEl.open = false;
          if (searchInput) {
            searchInput.placeholder = document.body.dataset.spoiler === 'hidden'
              ? '筛选赛区或组别'
              : '筛选赛区、组别或棋手';
          }
          alignPrelimPickerPanel(menu);
          const activeItem = body.querySelector('.prelim-picker-item.active, .prelim-picker-overview.active');
          activeItem?.scrollIntoView({block: 'nearest'});
        });

        menu.append(panel);
        return menu;
      }

      // Scroll only the affected strip, never the bracket or the page.
      const prelimStripObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
        for (const {target} of entries) {
          const active = target.querySelector('.active');
          if (!active || target.scrollWidth <= target.clientWidth) continue;
          const strip = target.getBoundingClientRect();
          const item = active.getBoundingClientRect();
          if (item.left < strip.left || item.right > strip.right) {
            target.scrollLeft += item.left - strip.left - Math.max(0, (strip.width - item.width) / 2);
          }
        }
      }) : null;

      function renderRoundNav() {
        prelimStripObserver?.disconnect();
        if (currentScope==='main' && canvas.dataset.multiSportProject) return;
        const nav = document.getElementById('bracketRoundNav');
        const subbar = document.getElementById('prelimSubbar');
        const clearSubbar = () => {
          if (!subbar) return;
          subbar.hidden = true;
          subbar.replaceChildren();
        };
        const data = allData[currentEditionId];
        if (currentScope === 'prelim' && data) {
          const ps = resolvePrelimTreeState(data);
          if (ps.hasTrees || ps.groups.length > 1) {
            nav.replaceChildren();
            clearSubbar();
            const isMobilePrelim = window.matchMedia('(max-width: 760px)').matches;
            const refreshPrelimView = () => {
              const sum = document.getElementById('boardRoundSummary');
              renderCurrentBracket(data);
              if (sum) sum.textContent = scopeSummary(data);
              frameCurrentView();
              if (canvas.dataset.prelimTree === 'true' && !canvas.dataset.prelimSummary) requestDraw();
            };

            if (ps.hasTrees) {
              nav.hidden = false;
              const modeWrap = document.createElement('div');
              modeWrap.className = 'prelim-mode-tabs';
              modeWrap.setAttribute('role', 'group');
              modeWrap.setAttribute('aria-label', '预选展示方式');
              const modes = [['tree', '晋级树'], ['list', '列表']];
              if (ps.selection) modes.splice(1, 0, ['selection', ps.leagues.groups[0].label.includes('先期') ? '中国先期对阵表' : '中国选拔对阵表']);
              for (const [mode, label] of modes) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'round-chip prelim-mode-chip' + (prelimViewMode === mode ? ' active' : '');
                btn.dataset.prelimMode = mode;
                btn.setAttribute('aria-pressed', String(prelimViewMode === mode));
                btn.textContent = label;
                btn.onclick = () => {
                  if (prelimViewMode === mode) return;
                  activePrelimListGroupKey = '';
                  if (mode !== 'tree') activePrelimSummaryKey = '';
                  prelimViewMode = mode;
                  refreshPrelimView();
                };
                modeWrap.append(btn);
              }
              nav.append(modeWrap);
            } else {
              nav.hidden = !isMobilePrelim;
            }

            const {sections, stepEntries} = buildPrelimDirectory(ps);
            const inTreeMode = ps.hasTrees && prelimViewMode === 'tree';
            const activeListGroup = (!ps.hasTrees || prelimViewMode === 'list')
              ? ps.groups.find(g => g.key === activePrelimListGroupKey) : null;
            const pickGroup = group => {
              activePrelimSummaryKey = '';
              if (group.tree) {
                selectPrelimTree(group.key);
              } else {
                activePrelimListGroupKey = group.key;
                if (ps.hasTrees && prelimViewMode !== 'list') {
                  prelimViewMode = 'list';
                  refreshPrelimView();
                } else {
                  renderRoundNav();
                }
                requestAnimationFrame(() => scrollToPrelimSection(group.key));
              }
            };

            // 移动端：方案 B（单行级联目录 + 上/下一组）
            if (isMobilePrelim || !subbar) {
              nav.hidden = false;
              nav.classList.add('is-prelim-picker');
              if (ps.hasTrees) {
                const sep = document.createElement('span');
                sep.className = 'prelim-nav-sep';
                sep.setAttribute('aria-hidden', 'true');
                nav.append(sep);
              }

              const activeSummarySec = activePrelimSummaryKey
                ? sections.find(s => s.key === activePrelimSummaryKey && s.hasSummary) : null;
              const activeKey = inTreeMode
                ? (activeSummarySec ? `summary:${activeSummarySec.key}` : (ps.overview ? ps.overview.key : ps.activeGroup?.key || ''))
                : activeListGroup?.key;

              const navigateEntry = entry => {
                if (!entry) return;
                if (entry.type === 'overview') selectPrelimTree(entry.key);
                else if (entry.type === 'summary') selectPrelimSummary(entry.section.key);
                else pickGroup(entry.group);
              };

              const picker = document.createElement('div');
              picker.className = 'prelim-picker';

              const stepList = ps.hasTrees ? stepEntries : stepEntries.filter(e => e.type === 'group');
              const curIdx = activeKey ? stepList.findIndex(e => e.key === activeKey) : -1;
              const showSteppers = stepList.length > 1;
              const makeStepBtn = (dir, iconName, label) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'btn view-tool-btn prelim-step-btn';
                btn.setAttribute('aria-label', label);
                btn.title = label;
                btn.disabled = dir < 0 ? curIdx <= 0
                  : (curIdx < 0 && ps.hasTrees) || curIdx >= stepList.length - 1;
                btn.innerHTML = window.GoViewerIcons?.svg(iconName, {size: 14}) || (dir < 0 ? '‹' : '›');
                btn.onclick = () => {
                  const nextIdx = curIdx < 0 ? 0 : curIdx + dir;
                  if (nextIdx >= 0 && nextIdx < stepList.length) navigateEntry(stepList[nextIdx]);
                };
                return btn;
              };

              if (showSteppers) picker.append(makeStepBtn(-1, 'chevron-left', '上一组'));

              const activeRegion = inTreeMode
                ? (activeSummarySec?.region || ps.overview?.items?.[0]?.group?.region || ps.activeGroup?.region || '')
                : activeListGroup?.region;
              const triggerText = inTreeMode
                ? (activeSummarySec ? `${activeSummarySec.title} · ${activeSummarySec.summaryLabel}`
                  : ps.overview ? prelimOverviewTitle(ps.overview)
                  : (ps.activeGroup ? prelimGroupTitle(ps.activeGroup) : `预选分组 · ${ps.groups.length}组`))
                : (activeListGroup ? prelimGroupTitle(activeListGroup) : `预选分组 · ${ps.groups.length}组`);
              const caretHtml = window.GoViewerIcons?.svg('chevron-down', {size: 14, className: 'prelim-picker-caret'}) || '';
              const menu = createPrelimPickerMenu({
                ps, sections, inTreeMode, activeListGroup, alignRight: false, useDirAttrs: false,
                triggerHtml: `${prelimRegionFlagHtml(activeRegion)}<span class="prelim-picker-label">${esc(triggerText)}</span>${caretHtml}`,
                triggerTitle: triggerText,
                onPickOverview: key => selectPrelimTree(key),
                onPickSummary: key => selectPrelimSummary(key),
                onPickGroup: pickGroup,
              });
              picker.append(menu);
              if (showSteppers) picker.append(makeStepBtn(1, 'chevron-right', '下一组'));
              nav.append(picker);
              return;
            }

            // 桌面端：方案 A+（主工具栏保持精简，独立预选子栏展示一级赛区 + 二级小组 + 右侧全部组别快选目录）
            nav.classList.remove('is-prelim-picker');
            subbar.hidden = false;

            const activeSummarySec = activePrelimSummaryKey
              ? sections.find(s => s.key === activePrelimSummaryKey && s.hasSummary) : null;
            const activeSec = activeSummarySec
              || (inTreeMode && ps.overview && sections.find(s => s.batches.includes(ps.overview)))
              || (inTreeMode && ps.activeGroup && sections.find(s => s.groups.some(x => x.group.key === ps.activeGroup.key)))
              || (activeListGroup && sections.find(s => s.groups.some(x => x.group === activeListGroup)))
              || sections[0];

            // 1. 一级赛区/类别页签
            const regionsWrap = document.createElement('div');
            regionsWrap.className = 'prelim-subbar-regions';
            regionsWrap.setAttribute('role', 'tablist');
            regionsWrap.setAttribute('aria-label', '预选赛区与组别大类');
            for (const sec of sections) {
              const isSecActive = sec === activeSec && (inTreeMode || !ps.hasTrees || Boolean(activeListGroup));
              const tab = document.createElement('button');
              tab.type = 'button';
              tab.className = 'prelim-region-tab' + (isSecActive ? ' active' : '');
              tab.dataset.prelimRegionTab = sec.key;
              if (sec.groups.length === 1 && !sec.batches.length) {
                tab.dataset.prelimGroup = sec.groups[0].group.key;
              }
              tab.setAttribute('aria-pressed', String(isSecActive));
              tab.innerHTML = `${prelimRegionFlagHtml(sec.region)}<span>${esc(sec.title)}</span>${sec.groups.length > 1 ? `<span class="prelim-region-count">${sec.groups.length}</span>` : ''}`;
              tab.onclick = () => {
                if (ps.hasTrees && sec.batches.length) {
                  selectPrelimTree(sec.batches[0].key);
                } else {
                  const firstTree = sec.groups.find(x => x.group.tree);
                  if (firstTree) selectPrelimTree(firstTree.group.key);
                  else if (sec.groups[0]) pickGroup(sec.groups[0].group);
                }
              };
              regionsWrap.append(tab);
            }
            subbar.append(regionsWrap);
            prelimStripObserver?.observe(regionsWrap);

            // 2. 分隔线 + 二级小组条
            if (activeSec) {
              const sep = document.createElement('span');
              sep.className = 'prelim-nav-sep';
              sep.setAttribute('aria-hidden', 'true');
              subbar.append(sep);

              const groupsWrap = document.createElement('div');
              groupsWrap.className = 'prelim-subbar-groups';

              if (activeSec.groups.length === 1 && !activeSec.batches.length) {
                const g = activeSec.groups[0].group;
                const meta = document.createElement('div');
                meta.className = 'prelim-subbar-single-meta';
                const qual = document.body.dataset.spoiler !== 'hidden' && !g.namedByWinner && g.tree?.qualifier?.name_zh ? g.tree.qualifier.name_zh : '';
                meta.innerHTML = `<span>${g.rounds.length}轮 · ${g.games}局</span>${qual ? `<span class="prelim-subbar-qualifier">· <strong>${esc(qual)}</strong> 出线</span>` : ''}`;
                groupsWrap.append(meta);
              } else {
                const compactNumbers = activeSec.groups.length >= 10;
                if (ps.hasTrees) {
                  for (const batch of activeSec.batches) {
                    const ovBtn = document.createElement('button');
                    ovBtn.type = 'button';
                    const isOvActive = inTreeMode && !activePrelimSummaryKey && ps.overview?.key === batch.key;
                    ovBtn.className = 'prelim-subbar-chip' + (isOvActive ? ' active' : '');
                    ovBtn.dataset.prelimOverview = batch.key;
                    ovBtn.setAttribute('aria-pressed', String(isOvActive));
                    ovBtn.title = prelimOverviewTitle(batch);
                    ovBtn.setAttribute('aria-label', prelimOverviewTitle(batch));
                    ovBtn.textContent = prelimOverviewButtonLabel(activeSec, batch);
                    ovBtn.onclick = () => selectPrelimTree(batch.key);
                    groupsWrap.append(ovBtn);
                  }
                  if (activeSec.hasSummary) {
                    const sumBtn = document.createElement('button');
                    sumBtn.type = 'button';
                    const isSumActive = inTreeMode && activePrelimSummaryKey === activeSec.key;
                    sumBtn.className = 'prelim-subbar-chip' + (isSumActive ? ' active' : '');
                    sumBtn.dataset.prelimSummary = activeSec.key;
                    sumBtn.setAttribute('aria-pressed', String(isSumActive));
                    sumBtn.textContent = activeSec.summaryLabel;
                    sumBtn.onclick = () => selectPrelimSummary(activeSec.key);
                    groupsWrap.append(sumBtn);
                  }
                }
                const spoilerHidden = document.body.dataset.spoiler === 'hidden';
                for (const item of activeSec.groups) {
                  const g = item.group;
                  const chip = document.createElement('button');
                  chip.type = 'button';
                  const isGrpActive = inTreeMode
                    ? (!activePrelimSummaryKey && !ps.overview && g.key === ps.activeGroup?.key)
                    : g === activeListGroup;
                  chip.className = 'prelim-subbar-chip' + (compactNumbers ? ' is-compact' : '') + (!g.tree && ps.hasTrees ? ' is-list-only' : '') + (isGrpActive ? ' active' : '');
                  chip.dataset.prelimGroup = g.key;
                  chip.setAttribute('aria-pressed', String(isGrpActive));
                  chip.setAttribute('aria-label', prelimGroupTitle(g));
                  const qual = !spoilerHidden && !g.namedByWinner && g.tree?.qualifier?.name_zh ? ` · ${g.tree.qualifier.name_zh} 出线` : '';
                  chip.title = `${prelimGroupTitle(g)}${qual}（${g.games}局）`;
                  chip.textContent = compactNumbers ? item.compactLabel : item.shortLabel;
                  chip.onclick = () => pickGroup(g);
                  groupsWrap.append(chip);
                }
                if (inTreeMode && !activePrelimSummaryKey && ps.overview && ps.overview.items.length > 4) {
                  const colBtn = document.createElement('button');
                  colBtn.type = 'button';
                  colBtn.className = 'btn view-tool-btn prelim-columns' + (twoPrelimColumns ? ' is-active' : '');
                  colBtn.setAttribute('aria-pressed', String(twoPrelimColumns));
                  colBtn.textContent = twoPrelimColumns ? '自动排布' : '每行两组';
                  colBtn.onclick = () => {
                    twoPrelimColumns = !twoPrelimColumns;
                    selectPrelimTree(ps.overview.key);
                  };
                  groupsWrap.append(colBtn);
                }
              }
              subbar.append(groupsWrap);
              prelimStripObserver?.observe(groupsWrap);
            }

            // 3. 右侧 A+ 快捷目录选单
            if (ps.groups.length > 1) {
              const actions = document.createElement('div');
              actions.className = 'prelim-subbar-actions';
              const caretHtml = window.GoViewerIcons?.svg('chevron-down', {size: 14, className: 'prelim-picker-caret'}) || '';
              const dirLabel = ps.groups.length >= 10 ? '快速找组' : '全部组别';
              const menu = createPrelimPickerMenu({
                ps, sections, inTreeMode, activeListGroup, alignRight: true, useDirAttrs: true,
                triggerHtml: `<span>${dirLabel}</span>${caretHtml}`,
                triggerTitle: '打开预选赛全部分组目录与棋手筛选',
                onPickOverview: key => selectPrelimTree(key),
                onPickSummary: key => selectPrelimSummary(key),
                onPickGroup: pickGroup,
              });
              actions.append(menu);
              subbar.append(actions);
            }
            return;
          }
        }
        nav.classList.remove('is-prelim-picker');
        clearSubbar();
        // 预选按组别分节时，跳转按钮按「组」组织：轮标题只写「第1轮」，按钮若只取轮标题
        // 会得到一串同名按钮；这里为每个组只出一个按钮，文字用组名。
        const seenGroups = new Set();
        const targets = [];
        const groupSection = canvas.querySelector('.group-double-section');
        if (groupSection) {
          const groupTitle = groupSection.querySelector('.group-double-title');
          if (groupTitle) targets.push({section: groupSection, label: groupTitle});
        }
        for (const section of canvas.querySelectorAll('.round-col, .draw-stage-row, .prelim-round, .main-list-round')) {
          const group = section.classList.contains('prelim-round')
            ? section.closest('.prelim-region[data-group]') : null;
          if (group) {
            if (seenGroups.has(group)) continue;
            seenGroups.add(group);
            const heading = group.querySelector('.prelim-region-head h3');
            if (heading) targets.push({section: group, label: heading});
            continue;
          }
          const label = section.querySelector('.wiki-round-pill, .round-title, .draw-plaque-round, .prelim-round-head h4, .main-list-round-head h4');
          if (label) targets.push({section, label});
        }
        nav.replaceChildren();
        nav.hidden = targets.length < 2;
        if (nav.hidden) return;
        for (const {section, label} of targets) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'round-chip';
          const cleanLabel = label.cloneNode(true);
          cleanLabel.querySelectorAll('.numbering-badge, .round-step').forEach(el => el.remove());
          button.textContent = cleanLabel.textContent.trim();
          const numBadge = label.querySelector('.numbering-round');
          if (numBadge) button.title = numBadge.textContent.trim();
          button.onclick = () => {
            const final = section.querySelector('.wiki-finals-node, .finals-container, .draw-final-unit, .wiki-col-finals .wiki-match-table');
            if (final) return scrollToBracketTarget(final, true);
            const first = section.querySelector('.wiki-r1-block-table, .wiki-match-table, .series-node, .match-card');
            // Keep the heading when the opening game fits below it.
            const header = section.getBoundingClientRect(), game = first?.getBoundingClientRect();
            const distant = game && (game.bottom - header.top > viewport.clientHeight - 24 ||
              game.right - header.left > viewport.clientWidth - 24);
            scrollToBracketTarget(distant ? first : section);
          };
          nav.append(button);
        }
      }

      function setGameDates(enabled) {
        showGameDates = enabled;
        document.getElementById('settingShowGameDates').checked = enabled;
        try { localStorage.setItem('go.bracket.dates', enabled ? 'on' : 'off'); } catch {}
        const table = canvas.querySelector('.league-table-scroll');
        const restoreFocus = document.activeElement?.matches('[data-league-dates]');
        const position = table && {left: table.scrollLeft, top: table.scrollTop};
        if (allData[currentEditionId]) renderCurrentBracket(allData[currentEditionId]);
        if (restoreFocus) canvas.querySelector('[data-league-dates]')?.focus({preventScroll: true});
        if (position) canvas.querySelector('.league-table-scroll')?.scrollTo(position);
        requestDraw();
      }

      function wrapLeagueKnockout(label) {
        const columns = [...canvas.querySelectorAll(':scope > .round-col:not(.league-results)')];
        if (!columns.length) return;
        const knockout = document.createElement('section');
        knockout.className = 'league-knockout';
        knockout.setAttribute('aria-label', label);
        columns[0].before(knockout);
        knockout.append(...columns);
      }

      function renderLeagues(data, groups) {
        canvas.dataset.league = 'true';
        document.body.dataset.competitionView = 'league';
        window.GoViewerLeague.render({data, groups, canvas, scope: currentScope, onDraw: requestDraw,
          showGameDates, onDatesChange: setGameDates,
          showPlayer: id => window.showPlayer(id),
          showMatch: game => showMatchDetails(M.singleGamePresentation(game), {singleGame: true})});
      }

      function detachLeagueFinalGames(summary) {
        const games = summary.querySelector(':scope > .series-games-horizontal');
        if (!games) return;
        games.id = 'leagueFinalGames';
        games.setAttribute('aria-label', '决赛逐局');
        games.classList.add('league-final-games');
        summary.querySelector('.series-toggle')?.setAttribute('aria-controls', games.id);
        canvas.append(games);
      }

      function syncLeagueFinalGamesWidth() {
        if (document.body.classList.contains('export-capture')) return;
        const games = canvas.querySelector(':scope > .league-final-games');
        const league = games && canvas.querySelector(':scope > .league-results');
        if (!league) return;
        const style = getComputedStyle(canvas);
        const zoom = canvas.getBoundingClientRect().width / canvas.offsetWidth || 1;
        const cap = viewport.clientWidth / zoom - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const table = league.querySelector('.league-table');
        const tableViewport = table?.closest('.league-table-scroll');
        const matrixWidth = table && tableViewport
          ? Math.min(table.getBoundingClientRect().width / zoom, tableViewport.clientWidth)
          : league.offsetWidth;
        const width = Math.max(1, Math.floor(Math.min(matrixWidth, cap))) + 'px';
        if (games.style.width !== width) games.style.width = width;
      }

      function renderTeamResults(data) {
        currentEdges = [];
        window.GoViewerTeam.render({data, canvas, mode: currentViewMode, flag: getFlagSvg,
          wikiGame: createWikiMatchTable, modernGame: createMatchCard,
          onDraw: () => { syncExportLabel(); requestDraw(); },
          showPlayer: id => window.showPlayer(id),
          showMatch: game => showMatchDetails(M.singleGamePresentation(game), {singleGame: true})});
      }

      // ----------------------------------------------------
      // Scope B: Preliminary rounds (CWI import), grouped by region.
      // 不与正赛对阵图混排：预选赛用独立的分组列表面板。
      // ----------------------------------------------------
      function prelimMatchRow(m) {
        const parts = M.participants(m);
        const winId = m.winner?.id || m.winner_id || '';
        // 胜方在前、负方在后，顺序与正赛对局行一致：棋手 | 执色 | 胜法。
        const winIndex = winId ? parts.findIndex(p => p.id === winId) : -1;
        const winner = winIndex >= 0 ? parts[winIndex] : (m.winner?.id ? m.winner : (parts[0] || {}));
        let loser = winIndex >= 0 ? parts[winIndex === 0 ? 1 : 0] : null;
        if (!loser) loser = parts.find(p => p !== winner && (p.id || p.name_zh)) || {};
        const winnerColor = winId
          ? (m.black_player_id === winId ? 'black' : m.white_player_id === winId ? 'white' : '')
          : (m.black_player_id ? 'black' : '');
        const loserColor = winnerColor === 'black' ? (m.white_player_id ? 'white' : '')
          : winnerColor === 'white' ? (m.black_player_id ? 'black' : '') : '';
        const method = winId ? (M.winnerLabel(m) || '胜') : M.matchResult(m);
        const date = m.date ? esc(M.dateLabel(m.date)) : '<span class="is-empty">—</span>';
        const playerCell = (p, won, lost = false) => {
          if (!p.id && !p.name_zh) return '<span class="prelim-player is-empty">对手待定</span>';
          const displayName = M.participantDisplayName(p) || p.id;
          const label = `${p.id ? getFlagSvg(p, m) : ''}<span class="prelim-player-name" title="${esc(displayName)}">${esc(displayName)}${M.matchRankHtml(m, p, 'games')}</span>`;
          const cls = won ? ' is-winner' : (lost ? ' is-loser' : '');
          return p.id && !p.event_only
            ? `<button type="button" class="prelim-player${cls}" data-player-id="${esc(p.id)}">${label}</button>`
            : `<span class="prelim-player${cls}">${label}</span>`;
        };
        const colorCell = color => color
          ? `<span class="prelim-color" title="执${color === 'black' ? '黑' : '白'}" aria-label="执${color === 'black' ? '黑' : '白'}"><i class="stone-icon stone-${color}" aria-hidden="true"></i></span>`
          : '<span class="prelim-color is-empty" title="黑白未知" aria-label="黑白未知"><span aria-hidden="true">—</span></span>';
        const noColor = !winnerColor && !loserColor;
        const isDecided = Boolean(winId);
        return `<div class="prelim-match${noColor ? ' prelim-match-nocolor' : ''}" data-match-id="${esc(m.id)}" data-winner-id="${esc(winId)}" role="button" tabindex="0" title="打开对局详情">
          <span class="prelim-match-date">${date}${M.unofficialBadge('', m.statistics_scope, m.id)}${M.cwaRatingBadge(m.cwa_rated)}</span>
          ${playerCell(winner, isDecided, false)}
          ${colorCell(winnerColor)}
          <span class="prelim-method" title="${esc(method)}">${esc(method)}</span>
          ${playerCell(loser, false, isDecided)}
          ${colorCell(loserColor)}
        </div>`;
      }
      function prelimRoundBlock({label, rounds}) {
        return `<section class="prelim-round">
          ${rounds.map((round, i) => {
            const recorded = round.matches.filter(m => M.listedMatch(m)).length;
            const advancement = round.matches.filter(M.isAdvancementOnly).length;
            const edit = publicMode ? '' : ` data-object-table="rounds" data-object-id="${esc(round.source_round_id || round.id)}" role="button" tabindex="0" title="编辑赛段资料"`;
            return `<header class="prelim-round-head">
              ${i ? '' : `<h4${edit}>${esc(label)}</h4>`}
              <span class="prelim-round-meta"${i ? edit : ''}>${esc(round.date_range || '—')} · ${recorded}局${advancement ? ' · '+advancement+'场仅确认晋级' : ''}</span>
            </header>
            <div class="prelim-matches">${round.matches.map(m => prelimMatchRow(m)).join('')}</div>`;
          }).join('')}
        </section>`;
      }
      function prelimListSections(group, data) {
        return M.prelimListSections(group, data.tournament?.id, data.edition?.id);
      }
      function renderPrelimPanel(data) {
        canvas.querySelectorAll('.round-col, .prelim-view, .main-list-view, .team-results').forEach(el => el.remove());
        const unknown = currentScope === 'unclassified';
        const rs = effectiveUnclassifiedRounds(data);
        const groups = unknown ? [{region:'待归类赛段',rounds:rs,games:rs.reduce((n,r)=>n+r.matches.length,0)}] : prelimListGroups(data, resolvePrelimTreeState(data));
        if (!groups.length) return;
        const wrap = document.createElement('div');
        wrap.className = 'prelim-view';
        const totalGames = groups.reduce((n, g) => n + g.games, 0);
        const intro = unknown ? '本赛或预选归属待核。' : groups.some(g => g.byRoute && !g.sourceGroup)
          ? '按晋级去向分列，路线序号仅供浏览。' : '按阶段、地区与组别分组。';
        wrap.innerHTML = `<div class="prelim-intro">${intro}共 ${groups.length} 组 · ${totalGames} 局。</div>` +
          groups.map(g => {
            const sections = prelimListSections(g, data);
            const advancement = g.rounds.flatMap(r => r.matches || []).filter(M.isAdvancementOnly).length;
            return `
          <section class="prelim-region" data-region="${esc(g.region)}" data-prelim-section="${esc(g.key || `${g.region}::${g.label || ''}`)}"${g.label ? ` data-group="${esc(g.label)}"` : ''}>
            <header class="prelim-region-head"><h3>${esc(M.canonicalStageLabel(prelimGroupTitle(g), data?.tournament?.id, data?.edition?.id))}</h3><span>${g.label && !g.title ? `${esc(g.region)} · ` : ''}${sections.length} 轮 · ${g.games} 局${advancement ? ' · '+advancement+'场仅确认晋级' : ''}</span></header>
            ${sections.map(prelimRoundBlock).join('')}
          </section>`;
          }).join('');
        canvas.appendChild(wrap);
        wrap.querySelectorAll('[data-player-id]').forEach(el => {
          el.onclick = event => { event.stopPropagation(); if (el.dataset.playerId) window.showPlayer(el.dataset.playerId); };
        });
        wrap.querySelectorAll('.prelim-match').forEach(el => {
          const open = () => {
            const match = (data.rounds || []).flatMap(r => r.matches).find(x => x.id === el.dataset.matchId);
            if (match) showMatchDetails(match);
          };
          el.onclick = open;
          el.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } };
        });
      }

      function mainListMatchRow(m) {
        const aggregatedSeries = Boolean(m.isSeries || m.subgames?.length);
        if (!aggregatedSeries) m = M.singleGamePresentation(m);
        const parts = M.participants(m);
        const winId = m.winner?.id || m.winner_id || (aggregatedSeries ? m.series_winner_id : '') || '';
        const winIndex = winId ? parts.findIndex(p => p.id === winId) : -1;
        const winner = winIndex >= 0 ? parts[winIndex] : (m.winner?.id ? m.winner : (parts[0] || {}));
        let loser = winIndex >= 0 ? parts[winIndex === 0 ? 1 : 0] : null;
        if (!loser) loser = parts.find(p => p !== winner && (p.id || p.name_zh)) || {};
        const winnerColor = winId
          ? (m.black_player_id === winId ? 'black' : m.white_player_id === winId ? 'white' : '')
          : (m.black_player_id ? 'black' : '');
        const loserColor = winnerColor === 'black' ? (m.white_player_id ? 'white' : '')
          : winnerColor === 'white' ? (m.black_player_id ? 'black' : '') : '';
        const method = m.series_score ? String(m.series_score) : (winId ? (M.winnerLabel(m) || '胜') : M.matchResult(m));
        const rawDate = m.date || m.subgames?.[0]?.date || '';
        const date = rawDate ? esc(M.dateLabel(rawDate)) : '<span class="is-empty">—</span>';
        const playerCell = (p, won, lost = false) => {
          if (!p.id && !p.name_zh) return '<span class="main-list-player is-empty">—</span>';
          const name = p.name_zh || p.id;
          const displayName = M.participantDisplayName(p) || name;
          const label = `${p.id ? getFlagSvg(p, m) : ''}<span class="main-list-player-name" title="${esc(displayName)}">${esc(displayName)}${M.matchRankHtml(m, p, 'games')}</span>`;
          const cls = won ? ' is-winner' : (lost ? ' is-loser' : '');
          return p.id && !p.event_only
            ? `<button type="button" class="main-list-player${cls}" data-player-id="${esc(p.id)}" data-player-name="${esc(name)}">${label}</button>`
            : `<span class="main-list-player${cls}" data-player-name="${esc(name)}">${label}</span>`;
        };
        const colorCell = color => color
          ? `<span class="main-list-color" title="执${color === 'black' ? '黑' : '白'}" aria-label="执${color === 'black' ? '黑' : '白'}"><i class="stone-icon stone-${color}" aria-hidden="true"></i></span>`
          : '<span class="main-list-color is-empty" aria-hidden="true"><span>—</span></span>';
        const noColor = !winnerColor && !loserColor;
        const isDecided = Boolean(winId);
        return `<div class="main-list-match${noColor ? ' main-list-match-nocolor' : ''}" data-match-id="${esc(m.id)}" data-object-table="matches" data-object-id="${esc(m.id)}" data-winner-id="${esc(winId)}" role="button" tabindex="0" title="打开对局详情">
          <span class="main-list-match-date">${date}${M.unofficialBadge('', m.statistics_scope, m.id)}${M.cwaRatingBadge(m.cwa_rated)}</span>
          ${playerCell(winner, isDecided, false)}
          ${colorCell(winnerColor)}
          <span class="main-list-method" title="${esc(method)}">${esc(method)}</span>
          ${playerCell(loser, false, isDecided)}
          ${colorCell(loserColor)}
        </div>`;
      }
      function asianMatchTable(data, round, ties, teams, hidden, projectKey, expectedBoards = null) {
        const matches = new Map((round.matches || []).map(m => [m.id, m]));
        const names = id => {
          const team=teams.get(id);
          return String(team?.name_zh || id || '—').split('｜').at(-1);
        };
        const table = (caption, headers, body, id='') => '<div class="asian-games-table-scroll"'
          + (id ? ' data-project-tie="'+esc(id)+'"' : '') + '><table class="asian-games-table">'
          + (caption ? '<caption>'+caption+'</caption>' : '') + '<thead><tr>'
          + headers.map(x=>'<th scope="col">'+esc(x)+'</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table></div>';
        const player = (p, m) => {
          if (!p?.id && !p?.name_zh) return '—';
          const label=esc(M.participantDisplayName(p) || p.name_zh || p.id);
          if (!p.id) return label;
          if (p.event_only) return label + eventRank(p,m);
          return '<button type="button" class="asian-table-player" data-player-id="'+esc(p.id)
            +'" data-player-name="'+esc(p.name_zh || p.id)+'">'+getFlagSvg(p,m)+label+eventRank(p,m)+'</button>';
        };
        const status = m => {
          if (hidden) return '已隐藏';
          const winner=M.participants(m).find(p=>p.id===(m.winner_id || m.winner?.id));
          const text=M.matchResult(m) || '—';
          return winner ? (M.participantDisplayName(winner) || winner.name_zh || winner.id)+' · '+text : text;
        };
        const date = m=>m?.date ? M.dateLabel(m.date) : '—';
        const openButton = m=>'<button type="button" class="asian-table-open" data-asian-match="'+esc(m.id)+'" aria-label="查看这盘对局">详情</button>';
        const tr = cells=>'<tr>'+cells.map(v=>'<td>'+v+'</td>').join('')+'</tr>';
        const individual = items=>table('', ['日期','对局双方','赛果','详情'], items.map(m=>{
          const sides=M.participants(m);
          return tr([esc(date(m)),player(sides[0],m)+'<span class="asian-table-versus"> 对 </span>'+player(sides[1],m),esc(status(m)),openButton(m)]);
        }).join(''));
        const ordered=[...ties].sort((a,b)=>a.tie_number-b.tie_number);
        if (projectKey==='pair' && ordered.length) {
          return table('', ['组次','组合 A','组合 B','赛果'], ordered.map((tie,n)=>{
            const sourceResult=String(tie.notes || '').match(/^赛果：([^；]+)/)?.[1];
            const result=hidden ? '已隐藏' : tie.winner_team_id
              ? names(tie.winner_team_id)+'胜'+(sourceResult?' · '+sourceResult:'')
              : (sourceResult || '暂无赛果');
            return '<tr data-project-tie="'+esc(tie.id)+'"><th scope="row">'+(n+1)+'</th>'
              +[names(tie.team_1_id), names(tie.team_2_id), result].map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>';
          }).join(''));
        }
        if (!ordered.length) return matches.size ? individual([...matches.values()]) : '';
        const scoped = ordered.map(tie=>{
          const team1=names(tie.team_1_id), team2=names(tie.team_2_id);
          const side = (id, name) => window.GoViewerFlags.teamHtml(data, teams.get(id)) + esc(name);
          const boards=[...(tie.boards || [])].sort((a,b)=>
            (a.board_number || Number.MAX_SAFE_INTEGER) - (b.board_number || Number.MAX_SAFE_INTEGER));
          const incomplete=expectedBoards && (boards.length<expectedBoards || Number(tie.score_1)+Number(tie.score_2)!==expectedBoards);
          const score=hidden ? '对' : incomplete ? '对 · 台次未齐' : esc(tie.score_1)+'–'+esc(tie.score_2);
          const title=side(tie.team_1_id, team1)+' <span class="asian-table-score">'+score+'</span> '+side(tie.team_2_id, team2);
          const rows=boards.map(b=>{
            const m=matches.get(b.id);
            if (m) matches.delete(b.id);
            const sides=m ? M.participants(m) : [];
            const nameFor=id=>sides.find(x=>x.id===id) || data.players?.[id] || (id?{id,name_zh:id}:null);
            const score=m ? status(m) : (hidden?'已隐藏':'未收录逐局赛果');
            return '<tr><th scope="row">'+esc(b.board_number ?? '—')+'</th>'
              +[player(nameFor(b.team_1_player_id),m),player(nameFor(b.team_2_player_id),m),esc(score),m?openButton(m):'—']
              .map(v=>'<td>'+v+'</td>').join('')+'</tr>';
          }).join('');
          const unplayed=String(tie.notes || '').match(/无对手台次：([^；]+)/)?.[1];
          const notes=!hidden && unplayed ? '<tr><td colspan="5" class="asian-table-note">无对手台次：'+esc(unplayed)+'</td></tr>' : '';
          return table(title,['台次',team1,team2,'赛果','详情'],(rows || '<tr><td colspan="5" class="asian-table-note">仅有团体总比分，未收录逐台记录。</td></tr>')+notes,tie.id);
        }).join('');
        return scoped+(matches.size?individual([...matches.values()]):'');
      }
      const asianProjectSelection = new Map();
      const asianProjectPresentation = new Map();
      let asianConnectorObserver = null;
      function clearAsianGamesPanel() {
        asianConnectorObserver?.disconnect();
        asianConnectorObserver = null;
        canvas.querySelectorAll('.asian-games-panel').forEach(el=>el.remove());
      }
      function renderAsianGamesPanel(data, options={}) {
        clearAsianGamesPanel();
        const explicitProject=options.project || null;
        const national=M.isNationalGames(data);
        const edId=data.edition.id+(explicitProject ? ':project:'+explicitProject.title : national ? ':'+currentScope : '');
        const hidden=Boolean(window.GoViewerSpoiler?.isHidden?.());
        const selectedMatch=new URLSearchParams(location.search).get('match');
        const panel=document.createElement('section');
        panel.className='asian-games-panel';
        const {groups:qualifierGroups,rounds:qualifiers}=M.asianGamesQualifiers(data);
        if (!explicitProject && !national && currentScope==='prelim') {
          const selectionKey=edId+':prelim';
          const matchGroup=selectedMatch && qualifierGroups.find(g=>g.rounds.some(r=>r.matches.some(m=>m.id===selectedMatch)));
          const choices=[{region:'全部',rounds:qualifiers,games:qualifiers.reduce((n,r)=>n+r.matches.length,0)},...qualifierGroups];
          const selected=choices.find(g=>g.region===asianProjectSelection.get(selectionKey)) || matchGroup || qualifierGroups[0] || choices[0];
          panel.innerHTML='<header class="asian-games-head"><h3>代表队选拔</h3><p>各代表队选拔均归入本届亚运会预选；原选拔阶段与本赛分开。</p></header>';
          const tabs=document.createElement('div');
          tabs.className='asian-games-projects';tabs.setAttribute('role','group');tabs.setAttribute('aria-label','代表队选拔');
          for(const item of choices){
            const button=document.createElement('button');button.type='button';button.className='asian-games-project'+(item===selected?' active':'');
            button.dataset.asianQualifierRegion=item.region;button.setAttribute('aria-pressed',String(item===selected));
            const name=document.createElement('strong');name.textContent=item.region;
            const meta=document.createElement('small');meta.textContent=item.games+'局';button.append(name,meta);
            button.onclick=()=>{if(item===selected)return;asianProjectSelection.set(selectionKey,item.region);renderAsianGamesPanel(data);window.GoNumbering?.decorate?.(canvas);canvas.querySelector('[data-asian-qualifier-region].active')?.focus({preventScroll:true});};
            tabs.append(button);
          }
          panel.append(tabs);
          renderMainMatchList(data,{mainRounds:selected.rounds},{multiEvent:true,scopeLabel:'代表队选拔'});
          const embedded=canvas.querySelector('.main-list-view');
          if (embedded) {
            embedded.querySelector('.main-list-intro')?.remove();
            panel.append(embedded);
          }
          canvas.append(panel);
          return;
        }
        const projects=explicitProject ? [explicitProject] : national ? M.nationalGamesProjects(data,currentScope) : M.asianGamesProjects(data);
        const linkedProject=selectedMatch && projects.find(x=>x.rounds.some(r=>(r.matches || []).some(m=>m.id===selectedMatch)));
        const selected=projects.find(x=>x.key===asianProjectSelection.get(edId)) || linkedProject || projects[0];
        if (!selected) return;
        const sectionTitle=currentScope==='prelim'?'预赛与选拔':'正赛项目';
        if (!explicitProject) panel.innerHTML='<header class="asian-games-head"><h3>'+sectionTitle+'</h3><p>'
          +(national ? '个人、混双和团体同届分项；按赛制查看晋级路线或逐轮赛果。' : '各项目独立产生金、银、铜牌。')
          +'</p></header>';
        if (national && data.edition.id==='bw_e_da08109bc7') {
          const link=document.createElement('a');link.href='?ed=bw_e_38f5392c9b';link.textContent='男女个人复赛（独立赛果档）';
          const note=document.createElement('p');note.className='main-list-round-meta';note.append(link);panel.append(note);
        }
        const tabs=document.createElement('div');
        tabs.className='asian-games-projects';
        tabs.setAttribute('role','group');
        tabs.setAttribute('aria-label',sectionTitle);
        for (const item of projects) {
          const b=document.createElement('button');
          b.type='button';
          b.className='asian-games-project'+(item===selected?' active':'');
          b.dataset.asianProject=item.key;
          b.setAttribute('aria-pressed',String(item===selected));
          const name=document.createElement('strong');name.textContent=item.title;
          const meta=document.createElement('small');
          meta.textContent=item.key==='pair' ? item.tieCount+'盘混双'
            : item.title==='混合双人业余组' ? item.boardCount+'盘混双'
            : item.key==='individual' || national && !item.team ? item.boardCount+'局个人对局'
            : item.tieCount ? item.tieCount+'场团体对抗 · '+item.boardCount+'盘分台' : item.boardCount+'局已录分台';
          b.append(name,meta);
          b.onclick=()=>{
            if (item===selected) return;
            asianProjectSelection.set(edId,item.key);
            renderAsianGamesPanel(data);
            window.GoNumbering?.decorate?.(canvas);
            canvas.querySelector('.asian-games-project.active')?.focus({preventScroll:true});
          };
          tabs.append(b);
        }
        if (!explicitProject) panel.append(tabs);
        const canChart= explicitProject ? selected.hasChart : !national || selected.hasChart;
        const tableOnly=!canChart || asianProjectPresentation.get(edId)==='table';
        const modes=document.createElement('div');
        modes.className='asian-games-project-modes';
        modes.setAttribute('role','group');modes.setAttribute('aria-label','正赛显示方式');
        for (const [id,label] of [['chart','晋级图'],['table','分台赛果表']]) {
          const button=document.createElement('button');button.type='button';button.textContent=label;
          button.className='btn btn-sm';button.dataset.asianPresentation=id;
          button.setAttribute('aria-pressed',String((id==='table')===tableOnly));
          button.onclick=()=>{
            if ((id==='table')===tableOnly) return;
            asianProjectPresentation.set(edId,id);
            renderAsianGamesPanel(data,options);
            window.GoNumbering?.decorate?.(canvas);
            canvas.querySelector('[data-asian-presentation="'+id+'"]')?.focus({preventScroll:true});
          };
          modes.append(button);
        }
        if (canChart) panel.append(modes);
        const subtitle=document.createElement('div');
        subtitle.className='asian-games-draw-head';
        const h=document.createElement('h4');h.textContent=selected.title+(tableOnly?' · 赛果表':' · 晋级图');
        const desc=document.createElement('p');
        desc.textContent=hidden ? '防剧透开启，已隐藏晋级和奖牌赛对阵。'
          : tableOnly ? (explicitProject ? '按赛段列出混双组合及赛果。' : national ? '按轮次查看；尚未核实的队伍、比分或晋级路线不推断。' : '按轮次列出对阵，团体赛按台次查看。')
          : explicitProject ? '实线连接获胜晋级，虚线连接负方排位路线。'
          : selected.groupDirect ? '预赛排名前两名进入金牌赛，第 3、4 名进入铜牌赛，本项目没有半决赛。'
          : '实线连接晋级对阵，虚线连接半决赛负方与铜牌赛。';
        subtitle.append(h,desc);panel.append(subtitle);

        let details, paths, graph, nodeEls=new Map();
        if (!hidden && !tableOnly) {
          graph=document.createElement('div');
          graph.className='asian-games-draw'+(explicitProject?' asian-games-pair-draw':'');
          graph.setAttribute('aria-label',selected.title+'晋级路线');
          const cols=selected.columns ? selected.columns.slice() : [];
          if (!selected.columns) {
            if (selected.stages.entry?.length) cols.push(['16强', selected.stages.entry]);
            if (selected.stages.quarter.length) cols.push(['八强',selected.stages.quarter]);
            if (selected.stages.semi.length) cols.push(['半决赛',selected.stages.semi]);
            if (selected.groupDirect) cols.push(['预赛排名',[]]);
            cols.push(['奖牌赛',[...selected.stages.gold,...selected.stages.bronze]]);
          }
          graph.style.setProperty('--asian-cols',String(cols.length));
          paths=document.createElementNS('http://www.w3.org/2000/svg','svg');
          paths.setAttribute('class','asian-games-connections');
          paths.setAttribute('aria-hidden','true');
          graph.append(paths);
          for (const [label,nodes] of cols) {
            const stage=document.createElement('section');stage.className='asian-games-stage';
            const title=document.createElement('h5');title.textContent=label;stage.append(title);
            const body=document.createElement('div');body.className='asian-games-stage-nodes';stage.append(body);
            if (!nodes.length) {
              for (const note of selected.groupDirect && label==='预赛排名' ? ['第 1、2 名 → 金牌赛','第 3、4 名 → 铜牌赛'] : ['暂无赛果']) {
                const span=document.createElement('span');
                span.className='asian-games-seed';
                span.textContent=note;
                if (selected.groupDirect && label==='预赛排名') {
                  nodeEls.set(note.includes('金牌') ? 'top-two' : 'third-fourth',span);
                }
                body.append(span);
              }
            }
            for (const node of nodes) {
              const b=document.createElement('button');b.type='button';b.className='asian-games-node';
              b.dataset.asianNode=node.stage;
              b.dataset.nodeId=node.id;
              const badge=node.displayLabel || (node.stage==='gold'?'金牌赛':node.stage==='bronze'?'铜牌赛':'');
              const line=(side,index)=>{
                const win=side.id && side.id===node.winner;
                const medal=node.stage==='gold' && node.winner && side.id ? (win?(explicitProject?'冠军':'金牌'):(explicitProject?'亚军':'银牌')) : '';
                return '<span class="asian-games-side'+(win?' is-winner':'')+'">'
                  +(side.team?window.GoViewerFlags.teamHtml(data,side.team):side.nationality?getFlagSvg(side,node.match):'')
                  +'<span>'+esc(side.name_zh || '—')+eventRank(side,node.match)+'</span>'
                  +(node.score?'<strong>'+esc(node.score[index] ?? '—')+'</strong>':'')
                  +(medal || win?'<span class="asian-games-win-label">'+(medal || '胜')+'</span>':'')+'</span>';
              };
              b.innerHTML=(badge?'<span class="asian-games-node-label">'+esc(badge)+'</span>':'')
                +node.sides.map(line).join('')
                +(node.result?'<span class="asian-games-result">'+esc(node.result)+'</span>':'');
              b.onclick=()=>{
                if (node.match) return showMatchDetails(node.match);
                if (!details) return;
                details.open=true;
                requestAnimationFrame(()=>{
                  const target=[...details.querySelectorAll('[data-project-tie]')].find(el=>el.dataset.projectTie===node.id);
                  target?.scrollIntoView({block:'nearest',inline:'nearest'});
                });
              };
              nodeEls.set(node.id,b);body.append(b);
            }
            graph.append(stage);
          }
          if (explicitProject) {
            const scroll=document.createElement('div');scroll.className='asian-games-pair-scroll';
            scroll.setAttribute('aria-label','混双晋级图横向滚动区域');scroll.tabIndex=0;scroll.append(graph);panel.append(scroll);
          } else panel.append(graph);
        }
        // Under spoiler protection do not render late-round pairings or aggregate scores.
        const visibleRounds=hidden && (!national || currentScope==='main' && canChart)
          ? selected.rounds.filter(r=>/｜预赛(?:｜|$)/.test(r.round_name || '')) : selected.rounds;
        renderMainMatchList(data,{mainRounds:visibleRounds},{
          multiEvent:true,hideProjectResults:hidden,asianProjectKey:selected.key,nationalProject:national,
          expectedBoards:selected.expectedBoards,
        });
        const list=canvas.querySelector('.main-list-view');
        if (list) {
          list.querySelector('.main-list-intro')?.remove();
          list.querySelector('.main-list-round > header')?.remove();
          details=document.createElement('details');
          details.className='asian-games-matchlist';
          details.open=tableOnly || Boolean(linkedProject && !hidden);
          const summary=document.createElement('summary');
          summary.textContent=hidden?'查看预赛对阵':explicitProject?'查看各轮混双赛果':'查看预赛、各轮赛果与分台';
          details.append(summary,list);panel.append(details);
        }
        if (explicitProject && !hidden && selected.rankings?.length) {
          const section=document.createElement('section');section.className='asian-games-pair-ranking';
          const rows=selected.rankings.map(t=>`<tr><td>${esc(t.finish_rank ?? '—')}</td><td>${window.GoViewerFlags.teamHtml(data,t)}${esc(t.name_zh)}</td></tr>`).join('');
          section.innerHTML='<h4>最终名次</h4><div class="asian-games-table-scroll"><table class="asian-games-table"><thead><tr><th>名次</th><th>组合</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
          panel.append(section);
        }
        canvas.append(panel);
        if (graph && paths) {
          const redraw=()=>{
            if (!graph.isConnected) return;
            const outer=graph.getBoundingClientRect();
            paths.setAttribute('viewBox','0 0 '+outer.width+' '+outer.height);
            paths.innerHTML='';
            const routes=selected.groupDirect
              ? [['top-two',selected.stages.gold[0]],['third-fourth',selected.stages.bronze[0]]]
                  .filter(([,node])=>node).map(([from,node])=>({from,to:node.id,kind:'win'}))
              : selected.edges;
            const laneGroups=new Map(), outgoing=new Map();
            if (explicitProject) for (const e of routes) {
              const source=nodeEls.get(e.from),target=nodeEls.get(e.to);
              if(!source || !target)continue;
              const col=source.closest('.asian-games-stage');
              if (!laneGroups.has(col)) laneGroups.set(col,new Set());
              laneGroups.get(col).add(target);outgoing.set(e.from,(outgoing.get(e.from)||0)+1);
            }
            for (const e of routes) {
              const source=nodeEls.get(e.from), target=nodeEls.get(e.to);
              const a=source && connectorAnchor(source);
              const b=target && connectorAnchor(target);
              if (!a || !b || b.left<=a.right) continue;
              const x1=a.right-outer.left, x2=b.left-outer.left;
              const lanes=explicitProject ? [...(laneGroups.get(source.closest('.asian-games-stage')) || [])]
                .sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top) : [];
              const offset=explicitProject && outgoing.get(e.from)>1 ? (e.kind==='loss'?4:-4) : 0;
              const y1=a.cy-outer.top+offset, y2=b.cy-outer.top;
              const mid=lanes.length ? x1+(x2-x1)*(lanes.indexOf(target)+1)/(lanes.length+1) : (x1+x2)/2;
              const p=document.createElementNS('http://www.w3.org/2000/svg','path');
              p.setAttribute('d','M'+x1+' '+y1+' H'+mid+' V'+y2+' H'+x2);
              p.setAttribute('data-advance',e.kind);
              paths.append(p);
            }
          };
          requestAnimationFrame(redraw);
          if (typeof ResizeObserver==='function') {
            asianConnectorObserver=new ResizeObserver(redraw);
            asianConnectorObserver.observe(graph);
          }
        }
      }

      function renderMainMatchList(data, roundsView, opts = {}) {
        const selector = opts.substage ? '.main-list-view' : '.round-col, .prelim-view, .main-list-view, .team-results';
        canvas.querySelectorAll(selector).forEach(el => el.remove());
        const tiesByRound = new Map(), projectTeams = new Map();
        if (opts.multiEvent) {
          for (const team of data.team_competition?.teams || []) projectTeams.set(team.id, team);
          for (const tie of data.team_competition?.ties || []) {
            if (!tiesByRound.has(tie.round_id)) tiesByRound.set(tie.round_id, []);
            tiesByRound.get(tie.round_id).push(tie);
          }
        }
        const rounds = [...(roundsView?.mainRounds || []), ...(roundsView?.thirdPlaceRound ? [roundsView.thirdPlaceRound] : [])]
          .filter(r => (r?.matches || []).length || tiesByRound.has(r.id));
        if (!rounds.length) return;
        const totalGames = rounds.reduce((sum, r) => sum + (r.matches || []).length, 0);
        const scopePrefix = opts.scopeLabel || '本赛';
        const collectionGroups = new Map();
        if (opts.collection || opts.multiEvent) for (const round of rounds) {
          const parts = String(round.round_name || '').split('｜');
          const projectIndex = opts.scopeLabel === '中国选拔' && ['预选', '预选赛'].includes(parts[0]) ? 2 : 1;
          const labels = opts.multiEvent
            ? {tournament: parts[projectIndex] || '', round: parts.slice(projectIndex + 1).join('｜')}
            : M.matchListLabels({tournament_id: data.tournament?.id, edition_id: data.edition?.id}, round.round_name);
          const key = labels.tournament || round.round_name || '赛果记录';
          if (!collectionGroups.has(key)) collectionGroups.set(key, []);
          collectionGroups.get(key).push({round, label:labels.tournament ? labels.round : ''});
        }
        const pairCount = (collectionGroups.get('混双') || []).reduce((sum, x) => sum + (tiesByRound.get(x.round.id)?.length || 0), 0);
        const necSeries = M.isParallelNecSeries(data);
        const intro = M.hasOpeningGap(data) ? `本赛共 ${rounds.length} 轮 · ${totalGames} 局。第二轮有一处晋级去向待核。`
          : necSeries ? `三番棋 · ${rounds.length} 组 · ${totalGames} 局` : opts.multiEvent
          ? (opts.scopeLabel === '中国选拔' ? '中国选拔 · ' + totalGames + ' 盘个人对局' + (pairCount ? ' · ' + pairCount + ' 盘混双' : '') + '。'
            : M.isYouthAgeGroupEdition(data) ? '年龄组独立列出，共 ' + collectionGroups.size + ' 组 · ' + totalGames + ' 局。'
            : '各项目独立列出，共 ' + collectionGroups.size + ' 项 · ' + totalGames + ' 盘分台或个人对局' + (pairCount ? ' · ' + pairCount + ' 盘混双' : '') + '。')
          : opts.collection
          ? (collectionGroups.size === 1 ? `${rounds.length} 轮 · ${totalGames} 局`
            : `${collectionGroups.size} 项 · ${totalGames} 局`)
          : opts.substage
          ? `其他赛段 · 共 ${rounds.length} 轮 · ${totalGames} 局；点击对局可查看详情与棋谱。`
          : opts.continuousRelay
          ? `本赛共 ${totalGames} 局；点击对局可查看详情与棋谱。`
          : `${scopePrefix}共 ${rounds.length} 轮 · ${totalGames} 局；点击对局可查看详情与棋谱。`;
        const renderProjectTies = round => {
          const roundTies = tiesByRound.get(round.id) || [];
          if (opts.asianProjectKey) return asianMatchTable(data,round,roundTies,projectTeams,opts.hideProjectResults,opts.asianProjectKey,opts.expectedBoards);
          if (!roundTies.length) return round.matches.map(m => mainListMatchRow(m)).join('');
          const matches = new Map(round.matches.map(m=>[m.id,m]));
          const blocks = roundTies.slice().sort((a,b) => a.tie_number-b.tie_number).map(tie => {
            const teamName = id => M.regionDisplayText(projectTeams.get(id)?.name_zh).split('｜').slice(1).join('｜') || '—';
            const pairResult = String(tie.notes || '').match(/^赛果：([^；]+)/)?.[1];
            const heading = opts.hideProjectResults
              ? esc(teamName(tie.team_1_id))+' 对 '+esc(teamName(tie.team_2_id))
              : esc(teamName(tie.team_1_id)) + ' ' + esc(tie.score_1) + '–' + esc(tie.score_2) + ' ' + esc(teamName(tie.team_2_id)) + (pairResult ? ' · ' + esc(pairResult) : '');
            const rows = (tie.boards || []).map(b => {
              const m = matches.get(b.id);
              if (m) matches.delete(b.id);
              return m ? mainListMatchRow(m) : '';
            }).join('');
            const unplayed = String(tie.notes || '').match(/无对手台次：([^；]+)/)?.[1];
            return '<div class="main-list-round-meta" data-project-tie="'+esc(tie.id)+'">' + heading + '</div>' + rows
              + (unplayed ? '<div class="main-list-round-meta">' + esc(unplayed) + '</div>' : '');
          }).join('');
          return blocks + Array.from(matches.values()).map(m=>mainListMatchRow(m)).join('');
        };
        const wrap = document.createElement('div');
        wrap.className = 'main-list-view'
          + (opts.substage ? ' is-substage' : '')
          + (opts.collection ? ' is-compilation' : '');
        const otherProject = data.edition?.id === 'bw_e_8b86d16e4b' && opts.multiEvent
          ? '<p class="main-list-round-meta"><a href="?ed=cn_mindgames_women_individual_rapid_04">职业女子个人快棋（独立赛果档）</a></p>'
          : data.edition?.id === 'bw_e_da08109bc7' && opts.multiEvent && !opts.nationalProject
          ? '<p class="main-list-round-meta"><a href="?ed=bw_e_38f5392c9b">男女个人复赛（独立赛果档）</a></p>' : '';
        const finalRanks = opts.multiEvent && M.isBeijingMindSportsGames(data)
          ? (data.league_rankings || []).filter(r=>r.score_group==='淘汰赛' && r.rank != null && rounds.some(q=>q.id===r.stage_round_id)) : [];
        const finalPlayers = new Map(rounds.flatMap(r=>r.matches || []).flatMap(m=>M.participants(m)).filter(p=>p?.id).map(p=>[p.id,p]));
        const finalRankSummary = finalRanks.length ? '<details class="main-list-ranking-summary"><summary>官方淘汰赛名次（'+finalRanks.length+'人）</summary>'
          + '<div class="league-table-scroll"><table class="league-table"><thead><tr><th>名次</th><th>棋手</th></tr></thead><tbody>'
          + finalRanks.slice().sort((a,b)=>a.rank-b.rank || String(finalPlayers.get(a.player_id)?.name_zh || '').localeCompare(String(finalPlayers.get(b.player_id)?.name_zh || ''),'zh-CN')).map(r=>'<tr><td>'+esc(r.rank)+(r.rank_remark==='并列'?'（并列）':'')+'</td><td><button class="league-player" type="button" data-player-id="'+esc(r.player_id)+'">'+esc(finalPlayers.get(r.player_id)?.name_zh || '—')+'</button></td></tr>').join('')
          + '</tbody></table></div></details>' : '';
        wrap.innerHTML = `<div class="main-list-intro">${intro}</div>` + otherProject + finalRankSummary + (opts.collection || opts.multiEvent
          ? [...collectionGroups.entries()].map(([title, stages]) => {
            const count = title === '混双' && opts.multiEvent ? pairCount : stages.reduce((sum, item) => sum + item.round.matches.length, 0);
            const body = stages.map(({round,label}) => '<div data-round-order="' + esc(round.round_order ?? '') + '">'
              + (label ? '<header class="main-list-round-head main-list-stage-head"><h5 data-object-table="rounds" data-object-id="'
                + esc(round.id) + '" role="button" tabindex="0">' + esc(label) + '</h5></header>' : '')
              + '<div class="main-list-matches">' + (opts.multiEvent ? renderProjectTies(round) : round.matches.map(m => mainListMatchRow(m)).join('')) + '</div></div>').join('');
            return '<section class="main-list-round"><header class="main-list-round-head"><h4>' + esc(title)
              + '</h4><span class="main-list-round-meta">' + count + '局</span></header>' + body + '</section>';
          }).join('')
          : rounds.map(round => {
          const title = M.roundDisplayName(round, data?.tournament?.id, data?.edition?.id) || '本赛';
          const dateSpan = roundDateRangeText(round);
          let meta = dateSpan ? `${esc(dateSpan)} · ${round.matches.length}局` : `${round.matches.length}局`;
          if (necSeries && document.body.dataset.spoiler !== 'hidden' && !window.GoViewerSpoiler?.isHidden?.()) {
            const first = round.matches[0];
            const pair = M.participants(first);
            const winner = pair.find(p => p.id === first.series_winner_id);
            const other = pair.find(p => p.id !== first.series_winner_id);
            if (winner && other) meta = [winner.name_zh, first.series_score, other.name_zh].map(esc).join(' ');
          }
          const editAttrs = round.source_rounds
            ? ''
            : `data-object-table="rounds" data-object-id="${esc(round.id)}" role="button" tabindex="0" title="编辑赛段资料"`;
          return `<section class="main-list-round" data-round-order="${esc(round.round_order ?? '')}">
            <header class="main-list-round-head">
              <h4 ${editAttrs}>${esc(title)}</h4>
              <span class="main-list-round-meta">${meta}</span>
            </header>
            <div class="main-list-matches">${round.matches.map(m => mainListMatchRow(m)).join('')}</div>
          </section>`;
        }).join(''));
        // Keep the complete list searchable and linkable. Mixed project tables
        // have variable-height rows and cannot use the same size estimate.
        if (totalGames > 200 && !opts.multiEvent) {
          for (const list of wrap.querySelectorAll('.main-list-matches')) {
            list.classList.add('defer-round-layout');
            list.style.setProperty('--match-rows', list.childElementCount);
          }
        }
        const matches = new Map();
        for (const round of rounds) {
          for (const match of round.matches || []) matches.set(match.id, match);
        }
        wrap.onclick = event => {
          const player = event.target.closest('[data-player-id]');
          if (player) {
            event.stopPropagation();
            if (player.dataset.playerId) window.showPlayer(player.dataset.playerId);
            return;
          }
          const row = event.target.closest('.main-list-match, [data-asian-match]');
          if (!row) return;
          const id = row.dataset.asianMatch || row.dataset.matchId;
          const match = matches.get(id) || data.rounds?.flatMap(r => r.matches || []).find(m => m.id === id);
          if (match) showMatchDetails(match);
        };
        wrap.onkeydown = event => {
          if (!event.target.matches('.main-list-match') || !['Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          event.target.click();
        };
        canvas.appendChild(wrap);
      }

      // Separate Knockout Tree Rounds from 3rd-Place Playoff

      // Aggregate Multi-game Semifinal Matches into Series Format (2 Matches: Winner vs Loser, X-Y)
      function aggregateSemifinalMatches(round, finalId) { return M.aggregateSeries(round, finalId); }
      // An incomplete edition may currently stop at the quarter-finals; never
      // label the last recorded round as the final unless its name says so.
      function isFinalRoundName(round) {
        return M.isFinalRound(round);
      }
      function isSemifinalRoundName(round) {
        return /半决赛|準決賽/.test(round.round_name || '');
      }

      const seriesKey = id => `${currentEditionId}:${id}`;
      function seriesMarks(m) {
        const outcomes = M.seriesOutcomes(m);
        const mark = symbol => {
          if (symbol !== '○' && symbol !== '×') return esc(symbol);
          if (currentSeriesMarkStyle === 'text') {
            return `<span class="series-mark-text ${symbol === '○' ? 'is-win' : 'is-loss'}" aria-hidden="true">${symbol === '○' ? '胜' : '负'}</span>`;
          }
          return `<svg class="series-mark ${symbol === '○' ? 'series-mark-win' : 'series-mark-loss'}" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">${symbol === '○'
            ? '<path d="M4.5 12.5L9.5 17.5L19.5 6.5" />'
            : '<path d="M5.5 5.5L18.5 18.5M18.5 5.5L5.5 18.5" />'}</svg>`;
        };
        return `<span class="series-outcomes" aria-label="逐局赛果，以第一行棋手为准">${outcomes.length
          ? outcomes.map(o => {
            const mmdd = /^\d{4}-(\d{2}-\d{2})$/.exec(o.date || '')?.[1] || '';
            return `<span class="series-outcome" data-symbol="${esc(o.symbol)}" title="${esc(o.label)}" aria-label="${esc(o.label)}">${mark(o.symbol)}${mmdd ? `<span class="series-outcome-date">${esc(mmdd)}</span>` : ''}</span>`;
          }).join('')
          : '<span class="series-unrecorded">暂无逐局记录</span>'}</span>`;
      }
      function createSeriesGameList(games, {variant = 'card', horizontal = false, extraClass = ''} = {}) {
        const panel = document.createElement('div');
        panel.className = 'series-games series-game-list'
          + (variant === 'wiki' ? ' wiki-series-games' : '')
          + (horizontal ? ' series-games-horizontal' + (variant === 'wiki' ? ' wiki-series-horizontal' : '') : '')
          + (extraClass ? ' ' + extraClass : '');
        panel.setAttribute('aria-label', '逐局比赛');
        const editionYear = allData[currentEditionId]?.edition?.year;
        const years = new Set(games.map(g => /^(\d{4})-/.exec(String(g.date || '').trim())?.[1]).filter(Boolean));
        const sharedYear = years.size === 1 ? [...years][0] : editionYear;
        M.orderSeriesGames(games).forEach((rawGame, i) => {
          const game = M.singleGamePresentation(rawGame);
          const row = document.createElement('div');
          row.className = 'series-game-row';
          row.id = (variant === 'wiki' ? 'wiki-series-game-' : 'series-game-') + game.id;
          row.dataset.matchId = game.id;
          const fullDate = exactGameDate(game);
          const dateText = gameDateLabel(game, fullDate, sharedYear);
          const winner = game.winner || {};
          const hasWinner = Boolean(winner.id);
          const status = M.matchStatus(game);
          const winColor = hasWinner
            ? (game.black_player_id === winner.id ? 'black' : game.white_player_id === winner.id ? 'white' : '')
            : '';
          const winStone = winColor
            ? `<i class="stone-icon stone-${winColor}" title="执${winColor === 'black' ? '黑' : '白'}" aria-hidden="true"></i>` : '';
          const winFlag = hasWinner && winner.nationality ? getFlagSvg(winner, game) : '';
          const winName = hasWinner ? (winner.name_zh || '—') : '—';
          const resultText = hasWinner ? M.winnerLabel(game)
            : (status === 'pending' ? '—' : M.matchResult(game));
          const foxArchive = allData[currentEditionId]?.tournament?.id === 'fox_popularity_open';
          const label = foxArchive ? M.foxArchiveGameLabel(game) : M.seriesGameLabel(game, i);
          const codeNote = !foxArchive && game.bracket_code && !M.drawStartTime(game) && !/^GAME-\d+$/i.test(game.bracket_code) ? `${game.bracket_code} · ` : '';
          row.title = `${codeNote}${label}${showGameDates && fullDate ? ` · ${fullDate}` : ''}`;
          row.innerHTML = `<div class="series-game-meta"><span class="series-game-num">${esc(label)}</span>`
            + `${fullDate ? `<span class="series-game-date" title="${esc(fullDate)}">${esc(dateText)}</span>` : ''}</div>`
            + `<div class="series-game-main">`
            + (hasWinner
              ? `<span class="series-game-winner" data-player-name="${esc(winName)}" data-player-id="${esc(winner.id)}">${winStone}${winFlag}<span class="series-game-winner-name">${esc(winName)}</span></span>`
              : `<span class="series-game-winner series-game-winner-empty">—</span>`)
            + `<span class="series-game-result"><span>${esc(resultText)}</span></span></div>`;
          const openDetails = event => {
            event.stopPropagation();
            showMatchDetails(rawGame, {singleGame: true, gameNumber: i});
          };
          row.onclick = openDetails;
          const detailsTarget = row.querySelector('.series-game-main');
          detailsTarget.setAttribute('role', 'button');
          detailsTarget.setAttribute('tabindex', '0');
          detailsTarget.setAttribute('aria-label', `${label}详情`);
          detailsTarget.onkeydown = event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); detailsTarget.click(); }
          };
          if (window.GoViewerSpoiler?.isHidden?.() && M.hasSgf(rawGame)) {
            const replay = document.createElement('button');
            replay.type = 'button';
            replay.className = 'btn btn-sm series-game-replay';
            replay.textContent = '看棋谱';
            replay.setAttribute('aria-label', `${label}棋谱（不显示胜负）`);
            replay.onclick = event => {
              event.stopPropagation();
              showMatchDetails(rawGame, {singleGame: true, gameNumber: i, tab: 'sgf'});
            };
            row.querySelector('.series-game-meta').append(replay);
          }
          panel.append(row);
        });
        return panel;
      }
      function seriesControls(host, m, wiki = false, horizontal = false) {
        let actions = host.querySelector('.series-actions');
        if (!actions) {
          // An archive node can have verified game details without a published
          // series score. Retain its ordinary result card, adding only actions.
          const summary = host.firstElementChild;
          actions = document.createElement('span');
          actions.className = 'series-actions';
          if (wiki) {
            const row = summary.insertRow();
            row.className = 'series-footer archive-game-footer';
            const cell = row.insertCell();
            cell.colSpan = 3;
            cell.append(actions);
            summary.querySelector('caption')?.remove();
          } else {
            const footer = document.createElement('div');
            footer.className = 'match-bottom-bar series-footer archive-game-footer';
            footer.append(actions);
            summary.append(footer);
            summary.querySelector('.match-top-bar .match-details-btn')?.remove();
          }
        }
        const open = expandedSeries.has(seriesKey(m.id));
        if (m.subgames?.length) {
          const toggle = document.createElement('button');
          toggle.type = 'button'; toggle.className = 'series-toggle';
          toggle.setAttribute('data-expand-entry', '');
          toggle.textContent = open ? '收起' : '展开';
          toggle.setAttribute('aria-expanded', String(open));
          toggle.setAttribute('aria-label', `${open ? '收起' : '展开'}逐局比赛`);
          toggle.onclick = event => {
            event.stopPropagation();
            if (open) expandedSeries.delete(seriesKey(m.id)); else expandedSeries.add(seriesKey(m.id));
            renderCurrentBracket(allData[currentEditionId]); requestDraw();
            [...canvas.querySelectorAll('.series-toggle')].find(b => b.closest('[data-series-id]')?.dataset.seriesId === m.id)?.focus({preventScroll: true});
          };
          actions.append(toggle);
        }
        const details = document.createElement('button');
        details.type = 'button'; details.className = 'series-details match-details-btn'; details.textContent = '详情';
        details.onclick = event => {event.stopPropagation(); showMatchDetails(m);};
        actions.append(details);
        if (open && m.subgames?.length) {
          host.append(createSeriesGameList(m.subgames, {variant: wiki ? 'wiki' : 'card', horizontal}));
        }
      }
      function createSeriesNode(m, wiki, top = 0, horizontal = false, extra = {}) {
        const node = document.createElement('div');
        node.className = 'series-node'; node.dataset.seriesId = m.id;
        node.style.top = top + 'px';
        const open = expandedSeries.has(seriesKey(m.id)) && Boolean(m.subgames?.length);
        if (open) {
          node.classList.add('is-series-expanded');
          if (wiki) {
            node.classList.add('wiki-series-expanded');
          }
        }
        const summary = wiki ? createWikiMatchTable(m, 0, extra) : createMatchCard(m, false, false, false, null, extra);
        summary.style.removeProperty('top');
        node.append(summary);
        seriesControls(node, m, wiki, horizontal);
        return node;
      }

      function stageNodesForRounds(mainRounds, data, opts = {}) {
        return M.stageNodesForRounds(mainRounds, data, opts);
      }

      function createAutoAdvanceNode(node, wiki) {
        const card = document.createElement(wiki ? 'table' : 'div');
        card.className = (wiki ? 'wiki-match-table' : 'match-card') + ' auto-advance-node';
        card.id = (wiki ? 'wiki-match-' : 'match-') + node.id;
        card.dataset.autoAdvance = 'true';
        const label = (node.winner?.name_zh || '') + ' · 不战晋级';
        card.title = '原签所载：对侧首轮双负，本轮未对局';
        if (wiki) {
          card.insertRow().insertCell().textContent = label;
        } else {
          card.textContent = label;
        }
        return card;
      }

      function resolveKnockoutPlan(roundsView, data, opts = {}) {
        if (opts.disconnected) return {
          plan: null, roundsMatches: roundsView.mainRounds.map(round => round.matches.slice()),
          mainRounds: roundsView.mainRounds, doubleLanes: null, doubleBlocks: null,
        };
        if (opts.archiveGraph) return {
          plan: null, roundsMatches: roundsView.mainRounds.map(round => round.matches),
          mainRounds: roundsView.mainRounds, doubleLanes: null, doubleBlocks: null,
        };
        const isPrelimTree = Boolean(opts?.prelimTree);
        const checkDouble = !isPrelimTree || opts.doublePrelim || currentEdges.some(e => e.kind === 'loser');
        const hasDoubleElimination = checkDouble && M.doubleEliminationLanes(roundsView.mainRounds, currentEdges);
        const stageNodes = stageNodesForRounds(roundsView.mainRounds, data, opts);
        // 只有届次资料能对上「首轮局数 + 2×第二轮局数」的参赛人数时，第二轮才可能
        // 整场轮空（20 人本赛 = 4 + 2×8）。缺局的完整签表人数对不上，不把空来源当轮空；
        // 没有登记规模的旧届次只在明确记录过轮空时放宽。
        const bracketSize = Number(data.edition?.bracket_size);
        const impliedPlayers = (stageNodes[0]?.length || 0) + 2 * (stageNodes[1]?.length || 0);
        const allowByeTargets = isPrelimTree ? true
          : (Number.isInteger(bracketSize) && bracketSize > 0
            ? bracketSize === impliedPlayers
            : Number(data.edition?.bye_count) > 0);
        const plan = hasDoubleElimination ? null
          : window.GoViewerLayout.orderKnockoutStages(stageNodes, currentEdges, {allowByeTargets,
            entrantCount: isPrelimTree ? null : bracketSize,
            indexedPrelimBye: isPrelimTree && roundsView.mainRounds.every(r => r.indexed_prelim_bye === true), indexedDraw: Boolean(opts.indexedDraw)});
        // 轮空、分批入场不一定有合并赛段。没有固定签位模板时，从各出线局倒推，
        // 每条独立分支占一行。只排已有的线，不把第二轮第 2、3 局挤到首轮第 1、2 行。
        if (isPrelimTree && !plan && !hasDoubleElimination && currentEdges.length) {
          canvas.dataset.redrawTree = 'true';
          const games = new Map(stageNodes.flat().map(m => [m.id, m]));
          const seat = edge => {
            const source = games.get(edge.sourceId), target = games.get(edge.targetId);
            const winner = source?.winner?.id || source?.winner_id;
            const index = winner && target ? M.participants(target).findIndex(p => p.id === winner) : -1;
            return index < 0 ? 2 : index;
          };
          currentEdges = currentEdges.slice().sort((a,b) => seat(a) - seat(b));
        }
        const roundsMatches = plan ? plan.stages : stageNodes;
        const mainRounds = plan ? roundsView.mainRounds.map((round, i) => (
          !isPrelimTree && isFinalRoundName(round) && M.finalSeries(round, data)
            ? round
            : {...round, matches: plan.stages[i]}
        )) : roundsView.mainRounds;
        const doubleLanes = hasDoubleElimination || null;
        const doubleBlocks = doubleLanes ? M.doubleEliminationBlocks(mainRounds, currentEdges) : null;
        return {plan, roundsMatches, mainRounds, doubleLanes, doubleBlocks};
      }

      // 淘汰树里的单线接力（挑战者决定战→决赛、决赛对在位者）只有一名晋级者。
      // 逐局卡片比单局卡片高，量得的高度差会让接力点上下错位、连线出现折角；
      // 布局完成后按实际锚点把后续节点对齐到前驱轴线上。
      // 只在整段都是单线接力时对齐：轮空或晋级来源缺失的对局也只有一个前驱，
      // 但它在多场的赛段里已有自己的位置，硬挪会压到相邻对局框。
      function alignSingleFeederStages() {
        if (!currentEdges.length || canvas.dataset.doubleElimination === 'true' || canvas.dataset.archiveGraph === 'true' || canvas.dataset.redrawTree === 'true') return;
        const vertical = currentOrientation === 'vertical';
        const prefix = currentViewMode === 'wiki' ? 'wiki-match-' : 'match-';
        const canvasRect = canvas.getBoundingClientRect();
        const actualZoom = canvasRect.width / canvas.offsetWidth || zoomLevel || 1;
        const stageCount = new WeakMap();
        const siblingsOf = el => {
          const stage = el.closest('.modern-stage, .wiki-matches-stage');
          if (!stage) return 1;
          if (!stageCount.has(stage)) {
            stageCount.set(stage, [...stage.children].filter(child =>
              !child.classList.contains('third-place-container')
              && !child.classList.contains('wiki-third-place-box')).length);
          }
          return stageCount.get(stage);
        };
        const byTarget = new Map();
        for (const edge of currentEdges) {
          if (edge.kind === 'loser') continue;
          if (!byTarget.has(edge.targetId)) byTarget.set(edge.targetId, []);
          byTarget.get(edge.targetId).push(edge);
        }
        for (const [targetId, edges] of byTarget) {
          if (edges.length !== 1) continue;
          const target = document.getElementById(prefix + targetId);
          const source = document.getElementById(prefix + edges[0].sourceId);
          if (!target || !source) continue;
          if (siblingsOf(target) > 1) continue;
          const a = connectorAnchor(source), b = connectorAnchor(target);
          const delta = vertical
            ? a.cx - b.cx
            : a.cy - b.cy;
          if (Math.abs(delta) < 1) continue;
          // 紧凑表格式把表格包在定位用的系列节点里，位移要落在真正定位的容器上。
          const host = target.closest('.series-node') || target;
          const key = vertical ? 'left' : 'top';
          host.style[key] = (parseFloat(host.style[key]) || 0) + delta / actualZoom + 'px';
          // 对齐可能把节点推到赛段之外；只放大该赛段的既有尺寸，保证不被裁切。
          const stage = host.parentElement;
          if (!stage || !stage.matches('.modern-stage, .wiki-matches-stage')) continue;
          const sizeStyle = vertical ? 'width' : 'height';
          const limit = parseFloat(stage.style[sizeStyle]);
          const needed = (vertical ? host.offsetLeft + host.offsetWidth : host.offsetTop + host.offsetHeight);
          if (Number.isFinite(limit) && needed > limit + 0.5) stage.style[sizeStyle] = Math.ceil(needed) + 'px';
        }
      }

      function layoutArchiveGraph() {
        const vertical = currentOrientation === 'vertical';
        const stages = [...canvas.querySelectorAll('.modern-stage, .wiki-matches-stage')];
        if (!stages.length) return;
        const scale = canvas.getBoundingClientRect().width / canvas.offsetWidth || zoomLevel || 1;
        const nodes = stages.map(stage => [...stage.children].map(element => {
          const anchor = element.classList.contains('series-node') ? element.firstElementChild : element;
          const id = element.dataset.seriesId || element.dataset.layoutId || anchor.id.replace(/^(?:wiki-)?match-/, '');
          const box = element.getBoundingClientRect(), target = connectorAnchor(anchor);
          const anchorOffset = vertical
            ? (target.cx - box.left) / scale
            : (target.cy - box.top) / scale;
          return {id, element, width: element.offsetWidth, height: element.offsetHeight, anchorOffset};
        }));
        const arrange = (rows, edges) => window.GoViewerLayout.arrangeArchiveForest(
          rows, edges, vertical ? 24 : 30, vertical ? 'horizontal' : 'vertical');
        const redraw = canvas.dataset.redrawTree === 'true' && !canvas.dataset.prelimTree;
        const linkedIds = new Set(currentEdges.flatMap(edge => [edge.sourceId, edge.targetId]));
        const linkedStage = nodes.map(stage => !redraw || stage.some(node => linkedIds.has(node.id)));
        const layout = arrange(nodes.map((stage, index) => linkedStage[index] ? stage : []), currentEdges);
        const size = vertical ? 'width' : 'height';
        const pos = vertical ? 'left' : 'top';
        const standalone = nodes.map((stage, index) => linkedStage[index] ? null : arrange([stage], []));
        layout[size] = Math.max(layout[size], ...standalone.map(stage => stage?.[size] || 0));
        standalone.forEach((stage, index) => {
          if (!stage) return;
          const offset = (layout[size] - stage[size]) / 2;
          layout.stages[index] = stage.stages[0].map(node => ({...node, [pos]: node[pos] + offset}));
        });
        layout.stages.forEach((placed, index) => {
          for (const node of placed) {
            if (vertical) { node.element.style.left = node.left + 'px'; node.element.style.top = '0px'; }
            else node.element.style.top = node.top + 'px';
          }
          if (vertical) {
            stages[index].style.width = Math.max(220, layout.width) + 'px';
            stages[index].style.height = Math.max(80, ...placed.map(n => n.height + 16)) + 'px';
          } else stages[index].style.height = layout.height + 'px';
        });
      }

      function roundDateRangeText(round) {
        if (!showGameDates) return '';
        const raw = String(round?.date_range || '').trim();
        const isDateList = /^\d{4}-\d{2}-\d{2}(?:\s*[、,，/;]\s*\d{4}-\d{2}-\d{2})+$/.test(raw);
        const rawListDates = isDateList ? (raw.match(/\d{4}-\d{2}-\d{2}/g) || []) : [];
        const matchDates = (round?.matches || []).flatMap(m => [
          M.dateKey(m?.date),
          ...((m?.subgames || []).map(g => M.dateKey(g?.date)))
        ]);
        const dates = [...new Set([...rawListDates, ...matchDates].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
        if (dates.length >= 2 && (isDateList || !raw || !/[～~–—]|\d{4}-\d{2}-\d{2}\s*-\s*\d{2,4}/.test(raw))) {
          const first = dates[0], last = dates[dates.length - 1];
          return first.slice(0, 4) === last.slice(0, 4)
            ? `${first} ～ ${last.slice(5)}`
            : `${first} ～ ${last}`;
        }
        return raw || dates[0] || '';
      }

      function buildDropRefMap(mainRounds, doubleLanes, edges) {
        if (!doubleLanes || !edges?.length) return null;
        const laneOfMatch = new Map();
        const orderOfMatch = new Map();
        let seq = 0;
        mainRounds.forEach((r, ri) => {
          const laneMap = doubleLanes[ri] || {};
          (r.matches || []).forEach(m => {
            if (m?.id) {
              laneOfMatch.set(m.id, laneMap[m.id] || 'final');
              orderOfMatch.set(m.id, seq++);
            }
          });
        });
        const dropEdges = edges
          .filter(e => e.kind === 'loser' && laneOfMatch.get(e.sourceId) === 'winner' && laneOfMatch.get(e.targetId) === 'loser')
          .sort((a, b) => (orderOfMatch.get(a.sourceId) ?? 0) - (orderOfMatch.get(b.sourceId) ?? 0));
        if (!dropEdges.length) return null;
        const srcByMatch = new Map();
        const dstByMatch = new Map();
        let count = 0;
        for (const e of dropEdges) {
          let info = srcByMatch.get(e.sourceId);
          if (!info) {
            info = {code: `W${++count}`, player: e.player || ''};
            srcByMatch.set(e.sourceId, info);
          }
          if (!dstByMatch.has(e.targetId)) dstByMatch.set(e.targetId, []);
          dstByMatch.get(e.targetId).push({code: info.code, player: e.player || info.player});
        }
        return {srcByMatch, dstByMatch};
      }

      function finalsAwardFor(player, awards) {
        if (!awards?.champ || !player?.id) return null;
        if (M.samePlayer(awards.champ, player)) {
          return {role: 'champion', html: '<span class="finals-award-badge finals-champion finals-champion-label"><span>冠军</span></span>'};
        }
        if (awards.runner ? M.samePlayer(awards.runner, player) : true) {
          return {role: 'runner', html: '<span class="finals-award-badge finals-runner-label"><span>亚军</span></span>'};
        }
        return null;
      }

      function originBadgeHtml(player, originMap) {
        const origin = player?.id && originMap ? originMap[player.id] : null;
        if (!origin) return '';
        const title = `${origin.groupLabel}${origin.seed === 1 ? '胜者战出线' : '出线战晋级'}`;
        return `<span class="origin-group-badge" title="${esc(title)}">${esc(origin.tag)}</span>`;
      }

      function dropDstBadgeHtml(matchId, player, dropRefs) {
        const list = dropRefs?.dstByMatch?.get(matchId);
        if (!list?.length || !player) return '';
        const pName = player.name_zh || '';
        const hit = list.find(item => item.player && pName && item.player === pName)
          || (list.length === 1 && !list[0].player ? list[0] : null);
        if (!hit) return '';
        return `<span class="drop-ref-badge drop-ref-dst" title="来自胜者组 ${esc(hit.code)} 负者">↓${esc(hit.code)}</span>`;
      }

      function dropSrcBadgeHtml(matchId, player, won, isSeries, dropRefs) {
        if (isSeries || won) return '';
        const info = dropRefs?.srcByMatch?.get(matchId);
        if (!info) return '';
        const pName = player?.name_zh || '';
        if (info.player && pName && info.player !== pName) return '';
        return `<span class="drop-ref-badge drop-ref-src" title="负者落入败者组 ${esc(info.code)}">${esc(info.code)}</span>`;
      }

      // ----------------------------------------------------
      // View Mode A: Graphite workspace with aligned advancement stages.
      // ----------------------------------------------------
      function setExportTree(view, rounds, stages, doubleLanes) {
        if (doubleLanes) { exportTree = null; return; }
        const scoped = rounds.map((r, i) => ({...r, matches: stages[i].filter(Boolean)}));
        if (view.thirdPlaceRound?.matches?.length) scoped.push(view.thirdPlaceRound);
        exportTree = {rounds: scoped, edges: currentEdges};
      }

      function renderModernBracket(data, roundsView = extractRoundsData(data), leagueMode = false, opts = {}) {
        const isPrelimTree = Boolean(opts?.prelimTree);
        canvas.querySelectorAll('.round-col').forEach(col => col.remove());
        const vertical = currentOrientation === 'vertical';
        const {plan, roundsMatches, mainRounds, doubleLanes, doubleBlocks} = resolveKnockoutPlan(roundsView, data, opts);
        setExportTree(roundsView, mainRounds, roundsMatches, doubleLanes);
        const dropRefs = doubleLanes && !doubleBlocks ? buildDropRefMap(mainRounds, doubleLanes, currentEdges) : null;
        canvas.dataset.binaryTree = String(Boolean(plan));
        canvas.dataset.doubleElimination = String(Boolean(doubleLanes));
        const {thirdPlaceRound} = roundsView;
        const stages = [], containers = [];
        const measureNode = (id, element) => {
          const box = element.getBoundingClientRect(), anchor = connectorAnchor(element);
          const scale = canvas.getBoundingClientRect().width / canvas.offsetWidth || zoomLevel || 1;
          return {id, height:element.offsetHeight, width:element.offsetWidth, element,
            anchorOffset:(vertical ? anchor.cx - box.left : anchor.cy - box.top) / scale};
        };
        let third = null;
        mainRounds.forEach((round, index) => {
          const final = !opts.archiveGraph && !isPrelimTree && isFinalRoundName(round);
          const games = roundsMatches[index];
          const column = document.createElement('div');
          column.className = 'round-col'; column.dataset.roundOrder = round.round_order;
          const dateSpan = roundDateRangeText(round);
          const playedCount = round.matches.filter(m => !m.visualAutoAdvance).length;
          const countLabel = playedCount ? playedCount + (opts.archiveGraph ? '场对阵' : '局') : '';
          const roundDateText = [dateSpan, countLabel].filter(Boolean).join(' · ');
          column.innerHTML = `<div class="round-header">
            <div class="round-title" ${round.source_rounds ? '' : `data-object-table="rounds" data-object-id="${esc(round.id)}" role="button" tabindex="0"`} title="${round.source_rounds ? '按赛制合并显示的原始赛段' : '编辑赛段资料'}"><span class="round-step">${String(index + 1).padStart(2,'0')}</span>${esc(M.roundDisplayName(round, data?.tournament?.id, data?.edition?.id))}</div>
            <div class="round-date">${esc(roundDateText)}</div>
            </div><div class="modern-stage round-matches"></div>`;
          column.querySelector('.round-title').title = M.hideRoundParticipantCount(round.source_round_name || round.round_name);
          canvas.appendChild(column);
          const stage = column.querySelector('.modern-stage'); containers.push(stage);
          const nodes = [];
          const summary = final ? M.finalSeries(round, data) : null;
          if (final && summary) {
            const detachedGames = leagueMode;
            const finalGames = summary.subgames || round.matches;
            const group = document.createElement('div');
            group.className = 'finals-container';
            group.id = 'match-' + finalGames[0].id;
            const finalTitle = M.isSingleGameFinal(data) ? '决赛' : `决赛 · ${data.edition.finals_type || '番棋'}`;
            const champ = data.champion?.id ? data.champion : null;
            const runner = data.runner_up?.id ? data.runner_up : null;
            const finalsAwards = champ ? {champ, runner} : null;
            const series = finalGames.length > 1;
            const card = createMatchCard(series ? summary : finalGames[0], !series, false, !series, null, {
              originMap: index === 0 ? opts?.originMap : null,
              finalsAwards,
              finalTitle,
              finalsScore: series ? (data.edition.finals_score || summary.series_score || '—') : '',
            });
            card.id = 'match-game-' + finalGames[0].id;
            group.appendChild(card);
            if (series) {
              group.appendChild(createSeriesGameList(finalGames, {variant: 'card', horizontal: detachedGames}));
              const footer = document.createElement('div');
              footer.className = 'match-bottom-bar finals-actions';
              const details = document.createElement('button');
              details.type = 'button'; details.className = 'series-details'; details.textContent = '详情';
              details.onclick = () => showMatchDetails({...finalGames[0], subgames: finalGames, isFinalSeries: true});
              footer.appendChild(details);
              group.appendChild(footer);
            }
            if (detachedGames) detachLeagueFinalGames(group);
            stage.appendChild(group);
            nodes.push(measureNode(finalGames[0].id, group));
            if (thirdPlaceRound?.matches.length) {
              const box = document.createElement('div'); box.className = 'third-place-container';
              box.innerHTML = '<div class="third-place-badge-title">三四名决赛</div>';
              thirdPlaceRound.matches.forEach(game => box.appendChild(createMatchCard(game, false, true)));
              stage.appendChild(box); third = {element:box, height:box.offsetHeight, width:box.offsetWidth};
            }
          } else {
            const nodeExtra = {originMap: index === 0 ? opts?.originMap : null, dropRefs};
            games.forEach(game => {
              const card = game.visualAutoAdvance ? createAutoAdvanceNode(game, false) : game.isSeries || game.series_score
                ? createSeriesNode(game, false, 0, false, nodeExtra)
                : createMatchCard(game, false, false, false, null, nodeExtra);
              const lane = doubleLanes?.[index]?.[game.id] || '';
              if (lane) card.dataset.doubleLane = lane;
              stage.appendChild(card);
              nodes.push(measureNode(game.id, card));
            });
          }
          stages.push(nodes);
        });
        if (canvas.dataset.redrawTree === 'true') return layoutArchiveGraph();
        const preserveOrder = !opts.archiveGraph && data.edition?.draw_policy === 'redraw' && !plan;
        if (vertical) {
          const layout = doubleLanes ? window.GoViewerLayout.arrangeDoubleElimination(stages, doubleLanes, currentEdges, 18, 'horizontal', doubleBlocks)
            : plan?.byeCompact ? window.GoViewerLayout.arrangeByeHeadCompact(stages, plan.r0Slots, 18, 'horizontal')
            : plan?.hasByeFirstRound ? window.GoViewerLayout.arrangeBinaryWithByes(stages, plan.r0Slots, 18, 'horizontal')
            : plan?.stageSlots ? window.GoViewerLayout.arrangeMultiStageBye(stages, plan.stageSlots, plan.mergeIdx, 18, 'horizontal')
            : plan?.crossRelayIndex != null ? window.GoViewerLayout.arrangeCrossRelay(stages, plan.crossRelayIndex, 18, 'horizontal')
            : window.GoViewerLayout.arrangeAxis(stages, currentEdges, 18, preserveOrder, 'horizontal');
          layout.stages.forEach((nodes, idx) => {
            let rowHeight = 0;
            nodes.forEach(node => {
              node.element.style.left = node.left + 'px';
              node.element.style.top = '0px';
              rowHeight = Math.max(rowHeight, node.element.offsetHeight);
            });
            if (third && idx === layout.stages.length - 1) {
              rowHeight = Math.max(rowHeight, third.element.offsetHeight);
            }
            containers[idx].style.height = Math.max(80, rowHeight) + 'px';
          });
          let width = layout.width;
          if (third) {
            const finalsRight = Math.max(0, ...layout.stages.at(-1).map(p => p.left + p.width));
            third.element.style.left = finalsRight + 24 + 'px';
            third.element.style.top = '0px';
            width = Math.max(width, finalsRight + 24 + third.width);
          }
          containers.forEach(stage => stage.style.width = Math.max(220, width + (doubleLanes ? 50 : 0)) + 'px');
        } else {
          const layout = doubleLanes ? window.GoViewerLayout.arrangeDoubleElimination(stages, doubleLanes, currentEdges, 24, 'vertical', doubleBlocks)
            : plan?.byeCompact ? window.GoViewerLayout.arrangeByeHeadCompact(stages, plan.r0Slots, 24, 'vertical')
            : plan?.hasByeFirstRound ? window.GoViewerLayout.arrangeBinaryWithByes(stages, plan.r0Slots, 24, 'vertical')
            : plan?.stageSlots ? window.GoViewerLayout.arrangeMultiStageBye(stages, plan.stageSlots, plan.mergeIdx, 24, 'vertical')
            : plan?.crossRelayIndex != null ? window.GoViewerLayout.arrangeCrossRelay(stages, plan.crossRelayIndex, 24, 'vertical')
            : window.GoViewerLayout.arrange(stages, currentEdges, 24, preserveOrder);
          layout.stages.forEach(nodes => nodes.forEach(node => node.element.style.top = node.top + 'px'));
          let height = layout.height;
          if (third) {
            const finalsBottom = Math.max(0,...layout.stages.at(-1).map(p => p.top + p.height));
            third.element.style.top = finalsBottom + 24 + 'px';
            height = Math.max(height, finalsBottom + 24 + third.height);
          }
          containers.forEach(stage => stage.style.height = (height + (doubleLanes ? 50 : 0)) + 'px');
        }
        alignSingleFeederStages();
      }

      function exactGameDate(game) {
        if (game.isSeries || game.series_score || (game.date_precision && game.date_precision !== 'day')) return '';
        return M.dateKey(game.date) || '';
      }

      function gameDateLabel(game, date, year) {
        const shown = M.drawDisplayDateTime(game, date);
        const label = compactCardDate(shown.dateKey || date, year);
        return shown.startTime && label ? label + ' ' + shown.startTime + (shown.zone && shown.zone !== '北京时间' ? ' ' + shown.zone : '') : label;
      }

      function gameDateHtml(game) {
        const date = showGameDates && exactGameDate(game);
        if (!date) return '';
        const label = gameDateLabel(game, date, allData[currentEditionId]?.edition?.year);
        const shownDate = M.drawDisplayDateTime(game, date).dateKey || date;
        return `<time class="bracket-game-date" datetime="${esc(shownDate)}" title="${esc(shownDate)}">${esc(label)}</time>`;
      }

      function compactCardDate(fullDate, editionYear) {
        const text = String(fullDate || '').trim();
        if (!text || text === '日期未知') return '—';
        const yearStr = editionYear != null ? String(editionYear) : '';
        const range = /^(\d{4})-(\d{2})-(\d{2})\s*[~～—-]\s*(\d{4})-(\d{2})-(\d{2})$/.exec(text);
        if (range) {
          const [, y1, m1, d1, y2, m2, d2] = range;
          const prefix1 = yearStr && y1 === yearStr ? '' : `${y1}-`;
          if (y1 === y2 && m1 === m2) return `${prefix1}${m1}-${d1}～${d2}`;
          if (y1 === y2) return `${prefix1}${m1}-${d1}～${m2}-${d2}`;
          const prefix2 = yearStr && y2 === yearStr ? '' : `${y2}-`;
          return `${prefix1}${m1}-${d1}～${prefix2}${m2}-${d2}`;
        }
        return yearStr ? text.replace(new RegExp('\\b' + yearStr + '-', 'g'), '') : text;
      }

      // Order only the rows of the card. The source players, stones and
      // destination slots remain attached to their recorded sides.
      function drawPlayers(m) {
        const pair = M.participants(m);
        return m.draw_first_id && pair[1]?.id===m.draw_first_id ? [pair[1], pair[0]] : pair;
      }

      function createMatchCard(m, isFinalSubgame, isThirdPlace, singleGame = isFinalSubgame, gameNumber = null, extra = {}) {
        if (singleGame) m = M.singleGamePresentation(m);
        const card = document.createElement('div');
        card.className = 'match-card' + (isThirdPlace ? ' match-card-third-place' : '');
        card.id = 'match-' + m.id; card.dataset.matchId = m.id;
        card.dataset.objectTable = 'matches'; card.dataset.objectId = m.id;
        card.dataset.nextId = isThirdPlace ? '' : (m.next_match_id || '');
        card.setAttribute('role', 'group');
        const players = drawPlayers(m), winner = m.winner || {};
        const hasWinner = Boolean(winner.id);
        const isSeries = Boolean(m.isSeries || m.series_score);
        const status = M.matchStatus(m);
        const result = hasWinner ? (isSeries && m.series_score ? `${m.series_score} 胜出` : M.winnerLabel(m)) : M.matchResult(m);

        card.title = [m.tooltip, !isSeries && !m.black_player_id && !m.white_player_id
          ? (m.draw_first_id ? '执色未知，按签位显示' : '黑白未知，按记录顺序显示') : '', result].filter(Boolean).join('\n');
        const unchosen = extra.archiveGraph && players.filter(p => p?.id).length === 1;
        const emptyName = unchosen ? '待选' : '轮空 / 待定';
        const row = (p, slot) => {
          const won = hasWinner && M.samePlayer(winner, p);
          const lost = hasWinner && !won;
          let score = '';
          if (isSeries) {
            const numeric = /^(\d+)-(\d+)$/.exec(m.series_score || '');
            const wScore = m.winner_score ?? (numeric ? numeric[1] : '');
            const lScore = m.loser_score ?? (numeric ? numeric[2] : '');
            if (m.player_scores) score = m.player_scores[slot];
            else if (won) score = wScore;
            else if (hasWinner) score = lScore;
          } else if (won) {
            score = M.winnerLabel(m);
          }
          const originBadge = originBadgeHtml(p, extra.originMap);
          const dstBadge = dropDstBadgeHtml(m.id, p, extra.dropRefs);
          const srcBadge = !score ? dropSrcBadgeHtml(m.id, p, won, isSeries, extra.dropRefs) : '';
          const award = finalsAwardFor(p, extra.finalsAwards);
          const roleClass = award ? (award.role === 'champion' ? ' is-finals-champion' : ' is-finals-runner') : '';
          return `<div class="player-row${extra.finalsScore ? ' finals-matchup-row' : ''}${won ? ' winner' : lost ? ' loser' : ''}${roleClass}" data-player-name="${esc(p.name_zh || '轮空 / 待定')}" data-player-id="${esc(p.id || '')}" role="button" tabindex="0">
            <div class="player-info">
              ${p.id ? getFlagSvg(p, m) : ''}<span class="player-name">${eventPlayerName(p, emptyName, m)}</span>${originBadge}${dstBadge}</div>
            ${award ? award.html : ''}<span class="player-outcome">${srcBadge || esc(score ?? '')}</span>${stoneBox(m,p)}</div>`;
        };
        // 决赛逐局卡片按顺序显示“第N局”；导入用的 SRC- 来源编号只用于溯源，不当标题。
        const matchCode = extra.finalTitle || (isThirdPlace ? '季军战'
          : gameNumber === null ? (m.draw_group || m.bracket_code || '对局' + (m.match_number || ''))
          : M.seriesGameLabel(m, gameNumber));
        const statusPill = !isSeries && !hasWinner && (M.isDraw(m) || status === 'no_result' || status === 'scheduled')
          ? `<span class="match-status-pill">${esc(M.statusLabel(m))}</span>` : '';
        const quickEdit = !isSeries ? quickEditButton(m) : '';
        const detailsBtn = !isSeries
          ? '<button class="match-details-btn" type="button" aria-label="查看对局详情">详情</button>' : '';
        card.innerHTML = `<div class="match-top-bar"><span class="match-code">${esc(matchCode)}</span>${statusPill}
          ${extra.finalsScore ? `<strong class="finals-score${extra.finalsScore.length > 6 ? ' is-long' : ''}">${esc(extra.finalsScore)}</strong>` : `<span class="match-date">${gameDateHtml(m)}${!publicMode && M.dateConflictInEdition(m, allData[currentEditionId]) ? ' 待核' : ''}</span>`}${detailsBtn}</div>
          ${players.map(row).join('')}
          ${isSeries && !extra.finalsScore ? `<div class="match-bottom-bar series-footer">${seriesMarks(m)}<span class="series-actions"></span></div>`
            : quickEdit ? `<div class="match-bottom-bar match-edit-bar edit-only">${quickEdit}</div>` : ''}`;
        card.querySelectorAll('.player-row').forEach(el => {
          const id = el.dataset.playerId;
          el.onclick = event => { if (id) { event.stopPropagation(); window.showPlayer(id); } };
          el.onkeydown = event => {if (event.key === 'Enter' || event.key === ' ') {event.preventDefault(); el.click();}};
        });
        const details = card.querySelector('.match-details-btn');
        if (details) details.onclick = event => {event.stopPropagation(); showMatchDetails(m, {singleGame: !!singleGame, gameNumber});};
        if (!isSeries) {
          card.onclick = event => {
            if (document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.()) return;
            if (event.target.closest('button, select, a')) return;
            showMatchDetails(m, {singleGame: !!singleGame, gameNumber});
          };
        }
        return card;
      }

      // ----------------------------------------------------
      // View Mode B: Wikipedia Compact (Classic Paper Style)
      // ----------------------------------------------------
      function renderWikiBracket(data, roundsView = extractRoundsData(data), leagueMode = false, opts = {}) {
        const isPrelimTree = Boolean(opts?.prelimTree);
        const columns = canvas.querySelectorAll(".round-col");
        columns.forEach(col => col.remove());

        const vertical = currentOrientation === 'vertical';
        const meta = indexList.find(x => x.id === currentEditionId) || {};
        const {plan, roundsMatches, mainRounds, doubleLanes, doubleBlocks} = resolveKnockoutPlan(roundsView, data, opts);
        setExportTree(roundsView, mainRounds, roundsMatches, doubleLanes);
        const dropRefs = doubleLanes && !doubleBlocks ? buildDropRefMap(mainRounds, doubleLanes, currentEdges) : null;
        const byeCompact = Boolean(plan?.byeCompact);
        canvas.dataset.binaryTree = String(Boolean(plan));
        canvas.dataset.doubleElimination = String(Boolean(doubleLanes));
        const {thirdPlaceRound} = roundsView;
        if (mainRounds.length === 0) return;

        // Detect 32-player bracket (16 matches in R1, 8 in R2)
        const is32PlayerCompact = !opts.disconnected && !opts.archiveGraph && !isPrelimTree && !vertical && !plan && !doubleLanes && mainRounds[0]?.matches.length === 16 && mainRounds[1]?.matches.length === 8 &&
          mainRounds[0].matches.every((m, i) => currentEdges.some(e => e.sourceId === m.id && e.kind === 'winner' && e.targetId === mainRounds[1].matches[Math.floor(i / 2)].id));

        // Detect 24-player or 48-player bracket where Round 1 has byes feeding Round 2
        // 24-player: R1 has 8 matches, R2 has 8 matches (8 players bye)
        // 48-player: R1 has 16 matches, R2 has 16 matches (16 players bye)
        const is24Or48Compact = !opts.disconnected && !opts.archiveGraph && !isPrelimTree && !vertical && !is32PlayerCompact && !doubleLanes && (function() {
          if (mainRounds.length < 2) return false;
          const isGroupStage = (mainRounds[0]?.matches || []).some(m => /^GRP-/.test(m.bracket_code || ''));
          if (isGroupStage) return false;
          const r0Len = mainRounds[0]?.matches.length || 0;
          const r1Len = mainRounds[1]?.matches.length || 0;
          const r2Len = mainRounds[2]?.matches.length || 0;
          const size = data.edition?.bracket_size;
          if (size === 24 || (size !== 32 && r0Len === 8 && r1Len === 8 && (r2Len === 4 || mainRounds.length === 2))) return true;
          if (size === 48 || (size !== 32 && r0Len === 16 && r1Len === 16 && (r2Len === 8 || mainRounds.length === 2))) return true;
          return false;
        })();

        const matchSize = vertical ? 212 : 66;
        const gap = vertical ? 22 : 30;
        const pitch = matchSize + gap;
        const startOffset = 8;

        // Determine base match count
        let baseMatchCount = 8;
        if (is32PlayerCompact) {
          baseMatchCount = 8;
        } else if (is24Or48Compact) {
          baseMatchCount = roundsMatches[1]?.length || 8;
        } else if (plan?.hasByeFirstRound) {
          baseMatchCount = byeCompact ? (roundsMatches[1]?.length || 4) : (roundsMatches[1]?.length || 4) * 2;
        } else if (plan?.stageSlots) {
          baseMatchCount = (roundsMatches[plan.mergeIdx]?.length || 4) * (1 << plan.mergeIdx);
        } else if (roundsMatches.length > 0) {
          const r0Len = roundsMatches[0].length;
          const r1Len = roundsMatches[1]?.length || 0;
          if (r0Len === 2 * r1Len) {
            baseMatchCount = r0Len;
          } else if (r0Len <= r1Len) {
            baseMatchCount = r1Len;
          } else if (r0Len > 20) {
            baseMatchCount = Math.max(8, r1Len);
          } else {
            baseMatchCount = Math.max(r0Len, r1Len);
          }
        }

        let totalStageExtent = Math.max(vertical ? 420 : 640, startOffset * 2 + Math.max(baseMatchCount, ...roundsMatches.slice(0, -1).map(r => r.length)) * pitch);

        // Ensure stage extent is big enough if 3rd place match exists next to finals
        if (thirdPlaceRound && thirdPlaceRound.matches && thirdPlaceRound.matches.length > 0) {
          const estFinalsPos = totalStageExtent / 2 - matchSize / 2;
          const estThirdEnd = estFinalsPos + matchSize + 40 + (vertical ? matchSize : 80);
          if (estThirdEnd > totalStageExtent) {
            totalStageExtent = estThirdEnd + 24;
          }
        }

        const roundPositions = [];
        // Round 0 feeds Round 1 when every game has a confirmed next match; a 24-player
        // bracket can send two first-round winners into one second-round game, so the
        // games are ordered by their target instead of being forced 1-to-1.
        const firstTargets = roundsMatches[0].map(m => currentEdges.find(e => e.sourceId === m.id && e.kind === 'winner')?.targetId);
        const is1to1Feeder = roundsMatches.length >= 2 && roundsMatches[0].length <= roundsMatches[1].length &&
          firstTargets.every(Boolean);

        roundsMatches.forEach((matches, rIndex) => {
          const isFinalRound = !isPrelimTree && isFinalRoundName(mainRounds[rIndex]);
          const positions = [];

          if (is32PlayerCompact && rIndex === 0) {
            for (let k = 0; k < 8; k++) {
              const offset = startOffset + k * pitch;
              positions.push({ offset, center: offset + matchSize / 2 });
            }
          } else if (is32PlayerCompact && rIndex === 1) {
            for (let i = 0; i < 8; i++) {
              const offset = startOffset + i * pitch;
              positions.push({ offset, center: offset + matchSize / 2 });
            }
          } else if (is24Or48Compact && rIndex === 0) {
            const r1Count = roundsMatches[1]?.length || 8;
            for (let k = 0; k < r1Count; k++) {
              const offset = startOffset + k * pitch;
              positions.push({ offset, center: offset + matchSize / 2 });
            }
          } else if (is24Or48Compact && rIndex === 1) {
            for (let i = 0; i < matches.length; i++) {
              const offset = startOffset + i * pitch;
              positions.push({ offset, center: offset + matchSize / 2 });
            }
          } else if (plan?.hasByeFirstRound && rIndex === 0) {
            matches.forEach(m => {
              const slot = plan.r0Slots.get(m.id) ?? 0;
              const offset = startOffset + slot * pitch;
              positions.push({ offset, center: offset + matchSize / 2 });
            });
          } else if (plan?.hasByeFirstRound && rIndex === 1) {
            for (let j = 0; j < matches.length; j++) {
              // 紧凑轮空只有一轮来源：第二轮逐局占一个槽位；双来源轮空每场占两个槽位。
              const c = startOffset + (byeCompact ? j : 2 * j + 0.5) * pitch + matchSize / 2;
              positions.push({ offset: c - matchSize / 2, center: c });
            }
          } else if (plan?.stageSlots && rIndex < plan.mergeIdx) {
            const span = 1 << rIndex;
            const slotMap = plan.stageSlots[rIndex] || new Map();
            matches.forEach(m => {
              const s = slotMap.get(m.id) ?? 0;
              const c = startOffset + (s * span + (span - 1) / 2) * pitch + matchSize / 2;
              positions.push({ offset: c - matchSize / 2, center: c });
            });
          } else if (plan?.stageSlots && rIndex === plan.mergeIdx) {
            const span = 1 << plan.mergeIdx;
            for (let j = 0; j < matches.length; j++) {
              const c = startOffset + (j * span + (span - 1) / 2) * pitch + matchSize / 2;
              positions.push({ offset: c - matchSize / 2, center: c });
            }
          } else if (is1to1Feeder && rIndex === 0) {
            // Keep each first-round game aligned with its target, in target order.
            const nextMatches = roundsMatches[1] || [];
            const rank = id => {
              const found = nextMatches.findIndex(nm => nm.id === id);
              return found === -1 ? nextMatches.length : found;
            };
            const order = matches.map((m, mIdx) => ({ mIdx, t: rank(m.next_match_id) }))
              .sort((a, b) => a.t - b.t || a.mIdx - b.mIdx);
            order.forEach((item, k) => {
              const offset = startOffset + k * pitch;
              positions[item.mIdx] = { offset, center: offset + matchSize / 2 };
            });
          } else if (is1to1Feeder && rIndex === 1) {
            // Round 1 is the base of the knockout tree
            for (let i = 0; i < matches.length; i++) {
              const offset = startOffset + i * pitch;
              positions.push({ offset, center: offset + matchSize / 2 });
            }
          } else if (rIndex === 0) {
            for (let i = 0; i < matches.length; i++) {
              const offset = startOffset + i * pitch;
              positions.push({ offset, center: offset + matchSize / 2 });
            }
          } else {
            const prevPositions = roundPositions[rIndex - 1] || [];
            if (isFinalRound && matches.length === 1) {
              const prevLen = prevPositions.length;
              let c = totalStageExtent / 2;
              if (prevLen >= 2) {
                c = (prevPositions[0].center + prevPositions[prevLen - 1].center) / 2;
              } else if (prevLen === 1) {
                c = prevPositions[0].center;
              }
              positions.push({ offset: c - matchSize / 2, center: c });
            } else if (!opts.disconnected && prevPositions.length === 2 * matches.length) {
              // Standard binary fork reduction: center between parent pairs
              for (let j = 0; j < matches.length; j++) {
                const c = (prevPositions[j * 2].center + prevPositions[j * 2 + 1].center) / 2;
                positions.push({ offset: c - matchSize / 2, center: c });
              }
            } else if (plan && prevPositions.length === matches.length) {
              // 已确认的二叉树里的单线接力：整段沿用前驱轴线，不再平均分布。
              for (let j = 0; j < matches.length; j++) {
                const c = prevPositions[j].center;
                positions.push({ offset: c - matchSize / 2, center: c });
              }
            } else {
              // Fallback evenly distributed across extent
              const step = totalStageExtent / matches.length;
              for (let j = 0; j < matches.length; j++) {
                const c = j * step + step / 2;
                positions.push({ offset: c - matchSize / 2, center: c });
              }
            }
          }
          roundPositions.push(positions);
        });

        if (doubleLanes) {
          const axis = vertical ? 'horizontal' : 'vertical';
          const layout = window.GoViewerLayout.arrangeDoubleElimination(
            roundsMatches.map(matches => matches.map(m => ({id: m.id, width: matchSize, height: matchSize}))),
            doubleLanes, currentEdges, gap, axis, doubleBlocks);
          layout.stages.forEach((nodes, i) => {
            const byId = new Map(nodes.map(n => [n.id, n]));
            roundPositions[i] = roundsMatches[i].map(m => {
              const node = byId.get(m.id);
              return {offset: vertical ? node.left : node.top, center: node.center};
            });
          });
          totalStageExtent = Math.max(totalStageExtent, (vertical ? layout.width : layout.height) + startOffset * 2 + 50);
        }

        mainRounds.forEach((round, rIndex) => {
          const isFinalRound = !opts.archiveGraph && !isPrelimTree && isFinalRoundName(round);
          const isR1Compact = (is32PlayerCompact && rIndex === 0) || (is24Or48Compact && rIndex === 0);

          const matches = roundsMatches[rIndex];

          const col = document.createElement("div");
          col.className = `round-col ${isR1Compact ? 'wiki-col-r1-compact' : ''}${isFinalRound ? ' wiki-col-finals' : ''}`;
          col.dataset.roundOrder = round.round_order;
          const finalSummary = isFinalRound ? M.finalSeries(round, data) : null;

          const cleanTitle = M.roundDisplayName(round, data?.tournament?.id, data?.edition?.id) || `第${rIndex + 1}轮`;

          const dateText = showGameDates ? formatWikiDate(roundDateRangeText(round), cleanTitle) : '';
          const venueText = (rIndex === 0 && data.edition && data.edition.notes && data.edition.notes.includes("举办")) ? '' : '';

          const stageStyle = vertical ? `width: ${totalStageExtent}px;` : `height: ${totalStageExtent}px;`;
          col.innerHTML = `
            <div class="wiki-round-head">
              <div class="wiki-round-pill" ${round.source_rounds ? '' : `data-object-table="rounds" data-object-id="${esc(round.id)}" role="button" tabindex="0"`} title="${round.source_rounds ? '按赛制合并显示的原始赛段' : esc(M.hideRoundParticipantCount(round.source_round_name || '编辑赛段资料'))}">${esc(cleanTitle)}</div>
              <div class="wiki-date-label">${dateText}${venueText}</div>
            </div>
            <div class="wiki-matches-stage" style="${stageStyle}"></div>
          `;

          const stage = col.querySelector(".wiki-matches-stage");
          const positions = roundPositions[rIndex] || [];
          const placeNode = (el, offset) => {
            if (vertical) {
              el.style.top = '0px';
              el.style.left = `${offset}px`;
              el.dataset.wikiCenter = String(offset + matchSize / 2);
            } else {
              el.style.top = `${offset}px`;
            }
            return el;
          };

          if (is32PlayerCompact && rIndex === 0) {
            for (let k = 0; k < 8; k++) {
              const mA = round.matches[2 * k];
              const mB = round.matches[2 * k + 1];
              const pos = positions[k] || { offset: startOffset + k * pitch };
              stage.appendChild(createWikiR1BlockTable(mA, mB, pos.offset, k, opts?.originMap));
            }
          } else if (is24Or48Compact && rIndex === 0) {
            const nextRoundMatches = roundsMatches[1] || [];
            const r0Matches = round.matches || [];
            const usedR0Ids = new Set();

            const blocksData = nextRoundMatches.map((targetMatch, blockIndex) => {
              const [p1, p2] = M.participants(targetMatch);
              const slots = [
                { p: p1, slotIndex: 0 },
                { p: p2, slotIndex: 1 }
              ];
              // First pass: match by winner
              slots.forEach(slot => {
                if (!slot.p || (!slot.p.id && !slot.p.name_zh)) return;
                let m = r0Matches.find(cand => !usedR0Ids.has(cand.id) &&
                  cand.next_match_id === targetMatch.id && M.samePlayer(cand.winner, slot.p));
                if (!m) {
                  m = r0Matches.find(cand => !usedR0Ids.has(cand.id) && M.samePlayer(cand.winner, slot.p));
                }
                if (m) {
                  slot.match = m;
                  usedR0Ids.add(m.id);
                }
              });
              // Second pass: for unassigned slots, check pointing match if slot is undecided
              slots.forEach(slot => {
                if (slot.match) return;
                if (slot.p && (slot.p.id || slot.p.name_zh)) return;
                const preferredSlots = slot.slotIndex === 0 ? ['black', 'participant_1'] : ['white', 'participant_2'];
                let m = r0Matches.find(cand => !usedR0Ids.has(cand.id) &&
                  cand.next_match_id === targetMatch.id && preferredSlots.includes(cand.next_slot));
                if (!m) {
                  m = r0Matches.find(cand => !usedR0Ids.has(cand.id) && cand.next_match_id === targetMatch.id);
                }
                if (m) {
                  slot.match = m;
                  usedR0Ids.add(m.id);
                }
              });
              return { targetMatch, slots, blockIndex };
            });

            blocksData.forEach(({ targetMatch, slots, blockIndex }) => {
              const pos = positions[blockIndex] || { offset: startOffset + blockIndex * pitch };
              stage.appendChild(createWiki24Or48BlockTable(targetMatch, slots, pos.offset, blockIndex, opts?.originMap));
            });
          } else if (finalSummary) {
            const pos = positions[0] || { offset: totalStageExtent / 2 - matchSize / 2 };
            const finalExtra = {originMap: rIndex === 0 ? opts?.originMap : null, dropRefs};
            const node = createWikiFinalsTable(round, meta, data, vertical ? 0 : pos.offset, leagueMode, finalExtra);
            if (leagueMode) detachLeagueFinalGames(node);
            stage.appendChild(placeNode(node, pos.offset));

            // Standalone 3rd place box placed beside/underneath the finals without connecting lines
            if (thirdPlaceRound && thirdPlaceRound.matches && thirdPlaceRound.matches.length > 0) {
              const thirdMatch = thirdPlaceRound.matches[0];
              const thirdOffset = pos.offset + matchSize + 40;
              const box = createWikiThirdPlaceBox(thirdMatch, vertical ? 0 : thirdOffset);
              if (vertical) {
                box.style.top = '0px';
                box.style.left = `${thirdOffset}px`;
                box.style.right = 'auto';
              }
              stage.appendChild(box);
            }
          } else {
            const nodeExtra = {originMap: rIndex === 0 ? opts?.originMap : null, dropRefs, archiveGraph: opts.archiveGraph};
            matches.forEach((m, mIdx) => {
              const pos = positions[mIdx] || { offset: startOffset + mIdx * pitch };
              const el = m.visualAutoAdvance ? createAutoAdvanceNode(m, true) : m.isSeries || m.series_score
                ? createSeriesNode(m, true, vertical ? 0 : pos.offset, false, nodeExtra)
                : createWikiMatchTable(m, vertical ? 0 : pos.offset, nodeExtra);
              const lane = doubleLanes?.[rIndex]?.[m.id] || '';
              if (lane) el.dataset.doubleLane = lane;
              stage.appendChild(placeNode(el, pos.offset));
            });
          }

          canvas.appendChild(col);
        });
        canvas.querySelectorAll('.wiki-matches-stage').forEach(stage => {
          if (vertical) stage.dataset.baseWidth = totalStageExtent;
          else stage.dataset.baseHeight = totalStageExtent;
        });
        window.GoNumbering?.decorate?.(canvas);
        centerWikiMatches({compactLeague: leagueMode});
        alignSingleFeederStages();
      }

      function centerWikiMatches({compactLeague = false} = {}) {
        if (canvas.dataset.archiveGraph === 'true' || canvas.dataset.redrawTree === 'true') { layoutArchiveGraph(); return; }
        const stages = [...canvas.querySelectorAll('.wiki-matches-stage')];
        if (!stages.length) return;
        const vertical = currentOrientation === 'vertical';
        const actualZoom = canvas.getBoundingClientRect().width / canvas.offsetWidth || zoomLevel;
        if (vertical) {
          const nodes = stages.map(stage => [...stage.children].filter(node => !node.classList.contains('wiki-third-place-box')).map(element => {
            if (!element.dataset.wikiCenter) element.dataset.wikiCenter = (parseFloat(element.style.left) || 0) + 94;
            const rect = element.getBoundingClientRect(), anchor = connectorAnchor(element);
            return {element, baseCenter: Number(element.dataset.wikiCenter), width: element.offsetWidth,
              anchorOffset: (anchor.cx - rect.left) / actualZoom};
          }));
          const layout = window.GoViewerLayout.centerWikiStagesHorizontal(nodes, 20, 8);
          let width = Math.max(layout.width, ...stages.map(stage => Number(stage.dataset.baseWidth) || 0));
          layout.stages.forEach((placements, i) => {
            placements.forEach(p => { p.element.style.left = p.left + 'px'; p.element.style.top = '0px'; });
            const third = stages[i].querySelector(':scope > .wiki-third-place-box');
            if (third) {
              const right = Math.max(0, ...placements.map(p => p.left + p.width));
              third.style.left = right + 36 + 'px';
              third.style.top = '0px';
              third.style.right = 'auto';
              width = Math.max(width, right + 36 + third.offsetWidth + 24);
            }
          });
          stages.forEach(stage => {
            stage.style.width = width + 'px';
            const tallest = Math.max(76, ...[...stage.children].map(el => el.offsetHeight + 16));
            stage.style.height = tallest + 'px';
          });
          return;
        }
        const nodes = stages.map(stage => [...stage.children].filter(node => !node.classList.contains('wiki-third-place-box')).map(element => {
          if (!element.dataset.wikiCenter) element.dataset.wikiCenter = (parseFloat(element.style.top) || 0) + 29;
          const rect = element.getBoundingClientRect(), anchor = connectorAnchor(element);
          return {element, baseCenter: Number(element.dataset.wikiCenter), height: element.offsetHeight,
            anchorOffset: (anchor.cy - rect.top) / actualZoom};
        }));
        const layout = window.GoViewerLayout.centerWikiStages(nodes);
        let height = Math.max(layout.height, ...stages.map(stage => Number(stage.dataset.baseHeight) || 0));
        layout.stages.forEach((placements, i) => {
          placements.forEach(p => p.element.style.top = p.top + 'px');
          const third = stages[i].querySelector(':scope > .wiki-third-place-box');
          if (third) {
            const bottom = Math.max(0, ...placements.map(p => p.top + p.height));
            third.style.top = bottom + 40 + 'px';
            height = Math.max(height, bottom + 40 + third.offsetHeight + 24);
          }
        });
        // The knockout row below a matrix only needs the space its nodes paint;
        // the tree's minimum height would push detached per-game cards far away.
        if (compactLeague || stages[0].closest('.league-knockout')) {
          height = 8 + Math.max(0, ...stages.flatMap(stage =>
            [...stage.children].map(node => node.offsetTop + node.offsetHeight)));
        }
        stages.forEach(stage => {
          stage.style.height = height + 'px';
        });
      }

      function bindWikiDetailsCells(root, selector, match, options = {}) {
        if (!match) return;
        root.querySelectorAll(selector).forEach(cell => {
          cell.addEventListener('click', event => {
            if (document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.()) return;
            event.stopPropagation();
            showMatchDetails(match, options);
          });
        });
      }

      function createWiki24Or48BlockTable(targetMatch, slots, top, blockIndex, originMap = null) {
        const table = document.createElement("table");
        table.className = "wiki-match-table wiki-r1-block-table wiki-bye-table";
        table.id = `wiki-r1-bye-block-${blockIndex}`;
        table.dataset.blockIndex = blockIndex;
        table.dataset.targetId = targetMatch?.id || "";
        table.style.top = `${top}px`;

        const blockMatches = slots.map(s => s.match).filter(Boolean);

        function renderSlotRow(slot) {
          const m = slot.match;
          if (m) {
            const winner = m.winner || {};
            const [cand1, cand2] = M.participants(m);
            const spoilerHidden = Boolean(window.GoViewerSpoiler?.isHidden?.());
            const advancing = spoilerHidden ? cand1 : (winner.id ? winner : (slot.p?.id ? slot.p : cand1));
            const opponent = M.samePlayer(advancing, cand1) ? cand2 : cand1;

            const advName = advancing.name_zh || "待定";
            const advNat = advancing.nationality || "UNK";

            const oppName = opponent.name_zh || "待定";
            const oppNat = opponent.nationality || "UNK";

            const isDecided = !!winner.id;
            const resultRaw = isDecided ? (M.winnerLabel(m) || '胜') : M.matchResult(m);
            const resultText = String(resultRaw);

            const advStoneTd = stoneBox(m, advancing, 'td') || '<td class="player-stone wiki-stone-cell wiki-col-s1"></td>';
            const oppStoneTd = stoneBox(m, opponent, 'td') || '<td class="player-stone wiki-stone-cell wiki-col-s2"></td>';

            return `
              <tr class="wiki-r1-row wiki-bye-match-row" data-match-id="${esc(m.id)}" id="wiki-match-${esc(m.id)}" data-next-id="${esc(targetMatch.id)}" data-object-table="matches" data-object-id="${esc(m.id)}">
                <td class="wiki-r1-player wiki-col-p1 ${isDecided ? 'winner' : ''}" data-player-name="${esc(advName)}" data-player-id="${esc(advancing.id || '')}">
                  ${getFlagSvg(advancing, m)}<span class="wiki-pname">${eventPlayerName(advancing, advName, m)}</span>${originBadgeHtml(advancing, originMap)}
                </td>
                ${advStoneTd}
                <td class="wiki-r1-score wiki-col-res ${isDecided ? 'winner-score' : ''}" title="${esc(resultRaw)}">${esc(resultText)}${gameDateHtml(m)}</td>
                <td class="wiki-r1-player wiki-col-p2 wiki-r1-opponent${isDecided ? ' is-loser' : ''}" data-player-name="${esc(oppName)}" data-player-id="${esc(opponent.id || '')}">
                  ${getFlagSvg(opponent, m)}<span class="wiki-pname">${eventPlayerName(opponent, oppName, m)}</span>${originBadgeHtml(opponent, originMap)}
                </td>
                ${oppStoneTd}
              </tr>
            `;
          } else {
            const p = slot.p || {};
            const pName = p.name_zh || "轮空/待定";
            const pNat = p.nationality || "UNK";
            const byeSourceId = `bye-${targetMatch.id}-${slot.slotIndex}`;

            if (p.name_zh && !currentEdges.some(e => e.sourceId === byeSourceId && e.targetId === targetMatch.id)) {
              currentEdges.push({
                sourceId: byeSourceId,
                targetId: targetMatch.id,
                player: p.name_zh,
                kind: 'bye'
              });
            }

            return `
              <tr class="wiki-r1-row wiki-bye-empty-row" data-bye-id="${esc(byeSourceId)}" id="wiki-match-${esc(byeSourceId)}" data-next-id="${esc(targetMatch.id)}" data-player-name="${esc(pName)}">
                <td colspan="2" class="wiki-r1-player wiki-col-p1 wiki-bye-player" data-player-name="${esc(pName)}" data-player-id="${esc(p.id || '')}">
                  ${p.id ? getFlagSvg(p, targetMatch) : ''}<span class="wiki-pname">${eventPlayerName(p, pName, targetMatch, {fallbackCurrent: false})}</span>
                </td>
                <td class="wiki-r1-score wiki-col-res wiki-bye-empty-score"></td>
                <td colspan="2" class="wiki-r1-player wiki-col-p2 wiki-bye-cell text-muted">
                  <span class="wiki-bye-text">轮空</span>
                </td>
              </tr>
            `;
          }
        }

        table.innerHTML = '<colgroup><col class="wiki-r1-col-p1"><col class="wiki-r1-col-stone"><col class="wiki-r1-col-res"><col class="wiki-r1-col-p2"><col class="wiki-r1-col-stone"></colgroup>' + renderSlotRow(slots[0]) + renderSlotRow(slots[1]);

        if (blockMatches.length > 0) {
          const caption = document.createElement('caption');
          caption.className = 'wiki-details-caption';
          blockMatches.forEach((m, i) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'match-details-btn';
            button.textContent = blockMatches.length === 1 ? '首轮详情' : `首轮${i + 1}详情`;
            button.onclick = e => { e.stopPropagation(); showMatchDetails(m); };
            caption.appendChild(button);
            const quick = document.createElement('span');
            quick.innerHTML = quickEditButton(m);
            if (quick.firstChild) caption.appendChild(quick.firstChild);
          });
          table.appendChild(caption);
        }

        bindWikiTracking(table);
        slots.forEach(slot => {
          if (!slot.match) return;
          const row = table.querySelector(`tr[data-match-id="${CSS.escape(slot.match.id)}"]`);
          if (row) bindWikiDetailsCells(row, '.wiki-r1-score, .wiki-stone-cell', slot.match);
        });

        return table;
      }

      function createWikiR1BlockTable(mA, mB, top, blockIndex, originMap = null) {
        const table = document.createElement("table");
        table.className = "wiki-r1-block-table";
        table.id = `wiki-r1-block-${blockIndex}`;
        table.dataset.blockIndex = blockIndex;
        table.dataset.matchAId = mA?.id || "";
        table.dataset.matchBId = mB?.id || "";
        table.style.top = `${top}px`;

        function renderRow(m) {
          if (!m) return `<tr class="wiki-r1-row"><td colspan="5" class="wiki-r1-player text-center text-muted">轮空</td></tr>`;
          const [p1, p2] = M.participants(m);
          const winner = m.winner || {};
          const isDecided = !!winner.id;

          const spoilerHidden = Boolean(window.GoViewerSpoiler?.isHidden?.());
          let adv = p1, opp = p2;
          if (!spoilerHidden && isDecided && M.samePlayer(winner, p2)) {
            adv = p2;
            opp = p1;
          }

          const advName = adv.name_zh || "待定";
          const advNat = adv.nationality || "UNK";

          const oppName = opp.name_zh || "待定";
          const oppNat = opp.nationality || "UNK";

          const resultRaw = isDecided ? (M.winnerLabel(m) || '胜') : M.matchResult(m);
          const resultText = String(resultRaw);

          const advStoneTd = stoneBox(m, adv, 'td') || '<td class="player-stone wiki-stone-cell wiki-col-s1"></td>';
          const oppStoneTd = stoneBox(m, opp, 'td') || '<td class="player-stone wiki-stone-cell wiki-col-s2"></td>';

          return `
            <tr class="wiki-r1-row" data-match-id="${esc(m.id)}" id="wiki-match-${esc(m.id)}" data-next-id="${esc(m.next_match_id || '')}" data-object-table="matches" data-object-id="${esc(m.id)}">
              <td class="wiki-r1-player wiki-col-p1 ${isDecided ? 'winner' : ''}" data-player-name="${esc(advName)}" data-player-id="${esc(adv.id || '')}">
                ${getFlagSvg(adv, m)}<span class="wiki-pname">${eventPlayerName(adv, advName, m)}</span>${originBadgeHtml(adv, originMap)}
              </td>
              ${advStoneTd}
              <td class="wiki-r1-score wiki-col-res ${isDecided ? 'winner-score' : ''}" title="${esc(resultRaw)}">
                ${esc(resultText)}${gameDateHtml(m)}
              </td>
              <td class="wiki-r1-player wiki-col-p2 wiki-r1-opponent${isDecided ? ' is-loser' : ''}" data-player-name="${esc(oppName)}" data-player-id="${esc(opp.id || '')}">
                ${getFlagSvg(opp, m)}<span class="wiki-pname">${eventPlayerName(opp, oppName, m)}</span>${originBadgeHtml(opp, originMap)}
              </td>
              ${oppStoneTd}
            </tr>
          `;
        }

        table.innerHTML = '<colgroup><col class="wiki-r1-col-p1"><col class="wiki-r1-col-stone"><col class="wiki-r1-col-res"><col class="wiki-r1-col-p2"><col class="wiki-r1-col-stone"></colgroup>' + renderRow(mA) + renderRow(mB);
        const caption = document.createElement('caption');
        caption.className = 'wiki-details-caption';
        [mA, mB].forEach((m, i) => {
          if (!m) return;
          const button = document.createElement('button');
          button.type = 'button'; button.className = 'match-details-btn';
          button.textContent = `对局${i + 1}详情`;
          button.onclick = e => { e.stopPropagation(); showMatchDetails(m); };
          caption.appendChild(button);
          const quick=document.createElement('span');quick.innerHTML=quickEditButton(m);if(quick.firstChild)caption.appendChild(quick.firstChild);
        });
        table.appendChild(caption);

        bindWikiTracking(table);
        [mA, mB].forEach(m => {
          if (!m) return;
          const row = table.querySelector(`tr[data-match-id="${CSS.escape(m.id)}"]`);
          if (row) bindWikiDetailsCells(row, '.wiki-r1-score, .wiki-stone-cell', m);
        });

        if (table.dataset.matchId) addDetailsButton(table, mForDetails(table.dataset.matchId));
        return table;
      }

      function createWikiMatchTable(m, top, detailOptions = {}) {
        if (detailOptions.singleGame) m = M.singleGamePresentation(m);
        const table = document.createElement("table");
        table.className = "wiki-match-table";
        table.id = `wiki-match-${m.id}`;
        table.dataset.matchId = m.id;
        table.dataset.objectTable = 'matches'; table.dataset.objectId = m.id;
        table.dataset.nextId = m.next_match_id || "";
        table.style.top = `${top}px`;

        const isSeries = Boolean(m.isSeries || m.series_score);
        if (isSeries && (m.tooltip || m.series_score)) {
          if (detailOptions.archiveGraph) {
            table.title = [m.series_score && `比分 ${m.series_score}`, m.tooltip].filter(Boolean).join('\n');
          } else {
            table.title = m.tooltip ? `半决赛番棋 (${m.series_score}):\n${m.tooltip}` : `半决赛番棋 (${m.series_score})`;
          }
        }

        const [p1, p2] = drawPlayers(m);
        const winner = m.winner || {};

        const unchosen = detailOptions.archiveGraph && [p1, p2].filter(p => p?.id).length === 1;
        const p1Name = p1.name_zh || (unchosen ? "待选" : "轮空/待定");
        const p2Name = p2.name_zh || (unchosen ? "待选" : "轮空/待定");
        const p1Nat = p1.nationality || "UNK";
        const p2Nat = p2.nationality || "UNK";

        const isP1Win = M.samePlayer(winner, p1);
        const isP2Win = M.samePlayer(winner, p2);

        let p1Score = '', p2Score = '';
        if (isSeries) {
          const numeric = /^(\d+)-(\d+)$/.exec(m.series_score || '');
          const wScore = m.winner_score ?? (numeric ? numeric[1] : '');
          const lScore = m.loser_score ?? (numeric ? numeric[2] : '');
          p1Score = m.player_scores?.[0] ?? (isP1Win ? wScore : (isP2Win ? lScore : ''));
          p2Score = m.player_scores?.[1] ?? (isP2Win ? wScore : (isP1Win ? lScore : ''));
        } else {
          p1Score = isP1Win ? M.winnerLabel(m) : M.isDraw(m) ? M.matchResult(m) : '';
          p2Score = isP2Win ? M.winnerLabel(m) : M.isDraw(m) ? M.matchResult(m) : '';
        }

        const p1Origin = originBadgeHtml(p1, detailOptions.originMap);
        const p2Origin = originBadgeHtml(p2, detailOptions.originMap);
        const p1Dst = dropDstBadgeHtml(m.id, p1, detailOptions.dropRefs);
        const p2Dst = dropDstBadgeHtml(m.id, p2, detailOptions.dropRefs);
        const p1Src = !p1Score ? dropSrcBadgeHtml(m.id, p1, isP1Win, isSeries, detailOptions.dropRefs) : '';
        const p2Src = !p2Score ? dropSrcBadgeHtml(m.id, p2, isP2Win, isSeries, detailOptions.dropRefs) : '';
        const showOpts = {singleGame: Boolean(detailOptions.singleGame)};
        const isDecided = isP1Win || isP2Win;

        table.innerHTML = `
          <tr class="wiki-player-row ${isP1Win ? 'winner' : (isDecided ? 'is-loser' : '')}" data-player-name="${esc(p1Name)}" data-player-id="${esc(p1.id || '')}">
            <td class="wiki-name-td">${p1.id ? getFlagSvg(p1, m) : ''}<span class="wiki-pname">${eventPlayerName(p1, p1Name, m)}</span>${p1Origin}${p1Dst}</td>
            <td class="wiki-score-td ${isP1Win ? 'winner-score' : ''}" title="${esc(M.matchResult(m))}">${p1Src || esc(p1Score)}</td>${stoneBox(m,p1,'td')}
          </tr>
          <tr class="wiki-player-row ${isP2Win ? 'winner' : (isDecided ? 'is-loser' : '')}" data-player-name="${esc(p2Name)}" data-player-id="${esc(p2.id || '')}">
            <td class="wiki-name-td">${p2.id ? getFlagSvg(p2, m) : ''}<span class="wiki-pname">${eventPlayerName(p2, p2Name, m)}</span>${p2Origin}${p2Dst}</td>
            <td class="wiki-score-td ${isP2Win ? 'winner-score' : ''}" title="${esc(M.matchResult(m))}">${p2Src || esc(p2Score)}</td>${stoneBox(m,p2,'td')}
          </tr>
        `;

        bindWikiTracking(table);
        const dateHtml = gameDateHtml(m);
        if (dateHtml) table.createTFoot().innerHTML = `<tr><td class="wiki-game-day" colspan="${table.rows[0].cells.length}">${dateHtml}</td></tr>`;
        bindWikiDetailsCells(table, '.wiki-score-td, .wiki-stone-cell', m, showOpts);

        if (isSeries) {
          const row = table.insertRow(); row.className = 'series-footer';
          const cell = row.insertCell(); cell.colSpan = 2;
          cell.innerHTML = `<div class="series-footer-content">${seriesMarks(m)}<span class="series-actions"></span></div>`;
        } else if (table.dataset.matchId) addDetailsButton(table, m, showOpts);
        return table;
      }

      // Standalone 3rd Place Match Box (Wiki Mode, No Connector Lines)
      function createWikiThirdPlaceBox(m, top) {
        const container = document.createElement("div");
        container.className = "wiki-third-place-box";
        container.style.position = "absolute";
        container.style.top = `${top}px`;
        container.style.left = "0";
        container.style.right = "0";

        const p1 = m.black_player?.id ? m.black_player : (m.participant_1 || {});
        const p2 = m.white_player?.id ? m.white_player : (m.participant_2 || {});
        const winner = m.winner || {};

        const p1Name = p1.name_zh || "轮空/待定";
        const p2Name = p2.name_zh || "轮空/待定";
        const p1Nat = p1.nationality || "UNK";
        const p2Nat = p2.nationality || "UNK";

        const isP1Win = M.samePlayer(winner, p1);
        const isP2Win = M.samePlayer(winner, p2);
        const isDecided = isP1Win || isP2Win;

        const dateStr = gameDateHtml(m);

        container.innerHTML = `
          <div class="wiki-third-title">三四名决赛${dateStr}</div>
          <table class="wiki-match-table wiki-third-table" id="wiki-match-${esc(m.id)}" data-match-id="${esc(m.id)}" data-next-id="" data-object-table="matches" data-object-id="${esc(m.id)}">
            <tr class="wiki-player-row ${isP1Win ? 'winner' : (isDecided ? 'is-loser' : '')}" data-player-name="${esc(p1Name)}" data-player-id="${esc(p1.id || '')}">
              <td class="wiki-name-td">${getFlagSvg(p1, m)}<span class="wiki-pname">${eventPlayerName(p1, p1Name, m)}</span></td>
              <td class="wiki-score-td ${isP1Win ? 'winner-score' : ''}" title="${esc(M.matchResult(m))}">${esc(isP1Win ? M.winnerLabel(m) : '')}</td>${stoneBox(m,p1,'td')}
            </tr>
            <tr class="wiki-player-row ${isP2Win ? 'winner' : (isDecided ? 'is-loser' : '')}" data-player-name="${esc(p2Name)}" data-player-id="${esc(p2.id || '')}">
              <td class="wiki-name-td">${getFlagSvg(p2, m)}<span class="wiki-pname">${eventPlayerName(p2, p2Name, m)}</span></td>
              <td class="wiki-score-td ${isP2Win ? 'winner-score' : ''}" title="${esc(M.matchResult(m))}">${esc(isP2Win ? M.winnerLabel(m) : '')}</td>${stoneBox(m,p2,'td')}
            </tr>
          </table>
        `;

        bindWikiTracking(container);
        bindWikiDetailsCells(container, '.wiki-score-td, .wiki-stone-cell', m);

        const thirdTable = container.querySelector('table');
        addDetailsButton(thirdTable, m);
        return container;
      }

      function createWikiFinalsTable(round, meta, data, top, horizontal = false, extra = {}) {
        const summary = M.finalSeries(round, data);
        const champ = data.champion?.id ? data.champion : null;
        function championButton(match) {
          const champEl = document.createElement('button');
          champEl.type = 'button';
          champEl.setAttribute('aria-label', '高亮冠军 ' + champ.name_zh + ' 的对局');
          champEl.setAttribute('aria-pressed', String(pinnedTrack?.id === champ.id));
          champEl.className = 'finals-champion wiki-finals-champion';
          champEl.dataset.playerId = champ.id;
          champEl.dataset.playerName = champ.name_zh;
          champEl.innerHTML = `${getFlagSvg(champ, match)}<span class="finals-champion-name">${esc(champ.name_zh)}</span><span class="finals-champion-label">冠军</span>`;
          return champEl;
        }
        if (!summary) {
          const table = createWikiMatchTable(round.matches[0], top, extra);
          if (!champ) return table;
          const wrap = document.createElement('div');
          wrap.className = 'series-node wiki-finals-node';
          wrap.style.top = top + 'px';
          table.style.removeProperty('top');
          wrap.append(table);
          wrap.append(championButton(round.matches[0]));
          return wrap;
        }
        const isSeries = Boolean(summary.isSeries || summary.series_score);
        const node = isSeries ? createSeriesNode(summary, true, top, horizontal, extra) : (() => {
          const wrap = document.createElement('div');
          wrap.className = 'series-node';
          wrap.style.top = top + 'px';
          const table = createWikiMatchTable(summary, 0, extra);
          table.style.removeProperty('top');
          wrap.append(table);
          return wrap;
        })();
        node.classList.add('wiki-finals-node');
        if (champ) {
          const champEl = championButton(summary);
          const list = node.querySelector(':scope > .series-games');
          if (list) node.insertBefore(champEl, list);
          else node.append(champEl);
        }
        return node;
      }

      // ----------------------------------------------------
      // View Mode C: Stage Draw Board (Bottom-to-Top Date-Grouped Exhibition)
      // ----------------------------------------------------
      function formatDrawDateLabel(value, editionYear) {
        if (!value || value === '—') return '';
        const text = String(value).trim();
        const yearPrefix = editionYear ? new RegExp('\\b' + String(editionYear) + '-', 'g') : null;
        return yearPrefix ? text.replace(yearPrefix, '') : text;
      }

      function isHorizontalDrawName(name) {
        const text = String(name || '').trim();
        return !text || text === '—' || /[A-Za-z0-9]/.test(text) || text.length > 6;
      }

      function renderDrawSlip(m, p, winnerId) {
        const hasPlayer = Boolean(p && (p.id || p.name_zh));
        const name = p?.name_zh || '—';
        const displayName = M.participantDisplayName(p) || '—';
        const won = Boolean(winnerId && p?.id && winnerId === p.id);
        const lost = Boolean(winnerId && hasPlayer && p?.id && winnerId !== p.id);
        const color = !(m.isSeries || m.series_score) && p?.id
          ? (m.black_player_id === p.id ? 'black' : m.white_player_id === p.id ? 'white' : '') : '';
        const tag = p?.id ? 'button' : 'div';
        const horizontal = isHorizontalDrawName(displayName);
        const attrs = p?.id
          ? `type="button" data-player-id="${esc(p.id)}" data-player-name="${esc(name)}"`
          : `data-player-name="${esc(hasPlayer ? name : '')}"`;
        return `<${tag} class="draw-player-slip${won ? ' is-winner' : (lost ? ' is-loser' : '')}${!hasPlayer ? ' is-empty' : ''}" ${attrs}>
          <span class="draw-slip-flag">${p?.id ? getFlagSvg(p, m) : ''}</span>
          <span class="draw-slip-name${horizontal ? ' is-horizontal-name' : ''}" title="${esc(displayName)}">${esc(displayName)}</span>
          <span class="draw-slip-meta">${color ? `<i class="stone-icon stone-${color}" title="执${color === 'black' ? '黑' : '白'}" aria-label="执${color === 'black' ? '黑' : '白'}"></i>` : ''}${eventRank(p, m)}</span>
        </${tag}>`;
      }

      function renderDrawBoardBracket(data, roundsView = extractRoundsData(data)) {
        setExportTree(roundsView, roundsView.mainRounds, stageNodesForRounds(roundsView.mainRounds, data));
        if (data.edition?.draw_policy === 'redraw') {
          exportTree.edges = M.foxArchiveEdges(roundsView, {requireWinnerSlot: true});
        }
        canvas.querySelectorAll('.round-col, .draw-board').forEach(el => el.remove());
        const mainRounds = roundsView.mainRounds || [];
        const {thirdPlaceRound} = roundsView;
        if (!mainRounds.length) return;

        const board = document.createElement('div');
        board.className = 'draw-board';
        const archiveDraw = data.tournament?.id === 'fox_popularity_open' &&
          mainRounds.some(r => r.matches.some(m => /^FOX-\d+-\d+-SUM$/i.test(m.bracket_code || '')));
        if (archiveDraw) {
          board.dataset.archiveDraw = 'true';
          const heading = document.createElement('div');
          heading.className = 'archive-board-note';
          heading.textContent = '按实际轮次和比赛日编排，连线仅显示已核实的晋级关系。';
          board.appendChild(heading);
        }
        const editionYear = data.edition?.year;
        const finalRound = mainRounds.find(isFinalRoundName);
        const finalId = finalRound?.matches[0]?.id;

        mainRounds.forEach((round, rIndex) => {
          const isFinal = isFinalRoundName(round);
          const isSf = isSemifinalRoundName(round);
          const cleanTitle = M.roundDisplayName(round, data?.tournament?.id, data?.edition?.id) || `第${rIndex + 1}轮`;

          if (isFinal) {
            const foxSummary = data.tournament?.id === 'fox_popularity_open' &&
              /^FOX-\d+-\d+-SUM$/i.test(round.matches?.[0]?.bracket_code || '') ? round.matches[0] : null;
            const summary = foxSummary || M.finalSeries(round, data);
            const games = M.orderSeriesGames(foxSummary ? foxSummary.subgames : (summary?.subgames || round.matches || []), round);
            const row = document.createElement('section');
            row.className = 'draw-stage-row draw-final-stage';
            row.dataset.roundId = round.id;
            row.dataset.roundOrder = round.round_order;

            const finalDate = showGameDates && formatDrawDateLabel(round.date_range || games[0]?.date || '', editionYear);
            const finalsType = data.edition?.finals_type || '';
            const plaqueHtml = `<div class="draw-group-plaque draw-final-plaque"${round.source_rounds ? '' : ` data-object-table="rounds" data-object-id="${esc(round.id)}" role="button" tabindex="0"`} title="${round.source_rounds ? '按赛制合并显示的原始赛段' : '编辑赛段资料'}">
              <span class="draw-plaque-round">${esc(cleanTitle)}</span>
              ${finalDate ? `<span class="draw-plaque-date">${esc(finalDate)}</span>` : ''}
              ${finalsType ? `<span class="draw-plaque-date">${esc(finalsType)}</span>` : ''}
            </div>`;

            const targetMatch = summary || games[0];
            const champion = data.champion?.id ? data.champion
              : (summary?.isFinalSeries || M.isSingleGameFinal(data) ? summary?.winner : null);
            const championName = champion?.name_zh || '';
            const scoreLabel = M.displayFinalsScore({finals_score: summary?.series_score}, data);
            const pairPlayers = targetMatch ? M.participants(targetMatch) : [{}, {}];
            const matchId = targetMatch?.id || round.id;

            const unit = document.createElement('div');
            unit.className = 'draw-final-unit';
            if (targetMatch) { unit.id = 'draw-match-' + matchId; unit.dataset.matchId = matchId; }
            unit.innerHTML = `
              ${champion?.id ? `<div class="draw-winner-box draw-champion-box is-decided" data-player-name="${esc(championName)}" data-player-id="${esc(champion.id)}">
                <div class="draw-winner-main">
                  ${getFlagSvg(champion, targetMatch)}
                  <span class="draw-winner-name">${esc(championName)}</span>
                </div>
                ${scoreLabel ? `<div class="draw-winner-result">${esc(scoreLabel)}</div>` : ''}
              </div>
              <div class="draw-final-stem" aria-hidden="true"></div>` : ''}
              <div class="draw-final-matchup">
                <div class="draw-final-pair">
                  ${pairPlayers.map(p => {
                    const pName = p?.name_zh || '—';
                    const isChamp = Boolean(champion?.id && p?.id === champion.id);
                    const isLost = Boolean(champion?.id && p?.id && p.id !== champion.id);
                    const tag = p?.id ? 'button' : 'span';
                    return `<${tag} ${p?.id ? `type="button" data-player-id="${esc(p.id)}"` : ''} class="draw-final-player${isChamp ? ' is-winner' : (isLost ? ' is-loser' : '')}${!p?.id && !p?.name_zh ? ' is-empty' : ''}" data-player-name="${esc(p?.id ? pName : '')}">${p?.id ? getFlagSvg(p, targetMatch) : ''}<span>${eventPlayerName(p, pName, targetMatch)}</span></${tag}>`;
                  }).join('<span class="draw-final-vs">vs</span>')}
                </div>
                ${games.length ? `<div class="draw-final-games">${games.map((g, idx) => {
                  const st = M.matchStatus(g);
                  const text = st === 'no_result' ? '无胜负' : st === 'scheduled' ? '未开赛' : st === 'pending' ? '—' : (g.winner?.name_zh ? `${g.winner.name_zh}胜` : M.winnerLabel(g));
                  const label = archiveDraw ? M.foxArchiveGameLabel(g)
                    : /^FINAL(?:-\d+)?$/i.test(g.bracket_code || '') ? `第${idx + 1}局` : M.seriesGameLabel(g, idx);
                  return `<button type="button" class="draw-final-game-chip" data-final-game-id="${esc(g.id)}" data-final-game-index="${idx}" title="${showGameDates ? esc(M.dateLabel(g.date)) + ' \u00b7 ' : ''}${esc(M.matchResult(g))}">${esc(label)} · ${esc(text)}${gameDateHtml(g)}</button>`;
                }).join('')}</div>` : ''}
                ${targetMatch ? `<div class="draw-unit-actions"><button type="button" class="match-details-btn">详情</button></div>` : ''}
              </div>`;

            unit.querySelector('.draw-champion-box')?.addEventListener('click', () => {
              if (champion?.id) window.showPlayer(champion.id);
            });
            unit.querySelectorAll('[data-player-id]').forEach(el => {
              el.addEventListener('click', e => { e.stopPropagation(); window.showPlayer(el.dataset.playerId); });
            });
            unit.querySelectorAll('[data-final-game-id]').forEach(btn => {
              btn.addEventListener('click', e => {
                e.stopPropagation();
                const g = games.find(item => item.id === btn.dataset.finalGameId);
                if (g) showMatchDetails(M.singleGamePresentation(g), {singleGame: true, gameNumber: Number(btn.dataset.finalGameIndex)});
              });
            });
            unit.querySelector('.match-details-btn')?.addEventListener('click', e => {
              e.stopPropagation();
              if (summary && games.length > 1) showMatchDetails(summary);
              else if (targetMatch) showMatchDetails(targetMatch);
            });

            const wrap = document.createElement('div');
            wrap.className = 'draw-final-row';
            wrap.insertAdjacentHTML('afterbegin', plaqueHtml);
            if (targetMatch || data.edition?.draw_policy !== 'redraw') wrap.appendChild(unit);


            if (thirdPlaceRound?.matches?.length) {
              const tm = thirdPlaceRound.matches[0];
              const [tp1, tp2] = M.participants(tm);
              const tw = tm.winner?.id ? tm.winner : {};
              const thirdBox = document.createElement('div');
              thirdBox.className = 'draw-third-unit';
              thirdBox.id = 'draw-match-' + tm.id;
              thirdBox.dataset.matchId = tm.id;
              thirdBox.dataset.objectTable = 'matches';
              thirdBox.dataset.objectId = tm.id;
              thirdBox.innerHTML = `
                <div class="draw-third-title">三四名决赛${gameDateHtml(tm)}</div>
                <div class="draw-winner-box${tw.id ? ' is-decided' : ''}" data-track-id="${esc(tw.id || '')}" data-player-name="${esc(tw.id ? tw.name_zh : '')}">
                  <div class="draw-winner-main">${tw.id ? getFlagSvg(tw, tm) : ''}<span class="draw-winner-name">${esc(tw.name_zh || '—')}</span></div>
                  <div class="draw-winner-result">${esc(tw.id ? M.winnerLabel(tm) : M.matchResult(tm))}</div>
                </div>
                <div class="draw-final-pair">
                  ${[tp1, tp2].map(p => {
                    const pName = p?.name_zh || '—';
                    const isThirdWin = Boolean(tw.id && p?.id === tw.id);
                    const isThirdLose = Boolean(tw.id && p?.id && p.id !== tw.id);
                    const tag = p?.id ? 'button' : 'span';
                    return `<${tag} ${p?.id ? `type="button" data-player-id="${esc(p.id)}"` : ''} class="draw-final-player${isThirdWin ? ' is-winner' : (isThirdLose ? ' is-loser' : '')}" data-player-name="${esc(p?.id ? pName : '')}">${p?.id ? getFlagSvg(p, tm) : ''}<span>${eventPlayerName(p, pName, tm)}</span></${tag}>`;
                  }).join('<span class="draw-final-vs">vs</span>')}
                </div>
                <div class="draw-unit-actions"><button type="button" class="match-details-btn">详情</button></div>`;
              thirdBox.querySelectorAll('[data-player-id]').forEach(el => {
                el.addEventListener('click', e => { e.stopPropagation(); window.showPlayer(el.dataset.playerId); });
              });
              thirdBox.querySelector('.match-details-btn')?.addEventListener('click', e => { e.stopPropagation(); showMatchDetails(tm); });
              wrap.appendChild(thirdBox);
            }
            row.appendChild(wrap);
            board.appendChild(row);
            return;
          }

          const archiveNodes = (round.matches || []).some(m =>
            data.tournament?.id === 'fox_popularity_open' && /^FOX-\d+-\d+-SUM$/i.test(m.bracket_code || ''));
          const roundMatches = isSf && !archiveNodes ? aggregateSemifinalMatches(round, finalId) : (round.matches || []);
          const groups = M.groupRoundMatchesForDrawView(round, roundMatches);
          if (!groups.length && round.date_range && data.edition?.draw_policy === 'redraw') {
            groups.push({label: round.date_range, matches: []});
          }
          const row = document.createElement('section');
          row.className = 'draw-stage-row' + (isSf ? ' draw-sf-stage' : '');
          row.dataset.roundId = round.id;
          row.dataset.roundOrder = round.round_order;

          if (archiveDraw) {
            const banner = document.createElement('div');
            banner.className = 'archive-stage-heading';
            banner.innerHTML = '<strong>' + esc(cleanTitle) + '</strong><span>' + roundMatches.length + ' 场对阵</span>';
            row.appendChild(banner);
          }
          const groupsWrap = document.createElement('div');
          groupsWrap.className = 'draw-stage-groups';

          groups.forEach(group => {
            const groupEl = document.createElement('div');
            groupEl.className = 'draw-date-group';
            if (group.matches.length > 8) groupEl.classList.add('is-multi-row');
            const dayLabel = formatDrawDateLabel(group.label, editionYear);
            const dateLabel = !showGameDates ? '' : group.startTime ? dayLabel + ' ' + group.startTime + (group.zone && group.zone !== '北京时间' ? ' ' + group.zone : '') : dayLabel;

            const plaque = document.createElement('div');
            plaque.className = 'draw-group-plaque';
            if (!round.source_rounds) {
              plaque.dataset.objectTable = 'rounds';
              plaque.dataset.objectId = round.id;
              plaque.setAttribute('role', 'button');
              plaque.tabIndex = 0;
              plaque.title = '编辑赛段资料';
            }
            plaque.innerHTML = archiveDraw && showGameDates
              ? '<span class="draw-plaque-date">' + esc(dateLabel || '日期未公布') + '</span>'
              : `<span class="draw-plaque-round">${esc(cleanTitle)}</span>${dateLabel ? `<span class="draw-plaque-date">${esc(dateLabel)}</span>` : ''}`;

            const unitsEl = document.createElement('div');
            unitsEl.className = 'draw-group-units';
            if (group.matches.length > 8) unitsEl.classList.add('is-multi-row');

            const canReorderGroup = group.matches.length > 1 && group.matches.every(item => !item.isSeries && !item.series_score);

            group.matches.forEach((m, idx) => {
              const [p1, p2] = M.participants(m);
              const winnerId = m.winner?.id || m.winner_id || '';
              const winnerPlayer = winnerId ? ([p1, p2].find(p => p?.id === winnerId) || m.winner) : null;
              const isSeries = Boolean(m.isSeries || m.series_score);
              const status = M.matchStatus(m);
              const winnerName = winnerPlayer?.name_zh || '—';
              const resultNote = winnerId
                ? (isSeries && m.series_score ? m.series_score : M.winnerLabel(m))
                : (status === 'pending' ? '' : M.matchResult(m));

              const p1Win = Boolean(winnerId && p1?.id === winnerId);
              const p2Win = Boolean(winnerId && p2?.id === winnerId);
              const forkLeft = `<path class="draw-fork-branch${p1Win ? ' is-winner-branch' : ''}" data-track-id="${esc(p1?.id || '')}" data-player-name="${esc(p1?.id ? p1.name_zh : '')}" d="M 25 22 V 11 H 50 V 0"/>`;
              const forkRight = `<path class="draw-fork-branch${p2Win ? ' is-winner-branch' : ''}" data-track-id="${esc(p2?.id || '')}" data-player-name="${esc(p2?.id ? p2.name_zh : '')}" d="M 75 22 V 11 H 50 V 0"/>`;
              const forkPaths = p1Win ? forkRight + forkLeft : forkLeft + forkRight;

              const unit = document.createElement('div');
              unit.className = 'draw-match-unit' + (isSeries ? ' is-series' : '');
              unit.id = 'draw-match-' + m.id;
              unit.dataset.matchId = m.id;
              if (!isSeries) {
                unit.dataset.objectTable = 'matches';
                unit.dataset.objectId = m.id;
              }
              if (isSf) unit.dataset.sfUnit = '1';
              if (archiveDraw && m.next_match_id) unit.dataset.nextMatchId = m.next_match_id;

              const prevLocked = idx > 0 && Boolean(group.matches[idx - 1]?.review_locked);
              const nextLocked = idx < group.matches.length - 1 && Boolean(group.matches[idx + 1]?.review_locked);
              const reorderHtml = canReorderGroup
                ? `<button type="button" class="draw-reorder-btn edit-only" data-draw-move="-1" ${idx === 0 || m.review_locked || prevLocked ? 'disabled' : ''} title="${m.review_locked ? '已锁定' : '签位左移'}" aria-label="签位左移">◀</button><button type="button" class="draw-reorder-btn edit-only" data-draw-move="1" ${idx === group.matches.length - 1 || m.review_locked || nextLocked ? 'disabled' : ''} title="${m.review_locked ? '已锁定' : '签位右移'}" aria-label="签位右移">▶</button>`
                : '';

              unit.innerHTML = `
                <div class="draw-winner-box${winnerId ? ' is-decided' : ''}" data-track-id="${esc(winnerId)}" data-player-name="${esc(winnerId ? winnerName : '')}">
                  <div class="draw-winner-main">
                    ${winnerId && winnerPlayer ? getFlagSvg(winnerPlayer, m) : ''}
                    <span class="draw-winner-name">${esc(winnerName)}</span>
                  </div>
                  ${resultNote ? `<div class="draw-winner-result" title="${esc(M.matchResult(m))}">${esc(resultNote)}</div>` : ''}
                  ${isSeries && m.subgames?.length ? `<div class="draw-series-marks">${seriesMarks(m)}</div>` : ''}
                </div>
                ${canvas.dataset.disconnectedDraw === 'true' ? '' : `<svg class="draw-unit-fork" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true">${forkPaths}</svg>`}
                <div class="draw-unit-players">
                  ${renderDrawSlip(m, p1, winnerId)}
                  ${renderDrawSlip(m, p2, winnerId)}
                </div>
                ${gameDateHtml(m)}
                <div class="draw-unit-actions">
                  ${reorderHtml}
                  <button type="button" class="match-details-btn">详情</button>
                  ${quickEditButton(m)}
                </div>`;

              unit.querySelectorAll('.draw-player-slip').forEach(el => {
                if (el.dataset.playerId) {
                  el.addEventListener('click', e => { e.stopPropagation(); window.showPlayer(el.dataset.playerId); });
                }
              });
              unit.querySelector('.match-details-btn')?.addEventListener('click', e => {
                e.stopPropagation();
                showMatchDetails(m);
              });
              unit.querySelectorAll('[data-draw-move]').forEach(btn => {
                btn.addEventListener('click', e => {
                  e.stopPropagation();
                  const step = Number(btn.dataset.drawMove);
                  const targetIdx = idx + step;
                  if (targetIdx < 0 || targetIdx >= group.matches.length) return;
                  const reordered = group.matches.slice();
                  [reordered[idx], reordered[targetIdx]] = [reordered[targetIdx], reordered[idx]];
                  window.GoViewerEditor?.saveDrawOrder?.(reordered.map((item, pos) => ({id: item.id, draw_order: pos + 1})));
                });
              });

              unitsEl.appendChild(unit);
            });

            groupEl.append(plaque, unitsEl);
            groupsWrap.appendChild(groupEl);
          });

          row.appendChild(groupsWrap);
          board.appendChild(row);
        });

        canvas.appendChild(board);
      }

      function drawDrawBoardConnectors() {
        svg.innerHTML = '';
        const canvasRect = canvas.getBoundingClientRect();
        const actualZoom = canvasRect.width / canvas.offsetWidth || zoomLevel;
        const width = Math.max(canvas.scrollWidth, canvas.offsetWidth);
        const height = Math.max(canvas.scrollHeight, canvas.offsetHeight);
        svg.setAttribute('width', width); svg.setAttribute('height', height);
        svg.style.width = width + 'px'; svg.style.height = height + 'px';

        const archiveBoard = canvas.querySelector('.draw-board[data-archive-draw="true"]');
        if (archiveBoard) {
          const units = [...archiveBoard.querySelectorAll('[data-match-id]')];
          const targets = new Map(units.map(unit => [unit.dataset.matchId, unit]));
          for (const unit of units) {
            const target = targets.get(unit.dataset.nextMatchId);
            if (!target) continue;
            const fromBox = unit.querySelector('.draw-winner-box') || unit;
            const toBox = target.querySelector('.draw-final-matchup') || target;
            const a = fromBox.getBoundingClientRect();
            const b = toBox.getBoundingClientRect();
            const x1 = (a.left + a.width / 2 - canvasRect.left) / actualZoom;
            const x2 = (b.left + b.width / 2 - canvasRect.left) / actualZoom;
            const y1 = ((a.top > b.top ? a.top : a.bottom) - canvasRect.top) / actualZoom;
            const y2 = ((a.top > b.top ? b.bottom : b.top) - canvasRect.top) / actualZoom;
            const mid = (y1 + y2) / 2;
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', `M ${x1} ${y1} V ${mid} H ${x2} V ${y2}`);
            path.setAttribute('class', 'connector-path');
            path.dataset.sourceId = unit.dataset.matchId;
            path.dataset.targetId = target.dataset.matchId;
            path.dataset.playerName = fromBox.dataset.playerName || '';
            svg.appendChild(path);
          }
          return;
        }

        const finalUnit = canvas.querySelector('.draw-final-unit');
        const sfUnits = [...canvas.querySelectorAll('.draw-match-unit[data-sf-unit="1"]')];
        if (!finalUnit || sfUnits.length !== 2) return;
        const targetBox = finalUnit.querySelector('.draw-final-matchup') || finalUnit;
        const b = targetBox.getBoundingClientRect();
        const x2 = (b.left + b.width / 2 - canvasRect.left) / actualZoom;
        const y2 = (b.bottom - canvasRect.top) / actualZoom;

        sfUnits.forEach(sfUnit => {
          const sourceBox = sfUnit.querySelector('.draw-winner-box') || sfUnit;
          const a = sourceBox.getBoundingClientRect();
          const x1 = (a.left + a.width / 2 - canvasRect.left) / actualZoom;
          const y1 = (a.top - canvasRect.top) / actualZoom;
          const mid = (y1 + y2) / 2;
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', `M ${x1} ${y1} V ${mid} H ${x2} V ${y2}`);
          path.setAttribute('class', 'connector-path');
          path.dataset.sourceId = sfUnit.dataset.matchId || '';
          path.dataset.targetId = finalUnit.dataset.matchId || '';
          path.dataset.playerName = sourceBox.dataset.playerName || '';
          svg.appendChild(path);
        });
      }

      function syncDoubleLaneDivider() {
        canvas.querySelectorAll('.double-lane-divider').forEach(el => el.remove());
        if (canvas.dataset.doubleElimination !== 'true') return;
        const winners = [...canvas.querySelectorAll('[data-double-lane="winner"]')];
        const losers = [...canvas.querySelectorAll('[data-double-lane="loser"]')];
        if (!winners.length || !losers.length) return;
        const stages = [...canvas.querySelectorAll('.modern-stage, .wiki-matches-stage')];
        if (!stages.length) return;
        const vertical = currentOrientation === 'vertical';
        const canvasRect = canvas.getBoundingClientRect();
        const actualZoom = canvasRect.width / Math.max(1, canvas.offsetWidth) || zoomLevel || 1;
        const coord = (rect, key) => (rect[key] - (key === 'left' || key === 'right' ? canvasRect.left : canvasRect.top)) / actualZoom;
        const startKey = vertical ? 'top' : 'left';
        const endKey = vertical ? 'bottom' : 'right';
        const laneMaxKey = vertical ? 'right' : 'bottom';
        const laneMinKey = vertical ? 'left' : 'top';
        const wMax = Math.max(...winners.map(el => coord(connectorAnchor(el), laneMaxKey)));
        const lMin = Math.min(...losers.map(el => coord(connectorAnchor(el), laneMinKey)));
        if (!(lMin > wMax + 12)) return;

        const stageRects = stages.map(s => s.getBoundingClientRect());
        const start = Math.min(...stageRects.map(rect => coord(rect, startKey)));
        const stageEnd = Math.max(...stageRects.map(rect => coord(rect, endKey)));
        // The grand final is shared by both lanes. Stop before the first final card
        // (including a series container), rather than running through the last stage.
        const finals = [...canvas.querySelectorAll('.wiki-finals-node, .finals-container, [data-double-lane="final"]')]
          .filter(el => el.getClientRects().length);
        const finalStart = Math.min(...finals.map(el => coord(el.getBoundingClientRect(), startKey)));
        const end = Math.min(stageEnd, finalStart - 8);
        if (end <= start) return;

        const divider = document.createElement('div');
        divider.className = 'double-lane-divider ' + (vertical ? 'is-vertical' : 'is-horizontal');
        divider.setAttribute('aria-hidden', 'true');
        const middle = (wMax + lMin) / 2;
        divider.style.left = (vertical ? middle : start).toFixed(1) + 'px';
        divider.style.top = (vertical ? start : middle).toFixed(1) + 'px';
        divider.style[vertical ? 'height' : 'width'] = (end - start).toFixed(1) + 'px';
        divider.innerHTML = '<span class="double-lane-label is-winner">胜者组</span><span class="double-lane-label is-loser">败者组</span>';
        canvas.appendChild(divider);
      }

      // Draw SVG Connectors (Dispatches to Modern, Wiki, or Draw Board)
      function drawConnectors() {
        if (canvas.dataset.disconnectedDraw === 'true' && !currentEdges.length) {
          svg.replaceChildren();
        } else if (currentViewMode === "draw" || canvas.querySelector('.draw-board[data-archive-draw="true"]')) {
          drawDrawBoardConnectors();
        } else if (currentViewMode === "wiki") {
          drawWikiConnectors();
        } else {
          drawModernConnectors();
        }
        syncDoubleLaneDivider();
        if (activeGroupDouble) window.GoViewerGroupDouble?.drawConnectors?.(canvas, activeGroupDouble);
        document.querySelector('.board-legend').hidden = !canvas.querySelector('.connector-path, .gsl-conn-path');
      }

      // Confirmed binary trees use right-angle forks in both presentations.
      function drawModernConnectors() { drawVerifiedConnectors(false); }
      function drawWikiConnectors() { drawVerifiedConnectors(true); }
      function connectorAnchor(el) {
        return window.GoViewerLayout.connectorAnchor(el);
      }
      function drawVerifiedConnectors(wiki) {
        svg.innerHTML = '';
        const vertical = currentOrientation === 'vertical';
        const canvasRect = canvas.getBoundingClientRect();
        const actualZoom = canvasRect.width / canvas.offsetWidth || zoomLevel;
        const width = Math.max(canvas.scrollWidth, canvas.offsetWidth);
        const height = Math.max(canvas.scrollHeight, canvas.offsetHeight);
        svg.setAttribute('width', width); svg.setAttribute('height', height);
        svg.style.width = width + 'px'; svg.style.height = height + 'px';
        const doubleNodes = canvas.dataset.doubleElimination === 'true'
          ? [...canvas.querySelectorAll('.modern-stage > *, .wiki-matches-stage > *')]
            .filter(el => !el.classList.contains('third-place-container') && !el.classList.contains('wiki-third-place-box'))
          : [];
        const editionData = activeMultiSportBracket?.data || allData[currentEditionId];
        const champion = canvas.dataset.prelimTree === 'true' ? null : (editionData?.champion?.id ? editionData.champion : null);
        const champSelector = champion?.id ? `[data-player-id="${CSS.escape(champion.id)}"]` : '';
        const isChampionEdge = (edge, source, target) => Boolean(
          champion?.id && edge.player && edge.player === champion.name_zh
          && (source.querySelector(champSelector) || source.dataset.playerId === champion.id)
          && (target.querySelector(champSelector) || target.dataset.playerId === champion.id)
        );
        const appendConnector = (path, edge, isChampion = false) => {
          path.setAttribute('class', 'connector-path'
            + (edge.kind === 'entry' ? ' connector-entry' : '')
            + (edge.kind === 'loser' ? ' connector-loser' : edge.kind === 'scheduled' ? ' connector-scheduled' : '')
            + (isChampion ? ' connector-champion' : ''));
          path.dataset.sourceId = edge.sourceId; path.dataset.sourceIds = edge.sourceId;
          path.dataset.targetId = edge.targetId; path.dataset.playerName = edge.player;
          svg.appendChild(path);
        };
        const prefix = wiki ? 'wiki-match-' : 'match-';
        const plans = [];
        for (const edge of currentEdges) {
          const source = document.getElementById(prefix + edge.sourceId);
          const target = document.getElementById(prefix + edge.targetId);
          if (source && target) {
            plans.push({
              edge, source, target,
              a: connectorAnchor(source), b: connectorAnchor(target),
              isChampion: isChampionEdge(edge, source, target)
            });
          }
        }
        plans.sort((x, y) => Number(x.isChampion) - Number(y.isChampion));
        // A bye may skip a round. Turn both feeders in the last gutter so
        // the long edge stays in its own lane past the intervening cards.
        const lateForks = new Set();
        if (!doubleNodes.length && canvas.dataset.prelimTree && !canvas.dataset.prelimOverview) {
          for (const {source,target,edge} of plans) {
            const col = source.closest('.round-col');
            if (col && col.nextElementSibling !== target.closest('.round-col')) lateForks.add(edge.targetId);
          }
        }
        let routes, drops;
        if (doubleNodes.length) {
          const coord = (r, key) => (r[key] - (key === 'left' || key === 'right' ? canvasRect.left : canvasRect.top)) / actualZoom;
          const boxes = doubleNodes.map(n => {
            const r = n.getBoundingClientRect();
            const id = n.dataset.seriesId || n.dataset.layoutId || n.id.replace(/^(?:wiki-)?match-/, '');
            return {id, u0:coord(r, vertical ? 'top' : 'left'), u1:coord(r, vertical ? 'bottom' : 'right'),
              v0:coord(r, vertical ? 'left' : 'top'), v1:coord(r, vertical ? 'right' : 'bottom')};
          });
          for (const plan of plans) {
            const {a,b} = plan;
            plan.u1 = coord(a, vertical ? 'bottom' : 'right');
            plan.u2 = coord(b, vertical ? 'top' : 'left');
            plan.v1 = vertical ? (a.cx - canvasRect.left) / actualZoom : (a.cy - canvasRect.top) / actualZoom;
            plan.v2 = vertical ? (b.cx - canvasRect.left) / actualZoom : (b.cy - canvasRect.top) / actualZoom;
          }
          routes = window.GoViewerLayout.routeDoubleConnectors(plans, boxes);
          drops = window.GoViewerLayout.doubleDropSegments(routes);
        }
        for (const plan of plans) {
          const {edge, a, b} = plan;
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          if (routes) {
            const points = routes.get(plan);
            if (edge.kind === 'loser') {
              // Give each straight segment a canvas-aligned dash phase. Shared
              // segments then have the same gaps even when routes start at
              // different games or traverse the segment in opposite directions.
              for (const [[u1,v1],[u2,v2]] of drops.get(plan)) {
                const [x1,y1,x2,y2] = vertical ? [v1,u1,v2,u2] : [u1,v1,u2,v2];
                const segment = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                segment.setAttribute('d', `M ${x1} ${y1} L ${x2} ${y2}`);
                segment.style.strokeDashoffset = `${x1 === x2 ? y1 : x1}px`;
                appendConnector(segment, edge, plan.isChampion);
              }
              continue;
            }
            path.setAttribute('d', window.GoViewerLayout.roundedOrthogonalPath(points.map(([u,v]) => vertical ? [v, u] : [u, v]), 4));
          } else if (vertical) {
            const x1 = (a.cx - canvasRect.left) / actualZoom;
            const y1 = (a.bottom - canvasRect.top) / actualZoom;
            const x2 = (b.cx - canvasRect.left) / actualZoom;
            const y2 = (b.top - canvasRect.top) / actualZoom;
            const mid = canvas.dataset.archiveGraph === 'true' || lateForks.has(edge.targetId)
              ? y2 - Math.min(12, (y2 - y1) / 2)
              : canvas.dataset.prelimOverview && (y2 - y1) > 40 ? y2 - 10 : (y1 + y2) / 2;
            path.setAttribute('d', Math.abs(x2 - x1) < 0.75 ? `M ${x1} ${y1} V ${y2}` :
              wiki || canvas.dataset.binaryTree === 'true' || canvas.dataset.archiveGraph === 'true' || canvas.dataset.redrawTree === 'true' ? window.GoViewerLayout.roundedOrthogonalPath([[x1, y1], [x1, mid], [x2, mid], [x2, y2]], 4) :
              `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`);
          } else {
            const x1 = (a.right - canvasRect.left) / actualZoom;
            const y1 = (a.cy - canvasRect.top) / actualZoom;
            const x2 = (b.left - canvasRect.left) / actualZoom;
            const y2 = (b.cy - canvasRect.top) / actualZoom;
            const mid = canvas.dataset.archiveGraph === 'true' || lateForks.has(edge.targetId)
              ? x2 - Math.min(12, (x2 - x1) / 2)
              : canvas.dataset.prelimOverview && (x2 - x1) > 40 ? x2 - 10 : (x1 + x2) / 2;
            // 单线接力的两端对齐后直接横连，不再画一段无意义的台阶。
            path.setAttribute('d', Math.abs(y2 - y1) < 0.75 ? `M ${x1} ${y1} H ${x2}` :
              wiki || canvas.dataset.binaryTree === 'true' || canvas.dataset.archiveGraph === 'true' || canvas.dataset.redrawTree === 'true' ? window.GoViewerLayout.roundedOrthogonalPath([[x1, y1], [mid, y1], [mid, y2], [x2, y2]], 4) :
              `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`);
          }
          appendConnector(path, edge, plan.isChampion);
        }
      }

      // Highlight Player's Path
      function bindWikiTracking(root) {
        root.querySelectorAll('.wiki-r1-player[data-player-id], .wiki-player-row .wiki-name-td').forEach(cell => {
          const row = cell.closest('[data-player-name]');
          if (!row?.dataset.playerId) return;
          cell.tabIndex = 0;
          cell.setAttribute('role', 'button');
          cell.onkeydown = event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            cell.click();
          };
        });
      }

      function trackSelector(name) {
        return pinnedTrack?.id ? `[data-player-id="${CSS.escape(pinnedTrack.id)}"]`
          : `[data-player-name="${CSS.escape(name)}"]`;
      }

      function playerProfileHref(id) {
        if (!id || String(id).startsWith('event:')) return '';
        const href = 'player.html?id=' + encodeURIComponent(id);
        return window.GoViewerSpoiler?.href?.(href) || href;
      }

      function highlightPlayer(playerName) {
        if (window.GoViewerSpoiler?.isHidden?.()) return;
        if (!playerName || playerName === "轮空 / 待定" || playerName.includes("轮空")) return;
        const clearBtn = document.getElementById('btnHighlightClear');
        if (clearBtn) {
          clearBtn.disabled = false;
          clearBtn.textContent = playerName;
          clearBtn.insertAdjacentHTML('beforeend', window.GoViewerIcons.svg('x', {className: 'chip-close-icon'}));
          clearBtn.setAttribute('aria-label', `清除 ${playerName} 的高亮`);
        }
        const statusBar = document.getElementById('highlightStatusBar');
        const statusText = document.getElementById('highlightStatusText');
        if (statusText) statusText.textContent = '已选中：' + playerName;
        const profile = document.getElementById('btnTrackProfile');
        const href = playerProfileHref(pinnedTrack?.id);
        if (href) profile.href = href;
        else profile.removeAttribute('href');
        if (statusBar) statusBar.hidden = false;
        canvas.querySelectorAll('button.wiki-finals-champion').forEach(button => {
          button.setAttribute('aria-pressed', String(button.dataset.playerId === pinnedTrack?.id));
        });

        if (currentViewMode === "draw") {
          highlightDrawPlayer(playerName);
        } else if (currentViewMode === "wiki") {
          highlightWikiPlayer(playerName);
        } else {
          highlightModernPlayer(playerName);
        }
        canvas.querySelectorAll('.main-list-match').forEach(row => {
          const hit = row.querySelector(trackSelector(playerName));
          row.classList.toggle('highlight', Boolean(hit));
          row.classList.toggle('dimmed', !hit);
        });
        if (activeGroupDouble) window.GoViewerGroupDouble?.highlightPlayer?.(canvas, playerName, pinnedTrack?.id);
      }

      function highlightDrawPlayer(playerName) {
        canvas.querySelectorAll('.draw-match-unit, .draw-final-unit, .draw-third-unit').forEach(unit => {
          const hit = unit.querySelector(trackSelector(playerName));
          unit.classList.toggle('highlight', Boolean(hit));
          unit.classList.toggle('dimmed', !hit);
        });
        canvas.querySelectorAll('.draw-player-slip, .draw-winner-box, .draw-final-player, .draw-fork-branch').forEach(el => {
          el.classList.toggle('highlight-player', pinnedTrack?.id && el.dataset.trackId
            ? el.dataset.trackId === pinnedTrack.id : el.matches(trackSelector(playerName)));
        });
        svg.querySelectorAll('.connector-path').forEach(p => {
          p.classList.toggle('highlight', p.dataset.playerName === playerName);
        });
      }

      function clearDrawHighlight() {
        canvas.querySelectorAll('.draw-match-unit, .draw-final-unit, .draw-third-unit').forEach(unit => {
          unit.classList.remove('highlight', 'dimmed');
        });
        canvas.querySelectorAll('.draw-player-slip, .draw-winner-box, .draw-final-player, .draw-fork-branch').forEach(el => {
          el.classList.remove('highlight-player');
        });
        svg.querySelectorAll('.connector-path').forEach(p => p.classList.remove('highlight'));
      }

      function highlightModernPlayer(playerName) {
        const allCards = canvas.querySelectorAll(".match-card, .finals-container");
        allCards.forEach(card => {
          const hasPlayer = card.querySelector(trackSelector(playerName));
          if (hasPlayer) {
            card.classList.add("highlight");
            card.classList.remove("dimmed");
          } else {
            card.classList.remove("highlight");
            card.classList.add("dimmed");
          }
        });

        const paths = svg.querySelectorAll(".connector-path");
        paths.forEach(p => {
          const srcCard = document.getElementById(`match-${p.dataset.sourceId}`);
          const tgtCard = document.getElementById(`match-${p.dataset.targetId}`);
          const srcHas = srcCard && srcCard.querySelector(trackSelector(playerName));
          const tgtHas = tgtCard && tgtCard.querySelector(trackSelector(playerName));

          if (p.dataset.playerName === playerName && srcHas && tgtHas) {
            p.classList.add("highlight");
          } else {
            p.classList.remove("highlight");
          }
        });
      }

      function highlightWikiPlayer(playerName) {
        const rows = canvas.querySelectorAll(".wiki-player-row, .wiki-r1-player");
        rows.forEach(r => {
          if (r.matches(trackSelector(playerName))) {
            r.classList.add("highlight-player");
            r.classList.remove("dimmed-player");
          } else {
            r.classList.remove("highlight-player");
            r.classList.add("dimmed-player");
          }
        });

        const paths = svg.querySelectorAll(".connector-path");
        paths.forEach(p => {
          const sourceIds = (p.dataset.sourceIds || "").split(",");
          const targetId = p.dataset.targetId;
          const targetEl = document.getElementById("wiki-match-" + targetId) || canvas.querySelector(`[data-match-id="${targetId}"]`);
          const targetHas = targetEl && (targetEl.querySelector(trackSelector(playerName)) || targetEl.dataset.playerName === playerName);

          let srcHas = false;
          sourceIds.forEach(sId => {
            const srcEl = document.getElementById("wiki-match-" + sId) || canvas.querySelector(`[data-match-id="${sId}"]`);
            if (srcEl && (srcEl.querySelector(trackSelector(playerName)) || srcEl.dataset.playerName === playerName)) {
              srcHas = true;
            }
          });

          if (p.dataset.playerName === playerName && srcHas && targetHas) {
            p.classList.add("highlight");
          } else {
            p.classList.remove("highlight");
          }
        });
      }

      function clearHighlight() {
        pinnedTrack = null;
        document.getElementById('btnTrackProfile').removeAttribute('href');
        canvas.querySelectorAll('button.wiki-finals-champion').forEach(button => {
          button.setAttribute('aria-pressed', 'false');
        });
        const clearBtn = document.getElementById('btnHighlightClear');
        if (clearBtn) {
          clearBtn.disabled = true;
          clearBtn.textContent = '清除高亮';
          clearBtn.setAttribute('aria-label', '清除棋手高亮');
        }
        const statusBar = document.getElementById('highlightStatusBar');
        const statusText = document.getElementById('highlightStatusText');
        if (statusBar) statusBar.hidden = true;
        if (statusText) statusText.textContent = '';
        if (currentViewMode === "draw") {
          clearDrawHighlight();
        } else if (currentViewMode === "wiki") {
          clearWikiHighlight();
        } else {
          clearModernHighlight();
        }
        canvas.querySelectorAll('.main-list-match').forEach(row => {
          row.classList.remove('highlight', 'dimmed');
        });
        window.GoViewerGroupDouble?.clearHighlight?.(canvas);
      }

      function clearModernHighlight() {
        canvas.querySelectorAll(".match-card, .finals-container").forEach(c => {
          c.classList.remove("highlight", "dimmed");
        });
        svg.querySelectorAll(".connector-path").forEach(p => {
          p.classList.remove("highlight");
        });
      }

      function clearWikiHighlight() {
        canvas.querySelectorAll(".wiki-player-row, .wiki-r1-player").forEach(r => {
          r.classList.remove("highlight-player", "dimmed-player");
        });
        svg.querySelectorAll(".connector-path").forEach(p => {
          p.classList.remove("highlight");
        });
      }

      // 只有本地编辑需要在赛事页内打开档案。普通浏览和公开版使用独立资料页。
      editorDrawer?.init({close: () => closePlayerDrawer()});
      function closePlayerDrawer({restoreFocus = true, silentRoute = false} = {}) {
        if (!editorDrawer?.hide({restoreFocus})) return;
        if (!restoringRoute && !silentRoute) syncUrl({player: null});
      }

      window.showPlayer = function(playerNameOrId) {
        if (!playerNameOrId) return false;
        const player = M.findPlayer(playerList, playerNameOrId, playerAliases);
        const id = player?.id || playerNameOrId;
        const href = playerProfileHref(id);
        if (!href) return false;
        const fromRoute = applyingDeepLink || restoringRoute;
        if (!fromRoute) window.GoViewerTable?.rememberPosition?.();
        if (editorDrawer && window.GoViewerEditor?.enabled()) {
          editorDrawer.show(id, player);
          if (!fromRoute && !document.getElementById('matchDialog').open) {
            syncUrl({push: true, player: id});
          }
        } else if (fromRoute) {
          // 旧的 ?player= 链接替换当前历史项，避免“返回”再次跳转到同一人。
          location.replace(href);
        } else {
          location.assign(href);
        }
        return true;
      };

      window.loadAndCloseDrawer = function(edId) {
        closePlayerDrawer({restoreFocus: false});
        return loadEdition(edId, {push: true, clearMatch: true});
      };

      function editionOfMatch(matchId, preferredEditionId) {
        // 先查当前／指定届次：本地按需模式只保留已载入的少数届次，不做整库扫描假设。
        const ordered = [preferredEditionId, currentEditionId].filter(
          (id, index, list) => id && allData[id] && list.indexOf(id) === index);
        for (const editionId of ordered) {
          if (allData[editionId].rounds?.some(round => round.matches?.some(match => match.id === matchId))) {
            return editionId;
          }
        }
        for (const [editionId, data] of Object.entries(allData)) {
          if (data.rounds?.some(round => round.matches?.some(match => match.id === matchId))) return editionId;
        }
        return null;
      }
      function focusMatchInBracket(matchId, preferredEditionId) {
        let editionId = editionOfMatch(matchId, preferredEditionId);
        if (!editionId && preferredEditionId && lazyMode && dataClient && !allData[preferredEditionId]) {
          ensureEditionData(preferredEditionId).then(ok => {
            if (ok) focusMatchInBracket(matchId, preferredEditionId);
          }).catch(() => {});
          return false;
        }
        if (!editionId) return false;
        if (currentEditionId !== editionId) {
          const loading = loadEdition(editionId, {push: false});
          if (currentEditionId !== editionId) {
            loading.then(ok => { if (ok && currentEditionId === editionId) focusMatchInBracket(matchId, editionId); });
            return false;
          }
        }
        const data = allData[editionId];
        const round = data.rounds.find(r => r.matches.some(m => m.id === matchId));
        const archiveSummary = M.foxArchiveDrawView(data)?.mainRounds.flatMap(r => r.matches)
          .find(m => m.subgames.some(game => game.id === matchId));
        const unplaced = effectiveUnclassifiedRounds(data).some(r => r.matches.some(m => m.id === matchId));
        document.getElementById(!archiveSummary && M.isPrelimRound(round) ? 'btnScopePrelim'
          : unplaced ? 'btnScopeUnclassified' : 'btnScopeMain')?.click();
        if (archiveSummary && currentViewMode !== 'draw' && !expandedSeries.has(seriesKey(archiveSummary.id))) {
          expandedSeries.add(seriesKey(archiveSummary.id));
          renderCurrentBracket(data);
          requestDraw();
        }
        if (!archiveSummary && M.isPrelimRound(round)) {
          const ps = resolvePrelimTreeState(data);
          const targetGroup = ps.groups.find(g => g.rounds.some(r => r.matches?.some(m => m.id === matchId)));
          if (targetGroup?.tree && (prelimViewMode !== 'tree' || activePrelimSummaryKey || activePrelimGroupKey !== targetGroup.key)) {
            activePrelimSummaryKey = '';
            activePrelimGroupKey = targetGroup.key;
            prelimViewMode = 'tree';
            renderCurrentBracket(data);
            const sum = document.getElementById('boardRoundSummary');
            if (sum) sum.textContent = scopeSummary(data);
            frameCurrentView();
            requestDraw();
          }
        }
        if (M.isTeamCompetition(data) && window.GoViewerTeam.revealMatch(data, matchId)) {
          renderCurrentBracket(data); requestDraw();
        }
        if (window.GoViewerLeague?.revealMatch(data, matchId, currentScope)) {
          if (currentScope === 'prelim' && resolvePrelimTreeState(data).selection) {
            prelimViewMode = 'selection';
            const sum = document.getElementById('boardRoundSummary');
            if (sum) sum.textContent = scopeSummary(data);
          }
          renderCurrentBracket(data); requestDraw();
        }
        const previousFocus = document.activeElement;
        const reveal = () => {
          if (currentEditionId !== editionId || window.GoViewerTable?.isActive()) return;
          const element = document.getElementById('draw-match-' + matchId)
            || document.getElementById('wiki-match-' + matchId)
            || document.getElementById('match-' + matchId)
            || document.querySelector(`[data-match-id="${CSS.escape(matchId)}"]`)
            || (archiveSummary && document.querySelector(`[data-match-id="${CSS.escape(archiveSummary.id)}"]`));
          if (!element || !element.getClientRects().length) return;
          if (document.activeElement !== previousFocus && document.activeElement !== document.body) return;
          element.scrollIntoView({block: 'center', inline: 'center'});
          const control = element.querySelector('.match-details-btn:not(:disabled)') || element;
          if (control.tabIndex < 0 && !control.hasAttribute('tabindex')) control.tabIndex = -1;
          control.focus({preventScroll: true});
          if (!element.contains(document.activeElement)) {
            element.tabIndex = -1;
            element.focus({preventScroll: true});
          }
          element.classList.add('match-located');
          setTimeout(() => element.classList.remove('match-located'), 2400);
        };
        requestAnimationFrame(() => requestAnimationFrame(reveal));
        setTimeout(reveal, 160);
        return true;
      }
      window.GoViewerNavigate = {focusMatch: focusMatchInBracket, loadEdition, currentEdition: () => currentEditionId,
        showMatchDetails, editionOfMatch};

      function mForDetails(id, data = allData[currentEditionId], singleGame = false) {
        if (!singleGame) {
          const archive = M.foxArchiveDrawView(data);
          const rendered = archive ? archive.mainRounds.flatMap(r => r.matches) : M.renderedMatches(data);
          const found = rendered.find(m => m.id === id);
          if (found) return found;
        }
        return (data?.rounds || []).flatMap(r => r.matches || []).find(m => m.id === id);
      }
      function addDetailsButton(table, m, options = {}) {
        if (!m) return;
        const caption = document.createElement('caption');
        caption.className = 'wiki-details-caption';
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'match-details-btn';
        button.textContent = '详情';
        button.onclick = e => {e.stopPropagation(); showMatchDetails(m, options);};
        if(m.draw_group) {
          const group=document.createElement('span');group.className='wiki-draw-group';group.textContent=m.draw_group;
          caption.appendChild(group);
        }
        caption.appendChild(button);
        const quick=document.createElement('span');quick.innerHTML=table.dataset.finalSeries?'':quickEditButton(m);if(quick.firstChild)caption.appendChild(quick.firstChild);
        table.appendChild(caption);
      }
      function matchParticipantHtml(player, game) {
        const name = esc(M.participantDisplayName(player) || '待定');
        const href = !player.event_only && playerProfileHref(player.id);
        const label = href ? `<a class="match-player-link" href="${esc(href)}">${name}</a>` : name;
        return (player.id ? getFlagSvg(player, game) : '') + label + M.matchRankHtml(game, player, 'games');
      }

      function matchSgfButton(game) {
        if (!M.hasSgf(game)) return '';
        const moves = game.sgf?.main_line_moves;
        const label = moves != null ? `棋谱 · ${esc(moves)}手` : '棋谱 · 已关联';
        return `<button class="btn sgf-open-btn" type="button" data-sgf-open="${esc(game.id)}">${label}</button>`;
      }

      function chineseResultHtml(game) {
        const lines = M.chineseResultLines(game);
        if (!lines.length) return '';
        return '<dl class="game-counting">' + lines.map(([label, value]) =>
          '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>';
      }

      function showMatchDetails(m, options = {}) {
        const inPlace = !!options.inPlace;
        const data = allData[currentEditionId];
        const finalRound = data.rounds.find(r => r.matches.some(g => g.id === m.id) && M.isFinalRound(r));
        const foxArchive = data.tournament?.id === 'fox_popularity_open';
        const catalogOnly = data.tournament?.category === 'archive_only';
        const summaryOnly = M.isFoxArchiveSummary(data, m);
        const exactGames = summaryOnly ? (m.subgames || []) : null;
        const games = summaryOnly ? (exactGames.length ? M.orderSeriesGames(exactGames) : [m])
          : m.subgames ? M.orderSeriesGames(m.subgames) : !foxArchive && !options.singleGame && currentViewMode === 'wiki' && finalRound
            ? M.orderSeriesGames(finalRound.matches, finalRound) : [m];
        const overviewOnly = summaryOnly && !exactGames.length;
        const hideSpoilers = window.GoViewerSpoiler?.isHidden?.();
        const visibleGames = overviewOnly ? [] : hideSpoilers ? games.filter(game => game.id === m.id).slice(0, 1) : games;
        const sgfRecords = foxArchive
          ? visibleGames.map(game => ({...game, sourceGameLabel: M.foxArchiveGameLabel(game)})) : visibleGames;
        const dialog = document.getElementById('matchDialog');
        openMatchContext = {id: m.id, editionId: currentEditionId, singleGame: !!options.singleGame};
        const isSeries = Boolean(m.isSeries || m.series_score);
        // 导入用的 SRC- 来源编号只用于溯源：对话框标题改用“第N局”，没有序号时不显示编号。
        const internalCode = /^SRC-/i.test(m.bracket_code || '');
        const singleTitle = internalCode
          ? (Number.isInteger(options.gameNumber) ? M.seriesGameLabel(m, options.gameNumber) : '对局详情')
          : `对局 ${m.bracket_code || m.id}`;
        const title = document.getElementById('matchDialogTitle');
        const safeTitle = document.createElement('span');
        safeTitle.className = 'spoiler-safe-title';
        safeTitle.textContent = '对局详情';
        const fullTitle = document.createElement('span');
        fullTitle.className = 'spoiler-full-title';
        title.replaceChildren(safeTitle, fullTitle);
        if (!inPlace) window.GoViewerSpoiler?.resetSection?.(document.getElementById('matchDialogBody'));
        const body = document.getElementById('matchDialogBody');
        renderMatchBody = () => {
          if (window.GoViewerSpoiler?.isHidden?.() && !body.hasAttribute('data-spoiler-unlocked')) {
            fullTitle.textContent = '';
            body.replaceChildren();
            return;
          }
          fullTitle.textContent = summaryOnly
            ? (m.series_score ? '对阵总比分 ' + m.series_score : '对阵详情')
            : foxArchive ? M.foxArchiveGameLabel(m) : isSeries ? `${m.isFinalSeries ? '决赛' : ''}番棋 ${m.series_score}` : (m.isFinalSeries || !options.singleGame && finalRound && currentViewMode === 'wiki' ? '决赛逐局记录' : singleTitle);
          body.innerHTML = games.map((g, i) => {
            const [a, b] = M.participants(g);
            const outcome = M.leagueRules.outcome(g, a);
            const special = ['draw', 'bye'].includes(outcome.kind);
            const isSeriesSummary = summaryOnly ? !exactGames.length : Boolean(isSeries && !m.subgames?.length);
            const heading = isSeriesSummary
              ? (summaryOnly ? '对阵概览 · ' + esc(M.dateLabel(g.date))
                : `番棋概览（比分 ${esc(m.series_score || '')}）· ${esc(M.dateLabel(g.date))}`)
              : `${foxArchive ? esc(M.foxArchiveGameLabel(g)) : esc(M.seriesGameLabel(g, options.gameNumber ?? i))} · ${esc(M.dateLabel(g.date))}${!publicMode && M.dateConflictInEdition(g, data) ? ' · 日期待核' : ''}`;
            return `<article class="game-detail"><h4>${heading}${M.unofficialBadge('', g.statistics_scope, g.id)}${M.cwaRatingBadge(g.cwa_rated)}</h4>
              <p>${g.black_player_id ? '黑：' : '棋手：'}${matchParticipantHtml(a, g)} ／ ${g.white_player_id ? '白：' : '棋手：'}${matchParticipantHtml(b, g)}</p>
              <p>比赛状态：${esc(special ? outcome.label : M.statusLabel(g))}${M.matchStatus(g)==='no_result'?'（不记录胜者）':''}</p>
              <p>${special ? `赛果：${esc(outcome.label)}` : !M.winnerId(g) ? `赛果：${esc(M.matchResult(g))}` : `胜者：${esc(g.winner?.name_zh || '待定')} · ${esc(M.matchResult(g))}`}</p>
              ${!overviewOnly ? chineseResultHtml(g) : ''}
              ${!publicMode && g.result_format_status === 'color_conflict' ? '<p class="game-note">赛果文字的黑白与胜者记录不一致，待核查。</p>' : ''}
              ${!publicMode && g.result_note ? `<p class="game-note">附注：${esc(g.result_note)}</p>` : ''}
              ${g.moves_count ? `<p>手数：${esc(g.moves_count)}</p>` : ''}
              ${editButton('matches', g.id, '编辑本局记录与赛果')}
              ${quickEditButton(g)}
              ${overviewOnly ? '<p class="game-note">逐局记录尚未核实，不将对阵概览当作一局棋。</p>' :
                !hideSpoilers || g.id === m.id ? `<span data-sgf-action="${esc(g.id)}">${matchSgfButton(g)}</span>` : ''}
              ${catalogOnly ? '' : `<button class="btn" type="button" data-table-locate="${esc(g.id)}" data-table-edition="${esc(data.edition.id)}">在表格中定位</button>`}
              ${a.id && b.id && a.id !== b.id ? `<a class="btn match-h2h-link" href="head-to-head.html?a=${encodeURIComponent(a.id)}&amp;b=${encodeURIComponent(b.id)}">双方历史交锋</a>` : ''}
              ${!g.black_player_id && !g.white_player_id ? `<p>${g.winner_id ? '黑白未知，按记录顺序显示。' : '黑白待定。'}</p>` : ''}
              ${!publicMode && g.notes ? `<p class="game-note">${esc(g.notes)}</p>` : ''}
              ${!publicMode ? `<div class="game-review" data-review-match="${esc(g.id)}"></div>` : ''}</article>`;
          }).join('');
          const containingRound = data.rounds.find(r => r.matches.some(g => g.id === (m.subgames?.[0]?.id || m.id)));
          if (!publicMode && containingRound?.schedule_note) body.insertAdjacentHTML('afterbegin', `<p class="game-note">赛程附注：${esc(containingRound.schedule_note)}</p>`);
          if (hasLg29FinalLock(data)) {
            const lockNotice = publicMode
              ? '第29届决赛：首局柯洁胜，第2、3局无胜负。'
              : (window.GoViewerReview?.lg29DialogNotice || '第29届决赛：首局柯洁胜，第2、3局无胜负。');
            body.insertAdjacentHTML('afterbegin', `<p class="game-note">${esc(lockNotice)}</p>`);
          }
          body.querySelectorAll('[data-table-locate]').forEach(button => {
            button.onclick = () => {
              dialog.close();
              window.GoViewerTable?.focusMatch(button.dataset.tableLocate, button.dataset.tableEdition);
            };
          });
          if (!publicMode) {
            dialog.querySelectorAll('[data-review-match]').forEach(element =>
              window.GoViewerReview?.infoInto(element, 'matches', element.dataset.reviewMatch));
          }
        };
        renderMatchBody();
        if (inPlace) {
          // 数据刷新后的原地更新：棋谱面板保持当前节点与研究状态，只同步对局摘要与页签文字。
          window.GoViewerSgf?.syncGames?.(sgfRecords);
        } else {
          if (!options.fromRoute && !applyingDeepLink) window.GoViewerTable?.rememberPosition?.();
          window.GoViewerSgf?.updateMatchDialog(sgfRecords);
          if (!dialog.open) {
            if (window.GoViewerSgf?.openDialog) window.GoViewerSgf.openDialog();
            else dialog.showModal();
          }
          dialog.querySelector('.close-btn')?.focus();
          const isSingleRecord = !summaryOnly && !m.isSeries && !(m.subgames && m.subgames.length > 1)
            && Boolean(data.rounds?.some(r => r.matches?.some(item => item.id === m.id)));
          dialogOpenedMatchUrl = isSingleRecord;
          const openSgf = options.tab === 'sgf' && sgfRecords.some(M.hasSgf);
          if (!restoringRoute && !applyingDeepLink && !options.fromRoute && isSingleRecord) {
            syncUrl({push: true, match: m.id, tab: openSgf ? 'sgf' : null});
          }
          if (openSgf) window.GoViewerSgf?.selectTab?.('sgf');
        }
      }

      // Search & Autocomplete
      const mobileMedia = window.GoViewerUI.mobile;
      let catalogOpener;
      function setMobileCatalog(open, opener) {
        const trigger = document.getElementById('openEditionCatalog');
        const sidebar = document.getElementById('editionCatalog');
        const wasOpen = document.body.classList.contains('catalog-open');
        if (open && !mobileMedia.matches) return;
        if (open) catalogOpener = opener || trigger;
        document.getElementById('promptCatalog').setAttribute('aria-expanded', String(open));
        document.body.classList.toggle('catalog-open', open);
        trigger.setAttribute('aria-expanded', String(open));
        document.getElementById('catalogBackdrop').hidden = !open;
        document.querySelector('.app-header').inert = open;
        document.getElementById('mainView').inert = open;
        if (open) {
          sidebar.setAttribute('role', 'dialog');
          sidebar.setAttribute('aria-modal', 'true');
          document.getElementById('closeEditionCatalog').focus();
          sidebar.querySelector('.edition-item.active')?.scrollIntoView({block: 'nearest'});
        } else {
          sidebar.removeAttribute('role');
          sidebar.removeAttribute('aria-modal');
          if (wasOpen && mobileMedia.matches) {
            (catalogOpener?.getClientRects().length ? catalogOpener : trigger).focus();
          }
        }
      }
      function setupEventListeners() {
        const toggleAllSeries = event => {
          const expand = event.type === 'go:expand-all';
          const keys = [];
          for (const control of event.detail) {
            const series = control.closest('[data-series-id]');
            if (series) keys.push(seriesKey(series.dataset.seriesId));
            else control.click();
          }
          if (!keys.length) return;
          for (const key of keys) {
            if (expand) expandedSeries.add(key);
            else expandedSeries.delete(key);
          }
          renderCurrentBracket(allData[currentEditionId]);
          requestDraw();
        };
        canvas.addEventListener('go:expand-all', toggleAllSeries);
        canvas.addEventListener('go:collapse-all', toggleAllSeries);
        for (const id of ['openEditionCatalog', 'promptCatalog']) {
          document.getElementById(id).onclick = event => setMobileCatalog(true, event.currentTarget);
        }
        document.getElementById('closeEditionCatalog').onclick = () => setMobileCatalog(false);
        document.getElementById('catalogBackdrop').onclick = () => setMobileCatalog(false);
        mobileMedia.addEventListener('change', () => setMobileCatalog(false));
        const more = document.getElementById('workspaceMoreToggle');
        const morePanel = document.getElementById('workspaceMore');
        const board = more.parentElement;
        const rounds = document.getElementById('bracketRoundNav');
        const syncRoundHints = () => {
          const overflow = rounds.scrollWidth - rounds.clientWidth;
          rounds.classList.toggle('can-scroll-start', rounds.scrollLeft > 1);
          rounds.classList.toggle('can-scroll-end', overflow - rounds.scrollLeft > 1);
        };
        rounds.addEventListener('scroll', syncRoundHints, {passive: true});
        new MutationObserver(syncRoundHints).observe(rounds, {childList: true});
        if (window.ResizeObserver) new ResizeObserver(syncRoundHints).observe(rounds);
        document.fonts?.ready.then(syncRoundHints);
        const editionTools = document.querySelector('.workspace-edition-tools');
        const all = document.getElementById('btnExpandAll');
        const infoButton = document.getElementById('toggleEditionInfo');
        const rosterSlot = document.getElementById('compactRosterSlot');
        const controlsHome = rosterSlot.nextSibling;
        const localActions = [...editionTools.querySelectorAll('#workspaceLocalMenu, #btnEditMode')];
        function syncRoundLabels() {
          const select = canvas.querySelector('.team-round-select');
          if (!select) return;
          for (const option of select.options) {
            if (mobileMedia.matches) option.label = option.dataset.short;
            else option.removeAttribute('label');
          }
        }
        const syncTeamControls = () => {
          const body = document.body.dataset;
          const round = body.editionState !== 'directory' && body.contentView !== 'table'
            && canvas.querySelector(':scope > [data-team-lineup]');
          const mobile = round && mobileMedia.matches;
          const allTarget = round?.querySelector?.(mobile ? '.team-round-summary .team-round-actions'
            : '.team-round-controls .team-round-actions') || board;
          if (all.parentElement !== allTarget) {
            const focused = document.activeElement === all;
            if (allTarget === board) board.insertBefore(all, more.parentElement === board ? more : null);
            else allTarget.append(all);
            if (focused) all.focus({preventScroll: true});
          }
          const moreTarget = mobile ? editionTools : board;
          if (more.parentElement === moreTarget) return;
          const focused = document.activeElement;
          moreTarget.append(more, morePanel);
          more.setAttribute('aria-expanded', 'false');
          if (mobile) {
            morePanel.prepend(infoButton, rosterSlot);
            morePanel.append(...localActions);
          } else {
            editionTools.insertBefore(infoButton, controlsHome);
            editionTools.insertBefore(rosterSlot, controlsHome);
            editionTools.append(...localActions);
          }
          if (mobile && morePanel.contains(focused)) {
            more.focus({preventScroll: true});
          } else if (focused === more || morePanel.contains(focused) || localActions.some(el => el.contains(focused))) {
            focused.focus({preventScroll: true});
          }
        };
        const teamControlsObserver = new MutationObserver(syncTeamControls);
        teamControlsObserver.observe(canvas, {childList: true});
        teamControlsObserver.observe(document.body, {attributes: true, attributeFilter: ['data-content-view', 'data-edition-state']});
        mobileMedia.addEventListener('change', () => {
          syncRoundLabels();
          syncTeamControls();
          if (currentScope === 'prelim') renderRoundNav();
        });
        syncTeamControls();
        const localMenu = document.getElementById('workspaceLocalMenu');
        const settings = document.getElementById('displaySettingsMenu');
        const revealSettings = () => {
          if (!settings.open || !mobileMedia.matches || more.getAttribute('aria-expanded') !== 'true') return;
          morePanel.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
        };
        settings.addEventListener('toggle', revealSettings);
        window.addEventListener('resize', revealSettings);
        document.addEventListener('click', event => {
          if (settings.open && !settings.contains(event.target)) settings.open = false;
          if (localMenu?.open && !localMenu.contains(event.target)) localMenu.open = false;
          const prelimPicker = document.getElementById('prelimPickerMenu');
          if (prelimPicker?.open && !prelimPicker.contains(event.target)) prelimPicker.open = false;
          if (more.getAttribute('aria-expanded') === 'true' && !event.target.closest('#workspaceMore, #workspaceMoreToggle')) {
            more.setAttribute('aria-expanded', 'false');
          }
        });
        document.addEventListener('keydown', event => {
          if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
          const prelimPicker = document.getElementById('prelimPickerMenu');
          if (prelimPicker?.open) {
            prelimPicker.open = false;
            prelimPicker.querySelector('summary')?.focus();
          } else if (settings.open) {
            settings.open = false;
            settings.querySelector('summary').focus();
          } else if (more.getAttribute('aria-expanded') === 'true') {
            more.setAttribute('aria-expanded', 'false');
            more.focus();
          } else if (localMenu?.open) {
            localMenu.open = false;
            localMenu.querySelector('summary').focus();
          }
        });
        const editionInfo = document.getElementById('toggleEditionInfo');
        more.onclick = () => more.setAttribute('aria-expanded', String(more.getAttribute('aria-expanded') !== 'true'));
        editionInfo.onclick = () => {
          const open = document.body.classList.toggle('mobile-edition-info-open');
          editionInfo.setAttribute('aria-expanded', String(open));
        };
        morePanel.addEventListener('click', event => {
          if (event.target.closest('[data-mode], #btnExportBracket, #btnPrevEd, #btnNextEd, #toggleEditionInfo')) {
            more.setAttribute('aria-expanded', 'false');
            if (more.getClientRects().length && document.activeElement !== more) more.focus();
          }
        });
        const btnChampionPath = document.getElementById('btnChampionPath');
        if (btnChampionPath) {
          applyChampionPath(championPathEnabled, {persist: false});
          btnChampionPath.onchange = () => applyChampionPath(btnChampionPath.checked, {persist: true});
        }
        const btnToggleLoserLines = document.getElementById('btnToggleLoserLines');
        if (btnToggleLoserLines) {
          applyLoserLinesPref(showLoserLines, {persist: false});
          btnToggleLoserLines.onclick = () => applyLoserLinesPref(!showLoserLines, {persist: true});
        }
        // Scope Switcher: 正赛 / 预选赛
        const scopeGroup = document.getElementById('scopeToggleGroup');
        if (scopeGroup) {
          scopeGroup.addEventListener('click', event => {
            const button = event.target.closest('[data-scope]');
            if (!button || button.dataset.scope === currentScope) return;
            currentScope = button.dataset.scope;
            const data = allData[currentEditionId];
            const meta = indexList.find(x => x.id === currentEditionId) || (boot?.indexItemFromEdition ? boot.indexItemFromEdition(data) : null);
            withBracketRender(data, () => {
              updateScopeButtons(data);
              if (meta) renderBanner(meta, data);
              renderCurrentBracket(data);
            });
            frameCurrentView();
            if (canvas.dataset.prelimTree === 'true') requestDraw();
            syncUrl({push: true});
            window.dispatchEvent(new CustomEvent('go:scope-changed', {detail: {scope: currentScope}}));
          });
        }

        const editionEditControls = document.getElementById('editionEditControls');
        if (editionEditControls) {
          editionEditControls.addEventListener('click', event => {
            if (event.target.closest('#btnBatchEditCurrentEdition')) {
              window.GoViewerBatchEditor?.open({ edition_id: currentEditionId });
            }
          });
        }

        // View & Orientation Switchers
        const btnModern = document.getElementById("btnViewModern");
        const btnWiki = document.getElementById("btnViewWiki");
        const btnDraw = document.getElementById("btnViewDraw");
        if (btnModern && btnWiki) {
          btnModern.onclick = () => setViewMode("modern");
          btnWiki.onclick = () => setViewMode("wiki");
        }
        if (btnDraw) btnDraw.onclick = () => setViewMode("draw");
        const btnHoriz = document.getElementById("btnOrientHorizontal");
        const btnVert = document.getElementById("btnOrientVertical");
        if (btnHoriz && btnVert) {
          btnHoriz.onclick = () => applyOrientation("horizontal", {persist: true, push: true});
          btnVert.onclick = () => applyOrientation("vertical", {persist: true, push: true});
        }

        function setViewMode(mode) {
          applyViewMode(mode, {persist: true, push: true});
        }

        // 外观主题：委托 GoViewerTheme 统一管理 light/dark/auto、系统跟随与跨页持久化。
        if (themeManager) {
          const initialTheme = themeManager.init({fallback: legacyThemeFallback, persistIfMissing: true});
          themePreference = initialTheme.preference;
          currentTheme = initialTheme.effective;
          window.addEventListener('go:theme-changed', event => {
            if (!event.detail) return;
            themePreference = event.detail.preference;
            currentTheme = event.detail.effective;
          });
        } else {
          const resolveTheme = preference => preference !== 'auto' ? preference
            : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
          const applyTheme = (preference, persist) => {
            themePreference = preference;
            currentTheme = resolveTheme(preference);
            document.body.dataset.theme = currentTheme;
            document.body.dataset.themePref = preference;
            document.documentElement.dataset.themePref = preference;
            document.body.style.colorScheme = currentTheme;
            document.querySelectorAll('[data-theme-option]').forEach(button => {
              const active = button.dataset.themeOption === preference;
              button.classList.toggle('active', active);
              button.setAttribute('aria-pressed', String(active));
            });
            if (persist) { try { localStorage.setItem(THEME_KEY, preference); } catch (_) {} }
          };
          if (window.matchMedia) {
            const scheme = window.matchMedia('(prefers-color-scheme: dark)');
            const onChange = () => { if (themePreference === 'auto') applyTheme('auto', false); };
            if (scheme.addEventListener) scheme.addEventListener('change', onChange);
            else if (scheme.addListener) scheme.addListener(onChange);
          }
          document.querySelectorAll('[data-theme-option]').forEach(button => {
            button.onclick = () => applyTheme(button.dataset.themeOption, true);
          });
          applyTheme(themePreference, false);
        }

        document.getElementById('crumbHome').addEventListener('click', () => returnToDirectory());
        document.getElementById('currentTournamentLabel')?.addEventListener('click', () => {
          if (window.GoViewerEditor?.enabled?.()) return;
          if (window.GoViewerSidebar?.isCollapsed?.() && !mobileMedia.matches) {
            window.GoViewerSidebar.setCollapsed(false);
          }
          const tid = allData[currentEditionId]?.tournament?.id || currentTournamentId;
          if (tid) {
            catalog?.openTournament?.(tid, currentEditionId);
            setMobileCatalog(true);
          }
        });

        // Wheel Event Isolation: prevents coupled scrolling between list and viewport
        viewport.addEventListener("wheel", (e) => {
          e.stopPropagation();
        }, { passive: true });

        const editionList = document.getElementById("editionList");
        if (editionList) {
          editionList.addEventListener("wheel", (e) => {
            e.stopPropagation();
          }, { passive: true });
        }

        // Navigation follows the selected list.
        rosterTabs = window.GoViewerUI.tabs(document.getElementById('rosterTabs'), {
          onActivate(tab) { rosterScope = tab.dataset.rosterScope; renderRoster(); },
        });
        rosterModal = window.GoViewerUI.dialog(document.getElementById('rosterDialog'));
        document.getElementById('btnEditionRoster').onclick = event => {
          rosterScope = 'main';
          document.getElementById('rosterSearch').value = '';
          renderRoster();
          const inMenu = morePanel.contains(event.currentTarget);
          if (inMenu) more.setAttribute('aria-expanded', 'false');
          rosterModal.open(inMenu ? more : event.currentTarget);
        };
        document.getElementById('rosterSearch').oninput=renderRoster;
        const rosterCreate=document.getElementById('rosterCreatePlayer');
        if(rosterCreate)rosterCreate.onclick=()=>window.GoViewerEditor?.openCreatePlayer({onCreated:async player=>{
          try{
            const meta=window.GoViewerEditor.metadata();
            const response=await fetch('/api/entry/submit',{method:'POST',headers:{'Content-Type':'application/json','X-Editor-Token':meta.token,'X-Viewer-Compact':'players-v1'},body:JSON.stringify({payload:{mode:'existing_edition',edition_id:currentEditionId,participants:[player.id],rounds:[]}})});
            const result=await response.json();
            if(!response.ok)throw new Error(result.error||'加入本届名单失败。');
            if(result.snapshot)window.refreshViewerData(result.snapshot);
            document.getElementById('rosterSearch').value='';
            renderRoster();
            document.getElementById('rosterDialog').close();
            window.showPlayer(player.id);
          }catch(error){document.getElementById('editModeStatus').textContent=error.message;}
        }});
        document.getElementById('btnPrevEd').onclick = () => navigateEdition(-1);
        document.getElementById('btnNextEd').onclick = () => navigateEdition(1);
        async function navigateEdition(step) {
          const list = orderedTournamentEditionsAsc();
          const i = list.findIndex(e => e.id === currentEditionId);
          const target = list[i + step];
          if (target && await loadEdition(target.id, {push: true, clearMatch: true})) {
            document.querySelector(`#editionList .edition-item[data-id="${CSS.escape(target.id)}"]`)?.scrollIntoView({block: 'center', inline: 'center'});
          }
        }

        // Search Input: totals, keyboard selection, direct match location and table hand-off.
        const searchInput = document.getElementById("searchInput");
        const searchDropdown = document.getElementById("searchDropdown");
        let searchResults = [], searchActive = -1;
        const normalizeQuery = value => String(value || '').trim().toLowerCase()
          .replace(/李世石/g, '李世乭').replace(/彭立尧/g, '彭立峣').replace(/陈时映/g, '陈时暎');
        function hideSearch() {
          searchDropdown.style.display = 'none';
          searchDropdown.innerHTML = '';
          searchInput.setAttribute('aria-expanded', 'false');
          searchActive = -1; searchResults = [];
        }
        function setActiveSearch(index) {
          if (!searchResults.length) { searchActive = -1; return; }
          searchActive = (index + searchResults.length) % searchResults.length;
          searchDropdown.querySelectorAll('.search-item').forEach((el, i) => el.classList.toggle('active', i === searchActive));
          searchDropdown.querySelectorAll('.search-item')[searchActive]?.scrollIntoView({block: 'nearest'});
        }
        function activateSearch(index) {
          const item = searchResults[index];
          if (!item) return;
          hideSearch();
          item.action();
        }
        let headerSearchToken = 0;
        let headerSearchTimer = 0;
        function renderSearchMenu(raw, matchedPlayers, matchedEditions, matchedMatches, totalMatchesText) {
          searchResults = [];
          const item = (html, action) => {
            const index = searchResults.length;
            searchResults.push({action});
            return `<div class="search-item" role="option" data-search-index="${index}">${html}</div>`;
          };
          let html = `<div class="search-summary">棋手 ${matchedPlayers.length} 位 · 届次 ${matchedEditions.length} 届 · 对局 ${totalMatchesText} 局</div>`;
          if (matchedPlayers.length) {
            html += '<div class="search-group">棋手搜索</div>';
            matchedPlayers.slice(0, 8).forEach(p => {
              const titles = (rankingList.find(r => r.id === p.id)?.titles) || 0;
              html += item(`<div><span class="search-name">${getFlagSvg(p)}${esc(p.name_zh)}</span>
                <span class="search-side">${esc(p.default_kiin || '—')}</span>
                ${p.name_native ? `<div class="profile-name-note">${esc(p.name_native)}</div>` : ''}</div>
                <span class="search-tag">${titles} 次冠军</span>`,
                () => window.showPlayer(p.id));
            });
          }
          if (matchedEditions.length) {
            html += '<div class="search-group">赛事届次</div>';
            matchedEditions.slice(0, 6).forEach(ed => {
              const score = M.displayFinalsScore(ed);
              html += item(`<div><span class="search-name">${esc(M.editionListTitle(ed))}</span>
                <span class="search-side">${ed.year ? ed.year + '年' : ''}</span></div>
                <span class="search-tag">${esc(ed.champion || '—')}${score ? ` (${esc(score)})` : ''}</span>`,
                () => window.GoViewerEditor?.enabled() ? window.GoViewerEditor.open('editions', ed.id) : loadEdition(ed.id, {push: true, clearMatch: true, openTournament: true}));
            });
          }
          if (matchedMatches.length) {
            html += '<div class="search-group">对局</div>';
            matchedMatches.slice(0, 6).forEach(entry => {
              const [a, b] = M.participants(entry.match);
              html += item(`<div><span class="search-name">${esc(entry.edition.tournament_short)} ${M.editionLabel(entry.edition)} · ${esc(M.roundLabelForDisplay(entry.round, entry.edition.tournament_id, entry.edition.id))} · ${esc(entry.match.bracket_code || '第' + entry.match.match_number + '局')}</span>
                <div class="profile-name-note">${esc(a.name_zh || '待定')} / ${esc(b.name_zh || '待定')} · ${esc(M.matchResult(entry.match))}</div></div>
                <span class="search-tag">${window.GoViewerEditor?.enabled() ? '编辑对局' : '在表格定位'}</span>`,
                () => window.GoViewerEditor?.enabled() ? window.GoViewerEditor.open('matches', entry.match.id) : window.GoViewerTable?.focusMatch(entry.match.id, entry.edition.id));
            });
          }
          if (matchedPlayers.length || matchedEditions.length || matchedMatches.length) {
            html += item(`<span class="search-all">在表格中查看全部结果</span><span class="search-tag">→</span>`,
              () => window.GoViewerTable?.openQuery(raw.trim()));
          } else {
            html += '<div class="search-empty">未找到匹配棋手、赛事或对局</div>';
          }
          searchDropdown.innerHTML = html;
          searchDropdown.style.display = 'block';
          searchDropdown.setAttribute('role', 'listbox');
          searchInput.setAttribute('aria-expanded', 'true');
          searchActive = -1;
        }
        function runSearch(raw) {
          clearTimeout(headerSearchTimer);
          const token = ++headerSearchToken;
          const query = normalizeQuery(raw);
          if (!query) { hideSearch(); return; }
          const matchedPlayers = playerList.filter(p => M.matchesPlayerQuery(p, query, playerAliases));
          const matchedEditions = indexList.filter(item =>
            M.editionIdentityMatch(item, query) ||
            (item.tournament_short.toLowerCase().replace(/杯/g, '') + (item.edition_number ?? '')).includes(query.replace(/\s|杯/g, '')) ||
            item.tournament_name.toLowerCase().includes(query) ||
            item.tournament_short.toLowerCase().includes(query) ||
            item.champion.toLowerCase().includes(query) ||
            item.runner_up.toLowerCase().includes(query) ||
            String(item.year).includes(query) ||
            M.editionLabel(item).toLowerCase().includes(query));
          const matchedMatches = [], seen = new Set();
          outer: for (const item of indexList) {
            const data = allData[item.id];
            if (!data) continue;
            for (const round of data.rounds) for (const match of round.matches) {
              const text = (String(match.bracket_code || '') + ' ' + match.id).toLowerCase();
              const hit = text.includes(query) || M.participants(match).some(p => p?.id && M.matchesPlayerQuery(p, query, playerAliases));
              if (!hit || seen.has(match.id)) continue;
              seen.add(match.id);
              matchedMatches.push({edition: item, round, match});
              if (matchedMatches.length >= 200) break outer;
            }
          }
          const localTotal = `${matchedMatches.length}${matchedMatches.length >= 200 ? '+' : ''}`;
          renderSearchMenu(raw, matchedPlayers, matchedEditions, matchedMatches, localTotal);
          if (lazyMode && dataClient && (dataClient.search || dataClient.catalogSearch)) {
            headerSearchTimer = setTimeout(async () => {
              try {
                const term = raw.trim();
                const [catRes, matchRes, playerRes] = await Promise.allSettled([
                  dataClient.catalogSearch ? dataClient.catalogSearch(term, 6) : Promise.resolve(null),
                  dataClient.search ? dataClient.search({q: term, page: 1, page_size: 8, sort: 'date_desc'}) : Promise.resolve(null),
                  dataClient.searchComparePlayers ? dataClient.searchComparePlayers(term, 8) : Promise.resolve(null),
                ]);
                if (token !== headerSearchToken || searchDropdown.style.display === 'none' || normalizeQuery(searchInput.value) !== query) return;
                const serverEditions = (catRes.status === 'fulfilled' && (catRes.value?.editions || catRes.value?.items)) || [];
                const seenEd = new Set(serverEditions.map(e => e.id));
                const mergedEditions = [...serverEditions, ...matchedEditions.filter(e => !seenEd.has(e.id))];
                const payload = matchRes.status === 'fulfilled' ? matchRes.value : null;
                const serverMatches = ((payload && payload.items) || []).map(item => {
                  const edMeta = indexList.find(e => e.id === item.edition_id) || {
                    id: item.edition_id, tournament_id: item.tournament_id,
                    tournament_short: item.tournament_short || '', tournament_name: item.tournament_name || '',
                    edition_number: item.edition_number, year: item.year,
                  };
                  return {
                    edition: edMeta,
                    round: {id: item.round_id, round_name: item.round_name || '', round_order: item.round_order || 0},
                    match: item,
                  };
                });
                const total = payload && payload.page && typeof payload.page.total === 'number'
                  ? payload.page.total.toLocaleString('zh-CN')
                  : String(serverMatches.length);
                const serverPlayers = (playerRes.status === 'fulfilled' && playerRes.value?.items) || [];
                const knownIds = new Set(matchedPlayers.map(p => p.id));
                for (const p of serverPlayers) {
                  if (p.id && !playerList.some(local => local.id === p.id)) playerList.push(p);
                }
                const mergedPlayers = [...matchedPlayers, ...serverPlayers.filter(p => !knownIds.has(p.id))];
                renderSearchMenu(raw, mergedPlayers, mergedEditions, serverMatches.length ? serverMatches : matchedMatches, total);
              } catch (_) { /* 保持本地已呈现结果 */ }
            }, 80);
          }
        }
        searchInput.addEventListener('input', event => runSearch(event.target.value));
        searchInput.addEventListener('keydown', event => {
          if (searchDropdown.style.display === 'none' || !searchResults.length) return;
          if (event.key === 'ArrowDown') { event.preventDefault(); setActiveSearch(searchActive + 1); }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveSearch(searchActive - 1); }
          else if (event.key === 'Enter' && searchActive >= 0) { event.preventDefault(); activateSearch(searchActive); }
          else if (event.key === 'Escape') { event.preventDefault(); hideSearch(); }
        });
        searchDropdown.addEventListener('click', event => {
          const item = event.target.closest('[data-search-index]');
          if (item) activateSearch(Number(item.dataset.searchIndex));
        });
        document.addEventListener("click", (e) => {
          if (!searchInput.contains(e.target) && !searchDropdown.contains(e.target)) hideSearch();
        });

        window.loadAndCloseSearch = function(edId) {
          hideSearch();
          searchInput.value = "";
          loadEdition(edId, {push: true, clearMatch: true});
        };

        canvas.addEventListener('click', event => {
          const row = event.target.closest('[data-player-name]');
          if (!row || row.matches('.asian-table-player, .series-game-winner')) return;
          if (row.matches('.wiki-player-row') && event.target !== row && !event.target.closest('.wiki-name-td')) return;
          const id = row.dataset.playerId || row.dataset.trackId;
          const name = row.dataset.playerName;
          if (!id || !name || name.includes('轮空')) return;
          event.preventDefault();
          event.stopPropagation();
          if (window.GoViewerSpoiler?.isHidden?.()) return;
          if (pinnedTrack?.id === id) {
            clearHighlight();
            return;
          }
          pinnedTrack = {edition: currentEditionId, scope: currentScope, id, name};
          highlightPlayer(name);
        }, true);
        // Clear Highlight
        document.getElementById("btnHighlightClear").onclick = clearHighlight;
        document.getElementById('btnHighlightStatusClear')?.addEventListener('click', () => {
          clearHighlight();
          document.getElementById('btnViewChart').focus({preventScroll: true});
        });
        window.addEventListener('go:numbering-decorated', event => {
          const root = event.detail?.root;
          if (!root || root === document || root === canvas) renderRoundNav();
        });

        // Compact Banner Toggle (FE-3 & UX-2 persistence)
        const BANNER_COMPACT_KEY = 'go_banner_compact_v1';
        const compactBannerBtn = document.getElementById('toggleBannerCompactBtn');
        const bannerEl = document.querySelector('.banner');
        if (compactBannerBtn && bannerEl) {
          const moveRoster = () => {
            const target = document.getElementById(mobileMedia.matches ? 'compactRosterSlot' : 'bannerActions');
            const button = document.getElementById('btnEditionRoster');
            if (!target || !button || button.parentElement === target) return;
            const wasFocused = document.activeElement === button;
            target.prepend(button);
            if (wasFocused) button.focus();
          };
          mobileMedia.addEventListener('change', moveRoster);
          const applyCompactBanner = (compact, persist) => {
            bannerEl.classList.toggle('banner--compact', Boolean(compact));
            compactBannerBtn.setAttribute('aria-pressed', String(Boolean(compact)));
            compactBannerBtn.textContent = compact ? '展开横幅' : '收起横幅';
            moveRoster();
            if (persist) {
              try { localStorage.setItem(BANNER_COMPACT_KEY, compact ? '1' : '0'); } catch (_) {}
            }
          };
          try {
            const storedCompact = localStorage.getItem(BANNER_COMPACT_KEY);
            if (storedCompact === '1' || (storedCompact === null && window.innerHeight <= 820)) {
              applyCompactBanner(true, false);
            }
          } catch (_) {}
          moveRoster();
          compactBannerBtn.onclick = () => {
            const compact = !bannerEl.classList.contains('banner--compact');
            applyCompactBanner(compact, true);
            frameCurrentView();
            requestDraw();
          };
        }

        const seriesMarkGroup = document.getElementById('settingSeriesMarkStyle');
        const datesCheck = document.getElementById('settingShowGameDates');
        datesCheck.checked = showGameDates;
        datesCheck.onchange = () => setGameDates(datesCheck.checked);
        const finalsBadgesCheck = document.getElementById('settingShowFinalsBadges');
        if (seriesMarkGroup) {
          const markButtons = [...seriesMarkGroup.querySelectorAll('[data-mark-style]')];
          const syncSeriesMarkButtons = () => markButtons.forEach(button => {
            const selected = button.dataset.markStyle === currentSeriesMarkStyle;
            button.classList.toggle('active', selected);
            button.setAttribute('aria-pressed', String(selected));
          });
          syncSeriesMarkButtons();
          seriesMarkGroup.addEventListener('click', event => {
            const option = event.target.closest('[data-mark-style]');
            if (!option || option.dataset.markStyle === currentSeriesMarkStyle) return;
            currentSeriesMarkStyle = option.dataset.markStyle === 'text' ? 'text' : 'check';
            syncSeriesMarkButtons();
            document.body.dataset.seriesMarkStyle = currentSeriesMarkStyle;
            try { localStorage.setItem(SERIES_MARK_STYLE_KEY, currentSeriesMarkStyle); } catch (_) {}
            if (allData[currentEditionId]) {
              renderCurrentBracket(allData[currentEditionId]);
              requestDraw();
            }
          });
        }
        if (finalsBadgesCheck) {
          finalsBadgesCheck.checked = showFinalsBadges;
          finalsBadgesCheck.addEventListener('change', () => {
            showFinalsBadges = Boolean(finalsBadgesCheck.checked);
            document.body.dataset.finalsBadges = showFinalsBadges ? 'on' : 'off';
            try { localStorage.setItem(SHOW_FINALS_BADGES_KEY, showFinalsBadges ? '1' : '0'); } catch (_) {}
            requestDraw();
          });
        }
        // Window resize & dynamic layout/numbering redraw connectors
        window.addEventListener('resize', requestDraw);
        window.addEventListener('go:numbering-decorated', requestDraw);
        window.addEventListener('go:ui-style-changed', requestDraw);
        window.addEventListener('go:ui-width-changed', requestDraw);
        // Hidden cards had zero dimensions when the bracket was first laid out.
        viewport.addEventListener('go:bracket-revealed', () => {
          if (allData[currentEditionId]) renderCurrentBracket(allData[currentEditionId]);
        });
        document.getElementById('matchDialogBody').addEventListener('go:match-spoiler-toggle', () => renderMatchBody?.());
        window.addEventListener('go:spoiler-changed', () => {
          renderMatchBody?.();
          const data = allData[currentEditionId];
          if (!data) return;
          clearHighlight();
          renderCurrentBracket(data);
          requestDraw();
        });
        window.addEventListener('go:sidebar-toggled', () => {
          if (allData[currentEditionId]) {
            frameCurrentView();
            requestDraw();
          }
        });
        window.addEventListener('go:edit-mode-changed', event => {
          if (!event.detail?.enabled) closePlayerDrawer({restoreFocus: false});
          if (allData[currentEditionId] && currentViewMode === 'modern') renderCurrentBracket(allData[currentEditionId]);
          requestDraw();
        });
        document.fonts?.ready?.then(() => {
          if (allData[currentEditionId]) requestDraw();
        });
        document.getElementById('matchDialog').addEventListener('go:sgf-link-changed', event => {
          const game = event.detail;
          const slot = event.currentTarget.querySelector(`[data-sgf-action="${CSS.escape(game.id)}"]`);
          if (slot) slot.innerHTML = matchSgfButton(game);
        });
        document.getElementById('matchDialog').addEventListener('close', () => {
          // A queued close event must not reset a dialog that was reopened immediately.
          if (!document.getElementById('matchDialog').open) {
            openMatchContext = null;
            renderMatchBody = null;
            document.getElementById('matchDialogBody').replaceChildren();
            window.GoViewerSgf?.reset();
            if (!restoringRoute && dialogOpenedMatchUrl) {
              dialogOpenedMatchUrl = false;
              syncUrl({push: false, match: null, tab: null});
            }
          }
        });
        window.addEventListener('keydown', e => {
          if (e.key === 'Escape') {
            if (e.defaultPrevented || document.getElementById('matchDialog').open) return;
            document.getElementById('displaySettingsMenu')?.removeAttribute('open');
            document.getElementById('prelimPickerMenu')?.removeAttribute('open');
            if (document.body.classList.contains('catalog-open')) { setMobileCatalog(false); return; }
            if (mobileMedia.matches && more.getAttribute('aria-expanded') === 'true') {
              more.setAttribute('aria-expanded', 'false'); more.focus(); return;
            }
            closePlayerDrawer({restoreFocus: true});
            searchDropdown.style.display = 'none';
            clearHighlight();
          }
        });
      }

      // Pan & Zoom Implementation
      function setupSegmentedControls() {
        const groups = [...document.querySelectorAll('[data-segmented]')];
        const sync = () => groups.forEach(group => {
          const active = group.querySelector('.view-toggle-btn.active');
          if (!active || group.hidden) return;
          group.style.setProperty('--segment-x', `${active.offsetLeft}px`);
          group.style.setProperty('--segment-width', `${active.offsetWidth}px`);
        });
        const observer = new MutationObserver(sync);
        groups.forEach(group => observer.observe(group, {subtree: true, attributes: true, attributeFilter: ['class', 'hidden']}));
        if (window.ResizeObserver) {
          const resize = new ResizeObserver(sync);
          groups.forEach(group => resize.observe(group));
        }
        window.addEventListener('resize', sync);
        requestAnimationFrame(sync);
      }

      function setupPanZoom() {
        let zoomTimer;
        const scrollHome = () => viewport.scrollTo({left: 0, top: 0,
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
        const transitionZoom = () => {
          canvas.classList.add('is-zoom-transitioning');
          clearTimeout(zoomTimer);
          zoomTimer = setTimeout(() => { canvas.classList.remove('is-zoom-transitioning'); requestDraw(); }, 220);
        };
        document.getElementById('btnFitView').onclick = () => {
          const fit = Math.min((viewport.clientWidth - 40) / canvas.scrollWidth, (viewport.clientHeight - 40) / canvas.scrollHeight, 1);
          setZoom(fit); scrollHome();
        };
        document.getElementById("btnZoomIn").onclick = () => setZoom(zoomLevel + 0.1);
        document.getElementById("btnZoomOut").onclick = () => setZoom(zoomLevel - 0.1);
        document.getElementById("btnResetZoom").onclick = () => {
          setZoom(1); scrollHome();
        };

        function setZoom(newZoom) {
          transitionZoom();
          zoomLevel = Math.min(Math.max(0.12, newZoom), 2.0);
          canvas.style.setProperty('--viewer-canvas-zoom', String(zoomLevel));
          document.getElementById("btnResetZoom").textContent = Math.round(zoomLevel * 100) + "%";
          requestDraw();
        }

        const usePageScroll = () => mobileMedia.matches && Boolean(canvas.querySelector(':scope > [data-team-lineup]'));
        viewport.addEventListener('wheel', event => {
          if (usePageScroll() || (!event.ctrlKey && !event.metaKey)) return;
          event.preventDefault();
          const rect = viewport.getBoundingClientRect();
          const anchorX = (event.clientX - rect.left + viewport.scrollLeft) / zoomLevel;
          const anchorY = (event.clientY - rect.top + viewport.scrollTop) / zoomLevel;
          const next = zoomLevel * Math.exp(-event.deltaY * 0.002);
          setZoom(next);
          viewport.scrollLeft = anchorX * zoomLevel - (event.clientX - rect.left);
          viewport.scrollTop = anchorY * zoomLevel - (event.clientY - rect.top);
        }, {passive: false});

        viewport.addEventListener("mousedown", (e) => {
          if (usePageScroll() || e.target.closest(".match-card, table, button, select, a[href]")) return;
          isPanning = true;
          startX = e.pageX - viewport.offsetLeft;
          startY = e.pageY - viewport.offsetTop;
          scrollLeft = viewport.scrollLeft;
          scrollTop = viewport.scrollTop;
        });

        viewport.addEventListener("mouseleave", () => isPanning = false);
        viewport.addEventListener("mouseup", () => isPanning = false);

        viewport.addEventListener("mousemove", (e) => {
          if (!isPanning) return;
          e.preventDefault();
          const x = e.pageX - viewport.offsetLeft;
          const y = e.pageY - viewport.offsetTop;
          viewport.scrollLeft = scrollLeft - (x - startX);
          viewport.scrollTop = scrollTop - (y - startY);
        });

        let pinchStartDist = 0;
        let pinchStartZoom = 1;
        viewport.addEventListener('touchstart', event => {
          if (event.touches.length === 2) {
            const dx = event.touches[0].clientX - event.touches[1].clientX;
            const dy = event.touches[0].clientY - event.touches[1].clientY;
            pinchStartDist = Math.hypot(dx, dy);
            pinchStartZoom = zoomLevel;
          }
        }, {passive: true});
        viewport.addEventListener('touchmove', event => {
          if (!usePageScroll() && event.touches.length === 2 && pinchStartDist > 10) {
            event.preventDefault();
            const dx = event.touches[0].clientX - event.touches[1].clientX;
            const dy = event.touches[0].clientY - event.touches[1].clientY;
            const dist = Math.hypot(dx, dy);
            setZoom(pinchStartZoom * (dist / pinchStartDist));
          }
        }, {passive: false});
        viewport.addEventListener('touchend', () => {
          pinchStartDist = 0;
        }, {passive: true});
      }

      window.GoViewerBracketOrientation = {
        get: () => currentOrientation,
        setTemporary: orient => applyOrientation(orient, {persist: false, skipUrlSync: true, skipFrame: true})
      };
      window.getBracketExportContext = function() {
        const data = activeMultiSportTeam || activeMultiSportLeague?.data || activeMultiSportBracket?.data || allData[currentEditionId], meta = indexList.find(e => e.id === currentEditionId);
        if (!data || !meta) return null;
        const ongoing = M.editionOngoing(meta);
        const teamTitleName = t => {
          const zh = String(t?.name_zh || '').trim();
          const native = String(t?.name_native || '').trim();
          return zh && native && native !== zh ? `${zh}（${native}）` : zh;
        };
        let champion = teamTitleName(data.team_competition?.champion) || data.champion?.name_zh || (!activeMultiSportTeam && meta.champion) || (ongoing ? '' : '—');
        let runner = teamTitleName(data.team_competition?.runner_up) || data.runner_up?.name_zh || (!activeMultiSportTeam && meta.runner_up) || (ongoing ? '' : '—');
        let score = M.displayFinalsScore(meta, data) || (ongoing || M.isSingleGameFinal(data, meta) ? '' : '—');
        let scoreLabel = data.team_competition && data.edition.edition_number != null && data.edition.edition_number < 3 ? '团体总局分' : '决赛总比分';
        if (activeMultiSportTeam) {score=''; scoreLabel='';}
        let statusText = !champion && ongoing ? '进行中' : '';
        if (window.GoViewerTeam?.hasNongshimTies?.(data) && window.GoViewerTeam?.nongshimModel) {
          const ns = window.GoViewerTeam.nongshimModel(data);
          const formatTeam = entry => entry ? `${M.regionDisplayText(entry.team.name_zh)}（${entry.wins}胜${entry.losses}负）` : '';
          const first = ns.teams.find(t => t.team.finish_rank === 1);
          const second = ns.teams.find(t => t.team.finish_rank === 2);
          const third = ns.teams.find(t => t.team.finish_rank === 3);
          if (!ns.completed) {
            champion = '';
            runner = '';
            score = '';
            scoreLabel = '';
            statusText = ns.stages.length ? `进行中 · ${ns.stages.at(-1).title}` : (ongoing ? '进行中' : '');
          } else {
            statusText = '';
            champion = first ? formatTeam(first) : '—';
            runner = second ? formatTeam(second) : '—';
            if (ns.teams.length >= 3) {
              scoreLabel = '季军';
              score = third ? formatTeam(third) : '—';
            } else {
              scoreLabel = '总比分';
              score = first && second ? `${first.wins}-${second.wins}` : '—';
            }
          }
        }
        return {mode: currentViewMode, orientation: currentOrientation, zoom: zoomLevel, year: meta.year, shortName: meta.tournament_short, editionNumber: meta.edition_number,
          exportTree,
          data,
          scope: currentScope,
          prelimGroup: currentScope === 'prelim' ? (canvas.dataset.prelimGroupTitle || '') : '',
          prelimView: currentScope === 'prelim' ? prelimViewMode : '',
          title: M.editionTitle(data.edition, meta) + ((activeMultiSportBracket || activeMultiSportTeam || activeMultiSportLeague) ? ' · '+canvas.dataset.multiSportProject : ''),
          unofficialEdition: M.isUnofficialEdition(data),
          projectLabel: (activeMultiSportBracket || activeMultiSportTeam || activeMultiSportLeague) ? (canvas.dataset.multiSportProject || '') : '',
          champion,
          runner,
          score,
          scoreLabel,
          statusText,
          period: editionPeriodLabel(data, meta) || '—',
          rules: [data.edition.rules, data.edition.komi, data.edition.time_limit].filter(Boolean).join(' · '),
          notice: document.getElementById('viewerNotice').textContent,
          editionId: currentEditionId,
          // 导出时按全部循环圈分组纵向排列；范围与当前赛段一致。
          league: (() => {
            if (!window.GoViewerLeague) return null;
            if (activeMultiSportLeague) return {data, groups:activeMultiSportLeague.groups, scope:currentScope};
            const rounds = currentScope === 'prelim'
              ? M.visibleRounds(data).filter(M.isPrelimRound)
              : M.roundsForView(data).mainRounds;
            const groups = window.GoViewerLeague.partition(data, rounds).groups;
            return groups.length ? {data, groups, scope: currentScope} : null;
          })(),
          groupDouble: activeGroupDouble ? {title: activeGroupDouble.title} : null};
      };
      window.prepareBracketExport = function() {
        canvas.querySelectorAll('.is-player-active').forEach(el => el.classList.remove('is-player-active'));
        fitPlayerNames();
        syncBracketHeaderHeights();
        layoutBracketMatches();
        drawConnectors();
      };

      window.refreshViewerData = function(snapshot) {
        snapshot = M.hydrateSnapshot(snapshot);
        const viewState={zoom:zoomLevel,left:viewport.scrollLeft,top:viewport.scrollTop,list:document.getElementById('editionList').scrollTop};
        const searchValue=document.getElementById('searchInput').value;
        const openPlayer = editorDrawer?.currentPlayerId();
        // 保存等刷新不再无故关闭对局详情：记录打开状态，稍后原地更新内容。
        const matchDialog = document.getElementById('matchDialog');
        const dialogWasOpen = !!(matchDialog.open && openMatchContext);
        const dialogScroll = dialogWasOpen ? (document.getElementById('matchDialogBody')?.scrollTop || 0) : 0;
        if (Array.isArray(snapshot.index)) {
          indexList.splice(0, indexList.length, ...snapshot.index);
          if (boot && boot.indexById) {
            boot.indexById.clear();
            for (const item of indexList) if (item && item.id) boot.indexById.set(item.id, item);
          }
        }
        if (Array.isArray(snapshot.ranking)) {
          rankingList.splice(0, rankingList.length, ...snapshot.ranking);
        }
        if (!snapshot.partial) {
          for (const key of Object.keys(allData)) delete allData[key];
          dataClient?.invalidateAllEditions?.();
        }
        // 删除届次时，增量快照只带回仍存在的届次；被删届次需从缓存移除。
        for (const removed of snapshot.deleted_editions || []) {
          delete allData[removed];
          dataClient?.invalidateEdition?.(removed);
        }
        Object.assign(allData, snapshot.editions);
        if (dataClient?.rememberEdition) {
          for (const [edKey, edVal] of Object.entries(snapshot.editions || {})) {
            dataClient.rememberEdition(edKey, edVal);
          }
        }
        if (snapshot.players) {
          if (Array.isArray(window.PLAYERS_DATA)) {
            window.PLAYERS_DATA.splice(0, window.PLAYERS_DATA.length, ...snapshot.players);
          } else {
            window.PLAYERS_DATA = snapshot.players;
          }
        }
        if (snapshot.playerAliases) {
          window.PLAYER_ID_ALIASES = window.PLAYER_ID_ALIASES || {};
          window.PLAYER_NAME_ALIASES = window.PLAYER_NAME_ALIASES || {};
          for (const k of Object.keys(window.PLAYER_ID_ALIASES)) delete window.PLAYER_ID_ALIASES[k];
          for (const k of Object.keys(window.PLAYER_NAME_ALIASES)) delete window.PLAYER_NAME_ALIASES[k];
          Object.assign(window.PLAYER_ID_ALIASES, snapshot.playerAliases.ids || {});
          Object.assign(window.PLAYER_NAME_ALIASES, snapshot.playerAliases.names || {});
          playerAliases = {ids: window.PLAYER_ID_ALIASES, names: window.PLAYER_NAME_ALIASES};
        }
        if (snapshot.players || !snapshot.partial) {
          const playersDir = snapshot.players || window.PLAYERS_DATA || [];
          playerList.splice(0, playerList.length, ...M.collectPlayers(allData, playersDir));
        }
        if (!dialogWasOpen) matchDialog.close();
        document.getElementById('searchDropdown').style.display = 'none';
        dataClient?.invalidateCatalog?.();
        // A table view keeps its filters; the bracket still re-renders underneath.
        window.__goViewerRefreshing=true;
        try { loadEdition(currentEditionId, {push: false, skipCatalogSwitch: true}); } finally { window.__goViewerRefreshing=false; }
        catalog?.invalidate?.();
        document.getElementById('searchInput').value=searchValue;
        zoomLevel=viewState.zoom;canvas.style.setProperty('--viewer-canvas-zoom', String(zoomLevel));document.getElementById('btnResetZoom').textContent=Math.round(zoomLevel*100)+'%';
        viewport.scrollLeft=viewState.left;viewport.scrollTop=viewState.top;document.getElementById('editionList').scrollTop=viewState.list;requestDraw();
        window.GoViewerTable?.refresh();
        if (dialogWasOpen) {
          const editionData = allData[openMatchContext.editionId];
          const singleGame = openMatchContext.singleGame;
          const refreshed = editionData ? mForDetails(openMatchContext.id, editionData, singleGame) : null;
          if (refreshed) {
            showMatchDetails(singleGame ? M.singleGamePresentation(refreshed) : refreshed, {inPlace: true, singleGame});
            const dialogBody = document.getElementById('matchDialogBody');
            if (dialogBody) dialogBody.scrollTop = dialogScroll;
          } else {
            openMatchContext = null;
            matchDialog.close();
          }
        }
        if(document.getElementById('rosterDialog').open)renderRoster();
        if (openPlayer) window.showPlayer(openPlayer);
      };

      // 供对局表格等模块读取当前赛段范围（正赛/预选赛）
      window.GoViewerScope = {get current() { return currentScope; }};

      // Start on DOM ready
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
      } else {
        init();
      }
    })();
