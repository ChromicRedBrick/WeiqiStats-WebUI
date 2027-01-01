/* Shared player, result, search and stage rules. No bracket layout dependencies. */
(function (root) {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
  const regionDisplayText = value => String(value ?? '').replace(/中[华華][台臺]北/g, '中国台湾');
  const raw = value => ({__html: String(value ?? '')});
  const renderHtmlValue = value => {
    if (value === null || value === undefined || value === false) return '';
    if (Array.isArray(value)) return value.map(renderHtmlValue).join('');
    if (typeof value === 'object' && Object.hasOwn(value, '__html')) return String(value.__html ?? '');
    return escape(value);
  };
  const html = (strings, ...values) => strings.reduce(
    (acc, part, idx) => acc + part + (idx < values.length ? renderHtmlValue(values[idx]) : ''),
    ''
  );
  const samePlayer = (a, b) => !!a && !!b && (a.id && b.id
    ? a.id === b.id : !!a.name_zh && a.name_zh === b.name_zh);
  const participants = m => [m.black_player?.id ? m.black_player : (m.participant_1?.id ? m.participant_1 : {name_zh:m.participant_1_label}),
    m.white_player?.id ? m.white_player : (m.participant_2?.id ? m.participant_2 : {name_zh:m.participant_2_label})];
  const DAN_DIGITS = '一二三四五六七八九';
  const PROFESSIONAL_DAN = '初二三四五六七八九';
  function kyuNumber(rank) {
    const match = /^(?:[业業][余餘]\s*)?([1-9]\d?|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*[级級](?:\s*\([业業][余餘]\))?$/.exec(rank)
      || /^([1-9]\d?)\s*k(?:yu)?$/i.exec(rank);
    if (!match) return null;
    const token = match[1];
    if (/^\d+$/.test(token)) return Number(token);
    const digit = ch => ch ? DAN_DIGITS.indexOf(ch) + 1 : 0;
    if (!token.includes('十')) return digit(token);
    const [tens, ones] = token.split('十');
    return (digit(tens) || 1) * 10 + digit(ones);
  }
  function formatRank(value, professional = false) {
    const original = String(value ?? '').trim();
    const rank = original.normalize('NFKC');
    if (/^[业業][余餘]$/.test(rank)) return '';
    const kyu = kyuNumber(rank);
    if (kyu !== null) return `${kyu}级`;
    const amateur = /^[业業][余餘]\s*(\d+|[初一二三四五六七八九])\s*段$/.exec(rank)
      || /^(\d+|[初一二三四五六七八九])\s*段\s*\([业業][余餘]\)$/.exec(rank)
      || /^(\d+)\s*d$/i.exec(rank);
    const danNumber = digit => /^\d+$/.test(digit) ? Number(digit)
      : digit === '初' ? 1 : DAN_DIGITS.indexOf(digit) + 1;
    if (amateur) return `${danNumber(amateur[1])}段`;

    const explicit = /^(?:[职職][业業]|[专專][业業]|p)\s*([1-9初一二三四五六七八九])\s*(?:段|단)?$/i.exec(rank)
      || /^([1-9])\s*p$/i.exec(rank);
    const bare = /^(\d+|[初一二三四五六七八九])\s*段$/.exec(rank);
    const known = professional && /^([1-9初一二三四五六七八九])\s*(?:段|단|-?dan)?$/i.exec(rank);
    const token = (explicit || known || bare)?.[1];
    if (token === undefined) return original;
    const number = danNumber(token);
    if (explicit || known || !/^\d+$/.test(token)) {
      return `${PROFESSIONAL_DAN[number - 1]}段`;
    }
    return `${number}段`;
  }
  function currentRankLabel(player) {
    const current = formatRank(player?.current_rank, true);
    const rank = String(player?.default_rank ?? '').trim();
    return current || (rank === '—' ? '' : formatRank(rank));
  }
  const deceased = typeof module !== 'undefined' && module.exports
    ? require('./viewer-deceased.js') : root.GoViewerDeceased;

  function rankDateAfter(date, limit) {
    // 只比较双方都确定的日期部分，不能将卒年当作当年元旦。
    if (!date || !limit) return false;
    const size = Math.min(date.length, limit.length);
    return date.slice(0, size) > limit.slice(0, size);
  }

  function visibleRankHistory(player) {
    const history = player.rank_history || [];
    const death = deceased?.deathDate(player);
    const systems = new Map();
    const hidden = new Set();
    const sources = new Map();
    const hideDuplicate = (row, kept) => {
      hidden.add(row);
      if (row.source_url && row.source_url !== kept.source_url) {
        if (!sources.has(kept)) sources.set(kept, new Set());
        sources.get(kept).add(row.source_url);
      }
    };
    for (const row of history) {
      const key = row.rank_authority || row.authority;
      if (row.kind === 'observation' && row.rank_system !== 'amateur'
          && (row.superseded_professional_rank || (row.is_monthly !== false && rankDateAfter(row.date, death)))) {
        hidden.add(row);
        continue;
      }
      if (!key || !row.date || row.rank_system === 'amateur' || !/^[1-9]$/.test(row.dan)) continue;
      if (!systems.has(key)) systems.set(key, {events: [], records: [], monthly: []});
      const system = systems.get(key);
      if (row.kind === 'entry' || row.kind === 'promotion') system.events.push(row);
      if (row.kind === 'observation') {
        if (row.is_monthly === false) system.records.push(row);
        else system.monthly.push(row);
      }
    }
    for (const {events, records, monthly} of systems.values()) {
      // 同一体系逐段核对。某次跳段缺记录，不应让其他已知段位的月榜重新出现。
      const known = new Map(events.map(row => [Number(row.dan), row]));
      for (const row of records) {
        const event = known.get(Number(row.dan));
        if (event && event.kind !== 'observation') hideDuplicate(row, event);
        else known.set(Number(row.dan), row);
      }
      // 同段只取最早一份月榜，断档月份不拼成连续区间。
      monthly.sort((a, b) => a.date.localeCompare(b.date));
      for (const row of monthly) {
        const same = known.get(Number(row.dan));
        if (same) hideDuplicate(row, same);
        // 月榜与同一体系的明确升段顺序相反时，不把它当作缺失的履历。
        else if (events.some(event => +event.dan > +row.dan
          ? rankDateAfter(row.date, event.date) : rankDateAfter(event.date, row.date))) {
          hidden.add(row);
        } else known.set(Number(row.dan), row);
      }
    }
    return history.filter(row => !hidden.has(row)).map(row => {
      const extra = sources.get(row);
      const trim = row.kind === 'observation' && row.is_monthly !== false
        && row.rank_system !== 'amateur' && rankDateAfter(row.through, death);
      if (!extra && !trim) return row;
      return {...row, ...(trim ? {through: null} : {}), ...(extra ? {other_sources: [...extra]} : {})};
    });
  }

  function rankHistoryHtml(player) {
    const death = deceased?.deathDate(player);
    const link = (url, text) => `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(text)}</a>`;
    return visibleRankHistory(player).map(row => {
      const amateur = row.rank_system === 'amateur';
      const rank = amateur ? formatRank(`业余${row.dan}段`) : formatRank(row.dan, true);
      if (!rank) return '';
      const award = deceased?.isPosthumousRank(player, row);
      const monthly = row.kind === 'observation' && row.is_monthly !== false && !amateur;
      // 名录采集时间不是获段日期。追赠日期早于已知卒日时，也不展示冲突日期。
      const undated = (row.kind === 'observation' && (award || rankDateAfter(row.date, death)))
        || (award && rankDateAfter(death, row.date));
      const date = undated ? '' : row.date;
      const dates = date && row.through && !monthly ? `${date} 至 ${row.through}` : date;
      let label = '';
      if (award) label = '追赠';
      else if (row.display_kind === 'appointment') label = '受聘';
      else if (monthly) label = '月榜';
      else if (!amateur && !rank.endsWith('品') && row.display_kind !== 'record') {
        if (row.kind === 'promotion') label = '升段';
        if (row.kind === 'entry') {
          if (Number(row.dan) === 1) label = '入段';
          else if (row.authority === '国家体委') label = '授段';
          else if (row.authority === '中国围棋协会') label = '定段';
        }
      }
      const urls = [row.source_url, ...(row.other_sources || [])].filter(url => /^https?:\/\//i.test(url || ''));
      const name = amateur ? String(row.authority || '').replace(/（业余）$/, '') : row.authority;
      const authority = urls.length ? link(urls[0], name || '来源') : escape(name);
      const extra = urls.slice(1).map((url, i) => link(url, `来源 ${i + 2}`));
      const parts = [escape(dates), escape(rank), label, authority, ...extra].filter(Boolean);
      return `<li>${parts.join(' · ')}</li>`;
    }).join('');
  }
  function currentRankHtml(player, scope) {
    const rank = currentRankLabel(player);
    if (!rank) return '';
    return `<span class="current-rank-label" data-current-rank="${escape(scope)}">${escape(rank)}</span>`;
  }
  function matchRank(match, playerId) {
    if (!match || !playerId) return null;
    if (match.subgames?.length) {
      const ranks = new Set(match.subgames.map(game => matchRank(game, playerId)));
      return ranks.size === 1 ? ranks.values().next().value : '';
    }
    const side = playerId === match.black_player_id ? 'black'
      : playerId === match.white_player_id ? 'white' : '';
    if (Object.hasOwn(match.inferred_ranks || {}, playerId)) {
      return formatRank(match.inferred_ranks[playerId]);
    }
    return (side && formatRank(match[side + '_rank'])) || null;
  }
  function matchRankHtml(match, player, scope, {fallbackCurrent = false} = {}) {
    const rank = matchRank(match, player?.id);
    if (rank === null) return fallbackCurrent ? currentRankHtml(player, scope) : '';
    return historicalRankHtml(rank, scope);
  }
  function historicalRankHtml(rank, scope) {
    return rank ? `<span class="historical-rank-label" data-rank-scope="${escape(scope)}">${escape(rank)}</span>` : '';
  }
  // For tournament-wide rosters and totals, show one historical rank only
  // when all recorded games establish the same rank. Never label a historical
  // roster with a modern profile rank or pick an arbitrary rank after promotion.
  function eventMatchIndex(matches) {
    const byPlayer = new Map();
    for (const match of matches || []) for (const player of match ? participants(match) : []) {
      if (!player?.id) continue;
      if (!byPlayer.has(player.id)) byPlayer.set(player.id, []);
      byPlayer.get(player.id).push(match);
    }
    return byPlayer;
  }
  function eventRankHtml(byPlayer, player, scope) {
    const games = byPlayer.get(player?.id);
    const rank = games?.length ? matchRank({subgames: games}, player.id) : null;
    // A blank consensus signals conflicting ranks. Only a lack of evidence
    // permits the dated registration rank to fill the gap.
    return historicalRankHtml(rank ?? formatRank(player?.roster_rank), scope);
  }
  const isWorld = item => (item.category || item.tournament?.category || 'world') === 'world';
  const categoryLabel = item => {
    const key = typeof item === 'string'
      ? item
      : (item?.category || item?.tournament?.category || 'world');
    return ({world: '世界大赛', women_world: '女子世界大赛', international: '其他国际比赛', domestic: '国内比赛', archive_only: '仅赛事档案'})[key] || '其他国际比赛';
  };
  const WORLD_CORE_TOURNAMENTS = new Set([
    'fujitsu', 'ing', 'tongyang', 'samsung', 'lg', 'chunlan', 'toyota', 'bc_card',
    'bailing', 'mlily', 'xinao', 'tianfu', 'lanke', 'beihai_xinyi', 'nanyang', 'shinhan',
  ]);
  const WORLD_BOUNDARY_TOURNAMENTS = new Set(['world_cmc', 'world_masters', 'bw_t_b947b606eb']);
  const WORLD_TEAM_TOURNAMENTS = new Set(['nongshim', 'jinro', 'sbs_world', 'jinlongcheng_team', 'bw_t_216db9a7f0']);
  const COMPILATION_TOURNAMENTS = new Set([
    'bw_t_0e7ad4534b', // 其他地区小型赛事汇编
    'bw_t_2c500a2c1d', // 韩国小型赛事汇编
    'bw_t_4d690fce7b', // 中国小型赛事汇编
    'bw_t_d4dcc7baac', // 日本小型赛事汇编
    'cwql_related',    // 围甲热身与周边赛事汇编
  ]);
  // These four annual catalogs are containers, not editions of one tournament.
  // Do not collapse similarly named finals or infer advancement across events.
  function isRegionalCompetitionCollection(data) {
    const e = data?.edition || {};
    const tid = data?.tournament?.id || e.tournament_id;
    return COMPILATION_TOURNAMENTS.has(tid) && tid !== 'cwql_related'
      && Number(e.year) >= 1900 && !e.edition_number && !e.champion_id
      && !e.runner_up_id && !e.bracket_size;
  }
  const isCompilationTournament = (item = {}, data = null) => {
    if (item?.isCompilation) return true;
    const rawTid = item?.tournament_id ?? item?.tournamentId ?? data?.tournament?.id ?? item?.id ?? '';
    const tid = String(rawTid).trim();
    if (tid && COMPILATION_TOURNAMENTS.has(tid)) return true;
    return [
      item?.tournament,
      item?.tournament_name,
      item?.tournament_short,
      item?.name,
      data?.tournament?.name_zh,
      data?.tournament?.short_name,
    ].some(text => String(text || '').includes('汇编'));
  };
  // 地区小型赛事汇编以轮次字段保存具体比赛名，届次仅是汇编的年度容器。
  // 只有明确的赛段分隔符才拆分；无法识别具体比赛时不臆造名称。
  function matchListLabels(item = {}, roundName = '', matchDisplayRound = '') {
    const tid = String(item.tournament_id ?? item.tournamentId ?? '').trim();
    const name = String(item.tournament_short ?? item.tournament ?? item.tournament_name ?? '').trim();
    const smallCompilation = (COMPILATION_TOURNAMENTS.has(tid) && tid !== 'cwql_related')
      || name.includes('小型赛事汇编');
    const round = canonicalStageLabel(roundName, tid, item.edition_id ?? item.editionId ?? '', {
      editionNumber: item.edition_number ?? item.editionNumber ?? null,
      isCompilation: smallCompilation,
    });
    if (!smallCompilation) return {smallCompilation: false, tournament: name, round};
    const displayRound = regionDisplayText(matchDisplayRound || item.display_round || item.displayRound).trim();
    const pieces = round.split(/[｜|]/).map(part => part.trim()).filter(Boolean);
    const candidate = pieces[0] || '';
    const generic = /^(?:本赛|本賽|本戦|预赛|預賽|预选赛|預選賽|选拔赛|決賽|决赛|半决赛|準決賽|循环赛|循環賽|男子|女子|男子组|女子组|男子个人|女子个人|男子团体|女子团体|男子团体赛|女子团体赛|围棋|国家队|国家集训队|隊内|队内|赛果记录|待归类赛段|赛段待核|未知|其他|第[一二三四五六七八九十\d]+(?:轮|輪|局|回)|\d+强)$/;
    if (!candidate || generic.test(candidate)) {
      const stagePrefix = /^(?:本赛|本賽|本戦|预赛|預賽|预选赛|預選賽|选拔赛|决赛|決賽|半决赛|準決賽|循环赛|循環賽|第[一二三四五六七八九十\d]+(?:轮|輪|局|回))$/;
      return {smallCompilation: true, tournament: '',
        round: displayRound && stagePrefix.test(round) ? `${round} · ${displayRound}` : (displayRound || round)};
    }
    if (pieces.length === 1) {
      const stage = /^(.+?)(半决赛|準決賽|决赛|決賽|第[一二三四五六七八九十\d]+(?:轮|輪|局))$/.exec(candidate);
      if (stage && stage[1].trim()) {
        return {smallCompilation: true, tournament: stage[1].trim(), round: displayRound || stage[2]};
      }
    }
    return {smallCompilation: true, tournament: candidate, round: displayRound || pieces.slice(1).join('｜')};
  }
  const TEAM_TOURNAMENTS = new Set(['cwql', 'cwbl', 'cwcl', 'cwwl', 'cwwbl', 'kb',
    'kr_wleague', 'kr_senior', 'kr_futures', 'kr_challenge', 'kr_ggauction','kr_rookie_league','kr_olleh_giga','kr_queen_team','csk_cup']);
  const isAsianGamesMultiEvent = (data, meta = {}) => {
    const tid = data?.tournament?.id || data?.edition?.tournament_id || meta?.tournament_id;
    const eid = data?.edition?.id || meta?.id;
    return tid === 'asian_games' && ['asian_games_16','asian_games_19'].includes(eid);
  };
  const isBeijingMindSportsGames = (data, meta = {}) => {
    const tid = data?.tournament?.id || data?.edition?.tournament_id || meta?.tournament_id;
    return tid === 'bw_t_83c0fbab27' && (data?.edition?.id || meta?.id) === 'bw_e_4030a27190';
  };
  const NATIONAL_GAMES_EDITIONS = new Set([
    'bw_e_f9b9efad27', 'bw_e_da08109bc7', 'bw_e_ffb53726e6', 'bw_e_5a6072b10a',
    'bw_e_99f40962e6', 'bw_e_1049865ade', 'bw_e_c2f84d119c',
  ]);
  const isNationalGames = (data, meta = {}) =>
    NATIONAL_GAMES_EDITIONS.has(data?.edition?.id || meta?.id);
  const isChineseMultiSportEdition = (data, meta = {}) => {
    const tid = data?.tournament?.id || data?.edition?.tournament_id || meta?.tournament_id;
    const id = data?.edition?.id || meta?.id;
    const projects = new Map();
    const tiesByRound = new Map();
    const teamIds = new Set((data?.team_competition?.teams || []).map(t => t.id));
    for (const t of data?.team_competition?.ties || []) {
      if (!tiesByRound.has(t.round_id)) tiesByRound.set(t.round_id, []);
      tiesByRound.get(t.round_id).push(t);
    }
    for (const r of data?.rounds || []) {
      const m = String(r.round_name || '').match(/^本赛｜([^｜]+)｜/);
      const ties = tiesByRound.get(r.id) || [];
      if (!m || (!r.matches?.length && !ties.length)) continue;
      const p = projects.get(m[1]) || {teams:new Set(), ties:0, complete:true};
      p.ties+=ties.length;
      for (const t of ties) for (const id of [t.team_1_id,t.team_2_id]) {
        if (!id || !teamIds.has(id)) p.complete=false;
        else p.teams.add(id);
      }
      projects.set(m[1],p);
    }
    const values=[...projects.values()];
    // Project labels must denote independent competition disciplines, rather
    // than incidental stage text. The same safeguard applies to mixed and
    // all-team editions, even if older league fixtures omit some team ties.
    const teamProjectLabel = name => /^(?:(?:男子|女子|混合|公开|青年|少年|职业|业余|元老|专业|全民)(?:[^｜]{0,12})团体(?:公开组|专业组|职业组|业余组|赛|组)?|团体(?:赛|组)?|混双(?:赛|组)?|双人(?:赛|组))$/.test(name);
    const individualProjectLabel = name => /^(?:个人(?:赛|组)?|(?:男子|女子|混合|公开|青年|少年|职业|业余|元老|专业|全民)[^｜]{0,12}(?:个人|单人)[^｜]{0,8}|(?:男子|女子|青年|少年)组)$/.test(name);
    const mixedProjects = projects.size >= 2 && values.some(p => p.ties) && values.some(p => !p.ties)
      && [...projects].every(([name,p])=>p.ties ? teamProjectLabel(name) && p.complete && p.teams.size>=2 : individualProjectLabel(name));
    // A separate all-team project must have verified fixtures and independent
    // team entities. Shared teams in league phases must not become project tabs.
    const used=new Set();
    const independentTeamProjects = projects.size>=2 && [...projects].every(([name,p])=>{
      if (!teamProjectLabel(name) || !p.ties || !p.complete || p.teams.size<2 || [...p.teams].some(id=>used.has(id))) return false;
      p.teams.forEach(id=>used.add(id)); return true;
    });
    return isNationalGames(data, meta)
      || tid === 'bw_t_c9e5d869ca' && (['bw_e_8b86d16e4b','bw_e_6a34180996'].includes(id) || projects.size >= 2)
      || mixedProjects || independentTeamProjects;
  };
  const isYouthAgeGroupEdition = data => {
    const eid = data?.edition?.id;
    if ((data?.tournament?.id || data?.edition?.tournament_id) !== 'ing_youth') return false;
    const groups = new Set((data?.rounds || []).map(r => String(r.round_name || '').match(/^本赛｜([^｜]+)｜/)).filter(Boolean).map(m => m[1]));
    return ['bw_e_4e82e3e75a','ing_youth_12','ing_youth_37'].includes(eid)
      || (groups.has('青年组') && groups.has('少年组'));
  };
  const isTeamCompetition = (data, meta = {}) => !isAsianGamesMultiEvent(data, meta) && !isBeijingMindSportsGames(data, meta) && !isChineseMultiSportEdition(data, meta) && (!!data?.team_competition || meta?.competition_type === 'team'
    || data?.competition_type === 'team' || TEAM_TOURNAMENTS.has(data?.tournament?.id || meta?.tournament_id)
    || WORLD_TEAM_TOURNAMENTS.has(data?.tournament?.id || meta?.tournament_id)
    || /团体|團體|团队|擂台|围甲|圍甲/.test(data?.tournament?.name_zh || meta?.tournament_name || '')
    || (data?.rounds || []).some(r => /(?:^|｜)(?:擂台赛|团体赛个人对局)｜/.test(r.round_name || '')));
  const worldTier = (item = {}, data = null) => {
    const tid = item.tournament_id || item.tournamentId || data?.tournament?.id || '';
    if (WORLD_TEAM_TOURNAMENTS.has(tid) || isTeamCompetition(data || item, item)) return 2;
    return WORLD_CORE_TOURNAMENTS.has(tid) ? 0 : 1;
  };
  const isCoreWorld = (item, data = null) => isWorld(item || {}) && worldTier(item, data) === 0;
  const isStrictEvent = (item = {}, data = null) => {
    const cat = item.category || data?.tournament?.category || 'world';
    if (cat === 'world') return worldTier(item, data) === 0;
    return !isTeamCompetition(data || item, item);
  };
  const SINGLE_GAME_FINALS_RE = /^(?:单局|一局|单番棋|一番棋|单局决胜|一局决胜|一局定胜负|单局决赛|单局（两日制）|单局挑战|单局加赛|单局淘汰|一番胜负|分组淘汰后单局总决赛|bo1)$/;
  function isSingleGameFinal(data, meta = {}) {
    if (isTeamCompetition(data, meta)) return false;
    const finalsType = String(data?.edition?.finals_type || meta?.finals_type || '').trim();
    if (SINGLE_GAME_FINALS_RE.test(finalsType)) return true;
    // 淘汰方式本身不说明决赛局数，继续检查场次和比分。
    if (finalsType && !/^(?:单败淘汰|混双单淘汰|八对淘汰与排位|小组循环后四强淘汰|双败总决赛)$/.test(finalsType)) return false;
    const finalRounds = (data?.rounds || [])
      .filter(r => !isPrelimRound(r) && !isUnclassifiedRound(r) && isFinalRound(r));
    const finalGames = finalRounds.flatMap(r => r.matches || []);
    if (finalGames.length > 1) return false;
    const score = String(data?.edition?.finals_score || meta?.finals_score || '').trim();
    const numeric = /^(\d+)\s*[-：:]\s*(\d+)/.exec(score);
    if (numeric) return Number(numeric[1]) + Number(numeric[2]) === 1 && finalGames.length <= 1;
    return finalGames.length === 1;
  }
  function displayFinalsScore(meta, data = {}) {
    const score = data.edition?.finals_score || meta?.finals_score || '';
    return /^\s*(?:1\s*[-：:]\s*0|0\s*[-：:]\s*1)\s*$/.test(score)
      && isSingleGameFinal(data, meta) ? '' : score;
  }

  const isPublicMode = () => typeof window !== 'undefined' && window.GO_STATS_DATA_MODE === 'public';
  const resultMethod = m => String(m.result_method || '').trim().toLowerCase();
  const resultTokens = (m, pattern) => [m.result_type, m.result_detail].some(value => pattern.test(String(value ?? '').trim()));
  const isNoResult = m => resultMethod(m) !== 'draw' && (resultMethod(m) === 'no_result' ||
    m.match_status === 'no_result' || resultTokens(m, /无胜负|無勝負|无结果|無結果|no result|no_result|^void$/i));
  // A verified ruling can have a historical explanation in parentheses.
  // Standalone draw markers and contradictions still block the winner.
  const isDraw = m => resultMethod(m) === 'draw' || (!isNoResult(m) && [m.result_type, m.result_detail].some(value => {
    const text = String(value ?? '').trim();
    if (resultMethod(m) === 'rule_decision' && m.cn_summary?.decision_basis === 'white_wins' &&
        /^白(?:规则)?胜[（(]平局白胜[）)]$/.test(text)) return false;
    return /和棋|和局|平局|draw|jigo|持碁|^0$/i.test(text);
  }));
  const drawLabel = m => /^(无胜负|無勝負)$/.test(String(m.result_detail || m.result_type || '').trim()) ? '无胜负' : '和棋';
  const isForfeit = m => ['forfeit', 'walkover'].includes(resultMethod(m)) || (
    !['resignation', 'points', 'timeout', 'penalty', 'draw', 'no_result', 'rule_decision'].includes(resultMethod(m)) &&
    resultTokens(m, /弃权|棄權|不战|不戰|不戦|walkover/i));
  const isWalkover = m => resultMethod(m) === 'walkover' || resultTokens(m, /不[战戰戦]|walkover/i);
  const forfeitOutcomeLabel = (m, won) => {
    const walkover = isWalkover(m);
    return won ? (walkover ? '不战胜' : '对手弃权胜') : (walkover ? '不战负' : '弃权负');
  };
  const STATUS_LABELS = {scheduled:'待赛', decided:'有胜负', no_result:'无胜负', pending:'赛果待补'};
  const pendingLabel = () => isPublicMode() ? '待定' : '赛果待补';
  const matchStatus = m => isNoResult(m) ? 'no_result'
    : isDraw(m) || isForfeit(m) || m.winner?.id || m.winner_id || m.match_status === 'decided' ? 'decided'
    : m.match_status === 'scheduled' ? 'scheduled' : 'pending';
  const statusLabel = m => {
    if (m.result_method === 'double_loss') return '双方判负';
    const status = matchStatus(m);
    if (isDraw(m)) return drawLabel(m);
    if (status === 'pending') return pendingLabel();
    return {scheduled: '待赛', decided: '有胜负', no_result: '无胜负'}[status];
  };
  // Old snapshots may contain a winner even when the game is disputed.
  // Do not use the series winner as a substitute for a single game's evidence.
  function conflictingWin(m) {
    if (m.result_format_status === 'color_conflict') return true;
    const method = resultMethod(m);
    if ((method === 'rule_decision' || resultTokens(m, /规则胜|規則勝|同数/)) &&
        (method === 'points' || m.result_unit || String(m.result_margin ?? '').trim() ||
         resultTokens(m, /[子目点]数胜|(?:\d|半|[¼½¾])\s*[子目点點]|[BW]\s*\+\s*\d/i))) return true;
    const winner = m.winner?.id || m.winner_id;
    if (!winner) return false;
    if (isDraw(m) || isNoResult(m) || method === 'double_loss' ||
        ['scheduled', 'pending'].includes(m.match_status) || resultTokens(m, /双方判负|양자패/)) return true;
    const zero = /^(?:(?:执)?[黑白](?:棋|方)?(?:胜)?|[BW]\s*\+\s*)?0+(?:\.0+)?(?:子|目|点)?胜?$/i;
    if (resultTokens(m, zero) || zero.test(String(m.result_margin ?? '').trim())) return true;
    const black = m.black_player?.id || m.black_player_id, white = m.white_player?.id || m.white_player_id;
    if (m.result_type === '平点胜' && winner !== black) return true;
    const first = m.participant_1?.id || m.participant_1_id, second = m.participant_2?.id || m.participant_2_id;
    if (first && second && (first === second || ![first, second].includes(winner))) return true;
    if (black && white) {
      if (black === white || (winner !== black && winner !== white)) return true;
      if (first && second && ![first, second].includes(winner === black ? white : black)) return true;
      if (resultTokens(m, winner === black ? /^[执執]?白|^W\s*\+/i : /^[执執]?黑|^B\s*\+/i)) return true;
    }
    return false;
  }
  const winnerId = m => (!m || conflictingWin(m) || isDraw(m) || resultMethod(m) === 'double_loss' || matchStatus(m) !== 'decided')
    ? ''
    : (m.winner?.id || m.winner_id || m.series_winner_id || '');
  function hasResult(m) {
    const status = matchStatus(m);
    return status !== 'pending' && status !== 'scheduled';
  }
  function matchPlayerOutcomes(players, winner) {
    const known = winner && players.some(p => p?.id === winner);
    return players.map(p => !known || !p?.id ? '' : p.id === winner ? 'winner' : 'loser');
  }
  const resultColor = /^(?:执)?([黑白])(?:棋方|棋|方)?/;
  // 与后端 _win_text 一致。只匹配整个状态词，保留“无胜负”和番棋比分。
  const winStatusMarker = /^有?(?:胜负|勝負)$/;
  function isGenericWin(value) {
    const body = String(value || '').trim().replace(resultColor, '').trim();
    return winStatusMarker.test(body) || /^(?:胜|获胜|胜法未载|—)?$/.test(body);
  }
  function formatAdjudicatedResult(text) {
    const raw = String(text || '').trim();
    const body = raw.replace(resultColor, '').trim();
    if (winStatusMarker.test(body)) return '';
    const cause = /^(?:因)?(?:对手)?(超[时時]|[弃棄][权權]|犯[规規]|[违違][规規]|不[战戰戦])(?:获|獲)?[胜勝]$/.exec(body)?.[1];
    if (!cause) return raw;
    const color = raw.match(resultColor)?.[1] || '';
    if (cause.startsWith('不')) return color + '不战胜';
    return color + '对手' + (cause.startsWith('超') ? '超时' : /[弃棄]/.test(cause) ? '弃权' : '犯规') + '胜';
  }
  function structuredWinText(m) {
    if (m.isSeries || m.isFinalSeries || !(m.winner_id || m.winner?.id)) return '';
    const method = resultMethod(m);
    if (method !== 'rule_decision' && !(method === 'points' && m.cn_summary)) return '';
    const winner = winnerId(m);
    if (!winner) return '';
    const color = winner === (m.black_player?.id || m.black_player_id) ? '黑'
      : winner === (m.white_player?.id || m.white_player_id) ? '白' : '';
    if (method === 'rule_decision') return color + (m.result_type === '平点胜' ? '平点胜' : '规则胜');
    const margin = String(m.result_margin ?? '');
    return m.result_unit === '子' && /^\d+(?:\.\d+)?$/.test(margin) && Number(margin) > 0
      ? color + margin + '子胜' : '';
  }
  function chineseResultLines(m) {
    const s = m?.cn_summary;
    if (!s || m.isSeries || m.isFinalSeries || matchStatus(m) !== 'decided' ||
        conflictingWin(m) || (!m.winner_id && !m.winner?.id && !isDraw(m))) return [];
    const lines = [];
    const valid = value => typeof value === 'string' && /^(?:0|[1-9]\d{0,2})(?:\.\d{1,6})?$/.test(value) && Number(value) <= 361;
    if (valid(s.komi_zi)) lines.push(['本局贴子', '黑贴' + s.komi_zi + '子']);
    const labels = {before: '贴前实数', after: '贴后实数', unknown: '实数（口径待核）', adjusted: '实数（有调整）'};
    const counts = [];
    if (valid(s.black_zi)) counts.push('黑 ' + s.black_zi + ' 子');
    if (valid(s.white_zi)) counts.push('白 ' + s.white_zi + ' 子');
    if (counts.length && Object.hasOwn(labels, s.count_basis)) lines.push([labels[s.count_basis], counts.join(' ／ ')]);
    const ruleWin = resultMethod(m) === 'rule_decision';
    const reason = ruleWin && s.decision_basis;
    if (s.count_basis === 'tie' && !['white_wins', 'first_pass_wins'].includes(reason)) lines.push(['计数结果', '同数']);
    if (reason === 'white_wins') lines.push(['赛会判定', '同数，按规程判白胜']);
    if (reason === 'first_pass_wins') {
      const side = s.first_pass_color === 'B' ? '黑方' : s.first_pass_color === 'W' ? '白方' : '';
      lines.push(['赛会判定', '同数，最先放弃着手者胜']);
      if (side) lines.push(['最先放弃着手', side]);
    }
    if (reason === 'other') lines.push(['赛会判定', '其他规则裁决']);
    return lines;
  }
  function winText(m) {
    const confirmed = structuredWinText(m);
    if (confirmed) return confirmed;
    const detail = String(m.result_detail || '').trim();
    const type = String(m.result_type || '').trim();
    let text = detail || type;
    if (isGenericWin(text)) {
      const color = text.match(resultColor)?.[1] || type.match(resultColor)?.[1] || '';
      const method = resultMethod(m);
      const fallback = isForfeit(m) ? forfeitOutcomeLabel(m, true)
        : ({timeout: '对手超时胜', time: '对手超时胜', penalty: '对手犯规胜'})[method];
      const specific = !isGenericWin(type) ? type : fallback;
      if (specific) text = (resultColor.test(specific) ? '' : color) + specific;
      else if (text) text = color || winnerId(m) ? color + '胜' : '';
    }
    const label = formatAdjudicatedResult(text);
    // 旧记录有时只在结果类型中保留“不战”，两字段与循环圈采用同一判定。
    if (isForfeit(m) && /^(?:对手弃权胜|不战胜|弃权|不战|walkover)$/i.test(label.replace(resultColor, ''))) {
      return (label.match(resultColor)?.[1] || '') + forfeitOutcomeLabel(m, true);
    }
    return label;
  }
  function playerResultDetail(outcome) {
    const detail = String(outcome?.detail || '').trim();
    if (!detail || !['win', 'loss'].includes(outcome?.key)) return detail;
    if (isGenericWin(detail)) return outcome.key === 'loss' ? '负' : '胜';
    const label = formatAdjudicatedResult(detail).replace(resultColor, '').replace(/获胜$/, '胜');
    return outcome.key === 'loss' ? label.replace(/^(?:因)?(?:对手)+/, '').replace(/胜$/, '负') : label;
  }
  function matchResult(m) {
    if (m.result_method === 'double_loss') return '双方判负';
    if (isDraw(m)) return drawLabel(m);
    switch (matchStatus(m)) {
      case 'no_result': return '无胜负';
      case 'scheduled': return '待赛';
      case 'pending': return pendingLabel();
    }
    const detail = m.result_detail;
    const confirmed = structuredWinText(m);
    if (confirmed) return confirmed;
    if (m.series_score && (isGenericWin(detail) || detail === `${m.series_score} 胜出`)) {
      return `${m.series_score} 胜出`;
    }
    return winText(m) || '—';
  }
  const winnerLabel = m => !winnerId(m) ? '' : matchResult(m).replace(resultColor, '').replace(/^—$/, '胜') || '胜';
  const editionPlayers = data => (data.roster || collectPlayers({edition:data})).slice().sort((a,b)=>a.name_zh.localeCompare(b.name_zh,'zh-CN'));
  const isGroupedPlayerLabel = player => /^(?:(?:[韩韓中日台]|韩国|中国|日本|外援)\s*\d+[-－—]\d+|台第[一二三四五六七八九十]+位|日大三冠)$/.test(player?.name_zh || '');
  const hasPlayer = (m, p) => participants(m).some(q => samePlayer(q, p));
  const hasSgf = game => Boolean(game?.sgf?.present || game?.has_sgf);
  function singleGamePresentation(m) {
    // Individual game records can also carry the overall series score. Omit
    // that metadata only from the rendering copy, never from the source record.
    const {isSeries, isFinalSeries, series_score, winner_score, loser_score, player_scores, subgames, ...game} = m;
    if (series_score && /^(?:\d+\s*[-:：]\s*\d+)(?:\s*胜出)?$/.test(String(game.result_detail || '').trim())) {
      game.result_detail = '';
    }
    return game;
  }
  function dateKey(value) {
    const parts = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(value || '').trim());
    if (!parts) return null;
    const [, y, mo, d] = parts.map(Number);
    const date = new Date(Date.UTC(y, mo - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d
      ? `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  }
  function dateLabel(value) {
    return dateKey(value) || String(value || '').trim() || '日期未知';
  }
  // 届次标题的年份：优先取起止日期的年份；起止同年只显示一个年份，跨年显示「起-止」。
  // 日期缺失（只有起日、只有止日或完全未载）时回退到 year 字段，绝不推测未知结束年份。
  function editionYearLabel(edition, fallbackYear) {
    const start = dateKey(edition?.start_date);
    const end = dateKey(edition?.end_date);
    const startYear = start ? Number(start.slice(0, 4)) : null;
    const endYear = end ? Number(end.slice(0, 4)) : null;
    if (startYear && endYear) return startYear === endYear ? `${startYear}` : `${startYear}-${endYear}`;
    const fallback = Number(edition?.year ?? fallbackYear);
    const year = (Number.isFinite(fallback) && fallback > 0 ? fallback : null) || startYear || endYear;
    return year ? String(year) : '';
  }
  // AlphaGo 的每个历史分组单独显示题名；普通赛事保留冠名规则。
  function archiveEditionTitle(edition = {}, meta = {}) {
    if ((edition?.tournament_id || meta.tournament_id) !== 'alphago_archive') return '';
    return String(edition?.sponsor_title || meta.sponsor_title || '').trim();
  }
  // 共享目录但各有正式届号的历史赛事，显示当届全称而非合辑名。
  function numberedArchiveEditionTitle(edition, meta = {}) {
    const series = edition?.tournament_id || meta.tournament_id;
    if (!['cctv', 'jinro', 'mingyueshan_women_invitational', 'kr_ggauction'].includes(series)) return '';
    const title = String(edition?.sponsor_title || meta.sponsor_title || '').trim();
    if (!title || series !== 'cctv') return title;
    // 当届冠名有的仅存杯名，有的已是全称；年份由届次标签统一显示。
    const name = title.replace(/^\d{4}\s*年\s*(?=.+)/, '');
    return /快棋赛$/.test(name) ? name : `${name}中国电视围棋快棋赛`;
  }
  // 可显示已保存的当届全称，但不能用一个赞助商简称覆盖赛事名。
  function editionTournamentTitle(edition, meta = {}) {
    const childTitle = archiveEditionTitle(edition, meta) || numberedArchiveEditionTitle(edition, meta);
    if (childTitle) return childTitle;
    const name = String(meta.tournament_name || '');
    if (isNationalGames({edition}, meta)) return name || '全国运动会围棋比赛';
    const full = String(edition?.sponsor_title || meta.sponsor_title || '').trim();
    if (!name || !full) return name;
    if (full.endsWith(name)) return full;
    const cup = name.indexOf('杯');
    const core = cup >= 0 ? name.slice(cup + 1) : '';
    const isSameEvent = core.length >= 5 && /(围棋|棋赛|团体)/.test(core) && full.endsWith('杯' + core) && full.length > core.length + 1;
    return isSameEvent ? full : name;
  }
  // 已有正式赛季名称优先，不把季号混成届号，也不自行推定历史赛事季号。
  function editionSeasonLabel(edition = {}, meta = {}) {
    const season = /^(\d{4})\s*年?\s*S\s*([1-9]\d*)\s*赛季$/i.exec(String(edition?.sponsor_title || meta.sponsor_title || '').trim());
    return season ? `${season[1]}年S${season[2]}赛季` : '';
  }
  function editionTitle(edition, meta = {}) {
    const number = edition && Object.hasOwn(edition, 'edition_number') ? edition.edition_number : meta.edition_number;
    const year = editionYearLabel(edition, meta.year);
    const period = editionSeasonLabel(edition, meta) || (year ? `${year}年` : '');
    return `${number != null ? `第${number}届 ` : ''}${editionTournamentTitle(edition, meta)}${period ? `（${period}）` : ''}`;
  }
  function editionLabel(edition = {}) {
    const childTitle = archiveEditionTitle(edition);
    if (childTitle) return childTitle;
    const season = editionSeasonLabel(edition);
    if (season) return season;
    return edition.edition_number != null && edition.edition_number !== ''
      ? `第${edition.edition_number}届` : edition.year ? `${edition.year}年` : '—';
  }
  function editionListTitle(edition = {}) {
    const historical = numberedArchiveEditionTitle(edition);
    return archiveEditionTitle(edition) || `${historical || edition.tournament_short || edition.tournament_name || ''} ${editionLabel(edition)}`.trim();
  }
  // 已确认的冠军（个人、团体或分组汇总）优先于预计结束日。
  function editionHasChampion(item) {
    if (!item) return false;
    if (item.champion_id) return true;
    const champion = item.champion;
    if (typeof champion === 'string') return Boolean(champion.trim()) && champion.trim() !== '—';
    return Boolean(champion?.id || champion?.name_zh);
  }
  // 冠军是缺值还是未决必须分开：只有结束日期未到、或无结束日期的当届，才可写“进行中”。
  // 已结束但未录冠军的届次按缺值显示，避免把历史届次标成仍在进行。
  function editionOngoing(item, today) {
    if (!item || editionHasChampion(item)) return false;
    const current = today || new Date().toISOString().slice(0, 10);
    const rawEnd = String(item.end_date || '').trim();
    const end = dateKey(rawEnd) || (/^\d{4}-\d{2}-\d{2}/.test(rawEnd) ? rawEnd.slice(0, 10) : null);
    if (end) return end >= current;
    const year = Number(item.year);
    return Number.isFinite(year) && year >= Number(current.slice(0, 4));
  }
  function editionChampionText(item, today) {
    if (editionHasChampion(item)) return regionDisplayText(typeof item.champion === 'string' ? item.champion : item.champion?.name_zh) || '—';
    return editionOngoing(item, today) ? '进行中 · 冠军待定' : '—';
  }
  function isMainOngoing(item, allData, today = new Date().toISOString().slice(0, 10)) {
    if (!editionOngoing(item, today)) return false;
    const start = dateKey(item.start_date);
    if (start ? start > today : Number(item.year) > Number(today.slice(0, 4))) return false;
    if (typeof item.has_main_stage === 'boolean') return item.has_main_stage;
    const data = allData?.[item.id];
    if (!data) return false;
    const ties = data.team_competition?.ties || [];
    return Boolean(data.league_rankings?.length) || (data.rounds || []).some(round =>
      round.round_name?.trim() && !isPrelimRound(round) && !isUnclassifiedRound(round) &&
      (/^本赛\s*[｜|]/.test(round.round_name.trim()) || !/初赛|复赛|资格/.test(round.round_name)) &&
      (round.matches?.length || ties.some(tie => tie.round_id === round.id)));
  }
  // 预选/复赛/资格赛等前置阶段在正赛前数月举行属正常口径，不按届次日期判冲突。
  // 初赛、选拔赛（含韩文 선발）与预选同属前置阶段；只影响日期归属判断，
  // 不改变 isPrelimRound 的赛段归类。
  function isPrelimRoundName(name) { return isPrelimRound({round_name: name}); }
  function prelimRoundIds(edition) {
    const ids = new Set();
    for (const round of edition?.rounds || []) if (isPrelimRoundName(round.round_name)) ids.add(round.id);
    return ids;
  }
  function dateConflict(m, edition, prelimIds) {
    if (/_pq_/.test(m.round_id || '') || /_pq_/.test(m.id || '')) return false;
    if (prelimIds && prelimIds.has(m.round_id)) return false;
    const d = dateKey(m.date), start = dateKey(edition.start_date), end = dateKey(edition.end_date);
    return !!d && ((start && d < start) || (end && d > end));
  }
  // 详情视图直接给“届次对象”（含 rounds）时用这个包装，自动带上预选轮次集合。
  // 待核/未载赛段的日期不能按届次起止判冲突：该赛段本身尚未定性，日期异常
  // 属于赛段归属问题，由占位/待核错误码承担，避免同一资料被重复判成跨届。
  function dateConflictInEdition(m, edition, prelimIds) {
    if (!listedMatch(m)) return false; // 已归档的错误来源日期仅作历史证据。
    const view = edition?.edition ? edition : null;
    if (view) {
      const round = (view.rounds || []).find(item => item.id === m.round_id);
      if (round && (isUnclassifiedRound(round) || isVagueRound(round) || isSideEventRound(round))) return false;
    }
    const core = view ? view.edition : edition;
    return dateConflict(m, core, prelimIds || (view ? prelimRoundIds(view) : null));
  }
  // Never promote a disputed single game via a previously stored series score.
  // Preserve the source object for the match editor and evidence display.
  function bracketGame(m) {
    return conflictingWin(m) ? {...m, winner: {}, winner_id: null, series_winner_id: null,
      series_score: null, next_match_id: null, result_detail: '赛果待核'} : m;
  }
  function aggregateSeries(round, finalId) {
    const matches = round?.matches || [];
    if (matches.length <= 2 && !matches.some(conflictingWin)) {
      if (matches.some(m => m.series_score)) {
        return [...matches].map(m => {
          if (!m.series_score) return m;
          const numeric = /^(\d+)-(\d+)$/.exec(m.series_score || '');
          const winnerScore = numeric ? numeric[1] : '—';
          const loserScore = numeric ? numeric[2] : '—';
          return {
            ...m,
            isSeries: true,
            winner_score: winnerScore,
            loser_score: loserScore,
            result_detail: numeric ? `${m.series_score} 胜出` : (m.result_detail || `${m.series_score} 胜出`),
            tooltip: m.tooltip || `${/挑战者决定战|挑戦者決定戦/.test(round?.round_name || '') ? '挑战者决定战' : '半决赛番棋'} (${m.series_score})${!isPublicMode() && m.result_note ? ' · ' + m.result_note : ''}`
          };
        });
      }
      if (matches.length < 2) return matches;
    }
    const pairs = new Map();
    for (const m of matches) {
      const [a, b] = participants(m);
      if (!a.id || !b.id) return matches.map(bracketGame);
      const key = [a.id, b.id].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, {a, b, games: []});
      pairs.get(key).games.push(m);
    }
    // A partial semifinal can have just one pair. Two ordinary single games
    // remain separate; unrelated multi-pair rounds must never be collapsed.
    if (pairs.size > 2 || ![...pairs.values()].some(p => p.games.length > 1)) return matches.map(bracketGame);
    return [...pairs.values()].map((pair, i) => {
      if (pair.games.length === 1) return bracketGame(pair.games[0]);
      const games = orderSeriesGames(pair.games, round);
      const valid = games.filter(g => !conflictingWin(g));
      const conflict = valid.length !== games.length;
      const aWins = valid.filter(g => samePlayer(g.winner, pair.a)).length;
      const bWins = valid.filter(g => samePlayer(g.winner, pair.b)).length;
      const declared = !conflict && (round.series_winner_id || games.find(g => g.series_winner_id)?.series_winner_id);
      const declaredWinner = [pair.a, pair.b].find(p => p.id === declared);
      const complete = aWins + bWins === games.length && aWins !== bWins;
      const winner = declaredWinner || (complete ? (aWins > bWins ? pair.a : pair.b) : {});
      const subgames = effectiveSeriesGames(games, winner);
      const first = samePlayer(winner, pair.b) ? pair.b : pair.a;
      const second = samePlayer(first, pair.a) ? pair.b : pair.a;
      const declaredScore = !conflict && (round.series_score || games.find(g => g.series_score)?.series_score);
      const calculatedScore = complete ? `${Math.max(aWins, bWins)}-${Math.min(aWins, bWins)}` : '赛果待核';
      const score = declaredScore || calculatedScore;
      const numeric = /^(\d+)-(\d+)$/.exec(score);
      // 挑战者决定战与半决赛都用番棋聚合，但编号和提示不能混用。
      const decider = /挑战者决定战|挑战者決定戰|挑戦者決定戦|冠军决定战|冠軍決定戰/.test(round?.round_name || '');
      const drawOrder = games.map(g => g?.draw_order).find(v => Number.isInteger(Number(v)) && Number(v) > 0) ?? null;
      return {
        id: `${round.id}_series_${i + 1}`, bracket_code: `${decider ? 'CF' : 'SF'}-${i + 1}`, isSeries: true,
        draw_order: drawOrder, match_number: games[0]?.match_number ?? null,
        black_player: first, white_player: second, winner,
        winner_score: numeric ? numeric[1] : '—', loser_score: numeric ? numeric[2] : '—',
        series_score: score, result_detail: numeric ? `${score} 胜出` : score,
        player_scores: numeric && winner.id ? [numeric[1], numeric[2]]
          : samePlayer(first, pair.a) ? [aWins, bWins] : [bWins, aWins],
        date: subgames[0].date === subgames.at(-1).date ? dateLabel(subgames[0].date)
          : `${dateLabel(subgames[0].date)} ～ ${dateLabel(subgames.at(-1).date)}`,
        next_match_id: winner.id ? finalId : '', subgames,
        tooltip: `${decider ? '挑战者决定战' : '半决赛番棋'} (${score})${round?.series_advantage_note ? ' · ' + round.series_advantage_note : ''}${round?.date_range ? ' · ' + round.date_range : ''}\n` +
          subgames.map((g, k) => `${seriesGameLabel(g, k)} (${dateLabel(g.date)}): ${g.winner?.name_zh || '胜者待定'} · ${matchResult(singleGamePresentation(g))}`).join('\n')
      };
    });
  }
  // 番棋已决出胜者时，尚未进行且不改写已定赛果的赛程占位局（scheduled）不再显示为待赛/省略号。
  function effectiveSeriesGames(games, winner) {
    const list = games || [];
    if (!winner?.id || !list.some(g => matchStatus(g) !== 'scheduled')) return list;
    return list.filter(g => matchStatus(g) !== 'scheduled');
  }
  // Presentation-only summary. Keep the original games (and their result status)
  // intact; an edition's declared score may also contain preserved annotations.
  function finalSeries(round, data) {
    const games = round.matches || [];
    if (!games.length) return null;
    if (games.length === 1) return bracketGame(games[0]);
    const [a, b] = participants(games[0]);
    if (!a.id || !b.id || !games.every(g => {
      const ids = participants(g).map(p => p.id);
      return ids.includes(a.id) && ids.includes(b.id);
    })) return null;
    const ordered = orderSeriesGames(games, round);
    const valid = games.filter(g => !conflictingWin(g));
    const conflict = valid.length !== games.length;
    const declared = games.find(g => g.series_winner_id)?.series_winner_id;
    const winner = !conflict && [a, b].find(p => p.id === (declared || data.champion?.id)) || {};
    const subgames = effectiveSeriesGames(ordered, winner);
    const first = samePlayer(winner, b) ? b : a, second = samePlayer(first, a) ? b : a;
    const wins = p => valid.filter(g => samePlayer(g.winner, p)).length;
    const score = conflict ? '赛果待核' : data.edition?.finals_score || games.find(g => g.series_score)?.series_score || `${wins(first)}-${wins(second)}`;
    const numeric = /^(\d+)\s*[-：:]\s*(\d+)/.exec(score);
    // A series node has one stable identity: the explicitly linked leg, or the first chronological game.
    // Raw API ordering is not chronological and must not disconnect the semifinal feeders.
    const gameIds = new Set(games.map(game => game.id));
    const incomingIds = new Set((data.rounds || []).flatMap(r => r.matches || [])
      .filter(game => !gameIds.has(game.id) && gameIds.has(game.next_match_id)).map(game => game.next_match_id));
    const anchor = incomingIds.size === 1 ? incomingIds.values().next().value : ordered[0].id;
    return {id: anchor, round_id: round.id, bracket_code: 'FINAL', isSeries: true, isFinalSeries: true,
      participant_1: first, participant_2: second, winner, series_score: score,
      player_scores: numeric && winner.id ? [numeric[1], numeric[2]] : [wins(first), wins(second)],
      date: round.date_range || subgames[0].date, subgames,
      result_detail: winner.id ? `${score} 胜出` : score};
  }
  function seriesOutcomes(m) {
    const first = participants(m)[0];
    const winner = m?.winner?.id ? m.winner : (m?.series_winner_id ? {id: m.series_winner_id} : null);
    return effectiveSeriesGames(orderSeriesGames(m?.subgames), winner).map((g, i) => {
      const status = matchStatus(g);
      const won = samePlayer(g.winner, first);
      const disputed = conflictingWin(g);
      const known = participants(g).some(p => samePlayer(p, first)) && participants(g).some(p => samePlayer(p, g.winner));
      const label = disputed ? '赛果待核' : isDraw(g) || status === 'no_result' ? matchResult(g) : status === 'scheduled' ? '待赛'
        : status === 'decided' && known ? (won ? '胜' : '负') : pendingLabel();
      const symbol = disputed ? '?' : label === '和棋' ? '和' : label === '无胜负' ? '—' : status === 'scheduled' ? '…'
        : status === 'decided' && known ? (won ? '○' : '×') : '?';
      const dateStr = dateKey(g.date);
      const dateNote = dateStr ? ` (${dateStr})` : '';
      return {symbol, date: dateStr, label: `${seriesGameLabel(g, i)}${dateNote}：${first.name_zh || '先列棋手'}${label}`, game: g};
    });
  }
  // 导入的对局把来源编号写进 bracket_code（SRC-<来源编号>）用于溯源，它不是给人看的编排名；
  // 逐局卡片使用签表中的明确局号，缺少局号时按展示顺序补充。
  const INTERNAL_BRACKET_CODE = /^(?:SRC-|SLOT-)/i;
  function labelledSeriesOrdinal(value) {
    const text = String(value || '').normalize('NFKC').replace(/第\s*([0-9]+)\s*[/／]\s*[0-9]+\s*局/g, '第$1局')
      .replace(/第\s*([0-9〇零一二两兩三四五六七八九十]+)\s*[戦戰]/g, '第$1局').replace(/兩/g, '两');
    return roundGamePosition(text)[1];
  }
  function seriesGameOrdinal(game, roundName = '') {
    const code = String(game?.bracket_code || '').trim();
    const explicitCode = /^(?:(?:FOX-\d+|SF|CF|FINAL)-\d+-G|(?:GAME|G)-)0*([1-9]\d*)$/i.exec(code);
    const named = roundName || game?.round_name || '';
    const titleLeg = /挑[战戰戦](?:[赛賽])?\s*([1-9]\d?)\s*(?:[局戦戰])?\s*$/.exec(named);
    return labelledSeriesOrdinal(named) || Number(game?.series_game_ordinal) ||
      labelledSeriesOrdinal(game?.sourceGameLabel) || labelledSeriesOrdinal(code) ||
      Number(titleLeg?.[1]) || Number(explicitCode?.[1]) || 0;
  }
  // 2000年纵横年度表第4页只有中国队的三场明载第1到8台。
  // 其余三场及次年大宝杯全届仅记场内次序。
  const FIRST_STARS_BOARDS = new Set([
    'bw_m_228486','bw_m_228487','bw_m_228488','bw_m_228489','bw_m_228490','bw_m_228491','bw_m_228492','bw_m_228493',
    'bw_m_228469','bw_m_228470','bw_m_228471','bw_m_228472','bw_m_228473','bw_m_228474','bw_m_228475','bw_m_228476',
    'bw_m_228434','bw_m_228435','bw_m_228436','bw_m_228437','bw_m_228438','bw_m_228439','bw_m_228440','bw_m_228441'
  ]);
  // 第3届乐天杯首场只知行序。第二场六局有台号，另一局的台号留缺。
  const LOTTE3_FIRST = new Set([
    'pro_m_3c54a655c5d05bab','pro_m_51ba7dd3f2361c6b','pro_m_216fa41ed12ae104','pro_m_3cd51ee570e46a45',
    'pro_m_3a1acc1561a03296','pro_m_26bbcf8bf3440288','pro_m_f64473da0ad604a3'
  ]);
  // 成绩表按同一方的棋手排列，行号不是台次。
  const unnumberedExchanges = new Set([
    'bw_e_7d098b119a', 'bw_e_48a71054f9', 'bw_e_a40bca48f1', 'bw_e_dc6be2ec5a',
    'bw_e_27e850b098', 'bw_e_9decf3adef', 'bw_e_2eae6734f8', 'bw_e_3cdffb499b',
    'bw_e_a4ac71fc6d', 'bw_e_25e8716dc8', 'bw_e_8381cc31b7', 'bw_e_c2a14b2f8b',
    'bw_e_502124c28e', 'bw_e_9f6feb10bd', 'bw_e_4828f18933', 'cn_jp_exchange_16', 'bw_e_5cf3e6cd7b'
  ]);
  const isUnnumberedExchange = edition => unnumberedExchanges.has(edition?.id);

  function teamBoardUnit(edition, game) {
    if (isUnnumberedExchange(edition) && game?.displayOrder && !game.board_number) return '';
    if (edition?.id === 'zh_kr_young_03') return [
      'pro_m_665307c1bbdd0c2d', 'pro_m_2d680bd538d7fb77', 'bw_m_192110',
      'pro_m_cf89d957d81eca56', 'pro_m_7ac09ed78747c975',
    ].includes(game?.id) ? '台' : '';
    if (edition?.id === 'zh_kr_women_young_02') return ['bw_m_190002', 'bw_m_190006'].includes(game?.id) ? '台' : '';
    if (edition?.id === 'lotte_kr_cn_03' && LOTTE3_FIRST.has(game?.id)) return '';
    if (edition?.id === 'bw_e_c5b93976b6') return FIRST_STARS_BOARDS.has(game?.id) ? '台' : '';
    if (['bw_e_e91c42c3f5', 'bw_e_f3b5652ebc', 'bw_e_d71d9ad461', 'bw_e_fc4d96b92d', 'bw_e_46c0111b9c', 'zh_kr_young_02', 'bw_e_0b42452682', 'lotte_kr_cn_01', 'lotte_kr_cn_02', 'lotte_kr_cn_04'].includes(edition?.id)) return '';
    return edition?.id === 'bw_e_6713437973' ? '局' : '台';
  }
  // 目录只用明确的局次或台次，不用签表位置、流水号或分页顺序补号。
  function matchListGameLabel(game, roundName, edition, boardNumber = game.board_number) {
    // 单台擂台赛的每局都可能记为第 1 台。
    const ordinal = labelledSeriesOrdinal(game.display_round) || seriesGameOrdinal(game, roundName);
    if (Number.isSafeInteger(ordinal) && ordinal > 0) return `第${ordinal}局`;
    const board = Number(boardNumber);
    if (Number.isSafeInteger(board) && board > 0 && !/擂台/.test(edition?.finals_type)) {
      const unit = teamBoardUnit(edition, game);
      return unit ? `第${board}${unit}` : '—';
    }
    const final = /^FINAL-0*([1-9]\d*)$/i.exec(game.bracket_code || '');
    const limit = {三番棋: 3, 五番棋: 5, 七番棋: 7}[edition?.finals_type];
    if (final && Number(final[1]) <= limit) return `第${final[1]}局`;
    return '—';
  }
  function seriesDateKey(value) {
    const exact = dateKey(value);
    if (exact) return exact;
    const partial = /^(\d{4})(?:-(\d{1,2}))?$/.exec(String(value || '').trim());
    if (!partial) return null;
    if (!partial[2]) return partial[1] + '-12-31';
    const month = Number(partial[2]);
    if (month < 1 || month > 12) return null;
    const last = new Date(Date.UTC(Number(partial[1]), month, 0)).getUTCDate();
    return partial[1] + '-' + String(month).padStart(2, '0') + '-' + last;
  }
  function compareSeriesDays(a, b) {
    return Number(!a) - Number(!b) || (a || '').localeCompare(b || '');
  }
  function orderSeriesGames(games = [], round) {
    const names = new Map((round?.source_rounds || []).flatMap(source =>
      (source.matches || []).map(game => [game.id, source.round_name])));
    const ordered = games.map(game => {
      const ordinal = seriesGameOrdinal(game, names.get(game.id) || round?.round_name);
      // Decorate presentation only when a source round, rather than the game, states the number.
      return {game: ordinal && ordinal !== seriesGameOrdinal(game)
        ? {...game, series_game_ordinal: ordinal} : game,
        ordinal, date: seriesDateKey(game.date)};
    }).sort((a, b) => compareSeriesDays(a.date, b.date));
    // Establish the positions of unnumbered games by date, then respect explicit
    // ordinals among the remaining positions. Unknown/same dates retain input order.
    const numbered = ordered.filter(row => row.ordinal).sort((a, b) => a.ordinal - b.ordinal);
    let i = 0;
    return ordered.map(row => (row.ordinal ? numbered[i++] : row).game);
  }
  function seriesGameLabel(game, index) {
    const code = String(game?.bracket_code || '').trim();
    const ordinal = seriesGameOrdinal(game);
    if (ordinal) return '第' + ordinal + '局';
    return !code || INTERNAL_BRACKET_CODE.test(code) ? `第${index + 1}局` : code;
  }
  const PRELIM_STAGE_PREFIX = /^预选(?:赛)?(?:[\/／]复赛)?[｜|]/;
  // 人数是赛段资料，不作为轮次名称的一部分展示。
  function hideRoundParticipantCount(name) {
    return String(name || '').replace(/\s*(?:（\s*[0-9０-９一二三四五六七八九十百千]+\s*人\s*）|\(\s*[0-9０-９一二三四五六七八九十百千]+\s*人\s*\))\s*$/, '').trim();
  }
  function participantDisplayName(player) {
    const name = String(player?.name_zh || '');
    if (player?.id) return name;
    const feeder = /^(.*?)(第[0-9０-９一二三四五六七八九十百千]+(?:局|场)\s*(?:胜者|负者|败者))$/.exec(name);
    return feeder ? hideRoundParticipantCount(feeder[1]) + feeder[2] : name;
  }
  // Display vocabulary only. Keep source labels unchanged for the route model,
  // business numbering, historical references, and manual edits.
  const JP_NON_DOMESTIC = new Set(['jp_kr_exchange', 'jp_kr_tv_speed',
    'jp_kr_kansai_exchange', 'jp_kr_top_match', 'jp_kr_young_match']);
  // Historical domestic events imported before Japanese IDs were standardized.
  // Cross-border competitions and the small-event compilation are excluded.
  const JP_LEGACY_DOMESTIC = new Set([
    'bw_t_0401559c57', 'bw_t_094fb31764', 'bw_t_129a4a33a4', 'bw_t_15360e19bb', 'bw_t_38b4454c2c',
    'bw_t_4e9fed9ba0', 'bw_t_5174975892', 'bw_t_51874374bf', 'bw_t_520d4ee098', 'bw_t_5c8d302691',
    'bw_t_6420d3844a', 'bw_t_77dd71abb7', 'bw_t_817cff85e6', 'bw_t_81f4c47aa2', 'bw_t_88eda7323c', 'bw_t_9137a90d94',
    'bw_t_955e183166', 'bw_t_a8d47e069f', 'bw_t_a9401174ba', 'bw_t_a98c1612f8', 'bw_t_af327a2e9d',
    'bw_t_b10a38a5a4', 'bw_t_b2c7e78dd2', 'bw_t_b4b638dd8a', 'bw_t_b66952fc18', 'bw_t_b775e0f89c',
    'bw_t_b84817fbbd', 'bw_t_c1be66dbd1', 'bw_t_c48f7f3a6b', 'bw_t_c7239ed126', 'bw_t_c901a921ea',
    'bw_t_d1823b54ed', 'bw_t_d300db59d4', 'bw_t_d335a27ef7', 'bw_t_d3fa8f5614', 'bw_t_d895a7efcc',
    'bw_t_d98acab937', 'bw_t_e5af4724a6', 'bw_t_e9c74424c7', 'bw_t_f2cdf6ef8e', 'bw_t_f99e58cb5f',
  ]);
  const JP_TITLE_CHALLENGE = new Set(['jp_kisei', 'jp_meijin', 'jp_honinbo', 'jp_oza',
    'jp_tengen', 'jp_gosei', 'jp_jyudan', 'jp_fhoninbo', 'jp_fkisei', 'jp_fmeijin', 'jp_aidu', 'jp_okan', 'bw_t_129a4a33a4']);
  const JP_MAIN_STEPS = {
    jp_oza: ['16强', '8强', '半决赛'],
    jp_kiriyama: ['16强', '8强', '半决赛'],
    jp_fkisei: ['16强', '8强', '半决赛'],
    jp_nec: ['16强', '8强', '半决赛'],
    jp_masters: ['16强', '8强', '半决赛'],
    jp_okage: ['16强', '8强', '半决赛'],
    jp_shinjin: ['32强', '16强', '8强', '半决赛'],
    jp_tengen: ['32强', '16强', '8强', '半决赛'],
    // 50-person NHK draw: 18 first-round games and 14 byes. Earlier
    // partial/historical containers are not estimated from record counts.
    jp_nhk: ['50强', '32强', '16强', '8强', '半决赛'],
    jp_gosei: [null, '16强', '8强', '半决赛'],
  };
  const JP_CHALLENGE_TITLE_IDS = new Set([
    'jp_kisei', 'jp_meijin', 'jp_oza', 'jp_tengen', 'jp_gosei', 'jp_jyudan',
    'jp_fhoninbo', 'jp_fmeijin', 'jp_fkisei', 'jp_aidu',
  ]);
  const JP_CHALLENGE_START_EDITION = Object.freeze({
    jp_oza: 16, jp_honinbo: 2, jp_jyudan: 2, jp_tengen: 2, jp_gosei: 2,
    jp_kisei: 2, jp_meijin: 2, jp_fhoninbo: 2, jp_fkisei: 2, jp_fmeijin: 2,
    jp_aidu: 4,
  });
  const STAGE_PHASES = Object.freeze(['main', 'prelim', 'side', 'exhibition', 'unclassified']);
  const STAGE_ROLES = Object.freeze([
    'normal', 'final', 'title_challenge', 'challenger_decider', 'third_place', 'qualifier_final', 'tiebreak',
  ]);
  const STAGE_KIND_LABELS = Object.freeze({
    knockout: '单败淘汰',
    double_elim: '双败／败者复活',
    ladder: '阶梯淘汰',
    playoff_knockout: '决胜淘汰',
    final: '决赛',
    title_challenge: '头衔挑战赛',
    challenger_decider: '挑战者决定战',
    third_place: '季军／三四名战',
    round_robin: '循环赛／循环圈',
    group_stage: '分组赛',
    swiss: '积分赛',
    promotion_league: '升段积分赛',
    league_regular: '常规赛',
    league_playoff: '季后赛／总决赛',
    relegation: '保级／升降级赛',
    team_match: '团体对抗',
    relay: '擂台赛',
    prelim_regional: '地区预选',
    prelim_open: '统合／综合预选',
    prelim_tiered: '分级预选',
    prelim_rep: '复赛／本选',
    prelim_qualifier: '资格决定战',
    placement: '排位／名次赛',
    tiebreak: '加赛／重赛',
    side_event: '附设／特别赛',
    exhibition: '热身／表演',
    compilation_event: '汇编赛事条目',
    historical_empty: '历史空索引',
    flow_serial: '流水号待核',
    pending_container: '待核／日期容器',
  });
  const STAGE_CHAR_MAP = Object.freeze({
    '決': '决', '賽': '赛', '勝': '胜', '負': '负', '準': '准', '戰': '战', '戦': '战',
    '輪': '轮', '復': '复', '點': '点', '級': '级', '強': '强', '選': '选', '預': '预',
    '予': '预', '優': '优', '圍': '围', '敗': '败', '雙': '双', '龍': '龙', '場': '场',
    '會': '会', '長': '长', '門': '门', '總': '总', '數': '数', '單': '单', '區': '区',
    '東': '东', '廣': '广', '興': '兴', '島': '岛', '體': '体', '歲': '岁', '縣': '县',
    '蘇': '苏', '陽': '阳', '灣': '湾', '組': '组', '隊': '队', '團': '团', '國': '国',
    '華': '华', '臺': '台', '韓': '韩', '聯': '联', '環': '环', '對': '对', '際': '际',
    '亞': '亚', '軍': '军', '頭': '头', '銜': '衔', '殘': '残', '開': '开', '紀': '纪',
    '親': '亲', '誼': '谊', '熱': '热', '備': '备', '訓': '训', '練': '练', '習': '习',
    '墊': '垫', '時': '时', '暫': '暂', '歸': '归', '類': '类', '載': '载', '錄': '录',
    '歷': '历', '無': '无',
  });
  const STAGE_EXHIBITION_RE = /热身赛|熱身賽|备战赛|備戰賽|表演赛|表演賽|赛外|賽外|训练赛|訓練賽|非正式|垫场赛|墊場賽|エキシビション|親善対局|イベント[ ]?대국|시범[ ]?대국|연습[ ]?대국|비공식/;
  const STAGE_DISPLAY_SKIP_RE = /待核|未载|未定|待归类|史料归档|历史索引|弘通补录|补录|其他对局|已并入/;
  const STAGE_FLOW_SERIAL_RE = /^(?:本赛|本战|本戦)[｜|]?第\s*[0-9〇零一二两兩三四五六七八九十]+\s*局$/;
  const STAGE_CHALLENGE_TITLE_NAME_RE = /(?:头衔)?挑战赛|冠军挑战赛|挑戦手合|挑战手合/;
  const STAGE_CHALLENGER_DECIDER_RE = /(?:挑战者|挑戰者|挑戦者).*(?:决定|決定|决赛|決勝)|(?:挑战者|挑戰者|挑戦者)決定戦/;
  const STAGE_CHALLENGER_LEAGUE_RE = /(?:挑战者|挑戰者|挑戦者)(?:决定|決定)?循环|挑戦者リーグ/;
  const STAGE_THIRD_PLACE_RE = /三四名|季军|季軍|铜牌赛|銅牌賽|三、四名/;
  const STAGE_QUARTER_RE = /準々決勝|准々决胜|四分之一决赛|1\/4决赛/;
  const STAGE_SEMI_RE = /半[决決]赛|準決勝|准决胜|准决赛/;
  const STAGE_FINAL_EXCLUDE_EXACT_TOURNAMENT_RE = /总决赛.*(?:积分编排|积分赛)/;
  const STAGE_FINAL_EXCLUDE_RE = /半|準|准|季|三四|四分之一|1\/4|小组|循环|循環|积分编排|积分赛|瑞士|常规赛|季后赛|保级|升降级|胜者|败者|勝者|敗者|胜部|败部|勝部|敗部|挑战者|挑戰者|挑戦者|总决赛[｜|]?积分/;
  const STAGE_COMPACT_EVENT_PREFIX_RE = /^第[\d一二三四五六七八九十百]+届.+?(?:杯|赛|战)(?=(?:(?:[男女]子|小|胜者|败者|[A-Z])组)?(?:(?:\d+|[一二三四五六七八九十百]+)强|半决赛|决赛)(?:第[\d一二三四五六七八九十/]+局)?$)/;

  const isExhibitionRound = roundOrName => {
    const text = typeof roundOrName === 'string' ? roundOrName : (roundOrName?.round_name || '');
    return STAGE_EXHIBITION_RE.test(text || '');
  };
  const normalizeStageSeparators = text => String(text || '').split(/\s*[｜|]\s*/).map(p => p.trim()).filter(Boolean).join('｜');
  const normalizeStageParens = text => String(text || '').replace(/\(([^\n()]*)\)/g, '（$1）');
  const translateStageChars = text => String(text || '').replace(/[\s\S]/g, ch => STAGE_CHAR_MAP[ch] || ch);
  const convertCnRoundNum = text => String(text || '').replace(/第([一二三四五六七八九十]+)(轮|局)/g, (_m, n, unit) => {
    const num = parseStageIndex(n);
    return num > 0 ? `第${num}${unit}` : _m;
  });
  function isJapaneseDomestic(tournamentId = '', editionId = '') {
    const eid = String(editionId || '');
    const tid = tournamentId || (/^(jp_.+)_\d+$/.exec(eid)?.[1] ?? '');
    const ok = (tid.startsWith('jp_') || tid === 'senko_teen_women' || JP_LEGACY_DOMESTIC.has(tid))
      && !JP_NON_DOMESTIC.has(tid);
    return {ok, tid};
  }
  function japanEditionNumber(tid, editionId, editionNumber = null) {
    if (editionNumber !== null && editionNumber !== undefined && /^\d+$/.test(String(editionNumber))) {
      return Number(editionNumber);
    }
    const prefix = tid + '_';
    const str = String(editionId || '');
    return str.startsWith(prefix) && /^\d+$/.test(str.slice(prefix.length))
      ? Number(str.slice(prefix.length)) : 0;
  }
  function japaneseStageLabel(roundName, tournamentId = '', editionId = '') {
    const original = String(roundName || '').trim();
    const eid = String(editionId || '');
    const tid = tournamentId || (/^(jp_.+)_\d+$/.exec(eid)?.[1] ?? '');
    if (!(tid.startsWith('jp_') || tid === 'senko_teen_women' || JP_LEGACY_DOMESTIC.has(tid)) || JP_NON_DOMESTIC.has(tid)
        || !original || /待核|未载|未定|待归类|史料归档|历史索引|弘通补录|其他对局/.test(original)) return original;
    const edition = japanEditionNumber(tid, eid);
    const separators = /\s*[｜|]\s*/;
    let label = original.normalize('NFKC').split(separators).filter(Boolean).join('｜')
      .replace(/決\s+勝/g, '決勝')
      .replace(/第\s*([0-9一二三四五六七八九十]+)\s*局/g, '第$1局')
      .replace(/最終予選/g, '最终预选')
      .replace(/ファーストトーナメント予選|(?:FT予選|FT预选|预选FT|预选\(FT\))/gi, 'FT预选')
      .replace(/予選|予戦(?=[A-D])/g, '预选')
      .replace(/挑戦者決定トーナメント(?:戦)?/g, '挑战者决定淘汰赛')
      .replace(/挑[戦戰]者決定[戦戰]/g, '挑战者决定战')
      .replace(/挑[戦戰]者決定循[環环]圈[戦戰]?|挑战者决定循环圈(?:赛|戦)?/g, '挑战者循环赛')
      .replace(/(?:優勝決定|決勝)トーナメント戦?/g, '决胜淘汰赛')
      .replace(/本[戦战](?:トーナメント戦?)?|^トーナメント(?:表|戦)?(?=｜)/g, '本赛')
      .replace(/^本赛(?:｜本赛)+(?=｜|$)/, '本赛')
      .replace(/^(本赛)(?=第|首轮|入围赛|循环赛|胜者组|败者组|\d+强|八强|半决赛|决赛|挑战者)/, '$1｜')
      .replace(/敗者復活戦|败者复活赛|敗者組/g, '败者组')
      .replace(/勝者組/g, '胜者组')
      .replace(/準々決勝|八強(?:赛|戦|战)?|八强(?:赛|戦|战)?|四分之一决赛/g, '8强')
      .replace(/準決勝/g, '半决赛')
      .replace(/決勝戦?/g, '决赛')
      .replace(/無勝負/g, '无胜负')
      .replace(/決定[戦戰]/g, '决定战')
      .replace(/([A-D]\d*)リーグ/g, '$1循环赛')
      .replace(/リーグ戦/g, '循环赛')
      .replace(/第\s*(\d+)\s*組/g, '第$1组')
      .replace(/(^|[｜・])\s*([0-9一二三四五六七八九十]+)\s*回[戦戰](?=｜|$|[(（])/g,
        (_whole, sep, n) => sep + '第' + (parseStageIndex(n) || n) + '轮')
      .replace(/^(预选\/复赛)(?:｜预选(?:赛)?)*(?=｜|$)/, '预选')
      .replace(/^预选赛(?=｜|$)/, '预选')
      .replace(/^预选｜本赛0回戦$/, '预选｜本赛入围赛')
      .replace(/^预选(?:｜预选(?:赛)?)+(?=｜|$)/, '预选');
    // A/B/C is a tier label, not a numbering translation. FT is its
    // own qualifier and one never infers an A/B/C stage from its ordinal.
    label = label.replace(/^预选｜预选([A-D](?:・[A-D])+)(?=｜.*预选[A-D](?:｜|$))/, '预选')
      .replace(/^预选｜(预选[A-D])｜\1(?=｜|$)/, '预选｜$1');
    if (/^(?:最终预选|FT预选|[一二三四]次预选|预选[A-D])(?:｜|$)/.test(label)) label = '预选｜' + label;
    if (label === '预选｜预选') label = '预选';
    if (/^预选｜/.test(label)) {
      label = label.replace(/｜(?:本赛出场|本赛进出|本賽出場|本赛资格决定战|本赛出场决定|本赛入围决定战)(?=｜|$)/g, '｜资格决定战')
        .replace(/(?:本赛進出|本赛出場)(?=｜|$)/g, '资格决定战');
      if (/｜决赛$/.test(label)) label = label.replace(/｜决赛$/, '｜资格决定战');
      label = label.replace(/(预选[A-D])(?=资格决定战)/, '$1｜');
    }
    label = label.replace(/関西総本部/g, '关西总本部').replace(/女流アマ/g, '女子业余').replace(/プレーオフ/g, '加赛').replace(/変則/g, '变则');
    label = label.replace(/^本赛｜(胜者组|败者组)(?=第|半决赛|8强|决赛)/, '本赛｜$1｜');
    label = convertCnRoundNum(label);
    // The unqualified historical caption “循环圈” in the open Meijin
    // archives is the league that selects the challenger, not a separate stage.
    if (tid === 'jp_meijin' || tid === 'bw_t_129a4a33a4') {
      label = label.replace(/^(?:本赛｜)?(?:循环圈(?:赛|[戦戰])?|循环赛|リーグ(?:戦)?|联赛)(?=｜第|$)/, '挑战者循环赛')
        .replace(/^循环圈残留决定战$/, '循环赛｜保级附加赛');
    }
    if (tid === 'jp_jyudan') {
      label = label.replace(/^本赛｜败者组｜8强$/, '本赛｜败者组｜第3轮')
        .replace(/^本赛｜败者组｜(?:准决赛|半决赛)$/, '本赛｜败者组｜半决赛')
        .replace(/^本赛｜胜者组｜第4轮$/, '本赛｜胜者组｜决赛')
        .replace(/^本赛｜胜者组｜第3轮$/, '本赛｜胜者组｜半决赛');
      // In historical double elimination the original Japanese signed draw
      // repeats 本戦 to mean the winners' bracket, not the full tournament.
      if (/^本[戦战]\s*[｜|]\s*本[戦战]\s*[｜|]/.test(original)
          && /^本赛｜(?:第[12]轮|半决赛)$/.test(label)) {
        label = label.replace(/^本赛｜/, '本赛｜胜者组｜');
      }
    }
    if (tid === 'jp_nhk' && edition >= 32 && label === '本赛｜首轮') label = '本赛｜50强';
    if (tid === 'jp_kisei') {
      label = label.replace(/^(?:本赛｜)?([SABC])(?:リーグ|循环赛)(?:｜)?$/, '$1级循环赛')
        .replace(/^([SABC])循环圈｜\1循环赛$/, '$1级循环赛')
        .replace(/^B循环圈｜B([12])循环赛$/, 'B级循环赛｜第$1组')
        .replace(/^B循环圈｜B循环赛\s*第([12])组$/, 'B级循环赛｜第$1组')
        .replace(/^B循环赛｜勝者$/, 'B级循环赛｜组间决定战')
        .replace(/^([SABC])循环圈(?:赛)?$/, '$1级循环赛')
        .replace(/^挑战者决定淘汰赛｜决定战$/, '挑战者决定战')
        .replace(/^挑战者决定淘汰赛｜(?:变则|変則)?三番(?:勝負|胜负|棋)(.*)$/, '挑战者决定战（变则三番棋）$1')
        .replace(/[(（]变则三番勝負[)）]/, '（变则三番棋）')
        .replace(/^挑战者决定淘汰赛｜一番(?:勝負|胜负|棋)[(（](阶梯第\d+阶段)[)）]$/, '挑战者决定淘汰赛｜$1（单局）');
    }
    if (tid === 'jp_teikei_s') {
      label = label.replace(/^循环圈｜([AB])(?:リーグ|循环赛)$/, '本赛｜循环赛｜$1组')
        .replace(/^本赛｜循环赛｜([AB])组(?=第)/, '本赛｜循环赛｜$1组｜')
        .replace(/^本赛｜循环赛｜([AB])组附加赛/, '本赛｜循环赛｜$1组加赛');
    }
    if (tid === 'jp_sgw') label = label.replace(/^(?:本赛｜)?(?:积分编排|积分赛|瑞士制)(?:｜)?(第\d+轮)$/, '本赛｜瑞士制｜$1');
    if (tid === 'jp_k_open') label = label.replace(/(?:トップクラス|公开组)/g, '顶级组')
      .replace(/([A-D])クラス/g, '$1组').replace(/関西棋院/g, '关西棋院').replace(/関西総本部/g, '关西总本部')
      .replace(/関西トップアマ/g, '关西业余').replace(/関西女流アマ/g, '关西女子业余')
      .replace(/トップアマ/g, '业余选手').replace(/選手名/g, '参赛棋手');
    if (tid === 'jp_ryusei') label = label.replace(/^本赛｜([A-H])(?:组|ブロック)(?=｜|$)/, '本赛｜擂台赛｜$1组')
      .replace(/^冠军决定淘汰赛(?:｜)?(?=\d+强|半决赛|决赛|第\d+轮)/, '决胜淘汰赛｜')
      .replace(/^决胜淘汰赛｜優勝$/, '决胜淘汰赛｜决赛');
    const main = /^本赛｜第(\d+)轮$/.exec(label);
    if (main) {
      const steps = tid === 'jp_honinbo' && edition >= 79 ? JP_MAIN_STEPS.jp_oza
        : tid === 'jp_fhoninbo' && edition > 0 && edition <= 36 ? JP_MAIN_STEPS.jp_oza
        : tid === 'jp_nhk' && !(edition >= 32) ? null
        : tid === 'jp_gosei' && edition <= 3 ? null : JP_MAIN_STEPS[tid];
      const stage = steps?.[Number(main[1]) - 1];
      if (stage) label = '本赛｜' + stage;
    }
    label = label.replace(/^(?:本赛｜)?挑战者决定战(?:第[0-9]+轮)?$/, '本赛｜挑战者决定战');
    // A bare final can be a one-off championship in the early editions.
    // Use documented era boundaries only for compact legacy numbered finals.
    const usesTitleChallenge = JP_CHALLENGE_START_EDITION[tid] !== undefined && edition >= JP_CHALLENGE_START_EDITION[tid];
    if (usesTitleChallenge) {
      const leg = /^决赛(?:｜)?(第[0-9一二三四五六七八九十]+局)$/.exec(label);
      if (leg) return '头衔挑战赛｜' + leg[1];
      if (tid === 'jp_aidu') {
        const aiduLeg = /^决赛三番(?:勝負|胜负|棋)｜(第[0-9一二三四五六七八九十]+局)$/.exec(label);
        if (aiduLeg) return '头衔挑战赛｜' + aiduLeg[1];
      }
      if (/^本赛｜决赛$/.test(label) && /^(?:jp_oza|jp_gosei|jp_tengen|jp_fkisei|jp_aidu)$/.test(tid)) {
        return '本赛｜挑战者决定战';
      }
    }
    if (JP_TITLE_CHALLENGE.has(tid)) {
      if (tid === 'jp_okan' && /^挑戦手合[（(]一番勝負[）)]$/.test(label)) return '头衔挑战赛（单局）';
      const challenge = /^(?:决赛｜)?(?:(?:冠军)?挑战赛|挑戦手合|挑战手合|挑战)(?:赛)?(?:([一二三四五六七八九123456789])番(?:勝負|胜负|棋|战))?(?:｜)?(第[0-9一二三四五六七八九十]+局)?(?:[(（](无胜负|重赛)[)）])?$/.exec(label);
      if (challenge) return '头衔挑战赛' + (challenge[2] ? '｜' + challenge[2]
        : challenge[1] ? '（' + ('一二三四五六七八九'[parseStageIndex(challenge[1]) - 1] || challenge[1]) + '番棋）' : '')
        + (challenge[3] ? '（' + challenge[3] + '）' : '');
    }
    label = label.replace(/^(?:本赛｜)?决赛(?:[一三五七357]番(?:勝負|胜负|棋|战))?(?:｜)?(第[0-9一二三四五六七八九十]+局)$/, '决赛｜$1')
      .replace(/^(?:三四名决定战|三四名决赛|季军赛)$/, '三四名决定战')
      .replace(/(^|｜)循环圈(?:赛|[戦戰])?(?=｜|$)/g, '$1循环赛')
      .replace(/^本赛｜(决赛|半决赛)(?=｜|$)/, '$1')
      .replace(/\(([^\n()]*)\)/g, '（$1）');
    return label;
  }
  function parseStageIndex(value) {
    if (/^\d+$/.test(value)) return Number(value);
    const vals = '零一二三四五六七八九';
    const [l, r] = value.split('十');
    if (r !== undefined) return (l ? vals.indexOf(l) : 1) * 10 + (r ? vals.indexOf(r) : 0);
    return vals.indexOf(value);
  }
  function jointSelectionLabel(name) {
    const m = /^预选[｜|]及未来联赛循环圈([123])次选拔战(第\d+轮)(?:[（(](\d+)组[）)])?(（最终）)?$/.exec(name);
    if (!m) return name;
    const group = m[3] ? '第' + m[3] + '组｜' : '';
    return '预选｜' + '一二三'[Number(m[1]) - 1] + '次选拔｜' + group + m[2] + (m[4] || '');
  }
  function canonicalStageLabel(roundName, tournamentId = '', editionId = '', options = {}) {
    // 旧档案偶有「团体赛个人对局｜)」，只略去单独成段的尾部右括号。
    const original = jointSelectionLabel(String(roundName || '').trim()).replace(/\s*[｜|]\s*[）)]$/, '')
      .replace(/(^|[｜|])([一二三四]次(?:预选|选拔))(?:[｜|]\2)+(?=[｜|]|$)/g, '$1$2')
      .replace(/积分编排(?:赛)?/g, '积分赛');
    if (!original) return '';
    const isCompilation = Boolean(options?.isCompilation) || COMPILATION_TOURNAMENTS.has(tournamentId);
    if (/^历史(?:索引|赛段|轮次|预选索引)[（(]空[）)](?:[｜|].*)?$/.test(original)) return '历史索引（空）';
    if (isCompilation) return normalizeStageSeparators(original.replace(/\s+/g, ' ').replace(/\|/g, '｜'));
    if (STAGE_DISPLAY_SKIP_RE.test(original)) {
      return normalizeStageParens(normalizeStageSeparators(original.normalize('NFKC')));
    }
    if (isJapaneseDomestic(tournamentId, editionId).ok) {
      return japaneseStageLabel(original, tournamentId, editionId);
    }
    let label = normalizeStageSeparators(original.normalize('NFKC'));
    label = translateStageChars(label);
    label = normalizeStageParens(label);
    label = hideRoundParticipantCount(label);
    if (!label) return '';
    if (isExhibitionRound(label)) return label;

    label = label
      .replace(/^循环赛｜(?=本赛(?:｜|\d+强|半决赛|决赛)|挑战者决定|挑战\d?番棋|冠军挑战赛|头衔挑战赛)/, '')
      .replace(/^本赛(?:｜本赛)+(?=｜|$)/, '本赛')
      .replace(/决\s+胜/g, '决胜')
      .replace(/第第+/g, '第')
      .replace(/第\s*([0-9一二三四五六七八九十]+)\s*局/g, '第$1局')
      .replace(/第\s*([0-9一二三四五六七八九十]+)\s*轮/g, '第$1轮')
      .replace(/第\s*([0-9一二三四五六七八九十]+)\s*组/g, '第$1组')
      .replace(/(^|[｜・])\s*([0-9一二三四五六七八九十]+)\s*回战(?=｜|$|（)/g,
        (_whole, sep, n) => sep + '第' + (parseStageIndex(n) || n) + '轮')
      .replace(/第([0-9一二三四五六七八九十]+)回(?=｜|$|（)/g, '第$1轮');
    label = convertCnRoundNum(label);
    label = normalizeStageSeparators(label);

    // Taiwan 勝部/敗部 -> 胜者组/败者组 (confirmed decision #1); preserve 败者复活赛 (SREP)
    label = label
      .replace(/败[者部]复活(?:战|赛)?/g, '败者复活赛')
      .replace(/(?<!败)胜部/g, '胜者组')
      .replace(/败部/g, '败者组')
      .replace(/(^|[｜・初复赛组])(\d+)回(?!合)(?=｜|$|（)/g, '$1｜第$2轮');
    label = normalizeStageSeparators(label)
      .replace(/(初赛|复赛|本赛|本选|小组|[A-H]组|第\d+组|\d+强|男子|女子|资格赛|决赛|）)(胜者组|败者组|败者复活赛)/g, '$1｜$2')
      .replace(/(胜者组|败者组)(?=第\d+[轮局]|首轮|半决赛|准决赛|8强|决赛|资格决定战|加赛|补赛)/g, '$1｜')
      .replace(/(^|｜)准决赛(?=｜|$)/g, '$1半决赛');

    // Preliminary prefix simplification (confirmed decision #2)
    label = label
      .replace(/^预选\/复赛｜(复赛|本选)(?:赛)?(?:｜)?/, '$1｜')
      .replace(/^预选\/复赛｜预选赛(?=｜|$)/, '预选')
      .replace(/^预选\/复赛｜预选(?:赛)?(?=第|决|组|半决|最终|\d|$|｜)/, '预选｜')
      .replace(/^预选\/复赛(?:｜|$)/, '预选｜')
      .replace(/^预选赛(?:｜|$)/, '预选｜')
      .replace(/^预选(?:｜预选(?:赛)?)+(?=｜|$)/, '预选')
      .replace(/｜+$/, '');
    label = normalizeStageSeparators(label)
      .replace(/^预选｜预选<([^<>]+)>(?=第|决|半决|最终|加赛|补赛|｜|$)/, '预选｜$1｜')
      .replace(/^预选｜<([^<>]+)>(?=预选|第|决|半决|最终|加赛|补赛|｜|$)/, '预选｜$1｜');
    if (!/^预选｜预选([A-D](?:・[A-D])*)(?=｜|$)/.test(label)) {
      label = label.replace(
        /^预选｜预选(?=第\d+(?:-\d+)?[轮次]|\d+-(?:\d+|决)|半决|最终|决赛|资格决定战|组|女子组|男子组|元老组|新锐组|少年组|青年组|业余组|世界组|职业棋战|瑞士制|分组|加赛|小组|白虎组|青龙组|朱雀组|玄武组)/,
        '预选｜'
      );
    }

    const regionLabel = name => ['台湾', '中国台湾', '中华台北'].includes(name) ? '中华台北' : name;
    label = label
      .replace(/^预选｜（(统合|综合)）(?:｜)?/, '预选｜统合预选｜')
      .replace(/^预选｜（(中国台湾|中国|日本|韩国|中华台北|台湾|欧洲|北美|海外)）(?:｜)?/, (_m, r) => `预选｜${regionLabel(r)}选拔｜`)
      .replace(/^预选赛（(统合|综合)）(?:｜)?/, '预选｜统合预选｜')
      .replace(/^预选赛（(中国台湾|中国|日本|韩国|中华台北|台湾|欧洲|北美|海外)）(?:｜)?/, (_m, r) => `预选｜${regionLabel(r)}选拔｜`)
      .replace(/^(统合|综合)预选(?:赛)?(?=｜|$|第|[A-Z0-9]组|\d+强|半决|决)/, '预选｜统合预选')
      .replace(/^预选｜(统合|综合)预选(?:赛)?(?=｜|$|第|[A-Z0-9]组|\d+强|半决|决)/, '预选｜统合预选')
      .replace(/^(中国台湾|中国|日本|韩国|中华台北|台湾|欧洲|北美|海外)(?:代表)?(?:预选|选拔)(?:赛)?(?=｜|$|第|\d+组|[A-Z]组)/, (_m, r) => `预选｜${regionLabel(r)}选拔`)
      .replace(/^预选｜(统合预选|(?:中国台湾|中国|日本|韩国|中华台北|欧洲|北美|海外)选拔)(?=第|决|\d+组|[A-Z]组|\d+强)/, '预选｜$1｜')
      .replace(/^预选｜(?:本赛出场|本赛进出|资格赛决赛|预选决赛)(重赛|同率重赛|（[^（）]+）)?$/, (_m, s) => `预选｜资格决定战${s || ''}`)
      .replace(/^(预选｜)(.+)｜预选决赛(（[^（）]+）)?$/, (_m, a, b, s) => `${a}${b}｜资格决定战${s || ''}`)
      .replace(/^(预选｜.+?)(?<!｜)预选决赛(（[^（）]+）)?$/, (_m, a, s) => `${a}｜资格决定战${s || ''}`)
      .replace(/^复赛｜$/, '复赛')
      .replace(/｜+$/, '');
    label = normalizeStageSeparators(label);

    if (!/^(?:预选|初赛|复赛|本选)/.test(label)) {
      const fmtSeries = (prefix, rawN, game, note) => {
        const mid = rawN ? `｜${parseStageIndex(rawN) || rawN}番棋` : '';
        const tail = game ? `｜${game}` : '';
        return `${prefix}${mid}${tail}${note || ''}`;
      };
      label = label
        .replace(/^本战(?=｜|$|第|\d)/, '本赛')
        .replace(/(^|｜)准々决胜(?=｜|$)/g, '$18强')
        .replace(/(^|｜)准决胜(?=｜|$)/g, '$1半决赛')
        .replace(/(^|｜)决胜(?=｜|$)/g, '$1决赛')
        .replace(/^本赛(?:｜)?第([一二三四五六七八九十\d]+)阶段/, (_m, n) => `本赛｜第${parseStageIndex(n) || n}阶段`)
        .replace(/^(循环赛｜)(?:本赛｜?)?(\d{1,2})-(\d{1,2})$/, '$1第$2轮｜第$3场')
        .replace(/^(本赛｜?)(\d{1,2})-(\d{1,2})$/, '本赛｜第$2轮｜第$3场')
        .replace(/^(\d{1,2})-(\d{1,2})$/, '第$1轮｜第$2场')
        .replace(/^([^｜]+?循环圈)(\d{1,2})-(\d{1,2})$/, '$1｜第$2轮｜第$3场')
        .replace(/^(\d+强)（(胜者|败者)(?:组)?(?:｜)?(第\d+轮)）$/, '本赛｜$1（$2组｜$3）')
        .replace(/^本赛(?:｜)?(胜者|败者)(?!组)(?=第\d+轮|决赛|半决赛|8强)/, '本赛｜$1组｜')
        .replace(/^(胜者|败者)(决赛|半决赛|第\d+轮)$/, '本赛｜$1组｜$2')
        .replace(/^(?:本赛(?:｜)?)?(?:八强|准々决胜|四分之一决赛|1\/4决赛)(?:赛|战)?$/, '本赛｜8强')
        .replace(/^(?:本赛(?:｜)?)?(64|50|48|32|30|24|16|8)强(?:赛|战)?$/, '本赛｜$1强')
        .replace(/^(?:本赛(?:｜)?)?(?:4强|四强|半决赛|准决赛|准决胜)(?:赛|战)?$/, '本赛｜半决赛')
        .replace(/^(?:本赛(?:｜)?)?(?:决赛|决胜)$/, '决赛')
        .replace(/^(?:本赛(?:｜)?)?决赛(?:｜)?(?:([一二三四五六七13579])番(?:胜负|棋|战)?)?(?:｜)?(第\d+局|最终局)(（[^（）]+）)?$/, (_m, n, g, s) => fmtSeries('决赛', n, g, s))
        .replace(/^(?:本赛(?:｜)?)?决赛(?:｜)?([一二三四五六七13579])番(?:胜负|棋|战)?(?:｜)?(（[^（）]+）)?$/, (_m, n, s) => fmtSeries('决赛', n, '', s))
        .replace(/^(?:本赛(?:｜)?)?半决赛(?:｜)?(?:([一二三四五六七13579])番(?:胜负|棋|战)?)?(?:｜)?(第\d+局|最终局)(（[^（）]+）)?$/, (_m, n, g, s) => fmtSeries('半决赛', n, g, s))
        .replace(/^(?:本赛(?:｜)?)?半决赛(?:｜)?([一二三四五六七13579])番(?:胜负|棋|战)?(?:｜)?(（[^（）]+）)?$/, (_m, n, s) => fmtSeries('半决赛', n, '', s))
        .replace(/^(?:本赛(?:｜)?)?(?:冠军|头衔)?挑战赛(?:｜)?(?:([一二三四五六七13579])番(?:胜负|棋|战)?)?(?:｜)?(第\d+局|最终局)(（[^（）]+）)?$/, (_m, n, g, s) => fmtSeries('头衔挑战赛', n, g, s))
        .replace(/^(?:本赛(?:｜)?)?(?:冠军|头衔)?挑战赛(?:｜)?([一二三四五六七13579])番(?:胜负|棋|战)?(?:｜)?(（[^（）]+）)?$/, (_m, n, s) => fmtSeries('头衔挑战赛', n, '', s))
        .replace(/^(?:本赛(?:｜)?)?(?:冠军|头衔)?挑战赛$/, '头衔挑战赛')
        .replace(/^(?:本赛(?:｜)?)?挑战者决定战(?:｜)?(第\d+局)$/, '本赛｜挑战者决定战｜$1')
        .replace(/^(?:本赛(?:｜)?)?挑战者决定战$/, '本赛｜挑战者决定战')
        .replace(/^(?:本赛(?:｜)?)?(?:三四名决定战|三四名决赛|季军赛|季军战|季军决定战)$/, '三四名决定战')
        .replace(/^(?:本赛(?:｜)?)?挑战者决定循环圈(?:赛|战)?$/, '挑战者循环赛')
        .replace(/^循环圈残留决定战$/, '循环赛｜保级附加赛')
        .replace(/^循环赛(?:｜)?(第\d+轮)$/, '循环赛｜$1')
        .replace(/^常规赛(?:｜)?(第\d+轮)$/, '常规赛｜$1')
        .replace(/^季后赛(?:｜)?(第\d+[轮场次])/, '季后赛｜$1')
        .replace(/^(季后赛｜第\d+轮)(第[一二三四五六七八九十\d]+回合)/, '$1｜$2')
        .replace(/^团体赛个人对局(?:｜)?(第\d+轮)$/, '团体赛｜$1')
        .replace(/^积分赛(?:｜)?(第\d+轮)$/, '本赛｜积分赛｜$1')
        .replace(/^(胜者组|败者组)｜(第\d+轮|半决赛|8强|决赛)$/, '本赛｜$1｜$2')
        .replace(/^本赛(?!｜)(?=第\d+轮|第\d+阶段|\d+轮|\d+强|半决赛|决赛|挑战者|胜者组|败者组|积分编排|积分赛|瑞士制|循环赛|循环圈|连胜赛|准季后赛|季后赛|[A-H]组)/, '本赛｜')
        .replace(/^本赛｜(\d+)轮$/, '本赛｜第$1轮')
        .replace(/^本赛｜([A-H]组)(?!｜)(?=第\d+轮|决赛|半决赛)/, '本赛｜$1｜');
    } else {
      label = label
        .replace(/^(一次|二次|三次|四次|最终)预选/, '预选｜$1预选')
        .replace(/^(预选)(?=第\d+[轮局次]|男子组|女子组|元老组|新锐组|少年组|青年组|业余组)/, '$1｜')
        .replace(/^(预选｜)预赛(?!｜)(?=\d+组|第[一二三四五六七八九十\d]+[轮局组阶段])/, '$1预赛｜')
        .replace(/(第[1-4一二三四]次(?:预选|选拔)?)(?!｜)(?=第\d+[轮局次]|决赛|资格决定战|半决赛|加赛|补赛|[A-Z]组|男子|女子|元老)/g, '$1｜')
        .replace(/([一二三四]次(?:预选|选拔))(?!｜)(?=第\d+[轮局]|决赛|资格决定战|半决赛|加赛|补赛)/g, '$1｜')
        .replace(/(男子组|女子组|元老组|新锐组|少年组|青年组|业余组)(?:｜)?预选(?=第\d+[轮局]|｜第\d+[轮局]|$)/g, '$1')
        .replace(/(男子组|女子组|元老组|新锐组|少年组|青年组|业余组|白虎组|青龙组|朱雀组|玄武组)(?!｜)(?=第\d+[轮局]|决赛|资格决定战|半决赛|加赛|补赛|\d+强)/g, '$1｜')
        .replace(/([A-Za-z0-9一二三四]组)(?!｜)(?=第\d+(?:-\d+)?[轮局]|决赛|资格决定战|半决赛|准决赛|加赛|补赛|胜者组|败者组|\d+强|八强)/g, '$1｜')
        .replace(/^预选｜(.+?)组(?!｜)(?=第\d+[轮局场]|决赛|资格决定战|半决赛|8强|八强)/, '预选｜$1组｜')
        .replace(/^预选｜([^｜]+?(?:赛|选拔|区|阶段))(?!｜)(?=第\d+[轮局场]|决赛|资格决定战|半决赛)/, '预选｜$1｜')
        .replace(/^(预选｜)复赛(?!｜)(?=第\d+轮（)/, '$1复赛｜')
        .replace(/^(预选｜(?:.+｜)?)八强$/, '$18强')
        .replace(/^(预选｜(?:.+｜)?)决赛(（[^（）]+）)?$/, (_m, a, s) => `${a}资格决定战${s || ''}`)
        .replace(/^(预选｜)初赛(?!｜)(?=胜者组|败者组|第\d+(?:-\d+)?[轮场]|第\d+组|补赛|\d+强)/, '$1初赛｜')
        .replace(/^(预选｜.*?)｜(初赛|复赛)(?!｜)(?=胜者组|败者组|第[一二三四五六七八九十\d]+(?:-\d+)?[轮场组]|挑战者|资格决定战|\d+组|\d+强)/, '$1｜$2｜')
        .replace(/^(初赛|复赛)(?!｜)(?=胜者组|败者组|第[一二三四五六七八九十\d]+(?:-\d+)?[轮场组]|挑战者|资格决定战|\d+组|\d+强)/, '$1｜')
        .replace(/(资格赛)(?!｜)(?=胜者组|败者组|第\d+[轮局]|半决赛|决赛|资格决定战)/g, '$1｜')
        .replace(/(积分赛)(?!｜)(?=第\d+轮)/g, '$1｜');
    }

    label = label
      .replace(/^本赛(?:｜本赛)+(?=｜|$)/, '本赛')
      .replace(/^预选(?:｜预选)+(?=｜|$)/, '预选');
    label = label.replace(/(积分赛)(?!｜)(?=第\d+轮)/g, '$1｜');
    return normalizeStageSeparators(label);
  }
  function compactStageLabel(roundName, tournamentId = '', editionId = '', options = {}) {
    const full = regionDisplayText(canonicalStageLabel(roundName, tournamentId, editionId, options));
    return full
      .replace(LEAGUE_STAGE_PREFIX, '')
      .replace(/^本赛\s*[｜|]\s*/, '')
      .replace(/^本赛(?=(?:\d+强|半决赛|决赛|挑战))/, '')
      .replace(STAGE_COMPACT_EVENT_PREFIX_RE, '');
  }
  function roundLabelForDisplay(round, tournamentId = '', editionId = '') {
    const tid = tournamentId || round?.tournament_id || '';
    const eid = editionId || round?.edition_id || '';
    const name = canonicalStageLabel(round?.round_name, tid, eid, {editionNumber: round?.edition_number ?? null});
    if (name === '决赛' && round.source_round_name && isPrelimRound({round_name:round.source_round_name})) return '资格决定战';
    if (name === '决赛' && round?.source_rounds?.length && round.source_rounds.every(r =>
      /^头衔挑战赛(?:｜|（|$)/.test(canonicalStageLabel(r.round_name, tid, eid, {editionNumber: r?.edition_number ?? null})))) return '头衔挑战赛';
    return hideRoundParticipantCount(regionDisplayText(name));
  }
  function roundDisplayName(round, tournamentId = '', editionId = '') {
    const name = roundLabelForDisplay(round, tournamentId, editionId)
      .replace(LEAGUE_STAGE_PREFIX, '')
      .replace(/^本赛\s*[｜|]\s*/, '')
      // 届次已由页头给出；“本赛8强/本赛4强/本赛挑战者决定战”只保留阶段名。
      .replace(/^本赛(?=(?:\d+强|半决赛|决赛|挑战))/, '');
    // The edition page already names the competition. Keep the round and any
    // group/game qualifier; leave unfamiliar source labels intact.
    return name.replace(STAGE_COMPACT_EVENT_PREFIX_RE, '')
      .replace(/本戦(?:トーナメント)?/g,'本赛').replace(/準々決勝/g,'8强').replace(/準決勝/g,'半决赛')
      .replace(/決勝/g,'决赛').replace(/(\d+)回戦/g,'第$1轮');
  }
  // 补录对局把来源的原始轮次写在备注里。若整个赛段的每一局都来自预选、初赛、
  // 复赛或资格赛，赛段篮子的名称（如“决赛”“第1轮”）不能把它算进本赛晋级图。
  // 待核赛段仍按待核处理，不因备注改判。
  const PRELIM_ORIGIN = /原轮次[：:]\s*[^；\n]*(?:预选|预赛|初赛|复赛|予選|예선|资格)/;
  const PENDING_ROUND_NAME = /^(?:赛果记录|待归类赛段|赛段待核|弘通补录|补录|赛段未载|来源未记?载赛段)/;
  // 置于待核的赛段若名称本身写明「初赛/复赛/资格赛」，它仍是预选赛段；
  // 只按名称归类，不进本赛晋级图（位置待核的对局不因改名而冒充本赛）。
  const PARKED_PRELIM_NAME = /^(?:待归类赛段|赛段待核)\s*[｜|]\s*.*(?:初赛|预选|预赛|复赛|资格赛|予選)/;
  function isPrelimRound(round) {
    // CWI uses *_pq_* IDs; domestic imports carry an explicit stage prefix.
    // Do not classify by a word anywhere in the title (e.g. 正赛资格赛).
    const name = String(round.round_name || '').trim();
    if (isExhibitionRound(name)) return false;
    if (/^(?:赛段待核|待归类赛段)[｜|].*(?:异文|归属不明|归属待核)/.test(name)) return false;
    if (/_pq_/.test(round.id || '') || PRELIM_STAGE_PREFIX.test(name) || PARKED_PRELIM_NAME.test(name)) return true;
    if (/^本赛\s*[｜|]/.test(name)) return false;
    if (/预选|预赛|复赛|初赛|本选|予選|予戦|예선|선발전|选拔|ファースト|^资格(?:赛|决定战)(?=$|第|[｜|（(])/.test(name.replace(/\s+/g,''))) return true;
    const matches = round.matches || [];
    return matches.length > 0 && !PENDING_ROUND_NAME.test(name)
      && (round.matrix_prelim_origin_only ?? matches.every(m => PRELIM_ORIGIN.test(String(m.notes || ''))));
  }
  const SIDE_EVENT_RECORD_RE = /^赛果记录[｜|].*(?:（赛外）|\(赛外\)|特别赛|特别对局|特别棋战|特别快棋赛|特别公开赛|特别对抗赛|友谊赛|表演赛|热身赛|备战赛|元老对抗赛|希望之星|少年职业|青少年杯|大学生围棋赛)/;
  const SIDE_EVENT_EXCLUDE_RE = /跨届待归位|待迁|轮次未定|缺口待补|待归类|待核|未载/;
  // Official placement rounds do not feed the championship tree; keep them visible separately.
  const isPlacementRound = round => /^排位赛[｜|]\s*第[0-9一二三四五六七八九十]/.test(String(round?.round_name || '').trim());
  const isSideEventRound = round => {
    if (!round || isPrelimRound(round)) return false;
    const name = String(round.round_name || '').trim();
    if (!name || SIDE_EVENT_EXCLUDE_RE.test(name)) return false;
    return isPlacementRound(round) || SIDE_EVENT_RECORD_RE.test(name) || /^本赛元老组/.test(name);
  };
  const isHistoricalEmptyRound = round =>
    /^历史(?:索引|赛段|轮次|预选索引)[（(]空[）)](?:[｜|].*)?$/.test(String(round.round_name || '').trim()) && !round.matches?.length && !Number(round.match_count || 0) && !round.qualified_player_ids?.length;
  const isUnclassifiedRound = round => !isPrelimRound(round) && !isSideEventRound(round) && (
    !String(round.round_name || '').trim() || /(?:^|[｜|])(?:赛果记录|待归类赛段|赛段待核|弘通补录|补录|赛段未载|来源未记?载赛段)(?:[｜|]|$)/.test(String(round.round_name || '').trim())
    || /^(?:本赛|本戦)[｜|]\d{4}-\d{1,2}-\d{1,2}$/.test(String(round.round_name || '').trim()));
  // 「循环赛｜」是部分韩国赛事沿用的赛段前缀：它也可能出现在本赛淘汰、
  // 挑战者决定战和头衔战之前，不能单凭前缀把整届都当成循环圈。
  const LEAGUE_STAGE_PREFIX = /^循环赛\s*[｜|]\s*/;
  const GROUP_TABLE_NAME = /^(?:\d+强)?[A-H]组(?:\d+[场局轮])?$/;
  const KNOCKOUT_CORE = /^(?:本赛|本戦|本賽)?(?:\d+强|半决赛|準決勝|决赛|決勝)|挑战|挑戰|挑戦|决定战|決定戰|決定戦|番棋|淘汰/;
  const leagueCoreName = round => String(round?.round_name || '').trim().replace(LEAGUE_STAGE_PREFIX, '');
  // 16强A组这类分组赛与循环圈一样按表格呈现；「本赛8强」等淘汰阶段仍走连线。
  const isGroupTableRound = round => GROUP_TABLE_NAME.test(leagueCoreName(round));
  const isLeagueSelection = name => /^预选[｜|](?:及未来联赛循环圈[123]次选拔战|挑战者循环圈选拔[｜|]循环圈选拔重建)/.test(name);
  const isLeagueRound = round => {
    const name = String(round?.round_name || '');
    if (isLeagueSelection(name)) return false;
    const core = leagueCoreName(round);
    if (isGroupTableRound(round)) return true;
    if (/→|->|加赛|加賽|プレーオフ|勝者|胜者|败者|敗者|決定戦|决定战|决定赛|決定賽/.test(core)) return false;
    if (/循环|循環|リーグ|积分编排|积分赛|^升段积分赛[｜|]|(?:^|[｜|])积分赛(?:[｜|]|$)/.test(core)) return true;
    return LEAGUE_STAGE_PREFIX.test(name) && !KNOCKOUT_CORE.test(core);
  };
  const isVagueRound = round => /^(?:本赛|本戦|赛果记录)[｜|]\d{4}-/.test(round?.round_name || '');
  // 台湾棋战的赛段名常混用繁简（「挑戰赛」= 繁「戰」+ 简「赛」），
  // 只在判定头衔赛/决赛时归一到同一写法，避免整段被当普通淘汰轮。
  const FINAL_NAME_VARIANTS = {戰: '战', 賽: '赛'};
  const finalNameVariants = name => String(name || '').replace(/[戰賽]/g, ch => FINAL_NAME_VARIANTS[ch]);
  function isFinalRound(round, options = {}) {
    const raw = String(round?.round_name || '').trim();
    if (isExhibitionRound(raw) || isPrelimRound(round) || isSideEventRound(round)
        || isUnclassifiedRound(round) || isHistoricalEmptyRound(round)) return false;
    if (STAGE_CHALLENGER_DECIDER_RE.test(raw) || STAGE_CHALLENGER_LEAGUE_RE.test(raw)) return false;
    if (STAGE_FINAL_EXCLUDE_EXACT_TOURNAMENT_RE.test(raw)) return false;
    const name = finalNameVariants(raw
      .replace(LEAGUE_STAGE_PREFIX, '')
      .replace(/^(?:本戦)?決勝トーナメント[｜|]/, ''))
      .replace(/決赛/g, '决赛').replace(/季后赛[｜|]?(?=总?决赛)/g, '');
    if (/决赛资格|决赛入围|晋级决赛|直进决赛/.test(name)) return false;
    if (!/决赛|決賽|決勝|(?:^|[｜|])决胜(?:战|赛|局)?$|挑战赛|挑戦手合|挑战\s*\d+\s*番棋|三番战|五番战|七番战/.test(name)) return false;
    if (STAGE_FINAL_EXCLUDE_RE.test(name)) return false;
    const tid = options?.tournament_id || round?.tournament_id || '';
    const eid = options?.edition_id || round?.edition_id || '';
    const edNum = options?.edition_number ?? round?.edition_number ?? (japanEditionNumber(tid, eid) || null);
    const isJpChallenge = JP_CHALLENGE_TITLE_IDS.has(tid) || (tid === 'jp_honinbo' && Number(edNum) >= 1 && Number(edNum) <= 77);
    if (isJpChallenge && /^本戦(?:トーナメント)?[｜|]決勝$/.test(raw)) return false;
    return true;
  }
  function classifyStage(roundOrName, options = {}) {
    const isObj = roundOrName && typeof roundOrName === 'object';
    const raw = String(isObj ? (roundOrName.round_name || '') : (roundOrName || '')).trim();
    const rid = String(options?.round_id || (isObj ? (roundOrName.id || '') : ''));
    const tid = String(options?.tournament_id || (isObj ? (roundOrName.tournament_id || '') : ''));
    const eid = String(options?.edition_id || (isObj ? (roundOrName.edition_id || '') : ''));
    const edNum = options?.edition_number ?? (isObj ? roundOrName.edition_number : null) ?? null;
    const isCompilation = Boolean(options?.is_compilation) || COMPILATION_TOURNAMENTS.has(tid);
    const synthetic = {id: rid, round_name: raw, tournament_id: tid, edition_id: eid, edition_number: edNum};

    const phase = isExhibitionRound(raw) ? 'exhibition'
      : isPrelimRound(synthetic) ? 'prelim'
      : isSideEventRound(synthetic) ? 'side'
      : (isUnclassifiedRound(synthetic) || isHistoricalEmptyRound(synthetic)) ? 'unclassified'
      : 'main';
    const league = isLeagueRound(synthetic);
    const finalFlag = isFinalRound(synthetic, {tournament_id: tid, edition_id: eid, edition_number: edNum});

    let kind = 'knockout', role = 'normal', confidence = 'fallback';
    const resolvedEd = edNum !== null && edNum !== undefined && /^\d+$/.test(String(edNum))
      ? Number(edNum) : japanEditionNumber(tid, eid);
    const isJpChTitle = JP_CHALLENGE_TITLE_IDS.has(tid) || (tid === 'jp_honinbo' && resolvedEd >= 1 && resolvedEd <= 77);
    if (isCompilation) { kind = 'compilation_event'; confidence = 'exact'; }
    else if (phase === 'exhibition') { kind = 'exhibition'; confidence = 'exact'; }
    else if (phase === 'unclassified') { kind = isHistoricalEmptyRound(synthetic) ? 'historical_empty' : 'pending_container'; confidence = 'exact'; }
    else if (phase === 'side') { kind = isPlacementRound(synthetic) ? 'placement' : 'side_event'; confidence = 'exact'; }
    else if (phase === 'prelim') {
      const prelimBody = raw.replace(/^预选(?:\/复赛|／复赛)?[｜|]/, '');
      if (/预选决赛|资格决定战|本赛出场|本赛进出/.test(prelimBody)) { kind = 'prelim_qualifier'; role = 'qualifier_final'; confidence = 'exact'; }
      else if (/统合|综合预选/.test(prelimBody)) { kind = 'prelim_open'; confidence = 'exact'; }
      else if (/最终预选|最終予選|FT予選|FT预选|ファースト|第?[1-4一二三四]次(?:预选|选拔|[｜第决(（\d]|$)|一次预选|二次预选|三次预选|四次预选|预选第[1-4一二三四]次|予選[A-D]|预选[A-D]|[1-4]차/.test(prelimBody)) { kind = 'prelim_tiered'; confidence = 'exact'; }
      else if (/复赛|初赛|(?<!日)本选|本選/.test(prelimBody)) { kind = 'prelim_rep'; confidence = 'exact'; }
      else if (/中国|日本|韩国|中华台北|台湾|北美|欧洲|海外|대표|선발/.test(prelimBody)) { kind = 'prelim_regional'; confidence = 'exact'; }
      else { kind = 'prelim_regional'; confidence = 'fallback'; }
    } else if (STAGE_FLOW_SERIAL_RE.test(raw)) { kind = 'flow_serial'; confidence = 'exact'; }
    else if (/加赛|加賽|重赛|プレーオフ/.test(raw)) { kind = 'tiebreak'; role = 'tiebreak'; confidence = 'exact'; }
    else if (STAGE_THIRD_PLACE_RE.test(raw)) { kind = 'third_place'; role = 'third_place'; confidence = 'exact'; }
    else if (/阶梯第\d+阶段|挑战者决定淘汰赛/.test(raw)) { kind = 'ladder'; role = 'challenger_decider'; confidence = 'exact'; }
    else if (STAGE_CHALLENGER_DECIDER_RE.test(raw) && !STAGE_CHALLENGER_LEAGUE_RE.test(raw)) { kind = 'challenger_decider'; role = 'challenger_decider'; confidence = 'exact'; }
    else if (STAGE_CHALLENGER_LEAGUE_RE.test(raw)) { kind = 'round_robin'; role = 'challenger_decider'; confidence = 'exact'; }
    else if (isJpChTitle && /^本戦(?:トーナメント)?[｜|]決勝$/.test(raw)) { kind = 'challenger_decider'; role = 'challenger_decider'; confidence = 'contextual'; }
    else if (STAGE_CHALLENGE_TITLE_NAME_RE.test(raw)) { kind = 'title_challenge'; role = 'title_challenge'; confidence = 'exact'; }
    else if (finalFlag) {
      const startEd = JP_CHALLENGE_START_EDITION[tid];
      if (JP_TITLE_CHALLENGE.has(tid) && /^决赛(?:｜)?第[0-9一二三四五六七八九十]+局$/.test(raw) && startEd !== undefined && resolvedEd >= startEd) {
        kind = 'title_challenge'; role = 'title_challenge'; confidence = 'contextual';
      } else {
        kind = 'final'; role = 'final'; confidence = 'exact';
      }
    } else if (/保级|升降级|残留决定/.test(raw)) { kind = 'relegation'; confidence = 'exact'; }
    else if (/季后赛|准季后赛|总决赛(?:争冠组|排位组)|총결승|준PO|(?<![A-Za-z])PO(?![A-Za-z])/.test(raw)) { kind = 'league_playoff'; confidence = 'exact'; }
    else if (/常规赛/.test(raw)) { kind = 'league_regular'; confidence = 'exact'; }
    else if (/团体赛个人对局|团体对抗|团体赛|多台对抗/.test(raw)) { kind = 'team_match'; confidence = 'exact'; }
    else if (/擂台|连胜|ブロック/.test(raw)) { kind = 'relay'; confidence = 'exact'; }
    else if (/胜者组|败者组|勝者組|敗者組|胜部|败部|勝部|敗部|败者复活|敗者復活|双败|雙敗/.test(raw)) { kind = 'double_elim'; confidence = 'exact'; }
    else if (/優勝決定トーナメント|决胜淘汰赛|冠军决定淘汰赛/.test(raw)) { kind = 'playoff_knockout'; confidence = 'exact'; }
    else if (/升段积分赛|大手合/.test(raw)) { kind = 'promotion_league'; confidence = 'exact'; }
    else if (/积分编排|积分赛|瑞士制|スイス/.test(raw)) { kind = 'swiss'; confidence = 'exact'; }
    else if (league) {
      const core = leagueCoreName(synthetic);
      kind = (GROUP_TABLE_NAME.test(core) || /小组循环|分组赛/.test(core)) ? 'group_stage' : 'round_robin';
      confidence = 'exact';
    } else if (/(?<!\d)(?:256|128|64|50|48|32|30|28|24|16|8|4)强|八强|半决赛|準決勝|準々決勝|四分之一决赛|1\/4决赛/.test(raw)) {
      kind = 'knockout'; confidence = 'exact';
    } else if (/\d+强|本赛|本戦|本战|本賽|回戦|第\d+轮/.test(raw)) {
      kind = 'knockout'; confidence = 'contextual';
    }

    let careerBadge = '本赛';
    if (phase === 'prelim') careerBadge = '预选';
    else if (phase === 'unclassified' || phase === 'exhibition') careerBadge = null;
    else if (finalFlag) careerBadge = '决赛';
    else if (STAGE_CHALLENGER_DECIDER_RE.test(raw) || (isJpChTitle && /^本戦(?:トーナメント)?[｜|]決勝$/.test(raw))) careerBadge = '挑决';
    else if (STAGE_SEMI_RE.test(raw)) careerBadge = '4强';
    else if (STAGE_QUARTER_RE.test(raw)) careerBadge = '8强';
    else {
      const size = /(\d+)\s*[强強]/.exec(raw);
      if (size) careerBadge = `${size[1]}强`;
      else if (/循环圈|循環圈/.test(raw)) careerBadge = '循环圈';
      else {
        const turn = /第\s*(\d+)\s*[轮輪]|(\d+)\s*回戦/.exec(raw.normalize('NFKC'));
        if (turn) careerBadge = `第${Number(turn[1] || turn[2])}轮`;
      }
    }

    return {
      stage_phase: phase,
      stage_kind: kind,
      stage_role: role,
      is_league: league,
      is_final: finalFlag,
      display_full: canonicalStageLabel(raw, tid, eid, {editionNumber: edNum, isCompilation}),
      display_compact: compactStageLabel(raw, tid, eid, {editionNumber: edNum, isCompilation}),
      career_badge: careerBadge,
      confidence,
    };
  }
  function hydrateSnapshot(snapshot) {
    if (snapshot?.player_refs_version !== 1) return snapshot;
    const players = new Map((snapshot.players || []).map(p => [p.id, p]));
    function hydrate(value) {
      if (!value || typeof value !== 'object') return value;
      if (Object.keys(value).length === 1 && typeof value.$go_player_ref === 'string') {
        if (!players.has(value.$go_player_ref)) throw new Error('页面棋手引用缺失：' + value.$go_player_ref);
        return players.get(value.$go_player_ref);
      }
      for (const key of Object.keys(value)) value[key] = hydrate(value[key]);
      return value;
    }
    hydrate(snapshot.editions);
    delete snapshot.player_refs_version;
    return snapshot;
  }
  function collectPlayers(allData, directory = []) {
    const byId = new Map();
    const add = p => {if (p?.id && !p.event_only) byId.set(p.id, p);};
    for (const ed of Object.values(allData)) {
      [ed.champion, ed.runner_up, ed.third_place, ed.fourth_place].forEach(add);
      for (const r of ed.rounds || []) for (const m of r.matches || []) {
        [...participants(m), m.winner].forEach(add);
      }
    }
    directory.forEach(add);
    return [...byId.values()];
  }
  // 棋手页“历史对局”：从当前已载入的届次中挑出该棋手的全部单局，默认按日期倒序（最新在前，无日期排在末尾）。
  // 只整理现有记录：不补推缺赛、不推断缺失赛果，也不改写任何原始字段。
  // Match the date-sorted API: group game-specific rounds by stage and use
  // explicit game ordinals before stored match numbers. IDs are only fallbacks.
  function roundGamePosition(label) {
    const text = String(label || '').normalize('NFKC').replace(/\s+/g, '')
      .replace(/決/g, '决').replace(/賽/g, '赛').replace(/戰/g, '战');
    const hit = /第([0-9〇零一二两三四五六七八九十]+)局/.exec(text);
    if (!hit) return [null, 0];
    const digit = ch => ({〇: 0, 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9})[ch];
    const parts = hit[1].split('十');
    const ordinal = /^\d+$/.test(hit[1]) ? Number(hit[1]) :
      (parts.length === 2 ? (parts[0] ? digit(parts[0]) : 1) * 10 + (parts[1] ? digit(parts[1]) : 0) : digit(hit[1]));
    return ordinal > 0 ? [text.slice(0, hit.index).replace(/^[ /｜|-]+|[ /｜|-]+$/g, ''), ordinal] : [null, 0];
  }
  function sameDayStageOrders(rounds) {
    const orders = new Map();
    for (const round of rounds || []) {
      const [group] = roundGamePosition(round.round_name);
      if (group === null || round.round_order == null) continue;
      orders.set(group, Math.min(orders.get(group) ?? Infinity, Number(round.round_order)));
    }
    return orders;
  }
  function matchOrderFields(round, match, stageOrders) {
    const [group, roundGame] = roundGamePosition(round.round_name);
    const bracketGame = Number(/^[A-Z]{1,8}[-_]\d{1,3}-G(\d{1,2})$/i.exec(match.bracket_code || '')?.[1]) || 0;
    const matchNumber = Number(match.match_number) || 0;
    return {
      stageOrder: stageOrders.get(group) ?? (round.round_order == null ? 2147483647 : Number(round.round_order)),
      gameOrder: roundGame || bracketGame || matchNumber,
      matchNumber,
    };
  }
  function compareSameDayMatches(a, b, newestFirst) {
    const dir = newestFirst ? -1 : 1;
    function numeric(x, y) {
      return x && y ? (x - y) * dir : Number(Boolean(y)) - Number(Boolean(x));
    }
    return (a.editionId || '').localeCompare(b.editionId || '')
      || ((a.stageOrder ?? a.roundOrder ?? 2147483647) - (b.stageOrder ?? b.roundOrder ?? 2147483647))
      || numeric(a.gameOrder ?? a.matchNumber, b.gameOrder ?? b.matchNumber)
      || numeric(a.matchNumber, b.matchNumber)
      || String(a.id || '').localeCompare(String(b.id || ''));
  }
  function comparePlayerGames(a, b, sort = 'desc') {
    const dir = sort === 'asc' ? 1 : -1;
    if (Boolean(a.dateKey) !== Boolean(b.dateKey)) return a.dateKey ? -1 : 1;
    if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey) * dir;
    if (a.dateKey) return compareSameDayMatches(a, b, dir < 0);
    return ((a.year - b.year) || (a.chronological - b.chronological)) * dir
      || compareSameDayMatches(a, b, dir < 0);
  }
  function filterPlayerGames(rows, filters = {}) {
    const query = String(filters.query || '').trim().normalize('NFKC').toLocaleLowerCase();
    const category = filters.category || 'all';
    const color = filters.color || 'all';
    const outcome = filters.outcome || 'all';
    const sgfOnly = Boolean(filters.sgfOnly);
    const year = Number(filters.year);
    const sort = filters.sort === 'asc' ? 'asc' : 'desc';
    return (rows || []).filter(row => {
      if (category !== 'all' && row.category !== category) return false;
      if (color === 'unknown' ? row.color !== '' : (color !== 'all' && row.color !== color)) return false;
      if (outcome === 'forfeit' ? !row.outcome?.forfeit : outcome !== 'all' && row.outcome?.key !== outcome) return false;
      if (sgfOnly && !row.hasSgf) return false;
      if (year && Number(row.dateKey?.slice(0, 4) || row.year) !== year) return false;
      if (query) {
        const hay = [row.opponent?.name_zh, row.tournament, row.editionMeta, row.roundName, row.displayRound, row.date]
          .filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    }).sort((a, b) => comparePlayerGames(a, b, sort));
  }
  function playerGameRows(allData, player, options = {}) {
    const idAliases = options.idAliases || {};
    const nameAliases = options.nameAliases || {};
    const indexById = new Map((options.index || []).map(item => [item.id, item]));
    const ids = new Set([player.id].filter(Boolean));
    for (const [aliasId, targetId] of Object.entries(idAliases)) {
      if (targetId === player.id) ids.add(aliasId);
    }
    const names = new Set([player.name_zh, player.name_native, player.name_romanized,
      player.name_en, player.name_ko, player.name_ja].filter(Boolean));
    for (const name of nameAliases[player.id] || []) names.add(name);

    const side = (id, ref) => {
      const info = ref && typeof ref === 'object' ? ref : {};
      return {
        id: id || info.id || '',
        name: info.name_zh || info.name_native || info.name_romanized || '',
        nationality: info.nationality || '',
      };
    };
    const isPlayer = person => person.id ? ids.has(person.id) : Boolean(person.name && names.has(person.name));
    const appearance = match => {
      const black = side(match.black_player_id, match.black_player);
      const white = side(match.white_player_id, match.white_player);
      if (isPlayer(black)) return {color: 'black', opponent: white};
      if (isPlayer(white)) return {color: 'white', opponent: black};
      const first = side(match.participant_1_id, match.participant_1);
      const second = side(match.participant_2_id, match.participant_2);
      if (isPlayer(first)) return {color: '', opponent: second};
      if (isPlayer(second)) return {color: '', opponent: first};
      return null;
    };
    const outcome = (match, opponent) => {
      if (match.result_method === 'double_loss' && !match.winner_id && !match.winner?.id)
        return {key: 'loss', label: '负', detail: '双方判负'};
      const status = matchStatus(match);
      if (status === 'no_result') return {key: 'no_result', label: '无胜负', detail: ''};
      if (status === 'scheduled') return {key: 'scheduled', label: '待赛', detail: ''};
      if (status === 'pending') return {key: 'pending', label: pendingLabel(), detail: ''};
      const winner = side(match.winner_id, match.winner);
      const review = {key: 'review', label: '统计待核', detail: ''};
      if (['series', 'unit_uncertain'].includes(match.result_unit) || match.result_format_status === 'color_conflict') return review;
      if (isDraw(match)) return winner.id || winner.name ? review : {key: 'draw', label: drawLabel(match), detail: ''};
      if (!winner.id && !winner.name) return review;
      const won = isPlayer(winner);
      const canon = id => idAliases[id] || id;
      if (!won && winner.id && canon(winner.id) !== canon(opponent.id)) return review;
      if (isForfeit(match)) {
        if ((!opponent.id && !opponent.name) || isPlayer(opponent)) return review;
        const label = won ? '胜' : '负';
        return {key: won ? 'win' : 'loss', label, detail: forfeitOutcomeLabel(match, won), forfeit: true};
      }
      return {key: won ? 'win' : 'loss', label: won ? '胜' : '负',
        detail: winnerLabel(singleGamePresentation(match))};
    };
    // 与表格排序一致：完整日期优先，其次年／月精度；无法解析的日期排在末尾。
    const sortableDate = value => {
      const exact = dateKey(value);
      if (exact) return exact;
      const parts = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(String(value || '').trim());
      if (!parts) return '';
      return [parts[1], String(parts[2] || 0).padStart(2, '0'),
        String(parts[3] || 0).padStart(2, '0')].join('-');
    };

    const rows = [];
    const seen = new Set();
    for (const [editionId, data] of Object.entries(allData || {})) {
      if (!data || !Array.isArray(data.rounds)) continue;
      const meta = indexById.get(editionId) || {};
      const edition = data.edition || {};
      const tournament = data.tournament || {};
      const number = edition.edition_number != null ? edition.edition_number : meta.edition_number;
      const years = editionYearLabel(edition, meta.year);
      const editionMeta = [number != null && number !== '' ? `第${number}届` : '',
        years ? `${years}年` : ''].filter(Boolean).join(' · ');
      const tournamentName = tournament.short_name || meta.tournament_short
        || tournament.name_zh || meta.tournament_name || '';
      const year = Number(String(years).slice(0, 4)) || Number(edition.year ?? meta.year) || 0;
      const chronological = Number(edition.chronological_order ?? meta.seq ?? 0) || 0;
      const stageOrders = sameDayStageOrders(data.rounds);
      for (const round of data.rounds) {
        for (const match of round?.matches || []) {
          if (!match || !match.id || seen.has(match.id)) continue;
          const person = appearance(match);
          if (!person) continue;
          seen.add(match.id);
          const date = String(match.date || '').trim();
          rows.push({
            id: match.id, editionId, date, dateKey: sortableDate(date),
            tournamentId: tournament.id || meta.tournament_id || '',
            category: tournament.category || meta.category || 'world',
            tournament: tournamentName, editionMeta, year, chronological,
            roundOrder: Number(round.round_order ?? 0) || 0,
            ...matchOrderFields(round, match, stageOrders),
            roundName: String(round.round_name || '').trim(),
            displayRound: String(match.display_round || '').trim(),
            opponent: {
              id: person.opponent.id,
              name_zh: person.opponent.name,
              nationality: person.opponent.nationality,
            },
            color: person.color,
            stage: isExhibitionRound(round) ? 'exhibition' : isPrelimRound(round) ? 'prelim' : isSideEventRound(round) ? 'side' : isUnclassifiedRound(round) ? 'unclassified' : 'main',
            outcome: outcome(match, person.opponent),
            hasSgf: hasSgf(match),
          });
        }
      }
    }
    const sort = options.sort === 'asc' ? 'asc' : 'desc';
    rows.sort((a, b) => comparePlayerGames(a, b, sort));
    return rows;
  }

  function romanizedDisplayName(value) {
    const rawName = String(value ?? '').trim();
    // The single-letter GoRatings suffix distinguishes IDs, not display names.
    const name = rawName.replace(/^([\p{Script=Latin}\p{M} .’'-]+?)\s+\((?:[bfms]|\d{1,2})\)$/iu, '$1');
    // Some archives store an all-caps surname followed by a comma.
    const archiveName = /^([A-ZÀ-ÖØ-ÞĀĒĪŌŪ’'-]+)\s*,\s*(\p{Script=Latin}[\p{Script=Latin}\p{M} .’'-]*)$/u.exec(name);
    if (!archiveName) return name;
    const surname = archiveName[1].toLowerCase().replace(/(^|[-’'])\p{L}/gu, part => part.toUpperCase());
    return surname + ' ' + archiveName[2];
  }

  function playerRomanizationSearchOnly(p = {}) {
    const language = String(p.name_native_language || '').trim().toLowerCase();
    const country = String(p.nationality || p.country || '').trim().toUpperCase();
    if (/^(?:日语|日文|日本語|ja(?:[-_].*)?)$/.test(language)
        || /^(?:JP|JPN|JAPAN|日本)$/.test(country)) return true;
    const displayName = p.name_zh || p.player_clean || '';
    return /\p{Script=Han}/u.test(displayName)
      && (/^(?:中文(?:[（(].*[）)])?|汉语|普通话|简体中文|繁体中文|zh(?:[-_].*)?)$/i.test(language)
        || /^(?:CN|CHN|CHINA|TW|TWN|TPE|TAIWAN|HK|HKG|HONG KONG|MO|MAC|MACAO|MACAU|中国|中國|中国台湾|中华台北|中華台北|台湾|臺灣|台灣|中国香港|香港|中国澳门|澳门|澳門)$/.test(country));
  }

  function pinyinQueryKey(value) {
    const key = String(value || '').normalize('NFKC').toLowerCase().normalize('NFD')
      .replace(/u\u0308/g, 'v').replace(/\p{M}/gu, '').replace(/[\s\-'’·.]+/gu, '');
    return /^[a-z]{2,64}$/.test(key) ? key : '';
  }

  function nativePlayerDisplayName(p = {}) {
    const original = String(p.name_native || '').trim();
    if (!/\p{Script=Hangul}/u.test(original)) return original;
    return original.replace(/\s*(?:[（(]\s*([大小대소])\s*[）)]|([大小]))$/u, (_, wrapped, bare) =>
      /[小소]/u.test(wrapped || bare) ? '(소)' : '(대)');
  }

  function supplementaryPlayerNames(p = {}) {
    const native = nativePlayerDisplayName(p);
    const shownNative = native.normalize('NFKC') === String(p.name_zh || '').trim().normalize('NFKC') ? '' : native;
    const romanized = playerRomanizationSearchOnly(p)
      ? '' : romanizedDisplayName(p.name_romanized || p.romanized);
    return [shownNative, romanized !== native && romanized !== p.name_zh ? romanized : ''].filter(Boolean);
  }

  function playerQueryNames(p) {
    return [p.id, p.name_zh, p.name_native, nativePlayerDisplayName(p), p.name_romanized,
      romanizedDisplayName(p.name_romanized), p.name_en, p.name_ko, p.name_ja];
  }
  function matchesPlayerQuery(p, query, aliases = {}) {
    const q = String(query || '').normalize('NFKC').toLocaleLowerCase();
    const pinyin = pinyinQueryKey(query);
    if (pinyin && p.name_pinyin?.includes(pinyin)) return true;
    return [...playerQueryNames(p),
      ...Object.keys(aliases.ids || {}).filter(id => aliases.ids[id] === p.id), ...(aliases.names?.[p.id] || [])]
      .some(n => n && String(n).normalize('NFKC').toLocaleLowerCase().includes(q));
  }
  function createPlayerQueryMatcher(players, aliases = {}) {
    if (!players.length) return () => [];
    const idsByPlayer = new Map();
    for (const [id, playerId] of Object.entries(aliases.ids || {})) {
      if (!idsByPlayer.has(playerId)) idsByPlayer.set(playerId, []);
      idsByPlayer.get(playerId).push(id);
    }
    const indexed = players.map(player => ({player, fields: [...playerQueryNames(player),
      ...(idsByPlayer.get(player.id) || []), ...(aliases.names?.[player.id] || [])]
      .filter(Boolean).map(value => String(value).normalize('NFKC').toLocaleLowerCase())}));
    const results = new Map();
    return query => {
      const q = String(query || '').normalize('NFKC').toLocaleLowerCase();
      if (!results.has(q)) {
        const pinyin = pinyinQueryKey(q);
        results.set(q, indexed.filter(({player, fields}) => (pinyin && player.name_pinyin?.includes(pinyin))
          || fields.some(value => value.includes(q))).map(({player}) => player));
        if (results.size > 32) results.delete(results.keys().next().value);
      }
      return results.get(q);
    };
  }
  function playerSearchFields(player = {}, aliases = {}) {
    return [player.name_zh, player.name_native, nativePlayerDisplayName(player), player.name_romanized, player.romanized,
      romanizedDisplayName(player.name_romanized || player.romanized),
      player.matched_alias, ...(Array.isArray(player.aliases) ? player.aliases : []),
      ...(Array.isArray(aliases?.names?.[player.id]) ? aliases.names[player.id] : [])]
      .filter(Boolean).map(value => String(value).normalize('NFKC').toLocaleLowerCase().trim());
  }
  function playerSearchScore(player, query, aliases = {}) {
    const q = String(query ?? '').normalize('NFKC').toLocaleLowerCase().trim();
    if (!q) return 2;
    const fields = playerSearchFields(player, aliases);
    const pinyin = pinyinQueryKey(q);
    if (fields.includes(q) || (pinyin && player.name_pinyin === pinyin)) return 0;
    if (pinyin && player.name_pinyin?.startsWith(pinyin)) return 1;
    if (fields.some(value => value.startsWith(q))) return 1;
    return 2;
  }
  function parseHeadToHeadQuery(query, {preserveCase = false} = {}) {
    const normalized = String(query ?? '').normalize('NFKC').trim();
    const q = preserveCase ? normalized : normalized.toLocaleLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    if (tokens.length < 2 || tokens.join(' ').length > 85) return [];
    const isLatinToken = token => /^[\p{Script=Latin}\p{M}\-'’.,]+$/u.test(token);
    const isValidSide = parts => {
      if (!parts.length || parts.join(' ').length > 40) return false;
      const name = /^\([^()]+\)$/.test(parts.at(-1)) && parts.length > 1 ? parts.slice(0, -1) : parts;
      return name.length === 1 || name.every(isLatinToken);
    };
    const vsIndices = [];
    for (let i = 0; i < tokens.length; i += 1) {
      if (/^vs\.?$/i.test(tokens[i])) vsIndices.push(i);
    }
    if (vsIndices.length) {
      if (vsIndices.length !== 1) return [];
      const i = vsIndices[0];
      if (i >= 1 && i <= tokens.length - 2) {
        const left = tokens.slice(0, i).join(' ');
        const right = tokens.slice(i + 1).join(' ');
        if (left.length <= 40 && right.length <= 40) return [[left, right]];
      }
      return [];
    }
    const splits = [];
    for (let i = 1; i < tokens.length; i += 1) {
      const left = tokens.slice(0, i), right = tokens.slice(i);
      if (isValidSide(left) && isValidSide(right)) splits.push([left.join(' '), right.join(' ')]);
    }
    return splits;
  }
  function resolveHeadToHeadPairs(query, getCandidates, options = {}) {
    const {hasFullPlayerMatch = false, exactFullPlayerCount = 0, aliases = {}, limit = 6} = options;
    if (exactFullPlayerCount === 1) return [];
    const splits = parseHeadToHeadQuery(query);
    if (!splits.length) return [];
    const bestByPair = new Map();
    let exactPairKey = null, ambiguousExactPair = false;
    const dedupePlayers = list => [...new Map((Array.isArray(list) ? list : []).filter(p => p?.id).map(p => [p.id, p])).values()];
    const byScore = (a, b) => a.score - b.score
      || String(a.player.name_zh || '').localeCompare(String(b.player.name_zh || ''), 'zh-CN')
      || String(a.player.id || '').localeCompare(String(b.player.id || ''));
    for (const [leftTerm, rightTerm] of splits) {
      const leftScored = dedupePlayers(getCandidates(leftTerm))
        .map(player => ({player, score: playerSearchScore(player, leftTerm, aliases)}))
        .sort(byScore);
      const rightScored = dedupePlayers(getCandidates(rightTerm))
        .map(player => ({player, score: playerSearchScore(player, rightTerm, aliases)}))
        .sort(byScore);
      if (!leftScored.length || !rightScored.length) continue;
      const exactLeft = leftScored.filter(item => item.score === 0);
      const exactRight = rightScored.filter(item => item.score === 0);
      const splitExact = exactLeft.length === 1 && exactRight.length === 1 && exactLeft[0].player.id !== exactRight[0].player.id;
      // 精确解释超过一种便需要选择，无须遍历重名棋手的笛卡尔积。
      if (exactLeft.length && exactRight.length) {
        const key = exactLeft[0].player.id + '\0' + exactRight[0].player.id;
        if (exactLeft.length > 1 || exactRight.length > 1 || (exactPairKey !== null && exactPairKey !== key)) {
          ambiguousExactPair = true;
        }
        exactPairKey = key;
      }
      for (const a of leftScored.slice(0, 6)) {
        for (const b of rightScored.slice(0, 6)) {
          if (a.player.id === b.player.id) continue;
          if (hasFullPlayerMatch && (a.score !== 0 || b.score !== 0)) continue;
          const isExact = splitExact && a.player.id === exactLeft[0].player.id && b.player.id === exactRight[0].player.id;
          const candidate = {
            playerA: a.player,
            playerB: b.player,
            scoreA: a.score,
            scoreB: b.score,
            exact: isExact,
            leftTerm,
            rightTerm,
          };
          const key = a.player.id + '\0' + b.player.id;
          const prev = bestByPair.get(key);
          if (!prev
            || (candidate.exact && !prev.exact)
            || (candidate.exact === prev.exact && (candidate.scoreA + candidate.scoreB) < (prev.scoreA + prev.scoreB))
            || (candidate.exact === prev.exact && (candidate.scoreA + candidate.scoreB) === (prev.scoreA + prev.scoreB)
              && Math.max(candidate.scoreA, candidate.scoreB) < Math.max(prev.scoreA, prev.scoreB))) {
            bestByPair.set(key, candidate);
          }
        }
      }
    }
    const pairs = [...bestByPair.values()];
    if (exactFullPlayerCount > 1 || ambiguousExactPair || exactPairKey === null) {
      for (const pair of pairs) pair.exact = false;
    }
    pairs.sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0)
      || (a.scoreA + a.scoreB) - (b.scoreA + b.scoreB)
      || Math.max(a.scoreA, a.scoreB) - Math.max(b.scoreA, b.scoreB)
      || String(a.playerA.name_zh || '').localeCompare(String(b.playerA.name_zh || ''), 'zh-CN')
      || String(a.playerB.name_zh || '').localeCompare(String(b.playerB.name_zh || ''), 'zh-CN'));
    return pairs.slice(0, limit);
  }
  function findPlayer(directory, query, aliases = {}) {
    const id = Object.hasOwn(aliases.ids || {}, query) ? aliases.ids[query] : query;
    const exact = directory.find(p => p.id === id);
    if (exact) return exact;
    const matches = directory.filter(p => p.name_zh === query || aliases.names?.[p.id]?.includes(query));
    return matches.length === 1 ? matches[0] : undefined;
  }
  function nativeNameHtml(p = {}) {
    const language = p.name_native_language || '语言待核';
    const languageKey = language.normalize('NFKC').trim().toLowerCase();
    if (p.name_native && ['中文(简体)', '简体中文', 'zh-hans', 'zh-cn', 'zh-sg'].includes(languageKey)) return '';
    const native = nativePlayerDisplayName(p);
    if (playerRomanizationSearchOnly(p) && native && !supplementaryPlayerNames(p).length) return '';
    const pending = Boolean(p.name_native_status && /待核/.test(p.name_native_status));
    const value = native || '待核';
    const source = String(p.name_native_source || '');
    const link = /^https?:\/\/[^\s]+$/.test(source)
      ? ` <a class="profile-name-source" href="${escape(source)}" target="_blank" rel="noopener noreferrer">查看来源</a>` : '';
    const note = p.name_native_note ? `<div class="profile-name-note">${escape(p.name_native_note)}</div>` : '';
    const romanized = playerRomanizationSearchOnly(p) ? '' : romanizedDisplayName(p.name_romanized);
    const spelling = romanized && romanized !== native
      ? `<div class="profile-name-note">罗马字：${escape(romanized)}</div>` : '';
    return `<div class="profile-native-name"><span>原名（${escape(language)}）：</span><strong>${escape(value)}</strong>${pending && p.name_native ? ' <span class="profile-name-note">（待核）</span>' : ''}${link}${spelling}${note}</div>`;
  }
  function editionIdentityMatch(edition, query) {
    const norm = value => String(value ?? '').normalize('NFKC').toLowerCase();
    const raw = norm(query).replace(/[()]/g, ' ').replace(/第\s*(\d{1,4})\s*([届期])/g, ' 第$1$2 ');
    const words = raw.trim().split(/\s+/).filter(Boolean);
    const fields = [edition.tournament_short, edition.tournament_name, edition.tournament_id,
      edition.id, ...(edition.tournament_search_aliases || [])].map(norm);
    return words.length > 0 && words.every(word => {
      const issue = word.match(/^第(\d{1,4})[届期]$/);
      if (issue) return Number(edition.edition_number) === Number(issue[1]);
      const year = word.match(/^(\d{4})年?$/);
      if (year) return Number(edition.year) === Number(year[1])
        || [edition.start_date, edition.end_date].some(date => String(date || '').startsWith(year[1]));
      if (/^\d{1,3}$/.test(word) && Number(edition.edition_number) === Number(word)) return true;
      return fields.some(field => field.includes(word));
    });
  }

  function listedTournament(item) {
    return item.category !== 'archive_only' || item.listed_archive === true;
  }

  // Archive-only copies remain accessible by ID but never enter ordinary match lists.
  // 已证实的晋级关系不等同于已下对局。仅在签表中显示有完整进路的存档节点。
  function isAdvancementOnly(match) {
    return match?.statistics_scope === 'archive_only' && (match.result_type === '晋级' || match.result_method === 'forfeit')
      && Boolean(match.winner_id || match.winner?.id) && Boolean(match.next_match_id);
  }
  function listedMatch(match, archiveTournament = false) {
    return match.statistics_scope !== 'archive_only' && (!archiveTournament || match.statistics_scope === 'unofficial');
  }

  function countsForRecord(row) {
    return row.counts_for_record === 1 || (!row.statistics_scope && row.category !== 'archive_only');
  }

  // Confirmed post-qualification games with an entry-date gap. Hide the
  // match badge only; keep statistical scope and archive-only events intact.
  const QUALIFIED_BEFORE_ENTRY_BADGE_EXCEPTIONS = new Set([
    'tw_korea_elite_exchange_2026_daily17_r2_m019',
  ]);
  // The edition badge is a presentation summary, never a change to individual
  // match scope. Archive-only duplicates and advancement placeholders are not
  // evidence for a formal game in the edition.
  function isUnofficialEdition(data) {
    const matches = (data?.rounds || []).flatMap(r => r.matches || []);
    const actual = matches.filter(m => m.statistics_scope !== 'archive_only');
    return actual.length > 0 && actual.every(m =>
      data?.tournament?.category === 'archive_only'
      || (m.statistics_scope === 'unofficial' && !QUALIFIED_BEFORE_ENTRY_BADGE_EXCEPTIONS.has(m.id)));
  }
  function unofficialBadge(category, scope, matchId) {
    return category === 'archive_only' || (scope === 'unofficial' && !QUALIFIED_BEFORE_ENTRY_BADGE_EXCEPTIONS.has(matchId))
      ? '<span class="unofficial-badge" aria-label="非正式">非正式</span>' : '';
  }
  function cwaRatingBadge(rated) {
    if (typeof rated !== 'boolean') return '';
    const label = rated ? '等级分' : '非等级分';
    return `<span class="cwa-rating-badge" data-rated="${rated}" title="${rated ? '计入' : '不计入'}中国围棋协会等级分">${label}</span>`;
  }

  const api = {
    winText, isGenericWin, playerResultDetail, countsForRecord, listedTournament, listedMatch, cwaRatingBadge, chineseResultLines,
    isAdvancementOnly, isUnofficialEdition, unofficialBadge, isUnnumberedExchange, teamBoardUnit, matchListGameLabel, editionIdentityMatch, regionDisplayText,
    escape, raw, html, samePlayer, participants, formatRank, currentRankLabel, currentRankHtml,
    visibleRankHistory, rankHistoryHtml, matchRank, matchRankHtml, eventMatchIndex, eventRankHtml, hasPlayer, hasSgf, dateKey,
    dateLabel, editionYearLabel, editionSeasonLabel, editionTitle, editionTournamentTitle, editionLabel,
    editionListTitle, editionHasChampion, editionOngoing, editionChampionText, isMainOngoing,
    dateConflict, dateConflictInEdition, isPrelimRoundName, prelimRoundIds, isPrelimRound,
    isExhibitionRound, isSideEventRound, isPlacementRound, isUnclassifiedRound, isHistoricalEmptyRound,
    isLeagueRound, isLeagueSelection, jointSelectionLabel, isGroupTableRound, roundDisplayName, hideRoundParticipantCount, participantDisplayName,
    canonicalStageLabel, compactStageLabel, classifyStage, STAGE_PHASES, STAGE_ROLES, STAGE_KIND_LABELS,
    STAGE_CHAR_MAP, JP_NON_DOMESTIC: [...JP_NON_DOMESTIC], JP_LEGACY_DOMESTIC: [...JP_LEGACY_DOMESTIC],
    JP_TITLE_CHALLENGE: [...JP_TITLE_CHALLENGE], JP_CHALLENGE_TITLE_IDS: [...JP_CHALLENGE_TITLE_IDS],
    JP_CHALLENGE_START_EDITION, JP_MAIN_STEPS, aggregateSeries, finalSeries, seriesOutcomes,
    orderSeriesGames, seriesGameOrdinal, seriesGameLabel, singleGamePresentation, isFinalRound,
    collectPlayers, romanizedDisplayName, nativePlayerDisplayName, supplementaryPlayerNames,
    playerRomanizationSearchOnly, pinyinQueryKey, matchesPlayerQuery, createPlayerQueryMatcher,
    playerSearchScore, parseHeadToHeadQuery, resolveHeadToHeadPairs, findPlayer, sameDayStageOrders,
    matchOrderFields, compareSameDayMatches, comparePlayerGames, filterPlayerGames, playerGameRows,
    nativeNameHtml, isWorld, isCoreWorld, worldTier, isStrictEvent, WORLD_BOUNDARY_TOURNAMENTS,
    WORLD_TEAM_TOURNAMENTS, COMPILATION_TOURNAMENTS, isCompilationTournament, japaneseStageLabel,
    roundLabelForDisplay, isRegionalCompetitionCollection, isAsianGamesMultiEvent, isYouthAgeGroupEdition,
    isBeijingMindSportsGames, isChineseMultiSportEdition, isNationalGames, matchListLabels,
    isTeamCompetition, isSingleGameFinal, displayFinalsScore, categoryLabel, formatAdjudicatedResult,
    isForfeit, forfeitOutcomeLabel, matchResult, winnerLabel, isNoResult, hasResult, editionPlayers,
    isGroupedPlayerLabel, isDraw, isWalkover, matchStatus, statusLabel, STATUS_LABELS, winnerId,
    matchPlayerOutcomes, hydrateSnapshot,
    // Shared with the tournament model for series ordering and preliminary rounds.
    PARKED_PRELIM_NAME, PENDING_ROUND_NAME, PRELIM_ORIGIN, PRELIM_STAGE_PREFIX, compareSeriesDays,
    isVagueRound, leagueCoreName, seriesDateKey
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerModel = api;
})(typeof window === 'undefined' ? globalThis : window);
