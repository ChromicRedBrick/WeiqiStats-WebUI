/* Shared team-season presentation and Nongshim Cup gauntlet diagrams.
 * Statistics use recorded games and source standings only; missing team/board
 * assignments are never inferred. */
(function (root) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./viewer-model.js') : root.GoViewerModel;
  const isPublicMode = () => typeof window !== 'undefined' && window.GO_STATS_DATA_MODE === 'public';
  const pendingText = () => isPublicMode() ? '待定' : '赛果待补';
  const esc = M.escape, states = new Map(), PAGE_SIZE = 20;
  const STAGE_NAMES = ['第一阶段', '第二阶段', '第三阶段', '第四阶段'];
  const STAGE_GAP_DAYS = 10;

  function teamPlayerLabel(player, label) {
    return !player.id || player.event_only
      ? `<span class="team-player">${label}</span>`
      : `<button class="team-player" type="button" data-player-id="${esc(player.id)}">${label}</button>`;
  }

  const {isRelayCompetition} = M;
  const hasNongshimTies = data => {
    const ties = data?.team_competition?.ties;
    return isRelayCompetition(data) && Boolean(ties?.length)
      && ties.every(tie => (tie.boards?.length || 0) <= 1);
  };
  const isScheduledRound = r => !r.matches?.length && /^(?:未开赛|待赛)(?:[｜|]|$)/.test(r.schedule_note || '');
  const isDateArchive = r => /赛段未载|来源未记?载赛段|赛果记录/.test(r.round_name || '')
    || /^(?:循环赛｜)?(?:常规赛|季后赛)$/.test(r.round_name || '');
  const standingsLabels = {regular: '常规赛', final_championship: '总决赛争冠组', final_placement: '总决赛排位组'};

  function roundPhase(round) {
    const name = round.round_name || '';
    if (name.includes('总决赛争冠组')) return 'final_championship';
    if (name.includes('总决赛排位组')) return 'final_placement';
    return /季后赛|总决赛|半决赛|决赛|保级|争冠|名次赛/.test(name) ? 'playoff' : 'regular';
  }

  // Some older imports kept an explicitly documented replay's no-result
  // original in an additional archival slot. It is a separate game but not
  // an extra scoring board. Only recover the original board when the recorded
  // pair/date, decisive replay and explicit source note all agree.
  function archivalReplayBoard(tie, board, matches) {
    if (!(Number(board.board_number) > 0)) return null;
    const original=matches.get(board.id);
    if (!original || !original.date || !(M.isNoResult(original) ||
        M.isDraw(original) && /^(?:无胜负|無勝負)$/.test(original.result_detail || original.result_type || ''))) return null;
    if (!/原局.{0,24}(?:附|挂)|无胜负.{0,40}(?:重赛|加赛)|(?:三劫|四劫)循环/.test([tie.notes,original.notes].filter(Boolean).join('；'))) return null;
    const candidates=(tie.boards || []).filter(b=>{
      const m=matches.get(b.id);
      return b.id!==board.id && Number(b.board_number)>0 && Number(b.board_number)<Number(board.board_number) && m?.date===original.date
        && M.matchStatus(m)==='decided' && !M.isDraw(m)
        && [b.team_1_player_id,b.team_2_player_id].includes(m.winner?.id || m.winner_id)
        && b.team_1_player_id && b.team_2_player_id
        && b.team_1_player_id===board.team_1_player_id && b.team_2_player_id===board.team_2_player_id;
    });
    return candidates.length===1 ? candidates[0] : null;
  }

  // The Challenge League scores each team relay once. There is no individual
  // game for that board. Public exports omit the source notes.
  function challengeRelay(edition, round, tie) {
    if (!['kr_league2_13', 'kr_league2_14'].includes(edition?.id) || !tie.winner_team_id) return '';
    const boards = tie.boards || [];
    if (Number(tie.score_1) + Number(tie.score_2) !== boards.length + 1) return '';
    if (!boards.length && /跨组接力/.test(round?.round_name)) return '团体接力';
    if (edition.id === 'kr_league2_13' && /^kr_league2_13_t12[3457]$/.test(tie.id)) return '第3台为团体接力';
    if (edition.id === 'kr_league2_14' && /^kr_league2_14_t(?:6[789]|7[01])$/.test(tie.id)) return '第2台为团体接力';
    return '';
  }

  // Public data has the official team score and the individual boards only.
  // Pair games are not a pair of invented one-on-one records.
  function boardScoreLabel(edition, season) {
    if (edition?.id === 'kr_queen_team_2017') return '得分';
    if (season.counts.draw) return '局分';
    return season.ties.some(season.isPartialScore) ? '已录胜局' : '胜局';
  }

  function teamScoringLabel(edition, tie) {
    const seats = (tie.boards || []).map(b => b.board_number).sort().join(',');
    if (edition?.id === 'kr_team_survival_2013' && tie.boards?.length === 2)
      return '按两局胜差合计定胜负，中盘胜计50目';
    if (Number(tie.score_1) + Number(tie.score_2) !== 5) return '';
    if (edition?.id === 'kr_queen_team_2017' && seats === '1,2,3') return '第4台双人棋计2分';
    if (edition?.id === 'bw_e_510185da0e' && seats === '1,2,4,5') return '第3台双人棋计1分';
    return '';
  }

  // A completed qualification stage may be the only recorded team event,
  // e.g. if the final was cancelled. Only verified team fixtures qualify.
  function verifiedPrelimOnlyRounds(data, rounds = M.visibleRounds(data)) {
    const ids = new Set((data.team_competition?.ties || []).map(t => t.round_id));
    if (!ids.size || rounds.some(r => !M.isPrelimRound(r) && !M.isUnclassifiedRound(r) && (!M.isSideEventRound(r) || ids.has(r.id)) && !isScheduledRound(r) && (r.matches?.length || ids.has(r.id)))) return [];
    return rounds.filter(r => M.isPrelimRound(r) && ids.has(r.id) && !isScheduledRound(r));
  }
  // 早期中日对抗赛的和棋不算任何一方的胜局。按原表的轮序核对和棋数。
  const exchangeDraws = new Map([
    ['bw_e_7d098b119a', [1,0,0,1,0,0,0]],
    ['bw_e_48a71054f9', [0,0,0,1,0,0,1]],
    ['bw_e_a40bca48f1', [1,1,0,0,1,0,0]],
    ['bw_e_dc6be2ec5a', [0,0,3,1,1,0,0]],
    ['bw_e_27e850b098', [1,1,0,0,0,1,0]],
    ['bw_e_2eae6734f8', [0,3,0,2,0,0]]
  ]);
  // 只有当轮唯一场次与双方名册、逐局胜负均吻合时才归入该场。
  function exchangeTies(data, rounds, ties) {
    const teams = data.team_competition.teams || [];
    const roster = new Map(teams.map(t => [t.id, new Set((t.players || []).map(p => p.id))]));
    return ties.map(tie => {
      if (tie.boards?.length || ties.filter(t => t.round_id === tie.round_id).length !== 1) return tie;
      const round = rounds.find(r => r.id === tie.round_id);
      const games = round?.matches || [];
      const one = roster.get(tie.team_1_id), two = roster.get(tie.team_2_id);
      // 1985 年坂田荣男仅在奇数轮出场。1984、1985 两届各有一局首轮四劫无胜负。
      const visit1985 = data.edition.id === 'bw_e_502124c28e';
      const number = round?.round_order ?? tie.tie_number;
      const firstRoundVoid = number === 1 && (visit1985 || data.edition.id === 'bw_e_c2a14b2f8b');
      const expected = visit1985 ? [8,7,8,7,8,7,8][number - 1] : data.edition.id === 'bw_e_48a71054f9' && number === 1 ? 6 : 8;
      const expectedDraws = exchangeDraws.get(data.edition.id)?.[number - 1] ?? 0;
      if (!one || !two || games.length !== expected) return tie;
      const seen = new Set(), boards = [];
      let wins = 0, losses = 0, draws = 0;
      for (const game of games) {
        const pair = M.participants(game).map(p => p.id);
        const first = pair.find(id => one.has(id) && !two.has(id));
        const second = pair.find(id => two.has(id) && !one.has(id));
        const winner = game.winner?.id || game.winner_id;
        if (!first || !second || seen.has(first) || seen.has(second)) return tie;
        if (M.isDraw(game)) {
          if (winner) return tie;
          draws++;
        } else if (M.matchStatus(game) === 'no_result') {
          if (!firstRoundVoid || winner) return tie;
        } else if (winner === first) wins++;
        else if (winner === second) losses++;
        else return tie;
        seen.add(first);
        seen.add(second);
        boards.push({id: game.id, tie_id: tie.id, team_1_player_id: first, team_2_player_id: second,
          board_number: null, displayOrder: boards.length + 1});
      }
      if (draws !== expectedDraws || games.length - wins - losses - draws !== Number(firstRoundVoid)) return tie;
      return wins === tie.score_1 && losses === tie.score_2 ? {...tie, boards} : tie;
    });
  }
  function season(data) {
    const sourceTies = data.team_competition?.ties || [];
    const roundIdsWithTies = new Set(sourceTies.map(t => t.round_id));
    const sourceBoardIds = new Set(sourceTies.flatMap(t => (t.boards || []).map(b => b.id)));
    // A confirmed walkover can decide a team board without being a played
    // game. Keep the assigned scoring board visible, not in player records.
    const scoringForfeit = g => sourceBoardIds.has(g.id) && !M.listedMatch(g)
      && M.isForfeit(g) && Boolean(g.winner_id || g.winner?.id);
    const sourceRounds = (data.rounds || []).filter(r => !M.isHistoricalEmptyRound(r) || roundIdsWithTies.has(r.id))
      .flatMap(r => {
        if (data.tournament?.category === 'archive_only' || !r.matches?.length) return [r];
        const matches = r.matches.filter(g => M.listedMatch(g) || scoringForfeit(g));
        return matches.length || roundIdsWithTies.has(r.id) ? [{...r, matches}] : [];
      });
    const scheduleOnly = r => isScheduledRound(r) && !roundIdsWithTies.has(r.id);
    // Separate attached special matches from the actual team season. An explicit
    // team fixture (including a placement match) is still authoritative; an
    // unattached side event is available from the existing side-event scope.
    const seasonSideEvent = r => M.isSideEventRound(r) && !roundIdsWithTies.has(r.id);
    let rounds = sourceRounds.filter(r => !M.isPrelimRound(r) && !M.isUnclassifiedRound(r) && !seasonSideEvent(r) && !scheduleOnly(r));
    if (!rounds.length) rounds = verifiedPrelimOnlyRounds(data, sourceRounds);
    const schedule = sourceRounds.filter(r => !seasonSideEvent(r) && scheduleOnly(r));
    const roundIds = new Set(rounds.map(r => r.id));
    const fixtures = sourceTies.filter(t => roundIds.has(t.round_id));
    const ties = M.isUnnumberedExchange(data.edition) ? exchangeTies(data, rounds, fixtures) : fixtures;
    const assigned = new Set(ties.flatMap(t => (t.boards || []).map(b => b.id)));
    if (data.tournament?.id === 'kb') {
      // The confirmed team round can differ from the match's source round.
      // Group the display by the confirmed fixture while keeping both record IDs.
      const teamRoundIds = new Set(ties.map(t => t.round_id));
      const displayRound = new Map(ties.flatMap(t => (t.boards || []).map(b => [b.id, t.round_id])));
      const moved = new Map();
      for (const round of sourceRounds) {
        for (const game of round.matches || []) {
          const target = displayRound.get(game.id);
          if (!target || target === round.id) continue;
          if (!moved.has(target)) moved.set(target, []);
          moved.get(target).push(game);
        }
      }
      if (moved.size) {
        rounds = rounds.map(round => ({
          ...round,
          matches: [
            ...(round.matches || []).filter(game => !assigned.has(game.id) || displayRound.get(game.id) === round.id),
            ...(moved.get(round.id) || [])
          ]
        })).filter(round => teamRoundIds.has(round.id) || round.matches.length > 0);
        rounds.sort((a, b) => Number(teamRoundIds.has(b.id)) - Number(teamRoundIds.has(a.id)));
      }
    }
    if (data.tournament?.id === 'cwql') rounds.sort((a,b) => Number(isDateArchive(a)) - Number(isDateArchive(b)));
    const displayedGames = rounds.flatMap(r => r.matches || []);
    const games = displayedGames.filter(g => !scoringForfeit(g));
    const matches = new Map(displayedGames.map(g => [g.id, g]));
    const gamesByPlayer = M.eventMatchIndex(games);
    const teams = data.team_competition?.teams || [];
    const useVerifiedBoards = data.tournament?.id === 'cwql' && assigned.size > 0;
    const counts = {decided: 0, draw: 0, no_result: 0, scheduled: 0, pending: 0, sgf: 0};
    const players = new Map();
    for (const game of games) {
      const status = M.matchStatus(game), winner = game.winner?.id || game.winner_id;
      counts[M.isDraw(game) ? 'draw' : status]++;
      if (game.has_sgf || game.sgf?.present) counts.sgf++;
      if (status === 'scheduled') continue;
      const pair = M.participants(game), validWinner = pair.some(p => p.id && p.id === winner);
      if (pair.some(M.isGroupedPlayerLabel) || (useVerifiedBoards && !assigned.has(game.id))) continue;
      for (const p of pair.filter((p, i) => p.id && pair.findIndex(q => q.id === p.id) === i)) {
        if (!players.has(p.id)) players.set(p.id, {player: p, games: 0, wins: 0, losses: 0, draws: 0, noResult: 0, pending: 0});
        const row = players.get(p.id); row.games++;
        if (game && M.isDraw(game)) row.draws++;
        else if (status === 'no_result') row.noResult++;
        else if (status === 'decided' && validWinner) { if (p.id === winner) row.wins++; else row.losses++; }
        else row.pending++;
      }
    }
    // 公开投影不带备注。1999 年中韩青少年赛两轮各只查到三局。
    const isPartialScore = tie => (!tie.winner_team_id && ({bw_e_f3b5652ebc: 3, bw_e_d71d9ad461: 8, bw_e_fc4d96b92d: 10})[data.edition?.id] === tie.boards?.length && tie.boards?.length > 0)
      || (data.edition?.id === 'kr_team_survival_2013' && !tie.winner_team_id && tie.boards?.length === 2 && tie.score_1 === 1 && tie.score_2 === 1)
      || /不代表全场比分|只记已知局分|不推断完整局分/.test(tie.notes || '');
    const isDraw = tie => !isPartialScore(tie) && Number.isFinite(tie.score_1) && tie.score_1 === tie.score_2 && !tie.winner_team_id
      && ((tie.score_1 > 0 && /(?:赛史|原表|官方)明确整场比分/.test(tie.notes || ''))
        || (tie.boards?.length > 0 && tie.boards.every(b => matches.has(b.id) && M.hasResult(matches.get(b.id)))));
    // Team rosters and per-member records come from recorded boards only. A
    // player who never appears remains a member with zero games if the roster
    // was imported explicitly.
    const playerById = new Map();
    const remember = p => { if (p?.id && !playerById.has(p.id)) playerById.set(p.id, p); };
    for (const p of data.roster || []) remember(p);
    for (const team of teams) for (const p of team.players || []) remember(p);
    for (const game of games) {
      M.participants(game).forEach(remember);
      remember(game.winner);
    }
    const teamRecords = new Map();
    for (const team of teams) {
      const rows = new Map();
      for (const p of team.players || []) {
        if (p?.id) rows.set(p.id, {player: p, games: 0, wins: 0, losses: 0, draws: 0, noResult: 0, pending: 0});
      }
      teamRecords.set(team.id, {ties: 0, wins: 0, draws: 0, losses: 0, unresolved: 0,
        boardWins: 0, boardLosses: 0, captainWins: 0, players: rows});
    }
    const isScheduled = tie => !tie.winner_team_id && !isDraw(tie)
      && (tie.boards || []).every(b => M.matchStatus(matches.get(b.id) || {}) === 'scheduled');
    for (const tie of ties) {
      if (isScheduled(tie)) continue;
      const first = teamRecords.get(tie.team_1_id), second = teamRecords.get(tie.team_2_id);
      if (first) {
        first.ties++;
        first.boardWins += Number(tie.score_1) || 0;
        first.boardLosses += Number(tie.score_2) || 0;
      }
      if (second) {
        second.ties++;
        second.boardWins += Number(tie.score_2) || 0;
        second.boardLosses += Number(tie.score_1) || 0;
      }
      const winnerTeamId = tie.winner_team_id;
      if (winnerTeamId) {
        const winner = winnerTeamId === tie.team_1_id ? first : winnerTeamId === tie.team_2_id ? second : null;
        const loser = winnerTeamId === tie.team_1_id ? second : winnerTeamId === tie.team_2_id ? first : null;
        if (winner) winner.wins++; else { if (first) first.unresolved++; if (second) second.unresolved++; }
        if (loser) loser.losses++;
      } else if (isDraw(tie)) {
        if (first) first.draws++;
        if (second) second.draws++;
      } else {
        if (first) first.unresolved++;
        if (second) second.unresolved++;
      }
      for (const board of tie.boards || []) {
        const game = matches.get(board.id);
        const status = game ? M.matchStatus(game) : 'pending';
        const winner = game ? (game.winner?.id || game.winner_id || '') : '';
        if (board.is_captain === true && winner) {
          if (winner === board.team_1_player_id && first) first.captainWins++;
          else if (winner === board.team_2_player_id && second) second.captainWins++;
        }
        if (status === 'scheduled' || (game && scoringForfeit(game))) continue;
        const sides = [
          [tie.team_1_id, board.team_1_player_id, board.team_2_player_id],
          [tie.team_2_id, board.team_2_player_id, board.team_1_player_id]
        ];
        for (const [teamId, playerId, opponentId] of sides) {
          if (!playerId) continue;
          const record = teamRecords.get(teamId);
          if (!record) continue;
          let row = record.players.get(playerId);
          if (!row) {
            const player = playerById.get(playerId);
            if (!player) continue;
            row = {player, games: 0, wins: 0, losses: 0, draws: 0, noResult: 0, pending: 0};
            record.players.set(playerId, row);
          }
          row.games++;
          if (game && M.isDraw(game)) row.draws++;
        else if (status === 'no_result') row.noResult++;
          else if (status === 'decided' && winner) {
            if (winner === playerId) row.wins++;
            else if (winner === opponentId) row.losses++;
            else row.pending++;
          } else row.pending++;
        }
      }
    }
    const memberOrder = p => {
      if (p?.member_order == null || p.member_order === '') return Infinity;
      const value = Number(p.member_order);
      return Number.isFinite(value) ? value : Infinity;
    };
    for (const record of teamRecords.values()) {
      record.playerRows = [...record.players.values()].sort((a, b) => {
        const orderA = memberOrder(a.player), orderB = memberOrder(b.player);
        if (orderA !== orderB) return orderA < orderB ? -1 : 1;
        return b.wins - a.wins || b.games - a.games
          || String(a.player.name_zh || '').localeCompare(String(b.player.name_zh || ''), 'zh-CN');
      });
    }
    return {rounds, schedule, games, matches, gamesByPlayer, teams, ties, assigned, counts, isDraw, isScheduled, isPartialScore, teamRecords,
      loose: games.filter(g => !assigned.has(g.id)),
      players: [...players.values()].sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.player.name_zh?.localeCompare(b.player.name_zh || '', 'zh-CN'))};
  }

  function stateFor(data, seasonData) {
    const id = data.edition.id + (data.project_key ? ':' + data.project_key : '');
    if (!states.has(id)) {
      states.set(id, {
        view: hasNongshimTies(data) ? 'bracket' : 'overview',
        layout: 'lanes',
        selectedGame: null,
        round: '', standingPhase: '', standingRound: null,
        expanded: new Set(seasonData?.ties.filter(t => t.boards?.length && seasonData.isScheduled(t)).map(t => t.id)),
        playerPage: 0, gamePage: 0, loose: false
      });
    }
    return states.get(id);
  }

  function diffDays(a, b) {
    const ka = M.dateKey(a), kb = M.dateKey(b);
    if (!ka || !kb) return 0;
    return Math.round((Date.parse(kb + 'T00:00:00Z') - Date.parse(ka + 'T00:00:00Z')) / 86400000);
  }

  function shortDate(value) {
    const key = M.dateKey(value);
    return key ? key.slice(5) : String(value || '').trim();
  }

  function stageDateRange(games) {
    const keys = games.map(g => M.dateKey(g.date)).filter(Boolean);
    if (!keys.length) return '';
    return keys[0] === keys[keys.length - 1] ? keys[0] : `${keys[0]} ～ ${keys[keys.length - 1]}`;
  }

  function shortStageRange(games) {
    const keys = games.map(g => M.dateKey(g.date)).filter(Boolean);
    if (!keys.length) return '';
    if (keys[0] === keys[keys.length - 1]) return shortDate(keys[0]);
    const sameYear = keys[0].slice(0, 4) === keys[keys.length - 1].slice(0, 4);
    return sameYear ? `${shortDate(keys[0])} – ${shortDate(keys[keys.length - 1])}` : `${keys[0]} – ${keys[keys.length - 1]}`;
  }

  function winnerColor(match, winnerId) {
    if (!match || !winnerId) return '';
    if (match.black_player_id === winnerId) return 'black';
    if (match.white_player_id === winnerId) return 'white';
    return '';
  }

  const relayStatus = g => g.teamResultOnly ? g.conciseResult
    : g.isDraw ? M.matchResult(g.match) : g.isNoResult ? '无胜负' : g.isScheduled ? '未开赛' : pendingText();

  // Only an isolated, numbered relay game may carry a point without a personal record.
  function relayTeamResult(tie, round, team1, team2) {
    if (!team1?.id || !team2?.id || team1.id === team2.id || !Array.isArray(tie.boards) || tie.boards.length
        || !round || round.matches?.length || isScheduledRound(round) || !Number.isInteger(tie.tie_number)
        || tie.tie_number <= 0 || !String(round.round_name || '').endsWith('｜第' + tie.tie_number + '局')
        || !/^\d{4}-\d{2}-\d{2}$/.test(round.date_range || '')) return null;
    const winner = tie.score_1 === 1 && tie.score_2 === 0 ? team1
      : tie.score_2 === 1 && tie.score_1 === 0 ? team2 : null;
    return winner && winner.id === tie.winner_team_id ? winner : null;
  }

  function formatNongshimResult(g) {
    if (!g) return {text: '—', html: '<span>—</span>'};
    if (!g.isDecided) {
      const text = relayStatus(g);
      return {text, html: `<span>${esc(text)}</span>`};
    }
    const detail = M.winText(g.match || {}) || M.formatAdjudicatedResult(g.conciseResult) || '胜';
    const colorLabel = g.color === 'black' ? '黑' : g.color === 'white' ? '白' : '';
    const core = /^(?:执)?[黑白]/.test(detail) ? detail.replace(/^执/, '') : colorLabel + detail;
    const moves = g.movesCount ? `${g.movesCount}手` : '';
    const text = [core, moves].filter(Boolean).join(' · ');
    const html = `${stoneHtml(g.color)}<span>${esc(core)}${moves ? `<span class="nongshim-detail-moves"> · ${esc(moves)}</span>` : ''}</span>`;
    return {text, html};
  }

  function assignTeamColors(teamEntries) {
    const primaryTokens = {CHN: '--team-chn', KOR: '--team-kor', JPN: '--team-jpn'};
    const regionCounts = new Map();
    let otherCount = 0;
    for (const entry of teamEntries) {
      const region = String(entry.team?.region || '').trim().toUpperCase();
      let token = '--team-fallback';
      let alt = false;
      if (primaryTokens[region] && (regionCounts.get(region) || 0) < 2) {
        const count = regionCounts.get(region) || 0;
        regionCounts.set(region, count + 1);
        alt = count > 0;
        token = alt ? `${primaryTokens[region]}-alt` : primaryTokens[region];
      } else if (region) {
        alt = otherCount > 0;
        token = otherCount === 0 ? '--team-other' : otherCount === 1 ? '--team-other-alt' : '--team-other-2';
        otherCount++;
      }
      entry.colorToken = token;
      entry.colorAlt = alt;
      entry.colorCss = `var(${token})`;
    }
  }

  function gameTooltip(g) {
    const datePart = g.date ? ` ${M.dateLabel(g.date)}` : '';
    if (!g.isDecided) {
      const p1 = g.player1?.name_zh || M.regionDisplayText(g.team1?.name_zh) || '—';
      const p2 = g.player2?.name_zh || M.regionDisplayText(g.team2?.name_zh) || '—';
      const stateText = relayStatus(g);
      return `第${g.tieNumber}局${datePart}：${p1} 对 ${p2} · ${stateText}${g.hasSgf ? ' · 有棋谱' : ''}`;
    }
    const colorPart = g.color ? `（执${g.color === 'black' ? '黑' : '白'}）` : ' ';
    const movesPart = g.movesCount ? ` · ${g.movesCount}手` : '';
    const sgfPart = g.hasSgf ? ' · 有棋谱' : '';
    return `第${g.tieNumber}局${datePart}：${g.winnerPlayer?.name_zh || '—'}${colorPart}${g.conciseResult} ${g.loserPlayer?.name_zh || '—'}${movesPart}${sgfPart}`;
  }

  /** Build a DOM-free gauntlet model for Nongshim Cup editions from recorded ties. */
  function nongshimModel(data) {
    const nonPrelim = (data.rounds || []).filter(r => !M.isPrelimRound(r));
    const mainRoundIds = new Set(nonPrelim.map(r => r.id));
    const matchesById = new Map(nonPrelim.flatMap(r => r.matches || []).map(m => [m.id, m]));
    for (const r of data.rounds || []) {
      for (const m of r.matches || []) if (!matchesById.has(m.id)) matchesById.set(m.id, m);
    }
    const teams = (data.team_competition?.teams || []).slice();
    const teamsById = new Map(teams.map(t => [t.id, t]));
    const playersById = new Map();
    const rememberPlayer = p => { if (p && p.id && !playersById.has(p.id)) playersById.set(p.id, p); };
    for (const p of data.roster || []) rememberPlayer(p);
    for (const t of teams) for (const p of t.players || []) rememberPlayer(p);
    for (const m of matchesById.values()) {
      rememberPlayer(m.black_player); rememberPlayer(m.white_player); rememberPlayer(m.winner);
    }

    const ties = (data.team_competition?.ties || []).slice()
      .sort((a, b) => Number(a.tie_number || 0) - Number(b.tie_number || 0));
    const games = [];
    const streaks = [];
    const colorWins = {black: 0, white: 0};
    let streakId = 0;
    let lastUnassigned = 0;

    for (const tie of ties) {
      const board = tie.boards?.[0];
      const tieNumber = Number(tie.tie_number || games.length + 1);
      if (!board) {
        const team1 = teamsById.get(tie.team_1_id) || null;
        const team2 = teamsById.get(tie.team_2_id) || null;
        const round = nonPrelim.find(r => r.id === tie.round_id);
        const winnerTeam = relayTeamResult(tie, round, team1, team2);
        if (tie.winner_team_id && !winnerTeam) continue;
        const teamResultOnly = Boolean(winnerTeam);
        if (teamResultOnly) lastUnassigned = tieNumber;
        const entry = {
          tieNumber, tie, match: null, team1, team2, player1: null, player2: null,
          winnerTeam, loserTeam: winnerTeam ? (winnerTeam === team1 ? team2 : team1) : null,
          winnerPlayer: null, loserPlayer: null, teamResultOnly,
          date: teamResultOnly ? round.date_range : '', color: '', movesCount: null, hasSgf: false,
          conciseResult: teamResultOnly ? M.regionDisplayText(winnerTeam.name_zh) + '胜' : '未开赛',
          isNoResult: false, isPending: false, isScheduled: !teamResultOnly, isDecided: false,
          streak: 0, streakId: 0, streakStart: false, streakLength: 0, endsStreak: 0,
          isFinalDecider: false, isChampionStreak: false
        };
        entry.tooltip = gameTooltip(entry);
        games.push(entry);
        continue;
      }
      const match = matchesById.get(board.id) || {id: board.id};
      const status = M.matchStatus(match);
      const isNoResult = status === 'no_result';
      const isScheduled = status === 'scheduled';
      const isPending = status === 'pending';
      const isDraw = M.isDraw(match);
      const isDecided = status === 'decided' && !isDraw;
      const pair = M.participants(match);
      const hasSgf = Boolean(match.has_sgf || match.sgf?.present);

      if (!isDecided) {
        const team1 = teamsById.get(tie.team_1_id) || null;
        const team2 = teamsById.get(tie.team_2_id) || null;
        const p1Id = board.team_1_player_id;
        const p2Id = board.team_2_player_id;
        const player1 = p1Id ? (playersById.get(p1Id) || pair.find(p => p.id === p1Id) || {id: p1Id, name_zh: '—'}) : null;
        const player2 = p2Id ? (playersById.get(p2Id) || pair.find(p => p.id === p2Id) || {id: p2Id, name_zh: '—'}) : null;
        const voidGame = {
          tieNumber, tie, match, team1, team2, player1, player2,
          winnerTeam: null, loserTeam: null, winnerPlayer: null, loserPlayer: null,
          date: match.date || '', color: '', conciseResult: M.matchResult(match),
          movesCount: match.moves_count || null, hasSgf,
          isDraw, isNoResult, isPending, isScheduled, isDecided: false,
          streak: 0, streakId: 0, streakStart: false, streakLength: 0, endsStreak: 0,
          isFinalDecider: false, isChampionStreak: false
        };
        voidGame.tooltip = gameTooltip(voidGame);
        games.push(voidGame);
        continue;
      }

      const team2Won = (tie.winner_team_id && tie.winner_team_id === tie.team_2_id)
        || (match.winner_id && match.winner_id === board.team_2_player_id && board.team_1_player_id !== match.winner_id);
      const winTeamId = team2Won ? tie.team_2_id : (tie.winner_team_id || tie.team_1_id);
      const loseTeamId = winTeamId === tie.team_1_id ? tie.team_2_id : tie.team_1_id;
      const winnerTeam = teamsById.get(winTeamId) || null;
      const loserTeam = teamsById.get(loseTeamId) || null;
      const winPlayerId = (team2Won ? board.team_2_player_id : board.team_1_player_id) || match.winner_id || match.winner?.id;
      const losePlayerId = (team2Won ? board.team_1_player_id : board.team_2_player_id) || pair.find(p => p.id && p.id !== winPlayerId)?.id;
      const winnerPlayer = playersById.get(winPlayerId) || pair.find(p => p.id === winPlayerId) || {id: winPlayerId, name_zh: '—'};
      const loserPlayer = playersById.get(losePlayerId) || pair.find(p => p.id === losePlayerId) || {id: losePlayerId, name_zh: '—'};
      const color = winnerColor(match, winPlayerId);
      if (color === 'black') colorWins.black++;
      else if (color === 'white') colorWins.white++;

      const game = {
        tieNumber, tie, match,
        team1: teamsById.get(tie.team_1_id) || winnerTeam,
        team2: teamsById.get(tie.team_2_id) || loserTeam,
        player1: winnerPlayer, player2: loserPlayer,
        winnerTeam, loserTeam, winnerPlayer, loserPlayer,
        date: match.date || '', color,
        conciseResult: M.winnerLabel(match) || M.matchResult(match),
        movesCount: match.moves_count || null, hasSgf,
        isNoResult: false, isPending: false, isScheduled: false, isDecided: true,
        streak: 1, streakId: 0, streakStart: true, streakLength: 1, endsStreak: 0,
        isFinalDecider: false, isChampionStreak: false
      };

      const prevStreak = !lastUnassigned || streaks.at(-1)?.to > lastUnassigned ? streaks.at(-1) : null;
      if (prevStreak && winPlayerId && prevStreak.player?.id === winPlayerId) {
        prevStreak.to = tieNumber;
        prevStreak.games.push(game);
        prevStreak.length = prevStreak.games.length;
        game.streak = prevStreak.length;
        game.streakId = prevStreak.id;
        game.streakStart = false;
      } else {
        if (prevStreak && prevStreak.player?.id && prevStreak.player.id === losePlayerId) {
          prevStreak.endedByGame = tieNumber;
          if (prevStreak.length >= 2) game.endsStreak = prevStreak.length;
        }
        streakId++;
        game.streakId = streakId;
        streaks.push({
          id: streakId, player: winnerPlayer, team: winnerTeam,
          from: tieNumber, to: tieNumber, games: [game], length: 1,
          endedByGame: null, isLive: false, isChampionStreak: false
        });
      }
      game.tooltip = gameTooltip(game);
      games.push(game);
    }

    // Backfill each streak group's total length for legacy vertical rowspan merging.
    for (const s of streaks) {
      for (const g of s.games) g.streakLength = s.length;
    }

    const championTeam = teams.find(t => t.finish_rank === 1) || null;
    const completed = Boolean(championTeam);
    const lastDecided = [...games].reverse().find(g => g.isDecided && (!lastUnassigned || g.tieNumber > lastUnassigned)) || null;
    if (completed && championTeam && lastDecided && lastDecided.winnerTeam?.id === championTeam.id) {
      lastDecided.isFinalDecider = true;
      const champStreak = streaks.find(s => s.id === lastDecided.streakId);
      if (champStreak) {
        champStreak.isChampionStreak = true;
        for (const g of champStreak.games) g.isChampionStreak = true;
      }
    }

    const activeChampion = !completed && lastDecided && streaks.length ? streaks[streaks.length - 1] : null;
    if (activeChampion) activeChampion.isLive = true;
    let longestStreak = null;
    let longestStreaks = [];
    for (const s of streaks) {
      if (!longestStreak || s.length > longestStreak.length) {
        longestStreak = s;
        longestStreaks = [s];
      } else if (s.length === longestStreak.length) {
        longestStreaks.push(s);
      }
    }

    // Group games into stages by inter-stage date breaks (>= 10 days); missing dates keep one stage.
    const stages = [];
    for (const g of games) {
      const prev = stages.length ? stages[stages.length - 1].games.at(-1) : null;
      const gap = prev && prev.date && g.date ? diffDays(prev.date, g.date) : 0;
      if (!stages.length || gap >= STAGE_GAP_DAYS) {
        const index = stages.length + 1;
        stages.push({index, title: STAGE_NAMES[index - 1] || `第${index}阶段`, games: [], gapCol: null});
      }
      stages[stages.length - 1].games.push(g);
    }

    // Assign CSS grid columns and preserve Wikipedia-style stepladder rows for retained 'ladder' view.
    let gridCol = 2;
    let carryWinner = null;
    for (let sIdx = 0; sIdx < stages.length; sIdx++) {
      const stage = stages[sIdx];
      if (sIdx > 0) stage.gapCol = gridCol++;
      stage.dateRange = stageDateRange(stage.games);
      stage.shortRange = shortStageRange(stage.games);
      const players = [], seen = new Set();
      const addPlayer = (player, team, carried = false) => {
        const id = player?.id || player?.name_zh;
        if (!id || seen.has(id)) return;
        seen.add(id);
        players.push({player, team, carried});
      };
      if (carryWinner) addPlayer(carryWinner.player, carryWinner.team, true);
      for (const g of stage.games) {
        g.gridCol = gridCol++;
        if (g.isDecided) {
          addPlayer(g.winnerPlayer, g.winnerTeam, false);
          addPlayer(g.loserPlayer, g.loserTeam, false);
        } else {
          if (g.player1) addPlayer(g.player1, g.team1, false);
          if (g.player2) addPlayer(g.player2, g.team2, false);
        }
      }
      const rowIndex = new Map(players.map((entry, idx) => [entry.player?.id || entry.player?.name_zh, idx]));
      const columns = stage.games.map((g, colIdx) => {
        const wRow = g.isDecided ? (rowIndex.get(g.winnerPlayer?.id || g.winnerPlayer?.name_zh) ?? 0) : 0;
        const lRow = g.isDecided ? (rowIndex.get(g.loserPlayer?.id || g.loserPlayer?.name_zh) ?? 0) : 0;
        const spanRows = Math.max(colIdx + 2, wRow + 1, lRow + 1);
        return {game: g, colIdx, spanRows};
      });
      stage.players = players;
      stage.columns = columns;
      const last = [...stage.games].reverse().find(g => g.isDecided || g.teamResultOnly);
      if (last) carryWinner = last.isDecided ? {player: last.winnerPlayer, team: last.winnerTeam} : null;
    }
    const tailCol = activeChampion ? gridCol++ : null;

    // Team records & ordered player stats.
    const teamStats = new Map(teams.map(t => {
      // 原名单保留被替换者。未出场者不占接力席位，已有实战仍由下方逐局统计。
      const rawPlayers = (t.players || []).filter(p => p.role !== '被替换');
      const hasMemberOrder = rawPlayers.length > 0 && rawPlayers.every(p => p.member_order != null && Number.isFinite(Number(p.member_order)));
      const rosterSource = t.roster_source === 'members' ? 'members'
        : t.roster_source === 'games' ? 'games'
        : (rawPlayers.some(p => p.member_order != null) ? 'members' : 'games');
      if (hasMemberOrder) rawPlayers.sort((a, b) => Number(a.member_order) - Number(b.member_order));
      return [t.id, {
        team: t, wins: 0, losses: 0, order: [], byPlayer: new Map(),
        rosterSource, hasMemberOrder, rawPlayers, appearanceCount: 0,
        rosterPlayers: new Map(rawPlayers.map(p => [p.id || p.name_zh, p]))
      }];
    }));
    const ensurePlayerStat = (teamId, player) => {
      const entry = teamStats.get(teamId);
      if (!entry || !player) return null;
      const pid = player.id || player.name_zh;
      if (!pid) return null;
      if (!entry.byPlayer.has(pid)) {
        const stat = {player: entry.rosterPlayers.get(pid) || player, wins: 0, losses: 0, played: false, active: false,
          eliminatedAt: null, eliminatedBy: '', appearanceOrder: null};
        entry.byPlayer.set(pid, stat);
        entry.order.push(stat);
      }
      return entry.byPlayer.get(pid);
    };
    // An ordinal is only known through the contiguous, documented games from game 1.
    let nextAppearanceGame = 1;
    for (const g of games) {
      if (g.isDecided || g.teamResultOnly) {
        if (g.winnerTeam && teamStats.has(g.winnerTeam.id)) {
          teamStats.get(g.winnerTeam.id).wins++;
          const ws = ensurePlayerStat(g.winnerTeam.id, g.winnerPlayer);
          if (ws) { ws.played = true; ws.wins++; }
        }
        if (g.loserTeam && teamStats.has(g.loserTeam.id)) {
          teamStats.get(g.loserTeam.id).losses++;
          if (g.teamResultOnly) teamStats.get(g.loserTeam.id).unassignedLoss = true;
          const ls = ensurePlayerStat(g.loserTeam.id, g.loserPlayer);
          if (ls) {
            ls.played = true;
            ls.losses++;
            ls.eliminatedAt = g.tieNumber;
            ls.eliminatedBy = g.winnerPlayer?.name_zh || '—';
          }
        }
      } else if (!g.isScheduled) {
        if (g.team1 && g.player1 && teamStats.has(g.team1.id)) {
          const s1 = ensurePlayerStat(g.team1.id, g.player1);
          if (s1) s1.played = true;
        }
        if (g.team2 && g.player2 && teamStats.has(g.team2.id)) {
          const s2 = ensurePlayerStat(g.team2.id, g.player2);
          if (s2) s2.played = true;
        }
      }
      if (nextAppearanceGame === null) continue;
      const sides = g.isDecided
        ? [[g.winnerTeam, g.winnerPlayer], [g.loserTeam, g.loserPlayer]]
        : [[g.team1, g.player1], [g.team2, g.player2]];
      const hasPlayed = !g.isScheduled && (!g.isPending || g.hasSgf || g.movesCount > 0);
      if (Number(g.tie.tie_number) !== nextAppearanceGame || !hasPlayed || !mainRoundIds.has(g.match?.round_id)
          || !sides.every(([team, player]) => teamStats.has(team?.id) && player?.id
            && player.name_zh && player.name_zh !== '—' && !M.isGroupedPlayerLabel(player))) {
        nextAppearanceGame = null;
        continue;
      }
      nextAppearanceGame++;
      for (const [team, player] of sides) {
        const entry = teamStats.get(team.id);
        const stat = entry.byPlayer.get(player.id);
        if (stat.appearanceOrder === null) stat.appearanceOrder = ++entry.appearanceCount;
      }
    }
    const lastWinnerId = lastDecided?.winnerPlayer?.id;
    for (const entry of teamStats.values()) {
      for (const p of entry.rawPlayers) ensurePlayerStat(entry.team.id, p);
      delete entry.rawPlayers;
      delete entry.rosterPlayers;
      delete entry.appearanceCount;
      for (const stat of entry.order) {
        stat.active = stat.played && stat.losses === 0 && (stat.wins > 0 || stat.player?.id === lastWinnerId);
      }
      entry.eliminatedCount = entry.order.filter(s => s.losses > 0).length;
      entry.totalMembers = entry.order.length;
      entry.remaining = entry.rosterSource === 'members' && !entry.unassignedLoss ? Math.max(0, entry.totalMembers - entry.eliminatedCount) : null;
      entry.allEliminated = entry.rosterSource === 'members' && entry.totalMembers > 0 && entry.remaining === 0;
      entry.eliminatedAtGame = entry.allEliminated
        ? (Math.max(0, ...entry.order.map(s => s.eliminatedAt || 0)) || null)
        : null;
    }
    const regionOrder = {KOR: 1, CHN: 2, JPN: 3};
    const teamSummary = [...teamStats.values()].sort((a, b) =>
      (a.team.finish_rank ?? 99) - (b.team.finish_rank ?? 99)
      || b.wins - a.wins || a.losses - b.losses
      || (regionOrder[a.team.region] || 9) - (regionOrder[b.team.region] || 9));
    teamSummary.forEach((entry, idx) => {
      entry.lane = idx + 1;
      entry.lanes = idx + 1;
      entry.gridRow = idx + 3;
    });
    assignTeamColors(teamSummary);

    return {
      tournament_id: data.tournament?.id,
      teams: teamSummary, games, stages, streaks, championTeam, completed, hasUnassigned: Boolean(lastUnassigned),
      activeChampion, longestStreak, longestStreaks, colorWins, tailCol
    };
  }

  function revealMatch(data, id) {
    if (hasNongshimTies(data)) {
      const model = nongshimModel(data);
      const target = model.games.find(g => g.match?.id === id);
      if (target) {
        const state = stateFor(data);
        if (state.view === 'bracket' || state.view === 'round') {
          state.selectedGame = target.tieNumber;
          return true;
        }
      }
    }
    const s = season(data), round = s.rounds.find(r => r.matches.some(g => g.id === id));
    if (!round) return false;
    const state = stateFor(data, s), tie = s.ties.find(t => t.boards.some(b => b.id === id));
    state.view = 'round'; state.round = round.id;
    if (tie) state.expanded.add(tie.id); else state.loose = true;
    const loose = round.matches.filter(g => !s.assigned.has(g.id));
    state.gamePage = Math.floor(Math.max(0, loose.findIndex(g => g.id === id)) / PAGE_SIZE);
    return true;
  }

  function stoneHtml(color) {
    return color ? `<i class="stone-icon stone-${color}" aria-hidden="true"></i>` : '';
  }

  const teamBadge = (context, team) => root.GoViewerFlags?.teamHtml(context, team) || '';
  function relayFlag(context, flag, player, game, team) {
    const teamRegion = root.GoViewerFlags?.teamCode(context, team);
    return player?.id ? flag(player, game, {teamRegion}) : '';
  }

  function renderSummary({model, flag, layoutControls}) {
    const statusText = model.completed
      ? `${model.stages.length} 阶段`
      : model.stages.length ? `进行中 · ${model.stages.at(-1).title}` : '进行中';
    const metaBase = `${model.teams.length} 队 · ${model.games.length} 局`;
    const statusHtml = `<span class="nongshim-meta-status${model.completed ? '' : ' is-ongoing'}"> · ${esc(statusText)}</span>`;
    const kpis = [];
    if (!model.completed && model.activeChampion) {
      const live = model.activeChampion;
      const livePid = live.player?.id || '';
      kpis.push(`<span class="nongshim-kpi is-live" data-nongshim-player="${esc(livePid)}">擂主 ${relayFlag(model, flag, live.player, live.games.at(-1)?.match, live.team)}<strong>${esc(live.player?.name_zh || '—')}</strong>${live.length >= 2 ? ` · ${live.length}连胜` : ''}</span>`);
    }
    if (model.longestStreaks?.length || model.longestStreak) {
      const tops = model.longestStreaks?.length ? model.longestStreaks : [model.longestStreak];
      const maxLen = tops[0].length;
      const seenTop = new Set();
      const uniqueTops = tops.filter(s => {
        const key = s.player?.id || s.player?.name_zh;
        if (!key) return true;
        if (seenTop.has(key)) return false;
        seenTop.add(key);
        return true;
      });
      if (uniqueTops.length === 1) {
        const top = uniqueTops[0];
        kpis.push(`<span class="nongshim-kpi" data-nongshim-player="${esc(top.player?.id || '')}">${model.hasUnassigned ? '已知' : ''}最长连胜 ${relayFlag(model, flag, top.player, top.games[0]?.match, top.team)}<strong>${esc(top.player?.name_zh || '—')}</strong> ${maxLen}连胜</span>`);
      } else {
        const playersHtml = uniqueTops.map(s =>
          `<span class="nongshim-kpi-player" data-nongshim-player="${esc(s.player?.id || '')}">${relayFlag(model, flag, s.player, s.games[0]?.match, s.team)}<strong>${esc(s.player?.name_zh || '—')}</strong></span>`
        ).join('');
        kpis.push(`<span class="nongshim-kpi is-tied">${model.hasUnassigned ? '已知' : ''}最长连胜 ${playersHtml}<span class="nongshim-kpi-tie">（并列）</span>${maxLen}连胜</span>`);
      }
    }
    if (model.colorWins.black + model.colorWins.white > 0) {
      kpis.push(`<span class="nongshim-kpi">${model.hasUnassigned ? '已知执色 · ' : ''}${stoneHtml('black')}黑胜 ${model.colorWins.black}${stoneHtml('white')}白胜 ${model.colorWins.white}</span>`);
    }
    return `<header class="nongshim-summary">
      <div class="nongshim-header">
        <div>
          <h2 class="team-view-title">擂台赛对阵图</h2>
          <p class="nongshim-meta">${esc(metaBase)}${statusHtml}</p>
        </div>
        <div class="nongshim-controls team-controls" role="group" aria-label="擂台赛视图样式">${layoutControls}</div>
      </div>
      ${kpis.length ? `<div class="nongshim-kpis">${kpis.join('')}</div>` : ''}
    </header>`;
  }

  function renderRosters({model, flag, playerBtn, rankLabels}) {
    let anyConfirmedOrder = false;
    const cardsHtml = model.teams.map(t => {
      const rankTag = t.team.finish_rank ? rankLabels[t.team.finish_rank] || `第${t.team.finish_rank}名` : '';
      const pipsHtml = t.order.map(stat => {
        const isOut = stat.losses > 0;
        const isLive = !model.completed && model.activeChampion && stat.player?.id && stat.player.id === model.activeChampion.player?.id && !isOut;
        const orderConfirmed = stat.appearanceOrder !== null;
        if (orderConfirmed) anyConfirmedOrder = true;
        // 主将只认显式 role。未确定末位的队伍（如第4届日本）不得按 member_order 末位推断。
        const isAnchor = stat.player?.role === '主将';
        const tip = isOut
          ? `${stat.wins}胜${stat.losses}负 · 第${stat.eliminatedAt}局负于${stat.eliminatedBy}`
          : stat.wins > 0 ? `${stat.wins}胜` : '';
        const roleTag = isLive ? '<em class="nongshim-pip-tag is-live">擂主</em>'
          : isAnchor ? '<em class="nongshim-pip-tag is-anchor">主将</em>' : '';
        const idxBadge = orderConfirmed
          ? `<i class="nongshim-pip-idx" aria-label="第${stat.appearanceOrder}位出场">${stat.appearanceOrder}</i>` : '';
        return `<li class="nongshim-roster-pip${isOut ? ' is-eliminated' : isLive ? ' is-live' : ''}${orderConfirmed ? '' : ' is-unordered'}" data-nongshim-player="${esc(stat.player?.id || '')}"${tip ? ` title="${esc(tip)}"` : ''}>
          ${idxBadge}${playerBtn(stat.player, 'nongshim-roster-player')}${roleTag}
        </li>`;
      }).join('');
      const leftHtml = t.unassignedLoss ? '' : t.rosterSource === 'members'
        ? `<span class="nongshim-team-left"><span class="nongshim-left-label">剩</span><strong class="nongshim-left-num">${t.remaining}</strong><span class="nongshim-left-total">/ ${t.totalMembers}</span></span>`
        : `<span class="nongshim-team-left"><span class="nongshim-left-label">已淘汰 ${t.eliminatedCount} 人</span></span>`;
      const outBadge = t.allEliminated && t.eliminatedAtGame
        ? `<span class="nongshim-out-badge">第${t.eliminatedAtGame}局出局</span>` : '';
      return `<div class="nongshim-team-card is-lanes${t.team.finish_rank === 1 ? ' is-champion' : ''}${t.allEliminated ? ' is-team-out' : ''}" style="--tc:${t.colorCss}">
        <div class="nongshim-team-head">
          <span class="nongshim-team-name">${teamBadge(model, t.team)}<strong>${esc(M.regionDisplayText(t.team.name_zh))}</strong>${teamEditButton(t.team)}<span class="nongshim-team-record">${t.wins}胜${t.losses}负</span>${rankTag ? `<span class="nongshim-rank-badge${t.team.finish_rank === 1 ? ' is-champion' : ''}">${esc(rankTag)}</span>` : ''}${outBadge}</span>
          ${leftHtml}
        </div>
        <ol class="nongshim-roster-pips${t.order.length <= (model.teams.length === 2 ? 6 : 5) ? ' is-single-row' : ''}">${pipsHtml || '<li class="nongshim-roster-empty">—</li>'}</ol>
      </div>`;
    }).join('');
    const subText = anyConfirmedOrder ? '按首次出场编号' : '';
    return `<section class="nongshim-section" aria-labelledby="nongshimRostersTitle">
      <div class="nongshim-sec-head"><h3 id="nongshimRostersTitle">各队阵容</h3>${subText ? `<span class="nongshim-sec-sub">${subText}</span>` : ''}</div>
      <div class="nongshim-teams-strip nongshim-rosters" style="--nongshim-team-count:${Math.max(1, model.teams.length)}">${cardsHtml}</div>
    </section>`;
  }

  // Keep the original game numbers and streak totals. Only the grid coordinates
  // and visible date ranges are local to a printed row.
  function laneRows(model, count) {
    const {games} = model;
    if (count <= 1 || games.length < 2) return [model];
    const starts = new Set(model.stages.map(stage => stage.games[0]));
    const rows = [];
    let from = 0;
    for (let left = Math.min(count, games.length); left > 0; left--) {
      const ideal = from + (games.length - from) / left;
      let end = Math.ceil(ideal);
      if (left > 1) {
        // Prefer nearby stage breaks, then a change of winner, over splitting a streak.
        const score = i => Math.abs(i - ideal) + (starts.has(games[i]) ? -1.5 : 0)
          + (games[i].streakId && games[i].streakId === games[i - 1].streakId ? 2 : 0);
        for (let i = Math.max(from + 1, Math.floor(ideal) - 2); i <= Math.min(games.length - left + 1, Math.ceil(ideal) + 2); i++) {
          if (score(i) < score(end)) end = i;
        }
      }
      const offset = games[from].gridCol - 2;
      const local = new Map(games.slice(from, end).map(g => [g, {...g, gridCol: g.gridCol - offset}]));
      const visible = group => group.games.filter(g => local.has(g)).map(g => local.get(g));
      const stages = model.stages.flatMap(stage => {
        const part = visible(stage);
        if (!part.length) return [];
        const continued = !local.has(stage.games[0]);
        return [{...stage, games: part, title: stage.title + (continued ? '（续）' : ''),
          shortRange: shortStageRange(part), gapCol: part[0].gridCol === 2 ? null : stage.gapCol - offset}];
      });
      const streaks = model.streaks.flatMap(s => {
        const part = visible(s);
        if (!part.length) return [];
        const finished = local.has(s.games.at(-1));
        return [{...s, games: part, continues: !finished, isLive: finished && s.isLive,
          isChampionStreak: finished && s.isChampionStreak}];
      });
      rows.push({...model, games: [...local.values()], stages, streaks,
        tailCol: left === 1 && model.tailCol ? model.tailCol - offset : null});
      from = end;
    }
    return rows;
  }

  function renderLaneCard({model, flag, selectedGame}) {
    const teamById = new Map(model.teams.map(t => [t.team.id, t]));
    const colTokens = ['minmax(6.25rem, max-content)'];
    for (let sIdx = 0; sIdx < model.stages.length; sIdx++) {
      if (sIdx > 0) colTokens.push('1.25rem');
      for (let i = 0; i < model.stages[sIdx].games.length; i++) {
        colTokens.push('minmax(var(--nongshim-col-min, 6.75rem), 1fr)');
      }
    }
    if (model.tailCol) colTokens.push('5.25rem');

    const parts = [];
    model.teams.forEach((t, idx) => {
      parts.push(`<div class="nongshim-lane-bg${idx % 2 ? ' is-alt' : ''}" style="grid-row:${t.gridRow}" aria-hidden="true"></div>`);
      const champMark = t.team.finish_rank === 1 ? '<span class="nongshim-champ-badge">冠军</span>' : '';
      parts.push(`<div class="nongshim-lane-name${t.team.finish_rank === 1 ? ' is-champion' : ''}" style="grid-row:${t.gridRow};--tc:${t.colorCss}"><span class="nongshim-lane-accent" aria-hidden="true"></span>${teamBadge(model, t.team)}<span class="nongshim-lane-team">${esc(M.regionDisplayText(t.team.name_zh).replace(/队$/, ''))}</span>${champMark}</div>`);
    });

    model.stages.forEach((st, sIdx) => {
      if (st.gapCol) {
        parts.push(`<div class="nongshim-lane-gap" style="grid-column:${st.gapCol};grid-row:1/-1" aria-hidden="true"></div>`);
      }
      const firstCol = st.games[0]?.gridCol || 2;
      const lastCol = st.games.at(-1)?.gridCol || firstCol;
      const endCol = lastCol + 1 + (sIdx === model.stages.length - 1 && model.tailCol ? 1 : 0);
      parts.push(`<div class="nongshim-lane-stage" style="grid-row:1;grid-column:${firstCol}/${endCol}"><strong>${esc(st.title)}</strong>${st.shortRange ? `<span> · ${esc(st.shortRange)}</span>` : ''}</div>`);
    });

    const voidCols = new Set(model.games.filter(g => !g.isDecided).map(g => g.gridCol));
    const selClass = n => (selectedGame === n ? ' is-game-selected' : '');

    for (const g of model.games) {
      const c = g.gridCol;
      parts.push(`<button type="button" class="nongshim-lane-game${g.isScheduled ? ' is-scheduled' : ''}${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}" title="${esc(g.tooltip)}" aria-label="${esc(g.tooltip)}" style="grid-row:2;grid-column:${c}"><strong>第${g.tieNumber}局${g.hasSgf ? '<span class="nongshim-sgf-tag">谱</span>' : ''}</strong>${g.date ? `<small>${esc(shortDate(g.date))}</small>` : g.isScheduled ? '<small>未开赛</small>' : ''}</button>`);
      if (g.isScheduled) {
        const endRow = 3 + Math.max(1, model.teams.length);
        parts.push(`<div class="nongshim-lane-scheduled${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}" title="${esc(g.tooltip)}" style="grid-column:${c};grid-row:3/${endRow}"><span>第${g.tieNumber}局 · 未开赛</span></div>`);
        continue;
      }
      if (!g.isDecided) {
        const t1 = g.team1 ? teamById.get(g.team1.id) : null;
        const t2 = g.team2 ? teamById.get(g.team2.id) : null;
        const label = g.isPending ? (isPublicMode() ? '待定' : '待补') : esc(relayStatus(g));
        if (t1 && t2 && t1.gridRow !== t2.gridRow) {
          parts.push(`<div class="nongshim-lane-conn is-void${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}" style="grid-column:${c};grid-row:${Math.min(t1.gridRow, t2.gridRow)}/${Math.max(t1.gridRow, t2.gridRow) + 1}" aria-hidden="true"></div>`);
        }
        if (t1) {
          parts.push(`<div class="nongshim-lane-void${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}"${g.player1?.id ? ` data-nongshim-player="${esc(g.player1.id)}"` : ''} title="${esc(g.tooltip)}" style="grid-column:${c};grid-row:${t1.gridRow}">${g.teamResultOnly ? (g.winnerTeam === g.team1 ? '胜' : '负') : label}</div>`);
        }
        if (t2) {
          parts.push(`<div class="nongshim-lane-void${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}"${g.player2?.id ? ` data-nongshim-player="${esc(g.player2.id)}"` : ''} title="${esc(g.tooltip)}" style="grid-column:${c};grid-row:${t2.gridRow}">${g.teamResultOnly ? (g.winnerTeam === g.team2 ? '胜' : '负') : label}</div>`);
        }
        continue;
      }

      const wt = g.winnerTeam ? teamById.get(g.winnerTeam.id) : null;
      const lt = g.loserTeam ? teamById.get(g.loserTeam.id) : null;
      const wr = wt?.gridRow;
      const lr = lt?.gridRow;
      if (wr && lr && wr !== lr) {
        parts.push(`<div class="nongshim-lane-conn${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}" style="grid-column:${c};grid-row:${Math.min(wr, lr)}/${Math.max(wr, lr) + 1};--tc:${wt.colorCss}" aria-hidden="true"></div>`);
      }
      if (wr && g.color) {
        const edge = lr && lr < wr ? 'is-up' : 'is-down';
        parts.push(`<button type="button" class="nongshim-lane-node ${edge}${g.isFinalDecider ? ' is-decider' : ''}${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}" title="${esc(g.tooltip)}" aria-label="${esc(g.tooltip)}" style="grid-column:${c};grid-row:${wr};--tc:${wt.colorCss}">${stoneHtml(g.color)}</button>`);
      }
      if (lr) {
        const endText = g.endsStreak >= 2 ? `<small>${g.endsStreak}连胜止</small>` : '';
        parts.push(`<button type="button" class="nongshim-lane-out${selClass(g.tieNumber)}" data-nongshim-game="${g.tieNumber}" data-nongshim-player="${esc(g.loserPlayer?.id || '')}" title="${esc(g.tooltip)}" aria-label="${esc(g.tooltip)}" style="grid-column:${c};grid-row:${lr};--tc:${lt.colorCss}"><span class="nongshim-out-name"><span class="nongshim-out-mark" aria-hidden="true">✕</span>${esc(g.loserPlayer?.name_zh || '—')}</span>${endText}</button>`);
      }
    }

    // Streak bars: span across stage gaps; break around no-result/pending gap columns.
    for (const s of model.streaks) {
      const teamEntry = s.team ? teamById.get(s.team.id) : null;
      if (!teamEntry) continue;
      const firstCol = s.games[0].gridCol;
      const lastCol = s.games.at(-1).gridCol;
      const segments = [];
      let segStart = firstCol;
      for (let col = firstCol; col <= lastCol; col++) {
        if (voidCols.has(col)) {
          if (col > segStart) segments.push({start: segStart, end: col});
          segStart = col + 1;
        }
      }
      if (segStart <= lastCol) segments.push({start: segStart, end: lastCol + 1});

      const tip = `${s.player?.name_zh || '—'}（${M.regionDisplayText(s.team?.name_zh) || ''}）${s.length >= 2 ? `${s.length}连胜` : '1胜'}`;
      segments.forEach((seg, segIdx) => {
        const isLastSeg = segIdx === segments.length - 1;
        const badge = isLastSeg && s.length >= 2 ? `<span class="nongshim-streak-badge">${s.continues ? '续 ↓' : s.length + '连胜'}</span>` : '';
        const champ = isLastSeg && s.isChampionStreak ? '<span class="nongshim-champ-badge">夺冠</span>' : '';
        const isAltLane = (teamEntry.lane - 1) % 2 === 1;
        const fadeSpan = isLastSeg && s.isLive ? '<span class="nongshim-bar-fade" aria-hidden="true"></span>' : '';
        parts.push(`<button type="button" class="nongshim-lane-bar${isLastSeg && s.isLive ? ' is-live' : ''}${isAltLane ? ' is-alt-lane' : ''}${s.isChampionStreak ? ' is-champion' : ''}" data-nongshim-player="${esc(s.player?.id || '')}" data-nongshim-game="${s.games[0].tieNumber}" title="${esc(tip)}" aria-label="${esc(tip)}" style="grid-row:${teamEntry.gridRow};grid-column:${seg.start}/${seg.end};--tc:${teamEntry.colorCss}">${relayFlag(model, flag, s.player, s.games[0]?.match, s.team)}<span class="nongshim-bar-name">${esc(s.player?.name_zh || '—')}</span>${badge}${champ}${fadeSpan}</button>`);
      });
      if (s.isLive && model.tailCol) {
        parts.push(`<div class="nongshim-lane-tail" style="grid-row:${teamEntry.gridRow};grid-column:${model.tailCol};--tc:${teamEntry.colorCss}">守擂中 →</div>`);
      }
    }

    return `<div class="nongshim-lanes-card">
        <div class="team-table-scroll nongshim-lanes-scroll" role="region" aria-label="擂台进程图" tabindex="0">
          <div class="nongshim-lanes${model.games.length > 10 ? ' is-compact' : ''}" style="grid-template-columns:${colTokens.join(' ')};grid-template-rows:auto auto repeat(${Math.max(1, model.teams.length)}, 3.85rem)">${parts.join('')}</div>
        </div>
      </div>`;
  }

  function renderLanes(options) {
    return `<section class="nongshim-section" aria-labelledby="nongshimLanesTitle">
      <div class="nongshim-sec-head nongshim-lanes-head">
        <div class="nongshim-sec-title"><h3 id="nongshimLanesTitle">擂台进程</h3><span class="nongshim-sec-sub is-interactive">点击局次或节点可定位明细</span></div>
        <div class="nongshim-legend">
          <span><span class="nongshim-legend-badge">N连胜</span>守擂连胜</span>
          <span>${stoneHtml('black')}${stoneHtml('white')}胜方棋色</span>
          <span>✕ 被淘汰</span>
        </div>
      </div>
      ${renderLaneCard(options)}
    </section>`;
  }

  function renderDetail({model, flag, playerBtn, matchupSide, selectedGame}) {
    const teamById = new Map(model.teams.map(t => [t.team.id, t]));
    const rows = [];
    for (const st of model.stages) {
      let stageRowIdx = 0;
      rows.push(`<tr class="nongshim-detail-stage"><td colspan="6"><strong>${esc(st.title)}</strong>${st.shortRange ? `<span> · ${esc(st.shortRange)}</span>` : ''}</td></tr>`);
      for (const g of st.games) {
        const sel = selectedGame === g.tieNumber ? ' is-game-selected' : '';
        const zebra = stageRowIdx++ % 2 === 1 ? ' is-zebra' : '';
        const dateCell = esc(g.date ? M.dateLabel(g.date) : '—');
        if (!g.isDecided) {
          const kifu = g.hasSgf
            ? `<button type="button" class="nongshim-kifu-btn" data-sgf-match-id="${esc(g.match.id)}" aria-label="第${g.tieNumber}局有棋谱，点击查看">有</button>`
            : g.teamResultOnly ? '<span class="nongshim-kifu-none">—</span>' : '<span class="nongshim-kifu-none">无</span>';
          const res = formatNongshimResult(g);
          rows.push(`<tr class="nongshim-detail-row ${g.isScheduled ? 'is-scheduled' : 'is-void'}${zebra}${sel}" data-nongshim-game="${g.tieNumber}"${g.match?.id ? ` data-match-id="${esc(g.match.id)}"` : ''}>
            <td class="nongshim-detail-num">第${g.tieNumber}局</td>
            <td class="nongshim-detail-date">${dateCell}</td>
            <td class="nongshim-detail-winner"><span class="nongshim-detail-player" data-nongshim-player="${esc(g.player1?.id || '')}">${matchupSide(g.player1, g.team1, g.match)}</span></td>
            <td class="nongshim-detail-loser"><span class="nongshim-detail-player" data-nongshim-player="${esc(g.player2?.id || '')}">${matchupSide(g.player2, g.team2, g.match)}</span></td>
            <td class="nongshim-detail-res"><span class="nongshim-detail-result">${res.html}</span></td>
            <td class="nongshim-detail-kifu nongshim-detail-kifu-col">${kifu}</td>
          </tr>`);
          continue;
        }
        const wt = g.winnerTeam ? teamById.get(g.winnerTeam.id) : null;
        const winColorCss = wt?.colorCss || 'var(--team-fallback)';
        const badgeHtml = g.isFinalDecider
          ? '<span class="nongshim-champ-badge">夺冠</span>'
          : g.streak >= 2
          ? `<span class="nongshim-detail-badge">${g.streak}连胜</span>`
          : '';
        const res = formatNongshimResult(g);
        const kifuHtml = g.hasSgf
          ? `<button type="button" class="nongshim-kifu-btn" data-sgf-match-id="${esc(g.match.id)}" aria-label="第${g.tieNumber}局有棋谱，点击查看">有</button>`
          : '<span class="nongshim-kifu-none">无</span>';
        rows.push(`<tr class="nongshim-detail-row${zebra}${sel}" data-nongshim-game="${g.tieNumber}" data-match-id="${esc(g.match.id)}" style="--tc:${winColorCss}">
          <td class="nongshim-detail-num">第${g.tieNumber}局</td>
          <td class="nongshim-detail-date">${dateCell}</td>
          <td class="nongshim-detail-winner"><span class="nongshim-detail-player is-winner" data-nongshim-player="${esc(g.winnerPlayer?.id || '')}">${flag(g.winnerPlayer, g.match)}${playerBtn(g.winnerPlayer, '', g.match)}</span>${badgeHtml}</td>
          <td class="nongshim-detail-loser"><span class="nongshim-detail-player is-loser" data-nongshim-player="${esc(g.loserPlayer?.id || '')}">${flag(g.loserPlayer, g.match)}${playerBtn(g.loserPlayer, '', g.match)}</span></td>
          <td class="nongshim-detail-res"><span class="nongshim-detail-result">${res.html}</span></td>
          <td class="nongshim-detail-kifu nongshim-detail-kifu-col">${kifuHtml}</td>
        </tr>`);
      }
    }
    return `<section class="nongshim-section nongshim-detail-section" aria-labelledby="nongshimDetailTitle">
      <div class="nongshim-sec-head"><h3 id="nongshimDetailTitle">逐局明细</h3></div>
      <div class="team-table-scroll nongshim-detail-card">
        <table class="nongshim-detail">
          <caption class="sr-only">擂台赛逐局明细</caption>
          <thead><tr><th scope="col">局次</th><th scope="col">日期</th><th scope="col">胜方</th><th scope="col">负方</th><th scope="col">赛果</th><th scope="col" class="nongshim-detail-kifu-col">棋谱</th></tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table>
      </div>
    </section>`;
  }

  // One source of truth for the per-game streak table, used by national/team
  // relays and by individual winner-stays blocks. The latter have a separate
  // qualification header and no stage column repeated inside every block.
  function relayPlayerButton(player, extraClass = '', match = null, eventGames = null) {
      const name = M.participantDisplayName(player) || '—';
      if (!player?.id) return `<span class="nongshim-player-name ${extraClass}">${esc(name)}</span>`;
      const rank = match ? M.matchRankHtml(match, player, 'events')
        : M.eventRankHtml(eventGames, player, 'events');
      return `<button type="button" class="nongshim-player-btn ${extraClass}" data-player-id="${esc(player.id)}" data-nongshim-player="${esc(player.id)}">${esc(name)}${rank}</button>`;
  }

  function renderRelayStreakTable({model, flag, playerBtn, matchupSide, showStage = true, showDate = true,
    label = '农心杯逐局连胜表'}) {
    const teamById = new Map((model.teams || []).map(t => [t.team.id,t]));
    const runByGame = new Map();
    let currentRun = null;
    for (const g of model.games) {
      if (!g.isDecided) { currentRun = null; continue; }
      if (currentRun && currentRun[0].streakId === g.streakId) currentRun.push(g);
      else currentRun = [g];
      runByGame.set(g, currentRun);
    }
    const rows = model.games.map((g, idx) => {
      const stage = showStage && (model.stages || []).find(st => st.games[0] === g);
      const stageCell = stage ? `<th scope="rowgroup" rowspan="${stage.games.length}" class="nongshim-stage-cell"><strong>${esc(stage.title)}</strong>${stage.dateRange ? `<small>${esc(stage.dateRange)}</small>` : ''}</th>` : '';
      if (!g.isDecided) {
        const p1 = g.player1, p2 = g.player2;
        const res = formatNongshimResult(g);
        return `<tr data-nongshim-row="${idx}">
          ${stageCell}
          <td class="nongshim-game-num">第${g.tieNumber}局</td>
          ${showDate ? `<td class="nongshim-game-date">${esc(g.date ? M.dateLabel(g.date) : '—')}</td>` : ''}
          <td class="nongshim-loser-cell"><div class="nongshim-cell-player">${matchupSide(p1, g.team1, g.match)}</div></td>
          <td class="nongshim-loser-cell"><div class="nongshim-cell-player">${matchupSide(p2, g.team2, g.match)}</div></td>
          <td class="nongshim-result-cell">${g.match?.id ? `<button type="button" class="nongshim-result-btn" data-match-id="${esc(g.match.id)}">${res.html}</button>` : esc(res.text)}</td>
        </tr>`;
      }
      const wt = g.winnerTeam ? teamById.get(g.winnerTeam.id) : null;
      const winColorCss = wt?.colorCss || ((model.teams || []).length ? 'var(--team-fallback)' : 'var(--accent)');
      const run = runByGame.get(g);
      const isRunStart = Boolean(run && run[0] === g);
      const runLength = run ? run.length : 1;
      const isChampionEnd = Boolean(g.isChampionStreak && run && run.at(-1).streak === g.streakLength);
      const streakBadge = runLength >= 2 ? `<span class="nongshim-streak-badge">${runLength}连胜</span>` : '';
      const champBadge = isChampionEnd ? '<span class="nongshim-champ-badge">夺冠</span>' : '';
      const winCell = isRunStart ? `<td rowspan="${runLength}" class="nongshim-streak-winner${isChampionEnd ? ' is-champion' : ''}" data-nongshim-player="${esc(g.winnerPlayer?.id || '')}" style="--tc:${winColorCss}">
        <div class="nongshim-cell-player">${flag(g.winnerPlayer, g.match)}${playerBtn(g.winnerPlayer, '', g.match)}</div>
        ${streakBadge || champBadge ? `<div class="nongshim-cell-badges">${streakBadge}${champBadge}</div>` : ''}
      </td>` : '';
      const res = formatNongshimResult(g);
      return `<tr data-nongshim-row="${idx}">
        ${stageCell}
        <td class="nongshim-game-num">第${g.tieNumber}局</td>
        ${showDate ? `<td class="nongshim-game-date">${esc(M.dateLabel(g.date))}</td>` : ''}
        ${winCell}
        <td class="nongshim-loser-cell" data-nongshim-player="${esc(g.loserPlayer?.id || '')}">
          <div class="nongshim-cell-player">${flag(g.loserPlayer, g.match)}${playerBtn(g.loserPlayer, '', g.match)}</div>
        </td>
        <td class="nongshim-result-cell">
          <button type="button" class="nongshim-result-btn" data-match-id="${esc(g.match.id)}" aria-label="第${g.tieNumber}局：${esc(g.winnerPlayer?.name_zh || '—')}胜${esc(g.loserPlayer?.name_zh || '—')}，${esc(res.text)}，查看详情">
            ${res.html}
          </button>
        </td>
      </tr>`;
    }).join('');
    return `<div class="team-table-scroll" role="region" aria-label="${esc(label)}" tabindex="0">
      <table class="nongshim-streak-table">
        <caption class="sr-only">${esc(label)}</caption>
        <thead><tr>${showStage ? '<th scope="col">阶段</th>' : ''}<th scope="col">局次</th>${showDate ? '<th scope="col">日期</th>' : ''}<th scope="col">获胜棋手</th><th scope="col">失利棋手</th><th scope="col">胜负</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  function relayStreakModelFromSteps(steps) {
    let streakId=0, previous='';
    const games=(steps || []).map((step,i)=>{
      const match=step.game, winnerPlayer=step.winner;
      const loserPlayer=step.incumbent.id===winnerPlayer.id ? step.challenger : step.incumbent;
      const start=Boolean(step.reset)||previous!==winnerPlayer.id;
      if(start)streakId++;
      previous=winnerPlayer.id;
      return {tieNumber:step.ordinal || i+1,match,player1:step.incumbent,player2:step.challenger,winnerPlayer,loserPlayer,
        date:match.date || '',color:winnerColor(match,winnerPlayer.id),conciseResult:M.winnerLabel(match)||M.matchResult(match),
        movesCount:match.moves_count||null,isDecided:true,streak:step.streak,streakId,streakStart:start,
        isChampionStreak:false,streakLength:1};
    });
    const lengths=new Map();for(const g of games)lengths.set(g.streakId,(lengths.get(g.streakId)||0)+1);
    for(const g of games)g.streakLength=lengths.get(g.streakId);
    return {games,stages:[],teams:[]};
  }

  function renderNongshimBracket({data, block, state, flag, showPlayer, showMatch, rerender, detailOnly = false}) {
    const model = nongshimModel(data);
    const rankLabels = {1: '冠军', 2: '亚军', 3: '季军'};
    const eventGames = M.eventMatchIndex(model.games.map(g => g.match));
    const playerBtn = (player, extraClass = '', match = null) => relayPlayerButton(player, extraClass, match, eventGames);

    const matchupSide = (player, team, match) => {
      if (player?.name_zh && player.name_zh !== '—') {
        return relayFlag(model, flag, player, match, team) + playerBtn(player, '', match);
      }
      return teamBadge(model, team) + esc(M.regionDisplayText(team?.name_zh) || '—');
    };

    const layoutControls = [['lanes', '擂台进程图'], ['table', '逐局连胜表'], ['ladder', '阶梯对阵']].map(([key, label]) =>
      `<button type="button" class="btn" data-nongshim-layout="${key}" aria-pressed="${state.layout === key}">${label}</button>`).join('');

    block.classList.add('nongshim-results');
    block.dataset.nongshimLayout = detailOnly ? 'detail' : state.layout;

    if (detailOnly) {
      block.insertAdjacentHTML('beforeend', '<div class="nongshim-bracket nongshim-bracket--detail">'
        + renderDetail({model, flag, playerBtn, matchupSide, selectedGame: state.selectedGame}) + '</div>');
    } else if (state.layout === 'lanes') {
      block.insertAdjacentHTML('beforeend', `<section class="nongshim-bracket" data-nongshim-layout="lanes">
        ${renderSummary({model, flag, layoutControls})}
        ${renderRosters({model, flag, playerBtn, rankLabels})}
        ${renderLanes({model, flag, selectedGame: state.selectedGame})}
        ${renderDetail({model, flag, playerBtn, matchupSide, selectedGame: state.selectedGame})}
      </section>`);
    } else {
      const teamsHtml = model.teams.map(t => {
        const rankTag = t.team.finish_rank ? rankLabels[t.team.finish_rank] || `第${t.team.finish_rank}名` : '';
        const remainText = !model.completed && !t.unassignedLoss
          ? (t.rosterSource === 'members' ? `剩 ${t.remaining}/${t.totalMembers}` : `淘汰 ${t.eliminatedCount}人`)
          : '';
        const scoreText = remainText ? `${t.wins}胜${t.losses}负 · ${remainText}` : `${t.wins}胜${t.losses}负`;
        const playersList = t.order.map(stat => {
          const rec = stat.played ? `${stat.wins}胜${stat.losses}负` : '未出场';
          const isLive = !model.completed && model.activeChampion && stat.player?.id && stat.player.id === model.activeChampion.player?.id && stat.losses === 0;
          const liveTag = isLive ? '<em class="nongshim-pip-tag is-live">擂主</em>' : '';
          return `<li class="nongshim-roster-item${stat.losses > 0 ? ' is-eliminated' : stat.active ? ' is-active' : !stat.played ? ' is-unplayed' : ''}" data-nongshim-player="${esc(stat.player?.id || '')}">
            <span class="nongshim-roster-main">${playerBtn(stat.player, 'nongshim-roster-player')}${liveTag}</span><span class="nongshim-roster-rec">${rec}</span>
          </li>`;
        }).join('');
        return `<div class="nongshim-team-card${t.team.finish_rank === 1 ? ' is-champion' : ''}" style="--tc:${t.colorCss}">
          <div class="nongshim-team-head">
            <span class="nongshim-team-name">${teamBadge(model, t.team)}<strong>${esc(M.regionDisplayText(t.team.name_zh))}</strong>${teamEditButton(t.team)}${rankTag ? `<span class="nongshim-rank-badge${t.team.finish_rank === 1 ? ' is-champion' : ''}">${esc(rankTag)}</span>` : ''}</span>
            <span class="nongshim-team-score">${esc(scoreText)}</span>
          </div>
          <ol class="nongshim-roster-list">${playersList || '<li class="nongshim-roster-empty">—</li>'}</ol>
        </div>`;
      }).join('');

      let diagramHtml = '';
      if (state.layout === 'table') {
        diagramHtml = renderRelayStreakTable({model, flag, playerBtn, matchupSide});
      } else {
        diagramHtml = model.stages.map(stage => {
          const headCols = stage.columns.map(col =>
            `<th scope="col"><span>第${col.game.tieNumber}局</span>${col.game.date ? `<small>${esc(shortDate(col.game.date))}</small>` : ''}</th>`).join('');
          const bodyRows = stage.players.map((entry, rIdx) => {
            const p = entry.player, pid = p?.id || '';
            const cells = stage.columns.map(col => {
              const g = col.game;
              if (rIdx === 0) {
                if (!g.isDecided) {
                  const resLabel = relayStatus(g);
                  return `<td rowspan="${col.spanRows}" class="nongshim-step-cell"${g.match?.id ? ` data-match-id="${esc(g.match.id)}"` : ''}><span class="nongshim-step-meta">${esc(resLabel)}</span></td>`;
                }
                const title = `第${g.tieNumber}局（${M.dateLabel(g.date)}）：${g.winnerPlayer?.name_zh || '—'} 胜 ${g.loserPlayer?.name_zh || '—'}（${M.matchResult(g.match)}）`;
                return `<td rowspan="${col.spanRows}" class="nongshim-step-cell${g.isFinalDecider ? ' is-champion' : ''}" data-match-id="${esc(g.match.id)}" data-nongshim-player="${esc(g.winnerPlayer?.id || '')}">
                  <button type="button" class="nongshim-step-btn" title="${esc(title)}" aria-label="${esc(title)}，查看详情">
                    <span class="nongshim-step-winner">${flag(g.winnerPlayer, g.match)}<span class="nongshim-step-name">${esc(g.winnerPlayer?.name_zh || '—')}</span></span>
                    <span class="nongshim-step-meta">${stoneHtml(g.color)}<span>${esc(g.conciseResult)}</span>${g.streak >= 2 ? `<span class="nongshim-streak-badge">${g.streak}连胜</span>` : ''}${g.isFinalDecider ? '<span class="nongshim-champ-badge">夺冠</span>' : ''}</span>
                  </button>
                </td>`;
              }
              if (rIdx < col.spanRows) return '';
              return '<td class="nongshim-step-empty" aria-hidden="true"></td>';
            }).join('');
            return `<tr>
              <th scope="row" class="nongshim-ladder-player" data-nongshim-player="${esc(pid)}">
                <div class="nongshim-cell-player">${relayFlag(model, flag, p, null, entry.team)}${playerBtn(p)}${entry.carried ? '<span class="nongshim-carry-tag">守擂</span>' : ''}</div>
              </th>${cells}
            </tr>`;
          }).join('');
          const gameRange = stage.games.length === 1
            ? `第${stage.games[0].tieNumber}局`
            : `第${stage.games[0].tieNumber}–${stage.games.at(-1).tieNumber}局`;
          return `<section class="nongshim-stage">
            <div class="nongshim-stage-head"><h3>${esc(stage.title)}</h3><span>${esc([stage.dateRange, gameRange].filter(Boolean).join(' · '))}</span></div>
            <div class="team-table-scroll" role="region" aria-label="${esc(stage.title)}阶梯对阵图" tabindex="0">
              <table class="nongshim-ladder-table">
                <caption class="sr-only">${esc(stage.title)}阶梯对阵图</caption>
                <thead><tr><th scope="col" class="nongshim-ladder-corner">棋手</th>${headCols}</tr></thead>
                <tbody>${bodyRows}</tbody>
              </table>
            </div>
          </section>`;
        }).join('');
      }

      const statusText = model.completed ? `${model.stages.length} 阶段` : model.stages.length ? `进行中 · ${model.stages.at(-1).title}` : '进行中';
      const metaBase = `${model.teams.length} 队 · ${model.games.length} 局`;
      const statusHtml = `<span class="nongshim-meta-status${model.completed ? '' : ' is-ongoing'}"> · ${esc(statusText)}</span>`;
      block.insertAdjacentHTML('beforeend', `<section class="nongshim-bracket" data-nongshim-layout="${esc(state.layout)}">
        <header class="nongshim-header">
          <div><h2 class="team-view-title">擂台赛对阵图</h2><p class="nongshim-meta">${esc(metaBase)}${statusHtml}</p></div>
          <div class="nongshim-controls team-controls" role="group" aria-label="擂台赛视图样式">${layoutControls}</div>
        </header>
        <div class="nongshim-teams-strip">${teamsHtml}</div>
        <div class="nongshim-stages">${diagramHtml}</div>
      </section>`);
    }

    const bracket = block.querySelector('.nongshim-bracket');
    const byMatchId = new Map(model.games.filter(g => g.match?.id).map(g => [g.match.id, g.match]));
    const setActivePlayer = pid => {
      bracket.querySelectorAll('.is-player-active').forEach(el => el.classList.remove('is-player-active'));
      if (!pid) return;
      const safe = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(pid) : String(pid).replace(/"/g, '\\"');
      bracket.querySelectorAll(`[data-nongshim-player="${safe}"]`).forEach(el => el.classList.add('is-player-active'));
    };
    const selectGame = (gameNum, {scrollToDetail = false} = {}) => {
      const n = Number(gameNum);
      if (!n) return;
      state.selectedGame = n;
      bracket.querySelectorAll('.is-game-selected').forEach(el => el.classList.remove('is-game-selected'));
      bracket.querySelectorAll(`[data-nongshim-game="${n}"]`).forEach(el => el.classList.add('is-game-selected'));
      if (scrollToDetail) {
        const row = bracket.querySelector(`.nongshim-detail-row[data-nongshim-game="${n}"]`);
        row?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
      }
    };
    bracket.addEventListener('pointerover', event => {
      const target = event.target.closest('[data-nongshim-player]');
      setActivePlayer(target?.dataset.nongshimPlayer || '');
    });
    bracket.addEventListener('pointerleave', () => setActivePlayer(''));
    bracket.addEventListener('click', event => {
      const layoutBtn = event.target.closest('button[data-nongshim-layout]');
      if (layoutBtn) { state.layout = layoutBtn.dataset.nongshimLayout; rerender(); return; }
      const playerEl = event.target.closest('button[data-player-id]');
      if (playerEl) { showPlayer?.(playerEl.dataset.playerId); return; }
      const kifuBtn = event.target.closest('button[data-sgf-match-id]');
      if (kifuBtn && byMatchId.has(kifuBtn.dataset.sgfMatchId)) {
        showMatch?.(byMatchId.get(kifuBtn.dataset.sgfMatchId));
        return;
      }
      if (detailOnly) {
        const matchEl = event.target.closest('[data-match-id]');
        if (matchEl && byMatchId.has(matchEl.dataset.matchId)) {
          selectGame(matchEl.dataset.nongshimGame);
          showMatch?.(byMatchId.get(matchEl.dataset.matchId));
        }
        return;
      }
      if (state.layout === 'lanes') {
        const gameEl = event.target.closest('[data-nongshim-game]');
        if (gameEl) {
          const fromLanes = !gameEl.closest('.nongshim-detail');
          selectGame(gameEl.dataset.nongshimGame, {scrollToDetail: fromLanes});
        }
        return;
      }
      const matchEl = event.target.closest('[data-match-id]');
      if (matchEl && byMatchId.has(matchEl.dataset.matchId)) showMatch?.(byMatchId.get(matchEl.dataset.matchId));
    });
  }

  const FINAL_RANK_LABELS = {1: '冠军', 2: '亚军', 3: '季军'};
  function finalRankText(rank) {
    const value = Number(rank);
    if (!Number.isFinite(value) || value <= 0) return '';
    return FINAL_RANK_LABELS[value] || `第${value}名`;
  }
  function teamLabel(team, withNative = false) {
    const zh = M.regionDisplayText(team?.name_zh).trim();
    if (!zh) return '—';
    const native = M.regionDisplayText(team?.name_native).trim();
    return withNative && native && native !== zh ? `${zh}（${native}）` : zh;
  }
  function teamEditButton(team) {
    return team?.id && window.GoViewerEditor?.button
      ? window.GoViewerEditor.button('competition_teams', team.id, '编辑队伍')
      : '';
  }

  function teamLabelHtml(team, withNative = false) {
    const zh = M.regionDisplayText(team?.name_zh).trim();
    if (!zh) return '—';
    const native = M.regionDisplayText(team?.name_native).trim();
    if (withNative && native && native !== zh) {
      return `<span class="team-name-zh">${esc(zh)}</span><span class="team-name-native">（${esc(native)}）</span>`;
    }
    return `<span class="team-name-zh">${esc(zh)}</span>`;
  }

  /* Team directory: members and their season records grouped by recorded team.
   * Only board assignments count; unassigned games stay outside team totals. */
  function renderTeamDirectory({data, s}) {
    const standingRanks = new Map();
    for (const row of data.team_competition?.standings || []) {
      const after = Number(row.after_round) || 0;
      const previous = standingRanks.get(row.team_id);
      if (!previous || after > previous.after) {
        standingRanks.set(row.team_id, {after, rank: Number(row.rank) || Infinity});
      }
    }
    const finalRank = team => team.finish_rank == null ? Infinity : Number(team.finish_rank) || Infinity;
    const teams = [...s.teams].sort((a, b) => {
      const rankA = finalRank(a), rankB = finalRank(b);
      if (rankA !== rankB) return rankA < rankB ? -1 : 1;
      const standingA = standingRanks.get(a.id)?.rank ?? Infinity, standingB = standingRanks.get(b.id)?.rank ?? Infinity;
      if (standingA !== standingB) return standingA < standingB ? -1 : 1;
      return String(a.name_zh || '').localeCompare(String(b.name_zh || ''), 'zh-CN');
    });
    const cards = teams.map(team => {
      const record = s.teamRecords.get(team.id)
        || {ties: 0, wins: 0, draws: 0, losses: 0, unresolved: 0, boardWins: 0, playerRows: []};
      const rank = Number(team.finish_rank);
      const hasRank = Number.isFinite(rank) && rank > 0;
      const honor = hasRank ? finalRankText(rank) : '';
      const stats = [
        [s.ties.some(s.isPartialScore) ? '已录场次' : '场次', record.ties || '—'],
        [s.ties.some(s.isPartialScore) ? '已录场胜 / 平 / 负' : '场胜 / 平 / 负', record.ties ? `${record.wins} / ${record.draws} / ${record.losses}` : '—'],
        [boardScoreLabel(data.edition, s), record.ties ? record.boardWins : '—']
      ];
      const memberRows = team.roster_source === 'games'
        ? record.playerRows.filter(row => row.games > 0) : record.playerRows;
      const rows = memberRows.map(row => {
        const decided = row.wins + row.losses;
        const rate = decided ? `${(100 * row.wins / decided).toFixed(1)}%` : '—';
        const role = row.player.role
          ? `<span class="team-member-role${row.player.role === '外援' ? ' is-foreign' : row.player.role.includes('未来') ? ' is-futures' : ''}">${esc(row.player.role)}</span>` : '';
        const numCell = v => `<td class="${v ? '' : 'is-zero'}">${v}</td>`;
        return `<tr><td><div class="team-member-cell">${teamPlayerLabel(row.player, `${esc(row.player.name_zh || '—')}${M.eventRankHtml(s.gamesByPlayer, row.player, 'events')}`)}${role}</div></td>${numCell(row.games)}${numCell(row.wins)}${numCell(row.losses)}${s.counts.draw ? numCell(row.draws) : ""}${numCell(row.noResult)}<td class="${decided ? '' : 'is-zero'}">${rate}</td></tr>`;
      }).join('');
      const badge = teamBadge(data, team);
      return `<article class="team-card${rank === 1 ? ' is-champion' : ''}" data-team-id="${esc(team.id)}">
        <header class="team-card-header">
          <div class="team-card-name">${badge ? '<span class="team-card-flag">' + badge + '</span>' : ''}<h3>${teamLabelHtml(team, true)}</h3>${teamEditButton(team)}</div>
          ${hasRank ? `<div class="team-card-honor"><span>最终名次</span><strong>${esc(honor)}</strong></div>` : ''}
        </header>
        <div class="team-card-record">${stats.map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
        <div class="team-table-scroll"><table class="team-roster-table">
          <thead><tr><th scope="col">成员</th><th scope="col">对局</th><th scope="col">胜</th><th scope="col">负</th>${s.counts.draw ? '<th scope="col">和</th>' : ''}<th scope="col">无胜负</th><th scope="col">胜率</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="6" class="team-card-empty">暂无成员资料。</td></tr>'}</tbody>
        </table></div>
      </article>`;
    }).join('');
    const notes = [];
    if (s.teams.some(team => team.roster_source === 'games')) notes.push('成员按本届已录出场整理。');
    if (s.loose.length) notes.push(`${s.loose.length} 局未归入团体场次，不计入队伍战绩。`);
    return `<h2 class="team-view-title">队伍总览</h2>${notes.length ? `<p class="team-scope-note">${notes.join('')}</p>` : ''}<div class="team-directory-grid">${cards}</div>`;
  }

  function render(options) {
    const {data, canvas, mode, flag, wikiGame, modernGame, onDraw, showPlayer, showMatch} = options;
    const s = season(data), state = stateFor(data, s), byTeam = new Map(s.teams.map(t => [t.id, t]));
    const nongshimMode = hasNongshimTies(data), relayMode = isRelayCompetition(data);
    // A podium-only team entry (champion/runner-up recorded without ties or a
    // roster) has nothing to group by team, so the directory stays hidden.
    const hasTeamDetail = s.ties.length > 0 || s.teams.some(team => (team.players || []).length > 0);
    if ((!nongshimMode && state.view === 'bracket') || (!s.schedule.length && state.view === 'schedule')
      || (state.view === 'teams' && !hasTeamDetail)) state.view = 'overview';
    if (!s.rounds.some(r => r.id === state.round)) state.round = s.rounds[0]?.id || '';
    const roundIndex = s.rounds.findIndex(r => r.id === state.round), round = s.rounds[roundIndex];
    canvas.querySelectorAll('.round-col, .prelim-view, .main-list-view').forEach(el => el.remove());
    const block = document.createElement('section'); block.className = 'round-col team-results';
    block.dataset.teamView = state.view;
    const rerender = (roundChanged = false) => {
      const active = document.activeElement;
      const tieId = active?.closest('[data-tie-id]')?.dataset.tieId;
      const action = active?.dataset.teamAction;
      const all = canvas.querySelector('#btnExpandAll');
      const allSlot = all?.parentElement.parentElement.classList.contains('team-round-summary')
        ? '.team-round-summary' : '.team-round-controls';
      render(options);
      const next = canvas.querySelector('.team-results');
      const select = next?.querySelector('.team-round-select');
      if (all && !all.isConnected) {
        const actions = next?.querySelector(allSlot + ' .team-round-actions');
        if (actions) actions.append(all);
        else document.getElementById('bracketRoundNav').after(all);
        if (active === all) all.focus({preventScroll: true});
      }
      if (roundChanged) select?.scrollIntoView({block: 'nearest'});
      const target = roundChanged || active?.matches('.team-round-select') ? select
        : tieId ? next?.querySelector('[data-tie-id="' + CSS.escape(tieId) + '"] .series-toggle')
        : action ? next?.querySelector('[data-team-action="' + CSS.escape(action) + '"]') : null;
      target?.focus({preventScroll: true});
      onDraw();
    };
    const teamName = (id, withNative = false) => teamLabel(byTeam.get(id), withNative);
    const teamNameHtml = (id, withNative = false) => teamLabelHtml(byTeam.get(id), withNative);
    const teamFlag = id => teamBadge(data, byTeam.get(id));
    const tiedRounds = new Map(s.rounds.map(r => [r.id, r]));
    const fieldCoverage = s.games.length > 0 && !s.loose.length && !s.ties.some(s.isPartialScore);
    const recordedTies = n => n || '—';
    const roundOptions = () => {
      const names = new Map();
      const counts = new Map();
      for (const r of s.rounds) {
        const name = M.roundLabelForDisplay(r, data.tournament?.id, data.edition?.id);
        names.set(r, name);
        counts.set(name, (counts.get(name) || 0) + 1);
      }
      const roundOption = r => {
        const name = names.get(r);
        const full = [name, r.date_range].filter(Boolean).join(' · ') || '—';
        const short = !name || isDateArchive(r) || counts.get(name) > 1 ? full : name;
        const label = window.GoViewerUI.mobile.matches ? ` label="${esc(short)}"` : '';
        return `<option value="${esc(r.id)}" data-short="${esc(short)}"${label}${r.id === round?.id ? ' selected' : ''}>${esc(full)}</option>`;
      };
      if (data.tournament.id !== 'cwql') return s.rounds.map(roundOption).join('');
      const groups = new Map();
      for (const r of s.rounds) {
        const phase = roundPhase(r);
        const label = isDateArchive(r) ? '按日期收录' : standingsLabels[phase] || '季后赛';
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(r);
      }
      return [...groups].map(([label, values]) => `<optgroup label="${esc(label)}">${values.map(roundOption).join('')}</optgroup>`).join('');
    };
    const button = (action, text, disabled = false) => `<button type="button" class="btn" data-team-action="${action}"${disabled ? ' disabled' : ''}>${text}</button>`;
    const pager = kind => '<div class="team-pagination team-controls" data-team-pager="' + kind + '"></div>';
    block.innerHTML = `<nav class="team-nav" aria-label="团体赛视图">${nongshimMode ? button('bracket', '对阵图') : ''}${button('overview', '赛季总览')}${hasTeamDetail ? button('teams', '队伍总览') : ''}${button('round', relayMode ? '逐局赛果' : '逐轮赛果', !s.rounds.length)}${s.schedule.length ? button('schedule', '未开赛轮次') : ''}</nav>`;
    block.querySelector(`[data-team-action="${state.view}"]`)?.setAttribute('aria-current', 'page');
    const completed = s.counts.decided + s.counts.draw + s.counts.no_result;
    if (state.view === 'bracket' && nongshimMode) {
      renderNongshimBracket({data, block, state, flag, showPlayer, showMatch, rerender});
    } else if (state.view === 'round' && nongshimMode) {
      renderNongshimBracket({data, block, state, flag, showPlayer, showMatch, rerender, detailOnly: true});
      if (s.loose.length) {
        const loose = document.createElement('section');
        loose.className = 'team-round team-games-grid';
        loose.innerHTML = '<h3 class="team-view-title">未归入局次的本赛对局</h3>';
        s.loose.forEach(g => appendGame(loose, g, g.bracket_code || '对局'));
        block.append(loose);
      }
    } else if (state.view === 'round' && relayMode && s.games.length) {
      block.insertAdjacentHTML('beforeend', '<section class="team-round"><h2 class="team-view-title">逐局赛果</h2><div class="team-games-grid"></div></section>');
      const games = block.querySelector('.team-games-grid');
      for (const r of s.rounds) {
        for (const g of r.matches) appendGame(games, g, M.roundLabelForDisplay(r, data.tournament?.id, data.edition?.id) || '对局');
      }
    } else if (state.view === 'schedule' && s.schedule.length) {
      block.insertAdjacentHTML('beforeend', `<section class="team-round-directory"><h2 class="team-view-title">未开赛轮次</h2><div class="team-table-scroll"><table class="team-board-table"><thead><tr><th>轮次</th><th>计划日期</th><th>状态</th></tr></thead><tbody>${s.schedule.map(r => `<tr><td>${esc(M.roundLabelForDisplay(r, data.tournament?.id, data.edition?.id))}</td><td>${esc(r.date_range || '—')}</td><td>未开赛</td></tr>`).join('')}</tbody></table></div></section>`);
    } else if (state.view === 'overview') {
      const stats = [['赛段', s.rounds.length], [fieldCoverage ? '场次' : '已录场次', recordedTies(s.ties.length)], [fieldCoverage ? '对局' : '已录对局', s.games.length], ['已录赛果', completed],
        [fieldCoverage ? '出场棋手' : '已录棋手', s.players.length], ['有胜负', s.counts.decided], ...(s.counts.draw ? [['和棋', s.counts.draw]] : []), ['无胜负', s.counts.no_result], ['未开赛', s.counts.scheduled], ...(!isPublicMode() ? [['赛果待补', s.counts.pending]] : []), ['已有棋谱', s.counts.sgf]];
      const activeStats = stats.filter(([, value]) => value !== 0 && value !== '—');
      const zeroStats = stats.filter(([, value]) => value === 0 || value === '—');
      block.insertAdjacentHTML('beforeend', `<h2 class="team-view-title">赛季总览</h2><div class="team-season-stats">${(activeStats.length ? activeStats : stats).map(([label, value]) => `<div class="${value === 0 || value === '—' ? 'is-zero' : ''}"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
        ${activeStats.length && zeroStats.length ? `<p class="team-zero-stats">${zeroStats.map(([label, value]) => `${label} ${value}`).join(' · ')}</p>` : ''}
        ${s.loose.length ? `<p class="team-scope-note">${s.loose.length} 局未归入团体场次，可在对应轮次查看。</p>` : ''}`);
      const snapshots = data.team_competition?.standings || [];
      const phases = [...new Set(snapshots.map(r => r.phase))].sort((a, b) => Number(b === 'regular') - Number(a === 'regular'));
      // WMSG official source has group win counts including bye, and separately
      // knockout final ranks. Preserve both; do not invent a match-point multiplier.
      const wmsgGroups=M.isBeijingMindSportsGames(data) && phases.some(k=>/^wmsg_group_[A-D]$/.test(k));
      if (wmsgGroups) phases.unshift('wmsg_final_rank');
      if (!phases.includes(state.standingPhase)) state.standingPhase = phases[0] || '';
      const source = snapshots.filter(r => r.phase === state.standingPhase);
      const standingRounds = [...new Set(source.map(r => r.after_round))].sort((a,b) => b - a);
      const standingRound = standingRounds.includes(state.standingRound) ? state.standingRound : standingRounds[0];
      const latest = source.filter(r => r.after_round === standingRound);
      const estimated = latest.some(row => row.is_calculated);
      const standingLabel = k => k==='wmsg_final_rank' && wmsgGroups ? '淘汰赛最终名次'
        : wmsgGroups && /^wmsg_group_[A-D]$/.test(k) ? k.at(-1)+'组' : standingsLabels[k] || '积分榜';
      const wmsgGroup=wmsgGroups && /^wmsg_group_[A-D]$/.test(state.standingPhase) ? state.standingPhase.at(-1) : '';
      const inWmsgGroup=tie=>wmsgGroup && String(tiedRounds.get(tie.round_id)?.round_name || '').includes('小组预赛｜'+wmsgGroup+'组｜');
      const groupTeamIds=new Set(s.ties.filter(inWmsgGroup).flatMap(t=>[t.team_1_id,t.team_2_id]));
      const groupUnconfirmed=wmsgGroup ? [...groupTeamIds].filter(id=>!latest.some(r=>r.team_id===id)).map(id=>byTeam.get(id)?.name_zh || '—') : [];
      const wmsgNote=wmsgGroup ? '官方胜场采用EGF原表win栏（含轮空）；已录胜局和实赛胜/平/负不计轮空。'
        +(groupUnconfirmed.length ? ' 原表异文未列确认名次：'+groupUnconfirmed.join('、')+'。' : '') : '';
      const afterRound = tie => {
        const r = tiedRounds.get(tie.round_id);
        if (wmsgGroup && !inWmsgGroup(tie)) return null;
        if (data.project_key) return r ? Number(/第(\d+)轮/.exec(r.round_name)?.[1] || r.round_order) : null;
        if (data.tournament.id !== 'cwql') return r?.round_order;
        if (!r || roundPhase(r) !== state.standingPhase) return null;
        return Number(/第(\d+)轮/.exec(r.round_name)?.[1] || r.round_order);
      };
      const winsLabel = wmsgGroup ? '官方胜场（含轮空）' : data.tournament.id === 'kb' && Number(data.edition.year) <= 2025 ? '场胜数' : '场分';
      // Without a standings snapshot, never invent a match-points system.
      // Verified fixtures can still supply real board and captain wins.
      const showBoardWins = !latest.length && fieldCoverage && s.ties.length > 0;
      const showCaptainWins = showBoardWins && s.ties.every(t => (t.boards || []).some(b => b.is_captain === true));
      const rankCell = rank => {
        const n = Number(rank);
        if (!Number.isFinite(n) || n <= 0) return '<td class="team-rank-cell is-zero">—</td>';
        return `<td class="team-rank-cell"><span class="team-rank-badge${n <= 3 ? ` is-top-${n}` : ''}">${n}</span></td>`;
      };
      const rows = latest.length ? latest.slice().sort((a, b) => a.rank - b.rank).map(r => {
        const drawsFromTies = s.ties.filter(t => {
          const n = afterRound(t);
          return n != null && n <= r.after_round && s.isDraw(t) && [t.team_1_id, t.team_2_id].includes(r.team_id);
        }).length;
        const draws = data.tournament.id === 'cwql' && state.standingPhase === 'regular'
          && Number(data.edition.year) <= 2025 ? Math.max(0, r.after_round - r.tie_wins - r.tie_losses) : drawsFromTies;
        return `<tr>${rankCell(r.rank)}<td class="team-name-cell">${teamFlag(r.team_id)}${teamNameHtml(r.team_id, true)}${teamEditButton(byTeam.get(r.team_id))}</td><td><strong>${r.match_points}</strong></td><td>${r.board_wins}</td><td>${r.tie_wins} / ${r.tie_draws ?? draws} / ${r.tie_losses}</td></tr>`;
      }).join('') : s.teams.slice().sort((a,b) => (a.finish_rank ?? Infinity) - (b.finish_rank ?? Infinity)).map(t => {
        const ties = s.ties.filter(x => [x.team_1_id, x.team_2_id].includes(t.id));
        const decidedTies = ties.filter(x => x.winner_team_id || s.isDraw(x));
        const wins = decidedTies.filter(x => x.winner_team_id === t.id).length, draws = decidedTies.filter(s.isDraw).length;
        const losses = decidedTies.filter(x => x.winner_team_id && x.winner_team_id !== t.id).length;
        return `<tr>${rankCell(t.finish_rank)}<td class="team-name-cell">${teamFlag(t.id)}${teamLabelHtml(t, true)}${teamEditButton(t)}</td><td class="${decidedTies.length ? '' : 'is-zero'}">${decidedTies.length ? `${wins} / ${draws} / ${losses}` : '—'}</td>${showBoardWins ? `<td>${s.teamRecords.get(t.id)?.boardWins ?? '—'}</td>` : ''}${showCaptainWins ? `<td>${s.teamRecords.get(t.id)?.captainWins ?? '—'}</td>` : ''}</tr>`;
      }).join('');
      block.insertAdjacentHTML('beforeend', `<section class="team-standing"><h3>${latest.length ? `${esc(standingLabel(state.standingPhase).replace(/^积分榜$/, ''))}积分榜 · 第${standingRound}轮` : wmsgGroups && state.standingPhase==='wmsg_final_rank' ? '淘汰赛最终名次' : showBoardWins ? '团体成绩表' : '已收录队伍名次'}</h3>
        ${wmsgNote ? `<p class="team-scope-note">${esc(wmsgNote)}</p>` : ''}
        ${estimated ? '<p class="team-scope-note">按已录赛果计算，不代替官方排名。</p>' : ''}
        ${phases.length > 1 || standingRounds.length > 1 ? `<div class="team-controls">
          ${phases.length > 1 ? `<label>赛段 <select class="ui-select team-standing-phase" aria-label="选择赛段">${phases.map(phase => `<option value="${esc(phase)}"${state.standingPhase === phase ? ' selected' : ''}>${esc(standingLabel(phase))}</option>`).join('')}</select></label>` : ''}
          ${standingRounds.length > 1 ? `<label>轮次 <select class="ui-select team-standing-round" aria-label="选择轮次">${standingRounds.map(n => `<option value="${n}"${n === standingRound ? ' selected' : ''}>第${n}轮</option>`).join('')}</select></label>` : ''}</div>` : ''}
        ${s.teams.length ? `<div class="team-table-scroll"><table class="team-board-table"><thead><tr><th>名次</th><th>队伍</th>${latest.length ? `<th>${winsLabel}</th><th>${wmsgGroup ? '已录胜局' : '胜局'}</th>` : ''}<th>${wmsgGroup ? '实赛胜 / 平 / 负' : s.ties.some(s.isPartialScore) ? '已录场胜 / 平 / 负' : '场胜 / 平 / 负'}</th>${showBoardWins ? `<th>${boardScoreLabel(data.edition, s)}</th>` : ''}${showCaptainWins ? '<th>主将胜</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>` : '<p>暂无队伍积分榜数据。</p>'}
        </section>`);
      const page = Math.min(state.playerPage, Math.max(0, Math.ceil(s.players.length / PAGE_SIZE) - 1)); state.playerPage = page;
      block.insertAdjacentHTML('beforeend', `<section class="team-player-stats"><h3>棋手战绩</h3><div class="team-table-scroll"><table class="team-board-table"><thead><tr><th>棋手</th><th>对局</th><th>胜</th><th>负</th>${s.counts.draw ? '<th>和</th>' : ''}<th>无胜负</th><th>未开赛 / 待补</th><th>胜率</th></tr></thead><tbody>${s.players.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(r => `<tr><td>${teamPlayerLabel(r.player, `${esc(r.player.name_zh || '—')}${M.eventRankHtml(s.gamesByPlayer, r.player, 'events')}`)}</td><td>${r.games}</td><td>${r.wins}</td><td>${r.losses}</td>${s.counts.draw ? `<td>${r.draws}</td>` : ''}<td>${r.noResult}</td><td>${r.pending}</td><td>${r.wins + r.losses ? (100 * r.wins / (r.wins + r.losses)).toFixed(1) + '%' : '—'}</td></tr>`).join('')}</tbody></table></div><p class="team-scope-note">胜率按已分胜负的对局计算。</p>${pager('player')}</section>`);
      block.insertAdjacentHTML('beforeend', `<section class="team-round-directory"><h3>轮次目录</h3><div class="team-table-scroll"><table class="team-board-table"><thead><tr><th>轮次 / 赛段</th><th>日期</th><th>已录场次</th><th>已录对局</th><th>已录赛果</th></tr></thead><tbody>${s.rounds.map(r => `<tr><td><button type="button" class="team-round-link" data-team-round="${esc(r.id)}">${esc(M.hideRoundParticipantCount(r.round_name) || '—')}</button></td><td>${esc(r.date_range || '—')}</td><td>${recordedTies(s.ties.filter(t => t.round_id === r.id).length)}</td><td>${r.matches.length}</td><td>${r.matches.filter(M.hasResult).length}</td></tr>`).join('')}</tbody></table></div></section>`);
    } else if (state.view === 'teams' && hasTeamDetail) {
      block.insertAdjacentHTML('beforeend', renderTeamDirectory({data, s}));
    } else if (round) {
      const groups = s.ties.filter(t => t.round_id === round.id), loose = round.matches.filter(g => !s.assigned.has(g.id));
      const roundDate = String(round.date_range || '—').replace(
        /^(\d{4})-(\d{2})-(\d{2})\s*(?:~|～|至|–)\s*\1-(\d{2})-(\d{2})$/,
        (_, year, m1, d1, m2, d2) => m1 === m2 ? `${Number(m1)}月${Number(d1)}–${Number(d2)}日`
          : `${Number(m1)}月${Number(d1)}日–${Number(m2)}月${Number(d2)}日`
      );
      const roundCount = !round.matches.length && groups.length && groups.every(t => challengeRelay(data.edition, round, t))
        ? '团体接力' : `${round.matches.every(M.hasResult) && !loose.length ? '' : '已录 '}${round.matches.length} 局`;
      block.insertAdjacentHTML('beforeend', `<div class="team-round-controls team-controls">${button('prev', '上一轮', roundIndex <= 0)}<label><span class="team-round-select-label">轮次</span><select class="team-round-select" aria-label="选择轮次">${roundOptions()}</select></label>${button('next', '下一轮', roundIndex === s.rounds.length - 1)}<span class="team-round-actions"></span></div><section class="team-round"><h2 class="team-view-title">${esc(M.hideRoundParticipantCount(round.round_name) || '—')}</h2><div class="team-round-summary"><p class="team-round-meta">${esc(roundDate)}${groups.length ? ` · ${groups.length} 场` : ''} · ${roundCount}${round.location ? ` · ${esc(round.location)}` : ''}</p><span class="team-round-actions"></span></div><div class="team-ties-grid"></div></section>`);
      if (!relayMode && groups.length) block.dataset.teamLineup = '';
      const grid = block.querySelector('.team-ties-grid');
      const sameDay = round.matches.every(g => g.date && g.date === round.matches[0]?.date);
      for (const tie of groups) {
        const open = state.expanded.has(tie.id), article = document.createElement('article');
        article.className = 'team-tie'; article.dataset.tieId = tie.id;
        const isScheduledTie = s.isScheduled(tie);
        const knownScoreTotal = Number(tie.score_1) + Number(tie.score_2);
        const isIncompleteTie = !isScheduledTie && !tie.winner_team_id && !s.isDraw(tie)
          && (tie.boards || []).some(b => M.matchStatus(s.matches.get(b.id) || {}) === 'pending')
          && knownScoreTotal < (tie.boards || []).length;
        const note = isScheduledTie ? '未开赛' : s.isPartialScore(tie) ? (tie.winner_team_id ? `${knownScoreTotal > 0 ? '局分已录 · ' : ''}胜方：${teamName(tie.winner_team_id)}` : (isPublicMode() ? '局分已录 · 场胜待定' : '局分已录 · 场胜待核')) : isIncompleteTie ? pendingText() : s.isDraw(tie) ? '平局' : tie.score_1 === tie.score_2 && tie.winner_team_id
          ? `${(data.tournament.id === 'cwql' || (data.tournament.id === 'kb' && Number(data.edition.year) >= 2026)) ? '主将胜' : '胜方'}：${teamName(tie.winner_team_id)}` : '';
        const boards = tie.boards || [];
        const firstDate = s.matches.get(boards[0]?.id)?.date;
        const sharedDate = firstDate && boards.every(board => s.matches.get(board.id)?.date === firstDate)
          ? M.dateLabel(firstDate) : '';
        const names = [teamName(tie.team_1_id), teamName(tie.team_2_id)];
        const hasScore = !isScheduledTie && (!s.isPartialScore(tie) || knownScoreTotal > 0) && (!isIncompleteTie || knownScoreTotal > 0) && [tie.score_1, tie.score_2].every(n => n != null && n !== '' && Number.isFinite(Number(n)));
        const score = hasScore ? `<strong class="team-lineup-score-num"><span class="team-outcome-value">${esc(tie.score_1)} : ${esc(tie.score_2)}</span></strong>` : '';
        const relayLabel = challengeRelay(data.edition, round, tie) || teamScoringLabel(data.edition, tie);
        const noteHtml = [relayLabel && esc(relayLabel), note && !isScheduledTie ? `<span class="team-lineup-note"><span class="team-outcome-value">${esc(note)}</span></span>` : esc(note)].filter(Boolean).join(' · ');
        const context = [sharedDate, relayLabel, note].filter(Boolean).join(' · ');
        const duplicateDate = sharedDate && sharedDate === roundDate && sameDay;
        const contextHtml = duplicateDate
          ? `<span class="team-repeat-date">${esc(sharedDate)}${noteHtml ? ' · ' : ''}</span>${noteHtml}`
          : [sharedDate ? esc(sharedDate) : '', noteHtml].filter(Boolean).join(' · ');
        const nameHtml = (id, i) => `<span class="team-lineup-score-team${tie.winner_team_id === id ? ' is-winner' : ''}">${teamFlag(id)}${esc(names[i])}</span>`;
        article.setAttribute('aria-label', names[0] + ' 对 ' + names[1]);
        article.innerHTML = `<div class="team-lineup-header">
          ${context ? `<p class="team-lineup-meta${duplicateDate && !note ? ' date-only' : ''}${!open && note ? ' team-tie-note' : ''}">${contextHtml}</p>` : ''}
          <div class="team-lineup-score${hasScore ? '' : ' team-lineup-no-score'}">${nameHtml(tie.team_1_id, 0)}${score}${nameHtml(tie.team_2_id, 1)}</div></div>`;
        if (relayLabel && !boards.length) {
          grid.append(article);
          continue;
        }
        if (!open) {
          const marks = (tie.boards || []).filter(b => !archivalReplayBoard(tie,b,s.matches)).map(b => {
            const g = s.matches.get(b.id), status = g ? M.matchStatus(g) : 'pending';
            const winner = g?.winner?.id || g?.winner_id;
            const symbol = g && M.isDraw(g) ? (M.matchResult(g) === '和棋' ? '和' : '—') : status === 'no_result' ? '—' : status === 'scheduled' ? '…' : status !== 'decided'
              || ![b.team_1_player_id, b.team_2_player_id].includes(winner) ? '?' : winner === b.team_1_player_id ? '○' : '×';
            const unit = M.teamBoardUnit(data.edition, b);
            const board = b.board_number ? `${b.board_number}${unit}` : b.displayOrder || '';
            const captain = b.is_captain === true;
            const label = `${board ? (unit ? '第' : '序号') + board : ''}${captain ? '主将' : ''}：${g && (M.isDraw(g) || status === 'no_result') ? M.matchResult(g) : status === 'scheduled' ? '未开赛' : status === 'pending' ? pendingText() : symbol === '○' ? '左侧队伍胜' : symbol === '×' ? '左侧队伍负' : pendingText()}`;
            const useText = typeof document !== 'undefined' && document.body?.dataset?.seriesMarkStyle === 'text';
            const markHtml = (symbol === '○' || symbol === '×')
              ? (useText
                ? `<span class="series-mark-text ${symbol === '○' ? 'is-win' : 'is-loss'}" aria-hidden="true">${symbol === '○' ? '胜' : '负'}</span>`
                : `<svg class="series-mark ${symbol === '○' ? 'series-mark-win' : 'series-mark-loss'}" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${symbol === '○' ? '<path d="M4.5 12.5L9.5 17.5L19.5 6.5" />' : '<path d="M5.5 5.5L18.5 18.5M18.5 5.5L5.5 18.5" />'}</svg>`)
              : symbol;
            return `<span class="series-outcome" data-symbol="${esc(symbol)}" title="${esc(label)}" aria-label="${esc(label)}"><span class="team-board-number" aria-hidden="true">${esc(board)}${captain ? '主' : ''}</span>${markHtml}</span>`;
          }).join('');
          if (marks) article.insertAdjacentHTML('beforeend', '<div class="team-tie-footer"><span class="series-outcomes" aria-label="逐台赛果，以左侧队伍为准">' + marks + '</span></div>');
        } else {
          appendLineup(article, tie, names, sharedDate, isScheduledTie);
        }
        const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'series-toggle team-controls';
        toggle.setAttribute('data-expand-entry', '');
        toggle.textContent = open ? '收起' : '展开'; toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', `${open ? '收起' : '展开'}${teamName(tie.team_1_id)}对${teamName(tie.team_2_id)}逐台比赛`);
        toggle.onclick = () => {if (open) state.expanded.delete(tie.id); else state.expanded.add(tie.id); rerender();};
        article.querySelector('.team-lineup-header').append(toggle);
        article.addEventListener('click', event => {
          if (document.body.matches('.edit-mode, .export-capture, [data-spoiler="hidden"]')) return;
          if (!window.GoViewerUI.mobile.matches && !event.target.closest('.team-tie-footer')) return;
          if (event.target.closest('button, a, input, select, summary, [role="button"]')) return;
          if (!open || event.target.closest('.team-lineup-header')) {
            toggle.focus({preventScroll: true});
            toggle.click();
          }
        });
        grid.append(article);
      }
      if (loose.length) {
        const section = document.createElement('section'); section.className = 'team-unassigned';
        section.innerHTML = `<h3>${groups.length ? '其他对局' : '本轮对局'}</h3><p class="team-scope-note">${groups.length ? '未归入团体场次的对局。' : '按轮次展示各局赛果。'}</p>`;
        if (groups.length) {
          section.insertAdjacentHTML('beforeend', button('loose', state.loose ? '收起其他对局' : `查看 ${loose.length} 局`));
          const control = section.querySelector('[data-team-action="loose"]');
          control.setAttribute('data-expand-entry', '');
          control.setAttribute('aria-expanded', String(state.loose));
        }
        if (!groups.length || state.loose) {
          const page = Math.min(state.gamePage, Math.max(0, Math.ceil(loose.length / PAGE_SIZE) - 1)); state.gamePage = page;
          const games = document.createElement('div'); games.className = 'team-games-grid';
          loose.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).forEach(g => appendGame(games, g, g.bracket_code || '对局'));
          section.append(games); section.insertAdjacentHTML('beforeend', pager('game'));
          bindPager(section, 'game', page, loose.length);
        }
        block.append(section);
      }
      block.setAttribute('data-expand-batch', '');
      const toggleBatches = event => {
        const expand = event.type === 'go:expand-all';
        for (const control of event.detail) {
          const tie = control.closest('[data-tie-id]');
          if (tie) {
            if (expand) state.expanded.add(tie.dataset.tieId);
            else state.expanded.delete(tie.dataset.tieId);
          } else if (control.dataset.teamAction === 'loose') state.loose = expand;
        }
        rerender();
      };
      block.addEventListener('go:expand-all', toggleBatches);
      block.addEventListener('go:collapse-all', toggleBatches);
    } else block.insertAdjacentHTML('beforeend', '<p>暂无轮次资料。</p>');
    bindPager(block, 'player', state.playerPage, s.players.length);

    function bindPager(container, kind, page, total) {
      const element = container.querySelector('[data-team-pager="' + kind + '"]');
      if (!element) return;
      const key = kind + 'Page';
      window.GoViewerUI.pager.render(element, {
        page: page + 1, pageSize: PAGE_SIZE, total, focusKey: state.pagerFocus,
        labels: {info: (page, pages, total) => page + ' / ' + pages + ' 页 · ' + total + ' 条'},
        onPageChange(page) {
          state.pagerFocus = element.contains(document.activeElement) ? document.activeElement.dataset.pagerControl : null;
          state[key] = page - 1;
          rerender();
        },
      });
      element.querySelector('[data-pager-control="prev"]').dataset.teamAction = kind + '-prev';
      element.querySelector('[data-pager-control="next"]').dataset.teamAction = kind + '-next';
      state.pagerFocus = null;
    }
    function appendLineup(article, tie, names, sharedDate, isScheduledTie) {
      const unit = (tie.boards || []).map(b => M.teamBoardUnit(data.edition, b)).find(Boolean) || '';
      const replayFor = new Map((tie.boards || []).map(b=>[b.id,archivalReplayBoard(tie,b,s.matches)]));
      const boardOrder = b => Number(replayFor.get(b.id)?.board_number || b.board_number) || Number.MAX_SAFE_INTEGER;
      const boards = (tie.boards || []).slice().sort((a,b)=>
        boardOrder(a)-boardOrder(b)
        || Number(Boolean(replayFor.get(b.id)))-Number(Boolean(replayFor.get(a.id))));
      const showResult = !isScheduledTie;
      const columnCount = showResult ? 4 : 3;
      article.insertAdjacentHTML('beforeend', `<table class="team-lineup" role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col" class="team-lineup-board">${unit ? unit + '次' : '序号'}</th>
        ${names.map((name, i) => `<th role="columnheader" scope="col" class="team-lineup-team">${teamFlag(i ? tie.team_2_id : tie.team_1_id)}${esc(name)}</th>`).join('')}
        ${showResult ? '<th role="columnheader" scope="col" class="team-lineup-result-head">赛果</th>' : ''}</tr></thead><tbody role="rowgroup"></tbody></table>`);
      const rows = article.querySelector('tbody');
      if (!boards.length) {
        rows.innerHTML = `<tr><td colspan="${columnCount}">对阵待公布</td></tr>`;
        return;
      }
      for (const board of boards) {
        const replay = replayFor.get(board.id);
        const number = replay?.board_number || board.board_number || board.displayOrder;
        const label = !number || (unit && !M.teamBoardUnit(data.edition, board)) ? '—' : unit ? `第${number}${unit}` : String(number);
        const captain = board.is_captain === true, fast = board.is_fast === true;
        const role = replay ? '无胜负原局，不另计台次' : captain ? '主将台' : fast ? '快棋台' : '';
        const badge = replay ? '<span class="team-lineup-fast" title="无胜负原局，不另计台次" aria-hidden="true">原</span>'
          : captain ? '<span class="team-lineup-captain" title="主将台" aria-hidden="true">主</span>'
          : fast ? '<span class="team-lineup-fast" title="快棋台" aria-hidden="true">快</span>' : '';
        const rowLabel = (content) => `<span class="team-lineup-board-label">${content}${badge}</span>`;
        const match = s.matches.get(board.id);
        const row = rows.appendChild(document.createElement('tr'));
        if (!match) {
          row.innerHTML = `<th scope="row"${role ? ` aria-label="${esc(label)}，${role}"` : ''}>${rowLabel(esc(label))}</th><td colspan="${columnCount - 1}">暂无对局资料</td>`;
          continue;
        }
        const players = M.participants(match);
        const [first, second] = [board.team_1_player_id, board.team_2_player_id]
          .map(id => id && players.find(player => player.id === id));
        if (!first || !second || first === second) {
          const cell = row.insertCell();
          cell.colSpan = columnCount;
          appendGame(cell, match, `${label} · 队属未明`, !sharedDate);
          continue;
        }
        const game = M.singleGamePresentation(match);
        const status = M.matchStatus(game);
        const winner = status === 'decided' ? game.winner?.id || game.winner_id : null;
        const winnerName = winner && players.find(player => player.id === winner)?.name_zh;
        const result = M.matchResult(game);
        const date = !sharedDate && game.date ? M.dateLabel(game.date) : '';
        const playerCell = (player, index) => {
          const color = game.black_player_id === player.id ? 'black' : game.white_player_id === player.id ? 'white' : '';
          const stone = color ? `<span class="team-lineup-stone" role="img" aria-label="执${color === 'black' ? '黑' : '白'}">${stoneHtml(color)}</span>` : '';
          const wlCls = winner === player.id ? ' is-winner' : (winner && player.id ? ' is-loser' : '');
          return `<td role="cell" aria-label="${esc(names[index])}" class="team-lineup-player${wlCls}"><span class="team-lineup-side" aria-hidden="true">${esc(names[index])}</span><div class="team-lineup-player-inner">${teamPlayerLabel(player, `${flag(player, game)}<span class="team-player-name">${esc(player.name_zh || '—')}</span>${M.matchRankHtml(game, player, 'events', {fallbackCurrent: false})}`)}${stone}</div></td>`;
        };
        row.className = 'team-lineup-game';
        row.setAttribute('role', 'row');
        row.dataset.matchId = row.dataset.objectId = match.id;
        row.dataset.objectTable = 'matches';
        const detailButton = `<button type="button" class="match-details-btn team-lineup-detail" aria-label="查看${esc(label)}对局详情${role ? `（${role}）` : ''}">${esc(label)}</button>`;
        row.innerHTML = `<th role="rowheader" scope="row">${rowLabel(detailButton)}
          ${date ? `<time class="team-lineup-date">${esc(date)}</time>` : ''}</th>
          ${playerCell(first, 0)}${playerCell(second, 1)}
          ${showResult ? `<td role="cell" class="team-lineup-result"><span class="team-outcome-value">${esc(result === '—' && winnerName ? `${winnerName}胜` : result)}</span></td>` : ''}`;
        row.querySelector('.team-lineup-detail').onclick = () => showMatch(match);
        const quickEdit = root.GoViewerEditor?.quick(game);
        if (quickEdit) rows.insertAdjacentHTML('beforeend', `<tr class="team-lineup-edit edit-only"><td colspan="${columnCount}">${quickEdit}</td></tr>`);
      }
    }
    function appendGame(parent, game, label, showDate = true) {
      const wrapper = document.createElement('div'); wrapper.className = 'team-game';
      wrapper.innerHTML = `<div class="wiki-game-heading"><span>${esc(label)}</span>${showDate ? `<span>${esc(M.dateLabel(game.date))}</span>` : ''}</div>`;
      const card = mode === 'wiki' ? wikiGame(game, 0, {singleGame: true}) : modernGame(game, false, false, true);
      card.style.removeProperty('top');
      wrapper.append(card);
      if (M.matchStatus(game) !== 'decided') wrapper.insertAdjacentHTML('beforeend', `<p class="team-game-status">${esc(M.matchResult(game))}</p>`);
      parent.append(wrapper);
    }
    canvas.append(block);
    block.querySelectorAll('[data-player-id].team-player').forEach(el => el.onclick = () => showPlayer(el.dataset.playerId));
    block.querySelectorAll('[data-team-round]').forEach(el => el.onclick = () => {state.view = 'round'; state.round = el.dataset.teamRound; state.gamePage = 0; state.loose = false; rerender();});
    block.querySelector('.team-round-select')?.addEventListener('change', event => {state.round = event.target.value; state.gamePage = 0; state.loose = false; rerender(true);});
    block.querySelector('.team-standing-phase')?.addEventListener('change', event => {state.standingPhase = event.target.value; state.standingRound = null; rerender();});
    block.querySelector('.team-standing-round')?.addEventListener('change', event => {state.standingRound = Number(event.target.value); rerender();});
    block.querySelectorAll('[data-team-action]:not([data-pager-control])').forEach(el => el.onclick = () => {
      const action = el.dataset.teamAction;
      if (['bracket', 'overview', 'teams', 'round', 'schedule'].includes(action)) state.view = action;
      else if (action === 'prev' || action === 'next') {state.round = s.rounds[roundIndex + (action === 'next' ? 1 : -1)].id; state.gamePage = 0; state.loose = false;}
      else if (action === 'loose') state.loose = !state.loose;
      rerender(action === 'prev' || action === 'next');
    });
  }
  const api = {verifiedPrelimOnlyRounds, season, archivalReplayBoard, challengeRelay, teamScoringLabel, isRelay: isRelayCompetition, nongshimModel, hasNongshimTies, formatNongshimResult, laneRows, renderLaneCard, relayPlayerButton, renderRelayStreakTable, relayStreakModelFromSteps, renderNongshimBracket, render, revealMatch};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerTeam = api;
})(typeof window === 'undefined' ? globalThis : window);
