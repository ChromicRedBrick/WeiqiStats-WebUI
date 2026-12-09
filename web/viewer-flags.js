/* One flag mapping for every viewer surface; all images are local and retain their proportions. */
(function (root) {
  const countries = {
    ARG:'阿根廷', BRA:'巴西', CAN:'加拿大', CHN:'中国', CZE:'捷克', FRA:'法国', GBR:'英国',
    GER:'德国', HKG:'中国香港', INA:'印度尼西亚', ISR:'以色列', JPN:'日本', KOR:'韩国',
    MAS:'马来西亚', NED:'荷兰', POL:'波兰', ROM:'罗马尼亚', RUS:'俄罗斯', SGP:'新加坡',
    SVK:'斯洛伐克', THA:'泰国', TPE:'中华台北', UKR:'乌克兰', USA:'美国', VNM:'越南',
    AUS:'澳大利亚', AUT:'奥地利', AZE:'阿塞拜疆', BEL:'比利时', BIH:'波黑', BLR:'白俄罗斯',
    BRN:'文莱', BUL:'保加利亚', CHI:'智利', CRC:'哥斯达黎加', CRO:'克罗地亚', DEN:'丹麦',
    ECU:'厄瓜多尔', ESP:'西班牙', FIN:'芬兰', HUN:'匈牙利', IND:'印度', IRL:'爱尔兰',
    ITA:'意大利', LTU:'立陶宛', LUX:'卢森堡', MAC:'中国澳门', MAR:'摩洛哥', MEX:'墨西哥', MNG:'蒙古',
    NOR:'挪威', NZL:'新西兰', POR:'葡萄牙', PRK:'朝鲜', RSA:'南非', SLO:'斯洛文尼亚',
    SRB:'塞尔维亚', SUI:'瑞士', SWE:'瑞典', VEN:'委内瑞拉'
  };
  const aliases = {
    AR:'ARG', BR:'BRA', CA:'CAN', CN:'CHN', CZ:'CZE', FR:'FRA', GB:'GBR', UK:'GBR',
    DE:'GER', DEU:'GER', HK:'HKG', ID:'INA', IDN:'INA', IL:'ISR', JP:'JPN', KR:'KOR',
    MY:'MAS', MYS:'MAS', NL:'NED', NLD:'NED', PL:'POL', RO:'ROM', ROU:'ROM', RU:'RUS',
    SG:'SGP', SIN:'SGP', SK:'SVK', TH:'THA', TW:'TPE', TWN:'TPE', UA:'UKR', US:'USA', VN:'VNM', VIE:'VNM',
    AU:'AUS', AT:'AUT', AZ:'AZE', BE:'BEL', BA:'BIH', BY:'BLR', BN:'BRN', BG:'BUL',
    CL:'CHI', CHL:'CHI', CR:'CRC', CRI:'CRC', HR:'CRO', HRV:'CRO', DK:'DEN', DNK:'DEN',
    EC:'ECU', ES:'ESP', FI:'FIN', HU:'HUN', IN:'IND', IE:'IRL', IT:'ITA', LT:'LTU', LU:'LUX',
    MO:'MAC', MA:'MAR', MX:'MEX', MN:'MNG', NO:'NOR', NZ:'NZL', PT:'POR', PRT:'POR',
    KP:'PRK', ZA:'RSA', ZAF:'RSA', SI:'SLO', SVN:'SLO', RS:'SRB', CH:'SUI', CHE:'SUI',
    SE:'SWE', VE:'VEN',
    '中国':'CHN', '中國':'CHN', '韩国':'KOR', '韓國':'KOR', '日本':'JPN',
    '中华台北':'TPE', '中華台北':'TPE', '中国台北':'TPE', '中國台北':'TPE', '台湾':'TPE', '台灣':'TPE', '臺灣':'TPE',
    '香港':'HKG', '中国香港':'HKG', '中國香港':'HKG', '美国':'USA', '美國':'USA',
    '新加坡':'SGP', '马来西亚':'MAS', '馬來西亞':'MAS', '印尼':'INA', '印度尼西亚':'INA',
    '欧洲':'EUR', '歐洲':'EUR', 'EUROPE':'EUR'
  };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[ch]);
  function normalize(value) {
    const code = String(value || '').trim().toUpperCase();
    return aliases[code] || code;
  }
  function info(value) {
    const code = normalize(value), name = countries[code];
    if (name) return {code, name, file:`assets/flags/${code}.svg`,
      title: code === 'TPE' ? '中华台北' : name};
    if (code === 'EUR') return {code, name:'欧洲', title:'欧洲'};
    return {code:code || 'UNK', name:code && code !== 'UNK' ? code : '—', title:'地区未知'};
  }
  const preferenceKey = 'go_player_flag_basis_v1';
  const normalizeBasis = value => value === 'association' || value === 'hidden' ? value : 'nationality';
  let basis = 'nationality';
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
    if (/海峰棋院|台湾棋院|台灣棋院|臺灣棋院|中国围棋会|中國圍棋會|中華職業圍棋協會/.test(name)) return 'TPE';
    if (/日本棋院|关西棋院|関西棋院/.test(name)) return 'JPN';
    if (/韩国棋院|韓國棋院/.test(name)) return 'KOR';
    if (/中国围棋协会|中國圍棋協會|中国棋院|中國棋院/.test(name)) return 'CHN';
    return '';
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
  function playerCountry(player, match) {
    if (!player) return '';
    if (!match) return associationCountry(player.default_kiin);
    if (Array.isArray(match.subgames) && match.subgames.length) {
      const countries = new Set(match.subgames.map(game => playerCountry(player, game)).filter(Boolean));
      return countries.size === 1 ? [...countries][0] : '';
    }
    const when = dateBounds(match.date);
    const countries = new Set((player.affiliations || []).filter(period => {
      if (!when || (!period.start_date && !period.end_before)) return false;
      const start = period.start_date ? dateBounds(period.start_date) : null;
      const end = period.end_before ? dateBounds(period.end_before) : null;
      return (!period.start_date || start && when[0] >= start[1]) &&
        (!period.end_before || end && when[1] < end[0]);
    }).map(period => associationCountry(period.kiin)).filter(Boolean));
    if (countries.size === 1) return [...countries][0];
    if (countries.size > 1) return '';
    const id = player.id;
    if (!id) return '';
    const black = match.black_player?.id || match.black_player_id;
    const white = match.white_player?.id || match.white_player_id;
    return associationCountry(id === black ? match.black_association : id === white ? match.white_association : '');
  }
  function markup(value) {
    const flag = info(value);
    return flag.file ? `<img class="country-flag" src="${flag.file}" alt="${flag.name}" title="${flag.title}" data-country="${flag.code}" width="24" height="16">`
      : `<span class="country-label" title="${escape(flag.title)}" data-country="${escape(flag.code)}">${escape(flag.name)}</span>`;
  }
  function playerMarkup(nationality, association, attrs) {
    if (basis === 'hidden') return `<span${attrs} hidden></span>`;
    return markup(basis === 'association' && association ? association : nationality).replace(/^(<\w+)/, '$1' + attrs);
  }
  function listMatchCountry(player, match) {
    const black = match?.black_player?.id || match?.black_player_id;
    const white = match?.white_player?.id || match?.white_player_id;
    const recorded = player.id === black ? match?.black_association :
      player.id === white ? match?.white_association : '';
    const country = associationCountry(recorded) || playerCountry(player, match);
    if (country) return country;
    const periods = player.affiliations || [];
    // Do not project today's affiliation into a gap in a known transfer history.
    if (periods.some(period => period.start_date || period.end_before)) return '';
    const known = new Set(periods.map(period => associationCountry(period.kiin)).filter(Boolean));
    if (known.size === 1) return [...known][0];
    return known.size ? '' : associationCountry(player.default_kiin);
  }
  function html(value, match, options) {
    if (!value || typeof value !== 'object') return markup(value);
    const nat = value.nationality || '';
    // A complete list result carries its players' affiliation periods and recorded game affiliations.
    const hydratedList = options?.hydratedList === true;
    const association = hydratedList ? listMatchCountry(value, match) : playerCountry(value, match);
    const needsHistory = !hydratedList && match?.date && value.id && !Array.isArray(value.affiliations);
    const attrs = ` data-player-flag-nationality="${escape(nat)}" data-player-flag-association="${escape(association)}"` +
      (needsHistory ? ` data-player-flag-id="${escape(value.id)}" data-player-flag-date="${escape(match.date)}"` : '');
    if (needsHistory && basis === 'association') scheduleHistory();
    return playerMarkup(nat, association, attrs);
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
            .then(profile => profile?.player?.affiliations || []).catch(() => []));
        }
        const affiliations = await historyCache.get(id);
        if (basis !== 'association') continue;
        root.document.querySelectorAll('[data-player-flag-id]').forEach(el => {
          if (el.dataset.playerFlagId !== id) return;
          const country = playerCountry({id, affiliations}, {date: el.dataset.playerFlagDate});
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
    el.outerHTML = playerMarkup(nat, association, attrs);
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
  const api = {countries, aliases, normalize, info, html, associationCountry, playerCountry, setBasis,
    getBasis: () => basis, loadHistories,
    getOpponentRegionBasis: () => opponentBasis,
    setOpponentRegionBasis: value => setOpponentRegionSettings(opponentBasisKey, value),
    getOpponentRegionCaption: () => opponentCaption,
    setOpponentRegionCaption: value => setOpponentRegionSettings(opponentCaptionKey, value ? '1' : '0')};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoViewerFlags = api;
})(typeof window === 'undefined' ? globalThis : window);
