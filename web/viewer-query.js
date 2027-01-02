/* Query view: filtered match table, pagination and two-way bracket location. */
(function () {
  const M = window.GoViewerModel, E = M.escape;
  const indexList = window.TOURNAMENTS_INDEX || [];
  const allData = window.ALL_TOURNAMENTS_DATA || {};
  const byId = new Map();
  let catalogOptionsLoading = null;
  const editionLoadingFor = new Set();

  function editionMetaFromData(id, data) {
    if (!data) return null;
    if (window.GoStatsBoot?.indexItemFromEdition) return window.GoStatsBoot.indexItemFromEdition(data);
    return {
      id: data.id || id,
      tournament_id: data.tournament_id || '',
      tournament_short: data.tournament_short || data.short_name || data.tournament_name || '',
      tournament_name: data.tournament_name || data.tournament_short || '',
      edition_number: data.edition_number ?? null,
      sponsor_title: data.sponsor_title ?? null,
      year: data.year ?? null,
      seq: data.seq ?? 0,
      category: data.category || '',
      domestic_country: data.domestic_country || null,
      status: data.status || '',
      champion: data.champion || '',
      runner_up: data.runner_up || '',
    };
  }

  function syncById() {
    byId.clear();
    for (const item of (window.TOURNAMENTS_INDEX || indexList)) {
      if (item && item.id) byId.set(item.id, item);
    }
    for (const [id, data] of Object.entries(allData)) {
      if (!byId.has(id) && data) {
        const meta = editionMetaFromData(id, data);
        if (meta && meta.id) byId.set(meta.id, meta);
      }
    }
  }
  syncById();
  const PAGE_SIZE = 100;
  let rows = [], page = 0, active = false, editionSynced = false, dirty = true, lastSourceKey = '', tableScopeMode = 'edition';
  const dataClient = window.GoStatsDataClient || null;
  const publicMode = !!(dataClient && dataClient.isPublic);
  const lazyMode = !!(dataClient && (dataClient.isLazy || dataClient.isPublic));
  let serverTotal = null, serverToken = 0;
  let restoreScroll = null, restoringFilters = false;
  let lastLocation = null, restoreMatch = '';
  const tableFields = {
    q: 'tablePlayer', tournament: 'tableTournament', filter_ed: 'tableEdition', round: 'tableRound', team: 'tableTeam',
    round_dim: 'tableRoundDim', status: 'tableStatus', from: 'tableDateFrom', to: 'tableDateTo', sort: 'tableSort'
  };
  const RESULT_MAP = {decided: 'decided', no_result: 'no_result', scheduled: 'scheduled', pending: 'pending'};
  const SORT_MAP = {date_desc: 'date_desc', date_asc: 'date_asc', edition_desc: 'edition',
                    edition_asc: 'edition', round_asc: 'edition'};
  const $ = id => document.getElementById(id);

  function aliases() {
    return {ids: window.PLAYER_ID_ALIASES || {}, names: window.PLAYER_NAME_ALIASES || {}};
  }
  // Same accepted formats and calendar rules as the match and head-to-head APIs.
  // Partial dates cover the full known year/month without supplying a fake day.
  function dateSpan(value) {
    const text = String(value || '').trim();
    const parts = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(text)
      || /^(\d{4})[-/.年](\d{1,2})月?$/.exec(text)
      || /^(\d{4})年?$/.exec(text);
    if (!parts) return null;
    const [, year, month, day] = parts;
    if (!month) return [`${year}-01-01`, `${year}-12-31`];
    const y = Number(year), m = Number(month);
    if (m < 1 || m > 12) return null;
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    const last = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
    const prefix = `${year}-${month.padStart(2, '0')}`;
    if (!day) return [`${prefix}-01`, `${prefix}-${last}`];
    if (Number(day) < 1 || Number(day) > last) return null;
    const iso = `${prefix}-${day.padStart(2, '0')}`;
    return [iso, iso];
  }
  function dateMatches(matchDate, fMin, fMax, unknown) {
    const span = dateSpan(matchDate);
    if (!span) return Boolean(unknown);
    return !(fMin && span[1] < fMin) && !(fMax && span[0] > fMax);
  }
  function useServerQuery() {
    if (publicMode) return true;
    if (!lazyMode) return false;
    const edition = $('tableEdition')?.value;
    return !(edition && allData[edition]);
  }
  // 台次中的棋手与参赛队一一对应。执色、名单及同一棋手其他场次均不能决定本局归属。
  function boardTeams(entry, roundId, players) {
    if (!entry || entry.tie.round_id !== roundId) return;
    const {tie, board, teams} = entry;
    if (tie.team_1_id === tie.team_2_id || board.team_1_player_id === board.team_2_player_id) return;
    const sides = Object.create(null);
    for (const side of [1, 2]) {
      const id = board[`team_${side}_player_id`];
      const team = teams.get(tie[`team_${side}_id`]);
      if (id && team?.name_zh && players.filter(p => p?.id === id).length === 1) sides[id] = team;
    }
    return sides;
  }
  function rebuild(singleEditionId) {
    if (publicMode) { dirty = false; return; }
    dirty = false;
    serverTotal = null;
    rows = [];
    const entries = (lazyMode && singleEditionId && allData[singleEditionId])
      ? [[singleEditionId, allData[singleEditionId]]]
      : Object.entries(allData);
    lastSourceKey = (lazyMode && singleEditionId && allData[singleEditionId]) ? singleEditionId : '*';
    for (const [editionId, data] of entries) {
      const meta = byId.get(editionId);
      if (!meta || !data) continue;
      const archived = (meta.category || data.tournament?.category) === 'archive_only';
      const stageOrders = M.sameDayStageOrders(data.rounds);
      const boards = new Map();
      const teams = new Map((data.team_competition?.teams || []).map(team => [team.id, team]));
      for (const tie of data.team_competition?.ties || []) {
        for (const board of tie.boards || []) {
          boards.set(board.id, boards.has(board.id) ? null : {tie, board, teams});
        }
      }
      for (const round of data.rounds || []) {
        for (const match of round.matches || []) {
          if (!M.listedMatch(match, archived)) continue;
          const entry = boards.get(match.id);
          const players = M.participants(match);
          rows.push({
            id: match.id, editionId, meta, edition: data.edition, tournament: data.tournament,
            ...M.matchOrderFields(round, match, stageOrders),
            roundId: round.id, roundName: round.round_name, roundOrder: round.round_order,
            match, players, teams: boardTeams(entry, round.id, players), status: M.matchStatus(match),
            date: dateSpan(match.date)?.[0] || '', sortDate: match.date || '',
            result: M.matchResult(match), boardNumber: entry?.board.board_number
          });
        }
      }
    }
  }
  function matchesDistinctPlayers(match, terms, aliases) {
    // 与服务端相同：每个名字必须对应一名不同的棋手。
    const players = [match.black_player, match.white_player, match.participant_1, match.participant_2];
    const candidates = terms.map(term => [...new Set(players
      .filter(p => p?.id && M.matchesPlayerQuery(p, term, aliases))
      .map(p => p.id))]);
    const used = new Set();
    const visit = index => index === candidates.length || candidates[index].some(id => {
      if (used.has(id)) return false;
      used.add(id);
      const found = visit(index + 1);
      used.delete(id);
      return found;
    });
    return visit(0);
  }
  function filtered() {
    if (useServerQuery()) return rows.slice();   // 服务端已按同一条件筛选与排序
    const tournament = $('tableTournament').value;
    const edition = $('tableEdition').value;
    const round = $('tableRound').value;
    const team = $('tableTeam').value;
    const roundDim = $('tableRoundDim') ? $('tableRoundDim').value : '';
    const query = $('tablePlayer').value.trim();
    const status = $('tableStatus').value;
    const sgfOnly = $('tableSgfOnly') ? $('tableSgfOnly').checked : false;
    const alias = aliases();
    const scopeRounds = edition ? new Set(scopedRounds(allData[edition]).map(r => r.id)) : null;
    const dimMatch = row => {
      if (!roundDim) return true;
      const dims = window.GoNumbering?.dimsForRound?.(row.roundId);
      if (!dims) return false;
      return ('phase:' + dims.phase) === roundDim || ('round:' + dims.roundCode) === roundDim;
    };
    let list = rows.filter(row =>
      (!tournament || row.meta.tournament_id === tournament) &&
      (!edition || row.editionId === edition) &&
      (!scopeRounds || scopeRounds.has(row.roundId)) &&
      (!round || row.roundId === round) &&
      (!team || Object.values(row.teams || {}).some(side => side.id === team)) &&
      (!status || row.status === status) &&
      (!sgfOnly || Boolean(row.match.has_sgf || row.match.sgf?.present)) &&
      dimMatch(row));
    if (query) {
      const terms = query.split(/\s+/).slice(0, 4);
      list = terms.length > 1
        ? list.filter(row => matchesDistinctPlayers(row.match, terms, alias))
        : list.filter(row => row.players.some(p => p?.id && M.matchesPlayerQuery(p, query, alias))
          || M.matchesPlayerQuery({id: row.match.id, name_zh: row.match.id}, query, alias));
    }
    const fMin = dateSpan($('tableDateFrom')?.value)?.[0];
    const fMax = dateSpan($('tableDateTo')?.value)?.[1];
    const dateUnknown = $('tableDateUnknown')?.checked ?? true;
    if (fMin || fMax || !dateUnknown) {
      list = list.filter(row => dateMatches(row.match.date, fMin, fMax, dateUnknown));
    }
    const sort = $('tableSort').value;
    const cmp = {
      date_desc: (a, b) => (b.date || '').localeCompare(a.date || '') || M.compareSameDayMatches(a, b, true),
      date_asc: (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || M.compareSameDayMatches(a, b, false),
      edition_desc: (a, b) => b.meta.seq - a.meta.seq || (a.date || '').localeCompare(b.date || ''),
      edition_asc: (a, b) => a.meta.seq - b.meta.seq || (a.date || '').localeCompare(b.date || ''),
      round_asc: (a, b) => a.meta.seq - b.meta.seq || a.roundOrder - b.roundOrder || (a.match.match_number || 0) - (b.match.match_number || 0)
    }[sort] || ((a, b) => b.date.localeCompare(a.date));
    return list.slice().sort(cmp);
  }
  function updateFilterLabel() {
    const button = $('tableFilterToggle');
    if (button.getAttribute('aria-expanded') === 'true') {
      button.textContent = '收起筛选';
      return;
    }
    const f = routeFilters();
    const global = $('tableView').dataset.tableScope === 'global';
    const roundChip = $('tableRounds').querySelector('.round-chip.active');
    const count = window.GoViewerUI.mobile.matches ? [
      global && f.tournament, global && f.filter_ed, f.q, f.team, f.status, f.sgf,
      f.from || f.to, f.unknown, f.round_dim, f.round && roundChip?.dataset.tableRound !== f.round
    ].filter(Boolean).length : 0;
    button.textContent = count ? '筛选 · ' + count : '筛选';
  }
  function render() {
    if (!active) return;
    updateQueryScope();
    updateFilterLabel();
    if (active && !restoringFilters) window.dispatchEvent(new Event('go:table-filters-changed'));
    const from = $('tableDateFrom')?.value.trim();
    const to = $('tableDateTo')?.value.trim();
    const fromSpan = dateSpan(from), toSpan = dateSpan(to);
    const invalid = (from && !fromSpan) || (to && !toSpan);
    const reversed = fromSpan && toSpan && fromSpan[0] > toSpan[1];
    const message = $('tableSearchError');
    const retry = $('tableSearchRetry');
    if (invalid || reversed) {
      $('tableView').removeAttribute('aria-busy');
      serverToken++;  // Ignore an in-flight query for older, valid conditions.
      message.firstChild.textContent = invalid ? '日期无效，请输入有效的年、月或日。' : '起始日期不能晚于结束日期。';
      retry.hidden = true;
      message.hidden = false;
      return;
    }
    message.firstChild.textContent = '检索失败 ';
    retry.hidden = false;
    if (useServerQuery()) { rebuildPublic(); return; }
    serverToken++;
    $('tableSearchError').hidden = true;
    const ed = $('tableEdition')?.value || '';
    const neededKey = lazyMode && ed && allData[ed] ? ed : '*';
    if (dirty || serverTotal !== null || lastSourceKey !== neededKey) rebuild(ed);
    return renderLocal();
  }
  async function rebuildPublic() {
    if (!dataClient) return;
    const token = ++serverToken;
    const status = $('tableStatus').value;
    const sort = $('tableSort').value;
    const sgf = $('tableSgfOnly')?.checked ? '1' : undefined;
    const unknown = $('tableDateUnknown');
    const params = {
      q: $('tablePlayer').value.trim() || undefined,
      edition: $('tableEdition').value || undefined,
      tournament: $('tableTournament').value || undefined,
      round: $('tableRound').value || undefined,
      team: $('tableTeam').value || undefined,
      date_from: $('tableDateFrom')?.value.trim() || undefined,
      date_to: $('tableDateTo')?.value.trim() || undefined,
      include_unknown_date: unknown ? (unknown.checked ? '1' : '0') : undefined,
      page: page + 1,
      page_size: PAGE_SIZE,
      ...(publicMode ? {
        result: RESULT_MAP[status], sgf_only: sgf, sort: SORT_MAP[sort] || 'date_desc',
      } : {
        status: status || undefined, only_with_sgf: sgf, sort: sort || 'date_desc',
        round_dim: $('tableRoundDim')?.value || undefined,
      }),
    };
    $('tableSearchError').hidden = true;
    $('tableView').setAttribute('aria-busy', 'true');
    let payload;
    try {
      payload = await dataClient.search(params);
    } catch (error) {
      if (token !== serverToken) return;
      $('matchesTableBody').replaceChildren();
      $('tableCount').textContent = '';
      $('tablePager').hidden = true;
      $('tablePager').replaceChildren();
      $('tableView').removeAttribute('aria-busy');
      $('tableSearchError').hidden = false;
      return;
    }
    if (token !== serverToken) return;      // 旧响应不得覆盖新的筛选结果
    serverTotal = payload.page.total;
    const current = window.GoViewerUI.pager.state({page: page + 1, total: serverTotal, pageSize: PAGE_SIZE}).page;
    if (page + 1 !== current) {
      page = current - 1;
      return rebuildPublic();
    }
    rows = (payload.items || []).map(item => {
      const meta = byId.get(item.edition_id) || {
        id: item.edition_id, tournament_id: item.tournament_id,
        tournament_short: item.tournament_short, tournament_name: item.tournament_name,
        category: item.category, edition_number: item.edition_number,
        year: item.year, seq: item.edition_seq
      };
      const match = item;
      return {
        editionId: item.edition_id, meta,
        edition: {id: item.edition_id, year: item.year, edition_number: item.edition_number, finals_type: meta.finals_type},
        tournament: {id: item.tournament_id, short_name: item.tournament_short,
                     name_zh: item.tournament_name, category: item.category},
        roundId: item.round_id, roundName: item.round_name || '',
        roundOrder: item.round_order || 0, match,
        players: M.participants(match), teams: item.team_by_player, status: M.matchStatus(match),
        date: dateSpan(match.date)?.[0] || '', sortDate: match.date || '',
        result: M.matchResult(match)
      };
    });
    renderLocal();
  }
  function renderLocal() {
    $('tableView').removeAttribute('aria-busy');
    const list = filtered();
    const totalCount = serverTotal == null ? list.length : serverTotal;
    const pages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    page = Math.min(Math.max(0, page), pages - 1);
    const slice = serverTotal == null ? list.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE) : list;
    const hasBoardValues = slice.some(row => {
      const b = M.matchListGameLabel(row.match, row.roundName, row.edition, row.boardNumber);
      return Boolean(b && b !== '—');
    });
    $('matchesTable')?.classList.toggle('hide-board-col', !hasBoardValues);
    const editRow = isEditModeActive() ? ' tabindex="0"' : '';
    $('matchesTableBody').innerHTML = slice.map(row => {
      const m = row.match;
      const labels = M.matchListLabels({...row.meta, edition_id: row.editionId ?? row.meta?.edition_id}, row.roundName, m.display_round);
      const colors = [m.black_player_id && 'black', m.white_player_id && 'white'];
      const board = M.matchListGameLabel(m, row.roundName, row.edition, row.boardNumber);
      const roundText = M.hideRoundParticipantCount(labels.round) || '—';
      const showBoard = board && board !== '—' && !roundText.includes(board);
      return `<tr role="row" data-table-match="${E(m.id)}" data-table-edition="${E(row.editionId)}" data-object-table="matches" data-object-id="${E(m.id)}"${editRow}>
        <td role="cell" class="match-event${labels.smallCompilation ? ' match-compilation' : ''}">${E(labels.smallCompilation ? (labels.tournament || '—') : row.meta.tournament_short)}${M.unofficialBadge(row.meta.category || row.tournament?.category, row.match.statistics_scope, row.match.id)}${M.cwaRatingBadge(row.match.cwa_rated)} ${E(labels.smallCompilation ? '' : M.editionLabel(row.meta))}<br><span class="table-muted">${E(row.meta.year ?? '')}</span></td>
        <td role="cell" class="match-round${roundText.length <= 8 ? ' match-compact' : ''}">${E(roundText)}${showBoard ? `<span class="mobile-board"> · ${E(board)}</span>` : ''}</td>
        <td role="cell" class="match-board">${E(board)}</td>
        ${window.GoViewerUI.match.players(m, row.players, colors, {teams: row.teams})}
        <td role="cell" class="match-result${row.result.length <= 8 ? ' match-compact' : ''}">${E(row.result)}</td>
        <td role="cell" class="table-date-cell">${E(M.dateLabel(m.date))}</td>
        ${window.GoViewerUI.match.actions(m, row.editionId)}</tr>`;
    }).join('') || `<tr role="row"><td role="cell" colspan="8" class="table-empty">没有符合筛选条件的对局。</td></tr>`;
    $('tableCount').textContent = `共 ${totalCount.toLocaleString('zh-CN')} 局`;
    window.GoViewerUI.pager.render($('tablePager'), {
      page: page + 1, pages, mode: 'jump', hideSingle: true,
      ids: {prev: 'tablePrev', next: 'tableNext', jump: 'tablePageJump'},
      onPageChange(target) {
        page = target - 1;
        $('tableView').querySelector('.table-scroll').scrollTop = 0;
        render();
      },
    });
    if (restoreScroll) {
      const [top, left] = restoreScroll;
      $('tableView').querySelector('.table-scroll').scrollTo(left, top);
      if (window.GoViewerUI.mobile.matches) {
        $('tableView').closest('.app-container').scrollTop = restoreScroll[2] || 0;
      }
      restoreScroll = null;
    }
    if (restoreMatch) {
      const button = $('matchesTableBody').querySelector(`[data-locate-match="${CSS.escape(restoreMatch)}"]`);
      restoreMatch = '';
      // 视图切换会先收起工具菜单并移交焦点，待结束后再落回原按钮。
      if (button) requestAnimationFrame(() => {
        if (active && button.isConnected && !$('tableView').contains(document.activeElement)) {
          button.focus({preventScroll: true});
        }
      });
    }
    return {list, slice, pages};
  }
  /* 赛段维度筛选：数据来自编号索引的登记维度（阶段／轮次码），不切割编号字符串。 */
  let numberingDimensionsTask = null;
  let globalNumberingDimensions = null;
  function populateRoundDims() {
    const select = $('tableRoundDim');
    if (!select) return;
    const previous = select.value;
    const edition = $('tableEdition').value;
    const data = edition ? allData[edition] : null;
    if (active && edition && data) window.GoNumbering?.ensureLoaded(edition);
    if (active && !edition && !globalNumberingDimensions && !numberingDimensionsTask && lazyMode && !dataClient?.isPublic
        && location.protocol !== 'file:') {
      numberingDimensionsTask = fetch('/api/page-data/numbering-dimensions', {cache: 'no-store'})
        .then(response => { if (!response.ok) throw new Error('numbering'); return response.json(); })
        .then(data => {
          globalNumberingDimensions = data || {};
          if (active && !$('tableEdition').value) populateRoundDims();
        }).catch(() => {}).finally(() => { numberingDimensionsTask = null; });
    }
    const rounds = data ? (data.rounds || []).map(item => item.id)
      : (window.GoNumbering?.roundIds() || []);
    const phases = new Map(!edition ? Object.entries(globalNumberingDimensions?.phases || {}) : []);
    const codes = new Map(!edition ? Object.entries(globalNumberingDimensions?.roundCodes || {}) : []);
    for (const roundId of rounds) {
      const dims = window.GoNumbering?.dimsForRound?.(roundId);
      if (!dims) continue;
      const labels = window.GoNumbering.dimensionOptions(dims.phase, dims.roundCode);
      phases.set(dims.phase, labels.phase);
      codes.set(dims.roundCode, labels.roundCode);
    }
    const group = (title, entries, prefix) => entries.length
      ? `<optgroup label="${E(title)}">` + [...entries]
        .map(([value, label]) => `<option value="${E(prefix + value)}">${E(label)}</option>`)
        .join('') + '</optgroup>'
      : '';
    select.innerHTML = '<option value="">全部赛段</option>' +
      group('阶段', [...phases], 'phase:') + group('轮次码', [...codes], 'round:');
    // Keep a restored deep-link filter while the readable labels are loading.
    if (previous && ![...select.options].some(option => option.value === previous)) {
      select.add(new Option(previous.replace(/^(?:phase|round):/, ''), previous));
    }
    select.value = previous;
  }
  function ensureCatalogOptions() {
    const dataClient = window.GoStatsDataClient;
    if (!dataClient || typeof dataClient.catalogOptions !== 'function') return Promise.resolve([]);
    const cached = dataClient.getCachedOptions?.();
    if (cached) return Promise.resolve(cached);
    if (catalogOptionsLoading) return catalogOptionsLoading;
    catalogOptionsLoading = dataClient.catalogOptions().then(res => {
      catalogOptionsLoading = null;
      const items = res?.tournaments || [];
      if (items.length && $('tableTournament')) populateTournaments();
      return items;
    }).catch(() => {
      catalogOptionsLoading = null;
      return [];
    });
    return catalogOptionsLoading;
  }

  function ensureTournamentOption(tid, label) {
    const select = $('tableTournament');
    if (!select || !tid) return;
    if (![...select.options].some(opt => opt.value === tid)) {
      const opt = document.createElement('option');
      opt.value = tid;
      opt.textContent = label || tid;
      select.appendChild(opt);
    }
  }

  function populateTournaments() {
    syncById();
    const select = $('tableTournament');
    if (!select) return;
    const previous = select.value;
    const seen = new Map();
    const options = window.GoStatsDataClient?.getCachedOptions?.();
    if (Array.isArray(options) && options.length) {
      for (const item of options) {
        if (item && item.id && M.listedTournament(item) && !seen.has(item.id)) seen.set(item.id, item.short_name || item.name_zh || item.id);
      }
    }
    for (const item of byId.values()) {
      if (item && item.tournament_id && (M.listedTournament(item) ||
          allData[item.id]?.rounds?.some(round => round.matches?.some(m => m.statistics_scope === 'unofficial'))) && !seen.has(item.tournament_id)) {
        seen.set(item.tournament_id, item.tournament_short || item.tournament_name || item.tournament_id);
      }
    }
    select.innerHTML = '<option value="">全部赛事</option>' +
      [...seen].map(([id, name]) => `<option value="${E(id)}">${E(name)}</option>`).join('');
    // Preserve a restored deep-link filter while the full directory loads.
    if (previous) {
      if (!seen.has(previous)) ensureTournamentOption(previous, previous);
      select.value = previous;
    }
  }

  function selectEdition(id) {
    const select = $('tableEdition');
    if (id && ![...select.options].some(option => option.value === id)) {
      const data = allData[id];
      const label = data ? M.editionListTitle(editionMetaFromData(id, data)) : '所选届次';
      const option = new Option(label, id);
      option.dataset.routeEdition = '1';
      select.add(option);
    }
    select.value = id || '';
  }

  function populateEditions() {
    syncById();
    const tournament = $('tableTournament').value;
    const select = $('tableEdition');
    const previous = select.value;
    const preserve = select.selectedOptions[0]?.dataset.routeEdition;
    const list = [];
    const seenIds = new Set();
    const addItem = item => {
      if (!item || !item.id || seenIds.has(item.id)) return;
      seenIds.add(item.id);
      list.push(item);
    };
    const dataClient = window.GoStatsDataClient;
    if (tournament) {
      const cached = dataClient?.getCachedTournamentEditions?.(tournament);
      if (Array.isArray(cached)) cached.forEach(addItem);
      for (const item of byId.values()) {
        if (item.tournament_id === tournament) addItem(item);
      }
      if (!cached && dataClient && typeof dataClient.tournamentEditions === 'function' && !editionLoadingFor.has(tournament)) {
        editionLoadingFor.add(tournament);
        dataClient.tournamentEditions(tournament).then(res => {
          editionLoadingFor.delete(tournament);
          if (Array.isArray(res?.items) && res.items.length) {
            window.GoStatsBoot?.mergeIndex?.(res.items);
            syncById();
          }
          if ($('tableTournament')?.value === tournament) populateEditions();
        }).catch(() => {
          editionLoadingFor.delete(tournament);
        });
      }
    } else {
      for (const item of (window.TOURNAMENTS_INDEX || indexList)) addItem(item);
      if (previous && !seenIds.has(previous) && byId.has(previous)) addItem(byId.get(previous));
    }
    const sorted = window.GoViewerCatalog?.sortEditions ? window.GoViewerCatalog.sortEditions(list, 'desc') : list;
    select.innerHTML = '<option value="">全部届次</option>' + sorted.map(item =>
      `<option value="${E(item.id)}">${E(M.editionListTitle(item))}${item.edition_number != null ? `（${item.year}）` : ''}</option>`).join('');
    selectEdition(preserve || sorted.some(item => item.id === previous) ? previous : '');
    populateRounds();
    populateRoundDims();
  }
  function scopedRounds(data) {
    if (!data) return [];
    const ties = new Set((data.team_competition?.ties || []).map(t => t.round_id));
    const rounds = data.rounds.filter(r => !M.isHistoricalEmptyRound(r) || ties.has(r.id));
    const hasPrelim = rounds.some(round => M.isPrelimRound(round));
    const scope = window.GoViewerScope?.current || 'main';
    if (hasPrelim && scope === 'prelim') return rounds.filter(r => M.isPrelimRound(r));
    if (scope === 'unclassified') return M.roundsForView(data).unclassifiedRounds;
    if (scope === 'main') return rounds.filter(r => !M.isPrelimRound(r) && (M.isTeamCompetition(data) || !M.isUnclassifiedRound(r)));
    return rounds;
  }
  function selectTeam(id) {
    const select = $('tableTeam');
    const edition = $('tableEdition').value;
    // 恢复深链接时，首个分页请求也要带上队伍，避免先显示未筛选的结果。
    if (id && edition && lazyMode && !allData[edition] && ![...select.options].some(o => o.value === id)) {
      select.add(new Option('加载中…', id));
    }
    select.value = id || '';
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  }
  function populateTeams(edition, competition) {
    const select = $('tableTeam');
    const previous = select.dataset.edition === edition ? select.value : '';
    const participating = new Set();
    for (const tie of competition?.ties || []) {
      if (!tie.boards?.length) continue;
      participating.add(tie.team_1_id);
      participating.add(tie.team_2_id);
    }
    const teams = (competition?.teams || []).filter(t => t.name_zh && participating.has(t.id));
    select.dataset.edition = edition;
    select.replaceChildren(new Option('全部队伍', ''), ...teams.map(t => new Option(M.regionDisplayText(t.name_zh), t.id)));
    if (teams.some(t => t.id === previous)) select.value = previous;
    $('tableTeamField').hidden = !teams.length;
  }
  function populateRounds() {
    const edition = $('tableEdition').value;
    const select = $('tableRound');
    const previous = select.value;
    const data = allData[edition];
    populateTeams(edition, data?.team_competition);
    if (!data) {
      select.innerHTML = '<option value="">全部轮次</option>'; select.disabled = true;
      populateRoundStrip();
      if (edition && lazyMode && dataClient) {
        dataClient.ensureEdition(edition).then(loaded => {
          if (loaded && !allData[edition]) allData[edition] = loaded;
          if ($('tableEdition').value === edition && allData[edition]) {
            populateRounds();
            populateRoundDims();
          }
        }).catch(() => {});
      }
      return;
    }
    select.disabled = false;
    select.innerHTML = '<option value="">全部轮次</option>' + scopedRounds(data).map(round =>
      `<option value="${E(round.id)}">${E(M.roundLabelForDisplay(round, data?.tournament?.id, edition))}</option>`).join('');
    select.value = [...select.options].some(option => option.value === previous) ? previous : '';
    populateRoundStrip();
  }
  // Mobile-friendly round list: one tap filters the table to that round.
  function updateRoundFade() {
    const strip = $('tableRounds');
    strip.classList.toggle('more-rounds', strip.scrollWidth > strip.clientWidth + strip.scrollLeft + 1);
  }
  function populateRoundStrip() {
    const strip = $('tableRounds');
    if (!strip) return;
    const edition = $('tableEdition').value, data = allData[edition];
    if (!data) { strip.innerHTML = ''; strip.hidden = true; return; }
    strip.hidden = false;
    const current = $('tableRound').value;
    strip.innerHTML = `<button type="button" class="round-chip${current ? '' : ' active'}" data-table-round="">全部轮次</button>` +
      scopedRounds(data).map(round => `<button type="button" class="round-chip${current === round.id ? ' active' : ''}" data-table-round="${E(round.id)}">${E(M.roundLabelForDisplay(round, data?.tournament?.id, edition))}<small>${round.matches.length}局</small></button>`).join('');
    requestAnimationFrame(() => {
      const chip = strip.querySelector('.active');
      if (chip && strip.clientWidth) {
        const offset = chip.getBoundingClientRect().left - strip.getBoundingClientRect().left;
        if (offset < 0 || offset + chip.offsetWidth > strip.clientWidth) {
          strip.scrollLeft += offset - (strip.clientWidth - chip.offsetWidth) / 2;
        }
      }
      updateRoundFade();
    });
  }
  function routeFilters() {
    const state = Object.fromEntries(Object.entries(tableFields).map(([key, id]) => [key, $(id)?.value.trim() || '']));
    if (state.sort === 'date_desc') state.sort = '';
    return {...state, sgf: $('tableSgfOnly')?.checked ? '1' : '', unknown: $('tableDateUnknown')?.checked === false ? '0' : '',
      page: page > 0 ? String(page + 1) : ''};
  }
  function rememberPosition(tableMatch = '') {
    if (!active) return;
    const scroll = $('tableView').querySelector('.table-scroll');
    const container = $('tableView').closest('.app-container');
    const tableScroll = [scroll.scrollTop, scroll.scrollLeft, container.scrollTop];
    if (tableMatch === history.state?.tableMatch && tableScroll.every((value, index) => value === history.state?.tableScroll?.[index])) return;
    try { history.replaceState({...history.state, tableScroll, tableMatch}, ''); } catch (_) {}
  }
  function isEditModeActive() {
    return Boolean(document.body.classList.contains('edit-mode') || window.GoViewerEditor?.enabled?.());
  }
  function queryScope() {
    const current = window.GoViewerNavigate?.currentEdition?.();
    const edition = $('tableEdition')?.value;
    return tableScopeMode === 'global' || !current || edition !== current ? 'global' : 'edition';
  }
  function updateQueryScope() {
    if (active) document.body.dataset.tableQuery = queryScope();
  }
  function applyTableScopeMode(mode) {
    if (mode === 'global' || mode === 'edition') tableScopeMode = mode;
    const effective = isEditModeActive() ? 'global' : tableScopeMode;
    const tv = $('tableView');
    if (tv) tv.dataset.tableScope = effective;
    const sortSel = $('tableSort');
    if (sortSel) {
      const hideEditionSort = effective === 'edition';
      for (const opt of sortSel.options) {
        if (opt.value === 'edition_desc' || opt.value === 'edition_asc') opt.hidden = hideEditionSort;
      }
      if (hideEditionSort && (sortSel.value === 'edition_desc' || sortSel.value === 'edition_asc')) {
        sortSel.value = 'date_desc';
      }
    }
    return effective;
  }
  function syncToCurrentEdition(editionId) {
    syncById();
    const urlEdition = editionId || window.GoViewerNavigate?.currentEdition?.() || new URLSearchParams(location.search).get('ed');
    const targetMeta = urlEdition && (byId.get(urlEdition) || editionMetaFromData(urlEdition, allData[urlEdition]));
    if (urlEdition && (allData[urlEdition] || targetMeta)) {
      if (targetMeta?.tournament_id) ensureTournamentOption(targetMeta.tournament_id, targetMeta.tournament_short || targetMeta.tournament_name);
      $('tableTournament').value = targetMeta?.tournament_id || '';
      populateEditions();
      selectEdition(urlEdition);
      populateRounds();
      populateRoundDims();
    }
  }
  function show(options = {}) {
    const wasActive = active;
    const wasGlobal = tableScopeMode === 'global';
    if (wasActive && options.globalQuery) rememberPosition();
    active = true;
    const current = window.GoViewerNavigate?.currentEdition?.();
    if (document.activeElement?.closest('.board-strip, #viewport, #editionBanner')) $('btnViewTable').focus();
    $('matchesTableBody').replaceChildren();
    document.getElementById('viewport').hidden = true;
    $('tableView').hidden = false;
    document.body.dataset.contentView = 'table';
    for (const button of document.querySelectorAll('[data-content]')) {
      const selected = button.dataset.content === 'table';
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    restoringFilters = Boolean(options.fromRoute || options.globalQuery);
    const filters = options.route?.table;
    const tournament = allData[current]?.tournament?.id;
    const globalFilters = filters && (filters.filter_ed
      ? filters.filter_ed !== current
      : Object.entries(filters).some(([key, value]) => value && (key !== 'tournament' || value !== tournament)));
    const wantGlobal = Boolean(options.globalQuery || !current ||
      options.route?.tableScope === 'global' || globalFilters);
    applyTableScopeMode(wantGlobal ? 'global' : 'edition');
    ensureCatalogOptions();
    if (filters) {
      ensureTournamentOption(filters.tournament);
      $('tableTournament').value = filters.tournament;
      populateEditions();
      selectEdition(filters.filter_ed);
      if (!allData[filters.filter_ed] && filters.filter_ed && lazyMode) {
        const select = $('tableEdition');
        dataClient.ensureEdition(select.value).then(data => {
          if (!active || select.value !== filters.filter_ed || location.search !== options.search) return;
          if (data) {
            allData[filters.filter_ed] = data;
            window.GoStatsBoot?.mergeIndex?.([editionMetaFromData(filters.filter_ed, data)]);
            populateEditions();
          }
          populateRounds(); populateRoundDims();
          $('tableRound').value = filters.round;
          selectTeam(filters.team);
          $('tableRoundDim').value = filters.round_dim;
          restoringFilters = true;
          render();
          restoringFilters = false;
        }).catch(() => {});
      }
      if (!wantGlobal) syncToCurrentEdition(options.editionId);
      populateRounds(); populateRoundDims();
      for (const [key, id] of Object.entries(tableFields)) {
        if (key === 'tournament' || key === 'filter_ed' || !$(id)) continue;
        const value = filters[key] || (key === 'sort' ? 'date_desc' : '');
        if (key === 'team') {
          selectTeam(value);
          continue;
        }
        if (key === 'round_dim' && /^(?:phase|round):[A-Z0-9]+$/.test(value)
            && ![...$(id).options].some(option => option.value === value)) {
          $(id).add(new Option(value.split(':')[1], value));
        }
        $(id).value = value;
      }
      if (!$('tableSort').value) $('tableSort').value = 'date_desc';
      $('tableSgfOnly').checked = filters.sgf === '1';
      $('tableDateUnknown').checked = filters.unknown !== '0';
      editionSynced = true;
    } else {
      if (wantGlobal || wasGlobal || options.fromRoute || !editionSynced) resetFilters(wantGlobal);
      if (!wantGlobal) syncToCurrentEdition(options.editionId);
      if (typeof options.query === 'string') $('tablePlayer').value = options.query;
      editionSynced = true;
    }
    const position = options.fromRoute ? history.state : options.position;
    restoreScroll = position?.tableScroll;
    restoreMatch = position?.tableMatch || '';
    lastLocation = null;
    page = Math.min(9999, Math.max(0, (parseInt(filters?.page, 10) || 1) - 1));
    render();
    restoringFilters = false;
    populateRoundStrip();
    window.dispatchEvent(new CustomEvent('go:content-view-changed', {
      detail: {view: 'table', push: Boolean(options.globalQuery), fromRoute: Boolean(options && options.fromRoute), silentRoute: Boolean(options && options.silentRoute)},
    }));
  }
  function hide(options = {}) {
    if (!options.fromRoute && !options.silentRoute) rememberPosition(options.locate?.locateMatch);
    if (options.locate) {
      lastLocation = {
        edition: options.locate.locateEdition, tableMatch: options.locate.locateMatch,
        tableScroll: history.state?.tableScroll, route: {table: routeFilters(), tableScope: queryScope()},
      };
    }
    if ($('tableView').contains(document.activeElement)) $('btnViewChart').focus();
    active = false;
    ++serverToken;
    delete document.body.dataset.tableQuery;
    if (options.reset) {
      editionSynced = false;
      lastLocation = null;
      restoreScroll = null;
      resetFilters(true);
      $('matchesTableBody').replaceChildren();
    }
    const filterToggle = $('tableFilterToggle');
    filterToggle.setAttribute('aria-expanded', 'false');
    filterToggle.textContent = '筛选';
    $('tableView').querySelector('.table-filters').classList.remove('filters-open');
    document.getElementById('viewport').hidden = false;
    $('tableView').hidden = true;
    $('tableView').removeAttribute('aria-busy');
    document.body.dataset.contentView = 'chart';
    for (const button of document.querySelectorAll('[data-content]')) {
      const selected = button.dataset.content === 'chart';
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new CustomEvent('go:content-view-changed', {
      detail: {view: 'chart', fromRoute: Boolean(options && options.fromRoute), silentRoute: Boolean(options && options.silentRoute)},
    }));
  }
  function focusMatch(matchId, editionId, options) {
    const opts = options || {};
    if (editionId && !allData[editionId] && lazyMode && dataClient) {
      dataClient.ensureEdition(editionId).then(() => focusMatch(matchId, editionId, opts)).catch(() => {
        if (typeof opts.onSettled === 'function') opts.onSettled();
      });
      return false;
    }
    if (!editionId && lazyMode && dataClient && !rows.some(row => row.match.id === matchId)) {
      dataClient.search({q: matchId, page: 1, page_size: 5}).then(payload => {
        const hit = (payload.items || []).find(item => item.id === matchId);
        if (hit && hit.edition_id) focusMatch(matchId, hit.edition_id, opts);
        else if (typeof opts.onSettled === 'function') opts.onSettled();
      }).catch(() => {
        if (typeof opts.onSettled === 'function') opts.onSettled();
      });
      return false;
    }
    if (dirty || !rows.length || (editionId && lastSourceKey !== editionId)) rebuild(editionId);
    const target = rows.find(row => row.match.id === matchId);
    if (target) {
      editionId = target.editionId;
      if (window.GoViewerNavigate?.currentEdition() !== editionId) window.GoViewerNavigate?.loadEdition(editionId, {push: false});
      const prelim = M.isPrelimRound({id: target.roundId, round_name: target.roundName});
      const unknown = M.isUnclassifiedRound({id:target.roundId,round_name:target.roundName});
      $(prelim ? 'btnScopePrelim' : unknown ? 'btnScopeUnclassified' : 'btnScopeMain')?.click();
    }
    show({silentRoute: Boolean(opts.silentRoute)});
    if (editionId) {
      syncById();
      const targetMeta = byId.get(editionId) || editionMetaFromData(editionId, allData[editionId]);
      if (targetMeta?.tournament_id) ensureTournamentOption(targetMeta.tournament_id, targetMeta.tournament_short || targetMeta.tournament_name);
      $('tableTournament').value = targetMeta?.tournament_id || '';
      populateEditions();
      $('tableEdition').value = editionId;
      populateRounds();
    }
    $('tableRound').value = ''; $('tableTeam').value = ''; $('tablePlayer').value = ''; $('tableStatus').value = '';
    const result = render();
    if (!result || useServerQuery()) {
      if (typeof opts.onSettled === 'function') opts.onSettled();
      return false;
    }
    const index = result.list.findIndex(row => row.match.id === matchId);
    if (index >= 0) {
      page = Math.floor(index / PAGE_SIZE);
      const second = render();
      const row = second.slice[index - page * PAGE_SIZE];
      const tr = document.querySelector(`#matchesTableBody tr[data-table-match="${CSS.escape(matchId)}"]`);
      if (tr) {
        tr.classList.add('table-row-located');
        tr.scrollIntoView({block: 'center'});
        tr.querySelector('.table-locate')?.focus();
        setTimeout(() => tr.classList.remove('table-row-located'), 2400);
      }
    }
    if (typeof opts.onSettled === 'function') opts.onSettled();
    return index >= 0;
  }
  function openQuery(query) {
    show({globalQuery: true, query: query || ''});
  }
  function refresh() {
    syncById();
    populateTournaments();
    populateEditions();
    dirty = true;
    lastSourceKey = '';
    if (active) render();
  }
  function resetFilters(global) {
    if (global) {
      $('tableTournament').value = '';
      populateEditions();
      $('tableEdition').value = '';
      populateRounds();
      populateRoundDims();
    } else {
      syncToCurrentEdition();
    }
    for (const [key, id] of Object.entries(tableFields)) {
      if (key !== 'tournament' && key !== 'filter_ed' && $(id)) $(id).value = key === 'sort' ? 'date_desc' : '';
    }
    $('tableDateUnknown').checked = true;
    $('tableSgfOnly').checked = false;
    populateRoundStrip();
  }
  function bind() {
    if (!$('tableView')) return;
    populateTournaments(); populateEditions();
    let scrollTimer = 0;
    const table = $('tableView');
    const saveScroll = () => {
      if (!active) return;
      clearTimeout(scrollTimer);
      const address = location.href;
      scrollTimer = setTimeout(() => { if (location.href === address) rememberPosition(); }, 120);
    };
    table.querySelector('.table-scroll').addEventListener('scroll', saveScroll, {passive: true});
    table.closest('.app-container').addEventListener('scroll', saveScroll, {passive: true});
    $('tableTournament').onchange = () => {
      $('tableEdition').value = '';
      populateEditions();
      page = 0;
      render();
    };
    $('tableEdition').onchange = () => {
      const ed = $('tableEdition').value;
      if (ed && !allData[ed] && lazyMode && dataClient) {
        dataClient.ensureEdition(ed).then(() => {
          if (active && $('tableEdition').value === ed) {
            populateRounds(); populateRoundDims(); render();
          }
        }).catch(() => {});
      }
      populateRounds(); page = 0; render();
    };
    $('tableRound').onchange = () => { page = 0; populateRoundStrip(); render(); };
    $('tableTeam').onchange = () => { page = 0; render(); };
    if ($('tableRoundDim')) $('tableRoundDim').onchange = () => { page = 0; render(); };
    $('tableStatus').onchange = () => { page = 0; render(); };
    $('tableSort').onchange = () => { page = 0; render(); };
    let timer = 0;
    $('tablePlayer').oninput = () => { clearTimeout(timer); timer = setTimeout(() => { page = 0; render(); }, 180); };
    $('tableReset').onclick = () => {
      resetFilters($('tableView').dataset.tableScope === 'global');
      page = 0;
      render();
    };
    let dateTimer = 0;
    const dateChanged = () => { clearTimeout(dateTimer); dateTimer = setTimeout(() => { page = 0; render(); }, 180); };
    if ($('tableDateFrom')) $('tableDateFrom').oninput = dateChanged;
    if ($('tableDateTo')) $('tableDateTo').oninput = dateChanged;
    if ($('tableDateUnknown')) $('tableDateUnknown').onchange = () => { page = 0; render(); };
    if ($('tableSgfOnly')) $('tableSgfOnly').onchange = () => { page = 0; render(); };
    if ($('btnBatchEdit')) $('btnBatchEdit').onclick = () => {
      window.GoViewerBatchEditor?.open(getCurrentFilterScope());
    };
    $('tableSearchRetry').onclick = render;
    $('btnViewTable').onclick = () => {
      if (active) return;
      const back = lastLocation?.edition === window.GoViewerNavigate?.currentEdition?.() ? lastLocation : null;
      show(back ? {route: back.route, position: back} : {});
    };
    $('btnViewChart').onclick = () => hide();
    $('tableRounds').addEventListener('scroll', updateRoundFade, {passive: true});
    new ResizeObserver(updateRoundFade).observe($('tableRounds'));
    $('tableRounds').onclick = event => {
      const chip = event.target.closest('[data-table-round]');
      if (!chip) return;
      $('tableRound').value = chip.dataset.tableRound;
      page = 0; populateRoundStrip(); render();
    };
    window.GoViewerUI.mobile.addEventListener('change', updateFilterLabel);
    $('tableFilterToggle').onclick = () => {
      const filters = document.querySelector('.table-filters');
      const open = filters.classList.toggle('filters-open');
      $('tableFilterToggle').setAttribute('aria-expanded', String(open));
      updateFilterLabel();
    };
    $('matchesTableBody').onclick = event => {
      const locate = event.target.closest('[data-locate-match]');
      if (locate) {
        hide({locate: locate.dataset});
        window.GoViewerNavigate?.focusMatch(locate.dataset.locateMatch, locate.dataset.locateEdition);
        return;
      }
      const sgfBtn = event.target.closest('[data-sgf-match]');
      if (sgfBtn) {
        const matchId = sgfBtn.dataset.sgfMatch;
        const editionId = sgfBtn.dataset.sgfEdition;
        const openSgfForMatch = () => {
          const data = allData[editionId];
          const round = data && (data.rounds || []).find(r => (r.matches || []).some(item => item.id === matchId));
          const found = round && round.matches.find(item => item.id === matchId);
          const row = rows.find(r => r.match.id === matchId);
          const targetMatch = found || (row && row.match);
          if (targetMatch && window.GoViewerNavigate?.showMatchDetails) {
            if (editionId && window.GoViewerNavigate.currentEdition?.() !== editionId && allData[editionId]) {
              window.GoViewerNavigate.loadEdition?.(editionId, {fromRoute: true, keepTable: true});
            }
            window.GoViewerNavigate.showMatchDetails(M.singleGamePresentation(targetMatch), {singleGame: true, tab: 'sgf'});
          }
        };
        if (editionId && !allData[editionId] && lazyMode && dataClient) {
          dataClient.ensureEdition(editionId).then(loaded => {
            if (loaded) allData[editionId] = loaded;
            openSgfForMatch();
          }).catch(() => openSgfForMatch());
        } else {
          openSgfForMatch();
        }
        return;
      }
      const player = event.target.closest('[data-table-player]');
      if (player) { window.showPlayer(player.dataset.tablePlayer); return; }
      // 编辑模式下的整行点击和按键由 viewer-editor 的 data-object-table 委托统一处理。
    };
    let editing = isEditModeActive();
    const editModeObserver = new MutationObserver(() => {
      const wasEditing = editing;
      editing = isEditModeActive();
      if (!active || wasEditing === editing) return;
      const prevScope = $('tableView')?.dataset.tableScope;
      const prevSort = $('tableSort')?.value;
      if (!isEditModeActive() && tableScopeMode === 'edition' && queryScope() === 'global') {
        tableScopeMode = 'global';
      }
      const nextScope = applyTableScopeMode();
      if (nextScope === 'edition' && prevScope === 'global') {
        syncToCurrentEdition();
        page = 0;
        render();
      } else if (nextScope !== prevScope || $('tableSort')?.value !== prevSort) {
        page = 0;
        render();
      } else {
        for (const row of $('matchesTableBody').querySelectorAll('tr[data-table-match]')) {
          if (editing) row.tabIndex = 0;
          else row.removeAttribute('tabindex');
        }
      }
    });
    editModeObserver.observe(document.body, {attributes: true, attributeFilter: ['class']});
    window.addEventListener('go:edition-changed', event => {
      if (!active || window.__goViewerRefreshing || event.detail?.keepTable) return;
      applyTableScopeMode('edition');
      const editionId = event.detail?.id;
      syncById();
      const meta = byId.get(editionId) || editionMetaFromData(editionId, allData[editionId]);
      if (!meta) return;
      $('matchesTableBody').replaceChildren();
      if (meta.tournament_id) ensureTournamentOption(meta.tournament_id, meta.tournament_short || meta.tournament_name);
      $('tableTournament').value = meta.tournament_id || '';
      populateEditions();
      selectEdition(editionId);
      $('tableRound').value = '';
      $('tableRoundDim').value = '';
      populateRounds();
      populateRoundDims();
      page = 0; render();
    });
    window.addEventListener('go:numbering-ready', event => {
      if (!active || ($('tableEdition').value && $('tableEdition').value !== event.detail?.id)) return;
      populateRoundDims();
    });
    window.addEventListener('go:scope-changed', () => {
      if (!active) return;
      populateRounds();
      page = 0; render();
    });
  }
  function getCurrentFilterScope() {
    return {
      match_ids: useServerQuery() ? null : filtered().map(row => row.match.id),
      tournament_id: $('tableTournament')?.value || null,
      edition_id: $('tableEdition')?.value || null,
      round_id: $('tableRound')?.value || null,
      player_query: $('tablePlayer')?.value.trim() || '',
      status: $('tableStatus')?.value || null,
      date_from: $('tableDateFrom')?.value.trim() || null,
      date_to: $('tableDateTo')?.value.trim() || null,
      include_unknown_date: $('tableDateUnknown') ? $('tableDateUnknown').checked : true
    };
  }
  window.GoViewerTable = {show, hide, focusMatch, openQuery, refresh, routeFilters, rememberPosition, queryScope, isActive: () => active, getCurrentFilterScope};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
