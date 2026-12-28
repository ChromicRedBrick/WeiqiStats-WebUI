/* Shared, DOM-free data rules for the local viewer and its regression checks. */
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
  function formatRank(value, professional = false) {
    const original = String(value ?? '').trim();
    const rank = original.normalize('NFKC');
    if (/^[业業][余餘]$/.test(rank)) return '';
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
  // 跳段不要求逐级齐全。仅隐藏同一授段体系内已由正式履历覆盖的月榜。
  function visibleRankHistory(player) {
    const history = player.rank_history || [];
    const systems = new Map();
    for (const row of history) {
      if (row.rank_system === 'amateur' || !row.authority || !row.date) continue;
      if (!systems.has(row.authority)) systems.set(row.authority, {ranks: new Set(), observed: new Set()});
      const system = systems.get(row.authority);
      if (row.kind === 'entry' || row.kind === 'promotion') {
        system.ranks.add(row.dan);
        if (row.kind === 'entry') system.entry = true;
      } else if (row.kind === 'observation') {
        system.observed.add(row.dan);
      }
    }
    for (const system of systems.values()) {
      system.complete = system.entry && [...system.observed].every(dan => system.ranks.has(dan));
    }
    return history.filter(row => row.kind !== 'observation' || row.rank_system === 'amateur'
      || !row.date || !systems.get(row.authority)?.complete);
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
  function asianGamesQualifiers(data) {
    if (!isAsianGamesMultiEvent(data)) return {groups:[], rounds:[]};
    const rounds = (data.rounds || []).filter(r => isPrelimRound(r) && r.matches?.length).map(r => {
      const parts = String(r.round_name || '').split(/[｜|]/).slice(1);
      const lead = parts.shift() || '';
      const prefix = /^(中国香港|中国台湾|中[华華][台臺]北|中国|韩国|日本)/.exec(lead);
      const region = regionDisplayText(prefix?.[0]) || '其他代表队';
      const label = [prefix ? lead.slice(prefix[0].length) : lead, ...parts].filter(Boolean).join('｜');
      return {...r, qualifierRegion:region, round_name: ['预选/复赛', region, label || '选拔'].join('｜')};
    });
    const byRegion = new Map();
    for (const r of rounds) {
      if (!byRegion.has(r.qualifierRegion)) byRegion.set(r.qualifierRegion, []);
      byRegion.get(r.qualifierRegion).push(r);
    }
    const regionOrder = ['中国','韩国','日本','中国台湾','中国香港'];
    const rank = r => regionOrder.includes(r) ? regionOrder.indexOf(r) : regionOrder.length;
    const groups = [...byRegion].sort(([a],[b]) => rank(a)-rank(b) || a.localeCompare(b)).map(([region,items]) => ({
      region, rounds:items, games:items.reduce((n,r)=>n+r.matches.length,0),
    }));
    return {groups, rounds};
  }
  function asianGamesProjects(data) {
    if (!isAsianGamesMultiEvent(data)) return [];
    const guangzhou = data.edition.id === 'asian_games_16';
    const teamBundle = data.team_competition || {};
    const teamById = new Map((teamBundle.teams || []).map(t => [t.id,t]));
    const ties = new Map();
    for (const tie of teamBundle.ties || []) {
      if (!ties.has(tie.round_id)) ties.set(tie.round_id,[]);
      ties.get(tie.round_id).push(tie);
    }
    function teamSide(id) {
      const item = teamById.get(id);
      return item ? {id, name_zh:regionDisplayText(item.name_zh?.replace(/^[^｜]+｜/,'')), nationality:item.region} : {id, name_zh:'—'};
    }
    function stageFor(label) {
      if (/(?:^|｜)(?:八强|1\/4决赛)$/.test(label)) return 'quarter';
      if (/｜半决赛$/.test(label)) return 'semi';
      if (/｜金牌赛$/.test(label)) return 'gold';
      if (/｜铜牌赛$/.test(label)) return 'bronze';
      return null;
    }
    return [[guangzhou?'pair':'individual',guangzhou?'混双':'男子个人'],['men','男子团体'],['women','女子团体']].map(([key,title]) => {
      const rounds = (data.rounds || []).filter(r => {
        const parts=String(r.round_name || '').split('｜');
        return parts[0]==='本赛' && parts[1]===title && (r.matches?.length || ties.has(r.id));
      }).sort((a,b) => Number(a.round_order)-Number(b.round_order));
      const stages = {quarter:[], semi:[], gold:[], bronze:[]};
      for (const r of rounds) {
        const stage=stageFor(r.round_name);
        if (!stage) continue;
        const entries = key === 'individual'
          ? (r.matches || []).map(m => ({id:m.id,stage,match:m, sides:participants(m), winner:m.winner_id || m.winner?.id,
            result:matchResult(m)}))
          : (ties.get(r.id) || []).slice().sort((a,b)=>a.tie_number-b.tie_number).map(t => ({
              id:t.id, stage, tie:t, sides:[teamSide(t.team_1_id),teamSide(t.team_2_id)], winner:t.winner_team_id,
              score:key==='pair' ? null:[t.score_1,t.score_2],
              result:key==='pair' ? String(t.notes || '').match(/^赛果：([^；]+)/)?.[1] || '' : '',
            }));
        stages[stage].push(...entries);
      }
      const edges=[];
      function feed(from,to,kind) {
        const win=from.winner;
        if (!win || !from.sides.some(p=>p.id===win)) return;
        const id=kind==='loss' ? from.sides.find(p=>p.id && p.id!==win)?.id : win;
        if (!id) return;
        const candidates = to.filter(n=>n.sides.some(p=>p.id===id));
        if (candidates.length===1) edges.push({from:from.id,to:candidates[0].id,kind});
      }
      stages.quarter.forEach(x=>feed(x,stages.semi,'win'));
      stages.semi.forEach(x=>{feed(x,stages.gold,'win');feed(x,stages.bronze,'loss');});
      return {key,title,rounds,stages,edges,groupDirect:guangzhou && key!=='pair',
        boardCount:rounds.reduce((n,r)=>n+(r.matches || []).length,0),
        tieCount:rounds.reduce((n,r)=>n+(ties.get(r.id)?.length || 0),0)};
    });
  }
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
    const tiedRounds = new Set((data?.team_competition?.ties || []).map(t => t.round_id));
    for (const r of data?.rounds || []) {
      const m = String(r.round_name || '').match(/^本赛｜([^｜]+)｜/);
      if (!m || (!r.matches?.length && !tiedRounds.has(r.id))) continue;
      projects.set(m[1], Boolean(projects.get(m[1]) || tiedRounds.has(r.id)));
    }
    const mixedProjects = projects.size >= 2 && [...projects.values()].some(Boolean) && [...projects.values()].some(x => !x);
    return isNationalGames(data, meta)
      || tid === 'bw_t_c9e5d869ca' && (['bw_e_8b86d16e4b','bw_e_6a34180996'].includes(id) || projects.size >= 2)
      || mixedProjects;
  };
  function nationalGamesProjects(data, scope = 'main') {
    if (!isNationalGames(data)) return [];
    const teams = new Map((data.team_competition?.teams || []).map(t => [t.id,t]));
    const ties = new Map();
    for (const tie of data.team_competition?.ties || []) {
      if (!ties.has(tie.round_id)) ties.set(tie.round_id, []);
      ties.get(tie.round_id).push(tie);
    }
    const groups = new Map();
    for (const round of data.rounds || []) {
      if (!round.matches?.length && !ties.has(round.id)) continue;
      if (isUnclassifiedRound(round) || isSideEventRound(round)) continue;
      if ((scope === 'prelim') !== isPrelimRound(round)) continue;
      const labels = String(round.round_name || '').split('｜');
      const title = labels.length >= 3 ? labels[1] : '其他赛果';
      const label = labels.length >= 3 ? labels : [scope==='prelim'?'预选':'本赛',title,round.round_name];
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push({...round,round_name:label.join('｜')});
    }
    function teamSide(id) {
      return {id,name_zh:String(teams.get(id)?.name_zh || '—').split('｜').at(-1)};
    }
    const order = ['男子个人公开组','女子个人公开组','男子专业个人','女子专业个人','个人赛','男子个人','女子个人','混双','男子团体','女子团体','团体','全民团体','业余团体','资料待核','其他赛果'];
    const groupOrder = k => order.includes(k) ? order.indexOf(k) : order.length;
    return [...groups].sort(([a],[b])=>groupOrder(a)-groupOrder(b)).map(([title,rounds])=>{
      const pair=title==='混双';
      const team=!pair && /团体/.test(title);
      const stages={entry:[],quarter:[],semi:[],gold:[],bronze:[]};
      const explicitStages={'16强':'entry','十六强':'entry','八强':'quarter','8强':'quarter',
        '半决赛':'semi','决赛':'gold','季军赛':'bronze'};
      rounds.sort((a,b)=>a.round_order-b.round_order);
      // Only the verified 2021 projects have an explicitly recorded knockout
      // portion. Never turn Swiss, group standings or placement into a tree.
      const knockout=data.edition.id==='bw_e_1049865ade' && scope==='main';
      if (knockout) for (const r of rounds) {
        const stage=explicitStages[r.round_name.split('｜').at(-1)];
        if (!stage) continue;
        const nodes=pair
          ? (ties.get(r.id) || []).map(t=>({id:t.id,stage,tie:t,sides:[teamSide(t.team_1_id),teamSide(t.team_2_id)],
              winner:t.winner_team_id,result:String(t.notes || '').match(/^赛果：([^；]+)/)?.[1] || ''}))
          : (r.matches || []).map(m=>({id:m.id,stage,match:m,sides:participants(m),
              winner:m.winner_id || m.winner?.id,result:matchResult(m)}));
        stages[stage].push(...nodes);
      }
      const edges=[];
      function feed(sources,targets,kind) {
        for (const from of sources) {
          if (!from.winner || from.sides.length!==2 || !from.sides.every(p=>p.id)
              || from.sides[0].id===from.sides[1].id || !from.sides.some(p=>p.id===from.winner)) continue;
          const id=kind==='loss' ? from.sides.find(p=>p.id!==from.winner).id : from.winner;
          const candidates=targets.filter(to=>to.sides.some(p=>p.id===id));
          if (candidates.length===1) edges.push({from:from.id,to:candidates[0].id,kind});
        }
      }
      feed(stages.entry,stages.quarter,'win');
      feed(stages.quarter,stages.semi,'win');
      feed(stages.semi,stages.gold,'win');
      feed(stages.semi,stages.bronze,'loss');
      const hasChart=stages.quarter.length===4 && stages.semi.length===2 && stages.gold.length===1
        && edges.filter(e=>stages.quarter.some(n=>n.id===e.from)).length===4
        && edges.filter(e=>e.kind==='win' && stages.semi.some(n=>n.id===e.from)).length===2;
      const boardCount=rounds.reduce((n,r)=>n+(r.matches || []).length,0);
      const tieCount=rounds.reduce((n,r)=>n+(ties.get(r.id)?.length || 0),0);
      const n=Number(data.edition.edition_number);
      const expectedBoards=team && n===3 ? 3 : team && n===7 ? (title.startsWith('男') ? 5 : 2) : null;
      return {key:pair?'pair':team?'national-team:'+title:title,title,rounds,stages,edges,hasChart,boardCount,tieCount,expectedBoards,team};
    });
  }
  // Comprehensive competitions may contain independent single-elimination projects.
  // Only an explicit, complete winner tree with verified draw positions may opt in;
  // Swiss, round-robin, team ties and unlinked archival stages remain result lists.
  function multiSportProjects(data, layout = root.GoViewerLayout || (typeof require === 'function' ? require('./viewer-layout.js') : null)) {
    if ((!isChineseMultiSportEdition(data) && !isYouthAgeGroupEdition(data)) || isNationalGames(data)) return [];
    const groups = new Map();
    const tieRounds = new Set((data.team_competition?.ties || []).map(t => t.round_id));
    for (const r of data.rounds || []) {
      const [phase, title, label] = String(r.round_name || '').split('｜');
      if (phase !== '本赛' || !title || !label || (!r.matches?.length && !tieRounds.has(r.id))) continue;
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(r);
    }
    const sizes = {'64强':64,'32强':32,'16强':16,'十六强':16,'八强':8,'8强':8,'半决赛':4,'决赛':2};
    const slotPlayer = (m, slot) => {
      const key = /^(black|white)$/.test(slot) ? slot+'_player' : slot;
      return m[key]?.id || m[key+'_id'];
    };
    return [...groups].map(([title, rounds]) => {
      rounds.sort((a,b) => a.round_order-b.round_order);
      const result = {title, rounds, bracket: null, team: null};
      // Independent projects can share an edition without sharing a team roster,
      // individual bracket, fixtures or standings. Project team data is scoped
      // exclusively by recorded round IDs, never inferred from title wording.
      const ids = new Set(rounds.map(r => r.id));
      const bundle = data.team_competition;
      const ties = (bundle?.ties || []).filter(t => ids.has(t.round_id));
      if (ties.length) {
        const teamIds = new Set(ties.flatMap(t => [t.team_1_id, t.team_2_id]));
        const teams = (bundle.teams || []).filter(t => teamIds.has(t.id));
        const standings = (bundle.standings || []).filter(t => teamIds.has(t.team_id));
        const uniqueRank = rank => {
          const ranked = teams.filter(t => Number(t.finish_rank) === rank);
          return ranked.length === 1 ? ranked[0] : null;
        };
        const champion = uniqueRank(1), runner_up = uniqueRank(2);
        result.team = {...data, rounds, project_key:title,
          team_competition:{...bundle, teams, ties, standings, champion, runner_up},
          champion:null, runner_up:null,
          edition:{...data.edition, bracket_size:null, bye_count:null, finals_type:'团体赛',
            finals_score:null, champion_id:null, runner_up_id:null}};
        return result;
      }
      const stages = rounds.filter(r => sizes[r.round_name.split('｜').at(-1)]).map(r => ({
        ...r, source_round_name:r.round_name, round_name:'本赛｜'+r.round_name.split('｜').at(-1),
      }));
      if (stages.length < 2 || !stages.some(r => r.matches.some(m => m.next_match_id))) return result;
      const size = sizes[stages[0].round_name.split('｜').at(-1)];
      if (stages.length !== Math.log2(size)) return result;
      const edges = [], claimed = new Set();
      for (let i=0;i<stages.length;i++) {
        const r=stages[i], capacity=size/2**(i+1), positions=new Set();
        if (sizes[r.round_name.split('｜').at(-1)]!==2*capacity || !r.matches.length ||
            r.matches.length>capacity || i>0 && r.matches.length!==capacity) return result;
        for (const m of r.matches) {
          const pos=Number(m.draw_order), winner=m.winner?.id || m.winner_id;
          if (!Number.isInteger(pos) || pos<1 || pos>capacity || positions.has(pos) ||
              !winner || !participants(m).some(p=>p.id===winner)) return result;
          positions.add(pos);
          if (i===stages.length-1) { if (m.next_match_id || m.next_slot) return result; continue; }
          const dst=stages[i+1].matches.find(x=>x.id===m.next_match_id);
          if (!dst || !['black','white','participant_1','participant_2'].includes(m.next_slot) ||
              slotPlayer(dst,m.next_slot)!==winner || Number(dst.draw_order)!==Math.ceil(pos/2) ||
              claimed.has(dst.id+':'+m.next_slot)) return result;
          claimed.add(dst.id+':'+m.next_slot);
          edges.push({sourceId:m.id,targetId:dst.id,kind:'winner',player:m.winner?.name_zh || participants(m).find(p=>p.id===winner)?.name_zh || ''});
        }
      }
      const stageIds = new Set(stages.flatMap(r=>r.matches.map(m=>m.id)));
      if (rounds.some(r=>(r.matches || []).some(m=>!stageIds.has(m.id) && (m.next_match_id || m.next_slot)))) return result;
      const final=stages.at(-1).matches[0], champion=participants(final).find(p=>p.id===(final.winner?.id || final.winner_id));
      const runner=participants(final).find(p=>p.id && p.id!==champion?.id);
      if (!champion || !runner) return result;
      const entrants=stages[0].matches.length+2*stages[1].matches.length;
      const bronze=rounds.find(r=>/｜(?:季军赛|三四名决定战)$/.test(r.round_name));
      const thirdPlaceRound=bronze ? {...bronze,source_round_name:bronze.round_name,round_name:'本赛｜季军赛'} : null;
      const scoped={...data,team_competition:null,rounds:[...stages,...(thirdPlaceRound?[thirdPlaceRound]:[])],
        edition:{...data.edition,bracket_size:entrants,bye_count:size-entrants,finals_type:'单局决胜',finals_score:null,champion_id:champion.id,runner_up_id:runner.id},
        champion,runner_up:runner};
      const view={mainRounds:stages,thirdPlaceRound,prelimRounds:[],unclassifiedRounds:[]};
      const plan=resolveBracketLayoutPlan(stages,scoped,edges,layout,{indexedDraw:stages.length>=3});
      if (plan.ok && plan.plan) result.bracket={data:scoped,view,edges};
      return result;
    });
  }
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
  // Source-verified exceptions whose imported round labels omit the format.
  // Longxing changed to group ladders from edition 8 (Sport.gov.cn c22860930).
  // The inaugural Future Stars used two seven-player leagues (Korea Ki-in 1506).
  const isTbcHistoricalStreakQualifier = data => {
    const id = data?.edition?.id;
    const last = {'bw_e_8750d09309':24, 'bw_e_b42dae911d':26}[id];
    if (!last) return false;
    const numbered = (data.rounds || []).map(r => [/^本赛[｜|]连胜选拔[｜|]第(\d+)局$/.exec(r.round_name || ''), r])
      .filter(([n]) => n);
    if (numbered.some(([n, r]) => +n[1] < 1 || +n[1] > last || r.matches?.length !== 1)) return false;
    const set = new Set(numbered.map(([n]) => +n[1]));
    return set.size === numbered.length && (set.size === last
      || (id === 'bw_e_b42dae911d' && set.size === last - 1 && !set.has(25)));
  };
  const isBCRookieWinningStreak = data => {
    if (data.tournament?.id !== 'kr_bc_rookie' || ![11,15].includes(Number(data.edition?.edition_number))) return false;
    // Numbered 20-player winner-stays sequence, then four playoff ties and a best-of-three final.
    const rounds = data.rounds || [];
    const chain = rounds.map(r => [/^本赛[｜|]连胜选拔[｜|]第(\d+)局$/.exec(r.round_name || ''),r.matches || []])
      .filter(([m]) => m).map(([m,ms]) => [Number(m[1]),ms]).sort((a,b)=>a[0]-b[0]);
    if (chain.length !== 19 || !chain.every(([n,ms],i)=>n===i+1&&ms.length===1)) return false;
    const gs=chain.map(x=>x[1][0]);
    const entrants=m => [m.black_player_id||m.participant_1_id||m.black_player?.id||m.participant_1?.id,
                         m.white_player_id||m.participant_2_id||m.white_player?.id||m.participant_2?.id];
    const winner=m=>m.winner_id||m.winner?.id;
    const loss=new Set(), seen=new Set();
    for (let i=0; i<gs.length;i++){
      const ids=entrants(gs[i]),w=winner(gs[i]);
      if (!w || !ids[0] || !ids[1] || ids[0]===ids[1] || !ids.includes(w) || ids.some(id=>loss.has(id))) return false;
      if (i && (!entrants(gs[i]).includes(winner(gs[i-1])) || gs[i-1].next_match_id!==gs[i].id)) return false;
      loss.add(ids.find(id=>id!==w)); ids.forEach(id=>seen.add(id));
    }
    const playoff=rounds.filter(r=>/^六强淘汰赛[｜|](?:首轮|半决赛)/.test(r.round_name || '')).flatMap(r=>r.matches||[]);
    const trials=rounds.filter(r=>/^决赛(?:[｜|]\d+番棋[｜|]|[｜|])?第[123]局$/.test(r.round_name || '')).flatMap(r=>r.matches||[]);
    const playoffPlayers=new Set(playoff.flatMap(entrants));
    const finalPlayers=trials.length ? entrants(trials[0]) : [];
    const fp=new Set(finalPlayers);
    return loss.size===19 && seen.size===20 && playoff.length===4 && playoffPlayers.size===6
      && [...playoffPlayers].every(id=>seen.has(id))
      && trials.length===(Number(data.edition.edition_number)===11?2:3) && fp.size===2
      && trials.every(g=>entrants(g).every(id=>fp.has(id))&&fp.has(winner(g)))
      && playoff.filter(g=>!g.next_match_id || trials.some(f=>f.id===g.next_match_id)).length===2
      && playoff.every(g=>winner(g)&&entrants(g).includes(winner(g))
        && [...playoff,...trials].some(ng=>ng.id===g.next_match_id&&entrants(ng).includes(winner(g))));
  };
  // Documentary personal ladders use a single defending player, not two teams or a binary bracket.
  const isIndividualChallengeLadder = data => {
    if (data?.edition?.finals_type !== '个人擂台（单局攻守）') return false;
    const rounds = (data.rounds || []).filter(r => r.matches?.length);
    return rounds.length > 0 && rounds.every(r =>
      /^个人擂台｜(?:[四五六七八九]段组|总擂主决战)$/.test(r.round_name || ''));
  };
  const isHistoricalStreakQualifier = data => data.tournament?.id === 'kr_sbs_streak'
    || isTbcHistoricalStreakQualifier(data)
    || isBCRookieWinningStreak(data)
    // Dong Suh Foods and the KBA's historic draws: editions 1–4 used a winning-streak phase before the knockout.
    || (data.tournament?.id === 'kr_maxim' && [1, 2, 3, 4].includes(Number(data.edition?.edition_number)))
    || (data.tournament?.id === 'kr_pawang' && [35, 36, 37].includes(Number(data.edition?.edition_number)))
    || (data.tournament?.id === 'kr_bc_rookie' && [12, 13, 14].includes(Number(data.edition?.edition_number)));
  // The 2025 Mungyeong board publishes two different elimination draws.
  // Validate the winner arrows separately before treating the edition as parallel.
  function mungyeong18ClassStages(data) {
    if ((data?.edition?.id !== 'kr_mungyeong_18') || data?.tournament?.id !== 'kr_mungyeong') return null;
    const source=data.rounds||[];
    const specs=[
      ['公开最强部',[['64强',32],['32强',16],['16强',8],['8强',4],['4强',2],['决赛',1]]],
      ['女子公开最强部',[['32强',5],['16强',8],['8强',4],['4强',2],['决赛',1]]]
    ];
    const groups=[];
    const side=(m,s)=>m?.[s==='%1'?'participant_1_id':s==='%2'?'participant_2_id':s+'_player_id']
      || m?.[s==='%1'?'participant_1':s==='%2'?'participant_2':s+'_player']?.id;
    const slotMap={black:'black',white:'white',participant_1:'%1',participant_2:'%2'};
    for (const [prefix, spec] of specs) {
      const rr=spec.map(([name,count])=>source.find(r=>r.round_name===prefix+name && r.matches?.length===count));
      if (rr.some(r=>!r)) return null;
      const used=new Set();
      for (let i=0;i<rr.length;i++) for (const m of rr[i].matches) {
        const winner=m.winner_id||m.winner?.id;
        const pair=[side(m,'black')||side(m,'%1'),side(m,'white')||side(m,'%2')];
        if(!winner||!pair[0]||!pair[1]||pair[0]===pair[1]||!pair.includes(winner)) return null;
        if(i===rr.length-1) {if(m.next_match_id)return null;continue;}
        const t=rr[i+1].matches.find(a=>a.id===m.next_match_id);
        const key=t?.id+':'+m.next_slot;
        if(!t||!slotMap[m.next_slot]||side(t,slotMap[m.next_slot])!==winner||used.has(key)
           || (m.date&&t.date&&m.date>t.date)) return null;
        used.add(key);
      }
      groups.push(rr);
    }
    return source.filter(r=>r.matches?.length).length===11 ? groups : null;
  }
  // Preserve 2014 title-selection business numbers. The stored ordinal rounds
  // remain archival buckets, but drawing them as one elimination tournament
  // silently combines three different national-team qualification slots.
  function guksu2014ClassStages(data) {
    const id=data?.edition?.id;
    if (id!=='kr_guksu_select_2014'||data?.tournament?.id!=='kr_guksu_select'
        ||data.edition.finals_type!=='三支独立单淘汰（选出3人）') return null;
    const rows=new Map(), incoming=new Map();
    for (const r of (data.rounds||[])) {
      const st=Number(/第([1-7])轮/.exec(r.round_name||'')?.[1]);
      if (!st) return null;
      for (const m of (r.matches||[])) {
        if(!m.id||rows.has(m.id))return null;
        rows.set(m.id,{st,m});
      }
    }
    if (rows.size!==229) return null;
    const gates=[
      ['pro_m_c9a2fedb719315a6','kim_seungjae','金升宰晋级线',[16,32,16,8,4,2,1]],
      ['pro_m_d3d56d86d500eb06','kang_dongyun','姜东润晋级线',[14,30,15,8,4,2,1]],
      ['pro_m_67aec828db882473','p_91d1663e707f','金显灿晋级线',[15,31,15,8,4,2,1]]
    ];
    const byeFeeds=new Set(['pro_m_ae55f3019bd60d12','pro_m_7454bf92c33e7a77']);
    const wins=m=>m.winner_id||m.winner?.id;
    const slots=m=>({black:m.black_player_id||m.black_player?.id,white:m.white_player_id||m.white_player?.id,
       participant_1:m.participant_1_id||m.participant_1?.id,participant_2:m.participant_2_id||m.participant_2?.id});
    const assigned=new Set(), used=new Set();
    let skips=0;
    for (const [i,{st,m}] of rows) {
      const w=wins(m), pair=[slots(m).black||slots(m).participant_1,slots(m).white||slots(m).participant_2];
      if(!w||!pair[0]||!pair[1]||pair[0]===pair[1]||!pair.includes(w))return null;
      if (!m.next_match_id) {
        if(st!==7||!gates.some(g=>g[0]===i&&g[1]===w))return null;
        continue;
      }
      const d=rows.get(m.next_match_id), sl=String(m.next_slot||''), k=m.next_match_id+':'+sl;
      if(!d||!sl||slots(d.m)[sl]!==w||used.has(k)||!m.date||!d.m.date||m.date>d.m.date)return null;
      if(d.st!==st+1){
        if(!(st===2&&d.st===4&&byeFeeds.has(i)))return null;
        skips++;
      }
      used.add(k);
      if(!incoming.has(d.m.id))incoming.set(d.m.id,[]);
      incoming.get(d.m.id).push(i);
    }
    if(skips!==2||used.size!==226)return null;
    const virtual=[];
    for(let gi=0;gi<gates.length;gi++){
      const [finalId,win,label,counts]=gates[gi];
      if(!rows.has(finalId)||wins(rows.get(finalId).m)!==win)return null;
      const rounds=Array.from({length:7},()=>[]);
      const todo=[finalId];
      for(const i of todo) {
        if(assigned.has(i))return null;
        assigned.add(i);
        const e=rows.get(i);rounds[e.st-1].push(e.m);
        todo.push(...(incoming.get(i)||[]));
      }
      for(let st=0;st<7;st++) {
        const ms=rounds[st];if(ms.length!==counts[st])return null;
        const dates=ms.map(m=>m.date).sort();
        virtual.push({id:id+'_known_'+gi+'_'+(st+1),edition_id:id,round_order:10*gi+st+1,
          round_name:label+'｜'+(st===6?'出线决定战':'第'+(st+1)+'轮'),
          date_range:dates.at(0)===dates.at(-1)?dates.at(0):dates.at(0)+' ～ '+dates.at(-1),matches:ms});
      }
    }
    return assigned.size===229 ? virtual : null;
  }

  function hwaseong2017ClassStages(data) {
    if (data?.edition?.id !== 'kr_hwaseong_challenge_2017' || data?.tournament?.id !== 'kr_hwaseong_challenge'
        || data.edition.finals_type !== '三组独立单淘汰') return null;
    const specs = [
      ['一般组',['第1轮','第2轮','第3轮','16强','8强','半决赛','决赛'],[3,32,16,8,4,2,1],'p_673467506839'],
      ['KB联赛组',['第1轮','16强','8强','半决赛','决赛'],[3,8,4,2,1],'byun_sangil'],
      ['元老及女子组',['第1轮','16强','8强','半决赛','决赛'],[8,8,4,2,1],'p_5433653f5a25'],
    ];
    const active = (data.rounds || []).filter(r => r.matches?.length);
    if (active.length !== 17) return null;
    const groups=[], all=new Set(), used=new Set();
    for (const [label,names,shape,champion] of specs) {
      const rs=names.map((name,i) => active.find(r => r.round_name === label+'｜'+name && r.matches.length===shape[i]));
      if (rs.some(r=>!r) || (rs.at(-1).matches[0].winner?.id || rs.at(-1).matches[0].winner_id) !== champion) return null;
      for (let i=0;i<rs.length;i++) for (const m of rs[i].matches) {
        const winner=m.winner?.id || m.winner_id;
        if (!m.id || all.has(m.id) || !winner || !participants(m).some(p=>p.id===winner)) return null;
        all.add(m.id);
        if (i===rs.length-1) { if(m.next_match_id || m.next_slot) return null; continue; }
        const target=rs[i+1].matches.find(t=>t.id===m.next_match_id);
        const map={black:'black_player',white:'white_player',participant_1:'participant_1',participant_2:'participant_2'};
        const k=map[m.next_slot];const slot=target && k && (target[k]?.id || target[k+'_id']);
        const dest=target?.id+':'+m.next_slot;
        if (slot!==winner || used.has(dest) || !m.date || !target?.date || m.date>target.date) return null;
        used.add(dest);
      }
      groups.push(rs);
    }
    return all.size===107 && used.size===104 ? groups : null;
  }
  const isParallelClassKnockout = data => ['jp_k_open','bw_t_9c540fcd03'].includes(data.tournament?.id) || Boolean(mungyeong18ClassStages(data)) || Boolean(guksu2014ClassStages(data)) || Boolean(hwaseong2017ClassStages(data));
  const hasStaggeredEarlyKnockout = data => {
    const id = data.edition?.id;
    if (['tw_zhonghuan_2009', 'tw_zhonghuan_2010'].includes(id)) return true;
    // First Kansai women's tournament: nine entrants opened in round 2
    // and the two finalists opened in round 3. Verify every recorded feeder.
    if (id === 'bw_e_cfdda1689d' && data.tournament?.id === 'bw_t_52becaef94') {
      const rs = (data.rounds || []).filter(r => r.matches?.length)
        .sort((a,b) => a.round_order - b.round_order);
      if (rs.map(r => r.matches.length).join(',') !== '3,6,4,2,1') return false;
      const winner = m => m.winner?.id || m.winner_id;
      return rs.slice(0,-1).every((r,i) => r.matches.every(m => {
        const next = rs[i+1].matches.find(t => t.id === m.next_match_id);
        return !!next && !!winner(m) && hasPlayer(next, {id: winner(m)});
      }));
    }

    // Xinhua's first TV Asia draw: three first-round games, then the three
    // winners redrew and one received a bye directly to the final.
    if (id === 'tv_asia_01' && data.tournament?.id === 'tv_asia'
        && data.edition?.draw_policy === 'redraw' && Number(data.edition?.bye_count) === 1
        && Number(data.edition?.bracket_size) === 6) {
      const active = (data.rounds || []).filter(r => r.matches?.length);
      const first = active.find(r => r.round_name === '本赛｜第1轮')?.matches || [];
      const semi = active.find(r => r.round_name === '半决赛')?.matches || [];
      const final = active.find(r => r.round_name === '决赛')?.matches || [];
      const winner = m => m.winner?.id || m.winner_id;
      const route = (from,to) => from.next_match_id === to.id
        && ['black','white','participant_1','participant_2'].includes(from.next_slot)
        && (to[({black:'black_player_id', white:'white_player_id',participant_1:'participant_1_id',participant_2:'participant_2_id'})[from.next_slot]]
          || to[({black:'black_player',white:'white_player',participant_1:'participant_1',participant_2:'participant_2'})[from.next_slot]]?.id) === winner(from);
      return active.length === 3 && first.length === 3 && semi.length === 1 && final.length === 1
        && first.every(m => winner(m)) && first.filter(m => route(m,semi[0])).length === 2
        && first.filter(m => route(m,final[0])).length === 1 && route(semi[0],final[0]);
    }
    // Korea Ki-in's Olleh Cup used freshly paired rounds, with seeds
    // joining at different rounds. A fixed
    // bracket cannot represent that format. Keep it in list mode only when
    // the complete confirmed winner path and match counts still agree.
    if (data.tournament?.id === 'kr_olleh' && ['kr_olleh_01','kr_olleh_2011','kr_olleh_2012','kr_olleh_2013'].includes(id)) {
      const inaugural = id === 'kr_olleh_01';
      const counts = inaugural ? [24, 24, 12, 12, 12, 8, 4, 2, 1] : [40, 28, 16, 8, 4, 2, 1];
      const topSeedRound = inaugural ? 5 : 2;
      const stages = counts.map(() => []);
      for (const round of data.rounds || []) {
        const label = round.round_name || '';
        const number = /^(?:本赛(?:[｜|])?)?第?([1-7])轮/.exec(label)
          || /[（(]([4-6])轮[）)]$/.exec(label);
        if (number) stages[Number(number[1]) - 1].push(...(round.matches || []));
        else if (label === '半决赛') stages.at(-2).push(...(round.matches || []));
        else if (/^决赛第1局$/.test(label)) stages.at(-1).push(...(round.matches || []));
      }
      if (stages.some((stage, i) => stage.length !== counts[i])) return false;
      const slots = {black: 'black_player', white: 'white_player',
        participant_1: 'participant_1', participant_2: 'participant_2'};
      for (let i = 0; i < stages.length - 1; i++) {
        const next = new Map(stages[i + 1].map(match => [match.id, match]));
        const used = new Set();
        const players = new Set();
        for (const match of stages[i]) {
          const target = next.get(match.next_match_id);
          const slot = slots[match.next_slot];
          const winner = match.winner_id || match.winner?.id;
          if (!target || !slot || !winner || players.has(winner)
            || (target[slot + '_id'] || target[slot]?.id) !== winner
            || (match.date && target.date && match.date >= target.date)) return false;
          const key = target.id + ':' + slot;
          if (used.has(key)) return false;
          used.add(key);
          players.add(winner);
        }
        if (i === topSeedRound - 1 && (inaugural ? ['lee_sedol','park_junghwan','lee_changho','choi_cheolhan']
          : id === 'kr_olleh_2013' ? ['lee_sedol','park_junghwan','kim_jiseok','choi_cheolhan'] : [])
          .some(player => players.has(player) || ![...next.values()].some(match =>
            Object.values(slots).some(slot => (match[slot + '_id'] || match[slot]?.id) === player)))) return false;
      }
      return true;
    }
    // Published Taiwan draws with round-one winners split between rounds two and three.
    // A regular bracket invents feeders here. Require the verified counts AND every early link,
    // so a missing or broken feed still raises a warning if the records change later.
    const plans = {
      tw_lizhao_02: [['本赛入围赛第1轮', 18], ['本赛入围赛第2轮', 3], ['16强赛', 8], 13],
      tw_aixin_2009: [['本赛第1轮', 18], ['本赛第2轮', 4], ['本赛16强', 8], 12],
      tw_aixin_2010: [['本赛｜第1轮', 22], ['本赛｜第1-1轮', 7], ['本赛16强', 8], 9],
      tw_aixin_2007: [['本赛第2轮', 9], ['本赛入围补赛', 1], ['本赛8强', 4], 7, ['本赛第1轮', 18]],
      tw_donggang_06: [['本赛第1轮', 12], ['本赛第2轮', 11], ['本赛16强', 8], 1],
      tw_donggang_07: [['本赛第1轮', 17], ['本赛第2轮', 6], ['本赛16强', 8], 6],
      tw_donggang_09: [['本赛46强', 23], ['本赛第1轮加赛', 7], ['本赛16强', 8], 9],
      tw_donggang_10: [['本赛｜第1轮', 24], ['本赛｜第1-1轮', 9], ['本赛16强', 8], 7],
      tw_donggang_11: [['本赛｜第1轮', 22], ['本赛｜第1-1轮', 7], ['本赛16强', 8], 9],
      tw_qisheng_01: [['本赛第1轮', 8], ['本赛第2轮', 4], ['本赛8强', 4], 4],
      tw_qisheng_07: [['本赛第1轮', 18], ['本赛第2轮', 18], ['本赛第3轮', 16], 14],
      tw_qisheng_11: [['本赛69强', 16], ['本赛第2轮', 21], ['本赛32强', 16], 11],
      tw_qisheng_14: [['本赛69强', 21], ['本赛48强', 16], ['本赛32强', 16], 16],
      tw_guoshou_16: [['本赛第1轮', 21], ['本赛第2轮', 16], ['本赛32强', 16], 16],
      tw_guoshou_18: [['第1轮', 11], ['第2轮', 16], ['第3轮', 16], 11],
      tw_guoshou_19: [['本赛第1轮', 18], ['本赛第2轮', 18], ['本赛32强', 16], 14],
      tw_guoshou_22: [['本赛｜第1轮', 22], ['本赛｜第2轮', 16], ['本赛｜第3轮', 16], 16],
      // Haifong's published Qisheng draws explicitly feed the first two rounds into the round of 32.
      tw_qisheng_12: [['1回', 20], ['2回', 16], ['3回', 16], 16],
      tw_qisheng_13: [['1回', 16], ['2回', 14], ['3回', 16], 16],
      tw_qisheng_08: [['第1轮', 21], ['第2轮', 20], ['第3轮', 16], 12],
      tw_qisheng_10: [['第1轮', 13], ['第2轮', 16], ['第3轮', 16], 13]
    };
    const spec = plans[id];
    if (!spec) return false;
    const [first, middle, last] = spec.slice(0, 3).map(([name, count], i) => {
      if (id === 'tw_aixin_2010' && i === 1) {
        // November 2 and November 7 were two sittings of the same play-in stage.
        const games = (data.rounds || []).filter(r => r.round_name === name).flatMap(r => r.matches || []);
        return games.length === count ? games : undefined;
      }
      return (data.rounds || []).find(r => r.round_name === name && (r.matches || []).length === count)?.matches;
    });
    if (!first || !middle || !last) return false;
    const map = rows => new Map(rows.map(m => [m.id, m]));
    const m2 = map(middle), m3 = map(last), used = new Set();
    const slots = {black: 'black_player_id', white: 'white_player_id',
      participant_1: 'participant_1_id', participant_2: 'participant_2_id'};
    const valid = (from, to) => {
      const player = from.winner_id || from.winner?.id;
      const slot = from.next_slot;
      const key = to && to.id + '::' + slot;
      if (!key || used.has(key) || !player || !slots[slot]) return false;
      if ((to[slots[slot]] || to[slot]?.id) !== player) return false;
      if (from.date && to.date && from.date > to.date) return false;
      used.add(key);
      return true;
    };
    // In the inaugural Aixin, two winners from the second round played a single
    // extra elimination. Every first-round winner still had to reach round two.
    if (spec[4]) {
      const [name, count] = spec[4];
      const prefix = (data.rounds || []).find(r => r.round_name === name && (r.matches || []).length === count)?.matches;
      const early = map(first);
      if (!prefix || !prefix.every(from => valid(from, early.get(from.next_match_id)))) return false;
    }
    let skips = 0;
    for (const from of first) {
      const skip = m3.get(from.next_match_id);
      if (skip) skips += 1;
      if (!valid(from, skip || m2.get(from.next_match_id))) return false;
    }
    return skips === spec[3] && middle.every(from => valid(from, m3.get(from.next_match_id)));
  };
  // In the second Guksu, the tie playoff and the seven played title games are
  // two matches of series, not consecutive knockout rounds of one single-game tree.
  const isHistoricalSeriesSequence = data => {
    if (data.edition?.id === 'kr_top_vs_young_1982') {
      const rs = (data.rounds || []).filter(r => r.matches?.length).sort((a,b) => a.round_order - b.round_order);
      return rs.length === 12 && rs.every((r,i) =>
        r.round_name === `系列赛｜第${i+1}局` && r.matches.length === 1
        && !r.matches[0].next_match_id && Boolean(r.matches[0].winner?.id || r.matches[0].winner_id));
    }
    if (data.edition?.id !== 'bw_e_30263d0b8e') return false;
    const rounds = data.rounds || [];
    const qualifier = rounds.find(r => r.round_name === '挑战者决定战（三番棋）')?.matches || [];
    const title = rounds.find(r => r.round_name === '冠军挑战赛')?.matches || [];
    const win = m => m.winner_id || m.winner?.id;
    const players = m => [m.black_player_id || m.participant_1_id || m.black_player?.id || m.participant_1?.id,
      m.white_player_id || m.participant_2_id || m.white_player?.id || m.participant_2?.id].sort().join('|');
    if (qualifier.length !== 3 || title.length !== 7 || !qualifier.every(m => win(m) && players(m) === players(qualifier[0]))) return false;
    const contender = qualifier.map(win).find(w => qualifier.filter(m => win(m) === w).length === 2);
    return Boolean(contender && title.every(m => win(m) && win(m) === win(title[0]) && players(m) === players(title[0]))
      && win(title[0]) !== contender && players(title[0]).split('|').includes(contender)
      && qualifier.some(m => m.next_match_id === title[0].id && win(m) === contender));
  };
  // The 16th Tengen's original draw records one double loss in the last 16.
  // The opponent on the adjoining branch bypasses the quarterfinal rather than
  // inventing a game. Verify the rest of the published bracket before using that exception.
  const hasHistoricalDoubleLossRoute = data => {
    if (data.edition?.id !== 'jp_tengen_016' || Number(data.edition?.bracket_size) !== 33
        || Number(data.edition?.bye_count) !== 31) return false;
    const names = ['本赛入围赛', '本赛32强', '本赛16强', '本赛8强', '本赛半决赛', '本赛｜挑战者决定战', '决赛｜挑战五番棋'];
    const counts = [1, 16, 8, 3, 2, 1, 4];
    const rounds = data.rounds || [];
    const g = names.map((name, ix) => rounds.find(r => r.round_name === name
      && (r.matches || []).length === counts[ix])?.matches);
    if (g.some(list => !list)) return false;
    const finalIn = g[6].slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''))[0].id;
    const slotIds = {black: 'black_player_id', white: 'white_player_id',
      participant_1: 'participant_1_id', participant_2: 'participant_2_id'};
    const winnerOf = m => m.winner_id || m.winner?.id;
    const entrantIds = m => [m.black_player_id || m.participant_1_id, m.white_player_id || m.participant_2_id];
    if (new Set(g[0].concat(g[1]).flatMap(entrantIds)).size !== 33) return false;
    const byId = new Map(g.flatMap((ms, stage) => ms.map(m => [m.id, [m, stage]])));
    const occupied = new Set();
    const outs = [];
    for (let st = 0; st < 7; st += 1) {
      for (const m of g[st]) {
        if (st === 6) {
          if (m.next_match_id || !winnerOf(m)) return false;
          continue;
        }
        if (m.id === 'bw_m_145511') {
          if (st !== 2 || winnerOf(m) || m.next_match_id || m.next_slot || m.match_status !== 'decided'
              || m.result_method !== 'double_loss') return false;
          outs.push('double_loss');
          continue;
        }
        const found = byId.get(m.next_match_id);
        if (!found || !winnerOf(m) || !slotIds[m.next_slot]) return false;
        const [target, targetStage] = found;
        if (targetStage !== st + 1) {
          if (st !== 2 || targetStage !== 4 || m.id !== 'hotongo_m_22885' || target.id !== 'hotongo_m_22895') return false;
          outs.push('quarterfinal_bypass');
        }
        if (targetStage === 6 && target.id !== finalIn) return false;
        if ((target[slotIds[m.next_slot]] || target[m.next_slot]?.id) !== winnerOf(m)
            || (m.date && target.date && m.date > target.date)) return false;
        const key = target.id + ':' + m.next_slot;
        if (occupied.has(key)) return false;
        occupied.add(key);
      }
    }
    return outs.length === 2 && outs.includes('double_loss') && outs.includes('quarterfinal_bypass');
  };
  const isMixedEliminationDraw = data =>
    (data.tournament?.id === 'longxing_cn' && Number(data.edition?.edition_number) >= 8)
    || data.edition?.id === 'kr_future_01'
    || isHistoricalStreakQualifier(data)
    || isParallelClassKnockout(data)
    || hasStaggeredEarlyKnockout(data)
    || hasHistoricalDoubleLossRoute(data)
    || (data.tournament?.id === 'wangzhongwang' && Number(data.edition?.edition_number) === 1);
  const isRyuseiLadderRound = (data, round) => data.tournament?.id === 'jp_ryusei'
    && /^本戦｜[A-H]组$/.test(round.round_name || '');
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

  function editionFormatChip(data, meta = {}) {
    if (isTeamCompetition(data, meta)) {
      const teams = data.team_competition?.teams || [];
      const regular = (data.team_competition?.standings || []).filter(row => row.phase === 'regular');
      const latest = Math.max(0, ...regular.map(row => row.after_round));
      const year = Number(data.edition?.year);
      const historicalLeagueSize = year === 1999 ? 10 : year >= 2000 && year <= 2016 ? 12
        : year >= 2017 && year <= 2018 ? 14 : year >= 2019 && year <= 2024 ? 16 : null;
      const teamCount = data.tournament?.id === 'cwql'
        ? (teams.length === historicalLeagueSize || regular.filter(row => row.after_round === latest).length === teams.length ? teams.length : 0)
        : teams.length;
      return [teamCount && `${teamCount} 队`, `${mainStagePlayers(data).length} 人`,
        data.edition?.finals_type || '团体赛'].filter(Boolean).join(' · ');
    }
    const sizeLabel = data?.edition?.bracket_size ? `${data.edition.bracket_size} 人` : '';
    if (isSingleGameFinal(data, meta)) return sizeLabel;
    return `${sizeLabel || '对阵'} · ${data?.edition?.finals_type || '番棋'}`;
  }
  const isPublicMode = () => typeof window !== 'undefined' && window.GO_STATS_DATA_MODE === 'public';
  const resultMethod = m => String(m.result_method || '').trim().toLowerCase();
  const resultTokens = (m, pattern) => [m.result_type, m.result_detail].some(value => pattern.test(String(value || '')));
  const isNoResult = m => resultMethod(m) !== 'draw' && (resultMethod(m) === 'no_result' ||
    m.match_status === 'no_result' || resultTokens(m, /无胜负|無勝負|无结果|無結果|no result|no_result/));
  const isDraw = m => resultMethod(m) === 'draw' || (!isNoResult(m) && resultTokens(m, /和棋|和局|平局|draw|jigo|持碁/i));
  const drawLabel = m => /^(无胜负|無勝負)$/.test(String(m.result_detail || m.result_type || '').trim()) ? '无胜负' : '和棋';
  const isForfeit = m => ['forfeit', 'walkover'].includes(resultMethod(m)) || (
    !['resignation', 'points', 'timeout', 'penalty', 'draw', 'no_result'].includes(resultMethod(m)) &&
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
  const winnerId = m => (!m || isDraw(m) || matchStatus(m) !== 'decided')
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
  function winText(m) {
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
    if (m.series_score && (isGenericWin(detail) || detail === `${m.series_score} 胜出`)) {
      return `${m.series_score} 胜出`;
    }
    return winText(m) || '—';
  }
  const winnerLabel = m => !winnerId(m) ? '' : matchResult(m).replace(resultColor, '').replace(/^—$/, '胜') || '胜';
  const editionPlayers = data => (data.roster || collectPlayers({edition:data})).slice().sort((a,b)=>a.name_zh.localeCompare(b.name_zh,'zh-CN'));
  const isGroupedPlayerLabel = player => /^(?:(?:[韩韓中日台]|韩国|中国|日本|外援)\s*\d+[-－—]\d+|台第[一二三四五六七八九十]+位|日大三冠)$/.test(player?.name_zh || '');
  function mainStagePlayers(data) {
    if (!data) return [];
    const byId = new Map();
    const add = p => {
      if (p?.id && !isGroupedPlayerLabel(p) && !byId.has(p.id)) byId.set(p.id, p);
    };
    if (isTeamCompetition(data)) {
      for (const t of data.team_competition?.teams || []) {
        for (const p of t.players || []) add(p);
      }
      for (const r of roundsForView(data).mainRounds || []) {
        for (const m of r.matches || []) {
          [...participants(m), m.winner].forEach(add);
          for (const g of m.subgames || []) [...participants(g), g.winner].forEach(add);
        }
      }
    } else {
      const {mainRounds} = roundsForView(data);
      for (const r of mainRounds || []) {
        for (const m of r.matches || []) {
          [...participants(m), m.winner].forEach(add);
          for (const g of m.subgames || []) [...participants(g), g.winner].forEach(add);
        }
      }
      [data.champion, data.runner_up, data.third_place, data.fourth_place].forEach(add);
      for (const grp of data.podium_groups || []) {
        add(grp.champion);
        add(grp.runner_up);
      }
      if (!byId.size && !(data.rounds || []).length) {
        return editionPlayers(data).filter(p => !isGroupedPlayerLabel(p));
      }
    }
    return [...byId.values()].sort((a, b) => (a.name_zh || '').localeCompare(b.name_zh || '', 'zh-CN'));
  }
  const hasPlayer = (m, p) => participants(m).some(q => samePlayer(q, p));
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
    const year = startYear || endYear || (Number.isFinite(fallback) && fallback > 0 ? fallback : null);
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
    if (!['cctv', 'jinro', 'mingyueshan_women_invitational'].includes(series)) return '';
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
  const PRELIM_ROUND_NAME = /预选|予選|预赛|复赛|资格|本选|初赛|选拔|선발/;
  function isPrelimRoundName(name) { return PRELIM_ROUND_NAME.test(String(name || '')); }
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
  function aggregateSeries(round, finalId) {
    const matches = round?.matches || [];
    if (matches.length <= 2) {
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
      if (!a.id || !b.id) return matches;
      const key = [a.id, b.id].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, {a, b, games: []});
      pairs.get(key).games.push(m);
    }
    // A partial semifinal can have just one pair. Two ordinary single games
    // remain separate; unrelated multi-pair rounds must never be collapsed.
    if (pairs.size > 2 || ![...pairs.values()].some(p => p.games.length > 1)) return matches;
    return [...pairs.values()].map((pair, i) => {
      if (pair.games.length === 1) return pair.games[0];
      const games = orderSeriesGames(pair.games, round);
      const aWins = games.filter(g => samePlayer(g.winner, pair.a)).length;
      const bWins = games.filter(g => samePlayer(g.winner, pair.b)).length;
      const declared = round.series_winner_id || games.find(g => g.series_winner_id)?.series_winner_id;
      const declaredWinner = [pair.a, pair.b].find(p => p.id === declared);
      const complete = aWins + bWins === games.length && aWins !== bWins;
      const winner = declaredWinner || (complete ? (aWins > bWins ? pair.a : pair.b) : {});
      const subgames = effectiveSeriesGames(games, winner);
      const first = samePlayer(winner, pair.b) ? pair.b : pair.a;
      const second = samePlayer(first, pair.a) ? pair.b : pair.a;
      const declaredScore = round.series_score || games.find(g => g.series_score)?.series_score;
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
        player_scores: numeric && winner.id ? [numeric[1], numeric[2]] : [
          games.filter(g => samePlayer(g.winner, first) && !isNoResult(g)).length,
          games.filter(g => samePlayer(g.winner, second) && !isNoResult(g)).length],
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
    if (games.length === 1) return games[0];
    const [a, b] = participants(games[0]);
    if (!a.id || !b.id || !games.every(g => {
      const ids = participants(g).map(p => p.id);
      return ids.includes(a.id) && ids.includes(b.id);
    })) return null;
    const ordered = orderSeriesGames(games, round);
    const declared = games.find(g => g.series_winner_id)?.series_winner_id;
    const winner = [a, b].find(p => p.id === (declared || data.champion?.id)) || {};
    const subgames = effectiveSeriesGames(ordered, winner);
    const first = samePlayer(winner, b) ? b : a, second = samePlayer(first, a) ? b : a;
    const wins = p => games.filter(g => !isNoResult(g) && samePlayer(g.winner, p)).length;
    const score = data.edition?.finals_score || games.find(g => g.series_score)?.series_score || `${wins(first)}-${wins(second)}`;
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
      const known = participants(g).some(p => samePlayer(p, first)) && participants(g).some(p => samePlayer(p, g.winner));
      const label = isDraw(g) || status === 'no_result' ? matchResult(g) : status === 'scheduled' ? '待赛'
        : status === 'decided' && known ? (won ? '胜' : '负') : pendingLabel();
      const symbol = label === '和棋' ? '和' : label === '无胜负' ? '—' : status === 'scheduled' ? '…'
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
  // 目录只用明确的局次或台次，不用签表位置、流水号或分页顺序补号。
  function matchListGameLabel(game, roundName, edition, boardNumber = game.board_number) {
    // 单台擂台赛的每局都可能记为第 1 台。
    const ordinal = labelledSeriesOrdinal(game.display_round) || seriesGameOrdinal(game, roundName);
    if (Number.isSafeInteger(ordinal) && ordinal > 0) return `第${ordinal}局`;
    const board = Number(boardNumber);
    if (Number.isSafeInteger(board) && board > 0 && !/擂台/.test(edition?.finals_type)) {
      return `第${board}${edition?.id === 'bw_e_6713437973' ? '局' : '台'}`;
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
  function canonicalStageLabel(roundName, tournamentId = '', editionId = '', options = {}) {
    const original = String(roundName || '').trim().replace(/积分编排(?:赛)?/g, '积分赛');
    if (!original) return '';
    const isCompilation = Boolean(options?.isCompilation) || COMPILATION_TOURNAMENTS.has(tournamentId);
    if (/^历史(?:索引|赛段)[（(]空[）)]$/.test(original)) return '历史索引（空）';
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
    if (/_pq_/.test(round.id || '') || PRELIM_STAGE_PREFIX.test(name) || PARKED_PRELIM_NAME.test(name)) return true;
    if (/^本赛\s*[｜|]/.test(name)) return false;
    if (/预选|预赛|复赛|初赛|本选|予選|予戦|예선|선발전|选拔|ファースト/.test(name.replace(/\s+/g,''))) return true;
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
    /^历史(?:索引|赛段)[（(]空[）)]$/.test(String(round.round_name || '').trim()) && !round.matches?.length;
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
  const isLeagueRound = round => {
    const name = String(round?.round_name || '');
    const core = leagueCoreName(round);
    if (isGroupTableRound(round)) return true;
    if (/→|->|加赛|加賽|プレーオフ|勝者|胜者|败者|敗者|決定戦|决定战|决定赛|決定賽/.test(core)) return false;
    if (/循环|循環|リーグ|积分编排|积分赛|^升段积分赛[｜|]|(?:^|[｜|])积分赛(?:[｜|]|$)/.test(core)) return true;
    return LEAGUE_STAGE_PREFIX.test(name) && !KNOCKOUT_CORE.test(core);
  };
  const isVagueRound = round => /^(?:本赛|本戦|赛果记录)[｜|]\d{4}-/.test(round?.round_name || '');
  const PLACEHOLDER_ROUND_RE = /待核|未载|补录|未知|暂存|容器/;
  const isSemifinalRoundName = round => /半决赛|準決賽/.test(round?.round_name || '');
  const PRELIM_REGION_ORDER = ['中国', '日本', '韩国', '中国台湾', '综合预选', '预选/复赛', '其他地区'];
  // 台湾棋战的赛段名常混用繁简（「挑戰赛」= 繁「戰」+ 简「赛」），
  // 只在判定头衔赛/决赛时归一到同一写法，避免整段被当普通淘汰轮。
  const FINAL_NAME_VARIANTS = {戰: '战', 賽: '赛'};
  const finalNameVariants = name => String(name || '').replace(/[戰賽]/g, ch => FINAL_NAME_VARIANTS[ch]);
  function isFinalRound(round, options = {}) {
    const raw = String(round?.round_name || '').trim();
    if (isExhibitionRound(raw) || isPrelimRound(round) || isSideEventRound(round) || isUnclassifiedRound(round)) return false;
    if (STAGE_CHALLENGER_DECIDER_RE.test(raw) || STAGE_CHALLENGER_LEAGUE_RE.test(raw)) return false;
    if (STAGE_FINAL_EXCLUDE_EXACT_TOURNAMENT_RE.test(raw)) return false;
    const name = finalNameVariants(raw
      .replace(LEAGUE_STAGE_PREFIX, '')
      .replace(/^(?:本戦)?決勝トーナメント[｜|]/, ''));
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
  function combineFinalSeriesRounds(rounds) {
    const groups = new Map();
    for (const round of rounds) {
      if (!isFinalRound(round) || !round.matches.length) continue;
      const ids = participants(round.matches[0]).map(p => p.id).sort();
      if (!ids.every(Boolean) || !round.matches.every(m => participants(m).map(p => p.id).sort().join('|') === ids.join('|'))) continue;
      const key = ids.join('|');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(round);
    }
    const replacements = new Map(), omitted = new Set();
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const matches = group.flatMap(r => r.matches).sort((a, b) =>
        compareSeriesDays(seriesDateKey(a.date), seriesDateKey(b.date)));
      const dates = matches.map(m => dateKey(m.date)).filter(Boolean);
      replacements.set(group[0], {...group[0], round_name: '决赛', matches, source_rounds: group,
        date_range: dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} ～ ${dates.at(-1)}`) : group[0].date_range});
      group.slice(1).forEach(r => omitted.add(r));
    }
    return rounds.filter(r => !omitted.has(r)).map(r => replacements.get(r) || r);
  }
  // 挑战者决定战常被逐局导入为多个赛段（第1局、第2局……）。同名的单一番棋
  // 合回一个赛段后，才能以系列对局节点参与晋级连线；不同对手的同名轮次不合并。
  const SERIES_LEG_NAME = /^(.*?)(?:第\s*([0-9]+)\s*局)(?:\s*[（(][^）)]*[）)])?\s*$/;
  const SERIES_STAGE_NAME = /挑战者决定战|挑战者決定戰|冠军决定战|冠軍決定戰/;
  function combineSeriesLegs(rounds) {
    const groups = new Map();
    for (const round of rounds) {
      const name = leagueCoreName(round);
      const hit = SERIES_LEG_NAME.exec(name);
      if (!hit || !SERIES_STAGE_NAME.test(hit[1])) continue;
      const matches = round.matches || [];
      if (!matches.length) continue;
      const ids = matches.flatMap(m => participants(m).map(p => p.id));
      if (!ids.every(Boolean) || new Set(ids).size !== 2) continue;
      const key = hit[1] + '|' + [...new Set(ids)].sort().join('|');
      if (!groups.has(key)) groups.set(key, {base: hit[1], rounds: []});
      groups.get(key).rounds.push(round);
    }
    const replacements = new Map(), omitted = new Set();
    for (const {base, rounds: legs} of groups.values()) {
      if (legs.length < 2) continue;
      const matches = legs.flatMap(r => r.matches).sort((a, b) =>
        compareSeriesDays(seriesDateKey(a.date), seriesDateKey(b.date)));
      const dates = matches.map(m => dateKey(m.date)).filter(Boolean);
      replacements.set(legs[0], {...legs[0], round_name: base, matches,
        date_range: dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} ～ ${dates.at(-1)}`) : legs[0].date_range,
        source_rounds: legs});
      legs.slice(1).forEach(r => omitted.add(r));
    }
    return rounds.filter(r => !omitted.has(r)).map(r => replacements.get(r) || r);
  }
  // 台湾头衔战的番棋有时只以「第1局、第2局……」命名，赛段名里没有「决赛」。
  // 末尾连续、每段只有一局、且始终是同一对棋手的几段，就是头衔番棋；
  // 只合并末尾这一段，缺局或对手变动的资料保持原样。
  function combineTrailingTitleSeries(rounds) {
    if (rounds.length < 2) return rounds;
    // 只在本届还没有决赛赛段时兜底；已有决赛时，末尾单局段多半属于半决赛
    // 番棋的其余局，不能当作又一个决赛。
    if (rounds.some(round => isFinalRound(round))) return rounds;
    let start = rounds.length, pair = null;
    for (let index = rounds.length - 1; index >= 0; index--) {
      const games = rounds[index].matches || [];
      if (games.length !== 1) break;
      const ids = participants(games[0]).map(player => player.id).filter(Boolean);
      if (ids.length !== 2) break;
      const key = [...ids].sort().join('|');
      if (pair !== null && key !== pair) break;
      pair = key;
      start = index;
    }
    if (rounds.length - start < 2) return rounds;
    const legs = rounds.slice(start);
    if (legs.some(round => round.source_rounds)) return rounds;
    const matches = legs.flatMap(round => round.matches).sort((a, b) =>
      compareSeriesDays(seriesDateKey(a.date), seriesDateKey(b.date)));
    const dates = matches.map(match => dateKey(match.date)).filter(Boolean);
    const merged = {...legs[0], round_name: '决赛', matches, source_rounds: legs,
      date_range: dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} ～ ${dates.at(-1)}`) : legs[0].date_range};
    return [...rounds.slice(0, start), merged];
  }
  // 半决赛等番棋也会被逐局导入为多个赛段（“4强3番勝負第1局、第2局……”）。基础
  // 赛段名相同、同一对棋手再次交手时合回一个赛段，才能在淘汰图里只占一层。
  // 只在它是决赛前最后一层时合并：更早的番棋赛段仍按逐局记录陈列，避免把
  // 尚未接入决赛的轮次强行并成一层。决赛逐局由 combineFinalSeriesRounds 归并。
  const SERIES_LEG_STAGE = /^(.*?)(?:第\s*[0-9]+\s*局)(?:\s*[（(][^）)]*[）)])?\s*$/;
  const SERIES_LEG_SKIP = /循环|循環|リーグ|双败|雙敗|组|組|擂台|团体|團體/;
  function combineSeriesLegStages(rounds) {
    const replacements = new Map(), omitted = new Set();
    const baseOf = round => {
      if (isFinalRound(round)) return null;
      const hit = SERIES_LEG_STAGE.exec(leagueCoreName(round));
      if (!hit) return null;
      const base = hit[1].trim().replace(/[｜|]\s*$/, '');
      return !base || SERIES_LEG_SKIP.test(base) ? null : base;
    };
    const pairOf = m => {
      const ids = participants(m).map(p => p.id);
      return ids.every(Boolean) ? ids.slice().sort().join('|') : null;
    };
    // 决赛逐局已合成一段；只有「本段之后只剩这一段决赛」才是晋级图的半决赛层。
    const penultimateBefore = index => {
      const later = rounds.slice(index).filter(r => r.matches.length);
      return later.length === 1 && isFinalRound(later[0]);
    };
    let index = 0;
    while (index < rounds.length) {
      const base = baseOf(rounds[index]);
      if (!base) {index += 1; continue;}
      const legs = [rounds[index]];
      let next = index + 1;
      while (next < rounds.length && baseOf(rounds[next]) === base) {legs.push(rounds[next]); next += 1;}
      const ids = new Set(), pairs = new Map();
      let usable = legs.length > 1;
      for (const round of legs) {
        if (!round.matches.length) {usable = false; break;}
        for (const m of round.matches) {
          const key = pairOf(m);
          if (!key) {usable = false; break;}
          key.split('|').forEach(id => ids.add(id));
          pairs.set(key, (pairs.get(key) || 0) + 1);
        }
        if (!usable) break;
      }
      // 只合并一对一局或两对同时进行的番棋；同一对棋手至少再次交手一次，
      // 才说明这些赛段是同一番棋的逐局，而不是按局号顺序导入的普通轮次。
      if (usable && penultimateBefore(next) && (ids.size === 2 || ids.size === 4) &&
          [...pairs.values()].some(n => n > 1)) {
        const matches = legs.flatMap(r => r.matches).sort((a, b) =>
          compareSeriesDays(seriesDateKey(a.date), seriesDateKey(b.date)));
        const dates = matches.map(m => dateKey(m.date)).filter(Boolean);
        replacements.set(legs[0], {...legs[0], round_name: base, matches, source_rounds: legs,
          date_range: dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} ～ ${dates.at(-1)}`) : legs[0].date_range});
        legs.slice(1).forEach(r => omitted.add(r));
      }
      index = next;
    }
    const merged = rounds.filter(r => !omitted.has(r)).map(r => replacements.get(r) || r);
    if (!replacements.size) return merged;
    // 合并番棋后，末尾没有对局的赛段不再占晋级图末端位置：否则半决赛锚点会
    // 落到决赛之后，前面几层反而被判为未接入。
    let end = merged.length;
    while (end > 1 && !merged[end - 1].matches.length) end -= 1;
    return merged.slice(0, end);
  }
  // 同一小组的补赛、加赛若被导入成独立赛段（如“16强D组”与“16强D组3场”），
  // 合回该组一个赛段，组表与轮次统计才不会把一场补赛当成新阶段。
  function combineGroupRounds(rounds) {
    const groups = new Map();
    for (const round of rounds) {
      if (!isGroupTableRound(round)) continue;
      const label = leagueCoreName(round).replace(/\d+\s*[场局]$/, '');
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(round);
    }
    const replacements = new Map(), omitted = new Set();
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const matches = group.flatMap(r => r.matches).sort((a, b) =>
        (dateKey(a.date) || '').localeCompare(dateKey(b.date) || '') || (a.match_number || 0) - (b.match_number || 0));
      const dates = matches.map(m => dateKey(m.date)).filter(Boolean);
      replacements.set(group[0], {...group[0], matches,
        date_range: dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} ～ ${dates.at(-1)}`) : group[0].date_range,
        source_rounds: group});
      group.slice(1).forEach(r => omitted.add(r));
    }
    return rounds.filter(r => !omitted.has(r)).map(r => replacements.get(r) || r);
  }
  // Parallel source tables are often ordered by date of publication. Draw
  // columns follow their explicit competition stage, retaining every source ID.
  function organizeParallelRounds(rounds, data) {
    const tid = data.tournament?.id;
    const korean = /^kr_/.test(tid || '');
    const letterGroups=[...new Set(rounds.filter(r=>/本赛[A-H]组第1轮/.test(r.round_name || ''))
      .map(r=>/本赛([A-H])组/.exec(r.round_name)[1]))];
    const letterSize=letterGroups.length && rounds.some(r=>/本赛[A-H]组(?:胜者|败者)第2轮/.test(r.round_name || ''))
      ? letterGroups.length*4 : 0;
    const descriptors = new Map();
    for (const r of rounds) {
      const name = r.round_name || '';
      if (tid === 'jp_k_open') {
        const hit = /^(?:本赛[｜|])?(トップクラス|[A-D]クラス)[｜|](1回戦|準決勝|決勝)$/.exec(name);
        if (hit) descriptors.set(r, {key:hit[2], order:['1回戦','準決勝','決勝'].indexOf(hit[2]),
          label:'各级别 · '+({'1回戦':'8强','準決勝':'半决赛','決勝':'决赛'}[hit[2]]), group:hit[1]});
      } else if (korean && !isFinalRound(r) && !isLeagueRound(r)) {
        const size = Number(/(\d+)强/.exec(name)?.[1] ||
          (tid === 'kr_ryongseong' && /本赛\d+组/.test(name) ? 32 : /本赛[A-H]组/.test(name) ? letterSize : 0));
        const group = /([A-H]|\d+)组/.exec(name)?.[1] || (size === 4 ? '1' : '');
        const stageHasDouble = size && (size===letterSize || rounds.some(q => new RegExp(size+'强').test(q.round_name || '') && /胜者|败者|败部|最终/.test(q.round_name || '')));
        if (!size || !group || !stageHasDouble) continue;
        const branch = /败部复活|最终|第3轮|3라운드/.test(name) ? 'qualify'
          : /败者/.test(name) ? 'loser' : /胜者/.test(name) ? 'winner' : 'first';
        const step = branch === 'first' ? 1 : branch === 'qualify' ? 3 : 2;
        descriptors.set(r, {key:`${size}-${step}`, order:(32-size)*10+step,
          label:`${size}强小组双败 · ${['首轮','胜者战 / 败者战','出线战'][step-1]}`,
          group, size, step, branch});
      }
    }
    if (!descriptors.size) return rounds;
    const grouped = new Map();
    for (const [r, d] of descriptors) {
      if (!grouped.has(d.key)) grouped.set(d.key, {descriptor:d, sources:[]});
      grouped.get(d.key).sources.push(r);
    }
    const merged = [...grouped.values()].sort((a,b)=>a.descriptor.order-b.descriptor.order).map(({descriptor:d,sources})=>{
      const dates = sources.flatMap(r=>r.matches.map(m=>dateKey(m.date))).filter(Boolean).sort();
      return {...sources[0], id:`draw_${tid}_${d.key}`, source_rounds:sources, round_name:d.label,
        round_order:d.order, date_range:dates.length ? `${dates[0]} ～ ${dates.at(-1)}` : '',
        matches:sources.flatMap(r=>{
          const info=descriptors.get(r);
          return r.matches.map(m=>({...m,draw_group:tid==='jp_k_open' ? info.group : `${info.group}组`,
            draw_stage:korean ? {size:info.size,step:info.step,branch:info.branch,group:info.group} : undefined}));
        }).sort((a,b)=>String(a.draw_group).localeCompare(String(b.draw_group),'zh-CN',{numeric:true}) || (a.match_number||0)-(b.match_number||0))};
    });
    // A later knockout stage must follow all group stages of the larger field,
    // including groups whose broadcasts were delayed beyond the round of 16.
    const rest = rounds.filter(r=>!descriptors.has(r));
    if (korean) {
      const key = r => {
        const d = r.matches[0]?.draw_stage;
        if (d) return (32-d.size)*10+d.step;
        const size=Number(/(\d+)强/.exec(r.round_name || '')?.[1]);
        return size ? (32-size)*10+1 : isFinalRound(r) ? 1000 : 900;
      };
      return [...merged,...rest].sort((a,b)=>key(a)-key(b));
    }
    return [...merged,...rest];
  }
  function combineKnockoutAliases(rounds, data) {
    if ((data.tournament?.category || data.category) !== 'domestic') return rounds;
    const describe = r => {
      let name=String(r.round_name || '').replace(/\s+/g,'').replace(/^(?:本赛|本賽|本戦)[｜|]?/,'')
        .replace(/^第\d+(?:期|届).+?(?:战|赛)(?=\d+强)/,'');
      // Finals legs are one terminal stage even before their later aggregation.
      // Their 番/第N局 suffix must not prevent sorting the preceding knockout.
      if (isFinalRound(r)) return {key:'F',order:11000,label:'决赛'};
      if (r.source_rounds || isLeagueRound(r) || /组|組|胜者|败者|败部|라운드|循環|循环|初赛|番|第\d+局/.test(name)) return null;
      if (/^(?:半决赛|準決勝|4强전?)$/.test(name)) return {key:'SF',order:9996,label:'半决赛'};
      if (/挑战者决定战/.test(name)) return {key:'CF',order:10500,label:'挑战者决定战'};
      const size=/(\d+)强/.exec(name);
      if (size) {
        const division=name.slice(0,size.index).replace(/第\d+轮[（(]?/,'');
        if (!/^(?:전|決定|决定|[）)]|补赛|補賽)*$/.test(name.slice(size.index+size[0].length))) return null;
        return {key:'R'+size[1],order:10000-Number(size[1]),label:size[1]+'强',division};
      }
      const num=/^第(\d+)[轮輪](?:上半[区區]|下半[区區])?(?:补赛|補賽)?$/.exec(name);
      return num ? {key:'N'+num[1],order:9000+Number(num[1]),label:'第'+num[1]+'轮'} : null;
    };
    const groups=new Map();
    rounds.forEach(r=>{const d=describe(r);if(d){if(!groups.has(d.key))groups.set(d.key,{d,rs:[]});groups.get(d.key).rs.push(r);}});
    const replace=new Map(), omitted=new Set(), mergedOrders=new Map();
    for(const {d,rs} of groups.values()) {
      if(rs.length<2 || d.key==='F') continue;
      // Repeated players indicate a series, replay, duplicate or unclear source;
      // keep those records separate for review instead of merging blindly.
      const ids=rs.flatMap(r=>r.matches.flatMap(m=>participants(m).map(p=>p.id).filter(Boolean)));
      if(new Set(ids).size!==ids.length) continue;
      const merged={...rs[0],source_rounds:rs,round_name:d.label,matches:rs.flatMap(r=>r.matches.map(m=>
        describe(r)?.division ? {...m,draw_group:describe(r).division} : m))};
      replace.set(rs[0],merged);mergedOrders.set(merged,d.order);
      rs.slice(1).forEach(r=>omitted.add(r));
    }
    const result=rounds.filter(r=>!omitted.has(r)).map(r=>replace.get(r)||r);
    const orderOf=r=>describe(r)?.order ?? mergedOrders.get(r);
    if(result.every(r=>orderOf(r)!=null)) result.sort((a,b)=>orderOf(a)-orderOf(b));
    return result;
  }
  const isLoserRound = r => /败者|敗者|败部|敗部/.test(r.round_name || '');
  // Classify display nodes, including group stages where winners and losers
  // share a column. Unknown later stages converge without inventing a branch.
  function doubleEliminationLanes(rounds, edges) {
    const winnerName = /胜者(?:组|組)?|勝者(?:组|組)?|胜部|勝部/;
    const loserName = /败者(?:组|組|战|戰)?|敗者(?:组|組|战|戰)?|败部|敗部|败者复活|敗者復活/;
    const grouped = rounds.some(r => /双败|雙敗/.test(r.round_name || '') || (r.matches || []).some(m => m.draw_stage || /^GRP-[A-H]-[1-5]$/.test(m.bracket_code || '')));
    const named = rounds.some(r => loserName.test(r.round_name || '')) && rounds.some(r =>
      winnerName.test(r.round_name || '') || (/本戦|本赛|本賽/.test(r.round_name || '') && !loserName.test(r.round_name || '')));
    if (!grouped && !named) return null;
    const firstBranch = rounds.findIndex(r => winnerName.test(r.round_name || '') || loserName.test(r.round_name || ''));
    const lastLoser = rounds.map(r => loserName.test(r.round_name || '')).lastIndexOf(true);
    const known = new Map();
    return rounds.map((round, index) => {
      const result = {};
      for (const m of round.matches || []) {
        const d = m.draw_stage, code = /^GRP-[A-H]-([1-5])$/.exec(m.bracket_code || '');
        const name = round.round_name || '';
        let lane;
        if (d) lane = d.step === 1 || d.branch === 'winner' ? 'winner' : d.branch === 'loser' ? 'loser' : 'final';
        else if (code) lane = Number(code[1]) <= 3 ? 'winner' : Number(code[1]) === 4 ? 'loser' : 'final';
        else if (loserName.test(name) && !winnerName.test(name)) lane = 'loser';
        else if (winnerName.test(name) && !loserName.test(name)) lane = 'winner';
        else if (grouped && /双败|雙敗/.test(name)) {
          const incoming = edges.filter(e => e.targetId === m.id && known.has(e.sourceId));
          lane = incoming.length && incoming.every(e => e.kind === 'loser') ? 'loser'
            : /(?:第\s*[三3]\s*[轮輪回]|出线|出線)/.test(name) ? 'final' : 'winner';
        } else lane = !isFinalRound(round) && ((firstBranch >= 0 && index < firstBranch)
          || (named && index < lastLoser && /本戦|本赛|本賽/.test(name))) ? 'winner' : 'final';
        result[m.id] = lane; known.set(m.id, lane);
      }
      return result;
    });
  }
  // Grouped double-elimination rounds can hold several independent groups side
  // by side in the same columns. When the source records neither winner/loser
  // branch names nor group codes, the confirmed edges still separate the
  // groups; returning one block map per round lets the layout keep every group
  // together. Unknown or non-parallel draws return null and keep the lanes.
  function doubleEliminationBlocks(rounds, edges) {
    if (!rounds.length) return null;
    const name = r => r.round_name || '';
    if (rounds.some(r => (r.matches || []).some(m => m.draw_stage || /^GRP-/.test(m.bracket_code || '')))) return null;
    if (rounds.some(r => /胜者|勝者|败者|敗者|胜部|勝部|败部|敗部/.test(name(r)))) return null;
    // The group phase is the leading block of double-elimination rounds.
    const openEnd = rounds.findIndex(r => !/双败|雙敗/.test(name(r)));
    const groupCount = openEnd < 0 ? rounds.length : openEnd;
    // Parallel groups share the same columns start to finish; a lone later
    // double-elimination round is a different draw and keeps its old layout.
    if (groupCount < 2 || rounds.slice(groupCount).some(r => /双败|雙敗/.test(name(r)))) return null;
    const stageOf = new Map();
    rounds.slice(0, groupCount).forEach((round, index) => (round.matches || []).forEach(m => stageOf.set(m.id, index)));
    const parent = new Map([...stageOf.keys()].map(id => [id, id]));
    const find = id => {
      let root = id;
      while (parent.get(root) !== root) root = parent.get(root);
      while (parent.get(id) !== root) { const next = parent.get(id); parent.set(id, root); id = next; }
      return root;
    };
    for (const edge of edges) {
      if (!parent.has(edge.sourceId) || !parent.has(edge.targetId)) continue;
      const a = find(edge.sourceId), b = find(edge.targetId);
      if (a !== b) parent.set(a, b);
    }
    const rank = new Map();
    rounds.slice(0, groupCount).forEach(round => (round.matches || []).forEach(m => {
      const root = find(m.id);
      if (!rank.has(root)) rank.set(root, rank.size);
    }));
    if (rank.size < 2) return null;
    // Every block must start in the first group round, otherwise the split is
    // not a set of parallel groups and the old layout is the safer drawing.
    const firstRound = new Set((rounds[0].matches || []).map(m => find(m.id)));
    if ([...rank.keys()].some(root => !firstRound.has(root))) return null;
    return rounds.map((round, index) => {
      const block = {};
      if (index < groupCount) for (const m of round.matches || []) block[m.id] = rank.get(find(m.id));
      return block;
    });
  }
  const isFullDouble = rounds => !rounds.some(r=>r.matches.some(m=>m.draw_stage || /^GRP-/.test(m.bracket_code || '')))
    && rounds.some(isLoserRound);
  function orderFullDouble(rounds) {
    if (!isFullDouble(rounds)) return rounds;
    const dateOf=r=>r.matches.map(m=>dateKey(m.date)).filter(Boolean).sort()[0] || '';
    return [...rounds].sort((a,b)=>Number(isFinalRound(a))-Number(isFinalRound(b)) ||
      (dateOf(a)&&dateOf(b) ? dateOf(a).localeCompare(dateOf(b)) : 0));
  }

  // Extract Class A (parallel 4-player GSL double-elimination groups) separately from
  // Class B (full-bracket winner/loser lanes), returning structured groups + the
  // remaining single-elimination knockout rounds + confirmed R1 origin tags (A1/B2).
  function extractGroupDoubleElimination(rounds, data) {
    if (!Array.isArray(rounds) || !rounds.length) return null;
    const isFullBranchName = name => /^(?:本赛|本賽|本戦)?[｜|]?(?:胜者|勝者|败者|敗者|败部|敗部)(?:组|組)?(?:第\d+[轮回]|半决赛|準決勝|决赛|決賽)|^(?:总决赛|總決賽|败者决赛|敗者決賽|胜者决赛|勝者決賽)$/.test(String(name || '').replace(/\s+/g, ''));
    if (rounds.some(r => isFullBranchName(r.round_name))) return null;

    const GRP_RE = /^GRP-([A-H])-([1-5])$/;
    const winIdOf = m => m?.winner?.id || m?.winner_id || '';
    const pairIdsOf = m => participants(m).map(p => p?.id).filter(Boolean);
    const makeGroup = (key, label) => ({
      key,
      label: label || (/^\d+$/.test(key) ? `${key}组` : `${key}组`),
      first: [],
      winners: null,
      losers: null,
      decider: null,
      extraGames: [],
    });
    const assignExtraMatches = (groupsMap, extras) => {
      for (const m of extras) {
        const noteHit = /([A-H])组/.exec(String(m.notes || '') + ' ' + String(m.round_name || ''));
        if (noteHit && groupsMap.has(noteHit[1])) {
          groupsMap.get(noteHit[1]).extraGames.push(m);
          continue;
        }
        const ids = pairIdsOf(m);
        let placed = false;
        if (ids.length) {
          for (const g of groupsMap.values()) {
            const gMatches = [...g.first, g.winners, g.losers, g.decider].filter(Boolean);
            const gIds = new Set(gMatches.flatMap(pairIdsOf));
            if (ids.every(id => gIds.has(id))) {
              g.extraGames.push(m);
              placed = true;
              break;
            }
          }
        }
        if (!placed) return false;
      }
      return true;
    };

    let end = 0;
    const groupsMap = new Map();
    let mode = '';

    // 1) Explicit GRP-[A-H]-[1-5] coded opening rounds (e.g., Samsung Cup 14–23).
    const r0Matches = rounds[0]?.matches || [];
    const r0Coded = r0Matches.filter(m => GRP_RE.test(m.bracket_code || ''));
    if (r0Matches.length && r0Coded.length >= 8 && r0Coded.length >= r0Matches.length * 0.85) {
      mode = 'grp';
      const extras = [];
      for (let i = 0; i < rounds.length; i++) {
        const ms = rounds[i].matches || [];
        if (!ms.length) break;
        const coded = ms.filter(m => GRP_RE.test(m.bracket_code || ''));
        if (!coded.length) break;
        if (i > 0 && coded.length !== ms.length) break;
        end = i + 1;
        for (const m of ms) {
          const hit = GRP_RE.exec(m.bracket_code || '');
          if (!hit) { extras.push(m); continue; }
          const [, letter, stepStr] = hit;
          const step = Number(stepStr);
          if (!groupsMap.has(letter)) groupsMap.set(letter, makeGroup(letter, `${letter}组`));
          const g = groupsMap.get(letter);
          if (step <= 2) g.first.push(m);
          else if (step === 3 && !g.winners) g.winners = m;
          else if (step === 4 && !g.losers) g.losers = m;
          else if (step === 5 && !g.decider) g.decider = m;
          else g.extraGames.push(m);
        }
        if (i === 0 && coded.length < ms.length) break;
      }
      if (rounds.slice(end).some(r => (r.matches || []).some(m => GRP_RE.test(m.bracket_code || '')))) return null;
      if (!assignExtraMatches(groupsMap, extras)) return null;
    }

    // 2) Korean GSL stages tagged with draw_stage (e.g., kr_ryongseong, kr_future_02).
    if (!mode && r0Matches.length && r0Matches.every(m => m.draw_stage?.size && m.draw_stage?.group)) {
      mode = 'draw_stage';
      const leadSize = r0Matches[0].draw_stage.size;
      while (end < rounds.length) {
        const ms = rounds[end].matches || [];
        if (!ms.length || !ms.every(m => m.draw_stage?.size === leadSize && m.draw_stage?.group)) break;
        end += 1;
      }
      const rest = rounds.slice(end);
      if (rest.some(r => /双败|雙敗|胜者|勝者|败者|敗者|败部|敗部/.test(r.round_name || '')
        || (r.matches || []).some(m => m.draw_stage))) return null;
      for (const r of rounds.slice(0, end)) {
        for (const m of r.matches || []) {
          const d = m.draw_stage;
          const key = String(d.group);
          if (!groupsMap.has(key)) groupsMap.set(key, makeGroup(key, `${key}组`));
          const g = groupsMap.get(key);
          if (d.step === 1) g.first.push(m);
          else if (d.branch === 'winner' && !g.winners) g.winners = m;
          else if (d.branch === 'loser' && !g.losers) g.losers = m;
          else if (d.branch === 'qualify' && !g.decider) g.decider = m;
          else g.extraGames.push(m);
        }
      }
    }

    // 3) Leading double-elimination rounds without GRP- or draw_stage (e.g., GLOBIS Cup, fx_groupdouble).
    if (!mode && /双败|雙敗/.test(rounds[0]?.round_name || '') && r0Matches.length) {
      mode = 'connected';
      while (end < rounds.length && /双败|雙敗/.test(rounds[end].round_name || '') && (rounds[end].matches || []).length) {
        end += 1;
      }
      const rest = rounds.slice(end);
      if (rest.some(r => /双败|雙敗|胜者|勝者|败者|敗者|败部|敗部/.test(r.round_name || '')
        || (r.matches || []).some(m => m.draw_stage || /^GRP-/.test(m.bracket_code || '')))) return null;

      const entries = [];
      rounds.slice(0, end).forEach((round, roundIndex) => {
        (round.matches || []).forEach(m => entries.push({m, round, roundIndex}));
      });
      if (!entries.length) return null;

      const explicitKey = name => {
        const clean = String(name || '').replace(/\s+/g, '');
        const hit = /([A-H])组|双败淘汰([A-H])[123]/.exec(clean);
        return hit ? (hit[1] || hit[2]) : null;
      };
      const allNamed = entries.every(e => explicitKey(e.round.round_name));
      const buckets = new Map();

      if (allNamed) {
        for (const e of entries) {
          const key = explicitKey(e.round.round_name);
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push(e);
        }
      } else {
        const parent = entries.map((_, i) => i);
        const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
        const byPlayer = new Map();
        entries.forEach((e, idx) => {
          for (const pid of pairIdsOf(e.m)) {
            if (!byPlayer.has(pid)) byPlayer.set(pid, idx);
            else {
              const a = find(byPlayer.get(pid)), b = find(idx);
              if (a !== b) parent[b] = a;
            }
          }
        });
        const compMap = new Map();
        entries.forEach((e, idx) => {
          const root = find(idx);
          if (!compMap.has(root)) compMap.set(root, []);
          compMap.get(root).push(e);
        });
        const comps = [...compMap.values()];
        if (comps.length < 2 || comps.some(c => c.length > 5)) return null;
        comps.forEach((comp, i) => {
          const letter = i < 26 ? String.fromCharCode(65 + i) : String(i + 1);
          buckets.set(letter, comp);
        });
      }

      const stepHint = name => {
        const clean = String(name || '').replace(/\s+/g, '');
        if (/第\s*3\s*[轮回]|复活|最終|最终|[A-H]3$/.test(clean)) return 3;
        if (/胜者|勝者/.test(clean)) return 2;
        if (/败者|敗者|败部|敗部/.test(clean)) return 2;
        if (/第\s*2\s*[轮回]|[A-H]2$/.test(clean)) return 2;
        if (/第\s*1\s*[轮回]|[A-H]1$/.test(clean)) return 1;
        return 0;
      };

      for (const [key, groupEntries] of buckets) {
        const distinctPlayers = new Set(groupEntries.flatMap(e => pairIdsOf(e.m)));
        if (distinctPlayers.size > 4 || groupEntries.length > 5) return null;
        const g = makeGroup(key, `${key}组`);
        const hinted = groupEntries.map(e => ({...e, hint: stepHint(e.round.round_name)}));
        const hasExplicitFirst = hinted.some(e => e.hint === 1);
        const minRoundIdx = Math.min(...hinted.map(e => e.roundIndex));
        for (const e of hinted) {
          const isFirst = hasExplicitFirst ? e.hint === 1 : e.roundIndex === minRoundIdx;
          if (isFirst && g.first.length < 2) g.first.push(e.m);
        }
        if (!g.first.length || g.first.length > 2) return null;

        const firstSet = new Set(g.first);
        const firstWinners = new Set(g.first.map(winIdOf).filter(Boolean));
        const firstLosers = new Set(g.first.flatMap(m => {
          const w = winIdOf(m);
          return w ? pairIdsOf(m).filter(id => id !== w) : [];
        }));

        const remaining = hinted.filter(e => !firstSet.has(e.m));
        const deciders = remaining.filter(e => e.hint === 3);
        const stepTwos = remaining.filter(e => e.hint !== 3);

        for (const e of stepTwos) {
          const clean = String(e.round.round_name || '');
          const pids = pairIdsOf(e.m);
          if (/胜者|勝者/.test(clean) && !g.winners) { g.winners = e.m; continue; }
          if (/败者|敗者|败部|敗部/.test(clean) && !g.losers) { g.losers = e.m; continue; }
          if (pids.length && pids.every(id => firstWinners.has(id)) && !g.winners) { g.winners = e.m; continue; }
          if (pids.length && pids.every(id => firstLosers.has(id)) && !g.losers) { g.losers = e.m; continue; }
          if (!deciders.length && !g.decider && pids.some(id => firstWinners.has(id)) && pids.some(id => firstLosers.has(id))) {
            g.decider = e.m; continue;
          }
          g.extraGames.push(e.m);
        }
        for (const e of deciders) {
          if (!g.decider) g.decider = e.m;
          else g.extraGames.push(e.m);
        }
        groupsMap.set(key, g);
      }
    }

    if (!mode || groupsMap.size < 2 || end === 0) return null;
    const groups = [...groupsMap.values()].sort((a, b) =>
      String(a.key).localeCompare(String(b.key), 'en', {numeric: true}));

    // Final validation: every group holds at most 4 distinct players and <= 2 opening games.
    for (const g of groups) {
      const core = [...g.first, g.winners, g.losers, g.decider].filter(Boolean);
      const pids = new Set(core.flatMap(pairIdsOf));
      if (g.first.length > 2 || pids.size > 4 || (!core.length && !g.extraGames.length)) return null;
      g.first.sort((a, b) => {
        const ac = GRP_RE.exec(a.bracket_code || ''), bc = GRP_RE.exec(b.bracket_code || '');
        if (ac && bc) return Number(ac[2]) - Number(bc[2]);
        return (a.match_number || 0) - (b.match_number || 0);
      });
      g.qualifiers = [];
      const prefix = /^\d+$/.test(g.key) ? `${g.key}组` : g.key;
      const wWinId = winIdOf(g.winners);
      if (wWinId) {
        const p = participants(g.winners).find(x => x.id === wWinId) || g.winners.winner;
        if (p?.id) g.qualifiers.push({player: p, seed: 1, tag: `${prefix}1`});
      }
      const dWinId = winIdOf(g.decider);
      if (dWinId) {
        const p = participants(g.decider).find(x => x.id === dWinId) || g.decider.winner;
        if (p?.id) g.qualifiers.push({player: p, seed: 2, tag: `${prefix}2`});
      }
    }

    const groupRounds = rounds.slice(0, end);
    const knockoutRounds = rounds.slice(end);
    const allMatches = groupRounds.flatMap(r => r.matches || []);
    const matchIds = new Set(allMatches.map(m => m.id).filter(Boolean));
    const dates = allMatches.map(m => dateKey(m.date)).filter(Boolean).sort();
    const dateRange = dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} ～ ${dates.at(-1)}`) : '';

    const qualifierOriginMap = Object.create(null);
    for (const g of groups) {
      for (const q of g.qualifiers) {
        if (q.player?.id && !qualifierOriginMap[q.player.id]) {
          qualifierOriginMap[q.player.id] = {groupKey: g.key, groupLabel: g.label, seed: q.seed, tag: q.tag};
        }
      }
    }

    const leadSize = Number(/(\d+)强/.exec(groupRounds[0]?.round_name || '')?.[1]) || (groups.length * 4);
    const title = `${leadSize}强小组双败`;

    return {
      title,
      dateRange,
      groups,
      groupRounds,
      knockoutRounds,
      matchIds,
      totalGames: allMatches.length,
      qualifierOriginMap,
      data,
    };
  }
  // 同类组别按组号排列，不同赛段、男女组等沿用首次出现顺序。
  const groupCollator = new Intl.Collator('zh-CN', {numeric: true, sensitivity: 'base'});
  function sortGroupLabels(groups, labelOf) {
    const families = new Map();
    for (const group of groups) {
      const label = (labelOf(group) || '').normalize('NFKC');
      const family = label.replace(/第?(?:[A-Z]+\d*|\d+)(?=组$|循环圈$|循環圈$|リーグ$|$)/i, '#');
      if (!families.has(family)) families.set(family, []);
      families.get(family).push(group);
    }
    return [...families.values()].flatMap(items =>
      items.sort((a, b) => groupCollator.compare(labelOf(a), labelOf(b))));
  }
  function prelimRegionOf(round) {
    const name = String(round?.round_name || '').trim();
    if (PRELIM_STAGE_PREFIX.test(name)) {
      const bare = name.replace(PRELIM_STAGE_PREFIX, '').trim();
      if (/^(?:统合|综合)预选(?:赛)?(?:[｜|]|$)/.test(bare)) return '综合预选';
      if (/^(?:中国台湾|中[华華][台臺]北|台湾)(?:代表)?(?:选拔|预选|予選|[｜|]|$)/.test(bare)) return '中国台湾';
      const region = /^(中国|韩国|日本)(?:代表)?(?:选拔|预选|予選|[｜|]|$)/.exec(bare);
      return region?.[1] || '预选/复赛';
    }
    if (/^(?:统合|综合)预选(?:赛)?$/.test(name)) return '综合预选';
    const m = /预选赛（([^）]+)）/.exec(name);
    if (!m) return '其他地区';
    const word = m[1];
    if (word === '中国') return '中国';
    if (word === '日本') return '日本';
    if (word === '韩国') return '韩国';
    if (['中国台湾', '台湾'].includes(regionDisplayText(word))) return '中国台湾';
    if (word === '统合') return '综合预选';
    return '其他地区';
  }
  // 预选赛段可以再按组别分节：轮名末段可以是组名或「组别＋轮次」（如
  // 「预选/复赛｜综合预选｜公开组第1组第1轮」「预选/复赛｜世界组第5轮」），
  // 取出组别名作为分节标题；「中国预选第1轮」这类地区写法不含组别，仍按地区分节。
  const PRELIM_GROUP_TAIL = /(?:首轮|八强前一轮|资格决定战|决胜轮|出线决胜轮|出线战|最终轮|第[\d一二三四五六七八九十百]+轮|第[\d一二三四五六七八九十百]+场|第[\d一二三四五六七八九十百]+次|决赛|決勝|半决赛|準決勝|[\d一二三四五六七八九十百]+强赛?|第[\d一二三四五六七八九十/]+局|加赛|快棋加赛|胜者组|败者组|勝者組|敗者組)$/;
  const PRELIM_PURE_STAGE_SEG = /^(?:(?:胜者组|败者组|勝者組|敗者組)?(?:首轮|八强前一轮|资格决定战|决胜轮|出线决胜轮|出线战|最终轮|第[\d一二三四五六七八九十百]+轮(?:第[\d一二三四五六七八九十百]+局)?|第[\d一二三四五六七八九十百]+场|第[\d一二三四五六七八九十百]+次|决赛|決勝|半决赛|準決勝|[\d一二三四五六七八九十百]+强赛?|第[\d一二三四五六七八九十/]+局|加赛(?:第?\d+(?:局|场)?)?|快棋加赛|预选[A-Z0-9]?)|胜者组|败者组|勝者組|敗者組)(?:[（(][^()（）]+[）)])?$/;
  const PRELIM_LANE_GROUP_SEG = /^(?:胜者组|败者组|勝者組|敗者組)$/;
  const PRELIM_GROUP_PARENTHETICAL = /[（(]([^()（）]{1,9}组)[）)]$/;
  const PRELIM_GROUP_WORDS = ['预选赛', '预选', '预赛', '予選', '初赛', '复赛'];
  function prelimGroupLabelFromSegment(seg) {
    const last = String(seg || '').trim();
    if (!last) return null;
    const parenthetical = PRELIM_GROUP_PARENTHETICAL.exec(last);
    let label = parenthetical?.[1] || last.replace(PRELIM_GROUP_TAIL, '').replace(/(?:预选|予選|本战)$/, '').trim();
    if (!label) return null;
    // 赛事名常与组别连写（「农心辛拉面杯…预选D组」「预选赛40以上组」），
    // 取最后一个预选类词之后的组别名；不保留「赛」这类残留字。
    let cut = -1;
    for (const word of PRELIM_GROUP_WORDS) cut = Math.max(cut, label.lastIndexOf(word));
    if (cut >= 0) label = label.slice(cut);
    label = label.replace(/^(?:预选赛|预选|预赛|予選|初赛|复赛)赛?/, '').replace(/组组$/, '组').trim();
    if (!label.endsWith('组') || PRELIM_LANE_GROUP_SEG.test(label) || label.length > 12) return null;
    return label;
  }
  function prelimGroupOf(round) {
    const name = String(round.round_name || '').trim();
    if (/^预选(?:[\/／]复赛)?｜中国选拔赛｜先期对阵｜/.test(name)) return '先期对阵';
    if (!/[｜|]/.test(name)) return null;
    const parts = name.split(/[｜|]/).map(s => s.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    // 新规范把「组别」与「轮次」拆成两段（「预选｜统合预选｜A组｜第1轮」）；
    // 从右向左跳过纯轮次/败者胜者分支段，兼容新旧两种格式。
    for (let i = parts.length - 1; i >= 1; i--) {
      const seg = parts[i];
      if (PRELIM_LANE_GROUP_SEG.test(seg)) continue;
      const candidate = prelimGroupLabelFromSegment(seg);
      if (candidate) return candidate;
      if (!PRELIM_PURE_STAGE_SEG.test(seg)) return null;
    }
    return null;
  }
  function prelimRoundTailLabel(round, groupLabel) {
    let label = String(round?.round_name || '').replace('（统合）', '').trim();
    if (groupLabel) {
      const parenthetical = PRELIM_GROUP_PARENTHETICAL.exec(label);
      if (parenthetical?.[1] === groupLabel) {
        const withoutGroup = label.slice(0, parenthetical.index);
        return withoutGroup.match(PRELIM_GROUP_TAIL)?.[0] || roundDisplayName(round);
      }
      const idx = label.indexOf(groupLabel);
      if (idx >= 0) {
        const tail = label.slice(idx + groupLabel.length).replace(/^[｜|]\s*/, '').trim();
        if (tail) return tail;
      }
    }
    label = label.replace(PRELIM_STAGE_PREFIX, '').replace(/^(?:综合预选|统合预选)\s*[｜|]\s*/, '').trim();
    return label || roundDisplayName(round);
  }
  // A source-indexed draw can show confirmed byes in any stage, without
  // inventing empty matches. Accept only a complete explicit binary tree:
  // numbered original slots must agree at every edge, and a skipped ancestor
  // slot must actually be empty. The winner and stored target slot are
  // mandatory, including no-colour games. Otherwise retain the strict rule.
  function indexedPrelimByeFeeds(rounds) {
    if (rounds.length < 3 || rounds.length > 12) return null;
    const byId = new Map(), byStage = [], feeds = new Map(), usedSlots = new Set(), skip = [];
    const slots = m => ['black', 'white', 'participant_1', 'participant_2'].map(s => {
      const key = s === 'black' || s === 'white' ? s + '_player' : s;
      return [s, m[key]?.id || m[key + '_id']];
    });
    for (let i = 0; i < rounds.length; i++) {
      const positions = new Map(), limit = 2 ** (rounds.length - i - 1);
      byStage.push(positions);
      for (const m of rounds[i].matches || []) {
        const pos = m.draw_order, winner = m.winner?.id || m.winner_id;
        const pair = new Set(slots(m).map(([,id]) => id).filter(Boolean));
        if (!m.id || byId.has(m.id) || !Number.isInteger(pos) || pos < 1 || pos > limit
            || positions.has(pos) || pair.size !== 2 || !pair.has(winner)) return null;
        positions.set(pos, m);
        byId.set(m.id, {m, i, pos});
      }
      if (!positions.size) return null;
    }
    const end = rounds.length - 1;
    if (byStage[end].size !== 1 || !byStage[end].has(1)) return null;
    for (const a of byId.values()) {
      if (a.i === end) {
        if (byId.has(a.m.next_match_id)) return null;
        continue;
      }
      const b = byId.get(a.m.next_match_id);
      if (!b || b.i <= a.i) return null;
      const gap = b.i - a.i, winner = a.m.winner?.id || a.m.winner_id;
      const slot = a.m.next_slot, targetSlot = slots(b.m).find(([s]) => s === slot);
      const date = dateKey(a.m.date), later = dateKey(b.m.date);
      const key = b.m.id + ':' + slot;
      if (!targetSlot || targetSlot[1] !== winner || !date || !later || date > later
          || usedSlots.has(key) || Math.floor((a.pos - 1) / (2 ** gap)) + 1 !== b.pos) return null;
      usedSlots.add(key);
      // Two preceding real games may join only opposite branches of a
      // binary position, regardless of their black/white colour order.
      const branch = Math.floor((a.pos - 1) / (2 ** (gap - 1))) + 1;
      const incoming = feeds.get(b.m.id) || new Set();
      if (incoming.has(branch) || incoming.size >= 2) return null;
      incoming.add(branch);
      feeds.set(b.m.id, incoming);
      if (gap > 1) {
        for (let j = a.i + 1; j < b.i; j++) {
          if (byStage[j].has(Math.floor((a.pos - 1) / (2 ** (j - a.i))) + 1)) return null;
        }
        skip.push([a.m.id, b.m.id, a.i, 0, b.i]);
      }
    }
    return skip.length ? skip.map(([a,b,i,,j]) => [a,b,i,feeds.get(b).size,j]) : null;
  }
  function buildPrelimGroupTree(rawRounds, groupLabel, {allowStaggeredFeed = false, showOpeningReplays = false, verifiedByeFeed = null} = {}) {
    if (rawRounds.length < 2) return null;
    if (rawRounds.some(round => !(round?.matches || []).length)) return null;
    const lastRound = rawRounds[rawRounds.length - 1];
    if ((lastRound.matches || []).length !== 1) return null;

    // STICK's five-player qualifying groups have two opening games. One
    // winner goes to the intermediate game, the other directly to the final.
    // Preserve the recorded round numbers and require the real slot and date.
    const staggered = allowStaggeredFeed && rawRounds.length === 3
      && rawRounds[0].matches.length === 2 && rawRounds[1].matches.length === 1;
    const indexedBye = !verifiedByeFeed && !staggered ? indexedPrelimByeFeeds(rawRounds) : null;
    if (indexedBye) verifiedByeFeed = indexedBye;
    const occupiedSlots = new Set();
    let skips = 0;
    const verifiedByeTargets = new Map();
    const replayedDrawIds = new Set();
    const openingDraws = [];
    const stageMaps = rawRounds.map(round => new Map((round.matches || []).map(match => [match.id, match])));
    const feederCounts = new Map();
    const edges = [];

    for (let i = 0; i < rawRounds.length - 1; i++) {
      const nextMap = stageMaps[i + 1];
      for (const match of (rawRounds[i].matches || [])) {
        if (!match?.id) return null;
        if (!match.next_match_id) {
          // A no-result game (for example a quadruple-ko replay) does not
          // advance anyone. It remains visible in its source round, but it
          // must not suppress the otherwise complete group tree.
          if (!match.winner?.id && !match.winner_id) {
            if (isNoResult(match)) continue;
            // A draw stays in the round, but only a dated, decisive rematch
            // between the same two players can take its knockout slot.
            if (isDraw(match)) {
              const ids = participants(match).map(p => p.id).filter(Boolean);
              const day = dateKey(match.date);
              const replays = day && new Set(ids).size === 2
                ? rawRounds[i].matches.filter(candidate =>
                    Boolean(candidate.winner?.id || candidate.winner_id) &&
                    nextMap.has(candidate.next_match_id) &&
                    dateKey(candidate.date) > day &&
                    ids.every(id => hasPlayer(candidate, {id})))
                : [];
              if (replays.length === 1) {
                replayedDrawIds.add(match.id);
                if (i === 0 && showOpeningReplays) {
                  // The original draw and its replay occupy one opening slot.
                  openingDraws.push({...match, next_match_id: replays[0].id});
                  edges.push({sourceId: match.id, targetId: replays[0].id, player: '', kind: 'replay'});
                }
                continue;
              }
            }
          }
          return null;
        }
        const direct = nextMap.get(match.next_match_id);
        const verifiedSkip = !direct && verifiedByeFeed?.find(([from, to, stage]) =>
          from === match.id && to === match.next_match_id && stage === i);
        const target = direct || ((verifiedSkip || (i === 0 && staggered))
          && stageMaps[verifiedSkip?.[4] ?? i + 2]?.get(match.next_match_id));
        if (!target) return null;
        const winId = match.winner?.id || match.winner_id || '';
        if (staggered || verifiedByeFeed) {
          const slot = match.next_slot;
          const day = dateKey(match.date), later = dateKey(target.date);
          const slotKey = {black:'black_player',white:'white_player',participant_1:'participant_1',participant_2:'participant_2'}[slot];
          const targetPlayer = slotKey && (target[slotKey]?.id || target[slotKey + '_id']);
          const key = target.id + ':' + slot;
          if (!winId || !slotKey || (staggered && !['black','white'].includes(slot)) || targetPlayer !== winId
              || !day || !later || day > later || occupiedSlots.has(key)) return null;
          occupiedSlots.add(key);
          if (!direct) skips++;
          if (verifiedSkip) verifiedByeTargets.set(target.id, verifiedSkip[3]);
        }
        const winnerObj = match.winner?.id ? match.winner : (winId ? {id: winId, name_zh: match.winner?.name_zh || ''} : null);
        if (winId && !hasPlayer(target, winnerObj)) return null;
        const feeders = (feederCounts.get(target.id) || 0) + 1;
        if (feeders > 2) return null;
        feederCounts.set(target.id, feeders);
        edges.push({
          sourceId: match.id,
          targetId: target.id,
          player: winnerObj?.name_zh || '',
          kind: winId ? 'winner' : 'scheduled',
        });
      }
    }

    if (staggered && (skips !== 1 || feederCounts.get(lastRound.matches[0].id) !== 2
        || feederCounts.get(rawRounds[1].matches[0].id) !== 1)) return null;
    if (verifiedByeFeed && (skips !== verifiedByeFeed.length ||
        [...verifiedByeTargets].some(([id, count]) => feederCounts.get(id) !== count))) return null;
    const rounds = rawRounds.map(round => ({
      ...round,
      source_round_name: round.source_round_name || round.round_name,
      round_name: prelimRoundTailLabel(round, groupLabel),
      ...(indexedBye ? {indexed_prelim_bye: true} : {}),
      matches: round.matches.filter(match => !replayedDrawIds.has(match.id)),
    }));
    const finalMatch = lastRound.matches[0];
    if (openingDraws.length) {
      rounds.unshift({...rounds[0], id: rounds[0].id + '_draw', round_name: '首轮和棋',
        date_range: openingDraws[0].date, matches: openingDraws});
    }
    return {
      rounds,
      edges,
      qualifier: finalMatch?.winner?.id ? finalMatch.winner : null,
      allExplicit: true,
    };
  }
  // Complete named double-elimination qualifiers may have several exits.
  // Reuse the standard two-lane graph, but only when the explicit winner links
  // and first-loss transfers fill every subsequent recorded seat exactly once.
  function completeDoublePrelimTree(rawRounds, groupLabel, data) {
    const laneOf = r => /胜者组|勝者組/.test(r.round_name || '') ? 'winner'
      : /败者组|敗者組/.test(r.round_name || '') ? 'loser' : '';
    if (rawRounds.length < 3 || !rawRounds.every(r => laneOf(r) && r.matches?.length)
        || !rawRounds.some(r => laneOf(r) === 'winner') || !rawRounds.some(r => laneOf(r) === 'loser')) return null;
    const first = rawRounds.find(r => laneOf(r) === 'winner');
    const last = new Map(['winner','loser'].map(lane => [lane, rawRounds.filter(r => laneOf(r) === lane).at(-1)]));
    if (rawRounds[0] !== first) return null;
    const nodes = new Map(), entrants = new Set(), occupied = new Set(), exits = new Set();
    for (const [index, round] of rawRounds.entries()) for (const match of round.matches) {
      const players = participants(match).map(p => p.id), winner = match.winner?.id || match.winner_id;
      if (!match.id || nodes.has(match.id) || players.length !== 2 || !players.every(Boolean)
          || players[0] === players[1] || !players.includes(winner) || !dateKey(match.date)) return null;
      if (round === first) for (const id of players) { if (entrants.has(id)) return null; entrants.add(id); }
      nodes.set(match.id, {match, round, index, players, winner});
    }
    const edges = edgesForView(data || {edition: {}, tournament: {}}, {mainRounds: rawRounds, individualPrelim: true});
    const bySource = new Map();
    for (const edge of edges) {
      const source = nodes.get(edge.sourceId), target = nodes.get(edge.targetId);
      if (!source || !target || source.index >= target.index || dateKey(source.match.date) > dateKey(target.match.date)) return null;
      const isWin = edge.kind === 'winner', player = isWin ? source.winner : source.players.find(id => id !== source.winner);
      const key = target.match.id + ':' + player;
      if (!target.players.includes(player) || occupied.has(key)
          || (isWin ? laneOf(source.round) !== laneOf(target.round) || source.match.next_match_id !== target.match.id
            : edge.kind !== 'loser' || laneOf(source.round) !== 'winner' || laneOf(target.round) !== 'loser')) return null;
      occupied.add(key);
      if (!bySource.has(source.match.id)) bySource.set(source.match.id, []);
      bySource.get(source.match.id).push(edge.kind);
    }
    for (const {match, round, players, winner} of nodes.values()) {
      if (!players.every(id => entrants.has(id)) || (round !== first && !players.every(id => occupied.has(match.id + ':' + id)))) return null;
      const terminal = round === last.get(laneOf(round)), outgoing = bySource.get(match.id) || [];
      if (outgoing.filter(kind => kind === 'winner').length !== Number(!terminal)
          || outgoing.filter(kind => kind === 'loser').length !== Number(laneOf(round) === 'winner')) return null;
      if (terminal) { if (match.next_match_id || exits.has(winner)) return null; exits.add(winner); }
    }
    return {rounds: rawRounds.map(round => ({...round, source_round_name: round.source_round_name || round.round_name,
      round_name: prelimRoundTailLabel(round, groupLabel)})), edges, qualifier: null, doublePrelim: true, allExplicit: true};
  }
  function prelimGroupTree(group, opts = {}) {
    const rawRounds = group?.rounds || [];
    const double = completeDoublePrelimTree(rawRounds, group?.label, opts.data);
    if (double) return double;
    const direct = buildPrelimGroupTree(rawRounds, group?.label, opts);
    if (direct) return direct;
    // 部分历史预选组除已核实至资格决定战的主树外，还附带同名无连线的平行档案轮次。
    // 仅当存在唯一显式终点且其余轮次与主树完全脱节时分层展示，不丢失任何记录。
    if (rawRounds.length < 3) return null;
    const matchById = new Map();
    const roundByMatchId = new Map();
    const inDeg = new Map();
    const outDeg = new Map();
    const feeders = new Map();
    for (const round of rawRounds) {
      for (const m of (round?.matches || [])) {
        if (!m?.id) continue;
        matchById.set(m.id, m);
        roundByMatchId.set(m.id, round);
        inDeg.set(m.id, 0);
        outDeg.set(m.id, 0);
      }
    }
    for (const m of matchById.values()) {
      if (m.next_match_id && matchById.has(m.next_match_id)) {
        outDeg.set(m.id, outDeg.get(m.id) + 1);
        inDeg.set(m.next_match_id, inDeg.get(m.next_match_id) + 1);
        if (!feeders.has(m.next_match_id)) feeders.set(m.next_match_id, []);
        feeders.get(m.next_match_id).push(m.id);
      }
    }
    const sinks = [...matchById.keys()].filter(id => inDeg.get(id) > 0 && outDeg.get(id) === 0);
    if (sinks.length !== 1) return null;
    const keptMatchIds = new Set();
    const queue = [sinks[0]];
    while (queue.length) {
      const id = queue.pop();
      if (keptMatchIds.has(id)) continue;
      keptMatchIds.add(id);
      for (const srcId of (feeders.get(id) || [])) queue.push(srcId);
    }
    if (keptMatchIds.size < 2) return null;
    const keptRoundSet = new Set([...keptMatchIds].map(id => roundByMatchId.get(id)));
    const treeRounds = rawRounds.filter(r => keptRoundSet.has(r));
    // Require every match inside treeRounds to belong to the connected tree or be a no-result/draw inside a linked round.
    if (treeRounds.some(r => (r.matches || []).some(m => !keptMatchIds.has(m.id) && (m.winner?.id || m.winner_id || m.next_match_id)))) return null;
    const archiveRounds = rawRounds.filter(r => !keptRoundSet.has(r) && (r.matches || []).length > 0);
    if (!archiveRounds.length) return null;
    // Detached archive records must not link into the tree.
    if (archiveRounds.some(r => (r.matches || []).some(m => m.next_match_id && keptMatchIds.has(m.next_match_id)))) return null;
    const tree = buildPrelimGroupTree(treeRounds, group?.label, {
      ...opts,
      verifiedByeFeed: opts.verifiedByeFeed || VERIFIED_PRELIM_BYE_FEEDS[treeRounds[0]?.id] || null,
    });
    return tree ? {...tree, archiveRounds} : null;
  }
  // Only source-confirmed byes may skip a recorded stage. Never extend this
  // rule to a similarly sized group whose bracket might merely be incomplete.
  const VERIFIED_PRELIM_BYE_FEEDS = {
    // LG19 Taiwan: Four report-confirmed feeds skip exactly one recorded round.
    lg_19_pq_tw1: [
      ["lg_19_m74", "lg_19_m79", 0, 2], ["lg_19_m90", "lg_19_m78", 0, 2],
      ["lg_19_m85", "lg_19_m81", 1, 1], ["lg_19_m86", "lg_19_m80", 1, 1],
    ],
    audit_r_samsung14_official_l_1: [['bw_m_335659', 'bw_m_335324', 0, 2]],
    audit_r_samsung14_official_m_1: [['bw_m_335676', 'bw_m_335329', 0, 2]],
    audit_r_samsung15_official_p_1: [['pro_m_d13d46df152e70e7', 'pro_m_c715dcd3c4df778f', 0, 2]],
    audit_r_samsung17_official_p_1: [['hotongo_m_82247', 'hotongo_m_82665', 0, 2]],
  };
  // LG29 China: four GSL groups (16 → 8), then four independent
  // qualifiers (8 → 4). Use recorded participants, never infer color.
  function lg29ChinaPrelimTree(group) {
    const sourceIds = ['lg_29_pq_cn1', 'lg_29_pq_cn2', 'lg_29_pq_cn3', 'lg_29_pq_cnf'];
    const source = group.rounds;
    if (source.length !== 4 || source.some((r, i) => r.id !== sourceIds[i]
        || r.matches?.length !== [8, 8, 4, 4][i])) return null;

    const records = new Map();
    for (const match of source.flatMap(r => r.matches)) {
      const ps = participants(match).filter(p => p.id);
      const winner = ps.find(p => p.id === (match.winner?.id || match.winner_id));
      if (!match.id || records.has(match.id) || ps.length !== 2 || ps[0].id === ps[1].id
          || !winner || !dateKey(match.date)) return null;
      records.set(match.id, {ps, winner, loser: ps.find(p => p.id !== winner.id)});
    }
    const playerSets = source.map(r => {
      const entries = r.matches.flatMap(m => records.get(m.id).ps.map(p => [p.id, m]));
      return new Map(entries);
    });
    if (playerSets.some((set, i) => set.size !== source[i].matches.length * 2)
        || [...playerSets[0].keys()].some(id => !playerSets[1].has(id))) return null;

    const edges = [], incoming = new Map();
    const connect = (from, stage, kind) => {
      const player = records.get(from.id)[kind];
      const target = playerSets[stage].get(player.id);
      if (!target || dateKey(from.date) >= dateKey(target.date)) return false;
      const key = target.id + ':' + player.id;
      if (incoming.has(key)) return false;
      incoming.set(key, {from, kind});
      edges.push({sourceId: from.id, targetId: target.id, player: player.name_zh || '', kind});
      return true;
    };
    for (const opening of source[0].matches) {
      if (!connect(opening, 1, 'winner') || !connect(opening, 1, 'loser')) return null;
    }
    for (const second of source[1].matches) {
      const feeds = records.get(second.id).ps.map(p => incoming.get(second.id + ':' + p.id));
      if (!feeds.every(f => f && f.kind === feeds[0]?.kind)) return null;
      if (feeds[0].kind === 'winner') {
        if (!connect(second, 3, 'winner') || !connect(second, 2, 'loser')) return null;
      } else if (!connect(second, 2, 'winner')) return null;
    }
    const orderedOpenings = [], orderedSeconds = [];
    for (const third of source[2].matches) {
      const feeds = records.get(third.id).ps.map(p => incoming.get(third.id + ':' + p.id));
      if (!feeds.every(Boolean) || new Set(feeds.map(f => f.kind)).size !== 2
          || !connect(third, 3, 'winner')) return null;
      // The winner-side and loser-side matches must come from the same opening group.
      const openingMatches = f => records.get(f.from.id).ps.map(p => incoming.get(f.from.id + ':' + p.id).from);
      const top = feeds.find(f => f.kind === 'loser'), bottom = feeds.find(f => f.kind === 'winner');
      const openings = openingMatches(top);
      if (!openingMatches(bottom).every(m => openings.includes(m))) return null;
      orderedOpenings.push(...openings);
      orderedSeconds.push(top.from, bottom.from);
    }
    const qualifiers = source[3].matches.map(m => records.get(m.id).winner);
    const finalists = source[3].matches.flatMap(m => records.get(m.id).ps.map(p => incoming.get(m.id + ':' + p.id)));
    if (!finalists.every(Boolean) || edges.length !== 32
        || new Set(orderedOpenings).size !== 8 || new Set(orderedSeconds).size !== 8) return null;
    const labels = ['第一阶段 · 首轮', '第一阶段 · 胜者战 / 败者战', '第一阶段 · 出线战', '第二阶段 · 本赛资格战'];
    const ordered = [orderedOpenings, orderedSeconds];
    const rounds = source.map((round, i) => ({...round, source_round_name: round.round_name,
      round_name: labels[i], matches: ordered[i] || round.matches}));
    // China Weiqi Association's second-round report supplies the actual group
    // numbers; finalist order in the database does not identify a group.
    const groupOrder = ['li_qincheng', 'wang_xinghao', 'fan_tingyu', 'ke_jie'];
    const displayCodes = new Map();
    for (const decider of source[2].matches) {
      const pair = records.get(decider.id).ps;
      const feeds = pair.map(p => incoming.get(decider.id + ':' + p.id));
      const upper = feeds.find(f => f.kind === 'loser').from;
      const lower = feeds.find(f => f.kind === 'winner').from;
      const index = groupOrder.indexOf(records.get(upper.id).winner.id);
      if (index < 0) break;
      const opening = records.get(upper.id).ps.map(p => incoming.get(upper.id + ':' + p.id).from);
      [...opening, upper, lower, decider].forEach((m, i) =>
        displayCodes.set(m.id, 'GRP-' + String.fromCharCode(65 + index) + '-' + (i + 1)));
    }
    // Preserve the full graph as a fallback and for consumers of its edges.
    // Reuse the shared GSL renderer with display-only copies for the main view.
    const displayRounds = rounds.map((r, i) => i < 3
      ? {...r, matches: r.matches.map(m => ({...m, bracket_code: displayCodes.get(m.id)}))}
      : {...r, round_name: '第二阶段 · 本赛资格战'});
    const stage = displayCodes.size === 20 ? extractGroupDoubleElimination(displayRounds) : null;
    let groupDouble = null;
    if (stage?.groups.length === 4 && stage.groups.every(g => g.first.length === 2 && g.qualifiers.length === 2)
        && stage.knockoutRounds.length === 1) {
      groupDouble = {...stage, title: '第一阶段 · 四组双败选拔'};
      stage.groups.forEach((g, index) => {
        g.label = '第' + (index + 1) + '组';
        for (const q of g.qualifiers) {
          q.tag = g.label + ' ' + (q.seed === 1 ? '①' : '②');
          const origin = stage.qualifierOriginMap[q.player.id];
          origin.groupLabel = g.label;
          origin.tag = q.tag;
        }
      });
    }
    return {rounds, edges, qualifiers, allExplicit: false, groupDouble};
  }
  // 海峰棋院 2025-10-15 初选、10-28 决选公告。两天各下两轮，不能按录入顺序连线。
  // https://www.haifong.org/news/content/61614CA153A1B408525A06EC2C2E51A2
  // https://www.haifong.org/news/content/C808E420CD4E5A6524D5D9754B8AD28B
  const shinhanTaiwanStages = [
    ['初选第1轮', ['64','66','69','70','72','wpq_9981c3c2fae327c3bb','tw_shinhan01_qual_41103','tw_shinhan01_qual_41102']],
    ['初选第2轮', ['65','67','68','71','73','74','75','tw_shinhan01_qual_41104']],
    ['决选8强', ['76','79','80','81']], ['决选半决赛', ['77','78']], ['决选决赛', ['82']],
  ];
  // 原轮名省去了赛区，按原始赛名和分组赛果归位（公开7组两名胜者会师决胜轮）。
  const qualifyingOrigins = new Map([
    ...['529348','529513','529576','529584','529601'].map(id => ['bw_m_' + id, '韩国']),
    ['bw_m_531793', '中国'], ['hotongo_m_214999', '综合预选'], ['wpq_290bd37c90478ab3c7', '综合预选'],
  ]);
  // 烂柯杯、棋仙战部分预选按日期或赛区归档，同一轮可能有多个出线口。
  // 只在展示副本中沿胜者的下一次出场连线，原始轮次仍用于列表和编辑。
  function regionalQualifyingTrees(data, groups) {
    const main = new Set(visibleRounds(data).filter(r => !isPrelimRound(r))
      .flatMap(r => r.matches.flatMap(m => participants(m).map(p => p.id))));
    const pools = new Map(), used = new Set(), trees = [];
    for (const group of groups) {
      if (group.tree) continue;
      for (const round of group.rounds) {
        const name = round.round_name;
        if (/败者组|循环|积分编排|积分赛/.test(name)) continue;
        let region = group.region, label = group.label;
        const unified = /(?:综合|统合)预选赛?[｜|]?((?:公开|女子|中年|常青)\d*组)?/.exec(name);
        if (unified) {
          region = '综合预选';
          label = unified[1] || label;
        } else if (/韩国[一二]次预选/.test(name)) {
          region = '韩国';
          label = /女子组|元老组/.exec(name)?.[0] || label;
        } else if (/东南亚预选|欧洲预选/.test(name)) {
          region = /东南亚预选|欧洲预选/.exec(name)[0];
        } else if (/北美选拔｜胜者组/.test(name)) region = '北美选拔';
        const ordinal = Number(/第(\d+)[轮场]/.exec(name)?.[1] || (/半决赛|4强/.test(name) ? 8 : /决赛|决胜轮/.test(name) ? 9 : 0));
        for (const match of round.matches) {
          const origin = qualifyingOrigins.get(match.id) || region;
          if (match.id === 'bw_m_529588' && match.result_method === 'double_loss' && !match.winner_id && !match.winner?.id) {
            const rounds = [{...round, source_rounds: [round], round_name: '一次预选第1轮', matches: [match]}];
            trees.push({key: 'qualifying::' + match.id, region: origin, title: '韩国选拔 · 双方判负',
              rounds, games: 1, tree: {rounds, edges: [], qualifier: null, allExplicit: true}});
            used.add(match.id);
            continue;
          }
          if (origin === '预选/复赛' || origin === '其他地区') continue;
          const category = qualifyingOrigins.has(match.id) ? null : label;
          const key = origin === '综合预选' ? origin : origin + ':' + (category || '');
          if (!pools.has(key)) pools.set(key, []);
          const day = dateKey(match.date), ids = participants(match).map(p => p.id);
          const win = match.winner?.id || match.winner_id;
          if (!day || !ids[0] || !ids[1] || ids[0] === ids[1] || !ids.includes(win)) continue;
          const stage = data.edition.id === 'shinhan_01' && origin === '中国台湾'
            ? shinhanTaiwanStages.findIndex(([, list]) => list.includes(match.id.replace(/^shinhan_01_m/, ''))) : -1;
          const step = stage < 0 ? ordinal : stage + 1;
          const phase = /[一二]次预选/.exec(name)?.[0]
            || (origin === '韩国' && qualifyingOrigins.has(match.id) ? '一次预选' : '');
          const tail = /第\d+[轮场]$/.exec(name)?.[0] || name.split('｜').pop().replace(/^台湾选拔/, '');
          const caption = stage >= 0 ? shinhanTaiwanStages[stage][0] : phase + tail;
          pools.get(key).push({region: origin, label: category, round, match, ids, win, day, step, caption, feeds: []});
        }
      }
    }
    for (const pool of pools.values()) {
      const history = new Map();
      for (const node of pool) for (const id of node.ids) {
        if (!history.has(id)) history.set(id, []);
        history.get(id).push(node);
      }
      for (const [id, games] of history) {
        games.sort((a,b) => a.day.localeCompare(b.day) || a.step - b.step);
        for (let i = 0; i + 1 < games.length; i++) {
          const a = games[i], b = games[i+1];
          if (a.win !== id) continue;
          if (a.match.next_match_id) {
            if (a.match.next_match_id !== b.match.id) continue;
          } else {
            const ambiguous = (x,y) => x && y && x.day === y.day && (!x.step || !y.step || x.step === y.step);
            if (ambiguous(games[i-1],a) || ambiguous(a,b) || ambiguous(b,games[i+2])) continue;
            if (a.label && b.label && a.label !== b.label) continue;
          }
          a.target = b;
          b.feeds.push(a);
        }
      }
      for (const root of pool) {
        if (root.target || root.match.next_match_id) continue;
        if (!root.feeds.length) {
          if (root.region !== '日本' || !data.edition.id.startsWith('shinhan_') || !main.has(root.win)
              || !root.match.winner?.name_zh || pool.some(n => n !== root && n.ids.includes(root.win))) continue;
          const rounds = [{...root.round, round_name: '资格决定战', source_rounds: [root.round], matches: [root.match]}];
          trees.push({key: 'qualifying::' + root.match.id, region: root.region, rounds, games: 1,
            title: '日本选拔 · ' + root.match.winner.name_zh + '晋级组', namedByWinner: true,
            tree: {rounds, edges: [], qualifier: root.match.winner, allExplicit: true}});
          used.add(root.match.id);
          continue;
        }
        const levels = [[root]];
        while (levels.at(-1).some(n => n.feeds.length)) levels.push(levels.at(-1).flatMap(n => n.feeds));
        const nodes = levels.flat(), labels = new Set(nodes.map(n => n.label).filter(Boolean));
        if (labels.size > 1 || new Set(nodes.flatMap(n => n.ids)).size !== nodes.length + 1) continue;
        const label = [...labels][0], region = root.region;
        const rounds = levels.reverse().map((level, i) => {
          const dates = [...new Set(level.map(n => n.day))].sort();
          const names = [...new Set(level.map(n => n.caption))];
          return {id: root.match.id + '_stage_' + i, round_order: i + 1, source_rounds: [...new Set(level.map(n => n.round))],
            round_name: names.length === 1 && /轮|场|强|决赛/.test(names[0]) ? names[0] : '第' + (i + 1) + '轮',
            date_range: dates.join(' / '), matches: level.map(n => n.target
              ? {...n.match, next_match_id: n.target.match.id} : n.match)};
        });
        const tree = buildPrelimGroupTree(rounds, label);
        if (!tree) continue;
        tree.allExplicit = nodes.every(n => !n.target || n.match.next_match_id);
        if (!main.has(root.win)) tree.qualifier = null;
        const title = QUALIFIER_REGION_LABELS[region] || region;
        const branch = root.match.winner?.name_zh || root.day;
        // 公开18组同日三劫循环后重赛，首局没有胜者，晋级只取重赛结果。
        if (data.edition.id === 'lanke_03' && label === '公开18组') {
          const original = visibleRounds(data).flatMap(r => r.matches).find(m => m.id === 'bw_m_594749');
          const replay = nodes.find(n => n.match.id === 'bw_m_594750');
          if (original && replay && isNoResult(original) && !original.winner?.id && !original.winner_id
              && original.date === replay.day && participants(original).every(p => replay.ids.includes(p.id))) {
            const i = rounds.findIndex(r => r.matches.some(m => m.id === replay.match.id));
            for (const list of [rounds, tree.rounds]) {
              const stage = list[i];
              const game = stage.matches.find(m => m.id === replay.match.id);
              stage.matches = stage.matches.map(m => m === game ? {...original, next_match_id: game.id} : m);
              list.splice(i + 1, 0, {...stage, id: stage.id + '_replay', round_name: '重赛', matches: [game]});
              list.forEach((round, index) => { round.round_order = index + 1; });
            }
            for (const edge of tree.edges) if (edge.targetId === replay.match.id) edge.targetId = original.id;
            for (const stage of rounds) for (const m of stage.matches) {
              if (m.next_match_id === replay.match.id && m.id !== original.id) m.next_match_id = original.id;
            }
            tree.edges.push({sourceId: original.id, targetId: replay.match.id, player: '', kind: 'replay'});
            tree.allExplicit = false;
            used.add(original.id);
          }
        }
        // 北美首轮两名负者进入败者组，第二席不能由败者组首轮直接推定。
        if (data.edition.id === 'lanke_02' && root.match.id === 'bw_m_581516' && root.feeds.length === 2) {
          const lower = visibleRounds(data).find(r => r.matches.some(m => m.id === 'bw_m_581518'));
          const game = lower?.matches.find(m => m.id === 'bw_m_581518');
          const losers = root.feeds.map(n => participants(n.match).find(p => p.id !== n.win));
          if (game && new Set(losers.map(p => p.id)).size === 2 &&
              losers.every((p,i) => hasPlayer(game, p) && root.feeds[i].day < game.date)) {
            for (const list of [rounds, tree.rounds]) {
              list[0].round_name = '首轮';
              list[1].round_name = '胜者组 · 败者组';
              list[1].matches = [...list[1].matches, game];
              list[1].source_rounds = [...list[1].source_rounds, lower];
            }
            root.feeds.forEach((n,i) => tree.edges.push({
              sourceId: n.match.id, targetId: game.id, player: losers[i].name_zh, kind: 'loser',
            }));
            tree.qualifier = null;
            tree.allExplicit = false;
            used.add(game.id);
            const last = visibleRounds(data).find(r => r.matches.some(m => m.id === 'lanke_02_na_ogs_62414150'));
            const final = last?.matches.find(m => m.id === 'lanke_02_na_ogs_62414150');
            const runner = participants(root.match).find(p => p.id !== root.win);
            if (final && runner?.id && game.winner?.id && game.winner.id !== runner.id
                && hasPlayer(final, runner) && hasPlayer(final, game.winner) && final.date > game.date && final.date > root.day) {
              const stage = {...last, source_rounds: [last], round_name: '败者组决胜局', matches: [final]};
              rounds.push(stage);
              tree.rounds.push(stage);
              tree.edges.push({sourceId: game.id, targetId: final.id, kind: 'winner', player: game.winner.name_zh},
                {sourceId: root.match.id, targetId: final.id, kind: 'loser', player: runner.name_zh});
              used.add(final.id);
            }
          }
        }
        trees.push({key: 'qualifying::' + root.match.id, region, label, rounds, games: rounds.reduce((n,r) => n + r.matches.length, 0),
          namedByWinner: !label && Boolean(tree.qualifier),
          title: region === '北美选拔' ? title : [title, label || (tree.qualifier ? branch + '晋级组' : branch + '分支')].join(' · '), tree});
        for (const n of nodes) used.add(n.match.id);
      }
    }
    const remaining = groups.flatMap(g => {
      if (g.tree) return [g];
      const rounds = g.rounds.map(r => ({...r, matches: r.matches.filter(m => !used.has(m.id))})).filter(r => r.matches.length);
      if (!rounds.length) return [];
      const games = rounds.reduce((count,r) => count + r.matches.length, 0);
      const title = games === g.games ? g.title : (g.title || g.label || g.region) + ' · 其他对局';
      return [{...g, title, rounds, games}];
    });
    const order = [...PRELIM_REGION_ORDER, '北美选拔', '东南亚预选', '欧洲预选'];
    return sortGroupLabels([...remaining, ...trees].sort((a,b) =>
      Number(!a.tree) - Number(!b.tree) || order.indexOf(a.region) - order.indexOf(b.region)), g => g.title || g.key);
  }
  // Keep every tree independent. Slots are in the receiving game's player
  // order, which can differ from both draw order and the earlier games' colors.
  function compactPrelimSlots(tree) {
    if (!tree || tree.groupDouble || tree.archiveRounds?.length || ![2, 3].includes(tree.rounds.length)) return null;
    const rounds = tree.rounds, slots = rounds.map(() => []);
    if (rounds.at(-1).matches.length !== 1) return null;
    const seen = new Set();
    function visit(match, depth, span = 1) {
      if (seen.has(match.id) || (!listedMatch(match) && !isAdvancementOnly(match)) || match.isSeries || match.series_score) return false;
      seen.add(match.id);
      slots[depth].push(span > 1 ? {match, span} : {match});
      const players = participants(match);
      if (!players[0].id || !players[1].id || players[0].id === players[1].id) return false;
      if (!depth) return true;
      const incoming = tree.edges.filter(e => e.targetId === match.id);
      if (incoming.length > 2 || (depth >= 2 && !incoming.length)) return false;
      for (const player of players) {
        const source = rounds[depth - 1].matches.find(m =>
          (m.winner?.id || m.winner_id) === player.id && incoming.some(e => e.sourceId === m.id && e.kind === 'winner'));
        if (source) {
          if (!visit(source, depth - 1)) return false;
        } else if (depth === 1) {
          slots[0].push({entrant: player, target: match});
        } else if (depth === 2) {
          const cross = rounds[0].matches.find(m =>
            (m.winner?.id || m.winner_id) === player.id && incoming.some(e => e.sourceId === m.id && e.kind === 'winner'));
          if (cross) {
            slots[1].push({spacer: true});
            if (!visit(cross, 0, 2)) return false;
          } else {
            slots[1].push({entrant: player, target: match});
            slots[0].push({spacer: true}, {spacer: true});
          }
        } else return false;
      }
      return true;
    }
    if (!visit(rounds.at(-1).matches[0], rounds.length - 1) || seen.size !== tree.edges.length + 1
        || seen.size !== rounds.reduce((n, r) => n + r.matches.length, 0)) return null;
    return slots;
  }

  function prelimOverviews(groups) {
    const batches = new Map();
    for (const group of groups) {
      const numbered = /^(.*?)(?:第)?([A-Z]|\d+)组$/.exec(group.label || '');
      if (!numbered || /^(?:世界)?U$/i.test(numbered[1]) || group.namedByWinner) continue;
      // Include the entire path before the group, even when the short label
      // drops a selection stage, region or category.
      const paths = group.rounds.map(r => String(r.round_name).split(group.label));
      if (!paths.every(([path, tail]) => tail != null && path === paths[0][0])) continue;
      const [, family, number] = numbered;
      const key = 'overview:' + JSON.stringify([group.region, paths[0][0], family, /\d/.test(number)]);
      if (!batches.has(key)) {
        const region = QUALIFIER_REGION_LABELS[group.region] || group.region;
        const prefix = paths[0][0].split(/[｜|]/).slice(1)
          .filter(s => s && ![region, region + '赛', group.region + '预选', '综合预选', '统合预选'].includes(s));
        const title = [!['预选/复赛','其他地区'].includes(region) ? region : '', ...prefix, family].filter(Boolean);
        batches.set(key, {key, title: [...new Set(title)].join(' · ') || '分组预选', items: [], totalGroups: 0, minDepth: Infinity, maxDepth: 0, depth: 0, incomplete: false});
      }
      const batch = batches.get(key);
      // List-only groups still count towards the family total. Keep their
      // individual controls and never infer missing advancement links.
      batch.totalGroups++;
      if (!group.tree || paths.some(([path, tail]) => /循环|双败|胜者组|败者组|瑞士|积分编排|加赛|重赛/.test(path + tail))) continue;
      const slots = compactPrelimSlots(group.tree);
      if (!slots) {
        batch.incomplete = true;
        continue;
      }
      batch.minDepth = Math.min(batch.minDepth, slots.length);
      batch.maxDepth = Math.max(batch.maxDepth, slots.length);
      batch.depth = batch.maxDepth;
      batch.items.push({group, slots, number});
    }
    const result = [...batches.values()].filter(batch => !batch.incomplete && batch.items.length >= 2);
    const titles = result.map(b => b.title);
    for (const batch of result) {
      if (titles.indexOf(batch.title) !== titles.lastIndexOf(batch.title)) {
        const depthLabel = batch.minDepth === batch.maxDepth ? batch.maxDepth + '轮' : `${batch.minDepth}–${batch.maxDepth}轮`;
        batch.title += ' · ' + depthLabel;
      }
    }
    return result;
  }

  function prelimTreeGroups(data) {
    const groups = prelimGroups(data, {includeAdvancement: true}).map(group => ({
      ...group,
      key: group.key || `${group.region}::${group.label || ''}`,
      tree: /^samsung_\d+$/.test(data.edition?.id) && !group.label && group.region === '预选/复赛'
        ? null : (data.edition?.id === 'lg_29' ? lg29ChinaPrelimTree(group) : null) || prelimGroupTree(group, {
        data,
        showOpeningReplays: data.edition?.id === 'samsung_25',
        verifiedByeFeed: VERIFIED_PRELIM_BYE_FEEDS[group.rounds[0]?.id] || null,
        allowStaggeredFeed: data.tournament?.id === 'kr_stick' && Number(data.edition?.edition_number) === 1,
      }),
    }));
    const display = /^(?:lanke_0[1-4]|shinhan_0[12])$/.test(data.edition?.id)
      ? regionalQualifyingTrees(data, groups) : groups;
    return {groups: display, hasTrees: display.some(group => Boolean(group.tree)), overviews: prelimOverviews(display)};
  }
  const QUALIFIER_REGION_LABELS = Object.freeze({
    中国: '中国选拔', 日本: '日本选拔', 韩国: '韩国选拔', 中国台湾: '中国台湾选拔',
    综合预选: '统合预选',
  });
  const QUALIFIER_CLASS_ORDER = ['公开', '一般', '男子', '种子', '中老年', '元老', '女子', 'U20', '世界', '业余'];
  function qualifierPresentation(round, editionId, region, label) {
    const name = String(round.round_name || '').trim();
    const samsung = /^samsung_\d+$/.test(editionId);
    const lg = /^lg_\d+$/.test(editionId);
    const bare = name.replace(PRELIM_STAGE_PREFIX, '').trim();
    const country = /^(中国(?:台湾)?|日本|韩国|中华台北|台湾)(?:代表)?[｜|]?((?:第?[一二三123]次)?预选|选拔|予選)/.exec(bare);
    if (country) region = /台湾|台北/.test(country[1]) ? '中国台湾' : country[1];
    let phase = label && country?.[2].endsWith('次预选') ? country[2] : '';
    if (lg) {
      if (editionId === 'lg_20' && /^预选赛[｜|]20周年新锐挑战者赛/.test(name)) {
        region = '20周年新锐挑战者赛';
      }
      if (region === '中国' && /^lg_2[78]$/.test(editionId)) {
        phase = /[｜|](第[一二]阶段)[｜|]/.exec(bare)?.[1] || '';
      }
      if (/^(?:统合|综合)预选(?:赛)?/.test(bare)) region = '综合预选';
      if (!label && !/[｜|]/.test(name)) {
        const group = /^(?:(?:统合|综合)?预选(?:赛)?)[\s（(]*([A-Z]|\d+)组/.exec(name);
        if (group) label = group[1] + '组';
      }
    }
    if (samsung) {
      const n = Number(editionId.split('_')[1]);
      if (n <= 2 && region === '韩国' && /(?:第2次预选|预选第2次)/.test(name)) {
        // 原始赛历中的「二次预选」是统合阶段；旧目录误加了韩国选拔前缀。
        region = '综合预选';
      }
      if (/^业余[A-Z]组$/.test(label || '') && /业余预选/.test(name) && (n >= 21 && n <= 24 || n >= 29)) {
        region = '韩国业余选拔';
      }
      if (![25, 26, 27, 28].includes(n) && region === '预选/复赛'
          && (/^(?:统合|综合)预选(?:赛)?[｜|]/.test(bare) || /^(?:统合|综合)预选(?:赛)?$/.test(bare)
              || /^(?:[A-Z]组|.+出线组|(?:女子|中老年|元老)[A-Z]组|公开组第\d+组)$/.test(label || ''))) {
        region = '综合预选';
      }
    }
    return {region, label, phase};
  }
  function qualifierGroupOrder(section) {
    const name = section.label || '';
    const numbered = /^(.*?)(?:第)?([A-Z]|\d+)组$/.exec(name);
    if (!numbered || /^(?:U|世界U)$/i.test(numbered[1])) {
      const named = !!name && name !== '组';
      const knownRegion = !!QUALIFIER_REGION_LABELS[section.region] && section.region !== '综合预选'
        || section.region === '韩国业余选拔' || section.region === '20周年新锐挑战者赛';
      return [named ? 1 : knownRegion ? 2 : 3, 0, 0];
    }
    const family = numbered[1].replace(/组第?$|第$/, '');
    const familyIndex = QUALIFIER_CLASS_ORDER.indexOf(family);
    return [0, family ? (familyIndex < 0 ? QUALIFIER_CLASS_ORDER.length + 1 : familyIndex + 1) : 0,
      /^\d+$/.test(numbered[2]) ? Number(numbered[2]) : numbered[2].charCodeAt(0) - 64];
  }
  function qualifierTitle(section) {
    const region = QUALIFIER_REGION_LABELS[section.region] || section.region;
    if (section.label === '组') return region + ' · 预选组';
    const label = (section.label || '').replace(/^(一般|男子|女子|中老年|元老)(?:第)?(\d+)组$/, '$1组第$2组');
    if (label) return (region === '预选/复赛' || region === '其他地区') ? label
      : [region, section.phase, label].filter(Boolean).join(' · ');
    if (region === '预选/复赛' || region === '其他地区') return '未细分预选' + (region === '其他地区' ? ' · 其他记录' : '');
    if (region === '统合预选') return region + ' · 未细分';
    return region;
  }
  // Team fixtures may exist before their individual board games are recorded.
  function visibleRounds(data, {includeEmpty = false, includeAdvancement = false} = {}) {
    const ties = new Set((data.team_competition?.ties || []).map(t => t.round_id).filter(Boolean));
    return (data.rounds || []).flatMap(r => {
      const original = r.matches || [];
      const matches = original.filter(m => listedMatch(m) || (includeAdvancement && isAdvancementOnly(m)));
      // 仅留档的来源复本不占赛段、签位或日期范围；无对局的真实待赛赛段仍按原逻辑处理。
      if (!matches.length && !ties.has(r.id) && (!includeEmpty || original.length)) return [];
      return [matches.length === original.length ? r : {...r, matches}];
    });
  }

  function prelimGroups(data, {includeAdvancement = false} = {}) {
    if (guksu2014ClassStages(data)) return [];
    const editionId = String(data.edition?.id || '');
    const structured = /^(?:samsung|lg)_\d+$/.test(editionId);
    const sections = new Map();
    for (const round of visibleRounds(data, {includeAdvancement})) {
      if (!isPrelimRound(round)) continue;
      const display = prelimDisplayRound(round);
      const initialRegion = prelimRegionOf(display);
      const initialLabel = prelimGroupOf(display);
      const {region, label, phase} = qualifierPresentation(display, editionId, initialRegion, initialLabel);
      const key = [region, phase, label || ''].filter((_, index) => index !== 1 || phase).join('::');
      if (!sections.has(key)) {
        sections.set(key, {key, region, label, phase, rounds: [], first: round.round_order ?? 0});
      }
      sections.get(key).rounds.push(display);
    }
    const regionOrder = region => {
      const index = PRELIM_REGION_ORDER.indexOf(region);
      return index < 0 ? PRELIM_REGION_ORDER.length : index;
    };
    const result = [...sections.values()];
    for (const section of result) if (structured) section.sortKey = qualifierGroupOrder(section);
    result.sort((a, b) => {
      if (!structured) return regionOrder(a.region) - regionOrder(b.region) || a.first - b.first;
      const [tierA, familyA, numberA] = a.sortKey;
      const [tierB, familyB, numberB] = b.sortKey;
      return tierA - tierB || regionOrder(a.region) - regionOrder(b.region)
        || Number(a.phase === '第二阶段') - Number(b.phase === '第二阶段')
        || familyA - familyB || numberA - numberB || a.first - b.first;
    });
    const ordered = structured ? result : sortGroupLabels(result, s => s.key);
    return ordered.map(section => ({
      region: section.region, label: section.label, rounds: section.rounds,
      ...(structured || section.phase ? {key: section.key} : {}),
      ...(structured || (section.label && QUALIFIER_REGION_LABELS[section.region] && section.region !== '综合预选')
        ? {title: qualifierTitle(section)} : {}),
      games: section.rounds.reduce((n, r) => n + (r.matches || []).filter(m => listedMatch(m)).length, 0),
    }));
  }
  // 只凭对局原轮次判定为预选的赛段，按来源的原始轮次名显示：否则“决赛”
  // 这类本赛名称会出现在预选分组里。
  const ORIGIN_LABEL = /原轮次[：:]\s*([^；\n]+)/;
  function prelimDisplayRound(round) {
    const name = String(round.round_name || '').trim();
    // 待核赛段名里已写明预选阶段时，按原轮次名显示在预选分组，不再占待核列表。
    if (PARKED_PRELIM_NAME.test(name)) {
      const tail = name.replace(/^(?:待归类赛段|赛段待核)\s*[｜|]\s*/, '').replace(/^本赛\s*[｜|]\s*/, '');
      return {...round, source_round_name: name, round_name: '预选/复赛｜' + tail};
    }
    const named = PRELIM_STAGE_PREFIX.test(name)
      || /预选|预赛|本选|予選|예선|선발전|选拔|ファースト/.test(name.replace(/\s+/g, ''));
    if (named || PENDING_ROUND_NAME.test(name)) return round;
    const matches = round.matches || [];
    if (!matches.length || !matches.every(m => PRELIM_ORIGIN.test(String(m.notes || '')))) return round;
    const hit = matches.map(m => ORIGIN_LABEL.exec(String(m.notes || ''))).find(Boolean);
    return hit ? {...round, source_round_name: name, round_name: '预选/复赛｜' + hit[1].trim()} : round;
  }
  function combineReplayedMatches(round) {
    const byId = new Map(round.matches.map(match => [match.id, match]));
    const candidates = new Map();
    for (const original of round.matches) {
      // A jigo is a result, not generally the same thing as an annulled game.
      // Pair it only when the archive explicitly identifies a played replay.
      const jigo = original.result_method === 'draw' && (original.match_status === 'no_result' || Boolean(original.replay_match_id));
      if ((!isNoResult(original) && !jigo) || original.winner?.id || original.winner_id || original.next_match_id) continue;
      const pair = /(?:^|。)(同日|同轮异日|异日)?(?:重赛|复赛)为 ([\w-]+)。/.exec(original.notes || '');
      // Public builds expose only validated reciprocal IDs, never private notes.
      // Local historical files retain the existing exact-reference fallback.
      const explicitId = original.replay_match_id;
      const replay = byId.get(explicitId || pair?.[2]);
      if (!replay?.winner?.id || (explicitId
          ? replay.replay_original_id !== original.id
          : !replay.notes?.includes(('原局为 ' + original.id + '。')))) continue;
      if ((explicitId && replay.date === original.date) || pair?.[1] === '同日') {
        if (replay.date !== original.date) continue;
      } else if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(original.date || '')
          || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(replay.date || '') || replay.date <= original.date) {
        continue;
      }
      const ids = participants(original).map(player => player.id);
      const replayIds = participants(replay).map(player => player.id);
      if (ids.length !== 2 || replayIds.length !== 2 || new Set(ids).size !== 2
          || !ids.every(id => id && replayIds.includes(id)) || !ids.includes(replay.winner.id)) continue;
      if (!candidates.has(replay.id)) candidates.set(replay.id, []);
      candidates.get(replay.id).push(original);
    }
    const originals = new Set(), replays = new Map();
    for (const [replayId, entries] of candidates) {
      if (entries.length !== 1) continue;
      const [original] = entries;
      const replay = byId.get(replayId);
      originals.add(original.id);
      replays.set(replayId, {...replay, subgames: [original, replay]});
    }
    if (!originals.size) return round;
    return {...round, matches: round.matches.filter(match => !originals.has(match.id)).map(match => replays.get(match.id) || match)};
  }

  // Verified Lee Bung brackets record each actual leg. Only explicit, complete
  // best-of-three positions collapse into one advancement node.
  function combineLeeBungSeries(data, rounds) {
    // One historical Masters edition has verified advancement but a number
    // of surviving series are missing legs. Never manufacture a leg or score.
    const sparse = data.edition?.id === 'bw_e_ae0842f9b8';
    if (data.tournament?.id !== 'kr_leebung' && !sparse) return rounds;
    return rounds.map(round => {
      if (!/^本赛(?:64|32|16|8)强（三番棋）$|^本赛半决赛（三番棋）$/.test(round.round_name || '')) return round;
      const slots = new Map();
      for (const g of round.matches || []) {
        const code = /^BO3-(\d+)-G([123])$/.exec(g.bracket_code || '');
        if (!code) return round;
        const slot = Number(code[1]), leg = Number(code[2]);
        if (!slots.has(slot)) slots.set(slot, new Map());
        const series = slots.get(slot);
        if (series.has(leg)) return round;
        series.set(leg, g);
      }
      if (!slots.size) return round;
      const combined = [];
      for (const [slot, series] of [...slots].sort((a,b) => a[0] - b[0])) {
        const games = [...series].sort((a,b) => a[0] - b[0]).map(x => x[1]);
        if (!games.length || games.length > 3 || (!sparse && (games.length < 2 || !games.every((g,i) => series.get(i+1) === g)))) return round;
        const players = participants(games[0]);
        if (players.length !== 2 || !players[0]?.id || !players[1]?.id || players[0].id === players[1].id) return round;
        if (!games.every(g => g.winner?.id && players.some(p => p.id === g.winner.id) &&
            participants(g).length === 2 && players.every(p => participants(g).some(q => q.id === p.id)))) return round;
        const last = games.at(-1);
        const declared = sparse ? games[0].series_winner_id : last.winner.id;
        if (sparse && (!declared || !games.every(g => g.series_winner_id === declared))) return round;
        const winner = players.find(p => p.id === declared);
        if (!winner) return round;
        const won = games.filter(g => g.winner.id === winner.id).length;
        const complete = games.length >= 2 && won === 2
          && games.every((g,i) => series.get(i+1) === g)
          && games.at(-1).winner.id === winner.id
          && (games.length < 3 || games[0].winner.id !== games[1].winner.id);
        if (!complete && !sparse) return round;
        const opponent = players.find(p => p.id !== winner.id);
        const score = complete ? '2-' + (games.length - 2) : '';
        const dates = games.map(g => dateKey(g.date)).filter(Boolean).sort();
        const span = dates.length ? (dates[0] === dates.at(-1) ? dates[0] : dates[0] + ' ～ ' + dates.at(-1)) : '';
        combined.push({...last, id:last.id, isSeries:true, winner, black_player: null, white_player: null,
          participant_1: winner, participant_2: opponent, series_score: score, winner_score: complete ? '2' : '—',
          loser_score: complete ? String(games.length - 2) : '—', player_scores:complete ? [2,games.length-2] : ['—','—'],
          draw_order:slot, date:span, subgames:games, result_detail:complete ? score + ' 胜出' : '晋级已核，分局未全'});
      }
      return {...round, round_name: round.round_name.replace('（三番棋）',''), matches:combined, source_rounds:[round]};
    });
  }


  // The first Kansai Open had five independent championships. The viewer's
  // single-tree layout is for the Open class; keep the four other classes
  // visible in a separate match-list scope, without cross-class edges.
  const isKansaiOpenOtherClass = (data, round) => data?.edition?.id === 'jp_k_open_001'
    && /^分组淘汰赛[｜|][A-D]组[｜|](?:8强|半决赛|决赛)$/.test(round?.round_name || '');

  const isHistoricalKiseiFeeder = (data, round) => data?.tournament?.id === 'jp_kisei'
    && [4,5,6,7,8,9,12].includes(Number(data.edition?.edition_number))
    && /^(?:全段争霸战|帕拉马斯战)[｜|]/.test(round?.round_name || '');

  function sourceRoundsForView(data, {checkGaps = false, includeAdvancement = false} = {}) {
    const recordedSelection = guksu2014ClassStages(data);
    if (recordedSelection) return { mainRounds: recordedSelection, thirdPlaceRound: null, prelimRounds: [], sideEventRounds: [], unclassifiedRounds: [] };
    const parallelRounds = mungyeong18ClassStages(data) || hwaseong2017ClassStages(data);
    if (parallelRounds) return { mainRounds: parallelRounds.flat(), thirdPlaceRound: null, prelimRounds: [], sideEventRounds: [], unclassifiedRounds: [] };
    // Validation and published redraw schedules need the gaps hidden in ordinary views.
    const rounds = checkGaps
      ? visibleRounds(data, {includeEmpty: true, includeAdvancement}).filter(r => !isHistoricalEmptyRound(r))
      : visibleRounds(data, {includeAdvancement});
    if (isAsianGamesMultiEvent(data) || isYouthAgeGroupEdition(data) || isBeijingMindSportsGames(data) || isChineseMultiSportEdition(data)) return {
      mainRounds: rounds.filter(r => !isPrelimRound(r) && !isSideEventRound(r) && !isUnclassifiedRound(r)),
      thirdPlaceRound: null, prelimRounds: rounds.filter(isPrelimRound).map(prelimDisplayRound),
      sideEventRounds: rounds.filter(isSideEventRound), unclassifiedRounds: rounds.filter(isUnclassifiedRound),
    };
    if (isIndividualChallengeLadder(data)) return {
      mainRounds: rounds.filter(r => r.matches?.length).map(r => ({...r,
        matches: [...r.matches].sort((a, b) =>
          (Number(a.draw_order) || Infinity) - (Number(b.draw_order) || Infinity)
          || String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id)),
      })),
      thirdPlaceRound: null, prelimRounds: [], sideEventRounds: [], unclassifiedRounds: [],
    };
    if (isRegionalCompetitionCollection(data)) return {
      mainRounds: rounds.filter(r => (r.matches || []).length && !isUnclassifiedRound(r)),
      thirdPlaceRound: null, prelimRounds: [], sideEventRounds: [],
      unclassifiedRounds: rounds.filter(isUnclassifiedRound),
    };
    if (isTeamCompetition(data)) return {mainRounds:rounds.filter(r=>!isPrelimRound(r)&&!isSideEventRound(r)&&!isUnclassifiedRound(r)),thirdPlaceRound:null,
      prelimRounds:rounds.filter(isPrelimRound).map(prelimDisplayRound),
      sideEventRounds:rounds.filter(isSideEventRound),
      unclassifiedRounds:rounds.filter(isUnclassifiedRound)};
    const mainRounds = [], thirdPlaceRounds = [], prelimRounds = [], sideEventRounds = [], unclassifiedRounds = [];
    const hasChallengeFinal = rounds.some(r =>
      !isPrelimRound(r) && !isSideEventRound(r) && !isUnclassifiedRound(r)
      && /挑戦手合|挑战赛|挑戦\s*\d+\s*番/.test(r.round_name || ''));
    for (const round of rounds) {
      if (isPrelimRound(round)) { prelimRounds.push(prelimDisplayRound(round)); continue; }
      if (isSideEventRound(round) || isKansaiOpenOtherClass(data, round) || isHistoricalKiseiFeeder(data, round)) { sideEventRounds.push(round); continue; }
      if (isUnclassifiedRound(round)) { unclassifiedRounds.push(round); continue; }
      if (/季军|季軍|三四名|三、四名|三位|3位|3rd/i.test(round.round_name || '')) {
        // Independently awarded groups can each have a placement game.
        // Keep an explicit group qualifier instead of collapsing all bronze games into
        // one terminal card carrying the first group's label.
        const groupPodiums = data.podium_groups || data.group_podium || [];
        const groupedPlacement = groupPodiums.length > 1 && /[｜|](?:[^｜|]+组)$/.test(round.round_name || '');
        if (groupedPlacement) mainRounds.push(round);
        else thirdPlaceRounds.push(round);
      } else if (round.matches.length === 40 && round.matches.every(m => /^GRP-[A-H]-[1-5]$/.test(m.bracket_code || ''))) {
        for (const [i, stages] of [[1, [1, 2]], [2, [3, 4]], [3, [5]]]) {
          mainRounds.push({...round, id: `${round.id}_stage${i}`, round_order: `${round.round_order}_${i}`,
            round_name: ['小组双败 · 首轮', '小组双败 · 胜者战 / 败者战', '小组双败 · 出线战'][i - 1],
            matches: round.matches.filter(m => stages.includes(Number(m.bracket_code.slice(-1))))});
        }
      } else {
        const titleEvent = ['jp_kisei','jp_meijin','jp_oza','jp_tengen','jp_gosei','jp_jyudan','jp_okan','jp_fhoninbo','jp_fmeijin','jp_fkisei','jp_aidu'].includes(data.tournament?.id)
          || data.tournament?.id === 'jp_honinbo' || hasChallengeFinal;
        mainRounds.push(titleEvent && /^本戦(?:トーナメント)?[｜|]決勝$/.test(round.round_name || '')
          ? {...round,source_round_name:round.round_name,round_name:'本赛｜挑战者决定战'} : round);
      }
    }
    let arranged = combineSeriesLegStages(combineTrailingTitleSeries(combineFinalSeriesRounds(orderFullDouble(combineKnockoutAliases(combineSeriesLegs(combineGroupRounds(organizeParallelRounds(mainRounds, data))),data)))));
    arranged = combineLeeBungSeries(data, arranged);
    const editionNumber = Number(data.edition?.edition_number);
    if (data.tournament?.id === 'jp_kisei' && editionNumber >= 25 && editionNumber <= 39) {
      // Official A/B league tables identify these anchors. Only split a full,
      // unambiguous pair of six-player round robins; anomalies remain intact.
      const anchors = {25:'awaji_shuzo',26:'cho_sonjin',27:'ryu_shikun',28:'hane_naoki',29:'yamashita_keigo',
        30:'yuki_satoshi',31:'hane_naoki',32:'kobayashi_satoru',33:'iyama_yuta',
        34:'yoda_norimoto',35:'yamashita_keigo',36:'iyama_yuta',37:'takao_shinji',
        38:'yamashita_keigo',39:'yamashita_keigo'};
      const extraIds = {
        27:['hotongo_m_20907'],
        38:['hotongo_m_108677','hotongo_m_109662','hotongo_m_110059','hotongo_m_111316','hotongo_m_111849'],
        39:['hotongo_m_122848','hotongo_m_122915','hotongo_m_123262','hotongo_m_123489','hotongo_m_123590',
          'hotongo_m_124710','hotongo_m_125074','hotongo_m_125946','hotongo_m_125949']
      };
      const anchor = anchors[editionNumber];
      arranged = arranged.flatMap(round => {
        if (!anchor || !/^循环圈戦[｜|]?$/.test(round.round_name || '')) return [round];
        // Additional source games have a participant or identity mismatch;
        // keep them separately while the official tables supply group records.
        const extraSet = new Set(extraIds[editionNumber] || []);
        const extras = round.matches.filter(g => extraSet.has(g.id));
        const games = round.matches.filter(g => !extras.includes(g));
        if (games.length !== 30 || extras.length !== extraSet.size) return [round];
        const graph = new Map();
        for (const game of games) {
          const [a,b] = participants(game).map(p => p.id);
          if (!a || !b || a === b) return [round];
          if (!graph.has(a)) graph.set(a, new Set());
          if (!graph.has(b)) graph.set(b, new Set());
          graph.get(a).add(b); graph.get(b).add(a);
        }
        if (graph.size !== 12 || [...graph.values()].some(neighbors => neighbors.size !== 5) || !graph.has(anchor)) return [round];
        const groupA = new Set([anchor, ...graph.get(anchor)]);
        const a = [], b = [];
        for (const game of games) {
          const ids = participants(game).map(p => p.id), inA = ids.map(id => groupA.has(id));
          if (inA[0] !== inA[1]) return [round];
          (inA[0] ? a : b).push(game);
        }
        if (a.length !== 15 || b.length !== 15) return [round];
        return [
          {...round, id:round.id+'_A', round_name:'A循环圈', matches:a, source_rounds:[round]},
          {...round, id:round.id+'_B', round_name:'B循环圈', matches:b, source_rounds:[round]},
          ...(extras.length ? [{...round, id:round.id+'_other', round_name:'循环圈其他对局', matches:extras, source_rounds:[round]}] : [])
        ];
      });
    }
    // The B-group playoff precedes the challenger ladder, not the league tables.
    if (data.tournament?.id === 'jp_kisei' && editionNumber >= 44 && editionNumber <= 49) {
      const playoff = arranged.find(r => /^Bリーグ[｜|]勝者$/.test(r.round_name || '') && r.matches.length === 1);
      const first = arranged.find(r => /挑戦者決定トーナメント.*阶梯第2阶段/.test(r.round_name || ''));
      if (playoff && first) {
        arranged = arranged.filter(r => r !== playoff);
        arranged.splice(arranged.indexOf(first), 0, {...playoff, round_name:'B组优胜者决定战'});
      }
    }
    if (data.edition?.id === 'jp_kisei_041') {
      // The import combined two dates and the series winner into one row.
      // Show the sourced series result as a summary rather than as a single
      // game; the individual-game correction remains a database task.
      arranged = arranged.map(r => {
        if (r.id === 'pro_r_aa0b6e9b01f903a0' && r.matches.length === 2) {
          const expected = new Map([['pro_m_29c1619ffd691abb','zhang_xu'],
            ['jp_kisei_041_challenger_g2','kono_rin']]);
          if (new Set(r.matches.map(g => g.id)).size === 2 && r.matches.every(g => {
            const ids = participants(g).map(p => p.id);
            return !isNoResult(g) && ids.includes('kono_rin') && ids.includes('zhang_xu') &&
              expected.get(g.id) === g.winner?.id;
          })) return {...r, round_name:'挑战者决定战（河野先得一胜）',
            series_advantage_note:'河野临先得一胜', series_winner_id:'kono_rin', series_score:'2-1'};
        }
        const game = r.matches?.[0], ids = game ? participants(game).map(p => p.id) : [];
        if (r.id !== 'pro_r_aa0b6e9b01f903a0' || r.matches.length !== 1 ||
            game.id !== 'pro_m_29c1619ffd691abb' || game.date !== '2016-11-10' ||
            game.winner?.id !== 'kono_rin' || !ids.includes('kono_rin') || !ids.includes('zhang_xu')) return r;
        return {...r, round_name:'挑战者决定战（河野先得一胜）', date_range:'2016-11-10 ～ 2016-11-14',
          matches:[{...game, date:'2016-11-10 ～ 2016-11-14', series_score:'2-1',
            series_winner_id:'kono_rin', result_detail:'2-1 胜出',
            tooltip:'河野临先得一胜；两局各胜一局，逐局记录待更正'}]};
      });
    }
    if (data.edition?.id === 'jp_kisei_045') {
      arranged = arranged.map(r => {
        if (r.id !== 'jp_kisei_045_challenger' || r.matches.length !== 2) return r;
        const expected = new Map([['jp_kisei_045_challenger_g1','takao_shinji'],
          ['jp_kisei_045_challenger_g2','kono_rin']]);
        if (new Set(r.matches.map(g => g.id)).size !== 2 || !r.matches.every(g => {
          const ids = participants(g).map(p => p.id);
          return !isNoResult(g) && ids.includes('kono_rin') && ids.includes('takao_shinji') &&
            expected.get(g.id) === g.winner?.id;
        })) return r;
        return {...r, round_name:'挑战者决定战（河野先得一胜）',
          series_advantage_note:'河野临先得一胜', series_winner_id:'kono_rin', series_score:'2-1'};
      });
    }
    if (data.edition?.id === 'jp_kisei_047') {
      arranged = arranged.map(r => {
        if (r.id !== 'pro_r_70dd09e3616b49ad') return r;
        const expected = new Map([['pro_m_bbd6c0b766d7c17e','yamashita_keigo'],
          ['pro_m_907fa6766630852d','shibano_toramaru']]);
        const games = r.matches || [];
        if (games.length !== 2 || new Set(games.map(g => g.id)).size !== 2 || !games.every(g => {
          const ids = participants(g).map(p => p.id);
          return !isNoResult(g) && ids.includes('shibano_toramaru') && ids.includes('yamashita_keigo') &&
            expected.get(g.id) === g.winner?.id;
        })) return r;
        return {...r, round_name:'挑战者决定战（芝野先得一胜）', series_advantage_note:'芝野虎丸先得一胜',
          series_winner_id:'shibano_toramaru', series_score:'2-1'};
      });
    }
    if (data.edition?.id === 'jp_kisei_036') {
      // The official challenger decider was filed inside a preliminary round.
      const source = prelimRounds.find(r => r.matches.some(g => g.id === 'hotongo_m_72544'));
      const game = source?.matches.find(g => g.id === 'hotongo_m_72544');
      const ids = game ? participants(game).map(p => p.id) : [];
      const finalIndex = arranged.findIndex(isFinalRound);
      if (game && ids.includes('iyama_yuta') && ids.includes('takao_shinji') &&
          game.winner?.id === 'takao_shinji' && game.date === '2011-11-11' && finalIndex >= 0 &&
          arranged[finalIndex].matches.some(g => participants(g).some(p => p.id === 'takao_shinji'))) {
        const index = prelimRounds.indexOf(source);
        prelimRounds[index] = {...source, matches:source.matches.filter(g => g !== game)};
        arranged.splice(finalIndex, 0, {...source, id:source.id+'_decider', round_name:'挑战者决定战',
          date_range:game.date, matches:[game], source_rounds:[source]});
      }
    }
    // The B-league playoff was imported among the league rounds. On the draw it
    // feeds the first challenger-ladder game, after the league tables.
    if (data.edition?.id === 'jp_kisei_050') {
      const playoff = arranged.find(r => r.id === 'pro_r_5596f646e572156b');
      const first = arranged.find(r => r.id === 'pro_r_004dc318276f5cbf');
      if (playoff && first) {
        arranged = arranged.filter(r => r !== playoff);
        arranged.splice(arranged.indexOf(first), 0, {...playoff, round_name: 'B组优胜者决定战'});
      }
      const labels = {'pro_r_004dc318276f5cbf':'挑战者决定赛第1轮',
        'pro_r_e1119f71f69d4458':'挑战者决定赛第2轮',
        'pro_r_66fcc657e333c0a8':'挑战者决定赛第3轮'};
      arranged = arranged.map(r => {
        if (labels[r.id]) return {...r, round_name: labels[r.id]};
        if (r.id !== 'pro_r_c74b5d7cdd7a2cc8') return r;
        // Official rules give S-league first place one win in the best-of-three.
        // The two recorded games were split; Shibano therefore advanced 2–1.
        const games = r.matches || [];
        const expected = new Map([['pro_m_926705dddeebeea8','xu_jiayuan'],
          ['pro_m_4271d7919dd4ac68','shibano_toramaru']]);
        if (games.length !== 2 || !games.every(g => {
          const ids = participants(g).map(p => p.id);
          return !isNoResult(g) && ids.includes('shibano_toramaru') && ids.includes('xu_jiayuan') &&
            expected.get(g.id) === g.winner?.id;
        }) || new Set(games.map(g => g.id)).size !== 2) return r;
        return {...r, round_name:'挑战者决定战（芝野先得一胜）', series_advantage_note:'芝野虎丸先得一胜',
          series_winner_id:'shibano_toramaru', series_score:'2-1'};
      });
    }
    return {mainRounds: arranged.map(combineReplayedMatches), thirdPlaceRound: thirdPlaceRounds.length ? {
      ...thirdPlaceRounds[0], matches: thirdPlaceRounds.flatMap(r => r.matches)
    } : null, prelimRounds, sideEventRounds, unclassifiedRounds};
  }
  function bracketSeriesRounds(rounds) {
    const lastPopulated = rounds.findLast(round => round.matches.length);
    const final = lastPopulated && isFinalRound(lastPopulated) ? lastPopulated : rounds.at(-1);
    return {penultimate: rounds[rounds.indexOf(final) - 1], final};
  }
  function renderedMatches(data) {
    if (isTeamCompetition(data)) return (data.rounds || []).flatMap(r=>r.matches);
    const {mainRounds} = roundsForView(data);
    const knockout = mainRounds.filter(r => !isLeagueRound(r));
    const {penultimate, final} = bracketSeriesRounds(knockout);
    return mainRounds.flatMap(r => r === penultimate
      ? aggregateSeries(r, (final && finalSeries(final, data)?.id) || final?.matches[0]?.id) : r.matches);
  }
  function edgesForView(data, view = roundsForView(data)) {
    if (isTeamCompetition(data) && !view.individualPrelim) return [];
    // League qualification is decided by group standings, not the winner of
    // the last recorded individual game (Korea Ki-in's inaugural Future Stars).
    if (data.edition?.id === 'kr_future_01') return [];
    // Each Ryusei block qualifies by longest streak and final survivor.
    const mainRounds = view.mainRounds.filter(r => !isRyuseiLadderRound(data, r));
    const knockout = mainRounds.filter(r => !isLeagueRound(r));
    const {penultimate, final} = bracketSeriesRounds(knockout);
    const rounds = mainRounds.map(r => r === penultimate
      ? aggregateSeries(r, (final && finalSeries(final, data)?.id) || final?.matches[0]?.id) : r.matches);
    const nodes = rounds.flat(), byId = new Map();
    nodes.forEach(m => {byId.set(m.id, m); (m.subgames || []).forEach(g => byId.set(g.id, m));});
    const edges = [], seen = new Set();
    const fullDouble=isFullDouble(mainRounds);
    const targetsFor=(j,p)=>{
      if(isLeagueRound(mainRounds[j]) || isVagueRound(mainRounds[j])) return [];
      const targets=(rounds[j] || []).filter(n=>hasPlayer(n,p));
      // Keep inferred and explicit feeders on the same confirmed final-series node.
      const summary = targets.length > 1 && isFinalRound(mainRounds[j]) && finalSeries(mainRounds[j], data);
      return summary ? [summary] : targets;
    };
    const add = (source, target, p, kind) => {
      if (!target || source === target || !hasPlayer(target, p)) return;
      const targetRound = mainRounds.find(r => isFinalRound(r) && (r.matches || []).some(g => g.id === target.id));
      if (targetRound) target = finalSeries(targetRound, data) || target;
      const key = `${source.id}|${target.id}|${p.name_zh || p.id}`;
      if (seen.has(key)) return;
      seen.add(key); edges.push({sourceId: source.id, targetId: target.id, player: p.name_zh, kind});
    };
    rounds.forEach((matches, i) => matches.forEach(m => {
      // Games within a final series are not separate advancement stages.
      if (i === rounds.length - 1) return;
      if (isLeagueRound(mainRounds[i]) || isVagueRound(mainRounds[i])) return;
      if(fullDouble && !m.draw_stage) {
        const advance=(p,kind)=>{
          if(!p?.id) return;
          for(let j=i+1;j<rounds.length;j++) {
            if(kind==='loser' && !isLoserRound(mainRounds[j])) continue;
            const targets=targetsFor(j,p);
            if(targets.length) {if(targets.length===1)add(m,targets[0],p,kind);return;}
          }
        };
        if(!isFinalRound(mainRounds[i])) {
          const explicit=byId.get(m.next_match_id);
          if(explicit && hasPlayer(explicit,m.winner)) add(m,explicit,m.winner,'winner');
          else advance(m.winner,'winner');
          if(!isLoserRound(mainRounds[i]) && m.winner?.id)
            participants(m).filter(p=>p.id&&!samePlayer(p,m.winner)).forEach(p=>advance(p,'loser'));
        }
        return;
      }
      if (m.draw_stage) {
        const d=m.draw_stage;
        const advance=(p,kind)=>{
          if (!p?.id) return;
          for(let j=i+1;j<rounds.length;j++) {
            const targets=targetsFor(j,p).filter(n=>{
              if(!hasPlayer(n,p)) return false;
              const nd=n.draw_stage;
              // Inside a group the branch is explicit; after qualification the
              // new draw may assign different group numbers.
              if(nd?.size===d.size) {
                if(nd.group!==d.group) return false;
                if(d.step===1) return nd.step===2 && nd.branch===(kind==='winner'?'winner':'loser');
                if(d.step===2) return nd.step===3 && (d.branch==='loser' ? kind==='winner' : kind==='loser');
                return false;
              }
              return kind==='winner' && (d.step===3 || (d.step===2 && d.branch==='winner'));
            });
            if(targets.length) {if(targets.length===1)add(m,targets[0],p,kind);return;}
          }
        };
        advance(m.winner,'winner');
        if(d.step===1 || (d.step===2 && d.branch==='winner'))
          participants(m).filter(p=>p.id&&!samePlayer(p,m.winner)).forEach(p=>advance(p,'loser'));
        return;
      }
      if (isFinalRound(mainRounds[i])) return;
      if (m.winner?.id) {
        const explicit = byId.get(m.next_match_id);
        if (explicit && hasPlayer(explicit, m.winner)) add(m, explicit, m.winner, 'winner');
        else {
          // Partial/parallel source rounds and byes can intervene. A unique
          // later appearance locates the branch; a known earlier game cannot
          // become its successor. Never jump across a league phase.
          const last = mainRounds.some(isLeagueRound) ? i + 2 : rounds.length;
          for (let j=i+1; j<last; j++) {
            const targets = targetsFor(j,m.winner).filter(n => !dateKey(m.date) || !dateKey(n.date) || dateKey(n.date) >= dateKey(m.date));
            if (!targets.length) continue;
            if (targets.length === 1) add(m, targets[0], m.winner, 'winner');
            break;
          }
        }
      }
      // Some group double-elimination sources record only round numbers, not
      // group codes. A loser's next recorded game within that same phase is
      // still identifiable when the participant has exactly one next game.
      if (/双败|雙敗/.test(mainRounds[i].round_name || '') && m.winner?.id) {
        for (const p of participants(m).filter(p => p.id && !samePlayer(p, m.winner))) {
          for (let j = i + 1; j < rounds.length && /双败|雙敗/.test(mainRounds[j].round_name || ''); j++) {
            const targets = targetsFor(j, p).filter(n => !dateKey(m.date) || !dateKey(n.date) || dateKey(n.date) >= dateKey(m.date));
            if (!targets.length) continue;
            if (targets.length === 1) add(m, targets[0], p, 'loser');
            break;
          }
        }
      }
      // A winner-bracket loss is the first loss in a double-elimination event.
      // The recorded later opponent pair identifies its loser-bracket entry.
      if (/胜者组/.test(mainRounds[i].round_name || '') && m.winner?.id) {
        for (const p of participants(m).filter(p => p.id && !samePlayer(p, m.winner))) {
          const later = rounds.slice(i + 1).flat().find(n => hasPlayer(n, p));
          add(m, later, p, 'loser');
        }
      }
      const group = /^(GRP-[A-H])-([1-5])$/.exec(m.bracket_code || '');
      if (group && m.winner?.id) {
        for (const p of participants(m).filter(p => p.id && !samePlayer(p, m.winner))) {
          const target = nodes.find(n => n.bracket_code?.startsWith(group[1] + '-') &&
            Number(n.bracket_code.slice(-1)) > Number(group[2]) && hasPlayer(n, p));
          add(m, target, p, 'loser');
        }
      }
      if (data.tournament?.id === 'tianfu' && /小组决赛/.test(mainRounds[i].round_name)) {
        for (const p of participants(m).filter(p => p.id && !samePlayer(p, m.winner))) {
          const targets = (rounds[i + 1] || []).filter(n => hasPlayer(n, p));
          if (targets.length === 1) add(m, targets[0], p, 'loser');
        }
      }
    }));
    return edges;
  }
  // Only the single-elimination draw has a unique terminal advancement tree.
  // Keep incomplete draws anchored at their last identified stage; never infer
  // missing games or a route from row order. This is a display copy only.
  function roundsForView(data) {
    // Preserve verified advancement-only nodes in the draw, not ordinary match lists.
    const view = sourceRoundsForView(data, {includeAdvancement: true});
    const rounds = view.mainRounds.filter(r => !isRyuseiLadderRound(data, r));
    const excluded = isIndividualChallengeLadder(data) || isTeamCompetition(data) || isMixedEliminationDraw(data) || rounds.some(r => isLeagueRound(r)
      || /双败|雙敗|败者|敗者|败部|小组|小組/.test(r.round_name || '')
      || r.matches.some(m => m.draw_stage || /^GRP-/.test(m.bracket_code || '')))
      || (rounds.some(r => /一次战/.test(r.round_name || '')) && rounds.some(r => /二次战/.test(r.round_name || '')))
      || /三人争夺|三人爭奪|首轮败者|首輪敗者/.test((data.edition?.finals_type || '') + (data.edition?.notes || ''))
      || ['tianfu', 'cjk_ryusei', 'international_ryusei', 'world_meijin'].includes(data.tournament?.id);
    if (isYouthAgeGroupEdition(data) || isAsianGamesMultiEvent(data) || isBeijingMindSportsGames(data) || isChineseMultiSportEdition(data) || isRegionalCompetitionCollection(data) || excluded || rounds.length < 2) return {...view, orphanRounds: []};
    const {penultimate, final} = bracketSeriesRounds(rounds);
    const nodes = rounds.flatMap(r => r === penultimate
      ? aggregateSeries(r, (final && finalSeries(final, data)?.id) || final?.matches[0]?.id) : r.matches);
    if (!nodes.some(m => participants(m).some(p => p.id))) return {...view, orphanRounds: []};
    const byId = new Map();
    nodes.forEach(m => {byId.set(m.id, m); (m.subgames || []).forEach(g => byId.set(g.id, m));});
    const adjacent = new Map(nodes.map(m => [m.id, new Set()]));
    const connect = (a, b) => {
      if (!a || !b || a.id === b.id) return;
      adjacent.get(a.id).add(b.id); adjacent.get(b.id).add(a.id);
    };
    edgesForView(data, view).forEach(e => connect(byId.get(e.sourceId), byId.get(e.targetId)));
    // A documented route also locates scheduled games with unknown entrants.
    nodes.forEach(m => connect(m, byId.get(m.next_match_id)));
    // All legs of an explicitly labelled match series occupy the same place,
    // including a leg lost by the player who ultimately advances.
    const series = new Map();
    rounds.forEach(r => {
      if (!/第\d+局/.test(r.round_name || '')) return;
      const stage = r.round_name.replace(/第\d+局/g, '');
      r.matches.forEach(m => {
        const ids = participants(m).map(p => p.id).sort(); if (!ids.every(Boolean)) return;
        const key = stage + '|' + ids.join('|'), node = byId.get(m.id);
        connect(node, series.get(key)); series.set(key, node);
      });
    });
    // A future final may only carry its schedule. Empty stages cannot anchor
    // the graph: use the latest populated stage until final games are known.
    const populatedRounds = rounds.filter(r => r.matches.length);
    let terminals = populatedRounds.filter(isFinalRound);
    if (!terminals.length) terminals = populatedRounds.filter(r => !isVagueRound(r)).slice(-1);
    // A drawn game cannot advance a player, but its branch is still part of the
    // played draw. Anchor no-result games as terminals so their recorded
    // preliminary/main path is not mistaken for an orphaned round.
    terminals = [...terminals, ...populatedRounds.filter(r => r.matches.some(isNoResult))];
    if (!terminals.length) return {...view, orphanRounds: []};
    terminals = [...terminals, ...rounds.filter(r => /排名|順位|五六名|七八名|\d+[—\-~～至、]\d+名|第[五六七八九十\d]+名/.test(r.round_name || ''))];
    const kept = new Set(), queue = terminals.flatMap(r => r.matches.map(m => byId.get(m.id)?.id)).filter(Boolean);
    // A double forfeiture closes that draw branch; it is not an orphan
    // and must not create an advancing player or be displayed as a draw.
    for (const m of nodes) if (m.result_method === 'double_loss' && !m.winner?.id
      && !m.winner_id && !m.next_match_id) queue.push(m.id);
    while (queue.length) {
      const id = queue.pop(); if (kept.has(id)) continue;
      kept.add(id); adjacent.get(id)?.forEach(other => queue.push(other));
    }
    const orphanRounds = [], mainRounds = [];
    view.mainRounds.forEach(r => {
      if (isRyuseiLadderRound(data, r)) {mainRounds.push(r); return;}
      const hidden = r.matches.filter(m => !kept.has(byId.get(m.id)?.id));
      const visible = r.matches.filter(m => kept.has(byId.get(m.id)?.id));
      if (hidden.length) orphanRounds.push({...r, matches:hidden, orphaned:true,
        placement_note:'未连接到本届单淘汰晋级图，待核实轮次或补齐缺局'});
      if (visible.length) mainRounds.push({...r, matches:visible});
    });
    return {...view, mainRounds, orphanRounds,
      unclassifiedRounds:[...view.unclassifiedRounds, ...orphanRounds]};
  }
  function unconfirmedLinks(data) {
    const {mainRounds} = roundsForView(data);
    const finalIds = new Set((mainRounds.at(-1)?.matches || []).map(m => m.id));
    const edges = edgesForView(data);
    // `*_series_N` 是番棋聚合出来的展示节点，不是真实对局，本身不参与连线确认。
    return renderedMatches(data).filter(m => m.winner?.id && !finalIds.has(m.id) && m.next_match_id &&
      !/_series_\d+$/.test(m.id || '') &&
      !edges.some(e => e.sourceId === m.id && e.kind === 'winner'));
  }

  // A published empty feeder is not a played match. These two 2014 senior
  // draws show a first-round double loss sending the adjacent winner past R32.
  // Convert the saved direct edge into a visual-only connector waypoint.
  function seniorByeWaypoint(data, rounds) {
    const ledger = {
      kr_classic_kiwang_2014: ['pro_m_348cf0fd5e33d026','pro_m_bf27a7eefc694efc','white',667],
      kr_classic_wangwi_2014: ['pro_m_865dffa2fa9d9097','pro_m_024764a7b6e8fda8','black',646],
    };
    const edition = data?.edition;
    const proof = Object.hasOwn(ledger, edition?.id) ? ledger[edition.id] : null;
    if (!proof || Number(edition.bracket_size) !== 57 || Number(edition.bye_count) !== 7
        || !String(edition.notes || '').includes('gt_no=' + proof[3] + '&level=2')
        || rounds.length !== 6 || rounds.some((r,i) => r.matches?.length !== [24,15,8,4,2,1][i])) return null;
    const [sourceId, targetId, slot] = proof;
    const src = rounds[0].matches.find(m => m.id === sourceId);
    const dst = rounds[2].matches.find(m => m.id === targetId);
    const winner = src?.winner;
    const id = 'auto-advance-' + sourceId;
    if (!winner?.id || !dst || src.next_match_id !== targetId || src.next_slot !== slot
        || (dst[slot+'_player_id'] || dst[slot+'_player']?.id) !== winner.id
        || !/^\d{4}-\d{2}-\d{2}$/.test(src.date || '') || !/^\d{4}-\d{2}-\d{2}$/.test(dst.date || '')
        || src.date >= dst.date || !participants(src).some(p => p.id === winner.id)
        || rounds[1].matches.some(m => participants(m).some(p => p.id === winner.id))
        || rounds.some(r => r.matches.some(m => m.id === id))) return null;
    return {id, sourceId, targetId, winner, participant_1: winner, participant_1_id: winner.id, visualAutoAdvance: true};
  }

  function bracketEdgesForView(data, viewMode) {
    if (isIndividualChallengeLadder(data) || isYouthAgeGroupEdition(data) || isAsianGamesMultiEvent(data) || isBeijingMindSportsGames(data) || isChineseMultiSportEdition(data) || isRegionalCompetitionCollection(data) || isTeamCompetition(data)) return [];
    const edges=edgesForView(data);
    const rounds=roundsForView(data).mainRounds.filter(r => !isRyuseiLadderRound(data, r));
    rounds.slice(0,-1).forEach((round,i)=>round.matches.forEach(source=>{
      if(source.winner?.id) return;
      const target=rounds[i+1].matches.find(m=>m.id===source.next_match_id);
      const slot=source.next_slot;
      if(target && ['participant_1','participant_2'].includes(slot) && !target[slot+'_id'])
        edges.push({sourceId:source.id,targetId:target.id,kind:'scheduled',player:''});
    }));
    if (viewMode === 'wiki' && rounds.length >= 2) {
      const r0 = rounds[0].matches || [];
      const r1 = rounds[1].matches || [];
      const r2 = rounds[2]?.matches || [];
      const size = data.edition?.bracket_size;
      const isGroupStage = (rounds[0].matches || []).some(m => /^GRP-/.test(m.bracket_code || ''));
      const isByeBracket = !isGroupStage && (size === 24 || size === 48 ||
        (size !== 32 && r0.length === 8 && r1.length === 8 && (r2.length === 4 || rounds.length === 2)) ||
        (size !== 32 && r0.length === 16 && r1.length === 16 && (r2.length === 8 || rounds.length === 2)));
      if (isByeBracket) {
        const usedFeederIds = new Set();
        r1.forEach(target => {
          const parts = participants(target);
          parts.forEach((p, slotIndex) => {
            if (!p || (!p.id && !p.name_zh)) return;
            const feeder = r0.find(m => !usedFeederIds.has(m.id) && samePlayer(m.winner, p));
            if (feeder) {
              usedFeederIds.add(feeder.id);
            } else {
              const byeId = 'bye-' + target.id + '-' + slotIndex;
              if (!edges.some(e => e.sourceId === byeId && e.targetId === target.id)) {
                edges.push({ sourceId: byeId, targetId: target.id, player: p.name_zh, kind: 'bye' });
              }
            }
          });
        });
      }
    }
    const waypoint = seniorByeWaypoint(data, rounds);
    if (waypoint) {
      const edge = edges.find(e => e.sourceId === waypoint.sourceId && e.targetId === waypoint.targetId && e.kind === 'winner');
      if (edge) {
        return [...edges.filter(e => e !== edge), {...edge, targetId: waypoint.id}, {...edge, sourceId: waypoint.id}];
      }
    }
    return edges;
  }
  function stageNodesForRounds(mainRounds, data, opts = {}) {
    if (opts?.prelimTree) return (mainRounds || []).map(round => round.matches || []);
    const rounds = mainRounds || [];
    const finalRound = rounds.find(round => isFinalRound(round));
    const finalId = (finalRound && finalSeries(finalRound, data)?.id) || finalRound?.matches?.[0]?.id;
    return rounds.map((round, index) => {
      if (isFinalRound(round)) {
        const summary = finalSeries(round, data);
        if (summary) return [summary];
      }
      const games = round.matches || [];
      if (rounds.length === 2 && index === 0 && games.length === 1
          && /^(?:本赛[｜|])?(?:挑战者决定战|挑戦者決定戦)$/.test(round.round_name || '')) {
        return [{...games[0], visualTitleQualifier: true}];
      }
      if ((index === rounds.length - 2 || isSemifinalRoundName(round)) && index < rounds.length - 1) {
        return aggregateSeries(round, finalId);
      }
      const waypoint = index === 1 ? seniorByeWaypoint(data, rounds) : null;
      return waypoint ? [...round.matches, waypoint] : games;
    });
  }
  function isConfirmedLadder(stages, edges) {
    if (!Array.isArray(stages) || stages.length < 2) return false;
    const seen = new Set();
    for (const stage of stages) {
      if (!Array.isArray(stage) || stage.length !== 1) return false;
      const id = stage[0]?.id;
      if (!id || seen.has(id)) return false;
      seen.add(id);
    }
    for (let i = 0; i < stages.length - 1; i++) {
      const srcId = stages[i][0].id;
      const tgtId = stages[i + 1][0].id;
      const linked = (edges || []).some(edge =>
        edge.sourceId === srcId && edge.targetId === tgtId && (!edge.kind || ['winner', 'scheduled'].includes(edge.kind))
      );
      if (!linked) return false;
    }
    return true;
  }
  function hasEmptyMiddleRound(rounds) {
    let seenEmpty = false;
    for (const r of rounds || []) {
      const count = (r?.matches || []).length;
      if (count === 0) seenEmpty = true;
      else if (seenEmpty) return true;
    }
    return false;
  }
  function hasBadMainRound(rounds) {
    return (rounds || []).some(r => isVagueRound(r) || PLACEHOLDER_ROUND_RE.test(r?.round_name || ''));
  }
  function resolveBracketLayoutPlan(rounds, data, edges, layout, opts = {}) {
    if (!rounds?.length) return {ok: false, reason: 'empty_main', plan: null};
    if (hasBadMainRound(rounds)) return {ok: false, reason: 'vague_or_placeholder_round', plan: null};
    if (hasEmptyMiddleRound(rounds)) return {ok: false, reason: 'empty_middle_round', plan: null};
    const populated = rounds.filter(r => (r.matches || []).length > 0);
    if (!populated.length) return {ok: false, reason: 'empty_main', plan: null};
    if (populated.length === 1) {
      if (isFinalRound(populated[0])) return {ok: true, reason: 'single_final', plan: null};
      if (opts.allowSmallSingle && (populated[0].matches || []).length <= 4) {
        return {ok: true, reason: 'single_small_stage', plan: null};
      }
      return {ok: false, reason: 'single_non_final_round', plan: null};
    }
    const stageNodes = stageNodesForRounds(populated, data);
    if (!stageNodes.length || stageNodes.some(s => !s.length)) {
      return {ok: false, reason: 'empty_stage_nodes', plan: null};
    }
    const bracketSize = Number(data?.edition?.bracket_size);
    const impliedPlayers = (stageNodes[0]?.length || 0) + 2 * (stageNodes[1]?.length || 0);
    const allowByeTargets = Number.isInteger(bracketSize) && bracketSize > 0
      ? bracketSize === impliedPlayers
      : Number(data?.edition?.bye_count) > 0;
    const plan = layout?.orderKnockoutStages?.(stageNodes, edges, {allowByeTargets, entrantCount: bracketSize, indexedDraw: Boolean(opts.indexedDraw)}) || null;
    if (plan) return {ok: true, reason: 'ok', plan};
    if (opts.allowLadder && isConfirmedLadder(stageNodes, edges)) {
      return {ok: true, reason: 'confirmed_ladder', plan: null};
    }
    return {ok: false, reason: 'layout_incomplete', plan: null};
  }
  function evaluateMainBracket(data, opts = {}) {
    const listResult = reason => ({
      mode: 'list', canRenderBracket: false, substageList: false, useSourceRounds: true, reason, plan: null,
    });
    if (!data) return listResult('no_data');
    if (isYouthAgeGroupEdition(data)) return listResult('youth_age_group_edition');
    if (isAsianGamesMultiEvent(data)) return listResult('asian_games_multi_event');
    if (isBeijingMindSportsGames(data)) return listResult('beijing_mind_sports_games');
    if (isChineseMultiSportEdition(data)) return listResult('chinese_multi_sport_edition');
    if (isRegionalCompetitionCollection(data)) return listResult('regional_collection');
    if (isIndividualChallengeLadder(data)) return listResult('individual_challenge_ladder');
    if (isHistoricalStreakQualifier(data)) return listResult('historical_streak_qualifier');
    if (isParallelClassKnockout(data)) return listResult('parallel_class_knockout');
    if (hasStaggeredEarlyKnockout(data)) return listResult('staggered_early_knockout');
    if (hasHistoricalDoubleLossRoute(data)) return listResult('historical_double_loss_route');
    if (isHistoricalSeriesSequence(data)) return listResult('historical_series_sequence');
    if (isTeamCompetition(data, opts.meta)) {
      return {mode: 'team', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'team', plan: null};
    }
    if (foxArchiveDrawView(data)) {
      return {mode: 'archive_graph', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'fox_archive_verified_advancement', plan: null};
    }
    const sourceView = sourceRoundsForView(data, {checkGaps: true, includeAdvancement: true});
    const view = roundsForView(data);
    const sourceMain = sourceView.mainRounds || [];
    if (!sourceMain.length || sourceMain.every(r => !(r.matches || []).length)) {
      return listResult('empty_main');
    }
    const layout = opts.layout || root.GoViewerLayout || (typeof require === 'function' ? require('./viewer-layout.js') : null);
    const league = opts.league || root.GoViewerLeague || (typeof require === 'function' ? require('./viewer-league.js') : null);
    const edges = bracketEdgesForView(data, 'wiki');

    const leagues = league?.partition ? league.partition(data, view.mainRounds) : null;
    if (leagues?.groups?.length) {
      const rest = leagues.rest || [];
      if (!rest.length || rest.every(r => !(r.matches || []).length)) {
        return {mode: 'league', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'league_only', plan: null};
      }
      const check = resolveBracketLayoutPlan(rest, data, edges, layout, {allowSmallSingle: true, allowLadder: true});
      if (check.ok) {
        return {mode: 'league', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'league_' + check.reason, plan: check.plan};
      }
      return {mode: 'league_plus_list', canRenderBracket: true, substageList: true, useSourceRounds: false, reason: 'league_rest_' + check.reason, plan: null};
    }

    const gd = extractGroupDoubleElimination(view.mainRounds, data);
    if (gd) {
      const ko = gd.knockoutRounds || [];
      const koEdges = edges.filter(e => !gd.matchIds.has(e.sourceId) && !gd.matchIds.has(e.targetId));
      if (!ko.length || ko.every(r => !(r.matches || []).length)) {
        return {mode: 'group_double', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'group_double_only', plan: null};
      }
      const check = resolveBracketLayoutPlan(ko, data, koEdges, layout, {allowSmallSingle: true, allowLadder: false});
      if (check.ok) {
        return {mode: 'group_double', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'group_double_' + check.reason, plan: check.plan};
      }
      return {mode: 'group_double_plus_list', canRenderBracket: true, substageList: true, useSourceRounds: false, reason: 'group_double_ko_' + check.reason, plan: null};
    }

    if (doubleEliminationLanes(view.mainRounds, edges)) {
      if ((view.orphanRounds || []).length) return listResult('orphan_matches');
      if (hasBadMainRound(sourceMain)) return listResult('vague_or_placeholder_round');
      return {mode: 'double_elim', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'double_elim', plan: null};
    }

    if ((view.orphanRounds || []).length) return listResult('orphan_matches');
    if (unconfirmedLinks(data).length) return listResult('unconfirmed_links');
    if (hasBadMainRound(sourceMain)) return listResult('vague_or_placeholder_round');
    const redraw = scheduledRedrawRounds(data, sourceView);
    if (redraw) {
      return {mode: 'draw', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'draw', plan: null, redraw};
    }
    if (data.edition?.draw_policy !== 'fixed' && sourceMain.some(r => (r.matches || []).some(m => legacyDrawTime(m)))) {
      return {mode: 'draw', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'published_draw_slots', plan: null};
    }
    if (hasEmptyMiddleRound(sourceMain)) return listResult('empty_middle_round');

    const check = resolveBracketLayoutPlan(sourceMain, data, edges, layout, {allowSmallSingle: false, allowLadder: false});
    if (!check.ok) return listResult(check.reason);
    return {mode: 'bracket', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: check.reason, plan: check.plan};
  }
  // Published series summaries are matchup nodes, not extra individual games.
  // Render the actual staged draw without inventing bracket links for redraws.
  function foxArchiveDrawView(data) {
    if (data?.tournament?.id !== 'fox_popularity_open') return null;
    const summaryCode = /^FOX-(\d+)-(\d+)-SUM$/i;
    const key = match => participants(match).map(p => p?.id || '').sort().join('|');
    const roundView = sourceRoundsForView(data);
    const isSummary = m => summaryCode.test(m.bracket_code || '');
    const sourceStage = round => Number(summaryCode.exec(
      (round.matches || []).find(isSummary)?.bracket_code || '')?.[1]
      || /_foxdraw_r(\d+)$/i.exec(round.id || '')?.[1] || 0);
    const sourceRounds = (data.rounds || []).filter(r => sourceStage(r) > 0)
      .sort((a, b) => sourceStage(a) - sourceStage(b) || Number(a.round_order) - Number(b.round_order));
    const summaries = sourceRounds.flatMap(r => (r.matches || []).filter(isSummary));
    const pairCount = new Map();
    for (const m of summaries) pairCount.set(key(m), (pairCount.get(key(m)) || 0) + 1);
    const rawGames = (data.rounds || []).flatMap(r => (r.matches || []).filter(g => !isSummary(g)));
    const archiveRounds = sourceRounds.flatMap(round => {
      const source = round.matches || [];
      const localIds = new Set(source.map(m => m.id));
      const matches = source.filter(isSummary).map(m => {
        const prefix = m.bracket_code.replace(/SUM$/i, 'G').toUpperCase();
        const winner = participants(m).find(p => p?.id === (m.series_winner_id || m.winner_id));
        const pair = key(m);
        const subgames = rawGames.filter(g => {
          const code = (g.bracket_code || '').toUpperCase();
          if (/^FOX-\d+-\d+-G\d+$/.test(code)) return code.startsWith(prefix);
          const [a, b] = participants(g);
          return a?.id && b?.id && a.id !== b.id && pair === key(g) &&
            (localIds.has(g.id) || pairCount.get(pair) === 1);
        });
        return {...m, ...(winner ? {winner, winner_id: winner.id} : {}), subgames: orderSeriesGames(subgames)};
      });
      // Original rounds remain in the edition payload; only published matchup nodes belong in this draw.
      // Retain an officially announced empty stage, without inventing a
      // pairing, empty match box or advancement edge for an unchosen opponent.
      return matches.length || /_foxdraw_r\d+$/i.test(round.id || '') ? [{...round, matches}] : [];
    });
    const mainRounds = [];
    for (const round of archiveRounds) {
      const previous = mainRounds.at(-1);
      const duplicateSemifinal = previous && roundDisplayName(previous) === '半决赛'
        && roundDisplayName(round) === '半决赛';
      if (duplicateSemifinal) {
        const matches = [...previous.matches, ...round.matches];
        const players = matches.flatMap(match => participants(match).map(p => p.id).filter(Boolean));
        const finalId = matches[0].next_match_id;
        const final = finalId && archiveRounds.find(r => isFinalRound(r)
          && r.matches.some(match => match.id === finalId));
        // Some historical draws stored each semifinal in an adjacent source
        // stage. Combine only independent pairings into the same verified final.
        if (matches.length === 2 && players.length === 4 && new Set(players).size === 4
            && final && matches.every(match => match.next_match_id === finalId)) {
          const source_rounds = [...(previous.source_rounds || [previous]), round];
          const dates = [
            ...source_rounds.flatMap(r => String(r.date_range || '').match(/\b\d{4}-\d{1,2}-\d{1,2}\b/g) || []),
            ...matches.flatMap(match => [match.date, ...match.subgames.map(game => game.date)]),
          ].map(dateKey).filter(Boolean).sort();
          mainRounds[mainRounds.length - 1] = {...previous, matches, source_rounds,
            date_range: dates.length ? (dates[0] === dates.at(-1) ? dates[0] : dates[0] + ' ～ ' + dates.at(-1))
              : previous.date_range || round.date_range};
          continue;
        }
      }
      mainRounds.push(round);
    }
    const nested = new Set(mainRounds.flatMap(r => r.matches.flatMap(m => m.subgames.map(g => g.id))));
    return mainRounds.some(r => r.matches.some(m => summaryCode.test(m.bracket_code || '')))
      ? {...roundView, mainRounds, thirdPlaceRound: null,
        unclassifiedRounds: roundView.unclassifiedRounds.map(round => ({
          ...round, matches: round.matches.filter(m => !nested.has(m.id)),
        })).filter(round => round.matches.length)} : null;
  }
  function isFoxArchiveSummary(data, match) {
    return data?.tournament?.id === 'fox_popularity_open' &&
      /^FOX-\d+-\d+-SUM$/i.test(match?.bracket_code || '');
  }
  function foxArchiveGameLabel(game) {
    const number = (game?.notes || '').match(/第([\d一二三四五六七八九十]+)局/)?.[1];
    return number ? '第' + number + '局' : '局次未注明';
  }
  function foxArchiveEdges(view, {requireWinnerSlot = false} = {}) {
    if (!view) return [];
    const rows = new Map();
    view.mainRounds.forEach((round, stage) => {
      for (const match of round.matches) rows.set(match.id, {match, stage, round});
    });
    const edges = [];
    for (const {match, stage, round} of rows.values()) {
      const winnerId = match.winner?.id || match.winner_id || match.series_winner_id;
      if (match.next_match_id) {
        const next = rows.get(match.next_match_id);
        if (!next || next.stage <= stage) continue;
        if (!winnerId || !participants(next.match).some(player => player?.id === winnerId)) continue;
        if (requireWinnerSlot) {
          const slot = match.next_slot;
          if (next.stage !== stage + 1) continue;
          // Announced participant slots are actual seats. Legacy black/white
          // values can instead be seed positions recorded before colors were set.
          if (slot === 'participant_1' || slot === 'participant_2') {
            if ((next.match[slot + '_id'] || next.match[slot]?.id) !== winnerId) continue;
          } else if (slot && slot !== 'black' && slot !== 'white') continue;
          if (participants(next.match).filter(player => player?.id === winnerId).length !== 1) continue;
        }
        edges.push({sourceId: match.id, targetId: next.match.id,
          player: match.winner?.name_zh || participants(next.match).find(p => p?.id === winnerId)?.name_zh || '',
          playerId: winnerId, kind: 'winner'});
      } else if (requireWinnerSlot && winnerId && !match.reservedSlot && !match.visualAutoAdvance
          && !isLeagueRound(round) && !isFinalRound(round)) {
        // 显式下局编号缺失时，仅在已决胜者唯一出现在下一轮实有对阵（或同一决赛番棋）时补线；
        // 不跨轮次猜测，不覆盖冲突的显式指向，不连待抽签空位。
        const nextRound = view.mainRounds[stage + 1];
        if (!nextRound || isLeagueRound(nextRound)) continue;
        const srcDate = dateKey(match.date);
        let candidates = (nextRound.matches || []).filter(n => {
          if (n.reservedSlot || n.visualAutoAdvance) return false;
          if (participants(n).filter(p => p?.id === winnerId).length !== 1) return false;
          const dstDate = dateKey(n.date);
          if (srcDate && dstDate && dstDate < srcDate) return false;
          return true;
        });
        if (candidates.length > 1 && isFinalRound(nextRound)) {
          const pairKeys = new Set(candidates.map(n => participants(n).map(p => p?.id || '').sort().join('|')));
          if (pairKeys.size === 1) candidates = [candidates[0]];
        }
        if (candidates.length !== 1) continue;
        const target = candidates[0];
        edges.push({sourceId: match.id, targetId: target.id,
          player: match.winner?.name_zh || participants(target).find(p => p?.id === winnerId)?.name_zh || '',
          playerId: winnerId, kind: 'winner'});
      }
    }
    if (!requireWinnerSlot) return edges;
    const feeders = new Map();
    for (const edge of edges) {
      if (!feeders.has(edge.targetId)) feeders.set(edge.targetId, []);
      feeders.get(edge.targetId).push(edge);
    }
    return edges.filter(edge => {
      const group = feeders.get(edge.targetId);
      return group.length <= 2 && new Set(group.map(item => item.playerId)).size === group.length;
    });
  }
  // Reservations are presentation-only slots derived from the announced stages.
  function scheduledRedrawRounds(data, sourceView) {
    if (data?.edition?.draw_policy !== 'redraw' || foxArchiveDrawView(data)) return null;
    const {mainRounds, thirdPlaceRound} = sourceView || sourceRoundsForView(data, {checkGaps: true});
    if (!mainRounds.some(r => r.matches.length) || !supportsStageDrawView(data, mainRounds)) return null;
    const entrants = Number(data.edition.bracket_size);
    // Skip entirely missing past stages. Partially announced stages can overlap.
    const lastPublished = mainRounds.reduce((last, r, i) => r.matches.length ? i : last, -1);
    const rounds = mainRounds.map((round, index) => {
      const final = isFinalRound(round);
      const name = String(round.round_name || '').trim().replace(/^(?:本赛|本賽|本戦)\s*[｜|]?\s*/, '')
        .replace(/^第\d+轮\s*[（(](\d+)[强強][）)]$/, '$1强');
      const size = Number(/^([1-9]\d*)[强強]$/.exec(name)?.[1] ?? (/^(?:半决赛|準決賽)$/.test(name) ? 4 : 0));
      const matches = round.matches.slice().sort(compareDrawMatches);
      // Announced round dates can be shown before the draw, but no match
      // exists to draw or export until a pairing has been published.
      if (!matches.length && !(index > lastPublished && !data.edition.champion_id
        && round.date_range && (final || (size > 0 && size <= entrants)))) return null;
      const label = size === 4 ? '半决赛' : size ? size + '强' : round.round_name;
      return {...round, source_round_name: round.source_round_name || round.round_name,
        round_name: label, matches};
    });
    return {thirdPlaceRound, mainRounds: rounds.filter(Boolean)};
  }
  function supportsStageDrawView(data, sourceMain) {
    if (foxArchiveDrawView(data)) return true;
    if (!data || isTeamCompetition(data) || isMixedEliminationDraw(data)) return false;
    const redraw = data.edition?.draw_policy === 'redraw';
    const rawMain = sourceMain || sourceRoundsForView(data, {checkGaps: redraw}).mainRounds || [];
    const excluded = rawMain.some(r => isLeagueRound(r) || isRyuseiLadderRound(data, r)
      || /双败|雙敗|败者|敗者|胜者组|勝者組|败部|小组|小組/.test(r.round_name || '')
      || (r.matches || []).some(m => m.draw_stage || /^GRP-/.test(m.bracket_code || '')))
      || /三人争夺|三人爭奪|首轮败者|首輪敗者/.test((data.edition?.finals_type || '') + (data.edition?.notes || ''))
      || ['tianfu', 'cjk_ryusei', 'international_ryusei', 'world_meijin'].includes(data.tournament?.id);
    if (excluded) return false;
    if (data.edition?.draw_policy !== 'fixed' && rawMain.some(r => (r.matches || []).some(m => legacyDrawTime(m)))) return true;
    if (redraw) return rawMain.some(r => r.matches.length) &&
      (rawMain.length >= 2 || rawMain.some(r => r.matches.some(m => drawStartTime(m))));
    if (rawMain.length < 2) return false;
    const rounds = roundsForView(data).mainRounds || [];
    if (rounds.length < 2) return false;
    const policy = data.edition?.draw_policy;
    if (policy === 'fixed') return false;
    const finalId = rounds.find(isFinalRound)?.matches?.[0]?.id;
    return rounds.some((r, idx) => {
      if (isFinalRound(r)) return false;
      const nodes = idx === rounds.length - 2 ? aggregateSeries(r, finalId) : (r.matches || []);
      const dates = new Set(nodes.map(m => drawMatchDateKey(m)).filter(Boolean));
      return dates.size >= 2;
    });
  }
  function drawOrderValue(m) {
    const n = Number(m?.draw_order);
    return Number.isInteger(n) && n > 0 ? n : Infinity;
  }
  function drawMatchDateKey(m) {
    return dateKey(m?.date) || dateKey(m?.subgames?.[0]?.date);
  }
  function compareDrawMatches(a, b) {
    const shownA = drawDisplayDateTime(a), shownB = drawDisplayDateTime(b);
    const da = shownA.dateKey || '9999-99-99', db = shownB.dateKey || '9999-99-99';
    if (da !== db) return da.localeCompare(db);
    const order = x => x.startTime ? (x.zone === '北京时间' ? 0 : 3000) + Number(x.startTime.slice(0, 2)) * 60 + Number(x.startTime.slice(3)) : Infinity;
    const ta = order(shownA), tb = order(shownB);
    if (ta !== tb) return ta - tb;
    const oa = drawOrderValue(a), ob = drawOrderValue(b);
    if (oa !== ob) return oa - ob;
    const ma = Number.isFinite(Number(a?.match_number)) ? Number(a.match_number) : Infinity;
    const mb = Number.isFinite(Number(b?.match_number)) ? Number(b.match_number) : Infinity;
    if (ma !== mb) return ma - mb;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  }
  function drawStartTime(m) {
    if (m?.start_time == null) return legacyDrawTime(m);
    return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(m.start_time) ? m.start_time : '';
  }
  const drawZones = new Map([['Asia/Shanghai', '北京时间'], ['Asia/Seoul', '韩国时间'],
    ['Asia/Tokyo', '日本时间'], ['Asia/Taipei', '台北时间'], ['Etc/GMT-8', 'UTC+8']]);
  const zoneClocks = new Map();
  function drawTimeZone(m) {
    return m?.start_timezone || (m?.start_time == null && legacyDrawTime(m) ? 'Asia/Shanghai' : '');
  }
  function drawZone(m) {
    const zone = drawTimeZone(m);
    return drawZones.get(zone) || zone;
  }
  function startOrder(m, day) {
    const time = drawStartTime(m);
    if (!time) return Infinity;
    const local = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const zone = drawTimeZone(m);
    // Keep unknown zones separate from comparable instants within a calendar day.
    if (!zone || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return 3000 + local;
    try {
      if (!zoneClocks.has(zone)) zoneClocks.set(zone, new Intl.DateTimeFormat('en-GB', {
        timeZone: zone, timeZoneName: 'longOffset',
      }));
      const offset = zoneClocks.get(zone).formatToParts(new Date(day + 'T' + time + ':00Z'))
        .find(part => part.type === 'timeZoneName')?.value;
      if (offset === 'GMT') return local;
      const parts = /^GMT([+-])(\d\d):(\d\d)$/.exec(offset);
      if (parts) return local - (parts[1] === '+' ? 1 : -1) * (60 * Number(parts[2]) + Number(parts[3]));
    } catch { /* Older browsers and unrecognized time zones retain wall-clock order. */ }
    return 3000 + local;
  }
  // Schedule display is always Beijing time when a source time zone is known.
  // Keep the source date/time untouched for storage, and roll the displayed day
  // across midnight when necessary. Unknown or unrecognized zones stay explicit.
  function drawDisplayDateTime(m, day = drawMatchDateKey(m) || '') {
    const startTime = day ? drawStartTime(m) : '';
    const zone = startTime ? drawZone(m) : '';
    if (!startTime || !zone || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return {dateKey: day, startTime, zone};
    const utc = startOrder(m, day);
    if (!Number.isFinite(utc) || utc >= 3000) return {dateKey: day, startTime, zone};
    const instant = new Date(Date.parse(day + 'T00:00:00Z') + (utc + 480) * 60000);
    if (Number.isNaN(instant.getTime())) return {dateKey: day, startTime, zone};
    const iso = instant.toISOString();
    return {dateKey: iso.slice(0, 10), startTime: iso.slice(11, 16), zone: '北京时间'};
  }
  function legacyDrawTime(m) {
    const slot = /^SLOT-([01]\d|2[0-3])([0-5]\d)-\d+$/i.exec(m.bracket_code || '');
    return slot ? slot[1] + ':' + slot[2] : '';
  }
  function groupRoundMatchesForDrawView(round, matchesOverride = null) {
    const raw = (matchesOverride || round?.matches || []).slice().sort(compareDrawMatches);
    const groups = [];
    const byDate = new Map();
    for (const m of raw) {
      const {dateKey: day, startTime, zone} = drawDisplayDateTime(m);
      const key = startTime ? day + ' ' + startTime + ' ' + zone : day;
      if (!byDate.has(key)) {
        const group = {dateKey: day, label: day || (round?.date_range || '—'), startTime, zone, matches: []};
        byDate.set(key, group);
        groups.push(group);
      }
      byDate.get(key).matches.push(m);
    }
    return groups;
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
    const add = p => {if (p?.id) byId.set(p.id, p);};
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
            hasSgf: Boolean(match.has_sgf || match.sgf?.present),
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
  function unofficialBadge(category, scope, matchId) {
    return category === 'archive_only' || (scope === 'unofficial' && !QUALIFIED_BEFORE_ENTRY_BADGE_EXCEPTIONS.has(matchId))
      ? '<span class="unofficial-badge" aria-label="非正式">非正式</span>' : '';
  }

  const api = {winText, isGenericWin, playerResultDetail, countsForRecord, listedTournament, listedMatch, isAdvancementOnly, unofficialBadge, matchListGameLabel, editionIdentityMatch, regionDisplayText, escape, raw, html, samePlayer, participants, formatRank, currentRankLabel, currentRankHtml, visibleRankHistory, matchRank, matchRankHtml, eventMatchIndex, eventRankHtml, hasPlayer, dateKey, dateLabel, editionYearLabel, editionSeasonLabel, editionTitle, editionTournamentTitle, editionLabel, editionListTitle, editionHasChampion, editionOngoing, editionChampionText, isMainOngoing, dateConflict, dateConflictInEdition, isPrelimRoundName, prelimRoundIds,
    sortGroupLabels,
    visibleRounds, isPrelimRound, isExhibitionRound, isSideEventRound, isPlacementRound, isUnclassifiedRound, isHistoricalEmptyRound, isLeagueRound, isGroupTableRound, prelimRegionOf, prelimGroups, prelimGroupOf, prelimGroupTree, prelimTreeGroups, PRELIM_REGION_ORDER, roundDisplayName, hideRoundParticipantCount, participantDisplayName,
    canonicalStageLabel, compactStageLabel, classifyStage, STAGE_PHASES, STAGE_ROLES, STAGE_KIND_LABELS, STAGE_CHAR_MAP,
    JP_NON_DOMESTIC: [...JP_NON_DOMESTIC], JP_LEGACY_DOMESTIC: [...JP_LEGACY_DOMESTIC], JP_TITLE_CHALLENGE: [...JP_TITLE_CHALLENGE],
    JP_CHALLENGE_TITLE_IDS: [...JP_CHALLENGE_TITLE_IDS], JP_CHALLENGE_START_EDITION, JP_MAIN_STEPS,
    aggregateSeries, finalSeries, seriesOutcomes, orderSeriesGames, seriesGameOrdinal, seriesGameLabel, singleGamePresentation, isFinalRound, stageNodesForRounds, isConfirmedLadder, isIndividualChallengeLadder, isHistoricalStreakQualifier, isParallelClassKnockout, hasStaggeredEarlyKnockout, hasHistoricalDoubleLossRoute, isHistoricalSeriesSequence, evaluateMainBracket, sourceRoundsForView, roundsForView, foxArchiveDrawView, foxArchiveEdges, isFoxArchiveSummary, foxArchiveGameLabel, renderedMatches, edgesForView, unconfirmedLinks, collectPlayers, doubleEliminationLanes, doubleEliminationBlocks, extractGroupDoubleElimination,
    scheduledRedrawRounds, supportsStageDrawView, compareDrawMatches, drawStartTime, drawZone, drawDisplayDateTime, groupRoundMatchesForDrawView,
    romanizedDisplayName, nativePlayerDisplayName, supplementaryPlayerNames, playerRomanizationSearchOnly, pinyinQueryKey, matchesPlayerQuery, createPlayerQueryMatcher, playerSearchScore, parseHeadToHeadQuery, resolveHeadToHeadPairs, findPlayer, sameDayStageOrders, matchOrderFields, compareSameDayMatches, comparePlayerGames, filterPlayerGames, playerGameRows, nativeNameHtml, isWorld, isCoreWorld, worldTier, isStrictEvent, WORLD_BOUNDARY_TOURNAMENTS, WORLD_TEAM_TOURNAMENTS, COMPILATION_TOURNAMENTS, isCompilationTournament, japaneseStageLabel, roundLabelForDisplay, isRegionalCompetitionCollection, isAsianGamesMultiEvent, asianGamesProjects, asianGamesQualifiers, isYouthAgeGroupEdition, isBeijingMindSportsGames, isChineseMultiSportEdition, isNationalGames, nationalGamesProjects, multiSportProjects, matchListLabels, isTeamCompetition, isSingleGameFinal, displayFinalsScore, editionFormatChip, categoryLabel, formatAdjudicatedResult, isForfeit, forfeitOutcomeLabel, matchResult, winnerLabel, isNoResult, hasResult, bracketEdgesForView, editionPlayers, mainStagePlayers, isGroupedPlayerLabel,
    isDraw, isWalkover, matchStatus, statusLabel, STATUS_LABELS, winnerId, matchPlayerOutcomes, hydrateSnapshot};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerModel = api;
})(typeof window === 'undefined' ? globalThis : window);
