/* Read-only career matrix. Never backfill results or infer absence from missing records. */
(function (root) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./viewer-model.js') : root.GoViewerModel;
  const TEAM_IDS = new Set(['nongshim', 'jinro', 'sbs_world', 'zhengguanzhuang', 'jinlongcheng_team']);
  const COUNTRY_LABELS = {CHN: '中国', KOR: '韩国', JPN: '日本', TWN: '中华台北'};
  const COUNTRY_ORDER = ['CHN', 'KOR', 'JPN', 'TWN'];
  const ASIAN_PROJECTS = {mens_individual: '男子个人', mens_team: '男子团体', womens_team: '女子团体'};
  const ASIAN_AWARDS = {1: ['金牌', 'champion'], 2: ['银牌', 'runner'], 3: ['铜牌', 'third'], 4: ['第4名', 'fourth']};
  const CATEGORY_ORDER = {world: 0, women_world: 1, international: 2, domestic: 3};
  const getWorldTier = (meta, data) => typeof M.worldTier === 'function' ? M.worldTier(meta, data) : 0;
  const isStrict = (meta, data) => typeof M.isStrictEvent === 'function' ? M.isStrictEvent(meta, data) : true;
  const JP_TITLE_IDS = new Set([
    'jp_kisei', 'jp_meijin', 'jp_oza', 'jp_tengen', 'jp_gosei', 'jp_jyudan',
    'jp_fhoninbo', 'jp_fmeijin', 'jp_fkisei', 'jp_aidu'
  ]);
  const isJpTitleEvent = (tid, edNum) => JP_TITLE_IDS.has(tid) || (tid === 'jp_honinbo' && Number(edNum) <= 77);
  const isTeam = (data, meta) => (meta.category === 'women_world' && Number.isInteger(meta.competition_tier))
    ? meta.competition_tier === 2
    : TEAM_IDS.has(meta.tournament_id) || M.isTeamCompetition(data, meta);
  const isLeagueRound = round => /循环|循環|リーグ|积分编排/.test(round?.round_name || '');
  const winnerId = m => m.winner?.id || m.winner_id || m.series_winner_id;
  const has = (m, player) => M.hasPlayer(m, player) ||
    [m.black_player_id, m.white_player_id, m.participant_1_id, m.participant_2_id].includes(player.id);

  const categoryOf = (m, d) => m.matrix_category || m.category || d?.tournament?.category || 'world';
  const canShowWomen = p => !Object.hasOwn(p || {}, 'show_women_categories') || p.show_women_categories === true;
  const teamOf = (m, d) => m.matrix_visibility ? m.matrix_visibility === 'team' : isTeam(d, m);
  const nonFormal = /友[谊誼][赛賽]|親善|亲善|表演[赛賽]|热身|熱身|训练[赛賽]|訓練[赛賽]|练习[赛賽]|練習[赛賽]|备战[赛賽]|備戰[赛賽]|赛事汇编|賽事彙編|仅留档|僅留檔|친선/;
  function eligibleForPlayer(m, d, p) {
    const cat = categoryOf(m, d);
    return m.matrix_whitelisted !== false && !m.catalog_excluded && m.matrix_visibility !== 'exclude' && cat !== 'archive_only'
      && (canShowWomen(p) || (cat !== 'women_world' && !m.matrix_women_only)
          || (m.matrix_project === 'womens_team' && Object.hasOwn(m.matrix_asian_projects.womens_team, p.id)))
      && (cat !== 'world' || teamOf(m, d) || isStrict(m, d))
      && !M.isCompilationTournament(m, d)
      && ![m.tournament_name, m.tournament_short, d?.tournament?.name_zh, m.edition_name, d?.edition?.edition_name].some(n => nonFormal.test(n || ''));
  }

  function tournamentCountry(m = {}, d = null) {
    if (categoryOf(m, d) !== 'domestic') return null;
    const raw = Object.hasOwn(m, 'matrix_country') ? m.matrix_country : m.domestic_country || d?.tournament?.domestic_country;
    const code = raw === 'TPE' ? 'TWN' : raw;
    return Object.hasOwn(COUNTRY_LABELS, code) ? code : null;
  }

  function kiinCountry(kiin) {
    const k = String(kiin || '').trim();
    if (!k) return null;
    if (/海峰棋院|台湾棋院|台灣棋院|中国围棋会|中國圍棋會|中華職業圍棋協會/.test(k)) return 'TWN';
    if (/日本棋院|关西棋院|関西棋院/.test(k)) return 'JPN';
    if (/韩国棋院|韓國棋院/.test(k)) return 'KOR';
    if (/中国围棋协会|中國圍棋協會/.test(k)) return 'CHN';
    return null;
  }

  function nationalityCountry(nat) {
    const n = String(nat || '').trim().toUpperCase();
    if (!n) return null;
    if (['CHN', 'CN', 'HKG', 'HK', '中国', '中國', '香港', '中国香港', '中國香港'].includes(n)) return 'CHN';
    if (['JPN', 'JP', '日本'].includes(n)) return 'JPN';
    if (['KOR', 'KR', '韩国', '韓國'].includes(n)) return 'KOR';
    if (['TPE', 'TWN', 'TW', '中华台北', '中華台北', '中国台北', '中國台北', '台湾', '台灣', '臺灣'].includes(n)) return 'TWN';
    return null;
  }

  function stageLabel(round, data, meta) {
    const name = String(round.round_name || '');
    const tid = meta?.tournament_id || data?.tournament?.id || '';
    const edNum = meta?.edition_number ?? data?.edition?.edition_number;
    if ((!isLeagueRound(round) && /挑战者决定|挑戰者決定|挑戦者決定/.test(name))
      || (isJpTitleEvent(tid, edNum) && /^本戦(?:トーナメント)?[｜|]決勝$/.test(name))) {
      return {label: '挑决', size: 3, turn: 0};
    }
    if (M.isFinalRound(round)) return {label: '决赛', size: 2, turn: 0};
    if (/半决赛|準決勝|准决赛/.test(name)) return {label: '4强', size: 4, turn: 0};
    if (/準々決勝/.test(name)) return {label: '8强', size: 8, turn: 0};
    const size = /(\d+)\s*[强強]/.exec(name);
    if (size) return {label: `${size[1]}强`, size: Number(size[1]), turn: 0};
    if (/循环圈|循環圈/.test(name)) return {label: '循环圈', size: null, turn: 0};
    const turn = /第\s*(\d+)\s*[轮輪]|(\d+)\s*回戦/.exec(name);
    if (turn) {
      const num = Number(turn[1] || turn[2]);
      return {label: `第${num}轮`, size: null, turn: num};
    }
    return {label: '本赛', size: null, turn: 0};
  }

  function editionResult(meta, data, player, today) {
    data = data || {edition: meta, rounds: [], tournament: {}};
    const edition = data.edition || meta;
    const team = teamOf(meta, data);
    if (!eligibleForPlayer(meta, data, player)) return null;
    const rounds = data.rounds || [];
    const entries = rounds.flatMap(round => (round.matches || []).filter(m => has(m, player)).map(match => ({round, match})));
    const formal = entries.filter(({round, match}) => !nonFormal.test(round.round_name || '')
      && !['archive_only', 'unofficial'].includes(match.statistics_scope) && match.placeholder !== true);
    const preliminary = formal.some(({round}) => M.isPrelimRound(round));
    const official = formal.filter(({round}) => !M.isPrelimRound(round)
      && (!M.isSideEventRound(round) || M.isPlacementRound(round))
      && (!M.isUnclassifiedRound(round) || (team && /^赛果记录[｜|]/.test(round.round_name || ''))));
    const main = official.filter(({match}) => match.match_status !== 'scheduled' && (M.hasResult(match) || winnerId(match)));
    const podium = team ? null : [
      ['champion', 'champion_id', '冠军', 'champion'], ['runner_up', 'runner_up_id', '亚军', 'runner'],
      ['third_place', 'third_place_id', '季军', 'third'], ['fourth_place', 'fourth_place_id', '殿军', 'fourth']
    ].find(([key, field]) => (data[key]?.id || edition[field] || meta[field]) === player.id);
    let groupPodium = null;
    const podiumGroups = data.podium_groups?.length ? data.podium_groups : (meta.matrix_podium_groups || []);
    if (!team && !podium) {
      for (const [key, column, label, tone] of [
        ['champion', 'champion_id', '冠军', 'champion'], ['runner_up', 'runner_up_id', '亚军', 'runner'],
        ['third_place', 'third_place_id', '季军', 'third'], ['fourth_place', 'fourth_place_id', '殿军', 'fourth']
      ]) {
        const g = podiumGroups.find(g => (g[key]?.id || g[column]) === player.id);
        if (g) {
          groupPodium = {label, tone, groupLabel: g.group_label || g.group_key || ''};
          break;
        }
      }
    }
    if (!main.length && !podium && !groupPodium) {
      const enteredMain = official.length || meta.matrix_qualified_player_ids?.includes(player.id);
      if (!enteredMain && !preliminary) return null;
      return {editionId: meta.id, year: Number(meta.year), label: enteredMain ? '本赛' : '预选',
        team, detail: enteredMain ? '已确认进入本赛，暂无本赛赛果' : '有预选参赛记录，未确认进入本赛'};
    }
    const champion = data.champion?.id || edition.champion_id || meta.champion_id || data.team_competition?.champion?.id
      || podiumGroups.some(g => g.champion?.id || g.champion_id);
    const ongoing = !champion && (['ongoing', '进行中'].includes(edition.status) ||
      String(edition.end_date || edition.start_date || '') > today ||
      (data.matrix_has_scheduled ?? rounds.some(r => (r.matches || []).some(m => M.matchStatus(m) === 'scheduled'))));
    const games = [...new Map(main.map(e => [e.match.id, e.match])).values()];
    const wins = games.filter(m => !M.isNoResult(m) && winnerId(m) === player.id).length;
    const losses = games.filter(m => !M.isNoResult(m) && winnerId(m) && winnerId(m) !== player.id).length;
    const noResults = games.filter(M.isNoResult).length;
    const pending = official.filter(({match}) => !M.hasResult(match) && !winnerId(match)).length;
    let label, tone = '', size = null, detail = '';
    if (team && games.length) {
      label = `${wins}:${losses}`;
      detail = `战绩：${wins}胜${losses}负${noResults ? `，${noResults}局无胜负` : ''}${pending ? `，${pending}局未决` : ''}`;
    } else if (podium) {
      label = podium[2]; tone = podium[3];
      detail = '已确认名次';
    } else if (groupPodium) {
      label = groupPodium.label; tone = groupPodium.tone;
      detail = groupPodium.groupLabel ? `${groupPodium.groupLabel}组名次` : '分组名次';
    } else if (main.length) {
      const staged = main.filter(e => !/季军|季軍|三四名|三、四名|三位|3位/.test(e.round.round_name || ''));
      // Use the furthest explicit stage, not dates or counts of incomplete brackets.
      const withStage = staged.map(e => ({...e, stage: stageLabel(e.round, data, meta)}));
      const sized = withStage.filter(e => e.stage.size);
      const last = sized.length ? sized.sort((a, b) => a.stage.size - b.stage.size)[0]
        : withStage.slice().sort((a, b) => (b.stage.turn || 0) - (a.stage.turn || 0) || Number(b.round.round_order) - Number(a.round.round_order))[0];
      const stage = last ? last.stage : {label: '本赛', size: null, turn: 0};
      size = stage.size; label = stage.label;
      if (size === 4) tone = 'fourth';
      const latest = last ? games.filter(m => main.some(e => e.match === m && stageLabel(e.round, data, meta).label === stage.label)) : [];
      if (latest.length && latest.every(M.isNoResult)) { label = '无胜负'; tone = ''; }
      else if (pending && official.some(({round, match}) => stageLabel(round, data, meta).label === stage.label && !M.hasResult(match))) label += '·待定';
      else if (latest.length && latest.every(m => winnerId(m) === player.id)) label += size === 2 ? '·待定' : '·晋级';
      detail = '按本赛轮次显示';
    }
    // Italics require completed, decisive games and an actual loss. A missing
    // result, a no-result game, or a summary-only title is never a zero-win exit.
    const zeroWins = !podium && !groupPodium && !team && !!size && wins === 0 && losses > 0 && pending === 0 && noResults === 0 &&
      games.every(m => !m.series_score && !m.isSeries);
    const exclusions = (data.review_exclusions || []).filter(e => (e.status === 'locked' || e.exclude_from_correction) &&
      (podium || groupPodium || entries.some(({round, match}) => (e.round_ids || []).includes(round.id) || (e.match_ids || []).includes(match.id))));
    const preserved = exclusions.length ? '受保护棋局' : '';
    const relayFinisher = team && meta.matrix_relay_finisher_id === player.id;
    const nongshimStreak = team && meta.tournament_id === 'nongshim' && Object.hasOwn(meta.matrix_nongshim_win_streaks || {}, player.id)
      ? meta.matrix_nongshim_win_streaks[player.id] : 0;
    return {editionId: meta.id, year: Number(meta.year), label, tone, ongoing, zeroWins, team, relayFinisher, nongshimStreak,
      detail: [detail, relayFinisher ? '终结：赢下夺冠一局' : '', nongshimStreak >= 5 ? `${nongshimStreak}连胜` : '', noResults && !team ? `${noResults}局无胜负` : '', preserved, edition.finals_score && (podium || groupPodium) ? `决赛 ${edition.finals_score}` : ''].filter(Boolean).join('；')};
  }

  function resolveDomestic(index, allData, player, today = new Date().toISOString().slice(0, 10)) {
    const counts = {CHN: 0, KOR: 0, JPN: 0, TWN: 0};
    for (const meta of index || []) {
      const data = allData ? allData[meta.id] : null;
      const country = tournamentCountry(meta, data);
      if (!country) continue;
      if (editionResult(meta, data, player, today)) counts[country] += 1;
    }
    const kc = kiinCountry(player?.default_kiin);
    const nc = nationalityCountry(player?.nationality);
    const ranked = COUNTRY_ORDER.filter(code => counts[code] > 0)
      .sort((a, b) => counts[b] - counts[a] || COUNTRY_ORDER.indexOf(a) - COUNTRY_ORDER.indexOf(b));
    let primaryCountry = null;
    if (kc && counts[kc] > 0) primaryCountry = kc;
    else if (nc && counts[nc] > 0) primaryCountry = nc;
    else if (ranked.length) primaryCountry = ranked[0];
    const countries = primaryCountry ? [{code: primaryCountry, label: COUNTRY_LABELS[primaryCountry], count: counts[primaryCountry]}] : [];
    for (const code of ranked) {
      if (code !== primaryCountry) {
        countries.push({code, label: COUNTRY_LABELS[code], count: counts[code]});
      }
    }
    return {
      primaryCountry,
      primaryLabel: COUNTRY_LABELS[primaryCountry],
      countries,
    };
  }

  function build(index, allData, player, {category = 'all', country = null, today = new Date().toISOString().slice(0, 10)} = {}) {
    const resolvedCountry = category === 'domestic'
      ? country || resolveDomestic(index, allData, player, today).primaryCountry : null;
    // Keep canonical edition links but group the mixed-format Asian Games by
    // official medal project. No generic edition result may count these boards.
    const byProject = (index || []).flatMap(meta => meta.tournament_id !== 'asian_games' ? [meta]
      : Object.keys(ASIAN_PROJECTS).filter(project => Object.hasOwn(meta.matrix_asian_projects || {}, project))
        .map(project => ({...meta, matrix_project: project, matrix_women_only: project === 'womens_team',
          matrix_visibility: project === 'mens_individual' ? 'individual' : 'team',
          tournament_short: (meta.tournament_short || meta.tournament_name) + '·' + ASIAN_PROJECTS[project]})));
    const eligible = byProject.filter(e => {
      const d = allData?.[e.id];
      if (!eligibleForPlayer(e, d, player)) return false;
      const cat = categoryOf(e, d);
      if (category === 'domestic') return !!resolvedCountry && tournamentCountry(e, d) === resolvedCountry;
      const scope = cat === 'cross_region' || (cat === 'world' && teamOf(e, d)) ? 'international' : cat;
      return ['world', 'women_world', 'international'].includes(scope) && (category === 'all' || scope === category);
    });
    const results = new Map();
    const resultKey = meta => JSON.stringify([meta.id, meta.matrix_project || null]);
    for (const meta of eligible) {
      let result;
      if (meta.matrix_project) {
        const entry = meta.matrix_asian_projects[meta.matrix_project]?.[player.id];
        if (entry) {
          const [label, tone] = ASIAN_AWARDS[entry.rank] || [entry.rank ? '第' + entry.rank + '名' : (entry.stage || '参赛'), ''];
          result = {editionId: meta.id, year: Number(meta.year), label, tone, team: teamOf(meta),
            medalRank: entry.rank, detail: [ASIAN_PROJECTS[meta.matrix_project], entry.team, label].filter(Boolean).join(' · ')};
        }
      } else result = editionResult(meta, allData?.[meta.id], player, today);
      if (result) results.set(resultKey(meta), result);
    }
    const yearsFound = [...results.values()].map(r => r.year).filter(y => Number.isInteger(y) && y > 0);
    if (!yearsFound.length) return {years: [], rows: [], results: [...results.values()], country: resolvedCountry};
    const start = Math.min(...yearsFound), end = Math.max(...yearsFound);
    const years = Array.from({length: end - start + 1}, (_, i) => start + i);
    const groups = new Map();
    for (const e of eligible) {
      const key = JSON.stringify([e.tournament_id, e.matrix_project || null, teamOf(e, allData?.[e.id])]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(e);
    }
    const rows = [...groups.values()].filter(eds => eds.some(e => results.has(resultKey(e)))).map(editions => {
      const first = editions[0];
      const id = first.matrix_project ? first.tournament_id + ':' + first.matrix_project : first.tournament_id;
      const team = teamOf(first, allData?.[first.id]);
      const cat = categoryOf(first, allData?.[first.id]);
      const tier = cat === 'world' ? Math.max(...editions.map(e => getWorldTier(e, allData ? allData[e.id] : null)))
        : cat === 'women_world' ? Math.min(...editions.map(e => e.competition_tier ?? 1)) : 0;
      const minYear = Math.min(...editions.map(e => Number(e.year) || 9999));
      const name = editions[0].tournament_short || editions[0].tournament_name;
      const cells = years.map(year => ({year, editions: editions.filter(e => Number(e.year) === year).map(e => ({
        meta: e, result: results.get(resultKey(e)) || null
      }))}));
      return {id, name, category: cat, team, medalEvent: !!first.matrix_project, worldTier: tier, minYear, cells};
    }).sort((a, b) => {
      if (a.team !== b.team) return Number(a.team) - Number(b.team);
      const ca = CATEGORY_ORDER[a.category] ?? 9;
      const cb = CATEGORY_ORDER[b.category] ?? 9;
      if (ca !== cb) return ca - cb;
      if ((a.category === 'world' || a.category === 'women_world') && a.worldTier !== b.worldTier) return a.worldTier - b.worldTier;
      if (a.minYear !== b.minYear) return a.minYear - b.minYear;
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
    });
    rows.forEach(r => delete r.minYear);
    return {years, rows, results: [...results.values()], country: resolvedCountry};
  }

  const cleanTeam = text => String(text || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  const displayProject = text => {
    const i = text.indexOf('|');
    return i === -1 ? '' : text.slice(0, i).trim();
  };

  // Keep team identity scoped to the event and region; same city or source rank is not identity.
  function groupCareerHonors(entries) {
    const rows = [];
    const groups = new Map();
    const sorted = [...entries].sort((a, b) => (b.year || 0) - (a.year || 0) ||
      (b.edition_number || 0) - (a.edition_number || 0));
    for (const honor of sorted) {
      const id = honor.tournament_id;
      const kind = honor.honor_kind;
      const team = cleanTeam(honor.team_name);
      const isTeamHonor = kind === '团体冠军';
      const isPairHonor = kind === '混双冠军';
      const groupByTeam = id && team && (isTeamHonor || isPairHonor);
      const podiumGroup = cleanTeam(honor.podium_group_label);
      const groupByEvent = id && (podiumGroup || (id === 'fox_popularity_open' && kind === '人气赛'));
      if (!honor.edition_id || (!groupByTeam && !groupByEvent)) {
        rows.push({honor, editions: [honor]});
        continue;
      }
      const alias = isTeamHonor && cleanTeam(honor.team_alias);
      const project = isTeamHonor && (cleanTeam(honor.team_project) || displayProject(team));
      const region = cleanTeam(honor.team_region).toLowerCase();
      const nameKey = cleanTeam(alias || team).toLowerCase();
      const key = JSON.stringify([id, kind, project, region, Boolean(alias), nameKey, podiumGroup]);
      const displayName = alias ? (project ? `${project}｜${alias}` : alias) : honor.team_name;
      let row = groups.get(key);
      if (!row) {
        row = {honor: displayName ? {...honor, team_name: displayName} : honor, editions: [], seenEditions: new Set()};
        groups.set(key, row);
        rows.push(row);
      }
      if (!row.seenEditions.has(honor.edition_id)) {
        row.seenEditions.add(honor.edition_id);
        row.editions.push(honor);
      }
    }
    return rows.map(({honor, editions}) => ({honor, editions}));
  }

  const api = {
    build,
    canShowWomen,
    groupCareerHonors,
    editionResult,
    tournamentCountry,
    resolveDomestic,
    countryLabel: code => COUNTRY_LABELS[code] || ''
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerCareer = api;
})(typeof window === 'undefined' ? globalThis : window);
