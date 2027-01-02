/* Tournament-only draw, group and advancement rules. Node consumers keep the full API. */
(function (root) {
  const core = typeof module !== 'undefined' && module.exports
    ? require('./viewer-model-core.js') : root.GoViewerModel;
  const {
    PARKED_PRELIM_NAME, PENDING_ROUND_NAME, PRELIM_ORIGIN, PRELIM_STAGE_PREFIX, aggregateSeries,
    compareSeriesDays, dateKey, editionPlayers, finalSeries, hasPlayer, isAdvancementOnly,
    isAsianGamesMultiEvent, isBeijingMindSportsGames, isChineseMultiSportEdition, isDraw, isFinalRound,
    isGroupTableRound, isGroupedPlayerLabel, isHistoricalEmptyRound, isLeagueRound, isLeagueSelection, isNationalGames,
    isNoResult, isPrelimRound, isRegionalCompetitionCollection, isSideEventRound, isSingleGameFinal,
    isTeamCompetition, isUnclassifiedRound, isVagueRound, isYouthAgeGroupEdition, leagueCoreName,
    listedMatch, matchResult, orderSeriesGames, participants, regionDisplayText, roundDisplayName,
    samePlayer, seriesDateKey, winnerId
  } = core;

  const RELAY_TOURNAMENTS = new Set([
    'nongshim', 'jinro', 'sbs_world', 'zhengguanzhuang', 'huanglongshi',
    'cn_jp_super', 'bw_t_e4481646f0', 'bw_t_951332c48b', 'bw_t_216db9a7f0'
  ]);
  function isRelayCompetition(data) {
    const format = String(data?.edition?.finals_type || '').trim();
    if (format) return format.includes('擂台');
    const id = data?.tournament?.id;
    return RELAY_TOURNAMENTS.has(id) && !(id === 'huanglongshi' && Number(data?.edition?.year) === 2011);
  }

  // Classification and result labels are needed before loading a table renderer.
  const leagueRules = (() => {
    const clean = name => String(name || '').normalize('NFKC').trim().replace(/\s+/g, '').replace(/\|/g, '｜');
    const STAGE_PREFIX = /^(?:本赛[｜|])?循环赛[｜|]/;
    const SELECTION = /^预选(?:[\/／]复赛)?｜中国选拔赛｜(?:(?:积分编排(?:赛)?|积分赛)｜[男女]子组｜?|先期对阵｜)第\d+轮$/;
    const SWISS_FINAL = /^本赛[｜|](?:瑞士制)?积分(?:编排(?:赛)?|赛)[｜|](?:第[1-9]\d*轮|轮次未载)$/;
    const GROUPED_POINTS = /^(?:本赛|预选(?:赛)?)｜积分赛｜(?:.+组|第[1-9]\d*站(?:\([^()]+\))?)｜第[1-9]\d*轮$/;
    const GROUP_NAME = /^(?:\d+强)?[A-H]组(?:\d+[场局轮])?$/;
    const NOT_LEAGUE = /→|->|积分编排|积分赛|瑞士|スイス|加赛|加賽|プレーオフ|勝者|胜者|败者|敗者|決定戦|决定战|决定赛|決定賽|(?:32|16|8|4)强|番棋第\d+局/;
    // Original official final tables use the existing league_rankings source note.
    // Only opt a grouped Swiss stage into this view when an explicit score table exists.
    const GROUPED_SWISS = /^(.+组)｜(?:积分编排(?:赛)?|积分赛)｜第\d+轮$/;
    const officialScore = row => row?.score_group && row.points != null
      ? {group: row.score_group, points: Number(row.points), opponentPoints: row.opponent_points == null ? null : Number(row.opponent_points), remark: [row.category && row.category_rank ? `${row.category}第${row.category_rank}名` : '', row.rank_remark || ''].filter(Boolean).join(' · '), ...(row.stage_round_id ? {scoped:true} : {})} : null;
    const scoreGroup = round => GROUPED_SWISS.exec(clean(round.round_name))?.[1];
    function isLeagueRound(round) {
      const name = clean(round.round_name);
      if (isLeagueSelection(name)) return false;
      if (SELECTION.test(name)) return true;
      const core = name.replace(STAGE_PREFIX, '');
      // 16强A组这类分组赛按表格呈现；它不会进入淘汰连线。
      if (SWISS_FINAL.test(core) || GROUPED_POINTS.test(name) || GROUP_NAME.test(core)) return true;
      if (NOT_LEAGUE.test(core)) return false;
      if (/循环|循環|リーグ/.test(core)) return true;
      // 「循环赛｜」只是赛段前缀：其后若是循环圈轮次仍归表格，淘汰阶段已由上面的排除项拦下。
      return STAGE_PREFIX.test(name);
    }
    function outcome(game, player) {
      const pair = core.participants(game), winner = game.winner?.id || game.winner_id;
      if (game.result_method === 'double_loss' && !winner) return {kind: 'loss', label: '双方判负'};
      if (core.isNoResult(game)) return {kind: 'no-result', label: core.matchResult(game)};
      if (core.isDraw(game)) return {kind: 'draw', label: core.matchResult(game)};
      if (game.match_status === 'bye' || game.result_method === 'bye' || game.result_type === '轮空') return {kind: 'bye', label: '轮空'};
      if (winner && pair.some(p => p.id === winner) && pair.filter(p => p.id).length === 2) {
        if (core.isForfeit(game)) {
          const won = winner === player.id;
          return {kind: won ? 'win' : 'loss', label: core.forfeitOutcomeLabel(game, won)};
        }
        return {kind: winner === player.id ? 'win' : 'loss', label: winner === player.id ? '胜' : '负'};
      }
      const pendingText = (typeof window !== 'undefined' && window.GO_STATS_DATA_MODE === 'public') ? '待定' : '赛果待补';
      return game.match_status === 'scheduled' ? {kind: 'scheduled', label: '未开赛'} : {kind: 'pending', label: pendingText};
    }
    return {clean, STAGE_PREFIX, SELECTION, SWISS_FINAL, GROUPED_POINTS, GROUP_NAME,
      officialScore, scoreGroup, isLeagueRound, outcome};
  })();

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
  // Mixed doubles use team entities (two actual partners), not artificial
  // individual matches. Verified winner/loser identities determine every route.
  function mixedDoublesProject(title, rounds, teams, ties) {
    if (!/^混双(?:赛|组)?$|^双人(?:赛|组)$/.test(title) || !ties.length
        || rounds.some(r=>r.matches?.length) || ties.some(t=>t.boards?.length)) return null;
    const byTeam=new Map(teams.map(t=>[t.id,t]));
    if (teams.some(t=>{
      const members=t.pair?.members || t.players || [];
      return members.length!==2 || members.some(p=>!p.id) || members[0].id===members[1].id;
    })) return null;
    const stageFor = raw => {
      const s=String(raw || '').split('｜').at(-1).replace(/\s/g,'');
      if (/^(?:16强|十六强)(?:赛)?$/.test(s)) return 'entry';
      if (/^(?:8强|八强)(?:赛)?$/.test(s)) return 'quarter';
      if (/^半决赛$/.test(s)) return 'semi';
      if (/^(?:决赛|冠军赛|金牌赛)$/.test(s)) return 'gold';
      if (/^(?:季军赛|铜牌赛|三四名决定战)$/.test(s)) return 'bronze';
      if (/^(?:第)?(?:5[-–—至到]8|五[-–—至到]八)名?排位(?:赛)?$/.test(s)) return 'placement';
      if (/^(?:第)?(?:5|五)名决定(?:战|赛)$/.test(s)) return 'fifth';
      if (/^(?:第)?(?:7|七)名决定(?:战|赛)$/.test(s)) return 'seventh';
      return null;
    };
    const stages={entry:[],quarter:[],semi:[],gold:[],bronze:[],placement:[],fifth:[],seventh:[]};
    const byRound=new Map(rounds.map(r=>[r.id,r]));
    const side=id=>({id,name_zh:byTeam.get(id)?.name_zh || '—',team:byTeam.get(id)});
    let valid=true;
    for (const tie of ties) {
      const stage=stageFor(byRound.get(tie.round_id)?.round_name);
      if (!stage || !byTeam.has(tie.team_1_id) || !byTeam.has(tie.team_2_id) || tie.team_1_id===tie.team_2_id
          || ![tie.team_1_id,tie.team_2_id].includes(tie.winner_team_id)) { valid=false; continue; }
      stages[stage].push({id:tie.id,tie,stage,sides:[side(tie.team_1_id),side(tie.team_2_id)],winner:tie.winner_team_id,
        result:String(tie.notes || '').match(/^赛果：([^；]+)/)?.[1] || '',
        displayLabel:{gold:'决赛',bronze:'季军赛',fifth:'第五名决定战',seventh:'第七名决定战'}[stage] || ''});
    }
    const edges=[];
    function feed(from,to,kind) {
      if (!to.length) return false;
      const claimed=new Set();
      for(const n of from) {
        const id=kind==='loss'?n.sides.find(p=>p.id!==n.winner)?.id:n.winner;
        const dst=to.filter(t=>t.sides.some(p=>p.id===id));
        if (!id || dst.length!==1 || claimed.has(id)) return false;
        claimed.add(id);edges.push({from:n.id,to:dst[0].id,kind});
      }
      return claimed.size===2*to.length;
    }
    const core=stages.quarter.length===4 && stages.semi.length===2 && stages.gold.length===1
      && feed(stages.quarter,stages.semi,'win') && feed(stages.semi,stages.gold,'win');
    if (stages.entry.length) valid=valid && stages.entry.length===8 && feed(stages.entry,stages.quarter,'win');
    if (stages.bronze.length) valid=valid && stages.bronze.length===1 && feed(stages.semi,stages.bronze,'loss');
    if (stages.placement.length || stages.fifth.length || stages.seventh.length) {
      valid=valid && stages.placement.length===2 && stages.fifth.length===1 && stages.seventh.length===1
        && feed(stages.quarter,stages.placement,'loss') && feed(stages.placement,stages.fifth,'win')
        && feed(stages.placement,stages.seventh,'loss');
    }
    const hasChart=Boolean(valid && core);
    const columns=[...(stages.entry.length?[['16强',stages.entry]]:[]),['8强',stages.quarter],
      ['半决赛 / 排位',[...stages.semi,...stages.placement]],['决赛 / 名次决定战',[...stages.gold,...stages.bronze,...stages.fifth,...stages.seventh]]];
    return {title,key:'pair',rounds,stages,edges:hasChart?edges:[],columns,hasChart,
      tieCount:ties.length,boardCount:0,team:false,rankings:teams.slice().sort((a,b)=>(a.finish_rank ?? Infinity)-(b.finish_rank ?? Infinity))};
  }
  // Two independently published 2005 draws share a catalogue entry. The
  // Buan chart has two direct first-round feeds into the quarterfinals.
  // draw_order records left-to-right order within a round. These columns
  // leave room for the short branches without inventing matches or colours.
  function invitationProjects(data, layout) {
    if (data.tournament?.id !== 'bw_t_2c500a2c1d' || data.edition?.id !== 'bw_e_75c52c3314'
        || Number(data.edition.year) !== 2005 || data.team_competition?.ties?.length) return [];
    const specs = [
      ['岭南日报杯第1届韩国最高棋士战', ['8强','半决赛','决赛'], [[1,2,3,4],[1,2],[1]], 3],
      ['第1届韩国职业女子邀请赛', ['第1轮','第2轮','8强','半决赛','决赛'],
        [[1,3,5,9,11,13,15],[1,2,3,4,5,7],[1,2,3,4],[1,2],[1]], 1],
    ];
    const active = (data.rounds || []).filter(r => r.matches?.length);
    const games = active.flatMap(r => r.matches);
    if (active.length !== 8 || games.length !== 29 || new Set(games.map(m => m.id)).size !== 29) return [];
    const projects = [];
    for (const [title,labels,columns,length] of specs) {
      const rounds = labels.map(label => active.find(r => r.round_name === title + '｜' + label));
      if (rounds.some((r,i) => !r || (i && r.round_order <= rounds[i-1].round_order))) return [];
      const stages = rounds.map((r,i) => ({
        ...r, source_round_name:r.round_name, round_name:'本赛｜' + labels[i],
        matches:r.matches.map(m => ({...m, draw_order:i===rounds.length-1 ? 1 : Number.isInteger(m.draw_order) ? columns[i][m.draw_order-1] : null})),
      }));
      const finals = stages.at(-1).matches.slice().sort((a,b) => a.match_number-b.match_number);
      if (finals.length !== length || finals.some((g,i) => g.next_match_id || g.next_slot
          || g.match_number !== i+1 || !g.winner?.id || !hasPlayer(g,g.winner))) return [];
      const pair = participants(finals[0]), champion = finals.at(-1).winner;
      const runner = pair.find(p => p.id && p.id !== champion.id);
      if (!runner || pair.length !== 2 || !pair.every(p => p.id) || finals.some(g => !pair.every(p => hasPlayer(g,p)))
          || finals.filter(g => g.winner.id === champion.id).length !== (length+1)/2
          || (length === 3 && finals[0].winner.id === finals[1].winner.id)) return [];
      const tree = [...stages.slice(0,-1), {...stages.at(-1),matches:[finals[0]]}];
      const nodes = tree.flatMap(r => r.matches);
      const entrants = new Set(nodes.flatMap(m => participants(m).map(p => p.id)));
      if (entrants.size !== nodes.length+1 || tree.some((r,i) => r.matches.length !== columns[i].length)
          || !indexedPrelimDraw(tree)) return [];
      const edges = nodes.filter(m => m.next_match_id).map(m => ({
        sourceId:m.id,targetId:m.next_match_id,kind:'winner',player:m.winner?.name_zh || '',
      }));
      const scoped = {...data, rounds:stages, champion, runner_up:runner, team_competition:null,
        edition:{...data.edition, bracket_size:entrants.size, bye_count:2**stages.length-entrants.size,
          finals_type:length===3 ? '三番棋' : '单局决胜', finals_score:length===3 ? '2-1' : '1-0',
          champion_id:champion.id, runner_up_id:runner.id}};
      const view={mainRounds:stages,thirdPlaceRound:null,prelimRounds:[],unclassifiedRounds:[]};
      const check=resolveBracketLayoutPlan(stages,scoped,edges,layout,{indexedDraw:true});
      if (!check.ok || !check.plan) return [];
      projects.push({title,rounds,bracket:{data:scoped,view,edges}});
    }
    return projects;
  }

  // Comprehensive competitions may contain independent single-elimination projects.
  // Only an explicit, complete winner tree with verified draw positions may opt in;
  // Swiss, round-robin, team ties and unlinked archival stages remain result lists.
  function multiSportProjects(data, layout = root.GoViewerLayout || (typeof require === 'function' ? require('./viewer-layout.js') : null)) {
    if (isRegionalCompetitionCollection(data)) return invitationProjects(data, layout);
    if ((!isChineseMultiSportEdition(data) && !isYouthAgeGroupEdition(data)) || isNationalGames(data)) return [];
    const groups = new Map();
    const tieRounds = new Set((data.team_competition?.ties || []).map(t => t.round_id));
    for (const r of data.rounds || []) {
      const [phase, title, label] = String(r.round_name || '').split('｜');
      if (phase !== '本赛' || !title || !label || (!r.matches?.length && !tieRounds.has(r.id))) continue;
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(r);
    }
    const flags=root.GoViewerFlags || (typeof require==='function'?require('./viewer-flags.js'):null);
    const sourceTeams=new Map((data.team_competition?.teams || []).map(t=>[t.id,t]));
    const representativeMultiEvent=(data.tournament?.category==='international' || data.tournament?.category==='world') && [...groups].some(([title,rs])=>{
      if (!/团体/.test(title) || !flags) return false;
      const ids=new Set(rs.map(r=>r.id));
      const teams=[...new Set((data.team_competition?.ties || []).filter(t=>ids.has(t.round_id)).flatMap(t=>[t.team_1_id,t.team_2_id]))].map(id=>sourceTeams.get(id));
      return teams.length>=2 && teams.every(t=>{
        const name=String(t?.name_zh || '').split('｜').at(-1).replace(/队$/,'');
        const region=flags.normalize(t?.region);
        return region && (Object.hasOwn(flags.countries,region) && flags.normalize(name)===region
          || ['NA','NAM','NORTH_AMERICA'].includes(region) && name==='北美');
      });
    });
    const sizes = {'64强':64,'32强':32,'16强':16,'十六强':16,'八强':8,'8强':8,'半决赛':4,'决赛':2};
    const slotPlayer = (m, slot) => {
      const key = /^(black|white)$/.test(slot) ? slot+'_player' : slot;
      return m[key]?.id || m[key+'_id'];
    };
    return [...groups].map(([title, rounds]) => {
      rounds.sort((a,b) => a.round_order-b.round_order);
      const result = {title, rounds, bracket: null, team: null, pair: null};
      // Independent projects can share an edition without sharing a team roster,
      // individual bracket, fixtures or standings. Project team data is scoped
      // exclusively by recorded round IDs, never inferred from title wording.
      const ids = new Set(rounds.map(r => r.id));
      const bundle = data.team_competition;
      const ties = (bundle?.ties || []).filter(t => ids.has(t.round_id));
      if (ties.length) {
        const teamIds = new Set(ties.flatMap(t => [t.team_1_id, t.team_2_id]));
        const teams = (bundle.teams || []).filter(t => teamIds.has(t.id)).map(t=>{
          const prefix=title+'｜';
          return {...t,name_zh:String(t.name_zh || '').startsWith(prefix)?String(t.name_zh).slice(prefix.length):t.name_zh};
        });
        const standings = (bundle.standings || []).filter(t => teamIds.has(t.team_id));
        const uniqueRank = rank => {
          const ranked = teams.filter(t => Number(t.finish_rank) === rank);
          return ranked.length === 1 ? ranked[0] : null;
        };
        const champion = uniqueRank(1), runner_up = uniqueRank(2);
        result.team = {...data, rounds, project_key:title, representative_multi_event:representativeMultiEvent,
          team_competition:{...bundle, teams, ties, standings, champion, runner_up},
          champion:null, runner_up:null,
          edition:{...data.edition, bracket_size:null, bye_count:null, finals_type:'团体赛',
            finals_score:null, champion_id:null, runner_up_id:null}};
        const pair=mixedDoublesProject(title,rounds,teams,ties);
        if (pair) {result.pair={...pair,data:result.team}; result.team=null;}
        return result;
      }
      const stages = rounds.filter(r => sizes[r.round_name.split('｜').at(-1)]).map(r => ({
        ...r, source_round_name:r.round_name, round_name:'本赛｜'+r.round_name.split('｜').at(-1),
      }));
      if (stages.length < 2 || !stages.some(r => r.matches.some(m => m.next_match_id))) return result;
      const size = sizes[stages[0].round_name.split('｜').at(-1)];
      if (stages.length !== Math.log2(size)) return result;
      // 青少年组只存一场半决赛且没有原签位置时，只认实到决赛的选手，不把另一席画成轮空。
      if (size===4 && isYouthAgeGroupEdition(data) && stages[0].matches.length===1 &&
          stages[1].matches.length===1 && stages[0].matches[0].draw_order==null) {
        const semi=stages[0].matches[0], final=stages[1].matches[0];
        const winner=semi.winner?.id || semi.winner_id;
        const sfIds=participants(semi).map(p=>p.id).filter(Boolean);
        const finalIds=participants(final).map(p=>p.id).filter(Boolean);
        if (winner && sfIds.length===2 && finalIds.length===2 && new Set([...sfIds,...finalIds]).size===3 &&
            sfIds.includes(winner) && finalIds.includes(final.winner?.id || final.winner_id) &&
            semi.next_match_id===final.id && ['black','white','participant_1','participant_2'].includes(semi.next_slot) &&
            slotPlayer(final,semi.next_slot)===winner && !final.next_match_id && !final.next_slot) {
          result.partialEdges=[{sourceId:semi.id,targetId:final.id,kind:'winner',player:semi.winner?.name_zh || ''}];
        }
        return result;
      }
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
      // 青少年赛有独立季军战时，四强缺局不能把决赛另一席画成轮空。
      const placement=rounds.find(r=>/｜(?:季军战|季军赛|三四名决定战)$/.test(r.round_name) && r.matches?.length);
      if (size===4 && stages[0].matches.length===1 && isYouthAgeGroupEdition(data) && placement) {
        const semifinal=stages[0].matches[0];
        const losers=participants(semifinal).filter(p=>p.id!==(semifinal.winner?.id || semifinal.winner_id));
        const bronzeIds=participants(placement.matches[0]).map(p=>p.id);
        const finalIds=participants(final).map(p=>p.id);
        if (placement.matches.length===1 && new Set([...bronzeIds,...finalIds]).size===4 &&
            losers.length===1 && bronzeIds.includes(losers[0].id)) result.partialEdges=edges;
        return result;
      }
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
  // Source-verified exceptions whose imported round labels omit the format.
  // Longxing changed to group ladders from edition 8 (Sport.gov.cn c22860930).
  // The inaugural Future Stars used two seven-player leagues (Korea Ki-in 1506).
  const isTbcHistoricalStreakQualifier = data => {
    const id = data?.edition?.id;
    if (id === 'kr_tbc_oza_003' && data.tournament?.id === 'bw_t_61c9f5e79f') {
      const main = visibleRounds(data).filter(r => !isPrelimRound(r));
      const ordinals = main.map(r => Number(/^本赛第(\d+)局$/.exec(r.round_name)?.[1]));
      return main.length === 26 && main.every((r,i) => ordinals[i] === (i < 18 ? i+1 : i+2)
        && r.matches.length === 1 && !r.matches[0].next_match_id && !r.matches[0].next_slot
        && r.matches[0].winner?.id && participants(r.matches[0]).some(p => p.id === r.matches[0].winner.id));
    }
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
  // 闻庆各组分别决出冠军。签表节点只用于展示晋级，另组实战留档不计入树。
  function mungyeongClassStages(data) {
    const id = data?.edition?.id;
    if (!['bw_e_baff272094','kr_mungyeong_18','kr_mungyeong_19'].includes(id) || data?.tournament?.id !== 'kr_mungyeong') return null;
    const source=(data.rounds||[]).filter(r => !(id === 'kr_mungyeong_19'
      && r.id === 'kr_mungyeong_19_amateur_f' && (r.matches||[]).every(m =>
        m.statistics_scope === 'archive_only' && !m.next_match_id))).map(round => {
      if (id !== 'kr_mungyeong_18' || round.round_name !== '公开最强部64强') return round;
      // 已留档的纵横异名行与有线正本共存，仅在分组图中排除明确指回本轮的副本。
      const originals = new Set((round.matches || []).filter(m => m.next_match_id && m.statistics_scope !== 'archive_only').map(m => m.id));
      const matches = (round.matches || []).filter(m => m.statistics_scope !== 'archive_only'
        || m.next_match_id || !originals.has(/同局正本=([\w-]+)/.exec(m.notes || '')?.[1]));
      return {...round,matches};
    });
    // [轮名, 最少场数, 最多场数]。第19届早轮可不全，仍要求相邻轮逐席吻合。
    const specs=id === 'bw_e_baff272094' ? [
      ['公开最强组｜',[['8强',1],['半决赛',1],['决赛',1]]],
      ['女子公开组｜',[['8强',1],['半决赛',1],['决赛',1]]]
    ] : id === 'kr_mungyeong_19' ? [
      ['本赛｜公开最强部｜',[['64强',0,32],['32强',0,16],['16强',0,8],['八强',0,4],['半决赛',2],['决赛',1]]],
      ['本赛｜男女元老公开最强部｜',[['32强',0,12],['16强',0,8],['八强',0,4],['半决赛',1,2],['决赛',1]]]
    ] : [
      ['公开最强部',[['64强',32],['32强',16],['16强',8],['8强',4],['4强',2],['决赛',1]]],
      ['女子公开最强部',[['32强',5],['16强',8],['8强',4],['4强',2],['决赛',1]]]
    ];
    const groups=[];
    const side=(m,s)=>m?.[s==='%1'?'participant_1_id':s==='%2'?'participant_2_id':s+'_player_id']
      || m?.[s==='%1'?'participant_1':s==='%2'?'participant_2':s+'_player']?.id;
    const slotMap={black:'black',white:'white',participant_1:'%1',participant_2:'%2'};
    for (const [prefix, spec] of specs) {
      const rr=[];
      for (const [name,min,max=min] of spec) {
        const r=source.find(item=>item.round_name===prefix+name && item.matches?.length);
        if (!r && !min && !rr.length) continue;
        if (!r || r.matches.length<min || r.matches.length>max) return null;
        rr.push(r);
      }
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
    return source.filter(r=>r.matches?.length).length===groups.flat().length ? groups : null;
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
  const isParallelClassKnockout = data => ['jp_k_open','bw_t_9c540fcd03'].includes(data.tournament?.id) || Boolean(mungyeongClassStages(data)) || Boolean(guksu2014ClassStages(data)) || Boolean(hwaseong2017ClassStages(data));
  // JTBC 2018. Baek appears in rounds one and three. The individual and
  // tournament records do not say how he passed the second round.
  function hasOpeningGap(data) {
    if (data.edition?.id!=='bw_e_9705767e26' || data.tournament?.id!=='bw_t_61a7697c12') return false;
    const rounds=(data.rounds||[]).filter(r=>r.matches?.length).sort((a,b)=>a.round_order-b.round_order);
    if (rounds.map(r=>r.matches.length).join(',')!=='32,63,32,16,8,4,2,1') return false;
    const ids=new Set(), used=new Set(), players=new Set();
    let missing=null;
    for (const [i,r] of rounds.entries()) {
      const inRound=new Set();
      for (const m of r.matches) {
        const winner=m.winner?.id || m.winner_id;
        const pair=participants(m).map(p=>p.id);
        if (!m.id || ids.has(m.id) || !winner || !pair.includes(winner) ||
            !dateKey(m.date) || !pair[0] || !pair[1] || pair[0]===pair[1]) return false;
        ids.add(m.id);
        for(const pid of pair) {
          if(inRound.has(pid)) return false;
          inRound.add(pid);
          players.add(pid);
        }
        if (i===rounds.length-1) {
          if (m.next_match_id || m.next_slot) return false;
          continue;
        }
        if (i===0 && m.id==='bw_m_474198' && !m.next_match_id && !m.next_slot) {
          missing=winner;
          continue;
        }
        const target=rounds[i+1].matches.find(x=>x.id===m.next_match_id);
        const seat=m.next_match_id+':'+winner;
        if (!target || occupant(target,m.next_slot)!==winner || dateKey(m.date)>dateKey(target.date)
            || used.has(seat)) return false;
        used.add(seat);
      }
    }
    return !!missing && players.size===159 && used.size===156 &&
      !rounds[1].matches.some(m=>hasPlayer(m,{id:missing})) &&
      rounds[2].matches.some(m=>m.id==='bw_m_473972' && hasPlayer(m,{id:missing}) && !used.has(m.id+':'+missing));
  }
  const hasStaggeredEarlyKnockout = data => {
    if (hasOpeningGap(data)) return true;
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
        else if (/^(?:本赛[｜|])?半决赛$/.test(label)) stages.at(-2).push(...(round.matches || []));
        else if (/^决赛(?:[｜|]5番棋[｜|])?第1局$/.test(label)) stages.at(-1).push(...(round.matches || []));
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
  // NEC 杯三个组分别决出胜者。按每组实战复算，缺局、串组或比分矛盾仍交给常规检查。
  const isParallelNecSeries = data => {
    if (data.tournament?.id !== 'hist_cn_27c3d1a121ff' || data.rounds?.length !== 3) return false;
    const women = data.edition?.id === 'hist_cn_27c3d1a121ff_1998' ? '女子组' : '女子新秀组';
    const labels = new Set(['冠军组｜三番棋','新秀组｜三番棋',women+'｜三番棋']);
    const seen = new Set();
    return data.rounds.every(round => {
      const games = [...(round.matches || [])].sort((a,b) => a.match_number - b.match_number);
      if (!labels.delete(round.round_name) || ![2,3].includes(games.length)) return false;
      const champion = games[0].series_winner_id;
      const ids = [games[0].black_player_id, games[0].white_player_id];
      if (!ids.includes(champion) || ids[0] === ids[1] || ids.some(id => !id || seen.has(id))) return false;
      ids.forEach(id => seen.add(id));
      let wins = 0;
      for (const [idx,m] of games.entries()) {
        if (m.match_number !== idx+1 || m.next_match_id || m.next_slot || wins === 2 ||
            !ids.includes(m.winner_id) || !ids.includes(m.black_player_id) || !ids.includes(m.white_player_id)
            || m.black_player_id === m.white_player_id || m.series_winner_id !== champion
            || m.series_score !== '2-'+(games.length-2) || (idx && m.date < games[idx-1].date)) return false;
        if (m.winner_id === champion) wins++;
      }
      return wins === 2 && games.at(-1).winner_id === champion;
    });
  };
  // Independent promotion sessions and cumulative-loss survival rounds do
  // not send each winner into the next round. Preserve the original lists.
  function independentRoundFormat(data) {
    const tid = data.tournament?.id;
    const promotion = tid === 'kr_kba_promotion_2015_event';
    const survival = /生存赛/.test(data.edition?.format_summary || '');
    const exchange = tid === 'bw_t_3eab33af40' && !isTeamCompetition(data);
    if (!promotion && !survival && !exchange) return '';
    const rounds = (data.rounds || []).filter(r => r.matches?.length);
    if (!rounds.length || rounds.some(r => r.matches.some(m => m.next_match_id))) return '';
    if (exchange && rounds.length===3 && rounds.every((r,i) =>
        r.round_name==='团体赛｜第'+(i+1)+'轮' && r.matches.length===4)) return 'exchange_rounds';
    if (promotion && rounds.every(r => /^第[1-9]\d*次$/.test(r.round_name))) return 'promotion_league';
    if (survival && /(?:累计|连续).+负/.test(data.edition.format_summary)
        && rounds.every(r => /^(?:本赛|决赛)[｜|]生存赛[｜|]?第[1-9]\d*轮$/.test(r.round_name))) return 'survival';
    return '';
  }
  // In the second Guksu, the tie playoff and the seven played title games are
  // two matches of series, not consecutive knockout rounds of one single-game tree.
  const isHistoricalSeriesSequence = data => {
    if (isParallelNecSeries(data)) return true;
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
    data.edition?.id === 'kr_future_01'
    || (isHistoricalStreakQualifier(data) && !groupLadderRule(data))
    || isParallelClassKnockout(data)
    || hasStaggeredEarlyKnockout(data)
    || hasHistoricalDoubleLossRoute(data)
    || (data.tournament?.id === 'wangzhongwang' && Number(data.edition?.edition_number) === 1);
  // Verified group ladders use the same winner-stays table irrespective of the
  // number of groups or whether each game was originally filed as a round.
  function groupLadderRule(data) {
    const n = Number(data.edition?.edition_number);
    if (data.tournament?.id === 'jp_ryusei') return {
      groups: n <= 10 ? 4 : 8, games: [1,2,3,4,7,8,9,10].includes(n) ? 23 : 11,
      round: /^本戦｜([A-H]组)$/, playoff: /冠军决定淘汰赛|决胜淘汰赛|優勝決定トーナメント/,
    };
    if (data.tournament?.id === 'longxing_cn' && n >= 8) return {
      groups: 2, games: 10, round: /^本赛｜([AB]组)(?:第(\d+)局)?$/,
      playoff: /(?:^|[｜|])(?:半决赛|决赛)/, strictPlayoff: true,
    };
    // Canonical ladder stage with documented participant count and threshold;
    // source-backed Korean editions may have 17, 20 or 25 participants.
    const threshold = /^(\d+)人连胜晋级赛/.exec(String(data.edition?.format_summary || ''));
    if (threshold && Number(threshold[1]) > 2 && (data.rounds || []).some(r => r.round_name === '本赛｜连胜晋级阶段')) {
      const cap = /达(\d+)连胜即退出/.exec(String(data.edition.format_summary || ''));
      const participants = Number(threshold[1]);
      return {groups:1, games:cap ? null : participants-1, participants, exitAt:cap ? Number(cap[1]) : null,
        round:/^本赛｜(连胜晋级阶段)$/, playoff:/8强|半决赛|决赛/, qualification:'threshold', minStreak:cap ? Number(cap[1]) : 2};
    }
    return null;
  }
  const isRyuseiLadderRound = (data, round) => Boolean(groupLadderRule(data)?.round.test(round.round_name || ''));
  // 交叉半决赛以前的连胜赛不能按淘汰树反向裁剪。分组标签不足时保留原轮次。
  function hasUnresolvedLadderRounds(data, rounds) {
    const rule = groupLadderRule(data);
    return rule?.strictPlayoff && rounds.some(r => r.matches?.length
      && !rule.round.test(r.round_name || '') && !rule.playoff.test(r.round_name || ''));
  }
  // Blocks are sequential winner-stays structures, not binary draws. Only a
  // verified ordered chain is drawable; incomplete groups stay lists.
  function ryuseiLadderGroups(data, rounds = []) {
    const rule = groupLadderRule(data);
    if (!rule) return [];
    const groups = new Map();
    for (const round of rounds) {
      const hit = rule.round.exec(round.round_name || '');
      if (!hit) continue;
      if (!groups.has(hit[1])) groups.set(hit[1], {round, label:hit[1], entries:[]});
      for (const game of (round.matches || []).filter(m=>m.statistics_scope !== 'archive_only')) {
        const order = hit[2] ? (round.matches.length === 1 ? Number(hit[2]) : NaN) : Number(game.draw_order);
        groups.get(hit[1]).entries.push({game,order});
      }
    }
    const pair = m => [m.black_player, m.white_player].every(p => p?.id)
      ? [m.black_player, m.white_player] : participants(m).filter(p => p?.id);
    const playoff = (data.rounds || []).filter(r=>rule.playoff.test(r.round_name || '')
      && !isRyuseiLadderRound(data,r) && !isPrelimRound(r) && (r.matches || []).some(m=>m.statistics_scope !== 'archive_only'))
      .sort((a,b)=>Number(a.round_order)-Number(b.round_order));
    // Threshold qualifiers may receive a bye in the opening knockout round.
    const rosterRounds = rule.qualification === 'threshold' ? playoff : playoff.slice(0,1);
    const entrants = new Set(rosterRounds.flatMap(r=>r.matches || []).filter(m=>m.statistics_scope!=='archive_only').flatMap(m=>pair(m).map(p=>p.id)));
    const knownRoster = rule.qualification === 'threshold' ? entrants.size >= 2 : entrants.size === rule.groups * 2;
    return [...groups.values()].sort((a,b)=>a.label.localeCompare(b.label)).map(({round,label,entries}) => {
      entries.sort((a,b)=>a.order-b.order);
      const ordered=entries.map(x=>x.game);
      const group = {round, label, games: ordered, seeds: [], steps: [], qualifiers: []};
      if (!ordered.length || entries.some((x,i)=>x.order !== i+1)) return group;
      const initial=pair(ordered[0]);
      if (initial.length!==2 || initial[0].id===initial[1].id) return group;
      const first=initial.find(p=>p.id===ordered[0].participant_1_id)||initial[0];
      const seeds=[first, initial.find(p=>p.id!==first.id)],steps=[],streaks=new Map();
      let previous=first;
      for(const [i,game] of ordered.entries()) {
        const ps=pair(game);
        if(ps.length!==2 || ps[0].id===ps[1].id) return group;
        if(!ps.some(p=>p.id===previous.id)) {
          // Some documented events release a player immediately on meeting
          // the qualifying streak; both players of the next run are new.
          if(!i || !rule.exitAt || steps.at(-1).streak!==rule.exitAt || ps.some(p=>seeds.some(s=>s.id===p.id))) return group;
          previous=ps[0];seeds.push(...ps);
        } else if(i>0) {
          if(rule.exitAt && steps.at(-1).streak>=rule.exitAt) return group;
          const next=ps.find(p=>p.id!==previous.id);
          if(seeds.some(p=>p.id===next.id)) return group;
          seeds.push(next);
          if(ordered[i-1].next_match_id && ordered[i-1].next_match_id!==game.id) return group;
        }
        const challenger=ps.find(p=>p.id!==previous.id);
        const winner=ps.find(p=>p.id===(game.winner_id || game.winner?.id));
        if(!winner) return group;
        streaks.set(winner.id,(streaks.get(winner.id)||0)+1);
        steps.push({game,incumbent:previous,challenger,winner,streak:streaks.get(winner.id)});
        previous=winner;
      }
      const complete=rule.exitAt ? seeds.length===rule.participants : ordered.length===rule.games && seeds.length===rule.games+1;
      const ranked=seeds.filter(p=>p.id!==previous.id).sort((a,b)=>(streaks.get(b.id)||0)-(streaks.get(a.id)||0)||seeds.indexOf(b)-seeds.indexOf(a));
      // Use actual playoff participants, including any redistributed berth when
      // the final survivor also holds the longest streak. Do not infer extra entrants.
      const streakQualifiers=knownRoster ? ranked.filter(p=>entrants.has(p.id)) : rule.qualification === 'threshold' ? [] : ranked.filter(p=>streaks.get(p.id)).slice(0,1);
      const qualifiers=complete && (knownRoster || rule.qualification !== 'threshold') ? [
        ...streakQualifiers.reverse().map((p,i,all)=>({player:p,kind:rule.qualification==='threshold' ? ((streaks.get(p.id)||0)>=rule.minStreak?'streak':'extra') : i===all.length-1?'streak':'extra',streak:streaks.get(p.id)||0})),
        ...(knownRoster && !entrants.has(previous.id) ? [] : [{player:previous,kind:'survivor',streak:streaks.get(previous.id)}]),
      ] : [];
      return {...group,seeds,steps,qualifiers};
    });
  }
  // Incomplete or nonstandard historical formats retain the source match
  // sequence. A break in the evidence starts a new run, never a fabricated link.
  function historicalStreakTable(data, rounds=[]) {
    if (!isHistoricalStreakQualifier(data) && !rounds.some(r=>r.round_name==='本赛｜胜拔进程')) return null;
    if (groupLadderRule(data)) return null;
    const entries=[], used=new Set();
    for (const round of rounds) {
      const match=/^本赛｜(?:连胜选拔｜|连胜赛)第(\d+)局$/.exec(round.round_name || '');
      const grouped=round.round_name==='本赛｜胜拔进程';
      if (!match && !grouped) continue;
      if (match && (round.matches || []).length!==1) return null;
      const games=(round.matches || []).filter(m=>m.statistics_scope!=='archive_only');
      for(const game of games) entries.push({game,ordinal:match?Number(match[1]):Number(game.draw_order)});
      if(games.length) used.add(round.id);
    }
    entries.sort((a,b)=>a.ordinal-b.ordinal);
    if(!entries.length || entries.some((a,i)=>!Number.isInteger(a.ordinal)||a.ordinal<1||(i&&a.ordinal===entries[i-1].ordinal))) return null;
    const steps=[],games=entries.map(x=>x.game);let previous=null,lastOrder=0,streak=0;
    for(const {game,ordinal} of entries) {
      const pair=participants(game).filter(p=>p?.id),winner=pair.find(p=>p.id===(game.winner_id||game.winner?.id));
      if(pair.length!==2||pair[0].id===pair[1].id||!winner) return null;
      const continued=previous && ordinal===lastOrder+1 && pair.some(p=>p.id===previous.id);
      const incumbent=continued?pair.find(p=>p.id===previous.id):pair[0],challenger=pair.find(p=>p.id!==incumbent.id);
      streak=continued&&winner.id===previous.id?streak+1:1;
      steps.push({game,incumbent,challenger,winner,streak,ordinal,reset:!continued});
      previous=winner;lastOrder=ordinal;
    }
    return {groups:[{label:'连胜逐局记录',games,steps,qualifiers:[]}],roundIds:used};
  }
  function editionFormatChip(data, meta = {}) {
    const formatSummary = String(data?.edition?.format_summary || meta?.format_summary || '').trim();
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
      const hasTeamCountInSummary = formatSummary && /队/.test(formatSummary);
      return [!hasTeamCountInSummary && teamCount && `${teamCount} 队`, `${mainStagePlayers(data).length} 人`,
        formatSummary || data.edition?.finals_type || '团体赛'].filter(Boolean).join(' · ');
    }
    if (formatSummary) {
      const finalsType = String(data?.edition?.finals_type || meta?.finals_type || '').trim();
      const extraFinals = finalsType && !isSingleGameFinal(data, meta) && !formatSummary.includes(finalsType) ? finalsType : '';
      return [formatSummary, extraFinals].filter(Boolean).join(' · ');
    }
    const size = Number(data?.edition?.bracket_size ?? meta?.bracket_size);
    const sizeLabel = Number.isInteger(size) && size > 0 ? `${size} 人` : '';
    const finalsType = String(data?.edition?.finals_type || meta?.finals_type || '').trim();
    const knownFinalsType = finalsType && !/^(?:对阵|番棋|未知|待核|未载|不详|暂无|待定|其他)$/.test(finalsType)
      ? finalsType : '';
    return [sizeLabel, knownFinalsType].filter(Boolean).join(' · ');
  }
  function mainStagePlayers(data) {
    if (!data) return [];
    const byId = new Map();
    const add = p => {
      if (p?.id && !isGroupedPlayerLabel(p) && !byId.has(p.id)) byId.set(p.id, p);
    };
    const team = isTeamCompetition(data);
    if (team) {
      for (const t of data.team_competition?.teams || []) {
        for (const p of t.players || []) add(p);
      }
    }
    const view = roundsForView(data);
    for (const r of [...(view.ladderRounds || []), ...(view.mainRounds || [])]) {
      for (const m of r.matches || []) {
        [...participants(m), m.winner].forEach(add);
        for (const g of m.subgames || []) [...participants(g), g.winner].forEach(add);
      }
    }
    if (!team) {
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
  const PLACEHOLDER_ROUND_RE = /待核|未载|补录|未知|暂存|容器/;
  const isSemifinalRoundName = round => /半决赛|準決賽/.test(round?.round_name || '');
  const PRELIM_REGION_ORDER = ['中国', '日本', '韩国', '中国台湾', '综合预选',
    '欧洲', '北美', '南美', '大洋洲', '东南亚', '非洲', '海外', '预选/复赛', '其他地区'];
  const PRELIM_NAMED_REGION_RE = /^(中国台湾|中[华華][台臺]北|台湾|中国|日本|韩国|东南亚|欧洲|北美|南美|大洋洲|非洲|海外)(?:代表)?[｜|]?((?:第?[一二三123]次)?预选|选拔|予選|[｜|]|$)/;
  const canonicalPrelimRegion = region => /台湾|[台臺]北/.test(region) ? '中国台湾' : region;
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
        round_name: group[0].round_name.replace(/\d+\s*[场局]$/, ''),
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
  const winnerName = /胜者|勝者|胜部|勝部/;
  const loserName = /败者|敗者|败部|敗部/;
  const isLoserRound = r => loserName.test(r.round_name || '');
  const doubleFinalName = /(?:^|[｜|])(?:总决赛|總決賽|资格决定战|資格決定戰|代表决定战|代表決定戰)$/;
  function doubleBranch(round) {
    const name = round.round_name || '';
    const upper = winnerName.test(name), lower = loserName.test(name);
    return upper === lower ? '' : upper ? 'winner' : 'loser';
  }
  const destinationSeats = new Map([
    ['black',['black_player','white_player']], ['white',['white_player','black_player']],
    ['participant_1',['participant_1','participant_2']], ['participant_2',['participant_2','participant_1']],
    ['A',['participant_1','participant_2']], ['B',['participant_2','participant_1']],
  ]);
  // Only a recorded participant can advance. The stored destination/seat
  // describes the winner, never the player's first loss in a double draw.
  function advancementPlayer(source, target, kind) {
    if (!source?.id || !target?.id || source.id === target.id || !['winner','loser'].includes(kind)) return null;
    const winner = source.winner?.id || source.winner_id;
    const pair = participants(source);
    if (!winner || (source.winner_id && source.winner_id !== winner)
        || !pair.some(p => p.id === winner)) return null;
    const player = pair.find(p => p.id && (kind === 'loser' ? p.id !== winner : p.id === winner));
    if (!player || participants(target).filter(p => p.id === player.id).length !== 1) return null;
    if (kind === 'winner' && source.next_match_id) {
      // 番棋节点按系列胜者排座。原始去向和签位须在实际首局上验证。
      if (source.next_match_id !== target.id && target.isSeries) {
        const first = target.subgames?.[0];
        if (!first || first.isSeries || source.next_match_id !== first.id) return null;
        target = first;
        if (participants(target).filter(p => p.id === player.id).length !== 1) return null;
      }
      if (source.next_match_id !== target.id) return null;
      // The published draw order can coexist with colours assigned later.
      // Participant one is not necessarily Black.
      if (source.next_slot) {
        const fields = destinationSeats.get(source.next_slot);
        if (!fields) return null;
        const [field,other] = fields;
        if ([target[field]?.id, target[field+'_id']].some(id => id && id !== winner)
            || [target[other]?.id, target[other+'_id']].includes(winner)) return null;
      }
    }
    const a = prelimDateInterval(source.date), b = prelimDateInterval(target.date);
    return a && b && a[0] > b[1] ? null : player;
  }
  // Classify display nodes, including group stages where winners and losers
  // share a column. Unknown later stages converge without inventing a branch.
  function doubleEliminationLanes(rounds, edges) {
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
        else if (doubleBranch(round)) lane = doubleBranch(round);
        else if (doubleFinalName.test(name)) lane = 'final';
        else if ((grouped && /双败|雙敗/.test(name)) || (winnerName.test(name) && loserName.test(name))) {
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
  // Published three-player groups: opener winner has a bye to the last
  // group game; opener loser challenges the third seed. Both players in the
  // last game qualify, in winner/loser order. Require explicit feeds and the
  // published cross-group knockout field; never reinterpret a round robin.
  function extractThreePlayerGroupQualification(rounds, data) {
    const label = /^本赛[｜|]([A-H]\d*)组[｜|]三人小组赛第([123])轮$/;
    const buckets = new Map();
    let end = 0;
    for (const round of rounds || []) {
      const hit = label.exec(String(round.round_name || ''));
      if (!hit) break;
      if (round.matches?.length !== 1) return null;
      const [, key, step] = hit;
      if (!buckets.has(key)) buckets.set(key, new Map());
      const group = buckets.get(key);
      if (group.has(Number(step))) return null;
      group.set(Number(step), round.matches[0]); end++;
    }
    if (buckets.size < 2 || end !== 3 * buckets.size || rounds.slice(end).some(r => label.test(r.round_name || ''))) return null;
    const knockoutRounds = rounds.slice(end);
    const firstKo = knockoutRounds[0]?.matches || [];
    if (firstKo.length !== buckets.size) return null;
    const allPlayers = new Set(), qualifierOriginMap = Object.create(null), groups = [];
    const ids = m => participants(m).map(p => p?.id).filter(Boolean);
    const winner = m => m?.winner?.id || m?.winner_id || '';
    const coherent = m => ['winner','black_player','white_player','participant_1','participant_2'].every(k => !m[k]?.id || !m[k+'_id'] || m[k].id === m[k+'_id']);
    const feed = (a,b) => {
      const slot = a.next_slot, field = {black:'black_player',white:'white_player',participant_1:'participant_1',participant_2:'participant_2'}[slot];
      return field && a.next_match_id === b.id && winner(a) === (b[field]?.id || b[field+'_id']);
    };
    for (const [key, games] of buckets) {
      const a = games.get(1), b = games.get(2), c = games.get(3);
      if (!a || !b || !c || [a,b,c].some(m => !coherent(m) || new Set(ids(m)).size !== 2 || !ids(m).includes(winner(m)))) return null;
      const firstLoser = ids(a).find(id => id !== winner(a));
      const thirdSeed = ids(b).find(id => id !== firstLoser);
      if (!ids(b).includes(firstLoser) || !thirdSeed || ids(a).includes(thirdSeed) ||
          winner(a) === winner(b) || !ids(c).includes(winner(a)) || !ids(c).includes(winner(b)) ||
          !feed(a,c) || !feed(b,c)) return null;
      const entrants = [...ids(a), thirdSeed];
      if (entrants.some(id => allPlayers.has(id))) return null;
      entrants.forEach(id => allPlayers.add(id));
      const first = participants(c).find(p => p?.id === winner(c));
      const second = participants(c).find(p => p?.id && p.id !== winner(c));
      if (!first || !second) return null;
      const qualifiers = [{player:first,seed:1,tag:`${key}1`},{player:second,seed:2,tag:`${key}2`}];
      const target = firstKo.filter(m => ids(m).includes(first.id));
      if (target.length !== 1 || !feed(c,target[0])) return null;
      qualifiers.forEach(q => qualifierOriginMap[q.player.id] = {groupKey:key,groupLabel:`${key}组`,seed:q.seed,tag:q.tag});
      groups.push({key,label:`${key}组`,first:[a],losers:b,winners:null,decider:c,extraGames:[],qualifiers,format:'three_player'});
    }
    const seen = new Set();
    for (const m of firstKo) {
      const p = ids(m), tags = p.map(id => qualifierOriginMap[id]);
      if (!coherent(m) || p.length !== 2 || tags.some(q => !q) || tags[0].groupKey === tags[1].groupKey ||
          tags[0].seed === tags[1].seed || p.some(id => seen.has(id))) return null;
      p.forEach(id => seen.add(id));
    }
    if (seen.size !== 2 * groups.length) return null;
    groups.sort((a,b)=>String(a.key).localeCompare(String(b.key),'en',{numeric:true}));
    const groupRounds = rounds.slice(0,end), allMatches = groupRounds.flatMap(r=>r.matches), dates = allMatches.map(m=>dateKey(m.date)).filter(Boolean).sort();
    return {title:`${allPlayers.size}人小组晋级赛`,dateRange:dates.length?(dates[0]===dates.at(-1)?dates[0]:`${dates[0]} ～ ${dates.at(-1)}`):'',groups,groupRounds,knockoutRounds,matchIds:new Set(allMatches.map(m=>m.id)),totalGames:allMatches.length,qualifierOriginMap,data,format:'three_player'};
  }
  function extractGroupDoubleElimination(rounds, data) {
    const threePlayer = extractThreePlayerGroupQualification(rounds, data);
    if (threePlayer) return threePlayer;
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
      const region = PRELIM_NAMED_REGION_RE.exec(bare);
      return region ? canonicalPrelimRegion(region[1]) : '预选/复赛';
    }
    if (/^(?:统合|综合)预选(?:赛)?$/.test(name)) return '综合预选';
    const m = /预选赛（([^）]+)）/.exec(name);
    if (!m) return '其他地区';
    const word = canonicalPrelimRegion(regionDisplayText(m[1]));
    if (word === '统合' || word === '综合') return '综合预选';
    return PRELIM_REGION_ORDER.includes(word) ? word : '其他地区';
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
    if (last === '初赛组' || last === '复赛组') return last;
    // 日本分阶段选拔中，各次预选从第1组重新编号，阶段属于组名。
    if (/^(?:[一二三]次预选·(?:东京本院|大阪|中部|关西·中部·关西棋院)|三次预选合流|最终预选)第\d+组$/.test(last)) return last;
    if (!last) return null;
    const parenthetical = PRELIM_GROUP_PARENTHETICAL.exec(last);
    let label = parenthetical?.[1] || last.replace(PRELIM_GROUP_TAIL, '').replace(/(?:预选|予選|本战)$/, '').trim();
    if (!label) return null;
    // 赛事名常与组别连写（「农心辛拉面杯…预选D组」「预选赛40以上组」），
    // 取最后一个预选类词之后的组别名；不保留「赛」这类残留字。
    let cut = -1;
    for (const word of PRELIM_GROUP_WORDS) cut = Math.max(cut, label.lastIndexOf(word));
    if (cut >= 0) label = label.slice(cut);
    label = label.replace(/^(?:预选赛|预选|预赛|予選|初赛|复赛)赛?[\s·]*/, '').replace(/组组$/, '组').trim();
    if (!label.endsWith('组') || label === '小组' || PRELIM_LANE_GROUP_SEG.test(label) || label.length > 12) return null;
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
      // 同一天同一出线组可能并列两个轮次，日期是轮次说明。
      if (i > 1 && /^\d{1,2}月\d{1,2}日（第\d+(?:、\d+)+轮）$/.test(seg)) continue;
      const candidate = prelimGroupLabelFromSegment(seg);
      if (candidate) return candidate;
      if (i > 1 && parts[i - 1].endsWith('晋级组') && /^(?:[一二三]次预选|最终预选第\d+轮)$/.test(seg)) continue;
      if (!PRELIM_PURE_STAGE_SEG.test(seg)) return null;
    }
    return null;
  }
  // 列表和晋级树共用组内轮名。组名可以在轮次前，也可以是末尾括注。
  function prelimRoundName(round, groupLabel) {
    const label = core.hideRoundParticipantCount(String(round?.round_name || '').replace('（统合）', ''));
    if (!groupLabel) return label;
    const suffix = PRELIM_GROUP_PARENTHETICAL.exec(label);
    if (suffix?.[1] === groupLabel) {
      // 保留「初选第1轮」「决选8强」等完整轮名及组名以外的括注。
      return label.slice(0, suffix.index).split(/[｜|]/).at(-1).trim() || label;
    }
    const index = label.indexOf(groupLabel);
    if (index < 0) return label;
    const tail = label.slice(index + groupLabel.length).replace(/^\s*[｜|]\s*/, '').trim();
    return tail && !/^[）)]/.test(tail) ? tail : label;
  }
  function prelimRoundListLabel(round, groupLabel, tournamentId, editionId) {
    const name = prelimRoundName(round, groupLabel);
    if (groupLabel && /^(?:决赛|決勝)$/.test(name)) return '资格决定战';
    // 单独格式化「8强」「半决赛」等组内标题时，不带通用格式化器补出的「本赛」。
    const format = groupLabel ? roundDisplayName : core.roundLabelForDisplay;
    return format({...round, round_name: name}, tournamentId, editionId);
  }
  // 同组的简写可能省略赛区。仅在全名也相同、原名写法不同时共用标题，
  // 仍逐轮保留日期、对局顺序和编辑入口，不改变原签和晋级关系。
  function prelimListSections(group, tournamentId, editionId) {
    const phase = !group.label && group.key?.split('::')[1];
    const entries = group.rounds.map(round => ({
      round, label: prelimRoundListLabel(round, group.label || phase, tournamentId, editionId),
    }));
    const names = new Map();
    for (const entry of entries) {
      const {round, label} = entry;
      if (!names.has(label)) names.set(label, {raw:new Set(), full:new Set()});
      names.get(label).raw.add(round.source_round_name || round.round_name);
      entry.full = core.roundLabelForDisplay(round, tournamentId, editionId);
      names.get(label).full.add(entry.full);
    }
    const sections = [], aliases = new Map();
    for (const {round, label, full} of entries) {
      const variants = names.get(label);
      if (variants.raw.size === 1) {
        sections.push({label, rounds:[round]});
        continue;
      }
      if (!aliases.has(full)) {
        const section = {label:variants.full.size > 1 ? full : label, rounds:[]};
        sections.push(section);
        aliases.set(full, section);
      }
      aliases.get(full).rounds.push(round);
    }
    if (sections.every(s => /^第\d+轮$/.test(s.label))) {
      sections.sort((a,b) => groupCollator.compare(a.label, b.label));
    }
    return sections;
  }
  function prelimRoundTailLabel(round, groupLabel) {
    const label = prelimRoundName(round, groupLabel)
      .replace(PRELIM_STAGE_PREFIX, '').replace(/^(?:综合预选|统合预选)\s*[｜|]\s*/, '').trim();
    return label || roundDisplayName(round);
  }
  // A source-indexed draw can show confirmed byes in any stage, without
  // inventing empty matches. Accept only a complete explicit binary tree:
  // numbered original slots must agree at every edge, and a skipped ancestor
  // slot must actually be empty. The winner and stored target slot are
  // mandatory, including no-colour games. Otherwise retain the strict rule.
  // null means unverified. A verified draw with no cross-round edges returns
  // an empty array and can still establish later entry in the upper bracket.
  function indexedPrelimDraw(rounds) {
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
    return skip.map(([a,b,i,,j]) => [a,b,i,feeds.get(b).size,j]);
  }
  // 第21届富士通杯东京本院第9组，原签第56格与逐局表的对手不同。
  // 仅展示断点两侧已核对的部分，春山勇两次出现之间不画线、不补轮空。
  function fujitsu21TokyoGap(rounds, data) {
    if (data?.edition?.id !== 'fujitsu_21' || rounds.length !== 6 ||
        rounds[0].id !== 'fujitsu_21_jp_29909') return null;
    const before = rounds[2].matches.find(m => m.id === 'bw_m_306258');
    const after = rounds[4].matches.find(m => m.id === 'bw_m_305436');
    const player = before?.winner?.id || before?.winner_id;
    if (!before || !after || before.next_match_id || before.next_slot ||
        player !== 'pro_5af0fbe845e27be4' || !hasPlayer(after, {id: player})) return null;
    const matches = rounds.flatMap(r => r.matches);
    if (matches.length !== 11 || matches.some(m => m.id === 'bw_m_306222' || m.next_match_id === after.id) ||
        matches.filter(m => m.next_match_id === before.id).length !== 2) return null;
    return before.id;
  }
  // 第18届关西第3组，两份原表的胜者和下轮对手分别为北野亮、古家正大。
  // 只允许这个孤立断点，另一席和前后轮必须仍由已核实的对局供给。
  function fujitsu18KansaiGap(rounds, data) {
    if (data?.edition?.id !== 'fujitsu_18' || rounds.length !== 6 ||
        rounds[0].id !== 'fujitsu_18_jp_28969') return null;
    const before = rounds[1].matches.find(m => m.id === 'bw_m_270217');
    const after = rounds[2].matches.find(m => m.id === 'bw_m_269281');
    const player = before?.winner?.id || before?.winner_id;
    if (!before || !after || before.next_match_id || before.next_slot ||
        player !== 'pro_96f332d264bbea2a' || !hasPlayer(after, {id: player})) return null;
    const matches = rounds.flatMap(r => r.matches);
    const other = matches.filter(m => m.next_match_id === after.id);
    const incoming = matches.filter(m => m.next_match_id === before.id);
    if (matches.length !== 13 || other.length !== 1 || other[0].id !== 'bw_m_270215' ||
        other[0].next_slot !== 'black' || incoming.length !== 1 || incoming[0].id !== 'bw_m_270206' ||
        after.next_match_id !== 'bw_m_269311') return null;
    return before.id;
  }
  // 第16届富士通杯日本二次预选，日方原格写入了未参加该局的棋手。
  // 逐局表能确认双方实际参赛，但三处跨格关系存疑，只展示其余明确的连线。
  const FUJITSU16_GAPS = {
    fujitsu_16_jp_26899: [0, 'bw_m_249814', 'bw_m_249819', 'pro_15ef61a700257aa6'],
    fujitsu_16_jp_25959: [0, 'bw_m_249744', 'bw_m_249761', 'pro_a1cad24597a465b7'],
    fujitsu_16_jp_24989: [1, 'bw_m_249753', 'bw_m_249185', 'nakano_hironari'],
  };
  function fujitsu16JapanGap(rounds, data) {
    if (data?.edition?.id !== 'fujitsu_16' || rounds.length !== 3) return null;
    const gap = FUJITSU16_GAPS[rounds[0].id];
    if (!Array.isArray(gap)) return null;
    const [i, from, to, player] = gap;
    const a = rounds[i].matches.find(m => m.id === from);
    const b = rounds[i+1].matches.find(m => m.id === to);
    if (!a || !b || a.next_match_id || a.next_slot || (a.winner?.id || a.winner_id) !== player
        || !hasPlayer(a, {id: player}) || !hasPlayer(b, {id: player})
        || a.date !== '2002-09-23' || b.date !== (i ? '2002-10-07' : '2002-09-23')) return null;
    return from;
  }
  function buildPrelimGroupTree(rawRounds, groupLabel, {allowStaggeredFeed = false, showOpeningReplays = false, verifiedByeFeed = null, data = null} = {}) {
    if (rawRounds.length < 2) return null;
    if (rawRounds.some(round => !(round?.matches || []).length)) return null;
    const lastRound = rawRounds[rawRounds.length - 1];
    if ((lastRound.matches || []).length !== 1) return null;
    const separateEnd = fujitsu21TokyoGap(rawRounds, data) || fujitsu18KansaiGap(rawRounds, data)
      || fujitsu16JapanGap(rawRounds, data);

    // STICK's five-player qualifying groups have two opening games. One
    // winner goes to the intermediate game, the other directly to the final.
    // Preserve the recorded round numbers and require the real slot and date.
    const staggered = allowStaggeredFeed && rawRounds.length === 3
      && rawRounds[0].matches.length === 2 && rawRounds[1].matches.length === 1;
    const indexedBye = !verifiedByeFeed && !staggered ? indexedPrelimDraw(rawRounds) : null;
    if (indexedBye?.length) verifiedByeFeed = indexedBye;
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
          if (match.id === separateEnd) continue;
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
        if (staggered || verifiedByeFeed || separateEnd) {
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
        const winnerObj = winId && advancementPlayer(match, target, 'winner');
        if (winId && !winnerObj) return null;
        const seat = winId || match.next_slot;
        if (seat) {
          const key = target.id + ':entrant:' + seat;
          if (occupiedSlots.has(key)) return null;
          occupiedSlots.add(key);
        }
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
      ...(indexedBye?.length ? {indexed_prelim_bye: true} : {}),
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
      qualifier: finalMatch?.winner?.id && separateEnd !== 'bw_m_249753' ? finalMatch.winner : null,
      allExplicit: true,
    };
  }
  // Complete named double-elimination qualifiers may have several exits.
  // Reuse the standard two-lane graph, but only when the explicit winner links
  // and first-loss transfers fill every subsequent recorded seat exactly once.
  // Full double-elimination qualifier ending in one or more explicitly recorded
  // finals, including crossed parallel group winners and losers. The opening winners lane may be sparse because of source-confirmed
  // seed byes; every subsequent seat and first loss must be fully accounted for.
  // Historical draw sheets sometimes give only a month. That interval is valid
  // evidence for a stage-ordered route, but never a fabricated day. Reject only
  // when the earliest possible source date is later than the latest target date.
  function prelimDateInterval(value) {
    const exact = dateKey(value);
    if (exact) return [exact, exact];
    const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(value || '').trim());
    if (!month) return null;
    return [month[0] + '-01', month[0] + '-31'];
  }
  function prelimRouteDateConflict(from, to) {
    const a = prelimDateInterval(from), b = prelimDateInterval(to);
    return !a || !b || a[0] > b[1];
  }
  function completeDoubleFinalPrelimTree(rawRounds, groupLabel, data) {
    const finalRound = rawRounds.at(-1);
    const finalCount = finalRound?.matches?.length || 0;
    if (!finalCount || !doubleFinalName.test(finalRound.round_name || '')) return null;
    const lane = r => doubleBranch(r) || (r === finalRound ? 'final' : '');
    const winners = rawRounds.filter(r=>lane(r)==='winner'), losers = rawRounds.filter(r=>lane(r)==='loser');
    if (winners.length<2 || !losers.length || rawRounds[0]!==winners[0] ||
        !rawRounds.every(r=>lane(r)&&r.matches?.length) || winners.at(-1).matches.length!==finalCount || losers.at(-1).matches.length!==finalCount) return null;
    const slots = finalCount * 2 ** (winners.length-1), opening = winners[0].matches;
    if (opening.length>slots || winners.slice(1).some((r,i)=>r.matches.length!==finalCount*2**(winners.length-i-2))) return null;
    const nodes=new Map(), incoming=new Map(), outgoing=new Map(), entrants=new Set();
    const parts=m=>participants(m).map(p=>p.id).filter(Boolean);
    const win=m=>m.winner?.id || m.winner_id;
    for (const [index,r] of rawRounds.entries()) for (const m of r.matches) {
      const ps=parts(m), w=win(m);
      if (!m.id || nodes.has(m.id)||new Set(ps).size!==2||!ps.includes(w)||!prelimDateInterval(m.date)) return null;
      nodes.set(m.id,{m,r,index,ps,w});
    }
    const edges=edgesForView(data || {edition:{},tournament:{}},{mainRounds:rawRounds,individualPrelim:true});
    for (const e of edges) {
      const a=nodes.get(e.sourceId),b=nodes.get(e.targetId);
      if (!a||!b||a.index>=b.index||prelimRouteDateConflict(a.m.date,b.m.date)) return null;
      const aLane=lane(a.r),bLane=lane(b.r),isWin=e.kind==='winner',player=isWin?a.w:a.ps.find(id=>id!==a.w);
      if (!b.ps.includes(player)) return null;
      if (isWin) {
        const end = a.r === winners.at(-1) || a.r === losers.at(-1);
        const f={black:'black_player',white:'white_player',participant_1:'participant_1',participant_2:'participant_2'}[a.m.next_slot];
        if (!f || a.m.next_match_id!==b.m.id || (b.m[f]?.id || b.m[f+'_id'])!==player || (end ? bLane!=='final' : bLane!==aLane)) return null;
      } else if (e.kind!=='loser'||aLane!=='winner'||bLane!=='loser') return null;
      const key=b.m.id+':'+player;
      if (incoming.has(key)) return null;
      incoming.set(key,e);
      if (!outgoing.has(a.m.id)) outgoing.set(a.m.id,[]);
      outgoing.get(a.m.id).push(e.kind);
    }
    for (const [i,r] of winners.entries()) {
      const placed=new Set(), limit=finalCount*2**(winners.length-i-1);
      for (const m of r.matches) {
        const pos=m.draw_order;
        if (!Number.isInteger(pos)||pos<1||pos>limit||placed.has(pos)) return null;
        placed.add(pos);
        if (i<winners.length-1) {
          const dst=nodes.get(m.next_match_id);
          if (dst?.r!==winners[i+1]||dst.m.draw_order!==Math.floor((pos-1)/2)+1) return null;
        }
        for (const pid of parts(m)) {
          if (!incoming.has(m.id+':'+pid)) {
            if (i>1 || entrants.has(pid)) return null;
            entrants.add(pid);
          } else if (!entrants.has(pid)) return null;
        }
      }
    }
    if (entrants.size!==winners.reduce((n,r)=>n+r.matches.length,0)+finalCount || entrants.size!==slots+opening.length) return null;
    for (const {m,r,ps} of nodes.values()) {
      const l=lane(r), out=outgoing.get(m.id)||[];
      if (!ps.every(id=>entrants.has(id)) || (l!=='winner'&&!ps.every(id=>incoming.has(m.id+':'+id)))) return null;
      if (out.filter(k=>k==='winner').length!==Number(l!=='final') || out.filter(k=>k==='loser').length!==Number(l==='winner')) return null;
      if (l==='final' && m.next_match_id) return null;
    }
    for (const f of finalRound.matches) {
      const feeds=parts(f).map(pid=>incoming.get(f.id+':'+pid));
      if (feeds.some(e=>!e)||new Set(feeds.map(e=>lane(nodes.get(e.sourceId).r))).size!==2) return null;
    }
    const qualifiers=finalRound.matches.map(f=>participants(f).find(p=>p.id===win(f)));
    if (qualifiers.some(q=>!q)||new Set(qualifiers.map(q=>q.id)).size!==finalCount) return null;
    const qualifier=finalCount===1?qualifiers[0]:null;
    return {rounds:rawRounds.map(r=>({...r,source_round_name:r.source_round_name||r.round_name,round_name:prelimRoundTailLabel(r,groupLabel)})),edges,qualifier,doublePrelim:true,allExplicit:true};
  }
  function completeDoublePrelimTree(rawRounds, groupLabel, data) {
    const finalTree = completeDoubleFinalPrelimTree(rawRounds, groupLabel, data);
    if (finalTree) return finalTree;
    const laneOf = doubleBranch;
    if (rawRounds.length < 3 || !rawRounds.every(r => laneOf(r) && r.matches?.length)
        || !rawRounds.some(r => laneOf(r) === 'winner') || !rawRounds.some(r => laneOf(r) === 'loser')) return null;
    const upper = rawRounds.filter(r => laneOf(r) === 'winner');
    const first = upper[0];
    const indexed = indexedPrelimDraw(upper) !== null;
    const last = new Map(['winner','loser'].map(lane => [lane, rawRounds.filter(r => laneOf(r) === lane).at(-1)]));
    if (rawRounds[0] !== first) return null;
    const nodes = new Map(), entrants = new Set(), occupied = new Set(), exits = new Set();
    for (const [index, round] of rawRounds.entries()) for (const match of round.matches) {
      const players = participants(match).map(p => p.id), winner = match.winner?.id || match.winner_id;
      if (!match.id || nodes.has(match.id) || players.length !== 2 || !players.every(Boolean)
          || players[0] === players[1] || !players.includes(winner) || !prelimDateInterval(match.date)) return null;
      // 首届中环杯台湾选拔，周可平与林至涵直接从胜部第二轮相遇（棋院第27号签表）。
      const direct = data?.edition?.id === 'world_cmc_01' && match.id === 'world_cmc_01_tw_w202'
        && index === 1 && laneOf(round) === 'winner' && players[0] === 'hist_tw_zhou_keping_19670719'
        && players[1] === 'lin_zhihan' && winner === players[0];
      // With a verified upper draw, an empty opening slot may have a seed
      // opposite a winner or two new players paired in the second round.
      const entering = round === first || direct ? players
        : indexed && round === upper[1] ? players.filter(id => !entrants.has(id)) : [];
      for (const id of entering) { if (entrants.has(id)) return null; entrants.add(id); }
      nodes.set(match.id, {match, round, index, players, winner, entering});
    }
    const edges = edgesForView(data || {edition: {}, tournament: {}}, {mainRounds: rawRounds, individualPrelim: true});
    const bySource = new Map();
    for (const edge of edges) {
      const source = nodes.get(edge.sourceId), target = nodes.get(edge.targetId);
      if (!source || !target || source.index >= target.index || prelimRouteDateConflict(source.match.date,target.match.date)) return null;
      const isWin = edge.kind === 'winner', player = isWin ? source.winner : source.players.find(id => id !== source.winner);
      const key = target.match.id + ':' + player;
      if (!target.players.includes(player) || occupied.has(key)
          || (isWin ? laneOf(source.round) !== laneOf(target.round) || source.match.next_match_id !== target.match.id
            : edge.kind !== 'loser' || laneOf(source.round) !== 'winner' || laneOf(target.round) !== 'loser')) return null;
      occupied.add(key);
      if (!bySource.has(source.match.id)) bySource.set(source.match.id, []);
      bySource.get(source.match.id).push(edge.kind);
    }
    for (const {match, round, players, winner, entering} of nodes.values()) {
      if (!players.every(id => entrants.has(id) && (entering.includes(id) !== occupied.has(match.id + ':' + id)))) return null;
      const terminal = round === last.get(laneOf(round)), outgoing = bySource.get(match.id) || [];
      if (outgoing.filter(kind => kind === 'winner').length !== Number(!terminal)
          || outgoing.filter(kind => kind === 'loser').length !== Number(laneOf(round) === 'winner')) return null;
      if (terminal) {
        if (data?.edition?.id==='kr_mediheal_millennium_women_01') {
          if (!match.next_match_id || !match.next_slot || nodes.has(match.next_match_id)) return null;
        } else if (match.next_match_id) return null;
        if (exits.has(winner)) return null;
        exits.add(winner);
      }
    }
    return {rounds: rawRounds.map(round => ({...round, source_round_name: round.source_round_name || round.round_name,
      round_name: prelimRoundTailLabel(round, groupLabel)})), edges, qualifier: null, doublePrelim: true, allExplicit: true};
  }
  function prelimGroupTree(group, opts = {}) {
    if (group?.listOnly) return null;
    if (group?.indexedPool) return indexedPoolTree(group, opts.data);
    if (group.doublePool || opts.data?.edition?.id==='kr_kimin_2023') return koreanDoublePoolTree(group);
    const rawRounds = group?.rounds || [];
    const double = completeDoublePrelimTree(rawRounds, group?.label, opts.data);
    if (double) return double;
    if (opts.data?.edition?.id==='kr_mediheal_millennium_women_01') return null;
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
    // 台湾棋院第7届应氏杯初、决赛原签。王元均从初赛第一场直入决赛阶段第六席。
    ing_07_tpe_selection_verified_1: [
      ['ing_07_tw_selector_verified_3','ing_07_tw_selector_verified_9',0,1],
    ],
    // 第6届农心杯韩选。两位首轮胜者下一次实到第三轮，未见第二轮记录，原因不明。
    nongshim_06_auto_pre_090: [['bw_m_272196', 'bw_m_270704', 0, 2, 2]],
    nongshim_06_kr_4_1: [['bw_m_271500', 'bw_m_271109', 0, 2, 2]],
    // 第3届丰田杯中部总本部第3组。日本棋院原表第147行跨第14、15列，接第146行第16列。
    toyota_03_jp_27969: [['bw_m_280690', 'bw_m_279852', 1, 1, 3]],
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
  function regionalQualifyingTrees(data, groups, {explicitOnly = false} = {}) {
    const main = new Set(visibleRounds(data).filter(r => !isPrelimRound(r))
      .flatMap(r => r.matches.flatMap(m => participants(m).map(p => p.id))));
    const pools = new Map(), used = new Set(), trees = [];
    for (const group of groups) {
      if (group.tree || (data.edition.id === 'world_cmc_01' && group.label !== '初赛组')) continue;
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
            if (explicitOnly) {
              const slot = a.match.next_slot;
              const key = ['black','white'].includes(slot) ? slot + '_player_id' : slot + '_id';
              if (!slot || b.match[key] !== id) continue;
            }
          } else {
            if (explicitOnly) continue;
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
        // 第3届正官庄杯韩选仅左、中两路各有一局第二轮。按原轮次分列，
        // 避免按距离决胜局的层数将其他首轮对局挪到第二轮。
        const originalStages = ['zhengguanzhuang_01','zhengguanzhuang_02','zhengguanzhuang_03'].includes(data.edition.id) && region === '韩国';
        const stages = originalStages
          ? [...new Set(nodes.map(n => n.step))].sort((a,b) => a-b).map(step =>
              nodes.filter(n => n.step === step).sort((a,b) => a.match.draw_order-b.match.draw_order))
          : levels.reverse();
        const rounds = stages.map((level, i) => {
          const dates = [...new Set(level.map(n => n.day))].sort();
          const names = [...new Set(level.map(n => n.caption))];
          return {id: root.match.id + '_stage_' + i, round_order: i + 1, source_rounds: [...new Set(level.map(n => n.round))],
            round_name: names.length === 1 && /轮|场|强|决赛/.test(names[0]) ? names[0] : '第' + (i + 1) + '轮',
            date_range: dates.join(' / '), matches: level.map(n => n.target
              ? {...n.match, next_match_id: n.target.match.id} : n.match)};
        });
        let verifiedByeFeed = null;
        if (originalStages && rounds.length === 4) {
          const pairs = {
            pro_m_0929729532bda95f: [[270055,269963],[270054,269962],[270053,269962]],
            pro_m_8730a68b7f9c666e: [[270051,269967],[270050,269966],[270049,269966]]
          }[root.match.id];
          if (!pairs) continue;
          verifiedByeFeed = pairs.map(([from,to]) => ['bw_m_'+from,'bw_m_'+to,0,2]);
        }
        const tree = buildPrelimGroupTree(rounds, label, {verifiedByeFeed});
        if (!tree) continue;
        tree.allExplicit = nodes.every(n => !n.target || n.match.next_match_id);
        // 农心杯韩选出线者另有断开的早期分支，只有资格决定战能标出线。
        const earlierBranch = ['nongshim_01','nongshim_02','nongshim_03','nongshim_04'].includes(data.edition.id) && region === '韩国'
          && !root.round.round_name.includes('资格决定战');
        if (!main.has(root.win) || earlierBranch) tree.qualifier = null;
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
          title: data.edition.id === 'world_cmc_01' && label === '初赛组'
            ? [title, label, root.match.id.endsWith('_p501') ? '决胜分支' : branch + '前两轮'].join(' · ')
            : data.edition.id === 'toyota_02' && label === '东京本院第4组'
              ? [title, label, branch + '分支'].join(' · ')
            : region === '北美选拔' ? title : [title, label || (tree.qualifier ? branch + '晋级组' : branch + '分支')].join(' · '), tree});
        for (const n of nodes) used.add(n.match.id);
      }
    }
    if (['zhengguanzhuang_01','zhengguanzhuang_02','zhengguanzhuang_03'].includes(data.edition.id)) {
      trees.sort((a,b) => a.rounds[0].matches[0].draw_order-b.rounds[0].matches[0].draw_order);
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
      if (!group.tree || group.tree.doublePrelim || paths.some(([path, tail]) => /循环|双败|胜者组|败者组|瑞士|积分编排|加赛|重赛/.test(path + tail))) continue;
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

  // 第27届亚洲杯中国选拔。第一阶段四人入围，第二阶段两路各出一人。
  // 跨阶段去向仍在来源记录上，绘制单个阶段时只取本阶段内部的边。
  function asiaTvChinaTree(group, data) {
    const first = group.key === '中国::第一阶段::';
    if (!first && group.key !== '中国::第二阶段::') return null;
    const rounds = group.rounds;
    const counts = first ? [16,8,4] : [8,4,4,2,4,1,3,2,1];
    if (rounds.length !== counts.length || !rounds.every((r,i) => r.matches.length === counts[i])) return null;
    const target = new Map(visibleRounds(data).flatMap(r => r.matches.map(m => [m.id,{r,m}])));
    const slots = {black:'black_player', white:'white_player', participant_1:'participant_1', participant_2:'participant_2'};
    const seen = new Set(), exits = new Set();
    for (const [i,r] of rounds.entries()) for (const m of r.matches) {
      const p = participants(m).map(v=>v.id), w = m.winner?.id || m.winner_id;
      const next = target.get(m.next_match_id), key = slots[m.next_slot];
      const seat = next?.m.id + ':' + w;
      if (!m.id || !w || !p.includes(w) || new Set(p).size !== 2 || !key || !next || seen.has(seat)
          || (next.m[key]?.id || next.m[key+'_id']) !== w || !prelimDateInterval(m.date)
          || prelimRouteDateConflict(m.date,next.m.date)) return null;
      seen.add(seat);
      if (first && i < 2) {
        if (next.r.id !== rounds[i+1].id) return null;
      } else if (first || i === 5 || i === 8) {
        if (first ? !/第二阶段｜胜者组｜第1轮$/.test(next.r.round_name)
                  : isPrelimRound(next.r) || next.r.round_order !== 1) return null;
        exits.add(w);
      }
    }
    const opening = rounds[0].matches.flatMap(m => participants(m).map(p=>p.id));
    if (new Set(opening).size !== counts[0]*2 || exits.size !== (first ? 4 : 2)) return null;
    const display = rounds.map((r,i) => ({...r, source_round_name:r.round_name,
      round_name:r.round_name.replace(/^.*?阶段｜/,''),
      matches:!first && (i===5 || i===8)
        ? r.matches.map(m => ({...m, next_match_id:null, next_slot:null})) : r.matches}));
    if (!first) return completeDoublePrelimTree(display, group.label, data);
    const edges = edgesForView(data,{mainRounds:display,individualPrelim:true});
    if (edges.length !== 24 || !edges.every(e=>e.kind==='winner')) return null;
    return {rounds:display,edges,qualifier:null,allExplicit:true};
  }
  const occupant = (game, slot) => {
    const side = {black:'black_player', white:'white_player',
      participant_1:'participant_1', participant_2:'participant_2'}[slot];
    return side && (game?.[side]?.id || game?.[side+'_id']);
  };

  // The sources give the main draw positions, but not original pool names.
  // Read only recorded links. Never infer an intervening game from a name.
  function treesByMainDraw(data, groups) {
    const tongyang = data.edition?.id === 'kr_tongyang_02';
    if (!tongyang && data.edition?.id !== 'kr_nosacho_15') return null;
    const group = groups[0];
    const sizes = tongyang ? [10,8,14,10,20,10] : [3,3,1];
    if (groups.length!==1 || group.tree || group.rounds.length!==sizes.length ||
        group.rounds.some((r,i)=>r.matches.length!==sizes[i])) return null;
    const first = visibleRounds(data).filter(r=>r.round_name==='本赛｜32强').flatMap(r=>r.matches);
    const seats = tongyang ? [4,5,8,12,20,22,24,25,27,32] : [1,16,27];
    const main = new Map(first.map(m=>[m.id,m]));
    if (main.size!==16 || first.length!==16 || new Set(first.map(m=>m.draw_order)).size!==16 ||
        first.some(m=>!Number.isInteger(m.draw_order)||m.draw_order<1||m.draw_order>16)) return null;
    const nodes=new Map(), used=new Set(), claimed=new Set(), exits=[];
    const partial=[];
    group.rounds.forEach((r,i)=>r.matches.forEach(m=>nodes.set(m.id,{m,i,incoming:[]})));
    if (nodes.size!==group.games) return null;
    for (const node of nodes.values()) {
      const {m,i}=node;
      const winner=m.winner?.id || m.winner_id;
      const ids=participants(m).map(x=>x.id);
      if (!m.id || !winner || !ids[0] || !ids[1] || ids[0]===ids[1] || !ids.includes(winner)) return null;
      if (!tongyang && i===2) {
        if (m.next_match_id || m.next_slot || group.rounds[i].round_name!=='预选｜首日入围轮') return null;
        partial.push(m);
        continue;
      }
      const next=nodes.get(m.next_match_id), target=next?.m || main.get(m.next_match_id);
      const key=m.next_match_id+'::'+winner;
      if (!target || !dateKey(m.date) || !dateKey(target.date) || dateKey(m.date)>dateKey(target.date)
          || occupant(target,m.next_slot)!==winner || claimed.has(key)) return null;
      claimed.add(key);
      if (next) {
        if (next.i!==i+1 || next.incoming.length>=2 || (!tongyang && next.i===2)) return null;
        next.incoming.push(node);
      } else {
        if (i!==(tongyang?5:1) || exits.some(x=>x.draw===target.draw_order)) return null;
        const seat=seats.find(n=>Math.ceil(n/2)===target.draw_order);
        if (!seat) return null;
        exits.push({root:node,draw:target.draw_order,seat});
      }
    }
    if (exits.length!==seats.length) return null;
    const result=[];
    for (const {root,seat} of exits.sort((a,b)=>a.seat-b.seat)) {
      const ids=new Set(), stack=[root];
      while (stack.length) {
        const n=stack.pop();
        if (used.has(n.m.id)) return null;
        ids.add(n.m.id);
        used.add(n.m.id);
        stack.push(...n.incoming);
      }
      const rounds=group.rounds.map(r=>({...r,source_round_id:r.id,id:r.id+'__seat'+seat,
        matches:r.matches.filter(m=>ids.has(m.id))})).filter(r=>r.matches.length);
      const tree=buildPrelimGroupTree(rounds,group.label,{data});
      if (!tree || tree.edges.length!==ids.size-1 || tree.edges.some(e=>
          nodes.get(e.sourceId)?.m.next_match_id!==e.targetId)) return null;
      const label='本赛第'+seat+'签';
      result.push({key:'qualifying::'+root.m.id,region:group.region,label,title:label,
        games:ids.size,rounds,tree,
        coverageNote:tongyang?'按实际对局衔接，签位按本赛原图从左至右计。':'仅列已核实的早轮对局。'});
    }
    if (used.size+partial.length!==group.games) return null;
    if (partial.length) result.push({...group,key:group.key+'::other',title:'首日其他对局',
      rounds:[group.rounds[2]],games:1,tree:null});
    return result;
  }

  // The 2006 exit table was printed in draw order. Only 2009 also identifies
  // the groups by letter. Neither table establishes opening positions.
  function kbQualifyingOrder(eid, group, paths) {
    const exits = eid==='kb_2006' ? [300382,300381,300380,300379,300378,300377,300376,300375,300374,300373,300372,300371]
      : eid==='kb_2009' ? [340224,340223,340222,340231,340230,340229,340228,340227,340226,340225] : null;
    if (exits) {
      const index=new Map(paths.map(p=>[p.tree?.rounds.at(-1).matches[0]?.id,p]));
      if (paths.length!==exits.length || exits.some(n=>!index.has('bw_m_'+n))) return paths;
      return exits.map((n,i)=>{
        const path=index.get('bw_m_'+n);
        const label=eid==='kb_2009' ? String.fromCharCode(65+i)+'组' : '路线 '+(i+1);
        return {...path,label,title:label,sourceGroup:eid==='kb_2009',coverageNote:''};
      });
    }

    // Draw positions in the database run across a whole round. Layout
    // positions start again at each exit, including the empty ancestors.
    // Sheets without printed group numbers use their actual range of lots.
    const even=n=>Array.from({length:n},(_,i)=>2*i);
    const spec={
      kb_2011: [14,4, n=>[7,12,14].includes(n) ? even(4) : [0,1,2,4,6]],
      kb_2012: [10,5, n=>n===1 ? [2,10] : n===6 ? [6,10] : [2,6,10]],
      kb_2013: [8,5, n=>even(n===8 ? 7 : 8)],
      kb_2021_22: [2,4, n=>even(n===1 ? 4 : 2)],
      kb_2023_24: [14,2, n=>n<=12 ? [0] : [0,1]],
      kb_2024_25: [7,3, ()=>[0,2]],
    }[eid];
    if (!spec || paths.length!==spec[0] || paths.some(p=>p.tree?.rounds.length!==spec[1])) return paths;
    const [count,depth,opening]=spec;
    const ordered=paths.slice().sort((a,b)=>a.tree.rounds.at(-1).matches[0].draw_order-b.tree.rounds.at(-1).matches[0].draw_order);
    const offset=Array(depth).fill(0), result=[];
    let firstLot=1;
    for (const [i,path] of ordered.entries()) {
      const number=i+1, byId=new Map(), rounds=[];
      const printed=eid==='kb_2011' || eid==='kb_2013' ? String.fromCharCode(65+i)+'组'
        : eid==='kb_2012' || eid==='kb_2024_25' ? '第'+String(number).padStart(2,'0')+'组' : '';
      for (const [level,round] of path.tree.rounds.entries()) {
        const slots=level ? Array.from({length:2**(depth-level-1)},(_,j)=>j) : opening(number);
        // In L the two losses at lots 145 and 146 leave both R1.2 and
        // its parent empty. The next actual opponent appears in R3.
        const gap=eid==='kb_2011' && number===12;
        if (gap && level===1) slots.shift();
        const raw=round.matches.slice().sort((a,b)=>a.draw_order-b.draw_order);
        if (raw.length!==slots.length) return paths;
        const matches=[];
        for (const [j,m] of raw.entries()) {
          if (gap && (level===0 && j===1 || level===1 && j===0)) offset[level]++;
          if (m.draw_order!==++offset[level] || byId.has(m.id)) return paths;
          const node={...m,draw_order:slots[j]+1};
          byId.set(m.id,{node,level});
          matches.push(node);
        }
        rounds.push({...round,indexed_prelim_bye:true,matches});
      }
      if (depth>=3 && !indexedPrelimDraw(rounds)) return paths;
      for (const {node,level} of byId.values()) {
        if (level===depth-1) {
          if (node.next_match_id || node.next_slot) return paths;
          continue;
        }
        const next=byId.get(node.next_match_id);
        if (!next || next.level<=level || occupant(next.node,node.next_slot)!==(node.winner_id || node.winner?.id)) return paths;
        const branch=Math.floor((node.draw_order-1)/2**(next.level-level-1));
        const pair=participants(next.node), win=node.winner_id || node.winner?.id;
        if (Math.floor(branch/2)+1!==next.node.draw_order || !pair.some(p=>p.id===win)) return paths;
        const top=branch%2 ? pair.find(p=>p.id!==win)?.id : win;
        if (!top || (next.node.draw_first_id && next.node.draw_first_id!==top)) return paths;
        next.node.draw_first_id=top;
      }
      const lastLot=firstLot+byId.size;
      const label=printed || '签'+firstLot+'–'+lastLot;
      firstLot=lastLot+1;
      const list=path.rounds.map(r=>({...r,matches:r.matches.slice().sort((a,b)=>a.draw_order-b.draw_order)}));
      result.push({...path,label,title:[group.title,label].filter(Boolean).join(' · '),sourceGroup:true,
        coverageNote:'',rounds:list,tree:{...path.tree,rounds}});
    }
    return result.length===count ? result : paths;
  }

  // 每个出线名额单独展示。浏览序号不作为原签组号，断点不推算对手。
  function koreanQualifierDraws(data, groups) {
    const t = data.tournament;
    if (t?.category !== 'domestic' || !(/韩国/.test(t.host_associations) || /韩国/.test(t.name_zh) || /^kr_/.test(t.id))) return groups;
    const listOnly=()=>groups.map(g=>({...g,tree:null}));
    // 番棋卡片可能沿用末局 ID，预选胜者只接实际首局。
    const main = new Set(sourceRoundsForView(data, {includeAdvancement:true}).mainRounds
      .flatMap(r => r.matches.map(m => m.subgames?.[0]?.id || m.id)));
    const nodes = new Map(), seats = new Set(), ambiguous = new Set();
    for (const r of visibleRounds(data, {includeAdvancement:true})) for (const m of r.matches) {
      if (!m.id || nodes.has(m.id)) return listOnly();
      const pair = participants(m).map(p=>p.id);
      const win = m.winner?.id || m.winner_id;
      const valid = pair.length===2 && pair.every(Boolean) && pair[0]!==pair[1] && pair.includes(win)
        && (!m.winner_id || win===m.winner_id) && Boolean(dateKey(m.date)) && Number.isFinite(r.round_order);
      nodes.set(m.id, {m, r, win, pair, valid});
      if (m.next_match_id) {
        const key = m.next_match_id+':'+win;
        if (seats.has(key)) ambiguous.add(key);
        seats.add(key);
      }
    }
    const owner = new Map();
    for (const g of groups) for (const r of g.rounds) for (const m of r.matches) {
      if (owner.has(m.id)) return listOnly();
      owner.set(m.id,g);
    }
    function confirmed(a,b) {
      return a?.valid && b?.valid && a.r.round_order < b.r.round_order && a.m.date <= b.m.date
        && occupant(b.m,a.m.next_slot)===a.win && b.pair.includes(a.win)
        && !ambiguous.has(b.m.id+':'+a.win);
    }
    return groups.flatMap(g => {
      const games = g.rounds.flatMap(r=>r.matches);
      if (g.tree) {
        const ok=games.every(m=>{
          if (!m.next_match_id) return !m.next_slot;
          const a=nodes.get(m.id), b=nodes.get(m.next_match_id);
          if (!a || !b || !a.win || occupant(b.m,m.next_slot)!==a.win || !advancementPlayer(a.m,b.m,'winner')
              || ambiguous.has(b.m.id+':'+a.win) || a.r.round_order>=b.r.round_order) return false;
          if (owner.get(b.m.id)!==g && !main.has(b.m.id) && !owner.has(b.m.id)) return false;
          return confirmed(a,b) || (data.edition?.id==='kr_electroland_01'
            && [a.m,b.m].some(x=>x.id==='pro_m_65a7e42fe75ceeb5' && !x.date));
        });
        return [ok ? g : {...g,tree:null}];
      }
      if (g.listOnly || g.kbSelection || g.indexedPool || ['kr_kimin_2023','kr_mediheal_millennium_women_01','kb_2025_26'].includes(data.edition?.id)
          || g.rounds.some(r=>/循环|积分编排|瑞士|番棋/.test(r.round_name))) return [g];
      if (!games.some(m=>m.next_match_id)) return [g];
      const incoming = new Map(), roots = [], leftover = new Set();
      for (const m of games) {
        if (!m.next_match_id) {
          if (m.next_slot) return [g];
          roots.push(m);
          continue;
        }
        const a=nodes.get(m.id), b=nodes.get(m.next_match_id);
        if (!confirmed(a,b)) return [g];
        const dest = owner.get(b.m.id);
        if (dest!==g) {
          if (!dest && !main.has(b.m.id)) return [g];
          // Named groups in the same stage must not feed into each other.
          if (dest?.label && g.label && g.label!==dest.label
              && g.region===dest.region && g.key.split('::').slice(0,-1).join('::')===dest.key.split('::').slice(0,-1).join('::')) return [g];
          roots.push(m);
          continue;
        }
        if (!incoming.has(b.m.id)) incoming.set(b.m.id,[]);
        incoming.get(b.m.id).push(m);
      }
      const source = (ids, key) => g.rounds.flatMap(r => {
        const matches=r.matches.filter(m=>ids.has(m.id));
        return matches.length ? [{...r,source_round_id:r.source_round_id || r.id,id:r.id+'__'+key,matches}] : [];
      });
      const paths=[], seen=new Set(), unplaced=[];
      for (const root of roots) {
        if (!root.next_match_id && !incoming.has(root.id)) {
          leftover.add(root.id);
          continue;
        }
        const branch=[root], ids=new Set(), players=new Set();
        for (const m of branch) {
          if (seen.has(m.id)) return [g];
          seen.add(m.id);
          ids.add(m.id);
          for (const id of nodes.get(m.id).pair) players.add(id);
          branch.push(...(incoming.get(m.id)||[]));
        }
        // The 2007 selection has two unresolved branches. Keep the
        // connected games in the list, without linking two namesakes.
        if (t.id==='kb' && data.edition?.id==='kb_2007'
            && (root.id==='bw_m_312794' || root.id==='pro_m_5539dd12db2b23ef')) {
          unplaced.push(...ids);
          continue;
        }
        const rounds=source(ids,root.id);
        const repeated=players.size!==branch.length+1;
        if (repeated) {
          const prior={bw_m_295367:'bw_m_295503',bw_m_323865:'bw_m_324027'};
          const rematch=branch.find(m=>prior[m.id] && ids.has(prior[m.id]));
          const before=rematch && nodes.get(prior[rematch.id]);
          if (!before || before.m.next_match_id!==rematch.id || before.m.date>=rematch.date
            || !before.pair.every(id=>nodes.get(rematch.id).pair.includes(id))) return [g];
        }
        // Preserve the recorded layers even when a documented arrow crosses
        // an intermediate round. No placeholder, implied result or bye is added.
        const stage=new Map(rounds.flatMap((r,i)=>r.matches.map(m=>[m.id,i])));
        const crossings=[];
        for (const m of branch.slice(1)) {
          const i=stage.get(m.id), j=stage.get(m.next_match_id);
          if (j<=i) return [g];
          if (j>i+1) crossings.push([m.id,m.next_match_id,i,incoming.get(m.next_match_id).length,j]);
        }
        const tree=branch.length===1 ? {
          rounds:rounds.map(r=>({...r,source_round_name:r.round_name,round_name:prelimRoundTailLabel(r,g.label)})),
          edges:[],allExplicit:true,
        } : buildPrelimGroupTree(rounds,g.label,{data,verifiedByeFeed:crossings.length ? crossings : null});
        if (!tree || tree.edges.length!==ids.size-1 ||
            tree.edges.some(e=>nodes.get(e.sourceId).m.next_match_id!==e.targetId)) return [g];
        const onward=nodes.get(root.next_match_id);
        tree.qualifier=main.has(root.next_match_id) ? root.winner || null : null;
        const title=g.title || g.label || (g.region==='预选/复赛' ? '' : g.region);
        const label='路线 '+(paths.length+1);
        const note=onward ? '末局胜者进入'+onward.r.round_name+'。' : '仅展示已核实的晋级关系。';
        paths.push({...g, key:g.key+'::'+root.id, label, title:[title,label].filter(Boolean).join(' · '),
          games:branch.filter(m=>listedMatch(m)).length, rounds, tree, byRoute:true,
          coverageNote:repeated ? '双方战绩分列两轮，重复交手原因待核。' : note});
      }
      if (!paths.length || seen.size+leftover.size!==games.length) return [g];
      if (unplaced.length) {
        if (unplaced.length!==13 || paths.length!==11 || games.length!==156) return [g];
        for (const id of unplaced) leftover.add(id);
      }
      if (leftover.size) {
        const rounds=source(leftover,'other');
        paths.push({...g,key:g.key+'::other',rounds,label:'其他对局',byRoute:true,
          title:[g.title || g.label,'其他对局'].filter(Boolean).join(' · '),
          games:games.filter(m=>leftover.has(m.id)&&listedMatch(m)).length,tree:null});
      }
      return t.id==='kb' ? kbQualifyingOrder(data.edition?.id,g,paths) : paths;
    });
  }

  function prelimTreeGroups(data) {
    const groups = prelimGroups(data, {includeAdvancement: true}).map(group => ({
      ...group,
      key: group.key || `${group.region}::${group.label || ''}`,
      tree: data.edition?.id === 'tv_asia_27' && group.region === '中国'
        ? asiaTvChinaTree(group, data)
        : /^samsung_\d+$/.test(data.edition?.id) && !group.label && group.region === '预选/复赛'
        ? null : (data.edition?.id === 'lg_29' ? lg29ChinaPrelimTree(group) : null) || prelimGroupTree(group, {
        data,
        showOpeningReplays: data.edition?.id === 'samsung_25',
        verifiedByeFeed: VERIFIED_PRELIM_BYE_FEEDS[group.rounds[0]?.id] || null,
        allowStaggeredFeed: data.tournament?.id === 'kr_stick' && Number(data.edition?.edition_number) === 1,
      }),
    }));
    const byDraw = treesByMainDraw(data, groups);
    if (byDraw) return {groups:byDraw, hasTrees:true, overviews:[]};
    // 大理杯、正官庄杯的韩国选拔有多个出线席位。原表没有组号，只展示已核的去向和签位。
    // 第2届丰田杯东京本院第4组原签横杠和胜者异文处保持断开，只展示已核实的两段。
    // 首届中环杯选拔有两处对手异文，不能跨过缺局自动连线。
    // 第3、4届农心杯韩选的跨轮、弃权占位及存疑执色不自动连线。
    const explicitOnly = ['nongshim_01','nongshim_02','ing_04','ing_07','nongshim_03','nongshim_04','hist_cn_ac774c5e748d_2006','toyota_02','world_cmc_01','zhengguanzhuang_01','zhengguanzhuang_02','zhengguanzhuang_03','zhengguanzhuang_04'].includes(data.edition?.id);
    const display = explicitOnly || /^(?:lanke_0[1-4]|shinhan_0[12])$/.test(data.edition?.id)
      ? regionalQualifyingTrees(data, groups, {explicitOnly}) : koreanQualifierDraws(data,groups);
    return {groups: display, hasTrees: display.some(group => Boolean(group.tree)), overviews: prelimOverviews(display)};
  }
  const QUALIFIER_REGION_LABELS = Object.freeze({
    中国: '中国选拔', 日本: '日本选拔', 韩国: '韩国选拔', 中国台湾: '中国台湾选拔',
    欧洲: '欧洲选拔', 北美: '北美选拔', 南美: '南美选拔', 大洋洲: '大洋洲选拔',
    东南亚: '东南亚选拔', 非洲: '非洲选拔', 海外: '海外选拔',
    综合预选: '统合预选',
  });
  const QUALIFIER_CLASS_ORDER = ['公开', '一般', '男子', '种子', '中老年', '元老', '女子', 'U20', '世界', '业余'];
  function qualifierPresentation(round, editionId, region, label) {
    const name = String(round.round_name || '').trim();
    const samsung = /^samsung_\d+$/.test(editionId);
    const lg = /^lg_\d+$/.test(editionId);
    const bare = name.replace(PRELIM_STAGE_PREFIX, '').trim();
    const country = PRELIM_NAMED_REGION_RE.exec(bare);
    if (country) region = canonicalPrelimRegion(country[1]);
    let phase = label && country?.[2].endsWith('次预选') ? country[2] : '';
    // 各次选拔的组号可以重用，地区和组号不足以标识一张签表。
    if (!phase && !/[一二三四1-4]次/.test(label || '') && (label || /次(?:预选|选拔)[｜|]第\d+轮/.test(bare))) {
      phase = bare.match(/(?:^|[｜|])((?:第)?[一二三四1-4]次(?:预选|选拔))/)?.[1] || '';
    }
    // 晋级组名在前时，后面的次预选是同一签图中的轮名。前置的阶段仍用于区分同号组。
    if (label?.endsWith('晋级组') && phase && bare.endsWith(label+'｜'+phase)) phase = '';
    if (editionId === 'tv_asia_27' && region === '中国') {
      phase = bare.match(/(?:^|｜)(第[一二]阶段)｜/)?.[1] || '';
    }
    if (label && editionId === 'asian_games_19') {
      const selection = bare.split(/[｜|]/).filter(part => /^(?:\d{4}(?:原选拔|重选|初选|决选循环赛)|(?:重选)?第[一二]阶段)$/.test(part));
      if (selection.length) phase = selection.join(' · ');
    }
    if (['lotte_kr_cn_02', 'lotte_kr_cn_03', 'lotte_kr_cn_04'].includes(editionId) && region === '韩国' && !label) {
      // 两轮团体赛前的个人选拔，原表只明列预选阶段，未载分组。
      if (/预选第1次|一次预选/.test(name)) label = '一次预选';
      else if (/预选第2次|二次预选|资格决定战/.test(name)) label = '二次预选';
    }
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
    if (label || section.phase) return [region === '预选/复赛' || region === '其他地区' ? '' : region,
      section.phase, label].filter(Boolean).join(' · ');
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
      // 仅留档的来源复本不占赛段、签位或日期范围；无对局的真实未开赛赛段仍按原逻辑处理。
      if (!matches.length && !ties.has(r.id) && (!includeEmpty || original.length)) return [];
      return [matches.length === original.length ? r : {...r, matches}];
    });
  }

  // KBA 4140 / 4413 print eight 16-place pools on one sheet. draw_order
  // counts raw positions across all pools, including blank positions.
  function taebaekPools(data, rounds) {
    const second = data.edition?.id === 'bw_e_413344a137';
    if (!second && data.edition?.id !== 'bw_e_2b63ed541b') return null;
    const labels = ['第1轮', '第2轮', '第3轮', '资格决定战'];
    const raw = rounds.filter(isPrelimRound);
    const quarter = rounds.filter(r => r.round_name === '本赛｜8强').flatMap(r => r.matches);
    if (raw.length !== 4 || quarter.length !== 4 || raw.some((r,i) =>
      r.round_name !== '预选｜'+labels[i] || r.matches.length !== (second ? [38,31,16,8] : [48,32,16,8])[i])) return null;
    const ids = new Set(), seats = new Set();
    const pools = Array.from({length:8}, (_,i) => {
      const label = '第'+(i+1)+'组';
      return {region:'预选/复赛', label, title:label, key:'taebaek-'+(i+1), games:0, indexedPool:true,
        ...(second && i===5 ? {coverageNote:'首轮第 70、71 签的比赛记录待核。'} : {}),
        rounds:raw.map((r,j) => ({...r, id:r.id+'__view_g'+(i+1), source_round_id:r.id,
          round_name:'预选｜'+label+'｜'+labels[j],matches:[]}))};
    });
    for (const [stage,round] of raw.entries()) {
      const width = 8 >> stage;
      for (const m of round.matches) {
        const n=m.draw_order, pool=pools[Math.floor((n-1)/width)];
        if (!Number.isInteger(n) || !pool || !m.id || ids.has(m.id)) return null;
        ids.add(m.id);
        const draw_order = (n-1)%width+1;
        pool.rounds[stage].matches.push({...m,draw_order});
        pool.games++;
        if (stage === 3) {
          const target = quarter.find(g => g.id===m.next_match_id);
          const key = m.next_match_id+':'+m.next_slot, winner=m.winner?.id || m.winner_id;
          if (!target || !winner || seats.has(key) || !dateKey(m.date) || !dateKey(target.date)
              || dateKey(m.date)>dateKey(target.date) || occupant(target,m.next_slot)!==winner) return null;
          seats.add(key);
        }
      }
    }
    for (const [i,pool] of pools.entries()) {
      const first = !second ? '123567' : i===5 ? '1257' : i===7 ? '1235' : '12357';
      const positions = [first,second && i===6 ? '234' : '1234','12','1'];
      for (const [j,r] of pool.rounds.entries()) {
        r.matches.sort((a,b)=>a.draw_order-b.draw_order);
        if (r.matches.map(m=>m.draw_order).join('') !== positions[j]) return null;
      }
      if (second && i===6) pool.bothEliminated = true;
    }
    return pools;
  }

  function indexedPoolTree(group, data) {
    let rounds=group.rounds, archiveRounds=[];
    if (group.bothEliminated) {
      const [advance, out] = rounds[0].matches;
      if (out?.result_method!=='double_loss' || out.winner?.id || out.winner_id || out.next_match_id || out.next_slot
          || !out.participant_1_id || !out.participant_2_id || out.participant_1_id===out.participant_2_id
          || advance.next_match_id!==rounds[2].matches[0].id) return null;
      archiveRounds=[{...rounds[0],id:rounds[0].id+'_extra',matches:[out]}];
      rounds=[{...rounds[0],matches:rounds[0].matches.filter(m=>m!==out)}, ...rounds.slice(1)];
    }
    const skips=indexedPrelimDraw(rounds);
    if (!skips || skips.length!==(group.bothEliminated ? 1 : 0)) return null;
    const tree=buildPrelimGroupTree(rounds,group.label,{data});
    return tree && {...tree, archiveRounds, archiveLabel:'首轮其他对局'};
  }

  // KBA selection sheets reserve two cells per group for rounds one and
  // two, including a blank cell in three-player groups. The 2022 sheet
  // confirms upper/lower order even when the lower game was played first.
  function kbHistoricGroups(eid, rows) {
    const older = eid === 'kb_2022_23', last = eid === 'kb_2024_25';
    const sizes = older ? [35,24] : last ? [39,21] : [39,22];
    const shortFrom = older ? [27,Infinity] : last ? [37,20] : [Infinity,20];
    const pools = sizes.map((n,p) => Array.from({length:n},(_,j) => {
      const phase = '第' + (p+1) + '次预选', label = '第' + String(j+1).padStart(2,'0') + '组';
      const series = older && p===1 && j===23, partial = older && p===0 && j===3;
      return {key:['预选/复赛',phase,label].join('::'),region:'预选/复赛',label,phase,
        title:phase+' · '+label+(series ? ' · 三番棋' : partial ? ' · 前两轮' : ''),
        kbSelection:true,doublePool:!series,partialPool:partial,noDecider:older && !p && j===17,
        listOnly:series,rounds:[],games:0};
    }));
    const seen = new Set(), rest = [], extra = [];
    for (const r of rows) {
      if (/^预选｜(?:三次选拔｜|3次选拔战)/.test(r.round_name)) {
        rest.push(r);
        continue;
      }
      const hit = last ? /^预选｜([一二])次选拔｜第([123])轮$/.exec(r.round_name)
        : /^预选｜(?:及未来联赛循环圈)?([12])次选拔战第([123])[局轮]（(\d+)组）$/.exec(r.round_name);
      if (!hit || !Number.isFinite(r.round_order)) return null;
      const p = last ? '一二'.indexOf(hit[1]) : Number(hit[1])-1;
      const level = Number(hit[2])-1, width = level===2 ? 1 : 2;
      const diary = older && p===0, grouped = new Map();
      for (const m of r.matches) {
        if (!m.id || seen.has(m.id)) return null;
        seen.add(m.id);
        const n = last ? Math.ceil(m.draw_order/width) : Number(hit[3]);
        if (!pools[p][n-1]) return null;
        if (diary && n===6 && level===2 && m.id==='pro_m_2749b581aac56c9c') {
          // Printed as group 6, but opponents match group 4. Keep the row
          // visible outside both trees without deciding its true group.
          if (m.next_match_id || m.next_slot) return null;
          extra.push({...r,matches:[m]});
          continue;
        }
        if (!grouped.has(n)) grouped.set(n,[]);
        grouped.get(n).push(m);
      }
      for (const [n,matches] of grouped) {
        const pool=pools[p][n-1];
        const span=pool.listOnly || n>=shortFrom[p] ? 1 : width;
        if (pool.rounds.length!==level || matches.length!==span) return null;
        // Unindexed older exports retain their diary order. If an order is
        // supplied, every occupied cell in the round must agree with it.
        if (!pool.listOnly && (!diary || matches.some(m=>m.draw_order!=null))) {
          matches.sort((a,b)=>a.draw_order-b.draw_order);
          if (matches.some((m,k)=>m.draw_order!==(n-1)*width+k+1)) return null;
        }
        const tail='第'+(level+1)+(pool.listOnly ? '局' : '轮');
        pool.rounds.push({...r,id:r.id+'__group'+n,source_round_id:r.id,source_round_name:r.round_name,
          round_name:['预选',pool.phase,pool.label,tail].join('｜'),matches});
        pool.games+=matches.filter(m=>listedMatch(m)).length;
      }
    }
    const result=pools.flat();
    if (result.some(g=>g.rounds.length!==(g.listOnly || g.partialPool || g.noDecider ? 2 : 3))
        || extra.length!==(older ? 1 : 0) || rest.length!==(older ? 0 : last ? 3 : 2)) return null;
    if (extra.length) {
      result.splice(sizes[0],0,{key:'预选/复赛::第1次预选::原题第6组',label:'原题第6组 · 另录',
        region:'预选/复赛',title:'第1次预选 · 原题第6组 · 另录',rounds:extra,games:1,listOnly:true,kbSelection:true});
    }
    if (rest.length) result.push({key:'预选/复赛::第3次预选::',region:'预选/复赛',phase:'第3次预选',
      label:'',title:'第3次预选',rounds:rest,games:rest.flatMap(r=>r.matches).filter(m=>listedMatch(m)).length});
    return result;
  }

  // 2025–26 KB 联赛选拔原签。前两次按每组两格排位，第三次只有第二局占两格。
  function kbSelectionGroups(rounds) {
    const rows = rounds.filter(r=>isPrelimRound(r));
    const sizes = [37,20,8];
    if (rows.length!==9) return null;
    const groups=[], seen=new Set();
    for (const [i,count] of sizes.entries()) {
      const phase='第'+(i+1)+'次预选';
      const pools=Array.from({length:count},(_,j)=>{
        const label='第'+String(j+1).padStart(2,'0')+'组';
        return {key:['预选/复赛',phase,label].join('::'), region:'预选/复赛', label,
          title:phase+' · '+label, rounds:[], games:0, kbSelection:true, doublePool:i<2};
      });
      const stages=rows.slice(i*3,i*3+3);
      for (const [j,r] of stages.entries()) {
        if (!r.round_name.startsWith('预选｜第'+(i+1)+'次') || !Number.isFinite(r.round_order)
            || j>0 && stages[j-1].round_order>=r.round_order) return null;
        const slots=new Set(), width=(i===2 ? j===1 : j<2) ? 2 : 1;
        for (const m of r.matches) {
          const n=m.draw_order;
          if (!Number.isInteger(n) || n<1 || n>count*width || slots.has(n) || !m.id || seen.has(m.id)) return null;
          slots.add(n);
          seen.add(m.id);
        }
        for (const [p,pool] of pools.entries()) {
          const matches=r.matches.filter(m=>Math.ceil(m.draw_order/width)===p+1)
            .sort((a,b)=>a.draw_order-b.draw_order);
          const span=i<2 && p>=count-2 ? 1 : width;
          if (i===0 && p===8 && j===2) {
            if (matches.length) return null;
            pool.noDecider=true;
            continue;
          }
          if (matches.length!==span || matches.some((m,k)=>m.draw_order!==p*width+k+1)) return null;
          const tail=r.round_name.split('｜').at(-1);
          pool.rounds.push({...r,id:r.id+'__group'+(p+1),source_round_id:r.id,source_round_name:r.round_name,
            round_name:['预选',phase,pool.label,tail].join('｜'),matches});
          pool.games+=matches.filter(m=>listedMatch(m)).length;
        }
      }
      groups.push(...pools);
    }
    return groups;
  }

  // 双出线组只用实际对手校验败者回流，禁止把败局写作胜者的下一局。
  function koreanDoublePoolTree(group) {
    const rounds=group.rounds;
    const [a,b,c]=rounds.map(r=>r.matches);
    if (rounds.length!==(group.noDecider || group.partialPool ? 2 : 3) || ![1,2].includes(a.length)
        || a.length!==b.length || (c && c.length!==1) || (!group.kbSelection && a.length!==2)
        || !rounds.every((r,i)=>Number.isFinite(r.round_order) && (!i || r.round_order>rounds[i-1].round_order))) return null;
    const win=m=>m.winner?.id || m.winner_id;
    const ids=m=>participants(m).map(p=>p.id);
    const games=rounds.flatMap(r=>r.matches);
    const upper=b.find(m=>a.every(v=>v.next_match_id===m.id));
    const lower=b.find(m=>m!==upper);
    const decider=c?.[0];
    if (!upper || new Set(games.map(m=>m.id)).size!==games.length
        || new Set(games.flatMap(ids)).size!==a.length+2) return null;
    for (const m of games) {
      const pair=ids(m);
      if (!m.id || !dateKey(m.date) || pair.length!==2 || !pair.every(Boolean) || pair[0]===pair[1]
          || (m.winner_id && win(m)!==m.winner_id)) return null;
      if (m===lower && group.noDecider) {
        if (m.result_method!=='double_loss' || win(m) || m.next_match_id || m.next_slot) return null;
      } else if (!pair.includes(win(m))) return null;
      if ((m===upper || m===decider) && (m.next_match_id || m.next_slot)) return null;
    }
    if (group.kbSelection && upper.draw_order && b[0]!==upper) return null;
    if (group.noDecider && !lower) return null;
    if (group.partialPool && (!lower || lower.next_match_id || lower.next_slot || group.noDecider)) return null;
    const edges=[], occupied=new Set();
    function connect(from,to,kind) {
      const who=advancementPlayer(from,to,kind);
      if (!who || occupied.has(to.id+':'+who.id)) return false;
      if (kind==='winner' && (from.next_match_id!==to.id || occupant(to,from.next_slot)!==who.id)) return false;
      occupied.add(to.id+':'+who.id);
      edges.push({sourceId:from.id,targetId:to.id,kind,player:who.name_zh});
      return true;
    }
    for (const m of a) {
      if (!connect(m,upper,'winner') || !connect(m,lower || decider,'loser')) return null;
    }
    if (decider && (!connect(upper,decider,'loser') || (lower && !connect(lower,decider,'winner')))) return null;
    const names=['胜者组第1轮',lower ? '胜者战、败者战' : '胜者战','败者组出线战'];
    return {rounds:rounds.map((r,i)=>({...r,source_round_name:r.source_round_name || r.round_name,
      round_name:names[i]})), edges, qualifier:null, doublePrelim:true, allExplicit:false};
  }

  function prelimGroups(data, {includeAdvancement = false} = {}) {
    if (guksu2014ClassStages(data)) return [];
    if (data.tournament?.id==='kb' && /^(?:kb_2022_23|kb_2023_24|kb_2024_25|kb_2025_26)$/.test(data.edition?.id)) {
      const rows=visibleRounds(data,{includeAdvancement}).filter(isPrelimRound);
      const selection=data.edition.id==='kb_2025_26' ? kbSelectionGroups(rows) : kbHistoricGroups(data.edition.id,rows);
      if (selection) return selection;
      // Do not turn a damaged dual-qualification table into a single-elimination tree.
      if (rows.length) return [{key:'预选/复赛::',region:'预选/复赛',label:'',rounds:rows,
        games:rows.flatMap(r=>r.matches).filter(m=>listedMatch(m)).length,listOnly:true}];
    }
    if (['bw_e_413344a137','bw_e_2b63ed541b'].includes(data.edition?.id)) {
      const pools = taebaekPools(data, visibleRounds(data, {includeAdvancement}));
      if (pools) return pools;
    }
    const editionId = String(data.edition?.id || '');
    const structured = /^(?:samsung|lg)_\d+$/.test(editionId);
    const sections = new Map();
    for (const round of visibleRounds(data, {includeAdvancement})) {
      if (!isPrelimRound(round)) continue;
      const display = prelimDisplayRound(round);
      const initialRegion = prelimRegionOf(display);
      const initialLabel = prelimGroupOf(display);
      const {region, label, phase} = editionId==='kr_mediheal_millennium_women_01'
        && doubleBranch(display) ? {region:'预选/复赛',label:'双败预选',phase:''}
        : qualifierPresentation(display, editionId, initialRegion, initialLabel);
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
    const phaseOrder = section => {
      const hit = /^第?([一二三四1-4])次/.exec(section.phase);
      return hit ? Number(hit[1]) || '一二三四'.indexOf(hit[1]) + 1 : 0;
    };
    for (const section of result) if (structured) section.sortKey = qualifierGroupOrder(section);
    result.sort((a, b) => {
      if (!structured) return regionOrder(a.region) - regionOrder(b.region) || phaseOrder(a) - phaseOrder(b) || a.first - b.first;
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
      ...(structured || section.phase || (section.label && QUALIFIER_REGION_LABELS[section.region] && section.region !== '综合预选')
        ? {title: qualifierTitle(section)} : {}),
      games: section.rounds.reduce((n, r) => n + (r.matches || []).filter(m => listedMatch(m)).length, 0),
    }));
  }
  // 只凭对局原轮次判定为预选的赛段，按来源的原始轮次名显示：否则“决赛”
  // 这类本赛名称会出现在预选分组里。
  const ORIGIN_LABEL = /原轮次[：:]\s*([^；\n]+)/;
  function prelimDisplayRound(round) {
    const name = String(round.round_name || '').trim();
    const selection = core.jointSelectionLabel(name);
    if (selection !== name) return {...round, source_round_name:name, round_name:selection};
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
      if (!/^本赛[｜|]?(?:(?:64|32|16|8)强|半决赛)（三番棋）$/.test(round.round_name || '')) return round;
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

  // The sources for early Youth Cups often say only "main". Keep every
  // dated result visible. Only the eighth edition has a named semifinal feed.
  function historicalMainList(data, rounds) {
    const {id,edition_number,champion_id,runner_up_id} = data.edition || {};
    const n = Number(edition_number), tid = data.tournament?.id;
    const youth = tid === 'bw_t_86d1f23f23' && [1,3,4,5,6,7,8,9].includes(n);
    const disputed = id === 'kr_choegang_01' && tid === 'kr_choegang';
    if (!youth && !disputed) return null;
    if (youth && (rounds.length !== 2 || rounds[0].round_name !== '本赛'
        || rounds[0].matches.length !== [0,8,14,14,17,18,22,21,11,16][n])) return null;
    if (disputed && (rounds.length !== 3 || !['第二次','第三次'].every((label,i) =>
        rounds[i].round_name === '阶段待核｜纵横'+label && rounds[i].matches.length === [17,6][i]))) return null;
    const last = rounds.at(-1), games = rounds.flatMap(r => r.matches);
    if (!isFinalRound(last) || !champion_id || !runner_up_id || champion_id === runner_up_id
        || last.matches.length !== (disputed ? 3 : n < 5 ? 1 : 2)
        || last.matches.some(g => participants(g).some(p => ![champion_id,runner_up_id].includes(p.id)))
        || last.matches.filter(g => g.winner?.id === champion_id).length !== (youth && n < 5 ? 1 : 2)
        || new Set(games.map(g => g.id)).size !== games.length) return null;
    const edges = [];
    for (const g of games) {
      const ids = participants(g).map(p => p?.id);
      if (!g.id || !/^\d{4}-\d\d-\d\d$/.test(g.date) || ids.length !== 2 || !ids.every(Boolean)
          || ids[0] === ids[1] || !ids.includes(g.winner?.id)
          || (g.winner_id && g.winner.id !== g.winner_id)) return null;
      if (!g.next_match_id && !g.next_slot) continue;
      const target = last.matches[0];
      if (!youth || n !== 8 || g.id !== 'bw_m_46295' || target.id !== 'bw_m_46178'
          || g.next_match_id !== target.id || g.next_slot !== 'black'
          || occupant(target,g.next_slot) !== g.winner.id || !advancementPlayer(g,target,'winner')) return null;
      edges.push({sourceId:g.id,targetId:target.id,player:g.winner.name_zh,kind:'winner'});
    }
    return edges.length === (youth && n === 8 ? 1 : 0) ? {reason: youth ? 'historical_main_list' : 'disputed_stage_list',edges} : null;
  }

  // The KBA / yearbook draws for these editions are one eight-player double
  // bracket, sometimes preceded by a single round of 16. Publication order
  // mixes the two branches. Recover columns from the saved destination seats.
  function koreanDoubleTitle(data, rounds) {
    const eid = data.edition?.id || '', tid = data.tournament?.id;
    if (!/^(?:kr_bc_rookie_(?:08|09|10)|kr_guksu_(?:32|36|37|38|49)|kr_wmyeongin_(?:07|10))$/.test(eid)
        || !eid.startsWith(tid + '_')) return null;
    const rookie = tid === 'kr_bc_rookie', guksu = tid === 'kr_guksu';
    const source = new Map(), final = [], challenge = [], outside = [], draw = [];
    const invalid = {rounds, invalidDoubleDraw: true};
    for (const round of rounds) {
      if (!round.matches?.length) return invalid;
      for (const game of round.matches) {
        const ids = participants(game).map(p => p?.id);
        if (!game.id || source.has(game.id) || ids.length !== 2 || !ids.every(Boolean) || ids[0] === ids[1]
            || !ids.includes(game.winner?.id) || (game.winner_id && game.winner_id !== game.winner.id)
            || !/^\d{4}-\d\d-\d\d$/.test(game.date) || isNoResult(game)) return invalid;
        source.set(game.id, round);
        if (/^(头衔挑战赛|决赛)(?:｜|$)/.test(round.round_name)) final.push(game);
        else if (/^本赛｜挑战者决定战(?:｜|$)/.test(round.round_name)) challenge.push(game);
        // Separate personal-record entry, absent from the 38th Guksu draw.
        else if (eid === 'kr_guksu_38' && game.id === 'pro_m_1f994b26edde1b33'
            && game.date === '1994-01-06' && ids.includes('p_6734662074a8')
            && game.winner.id === 'cho_hunhyun' && !game.next_match_id && !game.next_slot) outside.push(game);
        else draw.push(game);
      }
    }
    function series(games, wins) {
      if (!wins) return !games.length;
      if (games.length < wins || games.length >= 2 * wins) return false;
      games.sort((a,b) => a.date.localeCompare(b.date));
      const pair = participants(games[0]).map(p => p.id);
      const champion = games.at(-1).winner.id;
      return games.every((g,i) => (!i || g.date > games[i-1].date)
          && participants(g).every(p => pair.includes(p.id)))
        && games.filter(g => g.winner.id === champion).length === wins;
    }
    if (draw.length !== (rookie ? 21 : 13) || !series(final, guksu ? 3 : 2)
        || !series(challenge, rookie ? 0 : guksu ? 2 : 1)
        || [...final, ...challenge.slice(0,-1)].some(g => g.next_match_id || g.next_slot)) return invalid;
    const feeds = (a,b) => a.next_match_id === b.id && occupant(b,a.next_slot) === a.winner.id
      && advancementPlayer(a,b,'winner')?.id === a.winner.id;
    if (!rookie && !feeds(challenge.at(-1),final[0])) return invalid;
    const decision = challenge[0] || final[0];
    const incoming = game => draw.filter(g => g.next_match_id === game.id);
    const parents = (targets,count) => targets.flatMap(t => {
      const games = incoming(t);
      return games.length === count && games.every(g => feeds(g,t))
        && new Set(games.map(g => g.winner.id)).size === count ? games : [];
    });
    const last = parents([decision],2);
    const upperFinal = last.filter(m => incoming(m).length === 2);
    const lowerFinal = last.filter(m => incoming(m).length === 1);
    const upperSemi = parents(upperFinal,2), upperFirst = parents(upperSemi,2);
    const lowerSemi = parents(lowerFinal,1), lowerSecond = parents(lowerSemi,2);
    const lowerFirst = parents(lowerSecond,1), opening = parents(upperFirst,2);
    const stages = [opening, upperFirst, lowerFirst, upperSemi, lowerSecond, lowerSemi, upperFinal, lowerFinal];
    const shape = [rookie ? 8 : 0,4,2,2,2,1,1,1];
    if (stages.some((games,i) => games.length !== shape[i]
        || new Set(games.flatMap(g => participants(g).map(p => p.id))).size !== 2 * shape[i])
        || new Set(stages.flat()).size !== draw.length) return invalid;
    // A first loss goes to a specific lower round. No repeated or unoccupied seat.
    for (const [from,to] of [[upperFirst,lowerFirst],[upperSemi,lowerSecond],[upperFinal,lowerFinal]]) {
      const filled = new Set();
      for (const g of from) {
        const hits = to.filter(t => advancementPlayer(g,t,'loser'));
        if (hits.length !== 1) return invalid;
        const id = advancementPlayer(g,hits[0],'loser').id;
        if (filled.has(id) || incoming(hits[0]).some(m => m.winner.id === id)) return invalid;
        filled.add(id);
      }
    }
    function column(matches, round_name, index) {
      const original = [...new Set(matches.map(g => source.get(g.id)))];
      const dates = matches.map(g => g.date).sort();
      return {...original[0], id: eid + '_draw_' + index, round_name, round_order:index+1, matches,
        date_range: dates[0] === dates.at(-1) ? dates[0] : dates[0] + ' ～ ' + dates.at(-1),
        source_rounds: original.map(r => ({...r,matches:r.matches.filter(g => matches.includes(g))}))};
    }
    const names = ['16强','胜者组｜第1轮','败者组｜第1轮','胜者组｜半决赛','败者组｜第2轮',
      '败者组｜半决赛','胜者组｜决赛','败者组｜决赛','挑战者决定战'].map(n => '本赛｜' + n);
    names.push(rookie ? '决赛｜3番棋' : '头衔挑战赛｜' + (guksu ? 5 : 3) + '番棋');
    return {rounds: [...stages,challenge,final].flatMap((games,i) => games.length ? [column(games,names[i],i)] : []),
      outside: outside.length ? column(outside,'签外对局',10) : null};
  }

  // Price Information Cup switched from four round robins to four
  // double-elimination groups. Never infer a qualifier from a league game.
  function priceCupRounds(data, rounds) {
    const n = Number(/^kr_prices_(0[1-9]|10)$/.exec(data.edition?.id)?.[1]);
    if (!n || data.tournament?.id !== 'kr_prices') return rounds;
    return rounds.map(r => {
      const raw = r.round_name || '';
      let name = raw;
      const league = /^(?:本赛｜|循环赛｜本赛)([A-D])组(?:第\d+局|循环赛)?$/.exec(raw);
      if (n <= 5 && league) name = '循环赛｜' + league[1] + '组';
      else if (/^(?:决赛阶段|决胜)[48]强(?:淘汰赛)?$/.test(raw)) {
        name = raw.includes('8强') ? '本赛｜8强' : '本赛｜半决赛';
      } else if (n >= 6 && /^本赛[｜|]?(?:16强|第1轮)?[A-D]组/.test(raw)) {
        name = raw.replace(/^本赛｜第1轮([A-D]组)$/, '本赛｜$1第1轮')
          .replace(/^本赛[｜|]?(?:16强)?/, '本赛｜16强').replace(/([123])r$/i,'第$1轮');
      }
      return name === raw ? r : {...r,source_round_name:raw,round_name:name};
    });
  }

  function sourceRoundsForView(data, {checkGaps = false, includeAdvancement = false} = {}) {
    const recordedSelection = guksu2014ClassStages(data);
    if (recordedSelection) return { mainRounds: recordedSelection, thirdPlaceRound: null, prelimRounds: [], sideEventRounds: [], unclassifiedRounds: [] };
    const parallelRounds = mungyeongClassStages(data) || hwaseong2017ClassStages(data);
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
      mainRounds: rounds.filter(r => r.matches?.length && !isPrelimRound(r) && !isUnclassifiedRound(r)),
      thirdPlaceRound: null, prelimRounds: rounds.filter(isPrelimRound).map(prelimDisplayRound), sideEventRounds: [],
      unclassifiedRounds: rounds.filter(isUnclassifiedRound),
    };
    if (isTeamCompetition(data)) return {mainRounds:rounds.filter(r=>!isPrelimRound(r)&&!isSideEventRound(r)&&!isUnclassifiedRound(r)),thirdPlaceRound:null,
      prelimRounds:rounds.filter(isPrelimRound).map(prelimDisplayRound),
      sideEventRounds:rounds.filter(isSideEventRound),
      unclassifiedRounds:rounds.filter(isUnclassifiedRound)};
    const mainRounds = [], thirdPlaceRounds = [], prelimRounds = [], sideEventRounds = [], unclassifiedRounds = [];
    const commemorative = r => /^纪念对局(?:[｜|]|$)/.test(r.round_name || '');
    const hasTitleRounds = rounds.some(r => !commemorative(r) && !isPrelimRound(r) && !isSideEventRound(r)
      && isFinalRound(r) && r.matches?.length);
    const hasChallengeFinal = rounds.some(r =>
      !isPrelimRound(r) && !isSideEventRound(r) && !isUnclassifiedRound(r)
      && /挑戦手合|挑战赛|挑戦\s*\d+\s*番/.test(r.round_name || ''));
    for (const round of rounds) {
      if (isPrelimRound(round)) { prelimRounds.push(prelimDisplayRound(round)); continue; }
      if (isSideEventRound(round) || (hasTitleRounds && commemorative(round))
          || isKansaiOpenOtherClass(data, round) || isHistoricalKiseiFeeder(data, round)) { sideEventRounds.push(round); continue; }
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
    // 忠岩第2届两阶段分组循环后才开始冠军赛。仅规范展示名，保留原始轮次。
    if (data.edition?.id === 'kr_chungam_proam_02') {
      for (const [i,r] of mainRounds.entries()) {
        if (/^联赛｜第[12]阶段｜第\d+轮$/.test(r.round_name)) {
          mainRounds[i] = {...r,source_round_name:r.round_name,round_name:r.round_name.replace(/^联赛/,'循环赛')};
        }
      }
    }
    const listed = historicalMainList(data,mainRounds);
    if (listed) return {mainRounds, thirdPlaceRound:null, prelimRounds, sideEventRounds, unclassifiedRounds, listed};
    if (data.edition?.id === 'kr_tbc_oza_003' && isTbcHistoricalStreakQualifier(data)) {
      return {mainRounds:mainRounds.filter(r => r.matches?.length).map(r => ({...r, source_round_name:r.round_name,
        round_name:r.round_name.replace(/^本赛第/, '本赛｜连胜选拔｜第')})), thirdPlaceRound:null,
        prelimRounds, sideEventRounds, unclassifiedRounds, listed:{reason:'historical_streak_qualifier',edges:[]}};
    }
    const titleDraw = koreanDoubleTitle(data, mainRounds);
    if (titleDraw?.outside) sideEventRounds.push(titleDraw.outside);
    const parallel = titleDraw ? null : organizeParallelRounds(priceCupRounds(data,mainRounds), data);
    let arranged = titleDraw?.rounds || combineSeriesLegStages(combineTrailingTitleSeries(combineFinalSeriesRounds(
      orderFullDouble(combineKnockoutAliases(combineSeriesLegs(combineGroupRounds(parallel)),data)))));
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
    return {...(titleDraw?.invalidDoubleDraw ? {invalidDoubleDraw:true} : {}),
      mainRounds: arranged.map(combineReplayedMatches), thirdPlaceRound: thirdPlaceRounds.length ? {
      ...thirdPlaceRounds[0], matches: thirdPlaceRounds.flatMap(r => r.matches)
    } : null, prelimRounds, sideEventRounds, unclassifiedRounds};
  }
  function bracketSeriesRounds(rounds) {
    const lastPopulated = rounds.findLast(round => round.matches.length);
    const final = lastPopulated && isFinalRound(lastPopulated) ? lastPopulated : rounds.at(-1);
    return {penultimate: rounds[rounds.indexOf(final) - 1], final};
  }
  function renderedMatches(data, view) {
    if (isTeamCompetition(data)) return (data.rounds || []).flatMap(r=>r.matches);
    const {mainRounds} = view || roundsForView(data);
    const knockout = mainRounds.filter(r => !isLeagueRound(r));
    const {penultimate, final} = bracketSeriesRounds(knockout);
    return mainRounds.flatMap(r => r === penultimate
      ? aggregateSeries(r, (final && finalSeries(final, data)?.id) || final?.matches[0]?.id) : r.matches);
  }
  function edgesForView(data, view = roundsForView(data)) {
    if (view.invalidDoubleDraw) return [];
    if (view.listed) return view.listed.edges.slice();
    if (isTeamCompetition(data) && !view.individualPrelim) return [];
    if (independentRoundFormat(data)) return [];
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
    const doubleLanes = fullDouble && doubleEliminationLanes(mainRounds, []);
    const groupedDouble = mainRounds.some(r => /双败|雙敗/.test(r.round_name || ''))
      || nodes.some(m => m.draw_stage || /^GRP-/.test(m.bracket_code || ''));
    const claims = new Map(), disputed = new Set();
    const stageOf = new Map();
    if (fullDouble || groupedDouble) rounds.forEach((stage,i) => stage.forEach(m => stageOf.set(m.id,i)));
    const league = mainRounds.map(isLeagueRound);
    const hasLeague = league.some(Boolean);
    const skip = mainRounds.map((r, i) => league[i] || isVagueRound(r));
    const finals = mainRounds.map(r => isFinalRound(r));
    const finalByMatch = new Map();
    mainRounds.forEach((round, i) => {
      if (!finals[i]) return;
      for (const game of round.matches || []) {
        if (!finalByMatch.has(game.id)) finalByMatch.set(game.id, round);
      }
    });
    // Index only rounds reached by an inferred link. A label without an ID
    // still participates in samePlayer's name fallback, in original draw order.
    const indexes = [];
    function targetsFor(j, p) {
      if (skip[j]) return [];
      if (!indexes[j]) {
        const byPlayer = new Map(), labels = new Set();
        for (const game of rounds[j]) {
          for (const player of participants(game)) {
            if (!player.id) {
              if (player.name_zh) labels.add(player.name_zh);
              continue;
            }
            if (!byPlayer.has(player.id)) byPlayer.set(player.id, []);
            const games = byPlayer.get(player.id);
            if (games.at(-1) !== game) games.push(game);
          }
        }
        indexes[j] = {byPlayer, labels};
      }
      const {byPlayer, labels} = indexes[j];
      const targets = !p.id || labels.has(p.name_zh)
        ? rounds[j].filter(n => hasPlayer(n, p)) : byPlayer.get(p.id) || [];
      // Keep inferred and explicit feeders on the same confirmed final-series node.
      const summary = targets.length > 1 && finals[j] && finalSeries(mainRounds[j], data);
      return summary ? [summary] : targets;
    }
    const add = (source, target, p, kind) => {
      if (!target || source === target || !hasPlayer(target, p)) return;
      if (groupedDouble && stageOf.get(target.id) < stageOf.get(source.id)) return;
      if (groupedDouble && !source.isSeries && !target.isSeries
          && advancementPlayer(source, target, kind)?.id !== p?.id) return;
      const targetRound = finalByMatch.get(target.id);
      if (targetRound) target = finalSeries(targetRound, data) || target;
      const key = `${source.id}|${target.id}|${p.id || p.name_zh}`;
      if (seen.has(key)) return;
      const edge = {sourceId: source.id, targetId: target.id, player: p.name_zh, kind};
      if (fullDouble || groupedDouble) {
        const seat = target.id + '|' + p.id;
        if (claims.has(seat)) {
          disputed.add(claims.get(seat));
          return;
        }
        claims.set(seat, edge);
      }
      seen.add(key); edges.push(edge);
    };
    rounds.forEach((matches, i) => matches.forEach(m => {
      // Games within a final series are not separate advancement stages.
      if (i === rounds.length - 1) return;
      if (skip[i]) return;
      if(fullDouble && !m.draw_stage) {
        const lower = isLoserRound(mainRounds[i]);
        const connect = (target,kind) => {
          const j = stageOf.get(target?.id);
          if (!(j > i) || skip[j]) return;
          const lane = doubleLanes?.[j]?.[target.id] || (isLoserRound(mainRounds[j]) ? 'loser' : 'final');
          if (kind === 'loser' ? lane !== 'loser' : lane !== 'final' && (lane === 'loser') !== lower) return;
          const mover = advancementPlayer(m,target,kind);
          if (mover) add(m,target,mover,kind);
        };
        const advance=(p,kind)=>{
          if(!p?.id) return;
          for(let j=i+1;j<rounds.length;j++) {
            const targets=targetsFor(j,p);
            if(targets.length) {if(targets.length===1)connect(targets[0],kind);return;}
          }
        };
        if(!finals[i]) {
          // An inconsistent explicit route is a review item, not permission
          // to substitute another game involving the same player.
          if(m.next_match_id) connect(byId.get(m.next_match_id),'winner');
          else advance(m.winner,'winner');
          if(!lower && m.winner?.id)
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
      if (finals[i]) return;
      if (m.winner?.id) {
        const explicit = byId.get(m.next_match_id);
        if (explicit && hasPlayer(explicit, m.winner)) add(m, explicit, m.winner, 'winner');
        else if (!(data.edition?.id==='bw_e_9705767e26' && m.id==='bw_m_474198')) {
          // Partial/parallel source rounds and byes can intervene. A unique
          // later appearance locates the branch; a known earlier game cannot
          // become its successor. Never jump across a league phase.
          const last = hasLeague ? i + 2 : rounds.length;
          for (let j=i+1; j<last; j++) {
            const targets = targetsFor(j,m.winner).filter(n => !dateKey(m.date) || !dateKey(n.date) || dateKey(n.date) >= dateKey(m.date));
            if (!targets.length) continue;
            if (targets.length === 1) add(m, targets[0], m.winner, 'winner');
            break;
          }
        }
      }
      // In a coded four-player group only the two opening losses feed game
      // 4, and only the loss in game 3 feeds game 5. Never pick the first
      // subsequent occurrence of that player in an arbitrary group.
      const group = /^(GRP-[A-H])-([1-5])$/.exec(m.bracket_code || '');
      if (group && m.winner?.id) {
        const step = Number(group[2]);
        if (step <= 3) {
          const code = group[1] + (step === 3 ? '-5' : '-4');
          const targets = nodes.filter(n => n.bracket_code === code);
          const loser = participants(m).find(p => p.id && !samePlayer(p, m.winner));
          if (loser && targets.length === 1) add(m, targets[0], loser, 'loser');
        }
      } else if (/双败|雙敗/.test(mainRounds[i].round_name || '') && m.winner?.id) {
        // Uncoded groups still need a first loss. A later appearance after
        // elimination is not evidence of a second transfer.
        for (const p of participants(m).filter(p => p.id && !samePlayer(p, m.winner))) {
          let firstLoss = true;
          for (let j = i - 1; j >= 0 && /双败|雙敗/.test(mainRounds[j].round_name || ''); j--) {
            if (targetsFor(j,p).some(game => !samePlayer(game.winner, p))) { firstLoss = false; break; }
          }
          if (!firstLoss) continue;
          for (let j = i + 1; j < rounds.length && /双败|雙敗/.test(mainRounds[j].round_name || ''); j++) {
            const targets = targetsFor(j, p).filter(n => !dateKey(m.date) || !dateKey(n.date) || dateKey(n.date) >= dateKey(m.date));
            if (!targets.length) continue;
            if (targets.length === 1) add(m, targets[0], p, 'loser');
            break;
          }
        }
      } else if (doubleBranch(mainRounds[i]) === 'winner' && m.winner?.id) {
        for (const p of participants(m).filter(p => p.id && !samePlayer(p, m.winner))) {
          for (let j = i + 1; j < rounds.length; j++) {
            const targets = targetsFor(j,p);
            if (!targets.length) continue;
            if (targets.length === 1 && doubleBranch(mainRounds[j]) === 'loser') add(m, targets[0], p, 'loser');
            break;
          }
        }
      }
      if (data.tournament?.id === 'tianfu' && /小组决赛/.test(mainRounds[i].round_name)) {
        for (const p of participants(m).filter(p => p.id && !samePlayer(p, m.winner))) {
          const targets = (rounds[i + 1] || []).filter(n => hasPlayer(n, p));
          if (targets.length === 1) add(m, targets[0], p, 'loser');
        }
      }
    }));
    return disputed.size ? edges.filter(e => !disputed.has(e)) : edges;
  }
  // Only the single-elimination draw has a unique terminal advancement tree.
  // Keep incomplete draws anchored at their last identified stage; never infer
  // missing games or a route from row order. This is a display copy only.
  function roundsForView(data) {
    // Preserve verified advancement-only nodes in the draw, not ordinary match lists.
    const view = sourceRoundsForView(data, {includeAdvancement: true});
    if (view.listed || view.invalidDoubleDraw) return {...view, orphanRounds: []};
    if (independentRoundFormat(data) || hasUnresolvedLadderRounds(data, view.mainRounds)) return {...view, orphanRounds: []};
    const rounds = view.mainRounds.filter(r => !isRyuseiLadderRound(data, r));
    const ladder = view.mainRounds.filter(r => isRyuseiLadderRound(data, r));
    if (ladder.length && rounds.length === 1 && isFinalRound(rounds[0])) {
      return {...view, mainRounds: rounds, ladderRounds: ladder, orphanRounds: []};
    }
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
    // Ryusei block play qualifies by streak/final survivor, not a binary tree.
    // The separate championship playoff uses the normal fixed bracket;
    // block games remain available in the source-round match list.
    const ladderRounds = mainRounds.filter(r => isRyuseiLadderRound(data, r));
    const playoffRounds = mainRounds.filter(r => !isRyuseiLadderRound(data, r));
    const rule = groupLadderRule(data);
    const hasSeparatePlayoff = rule && ladderRounds.length > 0 && playoffRounds.length > 1
      && playoffRounds.every(r => rule.playoff.test(r.round_name || ''));
    return {...view, mainRounds: hasSeparatePlayoff ? playoffRounds : mainRounds,
      ...(hasSeparatePlayoff ? {ladderRounds} : {}), orphanRounds,
      unclassifiedRounds:[...view.unclassifiedRounds, ...orphanRounds]};
  }
  function unconfirmedLinks(data, view = roundsForView(data), edges = edgesForView(data, view)) {
    const {mainRounds} = view;
    const finalIds = new Set((mainRounds.at(-1)?.matches || []).map(m => m.id));
    const confirmed = new Set(edges.filter(e => e.kind === 'winner').map(e => e.sourceId));
    // `*_series_N` 是番棋聚合出来的展示节点，不是真实对局，本身不参与连线确认。
    return renderedMatches(data, view).filter(m => m.winner?.id && !finalIds.has(m.id) && m.next_match_id &&
      !/_series_\d+$/.test(m.id || '') &&
        !confirmed.has(m.id));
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

  function bracketEdgesForView(data, viewMode, view, baseEdges) {
    if (isIndividualChallengeLadder(data) || isYouthAgeGroupEdition(data) || isAsianGamesMultiEvent(data) || isBeijingMindSportsGames(data) || isChineseMultiSportEdition(data) || isRegionalCompetitionCollection(data) || isTeamCompetition(data)) return [];
    view ??= roundsForView(data);
    // Scheduled and bye links belong to the display only.
    const edges = baseEdges ? baseEdges.slice() : edgesForView(data, view);
    const rounds = view.mainRounds.filter(r => !isRyuseiLadderRound(data, r));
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
      const isByeBracket = !doubleEliminationLanes(rounds, edges) && (size === 24 || size === 48 ||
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
    if (isHistoricalStreakQualifier(data) && !groupLadderRule(data)) return listResult('historical_streak_qualifier');
    if (isParallelClassKnockout(data)) return listResult('parallel_class_knockout');
    if (hasStaggeredEarlyKnockout(data)) return listResult('staggered_early_knockout');
    if (hasHistoricalDoubleLossRoute(data)) return listResult('historical_double_loss_route');
    if (isHistoricalSeriesSequence(data)) return listResult('historical_series_sequence');
    const roundFormat = independentRoundFormat(data);
    if (roundFormat) return listResult(roundFormat);
    if (isTeamCompetition(data, opts.meta)) {
      return {mode: 'team', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'team', plan: null};
    }
    if (foxArchiveDrawView(data)) {
      return {mode: 'archive_graph', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'fox_archive_verified_advancement', plan: null};
    }
    const sourceView = sourceRoundsForView(data, {checkGaps: true, includeAdvancement: true});
    if (sourceView.invalidDoubleDraw) return listResult('invalid_double_draw');
    if (sourceView.listed) return listResult(sourceView.listed.reason);
    const view = opts.view || roundsForView(data);
    if (hasUnresolvedLadderRounds(data, view.mainRounds)) return listResult('unresolved_ladder_rounds');
    const sourceMain = (sourceView.mainRounds || []).filter(r => !view.ladderRounds?.length || !isRyuseiLadderRound(data, r));
    if (!sourceMain.length || sourceMain.every(r => !(r.matches || []).length)) {
      return listResult('empty_main');
    }
    const layout = opts.layout || root.GoViewerLayout || (typeof require === 'function' ? require('./viewer-layout.js') : null);
    const league = opts.league || root.GoViewerLeague || (typeof require === 'function' ? require('./viewer-league.js') : null);
    const baseEdges = edgesForView(data, view);
    const edges = bracketEdgesForView(data, 'wiki', view, baseEdges);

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
    if (unconfirmedLinks(data, view, baseEdges).length) return listResult('unconfirmed_links');
    if (hasBadMainRound(sourceMain)) return listResult('vague_or_placeholder_round');
    const redraw = scheduledRedrawRounds(data, sourceView);
    if (redraw) {
      return {mode: 'draw', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'draw', plan: null, redraw};
    }
    if (data.edition?.draw_policy !== 'fixed' && sourceMain.some(r => (r.matches || []).some(m => legacyDrawTime(m)))) {
      return {mode: 'draw', canRenderBracket: true, substageList: false, useSourceRounds: false, reason: 'published_draw_slots', plan: null};
    }
    if (hasEmptyMiddleRound(sourceMain)) return listResult('empty_middle_round');

    const check = resolveBracketLayoutPlan(sourceMain, data, edges, layout, {allowSmallSingle: false, allowLadder: Boolean(view.ladderRounds?.length)});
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
  // 三位首轮胜者中一人直进决赛。只接受四个明确指向、实际胜者和席位完全吻合的签表。
  function semifinalByeSource(view) {
    const rounds = view?.mainRounds;
    if (rounds?.length !== 3 || rounds[0].matches.length !== 3 ||
        rounds[1].matches.length !== 1 || rounds[2].matches.length !== 1 ||
        !/半决赛|準決勝/.test(rounds[1].round_name || '') || !isFinalRound(rounds[2])) return null;
    const opening = rounds[0].matches, semi = rounds[1].matches[0], final = rounds[2].matches[0];
    const seats = m => participants(m).map(p => p?.id).filter(Boolean);
    const entrants = opening.flatMap(seats);
    if (entrants.length !== 6 || new Set(entrants).size !== 6 || final.next_match_id) return null;
    const feeds = (source, target) => {
      const winner = source.winner?.id || source.winner_id;
      const slot = source.next_slot;
      if (!winner || !seats(source).includes(winner) || source.next_match_id !== target.id ||
          !['black','white','participant_1','participant_2'].includes(slot)) return false;
      const from = dateKey(source.date), to = dateKey(target.date);
      if (from && to && from > to) return false;
      const occupant = target[slot + '_id'] || target[slot]?.id || target[slot + '_player_id'] || target[slot + '_player']?.id;
      return occupant === winner && seats(target).filter(id => id === winner).length === 1;
    };
    const direct = opening.filter(m => feeds(m, final));
    if (direct.length !== 1 || !feeds(semi, final) ||
        opening.filter(m => feeds(m, semi)).length !== 2) return null;
    return direct[0].id;
  }
  function foxArchiveEdges(view, {requireWinnerSlot = false} = {}) {
    const byeSource = requireWinnerSlot && semifinalByeSource(view);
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
          if (next.stage !== stage + 1 && match.id !== byeSource) continue;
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
  function supportsStageDrawView(data, sourceMain, view) {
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
    if (rawMain.length < 2 || data.edition?.draw_policy === 'fixed') return false;
    const rounds = (view || roundsForView(data)).mainRounds || [];
    if (rounds.length < 2) return false;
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

  const api = {
    ...core, leagueRules, isRelayCompetition, groupLadderRule,
    sortGroupLabels, visibleRounds, ryuseiLadderGroups, historicalStreakTable, prelimRegionOf, prelimGroups, prelimGroupOf, prelimGroupTree,
    prelimRoundListLabel, prelimListSections, prelimTreeGroups, PRELIM_REGION_ORDER, stageNodesForRounds, isConfirmedLadder,
    isIndividualChallengeLadder, isHistoricalStreakQualifier, isParallelClassKnockout,
    hasStaggeredEarlyKnockout, hasOpeningGap, hasHistoricalDoubleLossRoute, isHistoricalSeriesSequence, isParallelNecSeries, independentRoundFormat,
    evaluateMainBracket, sourceRoundsForView, roundsForView, foxArchiveDrawView, foxArchiveEdges, semifinalByeSource,
    isFoxArchiveSummary, foxArchiveGameLabel, renderedMatches, edgesForView, unconfirmedLinks,
    doubleEliminationLanes, doubleEliminationBlocks, extractGroupDoubleElimination, scheduledRedrawRounds, advancementPlayer,
    supportsStageDrawView, compareDrawMatches, drawStartTime, drawZone, drawDisplayDateTime,
    groupRoundMatchesForDrawView, asianGamesProjects, asianGamesQualifiers, nationalGamesProjects,
    multiSportProjects, editionFormatChip, bracketEdgesForView, mainStagePlayers
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerModel = api;
})(typeof window === 'undefined' ? globalThis : window);
