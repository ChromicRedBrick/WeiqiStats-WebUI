/* One flag mapping for every viewer surface; all images are local and retain their proportions. */
(function (root) {
  const countries = {
    ARG:'阿根廷', BRA:'巴西', CAN:'加拿大', CHN:'中国', CZE:'捷克', FRA:'法国', GBR:'英国',
    GER:'德国', HKG:'中国香港', INA:'印度尼西亚', ISR:'以色列', JPN:'日本', KOR:'韩国',
    MAS:'马来西亚', NED:'荷兰', POL:'波兰', ROM:'罗马尼亚', RUS:'俄罗斯', SGP:'新加坡',
    SVK:'斯洛伐克', THA:'泰国', TPE:'中国台湾', UKR:'乌克兰', USA:'美国', VNM:'越南',
    AUS:'澳大利亚', AUT:'奥地利', AZE:'阿塞拜疆', BEL:'比利时', BIH:'波黑', BLR:'白俄罗斯',
    BRN:'文莱', BUL:'保加利亚', CHI:'智利', CRC:'哥斯达黎加', CRO:'克罗地亚', DEN:'丹麦',
    ECU:'厄瓜多尔', ESP:'西班牙', EUR:'欧洲', FIN:'芬兰', HUN:'匈牙利', IND:'印度', IRL:'爱尔兰',
    ITA:'意大利', LTU:'立陶宛', LUX:'卢森堡', MAC:'中国澳门', MAR:'摩洛哥', MEX:'墨西哥', MNG:'蒙古',
    NOR:'挪威', NZL:'新西兰', POR:'葡萄牙', PRK:'朝鲜', RSA:'南非', SLO:'斯洛文尼亚',
    SRB:'塞尔维亚', SUI:'瑞士', SWE:'瑞典', VEN:'委内瑞拉'
  };
  const aliases = {
    AR:'ARG', BR:'BRA', CA:'CAN', CN:'CHN', CZ:'CZE', FR:'FRA', GB:'GBR', UK:'GBR',
    GT:'GTM', DE:'GER', DEU:'GER', HK:'HKG', ID:'INA', IDN:'INA', IL:'ISR', JP:'JPN', KR:'KOR',
    MY:'MAS', MYS:'MAS', NL:'NED', NLD:'NED', PL:'POL', RO:'ROM', ROU:'ROM', RU:'RUS',
    SG:'SGP', SIN:'SGP', SK:'SVK', TH:'THA', TW:'TPE', TWN:'TPE', UA:'UKR', US:'USA', VN:'VNM', VIE:'VNM',
    AU:'AUS', AT:'AUT', AZ:'AZE', BE:'BEL', BA:'BIH', BY:'BLR', BN:'BRN', BG:'BUL',
    CL:'CHI', CHL:'CHI', CR:'CRC', CRI:'CRC', HR:'CRO', HRV:'CRO', DK:'DEN', DNK:'DEN',
    EC:'ECU', ES:'ESP', FI:'FIN', HU:'HUN', IN:'IND', IE:'IRL', IT:'ITA', LT:'LTU', LU:'LUX',
    MO:'MAC', MA:'MAR', MX:'MEX', MN:'MNG', NO:'NOR', NZ:'NZL', PT:'POR', PRT:'POR',
    KP:'PRK', ZA:'RSA', ZAF:'RSA', SI:'SLO', SVN:'SLO', RS:'SRB', CH:'SUI', CHE:'SUI',
    SE:'SWE', VE:'VEN',
    '中国':'CHN', '中國':'CHN', '韩国':'KOR', '韓國':'KOR', '日本':'JPN',
    '中国台湾':'TPE', '中國台灣':'TPE', '中國臺灣':'TPE', '中华台北':'TPE', '中华臺北':'TPE', '中華臺北':'TPE', '中華台北':'TPE', '中国台北':'TPE', '中國台北':'TPE', '台湾':'TPE', '台灣':'TPE', '臺灣':'TPE',
    '香港':'HKG', '中国香港':'HKG', '中國香港':'HKG', '美国':'USA', '美國':'USA',
    '新加坡':'SGP', '马来西亚':'MAS', '馬來西亞':'MAS', '印尼':'INA', '印度尼西亚':'INA',
    '危地马拉':'GTM', '欧洲':'EUR', '歐洲':'EUR', 'EUROPE':'EUR'
  };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[ch]);
  function normalize(value) {
    const code = String(value || '').trim().toUpperCase();
    return aliases[code] || code;
  }
  // Verified representative-team events; regions alone are not team identities.
  const representativeEvents = new Set([
    'nongshim', 'bw_t_216db9a7f0', 'nongshim_cn_kr_classic', 'jinro', 'sbs_world',
    'huanglongshi', 'zhengguanzhuang', 'bw_t_582a9ae4b4', 'bw_t_7988786d24',
    'bw_t_951332c48b', 'cn_jp_super', 'hist_cn_9fd14e2a1f90', 'hist_cn_417cdc388024',
    'asian_games', 'bw_t_1503063acb', 'bw_t_b6e33c1d0a', 'bw_t_83c0fbab27',
    'bw_t_b4799dc50a', 'bw_t_bb234f0661',
    'csk_cup', 'jinlongcheng_team', 'guksu_mountains', 'guksu_mountains_pair', 'okage_w', 'kr_sinan_senior',
    'bw_t_ce1ce0a243', 'bw_t_01c6c05d4e', 'bw_t_e2045dc48d', 'zh_kr_women_young',
    'bw_t_fd479b2008', 'huludao_bgy_masters', 'tw_cpga_korea_elite_exchange',
    'archive_pair_aimag', 'archive_pair_baoshan_veterans',
    'archive_pair_huaian_imsa', 'archive_pair_imsa_huaian', 'archive_pair_sportaccord',
  ]);
  function pairCode(members) {
    if (members?.length !== 2) return '';
    const [a, b] = members.map(p => normalize(p?.nationality));
    return a === b && Object.hasOwn(countries, a) ? a : '';
  }
  function teamCode(context, team) {
    const projectedRepresentative=Boolean(context?.project_key && context?.representative_multi_event);
    if (team?.pair && !projectedRepresentative) return pairCode(team.pair.members);
    const tid = typeof context === 'string' ? context : context?.tournament?.id || context?.tournament_id;
    if (!representativeEvents.has(tid) && !projectedRepresentative) return '';
    const region = normalize(team?.region);
    return Object.hasOwn(countries, region) ? region : '';
  }
  function teamHtml(context, team) {
    const region = teamCode(context, team);
    return region ? markup(region) : '';
  }
  const textLabels = {
    ARM:'亚美尼亚', CYP:'塞浦路斯', URU:'乌拉圭', COL:'哥伦比亚',
    PER:'秘鲁', PHI:'菲律宾', TCH:'捷克斯洛伐克', YUG:'南斯拉夫', GTM:'危地马拉',
    CIV:'科特迪瓦', CUB:'古巴', MDG:'马达加斯加', NIC:'尼加拉瓜', PAN:'巴拿马', TUR:'土耳其'
  };
  function info(value) {
    const code = normalize(value), name = countries[code];
    // AI shares the flag slot and offline asset bundle, but is never a team region.
    if (code === 'AI') return {code, name:'AI', title:'围棋 AI', file:'assets/flags/AI.svg'};
    if (Object.hasOwn(textLabels, code)) return {code, name:textLabels[code], title:textLabels[code]};
    if (name) return {code, name, file:`assets/flags/${code}.svg`,
      title: name};
    return {code:code || 'UNK', name:code && code !== 'UNK' ? code : '—', title:'地区未知'};
  }
  const preferenceKey = 'go_player_flag_basis_v1';
  const normalizeBasis = value => value === 'nationality' || value === 'hidden' ? value : 'association';
  let basis = 'association';
  try { basis = normalizeBasis(root.localStorage?.getItem(preferenceKey)); } catch (_) {}
  const syncBasisAttribute = () => root.document?.documentElement?.setAttribute('data-player-flag-basis', basis);
  syncBasisAttribute();
  // Separate from the display-only player flag setting.
  const opponentBasisKey = 'go_opponent_region_basis_v1';
  const opponentCaptionKey = 'go_opponent_region_export_caption_v1';
  function readPreference(key) {
    try { return root.localStorage?.getItem(key); } catch (_) { return null; }
  }
  let opponentBasis = readPreference(opponentBasisKey) === 'nationality' ? 'nationality' : 'association';
  let opponentCaption = readPreference(opponentCaptionKey) === '1';
  function setOpponentRegionSettings(key, value, persist = true) {
    if (key === opponentBasisKey) opponentBasis = value === 'nationality' ? 'nationality' : 'association';
    if (key === opponentCaptionKey) opponentCaption = value === '1';
    if (persist) {
      try { root.localStorage?.setItem(key, value); } catch (_) {}
    }
    if (root.dispatchEvent && root.CustomEvent) root.dispatchEvent(new root.CustomEvent(
      key === opponentBasisKey ? 'go:opponent-region-basis-changed' : 'go:opponent-region-caption-changed'));
  }
  function associationCountry(value) {
    const name = String(value || '').trim();
    if (/海峰棋院|台湾棋院|台灣棋院|臺灣棋院|中国围棋会|中國圍棋會|中華職業圍棋協會|中华职业围棋协会/.test(name)) return 'TPE';
    if (/日本棋院|关西棋院|関西棋院|關西棋院/.test(name)) return 'JPN';
    if (/韩国棋院|韓國棋院/.test(name)) return 'KOR';
    if (/中国围棋协会|中國圍棋協會|中国棋院|中國棋院/.test(name)) return 'CHN';
    if (/欧洲围棋联盟|歐洲圍棋聯盟|European Go Federation/i.test(name)) return 'EUR';
    if (/美国围棋协会|美國圍棋協會|American Go Association/i.test(name)) return 'USA';
    if (/阿根廷围棋协会|阿根廷圍棋協會/.test(name)) return 'ARG';
    if (/俄罗斯围棋协会|俄羅斯圍棋協會/.test(name)) return 'RUS';
    if (/香港围棋协会|香港圍棋協會/.test(name)) return 'HKG';
    if (/巴西围棋协会|巴西圍棋協會/.test(name)) return 'BRA';
    if (/马来西亚围棋协会|馬來西亞圍棋協會/.test(name)) return 'MAS';
    if (/新加坡围棋协会|新加坡圍棋協會/.test(name)) return 'SGP';
    if (/越南围棋协会|越南圍棋協會/.test(name)) return 'VNM';
    return '';
  }
  function affiliationLabels(affiliations) {
    return (affiliations || []).filter(period => period?.kiin).slice()
      .sort((a, b) => String(a.start_date || '').localeCompare(String(b.start_date || '')))
      .map(({kiin, role, start_date: start, end_before: end}) => {
        const range = start && end ? start + ' 至 ' + end + ' 前'
          : start ? start + ' 起' : end ? end + ' 前' : '';
        const details = [role, range].filter(Boolean).join('，');
        return details ? kiin + '（' + details + '）' : kiin;
      });
  }
  function dateBounds(value) {
    const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(String(value || '').trim());
    if (!m) return null;
    const y = +m[1], month = +(m[2] || 1), day = +(m[3] || 1);
    const start = new Date(Date.UTC(y, month - 1, day));
    if (start.getUTCFullYear() !== y || start.getUTCMonth() !== month - 1 || start.getUTCDate() !== day) return null;
    const end = m[3] ? start : m[2] ? new Date(Date.UTC(y, month, 0)) : new Date(Date.UTC(y, 11, 31));
    return [start.getTime(), end.getTime()];
  }
  function periodCoverage(period, when) {
    if (!when || (!period.start_date && !period.end_before)) return null;
    const start = period.start_date ? dateBounds(period.start_date) : null;
    const end = period.end_before ? dateBounds(period.end_before) : null;
    if ((period.start_date && !start) || (period.end_before && !end)) return null;
    if ((start && when[1] < start[0]) || (end && when[0] >= end[1])) return null;
    return (!start || when[0] >= start[1]) && (!end || when[1] < end[0]) ? 'certain' : 'possible';
  }
  function datedAssociations(periods, when) {
    if (!when) return [];
    return (periods || []).filter(period => periodCoverage(period, when) === 'certain')
      .map(period => period.kiin).filter(Boolean);
  }
  // One display policy for match lists, charts, replay and exports. Unlike
  // statistics, known event representation is allowed to override the academy.
  function playerCountry(player, match, when) {
    if (!player) return '';
    if (!match) return associationCountry(player.default_kiin);
    if (player.id && match.opponent?.id === player.id && match.opponentAssociationCountry) {
      return match.opponentAssociationCountry;
    }
    if (Array.isArray(match.subgames) && match.subgames.length) {
      const countries = match.subgames.map(game => playerCountry(player, game));
      return countries[0] && countries.every(code => code === countries[0]) ? countries[0] : '';
    }
    const id = player.id;
    const black = match.black_player?.id || match.black_player_id;
    const white = match.white_player?.id || match.white_player_id;
    const recorded = id && associationCountry(id === black ? match.black_association : id === white ? match.white_association : '');
    if (recorded) return recorded;

    const periods = Array.isArray(player.affiliations) ? player.affiliations : [];
    const dated = periods.filter(period => period.start_date || period.end_before);
    const gameBounds = when === undefined ? dateBounds(match.date) : when;
    const possible = new Set(), certain = new Set();
    if (gameBounds) for (const period of dated) {
      const coverage = periodCoverage(period, gameBounds);
      if (!coverage) continue;
      const code = associationCountry(period.kiin);
      possible.add(code);
      if (coverage === 'certain') certain.add(code);
    }
    if (possible.size === 1 && certain.size === 1) return [...certain][0];
    // Never extend today's academy into a known historical gap or an
    // ambiguous transfer. A lone, non-dated academy is usable otherwise.
    if (dated.length) return '';
    const known = new Set(periods.map(period => associationCountry(period.kiin)));
    if (known.size) return known.size === 1 ? [...known][0] : '';
    return Array.isArray(player.affiliations) ? associationCountry(player.default_kiin) : '';
  }
  function markup(value) {
    const flag = info(value);
    return flag.file ? `<img class="country-flag" src="${flag.file}" alt="${flag.name}" title="${flag.title}" data-country="${flag.code}" width="24" height="16">`
      : `<span class="country-label" title="${escape(flag.title)}" data-country="${escape(flag.code)}">${escape(flag.name)}</span>`;
  }
  // Verified representation is scoped to the cited game, not a nationality or a kiin.
  const representations = {
    bw_m_566309: {player: 'pro_620872d5bd322a32', country: 'EUR', source: 'https://www.eurogofed.org/overview-of-european-go-in-2024/'},
    bw_m_584686: {player: 'pro_620872d5bd322a32', country: 'EUR', source: 'https://www.eurogofed.org/ting-li-1p-at-the-8th-wu-qingyuan-cup/'},
    bw_e_7d486bb086_main_r1_m05: {player: 'pro_620872d5bd322a32', country: 'EUR', source: 'https://www.nihonkiin.or.jp/match/goseigen/009.html'},
  };
  function representation(player, match) {
    if (!player?.id || !match) return null;
    if (Array.isArray(match.subgames) && match.subgames.length) {
      const found = match.subgames.map(game => representation(player, game));
      return found[0] && found.every(item => item?.country === found[0].country) ? found[0] : null;
    }
    const item = Object.hasOwn(representations, match.id ?? match.match_id) ? representations[match.id ?? match.match_id] : null;
    return item?.player === player.id ? item : null;
  }
  function playerMarkup(nationality, association, attrs, represented) {
    if (basis === 'hidden') return `<span${attrs} hidden></span>`;
    return markup(represented || (basis === 'association' && association ? association : nationality)).replace(/^(<\w+)/, '$1' + attrs);
  }
  function html(value, match, options) {
    if (!value || typeof value !== 'object') return markup(value);
    if (value.profile_type === 'pair') {
      const region = pairCode(value.members);
      return region ? html({nationality: region}, null, {teamRegion: region}) : '';
    }
    const nat = value.nationality || '';
    // Search/annual results already batch-loaded histories; omission means
    // no archived periods, not a need to issue one profile request per row.
    const profile = options?.hydratedList && !Array.isArray(value.affiliations)
      ? {...value, affiliations: []} : value;
    const association = playerCountry(profile, match);
    const teamRegion = normalize(options?.teamRegion);
    const represented = representation(value, match)?.country || (countries[teamRegion] ? teamRegion : '');
    const needsHistory = !represented && !association && match?.date && value.id && !Array.isArray(profile.affiliations)
      && !match.subgames?.length;
    const attrs = ` data-player-flag-nationality="${escape(nat)}" data-player-flag-association="${escape(association)}"` +
      (needsHistory ? ` data-player-flag-id="${escape(value.id)}" data-player-flag-date="${escape(match.date || '')}"` : '') +
      (represented ? ` data-player-flag-representation="${escape(represented)}"` : '');
    if (needsHistory && basis === 'association') scheduleHistory();
    return playerMarkup(nat, association, attrs, represented);
  }
  const historyCache = new Map();
  let historyTimer;
  function scheduleHistory() {
    if (!root.document || historyTimer) return;
    historyTimer = root.setTimeout(() => { historyTimer = null; loadHistories(); }, 0);
  }
  async function loadHistories() {
    if (basis !== 'association' || !root.GoStatsDataClient?.player) return;
    const elements = [...root.document.querySelectorAll('[data-player-flag-id]')];
    const ids = [...new Set(elements.map(el => el.dataset.playerFlagId))];
    let cursor = 0;
    async function worker() {
      while (cursor < ids.length) {
        const id = ids[cursor++];
        if (!historyCache.has(id)) {
          historyCache.set(id, Promise.resolve(root.GoStatsDataClient.player(id, {page_size: 1}))
            .then(profile => {
              const player = profile?.player;
              return player ? {id, default_kiin: player.default_kiin,
                affiliations: Array.isArray(player.affiliations) ? player.affiliations : []} : null;
            }).catch(() => { historyCache.delete(id); return null; }));
        }
        const profile = await historyCache.get(id);
        if (basis !== 'association' || !profile) continue;
        root.document.querySelectorAll('[data-player-flag-id]').forEach(el => {
          if (el.dataset.playerFlagId !== id) return;
          const country = playerCountry(profile, {date: el.dataset.playerFlagDate});
          if (country) el.dataset.playerFlagAssociation = country;
          replaceFlag(el);
        });
      }
    }
    await Promise.all(Array.from({length: Math.min(6, ids.length)}, worker));
  }
  function replaceFlag(el) {
    const nat = el.dataset.playerFlagNationality, association = el.dataset.playerFlagAssociation;
    const attrs = [...el.attributes].filter(attr => attr.name.startsWith('data-player-flag-'))
      .map(attr => ` ${attr.name}="${escape(attr.value)}"`).join('');
    el.outerHTML = playerMarkup(nat, association, attrs, el.dataset.playerFlagRepresentation);
  }
  function setBasis(value) {
    basis = normalizeBasis(value);
    syncBasisAttribute();
    try { root.localStorage?.setItem(preferenceKey, basis); } catch (_) {}
    if (root.document) root.document.querySelectorAll('[data-player-flag-nationality]').forEach(replaceFlag);
    if (basis === 'association') scheduleHistory();
    if (root.dispatchEvent && root.CustomEvent) root.dispatchEvent(new root.CustomEvent('go:flag-basis-changed', {detail: basis}));
  }
  if (root.addEventListener) root.addEventListener('storage', event => {
    if (event.key === preferenceKey) setBasis(event.newValue);
    if (event.key === opponentBasisKey || event.key === opponentCaptionKey) {
      setOpponentRegionSettings(event.key, event.newValue, false);
    }
  });
  const api = {countries, aliases, normalize, info, html, teamCode, teamHtml, associationCountry, dateBounds, datedAssociations,
    playerCountry, representation, affiliationLabels, setBasis,
    getBasis: () => basis, loadHistories,
    getOpponentRegionBasis: () => opponentBasis,
    opponentRegions: (nationality, association) => opponentBasis === 'association' ? association : nationality,
    setOpponentRegionBasis: value => setOpponentRegionSettings(opponentBasisKey, value),
    getOpponentRegionCaption: () => opponentCaption,
    setOpponentRegionCaption: value => setOpponentRegionSettings(opponentCaptionKey, value ? '1' : '0')};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerFlags = api;
})(typeof window === 'undefined' ? globalThis : window);
